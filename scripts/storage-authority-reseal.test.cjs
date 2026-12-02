'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const test = require('node:test');
const CLI = path.join(__dirname, 'storage-cli.cjs');
const PRELOAD = path.join(__dirname, 'storage-authority-reseal-preload.cjs');
// parsePlist stays off the closed module surface (storage-contract.test.cjs), so compile a private copy.
const parsePlist = (() => {
  const Module = require('node:module');
  const filename = path.join(__dirname, 'storage-authority-reseal.cjs');
  const m = new Module(filename, module); m.filename = filename; m.paths = Module._nodeModulePaths(__dirname);
  m._compile(`${fs.readFileSync(filename, 'utf8')}\nmodule.exports = parsePlist;\n`, filename);
  return m.exports;
})();
const UUID = '00000000-0000-4000-8000-000000000001';
const HARDWARE = '10000000-0000-4000-8000-000000000001';
const BACKING = '20000000-0000-4000-8000-000000000001';
const STATE_VOLUME = '30000000-0000-4000-8000-000000000001';
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const bytes = value => Buffer.from(`${JSON.stringify(value)}\n`);

test('plist JSON boundary accepts data and date values', () => {
  const fixture = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>blob</key><data>AQIDBA==</data>
  <key>captured</key><date>2026-10-19T15:00:00Z</date>
  </dict></plist>`);
  assert.deepEqual(parsePlist(fixture), { blob: 'AQIDBA==', captured: '2026-10-19T15:00:00Z' });
  assert.throws(() => parsePlist(Buffer.from('<plist><dict><key>broken</dict></plist>')));
});

function identity(target) {
  const s = fs.statSync(target);
  return { canonical: fs.realpathSync(target), device: String(s.dev), inode: String(s.ino), uid: s.uid, mode: s.mode & 0o777 };
}
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'authority-reseal-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const support = path.join(root, 'Library/PentacleMobileStorage'), state = path.join(support, 'State');
  for (const p of [state, path.join(state, 'scheduler'), path.join(state, 'runs'), path.join(state, 'reports'), path.join(support, 'State.sparsebundle'), path.join(support, 'ScratchImages'), path.join(support, 'EvidenceImages'), path.join(root, 'agent-workspace/worktrees'), path.join(root, 'repos/pentacle-mobile')]) fs.mkdirSync(p, { recursive: true, mode: 0o700 });
  const roots = { scratch_images: identity(path.join(support, 'ScratchImages')), evidence_images: identity(path.join(support, 'EvidenceImages')), worktrees: identity(path.join(root, 'agent-workspace/worktrees')), repositories: { 'pentacle-mobile': identity(path.join(root, 'repos/pentacle-mobile')) } };
  const oldRoots = JSON.parse(JSON.stringify(roots));
  for (const r of [oldRoots.scratch_images, oldRoots.evidence_images, oldRoots.worktrees, oldRoots.repositories['pentacle-mobile']]) r.device = String(BigInt(r.device) + 4n);
  const authority = { schema: 1, generation: UUID, host: os.hostname(), uid: process.getuid(), state: 'installed', created_at: '2026-09-01T00:00:00.000Z', roots: oldRoots };
  const preimage = bytes(authority), authorityFile = path.join(state, 'authority.json');
  fs.writeFileSync(authorityFile, preimage, { mode: 0o600 });
  const migrationId = crypto.randomUUID();
  const config = { migration_id: migrationId, hardware_uuid: HARDWARE, backing_volume_uuid: BACKING, state_volume_uuid: STATE_VOLUME,
    images: [{ 'image-path': path.join(support, 'State.sparsebundle'), 'image-type': 'sparse bundle disk image', writeable: true, 'system-entities': [{ 'mount-point': state, 'dev-entry': '/dev/disk99s1' }] }] };
  const proof = { schema: 1, id: migrationId, generation: UUID, authority_preimage: preimage.toString('base64'), authority_sha256: sha(preimage), host: { hostname: os.hostname(), uid: process.getuid(), hardware_uuid: HARDWARE }, backing_volume_uuid: BACKING, state_volume_uuid: STATE_VOLUME, image_identity: identity(path.join(support, 'State.sparsebundle')), roots };
  const proofFile = path.join(root, 'proof.json'), configFile = path.join(root, 'fixture.json');
  fs.writeFileSync(proofFile, bytes(proof), { mode: 0o600 });
  fs.writeFileSync(configFile, bytes(config));
  // Opaque unknown-field record must survive byte for byte; migration never parses run schemas.
  const runFile = path.join(state, 'runs', '00000000-0000-4000-8000-000000000002.json');
  fs.writeFileSync(runFile, '{"historical_future_field":true}\n', { mode: 0o600 });
  const f = { root, support, state, authority, authorityFile, preimage, proof, proofFile, config, configFile, runFile, migrationId };
  f.run = (argv = ['storage:reseal-authority', proofFile], extra = {}) => spawnSync(process.execPath, ['--require', PRELOAD, CLI, ...argv], { encoding: 'utf8', timeout: 20000,
    env: { PATH: process.env.PATH, NODE_PATH: process.env.NODE_PATH || '', RESEAL_TEST_FIXTURE: root, ...extra } });
  f.saveProof = () => fs.writeFileSync(proofFile, bytes(proof));
  f.saveConfig = () => fs.writeFileSync(configFile, bytes(config));
  return f;
}
function snapshot(root) {
  const result = {};
  function walk(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      const target = path.join(dir, name), stat = fs.lstatSync(target), relative = path.relative(root, target);
      if (stat.isDirectory()) { result[relative] = 'directory'; walk(target); }
      else if (stat.isSymbolicLink()) result[relative] = `symlink:${fs.readlinkSync(target)}`;
      else result[relative] = `${stat.mode & 0o777}:${sha(fs.readFileSync(target))}`;
    }
  }
  walk(root); return result;
}
function refusedWithoutWrites(f, argv, pattern = /AUTHORITY_RESEAL|AUTHORITY_ROOT|STATE_LAYOUT|JSON|Unexpected|ENOENT/, env) {
  const before = snapshot(f.state), result = f.run(argv, env);
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stderr, pattern);
  assert.deepEqual(snapshot(f.state), before, result.stderr);
  return result;
}

test('actual strict validator RED, supported with-proof CLI GREEN, retained preimage, readback and no-write replay', t => {
  const f = fixture(t), originalRun = fs.readFileSync(f.runFile);
  let result = f.run(['storage:inspect-authority-reseal']);
  assert.equal(result.status, 0, result.stderr);
  let readback = JSON.parse(result.stdout);
  assert.equal(readback.normal_admission, false);
  assert.equal(readback.refusal, 'AUTHORITY_ROOT_DRIFT');
  assert.deepEqual(readback.root_drift.map(r => r.changed_fields), [['device'], ['device'], ['device'], ['device']]);
  result = f.run(); assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).state, 'committed');
  const journal = JSON.parse(fs.readFileSync(path.join(f.state, 'authority-reseal.json')));
  assert.equal(journal.before, f.preimage.toString('base64'));
  assert.equal(journal.manifest[0].path, path.relative(f.state, f.runFile));
  assert.deepEqual(JSON.parse(fs.readFileSync(f.authorityFile)), { ...f.authority, roots: f.proof.roots });
  assert.ok(fs.readFileSync(f.runFile).equals(originalRun));
  const before = snapshot(f.state);
  result = f.run(['storage:inspect-authority-reseal']); assert.equal(result.status, 0, result.stderr);
  readback = JSON.parse(result.stdout); assert.equal(readback.normal_admission, true); assert.equal(readback.journal.state, 'committed');
  assert.deepEqual(snapshot(f.state), before);
  refusedWithoutWrites(f, undefined, /AUTHORITY_RESEAL_REPLAY/);
});

for (const field of ['canonical', 'inode', 'uid', 'mode']) test(`changed root ${field} cannot reseal`, t => {
  const f = fixture(t);
  f.proof.roots.worktrees[field] = field === 'uid' || field === 'mode' ? f.proof.roots.worktrees[field] + 1 : `${f.proof.roots.worktrees[field]}x`;
  f.saveProof(); refusedWithoutWrites(f);
});
for (const field of ['hardware_uuid', 'backing_volume_uuid', 'state_volume_uuid']) test(`independently observed ${field} substitution refuses caller proof`, t => {
  const f = fixture(t); f.config[field] = '99999999-0000-4000-8000-000000000001'; f.saveConfig(); refusedWithoutWrites(f);
});
for (const field of ['state_same_device', 'foreign_root_device', 'probe_unavailable']) test(`current ${field} cannot bypass mount/backing admission`, t => {
  const f = fixture(t); f.config[field] = true; f.saveConfig(); refusedWithoutWrites(f, undefined, /AUTHORITY_RESEAL|PROBE_UNAVAILABLE/);
});
test('a substituted installed authority cannot use a valid old proof', t => {
  const f = fixture(t), changed = { ...f.authority, created_at: '2026-09-02T00:00:00.000Z' };
  fs.writeFileSync(f.authorityFile, bytes(changed)); refusedWithoutWrites(f, undefined, /CAS/);
});
test('proof aliases and hardlinks are rejected', t => {
  const f = fixture(t), other = path.join(f.root, 'aliased-proof.json');
  fs.symlinkSync(f.proofFile, other); refusedWithoutWrites(f, ['storage:reseal-authority', other], /FILE/);
  fs.unlinkSync(other); fs.linkSync(f.proofFile, other); refusedWithoutWrites(f, ['storage:reseal-authority', f.proofFile], /FILE/);
});
for (const kind of ['foreign-image', 'ambiguous-image', 'absent-image', 'image-inode', 'stale-generation', 'stale-preimage', 'proof-extra', 'proof-mode', 'root-symlink', 'ancestor-symlink', 'lock']) test(`${kind} fails closed before writes`, t => {
  const f = fixture(t);
  if (kind === 'foreign-image') f.config.images[0]['image-path'] += '-foreign';
  if (kind === 'ambiguous-image') f.config.images.push(f.config.images[0]);
  if (kind === 'absent-image') f.config.images = [];
  if (kind === 'image-inode') f.proof.image_identity.inode += '9';
  if (kind === 'stale-generation') f.proof.generation = crypto.randomUUID();
  if (kind === 'stale-preimage') f.proof.authority_sha256 = '0'.repeat(64);
  if (kind === 'proof-extra') f.proof.arbitrary_root = '/elsewhere';
  if (kind === 'proof-mode') fs.chmodSync(f.proofFile, 0o644);
  if (kind === 'root-symlink') { const p = f.proof.roots.worktrees.canonical; fs.renameSync(p, `${p}-original`); fs.symlinkSync(`${p}-original`, p); }
  if (kind === 'ancestor-symlink') { const p = path.join(f.root, 'repos'); fs.renameSync(p, `${p}-original`); fs.symlinkSync(`${p}-original`, p); }
  if (kind === 'lock') fs.writeFileSync(path.join(f.state, 'scheduler.lock'), 'live');
  f.saveConfig(); if (kind !== 'proof-mode') f.saveProof(); refusedWithoutWrites(f);
});

for (const phase of ['before-prepare-open', 'prepared-orphan', 'before-prepare', 'after-prepare', 'before-authority', 'after-authority', 'before-commit', 'after-commit']) test(`crash ${phase}: normal writers refuse, same-proof reconciles once`, t => {
  const f = fixture(t), crash = f.run(undefined, { RESEAL_TEST_CRASH: phase });
  assert.equal(crash.status, 91, crash.stderr);
  const before = snapshot(f.state);
  for (const argv of [['storage:janitor', 'dry-run'], ['storage:restore']]) refusedWithoutWrites(f, argv);
  for (const direct of ['janitor', 'scheduler']) {
    const result = spawnSync(process.execPath, ['--require', PRELOAD, '-e', ''], { encoding: 'utf8', timeout: 20000, env: { PATH: process.env.PATH, NODE_PATH: process.env.NODE_PATH || '', RESEAL_TEST_FIXTURE: f.root, RESEAL_TEST_DIRECT: direct } });
    assert.notEqual(result.status, 0, result.stdout); assert.match(result.stderr, /AUTHORITY_RESEAL/);
    assert.deepEqual(snapshot(f.state), before, result.stderr);
  }
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  const readback = f.run(['storage:inspect-authority-reseal']); assert.equal(readback.status, 0, readback.stderr);
  assert.equal(JSON.parse(readback.stdout).normal_admission, true);
  refusedWithoutWrites(f, undefined, /REPLAY/);
});

test('pre-preparation generation claim blocks ordinary cleanup of unrelated atomic evidence', t => {
  const f = fixture(t); assert.equal(f.run(undefined, { RESEAL_TEST_CRASH: 'before-prepare-open' }).status, 91);
  fs.writeFileSync(path.join(f.state, `.authority.json.${crypto.randomUUID()}.tmp`), 'ordinary evidence', { mode: 0o600 });
  refusedWithoutWrites(f, ['storage:restore'], /AUTHORITY_RESEAL_PENDING/);
  refusedWithoutWrites(f, ['storage:janitor', 'dry-run'], /AUTHORITY_RESEAL_PENDING/);
  // The explicit recovery also preserves the unrelated unknown temporary for reviewed disposition.
  refusedWithoutWrites(f, undefined, /STATE_LAYOUT_UNKNOWN/);
});

test('committed terminal cleanup refuses restored preimage without deleting evidence', t => {
  const f = fixture(t); assert.equal(f.run().status, 0);
  const journal = JSON.parse(fs.readFileSync(path.join(f.state, 'authority-reseal.json')));
  fs.writeFileSync(f.authorityFile, f.preimage);
  fs.writeFileSync(path.join(f.state, journal.temporaries.commit), bytes(journal), { mode: 0o600 });
  refusedWithoutWrites(f, undefined, /AUTHORITY_RESEAL_CAS/);
  assert.equal(JSON.parse(f.run(['storage:inspect-authority-reseal']).stdout).normal_admission, false);
});

test('reused original PID is conservatively refused by the existing claim without writes', t => {
  const f = fixture(t); assert.equal(f.run(undefined, { RESEAL_TEST_CRASH: 'after-prepare' }).status, 91);
  const file = path.join(f.state, 'authority-reseal.json'), journal = JSON.parse(fs.readFileSync(file));
  journal.writer.pid = process.pid; journal.writer.startToken = 'retired-process-epoch';
  fs.writeFileSync(file, bytes(journal));
  const claim = path.join(f.state, 'scheduler', `.mutation-${sha(`scheduler\0${UUID}`)}.claim`);
  const owner = JSON.parse(fs.readFileSync(claim)); owner.pid = process.pid; fs.writeFileSync(claim, bytes(owner));
  refusedWithoutWrites(f, undefined, /RECORD_MUTATION_BUSY/);
});

test('unavailable current writer epoch refuses fresh and interrupted invocation without writes', t => {
  const fresh = fixture(t); fresh.config.epoch_unavailable = true; fresh.saveConfig();
  refusedWithoutWrites(fresh, undefined, /WRITER_UNCERTAIN/);
  const pending = fixture(t); assert.equal(pending.run(undefined, { RESEAL_TEST_CRASH: 'after-prepare' }).status, 91);
  pending.config.epoch_unavailable = true; pending.saveConfig();
  refusedWithoutWrites(pending, undefined, /RECORD_MUTATION_LEASE_IDENTITY/);
});

test('concurrent real CLI writers serialize through the existing generation claim', async t => {
  const f = fixture(t);
  const child = spawn(process.execPath, ['--require', PRELOAD, CLI, 'storage:reseal-authority', f.proofFile], {
    env: { PATH: process.env.PATH, NODE_PATH: process.env.NODE_PATH || '', RESEAL_TEST_FIXTURE: f.root, RESEAL_TEST_PAUSE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null) child.kill('SIGTERM'); });
  let stderr = ''; child.stderr.on('data', data => { stderr += data; });
  const completion = new Promise(resolve => child.on('close', (code, signal) => resolve({ code, signal })));
  const deadline = Date.now() + 5000;
  while (!fs.existsSync(path.join(f.root, 'writer-paused'))) {
    assert.ok(Date.now() < deadline && child.exitCode === null, stderr || 'writer never reached pause');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  refusedWithoutWrites(f, undefined, /RECORD_MUTATION_BUSY/);
  fs.writeFileSync(path.join(f.root, 'writer-release'), 'release');
  const result = await completion; assert.equal(result.code, 0, stderr);
  assert.equal(JSON.parse(f.run(['storage:inspect-authority-reseal']).stdout).normal_admission, true);
});

for (const change of ['modify', 'add', 'delete']) test(`original preservation manifest rejects post-crash ${change}`, t => {
  const f = fixture(t); assert.equal(f.run(undefined, { RESEAL_TEST_CRASH: 'after-prepare' }).status, 91);
  if (change === 'modify') fs.appendFileSync(f.runFile, 'changed');
  if (change === 'delete') fs.unlinkSync(f.runFile);
  if (change === 'add') fs.writeFileSync(path.join(f.state, 'reports', `${crypto.randomUUID()}.json`), '{}', { mode: 0o600 });
  refusedWithoutWrites(f, undefined, /PRESERVATION_DRIFT/);
  assert.ok(fs.readFileSync(f.authorityFile).equals(f.preimage));
});

for (const problem of ['malformed-journal', 'unknown-temp', 'partial-prepare', 'wrong-proof']) test(`${problem} preserves all evidence through normal cleanup and explicit refusal`, t => {
  const f = fixture(t);
  if (problem === 'malformed-journal') fs.writeFileSync(path.join(f.state, 'authority-reseal.json'), '{', { mode: 0o600 });
  if (problem === 'unknown-temp') fs.writeFileSync(path.join(f.state, '.authority-reseal-unknown.tmp'), 'unknown', { mode: 0o600 });
  if (problem === 'partial-prepare') fs.writeFileSync(path.join(f.state, `.authority-reseal-${f.migrationId}-prepare.tmp`), '{', { mode: 0o600 });
  if (problem === 'wrong-proof') { assert.equal(f.run(undefined, { RESEAL_TEST_CRASH: 'after-prepare' }).status, 91); f.proof.id = crypto.randomUUID(); f.saveProof(); }
  refusedWithoutWrites(f, ['storage:janitor', 'dry-run']);
  refusedWithoutWrites(f, ['storage:restore']);
  refusedWithoutWrites(f);
});

test('live original writer refuses without acquiring a second migration claim', t => {
  const f = fixture(t); assert.equal(f.run(undefined, { RESEAL_TEST_CRASH: 'after-prepare' }).status, 91);
  const file = path.join(f.state, 'authority-reseal.json'), journal = JSON.parse(fs.readFileSync(file));
  journal.writer = { host: os.hostname(), uid: process.getuid(), pid: process.pid,
    startToken: require('node:child_process').execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8' }).trim() };
  fs.writeFileSync(file, bytes(journal)); refusedWithoutWrites(f, undefined, /WRITER_ALIVE/);
});
for (const captureTz of ['', undefined]) for (const readerTz of ['', undefined]) {
  test(`live writer remains protected across TZ capture=${String(captureTz)} reader=${String(readerTz)}`, t => {
    const f = fixture(t); assert.equal(f.run(undefined, { RESEAL_TEST_CRASH: 'after-prepare' }).status, 91);
    const file = path.join(f.state, 'authority-reseal.json'), journal = JSON.parse(fs.readFileSync(file));
    const env = { ...process.env, TZ: captureTz };
    const token = require('node:child_process').execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8', env }).trim();
    journal.writer = { host: os.hostname(), uid: process.getuid(), pid: process.pid, startToken: token };
    fs.writeFileSync(file, bytes(journal));
    refusedWithoutWrites(f, undefined, /WRITER_ALIVE|WRITER_UNCERTAIN/, { TZ: readerTz });
  });
}
test('a single unavailable time-zone probe cannot declare a live writer dead', t => {
  const f = fixture(t); assert.equal(f.run(undefined, { RESEAL_TEST_CRASH: 'after-prepare' }).status, 91);
  const file = path.join(f.state, 'authority-reseal.json'), journal = JSON.parse(fs.readFileSync(file));
  journal.writer = { host: os.hostname(), uid: process.getuid(), pid: process.pid, startToken: 'different start' };
  fs.writeFileSync(file, bytes(journal));
  f.config.utc_epoch_unavailable = true; f.saveConfig();
  refusedWithoutWrites(f, undefined, /WRITER_UNCERTAIN/);
});
for (const scenario of ['gone', 'reused']) test(`original ${scenario} PID permits recovery`, t => {
  const f = fixture(t); assert.equal(f.run(undefined, { RESEAL_TEST_CRASH: 'after-prepare' }).status, 91);
  const file = path.join(f.state, 'authority-reseal.json'), journal = JSON.parse(fs.readFileSync(file));
  journal.writer = { host: os.hostname(), uid: process.getuid(), pid: scenario === 'gone' ? 2147483647 : process.pid,
    startToken: 'different start' };
  fs.writeFileSync(file, bytes(journal));
  const result = f.run(); assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).state, 'committed');
});
test('normal shape-only transition and cleanup cannot bypass a pending journal', t => {
  const f = fixture(t); assert.equal(f.run(undefined, { RESEAL_TEST_CRASH: 'after-prepare' }).status, 91);
  refusedWithoutWrites(f, ['storage:uninstall']);
  refusedWithoutWrites(f, ['storage:install']);
});

test('unknown historical run fields retain their original strict refusal', () => {
  assert.throws(() => require('./storage-state.cjs').validateRecord('runs', { schema: 1, historical_future_field: true }), /AUTHORITY_RECORD_UNKNOWN_FIELD/);
});

test('legacy updater rejects retained migration history; reviewed reader admits it', t => {
  const f = fixture(t); assert.equal(f.run().status, 0);
  const base = spawnSync('git', ['show', '44376b0fb8015b89d669d9fde53cb9d1b36ba52e:scripts/storage-state.cjs'], { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
  assert.equal(base.status, 0, base.stderr);
  const script = `const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');const filename=path.join(process.argv[1],'storage-state-legacy-compat.cjs');const m=new Module(filename,module);m.filename=filename;m.paths=Module._nodeModulePaths(process.argv[1]);m._compile(fs.readFileSync(0,'utf8'),filename);try{m.exports.validateInstalledAuthority();process.exitCode=9;}catch(e){console.log(e.message);}`;
  const old = spawnSync(process.execPath, ['--require', PRELOAD, '-e', script, __dirname], { encoding: 'utf8', input: base.stdout,
    env: { PATH: process.env.PATH, NODE_PATH: process.env.NODE_PATH || '', RESEAL_TEST_FIXTURE: f.root } });
  assert.equal(old.status, 0, old.stderr); assert.match(old.stdout, /STATE_LAYOUT_UNKNOWN:authority-reseal.json/);
  assert.equal(JSON.parse(f.run(['storage:inspect-authority-reseal']).stdout).normal_admission, true);
});

