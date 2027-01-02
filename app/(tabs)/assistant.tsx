import { withTabScreen } from '../../src/components/TabScreen';
import { withPlanFrame } from '../../src/components/questions/typed/PlanFrame';
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, Modal, Pressable, Text, View } from 'react-native';
import { uuid } from 'expo-modules-core';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { SessionScreen, hostChrome, type SessionScreenProps } from '../pentacle/session/[streamId]';
import { decodeAssistantHomeHistory, type ThreadTimelineKey, type ThreadTimelinePage } from 'pentacle-chat-core';
import { useAssistantIdentity, ASSISTANT_STREAM_ID } from '../../src/services/assistantIdentity';
import AssistantHeader from '../../src/components/assistant/AssistantHeader';
import { SavedCover } from '../../src/components/threads/SavedChat';
import { savedThreads } from '../../src/services/savedThreads';
import { LatestThreads } from '../../src/components/assistant/LatestThreads';
import { selectPendingQuestionCount } from '../../src/components/questions/questionSelectors';
import { selectOpenLaneCount, selectWorkLaneCounts } from '../../src/services/workLanes';
import { assistantHomeIdentity, readThreadLedger, subscribeVoiceTransport, usePentacleStreamSelectorWhen, voiceTransportSnapshot } from '../../src/services/pentacleStream';
import { Chat } from '../../src/components/chat/Chat';
import { resetChatOpenNavigationIntents } from '../../src/services/chatOpenNavigationIntent';
import { snoozedAgentQuestionUntil } from '../../src/services/agentQuestionNotifications';
import { questionCardStore } from '../../src/components/questions/questionCardStore';
import { logFocusedTab } from '../../src/services/mobileTabsTelemetry';
import { getActiveTheme, themedStyles } from '../../constants/themes';

function AssistantScreen() {
  const isFocused = useIsFocused();
  const router = useRouter();
  const state = usePentacleStreamSelectorWhen(isFocused, (snapshot) => snapshot);
  const [earlier, setEarlier] = useState<{ source: string; visible: ReadonlySet<string>; anchor?: ThreadTimelineKey | null } | null>(null);
  const showEarlier = useCallback((source: string, visible: ReadonlySet<string>, anchor?: ThreadTimelineKey | null) =>
    setEarlier({ source, visible, anchor }), []);
  const closeEarlier = useCallback(() => setEarlier(null), []);
  const lanesOpening = useRef(false);
  const assistantSession = state.sessions.find((session) => session.stream_id === ASSISTANT_STREAM_ID);
  const sharedHistory = assistantSession?.capabilities?.shared_home_history_v1 === true;
  useEffect(() => { if (!sharedHistory) setEarlier(null); }, [sharedHistory]);
  const identity = useAssistantIdentity();
  const header = {
    identity,
    // Until the service has said which questions wait, the button keeps the number it showed last.
    pending: selectPendingQuestionCount(state) || (state.hasHydrated ? 0 : savedThreads.home()?.below?.asked ?? 0),
    lanes: state.workLanes ? selectOpenLaneCount(state) : undefined, blocked: selectWorkLaneCounts(state).blocked,
    working: assistantSession?.working === true,
  };
  useEffect(() => {
    if (isFocused) {
      lanesOpening.current = false;
      resetChatOpenNavigationIntents();
      logFocusedTab('assistant');
    } else { setEarlier(null); }
  }, [isFocused]);
  // The header count is the daemon's open-lane count; its tap opens Atlas.
  const openLanes = useCallback(() => {
    if (!isFocused || lanesOpening.current) return;
    lanesOpening.current = true;
    Keyboard.dismiss();
    try { router.navigate('/(tabs)/atlas'); }
    catch { lanesOpening.current = false; }
  }, [isFocused, router]);
  const hasSnoozedQuestions = (state.notifications ?? []).some(notification => !!snoozedAgentQuestionUntil(notification));
  const openQuestions = useCallback(() => {
    if (!isFocused) return;
    if (hasSnoozedQuestions) router.push('/pentacle/questions');
    else questionCardStore.toggle(header.pending);
  }, [isFocused, hasSnoozedQuestions, header.pending, router]);
  return <View style={styles.root}>
    <AssistantThread {...header} onStatus={openLanes} onQuestions={openQuestions} onHomeAnchorMissing={showEarlier} />
    {isFocused && earlier && sharedHistory && assistantSession ? (
      <AssistantEarlierHistory key={JSON.stringify([earlier.source, earlier.anchor])} {...earlier} host={assistantSession.host} onClose={closeEarlier} />
    ) : null}
  </View>;
}

