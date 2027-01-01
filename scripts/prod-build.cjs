#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PROD_EXPO_PUBLIC_ALLOWLIST = Object.freeze(['EXPO_PUBLIC_PENTACLE_WS_URL', 'EXPO_PUBLIC_PROJECT_ROOT']);
const PRODUCTION_ENDPOINT_ENV = 'EXPO_PUBLIC_PENTACLE_WS_URL';
const PRODUCTION_BUILD_EVIDENCE_FILENAME = 'pentacle-production-build-evidence.json';
const RELEASE_INTENT_ENV = 'PENTACLE_RELEASE_BUILD';
const RELEASE_MANIFEST_FILENAME = 'manifest.json';
const RELEASE_MINIMUM_KEYS = Object.freeze(['features.assistantStreamId', 'backend.wsUrl', 'hosts']);
const LOCAL_CONFIG_FILENAME = 'pentacle.config.local.ts';

const HOST_SIGIL_KINDS = Object.freeze(['djinni', 'sun', 'mage', 'flower', 'ibis']);

const BASE_ENV_ALLOWLIST = Object.freeze([
  'ANDROID_HOME',
  'ANDROID_SDK_ROOT',
  'APPLE_ID',
  'ASC_APP_ID',
  'CI',
  'DEVELOPER_DIR',
  'EAS_BUILD',
  'EAS_BUILD_PLATFORM',
  'EAS_BUILD_PROFILE',
  'EAS_BUILD_RUNNER',
  'EAS_LOCAL_BUILD_SKIP_CLEANUP',
  'EAS_LOCAL_BUILD_WORKINGDIR',
  'EAS_NO_VCS',
  'EAS_PROJECT_ROOT',
  'EAS_UPDATE_CHANNEL',
  'EXPO_NO_CACHE',
  'EXPO_TOKEN',
  'FASTLANE_APPLE_APPLICATION_SPECIFIC_PASSWORD',
  'FASTLANE_SESSION',
  'HOME',
  'LANG',
  'LC_ALL',
  'LOGNAME',
  'NODE_ENV',
  'NODE_OPTIONS',
  'PATH',
  'PENTACLE_BUILD_NUMBER',
  'PENTACLE_DEVICE_UDID',
  'PENTACLE_IOS_RELEASE_EXPORT_DIR',
  'PENTACLE_PROD_BUILD',
  'PENTACLE_RELEASE_BUILD',
  'PENTACLE_VERSION_BUMP',
  'PWD',
  'RCT_NO_LAUNCH_PACKAGER',
  'SDKROOT',
  'SHELL',
  'SSH_AUTH_SOCK',
  'TEMP',
  'TERM',
  'TMP',
  'TMPDIR',
  'USER',
  'XCODE_XCCONFIG_FILE',
]);

const BASE_ENV_PREFIX_ALLOWLIST = Object.freeze([
  'EAS_',
  'EXPO_APPLE_',
  'EXPO_ASC_',
  'EXPO_NO_',
  'FASTLANE_',
  'npm_config_',
  'npm_lifecycle_',
  'npm_node_execpath',
  'npm_package_',
]);

const PROD_TEST_FINGERPRINTS = Object.freeze([
  'EXPO_PUBLIC_DISABLE_BIOMETRIC_LOCK',
  'EXPO_PUBLIC_HARNESS',
  'EXPO_PUBLIC_HARNESS_SESSION_EXCLUDE_REGEX',
  'EXPO_PUBLIC_HARNESS_TOKEN',
  'EXPO_PUBLIC_SCREENSHOT_HARNESS',
  'EXPO_PUBLIC_SCREENSHOT_HARNESS_DEFAULT',
  'harness-fixture-token',
  // The simulator-enrollment credential-injection param. Its handling is
  // behind the EXPO_PUBLIC_HARNESS gate, so a prod bundle carrying this string
  // would prove the harness credential path leaked into production.
  'install_device_token',
]);

function isAllowedPublicEnvKey(key) {
  return PROD_EXPO_PUBLIC_ALLOWLIST.includes(key);
}

