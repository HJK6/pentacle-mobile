// The assistant home mount contract (docs/assistant_home_contracts.md): the session screen embeds with a caller header.
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import RouteSessionScreen, { SessionScreen } from '../app/pentacle/session/[streamId]';
import { FlatList, StyleSheet, Text } from 'react-native';
import ThreadsScreen from '../app/(tabs)/threads';
import { getActiveTheme, setActiveTheme } from '../constants/themes';
import laneHues from '../src/services/lane_hues.json';
const expoRouter = require('expo-router');
import usePentacleToken from '../src/hooks/usePentacleToken';
import { usePentacleStreamActions, usePentacleStreamSelectorWhen } from '../src/services/pentacleStream';
import { useUserPreference } from '../src/services/userPreferences';
import { ASSISTANT_STREAM_ID } from '../src/services/assistantIdentity';
import { voicePresentationSnapshot } from '../src/services/voicePresentation';
import type { PentacleSessionSummary, PentacleStreamState, PentacleTranscriptItem, ThreadTimelineEntry, TurnState } from 'pentacle-chat-core';

const STREAM_ID = 'hostc:claude:one';

let mockParams: Record<string, unknown> = { streamId: encodeURIComponent(STREAM_ID) };
let mockState: PentacleStreamState;
let mockEarlierRow: PentacleTranscriptItem | undefined;
const mockRead = jest.fn();
let mockTransport = { ready: true, socketGeneration: 1, scopeGeneration: 1, credentialId: 'fixture', serverIdentity: 'ws://fixture', authNeeded: false };
let mockLaneCurrent = true;
let mockFocused = true;
const mockTransportListeners = new Set<() => void>();
let mockSavedDraft = '';
let mockSavedRevision = 'fixture';
const mockWire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const threadId = mockWire.show.thread_id;
const mockBind = jest.fn(async () => ({
  isCurrent: () => true, subscribe: () => () => {},
  snapshot: () => ({ threadDrafts: {[threadId]: mockSavedDraft}, threadDraftRevisions: {[threadId]: mockSavedRevision}, threadIntents: [] }),
  setDraft: async (text: string, revision: string) => { mockSavedDraft = text; mockSavedRevision = revision; },
  submitDraft: () => {}, settleDraft: () => undefined, retryRestores: async () => {},
  coordinator: {},
}));
jest.mock('../src/components/chat/Opening', () => ({ ChatOpening: () => null }));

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
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused, useNavigation: () => ({}) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../src/hooks/usePentacleToken', () => jest.fn());
jest.mock('../src/services/pentacleStream', () => ({
  listNotifications: jest.fn(async () => []),
  returnUnsentMessages: () => () => undefined,
  voiceTransportSnapshot: () => mockTransport,
  subscribeVoiceTransport: (callback: () => void) => { mockTransportListeners.add(callback); return () => mockTransportListeners.delete(callback); },
  observePentacleStream: () => () => {},
  subscribeAssistantOriginsChanged: () => () => {},
  useThreadLaneInventoryCurrent: () => mockLaneCurrent,
  readThreadLedger: (...args: unknown[]) => mockRead(...args),
  readLatestThreadTimeline: async (thread: string, requestId: string) => ({
    page: await mockRead({type: 'thread_ledger.timeline', thread, full: true}, requestId), coveredConfirmed: new Set<string>(),
  }),
  createThreadSendBinding: () => mockBind(),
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
  mockTransport = { ready: true, socketGeneration: 1, scopeGeneration: 1, credentialId: 'fixture', serverIdentity: 'ws://fixture', authNeeded: false };
  mockLaneCurrent = true;
  mockFocused = true;
  mockSavedDraft = '';
  mockSavedRevision = 'fixture';
  mockRead.mockReset();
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

const laneA = 'lane-a';
const laneB = 'lane-b';
const inventory = { lanes: [{ lane_id: laneA, title: 'Projects' }, { lane_id: laneB, title: 'Projects' }] };
const filed = (sequence: unknown, home_lane: string | null = laneA, color_key = 'cyan') => ({ sequence, home_lane, color_key });
const lightMark = (hue: string) => '#' + [1, 3, 5].map(index =>
  Math.round(Number.parseInt(hue.slice(index, index + 2), 16) * 0.42).toString(16).padStart(2, '0')).join('');
const luminance = (hex: string) => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
  .map(value => value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4))
  .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
const deferredRead = () => {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};
const poll = async () => { await act(async () => { jest.advanceTimersByTime(15_000); }); };
// The list is read with every fourth check. Let the ones before it pass.
const checks = async (count: number) => { while (count--) await poll(); };

function laneJourney(route: 'registered' | 'ledger', linked = false, waiting = false) {
  const lead = { stream_id: STREAM_ID, generation: 'g1' };
  mockState.sessions = [{ ...session(), session_generation: lead.generation, bootstrap_state: 'ready' }];
  mockState.workLanes = inventory as unknown as PentacleStreamState['workLanes'];
  mockState.events = Array.from({ length: 8 }, (_, index) => ({
    daemon_seq: 100 + index, stream_id: STREAM_ID, host: 'hostc', provider: 'claude', session_id: STREAM_ID, session_name: 'one',
    timestamp: `2026-05-16T11:59:0${index}Z`, kind: index % 2 ? 'ASSIST' : 'USER', text: `Synthetic message ${index}`,
  }));
  const row = mockWire.list.threads[0];
  const show = { ...mockWire.show, ...(route === 'registered' ? { chat: lead, lead, lead_qualifies: true } : {}) };
  const reply = {
    list: { ...mockWire.list, view: 'open_attention', threads: linked ? [] : [{ ...row, waiting, filing: filed(1) }] },
    show: { ...show, filing: filed(1) },
    status: require('./fixtures/thread-status/status-empty.json') as Record<string, unknown>,
  };
  let nextList: Promise<unknown> | undefined;
  let nextShow: Promise<unknown> | undefined;
  mockRead.mockImplementation((request: {type: string; anchor_key?: readonly string[]; decisions?: boolean}, requestId: string) => {
    if (request.type === 'thread_ledger.thread.list') {
      const pending = nextList; nextList = undefined; return pending ?? Promise.resolve(reply.list);
    }
    if (request.type === 'thread_ledger.thread.show') {
      const pending = nextShow; nextShow = undefined; return pending ?? Promise.resolve(reply.show);
    }
    if (request.type === 'thread_ledger.thread.status') return Promise.resolve({
      ...reply.status, ...(request.decisions && { events: [], next_before: null }), thread_id: threadId, request_id: requestId,
    });
    if (request.type === 'thread_ledger.timeline') {
      if (request.anchor_key) {
        const row = mockWire.timeline.entries.find((entry: ThreadTimelineEntry) => entry.subject_id === request.anchor_key?.[1]);
        return Promise.resolve({ ...mockWire.timeline, request_id: requestId, thread_id: threadId, entries: row ? [row] : [], next_key: row ? request.anchor_key : null });
      }
      return Promise.resolve(mockWire.timeline);
    }
    throw new Error('Unexpected synthetic request');
  });
  const view = render(<ThreadsScreen initialThreadId={linked ? threadId : undefined} />);
  const shell = () => screen.getByTestId(route === 'registered' ? 'session-shell' : 'thread-transcript-shell');
  const canvas = () => StyleSheet.flatten(shell().props.style).backgroundColor;
  const markColor = () => StyleSheet.flatten(screen.getByTestId('thread-mark').props.style).backgroundColor;
  const wait = async () => { await act(async () => { await Promise.resolve(); }); };
  const open = async () => {
    await wait();
    if (!linked) {
      const rowView = screen.getByLabelText('Open Existing');
      expect(StyleSheet.flatten(rowView.props.style).backgroundColor).toBeUndefined();
      fireEvent.press(rowView);
    }
    await wait();
    await act(async () => { jest.advanceTimersByTime(300); });
    expect(shell()).toBeTruthy();
  };
  return { reply, view, shell, canvas, markColor, open, row, show, holdList: () => { const d = deferredRead(); nextList = d.promise; return d; },
    holdShow: () => { const d = deferredRead(); nextShow = d.promise; return d; } };
}

function statusButton(expanded: boolean) {
  const chip = screen.getByTestId('thread-status-chip');
  expect(chip.props.accessibilityLabel).toBe('Status');
  expect(chip.props.accessibilityState.expanded).toBe(expanded);
  return chip;
}

test.each(['registered', 'ledger'] as const)('%s waiting without an authorized question lights only the Status dot and Back restores Chat', async route => {
  const journey = laneJourney(route, false, true);
  await journey.open();
  const chip = statusButton(false);
  expect(within(chip).getByTestId('thread-status-attention')).toBeTruthy();
  expect(chip.props.accessibilityValue.text).toBe('Progress unknown, needs you');
  const input = screen.getByTestId('composer-input');
  const list = screen.getByTestId('transcript-list');
  fireEvent.changeText(input, 'Waiting for an exact question');
  mockKeyboardDismiss.mockClear();
  fireEvent.press(chip);
  await act(async () => { await Promise.resolve(); });
  expect(mockKeyboardDismiss).toHaveBeenCalled();
  expect(statusButton(true)).toBe(chip);
  expect(screen.queryAllByRole('tab')).toHaveLength(0);
  expect(screen.queryByTestId('composer-input')).toBeNull();
  expect(screen.queryByTestId('transcript-list')).toBeNull();
  expect(screen.getByText('No status yet')).toBeTruthy();
  expect(screen.queryByText('Needs you')).toBeNull();
  expect(screen.queryByLabelText(/^Open question:/)).toBeNull();
  fireEvent.press(screen.getByLabelText('Back to conversation'));
  expect(statusButton(false)).toBe(chip);
  expect(screen.getByTestId('transcript-list')).toBe(list);
  expect(screen.getByTestId('composer-input')).toBe(input);
  expect(input.props.value).toBe('Waiting for an exact question');
  expect(mockActions.sendTurn).not.toHaveBeenCalled();
  expect(mockActions.sendMessage).not.toHaveBeenCalled();
});

test.each([false, true])('covered registered thread releases its chat voice surface and restores its mounted composer (linked %s)', async linked => {
  const journey = laneJourney('registered', linked);
  const wire = require('./fixtures/thread-status/status-current.json');
  const row = mockWire.timeline.entries[1];
  journey.reply.status = { ...wire, current: { ...wire.current, objective: { ...wire.current.objective,
    source: { happened_at: row.happened_at, subject_id: row.subject_id, subject_kind: row.subject_kind, subject_stream: row.subject_stream } } } };
  await journey.open();
  const composer = screen.getByTestId('composer-input');
  const transcript = screen.getByTestId('transcript-list');
  expect(screen.queryByTestId('thread-status-attention')).toBeNull();
  fireEvent.changeText(composer, 'Draft remains mounted');
  const scrollToOffset = jest.spyOn(screen.UNSAFE_getByType(FlatList).instance, 'scrollToOffset');
  fireEvent.scroll(transcript, { nativeEvent: {
    contentOffset: { x: 0, y: 312 }, layoutMeasurement: { height: 360, width: 360 }, contentSize: { height: 1440, width: 360 },
  } });
  const activeChat = () => voicePresentationSnapshot().surface?.chat === true;
  expect(activeChat()).toBe(true);
  fireEvent.press(statusButton(false));
  await act(async () => { await Promise.resolve(); });
  expect(activeChat()).toBe(false);
  expect(screen.queryByTestId('composer-input')).toBeNull();
  const position = screen.getByTestId('thread-status-scroll');
  fireEvent.press(screen.getByLabelText('Decisions'));
  await act(async () => { await Promise.resolve(); });
  expect(activeChat()).toBe(false);
  expect(screen.getByLabelText('Decisions').props.accessibilityState.selected).toBe(true);
  scrollToOffset.mockClear();
  fireEvent.press(await screen.findByLabelText('Objective source'));
  expect(await screen.findByText(row.text)).toBeTruthy();
  expect(screen.getByTestId('thread-status-source-reader')).toBeTruthy();
  expect(screen.queryByTestId('new-messages-pill')).toBeNull();
  expect(screen.getByTestId('transcript-list')).toBe(transcript);
  expect(screen.queryByTestId('composer-input')).toBeNull();
  expect(activeChat()).toBe(false);
  await act(async () => { jest.advanceTimersByTime(50); });
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
  scrollToOffset.mockClear();
  fireEvent.press(screen.getByLabelText('Back to Status'));
  await act(async () => { jest.advanceTimersByTime(50); });
  expect(scrollToOffset).toHaveBeenLastCalledWith({ offset: 312, animated: false });
  expect(activeChat()).toBe(false);
  expect(screen.getByTestId('thread-status-scroll')).toBe(position);
  expect(screen.getByLabelText('Decisions').props.accessibilityState.selected).toBe(true);
  fireEvent.press(statusButton(true));
  expect(activeChat()).toBe(true);
  expect(screen.getByTestId('composer-input')).toBe(composer);
  expect(composer.props.value).toBe('Draft remains mounted');
  expect(screen.getByTestId('transcript-list')).toBe(transcript);
  expect(mockActions.sendTurn).not.toHaveBeenCalled();
});

test.each(['registered', 'ledger'] as const)('all pinned lane hues color the %s header mark on a standard background, including a link omitted from attention', async route => {
  const priorTheme = getActiveTheme().name;
  setActiveTheme('dark');
  const journey = laneJourney(route, true);
  try {
    await journey.open();
    const firstShell = journey.shell();
    for (const theme of ['dark', 'light', 'cosmic']) {
      act(() => { setActiveTheme(theme); });
      const p = getActiveTheme().palette;
      for (const { key, hex } of laneHues.palette) {
        journey.reply.show = { ...journey.show, filing: filed(1, laneA, key) };
        await poll();
        expect(journey.canvas()).toBe(p.ink);
        expect(journey.shell()).toBe(firstShell);
        expect(contrast(p.text, journey.canvas())).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p.muted, journey.canvas())).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p.dim, journey.canvas())).toBeGreaterThanOrEqual(4.5);
        const markColor = journey.markColor();
        expect(markColor).toBe(theme === 'light' ? lightMark(hex) : hex);
        expect(contrast(p.onAccent, markColor)).toBeGreaterThanOrEqual(3);
        expect(contrast(journey.canvas(), markColor)).toBeGreaterThanOrEqual(3);
      }
    }
  } finally { journey.view.unmount(); setActiveTheme(priorTheme); }
});

