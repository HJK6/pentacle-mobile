import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { FlatList } from 'react-native';

import SessionScreen from '../app/pentacle/session/[streamId]';
import usePentacleToken from '../src/hooks/usePentacleToken';
import { useUserPreference } from '../src/services/userPreferences';
import * as stream from '../src/services/pentacleStream';
import type { PentacleEvent, PentacleSessionSummary } from 'pentacle-chat-core';

type MockSocketEvent = { data?: string };

let mockParams: Record<string, unknown> = {};
const mockAlert = jest.fn();
const mockKeyboardDismiss = jest.fn();
const mockKeyboardAddListener = jest.fn(() => ({ remove: jest.fn() }));
const mockRunAfterInteractions = jest.fn((callback: () => void) => {
  callback();
  return { cancel: jest.fn() };
});

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: MockSocketEvent) => void) | null = null;
  onclose: ((event?: { code?: number; reason?: string; wasClean?: boolean }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }

  send(message: string) {
    this.sent.push(message);
  }

  close() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code: 1000, reason: 'client', wasClean: true });
  }

  open() {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
  }

  message(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  closeFromServer() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code: 1006, reason: 'test_disconnect', wasClean: false });
  }
}

jest.mock('../src/config/pentacle', () => ({
  getDefaultPentacleWsUrl: () => 'ws://default.example/ws',
}));
jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return new Proxy(actual, {
    get(target, prop) {
      if (prop === 'Alert') return { alert: mockAlert };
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
jest.mock('../src/services/userPreferences', () => ({
  useUserPreference: jest.fn(),
}));


// The front desk chat through a dropped connection: the working line and the rows stay on screen until the
// new connection's snapshot is applied, which replaces the line in one update. Made-up values only.
const { ASSISTANT_STREAM_ID } = require('../src/services/assistantIdentity');
const start = Date.parse('2026-05-13T11:59:00.000Z');
const base = { stream_id: ASSISTANT_STREAM_ID, session_kind: 'assistant_composite', host: 'home', provider: 'composite',
  session_name: 'assistant', session_generation: 'fixture-generation', title: 'Front desk', online: true,
  last_event_at: '2026-05-13T12:00:00.000Z', last_text: '', last_kind: '', draft: '', pending: false } as unknown as PentacleSessionSummary;
const working = { ...base, working: true, working_turn_started_ms: start } as PentacleSessionSummary;
const idle = { ...base, working: false, working_turn_started_ms: null } as unknown as PentacleSessionSummary;
const workingFrame = { stream_id: ASSISTANT_STREAM_ID, timestamp: '2026-05-13T12:00:00.000Z', elapsed_ms: 60_000,
  working_turn_started_ms: start, tokens_input: 0, tokens_output: 0, tokens_cache_read: 0, tokens_cache_creation: 0,
  tokens_phase: 'down', shell_count_started: 0, tasks: [], task_summary: { total: 0, done: 0, in_progress: 0, open: 0 } };
const idleFrame = { ...workingFrame, tokens_phase: 'idle', elapsed_ms: 0, working_turn_started_ms: null };
const row = (seq: number): PentacleEvent => ({ stream_id: ASSISTANT_STREAM_ID, session_id: ASSISTANT_STREAM_ID, host: 'home',
  provider: 'composite', session_name: 'assistant', kind: seq % 2 ? 'USER' : 'ASSIST_TEXT', text: 'Made-up row ' + seq,
  daemon_seq: seq, message_id: 'row-' + seq, timestamp: new Date(Date.parse('2026-05-13T11:00:00.000Z') + seq * 1000).toISOString(),
  raw: { assistant_composite: true } } as unknown as PentacleEvent);
const reads = (socket: MockWebSocket) => socket.sent.map(raw => JSON.parse(raw)).filter(frame => frame.type === 'request_stream_events');
const dock = () => screen.queryByTestId('working-dock') !== null;
const shownRows = () => screen.queryAllByText(/^Made-up row \d+$/).map(node => node.props.children);
function latestSocket() {
  const socket = MockWebSocket.instances.at(-1);
  if (!socket) throw new Error('expected mock WebSocket instance');
  return socket;
}
function snapshot(socket: MockWebSocket, session: PentacleSessionSummary, frame: Record<string, unknown>) {
  if (socket.readyState !== MockWebSocket.OPEN) socket.open();
  socket.message({ type: 'snapshot', sessions: [session], events: [], working_states: { [ASSISTANT_STREAM_ID]: frame } });
}
function answerReads(socket: MockWebSocket) {
  for (const read of reads(socket)) {
    socket.message({ type: 'request_stream_events.ok', stream_id: read.stream_id, request_id: read.request_id,
      session_generation: 'fixture-generation', events: Array.from({ length: 20 }, (_, i) => row(i + 1)) });
  }
}
// onCommit: called at every React commit of the screen, for the checks that must see each commit.
async function workingWithRows(onCommit?: () => void) {
  render(onCommit ? <React.Profiler id="steady" onRender={onCommit}><SessionScreen /></React.Profiler> : <SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const first = latestSocket();
  await act(async () => {
    snapshot(first, working, workingFrame);
    first.message({ type: 'session.inventory', sessions: [working] });
  });
  await act(async () => { answerReads(first); jest.advanceTimersByTime(1000); });
  expect(dock()).toBe(true);
  const rows = shownRows();
  expect(rows.length).toBeGreaterThan(0);
  return { first, rows };
}
async function dropBy(kind: 'server' | 'liveness', socket: MockWebSocket) {
  if (kind === 'server') {
    await act(async () => { socket.closeFromServer(); await Promise.resolve(); });
    return;
  }
  // No inbound frame at all: the phone's own liveness watchdog closes the socket.
  for (let i = 0; i < 12 && socket.readyState !== MockWebSocket.CLOSED; i++) {
    await act(async () => { jest.advanceTimersByTime(5000); });
  }
  expect(socket.readyState).toBe(MockWebSocket.CLOSED);
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-05-13T12:00:00.000Z') });
  MockWebSocket.instances = [];
  global.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  (usePentacleToken as jest.Mock).mockReturnValue({ isReady: true, token: 'test' });
  (useUserPreference as jest.Mock).mockReturnValue([false, jest.fn()]);
  mockParams = { streamId: encodeURIComponent(ASSISTANT_STREAM_ID) };
});
afterEach(() => { jest.clearAllTimers(); });

test.each(['server', 'liveness'] as const)('a %s drop keeps the working line and the rows until the new snapshot, which keeps them', async (kind) => {
  const { first, rows } = await workingWithRows();
  await dropBy(kind, first);
  expect(stream.getPentacleStreamState().connected).toBe(false);
  await act(async () => { jest.advanceTimersByTime(2000); });
  expect(dock()).toBe(true);
  expect(shownRows()).toEqual(rows);
  const second = latestSocket();
  expect(second).not.toBe(first);
  // Open with nothing known yet for this connection: a missing working entry is not idle.
  await act(async () => { second.open(); jest.advanceTimersByTime(400); });
  expect(dock()).toBe(true);
  expect(shownRows()).toEqual(rows);
  await act(async () => { snapshot(second, working, workingFrame); });
  expect(dock()).toBe(true);
  expect(shownRows()).toEqual(rows);
  await act(async () => { answerReads(second); jest.advanceTimersByTime(3000); });
  expect(dock()).toBe(true);
  expect(shownRows()).toEqual(rows);
});

test('a snapshot that says the front desk is idle now replaces the working line in one update', async () => {
  const { first, rows } = await workingWithRows();
  await dropBy('server', first);
  await act(async () => { jest.advanceTimersByTime(2000); });
  expect(dock()).toBe(true);
  await act(async () => { snapshot(latestSocket(), idle, idleFrame); });
  expect(dock()).toBe(false);
  expect(shownRows()).toEqual(rows);
});

test('a late momentum end after the work dock disappears cannot restart follow', async () => {
  const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
  try {
    const { first, rows } = await workingWithRows();
    const list = () => screen.UNSAFE_getAllByType(FlatList).find(view => view.props.testID === 'transcript-list')!.props;
    const phase = (name: string, y: number) => act(() => {
      list()[name]({ nativeEvent: { contentOffset: { x: 0, y } } });
    });
    const composer = (height: number) => fireEvent(screen.getByTestId('composer-wrap'), 'layout', { nativeEvent: { layout: { height } } });
    composer(128);
    fireEvent(screen.getByTestId('working-dock'), 'layout', {nativeEvent: {layout: {height: 36}}});
    phase('onScrollBeginDrag', 0);
    phase('onScroll', 24);
    phase('onScrollEndDrag', 24);
    await dropBy('server', first);
    await act(async () => { jest.advanceTimersByTime(2000); });
    expect(dock()).toBe(true);
    expect(list().maintainVisibleContentPosition).toBeDefined();
    scroll.mockClear();
    await act(async () => { snapshot(latestSocket(), idle, idleFrame); });
    expect(dock()).toBe(false);
    expect(shownRows()).toEqual(rows);
    expect(screen.getByTestId('held-work-space').props.style.height).toBe(36);
    composer(82);
    // Model a clamp and an end with no new drag or momentum begin.
    phase('onScroll', 0);
    expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
    phase('onMomentumScrollEnd', 0);
    act(() => { list().onContentSizeChange(390, 1400); });
    expect(scroll).not.toHaveBeenCalledWith(expect.objectContaining({ offset: 0 }));
    expect(list().maintainVisibleContentPosition).toBeDefined();
    expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
  } finally { scroll.mockRestore(); }
});

// Target State 1: looking for a linked message that is not loaded reads at most three older pages, stops on a
// connection change, and is never restarted by a reconnect.
const linked = { ...working, capabilities: { protected_home_v1: true } } as PentacleSessionSummary;
const olderReads = (socket: MockWebSocket) => reads(socket).filter(read => typeof read.before_daemon_seq === 'number');
function answerDeep(socket: MockWebSocket, answered: Set<string>) {
  for (const read of reads(socket)) {
    if (answered.has(read.request_id)) continue;
    answered.add(read.request_id);
    const top = typeof read.before_daemon_seq === 'number' ? read.before_daemon_seq : 100_001;
    const count = typeof read.limit === 'number' ? read.limit : 50;
    socket.message({ type: 'request_stream_events.ok', stream_id: read.stream_id, request_id: read.request_id,
      session_generation: 'fixture-generation', events: Array.from({ length: count }, (_, i) => row(top - count + i)) });
  }
}
// A front desk busy with work: of a page's rows one in twelve is a message the phone draws. The linked message is
// the newest of those in the first older page.
let linkedSeq: number | undefined;
function answerSparse(socket: MockWebSocket, answered: Set<string>) {
  for (const read of reads(socket)) {
    if (answered.has(read.request_id)) continue;
    answered.add(read.request_id);
    const older = typeof read.before_daemon_seq === 'number';
    const top = older ? read.before_daemon_seq : 100_001;
    const count = typeof read.limit === 'number' ? read.limit : 50;
    if (older) linkedSeq ??= Math.floor((top - 1) / 12) * 12;
    socket.message({ type: 'request_stream_events.ok', stream_id: read.stream_id, request_id: read.request_id,
      session_generation: 'fixture-generation', events: Array.from({ length: count }, (_, i) => top - count + i).map(seq => ({
        ...row(seq), ...(older && seq % 12 ? { kind: 'THINKING' } : {}), ...(seq === linkedSeq ? { message_id: 'row-linked' } : {}) })) });
  }
}
async function walkFor(message: string, pumps = 30, answer = answerDeep) {
  mockParams = { streamId: encodeURIComponent(ASSISTANT_STREAM_ID), homeMessageId: message };
  render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const first = latestSocket();
  await act(async () => {
    snapshot(first, linked, workingFrame);
    first.message({ type: 'session.inventory', sessions: [linked] });
  });
  const answered = new Set<string>();
  for (let i = 0; i < pumps; i++) await act(async () => { answer(first, answered); jest.advanceTimersByTime(400); });
  return { first, answered };
}

// One step of the walk is one page. Only the reader's own pull reads on until a screenful of messages has come.
test('a link to a message that comes with the first older page sends one older read', async () => {
  linkedSeq = undefined;
  const { first } = await walkFor('row-linked', 30, answerSparse);
  expect(olderReads(first)).toHaveLength(1);
  const list = screen.UNSAFE_getAllByType(FlatList).find(view => view.props.testID === 'transcript-list')!.props;
  expect(list.data.filter((item: { messageId?: string }) => item.messageId === 'row-linked')).toHaveLength(1);
});

test('a link to a message that is not loaded reads at most three older pages, then stays where it is', async () => {
  const { first } = await walkFor('row-not-in-history');
  expect(olderReads(first)).toHaveLength(3);
  expect(shownRows().length).toBeGreaterThan(0);
});

// Without a layout of its own the list knows no place beyond the rows it has measured, and each jump measures some more.
test('a link to a held message far above jumps again until the list has measured that far', async () => {
  let measured = 20;
  const list = () => screen.UNSAFE_getAllByType(FlatList).find(view => view.props.testID === 'transcript-list')!.props;
  const arrived: string[] = [];
  const jump = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(({ index }) => {
    if (index <= measured) {
      const item = list().data[index];
      arrived.push(item.id);
      list().viewabilityConfigCallbackPairs[1].onViewableItemsChanged({ viewableItems: [{ item, index, isViewable: true }], changed: [] });
      return;
    }
    list().onScrollToIndexFailed({ index, averageItemLength: 40, highestMeasuredFrameIndex: measured });
    measured += 15;
  });
  try {
    await walkFor('row-99900', 40);
    expect(olderReads(latestSocket())).toHaveLength(0);
    expect(jump.mock.calls.length).toBeGreaterThan(2);
    expect(arrived).toHaveLength(1);
    expect(list().data.findIndex((item: { id: string }) => item.id === arrived[0])).toBe(jump.mock.calls.at(-1)![0].index);
  } finally { jump.mockRestore(); }
});

// The reader's own way out ends the jump: the arrow, the status bar or a finger.
test.each([
  ['the arrow', () => fireEvent.press(screen.getByTestId('new-messages-pill'))],
  ['the status bar', (list: any) => list.onScrollToTop({ nativeEvent: { contentOffset: { y: 900 } } })],
  ['a finger', (list: any) => list.onScrollBeginDrag({ nativeEvent: { contentOffset: { y: 900 } } })],
])('%s ends a jump that is still under way', async (_name, leave) => {
  let measured = 20;
  const list = () => screen.UNSAFE_getAllByType(FlatList).find(view => view.props.testID === 'transcript-list')!.props;
  const jump = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(({ index }) => {
    list().onScrollToIndexFailed({ index, averageItemLength: 40, highestMeasuredFrameIndex: measured });
    measured += 1;
  });
  try {
    await walkFor('row-99900', 4);
    const before = jump.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(400); });
    expect(jump.mock.calls.length).toBeGreaterThan(before);
    act(() => { leave(list()); });
    const left = jump.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(3000); });
    expect(jump).toHaveBeenCalledTimes(left);
  } finally { jump.mockRestore(); }
});

