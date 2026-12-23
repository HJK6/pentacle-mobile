import type { DashboardLink, ThreadMedia } from 'pentacle-chat-core';
import type { ThreadMediaDraft } from '../../services/threadSendProtocol';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { ConnectedChat, NewThreadButton, type NewThreadAction } from './ThreadChat';
import { hostChrome } from '../../../app/pentacle/session/[streamId]';
import { usePentacleStreamSelectorWhen } from '../../services/pentacleStream';
import Starfield from '../Starfield';
import { useTabInsets } from '../TabScreen';
import { ThreadTranscript } from './ThreadTranscript';
import type { ThreadTimeline, ThreadLead, ThreadTimelineKey, ThreadTimelineEntry } from '../../services/threadLedger';
import { blendLaneColor } from '../../services/threadLaneColors';
import { ThreadStatusDetail } from './ThreadStatusDetail';
import type { ThreadStatusContext } from './useThreadStatusContext';
import type { ThreadMilestones } from './useThreadMilestones';
import type { ThreadSourceNavigation } from './threadSourceNavigation';
import type { ThreadStatusController } from './useThreadStatus';
import type { ThreadTurn } from '../../services/threadTurnPresentation';

/** View data is supplied by the caller. It is not an authorization or wire contract. */
export type ThreadMessageView = ThreadMedia & { id: string; text: string; kind: 'input' | 'reply' | 'event'; label?: string; timestamp?: string; author?: string; source?: Readonly<Record<string, unknown>>; sourceKey?: string; requestId?: string; localIntent?: boolean; dashboardLink?: DashboardLink };
export type ThreadView = {
  id: string;
  title: string;
  lifecycle?: string;
  lane: string | null;
  mark: string;
  color: string;
  lightColor: string;
  laneHue?: string;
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

type Props = { status?: ThreadStatusController; statusContext?: ThreadStatusContext; milestones?: ThreadMilestones; readSource?: (key: ThreadTimelineKey) => Promise<ThreadTimelineEntry | null>; waiting?: boolean; newThread?: NewThreadAction; threads: readonly ThreadView[]; selectedThreadId?: string | null; onSelectThread?: (threadId: string | null) => void; loadingEarlier?: boolean; onLoadEarlier?: (threadId: string, cursor: unknown) => void; drafts?: Readonly<Record<string, string>>; onDraftChange?: (threadId: string, text: string) => void; onSend?: (threadId: string, text: string, onConsumed?: () => void, media?: ThreadMedia) => void; mediaDraft?: ThreadMediaDraft; sendEnabled?: boolean; sendPending?: boolean; intents?: readonly ThreadTurn[]; recovery?: React.ReactNode };

function ThreadMark({ path, color }: { path: string; color: string }) {
  return <Svg width={20} height={20} viewBox="0 0 16 16" accessible={false}>
    <Path testID="thread-mark-path" d={path} stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </Svg>;
}

/** The base view deliberately performs no network requests or sends. */
export function ThreadBrowser({ newThread, threads, selectedThreadId, onSelectThread, onLoadEarlier, loadingEarlier, drafts, onDraftChange, onSend, mediaDraft, sendEnabled = false, sendPending = false, intents = [], recovery, status, waiting, milestones, readSource, statusContext }: Props) {
  const { palette: p, scheme } = useActiveTheme();
  const [order, setOrder] = useState<'lane' | 'recent'>('lane');
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const selectedId = selectedThreadId === undefined ? localSelectedId : selectedThreadId;
  const select = (id: string | null) => { if (selectedThreadId === undefined) setLocalSelectedId(id); onSelectThread?.(id); };
  const selected = threads.find((thread) => thread.id === selectedId);
  const { headerTop } = useTabInsets();
  const canvas = selected?.laneHue && blendLaneColor(p.ink, selected.laneHue);
  const target = selected?.accentTarget;
  const session = usePentacleStreamSelectorWhen(!!target, state => target && state.sessions.find(
    item => item.stream_id === target.stream_id && item.session_generation === target.generation,
  ), (left, right) => left?.host === right?.host && left?.session_kind === right?.session_kind);
  const groups = useMemo(() => {
    const sorted = [...threads].sort((a, b) => b.activityOrder - a.activityOrder || a.id.localeCompare(b.id));
    if (order === 'recent') return [{ title: 'RECENT', threads: sorted }];
    const grouped = new Map<string, ThreadView[]>();
    for (const thread of sorted) {
      const label = thread.lane || 'No lane';
      const group = grouped.get(label) || [];
      group.push(thread);
      grouped.set(label, group);
    }
    return [...grouped.entries()]
      .sort(([a], [b]) => a === 'No lane' ? -1 : b === 'No lane' ? 1 : a.localeCompare(b))
      .map(([title, rows]) => ({ title: title.toUpperCase(), threads: rows }));
  }, [threads, order]);
  const color = (thread: ThreadView) => scheme === 'light' ? thread.lightColor : thread.color;
  const mark = (thread: ThreadView) => <View style={[styles.mark, { backgroundColor: color(thread) }]}><ThreadMark path={thread.mark} color={p.onAccent} /></View>;

  const titleHeader = selected && <View style={[styles.header, { borderBottomColor: p.line }]}>
      <Pressable testID="thread-detail-back" accessibilityRole="button" accessibilityLabel="Back to threads" onPress={() => select(null)} style={[styles.back, { borderColor: p.lineStrong }]}><Text style={[styles.backText, { color: p.dim }]}>‹</Text></Pressable>
      {mark(selected)}
      <View style={styles.headerTitle}><Text style={[styles.title, { color: p.text }]}>{selected.title}</Text><Text style={[styles.meta, { color: p.muted }]}>{(selected.lane || 'No lane').toUpperCase()}</Text>{selected.lifecycle && <Text style={[styles.meta, { color: p.muted }]}>{selected.lifecycle.toUpperCase()}</Text>}</View>
    </View>;
  if (selected?.loading) return <View style={styles.screen}>{titleHeader}<ActivityIndicator accessibilityLabel="Opening thread" /></View>;
  if (selected) {
    const chrome = { ...hostChrome(session?.host || '', session?.session_kind), title: selected.title };
    const conversation = (header: React.ReactNode, navigation?: ThreadSourceNavigation, visible = true) => selected.chat
      ? <ConnectedChat key={selected.id} binding={selected.chat} header={header} threadCanvasColor={canvas} sourceNavigation={navigation} conversationVisible={visible} />
      : <View testID="thread-transcript-shell" style={[styles.screen, { backgroundColor: canvas ?? p.ink }]}>
        {/* Chat paints from the screen origin. The tab has already reserved the top inset. */}
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { top: -headerTop, backgroundColor: canvas }]}><Starfield /></View>
        {header}
        {selected.unavailable ? <Text accessibilityRole="alert" style={{ color: p.muted, padding: 14 }}>Thread unavailable</Text> : null}
        {!selected.hideContent && <ThreadTranscript
          key={selected.id}
          sourceNavigation={navigation}
          conversationVisible={visible}
          threadId={selected.id}
          messages={selected.messages}
          pages={selected.pages}
          coveredConfirmed={selected.coveredConfirmed}
          recovery={recovery}
          intents={intents}
          loadingEarlier={loadingEarlier}
          onLoadEarlier={onLoadEarlier ? (cursor) => onLoadEarlier(selected.id, cursor) : undefined}
          chrome={chrome}
          draft={drafts?.[selected.id] ?? ''}
          onDraftChange={onDraftChange ? (text) => onDraftChange(selected.id, text) : undefined}
          onSend={onSend ? (text, onConsumed, media) => onSend(selected.id, text, onConsumed, media) : undefined}
          mediaDraft={mediaDraft}
          canSend={!!sendEnabled && !sendPending}
        />}
      </View>;
    return status && !selected.hideContent ? <ThreadStatusDetail key={selected.id} status={status} waiting={waiting} milestones={milestones}
      context={statusContext} readSource={readSource} titleHeader={titleHeader} chrome={chrome}
      canvas={canvas || p.ink} conversation={conversation} /> : conversation(titleHeader);
  }

  return <View style={[styles.screen, { backgroundColor: p.ink }]}>
    <View style={[styles.header, { borderBottomColor: p.line }]}>
      <Text accessibilityRole="header" style={[styles.heading, { color: p.text }]}>Threads</Text>
      <View style={[styles.toggle, { borderColor: p.lineStrong }]}>
        {(['lane', 'recent'] as const).map((value) => <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: order === value }} onPress={() => setOrder(value)} style={[styles.toggleButton, order === value && { backgroundColor: p.greenWash }]}><Text style={[styles.toggleText, { color: order === value ? p.green : p.muted }]}>{value === 'lane' ? 'BY LANE' : 'RECENT'}</Text></Pressable>)}
      </View>
      {newThread ? <NewThreadButton {...newThread} /> : null}
    </View>
    <ScrollView contentContainerStyle={styles.list}>
      {groups.map((group) => <View key={group.title}>
        <Text style={[styles.group, { color: p.muted }]}>{group.title}</Text>
        {group.threads.map((thread) => <Pressable key={thread.id} testID={`thread-list-row-${thread.id}`} accessibilityRole="button" accessibilityLabel={`Open ${thread.title}`} onPress={() => select(thread.id)} style={[styles.row, { borderBottomColor: p.rowLine }]}>
          {mark(thread)}
          <View style={styles.rowText}><Text numberOfLines={1} style={[styles.title, { color: p.text }]}>{thread.title}</Text><Text numberOfLines={2} style={[styles.preview, { color: p.dim }]}>{thread.preview}</Text></View>
          <View style={styles.rowEnd}><Text style={[styles.meta, { color: p.muted }]}>{thread.activity}</Text>{thread.unread ? <View accessibilityLabel="Unread" style={[styles.dot, { backgroundColor: color(thread) }]} /> : null}</View>
        </Pressable>)}
      </View>)}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 }, header: { minHeight: 64, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: StyleSheet.hairlineWidth }, heading: { fontFamily: Fonts.rajdhani.bold, fontSize: 21, flex: 1 }, headerTitle: { flex: 1 }, title: { fontFamily: Fonts.rajdhani.bold, fontSize: 17 }, meta: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 9, letterSpacing: 0.3 }, toggle: { flexDirection: 'row', borderWidth: 1, borderRadius: 3 }, toggleButton: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 10 }, toggleText: { fontFamily: Fonts.jetBrainsMono.bold, fontSize: 9 }, list: { paddingHorizontal: 14, paddingBottom: 24 }, group: { fontFamily: Fonts.jetBrainsMono.bold, fontSize: 10, letterSpacing: 1.5, marginTop: 20, marginBottom: 4 }, row: { flexDirection: 'row', alignItems: 'center', minHeight: 68, gap: 11, borderBottomWidth: StyleSheet.hairlineWidth }, mark: { width: 36, height: 36, justifyContent: 'center', alignItems: 'center', borderTopLeftRadius: 6, borderBottomRightRadius: 6 }, rowText: { flex: 1 }, preview: { fontFamily: Fonts.rajdhani.medium, fontSize: 14, lineHeight: 17 }, rowEnd: { alignSelf: 'stretch', alignItems: 'flex-end', justifyContent: 'center', gap: 9 }, dot: { width: 7, height: 7, borderRadius: 4 }, back: { width: 40, height: 40, borderWidth: 1, borderRadius: 4, alignItems: 'center', justifyContent: 'center' }, backText: { fontSize: 28, lineHeight: 30 },
});