test.each(['registered', 'ledger'] as const)('a newer list move or clear neutralizes the %s mark immediately until a current show; draft and anchor survive', async route => {
  const priorTheme = getActiveTheme().name;
  setActiveTheme('dark');
  const journey = laneJourney(route);
  const neutral = getActiveTheme().palette.muted;
  const cyan = '#55cfe7';
  const chartreuse = '#a4e444';
  try {
    await journey.open();
    expect(journey.markColor()).toBe(cyan);
    const shell = journey.shell();
    const input = () => screen.getByTestId('composer-input');
    await act(async () => { fireEvent.changeText(input(), 'Keep this draft'); });
    expect(input().props.value).toBe('Keep this draft');
    fireEvent.scroll(screen.getByTestId('transcript-list'), { nativeEvent: {
      contentOffset: { x: 0, y: 360 }, layoutMeasurement: { height: 400, width: 360 }, contentSize: { height: 1600, width: 360 },
    } });
    await checks(3);
    const oldShow = journey.holdShow();
    const moved = filed(2, laneB, 'chartreuse');
    journey.reply.list.threads = [{ ...journey.row, filing: moved }];
    await poll();
    expect(journey.markColor()).toBe(neutral);
    await act(async () => oldShow.resolve(journey.reply.show));
    expect(journey.markColor()).toBe(neutral);
    journey.reply.show = { ...journey.show, filing: moved };
    await poll();
    expect(journey.markColor()).toBe(chartreuse);
    // The show at 3 arrives before an older overview, and therefore wins.
    await checks(2);
    const olderList = journey.holdList();
    journey.reply.show = { ...journey.show, filing: filed(3) };
    await poll();
    expect(journey.markColor()).toBe(cyan);
    await act(async () => olderList.resolve(journey.reply.list));
    expect(journey.markColor()).toBe(cyan);
    await checks(3);
    const late = journey.holdShow();
    const cleared = filed(4, null, 'gray');
    journey.reply.list.threads = [{ ...journey.row, filing: cleared }];
    await poll();
    expect(journey.markColor()).toBe(neutral);
    await act(async () => late.resolve(journey.reply.show));
    expect(journey.markColor()).toBe(neutral);
    journey.reply.show = { ...journey.show, filing: cleared };
    await poll();
    expect(journey.markColor()).toBe(neutral);
    expect(journey.shell()).toBe(shell);
    expect(input().props.value).toBe('Keep this draft');
    expect(screen.getByTestId('transcript-list').props.maintainVisibleContentPosition).toBeTruthy();
    expect(screen.getByText('No lane')).toBeTruthy();
  } finally { journey.view.unmount(); setActiveTheme(priorTheme); }
});

