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
const changed = () => socket.message({type:'assistant.thread_origins.changed', stream_id:primary, refresh_only:true});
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


const publication = (seq = 11, thread = a, title = 'Reading plan') => ({
  ...answer, daemon_seq:seq, message_id:'publication:' + seq, text:'Plan ' + seq,
  raw:{assistant_composite:true, publish_kind:'prose', thread_origin:{direction:'from', thread_id:thread, title, color_key:'cyan'}},
});
const live = (event: Frame, fields: Frame = {}) => socket.message({type:'chat.event', thread_origins_v1:true, event, ...fields});
const named = (threadId = a, title = 'Reading plan') => ({direction:'from', threadId, title, colorKey:'cyan'});
const notice = (fields: Frame) => socket.message({type:'assistant.thread_origins.changed', stream_id:primary, ...fields});

test('a named publication never appears as an unlabelled history chunk', async () => {
  const post = {...answer, raw:{...answer.raw, thread_origin:{direction:'from', thread_id:a, title:'Reading plan'}}};
  const work = stream.requestStreamEvents(primary, 100, {purpose:'mount-fetch'});
  const read = latest();
  reply(read, [post], {type:'request_stream_events.chunk'});
  const visible = loaded().map(row => row.threadOrigin);
  reply(read, [user(10)]);
  await work;
  const expected = {direction:'from', threadId:a, title:'Reading plan'};
  expect(labels().at(-1)).toEqual(expected);
  expect(visible).toEqual(visible.length ? [expected] : []);
  expect(JSON.stringify(stream.getPentacleStreamState())).not.toContain('Reading plan');
});

test('a named publication after a plain piece waits for the verdict, which may reject its stale title', async () => {
  const work = stream.requestStreamEvents(primary, 100, {purpose:'mount-fetch'});
  const read = latest();
  reply(read, [user(12)], {type:'request_stream_events.chunk'});
  reply(read, [publication()], {type:'request_stream_events.chunk'});
  expect(loaded().map(row => row.text)).toEqual(['Request 12']);
  reply(read, [user(10)], {thread_origins_incomplete:true});
  expect(JSON.stringify(await work)).not.toContain('Reading plan');
  expect(loaded().map(row => row.text)).toEqual(['Request 10', 'Plan 11', 'Request 12']);
  expect(labels()).toEqual([undefined, undefined, undefined]);
});

test('Home publication arrives named immediately, in a batch and after a deferred focus flush without repair', async () => {
  const leave = stream.registerFocusedPentacleStream(primary);
  const snapshots: unknown[][] = [];
  const stop = stream.subscribePentacleStream(() => snapshots.push(labels()));
  const before = reads().length;
  live(publication());
  expect(labels()).toEqual([named()]);
  live(publication(12));
  await jest.advanceTimersByTimeAsync(500);
  expect(labels()).toEqual([named(), named()]);
  live(publication(13));
  leave();
  const release = stream.registerFocusedPentacleStream(primary);
  expect(labels()).toEqual([named(), named(), named()]);
  stop();
  expect(snapshots.flat().every(origin => !!origin)).toBe(true);
  expect(JSON.stringify(stream.getPentacleStreamState())).not.toContain('Reading plan');
  notice({refresh_only:true, publication_seq:13});
  expect(reads()).toHaveLength(before);
  notice({refresh_only:true, publication_seq:14});
  expect(reads()).toHaveLength(before + 1);
  release();
});

test('a marked publication does not fence a disjoint pending history page or accept its older name', async () => {
  const work = stream.requestStreamEvents(primary, 100, {purpose:'mount-fetch'});
  const read = latest();
  live(publication());
  reply(read, [user(10), publication(11, a, 'Old name')]);
  await work;
  expect(labels()).toEqual([forThread(a), named()]);
  expect(reads()).toHaveLength(1);
});

test.each(['tail', 'timeout'])('a queued publication remains named as a reconnect is decided by %s', async mode => {
  await fetchPage([user(10)]);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  live(publication());
  expect(labels()).toEqual([forThread(a)]);
  if (mode === 'tail') {
    const tail = reads().find(r => r.before_daemon_seq === undefined)!;
    reply(tail, [user(10)]);
    await jest.advanceTimersByTimeAsync(0);
  } else {
    for (let n = 0; n < 3; n++) {
      socket.message({type:'pong'});
      await jest.advanceTimersByTimeAsync(5000);
    }
  }
  expect(labels().at(-1)).toEqual(named());
});

test.each(['unmarked', 'stale frame', 'stale event', 'secondary', 'nonpublication', 'snapshot'])(
  'a %s frame cannot supply live evidence', async mode => {
    const event = {...publication(), ...(mode === 'secondary' && {stream_id:secondary}),
      ...(mode === 'stale event' && {session_generation:'old'}), ...(mode === 'nonpublication' && {message_id:'other'})};
    if (mode === 'snapshot') socket.message({type:'snapshot', sessions:[session], events:[event], thread_origins_v1:true});
    else live(event, {...(mode === 'unmarked' && {thread_origins_v1:false}), ...(mode === 'stale frame' && {session_generation:'old'})});
    await jest.advanceTimersByTimeAsync(500);
    expect(labels().filter(Boolean)).toEqual([]);
    expect(JSON.stringify(stream.getPentacleStreamState())).not.toContain('Reading plan');
  });

