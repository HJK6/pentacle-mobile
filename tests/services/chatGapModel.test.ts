// A model service with three chats against the phone's chat store. Seeded steps, checked after every step: the rows of
// a chat are one run without a gap, and a row leaves only for a reason the rule names.
jest.mock('expo-notifications', () => ({}));
jest.mock('../../src/config/pentacle', () => ({getDefaultPentacleWsUrl: () => 'ws://default.example/ws'}));
jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));

type Frame = Record<string, any>;
type Row = Frame & {daemon_seq: number; text: string; noise?: boolean};
type Asked = {frame: Frame; chat: string; before?: number; frames?: Frame[]; page?: Row[]; fault?: string; number?: number;
  undecided: boolean; at: number};
let socket: Socket;
class Socket {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  readyState = Socket.CONNECTING;
  sent: Frame[] = [];
  onopen?: () => void;
  onmessage?: (event: {data: string}) => void;
  onclose?: (event: {code: number}) => void;
  constructor(public url: string) { socket = this; }
  send(raw: string) { this.sent.push(JSON.parse(raw)); }
  message(data: Frame) { this.onmessage?.({data: JSON.stringify(data)}); }
  close() { this.readyState = Socket.CLOSED; this.onclose?.({code: 1006}); }
}
const credential = 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({
  client_kind: 'pentacle-mobile', credential_id: '123e4567-e89b-12d3-a456-426614174000',
  proof_key: Buffer.alloc(32, 7).toString('base64url'), version: 2,
})).toString('base64url');
const home = 'home:assistant', one = 'home:codex:one', two = 'home:codex:two';
const chats = [home, one, two];
const session = (id: string): Frame => id === home
  ? {stream_id: home, session_kind: 'assistant_composite', host: 'home', provider: 'composite', session_name: 'assistant',
    session_generation: 'fixture-generation', online: true, bootstrap_state: 'ready'}
  : {stream_id: id, host: 'home', provider: 'codex', session_name: id.slice(-3), online: true, working: id === one};
const original = global.WebSocket;
let stream: typeof import('../../src/services/pentacleStream');

// mulberry32: the same steps for the same seed everywhere.
const random = (seed: number) => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

class Model {
  next: () => number;
  seq = 100;
  time = Date.now();
  rows: Record<string, Row[]> = {[home]: [], [one]: [], [two]: []};
  live: Frame[] = [];
  asked: Asked[] = [];
  seen = 0;
  link?: Socket;
  sends = 0;
  unsettled: {id: string; text: string; chat: string}[] = [];
  front?: {chat: string; release: () => void};
  holds: {chat: string; release: () => void}[] = [];
  unsubscribe: () => void;
  // What the phone may be compared with: undecided since a drop, and since when a row of this connection waits.
  undecided: Record<string, boolean> = {};
  /** A cut waits for a reader: the row it was found above. */
  cutAbove: Record<string, number | undefined> = {};
  waitingSince: Record<string, number | undefined> = {};
  /** The first row that waits and that the chat would show, and whether the chat was read on this connection. */
  hiddenSince: Record<string, number | undefined> = {};
  askedNow: Record<string, boolean> = {};
  held: Record<string, number[]> = {[home]: [], [one]: [], [two]: []};
  delivered: Asked[] = [];
  forgotten?: string;
  silent = false;
  ending = false;
  trace: string[] = [];

  constructor(seed: number) {
    this.next = random(seed);
    this.unsubscribe = stream.subscribePentacleStream(jest.fn());
  }
  pick<T>(items: T[]): T { return items[Math.floor(this.next() * items.length)]; }
  chance(p: number) { return this.next() < p; }

  add(chat: string, extra: Partial<Row> = {}) {
    this.seq += 1 + Math.floor(this.next() * 3);
    this.time = Math.max(this.time + 1, Date.now());
    const noise = extra.text === undefined && this.chance(0.12);
    const row: Row = {...session(chat), kind: noise ? 'ASSIST' : chat === home ? 'ASSIST_TEXT' : 'ASSIST',
      text: noise ? '' : `Made-up row ${this.seq} of ${chat.slice(-3)}`, daemon_seq: this.seq, message_id: 'row-' + this.seq,
      timestamp: new Date(this.time).toISOString(), raw: chat === home ? {assistant_composite: true} : {}, ...extra, noise};
    this.rows[chat].push(row);
    if (this.connected()) this.live.push({...row});
    return row;
  }
  connected() { return !!this.link && this.link === socket && socket.readyState === Socket.OPEN; }

