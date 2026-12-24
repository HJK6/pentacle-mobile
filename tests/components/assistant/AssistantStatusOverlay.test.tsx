import React from 'react';
import { FlatList, Modal } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import {
  initialPentacleStreamState,
  mutatePentacleEventBuckets,
  type PentacleEvent,
  type PentacleNotification,
  type PentacleSessionSummary,
  type PentacleStreamState,
} from 'pentacle-chat-core';
import AssistantStatusOverlay from '../../../src/components/assistant/AssistantStatusOverlay';
import { selectSmartChatList, smartChatAttention } from '../../../app/(tabs)/chats';
import { selectOpenLanes, selectStatusUpdates } from '../../../src/components/status/statusSelectors';
import { Tokens } from '../../../constants/Colors';
import { resetChatOpenNavigationIntents } from '../../../src/services/chatOpenNavigationIntent';
import { registerFocusedPentacleStream, requestStreamEvents } from '../../../src/services/pentacleStream';

const NOW = Date.parse('2026-10-07T12:00:00.000Z');
const ASSISTANT_ID = 'home:assistant';
let mockState: PentacleStreamState;
let mockIsFocused = true;
let mockHasOlderHistory = false;
let mockFresh = false;
let mockRoomIn = 0;
let mockSocketGeneration = 1;
const mockClose = jest.fn();
const mockReleaseFocus = jest.fn();

jest.mock('expo-router', () => require('../../helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockIsFocused }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../../../src/services/pentacleStream', () => ({
  getPentacleStreamState: () => mockState,
  usePentacleStreamSelectorWhen: jest.fn((_enabled, selector) => selector(mockState)),
  usePentacleStreamSelector: jest.fn((selector) => selector(mockState)),
  selectOptimisticQuestionAnswerIdentities: () => [],
  selectStreamSlice: () => ({ hasOlderHistoryPage: mockHasOlderHistory }),
  selectStreamEventsLoadState: () => ({ fresh: mockFresh, requestStatus: "idle" }),
  registerFocusedPentacleStream: jest.fn(() => mockReleaseFocus),
  requestStreamEvents: jest.fn(),
  olderReadRoomIn: jest.fn(() => mockRoomIn),
  voiceTransportSnapshot: () => ({ socketGeneration: mockSocketGeneration }),
  usePentacleStreamActions: jest.fn(() => ({})),
}));
jest.mock('pentacle-chat-core', () => ({
  ...jest.requireActual('pentacle-chat-core'),
  logTelemetry: jest.fn(),
}));

function session(streamId: string, overrides: Partial<PentacleSessionSummary> = {}): PentacleSessionSummary {
  return {
    stream_id: streamId, host: 'hostc', provider: 'codex',
    session_name: streamId.split(':').at(-1)!, title: streamId.split(':').at(-1),
    last_event_at: new Date(NOW).toISOString(), last_text: '', last_kind: 'ASSIST',
    draft: '', pending: false, working: false, online: true,
    ...overrides,
  };
}

function event(seq: number, text: string, overrides: Partial<PentacleEvent> = {}): PentacleEvent {
  return {
    daemon_seq: seq, host: 'hostc', provider: 'codex', session_id: 'assistant',
    session_name: 'assistant', stream_id: ASSISTANT_ID, kind: 'ASSIST',
    timestamp: new Date(NOW - 600_000 + seq * 1000).toISOString(),
    text, publish_kind: 'status', ...overrides,
  };
}

function question(streamId: string, resolved = false): PentacleNotification {
  return {
    notification_id: `question-${streamId}`, created_at: new Date(NOW).toISOString(),
    updated_at: new Date(NOW).toISOString(), producer: 'agent_question.v1',
    answer_to_stream_id: streamId, severity: 'info', title: 'Choose a sample',
    body: 'Which sample should run?', dedup_key: `question:${streamId}`,
    state: resolved ? 'resolved' : 'open', actions: [{ kind: 'yes_no', action_id: 'choose' }],
    question: {
      question_id: `q-${streamId}`, producer_stream_id: streamId,
      response_mode: 'single_choice', options: [{ label: 'Sample A', value: 'a' }],
      state: resolved ? 'answered' : 'open', answer: null,
    },
    resolution: null, ttl_seconds: 3600,
    expires_at: new Date(NOW + 3_600_000).toISOString(),
    resolved_at: resolved ? new Date(NOW).toISOString() : null,
  } as PentacleNotification;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  jest.clearAllMocks();
  resetChatOpenNavigationIntents();
  mockIsFocused = true;
  mockHasOlderHistory = false;
  mockFresh = false;
  mockRoomIn = 0;
  mockSocketGeneration = 1;
  mockState = { ...initialPentacleStreamState, connected: true, hasHydrated: true, sessions: [], events: [], notifications: [] };
  (requestStreamEvents as jest.Mock).mockReset().mockResolvedValue([]);
});

