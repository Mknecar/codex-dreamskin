import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { registerCombinations } from "./tests/combinations.mjs";
import { fileURLToPath } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";

process.env.CODEX_DREAM_SKIN_DATA_ROOT = fileURLToPath(new URL("./fixture-state", import.meta.url));
const { cleanupExcludedSurface, earlyPayloadFor, loadPayload } = await import("./engine/scripts/injector.mjs");
const theme = fileURLToPath(new URL("./fixture-theme", import.meta.url));
const loaded = await loadPayload(theme);
const guardKey = "__CODEX_DREAM_SKIN_HOST_GUARD__";
const stateKey = "__CODEX_DREAM_SKIN_STATE__";
const origin = "app://-";
const settle = () => new Promise((done) => setImmediate(done));

function setup(t, path = "/") {
  const jsdom = new JSDOM(`<!doctype html><html><head><script type="module" src="/assets/348410.b9b1b0bef0.js"></script><style id="native-animation">
    @keyframes native-enter { from {opacity: 0} to {opacity: 1} }
    .native { animation: native-enter 150ms ease; transition: opacity 90ms }
    </style></head><body><div id="root" style="position:relative;z-index:2">
    <nav id="rail"></nav><div id="views"></div></div></body></html>`, {
    url: origin + path, runScripts: "outside-only", pretendToBeVisual: true,
    virtualConsole: new VirtualConsole().on("jsdomError", (error) => { if (error.type === "unhandled exception") console.error(error.cause ?? error); }),
  });
  const win = jsdom.window;
  const doc = win.document;
  const nativeStyle = doc.getElementById("native-animation").textContent;
  const observerInstances = new Set();
  const Observer = win.MutationObserver;
  win.MutationObserver = class extends Observer {
    observe(...args) { observerInstances.add(this); super.observe(...args); }
    disconnect() { observerInstances.delete(this); super.disconnect(); }
  };
  win.electronBridge = { sendMessageFromView() { assert.fail("obsolete picker bridge"); } };
  win.loadNativeCoreForTest = async () => ({
    __webpack_require__: () => ({ appServices: { appServer: {
      request: (message) => win.pickerTestRequest?.(message),
    } } }),
  });
  win.navigation = new win.EventTarget();
  const localStorage = new Map();
  Object.defineProperty(win, "localStorage", { value: {
    getItem: (key) => localStorage.get(key) ?? null,
    setItem: (key, value) => localStorage.set(key, value),
  } });
  win.matchMedia = () => new win.EventTarget();
  win.URL.createObjectURL = () => "blob:fixture-wallpaper";
  win.URL.revokeObjectURL = () => {};
  let originalPage;
  let visit = 0;
  let protectedInserts = 0;
  let phase = "unknown";
  const insertProbe = new Observer((records) => {
    if (phase === "codex") return;
    for (const record of records) {
      protectedInserts += [...record.addedNodes].filter((node) =>
        node.id === "dream-skin-wallpaper-layer" ||
        node.querySelector?.("#dream-skin-wallpaper-layer")).length;
    }
  });
  insertProbe.observe(doc, { subtree: true, childList: true });
  function setSurface(mode, route, options = {}) {
    phase = mode;
    jsdom.reconfigure({ url: origin + route });
    const rails = doc.getElementById("rail");
    rails.replaceChildren();
    if (mode !== "unknown") {
      const button = doc.createElement("button");
      const destination = mode === "codex" ? "codex"
        : mode === "dots" ? "orbit" : mode === "review" ? "pull-requests" : "home";
      button.setAttribute("data-sidebar-destination", "builtin:" + destination);
      button.setAttribute("aria-current", "page");
      if (mode === "work" || mode === "codex") {
        button.setAttribute("data-slate-sidebar-peek-product-mode", mode);
      }
      rails.append(button);
    }
    const views = doc.getElementById("views");
    for (const child of views.children) child.setAttribute("data-app-shell-active-page", "false");
    const page = options.reuse ? originalPage : doc.createElement("div");
    assert.ok(page);
    page.setAttribute("data-app-shell-active-page", "true");
    page.setAttribute("data-rail-home-surface", options.kind ??
      (route.startsWith("/local/") ? "local-thread" : route === "/" ? "home" : "other"));
    page.setAttribute("data-rail-home-visit", options.visit ?? String(++visit));
    if (!options.reuse) {
      page.innerHTML = '<aside class="app-shell-left-panel"></aside><header data-app-shell-titlebar></header><main data-app-shell-main-surface class="main-surface"><textarea></textarea></main>';
      views.append(page);
    }
    if (mode === "codex" && !originalPage) originalPage = page;
    if (mode === "settings") page.setAttribute("data-settings-panel-slug", "general-settings");
    if (mode === "review") page.setAttribute("data-code-review-display-no-drag", "");
    return page;
  }

  function assertClean() {
    assert.equal(Boolean(win[stateKey]), false, "renderer state survived removal");
    assert.equal(doc.querySelector('[data-dream-skin], [data-ds-part], #dream-skin-wallpaper-layer, #codex-dream-skin-style, #codex-dream-toolbar'), null);
    assert.equal(doc.getElementById("root").style.position, "relative");
    assert.equal(doc.getElementById("root").style.zIndex, "2");
    assert.equal(protectedInserts, 0);
    assert.equal(doc.getElementById("native-animation").textContent, nativeStyle);
  }
  function assertOn() {
    assert.equal(win[stateKey]?.wallpaperEnabled, true);
    assert.equal(doc.documentElement.getAttribute("data-dream-wallpaper"), "on");
    assert.ok(doc.getElementById("dream-skin-wallpaper-layer"));
  }
  t.after(() => { win[guardKey]?.dispose(); insertProbe.disconnect(); win.close(); });
  return { win, doc, setSurface, assertClean, assertOn,
    liveObservers: () => observerInstances.size,
    apply: (payload = loaded.payload) => win.eval(earlyPayloadFor(payload).replace("await import(url)", "await window.loadNativeCoreForTest(url)")) };
}

test("real payload stays clean on cold unknown; Codex → Chat → Work → Codex", async (t) => {
  const f = setup(t);
  f.apply();
  await settle();
  f.assertClean();
  f.setSurface("codex", "/");
  await settle();
  f.assertOn();
  for (const mode of ["chat", "work"]) {
    f.win.navigation.dispatchEvent(new f.win.Event("navigate"));
    f.assertClean();
    f.setSurface(mode, "/");
    f.win.navigation.dispatchEvent(new f.win.Event("currententrychange"));
    await settle();
    f.apply();
    f.assertClean();
  }
  f.setSurface("codex", "/local/example");
  await settle();
  f.assertOn();
});

for (const [mode, path] of [["dots", "/dots/home"], ["settings", "/settings/general"], ["review", "/code-review"]]) {
  test(`Codex → ${mode} → retained Codex, with no residual style`, async (t) => {
    const f = setup(t);
    f.setSurface("codex", "/");
    f.apply();
    await settle();
    f.assertOn();
    // SPA route changes can reuse both browser URL and existing page nodes. In
    // addition to route vetoes, exercise replacing only the active shell view.
    f.setSurface(mode, path);
    await settle();
    f.assertClean();
    f.setSurface("codex", "/", { reuse: true });
    await settle();
    f.assertOn();
  });
}

test("same-URL transition revokes synchronously and waits for fresh native commit", async (t) => {
  const f = setup(t);
  f.setSurface("codex", "/");
  f.apply();
  f.win.navigation.dispatchEvent(new f.win.Event("navigate"));
  f.assertClean();
  f.win.navigation.dispatchEvent(new f.win.Event("currententrychange"));
  f.apply();
  await settle();
  f.assertClean();
  f.setSurface("work", "/");
  await settle();
  f.assertClean();
  f.setSurface("codex", "/", { reuse: true });
  await settle();
  f.assertOn();
});

test("native Settings veto and ambiguous rail fail closed even with stale Codex URL and retained UI", async (t) => {
  const f = setup(t);
  const page = f.setSurface("codex", "/");
  f.apply();
  const panel = f.doc.createElement("div");
  panel.setAttribute("data-settings-panel-slug", "general-settings");
  page.append(panel);
  await settle();
  f.assertClean();
  panel.hidden = true;
  await settle();
  f.assertOn();
  const rail = f.doc.querySelector("#rail");
  const second = rail.firstElementChild.cloneNode();
  rail.append(second);
  await settle();
  f.assertClean();
});

test("OFF survives mode changes before watcher receipt; hot reload and page resume clean up", async (t) => {
  const f = setup(t);
  f.setSurface("codex", "/");
  f.apply();
  await settle();
  f.assertOn();
  const activeObservers = f.liveObservers();
  f.apply();
  assert.equal(f.liveObservers(), activeObservers);
  f.win[stateKey].setWallpaperEnabled(false);
  assert.equal(f.doc.documentElement.getAttribute("data-dream-wallpaper"), "off");
  f.setSurface("work", "/work");
  await settle();
  f.assertClean();
  assert.equal(f.liveObservers(), 1);
  f.setSurface("codex", "/");
  await settle();
  assert.equal(f.win[stateKey]?.wallpaperEnabled, false);
  assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer"), null);
  const hotPayload = loaded.payload.replaceAll(loaded.revision, "fixture-hot-reload");
  f.apply(hotPayload);
  await settle();
  // Historical assertion expected the stale ON payload to win. Preserve the
  // hot reload/recovery scenario and assert the corrected ordering instead.
  assert.equal(f.win[stateKey]?.wallpaperEnabled, false);
  const intent = f.win[guardKey].preferences.pending();
  assert.equal(f.win[guardKey].syncPreference({ version: intent.version + 1, id: "newer-window-on", enabled: true }), true);
  f.assertOn();
  const hide = new f.win.Event("pagehide");
  Object.defineProperty(hide, "persisted", { value: true });
  f.win.dispatchEvent(hide);
  f.assertClean();
  f.win.dispatchEvent(new f.win.Event("pageshow"));
  await settle();
  f.assertOn();
  f.win[guardKey].dispose();
  assert.equal(f.liveObservers(), 0);
  assert.equal(f.win[guardKey], undefined);
  f.win.dispatchEvent(new f.win.Event("pageshow"));
  f.setSurface("codex", "/");
  await settle();
  f.assertClean();
});

test("guard adds no native animation overrides", async () => {
  const read = (name) => readFile(new URL(name, import.meta.url));
  const guard = (await read("./engine/assets/host-mode-guard.js")).toString();
  assert.doesNotMatch(guard, /\.animate\(|getAnimations\(|animation(?:Duration|Name|PlayState)|transition(?:Duration|Property)/);
});


test("strict path vetoes survive stale Codex markers; returning on resume cleans replaced DOM", async (t) => {
  const f = setup(t);
  f.setSurface("codex", "/");
  f.apply();
  await settle();
  f.assertOn();
  for (const path of ["/dots", "/settings", "/code-review", "/projects", "/plugins", "/space"]) {
    f.setSurface("codex", path, { reuse: true, kind: "home" });
    await settle();
    f.assertClean();
  }
  f.setSurface("codex", "/");
  await settle();
  f.assertOn();
  f.doc.getElementById("root").remove();
  await settle();
  assert.equal(Boolean(f.win[stateKey]), false);
  assert.equal(f.doc.querySelector("[data-dream-skin]"), null);
  assert.equal(f.liveObservers(), 1);
});

test("conflicting native router Work state denies apparent Codex and cold OFF uses slim payload", async (t) => {
  const f = setup(t);
  f.setSurface("codex", "/");
  f.win.history.replaceState({ usr: { sidebarProductMode: "work" } }, "");
  f.apply();
  await settle();
  f.assertClean();
  f.win.history.replaceState({ usr: { sidebarProductMode: "codex" } }, "");
  const offTheme = await loadPayload(theme, { ...loaded, theme: { ...loaded.theme, wallpaperEnabled: false, wallpaperPreference: { version: 1, id: "cold-off", enabled: false } } });
  f.apply(offTheme.slimPayload);
  await settle();
  assert.equal(f.win[stateKey]?.wallpaperEnabled, false);
  assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer"), null);
  f.win[stateKey].setWallpaperEnabled(true);
  assert.equal(f.win[stateKey]?.wallpaperEnabled, true);
  f.win[stateKey].preloadArt(loaded.artKey, loaded.artMime || "image/png", loaded.artBase64);
  await settle();
  f.assertOn();
  f.win[guardKey].dispose();
  f.assertClean();
  assert.equal(f.liveObservers(), 0);
});


test("watcher removal clears guard, native listeners, styles, and observer before target close", async (t) => {
  const f = setup(t);
  f.setSurface("codex", "/");
  f.apply();
  await settle();
  f.assertOn();
  const ui = f.doc.createElement("div");
  ui.id = "chatgpt-dream-skin-operation";
  f.doc.body.append(ui);
  const session = { evaluate: async (expression) => f.win.eval(expression) };
  assert.equal(await cleanupExcludedSurface(session), true);
  f.assertClean();
  assert.equal(f.doc.getElementById(ui.id), null);
  assert.equal(f.win[guardKey], undefined);
  assert.equal(f.liveObservers(), 0);
  f.win.navigation.dispatchEvent(new f.win.Event("currententrychange"));
  f.win.dispatchEvent(new f.win.Event("pageshow"));
  f.doc.dispatchEvent(new f.win.Event("visibilitychange"));
  f.setSurface("codex", "/");
  await settle();
  f.assertClean();
});


test("H2 three-state evidence, same-URL Chat, hidden navigation, missing route", async (t) => {
  const f = setup(t);
  const page = f.setSurface("codex", "/");
  const rail = f.doc.getElementById("rail");
  const item = rail.firstElementChild;
  const modeAttribute = "data-slate-sidebar-peek-product-mode";
  f.apply();
  f.assertOn();
  for (const value of ["future", "Codex", "", "chat", "work", "toString"]) {
    item.setAttribute(modeAttribute, value);
    await settle();
    f.assertClean();
  }
  item.removeAttribute(modeAttribute);
  await settle();
  assert.equal(f.apply().identity, "unknown");
  f.assertClean();
  rail.hidden = true;
  await settle();
  assert.equal(f.apply().identity, "unknown");
  const visit = page.getAttribute("data-rail-home-visit");
  f.win.history.replaceState({ key: "old-entry", usr: { sidebarProductMode: "codex" } }, "");
  assert.equal(f.apply().identity, "unknown");
  f.win.history.replaceState({ key: visit, usr: { sidebarProductMode: "codex" } }, "");
  f.apply();
  await settle();
  f.assertOn();
  page.removeAttribute("data-rail-home-visit");
  await settle();
  f.assertClean();
  page.setAttribute("data-rail-home-visit", visit);
  rail.hidden = false;
  item.setAttribute(modeAttribute, "codex");
  f.win.history.replaceState({ key: visit, usr: { sidebarProductMode: "work" } }, "");
  await settle();
  f.assertClean();
  assert.equal(f.apply().identity, "unknown");
  f.setSurface("chat", "/");
  f.win.history.replaceState({ usr: { sidebarProductMode: "chat" } }, "");
  assert.equal(f.apply().identity, "negative");
  f.assertClean();
  f.win.history.replaceState(null, "");
  assert.equal(f.apply().identity, "unknown");
  f.assertClean();
});

test("H2 24 generations reject late error, entry, callback and old skin writes", async (t) => {
  const f = setup(t);
  f.setSurface("codex", "/");
  f.apply();
  const { win } = f;
  const nav = win.navigation;
  nav.currentEntry = { key: "entry-0", url: win.location.href };
  const dispatch = (kind, properties = {}) => {
    const event = new win.Event(kind);
    Object.defineProperties(event, Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, { value }])));
    nav.dispatchEvent(event);
  };
  let awaitCount = 0;
  for (let i = 1; i <= 24; i++) {
    const old = win[stateKey];
    const a = new win.AbortController();
    const b = new win.AbortController();
    const aKey = `A-${i}`;
    const bKey = `B-${i}`;
    let release;
    const late = new Promise((done) => { release = done; }).then(() => {
      awaitCount++;
      assert.equal(old.setWallpaperEnabled(false), false);
      assert.equal(old.preloadArt("old-art", "image/png", loaded.artBase64), false);
    });
    dispatch("navigate", { destination: { key: aKey, url: win.location.href }, signal: a.signal });
    dispatch("navigate", { destination: { key: bKey, url: win.location.href }, signal: b.signal });
    a.abort();
    nav.currentEntry = { key: aKey, url: win.location.href };
    dispatch("currententrychange");
    dispatch("navigateerror");
    await settle();
    f.assertClean();
    f.setSurface("codex", "/");
    nav.currentEntry = { key: bKey, url: win.location.href };
    dispatch("currententrychange");
    await settle();
    f.assertOn();
    f.setSurface("codex", "/");
    dispatch("navigateerror");
    release();
    await late;
    await settle();
    f.assertOn();
  }
  assert.equal(awaitCount, 24);
  t.diagnostic(JSON.stringify({ generations: win[guardKey].getTimeline(), rejectedLateCallbacks: awaitCount }));
});

test("H2 picker native listener is released across repeated mount/reset and retained nodes", async (t) => {
  const f = setup(t);
  const page = f.setSurface("codex", "/");
  const picker = f.doc.createElement("button");
  picker.setAttribute("aria-haspopup", "menu");
  picker.setAttribute("data-composer-navigation-target", "reasoning");
  picker.setAttribute("data-selected-reasoning-effort", "low");
  page.append(picker);
  let registered = 0;
  let removed = 0;
  let requests = 0;
  let nativeClicks = 0;
  const callbacks = [];
  let activeCallback;
  picker.addEventListener("click", () => { nativeClicks++; });
  const add = picker.addEventListener.bind(picker);
  picker.addEventListener = (type, fn, options) => {
    if (type === "pointerenter") {
      registered++;
      callbacks.push(fn);
      activeCallback = fn;
      options.signal.addEventListener("abort", () => { removed++; }, { once: true });
    }
    add(type, fn, options);
  };
  f.win.pickerTestRequest = (message) => {
    if (message.request?.method === "model/list") requests++;
  };
  f.apply();
  f.apply();
  await settle();
  assert.equal(registered, 1);
  picker.click();
  picker.dispatchEvent(new f.win.Event("pointerenter"));
  await settle();
  assert.equal(requests, 1);
  const rail = f.doc.getElementById("rail").firstElementChild;
  rail.removeAttribute("aria-current");
  await settle();
  assert.equal(removed, 1);
  rail.setAttribute("aria-current", "page");
  await settle();
  callbacks[0]();
  await settle();
  assert.equal(requests, 1);
  picker.dispatchEvent(new f.win.Event("pointerenter"));
  await settle();
  assert.equal(requests, 2);
  f.win[guardKey].dispose();
  f.apply();
  f.apply();
  await settle();
  picker.dispatchEvent(new f.win.Event("pointerenter"));
  await settle();
  assert.equal(requests, 3);
  f.win[guardKey].dispose();
  f.apply();
  picker.dispatchEvent(new f.win.Event("pointerenter"));
  // Cancel the renderer between the native event and the deferred IPC send.
  rail.removeAttribute("aria-current");
  await settle();
  activeCallback();
  await settle();
  assert.equal(requests, 3);
  assert.equal(registered, 4);
  assert.equal(removed, 4);
  picker.click();
  assert.equal(nativeClicks, 2);
  t.diagnostic(JSON.stringify({ registered, removed, requests, nativeClicks, staleRequests: 0 }));
});

