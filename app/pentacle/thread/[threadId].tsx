import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useNavigation, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import { uuid } from 'expo-modules-core';
import { decodeThreadTimelineKey, type ThreadTimelineKey } from 'pentacle-chat-core';
import ThreadsScreen from '../../(tabs)/threads';
import { withTabScreen } from '../../../src/components/TabScreen';
import { ThreadBrowser } from '../../../src/components/threads/ThreadBrowser';
import { heldThreadTitle } from '../../../src/components/threads/useThreadListRead';
import usePentacleToken from '../../../src/hooks/usePentacleToken';
import { ASSISTANT_STREAM_ID } from '../../../src/services/assistantIdentity';
import { readThreadLedger, subscribeVoiceTransport, usePentacleStreamSelectorWhen, voiceTransportSnapshot } from '../../../src/services/pentacleStream';
import { threadMarks } from '../../../src/services/threadViewModels';

/** The thread's own page before the service has said where its link belongs. Nothing is read or shown of the thread. */
const ThreadOpening = withTabScreen(function ThreadOpening({ id, title = 'Thread', onBack }: { id: string; title?: string; onBack: () => void }) {
  return <ThreadBrowser selectedThreadId={id} onBack={onBack} threads={[{ id, title, lane: '', mark: threadMarks([id]).get(id)!,
    color: 'transparent', lightColor: 'transparent', activity: '', activityOrder: 0, preview: '', messages: [], loading: true }]} />;
});

/** The route keeps the original opaque thread ID; it never follows a merge target. */
export default function ThreadRoute() {
  const params = useLocalSearchParams<{ threadId?: string; messageId?: string; ledgerAnchor?: string }>();
  const threadId = typeof params.threadId === 'string' ? params.threadId : undefined;
  const messageId = typeof params.messageId === 'string' ? params.messageId : undefined;
  const ledgerParam = typeof params.ledgerAnchor === 'string' ? params.ledgerAnchor : undefined;
  return <ThreadLink key={JSON.stringify([threadId, messageId, ledgerParam])}
    source={threadId} messageId={messageId} ledgerParam={ledgerParam} />;
}

function ThreadLink({ source, messageId, ledgerParam }: {
  source?: string; messageId?: string; ledgerParam?: string;
}) {
  // A cold link can be the first screen, before any tab loads the saved connection.
  usePentacleToken();
  // Connection changes can restart resolution only while this link is still active.
  const [activeLink, setActiveLink] = useState(source);
  const leaveLink = useCallback(() => setActiveLink(undefined), []);
  const router = useRouter();
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  const transport = useSyncExternalStore(subscribeVoiceTransport, voiceTransportSnapshot, voiceTransportSnapshot);
  // A cold link belongs to the first authenticated scope. A socket reconnect can
  // resolve it again, but changing accounts must not forward the old ID.
  const [scope, setScope] = useState(transport.ready ? transport.scopeGeneration : undefined);
  useEffect(() => {
    if (transport.ready && scope === undefined) setScope(transport.scopeGeneration);
  }, [transport.ready, transport.scopeGeneration, scope]);
  const threadId = scope === transport.scopeGeneration ? activeLink : undefined;
  const supported = usePentacleStreamSelectorWhen(transport.ready, state => state.sessions.some(
    session => session.stream_id === ASSISTANT_STREAM_ID && session.capabilities?.protected_home_v1 === true));
  const stamp = JSON.stringify([transport.scopeGeneration, transport.socketGeneration, threadId, messageId, ledgerParam]);
  // Keep an already classified ledger reader mounted while a new socket rechecks the link.
  const [ordinary, setOrdinary] = useState(false);
  useEffect(() => {
    if (!transport.ready || !supported || !threadId) return;
    let current = true;
    const type = 'thread_ledger.assistant.home.resolve';
    let requestedAnchor: ThreadTimelineKey | null | undefined;
    if (ledgerParam !== undefined) {
      try { requestedAnchor = decodeThreadTimelineKey(JSON.parse(ledgerParam)); }
      catch { requestedAnchor = null; }
      if (!requestedAnchor || messageId) { setOrdinary(true); return; }
    }
    void readThreadLedger({ type, thread_id: threadId,
      ...(messageId ? { message_id: messageId } : requestedAnchor ? { ledger_anchor: requestedAnchor } : {}) },
      `home-link-${uuid.v4()}`).then(raw => {
      if (!current) return;
      const reply = raw as Record<string, unknown> | null;
      const ledgerAnchor = decodeThreadTimelineKey(reply?.ledger_anchor);
      if (reply?.type !== type + '.ok' || reply.stream_id !== ASSISTANT_STREAM_ID
          || reply.source_thread_id !== threadId || messageId !== undefined && reply.message_id !== messageId
          || requestedAnchor && JSON.stringify(requestedAnchor) !== JSON.stringify(ledgerAnchor)) {
        setOrdinary(true);
        return;
      }
      const anchor = typeof reply.message_id === 'string' ? reply.message_id : messageId;
      router.replace({ pathname: '/(tabs)/assistant', params: {
        ...(anchor ? { homeMessageId: anchor } : {}),
        ...(reply.earlier_history === true ? { homeHistorySource: threadId,
          ...(ledgerAnchor ? { homeHistoryAnchor: JSON.stringify(ledgerAnchor) } : {}) } : {}),
      } });
    }).catch(() => { if (current) setOrdinary(true); });
    return () => { current = false; };
  }, [ledgerParam, messageId, router, stamp, supported, threadId, transport.ready]);
  const resolving = scope === undefined || !!(supported && threadId && !ordinary);
  // Supply a native pop destination only for a cold link. Preserve the link's
  // key and never reconstruct a stack that already has a caller.
  useEffect(() => {
    if (resolving) return;
    const state = navigation.getState();
    if (state?.routes.length !== 1 || state.routes[0].name !== 'pentacle/thread/[threadId]') return;
    const { key, name, path, params } = state.routes[0];
    navigation.reset({ index: 1, routes: [
      { name: '(tabs)', state: { routes: [{ name: 'threads' }] } },
      { key, name, path, params },
    ] });
  }, [navigation, resolving]);
  if (resolving) return source ? <ThreadOpening id={source} title={heldThreadTitle(transport, supported === true, source)}
    // A cold link has no caller to go back to yet.
    onBack={() => navigation.canGoBack() ? navigation.goBack() : router.replace('/(tabs)/threads')} /> : null;
  return <ThreadsScreen initialThreadId={threadId} onLeaveLink={leaveLink} onBack={navigation.goBack} />;
}
