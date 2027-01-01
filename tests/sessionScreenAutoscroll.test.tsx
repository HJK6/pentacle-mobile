// Regression for chat_autoscroll_behavior_contract.
//
// The transcript list is `inverted`, so the newest row is data index 0 and sits at
// content-layout y=0; contentOffset.y===0 is the visual bottom. A new row therefore grows
// the content at its START, which is exactly what `maintainVisibleContentPosition` holds
// still — the native list bumps contentOffset by the new row's height so the previously
// visible rows do not move. Applied unconditionally (as it was before this spec), that
// cancels bottom-follow: the new row lands off-screen, the JS scrollToOffset(0) is undone
// after layout, and the resulting offset trips NEAR_BOTTOM_OFFSET so the scroll-to-bottom
// arrow appears even though the user never scrolled.
//
// Position maintenance is still correct — and load-bearing — while the user IS scrolled up
// (contract point 4). These assertions therefore pin the CONDITIONAL wiring: anchored only
// when scrolled up, never while pinned to the bottom.
//
// These are effect assertions on what the screen actually hands the list (the anchoring prop
// and real scrollToOffset calls), not on the `chat:autoscroll_decision` telemetry reason —
// telemetry reports intent, and the defect was intent landing but not taking effect. The
// native half of that (position maintenance undoing a programmatic scroll) is unobservable
// from Jest and is covered by test/e2e/scenarios/mock_autoscroll_at_bottom_follow.py.
import { composerCredential, composerWelcome } from './helpers/composerOutbox';
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { withDeviceZone, formatInZone } from './helpers/deviceZone';
import { refreshChatTimeZone } from '../src/services/chatTimeZone';
import usePentacleToken from '../src/hooks/usePentacleToken';
import { useUserPreference } from '../src/services/userPreferences';
import { getActiveTheme, setActiveTheme } from '../constants/themes';
import type { PentacleEvent, PentacleSessionSummary } from 'pentacle-chat-core';

type MockSocketEvent = { data?: string };

const STREAM_ID = 'hostc:codex:autoscroll';
// NEAR_BOTTOM_OFFSET is 120; 480 is unambiguously "the user scrolled up".
const SCROLLED_UP_OFFSET = 480;

