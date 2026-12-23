import type { Delivery } from '../chat/Delivery';
import type { DashboardLink, ThreadMedia } from 'pentacle-chat-core';
import type { RecordSend, ThreadMediaDraft } from '../../services/threadSendProtocol';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { createThreadListPosition, groupThreadsByLane, type ThreadListPosition } from '../../services/threadViewModels';
import { formatRelativeTime } from '../NotificationCard';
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
  loading?: boolean;
  unavailable?: boolean;
  hideContent?: boolean;
  messages: readonly ThreadMessageView[];
  pages?: readonly ThreadTimeline[];
  coveredConfirmed?: ReadonlySet<string>;
};

type Props = { listPosition?: ThreadListPosition; status?: ThreadStatusController; statusContext?: ThreadStatusContext; milestones?: ThreadMilestones; readSource?: (key: ThreadTimelineKey) => Promise<ThreadTimelineEntry | null>; waiting?: boolean; newThread?: NewThreadAction; threads: readonly ThreadView[]; selectedThreadId?: string | null; onSelectThread?: (threadId: string | null) => void; loadingEarlier?: boolean; onLoadEarlier?: (threadId: string, cursor: unknown) => void; drafts?: Readonly<Record<string, string>>; onDraftChange?: (threadId: string, text: string) => void; onSend?: (id: string, ...args: Parameters<RecordSend>) => ReturnType<RecordSend>; mediaDraft?: ThreadMediaDraft; sendEnabled?: boolean; sendPending?: boolean; intents?: readonly ThreadTurn[]; remote?: readonly ThreadTurn[]; delivery?: Delivery };

function ThreadMark({ path, color }: { path: string; color: string }) {
  return <Svg width={20} height={20} viewBox="0 0 16 16" accessible={false}>
    <Path testID="thread-mark-path" d={path} stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </Svg>;
}

