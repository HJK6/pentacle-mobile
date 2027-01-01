import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { buildExpoExtra } from '../app.config';
import type { PentacleConfig } from '../pentacle.config.example';

type ReleaseOptions = {
  env?: Record<string, string | undefined>;
  cwd?: string;
  releaseHome?: string;
  readConfig?: (projectRoot: string) => unknown;
  warn?: (line: string) => void;
};

type ReleaseStamp = { source_sha: string | null; config_sha256: string; dirty: boolean };

const prodBuild = require('../scripts/prod-build.cjs') as {
  BASE_ENV_ALLOWLIST: readonly string[];
  RELEASE_MINIMUM_KEYS: readonly string[];
  buildCleanProductionEnv: (env: Record<string, string | undefined>) => Record<string, string | undefined>;
  releaseHomeDir: (home?: string) => string;
  readReleaseManifest: (releaseHome?: string) => null | { path: string; sha256: string; config_sha256: string };
  enforceReleaseSettings: (label: string, options?: ReleaseOptions) => {
    manifestPresent: boolean;
    stamp: ReleaseStamp | null;
  };
  installReleaseConfig: (options?: ReleaseOptions & { log?: (line: string) => void }) => string;
  runIosDevice: (options?: Record<string, unknown>) => number;
  runIosRelease: (options?: Record<string, unknown>) => number;
};

const REPO_ROOT = path.join(__dirname, '..');
const PROD_BUILD = path.join(REPO_ROOT, 'scripts', 'prod-build.cjs');
const ACCOUNT_HOME_PRELOAD = path.join(__dirname, 'fixtures', 'releaseAccountHomePreload.cjs');
const CANARY = 'SYNTHETIC_SETTINGS_CANARY_5f1e';
const ENDPOINT = 'wss://control.fixture.internal:7791/ws?token=fixture-secret-1d2c';
const OTHER_ENDPOINT = 'wss://other.fixture.internal:7791/ws';
const ASSISTANT = 'fixture-assistant-stream-9a7b';

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) fs.rmSync(dir, { force: true, recursive: true });
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

function sha256(text: string | Buffer): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

type SettingsShape = Record<string, unknown>;

function settingsObject(overrides: (settings: SettingsShape) => void = () => {}): SettingsShape {
  const settings: SettingsShape = {
    apple: {
      bundleId: 'com.example.pentacle',
      androidPackage: 'com.example.pentacle',
      expoOwner: 'example',
      easProjectId: 'example-project',
    },
    backend: { wsUrl: ENDPOINT },
    hosts: { fixture: { sigil: 'mage', privateMarker: CANARY } },
    features: { assistantStreamId: ASSISTANT },
  };
  overrides(settings);
  return settings;
}

function settingsText(overrides?: (settings: SettingsShape) => void): string {
  return `export default ${JSON.stringify(settingsObject(overrides), null, 2)};\n`;
}

const PRODUCTION_SETTINGS = settingsText();
const STALE_SETTINGS = settingsText((settings) => {
  delete settings.features;
});

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', ...args], {
    cwd,
    encoding: 'utf8',
  });
}

// A committed build tree whose private settings file is gitignored, as in the real repository.
function buildTree(settings: string, extraFiles: Record<string, string> = {}): string {
  const dir = tempDir('release-tree-');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'pentacle.config.local.ts\nnode_modules\n');
  fs.writeFileSync(path.join(dir, 'README.md'), 'fixture tree\n');
  for (const [name, text] of Object.entries(extraFiles)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  git(dir, ['init', '-q']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'fixture']);
  fs.writeFileSync(path.join(dir, 'pentacle.config.local.ts'), settings);
  return dir;
}