function findDisallowedExpoPublicEnv(env = process.env) {
  return Object.keys(env)
    .filter((key) => key.startsWith('EXPO_PUBLIC_') && !isAllowedPublicEnvKey(key))
    .sort();
}

function guardProductionExpoPublicEnv(env = process.env, label = 'production build') {
  const disallowed = findDisallowedExpoPublicEnv(env);
  if (disallowed.length) {
    throw new Error(
      `[prod-env-guard] Refusing ${label}: non-allowlisted Expo public env present: ${disallowed.join(', ')}`,
    );
  }
}

function guardProductionHostSigils(config, options = {}) {
  const label = options.label || 'production build';
  if (!config || typeof config !== 'object' || !('hosts' in config)) return { offending: [], skipped: true };
  const rawHosts = config.hosts && typeof config.hosts === 'object' && !Array.isArray(config.hosts) ? config.hosts : {};
  const ids = Object.keys(rawHosts);
  if (!ids.length) {
    const error = new Error(`[prod-sigil-guard] Refusing ${label}: no configured host defines an explicit sigil.`);
    error.offending = [];
    throw error;
  }
  const offending = ids.filter((id) => {
    const sigil = rawHosts[id] ? rawHosts[id].sigil : undefined;
    return typeof sigil !== 'string' || !HOST_SIGIL_KINDS.includes(sigil);
  }).sort();
  if (offending.length) {
    const error = new Error(`[prod-sigil-guard] Refusing ${label}: configured host(s) missing a valid explicit sigil (${HOST_SIGIL_KINDS.join('|')}): ${offending.join(', ')}.`);
    error.offending = offending;
    throw error;
  }
  return { offending: [] };
}

function endpointSourceLabel(source) {
  return source && source.name ? source.name : 'control-plane configuration';
}

function productionEndpointError(source, reason) {
  return new Error(
    `[prod-endpoint-guard] Invalid production endpoint from ${endpointSourceLabel(source)}: ${reason}`,
  );
}

function ipv4Bytes(hostname) {
  if (net.isIP(hostname) !== 4) return null;
  const parts = hostname.split('.').map(Number);
  return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
    ? parts
    : null;
}

function ipv6Bytes(hostname) {
  if (net.isIP(hostname) !== 6) return null;
  let value = hostname.toLowerCase();
  const lastColon = value.lastIndexOf(':');
  const embeddedIpv4 = value.slice(lastColon + 1);
  if (embeddedIpv4.includes('.') && net.isIP(embeddedIpv4) === 4) {
    const bytes = ipv4Bytes(embeddedIpv4);
    value = `${value.slice(0, lastColon + 1)}${((bytes[0] << 8) | bytes[1]).toString(16)}:${((bytes[2] << 8) | bytes[3]).toString(16)}`;
  }

  const halves = value.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const validPart = (part) => /^[0-9a-f]{1,4}$/.test(part);
  if (!left.every(validPart) || !right.every(validPart)) return null;
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  return [...left, ...Array.from({ length: missing }, () => '0'), ...right]
    .map((part) => Number.parseInt(part, 16))
    .flatMap((part) => [(part >> 8) & 0xff, part & 0xff]);
}

function isTestNetIpv4(bytes) {
  return (bytes[0] === 192 && bytes[1] === 0 && bytes[2] === 2)
    || (bytes[0] === 198 && bytes[1] === 51 && bytes[2] === 100)
    || (bytes[0] === 203 && bytes[1] === 0 && bytes[2] === 113);
}

function isLoopbackOrUnspecifiedHost(hostname, ipv4, ipv6) {
  const normalized = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (normalized === 'localhost' || normalized.endsWith('.localhost')) return 'loopback hostname';
  if (ipv4) {
    if (ipv4[0] === 127) return 'loopback address';
    if (ipv4.every((part) => part === 0)) return 'unspecified address';
    if (isTestNetIpv4(ipv4)) return 'TEST-NET address';
  }
  if (ipv6) {
    if (ipv6.slice(0, 15).every((part) => part === 0) && ipv6[15] === 1) return 'loopback address';
    if (ipv6.every((part) => part === 0)) return 'unspecified address';
    const mappedIpv4 = ipv6.slice(0, 10).every((part) => part === 0)
      && ipv6[10] === 255
      && ipv6[11] === 255
      ? ipv6.slice(12)
      : null;
    if (mappedIpv4 && mappedIpv4[0] === 127) return 'loopback address';
    if (mappedIpv4 && isTestNetIpv4(mappedIpv4)) return 'TEST-NET address';
    if (ipv6[0] === 0x20 && ipv6[1] === 0x01 && ipv6[2] === 0x0d && ipv6[3] === 0xb8) {
      return 'TEST-NET documentation address';
    }
  }
  return null;
}

