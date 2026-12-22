import type { ThreadMedia } from 'pentacle-chat-core';
import type { ThreadMediaDraft } from '../../services/threadSendProtocol';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { NewThreadAction } from './ThreadChat';
import { ThreadBrowser, type ThreadView } from './ThreadBrowser';
import { decodeThreadShow, decodeThreadTimeline, type ThreadShow, type ThreadLead, type ThreadTimeline, type ThreadOverview } from '../../services/threadLedger';
import { threadLaneLabel, threadMarks } from '../../services/threadViewModels';
import type { ThreadTurn } from '../../services/threadTurnPresentation';

/** Injected fixture reads only; this component does not own a transport or credentials. */
export type FixtureThreadReader = {
  filtered?: boolean;
  launch?: { id: string; chat: ThreadLead };
  show: (threadId: string) => Promise<unknown>;
  timeline: (threadId: string, cursor?: unknown) => Promise<unknown>;
};

type Detail = ThreadShow & { chat?: ThreadLead };

function detail(value: unknown, id: string, { launch, filtered }: FixtureThreadReader): Detail | null | 'pending' {
  const show = decodeThreadShow(value, id);
  if (!show || (filtered && (show.merged_into !== null || show.canonical_thread_id !== id))) return null;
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
  return decodeThreadTimeline(value);
}

type ReadState = { threadId: string; reader: FixtureThreadReader; show: Detail | null; pages: ThreadTimeline[]; earlierRequest?: symbol; unavailable: boolean } | null;

