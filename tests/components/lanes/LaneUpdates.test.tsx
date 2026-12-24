jest.setTimeout(30_000);
jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('../../../src/services/pentacleStream', () => ({ requestWorkLaneShow: jest.fn(), selectOptimisticQuestionAnswerIdentities: () => [] }));
jest.mock('../../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('../../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../../src/components/questions/QuestionDeckCard', () => {
  const React = require('react'); const { Text } = require('react-native');
  return function Question({ laneId }: { laneId?: string }) { return <Text testID="lane-question-card">Question for {laneId}</Text>; };
});
import React from 'react';
import type { ReactTestInstance } from 'react-test-renderer';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { applyWorkLanesInventory, initialPentacleStreamState, type WorkLaneFeedKind, type WorkLaneFeedRow, type WorkLanesInventory } from 'pentacle-chat-core';
import LanesOverlay from '../../../src/components/lanes/LanesOverlay';
import { groupByDay, UpdateMark, updateDay } from '../../../src/components/lanes/LaneUpdates';
import { accountLaneFeed, markShown, unseenIds } from '../../../src/components/lanes/useLaneUpdates';
import { selectLaneCardViewModels } from '../../../src/services/workLanes';
import { gid, laneFeedDaemon, laneUpdatesFixture } from '../../../src/harness/laneUpdatesFixture';
import { setActiveTheme } from '../../../constants/themes';

// Fixed clock: Thursday Dec 17, 1:09 pm on the phone. Instants are built from local clock values, so the tests hold in any
// zone (process.env.TZ set inside a test file does not change the zone).
const local = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute).toISOString();
const NOW = Date.parse(local(12, 17, 13, 9));
beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => jest.restoreAllMocks());

type Setup = { feed?: boolean; rows?: (rows: WorkLaneFeedRow[]) => WorkLaneFeedRow[]; change?: (inventory: WorkLanesInventory) => void; markFails?: boolean; showPending?: boolean; harness?: boolean };
function setup({ feed = true, rows, change, markFails = false, showPending = false, harness = false }: Setup = {}) {
  const f = laneUpdatesFixture(NOW);
  change?.(f.inventory);
  const daemon = laneFeedDaemon(rows ? rows(f.rows) : f.rows, f.inventory);
  const read = jest.fn(daemon.read), mark = jest.fn(markFails ? async () => { throw new Error('offline'); } : daemon.mark);
  const readShow = jest.fn(showPending ? () => new Promise<never>(() => {}) : async (id: string) => f.shows[id]), onClose = jest.fn();
  let supported = feed, active = true, connection: number | null | undefined = harness ? undefined : 1, generation = 1;
  const frame = () => {
    if (supported) return daemon.inventory();
    // A daemon without the capability sends none of the feed fields.
    const { latest_update, updates_new, ...rest } = daemon.inventory();
    return { ...rest, lanes: rest.lanes.map(({ latest_update: _l, updates_new: _n, ...lane }) => lane) };
  };
  const element = () => { const state = applyWorkLanesInventory(initialPentacleStreamState, frame());
    return <LanesOverlay active={active} lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0}
      onChat={jest.fn()} onClose={onClose} readShow={readShow} feedSupported={supported} feedConnection={connection} readUpdates={read} markUpdates={mark} />; };
  const view = render(element());
  const push = () => view.rerender(element());
  /** The connection stops advertising the feed. */
  const drop = () => { supported = false; push(); };
  /** The connection drops; the feed stays known but is not confirmed until the next snapshot. */
  const gap = () => { connection = null; push(); };
  /** A later connection's snapshot advertises the feed again; `skipped` connections came and went without a render. */
  const confirm = (skipped = 0) => { generation += 1 + skipped; connection = generation; push(); };
  /** Lanes loses focus. */
  const hide = () => { active = false; push(); };
  /** Lanes gains focus again. */
  const reveal = () => { active = true; push(); };
  const sent = () => mark.mock.calls.map(([request]) => request);
  return { view, daemon, read, mark, sent, readShow, onClose, push, drop, gap, confirm, hide, reveal, f };
}
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const top = (view: ReturnType<typeof render>) => within(view.getByTestId('lanes-layer-top'));
async function press(view: ReturnType<typeof render>, id: string) { fireEvent.press(view.getByTestId(id)); await settle(); }
const ids = (node: ReactTestInstance) => node.findAll(n => typeof n.props.testID === 'string' && typeof n.type !== 'string').map(n => n.props.testID as string);

