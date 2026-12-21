import { withTabScreen } from '../../src/components/TabScreen';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, Modal, Pressable, Text, View } from 'react-native';
import { uuid } from 'expo-modules-core';
import { useChatTimeZone } from '../../src/services/chatTimeZone';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { SessionScreen, hostChrome, type SessionScreenProps } from '../pentacle/session/[streamId]';
import { decodeAssistantHomeHistory, selectMachineStatusList, selectSessionDetail, type ThreadTimelineKey, type ThreadTimelinePage } from 'pentacle-chat-core';
import type { SummonMachine } from '../../src/components/SummonModal';
import { useNewSessionFlow } from '../../src/components/useNewSessionFlow';
import { performChatOpenNavigation } from '../../src/services/chatOpenNavigation';
import ChatsDrawer from '../../src/components/assistant/ChatsDrawer';
import { isIdentityHost } from '../../src/config/local';
import { selectAssistantIdentity, ASSISTANT_STREAM_ID } from '../../src/services/assistantIdentity';
import AssistantHeader from '../../src/components/assistant/AssistantHeader';
import { selectDrawerGroups } from '../../src/components/assistant/assistantSelectors';
import { selectPendingQuestionCount } from '../../src/components/questions/questionSelectors';
import { selectOpenLaneCount, selectWorkLaneCounts } from '../../src/services/workLanes';
import { readThreadLedger, subscribeVoiceTransport, usePentacleStreamSelectorWhen, voiceTransportSnapshot } from '../../src/services/pentacleStream';
import { ThreadTranscript } from '../../src/components/threads/ThreadTranscript';
import { resetChatOpenNavigationIntents } from '../../src/services/chatOpenNavigationIntent';
import QuestionDeckCard from '../../src/components/questions/QuestionDeckCard';
import { snoozedAgentQuestionUntil } from '../../src/services/agentQuestionNotifications';
import { questionCardStore } from '../../src/components/questions/questionCardStore';
import { logFocusedTab } from '../../src/services/mobileTabsTelemetry';
import { themedStyles } from '../../constants/themes';

function AssistantScreen() {
  const isFocused = useIsFocused();
  const router = useRouter();
  const state = usePentacleStreamSelectorWhen(isFocused, (snapshot) => snapshot);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [earlier, setEarlier] = useState<{ source: string; visible: ReadonlySet<string>; anchor?: ThreadTimelineKey | null } | null>(null);
  const showEarlier = useCallback((source: string, visible: ReadonlySet<string>, anchor?: ThreadTimelineKey | null) =>
    setEarlier({ source, visible, anchor }), []);
  const closeEarlier = useCallback(() => setEarlier(null), []);
  const lanesOpening = useRef(false);
  // Re-select localized previews and dates even when the stream snapshot is unchanged.
  useChatTimeZone();
  const groups = selectDrawerGroups(state);
  const machines = useMemo(() => selectMachineStatusList(state).filter((machine) => !isIdentityHost(machine.host))
    .map(({ host, title, online }) => ({ host, title, online })), [state]);
  const assistantSession = state.sessions.find((session) => session.stream_id === ASSISTANT_STREAM_ID);
  const sharedHistory = assistantSession?.capabilities?.shared_home_history_v1 === true;
  useEffect(() => { if (!sharedHistory) setEarlier(null); }, [sharedHistory]);
  const header = {
    identity: selectAssistantIdentity(state),
    others: groups[0].chats.length, pending: selectPendingQuestionCount(state),
    lanes: selectOpenLaneCount(state), blocked: selectWorkLaneCounts(state).blocked,
    working: assistantSession?.working === true,
  };
  useEffect(() => {
    if (isFocused) {
      lanesOpening.current = false;
      resetChatOpenNavigationIntents();
      logFocusedTab('assistant');
    } else { setDrawerOpen(false); setEarlier(null); }
  }, [isFocused]);
  const openDrawer = useCallback(() => { Keyboard.dismiss(); setDrawerOpen(true); }, []);
  // The header count is the daemon's open-lane count; its tap opens the lanes list.
  const openLanes = useCallback(() => {
    if (!isFocused || lanesOpening.current) return;
    lanesOpening.current = true;
    Keyboard.dismiss();
    try { router.push('/pentacle/lanes'); }
    catch { lanesOpening.current = false; }
  }, [isFocused, router]);
  const hasSnoozedQuestions = (state.notifications ?? []).some(notification => !!snoozedAgentQuestionUntil(notification));
  const openQuestions = useCallback(() => {
    if (!isFocused) return;
    if (hasSnoozedQuestions) router.push('/pentacle/questions');
    else questionCardStore.toggle(header.pending);
  }, [isFocused, hasSnoozedQuestions, header.pending, router]);
  return <View style={styles.root}>
    <AssistantThread {...header} onDrawer={openDrawer} onStatus={openLanes} onQuestions={openQuestions} onHomeAnchorMissing={showEarlier} />
    {isFocused ? <AssistantSessions open={drawerOpen} groups={groups} machines={machines} onClose={() => setDrawerOpen(false)} /> : null}
    {isFocused && earlier && sharedHistory && assistantSession ? (
      <AssistantEarlierHistory key={JSON.stringify([earlier.source, earlier.anchor])} {...earlier} host={assistantSession.host} onClose={closeEarlier} />
    ) : null}
  </View>;
}

