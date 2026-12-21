// The assistant home mount contract (docs/assistant_home_contracts.md): the session screen embeds with a caller header.
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import RouteSessionScreen, { SessionScreen } from '../app/pentacle/session/[streamId]';
import { StyleSheet, Text } from 'react-native';
const expoRouter = require('expo-router');
import usePentacleToken from '../src/hooks/usePentacleToken';
import { usePentacleStreamActions, usePentacleStreamSelectorWhen } from '../src/services/pentacleStream';
import { useUserPreference } from '../src/services/userPreferences';
import { ASSISTANT_STREAM_ID } from '../src/services/assistantIdentity';
import type { PentacleSessionSummary, PentacleStreamState, PentacleTranscriptItem, TurnState } from 'pentacle-chat-core';

const STREAM_ID = 'hostc:claude:one';

let mockParams: Record<string, unknown> = { streamId: encodeURIComponent(STREAM_ID) };
let mockState: PentacleStreamState;
let mockEarlierRow: PentacleTranscriptItem | undefined;

const mockActions = {
  sendMessage: jest.fn(),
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
  const mock = require('./helpers/mocks/expoRouter').makeMock();
  return {
    ...mock,
    useLocalSearchParams: () => mockParams,
  };
});
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../src/hooks/usePentacleToken', () => jest.fn());
jest.mock('../src/services/pentacleStream', () => ({
  usePentacleStreamActions: jest.fn(),
  usePentacleStreamSelectorWhen: jest.fn(),
  selectOptimisticQuestionAnswerIdentities: jest.fn(() => []),
  selectPentacleConnectionSlice: jest.fn((state) => ({ connected: state.connected, connecting: state.connecting })),
  samePentacleConnectionSlice: jest.fn((a, b) => a.connected === b.connected && a.connecting === b.connecting),
  selectStreamEventsLoadState: jest.fn(() => ({ currentGenerationComplete: true, fresh: true, requestStatus: 'ready' })),
  sameStreamEventsLoadState: jest.fn((a, b) => a.currentGenerationComplete === b.currentGenerationComplete && a.fresh === b.fresh && a.requestStatus === b.requestStatus),
  selectStreamSlice: jest.fn((state, streamId, options = {}) => {
    const core = require('pentacle-chat-core');
    const detail = streamId ? core.selectSessionDetail(state, streamId, options) : null;
    return {
      connecting: state.connecting,
      hasHydrated: state.hasHydrated,
      session: state.sessions.find((item: any) => item.stream_id === streamId) || null,
      detail: detail && mockEarlierRow ? { ...detail, transcriptItems: [mockEarlierRow, ...detail.transcriptItems] } : detail,
      ...(streamId && mockEarlierRow ? {
        earlierLocalMessageIds: new Set([mockEarlierRow.optimisticId]),
        earlierLocalScope: streamId,
        ...(options.earlierLocalScope === streamId ? { earlierLocalRows: [mockEarlierRow] } : {}),
      } : {}),
      workingState: state.workingStates?.[streamId],
      turn: state.workingByStream?.[streamId] ?? core.IDLE_TURN,
    };
  }),
  requestStreamEvents: jest.fn().mockResolvedValue([]),
  getPentacleStreamState: jest.fn(() => mockState),
  registerFocusedPentacleStream: jest.fn(() => jest.fn()),
  requestFocusedPentacleLivenessProbe: jest.fn(),
  consumeStreamOpenEntrySource: jest.fn(() => 'cold-jump'),
}));
jest.mock('../src/services/userPreferences', () => ({
  useUserPreference: jest.fn(),
}));

function session(): PentacleSessionSummary {
  return {
    stream_id: STREAM_ID,
    host: 'hostc',
    provider: 'claude',
    session_name: 'one',
    title: 'Chat',
    last_event_at: '2026-05-16T12:00:00Z',
    last_text: '',
    last_kind: 'USER',
    draft: '',
    pending: false,
    working: false,
    online: true,
  };
}

