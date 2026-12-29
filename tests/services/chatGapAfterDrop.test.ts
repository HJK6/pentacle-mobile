// After a dropped connection nothing is stored next to the rows held before one answer shows how they join.
jest.mock('expo-notifications', () => ({}));
jest.mock('../../src/config/pentacle', () => ({getDefaultPentacleWsUrl: () => 'ws://default.example/ws'}));
jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));

type Frame = Record<string, any>;
let socket: Socket;
class Socket {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  readyState = Socket.CONNECTING;
  sent: Frame[] = [];
  onopen?: () => void;
  onmessage?: (event: {data: string}) => void;
  onclose?: (event: {code: number}) => void;
  constructor(public url: string) { socket = this; }
  send(raw: string) { this.sent.push(JSON.parse(raw)); if (this.sent.at(-1)!.type === 'ping') this.message({type: 'pong'}); }
  message(data: Frame) { this.onmessage?.({data: JSON.stringify(data)}); }
  close() { this.readyState = Socket.CLOSED; this.onclose?.({code: 1006}); }
}
const credential = 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({
  client_kind: 'pentacle-mobile', credential_id: '123e4567-e89b-12d3-a456-426614174000',
  proof_key: Buffer.alloc(32, 7).toString('base64url'), version: 2,
})).toString('base64url');
const one = 'home:codex:one', two = 'home:codex:two';
const session = (id: string, extra: Frame = {}): Frame =>
  ({stream_id: id, host: 'home', provider: 'codex', session_name: id.slice(11), online: true, ...extra});
const start = Date.parse('2026-12-23T05:00:00.000Z');
const row = (seq: number, id = one, extra: Frame = {}): Frame => ({...session(id), kind: 'ASSIST', text: 'Made-up row ' + seq,
  daemon_seq: seq, timestamp: new Date(start + seq * 1000).toISOString(), ...extra});
const rows = (first: number, last: number, id = one): Frame[] => Array.from({length: last - first + 1}, (_, i) => row(first + i, id));
// Rows of a kind the store does not keep.
const blank = (first: number, last: number, id = one) => rows(first, last, id).map(item => ({...item, text: ''}));
const numbers = (first: number, last: number) => rows(first, last).map(item => item.daemon_seq);
const original = global.WebSocket;
let stream: typeof import('../../src/services/pentacleStream');
let unsubscribe: () => void;
let sessions: Frame[];
let releases: (() => void)[];

const reads = (id = one) => socket.sent.filter(f => f.type === 'request_stream_events' && f.stream_id === id);
const newest = (id = one) => reads(id).filter(f => f.before_daemon_seq === undefined);
const events = (id = one) => stream.getPentacleStreamState().events.filter(e => e.stream_id === id);
const held = (id = one) => events(id).filter(e => !e.client_origin).map(e => e.daemon_seq).sort((x, y) => x - y);
const texts = (id = one) => (require('pentacle-chat-core') as typeof import('pentacle-chat-core')).selectSessionDetail(
  stream.getPentacleStreamState(), id, {visibleCount: 'all', emitRenderTelemetry: false})?.transcriptItems
  .filter(item => !String(item.id).startsWith('fallback:')).map(item => item.text) ?? [];
const written = (first: number, last: number) => rows(first, last).map(item => item.text);
const earlier = (id = one) => stream.selectStreamSlice(stream.getPentacleStreamState(), id).hasOlderHistoryPage;
const position = (id = one) => stream.__buildStreamEventsRequestPayloadForTests(id, 1, 'older-page').before_daemon_seq;
const live = (...items: Frame[]) => items.forEach(event => socket.message({type: 'chat.event', event}));
const settle = (ms = 100) => jest.advanceTimersByTimeAsync(ms);
const part = (request: Frame, items: Frame[], extra: Frame = {}) => socket.message({type: 'request_stream_events.chunk',
  stream_id: request.stream_id, request_id: request.request_id, events: items, ...extra});
const end = (request: Frame, items: Frame[] = [], extra: Frame = {}) => socket.message({type: 'request_stream_events.ok',
  stream_id: request.stream_id, request_id: request.request_id, events: items, complete: true, ...extra});
const refuse = (request: Frame) => socket.message({type: 'request_stream_events.error',
  stream_id: request.stream_id, request_id: request.request_id, error: 'made up'});
