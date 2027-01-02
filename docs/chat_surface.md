# Chat Surface Contract

Home, agent sessions, registered threads and saved threads mount
`Chat` from `src/components/chat/Chat.tsx`. The session route supplies the
stream ID. Registered threads require a matching ready generation. A lead
alone never selects a stream. Saved history, exact sources and earlier Home
history use authorized ledger pages. Exact sources and earlier Home history
have no composer.

Each pane has one inverted list. On iOS the rows within the virtualized window
stay attached so the native scroll anchor can keep the reader's place.
Across a layout update the same native view must still belong to the same
row. If it was detached or reused, the next surviving visible row anchors
the transcript. If none survives, the list skips that correction.
Dragging toward older messages within half a screen of the oldest edge
requests one page. A fling continues the same gesture. A new drag can
request another page. Loading uses the same cursor and access checks as
the Load earlier button. The list keeps the current reading anchor.
A page is 48 rows, and in a working agent's chat few of them are messages.
One pull therefore reads on, page after page, until 12 more messages are
drawn, a page comes short or six pages were read.
Only the reader's own pull reads on. The walk to a linked or quoted message
takes one page a step.
An answered question card stands at the time of its answer. While older rows
can still be shown or loaded, a card from before the oldest row in the list
is not drawn: above that row it would look like the start of the chat. It
comes with the rows of its time, or when all of the chat is there.
An arrival, resize or return to a saved position alone cannot start paging.

Chat shows Load earlier only for confirmed older rows. The phone can have
rows outside the visible window or rows displaced by a history cut. A
timeline page can also confirm older history with `has_more: true`. Its
`next_key` alone names the last returned row, even on a final page. For
native history only the accepted `request_stream_events.ok` can confirm
more at the current cursor, across all chunks of that answer. Incomplete
and limited answers supply no proof. A drag can still use a cursor from
an older service without displaying a speculative button.

Long lists with a button leave extra
space beyond it so a bounce can settle with the button below the header.
A clipped button keeps its space and stays out of accessibility until it
comes back into view.

Chat combines saved rows, local sends and
retained recordings before it orders and displays them. A saved input replaces
the local row with the same request key. A successful newest page requested
after confirmation also retires the placeholder. An earlier page can retire
it only by exact identity. Timestamps order timed rows but never prove delivery.
The jump button counts new replies above the saved cursor. Empty events and
the generic Activity label stay out of the conversation. The Event log still
uses the full source. Session unread counts include messages sent elsewhere
above the newest read row that is not a pending or confirmed input. Such an
input can move or change its row ID and stays read. With no such row left,
only later unread rows count. An open photo gallery
keeps its snapshot until the reader closes it, leaves or loses access.

The operator's open question list supplies candidates independently of tags.
A thread shows a card only when fresh status and the live notification agree
on the open question, current thread and design manifest. A waiting thread
without a matching card still shows attention. Registered and saved threads
embed the same cards as Home, with a separate deck containing only verified
matches. Thread headers have no question button. The shared question deck opens
Design at the selected screen and revision. Design checks the pinned board and
screen set before enabling its answer bar. Dispatch and replay recheck thread
access and question identity. An access denial clears the pane. A moved
question retires its card. When a thread changes hands, an answer to the
same open question and revision follows the current handler through the
operator prompt channel.
The local outbox records a thread answer separately so a client without
these checks leaves it untouched during a downgrade.

The shared event core is a platform-neutral package or in-repository module
provided by the application. Its public seams are event interpretation,
reducer state, selectors, host configuration, telemetry names, and shared
types. This document does not prescribe a repository layout or dependency pin.

A registered thread opened before in this run starts from its last confirmed
answer, also while the connection is away. `threadChatCache` holds that answer
in memory for one account and one protection mode. Until the service confirms
the thread again, the chat shows its loaded messages, answers and stops nothing,
and what is sent waits on its row. A refusal, a sign-out, another account or protection mode, a
changed lead and a closed or merged thread remove the answer and take an
unconfirmed chat off the screen. When the account cannot be established, the
chat waits for the service.

After a merge, the live chat includes the other chat’s earlier messages in
time order. Use **Load earlier messages** to read older turns. The phone shows
these read-only rows only while the service supplies their full text for the
current thread. Sending still targets the live chat.

## Thread links in assistant chat

Home accepts a live publication name only on its authenticated primary stream
when the service marks the frame with `thread_origins_v1: true`. The name,
link and filed lane colour appear with the message, including after a batch
or a delayed reconnect. Only a known palette key supplies a colour. The
independent thread record still controls Reply. Older services use a separate
history read and may supply the name and colour through the record.

Only authorized primary history requests set `include_thread_origins`.
A named chunk waits for the final answer. The phone matches stream, sequence,
message ID and kind before applying evidence. A complete verified omission
withdraws that link. A failed read or `thread_origins_incomplete: true` supplies
no new evidence and keeps proven labels. An ordinary drop or explicit refresh
holds Home rows while the phone checks the returning identity. A different
reader, closed Home, permission change or list-wide refusal clears the proof.
Titles and quote previews stay out of saved history.

A refusal or neutral contextual record withdraws links to that thread. Absence
from a filtered list alone is inconclusive. A correction with `affected_seqs`
withdraws the named occurrences. A quote that lost only its parent still
shows the publication name. A merge with `affected_thread_id` retires the source
thread. The phone rechecks the affected loaded windows without moving the
history cursor. An unscoped or malformed withdrawal retires all Home proof.
An advisory `refresh_only: true` keeps current labels during revalidation.
The phone skips the duplicate publication read when `publication_seq` matches
a row still carrying its live proof.

Marks and names that go take height from their rows, and the list can then report the
newest message's position without a touch. That position alone does not start following.
Opening the chat, the reader's own scroll, the arrow to the newest message and a message
sent do. So do a bubble that lands there when it opens or closes, the end of a return from
a link or a source, and the end of any scroll the app itself commands.

One destination shows its mark and name. Several show individual marks in
the supplied order. The thread list and chat resolve collisions over the same
authorized browse results. Looking up an off-list thread leaves that set
unchanged. A reply quotes a verified sole parent or shows the thread name.
Tap a mark to open the thread. Tap a quote to find the exact input, then
use Back to return to the reply.

A link alone grants no write access. The reply arrow selects a writable
thread in the shared composer. Selection and sending both check the target.
Registered replies use the existing session and generation checks. Saved
replies use the thread outbox. Cancel restores the assistant draft. A changed
binding requires reselection and keeps the prior draft separate. Recovery
consumes only the submitted revision.

## Transcript filter

`selectSessionDetail` accepts `showToolActions`. When true, tool and system
rows are included for the session view. When false, tool and thinking rows drop
unless they are always-visible system milestones. The effective modes belong
in the cache key.

