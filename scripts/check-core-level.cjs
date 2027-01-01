#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const LEVEL_FILE = 'config/pentacle-chat-core-level.json';
const CORE = 'pentacle-chat-core/src';
// The source, and the icon table its lane rules read. It lies beside `src`, so its name in the lists starts with `../`.
const COMPARED = [CORE, 'pentacle-chat-core/lane_icons.json'];
// Tests and sample data are compared only where a list names them. Most are one side's own.
const compared = (level) => [...COMPARED, ...[...level.shared, ...level.watched].map((file) => path.posix.join(CORE, file))];
const listName = (file) => path.posix.relative(CORE, file);

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 120000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  // Git's own text is not passed on: it can carry an address, a user name or a path.
  if (result.error || result.status !== 0) throw new Error(`[core-level] git ${args[0]} failed`);
  return result.stdout.trim();
}

// Blob id of each core source file as it would be compiled now, committed or not.
function phoneFiles(root, paths) {
  const names = git(root, 'ls-files', '-z', '-co', '--exclude-standard', '--', ...paths).split('\0')
    .filter((name) => name && fs.existsSync(path.join(root, name)));
  const ids = git(root, 'hash-object', '--', ...names).split('\n');
  return new Map(names.map((name, index) => [listName(name), ids[index]]));
}

function webFiles(repo, commit, paths) {
  return new Map(git(repo, 'ls-tree', '-r', '-z', commit, '--', ...paths).split('\0').filter(Boolean)
    .map((entry) => [listName(entry.split('\t')[1]), entry.split(/\s/)[2]]));
}

// shared: rule 1 failures. problems: what stops a release (rule 2, or nothing could be compared).
function checkCoreLevel(root = ROOT) {
  const level = JSON.parse(fs.readFileSync(path.join(root, LEVEL_FILE), 'utf8'));
  const recorded = level.web_commit;
  if (!/^[0-9a-f]{40}$/.test(recorded)) throw new Error(`[core-level] ${LEVEL_FILE}: web_commit must be a full commit id`);
  const result = { recorded_commit: recorded, web_main: null, changed_files: [], problems: [], shared: [], failed: false };
  const phone = phoneFiles(root, compared(level));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'core-level-'));
  const fetch = (ref) => git(repo, 'fetch', '--quiet', '--no-tags', '--filter=blob:none', 'web', ref);
  try {
    git(repo, 'init', '--quiet', '--bare');
    git(repo, 'remote', 'add', 'web', level.web_repository);
    try {
      fetch('refs/heads/main');
    } catch {
      result.problems.push(`NOT CHECKED: Web main is unreachable (${level.web_repository}), nothing was compared`);
      return result;
    }
    const main = git(repo, 'rev-parse', 'FETCH_HEAD');
    result.web_main = main;
    try {
      fetch(recorded);
      git(repo, 'merge-base', '--is-ancestor', recorded, main);
    } catch {
      result.problems.push(`NOT CHECKED: recorded commit ${recorded} is not on Web main`);
      result.failed = true;
      return result;
    }
    const before = webFiles(repo, recorded, compared(level));
    const now = webFiles(repo, main, compared(level));
    const short = (commit) => commit.slice(0, 8);
    result.shared = level.shared.filter((file) => !phone.has(file) || phone.get(file) !== before.get(file))
      .map((file) => `${file} is listed as shared but differs from Web ${short(recorded)}`);
    result.failed = result.shared.length > 0;
    for (const list of ['shared', 'watched']) {
      for (const file of level[list].filter((name) => before.get(name) !== now.get(name))) {
        const commits = git(repo, 'log', '--abbrev=8', '--format=%h', `${recorded}..${main}`, '--', path.posix.join(CORE, file));
        const step = phone.has(file) && phone.get(file) === now.get(file)
          ? `; it now equals the phone's file: move web_commit to ${main}${list === 'watched' ? ' and list it under shared' : ''}`
          : '';
        result.changed_files.push(file);
        result.problems.push(`${file} (${list}) changed on Web main in ${commits.split('\n').join(' ')}; recorded ${short(recorded)}, main ${short(main)}${step}`);
      }
    }
    const listed = [...level.shared, ...level.watched, ...level.own];
    for (const file of [...new Set([...phone.keys(), ...now.keys()])].sort()) {
      const times = listed.filter((name) => name === file).length;
      if (times !== 1) result.problems.push(`${file} is in ${times ? 'more than one list' : 'no list'} of ${LEVEL_FILE}`);
    }
    return result;
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

// For a release: any problem stops it unless somebody writes down why it may go on.
function releaseCoreLevel({ root = ROOT, reason, log = console.log } = {}) {
  if (reason !== undefined && !reason.trim()) throw new Error('[core-level] --core-level-reason needs a text');
  const { recorded_commit, web_main, changed_files, problems } = checkCoreLevel(root);
  const evidence = { recorded_commit, web_main, changed_files, problems, reason: reason?.trim() ?? null };
  if (problems.length && !evidence.reason) {
    throw new Error(`[core-level] Refusing the release:\n${problems.join('\n')}\n`
      + `Take each change over or decide against it, then move web_commit in ${LEVEL_FILE}; or pass --core-level-reason "text".`);
  }
  log(`[core-level] core_level ${JSON.stringify(evidence)}`);
  return evidence;
}

// The public checks: only a failed rule 1 (or a recorded commit that cannot be read) fails them.
if (require.main === module) {
  try {
    const { recorded_commit, web_main, problems, shared, failed } = checkCoreLevel(process.argv[2] && path.resolve(process.argv[2]));
    for (const line of problems) console.log(`[core-level] ${line} (stops a release)`);
    for (const line of shared) console.error(`[core-level] ${line}`);
    if (failed) process.exitCode = 1;
    else if (web_main) console.log(`[core-level] shared files equal Web ${recorded_commit.slice(0, 8)}; ${problems.length} findings for a release`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { checkCoreLevel, releaseCoreLevel };
