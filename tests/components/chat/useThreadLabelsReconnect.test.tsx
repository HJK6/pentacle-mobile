// Thread labels through a plain drop: the last labels proven for the account stay
// until the new connection's first list answer, which replaces them in one update.
// Made-up threads only.
const mockTransport = {snap:{ready:true, scopeGeneration:1, socketGeneration:1}};
const setTransport = (patch: Partial<typeof mockTransport.snap>) => { mockTransport.snap = {...mockTransport.snap, ...patch}; };
const mockListeners = new Set<() => void>();
const mockDenials = new Set<(id: string) => void>();
type MockRow = string | {id: string; title: string};
const mockLists: MockRow[][] = [];
const mockGone = new Set<string>();
const mockNotices = new Set<() => void>();
const mockIdentity = {epoch:1};
const mockReads: string[] = [];
const mockTitles = new Map<string, string>();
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
  subscribeAssistantOriginsChanged: (fn: () => void) => { mockNotices.add(fn); return () => mockNotices.delete(fn); },
  assistantHomeIdentity: () => mockIdentity.epoch,
  readThreadLedger: jest.fn(async (request: {type: string; thread_id?: string}) => {
    mockReads.push(request.type === 'browse' ? 'list' : 'record:' + request.thread_id);
    if (request.type === 'browse') return {threads:mockLists.shift() ?? []};
    if (mockGone.has(request.thread_id!)) throw Object.assign(new Error('thread_not_found'), {code:'thread_not_found'});
    return {thread_id:request.thread_id, title:mockTitles.get(request.thread_id!)};
  }),
}));
jest.mock('../../../src/services/threadLedger', () => ({
  threadBrowseRequest: () => ({type:'browse'}),
  threadShowRequest: (id: string) => ({type:'show', thread_id:id}),
  decodeThreadList: (list: {threads: MockRow[]}) => ({threads:list.threads.map(row => typeof row === 'string'
    ? {thread_id:row, id:row, title:'Made-up ' + row, state:'open', canonical_thread_id:row, merged_into:null}
    : {thread_id:row.id, id:row.id, title:row.title, state:'open', canonical_thread_id:row.id, merged_into:null})}),
  decodeThreadShow: (show: {thread_id: string; title?: string}) => ({thread_id:show.thread_id, title:show.title ?? 'Made-up ' + show.thread_id,
    merged_into:null, canonical_thread_id:show.thread_id, state:'open', chat:null, lead:null}),
  threadReadAccessDenied: (error: {code?: string}) => error.code === 'thread_not_found',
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
import { noteThreadRecord, tapScope, useThreadLabels } from '../../../src/components/chat/useThreadLabels';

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
async function reconnect(list?: MockRow[]) {
  if (list) mockLists.push(list);
  setTransport({ready:true, socketGeneration:mockTransport.snap.socketGeneration + 1});
  await notify();
}

beforeEach(() => {
  setTransport({ready:true, scopeGeneration:1, socketGeneration:1});
  mockLists.length = 0;
  mockGone.clear();
  mockIdentity.epoch = 1;
  mockReads.length = 0;
  mockTitles.clear();
});
const listReads = () => mockReads.filter(r => r === 'list').length;
const recordReads = () => mockReads.filter(r => r.startsWith('record:')).map(r => r.slice('record:'.length));

test('labels stay unchanged across a close and a reconnect until the new list answers; a thread that left it and is gone loses its label', async () => {
  const view = await start();
  await drop();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
  let resolveList!: () => void;
  const read = require('../../../src/services/pentacleStream').readThreadLedger as jest.Mock;
  read.mockImplementationOnce(() => new Promise(resolve => { resolveList = () => resolve({threads:[a]}); }));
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
  mockReads.length = 0;
  await reconnect([a]);
  await flush();
  expect([listReads(), recordReads()]).toEqual([1, [b]]);
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
});

test('an exact denial clears that label immediately and leaves its neighbour alone through a drop', async () => {
  const view = await start();
  await act(() => { for (const fn of mockDenials) fn(a); });
  expect(shown(view.result.current)).toEqual([`Made-up ${b}:gold`]);
  await drop();
  expect(shown(view.result.current)).toEqual([`Made-up ${b}:gold`]);
});

test('a transient list or record failure keeps display until an exact refusal', async () => {
  const view = await start();
  const read = require('../../../src/services/pentacleStream').readThreadLedger as jest.Mock;
  read.mockRejectedValueOnce(new Error('List timed out'));
  await notice();
  await flush();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
  read.mockResolvedValueOnce({threads:[a]}).mockRejectedValueOnce(new Error('Record timed out'));
  await notice();
  await flush();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
  mockGone.add(b);
  mockLists.push([a]);
  await notice();
  await flush();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`]);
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

// The labels poll: records are read once per account and front desk identity and again only for a thread whose
// list row changed, that left the list or that was never in it; the list once per connection, on a changed notice
// and every 120 seconds while the chat is focused. Exact counts.
const c = 'thr-' + 'c'.repeat(32);
const twenty = Array.from({length:20}, (_, i) => 'thr-' + String(i).padStart(32, '0'));
const linkedTo = (list: string[]) => list.map(id => ({threadOrigin:{direction:'for' as const, threadIds:[id]}}));
async function reconnectedReads(list: MockRow[]) {
  await drop();
  mockReads.length = 0;
  await reconnect(list);
  await flush();
  return [listReads(), recordReads()];
}

test.each([true, false])('idle with 20 links for five minutes (focused %s): only the list, every 120 seconds, and only while focused', async focused => {
  jest.useFakeTimers();
  for (let n = 0; n < 4; n++) mockLists.push(twenty);
  const rendered = renderHook(() => useThreadLabels('home:assistant', focused, linkedTo(twenty)));
  await flush();
  expect([listReads(), recordReads().length]).toEqual(focused ? [1, 20] : [0, 0]);
  mockReads.length = 0;
  for (let t = 0; t < 300_000; t += 5000) { await act(async () => { jest.advanceTimersByTime(5000); }); await flush(); }
  expect([listReads(), recordReads()]).toEqual(focused ? [2, []] : [0, []]);
  rendered.unmount();
  jest.useRealTimers();
});

test('a reconnect of the same identity with nothing changed reads the list and no record', async () => {
  const view = await start();
  expect(await reconnectedReads([a, b])).toEqual([1, []]);
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
});

test('a reconnect with one rename reads the list and that one record', async () => {
  const view = await start();
  mockTitles.set(a, 'Renamed ' + a);
  expect(await reconnectedReads([{id:a, title:'Renamed ' + a}, b])).toEqual([1, [a]]);
  expect(shown(view.result.current)).toEqual([`Renamed ${a}:gold`, `Made-up ${b}:gold`]);
});

test('a thread gone from the list whose record is refused loses its label', async () => {
  const view = await start();
  mockGone.add(b);
  expect(await reconnectedReads([a])).toEqual([1, [b]]);
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`]);
});

test('a linked thread outside the list is read again on every reconnect', async () => {
  mockLists.push([a, b]);
  const view = renderHook(() => useThreadLabels('home:assistant', true, linkedTo([a, b, c])));
  await flush();
  expect(recordReads().sort()).toEqual([a, b, c].sort());
  expect(await reconnectedReads([a, b])).toEqual([1, [c]]);
  expect(await reconnectedReads([a, b])).toEqual([1, [c]]);
  expect(shown(view.result.current)).toHaveLength(3);
});

test.each(['identity', 'account'])('another front desk %s reads every record again', async kind => {
  await start();
  await drop();
  if (kind === 'identity') mockIdentity.epoch = 2;
  else setTransport({scopeGeneration:2});
  mockReads.length = 0;
  await reconnect([a, b]);
  await flush();
  expect([listReads(), recordReads().sort()]).toEqual([1, [a, b].sort()]);
});

test('a new linked row reads only its own record', async () => {
  let linked = [a, b];
  mockLists.push([a, b, c]);
  const view = renderHook(() => useThreadLabels('home:assistant', true, linkedTo(linked)));
  await flush();
  mockReads.length = 0;
  linked = [a, b, c];
  view.rerender({});
  await flush();
  expect([listReads(), recordReads()]).toEqual([0, [c]]);
  expect(shown(view.result.current)).toHaveLength(3);
});

test('a changed notice reads the list and then only the changed rows', async () => {
  const view = await start();
  mockReads.length = 0;
  mockTitles.set(b, 'Renamed ' + b);
  mockLists.push([a, {id:b, title:'Renamed ' + b}]);
  await act(async () => { for (const fn of mockNotices) fn(); });
  await flush();
  expect([listReads(), recordReads()]).toEqual([1, [b]]);
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Renamed ${b}:gold`]);
});

// Finding 5: a record read commits only while the hook is live, on the same proof and identity, and never over a
// record a tap placed since it started.
const record = (id: string, title: string) => ({thread_id:id, title, merged_into:null, canonical_thread_id:id,
  state:'open', chat:null, lead:null}) as never;
// The next record read of b waits; the returned function answers it with an older record.
function holdRecordOf(id: string) {
  const read = require('../../../src/services/pentacleStream').readThreadLedger as jest.Mock;
  const original = read.getMockImplementation()!;
  let answer: (() => void) | undefined;
  read.mockImplementation((request: {type: string; thread_id?: string}) => {
    if (answer || request.type !== 'show' || request.thread_id !== id) return original(request);
    mockReads.push('record:' + id);
    return new Promise(resolve => { answer = () => resolve({thread_id:id, title:'Older record of ' + id}); });
  });
  return {answer: () => act(async () => answer!()), restore: () => read.mockImplementation(original)};
}
const notice = () => act(async () => { for (const fn of mockNotices) fn(); });

test('a record a reply tap placed is not overwritten by an older record read that answers after it', async () => {
  const view = await start();
  const held = holdRecordOf(b);
  try {
    mockLists.push([a, {id:b, title:'Renamed ' + b}]);
    await notice();
    await flush();
    expect(recordReads()).toContain(b);
    await act(async () => noteThreadRecord(b, record(b, 'Tapped record of ' + b), tapScope()));
    expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Tapped record of ${b}:gold`]);
    await held.answer();
    await flush();
    expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Tapped record of ${b}:gold`]);
  } finally { held.restore(); }
});

test('a record read begun before the linked rows changed does not overwrite the newer record', async () => {
  let linked = [a, b];
  mockLists.push([a, b]);
  const view = renderHook(() => useThreadLabels('home:assistant', true, linkedTo(linked)));
  await flush();
  const held = holdRecordOf(b);
  try {
    mockTitles.set(b, 'Newer record of ' + b);
    const renamed = [a, {id:b, title:'Renamed ' + b}];
    mockLists.push(renamed);
    await notice();
    await flush();
    linked = [a, b, c];
    view.rerender({});
    await flush();
    expect(shown(view.result.current)).toContain(`Newer record of ${b}:gold`);
    await held.answer();
    await flush();
    // The next list read, with the same rows, reads no record and shows the newer one.
    mockReads.length = 0;
    mockLists.push(renamed);
    await notice();
    await flush();
    expect(recordReads().filter(id => id === b)).toEqual([]);
    expect(shown(view.result.current)).toContain(`Newer record of ${b}:gold`);
  } finally { held.restore(); }
});

// Finding 6: a tap refused while the new connection's list is still out keeps its record for that list.
test('a record a tap reads during a reconnect, before the new list answers, is the one the list shows', async () => {
  const view = await start();
  await drop();
  const read = require('../../../src/services/pentacleStream').readThreadLedger as jest.Mock;
  let resolveList!: () => void;
  read.mockImplementationOnce(() => new Promise(resolve => { resolveList = () => resolve({threads:[a, b]}); }));
  mockReads.length = 0;
  await reconnect();
  await flush();
  await act(async () => noteThreadRecord(b, record(b, 'Tapped record of ' + b), tapScope()));
  await act(async () => resolveList());
  await flush();
  expect(recordReads()).toEqual([]);
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Tapped record of ${b}:gold`]);
});