| Row class | Display rule | Tone | Hidden by default? |
|---|---|---|---|
| User bubble | `bubble:user` | user | no |
| Assistant bubble | `bubble:assistant` | assistant | no |
| Tool command/output/batch | `activity:*` | tool | yes |
| Explore/file/code activity | `activity:*` | tool | yes |
| Thinking | `activity:thinking` | thinking | yes |
| Structured tool use/result | provider `activity:*` | tool | yes |
| Turn summary | `activity:turn-summary` | system | yes |
| Terminal divider | `terminal:divider` | system | no when non-empty |
| Context compacted | `system:compacted` | system | no |
| Hidden noise | `hidden:*` | any | yes |

Empty non-bubble rows are skipped. `showTurnDuration` is a later render-layer
preference that hides duration rows without removing them from reducer state or
turn-end detection. A focused screen continues selecting live details while a
transcript-ready animation gate controls only list visibility.

## Preferences

Completed turn times are visible by default. Tool actions are hidden by default.
Both switches in Settings use the [preference store](user_preferences.md).

## Working indicator

The working row appears above the composer when:

```ts
const turnWorking = turn.phase === 'pending' || turn.phase === 'working';
const showWorking = Boolean(session?.working) || turnWorking;
```

The row uses a spinner, elapsed time, and an icon-only stop action. Elapsed
seconds prefer fresh `working.state.elapsed_ms`, anchored to the local clock,
and fall back to `turn.firstServerEventAt`. A transient remote elapsed dip must
not move the display backward within one working episode.

After a service restart the first inventory can say `working: false` with
`capture_liveness: transport_unknown`, before anything has looked at the agent.
For the same session generation this does not end Working: a running turn stays,
and so does a list row that said Working when the phone has seen no turn end.
Working then ends at once on a checked idle state, a dead pane or a new session
generation, and after 30 seconds without a checked report. `workingKeptSince`
holds the start of that time and the stream service ends it with its own timer.
A later working report shows Working again. An offline machine still reads
offline in the lists. The front desk chat has its own working source and is not
part of this rule.

The stop action uses the same interrupt request as the keyboard escape path.
Repeated presses in one turn are latched to one effective request. The daemon
answers a delivered Escape with `interrupt_unconfirmed` because it cannot see the
landing: the composer then shows "Stop sent" and the turn's one Escape stays spent. Only a
result with no pane to receive the Escape (`pane_unavailable`) re-arms the action
and reports that the stop did not take.

## Messages without an answer

The service can accept a message to the front desk chat and then fail to hand it
on. The phone asks for these results with `assistant_input_results_v1`, and the
front desk chat's `working.state` then carries `assistant_input_results`: message
ID to `queued`, `failed` or `uncertain`, for the newest messages. A message waiting
at the desk reads "Queued" without Send now or discard. The desk already has the
message and delivers it when the choice closes. A failed one reads "Could
not get a reply" in place of Sent. An unconfirmed one keeps
Sent and nothing else. Neither offers Retry, because a second send could arrive twice.
The map of the latest frame is the only source: without it, as with an older
service, no line shows, and a history row that says failed is not enough. Rows of
the chat's earlier history look themselves up in the same map. A named message
never reads Sending. A row that reads "Failed sending" or "Canceled"
keeps only that.

## Composer

The composer stays editable while work is in progress and while the connection
or a thread's record is away. Send is there whenever the box holds something.
The attachment menu collapses when the
user types, focuses the field, taps Send, or chooses an attachment.

Chat shares input, attachments and recording controls across sessions and
threads. For text alone, Send takes the words at the tap, clears the box
and shows a Sending row. A second tap on an empty box does nothing. A late
keyboard correction cannot refill it. New typing stays editable, even when
it repeats the same words. A successful send becomes Sent. A refusal, a
failed save or a message returned by Stop stays on its row with Retry.
Recovery after closing the app starts at the first successful save.

What cannot go out yet keeps Sending on its row and is tried again by the phone,
under the same request, for up to 30 minutes. In a thread's chat each attempt first
reads the thread: an answer that names another agent or refuses access ends it with
Retry, a missing answer is asked again after 1, 3 and then every 10 seconds and on
each new connection. The later messages of that chat wait behind it until it is written
or has ended, for at most ten seconds, so the order of the taps stays. In a thread without a chat of its own `heldThreadSends` does the
same in the order of the taps, also after the person has left the thread. After a
restart such a message waits for Retry there. A reply addressed from another chat
waits for Retry when its thread cannot be read. Under a label that is no longer valid
Send still takes the words: the label closes and their row has Retry. A saved photo goes on with the next
connection.

If another agent takes over, the thread still shows the unresolved text.
For a confirmed failure, tapping Retry saves a new message for the current
destination before removing the previous one. If delivery is uncertain,
Retry only looks up the original request. If the service confirms it did
not arrive, a second tap sends it. A handoff alone sends nothing.
Photos and captions keep their separate save and recovery behavior.

Messages for one destination take turns writing to the connection. A later
message can save while an earlier one is uploading. The next turn starts at
the socket write, without waiting for a receipt. The existing ten-second
limit lets later messages proceed if a write stalls. An expired destination
check leaves a failed text row and ignores its late result. A saved thread
uses the same ordering for its initial transport claims.

Reply on a thread's line in the assistant chat opens a label above the
composer. The label closes once the reply is taken over: the outbox entry or
the thread record is saved, or a recording has its Send. A failed text reply
stays on its own row. Newer words and photos stay in the composer. The assistant's
own composer drops Send and the microphone for half a second after the label
closed, because the second half of a double tap belongs to the reply. "Check
delivery in the thread." follows a reply without a row there: a sent photo or
recording, and a text whose record ended as failed or whose thread changed its
agent. It shows while the reply failed or stayed unclear and goes away when Retry
or a late receipt brings it through. The next reply or send ends it, too, except
for a failed text that can still be sent again.

While the assistant session has `home_direct_reply_v1`, Reply only adds the
label: the assistant's own composer keeps its words and sends an ordinary
assistant message with `reply_to_message_id`, never together with
`reply_to_question_id`. The way is chosen at the tap on Reply and stays with
the message through Retry, reconnect and restart. Such a reply leaves only
when the session list of the current connection still has the capability.
Send without a connection queues nothing. The label and its words stay until the
outbox has saved the message. If that fails, no row is left and nothing leaves.
A reply under way waits for the new
list and becomes a failed row with its words when the capability is gone. It
never goes to the lead's chat instead. Another account or a change of the
capability locks an open label; a new lead does not.

