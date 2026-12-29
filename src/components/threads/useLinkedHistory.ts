import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { compareTimelineKeys, decodeThreadTimeline, timelineEntryKey, type ThreadTimeline, type ThreadTimelineEntry, type ThreadTimelineKey } from '../../services/threadLedger';
import { ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';

export function isLinkedMessage(entry: ThreadTimelineEntry, liveStream: string) {
  const { subject_stream: stream, subject_kind: kind } = entry;
  if (!stream || entry.source_missing || !entry.full_text || entry.entry_kind !== kind) return false;
  if (stream === ASSISTANT_STREAM_ID) return kind === 'operator_message' || kind === 'publication';
  return stream !== liveStream && (kind === 'direct_message' || kind === 'direct_reply');
}

export type LinkedHistorySource = {
  threadId: string;
  // The same reader, connection, thread and lead generation as the authorized detail.
  scope: object;
  refresh?: number;
  timeline: (id: string, cursor?: unknown) => Promise<unknown>;
};

type Window = { pages: ThreadTimeline[]; next: ThreadTimelineKey | null; loading?: boolean };
const empty: Window = { pages: [], next: null };

function readPage(value: unknown, id: string, after?: ThreadTimelineKey) {
  if (value && typeof value === 'object' && 'thread_id' in value && value.thread_id !== id) return null;
  const page = decodeThreadTimeline(value);
  if (!page) return null;
  for (const entry of page.entries) {
    const key = timelineEntryKey(entry);
    if (!Number.isFinite(Date.parse(key[0])) || (after && compareTimelineKeys(after, key) >= 0)) return null;
    after = key;
  }
  return page;
}

/** Only the mounted chat keeps pages. A refresh replaces the entire range,
 * including older pages pulled into view by native history or an earlier tap. */
export function useLinkedHistory(source: LinkedHistorySource | undefined, oldestNative: number, liveStream: string) {
  const { scope, threadId, timeline, refresh } = source ?? {};
  const reader = useMemo(() => ({
    version: 0, refreshing: false, oldest: Infinity, window: empty,
    boundary: undefined as ThreadTimelineKey | undefined,
  }), [scope, threadId, timeline, liveStream]);
  const [snapshot, setSnapshot] = useState({ reader, window: empty });
  const current = snapshot.reader === reader && refresh !== undefined ? snapshot.window : empty;

  const read = useCallback(async (earlier: boolean) => {
    if (!threadId || !timeline || (earlier && (!reader.window.next || reader.window.loading))) return;
    // Let a slow recheck finish, unless the native window has grown in the meantime.
    if (reader.refreshing && (earlier || oldestNative >= reader.oldest)) return;
    const version = ++reader.version;
    const live = () => reader.version === version;
    const publish = (window: Window) => {
      reader.window = window;
      setSnapshot({ reader, window });
    };
    const prior = reader.window;
    const pages = earlier ? prior.pages.slice() : [];
    let after = earlier ? prior.next ?? undefined : undefined;
    if (earlier) publish({ ...prior, loading: true });
    else {
      reader.refreshing = true;
      reader.oldest = oldestNative;
    }
    try {
      // A native boundary covers every tie. A previously paged window ends at
      // its exact cursor. Don't expose the next, older interval until a tap.
      const covered = (key: ThreadTimelineKey) => Date.parse(key[0]) >= oldestNative
        || (reader.boundary && compareTimelineKeys(key, reader.boundary) <= 0);
      let next: ThreadTimelineKey | null = null;
      do {
        const value = await timeline(threadId, after);
        if (!live()) return;
        const page: ThreadTimeline | null = readPage(value, threadId, after);
        if (!page) throw new Error('Invalid linked history');
        if (!page.next_key) { next = null; break; }
        if (!earlier && after && !covered(page.next_key)) {
          const entries = page.entries.filter(row => covered(timelineEntryKey(row)));
          if (entries.length) {
            next = timelineEntryKey(entries[entries.length - 1]);
            pages.push({ ...page, entries, next_key: next });
          }
          // A clipped linked row is still reachable by tap. Otherwise the probe
          // supersedes the prior offer, even when none of its rows were kept.
          const hasMore = page.entries.slice(entries.length).some(row => isLinkedMessage(row, liveStream)) || page.has_more;
          pages[pages.length - 1] = { ...pages[pages.length - 1], has_more: hasMore };
          if (hasMore === false) next = null;
          break;
        }
        pages.push(page);
        if (page.has_more === false) { next = null; break; }
        next = page.next_key;
        after = next;
      } while (!earlier && (Date.parse(after[0]) >= oldestNative
        || (reader.boundary && compareTimelineKeys(after, reader.boundary) < 0)));
      const last = pages.at(-1)?.next_key;
      if (last && (!reader.boundary || compareTimelineKeys(last, reader.boundary) > 0)) reader.boundary = last;
      publish({ pages, next });
    } catch {
      if (live()) publish(empty);
    } finally {
      if (live()) reader.refreshing = false;
    }
  }, [reader, threadId, timeline, oldestNative, liveStream]);

  useLayoutEffect(() => () => {
    reader.version++;
    reader.refreshing = false;
    reader.window = empty;
  }, [reader]);
  useLayoutEffect(() => {
    if (refresh !== undefined) void read(false);
    else {
      reader.version++;
      reader.refreshing = false;
      reader.window = empty;
      setSnapshot(old => old.window === empty ? old : { reader, window: empty });
    }
  }, [reader, read, refresh]);

  return { pages: current.pages, loading: current.loading, loadEarlier: current.next ? () => void read(true) : undefined };
}
