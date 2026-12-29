// What became of a message to the front desk chat after the service accepted it. The service names
// the newest inputs that are queued, failed or unconfirmed in its working state, and nothing else does.
import React from 'react';
import * as ReactNative from 'react-native';
import { act, render } from '@testing-library/react-native';

jest.mock('expo-notifications', () => ({}));
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../src/config/pentacle', () => ({ getDefaultPentacleWsUrl: () => 'ws://default.example/ws' }));

class Socket {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3; static all: Socket[] = [];
  readyState = 0; sent: string[] = []; onopen: any = null; onmessage: any = null; onclose: any = null; onerror: any = null;
  constructor() { Socket.all.push(this); }
  send(message: string) { this.sent.push(message); }
  close() { this.readyState = 3; this.onclose?.({ code: 1006, reason: '', wasClean: false }); }
  open() { this.readyState = 1; this.onopen?.(); }
  message(payload: unknown) { this.onmessage?.({ data: JSON.stringify(payload) }); }
  frames(type: string) { return this.sent.map(message => JSON.parse(message)).filter(frame => frame.type === type); }
}

const chat = 'hosta:assistant';
const worker = 'hosta:worker';
const session = (stream_id: string, fields = {}) => ({ stream_id, host: 'hosta', session_name: stream_id.slice(6), provider: 'codex', last_event_at: '2026-12-20T12:00:00.000Z',
  last_text: '', last_kind: '', draft: '', pending: false, working: false, online: true, session_generation: 'one', bootstrap_state: 'ready', ...fields });
const sessions = [session(chat, { provider: 'composite', session_kind: 'assistant_composite', visibility: 'visible' }), session(worker)];
type Results = Record<string, string>;
const working = (results?: Results, stream_id = chat) => ({ stream_id, timestamp: '2026-12-20T12:00:00.000Z', tokens_input: 0, tokens_output: 0,
  tokens_cache_read: 0, tokens_cache_creation: 0, tokens_phase: 'down', shell_count_started: 0, tasks: [],
  task_summary: { total: 0, done: 0, in_progress: 0, open: 0 }, elapsed_ms: 0, working_turn_started_ms: null,
  ...(results && { assistant_input_results: results }) });

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-20T12:00:00.000Z') });
  jest.resetModules();
  jest.doMock('react', () => React);
  jest.doMock('react-native', () => ReactNative);
  Socket.all = [];
  (global as any).WebSocket = Socket;
});
afterEach(() => jest.useRealTimers());

