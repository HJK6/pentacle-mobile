// The assistant home mount contract (docs/assistant_home_contracts.md): the session screen embeds with a caller header.
import React from 'react';
import { assistantAccent } from '../../../src/components/assistant/assistantIdentity';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import AssistantScreen from '../../../app/(tabs)/assistant';
import { ASSISTANT_STREAM_ID } from '../../../src/services/assistantIdentity';
const expoRouter = require('expo-router');
import usePentacleToken from '../../../src/hooks/usePentacleToken';
import { usePentacleStreamActions, usePentacleStreamSelectorWhen } from '../../../src/services/pentacleStream';
import { useUserPreference } from '../../../src/services/userPreferences';
import { questionCardStore } from '../../../src/components/questions/questionCardStore';
import { FlatList, StyleSheet } from 'react-native';
import * as summaries from '../../../src/components/chat/MessageSummary';
import { SessionScreen } from '../../../app/pentacle/session/[streamId]';
import type { PentacleSessionSummary, PentacleStreamState } from 'pentacle-chat-core';
import { legacyQuestion } from '../../questions/fixtures';
import { assistantQuestion, assistantSession } from './fixtures';
import { getActiveTheme } from '../../../constants/themes';

const STREAM_ID = ASSISTANT_STREAM_ID;
let mockIsFocused = true;
let mockOptimistic: { notificationId: string; questionId: string }[] = [];

let mockParams: Record<string, unknown> = { streamId: encodeURIComponent(STREAM_ID) };
let mockState: PentacleStreamState;
let mockVoiceTransport = { ready: true, scopeGeneration: 1, socketGeneration: 1, authNeeded: false };
let mockHomeIdentity = 1;
let mockBottomInset = 0;
const mockHistoryRead = jest.fn();
const mockTransportListeners = new Set<() => void>();

const mockActions = {
  sendMessage: jest.fn(),
  beginOptimisticQuestionAnswer: jest.fn(), answerPrompt: jest.fn(),
  queueOptimisticQuestionAnswer: jest.fn(), discardOptimisticQuestionAnswer: jest.fn(),
  dismissQuestion: jest.fn(),
  sendTurn: jest.fn(),
  enqueueTurn: jest.fn(() => 'optimistic_queued_1'),
  flushQueuedSends: jest.fn(),
  interruptSend: jest.fn(() => Promise.resolve(true)),
  appendOptimisticUserMessage: jest.fn(() => 'optimistic_test_1'),
  markOptimisticFailed: jest.fn(),
  clearDraft: jest.fn(),
  closeSession: jest.fn(),
  renameSession: jest.fn(),
};
const mockKeyboardDismiss = jest.fn();
const mockKeyboardAddListener = jest.fn(() => ({ remove: jest.fn() }));
const mockRunAfterInteractions = jest.fn((callback: () => void) => {
  callback();
  return { cancel: jest.fn() };
});

jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return new Proxy(actual, {
    get(target, prop) {
      if (prop === 'Keyboard') return { dismiss: mockKeyboardDismiss, addListener: mockKeyboardAddListener };
      if (prop === 'InteractionManager') return { runAfterInteractions: mockRunAfterInteractions };
      return target[prop as keyof typeof target];
    },
  });
});
jest.mock('expo-router', () => {
  const mock = require('../../helpers/mocks/expoRouter').makeMock();
  mock.router.navigate = jest.fn();
  return {
    ...mock,
    useLocalSearchParams: () => mockParams,
  };
});
jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockIsFocused }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: mockBottomInset, left: 0, right: 0, top: 0 }) }));
jest.mock('../../../src/hooks/usePentacleToken', () => jest.fn());
jest.mock('../../../src/services/pentacleStream', () => ({
  listNotifications: jest.fn(async () => []),
  onComposerSaved: (_id: string, saved: () => void) => saved(),
  dropUnsavedComposer: () => false,
  // The row of open threads has its own tests. Its list never answers here, so only history reads are counted.
  readThreadLedger: (request: { type: string }, ...rest: unknown[]) => request.type === 'thread_ledger.thread.list'
    ? new Promise(() => undefined) : mockHistoryRead(request, ...rest),
  subscribeAssistantOriginsChanged: () => () => {}, useThreadLaneInventoryCurrent: () => false,
  voiceTransportSnapshot: () => mockVoiceTransport,
  assistantHomeIdentity: () => mockHomeIdentity,
  subscribeVoiceTransport: (fn: () => void) => { mockTransportListeners.add(fn); return () => mockTransportListeners.delete(fn); },
  usePentacleStreamActions: jest.fn(),
  usePentacleStreamSelector: (selector: (state: any) => unknown) => selector(mockState),
  usePentacleStreamSelectorWhen: jest.fn(),
  selectOptimisticQuestionAnswerIdentities: jest.fn(() => mockOptimistic),
  selectPentacleConnectionSlice: jest.fn((state) => ({ connected: state.connected, connecting: state.connecting })),
  samePentacleConnectionSlice: jest.fn((a, b) => a.connected === b.connected && a.connecting === b.connecting),
  selectStreamEventsLoadState: jest.fn(() => ({ currentGenerationComplete: true, fresh: true, requestStatus: 'ready' })),
  sameStreamEventsLoadState: jest.fn((a, b) => a.currentGenerationComplete === b.currentGenerationComplete && a.fresh === b.fresh && a.requestStatus === b.requestStatus),
  selectStreamSlice: jest.fn((state, streamId, options = {}) => {
    const core = require('pentacle-chat-core');
    return {
      hasOlderHistoryPage: false,
      connecting: state.connecting,
      hasHydrated: state.hasHydrated,
      session: state.sessions.find((item: any) => item.stream_id === streamId) || null,
      detail: streamId ? core.selectSessionDetail(state, streamId, options) : null,
      workingState: state.workingStates?.[streamId],
      turn: state.workingByStream?.[streamId] ?? core.IDLE_TURN,
    };
  }),
  requestStreamEvents: jest.fn().mockResolvedValue([]),
  getPentacleStreamState: jest.fn(() => mockState),
  registerFocusedPentacleStream: jest.fn((id) => jest.requireActual('../../../src/services/pentacleStream').registerFocusedPentacleStream(id)),
  requestFocusedPentacleLivenessProbe: jest.fn(),
  consumeStreamOpenEntrySource: jest.fn(() => 'cold-jump'),
}));
jest.mock('../../../src/services/userPreferences', () => ({
  useUserPreference: jest.fn(),
}));

