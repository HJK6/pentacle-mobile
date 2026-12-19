import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, View } from 'react-native';
import { useChatTimeZone } from '../../src/services/chatTimeZone';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SessionScreen } from '../pentacle/session/[streamId]';
import { selectMachineStatusList } from 'pentacle-chat-core';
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
import { usePentacleStreamSelectorWhen } from '../../src/services/pentacleStream';
import { resetChatOpenNavigationIntents } from '../../src/services/chatOpenNavigationIntent';
import QuestionDeckCard from '../../src/components/questions/QuestionDeckCard';
import { snoozedAgentQuestionUntil } from '../../src/services/agentQuestionNotifications';
import { questionCardStore } from '../../src/components/questions/questionCardStore';
import { logFocusedTab } from '../../src/services/mobileTabsTelemetry';
import { themedStyles } from '../../constants/themes';

export default function AssistantScreen() {
  const isFocused = useIsFocused();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const state = usePentacleStreamSelectorWhen(isFocused, (snapshot) => snapshot);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const lanesOpening = useRef(false);
  // Re-select localized previews and dates even when the stream snapshot is unchanged.
  useChatTimeZone();
  const groups = selectDrawerGroups(state);
  const machines = useMemo(() => selectMachineStatusList(state).filter((machine) => !isIdentityHost(machine.host))
    .map(({ host, title, online }) => ({ host, title, online })), [state]);
  const header = {
    identity: selectAssistantIdentity(state),
    others: groups[0].chats.length, pending: selectPendingQuestionCount(state),
    lanes: selectOpenLaneCount(state), blocked: selectWorkLaneCounts(state).blocked,
    working: state.sessions.find((session) => session.stream_id === ASSISTANT_STREAM_ID)?.working === true,
  };
  useEffect(() => {
    if (isFocused) {
      lanesOpening.current = false;
      resetChatOpenNavigationIntents();
      logFocusedTab('assistant');
    } else { setDrawerOpen(false); }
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
    <AssistantThread {...header} top={insets.top} onDrawer={openDrawer} onStatus={openLanes} onQuestions={openQuestions} />
    {isFocused ? <AssistantSessions open={drawerOpen} groups={groups} machines={machines} onClose={() => setDrawerOpen(false)} /> : null}
  </View>;
}

// Unrelated session prose may update the drawer but must not force transcript
// renders. The real SessionScreen keeps its own narrow live subscriptions.
const AssistantThread = React.memo(function AssistantThread(props: React.ComponentProps<typeof AssistantHeader>) {
  return <SessionScreen streamId={ASSISTANT_STREAM_ID} header={<AssistantHeader {...props} />} questionsInHeader bottomItem={<QuestionDeckCard embedded />} />;
});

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

const styles = themedStyles(() => ({ root: { flex: 1 } }));
