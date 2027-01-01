# Assistant-first home: frozen shared contracts

Contract version: **v1.9 (2026-10-09)** — v1.9 expands § Work lanes with optional progress, list/map views and a separate lane log; v1.8 adds § Work lanes (daemon-owned lane projection in the header and `/pentacle/lanes`, typed `lane_update` cards); v1.1 corrected § Answering questions and named the S1/S2 exports; v1.2 added § Household RPC (S4); v1.3 drops partially answered durable items from the pending count; v1.4 also drops items the notification itself marks answered; v1.5 lands the initial pending-count selector, the shared new-session flow and the new tab telemetry names (S6); v1.6 makes the assistant's name and icon follow the operator's customization (S7); v1.7 lands P3 with the home destination (S3) and the shared identity in the home tab and header.
Changing anything below is a contract change: the
integration owner publishes a new version here and tells every packet lead before code relies on it.

## Packets and file ownership

| Packet | Owns | Must not touch |
| --- | --- | --- |
| P3 assistant shell | `app/(tabs)/_layout.tsx`, the home tab route (see Routes), `src/components/assistant/*` | everything below |
| P4 Questions overlay | `app/pentacle/questions.tsx`, `src/components/questions/*` | P3, P5, shared files |
| P5 Personal | `app/(tabs)/personal.tsx`, `app/pentacle/personal/*`, `src/components/personal/*`, `src/services/household/*` | P3, P4, shared files |
| Integration owner | every other file, in particular `pentacle-chat-core/src/types/*`, `src/services/pentacleStream.ts`, `app/_layout.tsx`, `app/pentacle/session/*`, `src/components/Session*`, `src/components/voice/*` | packet files |

