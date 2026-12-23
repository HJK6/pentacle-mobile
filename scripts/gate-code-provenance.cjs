'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Git's text is never printed: it can carry an address, a user name, a token or a path. A failed call
// names only the phrases of this fixed list that occur in it, ignoring case and line wrapping, in the order found.
const GIT_REASONS = Object.freeze([
  'could not resolve host', 'connection timed out', 'operation timed out', 'connection refused',
  'connection reset', 'network is unreachable', 'failed to connect', "couldn't connect to server",
  'no route to host', 'hung up unexpectedly', 'SSL certificate problem', 'server certificate verification failed',
  'authentication failed', 'could not read username', 'could not read password', 'terminal prompts disabled',
  'permission denied', 'host key verification failed', 'repository not found', 'does not appear to be a git repository',
  'not a git repository', 'could not read from remote repository', "couldn't find remote ref", 'unknown revision',
  'bad object', 'bad revision', 'ambiguous argument', 'needed a single revision', 'not our ref', 'early EOF',
  'index file corrupt', 'no space left on device', 'dubious ownership', 'cannot lock ref',
]);
const GIT_REASON_LIMIT = 3;
const HTTP_FAILURE = /the requested url returned error: ([0-9]{3})(?![0-9])/;

function gitReasons(raw) {
  // Every run of white space counts as one space, so a reason wrapped over two lines is still found.
  const text = String(raw).toLowerCase().replace(/\s+/g, ' ');
  const found = GIT_REASONS.map((reason) => ({ at: text.indexOf(reason.toLowerCase()), reason }));
  const http = HTTP_FAILURE.exec(text);
  if (http) found.push({ at: http.index, reason: `The requested URL returned error: ${http[1]}` });
  return found.filter(({ at }) => at !== -1).sort((a, b) => a.at - b.at)
    .slice(0, GIT_REASON_LIMIT).map(({ reason }) => reason).join('; ');
}

function gitFailureText(result) {
  if (result?.error) {
    const code = String(result.error.code ?? '');
    return /^[A-Z]+$/.test(code) ? `git did not start: ${code}` : 'git did not start';
  }
  if (result?.signal) {
    const signal = String(result.signal);
    return /^[A-Z][A-Z0-9]*$/.test(signal) ? `git stopped by ${signal}` : 'git stopped by a signal';
  }
  if (!String(result?.stderr ?? '').trim()) return 'git gave no error text';
  return gitReasons(result.stderr) || 'git gave a reason this check does not print';
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    throw new Error(`RUN_GATE_CODE_GIT_FAILED:${args.join(' ')}: ${gitFailureText(result)}`);
  }
  return result.stdout.trim();
}

function tryGit(root, args) {
  return spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function requirePushedCommit(root, sha, code = 'RUN_CANDIDATE_UNPUSHED') {
  if (!/^[0-9a-f]{40}$/.test(sha || '')) throw new Error(`${code}: invalid commit`);
  if (tryGit(root, ['cat-file', '-e', `${sha}^{commit}`]).status !== 0
      || git(root, ['cat-file', '-t', sha]) !== 'commit') {
    throw new Error(`${code}: invalid commit`);
  }
  const advertised = [...new Set(git(root, ['ls-remote', '--heads', '--tags', 'origin'])
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t', 1)[0]))];
  if (advertised.includes(sha)) return sha;
  const missing = advertised.filter((tip) => tryGit(root, ['cat-file', '-e', `${tip}^{commit}`]).status !== 0);
  if (missing.length) {
    git(root, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', 'origin', ...missing]);
  }
  const contained = advertised.some((tip) => tryGit(root, ['merge-base', '--is-ancestor', sha, `${tip}^{commit}`]).status === 0);
  if (!contained) throw new Error(`${code}: commit must be pushed`);
  return sha;
}

function requireGateCodeProvenance(root) {
  const gateCodeSha = git(root, ['rev-parse', 'HEAD']);
  if (git(root, ['status', '--porcelain=v1', '--untracked-files=all'])) {
    throw new Error('RUN_GATE_CODE_DIRTY: gate checkout must be clean');
  }
  try { requirePushedCommit(root, gateCodeSha, 'RUN_GATE_CODE_UNPUSHED'); }
  catch (error) { throw new Error(`${error.message}: gate checkout must be pushed`); }
  return { gate_code_sha: gateCodeSha, gate_code_tree_clean: true };
}

function requireMatchingGateCodeProvenance(root, recorded) {
  const current = requireGateCodeProvenance(root);
  if (recorded?.gate_code_sha !== current.gate_code_sha || recorded?.gate_code_tree_clean !== true) {
    throw new Error('RUN_GATE_CODE_PROVENANCE_DRIFT');
  }
  return current;
}

function requireEvidenceProvenance(root, recorded) {
  const summary = JSON.parse(fs.readFileSync(path.join(root, 'run.json'), 'utf8'));
  const native = JSON.parse(fs.readFileSync(path.join(root, 'native-root.json'), 'utf8'));
  const candidateSha = recorded?.candidate_ref;
  const gateCodeSha = recorded?.gate_code_sha;
  const journalLegacy = gateCodeSha === undefined && recorded?.gate_code_tree_clean === undefined;
  const evidenceLegacy = summary.candidate_sha === undefined
    && summary.gate_code_sha === undefined
    && summary.gate_code_tree_clean === undefined;
  if (journalLegacy || evidenceLegacy) {
    if (!journalLegacy || !evidenceLegacy || !/^[0-9a-f]{40}$/.test(candidateSha || '') || summary.sha !== candidateSha || native.candidate_sha !== candidateSha) {
      throw new Error('EVIDENCE_GATE_CODE_PROVENANCE_MISMATCH');
    }
    return { candidate_sha: candidateSha, legacy: true };
  }
  if (
    !/^[0-9a-f]{40}$/.test(candidateSha || '')
    || !/^[0-9a-f]{40}$/.test(gateCodeSha || '')
    || recorded.gate_code_tree_clean !== true
    || summary.sha !== candidateSha
    || summary.candidate_sha !== candidateSha
    || summary.gate_code_sha !== gateCodeSha
    || summary.gate_code_tree_clean !== true
    || native.candidate_sha !== candidateSha
  ) throw new Error('EVIDENCE_GATE_CODE_PROVENANCE_MISMATCH');
  return { candidate_sha: candidateSha, gate_code_sha: gateCodeSha, gate_code_tree_clean: true };
}

module.exports = { GIT_REASONS, gitFailureText, requireEvidenceProvenance, requireGateCodeProvenance, requireMatchingGateCodeProvenance, requirePushedCommit };