/* ---------- home ---------- */
test('home order: the graph, then one Updates tile, then lane cards, then the quiet and parked folds; no question card', async () => {
  const { view } = setup(); await settle();
  const order = ids(view.getByTestId('readable-home'));
  const at = (id: string) => order.indexOf(id);
  expect(at('readable-home-map')).toBeGreaterThanOrEqual(0);
  expect(at('readable-home-map')).toBeLessThan(at('updates-tile-all'));
  expect(at('updates-tile-all')).toBeLessThan(at('readable-group-working-now'));
  expect(at('readable-group-working-now')).toBeLessThan(at('readable-home-folds'));
  expect(at('fold-quiet')).toBeLessThan(at('fold-parked'));
  expect(view.queryByTestId('lane-question-card')).toBeNull();
  expect(view.getAllByTestId('updates-tile-all')).toHaveLength(1);
});

test('the tile is one pressable showing the count and the newest line; tapping its line opens the list, never a goal', async () => {
  const { view, f } = setup(); await settle();
  const tile = view.getByTestId('updates-tile-all'), newest = f.rows[0]!;
  expect(within(tile).getByTestId('updates-heading')).toHaveTextContent('Updates · 6 new');
  expect(within(tile).getByTestId(`update-text-${newest.update_id}`)).toHaveTextContent(newest.text);
  expect(within(tile).getByTestId(`update-sub-${newest.update_id}`)).toHaveTextContent('Pentacle');
  expect(within(tile).getAllByRole('button')).toHaveLength(1);
  fireEvent.press(within(tile).getByTestId(`update-text-${newest.update_id}`)); await settle();
  expect(view.getByTestId('updates-list-all')).toBeTruthy();
  expect(view.queryByTestId('readable-goal')).toBeNull();
});

test('a lane with an open question is marked on the graph and its card; no tile or list row is a question', async () => {
  const { view, daemon } = setup(); await settle();
  expect(view.getByTestId('lane-needs-you-wl-pentacle')).toBeTruthy();
  expect(view.getByTestId('lane-question-wl-pentacle')).toBeTruthy();
  await press(view, 'updates-tile-all');
  const shown = view.getAllByTestId(/^update-row-/).map(n => n.props.testID.replace('update-row-', ''));
  expect(shown.every(id => daemon.rows().some(row => row.update_id === id))).toBe(true);
  expect(within(view.getByTestId('updates-list-all')).queryByText(/\?$/)).toBeNull();
});

test('lead goals come from the parsed inventory alone: a parked only-open goal shows none, an unparked one shows one, and home asks for no show', async () => {
  const only = (parked: boolean) => (inventory: WorkLanesInventory) => {
    const lane = inventory.lanes.find(l => l.lane_id === 'wl-bids')!;
    lane.goals = lane.goals!.map(goal => goal.goal_id === gid(13) ? { ...goal, ...(parked ? { parked_at: '2026-12-01' } : {}) } : { ...goal, done: goal.total, state: 'done' as const });
    lane.goal_classes = lane.goals.map(goal => goal.goal_id === gid(13) ? 'q' : 'd').join('') + '-';
  };
  for (const [parked, count] of [[true, 0], [false, 1]] as const) {
    const { view, readShow } = setup({ change: only(parked) }); await settle();
    expect(view.queryAllByTestId(/^lane-goal-line-wl-bids-/)).toHaveLength(count);
    expect(readShow).not.toHaveBeenCalled();
    view.unmount();
  }
  const { view } = setup(); await settle();
  const lines = view.getAllByTestId(/^lane-goal-line-wl-pentacle-/);
  expect(lines.map(l => l.props.testID)).toEqual([`lane-goal-line-wl-pentacle-${gid(1)}`, `lane-goal-line-wl-pentacle-${gid(2)}`]);
  expect(lines[0]).toHaveTextContent(/~6h · Today$/);
});

/* ---------- lists ---------- */
test('rows group by day in the phone zone across midnight, newest first', () => {
  const at = (iso: string) => ({ ts: iso } as WorkLaneFeedRow);
  const now = Date.parse(local(12, 18, 9));
  expect(updateDay(local(12, 18, 0, 10), now)).toBe('Today');      // just after midnight
  expect(updateDay(local(12, 17, 23, 50), now)).toBe('Yesterday'); // just before it
  expect(updateDay(local(12, 15, 6), now)).toBe('Dec 15');
  expect(groupByDay([local(12, 18, 0, 10), local(12, 17, 23, 50), local(12, 17, 0, 10), local(12, 15, 6)].map(at), now).map(g => [g.day, g.rows.length]))
    .toEqual([['Today', 1], ['Yesterday', 2], ['Dec 15', 1]]);
});

