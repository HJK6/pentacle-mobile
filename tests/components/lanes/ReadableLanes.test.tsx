jest.setTimeout(30_000); // the 5 s default failed with no code cause on a loaded host
jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('../../../src/services/pentacleStream', () => ({ requestWorkLaneShow: jest.fn(), selectOptimisticQuestionAnswerIdentities: () => [] }));
jest.mock('../../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('../../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../../src/components/questions/QuestionDeckCard', () => {
  const React = require('react'); const { Text } = require('react-native');
  return function Question({ laneId }: { laneId?: string }) { return <Text testID="lane-question">Question for {laneId}</Text>; };
});
import React from 'react';
import type { ReactTestRendererJSON } from 'react-test-renderer';
import { AccessibilityInfo, StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { applyWorkLanesInventory, initialPentacleStreamState, parseWorkLaneShow } from 'pentacle-chat-core';
import LanesOverlay from '../../../src/components/lanes/LanesOverlay';
import { selectLaneCardViewModels } from '../../../src/services/workLanes';
import { readableLanesFixture, SLICED_LANE_ID } from '../../../src/harness/readableLanesFixture';
import { readScreenshotWorkLaneShow, seedScreenshotWorkLaneShows } from '../../../src/harness/workLaneShows';
import { p } from '../../../src/components/lanes/LaneAtoms';
import itemCheckCases from '../../../pentacle-chat-core/tests/fixtures/item-check-cases.json';
import itemStatusCases from '../../../pentacle-chat-core/tests/fixtures/item-status-cases.json';

beforeEach(() => jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true));
afterEach(() => jest.restoreAllMocks());
/** `wire` reads the shows as the service sends them, through the real parser (the sliced fixtures always do). */
function setup(variant: 'full' | 'sparse' | 'old' | 'dot' | 'slices' | 'slices_large' = 'full', fixture = readableLanesFixture(variant), wire = variant.startsWith('slices')) {
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  if (wire) seedScreenshotWorkLaneShows(fixture.shows);
  const readShow = jest.fn(async (id: string, options?: import('pentacle-chat-core').WorkLaneShowOptions) => wire ? readScreenshotWorkLaneShow(id, options) : fixture.shows[id]);
  const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={readShow} />);
  return { ...view, readShow };
}
/** Quiet (idle or paused) lanes sit behind the "Quiet lanes" fold and parked lanes behind "Parked lanes"; cards are only busy lanes. */
function openLaneRow(view: ReturnType<typeof render>, laneId: string) {
  if (!view.queryByTestId(`lane-row-${laneId}`)) for (const fold of ['fold-quiet', 'fold-parked']) {
    if (view.queryByTestId(`lane-fold-row-${laneId}`)) break;
    const button = view.queryByTestId(fold);
    if (button && button.props.accessibilityState?.expanded !== true) fireEvent.press(button);
  }
  fireEvent.press(view.queryByTestId(`lane-row-${laneId}`) ?? view.getByTestId(`lane-fold-row-${laneId}`));
}
/** A goal screen shows the first rows of each item group; "Show N more" opens the rest in place. */
function revealItem(view: ReturnType<typeof render>, id: string) {
  for (const more of view.queryAllByTestId(/^goal-.*-more$/)) { if (view.queryByTestId(`spec-row-${id}`)) break; fireEvent.press(more); }
  return view.getByTestId(`spec-row-${id}`);
}
test('the home hub label stays a complete word before the assistant name loads', () => {
  const fixture = readableLanesFixture('full');
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const props = { lanes: selectLaneCardViewModels(state), inventory: state.workLanes, updates: [], top: 0, bottom: 0, onChat: jest.fn(), onClose: jest.fn(), readShow: jest.fn(async (id: string) => fixture.shows[id]) };
  const named = render(<LanesOverlay {...props} assistantName="Assistant" connected />);
  expect(named.getByTestId('lanes-map-assistant').props.accessibilityLabel).toBe('Assistant');
  named.unmount();
  const unnamed = render(<LanesOverlay {...props} assistantName="" connected />);
  expect(unnamed.getByTestId('lanes-map-assistant').props.accessibilityLabel).toBe('assistant');
});
test('lane, goal and spec navigation uses the question card and never exposes raw fields', async () => {
  const view = setup();
  expect(view.queryByTestId('lane-question')).toBeNull();
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  expect(view.getByTestId('lane-question')).toHaveTextContent('Question for sample-lane-4');
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
  await act(async () => {});
  expect(view.getByTestId('readable-goal')).toBeTruthy();
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_1'));
  expect(view.getByTestId('readable-spec')).toBeTruthy();
  expect(view.getByText('Make the release checks reliable.')).toBeTruthy();
  expect(view.queryByText('The screen is ready. Another sentence stays hidden.')).toBeNull();
  expect(view.queryByText('Check the lane navigation.')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Back'));
  expect(view.getByTestId('readable-goal')).toBeTruthy();
});
test.each(['sparse', 'old'] as const)('%s input remains navigable without missing-field placeholders', async variant => {
  const view = setup(variant);
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  expect(view.getByTestId('readable-lane')).toBeTruthy();
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
  await act(async () => {});
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_1'));
  expect(view.getByTestId('readable-spec')).toBeTruthy();
  expect(view.queryByText('Make the release checks reliable.')).toBeNull();
}, 15_000);

test('a v1 show without a projection still opens the lane without inventing members', async () => {
  const fixture = readableLanesFixture('old');
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const show = fixture.shows['sample-lane-4'];
  const readShow = jest.fn(async () => ({ ...show, projection: null, members: [] }));
  const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={readShow} />);
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  expect(view.getByTestId('readable-lane')).toBeTruthy();
  expect(view.queryByTestId('lanes-detail-retry')).toBeNull();
  expect(view.queryByTestId('spec-row-spec_sample__flow_1')).toBeNull();
});

test('loads every detail page before claiming a complete member count', async () => {
  const fixture = readableLanesFixture();
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const show = fixture.shows['sample-lane-4'];
  const revision = 'a'.repeat(64), first = show.members.slice(0, 16), second = show.members.slice(16);
  let release!: (value: typeof show) => void;
  const pending = new Promise<typeof show>(resolve => { release = resolve; });
  const readShow = jest.fn((_id: string, options?: { members_after?: string }) => options?.members_after
    ? pending : Promise.resolve({ ...show, detail_revision: revision, members: first, members_total: show.members.length, members_next: first[first.length - 1].spec_id }));
  const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={readShow} />);
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  expect(view.getByTestId('lanes-members-paging')).toBeTruthy();
  await act(async () => { release({ ...show, detail_revision: revision, members: second, members_total: show.members.length, members_next: null }); await pending; });
  expect(view.queryByTestId('lanes-members-paging')).toBeNull();
  expect(readShow).toHaveBeenCalledTimes(2);
});

test('failed lane loading offers a same-lane retry and does not invent goal classes', async () => {
  const fixture = readableLanesFixture();
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const readShow = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(fixture.shows['sample-lane-4']);
  const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={readShow} />);
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  expect(view.queryByTestId('goal-head-g_sample_3_0')).toBeNull();
  fireEvent.press(view.getByText('Lane details unavailable · Retry'));
  await act(async () => {});
  expect(view.getByTestId('goal-head-g_sample_3_0')).toBeTruthy();
  expect(readShow.mock.calls.map(call => call[0])).toEqual(['sample-lane-4', 'sample-lane-4']);
});

test('spec trouble and checks use the projected fields, not raw status text', async () => {
  const view = setup();
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
  await act(async () => {});
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_3'));
  expect(view.getByText(/3\.0h over estimate/)).toBeTruthy();
  expect(view.getByText(/2 review rounds/)).toBeTruthy();
  expect(view.getByText(/Navigate back without losing position/)).toBeTruthy();
  expect(view.queryByText('The screen is ready. Another sentence stays hidden.')).toBeNull();
  fireEvent.press(view.getByText(/2 passed/));
  expect(view.getByText(/Progress stays visible/)).toBeTruthy();
});