function isReservedExampleHostname(hostname) {
  const normalized = hostname.replace(/\.$/, '').toLowerCase();
  const labels = normalized.split('.');
  return labels.some((label) => label === 'example' || label === 'invalid' || label === 'test')
    || normalized === 'localhost'
    || normalized.endsWith('.localhost');
}

function validateProductionEndpoint(value, source = { kind: 'unknown', name: 'control-plane configuration' }) {
  const raw = value === undefined || value === null ? '' : String(value).trim();
  if (!raw) throw productionEndpointError(source, 'value is missing');

  let parsed;
  try {
    parsed = new URL(raw);
  } catch (error) {
    throw productionEndpointError(source, 'value is not a valid URL');
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    throw productionEndpointError(source, 'scheme must be ws or wss');
  }
  if (!parsed.hostname) throw productionEndpointError(source, 'hostname is missing');
  if (parsed.username || parsed.password) {
    throw productionEndpointError(source, 'credentials are not allowed');
  }
  if (parsed.hash) throw productionEndpointError(source, 'fragments are not allowed');
  if (parsed.port === '0') throw productionEndpointError(source, 'port 0 is not a production endpoint');

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const ipv4 = ipv4Bytes(hostname);
  const ipv6 = ipv6Bytes(hostname);
  const addressReason = isLoopbackOrUnspecifiedHost(hostname, ipv4, ipv6);
  if (addressReason) throw productionEndpointError(source, addressReason);
  if (!ipv4 && !ipv6 && isReservedExampleHostname(hostname)) {
    throw productionEndpointError(source, 'example/reserved hostname is not production-valid');
  }

  return {
    endpoint: raw,
    sanitizedEndpoint: `${parsed.protocol}//${parsed.host}`,
    endpointSha256: crypto.createHash('sha256').update(raw).digest('hex'),
    source: { kind: source.kind, name: source.name },
  };
}

function readLocalPentacleConfig(projectRoot = process.cwd()) {
  const configPath = path.resolve(projectRoot, 'pentacle.config.local.ts');
  try {
    require('sucrase/register/ts');
    const moduleValue = require(configPath);
    return moduleValue && moduleValue.default ? moduleValue.default : moduleValue;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`[prod-endpoint-guard] Unable to load pentacle.config.local.ts: ${detail}`);
  }
}

function resolveProductionEndpoint(options = {}) {
  const env = options.env || process.env;
  const projectRoot = options.cwd || process.cwd();
  const envValue = env[PRODUCTION_ENDPOINT_ENV];
  if (envValue !== undefined && envValue !== '') {
    return validateProductionEndpoint(envValue, {
      kind: 'environment',
      name: PRODUCTION_ENDPOINT_ENV,
    });
  }

  const readConfig = options.readConfig || readLocalPentacleConfig;
  const config = readConfig(projectRoot);
  return validateProductionEndpoint(config && config.backend && config.backend.wsUrl, {
    kind: 'local-config',
    name: 'pentacle.config.local.ts:backend.wsUrl',
  });
}

function shouldRunProductionGuard(env = process.env) {
  return env.PENTACLE_PROD_BUILD === '1' || env.EAS_BUILD_PROFILE === 'production';
}

// --- release settings check --------------------------------------------------
// A release host keeps <home>/.local/share/pentacle/mobile-release/manifest.json,
// naming the sha256 of the retained production settings file. Without that
// manifest nothing here changes a build. Messages carry key names, paths and
// hashes only, never settings values.