function releaseHome(
  retained: string = PRODUCTION_SETTINGS,
  manifest: Record<string, unknown> = {},
): string {
  const home = path.join(tempDir('release-home-'), 'mobile-release');
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(home, 'pentacle.config.production.ts'), retained, { mode: 0o600 });
  fs.writeFileSync(path.join(home, 'manifest.json'), JSON.stringify({
    schema_version: 1,
    config_sha256: sha256(PRODUCTION_SETTINGS),
    required_keys: ['features.assistantStreamId', 'backend.wsUrl', 'hosts'],
    retained_config: 'pentacle.config.production.ts',
    ...manifest,
  }), { mode: 0o600 });
  return home;
}

function noManifestHome(): string {
  return path.join(tempDir('release-home-absent-'), 'mobile-release');
}

function expectNoSettingsValues(text: string) {
  expect(text).not.toContain(CANARY);
  expect(text).not.toContain('fixture-secret-1d2c');
  expect(text).not.toContain(ASSISTANT);
}

function captureThrow(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected a refusal');
}

const INTENT = { PENTACLE_RELEASE_BUILD: '1' };
// The chat core level check reads the Web repository; coreLevelCheck.test.ts covers it.
const NO_CORE_LEVEL_CHECK = () => undefined;

// In-process cases read the fixture settings directly; the real loader runs in the CLI and Expo cases.
function fixtureReadConfig(projectRoot: string): unknown {
  const text = fs.readFileSync(path.join(projectRoot, 'pentacle.config.local.ts'), 'utf8');
  return JSON.parse(text.replace(/^export default /, '').replace(/;\s*$/, ''));
}

