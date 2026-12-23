import { Tokens } from '../../constants/Colors';
import { orderThreadsByRecent, resolveThreadLane, type ThreadOverview } from './threadLedger';
import { blendLaneColor, laneHue, type LaneInventory } from './threadLaneColors';
import type { ThreadView } from '../components/threads/ThreadBrowser';

type ThreadDecoration = Pick<ThreadView, 'color' | 'lightColor'>;

// Paths from the approved Threads phone list, on its 16-unit grid.
const marks = [
  'M2 10c2.5-6 4.5-6 6 0s3.5 6 6 0',
  'M2 11l3.5-6 3 5 3-5 2.5 4',
  'M3 8a2.5 2.5 0 1 1 5 0a2.5 2.5 0 1 0 5 0',
  'M8 2v4M8 10v4M2 8h4M10 8h4',
  'M2 12c2-8 10-8 12 0',
  'M3 4h6.5a2.2 2.2 0 0 1 0 4.4h-3a2.2 2.2 0 0 0 0 4.4H13',
  'M2 12h3.5V8.5H9V5h5',
];

/** Resolve collisions within the current thread set. Names, lanes and activity order
 * never affect the result. Membership changes may reassign a colliding shape. */
export function threadMarks(ids: readonly string[]) {
  const result = new Map<string, string>();
  const used = new Set<string>();
  for (const id of [...new Set(ids)].sort()) {
    let seed = 0;
    for (const char of id) seed = (Math.imul(seed, 31) + char.charCodeAt(0)) >>> 0;
    let path = marks[seed % marks.length];
    for (let step = 1; used.has(path) && step < marks.length; step++) {
      path = marks[(seed + step) % marks.length];
    }
    // Vary the wave's start, bend and end for lists longer than the original set.
    for (let offset = 0; used.has(path); offset++) {
      const bend = seed + offset;
      const left = 4 + bend % 9;
      const right = 4 + Math.floor(bend / 9) % 9;
      const high = Math.floor(bend / 81) % 2 === 0;
      const mid = 6 + Math.floor(bend / 162) % 5;
      const x = 8 + offset / (offset + 1);
      path = `M2 ${left}Q5 ${high ? 0 : 16} ${x} ${mid}T14 ${right}`;
    }
    used.add(path);
    result.set(id, path);
  }
  return result;
}

/** The absent filing projection is unknown; only an explicit null means no lane. */
export function threadLaneLabel(overview: Pick<ThreadOverview, 'filing'>, inventory: LaneInventory, current: boolean): string | null {
  if (!overview.filing) return 'Lane unavailable';
  const lane = resolveThreadLane(overview.filing.home_lane, inventory, current);
  return lane.kind === 'none' ? null : lane.kind === 'resolved' ? lane.title : 'Lane unavailable';
}

/** Keep row backgrounds neutral. Light-theme marks need a darker fill for their white glyphs. */
export function threadLaneDecoration(filing: ThreadOverview['filing'], inventory: LaneInventory, current: boolean, neutral: string): ThreadDecoration {
  const hue = laneHue(filing, inventory, current);
  return { color: hue ?? neutral, lightColor: hue ? blendLaneColor(Tokens.palette.shadow, hue, 0.42) : neutral };
}

/** View decoration is supplied by the existing design; no thread or stream ID is displayed as a lane. */
export function threadOverviewViews(overviews: readonly ThreadOverview[], inventory: LaneInventory, current: boolean, decorate: (thread: ThreadOverview) => ThreadDecoration, selectableOnly = false): ThreadView[] {
  const ordered = orderThreadsByRecent(selectableOnly ? overviews.filter(thread => thread.canonical_thread_id === thread.thread_id
    && thread.merged_into === null && thread.state !== 'unregistered') : overviews);
  const byId = threadMarks(ordered.map(thread => thread.thread_id));
  return ordered.map((thread, index) => ({
    ...decorate(thread),
    mark: byId.get(thread.thread_id)!,
    id: thread.thread_id,
    title: thread.title,
    lane: threadLaneLabel(thread, inventory, current),
    laneId: thread.filing?.home_lane,
    ...threadListStatusFacts(thread),
    activityOrder: ordered.length - index,
    messages: [],
  }));
}

/** Phone projection of the shared threadListStatusFacts, retaining unknown attention. */
export function threadListStatusFacts(thread: ThreadOverview) {
  return {
    waiting: typeof thread.waiting === 'boolean' ? thread.waiting : null,
    preview: typeof thread.status_preview === 'string' ? thread.status_preview : '',
    activity: typeof thread.last_visible_at === 'string' && Number.isFinite(Date.parse(thread.last_visible_at)) ? thread.last_visible_at : '',
  };
}

/** Port of shared groupThreadsByLane for projected phone rows. Lane identity is independent of title. */
export function groupThreadsByLane(threads: readonly ThreadView[]) {
  const groups = new Map<string, { key: string; title: string; rows: ThreadView[] }>();
  for (const thread of threads) {
    const id = thread.laneId;
    const key = id === undefined ? 'unknown' : id === null ? 'none' : `lane:${id}`;
    const group = groups.get(key);
    if (group) group.rows.push(thread);
    else groups.set(key, { key, title: thread.lane ?? 'No lane', rows: [thread] });
  }
  return [...groups.values()].map(group => ({ ...group,
    waitingCount: group.rows.filter(row => row.waiting === true).length,
    unknownAttention: group.rows.some(row => row.waiting == null),
  })).sort((a, b) => a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
}

/** Navigation state belongs to the authorized account, independent of a socket replacement. */
export type ThreadListPosition = {
  order: 'recent' | 'lane';
  expanded: ReadonlySet<string>;
  offsets: Record<'recent' | 'lane', number>;
};
export function createThreadListPosition(): ThreadListPosition {
  return { order: 'recent', expanded: new Set(), offsets: { recent: 0, lane: 0 } };
}