test.each(['registered', 'ledger'] as const)('malformed, ambiguous, offline and revoked lane reads keep the %s mark neutral', async route => {
  const priorTheme = getActiveTheme().name;
  setActiveTheme('dark');
  const journey = laneJourney(route);
  const neutral = getActiveTheme().palette.muted;
  const cyan = '#55cfe7';
  try {
    await journey.open();
    expect(journey.markColor()).toBe(cyan);
    await checks(3);
    journey.reply.list.threads = [{ ...journey.row, filing: filed(2, laneB, 'cyan') }];
    journey.reply.show = { ...journey.show, filing: filed(2) };
    await poll();
    expect(journey.markColor()).toBe(neutral);
    journey.reply.show = { ...journey.show, filing: filed(2, laneB) };
    await poll();
    expect(journey.markColor()).toBe(neutral);
    journey.reply.list.threads = [{ ...journey.row, filing: filed(3, laneB) }];
    journey.reply.show = { ...journey.show, filing: filed(3, laneB) };
    await poll();
    expect(journey.markColor()).toBe(cyan);
    for (const sequence of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, undefined, true, '2', 0]) {
      journey.reply.show = { ...journey.show, filing: filed(sequence, laneB) };
      await poll();
      expect(journey.markColor()).toBe(neutral);
    }
    for (const key of ['gray', '#ff00ff', 'Cyan', 'unknown']) {
      journey.reply.show = { ...journey.show, filing: filed(3, laneB, key) };
      await poll();
      expect(journey.markColor()).toBe(neutral);
    }
    journey.reply.show = { ...journey.show, filing: filed(3, laneB) };
    await poll();
    expect(journey.markColor()).toBe(cyan);
    mockState.workLanes = { lanes: [] } as unknown as PentacleStreamState['workLanes'];
    journey.view.rerender(<ThreadsScreen />);
    expect(journey.markColor()).toBe(neutral);
    mockState.workLanes = inventory as unknown as PentacleStreamState['workLanes'];
    journey.view.rerender(<ThreadsScreen />);
    expect(journey.markColor()).toBe(cyan);
    mockLaneCurrent = false;
    journey.view.rerender(<ThreadsScreen />);
    expect(journey.markColor()).toBe(neutral);
    mockLaneCurrent = true;
    journey.view.rerender(<ThreadsScreen />);
    expect(journey.markColor()).toBe(cyan);
    // Failed contextual authority must remove mark color even when transient history is retained.
    const failure = journey.holdShow();
    await poll();
    await act(async () => failure.reject(new Error('Pentacle command timed out')));
    expect(journey.markColor()).toBe(neutral);
    expect(screen.getByTestId('transcript-list')).toBeTruthy();
    await poll();
    expect(journey.markColor()).toBe(cyan);
    // Focus replacement must reject a late read even on the same socket.
    const beforeFocus = journey.holdShow();
    await poll();
    mockFocused = false;
    journey.view.rerender(<ThreadsScreen />);
    const stale = filed(1, laneA, 'chartreuse');
    journey.reply.show = { ...journey.show, filing: stale };
    journey.reply.list.threads = [{ ...journey.row, filing: stale }];
    mockFocused = true;
    await act(async () => journey.view.rerender(<ThreadsScreen />));
    expect(journey.markColor()).toBe(neutral);
    await act(async () => beforeFocus.resolve({ ...journey.show, filing: filed(3, laneB) }));
    expect(journey.markColor()).toBe(neutral);
    journey.reply.show = { ...journey.show, filing: filed(3, laneB) };
    await poll();
    expect(journey.markColor()).toBe(cyan);
    const pending = journey.holdShow();
    await poll();
    await act(async () => { mockTransport = { ...mockTransport, ready: false }; mockTransportListeners.forEach(fn => fn()); });
    const visibleMark = () => {
      const mark = screen.queryByTestId('thread-mark');
      return mark ? StyleSheet.flatten(mark.props.style).backgroundColor : neutral;
    };
    expect(visibleMark()).toBe(neutral);
    await act(async () => pending.resolve(journey.reply.show));
    expect(visibleMark()).toBe(neutral);
    await act(async () => { mockTransport = { ...mockTransport, ready: true, socketGeneration: 2 }; mockTransportListeners.forEach(fn => fn()); });
    expect(journey.markColor()).toBe(cyan);
    await checks(3);
    const afterReconnect = journey.holdShow();
    journey.reply.list.threads = [{ ...journey.row, filing: filed(4, null, 'gray') }];
    await poll();
    expect(journey.markColor()).toBe(neutral);
    await act(async () => afterReconnect.resolve(journey.reply.show));
    expect(journey.markColor()).toBe(neutral);
    await act(async () => { mockTransport = { ...mockTransport, credentialId: 'next-fixture', scopeGeneration: 2 }; mockTransportListeners.forEach(fn => fn()); });
    expect(screen.queryByTestId('session-shell')).toBeNull();
    expect(screen.queryByTestId('thread-transcript-shell')).toBeNull();
  } finally { journey.view.unmount(); setActiveTheme(priorTheme); }
});

