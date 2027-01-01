import type { ThreadPromiseReceipt } from '../../hooks/usePromiseCheckins';
import { ThreadMark } from './ThreadMark';
import { ThreadMenu, ThreadMenuMark, type ThreadManage } from './ThreadMenu';
import { ComposerStatusRow, ReplaceRow, ThreadAgentMenu, WaitingForAgent, type ThreadReplaceActions } from './ThreadReplace';
import { agentName } from '../../services/threadReplace';
import type { Delivery } from '../chat/Delivery';
import type { DashboardLink, ThreadMedia } from 'pentacle-chat-core';
import type { PentacleMessageSummary } from 'pentacle-chat-core';
import type { RecordSend, ThreadMediaDraft } from '../../services/threadSendProtocol';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { createThreadListPosition, type ThreadListPosition } from '../../services/threadViewModels';
import { modelDisplayName } from '../../services/modelDisplay';
import { ConnectedChat, type NewThreadAction } from './ThreadChat';
import { Icon, ThreadList } from './ThreadList';
import { hostChrome } from '../../../app/pentacle/session/[streamId]';
import { usePentacleStreamSelectorWhen } from '../../services/pentacleStream';
import Starfield from '../Starfield';
import { useTabInsets } from '../TabScreen';
import { SavedCover } from './SavedChat';
import { openUnlessFinished } from '../../services/finishedThreads';
import { Chat, ThreadQuestions, useChatQuestions } from '../chat/Chat';
import type { ThreadTimeline, ThreadLead, ThreadTimelineKey, ThreadTimelineEntry } from '../../services/threadLedger';
import { ThreadStatusDetail } from './ThreadStatusDetail';
import { QuietRecap } from './ThreadRecapNote';
import type { RecapNote } from './useRecapNote';
import type { ThreadStatusContext } from './useThreadStatusContext';
import type { ThreadMilestones } from './useThreadMilestones';
import type { LinkedHistorySource } from './useLinkedHistory';
import { sourceIdentity, type ThreadSourceNavigation } from './threadSourceNavigation';
import type { ThreadStatusController } from './useThreadStatus';
import { threadTurnWorking, type ThreadTurn } from '../../services/threadTurnPresentation';

/** View data is supplied by the caller. It is not an authorization or wire contract. */
export type ThreadMessageView = ThreadMedia & { id: string; messageId?: string; text: string; kind: 'input' | 'reply' | 'event'; label?: string; timestamp?: string; author?: string; source?: Readonly<Record<string, unknown>>; sourceKey?: string; ledgerKey?: ThreadTimelineKey; requestId?: string; localIntent?: boolean; dashboardLink?: DashboardLink; summary?: PentacleMessageSummary };
export type ThreadView = {
  id: string;
  title: string;
  lifecycle?: string;
  /** Null is no lane; blank is a name still being read. */
  lane: string | null;
  laneId?: string | null;
  /** The verified name of the lane; absent whenever `lane` is only a word for not knowing it. */
  laneTitle?: string;
  waiting?: boolean | null;
  /** The thread's verified lead is working now. */
  working?: boolean;
  mark: string;
  color: string;
  lightColor: string;
  preview: string;
  activity: string;
  activityOrder: number;
  unread?: boolean;
  chat?: ThreadLead;
  promiseReceipts?: readonly ThreadPromiseReceipt[];
  linkedHistory?: LinkedHistorySource;
  recap?: RecapNote;
  /** This opening of the thread knows whether it has a recap. */
  recapRead?: boolean;
  accentTarget?: ThreadLead;
  /** The detail was read again on this connection; only then may the header name the lead's model. */
  verified?: boolean;
  /** A chat shown from an earlier answer. Nothing new leaves it until the live one. */
  unconfirmed?: boolean;
  loading?: boolean;
  unavailable?: boolean;
  hideContent?: boolean;
  combined?: { title: string; open: () => void };
  messages: readonly ThreadMessageView[];
  pages?: readonly ThreadTimeline[];
  coveredConfirmed?: ReadonlySet<string>;
};

type Props = { /** Without this the list is settled. */ listState?: 'loading' | 'failed'; onBack?: () => void; listPosition?: ThreadListPosition; status?: ThreadStatusController; statusContext?: ThreadStatusContext; manage?: ThreadManage; /** This reader has a menu for a thread, once the thread is confirmed. */ canManage?: boolean; replace?: ThreadReplaceActions; milestones?: ThreadMilestones; readSource?: (key: ThreadTimelineKey) => Promise<ThreadTimelineEntry | null>; waiting?: boolean; newThread?: NewThreadAction; threads: readonly ThreadView[]; selectedThreadId?: string | null; onSelectThread?: (threadId: string | null) => void; loadingEarlier?: boolean; onLoadEarlier?: (threadId: string, cursor: unknown) => void; drafts?: Readonly<Record<string, string>>; onDraftChange?: (threadId: string, text: string) => void; onSend?: (id: string, ...args: Parameters<RecordSend>) => ReturnType<RecordSend>; mediaDraft?: ThreadMediaDraft; sendEnabled?: boolean; sendPending?: boolean; intents?: readonly ThreadTurn[]; remote?: readonly ThreadTurn[]; delivery?: Delivery };

