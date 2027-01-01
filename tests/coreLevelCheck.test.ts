import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type Evidence = {
  recorded_commit: string;
  web_main: string | null;
  changed_files: string[];
  problems: string[];
  reason: string | null;
};

const REPO_ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(REPO_ROOT, 'scripts', 'check-core-level.cjs');
const PROD_BUILD = path.join(REPO_ROOT, 'scripts', 'prod-build.cjs');
const ACCOUNT_HOME_PRELOAD = path.join(__dirname, 'fixtures', 'releaseAccountHomePreload.cjs');
const ENDPOINT = 'wss://control.fixture.internal:7791/ws';
const SETTINGS = `export default ${JSON.stringify({
  backend: { wsUrl: ENDPOINT },
  hosts: { fixture: { sigil: 'mage' } },
  features: { assistantStreamId: 'fixture-assistant' },
})};\n`;

const releaseCoreLevel = (root: string, reason?: string): Evidence =>
  require('../scripts/check-core-level.cjs').releaseCoreLevel({ root, reason, log: () => {} });
const prodBuild = () => require('../scripts/prod-build.cjs') as {
  runIosDevice: (options: Record<string, unknown>) => number;
  runIosRelease: (options: Record<string, unknown>) => number;
};

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) fs.rmSync(dir, { force: true, recursive: true });
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();
}

function write(root: string, name: string, text: string) {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  fs.writeFileSync(path.join(root, name), text);
}

function commit(root: string, files: Record<string, string>): string {
  for (const [name, text] of Object.entries(files)) write(root, `pentacle-chat-core/src/${name}`, text);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'fixture');
  return git(root, 'rev-parse', 'HEAD');
}

type Level = { web_repository: string; web_commit: string; shared: string[]; watched: string[]; own: string[] };

// A levelled pair: one shared file, one the phone holds ahead of the Web, one of each side's own.
function pair(change: Partial<Level> = {}) {
  const web = tempDir('core-level-web-');
  git(web, 'init', '-q', '-b', 'main');
  const recorded = commit(web, { 'shared.ts': 'rule\n', 'utcProse.ts': 'old time\n', 'web.ts': 'web only\n' });
  const phone = tempDir('core-level-phone-');
  git(phone, 'init', '-q', '-b', 'main');
  write(phone, '.gitignore', 'pentacle.config.local.ts\n.DS_Store\n');
  const level: Level = {
    web_repository: web,
    web_commit: recorded,
    shared: ['shared.ts'],
    watched: ['utcProse.ts'],
    own: ['web.ts', 'phone.ts'],
    ...change,
  };
  const record = (next: Partial<Level>) =>
    write(phone, 'config/pentacle-chat-core-level.json', JSON.stringify(Object.assign(level, next)));
  record({});
  commit(phone, { 'shared.ts': 'rule\n', 'utcProse.ts': 'new time\n', 'phone.ts': 'phone only\n' });
  return { web, phone, recorded, record };
}

const short = (sha: string) => sha.slice(0, 8);
const publicChecks = (root: string) => spawnSync(process.execPath, [SCRIPT, root], { encoding: 'utf8', timeout: 20000 });

function message(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected a refusal');
}

