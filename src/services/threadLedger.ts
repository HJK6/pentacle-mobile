import { decodeThreadTimeline } from 'pentacle-chat-core';
import type { PentacleSessionSummary, ThreadLead, ThreadOverview, ThreadTimelineEntry, ThreadTimelinePage, ThreadTimelineKey } from 'pentacle-chat-core';
export { decodeThreadList, decodeThreadShow, decodeThreadTimeline, decodeThreadAppend, decodeThreadAppendStatus, hasThreadAppendTarget, orderThreadsByRecent, threadEntryBody, threadEntryPresentation } from 'pentacle-chat-core';
export type { ThreadLead, ThreadShow, ThreadOverview, ThreadTimelineEntry, ThreadTimelinePage, ThreadTimelineKey } from 'pentacle-chat-core';
// Older services return a last-row cursor even on the final page.
export type ThreadTimeline = ThreadTimelinePage & { readonly has_more?: unknown };

export function threadReadAccessDenied(error: unknown) {
  return error instanceof Error && ['thread_not_found', 'thread_ledger_unauthorized',
    'thread_public_read_unauthorized', 'thread_direct_unauthorized', 'thread_disabled', 'thread_unavailable',
    'scope_denied', 'authentication_required', 'operator_auth_invalid', 'operator_credential_revoked', 'access_denied', 'permission_denied']
    .includes((error as { code?: string }).code ?? '');
}

/** Pages are newest first; do not alter source rows or their opaque pointers. */
export function mergeThreadTimelinePages(pages: readonly ThreadTimelinePage[]): ThreadTimelineEntry[] {
  const seen = new Set<string>();
  const entries: ThreadTimelineEntry[] = [];
  for (const page of pages) for (const entry of page.entries) {
    const id = JSON.stringify([entry.subject_kind, entry.subject_id, entry.subject_stream]);
    if (!seen.has(id)) { seen.add(id); entries.push(entry); }
  }
  return entries.reverse();
}
/** The agents that answered in this thread. */
export const threadReplyAuthors = (pages: readonly ThreadTimelinePage[]) =>
  [...new Set(mergeThreadTimelinePages(pages).filter(entry => entry.entry_kind === 'direct_reply').map(entry => entry.author))];
/** Request constructors are not a transport and do not confer authority. */
export function threadListRequest() {
  return { type: 'thread_ledger.thread.list', include_context: true, overview: true } as const;
}
/** Only the contextual browser opts in. Audit and search keep the full inventory. */
export function threadBrowseRequest() {
  return { ...threadListRequest(), view: 'open_attention' } as const;
}
export function threadShowRequest(threadId: string) {
  if (typeof threadId !== 'string' || !threadId.trim()) throw new Error('Thread ID required');
  return { type: 'thread_ledger.thread.show', thread_id: threadId, include_context: true, append_protocol: 'composite_v2' } as const;
}
export function threadTimelineRequest(threadId: string, afterKey?: unknown) {
  if (typeof threadId !== 'string' || !threadId.trim()) throw new Error('Thread ID required');
  return { type: 'thread_ledger.timeline', thread: threadId, full: true, ...(afterKey == null ? {} : { after_key: afterKey }) } as const;
}
/** The lead a list row names when the thread's detail would qualify it now. The assistant's own stream is never one. */
export function threadQualifiedLead(row: ThreadOverview, assistantStreamId: string): ThreadLead | null {
  const value = row.qualified_lead as Partial<ThreadLead> | null | undefined;
  return value && typeof value === 'object' && typeof value.stream_id === 'string' && !!value.stream_id
    && typeof value.generation === 'string' && !!value.generation && value.stream_id !== assistantStreamId
    ? { stream_id: value.stream_id, generation: value.generation } : null;
}
/** The agent of a chat is there under the generation it was opened with, and can be shown. */
export const chatSessionReady = (sessions: readonly PentacleSessionSummary[], { stream_id, generation }: ThreadLead) => sessions.some(session =>
  session.stream_id === stream_id && session.session_generation === generation && !('status' in session && session.status === 'closed') && session.bootstrap_state === 'ready');
export type ThreadLaneResolution = { kind: 'none' } | { kind: 'resolved'; laneId: string; title: string } | { kind: 'unavailable'; laneId: string };
export function resolveThreadLane(laneId: string | null, inventory: { lanes: readonly { lane_id: string; title: string }[] } | null, current: boolean): ThreadLaneResolution {
  if (laneId === null) return { kind: 'none' };
  const matches = current ? inventory?.lanes.filter((item) => item.lane_id === laneId) : undefined;
  const lane = matches?.length === 1 ? matches[0] : undefined;
  return lane && lane.title ? { kind: 'resolved', laneId, title: lane.title } : { kind: 'unavailable', laneId };
}

export function threadMilestoneRequest(threadId: string, cursor?: ThreadTimelineKey) {
  return { ...threadTimelineRequest(threadId, cursor), include_milestones: true };
}

export function threadSourceRequest(threadId: string, anchor: ThreadTimelineKey) {
  return { ...threadTimelineRequest(threadId), limit: 1, anchor_key: anchor };
}

export function timelineEntryKey(entry: ThreadTimelineEntry): ThreadTimelineKey {
  return [entry.happened_at, entry.subject_id, entry.subject_kind, entry.subject_stream];
}

export function compareTimelineKeys(left: ThreadTimelineKey, right: ThreadTimelineKey) {
  if (left[0] !== right[0]) return left[0] > right[0] ? -1 : 1;
  for (const index of [1, 2, 3] as const) {
    if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1;
  }
  return 0;
}

export function decodeSelectedTimeline(value: unknown, threadId: string, requestId: string, after?: ThreadTimelineKey) {
  if (!value || typeof value !== 'object' || !('request_id' in value) || value.request_id !== requestId
    || ('thread_id' in value && value.thread_id !== threadId)) return null;
  const page = decodeThreadTimeline(value);
  if (!page || !page.entries.every((row, index) => {
    const previous = index ? timelineEntryKey(page.entries[index - 1]) : after;
    return Number.isFinite(Date.parse(row.happened_at)) && (!previous || compareTimelineKeys(previous, timelineEntryKey(row)) < 0);
  })) return null;
  return page;
}

export function decodeExactThreadSource(value: unknown, threadId: string, requestId: string, anchor: ThreadTimelineKey) {
  const page = decodeSelectedTimeline(value, threadId, requestId);
  const row = page?.entries[0];
  return page?.entries.length === 1 && row && compareTimelineKeys(timelineEntryKey(row), anchor) === 0
    && row.full_text === true && !row.source_missing && typeof row.text === 'string' ? row : null;
}
