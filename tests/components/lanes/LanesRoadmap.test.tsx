jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('../../../src/services/pentacleStream', () => ({ requestWorkLaneShow: jest.fn(), selectOptimisticQuestionAnswerIdentities: () => [] }));
jest.mock('../../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('../../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../../src/components/questions/QuestionDeckCard', () => {
  const React = require('react'); const { Text } = require('react-native');
  return function Question({ laneId, laneStreams }: { laneId?: string; laneStreams?: string[] }) {
    return <Text testID={`lane-question-${laneId}`}>Question for {laneId} via {laneStreams?.join(',')}</Text>;
  };
});
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { AccessibilityInfo, ScrollView } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { applyWorkLanesInventory, initialPentacleStreamState, type WorkLanesInventory } from 'pentacle-chat-core';
import LanesOverlay from '../../../src/components/lanes/LanesOverlay';
import { selectLaneCardViewModels } from '../../../src/services/workLanes';
import { lanesRoadmapFixture, type RoadmapVariant } from '../../../src/harness/lanesRoadmapFixture';

afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });
const hidden = { includeHiddenElements: true };
function setup(variant: RoadmapVariant = 'views', { reduce = true, edit, rejectDetail = false, feed = false }: { reduce?: boolean; edit?(inventory: WorkLanesInventory, shows: ReturnType<typeof lanesRoadmapFixture>['shows']): void; rejectDetail?: boolean; feed?: boolean } = {}) {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduce);
  const fixture = lanesRoadmapFixture(variant, Date.parse('2026-11-14T18:00:00Z'));
  edit?.(fixture.inventory, fixture.shows);
  const models = (inventory: WorkLanesInventory) => selectLaneCardViewModels(applyWorkLanesInventory(initialPentacleStreamState, inventory));
  const readShow = jest.fn(async (id: string) => { if (rejectDetail) throw new Error('network failure'); return fixture.shows[id]; });
  // `feed`: the daemon advertised work_lane_updates_v1, so cards show lead goals from the previews.
  const readUpdates = jest.fn(async () => ({ type: 'work_lanes.updates.ok' as const, rows: [], head: 0, next: null, new_total: 0 }));
  const markUpdates = jest.fn(async () => ({ type: 'work_lanes.updates.seen.ok' as const, mark: 1, marked: 0 }));
  const props = { inventory: null, assistantName: 'Assistant', connected: true, updates: [], top: 0, bottom: 0, onChat: jest.fn(), onClose: jest.fn(), readShow,
    ...(feed ? { feedSupported: true, readUpdates, markUpdates } : {}) };
  const view = render(<LanesOverlay lanes={models(fixture.inventory)} {...props} />);
  const rerender = (inventory: WorkLanesInventory) => view.rerender(<LanesOverlay lanes={models(inventory)} {...props} />);
  return { ...view, fixture, readShow, rerender };
}
const lane = (n: number, variant = 'views') => `road-lane-${variant}-${n}`;
const settle = () => act(async () => {});
/** Quiet (idle and paused) and parked lanes are folded rows on home; open both folds. */
const openFolds = (view: Pick<ReturnType<typeof render>, 'queryByTestId'>) => { for (const id of ['fold-quiet', 'fold-parked']) { const f = view.queryByTestId(id); if (f && !f.props.accessibilityState?.expanded) fireEvent.press(f); } };
const retired = /^(road-stop-|road-rail-|stop-word-|stop-tail-|goal-ring-|lane-dots-|lane-road$|parked-button$|lane-question-button-|lane-question-expanded-|lane-goals-state-|motion-rail-)/;

test('home cards: a lane with an open question carries a static mark, and home shows no question card', async () => {
  const view = setup();
  await settle();
  // The question card lives on the lane screen only; home keeps the mark on the card and the graph.
  expect(view.queryAllByTestId(retired)).toHaveLength(0);
  const marks = view.queryAllByTestId(/^lane-question-/).map(b => b.props.testID);
  expect(marks).toEqual([`lane-question-${lane(2)}`, `lane-question-${lane(4)}`]);
  expect(within(view.getByTestId(`lane-row-${lane(2)}`)).getByTestId(`lane-question-${lane(2)}`)).toHaveTextContent('?');
  expect(view.readShow).not.toHaveBeenCalled();
  // Answering the last question clears the lane's mark.
  const answered = structuredClone(view.fixture.inventory);
  for (const m of answered.lanes[1].members ?? []) m.open_questions = { count: 0, first_question_id: null };
  view.rerender(answered);
  await settle();
  expect(view.queryByTestId(`lane-question-${lane(2)}`)).toBeNull();
  expect(view.getByTestId(`lane-question-${lane(4)}`)).toBeTruthy();
  fireEvent.press(view.getByTestId(`lane-row-${lane(4)}`));
  await settle();
  expect(view.getByTestId('readable-lane')).toBeTruthy();
}, 15_000);