A recording takes the line whose label is open at the tap on Send. Cancel takes
the line away, and Reply on another line replaces it. Leaving the chat or a
restart decides nothing, so the saved line stays. After that tap nothing changes
it, also not while the audio is still being saved. The
link is in the saved recording, in `send_mandate.reply_to_message_id` when the
daemon sends the transcript, and in the ordinary send otherwise.
`voice_operation` stays unchanged. The capability is checked before the upload, before the transcript
leaves and on every Retry. Without it the recording stays a failed row with
Retry and Discard. The label it locked closes once Retry brings the recording
through.

Registered chat checks the original thread, stream and session generation
again before dispatch, including retry and reconnect. When that check fails,
keep the original draft or pending send for recovery. Never route it to a
replacement agent automatically. After reopening the thread, a new tap
checks the current agent again. Saved thread messages keep their original protocol and
destination. When the service offers it, Send reopens a finished thread at the
revision it shows; a choice saved earlier is kept exactly. Checking delivery
status is read-only. If the answer to such a send is lost, a fresh read shows
another revision and a second lookup still does not find it, the message comes
back as a draft with Resume under the same request ID. Nothing is sent by
itself, and one ID is never saved twice. Edited words get a new ID and
can arrive as a second message. After rare races (a late answer on a connection
kept open, a desk reversal of a filed reply, a saved copy that reopened the
thread) the row can end as a draft, or stay on Sending beside the delivered
message. In a thread merged meanwhile the words may come back, but have to be sent
in the surviving thread by hand.

### Photo attachments

The composer accepts text, one to five synthetic or user-selected photos, or a
photo-only message. Items are staged FIFO, removable, and bounded by
`MAX_CHAT_ATTACHMENTS`. Before upload, the client validates type/size and may
transcode HEIC to JPEG. A failed upload leaves the selection with its
original draft or retained send. In a saved thread the preview, locally
admitted send and delayed saved row share the same request identity.
Saved replies and thread openings keep staged selections in memory for
the owning account. Switching accounts clears stream-only selections.
Unsubmitted selections do not survive a process restart.

The plus button opens camera, photo library and, on iPhone only (not iPad),
Files ("Choose file"). The open menu is one row taller so the Files button
never sits on the mic or Send. Files uses the system document picker with no
type filter, one file per pick. The bytes decide, not the reported type. The
accepted formats are JPEG, PNG, HEIC or HEIF, WebP and GIF (first frame). Every
other file gets "Only images can be attached.", even a format the phone could
open, and so does an accepted format that will not decode. A source over 25 MiB
gets "Each image must be 25 MiB or smaller." before decoding. An accepted image is measured, compressed once
like a library photo and staged as the same item, so preview, remove, limits,
failed send, Retry and discard are the photo path. Only the picker's copy in the
app's cache or tmp folder is deleted afterwards. A binary without the picker
shows "Could not open Files."

Documents. In a direct chat with the front desk or an agent, while the current
connection's snapshot lists `operator_documents_v1`, Files also attaches a
document. The extension decides, never the reported type or the bytes: `.pdf`,
`.zip`, `.3mf`, `.stl`, `.step`, `.stp`, `.scad`, `.txt`, `.csv` and `.md`.
Every other non-image file then gets "This file type cannot be attached." A
thread chat refuses a document with "Only images can be attached in a thread.",
so does a reply under a label in the assistant chat, at Send also for a document
staged before Reply (Cancel lets it go out as an ordinary message), and without the ability a document gets wave 1's "Only images can be attached."
An empty file gets "Empty files cannot be attached." The ability is forgotten on
disconnect and a daemon restart; the daemon checks again whatever the phone
believes. A document is copied at its original bytes into the app cache
(`composer-documents/`) and shows in the strip as a file chip with its name,
size and X. The mic is off while a document is staged, because a voice message
cannot carry one. One message is at most five items and 20 MiB, photos after
compression plus documents, refused before staging with "Files in one message
must total 20 MiB or less." in either pick order; a photo is still at most 4 MiB.

A message with a document is saved in the durable outbox with each file's name,
size and place, and the composer's cache copy is deleted once the outbox holds
its own (and on X). It is sent upload first and never through the
send-on-my-behalf mandate. Each document goes up as a managed upload
(`purpose: "chat_attachment"` and its name) in 512 KiB pieces read 64 KiB at a
time from the outbox copy, under a request id saved before the first byte and
kept for that file in that message. Then one ordinary `send` carries each
document as `{key, upload_id, mime, filename, size}` under the message's own
`photo-` request id. A kill or a lost reply repeats the same ids, so nothing is
sent twice. Only a definite `attachment_missing` for that send starts one new
attempt: new ids, saved before use, every document of the message uploaded
again and one new send. Without the ability, or without the durable outbox,
nothing goes up another way and the row is "Failed sending" with Retry. A
damaged stored entry keeps its words and files and shows failed. Discard removes
the entry and its files, and sends nothing, also after a kill between the last
upload and the send. The operator's row while sending or failed shows each
document's name and size, no local path and no Save; the daemon's echo replaces
it with one file bubble, also after a restart.

Wire attachments contain a blob key, MIME type, and optional dimensions/size
and hash. Local `file://` preview URIs are display-only and never go over the
wire. A user bubble renders media above its caption and retains local preview
fields through server reconciliation.

## Send while working and interrupt

If a send occurs while `turnWorking` is true, append a queued optimistic row
with its own `optimistic_id` and preserve the request id. The provider adapter
owns FIFO release when the active turn becomes idle. Queued rows are not
editable or removable in the default UI. Once acknowledged, a queued row uses
the normal sent-user-bubble style.

The stop action reports a structured outcome such as `interrupted`,
`interrupt_unconfirmed`, `not_working`, or `coalesced`. The client never
auto-resends after an interrupt. A new turn identity re-arms the stop latch.

### Steer now (agent chats only)

While an agent chat works, a `Queue` | `Steer now` row sits above the composer
(default `Queue`, back to `Queue` after every send). It is absent when the agent
is idle and always absent on the assistant composite chat, which never sends `urgent`.
`Queue` is the send above. `Steer now` inserts a plain optimistic row (no queued
marker and no replacement of the active turn) and sends it directly with
`urgent: true`, so the daemon sends one Escape before the message; it does not use
the held-send dispatcher.

Steer now and the stop action share one Escape per working turn through the same
latch. After either one, a further Steer now in that turn is sent without
`urgent` through the normal queue and the composer shows "Steer did not take;
queued instead"; a further stop is a no-op. A failed interrupt request or a
steer send that never reached the wire re-arms the latch. The notice also shows
when the steer's `send.result` still carries `provider_queued: true`. `urgent` is
first-dispatch only: retries, reconnect replays and held sends never carry it.
The stop action does not clear the provider queue; while queued rows remain the
composer says "Stopped. Queued messages run next".

## Optimistic user messages

