import { orderThreadsByRecent, resolveThreadLane, type ThreadOverview } from './threadLedger';
import type { ThreadView } from '../components/threads/ThreadBrowser';

type LaneInventory = { lanes: readonly { lane_id: string; title: string }[] } | null;
type ThreadDecoration = Pick<ThreadView, 'mark' | 'color' | 'lightColor'>;

/** The absent filing projection is unknown; only an explicit null means no lane. */
export function threadLaneLabel(overview: Pick<ThreadOverview, 'filing'>, inventory: LaneInventory, current: boolean): string | null {
  if (!overview.filing) return 'Lane unavailable';
  const lane = resolveThreadLane(overview.filing.home_lane, inventory, current);
  return lane.kind === 'none' ? null : lane.kind === 'resolved' ? lane.title : 'Lane unavailable';
}

/** View decoration is supplied by the existing design; no thread or stream ID is displayed as a lane. */
export function threadOverviewViews(overviews: readonly ThreadOverview[], inventory: LaneInventory, current: boolean, decorate: (thread: ThreadOverview) => ThreadDecoration): ThreadView[] {
  const ordered = orderThreadsByRecent(overviews);
  return ordered.map((thread, index) => ({
    ...decorate(thread),
    id: thread.thread_id,
    title: thread.title,
    lane: threadLaneLabel(thread, inventory, current),
    preview: '',
    activity: typeof thread.last_visible_at === 'string' ? thread.last_visible_at : '',
    activityOrder: ordered.length - index,
    messages: [],
  }));
}
