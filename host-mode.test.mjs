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

registerCombinations({setup, settle, viewerThread, archiveHome, loaded, stateKey, guardKey});