test('all-lanes list: a row opens its goal, or its lane when it has no goal or the goal is gone; the second line is the lane', async () => {
  const { view, f } = setup(); await settle();
  await press(view, 'updates-tile-all');
  expect(view.getAllByTestId(/^updates-day-/).map(n => n.props.testID)).toEqual(['updates-day-Today', 'updates-day-Yesterday', 'updates-day-Dec 15', 'updates-day-Dec 14']);
  const withGoal = f.rows.find(row => row.goal_title && row.lane_id === 'wl-pentacle')!, none = f.rows.find(row => !row.goal_id)!, gone = f.rows.find(row => row.goal_id && !row.goal_title)!;
  expect(view.getByTestId(`update-sub-${withGoal.update_id}`)).toHaveTextContent('Pentacle');
  await press(view, `update-row-${withGoal.update_id}`);
  expect(top(view).getByTestId('readable-goal')).toBeTruthy();
  expect(top(view).getByTestId('readable-header-title')).toHaveTextContent(withGoal.goal_title!);
  await press(view, 'lanes-back');
  for (const row of [none, gone]) {
    await press(view, `update-row-${row.update_id}`);
    expect(top(view).getByTestId('readable-lane')).toBeTruthy();
    await press(view, 'lanes-back');
  }
});

test('all-lanes list: a row whose lane left the inventory opens nothing and keeps its lane as the second line', async () => {
  const finished = (rows: WorkLaneFeedRow[]) => [
    { ...rows[0]!, seq: 999, update_id: 'gone-lane', lane_id: 'wl-finished', lane_title: 'Finished lane', goal_id: null, goal_title: null, kind: 'lane_completed' as const, text: 'Finished lane is complete' },
    { ...rows[0]!, seq: 998, update_id: 'gone-lane-goal', lane_id: 'wl-finished', lane_title: 'Finished lane', goal_id: 'g_finished', goal_title: 'Old goal', kind: 'item_done' as const, text: 'The last item shipped' },
    ...rows];
  const { view } = setup({ rows: finished }); await settle();
  await press(view, 'updates-tile-all');
  for (const id of ['gone-lane', 'gone-lane-goal']) {
    expect(view.getByTestId(`update-row-${id}`).props.accessibilityRole).toBeUndefined();
    expect(view.getByTestId(`update-sub-${id}`)).toHaveTextContent('Finished lane');
    await press(view, `update-row-${id}`); await settle();
    expect(top(view).getByTestId('updates-list-all')).toBeTruthy();
  }
});

test('lane list: a row opens its goal; a row without a goal or with a gone goal opens nothing and has no second line', async () => {
  const { view, f } = setup(); await settle();
  await press(view, 'lane-row-wl-pentacle');
  await press(view, 'updates-tile-wl-pentacle');
  expect(view.getByTestId('updates-list-wl-pentacle')).toBeTruthy();
  const withGoal = f.rows.find(row => row.goal_title && row.lane_id === 'wl-pentacle')!;
  expect(view.getByTestId(`update-sub-${withGoal.update_id}`)).toHaveTextContent(withGoal.goal_title!);
  for (const row of f.rows.filter(row => row.lane_id === 'wl-pentacle' && !row.goal_title)) {
    expect(view.queryByTestId(`update-sub-${row.update_id}`)).toBeNull();
    expect(view.getByTestId(`update-row-${row.update_id}`).props.accessibilityRole).toBeUndefined();
    fireEvent.press(view.getByTestId(`update-row-${row.update_id}`)); await settle();
    expect(top(view).getByTestId('updates-list-wl-pentacle')).toBeTruthy();
  }
  expect(f.rows.some(row => row.lane_id !== 'wl-pentacle' && view.queryByTestId(`update-row-${row.update_id}`))).toBe(false);
  await press(view, `update-row-${withGoal.update_id}`);
  expect(top(view).getByTestId('readable-goal')).toBeTruthy();
});

test('an empty list and an empty tile say "No updates yet."', async () => {
  const { view } = setup({ rows: () => [] }); await settle();
  expect(view.getByTestId('updates-tile-all-empty')).toHaveTextContent('No updates yet.');
  expect(view.getByTestId('updates-heading')).toHaveTextContent(/^Updates$/);
  await press(view, 'updates-tile-all');
  expect(view.getByTestId('updates-empty')).toHaveTextContent('No updates yet.');
});

