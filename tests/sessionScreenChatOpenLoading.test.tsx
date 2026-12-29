import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { INITIAL_PENTACLE_LIMITS } from 'pentacle-chat-core';
import usePentacleToken from '../src/hooks/usePentacleToken';
import {
  requestStreamEvents,
  usePentacleStreamActions,
  usePentacleStreamSelectorWhen,
} from '../src/services/pentacleStream';

// Production chat-open path: the bucket-backed shell selector is available, so
// the screen renders from selectChatOpenLoadState and defers the transcript to
// InteractionManager (no armed harness).
const STREAM_ID = 'hostc:codex:one';
let mockState: any;
let mockHistoryLoadState: { currentGenerationComplete: boolean; fresh: boolean; requestStatus: string };
const mockInteractionCallbacks: Array<() => void> = [];
const mockRunAfterInteractions = jest.fn((callback: () => void) => {
  mockInteractionCallbacks.push(callback);
  return { cancel: jest.fn() };
});

jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return new Proxy(actual, {
    get(target, prop) {
      if (prop === 'Keyboard') return { dismiss: jest.fn(), addListener: jest.fn(() => ({ remove: jest.fn() })) };
      if (prop === 'InteractionManager') return { runAfterInteractions: mockRunAfterInteractions };
      return target[prop as keyof typeof target];
    },
  });
});
jest.mock('expo-router', () => {
  const mock = require('./helpers/mocks/expoRouter').makeMock();
  return { ...mock, useLocalSearchParams: () => ({ streamId: 'hostc%3Acodex%3Aone' }) };
});
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../src/hooks/usePentacleToken', () => jest.fn());
jest.mock('../src/services/pentacleStream', () => {
  const actual = jest.requireActual('../src/services/pentacleStream');
  return {
    listNotifications: jest.fn(async () => []),
    usePentacleStreamActions: jest.fn(),
    usePentacleStreamSelectorWhen: jest.fn(),
    selectSessionShellSlice: actual.selectSessionShellSlice,
    sameSessionShellSlice: actual.sameSessionShellSlice,
    selectPentacleConnectionSlice: jest.fn((state) => ({ connected: state.connected, connecting: state.connecting })),
    samePentacleConnectionSlice: jest.fn((a, b) => a.connected === b.connected && a.connecting === b.connecting),
    selectStreamEventsLoadState: jest.fn(() => mockHistoryLoadState),
    sameStreamEventsLoadState: jest.fn(() => false),
    selectStreamSlice: jest.fn((state, streamId, options = {}) => {
      const core = require('pentacle-chat-core');
      return {
        connecting: state.connecting,
        hasHydrated: state.hasHydrated,
        session: state.sessions.find((item: any) => item.stream_id === streamId) || null,
        detail: streamId ? core.selectSessionDetail(state, streamId, options) : null,
        workingState: state.workingStates?.[streamId],
        turn: state.workingByStream?.[streamId] ?? core.IDLE_TURN,
      };
    }),
    selectOptimisticQuestionAnswerIdentities: jest.fn(() => []),
    requestStreamEvents: jest.fn().mockResolvedValue([]),
    getPentacleStreamState: jest.fn(() => ({ optimisticSends: {} })),
    registerFocusedPentacleStream: jest.fn(() => jest.fn()),
    requestFocusedPentacleLivenessProbe: jest.fn(),
    consumeStreamOpenEntrySource: jest.fn(() => 'press-in'),
  };
});

const HISTORY = [{
  daemon_seq: 1,
  stream_id: STREAM_ID,
  host: 'hostc',
  provider: 'codex',
  session_name: 'one',
  timestamp: '2026-05-08T00:00:00Z',
  kind: 'USER',
  text: 'Ship Phase B',
}, {
  daemon_seq: 2,
  stream_id: STREAM_ID,
  host: 'hostc',
  provider: 'codex',
  session_name: 'one',
  timestamp: '2026-05-08T00:00:01Z',
  kind: 'ASSIST',
  text: 'Already retained final answer',
}];