test("H2 pending journal survives route, hot reload, disconnect, full document rebuild and reordered ACK", async (t) => {
  const first = setup(t);
  first.setSurface("codex", "/");
  const storage = new Map();
  const storageAdapter = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  Object.defineProperty(first.win, "sessionStorage", { value: storageAdapter });
  first.apply();
  await settle();
  first.win[stateKey].setWallpaperEnabled(false);
  const off = first.win[guardKey].preferences.pending();
  first.setSurface("work", "/");
  await settle();
  first.assertClean();
  first.apply(loaded.payload.replaceAll(loaded.revision, "h2-stale-runtime"));
  first.setSurface("codex", "/");
  await settle();
  assert.equal(first.win[stateKey].wallpaperEnabled, false);

  const second = setup(t);
  second.setSurface("codex", "/");
  Object.defineProperty(second.win, "sessionStorage", { value: storageAdapter });
  second.apply();
  assert.equal(second.win[stateKey].wallpaperEnabled, false);
  const guard = second.win[guardKey];
  assert.deepEqual({ ...guard.preferences.pending() }, { ...off });
  guard.acknowledge({ reqId: off.id, ok: false, error: "refused write", kind: "wallpaper-enabled" });
  assert.equal(guard.preferences.failure(), "refused write");
  assert.equal(second.win[stateKey].lastSaveAck.ok, false);
  second.win[stateKey].setWallpaperEnabled(true);
  const on = guard.preferences.pending();
  second.win[stateKey].setWallpaperEnabled(false);
  const latestOff = guard.preferences.pending();
  assert.ok(off.version < on.version && on.version < latestOff.version);
  assert.equal(guard.acknowledge({ reqId: latestOff.id, ok: true, wallpaperPreference: latestOff, kind: "wallpaper-enabled" }), true);
  assert.equal(guard.acknowledge({ reqId: on.id, ok: true, wallpaperPreference: on, kind: "wallpaper-enabled" }), false);
  assert.equal(guard.syncPreference(on), false);
  assert.equal(second.win[stateKey].wallpaperEnabled, false);
  assert.equal(guard.preferences.pending(), null);
  assert.equal(second.win[stateKey].lastSaveAck.reqId, latestOff.id);
  t.diagnostic(JSON.stringify({ stale: on.version, committed: latestOff.version, received: second.win[stateKey].lastSaveAck.ok }));
});


test("H2 native picker replacement disarms the detached instance before its next observer pass", async (t) => {
  const f = setup(t);
  const page = f.setSurface("codex", "/");
  page.insertAdjacentHTML("beforeend", '<button aria-haspopup="menu" data-composer-navigation-target="reasoning" data-selected-reasoning-effort="low">picker</button>');
  const old = page.querySelector("button");
  let oldCallback;
  const add = old.addEventListener.bind(old);
  old.addEventListener = (type, fn, options) => {
    if (type === "pointerenter") oldCallback = fn;
    add(type, fn, options);
  };
  let requests = 0;
  f.win.pickerTestRequest = (message) => {
    if (message.request?.method === "model/list") requests++;
  };
  f.apply();
  await settle();
  const replacement = old.cloneNode(true);
  old.replaceWith(replacement);
  oldCallback();
  await settle();
  assert.equal(requests, 0);
  f.win[stateKey].ensure({ parts: true });
  replacement.dispatchEvent(new f.win.Event("pointerenter"));
  await settle();
  assert.equal(requests, 1);
});

test("H2 video responses from replaced generations can never insert a video", async (t) => {
  const f = setup(t);
  const videoPayload = await loadPayload(theme, {
    ...loaded,
    theme: { ...loaded.theme, video: "synthetic.webm" },
  });
  const pending = [];
  f.win.fetch = (_url, { signal }) => new Promise((resolve) => pending.push({ signal, resolve }));
  f.setSurface("codex", "/");
  f.apply(videoPayload.payload);
  await settle();
  assert.equal(pending.length, 1);
  f.setSurface("work", "/");
  await settle();
  assert.equal(pending[0].signal.aborted, true);
  pending[0].resolve({ blob: () => assert.fail("old response reached blob extraction") });
  await settle();
  f.assertClean();

  f.setSurface("codex", "/");
  await settle();
  assert.equal(pending.length, 2);
  let finishBlob;
  pending[1].resolve({ blob: () => new Promise((resolve) => { finishBlob = resolve; }) });
  await settle();
  assert.equal(typeof finishBlob, "function");
  f.setSurface("codex", "/");
  await settle();
  assert.equal(pending[1].signal.aborted, true);
  finishBlob(new f.win.Blob());
  await settle();
  assert.equal(f.doc.getElementById("dream-skin-video-bg"), null);
  f.assertOn();
  t.diagnostic(JSON.stringify({ revokedDuringFetch: true, revokedDuringBlobAwait: true, staleVideoNodes: 0 }));
});


test("H2 same-document Watcher reconnect retains OFF when sessionStorage is unavailable", async (t) => {
  const f = setup(t);
  f.setSurface("codex", "/");
  const unavailable = () => { throw new Error("storage unavailable"); };
  Object.defineProperty(f.win, "sessionStorage", { get: unavailable });
  f.apply();
  f.win[stateKey].setWallpaperEnabled(false);
  const pending = f.win[guardKey].preferences.pending();
  f.win[guardKey].dispose();
  f.apply();
  await settle();
  assert.deepEqual({ ...f.win[guardKey].preferences.pending() }, { ...pending });
  assert.equal(f.win[stateKey].wallpaperEnabled, false);
});


test("H2 overlapping same-URL commits need matching native or router entry identity", async (t) => {
  const f = setup(t);
  f.setSurface("codex", "/");
  f.apply();
  const nav = f.win.navigation;
  const url = f.win.location.href;
  function navigate(routerKey) {
    const event = new f.win.Event("navigate");
    Object.defineProperty(event, "destination", { value: { url, getState: () => routerKey ? { key: routerKey } : null } });
    nav.dispatchEvent(event);
  }
  function commit(entryKey, routerKey) {
    nav.currentEntry = { key: entryKey, url, getState: () => routerKey ? { key: routerKey } : null };
    nav.dispatchEvent(new f.win.Event("currententrychange"));
  }
  commit("initial");
  navigate();
  navigate();
  f.setSurface("codex", "/");
  commit("uncorrelated");
  await settle();
  f.assertClean();

  navigate("router-A");
  navigate("router-B");
  f.setSurface("codex", "/");
  commit("entry-A", "router-A");
  await settle();
  f.assertClean();
  f.setSurface("codex", "/");
  commit("entry-B", "router-B");
  await settle();
  f.assertOn();
  t.diagnostic(JSON.stringify({ unresolvedOverlapStayedOff: true, staleRouterEntryStayedOff: true }));
});

test("4107 memory route requires scoped live local proof",async t=>{
 const f=setup(t);const page=f.setSurface("codex","/index.html",{kind:"local-thread"});f.doc.getElementById("rail").replaceChildren();
 f.apply();await settle();f.assertClean();
 page.insertAdjacentHTML("beforeend",'<button data-composer-navigation-target="reasoning"></button>');
 await settle();f.assertClean();
 page.insertAdjacentHTML("beforeend",'<div data-local-conversation-user-anchor></div>');
 await settle();f.assertOn();
 page.querySelector("button").remove();await settle();f.assertClean();
 for(const mode of ["work","chat","dots","settings","review"]){
 const p=f.setSurface(mode,"/index.html",{kind:"local-thread"});
 p.innerHTML=page.innerHTML+'<button data-composer-navigation-target="reasoning"></button>';await settle();f.assertClean();
 }
});

test("4107 rail absent: explicit Work/Chat, unknown product and stale commits veto shared markers",async t=>{
 const f=setup(t);
 const p=f.setSurface("unknown","/index.html",{kind:"local-thread",visit:"today"});
 p.innerHTML='<button data-composer-navigation-target="reasoning"></button><div data-local-conversation-user-anchor></div>';
 for(const mode of ["work","chat","other",null]){
 f.win.history.replaceState({key:mode?"today":"old",usr:{sidebarProductMode:mode}},"");
 f.apply();await settle();f.assertClean();
 }
});
test("4107 send rekeys local view without dropping art or retaining old ownership",async t=>{
 const f=setup(t);
 const p=f.setSurface("codex","/index.html",{kind:"local-thread"}); f.doc.getElementById("rail").replaceChildren();
 p.innerHTML='<button data-composer-navigation-target="reasoning"></button><div data-local-conversation-user-anchor></div>';
 f.apply();await settle();f.assertOn();
 const layer=f.doc.getElementById("dream-skin-wallpaper-layer");
 for(let i=0;i<10;i++){
 const old=f.win[stateKey];p.dataset.railHomeVisit="send"+i;await settle();f.assertOn();
 assert.notEqual(old,f.win[stateKey]);assert.equal(layer,f.doc.getElementById("dream-skin-wallpaper-layer"));
 }
 f.setSurface("chat","/");await settle();f.assertClean();
});
test("4107 stable transcript survives message virtualization and composer replacement",async t=>{
 const f=setup(t);const p=f.setSurface("codex","/index.html",{kind:"local-thread"});f.doc.getElementById("rail").replaceChildren();
 p.innerHTML='<div class="thread-scroll-container"><div data-local-conversation-user-anchor></div></div><div class="footer-x shiftWithTranscript-y"><button data-composer-navigation-target="reasoning"></button></div>';
 f.apply();await settle();f.assertOn();const state=f.win[stateKey];
 const a=p.querySelector("[data-local-conversation-user-anchor]"),b=p.querySelector("button");
 for(let i=0;i<12;i++){a.remove();await settle();b.remove();await settle();f.assertOn();assert.equal(f.win[stateKey],state);p.firstChild.append(a);p.lastChild.append(b);await settle()}
 a.remove();p.lastChild.remove();await settle();f.assertClean();
});
test("4107 local thread with nested discover links remains workspace across switches",async t=>{
 const f=setup(t);
 for(let i=0;i<4;i++){
 const p=f.setSurface("codex","/index.html",{kind:"local-thread"});f.doc.getElementById("rail").replaceChildren();
 p.innerHTML='<button data-composer-navigation-target="reasoning"></button><div data-local-conversation-user-anchor></div><a data-discover="true"></a>';
 if(!i)f.apply();await settle();f.assertOn();
 assert.equal(f.doc.documentElement.dataset.dreamPage,"chat");
 assert.equal(f.doc.documentElement.dataset.dreamSurface,"workspace");
 }
});
test("4107 fresh local visit with permissions and reasoning mounts before messages",async t=>{
 const f=setup(t);const p=f.setSurface("codex","/index.html",{kind:"local-thread"});f.doc.getElementById("rail").replaceChildren();
 p.innerHTML='<button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button>';
 f.apply();await settle();f.assertOn();const layer=f.doc.getElementById("dream-skin-wallpaper-layer");
 p.insertAdjacentHTML("beforeend",'<div data-local-conversation-user-anchor></div>');await settle();assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer"),layer);
 for(const mode of ["work","chat","unrecognized"]){f.win.history.replaceState({usr:{sidebarProductMode:mode}},"");f.apply();await settle();f.assertClean()}
});
test("waiting for input: retain art only between two proven local pages, fence old callbacks",async t=>{
 const f=setup(t);
 const local=()=>{ const p=f.setSurface("codex","/index.html",{kind:"local-thread"});f.doc.getElementById("rail").replaceChildren();p.innerHTML='<button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button><div data-local-conversation-user-anchor></div>';return p};
 const a=local(); f.apply();await settle();f.assertOn();const layer=f.doc.getElementById("dream-skin-wallpaper-layer");
 const b=local();a.dataset.appShellActivePage="true";await settle();
 assert.equal(layer,f.doc.getElementById("dream-skin-wallpaper-layer"));assert.equal(f.win[guardKey].isMounted(),false);
 a.dataset.appShellActivePage="false";await settle();f.assertOn();assert.equal(layer,f.doc.getElementById("dream-skin-wallpaper-layer"));
 a.dataset.railHomeSurface="chatgpt-thread";a.dataset.appShellActivePage="true";await settle();f.assertClean();
});
test("picker failure cannot tear down wallpaper",async t=>{
 const f=setup(t); f.setSurface("codex","/local/test");
 const query=f.doc.querySelector.bind(f.doc);
 f.doc.querySelector=sel=>{if(sel.includes("data-model-picker-power-slider"))throw Error("picker selector changed");return query(sel)};
 f.apply();await settle();f.assertOn();f.setSurface("work","/");await settle();f.assertClean();
});
test("reopen archived local thread with empty transcript while old page is active",async t=>{
 const f=setup(t);let old;
 for(let i=0;i<8;i++){
 const p=f.setSurface("codex","/index.html",{kind:"local-thread"});f.doc.getElementById("rail").replaceChildren();
 p.innerHTML='<button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button><div class="thread-scroll-container"></div>';
 if(!old)f.apply();else old.dataset.appShellActivePage="true";
 await settle();const art=f.doc.getElementById("dream-skin-wallpaper-layer");assert.ok(art);
 if(old)old.dataset.appShellActivePage="false";await settle();f.assertOn();
 p.insertAdjacentHTML("beforeend",'<div data-local-conversation-user-anchor></div>');await settle();
 assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer"),art);old=p;
 }
});
test("5187 question card: inert composer with a committed transcript is still local",async t=>{
 const f=setup(t);const p=f.setSurface("codex","/index.html",{kind:"local-thread"});f.doc.getElementById("rail").replaceChildren();
 p.innerHTML='<div class="thread-scroll-container"><div data-local-conversation-user-anchor></div></div><div inert><button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button></div>';
 f.apply();await settle();f.assertOn();const art=f.doc.getElementById("dream-skin-wallpaper-layer");
 p.lastChild.removeAttribute("inert");await settle();p.lastChild.setAttribute("aria-hidden","true");await settle();assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer"),art);
 p.dataset.railHomeSurface="chatgpt-thread";await settle();f.assertClean()
});
test("5187 new chat home requires real workspace controls, retains art into first message",async t=>{
 const f=setup(t); const p=f.setSurface("codex","/index.html",{kind:"home"});f.doc.getElementById("rail").replaceChildren();
 p.innerHTML='<button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button><a data-discover="true"></a>';
 f.apply();await settle();f.assertClean();
 p.insertAdjacentHTML("beforeend",'<button data-composer-navigation-target="workspace-project"></button>');
 await settle();f.assertOn();assert.equal(f.doc.documentElement.dataset.dreamPage,"home");
 const art=f.doc.getElementById("dream-skin-wallpaper-layer");
 p.dataset.railHomeSurface="local-thread";p.dataset.railHomeVisit="next";await settle();f.assertOn();
 assert.equal(art,f.doc.getElementById("dream-skin-wallpaper-layer"));
 p.dataset.railHomeSurface="home";await settle();f.assertOn();
 p.lastChild.remove();await settle();f.assertClean();
 for(const mode of ["chat","work","unknown"]){
 f.win.history.replaceState({usr:{sidebarProductMode:mode}},"");
 p.insertAdjacentHTML("beforeend",'<button data-composer-navigation-target="workspace-project"></button>');await settle();f.assertClean()}
});
test("5187 image preview replaces composer without detaching art, then restores it",async t=>{
 const f=setup(t);const p=f.setSurface("codex","/index.html",{kind:"local-thread"});f.doc.getElementById("rail").replaceChildren();
 p.innerHTML='<div class="thread-scroll-container"><div data-local-conversation-user-anchor></div></div><section><button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button></section>';
 f.apply();await settle();f.assertOn();
 const art=f.doc.getElementById("dream-skin-wallpaper-layer"),state=f.win[stateKey],controls=p.lastChild;
 const dialog=f.doc.createElement("div");dialog.setAttribute("role","dialog");dialog.dataset.state="open";dialog.innerHTML='<img><div data-image-preview-toolbar></div><div data-image-preview-composer></div>';
 for(let i=0;i<8;i++){
 controls.remove();p.firstChild.setAttribute("aria-hidden","true");f.doc.body.append(dialog);await settle();f.assertOn();assert.equal(f.win[stateKey],state);assert.equal(f.doc.getElementById(art.id),art);
 p.append(controls);p.firstChild.removeAttribute("aria-hidden");dialog.remove();await settle();f.assertOn();assert.equal(f.win[stateKey],state)
 }
 controls.remove();p.firstChild.setAttribute("aria-hidden","true");f.doc.body.append(dialog);await settle();p.dataset.railHomeSurface="chatgpt-thread";await settle();f.assertClean();
});
test("image dialog alone cannot establish initial Codex ownership",async t=>{
 const f=setup(t);const p=f.setSurface("unknown","/index.html",{kind:"local-thread"});
 p.innerHTML='<div class="thread-scroll-container"><div data-local-conversation-user-anchor></div></div><div role="dialog" data-state="open"><img><div data-image-preview-toolbar></div><div data-image-preview-composer></div></div>';
 f.apply();await settle();f.assertClean()
});
test("preview must never receive opaque dialog paint while normal dialog keeps it",async t=>{
 const f=setup(t);f.setSurface("codex","/local/preview");
 const image=f.doc.createElement("div");image.className="codex-dialog fixed inset-0 h-full w-full";image.setAttribute("role","dialog");
 const normal=image.cloneNode();normal.className="codex-dialog";
 image.innerHTML='<div data-image-preview-toolbar></div><img>';
 f.doc.body.append(image,normal);f.apply();await settle();f.assertOn();
 assert.equal(normal.dataset.dsPart,"dialog");assert.equal(image.dataset.dsPart,undefined);
});
test("offline Codex dark switch after protected page restores both art sources without a Watcher",async t=>{
 const f=setup(t); let shell="light"; f.win.electronBridge.getSystemThemeVariant=()=>shell;
 const payload=loaded.payload.replace(/"autoMode":"[^"]+"/g,'"autoMode":"codex"').replaceAll('"autoAppearance":false','"autoAppearance":true');
 f.setSurface("codex","/local/a");f.apply(payload);await settle();f.assertOn();
 const st=f.win[stateKey];
 st.preloadArt("night-fixture","image/png",loaded.artBase64,{id:"test-night",appearance:"dark",artKey:"night-fixture"});
 assert.equal(st.getDiagnostics().artCacheKeys.length,2);
 f.setSurface("settings","/settings");await settle();f.assertClean();
 shell="dark";f.setSurface("codex","/local/b");await settle();f.assertOn();
 assert.equal(f.win[stateKey].getDiagnostics().themeId,"test-night");
 f.setSurface("chat","/");await settle();f.assertClean();
 shell="light";f.setSurface("codex","/local/c");await settle();f.assertOn();
 assert.equal(f.win[stateKey].getDiagnostics().themeId,"guard-fixture");
});
test("5187 two navigations without completion cannot strand a later verified memory visit",async t=>{
 const f=setup(t); const local=()=>{const p=f.setSurface("codex","/index.html",{kind:"local-thread"});f.doc.getElementById("rail").replaceChildren();p.innerHTML='<button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button>';return p};
 const nav=f.win.navigation;nav.currentEntry={id:"same-document",key:"entry",url:f.win.location.href};nav.transition=null;
 local();nav.currentEntry.url=f.win.location.href;f.apply();await settle();f.assertOn();
 const go=()=>nav.dispatchEvent(new f.win.Event("navigate",{cancelable:true}));
 go();go();f.assertClean();nav.transition={};local();await settle();f.assertClean();
 nav.transition=null;nav.dispatchEvent(new f.win.Event("navigatesuccess"));await settle();f.assertOn();
 go();go();f.setSurface("work","/index.html");nav.dispatchEvent(new f.win.Event("navigateerror"));await settle();f.assertClean();
 local();await settle();f.assertOn();
});
test("cancelled external navigation restores same valid document without a commit",async t=>{
 const f=setup(t);const nav=f.win.navigation;nav.currentEntry={id:"native",key:"entry",url:f.win.location.href};nav.transition=null;
 f.setSurface("codex","/");f.apply();await settle();f.assertOn();
 nav.addEventListener("navigate",e=>e.preventDefault());nav.dispatchEvent(new f.win.Event("navigate",{cancelable:true}));await settle();f.assertOn()
});

