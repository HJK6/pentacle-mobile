import { useEffect, useMemo, useRef, useState } from 'react';
import { readableRoad, type RoadStop, type WorkLane } from 'pentacle-chat-core';
import type { ReadWorkLaneShow } from './useWorkLaneShow';
import { requestWorkLaneShow } from '../../services/pentacleStream';

function alignedRoad(listed: WorkLane, detail: WorkLane): boolean {
  return !!listed.detail_revision && listed.detail_revision === detail.detail_revision
    && listed.goal_road !== undefined && listed.goal_road.length === listed.goals_total
    && (listed.goals ?? []).every(g => g.pos !== undefined && detail.goals?.some(d => d.goal_id === g.goal_id && d.pos === g.pos));
}

export type LiveRoadStop = RoadStop & { activityVerified?: boolean };

/** Presence changes independently of the revision that pins the paged detail. */
export function useLiveGoalRoad(listed: WorkLane | undefined, detail: WorkLane | undefined,
  connected: boolean, readShow: ReadWorkLaneShow = requestWorkLaneShow) {
  const connection = useRef({ connected, generation: 0, reconnectSource: undefined as WorkLane | undefined });
  if (connection.current.connected !== connected) {
    connection.current.connected = connected;
    connection.current.generation += 1;
    if (connected) connection.current.reconnectSource = listed;
  }
  const source = useRef({ lane: listed, generation: 0 });
  if (source.current.lane?.lane_id !== listed?.lane_id) {
    source.current = { lane: listed, generation: 0 };
  } else if (source.current.lane !== listed) {
    source.current = { lane: listed, generation: source.current.generation + 1 };
  }
  const sourceGeneration = source.current.generation;
  const generation = connection.current.generation;
  const reconnectSource = connection.current.reconnectSource;
  const aligned = !!listed && !!detail && alignedRoad(listed, detail);
  const preview = new Map((listed?.goals ?? []).map((g, i) => [g.goal_id, listed?.goal_classes?.[i]]));
  const known = !!detail && (detail.goals ?? []).every(g => {
    const letter = preview.get(g.goal_id) ?? (aligned && g.pos !== undefined ? listed?.goal_road?.[g.pos] : undefined);
    return !!letter && 'wmbqd'.includes(letter);
  }) && (!detail.default_goal || detail.default_goal.total === 0 || 'wmbqd'.includes(listed?.goal_classes?.[(listed.goals ?? []).length] ?? '-'));
  const needsRefresh = reconnectSource === listed || !known;
  const [fresh, setFresh] = useState<{ source: WorkLane; lane: WorkLane; generation: number; sourceGeneration: number } | null>(null);
  useEffect(() => {
    let current = true;
    if (listed && detail && connected && needsRefresh && (sourceGeneration > 0 || generation > 0)) {
      void readShow(listed.lane_id, { members_limit: 32 }).then(reply => {
        if (current && reply.lane_id === listed.lane_id && reply.projection
          && (!listed.detail_revision || reply.detail_revision === listed.detail_revision)) {
          setFresh({ source: listed, lane: reply.projection, generation, sourceGeneration });
        }
      }).catch(() => {});
    }
    return () => { current = false; };
  }, [listed, detail, connected, readShow, generation, sourceGeneration, needsRefresh]);
  return useMemo(() => (road: RoadStop[]): LiveRoadStop[] => {
    if (!listed || !detail) return road.map(stop => stop.goalClass === 'working' ? { ...stop, goalClass: 'moving' } : stop);
    const preview = new Map((listed.goals ?? []).map((g, i) => [g.goal_id, { goal: g, letter: listed.goal_classes?.[i] }]));
    const verified = fresh?.source === listed && fresh.generation === generation && fresh.sourceGeneration === sourceGeneration;
    const fallbackLane = verified ? fresh.lane : sourceGeneration === 0 && generation === 0 ? detail : undefined;
    const fallback = fallbackLane ? readableRoad(fallbackLane).filter(stop => {
      const index = stop.isDefault ? (fallbackLane.goals ?? []).length : (fallbackLane.goals ?? []).findIndex(g => g.goal_id === stop.goal.goal_id);
      const letter = index >= 0 ? fallbackLane.goal_classes?.[index] : undefined;
      return (!!letter && 'wmbqd'.includes(letter)) || (stop.goal.working !== undefined && stop.goal.moving !== undefined && stop.goal.blocked !== undefined);
    }) : [];
    const awaitingReconnect = reconnectSource === listed && !verified;
    const classFor = (stop: RoadStop): RoadStop['goalClass'] | undefined => {
      if (awaitingReconnect) return undefined;
      if (reconnectSource === listed) return fallback.find(s => s.goal.goal_id === stop.goal.goal_id)?.goalClass;
      const item = stop.goal.goal_id === null ? undefined : preview.get(stop.goal.goal_id);
      const letter = stop.goal.goal_id === null ? listed.goal_classes?.[(listed.goals ?? []).length]
        : item?.letter ?? (aligned && stop.goal.pos !== undefined ? listed.goal_road?.[stop.goal.pos] : undefined);
      if (letter && 'wmbqd'.includes(letter)) return ({ w: 'working', m: 'moving', b: 'blocked', q: 'queued', d: 'done' } as const)[letter as 'w' | 'm' | 'b' | 'q' | 'd'];
      return fallback.find(s => s.goal.goal_id === stop.goal.goal_id)?.goalClass;
    };
    const updated = road.map(stop => {
      const cls = connected ? classFor(stop) : undefined;
      return { ...stop, activityVerified: cls !== undefined, goalClass: cls ?? (stop.goalClass === 'working' ? 'moving' : stop.goalClass) };
    });
    let waiting = 0;
    return updated.map(stop => {
      const queued = stop.goalClass === 'queued' || stop.goalClass === 'blocked';
      if (!queued) return { ...stop, position: null };
      const at = stop.isDefault ? listed.goal_road?.length : stop.goal.pos;
      const preceding = aligned && at !== undefined
        ? [...listed.goal_road!.slice(0, at)].filter(letter => letter === 'q' || letter === 'b').length
        : waiting;
      waiting += 1;
      return { ...stop, position: preceding === 0 ? 'next' : 'later' };
    });
  }, [listed, detail, connected, fresh, generation, reconnectSource, sourceGeneration, aligned]);
}
