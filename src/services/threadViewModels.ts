import { localizeUtcInText, threadMarks } from 'pentacle-chat-core';
export { threadMarks };
import { Tokens } from '../../constants/Colors';
import { orderThreadsByRecent, resolveThreadLane, type ThreadOverview } from './threadLedger';
import { blendLaneColor, laneHue, type LaneInventory } from './threadLaneColors';
import type { ThreadView } from '../components/threads/ThreadBrowser';

type ThreadDecoration = Pick<ThreadView, 'color' | 'lightColor'>;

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
  const activity = typeof thread.last_visible_at === 'string' && Number.isFinite(Date.parse(thread.last_visible_at)) ? thread.last_visible_at : '';
  return {
    waiting: typeof thread.waiting === 'boolean' ? thread.waiting : null,
    // The row's time is not the preview's own, so only a full UTC date and time shows in the device zone.
    preview: typeof thread.status_preview === 'string'
      ? localizeUtcInText(thread.status_preview, activity, undefined, undefined, { datedOnly: true }) : '',
    activity,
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