let mockParams: Record<string, unknown> = { streamId: encodeURIComponent(STREAM_ID) };
let lastFlatListProps: any = null;
// What a bubble that opens or closes asks of the list.
let mockSummaryScroll: import('../src/components/chat/MessageSummary').SummaryScroll | null = null;
let mockIsFocused = true;
// One entry per transcript-list render: how many rows it mounted, and whether native
// position maintenance was armed for that exact commit.
let mockRenderLog: Array<{ newestRowId: string | null; anchored: boolean }> = [];
const mockScrollToOffset = jest.fn();
// The Keyboard mock hands back a fresh object on every property access, so the listeners it
// records live here, where a test can fire them.
const mockKeyboardListeners: Array<{ event: string; handler: (event: any) => void }> = [];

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
    this.message(composerWelcome());
  }

  message(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

jest.mock('../src/config/pentacle', () => ({
  getDefaultPentacleWsUrl: () => 'ws://default.example/ws',
}));
jest.mock('react-native', () => {
  const ReactNative = jest.requireActual('react-native');
  const ReactForMock = require('react');
  // Captures the props the screen hands the transcript list, so the anchoring prop and the
  // scroll calls can be asserted directly instead of inferred.
  const MockFlatList = ReactForMock.forwardRef((props: any, ref: any) => {
    lastFlatListProps = props;
    mockSummaryScroll = ReactForMock.useContext(require('../src/components/chat/MessageSummary').SummaryScrollContext);
    mockRenderLog.push({
      // Inverted list: data[0] is the newest row, so this identifies the commit that first
      // carried an arriving message.
      newestRowId: (props.data || [])[0]?.id ?? null,
      anchored: Boolean(props.maintainVisibleContentPosition),
    });
    ReactForMock.useImperativeHandle(ref, () => ({ scrollToOffset: mockScrollToOffset }));
    const rows = (props.data || []).map((item: any, index: number) => (
      <ReactNative.View key={props.keyExtractor ? props.keyExtractor(item, index) : String(index)}>
        {props.renderItem({ item, index })}
      </ReactNative.View>
    ));
    const footer = typeof props.ListFooterComponent === 'function'
      ? props.ListFooterComponent()
      : props.ListFooterComponent;
    return (
      <ReactNative.View testID={props.testID}>
        {props.ListHeaderComponent}
        {rows}
        {footer}
      </ReactNative.View>
    );
  });
  return new Proxy(ReactNative, {
    get(target, prop) {
      if (prop === 'FlatList') return MockFlatList;
      if (prop === 'Keyboard') {
        return {
          dismiss: jest.fn(),
          addListener: jest.fn((event: string, handler: (event: any) => void) => {
            const entry = { event, handler };
            mockKeyboardListeners.push(entry);
            return {
              remove: jest.fn(() => {
                const index = mockKeyboardListeners.indexOf(entry);
                if (index >= 0) mockKeyboardListeners.splice(index, 1);
              }),
            };
          }),
        };
      }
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
jest.mock('expo-router', () => {
  const mock = require('./helpers/mocks/expoRouter').makeMock();
  return {
    ...mock,
    useLocalSearchParams: () => mockParams,
  };
});
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockIsFocused }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../src/hooks/usePentacleToken', () => jest.fn());
jest.mock('../src/services/userPreferences', () => ({
  useUserPreference: jest.fn(),
}));

function session(overrides: Partial<PentacleSessionSummary> = {}): PentacleSessionSummary {
  return {
    stream_id: STREAM_ID,
    host: 'hostc',
    provider: 'codex',
    session_name: 'autoscroll',
    title: 'Autoscroll chat',
    last_event_at: '2026-07-23T12:00:00.000Z',
    last_text: '',
    last_kind: '',
    draft: '',
    pending: false,
    working: false,
    online: true,
    ...overrides,
  };
}

function event(daemonSeq: number, text: string, kind = 'ASSIST'): PentacleEvent {
  return {
    daemon_seq: daemonSeq,
    host: 'hostc',
    provider: 'codex',
    session_id: STREAM_ID,
    session_name: 'autoscroll',
    stream_id: STREAM_ID,
    timestamp: new Date(Date.parse('2026-07-23T12:00:00.000Z') + daemonSeq * 1000).toISOString(),
    kind,
    text,
  } as PentacleEvent;
}

function latestSocket() {
  const socket = MockWebSocket.instances.at(-1);
  if (!socket) throw new Error('expected mock WebSocket instance');
  return socket;
}

async function flush() {
  await act(async () => {});
}

// Lets batched transcript updates apply and any rAF-scheduled scroll run.
async function settle() {
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  await flush();
}

/** The anchoring prop the screen hands the inverted list, normalized to a boolean. */
function listIsAnchored() {
  const value = lastFlatListProps?.maintainVisibleContentPosition;
  return Boolean(value && typeof value === 'object');
}

function scrolledToBottomCalls() {
  return mockScrollToOffset.mock.calls.filter(([args]) => args && args.offset === 0);
}

/** Drives the list's real onScroll handler, as a user drag would. */
async function scrollTo(offset: number) {
  await act(async () => {
    lastFlatListProps.onScrollBeginDrag?.({ nativeEvent: { contentOffset: { y: offset } } });
    lastFlatListProps.onScroll({ nativeEvent: { contentOffset: { y: offset } } });
    lastFlatListProps.onScrollEndDrag?.({ nativeEvent: { contentOffset: { y: offset } } });
  });
  await flush();
}

/** Focuses the composer as a tap would, then opens the keyboard (Jest's platform is iOS). */
async function focusComposerAndOpenKeyboard(height = 300) {
  await act(async () => {
    fireEvent(screen.getByTestId('composer-input'), 'focus');
  });
  await act(async () => {
    for (const { event, handler } of [...mockKeyboardListeners]) {
      if (event === 'keyboardWillShow') handler({ endCoordinates: { height } });
    }
  });
  await settle();
}

async function mountAtBottom(events = [event(1, 'seed one'), event(2, 'seed two'), event(3, 'seed three')]) {
  const rendered = render(<SessionScreen />);
  act(() => {
    jest.advanceTimersByTime(0);
  });
  const socket = latestSocket();
  await act(async () => {
    socket.open();
    socket.message({
      type: 'snapshot',
      sessions: [session()],
      events,
    });
  });
  await settle();
  await waitFor(() => expect(screen.getByTestId('transcript-list')).toBeTruthy());
  // Mount performs its own cold-start scroll; the assertions below are about what
  // happens AFTER the chat is settled at the bottom.
  mockScrollToOffset.mockClear();
  return Object.assign(socket, { rerenderScreen: rendered.rerender });
}

/** A chat whose rows the store does not keep: it was read and shows none. */
async function mountEmpty(rows: PentacleEvent[]) {
  render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(0); });
  const socket = latestSocket();
  await act(async () => {
    socket.open();
    socket.message({ type: 'snapshot', sessions: [session()], events: [] });
  });
  await settle();
  for (const raw of socket.sent.map((frame) => JSON.parse(frame)).filter((frame) => frame.type === 'request_stream_events')) await act(async () => {
    socket.message({ type: 'request_stream_events.ok', request_id: raw.request_id, stream_id: STREAM_ID, complete: true, events: rows });
  });
  await settle();
  return socket;
}

let SessionScreen: React.ComponentType;

beforeEach(() => {
  require('../src/services/pentacleStream').__resetPentacleStreamForTests();
  jest.useFakeTimers({ now: new Date('2026-07-23T12:00:00.000Z') });
  MockWebSocket.instances = [];
  lastFlatListProps = null;
  mockRenderLog = [];
  mockKeyboardListeners.length = 0;
  mockScrollToOffset.mockClear();
  mockParams = { streamId: encodeURIComponent(STREAM_ID) };
  mockIsFocused = true;
  global.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  const credential = composerCredential();
  require('../src/services/pentacleStream').setPentacleAuthToken(credential);
  (usePentacleToken as jest.Mock).mockReturnValue({ isReady: true, token: credential });
  (useUserPreference as jest.Mock).mockReturnValue([false, jest.fn()]);
  SessionScreen = require('../app/pentacle/session/[streamId]').default;
});

afterEach(() => {
  jest.clearAllTimers();
});

test('a block stands below the newest message even when it is empty, and the saved chat keeps its room', async () => {
  await mountAtBottom([event(1, 'row 1', 'USER'), event(2, 'row 2', 'ASSIST')]);
  const { transcriptSpacing } = require('../src/components/chat/Chat') as typeof import('../src/components/chat/Chat');
  expect(lastFlatListProps.ListHeaderComponent).toBeTruthy();
  const { gap, ...edges } = transcriptSpacing;
  expect(StyleSheet.flatten(lastFlatListProps.contentContainerStyle)).toMatchObject(edges);
  expect(StyleSheet.flatten(lastFlatListProps.ListHeaderComponentStyle)).toEqual({ marginBottom: gap });
});

test('the gap between two rows belongs to the row that the list measures', async () => {
  await mountAtBottom([event(1, 'row 1', 'USER'), event(2, 'row 2', 'ASSIST')]);
  const { transcriptSpacing } = require('../src/components/chat/Chat') as typeof import('../src/components/chat/Chat');
  const Cell = lastFlatListProps.CellRendererComponent ?? 'View';
  render(<Cell cellKey="row" index={0} item={{}} style={{ flexDirection: 'column-reverse' }} testID="cell" />);
  expect(StyleSheet.flatten(screen.getByTestId('cell').props.style)).toEqual({ flexDirection: 'column-reverse', paddingTop: transcriptSpacing.gap });
  expect(StyleSheet.flatten(lastFlatListProps.contentContainerStyle).gap).toBe(0);
});

test('only a drag takes a touch from a button, not the move that an arrival makes', async () => {
  await mountAtBottom([event(1, 'row 1', 'USER'), event(2, 'row 2', 'ASSIST')]);
  // The props of before the drag. React Native asks at the first scroll event, which can come before the next render.
  const { disableScrollViewPanResponder, onScrollShouldSetResponderCapture, onScrollBeginDrag } = lastFlatListProps;
  expect(disableScrollViewPanResponder).toBe(true);
  expect(onScrollShouldSetResponderCapture()).toBe(false);
  await act(async () => {
    onScrollBeginDrag({ nativeEvent: { contentOffset: { y: 0 } } });
    expect(onScrollShouldSetResponderCapture()).toBe(true);
  });
});

test('older pages keep their reading anchor and only expose a reachable paging button', async () => {
  await mountAtBottom(Array.from({ length: 80 }, (_, i) => event(i + 1, `row ${i + 1}`, i % 2 ? 'USER' : 'ASSIST')));
  const page = () => screen.queryByLabelText(/^Load (?:[0-9]+ )?earlier messages$/);
  const move = async (y: number) => {
    await act(async () => lastFlatListProps.onScroll({ nativeEvent: {
      contentOffset: { y }, contentSize: { height: 1200 }, layoutMeasurement: { height: 600 },
    } }));
  };
  const padding = StyleSheet.flatten(lastFlatListProps.contentContainerStyle).paddingBottom;
  await move(600 - padding - 50);
  expect(page()).toBeNull();
  expect(lastFlatListProps.removeClippedSubviews).toBe(false);
  expect(listIsAnchored()).toBe(true);
  expect(lastFlatListProps.windowSize).toBe(21);
  await move(600 - padding - 33); // padding and the full button
  expect(page()).toBeNull();
  await move(600 - padding - 32);
  expect(page()).toBeTruthy();
  await move(600);
  expect(page()).toBeTruthy();
  const before = lastFlatListProps.data.map((item: any) => item.id);
  fireEvent.press(page()!);
  await settle();
  expect(lastFlatListProps.data.length).toBeGreaterThan(before.length);
  expect(lastFlatListProps.data.slice(0, before.length).map((item: any) => item.id)).toEqual(before);
  await act(async () => lastFlatListProps.onContentSizeChange(402, 3500));
  expect(page()).toBeNull();
  expect(listIsAnchored()).toBe(true);
  expect(scrolledToBottomCalls()).toHaveLength(0);
});

describe('paging near the oldest message', () => {
  const move = async (y: number) => act(async () => lastFlatListProps.onScroll({nativeEvent: {
    contentOffset: {y}, contentSize: {height: 2400}, layoutMeasurement: {height: 600},
  }}));
  const begin = (y: number) => act(() => {
    lastFlatListProps.onScrollBeginDrag({nativeEvent: {contentOffset: {y}}});
  });
  const count = () => lastFlatListProps.data.length;

  beforeEach(async () => {
    await mountAtBottom(Array.from({length: 140}, (_, i) => event(i + 1, 'Reading ' + i, i % 2 ? 'USER' : 'ASSIST')));
  });

  test('the manual button has room above it even after the list settles 156 points short', async () => {
    await move(1800 - 156);
    expect(StyleSheet.flatten(lastFlatListProps.contentContainerStyle).paddingBottom).toBeGreaterThanOrEqual(156);
    const before = count();
    fireEvent.press(screen.getByLabelText('Load 48 earlier messages'));
    await settle();
    expect(count()).toBe(before + 48);
  });

  test('passive layout, dragging away and scrolling far from the oldest message do not page', async () => {
    const before = count();
    await move(1700);
    begin(1700);
    await move(1650);
    await move(1200);
    await move(1490);
    await settle();
    expect(count()).toBe(before);
  });

  test('an incoming reply during a drag toward newer messages does not request older rows', async () => {
    await move(1700);
    begin(1700);
    await move(1650);
    const oldest = lastFlatListProps.data.at(-1).id;
    await act(async () => latestSocket().message({type: 'chat.event', event: event(141, 'Another reply')}));
    // Position maintenance adds the reply height to both content and offset.
    await act(async () => {
      lastFlatListProps.onContentSizeChange(360, 2500);
      lastFlatListProps.onScroll({nativeEvent: {
        contentOffset: {y: 1750}, contentSize: {height: 2500}, layoutMeasurement: {height: 600},
      }});
    });
    await settle();
    expect(lastFlatListProps.data[0].text).toBe('Another reply');
    expect(lastFlatListProps.data.at(-1).id).toBe(oldest);
  });

  test('drag momentum can enter the last half screen and another drag can load another page', async () => {
    const before = count();
    begin(1100);
    await move(1400);
    act(() => {
      lastFlatListProps.onScrollEndDrag({nativeEvent: {contentOffset: {y: 1400}, targetContentOffset: {y: 1700}}});
      lastFlatListProps.onMomentumScrollBegin();
    });
    await move(1520);
    await settle();
    expect(count()).toBe(before + 48);
    await move(1580);
    act(() => lastFlatListProps.onMomentumScrollEnd({nativeEvent: {contentOffset: {y: 1580}}}));
    await settle();
    expect(count()).toBe(before + 48);
    begin(1580);
    await move(1600);
    await settle();
    expect(count()).toBe(before + 96);
    expect(scrolledToBottomCalls()).toHaveLength(0);
  });
});

test('the inverted transcript is anchored only while the user is scrolled up', async () => {
  await mountAtBottom();

  // Pinned to the bottom: anchoring here is what cancels bottom-follow, because a new row
  // grows the content at its start and the list would hold the old rows still.
  expect(listIsAnchored()).toBe(false);

  await scrollTo(SCROLLED_UP_OFFSET);
  // Scrolled up: anchoring is what stops an incoming message yanking the viewport.
  expect(listIsAnchored()).toBe(true);
  expect(lastFlatListProps.maintainVisibleContentPosition).toMatchObject({ minIndexForVisible: 0 });

  await scrollTo(0);
  expect(listIsAnchored()).toBe(false);
});

test('a new message while pinned to the bottom scrolls to the bottom and shows no arrow', async () => {
  const socket = await mountAtBottom();

  expect(screen.queryByTestId('new-messages-pill')).toBeNull();

  await act(async () => {
    socket.message({ type: 'chat.event', event: event(4, 'arrives while pinned') });
  });
  await settle();

  expect(screen.getByText('arrives while pinned')).toBeTruthy();
  expect(scrolledToBottomCalls().length).toBeGreaterThan(0);
  expect(listIsAnchored()).toBe(false);
  // Contract point 2: the arrow is for a user who scrolled up, not for a followed message.
  expect(screen.queryByTestId('new-messages-pill')).toBeNull();
});

test('a new message while scrolled up neither scrolls nor unanchors the list', async () => {
  const socket = await mountAtBottom();
  await scrollTo(SCROLLED_UP_OFFSET);
  mockScrollToOffset.mockClear();

  await act(async () => {
    socket.message({ type: 'chat.event', event: event(4, 'arrives while scrolled up') });
  });
  await settle();

  // Contract point 4: no yank — no scroll issued, and the list stays anchored so the
  // native side holds the viewport still.
  expect(scrolledToBottomCalls()).toHaveLength(0);
  expect(listIsAnchored()).toBe(true);
  expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
});

// Native position maintenance captures its anchor child BEFORE mounting new children, so the
// prop must already be correct in the very commit that mounts an arriving row. That is why the
// production prop reads the synchronous `isAtBottomRef` and not the `isAtBottom` state, which
// trails it by a commit.
//
// This uses a USER-kind event deliberately. `shouldApplyLiveEventImmediately`
// (src/services/pentacleStream.ts) applies USER (and DRAFT/WORKING, and leading-edge bulk)
// frames to the external store IMMEDIATELY rather than through the batch-window timer, so in
// production the row can render on the sync lane before the scroll-driven state update commits.
//
// The scroll handlers run inside startTransition so their state update takes the transition
// lane, while the USER frame reaches the external store on the sync lane. That reproduces the
// production priority inversion — a sync-lane store render preempting the lower-priority scroll
// state update — which a plain batched act() hides by flushing both together.
//
// This test DISCRIMINATES: with the production ref-driven prop it passes; changing only the prop
// to the `isAtBottom` state fails it with unanchored new-row renders. Two earlier attempts at
// this regression did not discriminate (one used a burst-batched ASSIST frame, one omitted the
// transition lane), and the resulting claim that no Jest-tier test could discriminate was wrong
// — QA round 3 refuted it by building this arrangement.
test('a USER append on the sync lane mounts anchored even while the scroll update is still pending', async () => {
  const socket = await mountAtBottom();
  const newestBefore = lastFlatListProps.data[0]?.id ?? null;
  mockRenderLog = [];

  // One act: the scroll-up is demoted to the transition lane, then the message arrives and is
  // applied to the store immediately, rendering before the scroll state has committed.
  await act(async () => {
    React.startTransition(() => {
      lastFlatListProps.onScrollBeginDrag?.({ nativeEvent: { contentOffset: { y: SCROLLED_UP_OFFSET } } });
      lastFlatListProps.onScroll({ nativeEvent: { contentOffset: { y: SCROLLED_UP_OFFSET } } });
    });
    socket.message({ type: 'chat.event', event: event(4, 'arrives on the immediate lane', 'USER') });
  });
  await settle();

  expect(screen.getByText('arrives on the immediate lane')).toBeTruthy();
  // The arriving message really did become the newest row during the window under test.
  const arrivedId = lastFlatListProps.data[0]?.id ?? null;
  expect(arrivedId).not.toBe(newestBefore);
  const growthRenders = mockRenderLog.filter((entry) => entry.newestRowId === arrivedId);
  expect(growthRenders.length).toBeGreaterThan(0);
  // Every commit that carried the new row must already have been anchored, or the native side
  // captures no anchor and the append yanks the viewport the user just scrolled.
  expect(growthRenders.filter((entry) => !entry.anchored)).toHaveLength(0);
  expect(scrolledToBottomCalls()).toHaveLength(0);
});

test('sending scrolls to the bottom and unanchors the list even when scrolled up', async () => {
  await mountAtBottom();
  await scrollTo(SCROLLED_UP_OFFSET);
  expect(listIsAnchored()).toBe(true);
  mockScrollToOffset.mockClear();

  fireEvent.changeText(screen.getByTestId('composer-input'), 'my own message');
  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-send-button'));
  });
  await settle();

  // Contract point 3: sending always returns to the bottom, whatever the prior position —
  // and the list must be unanchored, or the optimistic row's insertion pushes it straight
  // back off the bottom.
  expect(scrolledToBottomCalls().length).toBeGreaterThan(0);
  expect(listIsAnchored()).toBe(false);
  expect(screen.queryByTestId('new-messages-pill')).toBeNull();
});


test('refocusing the same chat preserves the reading position through the next arrival', async () => {
  const rows = [event(1, 'Older note'), event(2, 'Long reply. '.repeat(160)), event(3, 'Latest note')];
  const socket = await mountAtBottom(rows);
  await scrollTo(SCROLLED_UP_OFFSET);
  expect(listIsAnchored()).toBe(true);
  expect(screen.getByTestId('new-messages-pill')).toBeTruthy();

  mockIsFocused = false;
  socket.rerenderScreen(<SessionScreen />);
  await settle();
  const remounted = screen.queryByTestId('transcript-list') === null;
  mockScrollToOffset.mockClear();
  mockIsFocused = true;
  socket.rerenderScreen(<SessionScreen />);
  await settle();
  expect(screen.getByTestId('transcript-list')).toBeTruthy();
  await list('onContentSizeChange', 390, 1500);
  if (remounted) {
    expect(mockScrollToOffset).toHaveBeenCalledWith(expect.objectContaining({ offset: SCROLLED_UP_OFFSET }));
    await list('onScroll', at(SCROLLED_UP_OFFSET));
    await wait(250);
  }
  expect(scrolledToBottomCalls()).toHaveLength(0);
  expect(listIsAnchored()).toBe(true);
  expect(screen.getByTestId('new-messages-pill')).toBeTruthy();

  mockScrollToOffset.mockClear();
  await act(async () => {
    const refocusedSocket = latestSocket();
    if (refocusedSocket.readyState !== MockWebSocket.OPEN) refocusedSocket.open();
    refocusedSocket.message({ type: 'chat.event', event: event(40, 'arrives after refocus') });
    const [read] = newestReads(refocusedSocket);
    refocusedSocket.message({ type: 'request_stream_events.ok', request_id: read.request_id, stream_id: STREAM_ID, complete: true,
      events: rows });
  });
  await settle();
  expect(screen.getByText('arrives after refocus')).toBeTruthy();
  expect(scrolledToBottomCalls()).toHaveLength(0);
  expect(listIsAnchored()).toBe(true);
  expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
});


// Tapping the composer must leave the transcript where the reader put it. The list is inverted
// and shrinks from the bottom when the keyboard opens, so it keeps its offset by itself.
test('focusing the composer and opening the keyboard while scrolled up keeps the reading position', async () => {
  const socket = await mountAtBottom();
  await scrollTo(SCROLLED_UP_OFFSET);
  await act(async () => {
    socket.message({ type: 'chat.event', event: event(4, 'arrives before the tap') });
  });
  await settle();
  expect(screen.getByTestId('new-messages-count')).toBeTruthy();
  mockScrollToOffset.mockClear();

  await focusComposerAndOpenKeyboard();

  expect(mockKeyboardListeners.some((entry) => entry.event === 'keyboardWillShow')).toBe(true);
  expect(mockScrollToOffset).not.toHaveBeenCalled();
  expect(listIsAnchored()).toBe(true);
  expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
  expect(screen.getByTestId('new-messages-count')).toBeTruthy();

  await act(async () => {
    socket.message({ type: 'chat.event', event: event(5, 'arrives with the keyboard open') });
  });
  await settle();

  expect(screen.getByText('arrives with the keyboard open')).toBeTruthy();
  expect(mockScrollToOffset).not.toHaveBeenCalled();
  expect(listIsAnchored()).toBe(true);
  expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
});

test('a returned message stays on its row without stealing focus or the reading position', async () => {
  const { TextInput } = require('react-native');
  const focusSpy = jest.spyOn(TextInput.prototype, 'focus');
  const socket = await mountAtBottom();

  // Send a message, then read older rows while the daemon hands the message back.
  fireEvent.changeText(screen.getByTestId('composer-input'), 'returned draft');
  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-send-button'));
  });
  await settle();
  expect(screen.getByTestId('composer-input').props.value).toBe('');
  await scrollTo(SCROLLED_UP_OFFSET);
  focusSpy.mockClear();
  await act(async () => {
    socket.message({
      type: 'chat.event',
      event: {
        ...event(4, 'returned draft', 'USER'),
        raw: { returned_to_prompt: true, user_delivery_state: 'returned_to_prompt' },
      },
    });
  });
  await settle();
  expect(screen.getByTestId('composer-input').props.value).toBe('');
  expect(screen.getAllByText('returned draft')).toHaveLength(1);
  expect(screen.getByLabelText('Retry sending')).toBeTruthy();
  expect(focusSpy).not.toHaveBeenCalled();
  mockScrollToOffset.mockClear();

  // Jest's TextInput.focus does not fire onFocus, so deliver the event the native input would.
  await focusComposerAndOpenKeyboard();

  expect(mockScrollToOffset).not.toHaveBeenCalled();
  expect(listIsAnchored()).toBe(true);
  focusSpy.mockRestore();
});

