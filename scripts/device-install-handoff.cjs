#!/usr/bin/env node
'use strict';

// Repo-owned install wrapper that guarantees a real process handoff on an
// in-place upgrade (device_upgrade_process_handoff_2026_07). Both paths resolve
// the EXACT running app process by correlating bundle id -> installed bundle
// path -> a running executable under that path, terminate ONLY that pid, verify
// it exited, overwrite-install the resolved bundle (never a DerivedData glob;
// the app container is preserved), launch terminate-existing, then read back
// bundle id + CFBundleVersion + executable path + a NEW pid that belong to the
// just-installed app. Every ambiguity fails closed WITHOUT signalling anything,
// so a wrong or unresolved target can never kill an unrelated app.
//
// Pure orchestration: every subprocess goes through an injected `command`
// (spawnSync-shaped) so the identity/fail-closed logic is unit-testable with no
// real device or simulator.

const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { readReleaseManifest, releaseHomeDir } = require('./prod-build.cjs');

const DEVICE_ERR = 'DEVICE_INSTALL_HANDOFF';
const SIM_ERR = 'SIM_INSTALL_HANDOFF';
const PROOF_GATE_IDS = Object.freeze([
  'assistant_shows_assistant',
  'chat_list_shows_chats',
  'existing_chat_opens',
  'assistant_after_relaunch',
]);
const RETAINED_BUILDS = 3;

function requireSuccess(result, label) {
  if (!result || result.error || result.status !== 0) {
    const detail = String(result?.stderr || result?.error?.message || `exit ${result?.status}`).trim();
    throw new Error(`${label} failed${detail ? `: ${detail}` : ''}`);
  }
  return result;
}

function run(command, exe, args, label, options = {}) {
  return requireSuccess(command(exe, args, { encoding: 'utf8', ...options }), label).stdout;
}

function runJson(command, exe, args, label, options = {}) {
  const stdout = run(command, exe, args, label, options);
  try {
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`${label} returned invalid JSON: ${error.message}`);
  }
}

// file:///a/b/App.app/ -> /a/b/App.app (trailing slash trimmed)
function urlToPath(url) {
  if (typeof url !== 'string' || !url.startsWith('file://')) return null;
  return decodeURIComponent(url.slice('file://'.length)).replace(/\/+$/, '');
}

// --- devicectl (physical device) --------------------------------------------

// The single installed bundle matching bundleId, or null when not installed.
// More than one match for one bundle id is impossible on a device; treat it as
// a corrupt inventory and fail closed rather than guess.
function resolveInstalledDeviceApp(command, udid, bundleId) {
  const info = runJson(
    command,
    'xcrun',
    ['devicectl', 'device', 'info', 'apps', '--device', udid, '--json-output', '/dev/stdout'],
    `${DEVICE_ERR}:info_apps`,
  );
  const apps = info?.result?.apps;
  if (!Array.isArray(apps)) throw new Error(`${DEVICE_ERR}:info_apps missing result.apps`);
  const matches = apps.filter((app) => app && app.bundleIdentifier === bundleId);
  if (matches.length > 1) {
    throw new Error(`${DEVICE_ERR}:ambiguous_install ${bundleId} matched ${matches.length} bundles`);
  }
  if (matches.length === 0) return null;
  const bundlePath = urlToPath(matches[0].url);
  if (!bundlePath) throw new Error(`${DEVICE_ERR}:install_path_unresolved for ${bundleId}`);
  return { bundlePath, bundleVersion: String(matches[0].bundleVersion ?? ''), name: matches[0].name };
}

// The running pid whose executable lives inside bundlePath. null when the app
// is not running; >1 correlated process is ambiguous and fails closed.
function resolveRunningDevicePid(command, udid, bundlePath) {
  const info = runJson(
    command,
    'xcrun',
    ['devicectl', 'device', 'info', 'processes', '--device', udid, '--json-output', '/dev/stdout'],
    `${DEVICE_ERR}:info_processes`,
  );
  const procs = info?.result?.runningProcesses;
  if (!Array.isArray(procs)) throw new Error(`${DEVICE_ERR}:info_processes missing result.runningProcesses`);
  const prefix = `${bundlePath}/`;
  const pids = procs
    .map((proc) => ({ pid: proc?.processIdentifier, exe: urlToPath(proc?.executable) }))
    .filter((proc) => Number.isInteger(proc.pid) && proc.exe && proc.exe.startsWith(prefix))
    .map((proc) => proc.pid);
  if (pids.length > 1) {
    throw new Error(`${DEVICE_ERR}:ambiguous_process ${pids.length} processes under ${bundlePath}`);
  }
  return pids.length ? pids[0] : null;
}

