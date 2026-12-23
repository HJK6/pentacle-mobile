import { acceptsThreadMedia, threadMedia, type ThreadMedia, matchesRecordTarget, hasThreadAppendTarget, threadRecordAppend, type ThreadShow } from 'pentacle-chat-core';
import type { ThreadOutboxIntent } from './outboxStore';
import type { useStagedAttachments } from './composerAttachments';

const recordRefusals = ['thread_transition_invalid', 'thread_public_append_unauthorized', 'thread_revision_conflict', 'thread_evolution_disabled',
  'thread_direct_unauthorized', 'thread_public_append_audience_unavailable', 'thread_append_v2_disabled',
  'thread_not_found', 'attachment_fetch_failed', 'attachment_missing', 'attachment_invalid', 'thread_media_invalid'] as const;
export type RecordRefusal = typeof recordRefusals[number];
export function isRecordRefusal(code: unknown): code is RecordRefusal {
  return recordRefusals.some((value) => value === code);
}
export function sameThreadIntent(a: ThreadOutboxIntent, b: ThreadOutboxIntent) {
  return JSON.stringify(threadMedia(a)) === JSON.stringify(threadMedia(b))
    && a.threadId === b.threadId && a.requestId === b.requestId && a.input === b.input
    && a.protocol === b.protocol && a.draftRevision === b.draftRevision && a.retryOf === b.retryOf
    && a.closedDecision?.route === b.closedDecision?.route && a.closedDecision?.destination_id === b.closedDecision?.destination_id
    && a.closedDecision?.expected_revision === b.closedDecision?.expected_revision
    && a.expectedLead?.stream_id === b.expectedLead?.stream_id && a.expectedLead?.generation === b.expectedLead?.generation;
}

export function supportsThreadMedia(row: unknown) {
  return (row as {media_protocol?: string} | null)?.media_protocol === 'thread_media_v1';
}

export type ThreadMediaDraft = {
  target?: string | ThreadOutboxIntent['closedDecision'];
  staging: ReturnType<typeof useStagedAttachments>;
  revision?: string | number;
  currentRevision: () => string | number | undefined;
  enabled: boolean;
  saved?: ThreadMedia;
  remove: (index: number) => void;
};

export function threadPhotoInput(input: string, media?: ThreadMedia) {
  return media?.attachments?.length && !input.trim() ? '' : input;
}

export function threadTargetMatches(intent: ThreadOutboxIntent, show: ThreadShow | null, fresh: boolean) {
  if (intent.protocol === 'composite_v2') return acceptsThreadMedia(intent, show as ThreadShow & {media_protocol?: string}) && matchesRecordTarget(show, intent.threadId, fresh, intent.closedDecision);
  return hasThreadAppendTarget(show, intent.threadId, fresh)
    && show?.append_target?.stream_id === intent.expectedLead.stream_id && show.append_target.generation === intent.expectedLead.generation;
}

/** Chronology captured only from correlated server reads, never the device clock. */
export type ThreadReceiptOrder = { serverAt?: string; headAt: string | null };

function serverTime(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined;
}

export function threadReceiptOrder(receipt: unknown, newestServerRow: string | null): ThreadReceiptOrder {
  const row = receipt as { happened_at?: unknown; saved_at?: unknown } | null;
  const serverAt = serverTime(row?.happened_at) ?? serverTime(row?.saved_at);
  return { ...(serverAt && { serverAt }), headAt: serverTime(newestServerRow) ?? null };
}

export function validThreadReceiptOrder(value: unknown): value is ThreadReceiptOrder {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const receipt = value as ThreadReceiptOrder;
  return (receipt.headAt === null || typeof receipt.headAt === 'string' && serverTime(receipt.headAt) === receipt.headAt)
    && (receipt.serverAt === undefined || serverTime(receipt.serverAt) === receipt.serverAt);
}

export function threadRecordIdentity(intent: ThreadOutboxIntent) {
  return { thread_id: intent.threadId, request_id: intent.requestId };
}

/** The transport must pass the same request ID via its requestId option. */
export function threadAppendFrame(intent: ThreadOutboxIntent, retryProof?: { threadId: string; originalRequestId: string; readRequestId: string; state: string; dispatchId: string | null }) {
  if (intent.protocol === 'composite_v2') return threadRecordAppend({ ...threadMedia(intent), ...threadRecordIdentity(intent), input: intent.input, closed_decision: intent.closedDecision });
  if (intent.attachments || intent.voice) throw new Error('Thread media unavailable');
  if (intent.retryOf && (!retryProof || retryProof.state !== 'not_delivered' || !retryProof.dispatchId || retryProof.threadId !== intent.threadId || retryProof.originalRequestId !== intent.retryOf || !retryProof.readRequestId || retryProof.readRequestId === intent.retryOf || retryProof.readRequestId === intent.requestId)) throw new Error('Retry requires confirmed non-delivery');
  return { type: 'thread_ledger.thread.append.v1', thread_id: intent.threadId, request_id: intent.requestId, input: intent.input, expected_lead: { ...intent.expectedLead }, ...(intent.retryOf ? { retry_of: intent.retryOf } : {}) } as const;
}
export function threadStatusFrame(threadId: string, originalRequestId: string, readRequestId: string) {
  if (!threadId || !originalRequestId || !readRequestId || readRequestId === originalRequestId) throw new Error('Invalid thread status request');
  return { type: 'thread_ledger.thread.append.status', thread_id: threadId, original_request_id: originalRequestId, request_id: readRequestId } as const;
}
