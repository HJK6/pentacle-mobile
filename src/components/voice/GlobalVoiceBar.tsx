import React, { useMemo, useRef, useState } from 'react';
import { Alert, PanResponder, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Fonts, Tokens } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';
import { ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';
import { clearVoiceFailureNotice, clearVoiceReceipt, clampVoiceDy, setVoiceBarDy, useVoicePresentation, voiceKeyboardBottom } from '../../services/voicePresentation';
import { discardVoiceTake, sendVoiceTake, voiceRecorder } from '../../services/voiceRecordingEngine';
import { formatDuration } from '../../services/voiceRecording';
import { performChatOpenNavigation } from '../../services/chatOpenNavigation';
import { OPENING_VOICE_ID } from '../../services/voiceTakeStore';
import { openExistingThread } from '../../services/threadNavigation';
import RecordingStrip from './RecordingStrip';
import SendingIndicator from '../SendingIndicator';
import { discardRetainedVoiceTake, VoiceControlButton } from './VoiceTakeControls';
import { DiscardGlyph, MicGlyph, VoiceCheckGlyph, VoiceRecordFace, VoiceSendGlyph, VoiceSpinner } from './VoiceGlyphs';

// One send grammar with the message rows (operator, 2026-11-15): SENDING, SENT, FAILED SENDING.
const labels = { unsent: 'UNSENT', queued: 'SENDING', uploading: 'SENDING', transcribing: 'SENDING', server_owned: 'SENDING', checking: 'SENDING', failed: 'FAILED SENDING', auth_needed: 'FAILED SENDING', origin_unavailable: 'FAILED SENDING', not_landed: 'FAILED SENDING' };
const run = (work: () => Promise<unknown>) => { void work().catch(error => Alert.alert('Voice recording', error instanceof Error ? error.message : 'Could not update recording.')); };
/** Geometry-only projection. Capture, durable queue and dispatch remain their existing owners. */
export default function GlobalVoiceBar({ anchored = false, docked = false, surfaceId, onReturn, bottom, top }: {
  anchored?: boolean; docked?: boolean; surfaceId?: string; onReturn?: () => void; bottom?: number; top?: number;
}) {
  const value = useVoicePresentation();
  const { recording, take, receipt } = value;
  const insets = useSafeAreaInsets(); const dimensions = useWindowDimensions(); const router = useRouter();
  const id = recording?.recordingId ?? take?.recordingId ?? receipt?.recordingId ?? '';
  const defaultBottom = (value.host?.priority ?? 0) > 0 ? 24 : 64 + Math.max(insets.bottom, 22);
  const keyboardBottom = anchored ? 0 : voiceKeyboardBottom(value.keyboardFrame, dimensions.height);
  // Frame overlap already includes the home inset; take the max, never add it again.
  const base = Math.max(insets.bottom, bottom ?? value.surface?.bottom ?? defaultBottom, keyboardBottom);
  const minimum = Math.max(insets.bottom, value.surface?.bottom ?? defaultBottom, keyboardBottom);
  const bounds = { base, minBottom: minimum, top: top ?? value.surface?.top ?? insets.top + 76, height: dimensions.height };
  const dy = clampVoiceDy(value.recordingId === id ? value.dy : 0, bounds);
  const drag = useRef({ id, dy, bounds, origin: dy }); drag.current = { ...drag.current, id, dy, bounds };
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dy) > 3 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    onPanResponderGrant: () => { drag.current.origin = drag.current.dy; },
    onPanResponderMove: (_event, gesture) => { const current = drag.current; setVoiceBarDy(current.id, clampVoiceDy(current.origin - gesture.dy, current.bounds)); },
    onPanResponderTerminationRequest: () => true,
  }), []);
  if (!value.visible || value.suppressBar || (anchored ? !value.anchored || value.surface?.id !== surfaceId : value.anchored)) return null;
  const target = recording ?? take;
  const isRecording = recording?.status === 'recording';
  const interrupted = recording?.status === 'paused';
  const failed = value.failureNotice;
  const canSend = !!recording && !['starting','stopping'].includes(recording.status)
    || take?.status === 'unsent' && take.sendRequestedAt == null;
  const canDiscard = !!recording && recording.status !== 'stopping'
    || take?.status === 'unsent' && take.sendRequestedAt == null;
  const discard = () => take ? discardRetainedVoiceTake(take) : run(() => discardVoiceTake(id));
  const tone = interrupted || failed ? Tokens.palette.amber : Tokens.palette.green;
  const originLabel = recording?.originLabel || take?.draft?.originLabel || receipt?.originLabel || '';
  const stateLabel = recording
    ? recording.error || (recording.status === 'starting' ? 'STARTING…' : recording.status === 'stopping' ? 'SAVING…' : interrupted ? `INTERRUPTED · ${formatDuration(recording.durationS)} KEPT` : `UNSENT · ${formatDuration(recording.durationS)} KEPT`)
    : take ? failed ? 'FAILED SENDING' : `${labels[take.status]}${take.status === 'unsent' ? ` · ${formatDuration(take.durationS)} KEPT` : ''}` : `SENT TO ${originLabel.toUpperCase()}`;
  const busy = !!recording && ['starting','stopping'].includes(recording.status);
  const sending = !recording && !!take && !failed && take.status !== 'unsent';
  const open = (destination: { streamId: string; threadId?: string }) => {
    onReturn?.();
    if (destination.streamId === OPENING_VOICE_ID) router.push('/(tabs)/threads');
    else if (destination.threadId) openExistingThread(destination.threadId, router.push);
    else performChatOpenNavigation(destination.streamId, router as unknown as Parameters<typeof performChatOpenNavigation>[1]);
  };
  const status = <View style={styles.status}>{receipt && !target ? <VoiceCheckGlyph /> : sending ? <SendingIndicator /> : busy ? <VoiceSpinner size={12} color={tone} /> : null}<View style={styles.stateCopy}>{interrupted ? <Text numberOfLines={1} style={styles.origin}>{originLabel}</Text> : null}<Text numberOfLines={1} style={[styles.state, { color: tone }]}>{stateLabel}</Text></View></View>;
  const action = failed && take ? <Pressable accessibilityRole="button" accessibilityLabel="Go to chat" testID="voice-go-to-chat"
        onPress={() => { clearVoiceFailureNotice(take.recordingId); open(take); }} style={styles.view}><Text style={styles.viewText}>Go to chat</Text></Pressable>
        : (interrupted || !recording && (take || receipt)) ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: false }} accessibilityLabel={interrupted ? 'Return to original chat' : receipt ? 'View sent recording' : 'View voice message'} onPress={() => { if (receipt) clearVoiceReceipt(receipt.recordingId); open((recording ?? take ?? receipt)!); }} style={styles.view}><Text style={styles.viewText}>View</Text></Pressable> : null;
  const resume = interrupted ? <VoiceControlButton label="Resume recording" disabled={recording.pauseReason === 'origin'} onPress={() => run(() => voiceRecorder.resume())}>Resume</VoiceControlButton> : null;
  return <VoiceBar anchored={anchored} docked={docked} bottom={base + dy} pan={pan}
    tone={tone} status={status} action={action} resume={resume}
    waveform={isRecording ? {displayLevels: recording.displayLevels, sampleCount: recording.levels.length,
      durationS: recording.durationS, destinationLabel: recording.streamId !== ASSISTANT_STREAM_ID ? originLabel : undefined} : undefined}
    onDiscard={canDiscard ? discard : undefined} onSend={canSend ? () => run(() => sendVoiceTake(id)) : undefined} />;
}

