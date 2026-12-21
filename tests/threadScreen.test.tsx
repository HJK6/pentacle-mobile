jest.mock('../src/components/threads/ThreadOpeningComposer', () => ({ ThreadOpeningComposer: () => null }));
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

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
  coordinator: { send: mockSend, status: mockStatus, retry: mockRetry },
  subscribe: () => () => {},
};
let mockSnapshot = { ready: true, socketGeneration: 1, scopeGeneration: 1, credentialId: 'fixture', serverIdentity: 'ws://fixture', authNeeded: false, inventoryFresh: true, origins: [] };
let mockProtectedHome = false;
const updateTransport = (ready: boolean, socketGeneration: number) => {
  mockSnapshot = { ...mockSnapshot, ready, socketGeneration };
  mockListeners.forEach((fn) => fn());
};
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('expo-modules-core', () => ({ ...jest.requireActual('expo-modules-core'), uuid: { v4: () => 'fixture-uuid' } }));
jest.mock('../src/services/pentacleStream', () => ({
  voiceTransportSnapshot: () => mockSnapshot,
  subscribeVoiceTransport: (fn: () => void) => { mockListeners.add(fn); return () => mockListeners.delete(fn); },
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (state: unknown) => unknown) => select({
    sessions: [{ stream_id: require('../src/services/assistantIdentity').ASSISTANT_STREAM_ID,
      capabilities: { protected_home_v1: mockProtectedHome } }],
  }),
  useThreadLaneInventoryCurrent: () => false,
  readThreadLedger: (...args: unknown[]) => mockRead(...args),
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

beforeEach(() => {
  mockProtectedHome = false;
  mockListeners = new Set(); mockBindingCurrent = true;
  mockSnapshot = { ready: true, socketGeneration: 1, scopeGeneration: 1, credentialId: 'fixture', serverIdentity: 'ws://fixture', authNeeded: false, inventoryFresh: true, origins: [] };
  mockRead.mockReset().mockResolvedValue(mockWire.list); mockSetDraft.mockClear(); mockSend.mockReset(); mockStatus.mockReset(); mockRetry.mockReset();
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

test('disconnect hides the selected view and an old reader refuses a new socket', async () => {
  render(<ThreadsScreen />);
  await waitFor(() => expect(screen.getByText('Existing,Prior')).toBeTruthy());
  const oldReader = mockChildProps.reader;
  await act(async () => { updateTransport(false, 2); });
  expect(screen.queryByText('Existing,Prior')).toBeNull();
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