test("1212 new shell requires active Codex frame, transcript and controls; veto conflict",async t=>{
 const f=setup(t),p=f.setSurface("codex","/index.html",{kind:"local-thread"});
 f.doc.getElementById("rail").replaceChildren();
 p.removeAttribute("data-rail-home-surface");p.removeAttribute("data-rail-home-visit");
 p.innerHTML='<main data-codex-history-swipe-page="true" data-app-shell-main-surface="default"><div data-thread-find-target="conversation" class="thread-scroll-container"></div><div data-codex-composer-root data-composer-placement="thread"><button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button></div></main>';
 f.apply();await settle();f.assertOn();
 const m=p.querySelector("main");
 m.removeAttribute("data-codex-history-swipe-page");await settle();f.assertClean();
 m.dataset.codexHistorySwipePage="true";await settle();f.assertOn();
 p.dataset.appShellActivePage="false";await settle();f.assertClean();
 p.dataset.appShellActivePage="true";await settle();f.assertOn();
 for(const mode of ["chat","work","unknown"]){f.win.history.replaceState({usr:{sidebarProductMode:mode}},"");f.apply();await settle();f.assertClean()}
});
function future(t) {
 const f=setup(t),p=f.setSurface("codex","/index.html",{kind:"local-thread"});
 f.doc.getElementById("rail").replaceChildren();
 p.removeAttribute("data-rail-home-surface");p.removeAttribute("data-rail-home-visit");
 p.innerHTML='<main data-codex-history-swipe-page="true" data-app-shell-main-surface="default"><section data-app-action-timeline-scroll><div data-local-conversation-user-anchor></div></section><div data-codex-composer="true"></div></main>';
 return {f,p,m:p.firstChild};
}
for (const attr of ["data-codex-history-swipe-page","data-app-shell-main-surface","data-local-conversation-user-anchor","data-codex-composer"]) {
 test("no picker, no scroll class, missing "+attr,async t=>{
  const {f,p}=future(t);p.querySelector("["+attr+"]").removeAttribute(attr);
  f.apply();await settle();f.assertOn();
  p.setAttribute("data-settings-panel-slug","general");await settle();f.assertClean();
 });
}
test("unique workspace survives removal of active attribute, refuses ambiguous workspace",async t=>{
 const {f,p}=future(t);p.removeAttribute("data-app-shell-active-page");p.dataset.appShellWorkspace="true";f.apply();await settle();f.assertOn();
 p.after(p.cloneNode(true));await settle();f.assertClean();
});
test("changed shell veto chat, work, unknown and foreign surfaces",async t=>{
 const {f,p}=future(t);
 for (const mode of ["chat","work","future"]) {f.win.history.replaceState({usr:{sidebarProductMode:mode}},"");f.apply();await settle();f.assertClean()}
 f.win.history.replaceState(null,"");f.apply();await settle();f.assertOn();
 p.insertAdjacentHTML("beforeend","<div data-dot-message></div>");await settle();f.assertClean();
});
test("removed wallpaper is repaired without a new mount or polling",async t=>{
 const {f}=future(t);f.apply();await settle();f.assertOn();
 const state=f.win[stateKey];f.doc.getElementById("dream-skin-wallpaper-layer").remove();
 await new Promise(done=>setTimeout(done,310));f.assertOn();assert.equal(f.win[stateKey],state);
});
test("footer paint is scoped to enabled workspace without rail-home attributes",async t=>{
 const {f,p}=future(t);p.querySelector("[data-app-action-timeline-scroll]").classList.add("thread-scroll-container");f.apply();await settle();f.assertOn();
 const css=await readFile(new URL("./engine/assets/dream-skin.css",import.meta.url),"utf8");
 const rules=css.split("\n").filter(x=>x.includes("shiftWithTranscript-")&&x.includes("::"));
 assert.equal(rules.length,2);
 const main=p.querySelector("main");
 main.insertAdjacentHTML("beforeend",'<div data-app-action-timeline-scroll><div class="footer-new shiftWithTranscript-next pointer-events-none"><div data-thread-scroll-footer></div></div></div>');
 const el=main.lastChild.firstChild;
 for(const [i,line] of rules.entries()){
  assert.ok(line.includes(i?"::after":"::before"));
  assert.ok(line.includes(":has(> [data-thread-scroll-footer])"));
  assert.ok(!line.includes("rail-home-surface"));
  const selector=line.split(" :is(:is(")[0];
  assert.equal(p.matches(selector),true);
  p.dataset.appShellActivePage="false";assert.equal(p.matches(selector),false);p.dataset.appShellActivePage="true";
  const root=f.doc.documentElement;
  root.dataset.dreamWallpaper="off";assert.equal(p.matches(selector),false);root.dataset.dreamWallpaper="on";
  root.dataset.dreamSurface="dots";assert.equal(p.matches(selector),false);root.dataset.dreamSurface="workspace";
  assert.ok(el.matches('[data-app-action-timeline-scroll] > .pointer-events-none:has(> [data-thread-scroll-footer])'));
 }
});

