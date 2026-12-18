import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkLaneFeedKind, WorkLaneFeedRow, WorkLaneUpdatesReply, WorkLaneUpdatesRequest } from 'pentacle-chat-core';

export type ReadLaneUpdates = (request: Extract<WorkLaneUpdatesRequest, { type: 'work_lanes.updates' }>) => Promise<WorkLaneUpdatesReply>;
export type MarkLaneUpdates = (request: Extract<WorkLaneUpdatesRequest, { type: 'work_lanes.updates.seen' }>) => Promise<WorkLaneUpdatesReply>;
/** The daemon's feed; absent until the connection advertises `work_lane_updates_v1`. */
export type LaneFeed = { read: ReadLaneUpdates; mark: MarkLaneUpdates };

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
 */
export function useUpdatesVisit(feed: LaneFeed, laneId: string | null) {
  const [rows, setRows] = useState<WorkLaneFeedRow[]>([]), [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading'), [opened, setOpened] = useState(0);
  const [mark, setMark] = useState<number | null>(null);
  const alive = useRef(true), paging = useRef(false), scope = laneId ? { lane_id: laneId } : {};
  useEffect(() => {
    alive.current = true;
    feed.read({ type: 'work_lanes.updates', ...scope, limit: PAGE }).then(page => {
      if (!alive.current) return;
      if (page.type !== 'work_lanes.updates.ok') { setState('error'); return; }
      setRows(page.rows); setNext(page.next); setOpened(page.new_total); setState('ready');
      return feed.mark({ type: 'work_lanes.updates.seen', scope: laneId ?? 'all', through: page.head })
        .then(seen => { if (alive.current && seen.type === 'work_lanes.updates.seen.ok') setMark(seen.mark); }, () => {});
    }, () => { if (alive.current) setState('error'); });
    return () => { alive.current = false; };
  }, [feed, laneId]);
  const more = useCallback(() => {
    if (next === null || paging.current) return;
    paging.current = true;
    feed.read({ type: 'work_lanes.updates', ...scope, limit: PAGE, before: next }).then(page => {
      if (!alive.current || page.type !== 'work_lanes.updates.ok') return;
      setRows(have => { const ids = new Set(have.map(row => row.update_id)); return [...have, ...page.rows.filter(row => !ids.has(row.update_id))]; });
      setNext(page.next);
    }, () => {}).finally(() => { paging.current = false; });
  }, [feed, laneId, next]);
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
