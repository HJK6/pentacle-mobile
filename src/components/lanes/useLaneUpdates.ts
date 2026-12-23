import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkLaneFeedKind, WorkLaneFeedRow, WorkLaneUpdatesReply, WorkLaneUpdatesRequest } from 'pentacle-chat-core';

export type ReadLaneUpdates = (request: Extract<WorkLaneUpdatesRequest, { type: 'work_lanes.updates' }>) => Promise<WorkLaneUpdatesReply>;
export type MarkLaneUpdates = (request: Extract<WorkLaneUpdatesRequest, { type: 'work_lanes.updates.seen' }>) => Promise<WorkLaneUpdatesReply>;
/**
 * The daemon's feed; absent until a connection advertises `work_lane_updates_v1`, and kept while it drops. `connection` is
 * the generation of the connection whose snapshot confirmed the feed, and null between a drop and the next confirmation;
 * nothing loads then. Without it (the screenshot harness) the feed counts as confirmed.
 */
export type LaneFeed = { read: ReadLaneUpdates; mark: MarkLaneUpdates; connection?: number | null };

/**
 * The feed's requests for one account. Once `current()` names another account, a request is refused before anything is
 * sent and an answer that arrives later is refused too, so a screen left over from the old account, its leave and unmount
 * marks included, can neither read nor mark under the new one.
 */
export function accountLaneFeed(account: number, current: () => number, read: ReadLaneUpdates, mark: MarkLaneUpdates): Pick<LaneFeed, 'read' | 'mark'> {
  const refused = () => new Error('Lane updates belong to another account');
  const bind = <R>(send: (request: R) => Promise<WorkLaneUpdatesReply>) => (request: R) => current() !== account
    ? Promise.reject(refused())
    : send(request).then(reply => { if (current() !== account) throw refused(); return reply; });
  return { read: bind(read), mark: bind(mark) };
}

const PAGE = 30;
/** The holds and decisions a goal screen lists. */
export const GOAL_HOLD_KINDS: WorkLaneFeedKind[] = ['item_blocked', 'item_waiting', 'lane_blocked', 'major_decision'];

/** Ids of the shown lines that are still unseen, once each, at most the daemon's 100. */
export function unseenIds(rows: ReadonlyArray<WorkLaneFeedRow | null | undefined>): string[] {
  return [...new Set(rows.flatMap(row => row && row.seen_mark === null ? [row.update_id] : []))].slice(0, 100);
}

/** Send a seen request for shown lines. A failure is not retried and changes nothing here; the next inventory corrects the screen. */
export function markShown(feed: LaneFeed | null, rows: ReadonlyArray<WorkLaneFeedRow | null | undefined>) {
  const ids = unseenIds(rows);
  if (feed && ids.length) feed.mark({ type: 'work_lanes.updates.seen', update_ids: ids }).catch(() => {});
}

/**
 * One visit to an updates list. Page one is read, then one seen request for the list's scope through that page's head; the
 * returned mark is kept for the visit, and a row is new when it is unseen or carries this visit's mark, on every page.
 * Page one is read once per visit on a confirmed connection: a list opened before the confirmation, or whose first page
 * did not arrive, loads when the feed is confirmed again. A loaded list keeps its rows and mark across a drop.
 */
export function useUpdatesVisit(feed: LaneFeed, laneId: string | null) {
  const [rows, setRows] = useState<WorkLaneFeedRow[]>([]), [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading'), [opened, setOpened] = useState(0);
  const [mark, setMark] = useState<number | null>(null);
  const alive = useRef(true), paging = useRef(false), loaded = useRef(false), scope = laneId ? { lane_id: laneId } : {};
  const { read, mark: markSeen, connection = 0 } = feed;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { loaded.current = false; }, [read, markSeen, laneId]);
  useEffect(() => {
    // Each newly confirmed connection reads a first page that is still missing, even when no render saw the gap.
    if (connection === null || loaded.current) return;
    let current = true;
    setState('loading');
    read({ type: 'work_lanes.updates', ...scope, limit: PAGE }).then(page => {
      if (!current || !alive.current) return;
      if (page.type !== 'work_lanes.updates.ok') { setState('error'); return; }
      loaded.current = true;
      setRows(page.rows); setNext(page.next); setOpened(page.new_total); setState('ready');
      return markSeen({ type: 'work_lanes.updates.seen', scope: laneId ?? 'all', through: page.head })
        .then(seen => { if (alive.current && seen.type === 'work_lanes.updates.seen.ok') setMark(seen.mark); }, () => {});
    }, () => { if (current && alive.current) setState('error'); });
    return () => { current = false; };
  }, [read, markSeen, laneId, connection]);
  const more = useCallback(() => {
    if (next === null || paging.current) return;
    paging.current = true;
    read({ type: 'work_lanes.updates', ...scope, limit: PAGE, before: next }).then(page => {
      if (!alive.current || page.type !== 'work_lanes.updates.ok') return;
      setRows(have => { const ids = new Set(have.map(row => row.update_id)); return [...have, ...page.rows.filter(row => !ids.has(row.update_id))]; });
      setNext(page.next);
    }, () => {}).finally(() => { paging.current = false; });
  }, [read, laneId, next]);
  const isNew = useCallback((row: WorkLaneFeedRow) => row.seen_mark === null || (mark !== null && row.seen_mark === mark), [mark]);
  return { rows, state, more, isNew, opened, hasMore: next !== null };
}

/** A goal's newest holds and decisions, at most five. */
export function useGoalHolds(feed: LaneFeed | null, laneId: string, goalId: string | null) {
  const [rows, setRows] = useState<WorkLaneFeedRow[]>([]);
  useEffect(() => {
    if (!feed || !goalId) { setRows([]); return; }
    let alive = true;
    feed.read({ type: 'work_lanes.updates', lane_id: laneId, goal_id: goalId, kinds: GOAL_HOLD_KINDS, limit: 5 })
      .then(page => { if (alive && page.type === 'work_lanes.updates.ok') setRows(page.rows.slice(0, 5)); }, () => {});
    return () => { alive = false; };
  }, [feed, laneId, goalId]);
  return rows;
}