test('a reconnect does not restart a settled walk for the same link', async () => {
  const { first } = await walkFor('row-not-in-history');
  const walked = olderReads(first).length;
  await dropBy('server', first);
  await act(async () => { jest.advanceTimersByTime(2000); });
  const second = latestSocket();
  await act(async () => { snapshot(second, linked, workingFrame); second.message({ type: 'session.inventory', sessions: [linked] }); });
  const answered = new Set<string>();
  for (let i = 0; i < 20; i++) await act(async () => { answerDeep(second, answered); jest.advanceTimersByTime(400); });
  expect(walked).toBe(3);
  expect(olderReads(second)).toHaveLength(0);
});

test('a connection change during the walk stops it', async () => {
  mockParams = { streamId: encodeURIComponent(ASSISTANT_STREAM_ID), homeMessageId: 'row-not-in-history' };
  render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const first = latestSocket();
  await act(async () => { snapshot(first, linked, workingFrame); first.message({ type: 'session.inventory', sessions: [linked] }); });
  const answered = new Set<string>();
  for (let i = 0; i < 30 && olderReads(first).length < 1; i++) await act(async () => { answerDeep(first, answered); jest.advanceTimersByTime(400); });
  expect(olderReads(first)).toHaveLength(1);
  await dropBy('server', first);
  await act(async () => { jest.advanceTimersByTime(2000); });
  const second = latestSocket();
  await act(async () => { snapshot(second, linked, workingFrame); second.message({ type: 'session.inventory', sessions: [linked] }); });
  const again = new Set<string>();
  for (let i = 0; i < 20; i++) await act(async () => { answerDeep(second, again); jest.advanceTimersByTime(400); });
  expect(olderReads(second)).toHaveLength(0);
});

