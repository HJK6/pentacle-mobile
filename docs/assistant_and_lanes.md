# Assistant and work lanes

How the always-on assistant and the work lanes list look and behave on the
phone. All screenshots use invented fixture data from the
[screenshot harness](SCREENSHOT_HARNESS.md); see [Capture notes](#capture-notes).
Source files and tests for the assistant tab are listed in the
[assistant shell guide](assistant_shell.md).

## Always-on assistant

The first tab is the assistant's conversation. The tab and header use the
assistant session's display name (default **Zephyr**). Most screenshots use a
session named **Assistant**; the expanded-specs image has no assistant session
and shows the default name. Setup is in the README's
[Always-on assistant](../README.md#always-on-assistant) section.

<p>
<img src="images/mobile-assistant-home.png" width="260" alt="Assistant tab: header with Sessions button, assistant name, 4 LANES and 1 Blocked, Questions button; the conversation shows lane update cards for an unblocked lane, a decision, a milestone and a completed lane" />
</p>

- **Header.** The assistant's icon and name, a working/idle status
  ring, the open lane count (**N LANES**) and, when any lane is blocked,
  **N BLOCKED**. Tapping the icon, name or lane count opens the
  [work lanes list](#work-lanes). Right: the voice mic and the **?** Questions
  button. Its badge counts pending questions from every chat, including the
  assistant.
- **Conversation.** The same transcript, composer and voice input as any other
  session. When the daemon publishes a lane update, it appears in the thread as a
  card with its kind (**LANE STARTED**, **LANE Blocked**, **LANE UNBlocked**,
  **DECISION**, **MILESTONE**, **LANE COMPLETED**), the lane title and a one-line
  summary.
- **Threads.** Under the header the assistant tab lists your open threads. Tap one to open it.
  Open the Threads tab to browse threads or start a new one.
  Agent chat links and the Questions deck's See chat action open individual chats.

<p>
<img src="images/mobile-assistant-questions.png" width="260" alt="Questions overlay showing question 1 of 1 from an invented session, with two options, See chat, Skip and an unanswered count" />
<img src="images/mobile-session-status-card.png" width="260" alt="Status card for an invented session: goal, context use, plan with three of five steps done, latest update and a spec list with one issue" />
</p>

- **Questions.** **?** opens one deck with every open question across chats, one
  question per page. Answer some and submit, skip, or use **See chat** to jump to
  the asking chat. Details: [Questions overlay](QUESTIONS_OVERLAY.md).
- **Status card.** In a session that publishes a status card, tap the header
  title to open it:
  goal, context use, plan steps, the latest update and spec progress. On the
  assistant tab, the header opens the lanes list instead.
  Tapping the latest update opens the update log, oldest first. A service that
  knows `status_log_v1` puts only the newest updates in the chat's row and
  their full number in `status_card.updates_total`. **Show more** above them
  then reads the whole log once (`inspect_stream` with `event_tail: 0`), and
  the entry being read stays in place. The button reads **Loading…** while the
  read is out, and **Try again** if there is no connection, the read fails or
  30 seconds pass without an answer. An unanswered read does not close the
  connection. The loaded log is held while the status card is open, for that
  chat and session generation. Later updates join it by the row's number, or,
  once the service's log is full, by the time of its last entry; an update with
  that same time cannot be told from it then and is not added. When the row
  does not show that it reaches the loaded log, as with five new updates in one
  frame, the log starts from the row again and offers **Show more**.

## Work lanes

Lane state words come from the daemon's stored state.

| Daemon state | Mobile label |
| --- | --- |
| `active` | In progress |
| `paused` | Paused |
| `blocked` | Blocked |
| `paused` with `parked` | Parked |
| `done` | Done (history and detail) |

A scheduled observation shows **Waiting** until its review time. Open the item
to see the time, reason and next check. An expired or interrupted observation
shows **Review due** under **Needs you**. Missing review data shows
**Unverified**. A separate blocker stays visible in the goal and its progress
bar. Older servers can still send a valid wait on a blocked item. An attached
lead does not change an active wait. The item shows the full UTC review time
and the full next check when the compact line is absent.

For other items the stored stage supplies the label, with or without a lead:
**Backlog**, **Analysis**, **Ready for dev**, **In progress**, **Needs QA**,
**Blocked**, **Done** or **Deprecated**. An item in progress or in QA sits under
In progress, never under Not started. **Working now** reflects current activity
on top of that, and **Waiting on you** marks an open question. **No agent
assigned** appears on an item in progress only when the server counted its open
seats and found none. Finished and dropped items show no hours left.

The bar on an item's page counts every acceptance check. **Resolved** means
passed or waived. The line below it names the results, and the list is sorted
the same way: checks left, tracked, parked, waived and, folded, passed. A
finished item with open checks says how many are **unverified**. Results are
named only when the server's counts agree with the total and the listed rows.
Otherwise there is no bar, only the number of checks. The rows stand without
counts, and a line says that the list is loading, incomplete, out of date or not
confirmed. An item with two checklists has no bar either: the page says that its
checks cannot be read, and why. An older server may count an open
check as done: the activity then only says **Checklist updated**, and the short
bar in a goal's list shows that server's own count.

The map draws every non-parked lane or its project; parked lanes stay in the
Parked lanes fold. A project takes one map place and one list entry, with its
unparked lanes kept in the project's stored order. It is exactly the screen width, capped at 440 points (the operator's
phone), never scrolls sideways and draws nothing outside its width.

- **Single ring.** With no idle or paused lanes and at most six working or
  in-progress lanes, the approved map: 52 point rings on a 108 point circle with
  names and ages under them.
- **Two circles.** Otherwise up to six busy (working or in-progress) lanes sit
  on the inner ring: 46 point rings on a 94 to 98 point circle with the name and
  age under each. With more than six, lanes with an open question come first,
  then working, then in progress, each by last activity. Every other lane goes
  on one outer circle with the hub as its centre: a 40 point ring with the name
  under it (at most two lines, no age). Busy outer lanes keep the green ring,
  progress arc and question mark, and a working one keeps a short stub of moving
  dashes towards the hub; quiet outer lanes are muted. Busy outer lanes take the
  places nearest 12 and 6 o'clock, then quiet lanes follow by last activity.
- **+N.** Entries that do not fit fold into a dashed `+N` on the circle. Quiet
  lanes fold first, least recent first, into a muted `+N`; busy lanes fold only
  when they alone fill the circle, into a green `+N` with the muted one beside
  it. A folded project counts once. Tapping `+N` scrolls to the top-most lane card
  of the entries it counts; when it counts a quiet lane it opens the Quiet lanes
  fold and scrolls to it.

A project is placed at its first unparked lane in the frame. Its icon comes
from the project, while its class, most recent activity and needs-you signal
come from its unparked lanes. Dots around its mark show each lane's status.
Tapping the mark opens the lanes on the same circle; tapping the background or
hub closes them, and another project switches directly. The hub, outer radius
and map height stay fixed. Motion follows the circle over 460 ms, or jumps when
Reduce Motion is enabled. A project lane keeps its project title in the lane
header, and parked lanes stay in Parked without a project heading.

Opening, switching or closing a project moves only its own ring. On a map 440
points wide, the map measures the native text lines. Only crossing captions can
turn the inner ring. It uses the smallest clear turn up to 45 degrees, or the
least overlap within that range. The project heading stays visible.
If a quiet outer name still crosses another label, it disappears until the
project closes. Its button stays in place with its accessible name and action.
Only on a narrower map does an outer place that an opened inner
project's names would cover fade where it stands, and it cannot be pressed or
reached by accessibility until that project closes. An opened inner
ring holds at most eight entries. The map ends each move itself: by the
animation's end callback or by its own timer 120 ms after the 460 ms move,
whichever comes first, and at rest it draws the end state in plain views that
no animation feeds.

In the list, a project heads its lane cards in stored order in the section of
its busiest lane. Cards whose class differs from the project show that class
before the age. Within every section, entries needing an answer come first,
then entries sort by most recent activity with frame order breaking ties. The
list holds the order of entries that stay in a section during live updates and
sorts afresh when reopened or returned to. A project's time is its most recent
lane's time. Last activity is `state_at` for a paused lane and `progress_at`
otherwise. The core's `lanesMap.ts` owns grouping, ordering and map geometry;
the outer search uses the app's coarser radius and angle steps.

Open Atlas from the tab bar or the assistant header. The header counts lanes
working, in progress, needing an answer and quiet (idle plus paused). Home shows,
in order, the map, one Updates tile, lane cards under Working now and In
progress, then two collapsed rows: Quiet lanes and Parked lanes. A card has the
lane's badge with its goals-done arc, a static `?` when the lane has an open
question, the lane's newest update as its line, one bar of goals done, being
worked on and blocked with hours left, and at most two lead goals with their
hours and day. Lead goals come from the inventory's goal previews alone,
skipping finished and parked ones; home makes no lane-detail request. Home
never shows a question card.

A lane screen shows the newest update as lead text, the lane bar, a counts line
(working, blocked, waiting, not estimated), the open question card, the lane's
Updates tile, then goals grouped as Working now, In progress, Blocked, Up next
and Waiting, then Parked, Finished and Finished earlier folds. Goal rows carry
no numbers and no rail.

A lane with slices shows, where the goal sections start, one heading per slice
that has goals, in the order the service sends them; the app never orders or
names a slice. A heading is one button: the slice's name in the bold title face
(two lines at most), at the right "N goals" counting every goal of the slice
(open, parked and finished) and a chevron, and under the name the state line,
the slice's working, in progress, blocked and waiting goals, non-zero parts
only ("2 working · 1 blocked"). It is spoken as name, count and state line and
carries its expanded state. Every heading is closed when the lane screen opens;
a tap opens or closes it and several may be open. Open slices are remembered by
slice id over a visit to a goal and back and over a refresh of the lane's data,
and forgotten when the lane screen is left; closing a slice closes its folds.
An opened slice shows its open goals as goal rows in state order without state
headings, then its own Parked and Finished folds when it has such goals, beside
a thin accent line from the heading to its last drawn row. Goals in no slice,
or linked to a slice the reply does not have, keep the state sections and the
lane's Parked and Finished folds below the headings; Finished earlier stays at
lane level, last. A slice without goals is not drawn, and a lane without slices
looks as before.

The slices come with the lane's first page: every first page with no goal
filter (opening the lane, the restart on a detail change, a reconnect, a retry)
sends `with_slices`, and its slices replace the ones held; later pages keep
them. The service refuses the option beside any cursor or filter key, so it is
never sent with one, not even a null one. A first page refused with
`work_lane_slice_read_invalid` is asked once more without the option and the
lane draws without headings; a reply without the fields (an older service) is
drawn as before, with no retry. An edit of slices alone shows at the next such
read. The shared `laneSlices.ts` in the chat core parses the reply, groups the
goals and words the heading. Skip and the card's close button dismiss the card
locally and submit nothing; an "N open questions" row reopens it until the
Lanes area closes. A goal screen shows its summary, its bar with hours left and
day, its start date, hours worked and range left, the facts Blocked on, Waiting,
Done when and Next, its items by state (Done capped at three) and up to five
hold and decision updates. The item screen is the shipped spec screen.
`laneValues.ts` holds each value's rule; the spec's value table is its source.

### Updates and seen state

The app asks for `work_lane_updates_v1` in its hello. Until the daemon
advertises it, no feed request is sent and no tile or dot appears; everything
else works from today's fields. The home tile shows the inventory's
`updates_new` and `latest_update`; a lane's tile shows its own. The whole tile
opens the matching list (all lanes, or one lane). Lists group rows by day in
the phone's zone, page with `before` on reaching the end, and are the only
place an update opens anything: a goal, or in the all-lanes list the lane when
the row has no live goal. A row whose lane has left the inventory (a finished
lane) opens nothing. If the daemon stops advertising the feed while a list is
open, the list keeps its header and says updates are unavailable. Rows mark finished with a check, blocked with a
struck ring, waiting with a clock and decisions with a diamond; a new row has a
dot beside its time. Questions are never updates.

Seen state lives only on the daemon. Opening a list reads page one and sends one
`work_lanes.updates.seen` for its scope through that page's `head`; rows whose
`seen_mark` is null or equals the returned `mark` keep their dot for the visit.
A tile's line and a goal's hold and decision rows count as shown: when their
screen stops being on top (back, close, or opening anything but the tile's own
list), their unseen ids go in one request, at most 100. A lane's tile line
counts only once the tile is drawn. Hidden screens and app backgrounding send
nothing, a screen's lines go once when the Lanes area loses focus, and a failed
request is not retried.

Blocked is bright yellow and always carries a pattern: a hatched ring, a striped
bar, or a struck circle for an item mark and a home dot. Something moves only
where an agent is working now: the map link on home and the working item
mark on a goal. Only the top screen animates. Screens open from the tapped point and back;
with Reduce Motion they replace each other and nothing loops.

The shared core (`readableLanes.ts`) owns goal order and numbers, next and
later, lane class, lead goals, dots, item kind and the stop state word. The
normalizer reads the daemon's `parked` and `goal_road` lane keys; a missing or
malformed value hides only the element that needs it.

The `lanes:updates_hours` fixtures (and `_quiet`, every line seen and no question)
render the eight design originals over a fixture feed daemon whose seen
requests push a fresh inventory. The `lanes:roadmap_*` fixtures follow the daemon wire contract; `roadmap_projects` exercises both a busy and a quiet project, and the synthetic `lanes:rings` map has two inner and two outer projects. The older
`lanes:readable_*` fixtures still cover sparse and older wire shapes. The
[screenshot harness](SCREENSHOT_HARNESS.md) captures the real components; native
release validation remains separate.

## External work and lane activity

Optional daemon fields add words in existing slots. Lane `activity: working`
places a lane under Working now even without a live seat; parked and paused
classification still takes precedence. `waiting_on_dot` adds `waiting on <label>`
before the card age and header sub line, using the lane's `external.label` or
Dot. `blocked` adds `blocked` there. Parked lanes add neither word. Other
activity values keep the existing presentation.

Member `external` entries are detail-only. A working entry makes an unfinished
item working after the open-question check and counts as one more agent on it:
the item's "N on it now" count and the Working now section treat it as they
treat a working seat. The item screen has no separate row for external work. A
queued-only item shows `Waiting for <label>` in its row, including the small
Later and Done rows, unless blocked or waiting for an operator answer; review
entries add nothing. Other rows keep the lead's Status text.

Detail-only `latest_event` adds Latest immediately below Now only when its
stamp is newer than the item's progress, or progress is absent. It reads
`Review passed`, `Review failed`, or `Lead reported done`, followed by the
existing age. Same-observation inventory previews retain both detail keys;
a newer detail response replaces or clears them through `detail_revision`.
Malformed optional keys and unknown words never remove a lane or member;
malformed external entries are omitted independently. Missing keys keep the
previous screens.

The synthetic `lanes:readable_dot` fixture covers a waiting lane, a lane working
only through external work, all three packet states and all three report kinds.
`scripts/lanes-flow-v2-render.cjs` captures the added words at 390×844 and checks
that the long-title waiting card and its word-plus-age slot do not overlap or
escape the card. These fixture renders supplement the installed-client journey;
they do not establish native or live-daemon behavior.

## Capture notes

Captured 2026-10-26 from `81f820e402d49e07e3e7b664794ae85eff31c7b5` under
react-native-web (the [screenshot harness](SCREENSHOT_HARNESS.md)) in headless
Chrome at 390×844, 2× scale, UTC. These are web renders of the real screens, not
native iOS captures, and may differ from iOS in small details. Fixtures:
`assistant:lane_updates` (assistant tab) and `session:status_card`. The lane
flow described above supersedes those historical lane captures; current flow
fixtures and the layout driver are documented in the screenshot harness. The
assistant home capture predates removal of the Sessions button. The Questions
image uses the default populated fixture. The server ran
with `EXPO_PUBLIC_SCREENSHOT_HARNESS=1`, `EXPO_PUBLIC_HARNESS=1`,
`EXPO_PUBLIC_DISABLE_BIOMETRIC_LOCK=1`, a placeholder `EXPO_PUBLIC_HARNESS_TOKEN`
and `EXPO_PUBLIC_VOICE_RENDER_FIXTURE=1`, which gives voice an in-memory store
on web. Every image was
checked for personal names, real hosts and account details, and carries no
EXIF metadata.
