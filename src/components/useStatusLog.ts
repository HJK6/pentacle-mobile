import { useRef, useState } from 'react';
import type { SessionStatusCard } from 'pentacle-chat-core';

export type StatusUpdate = { ts: string; text: string };
/** The row's card. `updates_total` comes only when the service left older updates out of the row. */
export type StatusCard = SessionStatusCard & { updates_total?: number };
// `count`: how many updates the log had when it was read, moved on with the row's total. A log the service keeps
// at its limit gains entries here without that number changing.
type LoadedLog = { entries: readonly StatusUpdate[]; count: number };
type HeldLog = { key: string; log?: LoadedLog; read?: 'out' | 'failed' };

const rowUpdates = (card: StatusCard): StatusUpdate[] => Array.isArray(card.updates) ? card.updates : [];

/** The number of updates of a chat whose row carries only the newest of them. */
export function statusLogTotal(card: StatusCard): number | undefined {
  const total: unknown = card.updates_total;
  return typeof total === 'number' && Number.isInteger(total) && total > rowUpdates(card).length ? total : undefined;
}

/** The loaded log with the row's newer updates, by count and time and never by text: the same words sent twice are
 * two updates. Undefined when the row does not show that it reaches the loaded log. */
export function joinStatusLog(log: LoadedLog, card: StatusCard): LoadedLog | undefined {
  const row = rowUpdates(card);
  const count = statusLogTotal(card) ?? row.length;
  const newer = count - log.count;
  if (newer < 0 || (newer > 0 && newer >= row.length)) return undefined;
  const last = log.entries.at(-1)?.ts;
  const before = row.at(-1 - newer);
  if (!before) return log;
  if (before.ts === last) return newer ? { entries: [...log.entries, ...row.slice(-newer)], count } : log;
  // The entry before the newer ones is another than the last loaded: the service's log is full and has moved on.
  const reached = row.map((update) => update.ts).lastIndexOf(last!);
  return reached < 0 ? undefined : { entries: [...log.entries, ...row.slice(reached + 1)], count };
}

/** The updates a chat's log shows: the row's, or the whole log once `load` has read it. It is held for one chat and
 * session generation (`key`) while the caller is mounted. */
export function useStatusLog(card: StatusCard, key: string, read?: () => Promise<StatusUpdate[]>) {
  const [held, setHeld] = useState<HeldLog>({ key });
  const attempt = useRef<object | undefined>(undefined);
  let now = held;
  if (now.key !== key) {
    attempt.current = undefined;
    now = { key };
  }
  if (now.log) {
    const log = joinStatusLog(now.log, card);
    if (log !== now.log) now = { key, log };
  }
  if (now !== held) setHeld(now);
  const load = () => {
    if (attempt.current || !read) return;
    const mine = attempt.current = {};
    // Another key or a later attempt took the place of this one: its answer means nothing any more.
    const settle = (next: HeldLog) => {
      if (attempt.current !== mine) return;
      attempt.current = undefined;
      setHeld(next);
    };
    setHeld({ key, read: 'out' });
    read().then((entries) => settle({ key, log: { entries, count: entries.length } }), () => settle({ key, read: 'failed' }));
  };
  const total = statusLogTotal(card);
  return {
    updates: now.log?.entries ?? rowUpdates(card),
    loaded: !!now.log,
    total,
    // Offered while the row leaves updates out and the whole log is not held.
    more: total !== undefined && !now.log ? { read: now.read, load } : undefined,
  };
}