test('standalone and protected Home session shells always use the existing theme ink', () => {
  const ink = getActiveTheme().palette.ink;
  const view = render(<SessionScreen streamId={STREAM_ID} />);
  expect(StyleSheet.flatten(screen.getByTestId('session-shell').props.style).backgroundColor).toBe(ink);
  mockState.sessions = [{ ...session(), stream_id: ASSISTANT_STREAM_ID, session_kind: 'assistant_composite', capabilities: { protected_home_v1: true } }];
  view.rerender(<SessionScreen streamId={ASSISTANT_STREAM_ID} header={<Text>Assistant</Text>} />);
  expect(StyleSheet.flatten(screen.getByTestId('session-shell').props.style).backgroundColor).toBe(ink);
});

// An omitted attention row must still retain a same-sequence contradiction.
test.each(['registered', 'ledger'] as const)('contradictory linked %s marks stay neutral until a greater sequence', async route => {
  const priorTheme = getActiveTheme().name;
  setActiveTheme('dark');
  const journey = laneJourney(route, true);
  const neutral = getActiveTheme().palette.muted;
  try {
    await journey.open();
    expect(journey.markColor()).toBe('#55cfe7');
    journey.reply.show = { ...journey.show, filing: filed(1, laneA, 'rose') };
    await poll();
    expect(journey.markColor()).toBe('#f5a3c1');
    journey.reply.show = { ...journey.show, filing: filed(1, laneB, 'chartreuse') };
    await poll();
    expect(journey.markColor()).toBe(neutral);
    journey.reply.show = { ...journey.show, filing: filed(1, laneA, 'cyan') };
    await poll();
    expect(journey.markColor()).toBe(neutral);
    journey.reply.show = { ...journey.show, filing: filed(2, laneB, 'chartreuse') };
    await poll();
    expect(journey.markColor()).toBe('#a4e444');
  } finally { journey.view.unmount(); setActiveTheme(priorTheme); }
});

