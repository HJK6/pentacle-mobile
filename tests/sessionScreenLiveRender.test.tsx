// Stage 5 — live-update case RNTL regression. Render the chat screen, push an additional
// assistant event for the open stream through the real reducer + selector
// pipeline, and assert the new event mounts in the visible transcript without
// unmounting/remounting the screen.
//
// Spec: docs/behavior-contract.md
// (live-update case: existing-chat reply doesn't render until nav-away). The screen
// subscribes to selectSessionDetail with Object.is identity; the cache used to
// return the previous reference even after the reducer mutated state.events,
// so React/SyncExternalStore short-circuited the re-render. Stage 5c's
// content-version cache key forces a new selector output on append.
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert } from 'react-native';

import SessionScreen from '../app/pentacle/session/[streamId]';
import usePentacleToken from '../src/hooks/usePentacleToken';
import { useUserPreference } from '../src/services/userPreferences';
import * as stream from '../src/services/pentacleStream';
import { durableQuestionCardModel, inlineSecretViewForChat } from '../src/services/agentQuestionNotifications';
import type { PentacleEvent, PentacleNotification, PentacleSessionSummary } from 'pentacle-chat-core';

type MockSocketEvent = { data?: string };

const STREAM_ID = 'hostc:claude:bug-c-live';
const SECRET_VIEW_STREAM_ID = 'hostc:v2-example-agent';
const SECRET_VIEW_GENERATION = 'example-generation';
const SECRET_VIEW_NAME = '/example/configuration';
let mockParams: Record<string, unknown> = { streamId: encodeURIComponent(STREAM_ID) };
const cleanupFns: Array<() => void> = [];
const mockKeyboardDismiss = jest.fn();
const mockKeyboardAddListener = jest.fn(() => ({ remove: jest.fn() }));
const mockRouterPush = jest.fn();
const mockRouterReplace = jest.fn();
const mockRouterBack = jest.fn();
const mockRouterCanGoBack = jest.fn(() => true);
const mockRouterRedirect = jest.fn();
const mockRunAfterInteractions = jest.fn((callback: () => void) => {
  const timer = setTimeout(callback, 0);
  return { cancel: jest.fn(() => clearTimeout(timer)) };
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
}

jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({
  getDefaultPentacleWsUrl: () => 'ws://default.example/ws',
}));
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
  const ReactModule = require('react');
  const PassThrough = ({ children }: { children?: React.ReactNode }) => ReactModule.createElement(ReactModule.Fragment, null, children);
  return {
    useRouter: () => ({ push: mockRouterPush, replace: mockRouterReplace, back: mockRouterBack, canGoBack: mockRouterCanGoBack }),
    useLocalSearchParams: () => mockParams,
    Redirect: ({ href }: { href: string }) => {
      mockRouterRedirect(href);
      return null;
    },
    Stack: Object.assign(PassThrough, { Screen: () => null }),
  };
});
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../src/hooks/usePentacleToken', () => jest.fn());
jest.mock('../src/services/userPreferences', () => ({
  useUserPreference: jest.fn(),
}));

function session(overrides: Partial<PentacleSessionSummary> = {}): PentacleSessionSummary {
  return {
    stream_id: STREAM_ID,
    host: 'hostc',
    provider: 'claude',
    session_name: 'bug-c-live',
    title: 'live-update case live render chat',
    last_event_at: '2026-05-13T12:00:00.000Z',
    last_text: 'first reply',
    last_kind: 'ASSIST',
    draft: '',
    pending: false,
    working: false,
    online: true,
    ...overrides,
  };
}

function userEvent(daemonSeq: number, text: string): PentacleEvent {
  return {
    daemon_seq: daemonSeq,
    host: 'hostc',
    provider: 'claude',
    session_id: STREAM_ID,
    session_name: 'bug-c-live',
    stream_id: STREAM_ID,
    timestamp: '2026-05-13T12:00:00.500Z',
    kind: 'USER',
    text,
  };
}

