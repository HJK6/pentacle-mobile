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

test('only the authenticated primary assistant opts into cold, older and latest history', async () => {
  await fetchPage([user(10)]);
  await fetchPage([user(9)], 'older-page');
  await fetchPage([user(10, b)], 'focused-refetch');
  expect(reads().map(f => f.include_thread_origins)).toEqual([true, true, true]);
  expect(reads()[1].before_daemon_seq).toBe(10);
  expect(labels()).toEqual([forThread(a), forThread(b)]);
  await fetchPage([user(10, '')], 'focused-refetch');
  expect(labels()).toEqual([forThread(a), undefined]);
  socket.message({type:'session.inventory', sessions:[{...session, stream_id:secondary}, {...session, session_kind:'agent'}]});
  for (const id of [primary, secondary]) {
    const work = stream.requestStreamEvents(id, 100, {purpose:'mount-fetch'});
    reply(latest(), []);
    await work;
    expect(latest()).not.toHaveProperty('include_thread_origins');
  }
});

test('chunks carry no visible or serializable quote before the whole accepted page', async () => {
  const work = stream.requestStreamEvents(primary, 100, {purpose:'mount-fetch'});
  reply(latest(), [answer], {type:'request_stream_events.chunk'});
  const chunk = {labels:labels(), state:JSON.stringify(stream.getPentacleStreamState())};
  reply(latest(), [user(10)]);
  expect(JSON.stringify(await work)).not.toContain('Private preview');
  expect(chunk.labels).toEqual([undefined]);
  expect(chunk.state).not.toContain('Private preview');
  expect(labels()).toEqual([forThread(a), expect.objectContaining({direction:'from',
    parent:expect.objectContaining({preview:'Private preview'})})]);
});

test.each([{complete:false}, {rehydrate_failed:true}, {session_generation:'other'}])(
  'an unaccepted or wrong-generation history response cannot grant a label (%j)', async extra => {
    const work = stream.requestStreamEvents(primary, 100, {purpose:'mount-fetch'});
    reply(latest(), [user(10)], extra);
    await work;
    expect(labels().filter(Boolean)).toEqual([]);
    expect(JSON.stringify(stream.getPentacleStreamState())).not.toContain('thread_origin');
  });

test('a change of thread origins is announced for the assistant alone, until the listener leaves', async () => {
  const told = jest.fn();
  const stop = stream.subscribeAssistantOriginsChanged(told);
  socket.message({type:'assistant.thread_origins.changed', stream_id:secondary});
  expect(told).not.toHaveBeenCalled();
  changed();
  expect(told).toHaveBeenCalledTimes(1);
  stop();
  changed();
  expect(told).toHaveBeenCalledTimes(1);
});

test('classification and correction replace old loaded rows only, preserving history and the older cursor', async () => {
  await fetchPage([user(900)]);
  await fetchPage([user(10)], 'older-page');
  socket.message({type:'assistant.thread_origins.changed', stream_id:secondary});
  expect(reads()).toHaveLength(2);
  changed();
  expect(labels()).toEqual([forThread(a), forThread(a)]);
  const read = latest();
  expect(read).toMatchObject({stream_id:primary, include_thread_origins:true, before_daemon_seq:901});
  expect(read.limit).toBeLessThanOrEqual(500);
  reply(read, [{...user(900, b), text:'Do not replace history'}]);
  await Promise.resolve();
  expect(reads()).toHaveLength(3);
  expect(loaded().map(row => row.text)).toEqual(['Request 10', 'Request 900']);
  expect(labels()).toEqual([forThread(a), forThread(b)]);
  await fetchPage([], 'older-page');
  expect(latest().before_daemon_seq).toBe(10);
});

test('a published chat event triggers a fresh authorized read, never a raw live label', async () => {
  await fetchPage([user(10)]);
  socket.message({type:'chat.event', event:answer});
  await jest.advanceTimersByTimeAsync(1000);
  expect(reads()).toHaveLength(2);
  expect(labels()).toEqual([forThread(a), undefined]);
  const request = latest();
  reply(request, [answer], {type:'request_stream_events.chunk'});
  reply(request, [user(10)]);
  await Promise.resolve();
  expect(labels()).toEqual([forThread(a), expect.objectContaining({threadId:a, parent:expect.anything()})]);
});