function start() {
  const stream = require('../src/services/pentacleStream') as typeof import('../src/services/pentacleStream');
  const { TranscriptRow, hostChrome } = require('../app/pentacle/session/[streamId]');
  stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  const hello = (socket: Socket, states?: Record<string, unknown>) => {
    socket.open();
    socket.message({ type: 'snapshot', sessions, ...(states && { working_states: states }) });
    socket.message({ type: 'session.inventory', sessions });
  };
  hello(Socket.all[0]);
  const live = () => Socket.all.at(-1)!;
  let n = 0;
  const says = (text: string, message_id: string, fields = {}, stream_id = chat) => { n += 1; live().message({ type: 'chat.event', event: {
    daemon_seq: n, kind: 'USER', text, stream_id, session_id: stream_id, host: 'hosta', provider: 'codex', session_name: stream_id.slice(6),
    timestamp: new Date(Date.now() + n * 10).toISOString(), message_id, raw: { delivery_disposition: 'terminal_submitted' }, ...fields } }); };
  // A message typed on this phone, accepted and echoed. Its message ID is the phone's own send ID.
  const typed = (text: string, stream_id = chat) => {
    const id = stream.sendTurn(stream_id, text)!;
    void stream.sendPentacleMessage({ host: 'hosta', sessionName: stream_id.slice(6), text, optimisticId: id }).catch(() => undefined);
    says(text, id, { optimistic_id: id }, stream_id);
    return id;
  };
  const slice = (stream_id = chat) => stream.selectStreamSlice(stream.getPentacleStreamState(), stream_id, { visibleCount: 80 });
  const row = (text: string, stream_id = chat) => slice(stream_id).detail!.transcriptItems.find(item => item.isUser && item.text === text)!;
  const shown = (text: string, stream_id = chat) => {
    const view = render(<TranscriptRow item={row(text, stream_id)} chrome={hostChrome('hosta')} onRetry={jest.fn()} onDiscard={jest.fn()} onSendNow={jest.fn()} />);
    const words = view.UNSAFE_getAllByType(ReactNative.Text).map(node => node.props.children).filter(child => typeof child === 'string');
    const labels = ['Could not get a reply', 'Delivery unconfirmed', 'Failed sending', 'Canceled', 'Queued', 'Sending', 'Sent'].filter(label => words.includes(label));
    const controls = ['Retry sending', 'Cancel and delete', 'Send now'].filter(label => view.queryByLabelText(label));
    view.unmount();
    return [...labels, ...controls];
  };
  const reconnect = (states?: Record<string, unknown>) => {
    const old = live(); old.close(); jest.advanceTimersByTime(1000);
    expect(live()).not.toBe(old);
    hello(live(), states);
  };
  return { stream, live, says, typed, slice, shown, reconnect, results: (results?: Results) => live().message({ type: 'working.state', ...working(results) }) };
}

test('the phone asks for the results', () => {
  const { live } = start();
  expect(live().frames('hello')[0].capabilities.assistant_input_results_v1).toBe(true);
});

test('a message waiting at the desk stays Queued without actions until delivery, including reconnect', () => {
  const { says, typed, shown, results, reconnect } = start();
  says('from elsewhere', 'other');
  const id = typed('from here');
  const held = { [id]: 'queued', other: 'queued' };
  results(held);
  expect(shown('from here')).toEqual(['Queued']);
  expect(shown('from elsewhere')).toEqual(['Queued']);
  // Keep the connection live as the wait passes ten minutes.
  for (let elapsed = 0; elapsed < 600; elapsed += 5) {
    jest.advanceTimersByTime(5000);
    results(held);
  }
  expect(shown('from here')).toEqual(['Queued']);
  reconnect({ [chat]: working(held) });
  expect(shown('from here')).toEqual(['Queued']);
  results({});
  expect(shown('from here')).toEqual(['Sent']);
  expect(shown('from elsewhere')).toEqual([]);
});

test('a failed message loses Sent and says so, an unconfirmed one keeps it, and neither offers a retry', () => {
  const { says, typed, shown, results } = start();
  says('from the Web', 'web1');
  const id = typed('from here');
  results({});
  expect(shown('from the Web')).toEqual([]);
  expect(shown('from here')).toEqual(['Sent']);
  results({ web1: 'failed', [id]: 'uncertain' });
  expect(shown('from the Web')).toEqual(['Could not get a reply']);
  expect(shown('from here')).toEqual(['Delivery unconfirmed', 'Sent']);
  results({ [id]: 'failed' });
  expect(shown('from the Web')).toEqual([]);
  expect(shown('from here')).toEqual(['Could not get a reply']);
});

test('a frame that changes only the results redraws only the rows it names', () => {
  const { says, slice, results } = start();
  says('first', 'm1');
  says('second', 'm2');
  results({});
  const before = slice();
  results({});
  expect(slice()).toBe(before);
  results({ m1: 'failed' });
  const after = slice();
  expect(after.detail!.transcriptItems[0]).not.toBe(before.detail!.transcriptItems[0]);
  expect(after.detail!.transcriptItems.at(-1)).toBe(before.detail!.transcriptItems.at(-1));
});

