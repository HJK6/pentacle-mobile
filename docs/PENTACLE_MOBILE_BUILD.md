# Native builds

Install Node dependencies with npm ci, then copy
pentacle.config.example.ts to pentacle.config.local.ts. Set a reachable
daemon websocket URL and your own app identifiers there. Never commit that file.

Run npm run test:unit and npm run validate before building. On macOS with
Xcode installed, run npx expo prebuild --platform ios, then npm run ios
to build and launch a simulator. Add --clean only to regenerate an existing
native project; keep intentional native changes in config plugins first.

For an iPhone, set your own bundle identifier and signing team in Xcode, enable
Developer Mode on the paired device, then run
npx expo run:ios --configuration Release --device.
Manual device signing names a profile per target: pass the build settings
PENTACLE_APP_PROVISIONING_PROFILE (the app) and PENTACLE_NSE_PROVISIONING_PROFILE
(the `NotificationService` push extension, bundle id `<app id>.NotificationService`)
to xcodebuild instead of one PROVISIONING_PROFILE_SPECIFIER, which would put the
app's profile on the extension.
For production builds set PENTACLE_PROD_BUILD=1 and a positive
PENTACLE_BUILD_NUMBER; see [Versioning](VERSIONING.md). Releases to the operator
phone follow the [phone release guard](#phone-release-guard) instead.

After installing, verify the installed bundle identifier and build version match
the signed app, launch it, open a chat, send a message, and confirm the assistant
reply renders. A successful build or launch alone does not prove connectivity.

## Release validation

Select and review the validation plan from the changed behavior before release.
Full certification is not a prerequisite for every release. Every row retains
applicable source/unit/type/configuration/export checks, independent review,
[publication guards and exact-SHA CI](repo_workflow.md), and configured Release
build, bundle, signing, startup and affected native journey proof. A scoped
release must not be labeled fully certified.

| Changed surface | Blocking behavior proof | Full-qualification trigger |
|---|---|---|
| UI/composer | Reproduce the defect when repairing one; component/interaction regression and the affected configured Release journey, including navigation, ordering or draft isolation as changed. | The change also touches a native dependency, protected report journey or certification machinery below. |
| Voice/transport | Exercise the production dispatch path on configured Release: intended chat/generation, exactly-once landed send, slow upload, interrupted transcription/reconnect and bounded recovery under the accepted contract (retained audio and explicit Retry may satisfy it; automatic replay is not implicitly required), cancellation/replaced target, voice with image, draft isolation and answer ordering as affected. Retain negative controls; unit or diagnostic-harness success alone is insufficient. | A native/runtime dependency, protected native report path or certification machinery changes, or required native baseline qualification cannot be reused. Shared transport code or inclusion of its unit tests in the full runner alone is not this trigger. |
| Native/toolchain/runtime dependencies | Focused regression plus full qualification and affected configured Release journeys. A non-dev runtime lockfile delta includes transitive and patch/minor upgrades. | Changed native code/config plugins, native dependencies, runtime packages, executable toolchain or platform inputs affecting the qualified behavior. |
| Protected report/harness/provenance | Focused fail-first controls for the change, then full qualification covering report gestures/keyboard, runtime error detection, evidence integrity, ownership/isolation and cleanup as applicable. | Changes to those protected journeys, the shared certification harness, provenance/ownership machinery, or inability to substantiate a required baseline. |

Reuse qualification only for its unchanged tested scope and inputs: relevant
source/native dependency bytes, harness, executable interpreter/toolchain and
environment/configuration identities. Record the prior evidence and comparison,
including exclusions. A new SHA label or rebuilt app alone does not erase
unrelated qualification. Changed inputs invalidate the evidence that covers
them; an older certificate does not prove the changed candidate. Always bind and
check the new artifact and changed journeys. If required native qualification
cannot be substantiated, use the full route rather than claiming reuse.

When full qualification is required, use the unchanged supported
[`gate:certified` contract](TESTING.md#certified-native-gate-and-storage), retaining
all nine native cases and its allocation, provenance, capacity, evidence and
owned-cleanup requirements. Its reservation/budget is a condition of that route,
not a universal scoped-release wait. Do not bypass an enforced hook or lower-level
admission check. Inspect the actual release entrypoints for the candidate; a
concrete enforcement conflict needs a reviewed correction.

Before installation, bind accepted source, configuration identity, version/build,
signed app and embedded-bundle hashes, endpoint/fingerprint checks, native
startup and affected-journey evidence, and the retained rollback artifact.
Distinguish a configured Release simulator artifact from the signed device app;
simulator proof does not establish device signing, microphone acoustics or a
successful phone upgrade. Use the ordinary
[USB installation controls](TESTING.md#certified-native-gate-and-storage), including
device consent, data/Keychain preservation, installed identity readback and an
app-UI screenshot. Verify affected physical microphone/image/send and reconnect
behavior where relevant; stop on failed authentication or readback, and use the
recorded rollback for a confirmed product regression. Source reconciliation or
scoped validation does not itself authorize device installation, OTA or store
publication.

## Production export cache and endpoint check

Metro inlines `EXPO_PUBLIC_PENTACLE_WS_URL` into the bundle at transform time,
but its shared transform cache (`$TMPDIR/metro-cache`) is keyed on file contents,
not on that value. Two successive production exports with different endpoints
could therefore replay the first endpoint; the second export's Hermes bytecode
then contained only the old one. `EXPO_NO_CACHE` does not cover bundler caches.
`node scripts/prod-build.cjs run-ios-device` and `run-ios-release` now run `expo export ... --clear`,
so each production export starts from an empty Metro cache, and the existing
endpoint and fingerprint guards still fail closed before the native build.

Before installing, check any built artifact (an export directory, a `.hbc` or
`.jsbundle`, such as the `main.jsbundle` embedded in the built `.app`) against the endpoint that
`pentacle.config.local.ts` or `EXPO_PUBLIC_PENTACLE_WS_URL` currently resolves to:

```bash
node scripts/prod-build.cjs verify-endpoint <artifact-path>...
```

It rejects test-flag fingerprints and any artifact set that does not contain the
preflight endpoint, and prints only the sanitized endpoint. A stand-alone
`expo export` or `expo export:embed` outside these scripts must pass `--clear`
(or use an isolated `TMPDIR`) when the endpoint changes between runs. The certified
full gate's `ios-export` stage has its own runner and is not changed here.

The bundle embedded in the built `.app` is produced by the Xcode embed phase and is
not checked automatically: run `verify-endpoint` on `<App>.app` (its `main.jsbundle`)
before install.

## Production host-sigil preflight

`node scripts/prod-build.cjs run-ios-device`, `run-ios-release`, and the certified full gate refuse a production build
when any configured host lacks an explicit `djinni | sun | mage | flower | ibis` sigil. The full gate runs
the guard inside its existing `ios-export` stage, before Expo starts, so positional host attribution
cannot reach a release artifact while the release receipt keeps its established stage inventory. The
guard names each offending host id; coverage is the frozen
`tests/fixtures/hostSigilGuard.fixture.json` fixture.

## Phone release guard

A build made with the wrong private settings once left the operator phone stuck on
"Returning to chats...": the settings lacked `features.assistantStreamId`, so the app
looked for the public default assistant. The guard below makes the release tooling
refuse that build instead of relying on the brief.

**Release host.** Operator-phone releases run only on a host with the release manifest
folder `~/.local/share/pentacle/mobile-release/` (mode 0700, files 0600). It holds:

- `manifest.json`: `schema_version` 1, `config_sha256`, `required_keys` (always including
  `features.assistantStreamId`, `backend.wsUrl` and `hosts`) and `retained_config`;
- the retained production settings file that `retained_config` names;
- `builds/<build number>/<App>.app`: signed copies of installed builds, newest three plus
  the installed one;
- `install-log.jsonl`: one appended line per release install.

The folder is found from the account's home in the password database, not `HOME`, so a seat with
another `HOME` and Xcode's build phases see the same manifest. It is kept outside every repository
and task evidence folder. Without it nothing below changes a build or install, except that
`PENTACLE_RELEASE_BUILD=1`, a stamped app or a `--proof` record is refused because it means a
release. A helper result with `release_gate.manifest_present: false` fails an operator-phone release.

**Settings source.** The production settings are the retained file named by the manifest,
never a `pentacle.config.local.ts` found in a checkout. `node scripts/prod-build.cjs
install-release-config` copies it into the build tree and prints its sha256 and the result of the core level check, never a value of the settings. Adopting a
changed settings file means recording its new sha256 in the manifest, recording the key-name
diff (names only) in the release record, and naming the person or role that approved it.

**Settings check.** With a manifest, `app.config.ts` (prebuild, `expo run:ios`, `expo export`
and the Xcode bundle and constants phases) and the `prod-build.cjs` subcommands `run-ios-release`,
`run-ios-device`, `run-ios-export`, `verify-endpoint` and `guard-host-sigils` check that the
retained file and the build tree's `pentacle.config.local.ts` both have the manifest's sha256,
that every required key is non-empty, and that `EXPO_PUBLIC_PENTACLE_WS_URL`, if set, equals
the file's `backend.wsUrl`. With `PENTACLE_RELEASE_BUILD=1` a failed check refuses the build;
the refusal names the manifest and each mismatch, never a value. Without it the build continues,
carries no release stamp and prints that it is not installable on the operator phone; the full
and certified gates take this path with stand-in settings. On a manifest host `run-ios-release`
requires `PENTACLE_RELEASE_BUILD=1`, and `run-ios-device` refuses because `expo run:ios --device`
would install without the gate.

**Release stamp.** A production build whose check passed carries
`extra.release = { source_sha, config_sha256, dirty }` (hashes only) in
`<App>.app/EXConstants.bundle/app.config`. `dirty` is true when the tree had uncommitted
changes or no commit. The generated native folders `ios/` and `android/` are excluded, because
`expo prebuild --clean` rewrites them from `app.config.ts` and the config plugins on every build.
The release route therefore never skips `prebuild --clean`: a hand edit under `ios/` would
otherwise ship with a clean stamp.

**Build route.** Device releases build with `xcodebuild` directly, with the check and stamp
active through the environment:

```bash
node scripts/prod-build.cjs install-release-config
export PENTACLE_PROD_BUILD=1 PENTACLE_RELEASE_BUILD=1 PENTACLE_BUILD_NUMBER=<n>
npx expo prebuild -p ios --clean
xcodebuild -workspace ios/Pentacle.xcworkspace -scheme Pentacle -configuration Release \
  -destination 'generic/platform=iOS' build        # the device app
xcodebuild -workspace ios/Pentacle.xcworkspace -scheme Pentacle -configuration Release \
  -destination 'generic/platform=iOS Simulator' build   # the proof app, same commit and settings
node scripts/prod-build.cjs verify-endpoint <App>.app
```

`install-release-config` writes nothing while the Web's chat core has moved past the phone's recorded level (`scripts/check-core-level.cjs`); `--core-level-reason "text"` goes on and prints the reason.

**First-screen proof.** Write the record header from the simulator app; its `source_sha` and
`config_sha256` come from the stamp and are never typed:

```bash
node scripts/device-install-handoff.cjs --write-proof-header <simulator App>.app --out <evidence>/first-screen-proof.json
```

Run the simulator app with the production settings and fill in the four gates, each with its own
non-empty capture file inside the record's folder (path relative to the record) and its sha256,
then set `workaround_used` to `false`:

| Gate | The capture must show |
| --- | --- |
| `assistant_shows_assistant` | A cold launch lands on the assistant screen showing the configured assistant's conversation, not "Returning to chats..." or an empty state. |
| `chat_list_shows_chats` | The chat list with the live chats from the configured hosts. |
| `existing_chat_opens` | An existing chat opened from the list, showing its transcript. |
| `assistant_after_relaunch` | After a force quit and relaunch, the assistant screen again shows the assistant's conversation. |

A screen reached only by a workaround, such as a deep link past a stuck screen, is a failed gate.
Anything in the proof that differs from the build now installed on the phone stops the release
until it has been compared with that installed build.

**Install.** `scripts/device-install-handoff.cjs` is the only install command for the operator
phone:

```bash
node scripts/device-install-handoff.cjs --platform device --udid <udid> --bundle-id <id> \
  --resolve-from-build-settings --workspace ios/Pentacle.xcworkspace --scheme Pentacle \
  --proof <evidence>/first-screen-proof.json
```

Before touching the device it refuses an app whose stamp is missing, dirty or for other
settings, an app without `features.assistantStreamId`, and a proof record that is missing,
names another commit or settings hash, lacks a passed gate, has a capture whose sha256 differs
or does not have `workaround_used: false`. It reads the installed build number and requires
`builds/<that number>/` to hold a copy with that bundle version;
`--accept-no-rollback "<reason>"` waives this and records the reason in the result and the
install log. It never overwrites a retained build: an app whose build number already has a copy in
`builds/` is refused, unless the app is that retained copy itself. After a successful install it
copies the installed app into `builds/` with `ditto`, so the signature survives, and prunes to the
newest three without removing the installed build. The result's `release_gate` records the
manifest path and sha256, `rollback: false`, the stamp, the proof sha256 and the rollback copy
of the replaced build. Simulator installs are not gated.

**Rollback.** A rollback is one command: the same helper with `--app` set to the retained copy,
`builds/<n>/<App>.app`, and `--expected-version <n>`, without `--proof`. For that copy the helper
skips the stamp and proof checks (it was gated when first installed, or predates the guard), but
still requires the copy's bundle version to be `<n>` and a retained copy of the build being
replaced. It copies and prunes nothing, and records `rollback: true` in the result and the
install log. An app anywhere else, including a symlinked or nested path under `builds/`, keeps
the full gate. Copying an app into `builds/` by hand is forbidden: it is the same trust boundary
as editing the manifest.

**After install.** Take a device capture of the assistant screen and record it with the helper
result in the release record.

## iOS scene lifecycle on SDK 54

Apps linked with the iOS 27 SDK must adopt scenes to launch on iOS 27.
This app declares one `PentacleSceneDelegate` through `withSceneLifecycle`.
The app delegate still creates and binds the public `ExpoReactNativeFactory`;
the scene creates its window and starts module `main`. The window is also
available on the app delegate for React Native 0.81 and Expo module compatibility.
A scene reconnection reuses the existing root instead of starting another engine.

Cold URLs and browsing activities become React Native launch options; scene
URL/activity callbacks use the existing Expo/RCTLinkingManager overrides.
Scene foreground/background callbacks reach Expo's app delegate subscribers.
Notification responses remain on the existing UN notification center delegate,
which queues cold responses for Expo's notification emitter. The scene must not
dispatch that response a second time. SecureStore options and signing entitlements
are independent of this adapter and remain unchanged.

The lock resolves Expo 54.0.37 from the declared `~54.0.33` range. SDK 54 has no
`ExpoAppSceneDelegate` or `enableSceneSupport` setting; this local plugin uses its
public factory API and follows Expo's window and link migration. When upgrading
Expo, replace the adapter with the SDK's built-in integration. See
[Expo's scene lifecycle guide](https://github.com/expo/fyi/blob/main/ios-scene-lifecycle.md)
and [the SDK 57 scene backport](https://github.com/expo/expo/pull/50191).

`tests/sceneLifecycle.test.ts` checks plugin composition, repeated generation,
manifest safety and unsupported templates. On macOS it also runs
`node scripts/test-scene-lifecycle-native.cjs`: executable generated Swift plus
the locked Expo notification manager/emitter, with explicit platform, factory,
module DSL and serialization stubs. This proves cold response replay once;
actual UIKit compilation and JavaScript AppState background/active delivery
require a Release simulator build. A disposable diagnostic JS subscriber may
capture AppState without changing the shipped entry or certified runner; retain
its bundle provenance and the candidate native executable hash separately.

Use only synthetic config for these rehearsals, and remove the owned ignored
`pentacle.config.local.ts` stand-in afterward. Simulator checks do not prove
physical Face ID, existing protected-token access or APNs delivery.

## Single-machine appearance

Machine icons and their decorative rings hide automatically with exactly one
physical host. The roster, chat rows, session and question headers, Summon picker
and machine stats share this rule. With two or more configured or discovered
hosts, icons always appear, including for offline hosts and when filtering to
one host. No setting is required. `hosts` and `hostOrder` in the local config
plus the live roster determine the count; the example palette's `MACHINE_ORDER`
does not. Labels, accents and assistant identity artwork remain.

## Normal Send and provider queue release

Agent chats always use ordinary Send. A busy provider owns queueing; the app
sends the original input once and never holds it until idle. Sending remains
until a matching receipt or USER processing proof arrives. A positive provider
queue receipt shows Queued and offers Send now on that row. Send now issues
one generation-fenced interrupt, without resending text or attachments, and
shows no notice: while the request is pending the rows it covers read Sending,
and a refused or failed request returns them to Queued. Stop
shares that budget while provider-owned queued rows remain pending. An
unconfirmed interrupt preserves Queued; only an explicit failure permits a
user-requested retry. Composite and question sends retain their own routes.

Focused coverage is in `sessionScreenSteerQueueStop.test.tsx`,
`sessionScreenQueuedSendRender.test.tsx`, `sessionScreenEscInterrupt.test.tsx`,
`sendWhileWorkingQueue.test.ts` and `sendTurnAction.test.ts`. Run the vendored
core tests separately with `npm --prefix pentacle-chat-core test`; root Jest
excludes that directory. `composerRenderedManifest.test.tsx` captures identical
baseline/candidate states with `PENTACLE_RENDER_MANIFEST=/absolute/output.json`.
The actual rendered tree covers idle/working drafts, unconfirmed/provider-queued/
processing rows, composite/question routes, and Copy message presentation.

A scoped device release also requires a reviewed full diff and rendered-state
manifest against the exact installed artifact, including upstream changes.
The owned release recipe checks reviewed source/config/render pins before build
and before install. An unexplained visible change, changed pin, or missing
expected UI effect refuses release. Preserve the configured assistant identity,
signing, endpoint and bundle guards, the installed app preimage, and physical
journey evidence. Source/render green does not establish native gestures or
provider processing. Phone actions remain inside the release owner's named
operator window; no TestFlight or OTA is implied.

## Provider visibility and pending-send behavior

The **Summon** sheet, opened with **+**, offers supported providers/models from the advertised catalog when
present. Hidden providers never return through full-catalog fallback; no
supported choices shows an empty state and disables Start. Legacy catalogs
without the advertised map retain their supported full catalog.

## New chat account choice

For Claude and Codex the **Summon** sheet shows an **Account** chip row between Model and Effort, as web
does. Opening the sheet reads `{type:'account', action:'status'}` beside the spawn catalog
(`getAccountStatus`, `src/services/accountStatus.ts`). The chips are the daemon's rows for the
chosen machine and provider that are `active`, `enabled` and `healthy`. A chip shows the account
name only, with no suffix: pool restrictions bind agents and orchestration, and the daemon admits
the operator on a restricted pool when the request names the account. Nothing is shown when no
account is offered, and the request then carries no `account`.

The preselected chip is the first of the build's `spawn.preferredAccount` and the host's saved
default that is offered, whatever its pool state. When neither is offered nothing is preselected
and Start stays disabled until a chip is picked; any offered chip may be picked. The choice is kept
per provider while the sheet is open and recomputed when the machine changes. `account` goes on the
spawn request unless the choice equals an eligible saved default, in which case it is omitted and
the host default applies. The account is part of the spawn intent signature, so changing it after
an ambiguous attempt mints a new idempotency key. An `account_*` spawn refusal shows the daemon's
detail in the sheet's error line.

If the daemon refuses the read (`account.error`) or answers unusably, the Account area shows
"Accounts unavailable" with Retry and Start is disabled. If the read times out or the connection
fails, the same applies only when `spawn.preferredAccount` is configured; otherwise the row is
hidden and Start proceeds with the host default, so a daemon that predates the account verb keeps
working.

Two optional keys in the gitignored `pentacle.config.local.ts` configure it (see
`pentacle.config.example.ts`): `spawn.preferredAccount`, an alias, and `spawn.accountLabels`,
provider -> alias -> display name, cut at the first `@`. They reach the app through the Expo extra.
Without them the sheet follows each host's saved default. Keep real labels and addresses out of the
public repository.

A committed send awaiting proof stays Sending while receipts reconcile. It
must not show Failed or offer a resend. A later matching landing/USER proof
advances the original message. Retain explicit non-delivery retry behavior.

For a direct release, compare every visible change against the exact installed
source, preserve Copy and private configuration, and bind the reviewed source
to the signed app/build/bundle. Validate chats loading and the affected real
runtime journeys before delivery; distinguish simulator from physical evidence.


## Chat image viewer

Open a chat image to pinch between 1× and 4×, pan within its bounds, or
double-tap between contain-fit and 2×. A single tap still closes the viewer;
the close X and top-left Share control stay visible. There is no swipe-down
dismissal or tap-toggled toolbar.

At contain-fit, swipe left for newer images and right for older images from
the loaded chat, without wrapping. Zoomed swipes pan the current image. The
ordered image occurrences are frozen for each opening, including repeated
attachments; reopen after loading history or receiving new images to refresh
the list. Each entered image starts at contain-fit.

Share opens the native image sheet for the original delivered/sent JPEG or PNG
file, including Save Image, Copy and system-provided destinations. Files are
not recompressed or cropped to the zoomed view. The iOS add-only purpose
string is `Save images and recorded videos to your photo library.`; this native configuration change
uses the full native release-validation tier above. Physical Messages draft
verification does not authorize sending a message.

Focused coverage: `imageViewerModal.test.tsx`, `imageGallery.test.ts`,
`imageShare.test.ts`, `attachmentFetch.test.ts` and the existing media/voice/
question-host suites. The [focused XCUITest journey](../test/e2e/image_viewer/README.md)
provides real two-touch pinch proof in addition to the configured Release
Save/Copy, iPad presentation and unchanged certified nine-case gate.
