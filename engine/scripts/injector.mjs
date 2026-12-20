import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import {
  DEFAULT_DAY_THEME,
  DEFAULT_NIGHT_THEME,
  invalidatePreferencesCache,
  normalizeThemePrefEntry,
  parsePreferencesJsonText,
  readAllPreferences,
  readThemePreferences,
  readThemeTransparency,
  themePreferencesPath,
} from "../assets/theme-preferences.mjs";
import { constants as fsConstants, existsSync as fsExistsSync, watch as fsWatch } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readImageMetadata } from "./image-metadata.mjs";
import {
  normalizeThemeColor,
  normalizeThemeText,
} from "../assets/theme-package-validator.mjs";
import { decodeAndValidateSafeCss } from "../assets/safe-css-validator.mjs";
import { wallpaperPreferenceProtocol } from "../assets/wallpaper-preference.mjs";
import { superviseWatcher } from "./watcher-lifecycle.mjs";
import { setTimeout as delay } from "node:timers/promises";

const wallpaperProtocol = wallpaperPreferenceProtocol();

const scriptPath = fileURLToPath(import.meta.url);
const here = path.dirname(scriptPath);
const root = path.resolve(here, "..");
const SELECTORS_PATH = path.join(root, "assets", "selectors.json");

let SELECTOR_CONTRACT = null;
let SELECTOR_MAP = new Map();
let SLIM_SELECTOR_CONTRACT = null;
let SELECTORS_HASH = "";

// 唯一选择器真源：支持启动加载与 fs.watch 热重载，并自动投影注入渲染器。
async function reloadSelectorContract() {
  const rawText = await fs.readFile(SELECTORS_PATH, "utf8");
  const parsed = JSON.parse(rawText);
  if (parsed.schema !== "codex-dream-skin-selectors/1" || !Array.isArray(parsed.selectors)) {
    throw new Error("assets/selectors.json has an unsupported schema");
  }
  const nextMap = new Map();
  const slimSelectors = [];
  for (const entry of parsed.selectors) {
    if (!entry?.key || !entry.selector || nextMap.has(entry.key)) {
      throw new Error(`assets/selectors.json has an invalid selector key: ${entry?.key || "<missing>"}`);
    }
    nextMap.set(entry.key, entry.selector);
    slimSelectors.push({
      key: entry.key,
      selector: entry.selector,
      tier: entry.tier,
      scope: entry.scope,
      required: Boolean(entry.required),
    });
  }
  const slim = {
    schema: parsed.schema,
    selectors: slimSelectors,
    stableTestids: Array.isArray(parsed.stableTestids) ? [...parsed.stableTestids] : [],
  };
  SELECTOR_CONTRACT = parsed;
  SELECTOR_MAP = nextMap;
  SLIM_SELECTOR_CONTRACT = slim;
  SELECTORS_HASH = createHash("sha256").update(JSON.stringify(slim)).digest("hex").slice(0, 20);
  return slim;
}

if (path.resolve(process.argv[1] || "") !== path.resolve(scriptPath)) await reloadSelectorContract();

const selectorFor = (key) => {
  const selector = SELECTOR_MAP.get(key);
  if (!selector) throw new Error(`Selector contract is missing ${key}`);
  return selector;
};
const selectorLiteral = (key) => JSON.stringify(selectorFor(key));
const stableTestidLiteral = (testid) => {
  if (!SELECTOR_CONTRACT.stableTestids?.includes(testid)) {
    throw new Error(`Selector contract is missing stable testid ${testid}`);
  }
  return JSON.stringify(`[data-testid="${testid}"]`);
};
const SKIN_VERSION = "1.6.0";
// .github/workflows/ci.yml's version-consistency check greps this file for a
// literal `const SKIN_VERSION = "...";` line, so the export stays a separate
// statement rather than an inline `export const`.
export { SKIN_VERSION };
const MAX_ART_BYTES = 25 * 1024 * 1024;
const MAX_VIDEO_BYTES = 30 * 1024 * 1024;
const MAX_SAFE_CSS_BYTES = 256 * 1024;
// 文件变更由 fs.watch 即时触发；完整图像复审降至五分钟，避免每半分钟解码/哈希。
const STRONG_THEME_AUDIT_MS = 300000;
const MIN_RENDERER_VIEWPORT_WIDTH = 320;
const MIN_RENDERER_VIEWPORT_HEIGHT = 240;
const VISIBLE_WINDOW_STATES = new Set(["normal", "maximized", "fullscreen"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const BROWSER_ID_PATTERN = /^[A-Za-z0-9._-]{1,200}$/;
const OPERATION_UI_HOST_ID = "chatgpt-dream-skin-operation";
const OPERATION_UI_REGISTRY_KEY = "__CHATGPT_DREAM_SKIN_OPERATION_UI__";
const OPERATION_KINDS = new Set(["apply", "pause", "switch"]);
const OPERATION_UI_STATES = new Set(["success", "error", "cancelled"]);
// Shared with macOS: in-renderer progress for pause/apply so both platforms feel the same.
const OPERATION_UI_CSS = `
  :host {
    all: initial;
    position: fixed;
    top: var(--dream-skin-operation-top, 0px);
    left: var(--dream-skin-operation-left, 0px);
    width: var(--dream-skin-operation-width, 100vw);
    height: var(--dream-skin-operation-height, 100vh);
    z-index: 2147483647;
    pointer-events: none;
    opacity: 0;
    display: grid;
    place-items: center;
    transition: opacity 180ms cubic-bezier(0.16, 1, 0.3, 1);
    font-family: "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif;
  }
  :host([data-visible="true"]) { opacity: 1; }
  .status {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    width: min(220px, calc(100% - 32px));
    min-height: 112px;
    padding: 18px 20px;
    border: 1px solid rgba(238, 239, 244, 0.16);
    border-radius: 8px;
    background: rgba(32, 33, 38, 0.94);
    color: #f3f3f6;
    box-shadow: 0 8px 24px rgba(12, 14, 19, 0.22);
    font-size: 13px;
    font-weight: 550;
    line-height: 1.35;
    text-align: center;
    transform: translateY(-4px) scale(0.98);
    transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  :host([data-visible="true"]) .status { transform: translateY(0) scale(1); }
  :host([data-tone="light"]) .status {
    border-color: #d9dbe3;
    background: rgba(248, 248, 251, 0.96);
    color: #25262c;
    box-shadow: 0 8px 24px rgba(31, 35, 48, 0.14);
  }
  .indicator {
    box-sizing: border-box;
    flex: 0 0 22px;
    width: 22px;
    height: 22px;
    color: #78a8f5;
  }
  :host([data-state="loading"]) .indicator {
    border: 2px solid currentColor;
    border-top-color: transparent;
    border-radius: 50%;
    animation: dream-skin-operation-spin 720ms linear infinite;
  }
  :host([data-state="success"]) .indicator,
  :host([data-state="error"]) .indicator,
  :host([data-state="cancelled"]) .indicator {
    display: grid;
    place-items: center;
    border-radius: 50%;
    font-size: 16px;
    font-weight: 750;
  }
  :host([data-state="success"]) .indicator { color: #53b77b; }
  :host([data-state="success"]) .indicator::before { content: "✓"; }
  :host([data-state="error"]) .indicator { color: #e26d7e; }
  :host([data-state="error"]) .indicator::before { content: "!"; }
  :host([data-state="cancelled"]) .indicator { color: #a5a7b0; }
  :host([data-state="cancelled"]) .indicator::before { content: "×"; }
  .message { min-width: 0; overflow-wrap: anywhere; }
  @keyframes dream-skin-operation-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    :host, .status { transition: none; }
    :host([data-state="loading"]) .indicator {
      animation: none;
      border-top-color: currentColor;
      opacity: 0.65;
    }
  }
`;
let operationSequence = 0;

class CdpIdentityMismatchError extends Error {}

function parseArgs(argv) {
  const options = {
    port: 9335,
    mode: "watch",
    timeoutMs: 30000,
    screenshot: null,
    reload: false,
    browserId: null,
    themeDir: path.join(root, "assets"),
    pauseFile: null,
    operationKind: null,
    operationUiState: null,
    operationMessage: null,
    operationToken: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port") options.port = Number(argv[++i]);
    else if (arg === "--once") options.mode = "once";
    else if (arg === "--watch") options.mode = "watch";
    else if (arg === "--verify") options.mode = "verify";
    else if (arg === "--remove") options.mode = "remove";
    else if (arg === "--begin-operation") options.mode = "begin-operation";
    else if (arg === "--finish-operation") options.mode = "finish-operation";
    else if (arg === "--timeout-ms") options.timeoutMs = Number(argv[++i]);
    else if (arg === "--browser-id") options.browserId = argv[++i];
    else if (arg === "--theme-dir") options.themeDir = path.resolve(argv[++i]);
    else if (arg === "--pause-file") options.pauseFile = path.resolve(argv[++i]);
    else if (arg === "--screenshot") options.screenshot = path.resolve(argv[++i]);
    else if (arg === "--operation-kind") options.operationKind = argv[++i];
    else if (arg === "--operation-ui-state") options.operationUiState = argv[++i];
    else if (arg === "--operation-message") options.operationMessage = argv[++i];
    else if (arg === "--operation-token") options.operationToken = argv[++i];
    else if (arg === "--reload") options.reload = true;
    else if (arg === "--self-test") options.mode = "self-test";
    else if (arg === "--check-payload") options.mode = "check-payload";
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) {
    throw new Error(`Invalid port: ${options.port}`);
  }
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 250 || options.timeoutMs > 120000) {
    throw new Error(`Invalid timeout: ${options.timeoutMs}`);
  }
  if (options.browserId !== null && !BROWSER_ID_PATTERN.test(options.browserId)) {
    throw new Error(`Invalid browser ID: ${options.browserId}`);
  }
  if (options.operationToken !== null && !/^\d{1,12}:\d{13}:\d{1,8}$/.test(options.operationToken)) {
    throw new Error("Invalid operation token");
  }
  if (options.mode === "begin-operation") {
    if (!OPERATION_KINDS.has(options.operationKind)) {
      throw new Error("Begin operation requires --operation-kind apply, pause, or switch");
    }
    if (!options.browserId) throw new Error("--browser-id is required in begin-operation mode");
  }
  if (options.mode === "finish-operation") {
    if (!OPERATION_UI_STATES.has(options.operationUiState)) {
      throw new Error("Finish operation requires --operation-ui-state success, error, or cancelled");
    }
    if (!options.operationToken) throw new Error("Finish operation requires --operation-token");
    if (typeof options.operationMessage !== "string" || options.operationMessage.length > 240
      || /[\r\n]/.test(options.operationMessage)) {
      throw new Error("Finish operation requires a single-line --operation-message up to 240 characters");
    }
    if (!options.browserId) throw new Error("--browser-id is required in finish-operation mode");
  }
  if (["watch", "once", "verify", "remove"].includes(options.mode) && !options.browserId) {
    throw new Error(`--browser-id is required in ${options.mode} mode`);
  }
  return options;
}

function validatedDebuggerUrl(target, port) {
  const url = new URL(target.webSocketDebuggerUrl);
  const pathIsValid = /^\/devtools\/(?:page|browser)\/[A-Za-z0-9._-]{1,200}$/.test(url.pathname);
  if (url.protocol !== "ws:" || !LOOPBACK_HOSTS.has(url.hostname) || Number(url.port) !== port ||
      url.username || url.password || url.search || url.hash || !pathIsValid) {
    throw new Error("Rejected a CDP WebSocket URL outside the allowed loopback endpoint shape");
  }
  return url.href;
}

function parseCdpMessage(data) {
  try {
    const message = JSON.parse(String(data));
    return message && typeof message === "object" ? message : null;
  } catch {
    return null;
  }
}

function browserIdFromVersion(version, port) {
  const url = validatedDebuggerUrl(version, port);
  const parsed = new URL(url);
  const match = parsed.pathname.match(/^\/devtools\/browser\/([A-Za-z0-9._-]{1,200})$/);
  if (!match || parsed.search || parsed.hash || !BROWSER_ID_PATTERN.test(match[1])) {
    throw new Error("Rejected an invalid CDP browser identity URL");
  }
  return match[1];
}

function isExcludedAuxiliaryTargetUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "app:") return false;
    const pathname = String(parsed.pathname || "").toLowerCase();
    const initialRoute = parsed.searchParams.get("initialRoute") || "";
    return pathname.endsWith("/detached-window.html") ||
      initialRoute === "/detached-window" ||
      initialRoute.startsWith("/detached-window/");
  } catch {
    return rawUrl.includes("detached-window.html") || rawUrl.includes("initialRoute=%2Fdetached-window");
  }
}

function isValidCdpPageTarget(item, port) {
  if (item?.type !== "page" || !item.url?.startsWith("app://") || typeof item.id !== "string" ||
      !BROWSER_ID_PATTERN.test(item.id) || !item.webSocketDebuggerUrl) return false;
  if (isExcludedAuxiliaryTargetUrl(item.url)) return false;
  try {
    const debuggerUrl = new URL(validatedDebuggerUrl(item, port));
    return debuggerUrl.pathname === `/devtools/page/${item.id}`;
  } catch {
    return false;
  }
}

class CdpSession {
  constructor(target, port, permit = () => true) {
    if (!permit()) throw new Error("Watcher generation revoked");
    this.permit = permit;
    this.target = target;
    this.ws = new WebSocket(validatedDebuggerUrl(target, port));
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.earlyScripts = new Set();
    this.earlyOperations = new Set();
    this.earlyRemovals = new Map();
    this.earlyReceiptMissing = false;
    this.closed = false;
  }

  async open() {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        try { this.ws.close(); } catch {}
        reject(new Error("CDP WebSocket open timed out"));
      }, 5000);
      this.ws.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once: true });
      this.ws.addEventListener("error", () => { clearTimeout(timeout); reject(new Error("CDP WebSocket open failed")); }, { once: true });
    });
    this.ws.addEventListener("message", (event) => this.onMessage(event));
    this.ws.addEventListener("error", () => this.close());
    this.ws.addEventListener("close", () => {
      this.closed = true;
      for (const waiter of this.pending.values()) {
        clearTimeout(waiter.timeout);
        waiter.reject(new Error("CDP socket closed"));
      }
      this.pending.clear();
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    return this;
  }

  onMessage(event) {
    const message = parseCdpMessage(event.data);
    if (!message) {
      this.close();
      return;
    }
    if (message.id) {
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      clearTimeout(waiter.timeout);
      this.pending.delete(message.id);
      if (message.error) {
        // Keep the numeric CDP code on the rejection: classifyNativeWindowError
        // reads it directly instead of re-parsing the human-readable message,
        // which Codex builds are free to reword at any time.
        const error = new Error(`${message.error.message} (${message.error.code})`);
        error.cdpCode = message.error.code;
        waiter.reject(error);
      } else waiter.resolve(message.result);
      return;
    }
    if (this.permit()) {
      for (const listener of this.listeners.get(message.method) ?? []) listener(message.params ?? {});
    }
  }

  on(method, listener) {
    const listeners = this.listeners.get(method) ?? [];
    listeners.push(listener);
    this.listeners.set(method, listeners);
  }

  send(method, params = {}, timeoutMs = 10000, teardown = false) {
    if (!teardown && !this.permit()) return Promise.reject(new Error("Watcher generation revoked"));
    if (this.closed) return Promise.reject(new Error("CDP session is closed"));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out: ${method}`));
      }, Math.max(250, Number(timeoutMs) || 10000));
      this.pending.set(id, { resolve, reject, timeout });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timeout);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  async evaluate(expression, timeoutMs = 10000, teardown = false) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: false,
    }, timeoutMs, teardown);
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
      throw new Error(`Renderer evaluation failed: ${detail}`);
    }
    return result.result?.value;
  }

  close() {
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timeout);
      waiter.reject(new Error("CDP session closed"));
    }
    this.pending.clear();
    this.listeners.clear();
    if (!this.closed) {
      try { this.ws.close(); } catch {}
    }
    this.closed = true;
  }
}

class BrowserIdentityAnchor {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.closed = false;
    this.closeReason = null;
    this.onCloseListeners = new Set();
    const notifyClosed = (reason = "ws-close") => {
      if (this.closed) return;
      this.closed = true;
      this.closeReason = reason;
      for (const listener of [...this.onCloseListeners]) {
        try { listener(); } catch {}
      }
      this.onCloseListeners.clear();
    };
    this.ws.addEventListener("close", (event) => {
      const detail = `ws-close:${event?.code ?? "?"}${event?.reason ? `:${event.reason}` : ""}`;
      notifyClosed(detail);
    });
    this.ws.addEventListener("error", (event) => {
      notifyClosed(`ws-error:${event?.message || "socket-error"}`);
      try { this.ws.close(); } catch {}
    });
  }

  onClose(listener) {
    if (typeof listener !== "function") return;
    if (this.closed) {
      try { listener(); } catch {}
      return;
    }
    this.onCloseListeners.add(listener);
  }

  async open() {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.close();
        reject(new Error("CDP browser identity WebSocket open timed out"));
      }, 5000);
      this.ws.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once: true });
      this.ws.addEventListener("error", () => {
        clearTimeout(timeout);
        reject(new Error("CDP browser identity WebSocket open failed"));
      }, { once: true });
      this.ws.addEventListener("close", () => {
        clearTimeout(timeout);
        reject(new Error("CDP browser identity WebSocket closed during startup"));
      }, { once: true });
    });
    if (this.closed) throw new Error("CDP browser identity WebSocket is already closed");
    return this;
  }

  close() {
    this.onCloseListeners.clear();
    if (!this.closed) {
      try { this.ws.close(); } catch {}
    }
    this.closed = true;
  }
}

async function fetchCdpJson(port, resource, timeoutMs = 5000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`http://127.0.0.1:${port}${resource}`, {
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function listAppTargets(port, expectedBrowserId = null) {
  const targets = await fetchCdpJson(port, "/json/list");
  if (!Array.isArray(targets)) throw new Error("CDP target list is not an array");
  if (expectedBrowserId) {
    const version = await fetchCdpJson(port, "/json/version");
    const actualBrowserId = browserIdFromVersion(version, port);
    if (actualBrowserId !== expectedBrowserId) {
      throw new CdpIdentityMismatchError(
        `CDP browser identity changed from ${expectedBrowserId} to ${actualBrowserId}`,
      );
    }
  }
  return targets.filter((item) => isValidCdpPageTarget(item, port));
}

async function fetchBrowserVersion(port, timeoutMs = 5000) {
  const version = await fetchCdpJson(port, "/json/version", timeoutMs);
  const browserId = browserIdFromVersion(version, port);
  return { version, browserId };
}

async function connectBrowserIdentityAnchor(port, expectedBrowserId, timeoutMs = 20000) {
  // 冷启动阶段 Electron 主线程在拉起 app-server 时可能短暂停顿 /json/version，有限重试避免 watcher 瞬时 AbortError 退出。
  const deadline = Date.now() + Math.max(1000, timeoutMs);
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const { version, browserId: actualBrowserId } = await fetchBrowserVersion(port);
      if (actualBrowserId !== expectedBrowserId) {
        throw new CdpIdentityMismatchError(
          `CDP browser identity changed from ${expectedBrowserId} to ${actualBrowserId}`,
        );
      }
      return await new BrowserIdentityAnchor(validatedDebuggerUrl(version, port)).open();
    } catch (error) {
      if (error instanceof CdpIdentityMismatchError ||
          /outside the allowed loopback|invalid CDP browser identity/i.test(String(error?.message ?? ""))) {
        throw error;
      }
      lastError = error;
      if (Date.now() + 400 >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  throw lastError ?? new Error("Timed out connecting CDP browser identity anchor");
}

const THEME_CHOICES = {
  appearance: new Set(["auto", "light", "dark"]),
  safeArea: new Set(["auto", "left", "right", "center", "none"]),
  taskMode: new Set(["auto", "ambient", "banner", "full", "off"]),
};

function normalizedUnit(value, name) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1) {
    throw new Error(`${name} must be null or a number between 0 and 1`);
  }
  return number;
}

function normalizedChoice(value, name, choices, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  if (!choices.has(value)) throw new Error(`${name} has an unsupported value: ${value}`);
  return value;
}

function normalizedText(value, name, fallback, maxLength = 120) {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value !== "string" || value.length > maxLength || /[\u0000-\u001f]/.test(value)) {
    throw new Error(`${name} must be a short single-line string`);
  }
  return value;
}

function sameFileStat(left, right) {
  return left.isFile() && right.isFile()
    && left.dev === right.dev
    && left.ino === right.ino
    && left.size === right.size
    && left.mtimeMs === right.mtimeMs
    && left.ctimeMs === right.ctimeMs;
}

function isContainedRelativePath(relativePath) {
  return relativePath !== ""
    && !path.isAbsolute(relativePath)
    && relativePath !== ".."
    && !relativePath.startsWith(`..${path.sep}`);
}

const COMPOSER_BORDER_BRIDGE_PROPS = [
  "border-color", "border-top-color", "border-right-color", "border-bottom-color",
  "border-left-color", "border-width", "border-top-width", "border-right-width",
  "border-bottom-width", "border-left-width", "border-style", "border-top-style",
  "border-right-style", "border-bottom-style", "border-left-style",
];

