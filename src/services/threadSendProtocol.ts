import type { ThreadOutboxIntent } from './outboxStore';

/** The transport must pass the same request ID via its requestId option. */
export function threadAppendFrame(intent: ThreadOutboxIntent, retryProof?: { threadId: string; originalRequestId: string; readRequestId: string; state: string; dispatchId: string | null }) {
  if (intent.retryOf && (!retryProof || retryProof.state !== 'not_delivered' || !retryProof.dispatchId || retryProof.threadId !== intent.threadId || retryProof.originalRequestId !== intent.retryOf || !retryProof.readRequestId || retryProof.readRequestId === intent.retryOf || retryProof.readRequestId === intent.requestId)) throw new Error('Retry requires confirmed non-delivery');
  return { type: 'thread_ledger.thread.append.v1', thread_id: intent.threadId, request_id: intent.requestId, input: intent.input, expected_lead: { ...intent.expectedLead }, ...(intent.retryOf ? { retry_of: intent.retryOf } : {}) } as const;
}
export function threadStatusFrame(threadId: string, originalRequestId: string, readRequestId: string) {
  if (!threadId || !originalRequestId || !readRequestId || readRequestId === originalRequestId) throw new Error('Invalid thread status request');
  return { type: 'thread_ledger.thread.append.status', thread_id: threadId, original_request_id: originalRequestId, request_id: readRequestId } as const;
}