function terminateDevicePid(command, udid, pid) {
  run(
    command,
    'xcrun',
    ['devicectl', 'device', 'process', 'signal', '--device', udid, '--signal', 'SIGKILL', '--pid', String(pid),
      '--json-output', '/dev/stdout'],
    `${DEVICE_ERR}:signal`,
  );
}

function installDeviceApp(command, udid, appPath) {
  run(
    command,
    'xcrun',
    ['devicectl', 'device', 'install', 'app', '--device', udid, appPath, '--json-output', '/dev/stdout'],
    `${DEVICE_ERR}:install`,
  );
}

function launchDeviceTerminateExisting(command, udid, bundleId) {
  const out = runJson(
    command,
    'xcrun',
    ['devicectl', 'device', 'process', 'launch', '--device', udid, '--terminate-existing', bundleId,
      '--json-output', '/dev/stdout'],
    `${DEVICE_ERR}:launch`,
  );
  const pid = out?.result?.process?.processIdentifier;
  if (!Number.isInteger(pid)) throw new Error(`${DEVICE_ERR}:launch returned no processIdentifier`);
  return pid;
}

// Resolve the exact freshly-built `.app` from `xcodebuild -showBuildSettings`
// (TARGET_BUILD_DIR + FULL_PRODUCT_NAME), never a DerivedData glob that can
// resolve to a stale build. Deploy-hygiene requirement, PENTACLE_MOBILE_BUILD.md.
function resolveBuiltDeviceApp(command, { udid, workspace, scheme, configuration = 'Release' }) {
  const settings = run(
    command,
    'xcrun',
    ['xcodebuild', '-workspace', workspace, '-scheme', scheme, '-configuration', configuration,
      '-destination', `id=${udid}`, '-showBuildSettings'],
    `${DEVICE_ERR}:showBuildSettings`,
  );
  let dir = null;
  let name = null;
  for (const line of settings.split('\n')) {
    const m = line.match(/^\s*(TARGET_BUILD_DIR|FULL_PRODUCT_NAME)\s*=\s*(.+?)\s*$/);
    if (m && m[1] === 'TARGET_BUILD_DIR') dir = m[2];
    if (m && m[1] === 'FULL_PRODUCT_NAME') name = m[2];
  }
  if (!dir || !name) throw new Error(`${DEVICE_ERR}:build_settings_unresolved TARGET_BUILD_DIR/FULL_PRODUCT_NAME`);
  return `${dir}/${name}`;
}

function readAppBundleVersion(command, appPath) {
  return plistValue(command, `${appPath}/Info.plist`, 'CFBundleVersion', DEVICE_ERR);
}

// --- release gate -------------------------------------------------------------
// A host release manifest (prod-build.cjs readReleaseManifest) makes a device
// install a release install: the artifact must carry a clean release stamp for
// the manifest's settings, a first-screen proof record must match that stamp,
// and the build being replaced must have a retained signed copy. Every check
// runs before anything on the device is signalled or installed.

const BUILD_VERSION_RE = /^[0-9]+(\.[0-9]+)*$/;

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function readAppExpoConfig(appPath) {
  try {
    return JSON.parse(fs.readFileSync(path.join(appPath, 'EXConstants.bundle', 'app.config'), 'utf8'));
  } catch (error) {
    return null;
  }
}

function readCleanReleaseStamp(appPath) {
  const extra = readAppExpoConfig(appPath)?.extra;
  const stamp = extra?.release;
  if (!stamp || typeof stamp !== 'object' || typeof stamp.config_sha256 !== 'string') {
    throw new Error(`${DEVICE_ERR}:release_stamp_missing ${appPath} carries no release stamp; build it with the release settings check`);
  }
  if (stamp.dirty !== false || typeof stamp.source_sha !== 'string' || !stamp.source_sha) {
    throw new Error(`${DEVICE_ERR}:release_stamp_dirty ${appPath} was built from uncommitted or unknown source`);
  }
  return { stamp: { source_sha: stamp.source_sha, config_sha256: stamp.config_sha256, dirty: false }, extra };
}