test('lane screen: lead text, bar, counts, then the question card, then goals in groups', async () => {
  const view = setup();
  fireEvent.press(view.getByTestId(`lane-row-${lane(2)}`));
  await settle();
  const screen = view.getByTestId('readable-lane');
  const order = within(screen).queryAllByTestId(/^(lane-lead|lane-meter|lane-counts|lane-question-|lane-group-)/).map(n => n.props.testID as string)
    .filter(id => /^(lane-lead|lane-meter|lane-counts|lane-question-.*|lane-group-[a-z]+)$/.test(id));
  expect(order.slice(0, 2)).toEqual(['lane-lead', 'lane-meter']);
  const question = order.indexOf(`lane-question-${lane(2)}`);
  expect(question).toBeGreaterThan(order.indexOf('lane-meter'));
  expect(question).toBeLessThan(order.findIndex(id => id.startsWith('lane-group-')));
  expect(within(view.getByTestId('lane-group-moving')).getByTestId('goal-head-g_road_views_2_1')).toBeTruthy();
  expect(view.queryAllByTestId(retired)).toHaveLength(0);
}, 15_000);

test('lane groups: goals by class in the fixed order, finished goals folded, no numbers or rail', async () => {
  const view = setup();
  fireEvent.press(view.getByTestId(`lane-row-${lane(1)}`));
  await settle();
  const groups = view.queryAllByTestId(/^lane-group-[a-z]+$/).map(n => n.props.testID);
  expect(groups).toEqual(['lane-group-working', 'lane-group-moving', 'lane-group-blocked', 'lane-group-queued']);
  const inGroup = (cls: string) => within(view.getByTestId(`lane-group-${cls}`)).queryAllByTestId(/^goal-head-/).map(n => String(n.props.testID).replace('goal-head-g_road_views_1_', ''));
  expect([inGroup('working'), inGroup('moving'), inGroup('blocked'), inGroup('queued')]).toEqual([['3'], ['4'], ['5'], ['6', '7', '8', '9', '10']]);
  // Blocked always carries its hatch; a goal with no items says so instead of drawing a bar.
  expect(view.getByTestId('goal-meter-g_road_views_1_5-bar-hatch')).toBeTruthy();
  expect(view.getByTestId('goal-meter-g_road_views_1_6-empty')).toHaveTextContent('no items yet');
  expect(view.getByTestId('goal-meter-g_road_views_1_7-label')).toHaveTextContent(/^0\/3/);
  expect(view.queryAllByTestId(retired)).toHaveLength(0);
  expect(view.queryByTestId('goal-head-g_road_views_1_1')).toBeNull();
  fireEvent.press(view.getByTestId('fold-finished-goals'));
  for (const g of [1, 2]) expect(within(view.getByTestId(`fold-finished-goals-row-g_road_views_1_${g}`)).getByText(/^done [A-Z][a-z]{2} \d+$/)).toBeTruthy();
}, 15_000);

test('home: busy lanes as cards in Working now and In progress, quiet and parked lanes folded; lead goals carry hours, never a count', async () => {
  const view = setup('views', { feed: true });
  await settle();
  const sections = view.queryAllByTestId(/^readable-section-/).map(n => n.props.children[0]);
  expect(sections).toEqual(['Working now', 'In progress']);
  expect(view.getByTestId('fold-quiet')).toHaveTextContent(/Quiet lanes.*13/);
  expect(view.getByTestId('fold-parked')).toHaveTextContent(/Parked lanes.*2/);
  expect(view.queryByText(/Stalled/)).toBeNull();
  const lines = view.queryAllByTestId(/^lane-goal-line-/);
  expect(lines.length).toBeGreaterThan(8);
  for (const line of lines) expect(within(line).queryAllByText(/working|needs you|\d+ blocked|\d+\/\d+/i)).toHaveLength(0);
  // At most two lead goals per card: the first two previews that are neither finished nor parked.
  expect(view.queryAllByTestId(new RegExp(`^lane-goal-line-${lane(1)}-`)).map(n => n.props.testID))
    .toEqual([`lane-goal-line-${lane(1)}-g_road_views_1_3`, `lane-goal-line-${lane(1)}-g_road_views_1_4`]);
  expect(view.getByTestId(`lane-goal-line-${lane(3)}-g_road_views_3_2`)).toHaveTextContent(/blocked$/);
  expect(view.queryAllByTestId(retired)).toHaveLength(0);
}, 15_000);

test('more goals than the frame sends: home shows the previews only and makes no detail request', async () => {
  const view = setup('overflow', { feed: true });
  await settle();
  const id = lane(1, 'overflow');
  expect(view.readShow).not.toHaveBeenCalled();
  expect(view.queryAllByTestId(new RegExp(`^lane-goal-line-${id}-`)).map(n => n.props.testID))
    .toEqual([`lane-goal-line-${id}-g_road_overflow_1_1`, `lane-goal-line-${id}-g_road_overflow_1_2`]);
  expect(view.queryByText(/more in progress|more open/)).toBeNull();
  expect(view.getByTestId('readable-section-in-progress')).toBeTruthy();
}, 15_000);

test('parked: off the map and the sections, behind the folded row with its date; the lane leads with the reason', async () => {
  const view = setup();
  await settle();
  for (const n of [21, 22]) {
    expect(view.queryByTestId(`lane-row-${lane(n)}`)).toBeNull();
    expect(view.queryByTestId(`lanes-map-lane-${lane(n)}`)).toBeNull();
  }
  expect(view.getByTestId('readable-header-sub')).toHaveTextContent(/^1 working · 6 in progress · (\d+ needs you · )?13 quiet$/);
  expect(view.queryByTestId('parked-button')).toBeNull();
  fireEvent.press(view.getByTestId('fold-parked'));
  expect(view.getByTestId(`lane-fold-row-${lane(21)}`)).toHaveTextContent(/Camera rig.*Nov 1/);
  expect(view.getByTestId(`lane-fold-row-${lane(22)}`)).toHaveTextContent('Market review');
  fireEvent.press(view.getByTestId(`lane-fold-row-${lane(21)}`));
  await settle();
  expect(view.getByTestId('lane-lead')).toHaveTextContent('Waiting for the new lens to arrive.');
}, 15_000);

