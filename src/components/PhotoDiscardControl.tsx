import React, { useContext, useSyncExternalStore } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { outboxStore, type OutboxEntry } from '../services/outboxStore';
import { discardPhotoOutbox, subscribeVoiceTransport, voiceTransportSnapshot } from '../services/pentacleStream';
import { SendDiscardButton } from './SendStatusRow';
import { ChatConfirmed } from './chat/ChatConfirmed';

/**
 * Icon-only close control for an in-flight image send: it cancels the send. An uncommitted
 * entry is removed at once; a committed one asks the daemon, which removes it when it can
 * and otherwise is already sending it, so the row resolves to Sent. No dialog either way.
 * Sits inline on the row's status line, or on its own `ownLine` when the row has none.
 */
export default function PhotoDiscardControl({ optimisticId, ownLine }: { optimisticId: string; ownLine?: StyleProp<ViewStyle> }) {
  const snapshot = useSyncExternalStore(outboxStore.subscribe, outboxStore.snapshot);
  const confirmed = useContext(ChatConfirmed);
  const entry = snapshot.entries.find(v => v.kind === 'photo' &&
    (v.frame.optimistic_id ?? v.frame.msg_id) === optimisticId);
  if (entry?.kind !== 'photo' || !confirmed) return null;
  return <PhotoCancelButton optimisticId={optimisticId} entry={entry} ownLine={ownLine} />;
}

function PhotoCancelButton({ optimisticId, entry, ownLine }: {
  optimisticId: string;
  entry: Extract<OutboxEntry, { kind: 'photo' }>;
  ownLine?: StyleProp<ViewStyle>;
}) {
  const ready = useSyncExternalStore(subscribeVoiceTransport, () => voiceTransportSnapshot().ready);
  // A committed send can only be cancelled by asking the daemon.
  if (entry.committed && !entry.mandateFailed && !ready) return null;
  const current = () => outboxStore.scopeHash() === entry.scopeHash &&
    outboxStore.snapshot().entries.some(v => v.kind === 'photo' &&
      v.id === entry.id && v.operationId === entry.operationId);
  const cancel = async () => {
    if (!current()) return;
    // A refused or failed cancel changes nothing; the receipt query it queued resolves the row.
    try { await discardPhotoOutbox(optimisticId); } catch { /* the row stays as it is */ }
  };
  const button = <SendDiscardButton testID="photo-discard" onPress={() => { void cancel(); }} />;
  return ownLine ? <View style={ownLine}>{button}</View> : button;
}