// Finding 12: the 120 second list clock is not restarted by a new linked row; the row itself reads no list.
test('a new linked thread every 90 seconds does not postpone the list read', async () => {
  jest.useFakeTimers();
  const added = Array.from({length:4}, (_, i) => 'thr-' + String(i + 50).padStart(32, '0'));
  let linked = [a];
  // The new threads are in the list, so a list read does not read their records again.
  for (let n = 0; n < 6; n++) mockLists.push([a, ...added]);
  const view = renderHook(() => useThreadLabels('home:assistant', true, linkedTo(linked)));
  await flush();
  mockReads.length = 0;
  for (let t = 5000; t <= 270_000; t += 5000) {
    await act(async () => { jest.advanceTimersByTime(5000); });
    await flush();
    if (t % 90_000 === 0) { linked = [...linked, added[t / 90_000]]; view.rerender({}); await flush(); }
  }
  // Lists at 120 and 240 seconds; each new row read only its own record.
  expect(listReads()).toBe(2);
  expect(recordReads().filter(id => added.includes(id))).toEqual(added.slice(1, 4));
  view.unmount();
  jest.useRealTimers();
});


// Finding 5, its drop: a closing connection rejects the record read out on it, and on a liveness close that
// rejection comes before the hook hears of the drop. A transport error is no evidence about the thread.
test('a record read rejected by a closing connection keeps the held record for the reconnect list', async () => {
  const view = await start();
  const read = require('../../../src/services/pentacleStream').readThreadLedger as jest.Mock;
  const original = read.getMockImplementation()!;
  let refuse: (() => void) | undefined;
  read.mockImplementation((request: {type: string; thread_id?: string}) => {
    if (refuse || request.type !== 'show' || request.thread_id !== b) return original(request);
    mockReads.push('record:' + b);
    return new Promise((_, reject) => { refuse = () => reject(new Error('Pentacle stream disconnected')); });
  });
  try {
    mockLists.push([a, {id:b, title:'Renamed ' + b}]);
    await notice();
    await flush();
    expect(recordReads()).toContain(b);
    // The connection closes and its pending read is rejected before the transport listeners are told.
    setTransport({ready:false, socketGeneration:mockTransport.snap.socketGeneration + 1});
    await act(async () => refuse!());
    await flush();
    await notify();
    expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
    // The same identity reconnects and its list shows the row the held record was read against.
    mockReads.length = 0;
    await reconnect([a, b]);
    await flush();
    expect([listReads(), recordReads()]).toEqual([1, []]);
    expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
  } finally { read.mockImplementation(original); }
});

