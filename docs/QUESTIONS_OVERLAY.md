# Questions card and overlay

The Assistant header `?` toggles the embedded `QuestionDeckCard` as the newest transcript item directly above the composer. It shows only the pending count and has no selected styling. When a question is snoozed, the header button opens the Questions screen, which includes the Later group.

The card shares the page body, dots, footer, draft model and submission function with the `/pentacle/questions` overlay, retained for notification deep links and other callers: every open durable question
(the assistant's and every session's) one per page, with partial submit. It replaces the Unified tab's
question drawer as the place to answer across sessions. Shared route, selector and answer contracts
live in [assistant_home_contracts.md](assistant_home_contracts.md); this page records what the overlay does.

## Embedded card

Approved design: `mobile/Pentacle Questions Embedded.html`, version 11, frames 01–02.
A previously unseen deck key shows the card on its first unseen page. Close hides it until
another unseen key arrives or the header `?` is tapped. The shown flag and seen keys (every
pending key, plus the last 500 settled ones) are stored on the device per card (Assistant and
each lane), so a closed card stays closed after a relaunch; the card makes no deck decision until
that record has loaded. Hiding preserves drafts, errors and pending submissions, which stay
process-local.
A final submission keeps its page pinned until settlement. The card leaves only when the
effective deck is empty, no submission is pending and no legacy error banner is held.
The banner retains See chat recovery and Dismiss. The embedded header omits mic and See chat;
the Assistant header mic remains ordinary talk-to-assistant voice.

A source lane lead match takes precedence over an inline member seat match. A matched lane
uses its lane icon in the question accent ring. With no match, complete inventories and the
assistant resolve to none; capped member/seat data resolves to unknown. Both fall back to
SourceMark without extra fetching. Other session transcripts do not embed this card.

## Later

A durable card offers **Later** when the daemon includes `snoozed_until`.
Presets run from one hour to 30 days. **Something else** sends a message to
the assistant chat and confirms delivery there; a secret entry card does not offer it. Snoozed questions are absent
from pending counts and inline cards. The Questions screen shows them under
**Later · N**, with their local return time, **Bring back now** and the usual
answer actions. A recorded snooze clears that card's presentation history so
its return can present it again after an app relaunch.

## Files

| Path | Role |
| --- | --- |
| `app/pentacle/questions.tsx` | Route. Reads `notificationId?`, sets `presentation: 'transparentModal'`, renders `QuestionsScreen` with the route's navigation (the live-take removal guard). |
| `src/components/questions/questionSelectors.ts` | `selectQuestionDeck`, `selectPendingQuestionCount`, `QuestionDeckEntry`. |
| `src/components/questions/submitDeckAnswers.ts` | `submitDeckAnswers`, `sendableKeys`: serial send orchestration over `submitQuestionSubmission`. |
| `src/components/questions/useAnswerSend.ts` | `useAnswerSend`: one entry's answer sent alone, shared by a typed card's footer and Design's answer bar. |
| `src/components/questions/designAnswerReturn.ts` | Closes the questions screen emptied by an answer sent from Design's bar. |
| `src/components/questions/QuestionDeckCard.tsx` | Shared page body, dots, footer and errors, hosted by the transcript or overlay. |
| `src/components/questions/QuestionsScreen.tsx` | Notification overlay wrapper, retaining its voice controls and See chat header. |
| `src/components/questions/questionCardStore.ts` | Stored visibility and seen keys; process-local page, drafts, errors and in-flight pinned deck. |
| `src/components/questions/questionSourceLane.ts` | Bounded lead/inline-seat lane lookup, with none/unknown SourceMark fallback. |
| `src/components/questions/SourceMark.tsx`, `DeckDots.tsx` | Source ring and the per-question-accent dots. |
| `src/components/questions/index.ts` | Re-exports; P3 imports `selectPendingQuestionCount` from here. |
| `src/components/questions/typed/` | Typed cards (kind line, blocks, options, footers, Later, review): see [QUESTION_CARD_TYPES.md](QUESTION_CARD_TYPES.md). |
| `tests/questions/*` | Selector, submit and screen tests (`fixtures.ts` builds the shared synthetic state). |
| `test/e2e/scenarios/mock_questions_overlay_partial_submit.py` + `fixtures/scripted_daemon/questions_overlay_partial_submit.json` | Simulator scenario (3 questions, answer one). |