// The rows held from before the drop are what the walk goes back from, so the answer that would take them out waits for
// its end (docs/chat_surface.md, "After a dropped connection").
test('a link walk after a drop keeps the rows held until it ends, then one more newest read brings the cut', async () => {
  stream.__resetPentacleStreamForTests();
  let newest = 5000;
  const newestReads = (socket: MockWebSocket) => reads(socket).filter(read => typeof read.before_daemon_seq !== 'number');
  const answer = (socket: MockWebSocket, read: Record<string, unknown>) => {
    const top = typeof read.before_daemon_seq === 'number' ? read.before_daemon_seq : newest + 1;
    const first = Math.max(1, top - Number(read.limit));
    socket.message({ type: 'request_stream_events.ok', stream_id: read.stream_id, request_id: read.request_id,
      session_generation: 'fixture-generation', events: Array.from({ length: top - first }, (_, i) => row(first + i)) });
  };
  const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
  const held = () => stream.getPentacleStreamState().events.filter(event => event.stream_id === ASSISTANT_STREAM_ID).map(event => event.daemon_seq);
  const open = (socket: MockWebSocket) => act(async () => {
    snapshot(socket, linked, workingFrame);
    socket.message({ type: 'session.inventory', sessions: [linked] });
  });
  const rendered = render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const first = latestSocket();
  await open(first);
  // An empty chat reads its newest messages first, then the whole window.
  await act(async () => { newestReads(first).forEach(read => answer(first, read)); });
  await act(async () => { newestReads(first).slice(1).forEach(read => answer(first, read)); });
  await wait(1000);
  expect([Math.min(...held()), Math.max(...held())]).toEqual([4701, 5000]);

  await dropBy('server', first);
  newest = 5400;
  await wait(2000);
  const second = latestSocket();
  mockParams = { streamId: encodeURIComponent(ASSISTANT_STREAM_ID), homeMessageId: 'row-not-in-history' };
  rendered.rerender(<SessionScreen />);
  await open(second);
  for (let i = 0; i < 20 && !olderReads(second).length; i++) await wait(400);
  expect(olderReads(second)).toHaveLength(1);
  await act(async () => { newestReads(second).forEach(read => answer(second, read)); });
  await wait(1000);
  expect(newestReads(second)).toHaveLength(1);
  const older = new Set<string>();
  let lowest = 4701;
  for (let i = 0; i < 30 && newestReads(second).length < 2; i++) {
    const read = olderReads(second).find(item => !older.has(item.request_id));
    if (read) {
      older.add(read.request_id);
      await act(async () => { answer(second, read); });
      lowest = Number(read.before_daemon_seq) - Number(read.limit);
    }
    await wait(400);
    expect([Math.min(...held()), Math.max(...held())]).toEqual([lowest, 5000]);
  }
  expect(newestReads(second)).toHaveLength(2);
  expect(olderReads(second)).toHaveLength(3);
  await act(async () => { answer(second, newestReads(second)[1]); });
  await wait(1000);
  expect([Math.min(...held()), Math.max(...held())]).toEqual([5101, 5400]);
  await wait(5000);
  expect(newestReads(second)).toHaveLength(2);
});