const statusFixture = require('./fixtures/thread-status/status-current.json');

test.each(['direct_message', 'direct_reply'] as const)('registered thread jumps to exact %s native event, retains Chat and returns to Status', async kind => {
  const journey = laneJourney('registered');
  const raw = mockState.events[kind === 'direct_message' ? 6 : 7];
  if (kind === 'direct_message') raw.request_id = 'fixture-native-request';
  const source = { happened_at: raw.timestamp, subject_kind: kind, subject_stream: STREAM_ID,
    subject_id: kind === 'direct_message' ? raw.request_id : String(raw.daemon_seq) };
  const objective = { ...statusFixture.current.objective, source };
  const scope = { ...objective, sequence: 31, kind: 'scope', text: 'Phone only for now' };
  const priorRead = mockRead.getMockImplementation()!;
  mockRead.mockImplementation((request, requestId) => {
    if (request.type === 'thread_ledger.thread.status') return Promise.resolve({ ...statusFixture, thread_id: threadId, request_id: requestId,
      current: { ...statusFixture.current, objective, scope } });
    if (request.include_milestones) return Promise.resolve({ ...mockWire.timeline, entries: [], next_key: null, request_id: requestId });
    return priorRead(request, requestId);
  });
  await journey.open();
  const line = within(await screen.findByTestId('thread-event-line-31'));
  expect(line.getByText('Scope set')).toBeTruthy();
  expect(line.getByText('Phone only for now')).toBeTruthy();
  const { Circle } = require('react-native-svg');
  expect(line.UNSAFE_getByType(Circle).props.stroke).toBe(within(screen.getByTestId(`thread-event-line-${objective.sequence}`)).UNSAFE_getAllByType(Circle)[0].props.stroke);
  const composer = screen.getByTestId('composer-input');
  const list = screen.UNSAFE_getByType(FlatList);
  const row = list.props.data.find((item: PentacleTranscriptItem) => item.eventKey === `${STREAM_ID}:${raw.daemon_seq}`);
  expect(row).toBeTruthy();
  const sourceProbe = list.props.viewabilityConfigCallbackPairs[1].onViewableItemsChanged;
  act(() => sourceProbe({ viewableItems: [{ item: row, index: list.props.data.indexOf(row), isViewable: true, key: row.id }], changed: [] }));
  fireEvent.press(statusButton(false));
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText(objective.text)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Objective source'));
  await act(async () => { jest.advanceTimersByTime(50); });
  expect(screen.getByTestId('thread-status-source-highlight')).toBeTruthy();
  expect(screen.UNSAFE_getByType(FlatList)).toBe(list);
  expect(screen.queryByTestId('thread-status-source-reader')).toBeNull();
  expect(mockRead.mock.calls.filter(([request]) => request.anchor_key)).toHaveLength(0);
  fireEvent.press(screen.getByLabelText('Back to Status'));
  expect(screen.getByText(objective.text)).toBeTruthy();
  fireEvent.press(statusButton(true));
  expect(screen.getByTestId('composer-input')).toBe(composer);
});