/* ---------- visit dots ---------- */
const many = (rows: WorkLaneFeedRow[]) => Array.from({ length: 40 }, (_, i): WorkLaneFeedRow => ({ ...rows[i % rows.length]!, seq: 40 - i,
  update_id: `bulk-${40 - i}`, ts: new Date(NOW - i * 3600_000).toISOString(), seen_mark: i % 3 === 0 ? 1 : null }));
const dots = (view: ReturnType<typeof render>) => view.queryAllByTestId(/^update-new-/).map(n => n.props.testID.replace('update-new-', '')).sort();

test('opening a list marks its scope through page one; unseen rows on every page keep their dot for the visit', async () => {
  const { view, sent, read, daemon } = setup({ rows: many }); await settle();
  const unseen = daemon.rows().filter(row => row.seen_mark === null).map(row => row.update_id).sort();
  await press(view, 'updates-tile-all');
  expect(sent()).toEqual([{ type: 'work_lanes.updates.seen', scope: 'all', through: 40 }]);
  expect(read.mock.calls[0]![0]).toEqual({ type: 'work_lanes.updates', limit: 30 });
  fireEvent.scroll(view.getByTestId('updates-scroll'), { nativeEvent: { contentOffset: { y: 2000 }, contentSize: { height: 2400, width: 393 }, layoutMeasurement: { height: 800, width: 393 } } });
  await settle();
  expect(read.mock.calls[1]![0]).toEqual({ type: 'work_lanes.updates', limit: 30, before: 11 });
  expect(view.getAllByTestId(/^update-row-/)).toHaveLength(40);
  expect(dots(view)).toEqual(unseen);
  // Newness is spoken too: exactly the dotted rows end their label with "new".
  expect(view.getAllByTestId(/^update-row-/).filter(n => /, new$/.test(n.props.accessibilityLabel)).map(n => n.props.testID.slice(11)).sort()).toEqual(unseen);
  expect(daemon.rows().every(row => row.seen_mark !== null)).toBe(true);
});

test('dots persist through a push and a goal visit, are gone on the next open, and a later arrival stays new', async () => {
  const { view, daemon, push } = setup(); await settle();
  const unseen = daemon.rows().filter(row => row.seen_mark === null).map(row => row.update_id).sort();
  await press(view, 'updates-tile-all');
  push(); await settle(); // the daemon pushes inventory after the mark
  expect(dots(view)).toEqual(unseen);
  const goalRow = daemon.rows().find(row => row.goal_title)!;
  await press(view, `update-row-${goalRow.update_id}`);
  await press(view, 'lanes-back');
  expect(dots(view)).toEqual(unseen);
  await press(view, 'lanes-back');
  daemon.push({ ...daemon.rows()[0]!, update_id: 'late-arrival', text: 'A later line', ts: new Date(NOW).toISOString() });
  push(); await settle();
  await press(view, 'updates-tile-all');
  expect(dots(view)).toEqual(['late-arrival']);
});

test('a lane list marks only its own lane', async () => {
  const { view, daemon, sent } = setup(); await settle();
  await press(view, 'lane-row-wl-pentacle');
  await press(view, 'updates-tile-wl-pentacle');
  expect(sent().at(-1)).toEqual({ type: 'work_lanes.updates.seen', scope: 'wl-pentacle', through: expect.any(Number) });
  expect(daemon.rows().filter(row => row.lane_id === 'wl-pentacle' && row.seen_mark === null)).toEqual([]);
  expect(daemon.rows().filter(row => row.lane_id === 'wl-bids' && row.seen_mark === null).length).toBeGreaterThan(0);
});

/* ---------- lines that were shown ---------- */
test('leaving home sends the tile line only, never lane-card copy; opening the tile\'s own list sends no line', async () => {
  const { view, sent, f } = setup(); await settle();
  await press(view, 'updates-tile-all');
  expect(sent()).toEqual([{ type: 'work_lanes.updates.seen', scope: 'all', through: f.rows[0]!.seq }]);
  const fresh = setup(); await settle();
  await press(fresh.view, 'lane-row-wl-bids');
  expect(fresh.sent()).toEqual([{ type: 'work_lanes.updates.seen', update_ids: [f.rows[0]!.update_id] }]);
});

test('two lines with the same text are told apart by id', async () => {
  const twin = (rows: WorkLaneFeedRow[]) => [{ ...rows[0]!, seq: 99, update_id: 'twin-new', seen_mark: null }, { ...rows[0]!, update_id: 'twin-old', seen_mark: null }, ...rows.slice(1)];
  const { view, sent } = setup({ rows: twin }); await settle();
  await press(view, 'lanes-close');
  expect(sent()).toEqual([{ type: 'work_lanes.updates.seen', update_ids: ['twin-new'] }]);
});