// 将社区 Safe CSS 的背景透明适配与输入框边框桥接提取前移至宿主机一次完成，渲染器零正则开销。
function adaptCommunitySafeCss(runtimeSource) {
  if (!runtimeSource) return { runtimeSource: "", composerBorderBridges: [] };
  const adapted = runtimeSource.replace(
    /(^[ \t]*background-color:\s*)([^;]+?)(\s*!important;)/gm,
    (declaration, prefix, color, suffix) => {
      const value = color.trim();
      if (value.toLowerCase() === "transparent") return declaration;
      const hasAlpha = /^#(?:[0-9a-f]{4}|[0-9a-f]{8})$/i.test(value)
        || /^rgba\(/i.test(value) || /^var\(/i.test(value);
      return `${prefix}rgb(from ${value} r g b / var(--ds-user-surface-alpha, ${hasAlpha ? "alpha" : "0.70"}))${suffix}`;
    },
  );
  const composerBorderBridges = COMPOSER_BORDER_BRIDGE_PROPS.filter((property) =>
    adapted.includes(`--ds-community-composer-${property}:`),
  );
  return { runtimeSource: adapted, composerBorderBridges };
}

// 宿主机 4K 壁纸有界 LRU 缓存（最多 4 项）：避免重复读盘、重复 SHA-256 与重复 Base64 编码。
const MAX_HOST_ART_CACHE = 4;
const hostArtCache = new Map();

function imageMimeFromExtension(extension) {
  const ext = String(extension || "").toLowerCase();
  return ext === ".jpg" || ext === ".jpeg" ? "image/jpeg"
    : ext === ".webp" ? "image/webp" : "image/png";
}

async function readCachedArtAsset(realImagePath, extension, imageStat) {
  const cacheKey = `${realImagePath}|${imageStat.size}|${imageStat.mtimeMs}|${imageStat.ctimeMs}`;
  const hit = hostArtCache.get(cacheKey);
  if (hit) {
    // 刷新 LRU 顺序
    hostArtCache.delete(cacheKey);
    hostArtCache.set(cacheKey, hit);
    return hit;
  }
  const imageBytes = await fs.readFile(realImagePath);
  if (imageBytes.length < 1 || imageBytes.length > MAX_ART_BYTES) {
    throw new Error(`Theme image must be between 1 byte and ${MAX_ART_BYTES / 1024 / 1024} MB`);
  }
  const artMetadata = readImageMetadata(imageBytes, extension);
  if (!artMetadata) {
    throw new Error("Theme image metadata is invalid or exceeds the 16384px / 50MP safety limit");
  }
  const imageSha256 = createHash("sha256").update(imageBytes).digest("hex");
  const artKey = imageSha256.slice(0, 20);
  const mime = imageMimeFromExtension(extension);
  const base64 = imageBytes.toString("base64");
  const artDataUrl = `data:${mime};base64,${base64}`;
  const entry = {
    imageBytes,
    artMetadata,
    imageSha256,
    artKey,
    mime,
    base64,
    artDataUrl,
  };
  hostArtCache.set(cacheKey, entry);
  while (hostArtCache.size > MAX_HOST_ART_CACHE) {
    hostArtCache.delete(hostArtCache.keys().next().value);
  }
  return entry;
}

function resolveWallpaperEnabled(allPrefs) {
  if (typeof allPrefs?.wallpaperEnabled === "boolean") return allPrefs.wallpaperEnabled;
  return allPrefs?.raw?.wallpaperEnabled !== false;
}

function payloadScriptFor(loaded) {
  if (!loaded) return null;
  return loaded.theme?.wallpaperEnabled === false ? loaded.slimPayload : loaded.payload;
}

function computeThemeFingerprint(themeText, theme, imageSha256, safeCssSource) {
  return createHash("sha256")
    .update(themeText, "utf8")
    .update(JSON.stringify({
      wallpaperEnabled: theme.wallpaperEnabled !== false,
      wallpaperPreference: theme.wallpaperPreference,
      userTransparency: theme.userTransparency,
      userPreferences: theme.userPreferences ?? null,
      autoAppearance: theme.autoAppearance,
      autoMode: theme.autoMode,
      systemAppearance: theme.systemAppearance ?? null,
    }))
    .update("\0")
    .update(imageSha256)
    .update("\0")
    .update(safeCssSource ?? "")
    .digest("hex");
}

async function loadSafeCss(themeRoot) {
  const cssPath = path.join(themeRoot, "theme.css");
  let handle;
  try {
    handle = await fs.open(cssPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    if (error.code === "ELOOP") throw new Error("Theme Safe CSS must not be a symbolic link");
    throw error;
  }
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size < 1 || before.size > MAX_SAFE_CSS_BYTES) {
      throw new Error(`Theme Safe CSS must be a non-empty file no larger than ${MAX_SAFE_CSS_BYTES} bytes`);
    }
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (!sameFileStat(before, after) || bytes.length !== after.size) {
      throw new Error("Theme Safe CSS changed while being loaded");
    }
    const { source, runtimeSource, validation } = decodeAndValidateSafeCss(bytes);
    const adapted = adaptCommunitySafeCss(runtimeSource);
    return {
      path: cssPath,
      runtimeSource: adapted.runtimeSource,
      composerBorderBridges: adapted.composerBorderBridges,
      source,
      stat: after,
      validation,
    };
  } finally {
    await handle.close();
  }
}

// 未显式设置 CODEX_DREAM_SKIN_DATA_ROOT 时，优先从 --theme-dir 所在运行态目录推导偏好文件，避免 CLI 误读 C 盘默认配置。
export function resolvePreferencesPath(themeDir = null) {
  if (process.env.CODEX_DREAM_SKIN_DATA_ROOT) {
    return themePreferencesPath("win32");
  }
  if (typeof themeDir === "string" && themeDir.trim()) {
    const resolved = path.resolve(themeDir);
    const parentDir = path.dirname(resolved);
    const siblingPref = path.join(parentDir, "theme-preferences.json");
    if (path.basename(resolved).toLowerCase() === "active-theme" || fsExistsSync(siblingPref)) {
      return siblingPref;
    }
  }
  return themePreferencesPath("win32");
}

// 统一的外观探测表达式：优先读取渲染器态，再回退原生 electronBridge -> <html> 属性/类名 -> matchMedia。
const UNIFIED_APPEARANCE_PROBE_EXPR = `(() => {
  try {
    const s = window.__CODEX_DREAM_SKIN_STATE__;
    if (s && typeof s.detectShellAppearance === "function") {
      const detected = s.detectShellAppearance();
      if (detected === "light" || detected === "dark") return detected;
    }
  } catch {}
  try {
    const native = window.electronBridge?.getSystemThemeVariant?.();
    if (native === "light" || native === "dark") return native;
  } catch {}
  const root = document.documentElement;
  const attr = root?.getAttribute("data-theme") || root?.getAttribute("data-appearance") || root?.getAttribute("data-color-mode");
  if (attr === "light" || attr === "dark") return attr;
  if (root?.classList?.contains("electron-dark") || root?.classList?.contains("dark")) return "dark";
  if (root?.classList?.contains("electron-light") || root?.classList?.contains("light")) return "light";
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {}
  return null;
})()`;

function buildPeerThemeMeta(theme) {
  if (!theme || typeof theme !== "object") return null;
  return {
    id: theme.id,
    name: theme.name,
    appearance: theme.appearance,
    artKey: theme.artKey,
    artMetadata: theme.artMetadata ?? null,
    colorMode: theme.colorMode ?? "explicit",
    explicitColorKeys: Array.isArray(theme.explicitColorKeys) ? theme.explicitColorKeys : [],
    colors: theme.colors ?? {},
    art: theme.art ?? {},
    userTransparency: theme.userTransparency,
    userPreferences: theme.userPreferences ?? null,
    hasCommunityCss: Boolean(theme.hasCommunityCss),
    composerBorderBridges: Array.isArray(theme.composerBorderBridges) ? theme.composerBorderBridges : [],
  };
}

export async function loadTheme(themeDir, preferenceOptions = {}) {
  const realThemeDir = await fs.realpath(themeDir);
  const themePath = path.join(realThemeDir, "theme.json");
  const themeText = await fs.readFile(themePath, "utf8");
  const raw = JSON.parse(themeText);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Theme root must be an object");
  }
  if (raw.schemaVersion !== 1) {
    throw new Error("Theme must use schemaVersion 1");
  }
  const image = normalizedText(raw.image, "image", null, 240);
  if (!image || path.isAbsolute(image)) throw new Error("Theme image must be a relative path");
  const imagePath = path.resolve(realThemeDir, image);
  const relativeImage = path.relative(realThemeDir, imagePath);
  if (!isContainedRelativePath(relativeImage)) {
    throw new Error("Theme image must remain inside the selected theme directory");
  }
  const extension = path.extname(imagePath).toLowerCase();
  if (![".png", ".jpg", ".jpeg", ".webp"].includes(extension)) {
    throw new Error(`Unsupported theme image format: ${extension || "missing"}`);
  }
  const realImagePath = await fs.realpath(imagePath);
  const realRelativeImage = path.relative(realThemeDir, realImagePath);
  if (!isContainedRelativePath(realRelativeImage)) {
    throw new Error("Theme image cannot escape through a link or junction");
  }
  const art = raw.art && typeof raw.art === "object" && !Array.isArray(raw.art) ? raw.art : {};
  const rawColors = raw.colors && typeof raw.colors === "object" && !Array.isArray(raw.colors)
    ? raw.colors : null;
  const colorKeys = [
    "background", "panel", "panelAlt", "accent", "accentAlt", "secondary",
    "highlight", "text", "muted", "line",
  ];
  const colors = {
    background: normalizeThemeColor(rawColors?.background, "#071116"),
    panel: normalizeThemeColor(rawColors?.panel, "#0b1a20"),
    panelAlt: normalizeThemeColor(rawColors?.panelAlt, "#10272c"),
    accent: normalizeThemeColor(rawColors?.accent, "#7cff46"),
    accentAlt: normalizeThemeColor(rawColors?.accentAlt, "#b8ff3d"),
    secondary: normalizeThemeColor(rawColors?.secondary, "#36d7e8"),
    highlight: normalizeThemeColor(rawColors?.highlight, "#642a8c"),
    text: normalizeThemeColor(rawColors?.text, "#e9fff1"),
    muted: normalizeThemeColor(rawColors?.muted, "#9ebdb3"),
    line: normalizeThemeColor(rawColors?.line, "rgba(124, 255, 70, .28)"),
  };
  const theme = {
    schemaVersion: 1,
    id: normalizeThemeText(raw.id, "custom", 80, "id", themePath),
    name: normalizeThemeText(raw.name, "Codex Dream Skin", 80, "name", themePath),
    brandSubtitle: normalizeThemeText(raw.brandSubtitle, "CODEX DREAM SKIN", 120, "brandSubtitle", themePath),
    tagline: normalizeThemeText(raw.tagline, "Make something wonderful.", 120, "tagline", themePath),
    projectPrefix: normalizeThemeText(raw.projectPrefix, "选择项目 · ", 120, "projectPrefix", themePath),
    projectLabel: normalizeThemeText(raw.projectLabel, "◉  选择项目", 120, "projectLabel", themePath),
    statusText: normalizeThemeText(raw.statusText, "DREAM SKIN ONLINE", 120, "statusText", themePath),
    quote: normalizeThemeText(raw.quote, "MAKE SOMETHING WONDERFUL", 120, "quote", themePath),
    image,
    video: typeof raw.video === "string" && raw.video.trim() ? normalizedText(raw.video, "video", null, 240) : null,
    appearance: normalizedChoice(raw.appearance, "appearance", THEME_CHOICES.appearance, "auto"),
    art: {
      focusX: normalizedUnit(art.focusX, "art.focusX"),
      focusY: normalizedUnit(art.focusY, "art.focusY"),
      safeArea: normalizedChoice(art.safeArea, "art.safeArea", THEME_CHOICES.safeArea, "auto"),
      taskMode: normalizedChoice(art.taskMode, "art.taskMode", THEME_CHOICES.taskMode, "auto"),
    },
    colorMode: rawColors ? "explicit" : "auto",
    explicitColorKeys: rawColors ? colorKeys.filter((key) => Object.hasOwn(rawColors, key)) : [],
    colors,
  };
  const prefPathForLoad = preferenceOptions.preferencesPath ?? resolvePreferencesPath(themeDir);
  // 单次读盘（并复用 stat 缓存）替代原先连续 3 次重复读取 theme-preferences.json。
  const allPrefs = await readAllPreferences(prefPathForLoad);
  theme.wallpaperPreference = wallpaperProtocol.normalize(allPrefs.raw?.wallpaperPreference, resolveWallpaperEnabled(allPrefs));
  theme.wallpaperEnabled = theme.wallpaperPreference.enabled;
  const userTransparency = await readThemeTransparency(theme.id, {
    preferencesPath: prefPathForLoad,
    prefData: allPrefs.raw,
    ...preferenceOptions,
  });
  if (userTransparency !== undefined) theme.userTransparency = userTransparency;
  const userPreferences = await readThemePreferences(theme.id, {
    preferencesPath: prefPathForLoad,
    prefData: allPrefs.raw,
  });
  if (userPreferences) theme.userPreferences = userPreferences;
  const autoPrefsForLoad = allPrefs.autoPrefs;
  theme.autoAppearance = Boolean(autoPrefsForLoad.autoAppearance);
  theme.autoMode = autoPrefsForLoad.autoMode;
  const systemAppearance = autoPrefsForLoad.autoMode === "system" ? await readWindowsSystemAppearance() : null;
  if (systemAppearance === "dark" || systemAppearance === "light") {
    theme.systemAppearance = systemAppearance;
  }
  const [themeStat, imageStat, safeCss] = await Promise.all([
    fs.stat(themePath),
    fs.stat(realImagePath),
    loadSafeCss(realThemeDir),
  ]);
  if (!imageStat.isFile()) throw new Error("Theme image is not a file");
  if (imageStat.size < 1) throw new Error("Theme image cannot be empty");
  if (imageStat.size > MAX_ART_BYTES) {
    throw new Error(`Theme image exceeds the ${MAX_ART_BYTES / 1024 / 1024} MB limit`);
  }
  const cachedArt = await readCachedArtAsset(realImagePath, extension, imageStat);
  theme.artMetadata = cachedArt.artMetadata;
  theme.artKey = cachedArt.artKey;
  theme.hasCommunityCss = Boolean(safeCss?.runtimeSource);
  theme.composerBorderBridges = safeCss?.composerBorderBridges ?? [];
  const fingerprint = computeThemeFingerprint(themeText, theme, cachedArt.imageSha256, safeCss?.source ?? "");
  return {
    theme,
    themeText,
    themePath,
    imagePath: realImagePath,
    imageBytes: cachedArt.imageBytes,
    imageSha256: cachedArt.imageSha256,
    artKey: cachedArt.artKey,
    artMime: cachedArt.mime,
    artBase64: cachedArt.base64,
    artDataUrl: cachedArt.artDataUrl,
    safeCss: safeCss?.source ?? "",
    safeCssRuntime: safeCss?.runtimeSource ?? "",
    safeCssPath: safeCss?.path ?? null,
    safeCssStatus: safeCss ? "validated" : "none",
    fingerprint,
    sourceStamp: `${themeStat.size}:${themeStat.mtimeMs}:${imageStat.size}:${imageStat.mtimeMs}:` +
      (safeCss ? `${safeCss.stat.size}:${safeCss.stat.mtimeMs}` : "none"),
  };
}

// 加载对侧日/夜主题的 4K 壁纸（命中 hostArtCache 零重读）与轻量 peerThemeMeta（<1KB），供渲染器实现零闪烁本地韧性切换。
async function loadCounterpartThemeBundle(themeId, activeThemeDir, preferencesPath = null) {
  const sourceDir = await resolveThemeSourceDir(themeId, activeThemeDir);
  if (!sourceDir) return null;
  try {
    const loaded = await loadTheme(sourceDir, {
      preferencesPath: preferencesPath ?? resolvePreferencesPath(activeThemeDir),
    });
    return {
      artKey: loaded.artKey,
      mime: loaded.artMime,
      base64: loaded.artBase64,
      peerThemeMeta: buildPeerThemeMeta(loaded.theme),
    };
  } catch {
    return null;
  }
}

// DevTools retains the script source. One non-ASCII literal otherwise
// widens the entire multi-megabyte artwork payload. The bundled template
// is checked for cooked-literal equivalence by the payload syntax audit.
// Only encode the small program and JSON literals. Leave media intact.
const narrowSource = value => typeof value !== "string" ? value :
  value.replace(/[^\x00-\x7f]/g, unit => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"));

function buildPayloadFromTemplate(template, payloadValues) {
  const payload = narrowSource(template).replace(
    /__DREAM_SKIN_(CSS|ART|HAS_ART|THEME|VERSION|STYLE_REVISION|PAYLOAD_REVISION|VIDEO|SELECTORS|TEMPLATE_REVISION|WALLPAPER_PREFERENCE)_JSON__/g,
    (_placeholder, key) => {
      const value = JSON.stringify(key === "HAS_ART" ? Boolean(payloadValues.ART) : payloadValues[key]);
      return key === "ART" || key === "VIDEO" ? value : narrowSource(value);
    },
  );
  if (/__DREAM_SKIN_[A-Z0-9_]+_JSON__/.test(payload)) {
    throw new Error("Payload placeholders were not fully replaced");
  }
  return payload;
}

function computePayloadRevision(combinedCss, template, selectorsHash, theme) {
  return createHash("sha256")
    .update(SKIN_VERSION)
    .update(combinedCss)
    .update(template)
    .update(selectorsHash)
    .update(JSON.stringify(theme))
    .digest("hex")
    .slice(0, 20);
}

// 偏好保存后基于内存缓存模板极速重建 earlyPayload 与 revision（零读盘、零线上页拆装）。
function rebuildLoadedPayloadBuffers(loadedPayload) {
  if (!loadedPayload?.templateSource || !loadedPayload?.theme) return false;
  const revision = computePayloadRevision(
    loadedPayload.combinedCss,
    loadedPayload.templateSource,
    loadedPayload.selectorsHash,
    loadedPayload.theme,
  );
  const baseValues = {
    CSS: loadedPayload.combinedCss,
    THEME: loadedPayload.theme,
    VERSION: SKIN_VERSION,
    STYLE_REVISION: loadedPayload.styleRevision,
    PAYLOAD_REVISION: revision,
    TEMPLATE_REVISION: loadedPayload.templateRevision,
    VIDEO: loadedPayload.videoDataUrl ?? null,
    SELECTORS: loadedPayload.selectorContract,
    WALLPAPER_PREFERENCE: wallpaperProtocol.normalize(loadedPayload.theme.wallpaperPreference, loadedPayload.theme.wallpaperEnabled),
  };
  loadedPayload.revision = revision;
  loadedPayload.slimPayload = buildPayloadFromTemplate(loadedPayload.templateSource, { ...baseValues, ART: null });
  loadedPayload.payload = buildPayloadFromTemplate(loadedPayload.templateSource, { ...baseValues, ART: loadedPayload.artDataUrl });
  return true;
}

export async function loadPayload(themeDir = path.join(root, "assets"), candidateTheme = null) {
  const [loadedTheme, css, renderer, hostGuard, preferenceRenderer, slimSelectors] = await Promise.all([
    candidateTheme ? Promise.resolve(candidateTheme) : loadTheme(themeDir),
    fs.readFile(path.join(root, "assets", "dream-skin.css"), "utf8"),
    fs.readFile(path.join(root, "assets", "renderer-inject.js"), "utf8"),
    fs.readFile(path.join(root, "assets", "host-mode-guard.js"), "utf8"),
    fs.readFile(path.join(root, "assets", "wallpaper-preference-renderer.js"), "utf8"),
    reloadSelectorContract(),
  ]);
  const protocol = wallpaperPreferenceProtocol.toString();
  const contract = createHash("sha256").update(hostGuard).update(preferenceRenderer).update(protocol).digest("hex");
  const template = `((protocol) => {
${preferenceRenderer}
return (${hostGuard.trim()})(window, (wallpaperPreference, canWrite) => (
${renderer}
), __DREAM_SKIN_PAYLOAD_REVISION_JSON__, ${JSON.stringify(contract)},
__DREAM_SKIN_WALLPAPER_PREFERENCE_JSON__, protocol, __DREAM_SKIN_HAS_ART_JSON__);
})((${protocol})())`;
  const combinedCss = loadedTheme.safeCssRuntime
    ? `${css}\n${loadedTheme.safeCssRuntime}\n` : css;
  const styleRevision = createHash("sha256").update(combinedCss).digest("hex").slice(0, 20);
  const templateRevision = createHash("sha256").update(template).digest("hex").slice(0, 20);
  // 模型配置走原生桥接；不读取可能含认证信息的用户配置文件。
  loadedTheme.theme.codexConfig = null;
  loadedTheme.theme.templateRevision = templateRevision;

  // 仅在 theme.json 显式声明 video 字段时探测视频文件，避免每次构建执行 4 次无效 fs.stat。
  let videoDataUrl = null;
  if (typeof loadedTheme.theme.video === "string" && loadedTheme.theme.video.trim()) {
    try {
      const themeFolder = path.dirname(loadedTheme.themePath);
      const vName = loadedTheme.theme.video.trim();
      const vPath = path.isAbsolute(vName) ? vName : path.join(themeFolder, vName);
      if (isContainedRelativePath(path.relative(themeFolder, vPath))) {
        const vStat = await fs.stat(vPath).catch(() => null);
        if (vStat && vStat.isFile()) {
          if (vStat.size > MAX_VIDEO_BYTES) {
            console.warn(`[dream-skin] Video ${vName} exceeds ${MAX_VIDEO_BYTES / (1024 * 1024)}MB limit (${(vStat.size / (1024 * 1024)).toFixed(1)}MB), skipping video background.`);
          } else {
            const vExt = path.extname(vPath).toLowerCase();
            const vMime = vExt === ".webm" ? "video/webm" : "video/mp4";
            const vBytes = await fs.readFile(vPath);
            videoDataUrl = `data:${vMime};base64,${vBytes.toString("base64")}`;
          }
        }
      }
    } catch {
      videoDataUrl = null;
    }
  }

  const artDataUrl = loadedTheme.artDataUrl
    ?? `data:${imageMimeFromExtension(path.extname(loadedTheme.imagePath))};base64,${loadedTheme.imageBytes.toString("base64")}`;
  if (!loadedTheme.theme.artKey) {
    loadedTheme.theme.artKey = createHash("sha256")
      .update(loadedTheme.imageBytes).digest("hex").slice(0, 20);
  }
  const revision = computePayloadRevision(combinedCss, template, SELECTORS_HASH, loadedTheme.theme);

  const baseValues = {
    CSS: combinedCss,
    THEME: loadedTheme.theme,
    VERSION: SKIN_VERSION,
    STYLE_REVISION: styleRevision,
    PAYLOAD_REVISION: revision,
    TEMPLATE_REVISION: templateRevision,
    VIDEO: videoDataUrl,
    SELECTORS: slimSelectors,
    WALLPAPER_PREFERENCE: wallpaperProtocol.normalize(loadedTheme.theme.wallpaperPreference, loadedTheme.theme.wallpaperEnabled),
  };
  // 用空 ART 桩负载做语法预检，避免 V8 每次解析 2MB Base64 字符串字面量（安全语义完全等价）。
  const stubPayload = buildPayloadFromTemplate(template, { ...baseValues, ART: null });
  try {
    new Function(stubPayload);
  } catch (error) {
    throw new Error(`Payload failed to parse as JavaScript: ${error.message}`);
  }
  const payload = buildPayloadFromTemplate(template, { ...baseValues, ART: artDataUrl });
  const { imageBytes: _imageBytes, ...themeState } = loadedTheme;
  return {
    ...themeState,
    payload,
    slimPayload: stubPayload,
    combinedCss,
    templateSource: template,
    videoDataUrl,
    styleRevision,
    templateRevision,
    selectorContract: slimSelectors,
    selectorsHash: SELECTORS_HASH,
    revision,
  };
}

async function fileExists(filePath) {
  if (!filePath) return false;
  try {
    return (await fs.stat(filePath)).isFile();
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function readThemeSourceStamp(loadedTheme) {
  const [themeStat, imageStat, cssStat] = await Promise.all([
    fs.stat(loadedTheme.themePath),
    fs.stat(loadedTheme.imagePath),
    fs.stat(path.join(path.dirname(loadedTheme.themePath), "theme.css")).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    }),
  ]);
  return `${themeStat.size}:${themeStat.mtimeMs}:${imageStat.size}:${imageStat.mtimeMs}:` +
    (cssStat ? `${cssStat.size}:${cssStat.mtimeMs}` : "none");
}

let prefWriteChain = Promise.resolve();
let atomicTmpSeq = 0;

function isTransientWinFsError(error) {
  return Boolean(error && ["EBUSY", "EPERM", "EACCES", "EMFILE", "ENFILE"].includes(error.code));
}

async function readTextWithRetry(filePath, attempts = 5) {
  let lastError = null;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fs.readFile(filePath, "utf8");
    } catch (error) {
      lastError = error;
      if (!isTransientWinFsError(error) || i + 1 >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * (i + 1)));
    }
  }
  throw lastError;
}