function setTurn(turn: TurnState | undefined) {
  const next = { ...(mockState.workingByStream ?? {}) };
  if (turn === undefined) {
    delete next[STREAM_ID];
  } else {
    next[STREAM_ID] = turn;
  }
  mockState = { ...mockState, workingByStream: next };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-05-16T12:00:00.000Z') });
  mockParams = { streamId: encodeURIComponent(STREAM_ID) };
  mockEarlierRow = undefined;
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
  };
  (usePentacleToken as jest.Mock).mockReturnValue({ isReady: true, token: 'test' });
  (usePentacleStreamActions as jest.Mock).mockReturnValue(mockActions);
  (usePentacleStreamSelectorWhen as jest.Mock).mockImplementation((_enabled, selector) => selector(mockState));
  (useUserPreference as jest.Mock).mockImplementation(() => [false, jest.fn()]);
  mockActions.sendMessage.mockResolvedValue(true);
  mockActions.sendTurn.mockReturnValue('optimistic_test_1');
});

afterEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
});

test('embedded SessionScreen renders the caller header instead of the combined header', () => {
  render(<SessionScreen streamId={STREAM_ID} header={<Text testID="assistant-header">the assistant</Text>} />);
  expect(screen.getByTestId('assistant-header')).toBeTruthy();
  expect(screen.queryByTestId('combined-session-header')).toBeNull();
  expect(screen.queryByLabelText('Back to chats')).toBeNull();
  expect(screen.getByTestId('composer-input')).toBeTruthy();
});

test('an unavailable assistant anchor opens the independent earlier reader only while enabled', () => {
  const missing = jest.fn();
  mockParams = { homeMessageId: 'earlier-message', homeHistorySource: 'earlier-thread' };
  const assistant = { ...session(), stream_id: ASSISTANT_STREAM_ID, session_kind: 'assistant_composite' as const };
  mockState.sessions = [{ ...assistant, capabilities: { protected_home_v1: true } }];
  const screenElement = <SessionScreen streamId={ASSISTANT_STREAM_ID} header={<Text>Assistant</Text>}
    onHomeAnchorMissing={missing} />;
  const mounted = render(screenElement);
  act(() => { jest.advanceTimersToNextTimer(); });
  expect(missing).not.toHaveBeenCalled();
  mockState.sessions = [{ ...assistant, capabilities: { protected_home_v1: true, shared_home_history_v1: true } }];
  mounted.rerender(React.cloneElement(screenElement));
  expect(missing).toHaveBeenCalledTimes(1);
  expect(missing).toHaveBeenCalledWith('earlier-thread', new Set(), null);
  mounted.rerender(React.cloneElement(screenElement));
  expect(missing).toHaveBeenCalledTimes(1);
});

test('earlier local text is disclosed with the original failed-message controls', () => {
  mockEarlierRow = {
    id: 'old-local', optimisticId: 'old-local', timestampLabel: '', label: 'You', source: '', provider: 'claude',
    timestamp: '2026-05-14T12:00:00Z', kind: 'USER', isUser: true, tone: 'user', eventCase: 'user-text',
    displayRule: 'bubble:user', text: 'Earlier synthetic text', pending: false, sendState: 'failed',
  };
  render(<SessionScreen streamId={STREAM_ID} header={<Text>Assistant</Text>} />);
  const disclosure = () => screen.getByRole('button', { name: 'Earlier local messages (1)' });
  expect(disclosure().props.accessibilityState.expanded).toBe(false);
  expect(screen.queryByText('Earlier synthetic text')).toBeNull();

  fireEvent.press(disclosure());
  expect(disclosure().props.accessibilityState.expanded).toBe(true);
  expect(screen.getByText('Earlier synthetic text')).toBeTruthy();
  expect(screen.getByLabelText('Retry sending')).toBeTruthy();
  expect(screen.getByLabelText('Cancel and delete')).toBeTruthy();

  fireEvent.press(disclosure());
  expect(screen.queryByText('Earlier synthetic text')).toBeNull();
  expect(mockActions.sendMessage).not.toHaveBeenCalled();
  expect(mockActions.sendTurn).not.toHaveBeenCalled();
});

test('the session route keeps its combined header', () => {
  render(<RouteSessionScreen />);
  expect(screen.getByTestId('combined-session-header')).toBeTruthy();
  expect(screen.getByLabelText('Back to chats')).toBeTruthy();
});