// Pieces of eight, newest first, and an empty last frame, as the service sends them.
function answer(request: Frame | undefined, items: Frame[], extra: Frame = {}, ignored = -1) {
  if (!request) throw new Error('The chat was not read.');
  for (let i = items.length, n = 0; i > 0; i -= 8, n++)
    part(request, items.slice(Math.max(0, i - 8), i), n === ignored ? {stream_id: 'home:codex:other'} : {});
  end(request, [], extra);
}
async function accept() {
  socket.readyState = Socket.OPEN;
  socket.onopen?.();
  socket.message({type: 'welcome', auth: {operator: {protocol_version: 2, scheme: 'hmac-sha256-v2',
    nonce: 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8', expires_at: Date.now() / 1000 + 10}}});
  socket.message({type: 'snapshot', sessions, events: []});
  await settle(0);
}
async function drop(quiet = false) {
  if (quiet) {
    // The service falls silent and the phone ends the connection itself.
    const silent = socket;
    silent.send = raw => { silent.sent.push(JSON.parse(raw)); };
    for (let ms = 0; ms < 120_000 && socket === silent && stream.getPentacleStreamState().connected; ms += 1000) await settle(1000);
  } else socket.close();
  for (let ms = 0; ms < 60_000 && socket.readyState !== Socket.CONNECTING; ms += 500) await settle(500);
}
async function reconnect(quiet = false) { await drop(quiet); await accept(); }
const front = (id = one) => { const release = stream.registerFocusedPentacleStream(id); releases.push(release); return release; };
async function fill(first: number, last: number, id = one, limit = 300) {
  const read = stream.requestStreamEvents(id, limit, {purpose: limit === 300 ? 'focused-refetch' : 'mount-fetch'});
  end(newest(id).at(-1)!, rows(first, last, id));
  await read;
  await settle(0);
}
async function older(limit: number, items: Frame[], id = one, extra: Frame = {}) {
  const read = stream.requestStreamEvents(id, limit, {purpose: 'older-page'});
  end(reads(id).at(-1)!, items, extra);
  await read;
  await settle(0);
}
async function sendIn(id: string, ...words: string[]) {
  const ids = words.map(text => stream.enqueueTurn(id, text));
  stream.dispatchQueuedSendsByOptimisticId(id, ids);
  await settle(0);
  return ids;
}
const accepted = () => { for (const frame of socket.sent.filter(f => f.type === 'send'))
  socket.message({type: 'send.result', request_id: frame.request_id, delivery: 'landed', reason: 'batch_submitted'}); };
const behind = () => (require('../../src/services/chatRuns') as typeof import('../../src/services/chatRuns'))
  .selectChatBehind(stream.getPentacleStreamState());
const now = (ms = 0) => ({timestamp: new Date(Date.now() + ms).toISOString()});

beforeEach(async () => {
  jest.useFakeTimers({now: start + 3_600_000});
  jest.resetModules();
  global.WebSocket = Socket as unknown as typeof WebSocket;
  stream = require('../../src/services/pentacleStream');
  stream.setPentacleAuthToken(credential);
  unsubscribe = stream.subscribePentacleStream(jest.fn());
  sessions = [session(one), session(two)];
  releases = [];
  await settle(0);
  await accept();
});
afterEach(() => {
  releases.forEach(release => release());
  unsubscribe();
  stream.__resetPentacleStreamForTests();
  global.WebSocket = original;
  jest.useRealTimers();
});

describe('the answer decides', () => {
  test.each([false, true])('more than 300 missed, a live row first, chat in front (the phone ended the connection: %s)', async quiet => {
    front();
    await fill(1, 40);
    await reconnect(quiet);
    live(row(401));
    await settle();
    expect(held()).toEqual(numbers(1, 40));
    answer(newest()[0], rows(101, 400));
    await settle();
    expect(held()).toEqual(numbers(101, 401));
    expect(texts()).toEqual(written(101, 401));
    expect([earlier(), position()]).toEqual([true, 101]);
    await older(100, rows(1, 100));
    expect(texts()).toEqual(written(1, 401));
  });

  test('more than 25 missed in a chat that is not in front: read at its first row, cut to that page, no read of 300', async () => {
    await fill(1, 40);
    await reconnect();
    expect(newest()).toEqual([]);
    live(row(101));
    await settle();
    expect(newest().map(f => f.limit)).toEqual([25]);
    expect(held()).toEqual(numbers(1, 40));
    live(row(102));
    answer(newest()[0], rows(76, 100));
    await settle();
    expect(held()).toEqual(numbers(76, 102));
    expect([earlier(), position()]).toEqual([true, 76]);
    expect(newest()).toHaveLength(1);
  });

  test.each([['in front', 300], ['not in front', 25]] as const)(
    'the first piece reaches a row held: the new rows are there at once, not after the last piece, chat %s', async (place, limit) => {
      if (place === 'in front') front();
      await fill(1, 340);
      await reconnect();
      live(row(343));
      await settle();
      const request = newest()[0];
      expect(request.limit).toBe(limit);
      part(request, rows(336, 343));
      await settle(0);
      expect(held()).toEqual(numbers(1, 343));
      expect(behind()).toBeUndefined();
      live(row(344));
      await settle();
      expect(held()).toEqual(numbers(1, 344));
      // The other pieces take 40 seconds, and nothing waits for them.
      for (let last = 335; last > 343 - limit; last -= 8) { await settle(1000); part(request, rows(Math.max(344 - limit, last - 7), last)); }
      end(request);
      await settle();
      expect(texts()).toEqual(written(1, 344));
      expect([newest().length, position()]).toEqual([1, 1]);
    });

  test('pieces above every row held decide nothing until one reaches it', async () => {
    front();
    await fill(1, 40);
    await reconnect();
    live(row(61));
    await settle();
    part(newest()[0], rows(54, 61));
    part(newest()[0], rows(46, 53));
    await settle();
    expect(held()).toEqual(numbers(1, 40));
    part(newest()[0], rows(38, 45));
    await settle(0);
    expect(held()).toEqual(numbers(1, 61));
  });

  test.each([
    ['an ignored piece before it', () => part(newest()[0], rows(42, 49), {stream_id: 'home:codex:other'}), {}],
    ['another session', () => undefined, {session_generation: 'earlier'}],
  ])('a piece that reaches a row held decides nothing after %s', async (_, first, extra) => {
    front();
    await fill(1, 40);
    await reconnect();
    live(row(49));
    await settle();
    first();
    part(newest()[0], rows(34, 41), extra);
    await settle();
    expect(held()).toEqual(numbers(1, 40));
    expect(behind()).toBeDefined();
  });

  test('nothing missed: a full answer joins and nothing leaves', async () => {
    await fill(1, 40);
    await reconnect();
    live(row(41));
    await settle();
    answer(newest()[0], rows(17, 41));
    await settle();
    expect(held()).toEqual(numbers(1, 41));
    expect([earlier(), position()]).toEqual([false, 1]);
  });

  test('an empty valid answer and a row waiting: nothing is stored, and the next answer brings the row', async () => {
    await fill(1, 40);
    await reconnect();
    live(row(50));
    await settle();
    end(newest()[0]);
    await settle();
    expect([held(), newest().length]).toEqual([numbers(1, 40), 2]);
    answer(newest()[1], rows(26, 50));
    await settle();
    expect(held()).toEqual(numbers(1, 50));
  });

  test('an empty valid answer and no new row waiting: the chat is decided, nothing leaves', async () => {
    front();
    await fill(1, 40);
    await reconnect();
    live(row(40));
    await settle();
    end(newest()[0]);
    await settle();
    live(row(41));
    await settle(1000);
    expect([held(), newest().length, position()]).toEqual([numbers(1, 41), 1, 1]);
  });

  test('a page the store keeps no row of: the waiting row appears and Load earlier stays', async () => {
    await fill(1, 40);
    await reconnect();
    live(row(125));
    await settle();
    answer(newest()[0], blank(100, 124));
    await settle();
    expect(held()).toEqual([125]);
    expect([earlier(), position()]).toEqual([true, 100]);
    await older(99, rows(1, 99));
    expect(held()).toEqual([...numbers(1, 99), 125]);
  });

  test('a page the store keeps no row of and nothing waiting: the page below is asked once', async () => {
    front();
    await fill(1, 40);
    await reconnect();
    answer(newest()[0], blank(100, 399));
    await settle();
    expect(held()).toEqual([]);
    const below = reads().filter(f => f.before_daemon_seq !== undefined);
    expect(below.map(f => f.before_daemon_seq)).toEqual([100]);
    refuse(below[0]);
    await settle(5000);
    expect(reads().filter(f => f.before_daemon_seq !== undefined)).toHaveLength(1);
    expect([earlier(), position()]).toEqual([true, 100]);
    live(row(400));
    await settle();
    expect(held()).toEqual([400]);
  });

  test('a chat of live rows only joins after a drop and Load earlier reaches the start', async () => {
    live(...rows(30, 40));
    await settle(1000);
    expect(held()).toEqual(numbers(30, 40));
    await reconnect();
    live(row(41));
    await settle();
    answer(newest()[0], rows(17, 41));
    await settle();
    expect(held()).toEqual(numbers(17, 41));
    expect([earlier(), position()]).toEqual([true, 17]);
    await older(20, rows(1, 16));
    expect(held()).toEqual(numbers(1, 41));
    expect(earlier()).toBe(false);
  });

  test('a late answer below the rows of a decided chat stores nothing and is not asked again', async () => {
    const [late, first] = [25, 300].map(limit => stream.requestStreamEvents(one, limit, {purpose: limit === 25 ? 'prefetch' : 'freshness-guard'}));
    const [lateRead, firstRead] = newest();
    answer(firstRead, rows(101, 400));
    await first;
    answer(lateRead, rows(36, 60));
    await late;
    await settle(2000);
    expect([held(), position(), earlier()]).toEqual([numbers(101, 400), 101, true]);
    expect(newest().filter(f => f.limit === 25)).toHaveLength(1);
  });

  // Nothing of the connection between two drops counts: neither its waiting row nor the pieces of its answer.
  test.each([false, true])('a second drop before the first is decided: the run is still that of the first (a full answer from 60 on: %s)', async cut => {
    front();
    await fill(1, 40);
    await reconnect();
    live(row(101));
    await settle();
    for (let i = 100; i > 60; i -= 8) part(newest()[0], rows(i - 7, i));
    await settle();
    expect([held(), position()]).toEqual([numbers(1, 40), 1]);
    await reconnect();
    const oldest = cut ? 60 : 40;
    live(row(oldest + 300));
    await settle();
    expect([held(), position()]).toEqual([numbers(1, 40), 1]);
    answer(newest()[0], rows(oldest, oldest + 299));
    await settle();
    expect(held()).toEqual(numbers(cut ? 60 : 1, oldest + 300));
    expect(position()).toBe(cut ? 60 : 1);
  });

  test('an answer below the rows held stores nothing and is asked again', async () => {
    front();
    await fill(101, 140, one, 25);
    await reconnect();
    live(row(150));
    answer(newest()[0], rows(1, 60));
    await settle(0);
    expect(held()).toEqual(numbers(101, 140));
    expect(newest()).toHaveLength(2);
  });
});

describe('answers that decide nothing', () => {
  test.each([
    ['a piece names another chat', (request: Frame) => answer(request, rows(101, 125), {}, 1)],
    ['it is incomplete', (request: Frame) => answer(request, rows(101, 125), {complete: false})],
    ['the history could not be read', (request: Frame) => answer(request, rows(101, 125), {rehydrate_failed: true})],
    ['the service limited it', (request: Frame) => end(request, [], {history_limited: true})],
    ['it ends with an error', (request: Frame) => { part(request, rows(118, 125)); refuse(request); }],
    ['a row has no number', (request: Frame) => answer(request, [...rows(101, 124), row(125, one, {daemon_seq: null})])],
    ['it names an earlier session', (request: Frame) => answer(request, rows(101, 125), {session_generation: 'earlier'})],
  ])('%s: nothing is stored, no position moves, it is asked again with pauses', async (_, reply) => {
    await fill(1, 40);
    await reconnect();
    live(row(126));
    await settle();
    const asked: number[] = [];
    for (const wait of [0, 1000, 3000, 10_000]) {
      const count = newest().length;
      reply(newest().at(-1)!);
      expect(held()).toEqual(numbers(1, 40));
      expect([earlier(), position()]).toEqual([false, 1]);
      if (wait) {
        await settle(wait - 100);
        expect(newest()).toHaveLength(count);
      }
      await settle(200);
      asked.push(newest().length - count);
      // Rows of this connection are shown after 15 seconds in any case.
      if (held().includes(126)) break;
    }
    expect(asked.slice(0, 3)).toEqual([1, 1, 1]);
  });

  test('an ignored piece in a first fill: no later piece is stored and no start is marked', async () => {
    const read = stream.requestStreamEvents(one, 25, {purpose: 'mount-fetch'});
    const request = newest()[0];
    part(request, rows(13, 20));
    expect(held()).toEqual(numbers(13, 20));
    part(request, rows(5, 12), {stream_id: 'home:codex:other'});
    part(request, rows(1, 4));
    end(request);
    await read;
    await settle(0);
    expect(held()).toEqual(numbers(13, 20));
    expect([earlier(), position()]).toEqual([true, 13]);
    expect(stream.selectStreamEventsLoadState(stream.getPentacleStreamState(), one)).toMatchObject({fresh: false, requestStatus: 'error'});
  });

  test('an ignored piece on a decided chat stores nothing and marks no start', async () => {
    await fill(21, 45, one, 25);
    expect(earlier()).toBe(true);
    const read = stream.requestStreamEvents(one, 60, {purpose: 'mount-fetch'});
    answer(newest().at(-1)!, rows(1, 45), {}, 2);
    await read;
    expect(held()).toEqual(numbers(21, 45));
    expect([earlier(), position()]).toEqual([true, 21]);
  });
});

describe('several answers', () => {
  // An old message of the phone, confirmed by row 35.
  async function withOldMessage(old: boolean) {
    await fill(1, 34);
    if (old) {
      const [id] = await sendIn(one, 'An old message');
      live(row(35, one, {kind: 'USER', text: 'An old message', optimistic_id: id}));
    } else live(row(35));
    live(...rows(36, 40));
    await settle(1000);
  }
  const all = (first: number, last: number, old: boolean) =>
    rows(first, last).map(item => old && item.daemon_seq === 35 ? 'An old message' : item.text);

  test.each([false, true])('a late 25 after a 300 that joined takes nothing out (an old sent message: %s)', async old => {
    await withOldMessage(old);
    await drop();
    front();
    await accept();
    const press = stream.requestStreamEvents(one, 25, {purpose: 'prefetch'});
    const [large, small] = [300, 25].map(limit => newest().find(f => f.limit === limit)!);
    live(row(330));
    answer(large, rows(30, 329).map(item => item.daemon_seq === 35 && old ? {...item, kind: 'USER', text: 'An old message'} : item));
    answer(small, rows(305, 329));
    await press;
    await settle();
    expect(texts()).toEqual(all(1, 330, old));
    expect(position()).toBe(1);
  });

  test.each([false, true])('a late 300 after a 25 that cut brings the rows between, each once (an old sent message: %s)', async old => {
    await withOldMessage(old);
    await drop();
    front();
    await accept();
    const press = stream.requestStreamEvents(one, 25, {purpose: 'prefetch'});
    const [large, small] = [300, 25].map(limit => newest().find(f => f.limit === limit)!);
    live(row(330));
    answer(small, rows(305, 329));
    await press;
    await settle();
    expect(texts()).toEqual(all(305, 330, old));
    answer(large, rows(30, 329).map(item => item.daemon_seq === 35 && old ? {...item, kind: 'USER', text: 'An old message'} : item));
    await settle();
    expect(texts()).toEqual(all(30, 330, old));
    expect([earlier(), position()]).toEqual([true, 30]);
  });

  test.each(['decided', 'undecided'])('an empty answer of a read from before a cut does not hide Load earlier, chat %s', async how => {
    await fill(1, 40);
    await drop();
    front();
    await accept();
    const press = stream.requestStreamEvents(one, 25, {purpose: 'prefetch'});
    const [large, small] = [300, 25].map(limit => newest().find(f => f.limit === limit)!);
    answer(small, rows(305, 329));
    await press;
    await settle();
    if (how === 'undecided') {
      // A second cut waits for a reader, who leaves while the first read is still on its way.
      const release = stream.holdPentacleChatRows(one);
      const again = stream.requestStreamEvents(one, 25, {purpose: 'prefetch'});
      answer(newest().at(-1)!, rows(401, 425));
      await again;
      release();
      await settle();
    }
    const count = newest().length;
    end(large);
    await settle();
    expect([held(), position(), earlier()]).toEqual([numbers(305, 329), 305, true]);
    expect(newest().length - count).toBe(how === 'undecided' ? 1 : 0);
  });

  test('a prefetch page before the live rows below it cuts; those rows are dropped when they come', async () => {
    await fill(1, 40);
    stream.prefetchStreamEvents(one);
    const request = newest().at(-1)!;
    answer(request, rows(61, 85));
    await settle();
    expect(held()).toEqual(numbers(61, 85));
    expect([earlier(), position()]).toEqual([true, 61]);
    live(...rows(41, 86));
    await settle(1000);
    expect(held()).toEqual(numbers(61, 86));
    await older(60, rows(1, 60));
    expect(held()).toEqual(numbers(1, 86));
  });

  test('an empty chat gets a live row and then its first answer below it', async () => {
    const read = stream.requestStreamEvents(one, 25, {purpose: 'mount-fetch'});
    live(row(26));
    await settle();
    answer(newest()[0], rows(1, 25));
    await read;
    expect(held()).toEqual(numbers(1, 26));
    expect(position()).toBe(1);
  });

  test('an older page asked while undecided is stored, one asked before a cut is dropped', async () => {
    front();
    await fill(21, 45, one, 25);
    await reconnect();
    const during = stream.requestStreamEvents(one, 10, {purpose: 'older-page'});
    end(reads().at(-1)!, rows(11, 20));
    await during;
    expect(held()).toEqual(numbers(11, 45));
    const before = stream.requestStreamEvents(one, 10, {purpose: 'older-page'});
    const page = reads().at(-1)!;
    answer(newest()[0], rows(101, 400));
    end(page, rows(1, 10));
    await before;
    expect(held()).toEqual(numbers(101, 400));
    expect([earlier(), position()]).toEqual([true, 101]);
  });

  test('an older page the service limited marks no start of history', async () => {
    front();
    await fill(21, 45, one, 25);
    await reconnect();
    await older(10, [], one, {history_limited: true});
    expect([earlier(), position()]).toEqual([true, 21]);
  });

  test('an older page asked before the limit moved the position is dropped', async () => {
    await fill(1, 300);
    await older(1, []);
    live(...rows(301, 1100));
    await settle(1000);
    const page = stream.requestStreamEvents(one, 10, {purpose: 'older-page'});
    live(...rows(1101, 1260));
    await settle(1000);
    const moved = position();
    expect(moved).toBeGreaterThan(1);
    end(reads().at(-1)!, []);
    await page;
    expect([earlier(), position()]).toEqual([true, moved]);
  });
});

describe('order of live rows', () => {
  test.each([false, true])('the queue of a left chat goes in before a newer own echo, also across a drop (the phone ended it: %s)', async quiet => {
    const leave = front();
    await fill(1, 40);
    live(row(41));
    live(...rows(42, 54));
    leave();
    const [id] = await sendIn(one, 'A sent message');
    live(row(55, one, {kind: 'USER', text: 'A sent message', optimistic_id: id, ...now()}));
    await settle();
    expect(held()).toEqual(numbers(1, 54));
    await reconnect(quiet);
    live(row(75));
    await settle();
    answer(newest()[0], rows(50, 74).map(item => item.daemon_seq === 55 ? {...item, kind: 'USER', text: 'A sent message'} : item));
    await settle();
    expect(held()).toEqual(numbers(1, 75).filter(seq => seq !== 55));
    expect(texts().filter(text => text === 'A sent message')).toHaveLength(1);
  });

  test('rows of a left chat that still wait at a drop are missed rows, not a gap', async () => {
    const leave = front();
    await fill(1, 40);
    live(...rows(41, 54));
    leave();
    await reconnect();
    live(row(90));
    await settle();
    answer(newest()[0], rows(65, 89));
    await settle();
    expect(held()).toEqual(numbers(65, 90));
  });
});

describe('reads and time', () => {
  test('fourteen chats with a row each: all are read, two at a time, none with 300', async () => {
    const ids = Array.from({length: 14}, (_, i) => 'home:codex:c' + i);
    sessions = ids.map(id => session(id));
    socket.message({type: 'session.inventory', sessions});
    for (const id of ids) live(row(1, id));
    await settle(1000);
    await reconnect();
    for (const id of ids) live(row(2, id));
    await settle();
    const asked = () => socket.sent.filter(f => f.type === 'request_stream_events');
    expect(asked()).toHaveLength(2);
    const done = new Set<string>();
    for (let n = 0; n < 14; n++) {
      const request = asked().find(f => !done.has(f.request_id))!;
      done.add(request.request_id);
      part(request, rows(1, 2, request.stream_id));
      end(request);
      await settle(10);
    }
    expect(asked().map(f => f.stream_id).sort()).toEqual([...ids].sort());
    expect(new Set(asked().map(f => f.limit))).toEqual(new Set([25]));
    for (const id of ids) expect([id, held(id)]).toEqual([id, [1, 2]]);
  });

  test('a press without a drop reads 25 and its 300, as before', async () => {
    stream.prefetchStreamEvents(one);
    await settle(0);
    answer(newest()[0], rows(1, 25));
    await settle();
    expect(newest().map(f => f.limit)).toEqual([25, 300]);
  });

  test('a press that joins the read of a waiting row keeps its 300', async () => {
    await fill(1, 40);
    await reconnect();
    live(row(41));
    await settle();
    stream.prefetchStreamEvents(one);
    await settle();
    expect(newest()).toHaveLength(1);
    answer(newest()[0], rows(17, 41));
    await settle();
    expect(newest().map(f => f.limit)).toEqual([25, 300]);
  });

  test('15 seconds without an answer: the new rows are shown, the old ones wait behind Load earlier', async () => {
    front();
    await fill(1, 40);
    await reconnect();
    live(...rows(100, 102));
    await settle(14_900);
    expect(held()).toEqual(numbers(1, 40));
    await settle(200);
    expect(held()).toEqual(numbers(100, 102));
    expect([earlier(), position()]).toEqual([true, 100]);
    // The answer comes later and reaches those rows.
    answer(newest()[0], rows(1, 101));
    await settle();
    expect(held()).toEqual(numbers(1, 102));
  });

  test('15 seconds with rows the store does not keep: no cut, the old rows stay', async () => {
    front();
    await fill(1, 40);
    await reconnect();
    live(...blank(100, 102));
    await settle(16_000);
    expect(held()).toEqual(numbers(1, 40));
    live(row(103));
    await settle(200);
    expect(held()).toEqual([103]);
    expect([earlier(), position()]).toEqual([true, 100]);
  });

  test('a waiting list holds 1,200 rows; an answer older than the ones thrown out decides nothing', async () => {
    front();
    await fill(1, 40);
    await reconnect();
    live(...rows(41, 1241));
    answer(newest()[0], rows(941, 1239));
    await settle(0);
    expect(held()).toEqual(numbers(1, 40));
    answer(newest()[1], rows(942, 1241));
    await settle();
    expect(held()).toEqual(numbers(942, 1241));
  });

  test('a waiting row still moves its chat in the list', async () => {
    await fill(1, 40);
    await reconnect();
    live(row(3000, one, {text: 'The newest words'}));
    await settle();
    expect(held()).toEqual(numbers(1, 40));
    expect(stream.getPentacleStreamState().sessions[0]).toMatchObject({stream_id: one, last_text: 'The newest words',
      last_event_at: row(3000).timestamp});
  });
});

describe('messages of the phone', () => {
  test('an echo that waits settles its send; the row is stored at the decision', async () => {
    front();
    await fill(1, 40);
    await reconnect();
    const [id] = await sendIn(one, 'A sent message');
    const frame = socket.sent.find(f => f.type === 'send')!;
    expect(frame.optimistic_id).toBe(id);
    live(row(51, one, {kind: 'USER', text: 'A sent message', optimistic_id: id, ...now()}));
    await settle();
    expect(texts()).toEqual([...written(1, 40), 'A sent message']);
    expect(events().find(e => e.optimistic_id === id)?.correlatedDaemonSeq).toBeUndefined();
    answer(newest()[0], rows(1, 50));
    await settle();
    expect(texts()).toEqual([...written(1, 50), 'A sent message']);
    expect(events().find(e => e.optimistic_id === id)?.correlatedDaemonSeq).toBe(51);
  });

  // Two messages that row 41 confirms, held before the drop.
  async function pair() {
    sessions = [session(one, {working: true}), session(two)];
    socket.message({type: 'session.inventory', sessions});
    await fill(1, 40);
    const ids = await sendIn(one, 'First sent message', 'Second sent message');
    accepted();
    const both = row(41, one, {kind: 'USER', text: 'First sent message\nSecond sent message', ...now()});
    live(both);
    await settle();
    expect(texts()).toEqual([...written(1, 40), 'First sent message', 'Second sent message']);
    return {both, ids};
  }

  test('two messages one row confirmed go below a cut and come back with Load earlier, once each and in place', async () => {
    front();
    const {both} = await pair();
    await reconnect();
    const later = (first: number, last: number) => rows(first, last).map(item => ({...item,
      timestamp: new Date(start + 3_600_000 + item.daemon_seq * 1000).toISOString()}));
    answer(newest()[0], later(101, 400));
    await settle();
    expect(texts()).toEqual(written(101, 400));
    await older(100, [...rows(1, 40), both, ...later(42, 100)]);
    expect(texts()).toEqual([...written(1, 40), 'First sent message', 'Second sent message', ...written(42, 400)]);
  });

  test('two messages held as two bubbles stay two after an ordinary newest answer with their row', async () => {
    const {both} = await pair();
    const read = stream.requestStreamEvents(one, 300, {purpose: 'freshness-guard'});
    answer(newest().at(-1)!, [...rows(1, 40), both]);
    await read;
    await settle();
    expect(texts()).toEqual([...written(1, 40), 'First sent message', 'Second sent message']);
  });

  test('an answer confirms two messages before their row comes live: that row changes neither', async () => {
    sessions = [session(one, {working: true}), session(two)];
    socket.message({type: 'session.inventory', sessions});
    await fill(1, 40);
    await sendIn(one, 'First sent message', 'Second sent message');
    accepted();
    const both = row(41, one, {kind: 'USER', text: 'First sent message\nSecond sent message', ...now()});
    const read = stream.requestStreamEvents(one, 300, {purpose: 'focused-refetch'});
    end(newest().at(-1)!, [...rows(1, 40), both]);
    await read;
    live(both);
    await settle();
    expect(texts()).toEqual([...written(1, 40), 'First sent message', 'Second sent message']);
  });

  // Found by the model, seed 410: a read answered again from its start after some of its pieces had come.
  test.each([false, true])('a sent message that comes twice in one answer is one bubble (after a drop: %s)', async dropped => {
    front();
    await fill(1, 40);
    const [id] = await sendIn(one, 'A sent message');
    const mine = row(41, one, {kind: 'USER', text: 'A sent message', optimistic_id: id, ...now()});
    live(mine);
    await settle();
    if (dropped) await reconnect();
    const read = stream.requestStreamEvents(one, 25, {purpose: 'prefetch'});
    const request = newest().find(f => f.limit === 25)!;
    part(request, [...rows(34, 40), mine]);
    answer(request, [...rows(17, 40), mine]);
    await read;
    await settle();
    expect(texts()).toEqual([...written(1, 40), 'A sent message']);
    expect(held()).toEqual(numbers(1, 40));
  });

  test('two messages sent while undecided that one row confirms are two bubbles, once each', async () => {
    front();
    sessions = [session(one, {working: true}), session(two)];
    await fill(1, 40);
    await reconnect();
    await sendIn(one, 'First sent message', 'Second sent message');
    accepted();
    const both = row(130, one, {kind: 'USER', text: 'First sent message\nSecond sent message', ...now()});
    live(both);
    await settle();
    answer(newest()[0], [...rows(41, 129), both]);
    await settle();
    expect(texts()).toEqual([...written(1, 129), 'First sent message', 'Second sent message']);
  });

  test.each(['a cut', '15 seconds'])('messages that are not confirmed stay on screen through %s', async way => {
    front();
    await fill(1, 40);
    await sendIn(one, 'Sent before the drop');
    await drop();
    stream.enqueueTurn(one, 'Written while away');
    await accept();
    await sendIn(one, 'Sent after the drop');
    live(row(401, one, now()));
    await settle();
    const mine = () => texts().filter(text => !String(text).startsWith('Made-up'));
    const all = mine();
    expect([...all].sort()).toEqual(['Sent after the drop', 'Sent before the drop', 'Written while away']);
    if (way === 'a cut') answer(newest()[0], rows(101, 400).map(item => ({...item, ...now(-500)})));
    await settle(16_000);
    expect(held().at(0)).toBe(way === 'a cut' ? 101 : 401);
    expect(mine()).toEqual(all);
  });

  test('an own echo dropped after a cut still confirms its message', async () => {
    await fill(1, 40);
    stream.prefetchStreamEvents(one);
    const request = newest().at(-1)!;
    const [id] = await sendIn(one, 'A sent message');
    answer(request, rows(61, 85));
    await settle();
    live(row(50, one, {kind: 'USER', text: 'A sent message', optimistic_id: id, ...now()}));
    await settle(1000);
    expect(held()).toEqual(numbers(61, 85));
    expect(texts()).toEqual(written(61, 85));
    expect(stream.getPentacleStreamState().optimisticSends?.[id]).toBeUndefined();
    await older(60, rows(1, 60).map(item => item.daemon_seq === 50 ? {...item, kind: 'USER', text: 'A sent message'} : item));
    expect(texts().filter(text => text === 'A sent message')).toHaveLength(1);
  });

  test('a snapshot that drops the chat ends its position, also when a message was just sent', async () => {
    await fill(21, 45, one, 25);
    await sendIn(one, 'A sent message');
    sessions = [session(two)];
    await reconnect();
    expect(held()).toEqual([]);
    expect(texts()).toEqual(['A sent message']);
    expect([earlier(), position()]).toEqual([false, undefined]);
    live(row(90));
    await settle();
    expect(held()).toEqual([90]);
  });
});

describe('before and without a session', () => {
  test('a first answer before the session list, and one for a chat the list does not name, are stored', async () => {
    const other = 'home:codex:other';
    for (const id of [one, other]) {
      const read = stream.requestStreamEvents(id, 25, {purpose: 'mount-fetch'});
      if (id === one) socket.message({type: 'session.inventory', sessions: []});
      answer(newest(id)[0], rows(1, 10, id), {session_generation: 'made-up-generation'});
      await read;
      expect([id, held(id)]).toEqual([id, numbers(1, 10)]);
    }
  });

  test('a snapshot without the chat takes its rows; back on the same connection it is read as new', async () => {
    await fill(21, 45, one, 25);
    sessions = [session(two)];
    await reconnect();
    expect([held(), position()]).toEqual([[], undefined]);
    sessions = [session(one), session(two)];
    socket.message({type: 'session.inventory', sessions});
    const read = stream.requestStreamEvents(one, 25, {purpose: 'mount-fetch'});
    // Its pieces are stored as they come. Rows 1 to 8 are all it has, below everything it held before.
    part(newest().at(-1)!, rows(5, 8));
    expect(held()).toEqual(numbers(5, 8));
    end(newest().at(-1)!, rows(1, 4));
    await read;
    live(row(9));
    await settle();
    expect(texts()).toEqual(written(1, 9));
    expect(earlier()).toBe(false);
  });
});

describe('the limit of 1,200 rows', () => {
  // More rows than the limit, loaded in a chat in front, which is then left.
  async function long() {
    const leave = front();
    await fill(1201, 1500);
    for (const first of [901, 601, 301, 1]) await older(300, rows(first, first + 299));
    expect(held()).toEqual(numbers(1, 1500));
    return leave;
  }

  test('a chat cut to the limit between a drop and its answer keeps one run, and its position moves', async () => {
    const leave = await long();
    await drop();
    leave();
    await accept();
    await fill(1, 40, two, 25);
    expect([held(), position(), earlier()]).toEqual([numbers(301, 1500), 301, true]);
    live(row(1511));
    await settle();
    answer(newest()[0], rows(1486, 1510));
    await settle();
    expect(held()).toEqual(numbers(312, 1511));
    expect([earlier(), position()]).toEqual([true, 312]);
    await older(20, rows(292, 311));
    expect(held().at(-1)).toBe(1511);
    const first = held()[0];
    expect(held()).toEqual(numbers(first, 1511));
    expect(position()).toBe(first);
  });

  test('a joining answer that takes a chat above the limit: its oldest rows go and the position moves', async () => {
    front();
    await fill(1, 1200, one, 1200);
    expect([held(), position()]).toEqual([numbers(1, 1200), 1]);
    await reconnect();
    live(row(1301));
    await settle();
    answer(newest()[0], rows(1001, 1300));
    await settle();
    expect([held(), position(), earlier()]).toEqual([numbers(102, 1301), 102, true]);
  });
});

describe('the last subscriber', () => {
  test('the last subscriber leaves: rows held before are joined, not topped up', async () => {
    await fill(1, 40);
    unsubscribe();
    unsubscribe = stream.subscribePentacleStream(jest.fn());
    await settle(0);
    await accept();
    live(row(101));
    await settle();
    expect(held()).toEqual(numbers(1, 40));
    answer(newest()[0], rows(77, 101));
    await settle();
    expect(held()).toEqual(numbers(77, 101));
  });
});

describe('a reader on older rows', () => {
  const hold = (id = one) => { const release = stream.holdPentacleChatRows(id); releases.push(release); return release; };
  const shown = (first: number, last: number) => { expect(held()).toEqual(numbers(first, last)); expect(texts()).toEqual(written(first, last)); };

  test.each([['in front', 300], ['not in front', 25]] as const)('a cut due after a drop waits for the reader, chat %s', async (place, limit) => {
    if (place === 'in front') front();
    await fill(1, 40);
    const release = hold();
    await reconnect();
    live(row(401));
    await settle();
    answer(newest()[0], rows(401 - limit, 400));
    await settle(30_000);
    shown(1, 40);
    expect(newest()).toHaveLength(1);
    release();
    await settle(0);
    expect(newest().map(f => f.limit)).toEqual([limit, limit]);
    shown(1, 40);
    answer(newest()[1], rows(402 - limit, 401));
    await settle(5000);
    shown(402 - limit, 401);
    expect([earlier(), position()]).toEqual([true, 402 - limit]);
    expect(newest()).toHaveLength(2);
  });

  test('a join is applied at once under a hold', async () => {
    front();
    await fill(1, 40);
    const release = hold();
    await reconnect();
    live(row(51));
    await settle();
    answer(newest()[0], rows(1, 50));
    await settle();
    shown(1, 51);
    release();
    await settle(1000);
    expect(newest()).toHaveLength(1);
  });

  test('a cut due on a decided chat: an answer that joins only the newer rows still waits, also after a drop', async () => {
    front();
    await fill(1, 40);
    const release = hold();
    const read = stream.requestStreamEvents(one, 300, {purpose: 'freshness-guard'});
    live(row(401));
    await settle();
    const both = [...numbers(1, 40), 401];
    expect(held()).toEqual(both);
    answer(newest().at(-1)!, rows(101, 400));
    await read;
    live(row(402));
    await settle();
    expect(held()).toEqual(both);
    answer(newest().at(-1)!, rows(103, 402));
    await settle();
    expect(held()).toEqual(both);
    await reconnect();
    answer(newest()[0], rows(104, 403));
    await settle();
    expect(held()).toEqual(both);
    release();
    await settle(0);
    answer(newest()[1], rows(105, 404));
    await settle();
    shown(105, 404);
  });

  test('an answer that joins below a due cut and ends below the newest row held is asked again', async () => {
    front();
    await fill(1, 40);
    hold();
    const read = stream.requestStreamEvents(one, 300, {purpose: 'freshness-guard'});
    live(row(401));
    await settle();
    answer(newest().at(-1)!, rows(101, 400));
    await read;
    const again = stream.requestStreamEvents(one, 300, {purpose: 'freshness-guard'});
    const count = newest().length;
    answer(newest().at(-1)!, rows(31, 330));
    await again;
    await settle(0);
    expect(held()).toEqual([...numbers(1, 40), 401]);
    expect(newest()).toHaveLength(count + 1);
    answer(newest().at(-1)!, rows(21, 401));
    await settle();
    shown(1, 401);
  });

  test('the 15 seconds stand still under a hold and start anew when it ends', async () => {
    await fill(1, 40);
    await reconnect();
    live(row(401));
    await settle(10_000);
    const release = hold();
    answer(newest()[0], rows(376, 400));
    await settle(20_000);
    shown(1, 40);
    release();
    await settle(14_000);
    shown(1, 40);
    await settle(1500);
    shown(401, 401);
  });

  test('two readers: only the last one to leave ends the hold; leaving twice or a decided chat sends nothing', async () => {
    front();
    await fill(1, 40);
    const [first, second] = [hold(), hold()];
    await reconnect();
    answer(newest()[0], rows(101, 400));
    await settle();
    first();
    first();
    await settle(1000);
    expect(newest()).toHaveLength(1);
    shown(1, 40);
    second();
    await settle(0);
    expect(newest()).toHaveLength(2);
    answer(newest()[1], rows(101, 400));
    await settle();
    shown(101, 400);
    hold()();
    await settle(1000);
    expect(newest()).toHaveLength(2);
  });

  test.each(['in front', 'not in front'])('a reader who comes and goes has one newest read out at a time, chat %s', async place => {
    if (place === 'in front') front();
    await fill(1, 40);
    const release = hold();
    await reconnect();
    live(row(401));
    await settle();
    answer(newest()[0], rows(101, 400));
    await settle();
    release();
    for (let n = 0; n < 10; n++) {
      hold()();
      await settle(200);
      expect(newest()).toHaveLength(2);
    }
  });

  test.each([
    ['is in it: never called unconfirmed', true],
    ['is not in it: called unconfirmed once an answer decides', false],
  ])('an answer that waits for the reader proves nothing about a sent text without a receipt; the text %s', async (_, known) => {
    front();
    await fill(1, 40);
    const [id] = await sendIn(one, 'A sent message');
    const release = hold();
    await reconnect();
    const status = () => stream.getPentacleStreamState().optimisticSends?.[id]?.status;
    // The service has no receipt for the text, but its row is there.
    for (const query of socket.sent.filter(f => f.type === 'send.receipt.get'))
      socket.message({type: 'send.receipt.get.ok', request_id: query.request_id, found: false, receipts: []});
    const page = rows(101, 400).map(item => known && item.daemon_seq === 390 ? {...item, kind: 'USER', text: 'A sent message', optimistic_id: id, ...now()} : item);
    answer(newest()[0], page);
    await settle();
    expect(held()).toEqual(numbers(1, 40));
    expect(status()).toBe('dispatched');
    release();
    await settle(0);
    answer(newest()[1], page);
    await settle();
    expect(texts()).toContain('A sent message');
    if (known) expect(status()).not.toBe('failed');
    else expect(status()).toBe('failed');
  });

  test('a reader who leaves while the connection is down or a read is on its way sends no read', async () => {
    front();
    await fill(1, 40);
    const [first, second] = [hold(), hold()];
    await drop();
    first();
    await accept();
    expect(newest()).toHaveLength(1);
    second();
    await settle(1000);
    expect(newest()).toHaveLength(1);
    answer(newest()[0], rows(101, 400));
    await settle();
    shown(101, 400);
  });
});

describe('what the chat in front knows while it is behind', () => {
  const waiting = () => stream.countWaitingRows(stream.getPentacleStreamState(), one);

  test('from the drop to the decision, only for the chat in front', async () => {
    await fill(1, 40);
    const leave = front();
    expect(behind()).toBeUndefined();
    await drop();
    expect(behind()).toEqual({streamId: one, waiting: 0, slow: false});
    leave();
    expect(behind()).toBeUndefined();
    await accept();
    live(row(51), row(52));
    await settle(5000);
    expect(behind()).toBeUndefined();
    front();
    expect(behind()).toEqual({streamId: one, waiting: 2, slow: false});
    await settle(3000);
    expect(behind()).toEqual({streamId: one, waiting: 2, slow: true});
    answer(newest()[0], rows(28, 52));
    await settle(0);
    expect(behind()).toBeUndefined();
    // The next drop has its own three seconds.
    await drop();
    expect(behind()).toEqual({streamId: one, waiting: 0, slow: false});
  });

  test.each([
    ['a snapshot no longer names it', async () => { sessions = [session(two)]; await accept(); }],
    ['a snapshot brings rows of it', async () => {
      await accept();
      socket.message({type: 'snapshot', sessions, events: rows(401, 402)});
    }],
    ['the reader refreshes', async () => stream.reconnectPentacleStream()],
  ])('no longer when %s', async (_, end) => {
    front();
    await fill(1, 40);
    await drop();
    await settle(3000);
    expect(behind()).toEqual({streamId: one, waiting: 0, slow: true});
    await end();
    expect(behind()).toBeUndefined();
  });

  test('the 15 seconds end it without an answer', async () => {
    front();
    await fill(1, 40);
    await reconnect();
    live(row(401));
    await settle(14_000);
    expect(behind()).toEqual({streamId: one, waiting: 1, slow: true});
    await settle(2000);
    expect(behind()).toBeUndefined();
    expect(held()).toEqual([401]);
  });

  test('counts the rows that would show: no blank one, no copy, none of its own messages', async () => {
    front();
    await fill(1, 40);
    const [id] = await sendIn(one, 'A made-up question');
    accepted();
    await reconnect();
    live(row(40), row(51), row(51), ...blank(52, 53), row(54), row(55, one, {kind: 'USER', text: 'A made-up question', optimistic_id: id}));
    await settle();
    expect(waiting()).toBe(2);
    answer(newest()[0], rows(1, 50));
    await settle();
    expect(waiting()).toBe(0);
  });

  test('a cut that waits for a reader on a decided chat puts it behind', async () => {
    front();
    await fill(1, 40);
    const release = stream.holdPentacleChatRows(one);
    releases.push(release);
    const read = stream.requestStreamEvents(one, 300, {purpose: 'freshness-guard'});
    answer(newest().at(-1)!, rows(101, 400));
    await read;
    await settle(10_000);
    expect(behind()).toEqual({streamId: one, waiting: 0, slow: false});
    release();
    await settle(3000);
    expect(behind()).toEqual({streamId: one, waiting: 0, slow: true});
  });
});

describe('at the edges of the rule', () => {
  const own = (seq: number, id?: string, extra: Frame = {}) =>
    row(seq, one, {kind: 'USER', text: 'A sent message', ...(id && {optimistic_id: id}), ...now(), ...extra});
  const confirmedBy = (seq: number) => events().filter(e => e.client_origin && e.correlatedDaemonSeq === seq);

  test('an own echo at the limit does not hide the row that left: the position moves', async () => {
    front();
    await fill(2, 1200, one, 1199);
    const [id] = await sendIn(one, 'A sent message');
    expect(position()).toBe(2);
    await reconnect();
    answer(newest()[0], [...rows(902, 1200), own(1201, id)]);
    await settle();
    expect(confirmedBy(1201)).toHaveLength(1);
    expect(held()).toEqual(numbers(held()[0], 1200));
    expect([held()[0] > 2, position(), earlier()]).toEqual([true, held()[0], true]);
  });

  test('the limit takes rows around a sent message, which goes with them and comes back with Load earlier', async () => {
    front();
    await fill(1, 40);
    const [id] = await sendIn(one, 'A sent message');
    live(own(41, id), ...rows(42, 1300));
    await settle(1000);
    const first = held()[0];
    expect([held(), first > 41, position(), earlier()]).toEqual([numbers(first, 1300), true, first, true]);
    expect(texts()).toEqual(written(first, 1300));
    await older(first, [...rows(1, 40), own(41), ...rows(42, first - 1)]);
    expect([held(), confirmedBy(41).length]).toEqual([[...numbers(1, 40), ...numbers(42, 1300)], 1]);
  });

  test('after a piece with a row that has no number no later piece of a first fill is stored', async () => {
    const read = stream.requestStreamEvents(one, 25, {purpose: 'mount-fetch'}).catch(() => undefined);
    const request = newest()[0];
    part(request, rows(33, 40));
    part(request, rows(25, 32).map(item => item.daemon_seq === 31 ? {...item, daemon_seq: undefined} : item));
    part(request, rows(17, 24));
    expect([held(), position()]).toEqual([numbers(33, 40), 33]);
    end(request);
    await read;
    await settle();
    expect([held(), position(), earlier()]).toEqual([numbers(33, 40), 33, true]);
  });

  test.each(['in one piece', 'in two pieces', 'in the last frame'])('a row that comes twice in a first fill confirms one of two messages with the same words, %s', async where => {
    await sendIn(one, 'A sent message', 'A sent message');
    accepted();
    const read = stream.requestStreamEvents(one, 25, {purpose: 'mount-fetch'});
    const request = newest()[0];
    part(request, [own(33), ...(where === 'in one piece' ? [own(33)] : []), ...rows(34, 40)]);
    if (where === 'in two pieces') part(request, [...rows(26, 32), own(33)]);
    end(request, where === 'in the last frame' ? [...rows(26, 32), own(33)] : []);
    await read;
    await settle();
    expect(confirmedBy(33)).toHaveLength(1);
    live(own(41));
    await settle();
    expect(confirmedBy(41)).toHaveLength(1);
    expect(texts().filter(text => text === 'A sent message')).toHaveLength(2);
  });

  test.each(['in a piece', 'in the last frame'])('a longer copy of a row that a first fill brings later is taken, %s', async where => {
    const read = stream.requestStreamEvents(one, 25, {purpose: 'mount-fetch'});
    const request = newest()[0];
    const grown = [...rows(26, 32), row(33, one, {text: 'Made-up row 33 and more'})];
    part(request, rows(33, 40));
    if (where === 'in a piece') part(request, grown);
    end(request, where === 'in a piece' ? [] : grown);
    await read;
    await settle();
    expect(texts()).toEqual([...written(26, 32), 'Made-up row 33 and more', ...written(34, 40)]);
  });

  test.each(['in front', 'not in front'])('the limit takes no row out under a reader and counts again when the last one leaves, chat %s', async place => {
    if (place === 'in front') front();
    await fill(1, 1200, one, 1200);
    const releases = [stream.holdPentacleChatRows(one), stream.holdPentacleChatRows(one)];
    live(...rows(1201, 1250));
    await settle(1000);
    expect(held()).toEqual(numbers(1, 1250));
    await reconnect();
    live(row(1301));
    await settle();
    answer(newest()[0], rows(place === 'in front' ? 1001 : 1240, 1300));
    await settle();
    expect([held(), position()]).toEqual([numbers(1, 1301), 1]);
    releases[0]();
    live(row(1302));
    await settle(1000);
    expect(held()).toEqual(numbers(1, 1302));
    releases[1]();
    live(row(1303));
    await settle(1000);
    expect([held(), position(), earlier()]).toEqual([numbers(104, 1303), 104, true]);
  });

  test('a page of older rows keeps its room when a reader leaves', async () => {
    front();
    await fill(301, 1500, one, 1200);
    const release = stream.holdPentacleChatRows(one);
    await older(300, rows(1, 300));
    release();
    live(row(1501));
    await settle(1000);
    expect(held()).toEqual(numbers(1, 1501));
  });

  test('a waiting row that a short answer above the rows held does not know is dropped', async () => {
    sessions = [session(one, {session_generation: 'first'}), session(two)];
    await reconnect();
    await fill(1, 40);
    await drop();
    await accept();
    live(row(70));
    await settle();
    sessions = [session(one, {session_generation: 'second'}), session(two)];
    socket.message({type: 'session.inventory', sessions});
    answer(newest()[0], rows(101, 105), {session_generation: 'second'});
    live(row(106));
    await settle();
    expect(held()).toEqual([...numbers(1, 40), ...numbers(101, 106)]);
  });

  test.each(['the next answer', '15 seconds'])('a waiting row of an earlier session is not stored by an empty answer of the new one: %s', async way => {
    sessions = [session(one, {session_generation: 'first'}), session(two)];
    await reconnect();
    await fill(1, 40);
    await reconnect();
    live(row(70));
    await settle();
    sessions = [session(one, {session_generation: 'second'}), session(two)];
    socket.message({type: 'session.inventory', sessions});
    end(newest()[0], [], {session_generation: 'second'});
    await settle();
    expect([held(), earlier(), newest().length]).toEqual([numbers(1, 40), false, 2]);
    if (way === '15 seconds') await settle(15_000);
    else answer(newest()[1], rows(101, 105), {session_generation: 'second'});
    await settle();
    expect([held(), position(), earlier()]).toEqual(way === '15 seconds' ? [[70], 70, true]
      : [[...numbers(1, 40), ...numbers(101, 105)], 1, false]);
  });

  test.each(['a second drop', 'a full waiting list'])('an echo thrown away with the waiting rows still confirms its message: %s', async way => {
    front();
    await fill(1, 40);
    const [id] = await sendIn(one, 'A sent message');
    await reconnect();
    live(own(41, id));
    if (way === 'a second drop') await reconnect();
    else live(...rows(42, 1241));
    await settle(0);
    expect(confirmedBy(41)).toHaveLength(1);
    // Shown while the chat is undecided, and no row of the chat.
    expect(texts()).toEqual([...written(1, 40), 'A sent message']);
    answer(newest().at(-1)!, rows(1301, 1600));
    await settle();
    expect(texts()).toEqual(written(1301, 1600));
    await older(1300, [...rows(1, 40), own(41), ...rows(42, 1300)]);
    expect(texts().filter(text => text === 'A sent message')).toHaveLength(1);
  });

  test('an echo below the position confirms a message with a photo by its file, as a stored one does', async () => {
    const key = 'a'.repeat(64);
    await fill(1, 40);
    stream.prefetchStreamEvents(one);
    const request = newest().at(-1)!;
    const id = stream.enqueueTurn(one, 'A made-up caption', [{key, content_type: 'image/png', name: 'made-up.png'} as never]);
    stream.dispatchQueuedSendsByOptimisticId(one, [id]);
    await settle(0);
    answer(request, rows(61, 85));
    await settle();
    live(row(50, one, {kind: 'USER', text: `Look at the image file at /made-up/${key}.png, then respond to the user's message: A made-up caption`, ...now()}));
    await settle(1000);
    expect(held()).toEqual(numbers(61, 85));
    expect(texts()).toEqual(written(61, 85));
    expect(stream.getPentacleStreamState().optimisticSends?.[id]).toBeUndefined();
  });

  test('a returned text below the position stays on a failed row for explicit Retry', async () => {
    await fill(1, 40);
    stream.prefetchStreamEvents(one);
    const request = newest().at(-1)!;
    const [id] = await sendIn(one, 'A sent message');
    answer(request, rows(61, 85));
    await settle();
    expect(texts()).toEqual([...written(61, 85), 'A sent message']);
    live(own(50, id, {raw: {returned_to_prompt: true}}));
    await settle(1000);
    expect([held(), texts()]).toEqual([numbers(61, 85), [...written(61, 85), 'A sent message']]);
    expect(stream.getPentacleStreamState().optimisticSends?.[id]?.status).toBe('failed');
    expect(socket.sent.filter(f => f.type === 'send')).toHaveLength(1);
  });

  test('a chat that comes to the front adopts the background read on its way: its 300 follows', async () => {
    await fill(1, 40);
    await reconnect();
    live(row(41));
    await settle();
    expect(newest().map(f => f.limit)).toEqual([25]);
    front();
    await settle();
    expect(newest().map(f => f.limit)).toEqual([25]);
    answer(newest()[0], rows(17, 41));
    await settle();
    expect(newest().map(f => f.limit)).toEqual([25, 300]);
  });

  test('an older page asked before a cut is dropped, also when a later cut goes below it again', async () => {
    await fill(1, 40);
    const small = stream.requestStreamEvents(one, 25, {purpose: 'prefetch'});
    const large = stream.requestStreamEvents(one, 300, {purpose: 'freshness-guard'});
    const [first, second] = [25, 300].map(limit => newest().filter(f => f.limit === limit).at(-1)!);
    answer(first, rows(101, 125));
    await small;
    expect(position()).toBe(101);
    const page = stream.requestStreamEvents(one, 20, {purpose: 'older-page'});
    const request = reads().at(-1)!;
    expect(request.before_daemon_seq).toBe(101);
    answer(second, rows(90, 389));
    await large;
    expect([held(), position()]).toEqual([numbers(90, 389), 90]);
    end(request, rows(81, 100).map(item => ({...item, text: item.text + ' from the old page'})));
    await page;
    await settle();
    expect([held(), position()]).toEqual([numbers(90, 389), 90]);
    expect(texts()).toEqual(written(90, 389));
  });

  test('a row that waited whole takes the place of its shortened copy in the answer', async () => {
    const whole = 'A long made-up text and its end';
    await fill(1, 40);
    await reconnect();
    live(row(41, one, {text: whole}));
    await settle();
    answer(newest()[0], [...rows(17, 40),
      row(41, one, {text: 'A long made-up text\n\n[Event truncated for backfill; original retained by daemon.]'})]);
    await settle();
    expect(texts()).toEqual([...written(1, 40), whole]);
  });

  test('two waiting rows with one time are two', async () => {
    front();
    await fill(1, 40);
    await reconnect();
    const time = now();
    const count = () => stream.countWaitingRows(stream.getPentacleStreamState(), one);
    live(row(51, one, time));
    expect(count()).toBe(1);
    live(row(52, one, time));
    expect(count()).toBe(2);
  });

  test('a burst of waiting rows tells its listeners at most once per batch and chat list window', async () => {
    await fill(1, 40);
    await reconnect();
    const listener = jest.fn();
    const leave = stream.subscribePentacleStream(listener);
    live(...rows(51, 250));
    await settle(1000);
    leave();
    expect(listener.mock.calls.length).toBeLessThanOrEqual(4);
    const last = stream.getPentacleStreamState().sessions.find(item => item.stream_id === one);
    expect(last?.last_text).toBe('Made-up row 250');
  });

  test('a message written while the agent works leaves at once while rows wait and a reader is on older ones, and idle passes', async () => {
    front();
    sessions = [session(one, {working: true}), session(two)];
    await fill(1, 40);
    await reconnect();
    releases.push(stream.holdPentacleChatRows(one));
    live(row(51));
    await settle();
    const [id] = await sendIn(one, 'A sent message');
    expect(socket.sent.filter(f => f.type === 'send').map(f => f.optimistic_id)).toEqual([id]);
    accepted();
    // The turn's end is a row and waits. The session list says idle, and that passes.
    live(row(52, one, {kind: 'SYSTEM', text: '─ Worked for 1s ' + '─'.repeat(40)}));
    sessions = [session(one, {working: false}), session(two)];
    socket.message({type: 'session.inventory', sessions});
    await settle();
    expect(stream.getPentacleStreamState().sessions.find(item => item.stream_id === one)?.working).toBe(false);
    expect(held()).toEqual(numbers(1, 40));
    const [next] = await sendIn(one, 'Another sent message');
    expect(socket.sent.filter(f => f.type === 'send').map(f => f.optimistic_id)).toEqual([id, next]);
  });
});
