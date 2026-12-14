const { withDangerousMod, withXcodeProject } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

// A Notification Service Extension that shows UTC times in push titles and bodies in the
// phone's own zone when the push arrives. It runs the vendored chat-core converter, the
// same one the chat view uses, so there is no second parser. Senders opt in with
// `mutableContent: true` on the Expo push.
//
// Signing stays out of the repository: the app and the extension read their manual
// provisioning profiles from the build settings PENTACLE_APP_PROVISIONING_PROFILE and
// PENTACLE_NSE_PROVISIONING_PROFILE. When they are unset (simulator, automatic signing)
// both are empty, as before.

const NAME = 'NotificationService';
const CONVERTER = 'pentacle-chat-core/src/services/utcProse.ts';
const SCRIPT = 'utcProse.js';

// The converter as a plain script for JavaScriptCore: one global, PentacleUtcProse.
function buildConverterScript(projectRoot) {
  const source = fs.readFileSync(path.join(projectRoot, CONVERTER), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 },
  });
  return `// Built from ${CONVERTER} by plugins/withNotificationServiceExtension.js. Do not edit.\n`
    + `var PentacleUtcProse = (function () {\nvar exports = {};\n${outputText}\nreturn exports;\n})();\n`;
}

function infoPlist(version, buildNumber) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key>
  <string>${NAME}</string>
  <key>CFBundleExecutable</key>
  <string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key>
  <string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key>
  <string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
  <key>CFBundleVersion</key>
  <string>${buildNumber}</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key>
    <string>com.apple.usernotifications.service</string>
    <key>NSExtensionPrincipalClass</key>
    <string>$(PRODUCT_MODULE_NAME).${NAME}</string>
  </dict>
</dict>
</plist>
`;
}

const unquote = (value) => (typeof value === 'string' ? value.replace(/^"|"$/g, '') : value);

function nativeTarget(project, name) {
  return Object.entries(project.pbxNativeTargetSection())
    .find(([key, target]) => !key.endsWith('_comment') && unquote(target.name) === name);
}

function targetConfigurations(project, target) {
  const lists = project.pbxXCConfigurationList();
  const configurations = project.pbxXCBuildConfigurationSection();
  return lists[target.buildConfigurationList].buildConfigurations.map((ref) => configurations[ref.value]);
}

// Adds the extension target to the Xcode project, embedded in the app. Idempotent.
function addExtension(project, { appTarget = 'Pentacle', bundleIdentifier }) {
  const app = nativeTarget(project, appTarget);
  if (!app) throw new Error(`Could not find iOS native target "${appTarget}"`);
  for (const configuration of targetConfigurations(project, app[1])) {
    configuration.buildSettings.PROVISIONING_PROFILE_SPECIFIER ??= '"$(PENTACLE_APP_PROVISIONING_PROFILE)"';
  }
  if (nativeTarget(project, NAME)) return project;
  const objects = project.hash.project.objects;
  objects.PBXTargetDependency ??= {};
  objects.PBXContainerItemProxy ??= {};

  const group = project.addPbxGroup([`${NAME}.swift`, `${NAME}-Info.plist`, SCRIPT], NAME, NAME);
  project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);

  const target = project.addTarget(NAME, 'app_extension', NAME, `${bundleIdentifier}.${NAME}`);
  project.addBuildPhase([`${NAME}.swift`], 'PBXSourcesBuildPhase', 'Sources', target.uuid);
  project.addBuildPhase([SCRIPT], 'PBXResourcesBuildPhase', 'Resources', target.uuid);
  project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid);

  const appSettings = targetConfigurations(project, app[1])[0].buildSettings;
  for (const configuration of targetConfigurations(project, target.pbxNativeTarget)) {
    Object.assign(configuration.buildSettings, {
      SWIFT_VERSION: '5.0',
      IPHONEOS_DEPLOYMENT_TARGET: appSettings.IPHONEOS_DEPLOYMENT_TARGET || '15.1',
      TARGETED_DEVICE_FAMILY: appSettings.TARGETED_DEVICE_FAMILY || '"1,2"',
      PROVISIONING_PROFILE_SPECIFIER: '"$(PENTACLE_NSE_PROVISIONING_PROFILE)"',
      ...(appSettings.DEVELOPMENT_TEAM ? { DEVELOPMENT_TEAM: appSettings.DEVELOPMENT_TEAM } : {}),
    });
  }
  return project;
}

function withNotificationServiceExtension(config) {
  const bundleIdentifier = config.ios?.bundleIdentifier;
  if (!bundleIdentifier) throw new Error('NotificationService extension needs ios.bundleIdentifier');
  config = withDangerousMod(config, ['ios', async (modConfig) => {
    const dir = path.join(modConfig.modRequest.platformProjectRoot, NAME);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'notification-service', `${NAME}.swift`), path.join(dir, `${NAME}.swift`));
    fs.writeFileSync(path.join(dir, `${NAME}-Info.plist`), infoPlist(config.version, config.ios.buildNumber));
    fs.writeFileSync(path.join(dir, SCRIPT), buildConverterScript(modConfig.modRequest.projectRoot));
    return modConfig;
  }]);
  return withXcodeProject(config, (modConfig) => {
    addExtension(modConfig.modResults, { bundleIdentifier });
    return modConfig;
  });
}

module.exports = withNotificationServiceExtension;
module.exports.addExtension = addExtension;
module.exports.buildConverterScript = buildConverterScript;
