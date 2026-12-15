import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DEFAULT_DAY_THEME = "day-default";
export const DEFAULT_NIGHT_THEME = "night-default";

export function themePreferencesPath(platform = process.platform, env = process.env, home = os.homedir()) {
  // 显式数据目录优先于系统默认位置。
  if (env.CODEX_DREAM_SKIN_DATA_ROOT) return path.join(path.resolve(env.CODEX_DREAM_SKIN_DATA_ROOT), "theme-preferences.json");
  const stateRoot = platform === "win32"
    ? path.join(env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "CodexDreamSkin")
    : path.join(home, "Library", "Application Support", "CodexDreamSkinStudio");
  return path.join(stateRoot, "theme-preferences.json");
}

const MAX_BYTES = 256 * 1024;
const warned = new Set();
const VALID_MASK_TONES = new Set(["theme", "dark", "light", "neutral"]);
const VALID_OBJECT_FITS = new Set(["cover", "contain", "center", "fill"]);
// 按路径缓存最近一次已解析偏好，通过文件 stat 戳避免重复读盘和 JSON.parse。
const prefFileCache = new Map();

export function invalidatePreferencesCache(preferencesPath = null) {
  if (preferencesPath) prefFileCache.delete(preferencesPath);
  else prefFileCache.clear();
}

export function parsePreferencesJsonText(rawText) {
  const trimmed = String(rawText || "").replace(/^\uFEFF/, "").trim();
  try {
    return JSON.parse(trimmed);
  } catch (firstError) {
    // 兼容历史写入偶发尾部多出右花括号的坏串：逐个剥离多余的尾部 `}`（最多 4 次）直至合法。
    let candidate = trimmed;
    for (let attempt = 0; attempt < 4 && candidate.endsWith("}"); attempt += 1) {
      candidate = candidate.slice(0, -1).trimEnd();
      try {
        return JSON.parse(candidate);
      } catch {}
    }
    throw firstError;
  }
}

export function normalizeThemePrefEntry(entry, { clampRanges = false } = {}) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const result = {};
  const clampNum = (value, min, max) => (
    typeof value === "number" && Number.isFinite(value)
      ? Math.min(max, Math.max(min, Math.round(value)))
      : undefined
  );

  if (clampRanges) {
    const rawSurface = typeof entry.surfaceTransparency === "number"
      ? entry.surfaceTransparency
      : entry.transparency;
    const st = clampNum(rawSurface, 0, 80);
    if (st !== undefined) {
      result.transparency = st;
      result.surfaceTransparency = st;
    }
    const cms = clampNum(entry.cardMaskStrength, 50, 96);
    if (cms !== undefined) result.cardMaskStrength = cms;
    const bb = clampNum(entry.backgroundBrightness, 40, 160);
    if (bb !== undefined) result.backgroundBrightness = bb;
  } else {
    if (typeof entry.transparency === "number" && Number.isFinite(entry.transparency) && entry.transparency >= 0 && entry.transparency <= 100) {
      result.surfaceTransparency = entry.transparency;
    }
    if (typeof entry.surfaceTransparency === "number" && Number.isFinite(entry.surfaceTransparency) && entry.surfaceTransparency >= 0 && entry.surfaceTransparency <= 80) {
      result.surfaceTransparency = entry.surfaceTransparency;
    }
    if (typeof entry.cardMaskStrength === "number" && Number.isFinite(entry.cardMaskStrength) && entry.cardMaskStrength >= 50 && entry.cardMaskStrength <= 96) {
      result.cardMaskStrength = entry.cardMaskStrength;
    }
    if (typeof entry.backgroundBrightness === "number" && Number.isFinite(entry.backgroundBrightness) && entry.backgroundBrightness >= 40 && entry.backgroundBrightness <= 160) {
      result.backgroundBrightness = entry.backgroundBrightness;
    }
  }

  if (typeof entry.maskTone === "string" && VALID_MASK_TONES.has(entry.maskTone)) {
    result.maskTone = entry.maskTone;
  }
  if (typeof entry.objectFit === "string" && VALID_OBJECT_FITS.has(entry.objectFit)) {
    result.objectFit = entry.objectFit;
  }
  if (typeof entry.textGlow === "boolean") {
    result.textGlow = entry.textGlow;
  }
  return Object.keys(result).length ? result : null;
}

