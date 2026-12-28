jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({ getDefaultPentacleWsUrl: () => 'ws://default.example/ws' }));

class ThreadSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  static instances: ThreadSocket[] = [];
  readyState = ThreadSocket.CONNECTING;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event?: { code?: number; reason?: string; wasClean?: boolean }) => void) | null = null;
  constructor(public url: string) { ThreadSocket.instances.push(this); }
  send(raw: string) { this.sent.push(JSON.parse(raw)); }
  open() { this.readyState = ThreadSocket.OPEN; this.onopen?.(); }
  message(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
  close() { this.readyState = ThreadSocket.CLOSED; this.onclose?.({ code: 1006, wasClean: false }); }
}
const credential = (id: string) => 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({ client_kind: 'pentacle-mobile', credential_id: id, proof_key: Buffer.alloc(32, 7).toString('base64url'), version: 2 })).toString('base64url');
const id = '123e4567-e89b-12d3-a456-426614174000';
function connect() {
  jest.resetModules(); ThreadSocket.instances = [];
  global.WebSocket = ThreadSocket as unknown as typeof WebSocket;
  const stream = require('../src/services/pentacleStream') as typeof import('../src/services/pentacleStream');
  stream.setPentacleAuthToken(credential(id));
  const unsubscribe = stream.subscribePentacleStream(jest.fn()); jest.advanceTimersByTime(0);
  const socket = ThreadSocket.instances.at(-1)!;
  socket.open(); socket.message({ type: 'welcome', auth: { operator: { protocol_version: 2, scheme: 'hmac-sha256-v2', nonce: 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8', expires_at: Date.now() / 1000 + 10 } } });
  socket.message({ type: 'snapshot', sessions: [], events: [] });
  return { stream, socket, unsubscribe };
}
beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

test('thread reads pin the exact outbound ID and ignore a same-ID wrong response', async () => {
  const { stream, socket, unsubscribe } = connect();
  expect(stream.voiceTransportSnapshot().ready).toBe(true);
  const pending = stream.readThreadLedger({ type: 'thread_ledger.thread.show', thread_id: 'thread-a', include_context: true }, 'read-a');
  expect(socket.sent.at(-1)).toMatchObject({ type: 'thread_ledger.thread.show', thread_id: 'thread-a', request_id: 'read-a' });
  let settled = false; void pending.then(() => { settled = true; });
  socket.message({ type: 'thread_ledger.timeline.ok', request_id: 'read-a', entries: [] });
  await Promise.resolve(); expect(settled).toBe(false);
  const reply = { type: 'thread_ledger.thread.show.ok', request_id: 'read-a', thread_id: 'thread-a' };
  socket.message(reply);
  await expect(pending).resolves.toEqual(reply);
  unsubscribe();
});

test('mismatched IDs and disconnected credentials do not dispatch thread reads', async () => {
  const { stream, socket, unsubscribe } = connect();
  const before = socket.sent.length;
  await expect(stream.readThreadLedger({ type: 'thread_ledger.thread.show', request_id: 'wrong' }, 'read-a')).rejects.toThrow('Invalid thread request ID');
  socket.close();
  await expect(stream.readThreadLedger({ type: 'thread_ledger.thread.list' }, 'read-b')).rejects.toThrow('Thread authorization unavailable');
  expect(socket.sent).toHaveLength(before);
  unsubscribe();
});

test('earlier assistant history uses its own scoped ledger response and cursor', async () => {
  const { stream, socket, unsubscribe } = connect();
  const type = 'thread_ledger.assistant.home.history';
  const cursor = ['2026-12-21T00:00:00Z', 'entry-a', 'operator_message', 'test:assistant'];
  const payload = { type, thread_id: 'thread-a', after_key: cursor };
  const pending = stream.readThreadLedger(payload, 'home-history');
  void pending.catch(() => {});
  expect(socket.sent.at(-1)).toMatchObject({ ...payload, request_id: 'home-history' });
  let settled = false;
  void pending.then(() => { settled = true; }, () => { settled = true; });
  socket.message({ type: 'thread_ledger.timeline.ok', request_id: 'home-history', entries: [] });
  await Promise.resolve();
  expect(settled).toBe(false);
  const reply = { type: `${type}.ok`, request_id: 'home-history', source_thread_id: 'thread-a', entries: [], next_key: null };
  socket.message(reply);
  await expect(pending).resolves.toEqual(reply);
  unsubscribe();
});

test('an unanswered check-in read keeps the connection', async () => {
  const { stream, socket, unsubscribe } = connect();
  const read = stream.readPromiseCheckins('thread', 'thread-a').catch((error: Error) => error.message);
  expect(socket.sent.at(-1)).toMatchObject({ type: 'assistant.owed.checkins', thread_id: 'thread-a' });
  for (let second = 0; second < 90; second++) {
    jest.advanceTimersByTime(1_000);
    socket.message({ type: 'snapshot', sessions: [], events: [] });
  }
  expect(await read).toBe('Pentacle command timed out');
  expect(socket.readyState).toBe(ThreadSocket.OPEN);
  expect(ThreadSocket.instances).toHaveLength(1);
  unsubscribe();
});

test('a refused rename or archive keeps the thread readable and reports its code', async () => {
  const { stream, socket, unsubscribe } = connect();
  const denied = jest.fn();
  stream.subscribeChatDenial(denied);
  const frame = { type: 'thread_ledger.thread.archive.v1', thread_id: 'thread-a', expected_revision: 'r1', expected_lead: null } as const;
  const pending = stream.manageThread(frame, 'archive-a');
  void pending.catch(() => {});
  expect(socket.sent.at(-1)).toMatchObject({ ...frame, request_id: 'archive-a' });
  socket.message({ type: `${frame.type}.error`, request_id: 'archive-a', thread_id: 'thread-a', error_code: 'thread_direct_unauthorized' });
  await expect(pending).rejects.toMatchObject({ code: 'thread_direct_unauthorized' });
  expect(denied).not.toHaveBeenCalled();
  const rename = stream.manageThread({ type: 'thread_ledger.thread.rename', thread_id: 'thread-a', title: 'New' }, 'rename-a');
  socket.message({ type: 'thread_ledger.thread.rename.ok', request_id: 'rename-a', thread_id: 'thread-a', title: 'New' });
  await expect(rename).resolves.toBeUndefined();
  unsubscribe();
});
