// This suite replaces the transcript browser. Keep the tab's position provider without loading native chat.
jest.mock('../src/components/chat/Chat', () => ({ ThreadPosition: require('react').createContext(null) }));
jest.mock('../src/components/chat/Opening', () => ({ ChatOpening: () => null }));
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
const mockWire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const mockId = mockWire.show.thread_id;
let mockListeners = new Set<() => void>();
let mockChildProps: any;
let mockEntries: any[] = [];
let mockShow = mockWire.show;
let mockDraft = 'First message';
let mockRevision = 'draft-revision-1';
let mockResumedId: string | undefined;
const mockSend = jest.fn();
const mockStatus = jest.fn();
const mockResume = jest.fn();
const mockRestoreDraft = jest.fn(async (requestId: string, revision: string) => { if (mockDraft) return false; mockDraft = 'First message'; mockRevision = revision; mockResumedId = requestId; return true; });
const mockConsumeResumed = jest.fn(async (requestId: string, revision: string) => { if (mockResumedId !== requestId || mockRevision !== revision) return false; mockDraft = ''; mockResumedId = undefined; return true; });
const mockClearDraft = jest.fn(async (revision: string) => {
  if (revision !== mockRevision) return false;
  mockDraft = ''; mockRevision = 'cleared-revision'; return true;
});
const mockBinding = {
  isCurrent: () => true,
  snapshot: () => ({ threadDrafts: { [mockId]: mockDraft }, threadDraftRevisions: { [mockId]: mockRevision }, threadDraftResumeIds: { [mockId]: mockResumedId }, threadIntents: mockEntries }),
  setDraft: jest.fn(async (text: string, revision: string) => { mockDraft = text; mockRevision = revision; mockResumedId = undefined; }),
  submitDraft: () => {}, settleDraft: () => undefined, retryRestores: async () => {},
  restoreDraft: mockRestoreDraft, consumeResumedDraft: mockConsumeResumed,
  clearDraftIfRevision: mockClearDraft,
  coordinator: { send: mockSend, status: mockStatus, retry: jest.fn(), resumeUnstarted: mockResume },
  subscribe: () => () => {},
};
const mockTransport = { ready: true, socketGeneration: 1, scopeGeneration: 1, credentialId: 'fixture', serverIdentity: 'ws://fixture', authNeeded: false, inventoryFresh: true, origins: [] };
let mockCounter = 0;
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => ({}) }));
jest.mock('expo-modules-core', () => ({ ...jest.requireActual('expo-modules-core'), uuid: { v4: () => `fixture-${++mockCounter}` } }));
jest.mock('../src/services/pentacleStream', () => ({
  voiceTransportSnapshot: () => mockTransport,
  subscribeVoiceTransport: (fn: () => void) => { mockListeners.add(fn); return () => mockListeners.delete(fn); },
  subscribeAssistantOriginsChanged: () => () => {},
  usePentacleStreamSelectorWhen: () => null, useThreadLaneInventoryCurrent: () => false,
  readThreadLedger: async () => mockWire.list,
  readLatestThreadTimeline: async () => ({ page: mockWire.list, coveredConfirmed: new Set<string>() }),
  createThreadSendBinding: async () => mockBinding,
}));
jest.mock('../src/components/threads/ThreadFixtureBrowser', () => ({
  ThreadFixtureBrowser: (props: any) => {
    mockChildProps = props;
    const React = require('react'); const { Text, Pressable, View } = require('react-native');
    return React.createElement(View, null,
      React.createElement(Text, { accessibilityLabel: 'draft' }, props.drafts[mockId] ?? ''),
      React.createElement(Text, { accessibilityLabel: 'turns' }, JSON.stringify(props.intents ?? [])),
      props.delivery && React.createElement(require('../src/components/chat/Delivery').DeliveryControls, props.delivery),
      React.createElement(Pressable, { accessibilityLabel: 'select', onPress: () => props.onSelection(mockId) }),
      React.createElement(Pressable, { accessibilityLabel: 'show', onPress: () => props.onShow(mockId, mockShow) }),
      React.createElement(Pressable, { accessibilityLabel: 'edit', onPress: () => props.onDraftChange(mockId, 'Independent message') }),
      React.createElement(Pressable, { accessibilityLabel: 'send', accessibilityState: { disabled: !props.sendEnabled || props.sendPending }, disabled: !props.sendEnabled || props.sendPending, onPress: () => props.onSend(mockId, props.drafts[mockId] ?? '') }));
  },
}));
import ThreadsScreen from '../app/(tabs)/threads';
const entry = (overrides: Record<string, unknown> = {}) => ({ kind: 'thread_intent', id: 'thread-intent-original', scopeHash: 'fixture-scope', createdAt: 1, transportStarted: true, intent: { threadId: mockId, requestId: 'original', input: 'First message', expectedLead: mockWire.show.append_target, draftRevision: 'draft-revision-1' }, ...overrides });
async function open() {
  render(<ThreadsScreen />);
  await waitFor(() => expect(mockChildProps?.threads.length).toBe(2));
  fireEvent.press(screen.getByLabelText('select'));
  fireEvent.press(screen.getByLabelText('show'));
  await waitFor(() => expect(screen.getByLabelText('draft').props.children).toBe(mockDraft));
}
beforeEach(() => { mockListeners = new Set(); mockEntries = []; mockShow = mockWire.show; mockDraft = 'First message'; mockRevision = 'draft-revision-1'; mockResumedId = undefined; mockCounter = 0; mockSend.mockReset(); mockStatus.mockReset(); mockResume.mockReset(); mockRestoreDraft.mockClear(); mockConsumeResumed.mockClear(); mockClearDraft.mockClear(); mockChildProps = null; });