test('Home publication accepts a title only with authorized history and fences a late refresh after denial', async () => {
  const named = (title: string) => ({...answer, raw:{...answer.raw, thread_origin:{direction:'from', thread_id:a, title}}});
  await fetchPage([user(10, '')]);
  socket.message({type:'chat.event', event:named('Untrusted live title')});
  await jest.advanceTimersByTimeAsync(1000);
  expect(loaded().at(-1)?.text).toBe(answer.text);
  expect(labels().at(-1)).toBeUndefined();
  expect(JSON.stringify(stream.getPentacleStreamState())).not.toContain('Untrusted live title');
  const read = latest();
  expect(read.include_thread_origins).toBe(true);
  reply(read, [named('Reading plan')], {type:'request_stream_events.chunk'});
  expect(labels().at(-1)).toBeUndefined();
  reply(read, [user(10, '')]);
  await jest.advanceTimersByTimeAsync(0);
  const accepted = {direction:'from', threadId:a, title:'Reading plan'};
  expect(labels().at(-1)).toEqual(accepted);
  expect(JSON.stringify(stream.getPentacleStreamState())).not.toContain('Reading plan');
  socket.message({type:'assistant.thread_origins.changed', stream_id:primary, refresh_only:true});
  const stale = latest();
  expect(stale.request_id).not.toBe(read.request_id);
  expect(labels().at(-1)).toEqual(accepted);
  const denied = stream.readThreadLedger({type:'thread_ledger.thread.show', thread_id:a}, 'denied-show');
  socket.message({type:'thread_ledger.thread.show.error', request_id:'denied-show', error_code:'thread_ledger_unauthorized'});
  await expect(denied).rejects.toMatchObject({code:'thread_ledger_unauthorized'});
  expect(labels().at(-1)).toBeUndefined();
  reply(stale, [named('Reading plan')]);
  await jest.advanceTimersByTimeAsync(0);
  expect(labels().at(-1)).toBeUndefined();
  expect(loaded().at(-1)?.text).toBe(answer.text);
});

test.each(['unknown change', 'list denial'])('a bundled title is retired immediately on %s', async cause => {
  const post = {...answer, raw:{...answer.raw, thread_origin:{direction:'from', thread_id:a, title:'Reading plan'}}};
  await fetchPage([post]);
  expect(labels()).toEqual([{direction:'from', threadId:a, title:'Reading plan'}]);
  changed();
  const earlier = latest();
  if (cause === 'unknown change') {
    socket.message({type:'assistant.thread_origins.changed', stream_id:primary});
    expect(latest().request_id).not.toBe(earlier.request_id);
  } else {
    const type = 'thread_ledger.thread.list';
    const denied = stream.readThreadLedger({type}, 'denied-list');
    socket.message({type:type + '.error', request_id:'denied-list', error_code:'thread_ledger_unauthorized'});
    await expect(denied).rejects.toMatchObject({code:'thread_ledger_unauthorized'});
  }
  expect(labels()).toEqual([undefined]);
  reply(earlier, [post]);
  await jest.advanceTimersByTimeAsync(0);
  expect(labels()).toEqual([undefined]);
});

test.each(['list', 'show'])('only a matching neutral %s overview retires the publication and fences pending history', async method => {
  const post = {...answer, raw:{...answer.raw, thread_origin:{direction:'from', thread_id:a, title:'Reading plan'}}};
  await fetchPage([post]);
  const neutral = async (id: string) => {
    const type = 'thread_ledger.thread.' + method, request_id = 'neutral-' + id;
    const row = {thread_id:id, canonical_thread_id:id, state:'open', merged_into:null, title:'Private thread'};
    const pending = stream.readThreadLedger({type, include_context:true,
      ...(method === 'show' ? {thread_id:id} : {overview:true, view:'open_attention'})}, request_id);
    socket.message({type:type + '.ok', request_id, ...(method === 'show' ? row : {threads:[row]})});
    await pending;
  };
  await neutral(b);
  expect(labels()[0]).toMatchObject({threadId:a, title:'Reading plan'});
  changed();
  const earlier = latest();
  await neutral(a);
  expect(labels()).toEqual([undefined]);
  reply(earlier, [post]);
  await jest.advanceTimersByTimeAsync(0);
  expect(labels()).toEqual([undefined]);
  expect(loaded()[0].text).toBe(answer.text);
});

