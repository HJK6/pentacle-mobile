/**
 * Render-smoke / contract tests for the screenshot harness (spec stage 5).
 *
 * The Playwright driver (`npm run mockups:screens`) proves the real screens
 * paint; these tests guard the layer underneath it — that every registry
 * `(screen, variant)` fixture seeds a valid `PentacleStreamState` through the
 * PRODUCTION reducers (`harnessSeedSnapshot` → `applySnapshotWithOptimistic-
 * Reconciliation` / `applyNotificationList`) and that the screen-facing
 * selectors then see the data each screen needs. This is the regression rig:
 * if a fixture drifts from the chat-core wire shape, or the offline-seed path
 * breaks, or a selector contract changes, one of these fails before the
 * (slow, browser-dependent) screenshot run does.
 *
 * Deliberately NOT a full expo-router component mount: those screens pull in
 * navigation context, safe-area, vector-icons and native modules whose web/
 * jsdom shimming is exactly what the browser harness already covers. Testing
 * the data contract here is the durable, fast, low-flake layer.
 */
import { FIXTURES, getFixture, SESSION_STREAM_ID } from '../src/harness/screenshotFixtures';
import {
  harnessSeedSnapshot,
  getPentacleStreamState,
  selectStreamSlice,
} from '../src/services/pentacleStream';
import { selectChatList, selectMachineStatsTabs, selectOpenLaneCount, selectWorkLanes, parseWorkLaneShow, readableLaneClass, readableItemKind } from 'pentacle-chat-core';
import { selectLaneUpdates } from '../src/services/workLanes';

function seed(key: string) {
  const fixture = FIXTURES[key];
  if (!fixture) throw new Error(`no fixture for ${key}`);
  harnessSeedSnapshot(fixture.snapshot, fixture.opts);
  return getPentacleStreamState();
}