function session(): PentacleSessionSummary {
  return {
    stream_id: STREAM_ID,
    host: 'hostc',
    provider: 'claude',
    session_name: 'one',
    display_name: 'Lews', title: 'Older title',
    last_event_at: '2026-05-16T12:00:00Z',
    last_text: '',
    last_kind: 'USER',
    draft: '',
    pending: false,
    working: false,
    online: true,
  };
}

beforeEach(() => {
  questionCardStore.reset();
  mockHistoryRead.mockReset();
  mockVoiceTransport = { ready: true, scopeGeneration: 1, socketGeneration: 1, authNeeded: false };
  mockHomeIdentity = 1;
  mockBottomInset = 0;
  mockIsFocused = true;
  mockOptimistic = [];
  jest.requireActual('../../../src/services/pentacleStream').__resetPentacleStreamForTests();
  jest.useFakeTimers({ now: new Date('2026-05-16T12:00:00.000Z') });
  mockParams = { streamId: encodeURIComponent(STREAM_ID) };
  mockState = {
    connected: true,
    connecting: false,
    hasHydrated: true,
    hosts: {},
    sessions: [session()],
    drafts: {},
    events: [],
    machineStats: {},
    updates: [],
    notifications: [],
    workingStates: {},
    workingByStream: {},
    workLanes: { lanes: [], truncated: false, generated_at: '', counts: { open: 0, active: 0, paused: 0, blocked: 0 } },
  };
  (usePentacleToken as jest.Mock).mockReturnValue({ isReady: true, token: 'test' });
  (usePentacleStreamActions as jest.Mock).mockReturnValue(mockActions);
  (usePentacleStreamSelectorWhen as jest.Mock).mockImplementation((_enabled, selector) => selector(mockState));
  (useUserPreference as jest.Mock).mockImplementation(() => [false, jest.fn()]);
  mockActions.sendMessage.mockResolvedValue(true);
  mockActions.sendTurn.mockReturnValue('optimistic_test_1');
});

afterEach(() => {
  jest.requireActual('../../../src/services/pentacleStream').__resetPentacleStreamForTests();
  jest.useRealTimers();
  jest.clearAllMocks();
});


