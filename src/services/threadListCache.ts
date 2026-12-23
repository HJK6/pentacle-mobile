import type { ThreadOverview, ThreadShow, ThreadTimelinePage } from './threadLedger';
import { voiceTakeIO, type VoiceTakeIO } from './voiceTakeStore';

// The last confirmed Threads list and the newest page of recently opened threads, for one account on
// one server. It is painted at once while the live reads run, and it never stands in for live state:
// attention, unread marks and anything that lets the user send come only from a live answer.
// One file per account scope (voiceScopeHash), in the app's own storage beside the outbox.

const VERSION = 1;
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
export const SAVED_THREAD_PAGES = 20;
// What a list row may keep. `waiting` (Needs you) and any field this version does not know are dropped.
const LIST_FIELDS = ['thread_id', 'title', 'state', 'canonical_thread_id', 'merged_into', 'stream_id', 'lane', 'filing', 'last_visible_at', 'status_preview'] as const;

export type SavedThreadPage = { readonly threadId: string; readonly show: ThreadShow; readonly page: ThreadTimelinePage };
// `protectedHome` is the protection the list was confirmed under; a copy under the other mode is never shown.
export type SavedThreads = { readonly rows: readonly ThreadOverview[]; readonly pages: readonly SavedThreadPage[]; readonly protectedHome: boolean };
type CacheIO = Pick<VoiceTakeIO, 'root' | 'now' | 'mkdir' | 'read' | 'write' | 'move' | 'remove'>;

const text = (value: unknown) => typeof value === 'string' && value.length > 0;
function savedRow(row: ThreadOverview): ThreadOverview {
  const kept: Record<string, unknown> = {};
  for (const field of LIST_FIELDS) if (row[field] !== undefined) kept[field] = row[field];
  return kept as ThreadOverview;
}
const validRow = (row: unknown): row is ThreadOverview => !!row && typeof row === 'object'
  && text((row as ThreadOverview).thread_id) && typeof (row as ThreadOverview).title === 'string'
  && typeof (row as ThreadOverview).state === 'string' && text((row as ThreadOverview).canonical_thread_id);
const validPage = (entry: unknown): entry is SavedThreadPage => {
  const saved = entry as SavedThreadPage | null;
  return !!saved && typeof saved === 'object' && text(saved.threadId) && validRow(saved.show)
    && !!saved.page && typeof saved.page === 'object' && Array.isArray((saved.page as { entries?: unknown }).entries);
};

export function createThreadListCache(io: CacheIO) {
  const memory = new Map<string, SavedThreads>();
  const loads = new Map<string, Promise<void>>();
  const writes = new Map<string, Promise<void>>();
  const listeners = new Set<() => void>();
  let epoch = 0;
  const file = (scope: string) => `${io.root}${scope}.json`;
  const publish = () => listeners.forEach(listener => listener());
  function persist(scope: string) {
    const at = epoch;
    const next = (writes.get(scope) ?? Promise.resolve()).then(async () => {
      const saved = memory.get(scope);
      if (at !== epoch) return;
      if (!saved) { await io.remove(file(scope)); return; }
      await io.mkdir(io.root).catch(() => undefined);
      await io.write(file(scope) + '.tmp', JSON.stringify({ version: VERSION, scope, savedAt: io.now(), ...saved }));
      if (at === epoch) await io.move(file(scope) + '.tmp', file(scope));
    }).catch(() => undefined);
    writes.set(scope, next);
    return next;
  }
  function set(scope: string, saved: SavedThreads | null) {
    if (saved) memory.set(scope, saved); else memory.delete(scope);
    publish();
    return persist(scope);
  }
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    peek: (scope: string | undefined) => (scope ? memory.get(scope) ?? null : null),
    /** Reads the saved file once per scope. A broken, foreign, old or other-version file is ignored. */
    load(scope: string): Promise<void> {
      if (memory.has(scope)) return Promise.resolve();
      const at = epoch;
      const pending = loads.get(scope) ?? io.read(file(scope)).then(raw => {
        const saved = JSON.parse(raw);
        if (at !== epoch || memory.has(scope) || saved?.version !== VERSION || saved.scope !== scope
          || typeof saved.savedAt !== 'number' || io.now() - saved.savedAt > MAX_AGE_MS
          || !Array.isArray(saved.rows) || !saved.rows.every(validRow) || !Array.isArray(saved.pages)
          || typeof saved.protectedHome !== 'boolean') return;
        memory.set(scope, { rows: saved.rows.map(savedRow), pages: saved.pages.filter(validPage).slice(-SAVED_THREAD_PAGES), protectedHome: saved.protectedHome });
        publish();
      }).catch(() => undefined).finally(() => { loads.delete(scope); });
      loads.set(scope, pending);
      return pending;
    },
    /** A confirmed list replaces the saved one; threads it no longer lists lose their pages too. */
    saveList(scope: string, rows: readonly ThreadOverview[], protectedHome: boolean) {
      const prior = memory.get(scope);
      const listed = new Set(rows.map(row => row.thread_id));
      const pages = prior?.protectedHome === protectedHome ? prior.pages.filter(page => listed.has(page.threadId)) : [];
      return set(scope, { rows: rows.map(savedRow), pages, protectedHome });
    },
    /** The newest page of an opened thread, kept for the twenty most recently opened. */
    savePage(scope: string, threadId: string, show: ThreadShow, page: ThreadTimelinePage) {
      const prior = memory.get(scope);
      if (!prior) return Promise.resolve();
      const pages = [...prior.pages.filter(saved => saved.threadId !== threadId), { threadId, show, page }].slice(-SAVED_THREAD_PAGES);
      return set(scope, { ...prior, pages });
    },
    /** A thread that is gone or no longer allowed leaves the screen and the saved copy. */
    drop(scope: string, threadId: string) {
      const prior = memory.get(scope);
      if (!prior) return Promise.resolve();
      return set(scope, { ...prior, rows: prior.rows.filter(row => row.thread_id !== threadId), pages: prior.pages.filter(page => page.threadId !== threadId) });
    },
    forget: (scope: string) => set(scope, null),
    /** Sign-out: every account's copy goes. */
    async clear() {
      epoch += 1;
      memory.clear();
      loads.clear();
      publish();
      await Promise.all([...writes.values()]);
      writes.clear();
      await io.remove(io.root).catch(() => undefined);
    },
  };
}

export const threadListCache = createThreadListCache({ ...voiceTakeIO, root: voiceTakeIO.root.replace(/voice-takes-v1\/$/, 'thread-lists-v1/') });