test('without a parked key there is no Parked fold; malformed keys never reject a lane', async () => {
  const count = (v: ReturnType<typeof setup>) => { openFolds(v); return v.queryAllByTestId(/^lane-(fold-)?row-/).length; };
  const plain = setup('views', { edit: inventory => { for (const l of inventory.lanes) delete (l as { parked?: unknown }).parked; } });
  await settle();
  expect(plain.queryByTestId('fold-parked')).toBeNull();
  expect(count(plain)).toBe(22);
  plain.unmount();
  const malformed = setup('malformed');
  await settle();
  expect(malformed.queryByTestId('fold-parked')).toBeNull();
  expect(count(malformed)).toBe(2);
}, 15_000);

test('reachability: every member of a lane with members under no goal opens in three taps and appears once', async () => {
  for (const variant of ['loose', 'loose_done'] as const) {
    const view = setup(variant);
    const id = lane(1, variant), members = view.fixture.shows[id].members;
    const reached = new Map<string, string>();
    fireEvent.press(view.getByTestId(`lane-row-${id}`));
    await settle();
    const heads = view.queryAllByTestId(/^goal-head-/).map(n => n.props.testID as string);
    if (variant === 'loose') expect(heads.at(-1)).toBe('goal-head-default');
    else {
      expect(heads).not.toContain('goal-head-default');
      const loose = new Set(members.filter(m => !m.goal_id).map(m => `spec-row-${m.spec_id}`));
      expect(view.queryAllByTestId(/^spec-row-/).filter(row => loose.has(row.props.testID))).toHaveLength(0);
      fireEvent.press(view.getByTestId('finished-earlier-open'));
      fireEvent.press(view.getByTestId('finished-earlier-more'));
      for (const row of view.queryAllByTestId(/^spec-row-/)) if (loose.has(row.props.testID)) reached.set(row.props.testID, 'finished');
    }
    for (const head of heads) {
      fireEvent.press(view.getByTestId(head));
      await settle();
      for (const fold of view.queryAllByTestId(/^goal-.*-(open|more)$/)) fireEvent.press(fold);
      for (const row of view.queryAllByTestId(/^spec-row-/)) {
        expect(reached.has(row.props.testID)).toBe(false);
        reached.set(row.props.testID, head);
      }
      fireEvent.press(view.getByTestId('lanes-back'));
    }
    expect([...reached.keys()].sort()).toEqual(members.map(m => `spec-row-${m.spec_id}`).sort());
    view.unmount();
  }
}, 15_000);

test('every Show N more opens in place and every item row opens its item', async () => {
  const view = setup();
  fireEvent.press(view.getByTestId(`lane-row-${lane(1)}`));
  await settle();
  fireEvent.press(view.getByTestId('goal-head-g_road_views_1_3'));
  await settle();
  // Done shows its first three rows and opens the rest in place; there is no closed "Show N finished" list.
  expect(view.queryByTestId('goal-done-open')).toBeNull();
  const done = within(view.getByTestId('readable-goal')).queryAllByTestId(/^item-mark-.*-done$/);
  expect(done.length).toBeLessThanOrEqual(3);
  const more = view.queryByTestId('goal-done-more');
  if (more) fireEvent.press(more);
  expect(view.getByTestId('spec-row-spec_road__views_1_17')).toBeTruthy();
  fireEvent.press(view.getByTestId('spec-row-spec_road__views_1_17'));
  await settle();
  expect(view.getByTestId('readable-spec')).toBeTruthy();
  fireEvent.press(view.getByTestId('lanes-back'));
  for (const row of view.queryAllByTestId(/^spec-row-/)) {
    fireEvent.press(row);
    expect(view.getByTestId('readable-spec')).toBeTruthy();
    fireEvent.press(view.getByTestId('lanes-back'));
  }
}, 15_000);

test('older daemon without class letters still groups the goals with fallback classes', async () => {
  const view = setup('no_classes');
  await settle();
  expect(view.getByTestId('readable-section-in-progress')).toBeTruthy();
  fireEvent.press(view.getByTestId(`lane-row-${lane(1, 'no_classes')}`));
  await settle();
  expect(within(view.getByTestId('lane-group-moving')).getByTestId('goal-head-g_road_no_classes_1_1')).toBeTruthy();
  expect(within(view.getByTestId('lane-group-queued')).getByTestId('goal-head-g_road_no_classes_1_2')).toBeTruthy();
  expect(view.getByTestId('goal-meter-g_road_no_classes_1_2-label')).toHaveTextContent(/^0\/2/);
}, 15_000);