afterEach(() => resetChatOpenNavigationIntents());

test('focus and reconnect fetch the assistant history without per-lane polling', async () => {
  mockState = { ...mockState, connected: false };
  const rendered = render(<AssistantStatusOverlay onClose={mockClose} />);
  expect(registerFocusedPentacleStream).not.toHaveBeenCalled();
  expect(requestStreamEvents).not.toHaveBeenCalled();
  mockState = { ...mockState, connected: true };
  await act(async () => rendered.rerender(<AssistantStatusOverlay onClose={mockClose} />));
  expect(requestStreamEvents).toHaveBeenLastCalledWith(ASSISTANT_ID, 300, { purpose: 'mount-fetch' });
  const count = (requestStreamEvents as jest.Mock).mock.calls.length;
  await act(async () => jest.advanceTimersByTime(60_000));
  expect(requestStreamEvents).toHaveBeenCalledTimes(count);
  mockState = { ...mockState, connected: false };
  await act(async () => rendered.rerender(<AssistantStatusOverlay onClose={mockClose} />));
  mockState = { ...mockState, connected: true };
  await act(async () => rendered.rerender(<AssistantStatusOverlay onClose={mockClose} />));
  expect(requestStreamEvents).toHaveBeenCalledTimes(count + 1);
  mockIsFocused = false;
  rendered.rerender(<AssistantStatusOverlay onClose={mockClose} />);
  expect(mockReleaseFocus).not.toHaveBeenCalled();
  rendered.unmount();
});

test('one end-of-list demand crosses prose-only pages until an earlier status arrives', async () => {
  mockState = mutatePentacleEventBuckets(mockState, { type: 'append', events: [event(1000, 'Retained status')] });
  mockHasOlderHistory = true;
  const rendered = render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  const prosePage = Array.from({ length: 300 }, (_, i) => event(700 + i, `Synthetic prose ${i}`, { publish_kind: 'prose' }));
  const statusPage = [event(600, 'Earlier status')];
  (requestStreamEvents as jest.Mock).mockReset().mockImplementation(async () => {
    const page = (requestStreamEvents as jest.Mock).mock.calls.length === 1 ? prosePage : statusPage;
    mockState = mutatePentacleEventBuckets(mockState, { type: 'append', events: page });
    return page;
  });
  fireEvent.press(screen.getByText('All updates · 1 ›'));
  const VirtualizedList = require('react-native/Libraries/Lists/VirtualizedList').default;
  const list = rendered.UNSAFE_getByType(VirtualizedList).instance as any;
  list._listMetrics.hasContentLength = () => true;
  list._listMetrics.getContentLength = () => 160;
  list._scrollMetrics.visibleLength = 600;
  list._scrollMetrics.offset = 0;
  list.state.pendingScrollUpdateCount = 0;
  list.state.cellsAroundViewport = { first: 0, last: 0 };
  await act(async () => list._maybeCallOnEdgeReached());
  expect(requestStreamEvents).toHaveBeenCalledTimes(2);
  rendered.rerender(<AssistantStatusOverlay onClose={mockClose} />);
  expect(screen.getByText('Earlier status')).toBeTruthy();
});