Send clears the local composer and inserts a synthetic USER event before the
transport promise resolves. The event has a non-server origin, stable
`optimistic_id`, pending status, and optional attachment previews. Transcript
item ids use server sequence for server rows and the optimistic id for client
rows.

A server USER event reconciles when stream id, text, origin, and a bounded
timestamp window match. The reducer replaces the optimistic row in one state
update. Snapshots use the same matching pass and preserve unresolved pending
rows. When the reconciliation window expires, the row remains visible with a
failed status rather than disappearing silently.

Operator USER rows with client origin, an optimistic id, or structured
provenance stay visible even when their text matches a Codex starter
suggestion such as "Use our claude for this". Only legacy rows without that
provenance use the starter-suggestion filter, consistently across live events,
history, snapshots, rendering and diagnostics. Helper-shaped USER summaries can
update the session preview; transient noise remains suppressed.

## Copy and peer messages

Message and code bubbles use native long-press selection/copy. Visible per-row
copy buttons are unnecessary; a short confirmation is sufficient.

Native selection is per-bubble: on iOS each message body is its own selectable
text view, so a drag-selection cannot cross message boundaries. To copy text
spanning several messages, the chat action sheet (`⋯`) offers **Select text**,
which opens `ConversationSelectionOverlay` — the whole loaded conversation
flattened by `conversationSelectionText(transcriptData)` into one selectable
`<Text>` block (chronological, each row prefixed `You:`/`<sender>:`, empty rows
dropped). Each message has the words the chat shows for it (`rowShownText`), with
times in the device zone. There a native drag-selection spans messages, and
**Copy all** copies the entire conversation as written, original UTC text
included, through the normal `handleChatCopy` path with the usual confirmation.
Per-bubble long-press copy is unchanged.

Trusted peer messages render as a collapsed `bubble:agent` card with a sender
label and one-line preview. Tapping expands it and long-pressing copies it.
Malformed protocol payloads and housekeeping rows remain hidden. A local USER
event without a trusted peer envelope always remains the user's own bubble.

## Status indicators

Header and list status share `idle`, `working`, and `sending`. Working takes
priority over sending, which takes priority over idle. Working uses the fluid
elapsed value; fast text sends may delay the sending indicator briefly to avoid
visual strobe, while attachment sends can show it immediately.

## Session creation idempotency

One explicit create-session intent must create at most one session. Enforce
this at three layers:

1. the modal disables and latches its submit action synchronously;
2. the screen keeps a synchronous in-flight guard;
3. the adapter receives an idempotency key and replays the terminal result for
   a duplicate key.

The payload hash excludes request and idempotency keys. A changed host/provider
tuple creates a new intent. Transport failure keeps the key for convergence;
an explicit retry after a terminal error creates a new intent.

## History backfill

The initial snapshot may be summary-only. A focused connected session requests
recent history, tracks fetched and in-flight ids, retries failures after 1000 ms,
and clears those sets on disconnect. A successful response is folded as one
historical batch so it cannot overwrite live working state. Emit a
`chat:history_backfill_rendered` signal only after a real content row exists.

A chat holds at most 1200 events. Above that the oldest by daemon sequence are
dropped, never the newest, and messages still being sent stay. An older page
applied by Load earlier lifts the limit for that chat
(`historyExpandedStreamIds`) while it stays open, also through a reconnect or a
snapshot. Leaving the chat clears the mark and the next event applies the limit
again. The front desk chat has no limit.

When the limit cuts a chat, the position for Load earlier moves to the oldest row
still held, and a start that was already reached is forgotten. An older page that
was requested before such a cut no longer joins the held rows: it is dropped and
the next Load earlier asks from the new position.

## Reconnect and bounded reads

A plain drop changes nothing on screen. The open chat keeps its rows, reading
position, working line and thread colours until the new connection's answers
replace them in one update. The earlier-history sheet stays open for the same
account and front desk identity and is not read again.

Each connection reads the focused chat's newest window once. When the front desk's
chat has no rows, its newest 25 messages come first in an answer of their own,
because its rows wait for the end of their answer. The stream's
focused refetch of 300 is that read; the screen's mount fetch shares it, and an
answered window of 300 stands for the catch-up. The front desk's tail waits for
the connection's inventory, at the latest its first snapshot, so it carries the
labels of its own rows.

A live row may arrive before the answer of a newest read (the foreground's
refetch, the follow-up read, or a mount fetch that shares one). The answer is
then merged, not refused: the chat gets the rows it lacks. A held row stays. If
the answer's text begins with the held text and goes on, the row gets the longer
text and the answer's `raw`, and keeps every other field; a text that differs in
another way changes nothing. A sent message that a row already confirmed holds
that row. The read counts as answered, with its labels, its Load earlier position
and its start mark: no further catch-up read is sent, a label read may follow.
The chat core's own telemetry still names such an answer rejected.

An overtaken answer of an earlier connection, of another session generation or
of another chat, and an incomplete one, are refused whole. The generation is
checked on every piece of the answer that names one; when none does, the one
known when the read was sent counts. If only one side is known, or a piece was
ignored because it named another chat, the answer is refused. When neither the
answer, the read nor the present session knows a generation, it is merged. A last
piece that does not fit its request leaves nothing behind, also not the
generation it named. A refused answer still hands its rows to a mount fetch that
shares the read, but the chat does not store them. A decided chat sends no second
read for it.

### After a dropped connection

The confirmed rows a chat holds are one run: from the Load earlier position to the
newest row taken into the chat no row of the service is missing. Rows the chat core
does not keep count too. `src/services/chatRuns.ts` holds the rule,
`pentacleStream.ts` applies it.

When a connection ends, in whatever way, every chat that has taken a row becomes
undecided. Rows may be missing above its newest one, so its live rows wait outside
the store and no piece of a newest answer is stored. Sequence numbers are counted
per service and do not tell whether rows of this chat are missing; one valid newest
answer does:

- Its oldest row is not above the newest one held, and its newest one is not below the
  position: it joins, and nothing leaves. It need not hold the newest row itself.
- It is full and starts above that row: rows may be missing between. The older
  confirmed rows leave in the same update, and Load earlier goes on from the
  answer's oldest row.
- It is not full and starts above that row: the service has nothing between. It is
  stored and nothing leaves. A waiting row in that space is one of an earlier session
  and is dropped.
- It is empty: the same, but only while no row above the newest one held waits. A row
  that waits and that the service does not have is one of an earlier session, and rows
  before it may be missing, so the answer then counts as failed. When its read was sent
  before a cut, it stores nothing and marks no start of history.
- It lies wholly below the position: it stores nothing and counts as failed.

The answer comes in pieces, the newest first, and its last one can be a minute behind the
first on a busy service. A chat does not wait for it: once the pieces so far reach its
newest row held, they join by the first point above and the chat is decided. The later
pieces are stored with the end of the answer.