test('motion: only the named loops run on each screen, never under the top, never with reduce motion', async () => {
  const loops = (v: ReturnType<typeof setup>) => v.queryAllByTestId(/^(working-spoke|motion-spark|motion-rail|item-mark-.*-pulse)/, hidden)
    .map(n => String(n.props.testID).replace(/^(working-spoke|motion-spark|motion-rail|item-mark).*?(-pulse)?$/, '$1$2')).sort();
  const view = setup('views', { reduce: false });
  await settle();
  // Home keeps the graph's working spokes; cards, goal rows and badges are still (no spark, no rail).
  expect([...new Set(loops(view))]).toEqual(['working-spoke']);
  fireEvent.press(view.getByTestId(`lane-row-${lane(1)}`));
  await settle();
  await act(async () => { jest.advanceTimersByTime?.(0); await new Promise(r => setTimeout(r, 600)); });
  expect(loops(view)).toEqual([]);
  fireEvent.press(view.getByTestId('goal-head-g_road_views_1_3'));
  await act(async () => { await new Promise(r => setTimeout(r, 600)); });
  expect([...new Set(loops(view))]).toEqual(['item-mark-pulse']);
  fireEvent.press(view.getByTestId('spec-row-spec_road__views_1_14'));
  await act(async () => { await new Promise(r => setTimeout(r, 600)); });
  expect(loops(view)).toEqual([]);
  view.unmount();
  const still = setup('views', { reduce: true });
  await settle();
  expect(loops(still)).toEqual([]);
  fireEvent.press(still.getByTestId(`lane-row-${lane(1)}`));
  await settle();
  expect(loops(still)).toEqual([]);
  expect(still.queryByTestId('lanes-layer-under', hidden)).toBeNull();
  fireEvent.press(still.getByTestId('lanes-back'));
  expect(still.queryByTestId('lanes-layer-over', hidden)).toBeNull();
  expect(still.getByTestId('readable-home')).toBeTruthy();
}, 15_000);

test('fast taps: interleaved opens and backs during transitions leave exactly one interactive top screen', async () => {
  jest.useFakeTimers();
  const view = setup('views', { reduce: false });
  await act(async () => { await Promise.resolve(); });
  fireEvent.press(view.getByTestId(`lane-row-${lane(1)}`));
  expect(view.getByTestId('lanes-layer-under', hidden)).toBeTruthy();
  fireEvent.press(view.getByTestId('lanes-back'));
  fireEvent.press(view.getByTestId(`lane-row-${lane(1)}`));
  await act(async () => { await Promise.resolve(); });
  fireEvent.press(view.getByTestId('goal-head-g_road_views_1_3'));
  fireEvent.press(view.getByTestId('spec-row-spec_road__views_1_14'));
  fireEvent.press(view.getByTestId('lanes-back'));
  fireEvent.press(view.getByTestId('spec-row-spec_road__views_1_15'));
  fireEvent.press(view.getByTestId('lanes-back'));
  fireEvent.press(view.getByTestId('lanes-back'));
  fireEvent.press(view.getByTestId('goal-head-g_road_views_1_4'));
  await act(async () => { jest.runAllTimers(); });
  expect(view.queryAllByTestId('lanes-layer-top', hidden)).toHaveLength(1);
  expect(view.queryAllByTestId(/^lanes-layer-(under|over)$/, hidden)).toHaveLength(0);
  expect(view.getByTestId('readable-goal')).toBeTruthy();
  expect(view.getByTestId('readable-header-title')).toHaveTextContent('Question cards on home');
  fireEvent.press(view.getByTestId('lanes-back'));
  await act(async () => { jest.runAllTimers(); });
  expect(view.getByTestId('readable-lane')).toBeTruthy();
  fireEvent.press(view.getByTestId('lanes-back'));
  await act(async () => { jest.runAllTimers(); });
  expect(view.getByTestId('readable-home')).toBeTruthy();
  expect(view.queryByTestId('lanes-back')).toBeNull();
}, 15_000);

test('no lanes component references the amber token', () => {
  const dir = path.join(__dirname, '../../../src/components/lanes');
  for (const file of fs.readdirSync(dir)) expect([file, /\bamber\b/.test(fs.readFileSync(path.join(dir, file), 'utf8'))]).toEqual([file, false]);
});

test('hero: the tapped lane icon flies into the lane header from a card, the map and the folded Parked row', async () => {
  const MockNativeMethods = jest.requireActual('react-native/jest/MockNativeMethods').default;
  const measure = MockNativeMethods.measureInWindow as jest.Mock;
  measure.mockImplementation((done: (x: number, y: number, w: number, h: number) => void) => done(30, 300, 36, 36));
  try {
    const view = setup('views', { reduce: false });
    await settle();
    const flies = async (tap: string) => {
      fireEvent.press(view.getByTestId(tap));
      await settle();
      expect(view.queryByTestId('lanes-hero-flight')).toBeNull();
      fireEvent(within(view.getByTestId('lanes-layer-top')).getByTestId('lanes-header-hero'), 'layout', { nativeEvent: { layout: { x: 60, y: 8, width: 34, height: 34 } } });
      expect(view.getByTestId('lanes-hero-flight')).toBeTruthy();
    };
    await flies(`lane-row-${lane(1)}`);
    fireEvent.press(within(view.getByTestId('lanes-layer-top')).getByTestId('lanes-back'));
    await flies(`lanes-map-lane-${lane(2)}`);
    fireEvent.press(within(view.getByTestId('lanes-layer-top')).getByTestId('lanes-back'));
    fireEvent.press(view.getByTestId('fold-parked'));
    await settle();
    await flies(`lane-fold-row-${lane(21)}`);
    await act(async () => { await new Promise(r => setTimeout(r, 600)); });
    view.unmount();
  } finally { measure.mockReset(); }
}, 15_000);

