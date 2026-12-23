import { decodeSelectedTimeline, decodeExactThreadSource, threadMilestoneRequest, threadSourceRequest } from '../../src/services/threadLedger';
import { catalogRevisions, matchesThreadQuestion, decodeOpenThreadQuestions, decodeReviewCard, retainedReview } from '../../src/services/threadStatusContext';
import { hostedDashboardOrigin } from '../../src/features/dashboards/catalogLoader';
import { getHostedDashboardPolicy } from '../../src/services/pentacleStream';
import { decodeThreadStatus, threadStatusRequest } from '../../src/services/threadStatus';
import { withTabScreen } from '../../src/components/TabScreen';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Fonts } from '../../constants/Colors';
import { useActiveTheme } from '../../constants/themes';
import { useIsFocused } from '@react-navigation/native';
import { ASSISTANT_STREAM_ID } from '../../src/services/assistantIdentity';
import { threadMedia, type ThreadMedia, canWriteThreadRecord, closedRevision, type ClosedDecision } from 'pentacle-chat-core';
import { isThreadVoiceRequestId, supportsThreadMedia, threadPhotoInput, threadTargetMatches } from '../../src/services/threadSendProtocol';
import { consumeStagedAttachments, useStagedAttachments } from '../../src/services/composerAttachments';
import { voiceScopeHash } from '../../src/services/voiceTakeStore';
import { uuid } from 'expo-modules-core';
import { ReviewReturn } from '../../src/components/questions/designAnswerReturn';
import { ThreadFixtureBrowser, type FixtureThreadReader } from '../../src/components/threads/ThreadFixtureBrowser';
import Bevel from '../../src/components/Bevel';
import { createSpawnIntentKeeper } from '../../src/services/spawnIntent';
import { ThreadOpeningComposer } from '../../src/components/threads/ThreadOpeningComposer';
import { decodeThreadList, threadReadAccessDenied, hasThreadAppendTarget, threadBrowseRequest, threadListRequest, threadShowRequest, threadTimelineRequest, type ThreadLead, type ThreadOverview, type ThreadShow } from '../../src/services/threadLedger';
import { ThreadFilingReads } from '../../src/services/threadLaneColors';
import { createThreadListPosition, threadLaneDecoration, threadOverviewViews } from '../../src/services/threadViewModels';
import { mergeRemoteTurns, threadTurnAccepted, threadIntentDetail, threadIntentStatus, type RemoteTurn } from '../../src/services/threadTurnPresentation';
import { createThreadSendBinding, readThreadLedger, readLatestThreadTimeline, subscribeVoiceTransport, usePentacleStreamSelectorWhen, useThreadLaneInventoryCurrent, voiceTransportSnapshot } from '../../src/services/pentacleStream';
import type { ThreadIntentEntry, ThreadOutboxIntent } from '../../src/services/outboxStore';
import type { ThreadReadStatus } from '../../src/services/threadSendCoordinator';

type Binding = Awaited<ReturnType<typeof createThreadSendBinding>>;
type StampedShow = { show: ThreadShow; socketGeneration: number; scopeGeneration: number };
const activeIntents = (entries: readonly ThreadIntentEntry[]) => {
  const retired = new Set(entries.flatMap((entry) => entry.intent.retryOf ? [JSON.stringify([entry.intent.threadId, entry.intent.retryOf])] : []));
  return entries.filter((entry) => !retired.has(JSON.stringify([entry.intent.threadId, entry.intent.requestId])));
};
const resumable = (entry: ThreadIntentEntry) => (!entry.transportStarted && !entry.refusalCode)
  || (entry.intent.protocol === 'composite_v2' && !!entry.refusalCode);
const newId = () => `thread-${uuid.v4()}`;
const NO_OVERVIEWS: readonly ThreadOverview[] = [];
const ATTENTION_REFRESH_LIMIT = 60_000;
type ListAuthority = { generation: number; denied: Map<string, number>; timer?: ReturnType<typeof setTimeout> };
const threadViewScope = ({ scopeGeneration, serverIdentity, credentialId, authNeeded }: ReturnType<typeof voiceTransportSnapshot>) =>
  JSON.stringify([scopeGeneration, serverIdentity, credentialId, authNeeded]);

