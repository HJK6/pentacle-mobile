import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { LatestThreads } from '../src/components/assistant/LatestThreads';

// The Threads list and the assistant's row of open threads mounted together on one connection, one of them in
// front, as in the app. Only the transport, the service and the lane inventory are stood in for.
const mockWire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const mockListeners = new Set<() => void>();
const mockDenials = new Set<(id: string) => void>();
const mockListDenials = new Set<(asked: unknown) => void>();
const mockRead = jest.fn();
const mockFront = React.createContext(true);
let mockSnapshot: any;
const mockLanes = { lanes: [{ lane_id: 'lane-one', title: 'Music' }, { lane_id: 'lane-two', title: 'Home' }] };
jest.mock('../src/components/chat/Opening', () => ({ ChatOpening: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock({ getParams: () => ({}) }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => require('react').useContext(mockFront),
  useNavigation: () => ({ getState: () => undefined, goBack: jest.fn() }) }));
jest.mock('expo-notifications', () => ({}));
jest.mock('../src/hooks/usePentacleToken', () => () => ({ isReady: true, token: 'fixture' }));
jest.mock('../src/services/pentacleStream', () => ({
  ...jest.requireActual('../src/services/pentacleStream'),
  voiceTransportSnapshot: () => mockSnapshot,
  subscribeVoiceTransport: (fn: () => void) => { mockListeners.add(fn); return () => mockListeners.delete(fn); },
  subscribeChatDenial: (fn: (id: string) => void) => { mockDenials.add(fn); return () => mockDenials.delete(fn); },
  subscribeThreadListDenial: (fn: (asked: unknown) => void) => { mockListDenials.add(fn); return () => mockListDenials.delete(fn); },
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (value: unknown) => unknown) =>
    select({ workLanes: mockLanes, notifications: [], questions: [], machines: [], sessions: [] }),
  useThreadLaneInventoryCurrent: () => mockSnapshot.ready,
  readThreadLedger: (...args: unknown[]) => mockRead(...args),
}));

const CHARTREUSE = '#a4e444';
const row = (id: string, home_lane: string, color_key: string, sequence: number) => ({ ...mockWire.list.threads[0],
  thread_id: id, canonical_thread_id: id, title: id, waiting: false, filing: { home_lane, color_key, sequence } });
const alpha = row('thr-alpha', 'lane-one', 'cyan', 4), beta = row('thr-beta', 'lane-two', 'chartreuse', 7);
const answer = (...threads: unknown[]) => ({ ...mockWire.list, threads });
const flush = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
const held = () => {
  const waiting: { answer: (reply: unknown) => void; fail: (error: Error) => void }[] = [];
  mockRead.mockImplementation(() => new Promise((resolve, reject) => { waiting.push({ answer: resolve, fail: reject }); }));
  return { count: () => waiting.length,
    answer: async (index: number, reply: unknown) => { await act(async () => { waiting[index].answer(reply); }); await flush(); },
    fail: async (index: number, error: Error) => { await act(async () => { waiting[index].fail(error); }); await flush(); } };
};
const kept = () => require('../src/services/threadListCache').threadListCache;
let Screen: React.ComponentType;
type Front = 'list' | 'chips' | 'both' | 'none';
const surfaces = (front: Front, list = true) => <>
  {list && <mockFront.Provider value={front === 'list' || front === 'both'}><Screen /></mockFront.Provider>}
  <mockFront.Provider value={front === 'chips' || front === 'both'}><LatestThreads /></mockFront.Provider>
</>;
const refusal = () => Object.assign(new Error('refused'), { code: 'thread_ledger_unauthorized' });
const change = async (next: any) => { await act(async () => { mockSnapshot = { ...mockSnapshot, ...next }; mockListeners.forEach(listener => listener()); }); await flush(); };
const chips = () => screen.queryAllByTestId(/^latest-thread-thr/).map(node => node.props.testID.slice('latest-thread-'.length));
const chipMark = (id: string) => StyleSheet.flatten(within(screen.getByTestId(`latest-thread-${id}`)).getByTestId('thread-mark').props.style).backgroundColor;
const listRow = (id: string) => within(screen.getByTestId(`thread-list-row-${id}`));
const listMark = (id: string) => StyleSheet.flatten(listRow(id).getByTestId('thread-mark').props.style).backgroundColor;