/** The base view deliberately performs no network requests or sends. */
export function ThreadBrowser({ newThread, threads, listPosition, selectedThreadId, onSelectThread, onLoadEarlier, loadingEarlier, drafts, onDraftChange, onSend, mediaDraft, sendEnabled = false, sendPending = false, intents, remote, delivery, status, waiting, milestones, readSource, statusContext }: Props) {
  const { palette: p, scheme } = useActiveTheme();
  const localPosition = useMemo(createThreadListPosition, []);
  const position = listPosition ?? localPosition;
  const [order, setOrder] = useState(position.order);
  const chooseOrder = (value: ThreadListPosition['order']) => { position.order = value; setOrder(value); };
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const selectedId = selectedThreadId === undefined ? localSelectedId : selectedThreadId;
  const select = (id: string | null) => { if (selectedThreadId === undefined) setLocalSelectedId(id); onSelectThread?.(id); };
  const selected = threads.find((thread) => thread.id === selectedId);
  const { headerTop } = useTabInsets();
  const target = selected?.accentTarget;
  const session = usePentacleStreamSelectorWhen(!!target, state => target && state.sessions.find(
    item => item.stream_id === target.stream_id && item.session_generation === target.generation,
  ), (left, right) => left?.host === right?.host && left?.session_kind === right?.session_kind);
  const sorted = useMemo(() => [...threads].sort((a, b) => b.activityOrder - a.activityOrder || a.id.localeCompare(b.id)), [threads]);
  const needsYou = sorted.filter(thread => thread.waiting === true);
  const latest = sorted.filter(thread => thread.waiting !== true);
  const attentionUnknown = sorted.some(thread => thread.waiting == null);
  const groups = useMemo(() => groupThreadsByLane(sorted), [sorted]);
  const [expanded, setExpanded] = useState(position.expanded);
  const toggleGroup = (key: string) => {
    const next = new Set(position.expanded);
    if (next.has(key)) next.delete(key); else next.add(key);
    position.expanded = next;
    setExpanded(next);
  };
  const color = (thread: ThreadView) => scheme === 'light' ? thread.lightColor : thread.color;
  const mark = (thread: ThreadView) => <View testID="thread-mark" style={[styles.mark, { backgroundColor: color(thread) }]}><ThreadMark path={thread.mark} color={p.onAccent} /></View>;

  const [statusScope, setStatusScope] = useState<object | null>(null);
  const open = !!status && statusScope === status.scope;
  const { questions, threadDeck } = useChatQuestions(statusContext?.chatQuestions);
  const header = (chip: boolean) => selected && <View style={[styles.header, { borderBottomColor: p.line }]}>
      <Pressable testID="thread-detail-back" accessibilityRole="button" accessibilityLabel={open ? 'Back to conversation' : 'Back to threads'} onPress={() => open ? setStatusScope(null) : select(null)} style={[styles.back, { borderColor: p.lineStrong }]}><Text style={[styles.backText, { color: p.dim }]}>‹</Text></Pressable>
      {mark(selected)}
      <View style={styles.headerTitle}><Text numberOfLines={1} style={[styles.title, { color: p.text }]}>{selected.title}</Text><Text style={[styles.meta, { color: p.muted }]}>{(selected.lane || 'No lane').toUpperCase()}</Text>{selected.lifecycle && <Text style={[styles.meta, { color: p.muted }]}>{selected.lifecycle.toUpperCase()}</Text>}</View>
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
      sourceHeader={header(false)} mark={<ThreadMark path={selected.mark} color={color(selected)} />} laneColor={color(selected)}
      statusVisible={open} onStatusVisibleChange={shown => setStatusScope(shown ? status.scope : null)}
      conversation={conversation} />
    </ThreadQuestions.Provider> : conversation(titleHeader);
  }

  const renderRow = (thread: ThreadView, recent: boolean) => <Pressable key={thread.id} testID={`thread-list-row-${thread.id}`} accessibilityRole="button" accessibilityLabel={`Open ${thread.title}`} onPress={() => select(thread.id)} style={[styles.row, { borderBottomColor: p.rowLine }]}>
    {mark(thread)}
    <View style={styles.rowText}>
      <Text numberOfLines={1} style={[styles.title, { color: p.text }]}>{thread.title}</Text>
      {!!thread.preview && <Text numberOfLines={1} style={[styles.preview, { color: p.dim }]}>{thread.preview}</Text>}
      {recent && <Text numberOfLines={1} style={[styles.preview, { color: p.muted }]}>{thread.lane ?? 'No lane'}</Text>}
      {!recent && thread.waiting === true && <Text style={[styles.preview, { color: p.amber }]}>Needs you</Text>}
    </View>
    <View style={styles.rowEnd}><Text style={[styles.meta, { color: p.muted }]}>{formatRelativeTime(thread.activity)}</Text>{thread.unread ? <View accessibilityLabel="Unread" style={[styles.dot, { backgroundColor: color(thread) }]} /> : null}</View>
  </Pressable>;
  return <View style={[styles.screen, { backgroundColor: p.ink }]}>
    <View style={styles.listHeader}>
      <View style={styles.listHeading}><Text accessibilityRole="header" style={[styles.heading, { color: p.text }]}>Threads</Text>{newThread ? <NewThreadButton {...newThread} /> : null}</View>
      <View style={[styles.toggle, { borderColor: p.lineStrong }]}>
        {(['recent', 'lane'] as const).map(value => <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: order === value }} onPress={() => chooseOrder(value)} style={[styles.toggleButton, order === value && { backgroundColor: p.greenWash }]}><Text style={[styles.toggleText, { color: order === value ? p.green : p.muted }]}>{value === 'lane' ? 'Lanes' : 'Recent'}</Text></Pressable>)}
      </View>
    </View>
    <ScrollView key={order} testID="thread-list-scroll" contentOffset={{ x: 0, y: position.offsets[order] }} onScroll={event => { position.offsets[order] = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={16} contentContainerStyle={styles.list}>
      {order === 'recent' ? <>
        {needsYou.length > 0 && <><Text accessibilityRole="header" style={[styles.group, { color: p.amber }]}>Needs you · {needsYou.length}</Text>{needsYou.map(thread => renderRow(thread, true))}</>}
        {attentionUnknown && <Text style={[styles.preview, { color: p.muted }]}>Attention unavailable</Text>}
        {latest.length > 0 && <><Text accessibilityRole="header" style={[styles.group, { color: p.muted }]}>Latest activity</Text>{latest.map(thread => renderRow(thread, true))}</>}
      </> : groups.map(group => {
        const open = expanded.has(group.key);
        const { waitingCount, unknownAttention } = group;
        return <View key={group.key}>
          <Pressable testID={`thread-lane-group-${group.key}`} accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => toggleGroup(group.key)} style={[styles.laneHeader, { borderBottomColor: p.rowLine }]}>
            <View style={[styles.dot, { backgroundColor: group.key.startsWith('lane:') ? color(group.rows[0]) : p.muted }]} />
            <View style={styles.rowText}><Text numberOfLines={1} style={[styles.title, { color: p.text }]}>{group.title}</Text><Text style={[styles.preview, { color: p.muted }]}>{group.rows.length} {group.rows.length === 1 ? 'thread' : 'threads'}{unknownAttention ? ' · Attention unavailable' : ''}</Text></View>
            {waitingCount > 0 && <Text style={[styles.preview, { color: p.amber }]}>Needs you · {waitingCount}</Text>}
            <Text style={[styles.title, { color: p.muted }]}>{open ? '⌄' : '›'}</Text>
          </Pressable>
          {open && group.rows.map(thread => renderRow(thread, false))}
        </View>;
      })}
    </ScrollView>
  </View>;
}

