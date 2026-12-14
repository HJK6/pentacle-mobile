// The push Notification Service Extension runs the vendored chat-core converter in
// JavaScriptCore (spec_pentacle__chat_date_phrase_utc_convert_2026_12). These tests pin
// that the bundled script is the same converter and that prebuild wires the extension
// into the app with signing left to build settings.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { localizeUtcInText } from 'pentacle-chat-core';

const plugin = require('../plugins/withNotificationServiceExtension');
const { IOSConfig } = require('@expo/config-plugins');

const ROOT = path.join(__dirname, '..');
const AT = '2026-12-14T20:00:00Z';

function scriptConverter(): typeof localizeUtcInText {
  // eslint-disable-next-line no-new-func
  return new Function(`${plugin.buildConverterScript(ROOT)}\nreturn PentacleUtcProse.localizeUtcInText;`)();
}

// The committed native project, not the working tree: a local prebuild has already added
// the extension there. A checkout without Git history has only the committed file.
function project() {
  const rel = 'ios/Pentacle.xcodeproj/project.pbxproj';
  let text: string;
  try {
    text = execFileSync('git', ['show', `HEAD:${rel}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nse-pbxproj-'));
  fs.mkdirSync(path.join(root, 'ios/Pentacle.xcodeproj'), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
  return IOSConfig.XcodeUtils.getPbxproj(root);
}

const unquote = (value: unknown) => String(value).replace(/^"|"$/g, '');
const targetNamed = (pbx: any, name: string) => Object.entries(pbx.pbxNativeTargetSection())
  .find(([key, target]: [string, any]) => !key.endsWith('_comment') && unquote(target.name) === name) as [string, any] | undefined;
const settingsOf = (pbx: any, target: any) => pbx.pbxXCConfigurationList()[target.buildConfigurationList].buildConfigurations
  .map((ref: { value: string }) => pbx.pbxXCBuildConfigurationSection()[ref.value].buildSettings);

describe('push converter script', () => {
  test.each([
    ['America/Chicago', 'Freeze Dec 15 at 02:00 UTC, deploy at 18:30 UTC.', 'Freeze Dec 14, 8:00 PM CST, deploy at 18:30 UTC.'],
    ['Asia/Kolkata', 'Freeze Dec 15 at 02:00 UTC.', 'Freeze Dec 15, 7:30 AM GMT+5:30.'],
    ['America/Chicago', 'Deploy at 18:30 UTC, see `18:30 UTC`', 'Deploy at 12:30 PM CST, see `18:30 UTC`'],
    ['Asia/Kolkata', 'Due 2026-12-14T18:30:00Z', 'Due 12:00 AM GMT+5:30'],
  ])('in %s gives what the chat view gives', (zone, text, expected) => {
    const convert = scriptConverter();
    expect(convert(text, AT, zone)).toBe(expected);
    expect(convert(text, AT, zone)).toBe(localizeUtcInText(text, AT, zone));
  });

  test('is built from the vendored converter, not a copy', () => {
    const script = plugin.buildConverterScript(ROOT);
    expect(script).toContain('pentacle-chat-core/src/services/utcProse.ts');
    expect(script).not.toMatch(/^\s*(import|export)\s/m);
    expect(fs.readFileSync(path.join(ROOT, 'plugins/notification-service/NotificationService.swift'), 'utf8'))
      .toContain('PentacleUtcProse');
  });
});

describe('prebuild wiring', () => {
  test('adds the extension embedded in the app, with signing from build settings', () => {
    const pbx = plugin.addExtension(project(), { bundleIdentifier: 'com.example.pentacle' });
    const [extensionId, extension] = targetNamed(pbx, 'NotificationService')!;
    const [appId, app] = targetNamed(pbx, 'Pentacle')!;
    expect(unquote(extension.productType)).toBe('com.apple.product-type.app-extension');
    for (const settings of settingsOf(pbx, extension)) {
      expect(unquote(settings.PRODUCT_BUNDLE_IDENTIFIER)).toBe('com.example.pentacle.NotificationService');
      expect(unquote(settings.PROVISIONING_PROFILE_SPECIFIER)).toBe('$(PENTACLE_NSE_PROVISIONING_PROFILE)');
      expect(unquote(settings.INFOPLIST_FILE)).toBe('NotificationService/NotificationService-Info.plist');
    }
    for (const settings of settingsOf(pbx, app)) {
      expect(unquote(settings.PROVISIONING_PROFILE_SPECIFIER)).toBe('$(PENTACLE_APP_PROVISIONING_PROFILE)');
    }
    // Embedded in the app's PlugIns folder, and built before it.
    const copyPhases = pbx.hash.project.objects.PBXCopyFilesBuildPhase;
    const embed = app.buildPhases.map((phase: { value: string }) => copyPhases[phase.value]).find(Boolean);
    expect(embed.dstSubfolderSpec).toBe(13);
    expect(embed.files.map((file: { comment: string }) => file.comment)).toContain('NotificationService.appex in Copy Files');
    const dependencies = pbx.hash.project.objects.PBXTargetDependency;
    expect(app.dependencies.map((dep: { value: string }) => dependencies[dep.value].target)).toContain(extensionId);
    // Sources and the converter script are in the extension's phases.
    const phaseFiles = (isa: string) => extension.buildPhases
      .map((phase: { value: string }) => pbx.hash.project.objects[isa]?.[phase.value]).filter(Boolean)
      .flatMap((phase: { files: { comment: string }[] }) => phase.files.map((file) => file.comment.replace(/"/g, "")));
    expect(phaseFiles('PBXSourcesBuildPhase')).toEqual(['NotificationService.swift in Sources']);
    expect(phaseFiles('PBXResourcesBuildPhase')).toEqual(['utcProse.js in Resources']);
    expect(appId).toBeTruthy();
  });

  test('running prebuild twice adds one extension', () => {
    const pbx = plugin.addExtension(plugin.addExtension(project(), { bundleIdentifier: 'com.example.pentacle' }), { bundleIdentifier: 'com.example.pentacle' });
    const names = Object.entries(pbx.pbxNativeTargetSection())
      .filter(([key]) => !key.endsWith('_comment')).map(([, target]: [string, any]) => unquote(target.name));
    expect(names.filter((name) => name === 'NotificationService')).toHaveLength(1);
  });
});