// Target State 5: no whole-history download by itself. The front desk is opened on a link 5,000 events back in a
// 20,000-event history, over a slow link (each answer three seconds late) that the server breaks every 60 seconds,
// five times. Outside the user's own Load earlier, nothing reads more than the bounded pages.
// Its own time budget: five connections of sixty one-second rounds with the whole screen drawn each round take
// about four seconds alone and more on a slow runner. Every loop here has a fixed count, so it cannot wait forever.
test('a slow link that breaks every minute: one newest page per reconnect, three older pages once, never the whole history', async () => {
  stream.__resetPentacleStreamForTests();
  const newest = 20_000;
  mockParams = { streamId: encodeURIComponent(ASSISTANT_STREAM_ID), homeMessageId: 'row-' + (newest - 5000) };
  render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const counted: { tail: number; older: number; colour: number; tailBytes: number[]; olderBytes: number }[] = [];
  for (let cycle = 0; cycle < 5; cycle++) {
    const socket = latestSocket();
    await act(async () => { snapshot(socket, linked, workingFrame); socket.message({ type: 'session.inventory', sessions: [linked] }); });
    const seen = new Map<string, number>(), answered = new Set<string>(), other = new Set<string>();
    const count = { tail: 0, older: 0, colour: 0, tailBytes: [] as number[], olderBytes: 0 };
    let pings = 0;
    for (let second = 0; second < 60; second++) {
      await act(async () => {
        for (const read of reads(socket)) {
          if (!seen.has(read.request_id)) seen.set(read.request_id, Date.now());
          if (answered.has(read.request_id) || Date.now() - seen.get(read.request_id)! < 3000) continue;
          answered.add(read.request_id);
          const top = typeof read.before_daemon_seq === 'number' ? read.before_daemon_seq : newest + 1;
          const first = Math.max(1, top - (typeof read.limit === 'number' ? read.limit : 50));
          const frame = { type: 'request_stream_events.ok', stream_id: read.stream_id, request_id: read.request_id,
            session_generation: 'fixture-generation', events: Array.from({ length: top - first }, (_, i) => row(first + i)) };
          const bytes = JSON.stringify(frame.events).length;
          if (String(read.request_id).startsWith('assistant-origins-')) count.colour++;
          else if (typeof read.before_daemon_seq === 'number') { count.older++; count.olderBytes += bytes; }
          else { count.tail++; count.tailBytes.push(bytes); }
          socket.message(frame);
        }
        // The live service also answers the phone's pings and its small list requests.
        const frames = socket.sent.map(raw => JSON.parse(raw));
        const sentPings = frames.filter(frame => frame.type === 'ping').length;
        for (; pings < sentPings; pings++) socket.message({ type: 'pong' });
        for (const frame of frames) {
          if (other.has(frame.request_id) || (frame.type !== 'prompt.list' && frame.type !== 'asset.list')) continue;
          other.add(frame.request_id);
          socket.message(frame.type === 'prompt.list' ? { type: 'prompt.list.ok', request_id: frame.request_id, ok: true, questions: [] }
            : { type: 'asset.list.ok', request_id: frame.request_id, assets: [] });
        }
        jest.advanceTimersByTime(1000);
      });
    }
    // History can time out even though this socket still answers pings.
    const recent = socket.sent.map(raw => JSON.parse(raw)).filter(frame => frame.states?.includes('answered'));
    expect(recent).toHaveLength(1);
    expect(recent[0].limit).toBe(5);
    counted.push(count);
    expect(socket.readyState).toBe(MockWebSocket.OPEN);
    await dropBy('server', socket);
    for (let i = 0; i < 40 && latestSocket() === socket; i++) await act(async () => { jest.advanceTimersByTime(1000); });
    expect(latestSocket()).not.toBe(socket);
  }
  // The rows of one newest page of 300.
  const page = JSON.stringify(Array.from({ length: 300 }, (_, i) => row(newest - 299 + i))).length;
  process.stdout.write(`\nTS5 per connection: ${JSON.stringify(counted.map(c => ({ ...c, tailKB: c.tailBytes.map(b => Math.round(b / 1024)) })))}\n`);
  // The first connection: the opening reads and the bounded walk for the link, three older pages.
  expect(counted[0].older).toBe(3);
  // The chat is empty then, so its newest messages come first and the whole window after them.
  expect(counted[0].tail).toBe(2);
  expect(counted[0].tailBytes[0]).toBeLessThan(page / 10);
  expect(counted[0].tailBytes[1]).toBe(page);
  // Every reconnect: exactly one newest-window read of one page and no older page.
  for (const c of counted.slice(1)) {
    expect(c.tail).toBe(1);
    expect(c.older).toBe(0);
    // This screen fixture has no operator inventory, so no colour read is sent; the colour reads per connection
    // are counted in tests/services/assistantThreadOriginsSteady.test.ts.
    expect(c.colour).toBe(0);
    expect(c.tailBytes).toEqual([page]);
  }
}, 20_000);

