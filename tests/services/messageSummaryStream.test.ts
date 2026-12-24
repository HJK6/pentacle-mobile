// An agent's summary of an operator message: the history field and the message.summary frame.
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
const credential = 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({
  client_kind:'pentacle-mobile', credential_id:'123e4567-e89b-12d3-a456-426614174000',
  proof_key: Buffer.alloc(32, 7).toString('base64url'), version:2,
})).toString('base64url');
const composite = {stream_id:'home:assistant', session_kind:'assistant_composite', host:'home', provider:'composite',
  session_name:'assistant', session_generation:'fixture-generation', online:true, bootstrap_state:'ready'};
const ordinary = {stream_id:'home:claude:one', host:'home', provider:'claude', session_name:'one',
  session_generation:'fixture-generation', online:true, bootstrap_state:'ready'};
const user = (session: Frame, seq: number, extra: Frame = {}) => ({...session, session_id:session.stream_id, kind:'USER',
  timestamp:'2026-12-23T05:41:00.000Z', text:'Words ' + seq, daemon_seq:seq, message_id:'input-' + seq,
  // Every row carries both identifiers, so the chat kind alone picks the one that counts.
  raw: {request_id:'request-' + seq, ...(session === composite && {assistant_composite:true})}, ...extra});
const original = global.WebSocket;
let socket: Socket;
let stream: typeof import('../../src/services/pentacleStream');
let core: typeof import('pentacle-chat-core');
let unsubscribe: () => void;
const reads = () => socket.sent.filter(f => f.type === 'request_stream_events');
const summaries = (session: Frame) => (core.selectSessionDetail(stream.getPentacleStreamState(), session.stream_id,
  {visibleCount:'all', emitRenderTelemetry:false})?.transcriptItems ?? []).map(row => row.summary?.text);
async function fetchPage(session: Frame, events: Frame[]) {
  const work = stream.requestStreamEvents(session.stream_id, 100, {purpose:'mount-fetch'});
  const request = reads().at(-1)!;
  socket.message({type:'request_stream_events.ok', stream_id:request.stream_id, request_id:request.request_id,
    session_generation:'fixture-generation', events});
  return work;
}
const push = (session: Frame, id: string, text: string, revision: number) => socket.message({type:'message.summary',
  stream_id:session.stream_id, message_id:id, summary:{text, revision}});

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  global.WebSocket = Socket as unknown as typeof WebSocket;
  stream = require('../../src/services/pentacleStream');
  core = require('pentacle-chat-core');
  stream.setPentacleAuthToken(credential);
  unsubscribe = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  socket.readyState = Socket.OPEN;
  socket.onopen?.();
  socket.message({type:'welcome', auth:{operator:{protocol_version:2, scheme:'hmac-sha256-v2',
    nonce:'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8', expires_at:Date.now() / 1000 + 10}}});
  socket.message({type:'snapshot', sessions:[composite, ordinary], events:[]});
});
afterEach(() => {
  unsubscribe();
  stream.__resetPentacleStreamForTests();
  global.WebSocket = original;
  jest.useRealTimers();
});

test.each([['assistant chat', composite, 'input-'], ['ordinary chat', ordinary, 'request-']] as const)(
  'a saved and a pushed summary reach the %s row with no new read, and the higher revision wins', async (_name, session, prefix) => {
    await fetchPage(session, [user(session, 9, {summary:{text:'Saved', revision:2}}), user(session, 10)]);
    expect(summaries(session)).toEqual(['Saved', undefined]);
    const read = reads().length;
    push(session, prefix + 10, 'Pushed', 1);
    push(session, prefix + 9, 'Older', 1);
    expect(summaries(session)).toEqual(['Saved', 'Pushed']);
    push(session, prefix + 9, 'Newer', 3);
    expect(summaries(session)).toEqual(['Newer', 'Pushed']);
    await fetchPage(session, [user(session, 9, {summary:{text:'Saved', revision:2}}), user(session, 10)]);
    expect(summaries(session)).toEqual(['Newer', 'Pushed']);
    expect(reads()).toHaveLength(read + 1);
  });

function welcome() {
  socket.readyState = Socket.OPEN;
  socket.onopen?.();
  socket.message({type:'welcome', auth:{operator:{protocol_version:2, scheme:'hmac-sha256-v2',
    nonce:'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8', expires_at:Date.now() / 1000 + 10}}});
  socket.message({type:'snapshot', sessions:[composite, ordinary], events:[]});
}

test.each([['assistant chat', composite, 'input-', 'request-'], ['ordinary chat', ordinary, 'request-', 'input-']] as const)(
  'the %s reads only its own kind of identifier', async (_name, session, prefix, other) => {
    await fetchPage(session, [user(session, 9)]);
    push(session, other + 9, 'Another message', 5);
    expect(summaries(session)).toEqual([undefined]);
    push(session, prefix + 9, 'This message', 1);
    expect(summaries(session)).toEqual(['This message']);
  });

test.each(['a dropped connection', 'a refresh'])('%s forgets every pushed summary, and the next read brings the saved one back', async kind => {
  await fetchPage(ordinary, [user(ordinary, 9), user(ordinary, 10)]);
  push(ordinary, 'request-9', 'Pushed', 2);
  socket.message({type:'message.summary', stream_id:'thread:alpha', message_id:'message-1', summary:{text:'Thread push', revision:1}});
  if (kind === 'a refresh') stream.reconnectPentacleStream(); else socket.close();
  expect(stream.getPentacleStreamState().messageSummaries).toBeUndefined();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await fetchPage(ordinary, [user(ordinary, 9, {summary:{text:'Saved', revision:2}}), user(ordinary, 10)]);
  expect(summaries(ordinary)).toEqual(['Saved', undefined]);
});

test.each(['credential', 'endpoint'])('a %s change forgets pushed summaries', async kind => {
  await fetchPage(ordinary, [user(ordinary, 9)]);
  push(ordinary, 'request-9', 'Another account', 2);
  if (kind === 'credential') stream.setPentacleAuthToken('pentacle-auth-v2:' + Buffer.from(JSON.stringify({
    client_kind:'pentacle-mobile', credential_id:'123e4567-e89b-12d3-a456-426614174001',
    proof_key: Buffer.alloc(32, 9).toString('base64url'), version:2,
  })).toString('base64url'));
  else stream.setPentacleWsUrl('ws://other.example/ws');
  expect(stream.getPentacleStreamState().messageSummaries).toBeUndefined();
});
