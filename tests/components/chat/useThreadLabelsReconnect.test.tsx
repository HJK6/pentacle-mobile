// Thread labels through a plain drop: the last labels proven for the account stay
// until the new connection's first list answer, which replaces them in one update.
// Made-up threads only.
const mockTransport = {snap:{ready:true, scopeGeneration:1, socketGeneration:1}};
const setTransport = (patch: Partial<typeof mockTransport.snap>) => { mockTransport.snap = {...mockTransport.snap, ...patch}; };
const mockListeners = new Set<() => void>();
const mockDenials = new Set<(id: string) => void>();
const mockLists: string[][] = [];
const mockGone = new Set<string>();
// One store state, as the real store keeps between updates: selectors return the same values on each render.
const mockStore = {sessions:[], workLanes:null};
jest.mock('../../../src/services/pentacleStream', () => ({
  subscribeVoiceTransport: (fn: () => void) => { mockListeners.add(fn); return () => mockListeners.delete(fn); },
  voiceTransportSnapshot: () => mockTransport.snap,
  usePentacleStreamSelectorWhen: (_on: boolean, select: (s: object) => unknown) => select(mockStore),
  threadLaneInventoryCurrent: () => mockTransport.snap.ready,
  getPentacleStreamState: () => ({sessions:[]}),
  invalidateAssistantThreadOrigins: jest.fn(),
  subscribeChatDenial: (fn: (id: string) => void) => { mockDenials.add(fn); return () => mockDenials.delete(fn); },
  readThreadLedger: jest.fn(async (request: {type: string; thread_id?: string}) => {
    if (request.type === 'browse') return {threads:mockLists.shift() ?? []};
    if (mockGone.has(request.thread_id!)) throw new Error('thread_not_found');
    return {thread_id:request.thread_id};
  }),
}));
jest.mock('../../../src/services/threadLedger', () => ({
  threadBrowseRequest: () => ({type:'browse'}),
  threadShowRequest: (id: string) => ({type:'show', thread_id:id}),
  decodeThreadList: (list: {threads: string[]}) => ({threads:list.threads.map(id => ({id}))}),
  decodeThreadShow: (show: {thread_id: string}) => ({thread_id:show.thread_id, title:'Made-up ' + show.thread_id,
    merged_into:null, canonical_thread_id:show.thread_id, state:'open', chat:null, lead:null}),
  threadReadAccessDenied: () => false,
  hasThreadAppendTarget: () => false,
}));
jest.mock('../../../src/services/threadViewModels', () => ({
  threadLaneDecoration: () => ({}),
  threadOverviewViews: (rows: {id?: string; thread_id?: string}[], _i: unknown, current: boolean) =>
    rows.map(row => ({id:row.id ?? row.thread_id, mark:'#', color:current ? 'gold' : 'grey', lightColor:'gold'})),
}));
jest.mock('../../../constants/themes', () => ({useActiveTheme: () => ({palette:{muted:'grey'}, scheme:'dark'})}));
jest.mock('expo-modules-core', () => ({uuid:{v4: () => 'made-up-id'}}));
jest.mock('pentacle-chat-core', () => ({canWriteThreadRecord: () => false}));

import React, { Suspense, startTransition } from 'react';
import { act, render, renderHook } from '@testing-library/react-native';
import { useThreadLabels } from '../../../src/components/chat/useThreadLabels';

const a = 'thr-' + 'a'.repeat(32), b = 'thr-' + 'b'.repeat(32);
const rows = [{threadOrigin:{direction:'for' as const, threadIds:[a]}}, {threadOrigin:{direction:'for' as const, threadIds:[b]}}];
const shown = (labels: Map<string, {title: string; color: string}>) => [...labels.values()].map(l => `${l.title}:${l.color}`);
const notify = () => act(() => { for (const fn of mockListeners) fn(); });
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });

