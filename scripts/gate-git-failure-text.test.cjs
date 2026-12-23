'use strict';

// A failed git call in the release check says why, and never prints git's own text: only phrases of a
// fixed list that occur in it. Every address, user, token and path here is invented.

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { GIT_REASONS, gitFailureText, requireGateCodeProvenance } = require('./gate-code-provenance.cjs');
const { attestTrackedTree } = require('./storage-cli-bootstrap.cjs');

const UNPRINTED = 'git gave a reason this check does not print';
const SECRETS = ['Zq9xInventedToken', 'hunter2invented', 'ghp_Inv3ntedN0User', 'pw-made-up-77', 'qa-invented-user', 'qa-owner', 'invented-path', 'example.test', 'host.invalid'];
const leaked = (text) => SECRETS.flatMap((secret) => [secret, secret.slice(0, 6), secret.slice(-6)]).filter((part) => text.includes(part));
const failure = (stderr) => gitFailureText({ status: 128, stderr });
// The printed text is made of our phrases only, or is the fixed sentence.
function onlyOurs(text) {
  if (text === UNPRINTED) return true;
  return text.split('; ').every((part) => GIT_REASONS.includes(part) || /^The requested URL returned error: [0-9]{3}$/.test(part));
}

const ADDRESSES = {
  'user and password': 'https://builder:Zq9xInventedToken@git.example.test/org/repo.git',
  'token with no user name': 'https://ghp_Inv3ntedN0User@git.example.test/org/repo.git',
  'credential query value': 'https://git.example.test/org/repo.git?access_token=hunter2invented&x=1',
  'wrapped over two lines': 'https://builder:Zq9xInvented\nToken@git.example.test/org/repo.git',
  'indented continuation': 'https://builder:Zq9xInvented\n\t    Token@git.example.test/repo.git',
  'no-break space inside': 'https://builder:Zq9xInvented Token@git.example.test/repo.git',
  'invisible marks inside': 'https://bui​lder:Zq9x⁠Invented­Token@git.example.test/repo.git',
  'fully encoded': '%68%74%74%70%73%3A%2F%2Fbuilder%3Apw-made-up-77%40git.example.test',
  'neighbouring addresses': 'https://a:Zq9xInventedToken@one.example.test/x,https://b:pw-made-up-77@two.example.test/y',
};

for (const [name, address] of Object.entries(ADDRESSES)) {
  for (const quoted of [true, false]) {
    test(`no part of an invented address is printed: ${name}, ${quoted ? 'quoted' : 'unquoted'}`, () => {
      const text = failure(`fatal: unable to access ${quoted ? `'${address}'` : address}: The requested URL returned error: 403\n`);
      assert.equal(text, 'The requested URL returned error: 403');
      assert.deepEqual(leaked(text), [], text);
    });
  }
}

test('an SSH user wrapped onto the line before its host is not printed', () => {
  const text = failure('qa-invented-user\n@host.invalid: Permission denied (publickey).\r\nfatal: Could not read from remote repository.\n');
  assert.equal(text, 'permission denied; could not read from remote repository');
  assert.deepEqual(leaked(text), [], text);
});

test('a quoted path with an apostrophe inside is not printed', () => {
  const text = failure("fatal: '/private/qa-owner's-invented-path' does not appear to be a git repository\nfatal: Could not read from remote repository.\n\n"
    + 'Please make sure you have the correct access rights\nand the repository exists.\n');
  assert.equal(text, 'does not appear to be a git repository; could not read from remote repository');
  assert.deepEqual(leaked(text), [], text);
});

test('every review shape prints only phrases of the list', () => {
  const shapes = [
    ...Object.values(ADDRESSES).map((address) => `fatal: ${address}\n`),
    'qa-invented-user\n@host.invalid:\n',
    "fatal: '/private/qa-owner\\'s-invented-path\" here\n",
  ];
  for (const shape of shapes) {
    const text = failure(shape);
    assert.ok(onlyOurs(text), text);
    assert.deepEqual(leaked(text), [], text);
  }
});

