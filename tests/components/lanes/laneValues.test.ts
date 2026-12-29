import type { RoadStop, WorkLane, WorkLaneMember } from 'pentacle-chat-core';
import {
  cardLeadGoals, dayWord, finishedFacts, goalDay, goalFacts, goalHours, goalMeta, goalSegments, laneCounts, laneHours, laneSegments,
} from '../../../src/components/lanes/laneValues';

// Every row of the spec's value table, with its null and edge cases. Days are read in the phone's zone, so every instant is
// built from local clock values and the tests hold in any zone (process.env.TZ set inside a test file changes nothing).
const local = (month: number, day: number, hour: number, minute = 0, year = 2026) => new Date(year, month - 1, day, hour, minute).toISOString();
const NOW = Date.parse(local(12, 18, 9)); // Friday Dec 18, 9:00 on the phone

const lane = (over: Partial<WorkLane>): WorkLane => ({ lane_id: 'wl-1', title: 'Bridge', state: 'active', ...over } as WorkLane);
const stop = (goal: Partial<RoadStop['goal']> & Record<string, unknown>, goalClass: RoadStop['goalClass']): RoadStop =>
  ({ goal: { goal_id: 'g_1', title: 'Goal', rank: 1, state: 'in_progress', done: 0, total: 1, ...goal }, goalClass, isDefault: false, number: 1, position: null } as RoadStop);
const member = (over: Partial<WorkLaneMember>): WorkLaneMember => ({ spec_id: 'spec_x', status: 'in_progress', ...over });

test('goal bar: blocked leaves out waiting, never below zero; empty goals have no stretch', () => {
  for (const wait_projection_version of [2, 3]) {
    expect(goalSegments({ state: 'in_progress', done: 0, total: 2, blocked: 1, waiting: 1, wait_projection_version }).blocked).toBe(1);
  }
  expect(goalSegments({ state: 'in_progress', done: 2, total: 8, moving: 3, blocked: 2, waiting: 1 })).toEqual({ done: 2, moving: 3, blocked: 1, total: 8 });
  expect(goalSegments({ state: 'in_progress', done: 0, total: 4, moving: 0, blocked: 1, waiting: 3 })).toEqual({ done: 0, moving: 0, blocked: 0, total: 4 });
  expect(goalSegments({ state: 'in_progress', done: 0, total: 0 })).toEqual({ done: 0, moving: 0, blocked: 0, total: 0 });
});

test('lane bar counts named goals by class from the road, and leaves the unplaced goal out of the four counts', () => {
  expect(laneSegments(lane({ goal_road: 'dwmbqd', goals_total: 6 }))).toEqual({ done: 2, moving: 2, blocked: 1, total: 6 });
  // Without a road: counts are [working+moving, blocked, queued, done] including the unplaced goal, whose letter ends goal_classes.
  expect(laneSegments(lane({ goal_counts: [2, 1, 1, 3], goal_classes: 'wd-' }))).toEqual({ done: 3, moving: 2, blocked: 1, total: 7 });
  expect(laneSegments(lane({ goal_counts: [2, 1, 1, 3], goal_classes: 'wdm' }))).toEqual({ done: 3, moving: 1, blocked: 1, total: 6 });
  // With waits the view counts add waiting goals; an unplaced goal that waits leaves that count.
  expect(laneSegments(lane({ goal_counts: [0, 0, 1, 0], goal_classes: 'qx', goal_waiting: 2 }))).toEqual({ done: 0, moving: 0, blocked: 0, total: 2 });
  expect(laneSegments(lane({ goal_counts: [0, 0, 0, 0], goal_classes: 'b' }))).toEqual({ done: 0, moving: 0, blocked: 0, total: 0 });
  expect(laneSegments(lane({}))).toBeNull();
});

test('lane hours: complete, partial and missing estimates', () => {
  expect(laneHours(lane({ open_estimate_h: { p25: 50, median: 74.4, p75: 90 }, estimate_complete: true }))).toBe('~74h left');
  expect(laneHours(lane({ open_estimate_h: { p25: 20, median: 30, p75: 40 }, estimate_complete: false }))).toBe('~30h+ left');
  expect(laneHours(lane({ open_estimate_h: null }))).toBe('no estimate');
  expect(laneHours(lane({}))).toBe('no estimate');
});

