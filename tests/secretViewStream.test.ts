jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({ getDefaultPentacleWsUrl: () => 'wss://phone.example/ws' }));
jest.mock('../src/services/operatorAuthV2', () => ({
  ...jest.requireActual('../src/services/operatorAuthV2'),
  parseOperatorAuthV2Envelope: () => ({ credentialId: 'test-phone' }),
  createOperatorAuthV2Hello: () => ({ credential_id: 'test-phone' }),
}));

import { inlineSecretViewForChat } from '../src/services/agentQuestionNotifications';
import { carriesText } from './helpers/carriesText';

class MockSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockSocket[] = [];
  readyState = MockSocket.CONNECTING;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number; reason: string; wasClean: boolean }) => void) | null = null;

  constructor(public url: string) { MockSocket.instances.push(this); }
  send(frame: string) { this.sent.push(JSON.parse(frame)); }
  close(code = 1006, reason = 'test socket closed') {
    this.readyState = MockSocket.CLOSED;
    this.onclose?.({ code, reason, wasClean: false });
  }
  message(frame: Record<string, unknown>) { this.onmessage?.({ data: JSON.stringify(frame) }); }

  accept(snapshotOffer = true, welcomeOffer = false) {
    this.readyState = MockSocket.OPEN;
    this.onopen?.();
    this.message({ type: 'welcome', ...(welcomeOffer ? { capabilities: { secret_reveal_v2: true } } : {}) });
    this.message({ type: 'snapshot', consent_host_id: 'test-host', capabilities: { secret_reveal_v2: snapshotOffer }, sessions: [] });
  }
}

type Stream = typeof import('../src/services/pentacleStream');

const OPEN = { type: 'secret.reveal_open', question_id: 'card-1' } as const;
const REDEEM = { type: 'secret.reveal', question_id: 'card-1', challenge_id: 'challenge-1', signature: 'mock-native-proof' } as const;

function connect(snapshotOffer = true, welcomeOffer = false) {
  jest.resetModules();
  MockSocket.instances = [];
  global.WebSocket = MockSocket as unknown as typeof WebSocket;
  const stream = require('../src/services/pentacleStream') as Stream;
  // The operator handshake is stubbed at the protocol boundary.
  stream.setPentacleAuthToken('pentacle-auth-v2:');
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  const socket = MockSocket.instances[0];
  socket.accept(snapshotOffer, welcomeOffer);
  return { stream, socket, unsubscribe };
}

function getConnection(stream: Stream) {
  const connection = stream.secretViewConnection();
  if (!connection) throw new Error('Missing test connection');
  return connection;
}

function start(stream: Stream, socket: MockSocket, command: typeof OPEN | typeof REDEEM = OPEN, timeout = 1000) {
  const controller = new AbortController();
  const result = stream.sendSecretViewCommand(command, getConnection(stream), controller.signal, Date.now() + timeout);
  const issued = socket.sent.filter((frame) => frame.type === command.type).at(-1);
  if (!issued) throw new Error('Missing test request');
  const errorReply = {
    ...('challenge_id' in command ? { challenge_id: command.challenge_id } : {}),
    type: `${command.type}.error`, ok: false, request_id: issued.request_id, question_id: command.question_id,
    credential_id: 'test-phone', error_code: 'secret_view_closed',
  };
  return { controller, result, issued, errorReply };
}

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.clearAllTimers(); });

test('a welcome offer alone cannot enable viewing; the authenticated snapshot enables it', () => {
  const { stream, socket, unsubscribe } = connect(false, true);
  expect(stream.secretViewConnection()).toBeNull();
  socket.message({ type: 'snapshot', capabilities: { secret_reveal_v2: true }, sessions: [] });
  expect(stream.secretViewConnection()).toBeNull();
  socket.message({ type: 'snapshot', consent_host_id: 'test-host', capabilities: { secret_reveal_v2: true }, sessions: [] });
  expect(stream.secretViewConnection()).toMatchObject({ credential_id: 'test-phone', host_id: 'test-host' });
  unsubscribe();
});

test('only the exact direct credential, request, card, verb and challenge can settle a redeem', async () => {
  const { stream, socket, unsubscribe } = connect();
  const { result, issued, errorReply } = start(stream, socket, REDEEM);
  expect(issued).toEqual({ ...REDEEM, request_id: expect.stringMatching(/^secret-view-/) });
  const settled = jest.fn();
  void result.then(settled);

  for (const mismatch of [
    { credential_id: 'other-phone' }, { credential_id: undefined }, { request_id: 'secret-view-wrong' },
    { question_id: 'other-card' }, { challenge_id: 'other-challenge' }, { type: 'secret.reveal_open.error' },
  ]) socket.message({ ...errorReply, ...mismatch });
  stream.__handlePentacleStreamMessageForTests(errorReply);
  await Promise.resolve();
  expect(settled).not.toHaveBeenCalled();

  socket.message(errorReply);
  await expect(result).resolves.toEqual({ frame: errorReply, receivedAt: globalThis.performance.now() });
  socket.message(errorReply);
  expect(settled).toHaveBeenCalledTimes(1);
  unsubscribe();
});