The rows that waited are stored next, in the order they came. A live row below the
position that the chat lacks is dropped, because Load earlier brings it. An answer
is valid when it is complete, not limited, had no piece ignored, holds only numbered
rows of this chat and names the present session as above. An answer that is not
stores nothing and marks no start of history. The service works an answer out
from one session, so all its pieces name one generation, and pieces that already overlap
the rows held may decide the chat before the last one comes. Only a chat that holds nothing takes the
pieces of its first read as they come, up to one that fails this check. On a decided
chat a full answer cuts in the same way when it starts above the newest row held at the
time its read was sent, or above the newest one held when it is stored. A page of older
rows that was asked before a cut is dropped, and Load earlier asks again.

The limit of rows in a chat takes the oldest ones out. The position then moves to the
oldest row left, whatever else came in the same update.

The chat in front is read as on every connection. Another chat gets a read of 25 at
its first waiting row, two chats at a time and the front desk first, without a read
of 300 behind it. Pressing or opening the chat meanwhile takes that read over, and the
read of 300 follows. A failed read is asked again at once, after 1 second, after 3 and
then every 10 seconds, while the chat is in front or has rows waiting. When rows have
waited 15 seconds without an answer they are shown, and the older ones wait behind
Load earlier. Rows that would show nothing do not count: the older ones stay until one
comes that shows something. At most 1200 rows wait in a chat; above that they are thrown away, and
an answer older than the newest of them decides nothing.
A waiting row moves its chat in the list of chats, at most once in each batch window.

No row leaves under a reader's eyes. A chat is held (`holdPentacleChatRows`) while its
own view does not rest at the newest message and while the Updates tab is in front. The
view holds while it stands above the newest message, while a finger is down, through a
drag and its run-out, through a jump to the newest message until it arrives, while the
walk to a linked message loads, and while a return to a linked place is pending, which
counts as standing above. A drag without a run-out ends its hold after 150 milliseconds,
a jump that does not arrive after 2 seconds, and an app in the background ends every
gesture. The end of a drag or run-out also ends a touch of one finger, whose own end may
never come; of several fingers the last one ends it. Leaving the screen ends the view's
hold (`src/services/chatReaderHold.ts`).

Under a hold a joining answer is stored as usual. The list shows the newest rows, so its
window grows by what comes below the oldest one shown, for live rows too, and the rows
being read stay in it. The limit takes nothing out of the chat until the last reader has
left, and counts again with the next row. An
answer that calls for a cut is not kept: the chat becomes undecided, remembers the row
above which rows are missing, and later answers are compared with that row. When the
last reader leaves, one newest read decides, 300 for the chat in front and 25 for
another. The 15 seconds stand still under a hold and start anew after it.

The chat in front shows when newer rows may be missing (`chatBehind` in the state). It
is behind from the end of a connection until it is decided. After 3 seconds, or at
once after a failed read, a spinner stands below the newest message, without words. A
new connection does not start the 3 seconds again; under a hold they stand still. The arrow to the newest message counts waiting rows with
the new ones. While the chat is behind, the session's last text is not shown as a row
and the screen's own check for lost rows sends nothing. A chat without
a row to show has the spinner in its empty or loading place, in an empty one at once and in
place of "No messages yet.". A chat whose newest page holds nothing to show offers Load
earlier there. When a cut leaves nothing to show, one older page is asked by itself;
what lies farther back takes a tap.

A message the phone sent never leaves. Not confirmed, it is always shown. Confirmed by
a row below the position, it is kept out of sight and stands in its place again when
Load earlier brings that row. An echo that has to wait settles its send at once, and
one that is thrown away or lies below the position still confirms its message, by the
same match as a stored row.

Limits:

- A frame lost while the connection stays up is found only by the next newest read.
- A chat that missed rows and gets none afterwards stays as it is until it is opened.
- Rows missed in an earlier session can never be loaded: the service has only those of
  the present one. While the present one is shorter than the read, the rows held stay
  and the new ones stand right after them, without a mark.
- An ordinary answer that the service worked out before a held row grew can put the
  shorter text back until the next read or copy of that row.
- When one row confirmed two sent messages the chat shows two bubbles. That is known only
  while the phone holds the chat: when the whole chat is let go to save room, or a
  session list leaves it out, the row comes back as one bubble with both texts.

A reconnect, first inventory or general refresh rechecks the newest colour
window through the tail or one colour read. Legacy publications still request
this read. On advisory refreshes older loaded rows keep the colours of
their own history read. History answers a trigger overtook get a colour read
of their own windows. Rows answered without labels before the first inventory are
proven with the newest window by that inventory's proof; such a row farther back
shows its colour after the chat is opened again. Colour reads go one at a
time and use at most three older reads in 65 seconds. A waiting window that another
waiting window covers is not read on its own, so a burst of replies is proven
by one read once there is room.

Supplementary thread records are held like the colours for the
same account and front desk identity through a plain drop, retired with them.
While the chat is focused they read the thread list on each new connection, on
each changed notice and on a tick every 120 seconds; not focused, they read
nothing. A list read then reads a thread's record only when its row changed or
left the list, or the thread is outside the list. A thread whose row left the
list keeps its decoration only if its record is read again. A new linked row
on the same connection reads only its own record, against the list already held, and
reads no list. The tick restarts with it: the next list read comes 120 seconds
after the last list the labels kept, then every 120 seconds. A list read by a
changed notice does not move a tick that is already set. A new linked row
normally comes with a changed notice, which reads the list anyway; if that list
was still out when the row came, its answer
is dropped and the list is read again at once.

Looking for a linked message reads at most three older pages on the connection
it started on. If the message is still not loaded the chat stays where it is and
takes the not-found path. A reconnect does not restart the walk; opening the
link again does.

A service can answer at most six older reads per stream and connection a minute.
An answer marked `history_limited` is a pause: the cursor and the older-history
mark stay, the walk stops and a later pull may continue. An empty answer to the
reader's own paging without that mark is the start of the chat, however many
reads the phone has sent. A linked-message walk's own further
pages (pages 2 and 3) wait for room under the phone's own count of older reads
on that connection. A blur ends that wait: the walk pauses and goes on within
its three pages when the same chat comes back on the same connection. Leaving the
chat or a connection change ends it. The first page of something the user started
(a link tap, a pull in the chat) and every pull of the user's are always sent:
they are the one exception to the cap. An older page
the 1200 event limit cut off on its way is dropped also when it is limited: it
moves no cursor and no start mark, and the next Load earlier asks from the rows
held.