test('a definitive stale-lead refusal does not block a separate new message', async () => {
  mockSend.mockImplementationOnce(async (intent: any) => { mockEntries = [entry({ intent, refusalCode: 'thread_public_append_stale_lead' })]; throw Object.assign(new Error('refused'), { code: 'thread_public_append_stale_lead', definitive: true }); });
  await open(); fireEvent.press(screen.getByLabelText('send'));
  await waitFor(() => expect(mockSend).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByText('Message was not sent')).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByLabelText('edit')); await Promise.resolve(); });
  expect(screen.getByLabelText('send').props.accessibilityState.disabled).toBe(false);
});

test('recovery consumes only the submitted draft revision after admission', async () => {
  mockEntries = [entry()];
  mockStatus.mockImplementation(async () => { mockEntries = [entry({ state: 'answered', dispatchId: 'dispatch-a' })]; return { state: 'answered', threadId: mockId, originalRequestId: 'original', readRequestId: 'lookup', dispatchId: 'dispatch-a' }; });
  await open();
  await waitFor(() => expect(mockClearDraft).toHaveBeenCalledWith('draft-revision-1'));
  expect(screen.getByLabelText('draft').props.children).toBe('');
});

test('refresh reconciles each unfinished turn and exposes per-request state', async () => {
  mockEntries = [entry({ state: 'admitted', dispatchId: 'dispatch-a' }), entry({ id: 'thread-intent-second', intent: { ...entry().intent, requestId: 'second', input: 'Second message', draftRevision: 'draft-revision-2' }, state: 'delivered', dispatchId: 'dispatch-b' })];
  mockStatus.mockImplementation(async (intent: any) => ({ state: 'delivered', threadId: mockId, originalRequestId: intent.requestId, readRequestId: 'lookup', dispatchId: intent.requestId === 'original' ? 'dispatch-a' : 'dispatch-b' }));
  await open();
  await waitFor(() => expect(mockStatus).toHaveBeenCalledTimes(2));
  mockStatus.mockClear();
  expect(mockChildProps.intents).toHaveLength(2);
  expect(typeof mockChildProps.onRefresh).toBe('function');
  await mockChildProps.onRefresh(mockId);
  await waitFor(() => expect(mockStatus).toHaveBeenCalledTimes(2));
  // The one still open can be looked up, the delivered one is sent. Neither says more.
  expect(screen.queryByText(/Pending|Delivered|Check status|Waiting for/)).toBeNull();
  expect(screen.getByText('Sent')).toBeTruthy();
  expect(screen.queryByLabelText('Retry message “Second message”')).toBeNull();
  mockStatus.mockClear();
  await act(async () => { fireEvent.press(screen.getByLabelText('Retry message “First message”')); });
  await waitFor(() => expect(mockStatus).toHaveBeenCalledTimes(1));
  expect(mockStatus.mock.calls[0][0]).toMatchObject({ requestId: 'original' });
  expect(mockSend).not.toHaveBeenCalled();
});