test('full fixture renders blocked facts and recent entries while ordinary specs have no trouble line', async () => {
  const view = setup();
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  expect(view.getByTestId('readable-lane')).toBeTruthy();
  expect(view.queryByTestId('lane-road')).toBeNull();
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
  await act(async () => {});
  const row = view.getByTestId('spec-row-spec_sample__flow_2');
  expect(within(row).queryByText('the review window')).toBeNull(); // the goal's Blocked on fact names the reason
  expect(view.getByText('the review window')).toBeTruthy();
  fireEvent.press(row);
  expect(view.getByText('the review window')).toBeTruthy();
  expect(view.getByText(/Checklist updated/)).toBeTruthy();
  fireEvent.press(view.getByLabelText('Back'));
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_4'));
  expect(view.queryByText(/review rounds/)).toBeNull();
  expect(view.queryByText(/over estimate/)).toBeNull();
});

test('a no-spec lane does not expose contradictory fetched members', async () => {
  const fixture = readableLanesFixture();
  const lane = fixture.inventory.lanes[3];
  lane.no_spec_reason = 'No specs are assigned.';
  fixture.shows[lane.lane_id].projection = lane;
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={async id => fixture.shows[id]} />);
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  expect(view.queryAllByTestId(/^spec-row-/)).toHaveLength(0);
});

test('opening a lane offline waits for reconnect instead of showing invented goals', async () => {
  const fixture = readableLanesFixture();
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const readShow = jest.fn(async (id: string) => fixture.shows[id]);
  const props = { lanes: selectLaneCardViewModels(state), inventory: state.workLanes, assistantName: 'Assistant', updates: [], top: 0, bottom: 0, onChat: jest.fn(), onClose: jest.fn(), readShow };
  const view = render(<LanesOverlay {...props} connected={false} />);
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  expect(view.getByTestId('lanes-connection-wait')).toBeTruthy();
  expect(readShow).not.toHaveBeenCalled();
  view.rerender(<LanesOverlay {...props} connected />);
  await act(async () => {});
  expect(view.getByTestId('goal-head-g_sample_3_0')).toBeTruthy();
});

function snapshotPart(view: ReturnType<typeof render>, id: string) {
  function find(node: ReactTestRendererJSON | (ReactTestRendererJSON | string)[] | string | null): ReactTestRendererJSON | undefined {
    if (!node || typeof node === 'string') return undefined;
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    return node.props.testID === id ? node : find(node.children);
  }
  const node = find(view.toJSON());
  expect(node).toBeDefined();
  // Quoted JSON text preserves significant spaces without emitting trailing
  // whitespace in the snapshot file (the React JSX serializer leaves it bare).
  return JSON.parse(JSON.stringify(node));
}

test('legacy fixture card and item remain visually unchanged without optional keys', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-10T12:00:00Z'));
  const view = setup();
  expect(snapshotPart(view, 'lane-card-sample-lane-4')).toMatchSnapshot('legacy lane card');
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
  await act(async () => {});
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_1'));
  expect(snapshotPart(view, 'readable-spec')).toMatchSnapshot('legacy item');
});

async function openDotItem(view: ReturnType<typeof render>, id = 'spec_sample__flow_1') {
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
  await act(async () => {});
  if (id === 'spec_sample__flow_1') expect(view.getByTestId('item-mark-spec_sample__flow_1-working')).toBeTruthy();
  fireEvent.press(revealItem(view, id));
}

test('waiting word precedes card and header ages, and Dot-only work joins Working now', async () => {
  const view = setup('dot');
  const card = within(view.getByTestId('lane-card-sample-lane-1'));
  expect(card.getByText('waiting on Dot · 3h')).toBeTruthy();
  const home = JSON.stringify(snapshotPart(view, 'readable-home'));
  const workingSection = home.indexOf('readable-section-working-now');
  const movingSection = home.indexOf('readable-section-in-progress');
  const dotCard = home.indexOf('lane-card-sample-lane-4');
  expect(dotCard).toBeGreaterThan(workingSection);
  expect(dotCard).toBeLessThan(movingSection);
  fireEvent.press(view.getByTestId('lane-row-sample-lane-1'));
  await act(async () => {});
  expect(view.getByText('In progress · waiting on Dot · 3h ago')).toBeTruthy();
});

test.each([
  ['spec_sample__flow_1', 'Review passed'],
  ['spec_sample__flow_2', 'Review failed'],
  ['spec_sample__flow_9', 'Lead reported done'],
])('item %s has no separate Dot row and puts Latest below Now', async (id, event) => {
  const view = setup('dot');
  await openDotItem(view, id);
  const item = within(view.getByTestId('readable-spec'));
  expect(item.getByText(`${event} · 2h ago`)).toBeTruthy();
  expect(item.queryByText('Dot')).toBeNull();
  expect(item.queryByText('Dot is on it now')).toBeNull();
  expect(item.queryByText('Dot returned it, in review')).toBeNull();
  const labels = view.getByTestId('readable-spec').findAllByType(Text).map(n => n.props.children);
  expect(labels.indexOf('Latest')).toBeGreaterThan(labels.indexOf('Now'));
});

test('a working Dot entry counts as one more agent on the item and its row is drawn working; review and queued entries add nothing', async () => {
  const view = setup('dot');
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
  await act(async () => {});
  expect(view.getByTestId('item-mark-spec_sample__flow_1-working')).toBeTruthy();
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_1'));
  expect(within(view.getByTestId('readable-spec')).getByText(/(^| · )1 on it now( · |$)/)).toBeTruthy();
  for (const id of ['spec_sample__flow_2', 'spec_sample__flow_9']) {
    const other = setup('dot');
    await openDotItem(other, id);
    expect(within(other.getByTestId('readable-spec')).queryByText(/on it now/)).toBeNull();
  }
});

test('queued backlog row shows its waiting sentence, a not-started row keeps its line as in the originals, and Done rows stay terse', async () => {
  const view = setup('dot');
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
  await act(async () => {});
  expect(within(revealItem(view, 'spec_sample__flow_9')).getByText('Waiting for Dot')).toBeTruthy();
  expect(view.getByTestId('item-mark-spec_sample__flow_9-later')).toBeTruthy();
  expect(within(revealItem(view, 'spec_sample__flow_10')).getByText('The screen is ready for review.')).toBeTruthy();
  // Done rows show the date and hours taken, never a sentence; the first three show, the rest open in place.
  expect(view.queryByTestId('goal-done-open')).toBeNull();
  expect(within(revealItem(view, 'spec_sample__flow_16')).queryByText('The screen is ready for review.')).toBeNull();
});

test.each(['older', 'equal', 'newer', 'missing'] as const)('Latest visibility compares %s progress against the event', async relation => {
  const fixture = readableLanesFixture('dot');
  const member = fixture.shows['sample-lane-4'].members[0];
  const at = Date.parse(member.latest_event!.at);
  member.progress_at = relation === 'missing' ? null : new Date(at + (relation === 'older' ? -1000 : relation === 'newer' ? 1000 : 0)).toISOString();
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={async id => fixture.shows[id]} />);
  await openDotItem(view);
  expect(within(view.getByTestId('readable-spec')).queryByText('Latest') !== null).toBe(relation === 'older' || relation === 'missing');
});

test('an already open item keeps its working Dot count through preview refresh, then shows a report-only detail revision and clears removed keys', async () => {
  const fixture = readableLanesFixture('dot');
  const lane = fixture.inventory.lanes[3], initial = fixture.shows[lane.lane_id];
  const member = initial.members[0];
  delete member.latest_event;
  lane.detail_revision = 'a'.repeat(64); initial.detail_revision = lane.detail_revision;
  const readShow = jest.fn(async () => initial);
  const props = { assistantName: 'Assistant', connected: true, updates: [], top: 0, bottom: 0, onChat: jest.fn(), onClose: jest.fn(), readShow };
  const projected = () => { const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory); return { lanes: selectLaneCardViewModels(state), inventory: state.workLanes }; };
  const view = render(<LanesOverlay {...props} {...projected()} />);
  await openDotItem(view);
  expect(within(view.getByTestId('readable-spec')).queryByText('Latest')).toBeNull();
  lane.members![0] = { ...lane.members![0], seats: [{ stream_id: 'sample', role: null, host: null, visibility: null, activity: 'idle', last_activity: null }] };
  view.rerender(<LanesOverlay {...props} {...projected()} />);
  expect(within(view.getByTestId('readable-spec')).getByText(/(^| · )1 on it now( · |$)/)).toBeTruthy();
  const updated = { ...initial, detail_revision: 'b'.repeat(64), projection: { ...lane, detail_revision: 'b'.repeat(64) }, members: initial.members.map(m => m.spec_id === member.spec_id ? { ...m, latest_event: { kind: 'review_passed' as const, at: new Date().toISOString() } } : m) };
  readShow.mockImplementation(async () => updated);
  lane.detail_revision = updated.detail_revision;
  view.rerender(<LanesOverlay {...props} {...projected()} />);
  await act(async () => {});
  expect(within(view.getByTestId('readable-spec')).getByText('Review passed · now ago')).toBeTruthy();
  const cleared = { ...updated, detail_revision: 'c'.repeat(64), projection: { ...lane, detail_revision: 'c'.repeat(64) }, members: updated.members.map(({ external, latest_event, ...m }) => m) };
  readShow.mockImplementation(async () => cleared);
  lane.detail_revision = cleared.detail_revision;
  view.rerender(<LanesOverlay {...props} {...projected()} />);
  await act(async () => {});
  const item = within(view.getByTestId('readable-spec'));
  expect(item.queryByText(/on it now/)).toBeNull(); expect(item.queryByText('Latest')).toBeNull();
});

