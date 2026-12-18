import {
  readableDay, readableDeprecated, readableHours, readableItemKind, readableRoad, readableWaiting,
  type RoadStop, type WorkLane, type WorkLaneDefaultGoal, type WorkLaneMember,
} from 'pentacle-chat-core';

/* The values the lanes screens show, one rule each (spec "Where each value comes from"). Pure, so each rule is tested alone. */

/** A road goal with the fields the app model carries beyond the shared road type. */
export type FullGoal = RoadStop['goal'] & Pick<WorkLaneDefaultGoal, 'eta_at' | 'latest_update' | 'done_when' | 'summary_line' | 'progress_at'>;
export const fullGoal = (stop: Pick<RoadStop, 'goal'>) => stop.goal as FullGoal;

/** One bar: finished, being worked on, blocked (never waiting), each over the same total. */
export type Segments = { done: number; moving: number; blocked: number; total: number };

/** Goal bar. Waiting items are not hatched, so they leave the blocked stretch. */
export function goalSegments(goal: Pick<WorkLaneDefaultGoal, 'done' | 'total' | 'moving' | 'blocked' | 'waiting'>): Segments {
  return { done: goal.done, moving: goal.moving ?? 0, blocked: Math.max(0, (goal.blocked ?? 0) - (goal.waiting ?? 0)), total: goal.total };
}

/** Lane bar over the lane's named goals by class; the unplaced default goal is left out. Null when the frame has neither shape. */
export function laneSegments(lane: WorkLane): Segments | null {
  const road = lane.goal_road;
  if (road !== undefined && road.length === lane.goals_total) {
    const n = (letters: string) => [...road].filter(l => letters.includes(l)).length;
    return { done: n('d'), moving: n('wm'), blocked: n('b'), total: road.length };
  }
  if (!lane.goal_counts) return null;
  const [moving, blocked, queued, done] = lane.goal_counts, unplaced = lane.goal_classes?.slice(-1);
  const less = (letters: string) => unplaced && unplaced !== '-' && letters.includes(unplaced) ? 1 : 0;
  const n = (count: number) => Math.max(0, count), counts = { done: n(done - less('d')), moving: n(moving - less('wm')), blocked: n(blocked - less('b')) };
  return { ...counts, total: counts.done + counts.moving + counts.blocked + n(queued - less('q')) + n((lane.goal_waiting ?? 0) - less('x')) };
}

const left = (hours: number, plus: boolean) => `${hours < 1 ? '<1' : `~${Math.round(hours)}`}h${plus ? '+' : ''} left`;
/** Lane hours: the open median, "+" while some open work has no estimate. */
export function laneHours(lane: WorkLane): string {
  const median = lane.open_estimate_h?.median;
  return median == null || !Number.isFinite(median) ? 'no estimate' : left(median, lane.estimate_complete === false);
}
/** Goal hours: `left_h`; a goal with open items and no figure says so; a finished or empty goal shows nothing. */
export function goalHours(goal: Pick<WorkLaneDefaultGoal, 'done' | 'total' | 'left_h'>): string | null {
  return readableHours(goal.left_h) ?? (goal.total > goal.done ? 'no estimate' : null);
}

const startOfDay = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** A day in the phone's time zone: Today, a weekday within the coming week, otherwise the date. */
export function dayWord(at: string | null | undefined, now = Date.now()): string | null {
  if (!at || !Number.isFinite(Date.parse(at))) return null;
  const day = new Date(at), ahead = Math.round((startOfDay(day) - startOfDay(new Date(now))) / 86_400_000);
  return ahead === 0 ? 'Today' : ahead > 0 && ahead < 7 ? WEEKDAYS[day.getDay()] : readableDay(at);
}
/** Goal day: a waiting goal shows when its wait ends, any other goal its ETA. */
export function goalDay(stop: Pick<RoadStop, 'goal' | 'goalClass'>, now = Date.now()): string | null {
  return dayWord(stop.goalClass === 'waiting' ? stop.goal.wait?.next_check : fullGoal(stop).eta_at, now);
}

/** Home card lead goals: the first two previews, in preview order, neither finished nor parked. */
export function cardLeadGoals(lane: WorkLane): RoadStop[] {
  return readableRoad(lane).filter(stop => !stop.isDefault && stop.goalClass !== 'done' && !stop.goal.parked_at).slice(0, 2);
}