test('an identical newer draft remains after the original turn is reconciled', async () => {
  mockEntries = [entry()]; mockRevision = 'draft-revision-newer';
  mockStatus.mockImplementation(async () => { mockEntries = [entry({ state: 'answered', dispatchId: 'dispatch-a' })]; return { state: 'answered', threadId: mockId, originalRequestId: 'original', readRequestId: 'lookup', dispatchId: 'dispatch-a' }; });
  await open();
  await waitFor(() => expect(mockStatus).toHaveBeenCalledTimes(1));
  expect(mockClearDraft).toHaveBeenCalledWith('draft-revision-1');
  expect(screen.getByLabelText('draft').props.children).toBe('First message');
  expect(screen.getByLabelText('send').props.accessibilityState.disabled).toBe(false);
});


test('an uncertain submitted turn stays visible while a new draft can be sent independently', async () => {
  mockEntries = [entry()];
  mockStatus.mockResolvedValue({ state: 'unknown', threadId: mockId, originalRequestId: 'original', readRequestId: 'lookup', dispatchId: null });
  await open();
  await waitFor(() => expect(mockStatus).toHaveBeenCalled());
  expect(screen.getByText('Retry')).toBeTruthy();
  expect(screen.queryByText(/Pending|Check status/)).toBeNull();
  await act(async () => { fireEvent.press(screen.getByLabelText('edit')); await Promise.resolve(); });
  await waitFor(() => expect(screen.getByLabelText('send').props.accessibilityState.disabled).toBe(false));
  expect(mockSend).not.toHaveBeenCalled();
});


test('an unstarted message stays on its own row and only Retry uses the original intent', async () => {
  mockEntries = [entry({ transportStarted: false })];
  mockResume.mockResolvedValue({ kind: 'admitted' });
  await open();
  const retry = await screen.findByLabelText('Retry message “First message”');
  expect(screen.getByLabelText('draft').props.children).toBe('');
  expect(mockSend).not.toHaveBeenCalled(); expect(mockResume).not.toHaveBeenCalled();
  fireEvent.press(retry);
  await waitFor(() => expect(mockResume).toHaveBeenCalledWith(mockEntries[0].intent, expect.any(Function), undefined, undefined));
  expect(mockSend).not.toHaveBeenCalled();
  expect(mockRestoreDraft).not.toHaveBeenCalled();
  expect(screen.getByLabelText('draft').props.children).toBe('');
});

test('refresh distinguishes two independently failed turns and does not silently retry', async () => {
  const first = entry({ state: 'admitted', dispatchId: 'dispatch-a' });
  const second = entry({ id: 'thread-intent-second', intent: { ...entry().intent, requestId: 'second', input: 'Second', draftRevision: 'draft-revision-2' }, state: 'delivered', dispatchId: 'dispatch-b' });
  mockEntries = [first, second];
  let phase = 'waiting';
  mockStatus.mockImplementation(async (intent: any) => {
    const result = phase === 'waiting' ? (intent.requestId === 'original' ? 'admitted' : 'delivered') : (intent.requestId === 'original' ? 'not_delivered' : 'failed_after_delivery');
    const dispatchId = intent.requestId === 'original' ? 'dispatch-a' : 'dispatch-b';
    mockEntries = mockEntries.map((item) => item.intent.requestId === intent.requestId ? { ...item, state: result, dispatchId } : item);
    return { state: result, threadId: mockId, originalRequestId: intent.requestId, readRequestId: `lookup-${intent.requestId}`, dispatchId };
  });
  await open(); await waitFor(() => expect(mockStatus).toHaveBeenCalledTimes(2));
  phase = 'failed';
  await act(async () => { mockChildProps.onRefresh(mockId); await Promise.resolve(); await Promise.resolve(); });
  await waitFor(() => expect(screen.getByText('Not delivered')).toBeTruthy());
  expect(screen.getByText('Failed after delivery')).toBeTruthy();
  expect(mockSend).not.toHaveBeenCalled(); expect(mockResume).not.toHaveBeenCalled();
});

