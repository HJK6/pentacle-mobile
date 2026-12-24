import type { ThreadOverview } from './threadLedger';
import { subscribeVoiceTransport, voiceTransportSnapshot } from './pentacleStream';

// The last confirmed Threads list, in memory for as long as the app runs, so a visit to the tab or a
// reconnect paints it at once while the live list refreshes behind it. It never stands in for live
// state: attention, unread marks and anything that lets the user send come only from a live answer.
// One account on one server, under the protection mode it was confirmed in. Nothing is written to disk.

// What a list row may keep. `waiting` (Needs you) and any field this version does not know are dropped.
const LIST_FIELDS = ['thread_id', 'title', 'state', 'canonical_thread_id', 'merged_into', 'stream_id', 'lane', 'filing', 'last_visible_at', 'status_preview'] as const;

export type SavedThreads = { readonly scope: string; readonly rows: readonly ThreadOverview[]; readonly protectedHome: boolean };

function savedRow(row: ThreadOverview): ThreadOverview {
  const kept: Record<string, unknown> = {};
  for (const field of LIST_FIELDS) if (row[field] !== undefined) kept[field] = row[field];
  return kept as ThreadOverview;
}

export function createThreadListCache(transport = { subscribe: subscribeVoiceTransport, snapshot: voiceTransportSnapshot }) {
  let saved: SavedThreads | null = null;
  // Moves with every ask, every clearing and every new list. An answer asked for before the last
  // clearing, or before the answer already kept, is not kept.
  let counter = 0, cleared = 0, keptAt = 0;
  const listeners = new Set<() => void>();
  const account = () => { const now = transport.snapshot(); return `${now.serverIdentity}|${now.credentialId}|${now.scopeGeneration}${now.hold === 'refused' ? '|refused' : ''}`; };
  let seen: string | undefined;
  // A sign-out, an account change or refused access clears the list in the step that makes it, before anything is awaited.
  // The end of a refusal clears nothing more.
  const watch = () => {
    if (seen !== undefined) return;
    seen = account();
    transport.subscribe(() => { const next = account(); if (next !== seen) { const ended = seen === `${next}|refused`; seen = next; if (!ended) clear(); } });
  };
  const publish = () => listeners.forEach(listener => listener());
  function clear() { cleared = counter += 1; saved = null; publish(); }
  return {
    subscribe(listener: () => void) { watch(); listeners.add(listener); return () => { listeners.delete(listener); }; },
    peek: (scope: string | undefined) => (scope && saved?.scope === scope ? saved : null),
    /** Taken when the list is asked for; every ask gets its own. */
    ticket: () => { watch(); return counter += 1; },
    /** A confirmed list replaces the kept one, unless it was asked for before a clearing or before the kept one. */
    keep(ticket: number, scope: string, rows: readonly ThreadOverview[], protectedHome: boolean) {
      if (ticket < cleared || ticket < keptAt) return;
      keptAt = ticket;
      counter += 1;
      saved = { scope, rows: rows.map(savedRow), protectedHome };
      publish();
    },
    /** A thread that is no longer allowed leaves the kept list at once. */
    drop(threadId: string) {
      cleared = counter += 1;
      if (saved) saved = { ...saved, rows: saved.rows.filter(row => row.thread_id !== threadId) };
      publish();
    },
    /** A refused list, a sign-out or an account change. */
    clear,
  };
}

export const threadListCache = createThreadListCache();
