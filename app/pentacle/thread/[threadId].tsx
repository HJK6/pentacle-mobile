import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { uuid } from 'expo-modules-core';
import ThreadsScreen from '../../(tabs)/threads';
import { ASSISTANT_STREAM_ID } from '../../../src/services/assistantIdentity';
import { readThreadLedger, subscribeVoiceTransport, usePentacleStreamSelectorWhen, voiceTransportSnapshot } from '../../../src/services/pentacleStream';

/** The route keeps the original opaque thread ID; it never follows a merge target. */
export default function ThreadRoute() {
  const params = useLocalSearchParams<{ threadId?: string; messageId?: string }>();
  const router = useRouter();
  const transport = useSyncExternalStore(subscribeVoiceTransport, voiceTransportSnapshot, voiceTransportSnapshot);
  const supported = usePentacleStreamSelectorWhen(transport.ready, state => state.sessions.some(
    session => session.stream_id === ASSISTANT_STREAM_ID && session.capabilities?.protected_home_v1 === true));
  const threadId = typeof params.threadId === 'string' ? params.threadId : undefined;
  const messageId = typeof params.messageId === 'string' ? params.messageId : undefined;
  const stamp = JSON.stringify([transport.scopeGeneration, transport.socketGeneration, threadId, messageId]);
  const [ordinary, setOrdinary] = useState('');
  useEffect(() => {
    if (!transport.ready || !supported || !threadId) return;
    let current = true;
    const type = 'thread_ledger.assistant.home.resolve';
    void readThreadLedger({ type, thread_id: threadId, ...(messageId ? { message_id: messageId } : {}) },
      `home-link-${uuid.v4()}`).then(raw => {
      if (!current) return;
      const reply = raw as Record<string, unknown> | null;
      if (reply?.type !== type + '.ok' || reply.stream_id !== ASSISTANT_STREAM_ID
          || reply.source_thread_id !== threadId || messageId !== undefined && reply.message_id !== messageId) {
        setOrdinary(stamp);
        return;
      }
      const anchor = typeof reply.message_id === 'string' ? reply.message_id : messageId;
      router.replace({ pathname: '/(tabs)/assistant', params: {
        ...(anchor ? { homeMessageId: anchor } : {}),
        ...(reply.earlier_history === true ? { homeHistorySource: threadId } : {}),
      } });
    }).catch(() => { if (current) setOrdinary(stamp); });
    return () => { current = false; };
  }, [messageId, router, stamp, supported, threadId, transport.ready]);
  if (supported && threadId && ordinary !== stamp) return null;
  return <ThreadsScreen initialThreadId={threadId} />;
}