test.each(['credential revocation', 'view rollback'])('earlier assistant history starts at its ledger anchor and clears on %s', async (ending) => {
  const source = 'thr-earlier', message = 'earlier-message';
  const row = { subject_kind: 'operator_message', subject_stream: STREAM_ID, subject_id: message,
    entry_kind: 'operator_message', happened_at: '2026-05-16T12:00:00Z', author: 'operator',
    opening_words: 'Earlier ledger message', detail: '', source_missing: false, pointer: {},
    full_text: true, text: 'Earlier ledger message' };
  const anchor = [row.happened_at, message, row.subject_kind, STREAM_ID];
  mockParams = { homeMessageId: message, homeHistorySource: source, homeHistoryAnchor: JSON.stringify(anchor) };
  mockState.sessions = [{ ...session(), session_kind: 'assistant_composite',
    capabilities: { protected_home_v1: true, shared_home_history_v1: true } }];
  mockHistoryRead.mockResolvedValue({ type: 'thread_ledger.assistant.home.history.ok', stream_id: STREAM_ID,
    source_thread_id: source, entries: [row], next_key: anchor, has_more: true });
  const view = render(<AssistantScreen />);
  await act(async () => { jest.advanceTimersToNextTimer(); });
  expect(screen.getByText(row.text)).toBeTruthy();
  expect(mockHistoryRead).toHaveBeenCalledWith(expect.objectContaining({ thread_id: source, anchor_key: anchor }), expect.any(String));
  const older = {...row, subject_id: 'earliest', text: 'Older page', happened_at:'2026-05-16T11:00:00Z'};
  mockHistoryRead.mockResolvedValueOnce({type:'thread_ledger.assistant.home.history.ok', stream_id:STREAM_ID,
    source_thread_id:source, entries:[row, older], next_key:[older.happened_at, older.subject_id, older.subject_kind, STREAM_ID]});
  const lists = () => screen.UNSAFE_getAllByType(FlatList);
  const mounted = lists().length;
  await act(async () => { fireEvent.press(screen.getByText('Load earlier messages')); });
  expect(lists()).toHaveLength(mounted);
  expect(mockHistoryRead).toHaveBeenLastCalledWith(expect.objectContaining({after_key:anchor}), expect.any(String));
  expect(screen.getAllByText(row.text)).toHaveLength(1);
  expect(screen.getAllByText(older.text)).toHaveLength(1);
  mockState = { ...mockState, events: [{ daemon_seq: 1, stream_id: STREAM_ID, host: 'hostc', provider: 'claude',
    session_id: 'assistant', session_name: 'assistant', kind: 'USER', timestamp: row.happened_at,
    message_id: message, text: 'Live assistant-stream occurrence' }] };
  view.rerender(<AssistantScreen />);
  expect(screen.queryByText(row.text)).toBeNull();
  expect(screen.getByText('Back to conversation')).toBeTruthy();
  if (ending === 'credential revocation') {
    await act(async () => {
      mockVoiceTransport = { ...mockVoiceTransport, ready: false, authNeeded: true };
      mockHomeIdentity += 1;
      mockTransportListeners.forEach(listener => listener());
    });
  } else {
    const enabled = mockState.sessions;
    mockState = { ...mockState, sessions: [{ ...enabled[0], capabilities: { protected_home_v1: true } }] };
    view.rerender(<AssistantScreen />);
    mockState = { ...mockState, sessions: enabled };
    view.rerender(<AssistantScreen />);
  }
  expect(screen.queryByText(row.text)).toBeNull();
  expect(screen.queryByText('Back to conversation')).toBeNull();
  expect(mockHistoryRead).toHaveBeenCalledTimes(2);
});

// The earlier-history sheet through a plain drop: the same account and front desk identity keep it open with
// its rows; nothing is read while down; what the drop interrupted is read on the next ready connection.
function earlierSheet() {
  const source = 'thr-earlier', message = 'earlier-message';
  const row = { subject_kind: 'operator_message', subject_stream: STREAM_ID, subject_id: message,
    entry_kind: 'operator_message', happened_at: '2026-05-16T12:00:00Z', author: 'operator',
    opening_words: 'Earlier ledger message', detail: '', source_missing: false, pointer: {},
    full_text: true, text: 'Earlier ledger message' };
  const anchor = [row.happened_at, message, row.subject_kind, STREAM_ID];
  mockParams = { homeMessageId: message, homeHistorySource: source, homeHistoryAnchor: JSON.stringify(anchor) };
  mockState.sessions = [{ ...session(), session_kind: 'assistant_composite',
    capabilities: { protected_home_v1: true, shared_home_history_v1: true } }];
  const page = { type: 'thread_ledger.assistant.home.history.ok', stream_id: STREAM_ID,
    source_thread_id: source, entries: [row], next_key: anchor };
  return { row, page };
}
const transport = (patch: Partial<typeof mockVoiceTransport>, identity = mockHomeIdentity) => act(async () => {
  mockVoiceTransport = { ...mockVoiceTransport, ...patch };
  mockHomeIdentity = identity;
  mockTransportListeners.forEach(listener => listener());
});
const dropLink = () => transport({ ready: false, socketGeneration: mockVoiceTransport.socketGeneration + 1 });
const restoreLink = () => transport({ ready: true, socketGeneration: mockVoiceTransport.socketGeneration + 1 });

test('earlier history evidence hides the final Home sheet cursor', async () => {
  const { row, page } = earlierSheet();
  mockHistoryRead.mockResolvedValue({...page, has_more: false});
  render(<AssistantScreen />);
  await act(async () => { jest.advanceTimersToNextTimer(); });
  expect(screen.getByText(row.text)).toBeTruthy();
  expect(mockHistoryRead).toHaveBeenCalledTimes(1);
  expect(screen.queryAllByText('Load earlier messages', {includeHiddenElements: true}).length).toBe(0);
});

test('a plain drop keeps the earlier-history sheet open with its rows, and a loaded sheet is not read again', async () => {
  const { row, page } = earlierSheet();
  mockHistoryRead.mockResolvedValue({...page, has_more: true});
  render(<AssistantScreen />);
  await act(async () => { jest.advanceTimersToNextTimer(); });
  expect(screen.getByText(row.text)).toBeTruthy();
  expect(mockHistoryRead).toHaveBeenCalledTimes(1);
  await dropLink();
  expect(screen.getByText('Back to conversation')).toBeTruthy();
  expect(screen.getByText(row.text)).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText('Load earlier messages')); });
  expect(mockHistoryRead).toHaveBeenCalledTimes(1);
  await restoreLink();
  await act(async () => { jest.advanceTimersToNextTimer(); });
  expect(screen.getByText(row.text)).toBeTruthy();
  expect(screen.queryByText('Earlier history unavailable')).toBeNull();
  expect(mockHistoryRead).toHaveBeenCalledTimes(1);
});

