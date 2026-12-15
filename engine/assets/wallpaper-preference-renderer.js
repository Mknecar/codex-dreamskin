// This journal is scoped to one top-level tab. A Watcher commit is authoritative
// across windows; replay of a pending local write is idempotent by version and ID.
function createWallpaperPreference(win, protocol) {
  const key = "codex-dream-skin-wallpaper-journal-v1";
  const memoryKey = "__CODEX_DREAM_SKIN_WALLPAPER_JOURNAL__";
  let journal = win[memoryKey];
  try { journal ??= JSON.parse(win.sessionStorage.getItem(key)); } catch {}
  let disk = protocol.normalize(journal?.disk);
  let pending = protocol.valid(journal?.pending) ? journal.pending : null;
  let failure = typeof journal?.failure === "string" ? journal.failure : null;
  let hasDisk = protocol.valid(journal?.disk);
  const save = () => {
    win[memoryKey] = { disk, pending, failure };
    try { win.sessionStorage.setItem(key, JSON.stringify(win[memoryKey])); } catch {}
  };
  const current = () => pending ?? disk;
  function receive(value) {
    if (!protocol.valid(value)) return false;
    const delta = protocol.compare(value, disk);
    if (hasDisk && (delta < 0 || (delta === 0 && value.version !== 0 && value.enabled !== disk.enabled))) return false;
    hasDisk = true;
    disk = protocol.normalize(value);
    if (pending && protocol.compare(disk, pending) >= 0) {
      pending = null;
      failure = null;
    }
    save();
    return true;
  }
  function begin(enabled) {
    const id = win.crypto.randomUUID?.() ?? Array.from(win.crypto.getRandomValues(new Uint32Array(4)), n => n.toString(36)).join("-");
    pending = protocol.next(current(), enabled, "wp-" + id, Date.now());
    failure = null;
    save();
    return pending;
  }
  function acknowledge(ack) {
    if (!pending || pending.id !== ack?.reqId) return false;
    if (!ack.ok) {
      failure = String(ack.error || "disk-write-failed");
      save();
      return true;
    }
    if (!protocol.valid(ack.wallpaperPreference) ||
        protocol.compare(ack.wallpaperPreference, pending) < 0 ||
        (protocol.compare(ack.wallpaperPreference, pending) === 0 && ack.wallpaperPreference.enabled !== pending.enabled)) return false;
    return receive(ack.wallpaperPreference);
  }
  function emit(needsArt = false) {
    if (!pending) return;
    win.console.info("__CODEX_DREAM_SKIN_SET_WALLPAPER_ENABLED__", JSON.stringify({
      reqId: pending.id, wallpaperEnabled: pending.enabled, wallpaperPreference: pending, needsArt,
    }));
  }
  return { current, receive, begin, acknowledge, emit, pending: () => pending, failure: () => failure };
}

