import { uuid } from 'expo-modules-core';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useActiveTheme } from '../../../constants/themes';
import { ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';
import { useChatTimeZone } from '../../services/chatTimeZone';
import { readThreadLedger, subscribeAssistantOriginsChanged, subscribeVoiceTransport, usePentacleStreamSelectorWhen, useThreadLaneInventoryCurrent, voiceTransportSnapshot } from '../../services/pentacleStream';
import { laneSwatch, sameFiling } from '../../services/threadLaneColors';
import { threadBrowseRequest, threadQualifiedLead, type ThreadOverview } from '../../services/threadLedger';
import { threadChatCache } from '../../services/threadChatCache';
import { savedThreads } from '../../services/savedThreads';
import { threadListCache, withoutAttention } from '../../services/threadListCache';
import { savedLaneDecoration, threadOverviewViews } from '../../services/threadViewModels';
import { voiceScopeHash } from '../../services/voiceTakeStore';

const CHECK_EVERY = 60_000;
const newId = () => `thread-${uuid.v4()}`;
const leadKey = (stream: string, generation: string) => JSON.stringify([stream, generation]);
const NO_OVERVIEWS: readonly ThreadOverview[] = [];
const request = () => readThreadLedger(threadBrowseRequest(), newId());
export const threadViewScope = ({ scopeGeneration, serverIdentity, credentialId, authNeeded }: ReturnType<typeof voiceTransportSnapshot>) =>
  JSON.stringify([scopeGeneration, serverIdentity, credentialId, authNeeded]);

/** The title this phone holds for a thread on this account, before anything was asked about it. */
export function heldThreadTitle(transport: ReturnType<typeof voiceTransportSnapshot>, protectedHome: boolean, id: string): string | undefined {
  if (transport.authNeeded || !transport.credentialId || !transport.serverIdentity) return undefined;
  const saved = threadListCache.peek(voiceScopeHash({serverIdentity: transport.serverIdentity, credentialId: transport.credentialId}));
  const row = saved && (!transport.ready || saved.protectedHome === protectedHome) ? saved.rows.find(item => item.thread_id === id) : undefined;
  return (row ?? threadChatCache.peek(JSON.stringify([threadViewScope(transport), protectedHome]), id))?.title ?? undefined;
}

/**
 * The open threads for every surface that lists them. `threadListCache` owns the list, its reads and what was
 * refused; a surface keeps only what is its own: whether it is in front, since when, and in which theme.
 * It asks for a read on focus, on a new connection and when the service says that threads changed. A notice can be
 * missed, so rows on screen are also read once a minute, as the service asks for.
 */
export function useThreadListRead({ focused, showing }: {
  focused: boolean;
  /** The rows themselves are on screen. Saved attention lasts a minute from here. */
  showing: boolean;
}) {
  const { palette } = useActiveTheme();
  const transport = useSyncExternalStore(subscribeVoiceTransport, voiceTransportSnapshot, voiceTransportSnapshot);
  // Whose drafts and attachments these are. A lost connection or a refused sign-in changes nothing about that.
  const draftScope = transport.credentialId && transport.serverIdentity
    ? voiceScopeHash({serverIdentity: transport.serverIdentity, credentialId: transport.credentialId}) : undefined;
  const accountScope = transport.ready ? draftScope : undefined;
  // The last confirmed list for this account on this server paints at once, also before the connection is ready.
  const savedScope = transport.authNeeded ? undefined : draftScope;
  const list = useSyncExternalStore(threadListCache.subscribe, threadListCache.snapshot, threadListCache.snapshot);
  const saved = threadListCache.peek(savedScope);
  // Also read behind another surface: it is part of the connection they share.
  const protectedHome = usePentacleStreamSelectorWhen(true, state => state.sessions.some(
    session => session.stream_id === ASSISTANT_STREAM_ID && session.capabilities?.protected_home_v1 === true));
  const stamp = `${transport.scopeGeneration}:${transport.socketGeneration}:${protectedHome === true}`;
  const authScope = threadViewScope(transport);
  // Before the first connection the saved threads say how Home was protected, so a thread opened from them stays open.
  const enabled = transport.ready ? protectedHome === true : protectedHome === true || savedThreads.protectedHome() === true;
  const protection = useRef({ authScope, enabled });
  if (transport.ready || protection.current.authScope !== authScope) protection.current = { authScope, enabled };
  const viewScope = JSON.stringify([authScope, protection.current.enabled]);
  // Before the connection is ready the protection is not known yet; once it is, a copy confirmed under the other mode is retired.
  useEffect(() => {
    // Asked again here: another surface may have retired it in this same step and be reading already.
    const now = transport.ready ? threadListCache.peek(savedScope) : null;
    if (now && now.protectedHome !== protection.current.enabled) threadListCache.clear();
  }, [saved, transport.ready, viewScope]);
  const currentStamp = useRef(stamp);
  currentStamp.current = stamp;
  const inventory = usePentacleStreamSelectorWhen(focused, (state) => state.workLanes ?? null);
  const inventoryCurrent = useThreadLaneInventoryCurrent() && focused && transport.ready;
  const connectionScope = JSON.stringify([viewScope, stamp]);
  const connection = useMemo(() => threadListCache.connect(connectionScope, protection.current.enabled, () => {
    const now = voiceTransportSnapshot();
    return now.ready && now.socketGeneration === transport.socketGeneration && threadViewScope(now) === authScope;
  }), [connectionScope]);
  useEffect(() => threadListCache.hold(connection), [connection]);
  const filingReads = connection.filings;
  const filingVersion = useSyncExternalStore(filingReads.subscribe, filingReads.snapshot, filingReads.snapshot);
  // Focus or readiness changes retire outstanding reads without lowering the
  // sequence bound for a thread on the same authorized connection.
  const readBoundary = useMemo(() => Symbol('thread reads'), [viewScope, stamp, focused, transport.ready]);
  const currentReadBoundary = useRef(readBoundary);
  currentReadBoundary.current = readBoundary;
  const [listVersion, setListVersion] = useState(0);
  // An answer is live to this visit when it was asked for after the visit began, and current when it was
  // also asked for after the last reload.
  const visit = useMemo(() => threadListCache.ticket(), [readBoundary]);
  const wanted = useMemo(() => threadListCache.ticket(), [readBoundary, listVersion]);
  const live = list.live?.connection === connection && list.live.ticket > visit ? list.live : null;
  const listCurrent = !!live && live.ticket > wanted;
  const kept = live ? list.saved : saved && (!transport.ready || saved.protectedHome === protection.current.enabled) ? saved : null;
  const savedRows = kept?.rows;
  // Kept attention is for the list's own rows. Everything that can act reads `overviews`, where only a live answer has it.
  const liveRows = live?.rows;
  const overviews = useMemo(() => liveRows ?? savedRows?.map(withoutAttention) ?? NO_OVERVIEWS, [liveRows, liveRows ? undefined : savedRows]);
  // An inventory that has not answered yet on this connection says nothing about a lane; one that did and is gone does.
  const inventorySeen = useRef('');
  if (inventoryCurrent) inventorySeen.current = stamp;
  const inventoryPending = !inventoryCurrent && inventorySeen.current !== stamp;
  /** The verified colour of a row, or the kept one until a live list or lane inventory decides it. */
  const rowSwatch = useCallback((row: ThreadOverview, before: string | undefined) => {
    // Only the surface in front hears the lane inventory and vouches for colours.
    if (!focused) return before;
    const swatch = laneSwatch(row.filing, inventory, inventoryCurrent);
    // A row of an earlier start has no filing, so the lanes alone cannot decide it. The live list does.
    if (!live) return inventoryCurrent && row.filing && !swatch ? undefined : before;
    if (!sameFiling(filingReads.verified(row.thread_id), row.filing)) return undefined;
    return inventoryPending ? before : swatch;
  }, [focused, !live, filingReads, filingVersion, inventory, inventoryCurrent, inventoryPending]);
  useEffect(() => { if (focused && kept) threadListCache.paint(rowSwatch); }, [focused, kept, rowSwatch]);
  useEffect(() => { if (focused && showing && !live && savedRows) threadListCache.showAttention(); }, [focused, showing, !live, savedRows]);

  const reload = useCallback(() => setListVersion(v => v + 1), []);
  const retireThread = useCallback((id: string) => {
    if (currentReadBoundary.current === readBoundary) threadListCache.drop(id);
  }, [readBoundary]);
  const reading = focused && transport.ready;
  useEffect(() => reading ? threadListCache.enter(connection, visit) : undefined, [reading, connection, visit]);
  const refresh = useCallback(async () => {
    if (reading) await threadListCache.read(connection, accountScope, request);
  }, [reading, connection, accountScope, readBoundary, listVersion]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!reading) return;
    const again = () => threadListCache.notice(connection, accountScope, request);
    const stop = subscribeAssistantOriginsChanged(again, true);
    const timer = showing ? setInterval(() => { if (AppState.currentState !== 'background') again(); }, CHECK_EVERY) : undefined;
    return () => { stop(); clearInterval(timer); };
  }, [reading, showing, connection, accountScope]);

  // A missed refresh behind a confirmed list is not a failure of that list.
  const listFailed = list.failed > wanted && !listCurrent;
  const filtered = live?.filtered === true;
  // A saved row leaves an unknown lane name blank until the live list answers or fails.
  const readingLanes = !live && !listFailed;
  const timeZone = useChatTimeZone();
  const rows = useMemo(() => {
    const views = threadOverviewViews(kept?.rows ?? NO_OVERVIEWS, inventory, inventoryCurrent, thread =>
      savedLaneDecoration(rowSwatch(thread, kept?.swatches.get(thread.thread_id)), palette.muted), kept?.filtered, readingLanes);
    if (!readingLanes && !inventoryPending) return views;
    // Until the list and the lanes have answered, a row whose name is not known shows the one the list showed last.
    const names = savedThreads.lanes();
    return views.map(view => view.lane !== null && !view.laneTitle && names.has(view.id) ? { ...view, lane: names.get(view.id) ?? null } : view);
  }, [kept, rowSwatch, inventory, inventoryCurrent, inventoryPending, palette.muted, readingLanes, timeZone]);
  // Only the surface in front hears the lane inventory and vouches for names, as for colours. While the lanes have
  // not answered on this connection, a name that is not known yet keeps the saved one.
  useEffect(() => {
    if (!focused || !live) return;
    const before = inventoryPending ? savedThreads.lanes() : undefined;
    savedThreads.holdLanes(new Map(rows.flatMap((row): [string, string | null][] => row.lane === null ? [[row.id, null]] : row.laneTitle ? [[row.id, row.laneTitle]]
      : before?.has(row.id) ? [[row.id, before.get(row.id) ?? null]] : [])));
  }, [focused, live, rows, inventoryPending]);
  // Only a live row names a lead, and the session list the phone already holds says whether that lead is working.
  const leads = useMemo(() => liveRows?.flatMap(row => {
    const lead = threadQualifiedLead(row, ASSISTANT_STREAM_ID);
    return lead ? [{ id: row.thread_id, key: leadKey(lead.stream_id, lead.generation) }] : [];
  }) ?? [], [liveRows]);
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
  return { transport, accountScope, draftScope, authScope, viewScope, stamp, currentStamp, readBoundary, currentReadBoundary, inventory, inventoryCurrent, filingReads,
    savedRows, overviews, threads, filtered, listCurrent, listFailed, listInterrupted: listFailed && !list.refused, opening: listCurrent ? live.opening : null, refresh, reload, retireThread };
}
