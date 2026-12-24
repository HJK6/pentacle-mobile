import { localizeUtcInText, threadMarks } from 'pentacle-chat-core';
export { threadMarks };
import { Tokens } from '../../constants/Colors';
import { orderThreadsByRecent, resolveThreadLane, type ThreadOverview } from './threadLedger';
import { blendLaneColor, laneHue, swatchHue, type LaneInventory } from './threadLaneColors';
import type { ThreadView } from '../components/threads/ThreadBrowser';

type ThreadDecoration = Pick<ThreadView, 'color' | 'lightColor'>;

/** The absent filing projection is unknown; only an explicit null means no lane. A name still being read is blank. */
export function threadLaneLabel(overview: Pick<ThreadOverview, 'filing'>, inventory: LaneInventory, current: boolean, reading = false): string | null {
  const unknown = reading ? '' : 'Lane unavailable';
  if (!overview.filing) return unknown;
  const lane = resolveThreadLane(overview.filing.home_lane, inventory, current);
  return lane.kind === 'none' ? null : lane.kind === 'resolved' ? lane.title : unknown;
}

function verifiedLaneTitle(overview: Pick<ThreadOverview, 'filing'>, inventory: LaneInventory, current: boolean) {
  const lane = overview.filing && resolveThreadLane(overview.filing.home_lane, inventory, current);
  return lane?.kind === 'resolved' ? lane.title : undefined;
}

/** Keep row backgrounds neutral. Light-theme marks need a darker fill for their white glyphs. */
export function threadLaneDecoration(filing: ThreadOverview['filing'], inventory: LaneInventory, current: boolean, neutral: string): ThreadDecoration {
  return hueDecoration(laneHue(filing, inventory, current), neutral);
}

/** A saved row keeps only the palette key, so it takes the theme's own paint each time. */
export function savedLaneDecoration(swatch: string | undefined, neutral: string): ThreadDecoration {
  return hueDecoration(swatchHue(swatch), neutral);
}

function hueDecoration(hue: string | undefined, neutral: string): ThreadDecoration {
  return { color: hue ?? neutral, lightColor: hue ? blendLaneColor(Tokens.palette.shadow, hue, 0.42) : neutral };
}

/** View decoration is supplied by the existing design; no thread or stream ID is displayed as a lane. */
export function threadOverviewViews(overviews: readonly ThreadOverview[], inventory: LaneInventory, current: boolean, decorate: (thread: ThreadOverview) => ThreadDecoration, selectableOnly = false, reading = false): ThreadView[] {
  const ordered = orderThreadsByRecent(selectableOnly ? overviews.filter(thread => thread.canonical_thread_id === thread.thread_id
    && thread.merged_into === null && thread.state !== 'unregistered') : overviews);
  const byId = threadMarks(ordered.map(thread => thread.thread_id));
  return ordered.map((thread, index) => ({
    ...decorate(thread),
    mark: byId.get(thread.thread_id)!,
    id: thread.thread_id,
    title: thread.title,
    lane: threadLaneLabel(thread, inventory, current, reading),
    laneId: thread.filing?.home_lane,
    laneTitle: verifiedLaneTitle(thread, inventory, current),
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

/** Newest or oldest first, for the threads that need the operator and for the rest. A thread without an activity time is last in both. */
export function orderThreadRows(threads: readonly ThreadView[], order: ThreadListPosition['order']): ThreadView[] {
  const direction = order === 'newest' ? 1 : -1;
  return [...threads].sort((a, b) => Number(!a.activity) - Number(!b.activity)
    || direction * (b.activityOrder - a.activityOrder) || a.id.localeCompare(b.id));
}

/** The open threads for one line: those that need the operator, then those working, then the rest, newest first. */
export function latestThreads(threads: readonly ThreadView[], overviews: readonly ThreadOverview[]): ThreadView[] {
  const open = new Set(overviews.filter(row => row.state === 'open' && row.merged_into === null
    && row.canonical_thread_id === row.thread_id).map(row => row.thread_id));
  const rank = (thread: ThreadView) => thread.waiting === true ? 0 : thread.working ? 1 : 2;
  return orderThreadRows(threads.filter(thread => open.has(thread.id)), 'newest').sort((a, b) => rank(a) - rank(b));
}

/** The lanes to choose from. Lane identity is independent of title, and a thread whose lane is unknown is in none of them. */
export function threadLaneChoices(threads: readonly ThreadView[], chosen: ThreadLaneChoice | null) {
  const lanes = new Map<string, { id: string; title: string; rows: ThreadView[] }>();
  // The chosen lane stays in the menu when its last thread leaves or its title is being read again.
  if (chosen?.id) lanes.set(chosen.id, { id: chosen.id, title: chosen.title, rows: [] });
  for (const thread of threads) {
    if (!thread.laneId) continue;
    const lane = lanes.get(thread.laneId);
    if (lane) { lane.rows.push(thread); lane.title = thread.laneTitle ?? lane.title; }
    else if (thread.laneTitle) lanes.set(thread.laneId, { id: thread.laneId, title: thread.laneTitle, rows: [thread] });
  }
  return [...lanes.values()].sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

/** A chosen lane; a null ID is the threads filed in no lane. */
export type ThreadLaneChoice = { id: string | null; title: string };

/** Navigation state belongs to the authorized account, independent of a socket replacement. */
export type ThreadListPosition = {
  order: 'newest' | 'oldest';
  lane: ThreadLaneChoice | null;
  offset: number;
};
export function createThreadListPosition(): ThreadListPosition {
  return { order: 'newest', lane: null, offset: 0 };
}
