jest.mock('../src/components/chat/Opening', () => ({ ChatOpening: () => null }));
import React from 'react';
import { act, render, screen } from '@testing-library/react-native';

// The Threads tab paints the last confirmed list at once, from memory and after a restart from the saved
// file, and refreshes behind it. The service here is slow (5 s) or never answers.
const mockWire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const [mockExisting, mockPrior] = mockWire.list.threads;
let mockListeners = new Set<() => void>();
let mockChildProps: any;
let mockFocused = true;
const mockRead = jest.fn();
const mockFiles = new Map<string, string>();
let mockSnapshot: any;
let mockProtectedHome = false;
jest.mock('../src/services/voiceTakeStore', () => ({
  ...jest.requireActual('../src/services/voiceTakeStore'),
  voiceTakeIO: {
    root: 'file:///docs/voice-takes-v1/', cacheRoot: 'file:///cache/', now: () => Date.now(), uuid: () => 'u',
    mkdir: async () => undefined,
    read: async (uri: string) => { if (!mockFiles.has(uri)) throw new Error('missing'); return mockFiles.get(uri)!; },
    write: async (uri: string, text: string) => { mockFiles.set(uri, text); },
    move: async (from: string, to: string) => { mockFiles.set(to, mockFiles.get(from)!); mockFiles.delete(from); },
    remove: async (uri: string) => { for (const key of [...mockFiles.keys()]) if (key === uri || key.startsWith(uri)) mockFiles.delete(key); },
  },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock({ getParams: () => ({}) }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused, useNavigation: () => ({getState: () => undefined, goBack: jest.fn()}) }));
jest.mock('expo-modules-core', () => ({ ...jest.requireActual('expo-modules-core'), uuid: { v4: () => 'fixture-uuid' } }));
jest.mock('../src/hooks/usePentacleToken', () => () => ({ isReady: true, token: 'fixture' }));
jest.mock('../src/services/pentacleStream', () => ({
  voiceTransportSnapshot: () => mockSnapshot,
  subscribeVoiceTransport: (fn: () => void) => { mockListeners.add(fn); return () => mockListeners.delete(fn); },
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (state: unknown) => unknown) => select({
    sessions: [{ stream_id: require('../src/services/assistantIdentity').ASSISTANT_STREAM_ID, capabilities: { protected_home_v1: mockProtectedHome } }],
  }),
  useThreadLaneInventoryCurrent: () => false,
  readThreadLedger: (...args: unknown[]) => mockRead(...args),
  readLatestThreadTimeline: async () => ({ page: null, coveredConfirmed: new Set<string>() }),
  createThreadSendBinding: async () => ({ isCurrent: () => true, snapshot: () => ({ threadDrafts: {}, threadDraftRevisions: {}, threadIntents: [] }),
    clearDraftIfRevision: async () => false, setDraft: async () => undefined, coordinator: {}, subscribe: () => () => {} }),
}));
jest.mock('../src/components/threads/ThreadFixtureBrowser', () => ({
  ThreadFixtureBrowser: (props: any) => {
    mockChildProps = props;
    const { Text } = require('react-native');
    return require('react').createElement(Text, { testID: 'rows' }, props.threads.map((t: any) => t.title).join(','));
  },
}));

const account = (credentialId: string, ready = true) =>
  ({ ready, socketGeneration: 1, scopeGeneration: 1, credentialId, serverIdentity: 'ws://fixture', authNeeded: false, inventoryFresh: ready, origins: [] });
const setTransport = (next: any) => { mockSnapshot = next; mockListeners.forEach(fn => fn()); };
const slow = (ms: number, reply: unknown) => () => new Promise(resolve => setTimeout(() => resolve(reply), ms));
const never = () => new Promise(() => undefined);
const rows = () => screen.queryByTestId('rows')?.props.children ?? null;
const listReads = () => mockRead.mock.calls.filter(([request]) => request.type === 'thread_ledger.thread.list').length;
const savedFile = () => [...mockFiles.entries()].find(([uri]) => uri.includes('thread-lists-v1/') && uri.endsWith('.json'));
const flush = async () => { await act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); }); };
let Screen: React.ComponentType;
const scopeOf = (credentialId: string) => require('../src/services/voiceTakeStore').voiceScopeHash({ serverIdentity: 'ws://fixture', credentialId });