// These run after the slow-link case: the stream module keeps its state across this file's cases, and that case
// is timed as it ran at the port (3.4 to 3.9 s alone; about 5 s under load after these two).
// Both start from an empty store. A walk first reveals every loaded row, a page at a time with the whole screen
// drawn each time, so the thousand rows held from the cases above would be most of their run time.
// Finding 2: the walk's own further pages wait for room under the service's six older reads a minute. Its first
// page is the tap's own and is always sent.
// Its own time budget, like the slow-link case: three seconds alone, more on a slow runner, every loop counted.
test('a link walk after four older reads of the user sends two pages and waits for room before the third', async () => {
  stream.__resetPentacleStreamForTests();
  mockParams = { streamId: encodeURIComponent(ASSISTANT_STREAM_ID) };
  const view = render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const first = latestSocket();
  await act(async () => { snapshot(first, linked, workingFrame); first.message({ type: 'session.inventory', sessions: [linked] }); });
  const answered = new Set<string>(), other = new Set<string>();
  let pings = 0;
  // A live service: it answers reads, pings and the small list requests.
  const live = async (ms: number) => {
    for (let t = 0; t < ms; t += 400) await act(async () => {
      answerDeep(first, answered);
      const frames = first.sent.map(raw => JSON.parse(raw));
      const sentPings = frames.filter(frame => frame.type === 'ping').length;
      for (; pings < sentPings; pings++) first.message({ type: 'pong' });
      for (const frame of frames) {
        if (other.has(frame.request_id) || (frame.type !== 'prompt.list' && frame.type !== 'asset.list')) continue;
        other.add(frame.request_id);
        first.message(frame.type === 'prompt.list' ? { type: 'prompt.list.ok', request_id: frame.request_id, ok: true, questions: [] }
          : { type: 'asset.list.ok', request_id: frame.request_id, assets: [] });
      }
      jest.advanceTimersByTime(400);
    });
  };
  await live(4000);
  for (let n = 0; n < 4; n++) await act(async () => {
    const page = stream.requestStreamEvents(ASSISTANT_STREAM_ID, 50, { purpose: 'older-page' });
    answerDeep(first, answered);
    await page;
  });
  expect(olderReads(first)).toHaveLength(4);
  mockParams = { ...mockParams, homeMessageId: 'row-not-in-history' };
  view.rerender(<SessionScreen />);
  await live(12_000);
  expect(olderReads(first)).toHaveLength(6);
  await live(60_000);
  expect(olderReads(first)).toHaveLength(7);
  expect(first.readyState).toBe(MockWebSocket.OPEN);
}, 20_000);

