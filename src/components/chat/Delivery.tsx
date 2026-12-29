import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { threadIntentStatus, threadIntentDetail } from '../../services/threadTurnPresentation';
import { outboxStore, type ThreadIntentEntry, type OutboxText } from '../../services/outboxStore';
import { recoverThreadText, usePentacleStreamSelectorWhen, type ChatRegistration, type RetryInRecord } from '../../services/pentacleStream';
import Bevel from '../Bevel';

type Action = (entry: ThreadIntentEntry) => void;
export type Delivery = {
  source: {
    pending: {entry: ThreadIntentEntry; restored: boolean; canResume: boolean; canCheck: boolean; canRetry: boolean; matches: boolean}[];
    submitting?: readonly { requestId: string }[];
    threadTitle: string; linkedFrom?: string; busy: boolean;
  };
  actions: { resume: Action; checkStatus: Action; retry: Action; retryText?: RetryInRecord };
};

// These rows belong to a different chat, so the open transcript cannot draw them.
export function PriorChatTexts({threadId, destination}: {threadId: string; destination: ChatRegistration | RetryInRecord}) {
  const {palette} = useActiveTheme();
  const {entries} = React.useSyncExternalStore(outboxStore.subscribe, outboxStore.snapshot);
  const prior = entries.filter((entry): entry is OutboxText => entry.kind === 'text' && entry.registration?.threadId === threadId
    && (typeof destination === 'function' || entry.streamId !== destination.streamId || entry.registration.generation !== destination.generation));
  const rows = usePentacleStreamSelectorWhen(prior.length > 0, state => state.optimisticSends);
  const [failed, setFailed] = React.useState('');
  return <>{prior.map(entry => {
    const row = rows?.[entry.id];
    if (row && !['failed','queued','dispatched','indeterminate'].includes(row.status)) return null;
    const sending = row && row.status !== 'failed';
    const retry = entry.unsent && !entry.refusal?.landed;
    const check = () => {
      setFailed('');
      void recoverThreadText(entry, threadId, destination).catch(() => setFailed(entry.id));
    };
    return <View key={entry.id} style={[styles.recovery, {borderColor:palette.line}]}>
      <View style={styles.recoveryText}>
        <Text selectable style={[styles.recoveryTitle, {color:palette.text}]}>{String(entry.frame.text ?? '')}</Text>
        <Text style={[styles.recoveryDetail, {color:palette.dim}]}>{sending ? 'Sending' : failed === entry.id
          ? 'Could not send. Try again.' : retry ? 'Not sent' : 'Delivery unconfirmed'}</Text>
      </View>
      {!sending && <Pressable accessibilityRole="button" accessibilityLabel={retry ? 'Retry sending' : 'Check delivery'}
        onPress={check} style={styles.recoveryButton}>
        <Text style={[styles.recoveryButtonText, {color:palette.amber}]}>{retry ? 'Retry' : 'Check delivery'}</Text>
      </Pressable>}
    </View>;
  })}</>;
}

export function DeliveryControls({source, actions, navigate}: Delivery & {navigate?: (id: string) => void}) {
  const {palette} = useActiveTheme();
  const {pending, threadTitle, linkedFrom, busy} = source;
  const {resume, checkStatus, retry} = actions;
  const button = (label: string, title: string, onPress: () => void, disabled = false) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled}} disabled={disabled}
      onPress={onPress} style={{opacity: disabled ? 0.45 : 1}}>
      <Bevel cut={6} fill={palette.green} stroke={palette.green} contentStyle={styles.recoveryButton}>
        <Text style={[styles.recoveryButtonText, {color:palette.ink}]}>{title}</Text>
      </Bevel>
    </Pressable>
  );
  const counts = new Map<string, number>();
  for (const {entry} of pending) { const prefix = entry.intent.input.trim().replace(/\s+/g, ' ').slice(0, 64); counts.set(prefix, (counts.get(prefix) ?? 0) + 1); }
  // The transcript owns accepted messages. Only unresolved sends need recovery controls.
  const recovery = pending.map(({entry, restored, canResume, canCheck, canRetry, matches}) => {
    const prefix = entry.intent.input.trim().replace(/\s+/g, ' ').slice(0, 64);
    const excerpt = !prefix && entry.intent.attachments?.length ? 'Photo'
      : (counts.get(prefix) ?? 0) > 1 ? entry.intent.input : prefix;
    const legacyDraft = restored && entry.kind === 'thread_intent' && entry.intent.protocol !== 'composite_v2';
    const failedText = canRetry && !entry.state && !entry.intent.voice && !entry.intent.attachments && !!entry.intent.draftRevision;
    const title = failedText ? 'Failed' : legacyDraft ? 'Draft restored' : threadIntentStatus(entry);
    const detail = failedText ? '' : legacyDraft ? 'Unsent' : threadIntentDetail(entry, threadTitle);
    const description = <View style={styles.recoveryText}>
      <Text accessibilityRole="text" style={[styles.recoveryTitle, { color: palette.text }]}>{title}</Text>
      {detail || (pending.length > 1 && excerpt) ? <Text style={[styles.recoveryDetail, { color: palette.dim }]}>{[detail, pending.length > 1 ? excerpt : ''].filter(Boolean).join(' · ')}</Text> : null}
    </View>;
    return <View key={entry.intent.requestId} style={[styles.recovery, { borderColor: palette.line }]}>
      {description}
      {canResume && button(`Resume message “${excerpt}”`, 'Resume', () => resume(entry))}
      {canCheck && button(`Check delivery status for message “${excerpt}”`, 'Check status', () => checkStatus(entry))}
      {canRetry && button(`Retry message “${excerpt}”`, 'Retry', () => retry(entry), !matches)}
    </View>;
  });
  return <>
    {linkedFrom && navigate && <Pressable accessibilityRole="button" accessibilityLabel="Open source" disabled={busy}
      onPress={() => navigate(linkedFrom)} style={{ minHeight: 44, justifyContent: 'center' }}>
      <Text style={{ color: palette.green }}>Open source</Text>
    </Pressable>}
    {recovery}
  </>;
}

const styles = StyleSheet.create({
  recovery: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, borderTopWidth: StyleSheet.hairlineWidth, marginTop: 10, paddingTop: 12, paddingBottom: 6 },
  recoveryText: { flex: 1, gap: 3 },
  recoveryTitle: { fontFamily: Fonts.rajdhani.bold, fontSize: 17, lineHeight: 20 },
  recoveryDetail: { fontFamily: Fonts.rajdhani.medium, fontSize: 15, lineHeight: 20 },
  recoveryButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 },
  recoveryButtonText: { fontFamily: Fonts.rajdhani.bold, fontSize: 15, lineHeight: 20 },
});
