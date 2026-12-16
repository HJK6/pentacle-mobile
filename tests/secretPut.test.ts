// secret.put (spec_pentacle__secure_input_question_card_2026_12 item 8, phone half): the values of a secret
// entry card go to the daemon's store on the operator connection, as an ordinary RPC that is never
// written to the outbox, never replayed and never logged. Every value here is invented.
jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({
  getDefaultPentacleWsUrl: () => 'ws://default.example/ws',
}));

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];
  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data?: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event?: { code?: number; reason?: string; wasClean?: boolean }) => void) | null = null;
  constructor(public url: string) { MockWebSocket.instances.push(this); }
  send(message: string) { this.sent.push(message); }
  close(code?: number, reason?: string) { this.readyState = MockWebSocket.CLOSED; this.onclose?.({ code, reason, wasClean: false }); }
  open() { this.readyState = MockWebSocket.OPEN; this.onopen?.(); }
  message(payload: unknown) { this.onmessage?.({ data: JSON.stringify(payload) }); }
}

function connect() {
  jest.resetModules();
  MockWebSocket.instances = [];
  global.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  const stream = require('../src/services/pentacleStream') as typeof import('../src/services/pentacleStream');
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  const socket = MockWebSocket.instances[0];
  socket.open();
  return { stream, socket, unsubscribe };
}

const frames = (socket: MockWebSocket, type: string) => socket.sent.map((item) => JSON.parse(item)).filter((item) => item.type === type);
const VALUE = 'example-value-1';

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); jest.restoreAllMocks(); });

test('sends secret.put with the question and the values, and resolves with the ok reply', async () => {
  const { stream, socket, unsubscribe } = connect();
  const pending = stream.secretPut({ question_id: 'q-secret', values: { token: VALUE } });
  const [frame] = frames(socket, 'secret.put');
  expect(frame).toEqual({ type: 'secret.put', question_id: 'q-secret', values: { token: VALUE }, request_id: expect.stringMatching(/^secret\.put/) });
  socket.message({ type: 'secret.put.ok', request_id: frame.request_id, ok: true, name: 'cloudflare/api-token' });
  await expect(pending).resolves.toMatchObject({ ok: true });
  unsubscribe();
});

test('resolves with a refusal, so the card can read its rule', async () => {
  const { stream, socket, unsubscribe } = connect();
  const pending = stream.secretPut({ question_id: 'q-secret', values: { token: VALUE } });
  const [frame] = frames(socket, 'secret.put');
  socket.message({ type: 'secret.put.error', request_id: frame.request_id, ok: false, error_code: 'secret_question_closed', error: 'secret_question_closed', message: 'daemon words' });
  await expect(pending).resolves.toMatchObject({ ok: false, error_code: 'secret_question_closed' });
  unsubscribe();
});

test('waits for a slow store up to 90 seconds', async () => {
  const { stream, socket, unsubscribe } = connect();
  const outcome = stream.secretPut({ question_id: 'q-secret', values: { token: VALUE } }).then(() => 'resolved', () => 'rejected');
  jest.advanceTimersByTime(60_000);
  const [frame] = frames(socket, 'secret.put');
  socket.message({ type: 'secret.put.ok', request_id: frame.request_id, ok: true });
  await expect(outcome).resolves.toBe('resolved');
  unsubscribe();
});

test('offline it fails at once, and it is never written to the outbox or replayed after a reconnect', async () => {
  const { stream, socket, unsubscribe } = connect();
  const outbox = require('../src/services/outboxStore');
  const put = jest.spyOn(outbox.outboxStore, 'put');
  const pending = stream.secretPut({ question_id: 'q-secret', values: { token: VALUE } }).then(() => 'resolved', () => 'rejected');
  socket.close(1006, 'network_drop');
  await expect(pending).resolves.toBe('rejected');
  await expect(stream.secretPut({ question_id: 'q-secret', values: { token: VALUE } })).rejects.toThrow();
  jest.advanceTimersByTime(1_000);
  const recovered = MockWebSocket.instances.at(-1) as MockWebSocket;
  recovered.open();
  expect(frames(recovered, 'secret.put')).toHaveLength(0);
  expect(JSON.stringify(put.mock.calls)).not.toContain(VALUE);
  unsubscribe();
});

test('nothing on the way logs the value', async () => {
  const logged: unknown[] = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, level).mockImplementation((...args) => { logged.push(args); });
  }
  const { stream, socket, unsubscribe } = connect();
  const pending = stream.secretPut({ question_id: 'q-secret', values: { token: VALUE } });
  const [frame] = frames(socket, 'secret.put');
  socket.message({ type: 'secret.put.error', request_id: frame.request_id, ok: false, error_code: 'secret_write_failed' });
  await pending;
  expect(JSON.stringify(logged)).not.toContain(VALUE);
  unsubscribe();
});