function StatusChip({ status, attention, open, toggle }: {
  status: ThreadStatusController; attention: boolean; open: boolean; toggle: () => void;
}) {
  const { palette: p, name } = useActiveTheme();
  const checks = status.current?.current.checks ?? [];
  const met = checks.filter(item => item.state === 'met').length;
  const progress = checks.length ? met / checks.length : 0;
  const value = checks.length ? met + ' of ' + checks.length + ' criteria met' : 'Progress unknown';
  const accent = open ? p.green : p.dim;
  return <Pressable accessibilityRole="button" accessibilityLabel="Status" testID="thread-status-chip"
    accessibilityState={{ expanded: open }} accessibilityValue={{ text: value + (attention ? ', needs you' : '') }}
    onPress={toggle} style={styles.chipTarget}>
    {({ pressed }) => <View style={[styles.chip, name === 'cosmic' ? styles.cut : styles.round,
      { backgroundColor: p.greenWash, borderColor: open || pressed ? p.green : 'transparent' }]}>
      <View>
        <Svg width={20} height={20} viewBox="0 0 20 20" fill="none">
          <Circle cx={10} cy={10} r={7} stroke={p.lineStrong} strokeWidth={2} />
          {!!progress && <Circle cx={10} cy={10} r={7} stroke={p.green} strokeWidth={2}
            strokeDasharray={[44 * progress, 44]} transform="rotate(-90 10 10)" />}
        </Svg>
        {attention && <View testID="thread-status-attention" style={[styles.attention, { backgroundColor: p.amber, borderColor: p.ink }]} />}
      </View>
      <Text style={[styles.chipText, { color: accent }]}>Status</Text>
      {open && <Svg width={12} height={12} viewBox="0 0 12 12"><Path d="M2 2L10 10M2 10L10 2" stroke={accent} strokeWidth={1.6} strokeLinecap="round" /></Svg>}
    </View>}
  </Pressable>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 }, header: { minHeight: 64, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: StyleSheet.hairlineWidth }, heading: { fontFamily: Fonts.rajdhani.bold, fontSize: 21, flex: 1 }, headerTitle: { flex: 1 }, title: { fontFamily: Fonts.rajdhani.bold, fontSize: 17 }, meta: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 9, letterSpacing: 0.3 }, toggle: { flexDirection: 'row', borderWidth: 1, borderRadius: 3 }, toggleButton: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 10 }, toggleText: { fontFamily: Fonts.rajdhani.bold, fontSize: 17 }, list: { paddingHorizontal: 14, paddingBottom: 24 }, group: { fontFamily: Fonts.rajdhani.bold, fontSize: 17, marginTop: 18, marginBottom: 4 }, row: { flexDirection: 'row', alignItems: 'center', minHeight: 68, gap: 11, borderBottomWidth: StyleSheet.hairlineWidth }, mark: { width: 36, height: 36, justifyContent: 'center', alignItems: 'center', borderTopLeftRadius: 6, borderBottomRightRadius: 6 }, rowText: { flex: 1, minWidth: 0, gap: 2 }, listHeader: { paddingHorizontal: 14, gap: 12, paddingBottom: 8 }, listHeading: { minHeight: 48, flexDirection: 'row', alignItems: 'center' }, laneHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, borderBottomWidth: StyleSheet.hairlineWidth }, preview: { fontFamily: Fonts.rajdhani.medium, fontSize: 14, lineHeight: 17 }, rowEnd: { alignSelf: 'stretch', alignItems: 'flex-end', justifyContent: 'center', gap: 9 }, dot: { width: 7, height: 7, borderRadius: 4 }, back: { width: 40, height: 40, borderWidth: 1, borderRadius: 4, alignItems: 'center', justifyContent: 'center' }, backText: { fontSize: 28, lineHeight: 30 },
  chipTarget: { minHeight: 44, justifyContent: 'center' },
  chip: { minHeight: 36, borderWidth: 1, flexDirection: 'row', gap: 7, paddingHorizontal: 10, alignItems: 'center' },
  chipText: { fontFamily: Fonts.rajdhani.bold, fontSize: 15 },
  cut: { borderTopLeftRadius: 6, borderBottomRightRadius: 6 }, round: { borderRadius: 12 },
  attention: { position: 'absolute', top: -2, right: -2, width: 10, height: 10, borderRadius: 5, borderWidth: 1.5 },
});
