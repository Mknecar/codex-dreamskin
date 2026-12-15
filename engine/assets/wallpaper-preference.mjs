// Executed in the Watcher and embedded verbatim in each guarded browser payload.
export function wallpaperPreferenceProtocol() {
  const valid = (value) => Number.isSafeInteger(value?.version) && value.version >= 0 &&
    typeof value.id === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(value.id) &&
    typeof value.enabled === "boolean";
  const normalize = (value, legacy = true) => valid(value)
    ? { version: value.version, id: value.id, enabled: value.enabled }
    : { version: 0, id: "legacy", enabled: legacy !== false };
  const compare = (a, b) => a.version - b.version || (a.id === b.id ? 0 : a.id < b.id ? -1 : 1);
  const next = (base, enabled, id, time) => ({
    version: Math.max(time, base.version + 1), id, enabled: Boolean(enabled),
  });
  return { valid, normalize, compare, next };
}

