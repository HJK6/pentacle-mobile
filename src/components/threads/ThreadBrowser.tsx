import { ThreadMark } from './ThreadMark';
import type { Delivery } from '../chat/Delivery';
import type { DashboardLink, ThreadMedia } from 'pentacle-chat-core';
import type { RecordSend, ThreadMediaDraft } from '../../services/threadSendProtocol';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { createThreadListPosition, orderThreadRows, threadLaneChoices, type ThreadLaneChoice, type ThreadListPosition } from '../../services/threadViewModels';
import { formatRelativeTime } from '../NotificationCard';
import { modelDisplayName } from '../../services/modelDisplay';
import { ConnectedChat, NewThreadButton, type NewThreadAction } from './ThreadChat';
import { hostChrome } from '../../../app/pentacle/session/[streamId]';
import { usePentacleStreamSelectorWhen } from '../../services/pentacleStream';
import Starfield from '../Starfield';
import { useTabInsets } from '../TabScreen';
import { Chat, ThreadQuestions, useChatQuestions } from '../chat/Chat';
import type { ThreadTimeline, ThreadLead, ThreadTimelineKey, ThreadTimelineEntry } from '../../services/threadLedger';
import { ThreadStatusDetail } from './ThreadStatusDetail';
import type { ThreadStatusContext } from './useThreadStatusContext';
import type { ThreadMilestones } from './useThreadMilestones';
import type { ThreadSourceNavigation } from './threadSourceNavigation';
import type { ThreadStatusController } from './useThreadStatus';
import type { ThreadTurn } from '../../services/threadTurnPresentation';

/** View data is supplied by the caller. It is not an authorization or wire contract. */
export type ThreadMessageView = ThreadMedia & { id: string; text: string; kind: 'input' | 'reply' | 'event'; label?: string; timestamp?: string; author?: string; source?: Readonly<Record<string, unknown>>; sourceKey?: string; ledgerKey?: ThreadTimelineKey; requestId?: string; localIntent?: boolean; dashboardLink?: DashboardLink };
export type ThreadView = {
  id: string;
  title: string;
  lifecycle?: string;
  /** Null is no lane; blank is a name still being read. */
  lane: string | null;
  laneId?: string | null;
  waiting?: boolean | null;
  mark: string;
  color: string;
  lightColor: string;
  preview: string;
  activity: string;
  activityOrder: number;
  unread?: boolean;
  chat?: ThreadLead;
  accentTarget?: ThreadLead;
  /** The detail was read again on this connection; only then may the header name the lead's model. */
  verified?: boolean;
  loading?: boolean;
  unavailable?: boolean;
  hideContent?: boolean;
  messages: readonly ThreadMessageView[];
  pages?: readonly ThreadTimeline[];
  coveredConfirmed?: ReadonlySet<string>;
};

type Props = { /** Without this the list is settled. */ listState?: 'loading' | 'failed'; onBack?: () => void; listPosition?: ThreadListPosition; status?: ThreadStatusController; statusContext?: ThreadStatusContext; milestones?: ThreadMilestones; readSource?: (key: ThreadTimelineKey) => Promise<ThreadTimelineEntry | null>; waiting?: boolean; newThread?: NewThreadAction; threads: readonly ThreadView[]; selectedThreadId?: string | null; onSelectThread?: (threadId: string | null) => void; loadingEarlier?: boolean; onLoadEarlier?: (threadId: string, cursor: unknown) => void; drafts?: Readonly<Record<string, string>>; onDraftChange?: (threadId: string, text: string) => void; onSend?: (id: string, ...args: Parameters<RecordSend>) => ReturnType<RecordSend>; mediaDraft?: ThreadMediaDraft; sendEnabled?: boolean; sendPending?: boolean; intents?: readonly ThreadTurn[]; remote?: readonly ThreadTurn[]; delivery?: Delivery };