test('registered generic message ID cannot certify a source and never pages native history', async () => {
  const journey = laneJourney('registered');
  const raw = mockState.events[0];
  raw.message_id = 'same-looking-id';
  const source = { happened_at: raw.timestamp, subject_kind: 'direct_message', subject_stream: STREAM_ID, subject_id: raw.message_id };
  const priorRead = mockRead.getMockImplementation()!;
  mockRead.mockImplementation((request, requestId) => {
    if (request.type === 'thread_ledger.thread.status') return Promise.resolve({ ...statusFixture, thread_id: threadId, request_id: requestId,
      current: { ...statusFixture.current, objective: { ...statusFixture.current.objective, source } } });
    if (request.include_milestones) return Promise.resolve({ ...mockWire.timeline, entries: [], next_key: null, request_id: requestId });
    if (request.anchor_key) return Promise.resolve({ ...mockWire.timeline, request_id: requestId });
    return priorRead(request, requestId);
  });
  await journey.open();
  const requestHistory = require('../src/services/pentacleStream').requestStreamEvents as jest.Mock;
  const before = requestHistory.mock.calls.length;
  fireEvent.press(statusButton(false));
  await act(async () => { await Promise.resolve(); });
  fireEvent.press(screen.getByLabelText('Objective source'));
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('Source unavailable')).toBeTruthy();
  expect(mockRead.mock.calls.filter(([request]) => request.anchor_key).map(([request]) => request)).toEqual([
    { type: 'thread_ledger.timeline', thread: threadId, full: true, limit: 1, anchor_key: [source.happened_at, source.subject_id, source.subject_kind, source.subject_stream] },
  ]);
  expect(requestHistory.mock.calls.length).toBe(before);
  fireEvent.press(screen.getByLabelText('Back to Status'));
  expect(screen.getByText(statusFixture.current.objective.text)).toBeTruthy();
});