describe('release settings check', () => {
  test('the release intent key passes through the clean production environment', () => {
    expect(prodBuild.BASE_ENV_ALLOWLIST).toContain('PENTACLE_RELEASE_BUILD');
    expect(prodBuild.buildCleanProductionEnv({ PENTACLE_RELEASE_BUILD: '1' }).PENTACLE_RELEASE_BUILD).toBe('1');
    expect(prodBuild.RELEASE_MINIMUM_KEYS).toEqual(['features.assistantStreamId', 'backend.wsUrl', 'hosts']);
    const fixtureHome = path.join(path.sep, 'home', 'fixture');
    expect(prodBuild.releaseHomeDir(fixtureHome)).toBe(path.join(fixtureHome, '.local', 'share', 'pentacle', 'mobile-release'));
  });

  test('the manifest folder follows the account home, not HOME', () => {
    const seatHome = tempDir('release-other-home-');
    const result = spawnSync(process.execPath, ['-e', `console.log(require(${JSON.stringify(PROD_BUILD)}).releaseHomeDir())`], {
      env: { PATH: process.env.PATH || '', NODE_ENV: 'production', HOME: seatHome },
      encoding: 'utf8',
    });
    expect(result.stdout.trim()).toBe(path.join(os.userInfo().homedir, '.local', 'share', 'pentacle', 'mobile-release'));
    expect(result.stdout).not.toContain(seatHome);
  });

  test('without a manifest and without release intent every path is unchanged', () => {
    const tree = buildTree(STALE_SETTINGS);
    const warn = jest.fn();
    expect(prodBuild.readReleaseManifest(noManifestHome())).toBeNull();
    expect(prodBuild.enforceReleaseSettings('fixture build', {
      env: {}, cwd: tree, releaseHome: noManifestHome(), warn, readConfig: fixtureReadConfig,
    })).toEqual({ manifestPresent: false, stamp: null });
    expect(warn).not.toHaveBeenCalled();
  });

  test('release intent without a manifest is refused', () => {
    const home = noManifestHome();
    const message = captureThrow(() => prodBuild.enforceReleaseSettings('fixture build', {
      env: INTENT, cwd: buildTree(PRODUCTION_SETTINGS), releaseHome: home, readConfig: fixtureReadConfig,
    }));
    expect(message).toMatch(/Refusing fixture build: PENTACLE_RELEASE_BUILD=1 but there is no release manifest/);
    expect(message).toContain(path.join(home, 'manifest.json'));
  });

  test('the manifest settings pass and stamp the source commit and settings hash', () => {
    const tree = buildTree(PRODUCTION_SETTINGS);
    const home = releaseHome();
    const result = prodBuild.enforceReleaseSettings('fixture build', {
      env: INTENT, cwd: tree, releaseHome: home, readConfig: fixtureReadConfig,
    });
    expect(result.manifestPresent).toBe(true);
    expect(result.stamp).toEqual({
      source_sha: git(tree, ['rev-parse', 'HEAD']).trim(),
      config_sha256: sha256(PRODUCTION_SETTINGS),
      dirty: false,
    });
  });

  test('a tree with uncommitted source changes is stamped dirty', () => {
    const tree = buildTree(PRODUCTION_SETTINGS);
    fs.writeFileSync(path.join(tree, 'README.md'), 'edited after commit\n');
    const result = prodBuild.enforceReleaseSettings('fixture build', {
      env: INTENT, cwd: tree, releaseHome: releaseHome(), readConfig: fixtureReadConfig,
    });
    expect(result.stamp?.dirty).toBe(true);
  });

  test('prebuild output in the generated native folders does not mark the tree dirty', () => {
    const tree = buildTree(PRODUCTION_SETTINGS, {
      'ios/Pentacle.xcodeproj/project.pbxproj': 'committed project\n',
      'android/app/build.gradle': 'committed gradle\n',
    });
    fs.writeFileSync(path.join(tree, 'ios/Pentacle.xcodeproj/project.pbxproj'), 'regenerated by prebuild\n');
    fs.mkdirSync(path.join(tree, 'ios/Pods'), { recursive: true });
    fs.writeFileSync(path.join(tree, 'ios/Pods/Manifest.lock'), 'generated\n');
    fs.writeFileSync(path.join(tree, 'android/app/build.gradle'), 'regenerated by prebuild\n');
    const options = { env: INTENT, cwd: tree, releaseHome: releaseHome(), readConfig: fixtureReadConfig };
    expect(prodBuild.enforceReleaseSettings('fixture build', options).stamp?.dirty).toBe(false);
    fs.writeFileSync(path.join(tree, 'app.config.ts'), 'untracked source\n');
    expect(prodBuild.enforceReleaseSettings('fixture build', options).stamp?.dirty).toBe(true);
  });

  const failures: Array<[string, () => ReleaseOptions, RegExp]> = [
    ['a build tree settings file other than the manifest one', () => ({
      cwd: buildTree(STALE_SETTINGS), releaseHome: releaseHome(),
    }), /pentacle\.config\.local\.ts sha256 does not match/],
    ['a missing build tree settings file', () => {
      const tree = buildTree(PRODUCTION_SETTINGS);
      fs.rmSync(path.join(tree, 'pentacle.config.local.ts'));
      return { cwd: tree, releaseHome: releaseHome() };
    }, /pentacle\.config\.local\.ts is missing/],
    ['a retained file that differs from the manifest hash', () => ({
      cwd: buildTree(PRODUCTION_SETTINGS), releaseHome: releaseHome(STALE_SETTINGS),
    }), /retained settings file .*sha256 does not match/],
    ['settings without the assistant id', () => {
      const home = releaseHome(STALE_SETTINGS, { config_sha256: sha256(STALE_SETTINGS) });
      return { cwd: buildTree(STALE_SETTINGS), releaseHome: home };
    }, /required key features\.assistantStreamId is missing or empty/],
    ['a manifest required key that is empty', () => {
      const blank = settingsText((settings) => { settings.spawn = { preferredAccount: '' }; });
      const home = releaseHome(blank, {
        config_sha256: sha256(blank),
        required_keys: ['features.assistantStreamId', 'spawn.preferredAccount'],
      });
      return { cwd: buildTree(blank), releaseHome: home };
    }, /required key spawn\.preferredAccount is missing or empty/],
    ['an endpoint override that differs from the settings file', () => ({
      cwd: buildTree(PRODUCTION_SETTINGS),
      releaseHome: releaseHome(),
      env: { EXPO_PUBLIC_PENTACLE_WS_URL: OTHER_ENDPOINT },
    }), /EXPO_PUBLIC_PENTACLE_WS_URL differs from the settings file backend\.wsUrl/],
    ['settings that cannot be loaded, without quoting the loader detail', () => ({
      cwd: buildTree(PRODUCTION_SETTINGS),
      releaseHome: releaseHome(),
      readConfig: () => { throw new Error(`SyntaxError near ${CANARY}`); },
    }), /pentacle\.config\.local\.ts cannot be loaded/],
    ['a malformed manifest', () => {
      const home = releaseHome();
      fs.writeFileSync(path.join(home, 'manifest.json'), '{"config_sha256": 12}');
      return { cwd: buildTree(PRODUCTION_SETTINGS), releaseHome: home };
    }, /manifest is invalid/],
  ];

  test.each(failures)('release intent refuses %s and names the manifest without values', (_label, setup, reason) => {
    const options = setup();
    const message = captureThrow(() => prodBuild.enforceReleaseSettings('fixture build', {
      readConfig: fixtureReadConfig,
      ...options,
      env: { ...INTENT, ...(options.env || {}) },
    }));
    expect(message).toMatch(/^\[release-settings-guard\] Refusing fixture build/);
    expect(message).toContain(path.join(options.releaseHome as string, 'manifest.json'));
    expect(message).toMatch(reason);
    expectNoSettingsValues(message);
  });

  test.each(failures)('without release intent %s builds without a stamp and says it is not installable', (_label, setup, reason) => {
    const options = setup();
    const lines: string[] = [];
    const result = prodBuild.enforceReleaseSettings('fixture build', {
      readConfig: fixtureReadConfig, ...options, warn: (line) => lines.push(line),
    });
    expect(result).toEqual({ manifestPresent: true, stamp: null });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(reason);
    expect(lines[0]).toMatch(/no release stamp and is not installable on the operator phone/);
    expectNoSettingsValues(lines[0]);
  });
});