// The sheet has its own colour and no composer: no text shows behind the arrow button, nor below it.
async function scrolledSheet() {
  const { row, page } = earlierSheet();
  mockHistoryRead.mockResolvedValue(page);
  render(<AssistantScreen />);
  await act(async () => { jest.advanceTimersToNextTimer(); });
  expect(screen.getByText(row.text)).toBeTruthy();
  fireEvent.scroll(screen.getAllByTestId('transcript-list').at(-1)!, { nativeEvent: {
    contentOffset: { x: 0, y: 360 }, layoutMeasurement: { height: 400, width: 360 }, contentSize: { height: 1600, width: 360 },
  } });
  const strip = screen.getByTestId('new-messages-strip');
  expect(within(strip).getByTestId('new-messages-pill')).toBeTruthy();
  return StyleSheet.flatten(strip.props.style);
}
test('the strip behind the arrow button of the earlier-history sheet has its colour and reaches its lower edge', async () => {
  expect(await scrolledSheet()).toMatchObject({ backgroundColor: getActiveTheme().palette.panel, bottom: 0 });
});
test('the arrow button of the earlier-history sheet leaves room for the home indicator, not for a composer', async () => {
  mockBottomInset = 34;
  expect((await scrolledSheet()).paddingBottom).toBe(42);
});

test('a first page cut by a drop is not unavailable and loads on the next ready connection of the same identity', async () => {
  const { row, page } = earlierSheet();
  let fail!: (error: Error) => void;
  mockHistoryRead.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  render(<AssistantScreen />);
  await act(async () => { jest.advanceTimersToNextTimer(); });
  expect(mockHistoryRead).toHaveBeenCalledTimes(1);
  await dropLink();
  await act(async () => { fail(new Error('Pentacle stream disconnected')); });
  expect(screen.getByText('Back to conversation')).toBeTruthy();
  expect(screen.queryByText('Earlier history unavailable')).toBeNull();
  mockHistoryRead.mockResolvedValue(page);
  await restoreLink();
  await act(async () => { jest.advanceTimersToNextTimer(); });
  expect(mockHistoryRead).toHaveBeenCalledTimes(2);
  expect(screen.getByText(row.text)).toBeTruthy();
});

test.each([
  ['another front desk identity', () => transport({ ready: true, socketGeneration: 3 }, mockHomeIdentity + 1)],
  ['a changed account', () => transport({ ready: false, scopeGeneration: 2 })],
])('%s after a drop closes the earlier-history sheet', async (_name, change) => {
  const { row, page } = earlierSheet();
  mockHistoryRead.mockResolvedValue(page);
  render(<AssistantScreen />);
  await act(async () => { jest.advanceTimersToNextTimer(); });
  expect(screen.getByText(row.text)).toBeTruthy();
  await dropLink();
  expect(screen.getByText('Back to conversation')).toBeTruthy();
  await change();
  expect(screen.queryByText('Back to conversation')).toBeNull();
  expect(mockHistoryRead).toHaveBeenCalledTimes(1);
});

test('an older daemon without a ledger anchor leaves a missing requested occurrence unavailable', async () => {
  mockParams = { homeHistorySource: 'thr-earlier', homeMessageId: 'missing-occurrence' };
  mockState.sessions = [{ ...session(), session_kind: 'assistant_composite',
    capabilities: { protected_home_v1: true, shared_home_history_v1: true } }];
  render(<AssistantScreen />);
  await act(async () => { jest.advanceTimersToNextTimer(); });
  expect(screen.getByText('Earlier history unavailable')).toBeTruthy();
  expect(mockHistoryRead).not.toHaveBeenCalled();
});

test('The assistant renders its synthetic transcript and composer through the real embedded SessionScreen', async () => {
  mockState.events = [{ daemon_seq: 1, stream_id: STREAM_ID, host: 'hostc', provider: 'claude',
    session_id: 'assistant', session_name: 'assistant', kind: 'ASSIST',
    timestamp: '2026-05-16T12:00:00Z', text: 'Synthetic assistant greeting', publish_kind: 'prose' }];
  render(<AssistantScreen />);
  await act(async () => {});
  expect(screen.getByTestId('assistant-header')).toBeTruthy();
  expect(screen.queryByTestId('combined-session-header')).toBeNull();
  expect(screen.getByText('Synthetic assistant greeting')).toBeTruthy();
  expect(screen.getByTestId('composer-input')).toBeTruthy();
  fireEvent.changeText(screen.getByTestId('composer-input'), 'Synthetic request');
  fireEvent.press(screen.getByTestId('composer-send-button'));
  expect(mockActions.sendTurn).toHaveBeenCalledWith(STREAM_ID, 'Synthetic request');
});

