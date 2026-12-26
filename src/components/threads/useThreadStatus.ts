import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { traceThreadStatus } from './threadStatusTrace';
import { AppState } from 'react-native';
import { threadReadAccessDenied } from '../../services/threadLedger';
import type { ThreadStatusPage, StatusEvent } from '../../services/threadStatus';

export type StatusReader = (threadId: string, decisions?: boolean, before?: number) => Promise<ThreadStatusPage>;
type Feed = { events: StatusEvent[]; next: number | null; error?: boolean };
type PendingRead = { before?: number; promise: Promise<void> };
type State = {
  current?: Pick<ThreadStatusPage, 'current' | 'freshness' | 'filings'>;
  unavailable?: boolean;
  /** The service refused the read; nothing of an earlier one may stay on screen. */
  refused?: boolean;
  all?: Feed;
  decisions?: Feed;
};
const EMPTY: State = {};
// One conversation, owned by its browser and discarded with its read boundary.
export type WarmStatus = { last?: { threadId: string; binding?: string; state: State } };

export function useThreadStatus(reader: StatusReader | undefined, threadId: string | undefined, boundary: unknown, binding: string | undefined, recheckAccess?: (id: string) => Promise<unknown>, warm?: WarmStatus) {
  // Scope identity changes synchronously for rendering, even before effect cleanup.
  const scope = useMemo(() => ({ reader, threadId, boundary, binding }), [reader, threadId, boundary, binding, warm]);
  const active = useRef<typeof scope | null>(scope);
  active.current = scope;
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; state: State }>({ scope, state: EMPTY });
  const requests = useMemo<{ all?: PendingRead; decisions?: PendingRead }>(() => ({}), [scope]);
  const recheck = useRef(recheckAccess);
  recheck.current = recheckAccess;
  const latest = useMemo(() => ({ current: 0, all: 0, decisions: 0, filter: false }), [scope]);
  const initial = useMemo(() => {
    const held = warm?.last;
    return held && held.threadId === scope.threadId && held.binding === scope.binding ? held.state : EMPTY;
  }, [scope, warm]);
  const state = snapshot.scope === scope ? snapshot.state : initial;
  useLayoutEffect(() => {
    if (!warm || !threadId) return;
    warm.last = state.current && !state.unavailable ? { threadId, binding, state } : undefined;
  }, [warm, threadId, binding, state]);
  const read = useCallback((decisions = false, before?: number) => {
    if (!reader || !threadId || boundary === null) return Promise.resolve();
    if (before !== undefined && decisions !== latest.filter) return Promise.resolve();
    const feed = decisions ? 'decisions' : 'all';
    const other = decisions ? 'all' : 'decisions';
    if (before === undefined && latest.filter !== decisions) {
      // Leaving a filter retires its outstanding read immediately. Returning
      // cannot coalesce a first page whose visibility version was superseded.
      latest.filter = decisions;
      latest[other] += 1;
      requests[other] = undefined;
    }
    const existing = requests[feed];
    if (existing && (existing.before === before || before !== undefined)) return existing.promise;
    // A new first page supersedes an earlier-cursor read, even if the new
    // response contains that same cursor. The next More owns a fresh request.
    const feedVersion = ++latest[feed];
    const currentVersion = before === undefined ? ++latest.current : undefined;
    const update = (fn: (old: State) => State) => {
      if (active.current !== scope) return;
      setSnapshot(old => active.current === scope ? { scope, state: fn(old.scope === scope ? old.state : initial) } : old);
    };
    const promise = Promise.resolve().then(() => {
      if (active.current !== scope) throw new Error('Thread authorization changed');
      if (currentVersion !== 1) return reader(threadId, decisions, before);
      const started = Date.now();
      return reader(threadId, decisions, before).finally(() => {
        traceThreadStatus('thread_status_first_read', { duration_ms: Date.now() - started });
      });
    }).then(page => {
      if (active.current !== scope || feedVersion !== latest[feed]) return;
      const firstPage = currentVersion !== undefined;
      if (firstPage) {
        if (currentVersion !== latest.current) return;
        // A newer fold reestablishes visibility for this filter only.
        // Retire the alternate feed, including responses that are still pending.
        latest[other] += 1;
        requests[other] = undefined;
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
            ? { [other]: undefined, current: { current: page.current, freshness: page.freshness, filings: page.filings }, unavailable: false, refused: undefined } : {}) };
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
        requests.all = undefined;
        requests.decisions = undefined;
      }
      update(old => {
        const empty = { events: [], next: null, error: true };
        if (denied) return { ...old, current: undefined, unavailable: true, refused: true, all: undefined, decisions: undefined, [feed]: empty };
        // A first page that merely failed keeps what is held, marked unavailable so nothing reads it as current.
        return lostCurrent
          ? { ...old, unavailable: true, refused: undefined, [feed]: { ...empty, events: old[feed]?.events ?? [] } }
          : { ...old, [feed]: empty };
      });
      if (denied) await recheck.current?.(threadId);
    }).finally(() => {
      if (requests[feed]?.promise === promise) requests[feed] = undefined;
    });
    requests[feed] = { before, promise };
    return promise;
  }, [reader, threadId, boundary, scope, requests, latest, initial]);
  useEffect(() => {
    active.current = scope;
    // An open panel has asked already, for the filter it shows.
    if (!requests.all && !requests.decisions) void read();
    return () => { if (active.current === scope) active.current = null; };
  }, [read, scope, requests]);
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

export type ThreadStatusController = ReturnType<typeof useThreadStatus> & { messagesReadyAt?: number };