test('the chat bound to the lead draws the three-home cards after the message of their saved time', async () => {
  const push = require('expo-router').__mock.push as jest.Mock;
  const journey = laneJourney('registered');
  const [before, newest] = mockState.events.slice(-2);
  const saved = before.timestamp;
  const three = (created: boolean) => (['spec', 'goal', 'lane'] as const).map(kind => ({ kind, id: `${kind}-4`,
    name: `Bound ${kind} ${created ? 'new' : 'old'}`, created, points: [1], ...(kind !== 'lane' && { lane_id: 'lane-4', goal_id: 'g_4' }) }));
  const priorRead = mockRead.getMockImplementation()!;
  mockRead.mockImplementation((request, requestId) => {
    if (request.type === 'thread_ledger.thread.status') return Promise.resolve({ ...statusFixture, thread_id: threadId, request_id: requestId,
      filings: [{ saved_at: saved, order: 4, items: three(true) }, { saved_at: saved, order: 5, items: three(false) }] });
    if (request.include_milestones) return Promise.resolve({ ...mockWire.timeline, entries: [], next_key: null, request_id: requestId });
    return priorRead(request, requestId);
  });
  await journey.open();
  for (const [order, verb] of [[4, 'created'], [5, 'updated']] as const) {
    const card = within(await screen.findByTestId(`thread-filing-card-${order}`));
    expect(card.getAllByTestId('thread-filing-mark')).toHaveLength(1);
    for (const home of ['Spec', 'Goal', 'Lane']) expect(card.getByText(`${home} ${verb}`)).toBeTruthy();
  }
  push.mockClear();
  fireEvent.press(screen.getByLabelText('Goal created: Bound goal new'));
  expect(push.mock.calls.map(([to]) => to)).toEqual([{ pathname: '/pentacle/lanes', params: { lane: 'lane-4', goal: 'g_4' } }]);
  const order = treeText();
  expect(order.indexOf(newest.text)).toBeLessThan(order.indexOf(before.text));
  expect(order.indexOf(before.text)).toBeLessThan(order.indexOf('Bound spec new'));
  expect(order.indexOf('Bound spec new')).toBeLessThan(order.indexOf('Bound spec old'));
});

// The drawn words in tree order. The list is inverted, so the newest row comes first.
function treeText(node: any = screen.toJSON()): string {
  if (typeof node === 'string') return `${node}\n`;
  if (Array.isArray(node)) return node.map(treeText).join('');
  return node?.children?.map(treeText).join('') ?? '';
}
