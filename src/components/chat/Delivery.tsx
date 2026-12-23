import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ClosedDecision } from 'pentacle-chat-core';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { threadIntentStatus, threadIntentDetail } from '../../services/threadTurnPresentation';
import type { ThreadIntentEntry } from '../../services/outboxStore';
import type { ThreadOverview } from '../../services/threadLedger';
import Bevel from '../Bevel';

type Action = (entry: ThreadIntentEntry) => void;
export type Delivery = {
  source: {
    pending: {entry: ThreadIntentEntry; restored: boolean; canResume: boolean; canCheck: boolean; canRetry: boolean; matches: boolean}[];
    threadTitle: string; linkedFrom?: string; busy: boolean;
    closed?: string; choice?: ClosedDecision; destinations: readonly ThreadOverview[];
  };
  actions: { resume: Action; checkStatus: Action; retry: Action; choose: (decision: ClosedDecision) => void };
};

export function DeliveryControls({source, actions, navigate}: Delivery & {navigate?: (id: string) => void}) {
  const {palette} = useActiveTheme();
  const {pending, threadTitle, linkedFrom, busy, closed, choice, destinations} = source;
  const {resume, checkStatus, retry, choose} = actions;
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
    const title = legacyDraft ? 'Draft restored' : threadIntentStatus(entry);
    const detail = legacyDraft ? 'Unsent' : threadIntentDetail(entry, threadTitle);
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
  if (closed) {
    const option = (label: string, decision: ClosedDecision) => {
      const active = choice?.route === decision.route && choice.destination_id === decision.destination_id
        && choice.expected_revision === closed;
      return <Pressable key={decision.destination_id ?? decision.route} accessibilityRole="radio"
        accessibilityLabel={label} accessibilityState={{checked: active, disabled: busy}} disabled={busy}
        onPress={() => { if (!active) choose(decision); }} style={{paddingVertical: 10}}>
        <Text style={{color: active ? palette.green : palette.text}}>{active ? '● ' : '○ '}{label}</Text>
      </Pressable>;
    };
    recovery.push(<View key="destination">
      <Text style={{color: palette.dim}}>Choose a destination</Text>
      {option('Reopen this thread', {route:'reopen', expected_revision:closed})}
      {option('Start a new thread', {route:'new', expected_revision:closed})}
      {destinations.map(row =>
        option('Post in ' + row.title, {route:'existing', expected_revision:closed, destination_id:row.thread_id}))}
    </View>);
  }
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
