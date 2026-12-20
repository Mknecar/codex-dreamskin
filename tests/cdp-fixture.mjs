import http from "node:http";
import crypto from "node:crypto";

// Minimal RFC 6455 server frame codec (zero third-party deps)
function sendWsText(socket, text) {
  const payload = Buffer.from(text, "utf8");
  let header;
  if (payload.length < 126) {
    header = Buffer.from([0x81, payload.length]);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81; header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81; header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

function attachWsDecoder(socket, onMessage) {
  let buf = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const b0 = buf[0];
      const b1 = buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        off = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < off + maskLen + len) return;
      const mask = masked ? buf.subarray(off, off + 4) : null;
      const data = Buffer.from(buf.subarray(off + maskLen, off + maskLen + len));
      buf = buf.subarray(off + maskLen + len);
      if (masked) {
        for (let i = 0; i < data.length; i += 1) data[i] ^= mask[i & 3];
      }
      if (opcode === 0x8) {
        try { socket.end(); } catch {}
        return;
      }
      if (opcode === 0x1) {
        onMessage(data.toString("utf8"));
      }
    }
  });
}

export function createMockCdpServer({
  includeSecondWindow = true, evaluate, noTargets = false, unavailable = false,
  registrationDelay = 0, failRemoval = false,
} = {}) {
  const browserId = "mock-browser-isolated-1"; let identityInvalidated = false;
  const sockets = new Map();
  let missing = false, staleLists = 0;
  const stats = {
    http: 0,
    upgrades: 0,
    commands: 0,
    listenerEnables: 0,
    detachedWsConnects: 0,
    mainInjects: [],
    earlyRegistrations: [],
    earlyRemovals: [],
    cleanupCalls: [],
    acks: [],
    syncWallpaperCalls: [],
    preloadArtCalls: [],
    applyUpdateCalls: [],
  };

  const server = http.createServer((req, res) => {
    stats.http++;
    if (unavailable) { res.writeHead(503).end(); return; }
    const port = server.address().port;
    if (req.url === "/json/version") {
      const body = JSON.stringify({
        Browser: "Chrome/158.0.8127.89",
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/${identityInvalidated ? "mock-replacement" : browserId}`,
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(body);
      return;
    }
    if (req.url === "/json/list") {
      const list = [
        {
          id: "MAIN_WIN_1",
          type: "page",
          title: "Codex Main 1",
          url: "app://-/index.html",
          webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/MAIN_WIN_1`,
        },
        {
          id: "DETACHED_AUX_1",
          type: "page",
          title: "Detached",
          url: "app://-/detached-window.html?initialRoute=%2Fdetached-window",
          webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/DETACHED_AUX_1`,
        },
      ];
      if (missing) {
        if (staleLists > 0) staleLists--; else list.shift();
      }
      if (includeSecondWindow) {
        list.push({
          id: "MAIN_WIN_2",
          type: "page",
          title: "Codex Main 2",
          url: "app://-/index.html",
          webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/MAIN_WIN_2`,
        });
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(noTargets ? [] : list));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  let earlySeq = 0;
  server.on("upgrade", (req, socket) => {
    stats.upgrades++;
    const key = req.headers["sec-websocket-key"];
    const accept = crypto.createHash("sha1")
      .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
      .digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
      "Upgrade: websocket\r\n" +
      "Connection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );

    const url = req.url || "";
    const targetMatch = url.match(/\/devtools\/page\/([^/]+)/);
    const targetId = targetMatch ? targetMatch[1] : "BROWSER";
    if (targetId === "DETACHED_AUX_1") stats.detachedWsConnects += 1;
    socket.on("error", () => {});
    sockets.set(targetId, socket);
    socket.on("close", () => { if (sockets.get(targetId) === socket) sockets.delete(targetId); });

    attachWsDecoder(socket, (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      stats.commands++;
      const reply = (result = {}) => sendWsText(socket, JSON.stringify({ id: msg.id, result }));
      if (msg.method === "Runtime.enable" || msg.method === "Page.enable") {
        stats.listenerEnables++;
        reply({});
        return;
      }
      if (msg.method === "Page.addScriptToEvaluateOnNewDocument") {
        const src = String(msg.params?.source || "");
        const hasArtDataUrl = src.includes("data:image/webp;base64,");
        stats.earlyRegistrations.push({ targetId, bytes: Buffer.byteLength(src, "utf8"), hasArtDataUrl, at: Date.now() });
        const identifier = `early-${++earlySeq}`;
        if (registrationDelay) setTimeout(() => { if (!socket.destroyed) reply({ identifier }); }, registrationDelay);
        else reply({ identifier });
        return;
      }
      if (msg.method === "Page.removeScriptToEvaluateOnNewDocument") {
        stats.earlyRemovals.push(targetId);
        if (failRemoval) sendWsText(socket, JSON.stringify({ id: msg.id, error: { code: -32000, message: "synthetic removal denied" } }));
        else reply({});
        return;
      }
      if (msg.method === "Runtime.evaluate") {
        const expr = String(msg.params?.expression || "");
        if (expr.includes("guard.dispose(); return true;")) {
          stats.cleanupCalls.push(targetId);
        }
        if (expr.length > 10000 && expr.includes("__CODEX_DREAM_SKIN_STATE__")) stats.mainInjects.push(targetId);
        try {
          const value = evaluate(targetId, expr);
          reply({ result: { type: typeof value, value } });
        } catch (error) {
          reply({ exceptionDetails: { text: String(error) }, result: { type: "undefined" } });
        }
        return;
      }
      reply({});
    });
  });

  const emitConsole = (targetId, command, arg1) => {
    const sock = sockets.get(targetId);
    if (!sock) throw new Error(`No socket for ${targetId}`);
    sendWsText(sock, JSON.stringify({
      method: "Runtime.consoleAPICalled",
      params: {
        type: "info",
        args: [
          { type: "string", value: command },
          { type: typeof arg1, value: arg1 },
        ],
      },
    }));
  };

  return {
    dropPage(){sockets.get('MAIN_WIN_1')?.destroy()}, dropAll(){for(const s of sockets.values())s.destroy()},
    removeMain(stale=0){missing=true;staleLists=stale;sockets.get("MAIN_WIN_1")?.destroy()},
    browserId,
    stats,
    emitConsole,
    replaceIdentity() { identityInvalidated = true; },
    navigate() {
      const socket = sockets.get("MAIN_WIN_1");
      if (socket) sendWsText(socket, JSON.stringify({
        method: "Page.frameNavigated", params: { frame: { id: "MAIN_WIN_1" } },
      }));
    },
    rotate(){identityInvalidated=true;}, disconnectBrowser() { identityInvalidated = true; sockets.get("BROWSER").destroy(); },
    async start() {
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      return server.address().port;
    },
    async close() {
      for (const s of sockets.values()) { try { s.destroy(); } catch {} }
      sockets.clear();
      await new Promise((r) => server.close(r));
    },
  };
}
