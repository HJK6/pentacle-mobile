import { uuid } from 'expo-modules-core';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useActiveTheme } from '../../../constants/themes';
import { ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';
import { useChatTimeZone } from '../../services/chatTimeZone';
import { readThreadLedger, subscribeThreadOriginsChanged, subscribeVoiceTransport, usePentacleStreamSelectorWhen, useThreadLaneInventoryCurrent, voiceTransportSnapshot } from '../../services/pentacleStream';
import { connectionFilingReads, holdFilingReads, laneSwatch, sameFiling } from '../../services/threadLaneColors';
import { decodeThreadList, threadBrowseRequest, threadQualifiedLead, threadReadAccessDenied, type ThreadOverview } from '../../services/threadLedger';
import { threadListCache } from '../../services/threadListCache';
import { supportsThreadMedia } from '../../services/threadSendProtocol';
import { savedLaneDecoration, threadOverviewViews } from '../../services/threadViewModels';
import { voiceScopeHash } from '../../services/voiceTakeStore';

const newId = () => `thread-${uuid.v4()}`;
const withoutAttention = ({ waiting: _waiting, ...row }: ThreadOverview): ThreadOverview => row;
const leadKey = (stream: string, generation: string) => JSON.stringify([stream, generation]);
const NO_OVERVIEWS: readonly ThreadOverview[] = [];
const ATTENTION_REFRESH_LIMIT = 60_000;
/** What all reads of one boundary share. `reading` is the newest one under way; `again` asks for one more after it. */
type ListAuthority = { generation: number; reading?: number; again?: boolean; mounted?: boolean; answered?: boolean; timer?: ReturnType<typeof setTimeout> };
export const threadViewScope = ({ scopeGeneration, serverIdentity, credentialId, authNeeded }: ReturnType<typeof voiceTransportSnapshot>) =>
  JSON.stringify([scopeGeneration, serverIdentity, credentialId, authNeeded]);

/**
 * The one reader of the open threads, for every surface that lists them. Each surface reads while it is
 * focused: on focus, on a new connection and when the service says that thread origins changed. It never
 * polls. What was confirmed last is shared through `threadListCache`, so either surface paints at once.
 */
export function useThreadListRead({ focused, showing }: {
  focused: boolean;
  /** The rows themselves are on screen. Saved attention lasts a minute from here. */
  showing: boolean;
}) {
  const { palette } = useActiveTheme();
  const transport = useSyncExternalStore(subscribeVoiceTransport, voiceTransportSnapshot, voiceTransportSnapshot);
  const accountScope = transport.ready && transport.credentialId && transport.serverIdentity
    ? voiceScopeHash({serverIdentity: transport.serverIdentity, credentialId: transport.credentialId}) : undefined;
  // The last confirmed list for this account on this server paints at once, also before the connection is ready.
  const savedScope = !transport.authNeeded && transport.credentialId && transport.serverIdentity
    ? voiceScopeHash({serverIdentity: transport.serverIdentity, credentialId: transport.credentialId}) : undefined;
  const readSaved = useCallback(() => threadListCache.peek(savedScope), [savedScope]);
  const saved = useSyncExternalStore(threadListCache.subscribe, readSaved, readSaved);
  const protectedHome = usePentacleStreamSelectorWhen(focused, state => state.sessions.some(
    session => session.stream_id === ASSISTANT_STREAM_ID && session.capabilities?.protected_home_v1 === true));
  const stamp = `${transport.scopeGeneration}:${transport.socketGeneration}:${protectedHome === true}`;
  const authScope = threadViewScope(transport);
  const protection = useRef({ authScope, enabled: protectedHome === true });
  if (transport.ready || protection.current.authScope !== authScope)
    protection.current = { authScope, enabled: protectedHome === true };
  const viewScope = JSON.stringify([authScope, protection.current.enabled]);
  // Before the connection is ready the protection is not known yet; once it is, a copy confirmed under the other mode is retired.
  const savedRows = saved && (!transport.ready || saved.protectedHome === protection.current.enabled) ? saved.rows : undefined;
  useEffect(() => {
    if (saved && transport.ready && saved.protectedHome !== protection.current.enabled) threadListCache.clear();
  }, [saved, transport.ready, viewScope]);
  const currentStamp = useRef(stamp);
  currentStamp.current = stamp;
  const inventory = usePentacleStreamSelectorWhen(focused, (state) => state.workLanes ?? null);
  const inventoryCurrent = useThreadLaneInventoryCurrent() && focused && transport.ready;
  const connectionScope = JSON.stringify([viewScope, stamp]);
  const filingReads = useMemo(() => connectionFilingReads(connectionScope), [connectionScope]);
  useEffect(() => holdFilingReads(connectionScope, filingReads), [connectionScope, filingReads]);
  // Focus or readiness changes retire outstanding reads without lowering the
  // sequence bound for a thread on the same authorized connection.
  const readBoundary = useMemo(() => Symbol('thread reads'), [viewScope, stamp, focused, transport.ready]);
  const filingVersion = useSyncExternalStore(filingReads.subscribe, filingReads.snapshot, filingReads.snapshot);
  const currentReadBoundary = useRef(readBoundary);
  currentReadBoundary.current = readBoundary;
  const listAuthority = useMemo<ListAuthority>(() => ({ generation: 0 }), [readBoundary]);
  const [listVersion, setListVersion] = useState(0);
  const [threadList, setThreadList] = useState<{ boundary: symbol; version: number; filtered: boolean; attentionFresh: boolean; rows: readonly ThreadOverview[] } | null>(null);
  // A failed list read stays settled for its boundary, until another read or a success.
  const [listFailure, setListFailure] = useState<symbol | null>(null);
  const [opening, setOpening] = useState<{stamp: string; enabled: boolean; media: boolean; spawn: boolean} | null>(null);
  const currentList = threadList?.boundary === readBoundary ? threadList : null;
  const listCurrent = !!currentList && currentList.version === listVersion;
  // Kept attention is for the list's own rows. Everything that can act reads `overviews`, where only a live answer has it.
  const overviews = useMemo(() => !currentList ? savedRows?.map(withoutAttention) ?? NO_OVERVIEWS
    : currentList.attentionFresh ? currentList.rows : currentList.rows.map(withoutAttention), [currentList, savedRows]);
  const listRows = currentList ? overviews : savedRows ?? NO_OVERVIEWS;
  // An inventory that has not answered yet on this connection says nothing about a lane; one that did and is gone does.
  const inventorySeen = useRef('');
  if (inventoryCurrent) inventorySeen.current = stamp;
  const inventoryPending = !inventoryCurrent && inventorySeen.current !== stamp;
  /** The verified colour of a row, or the kept one until a live list or lane inventory decides it. */
  const rowSwatch = useCallback((row: ThreadOverview, kept: string | undefined) => {
    if (!currentList) return filingReads.supersedes(row.thread_id, row.filing)
      || inventoryCurrent && !laneSwatch(row.filing, inventory, true) ? undefined : kept;
    const filing = filingReads.filing(row.thread_id, 'list');
    return !inventoryPending ? laneSwatch(filing, inventory, inventoryCurrent) : sameFiling(filing, row.filing) ? kept : undefined;
  }, [currentList, filingReads, filingVersion, inventory, inventoryCurrent, inventoryPending]);
  // Only the surface in front vouches for colours; one behind it may hold an older list.
  useEffect(() => {
    if (saved && focused) threadListCache.paint(saved.scope, (row, kept) => currentList && !sameFiling(filingReads.filing(row.thread_id, 'list'), row.filing)
      ? undefined : rowSwatch(row, kept));
  }, [saved, focused, currentList, filingReads, rowSwatch]);
  useEffect(() => { if (focused && showing && !currentList && savedRows) threadListCache.showAttention(); }, [focused, showing, currentList, savedRows]);

  const reload = useCallback(() => setListVersion(v => v + 1), []);
  const retireThread = useCallback((id: string) => {
    if (currentReadBoundary.current === readBoundary) threadListCache.drop(id);
  }, [readBoundary]);
  useEffect(() => threadListCache.onDrop(id => setThreadList(previous => previous?.rows.some(row => row.thread_id === id)
    ? { ...previous, rows: previous.rows.filter(row => row.thread_id !== id) } : previous)), []);
  useEffect(() => {
    listAuthority.mounted = true;
    return () => { listAuthority.mounted = false; clearTimeout(listAuthority.timer); };
  }, [listAuthority]);
  const latestRefresh = useRef<() => Promise<void>>(async () => {});
  /** Reads now, and overtakes a read under way on this boundary. */
  const refresh = useCallback(async () => {
    if (!focused || !transport.ready) return;
    const generation = listAuthority.reading = ++listAuthority.generation;
    listAuthority.again = false;
    const token = filingReads.beginList();
    const ticket = threadListCache.ticket();
    const boundaryCurrent = () => {
      const now = voiceTransportSnapshot();
      return currentReadBoundary.current === readBoundary && currentStamp.current === stamp
        && now.ready && now.socketGeneration === transport.socketGeneration && threadViewScope(now) === authScope;
    };
    const current = () => boundaryCurrent() && listAuthority.generation === generation;
    const stopTimer = () => { clearTimeout(listAuthority.timer); listAuthority.timer = undefined; };
    if (listAuthority.timer === undefined) listAuthority.timer = setTimeout(() => {
      listAuthority.timer = undefined;
      // Before the first answer only kept attention is on screen, and that has its own minute.
      if (!boundaryCurrent() || !listAuthority.answered) return;
      threadListCache.retireAttention();
      setThreadList(previous => previous?.boundary === readBoundary && previous.attentionFresh
        ? { ...previous, attentionFresh: false } : previous);
    }, ATTENTION_REFRESH_LIMIT);
    try {
      const raw = await readThreadLedger(threadBrowseRequest(), newId());
      if (!current()) return;
      const result = decodeThreadList(raw);
      if (!result) throw new Error('Invalid thread list');
      // The kept list decides what this answer may still show: nothing from before a clearing or a newer list.
      const rows = threadListCache.keep(ticket, accountScope, result.threads, protection.current.enabled);
      if (!rows || !filingReads.acceptList(token, rows)) { listAuthority.again = true; return; }
      stopTimer();
      listAuthority.answered = true;
      setOpening({ stamp, spawn: (raw as {chat_spawn?: boolean}).chat_spawn === true, media: supportsThreadMedia(raw), enabled: (raw as {start_protocol?: string}).start_protocol === 'composite_v2' });
      setThreadList({ boundary: readBoundary, version: listVersion, rows, attentionFresh: true,
        filtered: 'view' in result && result.view === 'open_attention' });
      setListFailure(null);
    } catch (error) {
      if (!boundaryCurrent()) return;
      // A refusal on this account/socket invalidates even another outstanding browse.
      if (threadReadAccessDenied(error) || error instanceof Error && error.message === 'Invalid thread list') {
        listAuthority.generation += 1;
        stopTimer();
        filingReads.failList(filingReads.beginList());
        threadListCache.clear();
        setOpening(null);
        setThreadList(null);
        setListFailure(readBoundary);
        return;
      }
      if (!current()) return;
      // Transport or service interruption retains the confirmed facts. The timer
      // retires attention only if a new authorized page has not arrived in time.
      filingReads.failList(token);
      setListFailure(readBoundary);
    } finally {
      if (listAuthority.reading === generation) {
        listAuthority.reading = undefined;
        if (listAuthority.again && listAuthority.mounted && boundaryCurrent()) void latestRefresh.current();
      }
    }
  }, [focused, transport.ready, transport.socketGeneration, authScope, accountScope, filingReads, readBoundary, stamp, listVersion, listAuthority]);
  latestRefresh.current = refresh;
  useEffect(() => {
    setOpening(null);
    setThreadList(previous => previous?.boundary === readBoundary ? previous : null);
    setListFailure(null);
    void refresh();
  }, [refresh, readBoundary]);
  useEffect(() => {
    if (!focused || !transport.ready) return;
    // Notices can arrive faster than the list answers. All that come during a read, also the first one, share one more after it.
    return subscribeThreadOriginsChanged(() => {
      if (listAuthority.reading) listAuthority.again = true;
      else void refresh();
    });
  }, [focused, transport.ready, refresh, listAuthority]);

  // A missed refresh behind a confirmed list is not a failure of that list.
  const listFailed = listFailure === readBoundary && !listCurrent;
  const filtered = currentList?.filtered === true;
  // A saved row leaves an unknown lane name blank until the live list answers or fails.
  const readingLanes = !currentList && !listFailed;
  const swatches = saved?.swatches;
  const timeZone = useChatTimeZone();
  const rows = useMemo(() => threadOverviewViews(listRows, inventory, inventoryCurrent, thread =>
    savedLaneDecoration(rowSwatch(thread, swatches?.get(thread.thread_id)), palette.muted), filtered, readingLanes),
  [listRows, swatches, rowSwatch, inventory, inventoryCurrent, palette.muted, filtered, readingLanes, timeZone]);
  // Only a live row names a lead, and the session list the phone already holds says whether that lead is working.
  const leads = useMemo(() => currentList?.rows.flatMap(row => {
    const lead = threadQualifiedLead(row, ASSISTANT_STREAM_ID);
    return lead ? [{ id: row.thread_id, key: leadKey(lead.stream_id, lead.generation) }] : [];
  }) ?? [], [currentList]);
  const working = usePentacleStreamSelectorWhen(focused, state => {
    if (!leads.length) return '';
    const busy = new Set(state.sessions.flatMap(session => session.working === true && session.session_generation
      ? [leadKey(session.stream_id, session.session_generation)] : []));
    const ids = leads.filter(lead => busy.has(lead.key)).map(lead => lead.id);
    return ids.length ? JSON.stringify(ids) : '';
  });
  const threads = useMemo(() => {
    if (!working) return rows;
    const ids = new Set<string>(JSON.parse(working));
    return rows.map(row => ids.has(row.id) ? { ...row, working: true } : row);
  }, [rows, working]);
  return { transport, accountScope, authScope, viewScope, stamp, currentStamp, readBoundary, currentReadBoundary, inventory, inventoryCurrent, filingReads,
    savedRows, overviews, threads, filtered, listCurrent, listFailed, opening, refresh, reload, retireThread };
}