test("pending first prompt, overlap, virtualized thread and repeated navigation",async t=>{
 const f=setup(t);const create=(phase)=>{
  const p=f.setSurface("codex","/index.html");f.doc.getElementById("rail").replaceChildren();
  p.removeAttribute("data-rail-home-surface");p.removeAttribute("data-rail-home-visit");
  const pending=phase==="pending",home=phase==="home";
  p.innerHTML='<main data-codex-history-swipe-page="true" data-app-shell-main-surface="default">'+
  (home?'':'<div class="thread-scroll-container">'+(pending?'<section><div data-user-message-bubble data-user-message-has-prompt></div><div role="alert" aria-live="assertive" hidden></div></section>':'<div data-thread-find-target="conversation"><div data-local-conversation-user-anchor></div></div>')+'</div>')+
  '<div data-codex-composer-root data-composer-placement="'+(home?'home':'thread')+'"><button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button>'+(home?'<button data-composer-navigation-target="workspace-project"></button>':'')+'</div></main>';
  return p;
 };
 let p=create("home");f.apply();await settle();f.assertOn();
 const layer=f.doc.getElementById("dream-skin-wallpaper-layer");
 let checks=0;
 for(let i=0;i<Number(process.env.ROUNDS||30);i++){
  for(const phase of ["pending","thread","home"]){
   const old=p;p=create(phase);
   if(i%2){old.dataset.appShellActivePage="true";await settle();assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer")===layer,true,"overlap "+phase);old.dataset.appShellActivePage="false";checks++}
   old.remove();await settle();assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer")===layer,true,"recreated layer "+phase);f.assertOn();checks++;
  }
 }
 console.log("stable checks",checks);
 p=create("pending");p.removeAttribute("data-app-shell-active-page");await settle();f.assertClean();
 p.dataset.appShellActivePage="true";await settle();f.assertOn();
 p.insertAdjacentHTML("beforeend","<div data-dot-message></div>");await settle();f.assertClean();
});
test("pending composer reconstructed in pieces: no premature grant, revoke on conflict",async t=>{
 const {f,p,m}=future(t);
 m.innerHTML='<div data-user-message-bubble></div><div data-codex-composer-root data-composer-placement="thread"><div data-codex-composer="true"></div><button data-composer-navigation-target="permissions"></button><button data-composer-navigation-target="reasoning"></button></div>';
 f.apply();await settle();f.assertClean();
 m.insertAdjacentHTML("beforeend",'<div hidden aria-live="assertive" role="alert"></div>');await settle();f.assertOn();
 for(const mode of ["chat","work","unknown"]){f.win.history.replaceState({usr:{sidebarProductMode:mode}},"");f.apply();await settle();f.assertClean()}
 f.win.history.replaceState(null,"");f.apply();await settle();f.assertOn();
 p.dataset.settingsPanelSlug="general";await settle();f.assertClean();
});
test("interleave first prompt, negative destinations and rebuilt DOM",async t=>{
 const f=setup(t);
 const enter=()=>{const p=f.setSurface("codex","/index.html");f.doc.getElementById("rail").replaceChildren();p.removeAttribute("data-rail-home-surface");p.removeAttribute("data-rail-home-visit");
 p.innerHTML='<main data-codex-history-swipe-page="true" data-app-shell-main-surface="default"><section class="thread-scroll-container"><span data-thread-navigation-content="attachment"></span><div role="alert" aria-live="assertive" hidden></div></section><div data-codex-composer-root data-composer-placement="thread"><button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button></div></main>';return p};
 let p=enter();f.apply();await settle();f.assertOn();
 for(let i=0;i<40;i++){
  const mode=["work","chat","settings","review","dots"][i%5];
  p.replaceChildren(...p.cloneNode(true).childNodes);await settle();f.assertOn();
  const foreign=f.setSurface(mode,"/index.html");await settle();f.assertClean();
  p.remove();p=enter();foreign.remove();await settle();f.assertOn();
 }
 console.log("40 rebuilt pages and 40 protected round trips");
});
test("recorder saves structural rejection, replays it and captures recovery without text",async t=>{
 const {f,p,m}=future(t);f.apply();await settle();f.assertOn();
 const marker="PRIVATE-sample-314159";
 m.setAttribute("title",marker);m.insertAdjacentText("beforeend",marker);
 const old=m.querySelector("[data-app-action-timeline-scroll]");old.remove();await settle();f.assertClean();
 const raw=f.win.localStorage.getItem("dreamskin:flight:v1:1");
 assert.ok(raw);assert.equal(raw.includes(marker),false);
 const event=JSON.parse(raw);assert.equal(event.reason,"revoke");
 assert.equal(event.events.at(-1).replay,"structure-rejected");
 assert.equal(event.events[0].layer,true);
 m.appendChild(old);await settle();f.assertOn();
 f.win[guardKey].dispose();
 const after=JSON.parse(f.win.localStorage.getItem(event.key));assert.ok(after.events.some(e=>e.at>=event.at && e.trigger==="mount"&&e.layer));
});
test("detached replay reports accepted guard when only the artwork layer vanished",async t=>{
 const {f}=future(t);f.apply();await settle();f.assertOn();
 f.doc.getElementById("dream-skin-wallpaper-layer").remove();await settle();
 const rec=JSON.parse(f.win.localStorage.getItem("dreamskin:flight:v1:1"));
 assert.equal(rec.reason,"lost-layer");assert.equal(rec.events.at(-1).replay,"structure-accepted");
});
test("storage failure leaves guard active and evidence in memory",async t=>{
 const {f}=future(t);f.apply();await settle();f.win.localStorage.setItem=()=>{throw Error("quota")};
 f.win[guardKey].pickerError();assert.equal(f.win[guardKey].flight().failed,true);f.assertOn();
});

function sharedFrame(t,first=false) {
 const f=setup(t),p=f.setSurface("codex","/index.html");f.doc.getElementById("rail").replaceChildren();
 p.removeAttribute("data-rail-home-surface");p.removeAttribute("data-rail-home-visit");
 const outer=f.doc.createElement("div");p.before(outer);
 outer.innerHTML='<div data-app-shell-shared-local-frame="true"><main data-codex-history-swipe-page="true" data-app-shell-main-surface="default"><div data-app-shell-main-pane="true"><div data-app-shell-focus-area="main"></div></div><div><div data-app-shell-active-page="true"></div></div></main></div>';
 const main=outer.querySelector("main"),slot=main.querySelector("[data-app-shell-active-page]");
 if(first) main.prepend(slot.parentElement);
 main.querySelector("[data-app-shell-focus-area]").append(p);
 p.innerHTML='<div class="thread-scroll-container" data-app-action-timeline-scroll><div data-thread-find-target="conversation"><span data-local-conversation-user-anchor></span></div></div><div data-codex-composer-root data-composer-placement="thread"><button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button></div>';
 return {f,p,slot,main};
}
for(const first of [true,false])test("shared local frame: actual page and empty sibling "+first,async t=>{
 const {f,p,slot,main}=sharedFrame(t,first);f.apply();await settle();f.assertOn();
 assert.equal(f.doc.documentElement.dataset.dreamPage,"chat");
 const layer=f.doc.getElementById("dream-skin-wallpaper-layer");
 for(let i=0;i<30;i++){
  const extra=slot.cloneNode(false);slot.after(extra);await settle();assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer")===layer,true);
  extra.remove();await settle();f.assertOn();
 }
 slot.append(f.doc.createElement("div"));await settle();f.assertClean();
 slot.replaceChildren();await settle();f.assertOn();
 slot.textContent="other";await settle();f.assertClean();slot.replaceChildren();await settle();f.assertOn();
 main.parentElement.removeAttribute("data-app-shell-shared-local-frame");await settle();f.assertClean();
 main.parentElement.dataset.appShellSharedLocalFrame="true";await settle();f.assertOn();
 for(const mode of ["chat","work","unknown"]){f.win.history.replaceState({usr:{sidebarProductMode:mode}},"");f.apply();await settle();f.assertClean()}
});
function standalone(f,p){
 const next=f.doc.createElement("section");
 next.dataset.appShellActivePage="true";
 next.innerHTML='<main data-codex-history-swipe-page="true" data-app-shell-main-surface="default">'+p.innerHTML+'</main>';
 f.doc.getElementById("views").append(next);
 return next;
}
test("resume: 2 -> 3 -> 1 and reverse, retain identical art through loading",async t=>{
 const {f,p,main}=sharedFrame(t,true);f.apply();await settle();f.assertOn();
 const layer=f.doc.getElementById("dream-skin-wallpaper-layer"),outer=main.parentElement;
 for(let i=0;i<12;i++){
  const next=standalone(f,p);await settle();
  assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer")===layer,true,"lost at three pages");
  assert.equal(f.win[guardKey].isMounted(),false);
  await new Promise(r=>setTimeout(r,[472,950,120,15][i%4]));
  assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer")===layer,true,"lost during hold");
  outer.hidden=true;await settle();f.assertOn();assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer")===layer,true);
  outer.hidden=false;await settle();next.remove();await settle();f.assertOn();
  assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer")===layer,true,"lost on return");
 }
});
test("resume: never ignore an unrelated slot or foreign document",async t=>{
 const {f,p,main,slot}=sharedFrame(t,false);f.apply();await settle();f.assertOn();
 const next=standalone(f,p);await settle();slot.textContent="nonempty";await settle();f.assertClean();
 next.remove();slot.replaceChildren();await settle();f.assertOn();
 const empty=slot.cloneNode(false);main.parentElement.after(empty);await settle();f.assertClean();
 empty.remove();await settle();f.assertOn();const other=standalone(f,p);
 other.insertAdjacentHTML("beforeend","<div data-dot-message></div>");await settle();f.assertClean();
});
test("real 508+3063+2: timeline before conversation marker retains artwork",async t=>{
 const {f,p}=sharedFrame(t,false);f.apply();await settle();f.assertOn();
 const layer=f.doc.getElementById("dream-skin-wallpaper-layer");
 const next=standalone(f,p);const scroll=next.querySelector(".thread-scroll-container");scroll.replaceChildren();
 await settle();assert.equal(layer===f.doc.getElementById(layer.id),true,"loading thread lost art");
 await new Promise(r=>setTimeout(r,480));assert.equal(layer===f.doc.getElementById(layer.id),true);
 p.closest("[data-app-shell-shared-local-frame]").remove();await settle();f.assertOn();assert.equal(layer===f.doc.getElementById(layer.id),true);
 scroll.innerHTML='<div data-thread-find-target="conversation"><div data-local-conversation-user-anchor></div></div>';await settle();f.assertOn();
});
test("native imageOverlay with hidden shared frame and no old toolbar retains only existing wallpaper",async t=>{
 const {f,p,main}=sharedFrame(t,true);f.apply();await settle();f.assertOn();
 const layer=f.doc.getElementById("dream-skin-wallpaper-layer"),shell=main.parentElement;
 const overlay=f.doc.createElement("div");overlay.className="codex-dialog-overlay dimmedOverlay-H4rmER imageOverlay-_cSMvD";
 for(let i=0;i<8;i++){
  shell.setAttribute("aria-hidden","true");f.doc.body.append(overlay);await settle();
  assert.equal(f.doc.getElementById(layer.id)===layer,true,"native preview dropped layer");assert.equal(shell.getAttribute("aria-hidden"),"true");
  assert.equal(f.win[guardKey].isMounted(),false);
  shell.removeAttribute("aria-hidden");overlay.remove();await settle();f.assertOn();assert.equal(f.doc.getElementById(layer.id)===layer,true);
 }
 shell.setAttribute("aria-hidden","true");f.doc.body.append(overlay);await settle();
 p.dataset.appShellActivePage="false";await settle();f.assertClean();
});
test("image overlay cannot authorize a new page or suppress a foreign identity",async t=>{
 const {f,p,main}=sharedFrame(t,true);const shell=main.parentElement;
 shell.setAttribute("aria-hidden","true");f.doc.body.insertAdjacentHTML("beforeend",'<div class="codex-dialog-overlay imageOverlay-new"></div>');f.apply();await settle();f.assertClean();
 shell.removeAttribute("aria-hidden");await settle();f.assertOn();
 shell.setAttribute("aria-hidden","true");f.setSurface("work","/index.html");await settle();f.assertClean();
});
test("boot hidden: restore lost layer and cleared image on first visibility without timer",async t=>{
 const {f,p}=sharedFrame(t,false);
 let hidden=true;Object.defineProperty(f.doc,"hidden",{get:()=>hidden,configurable:true});
 f.apply();await settle();f.assertOn();
 for(const mode of ["remove","empty","opacity"]){
   hidden=true;f.doc.dispatchEvent(new f.win.Event("visibilitychange"));
   const layer=f.doc.getElementById("dream-skin-wallpaper-layer");
   if(mode==="remove") layer.remove();
   if(mode==="empty") layer.style.backgroundImage="";
   if(mode==="opacity") layer.style.opacity="0";
   await settle();hidden=false;f.doc.dispatchEvent(new f.win.Event("visibilitychange"));await settle();
   f.assertOn();const restored=f.doc.getElementById("dream-skin-wallpaper-layer");
   assert.ok(restored.style.backgroundImage.includes("url("));assert.notEqual(restored.style.opacity,"0");
 }
});
test("boot delayed shell, old thread scroll, gallery next/previous, close, resume and return",async t=>{
 const f=setup(t);f.apply();await settle();f.assertClean();
 const p=f.setSurface("codex","/index.html");f.doc.getElementById("rail").replaceChildren();p.removeAttribute("data-rail-home-surface");p.removeAttribute("data-rail-home-visit");
 await settle();f.assertClean();
 p.innerHTML='<main data-codex-history-swipe-page="true" data-app-shell-main-surface="default"><div data-codex-composer-root data-composer-placement="home"><button data-composer-navigation-target="permissions"></button><button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="workspace-project"></button></div></main>';
 await settle();f.assertOn();
 const main=p.firstChild,composer=main.firstChild;
 const art=f.doc.getElementById("dream-skin-wallpaper-layer");
 composer.dataset.composerPlacement="thread";composer.lastChild.remove();
 main.insertAdjacentHTML("afterbegin",'<div class="thread-scroll-container" data-app-action-timeline-scroll><div data-thread-find-target="conversation"><div data-local-conversation-user-anchor></div></div></div>');
 await settle();f.assertOn();
 const mask=f.doc.createElement("div");mask.className="codex-dialog-overlay imageOverlay-test";mask.innerHTML='<button data-image-preview-navigation></button><img>';
 for(let i=0;i<10;i++){
   const scroll=main.firstChild;
   scroll.dispatchEvent(new f.win.Event("scroll"));scroll.firstChild.replaceChildren();await settle();
   p.setAttribute("aria-hidden","true");f.doc.body.append(mask);await settle();
   for(const j of [1,2,3,2,1]){
     mask.lastChild.replaceWith(f.doc.createElement("img"));
     mask.dispatchEvent(new f.win.WheelEvent("wheel",{deltaY:j%2?-120:120}));await settle();
     assert.equal(f.doc.getElementById(art.id)===art,true);assert.equal(f.win[guardKey].isMounted(),false);
   }
   mask.remove();p.removeAttribute("aria-hidden");await settle();f.assertOn();
   scroll.firstChild.innerHTML="<div data-local-conversation-user-anchor></div>";await settle();
   assert.equal(f.doc.getElementById(art.id)===art,true);
 }
 f.setSurface("work","/");await settle();f.assertClean();
});
test("boot unknown and hidden protected views stay clean after repeated focus and preview",async t=>{
 const f=setup(t);f.apply();
 for(const mode of ["unknown","work","chat","settings","review","dots"]){
  const p=f.setSurface(mode,"/index.html");p.insertAdjacentHTML("beforeend",'<div class="codex-dialog-overlay imageOverlay-x"><img></div>');
  f.win.dispatchEvent(new f.win.Event("focus"));f.doc.dispatchEvent(new f.win.Event("visibilitychange"));await settle();f.assertClean();
 }
});
test("boot OFF survives rapid foreground, gallery, route replacement and stale ON",async t=>{
 const {f,p,main}=sharedFrame(t,true);f.apply();await settle();f.assertOn();
 f.win[stateKey].setWallpaperEnabled(false);
 const shell=main.parentElement,mask=f.doc.createElement("div");mask.className="codex-dialog-overlay imageOverlay-test";
 for(let i=0;i<15;i++){
   shell.setAttribute("inert","");f.doc.body.append(mask);await settle();
   assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer"),null);
   shell.removeAttribute("inert");mask.remove();f.win.dispatchEvent(new f.win.Event("focus"));f.doc.dispatchEvent(new f.win.Event("visibilitychange"));
   f.apply(loaded.payload.replaceAll(loaded.revision,"stale-on-"+i));await settle();
   assert.equal(f.win[stateKey].wallpaperEnabled,false);assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer"),null);
 }
 f.setSurface("settings","/settings");await settle();f.assertClean();
 f.setSurface("codex","/local/reopen");await settle();assert.equal(f.win[stateKey].wallpaperEnabled,false);assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer"),null);
});
function archiveHome(f){
 const p=f.setSurface("codex","/index.html");
 f.doc.getElementById("rail").replaceChildren();
 p.removeAttribute("data-rail-home-surface");p.removeAttribute("data-rail-home-visit");
 p.innerHTML='<main data-codex-history-swipe-page="true" data-app-shell-main-surface="default"><div data-codex-composer-root data-composer-placement="home"><div data-codex-composer="true"></div><button data-composer-navigation-target="permissions"></button><button data-composer-navigation-target="reasoning"></button></div></main>';
 return p;
}
test("archive to pending home keeps original layer for 407ms then commits without picker permission",async t=>{
 const {f,p}=future(t);f.apply();await settle();f.assertOn();
 const art=f.doc.getElementById("dream-skin-wallpaper-layer");
 const home=archiveHome(f);p.remove();await settle();
 for(const ms of [75,332]){
  await new Promise(r=>setTimeout(r,ms));
  assert.equal(f.doc.getElementById(art.id)===art,true,"archive gap");
  assert.equal(f.win[guardKey].isMounted(),false);
 }
 home.querySelector("[data-codex-composer-root]").insertAdjacentHTML("beforeend",'<button data-composer-navigation-target="workspace-project"></button>');
 await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);
});
test("archive gap never grants cold home or persists into protected destinations",async t=>{
 const f=setup(t);archiveHome(f);f.apply();await settle();f.assertClean();
 for(const mode of ["chat","work","review","settings","dots","unknown"]){
  const p=f.setSurface("codex","/index.html",{kind:"local-thread"});f.doc.getElementById("rail").replaceChildren();
  p.innerHTML='<button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button>';await settle();f.assertOn();
  const home=archiveHome(f);await settle();f.assertOn();
  f.setSurface(mode,"/index.html");await settle();f.assertClean();
 }
});
function viewerThread(f){
 const page=f.setSurface("codex","/index.html");f.doc.getElementById("rail").replaceChildren();
 page.removeAttribute("data-rail-home-visit");page.removeAttribute("data-rail-home-surface");
 page.innerHTML='<main data-codex-history-swipe-page="true" data-app-shell-main-surface="default"><div class="thread-scroll-container" data-app-action-timeline-scroll><div data-thread-find-target="conversation"><span data-local-conversation-user-anchor></span><div data-user-message-bubble></div></div></div><div data-codex-composer-root data-composer-placement="thread"><div data-codex-composer="true"></div><button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button></div></main>';
 return page;
}
for(const variant of ["mask","toolbar"])test("visible thread preview keeps art without composer: "+variant,async t=>{
 const f=setup(t),p=viewerThread(f);f.apply();await settle();f.assertOn();
 const art=f.doc.getElementById("dream-skin-wallpaper-layer"),main=p.firstChild,editor=main.lastChild;
 const dialog=f.doc.createElement("div");dialog.setAttribute("role","dialog");dialog.innerHTML='<img>';
 const mask=f.doc.createElement("div");mask.className="codex-dialog-overlay imageOverlay-test";
 if(variant==="toolbar")dialog.insertAdjacentHTML("beforeend","<div data-image-preview-toolbar></div>");
 for(let i=0;i<4;i++){
   editor.remove();main.firstChild.setAttribute("aria-hidden","true");if(variant==="mask")f.doc.body.append(mask);f.doc.body.append(dialog);await settle();
   for(let j=0;j<3;j++){
     dialog.firstChild.replaceWith(f.doc.createElement("img"));await settle();
     assert.equal(f.doc.getElementById(art.id)===art,true,"preview lost art");
     assert.equal(f.win[guardKey].isMounted(),false);
   }
   main.firstChild.removeAttribute("aria-hidden");main.append(editor);dialog.remove();mask.remove();await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);
 }
 const home=archiveHome(f);await settle();assert.equal(f.doc.getElementById(art.id)===art,true);
 home.querySelector("[data-codex-composer-root]").insertAdjacentHTML("beforeend",'<button data-composer-navigation-target="workspace-project"></button>');await settle();f.assertOn();
});
test("viewer cannot grant an unowned thread or carry over into Work",async t=>{
 const f=setup(t),p=viewerThread(f),root=p.firstChild,editor=root.lastChild;
 editor.remove();root.firstChild.setAttribute("aria-hidden","true");f.doc.body.insertAdjacentHTML("beforeend",'<div class="codex-dialog-overlay imageOverlay-test"></div>');
 f.apply();await settle();f.assertClean();root.firstChild.removeAttribute("aria-hidden");root.append(editor);await settle();f.assertOn();
 editor.remove();await settle();f.setSurface("work","/index.html");await settle();f.assertClean();
});
test("5555 preview bootstraps no controls during replacement of main or entire transcript page",async t=>{
 const f=setup(t);let p=viewerThread(f);f.apply();await settle();f.assertOn();
 const art=f.doc.getElementById("dream-skin-wallpaper-layer");
 for(const phase of ["hide-main","new-main","new-page","new-page"]){
   if(phase==="new-page"){const prev=p;p=viewerThread(f);prev.remove()}
   if(phase==="new-main")p.replaceChildren(p.firstChild.cloneNode(true));
   const m=p.firstChild,scroll=m.firstChild,root=m.lastChild;root.remove();
   const hidden=phase==="hide-main"?m:scroll;hidden.setAttribute("aria-hidden","true");
   const veil=f.doc.createElement("div"),dlg=f.doc.createElement("div");veil.className="codex-dialog-overlay imageOverlay-test";dlg.setAttribute("role","dialog");dlg.innerHTML="<div data-image-preview-toolbar></div><img><div data-image-preview-composer></div>";
   f.doc.body.append(veil,dlg);await settle();
   assert.equal(f.doc.getElementById(art.id)===art,true,phase);assert.equal(f.win[guardKey].isMounted(),false);
   dlg.querySelector("img").replaceWith(f.doc.createElement("img"));await settle();
   assert.equal(f.doc.getElementById(art.id)===art,true);
   hidden.removeAttribute("aria-hidden");m.append(root);veil.remove();dlg.remove();await settle();f.assertOn();
 }
});

test("perf streaming and polling reuse proof without a full scan",async t=>{
 const f=setup(t),page=viewerThread(f); f.apply(); await settle();f.assertOn();
 const body=page.querySelector("[data-thread-find-target]");
 const feed=f.doc.createElement("div");feed.className="_markdown-demo";body.append(feed);
 await settle();
 const guard=f.win[guardKey],layer=f.doc.getElementById("dream-skin-wallpaper-layer");
 assert.equal(guard.isMounted(),true);
 let scans=0;
 const original=f.doc.querySelectorAll;
 f.doc.querySelectorAll=function(selector){
  if(selector==='[data-sidebar-destination][aria-current="page"]')scans++;
  return original.call(this,selector);
 };
 try{
  for(let i=0;i<170;i++){
   feed.textContent="row "+i;feed.classList.toggle("active");feed.append(f.doc.createElement("span"));
   assert.equal(guard.isMounted(),true);await Promise.resolve();
  }
  assert.equal(scans,0,"cosmetic updates must not rescan the whole document");
  assert.ok(guard.performanceCounters().hits>=170);
  assert.equal(f.doc.getElementById(layer.id),layer);
 }finally{delete f.doc.querySelectorAll}
});
for(const marker of ["class","src","rail","review","hidden","inert","chat-child","new-product","settings","page-flip"]){
 test("perf synchronous veto before callback "+marker,async t=>{
  const f=setup(t),page=viewerThread(f);const el=f.doc.createElement(marker==="src"?"iframe":"div");
  page.lastChild.append(el); f.apply();await settle();f.assertOn();
  const guard=f.win[guardKey];assert.equal(guard.isMounted(),true);
  if(marker==="class")el.className="messaging-root";
  if(marker==="src")el.setAttribute("src","about:blank#orbit-character");
  if(marker==="rail"||marker==="new-product"){
    el.dataset.sidebarDestination="builtin:codex";el.setAttribute("aria-current","page");
    el.dataset.slateSidebarPeekProductMode=marker==="rail"?"work":"future-unknown";
  }
  if(marker==="settings")el.setAttribute("data-settings-panel-slug","appearance");
  if(marker==="review")el.setAttribute("data-code-review-display-no-drag","");
  if(marker==="hidden"||marker==="inert")page.parentElement.setAttribute(marker,"");
  if(marker==="chat-child")el.innerHTML="<span><span data-chatgpt-conversation-root></span></span>";
  if(marker==="page-flip")page.setAttribute("data-app-shell-active-page","false");
  assert.equal(guard.isMounted(),false,"stale synchronous write permit");
  await settle(); f.assertClean();
 });
}
test("perf proof excludes replaced bridge, history mutation and generation",async t=>{
 const f=setup(t);viewerThread(f);f.apply();await settle();const guard=f.win[guardKey];
 assert.equal(guard.isMounted(),true);const bridge=f.win.electronBridge;
 delete f.win.electronBridge;assert.equal(guard.isMounted(),false);
 f.win.electronBridge=bridge;assert.equal(guard.isMounted(),true);
 f.win.history.replaceState({usr:{sidebarProductMode:"work"}},"");
 assert.equal(guard.isMounted(),false);
 f.win.history.replaceState(null,"");
 assert.equal(guard.isMounted(),true);
 f.win.navigation.dispatchEvent(new f.win.Event("navigate"));
 assert.equal(guard.isMounted(),false);f.assertClean();
});
test("perf synchronous recheck retains observer delivery without stale mount",async t=>{
 const f=setup(t),p=viewerThread(f);f.apply();await settle();
 const guard=f.win[guardKey],art=f.doc.getElementById("dream-skin-wallpaper-layer");
 const count=f.liveObservers();assert.equal(guard.isMounted(),true);
 for(let i=0;i<20;i++){
  const old=p.firstChild,clone=old.cloneNode(true);p.replaceChildren(clone);
  assert.equal(guard.isMounted(),false);
  await settle();f.assertOn();assert.equal(guard.isMounted(),true);
  assert.equal(f.doc.getElementById(art.id),art);assert.equal(f.liveObservers(),count);
 }
 p.setAttribute("data-settings-panel-slug","general");
 assert.equal(guard.isMounted(),false);guard.dispose();await settle();
 assert.equal(f.liveObservers(),0);f.assertClean();
});
test("perf streaming with late class veto and no explicit read",async t=>{
 const f=setup(t),p=viewerThread(f);f.apply();await settle();f.assertOn();
 const marker=f.doc.createElement("span");p.firstChild.append(marker);await settle();f.assertOn();
 marker.classList.add("messaging-root");await settle();f.assertClean();
 marker.classList.remove("messaging-root");await settle();f.assertOn();
});


test("perf two rapid external layer losses recover, OFF and protected stay clean",async t=>{
 const f=setup(t);const page=viewerThread(f);f.apply();await settle();
 const layer=()=>f.doc.getElementById("dream-skin-wallpaper-layer");
 f.assertOn();
 for(let i=0;i<3;i++){
   layer().remove();await settle();await new Promise(r=>setTimeout(r,45));
   assert.ok(layer(),"missing after loss "+(i+1));assert.equal(f.doc.querySelectorAll('#dream-skin-wallpaper-layer').length,1);
 }
 layer().remove();f.win[stateKey].setWallpaperEnabled(false);await settle();
 await new Promise(r=>setTimeout(r,70));assert.equal(layer(),null);
 f.win[stateKey].setWallpaperEnabled(true);await settle();assert.ok(layer());
 layer().remove();page.setAttribute("data-settings-panel-slug","appearance");
 await settle();await new Promise(r=>setTimeout(r,80));f.assertClean();
});
test("perf loss during hidden page recovers on focus only",async t=>{
 const f=setup(t);viewerThread(f);f.apply();await settle();f.assertOn();
 Object.defineProperty(f.doc,"hidden",{value:true,configurable:true});
 f.doc.dispatchEvent(new f.win.Event("visibilitychange"));const layer=()=>f.doc.getElementById("dream-skin-wallpaper-layer");layer().remove();
 await settle();assert.equal(layer(),null);Object.defineProperty(f.doc,"hidden",{value:false,configurable:true});
 f.doc.dispatchEvent(new f.win.Event("visibilitychange"));await settle();f.assertOn();
});