function checkReleaseArtifact(manifest, appPath) {
  const { stamp, extra } = readCleanReleaseStamp(appPath);
  if (stamp.config_sha256 !== manifest.config_sha256) {
    throw new Error(
      `${DEVICE_ERR}:release_stamp_mismatch app settings sha256 ${stamp.config_sha256} is not the manifest's ${manifest.config_sha256}`,
    );
  }
  const assistant = extra?.features?.assistantStreamId;
  if (typeof assistant !== 'string' || !assistant.trim()) {
    throw new Error(`${DEVICE_ERR}:assistant_id_missing the app has no features.assistantStreamId`);
  }
  return stamp;
}

// Returns the record's sha256. Capture paths are relative to the record's folder.
function checkFirstScreenProof(proofPath, stamp) {
  if (!proofPath || !fs.existsSync(proofPath)) {
    throw new Error(`${DEVICE_ERR}:proof_missing a release install needs the first-screen proof record (--proof <file>)`);
  }
  const raw = fs.readFileSync(proofPath);
  let record;
  try {
    record = JSON.parse(raw.toString('utf8'));
  } catch (error) {
    throw new Error(`${DEVICE_ERR}:proof_invalid ${proofPath} is not JSON`);
  }
  if (!record || record.schema_version !== 1) {
    throw new Error(`${DEVICE_ERR}:proof_invalid ${proofPath} must have schema_version 1`);
  }
  for (const key of ['source_sha', 'config_sha256']) {
    if (record[key] !== stamp[key]) {
      throw new Error(`${DEVICE_ERR}:proof_mismatch ${key} differs from the app's stamp; write the header from this build's simulator app`);
    }
  }
  const gates = Array.isArray(record.gates) ? record.gates : [];
  const ids = gates.map((gate) => String(gate?.id));
  const missing = PROOF_GATE_IDS.filter((id) => !ids.includes(id));
  const unknown = ids.filter((id) => !PROOF_GATE_IDS.includes(id));
  const repeated = PROOF_GATE_IDS.filter((id) => ids.indexOf(id) !== ids.lastIndexOf(id));
  if (missing.length || unknown.length || repeated.length) {
    throw new Error(
      `${DEVICE_ERR}:proof_gate the record must list exactly ${PROOF_GATE_IDS.join(', ')} `
      + `(missing: ${missing.join(', ') || 'none'}; unknown: ${unknown.join(', ') || 'none'}; repeated: ${repeated.join(', ') || 'none'})`,
    );
  }
  const recordDir = path.dirname(path.resolve(proofPath));
  const seen = new Set();
  for (const gate of gates) {
    if (gate.passed !== true) throw new Error(`${DEVICE_ERR}:proof_gate ${gate.id} is not passed`);
    const capture = typeof gate.capture === 'string' && gate.capture ? path.resolve(recordDir, gate.capture) : null;
    if (capture && path.relative(recordDir, capture).startsWith('..')) {
      throw new Error(`${DEVICE_ERR}:proof_capture ${gate.id} capture is outside the record folder`);
    }
    if (!capture || !fs.existsSync(capture) || !fs.statSync(capture).isFile()) {
      throw new Error(`${DEVICE_ERR}:proof_capture ${gate.id} capture file is missing`);
    }
    const bytes = fs.readFileSync(capture);
    if (!bytes.length) throw new Error(`${DEVICE_ERR}:proof_capture ${gate.id} capture is empty`);
    const digest = sha256Hex(bytes);
    if (digest !== gate.capture_sha256) {
      throw new Error(`${DEVICE_ERR}:proof_capture ${gate.id} capture sha256 does not match the record`);
    }
    if (seen.has(digest)) throw new Error(`${DEVICE_ERR}:proof_capture ${gate.id} uses the same capture as another gate`);
    seen.add(digest);
  }
  if (record.workaround_used !== false) {
    throw new Error(`${DEVICE_ERR}:proof_workaround workaround_used must be false; a screen reached by a workaround is a failed gate`);
  }
  return sha256Hex(raw);
}

