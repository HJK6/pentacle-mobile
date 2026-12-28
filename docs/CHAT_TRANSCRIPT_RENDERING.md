# Chat Transcript Rendering Contract

This contract defines how the focused session screen renders normalized Claude
and Codex events. It describes public UI behavior and synthetic examples; the
transport adapter remains responsible for removing provider-specific noise.

## Thread photos and voice

Threads uses the same composer and message rows as Chat. The list advertises media for a first message and the current thread advertises it for a reply. Both require `thread_media_v1`. The thread request owns the uploaded photo references or the voice transcript and measured duration. The composer never forwards a thread submission to a session.

Render media from full, available operator input rows. A local pending row yields to history with the same request ID. A preview or unavailable source cannot supply a gallery image. A refusal on an uncertain retry keeps the original request pending until its receipt arrives.

## Voice message continuity

A retained recording shows its waveform until the row has a nonempty transcript.
Local transcription can supply the words before a thread save completes. The
same row keeps its sending or recovery controls until delivery is resolved.
A textless server receipt still has its mic and duration while awaiting the echo.

Thread inputs use their request ID throughout. A session records the exact
optimistic ID against the recording's original row ID for the life of that
row in the current chat and account. Only IDs are retained for this mapping.
Two recordings with identical words keep separate rows.

The `voice row continuity` cases in `tests/threadRecordScreen.test.tsx` inspect
the mounted list key, waveform and words at each React commit. The cases in
`tests/voiceSendVisibility.test.ts` cover repeated server status updates.
Set `SHOW_VOICE_ROW_FRAMES=1` for synthetic traces.

## Tool invocation cards

Bash, Read, Edit, Write, Grep, Glob, Agent, and TodoWrite invocations render as
a `ToolInvocationCard`:

- bold accent tool name in monospace;
- parsed arguments in smaller muted monospace text;
- Bash bodies limited to two lines;
- other tool bodies limited to six lines;
- no leading decoration that is not part of the card design.

Only events from the provider branch that supports this card should use it.
Legacy Codex rows continue through their existing assistant-block parser. JSONL
`TOOL_USE` rows route directly to the card; legacy command-like activity rows
may route there when they match `ToolName(args)`.

## Tool results

Tool results render as a one-line nested preview by default. Empty or
whitespace-only results render nothing. A successful Read result may be hidden
when the parent card already names the file. Other summaries are:

- Write → `Wrote N lines to <relative-path>`;
- Edit → `Added X lines`, `Removed Y lines`, both, or `Updated file`;
- a background Bash start → `Running in the background`;
- a not-read error → `File must be read first`;
- anything else → a bounded first line with a `… +N lines` tail.

The source text is never allowed to leak provider-specific XML error markup.
The interpreter marks file results as `activity:code-block` and other results
as `activity:tool-output`; a hidden code result remains available in reducer
state for replay and accessibility decisions.

## Tool batch summaries

An enriched span may render as `activity:tool-batch`, for example:
`Searched for 1 pattern, read 3 files, listed 2 directories`. The row is plain
indented text without a second result glyph. When a visible summary contains a
tool-use id, the selector suppresses the paired invocation/result rows only in
the view. The reducer keeps all source events.

## Transcript derivation and cache invalidation

`selectSessionDetail` is the render-path selector. It may reuse transcript item
objects whose visible content is unchanged, but it must return a new detail
object whenever the open stream's rendered content changes.

The reducer owns invalidation:

- `eventContentVersionByStream[streamId]` increments on append;
- progressive same-sequence updates use `mergeProgressiveUpdate` and create a
  new event on a valid prefix extension;
- snapshot replacement bumps the version when its content fingerprint changes;
- stream removal deletes the version entry.

Events are immutable after insertion. Development and test builds may freeze
them; production builds may skip freezing for cost. A content change always
uses a fresh event object or a replacement array, never in-place mutation.

## Text cleanup and activity pills

`stripClaudeExpandHint` removes only end-of-line `(ctrl+o to expand)` and
`(↓ to manage)` affordances. Mid-text occurrences remain intact. The cleanup
is applied consistently in the interpreter, fallback path, and renderer.

