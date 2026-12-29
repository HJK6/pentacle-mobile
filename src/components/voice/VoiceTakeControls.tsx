import React from 'react';
import { Alert, Pressable, Text } from 'react-native';
import { Fonts, Tokens } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';
import { discardVoiceTake } from '../../services/voiceRecordingEngine';
import type { VoiceTake } from '../../services/voiceDelivery';

const run = (work: () => Promise<unknown>) => { void work().catch(error => Alert.alert('Pentacle', error instanceof Error ? error.message : 'Could not update the recording.')); };
export function VoiceControlButton({ label, children, onPress, disabled, testID }: { label: string; children: string; onPress(): void; disabled?: boolean; testID?: string }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} testID={testID} style={[styles.button, disabled && styles.disabled]}><Text style={styles.action}>{children}</Text></Pressable>;
}
/**
 * Discard a take without asking. A live server mandate is cancelled through the daemon (nothing
 * more to do while the transport is down or the send is already in flight); a negative receipt
 * permits returning the words. The store protects any unconfirmed typed dispatch.
 */
export function discardRetainedVoiceTake(take: VoiceTake) {
  const id = take.recordingId;
  if (take.manifest.serverMandate && !take.manifest.serverMandateFailed) {
    if (require('../../services/pentacleStream').voiceTransportSnapshot().ready) run(() => discardVoiceTake(id));
  } else if (take.manifest.dispatchIntent && take.status !== 'not_landed') {
    run(() => discardVoiceTake(id, { removeLocalCopy: true }));
  } else run(() => discardVoiceTake(id));
}
const styles = themedStyles(() => ({
  button: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 9 },
  action: { color: Tokens.palette.green, fontFamily: Fonts.rajdhani.bold, fontSize: 14 }, disabled: { opacity: 0.45 },
}));
