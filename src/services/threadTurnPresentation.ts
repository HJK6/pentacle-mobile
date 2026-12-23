import { threadRecordPresentation } from 'pentacle-chat-core';
import type { PendingRecord } from './threadSendCoordinator';
import type { ThreadIntentEntry } from './outboxStore';
import { threadEntryPresentation, type ThreadTimeline } from './threadLedger';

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

export type ThreadProjectionWindow = {
  headAt: string | null;
  complete: boolean;
  inputs: ReadonlySet<string>;
};

export function threadProjectionWindow(pages: readonly ThreadTimeline[] = []): ThreadProjectionWindow {
  const inputs = new Set<string>();
  for (const page of pages) for (const row of page.entries) {
    if (threadEntryPresentation(row) === 'input' && row.request_id) inputs.add(row.request_id);
  }
  return { headAt: pages[0]?.entries[0]?.happened_at ?? null, complete: pages.at(-1)?.next_key === null, inputs };
}

export function threadProjectionCovered(entry: ThreadIntentEntry, window: ThreadProjectionWindow): boolean {
  if (entry.historyObserved || window.inputs.has(entry.intent.requestId)) return true;
  if (!threadTurnAccepted(entry)) return false;
  const head = Date.parse(window.headAt ?? '');
  if (!Number.isFinite(head)) return false;
  const order = entry.receiptOrder;
  if (!order) return true; // A legacy confirmed record has no server chronology.
  const at = order.serverAt ?? order.headAt;
  return at ? head > Date.parse(at) : window.complete;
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
  switch (entry.state) {
    case 'admitted': return 'Pending';
    case 'delivered': return 'Delivered';
    case 'answered': return 'Settled';
    case 'failed_after_delivery': return 'Failed after delivery';
    case 'not_delivered': return 'Not delivered';
    default: return 'Pending';
  }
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
  switch (entry.state) {
    case 'admitted': return 'Waiting for delivery';
    case 'delivered': return 'Waiting for a reply';
    case 'answered': return 'Reply received';
    case 'failed_after_delivery': return 'No reply received';
    case 'not_delivered': return `Original message · ${title}`;
    default: return 'Delivery unknown';
  }
}