function assistEvent(daemonSeq: number, text: string): PentacleEvent {
  return {
    daemon_seq: daemonSeq,
    host: 'hostc',
    provider: 'claude',
    session_id: STREAM_ID,
    session_name: 'bug-c-live',
    stream_id: STREAM_ID,
    timestamp: '2026-05-13T12:00:01.000Z',
    kind: 'ASSIST',
    text,
  };
}

function latestSocket() {
  const socket = MockWebSocket.instances.at(-1);
  if (!socket) throw new Error('expected mock WebSocket instance');
  return socket;
}

function secretViewNotification(key = 'example-inline', name = SECRET_VIEW_NAME): PentacleNotification {
  const now = Math.floor(Date.now() / 1000);
  return {
    notification_id: `${key}-notification`,
    producer: 'agent_question.v1',
    severity: 'info',
    title: 'See a secret',
    body: 'Open Pentacle on your phone to see it.',
    dedup_key: `${key}-notification`,
    state: 'open',
    created_at: new Date(now * 1000).toISOString(),
    updated_at: new Date(now * 1000).toISOString(),
    expires_at: new Date((now + 600) * 1000).toISOString(),
    resolved_at: null,
    resolution: null,
    actions: [],
    ttl_seconds: 600,
    question: {
      question_id: `${key}-request`,
      producer_stream_id: SECRET_VIEW_STREAM_ID,
      response_mode: 'single_choice',
      state: 'open',
      options: [{ label: 'Don’t show', value: 'not_shown' }],
      answer: null,
      card: {
        v: 1, kind: 'input', subkind: 'secret_view',
        secret_view: {
          store: 'ssm', name, asker_stream_id: SECRET_VIEW_STREAM_ID,
          asker_generation: SECRET_VIEW_GENERATION, asker_display_name: 'Example agent',
          created_at: now, expires_at: now + 600,
        },
      },
    },
  };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-05-13T12:00:00.000Z') });
  MockWebSocket.instances = [];
  Object.assign(MockWebSocket, {
    CONNECTING: MockWebSocket.CONNECTING,
    OPEN: MockWebSocket.OPEN,
    CLOSED: MockWebSocket.CLOSED,
  });
  global.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  (usePentacleToken as jest.Mock).mockReturnValue({ isReady: true, token: 'test' });
  (useUserPreference as jest.Mock).mockReturnValue([false, jest.fn()]);
  mockKeyboardDismiss.mockClear();
  mockKeyboardAddListener.mockClear();
  mockRunAfterInteractions.mockClear();
  mockRouterPush.mockClear();
  mockRouterReplace.mockClear();
  mockRouterBack.mockClear();
  mockRouterRedirect.mockClear();
  mockParams = { streamId: encodeURIComponent(STREAM_ID) };
});

afterEach(() => {
  while (cleanupFns.length) {
    cleanupFns.pop()?.();
  }
  jest.clearAllTimers();
  jest.useRealTimers();
});

test('live-update case regression: a new ASSIST event for the open stream renders without unmount/remount', async () => {
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  cleanupFns.push(unsubscribe);

  act(() => {
    jest.advanceTimersByTime(0);
  });
  const socket = latestSocket();
  await act(async () => {
    socket.open();
    // Seed an existing chat with prior history so the screen mounts onto a
    // populated transcript (the live-update case scenario is "existing chat, reply
    // doesn't render until nav-away").
    socket.message({
      type: 'snapshot',
      sessions: [session()],
      events: [userEvent(100, 'who are you'), assistEvent(101, 'first reply')],
    });
  });

  render(<SessionScreen />);

  // Allow the transcript-ready interaction-manager tick to flush.
  act(() => {
    jest.advanceTimersByTime(0);
  });
  act(() => {
    jest.advanceTimersByTime(16);
  });

  expect(await screen.findByText('first reply')).toBeTruthy();
  expect(screen.queryByText('live-update case reply lands while screen is mounted')).toBeNull();

  // Now push a NEW assist event for the open stream, WITHOUT unmounting.
  await act(async () => {
    socket.message({
      type: 'chat.event',
      event: assistEvent(102, 'live-update case reply lands while screen is mounted'),
    });
  });

  // One tick to let useSyncExternalStoreWithSelector pick up the change.
  act(() => {
    jest.advanceTimersByTime(0);
  });
  act(() => {
    jest.advanceTimersByTime(16);
  });

  await waitFor(() => {
    expect(screen.getByText('live-update case reply lands while screen is mounted')).toBeTruthy();
  });
  // Sanity: prior content still present, no nav-away occurred.
  expect(screen.getByText('first reply')).toBeTruthy();
  expect(mockRouterReplace).not.toHaveBeenCalled();
  expect(mockRouterPush).not.toHaveBeenCalled();
  expect(mockRouterBack).not.toHaveBeenCalled();
  expect(mockRouterRedirect).not.toHaveBeenCalled();
});

