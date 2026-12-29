jest.mock('../src/components/chat/Opening', () => ({ ChatOpening: () => null }));
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ThreadOverview } from '../src/services/threadLedger';

const mockWire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
let mockListeners = new Set<() => void>();
let mockChildProps: any;
const mockRead = jest.fn();
const mockSetDraft = jest.fn(async () => undefined);
const mockSend = jest.fn();
const mockStatus = jest.fn();
const mockRetry = jest.fn();
let mockBindingCurrent = true;
const mockBinding = {
  isCurrent: () => mockBindingCurrent,
  snapshot: () => ({ threadDrafts: { [mockWire.show.thread_id]: 'Draft text' }, threadDraftRevisions: { [mockWire.show.thread_id]: 'draft-fixture' }, threadIntents: [] }),
  clearDraftIfRevision: jest.fn(async () => false),
  setDraft: mockSetDraft,
  submitDraft: () => {}, settleDraft: () => undefined, retryRestores: async () => {},
  coordinator: { send: mockSend, status: mockStatus, retry: mockRetry },
  subscribe: () => () => {},
};
let mockSnapshot = { ready: true, socketGeneration: 1, scopeGeneration: 1, credentialId: 'fixture', serverIdentity: 'ws://fixture', authNeeded: false, inventoryFresh: true, origins: [] };
let mockProtectedHome = false;
let mockRouteParams: Record<string, unknown> = {};
const updateTransport = (ready: boolean, socketGeneration: number) => {
  mockSnapshot = { ...mockSnapshot, ready, socketGeneration };
  mockListeners.forEach((fn) => fn());
};
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock({ getParams: () => mockRouteParams }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => ({getState: () => undefined, goBack: jest.fn()}) }));
jest.mock('expo-modules-core', () => ({ ...jest.requireActual('expo-modules-core'), uuid: { v4: () => 'fixture-uuid' } }));
jest.mock('../src/hooks/usePentacleToken', () => () => ({ isReady: true, token: 'fixture' }));
jest.mock('../src/services/pentacleStream', () => ({
  voiceTransportSnapshot: () => mockSnapshot,
  subscribeVoiceTransport: (fn: () => void) => { mockListeners.add(fn); return () => mockListeners.delete(fn); },
  subscribeAssistantOriginsChanged: () => () => {},
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (state: unknown) => unknown) => select({
    sessions: [{ stream_id: require('../src/services/assistantIdentity').ASSISTANT_STREAM_ID,
      capabilities: { protected_home_v1: mockProtectedHome } }],
  }),
  useThreadLaneInventoryCurrent: () => false,
  readThreadLedger: (...args: unknown[]) => mockRead(...args),
  readLatestThreadTimeline: async (id: string, requestId: string) => ({ page: await mockRead({ type: 'thread_ledger.timeline', thread: id, full: true }, requestId), coveredConfirmed: new Set<string>() }),
  createThreadSendBinding: async () => mockBinding,
}));
jest.mock('../src/components/threads/ThreadFixtureBrowser', () => ({
  ThreadFixtureBrowser: (props: any) => {
    mockChildProps = props;
    const React = require('react'); const { Text, Pressable, View } = require('react-native');
    const id = mockWire.show.thread_id;
    return React.createElement(View, null,
      React.createElement(Text, null, props.threads.map((t: any) => t.title).join(',')),
      React.createElement(Text, { accessibilityLabel: 'draft' }, props.drafts[id] ?? ''),
      React.createElement(Pressable, { accessibilityLabel: 'select', onPress: () => props.onSelection(id) }),
      React.createElement(Pressable, { accessibilityLabel: 'show', onPress: () => props.onShow(id, mockWire.show) }),
      React.createElement(Pressable, { accessibilityLabel: 'edit', onPress: () => props.onDraftChange(id, 'New text') }),
      React.createElement(Pressable, { accessibilityLabel: 'send', onPress: () => props.onSend(id, props.drafts[id] ?? '') }));
  },
}));
import ThreadsScreen from '../app/(tabs)/threads';
import ThreadRoute from '../app/pentacle/thread/[threadId]';

