import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { uuid } from 'expo-modules-core';
import { ThreadFixtureBrowser, type FixtureThreadReader } from '../../src/components/threads/ThreadFixtureBrowser';
import { decodeThreadList, hasThreadAppendTarget, threadListRequest, threadShowRequest, threadTimelineRequest, type ThreadOverview, type ThreadShow } from '../../src/services/threadLedger';
import { threadOverviewViews } from '../../src/services/threadViewModels';
import { threadIntentStatus } from '../../src/services/threadTurnPresentation';
import { createThreadSendBinding, readThreadLedger, subscribeVoiceTransport, usePentacleStreamSelectorWhen, useThreadLaneInventoryCurrent, voiceTransportSnapshot } from '../../src/services/pentacleStream';
import type { ThreadIntentEntry } from '../../src/services/outboxStore';
import type { ThreadReadStatus } from '../../src/services/threadSendCoordinator';

type Binding = Awaited<ReturnType<typeof createThreadSendBinding>>;
type StampedShow = { show: ThreadShow; socketGeneration: number; scopeGeneration: number };
const newId = () => `thread-${uuid.v4()}`;

export default function ThreadsScreen({ initialThreadId }: { initialThreadId?: string } = {}) {
  const focused = useIsFocused();
  const transport = useSyncExternalStore(subscribeVoiceTransport, voiceTransportSnapshot, voiceTransportSnapshot);
  const inventory = usePentacleStreamSelectorWhen(focused, (state) => state.workLanes ?? null);
  const inventoryCurrent = useThreadLaneInventoryCurrent();
  const [overviews, setOverviews] = useState<readonly ThreadOverview[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const showRef = useRef<StampedShow | null>(null);
  const bindingRef = useRef<Binding | null>(null);
  const [binding, setBinding] = useState<Binding | null>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const draftRevisions = useRef<Record<string, string>>({});
  const [intents, setIntents] = useState<readonly ThreadIntentEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const sendToken = useRef(0);
  const statusInFlight = useRef(new Set<string>());
  const appliedStamp = useRef('');
  const [error, setError] = useState('');
  const [retryProofs, setRetryProofs] = useState<Readonly<Record<string, ThreadReadStatus>>>({});
  const stamp = `${transport.scopeGeneration}:${transport.socketGeneration}`;
  useEffect(() => {
    let active = true;
    showRef.current = null; bindingRef.current = null; selectedRef.current = null; busyRef.current = false;
    draftRevisions.current = {}; statusInFlight.current.clear(); sendToken.current += 1; appliedStamp.current = stamp;
    setBinding(null); setSelected(null); setDrafts({}); setIntents([]); setOverviews([]); setBusy(false); setError(''); setRetryProofs({});
    if (focused && transport.ready) void readThreadLedger(threadListRequest(), newId()).then((raw) => {
      if (!active) return;
      const result = decodeThreadList(raw);
      if (!result) throw new Error('Invalid thread list');
      setOverviews(result.threads);
    }).catch(() => { if (active) setError('Threads unavailable'); });
    return () => { active = false; showRef.current = null; bindingRef.current = null; selectedRef.current = null; };
  }, [focused, stamp, transport.ready]);
  const reader = useMemo<FixtureThreadReader>(() => {
    const socketGeneration = transport.socketGeneration, scopeGeneration = transport.scopeGeneration;
    const read = async (payload: Record<string, unknown>) => {
      const valid = () => { const now = voiceTransportSnapshot(); return now.ready && now.socketGeneration === socketGeneration && now.scopeGeneration === scopeGeneration; };
      if (!valid()) throw new Error('Thread authorization changed');
      const value = await readThreadLedger(payload, newId());
      if (!valid()) throw new Error('Thread authorization changed');
      return value;
    };
    return { show: (id) => read(threadShowRequest(id)), timeline: (id, cursor) => read(threadTimelineRequest(id, cursor)) };
  }, [stamp]);
  const threads = useMemo(() => threadOverviewViews(overviews, inventory, inventoryCurrent, () => ({ mark: '∿', color: '#baa0ff', lightColor: '#960ee7' })), [overviews, inventory, inventoryCurrent]);
  const select = useCallback((id: string | null) => {
    selectedRef.current = id; setSelected(id); showRef.current = null; bindingRef.current = null; busyRef.current = false;
    draftRevisions.current = {}; statusInFlight.current.clear(); sendToken.current += 1;
    setBusy(false); setBinding(null); setDrafts({}); setIntents([]); setError(''); setRetryProofs({});
  }, []);
  const updateIntents = useCallback((current: Binding, id: string) => {
    if (bindingRef.current !== current || !current.isCurrent() || selectedRef.current !== id) return;
    const state = current.snapshot();
    if (state) setIntents(state.threadIntents.filter((entry) => entry.intent.threadId === id));
  }, []);
  const reconcile = useCallback(async (current: Binding, id: string) => {
    const state = current.snapshot();
    if (!state || bindingRef.current !== current || selectedRef.current !== id) return;
    for (const entry of state.threadIntents.filter((item) => item.intent.threadId === id && item.intent.draftRevision)) {
      const revision = entry.intent.draftRevision!;
      const cleared = await current.clearDraftIfRevision(revision);
      if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id) return;
      if (cleared && draftRevisions.current[id] === revision) {
        const updated = current.snapshot();
        draftRevisions.current[id] = updated?.threadDraftRevisions?.[id] ?? newId();
        setDrafts((old) => ({ ...old, [id]: updated?.threadDrafts[id] ?? '' }));
      }
    }
    const pending = state.threadIntents.filter((entry) => entry.intent.threadId === id && entry.transportStarted && !entry.refusalCode && (!entry.state || entry.state === 'admitted' || entry.state === 'delivered'));
    for (const entry of pending) {
      if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id) return;
      const key = entry.intent.requestId;
      if (statusInFlight.current.has(key)) continue;
      statusInFlight.current.add(key);
      try { await current.coordinator.status(entry.intent); } catch { /* Unknown stays pending; no resend. */ }
      finally { statusInFlight.current.delete(key); }
      updateIntents(current, id);
    }
    updateIntents(current, id);
  }, [updateIntents]);
  const onShow = useCallback((id: string, show: ThreadShow | null) => {
    if (selectedRef.current !== id) return;
    const current = voiceTransportSnapshot();
    if (!current.ready) { showRef.current = null; setBinding(null); return; }
    const target = show ? { show, socketGeneration: current.socketGeneration, scopeGeneration: current.scopeGeneration } : null;
    showRef.current = target;
    if (bindingRef.current?.isCurrent()) return;
    let attempt: Binding | undefined;
    void createThreadSendBinding(() => showRef.current, id).then(async (next) => {
      attempt = next;
      if (selectedRef.current !== id || showRef.current !== target || !next.isCurrent()) return;
      bindingRef.current = next;
      let state = next.snapshot(); if (!state) return;
      // Intent persistence precedes dispatch. Recover that exact submitted revision even if no socket write happened.
      for (const entry of state.threadIntents.filter((item) => item.intent.threadId === id && item.intent.draftRevision)) {
        await next.clearDraftIfRevision(entry.intent.draftRevision!);
        if (!next.isCurrent() || bindingRef.current !== next || selectedRef.current !== id) return;
      }
      state = next.snapshot(); if (!state) return;
      const text = state.threadDrafts[id] ?? '';
      let revision = state.threadDraftRevisions?.[id];
      if (text && !revision) { revision = newId(); await next.setDraft(text, revision); }
      if (!next.isCurrent() || bindingRef.current !== next || selectedRef.current !== id) return;
      if (revision) draftRevisions.current[id] = revision;
      setDrafts({ [id]: text });
      setBinding(next);
      setIntents(state.threadIntents.filter((entry) => entry.intent.threadId === id));
      await reconcile(next, id);
    }).catch(() => {
      if (selectedRef.current === id && (!bindingRef.current || bindingRef.current === attempt)) {
        bindingRef.current = null; setBinding(null); setError('Thread unavailable');
      }
    });
  }, [reconcile]);
  const edit = useCallback((id: string, text: string) => {
    const current = bindingRef.current;
    if (!current?.isCurrent() || selectedRef.current !== id) return;
    const revision = newId(); draftRevisions.current[id] = revision;
    setDrafts((old) => ({ ...old, [id]: text }));
    void current.setDraft(text, revision).then(() => { if (bindingRef.current === current) setError((prior) => prior === 'Draft could not be saved' ? '' : prior); }).catch(() => { if (bindingRef.current === current) setError('Draft could not be saved'); });
  }, []);
  const send = useCallback((id: string, text: string) => {
    const current = bindingRef.current, target = showRef.current;
    if (busyRef.current || !current?.isCurrent() || selectedRef.current !== id || !target || !hasThreadAppendTarget(target.show, id, true) || !target.show.append_target || !text.trim()) return;
    const revision = draftRevisions.current[id] ?? newId(); draftRevisions.current[id] = revision;
    const intent = { threadId: id, requestId: newId(), input: text, draftRevision: revision, expectedLead: { ...target.show.append_target } };
    const token = ++sendToken.current;
    busyRef.current = true; setBusy(true); setError('');
    void (async () => {
      await current.setDraft(text, revision);
      if (!current.isCurrent() || bindingRef.current !== current) throw new Error('Thread authorization changed');
      return current.coordinator.send(intent, () => {
        if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id) return;
        const snapshot = current.snapshot();
        if (snapshot && draftRevisions.current[id] === revision && snapshot.threadDraftRevisions?.[id] !== revision) {
          draftRevisions.current[id] = snapshot.threadDraftRevisions?.[id] ?? newId();
          setDrafts((old) => ({ ...old, [id]: snapshot.threadDrafts[id] ?? '' }));
        }
        updateIntents(current, id);
        if (sendToken.current === token) { busyRef.current = false; setBusy(false); }
      });
    })().catch((failure) => {
      if (bindingRef.current !== current || !current.isCurrent()) return;
      const entry = current.snapshot()?.threadIntents.find((item) => item.intent.requestId === intent.requestId);
      const notSent = (failure as { definitive?: boolean })?.definitive || !entry || !entry.transportStarted || !!entry.refusalCode;
      setError(notSent ? 'Message was not sent' : 'Delivery unresolved');
    }).finally(() => {
      if (bindingRef.current !== current || !current.isCurrent()) return;
      updateIntents(current, id);
      if (sendToken.current === token) { busyRef.current = false; setBusy(false); }
    });
  }, [updateIntents]);
  const checkStatus = useCallback((entry: ThreadIntentEntry) => {
    const current = bindingRef.current, id = selectedRef.current;
    if (!current?.isCurrent() || !id || entry.intent.threadId !== id || statusInFlight.current.has(entry.intent.requestId)) return;
    statusInFlight.current.add(entry.intent.requestId);
    void current.coordinator.status(entry.intent).then((status) => {
      if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id) return;
      setRetryProofs((old) => ({ ...old, [entry.intent.requestId]: status }));
    }).catch(() => { if (bindingRef.current === current) setError('Delivery unresolved'); }).finally(() => {
      statusInFlight.current.delete(entry.intent.requestId); updateIntents(current, id);
    });
  }, [updateIntents]);
  const retry = useCallback((entry: ThreadIntentEntry) => {
    const current = bindingRef.current, id = selectedRef.current, proof = retryProofs[entry.intent.requestId];
    if (!current?.isCurrent() || !id || !proof || proof.state !== 'not_delivered' || statusInFlight.current.has(entry.intent.requestId)) return;
    statusInFlight.current.add(entry.intent.requestId);
    setRetryProofs((old) => { const next = { ...old }; delete next[entry.intent.requestId]; return next; });
    void current.coordinator.retry(entry.intent, newId(), proof, () => updateIntents(current, id)).catch(() => { if (bindingRef.current === current) setError('Retry could not be confirmed'); }).finally(() => {
      statusInFlight.current.delete(entry.intent.requestId); updateIntents(current, id);
    });
  }, [retryProofs, updateIntents]);
  const resume = useCallback((entry: ThreadIntentEntry) => {
    const current = bindingRef.current, id = selectedRef.current;
    if (!current?.isCurrent() || !id || entry.transportStarted || entry.refusalCode || statusInFlight.current.has(entry.intent.requestId)) return;
    statusInFlight.current.add(entry.intent.requestId);
    void current.coordinator.resumeUnstarted(entry.intent, () => updateIntents(current, id)).catch(() => { if (bindingRef.current === current) setError('Message was not sent'); }).finally(() => {
      statusInFlight.current.delete(entry.intent.requestId); updateIntents(current, id);
    });
  }, [updateIntents]);
  const refresh = useCallback((id: string) => {
    if (selectedRef.current !== id) return;
    const current = bindingRef.current;
    if (current?.isCurrent()) void reconcile(current, id);
    else if (showRef.current) onShow(id, showRef.current.show);
  }, [onShow, reconcile]);
  const targetMatches = (entry: ThreadIntentEntry) => !!binding?.isCurrent() && !!selected && !!showRef.current && hasThreadAppendTarget(showRef.current.show, selected, true) && showRef.current.show.append_target?.stream_id === entry.intent.expectedLead.stream_id && showRef.current.show.append_target?.generation === entry.intent.expectedLead.generation;
  const submittedRevision = !!selected && !!draftRevisions.current[selected] && intents.some((entry) => entry.intent.draftRevision === draftRevisions.current[selected]);
  const canSend = !!binding?.isCurrent() && !!selected && !!showRef.current && hasThreadAppendTarget(showRef.current.show, selected, true) && !submittedRevision && error !== 'Draft could not be saved';
  if (!focused || !transport.ready || appliedStamp.current !== stamp) return <View style={{ flex: 1 }} />;
  return <View style={{ flex: 1 }}>
    {error ? <Text accessibilityRole="alert">{error}</Text> : null}
    {intents.length ? <ScrollView style={{ maxHeight: 120 }} keyboardShouldPersistTaps="handled">{intents.map((entry, index) => <View key={entry.intent.requestId}>
      <Text>{`Message ${index + 1} · ${threadIntentStatus(entry)}`}</Text>
      {!entry.transportStarted && !entry.refusalCode ? <Pressable accessibilityRole="button" accessibilityLabel={`Resume message ${index + 1}`} accessibilityState={{ disabled: !targetMatches(entry) }} disabled={!targetMatches(entry)} onPress={() => resume(entry)}><Text>Resume</Text></Pressable> : null}
      {entry.transportStarted && !entry.refusalCode && (!entry.state || entry.state === 'not_delivered') ? <Pressable accessibilityRole="button" accessibilityLabel={`Check delivery status for message ${index + 1}`} onPress={() => checkStatus(entry)}><Text>Check status</Text></Pressable> : null}
      {entry.state === 'not_delivered' && retryProofs[entry.intent.requestId]?.state === 'not_delivered' ? <Pressable accessibilityRole="button" accessibilityLabel={`Retry message ${index + 1}`} accessibilityState={{ disabled: !targetMatches(entry) }} disabled={!targetMatches(entry)} onPress={() => retry(entry)}><Text>Retry</Text></Pressable> : null}
    </View>)}</ScrollView> : null}
    <ThreadFixtureBrowser key={stamp} initialThreadId={initialThreadId} threads={threads} overviews={overviews} reader={reader} laneInventory={inventory} laneInventoryCurrent={inventoryCurrent} onSelection={select} onShow={onShow} onRefresh={refresh} drafts={drafts} onDraftChange={binding?.isCurrent() ? edit : undefined} intents={intents} onSend={send} sendEnabled={canSend} sendPending={busy} />
  </View>;
}