test('the header lanes tap opens Atlas once per focus visit without losing the assistant focus pin', async () => {
  const stream = jest.requireActual('../../../src/services/pentacleStream');
  const registration = require('../../../src/services/pentacleStream').registerFocusedPentacleStream;
  const view = render(<AssistantScreen />);
  await act(async () => {});
  const router = expoRouter.useRouter();
  expect(stream.__getFocusedPentacleStreamForTests()).toBe(STREAM_ID);
  const lanes = screen.getByLabelText('Lews status, 0 open lanes');
  fireEvent.press(lanes);
  fireEvent.press(lanes);
  expect(router.navigate).toHaveBeenCalledTimes(1);
  expect(router.navigate).toHaveBeenCalledWith('/(tabs)/atlas');
  expect(registration).toHaveBeenCalledTimes(1);
  mockIsFocused = false;
  view.rerender(<AssistantScreen />);
  mockIsFocused = true;
  view.rerender(<AssistantScreen />);
  fireEvent.press(screen.getByLabelText('Lews status, 0 open lanes'));
  expect(router.navigate).toHaveBeenCalledTimes(2);
  expect(stream.__getFocusedPentacleStreamForTests()).toBe(STREAM_ID);
  view.unmount();
  expect(stream.__getFocusedPentacleStreamForTests()).toBeNull();
});

test('a failed lanes router dispatch can be retried', async () => {
  render(<AssistantScreen />);
  await act(async () => {});
  const router = expoRouter.useRouter();
  router.navigate.mockImplementationOnce(() => { throw new Error('Synthetic router unavailable'); });
  fireEvent.press(screen.getByLabelText('Lews status, 0 open lanes'));
  fireEvent.press(screen.getByLabelText('Lews status, 0 open lanes'));
  expect(router.navigate).toHaveBeenCalledTimes(2);
});