test('malformed optional wire values preserve the existing card and item render', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-10T12:00:00Z'));
  const fixture = readableLanesFixture();
  const props = { assistantName: 'Assistant', connected: true, updates: [], top: 0, bottom: 0, onChat: jest.fn(), onClose: jest.fn() };
  async function capture(malformed: boolean) {
    if (malformed) {
      for (const lane of fixture.inventory.lanes) Object.assign(lane, { activity: 'unrecognized-value', external: { label: 'Dot', queued: -1 } });
      for (const show of Object.values(fixture.shows)) for (const member of show.members)
        Object.assign(member, { external: [{ label: 'Dot', state: 'unknown' }], latest_event: { kind: 'unknown', at: 'bad-time' } });
    }
    const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
    const view = render(<LanesOverlay {...props} lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} readShow={async id => parseWorkLaneShow(fixture.shows[id])!} />);
    const card = JSON.stringify(snapshotPart(view, 'lane-card-sample-lane-4'));
    fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
    await act(async () => {});
    fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
    await act(async () => {});
    fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_1'));
    const item = JSON.stringify(snapshotPart(view, 'readable-spec'));
    view.unmount();
    return { card, item };
  }
  const baseline = await capture(false);
  expect(await capture(true)).toEqual(baseline);
});

const itemStages = [
  { status: 'backlog', word: 'Backlog' },
  { status: 'ready_for_dev', word: 'Ready for dev' },
  { status: 'analysis', word: 'Analysis', trouble: true },
  { status: 'in_progress', word: 'In progress', trouble: true },
  { status: 'needs_qa', word: 'Needs QA', trouble: true },
  { status: 'blocked', word: 'Blocked' },
  { status: 'completed', word: 'Done' },
  { status: 'deprecated', word: 'Deprecated' },
] as const;
const laneStates = [
  { laneState: 'active', parked: null, laneWord: 'In progress' },
  { laneState: 'paused', parked: null, laneWord: 'Paused' },
  { laneState: 'blocked', parked: null, laneWord: 'Blocked' },
  { laneState: 'paused', parked: { at: '2026-01-01', reason: 'Later' }, laneWord: 'Parked' },
  { laneState: 'done', parked: null, laneWord: 'Done' },
] as const;

test.each(laneStates.flatMap(lane =>
  [0, 2].flatMap(days => [false, true].flatMap(led =>
    itemStages.map(stage => ({ ...lane, ...stage, days, led }))))))(
  '$laneWord lane, $status item, lead=$led, transition age=$days days',
  async ({ laneState, parked, laneWord, status, word, days, led, ...stage }) => {
    const fixture = readableLanesFixture();
    const lane = fixture.inventory.lanes.find(l => l.lane_id === 'sample-lane-4')!;
    const show = fixture.shows[lane.lane_id];
    const item = show.members.find(m => m.spec_id === 'spec_sample__flow_1')!;
    const lead = { stream_id: 'sample:lead', host: 'sample', provider: null, activity: 'idle', eta_at: null, active_step: null };
    const transitionAt = new Date(Date.now() - days * 86_400_000).toISOString();
    Object.assign(item, { status, lead_seat: led ? lead : null, open_questions: null, transitions: [{ status, at: transitionAt }] });
    show.members = [item];
    // A lane can finish between the inventory frame and an open detail reply.
    Object.assign(lane, { state: laneState === 'done' ? 'active' : laneState, parked, members: [] });
    show.projection = { ...lane, state: laneState, members_total: 1 };
    const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
    const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async () => show)} />);
    // Parked and paused lanes are reached through their folded rows; there is no Parked screen.
    expect(view.queryByTestId('parked-button')).toBeNull();
    openLaneRow(view, lane.lane_id);
    await act(async () => {});
    const top = within(view.getByTestId('lanes-layer-top'));
    expect(top.getByText(new RegExp(`^${laneWord} ·`))).toBeTruthy();
    fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
    await act(async () => {});
    const rowId = 'spec-row-spec_sample__flow_1';
    if (status === 'deprecated') {
      expect(view.queryByTestId(rowId)).toBeNull();
      return;
    }
    const row = revealItem(view, 'spec_sample__flow_1');
    // Goal-screen rows carry no stage word; the stage is the item screen's chip.
    expect(within(row).queryByTestId(`spec-stage-spec_sample__flow_1`)).toBeNull();
    fireEvent.press(row);
    const detail = within(view.getByTestId('readable-spec'));
    expect(detail.getByText(word)).toBeTruthy();
    expect(detail.queryByText(/Planning \d+d|Building \d+d|In review \d+d/)).toBeNull();
    const ageText = detail.queryByText(/(?:Analysis|In progress|Ready|Needs QA|Backlog|Blocked|Done|Deprecated) \d+d/);
    if (days && 'trouble' in stage) expect(ageText).toHaveTextContent(`${word} ${days}d`);
    else expect(ageText).toBeNull();
  },
);

test.each([
  ['active', null, 'In progress'], ['paused', null, 'Paused'], ['blocked', null, 'Blocked'],
] as const)('lane row displays stored state %s without lead-health words', async (stateName, parked, expected) => {
  const fixture = readableLanesFixture();
  const lane = fixture.inventory.lanes.find(l => l.lane_id === 'sample-lane-4')!;
  Object.assign(lane, { state: stateName, parked, lead: null, state_reason: 'lead_lost' });
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async () => fixture.shows['sample-lane-4'])} />);
  // A busy lane's card line falls back to its stored state while it has no update; a paused lane is a quiet folded row.
  if (stateName === 'paused') {
    expect(view.queryByTestId('lane-row-sample-lane-4')).toBeNull();
    fireEvent.press(view.getByTestId('fold-quiet'));
    expect(within(view.getByTestId('lane-fold-row-sample-lane-4')).queryByText(/lead lost|lead offline|recovering|no lead/i)).toBeNull();
  } else {
    const row = within(view.getByTestId('lane-row-sample-lane-4'));
    expect(row.getByTestId('lane-line-sample-lane-4')).toHaveTextContent(expected);
    expect(row.queryByText(/lead lost|lead offline|recovering|no lead/i)).toBeNull();
  }
  openLaneRow(view, 'sample-lane-4');
  await act(async () => {});
  expect(view.getByTestId('readable-header-sub')).toHaveTextContent(new RegExp(`^${expected}`));
  expect(view.getByTestId('readable-header-sub')).not.toHaveTextContent(/lead lost|lead offline|recovering|no lead/i);
});

test('parked lane row names its stored state', async () => {
  const fixture = readableLanesFixture();
  Object.assign(fixture.inventory.lanes[3], { state: 'paused', parked: { at: '2026-01-01T12:00:00Z', reason: 'Later' } });
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async () => fixture.shows['sample-lane-4'])} />);
  expect(view.queryByTestId('parked-button')).toBeNull();
  expect(view.getByTestId('fold-parked')).toHaveTextContent(/Parked lanes/);
  fireEvent.press(view.getByTestId('fold-parked'));
  const row = view.getAllByTestId(/^lane-fold-row-/).find(node => node.props.testID === `lane-fold-row-${fixture.inventory.lanes[3].lane_id}`)!;
  expect(row).toHaveTextContent(/Jan 1/);
  fireEvent.press(row);
  await act(async () => {});
  expect(view.getByTestId('readable-header-sub')).toHaveTextContent(/^Parked/);
});