test("perf body replacement rebinds guard and observers without a new route",async t=>{
 const f=setup(t);viewerThread(f);f.apply();await settle();f.assertOn();
 const {doc,win}=f,g=win[guardKey],live=f.liveObservers();
 for(let i=0;i<6;i++){
  const old=doc.body,next=doc.createElement("body"),root=doc.getElementById("root");
  next.append(root);old.replaceWith(next);assert.equal(g.isMounted(),false);
  await settle();f.assertOn();assert.equal(f.liveObservers(),live);
  assert.equal(doc.querySelectorAll("#dream-skin-wallpaper-layer").length,1);
 }
 const layer=doc.getElementById("dream-skin-wallpaper-layer");layer.remove();g.dispose();await settle();
 await new Promise(r=>setTimeout(r,60));f.assertClean();assert.equal(f.liveObservers(),0);
});
test("perf repair backoff coalesces churn and cancels when OFF",async t=>{
 const f=setup(t);viewerThread(f);f.apply();await settle();f.assertOn();
 const {doc,win}=f,guard=win[guardKey];const layer=()=>doc.getElementById("dream-skin-wallpaper-layer");
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 for(let i=0;i<5;i++){
  assert.ok(layer());layer().remove();await wait(46);
 }
 assert.equal(layer(),null);assert.ok(guard.performanceCounters().throttled>0);
 win[stateKey].setWallpaperEnabled(false);await wait(330);assert.equal(layer(),null);
 win[stateKey].setWallpaperEnabled(true);await wait(36);f.assertOn();
});


test("perf transcript position markers do not invalidate navigation proof",async t=>{
 const f=setup(t),p=viewerThread(f);const g=()=>f.win[guardKey];
 const index=f.doc.createElement("aside"),a=f.doc.createElement("button"),b=f.doc.createElement("button");
 index.append(a,b);p.firstChild.prepend(index);f.apply();await settle();f.assertOn();
 assert.ok(g().isMounted());
 const before=g().performanceCounters().scans;
 for(let i=0;i<120;i++){
  const active=i%2?a:b,other=i%2?b:a;
  other.removeAttribute("aria-current");
  active.setAttribute("aria-current",i%3===0?"page":"location");await Promise.resolve();
  assert.ok(g().isMounted());
 }
 assert.equal(g().performanceCounters().scans,before,"position indicator rescanned host");
 assert.equal(f.doc.querySelectorAll('#dream-skin-wallpaper-layer').length,1);
});
for(const product of ["work","chat","other"])test("perf real sidebar selection always revokes "+product,async t=>{
 const f=setup(t);viewerThread(f);
 const nav=f.doc.createElement("button");nav.setAttribute("data-sidebar-destination","builtin:home");
 nav.setAttribute("data-slate-sidebar-peek-product-mode",product);
 nav.setAttribute("aria-current","false");f.doc.getElementById("rail").append(nav);
 f.apply();await settle();f.assertOn();
 const g=f.win[guardKey];assert.equal(g.isMounted(),true);
 nav.setAttribute("aria-current","page");assert.equal(g.isMounted(),false);await settle();f.assertClean();
 nav.removeAttribute("aria-current");await settle();f.assertOn();
 nav.setAttribute("aria-current","page");await settle();f.assertClean();
});
test("perf position marker becomes host rail in the same task",async t=>{
 const f=setup(t);viewerThread(f);f.apply();await settle();
 const nav=f.doc.createElement("button");f.doc.getElementById("rail").append(nav);
 nav.setAttribute("aria-current","page");assert.ok(f.win[guardKey].isMounted());
 nav.setAttribute("data-sidebar-destination","builtin:home");
 assert.equal(f.win[guardKey].isMounted(),false);await settle();f.assertClean();
});


test("perf quick OFF rebuild ON keeps both originals available offline",async t=>{
 const f=setup(t),page=viewerThread(f);let shell="light";f.win.electronBridge.getSystemThemeVariant=()=>shell;
 f.apply(loaded.payload.replace(/"autoMode":"[^"]+"/g,'"autoMode":"codex"').replaceAll('"autoAppearance":false','"autoAppearance":true'));
 await settle();f.assertOn();
 const key="paired-night";const state=()=>f.win[stateKey];state().preloadArt(key,"image/png",loaded.artBase64,{id:key,appearance:"dark",artKey:key});
 const count=f.liveObservers(),gate=state();
 gate.setWallpaperEnabled(false);await settle();
 for(let i=0;i<5;i++){
  const previous=state(),deadline=f.win.__CODEX_DREAM_SKIN_ART_CACHE__?.offUntil;
  page.firstChild.replaceWith(page.firstChild.cloneNode(true));await settle();
  assert.equal(f.liveObservers(),count);
  assert.equal(state().wallpaperEnabled,false);assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer"),null);
  assert.equal(state().getDiagnostics().artCacheKeys.length,2,"lost counterpart");
  assert.equal(state().getDiagnostics().metrics.artCacheDecodes,0);
  assert.equal(previous.setWallpaperEnabled(true),false);
  assert.ok(Number.isFinite(deadline));assert.equal(f.win.__CODEX_DREAM_SKIN_ART_CACHE__.offUntil,deadline);
 }
 state().setWallpaperEnabled(true);shell="dark";state().ensure({root:true,preferredShell:shell});await settle();
 assert.equal(state().getDiagnostics().themeId,key);f.assertOn();
 state().setWallpaperEnabled(false);f.setSurface("work","/work");await settle();f.assertClean();
 assert.equal(f.win.__CODEX_DREAM_SKIN_ART_CACHE__,undefined);assert.equal(f.win.__CODEX_DREAM_SKIN_PEER_THEMES__,undefined);
});
test("perf cold OFF late preload and stale ON recipe cannot decode a 4K image",async t=>{
 const f=setup(t);viewerThread(f);f.apply();await settle();
 f.win[stateKey].setWallpaperEnabled(false);
 f.setSurface("chat","/");await settle();f.assertClean();
 viewerThread(f);await settle();const s=f.win[stateKey];
 assert.equal(s.wallpaperEnabled,false);
 assert.equal(s.getDiagnostics().metrics.artCacheDecodes,0);
 s.preloadArt("late","image/png",loaded.artBase64,{id:"late",appearance:"dark",artKey:"late"});
 assert.equal(s.getDiagnostics().metrics.artCacheDecodes,0);assert.equal(s.hasArtKey("late"),false);
 assert.equal(f.doc.getElementById("dream-skin-wallpaper-layer"),null);
});


test("perf same-revision full reconnect restores an empty ON recipe once",async t=>{
 const f=setup(t);viewerThread(f);f.apply(loaded.slimPayload);await settle();
 const key=loaded.artKey;
 const old=f.win[stateKey],count=f.liveObservers();
 assert.ok(old.wallpaperEnabled);assert.equal(old.hasArtKey(key),false);assert.ok(!old.artUrl);
 f.apply(loaded.slimPayload);await settle();
 assert.equal(f.win[stateKey]===old,true,"an empty recipe cannot repair missing bytes");
 const layer=f.doc.getElementById("dream-skin-wallpaper-layer");
 f.apply(loaded.payload);await settle();const live=f.win[stateKey];
 assert.ok(live.hasArtKey(key)&&live.artUrl,'full recipe did not repair cold ON');
 assert.equal(f.doc.getElementById(layer.id)===layer,true);
 assert.equal(f.liveObservers(),count);assert.equal(live.getDiagnostics().metrics.artCacheDecodes,1);
 for(let i=0;i<6;i++){f.apply(loaded.payload);await settle()}
 assert.equal(f.win[stateKey]===live,true);assert.equal(f.liveObservers(),count);
 assert.equal(live.getDiagnostics().metrics.artCacheDecodes,1);
});

// A verified home can become non-interactive while the first send is committing.
// These handoffs may retain one prior layer but cannot authorize new writes.
function signedHome(f) {
 const p=archiveHome(f),root=p.querySelector('[data-codex-composer-root]');
 root.insertAdjacentHTML('beforeend','<button data-composer-navigation-target="workspace-project"></button>');
 return {p,root};
}
function waitingThread(f,keepOld=false,before=false) {
 const views=f.doc.getElementById("views");
 const old=views.querySelector('[data-app-shell-active-page="true"]');
 const p=viewerThread(f);
 if(keepOld&&old)old.dataset.appShellActivePage="true";
 const main=p.firstElementChild,scroll=main.firstElementChild,content=scroll.firstElementChild;
 const outer=f.doc.createElement('div');
 outer.dataset.appShellSharedLocalFrame="true";
 p.before(outer);
 outer.append(main);
 const focus=f.doc.createElement('div'),pane=f.doc.createElement('div'),slot=f.doc.createElement('div');
 focus.dataset.appShellFocusArea="main";pane.dataset.appShellMainPane="true";slot.dataset.appShellActivePage="true";
 p.append(...main.children);pane.append(focus);focus.append(p);
 if(before)main.append(slot,pane);else main.append(pane,slot);
 content.remove();
 return {outer,main,p,scroll,content,root:p.lastElementChild,slot};
}
function sameArt(f,layer,stage) {
 assert.equal(f.doc.getElementById('dream-skin-wallpaper-layer')===layer,true,stage);
 assert.equal(f.doc.querySelectorAll('#dream-skin-wallpaper-layer').length,1,stage);
 assert.equal(f.win[guardKey].isMounted(),false,stage+' write permission');
 assert.equal(f.win[guardKey].generationForArt(),null,stage+' stale generation');
}
test('new chat: first send holds verified home for 310ms then pending bubble and commit',async t=>{
 const f=setup(t),{p,root}=signedHome(f);f.apply();await settle();f.assertOn();
 const layer=f.doc.getElementById('dream-skin-wallpaper-layer'),g=f.win[guardKey],gen=g.generationForArt();
 root.setAttribute('inert','');assert.equal(g.isMounted(),false);await settle();
 sameArt(f,layer,'submit');await new Promise(r=>setTimeout(r,310));sameArt(f,layer,'server wait');
 const next=waitingThread(f);p.remove();next.scroll.innerHTML='<div data-user-message-bubble></div><div role="alert" aria-live="assertive"></div>';
 await settle();f.assertOn();assert.ok(g.generationForArt()>gen);
 next.scroll.replaceChildren(next.content);await settle();f.assertOn();
 assert.equal(layer===f.doc.getElementById(layer.id),true);
 assert.equal(g.getTimeline().some(e=>e.event.startsWith('revoke:')),false);
});
test('new chat: verified home control visibility, recovery and fresh permit',async t=>{
 const f=setup(t),{root}=signedHome(f);f.apply();await settle();f.assertOn();
 const layer=f.doc.getElementById('dream-skin-wallpaper-layer'),g=f.win[guardKey];
 for(const [node,attr] of [[root,'aria-hidden'],[root.parentElement,'inert'],[root.lastElementChild,'hidden'],[root.querySelector('button'),'aria-hidden']]){
   const gen=g.generationForArt();node.setAttribute(attr,'true');await settle();sameArt(f,layer,'control transition');
   f.apply();await settle();sameArt(f,layer,'payload replay');
   node.removeAttribute(attr);await settle();assert.ok(g.generationForArt()>gen);assert.equal(layer===f.doc.getElementById(layer.id),true);
 }
 const project=root.lastElementChild;project.remove();await settle();sameArt(f,layer,'selector remount');
 root.append(project);await settle();f.assertOn();assert.equal(layer===f.doc.getElementById(layer.id),true);
});
test('new chat: shared focused timeline 503 plus empty 2 retains art through 220ms and reload',async t=>{
 const f=setup(t);let current=viewerThread(f);f.apply();await settle();f.assertOn();
 const layer=f.doc.getElementById('dream-skin-wallpaper-layer'),g=f.win[guardKey];
 for(const before of [false,true]){
   const q=waitingThread(f,false,before);current.remove();await settle();sameArt(f,layer,'focused timeline');
   const e=g.flight().samples.at(-1);assert.equal(e['pane'+Number(before)],503);assert.equal(e['pane'+Number(!before)],2);
   await new Promise(r=>setTimeout(r,220));sameArt(f,layer,'delayed transcript');
   f.apply();await settle();sameArt(f,layer,'fresh payload');
   q.scroll.append(q.content);await settle();f.assertOn();assert.equal(layer===f.doc.getElementById(layer.id),true);
   q.content.remove();await settle();sameArt(f,layer,'second rebuild');
   current=viewerThread(f);q.outer.remove();await settle();f.assertOn();assert.equal(layer===f.doc.getElementById(layer.id),true);
 }
});
test('new chat: overlap standalone and pre-anchor shared thread then single commit',async t=>{
 const f=setup(t),p=viewerThread(f);f.apply();await settle();f.assertOn();
 const art=f.doc.getElementById('dream-skin-wallpaper-layer'),q=waitingThread(f,true);
 await settle();sameArt(f,art,'overlap');p.remove();await settle();sameArt(f,art,'old page removed');
 q.scroll.append(q.content);await settle();f.assertOn();assert.equal(art===f.doc.getElementById(art.id),true);
});
test('new chat: no cold admission for inert home or incomplete shared frame',async t=>{
 const f=setup(t),{p,root}=signedHome(f);root.setAttribute('inert','');f.apply();await settle();f.assertClean();
 const q=waitingThread(f);p.remove();await settle();f.assertClean();assert.equal(f.win[guardKey].generationForArt(),null);
 q.scroll.append(q.content);await settle();f.assertOn();
});
test('new chat: no home transfer to lookalikes, replaced owner or missing signals',async t=>{
 for(const change of [
  ({p})=>p.firstChild.replaceWith(p.firstChild.cloneNode(true)),
  ({root})=>root.querySelector('[data-codex-composer]').remove(),
  ({root})=>root.querySelector('button').remove(),
  ({p})=>p.setAttribute('data-rail-home-visit','foreign'),
  ({root})=>root.insertAdjacentHTML('afterend','<div data-chatgpt-conversation-root></div>'),
  ({p})=>p.insertAdjacentHTML('beforeend','<div data-code-review-display-no-drag></div>'),
  ({p})=>p.insertAdjacentHTML('beforeend','<div data-settings-panel-slug></div>'),
  ({p})=>p.insertAdjacentHTML('beforeend','<div data-dot-message></div>'),
  ({p})=>p.insertAdjacentHTML('beforeend','<div class="messaging-root"></div>'),
  ({p})=>p.insertAdjacentHTML('beforeend','<div class="thread-scroll-container"></div>'),
  ({p})=>p.setAttribute('data-app-shell-active-page','false')
 ]){
   const f=setup(t),home=signedHome(f);f.apply();await settle();f.assertOn();
   home.root.setAttribute('inert','');change(home);await settle();f.assertClean();
 }
});
test('new chat: empty sibling, isolated controls, protected routes and foreign identity veto',async t=>{
 for(const change of [
   q=>q.slot.append('x'),q=>q.slot.setAttribute('role','dialog'),q=>q.slot.setAttribute('data-rail-home-visit','other'),
   q=>q.root.remove(),q=>q.root.setAttribute('inert',''),q=>q.scroll.hidden=true,
   q=>q.root.querySelector('[data-codex-composer]').remove(),q=>q.root.querySelector('button').remove(),
   q=>q.scroll.removeAttribute('data-app-action-timeline-scroll'),q=>q.scroll.className='plain',
   q=>q.outer.removeAttribute('data-app-shell-shared-local-frame'),
   q=>q.p.insertAdjacentHTML('beforeend','<div data-dot-message></div>'),
   q=>q.p.insertAdjacentHTML('beforeend','<div data-chatgpt-conversation-root></div>'),
   q=>q.p.insertAdjacentHTML('beforeend','<div data-settings-panel-slug></div>'),
   q=>q.p.insertAdjacentHTML('beforeend','<div data-code-review-display-no-drag></div>'),
   q=>q.p.insertAdjacentHTML('beforeend','<div data-codex-composer-root data-composer-placement="home"></div>'),
   q=>q.p.setAttribute('data-rail-home-surface','other'),
   (q,f)=>f.win.history.replaceState({key:'unknown'},''),
   ...['chat','work','future'].map(mode=>(q,f)=>f.win.history.replaceState({usr:{sidebarProductMode:mode}},''))
 ]){
   const f=setup(t),p=viewerThread(f);f.apply();await settle();f.assertOn();
   const q=waitingThread(f);p.remove();change(q,f);await settle();f.assertClean();
 }
});
test('new chat: cross-window OFF during handoff revokes immediately and stale ON stays fenced',async t=>{
 for(const step of ['home','shared']){
   const f=setup(t),{root}=signedHome(f);f.apply();await settle();f.assertOn();
   const g=f.win[guardKey],layer=f.doc.getElementById('dream-skin-wallpaper-layer');
   if(step==='home')root.setAttribute('inert','');else waitingThread(f);
   await settle();sameArt(f,layer,step);
   const epoch=g.preferences.current().version+5;
   assert.equal(g.syncPreference({id:'remote-off',version:epoch,enabled:false}),true);
   assert.equal(f.doc.getElementById(layer.id),null);await settle();f.assertClean();
   assert.equal(g.syncPreference({id:'stale-on',version:epoch-1,enabled:true}),false);
   f.apply();await settle();f.assertClean();
   f.doc.getElementById('views').replaceChildren();viewerThread(f);await settle();
   assert.equal(f.win[stateKey].wallpaperEnabled,false);assert.equal(f.doc.getElementById(layer.id),null);
 }
});


// There are two independent native preview families. A regular dialog or an
// image inside a settings card is not the full-screen single-image surface.
function compactImage(f,scope) {
 const {doc}=f,portal=doc.createElement('div');
 portal.innerHTML='<div class="codex-dialog-overlay inset-0 fixed" data-state="open" aria-hidden="true"></div><div class="codex-dialog fixed inset-0 bg-transparent backdrop-blur-none" role="dialog" data-state="open"><div data-right-window-controls><div data-testid="image-preview-dismiss-area"><img></div></div></div>';
 doc.body.append(portal);scope.setAttribute('aria-hidden','true');
 const mask=portal.firstElementChild,dialog=portal.lastElementChild,stage=dialog.firstElementChild.firstElementChild;
 const close=()=>{portal.remove();scope.removeAttribute('aria-hidden')};
 return {portal,mask,dialog,stage,close};
}
test('compact viewer: main hidden for full window retains previous thread through media swaps',async t=>{
 const f=setup(t),p=viewerThread(f);f.apply();await settle();f.assertOn();
 const art=f.doc.getElementById('dream-skin-wallpaper-layer'),g=f.win[guardKey];
 const m=compactImage(f,p.firstElementChild);await settle();sameArt(f,art,'hidden main');
 assert.equal(g.flight().samples.at(-1).compact,true);
 for(let i=0;i<6;i++){
   m.stage.replaceChildren();await settle();sameArt(f,art,'empty frame');
   m.stage.append(f.doc.createElement(i%2?'canvas':'img'));await settle();sameArt(f,art,'flip');
   assert.equal(p.firstElementChild.getAttribute('aria-hidden'),'true');
   assert.equal(m.mask.getAttribute('aria-hidden'),'true');
 }
 m.close();await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);
});
test('compact viewer: composer hidden only then restored without picker writes',async t=>{
 const f=setup(t),p=viewerThread(f);f.apply();await settle();f.assertOn();
 const art=f.doc.getElementById('dream-skin-wallpaper-layer');
 const q=compactImage(f,p.querySelector('[data-codex-composer-root]'));await settle();
 sameArt(f,art,'editor alone');assert.equal(q.dialog.dataset.dsPart,undefined);
 f.apply();await settle();sameArt(f,art,'hot reload');
 q.close();await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);
 // The foreground incident had a live scroll and main but both editor
 // and local user anchors were outside the accessibility tree.
 const anchor=p.querySelector('[data-local-conversation-user-anchor]');
 const second=compactImage(f,p.querySelector('[data-codex-composer-root]'));
 anchor.setAttribute('aria-hidden','true');await settle();sameArt(f,art,'hidden editor plus hidden anchors');
 assert.equal(f.win[guardKey].health().identity,'preview-hold');
 assert.equal(anchor.getAttribute('aria-hidden'),'true');
 second.close();anchor.removeAttribute('aria-hidden');await settle();
 f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);
});
test('compact viewer: whole active page hidden, home image and shared transcript',async t=>{
 for(const type of ['thread','home','shared']){
   const f=setup(t);let p;
   if(type==='shared'){const q=waitingThread(f);q.scroll.append(q.content);p=q.p}
   else p=type==='thread'?viewerThread(f):signedHome(f).p;
   f.apply();await settle();f.assertOn();
   const art=f.doc.getElementById('dream-skin-wallpaper-layer'),q=compactImage(f,p);
   await settle();sameArt(f,art,type);
   q.close();await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);
 }
});
test('compact viewer: never paint normal dialog or ordinary image as preview',async t=>{
 const f=setup(t);viewerThread(f);
 const spare=f.doc.createElement('div'),q=compactImage(f,spare);
 const modal=f.doc.createElement('div');modal.setAttribute('role','dialog');modal.className='codex-dialog';modal.innerHTML='<div data-right-window-controls><img></div>';
 f.doc.body.append(modal);f.apply();await settle();f.assertOn();
 assert.equal(q.dialog.dataset.dsPart,undefined);
 assert.equal(modal.dataset.dsPart,'dialog');
});
test('compact viewer: cold obscured window cannot bootstrap a skin',async t=>{
 for(const scope of ['main','page','editor']){
  const f=setup(t),p=viewerThread(f);compactImage(f,scope==='page'?p:scope==='main'?p.firstElementChild:p.querySelector('footer,[data-codex-composer-root]'));
  f.apply();await settle();f.assertClean();
 }
});
test('compact viewer: generic dialog, unrelated modal, broken sibling and protected route veto',async t=>{
 const edits=[
  q=>q.dialog.removeAttribute('role'),q=>q.mask.remove(),q=>q.stage.setAttribute('data-testid','ordinary-image'),
  q=>q.dialog.firstElementChild.removeAttribute('data-right-window-controls'),
  (q,f)=>q.mask.after(f.doc.createElement('div')),q=>q.dialog.setAttribute('hidden',''),
  (q,f)=>f.doc.body.insertAdjacentHTML('beforeend','<div data-settings-panel-slug></div>'),
  (q,f)=>f.doc.body.insertAdjacentHTML('beforeend','<div data-code-review-display-no-drag></div>'),
  (q,f,p)=>p.insertAdjacentHTML('beforeend','<div data-dot-message></div>'),
  (q,f,p)=>p.insertAdjacentHTML('beforeend','<div data-chatgpt-conversation-root></div>'),
  (q,f,p)=>p.setAttribute('data-app-shell-active-page','false'),
  (q,f,p)=>p.replaceWith(p.cloneNode(true)),
  ...['chat','work','unknown'].map(mode=>(q,f)=>f.win.history.replaceState({usr:{sidebarProductMode:mode}},'')),
 ];
 for(const edit of edits){
   const f=setup(t),p=viewerThread(f);f.apply();await settle();f.assertOn();
   const q=compactImage(f,p.firstElementChild);edit(q,f,p);await settle();f.assertClean();
 }
});
test('compact viewer: closing animation and OFF in a hidden transcript',async t=>{
 const f=setup(t),p=viewerThread(f);f.apply();await settle();f.assertOn();
 const layer=f.doc.getElementById('dream-skin-wallpaper-layer'),g=f.win[guardKey],q=compactImage(f,p.firstElementChild);
 await settle();sameArt(f,layer,'dialog open');q.dialog.dataset.state='closed';q.mask.dataset.state='closed';await settle();
 sameArt(f,layer,'native close transition');
 assert.equal(g.syncPreference({id:'close-off',version:g.preferences.current().version+2,enabled:false}),true);
 await settle();f.assertClean();q.close();await settle();
 assert.equal(f.win[stateKey]?.wallpaperEnabled,false);assert.equal(f.doc.getElementById(layer.id),null);
});
test('compact viewer: structural changes invalidate held proof without a route event',async t=>{
 const f=setup(t),p=viewerThread(f);f.apply();await settle();f.assertOn();
 const art=f.doc.getElementById('dream-skin-wallpaper-layer'),q=compactImage(f,p.firstElementChild);await settle();sameArt(f,art,'before shape change');
 q.stage.setAttribute('data-testid','invalidated');await settle();f.assertClean();
 q.close();await settle();f.assertOn();
});