test.each(['back', 'blur'] as const)('a pending sparse scan stops after %s', async (leave) => {
  mockState.events = [event(1000, 'Retained status')];
  mockHasOlderHistory = true;
  const rendered = render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  let settle!: (events: PentacleEvent[]) => void;
  (requestStreamEvents as jest.Mock).mockReset().mockImplementation(() => new Promise((resolve) => { settle = resolve; }));
  fireEvent.press(screen.getByText('All updates · 1 ›'));
  act(() => { rendered.UNSAFE_getByType(FlatList).props.onEndReached(); });
  if (leave === 'back') fireEvent.press(screen.getByLabelText('Back to status'));
  else { mockIsFocused = false; rendered.rerender(<AssistantStatusOverlay onClose={mockClose} />); }
  await act(async () => settle(Array.from({ length: 300 }, (_, i) => event(700 + i, 'Prose', { publish_kind: 'prose' }))));
  expect(requestStreamEvents).toHaveBeenCalledTimes(1);
});

test('history failures are bounded and recover when focus returns', async () => {
  (requestStreamEvents as jest.Mock).mockRejectedValueOnce(new Error('Synthetic offline error'));
  const rendered = render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  expect(screen.getByText('Updates unavailable')).toBeTruthy();
  await act(async () => jest.advanceTimersByTime(60_000));
  expect(requestStreamEvents).toHaveBeenCalledTimes(1);
  mockIsFocused = false;
  rendered.rerender(<AssistantStatusOverlay onClose={mockClose} />);
  mockIsFocused = true;
  rendered.rerender(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  expect(requestStreamEvents).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('Updates unavailable')).toBeNull();
});


test('full-screen overlay has a round dismiss control and handles system back', async () => {
  const view = render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  expect(view.UNSAFE_getByType(Modal).props).toMatchObject({ visible: true, presentationStyle: 'fullScreen', animationType: 'none' });
  expect(screen.getByLabelText('Close status')).toHaveStyle({ width: 34, height: 34, borderRadius: 17 });
  fireEvent.press(screen.getByLabelText('Close status'));
  expect(mockClose).toHaveBeenCalledTimes(1);
  act(() => view.UNSAFE_getByType(Modal).props.onRequestClose());
  expect(mockClose).toHaveBeenCalledTimes(2);
});

test('opening a status lane closes the overlay before duplicate-safe dispatch', async () => {
  const id = 'hostc:codex:sample';
  mockState.sessions = [session(id, { working: true })];
  render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  const router = require('expo-router').router;
  const row = screen.getByTestId(`lane-${id}`);
  fireEvent.press(row);
  fireEvent.press(row);
  expect(router.push).toHaveBeenCalledTimes(1);
  expect(router.push).toHaveBeenCalledWith('/pentacle/session/hostc%3Acodex%3Asample');
  expect(mockClose).toHaveBeenCalledTimes(1);
  expect(mockClose.mock.invocationCallOrder[0]).toBeLessThan(router.push.mock.invocationCallOrder[0]);
});

test('closing status leaves the real parent-owned focused stream registration intact', async () => {
  const stream = jest.requireActual('../../../src/services/pentacleStream');
  stream.__resetPentacleStreamForTests();
  const releaseParent = stream.registerFocusedPentacleStream(ASSISTANT_ID);
  (registerFocusedPentacleStream as jest.Mock).mockImplementation(stream.registerFocusedPentacleStream);
  const view = render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  expect(stream.__getFocusedPentacleStreamForTests()).toBe(ASSISTANT_ID);
  view.unmount();
  expect(stream.__getFocusedPentacleStreamForTests()).toBe(ASSISTANT_ID);
  expect(registerFocusedPentacleStream).not.toHaveBeenCalled();
  releaseParent();
  expect(stream.__getFocusedPentacleStreamForTests()).toBeNull();
  stream.__resetPentacleStreamForTests();
});

