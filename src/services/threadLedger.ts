/** Read-only projections for the existing public-thread client. */
export type ThreadLead = { stream_id: string; generation: string };
export type ThreadSummary = { id: string; title: string; state: string; lane: string | null; canonicalThreadId: string | null; mergedInto: string | null };
export type ThreadShow = { id: string; title: string | null; state: string; lane: string | null; canonicalThreadId: string | null; mergedInto: string | null; appendTarget: ThreadLead | null };
export type ThreadTimelineEntry = {
  id: string;
  kind: string;
  entryKind: string;
  happenedAt: string;
  text: string;
  fullText: boolean;
  sourceMissing: boolean;
};
export type ThreadTimeline = { entries: ThreadTimelineEntry[]; nextKey: unknown | null };
export type ThreadAppendIntent = {
  thread_id: string;
  request_id: string;
  input: string;
  expected_lead: ThreadLead;
};
export type ThreadAppendResult = {
  threadId: string;
  requestId: string;
  state: 'landed' | 'unresolved';
  reply: { eventId: string; streamId: string; sourceMissing: boolean } | null;
};
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

export function decodeThreadList(value: unknown): ThreadSummary[] {
  const response = object(value);
  if (!response || response.type !== 'thread_ledger.thread.list.ok' || !Array.isArray(response.threads)) throw new Error('Invalid thread list');
  return response.threads.map((item) => {
    const row = object(item), filing = object(row?.filing);
    if (!row || !nonempty(row.thread_id) || !nonempty(row.title) || !nonempty(row.state)) throw new Error('Invalid thread list');
    return { id: row.thread_id, title: row.title, state: row.state, lane: nonempty(filing?.home_lane) ? filing.home_lane : null, canonicalThreadId: nonempty(row.canonical_thread_id) ? row.canonical_thread_id : null, mergedInto: nonempty(row.merged_into) ? row.merged_into : null };
  });
}
export function decodeThreadShow(value: unknown, threadId: string): ThreadShow {
  const row = object(value);
  if (!row || row.type !== 'thread_ledger.thread.show.ok' || row.thread_id !== threadId || !nonempty(row.state) || (row.state !== 'unregistered' && !nonempty(row.title))) throw new Error('Invalid thread details');
  const target = object(row.append_target), filing = object(row.filing);
  const canonicalThreadId = nonempty(row.canonical_thread_id) ? row.canonical_thread_id : null;
  const mergedInto = nonempty(row.merged_into) ? row.merged_into : null;
  const eligible = row.state === 'open' && !mergedInto && (!canonicalThreadId || canonicalThreadId === threadId);
  return { id: threadId, title: nonempty(row.title) ? row.title : null, state: row.state,
    lane: nonempty(filing?.home_lane) ? filing.home_lane : null, canonicalThreadId, mergedInto,
    appendTarget: eligible && target && nonempty(target.stream_id) && nonempty(target.generation) ? { stream_id: target.stream_id, generation: target.generation } : null };
}
export function decodeThreadTimeline(value: unknown): ThreadTimeline {
  const result = object(value);
  if (!result || result.type !== 'thread_ledger.timeline.ok' || !Array.isArray(result.entries) || typeof result.paused !== 'boolean' || !object(result.reached) || typeof result.text !== 'string') throw new Error('Invalid thread timeline');
  const rows = result.entries.map(object);
  if (rows.some((row) => !row || !nonempty(row.happened_at) || !nonempty(row.subject_kind) || !nonempty(row.subject_id) || !nonempty(row.entry_kind) || typeof row.subject_stream !== 'string' || typeof row.author !== 'string' || typeof row.opening_words !== 'string' || typeof row.detail !== 'string' || typeof row.source_missing !== 'boolean' || !object(row.pointer) || (row.full_text !== undefined && (typeof row.full_text !== 'boolean' || typeof row.text !== 'string')))) throw new Error('Invalid thread timeline');
  const last = rows.at(-1);
  const expected = last ? [last.happened_at, last.subject_id, last.subject_kind, last.subject_stream] : null;
  const next = result.next_key;
  if (JSON.stringify(next) !== JSON.stringify(expected)) throw new Error('Invalid thread timeline cursor');
  return {
    entries: rows.map((row) => {
      if (!row || !nonempty(row.happened_at) || !nonempty(row.subject_kind) || !nonempty(row.subject_id) || !nonempty(row.entry_kind) || typeof row.subject_stream !== 'string') throw new Error('Invalid thread timeline');
      const fullText = (['direct_message', 'direct_reply', 'operator_message'].includes(row.subject_kind) || (row.subject_kind === 'publication' && row.entry_kind === 'publication')) && row.source_missing !== true && row.full_text === true && typeof row.text === 'string';
      return { id: JSON.stringify([row.subject_kind, row.subject_id, row.subject_stream]), kind: row.subject_kind, entryKind: row.entry_kind, happenedAt: row.happened_at, text: fullText ? row.text as string : typeof row.opening_words === 'string' ? row.opening_words : '', fullText, sourceMissing: row.source_missing === true };
    }),
    nextKey: next,
  };
}
export function decodeThreadAppend(value: unknown, intent: ThreadAppendIntent): ThreadAppendResult {
  const row = object(value);
  if (!row || row.thread_id !== intent.thread_id || row.request_id !== intent.request_id || (row.state !== 'landed' && row.state !== 'unresolved')) throw new Error('Invalid append response');
  const raw = row.reply === undefined || row.reply === null ? null : object(row.reply);
  if (row.reply != null && (!raw || !nonempty(raw.stream_id) || !(nonempty(raw.event_id) || typeof raw.event_id === 'number' && Number.isSafeInteger(raw.event_id)) || typeof raw.source_missing !== 'boolean')) throw new Error('Invalid append reply');
  return { threadId: intent.thread_id, requestId: intent.request_id, state: row.state, reply: raw ? { eventId: String(raw.event_id), streamId: raw.stream_id as string, sourceMissing: raw.source_missing as boolean } : null };
}