/** The capture owner supplies actions. The same bar occupies both chat composer slots. */
export function VoiceBar({ anchored, docked, bottom, pan, tone = Tokens.palette.green, waveform,
  status, action, resume, onDiscard, onSend }: {
  anchored: boolean;
  docked?: boolean;
  bottom?: number;
  pan?: ReturnType<typeof PanResponder.create>;
  tone?: string;
  waveform?: Pick<React.ComponentProps<typeof RecordingStrip>, 'displayLevels' | 'sampleCount' | 'durationS' | 'destinationLabel'>;
  status?: React.ReactNode;
  action?: React.ReactNode;
  resume?: React.ReactNode;
  onDiscard?: () => void;
  onSend?: () => void;
}) {
  const dimensions = useWindowDimensions();
  const [width, setWidth] = useState(Math.max(1, dimensions.width - 84));
  const fieldBorder = { borderColor: `${tone}66` };
  const content = waveform ? <RecordingStrip {...waveform} onDiscard={onDiscard ?? (() => {})}
    showDiscard={false} testID="voice-recording-strip" /> : status;
  return <View pointerEvents="box-none" testID="global-voice-bar" accessibilityLabel={anchored ? 'Voice recording in chat' : 'Floating voice recording'}
    style={[styles.bar, anchored ? styles.anchored : { position: 'absolute', left: 16, right: 16, bottom }, docked && styles.docked]}>
    <View testID={anchored && !docked ? 'composer-capsule' : 'global-voice-field'} style={[styles.field, fieldBorder]} onLayout={event => setWidth(Math.max(1, event.nativeEvent.layout.width))}>
      <Svg pointerEvents="none" width={width} height={44} style={StyleSheet.absoluteFill}>
        <Path d={`M.5 .5H${width - 10}L${width - .5} 10V43.5H10L.5 34Z`} fill={Tokens.palette.voiceBarFill} />
        <Path d={`M.5 .5H${width - 10}L${width - .5} 10V43.5H10L.5 34Z`} fill={`${tone}12`} stroke={fieldBorder.borderColor} strokeWidth={1} />
      </Svg>
      {onDiscard ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: false }} accessibilityLabel="Discard recording" testID="voice-recording-strip-discard" onPress={onDiscard} style={styles.discard}><DiscardGlyph /></Pressable> : null}
      <View {...(!anchored ? pan?.panHandlers : {})} testID={!anchored ? 'voice-bar-drag-region' : undefined} style={styles.drag}>{content}</View>
      {action}
    </View>
    {resume}
    {onSend ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: false }} accessibilityLabel={waveform ? 'Stop and send' : 'Send recording'}
      testID={anchored && !docked ? 'composer-mic-button' : 'global-voice-send'} onPress={onSend}
      style={[styles.circle, { borderColor: tone, backgroundColor: tone }]}>
      {waveform ? <VoiceRecordFace recording size={44} /> : <VoiceSendGlyph />}
    </Pressable> : docked ? null : <View style={[styles.circle, { borderColor: `${Tokens.palette.green}55`, backgroundColor: `${Tokens.palette.green}14` }]}><MicGlyph color={Tokens.palette.green} /></View>}
  </View>;
}
const styles = themedStyles(() => ({
  bar: { zIndex: 10000, flexDirection: 'row', alignItems: 'center', gap: 8, shadowColor: Tokens.palette.shadow, shadowOpacity: 0.65, shadowRadius: 18, shadowOffset: { width: 0, height: 6 }, elevation: 10 },
  anchored: { width: '100%', height: 44 },
  docked: { zIndex: 0, elevation: 0, shadowOpacity: 0 },
  field: { flex: 1, minWidth: 0, height: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 },
  drag: { flex: 1, minWidth: 0, height: 44, justifyContent: 'center' },
  discard: { minWidth: 44, minHeight: 44, marginHorizontal: -15, justifyContent: 'center', alignItems: 'center' },
  status: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  stateCopy: { flex: 1, justifyContent: 'center' },
  origin: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 12 },
  state: { minWidth: 0, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 12, letterSpacing: 1, fontVariant: ['tabular-nums'] },
  circle: { width: 44, height: 44, minWidth: 44, minHeight: 44, borderRadius: 22, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  view: { minWidth: 44, minHeight: 44, marginRight: -10, alignItems: 'center', justifyContent: 'center' },
  viewText: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 14 },
}));