test('Home publication and input survive explicit refresh until fresh inventory proves a scope change', async () => {
  await fetchPage([user(10), publication()]);
  stream.reconnectPentacleStream('refresh');
  expect(labels()).toEqual([forThread(a), named()]);
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await jest.advanceTimersByTimeAsync(0);
  expect(labels()).toEqual([forThread(a), named()]);
  reply(latest(), [user(10, b), publication(11, b, 'Stale name')], {thread_origins_incomplete:true});
  await jest.advanceTimersByTimeAsync(0);
  expect(labels()).toEqual([forThread(a), named()]);
  socket.message({type:'session.inventory', sessions:[{...session, session_generation:'replacement'}]});
  expect(labels()).toEqual([undefined, undefined]);
});

test.each(['complete:false', 'timeout', 'history failure', 'unrelated denial'])(
  'Home publication keeps proof through %s until a verified omission', async scenario => {
    await fetchPage([user(10), publication()]);
    const expected = [forThread(a), named()];
    expect(labels()).toEqual(expected);
    const states: unknown[][] = [];
    const off = stream.subscribePentacleStream(() => states.push(labels()));
    if (scenario === 'unrelated denial') {
      const type = 'thread_ledger.thread.status';
      const work = stream.readThreadLedger({type, thread_id:b}, 'read-other');
      socket.message({type:type + '.error', request_id:'read-other', error_code:'thread_not_found'});
      await expect(work).rejects.toMatchObject({code:'thread_not_found'});
    } else {
      changed();
      const request = latest();
      expect(request.request_id).toMatch(/^assistant-origins-/);
      reply(request, [user(10, b), publication(11, b, 'Unverified')], scenario === 'timeout'
        ? {thread_origins_incomplete:true} : scenario === 'complete:false' ? {complete:false}
        : {type:'request_stream_events.error', error_code:'history_unavailable'});
    }
    await jest.advanceTimersByTimeAsync(500);
    off();
    for (const observed of states) expect(observed).toEqual(expected);
    expect(labels()).toEqual(expected);
    await fetchPage([user(10), {...publication(), raw:{assistant_composite:true, publish_kind:'prose'}}], 'focused-refetch');
    expect(labels()).toEqual([forThread(a), undefined]);
  });

test('Home publication survives list churn, filing, lead movement and finish until explicit redaction', async () => {
  await fetchPage([publication(), publication(12, b)]);
  const type = 'thread_ledger.thread.show';
  const overview = {thread_id:a, canonical_thread_id:a, title:'Reading plan', merged_into:null, state:'open'};
  const show = async (fields: Frame, request_id: string) => {
    const work = stream.readThreadLedger({type, thread_id:a, include_context:true}, request_id);
    socket.message({type:type + '.ok', request_id, ...overview, ...fields});
    await work;
  };
  const browse = 'thread_ledger.thread.list';
  const work = stream.readThreadLedger({type:browse, include_context:true, overview:true}, 'filtered');
  socket.message({type:browse + '.ok', request_id:'filtered', threads:[]});
  await work;
  const both = [named(), named(b)];
  expect(labels()).toEqual(both);
  await show({stream_id:primary, filing:{home_lane:'reading', color_key:'cyan', sequence:1}}, 'filed');
  expect(labels()).toEqual(both);
  await show({stream_id:primary, lead:{stream_id:'desk:other', generation:'new'}}, 'moved');
  expect(labels()).toEqual(both);
  await show({stream_id:primary, state:'finished'}, 'finished');
  expect(labels()).toEqual(both);
  await show({}, 'hidden');
  expect(labels()).toEqual([undefined, named(b)]);
});

test.each(['denial', 'merge'])('Home publication %s removes only that source and fences a late page', async scenario => {
  const posts = [publication(), publication(12, b, 'Other plan')];
  await fetchPage(posts);
  const late = stream.requestStreamEvents(primary, 100, {purpose:'focused-refetch'});
  const request = latest();
  const access = stream.threadAccess(a);
  if (scenario === 'merge') {
    notice({affected_thread_id:a});
    expect(latest()).toMatchObject({before_daemon_seq:12, limit:1, include_thread_origins:true});
  } else {
    const type = 'thread_ledger.thread.show';
    const work = stream.readThreadLedger({type, thread_id:a}, 'read-one');
    socket.message({type:type + '.error', request_id:'read-one', error_code:'thread_not_found'});
    await expect(work).rejects.toMatchObject({code:'thread_not_found'});
  }
  expect(access.current()).toBe(false);
  expect(labels()).toEqual([undefined, named(b, 'Other plan')]);
  reply(request, posts);
  await late;
  expect(labels()).toEqual([undefined, named(b, 'Other plan')]);
});

