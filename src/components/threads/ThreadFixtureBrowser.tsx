import type { Delivery } from '../chat/Delivery';
import { subscribeChatDenial } from '../../services/pentacleStream';
import type { RecordSend, ThreadMediaDraft } from '../../services/threadSendProtocol';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { usePentacleStreamSelectorWhen } from '../../services/pentacleStream';
import { ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';
import type { NewThreadAction } from './ThreadChat';
import { ThreadBrowser, type ThreadMessageView, type ThreadView } from './ThreadBrowser';
import { decodeThreadShow, decodeThreadTimeline, threadEntryPresentation, threadReadAccessDenied, threadReplyAuthors, compareTimelineKeys as compareKeys, timelineEntryKey as entryKey, type ThreadShow, type ThreadLead, type ThreadTimeline, type ThreadTimelineEntry, type ThreadTimelineKey, type ThreadOverview } from '../../services/threadLedger';
import { useActiveTheme } from '../../../constants/themes';
import { ThreadFilingReads, type LaneInventory } from '../../services/threadLaneColors';
import { threadLaneDecoration, threadLaneLabel, threadMarks, type ThreadListPosition } from '../../services/threadViewModels';
import { type CatalogRevision, type ReviewLink, type RetainedReview, type OpenThreadQuestion } from '../../services/threadStatusContext';
import { threadChatCache, type ChatShow as Detail } from '../../services/threadChatCache';
import { savedThreads } from '../../services/savedThreads';
import { threadFinished, useThreadWork } from '../../services/finishedThreads';
import { useThreadStatusContext } from './useThreadStatusContext';
import { useThreadMilestones } from './useThreadMilestones';
import { useThreadStatus, type WarmStatus } from './useThreadStatus';
import type { ThreadStatusPage } from '../../services/threadStatus';
import { canArchiveThread, shownLead } from '../../services/threadManage';
import type { ThreadManage } from './ThreadMenu';
import { useRecapNote } from './useRecapNote';
import { canReplaceAgent, leadsByThread, readReplacement, type ReplaceChoice } from '../../services/threadReplace';
import type { ThreadReplaceActions } from './ThreadReplace';
import { confirmedThreadRequests, type ThreadTurn } from '../../services/threadTurnPresentation';

/** Injected fixture reads only; this component does not own a transport or credentials. */
export type FixtureThreadReader = {
  filtered?: boolean;
  launch?: { id: string; chat: ThreadLead };
  beginResume?: (threadId: string) => ((chat: ThreadLead) => boolean) | undefined;
  show: (threadId: string) => Promise<unknown>;
  timeline: (threadId: string, cursor?: unknown) => Promise<unknown>;
  latest?: (threadId: string) => Promise<{ page: unknown; coveredConfirmed: ReadonlySet<string> }>;
  questions?: (threadId: string) => Promise<OpenThreadQuestion[]>;
  catalog?: () => Promise<CatalogRevision[]>;
  review?: (threadId: string, link: ReviewLink, stillSelected: () => boolean) => Promise<RetainedReview | null>;
  milestones?: (threadId: string, cursor?: ThreadTimelineKey) => Promise<ThreadTimeline>;
  anchor?: (threadId: string, source: ThreadTimelineKey) => Promise<ThreadTimelineEntry | null>;
  status?: (threadId: string, decisions?: boolean, before?: number) => Promise<ThreadStatusPage>;
  refreshOverview?: () => void;
  manage?: { rename: (threadId: string, title: string) => Promise<void>; archive: (threadId: string, lead: ThreadLead | null) => Promise<void>;
    swapAgent: (threadId: string, lead: ThreadLead | null, choice: ReplaceChoice, requestId?: string) => Promise<void>; dismissReplace: (threadId: string, operationId: string) => Promise<void> };
};

function detailBinding(show: Detail) {
  const lead = (show.chat ?? show.lead) as Partial<ThreadLead> | null;
  return JSON.stringify([show.chat ? 'chat' : 'ledger', lead?.stream_id ?? null, lead?.generation ?? null]);
}
const NO_MESSAGES: readonly ThreadMessageView[] = [];
const NO_CONFIRMED: ReadonlySet<string> = new Set();

// An open thread proves its access every 15 seconds. Its history is read when
// something happened, and as a whole every minute: the service orders rows by
// when they happened, so one filed late can appear below the newest page.
const CHECK_EVERY = 15_000;
// While its agent changes, the thread says where that stands.
const CHECK_REPLACEMENT_EVERY = 2_000;
const READ_ALL_EVERY = 60_000;
const OWN_REPLY_WAIT = 10 * 60_000;
type Signal = 'access' | 'sent' | 'changed' | 'question' | 'whole';

// Keep the loaded boundaries while a replacement is outstanding. Messages name
// their thread in the stream, events in the pointer. Questions name neither.
function ownPages({ pages, threadId }: NonNullable<ReadState>, denial: boolean) {
  // Keep a legacy single stream through a revision change. Never infer ownership for
  // an unmarked row among thread rows or after an explicit refusal.
  const stream = pages[0]?.entries[0]?.subject_stream;
  if (!denial && stream && !stream.startsWith('thread:') && pages.every(page => page.entries.every(row =>
    row.subject_stream === stream && row.pointer.thread_id === undefined && threadEntryPresentation(row) !== 'activity'))) return pages;
  const own = (row: ThreadTimelineEntry) => row.subject_stream.startsWith('thread:')
    ? row.subject_stream === 'thread:' + threadId : row.pointer.thread_id === threadId;
  if (pages.every(page => page.entries.every(own))) return pages;
  return pages.map(page => ({ ...page, entries: page.entries.filter(own) }));
}

function replaceWindow(reading: NonNullable<ReadState>, changed: boolean) {
  return !!reading.needsWhole || (changed && ownPages(reading, false) !== reading.pages);
}

/** The loaded rows older than a newly read page, with the pages that hold them. */
function pagesBelow(pages: readonly ThreadTimeline[], key: ThreadTimelineKey): ThreadTimeline[] {
  return pages.flatMap(page => {
    const entries = page.entries.filter(row => compareKeys(entryKey(row), key) > 0);
    return entries.length === page.entries.length ? [page] : entries.length ? [{ ...page, entries }] : [];
  });
}
const loadedKeys = (pages: readonly ThreadTimeline[]) => {
  const rows = pages.flatMap(page => page.entries);
  return rows.length ? { first: entryKey(rows[0]), last: entryKey(rows[rows.length - 1]) } : null;
};

type StreamState = ReturnType<typeof import('../../services/pentacleStream').getPentacleStreamState>;
// The selector runs for every stream change, the cards change rarely.
const cardKeys = new WeakMap<StreamState['notifications'], string>();
function questionCards({ notifications }: StreamState) {
  let key = cardKeys.get(notifications);
  if (key === undefined) cardKeys.set(notifications, key = JSON.stringify(notifications
    .filter(item => item.question && !item.resolved_at).map(item => item.notification_id).sort()));
  return key;
}

/** Report what already reaches the phone and can mean that this thread changed. */
function useThreadSignals(threadId: string | undefined, show: Detail | null | undefined, intents: readonly ThreadTurn[] | undefined, signal: (kind: Signal) => void) {
  const linked = !!show?.chat;
  const lead = (show?.chat ?? show?.lead) as Partial<ThreadLead> | null | undefined;
  const leadId = lead?.stream_id;
  // A linked chat receives its own messages. Only its lead's place can change here.
  const activity = usePentacleStreamSelectorWhen(!!show, state => {
    const row = leadId ? state.sessions.find(item => item.stream_id === leadId) : undefined;
    const home = linked ? undefined : state.sessions.find(item => item.stream_id === ASSISTANT_STREAM_ID);
    return JSON.stringify([row?.session_generation, !!row && 'status' in row && row.status === 'closed',
      ...(linked ? [] : [row?.last_event_at, row?.working, home?.last_event_at])]);
  });
  const cards = usePentacleStreamSelectorWhen(!!show, questionCards);
  const target = show && threadId ? JSON.stringify([threadId, leadId, linked]) : undefined;
  const seen = useRef<{ target?: string; activity: string; cards: string }>({ activity, cards });
  useEffect(() => {
    const prior = seen.current;
    seen.current = { target, activity, cards };
    if (!target || prior.target !== target) return;
    if (prior.cards !== cards) signal('question');
    else if (prior.activity !== activity) signal('changed');
  }, [target, activity, cards, signal]);

  // Local saves and held retries have no remote turn to refresh.
  const own = (intents ?? []).flatMap(entry => entry.kind === 'thread_intent' && entry.transportStarted && entry.intent.threadId === threadId ? [entry] : []);
  const states = JSON.stringify(own.map(entry => [entry.intent.requestId, entry.state ?? entry.refusalCode ?? null]));
  const open = JSON.stringify(own.filter(entry => !entry.refusalCode
    && !['answered', 'dropped', 'not_delivered', 'failed_after_delivery'].includes(entry.state ?? '')).map(entry => entry.intent.requestId));
  const sent = useRef<{ threadId?: string; states: Map<string, string | null> }>({ states: new Map() });
  const waiting = useRef({ open: '[]', since: 0 });
  useEffect(() => {
    const prior = sent.current;
    const next = new Map<string, string | null>(JSON.parse(states));
    sent.current = { threadId, states: next };
    if (waiting.current.open !== open) waiting.current = { open, since: Date.now() };
    if (prior.threadId === threadId && [...next].some(([id, state]) => prior.states.has(id) && prior.states.get(id) !== state)) signal('sent');
  }, [threadId, states, open, signal]);
  return useCallback(() => waiting.current.open !== '[]' && Math.abs(Date.now() - waiting.current.since) < OWN_REPLY_WAIT, []);
}

// A successful public overview can carry a merge pointer without permission to read either thread.
function hasDetail(row: ThreadShow | null): row is ThreadShow {
  return !!row?.filing && typeof row.stream_id === 'string' && !!row.stream_id.trim()
    && typeof row.revision === 'string' && !!row.revision.trim();
}

function combinedInto(row: ThreadShow | null, target: string) {
  return hasDetail(row) && row.state === 'finished' && row.thread_id !== target && /^thr-[a-f0-9]{32}$/.test(target)
    && row.merged_into === target && row.canonical_thread_id === target;
}

function destination(row: ThreadShow | null, id: string): row is ThreadShow {
  return hasDetail(row) && row.merged_into === null && row.canonical_thread_id === id
    && ['open', 'parked', 'finished'].includes(row.state) && !!row.title.trim();
}

function provesResume(value: unknown, id: string, prior: ThreadLead, current: ThreadLead) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proof = value as Record<string, unknown>;
  const fields = ['thread_id', 'stream_id', 'previous_generation', 'generation'];
  const hasEarlier = Object.prototype.hasOwnProperty.call(proof, 'earlier_generations');
  if (Object.keys(proof).length !== fields.length + (hasEarlier ? 1 : 0) || !fields.every(key =>
    Object.prototype.hasOwnProperty.call(proof, key) && typeof proof[key] === 'string' && proof[key].trim().length > 0)
    || proof.thread_id !== id || proof.stream_id !== prior.stream_id || proof.stream_id !== current.stream_id
    || proof.generation !== current.generation || proof.previous_generation === current.generation) return false;

  // The service attests consecutive resumes of the same session. A receipt can
  // predate the last hop. Validate the entire chain even for a recent receipt.
  const previous = new Set([proof.previous_generation]);
  if (hasEarlier) {
    const earlier = proof.earlier_generations;
    if (!Array.isArray(earlier) || earlier.length === 0) return false;
    for (const generation of earlier) {
      if (typeof generation !== 'string' || !generation.trim() || generation === current.generation
        || previous.has(generation)) return false;
      previous.add(generation);
    }
  }
  return previous.has(prior.generation);
}

