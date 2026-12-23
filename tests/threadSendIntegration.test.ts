let mockIntent: any = null;
let mockScope: string | null = null;
jest.mock('../src/services/outboxStore', () => ({
  outboxStore: {
    scopeHash: () => mockScope,
    setScope: async (scope: unknown) => { mockScope = scope ? 'scope-fixture' : null; },
    snapshot: () => ({ entries: [], threadIntents: mockIntent ? [mockIntent] : [], threadDrafts: {}, drafts: {}, heldCount: 0, ready: true }),
    subscribe: () => () => {},
    prepareThreadIntent: async (intent: any) => { mockIntent = { kind: 'thread_intent', id: 'thread-intent-' + intent.requestId, scopeHash: mockScope, createdAt: 1, intent }; return mockIntent; },
    beginThreadDispatch: async () => { mockIntent = { ...mockIntent, transportStarted: true }; return mockIntent; },
    clearThreadDraftIfRevision: async () => true,
    recordThreadRefusal: async (_id: string, _thread: string, refusalCode: string) => { mockIntent = { ...mockIntent, refusalCode }; return mockIntent; },
    hasCancelledClaim: () => false,
    cancelThreadClaim: async () => { mockIntent = { ...mockIntent, transportStarted: false }; },
    recordThreadDelivery: async (_id: string, _thread: string, state: string, dispatchId: string | null) => { if (state !== 'unknown') mockIntent = { ...mockIntent, state, dispatchId }; return mockIntent; },
  },
}));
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
beforeEach(() => { mockIntent = null; mockScope = null; jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });


const mockWire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
test('bound append persists before its exact socket frame and accepts only its correlated response', async () => {
  const { stream, socket, unsubscribe } = connect();
  const origin = stream.voiceTransportSnapshot();
  const target = { show: mockWire.show, socketGeneration: origin.socketGeneration, scopeGeneration: origin.scopeGeneration };
  const binding = await stream.createThreadSendBinding(() => target, mockWire.show.thread_id);
  const intent = { threadId: mockWire.show.thread_id, requestId: 'append-fixture', input: 'One line\n  two', expectedLead: mockWire.show.append_target };
  const transition = jest.fn();
  const pending = binding.coordinator.send(intent, transition);
  for (let i = 0; i < 30 && !socket.sent.some((frame) => frame.type === 'thread_ledger.thread.append.v1'); i++) await Promise.resolve();
  expect(mockIntent.transportStarted).toBe(true);
  expect(transition).toHaveBeenCalledTimes(2);
  expect(transition.mock.calls[1][0]).toMatchObject({ transportStarted: true });
  expect(socket.sent.at(-1)).toMatchObject({ type: 'thread_ledger.thread.append.v1', thread_id: intent.threadId, request_id: intent.requestId, input: intent.input, expected_lead: intent.expectedLead });
  socket.message({ ...mockWire.append, thread_id: intent.threadId, request_id: intent.requestId });
  await expect(pending).resolves.toMatchObject({ kind: 'admitted' });
  expect(mockIntent.dispatchId).toBe(mockWire.append.dispatch_id);
  unsubscribe();
});

test.each(['same', 'different', 'transient'])('a %s thread read error as the ledger send is claimed', async mode => {
  const { stream, socket, unsubscribe } = connect();
  const threadId = mockWire.show.thread_id;
  const target = {show: mockWire.show, ...stream.voiceTransportSnapshot()};
  const binding = await stream.createThreadSendBinding(() => target, threadId);
  const type = 'thread_ledger.thread.status';
  const read = stream.readThreadLedger({type, thread_id: mode === 'different' ? 'other' : threadId}, 'read').catch(() => null);
  const intent = {threadId, requestId:'append-fixture', input:'Original', expectedLead:mockWire.show.append_target};
  const pending = binding.coordinator.send(intent, entry => {
    if (entry.transportStarted) socket.message({type:type+'.error', request_id:'read',
      error_code:mode === 'transient' ? 'thread_ledger_unavailable' : 'thread_not_found'});
  }).catch(error => error);
  await read;
  const sent = socket.sent.filter(frame => frame.type === 'thread_ledger.thread.append.v1');
  expect(sent).toHaveLength(mode === 'same' ? 0 : 1);
  if (mode !== 'same') socket.message({...mockWire.append, thread_id:threadId, request_id:intent.requestId});
  if (mode === 'same') expect(await pending).toBeInstanceOf(Error);
  else expect(await pending).toMatchObject({kind:'admitted'});
  unsubscribe();
});

test('a binding created before reconnect cannot dispatch through the replacement socket', async () => {
  const { stream, socket, unsubscribe } = connect();
  const origin = stream.voiceTransportSnapshot();
  const target = { show: mockWire.show, socketGeneration: origin.socketGeneration, scopeGeneration: origin.scopeGeneration };
  const binding = await stream.createThreadSendBinding(() => target, mockWire.show.thread_id);
  socket.close();
  expect(binding.isCurrent()).toBe(false);
  await expect(binding.coordinator.send({ threadId: mockWire.show.thread_id, requestId: 'must-not-send', input: 'Keep draft', expectedLead: mockWire.show.append_target })).rejects.toThrow();
  expect(socket.sent.some((frame) => frame.type === 'thread_ledger.thread.append.v1')).toBe(false);
  unsubscribe();
});


