import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TOP_INSET, Tokens } from '@/constants/Colors';
import { themedStyles } from '@/constants/themes';
import Starfield from '../../src/components/Starfield';
import VoiceRecordingOverlay from '../../src/components/voice/VoiceRecordingOverlay';
import LanesOverlay from '../../src/components/lanes/LanesOverlay';
import { logFocusedTab } from '../../src/services/mobileTabsTelemetry';
import { selectAssistantIdentity } from '../../src/services/assistantIdentity';
import { laneUpdatesFor, useAccountScope, useLaneUpdatesConnection, usePentacleStreamSelectorWhen } from '../../src/services/pentacleStream';
import { selectLaneCardViewModels, selectLaneUpdates } from '../../src/services/workLanes';

export default function LanesRoute() {
  const router = useRouter();
  const close = useCallback(() => router.back(), [router]);
  const { lane, goal, spec } = useLocalSearchParams<{ lane?: string; goal?: string; spec?: string }>();
  const target = useMemo(() => lane ? { laneId: lane, goalId: goal, specId: spec } : undefined, [lane, goal, spec]);
  return <LanesOverview onClose={close} target={target} />;
}

export function LanesOverview({ onClose, target }: { onClose?(): void; target?: React.ComponentProps<typeof LanesOverlay>['target'] }) {
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const state = usePentacleStreamSelectorWhen(isFocused, snapshot => snapshot);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!isFocused) return;
    if (!onClose) logFocusedTab('atlas');
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [isFocused, onClose]);
  const lanes = useMemo(() => selectLaneCardViewModels(state, now), [state, now]);
  const updates = useMemo(() => selectLaneUpdates(state), [state]);
  const identity = selectAssistantIdentity(state);
  const connection = useLaneUpdatesConnection();
  // Read even while the tab is hidden: another account starts with fresh screens, and answers for the old one land nowhere.
  const account = useAccountScope();
  // Bound to that account, so the old screens' last marks and late answers cannot reach the new one.
  const feed = useMemo(() => laneUpdatesFor(account), [account]);
  return <View style={styles.root}>
    <Starfield />
    <LanesOverlay key={account} target={target} active={isFocused} lanes={lanes} inventory={state.workLanes} assistantName={identity.name} connected={state.connected} updates={updates} feedSupported={state.workLaneUpdatesSupported === true}
      feedConnection={process.env.EXPO_PUBLIC_SCREENSHOT_HARNESS === '1' ? undefined : connection}
      readUpdates={process.env.EXPO_PUBLIC_SCREENSHOT_HARNESS === '1' ? require('../../src/harness/workLaneUpdates').readScreenshotLaneUpdates : feed.read}
      markUpdates={process.env.EXPO_PUBLIC_SCREENSHOT_HARNESS === '1' ? require('../../src/harness/workLaneUpdates').markScreenshotLaneUpdates : feed.mark}
      readShow={process.env.EXPO_PUBLIC_SCREENSHOT_HARNESS === '1' ? require('../../src/harness/workLaneShows').readScreenshotWorkLaneShow : undefined}
      top={Math.max(insets.top, TOP_INSET)} bottom={onClose ? Math.max(insets.bottom, 18) : 47 + Math.max(insets.bottom, 22)} onChat={() => {}} onClose={onClose} />
    {onClose && <VoiceRecordingOverlay visible={isFocused} priority={1} hostName="lanes" />}
  </View>;
}
const styles = themedStyles(() => ({ root: { flex: 1, backgroundColor: Tokens.palette.ink } }));