beforeEach(() => {
  jest.useFakeTimers();
  mockSnapshot = { ready: true, socketGeneration: 1, scopeGeneration: 1, credentialId: 'first', serverIdentity: 'ws://fixture', authNeeded: false, inventoryFresh: true, origins: [] };
  mockRead.mockReset().mockResolvedValue(answer(alpha, beta));
  Screen = require('../app/(tabs)/threads').default;
});
afterEach(() => {
  act(() => { kept().clear(); });
  jest.useRealTimers();
});

test('an older filing read by the surface in front settles at once and never beats the newer one read by the other', async () => {
  mockRead.mockResolvedValue(answer({ ...alpha, filing: { home_lane: 'lane-two', color_key: 'chartreuse', sequence: 5 } }, beta));
  const view = render(surfaces('list'));
  await flush();
  const reads = held();
  view.rerender(surfaces('chips'));
  await flush();
  let published = 0;
  // Without an end the two would go on for ever, so the twelfth stops them.
  const stop = kept().subscribe(() => { published += 1; if (published === 12) kept().clear(); });
  await reads.answer(reads.count() - 1, answer(alpha, beta));
  expect(published).toBeLessThanOrEqual(3);
  expect([chipMark('thr-alpha'), chipMark('thr-beta')]).toEqual([CHARTREUSE, CHARTREUSE]);
  view.rerender(surfaces('list'));
  await flush();
  expect(published).toBeLessThanOrEqual(4);
  stop();
});

const deny = (id: string) => act(async () => { mockDenials.forEach(listener => listener(id)); });
test('a refused thread leaves the chips at once with no list mounted, and only an answer asked for later brings it back', async () => {
  const view = render(surfaces('chips', false));
  await flush();
  const reads = held();
  view.rerender(surfaces('list', false));
  view.rerender(surfaces('chips', false));
  await flush();
  expect(chips()).toEqual(expect.arrayContaining(['thr-alpha', 'thr-beta']));
  await deny('thr-alpha');
  expect(chips()).toEqual(['thr-beta']);
  await reads.answer(reads.count() - 1, answer(alpha, beta));
  expect(chips()).toEqual(['thr-beta']);
  mockRead.mockResolvedValue(answer(alpha, beta));
  view.rerender(surfaces('list', false));
  view.rerender(surfaces('chips', false));
  await flush();
  expect(chips()).toEqual(expect.arrayContaining(['thr-alpha', 'thr-beta']));
});

test('a row dropped from the kept list does not come back with a reply asked for before the drop, and leaves a live list', async () => {
  const view = render(surfaces('list'));
  await flush();
  const reads = held();
  view.rerender(surfaces('chips'));
  await flush();
  await act(async () => { kept().drop('thr-alpha'); });
  expect(chips()).toEqual(['thr-beta']);
  await reads.answer(reads.count() - 1, answer(alpha, beta));
  expect(chips()).toEqual(['thr-beta']);
  await act(async () => { kept().drop('thr-beta'); });
  expect(chips()).toEqual([]);
});

const alphaHome = { ...alpha, filing: { home_lane: 'lane-two', color_key: 'chartreuse', sequence: 5 } };
test.each(['chips', 'list'] as const)('a row takes lane name, filter and colour from its newest filing when the %s read it before an older answer', async first => {
  const second = first === 'chips' ? 'list' : 'chips';
  mockRead.mockResolvedValue(answer(alphaHome, beta));
  const view = render(surfaces(first));
  await flush();
  mockRead.mockResolvedValue(answer(alpha, beta));
  view.rerender(surfaces(second));
  await flush();
  expect(chipMark('thr-alpha')).toBe(CHARTREUSE);
  // What the list keeps for its next first frame is the same row.
  held();
  if (second === 'chips') { view.rerender(surfaces('list')); await flush(); }
  const whole = () => ({ home: !!listRow('thr-alpha').queryByText('Home'), music: !!listRow('thr-alpha').queryByText('Music'), mark: listMark('thr-alpha') });
  expect(whole()).toEqual({ home: true, music: false, mark: CHARTREUSE });
  fireEvent.press(screen.getByLabelText('Lane: All lanes'));
  expect(screen.queryByTestId('thread-lane-choice-lane-one')).toBeNull();
  fireEvent.press(screen.getByTestId('thread-lane-choice-lane-two'));
  expect(screen.getByTestId('thread-list-row-thr-alpha')).toBeTruthy();
  // A new connection knows only the kept row, and that is still the newer filing.
  await change({ socketGeneration: 2 });
  expect([listMark('thr-alpha'), chipMark('thr-alpha')]).toEqual([CHARTREUSE, CHARTREUSE]);
});