// Target State 2: one Status demand reads at most three older pages; a reconnect does not start a walk by itself.
const olderCalls = () => (requestStreamEvents as jest.Mock).mock.calls.filter(call => call[2]?.purpose === 'older-page');
// Twelve pages of prose without a status (more than any bounded walk reads), then nothing.
function endlessProse() {
  let top = 1000, served = 0;
  (requestStreamEvents as jest.Mock).mockReset().mockImplementation(async (_id: string, _limit: number, options: { purpose: string }) => {
    if (options.purpose !== 'older-page' || ++served > 12) return [];
    const page = Array.from({ length: 300 }, (_, i) => event(top - 300 + i, `Synthetic prose ${top + i}`, { publish_kind: 'prose' }));
    top -= 300;
    mockState = mutatePentacleEventBuckets(mockState, { type: 'append', events: page });
    return page;
  });
}
function reachEnd(rendered: ReturnType<typeof render>, length = 160) {
  const VirtualizedList = require('react-native/Libraries/Lists/VirtualizedList').default;
  const list = rendered.UNSAFE_getByType(VirtualizedList).instance as any;
  list._listMetrics.hasContentLength = () => true;
  list._listMetrics.getContentLength = () => length;
  list._scrollMetrics.visibleLength = 600;
  list._scrollMetrics.offset = 0;
  list.state.pendingScrollUpdateCount = 0;
  list.state.cellsAroundViewport = { first: 0, last: 0 };
  return act(async () => list._maybeCallOnEdgeReached());
}

// A drag that ends at the end of the log, as a pull does.
function endGesture(rendered: ReturnType<typeof render>, length = 160) {
  const list = rendered.UNSAFE_getByType(FlatList);
  return act(async () => fireEvent(list, 'scrollEndDrag', { nativeEvent: { contentOffset: { x: 0, y: 0 },
    contentSize: { width: 390, height: length }, layoutMeasurement: { width: 390, height: 600 } } }));
}

test('one Status demand reads at most three older pages, and the next demand may read three more', async () => {
  mockState = mutatePentacleEventBuckets(mockState, { type: 'append', events: [event(1000, 'Retained status')] });
  mockHasOlderHistory = true;
  const rendered = render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  endlessProse();
  fireEvent.press(screen.getByText('All updates · 1 ›'));
  await reachEnd(rendered);
  expect(olderCalls()).toHaveLength(3);
  rendered.rerender(<AssistantStatusOverlay onClose={mockClose} />);
  // The three pages held no status, so the log's height is unchanged and the list will not report its end again.
  await reachEnd(rendered);
  expect(olderCalls()).toHaveLength(3);
  // The user's next pull at the end of the unchanged log starts the next demand.
  await endGesture(rendered);
  expect(olderCalls()).toHaveLength(6);
});

// Finding 2: a demand's own further pages wait for room under the service's six older reads a minute; the first
// page is the demand's own. A connection change ends the wait.
test.each([['room opens', 3], ['the connection changes', 1]] as const)('a Status demand waits for room before its second page until %s', async (end, calls) => {
  mockState = mutatePentacleEventBuckets(mockState, { type: 'append', events: [event(1000, 'Retained status')] });
  mockHasOlderHistory = true;
  const rendered = render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  endlessProse();
  mockRoomIn = 30_000;
  fireEvent.press(screen.getByText('All updates · 1 ›'));
  await reachEnd(rendered);
  for (let i = 0; i < 10; i++) await act(async () => { jest.advanceTimersByTime(1000); });
  expect(olderCalls()).toHaveLength(1);
  if (end === 'the connection changes') mockSocketGeneration = 2;
  mockRoomIn = 0;
  for (let i = 0; i < 3; i++) await act(async () => { jest.advanceTimersByTime(1000); });
  expect(olderCalls()).toHaveLength(calls);
});

