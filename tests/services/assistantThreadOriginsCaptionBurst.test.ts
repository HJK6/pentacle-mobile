// A burst of question and reply pairs two seconds apart in the front desk chat: every reply's caption is
// proven within five minutes on one live connection, under the service's older-read limit or without it.
// Cases written by the phone faults seat for the stalled origin reader; taken in unchanged.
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
const answer = {...user(11), kind:'ASSIST_TEXT', message_id:'publication:answer', text:'Answer', publish_kind:'prose',
  reply_to_message_id:'input-10', raw:{assistant_composite:true, publish_kind:'prose',
    thread_origin:{direction:'from', thread_id:a, parent:{stream_id:primary, message_id:'input-10', daemon_seq:10, preview:'Private preview'}}}};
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
const changed = () => socket.message({type:'assistant.thread_origins.changed', stream_id:primary});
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


// Service rule (server.py _on_request_stream_events): six older reads per stream and minute, then an
// origin read is answered with no rows and complete:false.
const answered = new Set<string>();
let spent: number[] = [];
let history: Frame[] = [];
let limited = 0;
function serve() {
  for (const f of reads()) {
    if (answered.has(f.request_id)) continue;
    answered.add(f.request_id);
    if (f.before_daemon_seq === undefined) { reply(f, history.slice(-f.limit)); continue; }
    spent = spent.filter(t => t > Date.now() - 60_000);
    if (spent.length >= limit) { limited++; reply(f, [], {complete: !f.request_id.startsWith('assistant-origins-'), history_limited: true}); continue; }
    spent.push(Date.now());
    reply(f, history.filter(e => e.daemon_seq < f.before_daemon_seq && e.daemon_seq >= f.before_daemon_seq - f.limit));
  }
}
let first: Socket;
// The service sends a frame at least every ten seconds; without one the phone closes the socket itself.
async function run(ms: number) {
  for (let t = 0; t < ms; t += 100) {
    if (t % 10_000 === 0) socket.message({type: 'heartbeat', ts: Date.now()});
    serve(); await jest.advanceTimersByTimeAsync(100);
  }
  serve();
}
const pub = (seq: number, thread = a) => ({...answer, daemon_seq: seq, message_id: 'publication:' + seq, reply_to_message_id: 'input-' + (seq - 1),
  raw: {assistant_composite: true, publish_kind: 'prose', thread_origin: {direction: 'from', thread_id: thread,
    parent: {stream_id: primary, message_id: 'input-' + (seq - 1), daemon_seq: seq - 1, preview: 'Quote ' + (seq - 1)}}}});

let limit = 6;
// [pairs, journey, service limit per minute]
test.each([[1,'open',6],[6,'open',6],[12,'open',6],[6,'away',6],[12,'away',6],[6,'away',1e9],[12,'away',1e9]])('%i pairs, chat %s, limit %d', async (pairs, journey, max) => {
  answered.clear(); spent = []; limited = 0; first = socket; limit = max as number;
  history = [user(9), user(10), {...answer}];
  await fetchPage(history);
  let leave = stream.registerFocusedPentacleStream(primary);
  await run(3000);
  if (journey === 'away') leave();
  for (let i = 0; i < (pairs as number); i++) {
    for (const e of [user(12 + 2 * i, b), pub(13 + 2 * i, b)]) { history.push(e); socket.message({type: 'chat.event', event: e}); }
    await run(2000);
  }
  if (journey === 'away') leave = stream.registerFocusedPentacleStream(primary);
  await run(5000);
  const show = () => labels().map(l => l ? 'L' : '-').join('');
  const soon = show();
  await run(300_000);
  expect(socket).toBe(first);
  const later = show();
  console.log(JSON.stringify({pairs, journey, max, soon, later, reads: answered.size, limited}));
  expect(later).toBe('L'.repeat(3 + 2 * (pairs as number)));
  leave();
});

// Each reply queues the newest window again with a later bound. A queued window that another one covers is read
// once, by the window that covers it, not on its own: 12 pairs make three reads in the burst and one after it.
test('a burst reads each covered window once, through the window that covers it', async () => {
  answered.clear(); spent = []; limited = 0; first = socket; limit = 6;
  history = [user(9), user(10), {...answer}];
  await fetchPage(history);
  const leave = stream.registerFocusedPentacleStream(primary);
  await run(3000);
  for (let i = 0; i < 12; i++) {
    for (const e of [user(12 + 2 * i, b), pub(13 + 2 * i, b)]) { history.push(e); socket.message({type: 'chat.event', event: e}); }
    await run(2000);
  }
  await run(305_000);
  const windows = reads().filter(f => f.before_daemon_seq !== undefined).map(f => `${f.before_daemon_seq - f.limit}-${f.before_daemon_seq}`);
  expect(windows).toEqual(['9-14', '9-16', '9-18', '9-36']);
  expect(labels().map(l => l ? 'L' : '-').join('')).toBe('L'.repeat(27));
  expect(limited).toBe(0);
  leave();
});
