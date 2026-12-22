jest.mock('../../../src/services/pentacleStream', () => ({ requestWorkLaneShow: jest.fn() }));
import { act, renderHook } from '@testing-library/react-native';
import { readableRoad, type WorkLane, type WorkLaneShow } from 'pentacle-chat-core';
import { lanesRoadmapFixture } from '../../../src/harness/lanesRoadmapFixture';
import { useLiveGoalRoad } from '../../../src/components/lanes/useLiveGoalRoad';

// Synthetic Jest hook journeys; controlled replies exercise activity identity and freshness without a live transport.
const settle = () => act(async () => {});
const revision = 'a'.repeat(64);
function fixture() {
  const f = lanesRoadmapFixture('views', Date.parse('2026-11-14T18:00:00Z'));
  const listed = structuredClone(f.inventory.lanes[0]);
  const show = structuredClone(f.shows[listed.lane_id]);
  listed.detail_revision = revision;
  show.detail_revision = revision;
  show.projection!.detail_revision = revision;
  return { listed, show, detail: show.projection! };
}
const working = (road: ReturnType<typeof readableRoad>) => road.filter(s => s.goalClass === 'working').map(s => s.goal.goal_id);

test('matches activity to goal identity, including an aligned goal outside the preview', async () => {
  const { listed, show, detail } = fixture();
  const goals = detail.goals!;
  const target = goals[8];
  const next = structuredClone(listed);
  next.goal_road = 'q'.repeat(8) + 'w' + 'q'.repeat(goals.length - 9);
  next.goal_classes = 'q'.repeat(next.goals!.length) + '-';
  const read = jest.fn(async () => show);
  const { result } = renderHook(() => useLiveGoalRoad(next, detail, true, read));
  await settle();
  expect(working(result.current(readableRoad(detail)))).toEqual([target.goal_id]);
});

test('ignores a late detail reply after a newer inventory and suspends during reconnect', async () => {
  const { listed, show, detail } = fixture();
  let resolveOld!: (value: WorkLaneShow) => void;
  let resolveReconnect!: (value: WorkLaneShow) => void;
  const read = jest.fn().mockImplementationOnce(() => new Promise<WorkLaneShow>(r => { resolveOld = r; }))
    .mockImplementationOnce(() => new Promise<WorkLaneShow>(r => { resolveReconnect = r; }));
  const idle = structuredClone(listed);
  idle.goal_classes = idle.goal_classes!.replace('w', 'm');
  idle.goal_road = idle.goal_road!.replace('w', 'm');
  const { result, rerender } = renderHook(({ lane, connected }: { lane: WorkLane; connected: boolean }) => useLiveGoalRoad(lane, detail, connected, read),
    { initialProps: { lane: listed, connected: true } });
  const unknown = structuredClone(listed);
  delete unknown.goal_classes;
  delete unknown.goal_road;
  rerender({ lane: unknown, connected: true });
  rerender({ lane: idle, connected: true });
  await settle();
  await act(async () => { resolveOld(show); });
  expect(working(result.current(readableRoad(detail)))).toEqual([]);
  rerender({ lane: idle, connected: false });
  expect(working(result.current(readableRoad(detail)))).toEqual([]);
  rerender({ lane: idle, connected: true });
  expect(working(result.current(readableRoad(detail)))).toEqual([]);
  await act(async () => { resolveReconnect(show); });
  expect(working(result.current(readableRoad(detail)))).toEqual(working(readableRoad(detail)));
  expect(working(result.current(readableRoad(detail))).length).toBeGreaterThan(0);
});


