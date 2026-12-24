import { useVoiceSurface } from '../../services/voicePresentation';
import VoiceRecordingOverlay from '../voice/VoiceRecordingOverlay';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TOP_INSET, Tokens } from '@/constants/Colors';
import { themedStyles } from '@/constants/themes';
import { peekEventsForStream } from 'pentacle-chat-core';
import Starfield from '../Starfield';
import StatusSurface from '../status/StatusSurface';
import { selectOpenLanes, selectStatusUpdates } from '../status/statusSelectors';
import { ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';
import {
  getPentacleStreamState, olderReadRoomIn, requestStreamEvents, selectStreamEventsLoadState,
  selectStreamSlice, usePentacleStreamSelectorWhen, voiceTransportSnapshot,
} from '../../services/pentacleStream';
import { performChatOpenNavigation } from '../../services/chatOpenNavigation';


// One Status demand reads at most this many older pages of 300: a sparse log stops there instead of walking the
// whole history, and the next demand reads that many more.
const STATUS_OLDER_PAGES = 3;

// Preserve the Updates history wiring while composing the locked surface in a modal.
export default function AssistantStatusOverlay({ onClose }: { onClose(): void }) {
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.timing(rise, { toValue: 1, duration: 250, easing: Easing.out(Easing.ease), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [rise]);
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const state = usePentacleStreamSelectorWhen(isFocused, (snapshot) => snapshot);
  const updates = useMemo(() => selectStatusUpdates(state), [state]);
  const lanes = useMemo(() => selectOpenLanes(state), [state]);
  const [now, setNow] = useState(Date.now);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [showLog, setShowLog] = useState(false);
  useVoiceSurface({ page_id: showLog ? 'updates' : 'status', title: showLog ? 'Update log' : 'Status' }, isFocused, { priority: 2, bottom: Math.max(insets.bottom, 14) + 10, top: Math.max(insets.top, TOP_INSET) + 72 });
  const logActive = useRef(false);
  // One token per opening of the log: closing it, a blur or a drop ends that opening and its demands.
  const opening = useRef({});
  const active = isFocused && state.connected && showLog;
  if (logActive.current && !active) opening.current = {};
  logActive.current = active;
  useEffect(() => () => { logActive.current = false; opening.current = {}; }, []);
  // The running demand: its opening and connection, and whether its page is on the wire. Only it clears itself,
  // and only a current one with a page on the wire blocks another; one waiting for room is superseded.
  const olderInFlight = useRef<{ opening: object; connection: number; onWire: boolean } | null>(null);
  const pendingHistoryDemand = useRef(false);
  // The user gesture of the latest demand.
  const startedBy = useRef<object | undefined>(undefined);
  if (!logActive.current) pendingHistoryDemand.current = false;
  const hasOlderHistoryPage = usePentacleStreamSelectorWhen(isFocused, (snapshot) =>
    selectStreamSlice(snapshot, ASSISTANT_STREAM_ID, { visibleCount: 0, includeDraft: false }).hasOlderHistoryPage);
  const historyLoad = usePentacleStreamSelectorWhen(isFocused, (snapshot) => selectStreamEventsLoadState(snapshot, ASSISTANT_STREAM_ID));

  useEffect(() => {
    if (!isFocused) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    // The embedded SessionScreen owns the singleton focused-stream registration.
    return () => clearInterval(timer);
  }, [isFocused]);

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

  const loadEarlier = useCallback(async (gesture?: object) => {
    // A gesture whose demand has started starts no other: its further end callbacks are the same pull.
    if (gesture && gesture === startedBy.current) return;
    const running = olderInFlight.current;
    if (!logActive.current || (running && running.onWire && running.opening === opening.current &&
        running.connection === voiceTransportSnapshot().socketGeneration)) return;
    if (loading) { pendingHistoryDemand.current = true; return; }
    pendingHistoryDemand.current = false;
    if (!hasOlderHistoryPage) return;
    const demand = { opening: opening.current, connection: voiceTransportSnapshot().socketGeneration, onWire: false };
    const current = () => logActive.current && olderInFlight.current === demand && opening.current === demand.opening &&
      voiceTransportSnapshot().socketGeneration === demand.connection;
    if (gesture) startedBy.current = gesture;
    olderInFlight.current = demand;
    let oldest = Math.min(...peekEventsForStream(getPentacleStreamState(), ASSISTANT_STREAM_ID)
      .map((event) => event.daemon_seq).filter(Number.isFinite));
    try {
      // A filtered-out page leaves the list height unchanged, so onEndReached
      // will not fire again. Continue this one demand until a status is found,
      // for at most STATUS_OLDER_PAGES pages. An empty page ends it: the start
      // of history, or the service's limit on older reads, which only pauses
      // paging; the next demand can read again.
      let pages = 0;
      do {
        // The first page is the demand's own. A further page waits for room under the service's six older reads
        // a minute; closing the log, a blur or a connection change ends the wait.
        for (let wait = pages ? olderReadRoomIn(ASSISTANT_STREAM_ID) : 0; wait > 0; wait = olderReadRoomIn(ASSISTANT_STREAM_ID)) {
          await new Promise(resolve => setTimeout(resolve, Math.min(wait, 1000)));
          if (!current()) return;
        }
        demand.onWire = true;
        const page = await requestStreamEvents(ASSISTANT_STREAM_ID, 300, { purpose: 'older-page' })
          .finally(() => { demand.onWire = false; });
        pages += 1;
        if (!current() || page.some((event) => event.publish_kind === 'status')) break;
        const nextOldest = Math.min(...page.map((event) => event.daemon_seq));
        if (!Number.isFinite(nextOldest) || nextOldest >= oldest) break;
        oldest = nextOldest;
      } while (pages < STATUS_OLDER_PAGES && selectStreamSlice(getPentacleStreamState(), ASSISTANT_STREAM_ID).hasOlderHistoryPage);
    } catch {
      if (current()) setError(true);
    } finally {
      if (olderInFlight.current === demand) olderInFlight.current = null;
    }
  }, [hasOlderHistoryPage, loading]);

  // An empty log asks once per opening; a reconnect does not start a walk by itself.
  const openedEmpty = useRef(false);
  useEffect(() => {
    if (!showLog) { openedEmpty.current = false; return; }
    if (loading || error) return;
    if (pendingHistoryDemand.current || (updates.length === 0 && !openedEmpty.current)) {
      openedEmpty.current = true;
      void loadEarlier();
    }
  }, [showLog, loading, error, updates.length, loadEarlier]);

  const openSession = useCallback((streamId: string) => {
    performChatOpenNavigation(streamId, router, onClose);
  }, [router, onClose]);

  return <Modal visible presentationStyle="fullScreen" animationType="none" onRequestClose={onClose}>
    <View style={styles.container}>
    <Animated.View testID="assistant-status-overlay" style={[styles.container, {
      opacity: rise, transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) }],
    }]}>
    <Starfield />
    <StatusSurface updates={updates} lanes={lanes} now={now}
      working={state.sessions.find((session) => session.stream_id === ASSISTANT_STREAM_ID)?.working === true}
      top={Math.max(insets.top, TOP_INSET)} bottom={Math.max(insets.bottom, 18)}
      showLog={showLog} onShowLog={setShowLog} loading={loading} error={error} onOpen={openSession} onLoadEarlier={loadEarlier} onEndGesture={loadEarlier} />
    <Pressable accessibilityRole="button" accessibilityLabel="Close status" onPress={onClose}
      style={[styles.close, { top: Math.max(insets.top, TOP_INSET) }]}><Text style={styles.closeText}>✕</Text></Pressable>
    </Animated.View>
    </View>
  <VoiceRecordingOverlay visible={true} priority={2} onReturn={onClose} hostName="assistant-status" />
    </Modal>;
}

const styles = themedStyles(() => ({
  close: { position: 'absolute', right: 16, width: 34, height: 34, borderRadius: 17, borderWidth: 1,
    borderColor: Tokens.palette.line, backgroundColor: Tokens.palette.panel, alignItems: 'center', justifyContent: 'center' },
  closeText: { color: Tokens.palette.muted, fontSize: 18 },
  container: { flex: 1, backgroundColor: Tokens.palette.ink, position: 'relative' },
}));