function chatState(events: any[], requestStatus: string) {
  return {
    connected: true,
    connecting: false,
    hasHydrated: true,
    hosts: {},
    sessions: [{
      stream_id: STREAM_ID,
      host: 'hostc',
      provider: 'codex',
      session_name: 'one',
      title: 'Migration plan',
      last_event_at: '2026-05-08T00:00:01Z',
      last_text: 'Already retained final answer',
      last_kind: 'ASSIST',
      online: true,
    }],
    drafts: {},
    events,
    eventBucketsByStream: {
      [STREAM_ID]: { events, requestsByWindow: { history: { status: requestStatus } } },
    },
    optimisticSends: {},
    machineStats: {},
    limits: INITIAL_PENTACLE_LIMITS,
    updates: [],
    notifications: [],
    workingStates: {},
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  delete process.env.EXPO_PUBLIC_HARNESS;
  mockInteractionCallbacks.length = 0;
  (usePentacleToken as jest.Mock).mockReturnValue({ isReady: true, token: 'test' });
  (usePentacleStreamActions as jest.Mock).mockReturnValue({
    sendMessage: jest.fn(),
    appendOptimisticUserMessage: jest.fn(),
    markOptimisticFailed: jest.fn(),
    retryOptimisticSend: jest.fn(),
    clearDraft: jest.fn(),
    closeSession: jest.fn(),
    renameSession: jest.fn(),
    prefetchStreamEvents: jest.fn(),
    prefetchSettledStreams: jest.fn(),
    markStreamOpenIntent: jest.fn(),
  });
  (usePentacleStreamSelectorWhen as jest.Mock).mockImplementation((_enabled, selector) => selector(mockState));
  (requestStreamEvents as jest.Mock).mockReset();
  (requestStreamEvents as jest.Mock).mockReturnValue(new Promise(() => {}));
});

function releaseTranscript() {
  act(() => {
    for (const callback of mockInteractionCallbacks.splice(0)) callback();
    jest.runOnlyPendingTimers();
  });
}

test('chat-open case: a chat with history shows loading, never "No messages yet.", until its rows render', () => {
  const SessionScreen = require('../app/pentacle/session/[streamId]').default;
  for (const requestStatus of ['loading', 'ready']) {
    mockState = chatState(HISTORY, requestStatus);
    mockHistoryLoadState = {
      currentGenerationComplete: requestStatus === 'ready',
      fresh: requestStatus === 'ready',
      requestStatus,
    };
    const rendered = render(<SessionScreen />);

    // Mount frame: rows are retained but the transcript is still deferred.
    expect(screen.queryByText('No messages yet.')).toBeNull();
    expect(screen.getByTestId('transcript-loading')).toBeTruthy();

    releaseTranscript();
    expect(screen.getByText('Already retained final answer')).toBeTruthy();
    expect(screen.queryByTestId('transcript-loading')).toBeNull();
    expect(screen.queryByText('No messages yet.')).toBeNull();
    rendered.unmount();
  }
});

test('chat-open case: a genuinely empty chat (history completed with zero rows) still shows the empty state', () => {
  const SessionScreen = require('../app/pentacle/session/[streamId]').default;
  mockState = chatState([], 'ready');
  mockHistoryLoadState = { currentGenerationComplete: true, fresh: true, requestStatus: 'ready' };
  render(<SessionScreen />);
  releaseTranscript();

  expect(screen.getByText('No messages yet.')).toBeTruthy();
  expect(screen.queryByTestId('transcript-loading')).toBeNull();
});

test('a tap on Retry reads at once during a pause, and the pauses go on from there', async () => {
  const SessionScreen = require('../app/pentacle/session/[streamId]').default;
  mockState = chatState([], 'error');
  Object.assign(mockState.sessions[0], { last_text: '', last_event_at: undefined });
  mockHistoryLoadState = { currentGenerationComplete: false, fresh: false, requestStatus: 'error' };
  (requestStreamEvents as jest.Mock).mockRejectedValue(new Error('temporary failure'));
  render(<SessionScreen />);
  const sent = async (ms: number) => {
    // The failure, its timer and the next read each take a render.
    for (const step of [ms, 0, 0, 0, 0]) await act(async () => { await jest.advanceTimersByTimeAsync(step); });
    return (requestStreamEvents as jest.Mock).mock.calls.length;
  };
  // At once, after 1 and after 3 seconds. The next pause is 10.
  expect([await sent(0), await sent(1000), await sent(3000)]).toEqual([2, 3, 4]);
  fireEvent.press(screen.getByLabelText('Retry loading chat'));
  expect(await sent(0)).toBe(5);
  expect(await sent(9800)).toBe(5);
  expect(await sent(300)).toBe(6);
});