`src/components/status/*` (PR #8) is locked; it is not edited by any packet. A packet that needs a
change outside its files asks the integration owner, who lands it on `feat/integration-shared`
(smallest change, with a test) and merges it to `main` before the packet rebases onto it.

## Assistant identity (operator requirement)

The home tab, its header and the status surface show the operator's own assistant, as Pentacle
web does (`renderer/app.js` `syncSlotAssistantIcon`). Never hard-code a product name in a visible
string; `tests/assistantIdentity.test.ts` parses `app/` and
`src/components/{assistant,status,questions,personal}` and fails on any visible assistant product-name literal
(the private assistant name in any case, or its long form, in string, template or JSX text; route, telemetry and module
ids such as `'assistant'`, the protocol id `home:assistant` and `testID` values are not visible text).

`src/services/assistantIdentity.ts` (shared edit S7):

- `selectAssistantIdentity(state): { streamId, name, hostId, sigilKind }` — `streamId` is
  `ASSISTANT_STREAM_ID` (`'home:assistant'` unless `features.assistantStreamId` is set); `name` is the assistant
  session's `display_name`, else its `title`, else `'Zephyr'` (blank values skipped). Before the session arrives it is the name in the
  saved copy of the chats, else empty; `hostId` is
  the session's host (`null` before the session arrives); `sigilKind` is `'djinni'`. Draw the icon as
  that host's machine sigil with kind `djinni`: `AssistantIcon` / `assistantAccent(identity)` in
  `src/components/assistant/assistantIdentity.tsx`.
- `useAssistantIdentity()` subscribes with field equality, and the selector returns the previous
  object while the identity is unchanged, so memoized consumers (the home header) re-render only
  on a real rename or host change.

Consumers: the status surface header (`StatusSurface.tsx`, the one sanctioned edit; props
unchanged), the home tab (`app/(tabs)/_layout.tsx`: title = `name`, label = `name` upper-cased, icon
= `AssistantIcon`), the home header (`AssistantHeader`: name, sigil, accent), the Questions overlay's
assistant page (`QuestionsScreen`: name and sigil) and the Personal calendar's "ADDED BY" tag.
Labels such as "Questions" stay generic.

## Shared constants

- `ASSISTANT_STREAM_ID`, exported from `src/services/assistantIdentity.ts`: `features.assistantStreamId` from the
  local config, default `'home:assistant'` (`getAssistantStreamId` in `src/config/local.ts`). It must equal the
  daemon's `PENTACLE_ASSISTANT_COMPOSITE_STREAM_ID`. Import it; never re-declare the literal.

## Routes

The root stack already defaults to `headerShown: false` (`app/_layout.tsx`), so new route files need
no shared edit to register. A route sets its own presentation (e.g. the Questions overlay's
`<Stack.Screen options={{ presentation: 'transparentModal', animation: 'fade' }} />`) inside its file.

| Route | File (owner) | Params | Behaviour |
| --- | --- | --- | --- |
| `/(tabs)/assistant` | `app/(tabs)/assistant.tsx` (P3) | `homeMessageId?: string`, `homeHistorySource?: string`, `homeHistoryAnchor?: string` | Home tab and initial route. An authorized historical link can open its original assistant message or seek to a verified ledger anchor. |
| `/(tabs)/atlas` | `app/(tabs)/atlas.tsx` | none | Work lanes overview with internal Back and no close button. |
| `/(tabs)/personal` | `app/(tabs)/personal.tsx` | none | Redirects to the assistant. |
| `/pentacle/questions` | `app/pentacle/questions.tsx` (P4) | `notificationId?: string` | Full-screen overlay over the current screen. Opens on the first page of that notification when it is still pending, otherwise on page 1. Closing returns with `router.back()`. |
| `/pentacle/personal/lists` | `app/pentacle/personal/lists.tsx` (P5) | none | Lists index. Back returns to the previous screen. |
| `/pentacle/personal/list/[id]` | `app/pentacle/personal/list/[id].tsx` (P5) | `id: string` — the list's id in its authoritative store (URL-encoded) | List detail. |
| `/pentacle/personal/calendar` | `app/pentacle/personal/calendar.tsx` (P5) | `date?: string` (`YYYY-MM-DD`, local day; default today) | Month grid with that day selected. |
| `/pentacle/lanes` | `app/pentacle/lanes.tsx` (integration owner) | none | The daemon's open work lanes (§ Work lanes). Closing returns with `router.back()`. |
| `/pentacle/session/[streamId]` | existing | unchanged | Opening a session from any new surface goes through `performChatOpenNavigation(streamId, router)` (`src/services/chatOpenNavigation.ts`); never push the href directly. |
| `/pentacle/thread/[threadId]` | `app/pentacle/thread/[threadId].tsx` | `threadId: string` with optional `messageId: string` or `ledgerAnchor: string` | Resolves the original authorized source before opening the assistant or the ordinary Threads panel. Back from a linked thread pops to its caller and restores the chat reading position. A cold link has the Threads tab underneath. |

## Protected home

The primary assistant session advertises `protected_home_v1` independently of
`thread_home_v2`. Mobile echoes each offered capability when sending through
the existing composer and keeps the logical message ID through retry. A
capability change invalidates the Threads list and selected read before fetching
again. A historical thread link resolves under the current authenticated
operator scope before opening the assistant tab. Use `messageId` for a message
in the assistant stream. For a ledger-only occurrence, pass `ledgerAnchor` as
the JSON-encoded four-part ledger key. The route forwards the verified key as
`homeHistoryAnchor`. If the original assistant message is unavailable, the
earlier history reader starts at that ledger anchor and continues with its own
cursor. Closing it returns to the same position in the assistant chat.

Later presets still use the question service. On a verified home question,
the custom discussion opens an editable draft in the assistant composer and
leaves the original question pending. With `shared_home_history_v1` active,
the shared Chat model preserves the original publication, responder and exact
reply membership in assistant-stream order. The view can switch back using the
existing assistant history and cursor.

## Selectors

Both derive only from `PentacleStreamState` — daemon-authoritative notifications and sessions plus
the existing optimistic-answer projection — and from the build's configured assistant role, which
`selectSmartChatList` uses for row order only (it never changes membership or counts). Opening, closing or
paging through a surface never changes either value; a count drops only when the daemon closes the
question or the existing optimistic-answer identity covers it.

### `selectPendingQuestionCount(state): number` — owned by P4

File: `src/components/questions/questionSelectors.ts` (initial export landed by shared edit S6 from
Lead A's tested commit; P4 owns the file afterwards). Consumed by P3's `?` badge (hidden at 0).

Value = the number of pages `n` in the Questions overlay deck ("QUESTION i / n"). One page is one
question item, i.e. `mobileQuestionItems(question).length` per open question — the same rule as a
Chats row's question badge (`openQuestionItemCount` in `app/(tabs)/chats.tsx`):

```ts
selectSmartChatList(state).reduce((sum, chat) => sum + chat.openQuestions.reduce(
  (n, action) => n + mobileQuestionItems(questionForAction(action)).length, 0), 0)
```

`questionForAction` and the `SmartQuestionAction` / `QuestionSubmission` types live in
`src/services/questionSubmit.ts` (shared edit S2); `mobileQuestionItems` comes from
`src/components/MobileQuestions.tsx`.

Then subtract each durable item whose `{ notificationId, questionId }` is in
`selectOptimisticQuestionAnswerIdentities(state)` (`src/services/pentacleStream.ts`): the Chats index
hides a notification only once all of its items are covered, so without this a partial submit would
re-show the sent item. Also subtract each durable item the notification itself marks answered:
its raw entry in `notification.question.questions[i]` has a `state` present and not `'open'`, or a
non-null `answer`. That covers the window after the daemon acknowledges a partial answer and the
optimistic identity clears while the notification is still open. Single-item and legacy questions
count as before. In short: value = deck length = the reduce above − durable items covered by
`selectOptimisticQuestionAnswerIdentities` − durable items the notification marks answered.

Sources: every chat in `selectSmartChatList(state)` including the assistant's stream (the assistant's own
questions are part of the deck). P4 exports the deck selector it renders from; the count selector
must equal that deck's length for every state (a unit test asserts this).

## New session (drawer + button)

`useNewSessionFlow({ machines, onOpened })` in `src/components/useNewSessionFlow.tsx` (shared edit
S6) is the one new-session flow: summon sheet, spawn catalog and idempotent spawn intent. It returns
`{ start, spawning, canStart, modal }`; the caller renders `modal` once, disables its button on
`!canStart`, calls `start()` on press, and opens the spawned session in `onOpened(streamId)` through
`performChatOpenNavigation`. `machines` is `SummonMachine[]` (`host`, `title`, `online`). The Chats +
button uses the same hook. Do not copy the spawn logic.

## Tab telemetry

`logFocusedTab` / `logTabPressed` (`src/services/mobileTabsTelemetry.ts`) accept the exported
`MobileTabName`, which includes `'assistant'` and `'atlas'` (shared edit S6).

## Status surface (locked, PR #8)

`src/components/status/StatusSurface.tsx` default export, props exactly:

```ts
{ updates: PentacleEvent[]; lanes: StatusLane[]; working: boolean; now: number; top: number;
  bottom: number; loading: boolean; error: boolean; showLog: boolean;
  onShowLog(visible: boolean): void; onOpen(streamId: string): void; onLoadEarlier(): void }
```

with `updates = selectStatusUpdates(state)` and `lanes = selectOpenLanes(state)` from
`statusSelectors.ts`. Since v1.8 the assistant header no longer opens it (its lanes tap goes to
`/(tabs)/atlas`, § Work lanes); it stays reachable from the Updates route
(`app/(tabs)/updates.tsx`, `UpdatesScreen`) unchanged. Any API change is an integration request, not a packet edit.

## Work lanes

The daemon owns lane identity and membership. The client normalizes optional
projection fields independently and keeps older daemon responses usable. The
readable map, lane, goal and spec hierarchy, question card and missing-data
fallbacks are described in [Work lanes](assistant_and_lanes.md#work-lanes).
The shared pure classification and presentation rules live in
`pentacle-chat-core/src/services/readableLanes.ts`.

`requestWorkLaneShow` uses the existing request/reply transport. The client
pages the lane detail, restarts once if the revision changes between pages,
and offers retry on an error. The default goal uses the unassigned members of
the complete lane detail. Named goal detail uses the existing goal filter.

Typed `lane_update` publications in the assistant timeline continue to use
`LaneUpdateCard`; the lanes screens have no history or chat entry point. Source
checks and fixture renders do not certify a signed app or a live-daemon journey.

## Assistant home mounts the session screen

The assistant tab mounts `Chat` through the same `SessionScreen` entry as
the agent route. The session route re-exports that entry from
`src/components/chat/Chat.tsx`.

```ts
export function SessionScreen(props: {
  streamId: string;
  // Replaces the default combined header (back button + status trigger). The session's own
  // transcript, composer, questions and overlays are unchanged.
  header?: React.ReactNode;
  // The header already carries the Questions button, so the in-chat question FAB is not drawn.
  questionsInHeader?: boolean;
}): JSX.Element
```

The route's default export renders `SessionScreen` fed by `useLocalSearchParams`; behaviour of the
session route is unchanged when `header` is absent. With a `header` the screen is embedded: no stack
options, no back/menu header, and no redirect away when the session is missing. The session's own
back button and missing-session redirect return to the home destination `HOME_ROUTE`
(`'/(tabs)/assistant'`, `src/services/homeRoute.ts`, shared edit S3), which is also the app's launch
redirect (`app/index.tsx`), the post-enrollment target and the push-tap stack seed. `app/(tabs)/assistant.tsx` renders
`<SessionScreen streamId={ASSISTANT_STREAM_ID} header={<AssistantHeader … />} questionsInHeader />`.
Chat places the embedded card above the composer. The header Questions button
toggles it when the pending count is positive. At zero the button does nothing.
Ordinary agent chats use the in-chat question button. Registered and saved threads
embed the verified questions for that thread without a question button.

The vertical dots beside the Status checklist open Thread options. The sheet lists
Change agent, Rename and Delete in that order when available.
Rename uses `thread.rename`. Delete sends `thread.archive.v1` with the revision and
agent of a fresh `thread.show`, after checking that the agent is still the one shown
when the person asked. The service finishes the thread, keeps its history and closes
the agent only if it has no other work. Delete is left out unless the thread
advertises `archive_protocol: "thread_archive_v1"`. After a lost answer, Delete reads
the thread again. It repeats the same request while the thread is unchanged, and a
thread that was reopened since gets a new one. A secret shown in the conversation
hides while the menu, picker, new name or question is open, as it does behind Status.

Change agent opens the Swap model picker with the machine grid and an
optional prompt and sends one `thread.replace.v1`. The phone then only shows what
`thread.show` reports, every two seconds while the change runs. Its row takes the place
of Working above the composer and counts from the service's start time. Messages sent
meanwhile are saved on the thread and wait for the new agent. A draft belongs to its
thread, whichever agent leads it, also after a restart. Opening the thread moves words
there that still lie under its agent, or under a former agent whose chat is closed. A
failed change offers Try again and ×. The button needs `replacement_protocol: "thread_replace_v1"`.

## Answering questions

Approved embedded-card design: `mobile/Pentacle Questions Embedded.html`, version 11, frames 01–02.
In the Assistant thread, `QuestionDeckCard` is the newest transcript item directly above the composer.
New unseen deck keys show the card on the first unseen page. Closing hides it until a new key arrives
or the header `?` is tapped. Visibility and seen keys are stored on the device, so a closed card stays
closed after a relaunch. The draft/error controller is process-local; hiding preserves drafts and
pending submissions. Final submissions stay pinned until settled, and a legacy
send error holds its See chat banner until dismissed. The card's source mark uses a found lane icon,
with SourceMark fallback when no lane is found or the carried inventory is incomplete.
The card omits header mic and See chat. The Assistant header mic talks to the assistant in free form.
`/pentacle/questions` remains the notification deep-link overlay and shares the same card body and footer.

P4 answers each action exactly as the Chats row does, by calling
`submitQuestionSubmission(actions, streamId, submission, hooks?)` from `src/services/questionSubmit.ts`
(shared edit S2; `actions` = `usePentacleStreamActions()`):

- a durable item is one `prompt.answer` frame (`actions.answerPrompt`) behind an optimistic answer
  (`beginOptimisticQuestionAnswer` → `queueOptimisticQuestionAnswer`, discarded on failure);
- a legacy keyed question is one unit: `dismissQuestion` by key, then one `sendMessage` with the
  formatted answer text.

A partial submit sends one submission per answered durable item; a legacy action is submittable
only when all of its items are answered. The function throws on the first failure that is not
recoverable from the transcript. New RPC verbs or types (e.g. P6's voice binding) are integration
requests.

## Household RPC (P5)

`sendHouseholdCommand<T>(verb, fields)` in `src/services/pentacleStream.ts` (shared edit S4) sends
`{ type: verb, ...fields }` with a `household-*` request id; `verb` must start with `household.`.
The reply `<verb>.ok` resolves with the whole frame; `<verb>.error` rejects with an `Error` carrying
`errorCode` (the frame's `error_code`). It is an ordinary RPC: it rejects when the stream is not
connected or drops, and is never replayed. Verbs and payload types are owned by P5
(`src/services/household/*`) and the household daemon spec, not by pentacle-chat-core.

## Assembled-home check

Run by the integration owner on each merged `main` head after a packet lands: `npm run typecheck`,
`npm run test:unit`, then the certified harness journey — open app → assistant home → drawer → open a
session → back → ? → answer one question partially → Atlas → Settings → list link → list detail →
calendar — reported PASS/FAIL per step. Steps whose packet has not landed are reported `N/A`.

### Durable question Skip and overlay formatting

Durable unlocked cards in session, Chats and unified question surfaces offer
Skip. It submits chat-core `QUESTION_SKIP_TEXT` (`Skipped by operator`) through
the existing optimistic answer and offline queue path. The prompt becomes
answered; the asking agent receives the usual answer tell. Errors retain the
card with its warning. Pane questions have no Skip. The global Questions overlay
uses its existing `submitDeckAnswers` path for the current durable page only.
The existing protocol reports a choice Skip in `custom_text` and a free-text
Skip in `text`; both equal the shared reserved value.

The non-compact question body separates the prompt head at the first `? ` from
muted context. Descriptions retain their first sentence and show later sentences
as bullet rows. Compact Chats cards retain their existing text sizes. The
`session:question_formatting` screenshot fixture covers multi-sentence content.

## Optional personal phone view

A verified phone can receive `home_profile` on the snapshot. The fields are
`name`, `primary`, `hidden_boards` and the optional first accepted input
sequence `first_seq`. An omitted profile keeps the shared experience. The
same assistant and all authorized threads remain shared. The view provides
organization only. Both phones may still receive alerts for either person.

Use the server's `raw.home_sender` on USER events, `raw.home_people` on
replies and addressed posts, and `home_people` on Home question notices.
A missing audience defaults to the primary view. An explicit empty list
appears in neither named view. Stream history retains its original sequence
and coverage even when a whole page is for someone else. A login change
invalidates outstanding reads and clears the former profile.

The bound front desk manages dashboard visibility by name. A snapshot
supplies the hidden board IDs and optional `boards_revision`. While signed
in, the phone accepts a newer `dashboard.visibility.changed` selection for
this connection. The selection filters the iPhone list including Design,
preserving catalog order, review links and direct navigation. New boards
are visible by default.
The phone has no dashboard preference write command.