// Unrelated session prose may update the drawer but must not force transcript
// renders. The real SessionScreen keeps its own narrow live subscriptions.
const AssistantThread = React.memo(function AssistantThread({ onHomeAnchorMissing, ...props }: React.ComponentProps<typeof AssistantHeader> & Pick<SessionScreenProps, 'onHomeAnchorMissing'>) {
  return <SessionScreen streamId={ASSISTANT_STREAM_ID} header={<AssistantHeader {...props} />} questionsInHeader bottomItem={<QuestionDeckCard embedded />} onHomeAnchorMissing={onHomeAnchorMissing} />;
});

function AssistantEarlierHistory({ source, visible, anchor, host, onClose }: {
  source: string; visible: ReadonlySet<string>; anchor?: ThreadTimelineKey | null; host: string; onClose: () => void;
}) {
  const transport = useSyncExternalStore(subscribeVoiceTransport, voiceTransportSnapshot, voiceTransportSnapshot);
  const initial = useRef(transport).current;
  const current = transport.ready && transport.scopeGeneration === initial.scopeGeneration
    && transport.socketGeneration === initial.socketGeneration;
  const [pages, setPages] = useState<ThreadTimelinePage[]>([]);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(anchor === null);
  const transcript = usePentacleStreamSelectorWhen(current, state =>
    selectSessionDetail(state, ASSISTANT_STREAM_ID, { visibleCount: 'all', includeDraft: false })?.transcriptItems);
  const visiblePages = useMemo(() => {
    const inline = new Set(visible);
    for (const item of transcript ?? []) if (item.messageId) inline.add(item.messageId);
    return pages.map(page => ({ ...page, entries: page.entries.filter(entry => {
      const message = entry.subject_kind === 'publication' ? `publication:${entry.subject_id}` : entry.subject_id;
      return entry.subject_stream !== ASSISTANT_STREAM_ID || !inline.has(message);
    }) }));
  }, [pages, transcript, visible]);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const load = useCallback(async (cursor?: ThreadTimelineKey) => {
    if (!mounted.current || !current || inFlight.current || anchor === null) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const payload = { type: 'thread_ledger.assistant.home.history', thread_id: source,
        ...(cursor ? { after_key: cursor } : anchor ? { anchor_key: anchor } : {}) };
      const value = await readThreadLedger(payload, `home-history-${uuid.v4()}`);
      const page = decodeAssistantHomeHistory(value, source, ASSISTANT_STREAM_ID, cursor ? undefined : anchor);
      if (!page) throw new Error('Earlier history unavailable');
      if (cursor && JSON.stringify(page.next_key) === JSON.stringify(cursor)) throw new Error('History cursor did not advance');
      if (mounted.current) setPages(previous => [...previous, page]);
    } catch {
      if (mounted.current) { setPages([]); setUnavailable(true); }
    } finally {
      inFlight.current = false;
      if (mounted.current) setLoading(false);
    }
  }, [anchor, current, source]);
  useEffect(() => {
    if (!current) { onClose(); return; }
    mounted.current = true;
    void load();
    return () => { mounted.current = false; };
  }, [current, load, onClose]);
  if (!current) return null;
  return <Modal visible presentationStyle="pageSheet" onRequestClose={onClose}>
    <View style={styles.earlier}>
      <Pressable accessibilityRole="button" onPress={onClose}><Text style={styles.historyBack}>Back to conversation</Text></Pressable>
      {unavailable ? <Text accessibilityRole="alert" style={styles.historyBack}>Earlier history unavailable</Text> : null}
      <ThreadTranscript chrome={hostChrome(host)} draft="" canSend={false} readOnly messages={[]} pages={visiblePages}
        loadingEarlier={loading} onLoadEarlier={() => { const cursor = pages.at(-1)?.next_key; if (cursor) void load(cursor); }} />
    </View>
  </Modal>;
}

// Scope the modal flow to this focus visit so a newer route cancels queued
// presentation. A completed spawn can remain in the store without stealing focus.
function AssistantSessions({ open, groups, machines, onClose }: {
  open: boolean; groups: ReturnType<typeof selectDrawerGroups>; machines: SummonMachine[]; onClose(): void;
}) {
  const router = useRouter();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const onOpened = useCallback((streamId: string) => {
    if (mounted.current) performChatOpenNavigation(streamId, router);
  }, [router]);
  const flow = useNewSessionFlow({ machines, onOpened });
  return <>
    <ChatsDrawer open={open} groups={groups} canStart={flow.canStart} onClose={onClose} onNewSession={flow.start} />
    {flow.modal}
  </>;
}

const styles = themedStyles(({ palette }) => ({ root: { flex: 1 },
  earlier: { flex: 1, backgroundColor: palette.panel },
  historyBack: { color: palette.text, padding: 16 },
}));

export default withTabScreen(AssistantScreen);