test('marks: an up-next goal is a grey ring, blocked is struck, and the goal bar label never shrinks', async () => {
  const view = setup();
  fireEvent.press(view.getByTestId(`lane-row-${lane(1)}`));
  await settle();
  const ring = (testID: string) => view.UNSAFE_root.findAll(n => n.props.testID === testID)[0]
    .findAll(n => n.props.style?.borderWidth === 1.5)[0].props.style;
  expect(ring('goal-mark-g_road_views_1_7-queued').borderColor).toBe('#7fa896');
  expect(view.getByTestId('goal-mark-g_road_views_1_5-blocked')).toBeTruthy();
  fireEvent.press(view.getByTestId('goal-head-g_road_views_1_5'));
  await settle();
  // The bar is the flexible part; the label keeps its natural width.
  const label = Object.assign({}, ...[view.getByTestId('goal-bar-label').props.style].flat());
  expect(label.flexShrink ?? 0).toBe(0);
  expect(label.flex).toBeUndefined();
  expect(view.getByTestId('goal-bar-bar')).toHaveStyle({ flex: 1, minWidth: 48 });
}, 15_000);

test('a lane row with a question has no expand action; its mark is the only question affordance on home', async () => {
  const view = setup();
  await settle();
  expect(view.getByTestId(`lane-row-${lane(2)}`).props.accessibilityActions).toBeUndefined();
  expect(view.getByTestId(`lane-row-${lane(3)}`).props.accessibilityActions).toBeUndefined();
  expect(within(view.getByTestId(`lane-row-${lane(2)}`)).getByTestId(`lane-question-${lane(2)}`)).toBeTruthy();
  expect(view.queryAllByTestId(/^lane-question-expanded-/)).toHaveLength(0);
}, 15_000);

test('hatch patterns draw their own diagonal instead of rotating the tile', () => {
  // iOS clips a rotated pattern tile to its unrotated bounds, which turned the stripes into triangles.
  const src = fs.readFileSync(path.join(__dirname, '../../../src/components/lanes/RoadMarks.tsx'), 'utf8');
  expect(src).not.toMatch(/patternTransform/);
});


test('map: every non-parked lane is named on the map or counted in exactly one +N', async () => {
  const view = setup();
  await settle();
  const graph = within(view.getByTestId('lanes-constellation'));
  const named = graph.queryAllByTestId(/^lanes-map-lane-/).map(n => String(n.props.testID).replace('lanes-map-lane-', ''));
  const counted = [graph.queryByTestId('lanes-map-more'), graph.queryByTestId('lanes-map-more-busy')].filter(Boolean)
    .reduce((sum, n) => sum + Number(/^(\d+) more lanes$/.exec(n!.props.accessibilityLabel)![1]), 0);
  const open = view.fixture.inventory.lanes.filter(l => !l.parked);
  expect(new Set(named).size).toBe(named.length);
  expect(named.length + counted).toBe(open.length);
  for (const id of named) expect(within(graph.getByTestId(`lanes-map-label-${id}`)).getByText(open.find(l => l.lane_id === id)!.title)).toBeTruthy();
}, 15_000);

test('real mix: two busy lanes inside and all nine quiet lanes named on one outer circle, no +N', async () => {
  const view = setup('map_real');
  await settle();
  const graph = within(view.getByTestId('lanes-constellation')), id = (n: number) => lane(n, 'map_real');
  expect(graph.getByTestId('lanes-map-outer-circle')).toBeTruthy();
  expect(graph.queryByTestId('lanes-map-more')).toBeNull();
  expect(graph.queryByTestId('lanes-map-more-busy')).toBeNull();
  // Inner lanes carry the age line; outer lanes carry the name only, and their label is the lane title.
  for (const n of [2, 3]) expect(graph.getByTestId(`lanes-map-label-${id(n)}`)).toHaveTextContent(/ago$/);
  for (const n of [1, 4, 5, 6, 7, 8, 9, 10, 11]) {
    const title = view.fixture.inventory.lanes[n - 1].title;
    expect(graph.getByTestId(`lanes-map-label-${id(n)}`)).toHaveTextContent(title, { exact: true });
    expect(graph.getByTestId(`lanes-map-lane-${id(n)}`).props.accessibilityLabel).toBe(title);
  }
  for (const n of [12, 13]) expect(graph.queryByTestId(`lanes-map-lane-${id(n)}`)).toBeNull();
  fireEvent.press(graph.getByTestId(`lanes-map-lane-${id(8)}`));
  await settle();
  expect(view.readShow).toHaveBeenCalledWith(id(8), expect.anything());
}, 15_000);