// Finding 15: the walk belongs to the connection it started on, also while it is still revealing loaded rows.
// Its own time budget, like the case above.
test('a connection change while the walk reveals loaded rows stops it before any page on the new connection', async () => {
  stream.__resetPentacleStreamForTests();
  mockParams = { streamId: encodeURIComponent(ASSISTANT_STREAM_ID), homeMessageId: 'row-not-in-history' };
  render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const first = latestSocket();
  await act(async () => { snapshot(first, linked, workingFrame); first.message({ type: 'session.inventory', sessions: [linked] }); });
  const answered = new Set<string>();
  // The tail answers 300 rows; the walk starts by revealing those, a step every frame and 160 ms.
  for (let i = 0; i < 2; i++) await act(async () => { answerDeep(first, answered); jest.advanceTimersByTime(100); });
  expect(olderReads(first)).toHaveLength(0);
  await dropBy('server', first);
  await act(async () => { jest.advanceTimersByTime(2000); });
  const second = latestSocket();
  expect(second).not.toBe(first);
  await act(async () => { snapshot(second, linked, workingFrame); second.message({ type: 'session.inventory', sessions: [linked] }); });
  const again = new Set<string>();
  for (let i = 0; i < 30; i++) await act(async () => { answerDeep(second, again); jest.advanceTimersByTime(400); });
  expect(olderReads(first)).toHaveLength(0);
  expect(olderReads(second)).toHaveLength(0);
}, 20_000);

// Finding 18: not only the state after each act batch but every commit of the screen, so a clear and restore
// inside one batch would be seen. Rows are recorded by their made-up seq.
type Commit = { rows: number[]; dock: boolean };
// Armed once the screen is up (its first commits come before RNTL's screen exists).
let commits: Commit[] | undefined;
const recordCommit = () => {
  if (!commits) return;
  commits.push({ rows: shownRows().map(text => Number(String(text).slice('Made-up row '.length))), dock: dock() });
};
async function reconnectInChunks(socket: MockWebSocket, session: PentacleSessionSummary, frame: Record<string, unknown>) {
  await act(async () => { socket.open(); jest.advanceTimersByTime(400); });
  await act(async () => { snapshot(socket, session, frame); socket.message({ type: 'session.inventory', sessions: [session] }); });
  const newest = reads(socket);
  expect(newest.length).toBeGreaterThan(0);
  // Each newest read answers in two chunks and then its terminal frame, each a frame of its own.
  for (const part of [[1, 10], [11, 20]]) {
    await act(async () => {
      for (const read of newest) socket.message({ type: 'request_stream_events.chunk', stream_id: read.stream_id, request_id: read.request_id,
        session_generation: 'fixture-generation', events: Array.from({ length: 10 }, (_, i) => row(part[0] + i)) });
    });
  }
  await act(async () => {
    for (const read of newest) socket.message({ type: 'request_stream_events.ok', stream_id: read.stream_id, request_id: read.request_id,
      session_generation: 'fixture-generation', events: [] });
    jest.advanceTimersByTime(3000);
  });
}

test.each(['server', 'liveness'] as const)('a %s drop commits the same rows and the working line at every commit through the close, the reconnect chunks and the terminal frame', async (kind) => {
  const { first, rows } = await workingWithRows(recordCommit);
  const held = { rows: rows.map(text => Number(String(text).slice('Made-up row '.length))), dock: true };
  commits = [];
  await dropBy(kind, first);
  await act(async () => { jest.advanceTimersByTime(2000); });
  const second = latestSocket();
  expect(second).not.toBe(first);
  await reconnectInChunks(second, working, workingFrame);
  const seen = commits!;
  commits = undefined;
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter(commit => JSON.stringify(commit) !== JSON.stringify(held))).toEqual([]);
});

test('an idle snapshot after a drop turns the working line off in one commit, and every commit keeps the rows', async () => {
  const { first, rows } = await workingWithRows(recordCommit);
  const seqs = rows.map(text => Number(String(text).slice('Made-up row '.length)));
  commits = [];
  await dropBy('server', first);
  await act(async () => { jest.advanceTimersByTime(2000); });
  await reconnectInChunks(latestSocket(), idle, idleFrame);
  const seen = commits!;
  commits = undefined;
  expect(seen.every(commit => JSON.stringify(commit.rows) === JSON.stringify(seqs))).toBe(true);
  const docks = seen.map(commit => commit.dock);
  expect(docks[0]).toBe(true);
  expect(docks.at(-1)).toBe(false);
  // One change only: no commit turns the line on again after it went off.
  expect(docks.filter((on, i) => i > 0 && on !== docks[i - 1])).toEqual([false]);
});