// Finding 13: each opening of the log and each demand has its own token with the connection. A demand of an
// earlier opening neither blocks a new one nor continues its scan.
test('reopening the log before an earlier demand answers starts a new demand; the old one stops', async () => {
  mockState = mutatePentacleEventBuckets(mockState, { type: 'append', events: [event(1000, 'Retained status')] });
  mockHasOlderHistory = true;
  const rendered = render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  const answers: ((page: PentacleEvent[]) => void)[] = [];
  (requestStreamEvents as jest.Mock).mockReset().mockImplementation((_id: string, _limit: number, options: { purpose: string }) =>
    options.purpose === 'older-page' ? new Promise(resolve => answers.push(resolve)) : Promise.resolve([]));
  fireEvent.press(screen.getByText('All updates · 1 ›'));
  await reachEnd(rendered);
  expect(olderCalls()).toHaveLength(1);
  fireEvent.press(screen.getByLabelText('Back to status'));
  fireEvent.press(screen.getByText('All updates · 1 ›'));
  await reachEnd(rendered);
  expect(olderCalls()).toHaveLength(2);
  // The new demand finds a status; the earlier demand's prose page then ends it without a further page.
  await act(async () => answers[1]([event(600, 'Older status')]));
  await act(async () => answers[0](Array.from({ length: 300 }, (_, i) => event(700 + i, `Synthetic prose ${i}`, { publish_kind: 'prose' }))));
  await act(async () => {});
  expect(olderCalls()).toHaveLength(2);
});

test('a reconnect does not start a Status walk by itself', async () => {
  mockHasOlderHistory = true;
  const rendered = render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  endlessProse();
  fireEvent.press(screen.getByText('All updates · 0 ›'));
  await act(async () => {});
  const walked = olderCalls().length;
  expect(walked).toBeGreaterThan(0);
  expect(walked).toBeLessThanOrEqual(3);
  mockState = { ...mockState, connected: false };
  await act(async () => rendered.rerender(<AssistantStatusOverlay onClose={mockClose} />));
  mockState = { ...mockState, connected: true };
  await act(async () => rendered.rerender(<AssistantStatusOverlay onClose={mockClose} />));
  await act(async () => {});
  expect(olderCalls()).toHaveLength(walked);
});

// One user gesture starts one demand: the end callbacks of a drag share its token, and a new drag arms the next.
const atEnd = (length = 160) => ({ nativeEvent: { contentOffset: { x: 0, y: 0 }, contentSize: { width: 390, height: length },
  layoutMeasurement: { width: 390, height: 600 } } });
const dragBegin = (rendered: ReturnType<typeof render>) =>
  act(async () => fireEvent(rendered.UNSAFE_getByType(FlatList), 'scrollBeginDrag', atEnd()));
const momentumEnd = (rendered: ReturnType<typeof render>) =>
  act(async () => fireEvent(rendered.UNSAFE_getByType(FlatList), 'momentumScrollEnd', atEnd()));

test('the end callbacks of one gesture start one demand, and a new drag at the same height starts the next', async () => {
  mockState = mutatePentacleEventBuckets(mockState, { type: 'append', events: [event(1000, 'Retained status')] });
  mockHasOlderHistory = true;
  const rendered = render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  endlessProse();
  fireEvent.press(screen.getByText('All updates · 1 ›'));
  await dragBegin(rendered);
  await reachEnd(rendered);
  expect(olderCalls()).toHaveLength(3);
  // The same gesture's end of drag and end of momentum, after its demand has settled, start nothing.
  await endGesture(rendered);
  await momentumEnd(rendered);
  expect(olderCalls()).toHaveLength(3);
  await dragBegin(rendered);
  await endGesture(rendered);
  expect(olderCalls()).toHaveLength(6);
});