// Nested cards cannot take over the surface of an already verified thread.
function appendCards(page) {
 const row=page.querySelector('[data-thread-find-target="conversation"]');
 const card=page.ownerDocument.createElement('div');
 card.setAttribute('data-automation-card','true');
 row.append(card);
 return card;
}
test('workspace edges: embedded task on modern thread is not a page navigation',async t=>{
 const f=setup(t),p=viewerThread(f);appendCards(p);f.apply();await settle();f.assertOn();
 assert.equal(f.doc.documentElement.dataset.dreamPage,'chat');
 assert.equal(f.doc.documentElement.dataset.dreamSurface,'workspace');
});
test('workspace edges: cards toggled in active and shared transcripts never change shell',async t=>{
 for(const shared of [false,true]){
  const f=setup(t);let p;
  if(shared){const q=waitingThread(f,false,true);q.scroll.append(q.content);p=q.p}else p=viewerThread(f);
  f.apply();await settle();f.assertOn();
  const art=f.doc.getElementById('dream-skin-wallpaper-layer');
  for(const [attr,value] of [['data-automation-card','true'],['data-drive-collection',''],['data-discover','true'],['data-testid','home-icon']]){
   const card=appendCards(p);card.removeAttribute('data-automation-card');card.setAttribute(attr,value);
   f.win[stateKey].ensure({scope:true,parts:true});await settle();
   assert.equal(f.doc.documentElement.dataset.dreamSurface,'workspace',attr);
   assert.equal(f.doc.documentElement.dataset.dreamPage,'chat',attr);
   assert.equal(art===f.doc.getElementById(art.id),true);
   card.remove();f.win[stateKey].ensure({scope:true,parts:true});await settle();
  }
  f.setSurface('work','/work');await settle();f.assertClean();
 }
});
test('workspace edges: embedded links plus real settings, other products and independent panels',async t=>{
 for(const mode of ['settings','work','chat','dots','review','unknown']){
  const f=setup(t),p=viewerThread(f);appendCards(p);f.apply();await settle();f.assertOn();
  const other=f.setSurface(mode,'/index.html');other.innerHTML='<div data-scheduled-tasks-main><div data-automation-card></div></div>';
  await settle();f.assertClean();
 }
});
test('workspace edges: task card, compact viewer, waiting for input, media and back',async t=>{
 const f=setup(t),p=viewerThread(f);f.apply();await settle();
 const art=f.doc.getElementById('dream-skin-wallpaper-layer');
 const card=appendCards(p);
 f.win[stateKey].ensure({scope:true,parts:true});await settle();
 const q=compactImage(f,p.firstElementChild);
 await settle();sameArt(f,art,'task viewer');assert.equal(f.doc.documentElement.dataset.dreamSurface,'workspace');
 q.stage.replaceChildren(f.doc.createElement('img'));await settle();sameArt(f,art,'task flip');
 q.close();await settle();f.assertOn();assert.equal(f.doc.documentElement.dataset.dreamSurface,'workspace');
 const root=p.querySelector('[data-codex-composer-root]');root.setAttribute('inert','');await settle();f.assertOn();
 card.remove();root.removeAttribute('inert');await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);
});


// Native conversation menus use a portal. Accessibility isolation can apply
// to the whole page or only to its composer and user anchors.
function openNativeMenu(f,targets) {
 const {doc}=f;
 const wrap=doc.createElement('div');
 wrap.setAttribute('data-radix-popper-content-wrapper','');
 wrap.innerHTML='<div role="menu" data-radix-menu-content data-state="open"><div role="menuitem"></div><div role="menuitem"></div></div>';
 doc.body.append(wrap);doc.body.setAttribute('data-scroll-locked','1');
 const menu=wrap.firstElementChild;
 for(const x of targets)x.setAttribute('aria-hidden','true');
 return {wrap,menu,close:()=>{
   wrap.remove();doc.body.removeAttribute('data-scroll-locked');
   for(const x of targets)x.removeAttribute('aria-hidden')
 }};
}
test('context menu: only composer and user anchors hidden until Escape',async t=>{
 const f=setup(t),p=viewerThread(f);f.apply();await settle();f.assertOn();
 const g=f.win[guardKey],art=f.doc.getElementById('dream-skin-wallpaper-layer');
 const editor=p.querySelector('[data-codex-composer-root]'),anchor=p.querySelector('[data-local-conversation-user-anchor]');
 const list=openNativeMenu(f,[editor,anchor]);await settle();sameArt(f,art,'partial');
 assert.ok(g.getTimeline().some(x=>x.event==='hold-menu-art'));
 assert.equal(g.health().menu,true);
 assert.equal(g.flight().samples.findLast(x=>x.trigger==='handoff').menu,true);
 assert.equal(g.getTimeline().some(x=>x.event.startsWith('revoke:')),false);
 assert.equal(editor.getAttribute('aria-hidden'),'true');assert.equal(anchor.getAttribute('aria-hidden'),'true');
 list.menu.dataset.state='closed';await settle();sameArt(f,art,'closing animation');
 list.close();await settle();assert.equal(g.isMounted(),true);assert.equal(f.doc.getElementById(art.id)===art,true);
});
test('context menu: whole shared frame, live empty sibling and pending first send',async t=>{
 for(const kind of ['whole','page','creating','main']){
  const f=setup(t),q=waitingThread(f,false,true);
  if(kind==='creating')q.scroll.innerHTML='<div data-user-message-bubble></div><div role="alert" aria-live="assertive"></div>';
  else q.scroll.append(q.content);
  f.apply();await settle();f.assertOn();
  const art=f.doc.getElementById('dream-skin-wallpaper-layer'),host=kind==='page'?q.p:kind==='main'?q.main:q.outer;
  const m=openNativeMenu(f,[host]);await settle();sameArt(f,art,kind);
  assert.equal(host.getAttribute('aria-hidden'),'true');
  m.close();await settle();assert.ok(f.win[guardKey].isMounted());assert.equal(f.doc.getElementById(art.id)===art,true);
 }
});
test('context menu: verified home, submenu, focus, reload, repeated open and close',async t=>{
 const f=setup(t),p=signedHome(f).p;f.apply();await settle();f.assertOn();
 const art=f.doc.getElementById('dream-skin-wallpaper-layer'),obs=f.liveObservers();
 for(let i=0;i<6;i++){
  const m=openNativeMenu(f,[p]);await settle();sameArt(f,art,'home');
  const sub=m.wrap.cloneNode(true);f.doc.body.append(sub);await settle();f.apply();await settle();sameArt(f,art,'submenu');
  m.wrap.remove();f.win.dispatchEvent(new f.win.Event('focus'));await settle();sameArt(f,art,'focus');
  sub.remove();m.close();await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);
  assert.equal(f.liveObservers(),obs);
 }
});
test('context menu: a menu cannot turn an unverified, ambiguous or foreign surface into a workspace',async t=>{
 for(const change of [
   (f,p,m)=>m.menu.removeAttribute('data-radix-menu-content'),
   (f,p,m)=>m.menu.removeAttribute('role'),
   (f,p,m)=>m.wrap.removeAttribute('data-radix-popper-content-wrapper'),
   (f,p,m)=>p.append(m.wrap),
   (f,p)=>p.replaceWith(p.cloneNode(true)),
   (f,p)=>p.firstElementChild.replaceWith(p.firstElementChild.cloneNode(true)),
   (f,p)=>p.setAttribute('hidden',''),
   (f,p)=>p.setAttribute('data-app-shell-active-page','false'),
   (f,p)=>p.after(p.cloneNode(true)),
   (f,p)=>p.insertAdjacentHTML('beforeend','<div data-settings-panel-slug></div>'),
   (f,p)=>p.insertAdjacentHTML('beforeend','<div data-code-review-display-no-drag></div>'),
   (f,p)=>p.insertAdjacentHTML('beforeend','<div data-dot-message></div>'),
   (f,p)=>p.insertAdjacentHTML('beforeend','<div data-chatgpt-conversation-root></div>'),
   (f,p)=>p.querySelector('.thread-scroll-container').remove(),
   (f,p)=>p.querySelector('[data-app-action-timeline-scroll]').removeAttribute('data-app-action-timeline-scroll'),
   (f,p)=>p.setAttribute('data-rail-home-surface','other'),
   ...['chat','work','unexpected'].map(mode=>f=>f.win.history.replaceState({usr:{sidebarProductMode:mode}},'')),
 ]){
   const f=setup(t),p=viewerThread(f);f.apply();await settle();f.assertOn();
   const m=openNativeMenu(f,[p]);change(f,p,m);await settle();f.assertClean();
 }
 const f=setup(t),p=viewerThread(f);openNativeMenu(f,[p]);f.apply();await settle();f.assertClean();
});
test('context menu: disabled remote preference, replacement page and stale callbacks',async t=>{
 for(const op of ['off','work','settings','chat','dots','review','unknown','menuGone']){
   const f=setup(t),p=viewerThread(f);f.apply();await settle();f.assertOn();
   const g=f.win[guardKey],art=f.doc.getElementById('dream-skin-wallpaper-layer');
   const m=openNativeMenu(f,[p]);await settle();sameArt(f,art,'before invalidation');
   if(op==='off')g.syncPreference({id:'menu-off',version:g.preferences.current().version+1,enabled:false});
   else if(op==='menuGone')m.wrap.remove();
   else f.setSurface(op,'/index.html');
   await settle();f.assertClean();
   f.win.dispatchEvent(new f.win.Event('focus'));await settle();f.assertClean();
   if(op==='off'){m.close();await settle();assert.equal(f.win[stateKey]?.wallpaperEnabled,false);assert.equal(f.doc.getElementById(art.id),null)}
 }
});
test('context menu: real image, task card, menu, waiting reply and archive in one workspace',async t=>{
 const f=setup(t),p=viewerThread(f);appendCards(p);f.apply();await settle();f.assertOn();
 const art=f.doc.getElementById('dream-skin-wallpaper-layer');
 const q=compactImage(f,p.firstElementChild);await settle();sameArt(f,art,'viewer');q.close();await settle();
 const m=openNativeMenu(f,[p.firstElementChild]);await settle();sameArt(f,art,'after viewer');
 m.close();await settle();assert.equal(f.doc.documentElement.dataset.dreamSurface,'workspace');
 const editor=p.querySelector('[data-codex-composer-root]');editor.setAttribute('inert','');await settle();f.assertOn();editor.removeAttribute('inert');await settle();
 const home=archiveHome(f);p.remove();await settle();sameArt(f,art,'archive');
 home.querySelector('[data-codex-composer-root]').insertAdjacentHTML('beforeend','<button data-composer-navigation-target="workspace-project"></button>');
 await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);assert.equal(f.win[guardKey].getTimeline().some(x=>x.event.startsWith('revoke:')),false);
});