/** The base view deliberately performs no network requests or sends. */
export function ThreadBrowser({ listState, onBack, newThread, threads, listPosition, selectedThreadId, onSelectThread, onLoadEarlier, loadingEarlier, drafts, onDraftChange, onSend, mediaDraft, sendEnabled = false, sendPending = false, intents, remote, delivery, status, waiting, milestones, readSource, statusContext, manage, canManage = !!manage, replace }: Props) {
  const { palette: p, scheme } = useActiveTheme();
  const localPosition = useMemo(createThreadListPosition, []);
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const selectedId = selectedThreadId === undefined ? localSelectedId : selectedThreadId;
  const select = (id: string | null) => { if (selectedThreadId === undefined) setLocalSelectedId(id); onSelectThread?.(id); };
  const shown = useRef(selectedThreadId);
  shown.current = selectedThreadId;
  const openSource = (id: string) => openUnlessFinished(id, () => { if (shown.current === selectedThreadId) select(id); });
  const selected = threads.find((thread) => thread.id === selectedId);
  // Status needs only the keys of compact messages in the selected ledger.
  const pages = selected?.chat ? undefined : selected?.pages;
  const compactSources = useMemo(() => {
    const keys = new Set<string>();
    for (const page of pages ?? []) for (const entry of page.entries) {
      if (entry.full_text !== true && (entry.subject_kind === 'direct_message' || entry.subject_kind === 'direct_reply'))
        keys.add(sourceIdentity(entry));
    }
    return keys;
  }, [selectedId, pages]);
  const { headerTop } = useTabInsets();
  const target = selected?.accentTarget;
  const session = usePentacleStreamSelectorWhen(!!target, state => target && state.sessions.find(
    item => item.stream_id === target.stream_id && item.session_generation === target.generation,
  ), (left, right) => left?.host === right?.host && left?.session_kind === right?.session_kind
    && left?.model === right?.model && left?.effort === right?.effort && left?.working === right?.working);
  const color = (thread: ThreadView) => scheme === 'light' ? thread.lightColor : thread.color;
  const mark = (thread: ThreadView, size?: 'row') => <View testID="thread-mark" style={[styles.mark, size && styles.rowMark, { backgroundColor: color(thread) }]}><ThreadMark path={thread.mark} color={p.onAccent} size={size && 17} /></View>;

  // Status belongs to a thread, the session it is bound to and one reader, which changes with the account, the server and
  // the protection mode. A renewed connection only gives its reads a new scope.
  const [opened, setOpened] = useState<{ reader: unknown; threadId: string; binding?: string } | null>(null);
  const bound = status?.scope?.threadId ? status.scope.binding : undefined;
  const open = !!status && !!opened && !!selected && !selected.unavailable && opened.reader === status.scope?.reader && opened.threadId === selected.id
    && (bound === undefined || opened.binding === undefined || opened.binding === bound);
  const showStatus = (shown: boolean) => setOpened(shown && status && selected ? { reader: status.scope?.reader, threadId: selected.id, binding: bound } : null);
  useEffect(() => {
    // Closed for good: the same thread coming back does not open it again.
    if (opened && !open) setOpened(null);
    else if (opened && opened.binding === undefined && bound !== undefined) setOpened({ ...opened, binding: bound });
  }, [opened, open, bound]);
  // The menu of the thread, its name and its question show the conversation through, so a secret on it hides.
  const [covered, setCovered] = useState(false);
  const { questions, threadDeck } = useChatQuestions(statusContext?.chatQuestions, selectedId);
  const back = <Pressable testID="thread-detail-back" accessibilityRole="button"
    accessibilityLabel={open ? 'Back to conversation' : onBack ? 'Back' : 'Back to threads'}
    onPress={open ? () => showStatus(false) : onBack ?? (() => select(null))}
    style={[styles.back, { borderColor: p.lineStrong }]}><Icon d="M15 5l-7 7 7 7" size={20} color={p.dim} width={1.8} /></Pressable>;
  const state = selected?.lifecycle && selected.lifecycle !== 'open' ? selected.lifecycle : '';
  const lead = selected?.verified ? session : undefined;
  const lane = selected?.lane ?? 'No lane';
  const model = [lead?.model?.trim() && modelDisplayName(lead.model), lead?.effort?.trim()].filter(Boolean).join(' · ');
  const lifecycle = state && state[0].toUpperCase() + state.slice(1);
  const effort = lead?.effort?.trim();
  const from = [agentName(lead?.model), effort && effort[0].toUpperCase() + effort.slice(1)].filter(Boolean).join(' · ');
  const statusRow = replace?.op ? <ReplaceRow replace={{ ...replace, op: replace.op }}
    current={session && !('status' in session && session.status === 'closed') ? agentName(session.model) : ''} /> : null;
  const running = replace?.op?.state === 'running' ? replace.op.name || 'the new agent' : undefined;
  const waitingFor = useMemo(() => running === undefined ? null : { name: running,
    requests: new Set([...intents ?? [], ...remote ?? []].filter(threadTurnWorking).map(turn => turn.intent.requestId)) }, [running, intents, remote]);
  const buttons = (chip: boolean, still: boolean) => {
    if (!selected || !chip) return null;
    const progress = status && <StatusChip status={status} attention={!!waiting || !!statusContext?.questions.length} open={open}
      toggle={() => showStatus(!open)} />;
    // The menu itself needs the confirmed thread. Its mark stands for it until then, so the header does not grow later.
    if (still) return <View testID="saved-header-buttons" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={styles.stillButtons}>{progress}{canManage && <ThreadMenuMark />}</View>;
    return <>
      {progress}
      {manage && (replace
        ? <ThreadAgentMenu key={JSON.stringify([selected.id, bound])} threadId={selected.id} from={from} replace={replace}
            title={selected.title} manage={manage} onCover={setCovered} />
        : <ThreadMenu key={selected.id} title={selected.title} manage={manage} onCover={setCovered} />)}
    </>;
  };
  // Above saved messages the buttons are a picture: they stand where the live header has them and take no tap.
  const header = (chip: boolean, still = false) => selected && <View style={[styles.header, { borderBottomColor: p.line }]}>
      {back}
      {mark(selected)}
      <View style={styles.headerTitle}>
        <Text numberOfLines={1} style={[styles.title, { color: p.text }]}>{selected.title}</Text>
        <View testID="thread-header-meta" accessible accessibilityLabel={[model, lane, lifecycle].filter(Boolean).join(' · ')} style={styles.metaRow}>
          {!!model && <Text style={[styles.meta, { color: p.muted, maxWidth: lifecycle ? '65%' : '100%' }]}>{model}</Text>}
          {!!lane && <Text numberOfLines={1} style={[styles.meta, { color: p.dim, flexShrink: 1 }]}>{model ? ' · ' : ''}{lane}</Text>}
          {!!lifecycle && <Text style={[styles.meta, { color: p.muted, maxWidth: model ? '35%' : '100%' }]}>{model || lane ? ' · ' : ''}{lifecycle}</Text>}
        </View>
      </View>
      {buttons(chip, still)}
    </View>;
  const titleHeader = header(!!status && !selected?.hideContent && !selected?.loading);
  const content = (hidden: boolean) => {
    if (!selected) return null;
    if (selected.loading) return <View style={styles.screen}>{titleHeader}<ActivityIndicator accessibilityLabel="Opening thread" /></View>;
    const chrome = { ...hostChrome(session?.host || '', session?.session_kind), title: selected.title };
    const conversation = (header: React.ReactNode, navigation?: ThreadSourceNavigation, uncovered = true, visible = uncovered && !covered && !hidden) => selected.chat
      ? <ConnectedChat key={selected.id} linkedHistory={selected.linkedHistory} promiseReceipts={selected.promiseReceipts} unconfirmed={selected.unconfirmed} binding={{...selected.chat, threadId: selected.id}} header={header} sourceNavigation={navigation} conversationVisible={visible} />
      : <View testID="thread-transcript-shell" style={[styles.screen, { backgroundColor: p.ink }]}>
        {/* Chat paints from the screen origin. The tab has already reserved the top inset. */}
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { top: -headerTop }]}><Starfield /></View>
        {header}
        {selected.combined ? <View style={{ padding: 14 }}>
          <Text style={{ color: p.text }}>Combined into {selected.combined.title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`Open ${selected.combined.title}`} onPress={selected.combined.open}
            style={{ minHeight: 48, justifyContent: 'center' }}>
            <Text style={{ color: p.green }}>Open {selected.combined.title}</Text>
          </Pressable>
        </View> : selected.unavailable ? <Text accessibilityRole="alert" style={{ color: p.muted, padding: 14 }}>Thread unavailable</Text> : null}
        {!selected.hideContent && <Chat key={selected.id}
          source={{threadId: selected.id, conversationVisible: visible, sourceNavigation: navigation, messages: selected.messages, pages: selected.pages,
            coveredConfirmed: selected.coveredConfirmed, delivery: delivery?.source, intents, remote, loadingEarlier, mediaDraft,
            draft: drafts?.[selected.id], canSend: !!sendEnabled && !sendPending}}
          actions={{
            delivery: delivery?.actions, onSource: openSource,
            onLoadEarlier: onLoadEarlier ? cursor => onLoadEarlier(selected.id, cursor) : undefined,
            onDraftChange: onDraftChange ? text => onDraftChange(selected.id, text) : undefined,
            onSend: onSend ? (...args) => onSend(selected.id, ...args) : undefined,
          }} extras={{chrome}} />}
      </View>;
    return <QuietRecap.Provider value={selected.recap}><ComposerStatusRow.Provider value={statusRow}><WaitingForAgent.Provider value={waitingFor}>{status && !selected.hideContent ? <ThreadQuestions.Provider key={selected.id} value={threadDeck}>
      <ThreadStatusDetail status={status} waiting={waiting} milestones={milestones} compactSources={compactSources} nativeStream={selected.chat?.stream_id}
      context={statusContext && { ...statusContext, questions: questions.filter(q => statusContext.questions.includes(q)) }} readSource={readSource} titleHeader={titleHeader}
      sourceHeader={header(false)} laneColor={color(selected)}
      statusVisible={open} onStatusVisibleChange={showStatus}
      conversation={conversation} />
    </ThreadQuestions.Provider> : conversation(titleHeader)}</WaitingForAgent.Provider></ComposerStatusRow.Provider></QuietRecap.Provider>;
  };
  if (selected) return <SavedCover key={selected.id} thread={selected.id} chat={selected.chat} loading={selected.loading}
    off={selected.unavailable} header={header(!!status && !selected.hideContent, true)} lineColor={color(selected)}
    questionsRead={!!statusContext?.questionsReady} recapRead={!!selected.recapRead}>{content}</SavedCover>;

  return <ThreadList threads={threads} state={listState} position={listPosition ?? localPosition} back={onBack && back} newThread={newThread}
    onSelect={select} color={color} mark={mark} />;
}