// A demand waiting for room has nothing on the wire: a new pull supersedes it and sends its own first page at once.
test('a new pull while a demand waits for room sends its first page at once, and the waiting demand does not go on', async () => {
  mockState = mutatePentacleEventBuckets(mockState, { type: 'append', events: [event(1000, 'Retained status')] });
  mockHasOlderHistory = true;
  const rendered = render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  endlessProse();
  mockRoomIn = 30_000;
  fireEvent.press(screen.getByText('All updates · 1 ›'));
  await dragBegin(rendered);
  await reachEnd(rendered);
  for (let i = 0; i < 5; i++) await act(async () => { jest.advanceTimersByTime(1000); });
  expect(olderCalls()).toHaveLength(1);
  await dragBegin(rendered);
  await endGesture(rendered);
  expect(olderCalls()).toHaveLength(2);
  // Room opens: only the new demand goes on, to its three pages.
  mockRoomIn = 0;
  for (let i = 0; i < 5; i++) await act(async () => { jest.advanceTimersByTime(1000); });
  expect(olderCalls()).toHaveLength(4);
});

// A demand whose page is on the wire absorbs a new pull: the gesture's page is that answer.
test('a new pull while a demand has its page on the wire sends nothing more', async () => {
  mockState = mutatePentacleEventBuckets(mockState, { type: 'append', events: [event(1000, 'Retained status')] });
  mockHasOlderHistory = true;
  const rendered = render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  (requestStreamEvents as jest.Mock).mockReset().mockImplementation((_id: string, _limit: number, options: { purpose: string }) =>
    options.purpose === 'older-page' ? new Promise(() => {}) : Promise.resolve([]));
  fireEvent.press(screen.getByText('All updates · 1 ›'));
  await dragBegin(rendered);
  await reachEnd(rendered);
  expect(olderCalls()).toHaveLength(1);
  await dragBegin(rendered);
  await endGesture(rendered);
  expect(olderCalls()).toHaveLength(1);
});

// A demand that finds a status grows the log, and the drag stays the same gesture: its end of drag and end of
// momentum start nothing. The list's own end reached for the new length starts one demand, which takes the drag over.
test('a drag whose demand found a status starts nothing more, and an end reached for the grown log starts exactly one demand', async () => {
  mockState = mutatePentacleEventBuckets(mockState, { type: 'append', events: [event(1000, 'Retained status')] });
  mockHasOlderHistory = true;
  const rendered = render(<AssistantStatusOverlay onClose={mockClose} />);
  await act(async () => {});
  let seq = 900;
  (requestStreamEvents as jest.Mock).mockReset().mockImplementation(async (_id: string, _limit: number, options: { purpose: string }) => {
    if (options.purpose !== 'older-page') return [];
    const page = [event(seq, `Earlier status ${seq}`)];
    seq -= 100;
    mockState = mutatePentacleEventBuckets(mockState, { type: 'append', events: page });
    return page;
  });
  fireEvent.press(screen.getByText('All updates · 1 ›'));
  await dragBegin(rendered);
  await reachEnd(rendered);
  expect(olderCalls()).toHaveLength(1);
  rendered.rerender(<AssistantStatusOverlay onClose={mockClose} />);
  expect(screen.getByText('Earlier status 900')).toBeTruthy();
  await endGesture(rendered);
  await momentumEnd(rendered);
  expect(olderCalls()).toHaveLength(1);
  // The list reports its end for the grown log, now two rows long.
  const VirtualizedList = require('react-native/Libraries/Lists/VirtualizedList').default;
  const list = rendered.UNSAFE_getByType(VirtualizedList).instance as any;
  list._listMetrics.getContentLength = () => 200;
  list.state.cellsAroundViewport = { first: 0, last: 1 };
  await act(async () => list._maybeCallOnEdgeReached());
  expect(olderCalls()).toHaveLength(2);
  rendered.rerender(<AssistantStatusOverlay onClose={mockClose} />);
  await endGesture(rendered);
  await momentumEnd(rendered);
  expect(olderCalls()).toHaveLength(2);
});
