'use strict';

// Release gate of the device install helper: build stamp, first-screen proof
// record and retained rollback copy. Every refusal happens before the helper
// signals, installs or launches anything on the device.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  PROOF_GATE_IDS,
  deviceInstallHandoff,
  main,
  writeProofHeader,
} = require('./device-install-handoff.cjs');

const OK = (stdout) => ({ status: 0, stdout, stderr: '' });
const BUNDLE_ID = 'com.example.pentacle.mobile';
const DEVICE_APP = '/private/var/containers/Bundle/Application/APP_UUID/Pentacle.app';
const CONFIG_SHA = 'c'.repeat(64);
const SOURCE_SHA = 'd'.repeat(40);

const temps = [];
test.after(() => {
  for (const dir of temps) fs.rmSync(dir, { force: true, recursive: true });
});

function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function writeApp(dir, version, extra) {
  const app = path.join(dir, 'Pentacle.app');
  fs.mkdirSync(path.join(app, 'EXConstants.bundle'), { recursive: true });
  fs.writeFileSync(path.join(app, 'Info.plist'), `fixture plist ${version}\n`);
  if (extra !== undefined) {
    fs.writeFileSync(path.join(app, 'EXConstants.bundle', 'app.config'), JSON.stringify({ name: 'Pentacle', extra }));
  }
  return app;
}

function stampedExtra(overrides = {}) {
  return {
    features: { assistantStreamId: 'fixture-assistant' },
    release: { source_sha: SOURCE_SHA, config_sha256: CONFIG_SHA, dirty: false },
    ...overrides,
  };
}

function releaseHome({ installedRetained = '1' } = {}) {
  const home = path.join(tempDir('gate-home-'), 'mobile-release');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'manifest.json'), JSON.stringify({
    schema_version: 1,
    config_sha256: CONFIG_SHA,
    required_keys: ['features.assistantStreamId', 'backend.wsUrl', 'hosts'],
    retained_config: 'pentacle.config.production.ts',
  }));
  if (installedRetained) writeApp(path.join(home, 'builds', installedRetained), installedRetained);
  return home;
}

function proofRecord(overrides = {}, gateOverride = (gates) => gates) {
  const dir = tempDir('gate-proof-');
  const gates = PROOF_GATE_IDS.map((id) => {
    const capture = path.join(dir, `${id}.png`);
    fs.writeFileSync(capture, `capture ${id}`);
    return { id, passed: true, capture: path.basename(capture), capture_sha256: sha256File(capture) };
  });
  const record = {
    schema_version: 1,
    source_sha: SOURCE_SHA,
    config_sha256: CONFIG_SHA,
    gates: gateOverride(gates, dir),
    workaround_used: false,
    ...overrides,
  };
  const file = path.join(dir, 'first-screen-proof.json');
  fs.writeFileSync(file, JSON.stringify(record));
  return file;
}

// devicectl stand-in. plutil reads the fixture Info.plist text; ditto copies.
function deviceMock({ installedVersion = '1', afterVersion = '2' } = {}) {
  const state = {
    installed: installedVersion
      ? { bundleIdentifier: BUNDLE_ID, bundleVersion: installedVersion, url: `file://${DEVICE_APP}/`, name: 'Pentacle' }
      : null,
    procs: installedVersion ? [{ processIdentifier: 111, executable: `file://${DEVICE_APP}/Pentacle` }] : [],
  };
  const calls = [];
  const command = (exe, args) => {
    calls.push([exe, ...args].join(' '));
    const has = (s) => args.includes(s);
    if (exe === 'plutil') {
      const plist = args[args.length - 1];
      return OK(`${fs.readFileSync(plist, 'utf8').trim().split(' ').pop()}\n`);
    }
    if (exe === 'ditto') {
      fs.cpSync(args[0], args[1], { recursive: true });
      return OK('');
    }
    if (has('info') && has('apps')) return OK(JSON.stringify({ result: { apps: state.installed ? [state.installed] : [] } }));
    if (has('info') && has('processes')) return OK(JSON.stringify({ result: { runningProcesses: state.procs } }));
    if (has('signal')) {
      state.procs = [];
      return OK('{}');
    }
    if (has('install') && has('app')) {
      state.installed = { bundleIdentifier: BUNDLE_ID, bundleVersion: afterVersion, url: `file://${DEVICE_APP}/`, name: 'Pentacle' };
      return OK('{}');
    }
    if (has('launch')) {
      state.procs = [{ processIdentifier: 222, executable: `file://${DEVICE_APP}/Pentacle` }];
      return OK(JSON.stringify({ result: { process: { processIdentifier: 222 } } }));
    }
    return OK('{}');
  };
  const mutated = () => calls.some((c) => / (signal|install|launch) /.test(c));
  return { command, calls, mutated };
}