test('focusing the composer at the bottom keeps following the newest message without an arrow', async () => {
  const socket = await mountAtBottom();

  await focusComposerAndOpenKeyboard();

  expect(mockScrollToOffset).not.toHaveBeenCalled();
  expect(listIsAnchored()).toBe(false);
  expect(screen.queryByTestId('new-messages-pill')).toBeNull();

  await act(async () => {
    socket.message({ type: 'chat.event', event: event(4, 'arrives at the bottom with the keyboard open') });
  });
  await settle();

  expect(screen.getByText('arrives at the bottom with the keyboard open')).toBeTruthy();
  expect(scrolledToBottomCalls().length).toBeGreaterThan(0);
  expect(listIsAnchored()).toBe(false);
  expect(screen.queryByTestId('new-messages-pill')).toBeNull();
});

test('sending after focusing the composer while scrolled up still goes to the bottom', async () => {
  await mountAtBottom();
  await scrollTo(SCROLLED_UP_OFFSET);
  await focusComposerAndOpenKeyboard();
  expect(mockScrollToOffset).not.toHaveBeenCalled();

  fireEvent.changeText(screen.getByTestId('composer-input'), 'sent from up here');
  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-send-button'));
  });
  await settle();

  expect(scrolledToBottomCalls().length).toBeGreaterThan(0);
  expect(listIsAnchored()).toBe(false);
  expect(screen.queryByTestId('new-messages-pill')).toBeNull();
});

test('the arrow still goes to the bottom after focusing the composer while scrolled up', async () => {
  await mountAtBottom();
  await scrollTo(SCROLLED_UP_OFFSET);
  await focusComposerAndOpenKeyboard();
  expect(mockScrollToOffset).not.toHaveBeenCalled();
  expect(screen.getByTestId('new-messages-pill')).toBeTruthy();

  await act(async () => {
    fireEvent.press(screen.getByTestId('new-messages-pill'));
  });
  await settle();

  expect(scrolledToBottomCalls().length).toBeGreaterThan(0);
  expect(listIsAnchored()).toBe(false);
  expect(screen.queryByTestId('new-messages-pill')).toBeNull();
});

test('a zone change keeps the scrolled transcript, stream data and unsent draft in place', async () => {
  await mountAtBottom();
  fireEvent.changeText(screen.getByTestId('composer-input'), 'Keep this draft');
  await scrollTo(SCROLLED_UP_OFFSET);
  const stream = require('../src/services/pentacleStream');
  const snapshot = stream.getPentacleStreamState();
  const list = screen.getByTestId('transcript-list');
  const ids = () => lastFlatListProps.data.map((row: { id: string }) => row.id);
  const before = ids();
  const first = () => lastFlatListProps.data.find((row: { id: string }) => row.id === '1');
  mockScrollToOffset.mockClear();
  for (const zone of ['America/Chicago', 'America/Los_Angeles']) {
    withDeviceZone(zone, () => {
      act(refreshChatTimeZone);
      expect(first().timestampLabel).toBe(formatInZone(zone, event(1, '').timestamp,
        { hour: '2-digit', minute: '2-digit' }, 'toLocaleTimeString'));
      act(() => lastFlatListProps.onContentSizeChange());
      expect(listIsAnchored()).toBe(true);
      expect(screen.getByTestId('transcript-list')).toBe(list);
      expect(ids()).toEqual(before);
      expect(screen.getByTestId('composer-input').props.value).toBe('Keep this draft');
      // The normal render touch advances access metadata only.
      const current = stream.getPentacleStreamState();
      expect(current.sessions).toBe(snapshot.sessions);
      expect(current.eventBucketsByStream[STREAM_ID].events).toBe(snapshot.eventBucketsByStream[STREAM_ID].events);
      expect(current.eventBucketsByStream[STREAM_ID].contentVersion).toBe(snapshot.eventBucketsByStream[STREAM_ID].contentVersion);
    });
  }
  await settle();
  expect(mockScrollToOffset).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByTestId('composer-input'), '');
});

test.each(['user', 'burst'])('counts arrivals when reading above the latest agent reply (%s)', async mode => {
  const socket = await mountAtBottom();
  await scrollTo(SCROLLED_UP_OFFSET);
  const count = mode === 'user' ? 1 : 16;
  await act(async () => {
    for (let n = 4; n < 4 + count; n++) socket.message({type: 'chat.event',
      event: event(n, 'Arrival ' + n, mode === 'user' ? 'USER' : 'ASSIST')});
  });
  await settle();
  expect(lastFlatListProps.data[0].text).toBe('Arrival ' + (3 + count));
  expect(screen.getByTestId('new-messages-pill').props.accessibilityLabel)
    .toBe('Scroll to ' + count + ' new message' + (count === 1 ? '' : 's'));
});

