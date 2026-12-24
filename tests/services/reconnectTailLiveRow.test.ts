// A new connection's newest read and a live row that overtakes its answer: every row missed during the drop arrives.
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
const primary = 'home:assistant';
const session = {stream_id: primary, session_kind:'assistant_composite', host:'home', provider:'composite',
  session_name:'assistant', session_generation:'fixture-generation', online:true, bootstrap_state:'ready'};
const row = (seq: number) => ({
  ...session, session_id:primary, kind: seq % 2 ? 'USER' : 'ASSIST_TEXT', text:'Made-up row ' + seq, daemon_seq:seq,
  message_id:'row-' + seq, timestamp:new Date(Date.parse('2026-12-23T05:00:00.000Z') + seq * 1000).toISOString(),
  raw:{assistant_composite:true},
});
const rows = (first: number, last: number) => Array.from({length:last - first + 1}, (_, i) => row(first + i));
const original = global.WebSocket;
let socket: Socket;
let stream: typeof import('../../src/services/pentacleStream');
let unsubscribe: () => void;
const reads = () => socket.sent.filter(f => f.type === 'request_stream_events' && f.before_daemon_seq === undefined);
const held = () => stream.getPentacleStreamState().events.filter(e => e.stream_id === primary)
  .map(e => e.daemon_seq).sort((x, y) => x - y);
