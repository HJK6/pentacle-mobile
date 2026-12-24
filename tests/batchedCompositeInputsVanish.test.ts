// Operator inputs whose text looks like a Codex starter suggestion stay visible:
// three inputs to the assistant composite, the 2nd and 3rd sent while it is
// working, answered by one publish naming all three. Unprovenanced splash
// suggestions stay hidden.

jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({
  getDefaultPentacleWsUrl: () => 'ws://default.example/ws',
}));

type MockSocketEvent = { data?: string };

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];
  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: MockSocketEvent) => void) | null = null;
  onclose: ((event?: { code?: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { MockWebSocket.instances.push(this); }
  send(message: string) { this.sent.push(message); }
  close() { this.readyState = MockWebSocket.CLOSED; this.onclose?.(); }
  open() { this.readyState = MockWebSocket.OPEN; this.onopen?.(); }
  message(payload: unknown) { this.onmessage?.({ data: JSON.stringify(payload) }); }
}

const STREAM_ID = 'host:assistant';
const TEXTS = ['Here are the pics. Boots and both tags.', 'Use our claude for this', 'Use our clause for this'];

function compositeSession(working: boolean) {
  return {
    stream_id: STREAM_ID, host: 'host', provider: 'composite', session_name: 'assistant',
    session_kind: 'assistant_composite', role: 'assistant_composite', visibility: 'default',
    capabilities: { pane: false, terminal: false, assistant_composite_v1: true, reply_metadata_v1: true },
    last_event_at: '2026-12-02T04:51:31.000Z', last_text: '', last_kind: '', draft: '',
    pending: false, working, online: true,
  };
}

function boot() {
  jest.resetModules();
  MockWebSocket.instances = [];
  global.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const stream = require('../src/services/pentacleStream') as typeof import('../src/services/pentacleStream');
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  const socket = MockWebSocket.instances[0];
  socket.open();
  socket.message({ type: 'snapshot', events: [], sessions: [compositeSession(false)] });
  return { stream, socket, unsubscribe };
}

function userEvent(seq: number, ts: string, id: string, text: string) {
  return {
    type: 'chat.event',
    event: {
      daemon_seq: seq, kind: 'USER', provider: 'composite', stream_id: STREAM_ID, host: 'host',
      session_name: 'assistant', timestamp: ts, text, attachments: [],
      message_id: id, optimistic_id: id,
      raw: { assistant_composite: true, input_identity: id, actor_stream_id: 'operator:x' },
    },
  };
}

function replyEvent(ids: string[]) {
  return {
    type: 'chat.event',
    event: {
      daemon_seq: 130, kind: 'ASSIST_TEXT', provider: 'composite', stream_id: STREAM_ID, host: 'host',
      session_name: 'assistant', timestamp: '2026-12-02T04:52:22.876703Z', text: 'Got the photos.',
      attachments: [], publish_kind: 'prose',
      message_id: 'publication:publish:assistant-direct-reply-1',
      reply_to_message_id: ids[0], reply_to_message_ids: ids,
      raw: { assistant_composite: true, reply_to_message_id: ids[0], reply_to_message_ids: ids, response_state: 'final' },
    },
  };
}

function lastSend(socket: MockWebSocket) {
  return socket.sent.map((raw) => JSON.parse(raw)).filter((f) => f.type === 'send').at(-1);
}

function userRows(stream: ReturnType<typeof boot>['stream']) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const detail = require('pentacle-chat-core').selectSessionDetail(stream.getPentacleStreamState(), STREAM_ID, { visibleCount: 'all' });
  return (detail?.transcriptItems ?? []).filter((item: { isUser: boolean }) => item.isUser)
    .map((item: { text: string; receiptCaption?: string; pending?: boolean }) => ({ text: item.text, receipt: item.receiptCaption, pending: item.pending }));
}

beforeEach(() => { jest.useFakeTimers({ now: new Date('2026-12-02T04:51:43.000Z') }); });
afterEach(() => { jest.useRealTimers(); });

test('live: inputs sent while the composite works stay in the thread after one batched reply', async () => {
  const { stream, socket, unsubscribe } = boot();
  const ids: string[] = [];

  // First input: idle composer path (sendTurn + sendMessage).
  const id9 = stream.sendTurn(STREAM_ID, TEXTS[0])!;
  ids.push(id9);
  void stream.sendPentacleMessage({ host: 'host', sessionName: 'assistant', text: TEXTS[0], optimisticId: id9 }).catch(() => undefined);
  socket.message({ type: 'send.result', request_id: lastSend(socket).request_id, to_stream_id: STREAM_ID, state: 'landed', delivery: 'landed', submission_confirmed: true, action_committed: true, assistant_composite: { message_id: id9 } });
  socket.message(userEvent(101, '2026-12-02T04:51:45.636412Z', id9, TEXTS[0]));
  socket.message({ type: 'session.inventory', sessions: [compositeSession(true)] });

  // Second and third: working composer path (enqueueTurn + dispatchQueuedSendsByOptimisticId).
  const seqs = [104, 117];
  const stamps = ['2026-12-02T04:51:50.587451Z', '2026-12-02T04:52:00.025912Z'];
  for (const i of [1, 2]) {
    jest.setSystemTime(new Date(stamps[i - 1]));
    const id = stream.enqueueTurn(STREAM_ID, TEXTS[i])!;
    ids.push(id);
    stream.dispatchQueuedSendsByOptimisticId(STREAM_ID, id);
    const frame = lastSend(socket);
    if (frame?.request_id) {
      socket.message({ type: 'send.result', request_id: frame.request_id, to_stream_id: STREAM_ID, state: 'landed', delivery: 'landed', submission_confirmed: true, action_committed: true, assistant_composite: { message_id: id } });
    }
    socket.message(userEvent(seqs[i - 1], stamps[i - 1], id, TEXTS[i]));
  }

  socket.message(replyEvent(ids));
  socket.message({ type: 'session.inventory', sessions: [compositeSession(false)] });
  jest.advanceTimersByTime(60_000);
  const afterReply = userRows(stream);

  expect(afterReply.map((row: { text: string }) => row.text)).toEqual(TEXTS);
  unsubscribe();
});

test('reload: a fresh client fed the stored events shows all three inputs', () => {
  const { stream, socket, unsubscribe } = boot();
  const ids = ['optimistic_x_9', 'optimistic_x_10', 'optimistic_x_11'];
  socket.message(userEvent(101, '2026-12-02T04:51:45.636412Z', ids[0], TEXTS[0]));
  socket.message(userEvent(104, '2026-12-02T04:51:50.587451Z', ids[1], TEXTS[1]));
  socket.message(userEvent(117, '2026-12-02T04:52:00.025912Z', ids[2], TEXTS[2]));
  socket.message(replyEvent(ids));
  expect(userRows(stream).map((row: { text: string }) => row.text)).toEqual(TEXTS);
  unsubscribe();
});

test('one helper-shaped input alone, no batch, stays visible', () => {
  const { stream, socket, unsubscribe } = boot();
  socket.message(userEvent(104, '2026-12-02T04:51:50.587451Z', 'optimistic_x_10', 'Use our claude for this'));
  expect(userRows(stream).map((row: { text: string }) => row.text)).toEqual(['Use our claude for this']);
  unsubscribe();
});

test('control: three batched inputs without helper-shaped text all show', () => {
  const { stream, socket, unsubscribe } = boot();
  const texts = ['Here are the pics.', 'Please put our claude on this', 'Same again'];
  const ids = ['optimistic_y_9', 'optimistic_y_10', 'optimistic_y_11'];
  texts.forEach((text, i) => socket.message(userEvent(101 + i, `2026-12-02T04:51:4${5 + i}.000000Z`, ids[i], text)));
  socket.message(replyEvent(ids));
  expect(userRows(stream).map((row: { text: string }) => row.text)).toEqual(texts);
  unsubscribe();
});

test('unprovenanced helper suggestion stays hidden', () => {
  const { stream, socket, unsubscribe } = boot();
  const helper = userEvent(104, '2026-12-02T04:51:50.587451Z', 'splash', 'Run this');
  delete (helper.event as { message_id?: string }).message_id;
  delete (helper.event as { optimistic_id?: string }).optimistic_id;
  socket.message(helper);
  socket.message(userEvent(117, '2026-12-02T04:52:00.025912Z', 'optimistic_x_11', 'Use our claude for this'));
  expect(userRows(stream).map((row: { text: string }) => row.text)).toEqual(['Use our claude for this']);
  unsubscribe();
});
