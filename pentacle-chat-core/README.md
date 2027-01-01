# pentacle-chat-core

The **platform-neutral** chat-stream event core of Pentacle Mobile: how
chat-stream frames are interpreted, folded into state, and projected into a
render-ready view model.

This folder is the phone's own copy, committed in this repository. The Web app
(`HJK6/pentacle-web`) keeps its own copy, and the two differ in places. A change on
one side reaches the other only when somebody takes it over; see
[Levelling with the Web](#levelling-with-the-web).

The package contains **zero** React Native, Expo, Electron, or DOM imports. It
is consumed as TypeScript source via a `file:` dependency on this folder (see
[Consumption](#consumption)).

## What it owns

| Module (`src/`) | Responsibility |
|---|---|
| `services/pentacleEventInterpreter.ts` | Raw `PentacleEvent` → display-ready `PentacleInterpretedEvent` (text normalization, tone, case, and the `displayRule` taxonomy). `interpretPentacleEvent`, `coalesceInterpretedEvents`, and the text predicates. |
| `services/pentacleStreamReducer.ts` | The pure reducer / state machine. Folds events, snapshots, session inventory, working.state, and optimistic sends into `PentacleStreamState`. Owns daemon_seq dedup, snapshot reconciliation, turn/working phase, optimistic-send lifecycle, and reconnect re-arming. |
| `services/pentacleChatModel.ts` | Selectors that project reducer state into the neutral view model: `selectChatList`, `selectSessionDetail`, `selectChatOverview`, `selectMachineStatusList`, `selectMachineStatsTabs`. |
| `services/optimisticMatch.ts` | The optimistic-send ↔ server-USER-echo matcher (`optimisticMatchesServerUser`, `serverEventTime`, `OPTIMISTIC_RECONCILE_WINDOW_MS`). |
| `services/pentacleEventFlowDiagnostics.ts` | Per-stream inbound / persisted / dropped flow counters and drop classification (`recordInbound`, `classifyDrop`, `snapshotCounts`, …). |
| `services/pentacleEventUtils.ts` | `mergeProgressiveUpdate`, `dedupeRecentEvents`, `dedupeRecentEventsByStream`. |
| `services/pentacleHosts.ts` | `normalizePentacleHost`. |
| `services/hostConfig.ts` | The host-config injection seam (see below). |
| `utils/telemetry.ts` | The telemetry injection seam (see below) plus `logTelemetry`. |
| `utils/telemetryEvents.ts` | `TELEMETRY_EVENTS` constants and bug-ref map. |
| `types/pentacle.ts` | All shared types (`PentacleEvent`, `PentacleStreamState`, `OptimisticSendState`, `TurnState`, …). |

The public API is the `src/index.ts` barrel; every symbol above is re-exported
from there.

## Public contract: frames in → state → view model

The data flow is one direction:

```
raw daemon frame ──► apply*(state, …) ──► PentacleStreamState ──► select*(state, …) ──► neutral view model
   (snake_case)        (reducer)            (immutable)             (selectors)         (PentacleSessionDetail / PentacleChatListItem)
```

1. **Frames in.** A consumer switches on `frame.type` and calls the matching
   reducer entry point. The reducer takes the current `PentacleStreamState` and
   returns the next one (new object iff anything changed):
   - `snapshot` → `applySnapshotWithOptimisticReconciliation`
   - `chat.event` → `applyPentacleEvent` (server-origin USER echoes route
     through optimistic reconciliation — see the matcher)
   - `session.inventory` → `applyPentacleSessionInventory`
   - `working.state` → `applyPentacleWorkingState`
   - `host.status` → `applyPentacleHostStatus`
   - plus codex/machine/updates apply functions, and the optimistic-send
     lifecycle (`sendOptimisticMessage`, `markOptimistic*ByRequestId`,
     `reconcileOptimisticSendWithServerEvent`, `onReconnect`).

2. **State.** `PentacleStreamState` (in `types/pentacle.ts`) is the canonical
   immutable state: the event ring (capped at `PENTACLE_RECENT_EVENT_LIMIT` per
   stream, oldest `daemon_seq` first; not capped for assistant composites and
   streams in `historyExpandedStreamIds`),
   drafts, sessions, hosts, machine stats, working states, the optimistic-send
   map (`optimisticSends` keyed by `optimistic_id`, with an
   `optimisticByRequestId` index), per-stream turn phase (`workingByStream`),
   and the per-stream `eventContentVersionByStream` counter that lets selectors
   force a fresh result on in-place progressive updates.

3. **Neutral view model out.** Selectors return platform-neutral plain objects —
   no JSX, no DOM, no RN components:
   - `selectChatList(state, filter)` → `PentacleChatListItem[]` (sidebar/list).
   - `selectSessionDetail(state, streamId, options?)` → `PentacleSessionDetail`
     (`transcriptItems: PentacleTranscriptItem[]`, status, labels, draft). Each
     transcript item carries its `displayRule` + `tone`; the consumer maps those
     to its own widgets (RN components on mobile, DOM strings on desktop).
   Selectors are memoized; identical inputs return the previous reference so the
   consumer can cheaply skip re-renders.

## Reducer and selector contracts

Transcript display uses each item's own timestamp, oldest first, with the existing
sequence and stable identity breaking ties. Arrival/backfill sequence never wins
over a different timestamp, and tool results keep their own time. The visible
window is selected chronologically; retained pending sends stay visible in their
chronological position. Mobile rows retain the original timestamp so final screen
assembly can merge durable answers by immutable resolution time and retained voice
takes by creation time without looking up a separate event cache. Untimed legacy
rows keep their existing anchor slots. Ingestion cursors and message identity are
unchanged.

`applyPentacleSnapshotMessage` treats the presence of `snapshot.events` as an
explicit event-ring replacement. A snapshot that carries events still normalizes,
dedupes, and replaces the ring as before. A snapshot without an events bundle is
a summary snapshot: it preserves the prior events for streams that still appear
in `snapshot.sessions` and drops events for streams no longer present. This is
required for summary-mode reconnects, where desktop and mobile receive session
metadata on reconnect and fetch transcript history lazily; an event-less
snapshot must not wipe the buffered transcript for every surviving open stream.

`selectSessionDetail` has a pre-row-build cache fast path. For a given cache key
(stream id plus selector options such as visible count and draft inclusion), it
returns the cached `PentacleSessionDetail` reference before building transcript
rows when the stream's `eventContentVersionByStream[streamId]` and the selector
input signature are unchanged. The signature covers the row-affecting inputs
outside the event ring: session summary fields, resolved title/host/status
labels, draft text/event, and optimistic-send status for the stream. Changes to
any covered input bypass the early exit and rebuild the rows.

`selectSessionDetail` accepts `systemRows?: 'all' | 'timing-only'` (meaningful
only when `includeSystem` is true; default `'all'`). With `'timing-only'`,
non-timing system rows are filtered BEFORE dedupe and the `visibleCount`
window, so rows a consumer will discard cannot displace real transcript rows
(or the timing rows themselves) inside the window. Timing rows are the
`terminal:divider` and `activity:turn-summary` displayRules; `system:compacted`
rows are not timing rows and stay excluded. The option is part of the selector
cache key, so toggling it cannot return a stale cached detail. The canonical
consumer is desktop's show-turn-duration ON path, which reselects with
`includeSystem: true, systemRows: 'timing-only'`.

The typed telemetry registry (`utils/telemetryEvents.ts`, `TELEMETRY_EVENTS`)
also carries the mobile chat render-evidence event names
(`chat:question_rendered`, `chat:transcript_row_rendered`,
`chat:history_backfill_rendered`) so consumers emit and assert them through
typed constants instead of raw string literals.

`applyPentacleHostsStats` projects the daemon-owned `hosts.stats` frame as a
complete replacement of the fleet map; `normalizeHostStats` drops any host whose
sample cannot be real. The daemon is the sole sampler and timestamp authority, so
the decoder accepts the daemon's **actual** `sampled_at` precision: the ISO form
`YYYY-MM-DDTHH:MM:SS[.fraction]Z` with **any** fractional-second precision (the
live daemon is Python `datetime.isoformat()` + `Z`, which emits SIX digits —
microseconds), with `Date.parse` as the semantic gate. A rigid millis-only
`\.\d{3}` pattern silently dropped every host and blanked Settings → Machines;
this mirrors the `normalizePentacleLimits` lesson — the client projects the
daemon's output, it does not gate on an over-narrow schema. Pinned by
`tests/hostsStatsReducer.test.ts` (micro/milli/nano precision plus preserved
rejection of non-finite/negative numerics, used > total, non-positive totals,
host-key mismatch, and unparseable/bare-fraction timestamps).

`cpu_usage_pct` is optional: a value outside 0–100 becomes `null` without
dropping the host, and an absent field stays absent. Mobile Settings shows "CPU"
with the percentage when the daemon sends one and "Load 1m" otherwise.

## Injection seams

The core is platform-neutral, so anything platform-sourced is injected by the
host at startup. There are exactly two seams:

### 1. Host config — `setHostConfigProvider`

`services/hostConfig.ts`. The chat-model selectors need host display **order**
(`getHostOrder`) and a host's display **theme** (`getHostTheme`, of which they
read `.label`). The underlying data is platform-sourced (mobile reads it from
Expo config via `expo-constants`). The host installs a `HostConfigProvider`:

```ts
import { setHostConfigProvider } from 'pentacle-chat-core';
setHostConfigProvider({ getHostOrder, getHostTheme });
```

Until a provider is installed a non-throwing default derives order from live
state and titlecases host ids — so the package is usable with no config, and a
provider, once installed, takes over entirely.

### 2. Telemetry — `setTelemetrySink`

`utils/telemetry.ts`. `logTelemetry(name, data)` routes through an injectable
sink. The default sink only `console.log`s. A host (or a dev/CI harness) installs
its own sink with `setTelemetrySink`, or layers an additional listener with
`teeTelemetrySink` (returns an untee function). This is how the desktop dev/CI
harness captures lifecycle + display-rule telemetry without changing production
behavior.

## Platform neutrality

The package must never import a platform module (`expo*`, `react`,
`react-native`, `react-dom`) or touch a DOM or React Native global.

## Consumption

The app depends on the package by bare specifier. It ships TypeScript source
(no build step: `package.json` `main`/`types` point at `src/index.ts`).

```ts
import {
  applyPentacleEvent,
  selectSessionDetail,
  setHostConfigProvider,
} from 'pentacle-chat-core';
```

- `package.json`: `"pentacle-chat-core": "file:./pentacle-chat-core"`. Metro
  resolves it through its normal package resolver.
- Jest maps `^pentacle-chat-core$` to `pentacle-chat-core/src/index.ts` and
  un-ignores the package in `transformIgnorePatterns`.
- The host-config seam is wired at `app/_layout.tsx` and `test/setup.ts`.

After a committed change here, record the folder's new tree in
`config/pentacle-chat-core-pin.json` (`git rev-parse HEAD:pentacle-chat-core`);
`scripts/check-provision-pin.cjs` checks it.

## Levelling with the Web

`config/pentacle-chat-core-level.json` records the Web commit the phone was last
levelled with and puts every source file of both copies, and the icon table
`lane_icons.json`, in exactly one list:

- `shared`: the same bytes on both sides.
- `watched`: its own form on the phone, but a Web repair there can matter.
- `own`: a separate feature, never compared.

Every source file is in one list. Tests and sample data are compared only if a
list names them: those of the lane rules are. A watched file that only the phone
has stops a release as soon as the Web gets one of that name.

`scripts/check-core-level.cjs` compares with the public Web repository:

1. Every `shared` file equals the Web file at the recorded commit. This fails
   the public checks.
2. No `shared` or `watched` file has changed on Web main since that commit, and
   every file is in exactly one list. The public checks only print this. A
   release (`prod-build.cjs install-release-config`, `run-ios-release`,
   `run-ios-device`) stops, unless `--core-level-reason "text"` says why it may
   go on. An unreachable Web counts too.

To level, take the Web change over or decide against it, then move
`web_commit`. A file that has become equal moves to `shared`.

## Markdown rendering (`parseMarkdown` / `parseInline`)

`src/services/markdown.ts` decides how chat assistant prose is interpreted as
markdown (the Web copy has its own form). The parser is
platform-agnostic — it emits an `MdBlock[]` / `MdInline[]` token tree and never
touches the DOM or RN, so it stays drift-guard clean.

**Escape-first contract.** Leaf `text` / code `value` / link `href` fields are
the RAW source substrings; the parser never emits HTML. Each platform escapes at
render time (desktop wraps every leaf in `escapeHtml` before `innerHTML`; mobile
passes leaves to `<Text>`, which is inert). Link `href`s are pre-filtered to a
safe-scheme allow-list (`http(s)`, `mailto`, relative, anchor); an unsafe URL
(`javascript:`/`data:`) degrades to plain text, so no renderer ever receives a
dangerous href.

**Supported subset** (deliberately not full CommonMark): ATX headings
(`#`–`######`), `**bold**`/`__bold__`, `*italic*`/`_italic_` (underscore is
boundary-only, so `snake_case` is untouched), `` `inline code` ``, ```` ``` ````
fenced code, unordered (`-`,`*`,`+`) + ordered (`1.`/`1)`) lists, thematic
breaks, conservative GFM-style pipe tables, and `[text](href)` links. A link
target may hold balanced parentheses, escaped characters (`\ `, `\(`, `\)`), or
stand in angle brackets with spaces; spaces reach the renderer as `%20`.
Blockquotes, nested lists, images, and HTML passthrough are intentionally
unsupported (rendered literally). A future swap to a full CommonMark library
would replace this file behind the same `parseMarkdown` boundary.

## Daemon child contracts

`ChildAgent`, `ThreadReadRequest`, `ThreadReadResponse`, and `DaemonQuestionAnswer` describe the daemon updates wire contract. `decodeChildAgents` preserves nullable model/objective fields and raw UTC transition timestamps; the inventory reducer uses it without truncating rosters. `decodeThreadRead` validates paged thread responses. `validSpawnObjective` checks the shared one-line, 120-code-point admission boundary.

The daemon and core tests consume `tests/fixtures/daemon_updates_v1.json`; mobile producers and navigation consume the same committed fixture. Thread reads require the viewed parent for operator clients; agent clients derive the parent from their verified seat token.