test('only the scoped durable notification mounts a secure card in the inline chat slot', async () => {
  mockParams = { streamId: encodeURIComponent(SECRET_VIEW_STREAM_ID) };
  cleanupFns.push(stream.subscribePentacleStream(jest.fn()));
  act(() => { jest.advanceTimersByTime(0); });
  const socket = latestSocket();
  await act(async () => {
    socket.open();
    socket.message({
      type: 'snapshot',
      sessions: [session({ stream_id: SECRET_VIEW_STREAM_ID, session_generation: SECRET_VIEW_GENERATION })],
      events: [{ ...assistEvent(101, 'first reply'), session_id: SECRET_VIEW_STREAM_ID, stream_id: SECRET_VIEW_STREAM_ID }],
    });
  });
  render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(16); });
  const record = secretViewNotification();
  await act(async () => {
    socket.message({ type: 'chat.event', event: {
      ...assistEvent(102, JSON.stringify(record.question?.card)), session_id: SECRET_VIEW_STREAM_ID, stream_id: SECRET_VIEW_STREAM_ID,
    } });
    socket.message({ type: 'notification', notification: { ...record, surfaced_to_stream_id: 'hostc:other' } });
  });
  expect(screen.queryByTestId('inline-secret-view-card')).toBeNull();

  await act(async () => { socket.message({ type: 'notification', notification: record }); });
  const slot = within(screen.getByTestId('transcript-bottom-item'));
  expect(slot.getByTestId('inline-secret-view-card')).toBeTruthy();
  expect(screen.getByText(SECRET_VIEW_NAME, { exact: true })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /unanswered question/ })).toBeNull();
  expect(durableQuestionCardModel(record)).toBeNull();

  await act(async () => {
    socket.message({ type: 'notification', notification: {
      ...record, state: 'answered', resolved_at: record.created_at,
      question: { ...record.question, state: 'answered', answer: { text: 'Shown' } },
    } });
  });
  expect(screen.getByText('Shown')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'See' })).toBeNull();
});

test('a late open record after a durable receipt cannot bring See back when the chat is reopened', async () => {
  mockParams = { streamId: encodeURIComponent(SECRET_VIEW_STREAM_ID) };
  cleanupFns.push(stream.subscribePentacleStream(jest.fn()));
  act(() => { jest.advanceTimersByTime(0); });
  const socket = latestSocket();
  await act(async () => {
    socket.open();
    socket.message({
      type: 'snapshot',
      sessions: [session({ stream_id: SECRET_VIEW_STREAM_ID, session_generation: SECRET_VIEW_GENERATION })],
      events: [{ ...assistEvent(101, 'first reply'), session_id: SECRET_VIEW_STREAM_ID, stream_id: SECRET_VIEW_STREAM_ID }],
    });
  });
  const { unmount } = render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(16); });
  const name = '/example/reopened';
  const record = secretViewNotification('example-reopened', name);
  const named = () => screen.queryAllByText(name, { exact: true }).length;
  const sees = () => screen.queryAllByRole('button', { name: 'See' }).length;
  await act(async () => { socket.message({ type: 'notification', notification: record }); });
  expect(named()).toBe(1);
  expect(sees()).toBe(1);
  await act(async () => {
    socket.message({ type: 'notification', notification: {
      ...record, state: 'answered', resolved_at: record.created_at,
      question: { ...record.question, state: 'answered', answer: { text: 'Shown' } },
    } });
  });
  expect(sees()).toBe(0);

  unmount();
  // The older open record arrives while the chat is closed.
  await act(async () => { socket.message({ type: 'notification', notification: record }); });
  render(<SessionScreen />);
  act(() => { jest.advanceTimersByTime(16); });
  await waitFor(() => { expect(named()).toBe(1); });
  expect(sees()).toBe(0);
});