// The real SessionScreen keeps its own narrow live subscriptions.
const AssistantThread = React.memo(function AssistantThread({ onHomeAnchorMissing, ...props }: React.ComponentProps<typeof AssistantHeader> & Pick<SessionScreenProps, 'onHomeAnchorMissing'>) {
  // One header for the saved messages and for the live chat: its threads come from the saved list, so they are there with the first message.
  const header = <><AssistantHeader {...props} /><LatestThreads /></>;
  return <SavedCover thread="home" streamId={ASSISTANT_STREAM_ID} header={header}>
    {covered => <SessionScreen streamId={ASSISTANT_STREAM_ID} header={header} questionsInHeader
      conversationVisible={!covered} onHomeAnchorMissing={onHomeAnchorMissing} />}
  </SavedCover>;
});

function AssistantEarlierHistory({ source, visible, anchor, host, onClose }: {
  source: string; visible: ReadonlySet<string>; anchor?: ThreadTimelineKey | null; host: string; onClose: () => void;
}) {
  const transport = useSyncExternalStore(subscribeVoiceTransport, voiceTransportSnapshot, voiceTransportSnapshot);
  const identity = useSyncExternalStore(subscribeVoiceTransport, assistantHomeIdentity, assistantHomeIdentity);
  const initial = useRef({ scope: transport.scopeGeneration, identity }).current;
  // A plain drop keeps the sheet for the same account and front desk identity; it reads only while ready.
  const kept = !transport.authNeeded && transport.scopeGeneration === initial.scope && identity === initial.identity;
  const current = kept && transport.ready;
  const [pages, setPages] = useState<ThreadTimelinePage[]>([]);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(anchor === null);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const load = useCallback(async (cursor?: ThreadTimelineKey) => {
    if (!mounted.current || !current || inFlight.current || anchor === null) return;
    inFlight.current = true;
    setLoading(true);
    const connection = transport.socketGeneration;
    try {
      const payload = { type: 'thread_ledger.assistant.home.history', thread_id: source,
        ...(cursor ? { after_key: cursor } : anchor ? { anchor_key: anchor } : {}) };
      const value = await readThreadLedger(payload, `home-history-${uuid.v4()}`);
      const page = decodeAssistantHomeHistory(value, source, ASSISTANT_STREAM_ID, cursor ? undefined : anchor);
      if (!page) throw new Error('Earlier history unavailable');
      if (cursor && JSON.stringify(page.next_key) === JSON.stringify(cursor)) throw new Error('History cursor did not advance');
      if (mounted.current) setPages(previous => [...previous, page]);
    } catch {
      // A read cut by a drop is not an answer: what it would have loaded is read on the next ready connection.
      const dropped = voiceTransportSnapshot().socketGeneration !== connection || !voiceTransportSnapshot().ready;
      if (mounted.current && !dropped) { setPages([]); setUnavailable(true); }
    } finally {
      inFlight.current = false;
      if (mounted.current) setLoading(false);
    }
  }, [anchor, current, source, transport.socketGeneration]);
  useEffect(() => {
    if (!kept) onClose();
  }, [kept, onClose]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (current && !pages.length && !unavailable) void load();
  }, [current, load, pages.length, unavailable]);
  if (!kept) return null;
  return <Modal visible presentationStyle="pageSheet" onRequestClose={onClose}>
    <View style={styles.earlier}>
      <Pressable accessibilityRole="button" onPress={onClose}><Text style={styles.historyBack}>Back to conversation</Text></Pressable>
      {unavailable ? <Text accessibilityRole="alert" style={styles.historyBack}>Earlier history unavailable</Text> : null}
      <Chat source={{readOnly: true, messages: [], pages, inlineHome: visible, loadingEarlier: loading}}
        actions={{onLoadEarlier: () => { const cursor = pages.at(-1)?.next_key; if (cursor) void load(cursor); }}}
        extras={{chrome: {...hostChrome(host), header: getActiveTheme().palette.panel}}} />
    </View>
  </Modal>;
}

const styles = themedStyles(({ palette }) => ({ root: { flex: 1 },
  earlier: { flex: 1, backgroundColor: palette.panel },
  historyBack: { color: palette.text, padding: 16 },
}));

export default withTabScreen(withPlanFrame(AssistantScreen));
