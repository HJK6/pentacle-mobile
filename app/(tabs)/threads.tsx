import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { uuid } from 'expo-modules-core';
import { ThreadFixtureBrowser, type FixtureThreadReader } from '../../src/components/threads/ThreadFixtureBrowser';
import { decodeThreadList, hasThreadAppendTarget, threadListRequest, threadShowRequest, threadTimelineRequest, type ThreadOverview, type ThreadShow } from '../../src/services/threadLedger';
import { threadOverviewViews } from '../../src/services/threadViewModels';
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
  const draftsRef = useRef(drafts); draftsRef.current = drafts;
  const [intents, setIntents] = useState<readonly ThreadIntentEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const appliedStamp = useRef('');
  const [error, setError] = useState('');
  const [retryProof, setRetryProof] = useState<ThreadReadStatus | null>(null);
  const stamp = `${transport.scopeGeneration}:${transport.socketGeneration}`;
  useEffect(() => {
    let active = true;
    showRef.current = null; bindingRef.current = null; selectedRef.current = null; busyRef.current = false;
    appliedStamp.current = stamp;
    setBinding(null); setSelected(null); setDrafts({}); setIntents([]); setOverviews([]); setBusy(false); setError(''); setRetryProof(null);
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
    setBusy(false); setBinding(null); setDrafts({}); setIntents([]); setError(''); setRetryProof(null);
  }, []);
  const onShow = useCallback((id: string, show: ThreadShow | null) => {
    if (selectedRef.current !== id) return;
    const current = voiceTransportSnapshot();
    if (!current.ready) { showRef.current = null; setBinding(null); return; }
    const target = show ? { show, socketGeneration: current.socketGeneration, scopeGeneration: current.scopeGeneration } : null;
    showRef.current = target;
    if (bindingRef.current?.isCurrent()) return;
    void createThreadSendBinding(() => showRef.current, id).then(async (next) => {
      if (selectedRef.current !== id || showRef.current !== target || !next.isCurrent()) return;
      bindingRef.current = next; setBinding(next);
      const state = next.snapshot(); if (!state) return;
      setDrafts({ [id]: state.threadDrafts[id] ?? '' });
      setIntents(state.threadIntents.filter((entry) => entry.intent.threadId === id));
      for (const entry of state.threadIntents.filter((item) => item.intent.threadId === id && item.transportStarted && (!item.state || item.state === 'admitted' || item.state === 'delivered'))) {
        try { await next.coordinator.status(entry.intent); } catch { /* Keep unresolved; do not resend. */ }
        if (!next.isCurrent() || selectedRef.current !== id) return;
      }
      const updated = next.snapshot();
      if (updated && selectedRef.current === id) setIntents(updated.threadIntents.filter((entry) => entry.intent.threadId === id));
    }).catch(() => { if (selectedRef.current === id) setError('Thread unavailable'); });
  }, []);
  const edit = useCallback((id: string, text: string) => {
    const current = bindingRef.current;
    if (!current?.isCurrent() || selectedRef.current !== id) return;
    setDrafts((old) => ({ ...old, [id]: text }));
    void current.setDraft(text).then(() => { if (bindingRef.current === current) setError((prior) => prior === 'Draft could not be saved' ? '' : prior); }).catch(() => { if (bindingRef.current === current) setError('Draft could not be saved'); });
  }, []);
  const send = useCallback((id: string, text: string) => {
    const current = bindingRef.current, target = showRef.current;
    if (busyRef.current || !current?.isCurrent() || selectedRef.current !== id || !target || !hasThreadAppendTarget(target.show, id, true) || !target.show.append_target || !text.trim()) return;
    const intent = { threadId: id, requestId: newId(), input: text, expectedLead: { ...target.show.append_target } };
    busyRef.current = true; setBusy(true); setError('');
    void current.coordinator.send(intent).then(async (result) => {
      if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id) return;
      if (result.kind === 'admitted' && draftsRef.current[id] === text) {
        await current.setDraft('');
        if (current.isCurrent() && bindingRef.current === current && draftsRef.current[id] === text) setDrafts((old) => ({ ...old, [id]: '' }));
      }
    }).catch(() => { if (bindingRef.current === current) setError('Delivery unresolved'); }).finally(() => {
      if (bindingRef.current !== current || !current.isCurrent()) return;
      const state = current.snapshot(); if (state) setIntents(state.threadIntents.filter((entry) => entry.intent.threadId === id));
      busyRef.current = false; setBusy(false);
    });
  }, []);
  const uncertain = intents.find((entry) => entry.intent.threadId === selected && entry.transportStarted && (!entry.state || entry.state === 'not_delivered') && !intents.some((next) => next.intent.retryOf === entry.intent.requestId));
  const checkStatus = useCallback(() => {
    const current = bindingRef.current, entry = uncertain, id = selectedRef.current;
    if (!current?.isCurrent() || !entry || !id || busyRef.current) return;
    busyRef.current = true; setBusy(true); setRetryProof(null);
    void current.coordinator.status(entry.intent).then(async (status) => {
      if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id) return;
      if (status.state === 'not_delivered') setRetryProof(status);
      if (status.state === 'unknown') setError('Delivery unresolved');
      else {
        setError('');
        if (status.state !== 'not_delivered' && draftsRef.current[id] === entry.intent.input) {
          await current.setDraft('');
          if (current.isCurrent() && bindingRef.current === current && draftsRef.current[id] === entry.intent.input) setDrafts((old) => ({ ...old, [id]: '' }));
        }
      }
    }).catch(() => { if (bindingRef.current === current) setError('Delivery unresolved'); }).finally(() => {
      if (bindingRef.current !== current || !current.isCurrent()) return;
      const state = current.snapshot(); if (state) setIntents(state.threadIntents.filter((item) => item.intent.threadId === id));
      busyRef.current = false; setBusy(false);
    });
  }, [uncertain]);
  const retry = useCallback(() => {
    const current = bindingRef.current, entry = uncertain, proof = retryProof, id = selectedRef.current;
    if (!current?.isCurrent() || !entry || !proof || !id || busyRef.current) return;
    busyRef.current = true; setBusy(true); setRetryProof(null);
    void current.coordinator.retry(entry.intent, newId(), proof).then(async (result) => {
      if (!current.isCurrent() || bindingRef.current !== current || selectedRef.current !== id) return;
      if (result.kind === 'admitted' && draftsRef.current[id] === entry.intent.input) {
        await current.setDraft('');
        if (current.isCurrent() && bindingRef.current === current && draftsRef.current[id] === entry.intent.input) setDrafts((old) => ({ ...old, [id]: '' }));
      }
      setError('');
    }).catch(() => { if (bindingRef.current === current) setError('Delivery unresolved'); }).finally(() => {
      if (bindingRef.current !== current || !current.isCurrent()) return;
      const state = current.snapshot(); if (state) setIntents(state.threadIntents.filter((item) => item.intent.threadId === id));
      busyRef.current = false; setBusy(false);
    });
  }, [uncertain, retryProof]);
  const unresolved = !!uncertain;
  const canSend = !!binding?.isCurrent() && !!selected && !!showRef.current && hasThreadAppendTarget(showRef.current.show, selected, true) && !unresolved && !error;
  if (!focused || !transport.ready || appliedStamp.current !== stamp) return <View style={{ flex: 1 }} />;
  return <View style={{ flex: 1 }}>
    {error ? <Text accessibilityRole="alert">{error}</Text> : null}
    {uncertain ? <View><Text>{uncertain.state === 'not_delivered' ? 'Not delivered' : 'Delivery unresolved'}</Text><Pressable accessibilityRole="button" accessibilityLabel="Check delivery status" disabled={busy} onPress={checkStatus}><Text>Check status</Text></Pressable>{retryProof?.state === 'not_delivered' ? <Pressable accessibilityRole="button" accessibilityLabel="Retry message" disabled={busy} onPress={retry}><Text>Retry</Text></Pressable> : null}</View> : null}
    <ThreadFixtureBrowser key={stamp} initialThreadId={initialThreadId} threads={threads} overviews={overviews} reader={reader} laneInventory={inventory} laneInventoryCurrent={inventoryCurrent} onSelection={select} onShow={onShow} drafts={drafts} onDraftChange={binding?.isCurrent() ? edit : undefined} onSend={send} sendEnabled={canSend} sendPending={busy} />
  </View>;
}
