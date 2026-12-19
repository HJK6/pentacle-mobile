// The JavaScript side of a selection across messages: keeps the ends the native host reports,
// clears the selection when transcript data changes under it or the composer gains focus
// (spec rule 7), copies through composeSelectionCopy (rule 6) and logs both events.
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { NativeSyntheticEvent } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { logTelemetry } from 'pentacle-chat-core';
import type { ExtendedSelectionCopyNativeEvent, ExtendedSelectionNativeEvent } from '../../modules/pentacle-message-text';
import { MOBILE_TELEMETRY_EVENTS } from '../services/mobileTelemetryEvents';
import { extendedSelection, selectionClearReason, selectionEnd, type ExtendedSelection } from '../utils/extendedSelection';
import { composeSelectionCopy, type SelectionRow } from '../utils/selectionCopyText';

const BUG_REF = 'message_selection_across_messages_2026_12';

// rows: the transcript in order, oldest loaded row first (transcriptSelectionRows).
export function useTranscriptExtendedSelection(rows: SelectionRow[]) {
  const [clearRequest, setClearRequest] = useState(0);
  const selection = useRef<ExtendedSelection | null>(null);
  const rowsRef = useRef(rows);
  const invalidated = useRef(false);

  const clear = useCallback(() => {
    if (!selection.current) return;
    selection.current = null;
    setClearRequest((value) => value + 1);
  }, []);

  useLayoutEffect(() => {
    // A localized clock can change length. Reject a queued copy using the old
    // offsets until the host reports a new selection. Keep unaffected ends.
    if (selection.current && selectionClearReason(selection.current, rows)) {
      invalidated.current = true;
      clear();
    }
    rowsRef.current = rows;
  }, [rows, clear]);

  const onExtendedSelection = useCallback(({ nativeEvent }: NativeSyntheticEvent<ExtendedSelectionNativeEvent>) => {
    if (nativeEvent.active) {
      const start = selectionEnd(rowsRef.current, nativeEvent.start_row_id, nativeEvent.start_block_id, nativeEvent.start_offset);
      const end = selectionEnd(rowsRef.current, nativeEvent.end_row_id, nativeEvent.end_block_id, nativeEvent.end_offset);
      selection.current = start && end ? extendedSelection(start, end) : null;
      if (selection.current) invalidated.current = false;
    } else {
      selection.current = null;
    }
    logTelemetry(MOBILE_TELEMETRY_EVENTS.CHAT_MESSAGE_SELECTION_EXTENDED as Parameters<typeof logTelemetry>[0], {
      subsystem: 'chat', bug_ref: BUG_REF, ...nativeEvent,
    });
  }, []);

  const onExtendedSelectionCopy = useCallback(({ nativeEvent }: NativeSyntheticEvent<ExtendedSelectionCopyNativeEvent>) => {
    if (invalidated.current) return;
    const copy = composeSelectionCopy(rowsRef.current,
      { rowId: nativeEvent.start_row_id, blockId: nativeEvent.start_block_id, offset: nativeEvent.start_offset },
      { rowId: nativeEvent.end_row_id, blockId: nativeEvent.end_block_id, offset: nativeEvent.end_offset });
    if (!copy) return;
    void Clipboard.setStringAsync(copy.text).then(() => {
      logTelemetry(MOBILE_TELEMETRY_EVENTS.CHAT_MESSAGE_SELECTION_COPIED as Parameters<typeof logTelemetry>[0], {
        subsystem: 'chat', bug_ref: BUG_REF, rows: copy.rows, blocks: copy.blocks, length: copy.text.length,
      });
    }).catch(() => undefined);
  }, []);

  return { clearRequest, clear, onExtendedSelection, onExtendedSelectionCopy };
}