test('a correction fences an in-flight history result and a later revocation fences its refresh', async () => {
  await fetchPage([user(10)]);
  const old = stream.requestStreamEvents(primary, 100, {purpose:'focused-refetch'});
  const late = latest();
  changed();
  const fresh = latest();
  reply(late, [user(10, b)]);
  await old;
  expect(fresh.request_id).not.toBe(late.request_id);
  expect(labels()).toEqual([forThread(a)]);
  stream.invalidateAssistantThreadOrigins();
  reply(fresh, [user(10, b)]);
  await Promise.resolve();
  expect(labels()).toEqual([undefined]);
});

test.each(['denial', 'permission', 'session', 'disconnect', 'credential'])(
  'loaded evidence and late replies are retired on %s', async mode => {
    await fetchPage([user(10)]);
    expect(labels()).toEqual([forThread(a)]);
    const work = stream.requestStreamEvents(primary, 100, {purpose:'focused-refetch'}).catch(() => []);
    const pending = latest();
    if (mode === 'denial') {
      const check = stream.readThreadLedger({type:'thread_ledger.thread.show', thread_id:a}, 'verify').catch(() => null);
      socket.message({type:'thread_ledger.thread.show.error', request_id:'verify', error_code:'thread_not_found'});
      await check;
    } else if (mode === 'permission') stream.invalidateAssistantThreadOrigins();
    else if (mode === 'session') socket.message({type:'session.inventory', sessions:[{...session, session_generation:'successor'}]});
    else if (mode === 'credential') stream.setPentacleAuthToken(credential(1));
    else socket.close();
    reply(pending, [user(10, b)]);
    await work;
    expect(labels().filter(Boolean)).toEqual(mode === 'disconnect' ? [forThread(a)] : []);
    expect(JSON.stringify(stream.getPentacleStreamState())).not.toContain('thread_origin');
  });

test('a slower mount cannot overwrite a newer accepted tail, or wrongly remove a disjoint row', async () => {
  await fetchPage([user(10)]);
  const mount = stream.requestStreamEvents(primary, 100, {purpose:'mount-fetch'});
  const earlier = latest();
  await fetchPage([user(10, b)], 'focused-refetch');
  reply(earlier, [user(10, ''), user(9)]);
  await mount;
  expect(labels()).toEqual([forThread(a), forThread(b)]);
});

test('a fresh overlap takes priority even when a correction terminal and history reply arrive together', async () => {
  await fetchPage([user(10)]);
  changed();
  const correction = latest();
  const mount = stream.requestStreamEvents(primary, 100, {purpose:'mount-fetch'});
  reply(correction, [user(10, b)]);
  reply(latest(), [user(10, '')]);
  await mount;
  expect(labels()).toEqual([undefined]);
});

test('an advisory correction accepts only an exact complete page and cannot mirror unrelated history', async () => {
  await fetchPage([user(10)]);
  changed();
  const first = latest();
  reply(first, [user(9, b)], {type:'request_stream_events.chunk', complete:false});
  reply(first, [user(10, b)], {complete:false});
  await Promise.resolve();
  expect(labels()).toEqual([forThread(a)]);
  changed();
  reply(latest(), [{...user(10, b), message_id:'different'}]);
  await Promise.resolve();
  expect(loaded().map(row => row.text)).toEqual(['Request 10']);
  expect(labels()).toEqual([undefined]);
  changed();
  const old = latest();
  changed();
  expect(latest().request_id).toBe(old.request_id);
  reply(old, [user(10, b)]);
  await jest.advanceTimersByTimeAsync(0);
  expect(labels()).toEqual([undefined]);
  // A fourth origin read inside a minute waits for the phone's own older-read budget (three a minute); the link stays live.
  expect(latest().request_id).toBe(old.request_id);
  for (let t = 0; t < 70; t += 5) { socket.message({type:'pong'}); await jest.advanceTimersByTimeAsync(5000); }
  const fresh = latest();
  expect(fresh.request_id).not.toBe(old.request_id);
  reply(fresh, [user(10, b)]);
  await Promise.resolve();
  expect(labels()).toEqual([forThread(b)]);
  reply(old, [user(10)]);
  reply(fresh, [user(10)]);
  await Promise.resolve();
  expect(labels()).toEqual([forThread(b)]);
});

