// The front desk chat on a weak connection: a plain socket close keeps the proven thread colours,
// a refresh never clears first and reads only the newest window, one read at a time.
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


test('a plain socket close keeps the colours; the same identity keeps them and re-reads the newest window once, another retires them', async () => {
  await fetchPage([user(9), user(10)]);
  socket.close();
  expect(labels()).toEqual([forThread(a), forThread(a)]);
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  expect(labels()).toEqual([forThread(a), forThread(a)]);
  await jest.advanceTimersByTimeAsync(1000);
  expect(reads()).toHaveLength(1);
  expect(latest()).toMatchObject({include_thread_origins:true, before_daemon_seq:11, limit:2});
  expect(labels()).toEqual([forThread(a), forThread(a)]);
  reply(latest(), [user(9), user(10, b)]);
  await Promise.resolve();
  expect(labels()).toEqual([forThread(a), forThread(b)]);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  expect(labels()).toEqual([forThread(a), forThread(b)]);
  welcome([{...session, session_generation:'successor'}]);
  expect(labels()).toEqual([undefined, undefined]);
});

test('the front desk identity holds through a plain close and moves on another generation, an explicit reconnect or an auth error, which also needs auth', async () => {
  await fetchPage([user(10)]);
  const held = stream.assistantHomeIdentity();
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await jest.advanceTimersByTimeAsync(1000);
  expect(stream.assistantHomeIdentity()).toBe(held);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome([{...session, session_generation:'successor'}]);
  const successor = stream.assistantHomeIdentity();
  expect(successor).not.toBe(held);
  stream.reconnectPentacleStream('refresh');
  const refreshed = stream.assistantHomeIdentity();
  expect(refreshed).not.toBe(successor);
  await jest.advanceTimersByTimeAsync(5000);
  welcome([{...session, session_generation:'successor'}]);
  expect(stream.assistantHomeIdentity()).not.toBe(refreshed);
  const proven = stream.assistantHomeIdentity();
  expect(stream.voiceTransportSnapshot()).toMatchObject({ready:true, authNeeded:false});
  // A revocation as it arrives: the state the earlier-history sheet test models (auth needed, identity retired).
  socket.message({type:'auth.error', error:'revoked'});
  expect(stream.assistantHomeIdentity()).not.toBe(proven);
  expect(stream.voiceTransportSnapshot()).toMatchObject({ready:false, authNeeded:true});
});

test('a second close before the next inventory still keeps the colours for the same identity', async () => {
  await fetchPage([user(10)]);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome(null);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  expect(labels()).toEqual([forThread(a)]);
  welcome();
  await jest.advanceTimersByTimeAsync(1000);
  expect(reads()).toHaveLength(1);
  expect(labels()).toEqual([forThread(a)]);
});

test.each(['liveness timeout', 'socket error then close'])('a %s keeps the colours for the same identity', async mode => {
  await fetchPage([user(10)]);
  if (mode === 'liveness timeout') {
    // An unanswered read and no inbound frame for the watchdog window: the phone closes the socket itself.
    const first = socket;
    const silent = stream.requestStreamEvents(primary, 100, {purpose:'focused-refetch'}).catch(() => []);
    await jest.advanceTimersByTimeAsync(35_000);
    await silent;
    expect(first.readyState).toBe(Socket.CLOSED);
    expect(socket).not.toBe(first);
  } else {
    socket.onerror?.();
    expect(labels()).toEqual([forThread(a)]);
    socket.close();
  }
  expect(labels()).toEqual([forThread(a)]);
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await jest.advanceTimersByTimeAsync(1000);
  expect(labels()).toEqual([forThread(a)]);
});

// The focused front desk's reconnect tail waits for the connection's inventory, so it carries its own labels.
test('with the front desk focused, the reconnect tail waits for the inventory and proves its own rows without a colour read', async () => {
  await fetchPage([user(9), user(10)]);
  stream.registerFocusedPentacleStream(primary);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome(null);
  expect(reads()).toHaveLength(0);
  socket.message({type:'snapshot', sessions:[session], events:[]});
  await jest.advanceTimersByTimeAsync(0);
  expect(reads()).toHaveLength(1);
  expect(latest()).toMatchObject({include_thread_origins:true, limit:300});
  expect(latest()).not.toHaveProperty('before_daemon_seq');
  reply(latest(), [user(9), user(10, b)]);
  await jest.advanceTimersByTimeAsync(1000);
  expect(reads().filter(f => f.request_id.startsWith('assistant-origins'))).toHaveLength(0);
  expect(labels()).toEqual([forThread(a), forThread(b)]);
});