beforeEach(() => {
  mockProtectedHome = false;
  mockRouteParams = {};
  mockListeners = new Set(); mockBindingCurrent = true;
  mockSnapshot = { ready: true, socketGeneration: 1, scopeGeneration: 1, credentialId: 'fixture', serverIdentity: 'ws://fixture', authNeeded: false, inventoryFresh: true, origins: [] };
  mockRead.mockReset().mockResolvedValue(mockWire.list); mockSetDraft.mockClear(); mockSend.mockReset(); mockStatus.mockReset(); mockRetry.mockReset();
});
afterEach(() => { act(() => { require('../src/services/threadListCache').threadListCache.clear(); }); });

test('an earlier ledger link retains a verified ledger-only anchor across navigation', async () => {
  const stream = require('../src/services/assistantIdentity').ASSISTANT_STREAM_ID;
  const replace = require('expo-router').__mock.replace;
  replace.mockClear();
  mockProtectedHome = true;
  const threadId = mockWire.show.thread_id;
  const ledgerAnchor = ['2026-12-21T08:00:00Z', '42', 'thread_event', ''];
  mockRouteParams = { threadId, ledgerAnchor: JSON.stringify(ledgerAnchor) };
  mockRead.mockResolvedValue({ type: 'thread_ledger.assistant.home.resolve.ok', stream_id: stream,
    source_thread_id: threadId, earlier_history: true, ledger_anchor: ledgerAnchor });
  render(<ThreadRoute />);
  await waitFor(() => expect(replace).toHaveBeenCalledWith({ pathname: '/(tabs)/assistant',
    params: { homeHistorySource: threadId, homeHistoryAnchor: JSON.stringify(ledgerAnchor) } }));
  expect(mockRead).toHaveBeenCalledWith({ type: 'thread_ledger.assistant.home.resolve', thread_id: threadId,
    ledger_anchor: ledgerAnchor }, expect.any(String));
});

test('leaving an ordinary link retires its resolution, while a fresh link still resolves', async () => {
  mockProtectedHome = true;
  const [first, next] = mockWire.list.threads;
  mockRouteParams = { threadId: first.thread_id };
  const route = render(<ThreadRoute />);
  await screen.findByText('Existing,Prior');
  expect(mockChildProps.initialThreadId).toBe(first.thread_id);
  const resolutions = () => mockRead.mock.calls.filter(([request]) =>
    request.type === 'thread_ledger.assistant.home.resolve').map(([request]) => request.thread_id);
  await act(async () => { mockChildProps.onSelection(first.thread_id); });
  await act(async () => { mockChildProps.onSelection(null); });
  await act(async () => { updateTransport(false, 2); });
  await act(async () => { updateTransport(true, 3); });
  await screen.findByText('Existing,Prior');
  expect(resolutions()).toEqual([first.thread_id]);
  expect(mockChildProps.initialThreadId).toBeUndefined();
  for (const row of [next, first]) {
    mockRouteParams = { threadId: row.thread_id };
    route.rerender(<ThreadRoute />);
    await waitFor(() => expect(mockChildProps.initialThreadId).toBe(row.thread_id));
  }
  expect(resolutions()).toEqual([first.thread_id, next.thread_id, first.thread_id]);
});

test('starting a Chat supersedes an absent link before a reconnect', async () => {
  mockProtectedHome = true;
  mockRouteParams = {threadId: 'missing'};
  const id = mockWire.show.thread_id;
  mockRead.mockResolvedValue({...mockWire.list, chat_spawn: true});
  render(<ThreadRoute />);
  await screen.findByText('Existing,Prior');
  const chat = {stream_id: 'hostc:fresh', generation: 'first'};
  await act(async () => { mockChildProps.newThread.onCreated(id, chat); });
  await act(async () => { updateTransport(false, 2); });
  await act(async () => { updateTransport(true, 3); });
  await screen.findByText('Existing,Prior');
  expect(mockChildProps.initialThreadId).toBe(id);
  expect(mockChildProps.reader.launch).toMatchObject({id, chat});
});

test('explicit send uses the shown original thread and durable binding', async () => {
  mockSend.mockResolvedValue({ kind: 'admitted' });
  render(<ThreadsScreen />);
  await waitFor(() => expect(screen.getByText('Existing,Prior')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('select'));
  fireEvent.press(screen.getByLabelText('show'));
  await waitFor(() => expect(screen.getByLabelText('draft').props.children).toBe('Draft text'));
  await act(async () => { fireEvent.press(screen.getByLabelText('edit')); await Promise.resolve(); });
  fireEvent.press(screen.getByLabelText('send'));
  await waitFor(() => expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ threadId: mockWire.show.thread_id, input: 'New text', requestId: 'thread-fixture-uuid', expectedLead: mockWire.show.append_target }), expect.any(Function)));
});