test('work moves between two goals without changing road order or counts', async () => {
  const { listed, detail, show } = fixture();
  const first = detail.goals![2], second = detail.goals![3];
  const initial = structuredClone(listed);
  initial.goal_classes = initial.goal_classes!.replace('w', 'm');
  const letters = [...initial.goal_classes!];
  letters[2] = 'w'; letters[3] = 'm';
  initial.goal_classes = letters.join('');
  const read = jest.fn(async () => show);
  const { result, rerender } = renderHook(({ lane }: { lane: WorkLane }) => useLiveGoalRoad(lane, detail, true, read), { initialProps: { lane: initial } });
  const before = result.current(readableRoad(detail));
  expect(working(before)).toEqual([first.goal_id]);
  const next = structuredClone(initial);
  const changed = [...next.goal_classes!]; changed[2] = 'm'; changed[3] = 'w'; next.goal_classes = changed.join('');
  rerender({ lane: next });
  await settle();
  const after = result.current(readableRoad(detail));
  expect(working(after)).toEqual([second.goal_id]);
  expect(after.map(s => [s.goal.goal_id, s.goal.done, s.goal.total])).toEqual(before.map(s => [s.goal.goal_id, s.goal.done, s.goal.total]));
});

test('legacy lifecycle state alone is not evidence that a goal is idle', () => {
  const { listed, detail, show } = fixture();
  delete listed.goal_classes;
  delete listed.goal_road;
  delete detail.goal_classes;
  delete detail.goal_road;
  for (const goal of detail.goals ?? []) {
    delete goal.working; delete goal.moving; delete goal.blocked;
  }
  const { result } = renderHook(() => useLiveGoalRoad(listed, detail, true, async () => show));
  const goal = result.current(readableRoad(detail)).find(s => s.goal.goal_id === detail.goals![2].goal_id);
  expect(goal?.activityVerified).toBe(false);
});

test('a goal becoming queued regains its correct next position', () => {
  const { listed, detail, show } = fixture();
  const next = structuredClone(listed);
  next.goal_classes = next.goal_classes!.replace('w', 'q');
  next.goal_road = next.goal_road!.replace('w', 'q');
  const { result } = renderHook(() => useLiveGoalRoad(next, detail, true, async () => show));
  const goal = result.current(readableRoad(detail)).find(s => s.goal.goal_id === detail.goals![2].goal_id);
  expect(goal?.goalClass).toBe('queued');
  expect(goal?.position).toBe('next');
});

test('a late old reply cannot revive an omitted goal after a newer idle reply', async () => {
  const { listed, show, detail } = fixture();
  const goalId = detail.goals![8].goal_id;
  const unknown = structuredClone(listed);
  delete unknown.goal_road;
  const older = structuredClone(unknown), newer = structuredClone(unknown);
  const oldWorking = structuredClone(show), newIdle = structuredClone(show);
  const letters = [...oldWorking.projection!.goal_classes!];
  letters[8] = 'w'; oldWorking.projection!.goal_classes = letters.join('');
  letters[8] = 'm'; newIdle.projection!.goal_classes = letters.join('');
  let releaseOld!: (value: WorkLaneShow) => void, releaseNew!: (value: WorkLaneShow) => void;
  const read = jest.fn().mockImplementationOnce(() => new Promise<WorkLaneShow>(r => { releaseOld = r; }))
    .mockImplementationOnce(() => new Promise<WorkLaneShow>(r => { releaseNew = r; }));
  const { result, rerender } = renderHook(({ lane }: { lane: WorkLane }) => useLiveGoalRoad(lane, detail, true, read), { initialProps: { lane: listed } });
  rerender({ lane: older });
  rerender({ lane: newer });
  await act(async () => { releaseNew(newIdle); });
  expect(result.current(readableRoad(detail)).find(s => s.goal.goal_id === goalId)?.goalClass).toBe('moving');
  await act(async () => { releaseOld(oldWorking); });
  expect(result.current(readableRoad(detail)).find(s => s.goal.goal_id === goalId)?.goalClass).toBe('moving');
});

test('a fresh waiting goal replaces stale activity in the preview and beyond it', async () => {
  const { listed, show, detail } = fixture();
  // One previously working preview goal and one queued goal outside the preview.
  listed.goal_road = 'ddxmbqqqxq';
  listed.goal_classes = 'ddxmbqqqd';
  const { result } = renderHook(() => useLiveGoalRoad(listed, detail, true, async () => show));
  await settle();
  const road = result.current(readableRoad(detail));
  for (const index of [2, 8]) {
    expect(road.find(stop => stop.goal.goal_id === detail.goals![index].goal_id))
      .toMatchObject({ goalClass: 'waiting', position: null, activityVerified: true });
  }
});