test('reserves direct reply IDs and the padded field before generic snapshot handling', async () => {
  const { stream, socket, unsubscribe } = connect();
  const connection = getConnection(stream);
  const { result, issued, errorReply } = start(stream, socket);
  socket.message({ type: 'snapshot', consent_host_id: 'wrong-host', request_id: issued.request_id, sessions: [] });
  socket.message({ type: 'snapshot', consent_host_id: 'wrong-host', padded_value: null, sessions: [] });
  expect(stream.secretViewConnection()).toEqual(connection);
  socket.message(errorReply);
  await expect(result).resolves.toMatchObject({ frame: errorReply });
  unsubscribe();
});

test('withdrawal of the capability on the authenticated snapshot cancels an outstanding request', async () => {
  const { stream, socket, unsubscribe } = connect();
  const { result, errorReply } = start(stream, socket);
  socket.message({ type: 'snapshot', consent_host_id: 'test-host', capabilities: {}, sessions: [] });
  socket.message(errorReply);
  await expect(result).resolves.toBeNull();
  expect(stream.secretViewConnection()).toBeNull();
  unsubscribe();
});

test.each(['abort', 'timeout'] as const)('drops a reply after %s and retires the request', async (interrupt) => {
  const { stream, socket, unsubscribe } = connect();
  const { controller, result, errorReply } = start(stream, socket);
  if (interrupt === 'abort') controller.abort();
  else jest.advanceTimersByTime(1000);
  socket.message(errorReply);
  await expect(result).resolves.toBeNull();
  const next = start(stream, socket);
  expect(next.issued.request_id).not.toBe(errorReply.request_id);
  next.controller.abort();
  await expect(next.result).resolves.toBeNull();
  unsubscribe();
});

test('disconnect retires a request and the next socket rejects matching replies on the old callback', async () => {
  const { stream, socket, unsubscribe } = connect();
  const before = getConnection(stream);
  const old = start(stream, socket, REDEEM);
  stream.reconnectPentacleStream();
  await expect(old.result).resolves.toBeNull();
  const replacement = MockSocket.instances.at(-1)!;
  expect(replacement).not.toBe(socket);
  replacement.accept();
  expect(replacement.sent.filter((frame) => String(frame.type).startsWith('secret.reveal'))).toHaveLength(0);
  expect(stream.isSecretViewConnectionCurrent(before)).toBe(false);

  const next = start(stream, replacement);
  const settled = jest.fn();
  void next.result.then(settled);
  socket.message(next.errorReply);
  await Promise.resolve();
  expect(settled).not.toHaveBeenCalled();
  replacement.message(next.errorReply);
  await expect(next.result).resolves.toMatchObject({ frame: next.errorReply });
  unsubscribe();
});


test('a redeem already sent can receive a matching direct reply past the signing cutoff', async () => {
  const { stream, socket, unsubscribe } = connect();
  const { result, errorReply } = start(stream, socket, REDEEM);
  jest.advanceTimersByTime(1001);
  socket.message(errorReply);
  await expect(result).resolves.toMatchObject({ frame: errorReply });
  unsubscribe();
});

test('a reply carries the elapsed-time reading while its deadline stays on the wall clock', async () => {
  const { stream, socket, unsubscribe } = connect();
  const first = start(stream, socket);
  jest.advanceTimersByTime(250);
  const elapsed = globalThis.performance.now();
  jest.setSystemTime(Date.now() - 3_600_000);
  socket.message(first.errorReply);
  await expect(first.result).resolves.toEqual({ frame: first.errorReply, receivedAt: elapsed });

  const second = start(stream, socket);
  jest.setSystemTime(Date.now() + 1000);
  socket.message(second.errorReply);
  await expect(second.result).resolves.toBeNull();
  unsubscribe();
});

test('a redeemed reply reaches only the waiting call, not the store, sent frames or the console', async () => {
  const consoles = [jest.spyOn(console, 'log'), jest.spyOn(console, 'info'), jest.spyOn(console, 'warn'),
    jest.spyOn(console, 'error'), jest.spyOn(console, 'debug')];
  consoles.forEach(spy => spy.mockImplementation(() => {}));
  try {
    const { stream, socket, unsubscribe } = connect();
    const { result, issued } = start(stream, socket, REDEEM);
    const standIn = 'stand-in-' + Math.random().toString(36).slice(2);
    socket.message({
      type: 'secret.reveal.ok', ok: true, request_id: issued.request_id, question_id: REDEEM.question_id,
      credential_id: 'test-phone', challenge_id: REDEEM.challenge_id, padded_value: standIn,
    });
    const reply = await result;
    expect(reply?.frame.padded_value === standIn).toBe(true);
    expect(carriesText(stream.getPentacleStreamState(), standIn)).toBe(false);
    expect(carriesText(socket.sent, standIn)).toBe(false);
    expect(consoles.some(spy => carriesText(spy.mock.calls, standIn))).toBe(false);
    unsubscribe();
  } finally {
    consoles.forEach(spy => spy.mockRestore());
  }
});

