// A Cursor turn's time follows the duration setting alone, whether tool actions show or not.
// The screen, the stream slice selector and its cache are the real ones; only the socket is absent.
import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import SessionScreen from '../app/pentacle/session/[streamId]';
import usePentacleToken from '../src/hooks/usePentacleToken';
import { usePentacleStreamActions, usePentacleStreamSelectorWhen } from '../src/services/pentacleStream';
import type { PentacleEvent, PentacleStreamState } from 'pentacle-chat-core';

const STREAM = 'hostc:cursor:one';
let mockState: PentacleStreamState;
const mockPreferences: Record<string, boolean> = {};
const mockPreferenceListeners = new Set<() => void>();
const mockKeyboardAddListener = jest.fn(() => ({ remove: jest.fn() }));
const mockActions = {
  sendMessage: jest.fn(),
  appendOptimisticUserMessage: jest.fn(),
  markOptimisticFailed: jest.fn(),
  clearDraft: jest.fn(),
  closeSession: jest.fn(),
  renameSession: jest.fn(),
};

jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return new Proxy(actual, {
    get(target, prop) {
      if (prop === 'Keyboard') return { dismiss: jest.fn(), addListener: mockKeyboardAddListener };
      if (prop === 'InteractionManager') {
        return {
          runAfterInteractions: (callback: () => void) => {
            callback();
            return { cancel: jest.fn() };
          },
        };
      }
      return target[prop as keyof typeof target];
    },
  });
});
jest.mock('expo-notifications', () => ({}));
jest.mock('expo-router', () => ({
  ...require('./helpers/mocks/expoRouter').makeMock(),
  useLocalSearchParams: () => ({ streamId: 'hostc%3Acursor%3Aone' }),
}));
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../src/hooks/usePentacleToken', () => jest.fn());
jest.mock('../src/services/pentacleStream', () => ({
  listNotifications: jest.fn(async () => []),
  usePentacleStreamActions: jest.fn(),
  usePentacleStreamSelectorWhen: jest.fn(),
  selectOptimisticQuestionAnswerIdentities: jest.fn(() => []),
  selectPentacleConnectionSlice: jest.fn((state) => ({ connected: state.connected, connecting: state.connecting })),
  samePentacleConnectionSlice: jest.fn((a, b) => a.connected === b.connected && a.connecting === b.connecting),
  selectStreamEventsLoadState: jest.fn(() => ({ currentGenerationComplete: true, fresh: true, requestStatus: 'ready' })),
  sameStreamEventsLoadState: jest.fn((a, b) => a.currentGenerationComplete === b.currentGenerationComplete && a.fresh === b.fresh && a.requestStatus === b.requestStatus),
  // The real selector and its cache, loaded on first use so that its own imports of this module get the mock.
  selectStreamSlice: (...args: unknown[]) => jest.requireActual('../src/services/pentacleStream').selectStreamSlice(...args),
  requestStreamEvents: jest.fn().mockResolvedValue([]),
  getPentacleStreamState: jest.fn(() => ({ optimisticSends: {} })),
  registerFocusedPentacleStream: jest.fn(() => jest.fn()),
  requestFocusedPentacleLivenessProbe: jest.fn(),
  consumeStreamOpenEntrySource: jest.fn(() => 'cold-jump'),
}));
// A setting the test can change under the mounted screen, as the settings page does.
jest.mock('../src/services/userPreferences', () => ({
  useUserPreference: (key: string) => {
    const { useSyncExternalStore } = require('react');
    const subscribe = (listener: () => void) => {
      mockPreferenceListeners.add(listener);
      return () => mockPreferenceListeners.delete(listener);
    };
    return [useSyncExternalStore(subscribe, () => mockPreferences[key] ?? true), jest.fn()];
  },
}));

function event(seq: number, kind: string, text: string, raw: Record<string, unknown> = {}): PentacleEvent {
  return {
    daemon_seq: seq,
    stream_id: STREAM,
    host: 'hostc',
    provider: 'cursor',
    session_id: 'session',
    session_name: 'one',
    timestamp: `2026-12-25T12:00:0${seq}.000Z`,
    kind,
    text,
    raw: { source: 'structured', transport: 'cursor-stream-json', provider: 'cursor', ...raw },
  };
}

async function set(preferences: Record<string, boolean>) {
  await act(async () => {
    Object.assign(mockPreferences, preferences);
    mockPreferenceListeners.forEach((listener) => listener());
  });
  await waitFor(() => expect(screen.getByText('Which one?')).toBeTruthy());
  return screen.queryAllByTestId('turn-summary-divider-row').length;
}

beforeEach(() => {
  mockPreferenceListeners.clear();
  Object.keys(mockPreferences).forEach((key) => delete mockPreferences[key]);
  Object.assign(mockPreferences, { showToolActions: false, showTurnDuration: false });
  mockState = {
    connected: true,
    connecting: false,
    hasHydrated: true,
    hosts: {},
    sessions: [{
      stream_id: STREAM, host: 'hostc', provider: 'cursor', session_name: 'one', title: 'Cursor turn time',
      last_event_at: '2026-12-25T12:00:03.000Z', last_text: '', last_kind: '',
      draft: '', pending: false, working: false, online: true,
    }],
    drafts: {},
    events: [
      event(1, 'USER', 'Which one?'),
      event(2, 'ASSIST_TEXT', 'This one.', { phase: 'final_answer' }),
      event(3, 'SYSTEM', 'Worked for 1s', { subtype: 'turn-summary' }),
    ],
    machineStats: {},
    updates: [],
    notifications: [],
    workingStates: {},
  };
  (usePentacleToken as jest.Mock).mockReturnValue({ isReady: true, token: 'test' });
  (usePentacleStreamActions as jest.Mock).mockReturnValue(mockActions);
  (usePentacleStreamSelectorWhen as jest.Mock).mockImplementation((_enabled, selector) => selector(mockState));
});

// The first selection loads the whole stream service inside the test, so it gets more than the usual time.
test('the duration setting alone shows and hides a Cursor turn time, with no new event', async () => {
  render(<SessionScreen />);
  await waitFor(() => expect(screen.getByTestId('transcript-list')).toBeTruthy());

  expect(await set({ showToolActions: false, showTurnDuration: false })).toBe(0);
  expect(await set({ showTurnDuration: true })).toBe(1);
  expect(await set({ showTurnDuration: false })).toBe(0);
  expect(await set({ showTurnDuration: true })).toBe(1);

  // Tool actions on: the row was already there and still follows the duration setting.
  expect(await set({ showToolActions: true })).toBe(1);
  expect(await set({ showTurnDuration: false })).toBe(0);
  expect(await set({ showToolActions: false })).toBe(0);
}, 30000);