test('the Quiet lanes fold lists idle lanes then paused lanes, each by last activity; In progress keeps list order', async () => {
  // Three paused lanes become idle, stamped by progress_at in the reverse of list order.
  const idle: [number, number][] = [[3, 10], [5, 5], [7, 1]];
  const view = setup('map_real', { edit: inventory => {
    for (const [i, hours] of idle) Object.assign(inventory.lanes[i], { state: 'active', goal_classes: 'q-', goal_road: 'q', goal_counts: [0, 0, 1, 0],
      progress_at: new Date(Date.parse('2026-11-14T18:00:00Z') - hours * 3600000).toISOString() });
  } });
  await settle();
  const title = (testID: string, prefix: string) => view.fixture.inventory.lanes.find(l => `${prefix}${l.lane_id}` === testID)!.title;
  fireEvent.press(view.getByTestId('fold-quiet'));
  expect(within(view.getByTestId('fold-quiet-rows')).queryAllByTestId(/^lane-fold-row-/).map(n => title(n.props.testID, 'lane-fold-row-')))
    .toEqual(['Animation', 'Altum Automations', 'Business acquisition', 'Pentacle', '3D printing', 'Hosts and accounts', 'Altum CRM and phone', 'J3', 'Personal']);
  expect(within(view.getByTestId('readable-group-in-progress')).queryAllByTestId(/^lane-row-/).map(n => title(n.props.testID, 'lane-row-')))
    .toEqual(['Pentacle mobile', 'Government contracts']);
}, 15_000);

test('more than six busy lanes: six inside, the rest on the outer circle in the active styling before any quiet lane', async () => {
  const view = setup('map_a12_p9');
  await settle();
  const graph = within(view.getByTestId('lanes-constellation')), id = (n: number) => lane(n, 'map_a12_p9');
  const busy = Array.from({ length: 12 }, (_, i) => id(i + 1));
  const inside = busy.filter(b => within(graph.getByTestId(`lanes-map-label-${b}`)).queryByText(/ago$/));
  expect(inside).toHaveLength(6);
  for (const b of busy.filter(x => !inside.includes(x))) {
    // Active styling: one green progress ring, no age line.
    expect(graph.getByTestId(`lane-goal-arc-${b}-1`)).toBeTruthy();
    expect(graph.queryByTestId(`lane-goal-arc-${b}-2`)).toBeNull();
    expect(within(graph.getByTestId(`lanes-map-label-${b}`)).queryByText(/ago$/)).toBeNull();
  }
  expect(graph.queryByTestId('lanes-map-more-busy')).toBeNull();
  // Quiet lanes on the circle are muted: no progress ring.
  for (let n = 13; n <= 21; n++) expect(graph.queryByTestId(`lane-goal-arc-${id(n)}-1`)).toBeNull();
}, 15_000);

test('a working lane on the outer circle keeps a short stub of moving dashes towards the hub', async () => {
  const view = setup('map_a12_p9', { reduce: false, edit: inventory => {
    for (const l of inventory.lanes.slice(0, 12)) { l.goal_classes = 'w-'; l.goal_road = 'w'; l.goal_counts = [1, 0, 0, 0]; }
  } });
  await settle();
  const graph = within(view.getByTestId('lanes-constellation'));
  expect(graph.queryAllByTestId(/^lanes-map-link-stub-/, hidden)).toHaveLength(6);
  expect(graph.queryAllByTestId(/^working-spoke-stub-/, hidden).length).toBeGreaterThan(0);
}, 15_000);

test('busy lanes that cannot fit fold into a green +N, quiet lanes into a muted +N, each counted once', async () => {
  const view = setup('map_a30_p9');
  await settle();
  const graph = within(view.getByTestId('lanes-constellation'));
  const busyMore = graph.getByTestId('lanes-map-more-busy'), quietMore = graph.getByTestId('lanes-map-more');
  const placed = graph.queryAllByTestId(/^lanes-map-lane-/).length;
  const n = Number(/^(\d+) more lanes$/.exec(busyMore.props.accessibilityLabel)![1]);
  expect(placed + n).toBe(30);
  expect(busyMore).toHaveTextContent(`+${n}`);
  expect(quietMore.props.accessibilityLabel).toBe('9 more lanes');
  expect(quietMore).toHaveTextContent('+9');
  for (let i = 31; i <= 39; i++) expect(graph.queryByTestId(`lanes-map-lane-${lane(i, 'map_a30_p9')}`)).toBeNull();
}, 15_000);

test('pressing a quiet +N opens the Quiet lanes fold and scrolls the list to it', async () => {
  const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo(o: unknown): void }, 'scrollTo');
  const view = setup('map_a0_p40');
  await settle();
  // Every lane here is paused: no cards, all of them behind the Quiet lanes fold.
  expect(view.queryAllByTestId(/^lane-card-/)).toHaveLength(0);
  expect(view.queryByTestId('fold-quiet-rows')).toBeNull();
  fireEvent(view.getByTestId('readable-home-folds'), 'layout', { nativeEvent: { layout: { x: 0, y: 640, width: 400, height: 80 } } });
  const more = within(view.getByTestId('lanes-constellation')).getByTestId('lanes-map-more');
  scrollTo.mockClear();
  fireEvent.press(more);
  expect(view.getByTestId('fold-quiet-rows')).toBeTruthy();
  expect(scrollTo).toHaveBeenCalledWith({ y: 640 - 8, animated: true });
}, 15_000);