test('a long ordinary header keeps its provider and status in the same accessible title action, with a separate mic', () => {
  const title = 'A long ordinary chat title that must leave room for the microphone and menu';
  mockState = { ...mockState, sessions: [{ ...session(), title, provider: 'codex' }] };
  render(<RouteSessionScreen />);
  const status = screen.getByTestId('session-status-overlay-trigger');
  expect(within(status).getByText(title).props.numberOfLines).toBe(1);
  expect(within(status).getByText('Codex')).toBeTruthy();
  expect(within(status).getByLabelText('Idle')).toBeTruthy();
  expect(status.props.accessibilityValue?.text).toBe(`${title}, codex, idle`);
  expect(StyleSheet.flatten(status.props.style).minHeight).toBeGreaterThanOrEqual(44);
  const mic = screen.getByTestId('session-header-voice-mic');
  expect(within(status).queryByTestId('session-header-voice-mic')).toBeNull();
  expect(StyleSheet.flatten(mic.props.style)).toMatchObject({ minWidth: 44, minHeight: 44 });
  expect(screen.getByLabelText('Chat options')).toBeTruthy();
  expect(screen.getByLabelText('Back to chats')).toBeTruthy();
});

test.each([0, 21])('ordinary working header exposes its provider and advancing timer at %ss', seconds => {
  mockState = { ...mockState, sessions: [{ ...session(), provider: 'codex', working: true }] };
  render(<RouteSessionScreen />);
  act(() => { jest.advanceTimersByTime(seconds * 1000); });
  expect(screen.getByTestId('session-status-overlay-trigger').props.accessibilityValue.text)
    .toBe(`Chat, codex, working, 00:${String(seconds).padStart(2, '0')}`);
  expect(screen.getByTestId('status-tag-working')).toBeTruthy();
  expect(screen.getByTestId('session-header-voice-mic')).toBeTruthy();
});

test('an embedded screen never redirects away on a missing session; the route still does', () => {
  mockState = { ...mockState, sessions: [] };
  const { replace } = expoRouter.useRouter();
  const embedded = render(<SessionScreen streamId={STREAM_ID} header={<Text>the assistant</Text>} />);
  act(() => { jest.advanceTimersByTime(5_000); });
  expect(replace).not.toHaveBeenCalled();
  embedded.unmount();
  render(<RouteSessionScreen />);
  act(() => { jest.advanceTimersByTime(5_000); });
  expect(replace).toHaveBeenCalledWith('/(tabs)/assistant');
});

test('the route decodes its stream id and registers stack options; an embedded screen registers none', () => {
  const { stackScreens } = expoRouter.__mock;
  stackScreens.mockClear();
  const embedded = render(<SessionScreen streamId={STREAM_ID} header={<Text>the assistant</Text>} />);
  expect(stackScreens).not.toHaveBeenCalled();
  embedded.unmount();
  mockParams = { streamId: encodeURIComponent(STREAM_ID) };
  render(<RouteSessionScreen />);
  expect(stackScreens).toHaveBeenCalledWith(expect.objectContaining({ options: { headerShown: false } }));
  expect(mockActions.sendTurn).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByTestId('composer-input'), 'hi');
  fireEvent.press(screen.getByTestId('composer-send-button'));
  expect(mockActions.sendTurn).toHaveBeenCalledWith(STREAM_ID, 'hi');
});

test('route query params still reach the inner screen', () => {
  mockParams = { streamId: encodeURIComponent(STREAM_ID), openStatus: '1' };
  const router = expoRouter.useRouter();
  const setParams = jest.fn();
  router.setParams = setParams;
  render(<RouteSessionScreen />);
  expect(setParams).toHaveBeenCalledWith({ openStatus: undefined });
});

test('Assistant home keeps the direct composer when Threads is enabled', () => {
  mockState.sessions = [{ ...session(), session_kind: 'assistant_composite', capabilities: { thread_home_v2: true } }];
  render(<SessionScreen streamId={STREAM_ID} header={<Text testID="assistant-header">Assistant</Text>} />);
  expect(screen.getByTestId('assistant-header')).toBeTruthy();
  expect(mockActions.clearDraft).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByTestId('composer-input'), 'Assistant, what is next?');
  fireEvent.press(screen.getByTestId('composer-send-button'));
  expect(mockActions.sendTurn).toHaveBeenCalledTimes(1);
  expect(mockActions.sendTurn).toHaveBeenCalledWith(STREAM_ID, 'Assistant, what is next?');
});