test('when the labelled reconnect tail fails, the newest window is proven by a colour read at once', async () => {
  await fetchPage([user(9), user(10)]);
  stream.registerFocusedPentacleStream(primary);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await jest.advanceTimersByTimeAsync(0);
  expect(reads()).toHaveLength(1);
  reply(latest(), [], {type:'request_stream_events.error', error_code:'history_unavailable'});
  await jest.advanceTimersByTimeAsync(0);
  const colour = reads().filter(f => f.request_id.startsWith('assistant-origins'));
  expect(colour).toHaveLength(1);
  expect(colour[0]).toMatchObject({before_daemon_seq:11});
});

test('the mount fetch shares the held reconnect tail; a close before the inventory rejects it and the next connection reads again', async () => {
  await fetchPage([user(9), user(10)]);
  stream.registerFocusedPentacleStream(primary);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome(null);
  const mount = stream.requestStreamEvents(primary, 25, {purpose:'mount-fetch'});
  const outcome = mount.then(rows => rows.length, (error: Error) => error.message);
  expect(reads()).toHaveLength(0);
  socket.close();
  expect(await outcome).toBe('Pentacle stream disconnected');
  await jest.advanceTimersByTimeAsync(5000);
  welcome(null);
  const again = stream.requestStreamEvents(primary, 25, {purpose:'mount-fetch'})
    .then(rows => rows.map(e => e.daemon_seq), (error: Error) => error.message);
  socket.message({type:'snapshot', sessions:[session], events:[]});
  await jest.advanceTimersByTimeAsync(0);
  expect(reads()).toHaveLength(1);
  expect(latest()).toMatchObject({include_thread_origins:true, limit:300});
  reply(latest(), [user(9), user(10, b)]);
  expect(await again).toEqual([9, 10]);
});

test('a first snapshot without an inventory still sends the held reconnect tail', async () => {
  await fetchPage([user(9), user(10)]);
  stream.registerFocusedPentacleStream(primary);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome(null);
  expect(reads()).toHaveLength(0);
  socket.message({type:'snapshot', events:[]});
  await jest.advanceTimersByTimeAsync(0);
  expect(reads()).toHaveLength(1);
  expect(latest()).toMatchObject({limit:300});
});

test('a newest read sent before the inventory gets one colour read for its rows', async () => {
  await fetchPage([user(9), user(10)]);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome(null);
  const work = stream.requestStreamEvents(primary, 300, {purpose:'mount-fetch'});
  const tail = latest();
  expect(tail).not.toHaveProperty('include_thread_origins');
  reply(tail, [user(9), user(10)]);
  socket.message({type:'snapshot', sessions:[session], events:[]});
  await work;
  for (let i = 0; i < 3; i++) {
    await jest.advanceTimersByTimeAsync(0);
    const open = reads().filter(f => f.request_id.startsWith('assistant-origins')).at(-1);
    if (open) reply(open, [user(9), user(10, b)]);
  }
  await jest.advanceTimersByTimeAsync(1000);
  expect(reads().filter(f => f.request_id.startsWith('assistant-origins'))).toHaveLength(1);
  expect(labels()).toEqual([forThread(a), forThread(b)]);
});

test.each([
  ['a closed assistant', [{...session, status:'closed'}]],
  ['a changed permission', [{...session, capabilities:{protected_home_v1:true}}]],
  ['no assistant', []],
])('after a close, an inventory with %s retires the held colours', async (_name, sessions) => {
  await fetchPage([user(10)]);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome(sessions);
  expect(labels()).toEqual([undefined]);
});

test('a credential change while disconnected retires the held colours', async () => {
  await fetchPage([user(10)]);
  socket.close();
  expect(labels()).toEqual([forThread(a)]);
  stream.setPentacleAuthToken(credential(1));
  expect(labels()).toEqual([undefined]);
});