// Only the structural sidecar of this exact shared main may be subtracted.
// No page, address, tab id, conversation id or menu label is a proof.
function attachBrowser(f,slot){
 const panel=f.doc.createElement('aside');
 panel.dataset.appShellFocusArea='right-panel';panel.setAttribute('data-resize-at-start','true');
 panel.innerHTML='<div data-app-shell-tabs><div data-app-shell-tab-panel-controller><div data-browser-sidebar-primary-focus-target><div data-browser-sidebar-toolbar></div></div></div></div>';
 slot.append(panel);return panel;
}
test('sidecar: open a browser, collapse it, switch away and reopen with the browser retained',async t=>{
 for(const first of [true,false]){
  const {f,p,main,slot}=sharedFrame(t,first);f.apply();await settle();f.assertOn();
  const art=f.doc.getElementById('dream-skin-wallpaper-layer'),g=f.win[guardKey];
  const side=attachBrowser(f,slot);await settle();f.assertOn();
  assert.equal(art===f.doc.getElementById(art.id),true);assert.equal(g.health().sidecars,1);
  side.classList.add('pointer-events-none');await settle();f.assertOn();
  const alt=standalone(f,p);await settle();sameArt(f,art,'sidecar plus local handoff');
  main.parentElement.hidden=true;await settle();f.assertOn();alt.remove();main.parentElement.hidden=false;await settle();f.assertOn();
  assert.equal(art===f.doc.getElementById(art.id),true);
  side.remove();await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);
  assert.equal(g.getTimeline().some(x=>x.event.startsWith('revoke:')),false);
 }
});
test('sidecar: cold verified local main with preexisting browser, packet and DOM refresh',async t=>{
 const {f,slot}=sharedFrame(t,true);const side=attachBrowser(f,slot);f.apply();await settle();f.assertOn();
 const art=f.doc.getElementById('dream-skin-wallpaper-layer');
 const before=f.liveObservers();
 for(let i=0;i<5;i++){
   side.classList.toggle('pointer-events-none');
   side.firstElementChild.replaceWith(side.firstElementChild.cloneNode(true));
   f.apply();await settle();assert.equal(art===f.doc.getElementById(art.id),true);
   assert.ok(f.win[guardKey].isMounted());assert.equal(f.liveObservers(),before);
 }
 assert.equal(f.doc.documentElement.dataset.dreamSurface,'workspace');
 assert.equal(side.querySelector('[data-ds-part], #dream-skin-wallpaper-layer'),null);
});
test('sidecar: modal context menu and single-image viewer can hide the shared page',async t=>{
 const {f,slot,p,main}=sharedFrame(t,false);attachBrowser(f,slot);
 f.apply();await settle();f.assertOn();const art=f.doc.getElementById('dream-skin-wallpaper-layer');
 for(const covered of [p,main.parentElement]){
  const m=openNativeMenu(f,[covered]);await settle();sameArt(f,art,'menu over split workspace');
  m.close();await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);
  const q=compactImage(f,covered);await settle();sameArt(f,art,'viewer over split workspace');
  q.close();await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);
 }
});
test('sidecar: invalidated toolbar or panel never masks an unrelated active page',async t=>{
 const edits=[
  ({side})=>side.removeAttribute('data-app-shell-focus-area'),
  ({side})=>side.setAttribute('data-app-shell-focus-area','main'),
  ({side})=>side.querySelector('[data-app-shell-tabs]').removeAttribute('data-app-shell-tabs'),
  ({side})=>side.querySelector('[data-app-shell-tab-panel-controller]').removeAttribute('data-app-shell-tab-panel-controller'),
  ({side})=>side.querySelector('[data-browser-sidebar-toolbar]').removeAttribute('data-browser-sidebar-toolbar'),
  ({side})=>side.querySelector('[data-browser-sidebar-primary-focus-target]').removeAttribute('data-browser-sidebar-primary-focus-target'),
  ({side})=>side.insertAdjacentHTML('beforeend','<div data-dot-message></div>'),
  ({side})=>side.insertAdjacentHTML('beforeend','<div data-settings-panel-slug></div>'),
  ({side})=>side.insertAdjacentHTML('beforeend','<div data-code-review-display-no-drag></div>'),
  ({side})=>side.insertAdjacentHTML('beforeend','<div data-codex-composer-root></div>'),
  ({side})=>side.insertAdjacentHTML('beforeend','<div data-chatgpt-conversation-root></div>'),
  ({slot})=>slot.append('extra'),({slot})=>slot.setAttribute('data-rail-home-visit','foreign'),
  ({slot})=>slot.append(slot.firstElementChild.cloneNode(true)),
  ({slot})=>slot.after(slot.cloneNode(true)),
  ({slot,main})=>main.parentElement.after(slot),
 ];
 for(const edit of edits){
   const q=sharedFrame(t,false);q.side=attachBrowser(q.f,q.slot);
   q.f.apply();await settle();q.f.assertOn();
   edit(q);assert.equal(q.f.win[guardKey].isMounted(),false);
   await settle();q.f.assertClean();
 }
});


// Dot remains excluded. Its only exception is two decorative gradient colors.
function dotConversation(f,shade='rgb(250, 248, 245)'){
 const p=f.setSurface('dots','/index.html');f.doc.getElementById('rail').replaceChildren();
 p.removeAttribute('data-rail-home-surface');p.removeAttribute('data-rail-home-visit');
 p.innerHTML='<main data-codex-history-swipe-page="true" data-app-shell-main-surface="default"><div data-app-shell-focus-area="main"><div class="messaging-root"><div class="messages-scroll"><div data-dot-message></div></div><div data-dot-composer><div class="composer-wrap"></div><div class="transcriptBackdrop-x"><div class="pointer-events-none background-x combined-x" aria-hidden="true"></div></div></div></div><div class="pointer-events-none bg-[image:var(--app-shell-content-fade,linear-gradient)]" aria-hidden="true"></div></div></main>';
 const root=p.querySelector('.messaging-root');root.style.backgroundColor=shade;
 return {p,root,top:p.querySelector('.bg-\\[image\\:var\\(--app-shell-content-fade\\,linear-gradient\\)\\]')||p.firstChild.firstChild.lastChild,bottom:p.querySelector('.combined-x')};
}
test('dot trim: no wallpaper or controls, native tone at both edges, cleanup on return',async t=>{
 const f=setup(t);viewerThread(f);f.apply();await settle();f.assertOn();
 const dot=dotConversation(f);await settle();f.assertClean();
 const g=f.win[guardKey],key='style[data-dream-dot-edges]';
 assert.ok(g.health().dotEdges);
 assert.equal(f.doc.querySelectorAll(key).length,1);
 assert.equal(f.win.getComputedStyle(dot.top).color,'rgb(250, 248, 245)');
 assert.equal(f.win.getComputedStyle(dot.bottom).getPropertyValue('--tw-gradient-via').trim(),'rgb(250, 248, 245)');
 assert.doesNotMatch(f.doc.querySelector(key).textContent,/background-image|url\(|animation|transition|keyframes|scroll-timeline|pointer-events\s*:/);
 dot.root.style.backgroundColor='rgb(22, 24, 31)';dot.root.setAttribute('data-theme','dark');await settle();f.assertClean();
 assert.equal(f.win.getComputedStyle(dot.top).color,'rgb(22, 24, 31)');
 for(let i=0;i<3;i++){f.apply();await settle();assert.equal(f.doc.querySelectorAll(key).length,1)}
 viewerThread(f);await settle();f.assertOn();assert.equal(f.doc.querySelector(key),null);
});
test('dot trim: OFF, conflicts, other products, missing structure and disposal leave no rule',async t=>{
 for(const mode of ['off','work','chat','other','panel','missing','dispose','navigate']){
  const f=setup(t),q=dotConversation(f);f.apply();await settle();f.assertClean();
  const g=f.win[guardKey];assert.ok(g.health().dotEdges);
  if(mode==='off')g.syncPreference({id:'dot-off',enabled:false,version:g.preferences.current().version+1});
  else if(mode==='dispose')g.dispose();
  else if(mode==='panel')q.p.insertAdjacentHTML('beforeend','<div data-settings-panel-slug></div>');
  else if(mode==='missing')q.p.querySelector('[data-dot-composer]').removeAttribute('data-dot-composer');
  else if(mode==='navigate')f.win.navigation.dispatchEvent(new f.win.Event('navigate'));
  else{f.win.history.replaceState({usr:{sidebarProductMode:mode}},'');f.apply()}
  await settle();f.assertClean();assert.equal(f.doc.querySelector('style[data-dream-dot-edges]'),null);
 }
});
test('dot trim: no selectors or messaging root alone can acquire the exception',async t=>{
 const f=setup(t);const dot=dotConversation(f);dot.root.querySelector('[data-dot-composer]').remove();f.apply();await settle();f.assertClean();
 assert.equal(f.doc.querySelector('style[data-dream-dot-edges]'),null);
 for(const mode of ['chat','settings','work','review','unknown']){
   const p=f.setSurface(mode,'/index.html');p.innerHTML='<div class="messaging-root"><div data-dot-composer></div></div>';
   await settle();f.assertClean();assert.equal(f.doc.querySelector('style[data-dream-dot-edges]'),null);
 }
});

// Two observed native layouts that are distinct from a fully loaded toolbar
// and a Dot conversation with the rail folded.
function parkedController(panel){
 const ctrl=panel.querySelector('[data-app-shell-tab-panel-controller]');
 ctrl.setAttribute('data-tab-id','fixture');
 ctrl.replaceChildren();
 return ctrl;
}
test('parked browser: real shared controller may outlive its chrome',async t=>{
 for(const first of [false,true]){
  const {f,slot}=sharedFrame(t,first);const panel=attachBrowser(f,slot);
  panel.classList.add('pointer-events-none');const ctrl=parkedController(panel);
  f.apply();await settle();f.assertOn();const art=f.doc.getElementById('dream-skin-wallpaper-layer');
  for(let i=0;i<4;i++){
    ctrl.innerHTML='<div data-browser-sidebar-primary-focus-target><div data-browser-sidebar-toolbar></div></div>';
    await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);
    ctrl.replaceChildren();await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id)===art,true);
  }
  ctrl.removeAttribute('data-tab-id');await settle();f.assertClean();
 }
});
test('parked browser: editor, other workspace and invalid controller stay blocked',async t=>{
 for(const change of [
  (ctrl,side)=>side.removeAttribute('data-resize-at-start'),
  ctrl=>ctrl.removeAttribute('data-app-shell-tab-panel-controller'),
  ctrl=>ctrl.removeAttribute('data-tab-id'),
  ctrl=>ctrl.insertAdjacentHTML('beforeend','<div data-chatgpt-conversation-root></div>'),
  ctrl=>ctrl.insertAdjacentHTML('beforeend','<div data-code-review-display-no-drag></div>'),
  ctrl=>ctrl.insertAdjacentHTML('beforeend','<div data-dot-message></div>'),
  ctrl=>ctrl.insertAdjacentHTML('beforeend','<div data-codex-composer-root></div>'),
  ctrl=>ctrl.insertAdjacentHTML('beforeend','<div data-thread-find-target="conversation"></div>')
 ]){
   const {f,slot}=sharedFrame(t,true),panel=attachBrowser(f,slot),ctrl=parkedController(panel);
   change(ctrl,panel);f.apply();await settle();f.assertClean();
 }
});
test('Dot rail: selected native conversation keeps only matching edge colors across navigation',async t=>{
 const f=setup(t);viewerThread(f);f.apply();await settle();f.assertOn();
 const rail=f.doc.getElementById('rail');
 const q=dotConversation(f);rail.innerHTML='<button aria-current="page" data-sidebar-destination="builtin:orbit:fixture"></button>';
 await settle();f.assertClean();assert.ok(f.win[guardKey].health().dotEdges);
 assert.equal(f.win.getComputedStyle(q.bottom).getPropertyValue('--tw-gradient-via').trim(),'rgb(250, 248, 245)');
 rail.firstChild.dataset.sidebarDestination='builtin:space';await settle();f.assertClean();assert.equal(f.win[guardKey].health().dotEdges,false);
 rail.firstChild.dataset.sidebarDestination='builtin:orbit:another';await settle();assert.equal(f.win[guardKey].health().dotEdges,true);
 rail.firstChild.setAttribute('data-slate-sidebar-peek-product-mode','work');await settle();f.assertClean();
 assert.equal(f.doc.querySelector('style[data-dream-dot-edges]'),null);
 viewerThread(f);await settle();f.assertOn();
});
test('Dot rail: never color an ambiguous overlap or follow inactive destinations',async t=>{
 const f=setup(t),q=dotConversation(f),r=f.doc.getElementById('rail');
 r.innerHTML='<button aria-current="page" data-sidebar-destination="builtin:orbit:fixture"></button>';
 const other=f.doc.createElement('div');other.setAttribute('data-app-shell-active-page','true');q.p.after(other);
 f.apply();await settle();f.assertClean();assert.equal(f.win[guardKey].health().dotEdges,false);
 other.remove();await settle();assert.ok(f.win[guardKey].health().dotEdges);
 r.append(r.firstChild.cloneNode(true));await settle();f.assertClean();assert.equal(f.win[guardKey].health().dotEdges,false);
});

// Cold start when the document and renderer are ready before the native bridge.
// The bridge event carries no mount permission. The current page still needs proof.
test('late bridge: next ordinary text mutation can finish a verified cold start',async t=>{
 const f=setup(t),p=viewerThread(f),bridge=f.win.electronBridge;
 f.win.electronBridge=undefined; f.apply();await settle();f.assertClean();
 f.win.electronBridge=bridge;
 p.querySelector('[data-thread-find-target]').append(f.doc.createTextNode('fixture'));
 await settle();f.assertOn();
 const a=f.doc.getElementById('dream-skin-wallpaper-layer');
 for(let i=0;i<6;i++){p.lastElementChild.append(f.doc.createTextNode('text'));await settle()}
 assert.equal(f.doc.querySelectorAll('#dream-skin-wallpaper-layer').length,1);
 assert.equal(a,f.doc.getElementById(a.id));
});
test('late bridge: incomplete API does not grant write and a DOM ready event can recheck',async t=>{
 const f=setup(t);viewerThread(f);const bridge=f.win.electronBridge;
 assert.equal(f.doc.readyState,'loading');
 let ready=0;
 f.doc.addEventListener('DOMContentLoaded',()=>ready++);
 f.win.electronBridge={};f.apply();f.assertClean();
 assert.equal(ready,0);f.win.electronBridge=bridge;
 await settle();assert.equal(ready,1);f.assertOn();
});
test('late bridge: deny foreign, uncertain and disposed targets on any ready callback',async t=>{
 for(const kind of ['chat','work','unknown','dispose']){
  const f=setup(t),old=f.win.electronBridge;viewerThread(f);
  f.win.electronBridge=null;f.apply();await settle();f.assertClean();
  if(kind==='dispose')f.win[guardKey].dispose();
  else if(kind==='unknown')f.doc.getElementById('views').replaceChildren();
  else f.setSurface(kind,'/index.html');
  await settle();f.win.electronBridge=old;
  f.doc.body.append(f.doc.createTextNode('text'));
  f.doc.dispatchEvent(new f.win.Event('DOMContentLoaded'));
  f.win.dispatchEvent(new f.win.Event('load'));await settle();f.assertClean();
 }
});
test('late bridge: navigation while waiting cannot reanimate the outgoing view',async t=>{
 const f=setup(t),old=f.win.electronBridge,p=viewerThread(f);
 f.win.electronBridge=undefined;f.apply();await settle();f.assertClean();
 p.remove();f.setSurface('work','/index.html');await settle();f.win.electronBridge=old;
 f.doc.body.append(f.doc.createTextNode('text'));
 await settle();f.assertClean();
 viewerThread(f);await settle();f.assertOn();
});

// Native top bar can arrive after the complete document and the former 4.5 s probe.
const barTarget='#codex-dream-toolbar';
const simulatedHeader=(f,publish=true)=>{
 const target=f.doc.createElement('header'),menu=f.doc.createElement('div');
 target.setAttribute('data-app-shell-application-menu-bar','true');
 if(publish)menu.setAttribute('role','menubar');
 target.append(menu);f.doc.body.prepend(target);
 return {target,menu};
};
const countMenuLookups=f=>{
 const old=f.doc.querySelectorAll;let count=0;
 f.doc.querySelectorAll=function(sel){if(sel==='[role="menubar"]')count++;return old.call(this,sel)};
 return ()=>count;
};
const delayToolbar=ms=>new Promise(r=>setTimeout(r,ms));
test('native header: cold fallback moves into a late bar with bounded layout checks',async t=>{
 const f=setup(t);viewerThread(f);const read=countMenuLookups(f);f.apply();await settle();f.assertOn();
 const toolbar=f.doc.querySelector(barTarget),art=f.doc.getElementById('dream-skin-wallpaper-layer');
 assert.ok(toolbar);assert.ok(toolbar.parentElement===f.doc.body);
 await delayToolbar(4880);const before=read();
 const {target}=simulatedHeader(f);await delayToolbar(460);
 const fact={lookups:before,slot:f.win[stateKey].toolbarSlot,moved:toolbar.parentElement===target};
 console.log('hydration',JSON.stringify(fact));
 assert.equal(fact.moved,true);
 assert.equal(fact.slot,'native');assert.ok(before<=10,'Excessive probes');
 assert.equal(art===f.doc.getElementById(art.id),true);
 assert.equal(f.doc.querySelectorAll(barTarget).length,1);
 f.win[guardKey].dispose();f.assertClean();assert.equal(f.doc.querySelector(barTarget),null);
});
test('native header: menu removal retains no orphan and a role-only replacement reattaches',async t=>{
 const f=setup(t);viewerThread(f);const one=simulatedHeader(f);
 f.apply();await settle();f.assertOn();
 const toolbar=f.doc.querySelector(barTarget);assert.ok(toolbar?.parentElement===one.target);
 one.menu.remove();await delayToolbar(440);
 assert.equal(toolbar.parentElement===one.target,false,'orphaned at old bar');
 const two=simulatedHeader(f,false);await delayToolbar(440);
 two.menu.setAttribute('role','menubar');await delayToolbar(440);
 assert.equal(toolbar.parentElement===two.target,true);
 assert.equal(f.doc.querySelectorAll(barTarget).length,1);
 f.win[guardKey].dispose();f.assertClean();
});
test('native header: a menu-shaped descendant of the transcript never acquires toolbar controls',async t=>{
 const f=setup(t),p=viewerThread(f);
 const fake=simulatedHeader(f);p.querySelector('.thread-scroll-container').append(fake.target);
 f.apply();await settle();f.assertOn();
 assert.equal(fake.target.querySelector(barTarget)===null,true);
 const native=simulatedHeader(f);await delayToolbar(450);
 assert.equal(!!native.target.querySelector(barTarget),true);
 f.setSurface('work','/work');await settle();f.assertClean();
 native.menu.remove();await delayToolbar(280);assert.equal(f.doc.querySelector(barTarget),null);
});