describe('chat core level with the Web', () => {
  test('a levelled pair passes both rules and records the commits', () => {
    const { phone, recorded } = pair();
    write(phone, 'pentacle-chat-core/src/.DS_Store', 'ignored by git');
    expect(releaseCoreLevel(phone)).toEqual({
      recorded_commit: recorded, web_main: recorded, changed_files: [], problems: [], reason: null,
    });
    const result = publicChecks(phone);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`shared files equal Web ${short(recorded)}; 0 findings`);
  });

  test('rule 1: a shared file that differs from the recorded Web file fails the public checks', () => {
    const { phone, recorded } = pair();
    write(phone, 'pentacle-chat-core/src/shared.ts', 'phone edit\n');
    const result = publicChecks(phone);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`shared.ts is listed as shared but differs from Web ${short(recorded)}`);
  });

  test.each([['shared', 'shared.ts'], ['watched', 'utcProse.ts']])(
    'rule 2: a %s file changed on Web main stops a release and only prints in the public checks',
    (list, file) => {
      const { web, phone, recorded } = pair();
      const main = commit(web, { [file]: 'web repair\n' });
      const refusal = message(() => releaseCoreLevel(phone));
      expect(refusal).toContain(`${file} (${list}) changed on Web main in ${short(main)}`);
      expect(refusal).toContain(`recorded ${short(recorded)}, main ${short(main)}`);
      expect(refusal).toContain('--core-level-reason');
      const result = publicChecks(phone);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(`${file} (${list}) changed on Web main`);
    },
  );

  test('the icon table beside the source is compared like a source file', () => {
    const { web, phone, record } = pair();
    const icons = 'pentacle-chat-core/lane_icons.json';
    write(web, icons, '{}\n');
    write(phone, icons, '{}\n');
    const recorded = commit(web, {});
    record({ web_commit: recorded });
    expect(message(() => releaseCoreLevel(phone))).toContain('../lane_icons.json is in no list');
    record({ shared: ['shared.ts', '../lane_icons.json'] });
    expect(releaseCoreLevel(phone).problems).toEqual([]);
    write(web, icons, '{"map":["route"]}\n');
    const main = commit(web, {});
    expect(message(() => releaseCoreLevel(phone))).toContain(`../lane_icons.json (shared) changed on Web main in ${short(main)}`);
    write(phone, icons, '{"phone":[]}\n');
    expect(publicChecks(phone).stderr).toContain(`../lane_icons.json is listed as shared but differs from Web ${short(recorded)}`);
  });

  test('a test or sample file is compared where a list names it, also one the Web does not have yet', () => {
    const { web, phone, record } = pair();
    const [sample, rules, other] = ['tests/fixtures/cases.json', 'tests/rules.test.ts', 'tests/other.test.ts'];
    write(web, `pentacle-chat-core/${sample}`, '{}\n');
    for (const [name, text] of [[sample, '{}\n'], [rules, 'phone rules\n'], [other, 'phone only\n']]) write(phone, `pentacle-chat-core/${name}`, text);
    const recorded = commit(web, {});
    record({ web_commit: recorded, shared: ['shared.ts', `../${sample}`], watched: ['utcProse.ts', `../${rules}`] });
    expect(releaseCoreLevel(phone).problems).toEqual([]);
    write(phone, `pentacle-chat-core/${sample}`, '{"phone":1}\n');
    expect(publicChecks(phone).stderr).toContain(`../${sample} is listed as shared but differs from Web ${short(recorded)}`);
    write(phone, `pentacle-chat-core/${sample}`, '{}\n');
    write(web, `pentacle-chat-core/${sample}`, '{"web":1}\n');
    write(web, `pentacle-chat-core/${rules}`, 'web rules\n');
    write(web, `pentacle-chat-core/${other}`, 'web rules\n');
    const main = commit(web, {});
    expect(releaseCoreLevel(phone, 'read the findings').changed_files).toEqual([`../${sample}`, `../${rules}`]);
    expect(message(() => releaseCoreLevel(phone))).toContain(`../${sample} (shared) changed on Web main in ${short(main)}`);
  });

  test('the eight test and sample files of the lane rules are in the lists of this repository', () => {
    const { shared, watched } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'config/pentacle-chat-core-level.json'), 'utf8')) as Level;
    const named = [...shared, ...watched].filter((name) => name.startsWith('../tests/'));
    expect(named).toHaveLength(8);
    for (const name of named) expect(fs.existsSync(path.join(REPO_ROOT, 'pentacle-chat-core/src', name))).toBe(true);
  });

  test('a change to a file of the Web\'s own stops nothing', () => {
    const { web, phone } = pair();
    const main = commit(web, { 'web.ts': 'web feature\n' });
    expect(releaseCoreLevel(phone)).toMatchObject({ web_main: main, changed_files: [], problems: [] });
  });

  test.each([
    ['a new Web file', (web: string) => commit(web, { 'fresh.ts': 'x\n' }), {}, 'fresh.ts is in no list'],
    ['a new phone file', (_web: string, phone: string) => write(phone, 'pentacle-chat-core/src/fresh.ts', 'x\n'), {}, 'fresh.ts is in no list'],
    ['a file in two lists', () => {}, { own: ['web.ts', 'phone.ts', 'shared.ts'] }, 'shared.ts is in more than one list'],
  ])('rule 2: %s stops a release and only prints in the public checks', (_label, change, level, line) => {
    const { web, phone } = pair(level);
    change(web, phone);
    expect(message(() => releaseCoreLevel(phone))).toContain(line);
    const result = publicChecks(phone);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(line);
  });

  test('an unreachable Web stops a release and is named in the public checks', () => {
    const { phone, recorded } = pair({ web_repository: path.join(os.tmpdir(), 'core-level-no-such-repository') });
    expect(message(() => releaseCoreLevel(phone))).toContain('NOT CHECKED: Web main is unreachable');
    const result = publicChecks(phone);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('NOT CHECKED: Web main is unreachable');
    expect(result.stdout).not.toContain('shared files equal');
    expect(releaseCoreLevel(phone, 'Web host down')).toMatchObject({
      recorded_commit: recorded, web_main: null, reason: 'Web host down',
    });
  });

  test('a recorded commit the Web does not have fails the public checks', () => {
    const { phone } = pair({ web_commit: 'a'.repeat(40) });
    expect(publicChecks(phone).status).toBe(1);
    expect(message(() => releaseCoreLevel(phone))).toContain('is not on Web main');
  });

  test('a recorded commit that only a side branch has fails the public checks', () => {
    const { web, phone, record } = pair();
    git(web, 'switch', '-q', '-c', 'side');
    record({ web_commit: commit(web, { 'web.ts': 'side work\n' }) });
    git(web, 'switch', '-q', 'main');
    expect(publicChecks(phone).status).toBe(1);
    expect(message(() => releaseCoreLevel(phone))).toContain('is not on Web main');
  });

  test('a recorded commit that is a branch name, which would never differ from main, is refused', () => {
    const { web, phone } = pair({ web_commit: 'main' });
    commit(web, { 'shared.ts': 'web repair\n' });
    expect(publicChecks(phone).status).toBe(1);
    expect(message(() => releaseCoreLevel(phone, 'go on'))).toContain('web_commit must be a full commit id');
  });

  test.each(['', '   '])('an empty reason %j is refused, also when nothing changed', (reason) => {
    const { phone } = pair();
    expect(message(() => releaseCoreLevel(phone, reason))).toContain('--core-level-reason needs a text');
  });

  test('when the time fix reaches Web main the check asks to move the commit and list the file as shared', () => {
    const { web, phone, record } = pair();
    const main = commit(web, { 'utcProse.ts': 'new time\n' });
    const { problems } = releaseCoreLevel(phone, 'read the findings');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('utcProse.ts (watched) changed on Web main');
    expect(problems[0]).toContain(`it now equals the phone's file: move web_commit to ${main} and list it under shared`);
    record({ web_commit: main, shared: ['shared.ts', 'utcProse.ts'], watched: [] });
    expect(releaseCoreLevel(phone)).toMatchObject({ recorded_commit: main, problems: [] });
  });
});

