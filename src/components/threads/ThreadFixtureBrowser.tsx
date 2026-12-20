import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ThreadBrowser, type ThreadView } from './ThreadBrowser';
import { decodeThreadShow, decodeThreadTimeline, type ThreadShow, type ThreadTimeline } from '../../services/threadLedger';

/** Injected fixture reads only; this component does not own a transport or credentials. */
export type FixtureThreadReader = {
  show: (threadId: string) => Promise<unknown>;
  timeline: (threadId: string, cursor?: unknown) => Promise<unknown>;
};

type ReadState = { threadId: string; reader: FixtureThreadReader; show: ThreadShow | null; pages: ThreadTimeline[] } | null;

export function ThreadFixtureBrowser({ threads, reader, onReadFailure }: { threads: readonly ThreadView[]; reader: FixtureThreadReader; onReadFailure?: (threadId: string) => void }) {
  const [current, setCurrent] = useState<ReadState>(null);
  const epoch = useRef(0);
  const active = useRef<ReadState>(null);
  const currentReader = useRef(reader);
  currentReader.current = reader;
  const loading = useRef(false);
  const setRead = useCallback((next: ReadState) => { active.current = next; setCurrent(next); }, []);
  useEffect(() => () => { epoch.current += 1; active.current = null; }, []);
  useEffect(() => {
    if (active.current && active.current.reader !== reader) {
      epoch.current += 1;
      loading.current = false;
      setRead(null);
    }
  }, [reader, setRead]);
  useEffect(() => {
    if (active.current && !threads.some((thread) => thread.id === active.current?.threadId)) {
      epoch.current += 1;
      loading.current = false;
      setRead(null);
    }
  }, [threads, setRead]);
  const select = useCallback((threadId: string | null) => {
    const version = ++epoch.current;
    loading.current = false;
    if (!threadId) { setRead(null); return; }
    setRead({ threadId, reader, show: null, pages: [] });
    void (async () => {
      try {
        const show = decodeThreadShow(await reader.show(threadId), threadId);
        if (version !== epoch.current || currentReader.current !== reader) return;
        const page = decodeThreadTimeline(await reader.timeline(threadId));
        if (version !== epoch.current || currentReader.current !== reader) return;
        setRead({ threadId, reader, show, pages: [page] });
      } catch {
        if (version === epoch.current && currentReader.current === reader) { setRead({ threadId, reader, show: null, pages: [] }); onReadFailure?.(threadId); }
      }
    })();
  }, [reader, setRead, onReadFailure]);
  const loadEarlier = useCallback((threadId: string, cursor: unknown) => {
    const snapshot = active.current;
    if (!snapshot || snapshot.reader !== reader || snapshot.threadId !== threadId || loading.current || !snapshot.pages.length || JSON.stringify(snapshot.pages.at(-1)?.nextKey) !== JSON.stringify(cursor) || cursor === null) return;
    const version = epoch.current;
    loading.current = true;
    void (async () => {
      try {
        const page = decodeThreadTimeline(await reader.timeline(threadId, cursor));
        const latest = active.current;
        if (version !== epoch.current || currentReader.current !== reader || !latest || latest.threadId !== threadId || JSON.stringify(latest.pages.at(-1)?.nextKey) !== JSON.stringify(cursor)) return;
        setRead({ ...latest, pages: [...latest.pages, page] });
      } catch {
        if (version === epoch.current && currentReader.current === reader) onReadFailure?.(threadId);
      } finally {
        if (version === epoch.current) loading.current = false;
      }
    })();
  }, [reader, setRead, onReadFailure]);
  const selected = current?.reader === reader ? current : null;
  const projected = threads.map((thread) => ({
    ...thread,
    lane: selected?.threadId === thread.id && selected.show ? selected.show.lane : thread.lane,
    title: selected?.threadId === thread.id && selected.show ? selected.show.title ?? thread.title : thread.title,
    messages: [],
    pages: selected?.threadId === thread.id ? selected.pages : undefined,
  }));
  return <ThreadBrowser threads={projected} onSelectThread={select} onLoadEarlier={loadEarlier} />;
}