test('a lane sends its tile line on back, close and forward, never goal-row copy; a hidden screen never sends', async () => {
  const lane = (rows: WorkLaneFeedRow[]) => rows.map(row => row.lane_id === 'wl-bids' ? { ...row, seen_mark: 1 } : row);
  const pentacleLatest = (s: ReturnType<typeof setup>) => s.daemon.rows().find(row => row.lane_id === 'wl-pentacle')!.update_id;
  // back
  let s = setup({ rows: lane }); await settle();
  await press(s.view, 'lane-row-wl-pentacle'); s.mark.mockClear();
  // Leaving home sent the shared newest line; a later arrival is the lane's new tile line. The push reaches the hidden home: it sends nothing.
  s.daemon.push({ ...s.f.rows[0]!, update_id: 'fixture-update-later', text: 'A later line' }); s.push(); await settle();
  expect(s.sent()).toEqual([]);
  await press(s.view, 'lanes-back');
  expect(s.sent()).toEqual([{ type: 'work_lanes.updates.seen', update_ids: [pentacleLatest(s)] }]);
  s.view.unmount();
  // close
  s = setup({ rows: lane }); await settle();
  await press(s.view, 'lane-row-wl-pentacle'); s.mark.mockClear();
  await press(s.view, 'lanes-close');
  expect(s.sent()).toEqual([{ type: 'work_lanes.updates.seen', update_ids: [pentacleLatest(s)] }]);
  expect(s.onClose).toHaveBeenCalledTimes(1);
  s.view.unmount();
  // forward to a goal, whose row copy is never sent
  s = setup({ rows: lane }); await settle();
  await press(s.view, 'lane-row-wl-pentacle'); s.mark.mockClear();
  await press(s.view, `goal-head-${gid(2)}`);
  expect(s.sent()).toEqual([{ type: 'work_lanes.updates.seen', update_ids: [pentacleLatest(s)] }]);
});

test('losing focus sends the top screen\'s line once; closing afterwards sends it no more', async () => {
  const s = setup(); await settle();
  s.hide(); await settle();
  expect(s.sent()).toEqual([{ type: 'work_lanes.updates.seen', update_ids: [s.f.rows[0]!.update_id] }]);
  s.view.unmount();
  expect(s.sent()).toHaveLength(1);
});

test('a lane still loading has drawn no tile, so leaving it sends nothing', async () => {
  const s = setup({ showPending: true }); await settle();
  await press(s.view, 'lane-row-wl-pentacle'); s.mark.mockClear();
  expect(top(s.view).getByTestId('lanes-map-members-loading')).toBeTruthy();
  await press(s.view, 'lanes-back');
  expect(s.sent()).toEqual([]);
});

test('nothing is sent for a line already seen or absent', async () => {
  const seen = setup({ rows: rows => rows.map(row => ({ ...row, seen_mark: 1 })) }); await settle();
  await press(seen.view, 'lane-row-wl-pentacle'); await press(seen.view, 'lanes-back'); await press(seen.view, 'lanes-close');
  expect(seen.sent()).toEqual([]);
  const none = setup({ rows: () => [] }); await settle();
  await press(none.view, 'lanes-close');
  expect(none.sent()).toEqual([]);
});

test('a goal sends its unseen holds and decisions when left; they open nothing', async () => {
  const { view, sent, read, daemon } = setup(); await settle();
  await press(view, 'lane-row-wl-pentacle'); await press(view, 'lanes-back');
  daemon.rows().forEach(row => { if (row.lane_id === 'wl-pentacle' && row.kind === 'item_waiting') row.seen_mark = null; });
  await press(view, 'lane-row-wl-pentacle'); await press(view, `goal-head-${gid(5)}`); await settle();
  expect(read.mock.calls.at(-1)![0]).toEqual({ type: 'work_lanes.updates', lane_id: 'wl-pentacle', goal_id: gid(5), kinds: ['item_blocked', 'item_waiting', 'lane_blocked', 'major_decision'], limit: 5 });
  const hold = daemon.rows().find(row => row.goal_id === gid(5) && row.kind === 'item_waiting')!;
  const row = within(view.getByTestId('goal-updates')).getByTestId(`update-row-${hold.update_id}`);
  expect(row.props.accessibilityRole).toBeUndefined();
  expect(view.queryByTestId(`update-row-${daemon.rows().find(r => r.goal_id === gid(5) && r.kind === 'item_done')!.update_id}`)).toBeNull();
  await press(view, 'lanes-back');
  expect(sent().at(-1)).toEqual({ type: 'work_lanes.updates.seen', update_ids: [hold.update_id] });
});

