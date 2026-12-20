import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const runFile = promisify(execFile);
const RELEASE = "omega-1";
const PRODUCTION_PORT = 9335;
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

function markerPresent(file) {
  try {
    // Unexpected entries and read failures keep the watcher paused.
    return Boolean(lstatSync(file, { throwIfNoEntry: false }));
  } catch {
    return true;
  }
}

async function acquireOwnership(key) {
  const address = process.platform === "win32" ? `\\\\.\\pipe\\${key}` : `\0${key}`;
  const server = net.createServer((socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ path: address, exclusive: true }, resolve);
  }).catch((error) => {
    if (error.code === "EADDRINUSE") throw new Error(`Watcher ownership is already held: ${key}`);
    throw error;
  });
  return server;
}

async function checkEntry(options, script) {
  const equal = (left, right) => process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
  const pauseDir = path.dirname(options.pauseFile);
  const dataDir = await fs.realpath(pauseDir);
  const themeDir = await fs.realpath(options.themeDir);
  const configuredRoot = process.env.CODEX_DREAM_SKIN_DATA_ROOT;
  if (!equal(path.dirname(themeDir), dataDir) ||
      (configuredRoot && !equal(await fs.realpath(configuredRoot), dataDir))) {
    throw new Error("Watcher pause marker, active theme, and preferences must share one data root");
  }
  const formal = path.basename(dataDir).toLowerCase() === "runtime-data" &&
      markerPresent(path.resolve(dataDir, "../scripts/launch-codex.ps1"));
  if (!formal && options.port !== PRODUCTION_PORT) return dataDir;
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) throw new Error("Invalid host port");
  if (process.platform !== "win32") throw new Error("Production port requires Windows");
  const engineScript = path.resolve(dataDir, "../candidate/engine/scripts/injector.mjs");
  if (!equal(path.resolve(script), engineScript) ||
      !equal(options.themeDir, path.join(dataDir, "active-theme")) ||
      !equal(options.pauseFile, path.join(dataDir, "skin.paused")) ||
      !equal(await fs.realpath(script), engineScript) ||
      !equal(pauseDir, dataDir) || !equal(themeDir, options.themeDir) ||
      !markerPresent(path.resolve(dataDir, "../scripts/launch-codex.ps1"))) {
    throw new Error("Production requires the genuine launcher-recognized engine and data paths");
  }
  return dataDir;
}

