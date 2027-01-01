import { withTabScreen, useTabInsets } from '../../src/components/TabScreen';
import { useVoiceSurface } from '../../src/services/voicePresentation';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { Tokens } from '@/constants/Colors';
import { themedStyles } from '@/constants/themes';
import { peekEventsForStream } from 'pentacle-chat-core';
import Starfield from '../../src/components/Starfield';
import StatusSurface from '../../src/components/status/StatusSurface';
import { selectOpenLanes, selectStatusUpdates } from '../../src/components/status/statusSelectors';
import { ASSISTANT_STREAM_ID } from '../../src/services/assistantIdentity';
import {
  getPentacleStreamState, holdPentacleChatRows, listNotifications, NOTIFICATION_BACKFILL_LIMIT, registerFocusedPentacleStream, requestStreamEvents, selectStreamEventsLoadState,
  selectStreamSlice, usePentacleStreamSelectorWhen,
} from '../../src/services/pentacleStream';
import { performChatOpenNavigation } from '../../src/services/chatOpenNavigation';
import { logFocusedTab } from '../../src/services/mobileTabsTelemetry';

// What one demand reads. On a weak connection a log without an early status must not pull in the whole chat.
const PAGES_PER_DEMAND = 3;

function UpdatesScreen() {
  const isFocused = useIsFocused();
  const insets = useTabInsets();
  const router = useRouter();
  const state = usePentacleStreamSelectorWhen(isFocused, (snapshot) => snapshot);
  const updates = useMemo(() => selectStatusUpdates(state), [state]);
  const lanes = useMemo(() => selectOpenLanes(state), [state]);
  const [now, setNow] = useState(Date.now);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [showLog, setShowLog] = useState(false);
  useVoiceSurface({ page_id: showLog ? 'updates' : 'status', title: showLog ? 'Update log' : 'Status' }, isFocused, { priority: 0, bottom: 47 + Math.max(insets.bottom, 22) + 17, top: insets.voiceTop });
  const logActive = useRef(false);
  logActive.current = isFocused && state.connected && showLog;
  useEffect(() => () => { logActive.current = false; }, []);
  const olderInFlight = useRef(false);
  const pendingHistoryDemand = useRef(false);
  if (!logActive.current) pendingHistoryDemand.current = false;
  // Once a demand ends without a status, only the button goes on, also after a reconnect.
  const [earlier, setEarlier] = useState<'loading' | 'offered'>();
  const asked = useRef(false);
  useEffect(() => { if (!showLog) { asked.current = false; setEarlier(undefined); } }, [showLog]);
  const hasOlderHistoryPage = usePentacleStreamSelectorWhen(isFocused, (snapshot) =>
    selectStreamSlice(snapshot, ASSISTANT_STREAM_ID, { visibleCount: 0, includeDraft: false }).hasOlderHistoryPage);
  const historyLoad = usePentacleStreamSelectorWhen(isFocused, (snapshot) => selectStreamEventsLoadState(snapshot, ASSISTANT_STREAM_ID));

  useEffect(() => {
    if (!isFocused) return;
    logFocusedTab('updates');
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    const release = registerFocusedPentacleStream(ASSISTANT_STREAM_ID);
    return () => { clearInterval(timer); release(); };
  }, [isFocused]);

  // A reader of the front desk's older rows: none of them leaves while this is in front.
  useEffect(() => (isFocused ? holdPentacleChatRows?.(ASSISTANT_STREAM_ID) : undefined), [isFocused]);

  useEffect(() => {
    if (isFocused && state.connected) {
      void listNotifications({ limit: NOTIFICATION_BACKFILL_LIMIT }).catch(() => undefined);
    }
  }, [isFocused, state.connected]);

  // One revalidation on each focused connection; the existing transport coalesces
  // in-flight requests and owns retained history. Clock ticks never trigger I/O.
  const fresh = useRef(historyLoad.fresh);
  fresh.current = historyLoad.fresh;
  useEffect(() => {
    if (!isFocused || !state.connected || fresh.current) {
      setLoading(false);
      if (fresh.current) setError(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(false);
    void requestStreamEvents(ASSISTANT_STREAM_ID, 300, { purpose: 'mount-fetch' })
      .catch(() => { if (!cancelled) setError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [isFocused, state.connected]);

  const loadEarlier = useCallback(async (again = false) => {
    if (!logActive.current || olderInFlight.current || (earlier && !again)) return;
    if (loading) { pendingHistoryDemand.current = true; return; }
    pendingHistoryDemand.current = false;
    if (!hasOlderHistoryPage) return;
    olderInFlight.current = true;
    asked.current = true;
    if (again) setEarlier('loading');
    let found = false;
    let oldest = Math.min(...peekEventsForStream(getPentacleStreamState(), ASSISTANT_STREAM_ID)
      .map((event) => event.daemon_seq).filter(Number.isFinite));
    try {
      // A filtered-out page leaves the list height unchanged, so onEndReached
      // will not fire again. Continue this one demand until a status is found.
      for (let pages = 0; pages < PAGES_PER_DEMAND; pages++) {
        const page = await requestStreamEvents(ASSISTANT_STREAM_ID, 300, { purpose: 'older-page' });
        if (logActive.current) setError(false);
        found = page.some((event) => event.publish_kind === 'status');
        if (!logActive.current || found) break;
        const nextOldest = Math.min(...page.map((event) => event.daemon_seq));
        if (!Number.isFinite(nextOldest) || nextOldest >= oldest) break;
        oldest = nextOldest;
        if (!selectStreamSlice(getPentacleStreamState(), ASSISTANT_STREAM_ID).hasOlderHistoryPage) break;
      }
    } catch {
      if (logActive.current) setError(true);
    } finally {
      olderInFlight.current = false;
      setEarlier(found ? undefined : 'offered');
    }
  }, [hasOlderHistoryPage, loading, earlier]);

  useEffect(() => {
    if (showLog && !loading && !error && ((updates.length === 0 && !asked.current) || pendingHistoryDemand.current)) void loadEarlier();
  }, [showLog, loading, error, updates.length, loadEarlier]);

  const openSession = useCallback((streamId: string) => {
    performChatOpenNavigation(streamId, router);
  }, [router]);

  return <View style={styles.container}>
    <Starfield />
    <StatusSurface updates={updates} lanes={lanes} now={now}
      working={state.sessions.find((session) => session.stream_id === ASSISTANT_STREAM_ID)?.working === true}
      top={0} bottom={Math.max(insets.bottom, 18) + 92}
      showLog={showLog} onShowLog={setShowLog} loading={loading} error={error} onOpen={openSession} onLoadEarlier={loadEarlier}
      earlier={hasOlderHistoryPage ? earlier : undefined} />
  </View>;
}

const styles = themedStyles(() => ({
  container: { flex: 1, backgroundColor: Tokens.palette.ink, position: 'relative' },
}));

export default withTabScreen(UpdatesScreen);