function welcome() {
  socket.readyState = Socket.OPEN;
  socket.onopen?.();
  socket.message({type:'welcome', auth:{operator:{protocol_version:2, scheme:'hmac-sha256-v2',
    nonce:'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8', expires_at:Date.now() / 1000 + 10}}});
  socket.message({type:'snapshot', sessions:[session], events:[]});
}
// Chunks of eight, newest first, as the service sends them.
function answer(request: Frame, events: Frame[]) {
  const frame = {stream_id:primary, request_id:request.request_id, session_generation:session.session_generation};
  for (let i = events.length; i > 0; i -= 8)
    socket.message({type:'request_stream_events.chunk', ...frame, events:events.slice(Math.max(0, i - 8), i)});
  socket.message({type:'request_stream_events.ok', ...frame, events:[], complete:true});
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  global.WebSocket = Socket as unknown as typeof WebSocket;
  stream = require('../../src/services/pentacleStream');
  stream.setPentacleAuthToken(credential);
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

test.each([false, true])('ten rows missed in a drop are all present after the reconnect read (a live row before its answer: %s)', async overtaken => {
  const release = stream.registerFocusedPentacleStream(primary);
  const opened = stream.requestStreamEvents(primary, 300, {purpose:'mount-fetch'});
  answer(reads().at(-1)!, rows(1, 40));
  await opened;
  expect(held()).toEqual(rows(1, 40).map(e => e.daemon_seq));

  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await jest.advanceTimersByTimeAsync(0);
  expect(reads()).toHaveLength(1);
  expect(reads()[0]).toMatchObject({stream_id:primary, limit:300});
  if (overtaken) {
    socket.message({type:'chat.event', event:row(51)});
    await jest.advanceTimersByTimeAsync(1000);
    expect(held()).toEqual(rows(1, 40).map(e => e.daemon_seq));
  }
  // The service took its page before the live row was saved.
  answer(reads()[0], rows(1, 50));
  await jest.advanceTimersByTimeAsync(5000);

  expect(held()).toEqual(rows(1, overtaken ? 51 : 50).map(e => e.daemon_seq));
  release();
});

const live = (event: Frame) => socket.message({type:'chat.event', event});
const seqs = (events: Frame[]) => events.map(e => e.daemon_seq);
const allReads = () => socket.sent.filter(f => f.type === 'request_stream_events');
const shown = (id = primary) => (require('pentacle-chat-core') as typeof import('pentacle-chat-core')).selectSessionDetail(
  stream.getPentacleStreamState(), id, {visibleCount:'all', emitRenderTelemetry:false})?.transcriptItems ?? [];
const texts = (id = primary) => shown(id).map(item => item.text);
const written = (first: number, last: number) => rows(first, last).map(e => e.text);
const textOf = (seq: number) => stream.getPentacleStreamState().events.find(e => e.stream_id === primary && e.daemon_seq === seq)?.text;
const older = () => stream.selectStreamSlice(stream.getPentacleStreamState(), primary).hasOlderHistoryPage;
const settle = (ms = 1000) => jest.advanceTimersByTimeAsync(ms);

const ordinary = 'home:codex:one';
const chat = {stream_id:ordinary, host:'home', provider:'codex', session_name:'one'};
const own = (first: number, last: number): Frame[] => rows(first, last).map(({daemon_seq, text, timestamp, kind}) =>
  ({...chat, daemon_seq, text, timestamp, kind:kind === 'USER' ? 'USER' : 'ASSIST'}));
const heldOf = (id: string) => stream.getPentacleStreamState().events.filter(e => e.stream_id === id && !e.client_origin)
  .map(e => e.daemon_seq).sort((x, y) => x - y);
const list = (extra: Frame = {}) => socket.message({type:'session.inventory', sessions:[session, {...chat, online:true, ...extra}]});
const last = (request: Frame, events: Frame[], extra: Frame = {}) => socket.message({type:'request_stream_events.ok',
  stream_id:request.stream_id, request_id:request.request_id, events, complete:true, ...extra});
const piece = (request: Frame, events: Frame[], extra: Frame = {}) => socket.message({type:'request_stream_events.chunk',
  stream_id:request.stream_id, request_id:request.request_id, events, ...extra});
// An ordinary chat holding rows 1 to 40, and its next newest read on its way.
async function ordinaryRead(asked: Frame = {}) {
  list(asked);
  const release = stream.registerFocusedPentacleStream(ordinary);
  const opened = stream.requestStreamEvents(ordinary, 300, {purpose:'focused-refetch'});
  last(reads().at(-1)!, own(1, 40));
  await opened;
  await settle(0);
  const again = stream.requestStreamEvents(ordinary, 300, {purpose:'focused-refetch'});
  return {release, again, request:reads().at(-1)!};
}

async function openWith(events: Frame[]) {
  const release = stream.registerFocusedPentacleStream(primary);
  const opened = stream.requestStreamEvents(primary, 300, {purpose:'mount-fetch'});
  answer(reads().at(-1)!, events);
  await opened;
  await settle(0);
  return release;
}
async function drop() {
  socket.close();
  await settle(5000);
}
async function reconnect() {
  await drop();
  welcome();
  await settle(0);
}

test('a live row between two chunks of the answer, and a second one before its end, lose nothing', async () => {
  const release = await openWith(rows(1, 40));
  await reconnect();
  const request = reads()[0];
  const frame = {stream_id:primary, request_id:request.request_id, session_generation:session.session_generation};
  socket.message({type:'request_stream_events.chunk', ...frame, events:rows(43, 50)});
  live(row(51));
  await settle(100);
  socket.message({type:'request_stream_events.chunk', ...frame, events:rows(35, 42)});
  live(row(52));
  await settle(100);
  socket.message({type:'request_stream_events.ok', ...frame, events:rows(1, 34), complete:true});
  await settle();
  expect(held()).toEqual(seqs(rows(1, 52)));
  expect(texts()).toEqual(written(1, 52));
  release();
});

test.each([false, true])('after the reconnect answer (a live row before it: %s) the read is answered: one read, covered, start of history known', async overtaken => {
  const release = await openWith(rows(1, 40));
  await reconnect();
  if (overtaken) live(row(51));
  await settle(100);
  answer(reads()[0], rows(1, 50));
  await settle(5000);
  expect(allReads()).toHaveLength(1);
  const bucket = stream.getPentacleStreamState().eventBucketsByStream?.[primary];
  expect(bucket?.requestsByWindow?.['current-tail']?.status).toBe('ready');
  expect(bucket?.coverageByWindow?.['current-tail']).toMatchObject({complete:true, requestLimit:300, cursor:1});
  expect(older()).toBe(false);
  release();
});

test('a late answer of an earlier connection is refused whole; the present one brings the missed rows', async () => {
  const release = await openWith(rows(1, 40));
  await reconnect();
  const earlier = socket, late = reads()[0];
  await reconnect();
  expect(socket).not.toBe(earlier);
  live(row(51));
  await settle(100);
  const before = held();
  answer(late, rows(1, 50));
  const present = socket;
  socket = earlier;
  answer(late, rows(1, 50));
  socket = present;
  await settle(100);
  expect(held()).toEqual(before);
  answer(reads()[0], rows(1, 50));
  await settle();
  expect(held()).toEqual(seqs(rows(1, 51)));
  release();
});

// The session an overtaken answer belongs to: the one it names, else the one at asking, must equal the present one.
const known = session.session_generation;
test.each([
  ['named and the same', {asked:known, now:known, named:known}, true],
  ['not named, the same at asking', {asked:known, now:known}, true],
  ['unknown at asking, now and in the answer', {}, true],
  ['named and another', {asked:known, now:known, named:'earlier-generation'}, false],
  ['not named, another since it was asked', {asked:known, now:'successor'}, false],
  ['not named, unknown at asking and known now', {now:known}, false],
  ['not named, known at asking and unknown now', {asked:known}, false],
  ['named, unknown now', {named:known}, false],
] as [string, {asked?: string; now?: string; named?: string}, boolean][])(
'an overtaken answer whose session is %s (%j): merged %s', async (_, {asked, now, named}, merged) => {
  const {release, again, request} = await ordinaryRead(asked ? {session_generation:asked} : {});
  list(now ? {session_generation:now} : {});
  live(own(51, 51)[0]);
  await settle(100);
  expect(heldOf(ordinary)).toEqual(seqs([...rows(1, 40), row(51)]));
  last(request, own(1, 50), named ? {session_generation:named} : {});
  await again;
  expect(heldOf(ordinary)).toEqual(seqs(merged ? rows(1, 51) : [...rows(1, 40), row(51)]));
  expect(texts(ordinary)).toEqual(merged ? written(1, 51) : [...written(1, 40), row(51).text]);
  release();
});

// Every piece counts, not only the last one.
test.each([
  ['the first piece names another session', false, {session_generation:'earlier-generation'}, {session_generation:known}],
  ['only the first piece names one, another', false, {session_generation:'earlier-generation'}, {}],
  ['only the first piece names one, the present', true, {session_generation:known}, {}],
  ['a piece names another chat', false, {stream_id:'home:codex:two', session_generation:known}, {session_generation:known}],
  ['a piece carries a row of another chat', false,
    {session_generation:known, events:[{...own(50, 50)[0], stream_id:'home:codex:two'}]}, {session_generation:known}],
] as [string, boolean, Frame, Frame][])('an overtaken answer in pieces where %s: merged %s', async (_, merged, first, end) => {
  const {release, again, request} = await ordinaryRead({session_generation:known});
  live(own(51, 51)[0]);
  await settle(100);
  piece(request, own(43, 50), first);
  last(request, own(1, 42), end);
  await again;
  expect(heldOf(ordinary)).toEqual(seqs(merged ? rows(1, 51) : [...rows(1, 40), row(51)]));
  expect(texts(ordinary)).toEqual(merged ? written(1, 51) : [...written(1, 40), row(51).text]);
  release();
});

// An app opened on an ordinary chat: its read goes out before the first session list, and the answer names the generation.
test('a read sent before the session list brings its rows when the list and a live row come before its answer', async () => {
  await drop();
  const release = stream.registerFocusedPentacleStream(ordinary);
  const send = socket.message.bind(socket);
  let snapshot: Frame | undefined;
  socket.message = data => { if (data.type === 'snapshot') snapshot = data; else send(data); };
  welcome();
  await settle(0);
  expect(stream.getPentacleStreamState().sessions.some(item => item.stream_id === ordinary)).toBe(false);
  const request = reads().filter(r => r.stream_id === ordinary);
  expect(request).toHaveLength(1);
  send({...snapshot!, sessions:[session, {...chat, online:true, session_generation:'first-known'}]});
  live(own(51, 51)[0]);
  await settle(100);
  last(request[0], own(1, 50), {session_generation:'first-known'});
  await settle();
  expect(heldOf(ordinary)).toEqual(seqs(rows(1, 51)));
  expect(texts(ordinary)).toEqual(written(1, 51));
  release();
});

test('an overtaken answer for a chat that left the session list is refused whole', async () => {
  const release = await openWith(rows(1, 40));
  await reconnect();
  const request = reads()[0];
  live(row(51));
  await settle(100);
  const before = held();
  socket.message({type:'session.inventory', sessions:[]});
  answer(request, rows(1, 50));
  await settle(100);
  expect(held()).toEqual(before);
  release();
});

test.each([
  ['is incomplete', {complete:false}],
  ['says the history could not be read', {rehydrate_failed:true}],
])('an overtaken answer that %s is refused whole', async (_, extra) => {
  const release = await openWith(rows(1, 40));
  await reconnect();
  live(row(51));
  await settle(100);
  last(reads()[0], rows(1, 50), {session_generation:known, ...extra});
  expect(stream.getPentacleStreamState().eventBucketsByStream?.[primary]?.requestsByWindow?.['current-tail']?.status).toBe('error');
  await settle(100);
  expect(held()).toEqual(seqs(rows(1, 40)));
  release();
});

test('an overtaken answer without rows changes no row', async () => {
  const release = await openWith(rows(1, 40));
  await reconnect();
  live(row(51));
  await settle(100);
  last(reads()[0], [], {session_generation:known});
  await settle(100);
  expect(held()).toEqual(seqs(rows(1, 40)));
  expect(reads()).toHaveLength(2);
  answer(reads()[1], [...rows(1, 40), row(51)]);
  await settle(100);
  expect(held()).toEqual(seqs([...rows(1, 40), row(51)]));
  expect(texts()).toEqual([...written(1, 40), row(51).text]);
  release();
});

test('the last piece may come while live rows still wait to be stored', async () => {
  const {release, again, request} = await ordinaryRead();
  const assist = (seq: number) => ({...own(seq, seq)[0], kind:'ASSIST'});
  for (const seq of [51, 52, 53, 54]) live(assist(seq));
  // No timer has run: the first rows are stored, the last one waits.
  expect(heldOf(ordinary)).toContain(51);
  expect(heldOf(ordinary)).not.toContain(54);
  piece(request, own(43, 50));
  last(request, own(1, 42));
  await again;
  await settle();
  expect(heldOf(ordinary)).toEqual(seqs(rows(1, 54)));
  expect(texts(ordinary)).toEqual(written(1, 54));
  release();
});

test.each([false, true])('a live row right after the last piece joins (another one before it: %s)', async before => {
  const {release, again, request} = await ordinaryRead();
  if (before) { live(own(51, 51)[0]); await settle(100); }
  last(request, own(1, 50));
  live(own(52, 52)[0]);
  await again;
  await settle();
  const expected = before ? rows(1, 52) : [...rows(1, 50), row(52)];
  expect(heldOf(ordinary)).toEqual(seqs(expected));
  expect(texts(ordinary)).toEqual(expected.map(e => e.text));
  release();
});

test('two sent messages that one row confirmed stay two bubbles, once each', async () => {
  const {release, again, request} = await ordinaryRead({working:true});
  const ids = ['First sent message', 'Second sent message'].map(text => stream.enqueueTurn(ordinary, text));
  stream.dispatchQueuedSendsByOptimisticId(ordinary, ids);
  for (const frame of socket.sent.filter(f => f.type === 'send'))
    socket.message({type:'send.result', request_id:frame.request_id, delivery:'landed', reason:'batch_submitted'});
  const both = {...own(51, 51)[0], text:'First sent message\nSecond sent message', timestamp:new Date().toISOString()};
  live(both);
  live({...own(53, 53)[0], timestamp:new Date(Date.now() + 1000).toISOString()});
  await settle(100);
  expect(heldOf(ordinary)).toContain(53);
  const sent = () => texts(ordinary).filter(text => String(text).includes('sent message'));
  expect(sent()).toEqual(['First sent message', 'Second sent message']);
  last(request, [...own(1, 50), both]);
  await again;
  expect(sent()).toEqual(['First sent message', 'Second sent message']);
  expect(texts(ordinary)).toEqual([...written(1, 50), 'First sent message', 'Second sent message', row(53).text]);
  release();
});

test('a sent message that only the overtaken answer confirms is one bubble', async () => {
  const {release, again, request} = await ordinaryRead();
  const id = stream.enqueueTurn(ordinary, 'A sent message');
  stream.dispatchQueuedSendsByOptimisticId(ordinary, [id]);
  live(own(53, 53)[0]);
  await settle(100);
  expect(heldOf(ordinary)).toContain(53);
  expect(shown(ordinary).filter(item => item.text === 'A sent message')).toHaveLength(1);
  last(request, [...own(1, 50), {...own(51, 51)[0], text:'A sent message', optimistic_id:id, timestamp:new Date().toISOString()}]);
  await again;
  const bubble = shown(ordinary).filter(item => item.text === 'A sent message');
  expect(bubble).toHaveLength(1);
  expect(bubble[0]).toMatchObject({optimisticId:id, correlatedDaemonSeq:51});
  release();
});

test('a held row keeps its newer text; one that grew during the drop gets the rest', async () => {
  const release = await openWith(rows(1, 40));
  await reconnect();
  live({...row(40), text:'Made-up row 40, finished'});
  live(row(51));
  await settle(100);
  expect(textOf(40)).toBe(row(40).text);
  answer(reads()[0], [...rows(1, 37), {...row(38), text:'Made-up row 38, finished'}, ...rows(39, 50)]);
  await settle();
  expect(textOf(40)).toBe('Made-up row 40, finished');
  expect(textOf(38)).toBe('Made-up row 38, finished');
  expect(held()).toEqual(seqs(rows(1, 51)));
  expect(texts()).toEqual([...written(1, 37), 'Made-up row 38, finished', row(39).text, 'Made-up row 40, finished', ...written(41, 51)]);
  release();
});

test('a held row that grew keeps the picture and the reply link the answer does not carry', async () => {
  const picture = {kind:'image', name:'made-up.png', mime:'image/png', url:'https://default.example/made-up.png'};
  const release = await openWith([...rows(1, 39), {...row(40), attachments:[picture], reply_to_message_id:'row-39'}]);
  const row40 = () => stream.getPentacleStreamState().events.find(e => e.stream_id === primary && e.daemon_seq === 40);
  expect(row40()).toMatchObject({attachments:[picture], reply_to_message_id:'row-39'});
  await reconnect();
  live(row(51));
  await settle(100);
  answer(reads()[0], [...rows(1, 39), {...row(40), text:'Made-up row 40, finished'}, ...rows(41, 50)]);
  await settle();
  expect(row40()).toMatchObject({text:'Made-up row 40, finished', attachments:[picture], reply_to_message_id:'row-39'});
  expect(shown().find(item => item.text === 'Made-up row 40, finished')?.attachments).toMatchObject([picture]);
  release();
});

test('a held row whose text differs from the answer in another way than by growing stays as held', async () => {
  const release = await openWith(rows(1, 40));
  await reconnect();
  live(row(51));
  await settle(100);
  answer(reads()[0], [...rows(1, 37), {...row(38), text:'Another text, longer than the held one'}, {...row(39), text:'Made-up'}, ...rows(40, 50)]);
  await settle();
  expect([38, 39].map(textOf)).toEqual([row(38).text, row(39).text]);
  expect(held()).toEqual(seqs(rows(1, 51)));
  release();
});

test('an overtaken foreground read brings the rows the chat lacks', async () => {
  const release = await openWith(rows(1, 40));
  const sent = reads().length;
  stream.__handlePentacleAppStateChangeForTests('background');
  stream.__handlePentacleAppStateChangeForTests('active');
  await settle(250);
  expect(reads()).toHaveLength(sent + 1);
  live(row(51));
  await settle(100);
  answer(reads().at(-1)!, rows(1, 50));
  await settle();
  expect(held()).toEqual(seqs(rows(1, 51)));
  expect(texts()).toEqual(written(1, 51));
  expect(allReads()).toHaveLength(sent + 1);
  release();
});

test('an overtaken read shared by the mount fetch serves both', async () => {
  const release = await openWith(rows(1, 40));
  await drop();
  welcome();
  const mount = stream.requestStreamEvents(primary, 25, {purpose:'mount-fetch'});
  await settle(0);
  expect(reads()).toHaveLength(1);
  live(row(51));
  await settle(100);
  answer(reads()[0], rows(1, 50));
  expect(seqs(await mount).sort((x, y) => x - y)).toEqual(seqs(rows(26, 50)));
  await settle();
  expect(held()).toEqual(seqs(rows(1, 51)));
  expect(texts()).toEqual(written(1, 51));
  expect(allReads()).toHaveLength(1);
  release();
});

test('a refused overtaken answer still hands its rows to the mount fetch that shares the read', async () => {
  const release = await openWith(rows(1, 40));
  await drop();
  welcome();
  const mount = stream.requestStreamEvents(primary, 25, {purpose:'mount-fetch'});
  await settle(0);
  expect(reads()).toHaveLength(1);
  live(row(51));
  await settle(100);
  last(reads()[0], rows(1, 50), {session_generation:'earlier-generation'});
  expect(seqs(await mount).sort((x, y) => x - y)).toEqual(seqs(rows(26, 50)));
  expect(held()).toEqual(seqs(rows(1, 40)));
  release();
});

// The service sends one last piece. Another one under the same request id must neither count twice nor decide for it.
test('of two last pieces under one request id only the one that fits its chat counts', async () => {
  const {release, again, request} = await ordinaryRead({session_generation:known});
  live(own(51, 51)[0]);
  await settle(100);
  last(request, [{...own(50, 50)[0], stream_id:'home:codex:two'}], {session_generation:'earlier-generation'});
  expect(heldOf(ordinary)).toEqual(seqs([...rows(1, 40), row(51)]));
  last(request, own(1, 50));
  await again;
  expect(heldOf(ordinary)).toEqual(seqs(rows(1, 51)));
  last(request, own(52, 60));
  await settle();
  expect(heldOf(ordinary)).toEqual(seqs(rows(1, 51)));
  expect(texts(ordinary)).toEqual(written(1, 51));
  release();
});

test('an overtaken follow-up read brings the rows the chat lacks and is not repeated', async () => {
  const opened = stream.requestStreamEvents(primary, 25, {purpose:'mount-fetch'});
  answer(reads().at(-1)!, rows(26, 50));
  await opened;
  await settle(0);
  expect(reads().map(r => r.limit)).toEqual([25, 300]);
  live(row(51));
  await settle(100);
  answer(reads()[1], rows(1, 50));
  await settle(5000);
  expect(held()).toEqual(seqs(rows(1, 51)));
  expect(texts()).toEqual(written(1, 51));
  expect(reads()).toHaveLength(2);
});

test('an ordinary chat, whose answers name no generation, gets its missed rows too', async () => {
  const {release, again, request:first} = await ordinaryRead();
  last(first, own(1, 40));
  await again;
  await drop();
  const send = socket.message.bind(socket);
  socket.message = data => send(data.type === 'snapshot' ? {...data, sessions:[session, {...chat, online:true}]} : data);
  welcome();
  await settle(0);
  expect(heldOf(ordinary)).toEqual(seqs(rows(1, 40)));
  const request = reads().filter(r => r.stream_id === ordinary);
  expect(request).toHaveLength(1);
  live(own(51, 51)[0]);
  await settle(100);
  last(request[0], own(1, 50));
  await settle();
  expect(heldOf(ordinary)).toEqual(seqs(rows(1, 51)));
  expect(texts(ordinary)).toEqual(written(1, 51));
  release();
});

test('labels and lead state of an overtaken answer apply as for an accepted one', async () => {
  const thread = 'thr-' + 'a'.repeat(32);
  const labelled = (seq: number, duty?: Frame): Frame => ({...row(seq), raw:{assistant_composite:true,
    thread_origin:{direction:'for', thread_ids:[thread], thread_id:thread, ...(duty && {duty})}}});
  const push = (seq: number, state: string, revision: number) => socket.message({type:'message.duty',
    stream_id:primary, message_id:'row-' + seq, duty:{thread_id:thread, state, revision}});
  const release = await openWith([...rows(1, 38), labelled(39)]);
  push(39, 'working', 2);
  const item = (seq: number) => shown().find(entry => entry.text === row(seq).text);
  expect(item(39)?.duty?.state).toBe('working');
  await reconnect();
  live(row(51));
  await settle(100);
  // Row 37 was linked and message 39 went back to the desk while the phone was away.
  answer(reads()[0], [...rows(1, 36), labelled(37), row(38), labelled(39), ...rows(40, 48), labelled(49, {state:'waiting', revision:1}), row(50)]);
  await settle();
  for (const seq of [37, 39, 49]) expect(item(seq)?.threadOrigin).toMatchObject({direction:'for', threadIds:[thread]});
  expect(item(39)?.duty?.state).toBeUndefined();
  expect(item(49)?.duty?.state).toBe('waiting');
  expect(allReads()).toHaveLength(1);
  release();
});

// More rows missed than one read brings: the rows below its page go and Load earlier goes on from the page.
test('more than 300 missed rows leave no hole when the live row comes after the read was sent', async () => {
  const release = await openWith(rows(1, 40));
  await reconnect();
  expect(reads()).toHaveLength(1);
  live(row(401));
  await settle(100);
  expect(held()).toEqual(seqs(rows(1, 40)));
  answer(reads()[0], rows(101, 400));
  await settle();
  expect(held()).toEqual(seqs(rows(101, 401)));
  expect(texts()).toEqual(written(101, 401));
  expect(older()).toBe(true);
  const page = stream.requestStreamEvents(primary, 300, {purpose:'older-page'});
  const request = allReads().at(-1)!;
  expect(request.before_daemon_seq).toBe(101);
  answer(request, rows(1, 100));
  await page;
  expect(held()).toEqual(seqs(rows(1, 401)));
  expect(older()).toBe(false);
  release();
});

// Sequence numbers do not tell missed rows from rows of other chats, so rows held at a drop are not cut for it.
test('rows held at a drop in which nothing was missed stay when a later full page starts above them', async () => {
  (await openWith(rows(1, 40)))();
  await reconnect();
  live(row(41));
  await settle(0);
  expect(reads().map(r => r.limit)).toEqual([25]);
  answer(reads()[0], rows(17, 41));
  for (const event of rows(42, 361)) live(event);
  await settle(1000);
  const read = stream.requestStreamEvents(primary, 300, {purpose:'focused-refetch'});
  answer(reads().at(-1)!, rows(62, 361));
  await read;
  expect(held()).toEqual(seqs(rows(1, 361)));
  expect(texts()).toEqual(written(1, 361));
});