test('reconnect requires fresh operator inventory before revalidating cached history', async () => {
  await fetchPage([user(10)]);
  socket.close();
  expect(labels()).toEqual([forThread(a)]);
  await jest.advanceTimersByTimeAsync(5000);
  expect(reads()).toHaveLength(0);
  welcome();
  await Promise.resolve();
  expect(latest()).toMatchObject({stream_id:primary, include_thread_origins:true});
  reply(latest(), [user(10, b)]);
  await Promise.resolve();
  expect(labels()).toEqual([forThread(b)]);
});

test('a cold read issued before operator inventory gets proof separately without a second transcript', async () => {
  socket.close();
  await jest.advanceTimersByTimeAsync(5000);
  welcome(null);
  const work = stream.requestStreamEvents(primary, 100, {purpose:'mount-fetch'});
  const initial = latest();
  socket.message({type:'snapshot', sessions:[session], events:[]});
  reply(initial, [user(10)]);
  await work;
  expect(initial).not.toHaveProperty('include_thread_origins');
  expect(labels()).toEqual([undefined]);
  expect(latest()).toMatchObject({stream_id:primary, include_thread_origins:true});
  reply(latest(), [user(10, b)]);
  expect(labels()).toEqual([forThread(b)]);
});

test('changing inventory permissions ends the old read even if the stream id stays', async () => {
  await fetchPage([user(10)]);
  socket.message({type:'session.inventory', sessions:[{...session, status:'closed'}]});
  expect(labels().filter(Boolean)).toEqual([]);
  await fetchPage([user(10)]);
  expect(latest()).not.toHaveProperty('include_thread_origins');
  expect(labels().filter(Boolean)).toEqual([]);
});

test('an access refusal later in a correction sweep retires all earlier page proof', async () => {
  await fetchPage([user(900), user(10)]);
  changed();
  reply(latest(), [user(900, b)]);
  await Promise.resolve();
  expect(labels()).toEqual([forThread(a), forThread(b)]);
  changed();
  reply(latest(), [], {type:'request_stream_events.error', error_code:'thread_ledger_unauthorized'});
  await Promise.resolve();
  expect(labels()).toEqual([undefined, undefined]);
});

const resolveHome = 'thread_ledger.assistant.home.resolve';
const showThread = 'thread_ledger.thread.show';

test.each([
  [showThread, 'thread_not_found'],
  ['thread_ledger.timeline', 'thread_public_read_unauthorized'],
  ['thread_ledger.assistant.home.history', 'thread_not_found'],
  [resolveHome, 'thread_ledger_unauthorized'],
])('%s refusal %s still revokes access even with a delayed classifier miss', async (type, code) => {
  await fetchPage([user(10), answer]);
  const token = stream.threadAccess(a);
  const resolve = stream.readThreadLedger({type:resolveHome, thread_id:a}, 'delayed');
  const payload = type === 'thread_ledger.timeline' ? {type, thread:a} : {type, thread_id:a};
  const read = stream.readThreadLedger(payload, 'denied');
  socket.message({type:type + '.error', request_id:'denied', error_code:code});
  await expect(read).rejects.toMatchObject({code});
  expect(token.current()).toBe(false);
  expect(labels()).toEqual([undefined, undefined]);
  const successor = stream.threadAccess(a);
  socket.message({type:resolveHome + '.error', request_id:'delayed', error_code:'thread_not_found'});
  await expect(resolve).rejects.toMatchObject({code:'thread_not_found'});
  expect(labels()).toEqual([undefined, undefined]);
  expect(successor.current()).toBe(true);
});
