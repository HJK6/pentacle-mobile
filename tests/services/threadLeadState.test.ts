// Who has an operator message a thread lead answers: the history field and the message.duty frame.
jest.mock('expo-notifications', () => ({}));
jest.mock('../../src/config/pentacle', () => ({getDefaultPentacleWsUrl: () => 'ws://default.example/ws'}));
jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));

type Frame = Record<string, any>;
class Socket {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  readyState = Socket.CONNECTING;
  sent: Frame[] = [];
  onopen?: () => void;
  onmessage?: (event: {data: string}) => void;
  onclose?: (event: {code:number}) => void;
  onerror?: () => void;
  constructor(public url: string) { socket = this; }
  send(raw: string) { this.sent.push(JSON.parse(raw)); }
  message(data: Frame) { this.onmessage?.({data: JSON.stringify(data)}); }
  close() { this.readyState = Socket.CLOSED; this.onclose?.({code:1006}); }
}
const credential = (n = 0) => 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({
  client_kind:'pentacle-mobile', credential_id:'123e4567-e89b-12d3-a456-42661417400' + n,
  proof_key: Buffer.alloc(32, 7).toString('base64url'), version:2,
})).toString('base64url');
const primary = 'home:assistant', secondary = 'other:assistant';
const session = {stream_id: primary, session_kind:'assistant_composite', host:'home', provider:'composite',
  session_name:'assistant', session_generation:'fixture-generation', online:true, bootstrap_state:'ready'};
const a = 'thr-' + 'a'.repeat(32), b = 'thr-' + 'b'.repeat(32);
const user = (seq: number, thread = a) => ({
  ...session, session_id:primary, kind:'USER', timestamp:'2026-12-23T05:41:00.000Z',
  text:'Request ' + seq, daemon_seq:seq, message_id:'input-' + seq,
  raw: {assistant_composite:true, ...(thread && {thread_origin:{direction:'for', thread_ids:[thread], thread_id:thread}})},
});
const original = global.WebSocket;
let socket: Socket;
let stream: typeof import('../../src/services/pentacleStream');
let core: typeof import('pentacle-chat-core');
let unsubscribe: () => void;
const reads = () => socket.sent.filter(f => f.type === 'request_stream_events');
const latest = () => reads().at(-1)!;
function welcome(sessions: Frame[] | null = [session]) {
  socket.readyState = Socket.OPEN;
  socket.onopen?.();
  socket.message({type:'welcome', auth:{operator:{protocol_version:2, scheme:'hmac-sha256-v2',
    nonce:'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8', expires_at:Date.now() / 1000 + 10}}});
  if (sessions) socket.message({type:'snapshot', sessions, events:[]});
}
function reply(request: Frame, events: Frame[], extra: Frame = {}) {
  socket.message({type:'request_stream_events.ok', stream_id:request.stream_id, request_id:request.request_id,
    session_generation:session.session_generation, events, ...extra});
}
const loaded = () => core.selectSessionDetail(stream.getPentacleStreamState(), primary,
  {visibleCount:'all', emitRenderTelemetry:false})?.transcriptItems ?? [];
const labels = () => loaded().map(row => row.threadOrigin);
const forThread = (id: string) => ({direction:'for', threadIds:[id]});
async function fetchPage(events: Frame[], purpose: 'mount-fetch' | 'older-page' | 'focused-refetch' = 'mount-fetch') {
  const work = stream.requestStreamEvents(primary, 100, {purpose});
  reply(latest(), events);
  return work;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  global.WebSocket = Socket as unknown as typeof WebSocket;
  stream = require('../../src/services/pentacleStream');
  core = require('pentacle-chat-core');
  stream.setPentacleAuthToken(credential());
  unsubscribe = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  welcome();
});
afterEach(() => {
  unsubscribe();
  stream.__resetPentacleStreamForTests();
  global.WebSocket = original;
  jest.useRealTimers();
});



const held = (seq: number, state: string | null, revision: number) => {
  const event = user(seq);
  return {...event, raw:{...event.raw, thread_origin:{...event.raw.thread_origin!, duty:{state, revision}}}};
};
const push = (seq: number, state: unknown, revision: number, extra: Frame = {}) => socket.message({type:'message.duty',
  stream_id:primary, message_id:'input-' + seq, duty:{thread_id:a, state, revision}, ...extra});
const states = () => loaded().map(row => row.duty?.state);

test('history and pushes show each of the four states with no new read', async () => {
  await fetchPage([held(9, 'waiting', 1), user(10)]);
  expect(states()).toEqual(['waiting', undefined]);
  const read = reads().length;
  for (const [index, state] of ['working', 'acknowledged', 'answered'].entries()) {
    push(9, state, index + 2);
    expect(states()).toEqual([state, undefined]);
  }
  push(10, 'waiting', 1);
  expect(states()).toEqual(['answered', 'waiting']);
  expect(reads()).toHaveLength(read);
});

test('a null state removes it, and a lower revision, a stale read or a frame for another chat changes nothing', async () => {
  await fetchPage([held(9, 'working', 2)]);
  push(9, null, 3);
  expect(states()).toEqual([undefined]);
  push(9, 'working', 2);
  await fetchPage([held(9, 'working', 2)]);
  expect(states()).toEqual([undefined]);
  push(9, 'working', 9, {stream_id:secondary});
  push(9, 'asleep', 9);
  expect(states()).toEqual([undefined]);
});

test('after a dropped connection the next page retires the older pushes and keeps newer ones', async () => {
  await fetchPage([user(9), user(10)]);
  push(9, 'working', 2);
  push(10, 'waiting', 1);
  socket.close();
  expect(states()).toEqual(['working', 'waiting']);
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await jest.advanceTimersByTimeAsync(1000);
  expect(states()).toEqual(['working', 'waiting']);
  push(10, 'acknowledged', 3);
  // Message 9 returned to the desk while the phone was away, so the read carries nothing for it.
  reply(latest(), [user(9), user(10)]);
  await Promise.resolve();
  expect(states()).toEqual([undefined, 'acknowledged']);
});

test('a message the reconnect read does not reach keeps its pushed state', async () => {
  await fetchPage([held(9, 'working', 2), user(700)]);
  push(9, 'answered', 3);
  push(700, 'waiting', 1);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await jest.advanceTimersByTimeAsync(1000);
  expect(latest()).toMatchObject({before_daemon_seq:701, limit:1});
  reply(latest(), [user(700)]);
  await Promise.resolve();
  expect(states()).toEqual(['answered', undefined]);
});

test('losing the accepted origins removes the state with them', async () => {
  await fetchPage([held(9, 'working', 2)]);
  push(9, 'answered', 3);
  stream.invalidateAssistantThreadOrigins();
  expect(states()).toEqual([undefined]);
  expect(stream.getPentacleStreamState().messageDuties).toBeUndefined();
});