test('two lanes for one filing sequence leave the row in no lane, with a neutral mark, until a newer filing', async () => {
  const view = render(surfaces('chips'));
  await flush();
  const music = chipMark('thr-alpha');
  mockRead.mockResolvedValue(answer({ ...alphaHome, filing: { ...alphaHome.filing, sequence: 4 } }, beta));
  view.rerender(surfaces('list'));
  await flush();
  const neutral = listMark('thr-alpha');
  expect([music, CHARTREUSE]).not.toContain(neutral);
  expect(chipMark('thr-alpha')).toBe(neutral);
  expect(listRow('thr-alpha').queryByText(/Home|Music/)).toBeNull();
  mockRead.mockResolvedValue(answer(alphaHome, beta));
  view.rerender(surfaces('chips'));
  view.rerender(surfaces('list'));
  await flush();
  expect(listRow('thr-alpha').getByText('Home')).toBeTruthy();
  expect([listMark('thr-alpha'), chipMark('thr-alpha')]).toEqual([CHARTREUSE, CHARTREUSE]);
});

test.each(['unmounted', 'behind'])('a whole list refused to a surface that is %s empties the one in front, and a fresh read recovers', async left => {
  const reads = held();
  const view = render(surfaces('list'));
  await flush();
  view.rerender(surfaces('chips', left === 'behind'));
  await flush();
  await reads.answer(1, answer({ ...alpha, waiting: true }, beta));
  expect(chips()).toEqual(['thr-alpha', 'thr-beta']);
  await reads.fail(0, refusal());
  expect(chips()).toEqual([]);
  expect(reads.count()).toBe(2);
  view.rerender(surfaces('none', left === 'behind'));
  view.rerender(surfaces('chips', left === 'behind'));
  await flush();
  await reads.answer(2, answer(alpha, beta));
  expect(chips()).toEqual(expect.arrayContaining(['thr-alpha', 'thr-beta']));
});

test('an answer asked for before the refusal shows nothing, and the surface in front asks once more', async () => {
  const reads = held();
  const view = render(surfaces('list'));
  await flush();
  view.rerender(surfaces('chips', false));
  await flush();
  await reads.fail(0, refusal());
  await reads.answer(1, answer(alpha, beta));
  expect(chips()).toEqual([]);
  expect(reads.count()).toBe(3);
  await reads.answer(2, answer(alpha, beta));
  expect(chips()).toEqual(expect.arrayContaining(['thr-alpha', 'thr-beta']));
  expect(reads.count()).toBe(3);
});

test('a list refused to another reader counts on this account and connection alone', async () => {
  render(surfaces('chips'));
  await flush();
  const refused = (asked: object) => act(async () => { mockListDenials.forEach(listener => listener({ ...mockSnapshot, ...asked })); });
  for (const other of [{ socketGeneration: 0 }, { scopeGeneration: 0 }, { credentialId: 'second' }, { serverIdentity: 'ws://other' }]) await refused(other);
  expect(chips()).toEqual(expect.arrayContaining(['thr-alpha', 'thr-beta']));
  const asked = mockSnapshot;
  await change({ ready: false });
  await refused(asked);
  expect(chips()).toEqual(expect.arrayContaining(['thr-alpha', 'thr-beta']));
  const reads = held();
  await change({ ready: true });
  expect(reads.count()).toBe(1);
  await refused({});
  expect(chips()).toEqual([]);
  // The read asked for before the refusal shows nothing; the one after it does.
  await reads.answer(0, answer(alpha, beta));
  expect(chips()).toEqual([]);
  expect(reads.count()).toBe(2);
  await reads.answer(1, answer(alpha, beta));
  expect(chips()).toEqual(expect.arrayContaining(['thr-alpha', 'thr-beta']));
});

test('a saved list in front has one minute, and a read has one only behind a list that already answered', async () => {
  mockRead.mockResolvedValue(answer({ ...alpha, waiting: true }, beta));
  const view = render(surfaces('chips'));
  await flush();
  view.rerender(surfaces('none'));
  const reads = held();
  const timeout = jest.spyOn(global, 'setTimeout');
  const minutes = () => timeout.mock.calls.filter(([, delay]) => delay === 60_000).length;
  view.rerender(surfaces('chips'));
  await flush();
  expect(reads.count()).toBe(1);
  expect(minutes()).toBe(1);
  await reads.answer(0, answer({ ...alpha, waiting: true }, beta));
  expect(minutes()).toBe(1);
  timeout.mockRestore();
});