  // One frame of the connection's queue of live rows.
  deliverLive(count: number) {
    for (; count > 0 && this.live.length && this.connected(); count--) {
      const {noise, ...event} = this.live.shift()!;
      const chat = event.stream_id;
      if (this.undecided[chat]) this.waitingSince[chat] ??= Date.now();
      if (this.undecided[chat] && !noise && event.daemon_seq > this.held[chat].at(-1)!) this.hiddenSince[chat] ??= Date.now();
      socket.message({type: 'chat.event', event});
    }
  }
  collect() {
    if (!this.connected()) return;
    for (const frame of socket.sent.splice(0)) {
      if (frame.type === 'ping' && !this.silent) socket.message({type: 'pong'});
      if (frame.type === 'request_stream_events') {
        const chat = frame.stream_id, undecided = !!this.undecided[chat];
        if (frame.before_daemon_seq === undefined) this.askedNow[chat] = true;
        this.asked.push({frame, chat, before: frame.before_daemon_seq, undecided, at: Date.now(),
          number: undecided ? undefined : this.held[chat].at(-1)});
      }
      if (frame.type === 'send') this.land(frame);
    }
  }
  land(frame: Frame) {
    const sent = this.unsettled.find(item => item.id === frame.optimistic_id);
    socket.message({type: 'send.result', request_id: frame.request_id, delivery: 'landed', reason: 'batch_submitted'});
    if (sent && !(sent as Frame).pair) this.add(sent.chat, {kind: 'USER', text: sent.text, optimistic_id: sent.id});
  }
  /** Newest reads the service has not worked out yet. */
  unread(chat: string) { return this.asked.filter(item => item.chat === chat && item.before === undefined && !item.frames); }
  // The service works a page out, then its frames wait to be sent.
  read(asked: Asked, fault?: string) {
    const limit = asked.frame.limit ?? 50;
    asked.page = this.rows[asked.chat].filter(row => asked.before === undefined || row.daemon_seq < asked.before)
      .slice(-limit).map(row => ({...row}));
    asked.fault = fault;
    const base = {stream_id: asked.chat, request_id: asked.frame.request_id,
      ...(asked.chat === home && {session_generation: 'fixture-generation'})};
    const events = asked.page.map(({noise, ...event}) => event);
    asked.frames = [];
    if (events.length > 8) for (let i = events.length; i > 0; i -= 8)
      asked.frames.push({type: 'request_stream_events.chunk', ...base, events: events.slice(Math.max(0, i - 8), i)});
    if (fault === 'piece' && asked.frames.length) {
      const at = Math.floor(this.next() * asked.frames.length);
      asked.frames[at] = {...asked.frames[at], stream_id: asked.chat === two ? one : two};
    }
    asked.frames.push(fault === 'error' ? {type: 'request_stream_events.error', ...base, error: 'made up'}
      : {type: 'request_stream_events.ok', ...base, events: events.length > 8 ? [] : events, complete: fault !== 'incomplete'});
    if (fault === 'never') asked.frames = [];
  }
  deliver(asked: Asked, count = Infinity) {
    // After 30 seconds without a piece the phone has given the read up.
    if (Date.now() - asked.at >= 30_000) asked.fault ??= 'late';
    for (; count > 0 && asked.frames?.length && this.connected(); count--) {
      const frame = asked.frames.shift()!;
      if (asked.fault !== 'late') asked.at = Date.now();
      if (!asked.frames.length) this.delivered.push(asked);
      socket.message(frame);
    }
    if (!asked.frames?.length) this.asked = this.asked.filter(item => item !== asked);
  }