test('a not-delivered turn cannot retry against a replacement lead', async () => {
  mockShow = { ...mockWire.show, append_target: { ...mockWire.show.append_target, generation: 'replacement-generation' } };
  mockEntries = [entry({ state: 'not_delivered', dispatchId: 'dispatch-a' })];
  mockStatus.mockResolvedValue({ state: 'not_delivered', threadId: mockId, originalRequestId: 'original', readRequestId: 'lookup', dispatchId: 'dispatch-a' });
  await open();
  await waitFor(() => expect(screen.getByLabelText('Retry message “First message”')).toBeTruthy());
  expect(screen.getByLabelText('Retry message “First message”').props.accessibilityState.disabled).toBe(true);
});

test('the composer stays disabled until submitted draft recovery completes', async () => {
  mockEntries = [entry()];
  let release!: (cleared: boolean) => void;
  mockClearDraft.mockImplementationOnce(() => new Promise<boolean>((resolve) => { release = resolve; }));
  mockStatus.mockResolvedValue({ state: 'unknown', threadId: mockId, originalRequestId: 'original', readRequestId: 'lookup', dispatchId: null });
  render(<ThreadsScreen />);
  await waitFor(() => expect(mockChildProps?.threads.length).toBe(2));
  fireEvent.press(screen.getByLabelText('select')); fireEvent.press(screen.getByLabelText('show'));
  await waitFor(() => expect(mockClearDraft).toHaveBeenCalled());
  expect(mockChildProps.onDraftChange).toBeUndefined();
  await act(async () => { release(false); await Promise.resolve(); });
  await waitFor(() => expect(typeof mockChildProps.onDraftChange).toBe('function'));
});


test('Retry never overwrites a newer draft', async () => {
  mockEntries = [entry({ transportStarted: false })]; mockDraft = 'Newer draft'; mockRevision = 'newer-revision';
  await open();
  mockResume.mockResolvedValue({ kind: 'admitted' });
  fireEvent.press(screen.getByLabelText('Retry message “First message”'));
  await waitFor(() => expect(mockResume).toHaveBeenCalledTimes(1));
  expect(mockRestoreDraft).not.toHaveBeenCalled();
  expect(screen.getByLabelText('draft').props.children).toBe('Newer draft');
  expect(mockSend).not.toHaveBeenCalled();
});


test('editing beside an unstarted message creates a separate intent and never dispatches the original', async () => {
  mockEntries = [entry({ transportStarted: false })]; mockSend.mockResolvedValue({ kind: 'admitted' });
  await open();
  await screen.findByLabelText('Retry message “First message”');
  expect(screen.getByLabelText('draft').props.children).toBe('');
  await act(async () => { fireEvent.press(screen.getByLabelText('edit')); await Promise.resolve(); });
  fireEvent.press(screen.getByLabelText('send'));
  await waitFor(() => expect(mockSend).toHaveBeenCalled());
  expect(mockSend.mock.calls[0][0]).toMatchObject({ threadId: mockId, input: 'Independent message' });
  expect(mockSend.mock.calls[0][0].requestId).not.toBe('original');
  expect(mockResume).not.toHaveBeenCalled();
});