// The check is on by default. No case here or for install-release-config stands in for it: the only
// stand-in below it is the made-up Web repository in a folder, so forgetting an argument cannot switch it off.
describe('release entry points', () => {
  const options = (phone: string, calls: string[][], exportDir: string) => ({
    env: {},
    cwd: phone,
    releaseHome: path.join(phone, 'no-release-home'),
    exportDir,
    readConfig: () => ({ backend: { wsUrl: ENDPOINT }, hosts: { fixture: { sigil: 'mage' } } }),
    runCommand: (argv: string[]) => {
      calls.push(argv);
      if (argv[1] === 'export') write(exportDir, 'main.jsbundle', `bundle endpoint ${ENDPOINT}`);
      return 0;
    },
  });
  const evidence = (exportDir: string) =>
    JSON.parse(fs.readFileSync(path.join(exportDir, 'pentacle-production-build-evidence.json'), 'utf8'));

  test.each(['runIosRelease', 'runIosDevice'] as const)('%s stops before anything is compiled', (runner) => {
    const { web, phone } = pair();
    commit(web, { 'utcProse.ts': 'web repair\n' });
    const calls: string[][] = [];
    const run = options(phone, calls, tempDir('core-level-export-'));
    expect(message(() => prodBuild()[runner](run))).toContain('utcProse.ts (watched) changed on Web main');
    expect(message(() => prodBuild()[runner]({ ...run, coreLevelReason: ' ' }))).toContain('needs a text');
    expect(calls).toEqual([]);
  });

  test('a release that goes on records the commits, the changed files and the reason in the build evidence', () => {
    const { web, phone, recorded } = pair();
    const main = commit(web, { 'utcProse.ts': 'web repair\n' });
    const exportDir = tempDir('core-level-export-');
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(prodBuild().runIosRelease({ ...options(phone, [], exportDir), coreLevelReason: 'desk: ship tonight' })).toBe(0);
    } finally {
      log.mockRestore();
    }
    expect(evidence(exportDir).core_level).toEqual({
      recorded_commit: recorded,
      web_main: main,
      changed_files: ['utcProse.ts'],
      problems: [expect.stringContaining('utcProse.ts')],
      reason: 'desk: ship tonight',
    });
  });
});