test('secure metadata is bound to the asking generation and to its authorized thread or Home surface', () => {
  const record = secretViewNotification();
  const chat = { streamId: SECRET_VIEW_STREAM_ID, generation: SECRET_VIEW_GENERATION };
  expect(inlineSecretViewForChat(record, chat)?.status).toBe('pending');
  expect(inlineSecretViewForChat(record, { ...chat, generation: 'example-replacement' })).toBeNull();
  const threadRecord = { ...record, question: { ...record.question!, origin_thread_id: 'example-thread' } };
  expect(inlineSecretViewForChat(threadRecord, chat)).toBeNull();
  expect(inlineSecretViewForChat(threadRecord, { ...chat, threadId: 'example-thread' })?.status).toBe('pending');
  const protectedHome = {
    ...threadRecord,
    surfaced_to_stream_id: 'home:assistant',
    question: { ...threadRecord.question, assistant_home: true as const },
  };
  expect(inlineSecretViewForChat(protectedHome, { streamId: 'home:assistant' })).toBeNull();
  expect(inlineSecretViewForChat(protectedHome, { streamId: 'home:assistant', assistantHome: true })?.status).toBe('pending');
  const askOnly = { ...record, question: {
    ...record.question!, card: { v: 1, kind: 'input', subkind: 'secret_view', secret_view: { store: 'ssm', name: SECRET_VIEW_NAME } },
  } };
  expect(inlineSecretViewForChat(askOnly, chat)).toBeNull();
  expect(durableQuestionCardModel(askOnly)).toBeNull();
  const withOption = { ...record, question: { ...record.question!, options: [{ label: 'Acknowledge', value: 'ack' }] } };
  expect(inlineSecretViewForChat(withOption, chat)).toBeNull();
  expect(durableQuestionCardModel(withOption)).toBeNull();
});

test('tmux timeout labels the open session without discarding its retained transcript and clears on recovery', async () => {
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  cleanupFns.push(unsubscribe);
  act(() => {
    jest.advanceTimersByTime(0);
  });
  const socket = latestSocket();
  await act(async () => {
    socket.open();
    socket.message({
      type: 'snapshot',
      sessions: [session({ working: true })],
      events: [userEvent(120, 'preserve this'), assistEvent(121, 'last good reply')],
    });
  });

  render(<SessionScreen />);
  expect(await screen.findByText('last good reply')).toBeTruthy();

  await act(async () => {
    socket.message({
      type: 'session.inventory',
      sessions: [session({
        working: true,
        pane_status: 'pane_unresponsive',
        pane_status_reason: 'tmux_probe_timeout',
        pane_status_since: '2026-08-01T22:00:20.000Z',
      })],
    });
  });

  expect(await screen.findByText('Session unresponsive — tmux did not answer')).toBeTruthy();
  expect(screen.getByText('last good reply')).toBeTruthy();

  await act(async () => {
    socket.message({
      type: 'session.inventory',
      sessions: [session({ working: false, pane_status: 'pane_confirmed' })],
    });
  });

  await waitFor(() => {
    expect(screen.queryByText('Session unresponsive — tmux did not answer')).toBeNull();
  });
  expect(screen.getByText('last good reply')).toBeTruthy();
});

