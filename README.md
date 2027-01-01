# Pentacle Mobile

**The phone client for Pentacle, a control plane for your AI agents.**

Pentacle runs a fleet of coding agents across machines, providers and accounts.
They share one memory, follow enforced process, and report to one always-on
agent you talk to. Pentacle Mobile puts that agent, and the fleet behind it, in
your pocket.

## What Pentacle is

1. **One fleet, any provider.** Claude, Codex, Cursor, Gemini and ChatGPT
   agents are interchangeable workers. The control plane is the constant.
2. **Memory outlives the session.** Shared memory, work specs and procedures
   live outside any single agent or context window.
3. **Work is tracked, not trusted.** Every task is a spec with a status,
   evidence and independent QA.
4. **Rules are enforced, not prompted.** Roles, procedures, QA gates and usage
   limits are checked by the daemon.
5. **Agents talk to agents.** Any agent can message, spawn, commission and
   report to any other agent in the fleet, on any machine.
6. **One point of contact.** An always-on assistant triages, delegates and
   answers.
7. **Manage from anywhere.** Web, mobile and voice.

The full overview, the layer-by-layer picture and the daemon live in
[**HJK6/pentacle**](https://github.com/HJK6/pentacle).

## What the phone does

- Talk to your always-on assistant and watch its work land.
- See every session on every host, and what each one is doing.
- Answer an agent's question, approve work and reopen it later.
- Read work lanes, specs, reports and the assets agents publish.
- Open runtime dashboards.

## Where the daemon lives

The phone is a client only. The daemon, the `agent-orch` CLI, the process
workspace and Pentacle Web are in [HJK6/pentacle](https://github.com/HJK6/pentacle)
and run on the computer where your agents work. Set that up first, then enroll
this app against it.

## See the app

*Screenshots use invented fixture data.*

<p>
<img src="docs/images/mobile-assistant-home.png" width="260" alt="Assistant tab with lane counts in the header and lane update cards in the conversation" />
<img src="docs/images/mobile-lanes-list.png" width="260" alt="Work lanes list with the latest update and four invented open lanes" />
</p>

The assistant tab is your always-on assistant's conversation. Its header opens
pending Questions and the work lanes list.
[Assistant and work lanes](docs/assistant_and_lanes.md) walks through each
screen. Agents also publish reviewable reports and assets you can open and read
on the phone.

## Getting started

1. Set up the [Pentacle daemon](https://github.com/HJK6/pentacle) on the computer
   where your coding agents run.
2. Build and install this app on a simulator or phone. There is no App Store or
   TestFlight build. You build the app from this repository with your own Apple signing.
3. Connect and enroll the app with your daemon. Enrollment opens the assistant tab. To start
   a conversation with an agent, open the **Threads** tab and tap **+** (**New thread**),
   then choose the machine.

The recommended way is to let a coding agent such as Fable or Astra handle
setup. Give it the path to [AGENT_SETUP.md](AGENT_SETUP.md). That separate guide
contains the full agent checklist. You may still need to complete provider
login, Apple signing or a device trust/unlock prompt yourself.

## Tabs and assistant home

The tab bar is **Assistant · Threads · Atlas · Dashboards · Settings** (using your assistant’s configured
name). Choose the assistant tab for the
coordinator's existing conversation,
open pending Questions from **?**, or tap the assistant’s name to open
[Atlas](docs/assistant_and_lanes.md#work-lanes). Settings includes Alarms on iOS.
Existing Calendar and Lists links still open their pages when the optional
household service is configured on the daemon with `PENTACLE_COSMO_URL`.
Dashboards shows optional runtime catalog boards; its static registry is empty by default. Chats, Unified, and Updates remain
available by route but are hidden from the tab bar.

See [the assistant shell guide](docs/assistant_shell.md) for the source files, the
header controls, and the separately owned startup/back-navigation integration.

## Messages, videos and threads

- **Message states.** A message you send shows **Queued**, then **Sending**, then **Sent**.
- **Videos.** On iPhone you can choose a video from your photo library or record one with
  the camera, and send it where your service has
  [video sending turned on](https://github.com/HJK6/pentacle/blob/main/docs/chat_protocol.md#sending-from-the-operator).
  Send one video at a time, without other attachments. A video can be up to 200 MB unless
  your service sets another limit. A recording is also saved to Photos if you allow the app
  to save there. The message shows **Sending** while the video is on its way and **Sent**
  once it has arrived. If it fails, tap **Retry**. A chat that can’t take a video doesn’t
  offer one.
- **Threads.** The **Threads** tab lists your open threads, and the assistant tab shows the
  same list under its header. When a thread is finished it leaves the list and its view
  closes. If your assistant gave a reason, your phone gets a notification with the thread’s
  title and **Thread closed:**. Ask your assistant to reopen the thread if you need it again.
- **After you update the service.** Close the app completely on each phone and open it
  again while the service is running. The phone then registers again for notifications.
  You don’t need a new enrollment link.
- **App version.** Open **Settings** and find **App version**. It shows the app’s own
  version and build number, not the Pentacle release number.

## Do I need chat-core separately?

**No.** [pentacle-chat-core](https://github.com/HJK6/pentacle-chat-core) is public,
and its source is already vendored at `pentacle-chat-core/`. The dependency is
`file:./pentacle-chat-core`, so `npm ci` installs the included copy. You do not
need another clone, a sibling directory or a separate core service. Pentacle
Web vendors its own copy too.

## Manual quick start

You need Node.js 20.19.4+ and npm. For iOS, use a Mac with Xcode; Android builds
need the Android SDK. Expo and React Native are installed by npm.

```sh
git clone https://github.com/HJK6/pentacle-mobile.git
cd pentacle-mobile
npm ci
cp pentacle.config.example.ts pentacle.config.local.ts
```

Set the endpoint, app identifiers and host names using
[the setup guide](AGENT_SETUP.md#configure-the-app). Keep credentials out
of this ignored config file. Then, for a simulator:

`features.assistantRole` is an optional local-only protected-session role. Leave
it absent or empty in public configuration. An exact daemon `session.role` match
pins and protects that row; its delete controls are omitted, and a
`close_protected` daemon reply is terminal rather than retried.

```sh
npm run validate
npx expo prebuild --platform ios
npm run ios
```

Finally, [enroll the app](AGENT_SETUP.md#enroll-the-app) using a fresh link
issued on the daemon host. For a physical iPhone, follow the guide's device and
network steps. `npm start` runs Metro; it does not install or enroll an app.

## BRANDING

Use our shipped logo and colors, or replace the existing PNG assets and theme
tokens in your own build. [Branding instructions](docs/THEMES.md#branding)
list sizes, native versus web asset references, palette locations, and how to
rebuild or reset to the shipped defaults.

## Always-on assistant

Pentacle includes an optional **always-on assistant** — a persistent chat for
talking to your whole fleet in one place. The home tab and header use its
configured display name (default **Zephyr**) and its host-associated identity
icon. Rename the session to change the displayed name. It is opt-in: set
`features.assistantRole` in your `pentacle.config.local.ts` to match the
daemon's assistant role. You choose the assistant's name and provider when you
bootstrap it on the daemon host — see the
[assistant guide](https://github.com/HJK6/pentacle/blob/main/docs/assistant.md).
The home tab reads the assistant composite from one stream id, `features.assistantStreamId`
in your `pentacle.config.local.ts` (default `home:assistant`). It must equal the daemon's
`PENTACLE_ASSISTANT_COMPOSITE_STREAM_ID` (the bootstrap creates `<host>:assistant`), or the
home tab stays empty. The host part of
that id is treated as the assistant identity and is never listed as a fleet machine.
Each machine's icon (sigil) and colours are set per host; see
[Branding](docs/THEMES.md#branding) and
[AGENT_SETUP.md](AGENT_SETUP.md#configure-the-app).

## Contributions

PRs, feature requests, and bug reports are welcome — open an issue or pull
request at <https://github.com/HJK6/pentacle-mobile/issues>.

## Development

Run `npm run typecheck` and `npm run test:unit` for offline checks. These do not prove
live connectivity. See [Testing](docs/TESTING.md) and
[Native builds](docs/PENTACLE_MOBILE_BUILD.md) for details. Normal builds compile
the vendored core automatically. Clear caches or regenerate native projects
only for an identified build problem, preserving existing native edits first.

## Runtime dashboard catalog

The default static dashboard registry is empty and shows **No dashboards yet**.
On iPhone the tab instead always lists **Design** first, then every catalog
board that opens inside Pentacle: a visible `hosted-view` at a canonical
address, or a visible `web-adapter` with no host actions, in catalog order.
Adapter dashboards appear only while the server reports that it serves their
embed page (`dashboardEmbed: true` in the live hosted-dashboard policy).
Other boards are hidden on iPhone. See [Design and catalog dashboards on iOS](docs/dashboard-gallery.md).
To opt in, copy `pentacle.config.example.ts` to the gitignored
`pentacle.config.local.ts` and set the optional `dashboardCatalogSpecId` to your
catalog's spec ID. The example uses only the synthetic placeholder
`example__dashboard_catalog`; keep real IDs and endpoints in local configuration.
Credentials continue through the existing enrollment/SecureStore flow; keep them
out of the local TypeScript config and Expo `extra`. To read the sole catalog
managed by `agent-orch dashboard add/remove`, set the locator to
`pentacle__dashboard_catalog_v2`; see the public
[dashboard guide](https://github.com/HJK6/pentacle/blob/main/docs/dashboards_view.md).

Expo publishes this field as
`Constants.expoConfig.extra.dashboardCatalogSpecId`. Expo `extra` is build/profile
configuration baked into the app, not a runtime user setting. Changing the
configured spec requires updating that build/profile. Catalog **content** changes
are fetched on Dashboards view entry or pull-to-refresh and need no rebuild or
host restart. An unset spec performs no catalog request and never starts the
retired dashboard hub.

- Discovery selects the exact `dashboard-catalog` asset, validates the entire
  catalog, and gets bodies using each listed owner `stream_id`
- `report` boards use one bounded, prefix/producer-filtered, descending-asset-ID
  list per refresh. Latest and distinct-key revision history preserve that order;
  full windows are visibly partial. The existing generic report block renderer
  displays the selected body, without the session modal's extra list/comment/read
  operations
- One list contains built-in and hosted entries in catalog `boards[]` order;
  `visible:false` hides an entry (default: true). Registered native code resolves
  `built-in` IDs without adding extra list items; missing implementations remain
  unavailable in position. The mixed-list extension uses `requires.host_api:2`;
  API-1 catalogs remain readable
- Off iPhone, `web-adapter` boards remain **Unsupported on this client**. Native built-ins
  and generic reports keep their existing behavior; mobile never downloads or
  evaluates adapter code
- Off iPhone, selecting a `hosted-view`, or choosing its explicit Open/Retry action, opens
  its URL in the **system browser**, with no Pentacle session or headers attached.
  Before every handoff, including cached entries, mobile checks the current
  authenticated daemon's URL policy: credential-free HTTPS, a subdomain of the
  configured fleet suffix, no userinfo/query/fragment, and never Pentacle's own
  hostname even on another port. Missing/invalid policy refuses opening. Policy
  is not taken from the catalog or cache and clears on connection loss
- The browser owns hosted loading and unreachable-page presentation. Returning
  to Pentacle preserves the selection without automatically reopening the URL.
  Off iPhone there is no native WebView or new browser/session dependency
- The last validated catalog is stored by spec in memory and AsyncStorage. It is
  shown with an unavailable card and **catalog cached <age>** only when retrieval
  is unavailable. Malformed/unsupported responses show their own card and retain
  but do not display the prior good catalog. Valid replacements are atomic

On web, the adapter action allowlist is an API convention, not a sandbox. Mobile
has no adapter action surface. Both clients share the authoritative catalog and
report-retrieval fixtures.

Tests: `npm run test:unit -- tests/features/dashboards`, `npm run typecheck`, and
an iOS JavaScript export cover source behavior. They do not certify native
runtime or cross-owner authorization. The separately owned `dashboard_catalog`
simulator journey, real fixture daemon, existing nonpersistent credential route
and required token-issuance provenance are documented in
[Public certified simulator harness](docs/PUBLIC_CERTIFIED_HARNESS.md#dashboard-catalog-scenario).
The existing fixed nine-case report-viewer plan is unchanged.