// The route the phone builds take: install the settings, then xcodebuild.
describe('install-release-config', () => {
  function host() {
    const accountHome = tempDir('core-level-account-');
    const home = path.join(accountHome, '.local', 'share', 'pentacle', 'mobile-release');
    write(home, 'pentacle.config.production.ts', SETTINGS);
    write(home, 'manifest.json', JSON.stringify({
      schema_version: 1,
      config_sha256: crypto.createHash('sha256').update(SETTINGS).digest('hex'),
      required_keys: [],
      retained_config: 'pentacle.config.production.ts',
    }));
    return accountHome;
  }

  const install = (phone: string, ...args: string[]) => spawnSync(
    process.execPath,
    ['-r', ACCOUNT_HOME_PRELOAD, PROD_BUILD, 'install-release-config', ...args],
    {
      cwd: phone,
      // TMPDIR: the release gate forbids writing to /tmp, and the check needs a temporary folder.
      env: { PATH: process.env.PATH || '', TMPDIR: os.tmpdir(), NODE_ENV: 'production', HOME: tempDir('core-level-seat-'), PENTACLE_TEST_ACCOUNT_HOME: host() },
      encoding: 'utf8',
      timeout: 20000,
    },
  );
  const settingsFiles = (phone: string) => fs.readdirSync(phone).filter((name) => name.startsWith('pentacle.config.'));

  test('writes nothing when the Web has moved on, or with no reason, an empty one, another option in its place or two', () => {
    const { web, phone } = pair();
    commit(web, { 'shared.ts': 'web repair\n' });
    const flag = '--core-level-reason';
    for (const args of [[], [flag, ''], [flag], [flag, '--verbose'], [flag, ' --verbose'], [flag, '-v'], [flag, flag, 'ship it'], [flag, 'ship it', flag, 'or not']]) {
      const result = install(phone, ...args);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('[core-level]');
      expect(settingsFiles(phone)).toEqual([]);
    }
  });

  test('goes on with a reason and prints the result', () => {
    const { web, phone } = pair();
    const main = commit(web, { 'shared.ts': 'web repair\n' });
    const result = install(phone, '--core-level-reason', 'desk: ship tonight');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`"web_main":"${main}"`);
    expect(result.stdout).toContain('"changed_files":["shared.ts"]');
    expect(result.stdout).toContain('"reason":"desk: ship tonight"');
    expect(fs.readFileSync(path.join(phone, 'pentacle.config.local.ts'), 'utf8')).toBe(SETTINGS);
  });
});
