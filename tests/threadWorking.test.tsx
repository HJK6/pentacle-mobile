import React from 'react';
import { act, render, screen, within } from '@testing-library/react-native';
import { LatestThreads } from '../src/components/assistant/LatestThreads';

// The working state on the Threads list and on the assistant's row together, through the real shared read.
// `qualified_lead` is written here in the frozen wire form; the shared fixture does not carry it yet.
const mockWire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const mockRead = jest.fn();
const mockListeners = new Set<() => void>();
let mockSnapshot: any;
let mockSessions: Record<string, unknown>[];
jest.mock('../src/components/chat/Opening', () => ({ ChatOpening: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock({ getParams: () => ({}) }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => ({ getState: () => undefined, goBack: jest.fn() }) }));
jest.mock('expo-notifications', () => ({}));
jest.mock('../src/hooks/usePentacleToken', () => () => ({ isReady: true, token: 'fixture' }));
jest.mock('../src/services/pentacleStream', () => ({
  ...jest.requireActual('../src/services/pentacleStream'),
  voiceTransportSnapshot: () => mockSnapshot,
  subscribeVoiceTransport: (fn: () => void) => { mockListeners.add(fn); return () => mockListeners.delete(fn); },
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (value: unknown) => unknown) =>
    select({ workLanes: null, notifications: [], questions: [], machines: [], sessions: mockSessions }),
  useThreadLaneInventoryCurrent: () => false,
  readThreadLedger: (...args: unknown[]) => mockRead(...args),
}));

const { ASSISTANT_STREAM_ID } = require('../src/services/assistantIdentity');
const lead = (name: string, generation = 'one') => ({ stream_id: `hosta:${name}`, generation });
const session = (name: string, working: boolean, session_generation = 'one') => ({ stream_id: `hosta:${name}`, session_generation, working });
const home = (working: boolean) => ({ stream_id: ASSISTANT_STREAM_ID, session_generation: 'home', working });
// Every thread hangs under the assistant's one stream; only the named lead tells them apart.
const row = (id: string, minute: number, extra: Record<string, unknown> = {}) => ({ ...mockWire.list.threads[0], stream_id: ASSISTANT_STREAM_ID,
  thread_id: id, canonical_thread_id: id, title: id, waiting: false, last_visible_at: `2026-12-20T03:0${minute}:00Z`, ...extra });
const answer = (...threads: unknown[]) => ({ ...mockWire.list, threads });
const flush = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
let Screen: React.ComponentType;
const both = () => <><Screen /><LatestThreads /></>;
const show = async (...threads: unknown[]) => { mockRead.mockResolvedValue(answer(...threads)); const view = render(both()); await flush(); return view; };
const sessions = async (...next: Record<string, unknown>[]) => { await act(async () => { mockSessions = next; mockSnapshot = { ...mockSnapshot }; mockListeners.forEach(fn => fn()); }); };
const spinning = (prefix: string) => screen.getAllByTestId(new RegExp(`^${prefix}`)).filter(node => within(node).queryByTestId('status-tag-working'))
  .map(node => node.props.testID.slice(prefix.length));
const working = () => ({ rows: spinning('thread-list-row-'), chips: spinning('latest-thread-thr') });
const order = (prefix: string) => screen.getAllByTestId(new RegExp(`^${prefix}thr`)).map(node => node.props.testID.slice(prefix.length));

beforeEach(() => {
  jest.useFakeTimers();
  mockSessions = [home(false), session('a', true), session('b', false)];
  mockSnapshot = { ready: true, socketGeneration: 1, scopeGeneration: 1, credentialId: 'first', serverIdentity: 'ws://fixture', authNeeded: false, inventoryFresh: true, origins: [] };
  mockRead.mockReset();
  Screen = require('../app/(tabs)/threads').default;
});
afterEach(() => {
  act(() => { require('../src/services/threadListCache').threadListCache.clear(); });
  jest.useRealTimers();
});

test('two threads under one assistant stream show their own leads, whatever the assistant does', async () => {
  await show(row('thr-a', 1, { qualified_lead: lead('a') }), row('thr-b', 2, { qualified_lead: lead('b') }));
  expect(working()).toEqual({ rows: ['thr-a'], chips: ['-a'] });
  await sessions(home(true), session('a', true), session('b', false));
  expect(working()).toEqual({ rows: ['thr-a'], chips: ['-a'] });
  await sessions(home(true), session('a', true), session('b', true));
  expect(working()).toEqual({ rows: ['thr-b', 'thr-a'], chips: ['-b', '-a'] });
});