test.each([
  ['a publication', 11, () => socket.message({type:'chat.event', event:answer})],
  ['a changed notice', 10, () => changed()],
])('%s clears nothing and reads only the newest window', async (_name, newest, trigger) => {
  await fetchPage([user(9), user(10)]);
  await fetchPage([user(1)], 'older-page');
  const before = reads().length;
  trigger();
  await jest.advanceTimersByTimeAsync(1000);
  expect(labels().slice(0, 3)).toEqual([forThread(a), forThread(a), forThread(a)]);
  expect(reads()).toHaveLength(before + 1);
  const read = latest();
  expect(read).toMatchObject({include_thread_origins:true, before_daemon_seq:newest + 1, limit:newest});
  reply(read, newest === 11 ? [user(1), user(9, b), user(10, b), answer] : [user(1), user(9, b), user(10, b)]);
  await Promise.resolve();
  expect(labels().slice(0, 3)).toEqual([forThread(a), forThread(b), forThread(b)]);
});

test('the newest window ends at the newest row and leaves older rows as they were', async () => {
  await fetchPage([user(700), user(900)]);
  await fetchPage([user(10)], 'older-page');
  changed();
  const read = latest();
  expect(read).toMatchObject({before_daemon_seq:901, limit:201});
  reply(read, [user(10, b), user(900, b)]);
  await Promise.resolve();
  expect(labels()).toEqual([forThread(a), undefined, forThread(b)]);
});

test('a burst of three triggers gives two reads at most, one at a time', async () => {
  await fetchPage([user(10)]);
  const before = reads().length;
  changed(); changed(); changed();
  expect(reads()).toHaveLength(before + 1);
  reply(latest(), [user(10, b)]);
  await jest.advanceTimersByTimeAsync(0);
  expect(reads()).toHaveLength(before + 2);
  reply(latest(), [user(10)]);
  await jest.advanceTimersByTimeAsync(1000);
  expect(reads()).toHaveLength(before + 2);
  expect(labels()).toEqual([forThread(a)]);
});

// Trust ruling 5: a sweep that ends while connected without a complete answer for a window removes, once, the
// colours of the rows it could not confirm (the tiny build kept them).
test.each([{complete:false}, {rehydrate_failed:true}])('an incomplete answer (%j) ends the read and removes, once, what it could not confirm; no loop', async extra => {
  await fetchPage([user(10)]);
  const before = reads().length;
  changed();
  reply(latest(), [user(10, b)], extra);
  await jest.advanceTimersByTimeAsync(5000);
  expect(reads()).toHaveLength(before + 1);
  expect(labels()).toEqual([undefined]);
});

test('an error answer to a refresh retires every colour, older rows too', async () => {
  await fetchPage([user(900)]);
  await fetchPage([user(10)], 'older-page');
  changed();
  reply(latest(), [], {type:'request_stream_events.error', error_code:'thread_ledger_unauthorized'});
  await Promise.resolve();
  expect(labels()).toEqual([undefined, undefined]);
});

// Older corrections: every loaded window is re-proved, newest first, one read at a time.
const settle = () => jest.advanceTimersByTimeAsync(0);
// Older windows are proven only while the front desk chat is focused, a minute after the connection or the focus.
async function focusedForAMinute() {
  const release = stream.registerFocusedPentacleStream(primary);
  for (let t = 0; t < 60; t += 5) {
    socket.message({type:'pong'});
    await jest.advanceTimersByTimeAsync(5000);
  }
  return release;
}
async function twoWindows() {
  await fetchPage([user(900)]);
  await fetchPage([user(10)], 'older-page');
  expect(labels()).toEqual([forThread(a), forThread(a)]);
}

test('a correction made offline to an older window shows once the reconnected, focused front desk chat has stayed up for 60 seconds', async () => {
  await twoWindows();
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  stream.registerFocusedPentacleStream(primary);
  await jest.advanceTimersByTimeAsync(1000);
  expect(reads()).toHaveLength(1);
  expect(latest()).toMatchObject({include_thread_origins:true, before_daemon_seq:901, limit:1});
  reply(latest(), [user(900)]);
  await settle();
  await wait(55);
  expect(reads()).toHaveLength(1);
  await wait(5);
  expect(reads()).toHaveLength(2);
  expect(latest()).toMatchObject({include_thread_origins:true, before_daemon_seq:11, limit:1});
  reply(latest(), [user(10, b)]);
  await settle();
  expect(labels()).toEqual([forThread(b), forThread(a)]);
  await jest.advanceTimersByTimeAsync(5000);
  expect(reads()).toHaveLength(2);
});

