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
if ($others.Count) { throw 'Another Watcher may control the production port' }
${checkListener ? "" : "exit 0"}
$listeners = @(Get-NetTCPConnection -LocalPort ${port} -State Listen)
if ($listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne '127.0.0.1') { throw 'Unexpected production listener' }
$owner = $listeners[0].OwningProcess
$hostProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $owner"
$pkg = @(Get-AppxPackage -Name OpenAI.Codex)
if ($pkg.Count -ne 1 -or $pkg[0].PackageFamilyName -ne 'OpenAI.Codex_2p2nqsd0c76g0' -or
    $pkg[0].SignatureKind -ne 'Store' -or $pkg[0].Status -ne 'Ok' -or
    $hostProcess.CommandLine -notmatch '(?:^|\\s)--remote-debugging-port=${port}(?:\\s|$)' -or
    $hostProcess.ExecutablePath -ne (Join-Path $pkg[0].InstallLocation 'app/ChatGPT.exe') -or
    $hostProcess.Name -ne 'ChatGPT.exe' -or !$hostProcess.ExecutablePath -or
    !$hostProcess.ExecutablePath.StartsWith(($pkg[0].InstallLocation.TrimEnd('\\') + '\\'), [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Production listener is outside the registered Codex package'
}
[pscustomobject]@{pid=$owner; packageVersion=$pkg[0].Version.ToString(); started=($hostProcess.CreationDate).ToUniversalTime().ToString('o')} | ConvertTo-Json -Compress
`;
  const { stdout } = await runFile("C:\\Program Files\\PowerShell\\7\\pwsh.exe",
    ["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true, timeout: 7000 });
  return checkListener ? JSON.parse(stdout) : null;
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

// Both kernel locks must already be held. A dead PID alone is insufficient.
async function retireDeadOwner(lockPath, statusPath, owner) {
  if (!markerPresent(lockPath)) return null;
  const blocked = new Error("Watcher ownership receipt already exists. Recovery requires a verified dead owner.");
  if (!lstatSync(lockPath).isFile() || markerPresent(lockPath + ".stop")) throw blocked;
  const raw = await fs.readFile(lockPath, "utf8");
  const prior = JSON.parse(raw);
  if (!Number.isSafeInteger(prior.pid) || prior.pid <= 0 || prior.port !== owner.port ||
      prior.script !== owner.script || prior.executable !== owner.executable ||
      !/^[a-z0-9._-]{1,200}$/i.test(prior.browserId) ||
      !Number.isFinite(Date.parse(prior.startedAt)) || !Array.isArray(prior.argv) ||
      !prior.argv.includes("--watch") || !/^[a-f0-9]{64}$/i.test(prior.sha256)) throw blocked;
  try {
    process.kill(prior.pid, 0);
    throw blocked;
  } catch (error) {
    if (error.code !== "ESRCH") throw blocked;
  }
  if (prior.version === "h3-c2") {
    if (prior.sha256 !== "def0bba528e0c2d535e19b5673775938b8c9097d4342fc960959baf508e6362f" ||
        prior.browserId === owner.browserId || !prior.argv.includes(prior.browserId)) throw blocked;
  } else {
    const expectedArguments = [...owner.argv];
    const browserIndex = expectedArguments.indexOf("--browser-id");
    if (browserIndex < 0 || browserIndex + 1 >= expectedArguments.length) throw blocked;
    expectedArguments[browserIndex + 1] = prior.browserId;
    if (prior.version !== RELEASE || !prior.runId || prior.engineHash !== owner.engineHash ||
        prior.sha256 !== owner.sha256 || JSON.stringify(prior.argv) !== JSON.stringify(expectedArguments)) throw blocked;
    const status = JSON.parse(await fs.readFile(statusPath, "utf8"));
    if (status.runId !== prior.runId || status.pid !== prior.pid ||
        status.sha256 !== prior.sha256 || status.engineHash !== prior.engineHash ||
        status.browserId !== prior.browserId || !["STARTING", "RECOVERING", "DORMANT", "READY", "ACTIVE"].includes(status.state) ||
        ["activation-blocked", "safety-pause"].includes(status.reason)) throw blocked;
  }
  if (await fs.readFile(lockPath, "utf8") !== raw) throw blocked;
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
  let lastStatus;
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
    const retiredPid = await retireDeadOwner(lockPath, statusPath, owner);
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
        if (/outside the registered|Another Watcher|Unexpected production listener|Fresh browserId|Host changed/.test(error.message) &&
            production) {
          safePause("identity-rejected");
          status("DORMANT", "safety-pause");
        }
        if (!quitting) await delay(Math.min(5000, 400 * 2 ** Math.min(failures - 1, 4)));
        continue;
      }
      lastBlock = null;
      safetyReason = null;
      generation++;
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

      if (owned && assertOwner()) status("EXITED", process.exitCode === 4 ? "cleanup-unverified-owner-receipt-retained" : "owner-released");
      if (owned && process.exitCode !== 4 && await fs.readFile(lockPath, "utf8").catch(() => null) === ownerText) {
        await fs.unlink(lockPath);
      }
    } finally {
      await Promise.all(owners.map((owner) => new Promise((resolve) => owner.close(resolve))));
    }

  }
}