function checkRollbackCopy(command, releaseHome, installed, acceptNoRollback) {
  if (!installed) return { installed_version: null, retained_path: null, override_reason: null };
  const version = installed.bundleVersion;
  const reason = typeof acceptNoRollback === 'string' && acceptNoRollback.trim() ? acceptNoRollback.trim() : null;
  const dir = path.join(releaseHome, 'builds', version);
  let problem;
  if (!BUILD_VERSION_RE.test(version)) {
    problem = `the installed bundle version ${JSON.stringify(version)} is not a build number`;
  } else {
    const apps = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith('.app')) : [];
    if (apps.length !== 1) {
      problem = `no retained copy of the installed build ${version} in ${dir}`;
    } else {
      const retainedPath = path.join(dir, apps[0]);
      const retainedVersion = readAppBundleVersion(command, retainedPath);
      if (retainedVersion === version) return { installed_version: version, retained_path: retainedPath, override_reason: null };
      problem = `the retained copy in ${dir} has bundle version ${retainedVersion}, not the installed build ${version}`;
    }
  }
  if (!reason) {
    throw new Error(`${DEVICE_ERR}:rollback_missing ${problem}; retain it first or pass --accept-no-rollback "<reason>"`);
  }
  return { installed_version: version, retained_path: null, override_reason: reason };
}

function compareBuildVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

function isInside(parent, child) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

// A rollback installs the retained copy itself: the one .app directly in
// builds/<expected version>/, with no symlink on the way. Its stamp and proof were
// checked when it was first installed (or it predates the guard), so only its
// bundle version is checked here; the build it replaces still needs its own copy.
function retainedRollbackApp(command, releaseHome, appPath, version) {
  const slot = path.join(path.resolve(releaseHome), 'builds', version);
  const app = path.resolve(appPath);
  if (path.dirname(app) !== slot || !app.endsWith('.app')) return null;
  for (const entry of [path.join(path.resolve(releaseHome), 'builds'), slot, app]) {
    if (!fs.existsSync(entry) || fs.lstatSync(entry).isSymbolicLink()) return null;
  }
  const bundleVersion = readAppBundleVersion(command, app);
  if (bundleVersion !== version) {
    throw new Error(`${DEVICE_ERR}:rollback_version_mismatch the retained copy in ${slot} has bundle version ${bundleVersion}, not ${version}`);
  }
  return app;
}

// A retained build is never overwritten: a new artifact needs its own build number,
// and a rollback installs the retained copy itself.
function checkRetainedBuildSlot(releaseHome, appPath, version) {
  const target = path.join(releaseHome, 'builds', version);
  if (!fs.existsSync(target)) return { reuse: false };
  if (isInside(target, appPath)) return { reuse: true };
  throw new Error(
    `${DEVICE_ERR}:retained_build_exists ${target} already holds a retained build ${version}; give the new build its own `
    + 'build number, or install that retained copy itself to roll back',
  );
}

// ditto keeps the signature. Keeps the newest RETAINED_BUILDS and always the installed one.
function retainInstalledBuild(command, releaseHome, appPath, version, reuse) {
  const builds = path.join(releaseHome, 'builds');
  fs.mkdirSync(builds, { recursive: true, mode: 0o700 });
  const target = path.join(builds, version);
  if (!reuse) {
    const staging = `${target}.partial-${process.pid}`;
    fs.rmSync(staging, { force: true, recursive: true });
    fs.mkdirSync(staging, { mode: 0o700 });
    run(command, 'ditto', [appPath, path.join(staging, path.basename(appPath))], `${DEVICE_ERR}:retain`);
    fs.renameSync(staging, target);
  }
  const keep = new Set([version]);
  const numbered = fs.readdirSync(builds).filter((name) => BUILD_VERSION_RE.test(name)).sort(compareBuildVersions).reverse();
  for (const name of numbered.slice(0, RETAINED_BUILDS)) keep.add(name);
  const pruned = numbered.filter((name) => !keep.has(name)).sort(compareBuildVersions);
  for (const name of pruned) fs.rmSync(path.join(builds, name), { force: true, recursive: true });
  return { retained_path: reuse ? path.resolve(appPath) : path.join(target, path.basename(appPath)), pruned };
}