An accepted title or color change updates every loaded named publication
for that same thread, including queued rows. A notice during a named history
read repeats the paired window once before advancing the cursor. A second
notice leaves the text visible for the same reader, keeps existing names and
discards superseded label evidence. A colour window the service limited at every try keeps its
colours and is read again at the next trigger. After a plain drop the
reconnect's newest window proves its rows again; only its older rows outside that
proof are proven again when the chat is opened again. A correction does not
reach rows in an open earlier-history sheet. A publication rename shows when its
history is refreshed. Older services show a rename at the next list read. The lead is
not in the list row, so a reply arrow can name a lead that has moved until it is
tapped: the tap re-reads the record and refuses, and the label takes that record,
so the next tap goes to the new lead. The Status log on the hidden Updates route
is not bounded: a demand goes on until it finds a status, and its pages are not
checked against the phone's count of older reads. A limited answer there is
still a pause, because that is in the stream. A changed notice that arrives while a new row's record
read is out, followed by another membership change before that record answers,
can be lost until the next tick: titles and marks can then be up to 120 seconds
late.

## Questions

The session view combines visible pane questions and open durable questions
into one list. Option taps update local state; only Submit resolves a question.
Multiple-choice selection enforces min/max bounds, custom text is mutually
exclusive with predefined options, and cancellation leaves the question open.
Answered projections stay next to their ask row and share one notification id.
The Updates tab may hide question records because their owning chat renders
them.

## Telemetry

Telemetry is local structured metadata, not a content source. Useful events
include:

- `chat_surface:trailing_blank_dropped`;
- `chat.compose.optimistic_insert`;
- `chat.compose.optimistic_reconciled`;
- `chat.compose.optimistic_failed`;
- `chat.session.first_event_after_send`;
- `chat.session.spawn_summary_applied`;
- `harness:row_rendered` for render-level test evidence.

Do not include message bodies, credentials, absolute paths, host inventories, or
private URLs in telemetry. A render beacon must carry only a bounded prefix or
digest.

## Chats list preview

The one-line row preview in the Chats list and sessions drawer shows the latest
message as the words its Markdown renders to: bold, italic, strike, link and
image markers and heading, list and quote prefixes are dropped, and code spans
keep their content without ticks. It uses the same rule as the web sidebar
preview. The transcript keeps full Markdown. The rule runs in the mobile list
selector (`selectSmartChatList`) over the shared core's whitespace-collapsed
preview; moving it into the shared core is a tracked follow-up.

## Shared-core parity

When Pentacle Web and mobile use a shared core, keep one decision surface for event
interpretation, transcript selection, optimistic lifecycle, working metadata,
question projections, and ordering. Consumers should move through reviewed
public releases together and must not fork these decisions locally. The parity
contract is behavioral; no private commit, remote, or source pin belongs in
this document.

## Voice input

The shared `ComposerBar` receives the selected `streamId` on both the session and
unified feed. With an empty text/photo draft it offers the microphone; typing or
staging a photo restores Send. A missing destination disables the microphone.
Starting capture dismisses the keyboard. The recording strip shows Discard,
elapsed time and live metering; scrolling and navigation leave capture running.
The root recording overlay offers Return and Stop and send outside the origin
chat. Permission denial and native start/stop failures are visible.

### Voice mode visuals

The voice visuals use shared mic, spinner and waveform glyphs mapped onto
the existing glow-capsule composer:

- The mic glyph is the mock's outline `MicGlyph`
  (`src/components/voice/VoiceGlyphs.tsx`), shown in the Send slot when the draft is empty.
- While recording, the capsule is the mock's field. It takes the recording tint
  (border green `66`, fill green `0e`, stronger glow) and holds the strip itself,
  with no nested frame. The strip shows Discard ✕, a 1 s stepped blinking dot,
  a tabular `m:ss` timer, and the last 46 metering bars. Bars are 2.5 wide,
  height = level × 26, opacity 0.45 + 0.55 × level, and each new bar grows in
  over 180 ms. The Stop and send button is a filled 40 pt green circle with an
  ink mic and two 1.4 s pulse rings offset by 0.7 s.
- The pending row is right-aligned. Its caption shows a muted 9 pt ring spinner,
  `TRANSCRIBING` (mono 9, letter-spacing 1) and a small ✕ above the voice bubble
  (play glyph, 30 bars, duration). Failures keep the amber message with RETRY.
- The transcribed caption is a green mic glyph plus a green mono 9 duration.
- The cross-chat overlay uses the same language: a beveled chip reading
  `RECORDING · m:ss · RETURN ›` next to a 34 pt round stop button.

Message timestamps stay centered, as on every other row, so the caption does
not repeat the time. `voiceMockFidelity.test.tsx` checks these values.

`voiceRecordingEngine.ts` adapts native capture to the process-owned `VoiceRecorder`.
The capture profile is AAC/M4A, 16 kHz mono, 32 kbps, with a five-minute cap.
Tap and cap use the same stop subscriber. An interruption pauses capture; an
active take continues through background and lock until stopped or capped.
A failed native stop pauses automatic polling and retains the take for another
Stop or Discard. The app enables iOS background audio capture.

`voiceDelivery.ts` owns the pending takes outside screen lifetimes. Stop inserts
a waveform row with `TRANSCRIBING`, then `runVoiceUploadTranscribe` uploads the
file and calls authenticated `transcribe_blob`. Before text dispatch, Discard
removes the row, deletes the file and prevents late completion from sending.
Upload/transcription failure or empty text leaves a failed row with Retry and
Discard. Retry preserves the transcription request ID and recorded origin.
The first saved take owns the typed prefix. The app clears only the
original draft revision. A failed transcription or outgoing save shows
the words on the failed row. Retry uses that row alone. Silence and
discard before dispatch return the prefix once, ahead of later edits in
the original chat or addressed thread. Removing a local copy or checking
an uncertain delivery never returns words.

Startup cancellation, X and removal of held recordings all use the same
check. A recording with typed words can be removed only after delivery
is confirmed or the original account's draft durably owns the words.
A saved transcript alone proves neither. If the return fails, the row
keeps the words for Retry. Discarding held recordings leaves drafts alone.

The take and draft are separate files. The phone saves the take before
clearing the draft. On return it writes the recording ID with the draft
before releasing the prefix in the take. Recovery checks the original
account, composer key, draft revision and recording ID to finish an
interrupted move. Identical words typed again count as a new edit.

For local transcription the phone saves the complete outgoing message
in the take. In the same write the typed prefix moves from the draft to
the saved dispatch. This preserves the words even on older recordings
without a draft revision. X keeps an unconfirmed message with typed
words visible and says “Not removed yet. Delivery is not confirmed.”
If the current connection finds no receipt, the original agent is gone,
or the server confirms it did not land, X saves the words back to the
original draft before removing the local recording. If that write fails,
Retry keeps the complete saved message, even after a restart.
Discard also works with damaged audio when the manifest proves there
are no typed words. If one removal fails, the phone still tries the rest.
Server cancellation can retire the empty server placeholder only. The ordinary
optimistic row and its retries use the saved message and voice metadata.
For server transcription the existing send mandate owns delivery. A
confirmed cancellation or empty transcript can return the words. A
pending receipt never holds the composer.