describe('release subcommands on a manifest host', () => {
  const exportingRunner = (exportDir: string, calls: string[][]) => (argv: string[]) => {
    calls.push(argv);
    if (argv[1] === 'export') {
      fs.mkdirSync(exportDir, { recursive: true });
      fs.writeFileSync(path.join(exportDir, 'main.jsbundle'), `bundle endpoint ${ENDPOINT}`);
    }
    return 0;
  };

  test('run-ios-release requires release intent on a manifest host', () => {
    const calls: string[][] = [];
    const message = captureThrow(() => prodBuild.runIosRelease({
      env: {}, cwd: buildTree(PRODUCTION_SETTINGS), releaseHome: releaseHome(),
      exportDir: tempDir('release-export-'), runCommand: exportingRunner(tempDir('release-export-'), calls),
    }));
    expect(message).toMatch(/PENTACLE_RELEASE_BUILD=1/);
    expect(calls).toEqual([]);
  });

  test('run-ios-release with release intent refuses the stale settings before export', () => {
    const calls: string[][] = [];
    const message = captureThrow(() => prodBuild.runIosRelease({
      env: INTENT, cwd: buildTree(STALE_SETTINGS), releaseHome: releaseHome(),
      runCommand: exportingRunner(tempDir('release-export-'), calls),
    }));
    expect(message).toMatch(/Refusing ios:release/);
    expectNoSettingsValues(message);
    expect(calls).toEqual([]);
  });

  test('run-ios-release with release intent and the manifest settings proceeds to export and native build', () => {
    const exportDir = tempDir('release-export-');
    const calls: string[][] = [];
    const tree = buildTree(PRODUCTION_SETTINGS);
    expect(prodBuild.runIosRelease({
      env: INTENT, cwd: tree, releaseHome: releaseHome(), exportDir,
      checkCoreLevel: NO_CORE_LEVEL_CHECK,
      readConfig: () => settingsObject(),
      runCommand: exportingRunner(exportDir, calls),
    })).toBe(0);
    expect(calls.map((argv) => argv.slice(0, 2))).toEqual([['expo', 'export'], ['expo', 'run:ios']]);
  });

  test('run-ios-device refuses on a manifest host and points to the install helper', () => {
    const calls: string[][] = [];
    const message = captureThrow(() => prodBuild.runIosDevice({
      env: INTENT, cwd: buildTree(PRODUCTION_SETTINGS), releaseHome: releaseHome(),
      runCommand: exportingRunner(tempDir('release-export-'), calls),
    }));
    expect(message).toMatch(/device-install-handoff\.cjs/);
    expect(calls).toEqual([]);
  });

  test('run-ios-device without a manifest keeps its established route', () => {
    const exportDir = tempDir('release-export-');
    const calls: string[][] = [];
    expect(prodBuild.runIosDevice({
      env: {}, cwd: buildTree(STALE_SETTINGS), releaseHome: noManifestHome(), exportDir,
      checkCoreLevel: NO_CORE_LEVEL_CHECK,
      readConfig: () => settingsObject(),
      runCommand: exportingRunner(exportDir, calls),
    })).toBe(0);
    expect(calls.map((argv) => argv.slice(0, 2))).toEqual([['expo', 'export'], ['expo', 'run:ios']]);
  });
});

