import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { JSDOM, VirtualConsole } from "jsdom";

process.env.CODEX_DREAM_SKIN_DATA_ROOT = fileURLToPath(new URL("./fixture-state", import.meta.url));
const { loadPayload } = await import("./engine/scripts/injector.mjs");
const theme = fileURLToPath(new URL("./fixture-theme", import.meta.url));
const loaded = await loadPayload(theme);
const mockImport = loaded.payload.replace("await import(url)", "await window.loadNativeCoreForTest(url)");
assert.notEqual(mockImport, loaded.payload);
// Synthetic model records for pagination, filtering and concurrent write tests.
// These names never enter the engine or a desktop account.
const knownModels = ["test-default", "test-fast", "test-hidden", "test-alt"].map(model => ({
  id: model, model, displayName: model, hidden: model === "test-hidden",
  supportedReasoningEfforts: ["low", "medium", "high", "max"].map(reasoningEffort => ({reasoningEffort})),
}));
const pause = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));
const SELECT = "#cmpe-subagent-model";
const EFFORT = "#cmpe-subagent-reasoning";
const APPLY = "#cmpe-apply";
const RETRY = "#cmpe-reload";
const STATUS = "#cmpe-preference-status";

function fixture(t, opts = {}) {
  const dom = new JSDOM(`<!doctype html><html><head><script type="module" src="/assets/${opts.asset ?? "348410.9ea93a7810.js"}"></script></head>
    <body><div id="root"><aside class="app-shell-left-panel"><button data-sidebar-destination="builtin:codex" aria-current="page" data-slate-sidebar-peek-product-mode="codex"></button></aside><main class="main-surface" data-app-shell-main-surface data-app-shell-active-page="true" data-rail-home-surface="home" data-rail-home-visit="1"><textarea></textarea></main>
    <button id="native" aria-haspopup="menu" data-composer-navigation-target="reasoning" data-selected-reasoning-effort="high"></button></div></body></html>`,
  { url: opts.url ?? "app://-/", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const win = dom.window;
  const doc = win.document;
  const config = { model_context_window: 500000, agents: { enabled: true, default_subagent_model: "test-default", default_subagent_reasoning_effort: "max" } };
  const requests = [], oldCalls = [], imports = [], abandoned = [];
  let version = opts.initialVersion ?? 1;
  const get = (sel) => doc.querySelector(sel);
  const value = (sel) => get(sel)?.value;
  const reply = (req, result, error) => ({
    type: "mcp-response", hostId: "local",
    message: { id: req.id, ...(error ? { error } : { result }) },
  });
  win.electronBridge = { sendMessageFromView: (msg) => { oldCalls.push(msg.type); throw Error("obsolete bridge"); } };
  win.matchMedia = () => new win.EventTarget();
  win.URL.createObjectURL = () => "blob:isolated";
  win.URL.revokeObjectURL = () => {};
  const waitUntil = async (check) => {
    for (let i = 0; i < 160; i++) {
      if (check()) return;
      await pause();
    }
    throw Error("State not reached: " + get(STATUS)?.textContent);
  };
  const rpc = {
    async request(envelope) {
      assert.equal(envelope.hostId, "local");
      assert.equal(envelope.priority, "interactive");
      assert.equal(envelope.timeoutMs, 10000);
      requests.push(envelope.request);
      const req = envelope.request;
      if (opts.intercept) {
        const result = await opts.intercept(req, reply);
        if (result !== undefined) return result;
      }
      if (req.method === "config/read") {
        assert.deepEqual(JSON.parse(JSON.stringify(req.params)), { includeLayers: true, cwd: null });
        const layers = opts.noLayer ? [] : [{ name: { type: "user", file: "/fixture/config.toml" }, version: String(version) }];
        const msg = reply(req, {
          config: structuredClone(config),
          layers,
          ...(opts.configWriteTarget ? { configWriteTarget: opts.configWriteTarget } : {}),
        });
        // Successful native replies are often delivered through the window port.
        win.dispatchEvent(new win.MessageEvent("message", { source: win, origin: win.location.origin, data: msg }));
        return undefined;
      }
      if (req.method === "model/list") {
        assert.equal(req.params.includeHidden, false);
        if (opts.paginate && req.params.cursor == null) {
          return reply(req, { data: knownModels.slice(0, 3), nextCursor: "next" });
        }
        return reply(req, { data: opts.paginate ? knownModels.slice(3) : knownModels, nextCursor: null });
      }
      if (req.method === "config/batchWrite") {
        if (req.params.expectedVersion !== String(version)) {
          return reply(req, undefined, { code: -32002, message: "配置版本已变化。" });
        }
        assert.equal(req.params.filePath, "/fixture/config.toml");
        assert.equal(req.params.reloadUserConfig, true);
        for (const edit of req.params.edits) {
          assert.ok(["agents.default_subagent_model", "agents.default_subagent_reasoning_effort"].includes(edit.keyPath));
          if (edit.value === null) assert.equal(edit.mergeStrategy, "replace");
          config.agents[edit.keyPath.split(".").at(-1)] = edit.value;
        }
        version++;
        return reply(req, { status: "ok" });
      }
      assert.fail("unexpected request " + req.method);
    },
    abandon(host, id) { assert.equal(host, "local"); abandoned.push(id); },
  };
  win.loadNativeCoreForTest = async (url) => {
    imports.push(url);
    return { __webpack_require__: (id) => {
      assert.equal(id, "GaA7");
      return { appServices: opts.noService ? {} : { appServer: rpc } };
    } };
  };
  win.eval(mockImport);
  const open = () => {
    const old = get("[data-mock-menu]");
    old?.remove();
    const menu = doc.createElement("div");
    menu.setAttribute("role", "menu");
    menu.setAttribute("data-mock-menu", "");
    menu.innerHTML = '<div data-model-picker-view></div>';
    doc.body.append(menu);
  };
  const change = (sel, v) => {
    get(sel).value = v;
    get(sel).dispatchEvent(new win.Event("change", { bubbles: true }));
  };
  t.after(() => { win.__CODEX_DREAM_SKIN_STATE__?.cleanup(); win.close(); });
  return { win, open, change, get, value, waitUntil, requests, oldCalls, imports, abandoned, config, advanceVersion: () => { version += 1; } };
}

test("native service, port and direct responses, config/effort echo, paginated list and CAS write", async (t) => {
  const f = fixture(t, { paginate: true });
  f.open();
  await f.waitUntil(() => f.get(SELECT)?.disabled === false);
  assert.equal(f.value(SELECT), "test-default");
  assert.equal(f.value(EFFORT), "max");
  assert.equal(f.get(APPLY).disabled, true);
  f.get(APPLY).click();
  assert.equal(f.requests.filter((r) => r.method === "config/batchWrite").length, 0);
  assert.equal(f.requests.filter((r) => r.method === "model/list").length, 2);
  assert.deepEqual(f.oldCalls, []);
  assert.ok(f.imports.every((url) => url === "app://-/assets/348410.9ea93a7810.js"));
  assert.ok([...f.get(SELECT).options].some((x) => x.value === "test-alt"));
  assert.ok(![...f.get(SELECT).options].some((x) => x.value === "test-hidden"));
  f.change(SELECT, "test-fast");
  f.change(EFFORT, "high");
  f.get(APPLY).click();
  await f.waitUntil(() => /已写入/.test(f.get(STATUS).textContent));
  assert.deepEqual(f.config.agents, { enabled: true, default_subagent_model: "test-fast", default_subagent_reasoning_effort: "high" });
  assert.deepEqual(f.requests.filter((r) => r.method === "config/batchWrite").flatMap((r) => r.params.edits.map((e) => e.keyPath)), [
    "agents.default_subagent_model", "agents.default_subagent_reasoning_effort",
  ]);
  const count = f.requests.length;
  f.open();
  await f.waitUntil(() => f.get(SELECT)?.disabled === false);
  assert.equal(f.value(EFFORT), "high");
  assert.equal(f.requests.length, count);
  f.change(EFFORT, "");
  f.get(APPLY).click();
  await f.waitUntil(() => f.config.agents.default_subagent_reasoning_effort === null);
  await f.waitUntil(() => /已写入/.test(f.get(STATUS).textContent));
});

test("uncached repeated opening shares requests; missing native interface is bounded and explicit", async (t) => {
  let release;
  const f = fixture(t, { intercept: (req) => req.method === "model/list" ? new Promise((resolve) => { release = resolve; }) : undefined });
  f.open();
  await f.waitUntil(() => release);
  f.open();
  await f.waitUntil(() => f.get(STATUS)?.textContent.includes("加载中"));
  assert.equal(f.requests.filter((r) => r.method === "model/list").length, 1);
  release({ type: "mcp-response", hostId: "local", message: { id: f.requests.find((r) => r.method === "model/list").id, result: { data: knownModels } } });
  await f.waitUntil(() => f.get(SELECT)?.disabled === false);
  const absent = fixture(t, { noService: true });
  absent.open();
  await absent.waitUntil(() => absent.get(STATUS)?.dataset.state === "error");
  assert.equal(absent.get(SELECT).selectedOptions[0].textContent, "无法读取设置");
  assert.equal(absent.get(RETRY).hidden, false);
  assert.equal(absent.get(APPLY).disabled, true);
  assert.deepEqual(absent.oldCalls, []);
});

test("model list error leaves retry and safe readback; failed build check sends no IPC", async (t) => {
  let attempts = 0;
  const f = fixture(t, { intercept: (req, reply) => req.method === "model/list" && ++attempts === 1
    ? reply(req, undefined, { code: -32001, message: "目录测试失败" }) : undefined });
  f.open();
  await f.waitUntil(() => /目录测试失败/.test(f.get(STATUS)?.textContent));
  assert.equal(f.get(SELECT).disabled, true);
  f.get(RETRY).click();
  f.get(RETRY).click();
  await f.waitUntil(() => f.get(SELECT)?.disabled === false);
  assert.equal(attempts, 2);
  const unsupported = fixture(t, { asset: "arbitrary.js" });
  unsupported.open();
  await unsupported.waitUntil(() => unsupported.get(STATUS)?.dataset.state === "error");
  assert.equal(unsupported.imports.length, 0);
  assert.equal(unsupported.requests.length, 0);
  assert.deepEqual(unsupported.oldCalls, []);
});

test("read-only config still echoes and removed renderer abandons pending read", async (t) => {
  const f = fixture(t, { noLayer: true });
  f.open();
  await f.waitUntil(() => /读取成功/.test(f.get(STATUS)?.textContent));
  assert.equal(f.value(SELECT), "test-default");
  f.change(SELECT, "test-fast");
  assert.equal(f.get(APPLY).disabled, true);
  const pending = fixture(t, { intercept: (req) => req.method === "model/list" ? new Promise(() => {}) : undefined });
  pending.open();
  await pending.waitUntil(() => pending.requests.some((r) => r.method === "model/list"));
  pending.win.__CODEX_DREAM_SKIN_STATE__.cleanup();
  assert.equal(pending.abandoned.length, 1);
  assert.deepEqual(pending.oldCalls, []);
});

test("new configWriteTarget shape requires its CAS version before enabling save", async (t) => {
  const f = fixture(t, { initialVersion: 7, configWriteTarget: { filePath: "/fixture/config.toml", expectedVersion: "7" } });
  f.open();
  await f.waitUntil(() => f.get(SELECT)?.disabled === false);
  assert.equal(f.get(APPLY).disabled, true);
  f.change(SELECT, "test-fast");
  f.change(EFFORT, "high");
  assert.equal(f.get(APPLY).disabled, false);
  f.get(APPLY).click();
  await f.waitUntil(() => /已写入/.test(f.get(STATUS).textContent));
  assert.equal(f.requests.find((r) => r.method === "config/batchWrite").params.expectedVersion, "7");
  assert.equal(f.config.agents.default_subagent_model, "test-fast");
  assert.equal(f.config.agents.default_subagent_reasoning_effort, "high");
  assert.equal(f.config.agents.enabled, true);
});

test("stale config version rejects a concurrent write without overwriting the winner", async (t) => {
  const f = fixture(t);
  f.open();
  await f.waitUntil(() => f.get(SELECT)?.disabled === false);
  f.change(SELECT, "test-fast");
  f.config.agents.default_subagent_model = "test-alt";
  f.config.agents.default_subagent_reasoning_effort = "max";
  f.advanceVersion();
  f.get(APPLY).click();
  await f.waitUntil(() => f.get(STATUS)?.dataset.state === "error" || /保存失败|版本已变化/.test(f.get(STATUS)?.textContent));
  assert.equal(f.requests.filter((r) => r.method === "config/batchWrite").length, 1);
  assert.equal(f.config.agents.default_subagent_model, "test-alt");
  assert.equal(f.config.agents.default_subagent_reasoning_effort, "max");
  assert.equal(f.config.agents.enabled, true);
});

test("active app route queries are allowed and unrecognized or query-bearing chunks are rejected", async (t) => {
  const route = fixture(t, { url: "app://-/?initialRoute=%2F" });
  route.open();
  await route.waitUntil(() => route.get(SELECT)?.disabled === false);
  assert.equal(route.imports[0], "app://-/assets/348410.9ea93a7810.js");

  const wrongChunk = fixture(t, { asset: "348411.9ea93a7810.js" });
  wrongChunk.open();
  await wrongChunk.waitUntil(() => wrongChunk.get(STATUS)?.dataset.state === "error");
  assert.equal(wrongChunk.imports.length, 0);
  assert.equal(wrongChunk.requests.length, 0);
  assert.deepEqual(wrongChunk.oldCalls, []);

  const queriedChunk = fixture(t, { asset: "348410.9ea93a7810.js?probe=1" });
  queriedChunk.open();
  await queriedChunk.waitUntil(() => queriedChunk.get(STATUS)?.dataset.state === "error");
  assert.equal(queriedChunk.imports.length, 0);
  assert.equal(queriedChunk.requests.length, 0);
  assert.deepEqual(queriedChunk.oldCalls, []);
});


test("a native catalogue reply from the revoked Codex generation cannot populate the next one", async (t) => {
  let release;
  let firstId;
  const f = fixture(t, { intercept: (req, reply) => {
    if (req.method !== "model/list" || firstId) return;
    firstId = req.id;
    return new Promise((resolve) => {
      release = () => resolve(reply(req, { data: [] }));
    });
  } });
  f.open();
  await f.waitUntil(() => release);
  const rail = f.get("[data-sidebar-destination]");
  rail.setAttribute("data-sidebar-destination", "builtin:chat");
  rail.setAttribute("data-slate-sidebar-peek-product-mode", "chat");
  await f.waitUntil(() => !f.get(SELECT) && f.abandoned.includes(firstId));
  release();
  await pause();
  assert.equal(f.get(SELECT), null);
  assert.equal(f.win.__CODEX_DREAM_SKIN_MODEL_CATALOGUE__, undefined);

  rail.setAttribute("data-sidebar-destination", "builtin:codex");
  rail.setAttribute("data-slate-sidebar-peek-product-mode", "codex");
  await f.waitUntil(() => f.win.__CODEX_DREAM_SKIN_STATE__);
  f.open();
  await f.waitUntil(() => f.get(SELECT)?.disabled === false);
  assert.equal(f.requests.filter((r) => r.method === "model/list").length, 2);
  assert.equal(f.value(SELECT), "test-default");
  assert.equal(f.config.agents.enabled, true);
  assert.deepEqual(f.oldCalls, []);
});
