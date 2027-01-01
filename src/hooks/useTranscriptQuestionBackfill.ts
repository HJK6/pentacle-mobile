import { useEffect, useRef, useState } from 'react';
import { listNotifications } from '../services/pentacleStream';

type AskRow = { eventCase?: string; notificationId?: string };
type Scope = { streamId: string; ids: Set<string>; lost: Set<string>; got: boolean };
const scopeOf = (streamId: string): Scope => ({ streamId, ids: new Set(), lost: new Set(), got: false });
// No notification has this ID.
const RECENT = 'recent answers';

// Terminal answers are absent from hello's open-only notification inventory.
// The socket shares the recent page across chats. Older answers use their exact loaded IDs.
export default function useTranscriptQuestionBackfill(
  streamId: string,
  enabled: boolean,
  rows: readonly AskRow[] | undefined,
  includeRecent = false,
) {
  const idsKey = JSON.stringify([...new Set((rows ?? [])
    .filter((row) => (row.eventCase === 'agent-question-ask' || row.eventCase === 'agent-question-answer') && row.notificationId)
    .map((row) => row.notificationId as string))].sort());
  // Whether this connection has answered everything asked of it. Nothing answered yet is not read, and a read that
  // failed is not read either: its IDs are asked again with the next rows, the recent page on the next connection.
  const [read, setRead] = useState(false);
  const out = useRef(0);
  const requested = useRef(scopeOf(streamId));
  const counted = (scope: Scope, asked: readonly string[], ask: Promise<unknown>) => {
    out.current += 1;
    void ask.then(() => { scope.got = true; asked.forEach((key) => scope.lost.delete(key)); }, () => asked.forEach((key) => scope.lost.add(key)))
      .then(() => { out.current -= 1; const now = requested.current; if (!out.current && now.got && !now.lost.size) setRead(true); });
  };
  useEffect(() => {
    if (!enabled || requested.current.streamId !== streamId) {
      requested.current = scopeOf(streamId);
    }
    if (includeRecent && enabled && streamId) {
      counted(requested.current, [RECENT], listNotifications({ recentAnswers: true }));
    }
  }, [enabled, includeRecent, streamId]);
  useEffect(() => {
    if (!enabled || !streamId) return;
    const scope = requested.current;
    const ids = (JSON.parse(idsKey) as string[]).filter((id) => !scope.ids.has(id));
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      batch.forEach((id) => scope.ids.add(id));
      counted(scope, batch, listNotifications({ notificationIds: batch }).catch((error) => {
        batch.forEach((id) => scope.ids.delete(id));
        throw error;
      }));
    }
  }, [enabled, idsKey, streamId]);
  return read;
}
