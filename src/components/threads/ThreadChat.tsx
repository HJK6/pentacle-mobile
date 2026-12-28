import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { selectMachineStatusList } from 'pentacle-chat-core';
import { ChatConfirmed } from '../chat/ChatConfirmed';
import { SessionScreen } from '../../../app/pentacle/session/[streamId]';
import { useActiveTheme } from '../../../constants/themes';
import { isIdentityHost } from '../../config/local';
import type { SpawnIntentKeeper } from '../../services/spawnIntent';
import type { ThreadPromiseReceipt } from '../../hooks/usePromiseCheckins';
import type { LinkedHistorySource } from './useLinkedHistory';
import type { ThreadSourceNavigation } from './threadSourceNavigation';
import type { ThreadLead } from '../../services/threadLedger';
import { usePentacleStreamSelectorWhen } from '../../services/pentacleStream';
import { useNewSessionFlow } from '../useNewSessionFlow';

export type NewThreadAction = { intent: SpawnIntentKeeper; onCreated: (id: string, chat: ThreadLead) => void };

export function NewThreadButton({ intent, onCreated }: NewThreadAction) {
  const { palette } = useActiveTheme();
  const machines = usePentacleStreamSelectorWhen(true, selectMachineStatusList);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const flow = useNewSessionFlow({
    machines: machines.filter(machine => !isIdentityHost(machine.host)),
    threadIntent: intent,
    onOpened: (id, chat) => { if (mounted.current && chat) onCreated(id, chat); },
  });
  return <>
    <Pressable testID="threads-new-thread" accessibilityRole="button" accessibilityLabel="New thread"
      disabled={!flow.canStart} accessibilityState={{disabled: !flow.canStart}} onPress={flow.start}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: flow.canStart ? 1 : 0.45 }}>
      <Svg width={22} height={22} viewBox="0 0 22 22" accessible={false}>
        <Path d="M3 11H19M11 3V19" stroke={palette.green} strokeWidth={2} strokeLinecap="round" />
      </Svg>
    </Pressable>
    {flow.modal}
  </>;
}

export function ConnectedChat({ binding, linkedHistory, promiseReceipts, header, sourceNavigation, conversationVisible = true, unconfirmed = false }: { linkedHistory?: LinkedHistorySource; promiseReceipts?: readonly ThreadPromiseReceipt[]; unconfirmed?: boolean; binding: ThreadLead & {threadId: string}; header: React.ReactNode; sourceNavigation?: ThreadSourceNavigation; conversationVisible?: boolean }) {
  const { stream_id, generation } = binding;
  const ready = usePentacleStreamSelectorWhen(true, state => state.sessions.some(session =>
    session.stream_id === stream_id && session.session_generation === generation && !('status' in session && session.status === 'closed') && session.bootstrap_state === 'ready'));
  if (!ready) return <View style={{flex: 1}}>{header}<ActivityIndicator accessibilityLabel="Connecting to agent" /></View>;
  return <ChatConfirmed.Provider value={!unconfirmed}>
    <SessionScreen streamId={stream_id} header={header} threadBinding={binding} linkedHistory={linkedHistory} promiseReceipts={promiseReceipts} sourceNavigation={sourceNavigation} conversationVisible={conversationVisible} />
  </ChatConfirmed.Provider>;
}
