import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { orderThreadRows, threadLaneChoices, type ThreadLaneChoice, type ThreadListPosition } from '../../services/threadViewModels';
import { formatRelativeTime } from '../../utils/formatRelativeTime';
import Starfield from '../Starfield';
import StatusTag from '../StatusTag';
import { useTabInsets } from '../TabScreen';
import type { ThreadView } from './ThreadBrowser';
import { NewThreadButton, type NewThreadAction } from './ThreadChat';

/** The list never holds conversation rows; ThreadBrowser hands those to Chat. */
export function ThreadList({ threads, state, position, back, newThread, onSelect, color, mark }: {
  threads: readonly ThreadView[]; state?: 'loading' | 'failed'; position: ThreadListPosition; back?: React.ReactNode; newThread?: NewThreadAction;
  onSelect: (id: string) => void; color: (thread: ThreadView) => string; mark: (thread: ThreadView, size?: 'row') => React.ReactNode;
}) {
  const { palette: p } = useActiveTheme();
  const { headerTop } = useTabInsets();
  const [{ order, lane }, setView] = useState({ order: position.order, lane: position.lane });
  const [choosing, setChoosing] = useState(false);
  const show = (next: Partial<Pick<ThreadListPosition, 'order' | 'lane'>>) => {
    Object.assign(position, next, { offset: 0 });
    setView({ order: position.order, lane: position.lane });
    setChoosing(false);
  };
  const lanes = useMemo(() => threadLaneChoices(threads, lane), [threads, lane]);
  const rows = useMemo(() => orderThreadRows(lane ? threads.filter(thread => thread.laneId === lane.id) : threads, order), [threads, lane, order]);
  const laneTitle = lane ? lanes.find(item => item.id === lane.id)?.title ?? lane.title : 'All lanes';
  useEffect(() => {
    // A lane renamed while chosen keeps its new name when the names are read again.
    if (!lane?.id || lane.title === laneTitle) return;
    position.lane = { id: lane.id, title: laneTitle };
    setView({ order: position.order, lane: position.lane });
  }, [lane, laneTitle, position]);
  const needsYou = rows.filter(thread => thread.waiting === true);
  const rest = rows.filter(thread => thread.waiting !== true);
  const laneDot = (id: string | null) => {
    const row = id && lanes.find(item => item.id === id)?.rows[0];
    return <View style={[styles.dot, id ? { backgroundColor: row ? color(row) : p.muted } : { borderWidth: 1, borderColor: p.muted }]} />;
  };
  const renderRow = (thread: ThreadView) => <Pressable key={thread.id} testID={`thread-list-row-${thread.id}`} accessibilityRole="button" accessibilityLabel={`Open ${thread.title}`} onPress={() => onSelect(thread.id)} style={[styles.row, { borderBottomColor: p.rowLine }]}>
    {mark(thread, 'row')}
    <View style={styles.rowText}>
      <Text numberOfLines={1} style={[styles.title, { color: p.text }]}>{thread.title}</Text>
      {(!!thread.preview || !lane) && <Text numberOfLines={1} style={[styles.preview, { color: p.dim }]}>{thread.preview}</Text>}
    </View>
    <View style={styles.rowEnd}>
      <View style={styles.rowTime}>
        {thread.working ? <StatusTag status="working" /> : thread.unread ? <View accessibilityLabel="Unread" style={[styles.dot, { backgroundColor: color(thread) }]} /> : null}
        <Text style={[styles.time, { color: p.muted }]}>{formatRelativeTime(thread.activity)}</Text>
      </View>
      {!lane && <Text numberOfLines={1} style={[styles.rowLane, { color: p.muted }]}>{thread.lane ?? 'No lane'}</Text>}
    </View>
  </Pressable>;
  const choice = (value: ThreadLaneChoice | null, count: number) => {
    const selected = lane === value || !!lane && !!value && lane.id === value.id;
    const title = value ? value.title : 'All lanes';
    return <Pressable key={value ? value.id ?? 'none' : 'all'} testID={`thread-lane-choice-${value ? value.id ?? 'none' : 'all'}`} accessibilityRole="menuitem"
      accessibilityLabel={`${title}, ${count} ${count === 1 ? 'thread' : 'threads'}`} accessibilityState={{ selected }} onPress={() => show({ lane: value })} style={styles.choice}>
      {value && laneDot(value.id)}
      <Text numberOfLines={1} style={[styles.choiceText, { color: selected ? p.green : p.text }]}>{title}</Text>
      <Text style={[styles.count, { color: p.muted }]}>{count}</Text>
    </Pressable>;
  };
  return <View style={[styles.screen, { backgroundColor: p.ink }]}>
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { top: -headerTop }]}><Starfield /></View>
    <View style={styles.listHeading}>{back}<Text accessibilityRole="header" style={[styles.heading, { color: p.text }]}>Threads</Text>{newThread ? <NewThreadButton {...newThread} /> : null}</View>
    <View pointerEvents="box-none" style={styles.controls}>
      <Pressable testID="thread-list-lane" accessibilityRole="button" accessibilityLabel={`Lane: ${laneTitle}`} accessibilityState={{ expanded: choosing }}
        hitSlop={CONTROL_SLOP} onPress={() => setChoosing(value => !value)} style={[styles.control, styles.laneControl]}>
        {lane?.id ? laneDot(lane.id) : null}
        <Text numberOfLines={1} style={[styles.controlText, { color: lane ? p.text : p.dim }]}>{laneTitle}</Text>
        <Icon d="M6 9l6 6 6-6" size={12} color={p.muted} />
      </Pressable>
      <Pressable testID="thread-list-order" accessibilityRole="button" accessibilityLabel={`Order: ${order === 'newest' ? 'Newest' : 'Oldest'} first`}
        hitSlop={CONTROL_SLOP} onPress={() => show({ order: order === 'newest' ? 'oldest' : 'newest' })} style={styles.control}>
        <Text style={[styles.controlText, { color: p.dim }]}>{order === 'newest' ? 'Newest' : 'Oldest'}</Text>
        <Icon d={order === 'newest' ? 'M12 5v14M6 13l6 6 6-6' : 'M12 19V5M6 11l6-6 6 6'} size={13} color={p.muted} />
      </Pressable>
    </View>
    <View style={styles.screen}>
      <ThreadRows key={`${order}:${lane ? lane.id : 'all'}`} position={position}>
        {needsYou.length > 0 && <>
          <Text accessibilityRole="header" style={[styles.group, { color: p.amber }]}>Needs you · {needsYou.length}</Text>
          {needsYou.map(renderRow)}
          <View style={styles.groupGap} />
        </>}
        {rest.map(renderRow)}
        {!rows.length && (state === 'loading' ? <ActivityIndicator accessibilityLabel="Loading threads" style={styles.empty} />
          : state !== 'failed' && <Text style={[styles.preview, styles.empty, { color: p.muted }]}>{lane ? 'No threads here' : 'No threads yet'}</Text>)}
      </ThreadRows>
      {choosing && <View style={StyleSheet.absoluteFill} accessibilityViewIsModal onAccessibilityEscape={() => setChoosing(false)}>
        <Pressable testID="thread-lane-menu-dismiss" accessibilityRole="button" accessibilityLabel="Close lanes" onPress={() => setChoosing(false)} style={StyleSheet.absoluteFill} />
        <ScrollView testID="thread-lane-menu" accessibilityRole="menu" style={[styles.menu, { backgroundColor: p.panel, borderColor: p.lineStrong }]} contentContainerStyle={styles.menuContent}>
          {choice(null, threads.length)}
          {lanes.map(item => choice({ id: item.id, title: item.title }, item.rows.length))}
          {choice({ id: null, title: 'No lane' }, threads.filter(thread => thread.laneId === null).length)}
        </ScrollView>
      </View>}
    </View>
  </View>;
}