test('Back to chats falls back to the assistant home tab when no navigation history exists', async () => {
  mockRouterCanGoBack.mockReturnValue(false);
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  cleanupFns.push(unsubscribe);

  act(() => {
    jest.advanceTimersByTime(0);
  });
  const socket = latestSocket();
  await act(async () => {
    socket.open();
    socket.message({
      type: 'snapshot',
      sessions: [session()],
      events: [userEvent(110, 'open from push'), assistEvent(111, 'push target ready')],
    });
  });

  render(<SessionScreen />);
  expect(await screen.findByText('push target ready')).toBeTruthy();

  fireEvent.press(screen.getByLabelText('Back to chats'));

  expect(mockKeyboardDismiss).toHaveBeenCalled();
  expect(mockRouterBack).not.toHaveBeenCalled();
  expect(mockRouterReplace).toHaveBeenCalledWith('/(tabs)/assistant');
});

test('session detail header renders status card fields and indicators', async () => {
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  cleanupFns.push(unsubscribe);

  act(() => {
    jest.advanceTimersByTime(0);
  });
  const socket = latestSocket();
  await act(async () => {
    socket.open();
    socket.message({
      type: 'snapshot',
      sessions: [session({
        status_card: {
          goal: 'Implement header status card',
          plan: [
            { text: 'wire data', status: 'done' },
            { text: 'render header', status: 'active' },
          ],
          update: 'header render is under test',
          handoff_planned: true,
          updated_at: '2026-05-13T11:55:00.000Z',
        },
        context_tokens: 97000,
        spec_issues: [{ obligation_id: 'ob-7', detail: 'detail header spec drift' }],
      })],
      events: [userEvent(120, 'open status card'), assistEvent(121, 'status card transcript')],
    });
  });

  render(<SessionScreen />);
  expect(await screen.findByText('status card transcript')).toBeTruthy();
  fireEvent.press(screen.getByTestId('session-status-overlay-trigger'));
  for (const value of [
    'Implement header status card',
    'render header',
    'header render is under test',
    '· 5m ago',
    '↗ handoff',
    '97k',
  ]) {
    expect(screen.getByText(value)).toBeTruthy();
  }
  expect(screen.getByLabelText('1 of 2 plan steps complete')).toBeTruthy();
});

test('Show more reads the whole update log of the open chat, and a later row frame joins it', async () => {
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  cleanupFns.push(unsubscribe);

  act(() => {
    jest.advanceTimersByTime(0);
  });
  const socket = latestSocket();
  const log = Array.from({ length: 9 }, (_, index) => ({ ts: `2026-05-13T11:0${index}:00.000Z`, text: `Logged step ${index + 1}` }));
  const chat = (count: number) => session({
    session_generation: 'made-up-generation',
    status_card: { goal: 'Read the log', update: log[count - 1].text, updates: log.slice(count - 5, count), updates_total: count,
      updated_at: log[count - 1].ts } as PentacleSessionSummary['status_card'],
  });
  const shown = () => screen.queryAllByText(/^Logged step \d+$/).map((node) => node.props.children);
  const steps = (first: number, last: number) => log.slice(first - 1, last).map((entry) => entry.text);
  await act(async () => {
    socket.open();
    socket.message({ type: 'snapshot', sessions: [chat(8)], events: [userEvent(120, 'open the log'), assistEvent(121, 'log transcript')] });
  });

  render(<SessionScreen />);
  expect(await screen.findByText('log transcript')).toBeTruthy();
  fireEvent.press(screen.getByTestId('session-status-overlay-trigger'));
  fireEvent.press(screen.getByLabelText('Open 8 status updates'));
  expect(shown()).toEqual(steps(4, 8));

  fireEvent.press(screen.getByTestId('status-update-log-more'));
  const reads = socket.sent.map((raw) => JSON.parse(raw)).filter((frame) => frame.type === 'inspect_stream');
  expect(reads).toEqual([{ type: 'inspect_stream', stream_id: STREAM_ID, event_tail: 0, request_id: expect.any(String) }]);
  await act(async () => {
    socket.message({ type: 'inspect_stream.ok', request_id: reads[0].request_id, stream_id: STREAM_ID,
      session: { stream_id: STREAM_ID, status_card: { updates: log.slice(0, 8) } }, events: [] });
  });
  expect(shown()).toEqual(steps(1, 8));

  await act(async () => { socket.message({ type: 'session.inventory', sessions: [chat(9)] }); });
  expect(shown()).toEqual(steps(1, 9));
});