test('a failed seen request changes nothing locally and is not retried', async () => {
  const { view, mark, f } = setup({ markFails: true }); await settle();
  // Opening the lane sends home's tile line and going back sends the lane's; both fail.
  await press(view, 'lane-row-wl-bids'); await press(view, 'lanes-back');
  expect(mark).toHaveBeenCalledTimes(2);
  expect(view.getByTestId(`update-new-${f.rows[0]!.update_id}`)).toBeTruthy();
  expect(view.getByTestId('updates-heading')).toHaveTextContent('Updates · 6 new');
});

test('at most 100 ids go in one request', async () => {
  const rows = Array.from({ length: 150 }, (_, i) => ({ update_id: `u${i}`, seen_mark: null } as WorkLaneFeedRow));
  expect(unseenIds([...rows, rows[0], null, undefined])).toHaveLength(100);
  const mark = jest.fn(async () => ({ type: 'work_lanes.updates.seen.ok' as const, mark: 2, marked: 100 }));
  markShown({ read: jest.fn(), mark }, rows);
  expect((mark.mock.calls[0] as unknown as [{ update_ids: string[] }])[0].update_ids).toHaveLength(100);
});

/* ---------- capability ---------- */
test('without the capability nothing is read or marked and no tile or dot exists; the rest still works', async () => {
  const { view, read, mark } = setup({ feed: false }); await settle();
  expect(view.queryByTestId('updates-tile-all')).toBeNull();
  expect(view.queryAllByTestId(/^lane-goal-line-/)).toHaveLength(0);
  await press(view, 'lane-row-wl-pentacle');
  expect(view.queryByTestId('updates-tile-wl-pentacle')).toBeNull();
  expect(view.getByTestId('lane-meter')).toBeTruthy();
  await press(view, `goal-head-${gid(1)}`);
  expect(view.queryByTestId('goal-updates')).toBeNull();
  await press(view, 'lanes-back'); await press(view, 'lanes-close');
  expect(view.queryAllByTestId(/^update-new-/)).toHaveLength(0);
  expect(read).not.toHaveBeenCalled();
  expect(mark).not.toHaveBeenCalled();
});

test('an open list keeps its header when the connection stops advertising the feed, and says updates are unavailable', async () => {
  const s = setup(); await settle();
  await press(s.view, 'updates-tile-all');
  s.drop(); await settle();
  expect(top(s.view).getByTestId('updates-unavailable')).toBeTruthy();
  await press(s.view, 'lanes-back');
  expect(top(s.view).queryByTestId('updates-unavailable')).toBeNull();
  expect(s.view.queryByTestId('updates-tile-all')).toBeNull();
});

/* ---------- a dropped connection ---------- */
const rowIds = (view: ReturnType<typeof render>) => view.queryAllByTestId(/^update-row-/).map(n => n.props.testID);
const listReads = (read: jest.Mock) => read.mock.calls.filter(([request]) => !request.goal_id).length;

test('a loaded list keeps its rows and dots across a dropped connection and reads or marks nothing again', async () => {
  const s = setup(); await settle();
  await press(s.view, 'updates-tile-all');
  const rows = rowIds(s.view), shown = dots(s.view), reads = listReads(s.read), sent = s.sent().length;
  expect(rows.length).toBeGreaterThan(0);
  s.gap(); await settle();
  expect(rowIds(s.view)).toEqual(rows);
  s.confirm(); await settle();
  expect({ rows: rowIds(s.view), dots: dots(s.view), reads: listReads(s.read), sent: s.sent().length }).toEqual({ rows, dots: shown, reads, sent });
});

test('a paged list keeps both pages across a dropped connection', async () => {
  const s = setup({ rows: many }); await settle();
  await press(s.view, 'updates-tile-all');
  fireEvent.scroll(s.view.getByTestId('updates-scroll'), { nativeEvent: { contentOffset: { y: 2000 }, contentSize: { height: 2400, width: 393 }, layoutMeasurement: { height: 800, width: 393 } } });
  await settle();
  expect(s.view.getAllByTestId(/^update-row-/)).toHaveLength(40);
  s.gap(); await settle(); s.confirm(); await settle();
  expect(s.view.getAllByTestId(/^update-row-/)).toHaveLength(40);
  expect(listReads(s.read)).toBe(2);
  expect(s.sent()).toHaveLength(1);
});