export function ThreadFixtureBrowser({ threads, newThread, reader, onReadFailure, drafts, onDraftChange, overviews, laneInventory, laneInventoryCurrent = false, onSelection, onShow, onSend, mediaDraft, sendEnabled, sendPending, initialThreadId, intents, onRefresh, recovery, renderLinks }: { threads: readonly ThreadView[]; newThread?: NewThreadAction; reader: FixtureThreadReader; overviews: readonly ThreadOverview[]; onReadFailure?: (threadId: string) => void; drafts?: Readonly<Record<string, string>>; onDraftChange?: (threadId: string, text: string) => void; laneInventory?: { lanes: readonly { lane_id: string; title: string }[] } | null; laneInventoryCurrent?: boolean; onSelection?: (id: string | null) => void; onShow?: (id: string, show: ThreadShow | null) => void; onSend?: (id: string, text: string, onConsumed?: () => void, media?: ThreadMedia) => void; mediaDraft?: ThreadMediaDraft; sendEnabled?: boolean; sendPending?: boolean; initialThreadId?: string; intents?: readonly ThreadTurn[]; onRefresh?: (id: string) => void; recovery?: React.ReactNode; renderLinks?: (select: (id: string | null) => void) => React.ReactNode }) {
  const [current, setCurrent] = useState<ReadState>(null);
  const epoch = useRef(0);
  const active = useRef<ReadState>(null);
  const currentReader = useRef(reader);
  currentReader.current = reader;
  const setRead = useCallback((next: ReadState) => { active.current = next; setCurrent(next); }, []);
  useEffect(() => () => { epoch.current += 1; active.current = null; }, []);
  useEffect(() => {
    if (active.current && active.current.reader !== reader) {
      epoch.current += 1;
      setRead(null);
    }
  }, [reader, setRead]);
  useEffect(() => {
    if (!reader.filtered && active.current && !threads.some((thread) => thread.id === active.current?.threadId)) {
      epoch.current += 1;
      setRead(null);
    }
  }, [reader, threads, setRead]);
  const select = useCallback((threadId: string | null) => {
    const version = ++epoch.current;
    onSelection?.(threadId);
    if (!threadId) { setRead(null); return; }
    setRead({ threadId, reader, show: null, pages: [], unavailable: false });
    void (async () => {
      try {
        const show = detail(await reader.show(threadId), threadId, reader);
        if (version !== epoch.current || currentReader.current !== reader) return;
        if (show === 'pending') return; // Keep the initial loading view until the next refresh.
        if (!show || show.state === 'unregistered') throw new Error('Thread unavailable');
        if (show.chat) {
          setRead({ threadId, reader, show, pages: [], unavailable: false });
          return;
        }
        const page = timelinePage(await reader.timeline(threadId), threadId);
        if (version !== epoch.current || currentReader.current !== reader) return;
        if (!page) throw new Error('Thread unavailable');
        setRead({ threadId, reader, show, pages: [page], unavailable: false });
        onShow?.(threadId, show);
      } catch {
        if (version === epoch.current && currentReader.current === reader) { setRead({ threadId, reader, show: null, pages: [], unavailable: true }); onShow?.(threadId, null); onReadFailure?.(threadId); }
      }
    })();
  }, [reader, setRead, onReadFailure, onSelection, onShow]);
  const openedInitial = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!initialThreadId || openedInitial.current === initialThreadId || (!reader.filtered && !threads.some((thread) => thread.id === initialThreadId))) return;
    openedInitial.current = initialThreadId;
    if (active.current?.threadId !== initialThreadId) select(initialThreadId);
  }, [initialThreadId, reader, threads, select]);
  const loadEarlier = useCallback((threadId: string, cursor: unknown) => {
    const snapshot = active.current;
    if (!snapshot || snapshot.reader !== reader || snapshot.threadId !== threadId || snapshot.earlierRequest || !snapshot.pages.length || JSON.stringify(snapshot.pages.at(-1)?.next_key) !== JSON.stringify(cursor) || cursor === null) return;
    const version = epoch.current;
    const request = Symbol();
    setRead({ ...snapshot, earlierRequest: request });
    void (async () => {
      try {
        const page = timelinePage(await reader.timeline(threadId, cursor), threadId);
        if (!page) throw new Error('Thread unavailable');
        const latest = active.current;
        if (version !== epoch.current || currentReader.current !== reader || latest?.earlierRequest !== request) return;
        setRead({ ...latest, earlierRequest: undefined, pages: [...latest.pages, page] });
      } catch (error) {
        const latest = active.current;
        if (version !== epoch.current || currentReader.current !== reader || latest?.earlierRequest !== request) return;
        // A local paging timeout says nothing about the current authorized window.
        const timedOut = error instanceof Error && error.message === 'Pentacle command timed out';
        if (reader.filtered && !timedOut) {
          epoch.current += 1;
          setRead({ threadId, reader, show: null, pages: [], unavailable: true });
          onShow?.(threadId, null);
        } else setRead({ ...latest, earlierRequest: undefined });
        onReadFailure?.(threadId);
      }
    })();
  }, [reader, setRead, onReadFailure, onShow]);
  // Refresh the selected history only; retain older pages and their last source cursor.
  useEffect(() => {
    if (!current?.threadId || current.reader !== reader) return;
    const id = current.threadId;
    let inFlight = false;
    const timer = setInterval(() => {
      if (inFlight || active.current?.threadId !== id || active.current.reader !== reader) return;
      // A fresh authorization check supersedes an unfinished initial show or first page.
      if (!active.current.show) epoch.current += 1;
      const version = epoch.current;
      inFlight = true;
      void (async () => {
        try {
          const show = detail(await reader.show(id), id, reader);
          if (version !== epoch.current || currentReader.current !== reader) return;
          if (show === 'pending') {
            setRead({ threadId: id, reader, show: null, pages: [], unavailable: false });
            return;
          }
          if (!show || show.state === 'unregistered') {
            setRead({ threadId: id, reader, show: null, pages: [], unavailable: true });
            onShow?.(id, null);
            return;
          }
          const prior = active.current;
          if (!prior || prior.threadId !== id) return;
          if (show.chat) {
            if (JSON.stringify(show) !== JSON.stringify(prior.show))
              setRead({ threadId: id, reader, show, pages: [], unavailable: false });
            return;
          }
          const pages: ThreadTimeline[] = [];
          let cursor: unknown = undefined;
          do {
            const page = timelinePage(await reader.timeline(id, cursor), id);
            if (version !== epoch.current || currentReader.current !== reader) return;
            if (!page) throw new Error('Thread unavailable');
            pages.push(page);
            cursor = page.next_key;
          } while (cursor !== null && pages.length < Math.max(1, prior.pages.length));
          const latest = active.current;
          if (version !== epoch.current || currentReader.current !== reader || !latest || latest.threadId !== id || latest.pages !== prior.pages) return;
          const changed = JSON.stringify(latest.show) !== JSON.stringify(show);
          const samePages = JSON.stringify(latest.pages) === JSON.stringify(pages);
          if (changed || !samePages || latest.unavailable) {
            // Replacing the last cursor releases its request. A late response cannot
            // append to these pages or clear a subsequent tap, even if the key returns.
            const sameCursor = JSON.stringify(latest.pages.at(-1)?.next_key) === JSON.stringify(cursor);
            setRead({ ...latest, show, pages: samePages ? latest.pages : pages, unavailable: false,
              earlierRequest: sameCursor ? latest.earlierRequest : undefined });
          }
          if (changed) onShow?.(id, show);
          onRefresh?.(id);
        } catch {
          if (version === epoch.current && currentReader.current === reader) {
            setRead({ threadId: id, reader, show: null, pages: [], unavailable: true });
            onShow?.(id, null);
            onReadFailure?.(id);
          }
        } finally { inFlight = false; }
      })();
    }, 15_000);
    return () => clearInterval(timer);
  }, [current?.threadId, current?.reader, reader, setRead, onShow, onReadFailure, onRefresh]);
  const selected = current?.reader === reader ? current : null;
  // A filtered-out destination exists only in the detail view. Never add it to the list or chooser.
  let visible = threads;
  const denied = reader.filtered && selected?.unavailable;
  if (reader.filtered && selected && (denied || !threads.some(row => row.id === selected.threadId))) {
    const id = selected.threadId;
    visible = [{ id, title: 'Thread', lane: null, mark: threadMarks([id]).get(id)!,
      color: 'transparent', lightColor: 'transparent', activity: '', activityOrder: 0, preview: '', messages: [] }];
  }
  const projected = visible.map((thread) => {
    const show = selected?.threadId === thread.id ? selected.show : null;
    // V2 deliberately omits the append target. Use the qualified lead for appearance only.
    const lead = show?.lead_qualifies ? show.lead as Partial<ThreadLead> | null : null;
    const overview = denied ? undefined : overviews.find((item) => item.thread_id === thread.id);
    const lane = threadLaneLabel(show ?? overview ?? {}, laneInventory ?? null, laneInventoryCurrent);
    return {
    ...thread,
    chat: show?.chat,
    accentTarget: typeof lead?.stream_id === 'string' && typeof lead.generation === 'string'
      ? { stream_id: lead.stream_id, generation: lead.generation } : undefined,
    loading: selected?.threadId === thread.id && !selected.show && !selected.unavailable,
    lane,
    title: selected?.threadId === thread.id && selected.show ? selected.show.title ?? thread.title : thread.title,
    unavailable: selected?.threadId === thread.id && selected.unavailable,
    hideContent: denied,
    messages: [],
    pages: selected?.threadId === thread.id ? selected.pages : undefined,
  }; });
  return <ThreadBrowser newThread={newThread} threads={projected} selectedThreadId={selected?.threadId ?? null} onSelectThread={select} onLoadEarlier={loadEarlier} loadingEarlier={!!selected?.earlierRequest} drafts={drafts} onDraftChange={onDraftChange} onSend={onSend} mediaDraft={mediaDraft} intents={intents} recovery={renderLinks && selected?.show ? <>{renderLinks(select)}{recovery}</> : recovery} sendEnabled={sendEnabled} sendPending={sendPending} />;
}