test('the changed notice re-proves older windows newest first and keeps every colour until its window answers', async () => {
  await twoWindows();
  await focusedForAMinute();
  const before = reads().length;
  changed();
  expect(reads()).toHaveLength(before + 1);
  expect(latest()).toMatchObject({before_daemon_seq:901});
  reply(latest(), [user(900, b)]);
  await settle();
  expect(labels()).toEqual([forThread(a), forThread(b)]);
  expect(latest()).toMatchObject({before_daemon_seq:11});
  reply(latest(), [user(10, b)]);
  await settle();
  expect(labels()).toEqual([forThread(b), forThread(b)]);
  expect(reads()).toHaveLength(before + 2);
});

test('an older page overtaken by a trigger gets its labels from a read of its own window', async () => {
  await fetchPage([user(900)]);
  const older = stream.requestStreamEvents(primary, 100, {purpose:'older-page'});
  const olderRead = latest();
  changed();
  const sweep = latest();
  expect(sweep).not.toBe(olderRead);
  reply(olderRead, [user(10, b)]);
  await older;
  expect(labels()).toEqual([undefined, forThread(a)]);
  reply(sweep, [user(900)]);
  await settle();
  expect(latest()).toMatchObject({include_thread_origins:true, before_daemon_seq:11, limit:1});
  reply(latest(), [user(10, b)]);
  await settle();
  expect(labels()).toEqual([forThread(b), forThread(a)]);
});

test('a window that ends without a complete answer while connected loses its colours once, at the end of the sweep', async () => {
  await twoWindows();
  await focusedForAMinute();
  const before = reads().length;
  changed();
  reply(latest(), [user(900)]);
  await settle();
  reply(latest(), [user(10)], {complete:false});
  await settle();
  expect(labels()).toEqual([undefined, forThread(a)]);
  await jest.advanceTimersByTimeAsync(5000);
  expect(reads()).toHaveLength(before + 2);
});

test('a sweep cut by a close changes nothing', async () => {
  await twoWindows();
  await focusedForAMinute();
  changed();
  reply(latest(), [user(900, b)]);
  await settle();
  expect(latest()).toMatchObject({before_daemon_seq:11});
  socket.close();
  await settle();
  expect(labels()).toEqual([forThread(a), forThread(b)]);
});

// The service's temporary phone limit (server.py at bef8aebc, 6501 to 6515): six admitted older reads per stream
// and connection in 60 s; past that an answer has no rows, incomplete for origin reads and complete otherwise,
// and (from the 2026-12-24 service) history_limited true.
let admitted: number[] = [];
const served = new Map<string, number>();
function serviceReply(request: Frame, events: Frame[], field = false) {
  if (typeof request.before_daemon_seq === 'number') {
    const now = Date.now();
    const recent = admitted.filter(t => t > now - 60_000);
    if (recent.length >= 6) {
      const origin = String(request.request_id).startsWith('assistant-origins-');
      reply(request, [], {complete:!origin, ...(field && {history_limited:true})});
      return;
    }
    admitted = [...recent, now];
  }
  reply(request, events);
}
// A live service answers the phone's liveness pings, so a long wait does not close the connection.
async function wait(seconds: number) {
  for (let t = 0; t < seconds; t += 5) {
    socket.message({type:'pong'});
    await jest.advanceTimersByTimeAsync(5000);
  }
}
const originReadsSent = () => reads().filter(r => String(r.request_id).startsWith('assistant-origins-'));
const windowRows = (request: Frame, seqs: number[], thread: string) =>
  seqs.filter(seq => seq < request.before_daemon_seq && seq >= request.before_daemon_seq - request.limit).map(seq => user(seq, thread));