test('an empty map, a frame without one and an older service after a reconnect each remove the line', () => {
  const { says, shown, results, reconnect } = start();
  says('first', 'm1');
  for (const clear of [() => results({}), () => results(), () => reconnect({ [chat]: working() }), () => reconnect()]) {
    results({ m1: 'failed' });
    expect(shown('first')).toEqual(['Could not get a reply']);
    clear();
    expect(shown('first')).not.toContain('Could not get a reply');
  }
  reconnect({ [chat]: working({ m1: 'failed' }) });
  expect(shown('first')).toEqual(['Could not get a reply']);
});

test('a history row that says failed shows nothing without the map', () => {
  const { says, shown } = start();
  says('first', 'm1', { raw: { delivery_disposition: 'terminal_submitted', assistant_activity: { message_id: 'm1', response_state: 'failed' } } });
  expect(shown('first')).toEqual([]);
});

test('a message of this phone gets its result before and after the service echoes it', () => {
  const { stream, says, shown, results } = start();
  const id = stream.sendTurn(chat, 'from here')!;
  void stream.sendPentacleMessage({ host: 'hosta', sessionName: 'assistant', text: 'from here', optimisticId: id }).catch(() => undefined);
  expect(shown('from here')).toEqual(['Sending']);
  results({ [id]: 'later_word' });
  expect(shown('from here')).toEqual(['Sending']);
  results({ [id]: 'uncertain' });
  expect(shown('from here')).toEqual(['Delivery unconfirmed', 'Sent']);
  results({ [id]: 'failed' });
  expect(shown('from here')).toEqual(['Could not get a reply']);
  says('from here', id, { optimistic_id: id });
  expect(shown('from here')).toEqual(['Could not get a reply']);
});

test('a spoken message gets its result like a typed one', () => {
  const { says, shown, results } = start();
  says('spoken', 'v1', { meta: { voice: { duration_s: 4 } } });
  results({ v1: 'failed' });
  expect(shown('spoken')).toEqual(['Could not get a reply']);
});

test('a message in the earlier history of the chat follows the same map, live', () => {
  const { stream, results } = start();
  expect(stream.getPentacleStreamState().connected).toBe(true);
  const { TranscriptRow, hostChrome } = require('../app/pentacle/session/[streamId]');
  const earlier = (id: string, stream_id = chat) => ({ id, kind: 'USER', text: 'earlier', isUser: true, displayRule: 'bubble:user', tone: 'user', label: '',
    ledgerKey: ['2026-12-19T12:00:00.000Z', id, 'operator_message', stream_id] });
  const view = render(<>
    <TranscriptRow item={earlier('m1')} chrome={hostChrome('hosta')} readOnly />
    <TranscriptRow item={earlier('m2')} chrome={hostChrome('hosta')} readOnly />
    <TranscriptRow item={earlier('m1', 'thread:one')} chrome={hostChrome('hosta')} readOnly />
  </>);
  const frame = (map: Results) => act(() => { results(map); jest.advanceTimersByTime(300); });
  expect(view.queryByText('Could not get a reply')).toBeNull();
  frame({ m1: 'failed' });
  expect(view.getAllByText('Could not get a reply')).toHaveLength(1);
  frame({});
  expect(view.queryByText('Could not get a reply')).toBeNull();
  view.unmount();
});

test('Failed sending with its retry stays alone', () => {
  const { stream, shown, results } = start();
  const id = stream.sendTurn(chat, 'never left')!;
  stream.markOptimisticFailed(id, 'not sent');
  results({ [id]: 'failed' });
  expect(shown('never left')).toEqual(['Failed sending', 'Retry sending', 'Cancel and delete']);
});

test('a result this version does not know and another chat change nothing', () => {
  const { typed, shown, results } = start();
  results({ [typed('first')]: 'later_word' });
  expect(shown('first')).toEqual(['Sent']);
  results({ [typed('to a worker', worker)]: 'failed' });
  expect(shown('to a worker', worker)).toEqual(['Sent']);
});