test('a first page still loading when the connection drops loads by itself once the feed is confirmed', async () => {
  const s = setup(); await settle();
  let fail!: (error: Error) => void;
  s.read.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  await press(s.view, 'updates-tile-all');
  s.gap();
  await act(async () => { fail(new Error('Pentacle stream disconnected')); });
  await settle();
  s.confirm(); await settle();
  expect(rowIds(s.view).length).toBeGreaterThan(0);
  expect(listReads(s.read)).toBe(2);
  expect(s.sent()).toEqual([{ type: 'work_lanes.updates.seen', scope: 'all', through: expect.any(Number) }]);
});

test('a first page refused at the drop loads when two later connections confirm the feed before the next render', async () => {
  const s = setup(); await settle();
  let fail!: (error: Error) => void;
  s.read.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  await press(s.view, 'updates-tile-all');
  // No render sees the gap: the drop refuses the read, then two connections confirm the feed in turn.
  await act(async () => { fail(new Error('Pentacle stream disconnected')); });
  s.confirm(1); await settle();
  expect(rowIds(s.view).length).toBeGreaterThan(0);
  expect(listReads(s.read)).toBe(2);
  expect(s.sent()).toEqual([{ type: 'work_lanes.updates.seen', scope: 'all', through: expect.any(Number) }]);
});

test('a list opened before the new connection confirms the feed reads nothing, then loads once it does', async () => {
  const s = setup(); await settle();
  s.gap(); await settle();
  await press(s.view, 'updates-tile-all');
  expect(listReads(s.read)).toBe(0);
  expect(top(s.view).getByTestId('updates-loading')).toBeTruthy();
  s.confirm(); await settle();
  expect(rowIds(s.view).length).toBeGreaterThan(0);
  expect(listReads(s.read)).toBe(1);
  expect(s.sent()).toHaveLength(1);
});

test('a hidden list whose first page is missing reads and marks nothing across a reconnect, then loads once when shown', async () => {
  const s = setup(); await settle();
  let fail!: (error: Error) => void;
  s.read.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  await press(s.view, 'updates-tile-all');
  s.gap();
  await act(async () => { fail(new Error('Pentacle stream disconnected')); });
  s.hide(); await settle();
  s.confirm(); await settle();
  expect(listReads(s.read)).toBe(1);
  expect(s.sent()).toEqual([]);
  s.reveal(); await settle();
  expect(rowIds(s.view).length).toBeGreaterThan(0);
  expect(listReads(s.read)).toBe(2);
  expect(s.sent()).toEqual([{ type: 'work_lanes.updates.seen', scope: 'all', through: expect.any(Number) }]);
});

test('a first page that arrives while Lanes is hidden is not marked; the list loads again when shown', async () => {
  const s = setup(); await settle();
  let answer!: () => void;
  s.read.mockImplementationOnce(request => new Promise(resolve => { answer = () => resolve(s.daemon.read(request)); }));
  await press(s.view, 'updates-tile-all');
  s.hide();
  await act(async () => { answer(); }); await settle();
  expect(s.sent()).toEqual([]);
  s.reveal(); await settle();
  expect(rowIds(s.view).length).toBeGreaterThan(0);
  expect(s.sent()).toHaveLength(1);
});

test('a loaded list that is hidden, reconnected and shown keeps its rows and dots and reads or marks nothing again', async () => {
  const s = setup(); await settle();
  await press(s.view, 'updates-tile-all');
  const rows = rowIds(s.view), fresh = dots(s.view), sent = s.sent().length;
  s.hide(); s.gap(); await settle(); s.confirm(); await settle(); s.reveal(); await settle();
  expect(rowIds(s.view)).toEqual(rows);
  expect(dots(s.view)).toEqual(fresh);
  expect(listReads(s.read)).toBe(1);
  expect(s.sent()).toHaveLength(sent);
});

test('a goal reads its holds once per feed change, hidden or shown', async () => {
  const s = setup(); await settle();
  await press(s.view, 'lane-row-wl-pentacle'); await press(s.view, `goal-head-${gid(5)}`); await settle();
  const holds = () => s.read.mock.calls.filter(([request]) => 'goal_id' in request).length;
  expect(holds()).toBe(1);
  s.hide(); await settle(); expect(holds()).toBe(1);
  s.gap(); await settle(); expect(holds()).toBe(2);
  s.confirm(); await settle(); expect(holds()).toBe(3);
  s.reveal(); await settle(); expect(holds()).toBe(3);
});

test('without a connection value a list opens at once and loads again only when it was hidden before its first page', async () => {
  const s = setup({ harness: true }); await settle();
  s.read.mockImplementationOnce(() => new Promise(() => {}));
  await press(s.view, 'updates-tile-all');
  s.hide(); await settle(); s.reveal(); await settle();
  expect(rowIds(s.view).length).toBeGreaterThan(0);
  expect(listReads(s.read)).toBe(2);
  expect(s.sent()).toHaveLength(1);
});