const older = () => stream.selectStreamSlice(stream.getPentacleStreamState(), primary).hasOlderHistoryPage;
const spread = (count: number) => Array.from({length:count}, (_, i) => 100 + i * 600);
// Answers every unanswered origin read as the service would, every five seconds; returns when each was sent.
async function serveOrigins(seqs: number[], seconds: number, thread = b, field = false) {
  for (let t = 0; t < seconds; t += 5) {
    for (const read of originReadsSent()) {
      if (served.has(read.request_id)) continue;
      served.set(read.request_id, Date.now());
      serviceReply(read, windowRows(read, seqs, thread), field);
    }
    await wait(5);
    expect(labels().every(Boolean)).toBe(true);
  }
  return [...served.values()];
}
const busiestMinute = (times: number[]) => Math.max(0, ...times.map(t => times.filter(u => u >= t && u < t + 60_000).length));

test('a sweep over eight loaded windows spends at most three older reads a minute and proves every window without losing a colour', async () => {
  admitted = []; served.clear();
  const seqs = spread(8);
  await fetchPage(seqs.map(seq => user(seq)));
  await focusedForAMinute();
  changed();
  const times = await serveOrigins(seqs, 240);
  expect(busiestMinute(times)).toBeLessThanOrEqual(3);
  expect(labels()).toEqual(seqs.map(() => forThread(b)));
});

test("the advisor's case: after a sweep's origin reads the user's own older page still finds rows and paging continues", async () => {
  admitted = []; served.clear();
  const seqs = spread(8);
  await fetchPage(seqs.map(seq => user(seq)));
  changed();
  await serveOrigins(seqs, 60);
  const page = stream.requestStreamEvents(primary, 100, {purpose:'older-page'});
  const request = reads().filter(r => !String(r.request_id).startsWith('assistant-origins-')).at(-1)!;
  expect(request.before_daemon_seq).toBe(100);
  serviceReply(request, Array.from({length:100}, (_, i) => user(i)));
  expect(await page).toHaveLength(100);
  expect(older()).toBe(true);
  expect(labels().every(Boolean)).toBe(true);
});

test('three changed notices in ten seconds keep every colour and stay within three origin reads a minute', async () => {
  admitted = []; served.clear();
  const seqs = spread(3);
  await fetchPage(seqs.map(seq => user(seq)));
  await focusedForAMinute();
  for (let n = 0; n < 3; n++) {
    changed();
    await serveOrigins(seqs, 5);
  }
  const times = await serveOrigins(seqs, 120);
  expect(busiestMinute(times)).toBeLessThanOrEqual(3);
  expect(labels()).toEqual(seqs.map(() => forThread(b)));
});

test('an origin answer marked history_limited is retried later, never taken as proof', async () => {
  admitted = [Date.now(), Date.now(), Date.now(), Date.now(), Date.now(), Date.now()]; served.clear();
  await fetchPage([user(10)]);
  changed();
  const first = await serveOrigins([10], 5, b, true);
  expect(first).toHaveLength(1);
  expect(labels()).toEqual([forThread(a)]);
  await serveOrigins([10], 120, b, true);
  expect(labels()).toEqual([forThread(b)]);
});

test.each([true, false])('an empty limited page (field %s) is a pause: it is sent, ends nothing, and a pull after the minute gets rows', async field => {
  admitted = []; served.clear();
  await fetchPage([user(5000)]);
  for (let n = 0; n < 6; n++) {
    const page = stream.requestStreamEvents(primary, 100, {purpose:'older-page'});
    const top = latest().before_daemon_seq;
    serviceReply(latest(), Array.from({length:100}, (_, i) => user(top - 100 + i)), field);
    await page;
  }
  const sent = reads().length;
  const seventh = stream.requestStreamEvents(primary, 100, {purpose:'older-page'});
  expect(reads()).toHaveLength(sent + 1);
  serviceReply(latest(), [], field);
  expect(await seventh).toEqual([]);
  expect(older()).toBe(true);
  await wait(70);
  const eighth = stream.requestStreamEvents(primary, 100, {purpose:'older-page'});
  const top = latest().before_daemon_seq;
  serviceReply(latest(), Array.from({length:100}, (_, i) => user(top - 100 + i)), field);
  expect(await eighth).toHaveLength(100);
});