// A list read rejected by a closing connection, before the hook hears of the drop, is no evidence about the
// threads: the labels stay drawn and the reconnect's list replaces them.
test('a list read rejected by a closing connection keeps the labels until the reconnect list answers', async () => {
  const view = await start();
  const read = require('../../../src/services/pentacleStream').readThreadLedger as jest.Mock;
  let refuse!: () => void;
  read.mockImplementationOnce((request: {type: string}) => {
    mockReads.push(request.type === 'browse' ? 'list' : 'record');
    return new Promise((_, reject) => { refuse = () => reject(new Error('Pentacle stream disconnected')); });
  });
  await notice();
  await flush();
  setTransport({ready:false, socketGeneration:mockTransport.snap.socketGeneration + 1});
  await act(async () => refuse());
  await flush();
  await notify();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Made-up ${b}:gold`]);
  mockTitles.set(b, 'Renamed ' + b);
  await reconnect([a, {id:b, title:'Renamed ' + b}]);
  await flush();
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Renamed ${b}:gold`]);
});

// A list read whose answer a membership change dropped stays owed: the next effect reads the list again.
test('a list read out across a membership change is read again, and the labels show that list', async () => {
  let linked = [a, b];
  mockLists.push([a, b]);
  const view = renderHook(() => useThreadLabels('home:assistant', true, linkedTo(linked)));
  await flush();
  const read = require('../../../src/services/pentacleStream').readThreadLedger as jest.Mock;
  const renamed = [a, {id:b, title:'Renamed ' + b}, c];
  let answer!: () => void;
  read.mockImplementationOnce(() => {
    mockReads.push('list');
    return new Promise(resolve => { answer = () => resolve({threads:renamed}); });
  });
  mockTitles.set(b, 'Renamed ' + b);
  await notice();
  await flush();
  mockReads.length = 0;
  mockLists.push(renamed);
  linked = [a, b, c];
  view.rerender({});
  await flush();
  await act(async () => answer());
  await flush();
  expect(listReads()).toBe(1);
  expect(shown(view.result.current)).toEqual([`Made-up ${a}:gold`, `Renamed ${b}:gold`, `Made-up ${c}:gold`]);
});