describe('count of new messages while the read rows change', () => {
  const at = (seconds: number) => Date.parse('2026-07-23T12:00:00.000Z') + seconds * 1000;
  const take = (id: string, seconds: number, optimisticId?: string) => ({
    recordingId: id, streamId: STREAM_ID, createdAt: at(seconds), durationS: 2, state: 'waiting',
    manifest: optimisticId ? { dispatchIntent: { optimisticId } } : {},
  });
  const { voiceDelivery } = require('../src/services/voiceDelivery');
  const original = voiceDelivery.snapshot();
  let state: any;
  let notify: Set<() => void>;
  const setTakes = (...takes: any[]) => act(async () => {
    state = { ...original, takes };
    notify.forEach(listener => listener());
  });
  const send = (socket: MockWebSocket, ...events: PentacleEvent[]) => act(async () => {
    for (const item of events) socket.message({ type: 'chat.event', event: item });
  });
  const pill = () => screen.getByTestId('new-messages-pill').props.accessibilityLabel;
  const ids = () => lastFlatListProps.data.map((row: { id: string }) => row.id);
  const echo = (seq: number, optimistic_id: string) => ({ ...event(seq, 'Spoken words', 'USER'), optimistic_id }) as PentacleEvent;

  beforeEach(() => {
    notify = new Set();
    state = { ...original, takes: [] };
    jest.spyOn(voiceDelivery, 'snapshot').mockImplementation(() => state);
    jest.spyOn(voiceDelivery, 'subscribe').mockImplementation(((listener: () => void) => {
      notify.add(listener);
      return () => { notify.delete(listener); };
    }) as any);
  });
  afterEach(() => { jest.restoreAllMocks(); });

  test.each([false, true])('a read recording replaced by its confirmed copy stays read (arrival %s)', async arrival => {
    const socket = await mountAtBottom();
    await setTakes(take('recording', 4, 'spoken'));
    await settle();
    expect(ids()).toEqual(['voice:recording', '3', '2', '1']);
    await scrollTo(SCROLLED_UP_OFFSET);
    await act(async () => {
      socket.message({ type: 'chat.event', event: echo(5, 'spoken') });
      if (arrival) socket.message({ type: 'chat.event', event: event(6, 'Arrival') });
    });
    await settle();
    await setTakes();
    await settle();
    expect(ids()).toEqual([...(arrival ? ['6'] : []), 'voice:recording', '3', '2', '1']);
    expect(pill()).toBe(arrival ? 'Scroll to 1 new message' : 'Scroll to latest messages');
    expect(lastFlatListProps.data[arrival ? 1 : 0]).toMatchObject({optimisticId: 'spoken', text: 'Spoken words'});
  });

  test.each(['voice', 'typed'])('a read input confirmed above an unread reply does not hide the reply (%s)', async input => {
    const socket = await mountAtBottom();
    if (input === 'typed') {
      jest.setSystemTime(at(4));
      fireEvent.changeText(screen.getByTestId('composer-input'), 'Typed words');
      await act(async () => { fireEvent.press(screen.getByTestId('composer-send-button')); });
    } else await setTakes(take('recording', 4, 'spoken'));
    await settle();
    const pending = ids()[0], request = input === 'typed' ? pending : 'spoken';
    if (input === 'voice') expect(pending).toBe('voice:recording');
    await scrollTo(SCROLLED_UP_OFFSET);
    await send(socket, event(5, 'Unread reply'));
    await settle();
    expect(ids().slice(0, 3)).toEqual(['5', pending, '3']);
    expect(pill()).toBe('Scroll to 1 new message');
    await send(socket, { ...echo(6, request), text: input === 'typed' ? 'Typed words' : 'Spoken words' });
    await setTakes();
    await settle();
    expect(ids().slice(0, 3)).toEqual([pending, '5', '3']);
    expect(pill()).toBe('Scroll to 1 new message');
    if (input === 'voice') expect(lastFlatListProps.data[0]).toMatchObject({optimisticId: 'spoken', text: 'Spoken words'});
    await send(socket, event(7, 'Second unread reply'));
    await settle();
    expect(pill()).toBe('Scroll to 2 new messages');
  });

  test('a read input confirmed above an unread reply keeps it counted with no other read row', async () => {
    await setTakes(take('recording', 4, 'spoken'));
    const socket = await mountAtBottom([]);
    await scrollTo(SCROLLED_UP_OFFSET);
    await send(socket, event(5, 'Unread reply'), echo(6, 'spoken'));
    await setTakes();
    await settle();
    expect(ids()).toEqual(['voice:recording', '5']);
    expect(pill()).toBe('Scroll to 1 new message');
    expect(lastFlatListProps.data[0]).toMatchObject({optimisticId: 'spoken', text: 'Spoken words'});
  });

  test('a removed newest read row leaves the rows below it read', async () => {
    const socket = await mountAtBottom();
    await setTakes(take('recording', 4));
    await settle();
    await scrollTo(SCROLLED_UP_OFFSET);
    await setTakes();
    await settle();
    expect(ids()).toEqual(['3', '2', '1']);
    expect(pill()).toBe('Scroll to latest messages');
    await send(socket, event(6, 'Arrival'));
    await settle();
    expect(pill()).toBe('Scroll to 1 new message');
  });

  test('only later rows count once every read row is gone', async () => {
    await setTakes(take('first', 10), take('second', 11));
    const socket = await mountAtBottom([]);
    await settle();
    await scrollTo(SCROLLED_UP_OFFSET);
    await setTakes();
    await send(socket, event(5, 'Earlier reply'));
    await settle();
    expect(ids()).toEqual(['5']);
    expect(pill()).toBe('Scroll to latest messages');
    await send(socket, event(12, 'Later reply'));
    await settle();
    expect(ids()).toEqual(['12', '5']);
    expect(pill()).toBe('Scroll to 1 new message');
  });
});

let mockOpenGallery: {openingId: string} | null;
jest.mock('../src/components/ImageViewerModal', () => ({
  ImageViewerModal: ({gallery}: {gallery: typeof mockOpenGallery}) => { mockOpenGallery = gallery; return null; },
}));
test('an open gallery outlives its photo scrolling out of the loaded window', async () => {
  const socket = await mountAtBottom();
  await act(async () => socket.message({type:'chat.event', event:{...event(4, 'A photo', 'USER'),
    attachments:[{mime:'image/jpeg', width:100, height:100, key:'a'.repeat(64), uri:'data:image/jpeg;base64,abcd'}]}}));
  await settle();
  fireEvent.press(screen.getByTestId('message-image-0'));
  await settle();
  const opened = mockOpenGallery?.openingId;
  expect(opened).toBeTruthy();
  await act(async () => {
    for (let n = 5; n <= 20; n++) socket.message({type:'chat.event', event:event(n, 'Reply ' + n)});
  });
  await settle();
  expect(lastFlatListProps.data[0].text).toBe('Reply 20');
  expect(lastFlatListProps.data.some((row: {text:string}) => row.text === 'A photo')).toBe(false);
  expect(mockOpenGallery?.openingId).toBe(opened);
});

// A drag owns the list from its first touch. Each automatic scroll to the bottom checks a gesture
// flag set synchronously in onScrollBeginDrag, at the moment it fires. Before the first onScroll
// the at-bottom ref still reads true, which is the window these tests hold open. The cold-start
// follow-up and the history backfill frame carry the same check but are not reached here: this
// harness cancels the cold-start frame when the effect re-runs, and never answers the mount fetch.
// The backfill frame's decision is covered in sessionScreenScroll.test.ts.
describe('a drag is never pulled back to the bottom', () => {
  const drag = (phase: 'onScrollBeginDrag' | 'onScrollEndDrag' | 'onMomentumScrollBegin' | 'onMomentumScrollEnd', y = 0) =>
    lastFlatListProps[phase]?.({ nativeEvent: { contentOffset: { y } } });
  const grow = () => lastFlatListProps.onContentSizeChange(390, 2000);
  // An arriving row goes through the planned scroll, which a size change alone never reaches.
  const append = async (socket: MockWebSocket, seq: number) => {
    await act(async () => { socket.message({ type: 'chat.event', event: event(seq, `arrives as row ${seq}`) }); });
    await settle();
    expect(screen.getByText(`arrives as row ${seq}`)).toBeTruthy();
  };

  test('a size change during a drag does not scroll, and the drag end decides from its offset', async () => {
    await mountAtBottom();
    await act(async () => { drag('onScrollBeginDrag'); });
    await act(async () => { grow(); });
    expect(scrolledToBottomCalls()).toHaveLength(0);
    // No momentum: the drag end alone settles the position.
    await act(async () => { drag('onScrollEndDrag', SCROLLED_UP_OFFSET); });
    await act(async () => { grow(); });
    await settle();
    expect(scrolledToBottomCalls()).toHaveLength(0);
    expect(listIsAnchored()).toBe(true);
    expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
  });

  test('momentum that starts just after the drag ends still holds the list', async () => {
    await mountAtBottom();
    await act(async () => { drag('onScrollBeginDrag'); drag('onScrollEndDrag', 1); });
    await act(async () => { drag('onMomentumScrollBegin', 1); });
    await act(async () => { grow(); });
    expect(scrolledToBottomCalls()).toHaveLength(0);
    // Momentum ending back at the bottom hands the list back to bottom-follow.
    await act(async () => { drag('onMomentumScrollEnd', 0); });
    await act(async () => { grow(); });
    expect(scrolledToBottomCalls()).toHaveLength(1);
  });

  test.each([false, true])('momentum stops past the newest reply without an end event, finger down: %s', async touching => {
    const socket = await mountAtBottom();
    await list('onScrollBeginDrag', at(420));
    await list('onScrollEndDrag', at(140));
    await list('onMomentumScrollBegin', at(140));
    await list('onScroll', at(-220));
    if (touching) await list('onTouchStart', { nativeEvent: { touches: [{}] } });
    await settle();
    if (touching) {
      expect(scrolledToBottomCalls()).toHaveLength(0);
      await list('onTouchEnd', { nativeEvent: { touches: [] } });
      await settle();
    }
    expect(scrolledToBottomCalls()).toEqual([[{ offset: 0, animated: false }]]);
    mockScrollToOffset.mockClear();
    await append(socket, 4);
    expect(scrolledToBottomCalls().length).toBeGreaterThan(0);
  });

  test('a drag that ends at the bottom without momentum resumes following', async () => {
    await mountAtBottom();
    await act(async () => { drag('onScrollBeginDrag'); drag('onScrollEndDrag', 0); });
    await act(async () => { grow(); });
    expect(scrolledToBottomCalls()).toHaveLength(1);
  });

  test.each(['touch', 'handoff', 'second finger'])('a resize does not interrupt the start of a swipe during %s', async phase => {
    await mountAtBottom();
    await list('onTouchStart', { nativeEvent: { touches: phase === 'second finger' ? [{}, {}] : [{}] } });
    if (phase === 'second finger') {
      await list('onScrollBeginDrag', at(0));
      await list('onTouchEnd', { nativeEvent: { touches: [{}] } });
      await list('onScrollEndDrag', at(1));
      await wait(180);
    } else if (phase === 'handoff') {
      await list('onScrollBeginDrag', at(0));
      await list('onScrollEndDrag', { nativeEvent: {
        contentOffset: { y: 1 }, velocity: { y: 3 }, targetContentOffset: { y: 480 },
      } });
    }
    await list('onContentSizeChange', 390, 2000);
    if (phase === 'handoff') await list('onMomentumScrollBegin', at(1));
    else await list('onScrollBeginDrag', at(0));
    await list('onScroll', at(480));
    await list(phase === 'handoff' ? 'onMomentumScrollEnd' : 'onScrollEndDrag', at(480));
    await list('onTouchEnd', { nativeEvent: { touches: [] } });
    expect(scrolledToBottomCalls()).toHaveLength(0);
    expect(listIsAnchored()).toBe(true);
  });

  test('a growth frame queued before the drag does not fire into it', async () => {
    const socket = await mountAtBottom();
    await act(async () => {
      socket.message({ type: 'chat.event', event: event(4, 'arrives as the drag starts', 'USER') });
    });
    expect(screen.getByText('arrives as the drag starts')).toBeTruthy();
    // The frame runs before the drag's state update commits.
    await act(async () => { drag('onScrollBeginDrag'); jest.advanceTimersByTime(20); });
    expect(scrolledToBottomCalls()).toHaveLength(0);
  });

  test('blur releases a drag that never ended', async () => {
    const socket = await mountAtBottom();
    await act(async () => { drag('onScrollBeginDrag'); });
    mockIsFocused = false;
    socket.rerenderScreen(<SessionScreen />);
    await settle();
    mockIsFocused = true;
    socket.rerenderScreen(<SessionScreen />);
    await settle();
    // This harness closes the socket while nothing is focused; the row arrives on the new connection.
    const next = latestSocket();
    if (next !== socket) {
      await act(async () => {
        next.open();
        next.message({ type: 'snapshot', sessions: [session()], events: [event(1, 'seed one'), event(2, 'seed two'), event(3, 'seed three')] });
      });
      await settle();
    }
    mockScrollToOffset.mockClear();
    await act(async () => { grow(); });
    expect(scrolledToBottomCalls()).toHaveLength(1);
    mockScrollToOffset.mockClear();
    await append(next, 4);
    expect(scrolledToBottomCalls().length).toBeGreaterThan(0);
  });

  test('a change of chat releases a drag that never ended', async () => {
    const socket = await mountAtBottom();
    await act(async () => { drag('onScrollBeginDrag'); });
    mockParams = { streamId: encodeURIComponent(STREAM_ID + ':other') };
    socket.rerenderScreen(<SessionScreen />);
    await settle();
    mockParams = { streamId: encodeURIComponent(STREAM_ID) };
    socket.rerenderScreen(<SessionScreen />);
    await settle();
    mockScrollToOffset.mockClear();
    await act(async () => { grow(); });
    expect(scrolledToBottomCalls()).toHaveLength(1);
    mockScrollToOffset.mockClear();
    await append(socket, 4);
    expect(scrolledToBottomCalls().length).toBeGreaterThan(0);
  });

  // Only the listeners this screen adds from now on; the stream's own was added when it loaded.
  const listenAppState = () => {
    const { AppState } = require('react-native');
    const before = AppState.addEventListener.mock.calls.length;
    return (next: string) => AppState.addEventListener.mock.calls.slice(before)
      .forEach(([name, listener]: [string, (state: string) => void]) => { if (name === 'change') listener(next); });
  };

  test('the app going to the background releases a drag that never ended', async () => {
    const appState = listenAppState();
    const socket = await mountAtBottom();
    await act(async () => { drag('onScrollBeginDrag'); });
    await act(async () => { appState('background'); });
    await act(async () => { appState('active'); });
    await settle();
    mockScrollToOffset.mockClear();
    await append(socket, 4);
    expect(scrolledToBottomCalls().length).toBeGreaterThan(0);
  });

  test('an overlay that makes the app inactive during a drag does not release it', async () => {
    const appState = listenAppState();
    const socket = await mountAtBottom();
    await act(async () => { drag('onScrollBeginDrag'); });
    await act(async () => { appState('inactive'); });
    await act(async () => { appState('active'); });
    mockScrollToOffset.mockClear();
    // The same drag goes on; a row arrives before it reports its final offset.
    await append(socket, 4);
    expect(scrolledToBottomCalls()).toHaveLength(0);
  });

  test('the jump button still scrolls during a drag and resumes following', async () => {
    const socket = await mountAtBottom();
    await act(async () => {
      drag('onScrollBeginDrag');
      lastFlatListProps.onScroll({ nativeEvent: { contentOffset: { y: SCROLLED_UP_OFFSET } } });
    });
    mockScrollToOffset.mockClear();
    await act(async () => { fireEvent.press(screen.getByTestId('new-messages-pill')); });
    expect(scrolledToBottomCalls()).toHaveLength(1);
    await act(async () => { grow(); });
    expect(scrolledToBottomCalls()).toHaveLength(2);
    mockScrollToOffset.mockClear();
    await append(socket, 4);
    expect(scrolledToBottomCalls().length).toBeGreaterThan(0);
  });
});

