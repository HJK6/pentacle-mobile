import type { PentacleTranscriptItem } from 'pentacle-chat-core';

/** Return inverted chat order, preserving the slots of legacy untimed rows. */
export function orderTranscriptRows<T extends PentacleTranscriptItem>(
  rows: readonly T[],
  rowTimestamp: (item: T) => string | undefined = item => item.timestamp,
  preserveSourceTies = false,
): T[] {
  const timedRows = rows.filter(item => Number.isFinite(Date.parse(rowTimestamp(item) || '')))
    .sort((left, right) => {
      const time = Date.parse(rowTimestamp(left)!) - Date.parse(rowTimestamp(right)!);
      if (time) return time;
      // Ledger pages already carry an authoritative tie order.
      if (preserveSourceTies) return 0;
      const leftSeq = left.correlatedDaemonSeq ?? Number(left.id);
      const rightSeq = right.correlatedDaemonSeq ?? Number(right.id);
      if (Number.isFinite(leftSeq) && Number.isFinite(rightSeq) && leftSeq !== rightSeq) return leftSeq - rightSeq;
      return left.id.localeCompare(right.id);
    });
  let timedIndex = 0;
  return rows.map(item => Number.isFinite(Date.parse(rowTimestamp(item) || ''))
    ? timedRows[timedIndex++] : item).reverse();
}
