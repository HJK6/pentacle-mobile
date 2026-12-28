import type { ThreadLead, ThreadShow } from './threadLedger';
import { modelDisplayName } from './modelDisplay';
import { shownLead, threadManageRefusal } from './threadManage';

/** Another agent for one thread. The service carries it out; the phone asks once and shows the state it reports. */
export const THREAD_REPLACE = 'thread_ledger.thread.replace.v1';
export const THREAD_REPLACE_DISMISS = 'thread_ledger.thread.replace.dismiss.v1';

export type ReplaceTarget = { host: string; provider: string; model: string; effort: string; catalog_version: string; resolution_source: string; account?: string };
export type ReplaceChoice = { target: ReplaceTarget; prompt?: string };
export type Replacement = { id: string; state: 'running' | 'failed' | 'complete' | 'desk'; name: string; start: number; choice?: ReplaceChoice };

const RUNNING = ['pausing', 'starting', 'confirming', 'moving', 'closing'];
const CHOICE = ['host', 'provider', 'model', 'effort', 'catalog_version', 'resolution_source'] as const;
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

/** "6.3 Astra" is the model, "Astra" the agent. */
export const agentName = (model: string | null | undefined) => text(model) ? modelDisplayName(model).replace(/^\d+(?:\.\d+)* (?=[A-Za-z])/, '') : '';

// The first report of an operation sets its clock. A later one can only be late, so it never sets it back.
const starts = new Map<string, number>();

/** The same operation in the same state is the same value, whatever its elapsed time says. */
export function readReplacement(show: ThreadShow | null | undefined, now = performance.now()): Replacement | null {
  const row = show?.replacement as Record<string, unknown> | null | undefined;
  if (!row || !text(row.operation_id) || !text(row.state)) return null;
  const elapsed = typeof row.elapsed_ms === 'number' && row.elapsed_ms > 0 ? row.elapsed_ms : 0;
  const start = Math.min(now - elapsed, starts.get(row.operation_id) ?? Infinity);
  if (starts.size > 50) starts.clear();
  starts.set(row.operation_id, start);
  const target = row.target as ReplaceTarget | undefined;
  return { id: row.operation_id, start, name: agentName(target?.model),
    state: RUNNING.includes(row.state) ? 'running' : row.state === 'failed' || row.state === 'complete' ? row.state : 'desk',
    ...(target && CHOICE.every(key => text(target[key])) && { choice: { target, ...(text(row.prompt) && { prompt: row.prompt }) } }) };
}

export const canReplaceAgent = (show: ThreadShow | null | undefined) =>
  show?.replacement_protocol === 'thread_replace_v1' && show.state === 'open' && !!shownLead(show);

/** While its agent changes, and after another one took over, messages go to the thread itself. */
export function leadsByThread(show: ThreadShow | null | undefined) {
  const row = show?.replacement as { operation_id?: unknown; state?: unknown } | null | undefined;
  return !!show && !show.chat && show.state === 'open' && text(row?.operation_id) && text(row?.state) && row!.state !== 'failed';
}

export function replaceRequest(threadId: string, lead: ThreadLead | null, { target, prompt }: ReplaceChoice) {
  if (!lead) throw Object.assign(new Error('Thread changed'), { code: 'thread_revision_conflict' });
  return { type: THREAD_REPLACE, thread_id: threadId, expected_lead: lead, target, ...(text(prompt) && { prompt }) } as const;
}
export function dismissReplaceRequest(threadId: string, operationId: string) {
  return { type: THREAD_REPLACE_DISMISS, thread_id: threadId, operation_id: operationId } as const;
}

const REASONS: Readonly<Record<string, string>> = {
  thread_replacement_unchanged: 'This agent already runs with that choice. Pick another model, account, effort or machine.',
  thread_replacement_pending: 'This thread is already changing its agent.',
  thread_replacement_unavailable: 'The agent of this thread cannot be changed here.',
  thread_revision_conflict: 'The agent of this thread just changed. Close this and check the thread.',
  spawn_catalog_version_conflict: 'The models changed. Check the selection and try again.',
};
export function replaceMessage(error: unknown) {
  const code = threadManageRefusal(error);
  return code ? REASONS[code] ?? 'The agent could not be changed. Check the selection and try again.'
    : 'Could not confirm the change. Try again to check.';
}
/** The picker keeps its request only while the outcome is open. */
export const replaceError = (error: unknown) => Object.assign(new Error(replaceMessage(error)), { errorCode: threadManageRefusal(error) ?? '' });
