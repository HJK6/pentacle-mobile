# Mock Screenshot Harness

Renders the **real** pentacle-mobile screens under react-native-web with mocked
offline data (no backend, no device). Built for the Claude Design handoff, and
reusable as a render-smoke / visual-regression substrate.

It renders the actual Expo Router screen components — not an HTML replica.

## TL;DR

```bash
EXPO_PUBLIC_SCREENSHOT_HARNESS=1 npm run web           # RN-web dev server with the offline seed
npx jest tests/harnessScreenshotFixtures.test.ts       # render-smoke over the fixture registry
```

This repository has no npm scripts for the harness. The scoped lanes driver is
described below; raw capture output stays outside the repository. Open other
served routes in a browser or use a driver that calls
`window.__pentacleHarness.seed(...)`.

## How it works

1. **Offline seed seam** — `src/services/pentacleStream.ts` exposes three
   harness-only exports, all strictly gated by callers on
   `EXPO_PUBLIC_SCREENSHOT_HARNESS === '1'` so production bundles dead-code them:
   - `harnessSetOffline(true)` — `connect()` / `reconnectPentacleStream()`
     become no-ops, so seeded state is never wiped by the token-load reconnect
     and no WebSocket is ever opened.
   - `harnessSeedSnapshot(snapshot, opts)` — applies a fixture through the
     **production reducers** (`applySnapshotWithOptimisticReconciliation` +
     `applyNotificationList`) so seeded state is faithful to the wire path.