function secretViewRecord(key: string) {
  const now = Math.floor(Date.now() / 1000);
  return {
    notification_id: `${key}-notification`, producer: 'agent_question.v1', severity: 'info', title: 'See a secret',
    body: 'Open Pentacle on your phone to see it.', dedup_key: `${key}-notification`, state: 'open',
    created_at: new Date(now * 1000).toISOString(), updated_at: new Date(now * 1000).toISOString(),
    expires_at: new Date((now + 600) * 1000).toISOString(), resolved_at: null, resolution: null, actions: [], ttl_seconds: 600,
    question: {
      question_id: `${key}-request`, producer_stream_id: 'example:agent', response_mode: 'single_choice', state: 'open',
      options: [{ label: 'Don’t show', value: 'not_shown' }], answer: null,
      card: {
        v: 1, kind: 'input', subkind: 'secret_view',
        secret_view: {
          store: 'ssm', name: `/example/${key}`, asker_stream_id: 'example:agent', asker_generation: 'example-generation',
          asker_display_name: 'Example agent', created_at: now, expires_at: now + 600,
        },
      },
    },
  };
}

function cardStatus(stream: Stream, key: string) {
  const record = stream.getPentacleStreamState().notifications.find((item) => item.notification_id === `${key}-notification`);
  if (!record) return 'missing';
  return inlineSecretViewForChat(record, { streamId: 'example:agent', generation: 'example-generation' })?.status ?? 'undrawn';
}

test.each([['Shown', 'shown'], ['Failed', 'failed']] as const)(
  'a late open record after a durable %s receipt does not reopen the secret card in the store', (text, status) => {
    const { stream, socket, unsubscribe } = connect();
    const open = secretViewRecord('late');
    socket.message({ type: 'notification', notification: open });
    expect(cardStatus(stream, 'late')).toBe('pending');
    socket.message({ type: 'notification', notification: {
      ...open, state: 'answered', resolved_at: open.created_at, question: { ...open.question, state: 'answered', answer: { text } },
    } });
    expect(cardStatus(stream, 'late')).toBe(status);
    socket.message({ type: 'notification', notification: open });
    expect(cardStatus(stream, 'late')).toBe(status);
    unsubscribe();
  },
);

test('only a settled secret card ignores a late open record: other notifications and other cards follow the latest frame', () => {
  const { stream, socket, unsubscribe } = connect();
  const settled = secretViewRecord('settled');
  socket.message({ type: 'notification', notification: { ...settled, state: 'expired', question: { ...settled.question, state: 'expired' } } });
  expect(cardStatus(stream, 'settled')).toBe('expired');
  socket.message({ type: 'notification', notification: secretViewRecord('fresh') });
  expect(cardStatus(stream, 'fresh')).toBe('pending');

  const plain = {
    notification_id: 'example-plain', producer: 'example', severity: 'info', title: 'Title', body: 'Body', dedup_key: 'example-plain',
    created_at: settled.created_at, updated_at: settled.created_at, expires_at: settled.expires_at, resolved_at: null,
    resolution: null, actions: [], ttl_seconds: 600,
  };
  const plainState = () => stream.getPentacleStreamState().notifications.find((item) => item.notification_id === 'example-plain')?.state;
  socket.message({ type: 'notification', notification: { ...plain, state: 'expired' } });
  expect(plainState()).toBe('expired');
  socket.message({ type: 'notification', notification: { ...plain, state: 'open' } });
  expect(plainState()).toBe('open');
  unsubscribe();
});

test('a redeemed reply reaches no telemetry event, checked by a spy that sees a control event', async () => {
  const { stream, socket, unsubscribe } = connect();
  const core = require('pentacle-chat-core') as typeof import('pentacle-chat-core');
  const events: unknown[] = [];
  const restore = core.teeTelemetrySink((payload) => { events.push(payload); });
  try {
    // Control: every notification frame is reported, so the spy is live and finds a marker.
    const marker = 'control-' + Math.random().toString(36).slice(2);
    socket.message({ type: 'notification', notification: secretViewRecord(marker) });
    expect(carriesText(events, marker)).toBe(true);

    const { result, issued } = start(stream, socket, REDEEM);
    const standIn = 'stand-in-' + Math.random().toString(36).slice(2);
    const reply = {
      type: 'secret.reveal.ok', ok: true, request_id: issued.request_id, question_id: REDEEM.question_id,
      credential_id: 'test-phone', challenge_id: REDEEM.challenge_id, padded_value: standIn,
    };
    socket.message(reply);
    const settled = await result;
    expect(settled?.frame.padded_value === standIn).toBe(true);
    // A repeated reply finds nothing waiting and is dropped.
    socket.message(reply);
    expect(carriesText(events, standIn)).toBe(false);
  } finally {
    restore();
  }
  unsubscribe();
});