// Device admission: a reboot renumbers st_dev; the Data volume UUID pinned by the committed reseal journal is the identity.
const VOLUME_PINNED = BACKING;
const journalFile = f => path.join(f.state, 'authority-reseal.json');
const probeCount = f => (fs.existsSync(path.join(f.root, 'diskutil-data-calls.log')) ? fs.readFileSync(path.join(f.root, 'diskutil-data-calls.log'), 'utf8').split('\n').length - 1 : 0);
// Sealing itself probes the volume; counts and diskutil_fail_from below are relative to the end of the seal.
const sealed = f => { const r = f.run(); assert.equal(r.status, 0, r.stderr); f.probeBase = probeCount(f); return f; };
const probes = f => probeCount(f) - (f.probeBase || 0);
const reboot = (f, extra = {}) => { Object.assign(f.config, { device_shift: 100, ...extra }); if (extra.diskutil_fail_from) f.config.diskutil_fail_from += f.probeBase || 0; f.saveConfig(); return f; };
const inspectJson = (f, extra) => { const r = f.run(['storage:inspect-authority-reseal'], extra); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
// Admission only (no observe): calls validateInstalledAuthority REPEAT times, optionally rewriting the fixture options after the first call.
function admit(f, { repeat = 1, midway = null } = {}) {
  const script = `const fs=require('node:fs'),path=require('node:path');const s=require(path.join(process.argv[1],'storage-state.cjs'));const out=[];
for(let i=0;i<${repeat};i++){try{s.validateInstalledAuthority();out.push('ok');}catch(e){out.push(e.message);}
if(i===0&&${JSON.stringify(midway)}){const f=path.join(process.env.RESEAL_TEST_FIXTURE,'fixture.json');fs.writeFileSync(f,JSON.stringify({...JSON.parse(fs.readFileSync(f)),...${JSON.stringify(midway)}}));}}
process.stdout.write(JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ['--require', PRELOAD, '-e', script, __dirname], { encoding: 'utf8', timeout: 20000,
    env: { PATH: process.env.PATH, NODE_PATH: process.env.NODE_PATH || '', RESEAL_TEST_FIXTURE: f.root } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('device admission: a reboot renumbering is admitted by the pinned Data volume UUID with no reseal and no writes', t => {
  const f = reboot(sealed(fixture(t)));
  const authority = fs.readFileSync(f.authorityFile), journal = fs.readFileSync(journalFile(f)), before = snapshot(f.state);
  const readback = inspectJson(f);
  assert.equal(readback.normal_admission, true, JSON.stringify(readback));
  assert.equal(readback.refusal, null);
  assert.deepEqual(readback.device_admission, { admitted: true, reason: 'DEVICE_ONLY_VOLUME_MATCH', pinned_volume_uuid: VOLUME_PINNED, live_volume_uuid: VOLUME_PINNED });
  assert.deepEqual(readback.root_drift.map(r => r.changed_fields), [['device'], ['device'], ['device'], ['device']]);
  assert.ok(fs.readFileSync(f.authorityFile).equals(authority)); assert.ok(fs.readFileSync(journalFile(f)).equals(journal));
  assert.deepEqual(snapshot(f.state), before);
  assert.deepEqual(admit(f), ['ok']);
});

// After a reboot the admission lets the container paths run. A container sealed before the reboot must refuse with its own
// code instead of reaching the trash-and-recreate recovery, and nothing under the storage tree may change.
test('device admission: a container sealed before the reboot still refuses after admission passes, and the whole tree is untouched', t => {
  const f = sealed(fixture(t));
  const script = `const fs=require('node:fs'),path=require('node:path');const dir=process.argv[1];
const s=require(path.join(dir,'storage-state.cjs')),c=require(path.join(dir,'storage-containers.cjs'));
const id='00000000-0000-4000-8000-0000000000e1',image=c.imagePath('scratch',id),mount=c.mountPath('scratch');
fs.mkdirSync(image,{recursive:true,mode:0o700});fs.mkdirSync(mount,{recursive:true,mode:0o700});
const seal={object_id:'00000000-0000-4000-8000-0000000000aa',image:s.canonicalIdentity(image)};
fs.writeFileSync(path.join(mount,'.pentacle-container.json'),JSON.stringify({schema:1,kind:'scratch',run_id:id,limit:c.LIMITS.scratch,seal})+'\\n',{mode:0o600});
const file=path.join(process.env.RESEAL_TEST_FIXTURE,'fixture.json');
fs.writeFileSync(file,JSON.stringify({...JSON.parse(fs.readFileSync(file)),device_shift:100}));
const out={shifted:s.canonicalIdentity(image).device!==seal.image.device};
try{s.validateInstalledAuthority();out.admission='ok';}catch(e){out.admission=e.message;}
const present=()=>({attached:image,enumerated:1,foreign:0});
try{c.resolveMounted('scratch',id,present);out.container='resolved';}catch(e){out.container=e.message;}
out.image=fs.existsSync(image);out.marker=fs.existsSync(path.join(mount,'.pentacle-container.json'));
process.stdout.write(JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ['--require', PRELOAD, '-e', script, __dirname], { encoding: 'utf8', timeout: 20000,
    env: { PATH: process.env.PATH, NODE_PATH: process.env.NODE_PATH || '', RESEAL_TEST_FIXTURE: f.root } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { shifted: true, admission: 'ok', container: 'CONTAINER_DEVICE_RENUMBERED', image: true, marker: true });
});

test('device admission: devices that still match never probe the volume', t => {
  const f = sealed(fixture(t));
  assert.deepEqual(admit(f, { repeat: 3 }), ['ok', 'ok', 'ok']);
  assert.equal(probes(f), 0);
  assert.equal(inspectJson(f).device_admission.reason, 'NO_DEVICE_DRIFT');
});

test('device admission: every admission re-measures the volume, so a same-device remount of another volume is refused', t => {
  let f = reboot(sealed(fixture(t)));
  assert.deepEqual(admit(f, { repeat: 3 }), ['ok', 'ok', 'ok']); assert.equal(probes(f), 3, 'a successful measurement is never cached');
  f = reboot(sealed(fixture(t)));
  assert.deepEqual(admit(f, { repeat: 2, midway: { live_backing_uuid: 'ABCDEF01-0000-4000-8000-0000000000AB' } }), ['ok', 'AUTHORITY_ROOT_DRIFT'], 'the volume changed under the same st_dev');
  assert.equal(probes(f), 2);
  f = reboot(sealed(fixture(t)), { diskutil_fail_from: 1, diskutil_mode: 'throw' });
  assert.deepEqual(admit(f, { repeat: 3 }), ['AUTHORITY_ROOT_DRIFT', 'AUTHORITY_ROOT_DRIFT', 'AUTHORITY_ROOT_DRIFT']); assert.equal(probes(f), 1, 'a failed probe is not retried within the process');
});

test('device admission: every unproven case refuses with the existing code and reports why', t => {
  const cases = [
    ['uuid mismatch', { live_backing_uuid: '20000000-0000-4000-8000-0000000000FF' }, 'VOLUME_UUID_MISMATCH'],
    ['diskutil error', { diskutil_fail_from: 2, diskutil_mode: 'throw' }, 'PROBE_FAILED'],
    ['diskutil timeout', { diskutil_fail_from: 2, diskutil_mode: 'timeout' }, 'PROBE_FAILED'],
    ['malformed output', { diskutil_fail_from: 2, diskutil_mode: 'malformed' }, 'PROBE_FAILED'],
    ['wrong mount point', { diskutil_fail_from: 2, diskutil_mode: 'wrong_mount' }, 'PROBE_FAILED'],
    ['wrong filesystem', { diskutil_fail_from: 2, diskutil_mode: 'wrong_fs' }, 'PROBE_FAILED'],
    ['missing uuid', { diskutil_fail_from: 2, diskutil_mode: 'no_uuid' }, 'PROBE_FAILED'],
    ['lowercase uuid', { live_backing_uuid: 'ABCDEF01-0000-4000-8000-0000000000AB', diskutil_fail_from: 2, diskutil_mode: 'lower_uuid' }, 'PROBE_FAILED'],
  ];
  for (const [label, extra, reason] of cases) {
    const f = reboot(sealed(fixture(t)), extra);
    const readback = inspectJson(f);
    assert.equal(readback.normal_admission, false, label); assert.equal(readback.refusal, 'AUTHORITY_ROOT_DRIFT', label);
    assert.equal(readback.device_admission.admitted, false, label); assert.ok(readback.device_admission.reason.startsWith(reason), `${label}: ${readback.device_admission.reason}`);
    if (!extra.diskutil_fail_from) assert.deepEqual(admit(f), ['AUTHORITY_ROOT_DRIFT'], label);
  }
});

test('device admission: no journal, a changed field, a root off the Data volume or a tampered authority never ride on a device shift', t => {
  let f = reboot(fixture(t));   // never resealed: nothing pins a volume
  assert.deepEqual(admit(f), ['AUTHORITY_ROOT_DRIFT']); assert.equal(probes(f), 0, 'no journal means no probe');
  f = reboot(sealed(fixture(t)), { foreign_root_device: true });
  assert.deepEqual(admit(f), ['AUTHORITY_ROOT_DRIFT'], 'worktrees on another device');
  f = reboot(sealed(fixture(t)));
  fs.chmodSync(path.join(f.root, 'agent-workspace/worktrees'), 0o750);
  assert.deepEqual(admit(f), ['AUTHORITY_ROOT_DRIFT'], 'mode changed');
  f = reboot(sealed(fixture(t)));
  const scratch = path.join(f.support, 'ScratchImages'), inode = fs.statSync(scratch).ino;
  fs.rmdirSync(scratch); fs.mkdirSync(scratch, { mode: 0o700 }); assert.notEqual(fs.statSync(scratch).ino, inode);
  assert.deepEqual(admit(f), ['AUTHORITY_ROOT_DRIFT'], 'inode changed');
  f = reboot(sealed(fixture(t)));
  const authority = JSON.parse(fs.readFileSync(f.authorityFile)); authority.roots.worktrees.device = String(BigInt(authority.roots.worktrees.device) + 1n);
  fs.writeFileSync(f.authorityFile, bytes(authority), { mode: 0o600 });
  assert.deepEqual(admit(f), ['AUTHORITY_RESEAL_JOURNAL_DRIFT'], 'authority no longer equals the journal after');
});

test('device admission: pending reseal artifacts and a forged non-uniform journal keep their existing refusals', t => {
  let f = reboot(sealed(fixture(t)));
  fs.writeFileSync(path.join(f.state, `.authority-reseal-${crypto.randomUUID()}-prepare.tmp`), '{}\n', { mode: 0o600 });
  assert.deepEqual(admit(f), ['AUTHORITY_RESEAL_PENDING']);
  f = fixture(t);
  assert.equal(f.run(undefined, { RESEAL_TEST_CRASH: 'after-prepare' }).status, 91);
  reboot(f);
  assert.deepEqual(admit(f), ['AUTHORITY_RESEAL_PENDING']);
  f = reboot(sealed(fixture(t)));
  const j = JSON.parse(fs.readFileSync(journalFile(f))), proof = JSON.parse(Buffer.from(j.proof_bytes, 'base64'));
  proof.roots.worktrees.device = String(BigInt(proof.roots.worktrees.device) + 1n);
  const proofBytes = bytes(proof);
  j.proof_bytes = proofBytes.toString('base64'); j.proof_sha256 = sha(proofBytes);
  j.after = bytes({ ...JSON.parse(Buffer.from(j.before, 'base64')), roots: proof.roots }).toString('base64');
  fs.writeFileSync(journalFile(f), bytes(j), { mode: 0o600 });
  assert.deepEqual(admit(f), ['AUTHORITY_RESEAL_DEVICE_SET']);
});

test('device admission: a symlinked root is refused as it is today, with or without a shift', t => {
  for (const shifted of [false, true]) {
    const f = sealed(fixture(t)); if (shifted) reboot(f);
    const worktrees = path.join(f.root, 'agent-workspace/worktrees'), moved = `${worktrees}-real`;
    fs.renameSync(worktrees, moved); fs.symlinkSync(moved, worktrees);
    // Unshifted: the invalid root is the first fault. Shifted: the device drift on an earlier root used to win; either way it refuses.
    const [outcome] = admit(f); assert.match(outcome, shifted ? /^AUTHORITY_ROOT_(INVALID|DRIFT)$/ : /^AUTHORITY_ROOT_INVALID$/);
  }
});

test('device admission: a device-only ticket difference has its own refusal, other drift keeps the old one', () => {
  const { validateGitFacts } = require('./storage-worktrees.cjs');
  const ticket = { branch: 'b', head: 'h', upstream: 'origin/b', device: '16777231', inode: '5' };
  const facts = { branch: 'b', head: 'h', upstream: 'origin/b', device: '16777232', inode: '5', dirty: '', counts: [0, 0], remotely_contained: true };
  assert.throws(() => validateGitFacts(ticket, facts), /^Error: WORKTREE_DEVICE_RENUMBERED$/);
  assert.throws(() => validateGitFacts(ticket, { ...facts, inode: '6' }), /^Error: WORKTREE_IDENTITY_DRIFT$/);
  assert.throws(() => validateGitFacts(ticket, { ...facts, device: '16777233', branch: 'other' }), /^Error: WORKTREE_IDENTITY_DRIFT$/);
});
