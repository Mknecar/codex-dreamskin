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

// Chromium can advertise a provisional URL before the renderer has committed
// its first document. Do not install the test bridge in about:blank.
async function waitForFixture(page, url) {
  const deadline = performance.now() + 10000;
  while (performance.now() < deadline) {
    try {
      const doc = await page.evaluate(`({
        href: location.href,
        ready: document.readyState === "complete" &&
          !!document.querySelector("#root [data-app-shell-active-page] [data-codex-composer-root]")
      })`);
      if (doc.href !== "about:blank") {
        assert.equal(doc.href, url, "Unexpected test page");
        if (doc.ready) return;
      }
    } catch (error) {
      // Navigation can invalidate an evaluation in the old document.
      if (!/Execution context was destroyed|Cannot find context with specified id/i.test(error.message)) throw error;
    }
    await wait(50);
  }
  throw Error("Timed out waiting for the synthetic test page to finish loading");
}

// In the synthetic origin, verify both the shell's edge paint and the
// single-image overlay, including a deliberately contrasting backing plane.
async function inspectSurfaces(page, shot) {
  const run = (fn, arg) => page.evaluate("(" + fn.toString() + ")(" + JSON.stringify(arg ?? null) + ")");
  await run(async () => {
    if (location.hostname !== "127.0.0.1") throw Error("Fixture only");
    const stage = document.querySelector('.thread-scroll-container');
    const main = stage.parentNode;
    const css = document.createElement('style');
    css.textContent = '[data-app-shell-fade]{height:20px;background-image:linear-gradient(#fff,transparent)}.footer-test:after{content:"";display:block;background:#fff;height:18px}.codex-dialog-overlay,.codex-dialog{position:fixed;inset:0;z-index:80}.codex-dialog-overlay{background:#000d}.codex-dialog{z-index:81;background:#000d!important}';
    document.head.append(css);
    const fade = document.createElement('div');
    fade.setAttribute('data-app-shell-fade', '');
    fade.setAttribute('aria-hidden', 'true');
    main.prepend(fade);
    const foot = document.createElement('div');
    foot.className = "footer-test shiftWithTranscript-test pointer-events-none";
    foot.innerHTML = '<div data-thread-scroll-footer></div>';
    stage.append(foot);
    const card = document.createElement('div');
    card.setAttribute('data-automation-card', 'true');
    stage.firstElementChild.append(card);
    window.__CODEX_DREAM_SKIN_STATE__.ensure({scope:true,parts:true});
    await new Promise(requestAnimationFrame);
    if (document.documentElement.dataset.dreamSurface !== "workspace" ||
        getComputedStyle(fade).backgroundImage !== "none" ||
        getComputedStyle(foot, '::after').backgroundColor !== "rgba(0, 0, 0, 0)")
      throw Error("Embedded card restored the edge paint");
    const modal = document.createElement('div');
    modal.innerHTML = '<div aria-hidden="true" class="codex-dialog-overlay"></div><div class="codex-dialog" role="dialog"><div data-right-window-controls><div data-testid="image-preview-dismiss-area"><canvas></canvas></div></div></div>';
    const art = document.getElementById('dream-skin-wallpaper-layer');
    const editor = document.querySelector('[data-codex-composer-root]');
    const anchor = document.querySelector('[data-local-conversation-user-anchor]');
    editor.setAttribute('aria-hidden','true');
    anchor.setAttribute('aria-hidden','true');
    document.body.append(modal);
    const plane = document.createElement('div');
    plane.style.cssText="position:fixed;inset:0;z-index:10";
    document.querySelector('#root').append(plane);
    window.fixtureView = {art,editor,anchor,plane,modal,fade,foot,css,card};
  });
  const check = async color => {
    await run(async color => {
      const {art,plane,modal} = window.fixtureView;
      plane.style.background = color;
      await new Promise(requestAnimationFrame);
      const mask = getComputedStyle(modal.firstElementChild);
      const fg = getComputedStyle(modal.lastElementChild);
      if (window.__CODEX_DREAM_SKIN_HOST_GUARD__.isMounted() ||
          !mask.backgroundImage.includes('url(') || !mask.backgroundColor.startsWith('rgb(') ||
          fg.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
          !art || document.getElementById(art.id) !== art)
        throw Error("Missing or interactive wallpaper during viewer handoff");
    },color);
    return shot();
  };
  assert.ok((await check('lime')) === (await check('magenta')), 'Image preview leaked the background');
  await run(async () => {
    const {art,editor,anchor,plane,modal,fade,foot,css,card} = window.fixtureView;
    for (const e of [plane,modal,fade,foot,css,card]) e.remove();
    for (const e of [editor,anchor]) e.removeAttribute('aria-hidden');
    await new Promise(requestAnimationFrame);
    if (!window.__CODEX_DREAM_SKIN_HOST_GUARD__.isMounted() || document.getElementById(art.id) !== art)
      throw Error("Failed to resume the original view");
    delete window.fixtureView;
  });
}