// A named phone can have no visible Home rows even when the shared stream has history.
// Drive the mounted chat through the real transport instead of supplying a ready shell.
test.each(['empty service', 'only another person'] as const)('first Home visit with %s settles to a plain empty chat', async scenario => {
  stream.__resetPentacleStreamForTests();
  render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const socket = latestSocket();
  const hidden = { ...row(1), raw: { assistant_composite: true, home_sender: 'River' } };
  const history = scenario === 'empty service' ? [] : [hidden];
  await act(async () => {
    socket.open();
    socket.message({
      type: 'snapshot', sessions: [idle], events: [], working_states: { [ASSISTANT_STREAM_ID]: idleFrame },
      home_profile: { name: 'Brook', primary: false, hidden_boards: [] },
    });
    socket.message({ type: 'session.inventory', sessions: [idle] });
  });
  expect(screen.queryByText('No messages yet.')).toBeNull();
  const answered = new Set<string>();
  for (let tick = 0; tick < 8; tick++) {
    await act(async () => {
      for (const request of reads(socket)) {
        if (request.stream_id !== ASSISTANT_STREAM_ID || answered.has(request.request_id)) continue;
        answered.add(request.request_id);
        socket.message({ type: 'request_stream_events.ok', stream_id: ASSISTANT_STREAM_ID,
          request_id: request.request_id, session_generation: idle.session_generation,
          events: history, complete: true });
      }
      jest.advanceTimersByTime(1000);
    });
  }
  expect(answered.size).toBeGreaterThan(0);
  expect(stream.selectStreamEventsLoadState(stream.getPentacleStreamState(), ASSISTANT_STREAM_ID)
    .currentGenerationComplete).toBe(true);
  expect(shownRows()).toEqual([]);
  expect(screen.queryByTestId('transcript-loading')).toBeNull();
  expect(screen.queryByTestId('transcript-reconnecting-hint')).toBeNull();
  expect(screen.getByText('No messages yet.')).toBeTruthy();
  expect(screen.getByTestId('composer-wrap')).toBeTruthy();
  expect(olderReads(socket)).toHaveLength(0);
});

test('a cold named Home settles when the focused read also serves the mount', async () => {
  stream.__resetPentacleStreamForTests();
  render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const socket = latestSocket();
  await act(async () => {
    socket.open();
    socket.message({
      type: 'snapshot', sessions: [idle], events: [], working_states: { [ASSISTANT_STREAM_ID]: idleFrame },
      home_profile: { name: 'River', primary: true, hidden_boards: [] },
    });
    socket.message({ type: 'session.inventory', sessions: [idle] });
  });
  const pending = reads(socket).filter(r => r.stream_id === ASSISTANT_STREAM_ID);
  expect(pending.length).toBeGreaterThan(0);
  expect(screen.queryByText('No messages yet.')).toBeNull();
  await act(async () => {
    for (const request of pending) {
      socket.message({ type: 'request_stream_events.ok', request_id: request.request_id,
        stream_id: ASSISTANT_STREAM_ID, session_generation: idle.session_generation, events: [], complete: true });
    }
  });
  const home = () => stream.getPentacleStreamState().eventBucketsByStream?.[ASSISTANT_STREAM_ID];
  expect(home()?.coverageByWindow?.['current-tail']).toMatchObject({
    purpose: 'focused-refetch', complete: true, authoritativeZero: true,
  });
  expect(screen.getByText('No messages yet.')).toBeTruthy();
  // A later freshness-guard can reuse current-tail while this mount stays ready.
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(home()?.coverageByWindow?.history).toMatchObject({
    purpose: 'mount-fetch', complete: true, authoritativeZero: true,
  });
  expect(screen.getByText('No messages yet.')).toBeTruthy();
  expect(screen.queryByTestId('transcript-loading')).toBeNull();
  expect(screen.getByTestId('composer-wrap')).toBeTruthy();
  expect(olderReads(socket)).toHaveLength(0);
});

test('a Home mounted before its profile finds the first visible reply without a tap', async () => {
  stream.__resetPentacleStreamForTests();
  render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const socket = latestSocket();
  await act(async () => { socket.open(); });
  // Let the chat join the focused read before the first inventory identifies the reader.
  await act(async () => {
    socket.message({
      type: 'snapshot', sessions: [idle], events: [], working_states: { [ASSISTANT_STREAM_ID]: idleFrame },
      home_profile: { name: 'Brook', primary: false, hidden_boards: [], first_seq: 4 },
    });
    socket.message({ type: 'session.inventory', sessions: [idle] });
  });
  const answered = new Set<string>();
  for (let tick = 0; tick < 8; tick++) {
    await act(async () => {
      for (const request of reads(socket)) {
        if (request.stream_id !== ASSISTANT_STREAM_ID || answered.has(request.request_id)) continue;
        answered.add(request.request_id);
        const events = request.before_daemon_seq === 7
          ? [{ ...row(6), raw: { assistant_composite: true, home_people: ['Brook'] } }]
          : Array.from({ length: request.limit }, (_, i) => ({
            ...row(i + 7), raw: { assistant_composite: true, home_sender: 'River', home_people: ['River'] },
          }));
        socket.message({ type: 'request_stream_events.ok', stream_id: ASSISTANT_STREAM_ID,
          request_id: request.request_id, session_generation: idle.session_generation, events });
      }
      jest.advanceTimersByTime(400);
    });
  }
  expect(answered.size).toBeGreaterThan(0);
  expect(olderReads(socket).map(request => request.before_daemon_seq)).toEqual([7]);
  expect(shownRows()).toEqual(['Made-up row 6']);
});

