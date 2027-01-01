import type { PentacleTranscriptItem } from 'pentacle-chat-core';

// What the saved copy of a chat keeps of the parts the live chat drew besides plain messages: rows of other kinds,
// the lines and cards at a message, and the block below the newest message. Each form holds display words only.
// It is part of the picture in `savedThreads`: nothing in it reaches the stream, a read mark, an answer or a send,
// and it is deleted with the file.

/**
 * The fields of a transcript item that a saved row may hold. Its drawing reads these and no others: no event key,
 * no number of the service, no send state, no question or notification it could answer.
 */
export const SAVED_ITEM_FIELDS = ['id', 'timestamp', 'timestampLabel', 'label', 'tone', 'provider', 'source', 'text', 'kind', 'isUser',
  'eventCase', 'displayRule', 'disclosure', 'threadOrigin', 'summary', 'laneUpdate', 'dashboardLink', 'attachments', 'voice'] as const;
export type SavedItem = Pick<PentacleTranscriptItem, typeof SAVED_ITEM_FIELDS[number]>;

/** A line under a message, as the thread's status gave it: its kind and the words the chat showed. */
export type SavedLine = { readonly kind: string; readonly words: string; /** What the line is keyed by in its row. */ readonly key: string };
/** A filing card above or below a message: the words on it. Nothing opens from it. */
export type SavedFiling = { readonly title: string; readonly detail?: string };

/** What a saved message carries besides its own words. */
export type SavedRowParts = {
  /** A row that is not a plain message of the person or the agent. Its `text` fields passed the same checks as a message. */
  readonly row?: SavedItem;
  readonly lines?: readonly SavedLine[];
  readonly filings?: { readonly above?: readonly SavedFiling[]; readonly below?: readonly SavedFiling[] };
  /** The note above a message, as the overdue one. */
  readonly notice?: string;
};

/**
 * The question card below the newest message, as words: how many questions are open here, and the one on top.
 * Never its action, never the answer of another question, never words typed so far. A card with a secret, a plan
 * or another typed body keeps its title only.
 */
export type SavedQuestionCard = {
  readonly count: number;
  /** The stream the top question came from. A refusal for that stream removes the card from every copy. */
  readonly from: string;
  /** Who asks, as the card's heading says it. */
  readonly source: string;
  readonly title?: string;
  readonly words?: string;
  readonly options?: readonly string[];
  /** The body is not kept: only the title stands in its place. */
  readonly titleOnly?: true;
};

/** The block below the newest message. */
export type SavedBelow = { readonly question?: SavedQuestionCard; /** The quiet recap of a thread, as words. */ readonly recap?: string };