test('goal hours: left_h, no estimate with open items, nothing when finished or empty', () => {
  expect(goalHours({ done: 5, total: 8, left_h: 6.2 })).toBe('~6h left');
  expect(goalHours({ done: 5, total: 8, left_h: null })).toBe('no estimate');
  expect(goalHours({ done: 8, total: 8, left_h: null })).toBeNull();
  expect(goalHours({ done: 1, total: 2, left_h: 1 })).toBe('~1h left');
  expect(goalHours({ done: 2, total: 2, left_h: 1 })).toBeNull();
  expect(goalHours({ done: 0, total: 0, left_h: null })).toBeNull();
});

test('goal day: a waiting goal shows its wait date, others their ETA, null shows nothing', () => {
  expect(goalDay(stop({ wait: { items: 1, next_check: local(1, 8, 9, 0, 2027) }, eta_at: local(12, 18, 14) }, 'waiting'), NOW)).toBe('Jan 8');
  expect(goalDay(stop({ eta_at: local(12, 18, 14) }, 'working'), NOW)).toBe('Today');
  expect(goalDay(stop({ eta_at: local(12, 22, 14) }, 'moving'), NOW)).toBe('Tue');
  expect(goalDay(stop({ eta_at: null }, 'working'), NOW)).toBeNull();
  // Midnight on the phone decides the day.
  expect(dayWord(local(12, 18, 23, 30), NOW)).toBe('Today');
  expect(dayWord(local(12, 19, 0, 30), NOW)).toBe('Sat');
});

test('lead goals on a card come from previews alone: a parked or finished goal is never one', () => {
  const goals = (parked: boolean) => [
    { goal_id: 'g_1', title: 'Shipped', rank: 1, state: 'done', done: 2, total: 2 },
    { goal_id: 'g_2', title: 'Held', rank: 2, state: 'in_progress', done: 0, total: 3, ...(parked ? { parked_at: '2026-12-01' } : {}) },
  ];
  expect(cardLeadGoals(lane({ goals: goals(true) as WorkLane['goals'], goal_classes: 'dm-' }))).toEqual([]);
  expect(cardLeadGoals(lane({ goals: goals(false) as WorkLane['goals'], goal_classes: 'dm-' })).map(s => s.goal.title)).toEqual(['Held']);
  const many = ['w', 'm', 'b'].map((_, i) => ({ goal_id: `g_${i}`, title: `G${i}`, rank: i, state: 'in_progress', done: 0, total: 1 }));
  expect(cardLeadGoals(lane({ goals: many as WorkLane['goals'], goal_classes: 'wmb-' })).map(s => s.goal.title)).toEqual(['G0', 'G1']);
});

test('lane counts line: working, blocked, waiting and goals without an estimate', () => {
  const road = [stop({ left_h: 2 }, 'working'), stop({ left_h: null }, 'working'), stop({ left_h: 3 }, 'blocked'),
    stop({ left_h: 1 }, 'waiting'), stop({ left_h: null }, 'done'), stop({ left_h: null, parked_at: '2026-12-01' }, 'queued')];
  expect(laneCounts(road)).toBe('2 working · 1 blocked · 1 waiting · 1 not estimated');
  expect(laneCounts([])).toBe('');
});

test('goal meta: earliest start, worked hours with + when any is missing or censored, and the range only with left_h', () => {
  const members = [
    member({ spec_id: 'a', transitions: [{ status: 'in_progress', at: '2026-12-14' }], worked: { elapsed_h: 9, censored: false, active_h: 4.1, seats: 1, qa_rounds: 0, as_of: '' }, estimate: { p25: 1, median: 2, p75: 4 } }),
    member({ spec_id: 'b', transitions: [{ status: 'in_progress', at: '2026-12-13' }], worked: { elapsed_h: 9, censored: false, active_h: 5.3, seats: 1, qa_rounds: 0, as_of: '' }, estimate: { p25: 3, median: 4, p75: 5 } }),
    member({ spec_id: 'c', status: 'completed', worked: { elapsed_h: 1, censored: false, active_h: 0.5, seats: 1, qa_rounds: 0, as_of: '' }, estimate: { p25: 9, median: 9, p75: 9 } }),
  ];
  expect(goalMeta(members, 6)).toBe('Started Dec 13 · 9.9h worked · left 4–9h');
  expect(goalMeta(members, null)).toBe('Started Dec 13 · 9.9h worked');
  const censored = [...members, member({ spec_id: 'd', worked: { elapsed_h: 1, censored: true, active_h: 7, seats: 1, qa_rounds: 0, as_of: '' } })];
  expect(goalMeta(censored, null)).toBe('Started Dec 13 · 9.9h+ worked');
  expect(goalMeta([member({ spec_id: 'e' })], null)).toBe('');
});