test('seven quick pages against a service without a limit all arrive without a wait', async () => {
  await fetchPage([user(5000)]);
  for (let n = 0; n < 7; n++) {
    const sent = reads().length;
    const page = stream.requestStreamEvents(primary, 100, {purpose:'older-page'});
    expect(reads()).toHaveLength(sent + 1);
    const top = latest().before_daemon_seq;
    reply(latest(), Array.from({length:100}, (_, i) => user(top - 100 + i)));
    expect(await page).toHaveLength(100);
  }
  expect(older()).toBe(true);
});

test('a short page within the count is the real beginning of history and ends paging', async () => {
  admitted = []; served.clear();
  await fetchPage([user(500)]);
  const page = stream.requestStreamEvents(primary, 100, {purpose:'older-page'});
  serviceReply(latest(), [user(3), user(4)]);
  await page;
  expect(older()).toBe(false);
});

// The front desk's case (review 3b5bb51a): a sparse Status demand walks ordinary pages into the service's limit.
// A limited answer is a pause: the cursor and the way to older messages stay, and a later pull works.
const pageReads = () => reads().filter(r => !String(r.request_id).startsWith('assistant-origins-'));
async function sparseStatusWalk() {
  admitted = []; served.clear();
  await fetchPage([user(5000)]);
  for (let n = 0; n < 7; n++) {
    const sent = pageReads().length;
    const page = stream.requestStreamEvents(primary, 300, {purpose:'older-page'});
    if (pageReads().length > sent) {
      const read = pageReads().at(-1)!;
      serviceReply(read, Array.from({length:300}, (_, i) => user(read.before_daemon_seq - 300 + i)));
    }
    await page;
  }
  expect(older()).toBe(true);
}
async function chatPullsOlder() {
  const page = stream.requestStreamEvents(primary, 48, {purpose:'older-page'});
  const read = pageReads().at(-1)!;
  serviceReply(read, Array.from({length:48}, (_, i) => user(read.before_daemon_seq - 48 + i)));
  expect(await page).toHaveLength(48);
  expect(older()).toBe(true);
}

test('a sparse Status walk that reaches the limit pauses; the chat gets its older messages after the minute', async () => {
  await sparseStatusWalk();
  await serveOrigins([], 70);
  await chatPullsOlder();
});

test('a sparse Status walk that reaches the limit pauses; after a reconnect the chat gets its older messages at once', async () => {
  await sparseStatusWalk();
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  admitted = [];
  await jest.advanceTimersByTimeAsync(1000);
  await chatPullsOlder();
});

// The focused path: answers come in chunks of eight, as the service sends them.
function chunked(request: Frame, events: Frame[]) {
  for (let i = events.length; i > 0; i -= 8) socket.message({type:'request_stream_events.chunk', stream_id:request.stream_id,
    request_id:request.request_id, session_generation:session.session_generation, events:events.slice(Math.max(0, i - 8), i)});
  socket.message({type:'request_stream_events.ok', stream_id:request.stream_id, request_id:request.request_id,
    session_generation:session.session_generation, events:[], complete:true});
}
const tailReads = () => reads().filter(r => !String(r.request_id).startsWith('assistant-origins-') && typeof r.before_daemon_seq !== 'number');
async function serveFocused(rows: Frame[], seconds: number, thread = a) {
  for (let t = 0; t < seconds; t += 5) {
    for (const read of reads()) {
      if (served.has(read.request_id)) continue;
      served.set(read.request_id, Date.now());
      if (String(read.request_id).startsWith('assistant-origins-')) reply(read, windowRows(read, rows.map(r => r.daemon_seq), thread));
      else chunked(read, rows.filter(r => typeof read.before_daemon_seq !== 'number' || r.daemon_seq < read.before_daemon_seq).slice(-(read.limit ?? 300)));
    }
    await wait(5);
  }
}