test('a lane with an open question carries a static mark on its card and home shows no question card', () => {
  const view = setup();
  const row = within(view.getByTestId('lane-row-sample-lane-4'));
  expect(row.getByTestId('lane-question-sample-lane-4')).toHaveTextContent('?');
  expect(view.queryByTestId('lane-question-button-sample-lane-4')).toBeNull();
  expect(view.queryByTestId('lane-question')).toBeNull();
});

test('a seat-only inventory change refreshes an open item', async () => {
  const fixture = readableLanesFixture();
  const lane = fixture.inventory.lanes.find(l => l.lane_id === 'sample-lane-4')!;
  const show = fixture.shows['sample-lane-4'];
  const item = show.members.find(m => m.spec_id === 'spec_sample__flow_1')!;
  const transitionAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
  Object.assign(item, { status: 'in_progress', lead_seat: null, seats: [], seats_total: 0, transitions: [{ status: 'in_progress', at: transitionAt }] });
  Object.assign(lane, { members: [item] });
  const readShow = jest.fn(async () => show);
  const props = (state: ReturnType<typeof applyWorkLanesInventory>) => ({ lanes: selectLaneCardViewModels(state), inventory: state.workLanes, assistantName: 'Assistant', connected: true, updates: [], top: 0, bottom: 0, onChat: jest.fn(), onClose: jest.fn(), readShow });
  const view = render(<LanesOverlay {...props(applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory))} />);
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4')); await act(async () => {});
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0')); await act(async () => {});
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_1'));
  expect(within(view.getByTestId('readable-spec')).getByText('In progress')).toBeTruthy();
  expect(within(view.getByTestId('readable-spec')).getByText(/No agent assigned/)).toBeTruthy();
  const changed = { ...lane, members: [{ ...item, seats_total: 1, lead_seat: { stream_id: 'host:lead', host: 'host', provider: null, activity: 'idle', eta_at: null, active_step: null } }] };
  const next = applyWorkLanesInventory(initialPentacleStreamState, { ...fixture.inventory, lanes: fixture.inventory.lanes.map(l => l.lane_id === lane.lane_id ? changed : l) });
  view.rerender(<LanesOverlay {...props(next)} />); await act(async () => {});
  expect(within(view.getByTestId('readable-spec')).getByText('In progress')).toBeTruthy();
  expect(within(view.getByTestId('readable-spec')).getByText(/In progress 3d/)).toBeTruthy();
  expect(within(view.getByTestId('readable-spec')).queryByText(/No agent assigned/)).toBeNull();
});

const texts = (node: ReturnType<ReturnType<typeof render>['getByText']>): string => node.children.map(child => typeof child === 'string' ? child : texts(child)).join('');
/** One item on its goal screen. `set` sends a newer inventory row over the held detail. */
async function itemScreen(fields: Record<string, unknown>, goalClass = 'm') {
  const fixture = readableLanesFixture();
  const lane = fixture.inventory.lanes.find(l => l.lane_id === 'sample-lane-4')!;
  const show = fixture.shows[lane.lane_id];
  const { lead_seat, seats, seats_total, expected_wait, external, open_questions, criteria, checks, ...base } = show.members.find(m => m.spec_id === 'spec_sample__flow_1')!;
  const row = { ...base, terminal: null, ...fields } as typeof show.members[number];
  lane.goal_classes = goalClass + lane.goal_classes!.slice(1);
  Object.assign(show, { members: [row], projection: { ...lane, members: [row], members_total: 1 } });
  const props = (member: typeof row) => {
    const state = applyWorkLanesInventory(initialPentacleStreamState, { ...fixture.inventory, lanes: fixture.inventory.lanes.map(l => l.lane_id === lane.lane_id ? { ...lane, members: [member] } : l) });
    return { lanes: selectLaneCardViewModels(state), inventory: state.workLanes, assistantName: 'Assistant', connected: true, updates: [], top: 0, bottom: 0, onChat: jest.fn(), onClose: jest.fn(), readShow };
  };
  const readShow = jest.fn(async () => show);
  const view = render(<LanesOverlay {...props(row)} />);
  openLaneRow(view, lane.lane_id); await act(async () => {});
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0')); await act(async () => {});
  return { view, row, set: async (next: Record<string, unknown>) => { view.rerender(<LanesOverlay {...props({ ...row, ...next })} />); await act(async () => {}); } };
}

test.each(itemStatusCases)('$name: the item sits in its group and shows its own stage', async ({ member, stage, kind, note, goal_class }) => {
  // A finished goal is folded away and a goal that is not working rules out working seats, so only w matters here.
  const { view } = await itemScreen(member, goal_class === 'w' ? 'w' : 'm');
  const section = { needs: 'needs-you', working: 'working-now', blocked: 'blocked', in_progress: 'in-progress', next: 'not-started', later: 'not-started', done: 'done' }[kind];
  expect(view.getByTestId(`item-mark-spec_sample__flow_1-${kind}`)).toBeTruthy();
  // The goal holds this one item, so its section is the only one.
  expect(view.getAllByTestId(/^readable-section-/).map(node => node.props.testID)).toContain(`readable-section-${section}`);
  if (section !== 'not-started') expect(view.queryByTestId('readable-section-not-started')).toBeNull();
  expect(!!within(view.getByTestId('spec-row-spec_sample__flow_1')).queryByText(/No agent assigned/)).toBe(!!note);
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_1'));
  const detail = within(view.getByTestId('readable-spec'));
  expect(detail.getByText(stage)).toBeTruthy();
  expect(!!detail.queryByText(/No agent assigned/)).toBe(!!note);
});

test('hours left go when an open item screen sees the item finish, and a reopened item shows its newest estimate', async () => {
  const at = (minute: number) => ({ observation: { quality: 'fresh', observed_at: `2026-12-01T10:0${minute}:00Z`, error: null } });
  const { view, set } = await itemScreen({ status: 'in_progress', ac_checked: 0, ac_total: 3, estimate: { p25: 0, p75: 1, median: 0.5, as_of: null, provisional: false },
    worked: { elapsed_h: 9, censored: false, active_h: 4, seats: 1, qa_rounds: 0, as_of: '2026-12-01T10:00:00Z' }, ...at(1) });
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_1'));
  const text = () => JSON.stringify(snapshotPart(view, 'readable-spec'));
  expect(text()).toMatch(/<1h left/);
  await set({ status: 'completed', terminal: 'completed', ...at(3) });
  expect(text()).not.toMatch(/h left/);
  expect(text()).toMatch(/4\.0h worked/);
  // The item is open again, so its hours are back.
  await set({ ...at(0) });
  expect(text()).toMatch(/<1h left/);
  await set({ estimate: { p25: 1, p75: 4, median: 2, as_of: null, provisional: false }, ...at(4) });
  expect(text()).toMatch(/~2h left/);
});

test.each(itemCheckCases)('checks, $name: only checks that agree with their list are shown as resolved', async ({ member, shown }) => {
  const { view } = await itemScreen({ recent: [], estimate: null, ...member });
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_1'));
  const detail = within(view.getByTestId('readable-spec'));
  const text = (id: string) => { const node = detail.queryByTestId(id); return node ? texts(node) : null; };
  if (shown.passed.length) fireEvent.press(detail.getByText(`Show ${shown.passed.length} passed`));
  const groups: Array<[string, number | null, string[]]> = [], passed: string[] = [], recent: string[] = [];
  let inRecent = false;
  for (const node of detail.getAllByText(/./)) {
    const line = texts(node);
    if (node.props.testID === 'readable-section-recent') inRecent = true;
    else if (inRecent) recent.push(line.replace(/ · \d+[mhd]$/, ''));
    else if (String(node.props.testID ?? '').startsWith('readable-section-')) { const [name, count] = line.split(' · '); groups.push([name, count === undefined ? null : Number(count), []]); }
    else if (line.startsWith('✓  ')) passed.push(line.slice(3));
    else if (/^[○→‖–]  /.test(line)) groups[groups.length - 1][2].push(line);
  }
  expect({ bar: text('spec-bar-label'), summary: text('spec-results'), warning: text('spec-unverified'), notice: text('spec-checks-notice'), groups, passed, recent })
    .toEqual({ ...shown, bar: shown.bar && `${shown.bar} checks resolved` });
  // The whole page, Recent included.
  expect(/resolved/i.test(texts(view.getByTestId('readable-spec')))).toBe(!!shown.bar);
});

