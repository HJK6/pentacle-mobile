// The assistant home mount contract (docs/assistant_home_contracts.md): the session screen embeds with a caller header.
import React from 'react';
import { refreshChatTimeZone } from '../../../src/services/chatTimeZone';
import { withDeviceZone } from '../../helpers/deviceZone';
import { assistantAccent } from '../../../src/components/assistant/assistantIdentity';
import { Modal } from 'react-native';
import ChatsDrawer from '../../../src/components/assistant/ChatsDrawer';
import SummonModal from '../../../src/components/SummonModal';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import AssistantScreen from '../../../app/(tabs)/assistant';
import { ASSISTANT_STREAM_ID } from '../../../src/services/assistantIdentity';
const expoRouter = require('expo-router');
import usePentacleToken from '../../../src/hooks/usePentacleToken';
import { usePentacleStreamActions, usePentacleStreamSelectorWhen } from '../../../src/services/pentacleStream';
import { useUserPreference } from '../../../src/services/userPreferences';
import { questionCardStore } from '../../../src/components/questions/questionCardStore';
import { FlatList, StyleSheet } from 'react-native';
import { SessionScreen } from '../../../app/pentacle/session/[streamId]';
import type { PentacleSessionSummary, PentacleStreamState } from 'pentacle-chat-core';
import { legacyQuestion } from '../../questions/fixtures';
import { assistantQuestion, assistantSession } from './fixtures';

const STREAM_ID = ASSISTANT_STREAM_ID;
let mockIsFocused = true;
let mockOptimistic: { notificationId: string; questionId: string }[] = [];

let mockParams: Record<string, unknown> = { streamId: encodeURIComponent(STREAM_ID) };
let mockState: PentacleStreamState;
let mockVoiceTransport = { ready: true, scopeGeneration: 1, socketGeneration: 1 };
const mockHistoryRead = jest.fn();
const mockTransportListeners = new Set<() => void>();