test('a focused reconnect re-proves every loaded window even when the tail answer lands with the inventory', async () => {
  admitted = []; served.clear();
  const history = (thread: string) => Array.from({length:600}, (_, i) => user((i + 1) * 3, thread));
  const release = stream.registerFocusedPentacleStream(primary);
  const mount = stream.requestStreamEvents(primary, 25, {purpose:'mount-fetch'});
  await serveFocused(history(a), 10);
  await mount;
  for (let n = 0; n < 2; n++) {
    const older = stream.requestStreamEvents(primary, 300, {purpose:'older-page'});
    await serveFocused(history(a), 5);
    await older;
  }
  expect(labels().length).toBeGreaterThan(500);
  expect(labels().every(label => JSON.stringify(label) === JSON.stringify(forThread(a)))).toBe(true);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  // The tail read of the new connection is answered at once, in the same turn as its inventory.
  welcome();
  await serveFocused(history(b), 240, b);
  expect(labels().every(label => JSON.stringify(label) === JSON.stringify(forThread(b)))).toBe(true);
  release();
});

test('one newest-window read per reconnect for the focused front desk: the catch-up shares the refetch', async () => {
  admitted = []; served.clear();
  const rows = Array.from({length:40}, (_, i) => user(i + 1));
  const release = stream.registerFocusedPentacleStream(primary);
  const mount = stream.requestStreamEvents(primary, 25, {purpose:'mount-fetch'});
  await serveFocused(rows, 20);
  await mount;
  // Opening the chat: the small first paint and then the newest window; no third read.
  expect(tailReads().map(r => r.limit)).toEqual([25, 300]);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await serveFocused(rows, 20);
  // The new connection's reads only: its focused refetch, and no catch-up of the same window.
  expect(tailReads().map(r => r.limit)).toEqual([300]);
  release();
});

test('a focused reconnect proves each loaded row in one colour read, not again for the tail answer', async () => {
  admitted = []; served.clear();
  const rows = Array.from({length:600}, (_, i) => user(i + 1));
  const release = stream.registerFocusedPentacleStream(primary);
  const mount = stream.requestStreamEvents(primary, 25, {purpose:'mount-fetch'});
  await serveFocused(rows, 10);
  await mount;
  const older = stream.requestStreamEvents(primary, 300, {purpose:'older-page'});
  await serveFocused(rows, 5);
  await older;
  expect(loaded()).toHaveLength(600);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await serveFocused(rows, 240);
  const proven = originReadsSent().flatMap(r => Array.from({length:r.limit}, (_, i) => r.before_daemon_seq - 1 - i));
  expect(proven.length).toBeGreaterThan(0);
  expect(new Set(proven).size).toBe(proven.length);
  expect(labels().every(label => JSON.stringify(label) === JSON.stringify(forThread(a)))).toBe(true);
  release();
});

// The lead's ruling on bytes: on a reconnect the newest window at once; the older windows only after the
// connection has stayed up for 60 seconds without a break, then paced; a changed notice sweeps at once.
async function reconnectWithEight() {
  admitted = []; served.clear();
  const seqs = spread(8);
  await fetchPage(seqs.map(seq => user(seq)));
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  return seqs;
}

test('a reconnect with eight loaded windows reads only the newest colour window in the first 60 seconds', async () => {
  const seqs = await reconnectWithEight();
  await serveOrigins(seqs, 55);
  expect(originReadsSent().map(r => r.before_daemon_seq)).toEqual([seqs.at(-1)! + 1]);
  expect(labels().at(-1)).toEqual(forThread(b));
});

test('a drop at 50 seconds and a new connection do not read the older windows', async () => {
  const seqs = await reconnectWithEight();
  await serveOrigins(seqs, 50);
  const first = originReadsSent().map(r => r.before_daemon_seq);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await serveOrigins(seqs, 50);
  const second = originReadsSent().map(r => r.before_daemon_seq);
  expect(first).toEqual([seqs.at(-1)! + 1]);
  expect(second).toEqual([seqs.at(-1)! + 1]);
});

test('after 60 seconds with the connection up and the chat focused the older windows follow at the paced rate', async () => {
  const seqs = await reconnectWithEight();
  const release = stream.registerFocusedPentacleStream(primary);
  const connected = Date.now();
  const times = await serveOrigins(seqs, 300);
  expect(originReadsSent()).toHaveLength(8);
  expect(times.slice(1).every(t => t >= connected + 60_000)).toBe(true);
  expect(busiestMinute(times)).toBeLessThanOrEqual(3);
  expect(labels()).toEqual(seqs.map(() => forThread(b)));
  release();
});