function gateArgs(overrides = {}) {
  return {
    udid: 'DEV-1',
    bundleId: BUNDLE_ID,
    appPath: writeApp(tempDir('gate-built-'), '2', stampedExtra()),
    expectedVersion: '2',
    releaseHome: releaseHome(),
    proofPath: proofRecord(),
    ...overrides,
  };
}

function assertRefused(args, mock, pattern) {
  assert.throws(() => deviceInstallHandoff(args, mock.command), pattern);
  assert.equal(mock.mutated(), false, 'refusal must come before any device mutation');
}

test('gate: without a manifest the install is unchanged and the result says so', () => {
  const mock = deviceMock();
  const args = gateArgs({ releaseHome: path.join(tempDir('gate-none-'), 'mobile-release'), proofPath: undefined });
  args.appPath = writeApp(tempDir('gate-built-'), '2');
  const result = deviceInstallHandoff(args, mock.command);
  assert.equal(result.newPid, 222);
  assert.deepEqual(result.release_gate, { manifest_present: false });
});

test('gate: a stamped app with a matching proof and a retained rollback copy installs and is retained', () => {
  const mock = deviceMock();
  const args = gateArgs();
  const result = deviceInstallHandoff(args, mock.command);
  assert.equal(result.newPid, 222);
  assert.equal(result.release_gate.manifest_present, true);
  assert.equal(result.release_gate.manifest_sha256, sha256File(path.join(args.releaseHome, 'manifest.json')));
  assert.deepEqual(result.release_gate.stamp, { source_sha: SOURCE_SHA, config_sha256: CONFIG_SHA, dirty: false });
  assert.equal(result.release_gate.proof_sha256, sha256File(args.proofPath));
  assert.equal(result.release_gate.rollback, false);
  assert.equal(result.release_gate.rollback_copy.installed_version, '1');
  assert.equal(result.release_gate.rollback_copy.retained_path, path.join(args.releaseHome, 'builds', '1', 'Pentacle.app'));
  assert.equal(result.release_gate.rollback_copy.override_reason, null);
  const retained = path.join(args.releaseHome, 'builds', '2', 'Pentacle.app');
  assert.equal(result.release_gate.retained_path, retained);
  assert.ok(fs.existsSync(path.join(retained, 'EXConstants.bundle', 'app.config')));
  assert.ok(mock.calls.some((c) => c.startsWith(`ditto ${args.appPath} `)), 'retention must copy with ditto');
  const log = fs.readFileSync(path.join(args.releaseHome, 'install-log.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(log.length, 1);
  assert.equal(log[0].installed_version, '2');
  assert.equal(log[0].previous_version, '1');
});

test('gate: refuses an unstamped app', () => {
  const mock = deviceMock();
  const args = gateArgs({ appPath: writeApp(tempDir('gate-built-'), '2', { features: { assistantStreamId: 'fixture-assistant' } }) });
  assertRefused(args, mock, /release_stamp_missing/);
});

test('gate: refuses an app without the Expo constants configuration', () => {
  const mock = deviceMock();
  const args = gateArgs({ appPath: writeApp(tempDir('gate-built-'), '2') });
  assertRefused(args, mock, /release_stamp_missing/);
});

test('gate: refuses a dirty stamp', () => {
  const mock = deviceMock();
  const extra = stampedExtra({ release: { source_sha: SOURCE_SHA, config_sha256: CONFIG_SHA, dirty: true } });
  assertRefused(gateArgs({ appPath: writeApp(tempDir('gate-built-'), '2', extra) }), mock, /release_stamp_dirty/);
});

test('gate: refuses a stamp whose settings hash differs from the manifest', () => {
  const mock = deviceMock();
  const extra = stampedExtra({ release: { source_sha: SOURCE_SHA, config_sha256: 'e'.repeat(64), dirty: false } });
  assertRefused(gateArgs({ appPath: writeApp(tempDir('gate-built-'), '2', extra) }), mock, /release_stamp_mismatch/);
});

test('gate: refuses an app without the assistant id', () => {
  const mock = deviceMock();
  const extra = stampedExtra({ features: {} });
  assertRefused(gateArgs({ appPath: writeApp(tempDir('gate-built-'), '2', extra) }), mock, /assistant_id_missing/);
});

test('gate: refuses a missing proof record', () => {
  assertRefused(gateArgs({ proofPath: undefined }), deviceMock(), /proof_missing/);
  assertRefused(gateArgs({ proofPath: path.join(tempDir('gate-proof-'), 'absent.json') }), deviceMock(), /proof_missing/);
});

test('gate: refuses a proof record for another commit or settings hash', () => {
  assertRefused(gateArgs({ proofPath: proofRecord({ source_sha: 'f'.repeat(40) }) }), deviceMock(), /proof_mismatch.*source_sha/);
  assertRefused(gateArgs({ proofPath: proofRecord({ config_sha256: 'f'.repeat(64) }) }), deviceMock(), /proof_mismatch.*config_sha256/);
  assertRefused(gateArgs({ proofPath: proofRecord({ schema_version: 2 }) }), deviceMock(), /proof_invalid/);
});

test('gate: refuses a missing, duplicated, unknown or failed gate', () => {
  assertRefused(gateArgs({ proofPath: proofRecord({}, (gates) => gates.slice(1)) }), deviceMock(), /proof_gate.*assistant_shows_assistant/);
  assertRefused(gateArgs({ proofPath: proofRecord({}, (gates) => [...gates, gates[0]]) }), deviceMock(), /proof_gate/);
  assertRefused(gateArgs({ proofPath: proofRecord({}, (gates) => [...gates, { ...gates[0], id: 'extra_gate' }]) }), deviceMock(), /proof_gate.*extra_gate/);
  assertRefused(gateArgs({ proofPath: proofRecord({}, (gates) => gates.map((g, i) => (i === 2 ? { ...g, passed: false } : g))) }), deviceMock(), /proof_gate.*existing_chat_opens/);
  assertRefused(gateArgs({ proofPath: proofRecord({}, (gates) => gates.map((g, i) => (i === 3 ? { ...g, passed: 'yes' } : g))) }), deviceMock(), /proof_gate.*assistant_after_relaunch/);
});

test('gate: refuses a capture with a wrong hash or a missing capture file', () => {
  assertRefused(gateArgs({ proofPath: proofRecord({}, (gates) => gates.map((g, i) => (i === 0 ? { ...g, capture_sha256: '0'.repeat(64) } : g))) }), deviceMock(), /proof_capture.*assistant_shows_assistant/);
  assertRefused(gateArgs({ proofPath: proofRecord({}, (gates) => gates.map((g, i) => (i === 1 ? { ...g, capture: 'absent.png' } : g))) }), deviceMock(), /proof_capture.*chat_list_shows_chats/);
  assertRefused(gateArgs({ proofPath: proofRecord({}, (gates) => gates.map((g, i) => (i === 1 ? { ...g, capture: null } : g))) }), deviceMock(), /proof_capture.*chat_list_shows_chats/);
});

test('gate: refuses empty, shared or outside captures', () => {
  assertRefused(gateArgs({ proofPath: proofRecord({}, (gates, dir) => gates.map((g, i) => {
    if (i !== 0) return g;
    fs.writeFileSync(path.join(dir, 'empty.png'), '');
    return { ...g, capture: 'empty.png', capture_sha256: crypto.createHash('sha256').update('').digest('hex') };
  })) }), deviceMock(), /proof_capture.*assistant_shows_assistant.*empty/);
  assertRefused(gateArgs({ proofPath: proofRecord({}, (gates) => gates.map((g, i) => (i === 3 ? { ...g, capture: gates[0].capture, capture_sha256: gates[0].capture_sha256 } : g))) }), deviceMock(), /proof_capture.*assistant_after_relaunch.*same capture/);
  const outside = path.join(tempDir('gate-outside-'), 'elsewhere.png');
  fs.writeFileSync(outside, 'capture from elsewhere');
  assertRefused(gateArgs({ proofPath: proofRecord({}, (gates) => gates.map((g, i) => (i === 1 ? { ...g, capture: outside, capture_sha256: sha256File(outside) } : g))) }), deviceMock(), /proof_capture.*chat_list_shows_chats.*record folder/);
});

test('gate: refuses a proof record unless workaround_used is false', () => {
  assertRefused(gateArgs({ proofPath: proofRecord({ workaround_used: true }) }), deviceMock(), /proof_workaround/);
  assertRefused(gateArgs({ proofPath: proofRecord({ workaround_used: null }) }), deviceMock(), /proof_workaround/);
  assertRefused(gateArgs({ proofPath: proofRecord({ workaround_used: 'false' }) }), deviceMock(), /proof_workaround/);
});

test('gate: requires a retained copy of the installed build', () => {
  const home = releaseHome({ installedRetained: null });
  assertRefused(gateArgs({ releaseHome: home }), deviceMock(), /rollback_missing.*build 1/);
});

test('gate: refuses a retained copy whose bundle version differs from the installed build', () => {
  const home = releaseHome({ installedRetained: null });
  writeApp(path.join(home, 'builds', '1'), '7');
  assertRefused(gateArgs({ releaseHome: home }), deviceMock(), /rollback_missing.*bundle version 7/);
});

test('gate: needs no rollback copy when no app is installed', () => {
  const mock = deviceMock({ installedVersion: null });
  const args = gateArgs({ releaseHome: releaseHome({ installedRetained: null }) });
  const result = deviceInstallHandoff(args, mock.command);
  assert.deepEqual(result.release_gate.rollback_copy, { installed_version: null, retained_path: null, override_reason: null });
});

test('gate: the no-rollback override is recorded in the result and the append-only log', () => {
  const home = releaseHome({ installedRetained: null });
  fs.writeFileSync(path.join(home, 'install-log.jsonl'), `${JSON.stringify({ earlier: true })}\n`);
  const mock = deviceMock();
  const result = deviceInstallHandoff(gateArgs({ releaseHome: home, acceptNoRollback: 'first guarded release' }), mock.command);
  assert.equal(result.release_gate.rollback_copy.override_reason, 'first guarded release');
  const log = fs.readFileSync(path.join(home, 'install-log.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(log[0], { earlier: true });
  assert.equal(log[1].override_reason, 'first guarded release');
  assert.equal(log[1].previous_version, '1');
});

test('gate: an empty override reason does not waive the rollback copy', () => {
  const home = releaseHome({ installedRetained: null });
  assertRefused(gateArgs({ releaseHome: home, acceptNoRollback: '  ' }), deviceMock(), /rollback_missing/);
});

test('gate: retention keeps the newest three builds', () => {
  const home = releaseHome({ installedRetained: null });
  for (const version of ['3', '4', '5']) writeApp(path.join(home, 'builds', version), version);
  const mock = deviceMock({ installedVersion: '5', afterVersion: '6' });
  const appPath = writeApp(tempDir('gate-built-'), '6', stampedExtra());
  const result = deviceInstallHandoff(gateArgs({ releaseHome: home, appPath, expectedVersion: '6' }), mock.command);
  assert.deepEqual(fs.readdirSync(path.join(home, 'builds')).sort(), ['4', '5', '6']);
  assert.deepEqual(result.release_gate.pruned, ['3']);
});

test('gate: retention never removes the build now installed, even when it is older', () => {
  const home = releaseHome({ installedRetained: null });
  for (const version of ['5', '6', '7']) writeApp(path.join(home, 'builds', version), version);
  const mock = deviceMock({ installedVersion: '7', afterVersion: '4' });
  const appPath = writeApp(tempDir('gate-built-'), '4', stampedExtra());
  deviceInstallHandoff(gateArgs({ releaseHome: home, appPath, expectedVersion: '4' }), mock.command);
  assert.deepEqual(fs.readdirSync(path.join(home, 'builds')).sort(), ['4', '5', '6', '7']);
});

test('gate: a retained copy with the build number being installed is never overwritten', () => {
  const home = releaseHome({ installedRetained: '1' });
  writeApp(path.join(home, 'builds', '2'), '2');
  const marker = path.join(home, 'builds', '2', 'Pentacle.app', 'known-good');
  fs.writeFileSync(marker, 'retained artifact');
  assertRefused(gateArgs({ releaseHome: home }), deviceMock(), /retained_build_exists.*build 2/);
  assert.ok(fs.existsSync(marker));
});

test('gate: reinstalling the same build number as the phone runs is refused', () => {
  const home = releaseHome({ installedRetained: '2' });
  const marker = path.join(home, 'builds', '2', 'Pentacle.app', 'known-good');
  fs.writeFileSync(marker, 'retained artifact');
  assertRefused(gateArgs({ releaseHome: home }), deviceMock({ installedVersion: '2', afterVersion: '2' }), /retained_build_exists/);
  assert.ok(fs.existsSync(marker));
});

test('gate: a rollback installs the retained copy itself and keeps it', () => {
  const home = releaseHome({ installedRetained: '2' });
  const rollbackApp = writeApp(path.join(home, 'builds', '1'), '1', stampedExtra());
  const mock = deviceMock({ installedVersion: '2', afterVersion: '1' });
  const result = deviceInstallHandoff(gateArgs({ releaseHome: home, appPath: rollbackApp, expectedVersion: '1' }), mock.command);
  assert.equal(result.release_gate.rollback, true);
  assert.equal(result.release_gate.retained_path, rollbackApp);
  assert.equal(mock.calls.some((c) => c.startsWith('ditto ')), false, 'the retained copy is not copied over itself');
  assert.ok(fs.existsSync(path.join(rollbackApp, 'EXConstants.bundle', 'app.config')));
  assert.deepEqual(fs.readdirSync(path.join(home, 'builds')).sort(), ['1', '2']);
});

test('rollback: the retained copy of an unstamped build installs without a stamp or proof record', () => {
  const home = releaseHome({ installedRetained: '2' });
  const rollbackApp = writeApp(path.join(home, 'builds', '1'), '1', { features: { assistantStreamId: 'fixture-assistant' } });
  const before = fs.readdirSync(path.join(rollbackApp)).sort();
  const mock = deviceMock({ installedVersion: '2', afterVersion: '1' });
  const result = deviceInstallHandoff(gateArgs({ releaseHome: home, appPath: rollbackApp, expectedVersion: '1', proofPath: undefined }), mock.command);
  assert.equal(result.newPid, 222);
  assert.equal(result.bundleVersion, '1');
  assert.equal(result.release_gate.rollback, true);
  assert.equal(result.release_gate.stamp, null);
  assert.equal(result.release_gate.proof_sha256, null);
  assert.equal(result.release_gate.rollback_copy.installed_version, '2');
  assert.equal(result.release_gate.retained_path, rollbackApp);
  assert.deepEqual(result.release_gate.pruned, []);
  assert.equal(mock.calls.some((c) => c.startsWith('ditto ')), false);
  assert.deepEqual(fs.readdirSync(rollbackApp).sort(), before);
  const log = fs.readFileSync(path.join(home, 'install-log.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(log.length, 1);
  assert.equal(log[0].rollback, true);
  assert.equal(log[0].previous_version, '2');
  assert.equal(log[0].installed_version, '1');
  assert.equal(log[0].proof_sha256, null);
});

test('rollback: an app with no Expo constants at all rolls back from its retained copy', () => {
  const home = releaseHome({ installedRetained: '2' });
  const rollbackApp = writeApp(path.join(home, 'builds', '1'), '1');
  const result = deviceInstallHandoff(gateArgs({ releaseHome: home, appPath: rollbackApp, expectedVersion: '1', proofPath: undefined }),
    deviceMock({ installedVersion: '2', afterVersion: '1' }).command);
  assert.equal(result.release_gate.rollback, true);
});

test('rollback: still needs a retained copy of the build being replaced', () => {
  const home = releaseHome({ installedRetained: null });
  const rollbackApp = writeApp(path.join(home, 'builds', '1'), '1');
  assertRefused(gateArgs({ releaseHome: home, appPath: rollbackApp, expectedVersion: '1', proofPath: undefined }),
    deviceMock({ installedVersion: '2', afterVersion: '1' }), /rollback_missing.*build 2/);
});

test('rollback: refuses a retained copy whose bundle version is not its build folder', () => {
  const home = releaseHome({ installedRetained: '2' });
  const rollbackApp = writeApp(path.join(home, 'builds', '1'), '7');
  assertRefused(gateArgs({ releaseHome: home, appPath: rollbackApp, expectedVersion: '1', proofPath: undefined }),
    deviceMock({ installedVersion: '2', afterVersion: '7' }), /rollback_version_mismatch.*7/);
});

test('rollback: never prunes retained builds', () => {
  const home = releaseHome({ installedRetained: null });
  for (const version of ['1', '2', '3', '4', '5']) writeApp(path.join(home, 'builds', version), version);
  const mock = deviceMock({ installedVersion: '5', afterVersion: '1' });
  const appPath = path.join(home, 'builds', '1', 'Pentacle.app');
  const result = deviceInstallHandoff(gateArgs({ releaseHome: home, appPath, expectedVersion: '1', proofPath: undefined }), mock.command);
  assert.deepEqual(result.release_gate.pruned, []);
  assert.deepEqual(fs.readdirSync(path.join(home, 'builds')).sort(), ['1', '2', '3', '4', '5']);
});

test('rollback: an app anywhere else keeps the full gate', () => {
  const home = releaseHome({ installedRetained: '2' });
  const nested = writeApp(path.join(home, 'builds', '1', 'nested'), '1');
  assertRefused(gateArgs({ releaseHome: home, appPath: nested, expectedVersion: '1', proofPath: undefined }),
    deviceMock({ installedVersion: '2', afterVersion: '1' }), /release_stamp_missing/);
  const otherSlot = writeApp(path.join(home, 'builds', '3'), '1');
  assertRefused(gateArgs({ releaseHome: home, appPath: otherSlot, expectedVersion: '1', proofPath: undefined }),
    deviceMock({ installedVersion: '2', afterVersion: '1' }), /release_stamp_missing/);
  const outside = writeApp(path.join(tempDir('gate-built-'), 'builds', '1'), '1');
  assertRefused(gateArgs({ releaseHome: home, appPath: outside, expectedVersion: '1', proofPath: undefined }),
    deviceMock({ installedVersion: '2', afterVersion: '1' }), /release_stamp_missing/);
  const linkedHome = releaseHome({ installedRetained: '2' });
  const elsewhere = tempDir('gate-linked-');
  writeApp(elsewhere, '1');
  fs.symlinkSync(elsewhere, path.join(linkedHome, 'builds', '1'));
  assertRefused(gateArgs({ releaseHome: linkedHome, appPath: path.join(linkedHome, 'builds', '1', 'Pentacle.app'), expectedVersion: '1', proofPath: undefined }),
    deviceMock({ installedVersion: '2', afterVersion: '1' }), /release_stamp_missing/);
});

test('rollback: the CLI rolls back with one command and no proof', () => {
  const home = releaseHome({ installedRetained: '2' });
  const appPath = writeApp(path.join(home, 'builds', '1'), '1');
  const mock = deviceMock({ installedVersion: '2', afterVersion: '1' });
  const result = main(['--platform', 'device', '--udid', 'DEV-1', '--bundle-id', BUNDLE_ID, '--app', appPath,
    '--expected-version', '1'], mock.command, { releaseHome: home });
  assert.equal(result.release_gate.rollback, true);
  assert.equal(result.newPid, 222);
});

test('gate: without a manifest a stamped app or a proof record is refused', () => {
  const none = path.join(tempDir('gate-none-'), 'mobile-release');
  assertRefused(gateArgs({ releaseHome: none, proofPath: undefined }), deviceMock(), /release_manifest_missing/);
  const unstamped = writeApp(tempDir('gate-built-'), '2');
  assertRefused(gateArgs({ releaseHome: none, appPath: unstamped }), deviceMock(), /release_manifest_missing/);
});

test('gate: the CLI passes --proof and --accept-no-rollback to the device gate', () => {
  const home = releaseHome({ installedRetained: null });
  const proof = proofRecord();
  const appPath = writeApp(tempDir('gate-built-'), '2', stampedExtra());
  const mock = deviceMock();
  const argv = ['--platform', 'device', '--udid', 'DEV-1', '--bundle-id', BUNDLE_ID, '--app', appPath,
    '--expected-version', '2', '--proof', proof];
  assert.throws(() => main(argv, mock.command, { releaseHome: home }), /rollback_missing/);
  const result = main([...argv, '--accept-no-rollback', 'first guarded release'], mock.command, { releaseHome: home });
  assert.equal(result.release_gate.rollback_copy.override_reason, 'first guarded release');
});

test('gate: simulator installs are not gated', () => {
  const home = releaseHome();
  const appPath = writeApp(tempDir('gate-built-'), '2');
  const calls = [];
  const command = (exe, args) => {
    calls.push(args.join(' '));
    if (args.includes('launchctl')) return OK('');
    if (args.includes('get_app_container')) return OK(`${appPath}\n`);
    if (exe === 'plutil') return OK(args.includes('CFBundleExecutable') ? 'Pentacle\n' : '2\n');
    if (args.includes('launch')) return OK(`${BUNDLE_ID}: 333\n`);
    return OK('');
  };
  const result = main(['--platform', 'simulator', '--udid', 'SIM-1', '--bundle-id', BUNDLE_ID, '--app', appPath,
    '--expected-version', '2'], command, { releaseHome: home });
  assert.equal(result.platform, 'simulator');
  assert.equal(result.newPid, 333);
});

test('proof header: copies the stamp from the simulator build and lists the four gates', () => {
  const app = writeApp(tempDir('gate-sim-'), '2', stampedExtra());
  const out = path.join(tempDir('gate-header-'), 'first-screen-proof.json');
  writeProofHeader(app, out);
  const header = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(header.schema_version, 1);
  assert.equal(header.source_sha, SOURCE_SHA);
  assert.equal(header.config_sha256, CONFIG_SHA);
  assert.deepEqual(header.gates.map((g) => g.id), PROOF_GATE_IDS);
  assert.ok(header.gates.every((g) => g.passed === false && g.capture === null && g.capture_sha256 === null));
  assert.equal(header.workaround_used, null);
  assert.deepEqual(PROOF_GATE_IDS, ['assistant_shows_assistant', 'chat_list_shows_chats', 'existing_chat_opens', 'assistant_after_relaunch']);
});

test('proof header: refuses an unstamped or dirty simulator build and never overwrites', () => {
  const out = path.join(tempDir('gate-header-'), 'first-screen-proof.json');
  assert.throws(() => writeProofHeader(writeApp(tempDir('gate-sim-'), '2'), out), /release_stamp_missing/);
  const dirty = stampedExtra({ release: { source_sha: SOURCE_SHA, config_sha256: CONFIG_SHA, dirty: true } });
  assert.throws(() => writeProofHeader(writeApp(tempDir('gate-sim-'), '2', dirty), out), /release_stamp_dirty/);
  assert.equal(fs.existsSync(out), false);
  writeProofHeader(writeApp(tempDir('gate-sim-'), '2', stampedExtra()), out);
  assert.throws(() => writeProofHeader(writeApp(tempDir('gate-sim-'), '2', stampedExtra()), out), /exists/);
});

test('proof header: the CLI writes the header without a platform', () => {
  const app = writeApp(tempDir('gate-sim-'), '2', stampedExtra());
  const out = path.join(tempDir('gate-header-'), 'proof.json');
  const result = main(['--write-proof-header', app, '--out', out], () => OK(''));
  assert.equal(result.proof_header, out);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).source_sha, SOURCE_SHA);
});