test('Show more without an open connection sends nothing and reads Try again', async () => {
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  cleanupFns.push(unsubscribe);

  act(() => {
    jest.advanceTimersByTime(0);
  });
  const socket = latestSocket();
  const updates = Array.from({ length: 5 }, (_, index) => ({ ts: `2026-05-13T11:0${index}:00.000Z`, text: `Logged step ${index + 4}` }));
  await act(async () => {
    socket.open();
    socket.message({ type: 'snapshot', events: [userEvent(120, 'open the log'), assistEvent(121, 'log transcript')], sessions: [session({
      status_card: { goal: 'Read the log', update: updates[4].text, updates, updates_total: 8, updated_at: updates[4].ts } as PentacleSessionSummary['status_card'],
    })] });
  });

  render(<SessionScreen />);
  expect(await screen.findByText('log transcript')).toBeTruthy();
  fireEvent.press(screen.getByTestId('session-status-overlay-trigger'));
  fireEvent.press(screen.getByLabelText('Open 8 status updates'));
  await act(async () => { socket.close(); });
  expect(stream.getPentacleStreamState().connected).toBe(false);
  expect(screen.getByText('Show more')).toBeTruthy();

  await act(async () => { fireEvent.press(screen.getByTestId('status-update-log-more')); });
  expect(screen.getByText('Try again')).toBeTruthy();
  expect(screen.queryAllByText(/^Logged step \d+$/)).toHaveLength(5);
  const sent = MockWebSocket.instances.flatMap((instance) => instance.sent).map((raw) => JSON.parse(raw).type);
  expect(sent).toContain('hello');
  expect(sent).not.toContain('inspect_stream');
});

test('session detail header updates when inventory adds status card fields', async () => {
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  cleanupFns.push(unsubscribe);

  act(() => {
    jest.advanceTimersByTime(0);
  });
  const socket = latestSocket();
  await act(async () => {
    socket.open();
    socket.message({
      type: 'snapshot',
      sessions: [session()],
      events: [userEvent(130, 'open without card'), assistEvent(131, 'status card target transcript')],
    });
  });

  render(<SessionScreen />);
  expect(await screen.findByText('status card target transcript')).toBeTruthy();
  expect(screen.queryByText('Inventory status card arrived')).toBeNull();

  await act(async () => {
    socket.message({
      type: 'session.inventory',
      sessions: [session({
        status_card: {
          goal: 'Inventory status card arrived',
          plan: [
            { text: 'mount detail', status: 'done' },
            { text: 'apply inventory', status: 'active' },
          ],
          update: 'inventory-only update rendered',
          updated_at: '2026-05-13T11:58:00.000Z',
        },
        context_tokens: 123000,
        model_context_window: 246000,
        context_level: 'warning',
        spec_issues: [{ obligation_id: 'ob-8', detail: 'inventory detail issue' }],
      })],
    });
  });
  act(() => {
    jest.advanceTimersByTime(16);
  });

  fireEvent.press(screen.getByTestId('session-status-overlay-trigger'));

  for (const value of [
    'Inventory status card arrived',
    'apply inventory',
    'inventory-only update rendered',
    '· 2m ago',
    '123k · 50%',
  ]) {
    expect(await screen.findByText(value)).toBeTruthy();
  }
  expect(screen.getByLabelText('1 of 2 plan steps complete')).toBeTruthy();
});