function writeProofHeader(appPath, outPath) {
  if (!appPath || !outPath) throw new Error(`${DEVICE_ERR}:usage --write-proof-header <simulator .app> --out <file>`);
  const { stamp } = readCleanReleaseStamp(appPath);
  if (fs.existsSync(outPath)) throw new Error(`${DEVICE_ERR}:proof_header ${outPath} already exists`);
  const header = {
    schema_version: 1,
    source_sha: stamp.source_sha,
    config_sha256: stamp.config_sha256,
    gates: PROOF_GATE_IDS.map((id) => ({ id, passed: false, capture: null, capture_sha256: null })),
    workaround_used: null,
  };
  fs.writeFileSync(outPath, `${JSON.stringify(header, null, 2)}\n`, { flag: 'wx' });
  return outPath;
}

/**
 * Production device install handoff. `appPath` and `expectedVersion` are the
 * exact freshly-built bundle and its CFBundleVersion (resolved from build
 * settings, never a glob) so the read-back proves the running app IS that build.
 * With a host release manifest the release gate above runs first.
 */
function deviceInstallHandoff(
  { udid, bundleId, appPath, expectedVersion, proofPath, acceptNoRollback, releaseHome },
  command = spawnSync,
) {
  if (!udid || !bundleId || !appPath || !expectedVersion) {
    throw new Error(`${DEVICE_ERR}:usage udid, bundleId, appPath, expectedVersion are required`);
  }
  const home = releaseHome || releaseHomeDir();
  const manifest = readReleaseManifest(home);
  let gate = null;
  if (manifest) {
    if (!BUILD_VERSION_RE.test(String(expectedVersion))) {
      throw new Error(`${DEVICE_ERR}:usage expected version ${expectedVersion} is not a build number`);
    }
    if (retainedRollbackApp(command, manifest.home, appPath, String(expectedVersion))) {
      gate = { isRollback: true, stamp: null, proofSha256: null };
    } else {
      const stamp = checkReleaseArtifact(manifest, appPath);
      gate = { isRollback: false, stamp, proofSha256: checkFirstScreenProof(proofPath, stamp) };
      gate.slot = checkRetainedBuildSlot(manifest.home, appPath, String(expectedVersion));
    }
  } else if (proofPath || readAppExpoConfig(appPath)?.extra?.release) {
    // A release build or proof means a release install; it never proceeds ungated.
    throw new Error(
      `${DEVICE_ERR}:release_manifest_missing this is a release install but there is no release manifest at `
      + `${path.join(home, 'manifest.json')}; install from the release host's account`,
    );
  }
  const before = resolveInstalledDeviceApp(command, udid, bundleId);
  if (gate) gate.rollbackCopy = checkRollbackCopy(command, manifest.home, before, acceptNoRollback);
  const oldPid = before ? resolveRunningDevicePid(command, udid, before.bundlePath) : null;
  if (oldPid !== null) {
    terminateDevicePid(command, udid, oldPid);
    const survivor = resolveRunningDevicePid(command, udid, before.bundlePath);
    if (survivor !== null) {
      throw new Error(`${DEVICE_ERR}:terminate_unverified pid ${oldPid} still present after SIGKILL`);
    }
  }
  installDeviceApp(command, udid, appPath);
  const after = resolveInstalledDeviceApp(command, udid, bundleId);
  if (!after) throw new Error(`${DEVICE_ERR}:post_install_absent ${bundleId} not installed after install`);
  if (after.bundleVersion !== String(expectedVersion)) {
    throw new Error(
      `${DEVICE_ERR}:version_mismatch installed ${after.bundleVersion} != built ${expectedVersion}`,
    );
  }
  const newPid = launchDeviceTerminateExisting(command, udid, bundleId);
  if (oldPid !== null && newPid === oldPid) {
    throw new Error(`${DEVICE_ERR}:stale_process new pid ${newPid} equals pre-install pid`);
  }
  const result = {
    platform: 'device',
    bundleId,
    oldPid,
    newPid,
    bundlePath: after.bundlePath,
    bundleVersion: after.bundleVersion,
    release_gate: { manifest_present: false },
  };
  if (gate) {
    fs.appendFileSync(path.join(manifest.home, 'install-log.jsonl'), `${JSON.stringify({
      at: new Date().toISOString(),
      bundle_id: bundleId,
      previous_version: before ? before.bundleVersion : null,
      installed_version: after.bundleVersion,
      rollback: gate.isRollback,
      source_sha: gate.stamp ? gate.stamp.source_sha : null,
      config_sha256: gate.stamp ? gate.stamp.config_sha256 : null,
      proof_sha256: gate.proofSha256,
      override_reason: gate.rollbackCopy.override_reason,
    })}\n`, { mode: 0o600 });
    // A rollback leaves builds/ exactly as it was: nothing is copied or pruned.
    const retained = gate.isRollback
      ? { retained_path: path.resolve(appPath), pruned: [] }
      : retainInstalledBuild(command, manifest.home, appPath, String(expectedVersion), gate.slot.reuse);
    result.release_gate = {
      manifest_present: true,
      manifest_path: manifest.path,
      manifest_sha256: manifest.sha256,
      rollback: gate.isRollback,
      stamp: gate.stamp,
      proof_sha256: gate.proofSha256,
      rollback_copy: gate.rollbackCopy,
      retained_path: retained.retained_path,
      pruned: retained.pruned,
    };
  }
  return result;
}

