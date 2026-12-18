import React from 'react';
import { Pressable, ScrollView, Text, View, type GestureResponderEvent, type NativeScrollEvent } from 'react-native';
import { readableDay, workLaneUpdateMark, type WorkLaneFeedRow } from 'pentacle-chat-core';
import { body, Icon, label, LeafLoading, mono, p } from './LaneAtoms';
import { Check, Clock, Diamond, Struck } from './RoadMarks';
import { useUpdatesVisit, type LaneFeed } from './useLaneUpdates';

/* Updates: one line per change, the same row on home, lane, goal and the lists. Questions are never updates. */

const startOfDay = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
/** The day group of an update in the phone's time zone: Today, Yesterday, then the date. */
export function updateDay(ts: string, now = Date.now()): string {
  const back = Math.round((startOfDay(new Date(now)) - startOfDay(new Date(ts))) / 86_400_000);
  return back === 0 ? 'Today' : back === 1 ? 'Yesterday' : readableDay(ts) ?? '';
}
export const updateClock = (ts: string) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** Outside a day-grouped list a line shows its time today and its day before that. */
export const updateWhen = (ts: string, now = Date.now()) => updateDay(ts, now) === 'Today' ? updateClock(ts) : updateDay(ts, now);

/** Rows newest first, grouped by day; the daemon already sends them in order. */
export function groupByDay(rows: WorkLaneFeedRow[], now = Date.now()): Array<{ day: string; rows: WorkLaneFeedRow[] }> {
  const groups: Array<{ day: string; rows: WorkLaneFeedRow[] }> = [];
  for (const row of rows) {
    const day = updateDay(row.ts, now), last = groups.at(-1);
    if (last?.day === day) last.rows.push(row); else groups.push({ day, rows: [row] });
  }
  return groups;
}

/** Marks differ by shape: finished is a check, blocked a struck ring, waiting a clock, a decision a diamond. */
export function UpdateMark({ row, fresh }: { row: WorkLaneFeedRow; fresh: boolean }) {
  const mark = workLaneUpdateMark(row.kind), testID = `update-mark-${row.update_id}-${mark}`;
  return <View testID={testID} style={{ width: 14, height: 19, alignItems: 'center', justifyContent: 'center' }}>
    {mark === 'done' ? <Check size={12} color={fresh ? p.green : p.muted} /> : mark === 'blocked' ? <Struck size={12} />
      : mark === 'waiting' ? <Clock size={12} color={fresh ? p.text : p.muted} /> : <Diamond size={12} color={fresh ? p.text : p.muted} />}
  </View>;
}

/** A new line carries a dot beside its time, so newness is never brightness alone. */
export function UpdateRow({ row, fresh, sub, when, onPress }: { row: WorkLaneFeedRow; fresh: boolean; sub?: string | null; when: string; onPress?(e: GestureResponderEvent): void }) {
  const content = <>
    <UpdateMark row={row} fresh={fresh} />
    <View style={{ flex: 1, minWidth: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <Text testID={`update-text-${row.update_id}`} style={{ ...body, flex: 1, fontSize: 15.5, lineHeight: 19, color: fresh ? p.text : p.dim }}>{row.text}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3 }}>
          {fresh ? <View testID={`update-new-${row.update_id}`} style={{ width: 6, height: 6, borderRadius: 3, marginRight: 7, backgroundColor: p.green }} /> : null}
          <Text style={{ ...mono, letterSpacing: 0.6 }}>{when}</Text>
        </View>
      </View>
      {sub ? <Text testID={`update-sub-${row.update_id}`} numberOfLines={1} style={{ ...mono, marginTop: 2, color: p.faint, letterSpacing: 0.6, textTransform: 'uppercase' }}>{sub}</Text> : null}
    </View>
  </>;
  const style = { flexDirection: 'row' as const, gap: 10, paddingVertical: 8 };
  // Screen readers hear newness too, since the dot is a shape alone.
  const a11y = [row.text, sub, when, fresh ? 'new' : null].filter(Boolean).join(', ');
  return onPress ? <Pressable testID={`update-row-${row.update_id}`} accessibilityRole="button" accessibilityLabel={a11y} onPress={onPress} style={style}>{content}</Pressable>
    : <View testID={`update-row-${row.update_id}`} accessible accessibilityLabel={a11y} style={style}>{content}</View>;
}

/** The heading over a tile, a list or a goal's lines: "Updates", with the new count when there is one. */
function UpdatesHeading({ count }: { count?: number }) {
  return <Text testID="updates-heading" style={{ ...label, color: count ? p.green : p.muted }}>Updates{count ? ` · ${count} new` : ''}</Text>;
}