/** Pages arrive newest first; keep stable subjects once and present oldest first. */
export function mergeThreadTimelinePages(pages: readonly ThreadTimeline[]): ThreadTimelineEntry[] {
  const seen = new Set<string>();
  const entries: ThreadTimelineEntry[] = [];
  for (const page of pages) for (const entry of page.entries) {
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      entries.push(entry);
    }
  }
  return entries.reverse();
}

/** These request values do not dispatch or confer authority. */
export function threadListRequest() {
  return { type: 'thread_ledger.thread.list', include_context: true } as const;
}
export function threadShowRequest(threadId: string) {
  if (!nonempty(threadId)) throw new Error('Thread ID required');
  return { type: 'thread_ledger.thread.show', thread_id: threadId, include_context: true } as const;
}
export function threadTimelineRequest(threadId: string, afterKey?: unknown) {
  if (!nonempty(threadId)) throw new Error('Thread ID required');
  return { type: 'thread_ledger.timeline', thread: threadId, full: true, ...(afterKey == null ? {} : { after_key: afterKey }) } as const;
}


/** Inventory freshness is supplied by the owner; missing or stale lanes are never "No lane". */
export type ThreadLaneResolution = { kind: 'none' } | { kind: 'resolved'; laneId: string; title: string } | { kind: 'unavailable'; laneId: string };
export function resolveThreadLane(laneId: string | null, inventory: { lanes: readonly { lane_id: string; title: string }[] } | null, current: boolean): ThreadLaneResolution {
  if (laneId === null) return { kind: 'none' };
  const lane = current ? inventory?.lanes.find((item) => item.lane_id === laneId) : undefined;
  return lane && nonempty(lane.title) ? { kind: 'resolved', laneId, title: lane.title } : { kind: 'unavailable', laneId };
}