// Prove the split guest draws independent pixels. Only use sandboxed,
// inline test content. No network pages, credentials or production targets.
async function inspectSplit(page) {
  const step = (fn, arg) => page.evaluate("(" + fn.toString() + ")(" + JSON.stringify(arg ?? null) + ")");
  const framed = await step(async () => {
    if (location.hostname !== "127.0.0.1") throw Error("Fixture only");
    const root = document.getElementById("root");
    const old = root.firstElementChild;
    const main = old.querySelector("main");
    const holder = document.createElement("div");
    holder.dataset.appShellSharedLocalFrame = "true";
    const clone = main.cloneNode(true);
    const tools = document.createElement("div");
    tools.dataset.appShellActivePage = "true";
    tools.innerHTML = '<aside data-resize-at-start="true" data-app-shell-focus-area="right-panel"><div data-app-shell-tabs><div data-app-shell-tab-panel-controller data-tab-id="fixture"></div></div></aside>';
    const left = document.createElement("div");
    left.innerHTML = '<div data-app-shell-main-pane="true"><div data-app-shell-focus-area="main"><div data-app-shell-active-page="true"></div></div></div>';
    const panel = left.querySelector('[data-app-shell-active-page="true"]');
    panel.append(...clone.childNodes);
    clone.append(left.firstChild, tools);
    holder.append(clone);
    const art = document.getElementById("dream-skin-wallpaper-layer");
    const ctrl = tools.querySelector("[data-app-shell-tab-panel-controller]");
    const read = () => {
      const g = window.__CODEX_DREAM_SKIN_HOST_GUARD__.health();
      if (!g.layerReady || g.sidecars !== 1 || document.getElementById(art.id) !== art) throw Error("Lost the verified left pane");
    };
    const frame = async color => {
      ctrl.replaceChildren();
      await new Promise(requestAnimationFrame);
      read();
      const host = document.createElement("div");
      host.setAttribute("data-browser-sidebar-primary-focus-target", "");
      host.innerHTML = '<div data-browser-sidebar-toolbar>Local example</div>';
      const view = document.createElement("iframe");
      view.setAttribute("sandbox", "");
      view.style.cssText = "position:fixed;top:80px;left:55%;width:30%;height:240px;display:block;border:0";
      view.srcdoc = '<!doctype html><body style="margin:0"><div style="background:' + color + ';height:100vh">control</div></body>';
      const loaded = new Promise(r => view.addEventListener("load", r, { once: true }));
      host.append(view);
      ctrl.append(host);
      await loaded;
      await new Promise(requestAnimationFrame);
      read();
      const b = view.getBoundingClientRect();
      if (document.elementFromPoint(b.x+50,b.y+100) !== view) throw Error("Guest blocked");
      return { x:Math.floor(b.x)+40,y:Math.floor(b.y)+80,width:32,height:32,scale:1 };
    };
    window.fixtureSplit = { old,holder,frame };
    old.replaceWith(holder);
    return frame("#1747a8");
  });
  const capture = async clip => (await page.send("Page.captureScreenshot",{format:"png",fromSurface:true,clip})).data;
  const blue = await capture(framed);
  assert.notEqual(blue, await capture(await step(() => window.fixtureSplit.frame("#ec7a30"))));
  assert.equal(blue, await capture(await step(() => window.fixtureSplit.frame("#1747a8"))));
  // A wide guest is not an obstruction of the conversation on its left.
  // A deliberately opaque cover only over that conversation must be seen.
  const portal = await step(async () => {
    const {holder}=window.fixtureSplit;
    const guest=holder.querySelector("iframe");
    const left=holder.querySelector('[data-app-shell-focus-area="main"]');
    left.style.cssText="position:fixed;left:0;top:0;width:37vw;height:100vh";
    guest.style.cssText="display:block;background:#ededed;width:100%;height:100%;border:0";
    const layer=document.createElement("div");
    layer.setAttribute("data-browser-sidebar-webview","");
    layer.style.cssText="position:fixed;inset:10% 0 0 37%;z-index:50";
    const loaded=new Promise(resolve=>guest.addEventListener("load",resolve,{once:true}));
    layer.append(guest);
    document.body.append(layer);
    await Promise.race([loaded,new Promise((_,reject)=>setTimeout(()=>reject(Error("No frame load")),5000))]);
    const g=window.__CODEX_DREAM_SKIN_HOST_GUARD__;
    const inspect=async covered=>{
      window.dispatchEvent(new Event("focus"));
      await new Promise(resolve=>setTimeout(resolve,1250));
      const sample=g.flight().samples.findLast(q=>q.paneMeasured);
      if(!sample || sample.opaque!==covered || !sample.layer || !sample.image)
        throw Error("Inaccurate main pane attribution");
      if(document.elementFromPoint(innerWidth*.77,innerHeight*.52)!==guest)
        throw Error("Guest surface is not reachable");
    };
    await inspect(false);
    const mask=document.createElement("div");
    mask.style.cssText="position:fixed;inset:0 auto 0 0;width:37vw;background:#33455d;z-index:51";
    document.body.append(mask);
    await inspect(true);
    mask.remove();
    await inspect(false);
    layer.remove();
    return true;
  });
  assert.equal(portal,true);
  await step(async () => {
    const {old,holder}=window.fixtureSplit;
    holder.replaceWith(old);
    delete window.fixtureSplit;
    await new Promise(requestAnimationFrame);
    if(!window.__CODEX_DREAM_SKIN_HOST_GUARD__.health().layerReady)throw Error("Missing after split close");
  });
}