2. **Bootstrap** — `src/harness/screenshotHarness.ts` (`installScreenshotHarness`)
   is required at module scope from `app/_layout.tsx`, gated on
   `EXPO_PUBLIC_SCREENSHOT_HARNESS`. It flips offline mode on, seeds a default
   populated snapshot (so first paint isn't empty), and installs
   `window.__pentacleHarness` with `seed(screen, variant)` for the driver to
   re-seed per shot.
3. **Real app under the router** — screens render through the same providers
   `_layout` supplies; the driver navigates to real routes (`/chats`,
   `/pentacle/session/<id>`, …), so navigation hooks behave normally.
4. **Driver** — a scoped lanes driver is included. A driver (Playwright headless Chromium,
   390×844 @2x) walks a screen registry, calls
   `window.__pentacleHarness.seed(...)`, settles, and writes each PNG.

Auth: also set `EXPO_PUBLIC_HARNESS=1` and `EXPO_PUBLIC_DISABLE_BIOMETRIC_LOCK=1`
for runs without the biometric lock. `expo-secure-store` has no web impl but is
not hit on the seeded path.

## Current screens

The `screen:variant` list is the `FIXTURES` registry in `src/harness/screenshotFixtures.ts`.

### Readable lanes

`lanes:roadmap_views` seeds twenty-two lanes in the daemon's final wire shape:
seven in progress (one working with ten goals and a valid `goal_road`), ten paused
lanes, three idle lanes, two parked lanes and two lanes with an open question and
a matching question. `lanes:roadmap_busy` covers thirteen busy lanes and one
parked lane, including navigation from the outer circle. `lanes:roadmap_map_real`, `_map_a6_p9`,
`_map_a12_p9`, `_map_a30_p9` and `_map_a0_p40` are the home map scenarios (busy + quiet counts) of the
approved two-circle design. `lanes:roadmap_overflow`, `_loose`, `_loose_done`,
`_no_classes` and `_malformed` cover more goals than the frame sends, members
under no goal, older daemons and malformed keys. `lanes:readable_sparse` and
`lanes:readable_old` still cover missing optional fields. `lanes:readable_slices`
adds a lane with slices (`sample-lane-5`): three slices with goals in every state,
an empty slice, goals in no slice and in an unknown slice, and seven loose
finished items; the fixture reader answers its slices only on a first unfiltered
page that asks. `lanes:readable_slices_large` is the large case, 13, 22 and 59
goals in three slices and one in none over 840 items. `lanes:readable_dot`
covers a lane waiting for external work, a lane working without live seats,
queued backlog text, a working external entry counted on its item and the item table's Latest row.
`lanes:updates_hours` seeds the updates feed (`work_lane_updates_v1` advertised):
two working lanes, one with an open question, twelve quiet and two parked lanes,
goals in every state and sixteen updates over four days. A fixture feed daemon
answers list and seen requests, and each seen request pushes a fresh inventory.
`lanes:updates_hours_quiet` is the same with every line seen and no question.

`scripts/lanes-updates-render.cjs` renders the eight lanes design originals
(today, lanes, lane, updates, goal, goals, feed, quiet) at 393×852 and 2× with
the originals' clock, Thursday Dec 17 2026 at 1:09 pm in America/Chicago, and
fails on any page error. `PENTACLE_RENDER_CHROME` optionally names a Chrome
binary.

The scoped Playwright driver `scripts/lanes-flow-v2-render.cjs` captures home,
the Quiet lanes fold, lane, goal, item, the Parked lanes fold and a parked lane at
390×844, plus the other roadmap fixtures and one capture with motion on. It
checks that no map labels overlap at 390 and 375 points and, at 375, 390 and 430,
that the hub is the centre of the lane ring circle and every link ends on the
hub's edge and the ring's edge. Screens under the top one stay mounted, so its
locators use `:visible`. At 390×844 it also captures the waiting home card,
waiting lane, the goal's queued row and the item with its agent count and Latest row, checks Now/Latest order, and checks the
long-title card for containment and overlap with its word-plus-age text.
Supply an admitted screenshot server
with `PENTACLE_RENDER_URL` and an external output directory with
`PENTACLE_RENDER_OUTPUT`. These web captures are supplemental: pagination,
Release navigation, native controls and configured-runtime behavior require
the separate native and live journeys. The driver hides the unrelated web
voice-recording overlay under the approved accommodation for its observed
storage-unavailable banner; native Release proof hides nothing.

## Adding a screen or variant

Two registries, intentionally split:

- **Fixtures** — `src/harness/screenshotFixtures.ts`: add a
  `'<screen>:<variant>'` entry to `FIXTURES`, built from `pentacle-chat-core`
  types so `tsc` catches wire-shape drift. Reuse the `SEEDED` / `LOADING` /
  `ERRORED` opt presets. For a session-style screen that reads a specific
  stream, seed events for that `stream_id` and point the route at it
  (see `SESSION_STREAM_ID`).
- **Route** — in your driver's screen registry, use the real `route` and the
  `variants` to shoot. URL-encode any `:` in a route param
  (`/pentacle/session/${encodeURIComponent(id)}`).

Keep the two in sync — `tests/harnessScreenshotFixtures.test.ts` asserts the
fixture registry resolves and seeds cleanly.

## Render-smoke tests

`tests/harnessScreenshotFixtures.test.ts` seeds every registry fixture through
the real reducers and asserts the screen-facing selectors then see the right
data (chat list, notifications/updates, codex usage + machine-stats tabs,
session transcript), plus the loading/error opts. Fast (~3s), no browser, no
component mount — it guards the data layer the PNGs sit on top of:

```bash
npx jest tests/harnessScreenshotFixtures.test.ts
```

## Web-platform fixes this harness required

- `app.config.ts` registers `sucrase/register/ts` before requiring
  `pentacle.config.local.ts` — Node 20 has no type-stripping and the nested
  require runs outside `@expo/config`'s sucrase transform, so the `.ts` config
  otherwise fails to load.
- `app/_layout.tsx` guards the foreground badge-clear effect on
  `Platform.OS === 'web'` — `Notifications.setBadgeCountAsync` /
  `dismissAllNotificationsAsync` throw synchronously on web and would redbox
  every screen.

## Scope

Web-rendered, not device-accurate (react-native-web may differ from iOS/Android
in places) — good enough for design handoff + regression signal. Pixel-diff
golden-image comparison is a non-goal; this produces the substrate for it.