test('hours left stand beside the stage when an item has no checks bar', async () => {
  for (const none of [{ ac_checked: 0, ac_total: 0, criteria: [] }, { ac_checked: null, ac_total: null, criteria: [], acceptance_error: 'repeated' }]) {
    const { view } = await itemScreen({ status: 'in_progress', recent: [], estimate: { p25: 0, p75: 1, median: 0.5, as_of: null, provisional: false }, ...none });
    fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_1'));
    expect(within(view.getByTestId('readable-spec')).queryByTestId('spec-bar')).toBeNull();
    expect(texts(view.getByTestId('readable-spec'))).toMatch(/<1h left/);
    view.unmount();
  }
});

test('done lane is absent from the open board', () => {
  const fixture = readableLanesFixture();
  const lane = { ...fixture.inventory.lanes[3], state: 'done' };
  const state = applyWorkLanesInventory(initialPentacleStreamState, { ...fixture.inventory, lanes: [lane] });
  expect(selectLaneCardViewModels(state)).toHaveLength(0);
});

test('finished goals start folded, open for inspection and can be hidden again', async () => {
  const fixture = readableLanesFixture('full');
  const lane = fixture.inventory.lanes[3];
  lane.goal_classes = 'wqqdqqqqq';
  lane.goal_counts = [1, 0, 6, 1];
  const view = setup('full', fixture);
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  const finished = 'goal-head-g_sample_3_3'; // a finished goal has no row among the open groups
  expect(view.getByTestId('goal-head-g_sample_3_4')).toBeTruthy();
  expect(view.queryByTestId(finished)).toBeNull();
  expect(view.getByTestId('fold-finished-goals')).toHaveTextContent(/Finished.*1/);
  fireEvent.press(view.getByTestId('fold-finished-goals'));
  fireEvent.press(view.getByTestId('fold-finished-goals-row-g_sample_3_3'));
  await act(async () => {});
  expect(view.getByTestId('readable-goal')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Back'));
  expect(view.getByTestId('fold-finished-goals-row-g_sample_3_3')).toBeTruthy();
  fireEvent.press(view.getByTestId('fold-finished-goals'));
  expect(view.queryByTestId('fold-finished-goals-row-g_sample_3_3')).toBeNull();
});
/** The item's stage chip: the one bordered text with exactly this word on the item screen. */
const stageChip = (view: ReturnType<typeof render>, word: string) => {
  const chips = within(view.getByTestId('readable-spec')).getAllByText(word).filter(node => StyleSheet.flatten(node.props.style)?.borderWidth === 1);
  expect(chips).toHaveLength(1);
  return chips[0]!;
};
test('an open off-preview waiting item refreshes to Blocked and Review when an inventory revision follows its expiry', async () => {
  // The daemon folds wait states into detail_revision; the next inventory after expiry carries a new one.
  const offPreview = (variant: 'wait' | 'wait_due', revision: string) => {
    const fixture = readableLanesFixture(variant);
    const lane = fixture.inventory.lanes[3];
    lane.members = (lane.members ?? []).filter(m => m.spec_id !== 'spec_sample__flow_2');
    lane.detail_revision = revision;
    return fixture;
  };
  const before = offPreview('wait', 'a'.repeat(64)), after = offPreview('wait_due', 'b'.repeat(64));
  let current = before;
  const readShow = jest.fn(async (id: string) => current.shows[id]);
  const props = (fixture: typeof before) => {
    const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
    return { lanes: selectLaneCardViewModels(state), inventory: state.workLanes, assistantName: 'Assistant', connected: true,
      updates: [], top: 0, bottom: 0, onChat: jest.fn(), onClose: jest.fn(), readShow };
  };
  const view = render(<LanesOverlay {...props(before)} />);
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
  await act(async () => {});
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_2'));
  expect(view.getByTestId('spec-fact-waiting')).toBeTruthy();
  const reads = readShow.mock.calls.length;
  current = after;
  view.rerender(<LanesOverlay {...props(after)} />);
  await act(async () => {});
  // Same root (rerender, no remount): the open item reloads on the new revision and stays open.
  expect(readShow.mock.calls.length).toBeGreaterThan(reads);
  expect(view.getByTestId('readable-spec')).toBeTruthy();
  expect(view.getByTestId('spec-fact-review')).toHaveTextContent(/Wait due · was until 2027-01-08T19:00:00Z/);
  expect(view.queryByTestId('spec-fact-waiting')).toBeNull();
  expect(stageChip(view, 'Blocked')).toHaveStyle({ color: p.yellow });
});
test('a valid expected wait moves its item to Waiting beside the raw reason; a returned wait reads as review', async () => {
  const fixture = readableLanesFixture('wait');
  const member = fixture.shows['sample-lane-4'].members.find(m => m.spec_id === 'spec_sample__flow_2')!;
  expect(member.status).toBe('blocked');
  expect(member.lead_seat?.activity).toBe('idle');
  Object.assign(member, { ac_checked: 1, ac_total: 2, criteria: [{ title: 'Page opens', disposition: 'done' }, { title: 'Data loads', disposition: 'open' }] });
  const view = setup('full', fixture);
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
  await act(async () => {});
  expect(view.getByTestId('readable-section-waiting')).toHaveTextContent(/Waiting/);
  expect(view.getByTestId('readable-section-blocked')).toHaveTextContent(/Blocked/);
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_2'));
  expect(view.getByTestId('spec-fact-waiting')).toHaveTextContent(/Until 2027-01-08T19:00:00Z · Thirty-day comparison\./);
  expect(view.getAllByText('the review window').length).toBeGreaterThan(0);
  expect(view.getByTestId('spec-fact-shipped')).toHaveTextContent(/release-fixture/);
  expect(view.queryByTestId('spec-fact-review')).toBeNull();
  // The item's own chip and bar say Waiting, not Blocked.
  expect(stageChip(view, 'Waiting')).toHaveStyle({ color: p.green });
  expect(view.getByTestId('spec-bar')).toBeTruthy();
  expect(view.queryByTestId('spec-bar-hatch')).toBeNull();
  view.unmount();

  member.lead_seat = null;
  member.expected_wait = { ...member.expected_wait!, state: 'due' };
  const due = setup('full', fixture);
  fireEvent.press(due.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  fireEvent.press(due.getByTestId('goal-head-g_sample_3_0'));
  await act(async () => {});
  expect(due.queryByTestId('readable-section-waiting')).toBeNull();
  expect(due.getByTestId('readable-section-blocked')).toBeTruthy();
  fireEvent.press(due.getByTestId('spec-row-spec_sample__flow_2'));
  expect(due.getByTestId('spec-fact-review')).toHaveTextContent(/Wait due · was until 2027-01-08T19:00:00Z/);
  expect(due.queryByTestId('spec-fact-waiting')).toBeNull();
  // A returned wait is a real blocker again: Blocked, yellow and hatched.
  expect(stageChip(due, 'Blocked')).toHaveStyle({ color: p.yellow });
  expect(due.getByTestId('spec-bar-hatch')).toBeTruthy();
});

test('Atlas says nothing about the age of its data', async () => {
  const fixture = readableLanesFixture('full');
  Object.assign(fixture.inventory, { work_index: { available: false, snapshot_at: '2026-01-02T00:00:00.000Z' } });
  const view = setup('full', fixture);
  await act(async () => {});
  expect(view.getByTestId('lane-row-sample-lane-4')).toBeTruthy();
  expect(view.queryByText(/DATA AS OF|2026-01-02/)).toBeNull();
});

test('lane detail shows no thread or agent id', async () => {
  const owner = 'thr-' + 'b'.repeat(32);
  for (const executor of [null, { stream_id: 'hosta:replacement', generation: 'g2' }]) {
    const fixture = readableLanesFixture('full');
    Object.assign(fixture.inventory.lanes[3], { accountable_thread_id: owner, executor });
    const view = setup('full', fixture);
    openLaneRow(view, 'sample-lane-4');
    await act(async () => {});
    expect(view.getByTestId('lane-lead')).toBeTruthy();
    expect(view.queryByText(/thr-|hosta:replacement|Unassigned/)).toBeNull();
    view.unmount();
  }
});
test.each(['stored', 'review'] as const)('stored observation displays its review details: %s', async variant => {
  const view = setup('full', readableLanesFixture(variant));
  fireEvent.press(view.getByTestId('lane-row-sample-lane-4'));
  await act(async () => {});
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
  await act(async () => {});
  expect(view.getByTestId('goal-fact-blocked')).toHaveTextContent(/Supplier outage[.]/);
  expect(view.getByTestId('goal-bar-bar-blocked')).toBeTruthy();
  expect(view.getByTestId(variant === 'stored' ? 'readable-section-waiting' : 'readable-section-needs-you')).toBeTruthy();
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_2'));
  const active = variant === 'stored';
  expect(view.getByTestId(active ? 'spec-fact-waiting' : 'spec-fact-review')).toHaveTextContent(/19:00:00Z · Thirty-day comparison/);
  expect(stageChip(view, active ? 'Waiting' : 'Review due')).toHaveStyle({ color: active ? p.green : p.yellow });
  expect(view.getAllByText('Compare wake counts.').length).toBeGreaterThan(0);
  expect(view.queryByTestId('spec-bar-hatch')).toBeNull();
  view.unmount();
});

test('the lane screen lists Up next before Waiting on a qx road', async () => {
  const fixture = readableLanesFixture('full');
  const lane = fixture.inventory.lanes[1];
  Object.assign(lane, { goal_view_road: 'qx', goal_view_classes: 'xq-', goal_view_counts: [0, 0, 1, 0, 1] });
  lane.goals!.forEach((goal, i) => Object.assign(goal, { view_pos: 1 - i }));
  const view = setup('full', fixture);
  openLaneRow(view, lane.lane_id);
  await act(async () => {});
  expect(view.getAllByTestId(/^lane-group-/).map(group => group.props.testID))
    .toEqual(['lane-group-queued', 'lane-group-waiting']);
});

test.each(['09:00:00Z', '19:00:00Z'])('legacy review preserves its clock and long next check at %s', async clock => {
  const fixture = readableLanesFixture('wait_due');
  const item = fixture.shows['sample-lane-4'].members.find(m => m.spec_id === 'spec_sample__flow_2')!;
  const action = 'Compare the latest daily counts with the original baseline and record whether the change persisted across all seven days before deciding to continue the observation.';
  item.expected_wait!.until = '2027-01-08T' + clock;
  item.next_line = null;
  item.next_action_text = action;
  const view = setup('full', fixture);
  openLaneRow(view, 'sample-lane-4');
  await act(async () => {});
  fireEvent.press(view.getByTestId('goal-head-g_sample_3_0'));
  await act(async () => {});
  fireEvent.press(view.getByTestId('spec-row-spec_sample__flow_2'));
  expect(view.getByTestId('spec-fact-review')).toHaveTextContent(new RegExp(clock));
  expect(view.getByText(action)).toBeTruthy();
});

/* ---------- slices: one closed heading per slice with goals ---------- */
const WATER = 'sl-sample-water', SEED = 'sl-sample-seed', SHED = 'sl-sample-shed';
const g = (n: number) => `g_slice_${String(n).padStart(3, '0')}`;
async function openSliced(view: ReturnType<typeof render>) {
  openLaneRow(view, SLICED_LANE_ID);
  await act(async () => {});
}
const press = (view: ReturnType<typeof render>, id: string) => fireEvent.press(view.getByTestId(id));
const testIds = (node: ReturnType<ReturnType<typeof render>['getByTestId']>, pattern: RegExp) => within(node).queryAllByTestId(pattern).map(n => n.props.testID as string);
/** Every goal the screen draws: goal rows and fold rows, in the order drawn. */
const drawnGoals = (view: ReturnType<typeof render>) => view.queryAllByTestId(/^(goal-head-|fold-(parked|finished)-goals(-sl-[a-z-]+)?-row-)/)
  .map(n => String(n.props.testID).replace(/^.*(goal-head-|-row-)/, ''));

test('a lane with slices shows one closed heading per slice with goals, in the order sent, above the goals in no slice', async () => {
  const view = setup('slices');
  await openSliced(view);
  expect(view.queryAllByTestId(/^slice-head-/).map(n => n.props.testID)).toEqual([`slice-head-${WATER}`, `slice-head-${SEED}`, `slice-head-${SHED}`]);
  expect(view.queryByTestId('slice-head-sl-sample-empty')).toBeNull();
  for (const id of [WATER, SEED, SHED]) {
    expect(view.getByTestId(`slice-head-${id}`).props.accessibilityState).toEqual({ expanded: false });
    expect(view.queryByTestId(`slice-rows-${id}`)).toBeNull();
    expect(view.queryByTestId(`slice-accent-${id}`)).toBeNull();
  }
  for (const n of [1, 2, 3, 4, 5, 6, 10, 11, 13]) expect(view.queryByTestId(`goal-head-${g(n)}`)).toBeNull();
  // Goals in no slice keep today's sections and the lane's own folds, below the headings.
  const lane = view.getByTestId('readable-lane');
  const order = testIds(lane, /^(slice-head-|lane-group-)/);
  expect(order).toEqual([`slice-head-${WATER}`, `slice-head-${SEED}`, `slice-head-${SHED}`, 'lane-group-moving', 'lane-group-queued']);
  expect(testIds(view.getByTestId('lane-group-queued'), /^goal-head-/)).toEqual([`goal-head-${g(15)}`]);
  press(view, 'fold-parked-goals'); press(view, 'fold-finished-goals');
  expect(testIds(view.getByTestId('fold-parked-goals-rows'), /-row-/)).toEqual([`fold-parked-goals-row-${g(18)}`]);
  expect(testIds(view.getByTestId('fold-finished-goals-rows'), /-row-/)).toEqual([`fold-finished-goals-row-${g(17)}`]);
});

test('a heading shows its name, count of every goal and the four-state line, and is spoken so', async () => {
  const view = setup('slices');
  await openSliced(view);
  expect(view.getByTestId(`slice-name-${WATER}`)).toHaveTextContent('Watering rounds');
  expect(view.getByTestId(`slice-count-${WATER}`)).toHaveTextContent('9 goals');
  expect(view.getByTestId(`slice-state-${WATER}`)).toHaveTextContent('1 working · 2 in progress · 1 blocked · 1 waiting');
  expect(view.getByTestId(`slice-count-${SEED}`)).toHaveTextContent('3 goals');
  expect(view.getByTestId(`slice-state-${SEED}`)).toHaveTextContent('1 in progress');
  expect(view.getByTestId(`slice-count-${SHED}`)).toHaveTextContent('2 goals');
  expect(view.queryByTestId(`slice-state-${SHED}`)).toBeNull();
  const head = view.getByTestId(`slice-head-${WATER}`);
  expect(head.props.accessibilityRole).toBe('button');
  expect(head.props.accessibilityLabel).toBe('Watering rounds, 9 goals, 1 working · 2 in progress · 1 blocked · 1 waiting');
  expect(view.getByTestId(`slice-head-${SHED}`).props.accessibilityLabel).toBe('Tool shed, 2 goals');
  // The name and the count are the bold title face and the muted mono capitals; the name takes at most two lines.
  const name = StyleSheet.flatten(view.getByTestId(`slice-name-${WATER}`).props.style), count = StyleSheet.flatten(view.getByTestId(`slice-count-${WATER}`).props.style);
  expect(view.getByTestId(`slice-name-${WATER}`).props.numberOfLines).toBe(2);
  expect(name.fontFamily).toMatch(/bold/i);
  expect(count).toMatchObject({ color: p.muted, textTransform: 'uppercase' });
  expect(StyleSheet.flatten(view.getByTestId(`slice-state-${WATER}`).props.style)).toMatchObject({ color: p.muted, textTransform: 'uppercase' });
  press(view, `slice-head-${WATER}`);
  expect(view.getByTestId(`slice-head-${WATER}`).props.accessibilityState).toEqual({ expanded: true });
});

test('a tap opens and closes a slice; an open slice shows its rows in state and road order, then its folds, beside one accent line', async () => {
  const view = setup('slices');
  await openSliced(view);
  press(view, `slice-head-${WATER}`);
  const rows = view.getByTestId(`slice-rows-${WATER}`);
  // Working, in progress, blocked, up next, waiting; the road's order inside a state; no state headings.
  expect(testIds(rows, /^goal-head-/)).toEqual([3, 2, 5, 4, 1, 6].map(n => `goal-head-${g(n)}`));
  expect(within(rows).queryAllByTestId(/^readable-section-/)).toHaveLength(0);
  expect(testIds(rows, /^fold-/).filter(id => !/-rows$|-row-/.test(id))).toEqual([`fold-parked-goals-${WATER}`, `fold-finished-goals-${WATER}`]);
  expect(view.getByTestId(`fold-parked-goals-${WATER}`)).toHaveTextContent('Parked1');
  expect(view.getByTestId(`fold-finished-goals-${WATER}`)).toHaveTextContent('Finished2');
  press(view, `fold-finished-goals-${WATER}`);
  expect(testIds(view.getByTestId(`fold-finished-goals-${WATER}-rows`), /-row-/)).toEqual([8, 9].map(n => `fold-finished-goals-${WATER}-row-${g(n)}`));
  // The accent line runs beside the heading and every drawn row of the slice and ends before the next heading.
  const slice = view.getByTestId(`slice-${WATER}`), accent = view.getByTestId(`slice-accent-${WATER}`);
  expect(within(slice).getByTestId(`slice-accent-${WATER}`)).toBe(accent);
  expect(within(slice).getByTestId(`slice-head-${WATER}`)).toBeTruthy();
  expect(within(slice).getByTestId(`fold-finished-goals-${WATER}-row-${g(9)}`)).toBeTruthy();
  expect(within(slice).queryByTestId(`slice-head-${SEED}`)).toBeNull();
  // It starts level with the heading's name and runs to the bottom of the slice's last drawn row.
  expect(StyleSheet.flatten(accent.props.style)).toMatchObject({ position: 'absolute', top: StyleSheet.flatten(view.getByTestId(`slice-head-${WATER}`).props.style).paddingTop, bottom: 0 });
  // A slice has no Parked or Finished fold when it has no such goals.
  press(view, `slice-head-${SEED}`);
  expect(view.queryByTestId(`fold-parked-goals-${SEED}`)).toBeNull();
  expect(view.getByTestId(`fold-finished-goals-${SEED}`)).toBeTruthy();
  press(view, `slice-head-${WATER}`);
  expect(view.queryByTestId(`slice-rows-${WATER}`)).toBeNull();
  expect(view.queryByTestId(`slice-accent-${WATER}`)).toBeNull();
  expect(view.queryByTestId(`goal-head-${g(3)}`)).toBeNull();
  expect(view.getByTestId(`slice-rows-${SEED}`)).toBeTruthy();
});

test('two slices open at once keep independent inner folds; a closed and reopened slice has its folds closed', async () => {
  const view = setup('slices');
  await openSliced(view);
  press(view, `slice-head-${WATER}`); press(view, `slice-head-${SEED}`);
  press(view, `fold-finished-goals-${WATER}`);
  expect(view.getByTestId(`fold-finished-goals-${WATER}`).props.accessibilityState).toEqual({ expanded: true });
  expect(view.getByTestId(`fold-finished-goals-${SEED}`).props.accessibilityState).toEqual({ expanded: false });
  expect(view.queryByTestId(`fold-finished-goals-${SEED}-rows`)).toBeNull();
  press(view, `fold-parked-goals-${WATER}`);
  press(view, `slice-head-${WATER}`);
  press(view, `slice-head-${WATER}`);
  expect(view.getByTestId(`fold-finished-goals-${WATER}`).props.accessibilityState).toEqual({ expanded: false });
  expect(view.getByTestId(`fold-parked-goals-${WATER}`).props.accessibilityState).toEqual({ expanded: false });
  expect(view.queryByTestId(`fold-finished-goals-${WATER}-rows`)).toBeNull();
});

test('every goal is drawn exactly once; a link to a slice the reply does not have leaves its goal in no slice', async () => {
  const view = setup('slices');
  await openSliced(view);
  expect(testIds(view.getByTestId('lane-group-moving'), /^goal-head-/)).toEqual([`goal-head-${g(16)}`]);
  for (const id of [WATER, SEED, SHED]) press(view, `slice-head-${id}`);
  for (const fold of view.queryAllByTestId(/^fold-(parked|finished)-goals(-sl-[a-z-]+)?$/)) fireEvent.press(fold);
  const drawn = drawnGoals(view);
  expect([...drawn].sort()).toEqual(Array.from({ length: 18 }, (_, i) => g(i + 1)));
});

test('rows inside a slice open the goal page, and back finds the slice still open; leaving the lane forgets it', async () => {
  const view = setup('slices');
  await openSliced(view);
  press(view, `slice-head-${WATER}`);
  press(view, `goal-head-${g(3)}`);
  await act(async () => {});
  expect(view.getByTestId('readable-goal')).toBeTruthy();
  fireEvent.press(view.getAllByLabelText('Back').at(-1)!);
  await act(async () => {});
  expect(view.getByTestId(`slice-head-${WATER}`).props.accessibilityState).toEqual({ expanded: true });
  press(view, `fold-finished-goals-${WATER}`);
  press(view, `fold-finished-goals-${WATER}-row-${g(8)}`);
  await act(async () => {});
  expect(view.getByTestId('readable-goal')).toBeTruthy();
  fireEvent.press(view.getAllByLabelText('Back').at(-1)!);
  await act(async () => {});
  fireEvent.press(view.getAllByLabelText('Back').at(-1)!);
  await act(async () => {});
  await openSliced(view);
  for (const id of [WATER, SEED, SHED]) expect(view.getByTestId(`slice-head-${id}`).props.accessibilityState).toEqual({ expanded: false });
});

test('open slices stay open over a refresh of the lane\'s data, which replaces the slices', async () => {
  const fixture = readableLanesFixture('slices');
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  seedScreenshotWorkLaneShows(fixture.shows);
  const readShow = jest.fn(async (id: string, options?: import('pentacle-chat-core').WorkLaneShowOptions) => readScreenshotWorkLaneShow(id, options));
  const props = { inventory: state.workLanes, assistantName: 'Assistant', connected: true, updates: [], top: 0, bottom: 0, onChat: jest.fn(), onClose: jest.fn(), readShow };
  const view = render(<LanesOverlay {...props} lanes={selectLaneCardViewModels(state)} />);
  await openSliced(view);
  // The first slice is opened; after the order is reversed it is last and still open, and the new first is closed.
  press(view, `slice-head-${WATER}`);
  const lane = fixture.inventory.lanes.find(l => l.lane_id === SLICED_LANE_ID)!;
  const show = fixture.shows[SLICED_LANE_ID];
  seedScreenshotWorkLaneShows({ ...fixture.shows, [SLICED_LANE_ID]: { ...show, slices: { slices: [...show.slices!.slices].reverse(), links: show.slices!.links } } });
  const refreshed = applyWorkLanesInventory(initialPentacleStreamState, { ...fixture.inventory, lanes: fixture.inventory.lanes.map(l => l === lane ? { ...l, detail_revision: 'd'.repeat(64) } : l) });
  view.rerender(<LanesOverlay {...props} lanes={selectLaneCardViewModels(refreshed)} inventory={refreshed.workLanes} />);
  await act(async () => {});
  expect(readShow.mock.calls.filter(c => c[0] === SLICED_LANE_ID && c[1]?.with_slices)).toHaveLength(2);
  expect(view.queryAllByTestId(/^slice-head-/).map(n => n.props.testID)).toEqual([`slice-head-${SHED}`, `slice-head-${SEED}`, `slice-head-${WATER}`]);
  expect(view.getByTestId(`slice-head-${WATER}`).props.accessibilityState).toEqual({ expanded: true });
  expect(view.getByTestId(`slice-rows-${WATER}`)).toBeTruthy();
  expect(view.getByTestId(`slice-head-${SHED}`).props.accessibilityState).toEqual({ expanded: false });
  expect(view.getByTestId(`slice-head-${SEED}`).props.accessibilityState).toEqual({ expanded: false });
});

test('"Finished earlier" stays at lane level, last, with Show more and its items opening, beside a sliced finished goal', async () => {
  const view = setup('slices');
  await openSliced(view);
  const lane = view.getByTestId('readable-lane');
  expect(testIds(lane, /^(slice-head-|fold-finished-goals$|finished-earlier-open$)/)).toEqual([`slice-head-${WATER}`, `slice-head-${SEED}`, `slice-head-${SHED}`, 'fold-finished-goals', 'finished-earlier-open']);
  expect(view.getByTestId('finished-earlier-open')).toHaveTextContent('Finished earlier7');
  press(view, `slice-head-${WATER}`);
  press(view, `fold-finished-goals-${WATER}`);
  expect(view.getByTestId(`fold-finished-goals-${WATER}-row-${g(8)}`)).toBeTruthy();
  expect(testIds(lane, /^(fold-finished-goals-sl-sample-water-row-|finished-earlier-open$)/).at(-1)).toBe('finished-earlier-open');
  press(view, 'finished-earlier-open');
  expect(view.queryAllByTestId(/^spec-row-spec_slice_loose_/)).toHaveLength(6);
  press(view, 'finished-earlier-more');
  expect(view.queryAllByTestId(/^spec-row-spec_slice_loose_/)).toHaveLength(7);
  press(view, 'spec-row-spec_slice_loose_7');
  await act(async () => {});
  expect(view.getByTestId('readable-spec')).toBeTruthy();
  expect(view.getByText('Earlier chore 7')).toBeTruthy();
});

/** A drawn tree as text, without the per-mount ids of the hatch patterns. */
const sameDraw = (node: unknown) => JSON.stringify(node).replace(/hatch[:a-z0-9]+/g, 'hatch');
test('a lane without slices, a reply without slices and a refused slices read look exactly as today', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-10T12:00:00Z'));
  const laneJson = async (variant: 'full' | 'slices', laneId: string, edit?: (fixture: ReturnType<typeof readableLanesFixture>) => void) => {
    const fixture = readableLanesFixture(variant);
    edit?.(fixture);
    const view = setup(variant, fixture, true);
    openLaneRow(view, laneId);
    await act(async () => {});
    const json = sameDraw(snapshotPart(view, 'readable-lane'));
    view.unmount();
    return json;
  };
  expect(await laneJson('slices', 'sample-lane-4')).toBe(await laneJson('full', 'sample-lane-4'));
  // The sliced lane drawn from a reply without the fields is today's screen: state sections, no heading.
  const plain = await laneJson('slices', SLICED_LANE_ID, f => { delete f.shows[SLICED_LANE_ID].slices; });
  expect(plain).not.toContain('slice-head-');
  expect(plain).toContain('lane-group-working');
  const fixture = readableLanesFixture('slices');
  seedScreenshotWorkLaneShows(fixture.shows);
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const readShow = jest.fn(async (id: string, options?: import('pentacle-chat-core').WorkLaneShowOptions) => {
    if (id === SLICED_LANE_ID && options?.with_slices) throw Object.assign(new Error('slices require a full lane detail read'), { errorCode: 'work_lane_slice_read_invalid' });
    return readScreenshotWorkLaneShow(id, options);
  });
  const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={readShow} />);
  await openSliced(view);
  expect(readShow.mock.calls.filter(c => c[0] === SLICED_LANE_ID).map(c => c[1])).toEqual([{ members_limit: 32, with_slices: true }, { members_limit: 32 }]);
  expect(view.queryByTestId('lanes-detail-retry')).toBeNull();
  expect(sameDraw(snapshotPart(view, 'readable-lane'))).toBe(plain);
});