function ThreadRows({ position, children }: { position: ThreadListPosition; children: React.ReactNode }) {
  // A refresh during a pull must not write the live offset back into the native view.
  const [initial] = useState(() => ({ x: 0, y: Math.max(0, position.offset) }));
  const list = useRef<ScrollView>(null);
  const size = useRef({ content: Infinity, viewport: 0 });
  const bounded = (y: number) => Math.max(0, Math.min(y, size.current.content - size.current.viewport));
  const measure = (part: 'content' | 'viewport', height: number) => {
    size.current[part] = height;
    if (!size.current.viewport) return;
    // Threads may have left this lane while the conversation was open.
    const y = bounded(position.offset);
    if (y !== position.offset) {
      position.offset = y;
      list.current?.scrollTo({ y, animated: false });
    }
  };
  return <ScrollView ref={list} testID="thread-list-scroll" contentOffset={initial}
    onLayout={event => measure('viewport', event.nativeEvent.layout.height)}
    onContentSizeChange={(_, height) => measure('content', height)}
    onScroll={event => { position.offset = bounded(event.nativeEvent.contentOffset.y); }}
    scrollEventThrottle={16} contentContainerStyle={styles.list}>
    {children}
  </ScrollView>;
}

export function Icon({ d, size, color, width = 2 }: { d: string; size: number; color: string; width?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessible={false}>
    <Path d={d} stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>;
}

// The filter line takes 30 points of the screen. A touch ends at the parent's edge, so the line itself is 44
// high, over 7 points of the heading and 7 of the list, and its two buttons fill that height.
const CONTROL_ROOM = 7;
const CONTROL_SLOP = { top: CONTROL_ROOM, bottom: CONTROL_ROOM, left: 8, right: 8 };

const styles = StyleSheet.create({
  screen: { flex: 1 }, title: { fontFamily: Fonts.rajdhani.bold, fontSize: 17, lineHeight: 20 },
  listHeading: { minHeight: 44, paddingLeft: 14, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 10 }, heading: { flex: 1, fontFamily: Fonts.rajdhani.bold, fontSize: 21 },
  controls: { minHeight: 30 + 2 * CONTROL_ROOM, marginVertical: -CONTROL_ROOM, paddingVertical: CONTROL_ROOM, zIndex: 1, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14 },
  control: { minHeight: 30, flexDirection: 'row', alignItems: 'center', gap: 6 }, laneControl: { flexShrink: 1 },
  controlText: { flexShrink: 1, fontFamily: Fonts.rajdhani.semiBold, fontSize: 14 },
  menu: { position: 'absolute', top: 0, left: 10, width: 214, maxHeight: '90%', flexGrow: 0, borderWidth: 1, borderRadius: 4 }, menuContent: { paddingVertical: 4 },
  choice: { minHeight: 36, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 9 }, choiceText: { flex: 1, fontFamily: Fonts.rajdhani.semiBold, fontSize: 15 },
  count: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 10 },
  list: { paddingHorizontal: 14, paddingBottom: 16 }, group: { marginTop: 8, fontFamily: Fonts.rajdhani.bold, fontSize: 13, lineHeight: 18 }, groupGap: { height: 10 }, empty: { marginTop: 14 },
  row: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 11, borderBottomWidth: 1 },
  rowText: { flex: 1, minWidth: 0 }, preview: { minHeight: 17, fontFamily: Fonts.rajdhani.medium, fontSize: 14, lineHeight: 17 },
  rowEnd: { maxWidth: 76, alignItems: 'flex-end', gap: 3 }, rowTime: { minHeight: 17, flexDirection: 'row', alignItems: 'center', gap: 6 },
  time: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 9.5, letterSpacing: 0.3 }, rowLane: { minHeight: 17, fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 17 },
  dot: { width: 7, height: 7, borderRadius: 4 },
});
