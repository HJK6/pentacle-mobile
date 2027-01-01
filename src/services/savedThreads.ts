import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { decodeMessageSummary, parseMarkdown, parseNotificationAnswerNotice, parsePentacleQuestionAnswerText, peekEventsForStream, selectSessionDetail, splitFencedText,
  type PentacleTranscriptItem } from 'pentacle-chat-core';
import { ASSISTANT_STREAM_ID, givenAssistantName, keepAssistantName } from './assistantIdentity';
import { selectChatBehind } from './chatRuns';
import * as stream from './pentacleStream';
import { threadChatCache } from './threadChatCache';
import { mergeThreadTimelinePages, threadEntryBody, threadEntryPresentation, threadQualifiedLead, type ThreadLead, type ThreadOverview, type ThreadTimeline } from './threadLedger';
import { threadReceipts, threadEchoSent, threadHistorySent } from './threadTurnPresentation';
import { swatchHue } from './threadLaneColors';
import { threadListCache } from './threadListCache';
import { voiceScopeHash } from './voiceTakeStore';

// What the app shows of the threads after a restart and offline: the list, the front desk chat and the
// threads opened last, as plain text in one file that iOS encrypts while the phone is locked and no backup
// takes. It is only a picture. Nothing in it reaches the stream, a composer, a read mark or a send.
//
// It holds what the service has confirmed to this phone, for one account on one server under one protection
// mode of Home. A refusal, a sign-out or another account deletes it in the same step, before anything is
// awaited or drawn. A refusal, also one of the whole list, forgets every source a later write could use, and
// nothing is written again before the service has accepted the phone on a new connection.
//
// A value shown with See or entered in a secret card is never a message, so it never gets here. A credential
// written into an ordinary message is left out when its form shows it (`looksSecret`). That is a second net:
// one that looks like ordinary words cannot be recognised.

export const SAVED_LIST_ROWS = 200;
export const SAVED_THREADS = 20;
export const SAVED_MESSAGES = 50;
export const SAVED_TEXT = 8_000;
export const SAVED_BYTES = 1024 * 1024;
export const SAVED_FOR = 7 * 24 * 60 * 60_000;
const SAVED_LINE = 500;
const WRITE_EVERY = 30_000;
const CLOCK_SLACK = 5 * 60_000;
export const NOT_SAVED = 'Not saved on this phone.';

export type SavedMessage = { readonly mine: boolean; readonly sent?: true; readonly at?: string; readonly text: string;
  /** The short points the chat shows instead of a long message of the person. */ readonly points?: string;
  /** The thread an agent's message came from, as the live chat labels it. */ readonly origin?: { readonly threadId: string; readonly title: string; readonly colorKey?: string };
  /** The threads a message was sent to. */ readonly to?: readonly string[] };
/** Oldest first. `at` is when the service last confirmed it. */
export type SavedChat = { readonly at: number; readonly rows: readonly SavedMessage[];
  readonly thread?: string; /** The agent and generation of a thread that is an agent's chat. */ readonly chat?: readonly [string, string] };
type SavedRow = { readonly id: string; readonly title: string; readonly at?: string; readonly preview?: string;
  /** The lane colour the list last showed for it, so the next start shows the same one. */ readonly color?: string };
