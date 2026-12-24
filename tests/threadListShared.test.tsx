import React from 'react';
import { act, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { LatestThreads } from '../src/components/assistant/LatestThreads';

// The Threads list and the assistant's row of open threads mounted together on one connection, one of them in
// front, as in the app. Only the transport, the service and the lane inventory are stood in for.
const mockWire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const mockListeners = new Set<() => void>();
const mockDenials = new Set<(id: string) => void>();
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
  const waiting: ((reply: unknown) => void)[] = [];
  mockRead.mockImplementation(() => new Promise(resolve => { waiting.push(resolve); }));
  return { count: () => waiting.length, answer: async (index: number, reply: unknown) => { await act(async () => { waiting[index](reply); }); await flush(); } };
};
const kept = () => require('../src/services/threadListCache').threadListCache;
let Screen: React.ComponentType;
type Front = 'list' | 'chips';
const surfaces = (front: Front, list = true) => <>
  {list && <mockFront.Provider value={front === 'list'}><Screen /></mockFront.Provider>}
  <mockFront.Provider value={front === 'chips'}><LatestThreads /></mockFront.Provider>
</>;
const chips = () => screen.queryAllByTestId(/^latest-thread-thr/).map(node => node.props.testID.slice('latest-thread-'.length));
const chipMark = (id: string) => StyleSheet.flatten(within(screen.getByTestId(`latest-thread-${id}`)).getByTestId('thread-mark').props.style).backgroundColor;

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