async function atomicReplaceFileWithRetry(tmpPath, targetPath, attempts = 6, permit = () => true) {
  let lastError = null;
  for (let i = 0; i < attempts; i += 1) {
    if (!permit()) throw new Error("Watcher generation revoked");
    try {
      await fs.rename(tmpPath, targetPath);
      return;
    } catch (error) {
      lastError = error;
      if (!isTransientWinFsError(error) || i + 1 >= attempts) break;
      await new Promise((resolve) => setTimeout(resolve, 25 * (i + 1)));
    }
  }
  // 回退路径：Windows 下目标文件被杀软/索引短锁时改用覆盖复制并清理临时文件。
  for (let i = 0; i < 4; i += 1) {
    if (!permit()) throw new Error("Watcher generation revoked");
    try {
      await fs.copyFile(tmpPath, targetPath);
      await fs.unlink(tmpPath).catch(() => {});
      return;
    } catch (copyError) {
      lastError = copyError;
      if (!isTransientWinFsError(copyError) || i + 1 >= 4) break;
      await new Promise((resolve) => setTimeout(resolve, 35 * (i + 1)));
    }
  }
  await fs.unlink(tmpPath).catch(() => {});
  throw lastError ?? new Error("Atomic file replacement failed");
}

async function updateThemePreferences(preferencesPath, mutator, permit = () => true) {
  const run = async () => {
    let prefObj = {
      schemaVersion: 1,
      wallpaperEnabled: true,
      autoAppearance: false,
      autoMode: "time",
      dayTheme: DEFAULT_DAY_THEME,
      nightTheme: DEFAULT_NIGHT_THEME,
      dayStartHour: 7,
      nightStartHour: 19,
      themes: {
        [DEFAULT_DAY_THEME]: { transparency: 40 },
        [DEFAULT_NIGHT_THEME]: { transparency: 38 },
      },
    };
    try {
      const raw = await readTextWithRetry(preferencesPath);
      const parsed = parsePreferencesJsonText(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Existing theme preferences JSON root is not an object");
      }
      prefObj = { ...prefObj, ...parsed };
    } catch (error) {
      // 仅在文件确实不存在（ENOENT）时初始化默认配置；任何非 ENOENT 读取/解析失败必须拒写，杜绝静默覆盖用户配置。
      if (error?.code !== "ENOENT") {
        throw new Error(`Refused to overwrite unreadable theme preferences (${error?.code || "invalid"}): ${error?.message || error}`);
      }
    }
    if (!permit()) throw new Error("Watcher generation revoked");
    await mutator(prefObj);
    if (!permit()) throw new Error("Watcher generation revoked");
    await fs.mkdir(path.dirname(preferencesPath), { recursive: true });
    const tmpPath = `${preferencesPath}.dream-tmp-${process.pid}-${Date.now()}-${++atomicTmpSeq}`;
    try {
      await fs.writeFile(tmpPath, JSON.stringify(prefObj, null, 2) + "\n", "utf8");
      await atomicReplaceFileWithRetry(tmpPath, preferencesPath, 6, permit);
    } catch (error) {
      await fs.unlink(tmpPath).catch(() => {});
      throw error;
    }
    invalidatePreferencesCache(preferencesPath);
    return prefObj;
  };
  const op = prefWriteChain.then(run, run);
  prefWriteChain = op.catch(() => {});
  return op;
}

export async function readAutoAppearancePreferences(preferencesPath = themePreferencesPath("win32")) {
  const all = await readAllPreferences(preferencesPath);
  return all.autoPrefs;
}

let cachedWindowsAppearance = { value: null, at: 0 };
export async function readWindowsSystemAppearance(maxAgeMs = 30000) {
  if (process.platform !== "win32") return null;
  const now = Date.now();
  if (cachedWindowsAppearance.value && now - cachedWindowsAppearance.at < maxAgeMs) {
    return cachedWindowsAppearance.value;
  }
  const value = await new Promise((resolve) => {
    execFile(
      "reg.exe",
      [
        "query",
        "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
        "/v",
        "AppsUseLightTheme",
      ],
      { windowsHide: true, timeout: 1500 },
      (err, stdout) => {
        if (err || !stdout) return resolve(null);
        const match = String(stdout).match(/AppsUseLightTheme\s+REG_DWORD\s+(0x[0-9a-fA-F]+|\d+)/i);
        if (!match) return resolve(null);
        const num = Number(match[1]);
        if (!Number.isFinite(num)) return resolve(null);
        resolve(num === 0 ? "dark" : "light");
      },
    );
  });
  if (value === "dark" || value === "light") {
    cachedWindowsAppearance = { value, at: now };
  }
  return value;
}

export function resolveTargetAppearance(autoPrefs, shellAppearance = null) {
  const mode = autoPrefs?.autoMode || "time";

  if (mode === "system" || mode === "codex") {
    if (shellAppearance === "light" || shellAppearance === "dark") {
      return shellAppearance;
    }
  }

  const hour = new Date().getHours();
  const dayStart = typeof autoPrefs?.dayStartHour === "number" ? autoPrefs.dayStartHour : 7;
  const nightStart = typeof autoPrefs?.nightStartHour === "number" ? autoPrefs.nightStartHour : 19;

  let isDay = false;
  if (dayStart < nightStart) {
    isDay = hour >= dayStart && hour < nightStart;
  } else {
    isDay = hour >= dayStart || hour < nightStart;
  }
  return isDay ? "light" : "dark";
}

async function resolveThemeSourceDir(targetThemeId, themeDir) {
  if (!targetThemeId || !themeDir) return null;
  const stateRoot = path.dirname(themeDir);
  const candidateDirs = [
    path.join(stateRoot, "themes", targetThemeId),
    path.join(root, "presets", targetThemeId),
    path.join(stateRoot, "saved", targetThemeId),
  ];
  for (const dir of candidateDirs) {
    try {
      const st = await fs.stat(dir);
      if (st.isDirectory()) return dir;
    } catch {}
  }
  return null;
}

async function filesHaveSameBytes(leftPath, rightPath) {
  try {
    const [leftStat, rightStat] = await Promise.all([fs.stat(leftPath), fs.stat(rightPath)]);
    if (!leftStat.isFile() || !rightStat.isFile() || leftStat.size !== rightStat.size) return false;
    const [leftBytes, rightBytes] = await Promise.all([fs.readFile(leftPath), fs.readFile(rightPath)]);
    return leftBytes.equals(rightBytes);
  } catch {
    return false;
  }
}

async function atomicCopyFileIfChanged(sourcePath, targetPath, permit) {
  if (await filesHaveSameBytes(sourcePath, targetPath)) return false;
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const tmpPath = path.join(dir, `.dream-tmp-${process.pid}-${Date.now()}-${++atomicTmpSeq}-${base}`);
  if (!permit()) return false;
  try {
    await fs.copyFile(sourcePath, tmpPath);
    await atomicReplaceFileWithRetry(tmpPath, targetPath, 6, permit);
  } catch (error) {
    await fs.unlink(tmpPath).catch(() => {});
    throw error;
  }
  return true;
}

export async function syncThemeToActive(targetThemeId, themeDir, permit = () => true) {
  if (!targetThemeId || !themeDir) return false;
  const sourceDir = await resolveThemeSourceDir(targetThemeId, themeDir);
  if (!sourceDir) {
    console.warn(`[dream-skin] Theme source directory not found for: ${targetThemeId}`);
    return false;
  }
  const sourceThemeJsonPath = path.join(sourceDir, "theme.json");
  const sourceRaw = JSON.parse(await fs.readFile(sourceThemeJsonPath, "utf8"));
  const sourceImageName = sourceRaw.image;
  if (!sourceImageName) {
    console.warn(`[dream-skin] Theme ${targetThemeId} is missing an 'image' field`);
    return false;
  }
  const sourceImagePath = path.join(sourceDir, sourceImageName);
  await fs.access(sourceImagePath);

  let changed = false;
  // Remove old background images in themeDir to prevent conflict
  try {
    const existingFiles = await fs.readdir(themeDir);
    for (const file of existingFiles) {
      if (!permit()) return changed;
      if (file.startsWith(".dream-tmp-")) continue;
      if (file !== sourceImageName && (
        file.startsWith("background.") ||
        file.startsWith("art-") ||
        /\.(png|jpg|jpeg|webp)$/i.test(file)
      )) {
        await fs.unlink(path.join(themeDir, file)).catch(() => {});
        changed = true;
      }
    }
  } catch {}

  // 原子落盘并跳过逐字节一致的文件，避免无意义的 1.6MB 磁盘重写与 fs.watch 半写态竞态。
  if (await atomicCopyFileIfChanged(sourceImagePath, path.join(themeDir, sourceImageName), permit)) {
    changed = true;
  }
  if (await atomicCopyFileIfChanged(sourceThemeJsonPath, path.join(themeDir, "theme.json"), permit)) {
    changed = true;
  }

  // Copy theme.css if exists, or remove if not
  const sourceCssPath = path.join(sourceDir, "theme.css");
  const targetCssPath = path.join(themeDir, "theme.css");
  try {
    await fs.access(sourceCssPath);
    if (await atomicCopyFileIfChanged(sourceCssPath, targetCssPath, permit)) changed = true;
  } catch {
    const existed = await fileExists(targetCssPath);
    if (existed && permit()) {
      await fs.unlink(targetCssPath).catch(() => {});
      changed = true;
    }
  }
  return changed || true;
}

async function probeSession(session) {
  return session.evaluate(`(() => {
    const initialRoute = new URLSearchParams(String(location.search || ''))
      .get('initialRoute') || '';
    const pathname = String(location.pathname || '');
    // Codex 26.1111+ 将透明桌宠悬浮窗挂载为 /index.html + html.compact-window，须与旧版 avatar-overlay 一同排除。
    const isCompactPetWindow = Boolean(document.documentElement?.classList?.contains('compact-window'));
    const excludedPetSurface = location.protocol === 'app:' && (
      isCompactPetWindow ||
      pathname.endsWith('/avatar-overlay-composition-surface.html') ||
      initialRoute === '/avatar-overlay' || initialRoute.startsWith('/avatar-overlay/')
    );
    const genericCodexSurface = () => {
      if (location.protocol !== 'app:') return false;
      const main = document.querySelector('main, [role="main"]');
      const input = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
      const branded = Boolean(document.querySelector(
        ${stableTestidLiteral("app-shell-header-context-menu-surface")},
      ));
      return Boolean(main && input && branded);
    };
    const markers = {
      shell: Boolean(document.querySelector(${selectorLiteral("shell-main")})),
      sidebar: Boolean(document.querySelector(${selectorLiteral("left-panel")})),
      composer: Boolean(document.querySelector(${selectorLiteral("composer-chrome")})),
      main: Boolean(document.querySelector(${selectorLiteral("home-route")})),
      generic: genericCodexSurface(),
    };
    const settings = Boolean(document.querySelector(${selectorLiteral("settings-panel")})) ||
      Boolean(document.querySelector(${selectorLiteral("appearance-radio")})) ||
      Boolean(document.querySelector(${stableTestidLiteral("theme-preview")}));
    const documentReady = document.readyState !== 'loading';
    const hasElectronBridge = Boolean(
      window.electronBridge && typeof window.electronBridge.sendMessageFromView === 'function',
    );
    const pageUnloading = Boolean(window.__CODEX_DREAM_SKIN_PAGE_UNLOADING__);
    return {
      markers,
      excludedPetSurface,
      documentReady,
      hasElectronBridge,
      pageUnloading,
      codex: !excludedPetSurface && !pageUnloading && documentReady && hasElectronBridge &&
        location.protocol === 'app:' &&
        ((markers.shell && markers.sidebar) || settings || markers.main || markers.generic),
    };
  })()`);
}