## Deck (C1) and count (C2)

`selectQuestionDeck(state)` walks `selectSmartChatList(state)` in its order (the assistant included), each
chat's `openQuestions` in order, each action's `mobileQuestionItems(questionForAction(action))` in
order. One item is one page, keyed `${action.id}:${itemIndex}` (the Chats `QuestionPanel` key).
A durable item is dropped when

- its `{notificationId, questionId}` is in `selectOptimisticQuestionAnswerIdentities(state)`
  (Chats hides a multi-item notification only once every item is covered), or
- the notification marks it answered: its raw `question.questions[i]` has a `state` that is present
  and not `open`, or a non-null `answer` (the window after a partial answer is acknowledged and the
  optimistic identity clears while the notification stays open).

`selectPendingQuestionCount(state)` is `selectQuestionDeck(state).length`, which is the contracts v1.5 count (rule unchanged since v1.4)
formula in the contracts. Both are pure functions of state. The deck keeps its array reference while
its content is unchanged (the Chats list rebuilds rows, and legacy actions, on every call), so it is a
safe store selector. Opening, closing or paging never changes the count.

`QuestionDeckEntry` carries `key`, `streamId`, `isAssistant` (`streamId === ASSISTANT_STREAM_ID`),
`machineLabel`, `machineName`, `sessionTitle`, `accent` (assistant = `#3dff66`, else the machine accent),
`action`, `itemIndex`, `question`, `questionId` (durable resolver id; `null` for legacy; the voice binding is built from `key` + `streamId` + `questionId` + the notification's producer, see Voice answers) and `locked` (scan-incomplete legacy item, counted
answered exactly as on Chats).

## Answering (C4)

`submitDeckAnswers({ actions, deck, answers })` sends serially, in deck order, through
`submitQuestionSubmission`:

- one submission per answered durable item: `{ action, answers: [answer], items: [item] }`, i.e. one
  `prompt.answer` behind an optimistic answer;
- one submission per legacy action, only when every item of that action is answered
  (`sendableKeys`).

It never throws. Its result is `{ sent, failed, legacyFailed }`:

- `sent`: keys whose call resolved without `onLegacySendFailed`.
- `failed`: keys whose call threw, with the message. The item stays in the deck with its draft and the
  message shows under its page (`questions-item-error`). Remaining answered items are still attempted.
- `legacyFailed`: the question was dismissed by key and its answer message failed. The item left the
  deck (the daemon no longer lists it) and is not counted as sent. The overlay shows the persistent
  line "Answer to <session title> couldn't be sent — retry it from that chat" with **See chat ›**,
  until dismissed (`questions-legacy-dismiss`) or the overlay closes. The optimistic row with Retry
  stays in that chat's transcript, as on Chats.

### One answer sent alone

