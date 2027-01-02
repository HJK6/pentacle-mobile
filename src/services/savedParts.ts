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

/**
 * A line under a message, as the thread's status gave it: the mark of its kind and the words the chat showed.
 * `met` is the state of a check, `inactive` a decision that no longer holds.
 */
export type SavedLine = { /** What the line is keyed by in its row. */ readonly key: string; readonly kind: string; readonly label: string;
  readonly title?: string; readonly aside?: string; readonly met?: true; readonly inactive?: true };
/** A filing card above or below a message: one mark and a line for each thing it saved. Nothing opens from it. */
export type SavedFiling = { readonly items: readonly { readonly label: string; readonly name: string; /** The live line has an arrow. */ readonly opens?: true }[] };
/**
 * An answered question as its card shows it closed: who asked, what, and the answer that was sent.
 * Never a secret answer: such a card is not kept.
 */
export type SavedAnswered = { /** The stream that asked, for its mark. */ readonly from?: string; /** The icon key of its lane, when the mark is the lane's. */ readonly lane?: string; readonly source: string; readonly header: string;
  readonly kind?: { readonly kind: string; readonly subkind?: string }; readonly words?: string; readonly selected: readonly string[];
  /** More than one choice could be taken, which gives the taken ones another mark. */ readonly multi?: true; readonly text?: string; readonly note?: string };

/** What a saved message carries besides its own words. */
export type SavedRowParts = {
  /** A row that is not a plain message of the person or the agent. Its `text` fields passed the same checks as a message. */
  readonly row?: SavedItem;
  readonly lines?: readonly SavedLine[];
  readonly filings?: { readonly above?: readonly SavedFiling[]; readonly below?: readonly SavedFiling[] };
  /** The note above a message, as the overdue one. */
  readonly notice?: string;
  /** The row is the closed card of an answered question. */
  readonly answered?: SavedAnswered;
  /** The thread label of the message showed the Reply arrow. */
  readonly reply?: true;
};

/** One block of a typed card, as words and numbers. A link keeps its label and not its address, and a picture is no block here. */
export type SavedCardBlock =
  | { readonly type: 'amount'; readonly value: string; readonly caption: string }
  | { readonly type: 'facts'; readonly rows: readonly { readonly label: string; readonly value: string }[] }
  | { readonly type: 'text'; readonly text: string; readonly label?: string }
  | { readonly type: 'flag'; readonly text: string }
  | { readonly type: 'meter'; readonly value: number; readonly cap: number; readonly proposed?: number; readonly caption: string }
  | { readonly type: 'steps'; readonly items: readonly string[] }
  | { readonly type: 'list'; readonly style: 'check' | 'bullet'; readonly label: string; readonly items: readonly string[] }
  | { readonly type: 'link'; readonly label: string }
  | { readonly type: 'preview'; readonly title: string; readonly body: string; readonly meta?: string; readonly label?: string };
/**
 * The body of a typed card as it is drawn before anything is chosen: the words of the question and of its card.
 * Never the value a choice would send: the recommended choice is kept as its place in the list.
 */
export type SavedTypedCard = {
  readonly prompt: string;
  readonly header?: string;
  /** More than one choice can be taken. */
  readonly multi?: true;
  readonly deadline?: string;
  readonly recommended?: number;
  readonly blocks?: readonly SavedCardBlock[];
  readonly after?: readonly SavedCardBlock[];
  /** The card's own field for a number or for words. A field for a code is private and not kept. */
  readonly input?: { readonly type: 'number' | 'text'; readonly units?: readonly string[]; readonly placeholder?: string };
  readonly options: readonly { readonly label: string; readonly description?: string; readonly group?: string; readonly chip?: string;
    /** A choice with a number of its own: the stepper shows where it starts. */
    readonly entry?: { readonly unit: string; readonly min: number; readonly max: number; readonly step: number; readonly initial: number } }[];
};

/**
 * The question card below the newest message, as words: how many questions are open here, and the one on top.
 * Never its action, never the answer of another question, never words typed so far. A typed card keeps its body
 * in `typed`. A card with a secret, a code, a plan, a report, a review or a picture keeps its title only.
 */
export type SavedQuestionCard = {
  readonly count: number;
  /** The stream the top question came from. A refusal for that stream removes the card from every copy. */
  readonly from: string;
  /** Who asks, as the card's heading says it. */
  readonly source: string;
  readonly title?: string;
  readonly words?: string;
  /** The choices as the card lists them. Which one a tap would send is not kept. */
  readonly options?: readonly { readonly label: string; readonly description?: string }[];
  /** The question is answered in words: an empty field and a notes field stand under it. */
  readonly field?: true;
  /** The buttons of the footer that this question has. They are drawn and do nothing. */
  readonly later?: true;
  readonly skip?: true;
  /** The icon key of the lane mark in the heading. */
  readonly lane?: string;
  /** A typed card names its kind in the heading in place of its number. */
  readonly kind?: { readonly kind: string; readonly subkind?: string };
  /** The body of a typed card. Then `words`, `options` and `field` are not used. */
  readonly typed?: SavedTypedCard;
  /** The body is not kept: only the title stands in its place. */
  readonly titleOnly?: true;
};

/** The block below the newest message. */
export type SavedBelow = { readonly question?: SavedQuestionCard; /** The quiet recap of a thread, as the note words it. */ readonly recap?: string;
  /** The line under the recap that says what comes next. */ readonly next?: string;
  /** How many questions wait, as the button of the front desk counts them. */ readonly asked?: number };
