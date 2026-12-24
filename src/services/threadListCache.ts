import type { ThreadOverview } from './threadLedger';
import { sameFiling } from './threadLaneColors';
import { subscribeChatDenial, subscribeVoiceTransport, voiceTransportSnapshot } from './pentacleStream';

// The last confirmed Threads list, in memory for as long as the app runs, so a visit to the tab or a
// reconnect paints it at once while the live list refreshes behind it. It never stands in for live
// state: unread marks and anything that opens a link, sends or asks come only from a live answer.
// Two facts are kept for display alone, until the live answer replaces both. `waiting` (Needs you) is
// retired a minute after it was first shown without a live answer. A lane colour is kept as its palette
// key, only while the live list shows it verified for the row's own filing.
// One account on one server, under the protection mode it was confirmed in. Nothing is written to disk.

// What a list row may keep. Any field this version does not know is dropped.
const LIST_FIELDS = ['thread_id', 'title', 'state', 'canonical_thread_id', 'merged_into', 'stream_id', 'lane', 'filing', 'last_visible_at', 'status_preview', 'waiting'] as const;
export const SAVED_ATTENTION_LIMIT = 60_000;

export type SavedThreads = { readonly scope: string; readonly rows: readonly ThreadOverview[]; readonly protectedHome: boolean;
  /** Palette keys by thread ID. A row without one is neutral. */
  readonly swatches: ReadonlyMap<string, string> };

function savedRow(row: ThreadOverview): ThreadOverview {
  const kept: Record<string, unknown> = {};
  for (const field of LIST_FIELDS) if (row[field] !== undefined) kept[field] = row[field];
  return kept as ThreadOverview;
}

type Transport = { subscribe: typeof subscribeVoiceTransport; snapshot: typeof voiceTransportSnapshot; denials?: typeof subscribeChatDenial };

export function createThreadListCache(transport: Transport = { subscribe: subscribeVoiceTransport, snapshot: voiceTransportSnapshot, denials: subscribeChatDenial }) {
  let saved: SavedThreads | null = null;
  // Moves with every ask, every clearing and every new list. An answer asked for before the last
  // clearing, or before the answer already kept, is not kept.
  let counter = 0, cleared = 0, keptAt = 0;
  // When each refused thread was dropped. Only an answer asked for later can bring it back.
  const dropped = new Map<string, number>();
  // Runs once from the first showing, through leaving, returning and reconnecting, until a live answer or a clearing.
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const dropListeners = new Set<(threadId: string) => void>();
  const account = () => { const now = transport.snapshot(); return `${now.serverIdentity}|${now.credentialId}|${now.scopeGeneration}`; };
  let seen: string | undefined;
  // A sign-out or an account change clears the list in the step that makes it, before anything is awaited.
  const watch = () => {
    if (seen !== undefined) return;
    seen = account();
    transport.subscribe(() => { const next = account(); if (next !== seen) { seen = next; clear(); } });
    // A refusal counts for every surface, whichever of them is mounted.
    transport.denials?.(drop);
  };
  const publish = () => listeners.forEach(listener => listener());
  const stopDeadline = () => { clearTimeout(deadline); deadline = undefined; };
  function clear() { cleared = counter += 1; saved = null; stopDeadline(); publish(); }
  /** A thread that is no longer allowed leaves the kept list and every live one at once. */
  function drop(threadId: string) {
    dropped.set(threadId, counter += 1);
    dropListeners.forEach(listener => listener(threadId));
    if (!saved?.rows.some(row => row.thread_id === threadId)) return;
    saved = { ...saved, rows: saved.rows.filter(row => row.thread_id !== threadId) };
    publish();
  }
  function retireAttention() {
    stopDeadline();
    if (!saved?.rows.some(row => row.waiting !== undefined)) return;
    saved = { ...saved, rows: saved.rows.map(({ waiting: _waiting, ...row }) => row) };
    publish();
  }
  return {
    subscribe(listener: () => void) { watch(); listeners.add(listener); return () => { listeners.delete(listener); }; },
    peek: (scope: string | undefined) => (scope && saved?.scope === scope ? saved : null),
    /** Taken when the list is asked for; every ask gets its own. */
    ticket: () => { watch(); return counter += 1; },
    /**
     * A confirmed list replaces the kept one. Returns the rows the reader may show, without the threads refused since
     * it asked, or null when it asked before a clearing or before the kept list. Without a scope nothing is kept.
     */
    keep(ticket: number, scope: string | undefined, answered: readonly ThreadOverview[], protectedHome: boolean): readonly ThreadOverview[] | null {
      if (ticket < cleared || ticket < keptAt) return null;
      const rows = answered.filter(row => (dropped.get(row.thread_id) ?? 0) < ticket);
      for (const [id, at] of dropped) if (at < ticket) dropped.delete(id);
      keptAt = ticket;
      counter += 1;
      if (!scope) return rows;
      stopDeadline();
      // A colour stays with the filing it was verified for, so a lane inventory that answers after the list changes no row.
      const before = saved?.scope === scope && saved.protectedHome === protectedHome ? saved : null;
      const filings = new Map(before?.rows.map(row => [row.thread_id, row.filing]));
      const swatches = new Map(rows.flatMap(({ thread_id, filing }) => {
        const swatch = before?.swatches.get(thread_id);
        return swatch !== undefined && sameFiling(filing, filings.get(thread_id)) ? [[thread_id, swatch] as const] : [];
      }));
      saved = { scope, rows: rows.map(savedRow), protectedHome, swatches };
      publish();
      return rows;
    },
    drop,
    onDrop(listener: (threadId: string) => void) { dropListeners.add(listener); return () => { dropListeners.delete(listener); }; },
    /** Called while a surface shows kept attention without a live answer. Only the first call starts the minute. */
    showAttention() {
      if (deadline === undefined && saved?.rows.some(row => row.waiting === true)) deadline = setTimeout(retireAttention, SAVED_ATTENTION_LIMIT);
    },
    retireAttention,
    /** Each row's colour as the caller can vouch for it now; `kept` is the one it had. */
    paint(scope: string, swatch: (row: ThreadOverview, kept: string | undefined) => string | undefined) {
      if (saved?.scope !== scope) return;
      const previous = saved.swatches;
      const next = new Map<string, string>();
      for (const row of saved.rows) {
        const key = swatch(row, previous.get(row.thread_id));
        if (key !== undefined) next.set(row.thread_id, key);
      }
      if (next.size === previous.size && [...next].every(([id, key]) => previous.get(id) === key)) return;
      saved = { ...saved, swatches: next };
      publish();
    },
    /** A refused list, a sign-out or an account change. */
    clear,
  };
}

export const threadListCache = createThreadListCache();
