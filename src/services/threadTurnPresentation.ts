import { threadRecordPresentation, type PentacleEvent, type PentacleTranscriptItem } from 'pentacle-chat-core';
import type { ThreadTimelineEntry } from './threadLedger';
import type { PendingRecord } from './threadSendCoordinator';
import type { ThreadIntentEntry } from './outboxStore';

// A pending read supplies identity and state, never an invented body or a local send intent.
export type RemoteTurn = { kind: 'remote'; intent: { requestId: string; retryOf?: never }; dispatchId: string; working: boolean };
export type ThreadTurn = ThreadIntentEntry | RemoteTurn;

export function mergeRemoteTurns(previous: RemoteTurn[], local: Set<string>, pending: PendingRecord[], complete: boolean) {
  const next = new Map(previous.filter((row) => !local.has(row.intent.requestId)).map((row) => [row.intent.requestId, row]));
  const seen = new Set<string>();
  for (const { request_id: requestId, dispatch_id: dispatchId } of pending) {
    if (local.has(requestId)) continue;
    const prior = next.get(requestId);
    if (prior && prior.dispatchId !== dispatchId) return previous;
    seen.add(requestId);
    // A later stale page cannot revive a resolved turn.
    if (!prior) next.set(requestId, { kind: 'remote', intent: { requestId }, dispatchId, working: true });
  }
  if (complete) for (const [key, row] of next) {
    if (row.working && !seen.has(key)) next.set(key, { ...row, working: false });
  }
  const rows = [...next.values()];
  return rows.length === previous.length && rows.every((row, index) => row === previous[index]) ? previous : rows;
}

function recordPresentation(entry: ThreadIntentEntry) {
  if (entry.intent.protocol !== 'composite_v2') return null;
  const state = entry.state === 'saved' || entry.state === 'answered' || entry.state === 'dropped'
    ? entry.state : entry.refusalCode ? 'draft' : entry.transportStarted ? 'unknown' : 'not_submitted';
  return threadRecordPresentation(state);
}

export function threadTurnAccepted(entry: ThreadIntentEntry): boolean {
  return recordPresentation(entry)?.state === 'sent' || entry.state === 'answered';
}

/** Snapshot confirmed V2 request identities before issuing a latest-history read. */
export function confirmedThreadRequests(turns: readonly ThreadTurn[], threadId: string): ReadonlySet<string> {
  return new Set(turns.flatMap(entry => entry.kind === 'thread_intent' && entry.intent.protocol === 'composite_v2'
    && entry.intent.threadId === threadId && threadTurnAccepted(entry) ? [entry.intent.requestId] : []));
}

export function threadTurnWorking(entry: ThreadTurn): boolean {
  return entry.kind === 'remote' ? entry.working : recordPresentation(entry)?.working === true;
}

/** Use the approved recovery labels for this request's evidence. */
export function threadIntentStatus(entry: ThreadTurn): string {
  if (entry.kind === 'remote') return 'Sent';
  const record = recordPresentation(entry);
  if (record) return { sent: 'Sent', draft: 'Draft', sending: 'Sending', failed: 'Failed' }[record.state];
  if (entry.refusalCode) return 'Refused';
  if (!entry.transportStarted) return 'Unsent draft';
  // An open request shows Retry or Sent without any of these words.
  return entry.state === 'failed_after_delivery' ? 'Failed after delivery' : entry.state === 'not_delivered' ? 'Not delivered' : '';
}
export function threadIntentDetail(entry: ThreadTurn, title: string): string {
  if (entry.kind === 'remote') return entry.working ? 'Working' : '';
  const record = recordPresentation(entry);
  if (record) {
    if (record.working) return 'Working';
    if (record.state === 'draft' || record.retry) return entry.intent.input;
    return '';
  }
  if (entry.refusalCode) return 'Request declined';
  if (!entry.transportStarted) return 'Saved on this device';
  return entry.state === 'failed_after_delivery' ? 'No reply received' : entry.state === 'not_delivered' ? `Original message · ${title}` : '';
}

/** Only a full, durable input in the thread can take over a receipt from the outbox. */
export function threadHistorySent(entry: ThreadTimelineEntry): boolean {
  return entry.subject_kind === 'operator_message' && entry.entry_kind === 'operator_message'
    && entry.subject_stream.startsWith('thread:') && !!entry.request_id && entry.request_id === entry.subject_id
    && entry.full_text === true
    && !entry.source_missing && typeof entry.text === 'string' && entry.delivery === undefined;
}

/** A native thread can reopen after its local sends have retired. The service
 * stamps the receipt on the USER event. Its message id need not be the phone id. */
export function threadReceipts(events: readonly PentacleEvent[]) {
  const confirmed = new Map<number, string>();
  for (const event of events) {
    if (event.kind !== 'USER' || !event.optimistic_id || !event.request_id || !event.receipt_id) continue;
    if (event.client_origin && !event.receiptDirectMatch) continue;
    const seq = event.correlatedDaemonSeq ?? event.daemon_seq;
    if (!Number.isSafeInteger(seq) || seq <= 0) continue;
    const receipt = event as PentacleEvent & { receipt_state?: unknown; receipt_delivery?: unknown };
    const states = [receipt.receipt_state, event.raw?.receipt_state].filter(value => value != null);
    const deliveries = [receipt.receipt_delivery, event.raw?.receipt_delivery].filter(value => value != null);
    // Like Chat, count an accepted write even if proof of submission to the
    // agent is still pending. A refusal in either projection wins.
    if (!states.length || !states.every(value => value === 'landed' || value === 'accepted')) continue;
    if (deliveries.every(value => value === 'landed' || value === 'accepted'
      || value === 'committed_pending_proof' || value === 'proof_unavailable' || value === 'unproved_after_deadline')) confirmed.set(seq, event.optimistic_id);
  }
  return confirmed;
}

export function threadEchoSent(row: PentacleTranscriptItem, receipts: ReadonlyMap<number, string>): boolean {
  const seq = row.correlatedDaemonSeq ?? row.daemonSeq;
  return row.isUser && row.kind === 'USER' && !!row.optimisticId && seq != null && receipts.get(seq) === row.optimisticId
    && !row.pending && !row.sendState && !row.inputResult && !row.queuedWhileWorking
    && (!row.receiptCaption || row.receiptCaption === 'sent');
}
