import { decodeSelectedTimeline, decodeExactThreadSource, threadMilestoneRequest, threadSourceRequest } from '../../src/services/threadLedger';
import { catalogRevisions, matchesThreadQuestion, decodeOpenThreadQuestions, decodeReviewCard, retainedReview } from '../../src/services/threadStatusContext';
import { hostedDashboardOrigin } from '../../src/features/dashboards/catalogLoader';
import { getHostedDashboardPolicy } from '../../src/services/pentacleStream';
import { decodeThreadStatus, threadStatusRequest } from '../../src/services/threadStatus';
import { withTabScreen } from '../../src/components/TabScreen';
import { withPlanFrame } from '../../src/components/questions/typed/PlanFrame';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import type { Delivery } from '../../src/components/chat/Delivery';
import { useActiveTheme } from '../../constants/themes';
import { Fonts } from '../../constants/Colors';
import { useIsFocused, useNavigation, type NavigationProp, type NavigationState, type ParamListBase } from '@react-navigation/native';
import { threadMedia, type ThreadMedia, canWriteThreadRecord, closedRevision } from 'pentacle-chat-core';
import { isThreadVoiceRequestId, supportsThreadMedia, threadChatDraftKey, threadPhotoInput, threadTargetMatches } from '../../src/services/threadSendProtocol';
import type { PhotoClaim } from '../../src/services/threadSendProtocol';
import { holdThreadSend, holdsThreadSend, useHeldThreadSends } from '../../src/services/heldThreadSends';
import { uuid } from 'expo-modules-core';
import { ReviewReturn } from '../../src/components/questions/designAnswerReturn';
import { ThreadFixtureBrowser, type FixtureThreadReader } from '../../src/components/threads/ThreadFixtureBrowser';
import { threadViewScope, useThreadListRead } from '../../src/components/threads/useThreadListRead';
import { createSpawnIntentKeeper } from '../../src/services/spawnIntent';
import { ThreadPosition } from '../../src/components/chat/Chat';
import { ChatOpening } from '../../src/components/chat/Opening';
import { decodeThreadShow, hasThreadAppendTarget, threadShowRequest, threadTimelineRequest, type ThreadLead, type ThreadShow } from '../../src/services/threadLedger';
import { createThreadListPosition } from '../../src/services/threadViewModels';
import { mergeRemoteTurns, threadTurnAccepted, type RemoteTurn } from '../../src/services/threadTurnPresentation';
import { createThreadSendBinding, manageThread, readThreadLedger, readLatestThreadTimeline, returnUnsentMessages, voiceTransportSnapshot } from '../../src/services/pentacleStream';
import { repeatsArchive, threadArchiveRequest, threadManageRefusal, threadRenameRequest } from '../../src/services/threadManage';
import { dismissReplaceRequest, leadsByThread, replaceRequest } from '../../src/services/threadReplace';
import { draftLeaving, draftText, moveDraft, returnToDraft, setDraft as setChatDraft } from '../../src/services/composerDrafts';
import { moveStagedAttachments } from '../../src/services/composerAttachments';
import { outboxStore, type ThreadIntentEntry, type ThreadOutboxIntent } from '../../src/services/outboxStore';
import type { ThreadReadStatus } from '../../src/services/threadSendCoordinator';

type Binding = Awaited<ReturnType<typeof createThreadSendBinding>>;
type StampedShow = { show: ThreadShow; socketGeneration: number; scopeGeneration: number };
const activeIntents = (entries: readonly ThreadIntentEntry[]) => {
  const retired = new Set(entries.flatMap((entry) => entry.intent.retryOf ? [JSON.stringify([entry.intent.threadId, entry.intent.retryOf])] : []));
  return entries.filter((entry) => !retired.has(JSON.stringify([entry.intent.threadId, entry.intent.requestId])));
};
// Typed messages and videos leave the composer on Send. Only an attachment
// that stayed in the box can be resumed there.
const leavesOnSend = (entry: ThreadIntentEntry) => !!entry.intent.operator_video_target ||
  (!entry.intent.attachments && !entry.intent.voice);
const resumable = (entry: ThreadIntentEntry) => (!entry.transportStarted && !entry.refusalCode)
  || (entry.intent.protocol === 'composite_v2' && !!entry.refusalCode);
const newId = () => `thread-${uuid.v4()}`;