async function waitForCodexProbe(session, timeoutMs = 1800) {
  const deadline = Date.now() + timeoutMs;
  let probe = null;
  while (Date.now() < deadline) {
    try {
      probe = await probeSession(session);
      if (probe?.codex) return probe;
    } catch {
      // The renderer may be between documents while the early payload waits.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return probe;
}

async function connectTarget(target, port, permit) {
  const session = new CdpSession(target, port, permit);
  try {
    return await session.open();
  } catch (error) {
    session.close();
    throw error;
  }
}

function unavailableNativeWindow(error) {
  const message = String(error?.message ?? "");
  const cdpCode = Number(error?.cdpCode);
  const withoutCode = message.replace(/\s*\(-?\d+\)\s*$/, "").trim();
  const domainUnsupported = cdpCode === -32601
    || /\(-32601\)\s*$/.test(message)
    || /^method(?: ['"]Browser\.getWindowForTarget['"])? not found$/i.test(withoutCode)
    || /^['"]?Browser\.getWindowForTarget['"]? (?:wasn't|was not) found$/i.test(withoutCode);
  // Codex 26.721.x (Chrome/150) answers -32000 "Browser window not found" for
  // the app's real, focused, on-screen window -- verified live via CDP: the
  // error is identical before and after actually activating the window, while
  // documentVisibility correctly flips hidden -> visible. The domain exists but
  // this build never resolves a window for our target, so -32000 is exactly as
  // uninformative here as -32601 elsewhere. Treat both the same way and lean on
  // documentVisible, which stays a hard requirement in windowPass below, as the
  // real visibility signal. Matches macOS classifyNativeWindowError. See #256.
  const windowNotFound = cdpCode === -32000
    || /\(-32000\)\s*$/.test(message)
    || /^browser window not found$/i.test(withoutCode)
    || /^no window with given target found$/i.test(withoutCode);
  return {
    pass: false,
    bound: false,
    unsupported: domainUnsupported || windowNotFound,
    reason: domainUnsupported ? "browser-window-api-unavailable"
      : windowNotFound ? "browser-window-not-found"
      : "target-window-unavailable",
  };
}

export async function inspectTargetWindow(session, targetId) {
  if (typeof targetId !== "string" || !BROWSER_ID_PATTERN.test(targetId)) {
    return { pass: false, bound: false, reason: "invalid-target-id" };
  }

  let binding;
  try {
    binding = await session.send("Browser.getWindowForTarget", { targetId });
  } catch (error) {
    return unavailableNativeWindow(error);
  }
  if (!Number.isInteger(binding?.windowId) || binding.windowId <= 0) {
    return { pass: false, bound: false, reason: "invalid-window-binding" };
  }

  let latest;
  try {
    latest = await session.send("Browser.getWindowBounds", { windowId: binding.windowId });
  } catch (error) {
    return unavailableNativeWindow(error);
  }
  const bounds = { ...(binding.bounds ?? {}), ...(latest?.bounds ?? {}) };
  const state = typeof bounds.windowState === "string" ? bounds.windowState : null;
  const width = Number.isFinite(bounds.width) ? Number(bounds.width) : null;
  const height = Number.isFinite(bounds.height) ? Number(bounds.height) : null;
  const statePass = VISIBLE_WINDOW_STATES.has(state);
  const boundsPass = width !== null && height !== null &&
    width >= MIN_RENDERER_VIEWPORT_WIDTH && height >= MIN_RENDERER_VIEWPORT_HEIGHT;
  return {
    pass: statePass && boundsPass,
    bound: true,
    windowId: binding.windowId,
    state,
    width,
    height,
    reason: !statePass ? "window-not-visible" : !boundsPass ? "window-bounds-too-small" : null,
  };
}

async function connectCodexTargets(port, timeoutMs, expectedBrowserId) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const targets = await listAppTargets(port, expectedBrowserId);
      const connected = [];
      for (const target of targets) {
        let session;
        try {
          session = await connectTarget(target, port);
          const probe = await probeSession(session);
          if (probe?.codex) connected.push({ target, session, probe });
          else {
            if (probe?.excludedPetSurface && !await cleanupExcludedSurface(session)) {
              throw new Error("Excluded Pet surface cleanup did not verify");
            }
            session.close();
          }
        } catch (error) {
          session?.close();
          lastError = error;
        }
      }
      if (connected.length) return connected;
      lastError = new Error("No page matched the expected Codex shell markers");
    } catch (error) {
      if (error instanceof CdpIdentityMismatchError) throw error;
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error(`No verified Codex renderer on 127.0.0.1:${port}: ${lastError?.message ?? "timed out"}`);
}

async function applyToSession(session, payload) {
  return session.evaluate(payload);
}

export function earlyPayloadFor(payload) {
  // The guard observes document readiness and the native route commit itself.
  return payload;
}

async function registerEarlyPayload(session, payload) {
  const registration = session.send("Page.addScriptToEvaluateOnNewDocument", {
    source: earlyPayloadFor(payload),
  }).then((result) => {
    if (result.identifier) session.earlyScripts.add(result.identifier);
    else session.earlyReceiptMissing = true;
    return result.identifier ?? null;
  }).catch((error) => {
    if (/timed out|socket closed|session closed/i.test(error.message)) session.earlyReceiptMissing = true;
    throw error;
  });
  session.earlyOperations.add(registration);
  try {
    return await registration;
  } finally {
    session.earlyOperations.delete(registration);
  }
}

async function removeEarlyPayload(session, identifier, teardown = false) {
  if (!identifier) return true;
  const inflight = session.earlyRemovals.get(identifier);
  if (inflight && await inflight) return true;
  if (!session.earlyScripts.has(identifier)) return true;
  if (session.closed) return false;
  const removal = session.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }, 3000, teardown).then(() => {
    session.earlyScripts.delete(identifier);
    return true;
  }, () => false);
  session.earlyRemovals.set(identifier, removal);
  try {
    return await removal;
  } finally {
    if (session.earlyRemovals.get(identifier) === removal) session.earlyRemovals.delete(identifier);
  }
}

function nextOperationToken() {
  operationSequence += 1;
  return `${process.pid}:${Date.now()}:${operationSequence}`;
}

function operationKindMessage(kind) {
  if (kind === "pause") return "正在暂停皮肤…";
  if (kind === "switch") return "正在切换主题…";
  return "正在应用皮肤…";
}

function operationUiExpression(action, token, state = "loading", message = "") {
  const config = { action, token, state, message };
  return `(() => {
    const config = ${JSON.stringify(config)};
    const hostId = ${JSON.stringify(OPERATION_UI_HOST_ID)};
    const registryKey = ${JSON.stringify(OPERATION_UI_REGISTRY_KEY)};
    const css = ${JSON.stringify(OPERATION_UI_CSS)};
    const revealDelayMs = 16;
    const minimumLoadingMs = 700;
    const stateTtl = (value) => value === "loading" ? 180000
      : value === "success" ? 1800 : value === "cancelled" ? 2400 : 6000;
    const issuedAt = (value) => Number(String(value).split(":")[1]) || 0;
    const positionInMainArea = (host) => {
      const main = document.querySelector(${selectorLiteral("shell-main")}) ||
        document.querySelector("main") ||
        document.querySelector('[role="main"]') || document.documentElement;
      const rect = main.getBoundingClientRect();
      const top = Math.max(0, rect.top);
      const left = Math.max(0, rect.left);
      const width = Math.max(1, Math.min(innerWidth - left, rect.width || innerWidth));
      const height = Math.max(1, Math.min(innerHeight - top, rect.height || innerHeight));
      host.style.setProperty("--dream-skin-operation-top", String(top) + "px");
      host.style.setProperty("--dream-skin-operation-left", String(left) + "px");
      host.style.setProperty("--dream-skin-operation-width", String(width) + "px");
      host.style.setProperty("--dream-skin-operation-height", String(height) + "px");
    };
    const clearTimer = (timer) => { if (timer) clearTimeout(timer); };
    const removeHost = (expectedToken, force = false) => {
      const host = document.getElementById(hostId);
      const registry = window[registryKey];
      if (!force && host?.dataset.operationToken !== expectedToken) return false;
      if (!force && registry?.token && registry.token !== expectedToken) return false;
      clearTimer(registry?.showTimer);
      clearTimer(registry?.expiryTimer);
      clearTimer(registry?.terminalTimer);
      host?.remove();
      if (force || registry?.token === expectedToken) delete window[registryKey];
      return true;
    };
    if (config.action === "clear") {
      removeHost("", true);
      return { visible: false, cleared: true };
    }
    if (config.action === "hide") {
      return { visible: false, removed: removeHost(config.token) };
    }
    if (!window.__CODEX_DREAM_SKIN_HOST_GUARD__?.isMounted()) return { visible: false };
    let host = document.getElementById(hostId);
    if (config.action === "show") {
      const currentIssuedAt = Number(host?.dataset.operationIssuedAt || 0);
      if (host?.dataset.operationToken !== config.token && currentIssuedAt > issuedAt(config.token)) {
        return { visible: false, stale: true };
      }
      removeHost("", true);
      host = document.createElement("div");
      host.id = hostId;
      host.dataset.operationToken = config.token;
      host.dataset.operationIssuedAt = String(issuedAt(config.token));
      host.dataset.state = config.state;
      host.setAttribute("role", "status");
      host.setAttribute("aria-live", "polite");
      host.setAttribute("aria-atomic", "true");
      const rgb = getComputedStyle(document.body || document.documentElement).backgroundColor.match(/\\d+(?:\\.\\d+)?/g)?.map(Number);
      const light = rgb?.length >= 3
        ? (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) > 150
        : matchMedia("(prefers-color-scheme: light)").matches;
      host.dataset.tone = light ? "light" : "dark";
      positionInMainArea(host);
      const shadow = host.attachShadow({ mode: "open" });
      const styleNode = document.createElement("style");
      styleNode.textContent = css;
      const statusNode = document.createElement("div");
      statusNode.className = "status";
      const indicator = document.createElement("span");
      indicator.className = "indicator";
      indicator.setAttribute("aria-hidden", "true");
      const messageNode = document.createElement("span");
      messageNode.className = "message";
      messageNode.textContent = config.message;
      statusNode.append(indicator, messageNode);
      shadow.append(styleNode, statusNode);
      document.documentElement.append(host);
      const registry = {
        token: config.token,
        startedAt: Date.now(),
        showTimer: null,
        expiryTimer: null,
        terminalTimer: null,
      };
      registry.showTimer = setTimeout(() => {
        const current = document.getElementById(hostId);
        if (current?.dataset.operationToken === config.token) current.dataset.visible = "true";
      }, revealDelayMs);
      registry.expiryTimer = setTimeout(() => removeHost(config.token), stateTtl(config.state));
      window[registryKey] = registry;
      return { visible: true, state: config.state };
    }
    if (!host || host.dataset.operationToken !== config.token) {
      return { visible: false, stale: true };
    }
    const registry = window[registryKey];
    clearTimer(registry?.terminalTimer);
    clearTimer(registry?.expiryTimer);
    positionInMainArea(host);
    const terminal = config.state === "success" || config.state === "error" || config.state === "cancelled";
    const remainingLoadingMs = terminal && host.dataset.state === "loading" && registry?.startedAt
      ? Math.max(0, registry.startedAt + minimumLoadingMs - Date.now())
      : 0;
    if (remainingLoadingMs > 0 && registry?.token === config.token) {
      registry.terminalTimer = setTimeout(() => {
        const current = document.getElementById(hostId);
        const currentRegistry = window[registryKey];
        if (current?.dataset.operationToken !== config.token || currentRegistry?.token !== config.token) return;
        current.dataset.state = config.state;
        current.dataset.visible = "true";
        const currentMessage = current.shadowRoot?.querySelector(".message");
        if (currentMessage) currentMessage.textContent = config.message;
        clearTimer(currentRegistry.expiryTimer);
        currentRegistry.expiryTimer = setTimeout(() => removeHost(config.token), stateTtl(config.state));
      }, remainingLoadingMs);
      return { visible: true, state: "loading", deferred: true };
    }
    host.dataset.state = config.state;
    host.dataset.visible = "true";
    const messageNode = host.shadowRoot?.querySelector(".message");
    if (messageNode) messageNode.textContent = config.message;
    if (registry?.token === config.token) {
      registry.expiryTimer = setTimeout(() => removeHost(config.token), stateTtl(config.state));
    }
    return { visible: true, state: config.state };
  })()`;
}

async function updateOperationUi(session, action, token, state, message, timeoutMs = 10000) {
  if (session.closed) return false;
  const result = await session.evaluate(
    operationUiExpression(action, token, state, message),
    timeoutMs,
  );
  return Boolean(result?.visible || result?.cleared || result?.removed);
}

async function bestEffortOperationUi(session, action, token, state, message, timeoutMs = 10000) {
  try {
    return await updateOperationUi(session, action, token, state, message, timeoutMs);
  } catch (error) {
    console.error(`[dream-skin] client status unavailable: ${error.message}`);
    return false;
  }
}

async function presentOperationUi(session, token, state, message, timeoutMs = 10000) {
  const updated = await bestEffortOperationUi(
    session, "update", token, state, message, timeoutMs,
  );
  if (updated) return true;
  return bestEffortOperationUi(session, "show", token, state, message, timeoutMs);
}

async function removeFromSession(session, teardown = false, generationId = null) {
  return session.evaluate(`(() => {
    const owner = ${JSON.stringify(generationId)};
    if (owner !== null) {
      if (window.__CODEX_DREAM_SKIN_WATCH_GENERATION__ !== owner) return true;
      delete window.__CODEX_DREAM_SKIN_WATCH_GENERATION__;
    }
    const guard = window.__CODEX_DREAM_SKIN_HOST_GUARD__;
    if (guard) { guard.dispose(); return true; }
    window.__CODEX_DREAM_SKIN_DISABLED__ = true;
    try { window.__CODEX_DREAM_SKIN_TOOLBAR__?.dispose?.(); } catch {}
    delete window.__CODEX_DREAM_SKIN_TOOLBAR__;
    const state = window.__CODEX_DREAM_SKIN_STATE__;
    let cleaned = false;
    try { cleaned = Boolean(state?.cleanup && state.cleanup({ hotSwap: false })); } catch {}
    // 防御性幂等断联：无论 renderer cleanup 是否成功或半途抛错，都先确保旧观察者、定时器与监听全部解除，杜绝僵尸闭包回写 DOM/状态。
    try { state?.rootObserver?.disconnect?.(); } catch {}
    try { state?.partObserver?.disconnect?.(); } catch {}
    try { if (state?.timer) clearInterval(state.timer); } catch {}
    try { if (state?.scheduler?.timeout) clearTimeout(state.scheduler.timeout); } catch {}
    try { if (state?.analysisTimer) clearTimeout(state.analysisTimer); } catch {}
    try { if (state?.idleOffEvictTimer) clearTimeout(state.idleOffEvictTimer); } catch {}
    try {
      if (state?.mediaHandler && state?.mediaQuery?.removeEventListener) {
        state.mediaQuery.removeEventListener('change', state.mediaHandler);
      }
    } catch {}
    try {
      if (state?.navigationHandler && state?.navigation?.removeEventListener) {
        state.navigation.removeEventListener('navigate', state.navigationHandler);
      }
    } catch {}
    try { if (state?.popstateHandler) window.removeEventListener('popstate', state.popstateHandler); } catch {}
    try { if (state?.hashchangeHandler) window.removeEventListener('hashchange', state.hashchangeHandler); } catch {}
    try { if (state?.visibilitySyncHandler) document.removeEventListener('visibilitychange', state.visibilitySyncHandler); } catch {}
    try { if (state?.bodyReadyHandler) document.removeEventListener('DOMContentLoaded', state.bodyReadyHandler); } catch {}
    if (cleaned) return true;
    // 防御性兜底清理：即使 renderer cleanup 异常或仅半初始化，也保证零节点/样式/Blob/全局缓存残留。
    try { if (typeof state?.unsubscribeThemeVariant === 'function') state.unsubscribeThemeVariant(); } catch {}
    const root = document.documentElement;
    for (const attribute of [...(root?.attributes || [])]) {
      if (attribute.name.startsWith('data-dream-')) root.removeAttribute(attribute.name);
    }
    for (const property of Array.from(root?.style ?? [])) {
      if (property.startsWith('--dream-') || property.startsWith('--ds-') || property.startsWith('--cdx-ds-')) {
        root.style.removeProperty(property);
      }
    }
    for (const node of document.querySelectorAll('[data-ds-part]')) {
      node.removeAttribute('data-ds-part');
    }
    for (const node of document.querySelectorAll('[data-cmpe-card], [data-cmpe-wrapper]')) {
      node.removeAttribute('data-cmpe-card');
      node.removeAttribute('data-cmpe-wrapper');
    }
    document.getElementById('dream-skin-wallpaper-entry')?.closest?.('.ds-we-entry-wrapper')?.remove();
    for (const id of [
      'codex-dream-toolbar',
      'codex-dream-overflow-overlay',
      'codex-dream-popover-overlay',
      'codex-dream-wallpaper-item',
      'codex-dream-wallpaper-group',
      'codex-dream-wallpaper-trigger',
      'codex-dream-wallpaper-power',
      'codex-dream-overflow-trigger',
      'codex-dream-overflow-menu',
      'codex-dream-popover',
      'dream-skin-wallpaper-entry',
      'dream-skin-wallpaper-modal-backdrop',
      'dream-skin-wallpaper-layer',
      'dream-skin-wallpaper-scrim-overlay',
      'dream-skin-wallpaper-style',
      'dream-skin-video-bg',
      'codex-model-picker-extension',
      'codex-model-picker-extension-style',
      'codex-dream-skin-style',
    ]) {
      document.getElementById(id)?.remove();
    }
    const sheets = window.__CODEX_DREAM_SKIN_STYLE_SHEETS__;
    if (sheets && 'adoptedStyleSheets' in document) {
      document.adoptedStyleSheets = [...document.adoptedStyleSheets]
        .filter((sheet) => !sheets.has(sheet));
    }
    delete window.__CODEX_DREAM_SKIN_STYLE_SHEETS__;
    const artCache = window.__CODEX_DREAM_SKIN_ART_CACHE__;
    if (artCache && typeof artCache.values === 'function') {
      for (const entry of artCache.values()) {
        try { if (entry?.url) URL.revokeObjectURL(entry.url); } catch {}
      }
      try { artCache.clear(); } catch {}
    }
    delete window.__CODEX_DREAM_SKIN_ART_CACHE__;
    delete window.__CODEX_DREAM_SKIN_PEER_THEMES__;
    const pending = window.__CODEX_DREAM_SKIN_HOTSWAP_PENDING__;
    try { if (pending?.oldArtUrl) URL.revokeObjectURL(pending.oldArtUrl); } catch {}
    delete window.__CODEX_DREAM_SKIN_HOTSWAP_PENDING__;
    delete window.__CODEX_DREAM_SKIN_HOTSWAP_MODAL_OPEN__;
    delete window.__CODEX_DREAM_SKIN_ANALYSIS_CACHE_NATIVE_1__;
    delete window.__CODEX_DREAM_SKIN_MODEL_CATALOGUE__;
    try { if (state?.artUrl) URL.revokeObjectURL(state.artUrl); } catch {}
    delete window.__CODEX_DREAM_SKIN_STATE__;
    return true;
  })()`, 3000, teardown);
}

async function verifyRemovedSession(session) {
  return session.evaluate(`(() => {
    const root = document.documentElement;
    const hasAttributes = [...root.attributes].some((attribute) =>
      attribute.name.startsWith('data-dream-'));
    const hasVariables = Array.from(root.style).some((property) =>
      property.startsWith('--dream-') || property.startsWith('--ds-') || property.startsWith('--cdx-ds-'));
    const hasParts = Boolean(document.querySelector('[data-ds-part]'));
    const sheets = window.__CODEX_DREAM_SKIN_STYLE_SHEETS__;
    const hasSheets = Boolean(sheets?.size && 'adoptedStyleSheets' in document &&
      [...document.adoptedStyleSheets].some((sheet) => sheets.has(sheet)));
    const hasDomLeak = Boolean(
      document.getElementById('codex-dream-skin-style') ||
      document.getElementById('codex-dream-toolbar') ||
      document.getElementById('codex-dream-overflow-overlay') ||
      document.getElementById('codex-dream-popover-overlay') ||
      document.getElementById('dream-skin-wallpaper-layer') ||
      document.getElementById('dream-skin-wallpaper-modal-backdrop') ||
      document.getElementById('dream-skin-wallpaper-entry') ||
      document.getElementById('codex-model-picker-extension'),
    );
    return !hasAttributes && !hasVariables && !hasParts && !hasSheets && !hasDomLeak &&
      !window.__CODEX_DREAM_SKIN_STATE__ && !window.__CODEX_DREAM_SKIN_TOOLBAR__ &&
      !window.__CODEX_DREAM_SKIN_ART_CACHE__ && !window.__CODEX_DREAM_SKIN_PEER_THEMES__;
  })()`);
}

export async function cleanupExcludedSurface(session) {
  if (!await removeFromSession(session)) return false;
  return verifyRemovedSession(session);
}

export async function verifySession(
  session,
  targetId,
  expectedThemeId = null,
  expectedRevision = null,
) {
  const nativeWindow = await inspectTargetWindow(session, targetId);
  return session.evaluate(`(() => {
    const box = (node) => {
      if (!node) return null;
      const r = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      const opacity = Number.parseFloat(style.opacity);
      const right = Number.isFinite(r.right) ? r.right : r.x + r.width;
      const bottom = Number.isFinite(r.bottom) ? r.bottom : r.y + r.height;
      let cssVisible = r.width > 0 && r.height > 0 && style.display !== 'none' &&
        style.visibility !== 'hidden' && style.visibility !== 'collapse' &&
        style.contentVisibility !== 'hidden' && (!Number.isFinite(opacity) || opacity > 0);
      try {
        if (typeof node.checkVisibility === 'function') {
          cssVisible = cssVisible && node.checkVisibility({
            checkOpacity: true,
            checkVisibilityCSS: true,
          });
        }
      } catch {}
      const intersectsViewport = right > 0 && bottom > 0 && r.x < innerWidth && r.y < innerHeight;
      return {
        x: Math.round(r.x), y: Math.round(r.y),
        width: Math.round(r.width), height: Math.round(r.height),
        visible: Boolean(node.isConnected !== false && cssVisible && intersectsViewport),
        withinViewport: r.x >= 0 && r.y >= 0 && right <= innerWidth && bottom <= innerHeight,
      };
    };
    const activeNodes = (selector) => [...document.querySelectorAll(selector)]
      .filter((node) => !node.closest?.('[data-app-shell-active-page="false"]'));
    // Hidden home-icon is an intentional theme rule: use ancestry for signals,
    // and the existing visibility test only for measured layout landmarks.
    const firstActive = (selector) => activeNodes(selector)[0] ?? null;
    const firstVisible = (selector) => {
      const nodes = activeNodes(selector);
      return nodes.find((node) => box(node)?.visible) ?? nodes[0] ?? null;
    };
    const homeIndicator = firstActive(${selectorLiteral("home-icon")});
    const homeSignal = homeIndicator ?? firstActive(${selectorLiteral("game-source")}) ??
      firstActive(${selectorLiteral("home-suggestions")});
    const homeRoute = homeSignal?.closest('[role="main"]') ?? null;
    // Codex 26.721.x can render the home content before home-icon. Reuse the
    // already-resolved semantic home container so a healthy home session is
    // not rejected solely because the stricter home-icon selector is late.
    const home = firstVisible(${selectorLiteral("home-route")}) ?? homeRoute;
    const suggestions = home?.querySelector(${selectorLiteral("home-suggestions")}) ?? null;
    const cardButtons = suggestions ? [...suggestions.querySelectorAll('button')] : [];
    const cards = cardButtons.map(box);
    const visibleCards = cards.filter((item) => item?.visible);
    const suggestionLabels = cardButtons.flatMap((button) => {
      const expectedColor = getComputedStyle(button).color;
      return [...button.querySelectorAll('*')]
        .filter((node) => [...node.childNodes].some((child) =>
          child.nodeType === 3 && child.textContent.trim()))
        .map((node) => ({
          ...box(node),
          text: String(node.textContent ?? "").trim().slice(0, 80),
          color: getComputedStyle(node).color,
          expectedColor,
        }));
    });
    const visibleSuggestionLabels = suggestionLabels.filter((item) => item?.visible);
    const suggestionLabelColorsMatch = visibleSuggestionLabels.every((item) =>
      item.color === item.expectedColor);
    const settingsAnchor = firstVisible(${selectorLiteral("settings-panel")}) ||
      firstVisible(${selectorLiteral("appearance-radio")}) ||
      firstVisible(${stableTestidLiteral("theme-preview")});
    const runtime = window.__CODEX_DREAM_SKIN_STATE__;
    const adopted = runtime?.styleMode === 'adopted' &&
      [...document.adoptedStyleSheets].includes(runtime.styleSheet);
    const fallback = runtime?.styleMode === 'style' &&
      document.getElementById('codex-dream-skin-style') === runtime.styleNode;
    // Codex 26.721+ moved the real home content out of home.firstElementChild's
    // descendant chain: that wrapper now only holds the (usually empty) native
    // .home-banners slot, and the actual content became its sibling instead
    // (see #244). Prefer a sibling of the banner-holding wrapper when present;
    // fall back to the pre-26.721 first-child chain (deepest visible node)
    // otherwise, so older Codex builds keep working unchanged.
    const homeChildren = home?.children ? Array.from(home.children) : [];
    const bannerHolder = homeChildren.find((el) => el.querySelector(${selectorLiteral("home-banners")}));
    const siblingCandidates = homeChildren.filter((el) => el !== bannerHolder).map(box);
    const heroChain = [];
    for (let node = home?.firstElementChild ?? null; node && heroChain.length < 3;
      node = node.firstElementChild) heroChain.push(node);
    const boxableChain = heroChain.filter((node) => typeof node?.getBoundingClientRect === "function");
    const chainCandidates = boxableChain.map(box);
    const hero = siblingCandidates.find((item) => item?.visible && item.width >= 280 && item.height >= 120)
      ?? chainCandidates.findLast((item) => item?.visible)
      ?? siblingCandidates.find((item) => item?.visible)
      ?? box(boxableChain[boxableChain.length - 1]);
    const result = {
      installed: document.documentElement.getAttribute('data-dream-skin') === 'active',
      wallpaperEnabled: document.documentElement.getAttribute('data-dream-wallpaper') !== 'off',
      page: document.documentElement.getAttribute('data-dream-page') ?? null,
      version: runtime?.version ?? null,
      expectedVersion: ${JSON.stringify(SKIN_VERSION)},
      themeId: runtime?.themeId ?? null,
      revision: runtime?.revision ?? null,
      styleMode: runtime?.styleMode ?? null,
      stylePresent: Boolean(adopted || fallback),
      scope: runtime?.scope ?? null,
      businessClassPollution: [...document.querySelectorAll('[class]')].filter((node) =>
        [...node.classList].some((name) => /^(?:dream-|codex-dream-skin(?:-|$))/.test(name))
      ).length,
      homePresent: Boolean(home),
      suggestionsPresent: Boolean(suggestions),
      homeSurface: box(home),
      settingsAnchor: box(settingsAnchor),
      hero,
      cards,
      visibleCardCount: visibleCards.length,
      suggestionLabels,
      suggestionLabelColorsMatch,
      composer: box(firstVisible(${selectorLiteral("composer-chrome")})),
      shell: box(firstVisible(${selectorLiteral("shell-main")})),
      sidebar: box(firstVisible(${selectorLiteral("left-panel")})),
      genericMain: box(firstVisible('[data-ds-part="main"], [data-ds-part="home"]')),
      genericInput: box(firstVisible('[data-ds-part="composer"]')),
      nativeWindow: ${JSON.stringify(nativeWindow)},
      documentVisibility: document.visibilityState ?? null,
      documentHidden: document.hidden === true,
      viewport: { width: innerWidth, height: innerHeight },
      documentOverflow: {
        x: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        y: document.documentElement.scrollHeight > document.documentElement.clientHeight,
      },
    };
    const homeScope = result.scope?.baseState === 'home' || result.homePresent;
    const l1ScopePass = result.scope?.level === 'L1' &&
      Array.isArray(result.scope?.missingL1) && result.scope.missingL1.length === 0;
    const genericStructurePass = l1ScopePass && Boolean(result.genericMain?.visible) &&
      Boolean(result.genericInput?.visible || (homeScope && result.homeSurface?.visible));
    const l0StructurePass = result.scope?.level === 'L0' &&
      result.scope?.baseState === 'settings' && Boolean(result.settingsAnchor?.visible);
    const structurePass = l0StructurePass || (l1ScopePass &&
      (Boolean(result.shell?.visible && result.sidebar?.visible) || genericStructurePass));
    const documentPass = result.documentVisibility === 'visible' && !result.documentHidden;
    const viewportPass = result.viewport.width >= ${MIN_RENDERER_VIEWPORT_WIDTH} &&
      result.viewport.height >= ${MIN_RENDERER_VIEWPORT_HEIGHT};
    const nativeWindowPass = result.nativeWindow?.pass === true;
    // Codex 26.721.x (Chrome/150) cannot resolve a native window for our target
    // even when that window is real, focused and on-screen (-32000), and older
    // builds omit the Browser domain outright (-32601). The injector classifies
    // both as unsupported; in that case fall back to the renderer's own
    // visibility evidence instead of failing every install. documentPass and
    // viewportPass below stay hard requirements, so a genuinely hidden or
    // collapsed window still fails closed. Mirrors the macOS
    // assessRendererVerification fallbackWindowPass. See #256.
    const fallbackWindowPass = result.nativeWindow?.unsupported === true;
    const windowPass = nativeWindowPass || fallbackWindowPass;
    const expectedThemeId = ${JSON.stringify(expectedThemeId)};
    const expectedRevision = ${JSON.stringify(expectedRevision)};
    const payloadPass = (!expectedThemeId || result.themeId === expectedThemeId) &&
      (!expectedRevision || result.revision === expectedRevision);
    result.expectedThemeId = expectedThemeId;
    result.expectedRevision = expectedRevision;
    result.readiness = {
      windowPass, documentPass, viewportPass, structurePass,
      nativeWindowPass, fallbackWindowPass,
    };
    // A visible shell can coexist with a Home composer pushed below the window.
    // Mere intersection is insufficient: the observed Windows regression left
    // only 37px of a 98px composer inside a 600px viewport. Keep this requirement
    // scoped to Home, since tool/settings pages can legitimately omit input.
    const homeComposer = result.composer ?? result.genericInput;
    result.homeComposerPass = !homeScope || Boolean(
      homeComposer?.visible && homeComposer.withinViewport
    );
    const homePass = !homeScope || (
      result.homeComposerPass &&
      result.homePresent && Boolean(result.homeSurface?.visible) &&
      ((result.hero?.visible && result.hero.width >= 280 && result.hero.height >= 120) ||
        Boolean(result.genericMain?.visible)) &&
      (!result.suggestionsPresent || result.visibleCardCount === 0 || (
        result.suggestionLabels.filter((item) => item?.visible).length >= result.visibleCardCount &&
        result.suggestionLabelColorsMatch
      ))
    );
    result.pass = result.installed && result.version === result.expectedVersion &&
      result.stylePresent && result.businessClassPollution === 0 && !result.documentOverflow.x &&
      windowPass && documentPass && viewportPass && structurePass &&
      payloadPass && homePass;
    return result;
  })()`);
}

async function waitForVerifiedSession(
  session,
  targetId,
  timeoutMs,
  expectedThemeId = null,
  expectedRevision = null,
) {
  const deadline = Date.now() + timeoutMs;
  let lastResult;
  let lastError;
  while (Date.now() < deadline) {
    try {
      lastResult = await verifySession(session, targetId, expectedThemeId, expectedRevision);
      lastError = null;
      if (lastResult.pass) return lastResult;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!lastResult && lastError) throw lastError;
  return lastResult;
}

async function capture(session, outputPath) {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const result = await session.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: false,
  });
  await fs.writeFile(outputPath, Buffer.from(result.data, "base64"));
}

async function runBeginOperation(options) {
  const connected = await connectCodexTargets(options.port, options.timeoutMs, options.browserId);
  const operationToken = options.operationToken ?? nextOperationToken();
  let shown = false;
  try {
    const results = await Promise.all(connected.map(({ session }) => presentOperationUi(
      session,
      operationToken,
      "loading",
      operationKindMessage(options.operationKind),
      Math.max(250, Math.floor(options.timeoutMs / 2)),
    )));
    shown = results.some(Boolean);
  } finally {
    for (const { session } of connected) session.close();
  }
  if (!shown) throw new Error("Could not show operation progress in the verified Codex renderer");
  process.stdout.write(`${operationToken}\n`);
}

async function runFinishOperation(options) {
  const connected = await connectCodexTargets(options.port, options.timeoutMs, options.browserId);
  let shown = false;
  try {
    const results = await Promise.all(connected.map(({ session }) => presentOperationUi(
      session,
      options.operationToken,
      options.operationUiState,
      options.operationMessage,
      Math.max(250, Math.floor(options.timeoutMs / 2)),
    )));
    shown = results.some(Boolean);
  } finally {
    for (const { session } of connected) session.close();
  }
  if (!shown) throw new Error("Could not show the completed operation state in the verified Codex renderer");
}

async function runOneShot(options) {
  const connected = await connectCodexTargets(options.port, options.timeoutMs, options.browserId);
  const operationToken = options.mode === "once" || options.mode === "remove"
    ? options.operationToken ?? nextOperationToken()
    : null;
  if (operationToken) {
    const message = options.mode === "remove" ? "正在暂停皮肤…" : "正在准备皮肤…";
    const action = options.operationToken ? presentOperationUi : (session, token, state, text) =>
      bestEffortOperationUi(session, "show", token, state, text);
    await Promise.all(connected.map(({ session }) => action(
      session, operationToken, "loading", message,
    )));
  }
  let loadedPayload = null;
  try {
    loadedPayload = (options.mode === "once" || options.mode === "verify" || options.reload)
      ? await loadPayload(options.themeDir) : null;
  } catch (error) {
    if (operationToken) {
      await Promise.all(connected.map(({ session }) => presentOperationUi(
        session, operationToken, "error", "皮肤准备失败",
      )));
    }
    for (const { session } of connected) session.close();
    throw error;
  }
  const payload = payloadScriptFor(loadedPayload);
  const results = [];
  let screenshotCaptured = false;
  try {
    for (const { target, session, probe } of connected) {
      try {
        if (options.mode === "remove") await removeFromSession(session);
        else if (options.mode === "once") {
          if (operationToken) {
            await bestEffortOperationUi(
              session, "update", operationToken, "loading",
              `正在应用「${loadedPayload.theme.name}」…`,
            );
          }
          await applyToSession(session, payload);
          await new Promise((resolve) => setTimeout(resolve, 850));
        }
        if (options.reload) {
          await session.send("Page.reload", { ignoreCache: true });
          await new Promise((resolve) => setTimeout(resolve, 1600));
          if (options.mode !== "remove") {
            if (operationToken) {
              await presentOperationUi(
                session, operationToken, "loading",
                `正在应用「${loadedPayload.theme.name}」…`,
              );
            }
            await applyToSession(session, payload);
          }
        }
        if (operationToken) {
          await presentOperationUi(
            session,
            operationToken,
            "loading",
            options.mode === "remove" ? "正在确认皮肤已暂停…" : "正在检查显示效果…",
          );
        }
        const verified = options.mode === "remove"
          ? await verifyRemovedSession(session)
          : (options.reload || options.mode === "once" || options.mode === "verify")
            ? await waitForVerifiedSession(
              session,
              target.id,
              options.timeoutMs,
              loadedPayload?.theme.id ?? null,
              loadedPayload?.revision ?? null,
            )
            : await verifySession(session, target.id);
        results.push({ targetId: target.id, markers: probe.markers, result: verified });
        if (operationToken) {
          const passed = options.mode === "remove" ? verified === true : verified?.pass;
          await presentOperationUi(
            session,
            operationToken,
            passed ? "success" : "error",
            passed
              ? options.mode === "remove" ? "皮肤已暂停" : `已应用「${loadedPayload.theme.name}」`
              : options.mode === "remove" ? "暂停校验失败" : "显示校验失败",
          );
        }
        if (options.screenshot && !screenshotCaptured) {
          if (operationToken) {
            await bestEffortOperationUi(session, "hide", operationToken, "loading", "");
          }
          await capture(session, options.screenshot);
          screenshotCaptured = true;
        }
      } catch (error) {
        if (operationToken) {
          await presentOperationUi(
            session,
            operationToken,
            "error",
            options.mode === "remove" ? "暂停失败，请重试" : "应用失败，请重试",
          );
        }
        results.push({ targetId: target.id, markers: probe?.markers, error: error.message });
      } finally {
        session.close();
      }
    }
  } finally {
    for (const { session } of connected) session.close();
  }
  console.log(JSON.stringify({ mode: options.mode, port: options.port, targets: results }, null, 2));
  const failed = results.length === 0 || results.some((item) =>
    item.error || (options.mode === "remove" ? item.result !== true : !item.result?.pass));
  if (failed) process.exitCode = 2;
}

async function runWatch(options) {
  return superviseWatcher(options, {
    script: scriptPath,
    async probe(permit) {
      if (!permit()) return null;
      const { browserId } = await fetchBrowserVersion(options.port, 1500);
      if (!permit()) return null;
      if (browserId !== options.browserId) throw new CdpIdentityMismatchError("Fresh browserId does not match the approved host");
      const targets = await listAppTargets(options.port);
      if (!permit()) return null;
      if (!targets.length) throw new Error("Host exposes no supported Codex targets");
      const { version, browserId: finalId } = await fetchBrowserVersion(options.port, 1500);
      if (!permit()) return null;
      if (finalId !== browserId) throw new CdpIdentityMismatchError("Host changed during target validation");
      return { url: validatedDebuggerUrl(version, options.port) };
    },
    activate: (generation) => runActiveWatch(options, generation),
  });
}

async function runActiveWatch(options, { transport, active: allowGeneration, signal, onConnected, safePause }) {
  let stopping = false;
  let incompleteTeardown = false;
  const generationId = randomUUID();
  const active = () => !stopping && allowGeneration();
  const ownedPayloadFor = (loaded) => `(() => {
    window.__CODEX_DREAM_SKIN_WATCH_GENERATION__ = ${JSON.stringify(generationId)};
    return (${payloadScriptFor(loaded)});
  })()`;
  const watcherStartedAt = Date.now();
  if (!active()) return;
  let identityAnchor = await new BrowserIdentityAnchor(transport.url).open();
  if (!active()) { identityAnchor.close(); return; }
  onConnected();
  const sessions = new Map();
  const sessionStates = new Map();
  const earlyScripts = new Map();
  const ownedSessions = new WeakSet();
  // Page registrations are DevTools-session scoped. A disconnected socket
  // cannot remove one of its old opaque ids via a different connection.
  // Keep the renderer ownership debt until a verified handoff or cleanup.
  const detached = new Map();
  const transportLosses = new Map();
  const isClosedTransport = session => session.closed && session.ws.readyState === WebSocket.CLOSED;
  const lossTimestamps = new Map();
  const unverifiedLists = new Map();
  const verifiedList = async () => {
    const raw = await fetchCdpJson(options.port, "/json/list");
    const { browserId } = await fetchBrowserVersion(options.port, 1500);
    if (browserId !== options.browserId || !Array.isArray(raw) ||
        raw.some(t => !t || typeof t.id !== "string" || !t.id)) {
      throw new CdpIdentityMismatchError("Unverified target inventory during transport recovery");
    }
    return raw;
  };
  async function verifyTransport(target) {
    const matches = (await verifiedList()).filter(t => t.id === target.id);
    if (!matches.length) return "absent";
    if (matches.length !== 1 || !isValidCdpPageTarget(matches[0], options.port) ||
        matches[0].webSocketDebuggerUrl !== target.webSocketDebuggerUrl) {
      throw new CdpIdentityMismatchError("Target identity changed during transport recovery");
    }
    return "current";
  }
  async function hasReconnectProof(session) {
    return await session.evaluate(`(() => {
      const expectedGeneration = ${JSON.stringify(generationId)};
      const current = window.__CODEX_DREAM_SKIN_WATCH_GENERATION__;
      return location.protocol === "app:" && window.top === window &&
        (current === expectedGeneration || (current === undefined &&
          !window.__CODEX_DREAM_SKIN_HOST_GUARD__ && !window.__CODEX_DREAM_SKIN_STATE__ &&
          !document.getElementById("dream-skin-wallpaper-layer")));
    })()`, 1800, true) === true;
  }
  async function confirmedGone(target) {
    if (await verifyTransport(target) !== "absent") return false;
    await delay(250);
    return await verifyTransport(target) === "absent";
  }
  function retireClosedTarget(id) {
    detached.delete(id);
    lossTimestamps.delete(id);
    unverifiedLists.delete(id);
    transportLosses.delete(id);
    targetFailures.delete(id);
    console.log(`[dream-skin] ${new Date().toISOString()} verified closed target ${id}`);
  }
  async function staleListing(target) {
    if (await verifyTransport(target) === "current") return false;
    // /json/list is a snapshot. A target may legitimately close after that
    // snapshot or during the probe. Never transfer its ownership on one miss.
    await delay(250, undefined, {signal}).catch(() => {});
    if (active() && !identityAnchor.closed && await verifyTransport(target) === "absent")
      retireClosedTarget(target.id);
    return true;
  }
  async function finishDetached(target) {
    let replacement;
    try {
      if (await verifyTransport(target) === "absent") return await confirmedGone(target);
      // Cleanup only. Never register scripts, change preferences or mount here.
      replacement = await connectTarget(target, options.port);
      if (await verifyTransport(target) !== "current" || !await hasReconnectProof(replacement)) return false;
      return await removeFromSession(replacement, true, generationId) === true &&
        await verifyRemovedSession(replacement) === true;
    } finally { replacement?.close(); }
  }
  const fallbackTimers = new Set();
  const releaseSession = async (session) => {
    await Promise.allSettled([...session.earlyOperations]);
    if (session.closed && session.ws.readyState === WebSocket.CLOSING) {
      // An error can precede the close event. An unconfirmed socket is
      // never eligible for script id retirement or same-page handoff.
      await new Promise(resolve => {
        const done = () => { clearTimeout(timer); session.ws.removeEventListener("close", done); resolve(); };
        const timer = setTimeout(done, 450);
        session.ws.addEventListener("close", done, { once: true });
      });
    }
    if (isClosedTransport(session) && ownedSessions.has(session)) {
      detached.set(session.target.id, session.target);
      if (!lossTimestamps.has(session.target.id)) lossTimestamps.set(session.target.id, performance.now());
      session.close();
      return;
    }
    let released = !session.earlyReceiptMissing;
    for (const identifier of session.earlyScripts) {
      if (!await removeEarlyPayload(session, identifier, true)) released = false;
    }
    if (ownedSessions.has(session)) {
      if (session.closed || !await removeFromSession(session, true, generationId).catch(() => false)) released = false;
    }
    session.close();
    if (!released) {
      incompleteTeardown = true;
      stop("teardown-not-verified");
      console.error("[dream-skin] current generation cleanup could not be verified");
    }
  };
  const fallbackTargets = new Map();
  const fallbackListeners = new Set();
  const targetFailures = new Map();
  const ignoredTargets = new Map();
  const preloadTimers = new Map();
  const navSyncTimers = new Map();
  const navSyncTokens = new Map();
  let stopReason = null;
  let listFailures = 0;
  let lastListErrorLogAt = 0;
  let lastThemeErrorLogAt = 0;
  let lastStrongThemeAuditAt = 0;
  let lastCodexAppearancePollAt = 0;
  let lastPrefFallbackPollAt = 0;
  let themeErrorCount = 0;
  let themeRetryTimer = null;
  let earlyPrefRefreshTimer = null;
  let loadedPayload = null;
  let wakeLoop = null;
  let forceAudit = false;
  let forceAssetReload = false;
  let watchDebounceTimer = null;
  let selfPrefWriteInFlight = 0;
  let prefFlushPromise = Promise.resolve();
  const recentSelfSavedStamps = new Set();
  let fsWatchHealthy = false;
  const watchers = [];

  const CODEX_APPEARANCE_FALLBACK_POLL_MS = 60000;
  const prefPathForWatch = () => resolvePreferencesPath(options.themeDir);

  const recordSelfSavedStamp = (stamp) => {
    if (!stamp) return;
    recentSelfSavedStamps.add(stamp);
    while (recentSelfSavedStamps.size > 12) {
      recentSelfSavedStamps.delete(recentSelfSavedStamps.values().next().value);
    }
  };

  const wakeWatchLoop = () => {
    if (wakeLoop) {
      const fn = wakeLoop;
      wakeLoop = null;
      fn();
    }
  };

  // F-1：浏览器身份 WebSocket 关闭时立即唤醒主循环（含 paused 态），避免等待 10s 睡眠超时。
  identityAnchor.onClose(() => wakeWatchLoop());

  // 瞬时 WebSocket 抖动时先做有界复检（最多 2 次、间隔 250ms），同 browserId 无缝重连，端口关闭或换世立即退出。
  const tryReconnectIdentityAnchor = async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (stopping || !active()) return false;
      if (attempt > 0) await delay(250, undefined, { signal }).catch(() => {});
      if (stopping || !active()) return false;
      try {
        const versionInfo = await fetchBrowserVersion(options.port, 1500);
        if (versionInfo.browserId !== options.browserId) {
          throw new CdpIdentityMismatchError(
            `CDP browser identity changed from ${options.browserId} to ${versionInfo.browserId}`,
          );
        }
        if (!active()) return false;
        const nextAnchor = await new BrowserIdentityAnchor(validatedDebuggerUrl(versionInfo.version, options.port)).open();
        if (stopping || !active()) {
          nextAnchor.close();
          return false;
        }
        identityAnchor = nextAnchor;
        identityAnchor.onClose(() => wakeWatchLoop());
        console.log(`[dream-skin] ${new Date().toISOString()} [watch] reconnected browser identity anchor ${options.browserId}`);
        return true;
      } catch (error) {
        if (error instanceof CdpIdentityMismatchError ||
            /outside the allowed loopback|invalid CDP browser identity/i.test(String(error?.message ?? ""))) {
          console.error(`[dream-skin] ${new Date().toISOString()} ${error.message}`);
          return false;
        }
        if (attempt === 1) return false;
      }
    }
    return false;
  };

  const requestImmediateAudit = ({ assetReload = false } = {}) => {
    forceAudit = true;
    if (assetReload) forceAssetReload = true;
    wakeWatchLoop();
  };

  const clearPreloadTimer = (id) => {
    const t = preloadTimers.get(id);
    if (t) {
      clearTimeout(t);
      preloadTimers.delete(id);
    }
  };

  const clearNavSyncTimer = (id) => {
    const t = navSyncTimers.get(id);
    if (t) {
      clearTimeout(t);
      navSyncTimers.delete(id);
    }
    navSyncTokens.set(id, (navSyncTokens.get(id) ?? 0) + 1);
  };

  const invalidateSessionRuntimeState = (id) => {
    const st = sessionStates.get(id);
    if (!st) return;
    st.templateRevision = null;
    st.styleRevision = null;
    st.selectorsHash = null;
    st.artKeys.clear();
    st.peerMetaStamps.clear();
  };

  const cleanupSessionTracking = (id) => {
    clearPreloadTimer(id);
    clearNavSyncTimer(id);
    navSyncTokens.delete(id);
    earlyScripts.delete(id);
    fallbackTargets.delete(id);
    fallbackListeners.delete(id);
    sessionStates.delete(id);
  };

  const readFileStatStamp = async (filePath) => {
    try {
      const st = await fs.stat(filePath);
      return `${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
    } catch {
      return null;
    }
  };

  // 渲染器→宿主机偏好持久化回执，彻底避免死 Watcher 或磁盘写失败时 UI 虚假提示“已保存”。
  const sendPreferenceAck = (session, ack) => {
    if (!session || session.closed || !ack?.reqId) return;
    const payload = {
      reqId: String(ack.reqId),
      ok: Boolean(ack.ok),
      kind: ack.kind,
      error: ack.error ? String(ack.error) : null,
      wallpaperEnabled: typeof ack.wallpaperEnabled === "boolean"
        ? ack.wallpaperEnabled
        : (loadedPayload?.theme?.wallpaperEnabled !== false),
      themeId: ack.themeId ?? loadedPayload?.theme?.id ?? null,
      wallpaperPreference: ack.wallpaperPreference ?? null,
    };
    const callback = ack.kind === "wallpaper-enabled"
      ? "window.__CODEX_DREAM_SKIN_HOST_GUARD__?.acknowledge"
      : "window.__CODEX_DREAM_SKIN_STATE__?.ackPreferenceSave";
    session.evaluate(
      `${callback}?.(${JSON.stringify(payload)})`,
      3000,
    ).catch(() => {});
  };

  // A sent key is not a cache receipt. The renderer may have discarded
  // both images while OFF, or while a protected page owned the window.
  // Verify on demand only. A previous receipt cannot authorize a new view.
  const imageTransfers = new WeakMap();
  async function reconcileImage(id, session, bundle, forceMeta) {
    const frame = sessionStates.get(id);
    const payload = loadedPayload;
    const revision = payload?.theme?.wallpaperPreference;
    const current = () => active() && !session.closed && sessions.get(id) === session &&
      frame && sessionStates.get(id) === frame && loadedPayload === payload &&
      payload?.theme?.wallpaperEnabled !== false && payload?.theme?.wallpaperPreference === revision;
    if (!current()) return false;
    const key = JSON.stringify(bundle.artKey);
    const themeId = bundle.peerThemeMeta?.id;
    const metaJson = JSON.stringify(bundle.peerThemeMeta ?? null);
    const stamp = key + ":" + metaJson;
    let requests = imageTransfers.get(session);
    if (!requests) { requests = new Map(); imageTransfers.set(session, requests); }
    const pending = requests.get(stamp);
    if (pending && pending.frame === frame && pending.revision === revision && pending.payload === payload) {
      return await pending.promise && current();
    }
    const gate = `
      const s = window.__CODEX_DREAM_SKIN_STATE__, g = window.__CODEX_DREAM_SKIN_HOST_GUARD__;
      if (window.__CODEX_DREAM_SKIN_WATCH_GENERATION__ !== ${JSON.stringify(generationId)} ||
          !s?.wallpaperEnabled || !g?.preferences.current().enabled || !g.isMounted()) return false;
    `;
    const promise = (async () => {
      const proof = await session.evaluate(`(() => { ${gate}
        return { warm: s.hasArtKey(${key}),
          paired: window.__CODEX_DREAM_SKIN_PEER_THEMES__?.get(${JSON.stringify(themeId ?? null)})?.artKey === ${key},
          generation: g.generationForArt?.() };
      })()`, 3000).catch(() => null);
      if (!current() || !proof || !Number.isSafeInteger(proof.generation)) return false;
      const matching = proof.paired && frame.peerMetaStamps.get(themeId) === metaJson;
      if (!(proof.warm && matching && !forceMeta)) {
        const confirmed = await session.evaluate(`(() => { ${gate}
          if (g.generationForArt() !== ${proof.generation}) return false;
          return s.preloadArt(${key}, ${JSON.stringify(bundle.mime)}, ${proof.warm ? "null" : JSON.stringify(bundle.base64)}, ${metaJson}) &&
            s.hasArtKey(${key});
        })()`, 15000).catch(() => false);
        if (confirmed !== true || !current()) return false;
      }
      frame.artKeys.add(bundle.artKey);
      if (themeId) frame.peerMetaStamps.set(themeId, metaJson);
      return true;
    })();
    requests.set(stamp, {promise, frame, payload, revision});
    try { return await promise; }
    finally { if (requests.get(stamp)?.promise === promise) requests.delete(stamp); }
  }

  // OFF->ON 懒加载补图（命中内存/LRU 零重复读盘），供壁纸开关恢复与 __CODEX_DREAM_SKIN_REQUEST_ART__ 共用。
  const hydrateSessionArt = async (id, session, requestedThemeId = null, requestedArtKey = null) => {
    if (stopping || !active() || !session || session.closed || !sessions.has(id) || !loadedPayload) {
      return { ok: false, error: "session-unavailable", themeId: requestedThemeId ?? loadedPayload?.theme?.id ?? null };
    }
    const activeTheme = loadedPayload.theme;
    const targetThemeId = (typeof requestedThemeId === "string" && requestedThemeId)
      ? requestedThemeId
      : activeTheme?.id ?? null;
    let bundle = null;
    if (
      activeTheme &&
      (!targetThemeId || targetThemeId === activeTheme.id) &&
      (!requestedArtKey || requestedArtKey === loadedPayload.artKey)
    ) {
      bundle = {
        artKey: loadedPayload.artKey,
        mime: loadedPayload.artMime,
        base64: loadedPayload.artBase64,
        peerThemeMeta: buildPeerThemeMeta(activeTheme),
      };
    } else if (targetThemeId) {
      bundle = await loadCounterpartThemeBundle(targetThemeId, options.themeDir, prefPathForWatch());
    }
    if (!bundle?.artKey || !bundle.base64) {
      return { ok: false, error: "art-bundle-not-found", themeId: targetThemeId };
    }
    const pref = loadedPayload?.theme?.wallpaperPreference;
    const recipe = loadedPayload;
    for (const backoff of [0, 160, 500]) {
      if (backoff) await delay(backoff, undefined, { signal }).catch(() => {});
      if (!active() || session.closed || sessions.get(id) !== session || loadedPayload !== recipe ||
          loadedPayload?.theme?.wallpaperPreference !== pref || loadedPayload?.theme?.wallpaperEnabled === false) break;
      if (await reconcileImage(id, session, bundle, true)) {
        return { ok: true, error: null, themeId: bundle.peerThemeMeta?.id ?? targetThemeId };
      }
    }
    return { ok: false, error: "renderer-preload-failed", themeId: targetThemeId };
  };

  // 空闲预热对侧日/夜 4K 壁纸与轻量 peerThemeMeta（<1KB）到渲染器有界缓存；默认延后 4000ms 以彻底让出首屏关键路径，壁纸关闭态跳过以节省 RAM/IPC。
  const scheduleCounterpartArtPreload = (id, session, { delayMs = 4000, forceMeta = false, retryCount = 0 } = {}) => {
    clearPreloadTimer(id);
    if (loadedPayload?.theme?.wallpaperEnabled === false) return;
    const timer = setTimeout(() => {
      preloadTimers.delete(id);
      if (stopping || !active() || session.closed || !sessions.has(id) || !loadedPayload) return;
      if (loadedPayload.theme?.wallpaperEnabled === false) return;
      (async () => {
        try {
          const prefPath = prefPathForWatch();
          const autoPrefs = await readAutoAppearancePreferences(prefPath);
          const activeId = loadedPayload?.theme?.id;
          const counterpartId = activeId === autoPrefs.dayTheme
            ? autoPrefs.nightTheme
            : activeId === autoPrefs.nightTheme
              ? autoPrefs.dayTheme
              : null;
          if (!counterpartId || counterpartId === activeId) return;
          const bundle = await loadCounterpartThemeBundle(counterpartId, options.themeDir, prefPath);
          if (!bundle || !bundle.peerThemeMeta || stopping || !active() || session.closed || !sessions.has(id)) return;
          if (loadedPayload?.theme?.wallpaperEnabled === false) return;
          const ok = await reconcileImage(id, session, bundle, forceMeta);
          if (!ok && retryCount < 6 && active() && !session.closed && sessions.get(id) === session && !preloadTimers.has(id)) {
            // H-7：渲染器仍在挂载过渡期时有界重试（最多 6 次 × 500ms），保证重载后 ART_CACHE & PEER_THEMES 稳定收敛至 2。
            scheduleCounterpartArtPreload(id, session, {
              delayMs: 500,
              forceMeta,
              retryCount: retryCount + 1,
            });
          }
        } catch {}
      })();
    }, Math.max(0, Number(delayMs) || 0));
    preloadTimers.set(id, timer);
  };

  // H-7：主帧重载后的有界稳态轮询（每 500ms，上限 20s）：等待 React shell 挂载、缺失皮肤时兜底重注，并校验 wallpaperEnabled 与外观同步。
  const schedulePostReloadSettle = (id, session) => {
    clearNavSyncTimer(id);
    const token = navSyncTokens.get(id) ?? 1;
    const deadline = Date.now() + 20000;
    let firstCodexSeenAt = null;
    const isStale = () => stopping || !active() || session.closed || !sessions.has(id) || navSyncTokens.get(id) !== token;

    const scheduleNext = (delayMs) => {
      if (isStale() || Date.now() >= deadline) return;
      const timer = setTimeout(() => {
        navSyncTimers.delete(id);
        void tick();
      }, delayMs);
      navSyncTimers.set(id, timer);
    };

    const tick = async () => {
      if (isStale()) return;
      const surface = await probeSession(session).catch(() => null);
      if (isStale()) return;
      if (surface?.excludedPetSurface) return;
      if (!surface?.codex) {
        scheduleNext(500);
        return;
      }
      if (firstCodexSeenAt === null) firstCodexSeenAt = Date.now();

      const mountState = await session.evaluate(`(() => {
        const s = window.__CODEX_DREAM_SKIN_STATE__;
        const wpAttr = document.documentElement?.getAttribute("data-dream-wallpaper");
        const mounted = Boolean(s && typeof s.applyUpdate === "function" && document.documentElement?.getAttribute("data-dream-skin") === "active");
        const pending = !mounted && Boolean(window.__CODEX_DREAM_SKIN_BOOTING__ || document.readyState === "loading");
        return {
          status: mounted ? "mounted" : (pending ? "pending" : "missing"),
          mounted,
          pending,
          themeId: s?.themeId ?? null,
          artKey: s?.artKey ?? null,
          hasArt: Boolean(s?.artKey && (s?.hasArtKey?.(s.artKey) || window.__CODEX_DREAM_SKIN_ART_CACHE__?.has?.(s.artKey))),
          wallpaperEnabled: typeof s?.wallpaperEnabled === "boolean" ? s.wallpaperEnabled : (wpAttr !== "off"),
          templateRevision: s?.templateRevision ?? null,
        };
      })()`, 3000).catch(() => null);
      if (isStale()) return;

      if (!mountState?.mounted) {
        // 3 态防重入守卫（mounted / pending / missing）：pending 或 earlyPayload 1.5s 自然挂载窗内绝不并发重注。
        if ((mountState?.pending || Date.now() - firstCodexSeenAt < 1500) && Date.now() < deadline) {
          scheduleNext(500);
          return;
        }
        const app = await session.evaluate(UNIFIED_APPEARANCE_PROBE_EXPR, 3000).catch(() => null);
        if (isStale()) return;
        let deliveryPayload = loadedPayload;
        if (app === "light" || app === "dark") {
          await handleAppearanceChange(app);
          if (isStale()) return;
          if (forceAudit) {
            try {
              const candidateTheme = await loadTheme(options.themeDir);
              if (!loadedPayload || candidateTheme.fingerprint !== loadedPayload.fingerprint) {
                deliveryPayload = await loadPayload(options.themeDir, candidateTheme);
                if (sessions.size <= 1) {
                  loadedPayload = deliveryPayload;
                  forceAudit = false;
                }
              } else if (sessions.size <= 1) {
                forceAudit = false;
              }
            } catch {}
          }
        }
        if (isStale() || !deliveryPayload) return;
        try {
          await deliverLivePayloadToSession(id, session, deliveryPayload, { isPauseResume: true });
          if (!isStale() && deliveryPayload.theme?.wallpaperEnabled !== false) {
            scheduleCounterpartArtPreload(id, session, { delayMs: 4000 });
          }
        } catch {}
        return;
      }

      const st = sessionStates.get(id);
      if (st && loadedPayload && mountState.templateRevision === loadedPayload.templateRevision) {
        st.templateRevision = loadedPayload.templateRevision;
        st.styleRevision = loadedPayload.styleRevision;
        st.selectorsHash = loadedPayload.selectorsHash;
        if (mountState.hasArt && mountState.artKey) st.artKeys.add(mountState.artKey);
      }
      // 立即核对重载后的 wallpaperEnabled 一致性（避免刚切换开关立刻刷新时 earlyScripts 尚未防抖落完导致漂移）。
      if (loadedPayload) {
        await session.evaluate(
          `window.__CODEX_DREAM_SKIN_HOST_GUARD__?.syncPreference?.(${JSON.stringify(loadedPayload.theme.wallpaperPreference)})`,
          3000,
        ).catch(() => {});
        if (!isStale() && loadedPayload?.theme?.wallpaperEnabled !== false &&
            loadedPayload?.artKey && !mountState.hasArt) {
          await hydrateSessionArt(id, session, loadedPayload.theme?.id, loadedPayload.artKey);
        }
      }
      const app = await session.evaluate(UNIFIED_APPEARANCE_PROBE_EXPR, 3000).catch(() => null);
      if (isStale()) return;
      if (app === "light" || app === "dark") {
        void handleAppearanceChange(app);
      }
      if (loadedPayload && loadedPayload.theme?.wallpaperEnabled !== false) {
        scheduleCounterpartArtPreload(id, session, { delayMs: 4000 });
      }
    };

    scheduleNext(500);
  };

  // 偏好保存后防抖刷新 earlyScripts（壁纸开关 250ms、滑杆 600ms），OFF 态下发 slimPayload（ART: null）。
  const scheduleEarlyPrefRefresh = (expectedThemeId, expectedFingerprint, { delayMs = 600 } = {}) => {
    if (earlyPrefRefreshTimer) clearTimeout(earlyPrefRefreshTimer);
    earlyPrefRefreshTimer = setTimeout(() => {
      earlyPrefRefreshTimer = null;
      if (stopping || !active() || !loadedPayload) return;
      if (loadedPayload.theme?.id !== expectedThemeId || loadedPayload.fingerprint !== expectedFingerprint) return;
      if (!rebuildLoadedPayloadBuffers(loadedPayload)) return;
      const targetRevision = loadedPayload.revision;
      const targetPayloadText = ownedPayloadFor(loadedPayload);
      (async () => {
        for (const [sid, sess] of sessions) {
          if (stopping || !active() || sess.closed || loadedPayload?.revision !== targetRevision) break;
          const prevEarly = earlyScripts.get(sid);
          try {
            const nextEarly = await registerEarlyPayload(sess, targetPayloadText);
            if (!nextEarly) continue;
            earlyScripts.set(sid, nextEarly);
            const st = sessionStates.get(sid);
            if (st) st.earlyRevision = targetRevision;
            await removeEarlyPayload(sess, prevEarly);
          } catch {}
        }
      })();
    }, Math.max(50, Number(delayMs) || 600));
  };

  // 合并高频突发偏好/壁纸开关写盘（如 30 次连点），单次原子落盘后批量确认全部 reqId，零回声风暴。
  const pendingPrefBatch = {
    themePrefs: new Map(),
    hasWallpaperEnabled: false,
    wallpaperPreference: null,
    acks: [],
    needArtTargets: new Map(),
  };
  let prefBatchFlushing = false;

  const flushPendingPrefBatch = () => {
    if (prefBatchFlushing || stopping) return;
    prefBatchFlushing = true;
    const runFlush = async () => {
      try {
        while (
          !stopping &&
          (pendingPrefBatch.themePrefs.size > 0 || pendingPrefBatch.hasWallpaperEnabled || pendingPrefBatch.acks.length > 0)
        ) {
          const snapshot = {
            themePrefs: new Map(pendingPrefBatch.themePrefs),
            hasWallpaperEnabled: pendingPrefBatch.hasWallpaperEnabled,
            wallpaperPreference: pendingPrefBatch.wallpaperPreference,
            acks: pendingPrefBatch.acks.splice(0, pendingPrefBatch.acks.length),
            needArtTargets: new Map(pendingPrefBatch.needArtTargets),
          };
          pendingPrefBatch.themePrefs.clear();
          pendingPrefBatch.hasWallpaperEnabled = false;
          pendingPrefBatch.wallpaperPreference = null;
          pendingPrefBatch.needArtTargets.clear();

          const prefPath = prefPathForWatch();
          selfPrefWriteInFlight += 1;
          let writeErr = null;
          try {
            const persisted = await updateThemePreferences(prefPath, (prefObj) => {
              if (snapshot.hasWallpaperEnabled) {
                const disk = wallpaperProtocol.normalize(prefObj.wallpaperPreference, prefObj.wallpaperEnabled);
                const winner = wallpaperProtocol.compare(snapshot.wallpaperPreference, disk) > 0 ? snapshot.wallpaperPreference : disk;
                prefObj.wallpaperPreference = winner;
                prefObj.wallpaperEnabled = winner.enabled;
              }
              if (snapshot.themePrefs.size > 0) {
                prefObj.themes = prefObj.themes && typeof prefObj.themes === "object" ? prefObj.themes : {};
                for (const [tid, entry] of snapshot.themePrefs) {
                  prefObj.themes[tid] = entry;
                }
              }
            }, active);
            if (snapshot.hasWallpaperEnabled) {
              snapshot.wallpaperPreference = persisted.wallpaperPreference;
              snapshot.wallpaperEnabled = persisted.wallpaperEnabled;
            }
            recordSelfSavedStamp(await readFileStatStamp(prefPath));
          } catch (error) {
            writeErr = error;
            console.error(`[dream-skin] ${new Date().toISOString()} persist pref batch error: ${error.message}`);
          } finally {
            selfPrefWriteInFlight = Math.max(0, selfPrefWriteInFlight - 1);
          }

          if (writeErr) {
            for (const ack of snapshot.acks) {
              sendPreferenceAck(ack.session, { ...ack, ok: false, error: writeErr.message || "disk-write-failed" });
            }
            continue;
          }

          // 同步更新宿主机内存态与指纹，避免无谓整包重注入。
          let activePayloadMutated = false;
          let counterpartThemeTouched = false;
          if (loadedPayload?.theme) {
            if (snapshot.hasWallpaperEnabled) {
              loadedPayload.theme.wallpaperPreference = snapshot.wallpaperPreference;
              loadedPayload.theme.wallpaperEnabled = snapshot.wallpaperEnabled;
              activePayloadMutated = true;
              if (!snapshot.wallpaperEnabled) {
                for (const sid of preloadTimers.keys()) clearPreloadTimer(sid);
              }
            }
            for (const [tid, cleanEntry] of snapshot.themePrefs) {
              if (loadedPayload.theme.id === tid) {
                if (cleanEntry.transparency !== undefined) {
                  loadedPayload.theme.userTransparency = cleanEntry.transparency;
                }
                const normalizedPrefView = normalizeThemePrefEntry(cleanEntry, { clampRanges: false });
                if (normalizedPrefView) {
                  loadedPayload.theme.userPreferences = {
                    ...(loadedPayload.theme.userPreferences || {}),
                    ...normalizedPrefView,
                  };
                }
                activePayloadMutated = true;
              } else {
                counterpartThemeTouched = true;
              }
            }
            if (activePayloadMutated && loadedPayload.themeText && loadedPayload.imageSha256) {
              loadedPayload.fingerprint = computeThemeFingerprint(
                loadedPayload.themeText,
                loadedPayload.theme,
                loadedPayload.imageSha256,
                loadedPayload.safeCss ?? "",
              );
              scheduleEarlyPrefRefresh(loadedPayload.theme.id, loadedPayload.fingerprint, {
                delayMs: snapshot.hasWallpaperEnabled ? 250 : 600,
              });
            }
          }

          // 向本次批量合并的所有请求发送真实落盘回执。
          for (const ack of snapshot.acks) {
            sendPreferenceAck(ack.session, {
              ...ack,
              ok: true,
              error: null,
              wallpaperPreference: snapshot.wallpaperPreference,
              wallpaperEnabled: snapshot.hasWallpaperEnabled
                ? snapshot.wallpaperEnabled
                : (loadedPayload?.theme?.wallpaperEnabled !== false),
            });
          }

          // OFF->ON 补图与对侧预热
          if (snapshot.hasWallpaperEnabled && snapshot.wallpaperEnabled === true && loadedPayload) {
            for (const [sid, sess] of snapshot.needArtTargets) {
              if (!sess.closed && sessions.has(sid)) {
                void hydrateSessionArt(sid, sess, loadedPayload.theme?.id, loadedPayload.artKey);
              }
            }
            for (const [sid, sess] of sessions) {
              if (!sess.closed) scheduleCounterpartArtPreload(sid, sess, { delayMs: 800 });
            }
          } else if (counterpartThemeTouched && loadedPayload?.theme?.wallpaperEnabled !== false) {
            for (const [sid, sess] of sessions) {
              if (!sess.closed) scheduleCounterpartArtPreload(sid, sess, { delayMs: 250, forceMeta: true });
            }
          }

          // 多窗口轻同步（不打断发起窗口的实时滑杆与原生动画）。
          if (sessions.size > 1) {
            const originIdsForWp = new Set(
              snapshot.acks.filter((a) => a.kind === "wallpaper-enabled").map((a) => a.targetId),
            );
            if (snapshot.hasWallpaperEnabled) {
              const wpExpr = `window.__CODEX_DREAM_SKIN_HOST_GUARD__?.syncPreference?.(${JSON.stringify(snapshot.wallpaperPreference)})`;
              for (const [otherId, otherSession] of sessions) {
                if (originIdsForWp.has(otherId) || otherSession.closed) continue;
                otherSession.evaluate(wpExpr, 3000).catch(() => {});
              }
            }
            for (const [tid, cleanEntry] of snapshot.themePrefs) {
              const originIdsForTheme = new Set(
                snapshot.acks.filter((a) => a.kind === "theme-pref" && a.themeId === tid).map((a) => a.targetId),
              );
              const syncExpr = `window.__CODEX_DREAM_SKIN_STATE__?.syncPreferences?.(${JSON.stringify(tid)}, ${JSON.stringify(cleanEntry)})`;
              for (const [otherId, otherSession] of sessions) {
                if (originIdsForTheme.has(otherId) || otherSession.closed) continue;
                otherSession.evaluate(syncExpr, 3000).catch(() => {});
              }
            }
          }
        }
      } finally {
        prefBatchFlushing = false;
        if (
          !stopping &&
          (pendingPrefBatch.themePrefs.size > 0 || pendingPrefBatch.hasWallpaperEnabled || pendingPrefBatch.acks.length > 0)
        ) {
          flushPendingPrefBatch();
        }
      }
    };
    const nextOp = prefFlushPromise.then(runFlush, runFlush);
    prefFlushPromise = nextOp.catch(() => {});
  };

  // Refresh the guarded mount recipe for both this document and subsequent documents.
  const deliverLivePayloadToSession = async (id, session, nextPayload, { isPauseResume = false } = {}) => {
    const isWallpaperOff = nextPayload.theme?.wallpaperEnabled === false;
    const previousEarlyScript = earlyScripts.get(id);
    const prevState = sessionStates.get(id);
    const needEarlyRefresh = !previousEarlyScript || isPauseResume ||
      prevState?.earlyRevision !== nextPayload.revision;

    if (needEarlyRefresh) {
      let nextEarlyScript = null;
      try {
        nextEarlyScript = await registerEarlyPayload(
          session,
          ownedPayloadFor(nextPayload),
        );
        if (!nextEarlyScript) throw new Error("CDP did not return an early-script identifier");
        fallbackTargets.set(id, false);
      } catch (error) {
        fallbackTargets.set(id, true);
        console.error(`[dream-skin] early theme refresh unavailable for ${id}: ${error.message}`);
        attachLoadFallback(id, { id }, session);
      }
      if (nextEarlyScript) earlyScripts.set(id, nextEarlyScript);
      else earlyScripts.delete(id);
      await removeEarlyPayload(session, previousEarlyScript);
    }

    // Re-entry needs a complete recipe. The renderer still applies same-template updates in place.
    await applyToSession(session, ownedPayloadFor(nextPayload));
    const nextArtKeys = prevState ? new Set(prevState.artKeys) : new Set();
    if (!isWallpaperOff) nextArtKeys.add(nextPayload.artKey);
    const nextPeerStamps = prevState?.peerMetaStamps ? new Map(prevState.peerMetaStamps) : new Map();
    sessionStates.set(id, {
      templateRevision: nextPayload.templateRevision,
      styleRevision: nextPayload.styleRevision,
      selectorsHash: nextPayload.selectorsHash,
      earlyRevision: nextPayload.revision,
      artKeys: nextArtKeys,
      peerMetaStamps: nextPeerStamps,
    });
  };

  let appearanceThemeSyncQueue = Promise.resolve();
  const syncAppearanceTheme = (targetThemeId, themeDir, shouldProceed = null) => {
    const run = async () => {
      const permit = () => active() && (!shouldProceed || shouldProceed());
      if (!permit()) return false;
      return syncThemeToActive(targetThemeId, themeDir, permit);
    };
    const operation = appearanceThemeSyncQueue.then(run, run);
    appearanceThemeSyncQueue = operation.catch(() => false);
    return operation;
  };

  let appearanceSwitchInProgress = false;
  let appearanceChangeRevision = 0;
  let pendingAppearanceChange = null;
  const mayApplyPolledAppearance = (observedRevision) =>
    !appearanceSwitchInProgress && appearanceChangeRevision === observedRevision;

  const applyAppearanceChange = async (appearanceSource, optionsArg, switchState) => {
    let syncAttempted = false;
    let targetThemeId = null;
    try {
      const prefPath = prefPathForWatch();
      const prefs = await readAutoAppearancePreferences(prefPath);
      const source = optionsArg?.source;
      if (source === "system" && (!prefs.autoAppearance || prefs.autoMode !== "system")) {
        return { targetThemeId, syncAttempted, synced: false };
      }
      if (source === "codex") {
        if (!prefs.autoAppearance) {
          return { targetThemeId, syncAttempted, synced: false };
        }
        // H-4：system 模式由系统外观独占；codex 模式正常跟随；time 模式接受显式 Codex 切换并在下方自动退出定时模式。
        if (prefs.autoMode === "system" || (prefs.autoMode !== "codex" && !(prefs.autoMode === "time" && optionsArg?.explicit))) {
          return { targetThemeId, syncAttempted, synced: false };
        }
      }
      const isExplicitShellEvent = Boolean(optionsArg?.explicit) && (appearanceSource === "light" || appearanceSource === "dark");
      if (!isExplicitShellEvent && !prefs.autoAppearance) {
        return { targetThemeId, syncAttempted, synced: false };
      }
      const targetAppearance = isExplicitShellEvent
        ? appearanceSource
        : resolveTargetAppearance(prefs, appearanceSource);
      targetThemeId = targetAppearance === "dark" ? prefs.nightTheme : prefs.dayTheme;
      if (isExplicitShellEvent && prefs.autoAppearance && prefs.autoMode === "time") {
        const timeAppearance = resolveTargetAppearance(prefs, null);
        if (timeAppearance !== targetAppearance) {
          await updateThemePreferences(prefPath, (prefObj) => { prefObj.autoAppearance = false; }, active).catch(() => {});
        }
      }
      if (switchState.hasAttempted) {
        if (!switchState.lastSyncFailed && targetThemeId === switchState.lastSuccessfulThemeId) {
          return { targetThemeId, syncAttempted, synced: false };
        }
      } else if (loadedPayload?.theme?.id === targetThemeId) {
        return { targetThemeId, syncAttempted, synced: false };
      }

      console.log(`[dream-skin] ${new Date().toISOString()} Appearance switching to ${targetAppearance} theme: ${targetThemeId} (source=${appearanceSource || "auto"}, mode=${prefs.autoMode})`);
      syncAttempted = true;
      const synced = await syncAppearanceTheme(targetThemeId, options.themeDir);
      if (synced) forceAudit = true;
      return { targetThemeId, syncAttempted, synced };
    } catch (err) {
      console.error(`[dream-skin] ${new Date().toISOString()} Appearance switch error: ${err.message}`);
      return { targetThemeId, syncAttempted, synced: false };
    }
  };

  const handleAppearanceChange = async (appearanceSource = null, optionsArg = {}) => {
    if (stopping) return;
    appearanceChangeRevision += 1;
    if (appearanceSwitchInProgress) {
      pendingAppearanceChange = { appearanceSource, optionsArg };
      return;
    }

    appearanceSwitchInProgress = true;
    const switchState = {
      hasAttempted: false,
      lastSuccessfulThemeId: null,
      lastSyncFailed: false,
    };
    let shouldWakeAudit = false;
    try {
      let next = { appearanceSource, optionsArg };
      while (next && !stopping) {
        pendingAppearanceChange = null;
        const result = await applyAppearanceChange(next.appearanceSource, next.optionsArg, switchState);
        if (result.syncAttempted) {
          switchState.hasAttempted = true;
          if (result.synced) {
            switchState.lastSuccessfulThemeId = result.targetThemeId;
            switchState.lastSyncFailed = false;
            shouldWakeAudit = true;
          } else {
            switchState.lastSyncFailed = true;
          }
        }
        next = pendingAppearanceChange;
      }
    } finally {
      appearanceSwitchInProgress = false;
    }
    if (shouldWakeAudit && !stopping) requestImmediateAudit();
  };

  const triggerWatchChange = ({ assetReload = false } = {}) => {
    if (assetReload) forceAssetReload = true;
    themeErrorCount = 0;
    if (themeRetryTimer) {
      clearTimeout(themeRetryTimer);
      themeRetryTimer = null;
    }
    if (watchDebounceTimer) clearTimeout(watchDebounceTimer);
    watchDebounceTimer = setTimeout(() => {
      watchDebounceTimer = null;
      requestImmediateAudit({ assetReload });
    }, 150);
  };

  const registerFsWatcher = (watcher, label) => {
    // 必须监听 error 事件，防止 Windows 目录句柄瞬时抖动抛未捕获异常杀掉 watcher 进程。
    watcher.on("error", (err) => {
      fsWatchHealthy = false;
      console.warn(`[dream-skin] ${label} fs.watch error: ${err?.message ?? err}`);
    });
    watchers.push(watcher);
  };

  let watchersOpened = 0;
  try {
    if (options.themeDir && fsExistsSync(options.themeDir)) {
      const themeWatcher = fsWatch(options.themeDir, { recursive: true }, (_eventType, filename) => {
        if (filename && (filename.startsWith(".dream-tmp-") || filename.endsWith(".tmp"))) return;
        triggerWatchChange();
      });
      registerFsWatcher(themeWatcher, "themeDir");
      watchersOpened += 1;
    }
  } catch (err) {
    console.warn(`[dream-skin] themeDir fs.watch failed: ${err.message}`);
  }

  try {
    const stateDir = options.themeDir ? path.dirname(options.themeDir) : null;
    if (stateDir && fsExistsSync(stateDir)) {
      const pauseBase = path.basename(options.pauseFile || "paused");
      const prefBase = "theme-preferences.json";
      const themeBase = path.basename(options.themeDir);
      const stateWatcher = fsWatch(stateDir, (_eventType, filename) => {
        if (!filename) return;
        const base = path.basename(filename);
        if (base === prefBase) {
          // 抑制自身持久化写盘触发的回声：先等待在途自写落盘并登记戳，消除 fs.watch 与 lastSelfSavedPrefStamp 竞态。
          const prefPath = prefPathForWatch();
          (async () => {
            if (selfPrefWriteInFlight > 0) {
              await prefFlushPromise.catch(() => {});
            }
            const stamp = await readFileStatStamp(prefPath);
            if (stamp && recentSelfSavedStamps.has(stamp)) return;
            invalidatePreferencesCache(prefPath);
            triggerWatchChange();
          })().catch(() => {});
          return;
        }
        if (base === pauseBase) {
          // 暂停/恢复文件变更直接唤醒主循环即可，不设置多余 forceAudit。
          wakeWatchLoop();
          return;
        }
        if (base === themeBase) {
          triggerWatchChange();
        }
      });
      registerFsWatcher(stateWatcher, "stateDir");
      watchersOpened += 1;
    }
    const assetsDir = path.join(root, "assets");
    if (fsExistsSync(assetsDir)) {
      const assetsWatcher = fsWatch(assetsDir, (_eventType, filename) => {
        if (!filename) return;
        const base = path.basename(filename);
        if (base === "dream-skin.css" || base === "renderer-inject.js" ||
            base === "host-mode-guard.js" || base === "wallpaper-preference-renderer.js" || base === "selectors.json") {
          triggerWatchChange({ assetReload: true });
        }
      });
      registerFsWatcher(assetsWatcher, "assetsDir");
      watchersOpened += 1;
    }
  } catch (err) {
    console.warn(`[dream-skin] stateDir fs.watch failed: ${err.message}`);
  }
  fsWatchHealthy = watchersOpened >= 2;

  const stop = (reason = "signal") => {
    if (stopping) return;
    stopping = true;
    stopReason = reason;
    // H-3：显式记录带 ISO 时间戳的停机原因，杜绝 watcher 0 B 静默退出难以排障。
    console.error(`[dream-skin] ${new Date().toISOString()} watcher stopping (reason=${reason})`);
    if (watchDebounceTimer) {
      clearTimeout(watchDebounceTimer);
      watchDebounceTimer = null;
    }
    if (themeRetryTimer) {
      clearTimeout(themeRetryTimer);
      themeRetryTimer = null;
    }
    if (earlyPrefRefreshTimer) {
      clearTimeout(earlyPrefRefreshTimer);
      earlyPrefRefreshTimer = null;
    }
    for (const timer of preloadTimers.values()) clearTimeout(timer);
    preloadTimers.clear();
    for (const timer of navSyncTimers.values()) clearTimeout(timer);
    navSyncTimers.clear();
    navSyncTokens.clear();
    for (const w of watchers) {
      try { w.close(); } catch {}
    }
    wakeWatchLoop();
  };
  const rejectTarget = (target, baseDelayMs, error = null, maxDelayMs = 30000) => {
    const previous = targetFailures.get(target.id) ?? { failures: 0, lastLogAt: 0 };
    const failures = previous.failures + 1;
    const delayMs = Math.min(maxDelayMs, baseDelayMs * (2 ** Math.min(failures - 1, 4)));
    const now = Date.now();
    if (error && (failures === 1 || now - previous.lastLogAt >= 30000)) {
      console.error(`[dream-skin] ${new Date().toISOString()} inject failed for ${target.id}: ${error.message}; retrying in ${delayMs}ms`);
      previous.lastLogAt = now;
    }
    targetFailures.set(target.id, { failures, lastLogAt: previous.lastLogAt, until: now + delayMs });
  };
  const attachLoadFallback = (id, target, session) => {
    if (fallbackListeners.has(id)) return;
    fallbackListeners.add(id);
    let lastReinjectErrorLogAt = 0;
    session.on("Page.loadEventFired", () => {
      if (!fallbackTargets.get(id)) return;
      const timer = setTimeout(() => {
        fallbackTimers.delete(timer);
        if (!active() || session.closed || !sessions.has(id)) return;
        const operation = applyToSession(session, ownedPayloadFor(loadedPayload));
        operation.catch((error) => {
          if (Date.now() - lastReinjectErrorLogAt >= 30000) {
            console.error(`[dream-skin] ${new Date().toISOString()} reinject failed for ${target.id}: ${error.message}`);
            lastReinjectErrorLogAt = Date.now();
          }
        });
      }, 250);
      fallbackTimers.add(timer);
    });
  };
  const onAbort = () => stop(signal.reason);
  const onUncaughtException = (err) => {
    console.error(`[dream-skin] ${new Date().toISOString()} FATAL uncaughtException: ${err?.stack || err}`);
    process.exitCode = 1;
    safePause("uncaught-exception");
    stop("uncaughtException");
  };
  const onUnhandledRejection = (reason) => {
    if (reason instanceof ReferenceError && active()) safePause("async-reference-error");
    console.error(`[dream-skin] ${new Date().toISOString()} WARN unhandledRejection: ${reason?.stack || reason}`);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  process.on("uncaughtException", onUncaughtException);
  process.on("unhandledRejection", onUnhandledRejection);

  console.log(`[dream-skin] ${new Date().toISOString()} watcher started pid=${process.pid} themeDir=${options.themeDir} prefPath=${prefPathForWatch()}`);

  try {
    try {
      const prefPath = prefPathForWatch();
      const autoPrefs = await readAutoAppearancePreferences(prefPath);
      if (autoPrefs.autoAppearance) {
        let initialShell = autoPrefs.autoMode === "system" ? await readWindowsSystemAppearance(0) : null;
        if (autoPrefs.autoMode === "codex") {
          // H-6（极速冷启优化）：仅做一次非阻塞快速快照探测（上限 450ms），绝不在 React 挂载前白等 2.5s 拖慢启动器验证。
          const probeDeadline = Date.now() + 450;
          for (const target of await listAppTargets(options.port).catch(() => [])) {
            if (Date.now() >= probeDeadline || initialShell) break;
            let temporary;
            try {
              temporary = await connectTarget(target, options.port, active);
              const surface = await probeSession(temporary).catch(() => null);
              if (!surface?.codex) continue;
              const value = await temporary.evaluate(UNIFIED_APPEARANCE_PROBE_EXPR, 400);
              if (value === "light" || value === "dark") { initialShell = value; break; }
            } catch {} finally { temporary?.close(); }
          }
        }
        if (autoPrefs.autoMode !== "system" || initialShell) {
          const initialAppearance = resolveTargetAppearance(autoPrefs, initialShell);
          const initialThemeId = initialAppearance === "dark" ? autoPrefs.nightTheme : autoPrefs.dayTheme;
          await syncAppearanceTheme(initialThemeId, options.themeDir);
        }
      } else {
        // R-8：即使 autoAppearance === false，启动时也同步 themes/<activeId>/theme.json -> active-theme/，确保新版色板立即生效。
        try {
          const activeRaw = JSON.parse(await fs.readFile(path.join(options.themeDir, "theme.json"), "utf8"));
          if (typeof activeRaw?.id === "string" && activeRaw.id) {
            await syncAppearanceTheme(activeRaw.id, options.themeDir);
          }
        } catch {}
      }
    } catch {}
    loadedPayload = await loadPayload(options.themeDir);
    lastStrongThemeAuditAt = Date.now();
    while (!stopping && active()) {
      if (identityAnchor.closed) {
        if (!stopping && await tryReconnectIdentityAnchor()) {
          for (const session of sessions.values()) {
            session.evaluate("window.__CODEX_DREAM_SKIN_HOST_GUARD__?.preferences.emit()", 3000).catch(() => {});
          }
        } else {
          if (!stopping) {
            console.error(`[dream-skin] ${new Date().toISOString()} original CDP browser identity closed (${identityAnchor.closeReason || "ws-close"}); watcher is stopping instead of reconnecting`);
            process.exitCode = 3;
          }
          break;
        }
      }
      let targets = [];
      try {
        targets = await listAppTargets(options.port);
        listFailures = 0;
      } catch (error) {
        if (identityAnchor.closed) continue;
        listFailures += 1;
        const retryMs = Math.min(10000, 1000 * (2 ** Math.min(listFailures - 1, 4)));
        if (listFailures === 1 || Date.now() - lastListErrorLogAt >= 30000) {
          console.error(`[dream-skin] ${new Date().toISOString()} ${error.message}; retrying in ${retryMs}ms`);
          lastListErrorLogAt = Date.now();
        }
        await delay(retryMs, undefined, { signal }).catch(() => {});
        continue;
      }

      if (!active()) break;
      // P0 修复（#11）：无论是否暂停均先消费并清零 forceAudit，彻底杜绝 paused 态 0ms 死循环空转（原 91% CPU / 366 MiB 膨胀）。
      const mustAudit = forceAudit;
      forceAudit = false;
      const mustReloadAssets = forceAssetReload;
      forceAssetReload = false;

      let nextPayload = loadedPayload;
      {
        try {
          const now = Date.now();
          let shouldAudit = mustAudit || mustReloadAssets || !loadedPayload;
          if (!shouldAudit && now - lastStrongThemeAuditAt >= STRONG_THEME_AUDIT_MS) {
            // fs.watch 健康时先轻查 sourceStamp，仅在失步或异常时做完整复审。
            shouldAudit = !fsWatchHealthy || (await readThemeSourceStamp(loadedPayload).catch(() => null)) !== loadedPayload.sourceStamp;
            if (!shouldAudit) lastStrongThemeAuditAt = now;
          }
          const pollAppearanceRevision = appearanceChangeRevision;

          if (sessions.size > 0) {
            // Each ACTIVE generation runs startup appearance sync and starts with fresh poll clocks.
            const needPrefCheck = mustAudit ||
              !fsWatchHealthy ||
              (loadedPayload?.theme?.autoAppearance && loadedPayload?.theme?.autoMode !== "codex") ||
              (now - lastPrefFallbackPollAt >= CODEX_APPEARANCE_FALLBACK_POLL_MS);
            if (needPrefCheck) {
              lastPrefFallbackPollAt = now;
              try {
                const prefPath = prefPathForWatch();
                const allPrefs = await readAllPreferences(prefPath);
                const autoPrefs = allPrefs.autoPrefs;
                if (autoPrefs.autoAppearance) {
                  let currentApp = null;
                  if (autoPrefs.autoMode === "system") {
                    currentApp = await readWindowsSystemAppearance();
                  }
                  // 启动外观已由本世代初始化；运行中使用事件驱动更新，并保留 60 秒兜底探测。
                  if (!currentApp && (autoPrefs.autoMode === "system" || autoPrefs.autoMode === "codex") &&
                      (mustAudit || now - lastCodexAppearancePollAt >= CODEX_APPEARANCE_FALLBACK_POLL_MS)) {
                    lastCodexAppearancePollAt = now;
                    for (const session of sessions.values()) {
                      currentApp = await session.evaluate(UNIFIED_APPEARANCE_PROBE_EXPR, 3000).catch(() => null);
                      if (currentApp === "light" || currentApp === "dark") break;
                    }
                  }
                  if (currentApp || autoPrefs.autoMode === "time") {
                    const targetAppearance = resolveTargetAppearance(autoPrefs, currentApp);
                    const targetThemeId = targetAppearance === "dark" ? autoPrefs.nightTheme : autoPrefs.dayTheme;
                    if (loadedPayload?.theme?.id !== targetThemeId) {
                      const synced = await syncAppearanceTheme(
                        targetThemeId,
                        options.themeDir,
                        () => mayApplyPolledAppearance(pollAppearanceRevision),
                      );
                      if (synced) shouldAudit = true;
                    } else if (autoPrefs.autoMode === "system" && currentApp && loadedPayload?.theme?.systemAppearance !== currentApp) {
                      shouldAudit = true;
                    }
                  }
                }
                if (!shouldAudit) {
                  const nextWallpaperEnabled = resolveWallpaperEnabled(allPrefs);
                  const nextWallpaper = wallpaperProtocol.normalize(allPrefs.raw?.wallpaperPreference, nextWallpaperEnabled);
                  if (nextWallpaperEnabled !== (loadedPayload.theme.wallpaperEnabled !== false) ||
                      wallpaperProtocol.compare(nextWallpaper, loadedPayload.theme.wallpaperPreference) !== 0) {
                    shouldAudit = true;
                  } else {
                    const userTransparency = await readThemeTransparency(loadedPayload.theme.id, {
                      preferencesPath: prefPath,
                      prefData: allPrefs.raw,
                    });
                    shouldAudit = userTransparency !== loadedPayload.theme.userTransparency;
                  }
                }
              } catch {}
            }
          }
          // 仅在 fs.watch 降级不健康时每轮轮询 sourceStamp；fsWatchHealthy 时完全由事件驱动 + 5 分钟 STRONG_THEME_AUDIT_MS 兜底。
          if (!shouldAudit && !fsWatchHealthy) {
            try {
              shouldAudit = await readThemeSourceStamp(loadedPayload) !== loadedPayload.sourceStamp;
            } catch {
              shouldAudit = true;
            }
          }
          if (shouldAudit) {
            const candidateTheme = await loadTheme(options.themeDir);
            lastStrongThemeAuditAt = now;
            if (!loadedPayload || mustReloadAssets || candidateTheme.fingerprint !== loadedPayload.fingerprint) {
              nextPayload = await loadPayload(options.themeDir, candidateTheme);
            } else {
              loadedPayload.sourceStamp = candidateTheme.sourceStamp;
            }
          }
          themeErrorCount = 0;
        } catch (error) {
          themeErrorCount += 1;
          if (error instanceof ReferenceError || themeErrorCount >= 5) {
            console.error("[dream-skin] theme reconciliation paused:", error.message);
            safePause(error instanceof ReferenceError ? "theme-reference-error" : "theme-retries-exhausted");
            break;
          }
          const backoffMs = Math.min(10000, 300 * (2 ** Math.min(themeErrorCount - 1, 5)));
          if (themeErrorCount === 1 || Date.now() - lastThemeErrorLogAt >= 30000) {
            console.error(`[dream-skin] ${new Date().toISOString()} theme update rejected: ${error.message}; keeping the active theme (retry in ${backoffMs}ms)`);
            lastThemeErrorLogAt = Date.now();
          }
          if (themeRetryTimer) clearTimeout(themeRetryTimer);
          themeRetryTimer = setTimeout(() => {
            themeRetryTimer = null;
            if (!stopping && active()) requestImmediateAudit();
          }, backoffMs);
        }
      }
      if (!active()) break;
      const payloadChanged = nextPayload !== loadedPayload;
      loadedPayload = nextPayload;
      if (payloadChanged) {
        for (const [id, session] of sessions) {
          if (!active()) break;
          if (session.closed) continue;
          try {
            await deliverLivePayloadToSession(id, session, loadedPayload);
            if (loadedPayload.theme.wallpaperEnabled !== false) {
              scheduleCounterpartArtPreload(id, session, { delayMs: 1200 });
            } else {
              clearPreloadTimer(id);
            }
          } catch (error) {
            if (!active()) break;
            console.error(`[dream-skin] live theme update failed for ${id}: ${error.message}`);
            await releaseSession(session);
            cleanupSessionTracking(id);
            sessions.delete(id);
          }
        }
      }

      const activeIds = new Set(targets.map((target) => target.id));
      for (const id of transportLosses.keys()) {
        if (!activeIds.has(id) && !detached.has(id)) transportLosses.delete(id);
      }
      for (const id of targetFailures.keys()) {
        if (!activeIds.has(id)) targetFailures.delete(id);
      }
      for (const id of ignoredTargets.keys()) {
        if (!activeIds.has(id)) ignoredTargets.delete(id);
      }
      for (const [id, session] of sessions) {
        if (!activeIds.has(id) || session.closed) {
          await releaseSession(session);
          cleanupSessionTracking(id);
          sessions.delete(id);
          targetFailures.delete(id);
          if (detached.has(id)) {
            const now = performance.now();
            const losses = (transportLosses.get(id) || []).filter(at => now - at < 60000);
            losses.push(now);
            transportLosses.set(id, losses);
            console.log(`[dream-skin] ${new Date().toISOString()} disconnected target ${id} attempts=${losses.length}`);
            if (losses.length > 5) { safePause("transport-flapping"); break; }
            if (losses.length > 1) rejectTarget(session.target, 200 * 2 ** (losses.length - 2));
          }
        }
      }
      for (const [id, target] of detached) {
        if (!active() || identityAnchor.closed) break;
        if (!activeIds.has(id)) {
          if (await confirmedGone(target).catch(() => false)) {
            retireClosedTarget(id);
          } else if (active()) {
            const count = (unverifiedLists.get(id) || 0) + 1;
            unverifiedLists.set(id, count);
            if (count >= 4) { safePause("detached-target-unverified"); break; }
          }
        }
      }

      for (const target of targets) {
        if (identityAnchor.closed || !active()) break;
        if (sessions.has(target.id)) continue;
        if (ignoredTargets.get(target.id) === target.url) continue;
        if ((targetFailures.get(target.id)?.until ?? 0) > Date.now()) continue;
        let session;
        let earlyScriptId = null;
        try {
          const prior = detached.get(target.id);
          if (prior && target.webSocketDebuggerUrl !== prior.webSocketDebuggerUrl) {
            throw new CdpIdentityMismatchError("Reattach blocked by target verification");
          }
          if (prior && await staleListing(prior)) continue;
          if (!active() || identityAnchor.closed) break;
          session = await connectTarget(target, options.port, active);
          if (identityAnchor.closed) throw new CdpIdentityMismatchError("Original CDP browser identity closed");
          const isColdStartWindow = sessions.size === 0 && (Date.now() - watcherStartedAt) < 45000;
          const probe = await waitForCodexProbe(session, sessions.size > 0 ? 150 : 1200);
          if (!active() || identityAnchor.closed) throw new Error("Transport closed during probe");
          if (prior && await staleListing(prior)) { session.close(); continue; }
          if (prior && (!await hasReconnectProof(session) ||
              !active() || identityAnchor.closed)) {
            throw new CdpIdentityMismatchError("Reattach denied for a different renderer owner");
          }
          if (!probe?.codex) {
            if (prior) throw new Error("Reattach awaiting verified workspace");
            if (probe?.excludedPetSurface) {
              if (!await cleanupExcludedSurface(session)) {
                throw new Error("Excluded Pet surface cleanup did not verify");
              }
              // 已确认且清理干净的桌宠/紧凑浮窗按 target.id+url 缓存跳过，杜绝 30s 循环重复建连探活。
              ignoredTargets.set(target.id, target.url);
              targetFailures.delete(target.id);
              session.close();
              continue;
            }
            if (isColdStartWindow) {
              // 冷启动期 React 尚未水合时保持有界快速重试（350ms..1200ms），完整覆盖 SQLite 15-25s 迁移窗口，彻底消除 20s 翻脸 30s 锁死。
              rejectTarget(target, 350, null, 1200);
            } else if (sessions.size === 0) {
              // 主窗口尚未挂载任何会话时退避上限封顶 3000ms，杜绝无皮肤长空窗。
              rejectTarget(target, 1000, null, 3000);
            } else {
              rejectTarget(target, 5000);
            }
            session.close();
            continue;
          }
          ignoredTargets.delete(target.id);
          let earlyInjectionFallback = false;
          {
            try {
              // 仅注册一次供后续导航使用的 early script；OFF 态下发 slimPayload（ART: null）。
              earlyScriptId = await registerEarlyPayload(
                session,
                ownedPayloadFor(loadedPayload),
              );
              if (!earlyScriptId) throw new Error("CDP did not return an early-script identifier");
              ownedSessions.add(session);
            } catch (error) {
              await removeEarlyPayload(session, earlyScriptId);
              earlyScriptId = null;
              earlyInjectionFallback = true;
              console.error(`[dream-skin] ${new Date().toISOString()} early injection unavailable for ${target.id}: ${error.message}`);
            }
          }
          fallbackTargets.set(target.id, earlyInjectionFallback);
          if (earlyInjectionFallback) attachLoadFallback(target.id, target, session);
          if (identityAnchor.closed) throw new CdpIdentityMismatchError("Original CDP browser identity closed");

          // H-1：必须在 applyToSession() 之前绑定 Page.frameNavigated 与 Runtime.consoleAPICalled，彻底杜绝首帧外观通知丢失。
          session.on("Page.frameNavigated", (params) => {
            if (!params?.frame?.parentId) {
              invalidateSessionRuntimeState(target.id);
              schedulePostReloadSettle(target.id, session);
            }
          });
          session.on("Runtime.consoleAPICalled", (params) => {
            if (params.type === "info" && params.args?.[0]?.value === "__CODEX_DREAM_SKIN_SYSTEM_APPEARANCE__") {
              const appearance = params.args?.[1]?.value;
              if (appearance === "light" || appearance === "dark") {
                handleAppearanceChange(appearance, { explicit: true, source: "system" });
              }
            } else if (params.type === "info" && params.args?.[0]?.value === "__CODEX_DREAM_SKIN_APPEARANCE__") {
              const appearance = params.args?.[1]?.value;
              if (appearance === "light" || appearance === "dark") {
                handleAppearanceChange(appearance, { explicit: true, source: "codex" });
              }
            } else if (params.type === "info" && params.args?.[0]?.value === "__CODEX_DREAM_SKIN_SWITCH_THEME__") {
              const targetThemeId = params.args?.[1]?.value;
              if (targetThemeId) {
                console.log(`[dream-skin] ${new Date().toISOString()} Manual switch requested: ${targetThemeId}`);
                (async () => {
                  try {
                    appearanceChangeRevision += 1;
                    const prefPath = prefPathForWatch();
                    await updateThemePreferences(prefPath, (prefObj) => {
                      prefObj.autoAppearance = false;
                    }, active).catch(() => {});
                    const synced = await syncAppearanceTheme(targetThemeId, options.themeDir);
                    if (synced) {
                      requestImmediateAudit();
                    }
                  } catch (e) {
                    console.error(`[dream-skin] ${new Date().toISOString()} switch theme error: ${e.message}`);
                  }
                })();
              }
            } else if (params.type === "info" && params.args?.[0]?.value === "__CODEX_DREAM_SKIN_TOGGLE_AUTO__") {
              const enableAuto = Boolean(params.args?.[1]?.value);
              const currentAppearance = params.args?.[2]?.value;
              console.log(`[dream-skin] ${new Date().toISOString()} Auto-appearance toggle requested: ${enableAuto}`);
              (async () => {
                try {
                  appearanceChangeRevision += 1;
                  const prefPath = prefPathForWatch();
                  await updateThemePreferences(prefPath, (prefObj) => {
                    prefObj.autoAppearance = enableAuto;
                  }, active);
                  if (enableAuto) {
                    const prefs = await readAutoAppearancePreferences(prefPath);
                    const sysApp = prefs.autoMode === "system"
                      ? (await readWindowsSystemAppearance(0)) || currentAppearance
                      : currentAppearance;
                    const targetAppearance = resolveTargetAppearance(prefs, sysApp);
                    const targetThemeId = targetAppearance === "dark" ? prefs.nightTheme : prefs.dayTheme;
                    await syncAppearanceTheme(targetThemeId, options.themeDir);
                  }
                  requestImmediateAudit();
                } catch (e) {
                  console.error(`[dream-skin] ${new Date().toISOString()} toggle auto error: ${e.message}`);
                }
              })();
            } else if (params.type === "info" && params.args?.[0]?.value === "__CODEX_DREAM_SKIN_SAVE_THEME_PREF__") {
              const rawJson = params.args?.[1]?.value;
              if (typeof rawJson === "string" && rawJson.length < 4096) {
                (async () => {
                  let reqId = null;
                  let targetThemeId = null;
                  try {
                    const parsed = JSON.parse(rawJson);
                    reqId = typeof parsed?.reqId === "string" && parsed.reqId ? parsed.reqId : null;
                    const prefPath = prefPathForWatch();
                    const autoPrefs = await readAutoAppearancePreferences(prefPath);
                    const allowedThemes = new Set([autoPrefs.dayTheme, autoPrefs.nightTheme, loadedPayload?.theme?.id].filter(Boolean));
                    targetThemeId = typeof parsed?.themeId === "string" && allowedThemes.has(parsed.themeId) ? parsed.themeId : null;
                    if (!targetThemeId) {
                      if (reqId) sendPreferenceAck(session, { reqId, ok: false, kind: "theme-pref", error: "invalid-theme-id", themeId: parsed?.themeId ?? null });
                      return;
                    }
                    const cleanEntry = normalizeThemePrefEntry(parsed, { clampRanges: true });
                    if (!cleanEntry) {
                      if (reqId) sendPreferenceAck(session, { reqId, ok: false, kind: "theme-pref", error: "invalid-pref-entry", themeId: targetThemeId });
                      return;
                    }
                    pendingPrefBatch.themePrefs.set(targetThemeId, cleanEntry);
                    if (reqId) {
                      pendingPrefBatch.acks.push({
                        session,
                        targetId: target.id,
                        reqId,
                        kind: "theme-pref",
                        themeId: targetThemeId,
                        wallpaperEnabled: loadedPayload?.theme?.wallpaperEnabled !== false,
                      });
                    }
                    flushPendingPrefBatch();
                  } catch (e) {
                    console.error(`[dream-skin] ${new Date().toISOString()} save theme pref error: ${e.message}`);
                    if (reqId) sendPreferenceAck(session, { reqId, ok: false, kind: "theme-pref", error: e.message, themeId: targetThemeId });
                  }
                })();
              }
            } else if (params.type === "info" && params.args?.[0]?.value === "__CODEX_DREAM_SKIN_SET_WALLPAPER_ENABLED__") {
              const rawArg = params.args?.[1]?.value;
              (async () => {
                let reqId = null;
                try {
                  let parsed = null;
                  if (typeof rawArg === "string" && rawArg.length < 2048) {
                    parsed = JSON.parse(rawArg);
                  } else if (typeof rawArg === "boolean") {
                    parsed = { wallpaperEnabled: rawArg };
                  }
                  reqId = typeof parsed?.reqId === "string" && parsed.reqId ? parsed.reqId : null;
                  if (typeof parsed?.wallpaperEnabled !== "boolean") {
                    if (reqId) sendPreferenceAck(session, { reqId, ok: false, kind: "wallpaper-enabled", error: "invalid-wallpaper-enabled" });
                    return;
                  }
                  const base = pendingPrefBatch.wallpaperPreference ??
                    wallpaperProtocol.normalize(loadedPayload?.theme?.wallpaperPreference, loadedPayload?.theme?.wallpaperEnabled);
                  const incoming = parsed.wallpaperPreference;
                  if (!reqId || !wallpaperProtocol.valid(incoming) || incoming.id !== reqId || incoming.enabled !== parsed.wallpaperEnabled) {
                    if (reqId) sendPreferenceAck(session, { reqId, ok: false, kind: "wallpaper-enabled", error: "invalid-wallpaper-version" });
                    return;
                  }
                  const enabled = incoming.enabled;
                  pendingPrefBatch.hasWallpaperEnabled = true;
                  if (!pendingPrefBatch.wallpaperPreference || wallpaperProtocol.compare(incoming, base) > 0) {
                    pendingPrefBatch.wallpaperPreference = wallpaperProtocol.normalize(incoming);
                  }
                  if (enabled) {
                    const needsArt = parsed.needsArt === true ||
                      !sessionStates.get(target.id)?.artKeys?.has(loadedPayload?.artKey);
                    if (needsArt) pendingPrefBatch.needArtTargets.set(target.id, session);
                  } else {
                    pendingPrefBatch.needArtTargets.delete(target.id);
                  }
                  if (reqId) {
                    pendingPrefBatch.acks.push({
                      session,
                      targetId: target.id,
                      reqId,
                      kind: "wallpaper-enabled",
                      themeId: loadedPayload?.theme?.id ?? null,
                      wallpaperEnabled: enabled,
                    });
                  }
                  flushPendingPrefBatch();
                } catch (e) {
                  console.error(`[dream-skin] ${new Date().toISOString()} set wallpaper enabled error: ${e.message}`);
                  if (reqId) sendPreferenceAck(session, { reqId, ok: false, kind: "wallpaper-enabled", error: e.message });
                }
              })();
            } else if (params.type === "info" && params.args?.[0]?.value === "__CODEX_DREAM_SKIN_REQUEST_ART__") {
              const rawJson = params.args?.[1]?.value;
              if (typeof rawJson === "string" && rawJson.length < 2048) {
                (async () => {
                  let reqId = null;
                  let reqThemeId = null;
                  try {
                    const parsed = JSON.parse(rawJson);
                    reqId = typeof parsed?.reqId === "string" && parsed.reqId ? parsed.reqId : null;
                    reqThemeId = typeof parsed?.themeId === "string" && parsed.themeId ? parsed.themeId : loadedPayload?.theme?.id ?? null;
                    const reqArtKey = typeof parsed?.artKey === "string" && parsed.artKey ? parsed.artKey : null;
                    const hydrated = await hydrateSessionArt(target.id, session, reqThemeId, reqArtKey);
                    if (reqId) {
                      sendPreferenceAck(session, {
                        reqId,
                        ok: hydrated.ok,
                        kind: "request-art",
                        error: hydrated.error,
                        themeId: hydrated.themeId ?? reqThemeId,
                        wallpaperEnabled: loadedPayload?.theme?.wallpaperEnabled !== false,
                      });
                    }
                    if (hydrated.ok && loadedPayload?.theme?.wallpaperEnabled !== false) {
                      scheduleCounterpartArtPreload(target.id, session, { delayMs: 2500 });
                    }
                  } catch (e) {
                    console.error(`[dream-skin] ${new Date().toISOString()} request art error: ${e.message}`);
                    if (reqId) {
                      sendPreferenceAck(session, {
                        reqId,
                        ok: false,
                        kind: "request-art",
                        error: e.message,
                        themeId: reqThemeId,
                      });
                    }
                  }
                })();
              }
            }
          });

          if (!active()) throw new Error("Watcher generation revoked");
          const isWallpaperOff = loadedPayload.theme?.wallpaperEnabled === false;
          ownedSessions.add(session);
          const result = await applyToSession(session, ownedPayloadFor(loadedPayload));
          const mount = result?.installed === true ? "mounted" :
            result?.identity === "negative" ? "excluded" : "unconfirmed";
          sessionStates.set(target.id, {
            templateRevision: loadedPayload.templateRevision,
            styleRevision: loadedPayload.styleRevision,
            selectorsHash: loadedPayload.selectorsHash,
            earlyRevision: loadedPayload.revision,
            artKeys: isWallpaperOff ? new Set() : new Set([loadedPayload.artKey]),
            peerMetaStamps: new Map(),
          });
          session.ws.addEventListener("close", () => {
            if (sessions.get(target.id) !== session) return;
            cleanupSessionTracking(target.id);
            if (!stopping) wakeWatchLoop();
          }, { once: true });
          sessions.set(target.id, session);
          if (detached.delete(target.id)) {
            const elapsed = Math.round(performance.now() - lossTimestamps.get(target.id));
            lossTimestamps.delete(target.id);
            unverifiedLists.delete(target.id);
            console.log(`[dream-skin] ${new Date().toISOString()} restored target ${target.id} same-generation elapsedMs=${elapsed}`);
          }
          {
            const currentPreference = loadedPayload.theme.wallpaperPreference;
            session.evaluate(`(() => {
              const guard = window.__CODEX_DREAM_SKIN_HOST_GUARD__;
              guard?.syncPreference(${JSON.stringify(currentPreference)});
              guard?.preferences.emit();
            })()`, 3000).catch(() => {});
          }
          if (earlyScriptId) earlyScripts.set(target.id, earlyScriptId);
          targetFailures.delete(target.id);
          console.log(`[dream-skin] ${new Date().toISOString()} delivered target ${target.id} (guard=${mount}, desiredWallpaper=${loadedPayload.theme?.wallpaperEnabled !== false ? "on" : "off"})`);
          if (active() && loadedPayload.theme?.wallpaperEnabled !== false) {
            scheduleCounterpartArtPreload(target.id, session);
          }
          session.evaluate(UNIFIED_APPEARANCE_PROBE_EXPR, 3000)
            .then((app) => {
              if (app === "light" || app === "dark") handleAppearanceChange(app);
            })
            .catch(() => {});
        } catch (error) {
          if (session) await releaseSession(session);
          cleanupSessionTracking(target.id);
          if (active() && detached.has(target.id) && !identityAnchor.closed &&
              (error instanceof CdpIdentityMismatchError || (targetFailures.get(target.id)?.failures ?? 0) >= 4)) {
            safePause("transport-recovery-unverified");
            break;
          }
          if (identityAnchor.closed || error instanceof CdpIdentityMismatchError) break;
          rejectTarget(target, 2500, error);
        }
      }
      if (identityAnchor.closed) continue;
      if (!active()) break;
      if (forceAudit) continue;
      // 优化后台轮询：已挂载会话或暂停态降频至 10 秒；冷启动前 20s 未就绪时 500ms 极速重探，之后 1.5s。
      await new Promise((resolve) => {
        let timer = null;
        const done = () => {
          if (timer) clearTimeout(timer);
          wakeLoop = null;
          resolve();
        };
        wakeLoop = done;
        const idleDelayMs = detached.size
          ? Math.min(10000, Math.max(250, Math.min(...[...detached.keys()].map(id =>
            (targetFailures.get(id)?.until ?? (Date.now() + 1500)) - Date.now()))))
          : (sessions.size > 0)
          ? 10000
          : ((Date.now() - watcherStartedAt) < 45000 ? 500 : 1500);
        timer = setTimeout(done, idleDelayMs);
      });
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    stopping = true;
    process.off("uncaughtException", onUncaughtException);
    process.off("unhandledRejection", onUnhandledRejection);
    if (watchDebounceTimer) clearTimeout(watchDebounceTimer);
    if (themeRetryTimer) clearTimeout(themeRetryTimer);
    if (earlyPrefRefreshTimer) clearTimeout(earlyPrefRefreshTimer);
    for (const timer of preloadTimers.values()) clearTimeout(timer);
    preloadTimers.clear();
    for (const timer of navSyncTimers.values()) clearTimeout(timer);
    navSyncTimers.clear();
    navSyncTokens.clear();
    for (const w of watchers) {
      try { w.close(); } catch {}
    }
    for (const timer of fallbackTimers) clearTimeout(timer);
    fallbackTimers.clear();
    identityAnchor.close();
    for (const session of sessions.values()) await releaseSession(session);
    for (const [id, target] of detached) {
      if (!await finishDetached(target).catch(() => false)) {
        incompleteTeardown = true;
        console.error(`[dream-skin] detached target cleanup unverified ${id}`);
      }
    }
    detached.clear();
    transportLosses.clear();
    unverifiedLists.clear();
    lossTimestamps.clear();
    await Promise.allSettled([prefFlushPromise, prefWriteChain, appearanceThemeSyncQueue]);
    if (incompleteTeardown) process.exitCode = 4;
    earlyScripts.clear();
    fallbackTargets.clear();
    fallbackListeners.clear();
    sessionStates.clear();
    console.log(`[dream-skin] ${new Date().toISOString()} watcher exited (stopping=${stopping}, reason=${stopReason || (identityAnchor.closed ? identityAnchor.closeReason || "identity-closed" : "normal")}, exitCode=${process.exitCode ?? 0})`);
  }
}

if (path.resolve(process.argv[1] || "") === path.resolve(scriptPath)) {
  const options = parseArgs(process.argv.slice(2));
  if (options.mode !== "watch") await reloadSelectorContract();
  if (options.mode === "self-test") {
  const valid = validatedDebuggerUrl({ webSocketDebuggerUrl: `ws://127.0.0.1:${options.port}/devtools/page/test` }, options.port);
  const browserId = browserIdFromVersion({
    webSocketDebuggerUrl: `ws://127.0.0.1:${options.port}/devtools/browser/test-browser`,
  }, options.port);
  const invalid = [
    "ws://example.com/devtools/page/test",
    `ws://127.0.0.1:${options.port + 1}/devtools/page/test`,
    `wss://127.0.0.1:${options.port}/devtools/page/test`,
    `ws://user@127.0.0.1:${options.port}/devtools/page/test`,
    `ws://127.0.0.1:${options.port}/unexpected/test`,
    `ws://127.0.0.1:${options.port}/devtools/page/test?query=1`,
  ];
  for (const value of invalid) {
    let rejected = false;
    try { validatedDebuggerUrl({ webSocketDebuggerUrl: value }, options.port); } catch { rejected = true; }
    if (!rejected) throw new Error(`CDP URL validation accepted an unsafe URL: ${value}`);
  }
  const invalidBrowserUrls = [
    `ws://127.0.0.1:${options.port}/devtools/page/not-a-browser`,
    `ws://127.0.0.1:${options.port}/devtools/browser/bad%20id`,
    `ws://127.0.0.1:${options.port}/devtools/browser/test?query=1`,
  ];
  for (const value of invalidBrowserUrls) {
    let rejected = false;
    try { browserIdFromVersion({ webSocketDebuggerUrl: value }, options.port); } catch { rejected = true; }
    if (!rejected) throw new Error(`Browser identity validation accepted an unsafe URL: ${value}`);
  }
  const validPageTarget = {
    id: "page-test",
    type: "page",
    url: "app://codex/",
    webSocketDebuggerUrl: `ws://127.0.0.1:${options.port}/devtools/page/page-test`,
  };
  const invalidPageTargets = [
    { ...validPageTarget, webSocketDebuggerUrl: `ws://127.0.0.1:${options.port}/devtools/browser/page-test` },
    { ...validPageTarget, id: "other-page" },
    { ...validPageTarget, id: 123 },
    { ...validPageTarget, type: "other" },
    { ...validPageTarget, url: "app://-/detached-window.html?initialRoute=%2Fdetached-window" },
  ];
  if (!valid || browserId !== "test-browser" || !isValidCdpPageTarget(validPageTarget, options.port) ||
      invalidPageTargets.some((item) => isValidCdpPageTarget(item, options.port))) {
    throw new Error("CDP URL and target validation self-test failed");
  }
  const validMessage = parseCdpMessage('{"id":7,"result":{"ok":true}}');
  const invalidMessages = ["{not-json", "null", '"text"', "42", "true"];
  if (validMessage?.id !== 7 || validMessage.result?.ok !== true ||
      invalidMessages.some((value) => parseCdpMessage(value) !== null)) {
    throw new Error("CDP message validation self-test failed");
  }
  if (/dispatchKeyEvent|dispatchMouseEvent/.test(capture.toString())) {
    throw new Error("Screenshot capture must not dispatch renderer input events");
  }
  console.log(JSON.stringify({ pass: true, version: SKIN_VERSION, test: "loopback-cdp-validation" }));
  } else if (options.mode === "check-payload") {
    const loaded = await loadPayload(options.themeDir);
    const unresolved = /__DREAM_SKIN_[A-Z0-9_]+_JSON__/.test(loaded.payload);
    if (unresolved) {
      throw new Error("Payload placeholders were not fully replaced");
    }
    console.log(JSON.stringify({
      pass: true,
      version: SKIN_VERSION,
      payloadBytes: Buffer.byteLength(loaded.payload),
      slimPayloadBytes: Buffer.byteLength(loaded.slimPayload),
      wallpaperEnabled: loaded.theme.wallpaperEnabled !== false,
      themeId: loaded.theme.id,
      artKey: loaded.artKey,
      styleRevision: loaded.styleRevision,
      templateRevision: loaded.templateRevision,
      selectorsHash: loaded.selectorsHash,
      hasCommunityCss: Boolean(loaded.theme.hasCommunityCss),
      appearance: loaded.theme.appearance,
      colorMode: loaded.theme.colorMode,
      explicitColorKeys: loaded.theme.explicitColorKeys,
      hasColors: !!loaded.theme.colors && typeof loaded.theme.colors === "object",
      hasPalette: Object.hasOwn(loaded.theme, "palette"),
      art: loaded.theme.art,
      artMetadata: loaded.theme.artMetadata ?? null,
      safeCssStatus: loaded.safeCssStatus,
    }));
  } else if (options.mode === "begin-operation") await runBeginOperation(options);
  else if (options.mode === "finish-operation") await runFinishOperation(options);
  else if (options.mode === "watch") await runWatch(options);
  else await runOneShot(options);
}