// --- simctl (simulator) -----------------------------------------------------

function plistValue(command, plistPath, key, errNs) {
  return run(command, 'plutil', ['-extract', key, 'raw', '-o', '-', plistPath], `${errNs}:plist_${key}`).trim();
}

function simAppBundlePath(command, udid, bundleId) {
  const out = command('xcrun', ['simctl', 'get_app_container', udid, bundleId, 'app'], { encoding: 'utf8' });
  if (out.status !== 0) return null; // not installed
  const p = String(out.stdout || '').trim();
  return p || null;
}

// Data container uuid for the app; null when the app was never installed.
function simDataContainer(command, udid, bundleId) {
  const out = command('xcrun', ['simctl', 'get_app_container', udid, bundleId, 'data'], { encoding: 'utf8' });
  if (out.status !== 0) return null;
  return String(out.stdout || '').trim() || null;
}

// Running pid via launchctl; null when not running, throw when >1 instance.
function resolveRunningSimPid(command, udid, bundleId) {
  const listed = run(command, 'xcrun', ['simctl', 'spawn', udid, 'launchctl', 'list'], `${SIM_ERR}:launchctl`);
  const rows = listed
    .split('\n')
    .filter((line) => line.includes(bundleId))
    .map((line) => line.trim().split(/\s+/)[0])
    .filter((pid) => /^\d+$/.test(pid))
    .map((pid) => Number(pid));
  if (rows.length > 1) throw new Error(`${SIM_ERR}:ambiguous_process ${rows.length} instances of ${bundleId}`);
  return rows.length ? rows[0] : null;
}

function launchSimTerminateExisting(command, udid, bundleId) {
  const out = run(
    command,
    'xcrun',
    ['simctl', 'launch', '--terminate-running-process', udid, bundleId],
    `${SIM_ERR}:launch`,
  );
  const match = out.trim().match(/:\s*(\d+)\s*$/); // "<bundleId>: <pid>"
  if (!match) throw new Error(`${SIM_ERR}:launch returned no pid: ${out.trim()}`);
  return Number(match[1]);
}

/**
 * Simulator install handoff, the mechanism the upgrade regression exercises.
 * Overwrite-installs (no uninstall) so the app's stored data survives the
 * upgrade, and proves the old process exits and a new pid runs the freshly
 * installed bundle.
 *
 * NB (empirical, iOS 26 CoreSimulator): a plain overwrite `simctl install`
 * reassigns the Data container DIRECTORY uuid even though the stored files are
 * migrated intact, so container preservation cannot be asserted by uuid
 * equality — the regression proves it by a sentinel file surviving the upgrade.
 * The wrapper therefore reports the post-install data container but does not
 * gate on its uuid.
 */