Lifecycle evidence uses tagged `chat.voice.*` events with `mobile_voice`, the
voice spec's `bug_ref`, origin stream and recording identity. Focused coverage:
`voiceComposerJourney.test.tsx` (real session/shared/unified composer, pending
cancel and destination change), `voiceDelivery.test.ts` (retention/retry/empty),
`voiceSendMetadata.test.ts` (actual wire, optimistic caption and retry), and
`voiceRecording.test.ts` (cap, metering and stop lifecycle).

## Thread list

The full-screen thread list opens on all lanes, newest first. One line under the
heading holds the lane filter and the order. Lanes are chosen by stable ID, so
equal titles stay apart; No lane means filed in no lane, and a thread whose lane
is unknown shows under All lanes only. A row counts as Needs you only when the
current authorized overview, or briefly the last confirmed one, reports
`waiting: true`. Those rows stay first in
both orders, and a row without an activity time is last in each group. Unknown
attention is not marked; it never creates a zero claim. A row holds title and
time, then preview and lane; the lane is left out while one is chosen. Bounded
`status_preview` is the only progress line. The shared list decoder drops a
malformed optional fact independently. Ordinary pending refresh keeps the last
authorized facts.
A saved row whose lane name is still being read leaves it blank; Lane unavailable
is shown only after the live list answered or failed. An empty list shows a
spinner while it is read and says so once it is settled. A failed list read stays
settled through a visit to a thread; only another list read or a success ends it.
The menu offers a lane by its verified title, never by those words, and a chosen
lane keeps the last verified one. The lane and order buttons are drawn 30 points
high and take a 44 point touch.
`threadListCache` owns the list for every surface: the kept rows, the live answer, the
read under way, what was refused and one filing per thread. A surface keeps no list of
its own; through `useThreadListRead` it asks for a read while focused: on focus, on a new
connection and when the service says that thread origins changed. There is no timer for
reading; notices during a read, the first one on focus or a new connection included,
share one more read after it. Only notices wait like this: the scheduled refresh of an
open thread and an explicit refresh, as after a new thread, read at once and may overtake
a read that a notice started. Then only the newest successful answer counts. A refusal is
the exception: also one to an older read on the present connection empties the list.
A denied or removed thread and an unauthorized list clear the affected rows on every
surface, also when the surface that asked is gone or the thread labels asked: the
transport announces a refused list with the account and connection it was asked on, and
only a refusal on the present ones counts. Only a read asked for later can restore them. After sixty seconds without a successful refresh, attention becomes
unknown until the next authorized page.
Lane name, lane filter and colour of a row come from one filing: the verified one with
the highest sequence, whichever read proved it. Two lanes for one sequence leave the row
in no lane, with a neutral mark, until a newer filing.
The last confirmed list stays in memory and paints on the first frame with its
Needs you rows and lane colours, for display only: nothing that opens a link, sends
or asks reads that attention. One minute after the list first shows it without a live
answer it is retired; leaving, returning and reconnecting do not restart the minute,
and a read behind an open thread does not start it.
A saved colour is a palette key verified for that thread's own filing, so the theme
paints it again, and a newer filing, a conflict or a lane that no longer resolves
turns the row neutral. Back and same-account
reconnect retain the chosen lane, the order and the scroll offset. A replacement account
starts with a new position and read authority.

A live row may name its `qualified_lead` (`stream_id`, `generation`). The row shows the
working spinner before its time while exactly that session is working in the session
list the phone already holds. No lead, no match or the assistant's own stream shows
nothing, the order does not change, and the saved list keeps no lead. This adds no read
and no timer.

### Open threads on the assistant's chat

One line of chips under the assistant's header holds every open thread: those that need the
operator, then those working, then the rest, newest first. A thread that needs the operator
while its lead works shows both marks. It uses the same read, saved list and one minute
limit on saved attention as the Threads tab. A tap opens the thread's own route, once
per visit, and Back returns to the assistant. Chips do not open while disconnected. The line is
absent when no thread is open.

## Saved for the next start

`src/services/savedThreads.ts` keeps one file, `saved-threads-v1/threads.json` in Library/Caches: the
thread list (200 rows), the front desk chat and the 20 threads opened last, 50 messages each, 1 MiB in
all with the oldest going first. After a restart or without a connection the list paints from it, and
`SavedCover` lays the saved picture of a chat over it until its live rows are there.

The picture holds every part the live chat drew last, and each part is drawn by the component of the live
chat in a still form, so the first frame is the chat as it will stand: rows of every kind (`StillRow` draws
`TranscriptRow still`) with photos from the phone's own fetched copies, the lines under messages (objective,
checks, decisions), filing cards, the overdue note, thread labels with their Reply arrow and quoted words, the
closed card of an answered question, the open question card or the quiet recap below the newest message, the
thread strip, the text field, the header with its lane name, Status button and menu mark, and the count on
the front desk's questions button. The forms are in `src/services/savedParts.ts`: display words only, built
field by field when saved and when read, so an unknown field does not get in.

The picture is only a picture. No link in it opens, no button acts, a still row asks the stream nothing and
reports nothing, and nothing of it reaches the stream, a text field, a read mark, an answer or a send.

The picture leaves when the connection, the sessions and the first confirmed rows are there. Some parts are
read after the rows: lines, notes, thread labels, questions, the recap and answered questions. Until the
service has answered about such a part, the live chat keeps it as the picture had it (`SavedPlace.shown`).
With the first answer the part is spent (`SavedPlace.spent`) and never comes back from the picture, also not
after a reconnect. A read that failed is no answer. `tests/savedChatGuard.test.tsx` opens a world with every
part cold and gives the service's answers one at a time, before and after the picture leaves: no word or mark
may come, go or change. A new part of the chat belongs in that world (`tests/helpers/everyPartWorld.ts`).

Not in the picture: a draft in a thread that is a record, the preview of a link to a catalog board, the
working line of an agent's chat, and the line Load earlier messages above the oldest row.

- **Protection:** `ProtectedFile.swift` writes only into a file that iOS keeps encrypted while the phone is
  locked (`NSFileProtectionComplete`), in a folder that no backup takes. When that cannot be proved, nothing
  is saved. The simulator has no protection classes, so only a signed build can show the class.