test('zero pending Questions tap is a no-op across focus visits', async () => {
  const view = render(<AssistantScreen />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Questions, 0 pending'));
  expect(expoRouter.useRouter().push).not.toHaveBeenCalled();
  expect(questionCardStore.getSnapshot().shown).toBe(false);
  mockIsFocused = false; view.rerender(<AssistantScreen />);
  mockIsFocused = true; view.rerender(<AssistantScreen />);
  fireEvent.press(screen.getByLabelText('Questions, 0 pending'));
  expect(expoRouter.useRouter().push).not.toHaveBeenCalled();
});


test('the Questions badge derives from real fixture state, include the assistant deck pages, and respect partial answers', async () => {
  const other = 'hostc:claude:needs-you';
  mockState = { ...mockState, sessions: [session(), assistantSession(other), assistantSession('hostc:claude:working', { working: true })],
    notifications: [assistantQuestion(STREAM_ID, 2), assistantQuestion(other, 2, 1)] };
  const view = render(<AssistantScreen />);
  await act(async () => {});
  expect(screen.getByLabelText('Questions, 3 pending')).toBeTruthy();
  // Busy sessions are not lanes: the header count is the daemon's open-lane count.
  expect(screen.getByLabelText('Lews status, 0 open lanes')).toBeTruthy();
  mockState = { ...mockState, workLanes: { lanes: [], truncated: false, generated_at: '',
    counts: { open: 3, active: 1, paused: 1, blocked: 1 } } };
  view.rerender(<AssistantScreen />);
  expect(screen.getByLabelText('Lews status, 3 open lanes, 1 blocked')).toBeTruthy();
  expect(screen.getByText('3 LANES')).toBeTruthy();
  expect(screen.getByTestId('assistant-lanes-blocked').props.children).toEqual([1, ' BLOCKED']);
  expect(screen.getByLabelText('Questions, 3 pending')).toBeTruthy();
  mockOptimistic = [{ notificationId: `question-${STREAM_ID}`, questionId: `q-${STREAM_ID}-0` }];
  mockState = { ...mockState };
  view.rerender(<AssistantScreen />);
  expect(screen.getByLabelText('Questions, 2 pending')).toBeTruthy();
  mockState = { ...mockState, notifications: [] };
  view.rerender(<AssistantScreen />);
  expect(screen.queryByTestId('assistant-questions-badge')).toBeNull();
});


test('Questions toggles the bottom transcript card with an identical header button and no overlay navigation', async () => {
  mockState = { ...mockState, notifications: [assistantQuestion(STREAM_ID, 2)], events: [{ daemon_seq: 1, stream_id: STREAM_ID,
    host: 'hostc', provider: 'claude', session_id: 'assistant', session_name: 'assistant', kind: 'ASSIST',
    timestamp: '2026-05-16T12:00:00Z', text: 'Synthetic greeting', publish_kind: 'prose' }] };
  render(<AssistantScreen />);
  await act(async () => {});
  const button = screen.getByLabelText('Questions, 2 pending');
  const buttonBefore = StyleSheet.flatten(button.props.style);
  expect(buttonBefore).toMatchInlineSnapshot(`
{
  "alignItems": "center",
  "backgroundColor": "rgba(8,11,10,0.7)",
  "borderColor": "rgba(120,255,160,0.16)",
  "borderRadius": 4,
  "borderWidth": 1,
  "height": 40,
  "justifyContent": "center",
  "width": 40,
}
`);
  const list = screen.UNSAFE_getByType(FlatList);
  expect(list.props.inverted).toBe(true);
  const bottom = within(list).getByTestId('transcript-bottom-item');
  expect(within(bottom).getByTestId('question-deck-card')).toBeTruthy();
  const header: React.ReactElement<{ children?: React.ReactNode }> | undefined = list.props.ListHeaderComponent;
  const headerItems = header?.type === React.Fragment ? React.Children.toArray(header.props.children) : [header];
  expect(headerItems.at(-1)).toEqual(expect.objectContaining({
    props: expect.objectContaining({ testID: 'transcript-bottom-item' }),
  }));
  expect(screen.queryByTestId('question-fab')).toBeNull();
  fireEvent.press(button);
  expect(screen.queryByTestId('question-deck-card')).toBeNull();
  expect(StyleSheet.flatten(button.props.style)).toEqual(buttonBefore);
  expect(button.props.accessibilityState?.selected).toBeUndefined();
  expect(button.props.accessibilityState?.expanded).toBeUndefined();
  fireEvent.press(button);
  expect(screen.getByTestId('question-deck-card')).toBeTruthy();
  expect(expoRouter.useRouter().push).not.toHaveBeenCalled();
});

test.each([
  ['short', 0, 260],
  ['short above the keyboard', 280, 240],
  ['tall above the keyboard', 280, 540],
] as const)('opening questions reveals the card from earlier messages (%s)', async (_, keyboard, height) => {
  mockState = { ...mockState, notifications: [assistantQuestion(STREAM_ID, 2)], events: Array.from({length: 30}, (__, i) => ({
    stream_id: STREAM_ID, host: 'hostc', provider: 'claude' as const, session_id: 'assistant', session_name: 'assistant',
    daemon_seq: i + 1, kind: 'ASSIST' as const,
    timestamp: new Date(Date.now() - (30 - i) * 1000).toISOString(), text: 'Reply ' + i, publish_kind: 'prose' as const,
  })) };
  const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
  const calls = mockKeyboardAddListener.mock.calls as unknown as [string, (event: unknown) => void][];
  const start = calls.length;
  const settle = () => act(async () => { jest.advanceTimersByTime(300); });
  try {
    render(<AssistantScreen />);
    await settle();
    const list = () => screen.UNSAFE_getAllByType(FlatList).find(view => view.props.testID === 'transcript-list')!.props;
    const button = () => screen.getByLabelText('Questions, 2 pending');
    const layout = (h: number) => ({ nativeEvent: { layout: { width: 390, height: h, x: 0, y: 0 } } });
    const drag = (y: number) => act(() => {
      const event = { nativeEvent: { contentOffset: { x: 0, y } } };
      list().onScrollBeginDrag(event);
      list().onScroll(event);
      list().onScrollEndDrag(event);
    });
    expect(screen.getByTestId('question-deck-card')).toBeTruthy();
    drag(420);
    await settle();
    scroll.mockClear();
    fireEvent.press(button());
    act(() => { list().onContentSizeChange(390, 2400); });
    await settle();
    expect(screen.queryByTestId('question-deck-card')).toBeNull();
    expect(scroll).not.toHaveBeenCalled();
    if (keyboard) {
      act(() => {
        for (const [event, callback] of calls.slice(start)) {
          if (event === 'keyboardWillShow' || event === 'keyboardDidShow') callback({ endCoordinates: { height: keyboard } });
        }
      });
      expect(StyleSheet.flatten(list().style).marginBottom).toBeGreaterThanOrEqual(keyboard);
    }
    const viewport = 640 - keyboard;
    act(() => { list().onLayout(layout(viewport)); });
    await settle();
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.press(button());
    expect(screen.getByTestId('question-deck-card')).toBeTruthy();
    act(() => {
      screen.getByTestId('transcript-bottom-item').props.onLayout?.(layout(height));
      list().onContentSizeChange(390, 2400 + height);
    });
    await settle();
    const offset = Math.max(0, height + StyleSheet.flatten(list().contentContainerStyle).paddingTop - viewport);
    expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({offset}));
    // Closing the card leads back to the row the reader left, also when a reply has come below it and the list has
    // grown by the room of a work timer that is gone.
    act(() => { list().onLayout(layout(viewport + 36)); });
    await settle();
    scroll.mockClear();
    fireEvent.press(screen.getByTestId('questions-close'));
    act(() => { list().onContentSizeChange(390, 2440); });
    await settle();
    expect(scroll.mock.calls).toEqual([[{ offset: 424, animated: false }]]);
    act(() => { list().onLayout(layout(viewport)); });
    expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
    fireEvent.press(button());
    act(() => {
      screen.getByTestId('transcript-bottom-item').props.onLayout?.(layout(height));
      list().onContentSizeChange(390, 2440 + height);
    });
    await settle();
    // Once the reader scrolls again, hiding the card must not pull them down.
    drag(510);
    await settle();
    scroll.mockClear();
    fireEvent.press(screen.getByTestId('questions-close'));
    act(() => { list().onContentSizeChange(390, 2400); });
    await settle();
    expect(scroll).not.toHaveBeenCalled();
    expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
  } finally { scroll.mockRestore(); }
});