test('an opened slice with Finished expanded keeps its look', async () => {
  // Noon on the phone's own calendar, so the finished rows' days hold in any zone.
  jest.spyOn(Date, 'now').mockReturnValue(new Date(2026, 10, 10, 12).getTime());
  const view = setup('slices');
  await openSliced(view);
  press(view, `slice-head-${WATER}`);
  press(view, `fold-finished-goals-${WATER}`);
  // The hatch patterns' ids come from useId and follow the run's order: the snapshot holds them without it.
  expect(JSON.parse(sameDraw(snapshotPart(view, `slice-${WATER}`)))).toMatchSnapshot('opened slice with Finished expanded');
});

test('an opened slice without parked or finished goals ends with its last row', async () => {
  const view = setup('slices');
  await openSliced(view);
  press(view, `slice-head-${SHED}`);
  const rows = snapshotPart(view, `slice-rows-${SHED}`) as ReactTestRendererJSON;
  // Strict: an empty trailing wrapper (no test id) must not pass as a missing item.
  expect((rows.children as ReactTestRendererJSON[]).map(child => child.props.testID ?? null)).toStrictEqual([`goal-head-${g(13)}`, `goal-head-${g(14)}`]);
  press(view, `slice-head-${WATER}`);
  const water = snapshotPart(view, `slice-rows-${WATER}`) as ReactTestRendererJSON;
  expect(within(view.getByTestId(`slice-rows-${WATER}`)).getByTestId(`fold-finished-goals-${WATER}`)).toBeTruthy();
  expect((water.children as ReactTestRendererJSON[]).at(-1)!.props.testID).toBeUndefined();
});