test('live-update case regression: a progressive prefix-extension at the same daemon_seq updates the rendered row in place', async () => {
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  cleanupFns.push(unsubscribe);

  act(() => {
    jest.advanceTimersByTime(0);
  });
  const socket = latestSocket();
  await act(async () => {
    socket.open();
    socket.message({
      type: 'snapshot',
      sessions: [session()],
      events: [userEvent(200, 'tell me a story')],
    });
  });

  render(<SessionScreen />);

  // First chunk of the streaming reply.
  await act(async () => {
    socket.message({
      type: 'chat.event',
      event: assistEvent(201, 'Once upon'),
    });
  });
  act(() => {
    jest.advanceTimersByTime(16);
  });
  await waitFor(() => expect(screen.getByText('Once upon')).toBeTruthy());

  // Progressive prefix-extension at the same daemon_seq — used to be dropped
  // as a duplicate, leaving the row stuck at "Once upon" until nav-away.
  await act(async () => {
    socket.message({
      type: 'chat.event',
      event: assistEvent(201, 'Once upon a time, in a land far away'),
    });
  });
  act(() => {
    jest.advanceTimersByTime(16);
  });

  await waitFor(() => {
    expect(screen.getByText('Once upon a time, in a land far away')).toBeTruthy();
  });
});

test('a secret in a thread hides behind its menu, a new name and the Delete question', async () => {
  const { ThreadBrowser } = require('../src/components/threads/ThreadBrowser');
  const Inline = require('../src/components/chat/InlineSecretViewCards'), card = Inline.default, active: boolean[] = [];
  jest.spyOn(Inline, 'default').mockImplementation((props: any) => { active.push(props.active); return card(props); });
  const question = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  cleanupFns.push(stream.subscribePentacleStream(jest.fn()), () => jest.restoreAllMocks());
  act(() => { jest.advanceTimersByTime(0); });
  const socket = latestSocket(), chat = { stream_id: SECRET_VIEW_STREAM_ID, generation: SECRET_VIEW_GENERATION };
  await act(async () => {
    socket.open();
    socket.message({ type: 'snapshot', sessions: [{ ...session({ stream_id: chat.stream_id }), session_generation: chat.generation, bootstrap_state: 'ready' }],
      events: [{ ...assistEvent(101, 'first reply'), session_id: chat.stream_id, stream_id: chat.stream_id }] });
  });
  const status = { scope: { reader: 'r', threadId: 'thread-a', binding: 'b' }, current: { current: { checks: [] }, log: { entries: [] } }, read: jest.fn(async () => {}) };
  render(<ThreadBrowser threads={[{ id: 'thread-a', title: 'A thread', color: '#fff', lightColor: '#000', mark: 'M0 0', messages: [], chat, verified: true, lane: 'Lane' }]}
    selectedThreadId="thread-a" status={status} manage={{ canDelete: true, rename: jest.fn(async () => {}), archive: jest.fn(async () => {}) }} />);
  await act(async () => { jest.advanceTimersByTime(16); socket.message({ type: 'notification', notification: secretViewNotification() }); });
  const settle = () => act(() => { jest.advanceTimersByTime(500); });
  settle();
  expect(active.at(-1)).toBe(true);
  const press = (id: string) => { fireEvent.press(screen.getByTestId(id)); settle(); };
  press('thread-menu-button'); expect(active.at(-1)).toBe(false);
  press('chat-action-rename'); expect(active.at(-1)).toBe(false);
  fireEvent.press(screen.getByLabelText('Cancel rename')); settle(); expect(active.at(-1)).toBe(true);
  press('thread-menu-button'); press('chat-action-delete'); expect(active.at(-1)).toBe(false);
  act(() => question.mock.calls.at(-1)![2]![0].onPress!()); settle(); expect(active.at(-1)).toBe(true);
  press('thread-status-chip'); expect(active.at(-1)).toBe(false);
});
