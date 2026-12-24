# Design and catalog dashboards on iOS

Open **Design** from the Dashboards tab to browse the shared design library
inside Pentacle. A Design preview in chat opens the linked board or screen; a
link to any other catalog dashboard draws the same card (see
[A dashboard linked in a chat](#a-dashboard-linked-in-a-chat)).
A Design chip opens Home. Use native **Back** to return to the originating
screen. The preview uses the recorded image attached to the message and keeps
the caption visible. If the image is unavailable, the text preview still opens
the linked design.

The shared catalog keeps the built-in ID `ui-review`, its current label, and
its membership, visibility and order. The iOS app displays the Design label
for that ID. The iOS list shows Design and then every catalog board that opens
in the app (see [Catalog dashboards in the app](#catalog-dashboards-in-the-app));
other boards stay hidden on iPhone.

The native view loads the exact HTTPS origin admitted by the current hosted
dashboard policy. It accepts only the standalone Design Home, board and screen
addresses built from the shared chat link target. It sends no app credentials,
injected headers or browser login cookies. The viewer requires the device's
Tailscale identity. If the policy, authentication or main document fails, the
screen offers **Try again** and reads the current policy again.

## The Dashboards tab on iPhone

The tab is headed **Dashboards** with the voice button beside it. It shows
no catalog version, loading line or cache age; the card for an unavailable or
malformed catalog stays.

**In review** comes first while a design review question is open: one tile
per review question in the question deck, newest first by its notification's
`created_at` (ties keep the deck's order). A tile draws the review's first
screen from the card's own blob, or its first three screens when the first is
taller than wide, the screen count, the question title and `BOARD · AGE`.
Tapping it opens Design on the review's screens as a set, no screen current,
with the review's key, and not the questions screen (see
[Answering a review in Design](#answering-a-review-in-design)); a review whose
design is no longer current opens the same way. A review without a durable
notification is not listed. An answered, snoozed or dismissed question leaves the row with the
deck, and with none open the group is absent.

**Dashboards** then lists one card per dashboard: Design, then every catalog
board that opens in the app, by catalog name in catalog order. Tapping a card
opens the dashboard inside Pentacle. A card has a glance, its
name, a line and a chevron. While a glance loads its area is an empty panel of
the same height; a glance that cannot be read leaves the card with its name
only. The last glance read in this run of the app shows while a newer one loads.

- **Design** reads `GET /api/designs` on the hosted dashboard policy's origin
  when the tab gains focus, once connected, and on pull to refresh, sending the
  last `ETag` as `If-None-Match`; a 304 keeps the glance. It draws the first
  screen node of the three boards changed last (a phone screen at phone
  proportions), from the view's `thumbnail` by hash at
  `/design-media/<project>/sha256/<hash>.<ext>` when the listing names one and
  its PNG at `/design-media/<project>/<revision>/<path>` otherwise. The line is
  `n BOARDS · m PROJECTS · AGE` of the newest change. A green `k changed`
  counts boards changed after Design was last opened in this app; the time is
  kept in AsyncStorage and set whenever the Design route mounts, whether from
  the card, a chat preview or a review card.
- **Snow Report** (catalog id `snow-report`, a hosted view whose admitted
  address ends in `/`) requests exactly that address with `data.json`
  appended and discards any response from another address (React Native's
  fetch follows a redirect inside the transport, so the app cannot stop the
  redirected request itself, only refuse its body). It draws the first three resorts
  in file order: season total (a dash when null), up to seven forecast bars and
  their sum as `x″ this week` (left out when the forecast is empty). The line
  is `n RESORTS · UPDATED <local time of generated_at>`. Its colours are the
  mock's own, kept as the `snow*` theme tokens with the same values in every
  theme.

These reads use the device's Tailscale identity like the web views, with no
app credentials.

### A review opens as its screens

Tapping the large picture on a design review card opens its recorded revision,
with the card's screens as a set and the tapped screen current:
`/next/embed/design/<project>/<board>/<screen>?rev=<revision>&set=<id>,<id>,…`,
the ids in the card's order. The revision is a 64-character lowercase hex
identifier. `DesignTarget` carries the revision as `revision_id` and the set as
`view_ids` (1 to 12 distinct ids in the Design id grammar). If the set is
invalid, the card opens the recorded screen without a set. Chat link targets
carry the board and screen; the link's sibling `revision_id` pins the chat
preview to the recorded revision. The native route passes `revisionId` and
`viewIds` (comma-joined), remounts the web view when its target changes and
admits only addresses rebuilt exactly by the shared builder. Older set-only
links still open. A stale card opens its recorded screens. If that revision
has disappeared, the viewer explains the missing revision and offers the
current board by name.

The revision and set address requires the paired web release before the
phone release.

### Answering a review in Design

The Design route takes one more param, `reviewKey`: the deck key
(`<notification id>:<item>`) of the design review its screens are.
`designDashboardHref(target, reviewKey)` writes it only together with a set, so
an In review tile and a review card pass it. The screen uses it only while the
question deck holds an open design review with that key whose project, board,
revision and screens, in the card's order, match the route's target.
The app verifies the saved manifest through
`GET /api/designs/<project>/<revision>`, including the board and every screen
in the set. Review actions appear after the page loads successfully and while
the viewer's current address has the exact revision and set. Stepping through
that set keeps the actions available. A failed manifest or page load, a
missing pin or a move to the current board replaces the actions with a short
reason. A change of review key or target starts the bar afresh with a new
listing read and empty draft.

With a known review, an answer bar drawn by the app sits under the web view,
which ends above it (pentacle design revision `0c4baa12…`, views
`design-inreview-phone-set` and `design-inreview-phone-feedback`): an amber dot
and `<source> asks · <label>` (`Review · <label>` without a source), then
**Give feedback** and the approval option's own label sharing the width. The
web view stays as private as before; nothing crosses into the page.

- **Approve** sends the option alone, and **Send feedback** the text with no
  selection, through the deck's one-answer send
  ([QUESTIONS_OVERLAY.md](QUESTIONS_OVERLAY.md#one-answer-sent-alone)): the same
  answer, offline queueing and error text as the card. While it sends the bar
  reads **Sending…** with no buttons. It keeps its entry through its own send,
  though the entry leaves the deck as the send begins.
- **Give feedback** turns the bar into the card's feedback box: the field,
  dictation with the card's recording states and error line, **Cancel** and
  **Send feedback** (disabled while the field is empty and nothing records; a
  send while recording stops the take and sends its words). Nothing is sent
  when the take fails or is still starting, or when Cancel is tapped, the
  review leaves the deck or the screen closes before the take's words are in.
  The bar rises with
  the keyboard. Cancel keeps the text, unlike the card. The text is the bar's
  own, not the card's draft.
- After a stored answer the bar shows the card's result line (**Approved** or
  **Feedback sent**, with `<source> has been told.` or `… will be told when you
  are back online.`) for 1500 ms, then goes back as the screen's Back does. A
  questions screen that opened Design and is now empty closes as well. At the
  hold's end the bar always lets go of the answered entry and its result line.
- Each answer is one run from its tap. Back, or Design losing focus (another
  screen over it, or leaving), at any point from the tap marks the run
  departed, and nothing later in the run undoes that: a departed run never
  navigates. Back or a cover while a take is still recording or transcribing
  cancels the take and sends nothing; a send already under way completes. A
  later return to Design finds the review answered and no bar. A failed send brings the buttons
  back with the deck's error text when the entry is in the deck again; when it
  is not, the bar leaves.
- On opening with a known review the screen reads `GET /api/designs` with the
  last ETag, into the one listing the Dashboards tab keeps (a 304 reuses the
  listing that ETag came with, and a read that started earlier never replaces
  one stored by a later read).
  Until that read returns, or for 10 seconds, the approval is disabled. When the
  board's `changed_at` there is later than the question's `created_at`, or the
  read fails or lacks the board and the card's `design.current` is `false`, the
  bar reads **This board changed after the review was asked.**, keeps Give
  feedback and offers **Open question** in place of the approval, which pushes
  `/pentacle/questions?notificationId=<id>&item=<n>`.
- When the question is answered, snoozed or dismissed elsewhere the bar leaves
  and Design stays on its address.

## Catalog dashboards in the app

Every dashboard besides Design opens through one viewer
(`src/features/dashboards/catalogDashboard.ts`) from its catalog entry alone.
A new dashboard needs only its catalog entry: no app code names a catalog board,
apart from the Snow Report card's glance above.

A board opens in the app when it is visible, its ID is not `design` (Design is
bundled, not a catalog entry), and it is either:

- a `hosted-view` whose catalog address is in canonical form: `https://`, a
  lowercase DNS host, a port only when it is not 443, and a path of plain
  segments with no dot segments, percent escapes, user info, query or fragment.
  It opens at that address;
- a `web-adapter` that declares no host actions, while the live
  hosted-dashboard policy has `dashboardEmbed: true` (any other value,
  including none, counts as absent). It opens at the Pentacle origin followed
  by `/next/embed/dashboard/<id>[/<segment>]{0,3}`, the operator-only page Web
  serves to mount that adapter alone. Until a host sends the field, adapters
  are hidden from the list, their chat links stay ordinary messages and a
  direct route shows **Dashboard unavailable**. Hosted views never depend on it.

A hosted view's web view may play sound and inline media without a gesture:
it is admitted by the catalog and opened only at its exact address.

Reports, built-ins, adapters with host actions, hidden boards and
non-canonical addresses stay off the iPhone list.

While a live policy is present, the list, the chat card and the viewer use one
admission (`offeredInApp` in `catalogDashboard.ts`): a board is offered only
when the address the viewer would build passes that policy. A hosted view the
policy refuses, or an adapter while the policy's Pentacle origin is unusable,
is not offered, and its chat link stays an ordinary message. With no policy
(offline), hosted views stay listed and are checked when they open. No catalog
entry opens on Pentacle's own origin: the `/designs/` address the shared
validator keeps is for the legacy gallery entry alone.

The policy is a live value (`subscribeHostedDashboardPolicy` in
`pentacleStream.ts`): it arrives with each hello and is lost with the
connection. The list, the Snow Report glance, chat and thread link rows and
the viewer redraw when it changes, with no refresh.

The route carries the catalog ID and, for an adapter, up to three target
segments joined by `/` in the `target` param (`catalogDashboardHref(id, path)`).
An address is never a route input. The viewer reads the catalog, or its valid
cached copy when the read fails, and the live hosted-dashboard policy, then
builds the one address. A hosted view's address must also pass the live
policy: inside the configured tailnet and not Pentacle's own host. A hosted
view takes no target. A changed catalog address is followed on the next open.
When a present policy changes while a page is open and no longer builds the
same address, the page is unmounted and the screen resolves again. A policy
that builds the same address keeps the page. While the policy is absent (the
connection is down or reconnecting) the open page stays as it is, unreloaded,
and the navigation rule refuses every load; when the policy returns it is
checked the same way. A catalog change
while a page is open is seen on the next resolve.

### Navigation rule

The web view may load only the address the screen built, compared as raw text
and still built the same under the live policy. Every other main-frame load or
redirect, every popup and every child frame is refused. Tapped links are
discarded in place; any other refused load fails visibly. The system browser
never opens, and a long press does not preview a link. No dashboard has an exception. The web view is incognito, shares
no cookies, has no message bridge and receives no credential or header; the
host recognises the phone by its Tailscale identity.

### Header and states

The native header shows **Back** and the board's catalog name. Back returns to
the screen that opened it. The viewer shows one of three states instead of the
page:

- **Dashboard unavailable**, with no retry: the catalog was read, or none is
  configured, and the ID is absent, hidden or a board that cannot open in the
  app, or the route target is malformed or given to a hosted view. An adapter
  is also unavailable while the live policy does not admit its embed page,
  including when there is no policy.
- **Dashboard did not load** with **Try again**: the catalog or the policy
  cannot be read and there is no cached catalog. Try again reads both again.
- **<Name> did not load** with **Try again**: the live policy refuses the
  address, or the page fails: a failed main-frame load, an HTTP error on the
  address, process loss, a redirect away from it, including to a sign-in
  page, or a first load that has not finished within 20 seconds (a host that
  never answers). Try again re-reads the policy and catalog and rebuilds the
  address, with a new limit. The limit covers only the first load: a page
  that has finished loading is never failed by it.

While the first load runs the viewer covers the page with its own
**Loading <Name>** indicator. It does not use the web view's
`startInLoadingState` view, which the device walk of build 90078 never
showed while an unreachable page stayed blank.

The app cannot see how the host signs people in. An adapter page on a host
without identity sign-in answers 404, which is the last state. A hosted view
is governed by the address policy alone.

### A dashboard linked in a chat

The vendored chat core parses a typed `raw.dashboard_link` for Design and for
any catalog board ID (`dashboard_links_v2.json`, ported from the Web core). The
core does not know the catalog, so one native preview
(`src/features/dashboards/DashboardLinkPreview.tsx`) decides per row on iPhone:

- a Design link looks and behaves exactly as before, with the same strings and
  test IDs;
- a link to a board the catalog holds and the app opens: with a recorded
  picture or a title, the preview form (picture, title, and the line
  `Name · subtitle` or `Name`); otherwise a chip with the catalog name. A tap
  pushes the native screen with the link's ID and target. A hosted view link
  never carries a target;
- any other link: an ID the catalog does not hold, a board the app cannot
  open, or a hosted view given a target, stays the ordinary message with its
  text and picture, and the picture keeps its viewer.

Rows read the catalog through `dashboardCatalogStore.ts`: the same loader and
AsyncStorage cache as the tab, read only while a row shows a catalog link and
again whenever the chat gains focus. Rows redraw when it arrives, changes or
loses a board, so a card can appear late and fall back to the ordinary
message. Thread history rows use the same row and the same rules. Back from
the dashboard pops the native route and returns to the same place in the
transcript.

## Legacy Mockups browser entry

The shared catalog represents Mockups as built-in board `ui-review`. Mobile
recognizes that one built-in and derives its browser URL from the current
configured Pentacle HTTPS origin followed by exactly `/designs/`; the web keeps
its inline built-in behavior. Other unknown built-ins remain unavailable.
Credentials, queries, fragments, path aliases, sibling
routes and mismatched ports are refused before Linking. Other permitted
tailnet hosted dashboards retain their existing policy. The current connected
daemon supplies the policy; a cached catalog cannot bypass missing policy.

The legacy browser entry continues to use its existing Tailscale identity or
provisioned web login. Linking receives only the validated URL.

For source verification, run the catalog loader and catalog screen Jest suites,
then `npm run test:unit`, `npm run typecheck` and `npm run validate` with the
ignored synthetic example config. The offline screenshot fixture uses the real
Dashboards screen and synthetic catalog/policy boundaries:

```sh
EXPO_PUBLIC_SCREENSHOT_HARNESS=1 EXPO_PUBLIC_HARNESS=1 \
EXPO_PUBLIC_DISABLE_BIOMETRIC_LOCK=1 EXPO_PUBLIC_DASHBOARD_RENDER_FIXTURE=1 \
npm run web -- --port 8081
PENTACLE_RENDER_URL=http://127.0.0.1:8081 \
PENTACLE_RENDER_OUTPUT=/absolute/external/evidence \
node scripts/mockups-dashboard-render.cjs
```

The browser driver uses Playwright WebKit at 390 and 375 px and exercises the
legacy selector, browser failure/retry and empty states.

The installed iOS gate exercises the Design and catalog dashboard entries and a seeded chat preview
with the accepted standalone viewer. Record the selected screen, native Back
and transcript position, viewer gestures, and failure/Retry evidence along
with the app, web and catalog revisions. Record paired-device Tailscale
admission separately when a paired device is reachable.
