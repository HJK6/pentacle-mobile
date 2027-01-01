import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { readPromiseCheckins, observePentacleStream, voiceTransportSnapshot } from '../services/pentacleStream';

type Markers = { scope: string; overdue: Set<string> };
/** The answer while the service has not said which ones are overdue. */
export const CHECKINS_UNREAD: ReadonlySet<string> = new Set<string>();
const empty = CHECKINS_UNREAD;
const none: ReadonlySet<string> = new Set<string>();
const disconnected = () => '';
const idle = () => () => {};

function connection() {
  const state = voiceTransportSnapshot();
  return state.ready ? JSON.stringify([state.serverIdentity, state.credentialId, state.scopeGeneration,
    state.socketGeneration]) : '';
}

// The overdue ones among the shown publications. The service clock decides.
export function usePromiseCheckins(kind: 'thread' | 'home', id: string | undefined, keys: readonly string[]) {
  const enabled = !!id && !!keys.length;
  const transport = useSyncExternalStore(enabled ? observePentacleStream : idle, enabled ? connection : disconnected);
  const scope = transport && JSON.stringify([kind, id, transport]);
  const visible = JSON.stringify(keys);
  const [markers, setMarkers] = useState<Markers>();
  useEffect(() => {
    if (!scope || !id) { setMarkers(undefined); return; }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      let next = 30000;
      try {
        const response = await readPromiseCheckins(kind, id);
        if (!active || transport !== connection()) return;
        const now = Date.parse(response.as_of);
        next = Infinity;
        const overdue = new Set<string>();
        for (const row of response.checkins) {
          if (row.overdue === true) overdue.add(row.publication_key);
          next = Math.min(next, 30000);
          const remaining = Date.parse(row.due_at) - now;
          if (!row.overdue && remaining > 0) next = Math.min(next, remaining + 10);
        }
        setMarkers({ scope, overdue });
      } catch (error) {
        if (!active || transport !== connection()) return;
        // A refusal is an answer, too: none is overdue.
        if (!(error instanceof Error && error.message === 'Pentacle command timed out')) setMarkers({ scope, overdue: new Set() });
        // This answer stays the same until the connection or the publications change.
        if ((error as { code?: string }).code === 'thread_promise_unavailable') next = Infinity;
      }
      if (Number.isFinite(next)) timer = setTimeout(refresh, next);
    };
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [scope, kind, id, transport, visible]);
  // With nothing to ask about the answer is there already.
  return useMemo(() => !enabled ? none : markers?.scope === scope
    ? new Set((JSON.parse(visible) as string[]).filter(key => markers.overdue.has(key))) : empty, [enabled, markers, scope, visible]);
}

export type ThreadPromiseReceipt = {
  thread_id: string; publication_key: string; timestamp: string; author: string; text: string;
};

const RECEIPT_ROW = 'thread-receipt:';
export const isPromiseReceipt = (row: PentacleTranscriptItem) => row.id.startsWith(RECEIPT_ROW);

// Overlay authorized thread-only updates without modifying the standalone Chat.
export function withPromiseReceipts(rows: readonly PentacleTranscriptItem[], thread: string | undefined,
  receipts: readonly ThreadPromiseReceipt[] | undefined) {
  if (!thread || !Array.isArray(receipts) || !receipts.length) return rows;
  const items = [...rows];
  const seen = new Set(items.map(item => item.messageId));
  for (const row of receipts) {
    const messageId = 'publication:' + row?.publication_key;
    if (row?.thread_id !== thread || !row.publication_key || !row.text || seen.has(messageId)) continue;
    seen.add(messageId);
    const index = items.findIndex(item => item.timestamp && Date.parse(item.timestamp) > Date.parse(row.timestamp));
    items.splice(index < 0 ? items.length : index, 0, {
      id: RECEIPT_ROW + row.publication_key, messageId, timestamp: row.timestamp, timestampLabel: '',
      label: row.author, text: row.text, kind: 'ASSIST_TEXT', isUser: false, tone: 'assistant',
      displayRule: 'bubble:assistant', eventCase: 'assistant-message', provider: '', source: 'thread-timeline',
    });
  }
  return items;
}
