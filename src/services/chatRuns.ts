import type { PentacleEvent, PentacleStreamState } from 'pentacle-chat-core';

/**
 * The confirmed rows a chat holds are one run: every row the service has between the Load earlier position (or, before
 * a first answer, `oldest`) and `newest` was taken into the chat. Rows the store does not keep count too.
 */
export type ChatRun = {
  oldest?: number;
  newest?: number;
  /** Held since an earlier connection. No row is stored until one newest answer shows how it joins. */
  undecided: boolean;
  /** A reader held a cut: the number above which rows are missing. It stands in for `newest` until the chat is decided. */
  cutAbove?: number;
  /** Rows of the present connection that wait for that answer, in the order they came. */
  waiting: PentacleEvent[];
  /** The newest row thrown out of a full waiting list. An answer that ends below it decides nothing. */
  thrownOut?: number;
  /** Rows have waited long enough to be shown without an answer. */
  overdue?: boolean;
  showTimer?: ReturnType<typeof setTimeout>;
  /** In front and without an answer for long enough to say so, and the time until then. */
  slow?: boolean;
  slowTimer?: ReturnType<typeof setTimeout>;
  /** Failed reads in a row, and the next one. */
  failures: number;
  retryTimer?: ReturnType<typeof setTimeout>;
  /** The read all rows held came from. Only its own pieces are stored as they come. */
  filledBy?: string;
  /** A number of its own for this run, another one after each cut. An older page asked under another number is dropped. */
  cuts: number;
  /** The phone's own messages whose confirming row lies below the position: kept, not shown. */
  sentBelow: PentacleEvent[];
};

export const WAITING_ROWS_MAX = 1200;
export const WAITING_ROWS_SHOWN_AFTER_MS = 15_000;
export const CHAT_BEHIND_SHOWN_AFTER_MS = 3000;
const READ_PAUSES_MS = [0, 1000, 3000];
/** The pause before a failed newest read is asked again: at once, 1, 3 and then every 10 seconds. */
export const newestReadPause = (failures: number) => READ_PAUSES_MS[failures] ?? 10_000;

let cuts = 0;
export const nextCut = () => ++cuts;

export function chatRunFrom(events: readonly PentacleEvent[]): ChatRun {
  const run: ChatRun = { undecided: false, waiting: [], failures: 0, cuts: nextCut(), sentBelow: [] };
  for (const event of events) noteInRun(run, confirmedSeq(event));
  return run;
}

export function noteInRun(run: ChatRun, seq: number | undefined) {
  if (seq === undefined) return;
  run.oldest = Math.min(run.oldest ?? seq, seq);
  run.newest = Math.max(run.newest ?? seq, seq);
}

/** A cut that has to wait for a reader: what the answer was compared with is kept, the answer is not. */
export function holdCut(run: ChatRun, oldest: number, number: number | undefined) {
  if (run.undecided) run.cutAbove ??= run.newest;
  else run.cutAbove = number !== undefined && oldest > number ? number : run.newest;
  run.undecided = true;
  run.filledBy = undefined;
}

/** The service's number of a held row; for a message of the phone, of the row that confirmed it. */
export function confirmedSeq(event: PentacleEvent): number | undefined {
  const seq = event.client_origin === true ? event.correlatedDaemonSeq : event.daemon_seq;
  return typeof seq === 'number' && Number.isFinite(seq) ? seq : undefined;
}

/** A transcript row with its number. Drafts and the working state are not rows. */
export function isNumberedRow(event: PentacleEvent) {
  const kind = String(event.kind || '').toUpperCase();
  return kind !== 'DRAFT' && kind !== 'WORKING' && typeof event.daemon_seq === 'number' && Number.isFinite(event.daemon_seq);
}

/** The chat in front while newer rows may be missing: how many wait, and whether it has taken long enough to say so. */
export type ChatBehind = { streamId: string; waiting: number; slow: boolean };
// The stream service keeps it in the state, so that a mounted screen sees the change.
export type ChatBehindState = PentacleStreamState & { chatBehind?: ChatBehind };

export function selectChatBehind(snapshot: PentacleStreamState): ChatBehind | undefined {
  return (snapshot as ChatBehindState).chatBehind;
}

export type NewestAnswer = { oldest?: number; newest?: number; count: number; limit?: number };
/** `merge` stores what the chat lacks, `cut` also takes out every confirmed row below the answer. */
export type NewestVerdict = 'failed' | 'below' | 'merge' | 'cut';

/** How a valid newest answer meets the run. `number` is the newest row at the time the read was sent. */
export function judgeNewestAnswer(
  run: ChatRun, position: number | undefined, answer: NewestAnswer, number: number | undefined,
): NewestVerdict {
  const { oldest, newest, count, limit } = answer;
  const full = !!limit && count >= limit;
  if (run.thrownOut !== undefined && !(newest !== undefined && newest >= run.thrownOut)) return 'failed';
  // An empty answer does not know a row that waits: that one is of an earlier session, and others may be missing before it.
  if (oldest === undefined || newest === undefined)
    return run.undecided && run.waiting.some((event) => event.daemon_seq > run.newest!) ? 'failed' : 'merge';
  if (!run.undecided) {
    if (position !== undefined && newest < position) return 'below';
    return full && ((number !== undefined && oldest > number) || (run.newest !== undefined && oldest > run.newest)) ? 'cut' : 'merge';
  }
  if (newest < (position ?? run.oldest!)) return 'failed';
  // Rows held above a held cut: an answer that ends below them leaves a gap to them.
  if (run.cutAbove !== undefined && newest < run.newest!) return 'failed';
  if (oldest <= (run.cutAbove ?? run.newest!)) return 'merge';
  if (full) return 'cut';
  // Without a limit nobody knows whether older rows are missing.
  return limit ? 'merge' : 'failed';
}