function ThreadsScreen({ initialThreadId, onLeaveLink, onBack }: { initialThreadId?: string; onLeaveLink?: () => void; onBack?: () => void }) {
  const focused = useIsFocused();
  const { palette } = useActiveTheme();
  const [selected, setSelected] = useState<string | null>(null);
  const { transport, accountScope, authScope, viewScope, stamp, currentStamp, readBoundary, currentReadBoundary, inventory, inventoryCurrent, filingReads,
    savedRows, overviews, threads, filtered, listCurrent, listFailed: failed, listInterrupted, opening, refresh: refreshOverview, reload, retireThread,
  } = useThreadListRead({ focused, showing: !selected });
  const returnToReview = useMemo(() => ({}), [viewScope]);
  const listPosition = useMemo(createThreadListPosition, [viewScope]);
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
  // An incoming link needs a live list before it can start the selected read.
  const retryLink = entry === 'link' && !!entryId && !selected && listInterrupted;
  const listFailed = failed && !retryLink;
  useEffect(() => {
    if (!retryLink || !focused || !transport.ready) return;
    const timer = setTimeout(reload, 5_000);
    return () => clearTimeout(timer);
  }, [retryLink, focused, transport.ready, entryId, reload]);
  const navigation = useNavigation<NavigationProp<ParamListBase, string, undefined, NavigationState, object, { tabPress: { data: undefined } }>>();
  const selectedRef = useRef<string | null>(null);
  const showRef = useRef<StampedShow | null>(null);
  const [, setShowVersion] = useState(0);
  const bindingRef = useRef<Binding | null>(null);
  const [binding, setBinding] = useState<Binding | null>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const [savedMedia, setSavedMedia] = useState<ThreadMedia>();
  const draftRevisions = useRef<Record<string, string>>({});
  const uploadRevision = () => selected ? draftRevisions.current[selected] ?? '' : undefined;
  // The send callback or a concurrent refresh can observe the same durable clear.
  // Only the matching thread, binding and revision can retire the mounted input.
  const pendingInput = useRef<{ binding: Binding; id: string; revision: string; retire: () => void } | null>(null);
  // The open thread as the service last confirmed it, for what is written and sent while it cannot be asked.
  const known = useRef<{ id: string; show: ThreadShow; scopeHash: string } | null>(null);
  const awayShow = (id: string | null) => id && !bindingRef.current?.isCurrent() && known.current?.id === id && selectedRef.current === id
    && known.current.scopeHash === outboxStore.scopeHash() ? known.current.show : undefined;
  const heldSends = useHeldThreadSends();
  const retireInput = useCallback((binding: Binding, id: string, revision: string) => {
    const pending = pendingInput.current;
    if (pending?.binding !== binding || pending.id !== id || pending.revision !== revision) return;
    pendingInput.current = null;
    pending.retire();
  }, []);
  const draftResumeIds = useRef<Record<string, string>>({});
  const latestDrafts = useRef(drafts);
  latestDrafts.current = drafts;
  /** The binding whose saved draft is in the box. */
  const draftLoaded = useRef<Binding | null>(null);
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
  // An archive without an answer. Asking again sends the same request, which the service carries out once.
  const archives = useRef(new Map<string, { id: string; frame: ReturnType<typeof threadArchiveRequest> }>());
  const appliedScope = useRef('');
  const [submitting, setSubmitting] = useState<readonly { requestId: string; token: number }[]>([]);
  const [error, setError] = useState('');
  const [retryProofs, setRetryProofs] = useState<Readonly<Record<string, ThreadReadStatus>>>({});
  const refreshOverviewRef = useRef(refreshOverview);
  refreshOverviewRef.current = refreshOverview;
  // Retire the old selection before the browser's passive effect starts the new socket's show read.
  useLayoutEffect(() => {
    if (appliedScope.current !== viewScope) archives.current.clear();
    if (appliedScope.current !== viewScope || !focused) {
      selectedRef.current = null; known.current = null;
      setDrafts({});
      setSelected(null);
      setIntents([]);
      setLocalProjectionPending(false);
      setRemote([]);
    }
    appliedScope.current = viewScope;
    showRef.current = null; bindingRef.current = null; busyRef.current = false;
    pendingInput.current = null; draftRevisions.current = {}; draftResumeIds.current = {}; statusInFlight.current.clear(); selection.current++; lookupOffset.current = 0; sendToken.current += 1;
    setBinding(null); setSavedMedia(undefined); setBusy(false); setError(''); setRetryProofs({});
    return () => { showRef.current = null; bindingRef.current = null; };
  }, [focused, stamp, transport.ready, viewScope, refreshOverview]);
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
      beginResume: id => {
        const prior = readerContext.current.launch;
        if (prior?.id !== id || selectedRef.current !== id) return undefined;
        const valid = scopeGuard(true);
        return chat => {
          if (!valid() || selectedRef.current !== id || readerContext.current.launch !== prior) return false;
          // Change only this launch receipt. A queued send keeps its original registration.
          setNavigation(previous => previous.receipt === prior
            ? { ...previous, receipt: { ...prior, chat } } : previous);
          return true;
        };
      },
      get filtered() { return readerContext.current.filtered; },
      show: async id => {
        const context = readerContext.current;
        const row = context.overviews.find(item => item.thread_id === id);
        const listed = context.filtered && row;
        if (listed && (listed.state === 'unregistered' || listed.canonical_thread_id !== (listed.merged_into ?? id)))
          throw new Error('Thread unavailable');
        const value = await read(threadShowRequest(id), newId(), true);
        // A stale ordinary show cannot reopen a source already known to be combined.
        if (listed && listed.merged_into && decodeThreadShow(value, id)?.merged_into !== listed.merged_into)
          throw new Error('Thread unavailable');
        return value;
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
          return matchesThreadQuestion(status, id, link, true) ? [link] : [];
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
      refreshOverview: () => { void refreshOverviewRef.current(); },
      manage: {
        swapAgent: (id, lead, choice, requestId = newId()) => scopedRead(() => manageThread(replaceRequest(id, lead, choice), requestId)),
        dismissReplace: (id, operationId) => scopedRead(() => manageThread(dismissReplaceRequest(id, operationId), newId())),
        rename: (id, title) => scopedRead(() => manageThread(threadRenameRequest(id, title), newId())),
        archive: async (id, lead) => {
          const show = decodeThreadShow(await read(threadShowRequest(id)), id);
          if (!show || show.merged_into !== null) throw new Error('Thread unavailable');
          let pending = archives.current.get(id);
          if (show.state === 'finished' || (pending && !repeatsArchive(pending.frame, show))) {
            archives.current.delete(id);
            pending = undefined;
          }
          if (show.state === 'finished') return;
          if (!pending) archives.current.set(id, pending = { id: newId(), frame: threadArchiveRequest(show, lead) });
          const { id: requestId, frame } = pending;
          try {
            await scopedRead(() => manageThread(frame, requestId));
            archives.current.delete(id);
          } catch (error) {
            if (threadManageRefusal(error)) archives.current.delete(id);
            throw error;
          }
        },
      },
      latest: id => scopedRead(() => readLatestThreadTimeline(id, newId())),
    };
  }, [authScope, viewScope]);
  // A finished thread offered for closed sends takes an ordinary message and reopens with it.
  const closed = selected && closedRevision(showRef.current?.show ?? null, selected);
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
    selectedRef.current = id; known.current = null; setSelected(id); setLocalProjectionPending(!!id); showRef.current = null; bindingRef.current = null; busyRef.current = false;
    pendingInput.current = null; draftRevisions.current = {}; draftResumeIds.current = {}; statusInFlight.current.clear(); selection.current++; lookupOffset.current = 0; sendToken.current += 1;
    setBusy(false); setBinding(null); setDrafts({}); setSavedMedia(undefined); setIntents([]); setRemote([]); setError(''); setRetryProofs({});
  }, [initialThreadId, onLeaveLink, transport.scopeGeneration]);
  // Another tab, or a press on this one, ends the thread that is open here, as Back does.
  // A screen pushed over the tabs does not: Back returns to it.
  const [visit, setVisit] = useState(0);
  // A push removes the entire browser while the tab is blurred. Keep only the
  // reading position here, and only for the same scope and thread visit.
  const position = useMemo(() => ({}), [viewScope, entryId, visit]);
  const toList = useRef(() => {});
  toList.current = () => { if (entry !== 'list') { select(null); setVisit(v => v + 1); } };
  useEffect(() => {
    const ends = [
      navigation.addListener?.('state', ({ data: { state } }) => {
        if (state.type === 'tab' && state.routes[state.index].name !== 'threads') toList.current();
      }),
      navigation.addListener?.('tabPress', () => toList.current()),
    ];
    return () => ends.forEach(end => end?.());
  }, [navigation]);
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
    if (selectedRef.current !== id || show?.chat || (launch?.id === id && !leadsByThread(show))) return;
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
    // After a revision race the fresh show becomes the target of that one resubmit.
    const reread = async (threadId: string) => {
      const fresh = decodeThreadShow(await readThreadLedger(threadShowRequest(threadId), newId()), threadId);
      const now = voiceTransportSnapshot();
      if (!fresh || fresh.chat || !now.ready || selection.current !== generation || selectedRef.current !== threadId) return null;
      showRef.current = { show: fresh, socketGeneration: now.socketGeneration, scopeGeneration: now.scopeGeneration };
      setShowVersion((version) => version + 1);
      return fresh;
    };
    void createThreadSendBinding(() => selection.current === generation ? showRef.current : null, id, undefined, reread).then(async (next) => {
      attempt = next;
      if (selection.current !== generation || selectedRef.current !== id || showRef.current !== target || !next.isCurrent()) return;
      bindingRef.current = next;
      let state = next.snapshot(); if (!state) return;
      // Intent persistence precedes dispatch. Recover that exact submitted revision even if no socket write happened.
      for (const entry of state.threadIntents.filter((item) => item.intent.threadId === id && item.intent.draftRevision)) {
        const revision = entry.intent.draftRevision!;
        if (entry.intent.protocol !== 'composite_v2' || state.threadDraftRevisions[id] === revision) {
          await next.clearDraftIfRevision(revision);
        } else if (!leavesOnSend(entry) && entry.refusalCode && state.threadDraftRevisions[id] === `cleared-${revision}`) {
          await next.restoreDraft(entry.intent.requestId, revision, true);
        } else continue;
        if (!next.isCurrent() || bindingRef.current !== next || selectedRef.current !== id) return;
      }
      state = next.snapshot(); if (!state) return;
      let text = state.threadDrafts[id] ?? '';
      let revision = state.threadDraftRevisions?.[id];
      if (text && !revision) { revision = newId(); await next.setDraft(text, revision); }
      const key = threadChatDraftKey(id);
      // What was written in the agent's own chat goes on here, and leaves it once it is kept. More can arrive meanwhile.
      for (let carried = draftText(key); carried && !draftLeaving(key); carried = draftText(key)) {
        text = [text, carried].filter(Boolean).join('\n'); revision = newId();
        await next.setDraft(text, revision, state.threadDraftMedia?.[id]);
        setChatDraft(key, current => current.slice(carried.length).replace(/^\n/, ''));
      }
      if (!next.isCurrent() || bindingRef.current !== next || selectedRef.current !== id) return;
      if (revision) draftRevisions.current[id] = revision;
      if (state.threadDraftResumeIds?.[id]) draftResumeIds.current[id] = state.threadDraftResumeIds[id];
      setSavedMedia(state.threadDraftMedia?.[id]);
      draftLoaded.current = next;
      known.current = { id, show: target.show, scopeHash: outboxStore.scopeHash()! };
      setDrafts({ [id]: text });
      setBinding(next);
      setError(prior => prior === 'Draft could not be restored' ? '' : prior);
      setIntents(state.threadIntents.filter((entry) => entry.intent.threadId === id));
      setLocalProjectionPending(false);
      await reconcile(next, id);
    }).catch(() => {
      if (selection.current === generation && selectedRef.current === id && (!bindingRef.current || bindingRef.current === attempt)) {
        // A missed binding leaves the read valid. The next refresh tries the binding again.
        bindingRef.current = null; setBinding(null);
        if (attempt) setError('Draft could not be restored');
      }
    }).finally(() => {
      // A failed write binding leaves the authorized ledger readable. A stale
      // binding must never release the loading state of a newer selection.
      if (selection.current === generation && selectedRef.current === id && showRef.current === target) setLocalProjectionPending(false);
    });
  }, [select, reconcile, launch]);
  const stagingKey = (id: string) => accountScope ? JSON.stringify(['thread-reply', accountScope, id]) : undefined;
  const returning = useRef<(() => void) | null>(null);
  useEffect(() => () => returning.current?.(), []);
  const waiting = useRef<(() => void) | null>(null);
  useEffect(() => { if (!busy) { const take = waiting.current; waiting.current = null; take?.(); } }, [busy]);
  // The draft belongs to the thread. What still lies under one of its agents moves there once.
  // Then the composer that is open now takes it: the agent's own chat, or the thread itself.
  const onComposer = (id: string, chat: boolean, agents: readonly string[]) => {
    const key = threadChatDraftKey(id), staged = stagingKey(id), scope = outboxStore.scopeHash();
    const take = () => {
      if (selectedRef.current !== id || outboxStore.scopeHash() !== scope) return;
      for (const agent of agents) moveDraft(agent, key);
      const sent = draftLeaving(key);
      if (sent && !chat) { void sent.then(take); return; }
      const open = !!bindingRef.current?.isCurrent() && draftLoaded.current === bindingRef.current;
      if (!chat) {
        // A message that is leaving this box takes its own words out first.
        if (busyRef.current) { waiting.current = take; return; }
        if (staged) moveStagedAttachments(key, staged, true);
        const words = open ? draftText(key) : '';
        if (words) { edit(id, [latestDrafts.current[id], words].filter(Boolean).join('\n')); setChatDraft(key, ''); }
        return;
      }
      if (staged) moveStagedAttachments(staged, key, false);
      const saved = outboxStore.snapshot(), revision = saved.threadDraftRevisions[id];
      const words = open ? latestDrafts.current[id] : saved.threadIntents.some(entry => entry.intent.draftRevision === revision) ? '' : saved.threadDrafts[id];
      if (!words) return;
      setChatDraft(key, current => [current, words].filter(Boolean).join('\n'));
      if (open) edit(id, ''); else void outboxStore.setThreadDraft(id, '', newId(), saved.threadDraftMedia?.[id]).catch(() => undefined);
    };
    take();
    returning.current?.();
    returning.current = returnUnsentMessages(id, chat ? agents[0] : undefined, async (words, images) => {
      while (draftLeaving(key)) await draftLeaving(key);
      if (outboxStore.scopeHash() !== scope) throw new Error('Account changed');
      returnToDraft(key, words, images);
      take();
    });
    // After a cold start the saved drafts can arrive later than the thread.
    if (scope && !outboxStore.snapshot().ready) void outboxStore.restore().then(take).catch(() => undefined);
  };
  const edit = useCallback((id: string, text: string, images = savedMedia?.attachments) => {
    const current = bindingRef.current;
    if (awayShow(id)) {
      // The next binding reads the draft from the phone's own store.
      const revision = newId(); draftRevisions.current[id] = revision;
      setDrafts((old) => ({ ...old, [id]: text }));
      void outboxStore.setThreadDraft(id, text, revision, outboxStore.snapshot().threadDraftMedia?.[id])
        .catch(() => { if (selectedRef.current === id) setError('Draft could not be saved'); });
      return;
    }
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
      if (revision && entry.refusalCode && !leavesOnSend(entry)) {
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
  // The words go to their row at the tap. A later message waits behind an earlier one that is still held.
  const sendLater = (id: string, input: string, show: ThreadShow, onConsumed?: () => void) => {
    const closed = closedRevision(show, id), record = !!closed || canWriteThreadRecord(show, id, true);
    if (!input.trim() || !record && !hasThreadAppendTarget(show, id, true)) return;
    const saved = outboxStore.snapshot();
    const intent: ThreadOutboxIntent = { threadId: id, requestId: newId(), input,
      draftRevision: draftRevisions.current[id] ?? saved.threadDraftRevisions[id] ?? newId(),
      ...(closed ? { closedDecision: { route: 'reopen' as const, expected_revision: closed } } : {}),
      ...(record ? { protocol: 'composite_v2' as const } : { expectedLead: { ...show.append_target! } }) };
    onConsumed?.();
    draftRevisions.current[id] = newId();
    setDrafts(old => ({ ...old, [id]: '' }));
    setError('');
    const list = () => { if (selectedRef.current === id) setIntents(outboxStore.snapshot().threadIntents.filter(entry => entry.intent.threadId === id)); };
    const saving = holdThreadSend(intent);
    list();
    return saving.catch(() => { if (selectedRef.current === id) setError('Message was not sent'); }).finally(list);
  };
  const takeInput = useCallback((current: Binding, id: string, revision: string) => {
    if (bindingRef.current !== current || selectedRef.current !== id || draftRevisions.current[id] !== revision) return;
    retireInput(current, id, revision);
    draftRevisions.current[id] = newId();
    setDrafts(old => ({...old, [id]: ''}));
  }, [retireInput]);
  const send = useCallback((id: string, text: string, onConsumed?: () => void, media?: ThreadMedia, claim?: PhotoClaim) => {
    const current = bindingRef.current, target = showRef.current;
    const away = awayShow(id) ?? (holdsThreadSend(id) && current?.isCurrent() ? target?.show : undefined);
    if (away && !media && !draftResumeIds.current[id]) return sendLater(id, text, away, onConsumed);
    if ((busyRef.current && pendingInput.current) || !current?.isCurrent() || selectedRef.current !== id || !target || (!text.trim() && !media?.attachments?.length)) return;
    // The show used for Send decides: a finished thread reopens at the revision it shows.
    const closed = closedRevision(target.show, id);
    const reopen = closed ? { route: 'reopen' as const, expected_revision: closed } : undefined;
    const record = !!closed || canWriteThreadRecord(target.show, id, true);
    if (!record && !hasThreadAppendTarget(target.show, id, true)) return;
    if (media && (!record || !supportsThreadMedia(target.show))) { setError('Thread media unavailable'); return; }
    const input = threadPhotoInput(text, media);
    const revision = draftRevisions.current[id] ?? newId(); draftRevisions.current[id] = revision;
    const resumedId = draftResumeIds.current[id];
    const prior = resumedId ? current.snapshot()?.threadIntents.find((entry) => entry.intent.requestId === resumedId && entry.intent.threadId === id && resumable(entry) && entry.intent.input === input) : undefined;
    // Editing a restored photo selection starts a different request.
    const resumed = prior && JSON.stringify(threadMedia(prior.intent)) === JSON.stringify(media ?? {}) ? prior : undefined;
    // A saved new or existing choice repeats exactly and is never redirected to this thread.
    const saved = resumed?.intent.closedDecision;
    const decision = saved && saved.route !== 'reopen' ? saved : reopen;
    const retryTarget = resumed?.refusalCode && record
      ? {...resumed.intent, closedDecision: decision} : resumed?.intent;
    if ((resumedId && !prior) || (retryTarget && !threadTargetMatches(retryTarget, target.show, true))) {
      setError('Original message is unavailable');
      return;
    }
    const intent: ThreadOutboxIntent = resumed?.intent ?? {
      threadId: id, requestId: claim?.requestId ?? newId(), input, draftRevision: revision, ...media,
      ...(reopen ? {closedDecision: reopen} : {}),
      ...(record ? { protocol: 'composite_v2' as const } : { expectedLead: { ...target.show.append_target! } }),
    };
    pendingInput.current = onConsumed ? { binding: current, id, revision, retire: onConsumed } : null;
    const typed = !resumed && !media;
    if (typed) takeInput(current, id, revision);
    const token = ++sendToken.current;
    busyRef.current = true; setBusy(true); setError('');
    setSubmitting(previous => [...previous, { requestId: intent.requestId, token }]);
    const sending = (async () => {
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
        }, decision);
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
      if (!typed) await current.setDraft(text, revision, media?.attachments ? savedMedia : media);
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
        return current.coordinator.send(intent, onPrepared, claim?.onPersisted);
      }
      return current.coordinator.send(intent, onPrepared);
    })().catch((failure) => failedSend(current, intent, failure)).finally(() => {
      setSubmitting(previous => previous.filter(send => send.token !== token));
      if (bindingRef.current !== current || !current.isCurrent()) return;
      updateIntents(current, id);
      if (sendToken.current === token) { busyRef.current = false; setBusy(false); }
    });
    return sending.then(() => undefined);
  }, [updateIntents, failedSend, retireInput, savedMedia, takeInput]);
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
    if (resumable(entry)) {
      const key = entry.intent.requestId;
      if (!current?.isCurrent() || id !== entry.intent.threadId || statusInFlight.current.has(key)) return;
      statusInFlight.current.add(key); setError('');
      const claimed = () => updateIntents(current, id);
      const closed = showRef.current && closedRevision(showRef.current.show, id);
      const saved = entry.intent.closedDecision;
      const decision = saved && saved.route !== 'reopen' ? saved
        : closed ? {route:'reopen' as const, expected_revision:closed} : undefined;
      const work = entry.error === 'not_saved' ? current.coordinator.send(entry.intent, claimed)
        : current.coordinator.resumeUnstarted(entry.intent, claimed, entry.refusalCode ? async () => true : undefined, decision);
      void work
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
    // A refresh also retries a failed restore of a reply that never reached the socket.
    if (current?.isCurrent()) void current.retryRestores().then(() => reconcile(current, id));
    else if (showRef.current) onShow(id, showRef.current.show);
  }, [onShow, reconcile]);
  const targetMatches = (entry: ThreadIntentEntry) => !!binding?.isCurrent() && selected === entry.intent.threadId
    && threadTargetMatches(entry.intent, showRef.current?.show ?? null, true);
  const resumedId = selected ? draftResumeIds.current[selected] : undefined;
  const submittedRevision = !resumedId && !!selected && !!draftRevisions.current[selected] && intents.some((entry) => entry.intent.draftRevision === draftRevisions.current[selected]);
  const resumedEntry = resumedId ? intents.find((entry) => entry.intent.requestId === resumedId && resumable(entry)) : undefined;
  const recordEnabled = !!selected && (canWriteThreadRecord(showRef.current?.show ?? null, selected, !!binding?.isCurrent())
    || !!closed && !!binding?.isCurrent());
  const resumedTargetReady = !resumedId || (!!resumedEntry && (resumedEntry.refusalCode
    && resumedEntry.intent.protocol === 'composite_v2' ? recordEnabled : targetMatches(resumedEntry)));
  const away = awayShow(selected);
  const canSend = !!away && !!selected && (canWriteThreadRecord(away, selected, true) || !!closedRevision(away, selected) || hasThreadAppendTarget(away, selected, true))
    || !!binding?.isCurrent() && !!selected && !!showRef.current
    && (recordEnabled || hasThreadAppendTarget(showRef.current.show, selected, true))
    && !submittedRevision && resumedTargetReady && error !== 'Draft could not be saved';
  const active = useMemo(() => new Set(activeIntents(intents)), [intents]);
  const threadTitle = showRef.current?.show.title ?? overviews.find((item) => item.thread_id === selected)?.title ?? 'Thread';
  const notice = transport.hold === 'refused' ? 'This phone no longer has access. Open a new enrollment link to sign in again.'
    : '';
  // The list's failure is said on the list, never above an open conversation.
  const alert = notice || error || (listFailed && !selected ? 'Threads unavailable' : '');
  const alertLine = alert ? <Text accessibilityRole="alert" style={{ paddingHorizontal: 14, paddingVertical: 6, color: palette.dim, fontFamily: Fonts.rajdhani.medium, fontSize: 14 }}>{alert}</Text> : null;
  if (!focused || transport.authNeeded || (!transport.ready && !(appliedScope.current === viewScope && selected) && !savedRows?.length))
    return <View style={{ flex: 1 }}>{!focused ? null : notice ? alertLine
      : !transport.authNeeded ? <ActivityIndicator accessibilityLabel="Loading threads" style={{ flex: 1 }} /> : null}</View>;
  if (!error && !listFailed && launch && launch.id === entryId && selected !== launch.id && !listCurrent)
    return <ActivityIndicator accessibilityLabel="Opening thread" style={{flex: 1}} />;
  const underway = heldSends.length ? [...submitting, ...heldSends] : submitting;
  const recoverable = binding?.isCurrent() ? intents.filter(entry => !isThreadVoiceRequestId(entry.intent.requestId) && active.has(entry) && !threadTurnAccepted(entry)
    && !underway.some(send => send.requestId === entry.intent.requestId)) : [];
  const linked = showRef.current?.show.linked_from;
  const delivery: Delivery | undefined = selected && (binding?.isCurrent() || away) ? {
    source: {
      threadTitle, busy, submitting: underway,
      linkedFrom: typeof linked === 'string' && linked.trim() && linked !== selected
        && (filtered || overviews.some(row => row.thread_id === linked)) ? linked : undefined,
      pending: recoverable.map(entry => {
        const restored = resumedId === entry.intent.requestId;
        const record = entry.intent.protocol === 'composite_v2';
        const canResume = !leavesOnSend(entry) && resumable(entry) && !restored && (!record || !!entry.refusalCode);
        const canCheck = record ? !!entry.transportStarted && !entry.refusalCode && !entry.state && showRef.current?.show.pending_protocol === 'composite_v2'
          : !!entry.transportStarted && !entry.refusalCode && (!entry.state || entry.state === 'admitted' || entry.state === 'delivered' || (entry.state === 'not_delivered' && retryProofs[entry.intent.requestId]?.state !== 'not_delivered'));
        const canRetry = resumable(entry)
          ? !restored && (leavesOnSend(entry) || (record && !entry.refusalCode))
          : !record && entry.state === 'not_delivered' && retryProofs[entry.intent.requestId]?.state === 'not_delivered';
        return {entry, restored, canResume, canCheck, canRetry, matches: record && entry.refusalCode && leavesOnSend(entry) && !entry.intent.operator_video_target
          && (!entry.intent.closedDecision || entry.intent.closedDecision.route === 'reopen') ? recordEnabled : targetMatches(entry)};
      }),
    },
    actions: { resume, retry, checkStatus, retryText: async (id, input, replacesTextId, saved) => {
      const current = bindingRef.current, target = showRef.current;
      if (id !== selectedRef.current || !current?.isCurrent() || !target || target.show.chat) throw new Error('Thread unavailable');
      const revision = closedRevision(target.show, id);
      const record = !!revision || canWriteThreadRecord(target.show, id, true);
      if (!record && !hasThreadAppendTarget(target.show, id, true)) throw new Error('Thread unavailable');
      // The current draft and its attachments have no part in this Retry.
      const intent: ThreadOutboxIntent = {threadId:id, input, replacesTextId, requestId:newId(),
        ...(revision && {closedDecision:{route:'reopen' as const, expected_revision:revision}}),
        ...(record ? {protocol:'composite_v2' as const} : {expectedLead:{...target.show.append_target!}})};
      try { await current.coordinator.send(intent, () => updateIntents(current, id), saved); }
      finally { if (current.isCurrent() && bindingRef.current === current) updateIntents(current, id); }
    } },
  } : undefined;
  return <View style={{ flex: 1 }}>
    {alertLine}
    {focused && transport.ready && !selected && opening
      ? <ChatOpening key={`opening-${stamp}`} enabled={opening.enabled} mediaEnabled={opening.media} accountScope={accountScope} threads={overviews} onSaved={reload} /> : null}
    <ThreadPosition.Provider value={position}>
    <ReviewReturn.Provider value={returnToReview}>
    <ThreadFixtureBrowser key={JSON.stringify([viewScope, visit])} chatScope={viewScope} refreshKey={focused && transport.ready ? readBoundary : null} filingReads={filingReads} listPending={!listCurrent} listFailed={listFailed} listPosition={listPosition} onReadDenied={retireThread} initialThreadId={
      entry === 'link' && linkScope.current !== transport.scopeGeneration && !threads.some(row => row.id === entryId)
        ? undefined : entryId}
      newThread={opening?.spawn ? { intent, onCreated: openCreated } : undefined}
      threads={threads} overviews={overviews} reader={reader} laneInventory={inventory} laneInventoryCurrent={inventoryCurrent}
      onComposer={onComposer} onSelection={select} onBack={onBack} onShow={onShow} onRefresh={refresh} localProjectionPending={localProjectionPending} drafts={drafts}
      onDraftChange={binding?.isCurrent() || away ? edit : undefined} intents={intents} remote={remote} onSend={send}
      mediaDraft={{stagingKey: selected ? stagingKey(selected) : undefined,
        revision: uploadRevision(), currentRevision: uploadRevision,
        take: revision => { if (binding && selected) takeInput(binding, selected, revision); },
        enabled: recordEnabled && supportsThreadMedia(showRef.current?.show), saved: savedMedia,
        remove: index => { if (selected) edit(selected, drafts[selected] ?? '', savedMedia?.attachments?.filter((_, i) => i !== index)); }}}
      sendEnabled={canSend} sendPending={busy && !!pendingInput.current} delivery={delivery} />
    </ReviewReturn.Provider>
    </ThreadPosition.Provider>
  </View>;
}

export default withTabScreen(withPlanFrame(ThreadsScreen));