/**
 * The newest update and the way into the rest: one tap target with a faint fill from the line token and the arrow centred on
 * its right edge. The line inside opens nothing of its own.
 */
export function UpdatesTile({ id, count, row, sub, onPress }: { id: string; count: number; row: WorkLaneFeedRow | null | undefined; sub?: string | null; onPress(e: GestureResponderEvent): void }) {
  return <Pressable testID={id} accessibilityRole="button" accessibilityLabel={`Updates${count ? `, ${count} new` : ''}`} onPress={onPress}
    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: -10, marginTop: 14, paddingHorizontal: 10, paddingTop: 10, paddingBottom: 8, borderRadius: 10, overflow: 'hidden' }}>
    {({ pressed }) => <>
      <View testID={`${id}-fill`} pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: p.line, opacity: pressed ? 0.7 : 0.35 }} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <UpdatesHeading count={count} />
        {row ? <View pointerEvents="none" style={{ marginTop: 2 }}><UpdateRow row={row} fresh={row.seen_mark === null} sub={sub} when={updateWhen(row.ts)} /></View>
          : <Text testID={`${id}-empty`} style={{ ...body, fontSize: 15, marginTop: 6, marginBottom: 2 }}>No updates yet.</Text>}
      </View>
      <Icon kind="chevron" size={15} color={p.dim} />
    </>}
  </Pressable>;
}

const nearEnd = ({ layoutMeasurement, contentOffset, contentSize }: NativeScrollEvent) => layoutMeasurement.height + contentOffset.y >= contentSize.height - 240;

/**
 * The updates list for all lanes (`laneId` null) or one lane. Opening it marks the scope seen through its first page; rows
 * keep their dot for the visit. A row opens its goal; in the all-lanes list a row without a live goal opens its lane, and in a
 * lane list it opens nothing. A row whose lane has left the inventory (a finished lane) opens nothing.
 */
export function UpdatesList({ feed, laneId, onGoal, onLane, header, now, laneOpen = () => true }: {
  feed: LaneFeed; laneId: string | null; onGoal(row: WorkLaneFeedRow, e: GestureResponderEvent): void; onLane(row: WorkLaneFeedRow, e: GestureResponderEvent): void;
  header(opened: number): React.ReactNode; now?: number; laneOpen?(laneId: string): boolean;
}) {
  const visit = useUpdatesVisit(feed, laneId);
  const target = (row: WorkLaneFeedRow) => !laneOpen(row.lane_id) ? undefined
    : row.goal_id && row.goal_title !== null ? (e: GestureResponderEvent) => onGoal(row, e)
    : laneId === null ? (e: GestureResponderEvent) => onLane(row, e) : undefined;
  return <>
    {header(visit.opened)}
    <ScrollView testID="updates-scroll" scrollEventThrottle={64} onScroll={e => { if (visit.hasMore && nearEnd(e.nativeEvent)) visit.more(); }}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 56 }}>
      <View testID={laneId ? `updates-list-${laneId}` : 'updates-list-all'}>
        {visit.state === 'loading' ? <LeafLoading id="updates-loading" text="Loading updates" />
          : visit.state === 'error' ? <Text testID="updates-error" style={{ ...body, marginTop: 18 }}>Updates are unavailable right now.</Text>
          : !visit.rows.length ? <Text testID="updates-empty" style={{ ...body, fontSize: 15, marginTop: 18 }}>No updates yet.</Text>
          : groupByDay(visit.rows, now).map(group => <View key={group.day} testID={`updates-day-${group.day}`}>
            <Text style={{ ...label, color: p.muted, marginTop: 24, marginBottom: 4 }}>{group.day}</Text>
            {group.rows.map(row => <UpdateRow key={row.update_id} row={row} fresh={visit.isNew(row)} when={updateClock(row.ts)}
              sub={laneId ? row.goal_title : row.lane_title} onPress={target(row)} />)}
          </View>)}
        {visit.hasMore && visit.state === 'ready' ? <View style={{ paddingVertical: 14 }}><LeafLoading id="updates-more" text="Loading earlier updates" /></View> : null}
      </View>
    </ScrollView>
  </>;
}

/** A goal's holds and decisions, newest first; they open nothing. */
export function GoalHolds({ rows }: { rows: WorkLaneFeedRow[] }) {
  if (!rows.length) return null;
  return <View testID="goal-updates" style={{ marginTop: 24 }}>
    <Text style={{ ...label, color: p.muted, marginBottom: 4 }}>Updates</Text>
    {rows.map(row => <UpdateRow key={row.update_id} row={row} fresh={row.seen_mark === null} when={updateWhen(row.ts)} />)}
  </View>;
}