A typed card's footer and Design's answer bar
([dashboard-gallery.md](dashboard-gallery.md#answering-a-review-in-design)) send one entry's answer through
`useAnswerSend`. It calls `submitDeckAnswers` with that entry alone and reports `sending`, then `stored`
(`queued` when the phone is not connected: the answer is in the outbox and nobody has been told) or
`failed` with the deck's error text. With `hold`, a stored answer keeps its result line up for
`RESULT_HOLD_MS` (1500 ms) before the send resolves; the hold is let go at once when its host unmounts.
The deck keeps its own pinning, errors and outcome around the call.

When Design's bar stores an answer for the review this questions screen opened and goes back, the
screen closes as well if that left the deck empty, as a send from the deck does.

### Footer (T10–T15)

In the footer, "Answered" is `useMobileQuestionFlow.answered`: entries
that are answered and constraint-free, plus locked (scan-incomplete legacy) entries, as on Chats.
Submit and "n unanswered" look only at non-locked answered pages; k in "Submit k of n" counts the sendable subset of it, which differs
only when a multi-item legacy action is partly answered (it cannot be sent, so it is not counted).

| State | Control |
| --- | --- |
| Not the first page | Back, chevron only, outline in accent `55` |
| Any page answered | Submit: "Send all answers" when every page is answered, else "Submit k of n"; filled when last page or all answered, outline otherwise; disabled while k = 0 (only a partly answered multi-item legacy action is answered) |
| Not the last page | Next; filled unless all answered |
| Last page, nothing answered | Disabled "n unanswered" |

- While sending, the submitted items stay pinned on screen (an item leaves the live deck the moment
  its optimistic answer begins, which would otherwise drop its draft); every other page stays live, so
  questions arriving during the send show at once. Submit is disabled meanwhile.
- When the send settles, the outcome is applied against the live deck at that moment (m = its length):
  - **Close:** if nothing failed and no pending question remains, the overlay closes with
    `router.back()` once (Send all normally ends here; so does a partial submit that empties the deck).
    The condition is the settled deck, not an arrival log: a question that arrived and was answered
    elsewhere before settlement does not keep it open.
  - **Toast:** otherwise, if at least one item was sent, toast `Sent ${k} answer(s) · ${m} left` for
    2200 ms (k = items whose call resolved). The receipt occupies its own line above the next embedded card or full-screen question body and wraps with the user’s text size. No toast when nothing was sent.
  - **Landing page:** the first item whose submission threw (durable or legacy dismiss failure), which
    keeps its draft and shows its error on its page; if none threw, page 1.
  - **Legacy send failure** (`onLegacySendFailed`: dismissed by key, answer message failed): the item
    has left the deck and is not counted in k; a persistent banner "Answer to <session title>
    couldn't be sent — retry it from that chat" with See chat › stays until dismissed. If that empties
    the deck the overlay stays on the empty state with the banner instead of closing.
- Close (✕) is `router.back()` and sends nothing; drafts are discarded.

## Screen

- Header: source ring (djinni sigil in lamp green for the assistant, the host's machine sigil in its accent
  ring otherwise), `QUESTION i / n` in the page's accent, subtitle `Machine · session title`
  (for the assistant's own questions: the shared assistant identity name from `useAssistantIdentity()` — the assistant session's display name, then title, then `Zephyr`; operator requirement R-ident forbids a literal name, contracts § Assistant identity; the source mark uses the same identity's `sigilKind`), **See chat ›** (hidden for the assistant; `performChatOpenNavigation(streamId,
  router)`, never a direct href), the accessory slot (the voice mic when voice answers are available, otherwise empty), ✕.
- Body: `MobileQuestionOne` for the page's item (options with descriptions, custom, free-text note).
  Custom is available on ordinary choices even when an older question omits `allow_custom`.
  Choosing turns the words into a note. Clearing the last choice moves them back to Custom.
  A code stays separate and a secret card never offers this field.
  The body scrolls and avoids the keyboard. A `qc-rise` entrance (250 ms opacity + 4 px) plays on mount and on
  every page change.
- Dots: one per page; the active dot is 22 wide in its question's accent, answered dots are accent
  `66`, the rest the line color; tapping a dot goes to that page.
- The current page is tracked by key: a question answered elsewhere disappears, a new one is appended
  in deck order, and neither moves the current page (clamped if its key vanishes).
- Zero pending: "No questions waiting" with ✕ (`questions-empty`).

## Voice answers (P6)

Contract: `spec_pentacle_mobile__voice_answers_2026_10` (`voice_answers.v1`). Code: `src/components/questions/voice/`.
The mic answers many durable questions with **one take** and never answers anything itself.

- **Mic** (`questions-voice-mic`, in `questions-header-accessory`): shown only when at least one durable page can
  be bound (it has a resolver id and an asker) **and** the voice send leg declares that it carries
  `meta.voice_answers` (`installVoiceAnswersCarrier`, see Shared dependencies). A deck with no durable page, or a build
  without that leg, shows no mic. A secret entry card is never bound and draws no mic. Tapping it while recording is Done.
- **Recording** is the app's ordinary voice recording (`voiceRecorder.start(ASSISTANT_STREAM_ID)`): the take belongs to the
  assistant thread, and upload, transcription and send are the existing voice unit. A busy recorder or a
  denied microphone shows a toast and starts nothing. There is no live transcription.
- **Segments** (`SegmentTracker`): the interval spent on a page while recording. A page whose single visit reaches
  1.5 s is covered (the longest qualifying visit is its segment; visits never add up). The current page reads
  `RECORDING YOUR ANSWER…` until covered, then `ANSWER RECORDED`. Only durable pages that existed at recording start are
  tracked; legacy pages, durable pages without a resolver id and **arrivals during the take** read `ANSWER BY TAP` and
  are never covered.
- **Bar** (`questions-voice-bar`, above the dots): red dot, elapsed, wave, `k of n answered by voice`, green Done.
  k = covered pages the daemon still lists, n = the full durable deck length at recording start. Only legacy pages are
  excluded: 3 durable + 1 legacy covering 2 reads `2 of 3 answered by voice`, and 2 durable (one without a resolver id or
  asker) + 1 legacy covering the bindable one reads `1 of 2 answered by voice`. An unbindable durable page counts in n, is
  never covered or bound and keeps its `ANSWER BY TAP` label. At most 20 pages are bound (the daemon limit); the earliest by segment win.
- **Done** freezes the selected set (covered ∩ still listed), registers the binding for the recording id, stops the take and
  leaves the overlay (back to the assistant tab). With nothing covered Done discards the take and stays. The recorder's own
  cap freezes and leaves the same way; with nothing covered the delivered take is discarded. Interruptions pause capture;
  backgrounding an active take does not stop it.
- **Discard**: ✕ (or Android back) while recording asks `Discard this recording?` (`questions-voice-confirm`, keep/discard);
  discarding drops the take, uploads nothing and leaves. A removal the navigator starts while a take is live (iOS swipe-dismiss
  of the `transparentModal`, any pop that is not ours) is held by a `beforeRemove` listener on the route's navigation
  (`useVoiceAnswers({ navigation })`): it is prevented and shows the same confirmation. Keep drops the held removal and
  keeps recording; Discard drops the take and dispatches the held action, so the overlay leaves the way it was asked to.
  Done, the recorder's own stops and a confirmed ✕ discard end the session before they leave, so they are not held; with
  no live take a removal is never held. Unmounting the overlay by a route that bypasses `beforeRemove` still discards a live take.
- **No false answers**: Done, discard, upload and transcription call no answer verb, add no optimistic answer and do not change
  `selectPendingQuestionCount`; a question leaves the deck and the counts only when the daemon closes it.

### Wire shape

`meta.voice_answers` on the voice turn (alongside `meta.voice`), built by `buildVoiceAnswersMeta(recordingId, { blobSha, durationS })`:

```
{ version: 1, recording_id, blob_sha, duration_s,
  items: [{ key, question_id, notification_id,
            producer_stream_id,   // notification.question.producer_stream_id (the asker)
            surface_stream_id,    // agentQuestionSurfaceStreamId (display only)
            prompt, segment: { start_s, end_s } }] }          // ordered by segment start
```

The registry is frozen per recording id and a pure read, so a pre-send re-run (same `recording_id`, same transcribe request id)
and a post-send resend (same transcript, same optimistic row and meta) carry the identical binding; the daemon dedups on `recording_id`.

### Shared dependencies

The overlay compiles and behaves as before on a tree without them (no mic). Each shared edit is routed by the planner:

1. `voiceDelivery` attaches `meta.voice_answers` (`buildVoiceAnswersMeta`) on the send leg, releases it once the send lands, and calls
   `installVoiceAnswersCarrier()`; `PentacleSendMeta` types it.
2. The echoed USER event meta (`voice_answers_status`) reaches the transcript row, and the session renders
   `VoiceAnswersStatusNote` (`Couldn't attach questions` when `dropped`).
3. `VoiceBubble` shows `ANSWERS n QUESTIONS` (`voiceAnswersItemCount`) while the take is transcribing.

Tests: `tests/questions/voice*.test.*`, `VoiceAnswersStatusNote.test.tsx`, `noVoice.test.ts` (no second audio path, no streaming transcription).

## Route (C5)

`/pentacle/questions`, param `notificationId?`. It opens on the first page of that notification when it
is still pending (a durable action's `id` is the notification id), otherwise on page 1. The deck can
load after mount (notification backfill); the param is honoured once when it first arrives.

## testIDs

Table elements: `questions-counter`, `questions-see-chat`, `questions-close`, `questions-dot-<i>`,
`questions-back`, `questions-submit`, `questions-next`, `questions-unanswered`, `questions-toast`,
`questions-empty`. Supporting: `questions-overlay`, `questions-subtitle`, `questions-submit-label`,
`questions-unanswered-label`, `questions-header-accessory`, `questions-source-mark`,
`questions-scroll`, `questions-item-error`, voice: `questions-voice-mic`, `-bar`, `-elapsed`, `-wave`, `-progress`, `-done`, `-page-label`, `-confirm`, `-keep`, `-discard`, `questions-legacy-error` / `-see-chat` / `-dismiss`
(suffix `-1`, `-2`, … for further errors). The question body uses `MobileQuestionOne` with
`testPrefix="questions"` (`questions-prompt`, `questions-option-<n>`, `questions-note`, …).

## Tests

`npx jest tests/questions --runInBand`. The count test implements the v1.4/v1.5 formula independently of
the selector and checks it on single-item, two-item partial-optimistic and two-item post-ack states.
The simulator scenario is `mock_questions_overlay_partial_submit`; it opens the overlay with
`xcrun simctl openurl <SIMULATOR_UDID> pentacle://pentacle/questions`, drives it through the accessibility tree by
testID (falling back to visible text for `Text` nodes, which iOS does not expose by testID), and
reads the single `prompt.answer` from the existing `harness:ui_trace` `prompt_answer_dispatched`
event.

Running it: `test/e2e/run_scenario.py` accepts only its report scenarios, and this repo ships no
runner for `mock_*` scenarios. The scenario is driven by composing the public harness pieces: start
`python3 test/e2e/tools/mock_v2_daemon.py --port <port>`, load the fixture
`test/e2e/fixtures/scripted_daemon/questions_overlay_partial_submit.json` through the scenario's
`params`/`preflight`, boot a dedicated simulator with a Release embedded-bundle harness build
(`EXPO_PUBLIC_HARNESS=1`, `EXPO_PUBLIC_PENTACLE_WS_URL` pointing at the mock daemon; a Debug build
needs Metro), start a `test/e2e/harness/log_capture.LogStream`, and call the scenario's
`run(config, stream, cap)` with `SIMULATOR_UDID`/`PENTACLE_TARGET_UDID`, `scenario_run_id`, `ws_url`.
The recorded PASS (run `p4-003416`) used such a composed driver on a macOS host.
The mock daemon gives injected notifications and their questions v2's `open` state and answers
the app as v2 does. The app answers an agent question with `prompt.answer`: a free-text answer
resolves the linked notification as `resolved`, a choice takes the selected action's kind (`ack` to
`acked`, `yes_no` to `answered`) and carries any text as `custom_text`, and the question becomes
`answered`. `notification.resolve` follows the same rule. The daemon saves the resolution and
makes the answer available through the app reply, notification broadcast and injector's
`notification.await`; cross-socket delivery order is not guaranteed. The question
scenarios therefore assert the `harness:ui_trace` `prompt_answer_dispatched` trace followed by the
resolved `notification:frame_applied`; the app emits `notification:resolve_sent`/`resolve_settled`
only for notifications answered through `notification.resolve`. Wiring `mock_*`
scenarios into a checked-in runner is outside this packet.

Unlocked durable choice pages offer Skip when the original item has `allow_custom: true`.
Older choices still allow a written reply. Free-text and secret pages retain Skip.
In a lane, Skip closes the deck locally. Elsewhere it submits the shared `QUESTION_SKIP_TEXT`
through the existing `submitDeckAnswers` path for that page alone, preserving
optimistic bookkeeping, failures, drafts and offline handling. Pane pages do not
offer Skip. The reserved text is `Skipped by operator`; it is an ordinary answer
reported to the asking agent.
