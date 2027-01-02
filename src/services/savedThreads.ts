import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { LANE_ICON_FALLBACK, LANE_ICON_KEYS, decodeMessageSummary, parseDashboardLinkEvent, parseLaneUpdateEvent, parseMarkdown, parseNotificationAnswerNotice, parsePentacleQuestionAnswerText,
  peekEventsForStream, privateQuestionCard, selectSessionDetail, splitFencedText, threadAnswerId, type ChatAttachment, type PentacleNotification, type PentacleTranscriptItem } from 'pentacle-chat-core';
import { ASSISTANT_STREAM_ID, givenAssistantName, keepAssistantName, selectAssistantIdentity } from './assistantIdentity';
import { getHostTheme } from '../config/local';
import { threadFilmMedia } from './chatFilm';
import { selectChatBehind } from './chatRuns';
import * as stream from './pentacleStream';
import type { SavedAnswered, SavedBelow, SavedCardBlock, SavedFiling, SavedItem, SavedLine, SavedQuestionCard, SavedRowParts, SavedTypedCard } from './savedParts';
import { threadChatCache } from './threadChatCache';
import { mergeThreadTimelinePages, threadEntryBody, threadEntryPresentation, threadQualifiedLead, type ThreadLead, type ThreadOverview, type ThreadTimeline, type ThreadTimelineEntry } from './threadLedger';
import { threadInputRowId } from './threadSendProtocol';
import { threadReceipts, threadEchoSent, threadHistorySent } from './threadTurnPresentation';
import { swatchHue } from './threadLaneColors';
import { questionSourceLane } from '../components/questions/questionSourceLane';
import { threadListCache } from './threadListCache';
import { getUserPreference } from './userPreferences';
import { voiceScopeHash } from './voiceTakeStore';

// What the app shows of the threads after a restart and offline: the list, the front desk chat and the
// threads opened last, as words in one file that iOS encrypts while the phone is locked and no backup
// takes. A chat keeps every part that its screen showed: its rows, the lines and cards at them and the block below
// them (`savedParts`). It is only a picture. Nothing in it reaches the stream, a composer, a read mark or a send.
//
// It holds what the service has confirmed to this phone, for one account on one server under one protection
// mode of Home. A refusal, a sign-out or another account deletes it in the same step, before anything is
// awaited or drawn. A refusal, also one of the whole list, forgets every source a later write could use, and
// nothing is written again before the service has accepted the phone on a new connection.
//
// A value shown with See or entered in a secret card is never a message, so it never gets here. A credential
// written into an ordinary message is left out when its form shows it (`looksSecret`). That is a second net:
// one that looks like ordinary words cannot be recognised. A private question leaves no row and no answer here.

export const SAVED_LIST_ROWS = 200;
export const SAVED_THREADS = 20;
export const SAVED_MESSAGES = 50;
export const SAVED_TEXT = 8_000;
export const SAVED_BYTES = 1024 * 1024;
export const SAVED_FOR = 7 * 24 * 60 * 60_000;
const SAVED_LINE = 500;
/** Lines, cards, choices or files of one row. */
const SAVED_PARTS = 40;
/** What is left of a card or a tool row when the file is too big. */
const SAVED_SHORT = 200;
const WRITE_EVERY = 30_000;
const CLOCK_SLACK = 5 * 60_000;
export const NOT_SAVED = 'Not saved on this phone.';

/** With a `row` the words are in it, and `text` is empty. */
export type SavedMessage = SavedRowParts & { /** The ID of the live row, for one that has parts of its own. */ readonly id?: string;
  /** A row that the chat puts between those of its history, as the answer to a question. */ readonly added?: true;
  readonly mine: boolean; readonly sent?: true; readonly at?: string; readonly text: string;
  /** The short points the chat shows instead of a long message of the person. */ readonly points?: string;
  /** The thread an agent's message came from, as the live chat labels it. */ readonly origin?: { readonly threadId: string; readonly title: string; readonly colorKey?: string; /** The message it answers. */ readonly quote?: string };
  /** The threads a message was sent to. */ readonly to?: readonly string[] };
/** Oldest first. `at` is when the service last confirmed it. */
export type SavedChat = { readonly at: number; readonly rows: readonly SavedMessage[]; readonly below?: SavedBelow;
  readonly thread?: string; /** The agent and generation of a thread that is an agent's chat. */ readonly chat?: readonly [string, string] };
type SavedRow = { readonly id: string; readonly title: string; readonly at?: string; readonly preview?: string;
  /** The lane colour the list last showed for it, so the next start shows the same one. */ readonly color?: string;
  /** It waited for the person, which puts it first and gives it its dot. */ readonly waiting?: true;
  /** The lane name the list last showed for it; null is no lane. Left out while the list did not know it. */ readonly lane?: string | null };
type SavedList = { readonly at: number; readonly filtered: boolean; readonly rows: readonly SavedRow[] };
/** Version 1 also kept messages in a form that the chat does not show, so nothing but its list is used. Version 3 has plain messages only. */
type Saved = { readonly v: 1 | 2 | 3 | 4; readonly scope: string; readonly protectedHome?: boolean; readonly list?: SavedList;
  /** What the front desk is called. */ readonly homeName?: string; readonly home?: SavedChat; /** The one opened last comes first. */ readonly chats: readonly SavedChat[] };

/**
 * A deletion that is still to do: of the whole file, or of these threads and agents' chats. Before it is done nothing
 * is read. A scope stands for the whole copy of that account and server, and before an ID it limits the ID to that copy.
 */