function ThreadsScreen({ initialThreadId, onLeaveLink }: { initialThreadId?: string; onLeaveLink?: () => void }) {
  const focused = useIsFocused();
  const { palette } = useActiveTheme();
  const transport = useSyncExternalStore(subscribeVoiceTransport, voiceTransportSnapshot, voiceTransportSnapshot);
  const accountScope = transport.ready && transport.credentialId && transport.serverIdentity
    ? voiceScopeHash({serverIdentity: transport.serverIdentity, credentialId: transport.credentialId}) : undefined;
  const protectedHome = usePentacleStreamSelectorWhen(focused, state => state.sessions.some(
    session => session.stream_id === ASSISTANT_STREAM_ID && session.capabilities?.protected_home_v1 === true));
  const stamp = `${transport.scopeGeneration}:${transport.socketGeneration}:${protectedHome === true}`;
  const authScope = threadViewScope(transport);
  const protection = useRef({ authScope, enabled: protectedHome === true });
  if (transport.ready || protection.current.authScope !== authScope)
    protection.current = { authScope, enabled: protectedHome === true };
  const viewScope = JSON.stringify([authScope, protection.current.enabled]);
  const returnToReview = useMemo(() => ({}), [viewScope]);
  const listPosition = useMemo(createThreadListPosition, [viewScope]);
  const currentStamp = useRef(stamp);
  currentStamp.current = stamp;
  const inventory = usePentacleStreamSelectorWhen(focused, (state) => state.workLanes ?? null);
  const inventoryCurrent = useThreadLaneInventoryCurrent() && focused && transport.ready;
  const filingReads = useMemo(() => new ThreadFilingReads(), [viewScope, stamp]);
  // Focus or readiness changes retire outstanding reads without lowering the
  // sequence bound for a thread on the same authorized connection.
  const readBoundary = useMemo(() => Symbol('thread reads'), [viewScope, stamp, focused, transport.ready]);
  const filingVersion = useSyncExternalStore(filingReads.subscribe, filingReads.snapshot, filingReads.snapshot);
  const currentReadBoundary = useRef(readBoundary);
  currentReadBoundary.current = readBoundary;
  const listAuthority = useMemo<ListAuthority>(() => ({ generation: 0, denied: new Map() }), [readBoundary]);
  const [threadList, setThreadList] = useState<{ boundary: symbol; version: number; filtered: boolean; attentionFresh: boolean; rows: readonly ThreadOverview[] } | null>(null);
  const currentList = threadList?.boundary === readBoundary ? threadList : null;
  const overviews = useMemo(() => currentList?.attentionFresh ? currentList.rows : currentList?.rows.map(({ waiting: _waiting, ...row }) => row) ?? NO_OVERVIEWS, [currentList]);
  const [opening, setOpening] = useState<{stamp: string; enabled: boolean; media: boolean; spawn: boolean} | null>(null);
  // The picker unmounts during reconnect. Keep an uncertain launch only for the same operator scope.
  const intent = useMemo(createSpawnIntentKeeper, [transport.scopeGeneration]);
  // Back changes the destination, but the receipt still guards a manual reopen in this scope.
  const [{ entry, receipt }, setNavigation] = useState<{
    entry: 'link' | 'list' | { scope: number; id: string };
    receipt?: { scope: number; id: string; chat: ThreadLead };
  }>({ entry: initialThreadId ? 'link' : 'list' });
  const launch = receipt?.scope === transport.scopeGeneration ? receipt : undefined;
  // Keep the destination across a socket replacement, never the prior read authority.
  const linkScope = useRef(transport.scopeGeneration);
  const entryId = entry === 'link' ? initialThreadId
    : entry !== 'list' && entry.scope === transport.scopeGeneration ? entry.id : undefined;
  const [listVersion, setListVersion] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const staging = useStagedAttachments(accountScope && selected
    ? JSON.stringify(['thread-reply', accountScope, selected]) : undefined);
  const [choices, setChoices] = useState(() => new Map<string, ClosedDecision>());
  const selectedRef = useRef<string | null>(null);
  const showRef = useRef<StampedShow | null>(null);
  const [, setShowVersion] = useState(0);
  const bindingRef = useRef<Binding | null>(null);
  const [binding, setBinding] = useState<Binding | null>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const [savedMedia, setSavedMedia] = useState<ThreadMedia>();
  const draftRevisions = useRef<Record<string, string>>({});
  const destinationRevision = useRef(0);
  const uploadRevision = () => selected
    ? `${destinationRevision.current}:${draftRevisions.current[selected] ?? ''}` : undefined;
  // The send callback or a concurrent refresh can observe the same durable clear.
  // Only the matching thread, binding and revision can retire the mounted input.
  const pendingInput = useRef<{ binding: Binding; id: string; revision: string; retire: () => void } | null>(null);
  const retireInput = useCallback((binding: Binding, id: string, revision: string) => {
    const pending = pendingInput.current;
    if (pending?.binding !== binding || pending.id !== id || pending.revision !== revision) return;
    pendingInput.current = null;
    pending.retire();
  }, []);
  const draftResumeIds = useRef<Record<string, string>>({});
  const [intents, setIntents] = useState<readonly ThreadIntentEntry[]>([]);
  const [localProjectionPending, setLocalProjectionPending] = useState(false);
  const [remote, setRemote] = useState<RemoteTurn[]>([]);
  const scanning = useRef<Binding | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const sendToken = useRef(0);
  const selection = useRef(0);
  const lookupOffset = useRef(0);
  const statusInFlight = useRef(new Set<string>());
  const appliedScope = useRef('');
  const [submitting, setSubmitting] = useState<readonly { requestId: string; token: number }[]>([]);
  const [error, setError] = useState('');
  const [retryProofs, setRetryProofs] = useState<Readonly<Record<string, ThreadReadStatus>>>({});
  const reload = useCallback(() => setListVersion(v => v + 1), []);
  const retireListThread = useCallback((id: string) => {
    if (currentReadBoundary.current !== readBoundary) return;
    // A list already requested when this refusal arrived cannot restore it.
    listAuthority.denied.set(id, listAuthority.generation);
    setThreadList(previous => previous?.boundary === readBoundary
      ? { ...previous, rows: previous.rows.filter(row => row.thread_id !== id) } : previous);
  }, [readBoundary, listAuthority]);
  useEffect(() => () => { clearTimeout(listAuthority.timer); }, [listAuthority]);
  const refreshOverview = useCallback(async () => {
    if (!focused || !transport.ready) return;
    const generation = ++listAuthority.generation;
    const token = filingReads.beginList();
    const boundaryCurrent = () => {
      const now = voiceTransportSnapshot();
      return currentReadBoundary.current === readBoundary && currentStamp.current === stamp
        && now.ready && now.socketGeneration === transport.socketGeneration && threadViewScope(now) === authScope;
    };
    const current = () => boundaryCurrent() && listAuthority.generation === generation;
    const stopTimer = () => { clearTimeout(listAuthority.timer); listAuthority.timer = undefined; };
    if (listAuthority.timer === undefined) listAuthority.timer = setTimeout(() => {
      listAuthority.timer = undefined;
      if (boundaryCurrent()) setThreadList(previous => previous?.boundary === readBoundary && previous.attentionFresh
        ? { ...previous, attentionFresh: false } : previous);
    }, ATTENTION_REFRESH_LIMIT);
    try {
      const raw = await readThreadLedger(threadBrowseRequest(), newId());
      if (!current()) return;
      const result = decodeThreadList(raw);
      if (!result) throw new Error('Invalid thread list');
      const rows = result.threads.filter(row => (listAuthority.denied.get(row.thread_id) ?? -1) < generation);
      if (!filingReads.acceptList(token, rows)) return;
      // Only a read issued after a denial can establish authority for that row.
      for (const [id, deniedAt] of listAuthority.denied) if (deniedAt < generation) listAuthority.denied.delete(id);
      stopTimer();
      setOpening({ stamp, spawn: (raw as {chat_spawn?: boolean}).chat_spawn === true, media: supportsThreadMedia(raw), enabled: (raw as {start_protocol?: string}).start_protocol === 'composite_v2' });
      setThreadList({ boundary: readBoundary, version: listVersion, rows, attentionFresh: true,
        filtered: 'view' in result && result.view === 'open_attention' });
      setError(previous => previous === 'Threads unavailable' ? '' : previous);
    } catch (error) {
      if (!boundaryCurrent()) return;
      // A refusal on this account/socket invalidates even another outstanding browse.
      if (threadReadAccessDenied(error) || error instanceof Error && error.message === 'Invalid thread list') {
        listAuthority.generation += 1;
        stopTimer();
        filingReads.failList(filingReads.beginList());
        setOpening(null);
        setThreadList(null);
        setError('Threads unavailable');
        throw error;
      }
      if (!current()) return;
      // Transport or service interruption retains the confirmed facts. The timer
      // retires attention only if a new authorized page has not arrived in time.
      filingReads.failList(token);
      throw error;
    }
  }, [focused, transport.ready, transport.socketGeneration, authScope, filingReads, readBoundary, stamp, listVersion, listAuthority]);
  const refreshOverviewRef = useRef(refreshOverview);
  refreshOverviewRef.current = refreshOverview;
  useEffect(() => {
    let active = true;
    setOpening(null);
    if (appliedScope.current !== viewScope || !focused) {
      selectedRef.current = null;
      setSelected(null);
      setIntents([]);
      setLocalProjectionPending(false);
      setRemote([]);
    }
    appliedScope.current = viewScope;
    showRef.current = null; bindingRef.current = null; busyRef.current = false;
    pendingInput.current = null; draftRevisions.current = {}; draftResumeIds.current = {}; statusInFlight.current.clear(); selection.current++; lookupOffset.current = 0; sendToken.current += 1;
    setChoices(new Map()); setBinding(null); setSavedMedia(undefined); setDrafts({}); setThreadList(previous => previous?.boundary === readBoundary ? previous : null); setBusy(false); setError(''); setRetryProofs({});
    if (focused && transport.ready) void refreshOverview().catch(() => { if (active && (!selectedRef.current || launch?.id === entryId)) setError('Threads unavailable'); });
    return () => { active = false; showRef.current = null; bindingRef.current = null; };
  }, [focused, stamp, transport.ready, listVersion, viewScope, refreshOverview]);
  const listCurrent = threadList?.boundary === readBoundary && threadList.version === listVersion;
  const filtered = currentList?.filtered === true;
  const readerContext = useRef({ viewScope, launch, filtered, overviews });
  readerContext.current = { viewScope, launch, filtered, overviews };
  // A socket replacement retires reads, but the same operator can keep reading
  // the last verified ledger window while the new socket proves access again.
  const reader = useMemo<FixtureThreadReader>(() => {
    const scopeGuard = (selectedRead = false) => {
      const socketGeneration = voiceTransportSnapshot().socketGeneration;
      const started = currentStamp.current;
      const boundary = currentReadBoundary.current;
      const destination = selection.current;
      return () => {
        const now = voiceTransportSnapshot();
        return currentStamp.current === started && (!selectedRead || currentReadBoundary.current === boundary && selection.current === destination)
          && readerContext.current.viewScope === viewScope
          && threadViewScope(now) === authScope && now.ready && now.socketGeneration === socketGeneration;
      };
    };
    const scopedRead = async <T,>(request: () => Promise<T>, selectedRead = false) => {
      const valid = scopeGuard(selectedRead);
      if (!valid()) throw new Error('Thread authorization changed');
      try {
        return await request();
      } finally {
        if (!valid()) throw new Error('Thread authorization changed');
      }
    };
    const read = (payload: Record<string, unknown>, requestId = newId(), selectedRead = false) =>
      scopedRead(() => readThreadLedger(payload, requestId), selectedRead);
    // The same configured, authenticated tailnet origin used by the Design
    // library. Never derive an origin or send credentials from a question card.
    const designRead = async (path: string) => {
      const valid = scopeGuard(true);
      if (!valid()) throw new Error('Thread authorization changed');
      const origin = hostedDashboardOrigin(getHostedDashboardPolicy()).origin;
      const response = await fetch(origin + path, { redirect: 'error' });
      if (!response.ok || (response.url && response.url !== origin + path)) throw new Error('Design unavailable');
      const value: unknown = await response.json();
      if (!valid() || hostedDashboardOrigin(getHostedDashboardPolicy()).origin !== origin) throw new Error('Thread authorization changed');
      return { origin, value };
    };
    return {
      get launch() { return readerContext.current.launch; },
      get filtered() { return readerContext.current.filtered; },
      show: async id => {
        const context = readerContext.current;
        const row = context.overviews.find(item => item.thread_id === id);
        if (context.filtered && row && (row.merged_into !== null || row.canonical_thread_id !== id || row.state === 'unregistered'))
          throw new Error('Thread unavailable');
        return read(threadShowRequest(id));
      },
      timeline: (id, cursor) => read(threadTimelineRequest(id, cursor)),
      milestones: async (id, cursor) => {
        const requestId = newId();
        const page = decodeSelectedTimeline(await read(threadMilestoneRequest(id, cursor), requestId, true), id, requestId, cursor);
        if (!page) throw new Error('Milestones unavailable');
        return page;
      },
      anchor: async (id, key) => {
        const requestId = newId();
        return decodeExactThreadSource(await read(threadSourceRequest(id, key), requestId, true), id, requestId, key);
      },
      questions: async threadId => {
        const requestId = newId();
        const list = decodeOpenThreadQuestions(await read({ type: 'prompt.list', open: true }, requestId, true), requestId, threadId);
        if (!list) throw new Error('Questions unavailable');
        const matches = await Promise.all(list.map(async link => {
          const id = newId();
          const status = await read({type: 'prompt.status', question_id: link.questionId}, id, true).catch(() => null);
          return matchesThreadQuestion(status, id, link) ? [link] : [];
        }));
        return matches.flat();
      },
      catalog: async () => catalogRevisions((await designRead('/api/designs')).value),
      review: async (id, link, stillSelected) => {
        const valid = scopeGuard(true);
        const requestId = newId();
        const card = decodeReviewCard(await read({ type: 'prompt.status', question_id: link.questionId }, requestId, true), requestId, id, link);
        if (!card || !valid() || !stillSelected()) return null;
        const { origin, value } = await designRead(`/api/designs/${link.projectId}/${link.revisionId}`);
        return valid() && stillSelected() ? retainedReview(value, origin, link, card) : null;
      },
      status: async (id, decisions, before) => {
        const requestId = newId();
        const page = decodeThreadStatus(await read(threadStatusRequest(id, decisions, before), requestId, true), id, requestId, decisions, before);
        if (!page) throw new Error('Status unavailable');
        return page;
      },
      refreshOverview: () => { void refreshOverviewRef.current().catch(() => {}); },
      latest: id => scopedRead(() => readLatestThreadTimeline(id, newId())),
    };
  }, [authScope, viewScope]);
  // Posting a closed reply can target a parked thread outside the browse view.
  // The full inventory belongs only to this authorized show and never feeds the main list.
  const target = showRef.current;
  const closed = selected && closedRevision(target?.show ?? null, selected);
  const [inventoryRead, setInventoryRead] = useState<{ target: StampedShow; rows: readonly ThreadOverview[] }>();
  useEffect(() => {
    if (!filtered || !closed || !target || !focused || !transport.ready) return;
    let active = true;
    void readThreadLedger(threadListRequest(), newId()).then(raw => {
      if (!active || showRef.current !== target || currentStamp.current !== stamp) return;
      const full = decodeThreadList(raw);
      if (full && !('view' in full && full.view === 'open_attention'))
        setInventoryRead({ target, rows: full.threads });
    }).catch(() => { /* Keep only the decisions that need no destination inventory. */ });
    return () => { active = false; };
  }, [filtered, closed, target, focused, transport.ready, stamp]);
  const candidates = !filtered ? overviews : inventoryRead && inventoryRead.target === target ? inventoryRead.rows : NO_OVERVIEWS;
  const destinations = candidates.filter(row => row.thread_id !== selected && row.canonical_thread_id === row.thread_id
    && row.merged_into === null && (row.state === 'open' || row.state === 'parked'));
  const savedChoice = selected ? choices.get(selected) : undefined;
  const choice = savedChoice?.route === 'existing' && !destinations.some(row => row.thread_id === savedChoice.destination_id)
    ? undefined : savedChoice;
  const threads = useMemo(() => threadOverviewViews(overviews, inventory, inventoryCurrent, thread =>
    threadLaneDecoration(filingReads.filing(thread.thread_id, 'list'), inventory, inventoryCurrent, palette.muted), filtered),
  [overviews, inventory, inventoryCurrent, palette.muted, filingReads, filingVersion, filtered]);
  const openCreated = (id: string, chat: ThreadLead) => {
    onLeaveLink?.();
    const created = { scope: transport.scopeGeneration, id, chat };
    setNavigation({ entry: created, receipt: created });
    reload();
  };
  const select = useCallback((id: string | null) => {
    setNavigation(previous => previous.entry === 'link' && id && id === initialThreadId
      ? previous : { ...previous, entry: id ? { scope: transport.scopeGeneration, id } : 'list' });
    if (!id || id !== initialThreadId) onLeaveLink?.();
    selectedRef.current = id; setSelected(id); setLocalProjectionPending(!!id); showRef.current = null; bindingRef.current = null; busyRef.current = false;
    pendingInput.current = null; draftRevisions.current = {}; draftResumeIds.current = {}; statusInFlight.current.clear(); selection.current++; lookupOffset.current = 0; sendToken.current += 1;
    setBusy(false); setBinding(null); setDrafts({}); setSavedMedia(undefined); setIntents([]); setRemote([]); setError(''); setRetryProofs({});
  }, [initialThreadId, onLeaveLink, transport.scopeGeneration]);
  const updateIntents = useCallback((current: Binding, id: string) => {
    if (bindingRef.current !== current || !current.isCurrent() || selectedRef.current !== id) return;
    const state = current.snapshot();
    if (!state) return;
    const local = state.threadIntents.filter((entry) => entry.intent.threadId === id);
    setIntents(previous => previous.length === local.length && previous.every((entry, index) => entry === local[index])
      ? previous : local);
    if (!local.some((entry) => entry.transportStarted && !entry.refusalCode && !entry.state)) {
      setError((previous) => previous === 'Delivery unresolved' ? '' : previous);
    }
  }, []);
  // Background voice delivery commits through the same outbox. Observe its
  // durable receipt before the retained audio row is removed.
  useEffect(() => {
    if (!binding || !selected) return;
    const refresh = () => updateIntents(binding, selected);
    refresh();
    return binding.subscribe?.(refresh);
  }, [binding, selected, updateIntents]);
  const readPending = useCallback(async (current: Binding, id: string) => {
    if (scanning.current === current || showRef.current?.show.pending_protocol !== 'composite_v2') return;
    scanning.current = current;
    try {
      const { items, complete } = await current.coordinator.pending(id);
      if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id || showRef.current?.show.pending_protocol !== 'composite_v2') return;
      const local = new Set(current.snapshot()?.threadIntents.map((entry) => entry.intent.requestId));
      setRemote((previous) => mergeRemoteTurns(previous, local, items, complete));
      updateIntents(current, id);
    } catch { /* A failed or malformed read cannot settle an outstanding request. */ }
    finally { if (scanning.current === current) scanning.current = null; }
  }, [updateIntents]);
  const reconcile = useCallback(async (current: Binding, id: string) => {
    const state = current.snapshot();
    if (!state || bindingRef.current !== current || selectedRef.current !== id) return;
    void readPending(current, id);
    for (const entry of state.threadIntents.filter((item) => item.intent.threadId === id && item.intent.draftRevision && !item.refusalCode)) {
      const revision = entry.intent.draftRevision!;
      if (entry.intent.protocol === 'composite_v2' && state.threadDraftRevisions[id] !== revision) continue;
      const cleared = await current.clearDraftIfRevision(revision);
      if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id) return;
      if (cleared && draftRevisions.current[id] === revision) {
        const updated = current.snapshot();
        setSavedMedia(updated?.threadDraftMedia?.[id]);
        if (!updated?.threadDrafts[id]) retireInput(current, id, revision);
        draftRevisions.current[id] = updated?.threadDraftRevisions?.[id] ?? newId();
        setDrafts((old) => ({ ...old, [id]: updated?.threadDrafts[id] ?? '' }));
      }
    }
    const pending = activeIntents(state.threadIntents).filter((entry) => (!isThreadVoiceRequestId(entry.intent.requestId) || !!entry.state) && entry.intent.threadId === id && entry.transportStarted && !entry.refusalCode && (entry.intent.protocol === 'composite_v2'
      ? showRef.current?.show.pending_protocol === 'composite_v2' && (!entry.state || entry.state === 'saved')
      : !entry.state || entry.state === 'admitted' || entry.state === 'delivered' || entry.state === 'not_delivered'));
    // A large restored outbox must not generate an unbounded status sweep.
    const records = pending.filter((item) => item.intent.protocol === 'composite_v2');
    const checks = pending.filter((item) => item.intent.protocol !== 'composite_v2');
    for (let i = 0; i < Math.min(8, records.length); i++) {
      checks.push(records[lookupOffset.current++ % records.length]);
    }
    for (const entry of checks) {
      if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id) return;
      if (!activeIntents(current.snapshot()?.threadIntents ?? []).some((item) => item.intent.requestId === entry.intent.requestId && item.intent.threadId === id)) continue;
      const key = entry.intent.requestId;
      if (statusInFlight.current.has(key)) continue;
      statusInFlight.current.add(key);
      try {
        const status = entry.intent.protocol === 'composite_v2'
          ? await current.coordinator.recover(entry.intent) : await current.coordinator.status(entry.intent);
        if (status.state === 'not_delivered' && current.isCurrent() && bindingRef.current === current && selectedRef.current === id) setRetryProofs((old) => ({ ...old, [key]: status }));
      } catch { /* Keep the durable intent for the next refresh. */ }
      finally { statusInFlight.current.delete(key); }
      updateIntents(current, id);
    }
    updateIntents(current, id);
  }, [updateIntents, readPending, retireInput]);
  const onShow = useCallback((id: string, show: ThreadShow | null) => {
    // A refused Chat binding must never fall back to a writable ledger composer.
    if (selectedRef.current !== id || show?.chat || launch?.id === id) return;
    if (!show) { select(id); return; }
    const current = voiceTransportSnapshot();
    if (!current.ready) { showRef.current = null; setBinding(null); return; }
    const target = { show, socketGeneration: current.socketGeneration, scopeGeneration: current.scopeGeneration };
    showRef.current = target;
    if (show?.pending_protocol !== 'composite_v2') setRemote([]);
    setShowVersion((version) => version + 1);
    if (bindingRef.current?.isCurrent()) return;
    let attempt: Binding | undefined;
    const generation = selection.current;
    void createThreadSendBinding(() => selection.current === generation ? showRef.current : null, id).then(async (next) => {
      attempt = next;
      if (selection.current !== generation || selectedRef.current !== id || showRef.current !== target || !next.isCurrent()) return;
      bindingRef.current = next;
      let state = next.snapshot(); if (!state) return;
      // Intent persistence precedes dispatch. Recover that exact submitted revision even if no socket write happened.
      for (const entry of state.threadIntents.filter((item) => item.intent.threadId === id && item.intent.draftRevision)) {
        const revision = entry.intent.draftRevision!;
        if (entry.intent.protocol !== 'composite_v2' || state.threadDraftRevisions[id] === revision) {
          await next.clearDraftIfRevision(revision);
        } else if (entry.refusalCode && state.threadDraftRevisions[id] === `cleared-${revision}`) {
          await next.restoreDraft(entry.intent.requestId, revision, true);
        } else continue;
        if (!next.isCurrent() || bindingRef.current !== next || selectedRef.current !== id) return;
      }
      state = next.snapshot(); if (!state) return;
      const text = state.threadDrafts[id] ?? '';
      let revision = state.threadDraftRevisions?.[id];
      if (text && !revision) { revision = newId(); await next.setDraft(text, revision); }
      if (!next.isCurrent() || bindingRef.current !== next || selectedRef.current !== id) return;
      if (revision) draftRevisions.current[id] = revision;
      if (state.threadDraftResumeIds?.[id]) draftResumeIds.current[id] = state.threadDraftResumeIds[id];
      setSavedMedia(state.threadDraftMedia?.[id]);
      setDrafts({ [id]: text });
      setBinding(next);
      setIntents(state.threadIntents.filter((entry) => entry.intent.threadId === id));
      setLocalProjectionPending(false);
      await reconcile(next, id);
    }).catch(() => {
      if (selection.current === generation && selectedRef.current === id && (!bindingRef.current || bindingRef.current === attempt)) {
        bindingRef.current = null; setBinding(null); setError('Thread unavailable');
      }
    }).finally(() => {
      // A failed write binding leaves the authorized ledger readable. A stale
      // binding must never release the loading state of a newer selection.
      if (selection.current === generation && selectedRef.current === id && showRef.current === target) setLocalProjectionPending(false);
    });
  }, [select, reconcile, launch]);
  const edit = useCallback((id: string, text: string, images = savedMedia?.attachments) => {
    const current = bindingRef.current;
    if (!current?.isCurrent() || selectedRef.current !== id) return;
    pendingInput.current = null;
    const revision = newId(); draftRevisions.current[id] = revision; delete draftResumeIds.current[id];
    setDrafts((old) => ({ ...old, [id]: text }));
    const media = images?.length ? threadMedia({attachments: images}) : undefined;
    setSavedMedia(media);
    void current.setDraft(text, revision, media).then(() => { if (bindingRef.current === current) setError((prior) => prior === 'Draft could not be saved' ? '' : prior); }).catch(() => { if (bindingRef.current === current) setError('Draft could not be saved'); });
  }, [savedMedia]);
  const failedSend = useCallback(async (current: Binding, intent: ThreadOutboxIntent, failure: unknown) => {
    if (bindingRef.current !== current || !current.isCurrent()) return;
    const id = intent.threadId, revision = intent.draftRevision;
    const snapshot = current.snapshot();
    const entry = snapshot?.threadIntents.find((item) => item.intent.requestId === intent.requestId);
    if (entry?.intent.protocol === 'composite_v2') {
      if (entry.state) return; // A pending read or status already confirmed this request.
      if (revision && entry.refusalCode) {
        const previous = draftRevisions.current[id];
        const restored = await current.restoreDraft(intent.requestId, revision, true).catch(() => false);
        if (!current.isCurrent() || bindingRef.current !== current) return;
        if (restored && draftRevisions.current[id] === previous) {
          draftRevisions.current[id] = revision;
          draftResumeIds.current[id] = intent.requestId;
          setSavedMedia(current.snapshot()?.threadDraftMedia?.[id]);
          setDrafts((old) => ({ ...old, [id]: intent.input }));
        }
      } else if (revision && draftRevisions.current[id] === revision && snapshot?.threadDraftRevisions[id] === `cleared-${revision}`) {
        // The intent was durable and consumed the draft, but the transport claim failed.
        retireInput(current, id, revision);
        draftRevisions.current[id] = snapshot.threadDraftRevisions[id];
        setSavedMedia(undefined);
        setDrafts((old) => ({ ...old, [id]: '' }));
      }
    }
    const notSent = (failure as { definitive?: boolean })?.definitive || !entry || !entry.transportStarted || !!entry.refusalCode;
    setError(notSent ? 'Message was not sent' : 'Delivery unresolved');
  }, [retireInput]);
  const send = useCallback((id: string, text: string, onConsumed?: () => void, media?: ThreadMedia) => {
    const current = bindingRef.current, target = showRef.current;
    if (busyRef.current || !current?.isCurrent() || selectedRef.current !== id || !target || (!text.trim() && !media?.attachments?.length)) return;
    const closed = closedRevision(target.show, id);
    if (closed && choice?.expected_revision !== closed) return;
    const record = !!closed || canWriteThreadRecord(target.show, id, true);
    if (!record && !hasThreadAppendTarget(target.show, id, true)) return;
    if (media && (!record || !supportsThreadMedia(target.show))) { setError('Thread media unavailable'); return; }
    const input = threadPhotoInput(text, media);
    const revision = draftRevisions.current[id] ?? newId(); draftRevisions.current[id] = revision;
    const resumedId = draftResumeIds.current[id];
    const prior = resumedId ? current.snapshot()?.threadIntents.find((entry) => entry.intent.requestId === resumedId && entry.intent.threadId === id && resumable(entry) && entry.intent.input === input) : undefined;
    // Editing a restored photo selection starts a different request.
    const resumed = prior && JSON.stringify(threadMedia(prior.intent)) === JSON.stringify(media ?? {}) ? prior : undefined;
    const retryTarget = resumed?.refusalCode && record
      ? {...resumed.intent, closedDecision: closed ? choice : undefined} : resumed?.intent;
    if ((resumedId && !prior) || (retryTarget && !threadTargetMatches(retryTarget, target.show, true))) {
      setError('Original message is unavailable');
      return;
    }
    const intent: ThreadOutboxIntent = resumed?.intent ?? {
      threadId: id, requestId: newId(), input, draftRevision: revision, ...media,
      ...(closed && choice ? {closedDecision: choice} : {}),
      ...(record ? { protocol: 'composite_v2' as const } : { expectedLead: { ...target.show.append_target! } }),
    };
    pendingInput.current = onConsumed ? { binding: current, id, revision, retire: onConsumed } : null;
    const token = ++sendToken.current;
    busyRef.current = true; setBusy(true); setError('');
    setSubmitting(previous => [...previous, { requestId: intent.requestId, token }]);
    void (async () => {
      if (resumed) {
        return current.coordinator.resumeUnstarted(resumed.intent, () => {
          updateIntents(current, id);
          if (sendToken.current === token) { busyRef.current = false; setBusy(false); }
        }, async () => {
          if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id || draftRevisions.current[id] !== revision || draftResumeIds.current[id] !== resumed.intent.requestId) return false;
          const cleared = await current.consumeResumedDraft(resumed.intent.requestId, revision);
          if (!cleared || !current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id) return false;
          if (draftRevisions.current[id] === revision && draftResumeIds.current[id] === resumed.intent.requestId) {
            const snapshot = current.snapshot();
            setSavedMedia(snapshot?.threadDraftMedia?.[id]);
            if (!snapshot?.threadDrafts[id]) retireInput(current, id, revision);
            draftRevisions.current[id] = snapshot?.threadDraftRevisions?.[id] ?? newId(); delete draftResumeIds.current[id];
            setDrafts((old) => ({ ...old, [id]: snapshot?.threadDrafts[id] ?? '' }));
          }
          return true;
        }, ...(closed && choice ? [choice] as const : []));
      }
      if (media) {
        delete draftResumeIds.current[id];
        if (media.voice) {
          setSavedMedia(media);
          setDrafts(old => ({ ...old, [id]: text }));
        }
      }
      // The intent owns newly uploaded photos. Keep the original draft text and
      // saved media until its revision is consumed by the durable send.
      await current.setDraft(text, revision, media?.attachments ? savedMedia : media);
      if (!current.isCurrent() || bindingRef.current !== current) throw new Error('Thread authorization changed');
      const onPrepared = () => {
        if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id) return;
        const snapshot = current.snapshot();
        if (snapshot && draftRevisions.current[id] === revision && snapshot.threadDraftRevisions?.[id] !== revision) {
          setSavedMedia(snapshot.threadDraftMedia?.[id]);
          if (!snapshot.threadDrafts[id]) retireInput(current, id, revision);
          draftRevisions.current[id] = snapshot.threadDraftRevisions?.[id] ?? newId();
          setDrafts((old) => ({ ...old, [id]: snapshot.threadDrafts[id] ?? '' }));
        }
        updateIntents(current, id);
        if (sendToken.current === token) { busyRef.current = false; setBusy(false); }
      };
      if (media?.attachments) {
        return current.coordinator.send(intent, onPrepared, () => consumeStagedAttachments(staging));
      }
      return current.coordinator.send(intent, onPrepared);
    })().catch((failure) => failedSend(current, intent, failure)).finally(() => {
      setSubmitting(previous => previous.filter(send => send.token !== token));
      if (bindingRef.current !== current || !current.isCurrent()) return;
      updateIntents(current, id);
      if (sendToken.current === token) { busyRef.current = false; setBusy(false); }
    });
    if (choice) setChoices(previous => {
      const next = new Map(previous);
      next.delete(id);
      return next;
    });
  }, [updateIntents, failedSend, choice, retireInput, savedMedia, staging]);
  const checkStatus = useCallback((entry: ThreadIntentEntry) => {
    const current = bindingRef.current, id = selectedRef.current;
    if (!current?.isCurrent() || !id || entry.intent.threadId !== id || statusInFlight.current.has(entry.intent.requestId) || !activeIntents(current.snapshot()?.threadIntents ?? []).some((item) => item.intent.threadId === id && item.intent.requestId === entry.intent.requestId)) return;
    statusInFlight.current.add(entry.intent.requestId);
    void current.coordinator.status(entry.intent).then((status) => {
      if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id) return;
      if (entry.intent.protocol !== 'composite_v2') setRetryProofs((old) => ({ ...old, [entry.intent.requestId]: status }));
    }).catch(() => { if (bindingRef.current === current) setError('Delivery unresolved'); }).finally(() => {
      statusInFlight.current.delete(entry.intent.requestId); updateIntents(current, id);
    });
  }, [updateIntents]);
  const retry = useCallback((entry: ThreadIntentEntry) => {
    const current = bindingRef.current, id = selectedRef.current, proof = retryProofs[entry.intent.requestId];
    if (entry.intent.protocol === 'composite_v2') {
      const key = entry.intent.requestId;
      if (!current?.isCurrent() || id !== entry.intent.threadId || entry.transportStarted || statusInFlight.current.has(key)) return;
      statusInFlight.current.add(key); setError('');
      void current.coordinator.resumeUnstarted(entry.intent, () => updateIntents(current, id))
        .catch((failure) => failedSend(current, entry.intent, failure))
        .finally(() => { statusInFlight.current.delete(key); updateIntents(current, id); });
      return;
    }
    if (!current?.isCurrent() || !id || !proof || proof.state !== 'not_delivered' || statusInFlight.current.has(entry.intent.requestId) || !activeIntents(current.snapshot()?.threadIntents ?? []).some((item) => item.intent.threadId === id && item.intent.requestId === entry.intent.requestId)) return;
    statusInFlight.current.add(entry.intent.requestId);
    setRetryProofs((old) => { const next = { ...old }; delete next[entry.intent.requestId]; return next; });
    void current.coordinator.retry(entry.intent, newId(), proof, () => updateIntents(current, id)).catch(() => { if (bindingRef.current === current) setError('Retry could not be confirmed'); }).finally(() => {
      statusInFlight.current.delete(entry.intent.requestId); updateIntents(current, id);
    });
  }, [retryProofs, updateIntents, failedSend]);
  const resume = useCallback((entry: ThreadIntentEntry) => {
    const current = bindingRef.current, id = selectedRef.current;
    if (!current?.isCurrent() || !id || !resumable(entry) || statusInFlight.current.has(entry.intent.requestId) || !activeIntents(current.snapshot()?.threadIntents ?? []).some((item) => item.intent.threadId === id && item.intent.requestId === entry.intent.requestId)) return;
    statusInFlight.current.add(entry.intent.requestId);
    const previousRevision = draftRevisions.current[id];
    const revision = entry.intent.protocol === 'composite_v2' ? entry.intent.draftRevision ?? newId() : newId();
    void current.restoreDraft(entry.intent.requestId, revision).then((restored) => {
      if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id) return;
      if (!restored) { setError('A newer draft is already in the composer'); return; }
      if (draftRevisions.current[id] !== previousRevision) return;
      const state = current.snapshot(); if (!state) return;
      draftRevisions.current[id] = state.threadDraftRevisions?.[id] ?? revision;
      draftResumeIds.current[id] = entry.intent.requestId;
      setSavedMedia(state.threadDraftMedia?.[id]);
      setDrafts((old) => ({ ...old, [id]: state.threadDrafts[id] ?? '' }));
      setError('');
    }).catch(() => { if (bindingRef.current === current) setError('Draft could not be restored'); }).finally(() => {
      statusInFlight.current.delete(entry.intent.requestId); updateIntents(current, id);
    });
  }, [updateIntents]);
  const refresh = useCallback((id: string) => {
    if (selectedRef.current !== id) return;
    const current = bindingRef.current;
    if (current?.isCurrent()) void reconcile(current, id);
    else if (showRef.current) onShow(id, showRef.current.show);
  }, [onShow, reconcile]);
  const targetMatches = (entry: ThreadIntentEntry) => !!binding?.isCurrent() && selected === entry.intent.threadId
    && threadTargetMatches(entry.intent, showRef.current?.show ?? null, true);
  const resumedId = selected ? draftResumeIds.current[selected] : undefined;
  const submittedRevision = !resumedId && !!selected && !!draftRevisions.current[selected] && intents.some((entry) => entry.intent.draftRevision === draftRevisions.current[selected]);
  const resumedEntry = resumedId ? intents.find((entry) => entry.intent.requestId === resumedId && resumable(entry)) : undefined;
  const recordEnabled = !!selected && (canWriteThreadRecord(showRef.current?.show ?? null, selected, !!binding?.isCurrent())
    || !!closed && choice?.expected_revision === closed);
  const resumedTargetReady = !resumedId || (!!resumedEntry && (resumedEntry.refusalCode
    && resumedEntry.intent.protocol === 'composite_v2' ? recordEnabled : targetMatches(resumedEntry)));
  const canSend = !!binding?.isCurrent() && !!selected && !!showRef.current
    && (recordEnabled || hasThreadAppendTarget(showRef.current.show, selected, true))
    && !submittedRevision && resumedTargetReady && error !== 'Draft could not be saved';
  const active = useMemo(() => new Set(activeIntents(intents)), [intents]);
  const threadTitle = showRef.current?.show.title ?? overviews.find((item) => item.thread_id === selected)?.title ?? 'Thread';
  if (!focused || transport.authNeeded || (!transport.ready && !(appliedScope.current === viewScope && selected)))
    return <View style={{ flex: 1 }} />;
  if (!error && launch && launch.id === entryId && !listCurrent)
    return <ActivityIndicator accessibilityLabel="Opening thread" style={{flex: 1}} />;
  const recoverable = binding?.isCurrent() ? intents.filter(entry => !isThreadVoiceRequestId(entry.intent.requestId) && active.has(entry) && !threadTurnAccepted(entry)
    && !submitting.some(send => send.requestId === entry.intent.requestId)) : [];
  const counts = new Map<string, number>();
  for (const entry of recoverable) { const prefix = entry.intent.input.trim().replace(/\s+/g, ' ').slice(0, 64); counts.set(prefix, (counts.get(prefix) ?? 0) + 1); }
  // The transcript owns accepted messages. Only unresolved sends need recovery controls.
  const recovery = recoverable.map((entry) => {
    const prefix = entry.intent.input.trim().replace(/\s+/g, ' ').slice(0, 64);
    const excerpt = !prefix && entry.intent.attachments?.length ? 'Photo'
      : (counts.get(prefix) ?? 0) > 1 ? entry.intent.input : prefix;
    const restored = draftResumeIds.current[selected ?? ''] === entry.intent.requestId;
    const legacyDraft = restored && entry.kind === 'thread_intent' && entry.intent.protocol !== 'composite_v2';
    const title = legacyDraft ? 'Draft restored' : threadIntentStatus(entry);
    const detail = legacyDraft ? 'Unsent' : threadIntentDetail(entry, threadTitle);
    const description = <View style={styles.recoveryText}>
      <Text accessibilityRole="text" style={[styles.recoveryTitle, { color: palette.text }]}>{title}</Text>
      {detail || (recoverable.length > 1 && excerpt) ? <Text style={[styles.recoveryDetail, { color: palette.dim }]}>{[detail, recoverable.length > 1 ? excerpt : ''].filter(Boolean).join(' · ')}</Text> : null}
    </View>;
    const record = entry.intent.protocol === 'composite_v2';
    const canResume = resumable(entry) && !restored && (!record || !!entry.refusalCode);
    const canCheck = record ? !!entry.transportStarted && !entry.refusalCode && !entry.state && showRef.current?.show.pending_protocol === 'composite_v2'
      : entry.transportStarted && !entry.refusalCode && (!entry.state || entry.state === 'admitted' || entry.state === 'delivered' || (entry.state === 'not_delivered' && retryProofs[entry.intent.requestId]?.state !== 'not_delivered'));
    const canRetry = record ? !entry.transportStarted && !entry.refusalCode && !restored : entry.state === 'not_delivered' && retryProofs[entry.intent.requestId]?.state === 'not_delivered';
    return <View key={entry.intent.requestId} style={[styles.recovery, { borderColor: palette.line }]}>
      {description}
      {canResume ? <Pressable accessibilityRole="button" accessibilityLabel={`Resume message “${excerpt}”`} accessibilityState={{ disabled: !binding?.isCurrent() }} disabled={!binding?.isCurrent()} onPress={() => resume(entry)} style={{ opacity: binding?.isCurrent() ? 1 : 0.45 }}><Bevel cut={6} fill={palette.green} stroke={palette.green} contentStyle={styles.recoveryButton}><Text style={[styles.recoveryButtonText, { color: palette.ink }]}>Resume</Text></Bevel></Pressable> : null}
      {canCheck ? <Pressable accessibilityRole="button" accessibilityLabel={`Check delivery status for message “${excerpt}”`} onPress={() => checkStatus(entry)} style={{ opacity: 1 }}><Bevel cut={6} fill={palette.green} stroke={palette.green} contentStyle={styles.recoveryButton}><Text style={[styles.recoveryButtonText, { color: palette.ink }]}>Check status</Text></Bevel></Pressable> : null}
      {canRetry ? <Pressable accessibilityRole="button" accessibilityLabel={`Retry message “${excerpt}”`} accessibilityState={{ disabled: !targetMatches(entry) }} disabled={!targetMatches(entry)} onPress={() => retry(entry)} style={{ opacity: targetMatches(entry) ? 1 : 0.45 }}><Bevel cut={6} fill={palette.green} stroke={palette.green} contentStyle={styles.recoveryButton}><Text style={[styles.recoveryButtonText, { color: palette.ink }]}>Retry</Text></Bevel></Pressable> : null}
    </View>;
  });
  function renderLinks(navigate: (id: string | null) => void) {
    if (!selected || !binding?.isCurrent()) return null;
    const source = showRef.current?.show.linked_from;
    if (typeof source !== 'string' || !source.trim() || source === selected) return null;
    // An authorized show may link to finished history outside the browsing view.
    if (!filtered && !overviews.some(row => row.thread_id === source)) return null;
    return <Pressable accessibilityRole="button" accessibilityLabel="Open source" disabled={busy}
      onPress={() => navigate(source)} style={{ minHeight: 44, justifyContent: 'center' }}>
      <Text style={{ color: palette.green }}>Open source</Text>
    </Pressable>;
  }
  if (selected && closed && binding?.isCurrent()) {
    const option = (label: string, decision: ClosedDecision) => {
      const active = choice?.route === decision.route && choice.destination_id === decision.destination_id
        && choice.expected_revision === closed;
      return <Pressable key={decision.destination_id ?? decision.route} accessibilityRole="radio"
        accessibilityLabel={label} accessibilityState={{checked: active, disabled: busy}} disabled={busy}
        onPress={() => {
          // An upload can finish in the same batch, before the new choice renders.
          if (!active) destinationRevision.current++;
          setChoices(previous => new Map(previous).set(selected, decision));
        }} style={{paddingVertical: 10}}>
        <Text style={{color: active ? palette.green : palette.text}}>{active ? '● ' : '○ '}{label}</Text>
      </Pressable>;
    };
    recovery.push(<View key="destination">
      <Text style={{color: palette.dim}}>Choose a destination</Text>
      {option('Reopen this thread', {route:'reopen', expected_revision:closed})}
      {option('Start a new thread', {route:'new', expected_revision:closed})}
      {destinations.map(row =>
        option('Post in ' + row.title, {route:'existing', expected_revision:closed, destination_id:row.thread_id}))}
    </View>);
  }
  return <View style={{ flex: 1 }}>
    {error ? <Text accessibilityRole="alert">{error}</Text> : null}
    {focused && transport.ready && !selected && opening?.stamp === stamp
      ? <ThreadOpeningComposer key={`opening-${stamp}`} enabled={opening.enabled} mediaEnabled={opening.media} accountScope={accountScope} threads={overviews} onSaved={reload} /> : null}
    <ReviewReturn.Provider value={returnToReview}>
    <ThreadFixtureBrowser key={viewScope} refreshKey={focused && transport.ready ? readBoundary : null} filingReads={filingReads} listPending={!listCurrent} listPosition={listPosition} onReadDenied={retireListThread} initialThreadId={
      entry === 'link' && linkScope.current !== transport.scopeGeneration && !threads.some(row => row.id === entryId)
        ? undefined : entryId}
      newThread={opening?.stamp === stamp && opening.spawn ? { intent, onCreated: openCreated } : undefined}
      threads={threads} overviews={overviews} reader={reader} laneInventory={inventory} laneInventoryCurrent={inventoryCurrent}
      onSelection={select} onShow={onShow} onRefresh={refresh} localProjectionPending={localProjectionPending} drafts={drafts}
      onDraftChange={binding?.isCurrent() ? edit : undefined} intents={intents} remote={remote} onSend={send}
      mediaDraft={{target: choice, staging, revision: uploadRevision(), currentRevision: uploadRevision,
        enabled: recordEnabled && supportsThreadMedia(showRef.current?.show), saved: savedMedia,
        remove: index => { if (selected) edit(selected, drafts[selected] ?? '', savedMedia?.attachments?.filter((_, i) => i !== index)); }}}
      sendEnabled={canSend} sendPending={busy} recovery={recovery} renderLinks={renderLinks} />
    </ReviewReturn.Provider>
  </View>;
}

const styles = StyleSheet.create({
  recovery: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, borderTopWidth: StyleSheet.hairlineWidth, marginTop: 10, paddingTop: 12, paddingBottom: 6 },
  recoveryText: { flex: 1, gap: 3 },
  recoveryTitle: { fontFamily: Fonts.rajdhani.bold, fontSize: 17, lineHeight: 20 },
  recoveryDetail: { fontFamily: Fonts.rajdhani.medium, fontSize: 15, lineHeight: 20 },
  recoveryButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 },
  recoveryButtonText: { fontFamily: Fonts.rajdhani.bold, fontSize: 15, lineHeight: 20 },
});

export default withTabScreen(ThreadsScreen);