  accept() {
    if (socket?.readyState !== Socket.CONNECTING) return;
    if (this.link) this.dropped();
    this.link = socket;
    this.live = [];
    this.asked = [];
    socket.readyState = Socket.OPEN;
    socket.onopen?.();
    socket.message({type: 'welcome', auth: {operator: {protocol_version: 2, scheme: 'hmac-sha256-v2',
      nonce: 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8', expires_at: Date.now() / 1000 + 10}}});
    this.forgotten = !this.ending && this.front?.chat !== two && this.chance(0.1) ? two : undefined;
    socket.message({type: 'snapshot', sessions: chats.filter(id => id !== this.forgotten).map(session), events: []});
    if (this.forgotten) {
      // A chat that lost its rows holds nothing to join: the next row starts it.
      this.undecided[two] = false;
      this.cutAbove[two] = undefined;
      this.waitingSince[two] = this.hiddenSince[two] = undefined;
      this.unsettled = this.unsettled.filter(item => item.chat !== two);
      socket.message({type: 'session.inventory', sessions: chats.map(session)});
    }
  }
  dropped() {
    for (const chat of chats) {
      if (this.held[chat].length) this.undecided[chat] = true;
      this.waitingSince[chat] = this.hiddenSince[chat] = undefined;
      this.askedNow[chat] = false;
    }
    this.live = [];
    this.asked = [];
    this.link = undefined;
  }
  async tick(ms: number) {
    for (let left = ms; ; left -= 400) {
      const was = this.connected();
      this.collect();
      await jest.advanceTimersByTimeAsync(Math.max(0, Math.min(400, left)));
      if (was) this.check('time passes');
      if (was && !this.connected()) this.dropped();
      this.collect();
      if (left <= 400) return;
    }
  }

  phone(chat: string) {
    const events = stream.getPentacleStreamState().events.filter(event => event.stream_id === chat);
    const service = events.filter(event => event.client_origin !== true).map(event => event.daemon_seq);
    const own = events.filter(event => event.client_origin === true && Number.isFinite(event.correlatedDaemonSeq))
      .map(event => event.correlatedDaemonSeq!);
    const before = stream.__buildStreamEventsRequestPayloadForTests(chat, 1, 'older-page').before_daemon_seq as number | undefined;
    const all = [...new Set([...service, ...own])].sort((x, y) => x - y);
    const start = stream.selectStreamSlice(stream.getPentacleStreamState(), chat, {visibleCount: 0}).hasOlderHistoryPage === false;
    return {events, service, own, all, lo: before ?? all[0], hi: all.at(-1), start: before !== undefined && start};
  }

  check(step: string) {
    const say = (chat: string, what: string, more: unknown = '') =>
      { throw new Error(`${chat} after step ${this.trace.length} (${step}): ${what} ${JSON.stringify(more)}\n${this.trace.slice(-14).join('\n')}`); };
    for (const chat of chats) {
      const {events, service, own, all, lo, hi, start} = this.phone(chat);
      const kept = this.rows[chat].filter(row => !row.noise).map(row => row.daemon_seq);
      const answers = this.delivered.filter(item => item.chat === chat && item.before === undefined);
      if (lo !== undefined && hi !== undefined) {
        const missing = kept.filter(seq => seq >= lo && seq <= hi && !all.includes(seq));
        if (missing.length) say(chat, `a gap between ${lo} and ${hi}, missing`, missing);
        const below = all.filter(seq => seq < lo);
        if (below.length) say(chat, `held below Load earlier's position ${lo}`, below);
      }
      const twice = service.filter((seq, i) => service.indexOf(seq) !== i
        || (own.includes(seq) && own.filter(item => item === seq).length < 2));
      if (twice.length) say(chat, 'held twice', twice);
      if (start && kept.some(seq => seq < lo!)) say(chat, 'says the start of history is reached', lo);
      for (const {id, text} of this.unsettled.filter(item => item.chat === chat))
        if (!events.some(event => event.optimistic_id === id) && this.forgotten !== chat) {
          // Confirmed and below the position: kept, not shown.
          const row = this.rows[chat].find(item => item.optimistic_id === id || String(item.text).split('\n').includes(text));
          if (!row || lo === undefined || row.daemon_seq >= lo) say(chat, 'a sent message is gone', text);
        }
      const gone = this.held[chat].filter(seq => !all.includes(seq));
      const reader = this.holds.some(item => item.chat === chat);
      const waited = !reader && this.waitingSince[chat] !== undefined && Date.now() - this.waitingSince[chat]! >= 15_000;
      if (gone.length && this.forgotten !== chat) {
        const reached = answers.filter(item => (item.page?.length ?? 0) >= item.frame.limit && !item.fault);
        // Compared with the newest row held now or, on a decided chat, when the read was sent. A read sent while the
        // chat was empty has no such row.
        const cut = reached.some(({page, number, undecided}) => page![0].daemon_seq > gone.at(-1)!
          && (page![0].daemon_seq > this.held[chat].at(-1)! || (number === undefined ? !undecided : page![0].daemon_seq > number)));
        if (!cut && !waited) say(chat, 'rows left without a reason', gone);
        if (reader) say(chat, 'rows left under a reader', gone);
      }
      // Decided again: a read still out is compared with what the chat holds now.
      const added = all.filter(seq => !this.held[chat].includes(seq) && seq >= (this.held[chat].at(-1) ?? 0));
      let grew = added.length > 0;
      const valid = answers.some(item => !item.fault);
      const decided = () => {
        this.undecided[chat] = false;
        this.cutAbove[chat] = undefined;
        this.waitingSince[chat] = this.hiddenSince[chat] = undefined;
        for (const item of this.asked) if (item.chat === chat) item.number ??= hi;
      };
      const newest = this.held[chat].at(-1);
      if (reader && newest !== undefined) for (const {page, frame, fault, number} of answers) {
        if (fault) continue;
        const above = this.undecided[chat] ? this.cutAbove[chat] ?? newest : Math.min(number ?? newest, newest);
        if (page!.length >= frame.limit && page![0].daemon_seq > above) {
          // Live rows the phone had before the answer are stored first.
          if (!this.undecided[chat]) grew = added.at(-1)! >= page![0].daemon_seq;
          this.undecided[chat] = true;
          this.cutAbove[chat] ??= above;
        } else if (this.undecided[chat] && (!page!.length || page!.at(-1)!.daemon_seq >= (above === newest ? lo! : newest))) decided();
      }
      if (this.undecided[chat] && grew && (reader || !valid) && !waited) say(chat, 'a row stored while undecided', all.slice(-3));
      if (this.undecided[chat] && !reader && (gone.length || grew || valid)) decided();
      const hidden = this.connected() && !reader && this.hiddenSince[chat] !== undefined ? Date.now() - this.hiddenSince[chat]! : 0;
      if (hidden > 15_400) say(chat, 'new rows hidden for more than 15 seconds');
      const others = new Set(this.asked.filter(item => item.before === undefined).map(item => item.chat)).size;
      if (hidden > 2000 && !this.askedNow[chat] && others < 2) say(chat, 'rows wait and the chat is not read');
      this.held[chat] = all;
    }
    this.forgotten = undefined;
    this.delivered = [];
  }

  // The 15 seconds stand still while there is a reader and start anew after the last one.
  release(at: number) {
    const [gone] = this.holds.splice(at, 1);
    if (!gone) return;
    gone.release();
    if (this.holds.some(item => item.chat === gone.chat)) return;
    for (const since of [this.waitingSince, this.hiddenSince]) if (since[gone.chat] !== undefined) since[gone.chat] = Date.now();
  }
  leave() { this.front?.release(); this.front = undefined; }
  open(chat: string) {
    this.leave();
    if (this.chance(0.5)) stream.prefetchStreamEvents(chat);
    this.front = {chat, release: stream.registerFocusedPentacleStream(chat)};
    void stream.requestStreamEvents(chat, 25, {purpose: 'mount-fetch'}).catch(() => undefined);
  }
  async step() {
    const chat = this.pick(chats);
    const hold = (stream as Frame).holdPentacleChatRows as undefined | ((id: string) => () => void);
    const steps: [number, string, () => unknown][] = [
      [14, `live rows in ${chat}`, () => { for (let n = 1 + Math.floor(this.next() * 4); n; n--) this.add(chat); }],
      [12, 'live frames arrive', () => this.deliverLive(1 + Math.floor(this.next() * 12))],
      [4, 'all live frames arrive', () => this.deliverLive(Infinity)],
      [2, `a row grows in ${chat}`, () => {
        const row = this.rows[chat].at(-1);
        if (!row || row.noise || row.kind === 'USER') return;
        row.text += ' and more';
        if (this.connected()) this.live.push({...row});
      }],
      [12, 'the service works a page out', () => {
        const asked = this.asked.filter(item => !item.frames);
        if (asked.length) this.read(this.pick(asked), this.chance(0.2) ? this.pick(['piece', 'incomplete', 'error', 'never']) : undefined);
      }],
      [8, 'some frames of a page arrive', () => {
        const ready = this.asked.filter(item => item.frames?.length);
        if (ready.length) this.deliver(this.pick(ready), 1 + Math.floor(this.next() * 3));
      }],
      [10, 'a whole page arrives', () => {
        const ready = this.asked.filter(item => item.frames?.length);
        if (ready.length) this.deliver(this.pick(ready));
      }],
      [5, 'the connection closes', () => { if (this.connected()) socket.close(); }],
      [1, 'the connection falls silent', async () => { this.silent = true; await this.tick(16_000); this.silent = false; }],
      [1, 'the last subscriber leaves', () => {
        this.leave(); this.unsubscribe();
        this.unsubscribe = stream.subscribePentacleStream(jest.fn());
      }],
      [9, 'the service accepts the phone', () => this.accept()],
      [5, `rows are missed in ${chat}`, () => {
        if (this.connected()) return;
        for (let n = this.pick([3, 12, 30, 60, this.rows[chat].length < 500 ? 330 : 9]); n; n--) this.add(chat);
      }],
      [5, `open ${chat}`, () => this.open(chat)],
      [3, 'leave the chat', () => this.leave()],
      [2, `press ${chat}`, () => stream.prefetchStreamEvents(chat)],
      [4, 'Load earlier', () => {
        if (this.front) void stream.requestStreamEvents(this.front.chat, 20, {purpose: 'older-page'}).catch(() => undefined);
      }],
      [4, 'a message is sent', () => {
        const target = this.pick([one, two]);
        if (!this.connected()) return;
        const text = 'Sent message ' + ++this.sends;
        const id = stream.enqueueTurn(target, text);
        this.unsettled.push({id, text, chat: target});
        stream.dispatchQueuedSendsByOptimisticId(target, [id]);
      }],
      [2, 'two messages that one row confirms are sent', () => {
        if (!this.connected()) return;
        const pair = [1, 2].map(() => 'Sent message ' + ++this.sends);
        const ids = pair.map(text => stream.enqueueTurn(one, text));
        ids.forEach((id, i) => this.unsettled.push({id, text: pair[i], chat: one, pair: true} as never));
        stream.dispatchQueuedSendsByOptimisticId(one, ids);
        this.collect();
        this.add(one, {kind: 'USER', text: pair.join('\n')});
      }],
      [3, `a reader of older rows in ${chat}`, () => {
        if (hold && this.holds.length < 3) this.holds.push({chat, release: hold(chat)});
      }],
      [4, 'a reader goes', () => this.release(Math.floor(this.next() * this.holds.length))],
      [4, `a page overtakes the live rows of ${chat}`, () => {
        if (!this.connected()) return;
        if (!this.unread(chat).length) this.open(chat);
        this.check('a read is asked');
        this.collect();
        for (let n = 26 + Math.floor(this.next() * 10); n; n--) this.add(chat);
        const asked = this.unread(chat).at(-1);
        if (asked) { this.read(asked); this.deliver(asked); }
      }],
      [5, `two newest reads of ${chat} cross after a drop`, () => {
        if (this.connected() || socket.readyState !== Socket.CONNECTING) return;
        if (this.front?.chat !== chat) this.open(chat);
        for (let n = 30 + Math.floor(this.next() * 40); n; n--) this.add(chat);
        this.accept();
        stream.prefetchStreamEvents(chat);
        this.check('two reads are asked');
        this.collect();
        const reads = this.unread(chat);
        if (this.chance(0.5)) reads.reverse();
        const grows = this.chance(0.5);
        for (const asked of reads) {
          this.read(asked);
          if (grows) for (let n = 26; n; n--) this.add(chat);
        }
        for (const asked of reads.reverse()) { this.deliver(asked); this.check('one of two answers'); }
      }],
    ];
    let at = this.next() * steps.reduce((sum, [weight]) => sum + weight, 0);
    const [, name, run] = steps.find(([weight]) => (at -= weight) < 0)!;
    this.trace.push(name);
    await run();
    this.check(name);
    if (this.link && !this.connected()) this.dropped();
    const ms = this.pick([0, 0, 100, 400, 1200, 5000]);
    if (this.connected() || this.chance(0.5)) await this.tick(ms);
    this.trace.push(`${ms} ms pass`);
    this.check('time passes');
  }

  async rest(ms: number) {
    for (let left = ms; left > 0; left -= 400) {
      this.accept();
      await this.tick(400);
      this.deliverLive(Infinity);
      for (const asked of [...this.asked]) { if (!asked.frames || asked.fault) this.read(asked); this.deliver(asked); }
      this.check('at rest');
    }
  }
  async end() {
    this.trace.push('the end');
    this.ending = true;
    while (this.holds.length) this.release(0);
    // A chat left with live rows queued takes them in when it is opened again.
    for (const chat of chats) this.open(chat);
    this.leave();
    // The phone waits up to half a minute between two attempts.
    for (let n = 0; n < 100 && !this.connected(); n++) await this.rest(400);
    for (let link; link !== this.link;) {
      link = this.link;
      await this.rest(3000);
      for (const chat of chats) this.add(chat, {text: `Made-up row ${this.seq + 9} at the end`});
      await this.rest(20_000);
    }
    for (const chat of chats) {
      const kept = this.rows[chat].filter(row => !row.noise).map(row => row.daemon_seq);
      expect([chat, this.phone(chat).hi]).toEqual([chat, kept.at(-1)]);
      this.open(chat);
      await this.rest(1200);
      for (let page = 0; page < 40 && !this.phone(chat).start; page++) {
        void stream.requestStreamEvents(chat, 300, {purpose: 'older-page'}).catch(() => undefined);
        await this.rest(400);
        await this.tick(12_000);
      }
      expect([chat, this.phone(chat).all]).toEqual([chat, kept]);
      const texts = this.phone(chat).events.map(event => event.text);
      for (const {text} of this.unsettled.filter(item => item.chat === chat)) expect(texts.filter(item => item === text)).toEqual([text]);
    }
  }
}

beforeEach(() => {
  jest.useFakeTimers({now: Date.parse('2026-12-23T05:00:00.000Z')});
  jest.resetModules();
  global.WebSocket = Socket as unknown as typeof WebSocket;
  stream = require('../../src/services/pentacleStream');
  stream.setPentacleAuthToken(credential);
});
afterEach(() => {
  stream.__resetPentacleStreamForTests();
  global.WebSocket = original;
  jest.useRealTimers();
});

// Chosen so that they find most of the ways the rule can be weakened.
const seeds = process.env.CHAT_GAP_SEEDS ? process.env.CHAT_GAP_SEEDS.split(',').map(Number) : [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 24];
test.each(seeds)('no gap, no double and no row lost without a reason, seed %i', async seed => {
  const model = new Model(seed);
  for (const chat of chats) for (let n = 0; n < 30; n++) model.add(chat);
  await model.tick(0);
  try {
    for (let n = 0; n < 160; n++) await model.step();
    await model.end();
  } catch (error) {
    throw new Error(`seed ${seed}: ${(error as Error).message}\n${model.trace.slice(-6).join('\n')}`);
  } finally {
    model.leave();
    model.unsubscribe();
  }
});
