import type { ThreadShow } from './threadLedger';

/** What a quiet conversation settled, saved by its lead. The original messages stay where they are. */
export type ThreadRecap = { revision: string; summary: string; owner: string; next: string;
  /** Its newest source. Times in the text are read from there. */ at: string };

const words = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
// The service writes UTC times. A date that does not exist would otherwise be read as another day.
const instant = (value: unknown) => typeof value === 'string'
  && /^(?!0000)\d{4}-\d\d-\d\dT[0-2]\d:[0-5]\d:[0-5]\d(?:\.\d{1,6})?Z$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 19) === value.slice(0, 19);

/** Only the contextual show can supply the text. Anything still owed or unreadable shows the ordinary conversation. */
export function quietRecap(show: ThreadShow | null | undefined): ThreadRecap | undefined {
  const rolling = show?.rolling as Record<string, unknown> | null | undefined;
  const recap = rolling?.recap as Record<string, unknown> | null | undefined;
  if (!show || !rolling || !recap || show.state !== 'open' || show.merged_into || show.canonical_thread_id !== show.thread_id
    || show.waiting || rolling.hold || rolling.proposal
    || [show.waiting_for_operator, show.held].some(rows => rows != null && !(Array.isArray(rows) && !rows.length))
    || !Array.isArray(rolling.question_ids) || rolling.question_ids.length
    || !words(recap.revision) || !words(recap.summary) || typeof recap.owner !== 'string' || typeof recap.next !== 'string'
    || !Array.isArray(recap.sources) || !recap.sources.length || !recap.sources.every(source =>
      words(source?.subject_kind) && words(source.subject_stream) && words(source.subject_id) && instant(source.happened_at))) return;
  // The service orders the sources by when they happened.
  return { revision: recap.revision, summary: recap.summary, owner: recap.owner, next: recap.next, at: recap.sources.at(-1).happened_at };
}
