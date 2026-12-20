// Canonical cross-platform renderer. CSS & selectors are injected by host SSOT.
((cssText, artDataUrl, themeConfig, videoDataUrl, selectorContract) => {
  if (!canWrite()) return { installed: false };
  const STATE_KEY = "__CODEX_DREAM_SKIN_STATE__";
  const DISABLED_KEY = "__CODEX_DREAM_SKIN_DISABLED__";
  const STYLE_REGISTRY_KEY = "__CODEX_DREAM_SKIN_STYLE_SHEETS__";
  const ART_CACHE_KEY = "__CODEX_DREAM_SKIN_ART_CACHE__";
  const PEER_THEMES_KEY = "__CODEX_DREAM_SKIN_PEER_THEMES__";
  const ANALYSIS_CACHE_KEY = "__CODEX_DREAM_SKIN_ANALYSIS_CACHE_NATIVE_1__";
  const PICKER_CATALOGUE_KEY = "__CODEX_DREAM_SKIN_MODEL_CATALOGUE__";
  const TOOLBAR_GLOBAL_KEY = "__CODEX_DREAM_SKIN_TOOLBAR__";
  const STYLE_ID = "codex-dream-skin-style";
  const SHELL_ATTR = "data-dream-shell";
  const PART_ATTR = "data-ds-part";
  const STYLE_REVISION_SUFFIX = "-native-wallpaper-30-candidate";
  const MAX_ART_CACHE_SIZE = 2;
  const MAX_PEER_THEMES_SIZE = 4;
  const IDLE_OFF_EVICT_MS = 60000;
  const SAVE_ACK_TIMEOUT_MS = 2500;

  // 排除桌面悬浮宠物与紧凑浮窗，避免误注入非主工作区窗口。
  const initialRoute = new URLSearchParams(String(location.search || "")).get("initialRoute") || "";
  const pathname = String(location.pathname || "");
  const excludedPetSurface =
    Boolean(document.documentElement?.classList?.contains("compact-window")) ||
    (location.protocol === "app:" && (
      pathname.endsWith("/avatar-overlay-composition-surface.html") ||
      initialRoute === "/avatar-overlay" ||
      initialRoute.startsWith("/avatar-overlay/")
    ));
  if (excludedPetSurface) {
    const previous = window[STATE_KEY];
    if (typeof previous?.cleanup === "function") previous.cleanup({ hotSwap: false });
    window[DISABLED_KEY] = true;
    return;
  }

  const FALLBACK_SELECTORS = {
    schema: "codex-dream-skin-selectors/1",
    selectors: [
      { key: "shell-main", selector: 'main:is(.main-surface, [data-app-shell-main-surface], [class*="_MainContentSurface_"])', tier: "L1", scope: "all", required: true },
      { key: "left-panel", selector: "aside.app-shell-left-panel", tier: "L1", scope: "all", required: true },
      { key: "header-tint", selector: 'header:is(.app-header-tint, [data-app-shell-header-edge-scroll], [data-app-shell-titlebar], [class*="_Header_"])', tier: "L1", scope: "all", required: true },
      { key: "home-icon", selector: '[data-testid="home-icon"]', tier: "L1", scope: "home", required: true },
      { key: "home-route", selector: ':is([role="main"], [data-rail-home-surface="home"])', tier: "L1", scope: "home", required: true },
      { key: "home-route-css", selector: '[role="main"]', tier: "L1", scope: "home", required: true },
      { key: "composer-chrome", selector: ':is(.composer-surface-chrome, [class*="_ComposerLayoutRoot_"], [data-composer-surface-variant][data-composer-radius-variant])', tier: "L2", scope: "home+thread", required: false },
      { key: "composer-toolbar", selector: ':is(.composer-surface-chrome [class*="_footer_"], [class*="_ComposerLayoutRoot_"] [class*="_ComposerLayoutFooter_"], [data-composer-surface-variant][data-composer-radius-variant] :is([data-composer-footer-responsive], [class*="_ComposerLayoutFooter_"], [class*="_footer_"]))', tier: "L2", scope: "home+thread", required: false },
      { key: "game-source", selector: '[data-feature="game-source"]', tier: "L2", scope: "home", required: false },
      { key: "project-selector", selector: ".group\\/project-selector", tier: "L2", scope: "home config", required: false },
      { key: "thread-surface", selector: ".thread-scroll-container", tier: "L2", scope: "thread", required: false },
      { key: "message", selector: ":is([data-message-author-role], [data-local-conversation-user-anchor], [data-local-conversation-final-assistant])", tier: "L2", scope: "thread", required: false },
      { key: "settings-panel", selector: '[data-settings-panel-slug="general-settings"]', tier: "L2", scope: "settings", required: false },
      { key: "settings-any", selector: "[data-settings-panel-slug]", tier: "L2", scope: "settings", required: false },
      { key: "appearance-radio", selector: 'input[name="appearance-theme"]', tier: "L2", scope: "settings", required: false },
      { key: "active-page", selector: '[data-app-shell-active-page="true"]', tier: "L2", scope: "all", required: false },
      { key: "app-menubar", selector: '[role="menubar"]', tier: "L2", scope: "all", required: false },
      { key: "dots-surface", selector: ':is(.messaging-root, iframe[src*="orbit-character"], [data-orbit-profile], [data-dot-message])', tier: "L2", scope: "dots", required: false },
      { key: "space-surface", selector: ':is([data-space-browse], [data-drive-collection])', tier: "L2", scope: "space", required: false },
      { key: "automations-surface", selector: ':is([data-scheduled-tasks-main], [data-automation-card])', tier: "L2", scope: "automations", required: false },
      { key: "overlay-menu", selector: '[role="menu"]:not(#codex-dream-overflow-menu)', tier: "L2", scope: "overlay", required: false },
      { key: "overlay-dialog", selector: '[role="dialog"]:not([class*="anchorHost-"]):not([class*="_anchorHost_"]):not([data-state="closed"]):not([hidden]):not([inert]):not([aria-hidden="true"]):not([data-orbit-profile="true"]):not(#codex-dream-popover)', tier: "L2", scope: "overlay", required: false },
      { key: "overlay-popper", selector: "[data-radix-popper-content-wrapper]", tier: "L2", scope: "overlay", required: false },
    ],
    stableTestids: ["app-shell-header-context-menu-surface", "home-icon", "theme-preview"],
  };

  const ROOT_ATTRS = [
    "data-dream-skin", SHELL_ATTR, "data-dream-wallpaper", "data-dream-page", "data-dream-surface",
    "data-dream-mask-tone", "data-dream-text-glow",
    "data-dream-has-wallpaper-layer", "data-dream-upload-alpha",
    "data-dream-art-wide", "data-dream-art-safe", "data-dream-task-mode",
    "data-dream-art-safe-area", "data-dream-art-task-mode", "data-dream-art-aspect",
    "data-dream-art-ready", "data-dream-route", "data-dream-has-video",
  ];

  // 核心运行态：支持 applyUpdate() 原地增量热更，避免销毁重装打断 Codex 原生动效。
  const VERSION = __DREAM_SKIN_VERSION_JSON__;
  let activeCssText = typeof cssText === "string" ? cssText : "";
  let currentStyleRevision = String(__DREAM_SKIN_STYLE_REVISION_JSON__) + STYLE_REVISION_SUFFIX;
  let currentPayloadRevision = __DREAM_SKIN_PAYLOAD_REVISION_JSON__;
  let THEME = themeConfig && typeof themeConfig === "object" ? themeConfig : {};
  const TEMPLATE_REVISION = typeof THEME.templateRevision === "string" ? THEME.templateRevision : "";
  let ART = THEME.art && typeof THEME.art === "object" ? THEME.art : {};
  let ART_METADATA = THEME.artMetadata && typeof THEME.artMetadata === "object" ? THEME.artMetadata : null;
  let SELECTOR_CONTRACT = selectorContract && Array.isArray(selectorContract.selectors)
    ? selectorContract : FALLBACK_SELECTORS;
  let selectorByKey = new Map(SELECTOR_CONTRACT.selectors.map((entry) => [entry.key, entry]));
  let COMPOSER_BORDER_BRIDGES = Array.isArray(THEME.composerBorderBridges)
    ? THEME.composerBorderBridges.map((property) => ({ property, variable: `--ds-community-composer-${property}` }))
    : [];
  const currentThemeId = () => String(THEME.id || "custom");
  const isLightThemeProfile = () => {
    const id = currentThemeId();
    return id === "day-default" ||
      (THEME.appearance === "light" && id !== "night-default");
  };

  const installToken = {};
  let disposedSelf = false;
  const isAlive = () => !disposedSelf && !window[DISABLED_KEY] && window[STATE_KEY]?.installToken === installToken && canWrite();
  const existingAnalysisCache = window[ANALYSIS_CACHE_KEY];
  const analysisCache = existingAnalysisCache && typeof existingAnalysisCache.get === "function" &&
    typeof existingAnalysisCache.set === "function" ? existingAnalysisCache : new Map();
  window[ANALYSIS_CACHE_KEY] = analysisCache;
  let artAnalysis = typeof THEME.artKey === "string" ? analysisCache.get(THEME.artKey) ?? null : null;
  let analysisTimer = null;
  let rootObserver = null;
  let partObserver = null;
  let safetyTimer = null;
  let bodyReadyHandler = null;
  let unsubscribeThemeVariant = null;
  let visibilitySyncHandler = null;
  let popstateHandler = null;
  let hashchangeHandler = null;
  let mediaQuery = null;
  let mediaHandler = null;
  let navigationApi = null;
  let navigationHandler = null;
  const scheduler = { timeout: null, root: false, scope: false, parts: false };
  let isSyncingRootAttrs = false;
  let styleMode = null;
  let styleNode = null;
  let styleSheet = null;
  let resolvedPalette = {};
  let currentPageType = "unknown";

  const now = () => typeof performance === "object" && typeof performance.now === "function"
    ? performance.now() : Date.now();

  const metrics = {
    ensureCalls: 0,
    rootPasses: 0,
    routePasses: 0,
    layoutReads: 0,
    attributeWrites: 0,
    styleWrites: 0,
    styleRepairs: 0,
    partPasses: 0,
    partWrites: 0,
    navigationEvents: 0,
    safetyPasses: 0,
    observerRecords: 0,
    ignoredThreadRecords: 0,
    ignoredSummaryRecords: 0,
    analysisRuns: 0,
    analysisCacheHits: artAnalysis ? 1 : 0,
    wallpaperSettingPasses: 0,
    staticArtComposite: false,
    applyUpdateHits: 0,
    syncPrefHits: 0,
    localPeerSwitches: 0,
    nativeThemeEvents: 0,
    artCacheHits: 0,
    artCacheDecodes: 0,
    artEvictions: 0,
    wallpaperToggleCount: 0,
    saveAckSuccessCount: 0,
    saveAckErrorCount: 0,
    saveAckTimeoutCount: 0,
    pageTypeChanges: 0,
    toolbarDensityChanges: 0,
    toolbarSlotChanges: 0,
    firstEnsureMs: null,
    analysisMs: null,
  };

  const previous = window[STATE_KEY];
  if (previous) {
    if (typeof previous.cleanup === "function") {
      try { previous.cleanup({ hotSwap: true }); } catch {}
    }
    // 防御性补刀：即便从旧版热切换或 cleanup 中途异常，也强制断链旧实例的观察者、定时器与监听器。
    try { previous.rootObserver?.disconnect(); } catch {}
    try { previous.partObserver?.disconnect(); } catch {}
    if (previous.timer) { try { clearInterval(previous.timer); } catch {} }
    if (previous.scheduler?.timeout) { try { clearTimeout(previous.scheduler.timeout); } catch {} }
    if (previous.mediaHandler && previous.mediaQuery) {
      try { previous.mediaQuery.removeEventListener("change", previous.mediaHandler); } catch {}
    }
    if (previous.navigationHandler && previous.navigation) {
      try { previous.navigation.removeEventListener("navigate", previous.navigationHandler); } catch {}
    }
  }
  window[DISABLED_KEY] = false;
  window.__CODEX_DREAM_SKIN_PAGE_UNLOADING__ = false;

  const existingStyleRegistry = window[STYLE_REGISTRY_KEY];
  const styleRegistry = existingStyleRegistry instanceof Set ? existingStyleRegistry : new Set();
  window[STYLE_REGISTRY_KEY] = styleRegistry;

  // --- 4K 壁纸有界 LRU 缓存（容量 2：正好容纳日/夜双套 4K WebP，零重复解码） ---
  const getArtCache = () => {
    let cache = window[ART_CACHE_KEY];
    if (!(cache instanceof Map)) {
      cache = new Map();
      window[ART_CACHE_KEY] = cache;
    }
    return cache;
  };

  const decodeBase64ToBlob = (base64, mime = "image/webp") => {
    let bytes = null;
    if (typeof Uint8Array.fromBase64 === "function") {
      try { bytes = Uint8Array.fromBase64(base64); } catch { bytes = null; }
    }
    if (!bytes) {
      const binary = atob(base64);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  };

  const storeArtInCache = (key, mime, base64) => {
    if (!key || typeof base64 !== "string" || !base64.length) return null;
    const cache = getArtCache();
    if (cache.has(key)) {
      const hit = cache.get(key);
      cache.delete(key);
      cache.set(key, hit);
      metrics.artCacheHits += 1;
      return hit;
    }
    const blob = decodeBase64ToBlob(base64, mime || "image/webp");
    const url = URL.createObjectURL(blob);
    const entry = { url, blob, mime: mime || "image/webp", byteLength: blob.size };
    cache.set(key, entry);
    metrics.artCacheDecodes += 1;
    while (cache.size > MAX_ART_CACHE_SIZE) {
      const oldestKey = cache.keys().next().value;
      const evicted = cache.get(oldestKey);
      cache.delete(oldestKey);
      if (evicted?.url) {
        try { URL.revokeObjectURL(evicted.url); } catch {}
      }
    }
    return entry;
  };

  const resolveArtEntry = (key, dataUrl) => {
    const cache = getArtCache();
    if (key && cache.has(key)) {
      const hit = cache.get(key);
      cache.delete(key);
      cache.set(key, hit);
      metrics.artCacheHits += 1;
      return hit;
    }
    if (typeof dataUrl === "string" && dataUrl.length > 0) {
      const comma = dataUrl.indexOf(",");
      if (comma > 0) {
        const mime = /^data:([^;,]+)/.exec(dataUrl)?.[1] || "image/webp";
        const base64 = dataUrl.slice(comma + 1);
        return storeArtInCache(key || "__inline__", mime, base64);
      }
    }
    return null;
  };

  const hasArtKey = (key) => typeof key === "string" && key.length > 0 && getArtCache().has(key);

  // 有界对端主题元数据缓存（容量 4）：与 ART_CACHE 配合，实现日/夜本地 0 闪屏即时切换。
  const getPeerThemes = () => {
    let map = window[PEER_THEMES_KEY];
    if (!(map instanceof Map)) {
      map = new Map();
      window[PEER_THEMES_KEY] = map;
    }
    return map;
  };

  const registerPeerTheme = (meta) => {
    if (!meta || typeof meta !== "object" || typeof meta.id !== "string" || !meta.id) return false;
    const appearance = meta.appearance === "light" || meta.appearance === "dark" ? meta.appearance : null;
    if (!appearance) return false;
    const map = getPeerThemes();
    const prev = map.get(meta.id) || {};
    const entry = {
      id: meta.id,
      name: meta.name ?? prev.name ?? meta.id,
      appearance,
      artKey: typeof meta.artKey === "string" && meta.artKey ? meta.artKey : prev.artKey || "",
      artMetadata: meta.artMetadata && typeof meta.artMetadata === "object"
        ? meta.artMetadata : (prev.artMetadata ?? null),
      colorMode: meta.colorMode ?? prev.colorMode ?? "explicit",
      explicitColorKeys: Array.isArray(meta.explicitColorKeys)
        ? [...meta.explicitColorKeys] : (prev.explicitColorKeys ?? undefined),
      colors: meta.colors && typeof meta.colors === "object"
        ? { ...meta.colors } : (prev.colors ? { ...prev.colors } : undefined),
      art: meta.art && typeof meta.art === "object"
        ? { ...meta.art } : (prev.art ? { ...prev.art } : undefined),
      userTransparency: typeof meta.userTransparency === "number" ? meta.userTransparency : prev.userTransparency,
      userPreferences: meta.userPreferences && typeof meta.userPreferences === "object"
        ? { ...meta.userPreferences }
        : (meta.userPreferences === null ? null : prev.userPreferences),
      hasCommunityCss: typeof meta.hasCommunityCss === "boolean" ? meta.hasCommunityCss : Boolean(prev.hasCommunityCss),
      composerBorderBridges: Array.isArray(meta.composerBorderBridges)
        ? [...meta.composerBorderBridges] : (prev.composerBorderBridges ?? []),
    };
    if (map.has(meta.id)) map.delete(meta.id);
    map.set(meta.id, entry);
    while (map.size > MAX_PEER_THEMES_SIZE) map.delete(map.keys().next().value);
    return true;
  };

  let currentArtKey = typeof THEME.artKey === "string" ? THEME.artKey : "";
  // A remount can still hold an older full ON recipe. OFF can reuse a warm
  // pair within the existing idle budget but must never decode that recipe.
  if (wallpaperPreference.current().enabled) delete getArtCache().offUntil;
  const initialArtEntry = resolveArtEntry(currentArtKey, wallpaperPreference.current().enabled ? artDataUrl : null);
  let artBlob = initialArtEntry?.blob ?? null;
  let artUrl = initialArtEntry?.url ?? "";
  registerPeerTheme(THEME);

  // --- 守卫式 DOM/样式写入与色彩预计算工具（R-2：CSS 中零 rgb(from)/color-mix） ---
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  const setStyleProperty = (root, name, value) => {
    if (root.style.getPropertyValue(name) !== value) {
      root.style.setProperty(name, value);
      metrics.styleWrites += 1;
    }
  };

  const removeStyleProperty = (root, name) => {
    if (root.style.getPropertyValue(name) !== "") {
      root.style.removeProperty(name);
      metrics.styleWrites += 1;
    }
  };

  const setAttribute = (root, name, value) => {
    const normalized = String(value);
    if (root.getAttribute(name) !== normalized) {
      root.setAttribute(name, normalized);
      metrics.attributeWrites += 1;
    }
  };

  const removeAttribute = (root, name) => {
    if (root.hasAttribute(name)) {
      root.removeAttribute(name);
      metrics.attributeWrites += 1;
    }
  };

  const parseRgb = (value) => {
    if (!value || value === "transparent") return null;
    const hex = String(value).trim().match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    if (hex) {
      const digits = hex[1];
      const rgbHex = digits.length <= 4
        ? digits.slice(0, 3).split("").map((d) => `${d}${d}`).join("")
        : digits.slice(0, 6);
      const alphaHex = digits.length === 4
        ? `${digits[3]}${digits[3]}`
        : digits.length === 8 ? digits.slice(6, 8) : "ff";
      const num = Number.parseInt(rgbHex, 16);
      return { r: num >> 16, g: (num >> 8) & 255, b: num & 255, alpha: Number.parseInt(alphaHex, 16) / 255 };
    }
    const m = String(value).trim().match(
      /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i,
    );
    if (!m) return null;
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), alpha: m[4] === undefined ? 1 : clamp(Number(m[4]), 0, 1) };
  };

  const rgbToHex = ({ r, g, b }) => `#${[r, g, b]
    .map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0"))
    .join("")}`;

  const rgbaStr = (source, alpha) => {
    const rgb = typeof source === "string" ? parseRgb(source) : source;
    if (!rgb) return "transparent";
    const r = Math.round(clamp(rgb.r, 0, 255));
    const g = Math.round(clamp(rgb.g, 0, 255));
    const b = Math.round(clamp(rgb.b, 0, 255));
    const a = Number(clamp(alpha, 0, 1).toFixed(3));
    return a >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${a})`;
  };

  const mixHex = (colorA, colorB, weightA) => {
    const a = typeof colorA === "string" ? parseRgb(colorA) : colorA;
    const b = typeof colorB === "string" ? parseRgb(colorB) : colorB;
    if (!a) return typeof colorB === "string" ? colorB : "#000000";
    if (!b) return typeof colorA === "string" ? colorA : "#000000";
    const w = clamp(weightA, 0, 1);
    return rgbToHex({
      r: a.r * w + b.r * (1 - w),
      g: a.g * w + b.g * (1 - w),
      b: a.b * w + b.b * (1 - w),
    });
  };

  const relativeLuminance = ({ r, g, b }) => {
    const ch = [r, g, b].map((v) => {
      const n = clamp(v, 0, 255) / 255;
      return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };

  const compositeColor = (value, background, alphaOverride = null) => {
    const fg = parseRgb(value);
    if (!fg) return background;
    const alpha = clamp(alphaOverride ?? fg.alpha ?? 1, 0, 1);
    return {
      r: clamp(fg.r, 0, 255) * alpha + background.r * (1 - alpha),
      g: clamp(fg.g, 0, 255) * alpha + background.g * (1 - alpha),
      b: clamp(fg.b, 0, 255) * alpha + background.b * (1 - alpha),
    };
  };

  const readableAccentInk = (accent, panel, panelAlpha = 0.94) => {
    const luminances = [0, 255].map((bg) => {
      const surface = compositeColor(panel, { r: bg, g: bg, b: bg }, panelAlpha);
      return relativeLuminance(compositeColor(accent, surface));
    });
    const whiteContrast = Math.min(...luminances.map((v) => 1.05 / (v + 0.05)));
    const blackContrast = Math.min(...luminances.map((v) => (v + 0.05) / 0.05));
    return whiteContrast >= blackContrast ? "#ffffff" : "#11131a";
  };

  const rgbToHsl = ({ r, g, b }) => {
    const values = [r, g, b].map((v) => v / 255);
    const max = Math.max(...values);
    const min = Math.min(...values);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === values[0]) h = (values[1] - values[2]) / d + (values[1] < values[2] ? 6 : 0);
    else if (max === values[1]) h = (values[2] - values[0]) / d + 2;
    else h = (values[0] - values[1]) / d + 4;
    return { h: h * 60, s, l };
  };

  const hslToRgb = ({ h, s, l }) => {
    const hue = ((h % 360) + 360) % 360 / 360;
    if (s === 0) {
      const neutral = Math.round(l * 255);
      return { r: neutral, g: neutral, b: neutral };
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const channel = (offset) => {
      let t = hue + offset;
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return { r: channel(1 / 3) * 255, g: channel(0) * 255, b: channel(-1 / 3) * 255 };
  };

  // --- 外观检测与同步 ---
  const detectSystemAppearance = () => {
    const injected = window[STATE_KEY]?.systemAppearance || THEME.systemAppearance;
    if (injected === "dark" || injected === "light") return injected;
    try {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      if (mq && typeof mq.matches === "boolean") return mq.matches ? "dark" : "light";
    } catch {}
    return null;
  };

  const nativeCodexAppearance = () => {
    try {
      const value = window.electronBridge?.getSystemThemeVariant?.();
      return value === "light" || value === "dark" ? value : null;
    } catch { return null; }
  };

  const detectShellAppearance = () => {
    if (THEME.autoMode === "codex") {
      const native = nativeCodexAppearance();
      if (native) return native;
    }
    if (THEME.autoMode === "system" && THEME.autoAppearance === true && wpSettings?.autoAppearance) {
      const sys = detectSystemAppearance();
      if (sys) return sys;
    }
    const root = document.documentElement;
    const nativeTheme = root?.getAttribute("data-theme") || root?.getAttribute("data-appearance") || root?.getAttribute("data-color-mode");
    if (nativeTheme === "dark" || nativeTheme === "light") return nativeTheme;
    if (root?.classList?.contains("electron-dark") || root?.classList?.contains("dark")) return "dark";
    if (root?.classList?.contains("electron-light") || root?.classList?.contains("light")) return "light";
    try { return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"; } catch {}
    return "light";
  };

  // R-1: 严格以当前生效主题明暗作为上报基准，避免冷启/恢复错位被提前吞掉。
  let lastReportedShell = (THEME.appearance === "light" || THEME.appearance === "dark")
    ? THEME.appearance : null;

  const notifyAppearanceChangeIfNeeded = ({ preferredShell = null, forceIfThemeMismatch = false } = {}) => {
    try {
      const current = (preferredShell === "light" || preferredShell === "dark")
        ? preferredShell : detectShellAppearance();
      if (!current) return false;
      if (THEME.autoAppearance === true && THEME.autoMode === "system" && wpSettings?.autoAppearance) {
        lastReportedShell = current;
        return false;
      }
      const themeMismatch = (THEME.appearance === "light" || THEME.appearance === "dark") && THEME.appearance !== current;
      const shouldEmit = lastReportedShell !== current || (forceIfThemeMismatch && themeMismatch);
      if (shouldEmit) {
        lastReportedShell = current;
        if (window[STATE_KEY]) {
          window[STATE_KEY].reportedShell = current;
          if (THEME.autoMode !== "codex") {
            window[STATE_KEY].pendingShellOverride = current;
          }
        }
        console.info("__CODEX_DREAM_SKIN_APPEARANCE__", current);
        return true;
      }
      return false;
    } catch { return false; }
  };

  let lastReportedSystemAppearance = null;
  const notifySystemAppearanceChangeIfNeeded = () => {
    if (THEME.autoAppearance !== true || THEME.autoMode !== "system" || !wpSettings.autoAppearance) return;
    const current = detectSystemAppearance();
    if (!current || lastReportedSystemAppearance === current) return;
    lastReportedSystemAppearance = current;
    if (window[STATE_KEY]) {
      window[STATE_KEY].reportedSystemAppearance = current;
      window[STATE_KEY].pendingShellOverride = current;
    }
    console.info("__CODEX_DREAM_SKIN_SYSTEM_APPEARANCE__", current);
  };

  const makeAdaptivePalette = (sample, shell) => {
    const source = sample || parseRgb(THEME.colors?.accent) || { r: 44, g: 103, b: 197 };
    const sampled = rgbToHsl(source);
    const hue = sampled.s < 0.12 ? 216 : sampled.h;
    const light = shell === "light";
    const color = (l, s = 0.04, h = hue) => rgbToHex(hslToRgb({ h, s, l }));
    const accent = light ? "#2c67c5" : "#5b9dff";
    const accentAlt = light ? "#2253a3" : "#7eb2ff";
    return {
      background: light ? "#f2f6f5" : "#15171b",
      panel: light ? "#fafcfc" : "#1b1d22",
      panelAlt: light ? "#edf2f1" : "#24272e",
      accent,
      accentAlt,
      secondary: color(light ? 0.42 : 0.74, 0.24, hue),
      highlight: light ? "#e6eef9" : "#253145",
      text: light ? "#1f2b38" : "#f3f5f8",
      muted: light ? "#526275" : "#a6b0bd",
      line: light ? "#dbe2e4" : "#2d323b",
    };
  };

  const resolvedShell = () => {
    if (THEME.autoMode === "codex") {
      const native = nativeCodexAppearance();
      if (native) return native;
    }
    const override = window[STATE_KEY]?.pendingShellOverride;
    if (override === "light" || override === "dark") return override;
    if (THEME.autoMode === "system" && THEME.autoAppearance === true && wpSettings.autoAppearance) {
      const sys = detectSystemAppearance();
      if (sys === "light" || sys === "dark") return sys;
    }
    if (!wpSettings.autoAppearance && (THEME.appearance === "light" || THEME.appearance === "dark")) {
      return THEME.appearance;
    }
    return detectShellAppearance();
  };

  const hasCompleteExplicitPalette = (shell) => {
    const colors = THEME.colors && typeof THEME.colors === "object" ? THEME.colors : null;
    if (!colors) return false;
    const matchesShell = THEME.appearance === shell || THEME.appearance === "auto";
    if (!matchesShell) return false;
    return ["background", "panel", "panelAlt", "accent", "accentAlt", "text", "muted", "line"]
      .every((key) => typeof colors[key] === "string" && Boolean(parseRgb(colors[key])));
  };

  const needsArtAnalysis = () => {
    if (!wallpaperEnabled || artAnalysis) return false;
    const shell = resolvedShell();
    const explicitArt = typeof ART.focusX === "number" && typeof ART.focusY === "number" &&
      ART.safeArea && ART.safeArea !== "auto" && ART.taskMode && ART.taskMode !== "auto";
    if (hasCompleteExplicitPalette(shell) && explicitArt) return false;
    return Boolean(artUrl);
  };

  // --- 主题配色注入（R-1 保留 --ds-lime，R-2 预计算全部派生 RGBA/混色令牌，修复 pick("line")） ---
  const applyTheme = (root, shell) => {
    const declaredColors = THEME.colors && typeof THEME.colors === "object" ? THEME.colors : {};
    const legacyPalette = THEME.palette && typeof THEME.palette === "object" ? THEME.palette : {};
    const colors = Object.keys(declaredColors).length ? declaredColors : legacyPalette;
    const hasExplicitKeyList = Array.isArray(THEME.explicitColorKeys);
    const explicit = new Set(hasExplicitKeyList ? THEME.explicitColorKeys : []);
    if (!hasExplicitKeyList && (THEME.colorMode === "explicit" || !Object.hasOwn(THEME, "colorMode"))) {
      for (const key of Object.keys(declaredColors)) explicit.add(key);
    }
    if (typeof legacyPalette.accent === "string") explicit.add("accent");

    const adaptive = makeAdaptivePalette(artAnalysis?.accentRgb, shell);
    const paletteMatchesShell = THEME.appearance === shell || THEME.appearance === "auto";
    const pick = (name) => paletteMatchesShell && explicit.has(name) && parseRgb(colors[name]) ? colors[name] : adaptive[name];

    const isLight = shell === "light";
    const bg = pick("background");
    const panel = pick("panel");
    const panelAlt = pick("panelAlt");
    const accent = isLight ? "#2c67c5" : "#5b9dff";
    const accentAlt = isLight ? "#2253a3" : "#7eb2ff";
    const text = pick("text");
    const muted = pick("muted");
    const line = pick("line");
    const tertiary = isLight ? "#4b5c6e" : "#8e97a4";
    const recessed = isLight ? "#e8eeed" : "#121417";
    const elevated = isLight ? "#ffffff" : "#262930";

    resolvedPalette = { bg, panel, panelAlt, accent, accentAlt, text, muted, line, tertiary, recessed, elevated };

    const vars = {
      "--ds-bg": bg,
      "--ds-panel": panel,
      "--ds-panel-2": panelAlt,
      "--ds-green": accent,
      "--ds-lime": accentAlt,
      "--ds-text": text,
      "--ds-muted": muted,
      "--ds-line": line,
      "--ds-on-accent": readableAccentInk(accent, panel, 0.94),
      // R-2: 所有半透明/混色派生变量一次性在 JS 预计算为具体 rgb()/hex，CSS 零运行时求值（Codex Native+ 中性纸墨与钴蓝体系）
      "--ds-sidebar-bg": rgbaStr(panel, isLight ? 0.90 : 0.88),
      "--ds-control-bg": rgbaStr(panelAlt, isLight ? 0.92 : 0.90),
      "--ds-surface-card": rgbaStr(panel, isLight ? 0.84 : 0.82),
      "--ds-feature-card-bg": rgbaStr(isLight ? "#ffffff" : "#1d2026", isLight ? 0.88 : 0.86),
      "--ds-primary-soft": rgbaStr(panelAlt, 0.88),
      "--ds-callout-bg": rgbaStr(panelAlt, 0.86),
      "--ds-composer-bg": rgbaStr(isLight ? "#ffffff" : "#1f2228", isLight ? 0.98 : 0.96),
      "--ds-composer-rail-bg": rgbaStr(panelAlt, isLight ? 0.95 : 0.92),
      "--ds-dots-composer-bg": rgbaStr(isLight ? "#f4f8f8" : "#252930", isLight ? 0.94 : 0.92),
      "--ds-dots-assistant-bg": rgbaStr(isLight ? "#ffffff" : "#1f2329", isLight ? 0.90 : 0.90),
      "--ds-code-surface-bg": rgbaStr(panelAlt, isLight ? 0.92 : 0.90),
      "--ds-inline-code-bg": rgbaStr(isLight ? panelAlt : elevated, isLight ? 0.80 : 0.84),
      "--ds-border-accent": rgbaStr(accent, isLight ? 0.34 : 0.44),
      "--ds-accent-soft": rgbaStr(accent, isLight ? 0.11 : 0.16),
      "--ds-native-selected": mixHex(accent, isLight ? "#ffffff" : panel, isLight ? 0.11 : 0.16),
      "--ds-thread-text-secondary": mixHex(text, muted, 0.76),
      "--ds-thread-text-tertiary": mixHex(text, tertiary, 0.62),
      "--ds-footer-bg": mixHex(recessed, panel, 0.45),
    };
    for (const [name, value] of Object.entries(vars)) {
      if (typeof value === "string" && value) setStyleProperty(root, name, value);
    }

    // 仅在启用社区 safe-css 时写入 24 个社区公开令牌，零常规冗余开销。
    if (THEME.hasCommunityCss === true) {
      const communityVars = {
        "--ds-user-surface-alpha": "1",
        "--ds-upload-panel-alpha": "1",
        "--ds-upload-bg-alpha": "1",
        "--ds-upload-panel-alt-alpha": "1",
        "--ds-theme-color-background": rgbaStr(bg, 1),
        "--ds-theme-color-panel": rgbaStr(panel, 1),
        "--ds-theme-color-panel-alt": rgbaStr(panelAlt, 1),
        "--ds-theme-color-accent": accent,
        "--ds-theme-color-accent-alt": accentAlt,
        "--ds-theme-color-secondary": pick("secondary"),
        "--ds-theme-color-highlight": pick("highlight"),
        "--ds-theme-color-text": text,
        "--ds-theme-color-muted": muted,
        "--ds-theme-color-line": line,
        "--ds-theme-surface-radius": "12px",
        "--ds-theme-surface-opacity": "1",
        "--ds-theme-surface-blur": "0px",
        "--ds-theme-font-family": "system",
        "--ds-theme-font-scale": "1",
        "--ds-theme-surface-border-alpha": "0.14",
        "--ds-theme-surface-shadow": "soft",
        "--ds-theme-image-zoom": "1",
        "--ds-theme-image-dim": "0",
        "--ds-theme-image-task-intensity": "0.35",
        "--ds-theme-density-scale": "standard",
        "--ds-theme-motion-level": "standard",
      };
      for (const [name, value] of Object.entries(communityVars)) {
        if (typeof value === "string" && value) setStyleProperty(root, name, value);
      }
      setAttribute(root, "data-dream-upload-alpha", "true");
    }
  };

  const applyArtMetadata = (root) => {
    const profile = artAnalysis || ART_METADATA;
    const inferredSafe = profile?.safeArea || "center";
    const safeArea = ART.safeArea && ART.safeArea !== "auto" ? ART.safeArea : inferredSafe;
    const canonicalSafe = ["left", "right", "center", "none"].includes(safeArea) ? safeArea : "center";
    const focusX = typeof ART.focusX === "number" ? ART.focusX
      : profile?.focusX ?? (safeArea === "left" ? 0.72 : safeArea === "right" ? 0.28 : 0.5);
    const focusY = typeof ART.focusY === "number" ? ART.focusY : profile?.focusY ?? 0.5;
    const taskMode = ART.taskMode && ART.taskMode !== "auto" ? ART.taskMode : profile?.taskMode || "ambient";
    const wide = profile?.wide || profile?.aspect === "wide" || profile?.aspect === "ultrawide";
    const aspect = profile?.aspect || "unknown";

    setAttribute(root, "data-dream-art-wide", wide ? "true" : "false");
    setAttribute(root, "data-dream-art-safe", canonicalSafe);
    setAttribute(root, "data-dream-task-mode", taskMode);
    setAttribute(root, "data-dream-art-safe-area", safeArea);
    setAttribute(root, "data-dream-art-task-mode", taskMode);
    setAttribute(root, "data-dream-art-aspect", aspect);
    setAttribute(root, "data-dream-art-ready", artAnalysis ? "true" : "false");
    if (THEME.hasCommunityCss === true) {
      setStyleProperty(root, "--ds-theme-image-focus-x", String(Number(focusX.toFixed(4))));
      setStyleProperty(root, "--ds-theme-image-focus-y", String(Number(focusY.toFixed(4))));
    }
  };

  // --- 自动取色回退（仅当自定义主题未提供显式色板或焦点时触发） ---
  const analyzeArt = () => new Promise((resolve) => {
    const startedAt = now();
    metrics.analysisRuns += 1;
    if (typeof window.Image !== "function" || !document?.createElement || !artUrl) {
      metrics.analysisMs = Number((now() - startedAt).toFixed(3));
      resolve(null);
      return;
    }
    const image = new window.Image();
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (analysisTimer) clearTimeout(analysisTimer);
      analysisTimer = null;
      metrics.analysisMs = Number((now() - startedAt).toFixed(3));
      resolve(value);
    };
    analysisTimer = setTimeout(() => finish(null), 6000);
    image.onerror = () => finish(null);
    const run = (source, naturalWidth, naturalHeight) => {
      try {
        const ratio = naturalWidth / naturalHeight;
        if (!Number.isFinite(ratio) || ratio <= 0) throw new Error("Invalid dimensions");
        const maxDim = 96;
        const width = Math.max(16, Math.round(ratio >= 1 ? maxDim : maxDim * ratio));
        const height = Math.max(16, Math.round(ratio >= 1 ? maxDim / ratio : maxDim));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext?.("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("No canvas 2d");
        ctx.drawImage(source, 0, 0, width, height);
        const data = ctx.getImageData(0, 0, width, height).data;
        const pixelCount = width * height;
        const lightArr = new Float32Array(pixelCount);
        const satArr = new Float32Array(pixelCount);
        const visArr = new Uint8Array(pixelCount);
        const bins = Array.from({ length: 24 }, () => ({ weight: 0, r: 0, g: 0, b: 0 }));
        let lightTotal = 0;
        let count = 0;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const off = (y * width + x) * 4;
            if (data[off + 3] < 32) continue;
            const r = data[off], g = data[off + 1], b = data[off + 2];
            const light = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
            const hsl = rgbToHsl({ r, g, b });
            const idx = y * width + x;
            lightArr[idx] = light;
            satArr[idx] = hsl.s;
            visArr[idx] = 1;
            lightTotal += light;
            count += 1;
            if (hsl.s >= 0.16 && hsl.l >= 0.16 && hsl.l <= 0.86) {
              const bin = bins[Math.min(23, Math.floor(hsl.h / 15))];
              const bgWeight = y < height * 0.30 ? 3.0 : 0.35;
              const weight = hsl.s * (1 - Math.abs(hsl.l - 0.52) * 0.85) * bgWeight;
              bin.weight += weight;
              bin.r += r * weight;
              bin.g += g * weight;
              bin.b += b * weight;
            }
          }
        }
        if (!count) throw new Error("Empty image");
        const brightness = lightTotal / count;
        const info = (start, end) => {
          let total = 0, sq = 0, edges = 0, ec = 0, px = 0;
          for (let y = 0; y < height; y += 1) {
            const rb = y * width, ab = y > 0 ? (y - 1) * width : -1;
            for (let x = start; x < end; x += 1) {
              const idx = rb + x;
              if (!visArr[idx]) continue;
              const l = lightArr[idx];
              total += l; sq += l * l; px += 1;
              if (x > start && visArr[idx - 1]) { edges += Math.abs(l - lightArr[idx - 1]); ec += 1; }
              if (ab >= 0 && visArr[ab + x]) { edges += Math.abs(l - lightArr[ab + x]); ec += 1; }
            }
          }
          const mean = px ? total / px : 0;
          const variance = px ? Math.max(0, sq / px - mean * mean) : 1;
          return Math.sqrt(variance) * 0.58 + (ec ? edges / ec : 1) * 0.42;
        };
        const zw = Math.max(1, Math.floor(width * 0.38));
        const li = info(0, zw), ri = info(width - zw, width);
        const safeArea = li < ri * 0.86 ? "left" : ri < li * 0.86 ? "right" : "center";
        let st = 0, sx = 0, sy = 0;
        for (let y = 0; y < height; y += 1) {
          const rb = y * width;
          for (let x = 0; x < width; x += 1) {
            const idx = rb + x;
            if (!visArr[idx]) continue;
            const l = lightArr[idx];
            const edge = (x > 0 && visArr[idx - 1] ? Math.abs(l - lightArr[idx - 1]) : 0) +
              (y > 0 && visArr[idx - width] ? Math.abs(l - lightArr[idx - width]) : 0);
            const w = 0.01 + Math.abs(l - brightness) * 0.48 + satArr[idx] * 0.34 + edge * 0.28;
            st += w; sx += (x + 0.5) / width * w; sy += (y + 0.5) / height * w;
          }
        }
        let focusX = st ? sx / st : 0.5;
        let focusY = st ? sy / st : 0.5;
        if (safeArea === "left") focusX = Math.max(0.64, focusX);
        if (safeArea === "right") focusX = Math.min(0.36, focusX);
        focusX = clamp(focusX, 0.12, 0.88);
        focusY = clamp(focusY, 0.18, 0.82);
        const accentBin = bins.reduce((best, cand) => cand.weight > best.weight ? cand : best, bins[0]);
        const accentRgb = accentBin.weight > 0
          ? { r: accentBin.r / accentBin.weight, g: accentBin.g / accentBin.weight, b: accentBin.b / accentBin.weight }
          : null;
        const aspect = ratio >= 2.25 ? "ultrawide" : ratio >= 1.45 ? "wide"
          : ratio >= 1.08 ? "landscape" : ratio >= 0.9 ? "square" : "portrait";
        finish({
          width: naturalWidth, height: naturalHeight, ratio, wide: ratio >= 1.75, aspect,
          brightness, shell: brightness >= 0.58 ? "light" : "dark",
          safeArea, focusX, focusY, taskMode: ratio >= 2.25 ? "banner" : "ambient", accentRgb,
        });
      } catch {
        finish(null);
      }
    };
    const fallbackToImage = () => {
      image.onload = () => run(image, image.naturalWidth, image.naturalHeight);
      image.src = artUrl;
    };
    const mw = Number(ART_METADATA?.width), mh = Number(ART_METADATA?.height);
    if (typeof createImageBitmap === "function" && artBlob && mw > 0 && mh > 0) {
      const mr = mw / mh;
      createImageBitmap(artBlob, {
        resizeWidth: Math.max(16, Math.round(mr >= 1 ? 96 : 96 * mr)),
        resizeHeight: Math.max(16, Math.round(mr >= 1 ? 96 / mr : 96)),
        resizeQuality: "medium",
      }).then((bmp) => { run(bmp, mw, mh); bmp.close?.(); }, fallbackToImage);
    } else fallbackToImage();
  });

  // Two native viewers, one wallpaper recipe. Extend only the rule in
  // DreamSkin's own sheet when it is created/replaced, never a host rule.
  // The adjacent stage is distinct from ordinary dialogs with an image.
  const mapCompactPreview = sheet => {
    const stage = '[data-right-window-controls] [data-testid="image-preview-dismiss-area"]';
    const viewer = '.codex-dialog[role="dialog"]';
    const pair = '.codex-dialog-overlay + ' + viewer;
    if (!sheet || !window.CSS?.supports?.('selector(.codex-dialog-overlay:has(+ ' + viewer + ' ' + stage + '))')) return;
    const scope = 'html[data-dream-skin="active"][data-dream-wallpaper="on"][data-dream-surface="workspace"][data-dream-has-wallpaper-layer="true"] ';
    const base = scope + '.codex-dialog-overlay[class*="imageOverlay-"]';
    const rules = sheet.cssRules;
    for (let i = rules.length - 1; i >= 0; i--) {
      const rule = rules[i];
      if (rule.selectorText !== base || !rule.style.getPropertyValue("--ds-preview-tone")) continue;
      const mask = scope + '.codex-dialog-overlay:has(+ ' + viewer + ' ' + stage + ')';
      rule.selectorText = base + ', ' + mask;
      // Some viewers give the foreground shell a second opaque backdrop.
      // Keep its animations and controls. The sibling mask hides the text.
      if (rule.selectorText !== base) sheet.insertRule(scope + pair + ':has(' + stage +
        ') { background-color: transparent !important; background-image: none !important; }', i + 1);
      break;
    }
  };

  // --- 样式表安装与原地更新（adoptedStyleSheets 唯一真源） ---
  const installStyle = () => {
    try {
      if (!("adoptedStyleSheets" in document) || typeof CSSStyleSheet !== "function") {
        throw new Error("Constructable stylesheets unavailable");
      }
      const sheet = new CSSStyleSheet();
      if (typeof sheet.replaceSync !== "function") throw new Error("replaceSync unavailable");
      sheet.replaceSync(activeCssText);
      mapCompactPreview(sheet);
      const pendingSheet = window.__CODEX_DREAM_SKIN_HOTSWAP_PENDING__?.oldSheet;
      const retained = [...document.adoptedStyleSheets]
        .filter((candidate) => !styleRegistry.has(candidate) && candidate !== pendingSheet);
      document.adoptedStyleSheets = [...retained, sheet];
      styleRegistry.clear();
      styleRegistry.add(sheet);
      document.getElementById(STYLE_ID)?.remove();
      styleSheet = sheet;
      styleMode = "adopted";
      return;
    } catch {
      styleSheet = null;
    }
    styleNode = document.getElementById(STYLE_ID) || document.createElement("style");
    styleNode.id = STYLE_ID;
    styleNode.textContent = activeCssText;
    if (!styleNode.parentElement) (document.head || document.documentElement).appendChild(styleNode);
    mapCompactPreview(styleNode.sheet);
    styleMode = "style";
  };

  const replaceStyleInPlace = (nextCss) => {
    activeCssText = nextCss;
    if (styleMode === "adopted" && styleSheet) {
      styleSheet.replaceSync(activeCssText);
      mapCompactPreview(styleSheet);
    } else if (styleNode) {
      styleNode.textContent = activeCssText;
      mapCompactPreview(styleNode.sheet);
    } else {
      installStyle();
    }
  };

  const ensureStyle = () => {
    if (styleMode === "adopted" && styleSheet) {
      const current = [...document.adoptedStyleSheets];
      if (!current.includes(styleSheet)) {
        document.adoptedStyleSheets = [...current, styleSheet];
        metrics.styleRepairs += 1;
      }
      return;
    }
    if (styleNode && document.getElementById(STYLE_ID) !== styleNode) {
      document.getElementById(STYLE_ID)?.remove();
      (document.head || document.documentElement).appendChild(styleNode);
      mapCompactPreview(styleNode.sheet);
      metrics.styleRepairs += 1;
    }
  };

  installStyle();

  const syncNativeShellAttributes = (root, shell) => {
    if (!root || (shell !== "light" && shell !== "dark")) return;
    isSyncingRootAttrs = true;
    try {
      if (root.getAttribute("data-theme") !== shell) root.setAttribute("data-theme", shell);
      if (root.getAttribute("data-appearance") !== shell) root.setAttribute("data-appearance", shell);
      const unwanted = shell === "dark" ? ["electron-light", "light"] : ["electron-dark", "dark"];
      for (const token of unwanted) {
        if (root.classList?.contains(token)) root.classList.remove(token);
      }
      const wanted = "electron-" + shell;
      if (root.classList && !root.classList.contains(wanted)) root.classList.add(wanted);
    } finally {
      queueMicrotask(() => { isSyncingRootAttrs = false; });
    }
  };

  // --- 选择器查询与精简节点标记（常规态仅标记 7 个核心单例部位） ---
  let queryCache = null;
  const queryAll = (selector) => {
    if (!selector) return [];
    if (queryCache?.has(selector)) return queryCache.get(selector);
    try {
      const nodes = [...document.querySelectorAll(selector)]
        .filter((node) => !node.closest?.('[data-app-shell-active-page="false"]'));
      queryCache?.set(selector, nodes);
      return nodes;
    } catch { return []; }
  };
  const selectorHit = (key) => queryAll(selectorByKey.get(key)?.selector).length > 0;
  const stableTestidHit = (testid) => {
    const sel = SELECTOR_CONTRACT.stableTestids?.includes(testid) ? `[data-testid="${testid}"]` : null;
    return sel ? queryAll(sel).length > 0 : false;
  };
  const selectorNodes = (key) => queryAll(selectorByKey.get(key)?.selector);

  const partNodes = new Set();
  const composerBorderRestores = new Map();

  const genericNodes = (selector) => queryAll(selector).filter((n) => n && typeof n.setAttribute === "function");
  const genericInputNodes = () => genericNodes('textarea, [contenteditable="true"], [role="textbox"]')
    .filter((n) => !n.closest?.('[role="dialog"], [aria-modal="true"]'));

  const resolvedMainNode = () => {
    const exact = selectorNodes("shell-main")[0];
    if (exact) return exact;
    for (const input of genericInputNodes()) {
      const main = input.closest?.('main, [role="main"]');
      if (main && typeof main.setAttribute === "function") return main;
    }
    return genericNodes('main, [role="main"]').find((n) => !n.closest?.('[role="dialog"], [aria-modal="true"]')) ?? null;
  };

  const fallbackMainNodes = () => selectorNodes("shell-main").length ? [] : [resolvedMainNode()].filter(Boolean);

  const fallbackSidebarNodes = () => {
    if (selectorNodes("left-panel").length) return [];
    const main = resolvedMainNode();
    const mp = main?.parentElement;
    if (!main || !mp) return [];
    const cand = genericNodes("aside, nav[aria-label]")
      .filter((n) => !main.contains?.(n) && !n.closest?.('[role="dialog"], [aria-modal="true"]'))
      .find((n) => n.parentElement === mp || n.parentElement?.parentElement === mp || n.parentElement === mp.parentElement);
    return cand ? [cand] : [];
  };

  const fallbackComposerNodes = () => selectorNodes("composer-chrome").length ? [] : (() => {
    const main = resolvedMainNode();
    for (const input of genericInputNodes()) {
      if (main && !main.contains?.(input)) continue;
      const layoutRoot = input.closest?.('[class*="_ComposerLayoutRoot_"]');
      if (layoutRoot && (!main || main.contains?.(layoutRoot))) return [layoutRoot];
      const semantic = input.closest?.('.composer-surface-chrome, [data-composer-surface-variant][data-composer-radius-variant], [class*="_ComposerLayoutRoot_"]');
      if (semantic && (!main || main.contains?.(semantic))) return [semantic];
    }
    return [];
  })();

  const fallbackComposerToolbarNodes = (composerNodes) => {
    if (selectorNodes("composer-toolbar").length || !composerNodes.length) return [];
    return genericNodes('[data-composer-footer-responsive], [class*="_ComposerLayoutFooter_"], [class*="_footer_"]')
      .filter((n) => composerNodes.some((c) => c !== n && c.contains?.(n)));
  };

  const addPart = (desired, part, nodes) => {
    for (const node of nodes) {
      if (node && typeof node.setAttribute === "function" && !desired.has(node)) {
        desired.set(node, part);
      }
    }
  };

  const restoreComposerBorders = (node) => {
    const saved = composerBorderRestores.get(node);
    if (!saved) return;
    for (const [property, { value, priority }] of saved) {
      if (value) node.style.setProperty(property, value, priority);
      else node.style.removeProperty(property);
      metrics.styleWrites += 1;
    }
    composerBorderRestores.delete(node);
  };

  const refreshComposerBorders = (composerNodes) => {
    if (!COMPOSER_BORDER_BRIDGES.length && !composerBorderRestores.size) return;
    const desired = new Set(COMPOSER_BORDER_BRIDGES.length ? composerNodes : []);
    for (const node of composerBorderRestores.keys()) {
      if (!desired.has(node)) restoreComposerBorders(node);
    }
    for (const node of desired) {
      if (!node?.style || composerBorderRestores.has(node)) continue;
      const saved = new Map();
      for (const { property, variable } of COMPOSER_BORDER_BRIDGES) {
        saved.set(property, {
          value: node.style.getPropertyValue(property),
          priority: node.style.getPropertyPriority(property),
        });
        node.style.setProperty(property, `var(${variable})`, "important");
        metrics.styleWrites += 1;
      }
      composerBorderRestores.set(node, saved);
    }
  };

  const resolvedMessageNodes = () => {
    const raw = selectorNodes("message").map((node) => {
      if (!node?.hasAttribute?.("data-local-conversation-user-anchor")) return node;
      return node.querySelector?.('[class*="max-w-"][class*="rounded-2xl"][class*="text-start"]') ?? node;
    });
    const bubbles = Array.from(document.querySelectorAll('.bg-user-message, [class*="bg-user-message"]'));
    return Array.from(new Set([...raw, ...bubbles]));
  };

  // --- 全页面表面分类（Codex Native+：覆盖工作区 / Dots / 功能页，仅 settings 与 unknown 原生隔离） ---
  const getSurfaceCategory = (pageType) => {
    if (pageType === "settings" || pageType === "unknown") return "protected";
    if (pageType === "dots") return "dots";
    if (pageType === "home" || pageType === "chat") return "workspace";
    return "feature";
  };
  const isWallpaperSurfacePage = (pageType) => getSurfaceCategory(pageType) !== "protected";

  const stripRouteSuffix = (value) => String(value || "").split(/[?#]/, 1)[0];

  const readCurrentRoutePath = () => {
    try {
      const hash = String(location.hash || "");
      if (hash.startsWith("#/")) return stripRouteSuffix(hash.slice(1));
      const pathStr = stripRouteSuffix(location.pathname || "");
      if (pathStr && pathStr !== "/index.html" && pathStr !== "/") return pathStr;
      const usrPath = window.history?.state?.usr?.path || window.history?.state?.path || "";
      if (typeof usrPath === "string" && usrPath.startsWith("/")) return stripRouteSuffix(usrPath);
      if (pathStr === "/") return "/";
    } catch {}
    return "";
  };

  const routePageTypes = new Map([
    ["settings", "settings"], ["dots", "dots"], ["sites", "sites"], ["space", "space"],
    ["scheduled", "automations"], ["explore", "explore"], ["plugins", "plugins"],
    ["usage", "usage"], ["activity", "activity"], ["code-review", "code-review"],
    ["projects", "projects"],
  ]);

  const detectPageType = () => {
    // 已知路由以当前导航为准，避免过渡期留在 DOM 中的旧页关掉壁纸。
    const routePath = readCurrentRoutePath();
    const routeType = routePageTypes.get(routePath.split("/", 2)[1]);
    if (routeType) return routeType;
    const activePages = queryAll('[data-app-shell-active-page="true"]');
    const activePage = activePages.find(p => p.hasChildNodes() && !p.closest('[data-app-shell-active-page="false"],[hidden],[inert],[aria-hidden="true"]')) ?? activePages[0] ?? null;
    const activeHas = (selector) => activePage
      ? activePage.matches(selector) || Boolean(activePage.querySelector(selector))
      : queryAll(selector).length > 0;
    const surfaceAttr = activePage?.getAttribute("data-rail-home-surface") || "";

    // 无可识别路由时只使用活动页标记；无活动页时保留替换设置外壳的识别。
    if (activeHas('[data-settings-panel-slug], input[name="appearance-theme"], [data-testid="theme-preview"]')) {
      return "settings";
    }
    if (activeHas(':is(.messaging-root, iframe[src*="orbit-character"], [data-dot-message])')) return "dots";
    // Nested discover links are not a page identity. Honor the committed thread.
    if (surfaceAttr === "local-thread") return "chat";
    if (surfaceAttr === "home" && activeHas('[data-composer-navigation-target="workspace-project"]')) return "home";
    // Modern active pages do not publish rail-home-surface. Prefer the
    // verified owner over task, drive or discovery cards inside a message.
    const local = canWrite.localKind?.();
    if (local) return local;
    if (activeHas(':is([data-space-browse], [data-drive-collection])')) return "space";
    if (activeHas(':is([data-scheduled-tasks-main], [data-automation-card])')) return "automations";
    if (activeHas('[data-discover="true"]')) return "plugins";

    // 4. 首页与会话页
    if (surfaceAttr === "home" || activeHas('[data-testid="home-icon"], [data-rail-home-surface="home"]')) {
      return "home";
    }
    if (
      surfaceAttr === "local-thread" ||
      surfaceAttr === "thread" ||
      activeHas(".thread-scroll-container")
    ) {
      return "chat";
    }

    // 通用布局不是已知页面的凭据，未知页保留原生表面。
    return "unknown";
  };

  const refreshParts = (pageType = detectPageType()) => {
    metrics.partPasses += 1;
    const desired = new Map();
    const hasCommunity = THEME.hasCommunityCss === true;
    const surfaceCategory = getSurfaceCategory(pageType);
    const allowSurfaceSkin = surfaceCategory !== "protected";
    const allowWorkspaceComposer = surfaceCategory === "workspace";
    addPart(desired, "sidebar", [...selectorNodes("left-panel"), ...fallbackSidebarNodes()]);
    addPart(desired, "header", selectorNodes("header-tint"));
    addPart(desired, "home", selectorNodes("home-route"));
    addPart(desired, "main", [...selectorNodes("shell-main"), ...fallbackMainNodes()]);
    const composerNodes = allowWorkspaceComposer ? [...selectorNodes("composer-chrome"), ...fallbackComposerNodes()] : [];
    if (allowWorkspaceComposer) {
      addPart(desired, "composer", composerNodes);
      const composerFooters = queryAll("[data-thread-composer-backdrop]")
        .map((node) => node.closest?.('[class*="footer-"], [class*="_footer_"]'))
        .filter(Boolean);
      addPart(desired, "composer-footer", composerFooters);
      const homeHero = selectorNodes("game-source")[0] ?? selectorNodes("home-icon")[0]?.parentElement;
      addPart(desired, "home-hero", homeHero ? [homeHero] : []);
    }
    // 严格排除隐藏 anchorHost、Dots 资料卡与 DreamSkin 自有弹窗，杜绝弹窗底色串染。
    const visibleDialogs = selectorNodes("overlay-dialog").filter((node) => {
      if (!node || node.id === POPOVER_ID || node.id === OVERFLOW_MENU_ID) return false;
      if (node.getAttribute?.("data-orbit-profile") === "true") return false;
      // The host provides its own dimming overlay for image viewers.
      // Painting this full-window dialog as a panel hides the entire wallpaper.
      if (node.querySelector("[data-image-preview-toolbar], [data-image-preview-navigation], [data-image-preview-composer]") ||
          node.matches('.codex-dialog-overlay + .codex-dialog[role="dialog"]') &&
          node.querySelector('[data-right-window-controls] [data-testid="image-preview-dismiss-area"]') ||
          node.matches(".codex-dialog.fixed.inset-0.h-full.w-full") &&
          node.previousElementSibling?.matches('.codex-dialog-overlay[class*="imageOverlay-"]')) return false;
      const cls = typeof node.className === "string" ? node.className : "";
      if (cls.includes("anchorHost-") || cls.includes("_anchorHost_")) return false;
      return true;
    });
    addPart(desired, "dialog", visibleDialogs);

    // 非社区 safe-css 模式下跳过 100+ 消息节点与冗余路由容器标记，显著降低滚动 DOM 扫描成本。
    if (hasCommunity && allowSurfaceSkin) {
      addPart(desired, "root", [document.documentElement]);
      addPart(desired, "project-list", selectorNodes("project-selector"));
      addPart(desired, "thread", selectorNodes("thread-surface"));
      addPart(desired, "message", resolvedMessageNodes());
      addPart(desired, "composer-toolbar", [
        ...selectorNodes("composer-toolbar"),
        ...fallbackComposerToolbarNodes(composerNodes),
      ]);
    }

    for (const node of partNodes) {
      if (!desired.has(node)) {
        node.removeAttribute?.(PART_ATTR);
        metrics.partWrites += 1;
      }
    }
    partNodes.clear();
    for (const [node, part] of desired) {
      if (node.getAttribute?.(PART_ATTR) !== part) {
        node.setAttribute(PART_ATTR, part);
        metrics.partWrites += 1;
      }
      partNodes.add(node);
    }
    refreshComposerBorders(composerNodes);
  };

  const removeParts = () => {
    for (const node of [...composerBorderRestores.keys()]) restoreComposerBorders(node);
    for (const node of partNodes) node.removeAttribute?.(PART_ATTR);
    partNodes.clear();
    for (const node of document.querySelectorAll(`[${PART_ATTR}]`)) node.removeAttribute?.(PART_ATTR);
  };

  const scopeMatches = (scope, baseState, overlay) => {
    const active = new Set([baseState]);
    if (baseState !== "settings") active.add("all");
    if (overlay) active.add("overlay");
    const tokens = String(scope || "all").toLowerCase().match(/[a-z]+/g) || ["all"];
    return tokens.some((token) => token !== "config" && active.has(token));
  };

  const detectScope = (pageType = detectPageType()) => {
    const overlay = selectorHit("overlay-menu") || selectorHit("overlay-dialog") || selectorHit("overlay-popper");
    const baseState = pageType === "chat" ? "thread" : pageType;
    const missingL1 = SELECTOR_CONTRACT.selectors
      .filter((entry) => entry.tier === "L1" && entry.required &&
        scopeMatches(entry.scope, baseState, overlay) && !selectorHit(entry.key))
      .map((entry) => entry.key);
    return {
      state: overlay ? "overlay" : baseState,
      baseState,
      pageType,
      overlay,
      level: baseState === "settings" || missingL1.length ? "L0" : "L1",
      missingL1,
    };
  };

  const refreshScope = (pageType = detectPageType()) => {
    metrics.routePasses += 1;
    const scope = detectScope(pageType);
    if (scope.pageType !== currentPageType) {
      currentPageType = scope.pageType;
      metrics.pageTypeChanges += 1;
    }
    const state = window[STATE_KEY];
    if (state?.installToken === installToken) {
      state.scope = scope;
      state.pageType = currentPageType;
    }
    const root = document.documentElement;
    if (root && !window[DISABLED_KEY]) {
      setAttribute(root, "data-dream-page", currentPageType);
      setAttribute(root, "data-dream-surface", getSurfaceCategory(currentPageType));
      setAttribute(root, "data-dream-route", scope.baseState);
    }
    return scope;
  };

  // --- 视频背景支持（修复异步卸载竞态，支持壁纸关闭即时卸载释放解码资源） ---
  let videoElement = null;
  let videoBlobUrl = null;
  let videoVisibilityHandler = null;
  let videoWasPlayingBeforeHide = null;

  const handleVideoVisibilityChange = () => {
    if (!guardAliveOrTeardown()) return;
    if (!videoElement) return;
    if (document.hidden) {
      if (videoWasPlayingBeforeHide === null) {
        videoWasPlayingBeforeHide = !videoElement.paused && !videoElement.ended;
      }
      videoElement.pause();
      return;
    }
    const shouldResume = videoWasPlayingBeforeHide === true;
    videoWasPlayingBeforeHide = null;
    if (!shouldResume) return;
    const playPromise = videoElement.play();
    if (playPromise && typeof playPromise.catch === "function") playPromise.catch(() => {});
  };

  let pendingVideo = null;
  const teardownVideoBackground = () => {
    pendingVideo?.abort();
    pendingVideo = null;
    if (videoVisibilityHandler) {
      document.removeEventListener("visibilitychange", videoVisibilityHandler);
      videoVisibilityHandler = null;
    }
    videoWasPlayingBeforeHide = null;
    if (videoElement) {
      try { videoElement.pause(); } catch {}
      videoElement.remove();
      videoElement = null;
    }
    if (videoBlobUrl) {
      try { URL.revokeObjectURL(videoBlobUrl); } catch {}
      videoBlobUrl = null;
    }
    document.getElementById("dream-skin-video-bg")?.remove();
    removeAttribute(document.documentElement, "data-dream-has-video");
  };

  const initVideoBackground = async () => {
    if (!videoDataUrl || !wallpaperEnabled || !isAlive() || videoElement || pendingVideo) return;
    const work = new AbortController();
    pendingVideo = work;
    try {
      const response = await fetch(videoDataUrl, { signal: work.signal });
      if (work.signal.aborted || !isAlive() || !wallpaperEnabled) return;
      const blob = await response.blob();
      if (work.signal.aborted || !isAlive() || !wallpaperEnabled || !document.body) return;
      videoBlobUrl = URL.createObjectURL(blob);
      const video = document.createElement("video");
      video.id = "dream-skin-video-bg";
      video.src = videoBlobUrl;
      video.autoplay = true;
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.setAttribute("aria-hidden", "true");
      document.body.prepend(video);
      videoElement = video;
      setAttribute(document.documentElement, "data-dream-has-video", "true");
      applyWallpaperSettings(wpSettings);
      videoVisibilityHandler = handleVideoVisibilityChange;
      document.addEventListener("visibilitychange", videoVisibilityHandler);
      if (document.hidden) handleVideoVisibilityChange();
    } catch (err) {
      if (isAlive() && !work.signal.aborted) console.warn("[dream-skin] Failed to initialize video background:", err);
    } finally {
      if (pendingVideo === work) pendingVideo = null;
    }
  };

  // --- 原生模型选择器扩展（R-4/R-7：样式统一归口 dream-skin.css，无写死箭头，单行四态底栏，完整保留写盘安全锁） ---
  const EXTENSION_ID = "codex-model-picker-extension";
  const CONTEXT_VALUES = [null, 272000, 500000, 872000, 1000000];
  const SETTING_KEYS = {
    context: "model_context_window",
    model: "agents.default_subagent_model",
    effort: "agents.default_subagent_reasoning_effort",
  };
  const EFFORT_LABELS = {
    none: "无", minimal: "极低", low: "低", medium: "中", high: "高",
    xhigh: "极高", max: "Max", ultra: "Ultra", persistent: "持续",
  };
  const PICKER_TRIGGER = 'button[aria-haspopup="menu"][data-composer-navigation-target="reasoning"][data-selected-reasoning-effort]';
  const CHEVRON_SVG = '<svg class="cmpe-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg>';
  const pendingPickerRequests = new Set();
  let pickerHoverBinding = null;
  const unbindPickerTriggerHover = () => {
    pickerHoverBinding?.lifetime.abort();
    pickerHoverBinding = null;
  };
  let nativePickerPointerHandler = null;
  let localHostStatusHandler = null;
  let pageUnloadHandler = null;
  let pageShowHandler = null;
  let pageUnloading = false;
  let localHostState = "unknown"; // "unknown" | "connected" | "disconnected"
  let pickerHostFailures = 0;
  let pickerHostCooldownUntil = 0;
  let pickerAppServerPromise = null;
  const pickerRuntimeResourcePattern = /^\/assets\/348410\.[a-f0-9]{8,64}\.js$/i;

  const isTransientLocalHostError = (error) => {
    const msg = String(error?.message || error || "");
    const code = error?.code;
    return code === -32000 ||
      /connection for host id local not found|app server client is closed|rpc session was shut down|host id .* not found/i.test(msg);
  };

  const isLocalHostSafeForPicker = () => {
    if (pageUnloading || window.__CODEX_DREAM_SKIN_PAGE_UNLOADING__) return false;
    if (document.readyState === "loading") return false;
    if (!window.electronBridge || window.top !== window) return false;
    if (localHostState === "disconnected") return false;
    const shellSel = selectorByKey.get("shell-main")?.selector || "main";
    const leftSel = selectorByKey.get("left-panel")?.selector || "aside";
    return Boolean(document.querySelector(shellSel) || document.querySelector(leftSel));
  };

  const previousCatalogue = window[PICKER_CATALOGUE_KEY];
  const pickerReadCache = {
    config: { value: null, expiresAt: 0, pending: null },
    models: {
      value: previousCatalogue?.transport === "bound-app-server" ? previousCatalogue.value : null,
      expiresAt: previousCatalogue?.transport === "bound-app-server" ? previousCatalogue.expiresAt : 0,
      pending: null,
    },
  };
  const invalidatePickerReadCache = () => {
    Object.assign(pickerReadCache.config, { value: null, expiresAt: 0, pending: null });
  };

  const cleanupNativeModelPicker = (options = {}) => {
    unbindPickerTriggerHover();
    invalidatePickerReadCache();
    pickerAppServerPromise = null;
    if (!options.hotSwap) delete window[PICKER_CATALOGUE_KEY];
    document.getElementById(EXTENSION_ID)?.remove();
    document.getElementById("codex-model-picker-extension-style")?.remove();
    document.querySelectorAll("[data-cmpe-card], [data-cmpe-wrapper]").forEach((el) => {
      el.removeAttribute("data-cmpe-card");
      el.removeAttribute("data-cmpe-wrapper");
    });
    if (nativePickerPointerHandler) {
      document.removeEventListener("pointerdown", nativePickerPointerHandler);
      document.removeEventListener("focusin", nativePickerPointerHandler);
      nativePickerPointerHandler = null;
    }
    if (localHostStatusHandler) {
      window.removeEventListener("message", localHostStatusHandler);
      localHostStatusHandler = null;
    }
    if (pageUnloadHandler) {
      window.removeEventListener("beforeunload", pageUnloadHandler);
      window.removeEventListener("pagehide", pageUnloadHandler);
      pageUnloadHandler = null;
    }
    if (pageShowHandler) {
      window.removeEventListener("pageshow", pageShowHandler);
      pageShowHandler = null;
    }
    for (const cancel of [...pendingPickerRequests]) cancel(new Error("设置面板已重新加载，请重新读取配置。"));
  };

  const pickerRuntimeUrls = () => {
    if (location.protocol !== "app:" || location.hostname !== "-" ||
        location.username || location.password) return [];
    const urls = [];
    for (const script of document.querySelectorAll('script[type="module"][src]')) {
      try {
        const url = new URL(script.src, location.href);
        if (url.protocol !== "app:" || url.hostname !== "-" || url.port !== location.port ||
            url.username || url.password || url.search || url.hash ||
            !pickerRuntimeResourcePattern.test(url.pathname)) continue;
        urls.push(url.href);
      } catch {}
    }
    return [...new Set(urls)];
  };

  const resolvePickerAppServer = () => {
    if (pickerAppServerPromise) return pickerAppServerPromise;
    pickerAppServerPromise = (async () => {
      if (location.protocol !== "app:" || window.top !== window) {
        throw new Error("当前窗口没有可用的模型设置接口。请在受支持的 Codex 主窗口打开。");
      }
      const urls = pickerRuntimeUrls();
      if (!urls.length) throw new Error("当前宿主未提供可识别的设置运行时，请更新后重试。");
      for (const url of urls) {
        if (!isAlive()) throw new Error("当前页面已关闭，已取消设置请求。");
        try {
          // Import the host's already registered runtime so the live appServices
          // bridge and native module cache are reused without a versioned hash.
          const runtime = await import(url);
          const requireModule = runtime?.__webpack_require__;
          if (typeof requireModule !== "function") continue;
          let service;
          try { service = requireModule("GaA7")?.appServices?.appServer; } catch {}
          if (typeof service?.request === "function") return service;
          // Only already-instantiated modules. Do not execute guessed module IDs.
          const services = new Set();
          for (const mod of Object.values(requireModule.c ?? {})) {
            try {
              const api = mod?.exports?.appServices?.appServer;
              if (typeof api?.request === "function") services.add(api);
            } catch {}
          }
          if (services.size === 1) return services.values().next().value;
        } catch {}
      }
      throw new Error("Codex 设置接口尚未就绪，请重试。");
    })().catch((error) => {
      pickerAppServerPromise = null;
      throw error;
    });
    return pickerAppServerPromise;
  };

  const dispatchPickerRequest = (service, method, params, options) => {
    const timeoutMs = options.timeoutMs;
    if (typeof service.request === "function") {
      return service.request({
        hostId: "local",
        request: { id: options.id, method, params },
        priority: "interactive",
        source: method === "model/list" ? "models" : "config",
        timeoutMs,
        expiresAtMs: Date.now() + timeoutMs,
      });
    }
    throw new Error("Codex 设置接口不支持请求操作。");
  };

  const requestPickerConfig = (method, params, options = {}) => new Promise((resolve, reject) => {
    if (!isAlive() || pageUnloading || window.__CODEX_DREAM_SKIN_PAGE_UNLOADING__) {
      reject(new Error("当前页面已关闭，已取消设置请求。"));
      return;
    }
    if (options.force) {
      pickerHostCooldownUntil = 0;
      if (localHostState === "disconnected") localHostState = "unknown";
    } else if (localHostState === "disconnected" || now() < pickerHostCooldownUntil) {
      reject(new Error("本地宿主连接尚未就绪，请重试。"));
      return;
    }

    const id = "dreamskin-config-" + crypto.randomUUID();
    const isWrite = method === "config/batchWrite";
    const timeoutMs = 10000;
    const controller = new AbortController();
    let finished = false;
    let dispatched = false;
    let service;

    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      window.removeEventListener("message", listener);
      pendingPickerRequests.delete(cancel);
      if (!error) {
        localHostState = "connected";
        pickerHostFailures = 0;
        pickerHostCooldownUntil = 0;
        resolve(result);
      } else if (isTransientLocalHostError(error)) {
        pickerHostFailures = Math.min(pickerHostFailures + 1, 3);
        pickerHostCooldownUntil = now() + Math.min(15000, 2000 * 2 ** (pickerHostFailures - 1));
        pickerAppServerPromise = null;
        reject(new Error("本地宿主连接尚未就绪，请重试。", { cause: error }));
      } else {
        reject(error);
      }
    };
    const cancel = (error) => {
      if (finished) return;
      finish(error);
      controller.abort(error);
      // Leave an already dispatched write to resolve through Codex's own
      // atomic write path. Its outcome must be confirmed by a fresh read.
      if (dispatched && !isWrite) {
        try { Promise.resolve(service.abandon?.("local", id)).catch(() => {}); } catch {}
      }
    };
    const receive = (data) => {
      if (!data || data.hostId !== "local" || data.type !== "mcp-response") return;
      const response = data.message;
      if (response?.id !== id) return;
      if (response.error) {
        const error = new Error(response.error.message || "Codex 拒绝了设置请求。");
        error.code = response.error.code;
        finish(error);
      } else if (Object.hasOwn(response, "result")) {
        finish(null, response.result);
      } else {
        finish(new Error("Codex 返回的设置响应不完整。"));
      }
    };
    const listener = (event) => {
      if (event.source === window && event.origin === location.origin) receive(event.data);
    };
    const timer = setTimeout(() => {
      cancel(new Error(isWrite && dispatched ? "保存结果尚未确认，请重新读取设置。" : "读取设置超时，请重试。"));
    }, timeoutMs + 2000);
    pendingPickerRequests.add(cancel);
    window.addEventListener("message", listener);
    resolvePickerAppServer().then((nativeService) => {
      if (finished) return;
      const trigger = isWrite && document.querySelector(PICKER_TRIGGER);
      if (trigger && (trigger.disabled || trigger.closest('[hidden],[inert],[aria-hidden="true"]'))) {
        cancel(new Error("输入区暂不可用，请在问题结束后重试。"));
        return;
      }
      if (!isAlive() || pageUnloading) {
        cancel(new Error("当前页面已关闭，已取消设置请求。"));
        return;
      }
      service = nativeService;
      dispatched = true;
      metrics.pickerRequests ||= {};
      metrics.pickerRequests[method] = (metrics.pickerRequests[method] || 0) + 1;
      return dispatchPickerRequest(service, method, params, { id, timeoutMs, signal: controller.signal });
    }).then((response) => {
      if (response !== undefined) {
        if (response?.type === "mcp-response") receive(response);
        else finish(null, response);
      }
    }).catch((error) => finish(error));
  });


  const pickerValues = (response) => ({
    context: response.config.model_context_window ?? null,
    model: response.config.agents?.default_subagent_model ?? null,
    effort: response.config.agents?.default_subagent_reasoning_effort ?? null,
  });

  const pickerUserLayer = (response) => {
    const writeTarget = response.configWriteTarget;
    if (typeof writeTarget?.filePath === "string" && writeTarget.filePath &&
        typeof writeTarget.expectedVersion === "string" && writeTarget.expectedVersion) {
      return { file: writeTarget.filePath, version: writeTarget.expectedVersion };
    }
    const layer = response.layers?.find((item) => item.name?.type === "user" && item.name.profile == null);
    if (!layer?.name?.file || !layer.version) throw new Error("未取得用户配置文件版本，无法安全应用修改。");
    return { file: layer.name.file, version: layer.version };
  };

  const readPickerModelPages = async (force) => {
    const data = [];
    const cursors = new Set();
    let cursor = null;
    do {
      const page = await requestPickerConfig("model/list", { limit: 100, cursor, includeHidden: false }, { force });
      if (!isAlive()) throw new Error("当前页面已关闭，已取消目录读取。");
      if (!Array.isArray(page?.data)) throw new Error("Codex 返回的模型目录格式无效。");
      data.push(...page.data.filter((model) => model.hidden !== true));
      cursor = page.nextCursor ?? null;
      if (cursor != null && (typeof cursor !== "string" || !cursor || cursors.has(cursor) || cursors.size >= 10)) {
        throw new Error("Codex 返回的模型目录分页无效。");
      }
      if (cursor != null) cursors.add(cursor);
    } while (cursor != null);
    if (!data.length) throw new Error("当前目录没有可用模型。");
    return { data };
  };

  const readPickerData = (kind, force = false) => {
    const cache = pickerReadCache[kind];
    if (cache.pending) return cache.pending;
    if (!force && cache.value && now() < cache.expiresAt) {
      metrics.pickerCacheHits = (metrics.pickerCacheHits || 0) + 1;
      return Promise.resolve(cache.value);
    }
    const read = kind === "config"
      ? requestPickerConfig("config/read", { includeLayers: true, cwd: null }, { force })
      : readPickerModelPages(force);
    const pending = read.then((value) => {
      if (!isAlive()) throw new Error("当前页面已关闭，已取消设置读取。");
      if (cache.pending !== pending) throw new Error("当前账号或配置状态已变化，请重新读取。");
      if (kind === "config" && (!value?.config || typeof value.config !== "object")) {
        throw new Error("Codex 返回的用户配置格式无效。");
      }
      if (cache.pending === pending) {
        cache.value = value;
        cache.expiresAt = now() + (kind === "config" ? 5000 : 300000);
        if (kind === "models") {
          window[PICKER_CATALOGUE_KEY] = { value, expiresAt: cache.expiresAt, transport: "bound-app-server" };
        }
      }
      return value;
    }).finally(() => {
      if (cache.pending === pending) cache.pending = null;
    });
    cache.pending = pending;
    return pending;
  };

  const isModelsCacheWarm = () => Boolean(
    pickerReadCache.models.pending ||
    (pickerReadCache.models.value && now() < pickerReadCache.models.expiresAt),
  );

  const warmNativePicker = () => {
    if (!isAlive() || isModelsCacheWarm()) return;
    if (!isLocalHostSafeForPicker() || now() < pickerHostCooldownUntil) return;
    readPickerData("models").catch(() => {});
  };

  const bindPickerTriggerHover = () => {
    if (!isAlive()) return;
    const trigger = document.querySelector(PICKER_TRIGGER);
    if (trigger === pickerHoverBinding?.trigger) return;
    unbindPickerTriggerHover();
    if (!trigger || isModelsCacheWarm()) return;
    const binding = { trigger, lifetime: new AbortController() };
    pickerHoverBinding = binding;
    trigger.addEventListener("pointerenter", () => {
      if (pickerHoverBinding !== binding || binding.lifetime.signal.aborted ||
          !trigger.isConnected || document.querySelector(PICKER_TRIGGER) !== trigger) return;
      warmNativePicker();
    }, { passive: true, once: true, signal: binding.lifetime.signal });
  };

  const setupNativePickerObserver = () => {
    if (!localHostStatusHandler) {
      localHostStatusHandler = (event) => {
        if (event.source !== window || event.origin !== location.origin) return;
        const data = event?.data;
        if (!data || typeof data !== "object") return;
        const hostId = data.hostId ?? data.payload?.hostId;
        if (hostId !== "local") return;
        const type = String(data.type || "");
        if (type === "mcp-notification" && /^account\/(?:updated|login\/completed|loggedOut)$/.test(data.method || "")) {
          invalidatePickerReadCache();
          Object.assign(pickerReadCache.models, { value: null, expiresAt: 0, pending: null });
          delete window[PICKER_CATALOGUE_KEY];
        }
        if (type === "mcp-response") {
          localHostState = "connected";
          pickerHostFailures = 0;
          pickerHostCooldownUntil = 0;
          return;
        }
        if (/connection|host|app-server/i.test(type)) {
          const stateVal = String(data.state ?? data.status ?? data.next ?? data.payload?.state ?? "").toLowerCase();
          if (stateVal === "connected" || stateVal === "ready") {
            localHostState = "connected";
            pickerHostFailures = 0;
            pickerHostCooldownUntil = 0;
          } else if (stateVal === "disconnected" || stateVal === "closed" || stateVal === "stopping" || stateVal === "error") {
            localHostState = "disconnected";
            pickerAppServerPromise = null;
          }
        }
      };
      window.addEventListener("message", localHostStatusHandler);
    }
    if (!pageUnloadHandler) {
      pageUnloadHandler = () => {
        pageUnloading = true;
        window.__CODEX_DREAM_SKIN_PAGE_UNLOADING__ = true;
        for (const cancel of [...pendingPickerRequests]) {
          cancel(new Error("窗口正在关闭，已取消配置请求。"));
        }
      };
      window.addEventListener("beforeunload", pageUnloadHandler, { passive: true });
      window.addEventListener("pagehide", pageUnloadHandler, { passive: true });
    }
    if (!pageShowHandler) {
      pageShowHandler = () => {
        pageUnloading = false;
        window.__CODEX_DREAM_SKIN_PAGE_UNLOADING__ = false;
      };
      window.addEventListener("pageshow", pageShowHandler, { passive: true });
    }
    if (nativePickerPointerHandler) return;
    nativePickerPointerHandler = (event) => {
      if (!guardAliveOrTeardown()) return;
      if (isModelsCacheWarm()) return;
      if (!event.target?.closest?.(PICKER_TRIGGER)) return;
      warmNativePicker();
    };
    // 仅绑定低频 pointerdown/focusin，避免全局悬停事件开销。
    document.addEventListener("pointerdown", nativePickerPointerHandler, { passive: true });
    document.addEventListener("focusin", nativePickerPointerHandler);
  };

  let pickerFault = false;
  const isolatePicker = (operation) => {
    if (pickerFault || canWrite.picker?.() === false) return;
    try { return operation(); }
    catch (error) {
      pickerFault = true;
      window.__CODEX_DREAM_SKIN_HOST_GUARD__?.pickerError?.();
      try { cleanupNativeModelPicker(); } catch {}
      console.warn("[DreamSkin] picker unavailable for this view", error?.name);
    }
  };
  const augmentNativeModelPicker = () => isolatePicker(installPickerPanel);
  const installPickerPanel = () => {
    if (!isAlive()) return;
    setupNativePickerObserver();
    bindPickerTriggerHover();
    const slider = document.querySelector("[data-model-picker-power-slider], [data-model-picker-view]");
    const card = slider?.closest('[role="menu"], [role="dialog"], [data-radix-menu-content]');
    if (!card || card.querySelector("#" + EXTENSION_ID)) return;
    slider.closest("[data-radix-popper-content-wrapper]")?.setAttribute("data-cmpe-wrapper", "");
    card.setAttribute("data-cmpe-card", "");

    const ext = document.createElement("div");
    ext.id = EXTENSION_ID;
    ext.setAttribute("aria-label", "Codex 全局默认设置");
    ext.innerHTML = `
      <section class="cmpe-section" aria-labelledby="cmpe-context-label">
        <div class="cmpe-heading"><span class="cmpe-label" id="cmpe-context-label">上下文上限</span><span class="cmpe-scope">全局默认</span></div>
        <div class="cmpe-tabs-row" id="cmpe-context-options" role="group" aria-labelledby="cmpe-context-label">${CONTEXT_VALUES.map((v) => `<button type="button" class="cmpe-tab-btn" data-context="${v ?? ""}" aria-pressed="false" disabled>${v == null ? "自动" : v >= 1000000 ? v / 1000000 + "M" : v / 1000 + "k"}</button>`).join("")}</div>
      </section>
      <section class="cmpe-agent-settings" aria-label="子 Agent 默认设置">
        <div class="cmpe-select-row"><label for="cmpe-subagent-model" class="cmpe-label">子 Agent 模型</label><div class="cmpe-select-wrap"><select id="cmpe-subagent-model" aria-description="后续子 Agent 的全局默认设置，显式指定优先" disabled><option>读取中…</option></select>${CHEVRON_SVG}</div></div>
        <div class="cmpe-select-row"><label for="cmpe-subagent-reasoning" class="cmpe-label">推理强度</label><div class="cmpe-select-wrap"><select id="cmpe-subagent-reasoning" aria-description="后续子 Agent 的全局默认设置，显式指定优先" disabled><option>读取中…</option></select>${CHEVRON_SVG}</div></div>
      </section>
      <div class="cmpe-footer">
        <span class="cmpe-status" id="cmpe-preference-status" role="status" data-state="idle">读取配置…</span>
        <div class="cmpe-btn-group">
          <button type="button" class="cmpe-reload" id="cmpe-reload" hidden>重试</button>
          <button type="button" class="cmpe-apply" id="cmpe-apply" disabled>应用</button>
        </div>
      </div>`;
    // 扩展放在菜单外层，避免挤进原生滑杆的高度动画和 ResizeObserver 循环。
    card.append(ext);

    // R-4: 仅在扩展节点内隔离 <select:open> 的 Escape 事件，不挂常驻全局监听器。
    ext.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      try {
        if (event.target?.matches?.("select:open")) event.stopPropagation();
      } catch {}
    }, true);

    const contextRow = ext.querySelector("#cmpe-context-options");
    const modelSelect = ext.querySelector("#cmpe-subagent-model");
    const effortSelect = ext.querySelector("#cmpe-subagent-reasoning");
    const applyButton = ext.querySelector("#cmpe-apply");
    const reloadButton = ext.querySelector("#cmpe-reload");
    const status = ext.querySelector("#cmpe-preference-status");
    let state = { response: null, models: [], modelsReady: false, modelError: null, baseline: null, draft: null, phase: "loading" };
    let loadGeneration = 0;

    const changedKeys = () => state.baseline ? Object.keys(SETTING_KEYS).filter((key) => state.draft[key] !== state.baseline[key]) : [];
    const say = (message, kind = "idle") => {
      if (status.textContent !== message) status.textContent = message;
      if (status.dataset.state !== kind) status.dataset.state = kind;
    };
    const currentModel = () => state.models.find((m) => m.model === state.draft.model);
    const supportedEfforts = () => {
      const model = currentModel();
      if (model) return model.supportedReasoningEfforts.map((item) => item.reasoningEffort);
      const lists = state.models.map((item) => item.supportedReasoningEfforts.map((effort) => effort.reasoningEffort));
      return lists.length ? lists[0].filter((val) => lists.every((list) => list.includes(val))) : [];
    };
    const validate = () => {
      const keys = changedKeys();
      if ((keys.includes("model") || keys.includes("effort")) && state.draft.effort != null && !supportedEfforts().includes(state.draft.effort)) {
        return "该模型不支持所选推理档位。";
      }
      const compact = state.response?.config.model_auto_compact_token_limit;
      if (keys.includes("context") && state.draft.context != null && compact != null && compact > state.draft.context) {
        return "自动压缩阈值高于所选上限。";
      }
      return null;
    };
    const updateActions = () => {
      const busy = state.phase === "loading" || state.phase === "saving";
      ext.setAttribute("aria-busy", String(busy || (state.phase === "ready" && !state.modelsReady && !state.modelError)));
      const disabled = busy || !state.baseline || state.phase === "error";
      contextRow.querySelectorAll("[data-context]").forEach((ctrl) => { ctrl.disabled = disabled; });
      modelSelect.disabled = effortSelect.disabled = disabled || !state.modelsReady;
      const invalid = state.baseline ? validate() : null;
      const needsModels = changedKeys().some((k) => k === "model" || k === "effort");
      applyButton.disabled = state.phase !== "ready" || !changedKeys().length ||
        !state.writeTarget || Boolean(invalid) || (needsModels && !state.modelsReady);
      applyButton.textContent = state.phase === "saving" ? "应用中…" : "应用";
      if (state.phase === "ready" && invalid) say(invalid, "error");
    };
    const addOption = (select, value, label, disabled = false) => {
      const option = new Option(label, value ?? "");
      option.disabled = disabled;
      select.add(option);
    };
    const renderEfforts = () => {
      effortSelect.replaceChildren();
      addOption(effortSelect, null, "继承默认");
      const efforts = supportedEfforts();
      for (const val of efforts) addOption(effortSelect, val, EFFORT_LABELS[val] || val);
      if (state.draft.effort != null && !efforts.includes(state.draft.effort)) {
        addOption(
          effortSelect,
          state.draft.effort,
          state.modelsReady ? state.draft.effort + "（不支持）" : EFFORT_LABELS[state.draft.effort] || state.draft.effort,
          state.modelsReady,
        );
      }
      effortSelect.value = state.draft.effort ?? "";
    };
    const renderModels = () => {
      modelSelect.replaceChildren();
      addOption(modelSelect, null, "继承默认");
      for (const model of state.models) addOption(modelSelect, model.model, model.displayName || model.model);
      if (state.draft.model != null && !currentModel()) addOption(modelSelect, state.draft.model, state.draft.model);
      modelSelect.value = state.draft.model ?? "";
      renderEfforts();
    };
    const render = () => {
      contextRow.replaceChildren();
      const values = CONTEXT_VALUES.includes(state.draft.context) ? CONTEXT_VALUES : [...CONTEXT_VALUES, state.draft.context];
      for (const value of values) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "cmpe-tab-btn";
        button.dataset.context = value ?? "";
        button.textContent = value == null ? "自动" : value >= 1000000 ? value / 1000000 + "M" : value / 1000 + "k";
        button.setAttribute("aria-pressed", String(value === state.draft.context));
        contextRow.appendChild(button);
      }
      renderModels();
      updateActions();
    };
    const markDirty = () => {
      if (changedKeys().length) say("有未应用的修改", "dirty");
      else say("全局默认已同步", "idle");
      updateActions();
    };
    const load = async (force = false) => {
      if (!isAlive() || !ext.isConnected) return;
      const generation = ++loadGeneration;
      const loadStartedAt = now();
      state.phase = "loading";
      state.writeTarget = null;
      state.modelsReady = false;
      state.modelError = null;
      metrics.pickerLastReadyMs = metrics.pickerLastConfigReadyMs = metrics.pickerLastCatalogueReadyMs = null;
      reloadButton.hidden = true;
      const cached = !force && pickerReadCache.config.value;
      if (cached) {
        state = { ...state, response: cached, baseline: pickerValues(cached), draft: pickerValues(cached) };
        render();
      }
      say(cached ? "核对配置…" : "读取配置…", "idle");
      updateActions();
      const isCurrent = () => isAlive() && ext.isConnected && generation === loadGeneration;
      const loaded = () => {
        if (state.phase !== "ready") return;
        if (state.modelError) {
          say(state.modelError.message || "模型列表暂不可用", "error");
          reloadButton.hidden = false;
        } else if (!state.modelsReady) {
          say("模型列表加载中…", "idle");
        } else {
          if (!state.writeTarget) say("读取成功，但未取得可写用户配置版本。", "error");
          else if (!changedKeys().length) say("全局默认已同步", "idle");
          metrics.pickerLastReadyMs = Math.round(now() - loadStartedAt);
        }
      };
      const configTask = readPickerData("config", force).then((response) => {
        if (!isCurrent()) return;
        let writeTarget = null;
        try { writeTarget = pickerUserLayer(response); } catch {}
        state = { ...state, response, writeTarget, baseline: pickerValues(response), draft: pickerValues(response), phase: "ready" };
        render();
        metrics.pickerLastConfigReadyMs = Math.round(now() - loadStartedAt);
        loaded();
      }).catch((error) => {
        if (!isCurrent()) return;
        state.phase = "error";
        if (!state.baseline) {
          modelSelect.replaceChildren(new Option("无法读取设置", ""));
          effortSelect.replaceChildren(new Option("无法读取设置", ""));
        }
        say(error.message || "配置读取失败。", "error");
        reloadButton.hidden = false;
        updateActions();
      });
      const modelsTask = readPickerData("models", force).then((catalogue) => {
        if (!isCurrent()) return;
        state.models = catalogue.data;
        state.modelsReady = true;
        metrics.pickerLastCatalogueReadyMs = Math.round(now() - loadStartedAt);
        if (state.baseline) renderModels();
        updateActions();
        loaded();
      }).catch((error) => {
        if (!isCurrent()) return;
        state.modelsReady = false;
        state.modelError = error;
        updateActions();
        loaded();
      });
      await Promise.allSettled([configTask, modelsTask]);
    };

    contextRow.addEventListener("click", (event) => {
      const button = event.target.closest("[data-context]");
      if (!button || button.disabled || state.phase !== "ready") return;
      event.stopPropagation();
      state.draft.context = button.dataset.context === "" ? null : Number(button.dataset.context);
      contextRow.querySelectorAll("[data-context]").forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
      markDirty();
    });
    modelSelect.addEventListener("change", (event) => {
      event.stopPropagation();
      state.draft.model = modelSelect.value || null;
      renderEfforts();
      markDirty();
    });
    effortSelect.addEventListener("change", (event) => {
      event.stopPropagation();
      state.draft.effort = effortSelect.value || null;
      markDirty();
    });
    reloadButton.addEventListener("click", (event) => { event.stopPropagation(); load(true); });
    applyButton.addEventListener("click", async (event) => {
      event.stopPropagation();
      if (!isAlive() || applyButton.disabled || state.phase !== "ready") return;
      const keys = changedKeys();
      if (!keys.length) return;
      const wanted = { ...state.draft };
      try {
        const target = pickerUserLayer(state.response);
        state.phase = "saving";
        say("正在写入配置…", "idle");
        updateActions();
        invalidatePickerReadCache();
        await requestPickerConfig("config/batchWrite", {
          edits: keys.map((key) => ({
            keyPath: SETTING_KEYS[key], value: wanted[key], mergeStrategy: wanted[key] === null ? "replace" : "upsert",
          })),
          filePath: target.file,
          expectedVersion: target.version,
          reloadUserConfig: true,
        });
        if (!isAlive() || !ext.isConnected) return;
        invalidatePickerReadCache();
        const response = await readPickerData("config", true);
        if (!isAlive() || !ext.isConnected) return;
        const writeTarget = pickerUserLayer(response);
        const actual = pickerValues(response);
        if (keys.some((key) => actual[key] !== wanted[key])) {
          throw new Error("配置已写入，但有效值被其他规则覆盖。");
        }
        if (!ext.isConnected) return;
        state = { ...state, response, writeTarget, baseline: actual, draft: { ...actual }, phase: "ready" };
        render();
        say("已写入并确认", "saved");
      } catch (error) {
        if (!isAlive() || !ext.isConnected) return;
        if (!ext.isConnected) return;
        state.phase = "error";
        say(error.code === -32600 ? "配置写入被拒绝，请重试核对。" : error.message || "保存失败，请重试。", "error");
        reloadButton.hidden = false;
        updateActions();
      }
    });
    load();
  };

  // 壁纸开关、缓存回收、持久化回执与顶栏控件。
  const WP_STORAGE_KEY = "__CODEX_DREAM_SKIN_WALLPAPER_SETTINGS__";
  const LEGACY_WP_ENTRY_ID = "dream-skin-wallpaper-entry";
  const LEGACY_WP_MODAL_ID = "dream-skin-wallpaper-modal-backdrop";
  const WP_LAYER_ID = "dream-skin-wallpaper-layer";
  const TOOLBAR_ID = "codex-dream-toolbar";
  const OVERFLOW_BTN_ID = "codex-dream-overflow-trigger";
  const OVERFLOW_OVERLAY_ID = "codex-dream-overflow-overlay";
  const OVERFLOW_MENU_ID = "codex-dream-overflow-menu";
  const POPOVER_OVERLAY_ID = "codex-dream-popover-overlay";
  const POPOVER_ID = "codex-dream-popover";
  const WP_ITEM_ID = "codex-dream-wallpaper-item";
  const WP_GROUP_ID = "codex-dream-wallpaper-group";
  const WP_TRIGGER_ID = "codex-dream-wallpaper-trigger";
  const WP_POWER_ID = "codex-dream-wallpaper-power";

  const THEME_PROFILE_KEYS = [
    "surfaceTransparency", "maskTone", "backgroundBrightness",
    "objectFit", "textGlow", "layerPositionX", "layerPositionY",
  ];
  const MASK_TONE_OPTIONS = [
    { value: "theme", label: "主题", swatch: "var(--cdx-ds-accent, var(--ds-green, #2c67c5))", title: "跟随当前日/夜主题底色" },
    { value: "neutral", label: "中性", swatch: "#8f94a3", title: "中性灰阶平衡底纱" },
    { value: "dark", label: "深色", swatch: "#181c26", title: "深邃暗色底纱" },
    { value: "light", label: "浅色", swatch: "#faf8f5", title: "暖瓷浅色底纱" },
  ];
  const OBJECT_FIT_OPTIONS = [
    { value: "cover", label: "铺满", title: "铺满窗口（自动裁切多余边缘）" },
    { value: "contain", label: "完整", title: "完整显示整张画面" },
    { value: "center", label: "居中", title: "原尺寸居中显示" },
    { value: "fill", label: "拉伸", title: "拉伸填满整个窗口" },
  ];
  const WALLPAPER_ICON_SVG = '<svg class="codex-ds-icon" viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2.2"/><circle cx="5.4" cy="6.1" r="1.05"/><path d="M2.2 11.4l3-2.7 2.2 1.7 2.8-2.9 3.6 3.8"/></svg>';
  const POWER_ICON_SVG = '<svg class="codex-ds-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.5v9"/><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/></svg>';
  const OVERFLOW_ICON_SVG = '<svg class="codex-ds-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>';
  const SUN_ICON_SVG = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="3.1"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/></svg>';
  const MOON_ICON_SVG = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.2 9.8A5.4 5.4 0 0 1 6.2 2.8a5.5 5.5 0 1 0 7 7Z"/></svg>';

  const readStoredWallpaperJson = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(WP_STORAGE_KEY) || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };

  // 全局壁纸开关 SSOT 优先级：磁盘 THEME.wallpaperEnabled > localStorage 回退 > 旧配置默认 true。
  const readInitialWallpaperEnabled = () => {
    if (typeof THEME.wallpaperEnabled === "boolean") return THEME.wallpaperEnabled;
    const stored = readStoredWallpaperJson();
    if (typeof stored.wallpaperEnabled === "boolean") return stored.wallpaperEnabled;
    return true;
  };

  const persistWallpaperEnabledToLocal = (enabled) => {
    try {
      const stored = readStoredWallpaperJson();
      stored.wallpaperEnabled = Boolean(enabled);
      localStorage.setItem(WP_STORAGE_KEY, JSON.stringify(stored));
    } catch {}
  };

  let wallpaperEnabled = readInitialWallpaperEnabled();
  if (typeof THEME.wallpaperEnabled === "boolean") {
    persistWallpaperEnabledToLocal(wallpaperEnabled);
  }

  let wallpaperModalReturnFocus = null;
  let wallpaperSettingsFrame = null;
  let modalKeyListenersAttached = false;
  let popoverResizeHandler = null;
  let popoverResizeRaf = 0;
  let idleOffEvictTimer = null;
  let toolbarManager = null;
  let wallpaperItemHandle = null;

  // --- 诚实写盘确认状态机（~2.5s 无 Watcher ack 明确报未落盘，绝不假成功） ---
  let saveReqSeq = 0;
  const pendingSaveAcks = new Map();
  const latestReqIdByKind = Object.create(null);
  let saveStatusResetTimer = null;
  let lastSaveAck = null;
  const saveUiState = { state: "idle", text: "" };

  const createReqId = (prefix) => `${prefix}-${Date.now().toString(36)}-${++saveReqSeq}`;
  const defaultIdleStatusText = () => (
    wallpaperEnabled ? "自动保存 · 仅当前主题" : "壁纸已关闭 · 配置已保留"
  );

  const hasPendingWallpaperToggle = () => {
    for (const entry of pendingSaveAcks.values()) {
      if (entry.kind === "wallpaper-enabled") return true;
    }
    return false;
  };

  const syncPendingToggleIndicators = () => {
    const pending = hasPendingWallpaperToggle();
    const powerBtn = document.getElementById(WP_POWER_ID);
    if (powerBtn) powerBtn.setAttribute("data-pending", String(pending));
    const masterSwitch = document.getElementById("codex-ds-wp-enabled");
    if (masterSwitch) masterSwitch.setAttribute("data-pending", String(pending));
  };

  const renderSaveStatusUi = () => {
    const el = document.getElementById("codex-ds-save-status");
    if (!el) return;
    const state = saveUiState.state || "idle";
    const text = state === "idle" ? defaultIdleStatusText() : saveUiState.text;
    if (el.dataset.state !== state) el.dataset.state = state;
    if (el.textContent !== text) el.textContent = text;
  };

  const setSaveStatus = (state, text = "", { autoResetMs = 0 } = {}) => {
    if (saveStatusResetTimer) {
      clearTimeout(saveStatusResetTimer);
      saveStatusResetTimer = null;
    }
    saveUiState.state = state;
    saveUiState.text = text;
    renderSaveStatusUi();
    if (autoResetMs > 0) {
      saveStatusResetTimer = setTimeout(() => {
        saveStatusResetTimer = null;
        if (!isAlive()) return;
        if (saveUiState.state === state && pendingSaveAcks.size === 0) {
          saveUiState.state = "idle";
          saveUiState.text = "";
          renderSaveStatusUi();
        }
      }, autoResetMs);
    }
  };

  const clearAllPendingSaveAcks = () => {
    for (const entry of pendingSaveAcks.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    pendingSaveAcks.clear();
    if (saveStatusResetTimer) {
      clearTimeout(saveStatusResetTimer);
      saveStatusResetTimer = null;
    }
  };

  const registerPendingSave = (reqId, kind) => {
    latestReqIdByKind[kind] = reqId;
    setSaveStatus("saving", "正在保存…");
    const timer = setTimeout(() => {
      pendingSaveAcks.delete(reqId);
      if (!isAlive()) return;
      if (kind === "wallpaper-enabled") wallpaperPreference.acknowledge({
        reqId, ok: false, error: "未收到后台落盘回执",
      });
      metrics.saveAckTimeoutCount += 1;
      lastSaveAck = { reqId, ok: false, kind, error: "watcher-timeout", at: Date.now() };
      if (window[STATE_KEY]?.installToken === installToken) {
        window[STATE_KEY].lastSaveAck = lastSaveAck;
      }
      syncPendingToggleIndicators();
      if (latestReqIdByKind[kind] === reqId) {
        setSaveStatus("error", "未连接到后台服务，未保存到磁盘");
      }
    }, SAVE_ACK_TIMEOUT_MS);
    pendingSaveAcks.set(reqId, { kind, timer });
    syncPendingToggleIndicators();
  };

  const ackPreferenceSave = (payload) => {
    if (!isAlive()) return false;
    const data = payload && typeof payload === "object" ? payload : {};
    const reqId = typeof data.reqId === "string" ? data.reqId : "";
    const pending = reqId ? pendingSaveAcks.get(reqId) : null;
    if (pending) {
      if (pending.timer) clearTimeout(pending.timer);
      pendingSaveAcks.delete(reqId);
    }
    const kind = typeof data.kind === "string" ? data.kind : (pending?.kind || "theme-pref");
    const ok = data.ok === true;
    const errText = typeof data.error === "string" && data.error ? data.error : null;
    lastSaveAck = {
      reqId: reqId || null,
      ok,
      kind,
      error: errText,
      superseded: data.superseded === true,
      wallpaperEnabled: typeof data.wallpaperEnabled === "boolean" ? data.wallpaperEnabled : undefined,
      themeId: typeof data.themeId === "string" ? data.themeId : undefined,
      at: Date.now(),
    };
    if (window[STATE_KEY]) window[STATE_KEY].lastSaveAck = lastSaveAck;
    syncPendingToggleIndicators();
    const isLatestForKind = !reqId || !latestReqIdByKind[kind] || latestReqIdByKind[kind] === reqId;
    if (ok) {
      metrics.saveAckSuccessCount += 1;
      if (isLatestForKind) {
        setSaveStatus("saved", data.superseded ? "已同步较新的壁纸设置" : "已保存到磁盘", { autoResetMs: 2200 });
      }
    } else {
      metrics.saveAckErrorCount += 1;
      if (isLatestForKind) {
        setSaveStatus("error", errText ? `保存失败：${errText}` : "未连接到后台服务，未保存到磁盘");
      }
    }
    return true;
  };

  // --- 闲置 OFF 4K 缓存回收与按需懒水合（快速反复开关 0 重复解码，长期关闭自动释内存） ---
  const cancelIdleOffEvictTimer = () => {
    if (idleOffEvictTimer) {
      clearTimeout(idleOffEvictTimer);
      idleOffEvictTimer = null;
      if (window[STATE_KEY]?.installToken === installToken) {
        window[STATE_KEY].idleOffEvictTimer = null;
      }
    }
  };

  const evictArtCacheIfIdleOff = () => {
    idleOffEvictTimer = null;
    if (wallpaperEnabled || window[DISABLED_KEY] || window[STATE_KEY]?.installToken !== installToken) return;
    window[STATE_KEY].idleOffEvictTimer = null;
    const cache = window[ART_CACHE_KEY];
    if (cache instanceof Map && cache.size > 0) {
      for (const entry of cache.values()) {
        if (entry?.url) { try { URL.revokeObjectURL(entry.url); } catch {} }
      }
      cache.clear();
      metrics.artEvictions += 1;
    }
    artBlob = null;
    artUrl = "";
    if (window[STATE_KEY]) window[STATE_KEY].artUrl = "";
    removeStyleProperty(document.documentElement, "--dream-skin-art");
  };

  const scheduleIdleOffEvict = () => {
    cancelIdleOffEvictTimer();
    const cache = getArtCache();
    if (!cache.size) return;
    // The compressed pair and its OFF deadline outlive a local renderer
    // rebuild together. A new view cannot extend an existing 60 s budget.
    const now = performance.now();
    if (!Number.isFinite(cache.offUntil)) cache.offUntil = now + IDLE_OFF_EVICT_MS;
    idleOffEvictTimer = setTimeout(evictArtCacheIfIdleOff, Math.max(0, cache.offUntil - now));
    if (window[STATE_KEY]?.installToken === installToken) {
      window[STATE_KEY].idleOffEvictTimer = idleOffEvictTimer;
    }
  };

  const requestActiveArtFromWatcher = () => {
    const reqId = createReqId("art");
    console.info("__CODEX_DREAM_SKIN_REQUEST_ART__", JSON.stringify({
      reqId,
      themeId: currentThemeId(),
      artKey: currentArtKey || null,
    }));
  };

  const getThemeDefaultSettings = () => {
    const isLight = isLightThemeProfile();
    return {
      surfaceTransparency: isLight ? 40 : 38,
      maskTone: "theme",
      backgroundBrightness: 100,
      objectFit: "cover",
      textGlow: true,
      layerPositionX: Math.round(clamp(typeof ART.focusX === "number" ? ART.focusX : (isLight ? 0.7 : 0.62), 0, 1) * 100),
      layerPositionY: Math.round(clamp(typeof ART.focusY === "number" ? ART.focusY : 0.46, 0, 1) * 100),
    };
  };

  const sanitizeWallpaperSettings = (base, candidate) => {
    const merged = Object.assign({}, base);
    if (!candidate || typeof candidate !== "object") return merged;
    if (typeof candidate.surfaceTransparency === "number" && Number.isFinite(candidate.surfaceTransparency)) {
      merged.surfaceTransparency = clamp(Math.round(candidate.surfaceTransparency), 0, 80);
    }
    if (["theme", "dark", "light", "neutral"].includes(candidate.maskTone)) {
      merged.maskTone = candidate.maskTone;
    }
    if (typeof candidate.backgroundBrightness === "number" && Number.isFinite(candidate.backgroundBrightness)) {
      merged.backgroundBrightness = clamp(Math.round(candidate.backgroundBrightness), 40, 160);
    }
    if (["cover", "contain", "center", "fill"].includes(candidate.objectFit)) {
      merged.objectFit = candidate.objectFit;
    }
    if (typeof candidate.textGlow === "boolean") {
      merged.textGlow = candidate.textGlow;
    }
    if (typeof candidate.layerPositionX === "number" && Number.isFinite(candidate.layerPositionX)) {
      merged.layerPositionX = clamp(Math.round(candidate.layerPositionX), 0, 100);
    }
    if (typeof candidate.layerPositionY === "number" && Number.isFinite(candidate.layerPositionY)) {
      merged.layerPositionY = clamp(Math.round(candidate.layerPositionY), 0, 100);
    }
    return merged;
  };

  const loadWpSettingsForTheme = () => {
    const themeId = currentThemeId();
    // 优先级：主题默认 -> localStorage 回退 -> 磁盘权威 THEME.userPreferences（确保 Watcher 重连/重载以磁盘真源为准）。
    let base = getThemeDefaultSettings();
    const parsed = readStoredWallpaperJson();
    const profile = parsed?.themeProfiles?.[themeId];
    if (profile && typeof profile === "object") base = sanitizeWallpaperSettings(base, profile);
    if (typeof parsed?.autoAppearance === "boolean") base.autoAppearance = parsed.autoAppearance;
    if (THEME.userPreferences && typeof THEME.userPreferences === "object") {
      base = sanitizeWallpaperSettings(base, THEME.userPreferences);
    }
    return base;
  };

  let wpSettings = loadWpSettingsForTheme();

  const saveWallpaperSettings = (settings = wpSettings, persistToDisk = false, targetThemeId = currentThemeId()) => {
    try {
      const activeId = currentThemeId();
      const stored = readStoredWallpaperJson();
      const profiles = stored.themeProfiles && typeof stored.themeProfiles === "object" && !Array.isArray(stored.themeProfiles)
        ? { ...stored.themeProfiles } : {};
      const entry = {};
      for (const key of THEME_PROFILE_KEYS) {
        if (settings[key] !== undefined) entry[key] = settings[key];
      }
      profiles[targetThemeId] = Object.assign({}, profiles[targetThemeId], entry);
      const next = Object.assign({}, stored, targetThemeId === activeId ? entry : {}, {
        wallpaperEnabled,
        autoAppearance: typeof settings.autoAppearance === "boolean" ? settings.autoAppearance : stored.autoAppearance,
        themeProfiles: profiles,
      });
      localStorage.setItem(WP_STORAGE_KEY, JSON.stringify(next));
      const peer = getPeerThemes().get(targetThemeId);
      if (peer) {
        peer.userPreferences = Object.assign({}, peer.userPreferences, entry);
      }
      if (targetThemeId === activeId) {
        THEME.userPreferences = Object.assign({}, THEME.userPreferences, entry);
      }
      if (persistToDisk) {
        const reqId = createReqId("pref");
        registerPendingSave(reqId, "theme-pref");
        console.info("__CODEX_DREAM_SKIN_SAVE_THEME_PREF__", JSON.stringify({
          reqId,
          themeId: targetThemeId,
          surfaceTransparency: entry.surfaceTransparency,
          maskTone: entry.maskTone,
          backgroundBrightness: entry.backgroundBrightness,
          objectFit: entry.objectFit,
          textGlow: entry.textGlow !== false,
        }));
      }
    } catch {}
  };

  const flushWallpaperSettings = () => {
    if (wallpaperSettingsFrame !== null) cancelAnimationFrame(wallpaperSettingsFrame);
    wallpaperSettingsFrame = null;
    applyWallpaperSettings(wpSettings);
  };

  const scheduleWallpaperSettings = () => {
    if (wallpaperSettingsFrame !== null || !isAlive()) return;
    wallpaperSettingsFrame = requestAnimationFrame(() => {
      wallpaperSettingsFrame = null;
      if (!isAlive()) return;
      applyWallpaperSettings(wpSettings);
    });
  };

  const setElStyle = (el, prop, val) => {
    if (el.style[prop] !== val) {
      el.style[prop] = val;
      metrics.styleWrites += 1;
    }
  };

  const isPopoverOpen = () => (
    document.getElementById(POPOVER_OVERLAY_ID)?.getAttribute("data-open") === "true"
  );

  // A host can remove the dedicated background repeatedly in one update.
  // Paint the exact same static recipe only while its child node is missing.
  // No second image, persistent selector, extra observer or host style edit.
  let emergencyRule = null;
  let paintRecipe = null;
  function clearLossPaint() {
    if (!emergencyRule) return;
    const {sheet,rule,index} = emergencyRule;
    emergencyRule = null;
    const at = sheet.cssRules[index] === rule ? index : Array.prototype.indexOf.call(sheet.cssRules,rule);
    if (at >= 0) sheet.deleteRule(at);
  }
  function coverLoss() {
    const sheet = styleSheet;
    if (!paintRecipe || !wallpaperEnabled || !artUrl || videoDataUrl || !document.body ||
        !sheet || !styleRegistry.has(sheet) || !document.adoptedStyleSheets.includes(sheet) ||
        document.getElementById(WP_LAYER_ID) || !isAlive()) return false;
    if (emergencyRule) return clearLossPaint;
    // Native pseudo-elements are never replaced. Restrict to an explicitly
    // owned workspace. CSS values come from the renderer, never removed nodes.
    const selector = ':where(html[data-dream-skin="active"][data-dream-wallpaper="on"][data-dream-surface="workspace"][data-dream-has-wallpaper-layer="true"] > body:not(:has(> #dream-skin-wallpaper-layer)))::before';
    try {
      const prior = window.getComputedStyle(document.body,"::before");
      if (prior.content !== "none" || prior.animationName !== "none" ||
          !window.CSS?.supports?.("selector(body:not(:has(> #dream-skin-wallpaper-layer)))") ||
          !isAlive()) return false;
      const index = sheet.insertRule(selector + ' { position:fixed; inset:-1px; z-index:-1; pointer-events:none; background-repeat:no-repeat; }',sheet.cssRules.length);
      const rule = sheet.cssRules[index];
      emergencyRule = {sheet,rule,index};
      Object.assign(rule.style,paintRecipe);
      rule.style.content = '""';
      metrics.lossCovers = (metrics.lossCovers || 0)+1;
      return clearLossPaint;
    } catch (error) {
      clearLossPaint();
      metrics.lossCoverErrors = (metrics.lossCoverErrors || 0)+1;
      return false;
    }
  }
  // 全量守卫写入：稳定态 0 次冗余 setProperty；壁纸关闭时卸载固定背景层（0 额外 GPU 合成层）。
  const applyWallpaperSettings = (settings = wpSettings) => {
    if (!isAlive()) return;
    const root = document.documentElement;
    if (!root) return;
    metrics.wallpaperSettingPasses += 1;
    const activeShell = root.getAttribute(SHELL_ATTR) || detectShellAppearance();
    setAttribute(root, "data-dream-wallpaper", wallpaperEnabled ? "on" : "off");

    if (!wallpaperEnabled) {
      clearLossPaint();
      paintRecipe = null;
      metrics.staticArtComposite = false;
      setStyleProperty(root, "--ds-we-root-tint", "none");
      removeAttribute(root, "data-dream-has-wallpaper-layer");
      removeAttribute(root, "data-dream-mask-tone");
      setAttribute(root, "data-dream-text-glow", "off");
      document.getElementById(WP_LAYER_ID)?.remove();
      teardownVideoBackground();
      syncWallpaperControlsState(activeShell);
      return;
    }

    const brightness = clamp(Number(settings.backgroundBrightness ?? 100), 40, 160);
    const isIdentityFilter = brightness === 100;
    const mediaFilter = isIdentityFilter ? "none" : `brightness(${brightness}%)`;

    const defaults = getThemeDefaultSettings();
    const posX = clamp(Number(settings.layerPositionX ?? defaults.layerPositionX), 0, 100);
    const posY = clamp(Number(settings.layerPositionY ?? defaults.layerPositionY), 0, 100);
    const fitToBgSize = { cover: "cover", contain: "contain", center: "auto", fill: "100% 100%" };
    const artSize = fitToBgSize[settings.objectFit] || "cover";
    const artPosition = `${posX}% ${posY}%`;
    setStyleProperty(root, "--ds-preview-position", artPosition);
    setStyleProperty(root, "--ds-preview-size", artSize);

    const mismatch = (THEME.appearance === "light" || THEME.appearance === "dark") && THEME.appearance !== activeShell;
    const rawAmbientAlpha = clamp(Number(settings.surfaceTransparency ?? defaults.surfaceTransparency), 0, 80) / 100;
    const ambientAlpha = mismatch ? Math.max(rawAmbientAlpha, 0.56) : rawAmbientAlpha;
    const hasReadingVeil = ambientAlpha > 0;
    const maskTone = mismatch ? "theme" : (settings.maskTone || "theme");

    let cardHex = resolvedPalette.panel || (activeShell === "light" ? "#faf8f5" : "#181c26");
    let ambientHex = cardHex;
    let cardText = resolvedPalette.text || (activeShell === "light" ? "#1f1c24" : "#eff1f8");
    let bubbleAlpha = activeShell === "light" ? 0.85 : 0.82;

    if (maskTone === "dark") {
      cardHex = "#181c26";
      ambientHex = "#12151f";
      cardText = "#eff1f8";
      bubbleAlpha = 0.84;
    } else if (maskTone === "light") {
      cardHex = "#faf8f5";
      ambientHex = "#f5f1eb";
      cardText = "#1f1c24";
      bubbleAlpha = 0.86;
    } else if (maskTone === "neutral") {
      cardHex = activeShell === "light" ? "#f4f5f7" : "#1d2028";
      ambientHex = activeShell === "light" ? "#eef0f4" : "#161920";
    }

    // 阅读区居中，保留两侧壁纸细节。0% 仍不施加阅读底纱。
    const readingAlpha = Math.min(0.88, ambientAlpha * 1.56);
    const readingGradient = hasReadingVeil
      ? `linear-gradient(90deg, ${rgbaStr(ambientHex, ambientAlpha * 0.46)} 0%, ${rgbaStr(ambientHex, readingAlpha)} 41%, ${rgbaStr(ambientHex, readingAlpha)} 68%, ${rgbaStr(ambientHex, ambientAlpha * 0.22)} 100%)`
      : "none";

    // R-3: 单层三合一 staticArtComposite（顶部羽化 + 阅读底纱 + 4K 原图一次光栅化）
    const flattenStaticArt = isIdentityFilter && Boolean(artUrl) && !videoDataUrl;
    metrics.staticArtComposite = flattenStaticArt;
    const rootTint = flattenStaticArt
      ? "none"
      : (hasReadingVeil ? "var(--ds-topbar-feather), var(--ds-reading-gradient)" : "var(--ds-topbar-feather)");

    setStyleProperty(root, "--ds-we-root-tint", rootTint);
    if (videoDataUrl) setStyleProperty(root, "--ds-we-fit", settings.objectFit || "cover");
    setStyleProperty(root, "--ds-card-text", cardText);
    setStyleProperty(root, "--ds-user-bubble-bg", rgbaStr(cardHex, bubbleAlpha));
    // 静态图的拖动/适配只写壁纸层，避免在整个应用传播继承变量。
    if (flattenStaticArt) removeStyleProperty(root, "--ds-reading-gradient");
    else setStyleProperty(root, "--ds-reading-gradient", readingGradient);

    // R-5: 仅在显式覆盖深/浅底纱极性时设置 data-dream-mask-tone，并保证 data-dream-text-glow="off" 终极胜出。
    if (maskTone === "dark" || maskTone === "light") setAttribute(root, "data-dream-mask-tone", maskTone);
    else removeAttribute(root, "data-dream-mask-tone");
    setAttribute(root, "data-dream-text-glow", settings.textGlow === false ? "off" : "on");

    let layerEl = document.getElementById(WP_LAYER_ID);
    if (!layerEl && document.body) {
      layerEl = document.createElement("div");
      layerEl.id = WP_LAYER_ID;
      layerEl.setAttribute("aria-hidden", "true");
      document.body.prepend(layerEl);
    }
    if (layerEl) {
      setAttribute(root, "data-dream-has-wallpaper-layer", "true");
      const artVal = artUrl ? `url("${artUrl}")` : root.style.getPropertyValue("--dream-skin-art");
      if (artVal) {
        let layerBg, layerPos, layerSz;
        if (flattenStaticArt) {
          if (hasReadingVeil) {
            layerBg = `var(--ds-topbar-feather), ${readingGradient}, ${artVal}`;
            layerPos = `0 0, 0 0, ${artPosition}`;
            layerSz = `100% 100%, 100% 100%, ${artSize}`;
          } else {
            layerBg = `var(--ds-topbar-feather), ${artVal}`;
            layerPos = `0 0, ${artPosition}`;
            layerSz = `100% 100%, ${artSize}`;
          }
        } else {
          layerBg = artVal;
          layerPos = artPosition;
          layerSz = artSize;
        }
        setElStyle(layerEl, "backgroundImage", layerBg);
        setElStyle(layerEl, "backgroundPosition", layerPos);
        setElStyle(layerEl, "backgroundSize", layerSz);
        paintRecipe = !videoDataUrl && artUrl ? {
          backgroundImage:layerBg, backgroundPosition:layerPos, backgroundSize:layerSz, filter:mediaFilter
        } : null;
      }
      setElStyle(layerEl, "filter", mediaFilter);
      clearLossPaint();
    }
    syncWallpaperControlsState(activeShell);
  };

  // --- Codex 统一顶栏工具栏管理器（正常文档流 + 480px 防 WCO 护栏 + 3 级响应式 ±16px 迟滞 + 零空闲轮询） ---
  const createCodexToolbarManager = () => {
    if (window[TOOLBAR_GLOBAL_KEY] && typeof window[TOOLBAR_GLOBAL_KEY].dispose === "function") {
      try { window[TOOLBAR_GLOBAL_KEY].dispose(); } catch {}
    }
    // 清理可能残留的旧版或重复挂载节点
    document.querySelectorAll(`#${TOOLBAR_ID}, #${OVERFLOW_OVERLAY_ID}, #${LEGACY_WP_ENTRY_ID}, .ds-we-entry-wrapper`).forEach((el) => el.remove());

    let disposed = false;
    let currentSlot = "none";
    let currentDensity = "full";
    let currentShell = resolvedShell();
    let appBarSqueezed = false;
    let overflowOpen = false;
    let layoutRafId = 0;
    let pendingHeader = null;
    let repairSince = 0, attempts = 0;
    let cachedRootW = 0;
    let cachedMenuBarEl = null;
    let cachedMenubarRight = 327;
    let observedRoot = null;
    let observedAside = null;
    let overflowKeyBound = false;
    const items = new Map();
    const popoverClosers = new Map();

    const host = document.createElement("div");
    host.id = TOOLBAR_ID;
    host.className = "codex-ds-toolbar";
    host.setAttribute("role", "toolbar");
    host.setAttribute("aria-label", "DreamSkin 工具栏");
    host.setAttribute("data-dream-density", currentDensity);
    host.setAttribute("data-dream-slot", "native");
    host.setAttribute("data-dream-wallpaper", wallpaperEnabled ? "on" : "off");
    host.setAttribute("data-dream-shell", currentShell);

    const itemsWrap = document.createElement("div");
    itemsWrap.className = "codex-ds-toolbar-items";
    host.appendChild(itemsWrap);

    const overflowBtn = document.createElement("button");
    overflowBtn.type = "button";
    overflowBtn.id = OVERFLOW_BTN_ID;
    overflowBtn.className = "codex-ds-btn codex-ds-overflow-btn";
    overflowBtn.title = "DreamSkin 壁纸菜单";
    overflowBtn.setAttribute("aria-label", "DreamSkin 工具栏菜单");
    overflowBtn.setAttribute("aria-haspopup", "menu");
    overflowBtn.setAttribute("aria-expanded", "false");
    overflowBtn.setAttribute("aria-controls", OVERFLOW_MENU_ID);
    overflowBtn.setAttribute("data-has-active", wallpaperEnabled ? "true" : "false");
    overflowBtn.innerHTML = `<span class="codex-ds-overflow-dot" aria-hidden="true"></span>${OVERFLOW_ICON_SVG}`;
    host.appendChild(overflowBtn);

    const overflowOverlay = document.createElement("div");
    overflowOverlay.id = OVERFLOW_OVERLAY_ID;
    overflowOverlay.className = "codex-ds-overlay";
    overflowOverlay.setAttribute("data-dream-shell", currentShell);
    overflowOverlay.setAttribute("data-open", "false");
    overflowOverlay.setAttribute("aria-hidden", "true");
    overflowOverlay.inert = true;

    const overflowMenu = document.createElement("div");
    overflowMenu.id = OVERFLOW_MENU_ID;
    overflowMenu.className = "codex-ds-popover codex-ds-overflow-menu";
    overflowMenu.setAttribute("role", "menu");
    overflowMenu.setAttribute("aria-label", "DreamSkin 菜单");
    overflowOverlay.appendChild(overflowMenu);

    const isRectVisible = (rect) => Boolean(rect && rect.width > 1 && rect.height > 1);

    const getAnchorRect = (itemId) => {
      if (itemId && items.has(itemId)) {
        const spec = items.get(itemId);
        const el = spec?.anchorElement || spec?.element;
        if (el && el.isConnected && typeof el.getBoundingClientRect === "function") {
          const r = el.getBoundingClientRect();
          if (isRectVisible(r)) return r;
        }
      }
      if (overflowBtn.isConnected && typeof overflowBtn.getBoundingClientRect === "function") {
        const r = overflowBtn.getBoundingClientRect();
        if (isRectVisible(r)) return r;
      }
      if (host.isConnected && typeof host.getBoundingClientRect === "function") {
        const r = host.getBoundingClientRect();
        if (isRectVisible(r)) return r;
      }
      const vw = window.innerWidth || 1280;
      return { left: Math.max(12, vw - 220), top: 5, right: Math.max(40, vw - 145), bottom: 31, width: 75, height: 26 };
    };

    const positionPopover = (cardEl, anchorElOrId, optsPos = {}) => {
      if (disposed || !cardEl) return;
      const margin = Number.isFinite(optsPos.margin) ? optsPos.margin : 12;
      const gap = Number.isFinite(optsPos.gap) ? optsPos.gap : 8;
      const vw = window.innerWidth || document.documentElement?.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement?.clientHeight || 800;

      let anchorRect = null;
      if (anchorElOrId && typeof anchorElOrId === "object" && typeof anchorElOrId.getBoundingClientRect === "function") {
        const r = anchorElOrId.getBoundingClientRect();
        if (isRectVisible(r)) anchorRect = r;
      }
      if (!anchorRect) {
        anchorRect = getAnchorRect(typeof anchorElOrId === "string" ? anchorElOrId : "");
      }

      const cardW = Math.min(vw - margin * 2, cardEl.offsetWidth > 20 ? cardEl.offsetWidth : (optsPos.fallbackWidth || 320));
      const cardH = Math.min(vh - margin * 2, cardEl.offsetHeight > 20 ? cardEl.offsetHeight : (optsPos.fallbackHeight || 260));

      let top = Math.round(anchorRect.bottom + gap);
      if (top + cardH > vh - margin) {
        top = Math.round(Math.max(margin, vh - cardH - margin));
      }
      let left = Math.round(anchorRect.right - cardW);
      if (left < margin) left = margin;
      if (left + cardW > vw - margin) left = Math.max(margin, vw - cardW - margin);

      cardEl.style.top = `${top}px`;
      cardEl.style.left = `${left}px`;
      cardEl.style.right = "auto";
    };

    const closePopovers = (exceptId) => {
      if (exceptId !== "overflow" && overflowOpen) closeOverflow(false);
      for (const [id, closer] of popoverClosers) {
        if (id !== exceptId) {
          try { closer(); } catch {}
        }
      }
    };

    const syncActiveIndicator = () => {
      let anyActive = false;
      for (const spec of items.values()) {
        if (typeof spec.isActive === "function") {
          try {
            if (spec.isActive()) { anyActive = true; break; }
          } catch {}
        }
      }
      const val = anyActive ? "true" : "false";
      if (overflowBtn.getAttribute("data-has-active") !== val) {
        overflowBtn.setAttribute("data-has-active", val);
      }
    };

    const renderOverflowMenu = () => {
      overflowMenu.replaceChildren();
      const sorted = [...items.values()].sort((a, b) => (a.order || 0) - (b.order || 0));
      let renderedGroups = 0;
      for (const spec of sorted) {
        const actions = typeof spec.overflowActions === "function" ? spec.overflowActions() : [];
        if (!Array.isArray(actions) || !actions.length) continue;
        if (renderedGroups > 0) {
          const sep = document.createElement("div");
          sep.className = "codex-ds-menu-divider";
          sep.setAttribute("role", "separator");
          overflowMenu.appendChild(sep);
        }
        renderedGroups += 1;
        for (const act of actions) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "codex-ds-menu-item";
          btn.setAttribute("role", "menuitem");
          if (act.id) btn.setAttribute("data-codex-ds-action", act.id);
          if (act.disabled) btn.disabled = true;
          if (act.active) btn.setAttribute("data-active", "true");
          if (act.danger) btn.setAttribute("data-danger", "true");
          if (act.title) btn.title = act.title;

          const mainSpan = document.createElement("span");
          mainSpan.className = "codex-ds-menu-item-main";
          if (act.iconSvg) {
            const iconWrap = document.createElement("span");
            iconWrap.className = "codex-ds-menu-icon";
            iconWrap.setAttribute("aria-hidden", "true");
            iconWrap.innerHTML = act.iconSvg;
            mainSpan.appendChild(iconWrap);
          }
          const labelEl = document.createElement("span");
          labelEl.className = "codex-ds-menu-label";
          labelEl.textContent = act.label || "";
          mainSpan.appendChild(labelEl);
          btn.appendChild(mainSpan);

          if (act.hint) {
            const badge = document.createElement("span");
            badge.className = "codex-ds-menu-badge";
            badge.textContent = act.hint;
            btn.appendChild(badge);
          }

          btn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (disposed || act.disabled) return;
            const keepOpen = Boolean(act.keepOpen);
            if (!keepOpen) closeOverflow(false);
            try { act.onClick?.(); } catch {}
            if (keepOpen && overflowOpen) renderOverflowMenu();
          });
          overflowMenu.appendChild(btn);
        }
      }
    };

    const setOverflowKeyListener = (attached) => {
      if (attached === overflowKeyBound) return;
      overflowKeyBound = attached;
      if (attached) window.addEventListener("keydown", onOverflowKeyDown);
      else window.removeEventListener("keydown", onOverflowKeyDown);
    };

    const openOverflow = () => {
      if (disposed) return;
      closePopovers("overflow");
      if (document.body && !overflowOverlay.isConnected) {
        document.body.appendChild(overflowOverlay);
      }
      renderOverflowMenu();
      overflowOpen = true;
      overflowOverlay.setAttribute("data-dream-shell", currentShell);
      overflowOverlay.setAttribute("data-open", "true");
      overflowOverlay.setAttribute("aria-hidden", "false");
      overflowOverlay.inert = false;
      overflowBtn.setAttribute("aria-expanded", "true");
      setOverflowKeyListener(true);
      positionPopover(overflowMenu, overflowBtn, { fallbackWidth: 224, fallbackHeight: 96 });
      const firstItem = overflowMenu.querySelector(".codex-ds-menu-item:not(:disabled)");
      firstItem?.focus?.({ preventScroll: true });
    };

    const closeOverflow = (restoreFocus) => {
      if (!overflowOpen) return;
      overflowOpen = false;
      setOverflowKeyListener(false);
      overflowOverlay.setAttribute("data-open", "false");
      overflowOverlay.setAttribute("aria-hidden", "true");
      overflowOverlay.inert = true;
      overflowBtn.setAttribute("aria-expanded", "false");
      if (restoreFocus && overflowBtn.isConnected) {
        try { overflowBtn.focus({ preventScroll: true }); } catch {}
      }
    };

    overflowBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (disposed) return;
      if (overflowOpen) closeOverflow(false);
      else openOverflow();
    });
    overflowBtn.addEventListener("mousedown", (e) => e.stopPropagation());
    overflowOverlay.addEventListener("click", (e) => {
      if (e.target === overflowOverlay) closeOverflow(false);
    });
    overflowMenu.addEventListener("keydown", (e) => {
      if (!overflowOpen) return;
      const menuItems = [...overflowMenu.querySelectorAll(".codex-ds-menu-item:not(:disabled)")];
      if (!menuItems.length) return;
      const idx = menuItems.indexOf(document.activeElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        menuItems[(idx + 1 + menuItems.length) % menuItems.length]?.focus({ preventScroll: true });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        menuItems[(idx - 1 + menuItems.length) % menuItems.length]?.focus({ preventScroll: true });
      } else if (e.key === "Home") {
        e.preventDefault();
        menuItems[0]?.focus({ preventScroll: true });
      } else if (e.key === "End") {
        e.preventDefault();
        menuItems[menuItems.length - 1]?.focus({ preventScroll: true });
      }
    });

    const getWcoRightPx = (vw) => {
      try {
        const wcoRect = window.navigator?.windowControlsOverlay?.getTitlebarAreaRect?.();
        if (wcoRect && wcoRect.width > 0 && wcoRect.width < vw) {
          const diff = Math.round(vw - wcoRect.width);
          if (diff >= 96 && diff <= 260) return diff;
        }
      } catch {}
      return 137;
    };

    // Shell chrome cannot be claimed by a menu in a transcript, a guest
    // panel, a popup, or our own controls. A localized label is not identity.
    const outsideChrome = '[data-app-shell-active-page="false"],[inert],[hidden],[aria-hidden="true"],' +
      '.thread-scroll-container,[data-app-action-timeline-scroll],[data-thread-find-target],[data-codex-composer-root],' +
      '.messaging-root,[data-app-shell-focus-area="right-panel"],[data-browser-sidebar-primary-focus-target],' +
      '[role="dialog"],[role="menu"],[contenteditable="true"],#codex-dream-toolbar';
    const eligibleSlot = el => !!el?.isConnected && !el.closest(outsideChrome);
    const findSlot = selector => Array.from(document.querySelectorAll(selector)).find(eligibleSlot) || null;
    const findActiveAppMenuBar = () => {
      const bars = Array.from(document.querySelectorAll('[role="menubar"]')).filter(eligibleSlot);
      const official = bars.filter(el => el.closest('[data-app-shell-application-menu-bar]'));
      const menuBar = official.length === 1 ? official[0] : bars.length === 1 ? bars[0] : null;
      return menuBar?.parentElement ? { appBar:menuBar.parentElement, menuBar } : null;
    };

    // Tier-2 原生头部回退：在 480px 极窄窗（Row-1 menubar+WCO 仅剩 17px）自动切换至无 WCO 挤压的 Row-2 正常流锚点。
    const findNativeHeaderFallbackSlot = (mainTitlebar, aside) => {
      const mainTitlebarW = mainTitlebar ? (mainTitlebar.offsetWidth || 0) : 0;
      if (mainTitlebar && mainTitlebarW >= 260) {
        return { container: mainTitlebar, beforeNode: null };
      }
      if (aside && (aside.offsetWidth || 0) >= 200) {
        // 优先紧贴侧栏顶部右侧工具按钮（活动视图 / 搜索）之前插入，位于 Codex 切换键右侧 ~70px 净空区，零重叠零侵入 WCO。
        const rightBtn = aside.querySelector(
          'button[aria-label="活动视图"], button[aria-label="Activity"], button[aria-label="搜索"], button[aria-label="Search"]',
        );
        if (rightBtn?.parentElement) {
          return { container: rightBtn.parentElement, beforeNode: rightBtn };
        }
        // 多语言兜底：定位模式切换按钮所在顶部行右侧按钮组。
        const modeBtn = aside.querySelector('button[aria-haspopup="menu"]');
        const headerRow = modeBtn?.parentElement;
        const trailingCluster = headerRow && headerRow.lastElementChild !== modeBtn ? headerRow.lastElementChild : null;
        if (trailingCluster && trailingCluster.querySelector("button")) {
          return { container: trailingCluster, beforeNode: trailingCluster.firstElementChild };
        }
      }
      if (mainTitlebar && mainTitlebarW >= 120) {
        return { container: mainTitlebar, beforeNode: null };
      }
      return null;
    };

    const computeNextDensity = (vw, avail, squeezed) => {
      if (squeezed) return "narrow";
      if (currentDensity === "full") {
        if (avail < 132 || vw < 680) return "narrow";
        if (avail < 220 || vw < 900) return "compact";
        return "full";
      }
      if (currentDensity === "compact") {
        if (avail >= 236 && vw >= 932) return "full";
        if (avail < 132 || vw < 680) return "narrow";
        return "compact";
      }
      if (avail >= 236 && vw >= 932) return "full";
      if (avail >= 148 && vw >= 712) return "compact";
      return "narrow";
    };

    const syncObservedResizeTargets = (nextAside, header) => {
      if (!layoutRO || disposed) return;
      const nextRoot = document.documentElement;
      // Watch a still-collapsed native titlebar until it can host us. Never
      // observe our toolbar or a titlebar whose size we currently affect.
      const waiting = header && !header.contains(host) ? header : null;
      if (nextRoot === observedRoot && nextAside === observedAside && waiting === pendingHeader) return;
      try { layoutRO.disconnect(); } catch {}
      observedRoot = nextRoot || null;
      observedAside = nextAside || null;
      pendingHeader = waiting;
      if (pendingHeader) {
        try { layoutRO.observe(pendingHeader); } catch {}
      }
      if (observedRoot) {
        try { layoutRO.observe(observedRoot); } catch {}
      }
      if (observedAside) {
        try { layoutRO.observe(observedAside); } catch {}
      }
    };

    const syncSlotAndDensity = () => {
      if (disposed || !document.body) return false;
      const aside = findSlot("aside.app-shell-left-panel");
      if (!overflowOverlay.isConnected) {
        document.body.appendChild(overflowOverlay);
      }

      const vw = window.innerWidth || cachedRootW || document.documentElement?.clientWidth || 1280;
      const wcoRight = getWcoRightPx(vw);
      const menuInfo = findActiveAppMenuBar();
      if (!menuInfo && cachedMenuBarEl) {
        cachedMenuBarEl = null;
        cachedMenubarRight = 327;
      }
      if (menuInfo?.menuBar && menuInfo.menuBar !== cachedMenuBarEl) {
        cachedMenuBarEl = menuInfo.menuBar;
        const measuredRight = (menuInfo.menuBar.offsetLeft || 0) + (menuInfo.menuBar.offsetWidth || 0);
        if (measuredRight > 100) cachedMenubarRight = measuredRight;
      }
      const avail = Math.max(0, vw - cachedMenubarRight - wcoRight);

      // ±16px 防 WCO 挤压迟滞：Row-1 剩余净空不足 44px（如 480px 窗口仅剩 17px）时自动退至 Tier-2 native-header，宽回 >= 60px 时无缝归位。
      if (!appBarSqueezed && avail < 44) appBarSqueezed = true;
      else if (appBarSqueezed && avail >= 60) appBarSqueezed = false;

      let nextSlot = "none";
      let mountedNative = false;
      let titlebar = null;

      if (menuInfo && !appBarSqueezed) {
        nextSlot = "native";
        mountedNative = true;
        if (host.parentElement !== menuInfo.appBar || menuInfo.appBar.lastElementChild !== host) {
          menuInfo.appBar.appendChild(host);
        }
        host.style.removeProperty("--cdx-ds-fallback-right");
      } else {
        titlebar = findSlot('[data-app-shell-main-titlebar], header[data-app-shell-titlebar]');
        const tier2 = findNativeHeaderFallbackSlot(titlebar, aside);
        if (tier2?.container) {
          nextSlot = "native-header";
          mountedNative = true;
          const alreadyPlaced = host.parentElement === tier2.container &&
            (tier2.beforeNode ? host.nextElementSibling === tier2.beforeNode : tier2.container.lastElementChild === host);
          if (!alreadyPlaced) {
            if (tier2.beforeNode && tier2.beforeNode.parentElement === tier2.container) {
              tier2.container.insertBefore(host, tier2.beforeNode);
            } else {
              tier2.container.appendChild(host);
            }
          }
          host.style.removeProperty("--cdx-ds-fallback-right");
        } else if (currentPageType !== "settings" && vw >= 320 && !menuInfo) {
          // 仅在官方顶栏与主标题栏均不存在且非设置页时启用验证过的 Tier-3 fallback；设置页保持原生无漂浮覆盖。
          nextSlot = "fallback";
          if (host.parentElement !== document.body) {
            document.body.appendChild(host);
          }
          host.style.setProperty("--cdx-ds-fallback-right", `${wcoRight + 8}px`);
        } else {
          nextSlot = "none";
          if (host.isConnected) host.remove();
        }
      }

      syncObservedResizeTargets(aside, titlebar);
      if (nextSlot !== currentSlot) {
        currentSlot = nextSlot;
        metrics.toolbarSlotChanges += 1;
        if (nextSlot !== "none") host.setAttribute("data-dream-slot", nextSlot);
        if (window[STATE_KEY]?.installToken === installToken) {
          window[STATE_KEY].toolbarSlot = currentSlot;
        }
      }

      const nextDensity = computeNextDensity(vw, avail, appBarSqueezed);
      if (nextDensity !== currentDensity) {
        currentDensity = nextDensity;
        metrics.toolbarDensityChanges += 1;
        host.setAttribute("data-dream-density", nextDensity);
        if (window[STATE_KEY]?.installToken === installToken) {
          window[STATE_KEY].toolbarDensity = currentDensity;
        }
        if (nextDensity !== "narrow" && overflowOpen) {
          closeOverflow(false);
        }
        for (const spec of items.values()) {
          if (typeof spec.onDensityChange === "function") {
            try { spec.onDensityChange(nextDensity); } catch {}
          }
        }
      }

      if (overflowOpen) {
        positionPopover(overflowMenu, overflowBtn, { fallbackWidth: 224, fallbackHeight: 96 });
      }
      syncActiveIndicator();
      return mountedNative;
    };

    let manager = null;
    const disposeToolbar = () => {
      if (disposed) return;
      disposed = true;
      pendingHeader = cachedMenuBarEl = observedAside = observedRoot = null;
      if (layoutRafId) { cancelAnimationFrame(layoutRafId); layoutRafId = 0; }
      closeOverflow(false);
      setOverflowKeyListener(false);
      try { layoutRO?.disconnect(); } catch {}
      window.removeEventListener("resize", onWindowResize);
      for (const entry of [...items.values()]) {
        try { entry.onDispose?.(); } catch {}
        try { entry.element?.remove(); } catch {}
      }
      items.clear();
      popoverClosers.clear();
      host.remove();
      overflowOverlay.remove();
      if (manager && window[TOOLBAR_GLOBAL_KEY] === manager) {
        delete window[TOOLBAR_GLOBAL_KEY];
      }
    };

    const scheduleLayout = () => {
      if (disposed || layoutRafId) return;
      if (!isAlive()) { disposeToolbar(); return; }
      layoutRafId = requestAnimationFrame(() => {
        layoutRafId = 0;
        if (disposed) return;
        if (!isAlive()) { disposeToolbar(); return; }
        syncSlotAndDensity();
      });
    };

    // 仅观察 documentElement 与侧栏外框 borderBoxSize，绝不观察工具栏自身，从数学上杜绝 ResizeObserver 反馈振荡。
    const layoutRO = typeof window.ResizeObserver === "function"
      ? new window.ResizeObserver((entries) => {
          if (disposed) return;
          if (!isAlive()) { disposeToolbar(); return; }
          for (let i = 0; i < entries.length; i += 1) {
            const entry = entries[i];
            if (entry.target === observedRoot) {
              const box = entry.borderBoxSize?.[0];
              const inlineW = box && Number.isFinite(box.inlineSize)
                ? box.inlineSize : (window.innerWidth || 0);
              if (inlineW > 0) cachedRootW = inlineW;
            }
          }
          scheduleLayout();
        })
      : null;

    const onWindowResize = () => {
      if (disposed) return;
      if (!isAlive()) { disposeToolbar(); return; }
      cachedRootW = window.innerWidth || document.documentElement?.clientWidth || cachedRootW;
      scheduleLayout();
    };
    window.addEventListener("resize", onWindowResize, { passive: true });

    const onOverflowKeyDown = (e) => {
      if (!isAlive()) { disposeToolbar(); return; }
      if (!disposed && overflowOpen && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeOverflow(true);
      }
    };

    const renderItemsOrder = () => {
      const sorted = [...items.values()].sort((a, b) => (a.order || 0) - (b.order || 0));
      for (let i = 0; i < sorted.length; i += 1) {
        const el = sorted[i].element;
        if (!el) continue;
        if (itemsWrap.children[i] !== el) {
          itemsWrap.insertBefore(el, itemsWrap.children[i] || null);
        }
      }
      syncActiveIndicator();
      if (overflowOpen) renderOverflowMenu();
    };

    const syncThemeAndWallpaper = (shell, enabled) => {
      if (disposed) return;
      const nextShell = shell === "light" || shell === "dark" ? shell : currentShell;
      const wpAttr = enabled ? "on" : "off";
      if (nextShell !== currentShell) {
        currentShell = nextShell;
        host.setAttribute("data-dream-shell", nextShell);
        overflowOverlay.setAttribute("data-dream-shell", nextShell);
        for (const spec of items.values()) {
          if (typeof spec.onThemeChange === "function") {
            try { spec.onThemeChange(nextShell); } catch {}
          }
        }
      } else {
        if (host.getAttribute("data-dream-shell") !== nextShell) host.setAttribute("data-dream-shell", nextShell);
        if (overflowOverlay.getAttribute("data-dream-shell") !== nextShell) overflowOverlay.setAttribute("data-dream-shell", nextShell);
      }
      if (host.getAttribute("data-dream-wallpaper") !== wpAttr) {
        host.setAttribute("data-dream-wallpaper", wpAttr);
      }
      syncActiveIndicator();
      if (overflowOpen) renderOverflowMenu();
    };

    // Part mutations, existing resize events and the scoped resize observer
    // cover late chrome. No repeating cold-start timer or hydration cutoff.
    syncSlotAndDensity();

    manager = {
      version: "2.0.0-codex",
      register(spec) {
        if (disposed || !spec || !spec.id || !spec.element) return null;
        const id = String(spec.id);
        if (items.has(id)) manager.unregister(id);
        const entry = {
          id,
          mountSlot: spec.mountSlot || "native",
          group: spec.group || "appearance",
          order: Number.isFinite(spec.order) ? spec.order : 50,
          priority: Number.isFinite(spec.priority) ? spec.priority : 1,
          element: spec.element,
          anchorElement: spec.anchorElement || spec.element,
          isActive: typeof spec.isActive === "function" ? spec.isActive : null,
          overflowActions: typeof spec.overflowActions === "function" ? spec.overflowActions : null,
          onDensityChange: typeof spec.onDensityChange === "function" ? spec.onDensityChange : null,
          onThemeChange: typeof spec.onThemeChange === "function" ? spec.onThemeChange : null,
          onDispose: typeof spec.onDispose === "function" ? spec.onDispose : null,
        };
        items.set(id, entry);
        if (!host.isConnected) syncSlotAndDensity();
        renderItemsOrder();
        return {
          id,
          update(patch) {
            if (disposed || items.get(id) !== entry) return;
            if (patch && typeof patch === "object") {
              if (typeof patch.isActive === "function") entry.isActive = patch.isActive;
              if (typeof patch.overflowActions === "function") entry.overflowActions = patch.overflowActions;
            }
            syncActiveIndicator();
            if (overflowOpen) renderOverflowMenu();
          },
          getElement() { return entry.element; },
          dispose() {
            if (items.get(id) === entry) manager.unregister(id);
          },
        };
      },
      unregister(id) {
        const entry = items.get(id);
        if (!entry) return;
        items.delete(id);
        try { entry.onDispose?.(); } catch {}
        try { entry.element?.remove(); } catch {}
        syncActiveIndicator();
        if (overflowOpen) renderOverflowMenu();
      },
      registerPopoverCloser(id, fn) {
        if (id && typeof fn === "function") popoverClosers.set(String(id), fn);
      },
      unregisterPopoverCloser(id) {
        popoverClosers.delete(String(id));
      },
      closePopovers,
      closeOverflow: () => closeOverflow(false),
      positionPopover,
      getAnchorRect,
      getDensity: () => currentDensity,
      getSlot: () => currentSlot,
      getTheme: () => currentShell,
      getHostElement: () => host,
      syncThemeAndWallpaper,
      // 供 partObserver 低成本调用：宿主已稳态挂载且侧栏未变时 0 布局读、0 DOM 写。
      recoverDetached(node) {
        if (disposed || node !== host || host.isConnected || currentSlot === "none") return false;
        // A shell can reconcile away an unknown sibling. Bound retries even
        // when another owner deliberately keeps removing our own button.
        const now = performance.now();
        if (now - repairSince > 3000) { attempts = 0; repairSince = now; }
        return ++attempts <= 3;
      },
      ensureMounted() {
        if (disposed || !document.body) return;
        if (currentSlot === "native" && host.isConnected && eligibleSlot(cachedMenuBarEl) &&
            cachedMenuBarEl.getAttribute("role") === "menubar" &&
            cachedMenuBarEl.closest("[data-app-shell-application-menu-bar]") &&
            cachedMenuBarEl.parentElement === host.parentElement &&
            host.parentElement.lastElementChild === host &&
            (!layoutRO || findSlot("aside.app-shell-left-panel") === observedAside)) return;
        syncSlotAndDensity();
      },
      refreshLayout: () => syncSlotAndDensity(),
      dispose: disposeToolbar,
    };

    window[TOOLBAR_GLOBAL_KEY] = manager;
    return manager;
  };

  // --- 全局壁纸开关触发与跨窗口同步 ---
  const applyWallpaperEnabledChange = (nextEnabled, { persist = true } = {}) => {
    if (!isAlive()) return false;
    const enabled = Boolean(nextEnabled);
    const intent = persist ? wallpaperPreference.begin(enabled) : null;
    const changed = enabled !== wallpaperEnabled;
    wallpaperEnabled = enabled;
    THEME.wallpaperEnabled = enabled;
    if (window[STATE_KEY]?.installToken === installToken) {
      window[STATE_KEY].wallpaperEnabled = enabled;
    }
    persistWallpaperEnabledToLocal(enabled);
    if (changed) metrics.wallpaperToggleCount += 1;

    if (enabled) {
      cancelIdleOffEvictTimer();
      delete getArtCache().offUntil;
      // 命中温热 ART_CACHE 直接复用零解码；若冷启 OFF 或 60s 闲置已回收则向 Watcher 懒请求 4K 原图。
      if (currentArtKey && hasArtKey(currentArtKey)) {
        const cached = resolveArtEntry(currentArtKey, null);
        if (cached) {
          artBlob = cached.blob;
          artUrl = cached.url;
          if (window[STATE_KEY]) window[STATE_KEY].artUrl = artUrl;
        }
      }
      const needsArt = Boolean(!artUrl);
      ensure({ root: true });
      initVideoBackground();
      if (persist) {
        registerPendingSave(intent.id, "wallpaper-enabled");
        wallpaperPreference.emit(needsArt);
      } else if (needsArt) {
        requestActiveArtFromWatcher();
      }
    } else {
      scheduleIdleOffEvict();
      applyWallpaperSettings(wpSettings);
      if (persist) {
        registerPendingSave(intent.id, "wallpaper-enabled");
        wallpaperPreference.emit();
      }
    }
    if (isPopoverOpen()) updateWallpaperSettingsContent();
    else renderSaveStatusUi();
    return enabled;
  };

  const setWallpaperEnabled = (enabled) => applyWallpaperEnabledChange(enabled, { persist: true });

  const syncWallpaperEnabled = (enabled) => {
    if (!isAlive() || enabled !== wallpaperPreference.current().enabled) return false;
    if (wallpaperEnabled !== enabled) applyWallpaperEnabledChange(enabled, { persist: false });
    return true;
  };

  // --- 顶栏壁纸分组控件（[圆点 + 图标 + "壁纸" | 电源开关]）与状态同步 ---
  const syncWallpaperControlsState = (shellOverride = null) => {
    const shell = shellOverride === "light" || shellOverride === "dark"
      ? shellOverride
      : (document.documentElement?.getAttribute(SHELL_ATTR) || resolvedShell());
    const triggerBtn = document.getElementById(WP_TRIGGER_ID);
    const powerBtn = document.getElementById(WP_POWER_ID);
    if (triggerBtn) {
      triggerBtn.title = wallpaperEnabled ? "壁纸设置（已开启）" : "壁纸设置（已关闭）";
    }
    if (powerBtn) {
      powerBtn.setAttribute("aria-checked", String(wallpaperEnabled));
      const label = wallpaperEnabled ? "一键关闭壁纸" : "一键开启壁纸";
      powerBtn.setAttribute("aria-label", label);
      powerBtn.title = label;
    }
    const overlay = document.getElementById(POPOVER_OVERLAY_ID);
    if (overlay) {
      if (overlay.getAttribute("data-dream-shell") !== shell) overlay.setAttribute("data-dream-shell", shell);
      const wpAttr = wallpaperEnabled ? "on" : "off";
      if (overlay.getAttribute("data-dream-wallpaper") !== wpAttr) overlay.setAttribute("data-dream-wallpaper", wpAttr);
    }
    toolbarManager?.syncThemeAndWallpaper?.(shell, wallpaperEnabled);
    wallpaperItemHandle?.update?.();
    syncPendingToggleIndicators();
    if (saveUiState.state === "idle") renderSaveStatusUi();
  };

  const installWallpaperEngineEntry = () => {
    if (window[DISABLED_KEY] || !document.body) return;
    if (!toolbarManager) {
      toolbarManager = createCodexToolbarManager();
      toolbarManager.registerPopoverCloser("wallpaper-popover", () => toggleWallpaperSettingsModal(false));
    } else {
      toolbarManager.ensureMounted();
    }
    if (!wallpaperItemHandle) {
      const itemWrap = document.createElement("div");
      itemWrap.id = WP_ITEM_ID;
      itemWrap.className = "codex-ds-toolbar-item";
      itemWrap.setAttribute("data-codex-ds-item", "wallpaper");
      itemWrap.innerHTML = `
        <div id="${WP_GROUP_ID}" class="codex-ds-group" role="group" aria-label="壁纸控制">
          <button type="button" id="${WP_TRIGGER_ID}" class="codex-ds-btn codex-ds-btn-main" aria-label="壁纸设置" title="壁纸设置" aria-haspopup="dialog" aria-expanded="false" aria-controls="${POPOVER_ID}">
            <span class="codex-ds-status-dot" aria-hidden="true"></span>
            ${WALLPAPER_ICON_SVG}
            <span class="codex-ds-label">壁纸</span>
          </button>
          <span class="codex-ds-sep" aria-hidden="true"></span>
          <button type="button" id="${WP_POWER_ID}" class="codex-ds-btn codex-ds-btn-power" role="switch" aria-checked="${wallpaperEnabled}" data-pending="false" aria-label="${wallpaperEnabled ? "一键关闭壁纸" : "一键开启壁纸"}" title="${wallpaperEnabled ? "一键关闭壁纸" : "一键开启壁纸"}">
            ${POWER_ICON_SVG}
          </button>
        </div>`;

      const triggerBtn = itemWrap.querySelector(`#${WP_TRIGGER_ID}`);
      const powerBtn = itemWrap.querySelector(`#${WP_POWER_ID}`);
      triggerBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        toggleWallpaperSettingsModal();
      });
      triggerBtn.addEventListener("mousedown", (event) => event.stopPropagation());
      powerBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        setWallpaperEnabled(!wallpaperEnabled);
      });
      powerBtn.addEventListener("mousedown", (event) => event.stopPropagation());

      wallpaperItemHandle = toolbarManager.register({
        id: "wallpaper",
        mountSlot: "native",
        group: "appearance",
        order: 10,
        priority: 1,
        element: itemWrap,
        anchorElement: triggerBtn,
        isActive: () => wallpaperEnabled,
        overflowActions: () => {
          const isLight = isLightThemeProfile();
          return [
            {
              id: "wallpaper-settings",
              label: "壁纸设置…",
              hint: wallpaperEnabled ? (isLight ? "日间" : "夜间") : "已关闭",
              title: "打开壁纸参数与开关面板",
              iconSvg: WALLPAPER_ICON_SVG,
              active: isPopoverOpen(),
              onClick: () => toggleWallpaperSettingsModal(true),
            },
            {
              id: "wallpaper-toggle",
              label: wallpaperEnabled ? "关闭壁纸" : "开启壁纸",
              hint: wallpaperEnabled ? "已开启" : "已关闭",
              title: wallpaperEnabled ? "一键关闭壁纸并恢复 Codex 原生界面" : "一键开启壁纸",
              iconSvg: POWER_ICON_SVG,
              active: wallpaperEnabled,
              danger: wallpaperEnabled,
              onClick: () => setWallpaperEnabled(!wallpaperEnabled),
            },
          ];
        },
        onDensityChange: () => {
          if (isPopoverOpen()) positionWallpaperPopover();
        },
      });
    }
    syncWallpaperControlsState();
  };

  // --- 触发器锚定壁纸设置浮窗（z=48 严低于原生 z=50 弹窗；OFF 态可打开且顶部主开关保持可用） ---
  const positionWallpaperPopover = () => {
    const card = document.getElementById(POPOVER_ID);
    if (!card || !toolbarManager) return;
    toolbarManager.positionPopover(card, "wallpaper", {
      fallbackWidth: 318,
      fallbackHeight: 456,
      margin: 12,
      gap: 8,
    });
  };

  // R-4: 仅在浮窗打开时挂载 capture keydown/keyup 与 resize 重定位，关闭即卸载（零日常打字与缩放开销）。
  const handleModalKeyEvent = (event) => {
    const overlay = document.getElementById(POPOVER_OVERLAY_ID);
    if (!overlay || overlay.getAttribute("data-open") !== "true") return;
    const isKeyup = event.type === "keyup";
    if (isKeyup && event.key !== "Escape") return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      toggleWallpaperSettingsModal(false);
    } else if (!isKeyup && event.key === "Tab") {
      const controls = [...overlay.querySelectorAll('button:not(:disabled):not([tabindex="-1"]), input:not(:disabled)')];
      const first = controls[0], last = controls[controls.length - 1];
      if (!overlay.contains(document.activeElement)) { event.preventDefault(); first?.focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      event.stopImmediatePropagation();
    }
  };

  const setModalListeners = (attached) => {
    if (attached === modalKeyListenersAttached) return;
    modalKeyListenersAttached = attached;
    if (attached) {
      window.addEventListener("keydown", handleModalKeyEvent, true);
      window.addEventListener("keyup", handleModalKeyEvent, true);
      popoverResizeHandler = () => {
        if (popoverResizeRaf || !isPopoverOpen()) return;
        popoverResizeRaf = requestAnimationFrame(() => {
          popoverResizeRaf = 0;
          if (isPopoverOpen()) positionWallpaperPopover();
        });
      };
      window.addEventListener("resize", popoverResizeHandler, { passive: true });
    } else {
      window.removeEventListener("keydown", handleModalKeyEvent, true);
      window.removeEventListener("keyup", handleModalKeyEvent, true);
      if (popoverResizeHandler) {
        window.removeEventListener("resize", popoverResizeHandler);
        popoverResizeHandler = null;
      }
      if (popoverResizeRaf) {
        cancelAnimationFrame(popoverResizeRaf);
        popoverResizeRaf = 0;
      }
    }
  };

  const cleanupWallpaperEngine = (keepLayer) => {
    if (wallpaperSettingsFrame !== null) cancelAnimationFrame(wallpaperSettingsFrame);
    wallpaperSettingsFrame = null;
    cancelIdleOffEvictTimer();
    clearAllPendingSaveAcks();
    setModalListeners(false);
    wallpaperModalReturnFocus = null;
    if (wallpaperItemHandle) {
      try { wallpaperItemHandle.dispose(); } catch {}
      wallpaperItemHandle = null;
    }
    if (toolbarManager) {
      try { toolbarManager.dispose(); } catch {}
      toolbarManager = null;
    }
    document.getElementById(POPOVER_OVERLAY_ID)?.remove();
    document.getElementById(OVERFLOW_OVERLAY_ID)?.remove();
    document.getElementById(TOOLBAR_ID)?.remove();
    document.getElementById(LEGACY_WP_ENTRY_ID)?.closest(".ds-we-entry-wrapper")?.remove();
    document.getElementById(LEGACY_WP_ENTRY_ID)?.remove();
    document.getElementById(LEGACY_WP_MODAL_ID)?.remove();
    if (!keepLayer) document.getElementById(WP_LAYER_ID)?.remove();
    document.getElementById("dream-skin-wallpaper-scrim-overlay")?.remove();
    document.getElementById("dream-skin-wallpaper-style")?.remove();
    document.documentElement?.removeAttribute("data-dream-has-wallpaper-layer");
  };

  const syncSliderFill = (slider) => {
    if (!slider) return;
    const min = Number(slider.min) || 0;
    const max = Number(slider.max) || 100;
    const val = Number(slider.value);
    const pct = max > min ? clamp(((val - min) / (max - min)) * 100, 0, 100) : 0;
    slider.style.setProperty("--cdx-ds-slider-pct", `${pct.toFixed(2)}%`);
  };

  const syncRadiogroup = (group, activeValue, disabled = false) => {
    if (!group) return;
    group.dataset.value = activeValue;
    group.querySelectorAll('[role="radio"]').forEach((btn) => {
      const checked = btn.dataset.value === activeValue;
      btn.setAttribute("aria-checked", String(checked));
      btn.disabled = disabled;
      btn.tabIndex = !disabled && checked ? 0 : -1;
    });
  };

  const updateThemeBadge = (overlay) => {
    const badge = (overlay || document).querySelector("#codex-ds-theme-badge");
    if (!badge) return;
    const isLight = isLightThemeProfile();
    const themeName = THEME.name || (isLight ? "日间主题" : "夜间主题");
    badge.innerHTML = `${isLight ? SUN_ICON_SVG : MOON_ICON_SVG}<span>${isLight ? "日间" : "夜间"}</span>`;
    badge.title = `当前仅调整「${themeName}」参数`;
  };

  const renderWallpaperSettingsModal = () => {
    const shell = document.documentElement?.getAttribute(SHELL_ATTR) || resolvedShell();
    const overlay = document.createElement("div");
    overlay.id = POPOVER_OVERLAY_ID;
    overlay.className = "codex-ds-overlay";
    overlay.setAttribute("data-dream-shell", shell);
    overlay.setAttribute("data-dream-wallpaper", wallpaperEnabled ? "on" : "off");
    overlay.setAttribute("data-open", "false");
    overlay.setAttribute("aria-hidden", "true");
    overlay.inert = true;
    overlay.innerHTML = `
      <div id="${POPOVER_ID}" class="codex-ds-popover codex-ds-wp-popover" role="dialog" aria-labelledby="codex-ds-wp-title" tabindex="-1">
        <div class="codex-ds-wp-header">
          <span class="codex-ds-wp-title-group">
            <span class="codex-ds-wp-title" id="codex-ds-wp-title">壁纸设置</span>
            <span class="codex-ds-theme-badge" id="codex-ds-theme-badge"></span>
          </span>
          <button type="button" class="codex-ds-close-btn" id="codex-ds-close-btn" aria-label="关闭壁纸设置"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
        </div>
        <div class="codex-ds-wp-master">
          <div class="codex-ds-switch-row">
            <div class="codex-ds-switch-meta">
              <label for="codex-ds-wp-enabled">启用壁纸</label>
              <span class="codex-ds-switch-desc">关闭后恢复 Codex 原生界面，保留参数与扩展功能</span>
            </div>
            <button type="button" id="codex-ds-wp-enabled" class="codex-ds-switch" role="switch" aria-checked="${wallpaperEnabled}" data-pending="false" aria-label="启用壁纸"></button>
          </div>
        </div>
        <div class="codex-ds-wp-body" id="codex-ds-wp-body" data-disabled="${!wallpaperEnabled}"></div>
        <div class="codex-ds-wp-footer">
          <span class="codex-ds-save-status" id="codex-ds-save-status" role="status" aria-live="polite" data-state="idle">${defaultIdleStatusText()}</span>
          <button type="button" class="codex-ds-reset-btn" id="codex-ds-reset-btn"${wallpaperEnabled ? "" : " disabled"}>恢复默认</button>
        </div>
      </div>`;
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) toggleWallpaperSettingsModal(false);
    });
    overlay.querySelector("#codex-ds-close-btn").addEventListener("click", () => toggleWallpaperSettingsModal(false));
    overlay.querySelector("#codex-ds-wp-enabled").addEventListener("click", (event) => {
      event.stopPropagation();
      setWallpaperEnabled(!wallpaperEnabled);
    });
    overlay.querySelector("#codex-ds-reset-btn").addEventListener("click", () => {
      if (!wallpaperEnabled) return;
      const resetValues = getThemeDefaultSettings();
      for (const key of THEME_PROFILE_KEYS) wpSettings[key] = resetValues[key];
      saveWallpaperSettings(wpSettings, true);
      flushWallpaperSettings();
      updateWallpaperSettingsContent();
      document.getElementById("codex-ds-reset-btn")?.focus({ preventScroll: true });
    });
    updateThemeBadge(overlay);
    return overlay;
  };

  const bindRadiogroup = (group, onSelect) => {
    const selectButton = (btn, moveFocus = false) => {
      if (!wallpaperEnabled || !btn || btn.disabled || !group.contains(btn)) return;
      const val = btn.dataset.value;
      if (!val || group.dataset.value === val) return;
      syncRadiogroup(group, val, !wallpaperEnabled);
      if (moveFocus) btn.focus({ preventScroll: true });
      onSelect(val);
    };
    group.addEventListener("click", (event) => {
      const btn = event.target.closest('[role="radio"]');
      if (btn) selectButton(btn, false);
    });
    group.addEventListener("keydown", (event) => {
      if (!wallpaperEnabled) return;
      const buttons = [...group.querySelectorAll('[role="radio"]:not(:disabled)')];
      const idx = buttons.indexOf(document.activeElement);
      if (idx < 0) return;
      let nextIdx = -1;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") nextIdx = (idx + 1) % buttons.length;
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") nextIdx = (idx - 1 + buttons.length) % buttons.length;
      else if (event.key === "Home") nextIdx = 0;
      else if (event.key === "End") nextIdx = buttons.length - 1;
      if (nextIdx >= 0) {
        event.preventDefault();
        selectButton(buttons[nextIdx], true);
      }
    });
  };

  const updateWallpaperSettingsContent = () => {
    const overlay = document.getElementById(POPOVER_OVERLAY_ID);
    const body = document.getElementById("codex-ds-wp-body");
    if (!overlay || !body) return;
    const shell = document.documentElement?.getAttribute(SHELL_ATTR) || resolvedShell();
    overlay.setAttribute("data-dream-shell", shell);
    overlay.setAttribute("data-dream-wallpaper", wallpaperEnabled ? "on" : "off");
    updateThemeBadge(overlay);

    const masterSwitch = overlay.querySelector("#codex-ds-wp-enabled");
    if (masterSwitch) masterSwitch.setAttribute("aria-checked", String(wallpaperEnabled));
    const resetBtn = overlay.querySelector("#codex-ds-reset-btn");
    if (resetBtn) resetBtn.disabled = !wallpaperEnabled;
    body.setAttribute("data-disabled", String(!wallpaperEnabled));
    renderSaveStatusUi();

    const defaults = getThemeDefaultSettings();
    const sliders = [
      { key: "surfaceTransparency", label: "底纱浓度", min: 0, max: 75, unit: "%" },
      { key: "backgroundBrightness", label: "壁纸亮度", min: 40, max: 160, unit: "%" },
    ];
    if (body.childElementCount) {
      for (const { key, min, max, unit } of sliders) {
        const raw = Number(wpSettings[key]);
        const value = Number.isFinite(raw) ? clamp(raw, min, max) : defaults[key];
        const slider = body.querySelector(`#codex-ds-${key}`);
        if (slider) {
          slider.value = String(value);
          slider.disabled = !wallpaperEnabled;
          syncSliderFill(slider);
        }
        const output = body.querySelector(`#codex-ds-val-${key}`);
        const label = `${value}${unit}`;
        if (output && output.textContent !== label) output.textContent = label;
      }
      syncRadiogroup(body.querySelector("#codex-ds-maskTone"), wpSettings.maskTone || "theme", !wallpaperEnabled);
      syncRadiogroup(body.querySelector("#codex-ds-fit"), wpSettings.objectFit || "cover", !wallpaperEnabled);
      const glowBtn = body.querySelector("#codex-ds-textGlow");
      if (glowBtn) {
        glowBtn.setAttribute("aria-checked", String(wpSettings.textGlow !== false));
        glowBtn.disabled = !wallpaperEnabled;
      }
      return;
    }

    body.innerHTML = `
      <section class="codex-ds-section" aria-label="画面与阅读">
        <div class="codex-ds-section-title">画面与阅读</div>
        ${sliders.map(({ key, label, min, max, unit }) => {
          const raw = Number(wpSettings[key]);
          const value = Number.isFinite(raw) ? clamp(raw, min, max) : defaults[key];
          return `<div class="codex-ds-setting"><label for="codex-ds-${key}">${label}</label><output id="codex-ds-val-${key}" for="codex-ds-${key}" data-reset-key="${key}" title="双击恢复该项默认值">${value}${unit}</output><input id="codex-ds-${key}" class="codex-ds-range" type="range" min="${min}" max="${max}" value="${value}" step="1" data-key="${key}" data-unit="${unit}"${wallpaperEnabled ? "" : " disabled"}></div>`;
        }).join("")}
        <div class="codex-ds-field">
          <span class="codex-ds-field-label" id="codex-ds-maskTone-label">底纱色调</span>
          <div class="codex-ds-segmented" id="codex-ds-maskTone" role="radiogroup" aria-labelledby="codex-ds-maskTone-label">
            ${MASK_TONE_OPTIONS.map((o) => `<button type="button" class="codex-ds-seg-btn" role="radio" data-value="${o.value}" aria-checked="false" tabindex="-1" title="${o.title}"><span class="codex-ds-swatch" style="background:${o.swatch}"></span><span>${o.label}</span></button>`).join("")}
          </div>
        </div>
      </section>
      <hr class="codex-ds-divider">
      <section class="codex-ds-section" aria-label="外观与显示">
        <div class="codex-ds-section-title">外观与显示</div>
        <div class="codex-ds-field">
          <span class="codex-ds-field-label" id="codex-ds-fit-label">适配方式</span>
          <div class="codex-ds-segmented" id="codex-ds-fit" role="radiogroup" aria-labelledby="codex-ds-fit-label">
            ${OBJECT_FIT_OPTIONS.map((o) => `<button type="button" class="codex-ds-seg-btn" role="radio" data-value="${o.value}" aria-checked="false" tabindex="-1" title="${o.title}">${o.label}</button>`).join("")}
          </div>
        </div>
        <div class="codex-ds-switch-row">
          <div class="codex-ds-switch-meta">
            <label for="codex-ds-textGlow">字体发光</label>
            <span class="codex-ds-switch-desc">微距字缘衬托，改善复杂画面可读性</span>
          </div>
          <button type="button" id="codex-ds-textGlow" class="codex-ds-switch" role="switch" aria-checked="${wpSettings.textGlow !== false}" aria-label="字体发光"${wallpaperEnabled ? "" : " disabled"}></button>
        </div>
      </section>`;

    body.querySelectorAll(".codex-ds-range").forEach((slider) => {
      syncSliderFill(slider);
      slider.addEventListener("input", () => {
        if (!wallpaperEnabled) return;
        wpSettings[slider.dataset.key] = Number(slider.value);
        syncSliderFill(slider);
        const output = body.querySelector(`#codex-ds-val-${slider.dataset.key}`);
        const label = `${slider.value}${slider.dataset.unit}`;
        if (output && output.textContent !== label) output.textContent = label;
        scheduleWallpaperSettings();
      });
      slider.addEventListener("change", () => {
        if (!wallpaperEnabled) return;
        flushWallpaperSettings();
        saveWallpaperSettings(wpSettings, true);
      });
    });

    // 双击单项读数可快速恢复当前主题该项默认值。
    body.querySelectorAll("output[data-reset-key]").forEach((out) => {
      out.addEventListener("dblclick", () => {
        if (!wallpaperEnabled) return;
        const key = out.dataset.resetKey;
        const resetVal = getThemeDefaultSettings()[key];
        if (typeof resetVal !== "number") return;
        wpSettings[key] = resetVal;
        flushWallpaperSettings();
        saveWallpaperSettings(wpSettings, true);
        updateWallpaperSettingsContent();
      });
    });

    const maskGroup = body.querySelector("#codex-ds-maskTone");
    syncRadiogroup(maskGroup, wpSettings.maskTone || "theme", !wallpaperEnabled);
    bindRadiogroup(maskGroup, (val) => {
      wpSettings.maskTone = val;
      flushWallpaperSettings();
      saveWallpaperSettings(wpSettings, true);
    });

    const fitGroup = body.querySelector("#codex-ds-fit");
    syncRadiogroup(fitGroup, wpSettings.objectFit || "cover", !wallpaperEnabled);
    bindRadiogroup(fitGroup, (val) => {
      wpSettings.objectFit = val;
      flushWallpaperSettings();
      saveWallpaperSettings(wpSettings, true);
    });

    body.querySelector("#codex-ds-textGlow").addEventListener("click", (event) => {
      if (!wallpaperEnabled) return;
      wpSettings.textGlow = wpSettings.textGlow === false;
      event.currentTarget.setAttribute("aria-checked", String(wpSettings.textGlow));
      flushWallpaperSettings();
      saveWallpaperSettings(wpSettings, true);
    });
  };

  const toggleWallpaperSettingsModal = (forceOpen) => {
    if (!isAlive()) return;
    let overlay = document.getElementById(POPOVER_OVERLAY_ID);
    if (!overlay) {
      overlay = renderWallpaperSettingsModal();
      document.body.appendChild(overlay);
    }
    const wasOpen = overlay.getAttribute("data-open") === "true";
    const willOpen = typeof forceOpen === "boolean" ? forceOpen : !wasOpen;
    if (willOpen && !wasOpen) {
      wallpaperModalReturnFocus = document.activeElement;
      toolbarManager?.closePopovers?.("wallpaper-popover");
    }
    overlay.setAttribute("data-open", String(willOpen));
    overlay.inert = !willOpen;
    overlay.setAttribute("aria-hidden", String(!willOpen));
    setModalListeners(willOpen);
    const trigger = document.getElementById(WP_TRIGGER_ID);
    trigger?.setAttribute("aria-expanded", String(willOpen));
    wallpaperItemHandle?.update?.();
    if (willOpen) {
      updateWallpaperSettingsContent();
      positionWallpaperPopover();
      const focusDialog = () => {
        if (isAlive() && overlay.isConnected && overlay.getAttribute("data-open") === "true") {
          positionWallpaperPopover();
          overlay.querySelector("#codex-ds-close-btn")?.focus({ preventScroll: true });
        }
      };
      focusDialog();
      requestAnimationFrame(focusDialog);
    } else {
      if (wallpaperSettingsFrame !== null && wallpaperEnabled) {
        flushWallpaperSettings();
        saveWallpaperSettings(wpSettings, true);
      }
      const fallbackTrigger = (trigger && trigger.offsetWidth > 0)
        ? trigger
        : document.getElementById(OVERFLOW_BTN_ID);
      const restore = wallpaperModalReturnFocus?.isConnected && wallpaperModalReturnFocus !== document.body
        ? wallpaperModalReturnFocus : fallbackTrigger;
      wallpaperModalReturnFocus = null;
      restore?.focus?.({ preventScroll: true });
    }
  };

  // --- 根状态协调、本地对端即时切换与增量热更 API（Contract 2 + R-1..R-5 + Wallpaper OFF 韧性） ---
  const shouldAutoFollowCodex = () => THEME.autoMode === "codex" && wpSettings?.autoAppearance !== false;

  const findPeerThemeForShell = (targetShell) => {
    if (targetShell !== "light" && targetShell !== "dark") return null;
    const activeId = currentThemeId();
    let fallback = null;
    for (const entry of getPeerThemes().values()) {
      if (!entry || entry.appearance !== targetShell) continue;
      // 壁纸关闭态无需 4K 图缓存即可同步日/夜主题元数据与浮窗参数配置。
      if (wallpaperEnabled && (!entry.artKey || !hasArtKey(entry.artKey))) continue;
      if (entry.id !== activeId) return entry;
      fallback = entry;
    }
    return fallback;
  };

  const activateThemeInMemory = (nextTheme, nextArtEntry, { clearPendingOverride = false } = {}) => {
    THEME = { ...nextTheme, wallpaperEnabled: wallpaperPreference.current().enabled };
    ART = THEME.art && typeof THEME.art === "object" ? THEME.art : {};
    ART_METADATA = THEME.artMetadata && typeof THEME.artMetadata === "object" ? THEME.artMetadata : null;
    COMPOSER_BORDER_BRIDGES = Array.isArray(THEME.composerBorderBridges)
      ? THEME.composerBorderBridges.map((property) => ({ property, variable: `--ds-community-composer-${property}` }))
      : [];
    const nextId = currentThemeId();
    if (typeof THEME.wallpaperEnabled === "boolean") {
      wallpaperEnabled = THEME.wallpaperEnabled;
      persistWallpaperEnabledToLocal(wallpaperEnabled);
      if (wallpaperEnabled) { cancelIdleOffEvictTimer(); delete getArtCache().offUntil; }
      else scheduleIdleOffEvict();
    }
    if (nextArtEntry) {
      currentArtKey = typeof THEME.artKey === "string" ? THEME.artKey : currentArtKey;
      artBlob = nextArtEntry.blob;
      artUrl = nextArtEntry.url;
    } else if (typeof THEME.artKey === "string" && THEME.artKey !== currentArtKey) {
      currentArtKey = THEME.artKey;
      const cached = currentArtKey && hasArtKey(currentArtKey) ? resolveArtEntry(currentArtKey, null) : null;
      artBlob = cached?.blob ?? null;
      artUrl = cached?.url ?? "";
    }
    artAnalysis = currentArtKey ? analysisCache.get(currentArtKey) ?? null : null;
    wpSettings = loadWpSettingsForTheme();
    if (typeof THEME.autoAppearance === "boolean") {
      wpSettings.autoAppearance = THEME.autoAppearance;
    }
    registerPeerTheme(THEME);

    const state = window[STATE_KEY];
    if (state) {
      state.themeId = nextId;
      state.wallpaperEnabled = wallpaperEnabled;
      state.artKey = currentArtKey;
      state.artUrl = artUrl;
      state.revision = currentPayloadRevision;
      state.styleRevision = currentStyleRevision;
      state.selectorsSchema = SELECTOR_CONTRACT.schema;
      state.analysis = artAnalysis;
      state.artMetadata = ART_METADATA;
      if (clearPendingOverride) {
        delete state.pendingShellOverride;
        state.systemAppearance = (THEME.systemAppearance === "dark" || THEME.systemAppearance === "light")
          ? THEME.systemAppearance : null;
      } else if (THEME.systemAppearance === "dark" || THEME.systemAppearance === "light") {
        state.systemAppearance = THEME.systemAppearance;
      }
    }
    if (clearPendingOverride) {
      lastReportedShell = (THEME.appearance === "light" || THEME.appearance === "dark")
        ? THEME.appearance : detectShellAppearance();
    }
  };

  const trySwitchToPeerThemeLocally = (targetShell) => {
    if (window[DISABLED_KEY] || !shouldAutoFollowCodex()) return false;
    if (targetShell !== "light" && targetShell !== "dark") return false;
    if (THEME.appearance === targetShell) return false;
    const peer = findPeerThemeForShell(targetShell);
    if (!peer) return false;
    const peerArtEntry = peer.artKey && hasArtKey(peer.artKey) ? resolveArtEntry(peer.artKey, null) : null;
    if (wallpaperEnabled && !peerArtEntry) return false;
    const nextTheme = {
      ...peer,
      wallpaperEnabled,
      autoMode: THEME.autoMode,
      autoAppearance: THEME.autoAppearance,
      templateRevision: THEME.templateRevision,
      systemAppearance: THEME.systemAppearance,
    };
    activateThemeInMemory(nextTheme, peerArtEntry, { clearPendingOverride: false });
    metrics.localPeerSwitches += 1;
    return true;
  };

  const preloadArt = (key, mime, base64, peerThemeMeta = null) => {
    if (!isAlive()) return false;
    if (window[DISABLED_KEY]) return false;
    try {
      let artEntry = null;
      if (typeof key === "string" && key) {
        if (wallpaperEnabled && wallpaperPreference.current().enabled && typeof base64 === "string" && base64.length > 0) {
          artEntry = storeArtInCache(key, mime || "image/webp", base64);
        } else if (hasArtKey(key)) {
          artEntry = resolveArtEntry(key, null);
        }
      }
      const artReady = Boolean(artEntry);
      let metaStored = false;
      if (peerThemeMeta && typeof peerThemeMeta === "object") {
        const normalizedMeta = (!peerThemeMeta.artKey && typeof key === "string" && key)
          ? { ...peerThemeMeta, artKey: key } : peerThemeMeta;
        metaStored = registerPeerTheme(normalizedMeta);
        if (metaStored && (!wallpaperEnabled || artReady || (normalizedMeta.artKey && hasArtKey(normalizedMeta.artKey))) && shouldAutoFollowCodex()) {
          const liveShell = detectShellAppearance();
          if (liveShell && liveShell !== THEME.appearance && normalizedMeta.appearance === liveShell) {
            if (trySwitchToPeerThemeLocally(liveShell)) {
              ensure({ root: true });
              if (isPopoverOpen()) updateWallpaperSettingsContent();
            }
          }
        }
      }
      // 懒水合当前主题壁纸：冷启 OFF 后首次开启或 60s 闲置回收后重开，Watcher 下发原图即刻绘制。
      if (
        artEntry &&
        wallpaperEnabled &&
        key &&
        (key === currentArtKey || !currentArtKey || peerThemeMeta?.id === currentThemeId())
      ) {
        currentArtKey = key;
        artBlob = artEntry.blob;
        artUrl = artEntry.url;
        if (window[STATE_KEY]) {
          window[STATE_KEY].artKey = currentArtKey;
          window[STATE_KEY].artUrl = artUrl;
        }
        ensure({ root: true });
      }
      return artReady || metaStored;
    } catch {
      return false;
    }
  };

  const applyRootState = (root, preferredShell = null, pageType = detectPageType()) => {
    metrics.rootPasses += 1;
    ensureStyle();
    // R-1: 先上报外观变化，绝不先同步属性吞掉初始错位。
    notifyAppearanceChangeIfNeeded({ preferredShell });
    const liveShell = (preferredShell === "light" || preferredShell === "dark")
      ? preferredShell : resolvedShell();
    let peerSwitched = false;
    if (shouldAutoFollowCodex() && liveShell && THEME.appearance !== liveShell) {
      peerSwitched = trySwitchToPeerThemeLocally(liveShell);
    }
    const shell = (preferredShell === "light" || preferredShell === "dark")
      ? preferredShell : resolvedShell();
    // R-2: autoMode === "codex" 时绝不反向写回 Codex 原生 <html> 外观属性。
    if (
      THEME.autoMode !== "codex" && (
        (THEME.autoMode === "system" && THEME.autoAppearance === true && wpSettings.autoAppearance) ||
        (!wpSettings.autoAppearance && (THEME.appearance === "light" || THEME.appearance === "dark"))
      )
    ) {
      syncNativeShellAttributes(root, shell);
    }
    setAttribute(root, "data-dream-skin", "active");
    setAttribute(root, SHELL_ATTR, shell);
    setAttribute(root, "data-dream-wallpaper", wallpaperEnabled ? "on" : "off");
    if (pageType !== currentPageType) {
      currentPageType = pageType;
      metrics.pageTypeChanges += 1;
    }
    if (window[STATE_KEY]?.installToken === installToken) {
      window[STATE_KEY].pageType = currentPageType;
      window[STATE_KEY].wallpaperEnabled = wallpaperEnabled;
    }
    setAttribute(root, "data-dream-page", currentPageType);
    setAttribute(root, "data-dream-surface", getSurfaceCategory(currentPageType));
    const route = currentPageType === "chat" ? "thread" : currentPageType;
    setAttribute(root, "data-dream-route", route);
    if (wallpaperEnabled && artUrl) {
      setStyleProperty(root, "--dream-skin-art", `url("${artUrl}")`);
    }
    applyTheme(root, shell);
    applyArtMetadata(root);
    if (document.body) applyWallpaperSettings(wpSettings);
    if (peerSwitched && isPopoverOpen()) {
      updateWallpaperSettingsContent();
    }

    const pending = window.__CODEX_DREAM_SKIN_HOTSWAP_PENDING__;
    if (pending) {
      delete window.__CODEX_DREAM_SKIN_HOTSWAP_PENDING__;
      // 仅回收非 LRU 缓存管理的旧临时 ObjectURL，避免误回收热缓存壁纸。
      const cachedUrls = new Set([...getArtCache().values()].map((e) => e.url));
      if (pending.oldArtUrl && pending.oldArtUrl !== artUrl && !cachedUrls.has(pending.oldArtUrl)) {
        setTimeout(() => { try { URL.revokeObjectURL(pending.oldArtUrl); } catch {} }, 500);
      }
    }
    return shell;
  };

  // 闭包级异步资源自毁回收：无论 cleanup 被早退/抛错，还是 STATE_KEY 被外部热替换，均可 100% 清除本闭包全部观察者、定时器与事件监听，绝不污染新实例。
  const teardownLocalRuntime = () => {
    disposedSelf = true;
    unbindPickerTriggerHover();
    pendingVideo?.abort();
    try { rootObserver?.disconnect(); } catch {}
    try { partObserver?.disconnect(); } catch {}
    if (safetyTimer) { clearInterval(safetyTimer); safetyTimer = null; }
    if (scheduler.timeout) { clearTimeout(scheduler.timeout); scheduler.timeout = null; }
    if (analysisTimer) { clearTimeout(analysisTimer); analysisTimer = null; }
    try { cancelIdleOffEvictTimer(); } catch {}
    try { clearAllPendingSaveAcks(); } catch {}
    if (wallpaperSettingsFrame !== null) {
      cancelAnimationFrame(wallpaperSettingsFrame);
      wallpaperSettingsFrame = null;
    }
    try { setModalListeners(false); } catch {}
    if (toolbarManager) {
      try { toolbarManager.dispose(); } catch {}
      toolbarManager = null;
    }
    if (bodyReadyHandler && typeof document.removeEventListener === "function") {
      try { document.removeEventListener("DOMContentLoaded", bodyReadyHandler); } catch {}
      bodyReadyHandler = null;
    }
    if (mediaHandler && mediaQuery) {
      try { mediaQuery.removeEventListener("change", mediaHandler); } catch {}
      mediaHandler = null;
    }
    if (navigationHandler && navigationApi) {
      try { navigationApi.removeEventListener("navigate", navigationHandler); } catch {}
      navigationHandler = null;
    }
    if (popstateHandler) {
      try { window.removeEventListener("popstate", popstateHandler); } catch {}
      popstateHandler = null;
    }
    if (hashchangeHandler) {
      try { window.removeEventListener("hashchange", hashchangeHandler); } catch {}
      hashchangeHandler = null;
    }
    if (unsubscribeThemeVariant) {
      try { unsubscribeThemeVariant(); } catch {}
      unsubscribeThemeVariant = null;
    }
    if (visibilitySyncHandler) {
      try { document.removeEventListener("visibilitychange", visibilitySyncHandler); } catch {}
      visibilitySyncHandler = null;
    }
    if (videoVisibilityHandler) {
      try { document.removeEventListener("visibilitychange", videoVisibilityHandler); } catch {}
      videoVisibilityHandler = null;
    }
    if (nativePickerPointerHandler) {
      try { document.removeEventListener("pointerdown", nativePickerPointerHandler); } catch {}
      try { document.removeEventListener("focusin", nativePickerPointerHandler); } catch {}
      nativePickerPointerHandler = null;
    }
    if (localHostStatusHandler) {
      try { window.removeEventListener("message", localHostStatusHandler); } catch {}
      localHostStatusHandler = null;
    }
    if (pageUnloadHandler) {
      try { window.removeEventListener("beforeunload", pageUnloadHandler); } catch {}
      try { window.removeEventListener("pagehide", pageUnloadHandler); } catch {}
      pageUnloadHandler = null;
    }
    if (pageShowHandler) {
      try { window.removeEventListener("pageshow", pageShowHandler); } catch {}
      pageShowHandler = null;
    }
  };

  const guardAliveOrTeardown = () => {
    if (isAlive()) return true;
    teardownLocalRuntime();
    return false;
  };

  const ensure = ({ root: rootPass = true, scope: scopePass = false, parts: partPass = false, preferredShell = null } = {}) => {
    if (!guardAliveOrTeardown()) return;
    const root = document.documentElement;
    if (!root) return;
    metrics.ensureCalls += 1;
    const previousQueryCache = queryCache;
    queryCache = new Map();
    try {
      const pageType = rootPass || partPass || scopePass ? detectPageType() : currentPageType;
      if (rootPass) applyRootState(root, preferredShell, pageType);
      if (partPass) {
        refreshParts(pageType);
        installWallpaperEngineEntry();
        isolatePicker(bindPickerTriggerHover);
      }
      if (scopePass) refreshScope(pageType);
    } finally {
      queryCache = previousQueryCache;
    }
  };

  const scheduleArtAnalysisIfNeeded = () => {
    if (!needsArtAnalysis()) return;
    analyzeArt().then((analysis) => {
      const state = window[STATE_KEY];
      if (!analysis || !isAlive()) return;
      artAnalysis = analysis;
      state.analysis = analysis;
      if (currentArtKey) {
        analysisCache.set(currentArtKey, analysis);
        while (analysisCache.size > 8) analysisCache.delete(analysisCache.keys().next().value);
      }
      ensure({ root: true });
    }).catch(() => {});
  };

  const syncPreferences = (themeId, prefs) => {
    if (!isAlive()) return false;
    if (window[DISABLED_KEY] || typeof themeId !== "string" || !themeId || !prefs || typeof prefs !== "object") {
      return false;
    }
    metrics.syncPrefHits += 1;
    const activeId = currentThemeId();
    const base = themeId === activeId ? wpSettings : getThemeDefaultSettings();
    const clean = sanitizeWallpaperSettings(base, prefs);
    // 同步来自 Host 的外部偏好时绝不回发 __CODEX_DREAM_SKIN_SAVE_THEME_PREF__。
    saveWallpaperSettings(clean, false, themeId);
    if (themeId === activeId) {
      wpSettings = clean;
      applyWallpaperSettings(wpSettings);
      if (isPopoverOpen()) updateWallpaperSettingsContent();
    }
    return true;
  };

  const applyUpdate = (patch) => {
    if (!isAlive()) {
      return { ok: false, needsFullReinstall: true, reason: "inactive" };
    }
    if (!patch || typeof patch !== "object" || !patch.theme || typeof patch.theme !== "object") {
      return { ok: false, needsFullReinstall: true, reason: "invalid-patch" };
    }
    const nextTheme = patch.theme;
    if (TEMPLATE_REVISION && nextTheme.templateRevision && nextTheme.templateRevision !== TEMPLATE_REVISION) {
      return { ok: false, needsFullReinstall: true, reason: "template-mismatch" };
    }
    const nextWallpaperEnabled = wallpaperPreference.current().enabled;
    const nextArtKey = typeof nextTheme.artKey === "string" ? nextTheme.artKey : "";
    let nextArtEntry = null;
    if (nextWallpaperEnabled && typeof patch.artDataUrl === "string" && patch.artDataUrl.length > 0) {
      nextArtEntry = resolveArtEntry(nextArtKey, patch.artDataUrl);
    } else if (nextArtKey) {
      if (hasArtKey(nextArtKey)) {
        nextArtEntry = resolveArtEntry(nextArtKey, null);
      } else if (nextWallpaperEnabled) {
        // 仅当壁纸处于开启态且缺失缓存时返回 art-cache-miss；壁纸关闭态显式允许 artDataUrl: null，杜绝重注入死循环。
        return { ok: false, needsFullReinstall: true, reason: "art-cache-miss" };
      }
    }
    try {
      const cssChanged = typeof patch.cssText === "string" && patch.cssText !== activeCssText;
      if (cssChanged) replaceStyleInPlace(patch.cssText);
      if (typeof patch.styleRevision === "string" && patch.styleRevision) {
        currentStyleRevision = patch.styleRevision.endsWith(STYLE_REVISION_SUFFIX)
          ? patch.styleRevision : patch.styleRevision + STYLE_REVISION_SUFFIX;
      }
      if (typeof patch.payloadRevision === "string" && patch.payloadRevision) {
        currentPayloadRevision = patch.payloadRevision;
      }
      const selectorsChanged = Boolean(patch.selectorContract && Array.isArray(patch.selectorContract.selectors));
      if (selectorsChanged) {
        SELECTOR_CONTRACT = patch.selectorContract;
        selectorByKey = new Map(SELECTOR_CONTRACT.selectors.map((entry) => [entry.key, entry]));
      }

      // 幂等判定：若本地对端切换已将同主题同画质完整生效，仅对齐元信息与 revision，0 次冗余 DOM/样式写入。
      const prevId = currentThemeId();
      const prevArtKey = currentArtKey;
      const prevWallpaperEnabled = wallpaperEnabled;
      const prevColorsJson = JSON.stringify(THEME.colors || null);
      const prevPrefsJson = JSON.stringify(THEME.userPreferences || null);
      const prevAutoMode = THEME.autoMode;
      const prevAutoAppearance = THEME.autoAppearance;

      activateThemeInMemory(nextTheme, nextArtEntry, { clearPendingOverride: true });
      metrics.applyUpdateHits += 1;

      const root = document.documentElement;
      const expectedShell = resolvedShell();
      const expectedWpAttr = wallpaperEnabled ? "on" : "off";
      const layerStateOk = wallpaperEnabled
        ? Boolean(document.getElementById(WP_LAYER_ID))
        : !document.getElementById(WP_LAYER_ID);
      const alreadySynced =
        !cssChanged &&
        !selectorsChanged &&
        prevId === currentThemeId() &&
        prevArtKey === currentArtKey &&
        prevWallpaperEnabled === wallpaperEnabled &&
        prevColorsJson === JSON.stringify(THEME.colors || null) &&
        prevPrefsJson === JSON.stringify(THEME.userPreferences || null) &&
        prevAutoMode === THEME.autoMode &&
        prevAutoAppearance === THEME.autoAppearance &&
        root?.getAttribute("data-dream-skin") === "active" &&
        root?.getAttribute(SHELL_ATTR) === expectedShell &&
        root?.getAttribute("data-dream-wallpaper") === expectedWpAttr &&
        layerStateOk;

      if (!alreadySynced) {
        // 仅更新变更的根 CSS 变量与背景，不销毁弹窗/菜单/监听器，零打断 Codex 原生动效。
        ensure({ root: true });
        if (isPopoverOpen()) updateWallpaperSettingsContent();
      }
      scheduleArtAnalysisIfNeeded();
      return { ok: true };
    } catch (error) {
      return { ok: false, needsFullReinstall: true, reason: error?.message || "apply-update-error" };
    }
  };

  const getToolbarState = () => ({
    slot: toolbarManager?.getSlot?.() ?? "none",
    density: toolbarManager?.getDensity?.() ?? "full",
    theme: toolbarManager?.getTheme?.() ?? resolvedShell(),
    mounted: Boolean(document.getElementById(TOOLBAR_ID)?.isConnected),
  });

  const getPageState = () => ({
    pageType: currentPageType,
    surfaceCategory: getSurfaceCategory(currentPageType),
    scope: window[STATE_KEY]?.scope ?? null,
    wallpaperSurfaceAllowed: isWallpaperSurfacePage(currentPageType),
  });

  const getDiagnostics = () => ({
    version: VERSION,
    themeId: currentThemeId(),
    wallpaperEnabled,
    pageType: currentPageType,
    toolbarSlot: toolbarManager?.getSlot?.() ?? "none",
    toolbarDensity: toolbarManager?.getDensity?.() ?? "full",
    styleRevision: currentStyleRevision,
    payloadRevision: currentPayloadRevision,
    templateRevision: TEMPLATE_REVISION,
    scope: window[STATE_KEY]?.scope ?? null,
    metrics: { ...metrics },
    artCacheKeys: [...getArtCache().keys()],
    peerThemeIds: [...getPeerThemes().keys()],
    lastReportedShell,
    lastSaveAck,
    subscribedToThemeVariant: Boolean(unsubscribeThemeVariant),
    pickerMounted: Boolean(document.getElementById(EXTENSION_ID)),
    modalOpen: isPopoverOpen(),
    staticArtComposite: Boolean(metrics.staticArtComposite),
  });

  // --- 完整清理与热切换资源管理（0 残留 observer / listener / timer / Blob / DOM / global） ---
  const cleanup = (options = {}) => {
    clearLossPaint();
    paintRecipe = null;
    const isHotSwap = options?.hotSwap === true;
    const state = window[STATE_KEY];
    const isActiveOwner = state?.installToken === installToken;
    pageUnloading = false;
    try {
      if (isActiveOwner) {
        window.__CODEX_DREAM_SKIN_PAGE_UNLOADING__ = false;
        if (isHotSwap) {
          window.__CODEX_DREAM_SKIN_HOTSWAP_MODAL_OPEN__ = isPopoverOpen();
        } else {
          delete window.__CODEX_DREAM_SKIN_HOTSWAP_MODAL_OPEN__;
        }
        try { cleanupNativeModelPicker({ hotSwap: isHotSwap }); } catch {}
        try { cleanupWallpaperEngine(isHotSwap); } catch {}
        try { teardownVideoBackground(); } catch {}

        if (!isHotSwap) {
          const pending = window.__CODEX_DREAM_SKIN_HOTSWAP_PENDING__;
          if (pending) {
            delete window.__CODEX_DREAM_SKIN_HOTSWAP_PENDING__;
            if (pending.oldArtUrl) { try { URL.revokeObjectURL(pending.oldArtUrl); } catch {} }
          }
          // 完全卸载时释放全部 LRU 4K Blob URL 与缓存。
          const cache = window[ART_CACHE_KEY];
          if (cache instanceof Map) {
            for (const entry of cache.values()) {
              if (entry?.url) { try { URL.revokeObjectURL(entry.url); } catch {} }
            }
            cache.clear();
          }
          delete window[ART_CACHE_KEY];
          const peerThemes = window[PEER_THEMES_KEY];
          if (peerThemes instanceof Map) peerThemes.clear();
          delete window[PEER_THEMES_KEY];
          delete window[ANALYSIS_CACHE_KEY];
          delete window[TOOLBAR_GLOBAL_KEY];
          window[DISABLED_KEY] = true;

          const root = document.documentElement;
          for (const name of ROOT_ATTRS) root?.removeAttribute(name);
          for (const attr of [...(root?.attributes || [])]) {
            if (attr.name.startsWith("data-dream-")) root.removeAttribute(attr.name);
          }
          for (const prop of Array.from(root?.style ?? [])) {
            if (prop.startsWith("--dream-") || prop.startsWith("--ds-")) root.style.removeProperty(prop);
          }
          removeParts();

          if (styleSheet) {
            try {
              document.adoptedStyleSheets = [...document.adoptedStyleSheets].filter((s) => s !== styleSheet);
            } catch {}
            styleRegistry.delete(styleSheet);
          }
          styleNode?.remove();
          if (document.getElementById(STYLE_ID) === styleNode) document.getElementById(STYLE_ID)?.remove();
          if (styleRegistry.size === 0) delete window[STYLE_REGISTRY_KEY];
        } else {
          const prevPending = window.__CODEX_DREAM_SKIN_HOTSWAP_PENDING__;
          if (prevPending?.oldArtUrl && prevPending.oldArtUrl !== artUrl) {
            const cachedUrls = new Set([...getArtCache().values()].map((e) => e.url));
            if (!cachedUrls.has(prevPending.oldArtUrl)) {
              try { URL.revokeObjectURL(prevPending.oldArtUrl); } catch {}
            }
          }
          window.__CODEX_DREAM_SKIN_HOTSWAP_PENDING__ = {
            oldSheet: styleSheet,
            oldArtUrl: artUrl,
            oldStyleNode: styleNode,
          };
        }

        delete window[STATE_KEY];
      }
    } finally {
      // 无条件断开本闭包所有观察者、定时器与监听器（即使 installToken 已易主或 UI 清理中途抛错）。
      teardownLocalRuntime();
    }
    return isActiveOwner;
  };

  // --- 精简调度与观察者（仅观察 documentElement，过滤自身 UI 与高频滚动节点，页面切换微任务即时收敛） ---
  let routeMicrotaskQueued = false;
  const flushScheduledEnsure = () => {
    if (scheduler.timeout) clearTimeout(scheduler.timeout);
    scheduler.timeout = null;
    if (!guardAliveOrTeardown()) return;
    const pending = { root: scheduler.root, scope: scheduler.scope, parts: scheduler.parts };
    scheduler.root = scheduler.scope = scheduler.parts = false;
    ensure(pending);
  };
  const scheduleEnsure = ({ root = false, scope = false, parts = false } = {}, delay = 200) => {
    if (!guardAliveOrTeardown()) return;
    scheduler.root ||= root;
    scheduler.scope ||= scope;
    scheduler.parts ||= parts;
    if (scheduler.timeout) return;
    scheduler.timeout = setTimeout(flushScheduledEnsure, delay);
  };
  const scheduleImmediateRouteEnsure = () => {
    if (!guardAliveOrTeardown()) return;
    scheduler.root = true;
    scheduler.scope = true;
    scheduler.parts = true;
    if (scheduler.timeout) {
      clearTimeout(scheduler.timeout);
      scheduler.timeout = null;
    }
    if (routeMicrotaskQueued) return;
    routeMicrotaskQueued = true;
    queueMicrotask(() => {
      routeMicrotaskQueued = false;
      flushScheduledEnsure();
    });
  };

  if (typeof MutationObserver === "function") {
    rootObserver = new MutationObserver(() => {
      if (!guardAliveOrTeardown()) return;
      if (isSyncingRootAttrs) return;
      notifyAppearanceChangeIfNeeded();
      scheduleEnsure({ root: true }, 50);
    });

    const predicateClass = /main-surface|_MainContentSurface_|home-banners|_homeUtilityBar_|_ComposerHomeUtilityBar_|group\/project-selector|messaging-root/;
    const OWN_UI = "#codex-dream-toolbar, #codex-dream-overflow-overlay, #codex-dream-popover-overlay, #codex-model-picker-extension, #dream-skin-wallpaper-layer, #dream-skin-wallpaper-scrim-overlay, #dream-skin-video-bg, #dream-skin-wallpaper-modal-backdrop, #dream-skin-wallpaper-entry, .ds-we-entry-wrapper";
    const INERT_SUBTREE = '.ProseMirror, [contenteditable="true"], [class*="_markdown"]';
    const THREAD_CONTROLS = '[data-thread-scroll-footer], [data-thread-composer-backdrop], [data-codex-composer-root], ' +
      '.composer-surface-chrome, [class*="_ComposerLayoutRoot_"], [data-composer-layout], ' +
      '[data-composer-surface-variant][data-composer-radius-variant], ' +
      '[data-composer-footer-responsive], [class*="_ComposerLayoutFooter_"], [class*="_footer_"], ' +
      '[data-radix-popper-content-wrapper], [data-model-picker-power-slider], [data-model-picker-view], [role="dialog"], [role="menu"]';
    const shellSlots = '[role="menubar"],[data-app-shell-main-titlebar],header[data-app-shell-titlebar],aside.app-shell-left-panel';
    const ROUTE_ATTRS = new Set([
      "data-app-shell-active-page",
      "data-rail-home-surface",
      "data-settings-panel-slug",
    ]);

    const isOwnUiNode = (node) => Boolean(node && node.nodeType === 1 && node.matches?.(OWN_UI));
    const isInertRecord = (record) => {
      const target = record.target?.nodeType === 1 ? record.target : record.target?.parentElement;
      if (!target) return true;
      if (target.closest?.(OWN_UI)) return true;
      // 自身 UI 节点（如 #dream-skin-wallpaper-layer 开关增删、工具栏换槽）直接视为 inert，避免开关壁纸触发冗余 200ms ensure。
      if (record.type === "childList") {
        const added = record.addedNodes || [];
        const removed = record.removedNodes || [];
        if (added.length + removed.length > 0) {
          let allOwn = true;
          for (let i = 0; i < added.length; i += 1) {
            if (!isOwnUiNode(added[i])) { allOwn = false; break; }
          }
          if (allOwn) {
            for (let i = 0; i < removed.length; i += 1) {
              if (!isOwnUiNode(removed[i])) { allOwn = false; break; }
            }
          }
          if (allOwn) {
            for (let i = 0; i < removed.length; i++) {
              if (removed[i].id === TOOLBAR_ID && toolbarManager?.recoverDetached(removed[i])) return false;
            }
            return true;
          }
        }
      }
      if (target.closest?.('[data-slot="thread-summary-panel-item-button"]')) {
        metrics.ignoredSummaryRecords += 1;
        return true;
      }
      if (target.closest?.(INERT_SUBTREE)) return true;
      const inScrollSurface = target.closest?.(".thread-scroll-container") || target.closest?.(".messaging-root .messages-scroll");
      if (!inScrollSurface || target.closest(THREAD_CONTROLS)) return false;
      const controlChanged = [...(record.addedNodes || []), ...(record.removedNodes || [])]
        .some((n) => n.nodeType === 1 && (n.matches?.(THREAD_CONTROLS) || n.querySelector?.(THREAD_CONTROLS)));
      if (controlChanged) return false;
      metrics.ignoredThreadRecords += 1;
      return true;
    };

    const classParts = (value) => value.split(/\s+/).filter((t) => predicateClass.test(t)).sort().join(" ");
    partObserver = new MutationObserver((records) => {
      // Filtering records has no host effects. Do it before acquiring a write
      // permit so streamed text and hover classes cannot force a page scan.
      if (disposedSelf || window[STATE_KEY]?.installToken !== installToken) return;
      metrics.observerRecords += records.length;
      // The document observer owns layer repair, including body replacement.
      let changed = false;
      let routeAttrChanged = false;
      let pickerAdded = false;
      let lastMarkdown = null;
      for (const record of records) {
        // 属性记录没有新增节点。先排除无关 class，避免沿 DOM 祖先反复匹配选择器。
        if (record.type === "attributes") {
          if (record.attributeName === "hidden" || record.attributeName === "inert" || record.attributeName === "aria-hidden") {
            const target = record.target;
            if (!target.matches(shellSlots) && !(target.firstElementChild && target.querySelector(shellSlots))) continue;
          }
          if (ROUTE_ATTRS.has(record.attributeName)) {
            const current = record.target.getAttribute(record.attributeName);
            if (record.oldValue !== current) {
              routeAttrChanged = true;
              changed = true;
            }
            continue;
          }
          if (changed) continue;
          const current = record.target.getAttribute(record.attributeName);
          if (record.oldValue === current) continue;
          if (record.attributeName === "class") {
            const oldVal = record.oldValue || "";
            const curVal = current || "";
            if (!predicateClass.test(oldVal) && !predicateClass.test(curVal)) continue;
            if (classParts(oldVal) === classParts(curVal)) continue;
          }
        }
        if (record.type === "childList" && record.target.nodeType === 1 &&
            (record.target === lastMarkdown || record.target.closest(INERT_SUBTREE))) {
          lastMarkdown = record.target;
          continue;
        }
        if (isInertRecord(record)) continue;
        changed = true;
        if (!pickerAdded && record.type === "childList") {
          for (const node of record.addedNodes) {
            if (node.nodeType === 1 && (node.hasAttribute?.("data-radix-popper-content-wrapper") ||
                node.matches?.("[data-model-picker-power-slider], [data-model-picker-view]") ||
                (node.firstElementChild && node.querySelector?.("[data-radix-popper-content-wrapper], [data-model-picker-power-slider], [data-model-picker-view]")))) {
              pickerAdded = true;
              break;
            }
          }
        }
      }
      if ((!changed && !pickerAdded) || !guardAliveOrTeardown()) return;
      if (pickerAdded) augmentNativeModelPicker();
      if (routeAttrChanged) scheduleImmediateRouteEnsure();
      else if (changed) scheduleEnsure({ scope: true, parts: true }, 200);
    });
  }

  try {
    mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    mediaHandler = () => {
      if (!guardAliveOrTeardown()) return;
      if (window[STATE_KEY] && mediaQuery && typeof mediaQuery.matches === "boolean") {
        const nextSys = mediaQuery.matches ? "dark" : "light";
        window[STATE_KEY].systemAppearance = nextSys;
        THEME.systemAppearance = nextSys;
      }
      notifySystemAppearanceChangeIfNeeded();
      notifyAppearanceChangeIfNeeded();
      scheduleEnsure({ root: true }, 50);
    };
  } catch {}

  navigationApi = window.navigation && typeof window.navigation.addEventListener === "function"
    ? window.navigation : null;
  navigationHandler = navigationApi ? () => {
    if (!guardAliveOrTeardown()) return;
    metrics.navigationEvents += 1;
    scheduleEnsure({ scope: true, parts: true }, 60);
  } : null;
  popstateHandler = () => {
    if (!guardAliveOrTeardown()) return;
    metrics.navigationEvents += 1;
    scheduleEnsure({ scope: true, parts: true }, 60);
  };
  hashchangeHandler = () => {
    if (!guardAliveOrTeardown()) return;
    metrics.navigationEvents += 1;
    scheduleEnsure({ scope: true, parts: true }, 60);
  };

  // R-4: 订阅 Codex 原生主题变体广播（同时覆盖手动浅/深切换与 system 跟随系统切换），零轮询即时响应。
  const handleNativeThemeVariant = (variant) => {
    if (!guardAliveOrTeardown()) return;
    metrics.nativeThemeEvents += 1;
    const effective = variant === "light" || variant === "dark" ? variant : detectShellAppearance();
    notifyAppearanceChangeIfNeeded({ preferredShell: effective });
    ensure({ root: true, preferredShell: effective });
    if (isPopoverOpen()) updateWallpaperSettingsContent();
  };

  // R-5: 休眠唤醒 / 托盘还原可见时立刻复核明暗漂移，未变化则 0 次写入。
  visibilitySyncHandler = () => {
    if (!guardAliveOrTeardown()) return;
    if (document.hidden) return;
    if (wallpaperEnabled && document.body) {
      const layer = document.getElementById(WP_LAYER_ID);
      if (layer?.style.opacity === "0") layer.style.removeProperty("opacity");
      if (!layer || !layer.style.backgroundImage || layer.style.backgroundImage === "none") {
        ensure({root:true});
      }
    }
    notifySystemAppearanceChangeIfNeeded();
    const emitted = notifyAppearanceChangeIfNeeded({ forceIfThemeMismatch: true });
    const root = document.documentElement;
    const expectedShell = resolvedShell();
    if (
      emitted ||
      root?.getAttribute(SHELL_ATTR) !== expectedShell ||
      (shouldAutoFollowCodex() && THEME.appearance !== expectedShell)
    ) {
      ensure({ root: true });
      if (isPopoverOpen()) updateWallpaperSettingsContent();
    }
  };

  window[STATE_KEY] = {
    ensure,
    cleanup,
    hasArtKey,
    preloadArt,
    syncPreferences,
    setWallpaperEnabled,
    syncWallpaperEnabled,
    ackPreferenceSave,
    applyUpdate,
    getDiagnostics,
    getToolbarState,
    getPageState,
    coverLoss,
    openWallpaperPopover: () => toggleWallpaperSettingsModal(true),
    closeWallpaperPopover: () => toggleWallpaperSettingsModal(false),
    rootObserver,
    partObserver,
    timer: null,
    idleOffEvictTimer: null,
    scheduler,
    mediaQuery,
    mediaHandler,
    navigation: navigationApi,
    navigationHandler,
    popstateHandler,
    hashchangeHandler,
    visibilitySyncHandler,
    bodyReadyHandler: null,
    unsubscribeThemeVariant: null,
    artKey: currentArtKey,
    artUrl,
    wallpaperEnabled,
    pageType: currentPageType,
    toolbarSlot: "none",
    toolbarDensity: "full",
    lastSaveAck,
    installToken,
    styleMode,
    styleNode,
    styleSheet,
    styleRevision: currentStyleRevision,
    templateRevision: TEMPLATE_REVISION,
    analysis: artAnalysis,
    artMetadata: ART_METADATA,
    scope: null,
    selectorsSchema: SELECTOR_CONTRACT.schema,
    metrics,
    version: VERSION,
    themeId: currentThemeId(),
    revision: currentPayloadRevision,
    detectShellAppearance,
    detectSystemAppearance,
    systemAppearance: THEME.systemAppearance === "dark" || THEME.systemAppearance === "light" ? THEME.systemAppearance : null,
  };

  // --- 单遍冷启动初始化（消除旧版双遍 root/wallpaper 写入） ---
  const firstEnsureStartedAt = now();
  if (typeof THEME.autoAppearance === "boolean") {
    wpSettings.autoAppearance = THEME.autoAppearance;
    saveWallpaperSettings(wpSettings, false);
  }
  notifySystemAppearanceChangeIfNeeded();
  ensure({ root: true, parts: Boolean(document.body), scope: Boolean(document.body) });
  const initialScope = window[STATE_KEY].scope || refreshScope();
  metrics.firstEnsureMs = Number((now() - firstEnsureStartedAt).toFixed(3));
  if (!wallpaperEnabled) scheduleIdleOffEvict();
  const pendingWallpaperPreference = wallpaperPreference.pending();
  if (wallpaperPreference.failure()) {
    setSaveStatus("error", `保存失败：${wallpaperPreference.failure()}`);
  } else if (pendingWallpaperPreference) {
    registerPendingSave(pendingWallpaperPreference.id, "wallpaper-enabled");
  }

  if (rootObserver && document.documentElement) {
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "data-appearance", "data-color-mode"],
    });
  }

  const observePartTree = (node) => {
    if (!partObserver || !node) return;
    partObserver.observe(node, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: [
        "class", "role", "data-testid", "data-app-shell-main-titlebar", "data-app-shell-titlebar",
        "data-app-shell-application-menu-bar", "hidden", "inert", "aria-hidden",
        "data-app-shell-main-surface", "data-app-shell-active-page",
        "data-rail-home-surface", "data-settings-panel-slug",
        "data-codex-composer-root",
      ],
    });
  };

  const restoreModalAfterHotSwap = () => {
    if (window.__CODEX_DREAM_SKIN_HOTSWAP_MODAL_OPEN__) {
      delete window.__CODEX_DREAM_SKIN_HOTSWAP_MODAL_OPEN__;
      toggleWallpaperSettingsModal(true);
    }
  };

  if (document.body) {
    observePartTree(document.body);
    initVideoBackground();
    augmentNativeModelPicker();
    restoreModalAfterHotSwap();
  } else if (typeof document.addEventListener === "function") {
    bodyReadyHandler = () => {
      if (!guardAliveOrTeardown()) return;
      observePartTree(document.body);
      ensure({ root: true, parts: true, scope: true });
      initVideoBackground();
      augmentNativeModelPicker();
      restoreModalAfterHotSwap();
    };
    window[STATE_KEY].bodyReadyHandler = bodyReadyHandler;
    document.addEventListener("DOMContentLoaded", bodyReadyHandler, { once: true });
  }

  // 30s 仅漂移修复检查（隐藏窗口跳过，稳态 0 次样式写入；壁纸关闭时不重建背景层）。
  safetyTimer = setInterval(() => {
    if (!guardAliveOrTeardown()) return;
    if (document.hidden) return;
    metrics.safetyPasses += 1;
    ensureStyle();
    const emitted = notifyAppearanceChangeIfNeeded({ forceIfThemeMismatch: true });
    const root = document.documentElement;
    if (!root) return;
    const expectedShell = resolvedShell();
    const expectedWpAttr = wallpaperEnabled ? "on" : "off";
    const layerDrifted = wallpaperEnabled
      ? (document.body && !document.getElementById(WP_LAYER_ID))
      : Boolean(document.getElementById(WP_LAYER_ID));
    const drifted =
      emitted ||
      root.getAttribute("data-dream-skin") !== "active" ||
      root.getAttribute(SHELL_ATTR) !== expectedShell ||
      root.getAttribute("data-dream-wallpaper") !== expectedWpAttr ||
      (shouldAutoFollowCodex() && THEME.appearance !== expectedShell) ||
      layerDrifted;
    if (drifted) ensure({ root: true });
  }, 30000);
  window[STATE_KEY].timer = safetyTimer;

  try {
    if (typeof window.electronBridge?.subscribeToSystemThemeVariant === "function") {
      const unsub = window.electronBridge.subscribeToSystemThemeVariant(handleNativeThemeVariant);
      if (typeof unsub === "function") {
        unsubscribeThemeVariant = unsub;
        window[STATE_KEY].unsubscribeThemeVariant = unsub;
      }
    }
  } catch {}
  document.addEventListener("visibilitychange", visibilitySyncHandler);

  if (mediaHandler && mediaQuery && typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", mediaHandler);
  }
  if (navigationHandler && navigationApi) {
    navigationApi.addEventListener("navigate", navigationHandler);
  }
  window.addEventListener("popstate", popstateHandler);
  window.addEventListener("hashchange", hashchangeHandler);

  scheduleArtAnalysisIfNeeded();
  if (wallpaperEnabled && !artUrl) requestActiveArtFromWatcher();
  window[STATE_KEY].analysisTimer = analysisTimer;

  return {
    installed: true,
    version: VERSION,
    themeId: currentThemeId(),
    wallpaperEnabled,
    pageType: currentPageType,
    toolbarSlot: toolbarManager?.getSlot?.() ?? "none",
    toolbarDensity: toolbarManager?.getDensity?.() ?? "full",
    revision: currentPayloadRevision,
    styleRevision: currentStyleRevision,
    templateRevision: TEMPLATE_REVISION,
    shell: resolvedShell(),
    scope: initialScope,
    styleMode,
    analysis: artAnalysis,
  };
})(__DREAM_SKIN_CSS_JSON__, __DREAM_SKIN_ART_JSON__, { ...__DREAM_SKIN_THEME_JSON__,
  wallpaperEnabled: wallpaperPreference.current().enabled,
}, __DREAM_SKIN_VIDEO_JSON__, __DREAM_SKIN_SELECTORS_JSON__)