async function start() {
  mockLists.push([a, b]);
  const view = renderHook(() => useThreadLabels('home:assistant', true, rows));
  await flush();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
  return view;
}
async function drop() {
  setTransport({ready:false, socketGeneration:mockTransport.snap.socketGeneration + 1});
  await notify();
}
async function reconnect(list?: string[]) {
  if (list) mockLists.push(list);
  setTransport({ready:true, socketGeneration:mockTransport.snap.socketGeneration + 1});
  await notify();
}

beforeEach(() => {
  setTransport({ready:true, scopeGeneration:1, socketGeneration:1});
  mockLists.length = 0;
  mockGone.clear();
});

test('labels stay unchanged across a close and a reconnect until the new list answers, which replaces them', async () => {
  const view = await start();
  await drop();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
  let resolveList!: () => void;
  const read = require('../../../src/services/pentacleStream').readThreadLedger as jest.Mock;
  read.mockImplementationOnce(() => new Promise(resolve => { resolveList = () => resolve({threads:[a, b]}); }));
  await reconnect();
  await flush();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
  mockGone.add(b);
  await act(async () => resolveList());
  await flush();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`]);
});

// The new connection's read replaces the held labels in one update. A label stays only for a linked thread whose
// exact show that read authorized; the list decides marks and collisions, not whether the label exists.
test('a thread whose exact show is no longer available loses its label when the new list answers', async () => {
  const view = await start();
  await drop();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
  mockGone.add(b);
  await reconnect([a]);
  await flush();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`]);
});

test('a thread the new list omits keeps a label from its freshly authorized exact show', async () => {
  const view = await start();
  await drop();
  await reconnect([a]);
  await flush();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
});

test('a denial clears the labels at once', async () => {
  const view = await start();
  await act(() => { for (const fn of mockDenials) fn(a); });
  expect(shown(view.result.current)).toEqual([]);
  await drop();
  expect(shown(view.result.current)).toEqual([]);
});

test('inactive and then active again shows no label until the list answers', async () => {
  let active = true;
  const read = require('../../../src/services/pentacleStream').readThreadLedger as jest.Mock;
  mockLists.push([a, b]);
  const view = renderHook(() => useThreadLabels('home:assistant', active, rows));
  await flush();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
  active = false;
  view.rerender({});
  expect(shown(view.result.current)).toEqual([]);
  let resolveList!: () => void;
  read.mockImplementationOnce(() => new Promise(resolve => { resolveList = () => resolve({threads:[a, b]}); }));
  active = true;
  view.rerender({});
  await flush();
  expect(shown(view.result.current)).toEqual([]);
  await act(async () => resolveList());
  await flush();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
});

test('a changed credential or account clears the labels at once', async () => {
  const view = await start();
  await drop();
  setTransport({scopeGeneration:2});
  await notify();
  expect(shown(view.result.current)).toEqual([]);
});

// A render React abandons (here a transition that suspends) must not end the hold: only a committed departure does.
test('an abandoned render that leaves the chat does not end the hold for a later drop', async () => {
  mockLists.push([a, b]);
  const seen: string[][] = [];
  const never = new Promise<never>(() => {});
  function Probe({active, suspend}: {active: boolean; suspend: boolean}) {
    const labels = useThreadLabels('home:assistant', active, rows);
    if (suspend) throw never;
    seen.push(shown(labels));
    return null;
  }
  const view = render(<Suspense fallback={null}><Probe active suspend={false} /></Suspense>);
  await flush();
  expect(seen.at(-1)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
  await act(async () => { startTransition(() => view.rerender(<Suspense fallback={null}><Probe active={false} suspend /></Suspense>)); });
  await flush();
  // The transition is still waiting: the committed chat is the active one.
  expect(seen.at(-1)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
  view.rerender(<Suspense fallback={null}><Probe active suspend={false} /></Suspense>);
  await drop();
  expect(seen.at(-1)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
  view.unmount();
});