test('disconnect keeps only the saved list, reads nothing, and an old reader refuses a new socket', async () => {
  render(<ThreadsScreen />);
  await waitFor(() => expect(screen.getByText('Existing,Prior')).toBeTruthy());
  const oldReader = mockChildProps.reader;
  await act(async () => { updateTransport(false, 2); });
  expect(mockChildProps.refreshKey).toBeNull();
  expect(mockChildProps.listPending).toBe(true);
  expect(mockChildProps.sendEnabled).toBe(false);
  const calls = mockRead.mock.calls.length;
  await expect(oldReader.show('thread-a')).rejects.toThrow('Thread authorization changed');
  expect(mockRead).toHaveBeenCalledTimes(calls);
});

test('protection changes retire the old cached list and reader on the same socket', async () => {
  const mounted = render(<ThreadsScreen />);
  await waitFor(() => expect(screen.getByText('Existing,Prior')).toBeTruthy());
  const oldReader = mockChildProps.reader;
  mockRead.mockResolvedValue({ ...mockWire.list, threads: mockWire.list.threads.slice(1) });
  mockProtectedHome = true;
  mounted.rerender(<ThreadsScreen />);
  expect(screen.queryByText('Existing,Prior')).toBeNull();
  await expect(oldReader.show(mockWire.show.thread_id)).rejects.toThrow('Thread authorization changed');
  await waitFor(() => expect(screen.getByText('Prior')).toBeTruthy());
});

test('a protected route never resolves the original link under a replacement scope', async () => {
  mockProtectedHome = true;
  mockRouteParams = { threadId: mockWire.show.thread_id };
  const resolutions = () => mockRead.mock.calls.filter(([request]) =>
    request.type === 'thread_ledger.assistant.home.resolve');
  render(<ThreadRoute />);
  await screen.findByText('Existing,Prior');
  expect(resolutions()).toHaveLength(1);
  mockRead.mockResolvedValue({ ...mockWire.list, threads: mockWire.list.threads.slice(1).map((row: ThreadOverview) => ({ ...row, canonical_thread_id: row.thread_id, merged_into: null })), view: 'open_attention' });
  await act(async () => {
    mockSnapshot = { ...mockSnapshot, scopeGeneration: 2, credentialId: 'second' };
    updateTransport(false, 2);
  });
  await act(async () => updateTransport(true, 3));
  await screen.findByText('Prior');
  expect(resolutions()).toHaveLength(1);
  expect(mockChildProps.initialThreadId).toBeUndefined();
});

test('an already classified ordinary link keeps its reader while the protected resolver rechecks after reconnect', async () => {
  mockProtectedHome = true;
  const id = mockWire.show.thread_id;
  mockRouteParams = { threadId: id };
  const resolve = 'thread_ledger.assistant.home.resolve';
  let reconnecting = false;
  let finish!: (value: unknown) => void;
  const resolution = new Promise<unknown>(done => { finish = done; });
  mockRead.mockImplementation(async ({ type }) => type === resolve && reconnecting ? resolution : mockWire.list);
  render(<ThreadRoute />);
  await screen.findByText('Existing,Prior');
  const reader = mockChildProps.reader;
  await act(async () => mockChildProps.onSelection(id));
  await act(async () => mockChildProps.onShow(id, mockWire.show));

  reconnecting = true;
  await act(async () => updateTransport(false, 2));
  expect(screen.getByLabelText('select')).toBeTruthy();
  expect(mockChildProps.refreshKey).toBeNull();
  await act(async () => updateTransport(true, 3));
  expect(screen.getByLabelText('select')).toBeTruthy();
  expect(mockChildProps.reader).toBe(reader);
  expect(mockChildProps.initialThreadId).toBe(id);
  // A text sent now waits in its row until the thread is confirmed again.
  expect(mockChildProps.sendEnabled).toBe(true);
  await act(async () => finish({ type: resolve + '.error', error_code: 'thread_not_found' }));
  expect(mockChildProps.reader).toBe(reader);
  expect(mockRead.mock.calls.filter(([frame]) => frame.type === resolve)).toHaveLength(2);
});