// The account's home from the password database, not HOME: a seat may run with
// another HOME, and xcodebuild resets HOME to the account home for its phases.
function releaseHomeDir(home = os.userInfo().homedir) {
  return path.join(home, '.local', 'share', 'pentacle', 'mobile-release');
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function readFileOrNull(filePath) {
  try {
    return fs.readFileSync(filePath);
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
}

function readReleaseManifest(releaseHome = releaseHomeDir()) {
  const manifestPath = path.join(releaseHome, RELEASE_MANIFEST_FILENAME);
  const raw = readFileOrNull(manifestPath);
  if (raw === null) return null;
  const invalid = (reason) => {
    const error = new Error(`[release-settings-guard] ${manifestPath}: manifest is invalid: ${reason}`);
    error.reason = reason;
    return error;
  };
  let manifest;
  try {
    manifest = JSON.parse(raw.toString('utf8'));
  } catch (error) {
    throw invalid('not JSON');
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw invalid('not a JSON object');
  if (typeof manifest.config_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.config_sha256)) {
    throw invalid('config_sha256 must be a lowercase sha256');
  }
  const retained = manifest.retained_config;
  if (typeof retained !== 'string' || !retained || retained !== path.basename(retained) || retained.startsWith('.')) {
    throw invalid('retained_config must name a file in the manifest folder');
  }
  const listed = manifest.required_keys;
  if (!Array.isArray(listed) || !listed.every((key) => typeof key === 'string' && key.trim())) {
    throw invalid('required_keys must be a list of key paths');
  }
  return {
    path: manifestPath,
    home: releaseHome,
    sha256: sha256Hex(raw),
    config_sha256: manifest.config_sha256,
    required_keys: [...new Set([...RELEASE_MINIMUM_KEYS, ...listed.map((key) => key.trim())])],
    retained_config: retained,
    retainedPath: path.join(releaseHome, retained),
  };
}

function valueAtKeyPath(config, keyPath) {
  return keyPath.split('.').reduce(
    (value, key) => (value && typeof value === 'object' && key in value ? value[key] : undefined),
    config,
  );
}

function isPresentValue(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

// null without a manifest; otherwise the manifest path and every mismatch.
function checkReleaseSettings(options = {}) {
  const env = options.env || process.env;
  const projectRoot = options.cwd || process.cwd();
  const releaseHome = options.releaseHome || releaseHomeDir();
  const manifestPath = path.join(releaseHome, RELEASE_MANIFEST_FILENAME);
  let manifest;
  try {
    manifest = readReleaseManifest(releaseHome);
  } catch (error) {
    return { manifestPath, manifest: null, failures: [`manifest is invalid: ${error.reason || 'unreadable'}`] };
  }
  if (!manifest) return null;

  const failures = [];
  const retained = readFileOrNull(manifest.retainedPath);
  if (retained === null) {
    failures.push(`retained settings file ${manifest.retainedPath} is missing`);
  } else if (sha256Hex(retained) !== manifest.config_sha256) {
    failures.push(`retained settings file ${manifest.retainedPath} sha256 does not match the manifest config_sha256`);
  }

  const tree = readFileOrNull(path.join(projectRoot, LOCAL_CONFIG_FILENAME));
  if (tree === null) {
    failures.push(`build tree ${LOCAL_CONFIG_FILENAME} is missing`);
    return { manifestPath, manifest, failures };
  }
  if (sha256Hex(tree) !== manifest.config_sha256) {
    failures.push(`build tree ${LOCAL_CONFIG_FILENAME} sha256 does not match the manifest config_sha256`);
  }
  let config = null;
  try {
    config = (options.readConfig || readLocalPentacleConfig)(projectRoot);
  } catch (error) {
    // The loader's detail can quote the file; report only that it failed.
    failures.push(`build tree ${LOCAL_CONFIG_FILENAME} cannot be loaded`);
  }
  if (config) {
    for (const key of manifest.required_keys) {
      if (!isPresentValue(valueAtKeyPath(config, key))) failures.push(`required key ${key} is missing or empty`);
    }
    const override = env[PRODUCTION_ENDPOINT_ENV];
    if (override !== undefined && override !== '' && override !== valueAtKeyPath(config, 'backend.wsUrl')) {
      failures.push(`${PRODUCTION_ENDPOINT_ENV} differs from the settings file backend.wsUrl`);
    }
  }
  return { manifestPath, manifest, failures };
}

function releaseSourceState(projectRoot) {
  const git = (args) => spawnSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8' });
  const head = git(['rev-parse', '--verify', 'HEAD']);
  const sourceSha = head.status === 0 ? String(head.stdout).trim() : '';
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sourceSha)) return { source_sha: null, dirty: true };
  // ios/ and android/ are prebuild output (generated native folders in .gitignore);
  // `expo prebuild --clean` rewrites the two force-tracked ios files on every release.
  const status = git(['status', '--porcelain', '--', '.', ':(exclude)ios', ':(exclude)android']);
  return { source_sha: sourceSha, dirty: status.status !== 0 || String(status.stdout).trim() !== '' };
}

/**
 * The one release settings check. Without a manifest it returns no stamp and
 * changes nothing. With one, a passed check returns the release stamp; a failed
 * check refuses under release intent and otherwise prints one line saying the
 * build is not installable, so stand-in settings (the full gate) still build.
 */
function enforceReleaseSettings(label, options = {}) {
  const env = options.env || process.env;
  const projectRoot = options.cwd || process.cwd();
  const check = checkReleaseSettings({ ...options, env, cwd: projectRoot });
  if (!check) {
    if (env[RELEASE_INTENT_ENV] === '1') {
      const manifestPath = path.join(options.releaseHome || releaseHomeDir(), RELEASE_MANIFEST_FILENAME);
      throw new Error(
        `[release-settings-guard] Refusing ${label}: ${RELEASE_INTENT_ENV}=1 but there is no release manifest at ${manifestPath}; `
        + 'release builds run only on the release host.',
      );
    }
    return { manifestPresent: false, stamp: null };
  }
  if (!check.failures.length) {
    const source = releaseSourceState(projectRoot);
    return {
      manifestPresent: true,
      stamp: { source_sha: source.source_sha, config_sha256: check.manifest.config_sha256, dirty: source.dirty },
    };
  }
  const detail = `settings check against ${check.manifestPath} failed: ${check.failures.join('; ')}`;
  if (env[RELEASE_INTENT_ENV] === '1') {
    throw new Error(
      `[release-settings-guard] Refusing ${label}: ${detail}. Build with the retained settings `
      + '(node scripts/prod-build.cjs install-release-config); a changed settings file is adopted only by '
      + 'recording its sha256 in the manifest.',
    );
  }
  const warn = options.warn || ((line) => process.stderr.write(`${line}\n`));
  warn(`[release-settings-guard] ${label}: ${detail}; this build carries no release stamp and is not installable on the operator phone.`);
  return { manifestPresent: true, stamp: null };
}

// On by default at every release entry point; see scripts/check-core-level.cjs.
function enforceCoreLevel(root, options) {
  const check = options.checkCoreLevel || require('./check-core-level.cjs').releaseCoreLevel;
  return check({ root, reason: options.coreLevelReason });
}

function installReleaseConfig(options = {}) {
  const projectRoot = options.cwd || process.cwd();
  const releaseHome = options.releaseHome || releaseHomeDir();
  const manifest = readReleaseManifest(releaseHome);
  const refuse = (reason) => new Error(`[release-settings-guard] Refusing install-release-config: ${reason}`);
  if (!manifest) throw refuse(`no release manifest at ${path.join(releaseHome, RELEASE_MANIFEST_FILENAME)}`);
  const data = readFileOrNull(manifest.retainedPath);
  if (data === null) throw refuse(`retained settings file ${manifest.retainedPath} is missing`);
  if (sha256Hex(data) !== manifest.config_sha256) {
    throw refuse(`retained settings file ${manifest.retainedPath} sha256 does not match the manifest config_sha256`);
  }
  enforceCoreLevel(projectRoot, options);
  const target = path.join(projectRoot, LOCAL_CONFIG_FILENAME);
  const temp = `${target}.release-${process.pid}`;
  fs.writeFileSync(temp, data, { mode: 0o600 });
  fs.chmodSync(temp, 0o600);
  fs.renameSync(temp, target);
  (options.log || console.log)(
    `[release-settings-guard] Installed the retained settings (sha256 ${manifest.config_sha256}) as ${target}`,
  );
  return manifest.config_sha256;
}

function isAllowedBaseEnvKey(key) {
  return BASE_ENV_ALLOWLIST.includes(key) || BASE_ENV_PREFIX_ALLOWLIST.some((prefix) => key.startsWith(prefix));
}

function buildCleanProductionEnv(env = process.env, overrides = {}) {
  guardProductionExpoPublicEnv(env);
  const clean = {};
  for (const key of Object.keys(env).sort()) {
    if (isAllowedBaseEnvKey(key) || isAllowedPublicEnvKey(key)) {
      clean[key] = env[key];
    }
  }
  return {
    ...clean,
    EXPO_NO_CACHE: '1',
    LANG: clean.LANG || 'en_US.UTF-8',
    LC_ALL: clean.LC_ALL || 'en_US.UTF-8',
    PENTACLE_PROD_BUILD: '1',
    ...overrides,
  };
}

function findBundleArtifacts(targetPath) {
  if (!targetPath || !fs.existsSync(targetPath)) return [];
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) return [targetPath];
  const results = [];
  const stack = [targetPath];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (/\.(bundle|hbc|jsbundle|js|map)$/i.test(entry.name)) {
        results.push(fullPath);
      }
    }
  }
  return results.sort();
}

