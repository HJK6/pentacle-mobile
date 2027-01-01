import { decodeThreadList, threadReadAccessDenied, type ThreadOverview } from './threadLedger';
import { sameFiling, ThreadFilingReads } from './threadLaneColors';
import { subscribeChatDenial, subscribeThreadListDenial, subscribeVoiceTransport, voiceTransportSnapshot } from './pentacleStream';
import { supportsThreadMedia } from './threadSendProtocol';

// The one owner of the open threads list. Every surface that lists them renders what is here and keeps no
// list of its own, so an answer, a refusal, a clearing or a newer filing reaches all of them in one step.
//
// `saved` is what is painted: the last confirmed list, in memory for as long as the app runs, so a visit to
// the tab or a reconnect paints it at once while the live list refreshes behind it. It never stands in for
// live state: unread marks and anything that opens a link, sends or asks come only from `live`, the answer
// on the connection in use.
// Two facts are kept for display alone, until the live answer replaces both. `waiting` (Needs you) is
// retired a minute after it was first shown without a live answer. A lane colour is kept as its palette
// key, only while the live list shows it verified for the row's own filing.
// One account on one server, under the protection mode it was confirmed in. Nothing is written to disk here:
// `savedThreads` keeps a few fields of it for the next start and hands them back through `restore`.

// What a list row may keep. Any field this version does not know is dropped.
const LIST_FIELDS = ['thread_id', 'title', 'state', 'canonical_thread_id', 'merged_into', 'stream_id', 'lane', 'filing', 'last_visible_at', 'status_preview', 'waiting'] as const;
export const SAVED_ATTENTION_LIMIT = 60_000;
const ATTENTION_REFRESH_LIMIT = 60_000;

export type SavedThreads = { readonly scope: string | undefined; readonly rows: readonly ThreadOverview[]; readonly protectedHome: boolean;
  /** The service listed only what needs attention, so rows that cannot be selected stay out. */
  readonly filtered: boolean;
  /** Palette keys by thread ID. A row without one is neutral. */
  readonly swatches: ReadonlyMap<string, string> };

/** One authorized connection, shared by all the surfaces mounted on it. */
export type ThreadConnection = {
  readonly key: string;
  readonly protectedHome: boolean;
  /** Whether the transport is still on this account and socket. */
  readonly current: () => boolean;
  /** The filing evidence: one for all surfaces, so none falls behind another. */
  readonly filings: ThreadFilingReads;
  holders: number;
  /** When each surface now in front began to look. */
  readonly fronts: Set<number>;
  /** The newest read under way; `again` asks for one more after it. */
  reading?: number;
  again?: boolean;
  timer?: ReturnType<typeof setTimeout>;
};

export type LiveThreads = { readonly connection: ThreadConnection; readonly ticket: number; readonly rows: readonly ThreadOverview[];
  readonly filtered: boolean; readonly opening: { readonly enabled: boolean; readonly media: boolean; readonly spawn: boolean } };

/** `failed` is when the last failure of a list read was settled, or 0. */
export type ThreadList = { readonly saved: SavedThreads | null; readonly live: LiveThreads | null; readonly failed: number; readonly refused?: boolean };

function savedRow(row: ThreadOverview): ThreadOverview {
  const kept: Record<string, unknown> = {};
  for (const field of LIST_FIELDS) if (row[field] !== undefined) kept[field] = row[field];
  return kept as ThreadOverview;
}
export const withoutAttention = ({ waiting: _waiting, ...row }: ThreadOverview): ThreadOverview => row;

type Transport = { subscribe: typeof subscribeVoiceTransport; snapshot: typeof voiceTransportSnapshot; denials?: typeof subscribeChatDenial;
  listDenials?: typeof subscribeThreadListDenial };

