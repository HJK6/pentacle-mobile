# Testing

For chat videos run
`npm test -- --runInBand --runTestsByPath tests/chatFilm.test.ts tests/videoBubble.test.tsx`.
On a narrow phone, tap the still of a tall, wide and square film. Each should
open one full screen player with sound. Check that both times, the seek bar,
play and sound controls fit. Rotate turns the picture and controls together
without changing the chat orientation. Seek while paused, close and check
the same message is in place. Tap again and compare the film time. Check
that Close works while loading and recording still stops playback.

For shared chat history and reviews, run
`npm test -- --runInBand threadChatSurface threadRecordScreen sessionScreenEmbedded AssistantHome chatOwnership designAnswerBar`.
The same synthetic socket and disk-backed outbox drive Home, agents and both
thread sources. The journey compares keys, counts and anchor retention, then holds the
receipt and checks one pending row, one dispatch, progress and the saved
echo across list and link entry. The ownership checks reject alternate lists, row
mounts and adapter joins. The delayed receipt tests catch a dropped local row.
Review tests cover changed membership, revisions, custom feedback and replay.
Native scrolling, keyboard placement and installed voice still require device
proof.

For linked Home history, run
`npm test -- --runInBand --runTestsByPath tests/threadRecordScreen.test.tsx -t "registered linked history"`.
The registered session still owns the composer, receipts, unread count and
reading position. Only a verified thread supplies full timeline pages to Chat.
Each successful access check refreshes the loaded interval, even at the same
revision. The first page and subsequent taps extend that interval independently
of the native history cursor. Chat interleaves eligible Home inputs and
publications by time, retaining the service order for ties and matching rows by
source identity. No linked row enters the session store. An invalid read clears
the linked window and any gallery containing withdrawn media. The fixtures use
synthetic service decisions, including a withdrawn grouped answer, and leave
routing unchanged.

The mobile global-voice extension has focused real-owner capture/delivery and
bounded-context coverage in `tests/voiceEverywhere.test.tsx`,
`tests/voiceContext.test.ts`, `tests/voiceControlHosts.test.tsx`,
`tests/voiceComposerJourney.test.tsx` and `tests/voiceStableTarget.test.ts`.
See [voice everywhere](voice_everywhere.md) for portable commands, synthetic
request-frame export and the rendered/native proof that unit tests cannot supply.

From a fresh checkout, run npm ci, copy pentacle.config.example.ts to
pentacle.config.local.ts, then run npm run test:unit and npm run typecheck.
The shared chat core is vendored, so tests need no private repository or daemon.

For iteration, run npx jest --runInBand --runTestsByPath tests/<file>.test.ts.
Keep fixtures synthetic and preserve protocol fields, error messages, author
prefixes and config keys: those values affect behavior even in synthetic data.
The test host configuration uses hosta, hostb, and hostc.

Run `npm test -- --runInBand --runTestsByPath tests/threadRecordScreen.test.tsx`
to exercise the mounted Threads composer with a synthetic socket and an in-memory
filesystem. The suite replaces the outbox instance on restart and keeps the
same manifests. An empty disk models a second device. V2 writes require a
fresh Active or scheduled Deferred thread advertising `append_protocol: composite_v2`.
The server owns the temporary wake and return. Recovery follows
`pending_protocol` independently, including when writes are disabled. A missing
receipt permits a status lookup only. Retry keeps the original ID after a proven
local failure. An explicit refusal preserves the text alongside any newer draft.

The mounted assistant rows in `tests/messageProseGroups.test.tsx` exercise
thread links through native selection and fallback text. Only an exact
`/next/?thread=thr-` path with 32 lowercase hex digits opens the thread
screen. Other destinations keep their existing system link behavior.

`tests/threadChatSurface.test.tsx` checks that a full authorized thread reply
shows its Design preview, retrieves the recorded PNG, and opens the exact
screen from the thread including a finished thread link. The registered Chat
uses the ordinary event path covered on live, history and snapshot ingress by
`tests/mediaBubble.test.tsx`.

The main Threads browser asks for `view: "open_attention"` with context and
overview. The server decides which rows need attention. A reply that echoes
the view may omit an accessible thread. Test cold links and reconnects with
an empty list and fresh authenticated detail and timeline replies. Verify
that Back leaves the list unchanged and that rejected reads hide the draft
without deleting it. An unfiltered reply retains full inventory semantics.
The protected link and account switch checks are in `tests/threadScreen.test.tsx`.

The chat list and open session replay the same synthetic mobile summaries
in `tests/helpers/compositeWorkingTimer.tsx`. A composite's
`working_turn_started_ms` identifies the turn across frames. A new start
resets the displayed time even without an idle frame. Null means idle even
with a stale draft, and an omitted field preserves legacy behavior.

Sent-image recovery is covered by `tests/attachmentFetch.test.ts` and
`tests/composerPhotoSend.test.tsx`. A delivered row can retain a preview URI
after its outbox file or cache has been removed. The resolver checks local
files and retrieves missing images using their durable blob keys. Native image
failure triggers one fallback to the blob path, covering removal between the
file check and decode. Disk cache entries are checked again on later resolution.
The same resolver serves the full-screen viewer. Keep native screenshot and
image-load telemetry proof separate from these filesystem/socket fixture tests.

`tests/summaryFallbackFormatting.test.ts` replays the same captured synthetic
provider-ingestion fixture as the web core/browser regression. Before transcript
backfill, summary bubbles preserve Markdown and code whitespace. Once the matching
event is held, later tool activity or working-state changes cannot append a second
summary bubble. Summary matching uses kind and normalized text; `last_event_at`
describes all activity rather than message identity. An identical repeated message
renders when its own transcript event arrives. Run the matching vendored core
suite with `npm --prefix pentacle-chat-core test`; CI runs it separately because
the root Jest suite excludes core tests.

tests/contracts/assistant_preview_thread_parity.test.ts guards that the Chats-list
preview for the assistant composite equals the thread's last rendered row, and
that a turn-final projection row (an assistant status row, not a published
prose reply) renders as an assistant bubble. It runs under
test:unit with synthetic fixtures; it does not replace a native replay.

