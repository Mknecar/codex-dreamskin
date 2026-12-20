import assert from "node:assert/strict";
import { test } from "node:test";

const actions = ["archive", "reopen", "gallery", "scroll", "question", "restore",
  "rebuild", "stream", "loss", "refresh", "position", "warm", "submit", "waiting", "compact", "cards", "context", "browser", "dot", "bridge", "slot"];

// A de Bruijn cycle covers every ordered triple, including repetitions.
// Two shared steps between blocks keep every triple in a single fixture.
function tripleChains() {
  const sequence = [], digits = [0, 0, 0, 0];
  function visit(t, period) {
    if (t > 3) {
      if (3 % period === 0) {
        for (let i = 1; i <= period; i++) sequence.push(actions[digits[i]]);
      }
      return;
    }
    digits[t] = digits[t - period];
    visit(t + 1, period);
    for (let j = digits[t - period] + 1; j < actions.length; j++) {
      digits[t] = j;
      visit(t + 1, t);
    }
  }
  visit(1, 1);
  const steps = sequence.concat(sequence.slice(0, 2));
  const chains = [], covered = new Set();
  for (let i = 0; i < sequence.length; i += 36) {
    const batch = steps.slice(i, i + 38);
    chains.push(batch);
    for (let j = 2; j < batch.length; j++) covered.add(batch.slice(j - 2, j + 1).join("/"));
  }
  assert.equal(covered.size, 21 ** 3);
  return chains;
}

