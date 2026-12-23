import type { ThreadTimelineEntry, ThreadTimelinePage } from 'pentacle-chat-core';
export { decodeThreadList, decodeThreadShow, decodeThreadTimeline, decodeThreadAppend, decodeThreadAppendStatus, hasThreadAppendTarget, orderThreadsByRecent, threadEntryBody, threadEntryPresentation } from 'pentacle-chat-core';
export type { ThreadLead, ThreadShow, ThreadOverview, ThreadTimelineEntry, ThreadTimelinePage, ThreadTimelineKey } from 'pentacle-chat-core';
export type ThreadTimeline = ThreadTimelinePage;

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
export type ThreadLaneResolution = { kind: 'none' } | { kind: 'resolved'; laneId: string; title: string } | { kind: 'unavailable'; laneId: string };
export function resolveThreadLane(laneId: string | null, inventory: { lanes: readonly { lane_id: string; title: string }[] } | null, current: boolean): ThreadLaneResolution {
  if (laneId === null) return { kind: 'none' };
  const matches = current ? inventory?.lanes.filter((item) => item.lane_id === laneId) : undefined;
  const lane = matches?.length === 1 ? matches[0] : undefined;
  return lane && lane.title ? { kind: 'resolved', laneId, title: lane.title } : { kind: 'unavailable', laneId };
}