Run npm run test:prod-build-guardrails to check the public production-build
environment allowlist, endpoint preflight, bundle fingerprint and baked-endpoint
checks, and sanitized evidence. This test uses synthetic inputs and does not
build or sign an app. The separate host-sigil test runs under test:unit.

npm run validate adds an iOS JavaScript export to TypeScript checking.
Jest covers modeled behavior; it does not certify native builds, device signing,
or live spawn/send journeys. Those require the configured daemon and native
runtime described in [Native builds](PENTACLE_MOBILE_BUILD.md).

Run npm run test:scripts for the node:test suites: every `scripts/*.test.cjs`
plus `test/testtime-jest-reporter.test.cjs` and `test/e2e/native/m1_cfu.test.cjs`,
one file at a time. CI does not run them; they spawn real processes and use
host tools. Prerequisites: node 22, writable temporary space (each suite owns
and removes its directories) and `sim-queue`, through `PENTACLE_SIM_QUEUE_BIN`
or on PATH. Without `sim-queue`, the real-controller case in
`scripts/sim-resource-guard.test.cjs` fails as a setup failure that names it.
The full run took about 15 minutes on a macOS development host (2026-11-03).
While iterating on one script, run node --test scripts/<file>.test.cjs.
One storage case currently fails on main: `storage-lifecycle-seams.test.cjs`
"jointly legacy published evidence can discard scratch and later retire
evidence". A legacy run record has no quiet-start claim, so the gate's
quiet-start-binding check refuses it. Compare any other failure against main
before attributing it to a change.

The explicit installed-client seam entry replays a same-run candidate daemon
capture through the real `pentacleStream` WebSocket callback, history request
handling and shared model. It checks multiline summary/history, ordered live
updates, stable committed identities and reconnect/duplicate delivery. Its
missing/malformed/legacy summary controls are separately labeled synthetic.

```bash
PENTACLE_CLIENT_SEAM_CAPTURE=/path/to/client-seam-wire.json \
PENTACLE_CLIENT_SEAM_CAPTURE_SHA256=CAPTURE_SHA256 \
PENTACLE_CLIENT_SEAM_PRODUCER_SHA=PRODUCER_SHA \
PENTACLE_CLIENT_SEAM_RECEIPT=/path/to/mobile-seam-receipt.json \
npm test -- --runInBand --runTestsByPath test/seams/installedClientSeam.ts --testMatch '**/test/seams/*.ts'
```

The capture comes from Pentacle's existing web gate `installed-client-seam`
scenario. Missing input refuses the run; this explicit entry is outside normal
unit-test discovery. All producer application payloads are retained; only
history RPC request IDs are rebound to the real adapter's receiving request.
Record the capture hash and producer pin with the mobile consumer source,
lockfile and test instrumentation hashes. Use the actual installed build/source
receipt to select an isolated pinned checkout with its locked dependencies;
copy this test instrumentation there without changing its transport/model.
Run candidate and installed versions separately unless their sources are
identical. Replayed model assertions do not prove native rendering, mobile
authentication or native reconnect timing; those retain their runtime gates.

The web harness can connect the real client to an isolated test daemon using the
EXPO_PUBLIC_HARNESS, EXPO_PUBLIC_HARNESS_TOKEN and EXPO_PUBLIC_PENTACLE_WS_URL
environment variables. Its credential must be synthetic and temporary; never
commit it. Native rejection-tracking options are loaded only on native platforms.
Verify a unique assistant response in the rendered chat, and verify actions stay
disabled when the daemon cannot be reached. This browser check does not replace
a signed native build or an iPhone runtime check.

The Summon picker uses configured and discovered host identities. Host labels
need not match the example palette; offline hosts remain visible but disabled.

Public main is the normal development and build source. See [repository workflow](repo_workflow.md) for the mandatory pre-push content/history guard and required CI. Private-data exceptions use immediate reviewed public projection; keep local config out of Git.

The portable synthetic harness gate and retained private inputs are documented in [Public source boundary](public_boundary.md). CI runs the portable Python test directory, excluding diagnostic capture that requires simulator tooling; JavaScript export validation uses the disposable ignored example config.

## Thread media recovery

Run `npx jest --runInBand --runTestsByPath tests/threadRecordScreen.test.tsx tests/threadChatSurface.test.tsx tests/threadSendProtocol.test.ts tests/attachmentUpload.test.ts`. These tests mount the composer with synthetic capture and transport. For both first messages and replies, lose the response, return two unknown status results, refuse the retry and reopen. Confirm one late receipt for the same request with no second upload or new send ID. Verify an initial refusal restores an editable draft.

Existing-thread voice also uses the native capture and durable voice store.
The mounted checks hold the upload and ASR, leave and reopen the thread from
both entry points, and verify the shared voice row becomes the same request-keyed
transcript bubble. They retry a failed upload, recover a lost receipt and reject
an old transcript across an account change. The first-message composer retains
its existing opening flow until a thread is created.

On an authorized device build, verify that the Threads composer can record with the microphone and select a photo from the photo library.

## Which checks for which change