test('a feed bound to an account refuses requests and late answers once the account has changed', async () => {
  let account = 1, answer!: (reply: unknown) => void;
  const read = jest.fn(() => new Promise<never>(resolve => { answer = resolve as (reply: unknown) => void; }));
  const mark = jest.fn(async () => ({ type: 'work_lanes.updates.seen.ok' as const, mark: 2, marked: 1 }));
  const feed = accountLaneFeed(1, () => account, read, mark);
  await expect(feed.mark({ type: 'work_lanes.updates.seen', update_ids: ['a-1'] })).resolves.toMatchObject({ mark: 2 });
  const page = feed.read({ type: 'work_lanes.updates', limit: 30 });
  account = 2;
  answer({ type: 'work_lanes.updates.ok', rows: [], head: 0, next: null, new_total: 0 });
  await expect(page).rejects.toThrow('another account');
  await expect(feed.mark({ type: 'work_lanes.updates.seen', update_ids: ['a-2'] })).rejects.toThrow('another account');
  expect(read).toHaveBeenCalledTimes(1);
  expect(mark).toHaveBeenCalledTimes(1);
});

test('a feed the next connection no longer advertises says updates are unavailable', async () => {
  const s = setup(); await settle();
  await press(s.view, 'updates-tile-all');
  s.gap(); await settle();
  s.drop(); await settle();
  expect(top(s.view).getByTestId('updates-unavailable')).toBeTruthy();
});

/* ---------- marks, rules ---------- */
const KINDS: WorkLaneFeedKind[] = ['item_done', 'item_unblocked', 'milestone', 'lane_started', 'lane_completed', 'lane_unblocked', 'item_blocked', 'lane_blocked', 'item_waiting', 'major_decision'];
test.each(['cosmic', 'dark', 'light'])('marks for all ten kinds differ by shape in the %s theme', theme => {
  setActiveTheme(theme);
  const shape = (kind: WorkLaneFeedKind) => {
    const view = render(<UpdateMark row={{ update_id: kind, kind } as WorkLaneFeedRow} fresh={false} />);
    const mark = view.getByTestId(new RegExp(`^update-mark-${kind}-`)), paths = mark.findAll(n => n.props.d !== undefined || n.props.r !== undefined);
    const result = `${mark.props.testID.split('-').at(-1)}:${paths.map(n => n.props.d ?? `r${n.props.r}`).join('|')}`;
    view.unmount();
    return result;
  };
  const shapes = new Map(KINDS.map(kind => [kind, shape(kind)]));
  expect(new Set(['item_done', 'item_unblocked', 'milestone', 'lane_started', 'lane_completed', 'lane_unblocked'].map(k => shapes.get(k as WorkLaneFeedKind))).size).toBe(1);
  expect(shapes.get('item_blocked')).toBe(shapes.get('lane_blocked'));
  expect(new Set([shapes.get('item_done'), shapes.get('item_blocked'), shapes.get('item_waiting'), shapes.get('major_decision')]).size).toBe(4);
  setActiveTheme('cosmic');
});

const rules = (node: ReactTestInstance) => node.findAll(n => typeof n.type === 'string' && (() => {
  const style = StyleSheet.flatten(n.props.style) ?? {};
  return (style.borderTopWidth ?? 0) > 0 || (style.borderBottomWidth ?? 0) > 0 || (style.height === 1 && style.backgroundColor !== undefined && !style.width);
})());
test('each lanes screen draws exactly one horizontal rule, under the header', async () => {
  const { view } = setup(); await settle();
  const count = () => rules(view.getByTestId('lanes-layer-top'));
  expect(count()).toHaveLength(1);
  await press(view, 'fold-quiet'); await press(view, 'fold-parked');
  expect(count()).toHaveLength(1);
  await press(view, 'updates-tile-all');
  expect(count()).toHaveLength(1);
  await press(view, 'lanes-back'); await press(view, 'lane-row-wl-pentacle');
  await press(view, 'fold-parked-goals'); await press(view, 'fold-finished-goals');
  expect(count()).toHaveLength(1);
  await press(view, `goal-head-${gid(1)}`);
  expect(count()).toHaveLength(1);
  await press(view, view.getAllByTestId(/^spec-row-/)[0]!.props.testID);
  expect(count()).toHaveLength(1);
  expect(View).toBeTruthy();
});