test('the large lane: 13, 22 and 59 goals in three slices and one in none over 27 pages keep their counts through every page and a restart', async () => {
  const fixture = readableLanesFixture('slices_large');
  // As the service sends it: the inventory previews eight goals, the detail carries all 95, with totals that match its items.
  const listed = fixture.inventory.lanes.find(l => l.lane_id === SLICED_LANE_ID)!, detail = fixture.shows[SLICED_LANE_ID];
  expect(listed.goals).toHaveLength(8);
  expect(listed.goals_total).toBe(95);
  expect(detail.projection!.goals).toHaveLength(95);
  expect(detail.members).toHaveLength(840);
  for (const goal of detail.projection!.goals!) {
    const items = detail.members.filter(m => m.goal_id === goal.goal_id);
    expect([goal.done, goal.total]).toEqual([items.filter(m => m.status === 'completed').length, items.length]);
  }
  seedScreenshotWorkLaneShows(fixture.shows);
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const gates: Array<() => void> = [];
  const readShow = jest.fn((id: string, options?: import('pentacle-chat-core').WorkLaneShowOptions) => new Promise<import('pentacle-chat-core').WorkLaneShow>((resolve, reject) => {
    gates.push(() => readScreenshotWorkLaneShow(id, options).then(resolve, reject));
  }));
  const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={readShow} />);
  openLaneRow(view, SLICED_LANE_ID);
  const heads = () => view.queryAllByTestId(/^slice-count-/).map(n => [n.props.testID, String(n.props.children)]);
  const expected = [['slice-count-sl-sample-north', '13 goals'], ['slice-count-sl-sample-barn', '22 goals'], ['slice-count-sl-sample-orchard', '59 goals']];
  const step = async () => { await act(async () => { gates.shift()!(); }); await act(async () => {}); };
  const pages = async (count: number) => { for (let i = 0; i < count; i += 1) { await step(); expect(heads()).toEqual(expected); } };
  await pages(9);
  // The lane's detail changes under the read: the hook restarts once from a first page, which asks for the slices again.
  const show = fixture.shows[SLICED_LANE_ID], changed = 'e'.repeat(64);
  seedScreenshotWorkLaneShows({ ...fixture.shows, [SLICED_LANE_ID]: { ...show, detail_revision: changed, projection: { ...show.projection!, detail_revision: changed } } });
  await step();
  await pages(27);
  expect(gates).toHaveLength(0);
  expect(view.queryByTestId('lanes-members-paging')).toBeNull();
  const firstPages = readShow.mock.calls.filter(c => c[1]?.with_slices);
  expect(firstPages.map(c => c[1])).toEqual([{ members_limit: 32, with_slices: true }, { members_limit: 32, with_slices: true }]);
  expect(readShow).toHaveBeenCalledTimes(9 + 1 + 27);
  for (const id of ['sl-sample-north', 'sl-sample-barn', 'sl-sample-orchard']) press(view, `slice-head-${id}`);
  for (const fold of view.queryAllByTestId(/^fold-(parked|finished)-goals(-sl-[a-z-]+)?$/)) fireEvent.press(fold);
  const drawn = drawnGoals(view);
  expect(drawn).toHaveLength(95);
  expect(new Set(drawn).size).toBe(95);
});

test.each([
  ['idle', 'working', p.muted], ['working', 'idle', p.green], ['idle', undefined, p.muted],
  [undefined, 'idle', p.muted], [undefined, 'working', p.green], [undefined, undefined, p.green],
] as const)('lane activity on the live list (%s) takes priority over cached detail (%s)', async (activity, detail, color) => {
  const fixture = readableLanesFixture();
  const lane = fixture.inventory.lanes.find(l => l.lane_id === 'sample-lane-4')!;
  lane.activity = activity;
  fixture.shows[lane.lane_id].projection = { ...lane, activity: detail };
  const view = setup('full', fixture);
  openLaneRow(view, lane.lane_id);
  await act(async () => {});
  expect(view.getByTestId('readable-lane')).toBeTruthy();
  expect(within(view.getByTestId('readable-header-sub')).getByText(/^In progress/)).toHaveStyle({ color });
});