test('with six busy lanes and no quiet lanes the map is the approved single ring', async () => {
  const view = setup('map_a6_p9', { edit: inventory => { inventory.lanes = inventory.lanes.filter(l => l.state !== 'paused'); } });
  await settle();
  const graph = view.getByTestId('lanes-constellation');
  expect(graph.props.style).toMatchObject({ width: 440, height: 404 });
  expect(within(graph).queryByTestId('lanes-map-outer-circle')).toBeNull();
  const nodes = within(graph).queryAllByTestId(/^lanes-map-lane-/);
  expect(nodes).toHaveLength(6);
  for (const [i, node] of nodes.entries()) {
    let holder = node.parent;
    while (holder && holder.props.style?.left === undefined) holder = holder.parent;
    const angle = -Math.PI / 2 + 2 * Math.PI * i / 6, box = holder!.props.style;
    expect(node.props.style).toMatchObject({ width: 52, height: 52 });
    expect(box.left).toBeCloseTo(220 + 108 * Math.cos(angle) - 62, 6);
    expect(box.top).toBeCloseTo(190 + 108 * Math.sin(angle) - 26, 6);
  }
  for (const label of within(graph).queryAllByTestId(/^lanes-map-label-/)) expect(label.props.style).toMatchObject({ width: 124, height: 32 });
}, 15_000);

test('Finished earlier is a fold with no rule above or inside it', async () => {
  const view = setup('loose_done');
  fireEvent.press(view.getByTestId(`lane-row-${lane(1, 'loose_done')}`));
  await settle();
  const border = (id: string) => Object.assign({}, ...[view.getByTestId(id).props.style].flat()).borderTopWidth ?? 0;
  expect(border('finished-earlier-open')).toBe(0);
  fireEvent.press(view.getByTestId('finished-earlier-open'));
  expect(border('finished-earlier-more')).toBe(0);
});

test('home lead goals come from the inventory previews alone, with no detail request', async () => {
  const view = setup('overflow', { feed: true });
  await settle();
  expect(view.queryByTestId('lane-goal-line-road-lane-overflow-1-g_road_overflow_1_10')).toBeNull();
  expect(view.getByTestId('lane-goal-line-road-lane-overflow-1-g_road_overflow_1_1')).toBeTruthy();
  expect(view.readShow).not.toHaveBeenCalled();
});

test.each(['empty', 'completed'])('home preserves existing %s lane presentation', async state => {
  const view = setup('views', { edit: inventory => {
    const l = inventory.lanes[7];
    if (state === 'empty') { l.goals = []; l.goals_total = 0; l.goal_classes = '-'; l.goal_road = ''; l.goal_counts = [0, 0, 0, 0]; }
    else { l.goals = l.goals!.map(g => ({ ...g, state: 'done' as const, done: g.total })); l.goal_classes = 'd-'; l.goal_road = 'd'; l.goal_counts = [0, 0, 0, 1]; }
  } });
  await settle();
  expect(view.queryByTestId(`lane-goals-state-${lane(8)}`)).toBeNull();
  expect(view.queryAllByTestId(new RegExp(`^lane-goal-line-${lane(8)}-`))).toHaveLength(0);
});


test('home does not load member pages to fill missing goals, and without the feed shows no lead goals', async () => {
  const edit = (inventory: WorkLanesInventory, shows: ReturnType<typeof lanesRoadmapFixture>['shows']) => {
    const show = shows['road-lane-overflow-1'];
    show.members_next = 'more-members'; show.members_total = 1000;
    show.detail_revision = 'a'.repeat(64); inventory.lanes[0].detail_revision = show.detail_revision;
  };
  const view = setup('overflow', { edit, feed: true });
  await settle();
  expect(view.readShow).not.toHaveBeenCalled();
  expect(view.queryAllByTestId(/^lane-goal-line-road-lane-overflow-1-/)).toHaveLength(2);
  view.unmount();
  const old = setup('overflow', { edit });
  await settle();
  expect(old.readShow).not.toHaveBeenCalled();
  expect(old.queryAllByTestId(/^lane-goal-line-/)).toHaveLength(0);
});

test('a failing detail read never touches home and keeps the lane available with a retry', async () => {
  const view = setup('overflow', { rejectDetail: true, feed: true });
  await settle();
  expect(view.queryAllByTestId(retired)).toHaveLength(0);
  expect(view.queryAllByTestId(/^lane-goal-line-road-lane-overflow-1-/)).toHaveLength(2);
  fireEvent.press(view.getByTestId('lane-row-road-lane-overflow-1'));
  await settle();
  expect(view.getByTestId('lanes-detail-retry')).toBeTruthy();
});

test('a new inventory revision redraws the lead goals from its own previews', async () => {
  const view = setup('overflow', { feed: true, edit: (inventory, shows) => {
    inventory.lanes[0].detail_revision = 'a'.repeat(64);
    shows['road-lane-overflow-1'].detail_revision = 'a'.repeat(64);
  } });
  await settle();
  expect(view.getByTestId('lane-goal-line-road-lane-overflow-1-g_road_overflow_1_1')).toBeTruthy();
  const changed = structuredClone(view.fixture.inventory);
  changed.lanes[0].detail_revision = 'b'.repeat(64);
  changed.lanes[0].goals = changed.lanes[0].goals!.slice(1);
  changed.lanes[0].goal_classes = changed.lanes[0].goal_classes!.slice(1);
  view.rerender(changed);
  await settle();
  expect(view.queryByTestId('lane-goal-line-road-lane-overflow-1-g_road_overflow_1_1')).toBeNull();
  expect(view.getByTestId('lane-goal-line-road-lane-overflow-1-g_road_overflow_1_2')).toBeTruthy();
  expect(view.readShow).not.toHaveBeenCalled();
});