// Reproduce the native pane fill without modifying a live app.
async function inspectBacking(page, shot) {
  const run = fn => page.evaluate("(" + fn.toString() + ")()");
  const clean = await shot();
  const colors = await run(async () => {
    const css = document.createElement("style");
    css.id = "fixture-backing-style";
    css.textContent = [
      ".fixture-backing::before,.fixture-backing::after{content:'';position:fixed;inset:0;pointer-events:none}",
      ".fixture-backing::before{background-color:rgb(72,102,132)}",
      ".fixture-backing::after{border:2px solid rgb(28,99,128)}"
    ].join("");
    document.head.append(css);
    const root = document.querySelector("#root > [data-app-shell-active-page=true]");
    const pane = document.createElement("div");
    pane.dataset.appShellPageSurface = "true";
    pane.id = "fixture-pane";
    pane.innerHTML = '<div class="fixture-backing" data-app-shell-surface-backing="true"></div>';
    root.prepend(pane);
    const backing = pane.firstElementChild;
    const result = () => [
      getComputedStyle(backing,"::before").backgroundColor,
      getComputedStyle(backing,"::after").borderTop
    ];
    const samples = [result()];
    // Change the selector inputs within one turn, before any observer can reset them.
    const doc = document.documentElement.dataset;
    if (doc.dreamWallpaper !== "on" || doc.dreamSurface !== "workspace") throw Error("Fixture inactive");
    doc.dreamWallpaper = "off"; samples.push(result()); doc.dreamWallpaper = "on";
    root.dataset.appShellActivePage = "false"; samples.push(result()); root.dataset.appShellActivePage = "true";
    doc.dreamSurface = "settings"; samples.push(result()); doc.dreamSurface = "workspace";
    pane.removeAttribute("data-app-shell-page-surface"); samples.push(result());
    pane.dataset.appShellPageSurface = "true"; samples.push(result());
    const hideChecks = el => {
      el.setAttribute("inert", ""); samples.push(result()); el.removeAttribute("inert");
      el.setAttribute("aria-hidden", "true"); samples.push(result()); el.removeAttribute("aria-hidden");
    };
    hideChecks(root);
    const row = document.createElement("div"), shared = document.createElement("div");
    row.dataset.appShellWorkspaceRow = "true";
    shared.dataset.appShellSharedLocalFrame = "true";
    root.prepend(row);
    row.append(shared);
    shared.append(pane);
    samples.push(result());
    hideChecks(shared);
    row.removeAttribute("data-app-shell-workspace-row"); samples.push(result());
    row.dataset.appShellWorkspaceRow = "true";
    doc.dreamWallpaper = "off"; samples.push(result()); doc.dreamWallpaper = "on";
    doc.dreamSurface = "settings"; samples.push(result()); doc.dreamSurface = "workspace";
    samples.push(result());
    root.prepend(pane);
    row.remove();
    await new Promise(requestAnimationFrame);
    return samples;
  });
  const border = "2px solid rgb(28, 99, 128)";
  const on = ["rgba(0, 0, 0, 0)", border], native = ["rgb(72, 102, 132)", border];
  assert.deepEqual(colors,[
    on,native,native,native,native,on,native,native,
    on,native,native,native,native,native,on
  ]);
  assert.ok((await shot()) !== clean, "Outline missing");
  await run(() => {
    document.getElementById("fixture-backing-style").textContent += ".fixture-backing::after{border:none}";
  });
  assert.ok((await shot()) === clean, "Backing still covers the wallpaper");
  await run(() => {
    document.getElementById("fixture-pane").remove();
    document.getElementById("fixture-backing-style").remove();
  });
}

async function interrupt() {
  // Start beyond the initial accounting epoch, so the throttle window
  // cannot straddle the first second of the document's lifetime.
  if (performance.now() < 1100) await new Promise(r => setTimeout(r,1100-performance.now()));
  const guard = window.__CODEX_DREAM_SKIN_HOST_GUARD__;
  const counter = guard.performanceCounters().throttled;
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
  if (guard.performanceCounters().throttled !== counter + 1)
    throw Error("The fifth removal was not rate-limited");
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
  await waitForFixture(page, url);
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
    await inspectBacking(page,shot);
    console.log("PASS", id, "pane fill / shared frame / hidden / inert / outline / off / inactive / settings");
    await inspectSurfaces(page,shot);
    await inspectSplit(page);
    await wait(300);
    const expected = await shot();
    firstImage.add(expected);
    assert.equal((await shot()) === expected, true, "Unstable reference frame");
    await page.evaluate("(" + interrupt.toString() + ")()");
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