/** The base view deliberately performs no network requests or sends. */
export function ThreadBrowser({ listState, onBack, newThread, threads, listPosition, selectedThreadId, onSelectThread, onLoadEarlier, loadingEarlier, drafts, onDraftChange, onSend, mediaDraft, sendEnabled = false, sendPending = false, intents, remote, delivery, status, waiting, milestones, readSource, statusContext }: Props) {
  const { palette: p, scheme } = useActiveTheme();
  const localPosition = useMemo(createThreadListPosition, []);
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const selectedId = selectedThreadId === undefined ? localSelectedId : selectedThreadId;
  const select = (id: string | null) => { if (selectedThreadId === undefined) setLocalSelectedId(id); onSelectThread?.(id); };
  const selected = threads.find((thread) => thread.id === selectedId);
  const { headerTop } = useTabInsets();
  const target = selected?.accentTarget;
  const session = usePentacleStreamSelectorWhen(!!target, state => target && state.sessions.find(
    item => item.stream_id === target.stream_id && item.session_generation === target.generation,
  ), (left, right) => left?.host === right?.host && left?.session_kind === right?.session_kind
    && left?.model === right?.model && left?.effort === right?.effort && left?.working === right?.working);
  const color = (thread: ThreadView) => scheme === 'light' ? thread.lightColor : thread.color;
  const mark = (thread: ThreadView, size?: 'row') => <View testID="thread-mark" style={[styles.mark, size && styles.rowMark, { backgroundColor: color(thread) }]}><ThreadMark path={thread.mark} color={p.onAccent} size={size && 17} /></View>;

  const [statusScope, setStatusScope] = useState<object | null>(null);
  const open = !!status && statusScope === status.scope;
  const { questions, threadDeck } = useChatQuestions(statusContext?.chatQuestions);
  const back = <Pressable testID="thread-detail-back" accessibilityRole="button"
    accessibilityLabel={open ? 'Back to conversation' : onBack ? 'Back' : 'Back to threads'}
    onPress={open ? () => setStatusScope(null) : onBack ?? (() => select(null))}
    style={[styles.back, { borderColor: p.lineStrong }]}><Icon d="M15 5l-7 7 7 7" size={20} color={p.dim} width={1.8} /></Pressable>;
  const state = selected?.lifecycle && selected.lifecycle !== 'open' ? selected.lifecycle : '';
  const lead = selected?.verified ? session : undefined;
  const lane = selected?.lane ?? 'No lane';
  const facts = [state && state[0].toUpperCase() + state.slice(1), lead?.model?.trim() && modelDisplayName(lead.model), lead?.effort?.trim()].filter(Boolean);
  const header = (chip: boolean) => selected && <View style={[styles.header, { borderBottomColor: p.line }]}>
      {back}
      {mark(selected)}
      <View style={styles.headerTitle}>
        <Text numberOfLines={1} style={[styles.title, { color: p.text }]}>{selected.title}</Text>
        <Text testID="thread-header-meta" numberOfLines={1} style={[styles.meta, { color: p.muted }]}><Text style={{ color: p.dim }}>{lane}</Text>{facts.map((fact, index) => `${lane || index ? ' · ' : ''}${fact}`).join('')}</Text>
      </View>
      {chip && status && <StatusChip status={status} attention={!!waiting || !!statusContext?.questions.length} open={open}
        toggle={() => setStatusScope(open ? null : status.scope)} />}
    </View>;
  const titleHeader = header(!!status && !selected?.hideContent && !selected?.loading);
  if (selected?.loading) return <View style={styles.screen}>{titleHeader}<ActivityIndicator accessibilityLabel="Opening thread" /></View>;
  if (selected) {
    const chrome = { ...hostChrome(session?.host || '', session?.session_kind), title: selected.title };
    const conversation = (header: React.ReactNode, navigation?: ThreadSourceNavigation, visible = true) => selected.chat
      ? <ConnectedChat key={selected.id} binding={{...selected.chat, threadId: selected.id}} header={header} sourceNavigation={navigation} conversationVisible={visible} />
      : <View testID="thread-transcript-shell" style={[styles.screen, { backgroundColor: p.ink }]}>
        {/* Chat paints from the screen origin. The tab has already reserved the top inset. */}
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { top: -headerTop }]}><Starfield /></View>
        {header}
        {selected.unavailable ? <Text accessibilityRole="alert" style={{ color: p.muted, padding: 14 }}>Thread unavailable</Text> : null}
        {!selected.hideContent && <Chat key={selected.id}
          source={{threadId: selected.id, conversationVisible: visible, sourceNavigation: navigation, messages: selected.messages, pages: selected.pages,
            coveredConfirmed: selected.coveredConfirmed, delivery: delivery?.source, intents, remote, loadingEarlier, mediaDraft,
            draft: drafts?.[selected.id], canSend: !!sendEnabled && !sendPending}}
          actions={{
            delivery: delivery?.actions, onSource: select,
            onLoadEarlier: onLoadEarlier ? cursor => onLoadEarlier(selected.id, cursor) : undefined,
            onDraftChange: onDraftChange ? text => onDraftChange(selected.id, text) : undefined,
            onSend: onSend ? (...args) => onSend(selected.id, ...args) : undefined,
          }} extras={{chrome}} />}
      </View>;
    return status && !selected.hideContent ? <ThreadQuestions.Provider key={selected.id} value={threadDeck}>
      <ThreadStatusDetail status={status} waiting={waiting} milestones={milestones}
      context={statusContext && { ...statusContext, questions: questions.filter(q => statusContext.questions.includes(q)) }} readSource={readSource} titleHeader={titleHeader}
      sourceHeader={header(false)} laneColor={color(selected)}
      statusVisible={open} onStatusVisibleChange={shown => setStatusScope(shown ? status.scope : null)}
      conversation={conversation} />
    </ThreadQuestions.Provider> : conversation(titleHeader);
  }

  return <ThreadList threads={threads} state={listState} position={listPosition ?? localPosition} back={onBack && back} newThread={newThread}
    onSelect={select} color={color} mark={mark} />;
}

