import { test } from "node:test";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { JSDOM, VirtualConsole } from "jsdom";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { createMockCdpServer } from "./cdp-fixture.mjs";
import { writeTheme } from "./synthetic-theme.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(check, label) {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await sleep(50);
  }
  throw new Error("Timed out: " + label);
}

// All processes started by this harness use a copied engine, a private data
// directory and a mock endpoint already listening on a random loopback port.
async function scenario(t) {
  const parent = await fsp.realpath(root);
  const lifecycleFixture = await fsp.mkdtemp(path.join(parent, ".watch-test-"));
  const lifecycleEngine = path.join(lifecycleFixture, "engine");
  const lifecycleInjector = path.join(lifecycleEngine, "scripts", "injector.mjs");
  const children = new Set();
  const servers = new Set();
  t.after(async () => {
    for (const { child } of children) {
      if (child.exitCode === null && child.signalCode === null && child.pid) {
        const done = once(child, "close");
        child.kill();
        await done;
      }
    }
    for (const server of servers) await server.close();
    const actual = await fsp.realpath(lifecycleFixture);
    assert.equal(path.dirname(actual), parent);
    assert.equal(actual, lifecycleFixture);
    assert.match(path.basename(actual), /^[.]watch-test-[a-z0-9]+$/i);
    await fsp.rm(actual, { recursive: true, maxRetries: 3 });
  });
  await fsp.cp(path.join(root, "engine"), lifecycleEngine, { recursive: true });
  async function startLifecycleServer(options = {}) {
    const stub = createMockCdpServer({
      includeSecondWindow: false,
      evaluate(_id, expression) {
        if (expression.includes("excludedPetSurface") && expression.includes("markers")) {
          return { codex: true, excludedPetSurface: false, markers: { shell: true } };
        }
        return true;
      },
      ...options,
    });
    const port = await stub.start();
    servers.add(stub);
    assert.notEqual(port, 9335);
    return { stub, port };
  }

  async function launchLifecycleWatcher(port, id, paused, existingDir = null) {
    const dir = existingDir ?? await fsp.mkdtemp(path.join(lifecycleFixture, "child-"));
    const artDir = path.join(dir, "active-theme");
    const pause = path.join(dir, "skin.paused");
    const owner = path.join(dir, `watcher-${port}.owner.json`);
    if (!existingDir) {
      await fsp.cp(path.join(root, "fixture-theme"), artDir, { recursive: true });
      const sourceTheme = path.join(dir, "themes", "guard-fixture");
      await fsp.cp(artDir, sourceTheme, { recursive: true });
      await fsp.appendFile(path.join(sourceTheme, "theme.json"), "\n ");
      if (paused) await fsp.writeFile(pause, "");
    }
    const child = spawn(process.execPath, [
      lifecycleInjector, "--watch", "--port", String(port), "--browser-id", id,
      "--theme-dir", artDir, "--pause-file", pause,
    ], {
      cwd: lifecycleFixture, windowsHide: true,
      env: { ...process.env, CODEX_DREAM_SKIN_DATA_ROOT: dir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const instance = { child, dir, artDir, pause, owner, events: [], error: "", exit: undefined };
    children.add(instance);
    let pending = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop();
      for (const line of lines) {
        if (line.startsWith("{")) instance.events.push(JSON.parse(line));
      }
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { instance.error += chunk; });
    child.once("exit", (code) => { instance.exit = code; });
    return instance;
  }

  async function quitLifecycle(instance) {
    const { token } = JSON.parse(await fsp.readFile(instance.owner, "utf8"));
    await fsp.writeFile(`${instance.owner}.stop`, token);
    await until(() => instance.exit !== undefined, "controlled lifecycle exit");
    assert.equal(instance.exit, 0, instance.error);
    assert.equal(instance.events.at(-1).state, "EXITED");
    await assert.rejects(fsp.stat(instance.owner), { code: "ENOENT" });
  }
  return { startLifecycleServer, launchLifecycleWatcher, quitLifecycle };
}

function assertNoProtocol(stub) {
  assert.equal(stub.stats.upgrades, 0);
  assert.equal(stub.stats.commands, 0);
  assert.equal(stub.stats.listenerEnables, 0);
  assert.equal(stub.stats.cleanupCalls.length, 0);
  assert.equal(stub.stats.earlyRegistrations.length, 0);
}

const disruptions = [
  "combined", "page", "storm", "cold", "duplicate", "race", "breaker",
  "windows", "windows-stale", "windows-late", "windows-resume", "rotate", "conflict", "quarantine"
];
for (const mode of disruptions) {
  test("watcher " + mode, async t => {
    const { startLifecycleServer, launchLifecycleWatcher, quitLifecycle } = await scenario(t);
    const timeline=[];
    const record=(phase,a,stub)=>timeline.push({phase,ms:Math.round(performance.now()),exit:a.exit??null,
     state:a.events.at(-1)?.state||null,deliveries:stub.stats.mainInjects.length,cleanups:stub.stats.cleanupCalls.length,
     registrations:stub.stats.earlyRegistrations.length,removals:stub.stats.earlyRemovals.length,upgrades:stub.stats.upgrades});
     const {stub,port}=await startLifecycleServer({includeSecondWindow:mode.startsWith("windows"),failRemoval:mode==="quarantine",
       evaluate(_id,expr){
         if(expr.includes('expectedGeneration ='))return mode!=="conflict";
         if(expr.includes("excludedPetSurface")&&expr.includes("markers"))return {codex:true,excludedPetSurface:false,markers:{shell:true}};
         return true;
       }});
     const a=await launchLifecycleWatcher(port,stub.browserId,mode==="cold");
     if(mode==="cold"){
      await until(()=>a.events.at(-1)?.state==="DORMANT","cold pause");await sleep(220);
      assertNoProtocol(stub);record('dormant',a,stub);
      await fsp.unlink(a.pause);
     }
     await until(()=>a.events.some(e=>e.state==="ACTIVE")&&stub.stats.mainInjects.length>0,"initial");
     await sleep(120);record('start',a,stub);
     const initial=a.events[0].runId;
     async function checkFault(){
      if(mode==="rotate"){
       stub.disconnectBrowser();await until(()=>a.exit!==undefined,"different browser");
       assert.equal(a.exit,3);assert.equal(stub.stats.mainInjects.length,1);
       record("different-browser",a,stub);
       const b=await launchLifecycleWatcher(port,"mock-replacement",false,a.dir);
       await until(()=>b.events.some(e=>e.state==="ACTIVE")&&stub.stats.mainInjects.length>1,"new browser");
       assert.notEqual(b.events[0].runId,initial);await quitLifecycle(b);record("replacement-exit",b,stub);
      } else if(mode==="duplicate"){
       const n=stub.stats.upgrades,b=await launchLifecycleWatcher(port,stub.browserId,false,a.dir);
       await until(()=>b.exit!==undefined,"duplicate refused");assert.notEqual(b.exit,0);
       assert.equal(stub.stats.upgrades,n);assert.equal(a.exit,undefined);record("duplicate-refused",b,stub);
       assert.equal(JSON.parse(await fsp.readFile(a.owner)).runId,initial);await quitLifecycle(a);
      } else if(mode.startsWith("windows")){
       await until(()=>stub.stats.mainInjects.length===2,'both windows');
       const stale=mode==="windows-stale"?1:mode==="windows-late"?2:0;
       stub.removeMain(stale);
       if(mode==='windows-resume')stub.dropAll();
       await sleep(1000);record('one-window',a,stub);
       const detail=JSON.stringify({events:a.events.map(e=>[e.state,e.reason,e.fault]),timeline,errors:a.error});
       assert.equal(a.exit,undefined,detail);assert.equal(a.events.at(-1).state,'ACTIVE',detail);
       assert.equal(stub.stats.mainInjects.filter(x=>x==='MAIN_WIN_1').length,1,detail);
       assert.equal(stub.stats.mainInjects.filter(x=>x==='MAIN_WIN_2').length,mode==='windows-resume'?2:1,detail);
       assert.equal(stub.stats.cleanupCalls.length,0,detail);
       await quitLifecycle(a);assert.deepEqual(stub.stats.cleanupCalls,['MAIN_WIN_2']);
      } else if(mode==="quarantine"||mode==="conflict"){
       if(mode==='quarantine')await fsp.writeFile(a.pause,"probe");else stub.dropPage();
       await until(()=>a.exit!==undefined,"quarantine");
       assert.equal(a.exit,4);assert.equal(a.events.at(-1).reason,'cleanup-unverified-owner-receipt-retained');
       if(mode==='conflict')assert.equal(stub.stats.cleanupCalls.length,0);
       const old=await fsp.readFile(a.owner,"utf8");record('quarantined',a,stub);
       assert.equal(stub.stats.mainInjects.length,1);
       const prior=stub.stats.upgrades;const b=await launchLifecycleWatcher(port,stub.browserId,false,a.dir);
       await until(()=>b.exit!==undefined,"unverified owner must not be replaced");
       assert.notEqual(b.exit,0);assert.equal(stub.stats.upgrades,prior);
       assert.equal(await fsp.readFile(a.owner,"utf8"),old);
       record('quarantine-held',b,stub);
      } else if(mode==='breaker'){
       for(let i=1;i<=5;i++){
        stub.dropPage();await until(()=>stub.stats.mainInjects.length>i,"pre-breaker recovery");await sleep(70);
       }
       stub.dropPage();await until(()=>a.events.at(-1)?.state==="DORMANT"||a.exit!==undefined,"breaker");
       assert.equal(a.events.at(-1).fault,'transport-flapping');await fsp.stat(a.pause);
       const n=stub.stats.upgrades;await sleep(550);assert.equal(stub.stats.upgrades,n);
       assert.equal(stub.stats.mainInjects.length,6);record("circuit-open",a,stub);await quitLifecycle(a);
      } else if(mode==='race'){
       stub.dropPage();await fsp.writeFile(a.pause,'pause');
       await until(()=>a.events.at(-1)?.state==="DORMANT"||a.exit!==undefined,"pause during transport loss");
       assert.equal(a.events.at(-1)?.reason,"teardown-complete");record("race-paused",a,stub);
       const n=stub.stats.upgrades;await sleep(350);assert.equal(stub.stats.upgrades,n);
       assert.equal(stub.stats.cleanupCalls.length,1);await quitLifecycle(a);
      } else throw Error("unknown test case "+mode);
     }
     if(!['combined','page','storm','cold'].includes(mode)){await checkFault()}else{
     for(let i=0;i<(mode==='storm'?4:1);i++){
      const n=stub.stats.mainInjects.length;
      if(mode==='page')stub.dropPage();else stub.dropAll();
      await until(()=>a.exit!==undefined||stub.stats.mainInjects.length>n,"recover after socket loss");
      await sleep(160);
      record('resume-'+i,a,stub);
      if(a.exit!==undefined)break;
      assert.equal(a.events.at(-1).runId,initial);
      assert.equal(stub.stats.mainInjects.length,n+1);
      assert.equal(stub.stats.cleanupCalls.length,0,'art cleared on short socket loss');
     }
     if(a.exit===undefined){
      await fsp.writeFile(a.pause,"probe");await until(()=>a.events.at(-1)?.state==="DORMANT"||a.exit!==undefined,"pause");
      record("paused",a,stub);
      assert.equal(stub.stats.cleanupCalls.length,1);
      await fsp.unlink(a.pause);
      await until(()=>a.events.at(-1)?.state==="ACTIVE"&&stub.stats.mainInjects.length>timeline.at(-1).deliveries,"reactivate");
      await sleep(100);record("reactivated",a,stub);await quitLifecycle(a);record('clean-exit',a,stub);
     }
     assert.equal(a.exit,0,"Watcher did not survive");
     assert.equal(stub.stats.cleanupCalls.length,2);
     }
  });
}

for (const variant of ["paired", "paired-new-off", "paired-rebuild"]) {
  test("watcher " + variant, async t => {
    const { startLifecycleServer, launchLifecycleWatcher, quitLifecycle } = await scenario(t);
    const html='<div id="root"><div data-app-shell-active-page="true"><main data-app-shell-main-surface="default" data-codex-history-swipe-page="true"><div class="thread-scroll-container" data-app-action-timeline-scroll><div data-thread-find-target="conversation"><i data-local-conversation-user-anchor></i></div></div><div data-codex-composer-root data-composer-placement="thread"><button data-composer-navigation-target="reasoning"></button><button data-composer-navigation-target="permissions"></button></div></main></div></div>';
    const dom=new JSDOM('<!doctype html><html><head></head><body>'+html+'</body></html>',{url:'app://-/index.html',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:new VirtualConsole()});
    t.after(() => dom.window.close());
    const w=dom.window,g=()=>w.__CODEX_DREAM_SKIN_HOST_GUARD__,s=()=>w.__CODEX_DREAM_SKIN_STATE__,art=()=>s()?.getDiagnostics().artCacheKeys.length;
    const cache=new Map(),revoked=[];let n=0;
    Object.defineProperty(w,'localStorage',{value:{getItem:k=>cache.get(k)??null,setItem:(k,v)=>cache.set(k,v)}});
    w.URL.createObjectURL=()=> 'blob:test-only-'+(++n);w.URL.revokeObjectURL=x=>revoked.push(x);
    w.matchMedia=()=>new w.EventTarget();w.navigation=new w.EventTarget();
    w.electronBridge={sendMessageFromView(){throw Error('unwanted bridge')},getSystemThemeVariant:()=>'light'};
    let stub,watch,cut=false,injected=false;

    const writes=[];
    const trace=[],errors=[],preloads=[],toggleAcks=[];
    const log=phase=>trace.push({phase,ms:Math.round(performance.now()),enabled:s()?.wallpaperEnabled,art:art(),packetCount:preloads.length,hasLayer:!!w.document.querySelector('#dream-skin-wallpaper-layer'),url:!!s()?.artUrl});
    const event='__CODEX_DREAM_SKIN_SET_WALLPAPER_ENABLED__';
    w.console.info=(kind,v)=>{if([event,'__CODEX_DREAM_SKIN_REQUEST_ART__'].includes(kind))stub.emitConsole('MAIN_WIN_1',kind,v)};

     const server=await startLifecycleServer({
      evaluate(_id,expr){
       if(expr.includes('excludedPetSurface')&&expr.includes('markers')&&!expr.includes('installHostModeGuard'))return {codex:true,excludedPetSurface:false,markers:{shell:true}};
       if(expr.includes('.preloadArt')&&!expr.includes('installHostModeGuard'))preloads.push({size:expr.length,when:Date.now()});
       if(expr.includes('acknowledge?.(')&&!expr.includes('installHostModeGuard'))toggleAcks.push({when:Date.now()});
       try{
        const value=w.eval(expr);
        if(cut&&!injected&&expr.includes('return { warm:')&&value?.warm===false){
          injected=true;
          if(variant==='paired-rebuild'){
            const main=w.document.querySelector('main');main.replaceWith(main.cloneNode(true));
          }else if(variant==='paired-new-off')s().setWallpaperEnabled(false);
        }
        return value;
       }catch(error){errors.push(String(error).slice(0,130));throw error}
      }
     });
     stub=server.stub;
     watch=await launchLifecycleWatcher(server.port,stub.browserId,true);
     await until(()=>watch.events.at(-1)?.state==='DORMANT','initial pause');
     const folder=watch.dir;
     await writeTheme(path.join(folder,'themes','night-default'),'night-default',true);
     const prefs=path.join(folder,'theme-preferences.json');
     await fsp.writeFile(prefs,JSON.stringify({schemaVersion:1,autoAppearance:true,autoMode:'codex',dayTheme:'guard-fixture',nightTheme:'night-default',wallpaperEnabled:true,themes:{}}));
     await fsp.unlink(watch.pause);
     await until(()=>s()?.wallpaperEnabled,'initial payload');log('active');
     await until(()=>art()===2,'two distinct images');log('warmed');
     const change=async enabled=>{
      s().setWallpaperEnabled(enabled);
      await until(()=>!g().preferences.pending(),'real watcher ACK '+enabled);
      const file=JSON.parse(await fsp.readFile(prefs,'utf8'));
      const record=g().preferences.current();
      assert.equal(file.wallpaperEnabled,enabled);
      assert.equal(file.wallpaperPreference.version,record.version);
      assert.equal(file.wallpaperPreference.id,record.id);
      writes.push({version:record.version,enabled,idMatches:true});
      assert.equal(s().wallpaperEnabled,enabled);
     };
     await change(false);log('off');
     const page=w.document.querySelector('[data-app-shell-active-page]');
     page.setAttribute('data-settings-panel-slug','appearance');await sleep(110);
     assert.ok(!s()&&!w.__CODEX_DREAM_SKIN_ART_CACHE__,'protected page retained art');
     log('released');
     page.removeAttribute('data-settings-panel-slug');await sleep(130);
     assert.ok(s()&&!s().wallpaperEnabled);assert.equal(art(),0,'stale data during OFF');
     log('back-off');
     if(variant==='paired-new-off'){
       cut=true;s().setWallpaperEnabled(true);
       await until(()=>injected&&!g().preferences.pending(),'interleaved OFF');
       await sleep(1200);
       assert.equal(s().wallpaperEnabled,false);assert.equal(art(),0);
       const stored=JSON.parse(await fsp.readFile(prefs,'utf8'));
       assert.equal(stored.wallpaperPreference.enabled,false);
       assert.equal(stored.wallpaperPreference.id,g().preferences.current().id);
       log('off-during-transfer');
     }else if(variant==='paired-rebuild')cut=true;
     await change(true);
     await sleep(1900);log('back-on');
     if(variant!=='paired')assert.equal(injected,true);
     assert.ok(s().artUrl,'missing active image');
     assert.equal(art(),2,'counterpart wrongly treated as still resident');
     const packets=preloads.length;
     await change(false);await sleep(120);await change(true);await sleep(1450);log('fast-pair');
     assert.equal(art(),2);assert.equal(preloads.length,packets,'duplicate warm transfer');
     assert.equal(errors.length,0);
     await quitLifecycle(watch);
     assert.ok(!g()&&!s()&&!w.__CODEX_DREAM_SKIN_ART_CACHE__);
     assert.equal(n,revoked.length,'blob URL leak');
     log('exit');
    assert.ok(writes.every(item => item.idMatches));
    assert.ok(toggleAcks.length > 0);
  });
}