// A caption stands on its row until a read says otherwise. A thread closed to the account, or a failed read of the
// thread list, takes all captions away at once: every row that had one loses height, and the list can then report the
// newest message's position by itself. That must not start following. What does: the reader's own scroll, a tap on the
// arrow, a message sent, opening the chat, a bubble that lands there, a return from a link or a source, and the end of
// any scroll the app commands.
describe('only the reader starts following the newest message', () => {
  type Frame = Record<string, any>;
  const HOME = 'home:assistant';
  const FAR_ABOVE_OFFSET = 2380;
  const wire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
  const closing = 'thr-' + 'a'.repeat(32), staying = 'thr-' + 'b'.repeat(32);
  const home = session({ stream_id: HOME, host: 'home', provider: 'composite', session_name: 'assistant', session_kind: 'assistant_composite',
    session_generation: 'fixture-generation', bootstrap_state: 'ready' } as Partial<PentacleSessionSummary>);
  const row = (seq: number, text: string, extra: Frame = {}): Frame => ({ ...event(seq, text, 'USER'), host: 'home', provider: 'composite',
    session_id: HOME, session_name: 'assistant', stream_id: HOME, session_generation: 'fixture-generation', message_id: 'input-' + seq,
    raw: { assistant_composite: true }, ...extra });
  const captioned = (thread_origin: Frame) => ({ raw: { assistant_composite: true, thread_origin } });
  const rows = [
    row(1, 'First question', captioned({ direction: 'for', thread_ids: [closing] })),
    row(2, 'First answer', { kind: 'ASSIST_TEXT', publish_kind: 'prose', message_id: 'publication:2', ...captioned({ direction: 'from', thread_id: closing }) }),
    row(3, 'Second question', captioned({ direction: 'for', thread_ids: [staying] })),
  ];
  const thread = (id: string) => ({ thread_id: id, canonical_thread_id: id, title: id === closing ? 'Trail notes' : 'Bridge notes',
    filing: { ...wire.show.filing, mark: id } });
  let service: { open: string[]; listFails: boolean; historyAnswers: boolean };
  let answered: Set<string>;
  function reply(frame: Frame): Frame | undefined {
    switch (frame.type) {
      case 'request_stream_events': return service.historyAnswers && frame.stream_id === HOME ? { type: 'request_stream_events.ok', stream_id: HOME,
        session_generation: 'fixture-generation', complete: true, events: rows.filter((held) => held.daemon_seq < (frame.before_daemon_seq ?? Infinity)) } : undefined;
      case 'thread_ledger.thread.list': return service.listFails ? { type: 'thread_ledger.thread.list.error', error_code: 'internal_error' }
        : { ...wire.list, threads: service.open.map((id) => ({ ...wire.list.threads[0], ...thread(id) })) };
      case 'thread_ledger.thread.show': return service.open.includes(frame.thread_id) ? { ...wire.show, ...thread(frame.thread_id) }
        : { type: 'thread_ledger.thread.show.error', error_code: 'thread_not_found' };
    }
  }
  /** Answers the reads that are out, and those the answers lead to. */
  async function serve(socket: MockWebSocket) {
    for (let round = 0; round < 6; round += 1) {
      for (const frame of socket.sent.map((raw) => JSON.parse(raw) as Frame)) {
        const answer = !answered.has(frame.request_id) && reply(frame);
        if (!answer) continue;
        answered.add(frame.request_id);
        await act(async () => { socket.message({ ...answer, request_id: frame.request_id }); });
      }
      await settle();
    }
  }
  const captions = () => screen.queryAllByTestId(/^thread-(origin|named-answer)-/);
  async function mountFrontDesk() {
    mockParams = { streamId: encodeURIComponent(HOME) };
    render(<SessionScreen />);
    act(() => { jest.advanceTimersByTime(0); });
    const socket = latestSocket();
    await act(async () => {
      socket.open();
      socket.message({ type: 'snapshot', sessions: [home], events: [] });
    });
    await settle();
    await serve(socket);
    expect(captions()).toHaveLength(3);
    return socket;
  }
  const arrow = () => screen.queryByTestId('new-messages-pill');
  /** What the list reports by itself when its rows lose height: no touch, no drag. */
  async function rowsLoseHeight() {
    await list('onScroll', at(0));
    await list('onContentSizeChange', 390, 1300);
    await settle();
  }
  async function expectFollowing() {
    expect(arrow()).toBeNull();
    expect(listIsAnchored()).toBe(false);
    mockScrollToOffset.mockClear();
    await list('onContentSizeChange', 390, 2000);
    expect(scrolledToBottomCalls()).toHaveLength(1);
  }
  function expectReading() {
    expect(scrolledToBottomCalls()).toHaveLength(0);
    expect(arrow()).toBeTruthy();
    expect(listIsAnchored()).toBe(true);
  }

  beforeEach(() => {
    service = { open: [closing, staying], listFails: false, historyAnswers: true };
    answered = new Set();
  });
  afterEach(() => { require('../src/services/pentacleStream').setPentacleAuthToken(null); });

  test.each([
    ['a thread is closed to the account', () => { service.open = [staying]; }],
    ['the thread list cannot be read', () => { service.listFails = true; }],
  ] as [string, () => void][])('captions go because %s, and the reader stays far above', async (_, change) => {
    const socket = await mountFrontDesk();
    await scrollTo(FAR_ABOVE_OFFSET);
    mockScrollToOffset.mockClear();
    change();
    service.historyAnswers = false;
    await act(async () => { socket.message({ type: 'assistant.thread_origins.changed', stream_id: HOME }); });
    await serve(socket);
    // Not only the closed thread's captions: all of them.
    expect(captions()).toHaveLength(0);
    await rowsLoseHeight();
    expectReading();
    await act(async () => { socket.message({ type: 'chat.event', event: row(4, 'Arrives while reading') }); });
    await settle();
    expect(screen.getByText('Arrives while reading')).toBeTruthy();
    expectReading();
  });

  test('a touch that stops the way to the newest message leaves the reader there', async () => {
    await mountAtBottom();
    await scrollTo(FAR_ABOVE_OFFSET);
    await act(async () => { fireEvent.press(arrow()!); });
    await list('onScroll', at(900));
    await list('onTouchStart', {});
    await list('onTouchEnd', { nativeEvent: { touches: [] } });
    mockScrollToOffset.mockClear();
    await rowsLoseHeight();
    expectReading();
  });

  test.each(['touch before first frame', 'timeout after partial travel'])('an interrupted arrow expires on %s', async mode => {
    await mountAtBottom();
    await scrollTo(FAR_ABOVE_OFFSET);
    await act(async () => { fireEvent.press(arrow()!); });
    expect(scrolledToBottomCalls().length).toBeGreaterThan(0);
    mockScrollToOffset.mockClear();
    if (mode === 'touch before first frame') {
      await list('onTouchStart', {});
      await list('onTouchEnd', { nativeEvent: { touches: [] } });
    } else {
      await list('onScroll', at(900));
      await wait(2100);
    }
    await rowsLoseHeight();
    expectReading();
  });

  test('settling a bubble at a passive zero leaves a reader anchored', async () => {
    await mountAtBottom();
    await scrollTo(SCROLLED_UP_OFFSET);
    await act(async () => { mockSummaryScroll!.pause(); });
    await list('onScroll', at(0));
    await act(async () => { mockSummaryScroll!.shift(0); });
    await list('onContentSizeChange', 390, 1300);
    expectReading();
  });

  test('a new drag supersedes a pending spacer correction', async () => {
    await mountAtBottom();
    await scrollTo(SCROLLED_UP_OFFSET);
    await list('onLayout', { nativeEvent: { layout: { height: 640 } } });
    await list('onContentSizeChange', 390, 1300);
    await act(async () => {
      mockSummaryScroll!.pause();
      mockSummaryScroll!.shift(300);
    });
    // The 780 target needs 120 more points of room. Before those arrive the reader moves.
    expect(mockScrollToOffset).not.toHaveBeenCalled();
    await scrollTo(600);
    await list('onContentSizeChange', 390, 1420);
    expect(mockScrollToOffset).not.toHaveBeenCalled();
    expectReading();
  });

  test('a shorter summary of my message waits while I read above it, then shows the latest revision', async () => {
    const words = 'Long original note. '.repeat(90).trim();
    const socket = await mountAtBottom([
      event(1, 'Older note'),
      { ...event(2, words, 'USER'), raw: { request_id: 'note-2' } },
      event(3, 'Later reply'),
    ]);
    expect(screen.getByText(words)).toBeTruthy();
    await scrollTo(SCROLLED_UP_OFFSET);
    const index = lastFlatListProps.data.findIndex((row: any) => row.text === 'Older note');
    expect(index).toBeGreaterThan(0);
    const item = lastFlatListProps.data[index];
    act(() => {
      for (const pair of lastFlatListProps.viewabilityConfigCallbackPairs) {
        pair.onViewableItemsChanged({ viewableItems: [{ item, index, isViewable: true }], changed: [] });
      }
    });
    for (const revision of [1, 2]) {
      await act(async () => { socket.message({ type: 'message.summary', stream_id: STREAM_ID,
        message_id: 'note-2', summary: { text: 'Short version ' + revision, revision } }); });
      await settle();
      const state = require('../src/services/pentacleStream').getPentacleStreamState();
      expect(state.messageSummaries[STREAM_ID]['note-2'].revision).toBe(revision);
      expect(screen.queryByText(/^Short version /)).toBeNull();
      expect(screen.getByText(words)).toBeTruthy();
      expectReading();
    }
    await act(async () => { fireEvent.press(arrow()!); });
    await list('onScroll', at(0));
    await settle();
    expect(screen.getByText('Short version 2')).toBeTruthy();
    expect(screen.queryByText('Short version 1')).toBeNull();
    await expectFollowing();
  });

  // Its rows get shorter and the list goes back to the newest message by itself, before the bubble says where it landed.
  test('a bubble that closes at the newest message of a short chat leaves no arrow', async () => {
    await mountAtBottom();
    await act(async () => { mockSummaryScroll!.pause(); });
    await list('onScroll', at(0));
    await act(async () => { mockSummaryScroll!.shift(0); });
    await expectFollowing();
  });

  // The last position on the way does not follow yet, the end of the way does. Back returns to that end.
  test('the reader taps the status bar, opens a source and goes back, and the chat follows', async () => {
    const source = { happened_at: '2026-07-23T12:00:01.000Z', subject_id: 'message-1', subject_kind: 'operator_message', subject_stream: STREAM_ID };
    const navigation: import('../src/components/threads/threadSourceNavigation').ThreadSourceNavigation = { navigator: { current: null }, records: [], scope: {} };
    const { SessionScreen: Conversation } = require('../src/components/chat/Chat');
    SessionScreen = () => <Conversation streamId={STREAM_ID} sourceNavigation={navigation} />;
    await mountAtBottom();
    await scrollTo(FAR_ABOVE_OFFSET);
    await list('onScroll', at(900));
    await list('onScroll', at(0));
    await act(async () => { lastFlatListProps.onScrollToTop?.(at(0)); });
    await act(async () => {
      const shown = navigation.navigator.current!.jumpSource!(source, { ...source, entry_kind: 'message', author: 'operator',
        opening_words: 'seed one', detail: '', source_missing: false, pointer: {}, full_text: true, text: 'seed one' });
      jest.advanceTimersByTime(60);
      expect(await shown).toBe(true);
    });
    expect(arrow()).toBeTruthy();
    await act(async () => { navigation.navigator.current!.restore(); });
    await expectFollowing();
  });

  test('a chat that opens follows while its captions come', async () => {
    await mountFrontDesk();
    await expectFollowing();
  });

  test.each([
    ['the reader drags to the newest message', async () => {
      await list('onScrollBeginDrag', at(900));
      await list('onScroll', at(0));
      await list('onScrollEndDrag', at(0));
    }],
    ['a drag runs out at the newest message', async () => {
      await list('onScrollBeginDrag', at(900));
      await list('onScrollEndDrag', at(600));
      await list('onMomentumScrollBegin', at(600));
      await list('onScroll', at(0));
      await list('onMomentumScrollEnd', at(0));
    }],
    ['the reader taps the arrow', async () => {
      await act(async () => { fireEvent.press(arrow()!); });
      await list('onScroll', at(900));
      await list('onScroll', at(0));
    }],
    ['the reader sends a message', async () => {
      fireEvent.changeText(screen.getByTestId('composer-input'), 'my own message');
      await act(async () => { fireEvent.press(screen.getByTestId('composer-send-button')); });
      await settle();
      await list('onScroll', at(900));
      await list('onScroll', at(0));
    }],
    ['the reader taps the status bar', async () => {
      await list('onScroll', at(900));
      await list('onScroll', at(0));
      await act(async () => { lastFlatListProps.onScrollToTop?.(at(0)); });
    }],
  ] as [string, () => Promise<void>][])('%s, and the chat follows again', async (_, arrive) => {
    await mountAtBottom();
    await scrollTo(FAR_ABOVE_OFFSET);
    expect(arrow()).toBeTruthy();
    await arrive();
    await expectFollowing();
  });
});