test('both surfaces show the same rows after any mix of answers, refusals, clearings and reconnects', async () => {
  const reads = held();
  const list = () => screen.queryAllByTestId(/^thread-list-row-thr/).map(node => node.props.testID.slice('thread-list-row-'.length));
  const same = (...ids: string[]) => {
    expect({ list: list().sort(), chips: chips().sort() }).toEqual({ list: ids, chips: ids });
    for (const id of ids) expect(chipMark(id)).toBe(listMark(id));
  };
  const view = render(surfaces('both'));
  await flush();
  const again = async () => { view.rerender(surfaces('none')); view.rerender(surfaces('both')); await flush(); };
  await reads.answer(1, answer(alphaHome, beta));
  same('thr-alpha', 'thr-beta');
  await reads.answer(0, answer(beta));
  same('thr-alpha', 'thr-beta');
  await again();
  await reads.answer(reads.count() - 2, answer(alpha));
  same('thr-alpha', 'thr-beta');
  await reads.answer(reads.count() - 1, answer(alpha, beta));
  same('thr-alpha', 'thr-beta');
  await act(async () => { mockDenials.forEach(listener => listener('thr-alpha')); });
  same('thr-beta');
  await again();
  await reads.fail(reads.count() - 2, refusal());
  same();
  await again();
  await reads.answer(reads.count() - 1, answer(alpha, beta));
  same('thr-alpha', 'thr-beta');
  await change({ ready: false, socketGeneration: 2 });
  same('thr-alpha', 'thr-beta');
  await change({ ready: true });
  await reads.fail(reads.count() - 1, new Error('Pentacle stream disconnected'));
  same('thr-alpha', 'thr-beta');
  await act(async () => { kept().clear(); });
  same();
  await change({ socketGeneration: 3 });
  await reads.answer(reads.count() - 1, answer(beta));
  same('thr-beta');
});

test('surfaces that disagree while the transport is down share one connection again, and its answer counts', () => {
  const cache = require('../src/services/threadListCache').createThreadListCache();
  const first = cache.connect('one', false, () => true), leave = cache.hold(first);
  const other = cache.connect('two', true, () => true), release = cache.hold(other);
  release();
  expect(cache.connect('one', false, () => true)).toBe(first);
  leave();
  expect(cache.connect('one', false, () => true)).not.toBe(first);
});

test.each([
  ['a refused read', () => Promise.reject(refusal())],
  ['an invalid list', () => Promise.resolve({ threads: 'none' })],
  ['a refusal the transport announces', undefined],
] as const)('%s tells the refusal listeners once, before the list is published, and one that fails stops nothing', async (_name, request) => {
  const warned = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const announced = new Set<(asked: unknown) => void>();
  const cache = require('../src/services/threadListCache').createThreadListCache({ subscribe: () => () => undefined, snapshot: () => mockSnapshot,
    listDenials: (listener: (asked: unknown) => void) => { announced.add(listener); return () => undefined; } });
  const on = cache.connect('one', false, () => true), leave = cache.hold(on), away = cache.enter(on, cache.ticket());
  await cache.read(on, 'account', () => Promise.resolve(answer(alpha)));
  expect(cache.snapshot().live.rows).toHaveLength(1);
  const steps: string[] = [];
  const count = () => cache.snapshot().saved?.rows.length ?? 0;
  cache.subscribeRefusal(() => { throw new Error('broken'); });
  cache.subscribeRefusal(() => { steps.push(`told with ${count()}`); });
  cache.subscribe(() => { steps.push(`published with ${count()}`); });
  // An interruption keeps the list and tells nobody.
  await cache.read(on, 'account', () => Promise.reject(new Error('Pentacle stream disconnected')));
  expect(steps).toEqual(['published with 1']);
  steps.length = 0;
  if (request) await cache.read(on, 'account', request);
  else announced.forEach(listener => listener(mockSnapshot));
  expect(steps[0]).toBe('told with 1');
  expect(steps.filter(step => step.startsWith('told'))).toHaveLength(1);
  expect(steps).toContain('published with 0');
  expect(cache.snapshot()).toMatchObject({ saved: null, live: null, failed: expect.any(Number) });
  expect(warned).toHaveBeenCalledTimes(1);
  away(); leave(); warned.mockRestore();
});