export function extractWallpaperEnabled(data) {
  return data?.wallpaperEnabled !== false;
}

export function extractAutoAppearancePreferences(data) {
  return {
    autoAppearance: data?.autoAppearance === true,
    autoMode: data?.autoMode || "time",
    dayTheme: data?.dayTheme || DEFAULT_DAY_THEME,
    nightTheme: data?.nightTheme || DEFAULT_NIGHT_THEME,
    dayStartHour: typeof data?.dayStartHour === "number" ? data.dayStartHour : 7,
    nightStartHour: typeof data?.nightStartHour === "number" ? data.nightStartHour : 19,
  };
}

async function readPreferencesJson(preferencesPath) {
  const preStat = await fs.stat(preferencesPath);
  if (!preStat.isFile() || preStat.size > MAX_BYTES) {
    prefFileCache.delete(preferencesPath);
    throw new Error("invalid preferences");
  }
  const stamp = `${preStat.size}:${preStat.mtimeMs}:${preStat.ctimeMs}`;
  const cached = prefFileCache.get(preferencesPath);
  if (cached && cached.stamp === stamp) {
    return cached;
  }

  let handle;
  try {
    handle = await fs.open(preferencesPath, "r");
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error("invalid preferences");
    // 多读一字节识别增长。平常只分配实际大小，遇到并发增长才扩容。
    let bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const result = await handle.read(bytes, length, bytes.length - length, null);
      if (!result.bytesRead) break;
      length += result.bytesRead;
      if (length === bytes.length && length <= MAX_BYTES) {
        const expanded = Buffer.alloc(MAX_BYTES + 1);
        bytes.copy(expanded, 0, 0, length);
        bytes = expanded;
      }
    }
    if (length > MAX_BYTES) throw new Error("invalid preferences");
    const data = parsePreferencesJsonText(bytes.subarray(0, length).toString("utf8"));
    if (data?.schemaVersion !== 1 || !data.themes || typeof data.themes !== "object" || Array.isArray(data.themes)) {
      throw new Error("invalid preferences");
    }
    warned.delete(preferencesPath);
    const entry = {
      stamp: `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`,
      data,
    };
    prefFileCache.set(preferencesPath, entry);
    return entry;
  } finally {
    await handle?.close();
  }
}

export async function readAllPreferences(preferencesPath = themePreferencesPath(), {
  warn = (message) => console.error(message),
} = {}) {
  try {
    const { data, stamp } = await readPreferencesJson(preferencesPath);
    return {
      ok: true,
      stamp,
      raw: data,
      autoPrefs: extractAutoAppearancePreferences(data),
      wallpaperEnabled: extractWallpaperEnabled(data),
      themes: data.themes,
    };
  } catch (error) {
    prefFileCache.delete(preferencesPath);
    if (error.code !== "ENOENT" && !warned.has(preferencesPath)) {
      warned.add(preferencesPath);
      warn("[dream-skin] Local theme preferences unavailable or invalid; using theme transparency defaults.");
    }
    return {
      ok: false,
      stamp: "missing",
      raw: null,
      autoPrefs: extractAutoAppearancePreferences(null),
      wallpaperEnabled: true,
      themes: {},
    };
  }
}

export async function readThemeTransparency(themeId, {
  preferencesPath = themePreferencesPath(),
  warn = (message) => console.error(message),
  prefData = null,
} = {}) {
  try {
    const data = prefData ?? (await readPreferencesJson(preferencesPath)).data;
    if (!data?.themes || !Object.hasOwn(data.themes, themeId)) return undefined;
    const value = data.themes[themeId]?.transparency;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
      throw new Error("invalid preferences");
    }
    return value;
  } catch (error) {
    if (error.code !== "ENOENT" && !warned.has(preferencesPath)) {
      warned.add(preferencesPath);
      warn("[dream-skin] Local theme preferences unavailable or invalid; using theme transparency defaults.");
    }
    return undefined;
  }
}

export async function readThemePreferences(themeId, {
  preferencesPath = themePreferencesPath(),
  prefData = null,
} = {}) {
  try {
    const data = prefData ?? (await readPreferencesJson(preferencesPath)).data;
    if (!data?.themes || !Object.hasOwn(data.themes, themeId)) return null;
    return normalizeThemePrefEntry(data.themes[themeId], { clampRanges: false });
  } catch {
    return null;
  }
}