const mockActions = {
  getSpawnCatalog: jest.fn(), spawnSessionV2: jest.fn(),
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
  return {
    ...mock,
    useLocalSearchParams: () => mockParams,
  };
});
jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockIsFocused }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../../../src/hooks/usePentacleToken', () => jest.fn());
jest.mock('../../../src/services/pentacleStream', () => ({
  readThreadLedger: (...args: unknown[]) => mockHistoryRead(...args),
  voiceTransportSnapshot: () => mockVoiceTransport,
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
  mockVoiceTransport = { ready: true, scopeGeneration: 1, socketGeneration: 1 };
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
  };
  (usePentacleToken as jest.Mock).mockReturnValue({ isReady: true, token: 'test' });
  (usePentacleStreamActions as jest.Mock).mockReturnValue(mockActions);
  (usePentacleStreamSelectorWhen as jest.Mock).mockImplementation((_enabled, selector) => selector(mockState));
  (useUserPreference as jest.Mock).mockImplementation(() => [false, jest.fn()]);
  mockActions.getSpawnCatalog.mockResolvedValue({ schema_version: 'CatalogV1', catalog_version: 'synthetic-catalog',
    profiles: { desktop_manual: { claude: ['sample-claude', 'high'], codex: ['sample-codex', 'high'] } },
    models: { claude: { 'sample-claude': { aliases: [], efforts: ['high'] } }, codex: { 'sample-codex': { aliases: [], efforts: ['high'] } } } });
  mockActions.spawnSessionV2.mockResolvedValue({ session: { stream_id: 'hostc:claude:created' } });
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
    source_thread_id: source, entries: [row], next_key: anchor });
  const view = render(<AssistantScreen />);
  await act(async () => { jest.advanceTimersToNextTimer(); });
  expect(screen.getByText(row.text)).toBeTruthy();
  expect(mockHistoryRead).toHaveBeenCalledWith(expect.objectContaining({ thread_id: source, anchor_key: anchor }), expect.any(String));
  mockState = { ...mockState, events: [{ daemon_seq: 1, stream_id: STREAM_ID, host: 'hostc', provider: 'claude',
    session_id: 'assistant', session_name: 'assistant', kind: 'USER', timestamp: row.happened_at,
    message_id: message, text: 'Live assistant-stream occurrence' }] };
  view.rerender(<AssistantScreen />);
  expect(screen.queryByText(row.text)).toBeNull();
  expect(screen.getByText('Back to conversation')).toBeTruthy();
  if (ending === 'credential revocation') {
    await act(async () => {
      mockVoiceTransport = { ...mockVoiceTransport, ready: false };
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

test('the header lanes tap opens the lanes route once per focus visit without losing the assistant focus pin', async () => {
  const stream = jest.requireActual('../../../src/services/pentacleStream');
  const registration = require('../../../src/services/pentacleStream').registerFocusedPentacleStream;
  const view = render(<AssistantScreen />);
  await act(async () => {});
  const router = expoRouter.useRouter();
  expect(stream.__getFocusedPentacleStreamForTests()).toBe(STREAM_ID);
  const lanes = screen.getByLabelText('Lews status, 0 open lanes');
  fireEvent.press(lanes);
  fireEvent.press(lanes);
  expect(router.push).toHaveBeenCalledTimes(1);
  expect(router.push).toHaveBeenCalledWith('/pentacle/lanes');
  expect(screen.queryByTestId('assistant-status-overlay')).toBeNull();
  expect(registration).toHaveBeenCalledTimes(1);
  mockIsFocused = false;
  view.rerender(<AssistantScreen />);
  mockIsFocused = true;
  view.rerender(<AssistantScreen />);
  fireEvent.press(screen.getByLabelText('Lews status, 0 open lanes'));
  expect(router.push).toHaveBeenCalledTimes(2);
  expect(stream.__getFocusedPentacleStreamForTests()).toBe(STREAM_ID);
  view.unmount();
  expect(stream.__getFocusedPentacleStreamForTests()).toBeNull();
});

test('a failed lanes router dispatch can be retried', async () => {
  render(<AssistantScreen />);
  await act(async () => {});
  const router = expoRouter.useRouter();
  router.push.mockImplementationOnce(() => { throw new Error('Synthetic router unavailable'); });
  fireEvent.press(screen.getByLabelText('Lews status, 0 open lanes'));
  fireEvent.press(screen.getByLabelText('Lews status, 0 open lanes'));
  expect(router.push).toHaveBeenCalledTimes(2);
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


test('both badges derive from real fixture state, include the assistant deck pages, and respect partial answers', async () => {
  const other = 'hostc:claude:needs-you';
  mockState = { ...mockState, sessions: [session(), assistantSession(other), assistantSession('hostc:claude:working', { working: true })],
    notifications: [assistantQuestion(STREAM_ID, 2), assistantQuestion(other, 2, 1)] };
  const view = render(<AssistantScreen />);
  await act(async () => {});
  expect(screen.getByLabelText('Sessions, 1 need you')).toBeTruthy();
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
  expect(screen.getByLabelText('Sessions, 1 need you')).toBeTruthy();
  mockState = { ...mockState, notifications: [] };
  view.rerender(<AssistantScreen />);
  expect(screen.queryByTestId('assistant-sessions-badge')).toBeNull();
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

test('an ordinary session never accepts an embedded bottom item', async () => {
  const other = 'hostc:claude:ordinary';
  mockState = { ...mockState, sessions: [assistantSession(other)], events: [{ daemon_seq: 1, stream_id: other,
    host: 'hostc', provider: 'claude', session_id: 'ordinary', session_name: 'ordinary', kind: 'ASSIST',
    timestamp: '2026-05-16T12:00:00Z', text: 'Ordinary greeting', publish_kind: 'prose' }] };
  render(<SessionScreen streamId={other} bottomItem={<Modal testID="unwanted-card" />} />);
  await act(async () => {});
  expect(screen.queryByTestId('unwanted-card')).toBeNull();
});


test('drawer rows open once and immediate return permits opening the same row again', async () => {
  const other = 'hostc:claude:sample';
  mockState = { ...mockState, sessions: [session(), assistantSession(other)], notifications: [assistantQuestion(other)] };
  const view = render(<AssistantScreen />);
  await act(async () => {});
  for (let cycle = 0; cycle < 2; cycle += 1) {
    fireEvent.press(screen.getByLabelText('Sessions, 1 need you'));
    const row = screen.getByTestId(`assistant-drawer-row-${other}`);
    fireEvent.press(row);
    fireEvent.press(row);
    expect(expoRouter.useRouter().push).toHaveBeenCalledTimes(cycle + 1);
    mockIsFocused = false;
    view.rerender(<AssistantScreen />);
    mockIsFocused = true;
    view.rerender(<AssistantScreen />);
    expect(screen.getByLabelText('Sessions, 1 need you')).toBeTruthy();
  }
});

test('drawer + uses the real shared flow once after dismissal, filters identity hosts, and routes the spawn', async () => {
  mockState = { ...mockState, hosts: {
    hostc: { host: 'hostc', online: true, checked_at: '', session_count: 0 },
    hostb: { host: 'hostb', online: false, checked_at: '', session_count: 0 },
    home: { host: 'home', online: true, checked_at: '', session_count: 0 },
  } };
  const view = render(<AssistantScreen />);
  await act(async () => {});
  expect(view.UNSAFE_getAllByType(SummonModal)).toHaveLength(1);
  fireEvent.press(screen.getByLabelText('Sessions, 0 need you'));
  fireEvent.press(screen.getByLabelText('New session'));
  fireEvent.press(screen.getByLabelText('New session'));
  expect(mockActions.getSpawnCatalog).not.toHaveBeenCalled();
  expect(view.UNSAFE_getByType(ChatsDrawer).props.open).toBe(false);
  act(() => jest.advanceTimersByTime(400));
  const drawerModal = view.UNSAFE_getAllByType(Modal).find((modal) => modal.props.onDismiss)!;
  await act(async () => drawerModal.props.onDismiss());
  expect(mockActions.getSpawnCatalog).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('summon-machine-home')).toBeNull();
  expect(screen.getByTestId('summon-machine-hostb')).toBeDisabled();
  fireEvent.press(screen.getByTestId('summon-machine-hostc'));
  await act(async () => {});
  expect(screen.getByTestId('summon-submit')).not.toBeDisabled();
  await act(async () => {
    fireEvent.press(screen.getByTestId('summon-submit'));
    fireEvent.press(screen.getByTestId('summon-submit'));
  });
  expect(mockActions.spawnSessionV2).toHaveBeenCalledTimes(1);
  expect(expoRouter.useRouter().push).toHaveBeenCalledTimes(1);
  expect(expoRouter.useRouter().push).toHaveBeenCalledWith('/pentacle/session/hostc%3Aclaude%3Acreated');
});



test('newer navigation cancels a queued drawer-to-summon transition', async () => {
  mockState = { ...mockState, hosts: { hostc: { host: 'hostc', online: true, checked_at: '', session_count: 0 } } };
  const view = render(<AssistantScreen />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Sessions, 0 need you'));
  fireEvent.press(screen.getByLabelText('New session'));
  const dismiss = view.UNSAFE_getAllByType(Modal).find((modal) => modal.props.onDismiss)!.props.onDismiss;
  mockIsFocused = false;
  view.rerender(<AssistantScreen />);
  await act(async () => { jest.advanceTimersByTime(400); dismiss(); });
  expect(mockActions.getSpawnCatalog).not.toHaveBeenCalled();
  expect(screen.queryByTestId('summon-machine-hostc')).toBeNull();
  mockIsFocused = true;
  view.rerender(<AssistantScreen />);
  expect(screen.queryByTestId('summon-machine-hostc')).toBeNull();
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


test('the assistant header omits Scheduled while retaining its active controls', async () => {
  render(<AssistantScreen />);
  await act(async () => {});
  expect(screen.queryByTestId('assistant-scheduled')).toBeNull();
  expect(screen.queryByLabelText('Scheduled')).toBeNull();
  expect(screen.queryByText(/SCHEDULED/)).toBeNull();
  expect(screen.getByLabelText('Sessions, 0 need you')).toBeTruthy();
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

test('opening the assistant drawer after a return time groups the question under needs you without a frame', async () => {
  const other = 'hostc:claude:review';
  const notice = assistantQuestion(other);
  const due = Date.now() + 10000;
  mockState = { ...mockState, sessions: [session(), assistantSession(other)], notifications: [
    { ...notice, question: { ...notice.question!, snoozed_until: new Date(due).toISOString() } },
  ] };
  const view = render(<AssistantScreen />);
  await act(async () => {});
  expect(screen.getByLabelText('Sessions, 0 need you')).toBeTruthy();
  jest.setSystemTime(due + 1);
  fireEvent.press(screen.getByLabelText('Sessions, 0 need you'));
  expect(screen.getByLabelText('Sessions, 1 need you')).toBeTruthy();
  const groups = view.UNSAFE_getByType(ChatsDrawer).props.groups;
  expect(groups[0].title).toBe('NEEDS YOU');
  expect(groups[0].chats.map((chat: { streamId: string }) => chat.streamId)).toEqual([other]);
});

test('the open drawer refreshes a preview and its calendar date across midnight', () => {
  const instant = '2020-07-16T06:30:00Z';
  const localDate = () => new Intl.DateTimeFormat([], { month: 'short', day: 'numeric' }).format(new Date(instant));
  const other = 'hostc:claude:drawer';
  mockState.sessions = [session(), assistantSession(other, {
    last_event_at: instant, last_text: 'At 06:30 UTC',
  })];
  const row = () => within(screen.getByTestId(`assistant-drawer-row-${other}`));
  withDeviceZone('America/Chicago', () => {
    render(<AssistantScreen />);
    fireEvent.press(screen.getByLabelText('Sessions, 0 need you'));
    expect(row().getByText('At 1:30 AM CDT')).toBeTruthy();
    expect(row().getByText(localDate())).toBeTruthy();
  });
  withDeviceZone('America/Los_Angeles', () => {
    act(refreshChatTimeZone);
    expect(row().getByText('At 11:30 PM PDT')).toBeTruthy();
    expect(row().getByText(localDate())).toBeTruthy();
  });
});
