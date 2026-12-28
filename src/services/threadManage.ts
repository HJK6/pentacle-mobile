import type { ThreadLead, ThreadShow } from './threadLedger';

/** Rename and Delete for one thread. Delete archives: the service finishes the thread and keeps its history. */
export const THREAD_RENAME = 'thread_ledger.thread.rename';
export const THREAD_ARCHIVE = 'thread_ledger.thread.archive.v1';

export function canArchiveThread(show: ThreadShow | null | undefined) {
  return show?.archive_protocol === 'thread_archive_v1' && show.state !== 'finished' && show.merged_into === null;
}

/** The agent a person sees when they ask. Another one must never be closed in its place. */
export function shownLead(show: ThreadShow): ThreadLead | null {
  const lead = show.lead as Partial<ThreadLead> | null | undefined;
  return typeof lead?.stream_id === 'string' && typeof lead.generation === 'string'
    ? { stream_id: lead.stream_id, generation: lead.generation } : null;
}

export function threadRenameRequest(threadId: string, title: string) {
  if (!threadId.trim() || !title.trim()) throw new Error('Invalid thread title');
  return { type: THREAD_RENAME, thread_id: threadId, title: title.trim() } as const;
}

export function threadArchiveRequest(show: ThreadShow, expected: ThreadLead | null) {
  const lead = shownLead(show);
  if (typeof show.revision !== 'string' || !show.revision || lead?.stream_id !== expected?.stream_id || lead?.generation !== expected?.generation)
    throw Object.assign(new Error('Thread changed'), { code: 'thread_revision_conflict' });
  if (!canArchiveThread(show)) throw Object.assign(new Error('Archive unavailable'), { code: 'thread_archive_unavailable' });
  return { type: THREAD_ARCHIVE, thread_id: show.thread_id, expected_revision: show.revision, expected_lead: lead } as const;
}

/** A request without an answer is asked again unchanged only while the thread is still as it was. */
export function repeatsArchive(frame: ReturnType<typeof threadArchiveRequest>, show: ThreadShow) {
  const lead = shownLead(show);
  return show.revision === frame.expected_revision && lead?.stream_id === frame.expected_lead?.stream_id && lead?.generation === frame.expected_lead?.generation;
}

/** A refusal proves that nothing changed. Anything else leaves the result open. */
export function threadManageRefusal(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && !['internal_error', 'thread_ledger_unavailable', 'thread_request_failed'].includes(code) ? code : null;
}

const REASONS: Readonly<Record<string, string>> = {
  thread_pending_reply: 'A message here still waits for its answer. Delete the thread after the answer arrives.',
  thread_question_pending: 'A question here still waits for your answer. Answer it first.',
  home_discussion_answer_required: 'A question here still waits for your answer. Answer it first.',
  thread_question_required: 'A question here still waits for your answer. Answer it first.',
  thread_promise_pending: 'The agent still owes you something it promised here. Delete the thread after that is done.',
  thread_commitment_pending: 'The agent still owes you something it promised here. Delete the thread after that is done.',
  thread_replacement_pending: 'This thread is changing its agent. Try again when that is done.',
  thread_revision_conflict: 'This thread just changed. Check it, then try again.',
  thread_lead_handoff_in_flight: 'This thread is changing its agent. Try again when that is done.',
  thread_accountable_lane_open: 'This thread still has open work. Finish that first.',
  thread_close_unsettled: 'The assistant still has points of this thread to settle. Delete the thread after that is done.',
  thread_show_first: 'The assistant wants to show you the result of this thread first.',
  thread_feedback_pending: 'Your feedback here is not settled yet. Delete the thread after that is done.',
  thread_report_pending: 'A report here still waits for your review.',
  thread_title_invalid: 'Use a name on one line.',
};

/** Title and text for the person. Only a refusal says that nothing happened. */
export function threadManageMessage(error: unknown, action: 'rename' | 'archive'): [string, string] {
  const code = threadManageRefusal(error), rename = action === 'rename';
  if (code) return [rename ? 'Thread not renamed' : 'Thread not deleted',
    REASONS[code] ?? `This thread cannot be ${rename ? 'renamed' : 'deleted'} right now. Nothing changed.`];
  return rename ? ['Name not confirmed', 'Could not confirm the new name. Check the connection and try again.']
    : ['Delete not confirmed', 'Could not confirm that the thread was deleted. Try again to check.'];
}
