import React, { useSyncExternalStore } from 'react';
import { Alert, View, type StyleProp, type ViewStyle } from 'react-native';
import { outboxStore } from '../services/outboxStore';
import { discardPhotoOutbox, voiceTransportSnapshot } from '../services/pentacleStream';
import { SendDiscardButton } from './SendStatusRow';

/**
 * Icon-only close control for an in-flight image send, with the cancel-first confirmation.
 * Sits inline on the row's status line, or on its own `ownLine` when the row has none.
 */
export default function PhotoDiscardControl({ optimisticId, ownLine }: { optimisticId: string; ownLine?: StyleProp<ViewStyle> }) {
  const snapshot = useSyncExternalStore(outboxStore.subscribe, outboxStore.snapshot);
  const entry = snapshot.entries.find(v => v.kind === 'photo' &&
    (v.frame.optimistic_id ?? v.frame.msg_id) === optimisticId);
  if (entry?.kind !== 'photo') return null;

  const current = () => outboxStore.scopeHash() === entry.scopeHash &&
    outboxStore.snapshot().entries.some(v => v.kind === 'photo' &&
      v.id === entry.id && v.operationId === entry.operationId);
  const remove = async (localOnly = false) => {
    if (!current()) return;
    try {
      if (!localOnly && entry.committed && !entry.mandateFailed && !voiceTransportSnapshot().ready) {
        confirm();
      } else if (!await discardPhotoOutbox(optimisticId, localOnly) && current()) {
        confirm();
      }
    } catch (error) {
      Alert.alert('Pentacle', error instanceof Error ? error.message : String(error));
    }
  };
  const confirm = () => Alert.alert('Delete this message?', 'It may already have been sent.', [
    { text: 'Keep', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => { void remove(true); } },
  ]);
  const button = <SendDiscardButton testID="photo-discard" onPress={() => { void remove(); }} />;
  return ownLine ? <View style={ownLine}>{button}</View> : button;
}
