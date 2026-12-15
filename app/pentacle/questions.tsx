import VoiceRecordingOverlay from '../../src/components/voice/VoiceRecordingOverlay';
import { useIsFocused } from '@react-navigation/native';
import React from 'react';
import { Stack, useLocalSearchParams, useNavigation } from 'expo-router';
import { View } from 'react-native';

import { QuestionsScreen } from '../../src/components/questions';
import type { RemovalGuardNavigation } from '../../src/components/questions/voice/useVoiceAnswers';
import { themedStyles } from '../../constants/themes';

// /pentacle/questions — the assistant-first Questions overlay (docs/assistant_home_contracts.md § Routes).
// The route hands its navigation to the screen so a live voice take guards its own removal
// (iOS swipe-dismiss of the transparentModal).
export default function QuestionsRoute() {
  const params = useLocalSearchParams<{ notificationId?: string | string[]; item?: string | string[] }>();
  const navigation = useNavigation();
  const focused = useIsFocused();
  const raw = Array.isArray(params.notificationId) ? params.notificationId[0] : params.notificationId;
  // The page within that notification: its item index, as the Dashboards tab's review tiles pass it.
  const rawItem = Array.isArray(params.item) ? params.item[0] : params.item;
  const item = rawItem && /^\d{1,3}$/.test(rawItem) ? Number(rawItem) : undefined;
  return (
    <>
      <Stack.Screen options={{ presentation: 'transparentModal', animation: 'fade' }} />
      <View accessibilityViewIsModal={focused} style={styles.host}>
        {/* Keep the screen's own modal view below a real native parent, so it
            cannot exclude the shared controls from this inclusive modal host. */}
        <View collapsable={false} style={styles.host}>
          <QuestionsScreen notificationId={raw || undefined} item={item} navigation={navigation as unknown as RemovalGuardNavigation} />
        </View>
        <VoiceRecordingOverlay visible={focused} priority={1} hostName="questions" />
      </View>
    </>
  );
}

const styles = themedStyles(() => ({ host: { flex: 1 } }));