test('native header: hiding an ancestor changes the target and reveal restores it',async t=>{
 const f=setup(t);viewerThread(f);const slot=simulatedHeader(f);
 f.apply();await settle();const bar=f.doc.querySelector(barTarget);
 assert.equal(bar?.parentElement===slot.target,true);
 const shell=f.doc.createElement('div');slot.target.before(shell);shell.append(slot.target);
 await delayToolbar(440);shell.hidden=true;await delayToolbar(420);
 assert.notEqual(bar.parentElement===slot.target,true,'button left inside hidden header');
 shell.hidden=false;await delayToolbar(420);
 assert.equal(bar.parentElement===slot.target,true);f.assertOn();
 assert.equal(f.doc.querySelectorAll(barTarget).length,1);
});
test('native header: host removes only the toolbar during reconciliation',async t=>{
 const f=setup(t);viewerThread(f);const slot=simulatedHeader(f);
 f.apply();await settle();const node=f.doc.querySelector(barTarget);
 assert.equal(slot.target.lastElementChild===node,true);
 await delayToolbar(420);
 node.remove();await delayToolbar(380);
 assert.equal(node.parentElement===slot.target,true);
 assert.equal(f.doc.querySelectorAll(barTarget).length,1);
 f.win[guardKey].dispose();await delayToolbar(320);f.assertClean();assert.equal(f.doc.querySelector(barTarget),null);
});
test('native header: real app menu takes priority over unrelated role, without orphaning',async t=>{
 const f=setup(t);viewerThread(f);const fallback=simulatedHeader(f);
 fallback.target.removeAttribute('data-app-shell-application-menu-bar');
 f.apply();await settle();const bar=f.doc.querySelector(barTarget);
 const app=simulatedHeader(f);await delayToolbar(440);
 assert.equal(bar.parentElement===app.target,true);
 app.target.remove();await delayToolbar(440);
 assert.equal(bar.parentElement===fallback.target,true);f.assertOn();
});
test('native header: right pane, menus, composer and inactive pages cannot own the button',async t=>{
 const {f,slot,p}=sharedFrame(t),panel=attachBrowser(f,slot);
 const menu=f.doc.createElement('section');menu.setAttribute('role','dialog');f.doc.body.append(menu);
 for(const x of [panel,menu,p.querySelector('[data-codex-composer-root]')]){
  const fake=simulatedHeader(f);x.append(fake.target)
 }
 f.apply();await settle();f.assertOn();
 const bar=f.doc.querySelector(barTarget);assert.ok(bar);
 assert.equal(bar.closest('aside,[role="dialog"],[data-codex-composer-root]'),null);
 const native=simulatedHeader(f);await delayToolbar(430);
 assert.equal(bar.parentElement===native.target,true);
 const s=f.win[stateKey];s.setWallpaperEnabled(false);await settle();
 native.menu.remove();await delayToolbar(420);
 assert.equal(f.doc.getElementById('dream-skin-wallpaper-layer'),null);
 f.setSurface('work','/work');await settle();f.assertClean();
});

test('native header: one owner, capped repair, no late callbacks after navigation',async t=>{
 const f=setup(t);viewerThread(f);const r=simulatedHeader(f);f.apply();await settle();f.assertOn();
 const n=f.doc.querySelector(barTarget);assert.ok(n?.parentElement===r.target);
 const art=f.doc.getElementById('dream-skin-wallpaper-layer');
 let success=0;
 for(let i=0;i<5;i++){
   n.remove();await delayToolbar(330);
   if(n.isConnected)success++;
   assert.ok(f.doc.querySelectorAll(barTarget).length<=1);
   assert.equal(f.doc.getElementById(art.id)===art,true);
 }
 assert.equal(success,3);
 r.menu.remove();await delayToolbar(400);
 assert.ok(n.isConnected);
 n.remove();f.setSurface('chat','/index.html');
 await delayToolbar(500);f.assertClean();assert.equal(f.doc.querySelector(barTarget),null);
});

// Microtask-boundary replay. A sequence selects one of four yield schedules,
// two side-panel orders, two initial preferences, and three preload timings.
for(const mask of [0,1,2,3])for(const reversed of [false,true])for(const startOn of [false,true])for(const timing of ['ready','early-gap','post-gap']){
 const label='burst '+mask+' '+(reversed?'right-first':'left-first')+' '+(startOn?'ON':'OFF')+' '+timing;
 test(label, async t=>{
  const {f,p,slot,main}=sharedFrame(t,reversed);
  const {win,doc}=f;
  const panel=attachBrowser(f,slot), bridge=win.electronBridge;
  const light=()=>doc.querySelector('#dream-skin-wallpaper-layer');
  const count=()=>doc.querySelectorAll('#dream-skin-wallpaper-layer').length;
  const g=()=>win[guardKey];
  const refresh=()=>{const ctrl=panel.querySelector('[data-app-shell-tab-panel-controller]');
    ctrl.innerHTML='<div data-browser-sidebar-primary-focus-target><div data-browser-sidebar-toolbar></div></div>'};
  if(timing!=='ready')win.electronBridge=undefined;
  f.apply();
  if(timing!=='ready'){
   if(timing==='post-gap')await settle();
   assert.equal(count(),0);
   win.electronBridge=bridge;p.firstChild.append(doc.createTextNode('fixture'));
  }
  await settle(); f.assertOn();
  if(!startOn){assert.equal(win[stateKey].setWallpaperEnabled(false),false);await settle();assert.equal(count(),0,'OFF must remove the layer immediately');assert.ok(g().isMounted())}
  const hold=light(),after=async hint=>{
   await settle();assert.equal(count(),startOn?1:0,hint);assert.equal(light()===hold,true,hint);
  };
  for(let i=0;i<6;i++){
   // Menu, parked native tabs and preview replace each other in a task.
   const cover=i%2?main.parentElement:p;
   const m=openNativeMenu(f,[cover]);
   if(mask&1)await Promise.resolve();
   parkedController(panel);
   if(mask&2)await settle();
   assert.equal(count(),startOn?1:0,'menu + parked');
   m.close();
   const image=compactImage(f,cover);
   image.stage.replaceChildren(doc.createElement('canvas'));
   if(mask&2)await Promise.resolve();
   refresh();
   if(mask&1)await settle();
   image.stage.replaceChildren(doc.createElement('img'));
   await after('compact + returned tabs');assert.equal(g().generationForArt(),null);
   image.close();await after('closed compact');assert.ok(g().isMounted());
  }
  const old=win[stateKey],may=g();
  // End at an unambiguous disallowed destination, with a menu open.
  const menu=openNativeMenu(f,[p]);
  if(mask&1)await Promise.resolve();
  const denied=f.setSurface('work','/index.html');
  denied.setAttribute('data-chatgpt-conversation-root','');
  assert.equal(may.isMounted(),false);
  menu.close();await settle();
  f.assertClean();assert.equal(old.setWallpaperEnabled(true),false);
  may.dispose();may.dispose();
  win.dispatchEvent(new win.Event('load'));doc.dispatchEvent(new win.Event('DOMContentLoaded'));
  await settle(); f.assertClean();assert.equal(count(),0);
  assert.equal(doc.querySelectorAll('[data-dream-dot-edges]').length,0);
 });
}

// Geometry in a synthetic host. Track the conversation independently of the
// browser rectangle. Do not inspect a guest document or authorize a mount.
for(const first of [false,true])for(const mode of ['guest','covered','unmeasurable']){
 test('split measurements: '+(first?'right-first ':'left-first ')+mode,async t=>{
   const {f,slot,p}=sharedFrame(t,first);attachBrowser(f,slot);
   const {win,doc}=f;
   const pane=p.closest('[data-app-shell-focus-area="main"]');
   Object.defineProperties(win,{innerWidth:{value:1600,configurable:true},innerHeight:{value:900,configurable:true}});
   const rect=(x,y,width,height)=>({x,y,left:x,top:y,right:x+width,bottom:y+height,width,height});
   const chat=rect(240,20,400,880);
   const guestBox=rect(640,100,960,800);
   const visible=mode==='unmeasurable'?rect(0,0,0,0):chat;
   p.getBoundingClientRect=pane.getBoundingClientRect=()=>visible;
   const guest=doc.createElement('webview'),cover=doc.createElement('div');
   const portal=doc.createElement('div');
   portal.setAttribute('data-browser-sidebar-webview','');
   portal.append(guest);doc.body.append(portal);
   if(mode==='covered')doc.body.append(cover);
   guest.getBoundingClientRect=()=>guestBox;
   cover.getBoundingClientRect=()=>chat;
   guest.style.cssText=cover.style.cssText='opacity:1;background-color:rgb(237,242,241)';
   if(mode==='covered')guest.style.backgroundColor='transparent';
   const inside=(r,x,y)=>x>=r.left&&x<r.right&&y>=r.top&&y<r.bottom;
   doc.elementsFromPoint=(x,y)=>inside(guestBox,x,y)?[guest]:mode==='covered'&&inside(chat,x,y)?[cover]:[];
   f.apply();
   await settle();f.assertOn();
   const layer=doc.getElementById('dream-skin-wallpaper-layer');
   layer.getBoundingClientRect=()=>rect(0,0,1600,900);
   const g=win[guardKey];
   await new Promise(r=>win.requestAnimationFrame(()=>win.requestAnimationFrame(r)));
   const sample=g.flight().samples.findLast(x=>x.trigger==='frame'&&x.sidecars===1);
   assert.ok(sample,'missing structural probe');
   if(mode==='unmeasurable'){
     assert.equal(sample.opaque,undefined);
     assert.equal(sample.paneUnmeasured,true);
   }else{
     assert.equal(sample.opaque,mode==='covered','unexpected chat pane opacity signal');
     assert.equal(sample.paneMeasured,true);
     assert.equal(!!sample.paneUnmeasured,false);
   }
   assert.equal(doc.getElementById(layer.id)===layer,true);
   assert.equal(guest.style.opacity,'1');
   f.setSurface('work','/work');await settle();f.assertClean();
 });
}

registerCombinations({parkedController, signedHome, waitingThread, compactImage, appendCards, openNativeMenu, attachBrowser, dotConversation, setup, settle, viewerThread, archiveHome, loaded, stateKey, guardKey});


function agentFixture(t,first){
 const q=sharedFrame(t,first),side=attachBrowser(q.f,q.slot),ctrl=parkedController(side);
 ctrl.innerHTML='<div data-app-shell-pane-content-viewport><div data-request-input-activity-root><div class="thread-scroll-container" data-app-action-timeline-scroll data-mcp-app-scroll-host data-pip-anchor-host><div data-thread-find-target="conversation"></div></div></div></div>';
 return {...q,side,ctrl,scroll:ctrl.querySelector('.thread-scroll-container')};
}
for(const first of [true,false])test('agent pane: open and return from settings '+first,async t=>{
 const {f,p,ctrl,slot,side,scroll}=agentFixture(t,first);
 side.remove();f.apply();await settle();f.assertOn();
 const layer=f.doc.getElementById('dream-skin-wallpaper-layer');
 slot.append(side);await settle();f.assertOn();assert.equal(f.doc.getElementById(layer.id),layer);
 assert.equal(f.win[guardKey].health().sidecars,1);
 for(let i=0;i<3;i++){
  const panel=f.doc.createElement('div');panel.setAttribute('data-settings-panel-slug','general');f.doc.body.append(panel);
  await settle();f.assertClean();panel.remove();await settle();f.assertOn();
  scroll.replaceWith(scroll.cloneNode(true));await settle();f.assertOn();
  side.remove();await settle();f.assertOn();slot.append(side);await settle();f.assertOn();
 }
});
for(const [name,change] of Object.entries({
 editor:q=>q.ctrl.insertAdjacentHTML('beforeend','<div data-codex-composer-root></div>'),
 settings:q=>q.scroll.setAttribute('data-settings-panel-slug','general'),
 review:q=>q.side.setAttribute('data-code-review-display-no-drag',''),
 fake:q=>q.scroll.removeAttribute('data-mcp-app-scroll-host'),
 unowned:q=>q.ctrl.removeAttribute('data-tab-id'),
 stray:q=>q.side.append(q.scroll.cloneNode(true)),
 extra:q=>q.ctrl.after(q.ctrl.cloneNode(true)),
 foreign:q=>q.scroll.classList.add('messaging-root'),
 isolated:q=>q.p.remove(),
 detached:q=>q.main.after(q.slot),
 chat:q=>q.ctrl.setAttribute('data-chatgpt-conversation-root',''),
 unrelated:q=>q.slot.after(q.slot.cloneNode(true))
}))test('agent pane: reject '+name,async t=>{
 const q=agentFixture(t,false);q.f.apply();await settle();q.f.assertOn();
 change(q);await settle();q.f.assertClean();
})

for(const first of [false,true])for(const mode of ['hide','remove','replace','off','move'])test('settings return: '+first+' '+mode,async t=>{
 const {f,p,side,slot}=agentFixture(t,first);f.apply();await settle();f.assertOn()
 const layer=()=>f.doc.getElementById('dream-skin-wallpaper-layer')
 if(mode==='off'){f.win[stateKey].setWallpaperEnabled(false);await settle();assert.ok(!layer())}
 for(let i=0;i<5;i++){
 const settings=f.doc.createElement('section');settings.setAttribute('data-settings-panel-slug','general')
 f.doc.body.append(settings);await settle();f.assertClean()
 if(mode==='move'){side.remove();await settle();slot.append(side)}
 if(mode==='replace')p.replaceChildren(...[...p.childNodes].map(x=>x.cloneNode(true)))
 if(mode==='hide')settings.hidden=true;else settings.remove()
 await settle()
 if(mode==='off')assert.ok(!layer());else f.assertOn()
 settings.remove()
 }
})

for(const shape of ['local','agent'])for(const end of ['esc','settings','replace','work','off','review','foreign','lost'])test('account menu: '+shape+' '+end,async t=>{
 const q=shape==='local'?{f:setup(t)}:agentFixture(t,true),f=q.f,p=q.p||viewerThread(f)
 const editor=p.querySelector('[data-codex-composer-root]')
 if(!editor.querySelector('[data-codex-composer]'))editor.insertAdjacentHTML('afterbegin','<div data-codex-composer="true"></div>')
 f.apply();await settle();f.assertOn()
 const art=f.doc.getElementById('dream-skin-wallpaper-layer'),g=f.win[guardKey];
 const btns=[...editor.querySelectorAll('button')];assert.equal(btns.length,2)
 const menu=openNativeMenu(f,[]);for(const b of btns)b.hidden=true
 await settle();sameArt(f,art,'account menu')
 const mark=g.flight().samples.findLast(x=>x.trigger==='handoff');assert.equal(mark.hiddenMask,24)
 assert.equal(g.isMounted(),false)
 if(end==='settings'||end==='review'){
  const card=f.doc.createElement('section');card.setAttribute(end==='settings'?'data-settings-panel-slug':'data-code-review-display-no-drag','general')
  f.doc.body.append(card);await settle();f.assertClean()
  menu.close();for(const b of btns)b.hidden=false;await settle();f.assertClean()
  card.remove();await settle();f.assertOn();return
 }
 if(end==='esc'){menu.close();for(const b of btns)b.hidden=false;await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id),art);return}
 if(end==='replace')p.replaceWith(p.cloneNode(true))
 if(end==='work')f.setSurface('work','/work')
 if(end==='foreign')p.setAttribute('data-chatgpt-conversation-root','')
 if(end==='lost')btns[0].remove()
 if(end==='off')g.syncPreference({id:'account-off',version:g.preferences.current().version+1,enabled:false})
 await settle();f.assertClean()
})

for(const first of [true,false])for(const ms of [165,166,176])test('pending agent: '+first+' '+ms,async t=>{
 const {f,p,side,ctrl,scroll}=agentFixture(t,first)
 const target=scroll.firstElementChild;target.remove()
 const holder=ctrl.firstElementChild;holder.remove()
 f.apply();await settle();f.assertOn()
 const art=f.doc.getElementById('dream-skin-wallpaper-layer')
 ctrl.append(holder);await settle();sameArt(f,art,'incomplete')
 await new Promise(r=>setTimeout(r,ms));sameArt(f,art,'still loading')
 scroll.append(target);await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id),art)
})
for(const kind of ['cold','settings','off','edit','extra','foreign','orphan','tab'])test('pending agent: deny '+kind,async t=>{
 const {f,p,side,ctrl,scroll,slot}=agentFixture(t,true)
 const target=scroll.firstElementChild
 if(kind==='cold'){target.remove();f.apply();await settle();f.assertClean();return}
 f.apply();await settle();f.assertOn()
 target.remove();await settle()
 if(kind==='off'){const g=f.win[guardKey];g.syncPreference({id:'pending-off',version:g.preferences.current().version+1,enabled:false})}
 if(kind==='settings')p.setAttribute('data-settings-panel-slug','general')
 if(kind==='edit')ctrl.insertAdjacentHTML('beforeend','<div data-codex-composer-root></div>')
 if(kind==='extra')ctrl.append(scroll.cloneNode(true))
 if(kind==='foreign')side.setAttribute('data-dot-message','')
 if(kind==='orphan')p.remove()
 if(kind==='tab')ctrl.removeAttribute('data-tab-id')
 await settle();f.assertClean()
})

for(const order of [false,true])for(const marker of ['missingBoth','missingPip','missingMcp','viewportSibling'])test('agent warmup: '+order+' '+marker,async t=>{
 const {f,ctrl,scroll}=agentFixture(t,order)
 const viewport=ctrl.firstElementChild,root=scroll.parentElement
 const target=scroll.firstElementChild
 const loading=f.doc.createElement('div');loading.setAttribute('data-loading-indicator','')
 scroll.replaceWith(loading);f.apply();await settle();f.assertOn()
 const art=f.doc.getElementById('dream-skin-wallpaper-layer')
 for(let i=0;i<2;i++){
  if(marker!=='missingMcp')scroll.removeAttribute('data-pip-anchor-host')
  if(marker!=='missingPip')scroll.removeAttribute('data-mcp-app-scroll-host')
  target.remove()
  if(marker==='viewportSibling')ctrl.append(scroll);else loading.replaceWith(scroll)
  await settle();sameArt(f,art,'scroll only')
  scroll.append(target);await settle();sameArt(f,art,'find later')
  await new Promise(r=>setTimeout(r,176));sameArt(f,art,'pre-host')
  root.append(scroll);loading.remove()
  scroll.setAttribute('data-mcp-app-scroll-host','');scroll.setAttribute('data-pip-anchor-host','')
  await settle();f.assertOn();assert.equal(f.doc.getElementById(art.id),art)
  scroll.replaceWith(loading);await settle();f.assertOn()
 }
})
for(const why of ['cold','extra','foreign','off','settings','detached','missingViewport'])test('agent warmup veto: '+why,async t=>{
 const {f,p,scroll,ctrl,slot}=agentFixture(t,false)
 const viewport=ctrl.firstElementChild;viewport.remove()
 if(why!=='cold'){f.apply();await settle();f.assertOn()}
 scroll.removeAttribute('data-pip-anchor-host');scroll.removeAttribute('data-mcp-app-scroll-host')
 ctrl.append(viewport)
 if(why==='cold')f.apply()
 if(why==='extra')ctrl.append(scroll.cloneNode(true))
 if(why==='foreign')ctrl.setAttribute('data-dot-message','')
 if(why==='settings')scroll.setAttribute('data-settings-panel-slug','general')
 if(why==='detached')p.remove()
 if(why==='missingViewport')viewport.removeAttribute('data-app-shell-pane-content-viewport')
 if(why==='off'){const g=f.win[guardKey];g.syncPreference({id:'warmup-off',version:g.preferences.current().version+1,enabled:false})}
 await settle();f.assertClean()
})
