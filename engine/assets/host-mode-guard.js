// Positive identity requires native semantic evidence in addition to a supported route.
function installHostModeGuard(win, mount, revision, contract, disk, protocol, hasArt = false) {
  const key = "__CODEX_DREAM_SKIN_HOST_GUARD__";
  const stateKey = "__CODEX_DREAM_SKIN_STATE__";
  const doc = win.document;
  if (win.top !== win || win.location.protocol !== "app:") return;
  const previous = win[key];
  if (previous?.contract === contract) return previous.replace(mount, revision, disk, hasArt);
  const preferences = previous?.preferences ?? createWallpaperPreference(win, protocol);
  previous?.dispose();
  preferences.receive(disk);

  const activeSelector = '[data-app-shell-active-page="true"]';
  const modernMain = 'main[data-codex-history-swipe-page="true"][data-app-shell-main-surface="default"]';
  const modernRoot = '[data-codex-composer-root][data-composer-placement]';
  const currentRail = '[data-sidebar-destination][aria-current="page"]';
  const protectedSurface = "[data-settings-panel-slug], [data-code-review-display-no-drag]";
  const composerSelector = '[data-composer-navigation-target="reasoning"]';
  const projectSelector = '[data-composer-navigation-target="workspace-project"]';
  const permissionsSelector = 'button[data-composer-navigation-target="permissions"]';
  const anchorSelector = '[data-local-conversation-user-anchor]';
  const transcript = '.thread-scroll-container';
  const footer = '[class*="footer-"][class*="shiftWithTranscript-"]';
  const imageMask = '.codex-dialog-overlay[class*="imageOverlay-"]';
  const previewTools = '[data-image-preview-toolbar]';
  const previewInput = '[data-image-preview-composer]';
  // Capability adapter. No paths, labels or CSS class names confer identity.
  const workspaceMain = 'main[data-app-shell-main-surface="default"],main[data-codex-history-swipe-page="true"]';
  const nativeComposer = '[data-codex-composer-root],[data-codex-composer="true"]';
  const threadBody = '[data-thread-find-target="conversation"],[data-app-action-timeline-scroll]';
  const nonWorkspace = '.messaging-root,[data-dot-message],iframe[src*="orbit-character"],[data-chatgpt-conversation-root]';
  const capabilityNodes = [workspaceMain,nativeComposer,threadBody,nonWorkspace].join(",");
  // During first send the local client thread precedes the server conversation.
  // Neither a button alone nor a localized loading label is an identity.
  const pendingBubble = "[data-user-message-bubble],[data-thread-navigation-content=attachment]";
  const sharedFrame = '[data-app-shell-shared-local-frame="true"]';
  function sharedMain(p) {
    const focus = p.closest('[data-app-shell-focus-area="main"]');
    const main = focus?.closest('[data-app-shell-main-pane="true"]')?.closest(modernMain);
    return main?.closest(sharedFrame) && live(main) ? main : null;
  }
  function localShell(p) {
    // A shared local workspace places main ABOVE the active transcript.
    // Scope every control query to that transcript, never to its siblings.
    const main = sharedMain(p) ? p : p.querySelector(modernMain);
    if (!main || !live(main) || main.closest(activeSelector) !== p) return null;
    const root = main.querySelector(modernRoot);
    const controls = root && live(root) && root.querySelector(composerSelector) && root.querySelector(permissionsSelector);
    const scroll = main.querySelector(transcript);
    const thread = scroll && main.querySelector('[data-thread-find-target="conversation"]');
    const owned = owner?.view.page === p && owner.view.visit === main && owner.view.evidence.memoryThread;
    if (thread && ((controls && root.dataset.composerPlacement === "thread") || owned))
      return {main,kind:"local-thread"};
    if (!thread && controls && root.dataset.composerPlacement === "thread" &&
        main.querySelector(pendingBubble) && main.querySelector('[role="alert"][aria-live="assertive"]') &&
        ((scroll && live(scroll)) || root.querySelector('[data-codex-composer="true"]')))
      return {main,kind:"local-thread",pending:true};
    if (!thread && controls && root.querySelector(projectSelector)) return {main,kind:"home"};
    return null;
  }
  function workspaceProof(page) {
    const frames = [...page.querySelectorAll(workspaceMain)].filter(live);
    if (frames.length !== 1) return null;
    const main = frames[0];
    const has = sel => {const n = main.querySelector(sel);return !!n && live(n);};
    const codexFrame = main.matches('[data-codex-history-swipe-page="true"]');
    const editor = has(nativeComposer);
    const local = has(anchorSelector);
    const conversation = has(threadBody);
    // A shared composer alone is never proof. Require an independent local
    // transcript or workspace selector, even if all picker controls vanished.
    if (conversation && ((codexFrame && (editor || local)) || (editor && local)))
      return {main,kind:"local-thread"};
    if (!conversation && codexFrame && editor && has(projectSelector) && has(permissionsSelector))
      return {main,kind:"home"};
    return null;
  }
  const relevant = imageMask + ", " + "[data-app-shell-shared-local-frame], " + pendingBubble + ", [role=alert], " + capabilityNodes + ", " + modernMain + ", " + modernRoot + ", [data-thread-find-target], .messaging-root, " + previewTools + ", " + previewInput + ", " + projectSelector + ", " + permissionsSelector + ", " + transcript + ", " + footer + ", " + composerSelector + ", " + anchorSelector + ", " +  activeSelector + ", [data-sidebar-destination], " + protectedSurface;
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
  // A proof lives only until a semantic mutation, route/bridge change or
  // ownership change. No time window can grant a stale renderer permission.
  let proof = null;
  let recheckPending = false;
  let lostLayerPending = false;
  const audit = { scans: 0, hits: 0, invalidations: 0, observed: 0, positionOnly: 0, repairs: 0, throttled: 0 };
  let repairFrame = null, repairDelay = null, repairWindow = 0, repairs = 0;
  let releasePaint = null;
  function releaseRepairPaint() {
    const clear = releasePaint;
    releasePaint = null;
    clear?.();
  }
  function cancelRepair() {
    releaseRepairPaint();
    if (repairFrame !== null) win.cancelAnimationFrame(repairFrame);
    if (repairDelay !== null) win.clearTimeout(repairDelay);
    repairFrame = repairDelay = null;
  }
  // One repair per frame. Repeated external removals enter a bounded
  // backoff instead of dropping an event or creating an observer feedback loop.
  function scheduleRepair() {
    const permit = owner, state = win[stateKey];
    if (!permit || !state || doc.hidden || !preferences.current().enabled ||
        !state.wallpaperEnabled || doc.getElementById("dream-skin-wallpaper-layer") ||
        repairFrame !== null || repairDelay !== null || !hasOwnership(permit)) return;
    releasePaint = state.coverLoss?.() || null;
    const attempt = () => {
      repairFrame = null;
      releaseRepairPaint();
      if (disposed || doc.hidden || !preferences.current().enabled ||
          state !== win[stateKey] || !state.wallpaperEnabled || !hasOwnership(permit) ||
          doc.getElementById("dream-skin-wallpaper-layer")) return;
      const now = win.performance.now();
      if (now - repairWindow > 1000) { repairs = 0; repairWindow = now; }
      repairs++;
      state.ensure({ root: true });
      if (doc.getElementById("dream-skin-wallpaper-layer")) { audit.repairs++; trace("repair-layer"); }
      else recorder.note("repair-failed");
    };
    if (repairs < 4 || win.performance.now() - repairWindow > 1000) repairFrame = win.requestAnimationFrame(attempt);
    else {
      audit.throttled++;
      repairDelay = win.setTimeout(() => {
        repairDelay = null;
        if (!disposed && owner === permit && state === win[stateKey] && !doc.hidden)
          repairFrame = win.requestAnimationFrame(attempt);
        else releaseRepairPaint();
      }, 250);
    }
  }
  // Only enumerated structural facts. Never persist DOM, URLs, IDs, text or exceptions.
  const recorder = (() => {
    const prefix = "dreamskin:flight:v1:";
    const started = Date.now();
    const trail = [];
    let follow=0, current, seq=0, last="", timer, frame, lastWrite=0, flushTimer, failed=false;
    const data = () => ({version:1, started, seq, samples:trail.slice(), failed});
    function save(force=false) {
      if (!current) return;
      if (!force && Date.now()-lastWrite<400) {
        if (!flushTimer) flushTimer=win.setTimeout(()=>{flushTimer=0;save(true)},400);
        return;
      }
      try {
        win.localStorage.setItem(current.key, JSON.stringify(current));
        lastWrite=Date.now();
      } catch { failed=true; }
    }
    // Detached, scriptless document. Only replay the two actual structural
    // predicates. Never call mount, send a message or touch the live page.
    function replay(x) {
      if(!x.main || x.legacy || x.rail || x.nav || x.fenced || x.conflict || x.protected ||
          x.foreign || x.pages!==1 || x.preview || !x.on) return "insufficient";
      const d=doc.implementation.createHTMLDocument("");
      function add(parent,attrs,tag="div") {
        const el=d.createElement(tag);
        for(const [key,value] of Object.entries(attrs)) el.setAttribute(key,value);
        parent.appendChild(el);return el;
      }
      const p=add(d.body,{"data-app-shell-active-page":"true"});
      const m=add(p,{"data-codex-history-swipe-page":"true","data-app-shell-main-surface":"default"},"main");
      const q=x.scroll?add(m,{class:"thread-scroll-container"}):m;
      if(x.timeline)add(q,{"data-app-action-timeline-scroll":""});
      if(x.find)add(q,{"data-thread-find-target":"conversation"});
      if(x.anchor)add(q,{"data-local-conversation-user-anchor":""});
      if(x.bubble)add(q,{"data-user-message-bubble":""});
      if(x.alert)add(q,{role:"alert","aria-live":"assertive",hidden:""});
      const r=x.root?add(m,{"data-codex-composer-root":"","data-composer-placement":x.thread?"thread":"home"}):m;
      if(x.input)add(r,{"data-codex-composer":"true"});
      for(const [k,v] of [["reasoning",x.reasoning],["permissions",x.permissions],["workspace-project",x.home]])
        if(v)add(r,{"data-composer-navigation-target":k},"button");
      const proven=localShell(p)||workspaceProof(p);
      return proven ? "structure-accepted" : "structure-rejected";
    }
    function capture(trigger,paint=false) {
      if (disposed) return;
      try {
        const v=read(), page=v.page, e=v.evidence||{};
        const layer=doc.getElementById("dream-skin-wallpaper-layer");
        const on=!!preferences.current().enabled;
        const has=selector=>!!page?.querySelector(selector);
        const sample={at:Date.now(),generation,trigger,identity:v.identity,on,hidden:doc.hidden,
          nav:!!transaction,fenced:!!fence,suspended,owned:!!owner,layer:!!layer,renderer:!!win[stateKey],
          pages:e.pageCount??0,slots:e.slots??0,rawPages:e.rawPages??0,shared:!!e.shared,protected:!!e.protectedPage,foreign:!!e.knownNonCodex,
          conflict:!!(e.conflict||e.unsupportedProduct||e.commitKeyMismatch),
          rail:!!e.railCount,legacy:!!page?.hasAttribute("data-rail-home-surface"),
          main:!!e.shared || has(modernMain),root:has(modernRoot),home:has(projectSelector),
          homePlacement:has('[data-composer-placement="home"]'),thread:has('[data-composer-placement="thread"]'),editor:has(nativeComposer),input:has('[data-codex-composer="true"]'),
          reasoning:has(composerSelector),permissions:has(permissionsSelector),anchor:has(anchorSelector),
          scroll:has(transcript),find:has('[data-thread-find-target="conversation"]'),
          timeline:has('[data-app-action-timeline-scroll]'),bubble:has(pendingBubble),
          alert:has('[role="alert"][aria-live="assertive"]'),preview:!!doc.querySelector(imageMask + ", " + previewTools),
          imageMask:!!doc.querySelector(imageMask),previewTools:!!doc.querySelector(previewTools),
          previewInput:!!doc.querySelector(previewInput),hiddenScroll:!!page?.querySelector(transcript)?.closest(hidden),
          viewerMedia:!!doc.querySelector(previewTools)?.closest('[role="dialog"]')?.querySelector("img,canvas"),
          dark:doc.documentElement?.dataset.dreamShell==="dark"};
        if(sample.rawPages>1){
          const nodes=[...doc.querySelectorAll(activeSelector)].filter(live).slice(0,4);
          nodes.forEach((n,i)=>{
            const has=k=>!!n.querySelector(k);
            const bits=[!!sharedMain(n),!!n.closest(modernMain),n.hasChildNodes(),has(modernMain),
              has(composerSelector),has(permissionsSelector),has(transcript),has(threadBody),
              has(nativeComposer),has(anchorSelector),has(nonWorkspace),!!localShell(n)];
            sample["pane"+i]=bits.reduce((mask,v,j)=>mask+(v?1<<j:0),0);
          });
        }
        if(paint && layer && !doc.hidden) {
          const css=win.getComputedStyle(layer),r=layer.getBoundingClientRect();
          if(sample.main && r.width>0 && typeof doc.elementsFromPoint==="function"){
            const test=(ratio)=>doc.elementsFromPoint(win.innerWidth*ratio,win.innerHeight*.5).some(n=>{
              if(n===layer || n===doc.documentElement || n===doc.body)return false;
              const b=n.getBoundingClientRect();
              if(b.width<win.innerWidth*.55 || b.height<win.innerHeight*.65)return false;
              const c=win.getComputedStyle(n);
              return c.opacity==="1" && c.backgroundColor.startsWith("rgb(");
            });
            sample.opaque=test(.42)&&test(.72);
          }
          sample.image=css.backgroundImage.includes("url(");
          sample.cover=r.width>=win.innerWidth && r.height>=win.innerHeight;
          sample.visible=css.visibility==="visible" && css.display!=="none" && Number(css.opacity)>0;
        }
        const sig=JSON.stringify({...sample,at:0});
        if (last===sig && !current) return;
        last=sig;
        trail.push(sample); if(trail.length>16)trail.shift();
        const expected=on&&!sample.protected&&!sample.foreign&&!sample.conflict&&!suspended;
        const bad=trigger==="mount-error" || trigger==="picker-error" || (expected &&
          (trigger==="lost-layer" || trigger==="revoke" || (paint && !doc.hidden &&
           (sample.nav || (v.identity==="positive" && (sample.opaque || !sample.layer || !sample.visible || !sample.image || !sample.cover)) ||
            (v.identity==="unknown" && (sample.main || sample.editor || !!owner))))));
        if (current && (sample.at-current.at>8000 || current.events.length>=36)) {save(true);current=null}
        if (bad) {
          try { sample.replay=replay(sample); } catch { sample.replay="insufficient"; }
        }
        if (bad && !current) {
          const counter=prefix+"counter";
          let slot;
          try {
            slot=((Number(win.localStorage.getItem(counter))||0)+1)%24;
            win.localStorage.setItem(counter,String(slot));
          } catch {failed=true;slot=seq%24}
          current={version:1,key:prefix+slot,started,seq:++seq,at:sample.at,reason:trigger,events:trail.slice()};
          save(true);
          win.clearTimeout(follow);
          follow=win.setTimeout(()=>{if(!doc.hidden)capture("followup",true);save(true)},3000);
        } else if(current) {current.events.push(sample);save();}
      } catch { failed=true; }
    }
    function check() {
      if(disposed || doc.hidden || frame || timer)return;
      frame=win.requestAnimationFrame(()=>{
        frame=0;capture("frame",true);
        timer=win.setTimeout(()=>{timer=0;capture("settled",true)},900);
      });
    }
    function note(reason) {capture(reason);check()}
    function close() {win.clearTimeout(follow);if(frame)win.cancelAnimationFrame(frame);win.clearTimeout(timer);win.clearTimeout(flushTimer);save(true)}
    return {note,check,close,data};
  })();

  const timeline = [];
  const trace = (event) => {
    if (timeline.length === 64) timeline.shift();
    timeline.push({ generation, event, ms: Math.round(win.performance.now()) });
  };

  function localTranscript(p) {
    const scroll = p.querySelector(transcript);
    const marker = p.querySelector(anchorSelector);
    return !!(scroll && live(scroll) && marker && live(marker) &&
      p.querySelector(composerSelector) && p.querySelector(permissionsSelector));
  }
  function read() {
    if (disposed) return { identity: "unknown" };
    // DOM writes precede MutationObserver delivery. A synchronous write guard
    // must account for queued mutations and must not swallow the callback.
    const pending = observer.takeRecords();
    if (pending.length) consume(pending, true);
    const route = win.history.state;
    const bridge = win.electronBridge?.sendMessageFromView;
    const current = preferences.current().enabled;
    const href = win.location.href;
    if (proof && proof.generation === generation && proof.owner === owner &&
        proof.thread === owner?.view.evidence.memoryThread && proof.home === owner?.view.evidence.memoryHome &&
        proof.href === href && proof.key === route?.key && proof.mode === route?.usr?.sidebarProductMode &&
        proof.path === route?.path && proof.usrPath === route?.usr?.path && proof.bridge === bridge &&
        proof.enabled === current && proof.view.root === doc.documentElement && proof.view.page?.isConnected) {
      audit.hits++;
      return proof.view;
    }
    audit.scans++;
    const view = scan();
    proof = view.identity === "positive" ? {
      view, generation, owner, thread: owner?.view.evidence.memoryThread, home: owner?.view.evidence.memoryHome,
      href, key: route?.key, mode: route?.usr?.sidebarProductMode, path: route?.path,
      usrPath: route?.usr?.path, bridge, enabled: current,
    } : null;
    return view;
  }
  function scan() {
    if (typeof win.electronBridge?.sendMessageFromView !== "function") return { identity: "unknown" };
    const path = win.location.pathname === "/index.html"
      ? new URLSearchParams(win.location.search).get("initialRoute") || "" : win.location.pathname;
    const rails = [...doc.querySelectorAll(currentRail)].filter(live);
    let pages = [...doc.querySelectorAll(activeSelector)].filter(live);
    const rawPages = pages.length;
    if (pages.length > 1) {
      // Remove only empty siblings of a proven shared focus pane. A separate
      // incoming document remains in the set for independent identity checks.
      const frames = new Set(pages.map(sharedMain).filter(Boolean));
      if (frames.size) pages = pages.filter(p =>
        p.hasChildNodes() || p.closest("[data-app-shell-focus-area]") ||
        p.matches("[data-rail-home-surface],[data-rail-home-visit],[role],[data-dot-message],[data-sidebar-destination]") ||
        !frames.has(p.closest(modernMain)));
    }
    // Without the active-page attribute, only accept one unambiguous native
    // workspace containing both a Codex editor and a local transcript.
    if (!pages.length && !path && !rails.length && !doc.querySelector("[data-app-shell-active-page]") &&
        !doc.querySelector("[data-rail-home-surface],[data-rail-home-visit]")) {
      const shells = [...doc.querySelectorAll('[data-app-shell-workspace="true"]')].filter(live);
      if (shells.length === 1) {
        const proof = workspaceProof(shells[0]);
        if (proof?.kind === "local-thread" && proof.main.querySelector(nativeComposer) &&
            proof.main.querySelector(anchorSelector) && proof.main.matches('[data-codex-history-swipe-page="true"]'))
          pages.push(shells[0]);
      }
    }
    const page = pages.length === 1 ? pages[0] : null;
    let visit = page?.getAttribute("data-rail-home-visit");
    let kind = page?.getAttribute("data-rail-home-surface");
    const routeState = win.history.state;
    const routerMode = routeState?.usr?.sidebarProductMode;
    const rail = rails.length === 1 ? rails[0] : null;
    const destination = rail?.getAttribute("data-sidebar-destination");
    const product = rail?.getAttribute("data-slate-sidebar-peek-product-mode");
    // 26.1212 no longer publishes rail-home-visit. The actual main node
    // identifies the committed page and cannot match a detached predecessor.
    let creating = false;
    const veto = page && page.querySelector(nonWorkspace);
    if (page && kind == null && visit == null && !path && !rails.length && routerMode == null &&
        !routeState?.key && !routeState?.usr?.path && !routeState?.path && !win.location.hash &&
        !veto) {
      const shell = localShell(page);
      if (shell) {kind=shell.kind;visit=shell.main;creating=!!shell.pending;}
    }
    // Only fill missing evidence. Never replace explicit route or product data.
    let continuity = false;
    if (page && !veto && !path && !rails.length && routerMode == null &&
        win.location.pathname === "/index.html" && !win.location.hash &&
        !routeState?.key && !routeState?.usr?.path && !routeState?.path &&
        ((kind == null && visit == null) || (kind === "local-thread" && visit && !page.querySelector(composerSelector)))) {
      const proof = workspaceProof(page);
      if (proof && (!kind || proof.kind === kind)) {
        kind = proof.kind;
        visit = visit || proof.main;
        continuity = true;
      }
    }
    const routeProof = routerMode === "codex" && Boolean(visit && routeState?.key === visit);
    const codexRail = destination === "builtin:codex" && product === "codex";
    const knownNonCodex = ["chat", "work"].some((mode) => mode === product || mode === routerMode);
    const unsupportedProduct = [product, routerMode].some((value) => value != null && !modes.has(value));
    const conflict = product != null && routerMode != null && product !== routerMode ||
      destination === "builtin:codex" && product !== "codex" && product != null ||
      destination != null && destination !== "builtin:codex" && (product === "codex" || routerMode === "codex");
    const protectedPage = Boolean(veto) || /^\/(dots|settings|code-review)(?:\/|$)/.test(path) ||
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
    const memoryHome = kind === "home" && (continuity || composer) && present(projectSelector) && present(permissionsSelector);
    const memoryThread = kind === "local-thread" && Boolean(continuity || composer && (anchor || present(permissionsSelector)) || stableFrame || (memoryRoute && localTranscript(page)));
    let identity = "unknown";
    if (!unsupportedProduct && !conflict && !commitKeyMismatch && rails.length <= 1) {
      if (knownNonCodex || protectedPage) identity = "negative";
      else if (memoryHome || memoryThread || workspace && page && visit && (codexRail || rails.length === 0 && routeProof)) identity = "positive";
    }
    // Archive may commit the home editor before the project selector.
    // Only transfer existing artwork; do not authorize renderer or picker writes.
    if (identity === "unknown" && page && !kind && !visit && !protectedPage &&
        !page.hasAttribute("data-rail-home-surface") && !page.hasAttribute("data-rail-home-visit") &&
        !path && !win.location.hash && win.location.pathname === "/index.html" &&
        !rails.length && routerMode == null && !routeState?.key && !routeState?.usr?.path && !routeState?.path &&
        owner?.view.evidence.memoryThread && owner.view.root === doc.documentElement &&
        preferences.current().enabled && !page.querySelector(threadBody + ", " + transcript)) {
      const frames = page.querySelectorAll(modernMain);
      const main = frames.length === 1 && frames[0];
      const root = main && main.querySelector('[data-codex-composer-root][data-composer-placement="home"]');
      if (root && live(root) && root.closest(activeSelector) === page &&
          !main.querySelector(projectSelector) &&
          ['[data-codex-composer="true"]', composerSelector, permissionsSelector].every(sel => {
            const node = root.querySelector(sel);
            return node && live(node);
          })) identity = "local-handoff";
    }
    // The native image viewer makes the entire workspace inaccessible.
    // Retain only the already owned artwork, never grant a new mount.
    const previousPage = owner?.view.page;
    if (identity === "unknown" && !pages.length && !path && !win.location.hash &&
        win.location.pathname === "/index.html" && !rails.length && routerMode == null &&
        !routeState?.key && !routeState?.usr?.path && !routeState?.path &&
        owner?.view.evidence.memoryThread && owner.view.root === doc.documentElement &&
        previousPage?.isConnected && previousPage.matches(activeSelector) &&
        previousPage.closest('[aria-hidden="true"], [inert], [hidden]') &&
        !previousPage.closest('[data-app-shell-active-page="false"]') &&
        !previousPage.querySelector(nonWorkspace + ", " + protectedSurface) &&
        previousPage.querySelector(transcript) && preferences.current().enabled &&
        [...doc.querySelectorAll(imageMask)].some(mask =>
          !mask.closest('[hidden],[data-app-shell-active-page="false"]') && !previousPage.contains(mask))) identity = "preview-hold";
    // A native viewer may hide only the transcript, leaving the active
    // shell in place while replacing its composer. Preserve art only for
    // the exact previously verified local page, never on a cold dialog.
    if (identity === "unknown" && committedThread && !protectedPage && !conflict &&
        !unsupportedProduct && !commitKeyMismatch && !composer && !rails.length &&
        preferences.current().enabled && page.querySelector(transcript) &&
        page.querySelector(anchorSelector)) {
      const mask = doc.querySelector(imageMask);
      const viewer = mask && !mask.closest('[hidden],[data-app-shell-active-page="false"]') &&
          !page.contains(mask) || preview && live(preview) && preview.querySelector("img,canvas");
      if (viewer) identity = "preview-hold";
    }
    // 5555 can hide or recreate main itself. Re-prove the local transcript
    // from structural markers without treating the hidden subtree as interactive.
    if (identity === "unknown" && owner?.view.evidence.memoryThread &&
        owner.view.root === doc.documentElement && page && !protectedPage &&
        !conflict && !unsupportedProduct && !commitKeyMismatch &&
        !page.hasAttribute("data-rail-home-surface") && !page.hasAttribute("data-rail-home-visit") &&
        !path && !win.location.hash && win.location.pathname === "/index.html" &&
        !rails.length && routerMode == null && !routeState?.usr?.path && !routeState?.path &&
        preferences.current().enabled && doc.querySelector(imageMask) &&
        doc.querySelector(previewTools) && doc.querySelector(previewInput)) {
      const frame = page.querySelector(modernMain) || (sharedMain(page) && page);
      const scroll = frame?.querySelector(transcript);
      if (scroll && scroll.closest(activeSelector) === page &&
          frame.querySelector('[data-thread-find-target="conversation"]') &&
          frame.querySelector('[data-app-action-timeline-scroll]') &&
          frame.querySelector(anchorSelector) && !frame.querySelector(nonWorkspace)) {
        identity = "preview-hold";
      }
    }
    // Compositor-only handoff. No renderer writes or picker requests until a single commit.
    if (identity === "unknown" && pages.length === 2 && !rails.length && !path &&
        win.location.pathname === "/index.html" && !win.location.hash && routerMode == null &&
        !routeState?.key && !routeState?.usr?.path && !routeState?.path && !protectedPage &&
        (owner?.view.evidence.memoryThread || owner?.view.evidence.memoryHome) && pages.includes(owner.view.page) && owner.view.root === doc.documentElement &&
        preferences.current().enabled && pages.every(p => {
          if (p.querySelector(nonWorkspace)) return false;
          if (!p.hasAttribute("data-rail-home-surface") && !p.hasAttribute("data-rail-home-visit"))
            return !!localShell(p) || !!workspaceProof(p);
          const has = selector => { const n = p.querySelector(selector); return n && live(n); };
          return p.dataset.railHomeSurface === "local-thread" && p.dataset.railHomeVisit &&
            (has(composerSelector) && (has(anchorSelector) || has(permissionsSelector)) || localTranscript(p));
        })) identity = "local-handoff";
    return { identity, page, visit, root: doc.documentElement, evidence: {
      memoryThread, memoryHome, composer, anchor, continuity, creating,
      railCount: rails.length, slots: rawPages - pages.length, rawPages, shared: !!(page && sharedMain(page)), pageCount: pages.length, routeProof, codexRail, conflict,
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
    cancelRepair();
    proof = null;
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
    if (disposed || suspended || transaction || owner !== permit || generation !== permit.generation || permit.body !== doc.body) return false;
    const view = read();
    return view.identity === "positive" && sameView(permit.view, view);
  }

  // Electron can cancel a navigation without sending currententrychange.
  // Never infer success from a timeout or from a late event alone.
  function settleMemoryVisit() {
    const tx = transaction;
    const entry = navigation?.currentEntry;
    if (!tx || disposed || suspended || generation !== tx.generation ||
        navigation.transition !== null || !entry?.id || entry.url !== win.location.href) return;
    const view = read();
    if (view.identity !== "positive") return;
    const sameEntry = entry.id === tx.originId && entry.key === tx.originKey;
    const cancelled = sameEntry && (tx.prevented || tx.signal?.aborted);
    const fresh = (view.evidence.memoryThread || view.evidence.memoryHome) &&
      view.visit && view.visit !== tx.fromVisit && view.root === tx.root &&
      (!tx.expectedRouterKey || tx.expectedRouterKey === view.visit) &&
      (!tx.expectedKey || tx.expectedKey === entry.key) &&
      (sameEntry || (tx.expectedUrl === entry.url && tx.committedId === entry.id));
    if (!cancelled && !fresh) return;
    tx.lifetime.abort();
    transaction = null;
    fence = null;
    trace(cancelled ? "cancelled-entry" : "verified-memory-visit");
  }

  function reconcile(refresh = false) {
    try {return commitView(refresh);}
    finally {if(!disposed) recorder.check();}
  }
  function commitView(refresh) {
    if (transaction) settleMemoryVisit();
    if (disposed || suspended || transaction) return { installed: false, identity: "unknown" };
    const view = read();
    if ((view.identity === "local-handoff" || view.identity === "preview-hold") && doc.body && win[stateKey]) {
      if (repairFrame !== null || repairDelay !== null) cancelRepair();
      if (owner.generation === generation) { generation++; trace(view.identity === "preview-hold" ? "hold-preview-art" : view.evidence.pageCount === 1 ? "hold-archive-home" : "hold-local-art"); recorder.note("handoff"); }
      return { installed: false, identity: view.identity };
    }
    if (view.identity !== "positive" || !doc.body) {
      if (owner || win[stateKey]) {
        generation++;
        recorder.note(view.identity === "unknown" ? "revoke" : "leave");
        trace("revoke:" + [view.identity, view.evidence?.pageCount, view.evidence?.composer, view.evidence?.anchor, view.evidence?.protectedPage].join("/"));
        revoke();
      }
      if (view.page !== fence?.page) fence = null;
      return { installed: false, identity: view.identity };
    }
    if (sameView(fence, view)) return { installed: false, identity: "unknown" };
    fence = null;
    if (owner && (owner.generation !== generation || owner.body !== doc.body || !sameView(owner.view, view))) {
      cancelRepair();
      generation++;
      trace("replace-view");
      // Both commits are proven local. Renderer synchronously disposes old listeners
      // on mount, retaining the static layer and blob cache across the handoff.
      if ((owner.view.evidence?.memoryThread || owner.view.evidence?.memoryHome) && (view.evidence?.memoryThread || view.evidence?.memoryHome) &&
          owner.view.root === view.root &&
          (preferences.current().enabled || win[stateKey]?.wallpaperEnabled === false &&
            !doc.getElementById("dream-skin-wallpaper-layer"))) {
        owner = null;
        trace(preferences.current().enabled ? "transfer-art" : "transfer-off-cache");
      } else revoke();
    }
    // The application may reuse a home frame for a committed thread.
    // Refresh only the positive evidence for the exact same live permit.
    if (owner && owner.generation === generation && sameView(owner.view, view)) owner.view = view;
    if (!owner || !win[stateKey] || refresh) {
      if (!owner) {
        owner = { view, body: doc.body, generation: ++generation };
        trace(view.evidence.creating ? "mount-creating" : "mount");
      }
      const permit = owner;
      if (!hasOwnership(permit)) return { installed: false, identity: "unknown" };
      try {
        if (!win[stateKey]) restore();
        const allowed = () => hasOwnership(permit);
        allowed.picker = () => !permit.view.evidence.continuity || !!permit.view.page.querySelector(composerSelector);
        cancelRepair();
        const result=mount(preferences, allowed);
        recorder.note(view.evidence.creating?"creating":"mount");
        return result;
      }
      catch (error) {
        recorder.note("mount-error");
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
      originId: entry?.id, root: doc.documentElement,
      fromVisit: read().visit ?? previousTransaction?.fromVisit ?? fence?.visit,
      originKey: entry?.key,
      signal: event.signal,
    };
    fence = owner?.view ?? fence;
    transaction = next;
    trace("navigate");
    recorder.note("navigate");
    if (owner || win[stateKey]) revoke();
    queueMicrotask(() => {
      if (disposed || transaction !== next || next.generation !== generation) return;
      next.prevented = event.defaultPrevented;
      if (next.prevented) reconcile();
    });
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
      if (next.signal?.aborted || generation !== next.generation) return;
      next.committedId = navigation?.currentEntry?.id;
      if (next.ambiguous) return;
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
  const structural = relevant + ",[data-app-shell-workspace],[data-rail-home-surface],[data-rail-home-visit]," +
    "[data-app-shell-focus-area],[data-app-shell-main-pane],[role=dialog]";
  const identityClass = /messaging-root|thread-scroll-container|codex-dialog-overlay|imageOverlay-|footer-|shiftWithTranscript-/;
  function hasStructure(node) {
    // Plain markdown leaves cannot match any host selector. Never skip an
    // attributed node or a wrapper that could contain a semantic descendant.
    return node?.nodeType === 1 && (node.hasAttributes() && node.matches(structural) ||
      node.firstElementChild && node.querySelector(structural));
  }
  function affected(record) {
    const node = record.target;
    if (record.type === "attributes") {
      const name = record.attributeName;
      const value = node.getAttribute(name);
      if (record.oldValue === value) return false;
      // The thread minimap also moves aria-current as the user scrolls.
      // Only [data-sidebar-destination][aria-current="page"] is read by
      // scan(). Changes to data-sidebar-destination are always observed.
      if (name === "aria-current") {
        if (node.hasAttribute("data-sidebar-destination") && (record.oldValue === "page" || value === "page"))
          return true;
        audit.positionOnly++;
        return false;
      }
      if (name === "class") return identityClass.test(record.oldValue || "") || identityClass.test(value || "");
      if (name === "src") return node.localName === "iframe";
      if (name === "hidden" || name === "inert" || name === "aria-hidden")
        return hasStructure(node) || node.matches("img,canvas") && !!node.closest('[role="dialog"]');
      return true;
    }
    if (node.matches?.(activeSelector) && node.closest(sharedFrame)) return true;
    for (const list of [record.addedNodes, record.removedNodes]) for (const child of list) {
      if (child.nodeType !== 1) continue;
      if (hasStructure(child)) return true;
      if ((child.localName === "img" || child.localName === "canvas" ||
          child.firstElementChild && child.querySelector("img,canvas")) && node.closest?.('[role="dialog"]')) return true;
    }
    return false;
  }
  function deliverChanges() {
    if (disposed) return;
    recheckPending = false;
    const lost = lostLayerPending;
    if (lost) { lostLayerPending = false; recorder.note("lost-layer"); }
    reconcile();
    if (lost) scheduleRepair();
  }
  function consume(records, synchronous) {
    if (disposed) return;
    audit.observed += records.length;
    if (owner && preferences.current().enabled && (owner.body !== doc.body ||
        records.some(r => r.type === "childList" && r.target === doc.body &&
          [...r.removedNodes].some(n => n.id === "dream-skin-wallpaper-layer")))) lostLayerPending = true;
    if (!lostLayerPending && !records.some(affected)) return;
    proof = null;
    audit.invalidations++;
    if (recheckPending) return;
    if (!synchronous) { deliverChanges(); return; }
    recheckPending = true;
    queueMicrotask(deliverChanges);
  }
  const observer = new MutationObserver(records => consume(records, false));
  function dispose() {
    if (disposed) return;
    recorder.close();
    disposed = true;
    cancelRepair();
    proof = null;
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
    performanceCounters: () => ({...audit}),
    generationForArt: () => owner && hasOwnership(owner) ? owner.generation : null,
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
    flight: recorder.data,
    pickerError: () => recorder.note("picker-error"),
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
    replace(nextMount, nextRevision, nextDisk, incomingArt = false) {
      mount = nextMount;
      const before = preferences.current().enabled;
      const intent = preferences.pending();
      const received = preferences.receive(nextDisk);
      const live = win[stateKey];
      const rehydrate = incomingArt && preferences.current().enabled && live?.wallpaperEnabled &&
        live.artKey && !live.artUrl && !live.hasArtKey(live.artKey);
      const refresh = rehydrate || revision !== nextRevision || before !== preferences.current().enabled;
      if (refresh) parked = [];
      revision = nextRevision;
      const result = reconcile(refresh);
      if (received) confirmFromDisk(intent, nextDisk);
      return result;
    },
  };
  win[key] = api;
  observer.observe(doc, {
    subtree: true, childList: true, attributes: true, attributeOldValue: true,
    attributeFilter: [
      "class", "src", "data-image-preview-toolbar", "data-image-preview-composer",
      "data-composer-navigation-target", "data-local-conversation-user-anchor", "aria-current", "data-sidebar-destination", "data-slate-sidebar-peek-product-mode",
      "role", "data-app-shell-shared-local-frame", "data-app-shell-focus-area", "data-app-shell-main-pane", "data-app-shell-active-page", "data-rail-home-surface", "data-rail-home-visit",
      "data-user-message-bubble", "data-thread-navigation-content", "aria-live", "data-app-shell-workspace", "data-codex-composer", "data-app-action-timeline-scroll", "data-chatgpt-conversation-root",
      "data-codex-history-swipe-page", "data-app-shell-main-surface", "data-thread-find-target", "data-codex-composer-root", "data-composer-placement", "data-dot-message",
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
  win.addEventListener("pagehide", ()=>recorder.note("pagehide"), {signal});
  win.addEventListener("pagehide", onPageHide, { signal });
  win.addEventListener("pageshow", onPageShow, { signal });
  win.addEventListener("focus", () => { if (!doc.hidden) reconcile(); }, {signal});
  doc.addEventListener("visibilitychange", () => {
    if (doc.hidden) cancelRepair();
    else reconcile();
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