test.each([true, false])('scoped withdrawal downgrades only the quote with its parent loaded (%s)', async loadedParent => {
  const post = publication();
  const quoted = {...post, raw:{...post.raw, thread_origin:{...post.raw.thread_origin, parent:answer.raw.thread_origin.parent}}};
  const rows = [...(loadedParent ? [user(10)] : []), quoted, publication(900, b)];
  await fetchPage(rows);
  expect(labels().at(-2)).toMatchObject({...named(), parent:{daemonSeq:10}});
  const late = stream.requestStreamEvents(primary, 100, {purpose:'focused-refetch'});
  const request = latest();
  notice({affected_seqs:[10]});
  expect(latest()).toMatchObject({before_daemon_seq:12, limit:loadedParent ? 2 : 1});
  const expected = [...(loadedParent ? [undefined] : []), named(), named(b)];
  expect(labels()).toEqual(expected);
  reply(request, rows);
  await late;
  expect(labels()).toEqual(expected);
  notice({affected_seqs:[11]});
  expect(labels().slice(-2)).toEqual([undefined, named(b)]);
});

test('a matching advisory skips only live proof and a replay cannot undo withdrawal', async () => {
  live(publication());
  notice({refresh_only:true, publication_seq:11});
  expect(reads()).toHaveLength(0);
  await fetchPage([publication()]);
  notice({refresh_only:true, publication_seq:11});
  expect(latest().request_id).toMatch(/^assistant-origins-/);
  reply(latest(), [{...publication(), raw:{assistant_composite:true}}]);
  await jest.advanceTimersByTimeAsync(0);
  expect(labels()).toEqual([undefined]);
  live(publication());
  await jest.advanceTimersByTimeAsync(500);
  expect(labels()).toEqual([undefined]);
});

test('a scoped withdrawal fences a queued publication before the batch can be stored', async () => {
  live(publication());
  live(publication(12, b));
  notice({affected_seqs:[12]});
  await jest.advanceTimersByTimeAsync(500);
  expect(labels()).toEqual([named(), undefined]);
  expect(latest()).toMatchObject({before_daemon_seq:13, limit:1, include_thread_origins:true});
  reply(latest(), [publication(12, b, 'Corrected title')]);
  await jest.advanceTimersByTimeAsync(0);
  expect(labels()).toEqual([named(), named(b, 'Corrected title')]);
});