function ThreadList({ threads, state, position, back, newThread, onSelect, color, mark }: {
  threads: readonly ThreadView[]; state: Props['listState']; position: ThreadListPosition; back?: React.ReactNode; newThread?: NewThreadAction;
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
        {thread.unread ? <View accessibilityLabel="Unread" style={[styles.dot, { backgroundColor: color(thread) }]} /> : null}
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
    <View style={styles.controls}>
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
      <ScrollView key={`${order}:${lane ? lane.id : 'all'}`} testID="thread-list-scroll" contentOffset={{ x: 0, y: position.offset }} onScroll={event => { position.offset = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={16} contentContainerStyle={styles.list}>
        {needsYou.length > 0 && <>
          <Text accessibilityRole="header" style={[styles.group, { color: p.amber }]}>Needs you · {needsYou.length}</Text>
          {needsYou.map(renderRow)}
          <View style={styles.groupGap} />
        </>}
        {rest.map(renderRow)}
        {!rows.length && (state === 'loading' ? <ActivityIndicator accessibilityLabel="Loading threads" style={styles.empty} />
          : state !== 'failed' && <Text style={[styles.preview, styles.empty, { color: p.muted }]}>{lane ? 'No threads here' : 'No threads yet'}</Text>)}
      </ScrollView>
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

function Icon({ d, size, color, width = 2 }: { d: string; size: number; color: string; width?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessible={false}>
    <Path d={d} stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>;
}

function StatusChip({ status, attention, open, toggle }: {
  status: ThreadStatusController; attention: boolean; open: boolean; toggle: () => void;
}) {
  const { palette: p, name } = useActiveTheme();
  const checks = status.current?.current.checks ?? [];
  const met = checks.filter(item => item.state === 'met').length;
  const value = checks.length ? met + ' of ' + checks.length + ' criteria met' : 'Progress unknown';
  const accent = open ? p.green : p.dim;
  return <Pressable accessibilityRole="button" accessibilityLabel="Status" testID="thread-status-chip"
    accessibilityState={{ expanded: open }} accessibilityValue={{ text: value + (attention ? ', needs you' : '') }}
    onPress={toggle} style={styles.chipTarget}>
    {({ pressed }) => <View style={[styles.chip, name === 'cosmic' ? styles.cut : styles.round,
      { backgroundColor: p.greenWash, borderColor: open || pressed ? p.green : 'transparent' }]}>
      <Text style={[styles.chipText, { color: accent }]}>Status</Text>
      {open && <Svg width={12} height={12} viewBox="0 0 12 12"><Path d="M2 2L10 10M2 10L10 2" stroke={accent} strokeWidth={1.6} strokeLinecap="round" /></Svg>}
      {attention && <View testID="thread-status-attention" style={[styles.attention, { backgroundColor: p.amber, borderColor: p.ink }]} />}
    </View>}
  </Pressable>;
}

// The filter line is 30 points high; its two buttons still take a full touch.
const CONTROL_SLOP = { top: 7, bottom: 7, left: 8, right: 8 };

const styles = StyleSheet.create({
  screen: { flex: 1 }, header: { minHeight: 56, paddingHorizontal: 14, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1 }, headerTitle: { flex: 1, minWidth: 0 }, title: { fontFamily: Fonts.rajdhani.bold, fontSize: 17, lineHeight: 20 }, meta: { minHeight: 16, fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 16 }, mark: { width: 36, height: 36, justifyContent: 'center', alignItems: 'center', borderTopLeftRadius: 6, borderBottomRightRadius: 6 }, back: { width: 40, height: 40, borderWidth: 1, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  listHeading: { minHeight: 44, paddingLeft: 14, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 10 }, heading: { flex: 1, fontFamily: Fonts.rajdhani.bold, fontSize: 21 },
  controls: { minHeight: 30, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14 },
  control: { minHeight: 30, flexDirection: 'row', alignItems: 'center', gap: 6 }, laneControl: { flexShrink: 1 },
  controlText: { flexShrink: 1, fontFamily: Fonts.rajdhani.semiBold, fontSize: 14 },
  menu: { position: 'absolute', top: 0, left: 10, width: 214, maxHeight: '90%', flexGrow: 0, borderWidth: 1, borderRadius: 4 }, menuContent: { paddingVertical: 4 },
  choice: { minHeight: 36, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 9 }, choiceText: { flex: 1, fontFamily: Fonts.rajdhani.semiBold, fontSize: 15 },
  count: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 10 },
  list: { paddingHorizontal: 14, paddingBottom: 16 }, group: { marginTop: 8, fontFamily: Fonts.rajdhani.bold, fontSize: 13, lineHeight: 18 }, groupGap: { height: 10 }, empty: { marginTop: 14 },
  row: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 11, borderBottomWidth: 1 }, rowMark: { width: 30, height: 30 },
  rowText: { flex: 1, minWidth: 0 }, preview: { minHeight: 17, fontFamily: Fonts.rajdhani.medium, fontSize: 14, lineHeight: 17 },
  rowEnd: { maxWidth: 76, alignItems: 'flex-end', gap: 3 }, rowTime: { minHeight: 17, flexDirection: 'row', alignItems: 'center', gap: 6 },
  time: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 9.5, letterSpacing: 0.3 }, rowLane: { minHeight: 17, fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 17 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  chipTarget: { minHeight: 44, justifyContent: 'center' },
  chip: { minHeight: 36, borderWidth: 1, flexDirection: 'row', gap: 7, paddingHorizontal: 11, alignItems: 'center' },
  chipText: { fontFamily: Fonts.rajdhani.bold, fontSize: 15 },
  cut: { borderTopLeftRadius: 6, borderBottomRightRadius: 6 }, round: { borderRadius: 12 },
  attention: { position: 'absolute', top: -3, right: -3, width: 10, height: 10, borderRadius: 5, borderWidth: 1.5 },
});