export function registerCombinations({parkedController, signedHome, waitingThread, compactImage, appendCards, openNativeMenu, attachBrowser, dotConversation, setup, settle, viewerThread, archiveHome, loaded, stateKey, guardKey}) {
  assert.equal(new Set(actions).size, 21);
  for (const on of [true, false]) {
    const label = on ? "ON" : "OFF";
    for (const first of actions) for (const second of actions) {
      if (first !== second) test("cross " + label + " " + first + " -> " + second,
        t => exercise(t, on, [first, second], false));
    }
    for (const [index, steps] of tripleChains().entries()) {
      test("triad " + label + " " + index, t => exercise(t, on, steps, true));
    }
  }

  async function exercise(t, on, steps, chain) {
    const f=setup(t),{win,doc}=f;
    let page=viewerThread(f);
    f.apply();await settle();f.assertOn();
    if(!on){win[stateKey].setWallpaperEnabled(false);await settle()}
    const art=()=>doc.getElementById("dream-skin-wallpaper-layer");
    let original=art();
    assert.equal(Boolean(original),on);
    async function check(stage){
     await settle();
     assert.equal(art()===original,true,stage+" changed wallpaper node");
     assert.equal(doc.querySelectorAll("#dream-skin-wallpaper-layer").length,on?1:0,stage);
     if(on)f.assertOn();
    }
    const run=async action=>{
     const main=page.firstChild,editor=main.lastChild,scroll=main.firstChild;
     switch(action){
      case "bridge":{
       // A fresh document must be able to validate controls on the first
       // ordinary update after native preload, including a persisted OFF.
       const bridge=win.electronBridge,stale=win[stateKey];
       win[guardKey].dispose();await settle();f.assertClean();
       win.electronBridge=undefined;f.apply();await settle();f.assertClean();
       assert.equal(stale.setWallpaperEnabled(!on),false);
       win.electronBridge=bridge;
       const text=doc.createTextNode('fixture');scroll.append(text);await settle();text.remove();
       assert.equal(win[guardKey].isMounted(),true);
       assert.equal(win[stateKey].wallpaperEnabled,on);
       assert.equal(Boolean(art()),on);
       original=art();break;
      }
      case "slot":{
       const old=doc.querySelector('#codex-dream-toolbar');assert.ok(old);
       const shell=doc.createElement('header'),bar=doc.createElement('div');
       shell.setAttribute('data-app-shell-application-menu-bar','true');
       bar.setAttribute('role','menubar');shell.append(bar);doc.body.prepend(shell);
       win[stateKey].ensure({parts:true,scope:true});await check("late bar");
       assert.equal(shell.lastElementChild===old,true,"native bar must adopt the original button");
       bar.remove();win[stateKey].ensure({parts:true,scope:true});await check("menu moved");
       assert.equal(old.parentElement===doc.body,true,"toolbar remained at an empty slot");
       assert.equal(doc.querySelectorAll('#codex-dream-toolbar').length,1);
       shell.remove();break;
      }
      case "warm":{
       const prior=win[stateKey],peer="fixture-night";
       prior.preloadArt(peer,"image/png",loaded.artBase64,{id:peer,appearance:"dark",artKey:peer});
       if(on){
         assert.ok(prior.hasArtKey(peer));
         prior.setWallpaperEnabled(false);
       }else assert.equal(prior.hasArtKey(peer),false);
       await settle();assert.equal(art(),null);
       main.replaceWith(main.cloneNode(true));await settle();
       const live=win[stateKey];
       assert.equal(live.wallpaperEnabled,false);assert.equal(art(),null);
       assert.equal(live.getDiagnostics().metrics.artCacheDecodes,0);
       assert.equal(prior.setWallpaperEnabled(true),false);
       if(on){
         assert.ok(live.hasArtKey(peer));
         live.setWallpaperEnabled(true);await settle();f.assertOn();original=art();
       }
       break;
      }
      case "position":{
       const pin=doc.createElement("button");scroll.firstChild.append(pin);await settle();
       const before=win[guardKey].performanceCounters().scans;
       for(let i=0;i<32;i++){
         pin.setAttribute("aria-current",i%2?"page":"false");await Promise.resolve();
         assert.equal(win[guardKey].isMounted(),true);
       }
       assert.equal(win[guardKey].performanceCounters().scans,before);
       pin.remove();break;
      }
      case "stream":{
       const row=doc.createElement("div");row.className="_markdown-content";scroll.firstChild.append(row);
       for(let i=0;i<10;i++){
         row.classList.toggle("user-select-auto");row.replaceChildren("delta "+i,doc.createElement("span"));
         assert.equal(win[guardKey].isMounted(),true);
         await Promise.resolve();
       }
       row.remove();break;
      }
      case "loss":{
       for(let i=0;i<2;i++){
         if(on){assert.ok(art());art().remove()}else{const blank=doc.createElement("div");doc.body.prepend(blank);blank.remove()}
         if (on) {
           const start = performance.now();
           const budget = chain ? 500 : 100;
           while (!art() && performance.now() - start < budget)
             await new Promise(resolve => setTimeout(resolve, 8));
         } else await settle();
         assert.equal(Boolean(art()),on);
         if(on){assert.notEqual(art()===original,true);original=art()}
       }
       break;
      }
      case "refresh":{
       const guard=win[guardKey],count=f.liveObservers();
       for(let i=0;i<3;i++){f.apply();await settle();assert.equal(win[guardKey]===guard,true)}
       assert.equal(f.liveObservers(),count);break;
      }
      case "submit":{
       const home=signedHome(f);page.remove();await check("verified home");
       home.root.setAttribute("inert","");await check("first send");
       assert.equal(win[guardKey].isMounted(),false);
       const q=waitingThread(f);home.p.remove();
       q.scroll.innerHTML='<div data-user-message-bubble></div><div role="alert" aria-live="assertive"></div>';
       await check("pending bubble");
       q.scroll.replaceChildren(q.content);await check("first commit");
       page=viewerThread(f);q.outer.remove();break;
      }
      case "waiting":{
       const q=waitingThread(f,true,true);await check("shared overlap");
       page.remove();await check("timeline before content");
       assert.equal(win[guardKey].generationForArt(),null);
       q.scroll.append(q.content);await check("shared ready");
       page=viewerThread(f);q.outer.remove();break;
      }
      case "compact":{
       for(const host of [main,editor]){
         const q=compactImage(f,host);
         const anchor=scroll.querySelector('[data-local-conversation-user-anchor]');
         if(host===editor)anchor.setAttribute('aria-hidden','true');
         await check("simple modal");
         if(on)assert.equal(win[guardKey].generationForArt(),null);
         for(const tag of ["canvas","img"]){
           q.stage.replaceChildren(doc.createElement(tag));await check("simple flip");
         }
         q.close();if(host===editor)anchor.removeAttribute('aria-hidden');await check("simple close");
       }
       break;
      }
      case "cards":{
       const task=appendCards(page);
       win[stateKey].ensure({scope:true,parts:true});await check("task card");
       assert.equal(doc.documentElement.dataset.dreamSurface,"workspace");
       assert.equal(doc.documentElement.dataset.dreamPage,"chat");
       task.remove();win[stateKey].ensure({scope:true,parts:true});break;
      }
      case "context":{
       for(const elements of [[page],[editor,scroll.querySelector('[data-local-conversation-user-anchor]')]]){
         const pop=openNativeMenu(f,elements);await check("open menu");
         assert.equal(win[guardKey].isMounted(),false);
         pop.close();await check("close menu");
       }
       break;
      }
      case "browser":{
       const q=waitingThread(f,false,true);q.scroll.append(q.content);page.remove();
       const portal=doc.createElement('div'),guest=doc.createElement('webview');
       portal.setAttribute('data-browser-sidebar-webview','');
       guest.setAttribute('data-browser-sidebar-page-restore','');portal.append(guest);
       portal.style.cssText='opacity:1;pointer-events:auto';doc.body.append(portal);
       const saved=portal.outerHTML;
       const panel=attachBrowser(f,q.slot);await check("dock browser");
       assert.equal(win[guardKey].health().sidecars,1);
       assert.equal(portal.outerHTML,saved,'browser control mutated');
       portal.style.cssText='opacity:.001;pointer-events:none';
       const parked=portal.outerHTML;
       panel.classList.add('pointer-events-none');parkedController(panel);await check("collapse browser");
       assert.equal(win[guardKey].health().sidecars,1);
       assert.equal(portal.outerHTML,parked,'background tab was reactivated');
       panel.remove();await check("close browser");
       assert.equal(portal.outerHTML,parked);portal.remove();
       page=viewerThread(f);q.outer.remove();break;
      }
      case "dot":{
       const current=dotConversation(f);page.remove();
       const rail=doc.getElementById("rail");rail.innerHTML='<button aria-current="page" data-sidebar-destination="builtin:orbit:fixture"></button>';
       await settle();f.assertClean();
       assert.equal(win[guardKey].health().dotEdges,on);
       assert.equal(art(),null,"Dot received wallpaper");
       page=viewerThread(f);current.p.remove();await settle();
       assert.equal(doc.querySelector("style[data-dream-dot-edges]"),null);
       original=art();break;
      }
      case "archive":{
       const home=archiveHome(f);page.remove();await check("pending home");
       home.querySelector("[data-codex-composer-root]").insertAdjacentHTML("beforeend",'<button data-composer-navigation-target="workspace-project"></button>');
       await check("home");page=viewerThread(f);home.remove();break;
      }
      case "reopen":{
       const next=viewerThread(f);
       page.dataset.appShellActivePage="true";
       const body=next.querySelector(".thread-scroll-container"),rows=body.firstChild;
       rows.remove();await check("overlap");
       page.remove();page=next;body.append(rows);break;
      }
      case "gallery":{
       const mask=doc.createElement("div"),dialog=doc.createElement("div");
       mask.className="codex-dialog-overlay imageOverlay-test";dialog.setAttribute("role","dialog");
       dialog.innerHTML="<div data-image-preview-toolbar></div><img><div data-image-preview-composer></div>";
       scroll.setAttribute("aria-hidden","true");editor.remove();doc.body.append(mask,dialog);await check("open");
       for(const dy of [120,-120]){
        dialog.querySelector("img").replaceWith(doc.createElement("img"));
        dialog.dispatchEvent(new win.WheelEvent("wheel",{deltaY:dy}));await check("flip");
       }
       dialog.remove();mask.remove();scroll.removeAttribute("aria-hidden");main.append(editor);break;
      }
      case "scroll":{
       const anchor=scroll.querySelector("[data-local-conversation-user-anchor]");
       anchor.remove();scroll.dispatchEvent(new win.Event("scroll"));await check("virtualized");
       scroll.firstChild.append(anchor);scroll.dispatchEvent(new win.Event("scroll"));break;
      }
      case "question":{
       const card=doc.createElement("div");card.setAttribute("role","group");editor.before(card);
       editor.setAttribute("inert","");await check("question");
       editor.removeAttribute("inert");card.remove();break;
      }
      case "restore":{
       for(const hidden of [true,false]){
        Object.defineProperty(doc,"hidden",{value:hidden,configurable:true});
        doc.dispatchEvent(new win.Event("visibilitychange"));await check("visibility");
       }
       win.dispatchEvent(new win.Event("focus"));break;
      }
      case "rebuild": main.replaceWith(main.cloneNode(true));break;
      default: assert.fail("Unknown test action: " + action);
     }
     await check(action);
     assert.equal(win[stateKey]?.wallpaperEnabled,on);
    };
    for (const [index, action] of steps.entries()) {
      try { await run(action); }
      catch (error) {
        error.message = steps.slice(0, index + 1).join(" > ") + ": " + error.message;
        throw error;
      }
    }
    f.setSurface("work", "/work");
    await settle();
    f.assertClean();
  }
}
