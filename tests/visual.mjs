// Optional Chromium smoke test. Uses a fresh profile, local static markup and
// synthetic PNGs. It never enumerates or attaches to an existing desktop app.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { writeTheme } from "./synthetic-theme.mjs";

const root = await fs.realpath(fileURLToPath(new URL("../", import.meta.url)));
const executable = process.env.CHROME_PATH || path.join(process.env.ProgramFiles || "", "Google", "Chrome", "Application", "chrome.exe");
assert.ok(path.isAbsolute(executable), "Set CHROME_PATH to the absolute path of a Chromium executable");
await fs.access(executable);
const temp = await fs.mkdtemp(path.join(root, ".visual-test-"));
process.env.CODEX_DREAM_SKIN_DATA_ROOT = temp;
const fixture = '<!doctype html><meta charset="utf-8"><style>body{margin:0}#root{position:relative;z-index:2}main{height:100vh}</style>' +
  '<div id="root"><div data-app-shell-active-page="true"><main data-app-shell-main-surface="default" data-codex-history-swipe-page="true">' +
  '<div class="thread-scroll-container" data-app-action-timeline-scroll><div data-thread-find-target="conversation">' +
  '<i data-local-conversation-user-anchor></i></div></div><footer data-codex-composer-root data-composer-placement="thread">' +
  '<div data-codex-composer="true"></div><button data-composer-navigation-target="reasoning">Model</button>' +
  '<button data-composer-navigation-target="permissions">Access</button></footer></main></div></div>';