test.each([
  ['qqq', [1, 2]], ['dqq', [2, 3]], ['mqq', [1, 2]], ['wqq', [1, 2]], ['bqq', [1, 2]],
  ['qmq', [1, 2]], ['qbw', [1, 2]], ['bmw', [1, 2]], ['mwq', [1, 2]], ['ddd', []],
])('home card lead goals for %s are the first two previews that are not finished', async (letters, expected) => {
  const view = setup('views', { feed: true, edit: inventory => {
    const l = inventory.lanes[7], base = l.goals![0];
    // A working lane always has a card; the lead goals do not depend on the goal classes.
    l.state = 'active'; l.activity = 'working';
    l.goals = [...letters].map((letter, i) => ({ ...base, goal_id: `choice-${i + 1}`, title: `Choice ${i + 1}`, pos: i, rank: i, done: letter === 'd' ? base.total : 0 }));
    l.goals_total = letters.length; l.goal_classes = `${letters}-`; l.goal_road = letters; l.goal_counts = [[...letters].filter(c => /[wm]/.test(c)).length, [...letters].filter(c => c === 'b').length, [...letters].filter(c => c === 'q').length, [...letters].filter(c => c === 'd').length];
  } });
  await settle();
  expect(view.queryAllByTestId(new RegExp(`^lane-goal-line-${lane(8)}-`)).map(n => n.props.testID)).toEqual(expected.map(n => `lane-goal-line-${lane(8)}-choice-${n}`));
});

test('a paused lane is a folded quiet row with no lead goals', async () => {
  const view = setup('views', { feed: true });
  await settle();
  expect(view.queryByTestId(`lane-row-${lane(8)}`)).toBeNull();
  fireEvent.press(view.getByTestId('fold-quiet'));
  expect(view.getByTestId(`lane-fold-row-${lane(8)}`)).toHaveTextContent(/^Paperwork/);
  expect(view.queryAllByTestId(new RegExp(`^lane-goal-line-${lane(8)}-`))).toHaveLength(0);
});

// Synthetic Jest/React Native component journeys: these exercise live inventory reconciliation, not a native transport.
test('an open lane regroups a goal when presence-only activity changes', async () => {
  const id = lane(1), key = 'g_road_views_1_3';
  const view = setup('views', { reduce: false, edit(inventory, shows) {
    inventory.lanes[0].detail_revision = 'a'.repeat(64);
    shows[id].projection!.detail_revision = 'a'.repeat(64);
  }});
  await settle();
  fireEvent.press(view.getByTestId(`lane-row-${id}`));
  await waitFor(() => expect(within(view.getByTestId('lane-group-working')).getByTestId(`goal-head-${key}`)).toBeTruthy());
  const idle = structuredClone(view.fixture.inventory);
  const row = idle.lanes[0];
  row.goal_classes = row.goal_classes!.replace('w', 'm');
  row.goal_road = row.goal_road!.replace('w', 'm');
  row.goals!.find(g => g.goal_id === key)!.working = false;
  view.rerender(idle);
  await settle();
  expect(view.queryByTestId('lane-group-working')).toBeNull();
  expect(within(view.getByTestId('lane-group-moving')).getByTestId(`goal-mark-${key}-moving`)).toBeTruthy();
  view.rerender(view.fixture.inventory);
  await settle();
  expect(within(view.getByTestId('lane-group-working')).getByTestId(`goal-mark-${key}-working`)).toBeTruthy();
}, 15000);

test('an open idle goal does not keep a stale member in Working now', async () => {
  const id = lane(1), key = 'g_road_views_1_3';
  const view = setup('views', { reduce: false, edit(inventory, shows) {
    inventory.lanes[0].detail_revision = 'a'.repeat(64);
    shows[id].projection!.detail_revision = 'a'.repeat(64);
  }});
  await settle();
  fireEvent.press(view.getByTestId(`lane-row-${id}`));
  await waitFor(() => expect(view.getByTestId(`goal-head-${key}`)).toBeTruthy());
  fireEvent.press(view.getByTestId(`goal-head-${key}`));
  await waitFor(() => expect(view.getByTestId('readable-section-working-now')).toBeTruthy());
  const idle = structuredClone(view.fixture.inventory);
  idle.lanes[0].goal_classes = idle.lanes[0].goal_classes!.replace('w', 'm');
  idle.lanes[0].goal_road = idle.lanes[0].goal_road!.replace('w', 'm');
  view.rerender(idle);
  await settle();
  expect(view.queryByTestId('readable-section-working-now')).toBeNull();
}, 15000);

test('inventory activity groups the goals when the detail reply has no projection', async () => {
  const id = lane(1), key = 'g_road_views_1_3';
  const view = setup('views', { reduce: false, edit(_inventory, shows) { shows[id].projection = null; } });
  await settle();
  fireEvent.press(view.getByTestId(`lane-row-${id}`));
  await waitFor(() => expect(within(view.getByTestId('lane-group-working')).getByTestId(`goal-head-${key}`)).toBeTruthy());
}, 15000);

