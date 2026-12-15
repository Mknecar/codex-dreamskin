import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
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