const server = http.createServer((req, res) => {
  if (req.url !== "/index.html") return res.writeHead(404).end();
  res.writeHead(200, {"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}).end(fixture);
});

async function connect(endpoint) {
  const socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      socket.close();
      reject(Error("Test browser did not open its " +
        (endpoint.includes("/browser/") ? "browser" : "page") + " socket"));
    };
    const timer = setTimeout(stop, 10000);
    socket.addEventListener("open", () => {
      clearTimeout(timer);
      socket.removeEventListener("error", stop);
      resolve();
    }, {once:true});
    socket.addEventListener("error", stop, {once:true});
  });
  const pending = new Map();
  let id = 0;
  socket.addEventListener("message", event => {
    const msg = JSON.parse(event.data);
    pending.get(msg.id)?.(msg);
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const n = ++id;
      const timer = setTimeout(() => {
        pending.delete(n);
        reject(Error("Timeout: " + method));
      }, 10000);
      pending.set(n, msg => {
        clearTimeout(timer);
        pending.delete(n);
        if (msg.error) reject(Error(msg.error.message));
        else resolve(msg.result);
      });
      socket.send(JSON.stringify({id:n,method,params}));
    });
  }
  async function evaluate(expression) {
    const result = await send("Runtime.evaluate", {expression,awaitPromise:true,returnByValue:true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  return {send,evaluate,close:()=>socket.close()};
}

async function interrupt() {
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  for (let i = 0; i < 5; i++) {
    await frame();
    const layer = document.getElementById("dream-skin-wallpaper-layer");
    if (!layer) throw Error("Layer did not return before removal " + (i + 1));
    layer.remove();
    await frame();
    if (getComputedStyle(document.body, "::before").content !== '""') {
      throw Error("No temporary paint while recovering");
    }
  }
}

let chrome, page, browser;
try {
  const { loadPayload } = await import("../engine/scripts/injector.mjs");
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const url = origin + "/index.html";
  chrome = spawn(executable, [
    "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    "--remote-debugging-port=0", "--user-data-dir=" + temp, "--window-size=840,620", url
  ], {stdio:"ignore",windowsHide:true});
  const endpointFile = path.join(temp, "DevToolsActivePort");
  let endpoint;
  for (let i = 0; i < 150 && chrome.exitCode === null; i++) {
    const lines = (await fs.readFile(endpointFile, "utf8").catch(() => "")).split(/\r?\n/);
    if (lines[1]) { endpoint = lines; break; }
    await wait(80);
  }
  assert.ok(endpoint && /^\d+$/.test(endpoint[0]) && /^\/devtools\/browser\/[\w-]+$/.test(endpoint[1]));
  const host = "127.0.0.1:" + endpoint[0];
  const wsAddress = "ws://" + host + endpoint[1];
  const version = await fetch("http://" + host + "/json/version", {redirect:"error", signal:AbortSignal.timeout(10000)});
  assert.ok((await version.json()).webSocketDebuggerUrl === wsAddress, "Unexpected debug endpoint");
  browser = await connect(wsAddress);
  let tab;
  for (let i = 0; i < 50 && !tab; i++) {
    const response = await fetch("http://" + host + "/json/list", {redirect:"error",signal:AbortSignal.timeout(3000)});
    tab = (await response.json()).find(t => t.type === "page" && t.url === url);
    if (!tab) await wait(50);
  }
  assert.ok(tab?.webSocketDebuggerUrl.startsWith("ws://" + host + "/devtools/page/"));
  page = await connect(tab.webSocketDebuggerUrl);
  const shot = async () => (await page.send("Page.captureScreenshot", {format:"png",optimizeForSpeed:true,fromSurface:true})).data;
  const layer = () => page.evaluate('!!document.getElementById("dream-skin-wallpaper-layer")');
  const firstImage = new Set();
  for (const dark of [false,true]) {
    const id = dark ? "night-default" : "day-default";
    const dir = path.join(temp, id);
    await writeTheme(dir, id, dark);
    const {payload} = await loadPayload(dir);
    const clause = 'win.location.protocol !== "app:"';
    assert.equal(payload.split(clause).length, 2);
    // Only the in-memory fixture accepts this one origin. Shipped source is unchanged.
    const isolated = payload.replace(clause, 'win.location.origin !== ' + JSON.stringify(origin));
    assert.equal(await page.evaluate("location.href"),url);
    await page.evaluate('window.electronBridge={sendMessageFromView(){throw Error("unexpected bridge")}};document.documentElement.className=' + JSON.stringify(dark?"dark":"light"));
    await page.evaluate(isolated);
    await wait(700);
    assert.ok(await layer());
    assert.ok(await page.evaluate('window.__CODEX_DREAM_SKIN_HOST_GUARD__.health().layerReady'));
    const expected = await shot();
    firstImage.add(expected);
    assert.equal((await shot()) === expected, true, "Unstable reference frame");
    await page.evaluate("(" + interrupt.toString() + ")()");
    await wait(30);
    assert.equal(await layer(),false,"Missed the recovery window before capture");
    const during = await shot();
    assert.equal(await layer(),false,"Inconclusive: layer returned during capture");
    assert.ok(during === expected,"Wallpaper pixels changed during recovery");
    await wait(350);
    assert.ok(await layer());
    assert.ok((await shot()) === expected,"Appearance changed after recovery");
    assert.equal(await page.evaluate('getComputedStyle(document.body,"::before").content'),"none");
    await page.evaluate('window.__CODEX_DREAM_SKIN_HOST_GUARD__.dispose()');
    assert.equal(await layer(),false);
    assert.ok((await shot()) !== expected, "Removing the skin should change the reference");
    console.log("PASS", id, "before / missing / restored");
  }
  assert.equal(firstImage.size,2,"Both synthetic themes rendered the same frame");
} finally {
  page?.close();
  if (browser) {
    await browser.send("Browser.close").catch(()=>{});
    browser.close();
  }
  if (chrome?.pid && chrome.exitCode===null && chrome.signalCode===null) {
    await once(chrome, "close", {signal:AbortSignal.timeout(4500)}).catch(()=>{});
    if (chrome.exitCode===null && chrome.signalCode===null) {
      const done = once(chrome, "close");
      chrome.kill();
      await done;
    }
  }
  server.close();
  const actual = await fs.realpath(temp);
  assert.equal(actual, temp);
  assert.equal(path.dirname(actual),root);
  assert.match(path.basename(actual),/^[.]visual-test-[a-z0-9]+$/i);
  await fs.rm(actual,{recursive:true,maxRetries:4});
}