test.each([{affected_seqs:[]}, {affected_seqs:[11, 0]}, {affected_seqs:[1.5]}, {affected_thread_id:'invalid'},
  {refresh_only:true, affected_thread_id:a}, {publication_seq:11, affected_seqs:[11]},
  {affected_seqs:[11], affected_thread_id:a}])('invalid or conflicting withdrawal %j fails closed', async fields => {
  await fetchPage([publication(), publication(12, b)]);
  notice(fields);
  expect(labels()).toEqual([undefined, undefined]);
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

// Finding 7: the promise of a labelled tail belongs to one tail of one identity and ends when it settles. Without
// a labelled answer for the present identity the newest window gets a colour read at once.
const colourReads = () => reads().filter(f => f.request_id.startsWith('assistant-origins'));
async function focusedReconnect() {
  await fetchPage([user(9), user(10)]);
  stream.registerFocusedPentacleStream(primary);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
}
test.each([
  ['a successor front desk on the same connection, after the labelled tail', async () => {
    welcome();
    await jest.advanceTimersByTimeAsync(0);
    reply(latest(), [user(9), user(10)]);
    await jest.advanceTimersByTimeAsync(1000);
    expect(colourReads()).toHaveLength(0);
    socket.message({type:'snapshot', sessions:[{...session, session_generation:'successor'}], events:[]});
  }],
  ['a tail answered without labels before the first inventory', async () => {
    welcome(null);
    socket.message({type:'snapshot', events:[]});
    await jest.advanceTimersByTimeAsync(0);
    reply(latest(), [user(9), user(10)]);
    await jest.advanceTimersByTimeAsync(1000);
    socket.message({type:'snapshot', sessions:[session], events:[]});
  }],
  ['a labelled tail that answers incomplete', async () => {
    welcome();
    await jest.advanceTimersByTimeAsync(0);
    reply(latest(), [user(10)], {complete:false});
  }],
])('%s: the newest window gets one colour read at once', async (_name, path) => {
  await focusedReconnect();
  await path();
  await jest.advanceTimersByTimeAsync(1000);
  expect(colourReads()).toHaveLength(1);
  const read = colourReads()[0];
  expect(read).toMatchObject({include_thread_origins:true, before_daemon_seq:11});
  socket.message({type:'request_stream_events.ok', stream_id:primary, request_id:read.request_id,
    session_generation:stream.getPentacleStreamState().sessions.find(s => s.stream_id === primary)?.session_generation,
    events:[user(9, b), user(10, b)]});
  await jest.advanceTimersByTimeAsync(1000);
  expect(colourReads()).toHaveLength(1);
  expect(labels()).toEqual([forThread(b), forThread(b)]);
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

// Finding 16: only a mount fetch no larger than the focused tail shares the held tail.
test('a mount fetch larger than the focused tail does not share the held reconnect tail', async () => {
  await fetchPage([user(9), user(10)]);
  stream.registerFocusedPentacleStream(primary);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome(null);
  const mount = stream.requestStreamEvents(primary, 500, {purpose:'mount-fetch'})
    .then(rows => rows.map(e => e.daemon_seq), (error: Error) => error.message);
  expect(reads().map(r => r.limit)).toEqual([500]);
  reply(latest(), [user(9), user(10)]);
  expect(await mount).toEqual([9, 10]);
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
  // This snapshot lists no session, which takes the rows out. An empty chat reads its newest messages first.
  expect(loaded()).toHaveLength(0);
  expect(latest()).toMatchObject({limit:25});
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

test('first Home filing keeps a named publication two pages back through a newest-window refresh', async () => {
  const title = 'Earlier discussion';
  const earlier = {...answer, raw:{...answer.raw, thread_origin:{direction:'from', thread_id:a, title}}};
  await fetchPage([user(900, '')]);
  await fetchPage([user(10), earlier], 'older-page');
  const original = [forThread(a), {direction:'from', threadId:a, title}, undefined];
  expect(labels()).toEqual(original);

  // In the joint check, replay the service's first filing notice on this synthetic stream.
  const wire = process.env.TEST_HOME_FIRST_FILING;
  const notice = wire ? JSON.parse(wire) : {type:'assistant.thread_origins.changed', refresh_only:true};
  socket.message({...notice, stream_id:primary});
  expect(labels()).toEqual(original);
  expect(latest()).toMatchObject({before_daemon_seq:901, limit:1});
  const first = latest();
  reply(latest(), [user(900, b)]);
  await jest.advanceTimersByTimeAsync(0);
  expect(labels()).toEqual([original[0], original[1], forThread(b)]);

  changed();
  const late = latest();
  expect(late.request_id).not.toBe(first.request_id);
  socket.message({type:'assistant.thread_origins.changed', stream_id:primary});
  expect(labels()).toEqual([undefined, undefined, undefined]);
  reply(late, [user(900, b)]);
  await jest.advanceTimersByTimeAsync(0);
  expect(labels()).toEqual([undefined, undefined, undefined]);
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

test.each([{complete:false}, {rehydrate_failed:true}, {thread_origins_incomplete:true},
  {type:'request_stream_events.error', error_code:'history_unavailable'}])(
  'an incomplete answer (%j) neither replaces nor removes a destination, a complete withdrawal does', async extra => {
    await fetchPage([user(10)]);
    const before = reads().length;
    changed();
    reply(latest(), [user(10, b)], extra);
    await jest.advanceTimersByTimeAsync(5000);
    expect(reads()).toHaveLength(before + 1);
    expect(labels()).toEqual([forThread(a)]);
    changed();
    reply(latest(), [user(10, '')]);
    await jest.advanceTimersByTimeAsync(0);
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

const settle = () => jest.advanceTimersByTimeAsync(0);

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

test('three changed notices in ten seconds keep every colour and read only the newest window, once each', async () => {
  admitted = []; served.clear();
  const seqs = spread(3);
  await fetchPage(seqs.map(seq => user(seq)));
  const release = stream.registerFocusedPentacleStream(primary);
  for (let n = 0; n < 3; n++) {
    changed();
    await serveOrigins(seqs, 5);
  }
  const times = await serveOrigins(seqs, 120);
  expect(busiestMinute(times)).toBeLessThanOrEqual(3);
  expect(perWindow(seqs)).toEqual([0, 0, 3]);
  expect(labels()).toEqual([forThread(a), forThread(a), forThread(b)]);
  release();
});

// A later complete answer still replaces the evidence held across an interrupted read.
test('a later complete answer for the rows of an incomplete window keeps their colours at the drain', async () => {
  await fetchPage([user(900)]);
  const label = (seq: number) => loaded().find(row => row.text === 'Request ' + seq)?.threadOrigin;
  // An older page overtaken by a notice: its window is queued behind the newest one.
  const page = stream.requestStreamEvents(primary, 100, {purpose:'older-page'});
  const olderRead = latest();
  changed();
  const newest = latest();
  reply(olderRead, [user(10, b)]);
  await page;
  // The newest window answers incomplete; the older window is read next.
  reply(newest, [user(900, b)], {complete:false});
  await settle();
  const range = latest();
  expect(range).toMatchObject({before_daemon_seq:11});
  // A publication queues a wider newest window; its complete answer proves row 900.
  const pub = {...answer, daemon_seq:901, message_id:'publication:901', reply_to_message_id:'input-900',
    raw:{assistant_composite:true, publish_kind:'prose', thread_origin:{direction:'for', thread_ids:[b], thread_id:b}}};
  socket.message({type:'chat.event', event:pub});
  await settle();
  reply(range, [user(10, b)]);
  await settle();
  const wider = latest();
  expect(wider).toMatchObject({before_daemon_seq:902});
  reply(wider, [user(900, b), pub]);
  await settle();
  expect(label(900)).toEqual(forThread(b));
  // The older window again (its earlier answer was overtaken by the publication), after the minute's room.
  for (let t = 0; t < 70 && latest() === wider; t += 5) await wait(5);
  reply(latest(), [user(10, b)]);
  await settle();
  await wait(5);
  expect(label(900)).toEqual(forThread(b));
  expect(label(10)).toEqual(forThread(b));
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

// Finding 11: a limited answer is a pause for colour reads too. At the retry bound the window keeps its colours and
// waits for the next trigger; a wider window that covers a limited one does not take over its tries.
const openOrigin = () => originReadsSent().filter(r => !served.has(r.request_id)).at(-1);
function limitedOrigin() {
  const read = openOrigin()!;
  served.set(read.request_id, Date.now());
  // As the service answers a limited origin read (serviceReply): no rows, incomplete, history_limited.
  reply(read, [], {complete:false, history_limited:true});
}
test('three limited answers for a colour window keep its colours and leave it to the next trigger', async () => {
  admitted = []; served.clear();
  await fetchPage([user(10)]);
  changed();
  for (let n = 0; n < 3; n++) {
    for (let t = 0; t < 70 && !openOrigin(); t += 5) await wait(5);
    limitedOrigin();
    await settle();
  }
  await wait(130);
  expect(originReadsSent()).toHaveLength(3);
  expect(labels()).toEqual([forThread(a)]);
  changed();
  await settle();
  expect(originReadsSent()).toHaveLength(4);
  const read = openOrigin()!;
  served.set(read.request_id, Date.now());
  reply(read, [user(10, b)]);
  await settle();
  expect(labels()).toEqual([forThread(b)]);
});

test('a wider window that covers a twice limited one starts its own tries', async () => {
  admitted = []; served.clear();
  await fetchPage([user(10)]);
  changed();
  await settle();
  limitedOrigin();
  await settle();
  for (let t = 0; t < 70 && !openOrigin(); t += 5) await wait(5);
  limitedOrigin();
  await settle();
  // A publication queues the newest window again, wider than the limited one and covering it.
  const pub = {...answer, daemon_seq:11, message_id:'publication:11'};
  socket.message({type:'chat.event', event:pub});
  await settle();
  for (let t = 0; t < 70 && !openOrigin(); t += 5) await wait(5);
  expect(openOrigin()).toMatchObject({before_daemon_seq:12});
  limitedOrigin();
  await settle();
  // One limited answer for the wider window: it waits for a later minute, the colours stay.
  for (let t = 0; t < 70 && !openOrigin(); t += 5) await wait(5);
  expect(labels()[0]).toEqual(forThread(a));
  const read = openOrigin()!;
  expect(read).toMatchObject({before_daemon_seq:12});
  served.set(read.request_id, Date.now());
  reply(read, [user(10, b), pub]);
  await settle();
  expect(labels()[0]).toEqual(forThread(b));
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

// Finding 3: the evidence is taken when the read is sent. A limited answer that arrives after the count has eased
// is still a pause, not the beginning of history.
test('an empty unflagged page sent at the limit and answered after the count eased is a pause', async () => {
  admitted = []; served.clear();
  await fetchPage([user(5000)]);
  async function page() {
    const work = stream.requestStreamEvents(primary, 100, {purpose:'older-page'});
    const top = latest().before_daemon_seq;
    serviceReply(latest(), Array.from({length:100}, (_, i) => user(top - 100 + i)));
    expect(await work).toHaveLength(100);
  }
  await page(); await page();
  await wait(55);
  for (let n = 0; n < 4; n++) await page();
  socket.message({type:'pong'});
  await jest.advanceTimersByTimeAsync(3000);
  const seventh = stream.requestStreamEvents(primary, 100, {purpose:'older-page'});
  const request = latest();
  // The service limited it when it came (six admitted in its minute); the answer reaches the phone nine seconds later.
  expect(admitted.filter(t => t > Date.now() - 60_000)).toHaveLength(6);
  await wait(10);
  reply(request, []);
  expect(await seventh).toEqual([]);
  expect(older()).toBe(true);
});

// Finding 2: the room a walk's own further page waits for.
test('the room for one more older read opens when the sixth newest read leaves the 65 second window', async () => {
  await fetchPage([user(5000)]);
  expect(stream.olderReadRoomIn(primary)).toBe(0);
  for (let n = 0; n < 6; n++) {
    expect(stream.olderReadRoomIn(primary)).toBe(0);
    const page = stream.requestStreamEvents(primary, 100, {purpose:'older-page'});
    const top = latest().before_daemon_seq;
    reply(latest(), Array.from({length:100}, (_, i) => user(top - 100 + i)));
    await page;
  }
  expect(stream.olderReadRoomIn(primary)).toBe(65_000);
  await wait(30);
  expect(stream.olderReadRoomIn(primary)).toBe(35_000);
  await wait(35);
  expect(stream.olderReadRoomIn(primary)).toBe(0);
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

test('a focused reconnect proves the newest rows from the tail that lands with the inventory; older rows keep their colours', async () => {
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
  const tail = tailReads().at(-1)!;
  const lowest = 1800 - 3 * (tail.limit - 1);
  const seqOf = (row: {text?: string}) => Number(String(row.text).slice('Request '.length));
  expect(loaded().map(row => [seqOf(row), row.threadOrigin]))
    .toEqual(loaded().map(row => [seqOf(row), forThread(seqOf(row) >= lowest ? b : a)]));
  expect(originReadsSent().every(r => r.before_daemon_seq > lowest)).toBe(true);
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

test('a focused reconnect sends no colour read: the tail answer proves the newest rows, older rows keep their colours', async () => {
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
  expect(originReadsSent()).toHaveLength(0);
  expect(labels().every(label => JSON.stringify(label) === JSON.stringify(forThread(a)))).toBe(true);
  release();
});

// The newest window at once on a reconnect, the first inventory and every changed notice. Older loaded rows keep
// the colours of their own history read, as on the port: a correction to them shows after a reopen.
async function reconnectWithEight() {
  admitted = []; served.clear();
  const seqs = spread(8);
  await fetchPage(seqs.map(seq => user(seq)));
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  return seqs;
}

const perWindow = (seqs: number[]) => seqs.map(seq => originReadsSent().filter(r => r.before_daemon_seq === seq + 1).length);

test.each([false, true])('idle with eight windows (focused %s): one colour read per reconnect and per notice, nothing more over several minutes', async focused => {
  const seqs = await reconnectWithEight();
  const release = focused ? stream.registerFocusedPentacleStream(primary) : undefined;
  await serveOrigins(seqs, 120);
  changed();
  await serveOrigins(seqs, 180);
  expect(perWindow(seqs)).toEqual([0, 0, 0, 0, 0, 0, 0, 2]);
  release?.();
});


// A failed colour read cannot undo a newer accepted page.
test('a colour read that ends incomplete after a newer labelled answer keeps the colours that answer proved', async () => {
  await fetchPage([user(900)]);
  const label = (seq: number) => loaded().find(row => row.text === 'Request ' + seq)?.threadOrigin;
  changed();
  const origin = latest();
  expect(String(origin.request_id)).toMatch(/^assistant-origins-/);
  // A newer labelled read of the newest rows answers first and proves row 900.
  const page = stream.requestStreamEvents(primary, 100, {purpose:'mount-fetch'});
  const newer = latest();
  expect(newer).not.toBe(origin);
  reply(newer, [user(900, b)]);
  await page;
  await settle();
  expect(label(900)).toEqual(forThread(b));
  // The older read ends incomplete (with rows: an empty incomplete colour answer is the limit's pause).
  reply(origin, [user(900, a)], {complete:false});
  await settle();
  await wait(5);
  expect(label(900)).toEqual(forThread(b));
});

// A cold start: with nothing cached, the focused front desk's complete labelled tail proves the newest window.
test('a complete labelled tail with nothing cached proves the newest window without a colour read', async () => {
  stream.registerFocusedPentacleStream(primary);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await jest.advanceTimersByTimeAsync(0);
  reply(latest(), Array.from({length:25}, (_, i) => user(276 + i)));
  await jest.advanceTimersByTimeAsync(0);
  const tail = latest();
  expect(tail).toMatchObject({include_thread_origins:true, limit:300});
  expect(tail.before_daemon_seq).toBeUndefined();
  reply(tail, Array.from({length:300}, (_, i) => user(i + 1)));
  await jest.advanceTimersByTimeAsync(1000);
  expect(colourReads()).toHaveLength(0);
  expect(labels()).toHaveLength(300);
  expect(labels().every(label => JSON.stringify(label) === JSON.stringify(forThread(a)))).toBe(true);
});

test('a chat without rows shows its newest messages before the whole window is read', async () => {
  stream.registerFocusedPentacleStream(primary);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await jest.advanceTimersByTimeAsync(0);
  expect(reads().map(read => read.limit)).toEqual([25]);
  // The opening chat asks for its newest messages, too. One read serves both.
  const mount = stream.requestStreamEvents(primary, 25, {purpose:'mount-fetch'});
  reply(latest(), [...Array.from({length:24}, (_, i) => user(276 + i)), publication(300)]);
  expect(await mount).toHaveLength(25);
  expect(reads().map(read => read.limit)).toEqual([25, 300]);
  // Nothing of the long answer has come yet.
  expect(loaded()).toHaveLength(25);
  expect(loaded().at(-1)?.threadOrigin).toEqual(named());
  reply(latest(), [...Array.from({length:299}, (_, i) => user(1 + i)), publication(300)]);
  await jest.advanceTimersByTimeAsync(1000);
  expect(loaded()).toHaveLength(300);
  expect(reads()).toHaveLength(2);
});

test('a whole window without labels after a labelled first answer gets one colour read for the rows below it', async () => {
  stream.registerFocusedPentacleStream(primary);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await jest.advanceTimersByTimeAsync(0);
  const rows = Array.from({length:300}, (_, i) => user(1 + i));
  reply(latest(), rows.slice(275));
  await jest.advanceTimersByTimeAsync(0);
  reply(latest(), rows.map(row => ({...row, raw:{assistant_composite:true}})), {thread_origins_incomplete:true});
  await jest.advanceTimersByTimeAsync(0);
  expect(colourReads()).toHaveLength(1);
  reply(latest(), rows.slice(0, 275));
  await jest.advanceTimersByTimeAsync(1000);
  expect(colourReads()).toHaveLength(1);
  expect(loaded()).toHaveLength(300);
  expect(labels().every(label => JSON.stringify(label) === JSON.stringify(forThread(a)))).toBe(true);
});

test('a chat that fits into the first answer is read once, and a chat with rows at once as a whole', async () => {
  stream.registerFocusedPentacleStream(primary);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await jest.advanceTimersByTimeAsync(0);
  reply(latest(), [user(9), user(10)], {has_more:false});
  await jest.advanceTimersByTimeAsync(1000);
  expect(reads().map(read => read.limit)).toEqual([25]);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  await jest.advanceTimersByTimeAsync(0);
  expect(reads().map(read => read.limit)).toEqual([300]);
});

test('a filing between named chunks rechecks before the first publication paint', async () => {
  const work = stream.requestStreamEvents(primary, 100, {purpose:'mount-fetch'});
  const read = latest();
  const observed: unknown[] = [];
  const stop = stream.subscribePentacleStream(() => {
    for (const row of loaded()) if (row.text === 'Plan 11') observed.push(row.threadOrigin);
  });
  reply(read, [publication()], {type:'request_stream_events.chunk'});
  changed();
  reply(read, [user(10)]);
  await jest.advanceTimersByTimeAsync(0);
  expect(loaded().some(row => row.text === 'Plan 11')).toBe(false);
  expect(latest().request_id).not.toBe(read.request_id);
  expect(latest()).toMatchObject({include_thread_origins:true, limit:100});
  reply(latest(), [publication(11, a, 'Revised'), user(10)]);
  await work;
  stop();
  expect(labels()).toEqual([forThread(a), named(a, 'Revised')]);
  expect(observed.length).toBeGreaterThan(0);
  for (const label of observed) expect(label).toEqual(named(a, 'Revised'));
});

test('a proven rename reaches the same thread outside the newest window only', async () => {
  await fetchPage([publication(600)]);
  await fetchPage([publication(), publication(12, b)], 'older-page');
  expect(labels()).toEqual([named(), named(b), named()]);
  changed();
  expect(latest()).toMatchObject({before_daemon_seq:601, limit:1});
  reply(latest(), [publication(600, a, 'Revised')]);
  await jest.advanceTimersByTimeAsync(0);
  expect(labels()).toEqual([named(a, 'Revised'), named(b), named(a, 'Revised')]);
});

test('a proven rename also reaches a queued publication before its batch paints', async () => {
  live(publication());
  live(publication(12));
  changed();
  reply(latest(), [publication(11, a, 'Revised')]);
  await jest.advanceTimersByTimeAsync(500);
  expect(labels()).toEqual([named(a, 'Revised'), named(a, 'Revised')]);
});

test('a matching publication advisory during reconnect needs no extra read', async () => {
  await fetchPage([user(10)]);
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome();
  live(publication());
  const before = reads().length;
  notice({refresh_only:true, publication_seq:11});
  expect(reads()).toHaveLength(before);
});

test('a late older page cannot roll back the newer name on another occurrence', async () => {
  await fetchPage([publication(600)]);
  const old = stream.requestStreamEvents(primary, 100, {purpose:'older-page'});
  const request = latest();
  await fetchPage([publication(600, a, 'Revised')], 'focused-refetch');
  reply(request, [publication()]);
  await old;
  expect(labels()).toEqual([named(a, 'Revised'), named(a, 'Revised')]);
});

test('two notices interrupting the same named page cannot cause an endless replay', async () => {
  const work = stream.requestStreamEvents(primary, 100, {purpose:'mount-fetch'});
  for (let i = 0; i < 2; i++) {
    const read = latest();
    reply(read, [publication()], {type:'request_stream_events.chunk'});
    changed();
    reply(read, [user(10)]);
  }
  await work;
  expect(reads().filter(r => !r.request_id.startsWith('assistant-origins-'))).toHaveLength(2);
  expect(loaded().map(row => row.text)).toEqual(['Request 10', 'Plan 11']);
  expect(labels()).toEqual([undefined, undefined]);
});

test.each([false, true])('overlapping older, newest and refresh answers keep text only for the same reader (switch %s)', async switchReader => {
  await fetchPage([publication(600, b)]);
  const older = stream.requestStreamEvents(primary, 100, {purpose:'older-page'});
  const oldRead = latest();
  const newest = stream.requestStreamEvents(primary, 100, {purpose:'focused-refetch'});
  const newRead = latest();
  const done = Promise.allSettled([older, newest]);
  const tail = [publication(600, b, 'Superseded'), publication(601, a, 'Superseded')];
  changed();
  const refresh = latest();
  expect(refresh.request_id).toMatch(/^assistant-origins-/);
  reply(newRead, tail);
  const secondNew = latest();
  reply(oldRead, [publication()]);
  const secondOld = latest();
  expect(new Set([oldRead, newRead, refresh, secondOld, secondNew]).size).toBe(5);
  changed();
  if (switchReader) stream.setPentacleAuthToken(credential(1));
  reply(secondOld, [publication()]);
  reply(refresh, [publication(600, b, 'Superseded')]);
  reply(secondNew, tail);
  await done;
  const texts = loaded().map(row => row.text);
  if (switchReader) {
    expect(texts).not.toContain('Plan 11');
    expect(texts).not.toContain('Plan 601');
    expect(labels().filter(Boolean)).toEqual([]);
  } else {
    expect(texts).toEqual(['Plan 11', 'Plan 600', 'Plan 601']);
    expect(labels()).toEqual([undefined, named(b), undefined]);
  }
});

// An optimistic row stays mounted when its exact server echo arrives. Filing
// happens later and need not produce a new chat event or an answer.
async function ownInput() {
  const bare = user(10, '');
  const id = stream.appendOptimisticUserMessage(primary, bare.text);
  const echo = {...bare, timestamp:new Date().toISOString(), optimistic_id:id, message_id:id};
  live(echo);
  await jest.advanceTimersByTimeAsync(500);
  expect(loaded()).toMatchObject([{messageId:id, correlatedDaemonSeq:10}]);
  expect(labels()).toEqual([undefined]);
  return {...echo, raw:{...user(10).raw}};
}

test('filing tags the visible own input before an answer, with both links and no extra message', async () => {
  const input = await ownInput();
  const count = reads().length;
  notice({affected_seqs:[10]});
  expect(reads()).toHaveLength(count + 1);
  expect(latest()).toMatchObject({before_daemon_seq:11, limit:1});
  reply(latest(), [input]);
  expect(labels()).toEqual([forThread(a)]);
  await jest.advanceTimersByTimeAsync(0);
  const both = {...input, raw:{assistant_composite:true,
    thread_origin:{direction:'for', thread_ids:[a,b], sent_thread_ids:[a]}}};
  notice({affected_seqs:[10]});
  reply(latest(), [both]);
  expect(labels()).toEqual([{direction:'for', threadIds:[a,b], sentThreadIds:[a]}]);
  expect(loaded()[0].id).toBe(input.optimistic_id);
});

test('a retained input acquires its label on reopening and a complete empty refresh removes it', async () => {
  const input = await ownInput();
  await fetchPage([input], 'focused-refetch');
  expect(labels()).toEqual([forThread(a)]);
  changed();
  expect(latest()).toMatchObject({before_daemon_seq:11, limit:1});
  reply(latest(), []);
  expect(labels()).toEqual([undefined]);
});

test('an older read cannot restore a withdrawn own label or quote, even under another destination', async () => {
  const input = await ownInput();
  const post = {...answer, timestamp:new Date().toISOString(), reply_to_message_id:input.message_id, raw:{...answer.raw, thread_origin:{
    ...answer.raw.thread_origin, parent:{...answer.raw.thread_origin.parent, message_id:input.message_id}}}};
  await fetchPage([input, post]);
  expect(labels()).toEqual([forThread(a), expect.objectContaining({parent:expect.objectContaining({daemonSeq:10})})]);
  changed();
  const older = latest();
  notice({affected_thread_id:a});
  expect(labels()).toEqual([undefined, undefined]);
  reply(older, [{...input, raw:user(10,b).raw}, post]);
  expect(labels()).toEqual([undefined, undefined]);
});

test('a stale generation cannot supply a filed label for an own echo', async () => {
  const input = await ownInput();
  notice({affected_seqs:[10]});
  expect(latest()).toMatchObject({before_daemon_seq:11});
  reply(latest(), [input], {session_generation:'previous'});
  expect(labels()).toEqual([undefined]);
});
