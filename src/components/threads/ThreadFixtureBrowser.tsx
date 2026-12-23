import type { Delivery } from '../chat/Delivery';
import { subscribeChatDenial } from '../../services/pentacleStream';
import type { RecordSend, ThreadMediaDraft } from '../../services/threadSendProtocol';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { NewThreadAction } from './ThreadChat';
import { ThreadBrowser, type ThreadMessageView, type ThreadView } from './ThreadBrowser';
import { decodeThreadShow, decodeThreadTimeline, threadReadAccessDenied, compareTimelineKeys as compareKeys, timelineEntryKey as entryKey, type ThreadShow, type ThreadLead, type ThreadTimeline, type ThreadTimelineEntry, type ThreadTimelineKey, type ThreadOverview } from '../../services/threadLedger';
import { useActiveTheme } from '../../../constants/themes';
import { ThreadFilingReads, type LaneInventory } from '../../services/threadLaneColors';
import { threadLaneDecoration, threadLaneLabel, threadMarks, type ThreadListPosition } from '../../services/threadViewModels';
import { type CatalogRevision, type ReviewLink, type RetainedReview, type OpenThreadQuestion } from '../../services/threadStatusContext';
import { useThreadStatusContext } from './useThreadStatusContext';
import { useThreadMilestones } from './useThreadMilestones';
import { useThreadStatus } from './useThreadStatus';
import type { ThreadStatusPage } from '../../services/threadStatus';
import { confirmedThreadRequests, type ThreadTurn } from '../../services/threadTurnPresentation';

/** Injected fixture reads only; this component does not own a transport or credentials. */
export type FixtureThreadReader = {
  filtered?: boolean;
  launch?: { id: string; chat: ThreadLead };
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
};

type Detail = ThreadShow & { chat?: ThreadLead };
function detailBinding(show: Detail) {
  const lead = (show.chat ?? show.lead) as Partial<ThreadLead> | null;
  return JSON.stringify([show.chat ? 'chat' : 'ledger', lead?.stream_id ?? null, lead?.generation ?? null]);
}
const NO_MESSAGES: readonly ThreadMessageView[] = [];
const NO_CONFIRMED: ReadonlySet<string> = new Set();

function detail(value: unknown, id: string, { launch, filtered }: FixtureThreadReader): Detail | null | 'pending' {
  const decoded = decodeThreadShow(value, id);
  if (!decoded || (filtered && (decoded.merged_into !== null || decoded.canonical_thread_id !== id))) return null;
  const { request_id: _requestId, ...show } = decoded;
  const chat = show.chat as Partial<ThreadLead> | null;
  const lead = show.lead as Partial<ThreadLead> | null;
  if (launch?.id === id) {
    // Never substitute another ready session, or fall back to a ledger send while binding.
    if (chat?.stream_id && chat.stream_id !== launch.chat.stream_id
      || chat?.generation && chat.generation !== launch.chat.generation) return null;
    if (!chat?.stream_id || !chat.generation || !show.lead_qualifies || !lead?.stream_id || !lead.generation)
      return 'pending';
  }
  if (show.chat === undefined) return show as Detail;
  if (!show.lead_qualifies || show.merged_into || show.state !== 'open' || show.canonical_thread_id !== id
    || typeof chat?.stream_id !== 'string' || !chat.stream_id || typeof chat.generation !== 'string' || !chat.generation
    || chat.stream_id !== lead?.stream_id || chat.generation !== lead.generation) return null;
  return show as Detail;
}

function timelinePage(value: unknown, id: string) {
  // Legacy pages are correlated by request ID alone. Reject a contradictory explicit ID.
  if (value && typeof value === 'object' && 'thread_id' in value && value.thread_id !== id) return null;
  const page = decodeThreadTimeline(value);
  return page && { type: page.type, entries: page.entries, next_key: page.next_key };
}

function transientReadFailure(error: unknown) {
  return error instanceof Error && (['Pentacle command timed out', 'Pentacle stream disconnected',
    'Pentacle stream is not connected', 'Thread authorization changed'].includes(error.message)
    || ['internal_error', 'thread_ledger_unavailable'].includes((error as { code?: string }).code ?? ''));
}


