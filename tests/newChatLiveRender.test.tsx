import React from 'react';
import { ConnectedChat } from '../src/components/threads/ThreadChat';
import { act, render, screen, within } from '@testing-library/react-native';

import SessionScreen from '../app/pentacle/session/[streamId]';
import usePentacleToken from '../src/hooks/usePentacleToken';
import { useUserPreference } from '../src/services/userPreferences';
import * as stream from '../src/services/pentacleStream';
import type { PentacleEvent, PentacleSessionSummary } from 'pentacle-chat-core';

type MockSocketEvent = { data?: string };

let mockParams: Record<string, unknown> = { streamId: 'hostc%3Acodex%3Afresh' };
const cleanupFns: Array<() => void> = [];
const mockKeyboardDismiss = jest.fn();
const mockKeyboardAddListener = jest.fn(() => ({ remove: jest.fn() }));
const mockRouterPush = jest.fn();
const mockRouterReplace = jest.fn();
const mockRouterBack = jest.fn();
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
  const React = require('react');
  const PassThrough = ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children);
  return {
    useRouter: () => ({ push: mockRouterPush, replace: mockRouterReplace, back: mockRouterBack }),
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

function session(provider: 'claude' | 'codex'): PentacleSessionSummary {
  return {
    stream_id: `hostc:${provider}:fresh`,
    host: 'hostc',
    provider,
    session_name: 'fresh',
    title: `${provider} fresh chat`,
    last_event_at: '2026-05-13T12:00:00.000Z',
    last_text: '',
    last_kind: '',
    draft: '',
    pending: false,
    working: false,
    online: true,
  };
}

function assistEvent(provider: 'claude' | 'codex'): PentacleEvent {
  return {
    daemon_seq: provider === 'claude' ? 101 : 201,
    stream_id: `hostc:${provider}:fresh`,
    host: 'hostc',
    provider,
    session_id: 'fresh',
    session_name: 'fresh',
    timestamp: '2026-05-13T12:00:01.000Z',
    kind: 'ASSIST',
    text: `${provider} first reply`,
  };
}

function latestSocket() {
  const socket = MockWebSocket.instances.at(-1);
  if (!socket) throw new Error('expected mock WebSocket instance');
  return socket;
}

async function seedSpawnedSession(provider: 'claude' | 'codex') {
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  cleanupFns.push(unsubscribe);

  act(() => {
    jest.advanceTimersByTime(0);
  });
  const socket = latestSocket();

  await act(async () => {
    socket.open();
  });

  const spawnPromise = stream.spawnPentacleSession({ host: 'hostc', provider });
  const spawnPayload = JSON.parse(socket.sent.at(-1) || '{}');

  await act(async () => {
    socket.message({
      type: 'spawn.ok',
      request_id: spawnPayload.request_id,
      session: session(provider),
    });
    await expect(spawnPromise).resolves.toEqual(expect.objectContaining({
      stream_id: `hostc:${provider}:fresh`,
    }));
  });

  return socket;
}

/** A signed-in phone and the ready session a thread is bound to. */
function connectBound(provider: 'claude' | 'codex', name: string) {
  const fixture = { client_kind: 'pentacle-mobile', credential_id: '123e4567-e89b-12d3-a456-426614174002',
    proof_key: Buffer.alloc(32, 7).toString('base64url'), version: 2 };
  stream.setPentacleAuthToken('pentacle-auth-v2:' + Buffer.from(JSON.stringify(fixture)).toString('base64url'));
  cleanupFns.push(() => stream.setPentacleAuthToken(null));
  cleanupFns.push(stream.subscribePentacleStream(jest.fn()));
  act(() => { jest.advanceTimersByTime(0); });
  const socket = latestSocket();
  socket.open();
  socket.message({type:'welcome', auth:{operator:{protocol_version:2, scheme:'hmac-sha256-v2',
    nonce:'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8', expires_at: Date.now()/1000 + 10}}});
  const row = { ...session(provider), stream_id: 'hostc:' + provider + ':' + name, session_name: name,
    bootstrap_state: 'ready', session_generation: 'target' };
  return { socket, row };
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
  (usePentacleToken as jest.Mock).mockReturnValue({ isReady: true, token: 'TEST' });
  (useUserPreference as jest.Mock).mockReturnValue([false, jest.fn()]);
  mockKeyboardDismiss.mockClear();
  mockKeyboardAddListener.mockClear();
  mockRunAfterInteractions.mockClear();
  mockRouterPush.mockClear();
  mockRouterReplace.mockClear();
  mockRouterBack.mockClear();
  mockRouterRedirect.mockClear();
});