function verifyProdBundleFingerprints(targetPaths, fingerprints = PROD_TEST_FINGERPRINTS) {
  const files = targetPaths.flatMap(findBundleArtifacts);
  if (!files.length) {
    throw new Error(`[prod-env-guard] No JS/Hermes bundle artifacts found under: ${targetPaths.join(', ')}`);
  }
  const hits = [];
  for (const file of files) {
    const data = fs.readFileSync(file);
    for (const fingerprint of fingerprints) {
      if (data.includes(Buffer.from(fingerprint))) {
        hits.push(`${file}: ${fingerprint}`);
      }
    }
  }
  if (hits.length) {
    throw new Error(`[prod-env-guard] Production bundle contains test-flag fingerprints:\n${hits.join('\n')}`);
  }
  return files;
}

function verifyProdBundleEndpoint(targetPaths, endpoint) {
  const files = targetPaths.flatMap(findBundleArtifacts);
  if (!files.length) {
    throw new Error(`[prod-endpoint-guard] No JS/Hermes bundle artifacts found under: ${targetPaths.join(', ')}`);
  }
  const needle = Buffer.from(String(endpoint));
  const matches = files.filter((file) => fs.readFileSync(file).includes(needle));
  if (!matches.length) {
    let sanitized = '<unavailable>';
    try {
      sanitized = validateProductionEndpoint(endpoint).sanitizedEndpoint;
    } catch (error) {
      // The source preflight reports invalid values; keep this post-build error free of raw config.
    }
    throw new Error(
      `[prod-endpoint-guard] Baked control-plane endpoint does not match the preflight endpoint (${sanitized})`,
    );
  }
  return files;
}

