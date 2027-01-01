import { useEffect, useRef, useState } from 'react';
import { listNotifications } from '../services/pentacleStream';

type AskRow = { eventCase?: string; notificationId?: string };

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
  // Whether everything asked for so far has been answered or has failed. Nothing asked yet is not read.
  const [read, setRead] = useState(false);
  const out = useRef(0);
  const counted = (ask: Promise<unknown>) => {
    out.current += 1;
    void ask.then(() => undefined, () => undefined).then(() => { out.current -= 1; if (!out.current) setRead(true); });
  };
  useEffect(() => {
    if (includeRecent && enabled && streamId) {
      counted(listNotifications({ recentAnswers: true }));
    }
  }, [enabled, includeRecent, streamId]);
  const requested = useRef({ streamId, ids: new Set<string>() });
  useEffect(() => {
    if (!enabled || requested.current.streamId !== streamId) {
      requested.current = { streamId, ids: new Set() };
    }
    if (!enabled || !streamId) return;
    const scope = requested.current;
    const ids = (JSON.parse(idsKey) as string[]).filter((id) => !scope.ids.has(id));
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      batch.forEach((id) => scope.ids.add(id));
      counted(listNotifications({ notificationIds: batch }).catch(() => {
        batch.forEach((id) => scope.ids.delete(id));
      }));
    }
  }, [enabled, idsKey, streamId]);
  return read;
}