test('real git messages give their reason', () => {
  assert.equal(failure("fatal: unable to access 'https://git.example.test/org/repo.git/': Could not resolve host: git.example.test\n"),
    'could not resolve host');
  assert.equal(failure("fatal: unable to access 'https://git.example.test/org/repo.git/': Failed to connect to git.example.test port 443 after 10 ms: Couldn't connect to server\n"),
    "failed to connect; couldn't connect to server");
  assert.equal(failure("fatal: couldn't find remote ref main\n"), "couldn't find remote ref");
});

test('a reason wrapped over two lines is still found', () => {
  assert.equal(failure('fatal: Could not read from\n    remote repository.\n'), 'could not read from remote repository');
});

test('reasons are matched ignoring case, in the order found, at most three', () => {
  assert.equal(failure('FATAL: COULD NOT RESOLVE HOST: x'), 'could not resolve host');
  assert.equal(failure('error: early eof\nfatal: bad object 1234\nfatal: index file corrupt\nfatal: cannot lock ref x'),
    'early EOF; bad object; index file corrupt');
});

test('an HTTP failure prints exactly three digits of its code', () => {
  assert.equal(failure('error: The requested URL returned error: 502'), 'The requested URL returned error: 502');
  assert.equal(failure('error: The requested URL returned error: 40312'), UNPRINTED);
});

test('a text with no listed reason gives the fixed sentence', () => {
  assert.equal(failure('fatal: something new went wrong at /home/qa-invented-user/repo\n'), UNPRINTED);
});

test('missing text, a failed start and a signal are named', () => {
  assert.equal(gitFailureText({ status: 128, stderr: '' }), 'git gave no error text');
  assert.equal(gitFailureText({ status: 128, stderr: ' \n' }), 'git gave no error text');
  assert.equal(gitFailureText({ status: 128 }), 'git gave no error text');
  assert.equal(gitFailureText({ status: null, error: Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }) }), 'git did not start: ENOENT');
  assert.equal(gitFailureText({ status: null, error: Object.assign(new Error('spawn /home/qa-invented-user/git'), { code: 'qa-invented-user' }) }), 'git did not start');
  assert.equal(gitFailureText({ status: null, signal: 'SIGKILL', stderr: '' }), 'git stopped by SIGKILL');
});

function scratch() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gate-git-failure-text-'));
}

test('the provenance check says why git failed, without the remote address', () => {
  const root = scratch();
  try {
    const checkout = path.join(root, 'checkout');
    execFileSync('git', ['init', '--quiet', '-b', 'main', checkout]);
    fs.writeFileSync(path.join(checkout, 'gate.txt'), 'reviewed\n');
    execFileSync('git', ['add', 'gate.txt'], { cwd: checkout });
    execFileSync('git', ['-c', 'user.name=Gate Test', '-c', 'user.email=gate@example.test', 'commit', '--quiet', '-m', 'gate'], { cwd: checkout });
    // An origin that does not exist, named with an invented credential.
    execFileSync('git', ['remote', 'add', 'origin', path.join(root, 'builder:Zq9xInventedToken@missing.git')], { cwd: checkout });
    assert.throws(() => requireGateCodeProvenance(checkout), (error) => {
      assert.match(error.message, /^RUN_GATE_CODE_GIT_FAILED:ls-remote --heads --tags origin: does not appear to be a git repository(; could not read from remote repository)?: gate checkout must be pushed$/);
      assert.deepEqual(leaked(error.message), [], error.message);
      return true;
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the snapshot check says why git failed', () => {
  const root = scratch();
  try {
    assert.throws(() => attestTrackedTree(root, 'a'.repeat(40)), /^Error: GATE_CODE_SNAPSHOT_GIT:rev-parse:128: not a git repository$/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