`activity:*` rows render as a title/detail pill without a global leading dot.
Only the latest `activity:thinking` row in the visible window uses an animated
spinner; historical thinking rows use a static glyph.

## Structured question answers

A USER row containing the builder's `Answering your question(s):` sentinel is
parsed into an `AnswerBubble`. It shows the question label, selected option
labels (bulleted for multiple selections), and an optional note. Parsing is
primary and uniform for optimistic, live, and history rows; malformed or
ordinary text falls back to a normal user bubble. The on-wire text is not
changed, so copy still returns the raw answer grammar.

An answer keeps the position and timestamp of its matching transcript receipt, even when a resolved-notification projection replaces that receipt during deduplication. If the receipt is outside the loaded window, immutable `resolved_at` or `resolution.at` orders the answer among real event timestamps. Later notification `updated_at` values never move it. Local answers capture submission time once. Legacy untimed records retain their original question anchor when available.

Complete multi-question coverage is still required before suppressing the echoed answer. Partial coverage preserves the echo so no child answer disappears, and each replacement projection is inserted once. Tests cover plaintext answer receipts, later arrivals, and reopening without the receipt in the loaded window.

## Peer messages

Messages marked as trusted peer input render as a collapsed `bubble:agent` card
with a sender label and one-line preview. Tapping expands the body and
long-pressing copies it. The operator's own USER events remain user bubbles.
Malformed protocol payloads and daemon housekeeping stay hidden.

## Working dock

The screen subscribes to `state.workingByStream[streamId] ?? IDLE_TURN` and
derives the local signal as:

```ts
const isWorking = turn.phase === 'pending' || turn.phase === 'working';
const showWorking = Boolean(session?.working) || isWorking;
```

`showWorking` controls the header status and dock visibility. The composer lock
uses only `turn.phase !== 'idle'`, so a stale remote flag cannot wedge input.

The elapsed timer prefers an authoritative `working.state.elapsed_ms`, anchored
once per fresh snapshot, and falls back to `turn.firstServerEventAt`. The dock
may append token direction, shell counts, and a bounded task summary. It uses a
spinner for active work and never re-anchors on every render.

## Tables and code

Markdown tables, box-drawing tables, and code blocks render through one
horizontal `ScrollView` containing one monospace `Text` node with embedded
newlines. `normalizePipeTable` pads pipe-table cells to stable widths and keeps
non-table preformatted text byte-identical.

## Pair propagation

The selector propagates `tool_input` from a `TOOL_USE` to a paired
`TOOL_RESULT` by `tool_use_id`. The normalizer carries a relative working
directory when available so file summaries can display relative paths.

## Preferences and tests

Tool actions and turn duration are render-layer preferences. Their source events
remain available for turn-end detection. Tests should cover tool cards/results,
batch suppression, immutable event updates, answer parsing/order, working dock
timers, and the distinction between a rendered assistant row and a received
transport event.

The following are intentionally outside this contract: tap-to-expand hidden
results and provider-specific restyling beyond the documented display rules.

## Times in the device zone

Every time the transcript shows is in the phone's own zone; there is no zone
setting. Clocks, relative labels and the answer clock format with the device
default. UTC times written in message prose (`18:30 UTC`, `18:30Z`,
`2026-12-14T18:30:00Z`) are shown in the device zone by the vendored chat-core
`localizeUtcInText`, resolved against the message's own timestamp. A written
month-name date and its UTC clock are one instant, and the whole phrase is
rewritten with its date (`Dec 15 at 02:00 UTC` reads `Dec 14, 8:00 PM CST` in
Chicago); the accepted shapes and the forms left as written are listed in
pentacle `docs/desktop_chat_ui_shared_core.md`. An undated range whose last end carries the marker converts both ends on the same day rule a single bare clock uses (`15:00–16:00Z`, `16:25-17:45 UTC`, `15:00 to 16:00 UTC`, `15:00Z-16:00Z`), with the same guards; the end carries a date only when its device-zone day differs from the start's. A marked clock whose far end is a bare clock (`15:00Z – 16:00`) is left as written; one followed by any other number (`12:00Z – 79%`) converts.