describe('release settings CLI routes', () => {
  // The account home selects the manifest folder; HOME points elsewhere to prove it is ignored.
  const cli = (tree: string, home: string, args: string[], env: Record<string, string> = {}) => {
    const accountHome = path.dirname(path.dirname(path.dirname(path.dirname(home))));
    return spawnSync(process.execPath, ['-r', ACCOUNT_HOME_PRELOAD, PROD_BUILD, ...args], {
      cwd: tree,
      env: {
        PATH: process.env.PATH || '',
        // The release gate forbids writing to /tmp, and install-release-config needs a temporary folder.
        TMPDIR: os.tmpdir(),
        NODE_ENV: 'production',
        HOME: tempDir('release-cli-seat-home-'),
        PENTACLE_TEST_ACCOUNT_HOME: accountHome,
        ...env,
      },
      encoding: 'utf8',
      timeout: 20000,
    });
  };

  // The CLI resolves <account home>/.local/share/pentacle/mobile-release.
  function hostHome(retained: string = PRODUCTION_SETTINGS): string {
    const root = tempDir('release-cli-home-');
    const home = path.join(root, '.local', 'share', 'pentacle', 'mobile-release');
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(home, 'pentacle.config.production.ts'), retained, { mode: 0o600 });
    fs.writeFileSync(path.join(home, 'manifest.json'), JSON.stringify({
      schema_version: 1,
      config_sha256: sha256(PRODUCTION_SETTINGS),
      required_keys: ['features.assistantStreamId', 'backend.wsUrl', 'hosts'],
      retained_config: 'pentacle.config.production.ts',
    }));
    return home;
  }

  function artifact(): string {
    const dir = tempDir('release-artifact-');
    fs.writeFileSync(path.join(dir, 'main.jsbundle'), `bundle endpoint ${ENDPOINT}`);
    return dir;
  }

  // A made-up Web repository level with the tree stands in for the public one.
  function levelledTree(settings: string): string {
    const core = { 'pentacle-chat-core/src/index.ts': 'core\n' };
    const web = buildTree(settings, core);
    git(web, ['branch', '-M', 'main']);
    return buildTree(settings, {
      ...core,
      'config/pentacle-chat-core-level.json': JSON.stringify({
        web_repository: web, web_commit: git(web, ['rev-parse', 'HEAD']).trim(), shared: ['index.ts'], watched: [], own: [],
      }),
    });
  }

  const routes: Array<[string, () => string[]]> = [
    ['verify-endpoint', () => ['verify-endpoint', artifact()]],
    ['guard-host-sigils', () => ['guard-host-sigils']],
    ['run-ios-export', () => ['run-ios-export', process.execPath, '-e', '0']],
    ['run-ios-release', () => ['run-ios-release']],
    ['run-ios-device', () => ['run-ios-device']],
  ];

  test.each(routes)('%s with release intent refuses stale settings without printing values', (_name, args) => {
    const result = cli(buildTree(STALE_SETTINGS), hostHome(), args(), INTENT);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/\[release-settings-guard\] Refusing/);
    expect(result.stderr).toMatch(/pentacle\.config\.local\.ts sha256 does not match/);
    expectNoSettingsValues(`${result.stdout}${result.stderr}`);
  });

  test('run-ios-export without release intent passes with stand-in settings on a manifest host', () => {
    const result = cli(buildTree(STALE_SETTINGS), hostHome(), ['run-ios-export', process.execPath, '-e', '0']);
    expect(result.status).toBe(0);
    expect(result.stderr).toMatch(/not installable on the operator phone/);
    expectNoSettingsValues(`${result.stdout}${result.stderr}`);
  });

  test('verify-endpoint with release intent passes the manifest settings', () => {
    const result = cli(buildTree(PRODUCTION_SETTINGS), hostHome(), ['verify-endpoint', artifact()], INTENT);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  test('install-release-config copies the retained file into the build tree and prints its hash, but none of its values', () => {
    const tree = levelledTree(STALE_SETTINGS);
    const result = cli(tree, hostHome(), ['install-release-config']);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(sha256(PRODUCTION_SETTINGS));
    expectNoSettingsValues(`${result.stdout}${result.stderr}`);
    expect(fs.readFileSync(path.join(tree, 'pentacle.config.local.ts'), 'utf8')).toBe(PRODUCTION_SETTINGS);
    expect(fs.statSync(path.join(tree, 'pentacle.config.local.ts')).mode & 0o777).toBe(0o600);
  });

  test('install-release-config refuses a retained file that differs from the manifest', () => {
    const tree = buildTree(STALE_SETTINGS);
    const result = cli(tree, hostHome(STALE_SETTINGS), ['install-release-config']);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/retained settings file .*sha256 does not match/);
    expect(fs.readFileSync(path.join(tree, 'pentacle.config.local.ts'), 'utf8')).toBe(STALE_SETTINGS);
  });

  test('a seat HOME holding a manifest does not stand in for the account home', () => {
    const seatManifest = hostHome();
    const seatHome = path.dirname(path.dirname(path.dirname(path.dirname(seatManifest))));
    const none = path.join(tempDir('release-cli-none-'), '.local', 'share', 'pentacle', 'mobile-release');
    const result = cli(buildTree(PRODUCTION_SETTINGS), none, ['verify-endpoint', artifact()], { ...INTENT, HOME: seatHome });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/no release manifest/);
  });

  test('install-release-config refuses without a manifest', () => {
    const tree = buildTree(STALE_SETTINGS);
    const result = cli(tree, path.join(tempDir('release-cli-none-'), '.local', 'share', 'pentacle', 'mobile-release'), ['install-release-config']);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/no release manifest/);
  });
});

