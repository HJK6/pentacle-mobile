import { decodeThreadFilings, type ThreadFilingCard } from 'pentacle-chat-core';
import type { ThreadTimelineKey } from './threadLedger';

export type StatusSource = {
  happened_at: string;
  subject_id: string;
  subject_kind: string;
  subject_stream: string;
};
type Authored = { sequence: number; saved_at: string; source: StatusSource };
export type Objective = Authored & { kind: 'objective'; text: string };
export type Scope = Authored & { kind: 'scope'; text: string };
export type Check = Authored & { kind: 'check'; check_id: string; text: string; state: 'open' | 'met' };
export type Decision = Authored & { kind: 'decision'; choice: string; reason?: string; supersedes?: number; active: boolean };
export type Progress = Omit<Authored, 'source'> & { kind: 'progress'; source: StatusSource | null } &
  ({ result: string; next: string; owner: string; outcome?: never } | { outcome: string; result?: never; next?: never; owner?: never });
export type StatusEvent = Objective | Scope | Check | Decision | Progress;
export type ThreadStatusPage = {
  // `scope` is sent only once a scope is saved.
  current: { objective: Objective | null; scope?: Scope | null; checks: Check[]; decisions: Decision[]; progress: Progress | null };
  freshness: {
    objective_present: boolean | null;
    last_visible_save_at: string | null;
    progress_at: string | null;
    operator_messages_since_save: number | null;
  };
  events: StatusEvent[];
  next_before: number | null;
  /** What was saved for filed points; only the operator's first page carries it. */
  filings?: ThreadFilingCard[];
};

export const statusSourceKey = (source: StatusSource): ThreadTimelineKey =>
  [source.happened_at, source.subject_id, source.subject_kind, source.subject_stream];

export function threadStatusRequest(threadId: string, decisions = false, before?: number) {
  if (!threadId.trim() || (before !== undefined && !positive(before))) throw new Error('Invalid status request');
  return { type: 'thread_ledger.thread.status', thread_id: threadId,
    ...(decisions ? { decisions: true } : {}), ...(before === undefined ? {} : { before }) };
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const date = (value: unknown): value is string => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 19) === value.slice(0, 19);
const nullableDate = (value: unknown) => value === null || date(value);
const source = (value: unknown): value is StatusSource => record(value) && date(value.happened_at)
  && nonempty(value.subject_id) && nonempty(value.subject_kind) && typeof value.subject_stream === 'string';

function event(value: unknown): value is StatusEvent {
  if (!record(value) || !positive(value.sequence) || !date(value.saved_at)) return false;
  if (value.kind === 'progress') {
    return (value.source === null || source(value.source))
      && (nonempty(value.outcome) ? value.result === undefined && value.next === undefined && value.owner === undefined
        : value.outcome === undefined && nonempty(value.result) && nonempty(value.next) && nonempty(value.owner));
  }
  if (!source(value.source)) return false;
  switch (value.kind) {
    case 'objective': case 'scope': return nonempty(value.text);
    case 'check': return nonempty(value.check_id) && nonempty(value.text) && (value.state === 'open' || value.state === 'met');
    case 'decision': return nonempty(value.choice) && typeof value.active === 'boolean'
      && (value.reason === undefined || typeof value.reason === 'string')
      && (value.supersedes === undefined || positive(value.supersedes) && value.supersedes < value.sequence);
    default: return false;
  }
}

function descending(events: readonly StatusEvent[], before?: number) {
  return events.every((entry, index) => entry.sequence < (index ? events[index - 1].sequence : before ?? Infinity));
}

export function decodeThreadStatus(value: unknown, threadId: string, requestId: string, decisions = false, before?: number): ThreadStatusPage | null {
  if (!record(value) || value.type !== 'thread_ledger.thread.status.ok' || value.thread_id !== threadId || value.request_id !== requestId
    || !record(value.current) || !record(value.freshness) || !Array.isArray(value.events)
    || value.events.length > 25 || !value.events.every(event) || !descending(value.events, before)
    || (decisions && !value.events.every(entry => entry.kind === 'decision'))
    || (value.next_before !== null && (!positive(value.next_before) || value.next_before !== value.events.at(-1)?.sequence))) return null;
  const { objective, scope, checks, decisions: active, progress } = value.current;
  if (objective !== null && (!event(objective) || objective.kind !== 'objective')
    || scope != null && (!event(scope) || scope.kind !== 'scope')
    || progress !== null && (!event(progress) || progress.kind !== 'progress')
    || !Array.isArray(checks) || !checks.every(check => event(check) && check.kind === 'check')
    || new Set(checks.map(check => check.check_id)).size !== checks.length
    || !Array.isArray(active) || active.length > 2 || !active.every(entry => event(entry) && entry.kind === 'decision' && entry.active)
    || !descending(active)) return null;
  const f = value.freshness;
  if (!(f.objective_present === null || typeof f.objective_present === 'boolean')
    || !nullableDate(f.last_visible_save_at) || !nullableDate(f.progress_at)
    || !(f.operator_messages_since_save === null || f.operator_messages_since_save === 0 || positive(f.operator_messages_since_save))) return null;
  if ((f.objective_present === true) !== (objective !== null) || (progress?.saved_at ?? null) !== f.progress_at
    || (f.last_visible_save_at === null && (objective || scope || checks.length || active.length || progress || value.events.length || f.operator_messages_since_save !== null))) return null;
  const filings = decodeThreadFilings(value.filings);
  return { current: { objective, ...(scope ? { scope } : {}), checks, decisions: active, progress }, freshness: f, events: value.events, next_before: value.next_before,
    ...(filings.length ? { filings } : {}) } as ThreadStatusPage;
}