test('a message sent while a short question card is open keeps the chat at it when the card closes', async () => {
  mockState = { ...mockState, notifications: [assistantQuestion(STREAM_ID, 1)], events: [{ daemon_seq: 1, stream_id: STREAM_ID, host: 'hostc',
    provider: 'claude', session_id: 'assistant', session_name: 'assistant', kind: 'ASSIST',
    timestamp: '2026-05-16T12:00:00Z', text: 'A reply', publish_kind: 'prose' }] };
  const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
  const settle = () => act(async () => { jest.advanceTimersByTime(300); });
  try {
    render(<AssistantScreen />);
    await settle();
    const list = () => screen.UNSAFE_getAllByType(FlatList).find(view => view.props.testID === 'transcript-list')!.props;
    const button = () => screen.getByLabelText(/^Questions, /);
    fireEvent.press(button());
    act(() => {
      const event = { nativeEvent: { contentOffset: { x: 0, y: 420 } } };
      list().onContentSizeChange(390, 2400);
      list().onScrollBeginDrag(event);
      list().onScroll(event);
      list().onScrollEndDrag(event);
    });
    fireEvent.press(button());
    act(() => { list().onContentSizeChange(390, 2660); });
    await settle();
    fireEvent.changeText(screen.getByTestId('composer-input'), 'My own words');
    await act(async () => { fireEvent.press(screen.getByTestId('composer-send-button')); });
    await settle();
    scroll.mockClear();
    fireEvent.press(screen.getByTestId('questions-close'));
    act(() => { list().onContentSizeChange(390, 2440); });
    await settle();
    expect(scroll.mock.calls.every(([to]) => (to as { offset: number }).offset === 0)).toBe(true);
  } finally { scroll.mockRestore(); }
});

test('the strip behind the arrow tells the summaries how much of the lower edge it covers', async () => {
  mockState = { ...mockState, events: [{ daemon_seq: 1, stream_id: STREAM_ID, host: 'hostc', provider: 'claude',
    session_id: 'assistant', session_name: 'assistant', kind: 'ASSIST',
    timestamp: '2026-05-16T12:00:00Z', text: 'A reply', publish_kind: 'prose' }] };
  const held = jest.spyOn(summaries, 'useSummaryScroll');
  render(<AssistantScreen />);
  await act(async () => { jest.advanceTimersByTime(300); });
  const cover = jest.spyOn(held.mock.results.at(-1)!.value.scroll, 'cover');
  const scrollTo = (y: number) => act(() => {
    const list = screen.UNSAFE_getAllByType(FlatList).find(view => view.props.testID === 'transcript-list')!.props;
    const event = { nativeEvent: { contentOffset: { x: 0, y } } };
    list.onScrollBeginDrag(event);
    list.onScroll(event);
    list.onScrollEndDrag(event);
  });
  scrollTo(420);
  fireEvent(screen.getByTestId('new-messages-strip'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 46 } } });
  expect(cover).toHaveBeenLastCalledWith(46);
  scrollTo(0);
  expect(screen.queryByTestId('new-messages-strip')).toBeNull();
  expect(cover).toHaveBeenLastCalledWith(0);
});

test('an ordinary session never accepts an embedded bottom item', async () => {
  const other = 'hostc:claude:ordinary';
  mockState = { ...mockState, sessions: [assistantSession(other)], events: [{ daemon_seq: 1, stream_id: other,
    host: 'hostc', provider: 'claude', session_id: 'ordinary', session_name: 'ordinary', kind: 'ASSIST',
    timestamp: '2026-05-16T12:00:00Z', text: 'Ordinary greeting', publish_kind: 'prose' }] };
  render(<SessionScreen streamId={other} />);
  await act(async () => {});
  expect(screen.queryByTestId('question-deck-card')).toBeNull();
});


test('live assistant name and host changes update the header through the single identity adapter', async () => {
  const view = render(<AssistantScreen />);
  await act(async () => {});
  expect(screen.getByLabelText('Lews status, 0 open lanes')).toBeTruthy();
  const Header = require('../../../src/components/assistant/AssistantHeader').default;
  expect(view.UNSAFE_getByType(Header).props.identity).toMatchObject({ hostId: 'hostc', sigilKind: 'djinni' });
  expect(assistantAccent(view.UNSAFE_getByType(Header).props.identity)).toBe('#1f5bff');
  mockState = { ...mockState, sessions: [{ ...session(), display_name: 'Example guide', host: 'hostb' }] };
  view.rerender(<AssistantScreen />);
  expect(screen.getByLabelText('Example guide status, 0 open lanes')).toBeTruthy();
  expect(view.UNSAFE_getByType(Header).props.identity).toMatchObject({ hostId: 'hostb', sigilKind: 'djinni' });
  expect(assistantAccent(view.UNSAFE_getByType(Header).props.identity)).toBe('#ff2e3e');
  mockState = { ...mockState, sessions: [{ ...session(), display_name: '', title: '' }] };
  view.rerender(<AssistantScreen />);
  expect(screen.getByLabelText('Zephyr status, 0 open lanes')).toBeTruthy();
});