const at = (y: number) => ({ nativeEvent: { contentOffset: { y } } });
const list = (name: string, ...args: unknown[]) => act(async () => { lastFlatListProps[name](...args); });
const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
const newestReads = (socket: MockWebSocket) => socket.sent.map((raw) => JSON.parse(raw))
  .filter((frame) => frame.type === 'request_stream_events' && frame.before_daemon_seq === undefined && frame.limit === 300);
// Rows 101 to 400 came while the chat held rows 1 to 3.
const answer = (socket: MockWebSocket, read: any) => act(async () => {
  socket.message({ type: 'request_stream_events.ok', request_id: read.request_id, stream_id: STREAM_ID, complete: true,
    events: Array.from({ length: 300 }, (_, i) => event(101 + i, `missed row ${101 + i}`)) });
});
const heldRows = () => require('../src/services/pentacleStream').getPentacleStreamState().events.length;
const chatOf = () => session({ last_event_at: '2026-07-23T12:00:03.000Z' });

/** The connection ends and the phone tries a new one. */
async function lost(socket: MockWebSocket) {
  await act(async () => { socket.close(); });
  for (let ms = 0; ms < 10_000 && latestSocket() === socket; ms += 100) await wait(100);
  expect(latestSocket()).not.toBe(socket);
  return latestSocket();
}
async function back(socket: MockWebSocket, extra: Partial<PentacleSessionSummary> = {}) {
  await act(async () => { socket.open(); socket.message({ type: 'snapshot', sessions: [{ ...chatOf(), ...extra }], events: [] }); });
  await settle();
}

// Every way to read older rows keeps them while an answer after a drop would take them out.
describe('a cut waits for the reader', () => {
  /** A drop and the answer that no longer joins; the chat was on screen all the time. */
  async function dropped(socket: MockWebSocket) {
    const next = await lost(socket);
    await back(next);
    expect(newestReads(next)).toHaveLength(1);
    await answer(next, newestReads(next)[0]);
    await settle();
    return next;
  }
  const expectKept = (socket: MockWebSocket) => {
    expect(heldRows()).toBe(3);
    expect(screen.getByText('seed one')).toBeTruthy();
    expect(newestReads(socket)).toHaveLength(1);
  };
  /** The reader has gone: one read, and its answer is the cut. */
  async function expectCut(socket: MockWebSocket) {
    expect(newestReads(socket)).toHaveLength(2);
    await answer(socket, newestReads(socket)[1]);
    await settle();
    expect(heldRows()).toBe(300);
    expect(screen.queryByText('seed one')).toBeNull();
    await wait(5000);
    expect(newestReads(socket)).toHaveLength(2);
  }

  test('nobody reads older rows: the cut comes with the first answer', async () => {
    const socket = await dropped(await mountAtBottom());
    expect(heldRows()).toBe(300);
    expect(newestReads(socket)).toHaveLength(1);
  });

  test.each([
    ['the view stands above the newest message', () => scrollTo(SCROLLED_UP_OFFSET), async () => { await scrollTo(0); await wait(150); }],
    ['a finger rests on the list', () => list('onTouchStart', {}), () => list('onTouchEnd', { nativeEvent: { touches: [] } })],
    ['a touch is cancelled', () => list('onTouchStart', {}), () => list('onTouchCancel', {})],
    ['a drag ends without a run-out', () => list('onScrollBeginDrag', at(0)), async () => { await list('onScrollEndDrag', at(0)); await wait(150); }],
    ['a drag runs out', async () => { await list('onScrollBeginDrag', at(0)); await list('onScrollEndDrag', at(1)); await list('onMomentumScrollBegin', at(1)); },
      () => list('onMomentumScrollEnd', at(0))],
  ] as [string, () => Promise<void>, () => Promise<void>][])('%s', async (_, begin, end) => {
    const first = await mountAtBottom();
    await begin();
    const socket = await dropped(first);
    mockScrollToOffset.mockClear();
    await wait(16_000);
    expectKept(socket);
    // What the reader looks at has not moved either.
    expect(mockScrollToOffset).not.toHaveBeenCalled();
    await end();
    await expectCut(socket);
  });

  test('an unmatched drag end cannot release a pending cut after a passive clamp', async () => {
    const first = await mountAtBottom();
    await scrollTo(SCROLLED_UP_OFFSET);
    const socket = await dropped(first);
    expectKept(socket);
    await list('onScroll', at(0));
    await list('onScrollEndDrag', at(-1));
    await wait(300);
    expectKept(socket);
    expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
    await scrollTo(0);
    await wait(150);
    await expectCut(socket);
  });

  test('a jump to the newest message holds until the view is there', async () => {
    const first = await mountAtBottom();
    await scrollTo(SCROLLED_UP_OFFSET);
    const socket = await dropped(first);
    await act(async () => { fireEvent.press(screen.getByTestId('new-messages-pill')); });
    await wait(500);
    expectKept(socket);
    await list('onScroll', at(200));
    expectKept(socket);
    await list('onScroll', at(1));
    await expectCut(socket);
  });

  test('a touch in a finger pair that lifts one finger still holds', async () => {
    const first = await mountAtBottom();
    await list('onTouchStart', {});
    const socket = await dropped(first);
    await list('onTouchEnd', { nativeEvent: { touches: [{}] } });
    expectKept(socket);
    await list('onTouchEnd', { nativeEvent: { touches: [] } });
    await expectCut(socket);
  });

  test('two readers: the view and another one, whichever leaves last', async () => {
    const first = await mountAtBottom();
    const leave = require('../src/services/pentacleStream').holdPentacleChatRows(STREAM_ID);
    await scrollTo(SCROLLED_UP_OFFSET);
    const socket = await dropped(first);
    await scrollTo(0);
    await wait(1000);
    expectKept(socket);
    await act(async () => { leave(); });
    await expectCut(socket);
  });

  test('the app going away and coming back does not end the hold of a view that stands above', async () => {
    const { AppState } = require('react-native');
    const before = AppState.addEventListener.mock.calls.length;
    const first = await mountAtBottom();
    await scrollTo(SCROLLED_UP_OFFSET);
    const socket = await dropped(first);
    for (const next of ['background', 'active']) await act(async () => {
      AppState.addEventListener.mock.calls.slice(before)
        .forEach(([name, listener]: [string, (state: string) => void]) => { if (name === 'change') listener(next); });
    });
    await settle();
    expectKept(socket);
    await scrollTo(0);
    await wait(150);
    await expectCut(socket);
  });

  test('a reader who scrolls up and down again and again has one newest read out at a time', async () => {
    const first = await mountAtBottom();
    await scrollTo(SCROLLED_UP_OFFSET);
    const socket = await dropped(first);
    for (let n = 0; n < 5; n += 1) {
      await scrollTo(0);
      await wait(200);
      expect(newestReads(socket)).toHaveLength(2);
      await scrollTo(SCROLLED_UP_OFFSET);
      await wait(200);
    }
    expect(newestReads(socket)).toHaveLength(2);
    // Its answer finds the reader above again and waits; the next way back asks once more.
    await answer(socket, newestReads(socket)[1]);
    await settle();
    expect(heldRows()).toBe(3);
    await scrollTo(0);
    await wait(200);
    expect(newestReads(socket)).toHaveLength(3);
    await answer(socket, newestReads(socket)[2]);
    await settle();
    expect(heldRows()).toBe(300);
  });

  // The list shows the newest rows. What comes below must not push the row under the reader's eyes out of it.
  test.each([
    ['a join of 25', 25, true], ['a join whose answer is full', 299, true], ['60 live rows', 60, false],
  ])('%s under a reader leaves the rows shown in the list and in place', async (_, count, afterDrop) => {
    const seed = Array.from({ length: 80 }, (_, i) => event(1 + i, `row ${1 + i}`));
    const added = Array.from({ length: count as number }, (_, i) => event(81 + i, `row ${81 + i}`));
    let socket: MockWebSocket = await mountAtBottom(seed);
    await scrollTo(SCROLLED_UP_OFFSET);
    const shown = () => lastFlatListProps.data.map((item: any) => item.text);
    const before = shown();
    expect(before.length).toBeLessThan(80);
    if (afterDrop) {
      socket = await lost(socket);
      await back(socket);
    }
    mockScrollToOffset.mockClear();
    if (afterDrop) await act(async () => {
      socket.message({ type: 'request_stream_events.ok', request_id: newestReads(socket)[0].request_id, stream_id: STREAM_ID, complete: true,
        events: [...seed, ...added].slice(-300) });
    });
    else for (const row of added) await act(async () => { socket.message({ type: 'chat.event', event: row }); });
    await settle();
    expect(heldRows()).toBe(80 + (count as number));
    // Newest first: the new rows, then exactly what was there.
    expect(shown()).toEqual([...added.map((row) => row.text).reverse(), ...before]);
    expect(listIsAnchored()).toBe(true);
    expect(mockScrollToOffset).not.toHaveBeenCalled();
  });

  test('scrolling and touching in a chat that is decided sends nothing', async () => {
    const socket = await mountAtBottom();
    await settle();
    const sent = socket.sent.length;
    await scrollTo(SCROLLED_UP_OFFSET);
    await scrollTo(0);
    await list('onTouchStart', {});
    await list('onTouchEnd', { nativeEvent: { touches: [] } });
    await wait(1000);
    expect(socket.sent.slice(sent).filter((raw) => JSON.parse(raw).type === 'request_stream_events')).toEqual([]);
  });
});

