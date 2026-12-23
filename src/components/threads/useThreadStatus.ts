import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { threadReadAccessDenied } from '../../services/threadLedger';
import type { ThreadStatusPage, StatusEvent } from '../../services/threadStatus';

export type StatusReader = (threadId: string, decisions?: boolean, before?: number) => Promise<ThreadStatusPage>;
type Feed = { events: StatusEvent[]; next: number | null; error?: boolean };
type State = {
  current?: Pick<ThreadStatusPage, 'current' | 'freshness'>;
  unavailable?: boolean;
  all?: Feed;
  decisions?: Feed;
};
const EMPTY: State = {};

export function useThreadStatus(reader: StatusReader | undefined, threadId: string | undefined, boundary: unknown, binding: string | undefined, recheckAccess?: (id: string) => Promise<unknown>) {
  // Scope identity changes synchronously for rendering, even before effect cleanup.
  const scope = useMemo(() => ({ reader, threadId, boundary, binding }), [reader, threadId, boundary, binding]);
  const active = useRef<typeof scope | null>(scope);
  active.current = scope;
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; state: State }>({ scope, state: EMPTY });
  const requests = useMemo(() => ({ all: new Map<number | undefined, Promise<void>>(), decisions: new Map<number | undefined, Promise<void>>() }), [scope]);
  const recheck = useRef(recheckAccess);
  recheck.current = recheckAccess;
  const latest = useMemo(() => ({ current: 0, all: 0, decisions: 0, filter: false }), [scope]);
  const state = snapshot.scope === scope ? snapshot.state : EMPTY;
  const read = useCallback((decisions = false, before?: number) => {
    if (!reader || !threadId || boundary === null) return Promise.resolve();
    const feed = decisions ? 'decisions' : 'all';
    if (before === undefined) latest.filter = decisions;
    const other = decisions ? 'all' : 'decisions';
    const pending = requests[feed];
    const existing = pending.get(before);
    if (existing) return existing;
    // A page belongs to the first-page cursor currently on screen.
    const refreshing = before !== undefined ? pending.get(undefined) : undefined;
    if (refreshing) return refreshing;
    const feedVersion = ++latest[feed];
    const currentVersion = before === undefined ? ++latest.current : undefined;
    const update = (fn: (old: State) => State) => {
      if (active.current !== scope) return;
      setSnapshot(old => active.current === scope ? { scope, state: fn(old.scope === scope ? old.state : EMPTY) } : old);
    };
    const promise = Promise.resolve().then(() => {
      if (active.current !== scope) throw new Error('Thread authorization changed');
      return reader(threadId, decisions, before);
    }).then(page => {
      if (active.current !== scope || feedVersion !== latest[feed]) return;
      const firstPage = currentVersion !== undefined;
      if (firstPage) {
        if (currentVersion !== latest.current) return;
        // A newer fold reestablishes visibility for this filter only.
        // Retire the alternate feed, including responses that are still pending.
        latest[other] += 1;
        requests[other].clear();
      }
      update(old => {
        if (feedVersion !== latest[feed] || (firstPage && currentVersion !== latest.current)) return old;
        const previous = old[feed];
        if (before !== undefined && previous?.next !== before) return old;
        const events = before === undefined ? page.events : [...(previous?.events ?? []), ...page.events];
        const seen = new Set<number>();
        const unique = events.filter(event => {
          if (seen.has(event.sequence)) return false;
          seen.add(event.sequence);
          return true;
        });
        return { ...old, [feed]: { events: unique, next: page.next_before },
          ...(firstPage
            ? { [other]: undefined, current: { current: page.current, freshness: page.freshness }, unavailable: false } : {}) };
      });
    }).catch(async error => {
      if (active.current !== scope) return;
      const denied = threadReadAccessDenied(error);
      if (feedVersion !== latest[feed]) {
        if (denied) await recheck.current?.(threadId);
        return;
      }
      const lostCurrent = denied || currentVersion !== undefined && currentVersion === latest.current;
      if (lostCurrent) {
        latest.all += 1;
        latest.decisions += 1;
        latest.current += 1;
        requests.all.clear();
        requests.decisions.clear();
      }
      update(old => {
        return {
          ...old, [feed]: { events: [], next: null, error: true },
          ...(lostCurrent
            ? { current: undefined, unavailable: true, all: undefined, decisions: undefined, [feed]: { events: [], next: null, error: true } } : {}),
        };
      });
      if (denied) await recheck.current?.(threadId);
    }).finally(() => {
      if (pending.get(before) === promise) pending.delete(before);
    });
    pending.set(before, promise);
    return promise;
  }, [reader, threadId, boundary, scope, requests, latest]);
  useEffect(() => {
    active.current = scope;
    void read();
    return () => { if (active.current === scope) active.current = null; };
  }, [read, scope]);
  useEffect(() => {
    if (!threadId || !reader || boundary === null) return;
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active' && previous !== 'active') void read(latest.filter);
      previous = next;
    });
    return () => subscription.remove();
  }, [threadId, reader, boundary, read, latest]);
  return { ...state, read, scope };
}

export type ThreadStatusController = ReturnType<typeof useThreadStatus>;