function StatusChip({ status, attention, open, toggle }: {
  status: ThreadStatusController; attention: boolean; open: boolean; toggle: () => void;
}) {
  const { palette: p, name } = useActiveTheme();
  const checks = status.current?.current.checks ?? [];
  const met = checks.filter(item => item.state === 'met').length;
  const value = checks.length && !status.unavailable ? met + ' of ' + checks.length + ' criteria met' : 'Progress unknown';
  const accent = open ? p.green : p.dim;
  return <Pressable accessibilityRole="button" accessibilityLabel="Status" testID="thread-status-chip"
    accessibilityState={{ expanded: open }} accessibilityValue={{ text: value + (attention ? ', needs you' : '') }}
    onPress={toggle} style={styles.chipTarget}>
    {({ pressed }) => <View style={[styles.chip, name === 'cosmic' ? styles.cut : styles.round,
      { backgroundColor: p.greenWash, borderColor: open || pressed ? p.green : 'transparent' }]}>
      <Svg testID="thread-status-checklist" width={17} height={17} viewBox="0 0 24 24" fill="none" accessible={false}>
        <Path d="m3 6 1.5 1.5L7 5m3 1h10M3 12l1.5 1.5L7 11m3 1h10M4.5 18h.1M10 18h10" stroke={accent} strokeWidth={1.5} />
      </Svg>
      {attention && <View testID="thread-status-attention" style={[styles.attention, { backgroundColor: p.amber, borderColor: p.ink }]} />}
    </View>}
  </Pressable>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 }, header: { minHeight: 56, paddingHorizontal: 14, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1 }, headerTitle: { flex: 1, minWidth: 0 }, title: { fontFamily: Fonts.rajdhani.bold, fontSize: 17, lineHeight: 20 }, meta: { minHeight: 16, fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 16 }, mark: { width: 36, height: 36, justifyContent: 'center', alignItems: 'center', borderTopLeftRadius: 6, borderBottomRightRadius: 6 }, back: { width: 40, height: 40, borderWidth: 1, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  metaRow: { flexDirection: 'row', minHeight: 16 },
  // The gap of the header between its buttons.
  stillButtons: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowMark: { width: 30, height: 30 },
  chipTarget: { width: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  chip: { width: 36, height: 36, borderWidth: 1, justifyContent: 'center', alignItems: 'center' },
  cut: { borderTopLeftRadius: 6, borderBottomRightRadius: 6 }, round: { borderRadius: 12 },
  attention: { position: 'absolute', top: -3, right: -3, width: 10, height: 10, borderRadius: 5, borderWidth: 1.5 },
});