// Between a drop and the answer that decides, newer rows may be missing. The chat shows a spinner and hides nothing else.
describe('a chat that is behind', () => {
  const LOADING = 'Loading newer messages';
  /** Whether the spinner stands there. It never has words. */
  const spins = () => {
    expect(screen.queryByText(/Loading newer messages|Reconnecting…/)).toBeNull();
    return !!screen.queryByLabelText(LOADING);
  };
  const live = (socket: MockWebSocket, ...rows: PentacleEvent[]) => act(async () => {
    for (const row of rows) socket.message({ type: 'chat.event', event: row });
  });
  const historyReads = (socket: MockWebSocket) => socket.sent.map((raw) => JSON.parse(raw))
    .filter((frame) => frame.type === 'request_stream_events');
  const join = (socket: MockWebSocket, read: any, last: number) => act(async () => {
    socket.message({ type: 'request_stream_events.ok', request_id: read.request_id, stream_id: STREAM_ID, complete: true,
      events: Array.from({ length: last }, (_, i) => event(1 + i, i < 3 ? ['seed one', 'seed two', 'seed three'][i] : `new row ${1 + i}`)) });
  });

  test('spins below the newest message after three seconds, counted from the drop and through a second one', async () => {
    const first = await mountAtBottom();
    const second = await lost(first);
    await back(second);
    expect(spins()).toBe(false);
    const third = await lost(second);
    for (let ms = 0; ms < 3000 && !spins(); ms += 100) await wait(100);
    expect(spins()).toBe(true);
    expect(Date.now() - Date.parse('2026-07-23T12:00:00.000Z')).toBeLessThan(4500);
    await back(third);
    expect(spins()).toBe(true);
    // First in the inverted list: below the newest message.
    expect(JSON.stringify(screen.toJSON()).indexOf(LOADING)).toBeLessThan(JSON.stringify(screen.toJSON()).indexOf('seed three'));
    await join(third, newestReads(third)[0], 4);
    await settle();
    expect(spins()).toBe(false);
    expect(screen.getByText('new row 4')).toBeTruthy();
  });

  test('does not spin for a drop that is over within three seconds, nor later', async () => {
    const next = await lost(await mountAtBottom());
    await back(next);
    await join(next, newestReads(next)[0], 4);
    await wait(10_000);
    expect(spins()).toBe(false);
  });

  test('a chat with no row to show spins in its loading place', async () => {
    const next = await lost(await mountEmpty([event(40, '')]));
    await back(next);
    await live(next, event(51, ''));
    expect(spins()).toBe(false);
    await wait(3000);
    expect(spins()).toBe(true);
    expect(screen.queryByText('No messages yet.')).toBeNull();
    await act(async () => {
      next.message({ type: 'request_stream_events.ok', request_id: newestReads(next)[0].request_id, stream_id: STREAM_ID, complete: true,
        events: [event(40, ''), event(51, '')] });
    });
    await settle();
    expect(spins()).toBe(false);
  });

  test('spins at once after a failed read', async () => {
    const next = await lost(await mountAtBottom());
    await back(next);
    expect(spins()).toBe(false);
    await act(async () => {
      next.message({ type: 'request_stream_events.error', request_id: newestReads(next)[0].request_id, stream_id: STREAM_ID, error: 'made up' });
    });
    expect(spins()).toBe(true);
    await wait(0);
    await join(next, newestReads(next)[1], 4);
    await settle();
    expect(spins()).toBe(false);
  });

  test('the three seconds stand still while a reader is on older rows', async () => {
    const first = await mountAtBottom();
    await scrollTo(SCROLLED_UP_OFFSET);
    await back(await lost(first));
    await wait(8000);
    expect(spins()).toBe(false);
    await scrollTo(0);
    await wait(2500);
    expect(spins()).toBe(false);
    await wait(1000);
    expect(spins()).toBe(true);
  });

  test('the arrow counts the rows that wait, as it counts new ones', async () => {
    const first = await mountAtBottom();
    await scrollTo(SCROLLED_UP_OFFSET);
    const next = await lost(first);
    await back(next);
    expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
    await live(next, event(4, 'new row 4'), event(5, ''), event(6, 'new row 6'), event(4, 'new row 4'));
    await settle();
    expect(heldRows()).toBe(3);
    expect(screen.getByText('2 new messages')).toBeTruthy();
    expect(screen.getByLabelText('Scroll to 2 new messages')).toBeTruthy();
    await join(next, newestReads(next)[0], 4);
    await settle();
    expect(screen.getByText('2 new messages')).toBeTruthy();
    expect(screen.getByText('new row 6')).toBeTruthy();
  });

  test('while its reads fail, only the pauses decide when it is read again: the check for lost rows sends nothing', async () => {
    const next = await lost(await mountAtBottom());
    await back(next);
    await live(next, event(70, 'a row that waits'));
    const sent: [number, number][] = [], began = Date.now();
    for (let done = 0; Date.now() - began < 9000; await wait(100)) for (const read of historyReads(next).slice(done)) {
      done += 1;
      sent.push([Math.round((Date.now() - began) / 1000), read.limit]);
      await act(async () => {
        next.message({ type: 'request_stream_events.error', request_id: read.request_id, stream_id: STREAM_ID, error: 'made up' });
      });
    }
    expect(sent).toEqual([[0, 300], [0, 300], [1, 300], [4, 300]]);
  });

  test('the last text of the session does not stand above the rows that wait', async () => {
    const next = await lost(await mountAtBottom());
    await back(next);
    await live(next, event(70, 'a row that waits'));
    await wait(9000);
    expect(screen.queryByText('a row that waits')).toBeNull();
    await answer(next, newestReads(next)[0]);
    await settle();
    expect(spins()).toBe(false);
    expect(screen.getByText('missed row 400')).toBeTruthy();
  });

  test.each(['error', 'limited'])('earlier history evidence keeps displaced rows reachable after a %s read', async reason => {
    const next = await lost(await mountAtBottom());
    await back(next, { last_text: 'a last text' });
    await act(async () => {
      next.message({ type: 'request_stream_events.ok', request_id: newestReads(next)[0].request_id, stream_id: STREAM_ID, complete: true,
        events: Array.from({ length: 300 }, (_, i) => event(101 + i, '')) });
    });
    await settle();
    const page = historyReads(next).at(-1);
    expect(page).toMatchObject({ before_daemon_seq: 101 });
    await act(async () => {
      next.message(reason === 'limited'
        ? { type: 'request_stream_events.ok', request_id: page.request_id, stream_id: STREAM_ID, complete: true, events: [], history_limited: true }
        : { type: 'request_stream_events.error', request_id: page.request_id, stream_id: STREAM_ID, error: 'made up' });
    });
    await settle();
    expect(screen.queryByText(/LOADING CHAT|No messages yet|Syncing/)).toBeNull();
    const olderReads = () => historyReads(next).filter((frame) => frame.before_daemon_seq !== undefined);
    expect(olderReads()).toHaveLength(1);
    await act(async () => { fireEvent.press(screen.getByLabelText('Load earlier messages')); });
    await settle();
    expect(olderReads()).toHaveLength(2);
    const older = olderReads()[1];
    expect(older).toMatchObject({ before_daemon_seq: 101 });
    await act(async () => {
      next.message({ type: 'request_stream_events.ok', request_id: older.request_id, stream_id: STREAM_ID, complete: true,
        events: [event(99, 'an older row'), event(100, 'one more')] });
    });
    await settle();
    expect(screen.getByText('one more')).toBeTruthy();
    expect(screen.queryByLabelText('Load earlier messages')).toBeNull();
  });
});