test('a changed notice inside the first 60 seconds reads the newest window at once and leaves the older ones to the clock', async () => {
  const seqs = await reconnectWithEight();
  const release = stream.registerFocusedPentacleStream(primary);
  const connected = Date.now();
  await serveOrigins(seqs, 10);
  expect(perWindow(seqs)).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
  changed();
  await serveOrigins(seqs, 40);
  expect(perWindow(seqs)).toEqual([0, 0, 0, 0, 0, 0, 0, 2]);
  const times = await serveOrigins(seqs, 250);
  expect(perWindow(seqs)).toEqual([1, 1, 1, 1, 1, 1, 1, 2]);
  expect(times.slice(2).every(t => t >= connected + 60_000)).toBe(true);
  expect(busiestMinute(times)).toBeLessThanOrEqual(3);
  expect(labels()).toEqual(seqs.map(() => forThread(b)));
  release();
});

// The lead's focus ruling: the newest window at once on a reconnect, the first inventory and every changed notice;
// older loaded windows only while the front desk chat is focused, due on a connection, a focus or a notice, and
// started once the connection has been up and the chat focused for 60 seconds, counted from the latest of those or
// from the end of the previous older sweep.
const perWindow = (seqs: number[]) => seqs.map(seq => originReadsSent().filter(r => r.before_daemon_seq === seq + 1).length);

test('idle with eight windows: one colour read per reconnect and per notice, nothing more over several minutes', async () => {
  const seqs = await reconnectWithEight();
  await serveOrigins(seqs, 120);
  changed();
  await serveOrigins(seqs, 180);
  expect(perWindow(seqs)).toEqual([0, 0, 0, 0, 0, 0, 0, 2]);
});

test('gaining focus starts the 60 seconds for the older windows', async () => {
  const seqs = await reconnectWithEight();
  await serveOrigins(seqs, 90);
  expect(perWindow(seqs)).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
  const release = stream.registerFocusedPentacleStream(primary);
  const focused = Date.now();
  const times = await serveOrigins(seqs, 300);
  expect(perWindow(seqs)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
  expect(times.slice(1).every(t => t >= focused + 60_000)).toBe(true);
  release();
});

test('three notices in ten seconds while focused: one newest read each and one older sweep after the 60 seconds', async () => {
  admitted = []; served.clear();
  const seqs = spread(8);
  await fetchPage(seqs.map(seq => user(seq)));
  const release = stream.registerFocusedPentacleStream(primary);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  const up = Date.now();
  await serveFocused(seqs.map(seq => user(seq)), 10, b);
  for (let n = 0; n < 3; n++) { changed(); await serveFocused(seqs.map(seq => user(seq)), 5, b); }
  expect(perWindow(seqs)).toEqual([0, 0, 0, 0, 0, 0, 0, 3]);
  await serveFocused(seqs.map(seq => user(seq)), 300, b);
  expect(perWindow(seqs)).toEqual([1, 1, 1, 1, 1, 1, 1, 3]);
  const older = originReadsSent().filter(r => r.before_daemon_seq !== seqs.at(-1)! + 1);
  expect(older.every(r => served.get(r.request_id)! >= up + 60_000)).toBe(true);
  expect(labels()).toEqual(seqs.map(() => forThread(b)));
  release();
});

test('a drop cancels the due older sweep and the next connection starts the 60 seconds again', async () => {
  admitted = []; served.clear();
  const seqs = spread(8);
  await fetchPage(seqs.map(seq => user(seq)));
  const release = stream.registerFocusedPentacleStream(primary);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await serveFocused(seqs.map(seq => user(seq)), 10, b);
  changed();
  await serveFocused(seqs.map(seq => user(seq)), 40, b);
  expect(perWindow(seqs)).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  const up = Date.now();
  await serveFocused(seqs.map(seq => user(seq)), 10, b);
  changed();
  await serveFocused(seqs.map(seq => user(seq)), 40, b);
  expect(perWindow(seqs)).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
  await serveFocused(seqs.map(seq => user(seq)), 250, b);
  expect(perWindow(seqs)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
  const older = originReadsSent().filter(r => r.before_daemon_seq !== seqs.at(-1)! + 1);
  expect(older.every(r => served.get(r.request_id)! >= up + 60_000)).toBe(true);
  release();
});