beforeEach(() => {
  jest.useFakeTimers();
  mockListeners = new Set(); mockFocused = true; mockFiles.clear(); mockProtectedHome = false;
  mockSnapshot = account('first');
  mockRead.mockReset().mockResolvedValue({ ...mockWire.list, threads: [{ ...mockExisting, waiting: true }, mockPrior] });
  Screen = require('../app/(tabs)/threads').default;
});
afterEach(async () => {
  await act(async () => { await require('../src/services/threadListCache').threadListCache.clear(); });
  jest.useRealTimers();
});

async function confirmedOnce() {
  const view = render(<Screen />);
  await flush();
  expect(rows()).toBe('Existing,Prior');
  await flush();
  return view;
}
async function leaveAndReturn(view: ReturnType<typeof render>) {
  mockFocused = false; view.rerender(<Screen />); await flush();
  mockFocused = true; view.rerender(<Screen />);
}

test('a second open of the tab shows the last list at once while a 5 s refresh runs behind it', async () => {
  const view = await confirmedOnce();
  mockRead.mockImplementation(slow(5000, { ...mockWire.list, threads: [mockExisting] }));
  await leaveAndReturn(view);
  expect(rows()).toBe('Existing,Prior');
  expect(mockChildProps.listPending).toBe(true);
  // Needs you is live-only: the saved row carries no attention.
  expect(mockChildProps.overviews.every((row: any) => row.waiting === undefined)).toBe(true);
  await act(async () => { jest.advanceTimersByTime(5000); });
  await flush();
  expect(rows()).toBe('Existing');
  expect(mockChildProps.listPending).toBe(false);
});

test('after an app restart the saved file paints the list while the service never answers', async () => {
  const view = await confirmedOnce();
  view.unmount();
  const [uri, contents] = savedFile()!;
  // A restart: nothing in memory, only the file on disk.
  await act(async () => { await require('../src/services/threadListCache').threadListCache.clear(); });
  mockFiles.set(uri, contents);
  mockRead.mockImplementation(never);
  render(<Screen />);
  await flush();
  expect(rows()).toBe('Existing,Prior');
  expect(mockChildProps.listPending).toBe(true);
});

test('offline, the saved list shows and nothing can be sent or read live', async () => {
  const view = await confirmedOnce();
  mockRead.mockImplementation(never);
  await act(async () => { setTransport(account('first', false)); });
  await leaveAndReturn(view);
  expect(rows()).toBe('Existing,Prior');
  expect(mockChildProps.refreshKey).toBeNull();
  expect(mockChildProps.sendEnabled).toBe(false);
  expect(mockChildProps.onDraftChange).toBeUndefined();
});

test('another account, offline, sees nothing of the first account', async () => {
  const view = await confirmedOnce();
  mockRead.mockImplementation(never);
  await act(async () => { setTransport(account('second', false)); });
  view.rerender(<Screen />);
  await flush();
  expect(rows()).toBeNull();
  await act(async () => { setTransport(account('second')); });
  await flush();
  expect(rows() ?? '').toBe('');
});

test('a thread the refresh no longer lists, or that is refused, leaves the screen and the saved copy', async () => {
  const view = await confirmedOnce();
  mockRead.mockResolvedValue({ ...mockWire.list, threads: [mockExisting] });
  await leaveAndReturn(view);
  await flush();
  expect(rows()).toBe('Existing');
  expect(JSON.parse(savedFile()![1]).rows.map((row: any) => row.title)).toEqual(['Existing']);
  await act(async () => { mockChildProps.onReadDenied(mockExisting.thread_id); });
  await flush();
  expect(rows()).toBe('');
  expect(JSON.parse(savedFile()![1]).rows).toEqual([]);
});