function simulatorInstallHandoff({ udid, bundleId, appPath, expectedVersion }, command = spawnSync) {
  if (!udid || !bundleId || !appPath || !expectedVersion) {
    throw new Error(`${SIM_ERR}:usage udid, bundleId, appPath, expectedVersion are required`);
  }
  const oldPid = resolveRunningSimPid(command, udid, bundleId);
  if (oldPid !== null) {
    run(command, 'xcrun', ['simctl', 'terminate', udid, bundleId], `${SIM_ERR}:terminate`);
    if (resolveRunningSimPid(command, udid, bundleId) !== null) {
      throw new Error(`${SIM_ERR}:terminate_unverified pid ${oldPid} still present after terminate`);
    }
  }
  run(command, 'xcrun', ['simctl', 'install', udid, appPath], `${SIM_ERR}:install`);
  const bundlePath = simAppBundlePath(command, udid, bundleId);
  if (!bundlePath) throw new Error(`${SIM_ERR}:post_install_absent ${bundleId} not installed`);
  const installedVersion = plistValue(command, `${bundlePath}/Info.plist`, 'CFBundleVersion', SIM_ERR);
  if (installedVersion !== String(expectedVersion)) {
    throw new Error(`${SIM_ERR}:version_mismatch installed ${installedVersion} != built ${expectedVersion}`);
  }
  const executable = plistValue(command, `${bundlePath}/Info.plist`, 'CFBundleExecutable', SIM_ERR);
  const newPid = launchSimTerminateExisting(command, udid, bundleId);
  if (oldPid !== null && newPid === oldPid) {
    throw new Error(`${SIM_ERR}:stale_process new pid ${newPid} equals pre-install pid`);
  }
  return {
    platform: 'simulator',
    bundleId,
    oldPid,
    newPid,
    bundlePath,
    executablePath: `${bundlePath}/${executable}`,
    bundleVersion: installedVersion,
    dataContainer: simDataContainer(command, udid, bundleId),
  };
}

// --- CLI --------------------------------------------------------------------

function parseArgs(argv) {
  const v = {};
  const flags = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--resolve-from-build-settings') { flags.add(argv[i]); continue; }
    if (argv[i].startsWith('--')) { v[argv[i]] = argv[i + 1]; i += 1; }
  }
  return {
    platform: v['--platform'],
    udid: v['--udid'],
    bundleId: v['--bundle-id'],
    appPath: v['--app'],
    expectedVersion: v['--expected-version'],
    workspace: v['--workspace'],
    scheme: v['--scheme'],
    configuration: v['--configuration'],
    resolveFromBuildSettings: flags.has('--resolve-from-build-settings'),
    proofPath: v['--proof'],
    acceptNoRollback: v['--accept-no-rollback'],
    writeProofHeader: v['--write-proof-header'],
    out: v['--out'],
  };
}

function main(argv, command = spawnSync, options = {}) {
  const args = parseArgs(argv);
  if (args.writeProofHeader !== undefined) {
    return { proof_header: writeProofHeader(args.writeProofHeader, args.out) };
  }
  if (args.platform !== 'simulator' && args.platform !== 'device') {
    throw new Error('usage: device-install-handoff --platform device|simulator --udid <u> --bundle-id <id> (--app <path> --expected-version <v> | --resolve-from-build-settings --workspace <w> --scheme <s>) [--proof <file>] [--accept-no-rollback "<reason>"]\n       device-install-handoff --write-proof-header <simulator .app> --out <file>');
  }
  args.releaseHome = options.releaseHome;
  if (args.platform === 'device' && args.resolveFromBuildSettings) {
    args.appPath = resolveBuiltDeviceApp(command, args);
    args.expectedVersion = readAppBundleVersion(command, args.appPath);
  }
  const handoff = args.platform === 'simulator' ? simulatorInstallHandoff : deviceInstallHandoff;
  return handoff(args, command);
}

if (require.main === module) {
  try {
    process.stdout.write(`${JSON.stringify(main(process.argv.slice(2)))}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

module.exports = {
  PROOF_GATE_IDS,
  deviceInstallHandoff,
  writeProofHeader,
  simulatorInstallHandoff,
  resolveInstalledDeviceApp,
  resolveRunningDevicePid,
  resolveRunningSimPid,
  resolveBuiltDeviceApp,
  readAppBundleVersion,
  urlToPath,
  parseArgs,
  main,
};
