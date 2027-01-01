import type { PentacleTranscriptItem } from 'pentacle-chat-core';

/** An own message that the service has not confirmed. Its time is the phone's, from the tap. */
export function waitsForService(item: PentacleTranscriptItem & { threadRequestId?: string; ledgerKey?: unknown }): boolean {
  return item.isUser && (item.sendState === 'queued' || item.sendState === 'sending'
    || (!!item.threadRequestId && !item.ledgerKey && (item.receiptCaption === 'queued' || item.receiptCaption === 'sending')));
}

/** Return inverted chat order, preserving the slots of legacy untimed rows. */
export function orderTranscriptRows<T extends PentacleTranscriptItem>(
  rows: readonly T[],
  rowTimestamp: (item: T) => string | undefined = item => item.timestamp,
  preserveSourceTies = false,
): T[] {
  const timeOf = (item: T) => Date.parse(rowTimestamp(item) || '');
  const timed = rows.filter(item => Number.isFinite(timeOf(item)));
  // What still waits will get a later time than every own message confirmed by now. It already stands there,
  // so that two sends do not change places for the moment in which only the first one is confirmed.
  const confirmed = timed.reduce((last, item) => item.isUser && !waitsForService(item) && item.sendState !== 'failed'
    ? Math.max(last, timeOf(item)) : last, -Infinity);
  const late = (item: T) => waitsForService(item) && timeOf(item) <= confirmed;
  const timedRows = timed.sort((left, right) => {
      const leftLate = late(left), rightLate = late(right);
      const time = (leftLate ? confirmed : timeOf(left)) - (rightLate ? confirmed : timeOf(right));
      if (time) return time;
      if (leftLate !== rightLate) return leftLate ? 1 : -1;
      if (leftLate && timeOf(left) !== timeOf(right)) return timeOf(left) - timeOf(right);
      // Ledger pages already carry an authoritative tie order.
      if (preserveSourceTies) return 0;
      const leftSeq = left.correlatedDaemonSeq ?? Number(left.id);
      const rightSeq = right.correlatedDaemonSeq ?? Number(right.id);
      if (Number.isFinite(leftSeq) && Number.isFinite(rightSeq) && leftSeq !== rightSeq) return leftSeq - rightSeq;
      return left.id.localeCompare(right.id);
    });
  let timedIndex = 0;
  return rows.map(item => Number.isFinite(timeOf(item))
    ? timedRows[timedIndex++] : item).reverse();
}
