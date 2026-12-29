import React, { useContext, useRef, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { Fonts, Tokens } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';
import { voiceDelivery, type VoiceTake } from '../../services/voiceDelivery';
import { discardVoiceTake, sendVoiceTake } from '../../services/voiceRecordingEngine';
import { formatDuration } from '../../services/voiceRecording';
import { clearVoiceSendRetry, markVoiceSendRetry, useVoiceSendTime, voiceSendNeedsAttention } from '../../services/voiceSendStatus';
import { SendFailedRow, SendingRow } from '../SendStatusRow';
import { ChatConfirmed } from '../chat/ChatConfirmed';
import { discardRetainedVoiceTake, VoiceControlButton } from './VoiceTakeControls';
import VoiceBubble from './VoiceBubble';

/**
 * Try server cancellation first. A failed draft return must reach the row's
 * error handler. Only the store can decide whether local removal is safe.
 */
export async function removeVoiceMessage(take: VoiceTake) {
  const id = take.recordingId;
  if (take.manifest.serverMandate && !take.manifest.serverMandateFailed) {
    if (require('../../services/pentacleStream').voiceTransportSnapshot().ready) {
      await discardVoiceTake(id);
    }
    if (!voiceDelivery.snapshot().takes.some(current => current.recordingId === id)) return;
    await discardVoiceTake(id, { removeLocalCopy: true });
  } else if (take.manifest.dispatchIntent && take.status !== 'not_landed') {
    await discardVoiceTake(id, { removeLocalCopy: true });
  } else {
    await discardVoiceTake(id);
  }
  const kept = voiceDelivery.snapshot().takes.find(current => current.recordingId === id)?.manifest;
  if (kept?.draft?.textPrefix || kept?.dispatchPrefix)
    Alert.alert('Voice message', 'Not removed yet. Delivery is not confirmed.');
}

/** The take owns recovery even after the transcript has replaced the waveform. */
export default function VoiceMessageStatus({ take, answerCount = 0, accent, showWave = true }: {
  take: VoiceTake; answerCount?: number; accent?: string; showWave?: boolean;
}) {
  const now = useVoiceSendTime([take]);
  const failed = take.status !== 'unsent' && voiceSendNeedsAttention(take, now);
  const serverOwned = !!take.manifest.serverMandate && !take.manifest.serverMandateFailed;
  const uncertain = take.status !== 'not_landed' && take.status !== 'failed' && (!!take.manifest.dispatchIntent
    || !!take.manifest.threadDestination && take.status === 'checking'
    || serverOwned && ['server_owned', 'checking'].includes(take.status));
  const canReplay = uncertain && take.receiptAbsent && !serverOwned;
  const confirmed = useContext(ChatConfirmed);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [, refresh] = useState(0);
  const run = async (work: () => Promise<unknown>, onError?: () => void) => {
    if (pending.current) return;
    pending.current = true; setBusy(true);
    try { await work(); }
    catch (error) { onError?.(); Alert.alert('Voice message', error instanceof Error ? error.message : 'Could not update the message.'); }
    finally { pending.current = false; setBusy(false); }
  };
  // One symbol, the safe command for the state: exact replay after proven absence,
  // lookup while delivery is unconfirmed or server-owned, otherwise a retry.
  const retry = () => {
    const id = take.recordingId;
    markVoiceSendRetry(id); refresh(value => value + 1);
    void run(() => canReplay ? voiceDelivery.sendAgain(id) : uncertain ? voiceDelivery.checkAgain(id) : voiceDelivery.retry(id),
      () => clearVoiceSendRetry(id));
  };
  const extras = [
    answerCount > 0 ? `ANSWERS ${answerCount} QUESTION${answerCount === 1 ? '' : 'S'}` : null,
    take.interrupted ? `INTERRUPTED AT ${formatDuration(take.durationS)}` : null,
  ].filter(Boolean) as string[];
  return <View testID="voice-transcription-status" style={styles.container}>
    {extras.length ? <View style={styles.caption}>{extras.map(text =>
      <Text key={text} testID={text.startsWith('ANSWERS') ? 'voice-answers-label' : undefined} style={styles.text}>{text}</Text>)}</View> : null}
    {take.manifest.origin?.registration && take.error ? <Text accessibilityRole="alert" style={styles.text}>{take.error}</Text> : null}
    {showWave ? <VoiceBubble levels={take.levels} durationS={take.durationS} failed={failed} /> : null}
    {take.status === 'unsent' ? <View style={styles.actions}>
      <Text style={styles.text}>UNSENT</Text>
      {confirmed && <><VoiceControlButton label="Send voice message" disabled={busy} onPress={() => { void run(() => sendVoiceTake(take.recordingId)); }}>Send</VoiceControlButton>
      <VoiceControlButton label="Discard voice message" testID="voice-transcription-discard" disabled={busy}
        onPress={() => discardRetainedVoiceTake(take)}>Discard</VoiceControlButton></>}
    </View>
      : failed ? <SendFailedRow testID="voice-send-failed" retryTestID="voice-send-retry" discardTestID="voice-send-discard"
        accent={accent} retryDisabled={busy} onRetry={confirmed ? retry : undefined} onDiscard={confirmed ? () => { void run(() => removeVoiceMessage(take)); } : undefined} />
      // Operator, 2026-11-15: "Uploading" while the audio uploads, then "Sending".
      : <SendingRow testID="voice-send-sending" label={take.status === 'uploading' ? 'Uploading' : 'Sending'} />}
  </View>;
}

const styles = themedStyles(() => ({
  container: { alignSelf: 'flex-end', alignItems: 'flex-end', maxWidth: '100%' },
  caption: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 6, marginBottom: 4 },
  text: { color: Tokens.palette.dim, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 10 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center' },
}));