describe('screenshot harness fixtures', () => {
  it.each(Object.keys(FIXTURES))(
    'seeds %s through the real reducers without throwing and reflects its opts',
    (key) => {
      const fixture = FIXTURES[key];
      expect(() => harnessSeedSnapshot(fixture.snapshot, fixture.opts)).not.toThrow();

      const state = getPentacleStreamState();
      const opts = fixture.opts;
      if (opts) {
        // harnessSeedSnapshot defaults connected→true / connecting→false /
        // hasHydrated→true when unset; every registry fixture sets them
        // explicitly via the SEEDED / LOADING / ERRORED presets.
        if (opts.connected !== undefined) expect(state.connected).toBe(opts.connected);
        if (opts.connecting !== undefined) expect(state.connecting).toBe(opts.connecting);
        if (opts.hasHydrated !== undefined) expect(state.hasHydrated).toBe(opts.hasHydrated);
        if (opts.lastError !== undefined) expect(state.lastError).toBe(opts.lastError);
      }
    },
  );

  it('the fixture registry and getFixture() agree for every screen:variant key', () => {
    for (const key of Object.keys(FIXTURES)) {
      const idx = key.indexOf(':');
      const screen = key.slice(0, idx);
      const variant = key.slice(idx + 1);
      expect(getFixture(screen, variant)).toBe(FIXTURES[key]);
    }
    expect(getFixture('chats', 'does-not-exist')).toBeUndefined();
  });

  it('chats:populated yields a non-empty chat list; chats:empty yields none', () => {
    expect(selectChatList(seed('chats:populated')).length).toBeGreaterThan(0);
    expect(selectChatList(seed('chats:empty')).length).toBe(0);
  });

  it('lanes:populated seeds blocked/active/paused lanes, a stale ETA and an unavailable chat through the snapshot path', () => {
    const state = seed('lanes:populated');
    expect(selectOpenLaneCount(state)).toBe(4);
    expect(selectWorkLanes(state).map((lane) => lane.state)).toEqual(['blocked', 'active', 'paused', 'paused']);
    expect(selectWorkLanes(state).some((lane) => lane.lead?.eta_stale)).toBe(true);
    expect(selectWorkLanes(state).some((lane) => lane.visible_chat.available === 'unavailable')).toBe(true);
    expect(selectWorkLanes(state).some((lane) => lane.visible_chat.available === 'history')).toBe(true);
  });

  it('readable wait fixture carries one valid wait through the production reducer', () => {
    const lane = selectWorkLanes(seed('lanes:readable_wait')).find(item => item.lane_id === 'sample-lane-4')!;
    expect(lane.waiting).toEqual({ items: 1, next_check: '2027-01-08T19:00:00Z', activity: lane.activity ?? null });
    expect(lane.goal_waiting).toBe(0);
    const show = parseWorkLaneShow(FIXTURES['lanes:readable_wait'].workLaneShows!['sample-lane-4'])!;
    const member = show.members.find(item => item.spec_id === 'spec_sample__flow_2')!;
    expect(member.expected_wait?.state).toBe('waiting');
    expect(readableItemKind(member)).toBe('waiting');
  });

  it('readable wait_due fixture returns the same item as a real blocker without view fields', () => {
    const lane = selectWorkLanes(seed('lanes:readable_wait_due')).find(item => item.lane_id === 'sample-lane-4')!;
    expect(lane.waiting).toBeUndefined();
    const show = parseWorkLaneShow(FIXTURES['lanes:readable_wait_due'].workLaneShows!['sample-lane-4'])!;
    const member = show.members.find(item => item.spec_id === 'spec_sample__flow_2')!;
    expect(member.expected_wait?.state).toBe('due');
    expect(readableItemKind(member)).toBe('blocked');
  });

  it.each(['full', 'sparse', 'old', 'dot', 'wait', 'wait_due'])('readable %s fixture survives the production reducer', (variant) => {
    const state = seed(`lanes:readable_${variant}`);
    const lanes = selectWorkLanes(state);
    expect(lanes).toHaveLength(13);
    const lane = lanes.find(item => item.lane_id === 'sample-lane-4')!;
    expect(lane.goals?.length).toBeGreaterThan(0);
    if (variant === 'old') expect(lane.goal_classes).toBeUndefined();
    else expect(lane.goal_classes).toBeTruthy();
    expect(FIXTURES[`lanes:readable_${variant}`].workLaneShows?.[lane.lane_id].members.length).toBeGreaterThan(8);
  });

  it('Dot fixture preserves optional wire keys and detail-only packet and event data', () => {
    const lanes = selectWorkLanes(seed('lanes:readable_dot'));
    const waiting = lanes.find(lane => lane.lane_id === 'sample-lane-1')!;
    const working = lanes.find(lane => lane.lane_id === 'sample-lane-4')!;
    expect(waiting.activity).toBe('waiting_on_dot');
    expect(waiting.external?.label).toBe('Dot');
    expect(working.lead).toBeNull();
    expect(working.goal_classes).not.toContain('w');
    expect(readableLaneClass(working)).toBe('working');
    expect(working.members?.every(m => !m.seats?.length && !m.external && !m.latest_event)).toBe(true);
    const show = parseWorkLaneShow(FIXTURES['lanes:readable_dot'].workLaneShows![working.lane_id])!;
    expect(show.members.flatMap(m => m.external?.map(e => e.state) ?? [])).toEqual(['working', 'review', 'queued']);
    expect(show.members.flatMap(m => m.latest_event ? [m.latest_event.kind] : [])).toEqual(['review_passed', 'review_failed', 'reported_done']);
    expect(readableItemKind(show.members[0])).toBe('working');
    expect(readableItemKind(show.members[8])).toBe('later');
  });

  it('roadmap fixtures seed the final daemon contract through the production reducer', () => {
    const views = selectWorkLanes(seed('lanes:roadmap_views'));
    expect(views).toHaveLength(22);
    expect(views.filter(lane => !lane.parked && lane.state === 'paused')).toHaveLength(10);
    expect(views.filter(lane => lane.parked)).toHaveLength(2);
    const road = views.find(lane => lane.title === 'Pentacle')!;
    expect(road.goal_road).toHaveLength(10);
    expect(road.goals?.map(goal => goal.pos)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(views.filter(lane => lane.members?.some(m => (m.open_questions?.count ?? 0) > 0))).toHaveLength(2);
    expect(seed('lanes:roadmap_views').notifications.filter(n => n.question)).toHaveLength(2);
    const overflow = selectWorkLanes(seed('lanes:roadmap_overflow'))[0];
    expect([overflow.goals?.length, overflow.goals_total, overflow.goal_road, overflow.goal_counts?.[0]]).toEqual([8, 11, undefined, 1]);
    expect(selectWorkLanes(seed('lanes:roadmap_no_classes'))[0].goal_classes).toBeUndefined();
    const malformed = selectWorkLanes(seed('lanes:roadmap_malformed'));
    expect(malformed).toHaveLength(2);
    expect(malformed.map(lane => [lane.parked, lane.goal_road])).toEqual([[undefined, expect.any(String)], [undefined, undefined]]);
  });

  it('lanes:empty seeds no lanes', () => {
    expect(selectOpenLaneCount(seed('lanes:empty'))).toBe(0);
  });

  it('assistant:lane_updates seeds one typed card per update kind in the assistant timeline', () => {
    const state = seed('assistant:lane_updates');
    expect(selectOpenLaneCount(state)).toBe(13);
    expect(selectLaneUpdates(state).map((entry) => entry.update.kind).sort()).toEqual([
      'lane_blocked', 'lane_completed', 'lane_started', 'lane_unblocked', 'major_decision', 'milestone',
    ]);
  });

  it('chats:error surfaces the tailnet lastError banner copy', () => {
    const state = seed('chats:error');
    expect(state.lastError).toMatch(/example network/i);
  });

  it('chats:tool_call_latest previews the last displayed message, not the tool call', () => {
    const state = seed('chats:tool_call_latest');
    expect(selectChatList(state).find((chat) => chat.streamId === 'hostc:claude-tool-call-latest')?.previewText).toBe('Please inspect the sample data sync.');
  });

  it('chats:offline seeds the optional L3 offline status fields', () => {
    const state = seed('chats:offline');
    const hostc = selectChatList(state).find((chat) => chat.host === 'hostc');
    expect(hostc?.hostStatus).toBe('offline');
    expect(hostc?.hostStatusReason).toBe('unreachable');
    const sampleCMachine = selectMachineStatsTabs(state).find((machine) => machine.host === 'hostc');
    expect(sampleCMachine?.hostStatusReason).toBe('unreachable');
    expect(sampleCMachine?.hostStatusSince).toBe('2026-05-30T15:20:00.000Z');
  });

  it('chats:native_question carries a legacy session.question action item', () => {
    const state = seed('chats:native_question');
    expect(state.sessions.find((session) => session.stream_id === SESSION_STREAM_ID)?.question).toBeTruthy();
    expect(state.notifications.some((notification) => notification.producer === 'agent_question.v1')).toBe(false);
  });

  it('updates:populated seeds both notifications and the updates feed', () => {
    const state = seed('updates:populated');
    expect(state.notifications.length).toBeGreaterThan(0);
    expect(state.updates.length).toBeGreaterThan(0);
  });

  it('settings fixtures seed ordered limits through the production snapshot reducer', () => {
    const state = seed('settings:populated');
    expect(state.limits!.map((entry) => entry.id)).toEqual(['claude', 'fable', 'codex']);
    expect(state.limits!.map((entry) => entry.pct)).toEqual([44, 31, 67]);
    expect(selectMachineStatsTabs(state).length).toBeGreaterThan(0);

    const empty = seed('settings:empty');
    expect(empty.limits!.map((entry) => entry.pct)).toEqual([null, null, null]);
  });

  it('session:populated seeds the SESSION_STREAM_ID transcript the screen reads', () => {
    const state = seed('session:populated');
    const events = state.events.filter((e) => e.stream_id === SESSION_STREAM_ID);
    expect(events.length).toBeGreaterThanOrEqual(2);

    const slice = selectStreamSlice(state, SESSION_STREAM_ID);
    expect(slice.session).not.toBeNull();
  });

  it('session:question carries the question_flow payload on the captured session', () => {
    const state = seed('session:question');
    const slice = selectStreamSlice(state, SESSION_STREAM_ID);
    expect(slice.session).not.toBeNull();
    const question = slice.session?.question;
    expect(question).toBeTruthy();
    expect(question?.multi).toBe(true);
    expect(question?.questions?.length).toBeGreaterThanOrEqual(2);
    // At least one question exposes the free-text "notes"/Other affordance.
    expect(question?.questions?.some((q) => q.free_text)).toBe(true);
  });

  it('session:rich_markdown seeds one long markdown assistant turn', () => {
    const state = seed('session:rich_markdown');
    const events = state.events.filter((e) => e.stream_id === SESSION_STREAM_ID);
    const markdown = events.find((e) => e.text.includes('## Strategy recap'));
    expect(markdown).toBeTruthy();
    // Exercises headings, both list kinds, a fenced code block, and a table.
    expect(markdown?.text).toMatch(/```python/);
    expect(markdown?.text).toMatch(/\| Venue/);
    expect(markdown?.text).toMatch(/^### Entry logic/m);
  });

  it('session:loading exposes the loading state with no transcript', () => {
    const state = seed('session:loading');
    expect(state.connecting).toBe(true);
    expect(state.hasHydrated).toBe(false);
    expect(state.events.length).toBe(0);
  });
});

test('projects render fixture carries the two approved groups and ordered members', () => {
  const state=seed('lanes:roadmap_projects'), inventory=state.workLanes!;
  expect(inventory.projects?.map(p=>[p.title,p.icon,p.lanes.length])).toEqual([['Pentacle','pentacle',2],['J3','shield',2]]);
  for(const project of inventory.projects ?? []) for(const id of project.lanes) expect(inventory.lanes.find(l=>l.lane_id===id)?.project_id).toBe(project.project_id);
  const j3=inventory.projects!.find(p=>p.title==='J3')!; const [portal,inactivity]=j3.lanes.map(id=>inventory.lanes.find(l=>l.lane_id===id)!);
  expect([portal.title,inactivity.title]).toEqual(['Registration portal','Inactivity']);
  expect(inactivity.goals?.map(g=>[g.title,g.total])).toEqual([['Inactivity sign-out',0]]);
  const pentacle=inventory.projects!.find(p=>p.title==='Pentacle')!;
  expect(pentacle.lanes.map(id=>inventory.lanes.find(l=>l.lane_id===id)?.goals_total)).toEqual([10,5]);
  const mobile=inventory.lanes.find(l=>l.lane_id===pentacle.lanes[1])!,show=FIXTURES['lanes:roadmap_projects'].workLaneShows![mobile.lane_id];
  for(const goal of mobile.goals!.slice(0,2)) {const member=show.members.find(member=>member.goal_id===goal.goal_id);expect(member).toBeDefined();expect(readableItemKind(member!)).toBe('in_progress');}
});

describe('session:typed_cards fixture', () => {
  it('seeds the twelve typed cards through the real reducers, each with a readable card', () => {
    const state = seed('session:typed_cards');
    const { durableQuestionCardModel } = require('../src/services/agentQuestionNotifications');
    const open = state.notifications.filter((row: any) => row.producer === 'agent_question.v1');
    expect(open).toHaveLength(12);
    const kinds = open.map((row: any) => (durableQuestionCardModel(row).question as any).typed_card?.kind);
    expect(kinds.every(Boolean)).toBe(true);
    expect(new Set(kinds)).toEqual(new Set(['approval', 'decision', 'action', 'input', 'check', 'review']));
  });
  it('seeds the two invented secret cards, read as secret cards, with nothing typed', () => {
    const state = seed('session:secret_cards');
    const { durableQuestionCardModel } = require('../src/services/agentQuestionNotifications');
    const open = state.notifications.filter((row: any) => row.producer === 'agent_question.v1');
    expect(open.map((row: any) => (durableQuestionCardModel(row).question as any).typed_card?.subkind)).toEqual(['secret', 'secret']);
    expect(FIXTURES['session:secret_cards'].questionDrafts).toBeUndefined();
  });
  it('hands the pictures its blobs stand for to the cards and starts the input card with 8', () => {
    const fixture = FIXTURES['session:typed_cards'];
    expect(Object.keys(fixture.questionPictures ?? {})).toHaveLength(1 + 3 + 8);
    expect(fixture.questionDrafts?.['typed-input:0']?.text).toBe('8');
  });
});