test('after a lost append receipt, reconnect queries the original ID without dispatching again', async () => {
  const { stream, socket, unsubscribe } = connect();
  const first = stream.voiceTransportSnapshot();
  const original = { threadId: mockWire.show.thread_id, requestId: 'original-send', input: 'Uncertain delivery', expectedLead: mockWire.show.append_target };
  const binding = await stream.createThreadSendBinding(() => ({ show: mockWire.show, socketGeneration: first.socketGeneration, scopeGeneration: first.scopeGeneration }), original.threadId);
  const sending = binding.coordinator.send(original);
  for (let i = 0; i < 30 && !socket.sent.some((frame) => frame.type === 'thread_ledger.thread.append.v1'); i++) await Promise.resolve();
  expect(socket.sent.at(-1)).toMatchObject({ request_id: 'original-send', thread_id: original.threadId });
  socket.close();
  await expect(sending).rejects.toThrow();
  jest.advanceTimersByTime(5000);
  const replacement = ThreadSocket.instances.at(-1)!;
  expect(replacement).not.toBe(socket);
  replacement.open(); replacement.message({ type: 'welcome', auth: { operator: { protocol_version: 2, scheme: 'hmac-sha256-v2', nonce: 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8', expires_at: Date.now() / 1000 + 10 } } });
  replacement.message({ type: 'snapshot', sessions: [], events: [] });
  const current = stream.voiceTransportSnapshot();
  const rebound = await stream.createThreadSendBinding(() => ({ show: mockWire.show, socketGeneration: current.socketGeneration, scopeGeneration: current.scopeGeneration }), original.threadId);
  const pending = rebound.coordinator.status(original);
  for (let i = 0; i < 30 && !replacement.sent.some((frame) => frame.type === 'thread_ledger.thread.append.status'); i++) await Promise.resolve();
  const frame = replacement.sent.at(-1)!;
  expect(frame).toMatchObject({ type: 'thread_ledger.thread.append.status', original_request_id: 'original-send', thread_id: original.threadId });
  expect(frame.request_id).not.toBe('original-send');
  replacement.message({ type: 'thread_ledger.thread.append.status.ok', thread_id: original.threadId, request_id: frame.request_id, original_request_id: original.requestId, state: 'unknown' });
  await expect(pending).resolves.toMatchObject({ state: 'unknown', originalRequestId: 'original-send' });
  expect(replacement.sent.some((item) => item.type === 'thread_ledger.thread.append.v1')).toBe(false);
  unsubscribe();
});

test('only the exact correlated stale-lead error records definitive non-admission', async () => {
  const { stream, socket, unsubscribe } = connect();
  const origin = stream.voiceTransportSnapshot();
  const target = { show: mockWire.show, socketGeneration: origin.socketGeneration, scopeGeneration: origin.scopeGeneration };
  const binding = await stream.createThreadSendBinding(() => target, mockWire.show.thread_id);
  const intent = { threadId: mockWire.show.thread_id, requestId: 'stale-request', input: 'Original', expectedLead: mockWire.show.append_target };
  const pending = binding.coordinator.send(intent);
  for (let i = 0; i < 30 && !socket.sent.some((frame) => frame.type === 'thread_ledger.thread.append.v1'); i++) await Promise.resolve();
  socket.message({ type: 'thread_ledger.thread.append.status.error', request_id: intent.requestId, error_code: 'thread_public_append_stale_lead' });
  expect(mockIntent.refusalCode).toBeUndefined();
  socket.message({ type: 'thread_ledger.thread.append.v1.error', request_id: intent.requestId, error_code: 'thread_public_append_stale_lead', error: 'Thread input is no longer eligible' });
  await expect(pending).rejects.toMatchObject({ code: 'thread_public_append_stale_lead', definitive: true });
  expect(mockIntent.refusalCode).toBe('thread_public_append_stale_lead');
  unsubscribe();
});

test('an ambiguous internal error does not become a definitive refusal', async () => {
  const { stream, socket, unsubscribe } = connect();
  const origin = stream.voiceTransportSnapshot();
  const target = { show: mockWire.show, socketGeneration: origin.socketGeneration, scopeGeneration: origin.scopeGeneration };
  const binding = await stream.createThreadSendBinding(() => target, mockWire.show.thread_id);
  const intent = { threadId: mockWire.show.thread_id, requestId: 'ambiguous-request', input: 'Original', expectedLead: mockWire.show.append_target };
  const pending = binding.coordinator.send(intent);
  for (let i = 0; i < 30 && !socket.sent.some((frame) => frame.type === 'thread_ledger.thread.append.v1'); i++) await Promise.resolve();
  socket.message({ type: 'thread_ledger.thread.append.v1.error', request_id: intent.requestId, error_code: 'internal_error' });
  await expect(pending).rejects.toMatchObject({ code: 'internal_error', definitive: false });
  expect(mockIntent.refusalCode).toBeUndefined();
  unsubscribe();
});
