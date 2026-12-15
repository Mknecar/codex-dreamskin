// Positive identity requires native semantic evidence in addition to a supported route.
function installHostModeGuard(win, mount, revision, contract, disk, protocol) {
  const key = "__CODEX_DREAM_SKIN_HOST_GUARD__";
  const stateKey = "__CODEX_DREAM_SKIN_STATE__";
  const doc = win.document;
  if (win.top !== win || win.location.protocol !== "app:") return;
  const previous = win[key];
  if (previous?.contract === contract) return previous.replace(mount, revision, disk);
  const preferences = previous?.preferences ?? createWallpaperPreference(win, protocol);
  previous?.dispose();
  preferences.receive(disk);

  const activeSelector = '[data-app-shell-active-page="true"][data-rail-home-surface]';
  const currentRail = '[data-sidebar-destination][aria-current="page"]';
  const protectedSurface = "[data-settings-panel-slug], [data-code-review-display-no-drag]";
  const composerSelector = '[data-composer-navigation-target="reasoning"]';
  const projectSelector = '[data-composer-navigation-target="workspace-project"]';
  const permissionsSelector = 'button[data-composer-navigation-target="permissions"]';
  const anchorSelector = '[data-local-conversation-user-anchor]';
  const transcript = '.thread-scroll-container';
  const footer = '[class*="footer-"][class*="shiftWithTranscript-"]';
  const previewTools = '[data-image-preview-toolbar]';
  const previewInput = '[data-image-preview-composer]';
  const relevant = previewTools + ", " + previewInput + ", " + projectSelector + ", " + permissionsSelector + ", " + transcript + ", " + footer + ", " + composerSelector + ", " + anchorSelector + ", " +  activeSelector + ", [data-sidebar-destination], " + protectedSurface;
  const hidden = '[data-app-shell-active-page="false"], [hidden], [inert], [aria-hidden="true"]';
  const live = (node) => node.isConnected && !node.closest(hidden);
  const modes = new Set(["codex", "chat", "work"]);
  const lifetime = new AbortController();
  const navigation = win.navigation;
  let generation = 0;
  let owner = null;
  let fence = null;
  let transaction = null;
  let suspended = false;
  let disposed = false;
  const timeline = [];
  const trace = (event) => {
    if (timeline.length === 32) timeline.shift();
    timeline.push({ generation, event });
  };

  function localTranscript(p) {
    const scroll = p.querySelector(transcript);
    const marker = p.querySelector(anchorSelector);
    return !!(scroll && live(scroll) && marker && live(marker) &&
      p.querySelector(composerSelector) && p.querySelector(permissionsSelector));
  }
  function read() {
    if (typeof win.electronBridge?.sendMessageFromView !== "function") return { identity: "unknown" };
    const path = win.location.pathname === "/index.html"
      ? new URLSearchParams(win.location.search).get("initialRoute") || "" : win.location.pathname;
    const rails = [...doc.querySelectorAll(currentRail)].filter(live);
    const pages = [...doc.querySelectorAll(activeSelector)].filter(live);
    const page = pages.length === 1 ? pages[0] : null;
    const visit = page?.getAttribute("data-rail-home-visit");
    const kind = page?.getAttribute("data-rail-home-surface");
    const routeState = win.history.state;
    const routerMode = routeState?.usr?.sidebarProductMode;
    const rail = rails.length === 1 ? rails[0] : null;
    const destination = rail?.getAttribute("data-sidebar-destination");
    const product = rail?.getAttribute("data-slate-sidebar-peek-product-mode");
    const routeProof = routerMode === "codex" && Boolean(visit && routeState?.key === visit);
    const codexRail = destination === "builtin:codex" && product === "codex";
    const knownNonCodex = ["chat", "work"].some((mode) => mode === product || mode === routerMode);
    const unsupportedProduct = [product, routerMode].some((value) => value != null && !modes.has(value));
    const conflict = product != null && routerMode != null && product !== routerMode ||
      destination === "builtin:codex" && product !== "codex" && product != null ||
      destination != null && destination !== "builtin:codex" && (product === "codex" || routerMode === "codex");
    const protectedPage = /^\/(dots|settings|code-review)(?:\/|$)/.test(path) ||
      [...doc.querySelectorAll(protectedSurface)].some(live);
    const commitKeyMismatch = Boolean(visit && routeState?.key && routeState.key !== visit);
    const workspace = kind === "home" && path === "/" ||
      kind === "local-thread" && /^\/local\/[^/?#]+$/.test(path);
    const memoryRoute = !path && !win.location.hash && (kind === "local-thread" || kind === "home") && !!visit &&
      rails.length === 0 && routerMode == null && win.location.pathname === "/index.html" &&
      !routeState?.usr?.path && !routeState?.path;
    const present = selector => { const node = memoryRoute && page.querySelector(selector); return !!node && live(node); };
    const composer = present(composerSelector);
    const anchor = present(anchorSelector);
    // Virtualization removes message anchors. Retain only the exact committed
    // transcript and composer shell, never a timer-based grace period.
    // The native image dialog replaces the ordinary composer. It can only
    // retain a previously verified transcript, never grant a fresh identity.
    const committedThread = memoryRoute && owner?.view.page === page && owner.view.visit === visit &&
      owner.view.root === doc.documentElement && owner.view.evidence?.memoryThread;
    const preview = committedThread && !composer &&
      doc.querySelector(previewTools)?.closest('[role="dialog"]');
    // Radix excludes the transcript from the accessibility tree while viewing an image.
    // Inspect structure only. Never remove aria-hidden/inert or expose underlying controls.
    const imageOverlay = preview && live(preview) && page.querySelector(transcript) &&
      page.querySelector(anchorSelector) && doc.querySelector(previewInput);
    const stableFrame = committedThread && (imageOverlay || (present(transcript) && present(footer)));
    // 4107 local composer is committed before message virtualization completes.
    const memoryHome = kind === "home" && composer && present(projectSelector) && present(permissionsSelector);
    const memoryThread = kind === "local-thread" && Boolean(composer && (anchor || present(permissionsSelector)) || stableFrame || (memoryRoute && localTranscript(page)));
    let identity = "unknown";
    if (!unsupportedProduct && !conflict && !commitKeyMismatch && rails.length <= 1) {
      if (knownNonCodex || protectedPage) identity = "negative";
      else if (memoryHome || memoryThread || workspace && page && visit && (codexRail || rails.length === 0 && routeProof)) identity = "positive";
    }
    // Compositor-only handoff. No renderer writes or picker requests until a single commit.
    if (identity === "unknown" && pages.length === 2 && !rails.length && !path &&
        win.location.pathname === "/index.html" && !win.location.hash && routerMode == null &&
        !routeState?.key && !routeState?.usr?.path && !routeState?.path && !protectedPage &&
        owner?.view.evidence.memoryThread && owner.view.root === doc.documentElement &&
        preferences.current().enabled && pages.every(p => {
          const has = selector => { const n = p.querySelector(selector); return n && live(n); };
          return p.dataset.railHomeSurface === "local-thread" && p.dataset.railHomeVisit &&
            (has(composerSelector) && (has(anchorSelector) || has(permissionsSelector)) || localTranscript(p));
        })) identity = "local-handoff";
    return { identity, page, visit, root: doc.documentElement, evidence: {
      memoryThread, memoryHome, composer, anchor,
      railCount: rails.length, pageCount: pages.length, routeProof, codexRail, conflict,
      knownNonCodex, protectedPage, unsupportedProduct, commitKeyMismatch, workspace,
      hasVisit: Boolean(visit), local: kind === "local-thread", home: kind === "home",
      railCodex: destination === "builtin:codex", productCodex: product === "codex",
      routerCodex: routerMode === "codex", localPath: path.startsWith("/local/"),
    } };
  }

  const sameView = (a, b) => Boolean(a && b && a.page === b.page && a.visit === b.visit && a.root === b.root);

  function clearOperationUi() {
    const ui = win.__CHATGPT_DREAM_SKIN_OPERATION_UI__;
    if (ui) {
      for (const id of [ui.showTimer, ui.expiryTimer, ui.terminalTimer]) win.clearTimeout(id);
      delete win.__CHATGPT_DREAM_SKIN_OPERATION_UI__;
    }
    doc.getElementById("chatgpt-dream-skin-operation")?.remove();
  }

  // Keep only the two compressed inputs inside this guard across route revocation.
  // No DOM, decoded surfaces, URLs or renderer callbacks survive in this cache.
  const artSlot = "__CODEX_DREAM_SKIN_ART_CACHE__";
  const themeSlot = "__CODEX_DREAM_SKIN_PEER_THEMES__";
  let parked = [];
  function park() {
    parked = [];
    if (disposed || !preferences.current().enabled) return;
    const themes = win[themeSlot], art = win[artSlot];
    if (!(themes instanceof Map) || !(art instanceof Map)) return;
    for (const meta of themes.values()) {
      const blob = art.get(meta.artKey)?.blob;
      if (blob && !meta.hasCommunityCss && parked.length < 2) parked.push({meta,blob});
    }
  }
  function restore() {
    const saved = parked;
    parked = [];
    if (!preferences.current().enabled || !saved.length) return;
    const art = new Map(), themes = new Map();
    for (const {meta,blob} of saved) {
      if (!art.has(meta.artKey)) art.set(meta.artKey, {blob,url:win.URL.createObjectURL(blob),mime:blob.type,byteLength:blob.size});
      themes.set(meta.id,meta);
    }
    win[artSlot] = art;
    win[themeSlot] = themes;
  }
  function revoke() {
    if (win[stateKey]) park();
    const oldRoot = owner?.view.root;
    owner = null;
    win.__CODEX_DREAM_SKIN_DISABLED__ = true;
    clearOperationUi();
    try {
      win[stateKey]?.cleanup?.({ hotSwap: false });
    } finally {
      if (oldRoot && oldRoot !== doc.documentElement) {
        for (const attr of Array.from(oldRoot.attributes)) {
          if (attr.name.startsWith("data-dream-")) oldRoot.removeAttribute(attr.name);
        }
        for (const prop of Array.from(oldRoot.style)) {
          if (/^--(?:dream-|ds-|cdx-ds-)/.test(prop)) oldRoot.style.removeProperty(prop);
        }
      }
    }
  }

  function hasOwnership(permit) {
    if (disposed || suspended || transaction || owner !== permit || generation !== permit.generation) return false;
    const view = read();
    return view.identity === "positive" && sameView(permit.view, view);
  }

  function reconcile(refresh = false) {
    if (disposed || suspended || transaction) return { installed: false, identity: "unknown" };
    const view = read();
    if (view.identity === "local-handoff" && doc.body && win[stateKey]) {
      if (owner.generation === generation) { generation++; trace("hold-local-art"); }
      return { installed: false, identity: view.identity };
    }
    if (view.identity !== "positive" || !doc.body) {
      if (owner || win[stateKey]) {
        generation++;
        trace("revoke:" + [view.identity, view.evidence?.pageCount, view.evidence?.composer, view.evidence?.anchor, view.evidence?.protectedPage].join("/"));
        revoke();
      }
      if (view.page !== fence?.page) fence = null;
      return { installed: false, identity: view.identity };
    }
    if (sameView(fence, view)) return { installed: false, identity: "unknown" };
    fence = null;
    if (owner && (owner.generation !== generation || !sameView(owner.view, view))) {
      generation++;
      trace("replace-view");
      // Both commits are proven local. Renderer synchronously disposes old listeners
      // on mount, retaining the static layer and blob cache across the handoff.
      if ((owner.view.evidence?.memoryThread || owner.view.evidence?.memoryHome) && (view.evidence?.memoryThread || view.evidence?.memoryHome) &&
          owner.view.root === view.root && preferences.current().enabled) {
        owner = null;
        trace("transfer-art");
      } else revoke();
    }
    if (!owner || !win[stateKey] || refresh) {
      if (!owner) {
        owner = { view, generation: ++generation };
        trace("mount");
      }
      const permit = owner;
      if (!hasOwnership(permit)) return { installed: false, identity: "unknown" };
      try { if (!win[stateKey]) restore(); return mount(preferences, () => hasOwnership(permit)); }
      catch (error) {
        revoke();
        throw error;
      }
    }
    return { installed: true, identity: "positive" };
  }

  function onNavigate(event) {
    const previousTransaction = transaction;
    previousTransaction?.lifetime.abort();
    const entry = navigation?.currentEntry;
    const expectedKey = event.destination?.key;
    const expectedRouterKey = event.destination?.getState?.()?.key;
    const expectedUrl = event.destination?.url;
    const next = {
      generation: ++generation,
      lifetime: new AbortController(),
      expectedKey, expectedRouterKey, expectedUrl,
      ambiguous: Boolean(previousTransaction && !expectedKey && !expectedRouterKey &&
        (!expectedUrl || !previousTransaction.expectedUrl || expectedUrl === previousTransaction.expectedUrl)),
      originKey: entry?.key,
      signal: event.signal,
    };
    fence = owner?.view ?? fence;
    transaction = next;
    trace("navigate");
    if (owner || win[stateKey]) revoke();
    next.signal?.addEventListener("abort", () => {
      // A superseding navigate may be dispatched in the same turn as the abort.
      queueMicrotask(() => {
        if (disposed || transaction !== next || generation !== next.generation) return;
        if (navigation?.currentEntry?.key !== next.originKey) return;
        next.lifetime.abort();
        transaction = null;
        fence = null;
        trace("abort-current");
        reconcile();
      });
    }, { once: true, signal: next.lifetime.signal });
  }

  function onCommit() {
    const next = transaction;
    if (next) {
      if (next.signal?.aborted || next.ambiguous || generation !== next.generation) return;
      const entry = navigation?.currentEntry;
      if (next.expectedKey && entry?.key !== next.expectedKey) return;
      const committedRouterKey = entry?.getState?.()?.key ?? win.history.state?.key;
      if (next.expectedRouterKey && committedRouterKey !== next.expectedRouterKey) return;
      if (next.expectedUrl && (entry?.url ?? win.location.href) !== next.expectedUrl) return;
      if (entry?.key && entry.key === next.originKey && !next.expectedKey && !next.expectedRouterKey) return;
      next.lifetime.abort();
      transaction = null;
      trace("commit");
    }
    reconcile();
  }

  function onPageHide(event) {
    suspended = true;
    generation++;
    transaction?.lifetime.abort();
    transaction = null;
    if (!event.persisted) dispose();
    else if (owner || win[stateKey]) revoke();
  }
  function onPageShow() {
    if (suspended) {
      suspended = false;
      fence = null;
    }
    reconcile();
  }
  const observer = new MutationObserver((records) => {
    if (records.some((record) => {
      if (record.type === "attributes") {
        return !["hidden", "inert", "aria-hidden"].includes(record.attributeName) ||
          record.target.matches(relevant) || record.target.querySelector(relevant);
      }
      return [...record.addedNodes, ...record.removedNodes].some((node) =>
        node.nodeType === 1 && (node.matches(relevant) || node.querySelector(relevant)));
    })) reconcile();
  });
  function dispose() {
    if (disposed) return;
    disposed = true;
    parked = [];
    generation++;
    transaction?.lifetime.abort();
    lifetime.abort();
    observer.disconnect();
    try {
      if (owner || win[stateKey]) revoke();
      else clearOperationUi();
    } finally {
      if (win[key] === api) delete win[key];
    }
  }

  function confirmFromDisk(intent, snapshot) {
    if (!intent || preferences.pending() || !api.isMounted()) return;
    win[stateKey]?.ackPreferenceSave?.({
      reqId: intent.id, ok: true, kind: "wallpaper-enabled",
      wallpaperPreference: snapshot, wallpaperEnabled: snapshot.enabled,
      superseded: snapshot.id !== intent.id,
    });
  }

  const api = {
    contract, preferences, dispose,
    health() {
      const view = read();
      const layer = doc.getElementById("dream-skin-wallpaper-layer");
      const style = layer && win.getComputedStyle(layer);
      const rect = layer?.getBoundingClientRect();
      const state = win[stateKey];
      const runtime = state?.getDiagnostics?.();
      const covers = Boolean(rect && rect.width >= win.innerWidth && rect.height >= win.innerHeight);
      const image = Boolean(style?.backgroundImage.includes("url("));
      const layerReady = Boolean(layer && image && covers && style.display !== "none" &&
        style.visibility === "visible" && Number(style.opacity) > 0);
      const mounted = api.isMounted();
      const enabled = preferences.current().enabled;
      const blockers = [];
      if (mounted && layerReady) {
        const seen = new Set();
        for (const ratio of [0.26, 0.5, 0.8]) {
          for (const node of doc.elementsFromPoint(win.innerWidth * ratio, win.innerHeight * 0.52)) {
            if (seen.has(node) || node === doc.documentElement || node === layer) continue;
            seen.add(node);
            const bounds = node.getBoundingClientRect();
            if (bounds.width < win.innerWidth * 0.5 || bounds.height < win.innerHeight * 0.6) continue;
            const css = win.getComputedStyle(node);
            if (css.backgroundColor === "rgba(0, 0, 0, 0)" && css.backgroundImage === "none") continue;
            blockers.push({ tag: node.localName, color: css.backgroundColor, image: css.backgroundImage !== "none",
              surface: node.hasAttribute("data-app-shell-main-surface"), page: node.hasAttribute("data-app-shell-active-page"),
              root: node.id === "root", z: css.zIndex, overflow: css.overflow, isolation: css.isolation,
              classes: [...node.classList].filter(c => /^(bg-|surface|main-|app-shell)/.test(c)).slice(0,5) });
          }
        }
      }
      return { identity: view.identity, ...view.evidence, generation, suspended, navigating: Boolean(transaction),
        fenced: Boolean(fence), mounted, enabled, hidden: doc.hidden, focused: doc.hasFocus(),
        surface: doc.documentElement.getAttribute("data-dream-surface"),
        layer: Boolean(layer), layerReady, covers, image, opacity: style?.opacity,
        visibility: style?.visibility, display: style?.display, z: style?.zIndex,
        clip: style?.clipPath, filter: style?.filter, css: Boolean(state?.styleMode),
        cached: Boolean(state?.hasArtKey?.(state.artKey)), decodes: runtime?.metrics?.artCacheDecodes,
        theme: runtime?.themeId, toolbar: runtime?.toolbarSlot, picker: runtime?.pickerMounted,
        timeline: timeline.slice(-6), blockers: blockers.slice(0,8) };
    },
    getTimeline: () => timeline.map((item) => ({ ...item })),
    isMounted: () => Boolean(owner && win[stateKey] && hasOwnership(owner)),
    syncPreference(value) {
      const intent = preferences.pending();
      if (!preferences.receive(value)) return false;
      if (!preferences.current().enabled) parked = [];
      if (api.isMounted()) win[stateKey]?.syncWallpaperEnabled?.(preferences.current().enabled);
      confirmFromDisk(intent, value);
      return true;
    },
    acknowledge(ack) {
      if (!preferences.acknowledge(ack)) return false;
      if (api.isMounted()) {
        win[stateKey]?.syncWallpaperEnabled?.(preferences.current().enabled);
        win[stateKey]?.ackPreferenceSave?.({
          ...ack,
          superseded: ack.ok && ack.wallpaperPreference.id !== ack.reqId,
        });
      }
      return true;
    },
    replace(nextMount, nextRevision, nextDisk) {
      mount = nextMount;
      const before = preferences.current().enabled;
      const intent = preferences.pending();
      const received = preferences.receive(nextDisk);
      const refresh = revision !== nextRevision || before !== preferences.current().enabled;
      if (refresh) parked = [];
      revision = nextRevision;
      const result = reconcile(refresh);
      if (received) confirmFromDisk(intent, nextDisk);
      return result;
    },
  };
  win[key] = api;
  observer.observe(doc, {
    subtree: true, childList: true, attributes: true,
    attributeFilter: [
      "data-composer-navigation-target", "data-local-conversation-user-anchor", "aria-current", "data-sidebar-destination", "data-slate-sidebar-peek-product-mode",
      "data-app-shell-active-page", "data-rail-home-surface", "data-rail-home-visit",
      "data-settings-panel-slug", "data-code-review-display-no-drag",
      "hidden", "inert", "aria-hidden",
    ],
  });
  const { signal } = lifetime;
  navigation?.addEventListener("navigate", onNavigate, { signal, capture: true });
  navigation?.addEventListener("currententrychange", onCommit, { signal });
  navigation?.addEventListener("navigatesuccess", () => reconcile(), { signal });
  navigation?.addEventListener("navigateerror", () => reconcile(), { signal });
  win.addEventListener("popstate", onCommit, { signal });
  win.addEventListener("hashchange", () => reconcile(), { signal });
  win.addEventListener("pagehide", onPageHide, { signal });
  win.addEventListener("pageshow", onPageShow, { signal });
  doc.addEventListener("visibilitychange", () => {
    if (!doc.hidden) reconcile();
  }, { signal });
  try {
    const installed = reconcile();
    if (preferences.pending()) queueMicrotask(() => {
      if (!disposed) preferences.emit();
    });
    return installed;
  }
  catch (error) {
    dispose();
    throw error;
  }
}