afterEach(() => {
  while (cleanupFns.length) {
    cleanupFns.pop()?.();
  }
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe.each(['claude', 'codex'] as const)('new-chat live render for %s', (provider) => {
  test('the bound thread waits for its generation and renders the native Chat composer and reply', async () => {
    const socket = await seedSpawnedSession(provider);
    const row = {...session(provider), stream_id:'hostc:' + provider + ':thread', session_name:'thread'};
    const binding = {threadId: 'fixture-thread', stream_id: row.stream_id, generation: 'target'};
    const snapshot = (generation: string, bootstrap_state: string) => act(async () => {
      socket.message({type:'snapshot', sessions:[{...row, session_generation:generation, bootstrap_state}], events:[]});
    });
    render(<ConnectedChat binding={binding} header={null} />);
    await snapshot('other', 'ready');
    expect(screen.queryByTestId('composer-input')).toBeNull();
    await snapshot('target', 'starting');
    expect(screen.queryByTestId('composer-input')).toBeNull();
    await snapshot('target', 'ready');
    expect(screen.getByTestId('composer-input').props.value).toBe('');
    expect(screen.getByTestId('composer-mic-button')).toBeTruthy();
    expect(socket.sent.map(frame => JSON.parse(frame).type)).not.toContain('send');
    await act(async () => socket.message({type:'chat.event', event:{...assistEvent(provider), daemon_seq:provider === 'claude' ? 71 : 171, stream_id:row.stream_id, session_name:'thread', session_id:'thread', text:provider + ' bound reply'}}));
    expect(screen.getByText(provider + ' bound reply')).toBeTruthy();
    await snapshot('replaced', 'ready');
    expect(screen.queryByTestId('composer-input')).toBeNull();
    expect(mockRouterPush).not.toHaveBeenCalled();
    expect(mockRouterReplace).not.toHaveBeenCalled();
  });

  test('a promise on the bound Chat stays on its one publication until the active generation changes', async () => {
    const { socket, row } = connectBound(provider, 'check');
    const binding = { threadId: 'thr-check', stream_id: row.stream_id, generation: row.session_generation };
    const snapshot = async (generation: string) => act(async () => {
      socket.message({type:'snapshot', sessions:[{...row, session_generation: generation}], events:[]});
    });
    const mounted = render(<ConnectedChat binding={binding} header={null} />);
    await snapshot('target');
    expect(stream.voiceTransportSnapshot().ready).toBe(true);
    const key = 'thread-post:thr-check:link';
    const text = 'Link will follow. Next update by 2030-01-01T10:00:00.123456Z';
    const event = { stream_id: row.stream_id, message_id: 'publication:' + key,
      kind: 'ASSIST_TEXT', provider: 'composite', publish_kind: 'prose', timestamp: '2026-05-13T12:00:01.000Z',
      text, daemon_seq: provider === 'claude' ? 76 : 176, raw: { assistant_composite: true, publish_kind: 'prose' } };
    await act(async () => socket.message({type: 'chat.event', event}));
    const local = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true,
      timeZoneName: 'short' }).format(new Date('2030-01-01T10:00:00Z')).replace(/\s+/g, ' ');
    const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date('2030-01-01T10:00:00Z'));
    const displayed = 'Link will follow. Next update by ' + day + ', ' + local;
    expect(screen.getByTestId('message-card-' + event.daemon_seq)).toBeTruthy();
    expect(screen.getAllByText(displayed)).toHaveLength(1);
    const reads = socket.sent.map(raw => JSON.parse(raw)).filter(f => f.type === 'assistant.owed.checkins');
    expect(reads).toEqual([expect.objectContaining({thread_id: 'thr-check'})]);
    await act(async () => socket.message({type: 'assistant.owed.checkins.ok', request_id: reads[0].request_id,
      as_of: '2030-01-01T10:00:00Z', checkins: [{publication_key: key, overdue: true, due_at: '2030-01-01T10:00:00Z'}]}));
    expect(screen.getAllByText('Overdue')).toHaveLength(1);
    const update = { thread_id: 'thr-check', publication_key: 'thread-post:thr-check:delay',
      author: 'fixture:successor', timestamp: '2026-05-13T12:01:00.000Z', text: 'Successor delay' };
    const result = { ...update, timestamp: '2026-05-13T12:02:00.000Z',
      publication_key: 'thread-post:thr-check:done', text: 'Successor result' };
    mounted.rerender(<ConnectedChat binding={binding} header={null}
      promiseReceipts={[update, update, {...update, thread_id: 'other', publication_key: 'wrong', text: 'Other thread'}]} />);
    expect(screen.getAllByText('Successor delay')).toHaveLength(1);
    expect(screen.queryByText('Other thread')).toBeNull();
    const latest = () => socket.sent.map(raw => JSON.parse(raw)).filter(f => f.type === 'assistant.owed.checkins').at(-1);
    expect(latest().request_id).not.toEqual(reads[0].request_id);
    await act(async () => socket.message({type: 'assistant.owed.checkins.ok', request_id: latest().request_id,
      as_of: '2030-01-01T11:00:00Z', checkins: [{publication_key: update.publication_key,
        overdue: true, due_at: '2030-01-01T10:00:00Z'}]}));
    expect(screen.getAllByText('Overdue')).toHaveLength(1);
    const delayed = within(screen.getByTestId('transcript-row-thread-receipt:' + update.publication_key));
    expect(delayed.getByText('Overdue')).toBeTruthy();
    expect(delayed.getByText('Successor delay')).toBeTruthy();
    mounted.rerender(<ConnectedChat binding={binding} header={null} promiseReceipts={[update, result]} />);
    await act(async () => socket.message({type: 'assistant.owed.checkins.ok', request_id: latest().request_id,
      as_of: '2030-01-01T12:00:00Z', checkins: []}));
    expect(screen.getAllByText('Successor result')).toHaveLength(1);
    expect(screen.getAllByText(displayed)).toHaveLength(1);
    expect(screen.queryByText('Overdue')).toBeNull();
    expect(screen.getByTestId('composer-input')).toBeTruthy();
    expect(socket.sent.map(raw => JSON.parse(raw).type)).not.toContain('send');
    await snapshot('replaced');
    expect(screen.queryByText('Overdue')).toBeNull();
    expect(screen.queryByText(displayed)).toBeNull();
    expect(screen.queryByText('Successor delay')).toBeNull();
    expect(screen.queryByText('Successor result')).toBeNull();
  });

  test('thread-only promise updates show in a bound Chat without messages of its own', async () => {
    const { socket, row } = connectBound(provider, 'quiet');
    const binding = { threadId: 'thr-quiet', stream_id: row.stream_id, generation: row.session_generation };
    const sent = (type: string) => socket.sent.map(raw => JSON.parse(raw)).filter(frame => frame.type === type);
    const answer = (checkins: object[]) => act(async () => socket.message({ type: 'assistant.owed.checkins.ok',
      request_id: sent('assistant.owed.checkins').at(-1).request_id, as_of: '2026-05-13T12:30:00Z', checkins }));
    const other = { thread_id: 'other', publication_key: 'thread-post:other:due', author: 'fixture:lead',
      timestamp: '2026-05-13T12:01:00.000Z', text: 'Other thread' };
    const due = { ...other, thread_id: 'thr-quiet', publication_key: 'thread-post:thr-quiet:due', text: 'Link will follow' };
    const final = { ...due, publication_key: 'thread-post:thr-quiet:done', author: 'fixture:successor',
      timestamp: '2026-05-13T12:31:00.000Z', text: 'Here is the link' };
    const mounted = render(<ConnectedChat binding={binding} header={null} promiseReceipts={[other]} />);
    await act(async () => { socket.message({ type: 'snapshot', sessions: [row], events: [] }); });
    await act(async () => { jest.advanceTimersByTime(1_000); });
    for (const frame of sent('request_stream_events')) await act(async () => socket.message({ type: 'request_stream_events.ok',
      request_id: frame.request_id, stream_id: row.stream_id, events: [], complete: true }));
    await act(async () => { jest.advanceTimersByTime(1_000); });
    expect(screen.getByText('No messages yet.')).toBeTruthy();
    expect(screen.queryByText('Other thread')).toBeNull();

    mounted.rerender(<ConnectedChat binding={binding} header={null} promiseReceipts={[due]} />);
    await answer([{ publication_key: due.publication_key, overdue: true, due_at: '2026-05-13T12:20:00Z' }]);
    expect(screen.getAllByText('Link will follow')).toHaveLength(1);
    expect(screen.getAllByText('Overdue')).toHaveLength(1);
    expect(screen.queryByText('No messages yet.')).toBeNull();

    mounted.rerender(<ConnectedChat binding={binding} header={null} promiseReceipts={[due, final]} />);
    await answer([]);
    expect(screen.getAllByText('Link will follow')).toHaveLength(1);
    expect(screen.getAllByText('Here is the link')).toHaveLength(1);
    expect(screen.queryByText('Overdue')).toBeNull();
    expect(screen.queryByText('No messages yet.')).toBeNull();
  });

  test.each([
    ['loading', 'LOADING CHAT…'],
    ['offline', 'Offline. Reconnect to load this chat.'],
    ['error', 'Could not load this chat.'],
  ])('a promise update leaves the %s state of a bound Chat in place', async (state, words) => {
    const { socket, row } = connectBound(provider, state);
    const binding = { threadId: 'thr-' + state, stream_id: row.stream_id, generation: row.session_generation };
    const update = { thread_id: binding.threadId, publication_key: 'thread-post:' + binding.threadId, author: 'fixture:lead',
      timestamp: '2026-05-13T12:01:00.000Z', text: 'Link will follow' };
    render(<ConnectedChat binding={binding} header={null} promiseReceipts={[update]} />);
    await act(async () => { socket.message({ type: 'snapshot', sessions: [row], events: [] }); });
    await act(async () => { jest.advanceTimersByTime(1_000); });
    const reads = socket.sent.map(raw => JSON.parse(raw)).filter(frame => frame.type === 'request_stream_events');
    expect(reads.length).toBeGreaterThan(0);
    if (state === 'offline') await act(async () => { socket.close(); });
    if (state === 'error') for (const { request_id } of reads) await act(async () => socket.message({
      type: 'request_stream_events.error', request_id, error_code: 'internal_error' }));
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryAllByLabelText('Retry loading chat')).toHaveLength(state === 'error' ? 1 : 0);
    expect(screen.queryByText('Link will follow')).toBeNull();
  });

  test('a thread-only update that starts a minute shows its clock beside unchanged native clocks', async () => {
    const { socket, row } = connectBound(provider, 'clocks');
    const binding = { threadId: 'thr-clocks', stream_id: row.stream_id, generation: row.session_generation };
    const receipt = (key: string, timestamp: string) => ({ thread_id: 'thr-clocks', publication_key: key, author: 'fixture:lead', timestamp, text: key });
    const mounted = render(<ConnectedChat binding={binding} header={null} />);
    await act(async () => { socket.message({ type: 'snapshot', sessions: [row], events: [] }); });
    const first = provider === 'claude' ? 86 : 186;
    for (const [index, timestamp] of ['2026-05-13T12:00:01.000Z', '2026-05-13T13:05:01.000Z'].entries())
      await act(async () => socket.message({ type: 'chat.event', event: { ...assistEvent(provider), stream_id: row.stream_id,
        session_id: 'clocks', session_name: 'clocks', daemon_seq: first + index, timestamp, text: 'native ' + index } }));
    await act(async () => { jest.advanceTimersByTime(1_000); });
    const clocks = () => [...screen.getByTestId('transcript-list').props.data].reverse()
      .map(({ text, timestampLabel }: { text: string; timestampLabel: string }) => [text, timestampLabel]);
    const clock = (time: string) => new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const native = clocks();
    expect(native).toEqual([['native 0', clock('2026-05-13T12:00:00Z')], ['native 1', clock('2026-05-13T13:05:00Z')]]);
    mounted.rerender(<ConnectedChat binding={binding} header={null} promiseReceipts={[
      receipt('same minute', '2026-05-13T12:00:30.000Z'), receipt('an hour later', '2026-05-13T13:00:10.000Z'),
      receipt('with it', '2026-05-13T13:00:40.000Z')]} />);
    expect(clocks()).toEqual([native[0], ['same minute', ''], ['an hour later', clock('2026-05-13T13:00:00Z')], ['with it', ''], native[1]]);
  });

  test('renders the first assistant event through the real stream before transcript timers flush', async () => {
    mockParams = { streamId: encodeURIComponent(`hostc:${provider}:fresh`) };
    const socket = await seedSpawnedSession(provider);
    const baselineSubscriberCount = stream.__getPentacleStreamSubscriberCountForTests();

    render(<SessionScreen />);

    expect(screen.getByText(`${provider} fresh chat`)).toBeTruthy();
    expect(screen.getByTestId('transcript-loading')).toBeTruthy();
    expect(screen.queryByText(`${provider} first reply`)).toBeNull();
    const preFlushSubscriberCount = stream.__getPentacleStreamSubscriberCountForTests();
    expect(preFlushSubscriberCount - baselineSubscriberCount).toBeGreaterThanOrEqual(1);

    await act(async () => {
      socket.message({ type: 'chat.event', event: assistEvent(provider) });
    });
    expect(stream.getPentacleStreamState().events.find(
      (event) => event.stream_id === `hostc:${provider}:fresh` && event.kind === 'ASSIST',
    )).toEqual(expect.objectContaining({ text: `${provider} first reply` }));
    expect(screen.getByText(`${provider} first reply`)).toBeTruthy();

    act(() => {
      jest.advanceTimersByTime(0);
    });
    act(() => {
      jest.advanceTimersByTime(16);
    });

    expect(stream.__getPentacleStreamSubscriberCountForTests()).toBe(preFlushSubscriberCount);
    expect(screen.getByText(`${provider} first reply`)).toBeTruthy();
    expect(mockRouterReplace).not.toHaveBeenCalled();
    expect(mockRouterPush).not.toHaveBeenCalled();
    expect(mockRouterBack).not.toHaveBeenCalled();
    expect(mockRouterRedirect).not.toHaveBeenCalled();
  });
});