function detail(decoded: ThreadShow | null, id: string, { launch, filtered }: FixtureThreadReader,
  renew?: (chat: ThreadLead) => boolean): Detail | null | 'pending' {
  if (!decoded || (filtered && (decoded.merged_into !== null || decoded.canonical_thread_id !== id))) return null;
  const { request_id: _requestId, ...answer } = decoded;
  // The elapsed time moves with every answer. Only the state is news.
  const row = answer.replacement as Record<string, unknown> | undefined;
  readReplacement(answer);
  const show = row && 'elapsed_ms' in row ? { ...answer, replacement: { ...row, elapsed_ms: undefined } } : answer;
  if (leadsByThread(show)) return show.merged_into === null && show.canonical_thread_id === id ? show as Detail : null;
  const chat = show.chat as Partial<ThreadLead> | null;
  const lead = show.lead as Partial<ThreadLead> | null;
  if (launch?.id === id) {
    // Never substitute another ready session, or fall back to a ledger send while binding.
    if (chat?.stream_id && chat.stream_id !== launch.chat.stream_id) return null;
    if (!chat?.stream_id || !chat.generation || !show.lead_qualifies || !lead?.stream_id || !lead.generation)
      return chat?.generation && chat.generation !== launch.chat.generation ? null : 'pending';
  }
  if (show.chat === undefined) return show as Detail;
  if (!show.lead_qualifies || show.merged_into || show.state !== 'open' || show.canonical_thread_id !== id
    || typeof chat?.stream_id !== 'string' || !chat.stream_id || typeof chat.generation !== 'string' || !chat.generation
    || chat.stream_id !== lead?.stream_id || chat.generation !== lead.generation) return null;
  if (launch?.id === id && chat.generation !== launch.chat.generation) {
    const next = { stream_id: chat.stream_id, generation: chat.generation };
    if (show.merged_into !== null || !provesResume(show.chat_resume, id, launch.chat, next) || !renew?.(next)) return null;
  }
  return show as Detail;
}

function timelinePage(value: unknown, id: string) {
  // Legacy pages are correlated by request ID alone. Reject a contradictory explicit ID.
  if (value && typeof value === 'object' && 'thread_id' in value && value.thread_id !== id) return null;
  const page: ThreadTimeline | null = decodeThreadTimeline(value);
  return page && { type: page.type, entries: page.entries, next_key: page.next_key,
    has_more: typeof page.has_more === 'boolean' ? page.has_more : undefined };
}