Run the focused loop while iterating; run the partition row(s) your changed surface maps to before asking for review; CI runs the required set on every push. Nothing here waives a row of the [release validation matrix](PENTACLE_MOBILE_BUILD.md#release-validation), the certified gate or the pre-push guard. Budgets are medians measured on the GitHub-hosted runner (CI) and on a qualified macOS development host (local), 2026-11-03.

| Changed surface | Focused loop | Required before review | In CI | Budget |
|---|---|---|---|---|
| `src/**`, `app/**`, `constants/**`, `plugins/**` | `npx jest --runInBand --runTestsByPath tests/<file>…` | `npm run test:unit`, `npm run typecheck` | yes | unit ≈ 170 s CI / ≈ 115 s local; typecheck ≈ 10 s |
| `pentacle-chat-core/**` | `node --import tsx --test pentacle-chat-core/tests/<file>` | `npm --prefix pentacle-chat-core test` and `npm run test:unit` | yes (both) | core ≈ 4 s |
| `test/e2e/tools/**`, `test/e2e/harness/**`, `test/e2e/tests/**` | `PYTHONPATH=test:test/e2e python3 -m pytest -q test/e2e/tests/<file>` | the portable pytest selection (the CI step's command) | yes | ≈ 100 s local |
| `test/e2e/run_scenario.py`, `test/e2e/scenarios/**`, `test/e2e/recorder_preflight.py`, `test/e2e/wire_contract_validator.py` | `PYTHONPATH=test:test/e2e python3 -m pytest -q test/e2e/tests/test_run_scenario.py test/e2e/tests/test_recorder_preflight.py test/e2e/tests/test_native_capture.py` | portable pytest selection, plus one reachable scenario run (`python3 test/e2e/run_scenario.py <name>`) when behavior changes | pytest yes; scenario no | scenario: simulator host, per run |
| `scripts/**` | `node --test scripts/<file>.test.cjs` | `npm run test:scripts` (node:test suites; needs `sim-queue` for one case) | no (host-bound) | recorded at the first measured run |
| Gate-code pinned files (hash list in `scripts/storage-authority.cjs`) | as above | the row above, and the release coordinator decides whether certified gate identity changes | partially | — |
| `ios/**`, `app.config.ts`, `eas.json`, non-dev `package-lock.json` delta, `metro.config.js`, native config plugins | `npm run validate`; `npx jest --runInBand --runTestsByPath tests/hermesRuntimeGuard.test.ts tests/prodBuildGuardrails.test.ts tests/prodBuildHostSigilGuard.test.ts` | `validate` + `test:unit`; full qualification per the release matrix row "Native/toolchain/runtime dependencies" | validate yes; full gate no | validate ≈ 35 s CI |
| Daemon wire transport/model (`src/services/pentacleStream*.ts`, `src/model/**`, chat-core reducers) | `npx jest --runInBand --runTestsByPath tests/services/pentacleStream.test.ts tests/reconnectReplay.test.ts tests/pentacleStreamHistoryResume.test.ts tests/optimisticSendReconnect.test.ts tests/contracts/chat_sync_contracts.test.ts` | the TypeScript row plus the installed-client seam entry with a fresh daemon capture (§ above in this document) | seam: no | focused ≈ 15 s |
| `docs/**`, `*.md` | none | `scripts/check-public-boundary.sh origin/main` | yes | 2 s |
| `.github/workflows/**`, `scripts/hooks/**`, `scripts/check_*` | `python3 scripts/test_check_private_terms.py`, `python3 scripts/test_check_public_residue.py` | the whole CI job once | yes | ≈ 6 min |

Prerequisites: `test:unit` needs node 22, `python3`, `tar` and `pentacle.config.local.ts` (the `pretest:unit` check names what is missing and exits 3); the portable pytest selection needs Python 3.13 with `test/e2e/tools/requirements.txt`; `test:scripts` needs node 22 and `sim-queue` (`PENTACLE_SIM_QUEUE_BIN` or PATH); simulator scenarios and the certified gate keep their documented prerequisites.


## Certified native gate and storage

Select the scoped or full route using the [release validation matrix](PENTACLE_MOBILE_BUILD.md#release-validation). The certification commands below apply when full qualification is required; the USB installation controls apply to both routes.

Use the clean, origin-advertised candidate with the installed storage authority:

```sh
node scripts/storage-cli.cjs gate:certified HEAD /absolute/path/fd-window.json
```

The supported entry builds the child environment, probes dependencies, runs one
fresh 60-sample quiet observation, and carries the opaque native/full handoff
internally. The allocation packet binds the host, candidate, executing gate code,
policy, accepted typed QA receipts, exact green CI and an FD window large enough
for the unchanged combined bound and cleanup. Missing, stale, reused or mismatched
inputs refuse before native preparation. The host singleton and shared `sim-queue`
serialize native work. Candidate and gate
code provenance, native process identity, all fixed simulator cases, finalized
video and owned cleanup must pass. See [public harness contracts](PUBLIC_CERTIFIED_HARNESS.md).

The low-level `gate:native-root` and `gate:full` operations remain for diagnosis
and owned recovery. They enforce the same receipt and journal claim and cannot
produce a new certified result by omitting the supported launch contract. Do not
copy their opaque lock token into shared logs or assemble a separate shell runner.

Pentacle Mobile delivery uses an Apple Development signed Release with an
embedded bundle and an in-place USB `devicectl` install. TestFlight is reserved
for the separate phone product. Full certification, when required, supplies source and retained proof
to the existing release-build handoff; it never queries or installs on a physical
phone. The release packet binds the app hash, source, version/build, operator-device
profile check and first-screen proof before the operator is asked to plug in.
The actual install waits for the FD's named operator Done relay, preserves app
data and Keychain, and stops without retry on lock, authentication or readback
failure. Physical acceptance requires a screenshot of the app UI.

Storage uses the installed fixed layout and rejects caller-selected paths. The
installed authority binds host, UID and generation; journal schema and reference
checks bind each run, container, worktree ticket and scheduler transaction to
that authority. Capacity requires 60 GiB free at start and 40 GiB while running.
The limits are 1 MiB for copied configuration, 64 MiB for state, 12 GiB for scratch
and 2 GiB for evidence. Build cache admission also preserves its measured free
space reserve. Evidence classification and digest checks precede publication.
Dead-owner scratch uses a 24-hour wait; published passing evidence is retained
for 7 days and failed evidence for 30 days. Recovery requires the journal's
exact owned identity and does not confer authority over unrelated resources.

Lifecycle commands use the same CLI: `storage:install`, `storage:update`,
`storage:reseal-authority PROOF_FILE`, `storage:inspect-authority-reseal`,
`storage:restore`, `storage:uninstall`, `storage:register-worktree MAIN_REPO_ID
SPEC_ID LANE_ID` and `storage:retire-worktree TICKET_ID`. The installed LaunchAgent
runs `storage:janitor dry-run` every six hours through `scripts/storage-janitor-scheduled.cjs`;
`storage:janitor apply` is an explicit action. Its nonzero last-exit status in
`launchctl list` means failure. The wrapper keeps the last two runs of stdout and
stderr in `State/logs` (1 MiB per file, 4 MiB total, inside the state budget); a
truncated file carries a marker and stderr ends with an exit marker. `storage:install`
and `storage:update` run only from the dedicated `~/repos/pentacle-mobile-public` checkout
(a fixed path, never caller-selected; `~/repos/pentacle-mobile` is the sealed lane
repository and is not a scheduler root). It must be a plain, non-symlinked clone of the
public `HJK6/pentacle-mobile` origin, clean, and contained in a fetched `origin/main`;
other roots are refused before any change. Prepare it with `git clone`, `npm ci --ignore-scripts`
and `git fetch` before updating. Admission is checked at install/update only; scheduled runs
execute whatever that checkout contains, so keep it clean and on public `main`. The update
is transactional and rolls back to the prior plist.

Explicit device-drift recovery and its separate execution approval are documented in
[Storage authority recovery](STORAGE_AUTHORITY_RESEAL.md). Retained migration history requires a
compatible reviewed updater and executing gate; older closed-layout readers refuse it.

The update's real scheduled dry-run runs while authority is `updating`. Only its
single `candidate_installed` update transaction may use that exception: the
scheduler lock records the original live process start epoch and binds the
transaction before entering `updating`; generation, roots and actual candidate
plist digest must match. The janitor rechecks those bindings at an observe-dead
journal write, and the updater rechecks them when accepting the immutable report
and committing. Ordinary validation and `apply` remain installed-only.

The scheduled plist pins the code identity of the interpreter it names. `renderPlist()` adds a
`SpawnConstraint` (`{cdhash: {$in: [<20-byte CDHash>]}}`) for `process.execPath`; launchd then refuses to spawn
the job from any other executable (`OS_REASON_CODESIGNING`), including for `launchctl kickstart`. The CDHash is the
anchored `CDHash=` line of `codesign -dvvv --arch <native>`, re-proved with `codesign --verify --strict --arch
<native> -R '=cdhash H"…"'`; an unsigned, ambiguous or unsupported executable refuses before any lock, transaction
or State provisioning (`SCHEDULER_SPAWN_CONSTRAINT_UNAVAILABLE:*`). After bootstrap the updater requires the
launchd readback to show exactly one `spawn constraint` block with one (redacted) cdhash element and `has spawn
constraint`; a wrong-typed constraint loads as `partial import` without enforcement and is refused
(`SCHEDULER_SPAWN_CONSTRAINT_UNVERIFIED`). `launchctl print` redacts the hash itself and `kickstart -k` exits 0 even
when the spawn is denied, so the plist digest proves the bytes and the fresh transaction-bound smoke report proves
that the scheduled entry point ran under the verified constraint. The plist digest is specific to the
interpreter. After a Node upgrade, check the pinned keg path, its effective dylibs and the job’s last
exit reason. Removing or changing a required file can break a later spawn. Health can lag a fault by
two intervals (12 hours). An owner-approved update pins the chosen verified interpreter and provides
a fresh smoke receipt. The wrapper reads the current checkout at each spawn. The behavior of a
future login with a managed BTM constraint, including coexistence and precedence, remains unverified.

For a parked-label update, handback requires normal updater exit zero and its complete committed
stdout receipt matching the stored transaction, owned plist and one error-free smoke report. Verify
the installed authority, current loaded job and absence of locks and temporary residue. A failure,
interruption, ambiguous result or failed readback leaves the deployment with the owner. Preserve
the files and command output, including when rollback restored the preimage or a transaction is
already committed. A parked label remains out on a completed rollback. A `launchctl print` that
fails with anything but the missing-service answer is an unknown state: the scheduler refuses to
start, or leaves a rollback incomplete (record `rolling_back`, plist untouched) rather than recording
`restored`. Schema-2 locks require owner disposition.
The opt-in native proofs (`PENTACLE_LAUNCHD_PROOF=1 node --test scripts/storage-scheduler-spawn-constraint.test.cjs`)
use disposable `com.pentacle.mobile.lwcrproof.*` labels only.

An occupied legacy scheduler lock cannot grant this exception. New acquisition
refuses an unavailable process epoch. Recovery of an interrupted version-2 lock
refuses with `SCHEDULER_LOCK_RECOVERY_UNSUPPORTED`; stop and retain the transaction
and preimages for the deployment owner, without takeover or a retry.

The source regression suite is `node scripts/storage-scheduled-janitor.test.cjs`.
Use `node --test --test-name-pattern='actual update CLI'
scripts/storage-scheduled-janitor.test.cjs` for the focused combined path. Its
owned fixture executes the actual update CLI, rendered wrapper and real janitor;
only launchctl and capacity are modelled. It covers genuine report success,
real janitor error/no-report rollback, binding refusals and durable observation/
report-acceptance races. These fixtures prove source behavior, not installed
launchd acceptance.
Admission catches ordinary accidents: a wrong or private root, a plainly dirty tree, an
unmerged commit, a redirected worktree or a remapped origin refspec. It does not detect every
dirty state and does not authenticate the source against an actor running as the same user.
Accepted residuals: edited files hidden by index flags (`assume-unchanged`, `skip-worktree`,
`core.ignoreStat`), untracked files hidden by `.git/info/exclude` or `core.excludesFile`, a
second remote whose fetch refspec rewrites `refs/remotes/origin/main`, and direct edits of
`refs/remotes/origin/main` (only an online `ls-remote` would catch these).
An authorized `launchctl kickstart` can exercise the installed job; inspect its
bound report afterward. The regular `disabled` file in the installed state is
the kill-switch for apply mode. Do not replace lifecycle commands with manual
deletion. Failed-run recovery uses `storage:recover-run RUN_ID` and retains the
same identity and ownership checks.

## Detached storage retirement source tests

Run the hermetic preservation journey and manual-driver guard tests with Node22:

```sh
node --test --test-concurrency=1 scripts/storage-retire-generation.test.cjs scripts/storage-retire-generation-rehearsal.test.cjs
```

The tests copy current scripts into an owned filesystem and use a closed native
boundary preload. They execute the actual utility, ordinary installer, scheduled
wrapper and janitor; the janitor produces the real transaction-bound reports.
Negative and interruption cases require retained bytes and no unintended native
actions. Existing epoch tests still need working real process probes; an emulated
epoch is not equivalent evidence for those tests.

The manual `storage-retire-generation-rehearsal.cjs` driver is deliberately outside
the `.test.cjs` glob. Never run it as part of source validation. Its separately
allocated real-account prerequisites and the unpassed real host/native gates are
in [storage generation recovery](storage-generation-recovery.md).

## Native message text selection

iOS message text uses UIKit selection within one native text view. In an assistant
row, consecutive paragraphs, headings and list items, across the row's blank-line
chunks, form one prose group drawn by one view (`assistantRenderUnits` and
`assistantProseRuns` in the session screen, `proseGroupRuns` in
`MessageSelectableText`), so a selection can be dragged across them. Blocks are
joined by a newline and a list item starts with its shown marker and a tab, so
UIKit's own Copy gives that text. Block spacing, the list indent and the tab stop
are paragraph attributes set from the same styles as the per-block layout. A
code block, preformatted block, table, divider, block quote, edit or command card
ends a group. A UIKit selection does not span those, table cells, controls or
attachments. A selection whose text is unchanged survives appended text.
Android/web keep the existing per-block renderer. Peer-agent and independent
code-copy actions keep their existing behavior.

### Selection across messages (iOS)

One selection can also run from one message into later ones. Taking part are the
native text views with an explicit block id: the user body (not an answered-question
or photo-only row), assistant prose groups, code and preformatted blocks, table cells
(empty ones too), block quotes and fallback text. `rowSelectionBlocks`
(session screen) lists them per row from the same helpers and the same row-kind
function (`transcriptRowKind`) as the renderer; agent bubbles, cards,
tool/thinking/activity rows, timestamps, sender names and attachments are skipped.
Each block view gets its row position, block position and row id
(`MessageSelectableText`), and registers with `SelectionHostView`
(`modules/pentacle-message-text/ios/`), a native view that wraps the transcript
`FlatList` and adds no layout. Ends are stored as row id, block id, positions and a
UTF-16 offset, so an end whose row has left the render window keeps its place.

- Starts: a UIKit handle dragged 28 points or more outside its message is taken over in
  the same touch; or "Select more", first in the UIKit menu of a transcript selection.
- The host draws the highlight in each mounted block, two handles
  (`selection-handle-start`, `selection-handle-end`) above the list and a Copy-only menu,
  hidden while the list scrolls.
- Copy composes plain text in JavaScript from the transcript data (`composeSelectionCopy`,
  `src/utils/selectionCopyText.ts`):
  a tab between cells of one table row, a newline between blocks of one message and a
  blank line between messages; no timestamps or sender names.
- `useTranscriptExtendedSelection` (rules in `selectionClearReason`) clears it when an end's row id, row position, block id,
  block position or the text before its offset changes, and on composer focus; the host
  clears it on a tap outside or a new UIKit selection.
- Telemetry: `chat:message_selection_extended` (both ends, `mounted`, `active`, `phase`)
  and `chat:message_selection_copied` (`rows`, `blocks`, `length`); no message text.

```sh
npm test -- --runTestsByPath tests/rowSelectionBlocks.test.tsx tests/extendedSelection.test.ts tests/useTranscriptExtendedSelection.test.ts tests/harnessSelectionAppend.test.ts --runInBand
```

The Release journey below covers it after the single-message cases: J1 drags the user
message's handle across the timestamp label into the next assistant message (exact
clipboard, no highlight on the label), J1b starts with "Select more" and drags the app
handle, J2 spans three messages (list, code, table), J3 scrolls until the start row is
unmounted, J4 starts in the streaming row while the harness appends to it, and J5 clears
by a tap and by composer focus, then copies a single-message selection. In `--baseline`
the runner stops at J1 (`baseline_cross_message_selection_stops_at_message`), before the
looks; a look baseline for the same fixture is captured by running `look_case` alone on
the unchanged-product build. Not covered by agents: real-device gestures, the software
keyboard's height change and VoiceOver.

Start with the rendered-row and component regressions:

```sh
npm test -- --runTestsByPath tests/app/pentacle/session.test.tsx --runInBand -t 'message text long press'
npm test -- --runTestsByPath tests/messageSelectableText.test.tsx tests/messageProseGroups.test.tsx tests/harnessSelectionAppend.test.ts tests/assistantMarkdown.test.tsx tests/sessionScreenCopy.test.ts tests/composerLayout.test.tsx tests/composerNonBlocking.test.tsx --runInBand
```

The shared Jest mock replaces only the UIKit boundary. It cannot prove native
word recognition, handles, Copy, links, wrapping or scrolling. Added native code
requires the full certified nine-case gate above plus the focused Release journey.

Only a granted allocation owner may prepare/build/install the synthetic simulator
artifact. Use the same `session:text_selection` fixture and runner bytes for the
unchanged-product baseline and candidate. Build with
`EXPO_PUBLIC_SCREENSHOT_HARNESS=1`,
`EXPO_PUBLIC_SCREENSHOT_HARNESS_DEFAULT=session:text_selection`,
`EXPO_PUBLIC_DISABLE_BIOMETRIC_LOCK=1` and `EXPO_PUBLIC_HARNESS=1`; the last flag
installs the existing native telemetry sink for range evidence. The session screen also
needs a synthetic placeholder `EXPO_PUBLIC_HARNESS_TOKEN` (never a real credential);
without one it shows the access-unavailable screen instead of the fixture. These flags belong
only to the isolated fixture build. No live token, Send or provider call is used.
The fixture link uses one owned loopback receiver at `127.0.0.1:17889`; an occupied
port refuses instead of reusing another service.

The runner borrows the existing storage-owner companion. In addition to the
explicit `IDB_COMPANION`, inherit the owner's
`PENTACLE_REPORT_VIEWER_INPUT_CONTEXT` and `SIM_QUEUE_OWNER_VERIFIED_PID`.
The existing context binds device set, UDID, owner PID, companion PID/kernel birth
and socket; every idb invocation receives that exact socket. It must already be
Booted and return a real AX tree. The owner confirms the system "Open in" sheet for the
`pentacle://` scheme once before the runner starts, since `simctl openurl` raises
it on a fresh simulator. Some simulators expose plain native text only as per-line
`StaticText` without the view identifier; the runner then matches text by line and
transcript side and takes the view's identity from the native selection event.
idb receives whole-point coordinates. No discovery, boot, reset, companion launch or
foreign cleanup occurs in this runner. The owner supplies `F2_ARTIFACT_MANIFEST`,
a JSON file binding `source_sha`, `fixture_sha256`, `config_sha256`,
`app_binary_sha256` and `embedded_bundle_sha256` from the exact built/installed app.

```sh
IDB_COMPANION="$F2_IDB_COMPANION" python3 test/e2e/message_text_selection.py   --device-set "$SIM_DEVICE_SET" --udid "$SIM_UDID"   --bundle-id "$F2_BUNDLE_ID" --source-sha "$CANDIDATE_SHA"   --output "$F2_EVIDENCE_DIR"
```

Use `--baseline` for unchanged product plus the identical fixture/harness delta:
expected exit 1, `PRODUCT_FAIL` (`baseline_cross_block_selection_stops_at_block`),
with a clipboard holding none of the bullet text after a drag from a paragraph into
the list below it. It also records the streaming step and the block-look captures.
Candidate exit 0 requires exact `silver`, then `silver amber`, Unicode
UTF-16 and multiline subranges, two native handles, the cross-block copy (paragraph
into the second bullet, exact text with newlines, markers and tabs, one native
view), a selection kept while the harness appends to its row (the screenshot
harness appends once a selection is made in that row; no socket), the block-look
captures in Cosmic, Dark and Light, link routing/linked selection, scrolling,
attachment viewing and a retained unsent draft. The code-scroll check requires the plain assistant
message to display its fenced source and reveal `END_CODE_MARKER` after scrolling.
On the iOS 27.0 and 26.5 simulators, long-pressing a word inside a link can
select nothing. Only this known outcome is recorded in `known_failures`
(`spec_pentacle_mobile__link_long_press_selection_simulator_2026_12`).

Compare the block-look captures of a baseline and a candidate run (source only):

```sh
python3 test/e2e/message_text_selection.py --compare-looks /baseline/look.json /candidate/look.json /absolute/new/look-compare.json
```

Apple Vision recognises one anchor word per block; the top of the AX line frame
holding that word is its vertical position (recognised boxes alone jitter by up to
2.4 points between themes on an identical layout). Each gap between consecutive
blocks must be within 1 point, except the gap after an ordered item whose marker
wrapped onto a second line in the baseline (today's 14-point column wraps the
period of `1.`; the prose group keeps it on one line). Each list marker's ink, left
and top relative to its line, must be within 2.5 points (it now sits on the text
baseline), and item text and the wrapped line's start within 1 point, read from the
pixels with ffmpeg. The captures are kept for a visual review of fonts, colours,
markers and the hanging indent. Coordinates use the actual AX/screenshot scale, and
idb performs every press/handle drag. No selection or copy is set programmatically.
Python, Node, Swift/Vision, idb, simctl, ffprobe and ffmpeg must be installed before entry.

`--preflight-only` performs no fixture/clipboard/gesture mutation. With
`IDB_COMPANION` omitted it must exit 2 as `HARNESS_ERROR` before any native command;
verify `commands=[]` in result.json. Missing/stale/mismatched context or a degenerate
AX tree also refuses. Those failures are harness errors and cannot be baseline RED.
Each invocation needs a new output directory. Retain result.json, command exits,
AX, PNG/Vision frames, PID-bound range telemetry, finalized video and file hashes.
The runner reports its owned app/recorder/log cleanup counts; the allocation owner
then stops its own companion and shuts down only its allocated simulator.


Source-only oracle controls (no simulator commands):

```sh
python3 test/e2e/message_text_selection.py --check-oracles /absolute/new/output
```

These reject an unchanged transcript even if unrelated pixels change, accept a
moved-row control and retain partial diagnostics from a real owned command timeout.
`SOURCE_CONTROLS_PASS` is never native acceptance. Native vertical scrolling requires
real AX row movement/visible-row changes. Draft readbacks follow all scrolling and
an observed same-row rerender. That rerender uses the allocated simulator's existing
`simctl ui content_size` setting to exercise RN fontScale and native measurement;
the runner retains/restores the exact per-device preimage in finally. It changes no
host or physical-device preference and still requires the explicit native window.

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

## Advertised provider visibility and committed pending sends

Run `npx jest --runInBand --runTestsByPath tests/summonProviderVisibility.test.tsx tests/summonModelPickerFilter.test.tsx tests/spawnCatalogAvailableModels.test.ts tests/committedPendingSend.test.tsx` for the affected picker and actual transport/reducer/transcript paths.

Run `npx jest --runInBand --runTestsByPath tests/accountStatus.test.ts tests/summonAccountPicker.test.tsx tests/spawnIntent.test.ts tests/localConfig.test.ts tests/appConfigVersion.test.ts tests/pentacleStream.spawnDiagnostics.test.ts` for the New chat account choice (see [Native builds](PENTACLE_MOBILE_BUILD.md#new-chat-account-choice)). The `spawn_controls` wire-contract case accepts a spawn request with or without `account` and, when its fixture names an account, requires the request to match it.

A present `available_models` map is exhaustive: omitted providers stay hidden,
unsupported additions are ignored, and an empty supported set disables Start.
An absent map retains the legacy full supported catalog. Open-sheet refreshes
revalidate provider/model/effort choices; explicit and handoff resolution keeps
the unchanged full catalog.

`committed_pending_proof` is accepted with proof pending, even without a
compatibility `state` field. Verify Sending without Failed or Retry, original
identities, no resend after timers/reconnect, matching late receipt/USER
convergence, and terminal/identity controls. Voice retains its existing route.

## Direct-child history harness navigation

The `nexus_agents_history_questions` scenario is registered with
`test/e2e/run_scenario.py`. Its synthetic parent has role `nexus`, and it
requires the product's `nexus_agents_roster_rendered` and
`nexus_agents_history_rendered` telemetry plus the durable free-text answer.
Prepare the existing scripted mock daemon and fixture injector before running
it, and bind the runner to the owned simulator and installed harness bundle.
The existing-chat harness forwards only `openStatus`, `agentHistory` and
`agentHistoryGeneration` to the session route. Ordinary opens keep their bare
route and shared paint/navigation coordination.

Run the navigation regressions with `npx jest --runInBand --runTestsByPath
tests/services/harnessOpenExistingChat.test.ts tests/services/chatOpenNavigation.test.ts`.
Run the oracle replay and missing-evidence controls with
`python3 -m pytest -q test/e2e/tests/test_nexus_history_contract.py`.
These offline checks do not replace the recorded native scenario.

The history oracle waits for the fixture's content-bearing page, since the
modal first reports empty rows while fetching. Free-text answer dispatch and
roster rendering are independent harness actions; the answer may dispatch
before the roster opens. Both must be observed in the same bound native run.

### Broad synthetic M1 driver

The existing `nexus_agents_history_questions` native entry has an opt-in broad
mock journey. Prepare an owned scripted mock and injector with
`test/e2e/fixtures/scripted_daemon/m1_broad_questions.json`, then run the
canonical script-path entry with `M1_BROAD=1` and `M1_MOCK_WS_URL` set to that
owned numeric-loopback `ws://` endpoint in the scenario env file. Bind the
simulator and harness bundle using the existing gate producer and resource
guard; the IDB companion must resolve that same device set. Grant the simulator
microphone permission before the journey, which starts and discards an owned
synthetic recording. The mock endpoint, injector and native resources remain
the caller's responsibility and must be cleaned up by the owner.

The driver uses actual accessibility frames and gestures for the ninth roster
row, history paging, both exits and question surfaces; the mock observer checks
exact question dispatches. It checks no-card and non-Nexus controls and two
turns around a mock-initiated reconnect. It does not prove real delivery,
configured targets, a physical phone or release readiness. Run its offline
controls with `python3 -m pytest -q test/e2e/tests/test_m1_*` alongside the
existing M1, scripted and mock suites. Native acceptance requires a separately
admitted execution window and a complete result and cleanup receipt.

After M1 taps, the driver resolves the accessibility application PID against
the bound simulator's launchctl jobs. A different or indeterminate foreground
is a `SETUP_FAIL` with `system_ui_interception`, the observed bundle and the
recording-relative timestamp; a missing expected state with the app confirmed
foreground remains a `FAIL`. A system banner can cover the app while its AX
root remains visible, so this post-tap check cannot prevent the first intercepted
tap. No Apple Intelligence notification suppression is enabled without a
verified simulator-specific setting.

## Answer fallback reconciliation

`mock_answer_fallback_reconcile` holds the summary-only, resolved-notification
and durable-echo states behind native rendering acknowledgements. Its fixture
uses only synthetic records. Start the existing loopback mock daemon, seed the
scenario's summary with `seed_summary(config)`, then invoke
`python3 test/e2e/run_scenario.py mock_answer_fallback_reconcile --env-file
<owned-env> --runs-dir <fresh-output>` with an installed harness app and the
exact owned simulator/device-set binding. The environment file must include
`ws_url=ws://127.0.0.1:<mock-port>`. The scenario releases the resolved record
only after the fallback mounts, and releases the echo only after the durable
row mounts. It requires all three stages, one assembled row throughout, no
pending/queued state, retained answer text, three screenshots and continuous
runner video. Missing middle-state evidence fails with the echo withheld.

Run the selector-to-screen transitions and identity controls with
`npx jest --runInBand --runTestsByPath tests/sessionScreenAnswerAssembly.test.ts`.
Run the native-oracle controls with
`python3 -m pytest -q test/e2e/tests/test_answer_fallback_native_oracle.py`.
The fallback keeps the interpreter's notification identity; cached rows compare
that identity so equal text from a later notification remains a separate answer.

## Threads list responsiveness

The assistant Sessions drawer and its native load probe have been retired. The
loopback mock daemon seeds session events but does not implement the thread
ledger list protocol required for a valid Threads list witness. Exercise opening
Threads during normal load during the phone build walk. A certified synthetic
Threads load probe requires thread-ledger fixture support.

The separate [configured M1 roster/history harness](configured_m1_harness.md)
uses explicit owned identities, an in-memory mobile credential and a bounded
authenticated observer. Its offline controls do not grant runtime access or
qualify a real configured native journey.

## Durable outbox and server-owned mobile sends

Run the focused P2 transport checks before the unit gate:

```sh
npm test -- --runInBand --runTestsByPath tests/outboxStore.test.ts tests/answerOutbox.test.ts tests/photoCommittedSend.test.ts tests/voiceServerOwned.test.ts tests/voiceDelivery.test.ts tests/voiceUpload.test.ts tests/voiceAnswersWire.test.ts
```

Text, exact prompt answers, keyed legacy answers, notification resolves and photo
messages persist in Documents before their first wire attempt. Drafts persist per
stream. Entries share voice's endpoint/credential scope: another scope's entries
remain held, with the existing discard-held action. Text older than 30 minutes
requires explicit Retry. Photo admission counts retained bytes across every scope,
including interrupted staging; the limits are 20 MiB per message and 64 MiB total.
A refused Send keeps the draft and source photos. Backup exclusion of the outbox
Documents root remains an explicit P3 native setup dependency.

Photo request IDs start with `photo-` and never enter generic reconnect replay.
Their worker owns commit, per-image upload checkpoints and receipt reconciliation.
With `outbound_commit_v1`, commit precedes image bytes and no client send follows
the final ACK. Voice persists its text-free identity and frozen answer metadata
before init, uploads images first, and carries the same mandate on every audio
init. An acknowledged mandate finishes on the daemon after upload. While the app
is enabled, `server_owned` polls operation/receipt evidence; only landed proof
removes retained assets. A terminal mandate failure permits the ordinary client
path with the same identity; only `not_landed` permits request rotation. An
in-flight cancel keeps the local unit in Checking delivery. An in-flight image
row offers only an icon-only close control, and no discard asks for confirmation:
an uncommitted send is removed at once; a committed one asks the daemon to cancel
and is removed on `cancelled` or `no_mandate`, otherwise it stays, queues the
receipt query and resolves to Sent. While the transport is not ready a committed
send shows no control. `tests/noLocalCopyWording.test.ts` keeps the old wording out.

The Jest transport fixture replaces the daemon peer and filesystem/native
boundaries. It does not prove suspension, native recording, a physical phone,
configured Release delivery or background file transfer. P2 requires separately
allocated configured Release simulator journeys against an isolated real daemon:
upload-then-background, kill/relaunch, cancel, restart, old-daemon compatibility,
ASR failure, text/photo interruption, exact answers, voice with images and frozen
voice answers. Retain per-path baseline/source qualification and raw failures.
P3 owns transfer while JS is suspended and locked-device file/credential proof.

## Pinned daemon compatibility

The `daemon-pinned` CI job runs the mobile transport against the daemon commit
in `config/pentacle-daemon-pin.json`. To update the daemon, change the full
commit in that file in its own PR; review the pinned journey before merging.
The runner is restricted to GitHub Actions and creates disposable daemon state.

### Thread lane colors

The Threads tab resolves the contextual filing of the selected thread against
current authorized lane inventory. Header and overview marks use the pinned
palette, darkened for the light theme. All conversation and list backgrounds
use the standard theme ink.
The bundled `src/services/lane_hues.json` is a byte-identical copy of the
public Pentacle `pentacle-chat-core/lane_hues.json` at
`fd82c3be56203367d65c20a54d065224a8847d39`, version 1. Its SHA-256 is
`ddb7671dd5e6b16592dfa63a359adc23b0a7d1dfa0a26c04ffbaa485eaa78ca5`.
Refresh that pin and the parity assertion together if the palette changes.

A per-connection filing read state keeps the highest valid safe-integer
sequence for each thread. Overview and contextual show are independently
ordered. A newer overview neutralizes a stale detail until a current show
catches up. Equal sequences with different lane identities remain neutral
until verified. Contradictory identities from one read source stay neutral
until a greater sequence arrives. Lost inventory, invalid filing, revoked reads and scope
changes neutralize the mark color. The regular selected-thread refresh also rereads the
browse overview; it leaves the existing transcript and send binding mounted.

Run `npx jest --runInBand --runTestsByPath tests/threadLaneColors.test.ts
 tests/sessionScreenEmbedded.test.tsx tests/threadChatSurface.test.tsx
 tests/threadRecordScreen.test.tsx tests/threadLayout.test.tsx` (one line)
for palette parity, mounted tab and link journeys, standard conversation backgrounds, colored marks, read ordering, contrast,
draft and reading anchor retention, standalone and Home controls, and the
existing transport/recovery checks. Native color pixels and the configured
Release journey require simulator or device evidence separately.

## Ordinary thread status navigation

The frozen status read fixtures in `tests/fixtures/thread-status/` cover current,
older, decisions-only, empty and unknown-freshness replies. The synthetic socket
captures also cover exact full voice sources, native receipt and event
identities, milestone pairing, contextual question reads and retained review
identity. The operator label in the synthetic frozen examples is localized to a
generic agent label for the public test fixture; their wire structure and
identities are preserved.

Run the focused mounted and wire tests with:

```sh
npx jest --runInBand --runTestsByPath tests/threadStatus.test.ts tests/threadStatusState.test.tsx tests/threadFixtureBrowser.test.tsx tests/threadChatSurface.test.tsx tests/sessionScreenEmbedded.test.tsx tests/threadRecordScreen.test.tsx tests/questions/QuestionDeckCard.test.tsx
```

The `late thread facts` cases in `threadChatSurface.test.tsx` hold history and
Status independently. After authorization both requests can run together.
The composer stays usable while the first list waits up to 250 ms from message
readiness. Back can reuse the last successful status in the same reader,
connection, thread and binding. The harness traces `thread_status_first_read`
(duration_ms) and `thread_status_list_ready` (wait_ms) for this journey.

Above newest, compare all mounted notes and their layout inputs. Status and
source jumps keep using live records. Chat updates same-source check states,
holds measured space without old actions for moved or removed facts, and
rebuilds from current records when momentum settles at newest. Verify the held
heights survive an off-page source visit and Back. Moving or removing a check
retires its current source jump, while an Event Log visit keeps its historical
source. Refusal drops the held display.
The mounted tests exercise layout inputs and synthetic heights. On the phone,
compare the IDs and text coordinates of every visible note before and after
the response at normal and large text. Check the middle even when the lowest
message stays fixed. Repeat at newest with a new reply.

The portable scripted-daemon and oracle controls run through
`PYTHONPATH=test:test/e2e python3 -m pytest -q test/e2e/tests/test_thread_status_navigation.py test/e2e/tests/test_mock_v2_daemon.py`.

For native acceptance, use an installed harness and its owned simulator binding.
Start the loopback scripted daemon without a credential registry and set
`ws_url=ws://127.0.0.1:<mock-port>` in the owned scenario env. Run
`python3 test/e2e/run_scenario.py thread_status_navigation --env-file <owned-env> --runs-dir <fresh-output>`.
The runner supplies a fresh synthetic operator envelope in the existing
memory-only launch parameter. Both real ordinary detail routes use the fixture
daemon; the scenario verifies exact loaded input and reply landings, an
unloaded ordinary anchor read, Back to the captured panel row and offset,
retained drafts, accessibility snapshots and screenshots.

Release acceptance also requires the deployed exact retained Design manifest
with board membership, matched wire replies, and a configured installed-device
walk through both ordinary thread detail paths.