function writeProductionBuildEvidence(evidencePath, resolvedEndpoint, bundleFiles, coreLevel) {
  const evidence = {
    schema_version: 1,
    sanitized_endpoint: resolvedEndpoint.sanitizedEndpoint,
    endpoint_sha256: resolvedEndpoint.endpointSha256,
    config_source: {
      kind: resolvedEndpoint.source.kind,
      name: resolvedEndpoint.source.name,
    },
    bundle: {
      endpoint_match: true,
      artifact_count: bundleFiles.length,
    },
    ...(coreLevel && { core_level: coreLevel }),
  };
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  return evidence;
}

function runCommand(argv, options = {}) {
  if (!argv.length) throw new Error('[prod-env-guard] Missing command to run');
  const sourceEnv = options.processEnv || process.env;
  guardProductionExpoPublicEnv(sourceEnv, options.label || 'production build');
  const result = spawnSync(argv[0], argv.slice(1), {
    cwd: options.cwd || process.cwd(),
    env: buildCleanProductionEnv(sourceEnv, options.env),
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  return result.status === null ? 1 : result.status;
}

function exportAndVerifyIosBundle(label, options = {}) {
  const sourceEnv = options.processEnv || process.env;
  const projectRoot = options.cwd || process.cwd();
  const resolvedEndpoint = options.resolvedEndpoint || resolveProductionEndpoint({
    env: sourceEnv,
    cwd: projectRoot,
    readConfig: options.readConfig,
  });
  const readConfig = options.readConfig || readLocalPentacleConfig;
  guardProductionHostSigils(readConfig(projectRoot), { label });
  const command = options.runCommand || runCommand;
  const exportDir = options.exportDir
    || sourceEnv.PENTACLE_IOS_RELEASE_EXPORT_DIR
    || path.join(os.tmpdir(), 'pentacle-mobile-prod-ios-export');
  fs.rmSync(exportDir, { force: true, recursive: true });
  const commandEnv = { [PRODUCTION_ENDPOINT_ENV]: resolvedEndpoint.endpoint };
  // Metro inlines EXPO_PUBLIC_* values at transform time but keys its shared
  // transform cache on file contents only, so a prior export's endpoint can be
  // replayed. EXPO_NO_CACHE does not cover bundler caches; --clear does.
  const status = command(['expo', 'export', '--platform', 'ios', '--output-dir', exportDir, '--clear'], {
    label,
    cwd: projectRoot,
    processEnv: sourceEnv,
    env: commandEnv,
  });
  if (status !== 0) return status;
  const bundleFiles = verifyProdBundleFingerprints([exportDir]);
  verifyProdBundleEndpoint([exportDir], resolvedEndpoint.endpoint);
  writeProductionBuildEvidence(
    path.join(exportDir, PRODUCTION_BUILD_EVIDENCE_FILENAME),
    resolvedEndpoint,
    bundleFiles,
    options.coreLevel,
  );
  return 0;
}

function runIosRelease(options = {}) {
  const sourceEnv = options.env || process.env;
  const projectRoot = options.cwd || process.cwd();
  if (sourceEnv[RELEASE_INTENT_ENV] !== '1' && readReleaseManifest(options.releaseHome)) {
    throw new Error(
      `[release-settings-guard] Refusing ios:release: this host has a release manifest; set ${RELEASE_INTENT_ENV}=1 for a release build.`,
    );
  }
  enforceReleaseSettings('ios:release', { ...options, env: sourceEnv, cwd: projectRoot });
  const resolvedEndpoint = resolveProductionEndpoint({
    env: sourceEnv,
    cwd: projectRoot,
    readConfig: options.readConfig,
  });
  const coreLevel = enforceCoreLevel(projectRoot, options);
  const exportStatus = exportAndVerifyIosBundle('ios:release', {
    ...options,
    coreLevel,
    processEnv: sourceEnv,
    cwd: projectRoot,
    resolvedEndpoint,
  });
  if (exportStatus !== 0) return exportStatus;
  const command = options.runCommand || runCommand;
  return command(['expo', 'run:ios', '--configuration', 'Release'], {
    label: 'ios:release native build',
    cwd: projectRoot,
    processEnv: sourceEnv,
    env: { [PRODUCTION_ENDPOINT_ENV]: resolvedEndpoint.endpoint },
  });
}

function runIosDevice(options = {}) {
  const sourceEnv = options.env || process.env;
  const projectRoot = options.cwd || process.cwd();
  // expo run:ios --device installs without the release gate, so a release host refuses it.
  if (enforceReleaseSettings('ios:device', { ...options, env: sourceEnv, cwd: projectRoot }).manifestPresent) {
    throw new Error(
      '[release-settings-guard] Refusing ios:device: this host has a release manifest. Build with run-ios-release '
      + 'or the documented xcodebuild route, and install on the phone only with '
      + 'scripts/device-install-handoff.cjs --platform device --proof <file>.',
    );
  }
  const resolvedEndpoint = resolveProductionEndpoint({
    env: sourceEnv,
    cwd: projectRoot,
    readConfig: options.readConfig,
  });
  const coreLevel = enforceCoreLevel(projectRoot, options);
  const exportStatus = exportAndVerifyIosBundle('ios:device', {
    ...options,
    coreLevel,
    processEnv: sourceEnv,
    cwd: projectRoot,
    resolvedEndpoint,
  });
  if (exportStatus !== 0) return exportStatus;
  const argv = ['expo', 'run:ios', '--configuration', 'Release'];
  if (sourceEnv.PENTACLE_DEVICE_UDID) argv.push('--device', sourceEnv.PENTACLE_DEVICE_UDID);
  const command = options.runCommand || runCommand;
  return command(argv, {
    label: 'ios:device',
    cwd: projectRoot,
    processEnv: sourceEnv,
    env: { [PRODUCTION_ENDPOINT_ENV]: resolvedEndpoint.endpoint },
  });
}

function main(argv) {
  const command = argv[2];
  const [, reason = '', ...more] = argv.slice(Math.max(argv.indexOf('--core-level-reason'), 0));
  // One text. Another option in its place, however it is padded, or a second reason counts as none, which is refused.
  const coreLevelReason = !argv.includes('--core-level-reason') ? undefined
    : reason.trim().startsWith('-') || more.includes('--core-level-reason') ? '' : reason;
  if (command === 'run-ios-release') return runIosRelease({ coreLevelReason });
  if (command === 'run-ios-device') return runIosDevice({ coreLevelReason });
  if (command === 'verify-fingerprints') {
    verifyProdBundleFingerprints(argv.slice(3));
    return 0;
  }
  if (command === 'verify-endpoint') {
    enforceReleaseSettings('verify-endpoint');
    const resolved = resolveProductionEndpoint();
    verifyProdBundleFingerprints(argv.slice(3));
    verifyProdBundleEndpoint(argv.slice(3), resolved.endpoint);
    console.log(`[prod-endpoint-guard] Bundle endpoint matches ${resolved.sanitizedEndpoint}`);
    return 0;
  }
  if (command === 'guard') {
    guardProductionExpoPublicEnv(process.env);
    return 0;
  }
  if (command === 'guard-host-sigils') {
    enforceReleaseSettings('guard-host-sigils');
    guardProductionHostSigils(readLocalPentacleConfig(process.cwd()));
    return 0;
  }
  if (command === 'run-ios-export') {
    // Keep validation in the established full-gate export stage. The guard is
    // deliberately before the child command so an invalid host map cannot
    // create an export artifact. The gate runs it with stand-in settings and no
    // release intent, so the settings check only notes the build is not a release.
    enforceReleaseSettings('certified ios-export');
    guardProductionHostSigils(readLocalPentacleConfig(process.cwd()), { label: 'certified ios-export' });
    return runCommand(argv.slice(3));
  }
  if (command === 'run') {
    return runCommand(argv.slice(3));
  }
  if (command === 'install-release-config') {
    installReleaseConfig({ coreLevelReason });
    return 0;
  }
  throw new Error(`[prod-env-guard] Unknown command: ${command || '<missing>'}`);
}

if (require.main === module) {
  try {
    process.exit(main(process.argv));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

module.exports = {
  BASE_ENV_ALLOWLIST,
  BASE_ENV_PREFIX_ALLOWLIST,
  PROD_EXPO_PUBLIC_ALLOWLIST,
  PROD_TEST_FINGERPRINTS,
  HOST_SIGIL_KINDS,
  RELEASE_MINIMUM_KEYS,
  buildCleanProductionEnv,
  checkReleaseSettings,
  enforceReleaseSettings,
  findBundleArtifacts,
  findDisallowedExpoPublicEnv,
  guardProductionExpoPublicEnv,
  guardProductionHostSigils,
  installReleaseConfig,
  readLocalPentacleConfig,
  readReleaseManifest,
  releaseHomeDir,
  resolveProductionEndpoint,
  shouldRunProductionGuard,
  validateProductionEndpoint,
  verifyProdBundleEndpoint,
  verifyProdBundleFingerprints,
  writeProductionBuildEvidence,
  runIosDevice,
  runIosRelease,
};