function transientReadFailure(error: unknown) {
  // A missed RPC, even with an unfamiliar service error, says nothing about access.
  // Local identity and page validation failures still retire the invalid window.
  return !threadReadAccessDenied(error) && !(error instanceof Error && error.message === 'Thread unavailable');
}


type ReadState = { combinedTarget?: string; combinedTitle?: string; threadId: string; reader: FixtureThreadReader; show: Detail | null; openingShow?: Detail; messagesReadyAt?: number; pages: ThreadTimeline[]; needsWhole?: boolean; coveredConfirmed?: ReadonlySet<string>; verifiedOn?: string | symbol; earlierRequest?: symbol; unavailable: boolean; accessDenied?: boolean; deniedOn?: string | symbol | null } | null;

export function ThreadFixtureBrowser({ threads, onBack, newThread, reader, onReadFailure, drafts, onDraftChange, overviews, laneInventory, laneInventoryCurrent = false, onSelection, onShow, onSend, mediaDraft, localProjectionPending = false, sendEnabled, sendPending, initialThreadId, intents, remote, onRefresh, delivery, refreshKey = 'fixture', listPending = false, listFailed = false, filingReads, listPosition, onReadDenied, chatScope, onComposer }: { /** The account and protection mode an answer is kept for. Without it none is kept. */ chatScope?: string; onBack?: () => void; listPosition?: ThreadListPosition; onReadDenied?: (threadId: string) => void; filingReads?: ThreadFilingReads; refreshKey?: string | symbol | null; listPending?: boolean; listFailed?: boolean; localProjectionPending?: boolean; threads: readonly ThreadView[]; newThread?: NewThreadAction; reader: FixtureThreadReader; overviews: readonly ThreadOverview[]; onReadFailure?: (threadId: string) => void; drafts?: Readonly<Record<string, string>>; onDraftChange?: (threadId: string, text: string) => void; laneInventory?: LaneInventory; laneInventoryCurrent?: boolean; onSelection?: (id: string | null) => void; onShow?: (id: string, show: ThreadShow | null) => void; onSend?: (id: string, ...args: Parameters<RecordSend>) => ReturnType<RecordSend>; mediaDraft?: ThreadMediaDraft; sendEnabled?: boolean; sendPending?: boolean; initialThreadId?: string; intents?: readonly ThreadTurn[]; remote?: readonly ThreadTurn[]; onRefresh?: (id: string) => void; delivery?: Delivery; onComposer?: (id: string, chat: boolean, agents: readonly string[]) => void }) {
  const { palette } = useActiveTheme();
  const fixtureReads = useMemo(() => new ThreadFilingReads(), [reader, refreshKey]);
  const reads = filingReads ?? fixtureReads;
  useSyncExternalStore(reads.subscribe, reads.snapshot, reads.snapshot);
  useLayoutEffect(() => {
    if (!filingReads) fixtureReads.acceptList(fixtureReads.beginList(), overviews);
  }, [filingReads, fixtureReads, overviews]);
  const currentReads = useRef(reads);
  currentReads.current = reads;
  const showRequest = useRef(0);
  const [linkedRefresh, setLinkedRefresh] = useState<number>();
  const [milestoneRefresh, setMilestoneRefresh] = useState(0);
  const [current, setCurrent] = useState<ReadState>(null);
  const warm = useMemo<WarmStatus>(() => ({}), [reader, reader.status, chatScope, refreshKey]);
  useLayoutEffect(() => {
    const id = warm.last?.threadId;
    if (id && !listPending && !reader.filtered && !threads.some(row => row.id === id)) warm.last = undefined;
  }, [warm, threads, listPending, reader]);
  const epoch = useRef(0);
  const active = useRef<ReadState>(null);
  const currentReader = useRef(reader);
  currentReader.current = reader;
  const currentIntents = useRef(intents);
  currentIntents.current = intents;
  const readLatest = useCallback(async (id: string) => {
    if (reader.latest) return reader.latest(id);
    const coveredConfirmed = confirmedThreadRequests(currentIntents.current ?? [], id);
    return { page: await reader.timeline(id), coveredConfirmed };
  }, [reader]);
  const lastRefreshKey = useRef(refreshKey);
  const currentRefreshKey = useRef(refreshKey);
  currentRefreshKey.current = refreshKey;
  const isCurrent = useCallback((version: number) => version === epoch.current
    && currentReader.current === reader && currentRefreshKey.current === refreshKey
    && currentReads.current === reads, [reader, refreshKey, reads]);
  const isShowCurrent = useCallback((version: number, token: number) => isCurrent(version)
    && showRequest.current === token, [isCurrent]);
  const setRead = useCallback((next: ReadState) => { active.current = next; setCurrent(next); }, []);
  const recap = useRecapNote(reader, intents, remote);
  const { open: openRecap, end: endRecap, readShow } = recap;
  // The access check runs beside a page read. The newest permitted show counts,
  // and a read whose window or connection was retired no longer holds the next one.
  const proven = useRef<Detail | null>(null);
  const pageRead = useRef<{ live: () => boolean } | null>(null);
  const wake = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => { threadChatCache.enter(chatScope); }, [chatScope]);
  useLayoutEffect(() => {
    for (const row of overviews) if (row.state !== 'open' || row.merged_into) {
      threadChatCache.drop(row.thread_id);
      savedThreads.drop(row.thread_id);
      if (active.current?.threadId === row.thread_id) setRead({ ...active.current });
    }
  }, [overviews, setRead]);
  const rejectRead = useCallback((threadId: string, denied: boolean, retireList = denied, combinedTarget?: string) => {
    epoch.current += 1;
    endRecap();
    warm.last = undefined;
    threadChatCache.drop(threadId);
    savedThreads.drop(threadId);
    reads.invalidateShow(threadId);
    if (retireList) onReadDenied?.(threadId);
    setRead({ threadId, reader, show: null, pages: [], unavailable: true, combinedTarget, accessDenied: denied, deniedOn: denied ? currentRefreshKey.current : undefined });
    onShow?.(threadId, null);
  }, [reader, setRead, onShow, reads, onReadDenied, warm, endRecap]);
  // Retire A's send binding and history immediately. Keep A selected so an undo
  // can restore its own draft. Only an explicit tap can change the selection.
  const checkCombined = useCallback(async (id: string, target: string, token: number,
    first: ThreadShow | null, follow?: (id: string) => void) => {
    proven.current = null;
    rejectRead(id, false, true, target);
    const version = epoch.current;
    const live = () => isShowCurrent(version, token) && active.current?.combinedTarget === target;
    if (refreshKey === null || reader.launch?.id === id) return;
    const show = async (key: string) => decodeThreadShow(await reader.show(key), key);
    try {
      const source = first ?? await show(id);
      if (!live() || !source || !combinedInto(source, target)) return;
      const next = await show(target);
      if (!live() || !destination(next, target)) return;
      // A slow target read can straddle an undo or a second combination.
      const confirmed = await show(id);
      if (!live() || !combinedInto(confirmed, target) || confirmed?.revision !== source.revision) return;
      if (follow) follow(target);
      else if (active.current) setRead({ ...active.current, verifiedOn: refreshKey, combinedTitle: next.title });
    } catch { /* Leave the neutral unavailable view until the next access check. */ }
  }, [isShowCurrent, reader, refreshKey, rejectRead, setRead]);
  // A finished thread has no view. What is running for it ends first, then the screen goes back to where it was opened from.
  // Every check says it anew, so an end that nothing else tells is seen by the next one.
  const [finished, setFinished] = useState<{ id: string }>();
  const leave = useRef(() => {});
  const working = useThreadWork(finished?.id) || !!sendPending || !!delivery?.source.submitting?.length;
  useEffect(() => {
    if (!finished || working) return;
    const { id } = finished;
    setFinished(undefined);
    if (active.current?.threadId !== id) return;
    epoch.current += 1;
    endRecap();
    warm.last = undefined;
    threadChatCache.drop(id);
    savedThreads.drop(id);
    reads.invalidateShow(id);
    leave.current();
  }, [finished, working, endRecap, warm, reads]);
  const signalRead = useRef<((kind: Signal) => void) | undefined>(undefined);
  const signal = useCallback((kind: Signal) => signalRead.current?.(kind), []);
  // Keep the permission object across equal answers. A slower page can still
  // supply this thread's rows after a change, but cannot vouch for other rows.
  const acceptPages = useCallback((next: NonNullable<ReadState>, permission: Detail | null) => {
    const pages = permission === proven.current ? next.pages : ownPages(next, false);
    if (pages === next.pages) setRead(next);
    else {
      setRead({ ...next, pages, needsWhole: true, earlierRequest: undefined });
      signal('whole');
    }
  }, [setRead, signal]);
  useEffect(() => subscribeChatDenial?.(id => {
    if (warm.last?.threadId === id) warm.last = undefined;
    const reading = active.current;
    if (reading?.combinedTarget === id) {
      rejectRead(reading.threadId, false, true, id);
      onReadDenied?.(id);
      return;
    }
    if (reading?.threadId !== id) {
      // An earlier read may still contain the refused thread, even at the same revision.
      if (reading && !reading.unavailable && !reading.show?.chat && (reading.show || pageRead.current?.live())) {
        epoch.current += 1;
        setRead({ ...reading, pages: ownPages(reading, true), needsWhole: true, earlierRequest: undefined });
        signal('whole');
      }
      onReadDenied?.(id);
      return;
    }
    rejectRead(id, true);
    onReadFailure?.(id);
  }), [onReadFailure, onReadDenied, rejectRead, setRead, signal, warm]);
  useEffect(() => () => { epoch.current += 1; active.current = null; }, []);
  useEffect(() => {
    if (active.current && active.current.reader !== reader) {
      epoch.current += 1;
      setRead(null);
    }
  }, [reader, setRead]);
  useEffect(() => {
    if (!listPending && !reader.filtered && active.current && !active.current.unavailable && !threads.some((thread) => thread.id === active.current?.threadId)) {
      epoch.current += 1;
      setRead(null);
    }
  }, [reader, threads, setRead, listPending]);
  const select = useCallback((threadId: string | null, following = false) => {
    const version = ++epoch.current;
    onSelection?.(threadId);
    if (!threadId) { endRecap(); setRead(null); return; }
    openRecap();
    if (warm.last?.threadId !== threadId) warm.last = undefined;
    // A chat confirmed before starts from its messages, also without a connection. The live read decides about it.
    const kept = following ? null : threadChatCache.peek(chatScope, threadId);
    const waiting = { threadId, reader, show: null, pages: [], unavailable: false };
    if (kept || refreshKey !== null) setRead({ ...waiting, show: kept ?? null });
    if (refreshKey === null) return;
    reads.invalidateShow(threadId);
    const token = showRequest.current = reads.beginShow();
    const ticket = threadChatCache.ticket();
    const opening = { live: () => isCurrent(version) };
    void (async () => {
      try {
        const renew = reader.beginResume?.(threadId);
        const row = await readShow(threadId);
        if (!isShowCurrent(version, token)) return;
        if (following && !destination(row, threadId)) { rejectRead(threadId, true); return; }
        if (row?.merged_into) return checkCombined(threadId, row.merged_into, token, row);
        if (threadFinished(row)) { setFinished({ id: threadId }); return; }
        const show = detail(row, threadId, reader, renew);
        if (show === 'pending' || (show && !show.chat)) {
          threadChatCache.keep(ticket, chatScope, threadId);
          if (kept) setRead(waiting);
        }
        if (show === 'pending') return; // Keep the initial loading view until the next refresh.
        if (!show || show.state === 'unregistered') {
          rejectRead(threadId, show?.state === 'unregistered', true);
          onReadFailure?.(threadId);
          return;
        }
        reads.acceptShow(threadId, token, show);
        proven.current = show;
        if (show.chat) {
          threadChatCache.keep(ticket, chatScope, threadId, show);
          setLinkedRefresh(AppState.currentState === 'background' ? undefined : token);
          setRead({ threadId, reader, show, pages: [], verifiedOn: refreshKey, unavailable: false });
          return;
        }
        // Authorize Status alongside history. The composer and other reads
        // still need a decoded page before they can use the selected show.
        if (reader.status) setRead({ ...waiting, openingShow: show, verifiedOn: refreshKey });
        pageRead.current = opening;
        const latest = await readLatest(threadId);
        const page = timelinePage(latest.page, threadId);
        if (!isCurrent(version)) return;
        if (!page) throw new Error('Thread unavailable');
        const permitted = proven.current ?? show;
        acceptPages({ threadId, reader, show: permitted, messagesReadyAt: Date.now(), pages: [page], coveredConfirmed: latest.coveredConfirmed, verifiedOn: refreshKey, unavailable: false }, show);
        onShow?.(threadId, permitted);
      } catch (error) {
        if (pageRead.current === opening ? isCurrent(version) : isShowCurrent(version, token)) {
          // Leave the opening view or the saved conversation in place for the next check.
          if (transientReadFailure(error)) { reads.acceptShow(threadId, token); return; }
          rejectRead(threadId, threadReadAccessDenied(error));
          onReadFailure?.(threadId);
        }
      } finally {
        if (pageRead.current === opening) { pageRead.current = null; wake.current?.(); }
      }
    })();
  }, [reader, readLatest, setRead, acceptPages, onReadFailure, onSelection, onShow, isCurrent, isShowCurrent, refreshKey, rejectRead, reads, chatScope, warm, checkCombined,
    openRecap, endRecap, readShow]);
  leave.current = onBack ?? (() => select(null));
  const openedInitial = useRef<string | undefined>(undefined);
  useEffect(() => {
    // A saved list row is not a live one: a link opens once the live list has answered, as before saved lists.
    if (refreshKey === null || !initialThreadId || openedInitial.current === initialThreadId || (!reader.filtered && (listPending || !threads.some((thread) => thread.id === initialThreadId)))) return;
    openedInitial.current = initialThreadId;
    if (active.current?.threadId !== initialThreadId) select(initialThreadId);
  }, [initialThreadId, reader, threads, select, refreshKey, listPending]);
  const loadEarlier = useCallback((threadId: string, cursor: unknown) => {
    const snapshot = active.current;
    if (refreshKey === null || !snapshot || snapshot.reader !== reader || snapshot.threadId !== threadId || snapshot.earlierRequest || snapshot.needsWhole || !snapshot.pages.length || JSON.stringify(snapshot.pages.at(-1)?.next_key) !== JSON.stringify(cursor) || cursor === null) return;
    if (snapshot.pages.at(-1)?.has_more === false) return;
    const version = epoch.current;
    const permission = proven.current;
    const request = Symbol();
    setRead({ ...snapshot, earlierRequest: request });
    void (async () => {
      try {
        const page = timelinePage(await reader.timeline(threadId, cursor), threadId);
        if (!page) throw new Error('Thread unavailable');
        const latest = active.current;
        if (!isCurrent(version) || latest?.earlierRequest !== request) return;
        acceptPages({ ...latest, earlierRequest: undefined, pages: [...latest.pages, page] }, permission);
      } catch (error) {
        const latest = active.current;
        if (!isCurrent(version) || latest?.earlierRequest !== request) return;
        // A local paging timeout says nothing about the current authorized window.
        const denied = threadReadAccessDenied(error);
        if (denied || (reader.filtered && !transientReadFailure(error))) rejectRead(threadId, denied);
        else setRead({ ...latest, earlierRequest: undefined });
        onReadFailure?.(threadId);
      }
    })();
  }, [reader, setRead, acceptPages, onReadFailure, isCurrent, refreshKey, rejectRead]);
  const awaitingReply = useThreadSignals(current?.threadId, current?.reader === reader ? current.show : null, intents, signal);
  // The service refused a message as one for a finished thread. The view does not wait for its next check.
  const late = (intents ?? []).flatMap(entry => entry.kind === 'thread_intent' && entry.refusalCode === 'thread_transition_invalid'
    && entry.intent.threadId === current?.threadId ? [entry.intent.requestId] : []).join();
  useEffect(() => { if (late) signal('access'); }, [late, signal]);
  // The screen retires its attention facts a minute after a list read without an answer.
  const list = useRef({ overviews, listPending });
  list.current = { overviews, listPending };
  const listAsked = useRef<readonly ThreadOverview[] | null>(null);
  const known = (rows: readonly ThreadOverview[]) => rows.some(row => row.waiting !== undefined);
  // Expired attention also replaces the rows, but it is not an answer.
  if (listAsked.current && listAsked.current !== overviews && (known(overviews) || !known(listAsked.current))) listAsked.current = null;
  const milestonesFailed = useRef(false);
  // A changed callback must not restart the schedule below.
  const handlers = useRef({ rejectRead, onShow, onReadFailure, onRefresh, checkCombined });
  handlers.current = { rejectRead, onShow, onReadFailure, onRefresh, checkCombined };
  // A refusal ends the schedule. A new choice or a new connection starts a fresh one.
  const refused = !!current?.accessDenied && current.deniedOn === refreshKey;
  // Refresh only the selected thread, including the window already paged in.
  useEffect(() => {
    const reconnected = lastRefreshKey.current !== refreshKey;
    lastRefreshKey.current = refreshKey;
    if (reconnected && active.current) openRecap();
    if (!current?.threadId || current.reader !== reader || refused) return;
    if (refreshKey === null) {
      if (active.current) setRead({ ...active.current, verifiedOn: undefined, earlierRequest: undefined });
      return;
    }
    const id = current.threadId;
    const opened = Date.now();
    // When each read is due next. A page read has no say over the access check.
    const due = { check: opened + CHECK_EVERY, newest: Infinity, all: opened + READ_ALL_EVERY, extras: opened + READ_ALL_EVERY };
    let free = opened + CHECK_EVERY;
    let checking = false;
    let stopped = false;
    // The screen reads the list itself on a new connection.
    let joining = reconnected;
    let away = AppState.currentState === 'background';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const every = () => readReplacement(proven.current)?.state === 'running' ? CHECK_REPLACEMENT_EVERY : CHECK_EVERY;
    const mine = () => {
      const reading = active.current;
      return !stopped && reading?.threadId === id && reading.reader === reader
        && !(reading.accessDenied && reading.deniedOn === refreshKey);
    };
    const paging = () => !!pageRead.current?.live();
    const pagesDue = (now: number) => !paging() && Math.min(due.newest, due.all) <= now;
    const arm = () => {
      clearTimeout(timer);
      if (checking || away || !mine()) return;
      const next = Math.min(due.check, due.extras, paging() ? Infinity : Math.min(due.newest, due.all));
      timer = setTimeout(run, Math.min(Math.max(next - Date.now(), 0), CHECK_EVERY));
    };
    const run = () => {
      if (checking || away || !mine()) return;
      const now = Date.now();
      // A device clock set back must not hold the next whole read.
      due.all = Math.min(due.all, now + READ_ALL_EVERY);
      due.extras = Math.min(due.extras, now + READ_ALL_EVERY);
      if (awaitingReply()) due.newest = Math.min(due.newest, now);
      void check(now);
    };
    // Repeat what was not read, at the pace of the access check.
    const retryAt = (started: number) => Math.max(started + CHECK_EVERY, Date.now());
    const check = async (started: number) => {
      const reading = active.current!;
      const whole = !paging() && due.all <= started;
      const extras = !joining && (whole || due.extras <= started);
      due.check = started + every();
      if (extras || whole) due.extras = started + READ_ALL_EVERY;
      // A fresh authorization check supersedes an unfinished initial show.
      if (!reading.show && !paging()) epoch.current += 1;
      const version = epoch.current;
      // A refused thread left the list. Only a newer list can carry it again.
      if (extras || (!joining && (listAsked.current || list.current.listPending || !reading.show))) {
        listAsked.current = list.current.overviews;
        reader.refreshOverview?.();
      }
      joining = false;
      const token = showRequest.current = reads.beginShow();
      const ticket = threadChatCache.ticket();
      checking = true;
      let done = false;
      const noHistory = () => { due.newest = Infinity; due.all = Math.max(due.all, started + READ_ALL_EVERY); };
      try {
        const renew = reader.beginResume?.(id);
        const row = await readShow(id);
        if (!isShowCurrent(version, token)) return;
        done = true;
        if (row?.merged_into) {
          noHistory();
          await handlers.current.checkCombined(id, row.merged_into, token, row);
          return;
        }
        if (threadFinished(row)) { noHistory(); setFinished({ id }); return; }
        setFinished(undefined);
        if (active.current?.combinedTarget && !destination(row, id)) {
          noHistory();
          handlers.current.rejectRead(id, true);
          return;
        }
        const show = detail(row, id, reader, renew);
        if (!show || show === 'pending' || show.state === 'unregistered') {
          noHistory();
          if (show !== 'pending') { handlers.current.rejectRead(id, show?.state === 'unregistered', true); return; }
          if (paging()) epoch.current += 1;
          threadChatCache.keep(ticket, chatScope, id);
          reads.acceptShow(id, token);
          setRead({ threadId: id, reader, show: null, pages: [], unavailable: false });
          return;
        }
        const prior = active.current;
        if (!prior || prior.threadId !== id) return;
        reads.acceptShow(id, token, show);
        threadChatCache.keep(ticket, chatScope, id, show);
        // Any difference in the thread's own facts can come with new history.
        const changed = JSON.stringify(show) !== JSON.stringify(proven.current);
        if (changed) proven.current = show;
        if (extras || milestonesFailed.current) setMilestoneRefresh(value => value + 1);
        if (show.chat) {
          noHistory();
          if (paging()) epoch.current += 1;
          // A link can be withdrawn without changing this thread's revision.
          setLinkedRefresh(away ? undefined : token);
          if (prior.verifiedOn !== refreshKey || JSON.stringify(show) !== JSON.stringify(prior.show))
            setRead({ threadId: id, reader, show, pages: [], verifiedOn: refreshKey, unavailable: false });
          return;
        }
        // The chat goes at once, not when the history has arrived.
        if (prior.show?.chat || prior.combinedTarget) setRead({ threadId: id, reader, show: null, pages: [], unavailable: false });
        const now = Date.now();
        if (changed || (!paging() && (prior.needsWhole || !prior.pages.length))) due.newest = Math.min(due.newest, now);
        if (!paging() && (!prior.show || prior.unavailable || prior.verifiedOn !== refreshKey)) due.all = Math.min(due.all, now);
        if (pagesDue(now)) void readPages(started, token, replaceWindow(prior, changed));
      } catch (error) {
        if (!isShowCurrent(version, token)) return;
        reads.acceptShow(id, token);
        setLinkedRefresh(undefined);
        // The first page still runs on the permission it was given.
        if (transientReadFailure(error)) return;
        handlers.current.rejectRead(id, threadReadAccessDenied(error));
        handlers.current.onReadFailure?.(id);
      } finally {
        checking = false;
        due.check = Math.min(due.check, started + every());
        if (!done && (isCurrent(version) || !active.current?.needsWhole)) {
          const retry = retryAt(started);
          if (due.newest <= retry) due.newest = retry;
          if (due.all <= retry) due.all = retry;
          if (extras) due.extras = retry;
        }
        arm();
      }
    };
    // Runs after a permission. Later checks go on beside it: a refusal retires
    // its epoch, a permission lets it finish however long a page takes.
    const readPages = async (started: number, token: number, replace: boolean) => {
      const version = epoch.current;
      const permission = proven.current;
      const reading = pageRead.current = { live: () => isCurrent(version) };
      let whole = replace;
      const takeWhole = () => { whole = true; due.all = started + READ_ALL_EVERY; };
      if (due.all <= Date.now()) takeWhole();
      due.newest = Infinity;
      free = started + CHECK_EVERY;
      let done = false;
      try {
        const prior = active.current!;
        let pages: ThreadTimeline[] = [];
        let coveredConfirmed = prior.coveredConfirmed ?? NO_CONFIRMED;
        let window = prior.pages;
        let boundary = window.length > 1 ? window.at(-1)?.next_key : undefined;
        let cursor: ThreadTimelineKey | null = null;
        do {
          const response = cursor === null ? await readLatest(id) : { page: await reader.timeline(id, cursor) };
          const page = timelinePage(response.page, id);
          if (!isCurrent(version)) return;
          if ('coveredConfirmed' in response && response.coveredConfirmed) coveredConfirmed = response.coveredConfirmed;
          if (!page || (cursor && page.next_key && compareKeys(cursor, page.next_key) >= 0))
            throw new Error('Thread unavailable');
          const reading = active.current;
          if (!reading) return;
          if (reading.pages !== window) {
            // A successful tap extends the window while keeping its existing pages.
            if (!window.every((loaded, index) => reading.pages[index] === loaded)) return;
            window = reading.pages;
            boundary = window.at(-1)?.next_key;
          }
          if (whole && !pages.length) {
            const first = window[0];
            const oldCursor = first?.next_key;
            if (reading.earlierRequest && JSON.stringify(oldCursor) !== JSON.stringify(page.next_key))
              setRead({ ...reading, earlierRequest: undefined });
            // A new row can displace the first page's tail even before the first tap.
            // A replacement containing only known rows can publish its new cursor directly.
            if (boundary === undefined && oldCursor && page.next_key && compareKeys(page.next_key, oldCursor) < 0) {
              const known = new Set(first.entries.map(row => JSON.stringify(entryKey(row))));
              if (page.entries.some(row => !known.has(JSON.stringify(entryKey(row))))) boundary = oldCursor;
            }
          }
          cursor = page.next_key;
          // When both reads reached the end, the old cursor must not clip a late or restored row.
          const bothFinal = page.has_more === false && window.at(-1)?.has_more === false;
          const endOfWindow = whole && !bothFinal ? boundary : undefined;
          if (endOfWindow && cursor && compareKeys(cursor, endOfWindow) > 0) {
            // The refresh can cross the old boundary when new rows shift the pages.
            // Keep the oldest row already read and leave earlier rows for the next tap.
            const entries = page.entries.filter(entry => compareKeys(entryKey(entry), endOfWindow) <= 0);
            const last = entries.at(-1);
            if (last) pages.push({ ...page, entries, next_key: entryKey(last), has_more: true });
            else if (pages.length) pages[pages.length - 1] = { ...pages[pages.length - 1], has_more: true };
            cursor = pages.at(-1)?.next_key ?? null;
            break;
          }
          pages.push(page);
          // A final page can still name its last row. Stop paging and stitching
          // here while still reconciling locally confirmed messages.
          if (page.has_more === false) cursor = null;
          if (whole) continue;
          const loaded = loadedKeys(window);
          // Rows between this page and the loaded ones are still unread.
          if (loaded && cursor && compareKeys(cursor, loaded.first) < 0) continue;
          if (loaded && cursor && compareKeys(cursor, loaded.last) <= 0) pages.push(...pagesBelow(window, cursor));
          const covered = reading.coveredConfirmed ?? NO_CONFIRMED;
          const sent = new Set(pages.flatMap(({ entries }) => entries.filter(entry => threadEntryPresentation(entry) === 'input').map(entry => entry.request_id)));
          if ([...coveredConfirmed].every(request => covered.has(request) || sent.has(request))) break;
          // A message can be filed below the newest page. Only the whole window may retire its local copy.
          takeWhole();
          pages = [];
          cursor = null;
          boundary = window.length > 1 ? window.at(-1)?.next_key : undefined;
        } while (!pages.length || (cursor !== null && (!whole || boundary === null || (boundary && compareKeys(cursor, boundary) < 0))));
        const latest = active.current;
        const show = proven.current;
        if (!isCurrent(version) || !latest || latest.threadId !== id || latest.pages !== window || !show) return;
        const changed = JSON.stringify(latest.show) !== JSON.stringify(show);
        const samePages = JSON.stringify(latest.pages) === JSON.stringify(pages);
        const revalidated = latest.verifiedOn !== refreshKey;
        const previousCoverage = latest.coveredConfirmed ?? NO_CONFIRMED;
        const sameCoverage = previousCoverage.size === coveredConfirmed.size && [...coveredConfirmed].every(id => previousCoverage.has(id));
        if (replace || permission !== show || changed || !samePages || !sameCoverage || latest.unavailable || revalidated) {
          // A final page retires an outstanding tap even if the cursor is unchanged.
          // A late response cannot append rows or clear a subsequent tap.
          const tail = pages.at(-1);
          const sameCursor = tail?.has_more !== false
            && JSON.stringify(latest.pages.at(-1)?.next_key) === JSON.stringify(tail?.next_key ?? null);
          acceptPages({ ...latest, show, openingShow: undefined, verifiedOn: refreshKey, pages: samePages ? latest.pages : pages, coveredConfirmed: sameCoverage ? previousCoverage : coveredConfirmed, unavailable: false, accessDenied: undefined, deniedOn: undefined,
            needsWhole: false, earlierRequest: sameCursor ? latest.earlierRequest : undefined }, permission);
        }
        if (changed || revalidated) handlers.current.onShow?.(id, show);
        if (!revalidated) handlers.current.onRefresh?.(id);
        // Also when nothing has changed: the service has just confirmed these messages.
        if (active.current && !active.current.needsWhole) savedThreads.hold(id, { pages: active.current.pages });
        done = true;
      } catch (error) {
        if (isCurrent(version)) {
          reads.acceptShow(id, token);
          const latest = active.current;
          if (transientReadFailure(error)) {
            if (latest?.show && (replace || permission !== proven.current)) {
              const pages = ownPages(latest, false);
              if (pages !== latest.pages) setRead({ ...latest, pages, needsWhole: true, earlierRequest: undefined });
            }
            return;
          }
          handlers.current.rejectRead(id, threadReadAccessDenied(error));
          handlers.current.onReadFailure?.(id);
        }
      } finally {
        if (pageRead.current === reading) pageRead.current = null;
        if (!done && isCurrent(version)) {
          const retry = retryAt(started);
          due.newest = Math.min(due.newest, retry);
          if (whole && !replace) due.all = Math.min(due.all, retry);
        }
        arm();
      }
    };
    wake.current = arm;
    signalRead.current = kind => {
      const now = Date.now();
      if (kind === 'access') { due.check = now; arm(); return; }
      due.newest = Math.min(due.newest, kind === 'sent' || kind === 'whole' ? now : Math.max(now, free));
      if (kind === 'question') due.extras = Math.min(due.extras, due.newest);
      arm();
    };
    const appState = AppState.addEventListener('change', next => {
      if (next === 'background') {
        away = true;
        clearTimeout(timer);
        setLinkedRefresh(undefined);
      }
      else if (next === 'active' && away) {
        away = joining = false;
        due.check = due.all = due.extras = Date.now();
        arm();
      }
    });
    if (joining) {
      due.check = due.all = opened;
      run();
    }
    arm();
    return () => { stopped = true; clearTimeout(timer); appState.remove(); signalRead.current = wake.current = undefined; };
  }, [awaitingReply, current?.threadId, current?.reader, refused, reader, readLatest, setRead, acceptPages, isCurrent, isShowCurrent, refreshKey, reads, chatScope,
    openRecap, readShow]);
  // Optional navigation failures can mean either a retired source or lost
  // thread authority. Reuse the ordinary contextual read before retaining
  // the mounted surface and its send binding.
  const recheckAccess = useCallback(async (id: string): Promise<ThreadShow | null> => {
    const prior = active.current;
    const permitted = prior?.show ?? prior?.openingShow;
    if (!prior || !permitted || prior.threadId !== id || prior.reader !== reader || prior.verifiedOn !== refreshKey
      || refreshKey === null || prior.accessDenied) return null;
    const version = epoch.current;
    const token = showRequest.current = reads.beginShow();
    const ticket = threadChatCache.ticket();
    try {
      const row = await readShow(id);
      if (!isShowCurrent(version, token)) return null;
      if (row?.merged_into) {
        await checkCombined(id, row.merged_into, token, row);
        return null;
      }
      if (threadFinished(row)) { setFinished({ id }); return null; }
      const show = detail(row, id, reader);
      if (!show || show === 'pending' || show.thread_id !== id || show.canonical_thread_id !== id
        || show.merged_into !== null || show.state === 'unregistered') {
        rejectRead(id, true);
        return null;
      }
      if (detailBinding(show) !== detailBinding(permitted)) {
        rejectRead(id, false);
        return null;
      }
      reads.acceptShow(id, token, show);
      threadChatCache.keep(ticket, chatScope, id, show);
      if (JSON.stringify(proven.current) !== JSON.stringify(show)) proven.current = show;
      const latest = active.current;
      if (!latest || latest.threadId !== id) return null;
      if (latest.openingShow) {
        setRead({ ...latest, openingShow: show });
      } else if (JSON.stringify(latest.show) !== JSON.stringify(show)) {
        const replace = !show.chat && replaceWindow(latest, true);
        if (replace && !pageRead.current?.live() && !latest.earlierRequest) epoch.current += 1;
        setRead({ ...latest, show, verifiedOn: refreshKey, unavailable: false, needsWhole: replace });
        if (!show.chat) onShow?.(id, show);
        signal(replace ? 'whole' : 'changed');
      }
      return show;
    } catch (error) {
      if (isShowCurrent(version, token)) {
        reads.acceptShow(id, token);
        if (!transientReadFailure(error)) {
          rejectRead(id, threadReadAccessDenied(error));
          onReadFailure?.(id);
        }
      }
      return null;
    }
  }, [reader, refreshKey, reads, isShowCurrent, rejectRead, setRead, onShow, onReadFailure, signal, chatScope, checkCombined, readShow]);
  // A thread asked for by its ID is the open one from the first frame, while its live row is still awaited. A failed list read ends the wait, also with a saved row.
  const asked = initialThreadId && openedInitial.current !== initialThreadId && (reader.filtered || (listPending ? !listFailed : threads.some(row => row.id === initialThreadId)))
    ? { threadId: initialThreadId, reader, show: threadChatCache.peek(chatScope, initialThreadId) ?? null, pages: [], unavailable: false } : null;
  const reading: ReadState = current?.reader === reader ? current : asked;
  // An unconfirmed chat is only the kept copy: it leaves the screen when that copy is removed.
  const removed = !!reading?.show?.chat && reading.verifiedOn !== refreshKey && !threadChatCache.peek(chatScope, reading.threadId);
  const selected = reading && removed ? { ...reading, show: null } : reading;
  const candidate = selected?.show ?? selected?.openingShow;
  const permitted = selected && candidate && selected.verifiedOn === refreshKey && refreshKey !== null
    && candidate.thread_id === selected.threadId && candidate.canonical_thread_id === selected.threadId
    && candidate.merged_into === null && !selected.unavailable ? candidate : undefined;
  const status = useThreadStatus(reader.status, permitted?.thread_id, refreshKey,
    permitted && detailBinding(permitted), recheckAccess, warm);
  const authorized = permitted && selected?.show;
  // What the service has just confirmed here is what the next start may show.
  const confirmed = authorized && (selected.show?.chat || !selected.needsWhole) ? selected : undefined;
  useEffect(() => { if (confirmed) savedThreads.hold(confirmed.threadId, { chat: confirmed.show?.chat, pages: confirmed.pages }); }, [confirmed]);
  const milestones = useThreadMilestones(reader.milestones, authorized ? selected?.threadId : undefined, status.scope, milestoneRefresh, recheckAccess);
  milestonesFailed.current = !!milestones.failed;
  const context = useThreadStatusContext(reader, authorized ? selected?.show ?? null : null, status.scope, milestones.entries, milestoneRefresh, recheckAccess, rejectRead);
  const listed = overviews.some(row => row.thread_id === selected?.threadId && row.waiting === true);
  const waiting = !!authorized && listed;
  useEffect(() => { if (listed) endRecap(); }, [listed, recap.note, endRecap]);
  const managing = authorized ? selected?.show : undefined;
  const manage: ThreadManage | undefined = reader.manage && managing ? {
    canDelete: canArchiveThread(managing),
    rename: async title => {
      await reader.manage!.rename(managing.thread_id, title);
      reader.refreshOverview?.();
      if (active.current?.threadId === managing.thread_id) await recheckAccess(managing.thread_id);
    },
    archive: async () => {
      const id = managing.thread_id;
      await reader.manage!.archive(id, shownLead(managing));
      threadChatCache.drop(id);
      savedThreads.drop(id);
      onReadDenied?.(id);
      reader.refreshOverview?.();
      if (active.current?.threadId === id) (onBack ?? (() => select(null)))();
    },
  } : undefined;
  const op = managing && readReplacement(managing);
  const replace: ThreadReplaceActions | undefined = reader.manage && managing && (canReplaceAgent(managing) || (op && op.state !== 'complete')) ? {
    op: op && op.state !== 'complete' ? op : null, canStart: canReplaceAgent(managing),
    start: async (choice, requestId) => { await reader.manage!.swapAgent(managing.thread_id, shownLead(managing), choice, requestId); signal('access'); },
    retry: async () => { if (op?.choice) { await reader.manage!.swapAgent(managing.thread_id, shownLead(managing), op.choice); signal('access'); } },
    dismiss: async () => { if (op) { await reader.manage!.dismissReplace(managing.thread_id, op.id); signal('access'); } },
  } : undefined;
  // The words follow the composer that takes them: the agent's own chat, or the thread.
  // An agent that led it before counts only once its chat is closed. Until then the words are for that chat.
  const face = authorized && selected?.show && (selected.show.chat || leadsByThread(selected.show)) ? selected : undefined;
  const lead = face?.show && shownLead(face.show)?.stream_id;
  const authors = face ? threadReplyAuthors(face.pages).filter(author => author !== lead) : [];
  const former = usePentacleStreamSelectorWhen(!!authors.length, state => JSON.stringify(authors.filter(author =>
    !state.sessions.some(session => session.stream_id === author && !('status' in session && session.status === 'closed')))));
  useEffect(() => {
    if (face) onComposer?.(face.threadId, !!face.show!.chat, [...(lead ? [lead] : []), ...(authors.length ? JSON.parse(former) as string[] : [])]);
  }, [face?.threadId, face?.show?.chat?.stream_id, lead, former]);
  // A filtered-out destination exists only in the detail view. Never add it to the list or chooser.
  let visible = threads;
  const denied = selected?.unavailable && (reader.filtered || selected.accessDenied || !!selected.combinedTarget);
  const combined = selected?.unavailable && selected.combinedTitle && selected.verifiedOn === refreshKey && refreshKey !== null
    ? { title: selected.combinedTitle, open: () => {
      if (active.current !== selected || !selected.combinedTarget || currentRefreshKey.current !== refreshKey) return;
      const token = showRequest.current = reads.beginShow();
      void checkCombined(selected.threadId, selected.combinedTarget, token, null, target => select(target, true));
    } } : undefined;
  if (selected && (denied || ((reader.filtered || listPending || selected.unavailable) && !threads.some(row => row.id === selected.threadId)))) {
    const id = selected.threadId;
    visible = [{ id, title: 'Thread', lane: '', mark: threadMarks([id]).get(id)!,
      color: 'transparent', lightColor: 'transparent', activity: '', activityOrder: 0, preview: '', messages: NO_MESSAGES }];
  }
  const projected = visible.map((thread) => {
    const show = selected?.threadId === thread.id ? selected.show : null;
    // V2 deliberately omits the append target. Use the qualified lead for appearance only.
    const lead = show?.lead_qualifies ? show.lead as Partial<ThreadLead> | null : null;
    const isSelected = selected?.threadId === thread.id;
    const verified = isSelected && !!show && !denied && refreshKey !== null && selected.verifiedOn === refreshKey;
    const unconfirmed = !!show?.chat && !verified;
    const filing = verified ? reads.filing(thread.id, 'show') : undefined;
    const inventory = laneInventory ?? null;
    // Legacy filing labels remain readable even if an older server omits sequence.
    const lane = isSelected && show && !unconfirmed ? threadLaneLabel(show.filing?.sequence !== undefined ? { filing } : show, inventory, laneInventoryCurrent, !verified && !selected.unavailable) : thread.lane;
    const decoration = isSelected ? threadLaneDecoration(filing, inventory, laneInventoryCurrent, palette.muted) : undefined;
    return {
    ...thread,
    ...decoration,
    chat: show?.chat,
    promiseReceipts: show?.chat && show.promise_receipts,
    linkedHistory: verified && authorized && show?.chat ? {
      threadId: thread.id, scope: status.scope, refresh: linkedRefresh, timeline: reader.timeline,
    } : undefined,
    accentTarget: typeof lead?.stream_id === 'string' && typeof lead.generation === 'string'
      ? { stream_id: lead.stream_id, generation: lead.generation } : undefined,
    loading: selected?.threadId === thread.id && ((!selected.show && !selected.unavailable)
      || (!!show && !show.chat && !selected.unavailable && localProjectionPending)),
    lane,
    verified,
    unconfirmed,
    lifecycle: verified ? show.state : undefined,
    recap: verified && authorized && !waiting && recap.threadId === thread.id ? recap.note : undefined,
    title: selected?.threadId === thread.id && selected.show ? selected.show.title ?? thread.title : thread.title,
    unavailable: selected?.threadId === thread.id && selected.unavailable,
    hideContent: denied,
    combined: isSelected ? combined : undefined,
    messages: NO_MESSAGES,
    pages: selected?.threadId === thread.id ? selected.pages : undefined,
    coveredConfirmed: selected?.threadId === thread.id ? selected.coveredConfirmed : undefined,
  }; });
  return <ThreadBrowser listState={listFailed ? 'failed' : listPending ? 'loading' : undefined} onBack={onBack} listPosition={listPosition} status={reader.status && selected ? { ...status, messagesReadyAt: selected.messagesReadyAt } : undefined} milestones={milestones} statusContext={context} manage={manage} replace={replace}
    readSource={authorized && reader.anchor && selected ? async source => {
      const version = epoch.current;
      try {
        const row = await reader.anchor!(selected.threadId, source);
        if (row) return row;
      } catch { /* Recheck ordinary authority before retaining the conversation. */ }
      if (isCurrent(version) && active.current?.threadId === selected.threadId) await recheckAccess(selected.threadId);
      return null;
    } : undefined} waiting={waiting} newThread={newThread} threads={projected} selectedThreadId={selected?.threadId ?? null} onSelectThread={select} onLoadEarlier={refreshKey !== null && selected?.verifiedOn === refreshKey && !selected.needsWhole ? loadEarlier : undefined} loadingEarlier={!!selected?.earlierRequest} drafts={drafts} onDraftChange={onDraftChange} onSend={onSend} mediaDraft={mediaDraft} intents={intents} remote={remote} delivery={selected?.show ? delivery : undefined} sendEnabled={sendEnabled} sendPending={sendPending} />;
}