test('a lead that is gone or replaced is not working', async () => {
  await show(row('thr-a', 1, { qualified_lead: lead('a') }));
  expect(working().rows).toEqual(['thr-a']);
  await sessions(home(false), session('a', true, 'two'));
  expect(working()).toEqual({ rows: [], chips: [] });
  await sessions(home(false));
  expect(working()).toEqual({ rows: [], chips: [] });
});

test.each([['no lead', {}], ['the assistant itself', { qualified_lead: { stream_id: ASSISTANT_STREAM_ID, generation: 'home' } }],
  ['null', { qualified_lead: null }], ['a malformed lead', { qualified_lead: { stream_id: 'hosta:a' } }]])('a row that names %s shows no spinner and keeps its place', async (_, extra) => {
  mockSessions = [home(true), session('a', true)];
  await show(row('thr-a', 1), row('thr-c', 3, extra), row('thr-b', 2));
  expect(working()).toEqual({ rows: [], chips: [] });
  expect(order('thread-list-row-')).toEqual(['thr-c', 'thr-b', 'thr-a']);
  expect(order('latest-thread-')).toEqual(['thr-c', 'thr-b', 'thr-a']);
});

test('on the assistant row working threads stand after those that need the operator; the Threads list keeps its order', async () => {
  await show(row('thr-a', 1, { qualified_lead: lead('a') }), row('thr-b', 2, { qualified_lead: lead('b'), waiting: true }), row('thr-c', 3));
  expect(order('latest-thread-')).toEqual(['thr-b', 'thr-a', 'thr-c']);
  expect(order('thread-list-row-')).toEqual(['thr-b', 'thr-c', 'thr-a']);
  expect(screen.getByTestId('latest-thread-thr-a').props.accessibilityLabel).toBe('Open thr-a, working');
  // The two facts are independent: a thread that needs the operator while its lead works shows both, and stays first.
  await sessions(home(false), session('b', true));
  expect(working()).toEqual({ rows: ['thr-b'], chips: ['-b'] });
  expect(within(screen.getByTestId('latest-thread-thr-b')).getByTestId('latest-thread-attention')).toBeTruthy();
  expect(screen.getByTestId('latest-thread-thr-b').props.accessibilityLabel).toBe('Open thr-b, needs you, working');
  expect(order('latest-thread-')).toEqual(['thr-b', 'thr-c', 'thr-a']);
});

test('a thread ID with a line break marks its own row and no other', async () => {
  await show(row('thr-a\nthr-c', 1, { qualified_lead: lead('a') }), row('thr-c', 2));
  expect(working()).toEqual({ rows: ['thr-a\nthr-c'], chips: ['-a\nthr-c'] });
});

test('a change of working reads nothing and starts no timer', async () => {
  await show(row('thr-a', 1, { qualified_lead: lead('a') }), row('thr-b', 2, { qualified_lead: lead('b') }));
  const reads = mockRead.mock.calls.length;
  const interval = jest.spyOn(global, 'setInterval'), timeout = jest.spyOn(global, 'setTimeout');
  for (const busy of [true, false, true, false]) await sessions(home(!busy), session('a', busy), session('b', !busy));
  expect(interval).not.toHaveBeenCalled();
  // The spinner's own animation frames are the only short waits.
  expect(timeout.mock.calls.filter(([, delay]) => (delay ?? 0) > 100)).toEqual([]);
  expect(mockRead).toHaveBeenCalledTimes(reads);
  expect(mockRead.mock.calls.every(([request]) => request.type === 'thread_ledger.thread.list')).toBe(true);
  interval.mockRestore(); timeout.mockRestore();
});

test('the saved list keeps no lead and shows no spinner', async () => {
  const view = await show(row('thr-a', 1, { qualified_lead: lead('a') }));
  expect(working().rows).toEqual(['thr-a']);
  view.unmount();
  mockRead.mockImplementation(() => new Promise(() => undefined));
  render(both());
  expect(order('thread-list-row-')).toEqual(['thr-a']);
  expect(working()).toEqual({ rows: [], chips: [] });
  const { threadListCache } = require('../src/services/threadListCache');
  const { voiceScopeHash } = require('../src/services/voiceTakeStore');
  expect('qualified_lead' in threadListCache.peek(voiceScopeHash({ serverIdentity: 'ws://fixture', credentialId: 'first' })).rows[0]).toBe(false);
});