`assistantRenderUnits(text, timestamp)` converts the text nodes of prose groups
(paragraphs, headings, list items and `>` lines drawn as prose), and the user
bubble converts its body, where a full date and time near any day word stays as
written (`dayWordBlocks`). Markup splits a line into nodes, so each text node
is converted with the line's earlier text in front of it (`localizeInlineNodes`),
so a time split from its date by markup (`Dec 15 at **02:00 UTC**`) is never
converted against the message date; it stays as written because the date's own
node is not rewritten, while `**Dec 15 at 02:00 UTC**` converts.

The chat-list row preview (also used by the assistant drawer)
uses the same converter: the preview converts the latest
message's markdown before it is flattened, so code spans keep UTC, resolved
against the chat's latest event time, with the user bubble's day-word rule
unless the agent spoke last. The Threads list preview converts only full dates and
times (`datedOnly`), against the row's last visible time. A question row built from its
notification resolves against the
notification's `created_at`. Question cards use this same converter and no
converter of their own: `durableQuestionCardModel` passes the card's title, body,
block text, deadline, and option labels and descriptions through
`localizeUtcInText` with the notification's `created_at` (the typed card is
converted after `parseQuestionCard` has checked its limits, by the vendored
`questionCardTime.ts`, which only finds those texts), and the Later list row and
the synthesized question chat row convert their titles; an option's `value`, a
link's `url` and everything sent stay as delivered (Later quotes the title as the agent wrote it, `asked_header`). A question's model is built once per notification object and device zone and reused by the Chats list, the deck and the other question surfaces until either changes. A parity test pins that a card
text and the same text in chat convert identically in two zones. Inline code, links, code and preformatted blocks,
tables, transcript cards and tool rows keep what was written, as does a row without a
timestamp. Selection blocks use the same converted text, so offsets from the
native views stay aligned; a partial selection copies the converted time, while
whole-message copy and Copy conversation keep the original UTC text.

Push notifications convert on the phone when they arrive. The iOS Notification
Service Extension (`plugins/withNotificationServiceExtension.js`, added at
prebuild) runs the same vendored `utcProse.ts`, built into `utcProse.js` for
JavaScriptCore, on the title, subtitle and body, resolved against the arrival
time. Senders opt in with `mutableContent: true` on the Expo push; a push without
it, or any failure in the extension, shows the text as sent. Simulated pushes
(`xcrun simctl push`) do not run service extensions, so prove it with a real push
to a device.

On iOS, the message text module forwards the system time zone change notification.
While chat views are mounted they share one listener. That signal and the stream's
return to the foreground both check the zone with a fresh Intl formatter. A changed
identifier refreshes open transcript rows, answer clocks, selection text, the Chats
and Threads lists and the assistant drawer. Session details include the zone in their cache
signature, so a previously visited chat also refreshes on its next selection.
An unchanged zone preserves cached rows. A selection whose endpoints no longer
match the text is cleared before we accept another copy.

The simulator check changes the zone in one Hermes process and injects the change
and activation signals. It covers the mounted React row with a test renderer and
the shared model. Automatic delivery of a real system change on a phone remains
unverified.

## Promise check-ins

Keep the published next update in history. Show **Overdue** only on the
outstanding publication in its own conversation. The service clock decides.
Refresh on reconnect and discard readings from a previous credential, socket
or thread. A new check-in moves the marker to the latest update when it falls
due. A result clears the marker without removing the original words. When the
service refuses the read as unavailable, ask again only after the connection or
the shown publications change.

For installed checks use the candidate daemon's isolated promise fixture and
the companion runner in Pentacle at `test/e2e/lib/thread_promises_mobile.py`.
Use a dedicated simulator paired to the disposable daemon. Supply its IANA
zone with `--time-zone`. The runner checks the installed build, the restricted
client refusal, a fresh connection and handoff receipts. The Maestro flow
matches the publication card, unique body, localized check-in and marker.
Retain screenshots with the simulator runtime and both source revisions.
Physical observation is tracked separately.