type SavedList = { readonly at: number; readonly filtered: boolean; readonly rows: readonly SavedRow[] };
/** Version 1 also kept messages in a form that the chat does not show, so nothing but its list is used. */
type Saved = { readonly v: 1 | 2 | 3; readonly scope: string; readonly protectedHome?: boolean; readonly list?: SavedList;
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
const savedChat = (value: unknown, thread: boolean): value is SavedChat => record(value) && moment(value.at)
  && (thread ? plainId(value.thread) : value.thread === undefined)
  && (value.chat === undefined || Array.isArray(value.chat) && value.chat.length === 2 && value.chat.every(plainId))
  && Array.isArray(value.rows) && value.rows.length <= SAVED_MESSAGES
  && value.rows.every(row => record(row) && typeof row.mine === 'boolean' && (row.sent === undefined || (row.mine && row.sent === true)) && optional(row.at, 64) && words(row.text, SAVED_TEXT) && optional(row.points, SAVED_TEXT)
    && (row.origin === undefined || record(row.origin) && plainId(row.origin.threadId) && words(row.origin.title, SAVED_LINE) && optional(row.origin.colorKey, 64))
    && (row.to === undefined || Array.isArray(row.to) && row.to.length <= SAVED_THREADS && row.to.every(plainId)));
/** All or nothing: a file with one wrong part is damaged. */
function decode(text: string): Saved | null {
  if (text.length > SAVED_BYTES) return null;
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (!record(value) || (value.v !== 1 && value.v !== 2 && value.v !== 3) || !words(value.scope, 128)
    || (value.protectedHome !== undefined && typeof value.protectedHome !== 'boolean')
    || !optional(value.homeName, SAVED_LINE) || (value.home !== undefined && !savedChat(value.home, false))
    || !Array.isArray(value.chats) || value.chats.length > SAVED_THREADS || !value.chats.every(chat => savedChat(chat, true))) return null;
  const { list } = value;
  if (list !== undefined && !(record(list) && moment(list.at) && typeof list.filtered === 'boolean' && Array.isArray(list.rows)
    && list.rows.length <= SAVED_LIST_ROWS && list.rows.every(row => record(row) && plainId(row.id)
      && words(row.title, SAVED_LINE) && optional(row.at, 64) && optional(row.preview, SAVED_LINE) && optional(row.color, 64)))) return null;
  return value as Saved;
}

const bytes = (value: unknown) => utf8ToBytes(JSON.stringify(value)).length + 32;
/** The newest `rows` that fit, or none of them. */
function newest<T>(rows: readonly T[], room: number): readonly T[] {
  let from = rows.length;
  while (from > 0 && (room -= bytes(rows[from - 1])) >= 0) from--;
  return from ? rows.slice(from) : rows;
}
/** Over the limit the thread opened longest ago goes first, then the oldest rows of Home, then the last of the list. */
function fitted(saved: Saved): Saved {
  if (bytes(saved) <= SAVED_BYTES) return saved;
  let room = SAVED_BYTES - 1024;
  let { list, home } = saved;
  if (list) list = { ...list, rows: [...newest([...list.rows].reverse(), room)].reverse() };
  room -= bytes(list ?? 0);
  if (home) home = { ...home, rows: newest(home.rows, room) };
  room -= bytes(home ?? 0);
  const last = saved.chats.findIndex(chat => (room -= bytes(chat)) < 0);
  return { ...saved, list, home, chats: last < 0 ? saved.chats : saved.chats.slice(0, last) };
}

/** Where a thread's messages are: an agent's chat in the stream, or the pages read of its own record. */
export type SavedSource = { readonly chat?: ThreadLead | null; readonly pages?: readonly ThreadTimeline[] };
type Source = { readonly chat?: readonly [string, string]; readonly pages?: readonly ThreadTimeline[]; readonly socketGeneration: number;
  /** When the service confirmed the pages. A chat in the stream is confirmed as long as its connection stands. */ readonly at: number };

function pageMessages(threadId: string, pages: readonly ThreadTimeline[]): SavedMessage[] {
  return mergeThreadTimelinePages(pages).flatMap(entry => {
    const kind = threadEntryPresentation(entry);
    // A row that names another thread, or none, is not this thread's own.
    const own = entry.subject_stream.startsWith('thread:') ? entry.subject_stream === 'thread:' + threadId : entry.pointer.thread_id === threadId;
    const { text, full, sourceMissing } = threadEntryBody(entry);
    return own && kind !== 'activity' && !sourceMissing && text.trim() && !(kind === 'input' && parseNotificationAnswerNotice(text))
      ? [{ mine: kind === 'input', ...(threadHistorySent(entry) && { sent: true as const }), at: when(entry.happened_at), text: messageWords(text, kind === 'input'), ...(kind === 'input' && full && shortPoints(text, decodeMessageSummary(entry.summary))) }] : [];
  }).slice(-SAVED_MESSAGES);
}

type StreamState = ReturnType<typeof stream.getPentacleStreamState>;
/** What the service has confirmed: no waiting, failed or local row. */
// The service keeps the phone's own id on the echo of a message, so a row with that id is confirmed by its number from the
// service (a server row) or by the number of its echo (a row of this run); only a row of this run without either still waits.
export const confirmedRow = (row: PentacleTranscriptItem) => !row.sendState && !row.pending && !row.queuedWhileWorking && !row.id.startsWith('fallback:')
  && (!row.optimisticId || row.correlatedDaemonSeq != null || row.daemonSeq != null);
/** Only messages: no question, no answer to one, also not as the notice the agent got, and nothing the chat draws as a card or a line of activity. */
export function savedRow(row: PentacleTranscriptItem): SavedMessage | undefined {
  return confirmedRow(row) && !row.notificationId && !row.replyToQuestionId && row.text.trim()
    && (row.isUser ? !parseNotificationAnswerNotice(row.text) : row.displayRule === 'bubble:assistant' && row.tone !== 'agent' && !row.laneUpdate)
    ? { mine: row.isUser, at: when(row.timestamp), text: messageWords(row.text, row.isUser), ...(row.isUser && shortPoints(row.text, row.summary)), ...savedOrigin(row.threadOrigin) } : undefined;
}
/** The thread label of the live row, as far as it can be drawn again without the service. */
function savedOrigin(origin: PentacleTranscriptItem['threadOrigin']): Pick<SavedMessage, 'origin' | 'to'> {
  // Without a title of its own the label takes the title of the saved list, as the live chat takes its record.
  if (origin?.direction === 'from') return plainId(origin.threadId)
    ? { origin: { threadId: origin.threadId, title: plain(origin.title ?? '', SAVED_LINE), ...(origin.colorKey && words(origin.colorKey, 64) && { colorKey: origin.colorKey }) } } : {};
  if (origin?.direction === 'for') { const to = origin.threadIds.filter(plainId).slice(0, SAVED_THREADS); return to.length ? { to } : {}; }
  return {};
}
function chatMessages(state: StreamState, streamId: string): SavedMessage[] {
  const receipts = streamId !== ASSISTANT_STREAM_ID && threadReceipts(peekEventsForStream(state, streamId));
  return (selectSessionDetail(state, streamId, { visibleCount: SAVED_MESSAGES, includeDraft: false })?.transcriptItems ?? []).flatMap(row => {
    const copy = savedRow(row);
    return copy && receipts && threadEchoSent(row, receipts) ? { ...copy, sent: true as const } : copy ?? [];
  });
}

const bindingOf = (chat?: ThreadLead | null) => chat ? [chat.stream_id, chat.generation] as const : undefined;
const homeSession = (state: StreamState) => state.sessions.find(session => session.stream_id === ASSISTANT_STREAM_ID);
const sameBinding = (left?: readonly [string, string], right?: readonly [string, string]) => left?.[0] === right?.[0] && left?.[1] === right?.[1];
/** What is left of a copy without these threads and agents' chats. */
const permitted = (of: Saved, refused: readonly string[]): Saved => ({ ...of, ...(refused.includes(ASSISTANT_STREAM_ID) && { home: undefined, homeName: undefined }),
  chats: of.chats.filter(chat => !refused.includes(chat.thread!) && !refused.includes(chat.chat?.[0] ?? '')),
  list: of.list && { ...of.list, rows: of.list.rows.filter(row => !refused.includes(row.id)) } });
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
  /** What was taken last of Home and of each thread. */
  const taken = new Map<string, unknown>();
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
    sources.clear(); taken.clear();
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
    const kept: Saved = decoded.v === 3 ? decoded : { ...decoded, v: 3, home: undefined,
      chats: decoded.v === 2 ? decoded.chats.filter(copy => !copy.chat) : [] };
    show(current(owed.length ? permitted(kept, owed.map(id => id.replace(`${scope}:`, ''))) : kept));
    if (saved !== decoded) commit();
    if (owed.length && !off) io.owe([]);
    if (saved?.list) list.restore(scope, saved.list.rows.map(row => ({ thread_id: row.id, title: row.title, state: 'open', canonical_thread_id: row.id,
      merged_into: null, last_visible_at: row.at ?? null, ...(row.preview !== undefined && { status_preview: row.preview }) }) as unknown as ThreadOverview),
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
  const base = (): Saved => saved ?? { v: 3, scope: scope!, chats: [] };
  // Asked with every change of the stream, so the account is hashed once for each state of the connection.
  let hashed: { of?: typeof transport; scope?: string } = {};
  const account = () => {
    if (hashed.of !== transport) hashed = { of: transport, scope: transport?.credentialId && transport.serverIdentity
      ? voiceScopeHash({ serverIdentity: transport.serverIdentity, credentialId: transport.credentialId }) : undefined };
    return hashed.scope;
  };
  const accepted = () => !!scope && !off && !!transport?.ready && transport.socketGeneration !== refusedOn && account() === scope;

  const forget = (threadId: string) => { sources.delete(threadId); taken.delete(threadId); };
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
    if (source && !sameBinding(source.chat, now)) forget(threadId);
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
    owe(streamId);
    if (!saved) return;
    const chats = saved.chats.filter(chat => chat.chat?.[0] !== streamId);
    const home = streamId === ASSISTANT_STREAM_ID ? undefined : saved.home;
    if (chats.length === saved.chats.length && home === saved.home) return;
    show({ ...saved, chats, home });
    commit();
  }
  function without(gone: (threadId: string) => boolean) {
    for (const id of sources.keys()) if (gone(id)) forget(id);
    if (!saved) return;
    const chats = saved.chats.filter(chat => !gone(chat.thread!));
    const rows = saved.list?.rows.filter(row => !gone(row.id));
    if (chats.length === saved.chats.length && rows?.length === saved.list?.rows.length) return;
    show({ ...saved, chats, list: saved.list && { ...saved.list, rows: rows! } });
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
    const rows = kept.rows.filter(row => !closedRow(row) && row.canonical_thread_id === row.thread_id && plainId(row.thread_id))
      .slice(0, SAVED_LIST_ROWS).map((row): SavedRow => ({ id: row.thread_id, title: plain(row.title ?? '', SAVED_LINE),
        ...(when(row.last_visible_at) && { at: when(row.last_visible_at) }),
        ...(typeof row.status_preview === 'string' && { preview: plain(row.status_preview, SAVED_LINE) }),
        ...(swatchHue(kept.swatches.get(row.thread_id)) && { color: kept.swatches.get(row.thread_id) }) }));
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
    if (saved?.home && !peekEventsForStream(state, ASSISTANT_STREAM_ID).length && complete(state, ASSISTANT_STREAM_ID)
      || saved?.chats.some(({ chat }) => chat && emptied(state, chat))) capture(false);
  }
  /** Takes what the app holds now. On leaving also the time, because a chat in the stream was confirmed until here. */
  function capture(leaving: boolean) {
    clearTimeout(timer); timer = undefined;
    if (locked) reread();
    if (!accepted() || locked) return;
    const state = stream.getPentacleStreamState();
    protection(state);
    // A history that was given and holds nothing to save is an answer, too: the earlier messages go.
    const take = (rows: readonly SavedMessage[], held: SavedChat | undefined, facts: Partial<SavedChat>, confirmed?: number): SavedChat | undefined => {
      if (!rows.length) return undefined;
      const same = !!held && JSON.stringify(held.rows) === JSON.stringify(rows);
      const at = confirmed ?? (leaving || !same ? now() : held!.at);
      return same && at <= held!.at ? held : { ...facts, at, rows };
    };
    const fresh = (key: string, from: unknown) => {
      if (!leaving && taken.has(key) && taken.get(key) === from) return false;
      taken.set(key, from);
      return true;
    };
    const before = base();
    let { home } = before;
    if (homeSession(state) && complete(state, ASSISTANT_STREAM_ID) && fresh('home', state.eventBucketsByStream?.[ASSISTANT_STREAM_ID]))
      home = take(chatMessages(state, ASSISTANT_STREAM_ID), home, {});
    const held = new Map(before.chats.filter(({ chat }) => !chat || !emptied(state, chat)).map(chat => [chat.thread!, chat]));
    for (const [thread, source] of sources) {
      if (source.socketGeneration !== transport!.socketGeneration || (open && !open.has(thread))) continue;
      if (source.chat ? !given(state, source.chat) : !inTime(source.at)) continue;
      const streamId = source.chat?.[0];
      if (!fresh(thread, streamId ? state.eventBucketsByStream?.[streamId] : source.pages)) continue;
      const chat = take(streamId ? chatMessages(state, streamId) : pageMessages(thread, source.pages ?? []),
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
      if (!binding && saved?.chats.some(held => held.thread === thread) && !pageMessages(thread, pages ?? []).length) capture(false);
      else arm();
    },
    drop,
    chat: (thread: string) => { const chat = saved?.chats.find(row => row.thread === thread); return chat && inTime(chat.at) ? chat : undefined; },
    home: () => (saved?.home && inTime(saved.home.at) ? saved.home : undefined),
    /** The titles of the saved list, for the labels of saved messages. */
    titles: () => new Map((saved?.list && inTime(saved.list.at) ? saved.list.rows : []).map(row => [row.id, row.title] as const)),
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
