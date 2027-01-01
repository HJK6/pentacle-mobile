import { acceptsThreadMedia, threadMedia, type ThreadMedia, matchesRecordTarget, hasThreadAppendTarget, threadRecordAppend, type ThreadShow } from 'pentacle-chat-core';
import type { ThreadOutboxIntent, OutboxVideo } from './outboxStore';
import type { VideoDestination } from './operatorVideoUpload';
export type PhotoClaim = { requestId: string; onPersisted: () => void };
export type RecordSend = (text: string, onConsumed?: () => void, media?: ThreadMedia, claim?: PhotoClaim) => void | Promise<void>;

const recordRefusals = ['thread_transition_invalid', 'thread_public_append_unauthorized', 'thread_revision_conflict', 'thread_evolution_disabled',
  'thread_direct_unauthorized', 'thread_public_append_audience_unavailable', 'thread_append_v2_disabled',
  'operator_videos_disabled', 'operator_video_sender_unverified', 'chat_video_other_chat', 'chat_video_away', 'chat_video_off', 'chat_video_one_per_message',
  'thread_not_found', 'attachment_fetch_failed', 'attachment_missing', 'attachment_invalid', 'thread_media_invalid'] as const;
export type RecordRefusal = typeof recordRefusals[number];
export function isRecordRefusal(code: unknown): code is RecordRefusal {
  return recordRefusals.some((value) => value === code);
}
/** The composer a waiting video was written in. Where it goes can change, its words still come from there. */
export const videoComposer = ({composer, target}: Pick<OutboxVideo, 'target'> & Partial<Pick<OutboxVideo, 'composer'>>): VideoDestination => composer
  ?? (target.kind === 'thread' ? {threadId:target.id} : {streamId:target.id, ...(target.kind === 'agent' && {thread:target.thread})});
export const videoDraftKey = (where: VideoDestination) => 'threadId' in where ? where.threadId
  : where.thread ? threadChatDraftKey(where.thread) : where.streamId;
/** The two numbers of the current attempt. The service refuses a send when it knows either, so they change together. */
export function videoPair({id, attempt}: Pick<OutboxVideo, 'id' | 'attempt'>) {
  const request = attempt?.request ?? id;
  return {request, optimistic:'video-' + request.slice('send-video-'.length)};
}
export function videoThreadIntent(entry: OutboxVideo): ThreadOutboxIntent | undefined {
  const {target, video} = entry;
  if (target.kind !== 'thread' || !video) return;
  return {protocol:'composite_v2', threadId:target.id, requestId:videoPair(entry).request, input:entry.caption,
    draftRevision:'threadId' in videoComposer(entry) ? entry.draftRevision : undefined, ...threadMedia({attachments:[video], operator_video_target:target.assignment})};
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
  target?: string;
  stagingKey?: string;
  revision?: string | number;
  currentRevision: () => string | number | undefined;
  take?: (revision: string) => void;
  enabled: boolean;
  saved?: ThreadMedia;
  remove: (index: number) => void;
};

export function threadPhotoInput(input: string, media?: ThreadMedia) {
  return media?.attachments?.length && !input.trim() ? '' : input;
}

export function threadTargetMatches(intent: ThreadOutboxIntent, show: ThreadShow | null, fresh: boolean) {
  if (intent.protocol === 'composite_v2') return acceptsThreadMedia({...intent,thread_id:intent.threadId}, show) && matchesRecordTarget(show, intent.threadId, fresh, intent.closedDecision);
  return hasThreadAppendTarget(show, intent.threadId, fresh)
    && show?.append_target?.stream_id === intent.expectedLead.stream_id && show.append_target.generation === intent.expectedLead.generation;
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

/** Voice uses the same thread record identity before and after transcription. */
export const threadVoiceRequestId = (recordingId: string) => `thread-voice-${recordingId}`;
export const isThreadVoiceRequestId = (requestId: string) => /^thread-voice-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId);
export const threadInputRowId = (requestId: string) => `thread-input-${requestId}`;

/** A thread keeps its draft when another agent takes over, so no agent is part of the key. */
export const threadChatDraftKey = (threadId: string) => JSON.stringify(['thread-chat', threadId]);
/** Addressing a thread inside the assistant must not borrow either chat's open input. */
export const registeredDraftKey = (target: import('./pentacleStream').ChatRegistration) =>
  target.addressed ? JSON.stringify(['thread-reply', target.threadId, target.streamId, target.generation]) : threadChatDraftKey(target.threadId);