test('a replacement lead cannot receive an earlier unsent message', async () => {
  mockShow = { ...mockWire.show, append_target: { ...mockWire.show.append_target, generation: 'replacement-generation' } };
  mockEntries = [entry({ transportStarted: false })];
  await open();
  const retry = await screen.findByLabelText('Retry message “First message”');
  expect(retry.props.accessibilityState.disabled).toBe(true);
  fireEvent.press(retry);
  expect(screen.getByLabelText('draft').props.children).toBe('');
  expect(mockSend).not.toHaveBeenCalled(); expect(mockResume).not.toHaveBeenCalled();
});

test('a refreshed closed target disables the send affordance immediately', async () => {
  await open();
  await waitFor(() => expect(mockChildProps.sendEnabled).toBe(true));
  await act(async () => { mockChildProps.onShow(mockId, { ...mockWire.show, state: 'closed' }); await Promise.resolve(); });
  expect(mockChildProps.sendEnabled).toBe(false);
  expect(mockSend).not.toHaveBeenCalled();
});

test('a retry predecessor has no recovery actions or routine polls once its successor exists', async () => {
  const predecessor = entry({ state: 'not_delivered', dispatchId: 'dispatch-a' });
  const successor = entry({ id: 'thread-intent-successor', transportStarted: true, state: 'answered', dispatchId: 'dispatch-b', intent: { ...predecessor.intent, requestId: 'successor', retryOf: 'original' } });
  mockEntries = [predecessor, successor];
  mockStatus.mockImplementation(async (intent: any) => ({ state: 'not_delivered', threadId: mockId, originalRequestId: intent.requestId, readRequestId: 'read-a', dispatchId: 'dispatch-a' }));
  await open();
  await act(async () => { mockChildProps.onRefresh(mockId); await Promise.resolve(); });
  expect(mockStatus).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Retry message “First message”')).toBeNull();
});

test('only the active end of a multi-step retry chain is reconciled', async () => {
  const first = entry({ state: 'not_delivered', dispatchId: 'dispatch-a' });
  const second = entry({ id: 'thread-intent-second', state: 'not_delivered', dispatchId: 'dispatch-b', intent: { ...first.intent, requestId: 'second', retryOf: 'original' } });
  const third = entry({ id: 'thread-intent-third', state: 'admitted', dispatchId: 'dispatch-c', intent: { ...first.intent, requestId: 'third', retryOf: 'second' } });
  mockEntries = [first, second, third];
  mockStatus.mockImplementation(async (intent: any) => ({ state: 'admitted', threadId: mockId, originalRequestId: intent.requestId, readRequestId: 'read-c', dispatchId: 'dispatch-c' }));
  await open();
  await waitFor(() => expect(mockStatus).toHaveBeenCalledTimes(1));
  expect(mockStatus).toHaveBeenCalledWith(third.intent);
  expect(screen.getAllByLabelText('Retry message “First message”')).toHaveLength(1);
});

test('recovery distinguishes sends that share a long opening and retries the selected original', async () => {
  const prefix = 'Shared opening '.repeat(6);
  const texts = [prefix + 'Keep', prefix + 'Change'];
  mockEntries = texts.map((input, i) => entry({ id: 'intent-' + i, intent: { ...entry().intent, requestId: 'request-' + i, input },
    state: 'not_delivered', dispatchId: 'dispatch-' + i }));
  mockStatus.mockImplementation(async (intent: any) => ({
    state: 'not_delivered', originalRequestId: intent.requestId, threadId: mockId, readRequestId: 'status-' + intent.requestId,
    dispatchId: mockEntries.find(row => row.intent === intent).dispatchId,
  }));
  mockBinding.coordinator.retry.mockResolvedValueOnce({});
  await open();
  await waitFor(() => expect(screen.getAllByText('Retry')).toHaveLength(2));
  expect(screen.getByText(/· Shared opening .*Keep/)).toBeTruthy();
  expect(screen.getByText(/· Shared opening .*Change/)).toBeTruthy();
  for (const text of texts) expect(screen.getByLabelText('Retry message “' + text + '”')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Retry message “' + texts[1] + '”')); });
  expect(mockBinding.coordinator.retry.mock.calls.at(-1)?.[0].requestId).toBe('request-1');
});