/** The newest page of threads read before, shown unverified until the live read answers. */
export type SavedThreadPages = { read(threadId: string): { show: ThreadShow; page: ThreadTimeline } | null; keep(threadId: string, show: ThreadShow, page: ThreadTimeline): void };
type ReadState = { threadId: string; reader: FixtureThreadReader; show: Detail | null; pages: ThreadTimeline[]; coveredConfirmed?: ReadonlySet<string>; verifiedOn?: string | symbol; earlierRequest?: symbol; unavailable: boolean; accessDenied?: boolean } | null;

export function ThreadFixtureBrowser({ threads, onBack, newThread, reader, onReadFailure, drafts, onDraftChange, overviews, laneInventory, laneInventoryCurrent = false, onSelection, onShow, onSend, mediaDraft, localProjectionPending = false, sendEnabled, sendPending, initialThreadId, intents, remote, onRefresh, delivery, refreshKey = 'fixture', listPending = false, filingReads, listPosition, onReadDenied, savedPages }: { onBack?: () => void; savedPages?: SavedThreadPages; listPosition?: ThreadListPosition; onReadDenied?: (threadId: string) => void; filingReads?: ThreadFilingReads; refreshKey?: string | symbol | null; listPending?: boolean; localProjectionPending?: boolean; threads: readonly ThreadView[]; newThread?: NewThreadAction; reader: FixtureThreadReader; overviews: readonly ThreadOverview[]; onReadFailure?: (threadId: string) => void; drafts?: Readonly<Record<string, string>>; onDraftChange?: (threadId: string, text: string) => void; laneInventory?: LaneInventory; laneInventoryCurrent?: boolean; onSelection?: (id: string | null) => void; onShow?: (id: string, show: ThreadShow | null) => void; onSend?: (id: string, ...args: Parameters<RecordSend>) => ReturnType<RecordSend>; mediaDraft?: ThreadMediaDraft; sendEnabled?: boolean; sendPending?: boolean; initialThreadId?: string; intents?: readonly ThreadTurn[]; remote?: readonly ThreadTurn[]; onRefresh?: (id: string) => void; delivery?: Delivery }) {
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
  const [milestoneRefresh, setMilestoneRefresh] = useState(0);
  const [current, setCurrent] = useState<ReadState>(null);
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
  const rejectRead = useCallback((threadId: string, denied: boolean, retireList = denied) => {
    epoch.current += 1;
    reads.invalidateShow(threadId);
    if (retireList) onReadDenied?.(threadId);
    setRead({ threadId, reader, show: null, pages: [], unavailable: true, accessDenied: denied });
    onShow?.(threadId, null);
  }, [reader, setRead, onShow, reads, onReadDenied]);
  useEffect(() => subscribeChatDenial?.(id => {
    if (active.current?.threadId !== id) {
      // A refusal from this authorized account can arrive after Back or another selection.
      onReadDenied?.(id);
      return;
    }
    rejectRead(id, true);
    onReadFailure?.(id);
  }), [onReadFailure, onReadDenied, rejectRead]);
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
  const select = useCallback((threadId: string | null) => {
    const version = ++epoch.current;
    onSelection?.(threadId);
    if (!threadId) { setRead(null); return; }
    // Unverified until the live show answers: no authority, sending or paging comes from it.
    const kept = savedPages?.read(threadId);
    const unverified: ReadState = { threadId, reader, show: kept?.show ?? null, pages: kept ? [kept.page] : [], unavailable: false };
    if (refreshKey === null) { if (kept) setRead(unverified); return; }
    reads.invalidateShow(threadId);
    const token = showRequest.current = reads.beginShow();
    setRead(unverified);
    void (async () => {
      try {
        const show = detail(await reader.show(threadId), threadId, reader);
        if (!isShowCurrent(version, token)) return;
        if (show === 'pending') return; // Keep the initial loading view until the next refresh.
        if (!show || show.state === 'unregistered') {
          rejectRead(threadId, show?.state === 'unregistered', true);
          onReadFailure?.(threadId);
          return;
        }
        reads.acceptShow(threadId, token, show);
        if (show.chat) {
          setRead({ threadId, reader, show, pages: [], verifiedOn: refreshKey, unavailable: false });
          return;
        }
        const latest = await readLatest(threadId);
        const page = timelinePage(latest.page, threadId);
        if (!isShowCurrent(version, token)) return;
        if (!page) throw new Error('Thread unavailable');
        setRead({ threadId, reader, show, pages: [page], coveredConfirmed: latest.coveredConfirmed, verifiedOn: refreshKey, unavailable: false });
        savedPages?.keep(threadId, show, page);
        onShow?.(threadId, show);
      } catch (error) {
        if (isShowCurrent(version, token)) {
          rejectRead(threadId, threadReadAccessDenied(error));
          onReadFailure?.(threadId);
        }
      }
    })();
  }, [reader, readLatest, setRead, onReadFailure, onSelection, onShow, isShowCurrent, refreshKey, rejectRead, reads, savedPages]);
  const openedInitial = useRef<string | undefined>(undefined);
  useEffect(() => {
    // A saved list row is not a live one: a link opens once the live list has answered, as before saved lists.
    if (refreshKey === null || !initialThreadId || openedInitial.current === initialThreadId || (!reader.filtered && (listPending || !threads.some((thread) => thread.id === initialThreadId)))) return;
    openedInitial.current = initialThreadId;
    if (active.current?.threadId !== initialThreadId) select(initialThreadId);
  }, [initialThreadId, reader, threads, select, refreshKey, listPending]);
  const loadEarlier = useCallback((threadId: string, cursor: unknown) => {
    const snapshot = active.current;
    if (refreshKey === null || !snapshot || snapshot.reader !== reader || snapshot.threadId !== threadId || snapshot.earlierRequest || !snapshot.pages.length || JSON.stringify(snapshot.pages.at(-1)?.next_key) !== JSON.stringify(cursor) || cursor === null) return;
    const version = epoch.current;
    const request = Symbol();
    setRead({ ...snapshot, earlierRequest: request });
    void (async () => {
      try {
        const page = timelinePage(await reader.timeline(threadId, cursor), threadId);
        if (!page) throw new Error('Thread unavailable');
        const latest = active.current;
        if (!isCurrent(version) || latest?.earlierRequest !== request) return;
        setRead({ ...latest, earlierRequest: undefined, pages: [...latest.pages, page] });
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
  }, [reader, setRead, onReadFailure, isCurrent, refreshKey, rejectRead]);
  // Refresh only the selected thread, including the window already paged in.
  useEffect(() => {
    const reconnected = lastRefreshKey.current !== refreshKey;
    lastRefreshKey.current = refreshKey;
    if (!current?.threadId || current.reader !== reader) return;
    if (refreshKey === null) {
      if (active.current) setRead({ ...active.current, verifiedOn: undefined, earlierRequest: undefined });
      return;
    }
    const id = current.threadId;
    let inFlight = false;
    const refresh = (refreshList = true) => {
      if (inFlight || active.current?.threadId !== id || active.current.reader !== reader || active.current.accessDenied) return;
      // A fresh authorization check supersedes an unfinished initial show or first page.
      if (!active.current.show) epoch.current += 1;
      const version = epoch.current;
      if (refreshList) reader.refreshOverview?.();
      const token = showRequest.current = reads.beginShow();
      inFlight = true;
      void (async () => {
        try {
          const show = detail(await reader.show(id), id, reader);
          if (!isShowCurrent(version, token)) return;
          if (show === 'pending') {
            reads.acceptShow(id, token);
            setRead({ threadId: id, reader, show: null, pages: [], unavailable: false });
            return;
          }
          if (!show || show.state === 'unregistered') {
            rejectRead(id, show?.state === 'unregistered', true);
            return;
          }
          const prior = active.current;
          if (!prior || prior.threadId !== id) return;
          reads.acceptShow(id, token, show);
          if (refreshList) setMilestoneRefresh(value => value + 1);
          if (show.chat) {
            if (prior.verifiedOn !== refreshKey || JSON.stringify(show) !== JSON.stringify(prior.show))
              setRead({ threadId: id, reader, show, pages: [], verifiedOn: refreshKey, unavailable: false });
            return;
          }
          const pages: ThreadTimeline[] = [];
          let coveredConfirmed = prior.coveredConfirmed ?? NO_CONFIRMED;
          let window = prior.pages;
          let boundary = window.length > 1 ? window.at(-1)?.next_key : undefined;
          let cursor: ThreadTimelineKey | null = null;
          do {
            const response = cursor === null ? await readLatest(id) : { page: await reader.timeline(id, cursor) };
            const page = timelinePage(response.page, id);
            if (!isShowCurrent(version, token)) return;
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
            if (!pages.length) {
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
            const endOfWindow = boundary;
            if (endOfWindow && cursor && compareKeys(cursor, endOfWindow) > 0) {
              // The refresh can cross the old boundary when new rows shift the pages.
              // Keep the oldest row already read and leave earlier rows for the next tap.
              const entries = page.entries.filter(entry => compareKeys(entryKey(entry), endOfWindow) <= 0);
              const last = entries.at(-1);
              if (last) pages.push({ ...page, entries, next_key: entryKey(last) });
              cursor = pages.at(-1)?.next_key ?? null;
              break;
            }
            pages.push(page);
          } while (cursor !== null && (boundary === null || (boundary && compareKeys(cursor, boundary) < 0)));
          const latest = active.current;
          if (!isShowCurrent(version, token) || !latest || latest.threadId !== id || latest.pages !== window) return;
          const changed = JSON.stringify(latest.show) !== JSON.stringify(show);
          const samePages = JSON.stringify(latest.pages) === JSON.stringify(pages);
          const revalidated = latest.verifiedOn !== refreshKey;
          const previousCoverage = latest.coveredConfirmed ?? NO_CONFIRMED;
          const sameCoverage = previousCoverage.size === coveredConfirmed.size && [...coveredConfirmed].every(id => previousCoverage.has(id));
          if (changed || !samePages || !sameCoverage || latest.unavailable || revalidated) {
            // Replacing the last cursor releases its request. A late response cannot
            // append to these pages or clear a subsequent tap, even if the key returns.
            const sameCursor = JSON.stringify(latest.pages.at(-1)?.next_key) === JSON.stringify(cursor);
            setRead({ ...latest, show, verifiedOn: refreshKey, pages: samePages ? latest.pages : pages, coveredConfirmed: sameCoverage ? previousCoverage : coveredConfirmed, unavailable: false,
              earlierRequest: sameCursor ? latest.earlierRequest : undefined });
          }
          if (changed || revalidated) onShow?.(id, show);
          if (!revalidated) onRefresh?.(id);
        } catch (error) {
          if (isShowCurrent(version, token)) {
            reads.acceptShow(id, token);
            if (active.current?.show && transientReadFailure(error)) return;
            rejectRead(id, threadReadAccessDenied(error));
            onReadFailure?.(id);
          }
        } finally { inFlight = false; }
      })();
    };
    if (reconnected) refresh(false);
    const timer = setInterval(() => refresh(), 15_000);
    return () => clearInterval(timer);
  }, [current?.threadId, current?.reader, reader, readLatest, setRead, onShow, onReadFailure, onRefresh, isShowCurrent, refreshKey, rejectRead, reads]);
  // Optional navigation failures can mean either a retired source or lost
  // thread authority. Reuse the ordinary contextual read before retaining
  // the mounted surface and its send binding.
  const recheckAccess = useCallback(async (id: string): Promise<ThreadShow | null> => {
    const prior = active.current;
    if (!prior?.show || prior.threadId !== id || prior.reader !== reader || prior.verifiedOn !== refreshKey
      || refreshKey === null || prior.accessDenied) return null;
    const version = epoch.current;
    const token = showRequest.current = reads.beginShow();
    try {
      const show = detail(await reader.show(id), id, reader);
      if (!isShowCurrent(version, token)) return null;
      if (!show || show === 'pending' || show.thread_id !== id || show.canonical_thread_id !== id
        || show.merged_into !== null || show.state === 'unregistered') {
        rejectRead(id, true);
        return null;
      }
      if (detailBinding(show) !== detailBinding(prior.show)) {
        rejectRead(id, false);
        return null;
      }
      reads.acceptShow(id, token, show);
      const latest = active.current;
      if (!latest || latest.threadId !== id) return null;
      if (JSON.stringify(latest.show) !== JSON.stringify(show)) {
        setRead({ ...latest, show, verifiedOn: refreshKey, unavailable: false });
        if (!show.chat) onShow?.(id, show);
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
  }, [reader, refreshKey, reads, isShowCurrent, rejectRead, setRead, onShow, onReadFailure]);
  const selected = current?.reader === reader ? current : null;
  const authorized = selected?.show && selected.verifiedOn === refreshKey && refreshKey !== null
    && selected.show.thread_id === selected.threadId && selected.show.canonical_thread_id === selected.threadId
    && selected.show.merged_into === null && !selected.unavailable;
  const status = useThreadStatus(reader.status, authorized ? selected?.threadId : undefined, refreshKey,
    authorized && selected?.show ? detailBinding(selected.show) : undefined, recheckAccess);
  const milestones = useThreadMilestones(reader.milestones, authorized ? selected?.threadId : undefined, status.scope, milestoneRefresh, recheckAccess);
  const context = useThreadStatusContext(reader, authorized ? selected?.show ?? null : null, status.scope, milestones.entries, milestoneRefresh, recheckAccess, rejectRead);
  // A filtered-out destination exists only in the detail view. Never add it to the list or chooser.
  let visible = threads;
  const denied = selected?.unavailable && (reader.filtered || selected.accessDenied);
  if (selected && (denied || ((reader.filtered || listPending || selected.unavailable) && !threads.some(row => row.id === selected.threadId)))) {
    const id = selected.threadId;
    visible = [{ id, title: 'Thread', lane: null, mark: threadMarks([id]).get(id)!,
      color: 'transparent', lightColor: 'transparent', activity: '', activityOrder: 0, preview: '', messages: NO_MESSAGES }];
  }
  const projected = visible.map((thread) => {
    const show = selected?.threadId === thread.id ? selected.show : null;
    // V2 deliberately omits the append target. Use the qualified lead for appearance only.
    const lead = show?.lead_qualifies ? show.lead as Partial<ThreadLead> | null : null;
    const isSelected = selected?.threadId === thread.id;
    const verified = isSelected && !!show && !denied && refreshKey !== null && selected.verifiedOn === refreshKey;
    const filing = verified ? reads.filing(thread.id, 'show') : undefined;
    const inventory = laneInventory ?? null;
    // Legacy filing labels remain readable even if an older server omits sequence.
    const lane = isSelected && show ? threadLaneLabel(show.filing?.sequence !== undefined ? { filing } : show, inventory, laneInventoryCurrent) : thread.lane;
    const decoration = isSelected ? threadLaneDecoration(filing, inventory, laneInventoryCurrent, palette.muted) : undefined;
    return {
    ...thread,
    ...decoration,
    chat: show?.chat,
    accentTarget: typeof lead?.stream_id === 'string' && typeof lead.generation === 'string'
      ? { stream_id: lead.stream_id, generation: lead.generation } : undefined,
    loading: selected?.threadId === thread.id && ((!selected.show && !selected.unavailable) || (!!show?.chat && selected.verifiedOn !== refreshKey)
      || (!!show && !show.chat && !selected.unavailable && localProjectionPending)),
    lane,
    lifecycle: verified ? show.state : undefined,
    title: selected?.threadId === thread.id && selected.show ? selected.show.title ?? thread.title : thread.title,
    unavailable: selected?.threadId === thread.id && selected.unavailable,
    hideContent: denied,
    messages: NO_MESSAGES,
    pages: selected?.threadId === thread.id ? selected.pages : undefined,
    coveredConfirmed: selected?.threadId === thread.id ? selected.coveredConfirmed : undefined,
  }; });
  return <ThreadBrowser onBack={onBack} listPosition={listPosition} status={reader.status && selected ? status : undefined} milestones={milestones} statusContext={context}
    readSource={authorized && reader.anchor && selected ? async source => {
      const version = epoch.current;
      try {
        const row = await reader.anchor!(selected.threadId, source);
        if (row) return row;
      } catch { /* Recheck ordinary authority before retaining the conversation. */ }
      if (isCurrent(version) && active.current?.threadId === selected.threadId) await recheckAccess(selected.threadId);
      return null;
    } : undefined} waiting={!!authorized && overviews.some(row => row.thread_id === selected?.threadId && row.waiting === true)} newThread={newThread} threads={projected} selectedThreadId={selected?.threadId ?? null} onSelectThread={select} onLoadEarlier={refreshKey !== null && selected?.verifiedOn === refreshKey ? loadEarlier : undefined} loadingEarlier={!!selected?.earlierRequest} drafts={drafts} onDraftChange={onDraftChange} onSend={onSend} mediaDraft={mediaDraft} intents={intents} remote={remote} delivery={selected?.show ? delivery : undefined} sendEnabled={sendEnabled} sendPending={sendPending} />;
}