test('the assistant header omits the Chats menu and Scheduled while retaining its active controls', async () => {
  render(<AssistantScreen />);
  await act(async () => {});
  expect(screen.queryByTestId('assistant-scheduled')).toBeNull();
  expect(screen.queryByLabelText('Scheduled')).toBeNull();
  expect(screen.queryByText(/SCHEDULED/)).toBeNull();
  expect(screen.queryByLabelText(/^Sessions,/)).toBeNull();
  expect(screen.queryByLabelText('New session')).toBeNull();
  expect(screen.getByLabelText('Lews status, 0 open lanes')).toBeTruthy();
  expect(screen.getByLabelText('Questions, 0 pending')).toBeTruthy();
  expect(screen.getByTestId('header-voice-mic')).toBeTruthy();
});


function questionHostState() {
  mockState = { ...mockState, notifications: [assistantQuestion(STREAM_ID, 1)], events: [{ daemon_seq: 1, stream_id: STREAM_ID,
    host: 'hostc', provider: 'claude', session_id: 'assistant', session_name: 'assistant', kind: 'ASSIST',
    timestamp: '2026-05-16T12:00:00Z', text: 'Choose below', publish_kind: 'prose' }] };
}
async function settleQuestion() { for (let i = 0; i < 25; i++) await Promise.resolve(); }

test.each([false, true])('Assistant host pins a final submit through settlement and keeps a rejection draft (reject=%s)', async (reject) => {
  questionHostState();
  const original = mockState.notifications;
  let resolve!: () => void;
  let fail!: (error: Error) => void;
  const pending = new Promise<void>((yes, no) => { resolve = yes; fail = no; });
  mockActions.beginOptimisticQuestionAnswer.mockImplementation(() => { mockState = { ...mockState, notifications: [] }; return 'question-opt'; });
  mockActions.answerPrompt.mockReturnValue(pending);
  mockActions.discardOptimisticQuestionAnswer.mockImplementation(() => { mockState = { ...mockState, notifications: original }; });
  render(<AssistantScreen />);
  await act(async () => {});
  fireEvent.press(screen.getByTestId('questions-option-1'));
  await act(async () => { fireEvent.press(screen.getByTestId('questions-submit')); await settleQuestion(); });
  expect(screen.getByTestId('questions-counter')).toHaveTextContent('QUESTION 1 / 1');
  expect(screen.getByTestId('questions-submit-label')).toHaveTextContent('Sending');
  await act(async () => { if (reject) fail(new Error('Answer rejected')); else resolve(); await settleQuestion(); });
  if (reject) {
    expect(screen.getByTestId('questions-item-error')).toHaveTextContent('Answer rejected');
    expect(screen.getByTestId('questions-submit-label')).toHaveTextContent('Send all answers');
  } else expect(screen.queryByTestId('question-deck-card')).toBeNull();
});


test('Assistant host retains a final legacy error banner until it is dismissed', async () => {
  questionHostState();
  const other = 'hostc:claude:legacy';
  mockState = { ...mockState, notifications: [], sessions: [session(), assistantSession(other, { question: legacyQuestion() })] };
  mockActions.beginOptimisticQuestionAnswer.mockReturnValue('legacy-opt');
  mockActions.dismissQuestion.mockImplementation(async () => { mockState = { ...mockState, sessions: mockState.sessions.map(s => ({ ...s, question: null })) }; });
  mockActions.sendMessage.mockRejectedValue(new Error('Offline'));
  render(<AssistantScreen />);
  await act(async () => {});
  fireEvent.press(screen.getByTestId('questions-option-1'));
  await act(async () => { fireEvent.press(screen.getByTestId('questions-submit')); await settleQuestion(); });
  expect(screen.getByTestId('questions-legacy-error')).toBeTruthy();
  expect(screen.getByTestId('questions-legacy-see-chat')).toBeTruthy();
  fireEvent.press(screen.getByTestId('questions-legacy-dismiss'));
  expect(screen.queryByTestId('question-deck-card')).toBeNull();
});

test('Assistant header reopens a hidden in-flight draft when another question remains pending', async () => {
  questionHostState();
  const other = 'hostc:claude:other';
  mockState = { ...mockState, sessions: [...mockState.sessions, assistantSession(other)], notifications: [...mockState.notifications, assistantQuestion(other, 1)] };
  let resolve!: () => void;
  mockActions.beginOptimisticQuestionAnswer.mockImplementation(() => {
    mockState = { ...mockState, notifications: mockState.notifications.filter(n => n.answer_to_stream_id !== STREAM_ID) };
    return 'pending-opt';
  });
  mockActions.answerPrompt.mockReturnValue(new Promise<void>(yes => { resolve = yes; }));
  const view = render(<AssistantScreen />);
  await act(async () => {});
  fireEvent.press(screen.getByTestId('questions-option-1'));
  await act(async () => { fireEvent.press(screen.getByTestId('questions-submit')); await settleQuestion(); });
  view.rerender(<AssistantScreen />);
  expect(screen.getByLabelText('Questions, 1 pending')).toBeTruthy();
  fireEvent.press(screen.getByTestId('questions-close'));
  expect(screen.queryByTestId('question-deck-card')).toBeNull();
  fireEvent.press(screen.getByLabelText('Questions, 1 pending'));
  expect(screen.getByTestId('questions-submit-label')).toHaveTextContent('Sending');
  await act(async () => { resolve(); await settleQuestion(); });
});