// A new installation names no people, so its first snapshot carries no home profile.
test('an unnamed cold Home with an empty chat settles when the focused read also serves the mount', async () => {
  stream.__resetPentacleStreamForTests();
  render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const socket = latestSocket();
  await act(async () => {
    snapshot(socket, idle, idleFrame);
    socket.message({ type: 'session.inventory', sessions: [idle] });
  });
  const pending = reads(socket).filter(r => r.stream_id === ASSISTANT_STREAM_ID);
  expect(pending.length).toBeGreaterThan(0);
  expect(screen.queryByText('No messages yet.')).toBeNull();
  await act(async () => {
    for (const request of pending) {
      socket.message({ type: 'request_stream_events.ok', request_id: request.request_id,
        stream_id: ASSISTANT_STREAM_ID, session_generation: idle.session_generation, events: [], complete: true });
    }
  });
  const home = () => stream.getPentacleStreamState().eventBucketsByStream?.[ASSISTANT_STREAM_ID];
  expect(home()?.coverageByWindow?.['current-tail']).toMatchObject({
    purpose: 'focused-refetch', complete: true, authoritativeZero: true,
  });
  await act(async () => { jest.advanceTimersByTime(7000); });
  expect(screen.queryByTestId('transcript-loading')).toBeNull();
  expect(screen.queryByTestId('transcript-reconnecting-hint')).toBeNull();
  expect(screen.getByText('No messages yet.')).toBeTruthy();
  expect(screen.getByTestId('composer-wrap')).toBeTruthy();
  expect(home()?.coverageByWindow?.history).toMatchObject({
    purpose: 'mount-fetch', complete: true, authoritativeZero: true,
  });
  expect(olderReads(socket)).toHaveLength(0);
});

test('an unnamed focused read with rows leaves the history window untouched', async () => {
  stream.__resetPentacleStreamForTests();
  render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const socket = latestSocket();
  await act(async () => {
    snapshot(socket, idle, idleFrame);
    socket.message({ type: 'session.inventory', sessions: [idle] });
  });
  const pending = reads(socket).filter(r => r.stream_id === ASSISTANT_STREAM_ID);
  expect(pending.length).toBeGreaterThan(0);
  await act(async () => {
    for (const request of pending) {
      socket.message({ type: 'request_stream_events.ok', request_id: request.request_id,
        stream_id: ASSISTANT_STREAM_ID, session_generation: idle.session_generation, events: [row(1)], complete: true });
    }
  });
  const home = () => stream.getPentacleStreamState().eventBucketsByStream?.[ASSISTANT_STREAM_ID];
  expect(home()?.coverageByWindow?.history).toBeUndefined();
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(home()?.coverageByWindow?.history).toBeUndefined();
  expect(shownRows()).toEqual(['Made-up row 1']);
  expect(olderReads(socket)).toHaveLength(0);
});

test('scrolling into an older answer restores its completed card by ID outside the recent page', async () => {
  stream.__resetPentacleStreamForTests();
  render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const socket = latestSocket();
  const lists = () => socket.sent.map(raw => JSON.parse(raw)).filter(frame => frame.type === 'notification.list');
  await act(async () => {
    snapshot(socket, linked, workingFrame);
    socket.message({ type: 'session.inventory', sessions: [linked] });
  });
  const page = lists().find(frame => frame.states?.includes('answered'));
  expect(page).toMatchObject({ states: ['answered', 'resolved'], limit: 5 });
  await act(async () => {
    socket.message({ type: 'notification.list.ok', request_id: page.request_id, notifications: [] });
    for (const read of reads(socket)) socket.message({ type: 'request_stream_events.ok',
      stream_id: read.stream_id, request_id: read.request_id, session_generation: linked.session_generation,
      has_more: true, events: [row(100), row(101)] });
    jest.advanceTimersByTime(1000);
  });
  expect(screen.queryByText('Answer sent')).toBeNull();
  const list = screen.UNSAFE_getByType(FlatList);
  const at = (y: number) => ({ nativeEvent: { contentOffset: { y }, contentSize: { height: 1400 }, layoutMeasurement: { height: 400 } } });
  await act(async () => { list.props.onScrollBeginDrag(at(0)); list.props.onScroll(at(980)); });
  const [older] = olderReads(socket);
  expect(older).toBeDefined();
  const id = 'old-notice';
  const answer = { type: 'notification.answer', answer: { notification_id: id, selections: ['second'] } };
  await act(async () => {
    socket.message({ type: 'request_stream_events.ok', request_id: older.request_id, stream_id: older.stream_id,
      session_generation: linked.session_generation, has_more: false, events: [{ ...row(99), text: JSON.stringify(answer) }] });
    jest.advanceTimersByTime(400);
  });
  const exact = lists().filter(frame => frame.notification_ids);
  expect(exact.map(frame => frame.notification_ids)).toEqual([[id]]);
  await act(async () => {
    socket.message({ type: 'notification.list.ok', request_id: exact[0].request_id, notifications: [{
      notification_id: id, producer: 'agent_question.v1', state: 'answered', title: 'Older decision',
      resolved_at: row(99).timestamp, question: { question_id: 'old-question', producer_stream_id: ASSISTANT_STREAM_ID,
        state: 'answered', response_mode: 'single_choice', card: { v: 1, kind: 'decision', recommended: 'first' },
        options: [{ value: 'first', label: 'First' }, { value: 'second', label: 'Second' }], answer: answer.answer },
    }] });
  });
  expect(screen.getByRole('button', { name: /Answer sent.*Older decision.*Second/ })).toBeTruthy();
  expect(lists().filter(frame => frame.states?.includes('answered'))).toHaveLength(1);
});