- **Never in it:** values shown with See or entered in a secret card, the action of a question, the answer
  a tap would send, words typed so far, waiting, failed or local rows, rows of other threads, files and
  photos. An open question keeps its heading, title, words and its choices with their descriptions. A typed
  card keeps the words and numbers of its body and of its choices, and the picture draws them with the body
  and the footer of the live card, closed to every touch (`StillQuestion`): never the value of a choice, the
  address of a link or a picture. A plan, a report, a review, a typed card with a picture and a question
  whose words show a credential keep their title only, so such a card is lower in the picture than live; a
  secret card and a card for a code keep only their header. An answered question
  keeps who asked, its header, the chosen answers and the text; a private one, or one whose words show a
  credential, is not kept. A text whose form shows a credential is replaced as a whole. One that looks like
  ordinary words cannot be recognised.
- **Removed in the same step:** sign-out, refused or revoked access, another account, server or protection
  mode of Home, a refused list. A history or thread request answered with a code that refuses the phone is
  refused access, too. After a refusal nothing is saved before the next connection. A refusal for one agent
  removes its question card from every copy. One thread goes when it is
  refused, closed, combined, led by another agent, missing from a complete list, or when the service answers
  that its messages are gone or not allowed, whichever surface asked and also when nobody has opened the thread
  since the start. Every part ends seven days after the service
  last confirmed it, on the disk and on the screen.
- **A removal that cannot be done yet** (the file does not go, or the locked phone does not open it) is noted
  in `saved-threads-erase-v1` in Documents, or in the key store when that fails. It is done before the file is
  read again. Only when the file, that note and the key store all refuse is nothing left to stop it.
- **Not a removal:** an address or credential that cannot be read, and a file that the locked phone does not
  open. The copy is hidden and tried again. While the address cannot be read the phone talks to the default
  server. What that server refuses goes from the copy when it is its own. The copy of another server stays.
- **Rollback:** a build without this module does not know the file. It has to delete `saved-threads-v1/` in
  Library/Caches at its start.

## Ordinary thread status and sources

Selected ordinary Threads details open directly on Chat. The header shows the
model and effort first, then the lane and any state other than open. The lane
shortens first. The model and effort appear only while the detail is verified
and the session list contains the qualified lead with its exact generation.
The fixed checklist in the header is the Status button. Its amber dot marks a
pending question. Opening Status covers the conversation with the Status sheet, on the chat's own
background and starfield. Words in the sheet are Rajdhani at 22 for the
objective, 17 for content and 13 for labels; only clock times are mono. An event
row has its kind and time on one line and its title below in full, without a line
limit, and the objective's event carries the target mark in the lane colour. A saved fact's line
in the conversation is the same row, with a decision's point number in place of
the time and its own tap. The log's two filters are drawn 18 points high and take a 44 point touch;
a criterion row takes the 36 points it is drawn in. The registered Chat and ledger
transcript stay mounted with draft, media and native reading position intact;
covered conversation controls pass voice ownership to the global voice bar.

The selected contextual show identifies the physical, unmerged thread and its
current binding. The client reads `thread_ledger.thread.status` for that ID on
open, Status entry, filter change, foreground and reconnect. The response must
match the request ID, operation and thread. Objective, criteria, progress and
freshness come from the independent server fold. The criteria count uses only the
verified denominator and met count. Status and its inline event log use one
scroller; the footer names a message count, zero included, only when the service
sends a number.

The supplemental full timeline with `include_milestones: true` is independent of
conversation paging. The log merges authorized authored and supplemental rows by
time and groups by day. Decisions includes authored choices, superseded choices
and accepted design results from the loaded supplemental pages. Each feed has
its own More and retry action; a missing paired design review leaves event text
without a link. Contextual refresh retires an outstanding older milestone read
and revalidates the loaded window. Question and catalog data must match the
selected scope and current refresh. Refused optional actions recheck ordinary
contextual access before retaining the conversation.

A check reads after the message that carries its newest evidence: Met with the
Success criteria tick or Open with its ring, then the check's full words, ordered
among the other facts of that message by sequence. The conversation draws only
the checks of the current status, so a check moves when its evidence moves and is
absent while that message is not loaded. Older revisions stay in the Status event
log, labelled Criterion met or Criterion open, and still lead to their own
message.

When a first status read fails without being refused, the conversation keeps the
facts and filing cards it holds as they are, so no row shrinks under the reader.
Until a read succeeds the Status button announces unknown progress and the
sheet reads Status unavailable, without the objective, criteria, events or update
time it held. A refused read, or a change of account or thread scope, clears
every fact at once.

A rename reads Renamed to and the title that event saved, in an interactive or a
read-only conversation. It reads Thread renamed when it has no usable title or
its source is missing.

A saved `scope` fact reads as one line after its source message, labelled Scope
set with a small ring in the lane colour and no number, and has the same label
and ring in the Status event log. A replaced scope keeps its line. The service
saves scopes only with its `thread.status.scope.enabled` setting on, and
`current.scope` is absent until one exists.

When the service sends `filings` on the first status page, the conversation
draws one card per status call, with a line for each spec, goal or lane it
created or updated and its name, in the chat bound to the lead's stream and in
the ledger transcript alike. No request is added. A card sits inside the row it
follows, by its saved time among the loaded rows, after a row of the same time.
One older than every loaded row stays out until that history is loaded, and
stands above the first row once no earlier history is left. A tap opens
`/pentacle/lanes` with `lane`, `goal` and `spec` parameters: the lanes screen
opens the lane once it is listed, then the goal and item screens once its
members are read, so a failed read leaves the lane screen with its Retry. Back
walks out of them. A spec or goal in no lane has no arrow and no tap.

An expanded decision shows its reason and an exact Show in thread action. A
source tap captures the filter, panel offset and visible record. Ledger source
keys use the complete timeline tuple. Registered Chat joins a server USER
request ID or ASSIST event sequence to its rendered event key under the verified
stream and generation. Native viewability proves the loaded target. For an
off-page action, the exact ordinary anchor read is verified before handing its
row to the shared transcript navigator. An arbitrary nearby row cannot satisfy
the jump. A failed action remains unavailable with Back to Status. Back restores
the captured sheet row and its native offset, while the shared navigator restores
the conversation's prior reading position.

Needs you uses a visible exact open question. A tap revalidates the question and
notification pair before selecting that inline card in the mounted conversation.
If the question is no longer visible or authorized, the card and jump are retired.
A proven waiting flag may still decorate the header chip while the exact card is
unavailable.

Accepted design links require both the authorized approval and its matching
review annotation. An authenticated Design catalog read on the selected surface and contextual
refresh proves a unique verified project and complete retained revision.
On tap, the original question, selected thread, project, revision, board and
screen IDs are checked against the question and the exact retained manifest.
The server's retained manifest must supply its `designs` board membership
metadata. All displayed PNG previews use the exact retained board and screen
URLs. A missing, pruned, mismatched or failed image loses the link while leaving
its authorized event text. The retained view provides Back and read-only
screens; no approval action is added to it.