test('goal facts in the originals order, each hidden without a value', () => {
  const members = [
    member({ spec_id: 'w', status: 'blocked', expected_wait: { state: 'waiting', until: local(1, 8, 9, 0, 2027), reason: 'The comparison needs thirty days of data.', by: null, registered_at: null } }),
    member({ spec_id: 'b', status: 'blocked', blocked_line: 'The new web release.' }),
    member({ spec_id: 'p', status: 'in_progress', next_line: 'Ship the review screens.' }),
    member({ spec_id: 'k', status: 'in_progress', seats: [{ stream_id: 's', activity: 'working' } as never], next_line: 'Run the two-task test.' }),
  ];
  expect(goalFacts(members, 'You can answer on your phone.')).toEqual([
    { key: 'blocked', name: 'Blocked on', text: 'The new web release.' },
    { key: 'waiting', name: 'Waiting', text: 'Until Jan 8. The comparison needs thirty days of data.' },
    { key: 'when', name: 'Done when', text: 'You can answer on your phone.' },
    { key: 'next', name: 'Next', text: 'Run the two-task test.' },
  ]);
  expect(goalFacts([members[2]!], null)).toEqual([{ key: 'next', name: 'Next', text: 'Ship the review screens.' }]);
  // Nothing working or in progress: Next is the first open member, in member order, that has a line (report 3640b315).
  const held = [member({ spec_id: 'x', status: 'blocked', blocked_line: 'The new web release.' }), member({ spec_id: 'y', status: 'blocked', next_line: 'Ship the review screens.' }),
    member({ spec_id: 'z', status: 'ready_for_dev', next_line: 'Queued next.' }), member({ spec_id: 'c', status: 'completed', next_line: 'Already shipped.' })];
  expect(goalFacts(held, null).find(f => f.key === 'next')?.text).toBe('Ship the review screens.');
  expect(goalFacts([held[0]!, held[3]!], null).map(f => f.key)).toEqual(['blocked']);
  expect(goalFacts([], null)).toEqual([]);
});

test('calendar-date transitions keep their own day west of UTC', () => {
  expect(finishedFacts(member({ status: 'completed', transitions: [{ status: 'completed', at: '2026-12-17' }] }))).toBe('Dec 17');
  expect(goalMeta([member({ transitions: [{ status: 'in_progress', at: '2026-12-14' }] }), member({ spec_id: 'b', transitions: [{ status: 'in_progress', at: '2026-12-15' }] })], null)).toBe('Started Dec 14');
  // A full timestamp still reads in the phone's zone.
  expect(finishedFacts(member({ status: 'completed', transitions: [{ status: 'completed', at: local(12, 17, 21) }] }))).toBe('Dec 17');
});

test('finished item: completion date and hours taken, each omitted when missing or censored', () => {
  const done = (worked: WorkLaneMember['worked']) => member({ status: 'completed', transitions: [{ status: 'completed', at: '2026-12-15' }], worked });
  expect(finishedFacts(done({ elapsed_h: 3, censored: false, active_h: 2.8, seats: 1, qa_rounds: 0, as_of: '' }))).toBe('Dec 15 · 2.8h');
  expect(finishedFacts(done({ elapsed_h: 3, censored: true, active_h: 2.8, seats: 1, qa_rounds: 0, as_of: '' }))).toBe('Dec 15');
  expect(finishedFacts(member({ status: 'completed' }))).toBeNull();
});
