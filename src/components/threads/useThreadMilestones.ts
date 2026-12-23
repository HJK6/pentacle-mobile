import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { compareTimelineKeys, timelineEntryKey, threadReadAccessDenied, type ThreadTimeline, type ThreadTimelineKey } from '../../services/threadLedger';

type Reader = (id: string, cursor?: ThreadTimelineKey) => Promise<ThreadTimeline>;
type State = { pages: ThreadTimeline[]; failed?: boolean };
const EMPTY: State = { pages: [] };

// This supplementary window never changes the ordinary conversation pages.
export function useThreadMilestones(reader: Reader | undefined, id: string | undefined, boundary: unknown, refresh: number, recheckAccess?: (id: string) => Promise<unknown>) {
  const scope = useMemo(() => ({ reader, id, boundary }), [reader, id, boundary]);
  const active = useRef<typeof scope | null>(scope);
  active.current = scope;
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; state: State }>({ scope, state: EMPTY });
  const retained = useRef(snapshot);
  retained.current = snapshot;
  const state = snapshot.scope === scope ? snapshot.state : EMPTY;
  const inflight = useMemo(() => ({ pending: false }), [scope]);
  const recheck = useRef(recheckAccess);
  recheck.current = recheckAccess;
  const read = useCallback((cursor?: ThreadTimelineKey) => {
    if (!reader || !id || inflight.pending || active.current !== scope) return;
    inflight.pending = true;
    const prior = retained.current.scope === scope ? retained.current.state.pages : [];
    const refreshCount = cursor ? 1 : Math.max(prior.length, 1);
    void (async () => {
      try {
        const pages: ThreadTimeline[] = [];
        let next = cursor;
        // Revalidate only pages already opened. More always reads one page.
        for (let index = 0; index < refreshCount; index += 1) {
          const page = await reader(id, next);
          if (active.current !== scope) return;
          if (next && page.next_key && compareTimelineKeys(next, page.next_key) >= 0) throw new Error('Invalid milestone cursor');
          pages.push(page);
          if (!page.next_key) break;
          next = page.next_key;
        }
        setSnapshot(old => {
          if (active.current !== scope) return old;
          const existing = old.scope === scope ? old.state.pages : [];
          const last = existing.at(-1)?.next_key;
          if (cursor && (!last || compareTimelineKeys(last, cursor) !== 0)) return old;
          return { scope, state: { pages: cursor ? [...existing, ...pages] : pages } };
        });
      } catch (error) {
        if (active.current === scope) {
          setSnapshot({ scope, state: { pages: [], failed: true } });
          if (threadReadAccessDenied(error)) await recheck.current?.(id);
        }
      } finally {
        inflight.pending = false;
      }
    })();
  }, [reader, id, scope, inflight]);
  useEffect(() => {
    active.current = scope;
    return () => { if (active.current === scope) active.current = null; };
  }, [scope]);
  useEffect(() => { read(); }, [read, refresh]);
  const entries = useMemo(() => {
    const seen = new Set<string>();
    return state.pages.flatMap(page => page.entries.filter(row => {
      const id = JSON.stringify(timelineEntryKey(row));
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    }));
  }, [state.pages]);
  return { entries, next: state.pages.at(-1)?.next_key, failed: state.failed, read };
}

export type ThreadMilestones = ReturnType<typeof useThreadMilestones>;