/** Lane counts line from the lane's full goal list. */
export function laneCounts(road: RoadStop[]): string {
  const open = road.filter(stop => stop.goalClass !== 'done' && !stop.goal.parked_at);
  const n = (cls: RoadStop['goalClass']) => open.filter(stop => stop.goalClass === cls).length;
  return ([[n('working'), 'working'], [n('blocked'), 'blocked'], [n('waiting'), 'waiting'], [open.filter(stop => stop.goal.left_h == null).length, 'not estimated']] as const)
    .filter(([count]) => count > 0).map(([count, word]) => `${count} ${word}`).join(' · ');
}

/** A transition's day. The daemon sends calendar dates ("2026-12-17"), which are read as written, never shifted by zone. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function calendarDay(at: string | null | undefined): string | null {
  const date = at?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return date ? `${MONTHS[Number(date[2]) - 1]} ${Number(date[3])}` : readableDay(at);
}

const live = (members: WorkLaneMember[]) => members.filter(m => !readableDeprecated(m));
const open = (m: WorkLaneMember) => m.status !== 'completed' && m.terminal !== 'completed';
const known = (m: WorkLaneMember) => m.worked && !m.worked.censored && m.worked.active_h != null ? m.worked.active_h : null;
const hours = (h: number) => `${h.toFixed(1)}h`;

/** The goal's meta line: start date, hours worked and the range left, each hidden when it has no value. */
export function goalMeta(members: WorkLaneMember[], leftH: number | null | undefined): string {
  const all = live(members);
  const starts = all.flatMap(m => (m.transitions ?? []).filter(t => t.status === 'in_progress').map(t => t.at)).filter(at => Number.isFinite(Date.parse(at)));
  const start = starts.length ? starts.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b)) : null;
  const values = all.map(known), worked = values.filter((h): h is number => h != null);
  const workedText = worked.length ? `${hours(worked.reduce((a, b) => a + b, 0))}${values.length > worked.length ? '+' : ''} worked` : null;
  const estimated = all.filter(m => open(m) && m.estimate);
  const range = leftH != null && estimated.length
    ? `left ${Math.round(estimated.reduce((a, m) => a + m.estimate!.p25, 0))}–${Math.round(estimated.reduce((a, m) => a + m.estimate!.p75, 0))}h` : null;
  return [start ? `Started ${calendarDay(start)}` : null, workedText, range].filter(Boolean).join(' · ');
}

/** The goal's facts, in the originals' order; a fact with no value is left out. */
export function goalFacts(members: WorkLaneMember[], doneWhen: string | null | undefined): Array<{ key: 'blocked' | 'waiting' | 'when' | 'next'; name: string; text: string }> {
  const all = live(members).filter(open), kind = (m: WorkLaneMember) => readableItemKind(m);
  const blocked = all.find(m => kind(m) === 'blocked' && m.blocked_line)?.blocked_line;
  const waiting = all.find(m => readableWaiting(m) && m.expected_wait);
  // The working member's line, else the first in progress, else the first open member that has one (report 3640b315).
  const next = all.find(m => m.seats?.some(s => s.activity === 'working'))?.next_line
    ?? all.find(m => kind(m) === 'in_progress' || m.status === 'in_progress')?.next_line ?? all.find(m => m.next_line)?.next_line;
  return ([
    ['blocked', 'Blocked on', blocked],
    ['waiting', 'Waiting', waiting ? `Until ${readableDay(waiting.expected_wait!.until)}. ${waiting.expected_wait!.reason}` : null],
    ['when', 'Done when', doneWhen],
    ['next', 'Next', next],
  ] as const).flatMap(([key, name, text]) => text ? [{ key, name, text }] : []);
}

/** A finished item's date and hours taken: its completion transition and its known worked hours. */
export function finishedFacts(member: WorkLaneMember): string | null {
  const done = (member.transitions ?? []).filter(t => t.status === 'completed').at(-1)?.at;
  return [calendarDay(done), known(member) != null ? hours(known(member)!) : null].filter(Boolean).join(' · ') || null;
}