type Owed = 'all' | readonly string[];
/** One file. `remove`, `write` and `owe` answer true only when it is done. */
export type SavedThreadsIO = {
  read(): string | null | 'locked';
  write(text: string): boolean;
  remove(): boolean;
  /** Left by an earlier run, or by this one. */
  owed(): Owed | 'unknown';
  owe(what: Owed): boolean;
};

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY/,
  /\b(?:sk|pk|rk)[-_](?:[a-z]+[-_])*[A-Za-z0-9_-]{16,}/,
  /\b(?:gh[pousr]_|github_pat_|glpat-|xox[a-z]-|npm_|hf_|dop_v1_|shpat_)[A-Za-z0-9_-]{10,}/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bAIza[A-Za-z0-9_-]{30,}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /\bpentacle-auth-v\d+:/i,
  /\b(?:bearer|basic)\s+[A-Za-z0-9+/_.=-]{12,}/i,
  /\/\/[^\s/:@]+:[^\s/@]+@/,
  // A name for a credential with its value behind it. After "is" only a value with a digit counts: "the token is expired" stays.
  /(?:pass(?:word|wd|phrase|code)|secret|token|(?:api|access|private)[ _-]?key|credential|(?<![a-z])(?:pass|pin|otp|cv[vc]2?|csc))s?["'`*\]]*\s*(?:[:=]+\s*["'`*]*[^\s"'`*]{3,}|\bis\b:?\s*["'`*]*(?=[^\s"'`*]*\d)[^\s"'`*]{3,})/i,
  // Short numbers that a name of their own makes a credential, and the number of a card.
  /(?<![a-z])(?:pin|otp|cv[vc]2?|csc|(?:security|verification|confirmation|login|sign-in|one-time|2fa) code)\W{0,3}(?:(?:is|was|number|code)\W{1,3})?\d{3,8}(?!\d)/i,
  /(?<!\d)(?:\d{4}[ -]){3}\d{4}(?!\d)/,
  /[?&#](?:token|code|key|secret|enroll(?:ment)?|credential)=[^\s&#]{8,}/i,
];
export const looksSecret = (text: string) => SECRETS.some(form => form.test(text));

/** Checked as a whole, and only then shortened. Never ends in half a character. */
function plain(text: string, limit: number) {
  if (looksSecret(text)) return NOT_SAVED;
  return text.length <= limit ? text : text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '');
}

/** What the chat makes of a text, piece by piece: the kinds, links and words in their order. */
function pieces(text: string, mine: boolean) {
  const flat = (part: unknown, at: string): string[] => part && typeof part === 'object'
    ? Object.entries(part).flatMap(([key, value]) => flat(value, `${at}.${key}`)) : [`${at}:${part}`];
  // An empty code block is drawn as a space.
  return flat(mine ? parsePentacleQuestionAnswerText(text) ?? splitFencedText(text).map(({ source, code }) => code === null ? { words: source } : { code: code || ' ' })
    : parseMarkdown(text).map(block => block.type === 'code_block' ? { ...block, text: undefined, code: block.text || ' ' } : block), '');
}
/**
 * The words of a message. A long one ends between two words, and never inside a mark, a link or a row of a table: what is
 * left has to read as the beginning of the whole message does. After 40 marks in a row it gives up more words at once.
 */
function messageWords(text: string, mine: boolean) {
  const start = plain(text, SAVED_TEXT);
  if (start === text || start === NOT_SAVED) return start;
  const whole = pieces(text, mine);
  const space = text.slice(0, SAVED_TEXT + 1).search(/\s\S*$/);
  let cut = space > SAVED_TEXT / 2 ? text.slice(0, space).trimEnd() : start;
  for (let tries = 0; cut && tries < 50; tries++) {
    const left = pieces(cut, mine);
    if (left.every((piece, index) => index < left.length - 1 ? piece === whole[index] : whole[index]?.startsWith(piece))) return cut;
    const end = tries < 40 ? Math.max(...[...'\n*_`[|'].map(mark => cut.lastIndexOf(mark))) : cut.lastIndexOf(' ', cut.length - SAVED_TEXT / 10);
    cut = cut.slice(0, Math.max(end, 0)).trimEnd();
  }
  return NOT_SAVED;
}

const shortPoints = (text: string, summary?: { readonly text: string }) => summary && !looksSecret(text) && !looksSecret(summary.text)
  ? { points: plain(summary.text, SAVED_TEXT) } : {};

const ID = /^[\w:.-]{1,128}$/;
const plainId = (value: unknown): value is string => typeof value === 'string' && ID.test(value) && !looksSecret(value);
/** Written anew from the time it names, so no other text gets through. */
function when(value: unknown): string | undefined {
  const at = typeof value === 'string' || typeof value === 'number' ? new Date(value) : undefined;
  return at && Number.isFinite(at.getTime()) ? at.toISOString() : undefined;
}
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const words = (value: unknown, limit: number): value is string => typeof value === 'string' && value.length <= limit;
const optional = (value: unknown, limit: number) => value === undefined || words(value, limit);
const moment = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

// The forms of `savedParts` are built field by field, from the screen and from the file alike, so nothing they do not
// name gets in. What the screen gives is checked for credentials and shortened. In the file a wrong field is damage.
type Read = { text(value: unknown, limit: number): string; code(value: unknown): string; list(value: unknown): readonly unknown[] };
const wrong = (): never => { throw new Error('not a saved part'); };
const isCode = (value: unknown): value is string => typeof value === 'string' && /^[\w:. -]{0,64}$/.test(value) && !looksSecret(value);
const fromScreen: Read = { text: (value, limit) => typeof value === 'string' ? plain(value, limit) : wrong(), code: value => isCode(value) ? value : '',
  list: value => Array.isArray(value) ? value.slice(0, SAVED_PARTS) : wrong() };
const fromFile: Read = { text: (value, limit) => words(value, limit) ? value : wrong(), code: value => isCode(value) ? value : wrong(),
  list: value => Array.isArray(value) && value.length <= SAVED_PARTS ? value : wrong() };
const fields = (value: unknown) => record(value) ? value : wrong();
const some = <T>(value: unknown, make: (value: unknown) => T) => value === undefined ? undefined : make(value);
const yes = (value: unknown): true => value === true || wrong();
const idOf = (value: unknown) => plainId(value) ? value : wrong();
const amount = (value: unknown) => moment(value) && value >= 0 ? value : wrong();
/** Without the fields that are not there. */
const filled = <T extends object>(of: T) => Object.fromEntries(Object.entries(of).filter(([, value]) => value !== undefined)) as T;
const attempt = <T>(make: () => T): T | undefined => { try { return make(); } catch { return undefined; } };

const TONES: readonly string[] = ['user', 'agent', 'assistant', 'tool', 'thinking', 'system'];
/** The rules by which the chat draws a row. Hidden rows and drafts have others. */
const DRAWN = /^(?:bubble|activity|terminal|system):[a-z-]{1,40}$/;

/** What the bubble of a photo, a file or a film is drawn from. Only a film is not one without the ID of its upload. */
function savedFile(value: unknown, read: Read): ChatAttachment {
  const { key, mime, filename, size, width, height, duration_ms, upload_id, still } = fields(value);
  if (typeof mime !== 'string' || !/^[\w.+-]{1,60}\/[\w.+-]{1,90}$/.test(mime)) return wrong();
  const film = mime.startsWith('video/');
  return filled({ key: idOf(key), mime, filename: some(filename, name => read.text(name, SAVED_LINE)), size: some(size, amount), width: some(width, amount), height: some(height, amount),
    duration_ms: some(duration_ms, amount), upload_id: film ? some(upload_id, idOf) : undefined, still: some(film ? still : undefined, of => {
      const picture = fields(of);
      return { key: idOf(picture.key), mime: picture.mime === 'image/jpeg' ? picture.mime : wrong(), bytes: amount(picture.bytes), width: amount(picture.width), height: amount(picture.height) };
    }) });
}
/** The thread label of a row, with the words of the message it answers and no way to find that message. */
function savedLabel(value: unknown, read: Read): PentacleTranscriptItem['threadOrigin'] {
  const { direction, threadId, threadIds, title, colorKey, parent } = fields(value);
  if (direction === 'for') return { direction, threadIds: read.list(threadIds).map(idOf) };
  if (direction !== 'from') return wrong();
  return filled({ direction: 'from' as const, threadId: idOf(threadId), title: some(title, of => read.text(of, SAVED_LINE)), colorKey: some(colorKey, read.code),
    parent: some(parent, of => ({ streamId: '', messageId: '', daemonSeq: 0, preview: read.text(fields(of).preview ?? '', SAVED_LINE) })) });
}
function savedItem(value: unknown, read: Read): SavedItem {
  const of = fields(value), { text, code } = read;
  const rule = code(of.displayRule), tone = code(of.tone);
  if (!DRAWN.test(rule) || !TONES.includes(tone) || typeof of.isUser !== 'boolean') return wrong();
  return filled({ id: text(of.id, SAVED_LINE), timestamp: some(of.timestamp, at => when(at) ?? wrong()), timestampLabel: text(of.timestampLabel, 64), label: text(of.label, SAVED_LINE),
    tone: tone as SavedItem['tone'], provider: code(of.provider), source: code(of.source), text: text(of.text, SAVED_TEXT), kind: code(of.kind), isUser: of.isUser, eventCase: code(of.eventCase),
    displayRule: rule as SavedItem['displayRule'],
    disclosure: some(of.disclosure, shown => {
      const { mode, previewText, previewTail, expandable } = fields(shown);
      // The saved row is closed and does not open, so the words behind it are not kept.
      return mode === 'collapsed-preview' && typeof expandable === 'boolean'
        ? { mode, previewText: text(previewText, SAVED_LINE), previewTail: text(previewTail, SAVED_LINE), expandable, expandedText: '' } : wrong();
    }),
    threadOrigin: some(of.threadOrigin, origin => savedLabel(origin, read)),
    summary: some(of.summary, points => { const { text: short, revision } = fields(points); return { text: text(short, SAVED_TEXT), revision: amount(revision) }; }),
    laneUpdate: some(of.laneUpdate, lane => {
      const update = parseLaneUpdateEvent({ publish_kind: 'lane_update', raw: { lane_update: lane } }) ?? wrong();
      // The card shows neither its ids, its source nor the states of the lane.
      return { update_id: '-', lane_id: '-', kind: update.kind, title: text(update.title, SAVED_LINE), summary: text(update.summary, SAVED_TEXT), ts: when(update.ts) ?? '',
        source: { type: '', id: '' }, state: null, prior_state: null, owner_kind: null };
    }),
    dashboardLink: some(of.dashboardLink, board => {
      const link = parseDashboardLinkEvent({ raw: { dashboard_link: board } }) ?? wrong();
      return filled({ ...link, title: some(link.title, name => text(name, SAVED_LINE)), subtitle: some(link.subtitle, name => text(name, SAVED_LINE)) });
    }),
    attachments: some(of.attachments, files => read.list(files).map(file => savedFile(file, read))),
    voice: some(of.voice, voice => ({ duration_s: amount(fields(voice).duration_s) })) });
}
const savedLines = (value: unknown, read: Read): readonly SavedLine[] => read.list(value).map(line => {
  const of = fields(line);
  return filled({ key: read.text(of.key, SAVED_LINE), kind: read.code(of.kind), label: read.text(of.label, SAVED_TEXT), title: some(of.title, title => read.text(title, SAVED_TEXT)),
    aside: some(of.aside, aside => read.text(aside, SAVED_TEXT)), met: some(of.met, yes), inactive: some(of.inactive, yes) });
});
function savedFilings(value: unknown, read: Read): SavedRowParts['filings'] {
  const { above, below } = fields(value);
  const cards = (of: unknown): readonly SavedFiling[] => read.list(of).map(card => ({ items: read.list(fields(card).items).map(item => {
    const { label, name, opens } = fields(item);
    return filled({ label: read.text(label, SAVED_LINE), name: read.text(name, SAVED_LINE), opens: some(opens, yes) });
  }) }));
  return filled({ above: some(above, cards), below: some(below, cards) });
}
const savedKind = (value: unknown, read: Read) => { const { kind, subkind } = fields(value); return filled({ kind: read.code(kind), subkind: some(subkind, read.code) }); };
function savedAnswered(value: unknown, read: Read): SavedAnswered {
  const of = fields(value), long = (text: unknown) => read.text(text, SAVED_TEXT);
  return filled({ from: some(of.from, idOf), lane: some(of.lane, read.code), source: read.text(of.source, SAVED_LINE), header: long(of.header), kind: some(of.kind, kind => savedKind(kind, read)), words: some(of.words, long),
    selected: read.list(of.selected).map(label => read.text(label, SAVED_LINE)), multi: some(of.multi, yes), text: some(of.text, long), note: some(of.note, long) });
}
function savedCardBlock(value: unknown, read: Read): SavedCardBlock {
  const of = fields(value), line = (text: unknown) => read.text(text, SAVED_LINE), long = (text: unknown) => read.text(text, SAVED_TEXT);
  const number = (part: unknown) => moment(part) ? part : wrong();
  switch (of.type) {
    case 'amount': return { type: 'amount', value: line(of.value), caption: long(of.caption) };
    case 'facts': return { type: 'facts', rows: read.list(of.rows).map(row => ({ label: line(fields(row).label), value: long(fields(row).value) })) };
    case 'text': return filled({ type: 'text' as const, text: long(of.text), label: some(of.label, line) });
    case 'flag': return { type: 'flag', text: long(of.text) };
    case 'meter': return filled({ type: 'meter' as const, value: number(of.value), cap: number(of.cap), proposed: some(of.proposed, number), caption: long(of.caption) });
    case 'steps': return { type: 'steps', items: read.list(of.items).map(long) };
    case 'list': return { type: 'list', style: of.style === 'check' || of.style === 'bullet' ? of.style : wrong(), label: line(of.label), items: read.list(of.items).map(long) };
    case 'link': return { type: 'link', label: line(of.label) };
    case 'preview': return filled({ type: 'preview' as const, title: long(of.title), body: long(of.body), meta: some(of.meta, line), label: some(of.label, line) });
    default: return wrong();
  }
}
/** The body of a typed card. Only what `SavedTypedCard` names: no value of a choice, no address, no picture, no field for a code. */
function savedTypedCard(value: unknown, read: Read): SavedTypedCard {
  const of = fields(value), line = (text: unknown) => read.text(text, SAVED_LINE), long = (text: unknown) => read.text(text, SAVED_TEXT);
  const number = (part: unknown) => moment(part) ? part : wrong();
  const blocks = (list: unknown) => read.list(list).map(block => savedCardBlock(block, read));
  return filled({ prompt: long(of.prompt), header: some(of.header, long), multi: some(of.multi, yes), deadline: some(of.deadline, line),
    recommended: some(of.recommended, amount), blocks: some(of.blocks, blocks), after: some(of.after, blocks),
    input: some(of.input, input => { const { type, units, placeholder } = fields(input);
      return filled({ type: type === 'number' || type === 'text' ? type : wrong(), units: some(units, list => read.list(list).map(line)), placeholder: some(placeholder, line) }); }),
    options: read.list(of.options).map(option => { const { label, description, group, chip, entry } = fields(option);
      return filled({ label: line(label), description: some(description, long), group: some(group, line), chip: some(chip, line),
        entry: some(entry, stepper => { const { unit, min, max, step, initial } = fields(stepper);
          return { unit: line(unit), min: number(min), max: number(max), step: number(step), initial: number(initial) }; }) }); }) });
}
/** A card that keeps its title only has no body here, whatever came with it. */
function savedQuestion(value: unknown, read: Read): SavedQuestionCard {
  const of = fields(value), titleOnly = some(of.titleOnly, yes);
  const body = <T>(part: unknown, make: (part: unknown) => T) => { const made = some(part, make); return titleOnly ? undefined : made; };
  return filled({ count: amount(of.count), from: idOf(of.from), source: read.text(of.source, SAVED_LINE), title: some(of.title, title => read.text(title, SAVED_LINE)),
    words: body(of.words, text => read.text(text, SAVED_TEXT)),
    options: body(of.options, options => read.list(options).map(option => {
      const { label, description } = fields(option);
      return filled({ label: read.text(label, SAVED_LINE), description: some(description, text => read.text(text, SAVED_TEXT)) });
    })),
    field: body(of.field, yes), typed: body(of.typed, card => savedTypedCard(card, read)), later: some(of.later, yes), skip: some(of.skip, yes), lane: some(of.lane, read.code),
    kind: some(of.kind, kind => savedKind(kind, read)), titleOnly });
}
function savedBelow(value: unknown, read: Read): SavedBelow {
  const { question, recap, next, asked } = fields(value);
  return filled({ asked: some(asked || undefined, amount), question: some(question, card => savedQuestion(card, read)), recap: some(recap, text => read.text(text, SAVED_TEXT)),
    next: some(recap === undefined ? undefined : next, text => read.text(text, SAVED_TEXT)) });
}
const hasBelow = (below?: SavedBelow) => !!below?.question || !!below?.recap || !!below?.asked;
/** A message of the file with its parts. What it is without them has been checked. */
const withParts = (row: SavedMessage & Record<string, unknown>): SavedMessage => filled({ ...row, id: some(row.id, id => fromFile.text(id, SAVED_LINE)), added: some(row.added, yes),
  row: some(row.row, item => savedItem(item, fromFile)), lines: some(row.lines, lines => savedLines(lines, fromFile)), filings: some(row.filings, cards => savedFilings(cards, fromFile)),
  notice: some(row.notice, note => fromFile.text(note, SAVED_LINE)), answered: some(row.answered, card => savedAnswered(card, fromFile)), reply: some(row.reply, yes) });

const plainChat = (value: unknown, thread: boolean): value is SavedChat => record(value) && moment(value.at)
  && (thread ? plainId(value.thread) : value.thread === undefined)
  && (value.chat === undefined || Array.isArray(value.chat) && value.chat.length === 2 && value.chat.every(plainId))
  && Array.isArray(value.rows) && value.rows.length <= SAVED_MESSAGES
  && value.rows.every(row => record(row) && typeof row.mine === 'boolean' && (row.sent === undefined || (row.mine && row.sent === true)) && optional(row.at, 64) && words(row.text, SAVED_TEXT) && optional(row.points, SAVED_TEXT)
    && (row.origin === undefined || record(row.origin) && plainId(row.origin.threadId) && words(row.origin.title, SAVED_LINE) && optional(row.origin.colorKey, 64) && optional(row.origin.quote, SAVED_LINE))
    && (row.to === undefined || Array.isArray(row.to) && row.to.length <= SAVED_THREADS && row.to.every(plainId)));
function savedChat(value: unknown, thread: boolean): SavedChat {
  if (!plainChat(value, thread)) return wrong();
  return filled({ ...value, rows: value.rows.map(withParts), below: some(value.below, below => savedBelow(below, fromFile)) });
}
/** All or nothing: a file with one wrong part is damaged. */
function decode(text: string): Saved | null {
  if (text.length > SAVED_BYTES) return null;
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (!record(value) || ![1, 2, 3, 4].includes(value.v as number) || !words(value.scope, 128)
    || (value.protectedHome !== undefined && typeof value.protectedHome !== 'boolean')
    || !optional(value.homeName, SAVED_LINE) || !Array.isArray(value.chats) || value.chats.length > SAVED_THREADS) return null;
  const { list, home, chats } = value;
  if (list !== undefined && !(record(list) && moment(list.at) && typeof list.filtered === 'boolean' && Array.isArray(list.rows)
    && list.rows.length <= SAVED_LIST_ROWS && list.rows.every(row => record(row) && plainId(row.id)
      && words(row.title, SAVED_LINE) && optional(row.at, 64) && optional(row.preview, SAVED_LINE) && optional(row.color, 64)
      && (row.waiting === undefined || row.waiting === true) && (row.lane === null || optional(row.lane, SAVED_LINE))))) return null;
  const parts = attempt(() => ({ ...(home !== undefined && { home: savedChat(home, false) }), chats: (chats as unknown[]).map(chat => savedChat(chat, true)) }));
  return parts ? { ...value as Saved, ...parts } : null;
}

const bytes = (value: unknown) => utf8ToBytes(JSON.stringify(value)).length + 32;
/** The newest `rows` that fit, or none of them. */
function newest<T>(rows: readonly T[], room: number): readonly T[] {
  let from = rows.length;
  while (from > 0 && (room -= bytes(rows[from - 1])) >= 0) from--;
  return from ? rows.slice(from) : rows;
}
/** A row that the chat draws as a message of the person or of the agent. A tool row can have the rule of one. */
const isMessage = (row: SavedItem) => row.isUser || row.displayRule === 'bubble:assistant' && row.tone !== 'agent' && !row.laneUpdate && row.kind !== 'TOOL_RESULT'
  && !(row.disclosure && row.tone === 'tool');
/** A chat without the long words of its cards and tool rows. The messages keep theirs. */
function brief<T extends SavedChat | undefined>(chat: T): T {
  if (!chat) return chat;
  const short = (text: string) => plain(text, SAVED_SHORT);
  const rows = chat.rows.map(message => {
    const { row, answered } = message;
    if (row && answered) return { ...message, row: { ...row, text: short(row.text) },
      answered: filled({ ...answered, words: undefined, text: some(answered.text, text => short(text as string)), note: undefined }) };
    if (!row || isMessage(row)) return message;
    return { ...message, row: { ...row, text: short(row.text), ...(row.disclosure && { disclosure: { ...row.disclosure, previewText: short(row.disclosure.previewText) } }),
      ...(row.laneUpdate && { laneUpdate: { ...row.laneUpdate, summary: short(row.laneUpdate.summary) } }) } };
  });
  const { question } = chat.below ?? {};
  return { ...chat, rows, ...(question && { below: { ...chat.below, question: savedQuestion({ ...question, titleOnly: true }, fromFile) } }) };
}
/** Over the limit the words of cards and tool rows go first, then the thread opened longest ago, then the oldest rows of Home, then the last of the list. */
function fitted(whole: Saved): Saved {
  if (bytes(whole) <= SAVED_BYTES) return whole;
  const saved: Saved = { ...whole, home: brief(whole.home), chats: whole.chats.map(brief) };
  if (bytes(saved) <= SAVED_BYTES) return saved;
  let room = SAVED_BYTES - 1024;
  let { list, home } = saved;
  if (list) list = { ...list, rows: [...newest([...list.rows].reverse(), room)].reverse() };
  room -= bytes(list ?? 0);
  if (home) home = { ...home, rows: newest(home.rows, room - bytes(home.below ?? 0)) };
  room -= bytes(home ?? 0);
  const last = saved.chats.findIndex(chat => (room -= bytes(chat)) < 0);
  return { ...saved, list, home, chats: last < 0 ? saved.chats : saved.chats.slice(0, last) };
}

/**
 * What the screen of a chat shows besides the rows of its history. A field that is left out is not known yet, and the
 * copy keeps what it had. One that is there is the whole answer, also when it is empty.
 */
export type ShownParts = {
  /** By the `id` of the live row. */
  readonly lines?: ReadonlyMap<string, readonly SavedLine[]>;
  readonly filings?: ReadonlyMap<string, NonNullable<SavedRowParts['filings']>>;
  readonly notices?: ReadonlyMap<string, string>;
  /** The rows whose thread label shows the Reply arrow. */
  readonly replies?: ReadonlySet<string>;
  /** The rows that the chat puts between those of its history: answered questions, messages of Home and receipts. */
  readonly added?: readonly PentacleTranscriptItem[];
  readonly below?: SavedBelow;
};
type Shown = { readonly parts: ShownParts; readonly chat?: readonly [string, string]; readonly socketGeneration: number };

/** Where a thread's messages are: an agent's chat in the stream, or the pages read of its own record. */
export type SavedSource = { readonly chat?: ThreadLead | null; readonly pages?: readonly ThreadTimeline[] };
type Source = { readonly chat?: readonly [string, string]; readonly pages?: readonly ThreadTimeline[]; readonly socketGeneration: number;
  /** When the service confirmed the pages. A chat in the stream is confirmed as long as its connection stands. */ readonly at: number };

/** A saved message with the ID of its live row, by which the screen names the parts at it. */
type Taken = { readonly id: string; readonly message: SavedMessage };
const savedId = (id: string) => plain(id, SAVED_LINE);

type StreamState = ReturnType<typeof stream.getPentacleStreamState>;
/** What the service has confirmed: no waiting, failed or local row. */
// The service keeps the phone's own id on the echo of a message, so a row with that id is confirmed by its number from the
// service (a server row) or by the number of its echo (a row of this run); only a row of this run without either still waits.
export const confirmedRow = (row: PentacleTranscriptItem) => !row.sendState && !row.pending && !row.queuedWhileWorking && !row.id.startsWith('fallback:')
  && (!row.optimisticId || row.correlatedDaemonSeq != null || row.daemonSeq != null);
/** A row with its display fields only. A credential in its words takes its preview, too, which can hold the start of one. */
function itemMessage(row: PentacleTranscriptItem): SavedMessage | undefined {
  const secret = looksSecret(row.text) || looksSecret(row.disclosure?.expandedText ?? '');
  const text = !row.text.trim() ? '' : secret ? NOT_SAVED : row.disclosure ? plain(row.text, SAVED_LINE) : isMessage(row) ? messageWords(row.text, row.isUser) : row.text;
  // A file in a form that the phone cannot read has no place in the picture.
  const attachments = row.attachments?.flatMap(file => attempt(() => savedFile(file, fromScreen)) ?? []);
  // Read back as the file will read it: one wrong row in the file costs the whole copy.
  const item = attempt(() => savedItem(savedItem({ ...row, text, timestamp: when(row.timestamp), attachments: attachments?.length ? attachments : undefined,
    threadOrigin: row.threadOrigin && attempt(() => savedLabel(row.threadOrigin, fromScreen)), summary: row.isUser && !secret && row.summary && !looksSecret(row.summary.text) ? row.summary : undefined,
    ...(row.disclosure && secret && { disclosure: { ...row.disclosure, previewText: NOT_SAVED, previewTail: '' } }) }, fromScreen), fromFile));
  // A divider is a line, with or without words.
  return item && (item.text || item.attachments || item.laneUpdate || item.dashboardLink || item.voice || item.displayRule === 'terminal:divider')
    ? { mine: row.isUser, ...(item.timestamp && { at: item.timestamp }), text: '', row: item } : undefined;
}
/**
 * A plain message as its words, any other row that the chat draws as a `row`. The answer to a question that a chat holds
 * as a notice is none of them: only the chat knows whether it shows it, and hands it over (`ShownParts.added`).
 */
export function savedRow(row: PentacleTranscriptItem, showTurnDuration = true): SavedMessage | undefined {
  if (!showTurnDuration && ['terminal:divider', 'activity:turn-summary'].includes(row.displayRule)) return undefined;
  if (!confirmedRow(row) || row.eventCase === 'agent-question-answer' || parseNotificationAnswerNotice(row.text)) return undefined;
  if (!isMessage(row) || row.attachments?.length || row.dashboardLink || row.voice) return itemMessage(row);
  return row.text.trim()
    ? { mine: row.isUser, at: when(row.timestamp), text: messageWords(row.text, row.isUser), ...(row.isUser && shortPoints(row.text, row.summary)), ...savedOrigin(row.threadOrigin) } : undefined;
}
/** The thread label of the live row, as far as it can be drawn again without the service. */
function savedOrigin(origin: PentacleTranscriptItem['threadOrigin']): Pick<SavedMessage, 'origin' | 'to'> {
  // Without a title of its own the label takes the title of the saved list, as the live chat takes its record.
  if (origin?.direction === 'from') return plainId(origin.threadId)
    ? { origin: { threadId: origin.threadId, title: plain(origin.title ?? '', SAVED_LINE), ...(origin.colorKey && words(origin.colorKey, 64) && { colorKey: origin.colorKey }),
      ...(origin.parent?.preview && { quote: plain(origin.parent.preview, SAVED_LINE) }) } } : {};
  if (origin?.direction === 'for') { const to = origin.threadIds.filter(plainId).slice(0, SAVED_THREADS); return to.length ? { to } : {}; }
  return {};
}

type Question = NonNullable<PentacleNotification['question']> & { readonly questions?: readonly Question[] };
const questionsOf = ({ question }: PentacleNotification) => question ? [question as Question, ...(question as Question).questions ?? []] : [];
const isPrivate = (notification: PentacleNotification) => questionsOf(notification).some(({ card }) => privateQuestionCard(card));
/** The answered card of a live row. */
type Completed = { readonly streamId?: string; readonly question: { readonly question_id?: string; readonly header?: string; readonly prompt: string; readonly typed_card?: unknown; readonly multiSelect?: boolean;
  readonly options: readonly { readonly index: number; readonly label: string }[] }; readonly answer: { readonly selectedIndices: readonly number[]; readonly text: string; readonly note: string } };
const completedOf = (row: PentacleTranscriptItem) => (row as { completed?: Completed }).completed;
/** The closed card as words, without what it shows only when it is opened. A credential in any of them takes the whole card. */
function answeredCard(state: StreamState, source: string, { streamId, question, answer }: Completed): SavedAnswered | undefined {
  const typed = record(question.typed_card) && typeof question.typed_card.kind === 'string' ? question.typed_card : undefined;
  if (privateQuestionCard(typed) || [question.prompt, answer.note].some(looksSecret)) return undefined;
  const subkind = typed?.kind === 'review' && !typed.report ? 'design' : typed?.subkind;
  const lane = plainId(streamId) ? questionSourceLane(state, streamId) : undefined;
  // Who asked, as the heading of the closed card words it. The row itself only says that it is a question.
  if (streamId) {
    const host = streamId.split(':')[0], session = state.sessions.find(item => item.stream_id === streamId);
    source = streamId === ASSISTANT_STREAM_ID ? selectAssistantIdentity(state).name
      : [getHostTheme(host).label || host, session?.title || session?.display_name || session?.session_name || ''].filter(Boolean).join(' · ');
    if (typed?.kind === 'review' && record(typed.design) && typeof typed.design.label === 'string') source += ' · ' + typed.design.label;
  }
  const card = attempt(() => savedAnswered({ from: plainId(streamId) ? streamId : undefined, lane: typeof lane === 'object' ? LANE_ICON_KEYS.find(key => key === lane.icon) ?? LANE_ICON_FALLBACK : undefined, multi: question.multiSelect ? true : undefined, source, header: question.header || question.prompt, kind: typed && { kind: typed.kind, subkind: subkind ?? undefined },
    selected: question.options.filter(option => answer.selectedIndices.includes(option.index)).map(option => option.label), text: answer.text || undefined }, fromScreen));
  return card && ![card.header, card.text, ...card.selected].includes(NOT_SAVED) ? card : undefined;
}
/** The question that this row asks or answers, as the service gave it. */
const questionOf = (state: StreamState, row: PentacleTranscriptItem) => {
  const asked = completedOf(row)?.question.question_id ?? row.replyToQuestionId;
  return (state.notifications ?? []).find(item => item.notification_id === row.notificationId || !!asked && questionsOf(item).some(({ question_id }) => question_id === asked));
};
/** A row between those of the history, once the service has confirmed what it says. */
function addedMessage(state: StreamState, row: PentacleTranscriptItem): SavedMessage | undefined {
  if (!confirmedRow(row)) return undefined;
  const sent = row.isUser && row.receiptCaption === 'sent' ? { sent: true as const } : {};
  if (row.source === 'question-answer' || row.eventCase === 'agent-question-answer' || completedOf(row)) {
    // The closed card of the copy itself, which the chat still shows because the service has not named the answer yet.
    const kept = (row as { answered?: unknown }).answered;
    if (kept) { const message = itemMessage(row), card = attempt(() => savedAnswered(kept, fromScreen)); return message && card ? { ...message, answered: card } : undefined; }
    const notification = questionOf(state, row) as PentacleNotification & { client_resolution_pending?: boolean; client_resolution_error?: string } | undefined;
    const answered = !!notification && ['answered', 'resolved'].includes(notification.state) && !notification.client_resolution_pending && !notification.client_resolution_error;
    const message = answered && !isPrivate(notification) && !looksSecret(row.text) ? itemMessage(row) : undefined;
    const completed = completedOf(row), card = completed && answeredCard(state, row.label, completed);
    return message && (card || !completed) ? { ...message, ...sent, ...(card && { answered: card }) } : undefined;
  }
  // With a note of its own the source of a message of Home is missing.
  const message = /^(?:linked:|thread-receipt:)/.test(row.id) && !(row as { notice?: string }).notice ? savedRow(row) : undefined;
  return message && { ...message, ...sent };
}

/** What the chat makes of a change of the thread. Oldest first, as `seen` holds the leads named before. */
function activityWords(entry: ThreadTimelineEntry, seen: Set<unknown>): string | undefined {
  const { text, sourceMissing } = threadEntryBody(entry);
  if (entry.subject_kind === 'thread_event' && entry.entry_kind === 'thread_event') {
    const source = entry.pointer.thread_id, before = seen.has(source);
    if (entry.detail === 'renamed') return !sourceMissing && text.trim() ? `Renamed to ${text}` : 'Thread renamed';
    if (entry.detail === 'opened') return sourceMissing ? 'Thread opened' : undefined;
    if (typeof source === 'string' && (entry.detail === 'lead_set' || entry.detail === 'lead_cleared')) seen.add(source);
    if (entry.detail === 'lead_cleared') return 'Thread lead removed';
    if (entry.detail === 'lead_set') return before || /^\S+ @ \S+ replaces /.test(entry.opening_words) ? 'Thread lead changed' : sourceMissing ? 'Thread lead updated' : undefined;
  }
  return sourceMissing || !/[\p{L}\p{N}]/u.test(text) || /^activity$/i.test(text.trim()) ? undefined : text;
}
function pageMessages(threadId: string, pages: readonly ThreadTimeline[]): Taken[] {
  const entries = mergeThreadTimelinePages(pages);
  const seen = new Set<unknown>();
  const inputs = new Map<string, number>();
  for (const entry of entries) if (entry.request_id && threadEntryPresentation(entry) === 'input') inputs.set(entry.request_id, (inputs.get(entry.request_id) ?? 0) + 1);
  return entries.flatMap(entry => {
    const kind = threadEntryPresentation(entry), mine = kind === 'input';
    // A row that names another thread, or none, is not this thread's own.
    const own = entry.subject_stream.startsWith('thread:') ? entry.subject_stream === 'thread:' + threadId : entry.pointer.thread_id === threadId;
    if (!own || threadAnswerId(entry)) return [];
    // The chat names a message that was sent here by its request, unless two entries have the same one.
    const id = mine && entry.request_id && inputs.get(entry.request_id) === 1
      ? threadInputRowId(entry.request_id) : JSON.stringify([entry.subject_kind, entry.subject_id, entry.subject_stream]);
    const row = { id, timestamp: entry.happened_at, timestampLabel: '', label: entry.author || '', provider: '', source: 'thread-timeline' };
    if (kind === 'activity') {
      const text = activityWords(entry, seen);
      const message = text && itemMessage({ ...row, text, kind: 'SYSTEM', tone: 'system', eventCase: 'unknown', isUser: false, displayRule: 'activity:system' });
      return message ? [{ id, message }] : [];
    }
    const { text, full, sourceMissing } = threadEntryBody(entry);
    if (sourceMissing || (mine && parseNotificationAnswerNotice(text))) return [];
    const dashboardLink = full && !mine && parseDashboardLinkEvent({ raw: { dashboard_link: entry.dashboard_link } }) || undefined;
    const media = full ? mine || dashboardLink ? entry as { attachments?: unknown; voice?: unknown } : threadFilmMedia(entry) : {};
    const attachments = Array.isArray(media.attachments) ? media.attachments as ChatAttachment[] : undefined;
    const voice = mine && record(media.voice) ? media.voice as PentacleTranscriptItem['voice'] : undefined;
    const sent = threadHistorySent(entry) && { sent: true as const }, summary = mine && full ? decodeMessageSummary(entry.summary) : undefined;
    if (attachments?.length || dashboardLink || voice) {
      const message = itemMessage({ ...row, text, attachments, dashboardLink, voice, summary, kind: mine ? 'USER' : 'ASSIST', tone: mine ? 'user' : 'assistant',
        eventCase: mine ? 'user-message' : 'assistant-message', isUser: mine, displayRule: mine ? 'bubble:user' : 'bubble:assistant' });
      return message ? [{ id, message: { ...message, ...sent } }] : [];
    }
    return text.trim() ? [{ id, message: { mine, ...sent, at: when(entry.happened_at), text: messageWords(text, mine), ...shortPoints(text, summary) } }] : [];
  }).slice(-SAVED_MESSAGES);
}
function chatMessages(state: StreamState, streamId: string): Taken[] {
  const receipts = streamId !== ASSISTANT_STREAM_ID && threadReceipts(peekEventsForStream(state, streamId));
  const turnTimes = getUserPreference('showTurnDuration');
  return (selectSessionDetail(state, streamId, { visibleCount: SAVED_MESSAGES, includeDraft: false, showToolActions: getUserPreference('showToolActions'),
    includeTurnTimes: turnTimes })?.transcriptItems ?? []).flatMap(row => {
    const question = questionOf(state, row);
    const copy = question && isPrivate(question) ? undefined : savedRow(row, turnTimes);
    return copy ? [{ id: row.id, message: receipts && threadEchoSent(row, receipts) ? { ...copy, sent: true as const } : copy }] : [];
  });
}
/** The rows with what the screen showed between and at them. What it does not know yet is taken from the held copy. */
function withShown(state: StreamState, rows: readonly Taken[], shown: ShownParts | undefined, held: SavedChat | undefined): SavedMessage[] {
  const idIn = (message: SavedMessage) => message.id ?? message.row?.id;
  const before = new Map(held?.rows.map(message => [idIn(message), message]));
  const added = shown?.added ? shown.added.flatMap(row => { const message = addedMessage(state, row); return message ? [{ id: row.id, message: { ...message, added: true as const } }] : []; })
    : held?.rows.flatMap(({ lines, filings, notice, reply, ...message }) => message.added ? [{ id: idIn(message) ?? '', message }] : []) ?? [];
  const replaced = new Map(added.map(row => [savedId(row.id), row]));
  const all = rows.map(row => { const other = replaced.get(savedId(row.id)); replaced.delete(savedId(row.id)); return other ?? row; });
  for (const row of replaced.values()) {
    const at = Date.parse(row.message.at ?? '');
    const next = all.findIndex(({ message }) => Date.parse(message.at ?? '') > at);
    all.splice(next < 0 ? all.length : next, 0, row);
  }
  return all.slice(-SAVED_MESSAGES).map(({ id, message }) => {
    const old = before.get(savedId(id));
    const lines = shown?.lines ? attempt(() => some(shown.lines!.get(id), of => savedLines(of, fromScreen))) : old?.lines;
    const filings = shown?.filings ? attempt(() => some(shown.filings!.get(id), of => savedFilings(of, fromScreen))) : old?.filings;
    const notice = shown?.notices ? attempt(() => some(shown.notices!.get(id), of => fromScreen.text(of, SAVED_LINE))) : old?.notice;
    const reply = shown?.replies ? shown.replies.has(id) : old?.reply;
    const parts = { ...(lines?.length && { lines }), ...((filings?.above?.length || filings?.below?.length) && { filings }), ...(notice && { notice }), ...(reply && { reply: true as const }) };
    return { ...message, ...(!message.row && (message.added || Object.keys(parts).length) && { id: savedId(id) }), ...parts };
  });
}

const bindingOf = (chat?: ThreadLead | null) => chat ? [chat.stream_id, chat.generation] as const : undefined;
const homeSession = (state: StreamState) => state.sessions.find(session => session.stream_id === ASSISTANT_STREAM_ID);
const sameBinding = (left?: readonly [string, string], right?: readonly [string, string]) => left?.[0] === right?.[0] && left?.[1] === right?.[1];
/** A copy without the questions of these agents. */
function unasked<T extends SavedChat | undefined>(chat: T, by: (streamId: string) => boolean): T {
  if (!chat?.below?.question || !by(chat.below.question.from)) return chat;
  // The count held that question, too, so it goes with it.
  const { question, asked, ...below } = chat.below;
  return { ...chat, below: hasBelow(below) ? below : undefined };
}
const notEmpty = (chat: SavedChat | undefined) => !!chat && (chat.rows.length > 0 || hasBelow(chat.below));
/** What is left of a copy without these threads and agents' chats. A question of theirs, or of `others`, goes from every chat. */
function permitted(of: Saved, refused: readonly string[], others: readonly string[] = []): Saved {
  const agents = new Set([...refused, ...others, ...of.chats.flatMap(({ thread, chat }) => chat && refused.includes(thread!) ? [chat[0]] : [])]);
  const home = refused.includes(ASSISTANT_STREAM_ID) ? undefined : unasked(of.home, id => agents.has(id));
  return { ...of, ...(refused.includes(ASSISTANT_STREAM_ID) && { homeName: undefined }), home: notEmpty(home) ? home : undefined,
    chats: of.chats.filter(chat => !refused.includes(chat.thread!) && !refused.includes(chat.chat?.[0] ?? '')).map(chat => unasked(chat, id => agents.has(id))).filter(notEmpty),
    list: of.list && { ...of.list, rows: of.list.rows.filter(row => !refused.includes(row.id)) } };
}
const closedRow = (row: ThreadOverview) => !!row.merged_into || row.state === 'finished' || row.state === 'unregistered';

export function createSavedThreads(io: SavedThreadsIO, { list, chats, now = Date.now }: {
  list: typeof threadListCache; chats: typeof threadChatCache; now?: () => number;
} = { list: threadListCache, chats: threadChatCache }) {
  let scope: string | undefined;
  let saved: Saved | undefined;
  /** The file was there but the locked phone did not open it. */
  let locked = false;
  /** Deleting failed. Nothing more is read or written in this run. */
  let off = false;
  let refusedOn: number | undefined;
  let written: string | undefined;
  let listTicket = 0;
  /** Threads of the last complete list. */
  let open: ReadonlySet<string> | undefined;
  const sources = new Map<string, Source>();
  /** What the screens handed over, of Home and of each thread. */
  const shown = new Map<string, Shown>();
  /** What was taken last of Home and of each thread. */
  const taken = new Map<string, readonly unknown[]>();
  /** Chats whose history was refused, by the connection that said so. */
  const deniedOn = new Map<string, number>();
  let transport: ReturnType<typeof stream.voiceTransportSnapshot> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let watching = false;
  let front = false;
  const listeners = new Set<() => void>();

  const show = (next: Saved | undefined) => {
    if (next === saved) return;
    saved = next;
    keepAssistantName(next?.homeName ?? '');
    listeners.forEach(listener => listener());
  };
  const inTime = (at: number) => at <= now() + CLOCK_SLACK && now() - at < SAVED_FOR;
  /** Each part ends by itself, seven days after the service last confirmed it. */
  function current(of: Saved): Saved {
    const parts = [of.list, of.home, ...of.chats].filter(part => part !== undefined);
    clearTimeout(expiry);
    if (!parts.length) return of;
    if (parts.every(part => inTime(part.at))) {
      expiry = setTimeout(() => { if (saved) { show(current(saved)); commit(); } }, Math.min(...parts.map(part => part.at)) + SAVED_FOR - now() + 1);
      (expiry as { unref?: () => void }).unref?.();
      return of;
    }
    // The list on screen that came from here ends with it.
    if (of.list && !inTime(of.list.at)) list.expire();
    return current({ ...of, list: of.list && inTime(of.list.at) ? of.list : undefined,
      home: of.home && inTime(of.home.at) ? of.home : undefined, chats: of.chats.filter(chat => inTime(chat.at)) });
  }
  function removeFile() {
    written = undefined;
    const gone = io.remove();
    off = !gone;
    io.owe(gone ? [] : 'all');
  }
  /**
   * Nothing of the old copy, and nothing it could be made from again. While it is not known whose copy the
   * file is, only an answer about the phone itself deletes it: another server may have refused (`refusedUnread`).
   */
  function erase(file = !!scope) {
    sources.clear(); shown.clear(); taken.clear();
    open = undefined;
    clearTimeout(timer); timer = undefined;
    clearTimeout(expiry);
    show(undefined);
    if (!file) return;
    locked = false;
    removeFile();
  }
  function commit() {
    if (!scope || off || locked) return;
    if (saved) show(fitted(current(saved)));
    if (!saved || (!saved.list && !saved.home && !saved.chats.length)) { if (written !== undefined) removeFile(); return; }
    const text = JSON.stringify(saved);
    if (text === written) return;
    // What was to be removed must not stay behind in a file that could not be replaced.
    if (io.write(text)) written = text; else removeFile();
  }
  function read() {
    if (!scope || off) return;
    const owed = io.owed();
    if (owed === 'all') { locked = false; removeFile(); return; }
    const found = owed === 'unknown' ? 'locked' : io.read();
    // An unlocked phone opens the file. If it does not, the file is damaged.
    if (owed === 'unknown' || (found === 'locked' && AppState.currentState !== 'active')) { locked = true; return; }
    locked = false;
    if (found === null) { if (owed.length) io.owe([]); return; }
    const decoded = found === 'locked' ? null : decode(found);
    if (!decoded || decoded.scope !== scope || owed.includes(scope)) { removeFile(); return; }
    written = found;
    // Both Home and agent chats used the old echo filter, so their saved
    // streams can omit delivered messages. Ledger pages were unaffected.
    const kept: Saved = decoded.v === 4 ? decoded : decoded.v === 3 ? { ...decoded, v: 4 } : { ...decoded, v: 4, home: undefined,
      chats: decoded.v === 2 ? decoded.chats.filter(copy => !copy.chat) : [] };
    show(current(owed.length ? permitted(kept, owed.map(id => id.replace(`${scope}:`, ''))) : kept));
    if (saved !== decoded) commit();
    if (owed.length && !off) io.owe([]);
    if (saved?.list) list.restore(scope, saved.list.rows.map(row => ({ thread_id: row.id, title: row.title, state: 'open', canonical_thread_id: row.id,
      merged_into: null, last_visible_at: row.at ?? null, ...(row.preview !== undefined && { status_preview: row.preview }), ...(row.waiting && { waiting: true }) }) as unknown as ThreadOverview),
    saved.protectedHome === true, saved.list.filtered,
    new Map(saved.list.rows.flatMap(row => swatchHue(row.color) ? [[row.id, row.color!] as const] : [])));
  }
  /** What the service said while the phone was locked counts for the file now, too. */
  function reread() {
    read();
    if (locked || !accepted()) return;
    protection(stream.getPentacleStreamState());
    onList();
    retire(stream.getPentacleStreamState());
  }
  const base = (): Saved => saved ?? { v: 4, scope: scope!, chats: [] };
  // Asked with every change of the stream, so the account is hashed once for each state of the connection.
  let hashed: { of?: typeof transport; scope?: string } = {};
  const account = () => {
    if (hashed.of !== transport) hashed = { of: transport, scope: transport?.credentialId && transport.serverIdentity
      ? voiceScopeHash({ serverIdentity: transport.serverIdentity, credentialId: transport.credentialId }) : undefined };
    return hashed.scope;
  };
  const accepted = () => !!scope && !off && !!transport?.ready && transport.socketGeneration !== refusedOn && account() === scope;

  const forget = (threadId: string) => { sources.delete(threadId); shown.delete(threadId); taken.delete(threadId); };
  /** What the screens handed over does not bring back a question of these agents. */
  function unask(agents: readonly string[]) {
    for (const [id, { parts, ...of }] of shown) if (parts.below?.question && agents.includes(parts.below.question.from))
      shown.set(id, { ...of, parts: { ...parts, below: { ...parts.below, question: undefined } } });
  }
  /** This thread was refused, closed or combined, or is no longer there. */
  function drop(threadId: string) {
    without(id => id === threadId);
    owe(threadId);
  }
  /** It may be in the file that the locked phone does not open. It goes before that file is read, and the others stay. */
  function owe(id: string) {
    if (!scope) refusedUnread(id);
    else if (locked) note(plainId(id) ? id : scope);
  }
  function note(id: string) {
    const owed = io.owed();
    if (owed === 'all' || owed === 'unknown' || !io.owe([...new Set([...owed, id])])) { locked = false; removeFile(); }
  }
  /**
   * While the address cannot be read the phone talks to the default server, and the copy is hidden. What that server
   * refuses goes from the copy only when it is its own, at once or before the locked file is read. Without an ID it
   * refused the phone.
   */
  function refusedUnread(id?: string) {
    const from = off ? undefined : account();
    if (!from) return;
    const found = io.read();
    if (found === null) return;
    const owed = id && plainId(id) ? `${from}:${id}` : from;
    if (found === 'locked') { note(owed); return; }
    const copy = decode(found);
    if (copy && copy.scope !== from) return;
    if (!copy || !id) { removeFile(); return; }
    const left = JSON.stringify(permitted(copy, [id]));
    // Nothing of it is saved. Otherwise a file that cannot be written now keeps the rest, and the note takes this one later.
    if (left !== JSON.stringify(copy) && !io.write(left)) note(owed);
  }
  /** The service names the agent whose chat this thread is now, or none. The messages of another one go in the same step. */
  function bind(threadId: string, chat?: ThreadLead | null) {
    const now = bindingOf(chat);
    const source = sources.get(threadId);
    const handed = shown.get(threadId);
    if (source && !sameBinding(source.chat, now)) forget(threadId);
    // The screen can hand over the parts of the new one before it names it here.
    if (handed && sameBinding(handed.chat, now)) shown.set(threadId, handed); else shown.delete(threadId);
    if (saved?.chats.some(held => held.thread === threadId && !sameBinding(held.chat, now))) {
      show({ ...saved, chats: saved.chats.filter(held => held.thread !== threadId) });
      commit();
    }
  }
  /** The service refuses the history of this chat. On this connection nothing of it is taken again. */
  function historyDenied(streamId: string) {
    if (!transport) return;
    deniedOn.set(streamId, transport.socketGeneration);
    for (const [id, source] of sources) if (source.chat?.[0] === streamId) forget(id);
    unask([streamId]);
    owe(streamId);
    if (!saved) return;
    const asked = (id: string) => id === streamId;
    const chats = saved.chats.filter(chat => chat.chat?.[0] !== streamId).map(chat => unasked(chat, asked)).filter(notEmpty);
    const left = streamId === ASSISTANT_STREAM_ID ? undefined : unasked(saved.home, asked);
    const home = notEmpty(left) ? left : undefined;
    if (chats.length === saved.chats.length && chats.every((chat, index) => chat === saved!.chats[index]) && home === saved.home) return;
    show({ ...saved, chats, home });
    commit();
  }
  function without(gone: (threadId: string) => boolean) {
    const agents = [...[...sources].map(([id, { chat }]) => [id, chat] as const), ...saved?.chats.map(({ thread, chat }) => [thread!, chat] as const) ?? []]
      .flatMap(([id, chat]) => chat && gone(id) ? [chat[0]] : []);
    unask(agents);
    for (const id of new Set([...sources.keys(), ...shown.keys()])) if (id !== 'home' && gone(id)) forget(id);
    if (!saved) return;
    const refused = [...saved.chats.map(chat => chat.thread!), ...saved.list?.rows.map(row => row.id) ?? []].filter(gone);
    const asked = [saved.home, ...saved.chats].some(chat => agents.includes(chat?.below?.question?.from ?? ''));
    if (!refused.length && !asked) return;
    show(permitted(saved, refused, agents));
    commit();
  }
  /** The one protection mode everything in the file was confirmed under. Not known is never a change. */
  function protection(state: StreamState) {
    const home = homeSession(state);
    if (!home) return;
    const protectedHome = home.capabilities?.protected_home_v1 === true;
    if (saved && saved.protectedHome !== undefined && saved.protectedHome !== protectedHome) erase();
    if (saved?.protectedHome !== protectedHome) show({ ...base(), protectedHome });
  }
  function onList() {
    const { saved: kept, live } = list.snapshot();
    if (locked || !live || !kept || kept.scope !== scope || !accepted()) return;
    const confirmed = live.ticket !== listTicket;
    listTicket = live.ticket;
    // A filtered list says nothing about the threads it leaves out.
    open = live.filtered ? undefined : new Set(live.rows.filter(row => !closedRow(row)).map(row => row.thread_id));
    const closed = new Set(live.rows.filter(closedRow).map(row => row.thread_id));
    without(id => open ? !open.has(id) : closed.has(id));
    // A row without a lead says nothing. One that names another agent does, when the answer is new: a thread can have been
    // asked for since.
    if (confirmed) for (const row of live.rows) {
      const lead = threadQualifiedLead(row, ASSISTANT_STREAM_ID);
      if (lead && (sources.get(row.thread_id)?.chat || saved?.chats.some(chat => chat.thread === row.thread_id && chat.chat))) bind(row.thread_id, lead);
    }
    // The lane names are the screen's to give (`holdLanes`). Until it does, a row keeps the one it had.
    const lanes = new Map(saved?.list?.rows.map(row => [row.id, row.lane] as const));
    const rows = kept.rows.filter(row => !closedRow(row) && row.canonical_thread_id === row.thread_id && plainId(row.thread_id))
      .slice(0, SAVED_LIST_ROWS).map((row): SavedRow => ({ id: row.thread_id, title: plain(row.title ?? '', SAVED_LINE),
        ...(lanes.get(row.thread_id) !== undefined && { lane: lanes.get(row.thread_id) }),
        ...(when(row.last_visible_at) && { at: when(row.last_visible_at) }),
        ...(typeof row.status_preview === 'string' && { preview: plain(row.status_preview, SAVED_LINE) }),
        ...(swatchHue(kept.swatches.get(row.thread_id)) && { color: kept.swatches.get(row.thread_id) }), ...(row.waiting === true && { waiting: true as const }) }));
    show({ ...base(), list: { at: confirmed || !saved?.list ? now() : saved.list.at, filtered: kept.filtered, rows } });
    arm();
  }
  /**
   * Whether the service has given the history of this chat on this connection, for its screen or as the newest part that
   * the open chat reads on each connection. Before that a few late rows can be there alone.
   * While newer rows wait for a reader to finish, what is held is not the end of the chat.
   */
  const complete = (state: StreamState, streamId: string) => {
    const newest = state.eventBucketsByStream?.[streamId]?.coverageByWindow?.['current-tail'];
    return deniedOn.get(streamId) !== transport?.socketGeneration && selectChatBehind(state)?.streamId !== streamId && (stream.selectStreamEventsLoadState(state, streamId).currentGenerationComplete
      || newest?.complete === true && newest.generation === transport?.socketGeneration);
  };
  const given = (state: StreamState, [streamId, generation]: readonly [string, string]) => complete(state, streamId)
    && state.sessions.find(session => session.stream_id === streamId)?.session_generation === generation;
  // Also when nobody has opened the thread in this run.
  const emptied = (state: StreamState, chat: readonly [string, string]) => given(state, chat) && !peekEventsForStream(state, chat[0]).length;
  /** An emptied chat is a removal, and those do not wait for the next write. */
  function retire(state: StreamState) {
    if (saved?.home?.rows.length && !peekEventsForStream(state, ASSISTANT_STREAM_ID).length && complete(state, ASSISTANT_STREAM_ID)
      || saved?.chats.some(({ chat, rows }) => chat && rows.length && emptied(state, chat))) capture(false);
  }
  /** Takes what the app holds now. On leaving also the time, because a chat in the stream was confirmed until here. */
  function capture(leaving: boolean) {
    clearTimeout(timer); timer = undefined;
    if (locked) reread();
    if (!accepted() || locked) return;
    const state = stream.getPentacleStreamState();
    protection(state);
    // What a screen handed over counts for the agent it showed, on the connection it was shown on.
    const handed = (key: string, chat?: readonly [string, string]) => {
      const last = shown.get(key);
      return last && last.socketGeneration === transport!.socketGeneration && sameBinding(last.chat, chat) ? last.parts : undefined;
    };
    // A history that was given and holds nothing to save is an answer, too: the earlier messages go.
    const take = (from: readonly Taken[], parts: ShownParts | undefined, held: SavedChat | undefined, facts: Partial<SavedChat>, confirmed?: number): SavedChat | undefined => {
      const rows = withShown(state, from, parts, held);
      const { below } = unasked({ at: 0, rows, below: parts?.below ? attempt(() => savedBelow(parts.below, fromScreen)) : held?.below },
        id => deniedOn.get(id) === transport!.socketGeneration);
      if (!rows.length && !hasBelow(below)) return undefined;
      const same = !!held && JSON.stringify([held.rows, held.below]) === JSON.stringify([rows, hasBelow(below) ? below : undefined]);
      const at = confirmed ?? (leaving || !same ? now() : held!.at);
      return same && at <= held!.at ? held : { ...facts, at, rows, ...(hasBelow(below) && { below }) };
    };
    const settings = [getUserPreference('showToolActions'), getUserPreference('showTurnDuration')];
    const fresh = (key: string, ...from: readonly unknown[]) => {
      const last = taken.get(key), next = [...from, ...settings];
      if (!leaving && last && next.every((part, index) => part === last[index])) return false;
      taken.set(key, next);
      return true;
    };
    const before = base();
    let { home } = before;
    const homeParts = handed('home');
    if (homeSession(state) && complete(state, ASSISTANT_STREAM_ID) && fresh('home', state.eventBucketsByStream?.[ASSISTANT_STREAM_ID], homeParts))
      home = take(chatMessages(state, ASSISTANT_STREAM_ID), homeParts, home, {});
    const held = new Map(before.chats.filter(({ chat, rows }) => !chat || !rows.length || !emptied(state, chat)).map(chat => [chat.thread!, chat]));
    for (const [thread, source] of sources) {
      if (source.socketGeneration !== transport!.socketGeneration || (open && !open.has(thread))) continue;
      if (source.chat ? !given(state, source.chat) : !inTime(source.at)) continue;
      const streamId = source.chat?.[0];
      const parts = handed(thread, source.chat);
      if (!fresh(thread, streamId ? state.eventBucketsByStream?.[streamId] : source.pages, parts)) continue;
      const chat = take(streamId ? chatMessages(state, streamId) : pageMessages(thread, source.pages ?? []), parts,
        held.get(thread), { thread, ...(source.chat && { chat: source.chat }) }, streamId ? undefined : source.at);
      if (chat) held.set(thread, chat); else held.delete(thread);
    }
    // In the order they were opened, the last one first. Those of an earlier run follow in theirs.
    const opened = [...sources.keys()].reverse().filter(thread => held.has(thread));
    const chats = [...new Set([...opened, ...held.keys()])].slice(0, SAVED_THREADS).map(thread => held.get(thread)!);
    const name = givenAssistantName(state);
    show({ ...before, ...(name && { homeName: plain(name, SAVED_LINE) }), home, chats });
    commit();
  }
  /** At most one write in half a minute while something changes. */
  function arm() {
    if (timer !== undefined || !front) return;
    timer = setTimeout(() => { timer = undefined; if (front) capture(false); }, WRITE_EVERY);
    (timer as { unref?: () => void }).unref?.();
  }
  function onStream() {
    const next = stream.voiceTransportSnapshot();
    const renewed = next !== transport;
    transport = next;
    if (!accepted()) return;
    refusedOn = undefined;
    const state = stream.getPentacleStreamState();
    if (renewed && !locked) protection(state);
    retire(state);
    arm();
  }
  /** Of the phone, or of the whole list. */
  function refused() {
    refusedOn = stream.voiceTransportSnapshot().socketGeneration;
    if (!scope) refusedUnread();
    erase();
  }
  function watch() {
    transport = stream.voiceTransportSnapshot();
    if (watching) return;
    watching = true;
    front = AppState.currentState === 'active';
    stream.subscribeAccessRefusal(() => { refused(); list.clear(); chats.clear(); });
    stream.subscribeHistoryDenial(historyDenied);
    // A copy of what the app shows never keeps a connection open, least of all behind the lock or after signing out.
    stream.observePentacleStream(onStream);
    stream.subscribeChatDenial(drop);
    list.observe(onList, refused);
    chats.observe(bind);
    AppState.addEventListener('change', state => {
      const was = front;
      front = state === 'active';
      if (was && !front) capture(true);
      if (!was && front) {
        if (locked) reread();
        if (saved) { show(current(saved)); commit(); }
        arm();
      }
    });
  }

  return {
    /**
     * The credential and the address were loaded. Without a scope it is not known whose phone this is: the
     * copy is hidden and stays. Null is a phone that is not signed in.
     */
    start(next: string | null | undefined) {
      watch();
      if (io.owed() === 'all') { removeFile(); if (off) return; }
      if (next === scope && (saved || locked)) return;
      // Nobody else may have looked at the list yet, and then the list itself does not hear of another account.
      if ((next ?? undefined) !== scope) list.expire();
      scope = next ?? undefined;
      erase(next === null);
      locked = false;
      read();
    },
    /** Signing out. The next start deletes the folder once more. */
    signOut() { scope = undefined; erase(true); },
    /** The service has just confirmed this open thread. */
    hold(thread: string, { chat, pages }: SavedSource) {
      if (!accepted() || !plainId(thread)) return;
      bind(thread, chat);
      const binding = bindingOf(chat);
      if (binding && !binding.every(plainId)) return;
      sources.delete(thread);
      sources.set(thread, { ...(binding ? { chat: binding } : { pages }), socketGeneration: transport!.socketGeneration, at: now() });
      for (const id of sources.keys()) if (sources.size > SAVED_THREADS) forget(id);
      // A record that was emptied is a removal, and those do not wait for the next write.
      if (!binding && saved?.chats.some(held => held.thread === thread && held.rows.length) && !pageMessages(thread, pages ?? []).length) capture(false);
      else arm();
    },
    /**
     * What the screen of Home or of a thread shows now besides its history. A thread that is an agent's chat names the agent,
     * as in `hold`. Each call stands for the whole screen and takes the place of the one before.
     */
    holdParts(thread: string | 'home', parts: ShownParts, chat?: ThreadLead | null) {
      if (!accepted() || !plainId(thread)) return;
      shown.delete(thread);
      shown.set(thread, { parts, chat: bindingOf(chat), socketGeneration: transport!.socketGeneration });
      for (const id of shown.keys()) if (shown.size > SAVED_THREADS + 1 && id !== 'home') shown.delete(id);
      arm();
    },
    /**
     * The lane name that the live list shows for each of its threads now; null is no lane. A thread that is left out
     * has a name the list does not know, and keeps none.
     */
    holdLanes(names: ReadonlyMap<string, string | null>) {
      if (!accepted() || locked || !saved?.list) return;
      const named = (id: string) => { const name = names.get(id); return typeof name === 'string' ? name && !looksSecret(name) ? plain(name, SAVED_LINE) : undefined : name; };
      const rows = saved.list.rows.map(({ lane: _before, ...row }): SavedRow => { const lane = named(row.id); return lane === undefined ? row : { ...row, lane }; });
      if (rows.every((row, index) => row.lane === saved!.list!.rows[index].lane)) return;
      show({ ...saved, list: { ...saved.list, rows } });
      arm();
    },
    drop,
    chat: (thread: string) => { const chat = saved?.chats.find(row => row.thread === thread); return chat && inTime(chat.at) ? chat : undefined; },
    home: () => (saved?.home && inTime(saved.home.at) ? saved.home : undefined),
    /** The titles of the saved list, for the labels of saved messages. */
    titles: () => new Map((saved?.list && inTime(saved.list.at) ? saved.list.rows : []).map(row => [row.id, row.title] as const)),
    /** The lane colours of the saved list, for the labels of saved messages. */
    swatches: () => new Map((saved?.list && inTime(saved.list.at) ? saved.list.rows : []).flatMap(row => row.color ? [[row.id, row.color] as const] : [])),
    /** The lane names of the saved list, for its rows before the live list answers. */
    lanes: () => new Map((saved?.list && inTime(saved.list.at) ? saved.list.rows : []).flatMap(row => row.lane !== undefined ? [[row.id, row.lane] as const] : [])),
    protectedHome: () => saved?.protectedHome,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

const FOLDER = 'saved-threads-v1/';
const FILE = 'threads.json';
const OWED = 'saved-threads-erase-v1';
const ALL = '*';
const OWED_STORE = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const files = () => require('expo-file-system') as typeof import('expo-file-system');
const roots = () => require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
/** Every call is synchronous, so nothing can come between a refusal and the deletion. */
const phone: SavedThreadsIO = {
  read() {
    const { cacheDirectory } = roots();
    if (!cacheDirectory) return null;
    try {
      const { Directory, File } = files();
      // Only a listing proves that it is absent: `exists` also answers false for a file that cannot be looked up.
      if (!new Directory(cacheDirectory).list().some(({ name }) => name === FOLDER.slice(0, -1))) return null;
      const names = new Directory(cacheDirectory + FOLDER).list().map(({ name }) => name);
      // Left by a write that was cut off.
      for (const name of names) if (name !== FILE) new File(cacheDirectory + FOLDER + name).delete();
      if (!names.includes(FILE)) return null;
      return new File(cacheDirectory + FOLDER + FILE).textSync();
    } catch { return 'locked'; }
  },
  write(text) {
    const { cacheDirectory } = roots();
    try {
      const { writeProtectedFile } = require('../../modules/pentacle-consent') as typeof import('../../modules/pentacle-consent');
      return !!cacheDirectory && writeProtectedFile(cacheDirectory + FOLDER, FILE, text);
    } catch { return false; }
  },
  remove() {
    const { cacheDirectory } = roots();
    if (!cacheDirectory) return true;
    const { Directory, File } = files();
    const there = () => new Directory(cacheDirectory).list().some(({ name }) => name === FOLDER.slice(0, -1));
    try {
      if (!there()) return true;
      try { new Directory(cacheDirectory + FOLDER).delete(); } catch { /* looked up below */ }
      if (!there()) return true;
      for (const { name } of new Directory(cacheDirectory + FOLDER).list()) new File(cacheDirectory + FOLDER + name).write('');
      return true;
    } catch { return false; }
  },
  // In Documents, or in the key store when that fails. An empty note there is none, an empty file is a cut one.
  owed() {
    const { documentDirectory } = roots();
    try {
      const { Directory, File } = files();
      const kept = SecureStore.getItem(OWED, OWED_STORE);
      const notes = kept ? [kept] : [];
      if (documentDirectory && new Directory(documentDirectory).list().some(({ name }) => name === OWED))
        notes.push(new File(documentDirectory + OWED).textSync() || ALL);
      return notes.includes(ALL) ? 'all' : notes.flatMap(note => note.split(','));
    } catch { return 'unknown'; }
  },
  owe(what) {
    const { documentDirectory } = roots();
    const note = what === 'all' ? ALL : what.join(',');
    const inFile = () => {
      if (!documentDirectory) return false;
      const { File } = files(), file = new File(documentDirectory + OWED);
      if (note) file.write(note); else if (file.exists) file.delete();
      return note ? file.textSync() === note : !file.exists;
    };
    const inKeys = () => {
      if ((SecureStore.getItem(OWED, OWED_STORE) ?? '') !== note) SecureStore.setItem(OWED, note, OWED_STORE);
      return (SecureStore.getItem(OWED, OWED_STORE) ?? '') === note;
    };
    const done = (store: () => boolean) => { try { return store(); } catch { return false; } };
    // A note is safe in one place. It has to leave both.
    return note ? done(inFile) || done(inKeys) : [inFile, inKeys].map(done).every(Boolean);
  },
};

export const savedThreads = createSavedThreads(phone);
export function useSavedChat(thread: string | 'home' | undefined): SavedChat | undefined {
  const snapshot = () => thread === undefined ? undefined : thread === 'home' ? savedThreads.home() : savedThreads.chat(thread);
  return useSyncExternalStore(savedThreads.subscribe, snapshot, snapshot);
}