export function createThreadListCache(transport: Transport = { subscribe: subscribeVoiceTransport, snapshot: voiceTransportSnapshot, denials: subscribeChatDenial,
  listDenials: subscribeThreadListDenial }) {
  let list: ThreadList = { saved: null, live: null, failed: 0 };
  let connection: ThreadConnection | null = null;
  // Two surfaces can disagree for a moment while the transport is down, so each scope keeps its own.
  const connections = new Map<string, ThreadConnection>();
  // Moves with every ask, every visit, every clearing and every new list. An answer asked for before the
  // last clearing, or before the answer already kept, is not kept.
  let counter = 0, cleared = 0, keptAt = 0;
  // When each refused thread was dropped. Only an answer asked for later can bring it back.
  const dropped = new Map<string, number>();
  // Runs once from the first showing, through leaving, returning and reconnecting, until a live answer or a clearing.
  let deadline: ReturnType<typeof setTimeout> | undefined;
  // The list itself is moving the filing evidence and settles its rows when it is done.
  let accepting = false;
  // The kept list came from an earlier start and no answer has replaced it.
  let restored = false;
  const listeners = new Set<() => void>();
  const refusals = new Set<() => void>();
  const account = (of: Pick<ReturnType<Transport['snapshot']>, 'serverIdentity' | 'credentialId' | 'scopeGeneration'> = transport.snapshot()) =>
    `${of.serverIdentity}|${of.credentialId}|${of.scopeGeneration}`;
  const standing = () => `${account()}${transport.snapshot().hold === 'refused' ? '|refused' : ''}`;
  let seen: string | undefined;
  // A sign-out, an account change or refused access clears the list in the step that makes it, before anything is awaited.
  // The end of a refusal clears nothing more.
  const watch = () => {
    if (seen !== undefined) return;
    seen = standing();
    transport.subscribe(() => { const next = standing(); if (next !== seen) { const ended = seen === `${next}|refused`; seen = next; if (!ended) clear(); } });
    // A refusal counts for every surface, whichever of them is mounted.
    transport.denials?.(drop);
    // So does a refused list, whoever asked for it: the thread labels read the same one.
    transport.listDenials?.(asked => {
      const now = transport.snapshot();
      if (now.ready && now.socketGeneration === asked.socketGeneration && account(now) === account(asked)) refuseList();
    });
  };
  const publish = (next: Partial<ThreadList>) => { list = { ...list, ...next }; listeners.forEach(listener => listener()); };
  const stopDeadline = () => { clearTimeout(deadline); deadline = undefined; };
  const stopTimer = (on: ThreadConnection | null) => { if (on) { clearTimeout(on.timer); on.timer = undefined; } };
  /** A refused list, a sign-out or an account change. Nothing asked for before it can fill the list again. */
  function clear() {
    cleared = counter += 1;
    restored = false;
    stopDeadline();
    stopTimer(connection);
    publish({ saved: null, live: null, failed: 0 });
  }
  /** A thread that is no longer allowed leaves the list at once. */
  function drop(threadId: string) {
    dropped.set(threadId, counter += 1);
    const { saved, live } = list;
    const without = (rows: readonly ThreadOverview[]) => rows.filter(row => row.thread_id !== threadId);
    if (![saved, live].some(held => held?.rows.some(row => row.thread_id === threadId))) return;
    publish({ saved: saved && { ...saved, rows: without(saved.rows) }, live: live && { ...live, rows: without(live.rows) } });
  }
  function retireAttention() {
    stopDeadline();
    stopTimer(connection);
    const { saved, live } = list;
    if (![saved, live].some(held => held?.rows.some(row => row.waiting !== undefined))) return;
    publish({ saved: saved && { ...saved, rows: saved.rows.map(withoutAttention) }, live: live && { ...live, rows: live.rows.map(withoutAttention) } });
  }
  /** Moves filing evidence for the list's own answer. */
  function evidence<T>(move: () => T): T {
    accepting = true;
    try { return move(); } finally { accepting = false; }
  }
  /** Lane name, lane ID and colour all come from a row's one filing, so the row carries the settled one, or none. */
  function settledRow(row: ThreadOverview): ThreadOverview {
    const filing = connection ? connection.filings.settled(row.thread_id, row.filing) : row.filing;
    if (filing === row.filing || sameFiling(filing, row.filing)) return row;
    const { filing: _filing, ...rest } = row;
    return filing ? { ...rest, filing } : rest;
  }
  /** A colour stays with the filing it was verified for. */
  function carried(rows: readonly ThreadOverview[], before: SavedThreads | null): ReadonlyMap<string, string> {
    const filings = new Map(before?.rows.map(row => [row.thread_id, row.filing]));
    return new Map(rows.flatMap(({ thread_id, filing }) => {
      const swatch = before?.swatches.get(thread_id);
      return swatch !== undefined && sameFiling(filing, filings.get(thread_id)) ? [[thread_id, swatch] as const] : [];
    }));
  }
  /** A read of one thread can prove a newer filing than the list has. */
  function settle(on: ThreadConnection) {
    const { saved } = list;
    if (accepting || connection !== on || saved?.protectedHome !== on.protectedHome) return;
    const rows = saved.rows.map(settledRow);
    if (rows.every((row, index) => row === saved.rows[index])) return;
    publish({ saved: { ...saved, rows, swatches: carried(rows, saved) } });
  }
  /**
   * A confirmed list replaces the kept one. False when it was asked for before a clearing or before the kept
   * list. Threads refused since it was asked for stay out.
   */
  function keep(ticket: number, scope: string | undefined, answered: readonly ThreadOverview[], protectedHome: boolean,
    on?: Omit<LiveThreads, 'ticket' | 'rows'> & { token: number }): boolean {
    if (ticket < cleared || ticket < keptAt) return false;
    const rows = answered.filter(row => (dropped.get(row.thread_id) ?? 0) < ticket);
    if (on && !evidence(() => on.connection.filings.acceptList(on.token, rows))) return false;
    for (const [id, at] of dropped) if (at < ticket) dropped.delete(id);
    keptAt = ticket;
    restored = false;
    counter += 1;
    stopDeadline();
    stopTimer(connection);
    const before = list.saved?.scope === scope && list.saved?.protectedHome === protectedHome ? list.saved : null;
    // The colours go with their filings, so a lane inventory that answers after the list changes no row.
    const painted = rows.map(row => settledRow(savedRow(row)));
    publish({ saved: { scope, rows: painted, protectedHome, filtered: on?.filtered === true, swatches: carried(painted, before) },
      live: on ? { connection: on.connection, ticket, rows, filtered: on.filtered, opening: on.opening } : null, failed: 0 });
    return true;
  }
  /** A surface in front has been looking since before this moment. */
  const inFront = (on: ThreadConnection, moment: number | undefined) => moment !== undefined && [...on.fronts].some(since => since < moment);
  const liveOn = (on: ThreadConnection) => inFront(on, list.live?.connection === on ? list.live.ticket : undefined);
  /** The one place where the service refuses the whole list, for every surface and whichever of them asked. */
  function refuseList() {
    // Told first, so what they keep is gone before any surface draws again. One that fails stops nothing.
    for (const refused of refusals) try { refused(); } catch (error) { console.warn('A listener to the refused thread list failed', error); }
    const filings = connection?.filings;
    if (filings) evidence(() => filings.failList(filings.beginList()));
    clear();
    publish({ failed: counter += 1, refused: true });
  }
  /** Reads now, and overtakes a read under way. The answer counts for every surface in front, whichever of them asked. */
  async function read(on: ThreadConnection, scope: string | undefined, request: () => Promise<unknown>): Promise<void> {
    const ticket = on.reading = counter += 1;
    on.again = false;
    const token = on.filings.beginList();
    // Before the first answer only kept attention is on screen, and that has its own minute.
    if (on.timer === undefined && liveOn(on)) on.timer = setTimeout(retireAttention, ATTENTION_REFRESH_LIMIT);
    const counts = () => connection === on && on.reading === ticket && inFront(on, ticket) && on.current();
    try {
      const raw = await request();
      if (!counts()) return;
      const answer = decodeThreadList(raw);
      if (!answer) { refuseList(); return; }
      const { chat_spawn, start_protocol } = raw as { chat_spawn?: boolean; start_protocol?: string };
      if (!keep(ticket, scope, answer.threads, on.protectedHome, { connection: on, token,
        filtered: 'view' in answer && answer.view === 'open_attention',
        opening: { spawn: chat_spawn === true, media: supportsThreadMedia(raw), enabled: start_protocol === 'composite_v2' } })) on.again = true;
    } catch (error) {
      // On this account and socket it counts also when the surface that asked is gone.
      if (threadReadAccessDenied(error)) { if (on.current()) refuseList(); return; }
      if (!counts()) return;
      // An interruption retains the confirmed facts. The timer retires attention only if no new answer arrives in time.
      evidence(() => on.filings.failList(token));
      publish({ failed: counter += 1, refused: false });
    } finally {
      const more = on.again && counts();
      if (on.reading === ticket) on.reading = undefined;
      if (more) void read(on, scope, request);
    }
  }
  return {
    subscribe(listener: () => void) { watch(); listeners.add(listener); return () => { listeners.delete(listener); }; },
    /** The whole list was refused or could not be read. For whatever else was kept under the same permission. */
    subscribeRefusal(listener: () => void) { watch(); refusals.add(listener); return () => { refusals.delete(listener); }; },
    /** For what is kept beside the list, not for a surface: it does not hold the connection. */
    observe(listener: () => void, refused: () => void) { listeners.add(listener); refusals.add(refused); },
    snapshot: () => list,
    /** The list of an earlier start. It fills an empty cache only, and nothing in it is live. */
    restore(scope: string, rows: readonly ThreadOverview[], protectedHome: boolean, filtered: boolean, swatches: ReadonlyMap<string, string> = new Map()) {
      // The credential it belongs to was loaded in this same step. That is not a change of account.
      if (seen !== undefined) seen = standing();
      if (list.saved?.scope === scope) return;
      restored = true;
      // The colours it was painted in, kept as any other until a live list or the lanes decide.
      publish({ saved: { scope, rows, protectedHome, filtered, swatches } });
    },
    /** The restored list has come to its end. A list answered in this run stays. */
    expire() { if (restored) { restored = false; publish({ saved: null }); } },
    peek: (scope: string | undefined) => (scope && list.saved?.scope === scope ? list.saved : null),
    /** The connection in use. Its evidence and its live answer last while a surface is mounted on it. */
    connect(key: string, protectedHome: boolean, current: () => boolean): ThreadConnection {
      let on = connections.get(key);
      if (!on) {
        const added: ThreadConnection = on = { key, protectedHome, current, filings: new ThreadFilingReads(), holders: 0, fronts: new Set() };
        added.filings.subscribe(() => settle(added));
        connections.set(key, added);
      }
      return connection = on;
    },
    /** Held by each mounted surface. The last one to leave takes the connection with it. */
    hold(on: ThreadConnection) {
      if (!connections.has(on.key)) connections.set(on.key, on);
      connection ??= on;
      on.holders += 1;
      return () => {
        if (--on.holders) return;
        if (connections.get(on.key) === on) connections.delete(on.key);
        if (connection === on) connection = null;
      };
    },
    /** A surface comes to the front. What was answered before `since` is a saved list to it. */
    enter(on: ThreadConnection, since: number) {
      connection = on;
      on.fronts.add(since);
      if (!liveOn(on)) stopTimer(on);
      return () => { on.fronts.delete(since); if (!liveOn(on)) stopTimer(on); };
    },
    read,
    /** The service says that something changed. All notices during a read, also the first one, share one more after it. */
    notice(on: ThreadConnection, scope: string | undefined, request: () => Promise<unknown>) {
      if (on.reading) on.again = true;
      else void read(on, scope, request);
    },
    /** Taken when the list is asked for or a visit begins; every one gets its own. */
    ticket: () => { watch(); return counter += 1; },
    keep,
    drop,
    /** Called while a surface shows kept attention without a live answer. Only the first call starts the minute. */
    showAttention() {
      if (deadline === undefined && list.saved?.rows.some(row => row.waiting === true)) deadline = setTimeout(retireAttention, SAVED_ATTENTION_LIMIT);
    },
    retireAttention,
    /** Each row's colour as the surface in front can vouch for it now; `kept` is the one it had. */
    paint(swatch: (row: ThreadOverview, kept: string | undefined) => string | undefined) {
      const { saved } = list;
      if (!saved) return;
      const next = new Map<string, string>();
      for (const row of saved.rows) {
        const key = swatch(row, saved.swatches.get(row.thread_id));
        if (key !== undefined) next.set(row.thread_id, key);
      }
      if (next.size === saved.swatches.size && [...next].every(([id, key]) => saved.swatches.get(id) === key)) return;
      publish({ saved: { ...saved, swatches: next } });
    },
    clear,
  };
}

export const threadListCache = createThreadListCache();