async function inspectProductionHost(port, checkListener = true) {
  // Keep process arguments local. The only data returned by this command is the host receipt.
  const command = `
$ErrorActionPreference = 'Stop'
$others = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object {
    $_.ProcessId -ne ${process.pid} -and
    (!$_.CommandLine -or
      ($_.CommandLine -match '(?i)injector[.]mjs' -and
        ($_.CommandLine -notmatch '(?i)--port(?:=|\\s)' -or $_.CommandLine -match '(?i)--port(?:=|\\s+)["'']?${port}(?:["'']|\\s|$)')))
})
if ($others.Count) { exit 71 }
${checkListener ? "" : "exit 0"}
# Avoid the expensive NetTCPIP provider startup. Corroborate both address
# families with the kernel listener snapshot and fail closed on disagreement.
$endpoints = @([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object Port -eq ${port})
if (!$endpoints.Count) {exit 74}
if ($endpoints.Count -ne 1 -or $endpoints[0].Address.ToString() -ne '127.0.0.1') {exit 72}
$lines = @(& "$env:SystemRoot\\System32\\netstat.exe" -ano)
if ($LASTEXITCODE -ne 0) {exit 74}
$listeners = @(foreach ($line in $lines) {
  if ($line -match '^\\s*TCP\\s+(\\S+):${port}\\s+(?:0[.]0[.]0[.]0|\\[::\\]):0\\s+\\S+\\s+(\\d+)\\s*$') {
    [pscustomobject]@{address=$Matches[1];pid=[int]$Matches[2]}
  }
})
if (!$listeners.Count) {exit 74}
if ($listeners.Count -ne 1 -or $listeners[0].address -ne '127.0.0.1') {exit 72}
$owner = $listeners[0].pid
$hostProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $owner"
$pkg = @(Get-AppxPackage -Name OpenAI.Codex)
if ($pkg.Count -ne 1 -or $pkg[0].PackageFamilyName -ne 'OpenAI.Codex_2p2nqsd0c76g0' -or
    $pkg[0].SignatureKind -ne 'Store' -or $pkg[0].Status -ne 'Ok' -or
    $hostProcess.CommandLine -notmatch '(?:^|\\s)--remote-debugging-port=${port}(?:\\s|$)' -or
    $hostProcess.ExecutablePath -ne (Join-Path $pkg[0].InstallLocation 'app/ChatGPT.exe') -or
    $hostProcess.Name -ne 'ChatGPT.exe' -or !$hostProcess.ExecutablePath -or
    !$hostProcess.ExecutablePath.StartsWith(($pkg[0].InstallLocation.TrimEnd('\\') + '\\'), [StringComparison]::OrdinalIgnoreCase)) {
  exit 73
}
[pscustomobject]@{pid=$owner; packageVersion=$pkg[0].Version.ToString(); started=($hostProcess.CreationDate).ToUniversalTime().ToString('o')} | ConvertTo-Json -Compress
`;
  try {
    const { stdout } = await runFile("C:\\Program Files\\PowerShell\\7\\pwsh.exe",
      ["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true, timeout: 12000 });
    if (!checkListener) return null;
    const receipt = JSON.parse(stdout);
    if (!Number.isSafeInteger(receipt?.pid) || receipt.pid <= 0 || !receipt.started || !receipt.packageVersion)
      throw new Error("invalid receipt");
    return receipt;
  } catch (error) {
    throw classifyProbeFailure(error);
  }
}

export function classifyProbeFailure(error) {
  const verdict = !error.killed && new Map([[71,"competing-watcher"],[72,"unexpected-listener"],[73,"untrusted-package"]]).get(error.code);
  return Object.assign(new Error(verdict || (error.killed ? "host-probe-timeout" : "host-probe-unavailable")),
    { identityDenied: Boolean(verdict) });
}

async function fingerprint(script) {
  const dir = path.resolve(path.dirname(script), "..");
  const relatives = [];
  for (const entry of await fs.readdir(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error("Unexpected linked engine file");
    if (entry.isFile()) relatives.push(path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
  }
  const digest = createHash("sha256");
  for (const relative of relatives.sort()) {
    const hash = createHash("sha256").update(await fs.readFile(path.join(dir, relative))).digest("hex");
    digest.update(relative + "=" + hash + "\n");
  }
  return digest.digest("hex");
}

// Windows can recycle a PID while a stale receipt still exists. A new process
// must postdate the last receipt and both process APIs must agree twice.
async function verifyFormerProcess(pid, prior, status) {
  const last = Date.parse(status.updatedAt);
  if (process.platform !== "win32" || !Number.isSafeInteger(pid) || pid <= 0 ||
      !Number.isSafeInteger(last) || last < Date.parse(prior.startedAt) || last > Date.now())
    throw new Error("Invalid previous process timeline");
  const {stdout} = await runFile("C:\\Program Files\\PowerShell\\7\\pwsh.exe",
    ["-NoProfile","-NonInteractive","-Command", `
      $ErrorActionPreference = "Stop"
      $id0 = ${pid}
      foreach ($round in 1,2) {
        $a = @(Get-Process)
        $b = @(Get-CimInstance Win32_Process)
        if ($PID -notin $a.Id -or $PID -notin $b.ProcessId) {throw "Incomplete process inventory"}
        $x = @($a | Where-Object Id -eq $id0)
        $y = @($b | Where-Object ProcessId -eq $id0)
        if ($x.Count -or $y.Count) {
          if ($x.Count -ne 1 -or $y.Count -ne 1) {throw "Process identity unstable"}
          $t = ([datetimeoffset]$x[0].StartTime).ToUnixTimeMilliseconds()
          $u = ([datetimeoffset]$y[0].CreationDate).ToUnixTimeMilliseconds()
          if ([math]::Abs($t-$u) -gt 1 -or [math]::Min($t,$u) -le ${last} + 1000) {throw "Prior process still possible"}
        }
        if ($round -eq 1) {Start-Sleep -Milliseconds 250}
      }
      "verified"
    `], {windowsHide:true,timeout:10000});
  if (stdout.trim() !== "verified") throw new Error("Unverified previous process");
}

// Both kernel locks must already be held. A dead PID alone is insufficient.
async function retireDeadOwner(lockPath, statusPath, owner, context) {
  if (!markerPresent(lockPath)) return null;
  const blocked = () => new Error("Watcher ownership receipt already exists. Recovery requires a verified dead owner.");
  if (!lstatSync(lockPath).isFile() || markerPresent(lockPath + ".stop")) throw blocked();
  const raw = await fs.readFile(lockPath, "utf8");
  const prior = JSON.parse(raw);
  if (!Number.isSafeInteger(prior.pid) || prior.pid <= 0 || prior.port !== owner.port ||
      prior.script !== owner.script || prior.executable !== owner.executable ||
      !/^[a-z0-9._-]{1,200}$/i.test(prior.browserId) ||
      !Number.isFinite(Date.parse(prior.startedAt)) || !Array.isArray(prior.argv) ||
      !prior.argv.includes("--watch") || !/^[a-f0-9]{64}$/i.test(prior.sha256)) throw blocked();
  let ambiguousPid = false;
  try { process.kill(prior.pid, 0); ambiguousPid = true; }
  catch (error) {
    if (error.code === "EPERM") ambiguousPid = true;
    else if (error.code !== "ESRCH") throw blocked();
  }
  if (ambiguousPid && (!context.production || prior.version !== RELEASE)) throw blocked();
  {
    const expectedArguments = [...owner.argv];
    const browserIndex = expectedArguments.indexOf("--browser-id");
    if (browserIndex < 0 || browserIndex + 1 >= expectedArguments.length) throw blocked();
    expectedArguments[browserIndex + 1] = prior.browserId;
    if (prior.version !== RELEASE || !prior.runId || !prior.engineHash ||
        prior.sha256 !== owner.sha256 || JSON.stringify(prior.argv) !== JSON.stringify(expectedArguments)) throw blocked();
    const statusRaw = await fs.readFile(statusPath, "utf8");
    const status = JSON.parse(statusRaw);
    if (status.runId !== prior.runId || status.pid !== prior.pid ||
        status.sha256 !== prior.sha256 || status.engineHash !== prior.engineHash ||
        status.browserId !== prior.browserId) throw blocked();
    // Only an identical, verified build can inherit a stale receipt.
    if (prior.engineHash !== owner.engineHash) throw blocked();
    if (ambiguousPid) await verifyFormerProcess(prior.pid, prior, status);
    if (status.state === "EXITED" && status.reason === "cleanup-unverified-owner-receipt-retained") {
      // Quarantine belongs to the old browser. Never bypass it in a live browser,
      // on pause, or merely because a caller supplied a different browser ID.
      const {production, probe, options, initialPause} = context;
      const dir = path.dirname(lockPath);
      const permit = () => !initialPause && !markerPresent(options.pauseFile) &&
        !markerPresent(lockPath + ".stop") && !markerPresent(path.join(dir,"managed.stop"));
      if (!permit() || prior.browserId === owner.browserId || status.script !== prior.script ||
          status.version !== prior.version || status.event !== "watcher-lifecycle") throw blocked();
      if (production) {
        const host = await inspectProductionHost(owner.port);
        const oldPid = status.hostPid;
        if (!Number.isSafeInteger(oldPid) || oldPid <= 0 || oldPid === host.pid) throw blocked();
        await verifyFormerProcess(oldPid, prior, status);
      }
      if (!await probe(permit) || !permit() ||
          await fs.readFile(statusPath,"utf8") !== statusRaw) throw blocked();
    } else if (!["STARTING", "RECOVERING", "DORMANT", "READY", "ACTIVE"].includes(status.state) ||
        ["activation-blocked", "safety-pause"].includes(status.reason)) throw blocked();
  }
  if (await fs.readFile(lockPath, "utf8") !== raw || markerPresent(lockPath + ".stop")) throw blocked();
  await fs.rename(lockPath, lockPath + ".retired-" + randomUUID());
  return prior.pid;
}

export async function superviseWatcher(options, { script, probe, activate }) {
  if (!options.pauseFile) throw new Error("Watcher requires --pause-file");
  const initialPause = markerPresent(options.pauseFile);
  const dataDir = await checkEntry(options, script);
  process.env.CODEX_DREAM_SKIN_DATA_ROOT = dataDir;
  const production = options.port === PRODUCTION_PORT || (path.basename(dataDir).toLowerCase() === "runtime-data" &&
    markerPresent(path.resolve(dataDir, "../scripts/launch-codex.ps1")));
  const receiptPort = production ? PRODUCTION_PORT : options.port;
  if (production) await inspectProductionHost(options.port, false);
  const lockPath = path.join(path.dirname(options.pauseFile), `watcher-${receiptPort}.owner.json`);
  const stopPath = `${lockPath}.stop`;
  const token = randomUUID();
  const digest = createHash("sha256").update(await fs.readFile(script)).digest("hex");
  const engineHash = await fingerprint(script);
  const runId = randomUUID();
  const statusPath = path.join(dataDir, `watcher-${receiptPort}.status.json`);
  const owner = {
    engineHash, runId,
    token, pid: process.pid, executable: process.execPath, script,
    argv: process.argv.slice(2), version: RELEASE, sha256: digest, browserId: options.browserId,
    port: options.port, startedAt: new Date().toISOString(),
  };
  const owners = [];

  const ownerText = JSON.stringify(owner) + "\n";
  let owned = false;
  let quitting = false;
  let lifecycle;
  let activeController;
  let lastBlock;
  let heartbeat;
  let lastStatus, verifiedHostPid;
  let failures = 0;
  let safetyReason = null;
  let generation = 0;
  function publish(record) {
    const temp = statusPath + "." + runId + ".tmp";
    const { heapUsed, rss } = process.memoryUsage();
    const telemetry = { heapUsed, rss, cpu: process.cpuUsage(), uptime: process.uptime() };
    writeFileSync(temp, JSON.stringify({ ...record, updatedAt: new Date().toISOString(), telemetry }) + "\n");
    // Short Windows sharing violations can occur while a reader is opening the receipt.
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(temp, statusPath);
        break;
      } catch (error) {
        if (attempt >= 5 || !["EBUSY", "EPERM", "EACCES"].includes(error.code)) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * (attempt + 1));
      }
    }
  }
  function status(next, reason, fields = {}) {
    lifecycle = next;
    lastStatus = { event: "watcher-lifecycle", state: next, reason, version: RELEASE,
      pid: process.pid, script, sha256: digest, browserId: options.browserId,
      runId, generation, engineHash, ...fields };
    publish(lastStatus);
    console.log(JSON.stringify(lastStatus));
  }
  function safePause(reason) {
    try { writeFileSync(options.pauseFile, "", { flag: "wx" }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    safetyReason = reason;
    status("DEGRADED", reason);
    activeController?.abort(reason);
  }
  function assertOwner() {
    return readFileSync(lockPath, "utf8") === ownerText;
  }
  function stopRequested() {
    if (!markerPresent(stopPath)) return false;
    try { return readFileSync(stopPath, "utf8").trim() === token; }
    catch { return false; }
  }
  function requestExit() {
    quitting = true;
    activeController?.abort("process-exit");
  }
  let ownerCheckedAt = 0;
  function fence(force = true) {
    if (quitting || activeController?.signal.aborted) return false;
    if (stopRequested()) { requestExit(); return false; }
    try {
      const now = performance.now();
      if (force || now - ownerCheckedAt >= 1000) {
        if (!assertOwner()) { requestExit(); return false; }
        ownerCheckedAt = now;
      }
    } catch { requestExit(); return false; }
    return !markerPresent(options.pauseFile);
  }
  try {
    owners.push(await acquireOwnership(`dreamskin-watcher-port-${options.port}`));
    const canonicalRoot = process.platform === "win32" ? dataDir.toLowerCase() : dataDir;
    const dataKey = createHash("sha256").update(canonicalRoot).digest("hex");
    owners.push(await acquireOwnership(`dreamskin-watcher-data-${dataKey}`));
    const retiredPid = await retireDeadOwner(lockPath, statusPath, owner, {production, probe, options, initialPause});
    // Publish the status first. A hard link exposes only a complete owner receipt
    // and refuses to replace an incumbent, even if a non-cooperating process raced us.
    const pending = lockPath + "." + runId + ".pending";
    const handle = await fs.open(pending, "wx");
    try {
      try {
        await handle.writeFile(ownerText);
        await handle.sync();
      } finally {
        await handle.close();
      }
      publish({ event: "watcher-lifecycle", state: "STARTING", reason: "claiming-owner",
        pid: owner.pid, script, version: RELEASE, runId, generation, engineHash,
        sha256: digest, browserId: owner.browserId });
      await fs.link(pending, lockPath);
    } finally {
      await fs.unlink(pending).catch(() => {});
    }
    owned = true;
    for (const signal of SIGNALS) process.on(signal, requestExit);
    if (retiredPid) status("RECOVERING", "verified-dead-owner", { retiredPid });
    heartbeat = setInterval(() => {
      try { publish(lastStatus); }
      catch { requestExit(); }
    }, 60000);
    status("DORMANT", initialPause ? "startup-pause-file" : "startup-preflight");
    while (!quitting) {
      if (!fence(false)) {
        if (!quitting) await delay(200);
        continue;
      }
      let host;
      let transport;
      try {
        if (production) host = await inspectProductionHost(options.port);
        if (!fence()) continue;
        transport = await probe(fence);
        if (!transport || !fence()) continue;
        if (host) {
          const current = await inspectProductionHost(options.port);
          if (!fence()) continue;
          if (host.pid !== current.pid || host.started !== current.started) {
            throw new Error("Listening host changed during verification");
          }
          // The Windows owner check may take time. Resolve the browser identity again.
          transport = await probe(fence);
          if (!transport || !fence()) continue;
        }
      } catch (error) {
        if (error.message !== lastBlock && fence()) {
          lastBlock = error.message;
          status("DORMANT", "activation-blocked", { detail: lastBlock });
        }
        failures++;
        if ((error.identityDenied || /^(Fresh browserId|Host changed)/.test(error.message) || failures >= 4) &&
            production) {
          safePause(error.identityDenied || /^(Fresh browserId|Host changed)/.test(error.message) ? "identity-rejected" : "probe-retries-exhausted");
          status("DORMANT", "safety-pause");
        }
        if (!quitting) await delay(Math.min(5000, 400 * 2 ** Math.min(failures - 1, 4)));
        continue;
      }
      lastBlock = null;
      safetyReason = null;
      generation++;
      verifiedHostPid = host?.pid;
      status("READY", "fresh-host-and-targets-verified", { hostPid: host?.pid ?? null });
      activeController = new AbortController();
      const controller = activeController;
      const monitor = setInterval(() => {
        if (!fence(false) && !controller.signal.aborted) controller.abort("pause-file");
      }, 100);
      const active = () => {
        if (!controller.signal.aborted && markerPresent(options.pauseFile)) controller.abort("pause-file");
        return !controller.signal.aborted;
      };
      const onConnected = () => {
        status("ACTIVE", "host-anchor-connected", { hostPid: host?.pid ?? null, packageVersion: host?.packageVersion });
      };
      controller.signal.addEventListener("abort", () => {
        if (lifecycle === "READY" || lifecycle === "ACTIVE") status("PAUSED", controller.signal.reason);
      }, { once: true });
      const activeStarted = performance.now();
      try {
        if (active()) await activate({ transport, active, signal: controller.signal, onConnected, safePause });
      } catch (error) {
        if (!controller.signal.aborted) {
          lastBlock = error.message;
          console.error(`[dream-skin] activation stopped: ${error.message}`);
        }
      } finally {
        clearInterval(monitor);
        // An exception can end a generation without a pause-file event.
        // The next generation never inherits permission from this controller.
        activeController = undefined;
      }
      const paused = controller.signal.aborted;
      if (!paused) controller.abort("generation-ended");
      if (process.exitCode || quitting) break;
      if (paused || performance.now() - activeStarted > 30000) failures = 0;
      if (!paused && ++failures >= 3) {
        safePause("repeated-activation-failure");
        status("DORMANT", "safety-pause");
        continue;
      }
      if (safetyReason) status("DORMANT", "safety-pause", { fault: safetyReason });
      else status("DORMANT", paused ? "teardown-complete" : "activation-ended");
      if (!paused) await delay(400);
    }
  } finally {
    clearInterval(heartbeat);
    for (const signal of SIGNALS) process.off(signal, requestExit);
    try {

      if (owned && assertOwner()) status("EXITED", process.exitCode === 4 ? "cleanup-unverified-owner-receipt-retained" : "owner-released", {hostPid:verifiedHostPid});
      if (owned && process.exitCode !== 4 && await fs.readFile(lockPath, "utf8").catch(() => null) === ownerText) {
        await fs.unlink(lockPath);
      }
    } finally {
      await Promise.all(owners.map((owner) => new Promise((resolve) => owner.close(resolve))));
    }

  }
}