test('a failed refresh keeps the saved list and changes nothing in it', async () => {
  const view = await confirmedOnce();
  const before = savedFile()![1];
  mockRead.mockRejectedValue(new Error('Pentacle stream disconnected'));
  await leaveAndReturn(view);
  await flush();
  expect(rows()).toBe('Existing,Prior');
  expect(savedFile()![1]).toBe(before);
});

test.each([
  ['broken saved file', () => '{not json'],
  ['saved file from another version', (scope: string) => JSON.stringify({ version: 99, scope, savedAt: Date.now(), rows: [mockExisting], pages: [], protectedHome: false })],
  ['saved file that is too old', (scope: string) => JSON.stringify({ version: 1, scope, savedAt: Date.now() - 30 * 24 * 3600_000, rows: [mockExisting], pages: [], protectedHome: false })],
  ['saved file from another scope', () => JSON.stringify({ version: 1, scope: 'other', savedAt: Date.now(), rows: [mockExisting], pages: [], protectedHome: false })],
])('a %s is ignored, never a crash', async (_name, contents) => {
  const scope = scopeOf('first');
  mockFiles.set(`file:///docs/thread-lists-v1/${scope}.json`, contents(scope));
  mockRead.mockImplementation(never);
  render(<Screen />);
  await flush();
  expect(rows()).toBe('');
  expect(mockChildProps.listPending).toBe(true);
});

test('a copy confirmed under the other protection is never shown once the connection is ready', async () => {
  const view = await confirmedOnce();
  view.unmount();
  mockRead.mockImplementation(never);
  mockProtectedHome = true;
  render(<Screen />);
  await flush();
  expect(rows() ?? '').toBe('');
  expect(require('../src/services/threadListCache').threadListCache.peek(scopeOf('first'))).toBeNull();
});

test('sign-out deletes every saved copy', async () => {
  await confirmedOnce();
  expect(savedFile()).toBeTruthy();
  await act(async () => { await require('../src/services/threadListCache').threadListCache.clear(); });
  expect(savedFile()).toBeUndefined();
});

describe('the saved copy', () => {
  const cache = () => require('../src/services/threadListCache').threadListCache;
  const show = (id: string) => ({ ...mockWire.show, thread_id: id, canonical_thread_id: id });
  const page = { type: 'thread_ledger.timeline.ok', entries: [], next_key: null };
  test('keeps the newest page of the twenty threads opened last', async () => {
    await act(async () => {
      await cache().saveList('scope', [mockExisting], false);
      for (let n = 0; n < 23; n += 1) await cache().savePage('scope', 'thr-' + n, show('thr-' + n), page);
    });
    const ids = cache().peek('scope').pages.map((saved: any) => saved.threadId);
    expect(ids).toEqual(Array.from({ length: 20 }, (_, n) => 'thr-' + (n + 3)));
    await act(async () => { await cache().savePage('scope', 'thr-3', show('thr-3'), page); });
    expect(cache().peek('scope').pages.at(-1).threadId).toBe('thr-3');
  });
  test('a list without a thread, or a refusal, drops its page; the file has no attention', async () => {
    await act(async () => {
      await cache().saveList('scope', [{ ...mockExisting, waiting: true }, mockPrior], false);
      await cache().savePage('scope', mockExisting.thread_id, show(mockExisting.thread_id), page);
      await cache().savePage('scope', mockPrior.thread_id, show(mockPrior.thread_id), page);
    });
    const file = JSON.parse(mockFiles.get('file:///docs/thread-lists-v1/scope.json')!);
    expect(file.rows.some((row: any) => 'waiting' in row)).toBe(false);
    await act(async () => { await cache().saveList('scope', [mockExisting], false); });
    expect(cache().peek('scope').pages.map((saved: any) => saved.threadId)).toEqual([mockExisting.thread_id]);
    await act(async () => { await cache().drop('scope', mockExisting.thread_id); });
    expect(cache().peek('scope')).toEqual({ rows: [], pages: [], protectedHome: false });
  });
});
