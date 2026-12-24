// The whole update log of one chat by one inspect_stream read. Made-up values only.
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined), clear: jest.fn(async () => undefined),
  },
}));
jest.mock('expo-notifications', () => ({}));
jest.mock('../../src/config/pentacle', () => ({ getDefaultPentacleWsUrl: () => 'ws://default.example/ws' }));

type Frame = Record<string, unknown>;
class MockWebSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  static instances: MockWebSocket[] = [];
  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data?: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event?: { code?: number }) => void) | null = null;
  constructor(public url: string) { MockWebSocket.instances.push(this); }
  send(message: string) { this.sent.push(message); }
  close() { this.readyState = MockWebSocket.CLOSED; this.onclose?.({ code: 1006 }); }
  open() { this.readyState = MockWebSocket.OPEN; this.onopen?.(); }
  message(payload: unknown) { this.onmessage?.({ data: JSON.stringify(payload) }); }
}

const chat = 'hosta:codex:made-up';
const log = [{ ts: '2026-07-28T20:00:00.000Z', text: 'First' }, { ts: '2026-07-28T20:01:00.000Z', text: 'Second' }];
const original = global.WebSocket;
let stream: typeof import('../../src/services/pentacleStream');
let socket: MockWebSocket;
let unsubscribe: () => void;
const frames = (type: string) => socket.sent.map((frame) => JSON.parse(frame) as Frame).filter((frame) => frame.type === type);
const ok = (request_id: unknown, over: Frame = {}) => socket.message({ type: 'inspect_stream.ok', request_id, stream_id: chat,
  session: { stream_id: chat, status_card: { updates: log } }, events: [], ...over });
// How a read ended, or 'out' while it has not.
function outcome(work: Promise<unknown>) {
  const seen = { state: 'out' };
  void work.then(() => { seen.state = 'filled'; }, () => { seen.state = 'failed'; });
  return seen;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  MockWebSocket.instances = [];
  global.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  stream = require('../../src/services/pentacleStream');
  unsubscribe = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  socket = MockWebSocket.instances.at(-1)!;
  socket.open();
  socket.message({ type: 'snapshot', events: [], sessions: [{ stream_id: chat, host: 'hosta', provider: 'codex', session_name: 'made-up' }] });
});
afterEach(() => {
  unsubscribe();
  stream.__resetPentacleStreamForTests();
  global.WebSocket = original;
  jest.useRealTimers();
});

test('the hello frame declares the short update log beside the other capabilities', () => {
  expect(frames('hello')).toHaveLength(1);
  expect(frames('hello')[0].capabilities).toMatchObject({ status_log_v1: true, work_lanes_v1: true });
});

test('one read asks for the chat without events, returns its log and leaves the store alone', async () => {
  const before = stream.getPentacleStreamState();
  const work = stream.requestStatusLog(chat);
  expect(frames('inspect_stream')).toEqual([{ type: 'inspect_stream', stream_id: chat, event_tail: 0, request_id: expect.any(String) }]);
  ok(frames('inspect_stream')[0].request_id);
  await expect(work).resolves.toEqual(log);
  expect(stream.getPentacleStreamState()).toBe(before);
});

test.each<[string, (id: unknown) => void]>([
  ['an error answer', (request_id) => socket.message({ type: 'inspect_stream.error', request_id, error_code: 'made_up' })],
  ['an answer for another chat', (id) => ok(id, { stream_id: 'hosta:codex:another' })],
  ['an answer without a session', (id) => ok(id, { session: undefined })],
  ['an answer without a card', (id) => ok(id, { session: { stream_id: chat } })],
  ['an answer without a list', (id) => ok(id, { session: { stream_id: chat, status_card: { updates: 'none' } } })],
  ['a lost connection', () => socket.close()],
])('%s fails the read', async (_name, end) => {
  const read = outcome(stream.requestStatusLog(chat));
  end(frames('inspect_stream')[0].request_id);
  await jest.advanceTimersByTimeAsync(0);
  expect(read.state).toBe('failed');
});

test('answers with another request id, an earlier attempt\'s included, neither fail nor fill the read', async () => {
  const first = outcome(stream.requestStatusLog(chat));
  const firstId = frames('inspect_stream')[0].request_id;
  socket.message({ type: 'inspect_stream.error', request_id: firstId, error_code: 'made_up' });
  await jest.advanceTimersByTimeAsync(0);
  expect(first.state).toBe('failed');
  // Attempt one again, before and after attempt two's answer.
  const again = stream.requestStatusLog(chat);
  const second = outcome(again);
  const secondId = frames('inspect_stream')[1].request_id;
  expect(secondId).not.toBe(firstId);
  const late = { session: { stream_id: chat, status_card: { updates: [] } } };
  ok(firstId, late);
  ok('made-up-id', late);
  socket.message({ type: 'inspect_stream.error', request_id: firstId, error_code: 'made_up' });
  await jest.advanceTimersByTimeAsync(0);
  expect(second.state).toBe('out');
  ok(secondId);
  ok(firstId, late);
  await expect(again).resolves.toEqual(log);
  expect(frames('inspect_stream')).toHaveLength(2);
});

test('30 seconds without an answer fail this read only: the connection stays open', async () => {
  const read = outcome(stream.requestStatusLog(chat));
  const id = frames('inspect_stream')[0].request_id;
  for (let second = 0; second < 29; second++) {
    socket.message({ type: 'pong' });
    await jest.advanceTimersByTimeAsync(1000);
  }
  expect(read.state).toBe('out');
  socket.message({ type: 'pong' });
  await jest.advanceTimersByTimeAsync(1000);
  expect(read.state).toBe('failed');
  // A read that does close the connection closes it only after the time a silent connection is given.
  for (let second = 0; second < 90; second++) {
    socket.message({ type: 'pong' });
    await jest.advanceTimersByTimeAsync(1000);
  }
  expect(socket.readyState).toBe(MockWebSocket.OPEN);
  expect(MockWebSocket.instances).toHaveLength(1);
  expect(stream.getPentacleStreamState().connected).toBe(true);
  ok(id);
  const again = stream.requestStatusLog(chat);
  ok(frames('inspect_stream')[1].request_id);
  await expect(again).resolves.toEqual(log);
});