describe('Expo configuration release stamp', () => {
  const configFixture = settingsObject() as unknown as PentacleConfig;

  test('Expo extra carries the release stamp only when one is given', () => {
    const stamp = { source_sha: 'a'.repeat(40), config_sha256: 'b'.repeat(64), dirty: false };
    expect(buildExpoExtra(configFixture, ENDPOINT, stamp).release).toEqual(stamp);
    expect(buildExpoExtra(configFixture, ENDPOINT, null)).not.toHaveProperty('release');
    expect(buildExpoExtra(configFixture, ENDPOINT)).not.toHaveProperty('release');
  });

  // The real app.config.ts and prod-build.cjs evaluated in a committed fixture tree, as Expo does.
  function configTree(settings: string): string {
    const tree = buildTree(settings, {
      'app.config.ts': fs.readFileSync(path.join(REPO_ROOT, 'app.config.ts'), 'utf8'),
      'scripts/prod-build.cjs': fs.readFileSync(PROD_BUILD, 'utf8'),
    });
    fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(tree, 'node_modules'));
    return tree;
  }

  const evaluate = (tree: string, home: string, env: Record<string, string> = {}) => {
    const accountHome = path.dirname(path.dirname(path.dirname(path.dirname(home))));
    return spawnSync(process.execPath, [
      '-r', ACCOUNT_HOME_PRELOAD, '-r', require.resolve('sucrase/register/ts'), '-e',
      'const extra = require("./app.config.ts").default({ projectRoot: process.cwd() }).extra; console.log(JSON.stringify({ release: extra.release ?? null }))',
    ], {
      cwd: tree,
      env: {
        PATH: process.env.PATH || '',
        NODE_ENV: 'production',
        HOME: tempDir('release-config-seat-home-'),
        PENTACLE_TEST_ACCOUNT_HOME: accountHome,
        PENTACLE_PROD_BUILD: '1',
        PENTACLE_BUILD_NUMBER: '42',
        ...env,
      },
      encoding: 'utf8',
      timeout: 20000,
    });
  };

  function cliHome(retained: string = PRODUCTION_SETTINGS): string {
    const root = tempDir('release-config-home-');
    const home = path.join(root, '.local', 'share', 'pentacle', 'mobile-release');
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'pentacle.config.production.ts'), retained);
    fs.writeFileSync(path.join(home, 'manifest.json'), JSON.stringify({
      schema_version: 1,
      config_sha256: sha256(PRODUCTION_SETTINGS),
      required_keys: ['features.assistantStreamId', 'backend.wsUrl', 'hosts'],
      retained_config: 'pentacle.config.production.ts',
    }));
    return home;
  }

  test('a production configuration with the manifest settings carries the stamp', () => {
    const tree = configTree(PRODUCTION_SETTINGS);
    const result = evaluate(tree, cliHome(), INTENT);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout.trim()).release).toEqual({
      source_sha: git(tree, ['rev-parse', 'HEAD']).trim(),
      config_sha256: sha256(PRODUCTION_SETTINGS),
      dirty: false,
    });
  });

  test('a production configuration read with release intent refuses stale settings', () => {
    const result = evaluate(configTree(STALE_SETTINGS), cliHome(), INTENT);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/\[release-settings-guard\] Refusing Expo config production profile/);
    expectNoSettingsValues(`${result.stdout}${result.stderr}`);
  });

  test('a production configuration read with release intent refuses a differing endpoint override', () => {
    const result = evaluate(configTree(PRODUCTION_SETTINGS), cliHome(), {
      ...INTENT,
      EXPO_PUBLIC_PENTACLE_WS_URL: OTHER_ENDPOINT,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/EXPO_PUBLIC_PENTACLE_WS_URL differs/);
  });

  test('without release intent stale settings build with no stamp and the not-installable line', () => {
    const result = evaluate(configTree(STALE_SETTINGS), cliHome());
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout.trim()).release).toBeNull();
    expect(result.stderr).toMatch(/not installable on the operator phone/);
  });

  test('without a manifest a production configuration is unchanged', () => {
    const none = path.join(tempDir('release-config-none-'), '.local', 'share', 'pentacle', 'mobile-release');
    const result = evaluate(configTree(STALE_SETTINGS), none);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout.trim()).release).toBeNull();
  });

  test('a production configuration read with release intent and no manifest is refused', () => {
    const none = path.join(tempDir('release-config-none-'), '.local', 'share', 'pentacle', 'mobile-release');
    const result = evaluate(configTree(PRODUCTION_SETTINGS), none, INTENT);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/no release manifest/);
  });
});