// The arrow button floated over the last lines, and nobody could read the text behind it. It now stands on a
// strip in the colour of the chat, so the text ends at a clean edge above it. How that looks, no test here can show.
describe('the strip behind the arrow button', () => {
  const strip = () => screen.getByTestId('new-messages-strip');
  const style = () => StyleSheet.flatten(strip().props.style);
  afterEach(() => { act(() => { setActiveTheme('cosmic'); }); });

  test.each(['cosmic', 'dark', 'light'])('hides the text behind it in the colour of the chat (%s)', async theme => {
    setActiveTheme(theme);
    await mountAtBottom();
    await scrollTo(SCROLLED_UP_OFFSET);
    expect(within(strip()).getByTestId('new-messages-pill')).toBeTruthy();
    expect(style().backgroundColor).toBe(getActiveTheme().palette.ink);
    expect(style().backgroundColor).toMatch(/^#[0-9a-f]{6}$/i);
  });

  test('is as wide as the transcript and as high as the button with its margins', async () => {
    await mountAtBottom();
    await scrollTo(SCROLLED_UP_OFFSET);
    expect(style()).toMatchObject({ position: 'absolute', left: 0, right: 0, paddingVertical: 8 });
    expect(style()).not.toHaveProperty('height');
    // In the flow of the strip, the button gives it its height, also with a count or larger type.
    expect(StyleSheet.flatten(screen.getByTestId('new-messages-pill').props.style)).not.toHaveProperty('position');
  });

  test('leaves every touch beside the button to the list', async () => {
    await mountAtBottom();
    await scrollTo(SCROLLED_UP_OFFSET);
    expect(strip().props.pointerEvents).toBe('box-none');
  });

  test('ends where the list ends, over a composer of several lines and the keyboard, also with a count', async () => {
    const socket = await mountAtBottom();
    await focusComposerAndOpenKeyboard(300);
    await act(async () => {
      fireEvent(screen.getByTestId('composer-wrap'), 'layout', { nativeEvent: { layout: { height: 150 } } });
    });
    await scrollTo(SCROLLED_UP_OFFSET);
    await act(async () => { socket.message({ type: 'chat.event', event: event(4, 'arrives while scrolled up') }); });
    await settle();
    expect(within(strip()).getByTestId('new-messages-count')).toBeTruthy();
    expect(StyleSheet.flatten(lastFlatListProps.style).marginBottom).toBe(450);
    expect(style().bottom).toBe(450);
  });

  test('is gone at the end of the chat, where the newest message stands', async () => {
    await mountAtBottom();
    expect(screen.queryByTestId('new-messages-strip')).toBeNull();
    await scrollTo(SCROLLED_UP_OFFSET);
    expect(strip()).toBeTruthy();
    await scrollTo(0);
    expect(screen.queryByTestId('new-messages-strip')).toBeNull();
  });
});

// A working agent's chat: most rows are tool rows that the phone folds away, so a page of 48 rows holds only a few
// messages. The reader of such a thread stood at an answered question card that was drawn above the oldest row
// loaded, took it for the start, and got five messages for a pull.
describe('reading back in a long chat of a working agent', () => {
  const NOW = Date.parse('2026-07-23T12:00:00.000Z');
  const KINDS = ['THINKING', 'TOOL_USE', 'TOOL_RESULT', 'TOOL_USE', 'TOOL_RESULT', 'THINKING', 'SYSTEM', 'TOOL_USE',
    'TOOL_RESULT', 'THINKING', 'TOOL_USE', 'TOOL_RESULT', 'SYSTEM', 'ASSIST_TEXT', 'TOOL_USE', 'TOOL_RESULT', 'THINKING',
    'TOOL_USE', 'TOOL_RESULT', 'TELL'];
  // Rows over a day, the last 400 within the final hour.
  const chat = (length: number) => Array.from({ length }, (_, i) => {
    const fromEnd = length - 1 - i;
    const at = fromEnd < 400 ? NOW - fromEnd * 9000 : NOW - 3600_000 - (fromEnd - 400) * 77_000;
    return { ...event(1000 + i, 'apple ' + (1000 + i), i ? KINDS[i % KINDS.length] : 'USER'), timestamp: new Date(at).toISOString() };
  });
  let rows = chat(1428);
  beforeEach(() => { rows = chat(1428); });
  // The service as it answers history: eight rows a frame, newest first, then an empty closing frame.
  let answered = 0;
  const serve = (socket: MockWebSocket) => {
    const frames = socket.sent.map((raw) => JSON.parse(raw));
    for (; answered < frames.length; answered++) {
      const frame = frames[answered];
      if (frame.type === 'ping') continue;
      if (frame.type !== 'request_stream_events') {
        if (frame.request_id) socket.message({ type: frame.type + '.error', request_id: frame.request_id, error: 'not in this scene' });
        continue;
      }
      const base = { stream_id: STREAM_ID, request_id: frame.request_id };
      const pool = typeof frame.before_daemon_seq === 'number' ? rows.filter((row) => row.daemon_seq < frame.before_daemon_seq) : rows;
      const chosen = pool.slice(Math.max(0, pool.length - Math.min(Number(frame.limit ?? 500), 500)));
      for (let end = chosen.length; end > 0; end -= 8) {
        socket.message({ type: 'request_stream_events.chunk', ...base, events: chosen.slice(Math.max(0, end - 8), end), complete: false });
      }
      socket.message({ type: 'request_stream_events.ok', ...base, events: [], complete: true });
    }
  };
  const turn = async (socket: MockWebSocket, ms = 2000) => {
    for (let passed = 0; passed <= ms; passed += 100) {
      await act(async () => { serve(socket); });
      await act(async () => { jest.advanceTimersByTime(100); });
    }
    await flush();
  };
  const geometry = (y: number) => ({ nativeEvent: { contentOffset: { y }, contentSize: { height: 2400 }, layoutMeasurement: { height: 600 } } });
  const pull = async (socket: MockWebSocket) => {
    await act(async () => { lastFlatListProps.onScrollBeginDrag({ nativeEvent: { contentOffset: { y: 1100 } } }); });
    await act(async () => { lastFlatListProps.onScroll(geometry(1400)); });
    await act(async () => { lastFlatListProps.onScroll(geometry(1700)); });
    await act(async () => { lastFlatListProps.onScrollEndDrag({ nativeEvent: { contentOffset: { y: 1700 } } }); });
    await turn(socket);
  };
  const drawn = () => lastFlatListProps.data.length as number;
  const olderReads = (socket: MockWebSocket) => socket.sent.map((raw) => JSON.parse(raw))
    .filter((frame) => frame.type === 'request_stream_events' && typeof frame.before_daemon_seq === 'number').length;
  const oldestHeld = () => Math.min(...require('../src/services/pentacleStream').getPentacleStreamState().events
    .filter((row: PentacleEvent) => row.stream_id === STREAM_ID).map((row: PentacleEvent) => row.daemon_seq));
  // The question was answered 70 minutes ago: about 110 rows below the 300 that the phone reads on opening.
  const answeredAt = new Date(NOW - 70 * 60_000).toISOString();
  const card = {
    notification_id: 'orchard-notification', producer: 'agent_question.v1', severity: 'info', title: 'Orchard on TV',
    body: 'Which theme?', dedup_key: 'orchard-notification', state: 'answered', created_at: answeredAt, updated_at: answeredAt,
    expires_at: new Date(NOW + 3600_000).toISOString(), resolved_at: answeredAt,
    resolution: { at: answeredAt, action_kind: 'answered' }, actions: [], ttl_seconds: 3600,
    question: {
      question_id: 'orchard-question', producer_stream_id: STREAM_ID, response_mode: 'single_choice', state: 'answered',
      header: 'Orchard on TV', title: 'Orchard on TV', question: 'Which theme?',
      options: [{ label: 'Both themes', value: 'both' }, { label: 'Castle only', value: 'castle' }],
      answer: { selected: [1], text: 'Keep both apples' },
    },
  };
  async function open(held = true) {
    answered = 0;
    render(<SessionScreen />);
    act(() => { jest.advanceTimersByTime(0); });
    const socket = latestSocket();
    await act(async () => {
      socket.open();
      socket.message({ type: 'snapshot', sessions: [session({ last_event_at: new Date(NOW).toISOString() })], events: [] });
      socket.message({ type: 'notification', notification: card });
    });
    await turn(socket, 3000);
    // Everything the phone holds is brought into the list before the service is asked.
    for (let button; held && (button = screen.queryByLabelText(/Load \d+ earlier messages/));) {
      fireEvent.press(button);
      await turn(socket, 500);
    }
    expect(olderReads(socket)).toBe(0);
    return socket;
  }

  test('an answered question card is drawn only once the rows of its time are loaded', async () => {
    // Not above the first rows shown either, while rows that the phone holds are still folded away.
    const socket = await open(false);
    expect(screen.queryByText('Orchard on TV')).toBeNull();
    for (let button; (button = screen.queryByLabelText(/Load \d+ earlier messages/));) {
      fireEvent.press(button);
      await turn(socket, 500);
    }
    const cardTime = Date.parse(answeredAt);
    const loadedBack = () => Date.parse(rows.find((row) => row.daemon_seq === oldestHeld())!.timestamp);
    expect(loadedBack()).toBeGreaterThan(cardTime);
    expect(screen.queryByText('Orchard on TV')).toBeNull();
    for (let pulls = 0; pulls < 12 && loadedBack() > cardTime; pulls++) await pull(socket);
    expect(loadedBack()).toBeLessThanOrEqual(cardTime);
    expect(screen.getByText('Orchard on TV')).toBeTruthy();
  }, 120_000);

  test('a card from before the first row of a chat is drawn once all of the chat is there', async () => {
    rows = chat(60).map((row) => ({ ...row, timestamp: new Date(Date.parse(row.timestamp) + 69 * 60_000 + 1).toISOString() }));
    expect(Date.parse(rows[0].timestamp)).toBeGreaterThan(Date.parse(answeredAt));
    const socket = await open();
    expect(olderReads(socket)).toBe(0);
    expect(screen.getByText('Orchard on TV')).toBeTruthy();
  }, 120_000);

  test('one pull brings at least a screenful of messages, with at most six reads', async () => {
    const socket = await open();
    const before = drawn();
    await pull(socket);
    expect(olderReads(socket)).toBeLessThanOrEqual(6);
    expect(drawn() - before).toBeGreaterThanOrEqual(12);
  }, 120_000);

  test.each(['another screen comes in front', 'the chat is closed'])('a pull reads no further page once %s', async (leaving) => {
    const socket = await open();
    await act(async () => { lastFlatListProps.onScrollBeginDrag({ nativeEvent: { contentOffset: { y: 1100 } } }); });
    await act(async () => { lastFlatListProps.onScroll(geometry(1400)); });
    await act(async () => { lastFlatListProps.onScroll(geometry(1700)); });
    expect(olderReads(socket)).toBe(1);
    mockIsFocused = false;
    await act(async () => { if (leaving === 'the chat is closed') screen.unmount(); else screen.rerender(<SessionScreen />); });
    await turn(socket);
    expect(olderReads(socket)).toBe(1);
  }, 120_000);
});
