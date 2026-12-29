// A model service with three chats against the phone's chat store. Seeded steps, checked after every frame. What a chat
// has to hold comes from the frames alone, by the rule written down here a second time: one run of the service's rows
// between two numbers. The phone is never asked for them. Where only the phone knows, as how far its queue of live rows
// is stored, every possibility is followed, and one of them has to fit.
jest.mock('expo-notifications', () => ({}));
jest.mock('../../src/config/pentacle', () => ({getDefaultPentacleWsUrl: () => 'ws://default.example/ws'}));
jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));

type Frame = Record<string, any>;
type Row = Frame & {daemon_seq: number; text: string; noise?: boolean; earlier?: boolean; came?: boolean};
type Asked = {frame: Frame; chat: string; before?: number; frames?: Frame[]; page?: Row[]; fault?: string; at: number;
  /** A later read of the same kind was asked: the phone may have given this one up. */
  passed?: boolean;
  /** Given up by the phone, whatever else is wrong with it. */
  late?: boolean;
  /** The newest number of the service when it worked the page out. */
  upTo?: number};
/** What a chat may hold. `lo` and `hi` are the ends of its run, rows without a text counted. */
type Held = {
  lo?: number; hi?: number;
  /** An answer has set the Load earlier position. */
  position: boolean;
  undecided: boolean;
  /** A cut waits for a reader: the row it was found above. */
  cutAbove?: number;
  waits: number[];
  /** The newest row of a full waiting list that was thrown away. An answer that ends below it decides nothing. */
  thrownOut?: number;
  /** When waiting rows are shown without an answer, and that the time has come. */
  showAt?: number; overdue: boolean;
  /** Live rows the phone took in and has not stored. A chat left with some keeps them and those that follow until it is
   * opened or read. */
  queue: {seq: number; at: number}[]; left: boolean;
  /** The read all rows held came from. */
  filledBy?: string;
  cuts: number;
  /** For each read out: the newest row held when it was asked, or for an older page the cuts until then. */
  asked: Record<string, number | undefined>;
  ignored: string[];
  /** An answer said that the service has nothing here: rows of an earlier session. */
  gaps: [number, number][];
};
const nothing = (): Held => ({position: false, undecided: false, waits: [], overdue: false, queue: [], left: false, cuts: 0, asked: {},
  ignored: [], gaps: []});
const LIMIT = 1200;
let socket: Socket;
let model: Model | undefined;
class Socket {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  readyState = Socket.CONNECTING;
  sent: Frame[] = [];
  onopen?: () => void;
  onmessage?: (event: {data: string}) => void;
  onclose?: (event: {code: number}) => void;
  constructor(public url: string) { socket = this; }
  send(raw: string) {
    this.sent.push(JSON.parse(raw));
    model?.sentFrame(this, this.sent.at(-1)!);
  }
  message(data: Frame) { this.onmessage?.({data: JSON.stringify(data)}); }
  close() {
    this.readyState = Socket.CLOSED;
    this.onclose?.({code: 1006});
    model?.closed(this);
  }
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
  : {stream_id: id, host: 'home', provider: 'codex', session_name: id.slice(-3), online: true, working: id === one,
    ...(id === two && {session_generation: 'fixture-' + generation})};
let generation = 1;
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
  /** What each chat may hold. */
  may: Record<string, Held[]> = {[home]: [nothing()], [one]: [nothing()], [two]: [nothing()]};
  /** Whether the chat was read on this connection, and since when a row that it would show waits. */
  askedNow: Record<string, boolean> = {};
  waitsSince: Record<string, number | undefined> = {};
  full = false;
  byNumber = new Map<string, Row>();
  showing: Record<string, number[]> = {[home]: [], [one]: [], [two]: []};
  /** The rows that confirm sent messages, by the message's id and by its words. */
  echoes = new Map<string, Row>();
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
    this.byNumber.set(chat + row.daemon_seq, row);
    if (!noise) this.showing[chat].push(row.daemon_seq);
    if (row.kind === 'USER') for (const key of [row.optimistic_id, ...row.text.split('\n')]) if (key) this.echoes.set(chat + key, row);
    if (this.connected()) this.live.push({...row});
    return row;
  }
  connected() { return !!this.link && this.link === socket && socket.readyState === Socket.OPEN; }

  // ---- What a chat may hold ----

  /** Every way of storing some of the queue in its order. It is stored within a quarter of a second, and in the
   * chat in front at 32 rows. */
  queued(held: Held, chat: string): Held[] {
    if (held.left || !held.queue.length) return [held];
    const due = Math.max(this.front?.chat === chat ? held.queue.length - 32 : 0, held.queue.filter(item => Date.now() - item.at > 400).length);
    return Array.from({length: held.queue.length - due + 1}, (_, n) => this.stored(held, due + n)).flat();
  }
  stored(held: Held, count = held.queue.length): Held[] {
    const next = {...held, queue: held.queue.slice(count)};
    const first = held.hi === undefined ? held.queue[0]?.seq : undefined;
    for (const {seq} of held.queue.slice(0, count)) this.take(next, seq);
    // A read asked while the chat was empty is compared with what its first batch brought.
    if (first === undefined || !count) return [next];
    return [...new Set([first, next.hi!])].map(seq => ({...next, asked: this.numbered(next, seq)}));
  }
  numbered(held: Held, seq = held.hi) {
    return Object.fromEntries(Object.entries(held.asked).map(([id, number]) => [id, number ?? seq]));
  }
  take(held: Held, seq: number) {
    if (held.lo !== undefined && seq < held.lo) return;
    held.lo = Math.min(held.lo ?? seq, seq);
    held.hi = Math.max(held.hi ?? seq, seq);
    held.filledBy = undefined;
  }
  decide(held: Held, above = Infinity, oldest = -Infinity) {
    for (const seq of held.waits) if (seq <= above || seq >= oldest) this.take(held, seq);
    Object.assign(held, {undecided: false, cutAbove: undefined, thrownOut: undefined, waits: [], showAt: undefined, overdue: false});
    held.asked = this.numbered(held);
  }
  /** The 15 seconds are over: the new rows alone, the older ones behind Load earlier. */
  show(held: Held, chat: string) {
    const rows = held.waits.filter(seq => seq > held.hi!);
    if (!rows.some(seq => !this.row(chat, seq).noise)) return;
    Object.assign(held, {lo: Math.min(...rows), hi: Math.max(...rows), position: true, cuts: held.cuts + 1, gaps: [], filledBy: undefined});
    this.decide(held);
  }
  /** The rows with something to show from one number to another. */
  listed(chat: string, lo = Infinity, hi = -Infinity) {
    const numbers = this.showing[chat];
    const from = (seq: number) => {
      let low = 0, high = numbers.length;
      while (low < high) { const at = (low + high) >> 1; if (numbers[at] < seq) low = at + 1; else high = at; }
      return low;
    };
    return numbers.slice(from(lo), from(hi + 1));
  }
  row(chat: string, seq: number) { return this.byNumber.get(chat + seq)!; }
  reads(chat: string) { return this.holds.some(item => item.chat === chat); }
  /** One thing happens to a chat, told before the phone hears of it. */
  happens(chat: string, change: (held: Held) => Held[]) {
    const found = new Map<string, Held>();
    for (const held of this.may[chat]) {
      if (held.showAt !== undefined && held.showAt <= Date.now()) {
        Object.assign(held, {showAt: undefined, overdue: true});
        this.show(held, chat);
      }
      for (const one of this.queued(held, chat)) {
        const next = {...one, waits: [...one.waits], queue: [...one.queue], ignored: [...one.ignored], asked: {...one.asked}};
        for (const result of change(next)) {
          const {waits, queue} = result;
          found.set(JSON.stringify({...result, waits: [waits.length, waits[0], waits.at(-1)], queue: [queue.length, queue[0]]}), result);
        }
      }
    }
    this.may[chat] = [...found.values()];
  }
  comes(chat: string, ...seqs: number[]) {
    for (const seq of seqs) this.row(chat, seq).came = true;
    this.happens(chat, held => seqs.reduce((all, seq) => all.flatMap(item => this.came(item, chat, seq)), [held]));
  }
  came(held: Held, chat: string, seq: number): Held[] {
    if (!held.undecided) {
      held.queue.push({seq, at: Date.now()});
      // A sent message's row, and the first one after a send, take the queue with them.
      return this.row(chat, seq).kind === 'USER' ? this.stored(held) : held.left ? [held, ...this.stored(held)] : [held];
    }
    if (held.waits.length >= LIMIT) Object.assign(held, {thrownOut: Math.max(held.thrownOut ?? 0, ...held.waits), waits: []});
    held.waits.push(seq);
    if (held.overdue) this.show(held, chat);
    else if (!this.reads(chat)) held.showAt ??= Date.now() + 15_000;
    return [held];
  }
  sentFrame(from: Socket, frame: Frame) {
    if (from !== this.link || frame.type !== 'request_stream_events') return;
    const chat = frame.stream_id, before = frame.before_daemon_seq as number | undefined;
    if (before === undefined) this.askedNow[chat] = true;
    for (const item of this.asked) if (item.chat === chat && (item.before === undefined) === (before === undefined)) item.passed = true;
    this.asked.push({frame, chat, before, at: Date.now()});
    this.happens(chat, held => (before === undefined && !held.undecided ? this.stored(held) : [held]).map(item => ({...item,
      asked: {...item.asked, [frame.request_id]: before !== undefined ? item.cuts : item.undecided ? undefined : item.hi}})));
  }
  closed(from: Socket) {
    if (from !== this.link) return;
    this.link = undefined;
    this.live = [];
    this.asked = [];
    for (const chat of chats) {
      this.askedNow[chat] = false;
      this.happens(chat, held => (held.left ? [held] : [held, ...this.stored(held)]).map(item => ({...item, queue: [], left: false, asked: {}, ignored: [],
        filledBy: undefined, waits: [], thrownOut: undefined, showAt: undefined, overdue: false, undecided: item.hi !== undefined})));
    }
  }
  /** One frame of a page, by the rule. */
  answers(asked: Asked, frame: Frame) {
    // This one only labels rows of the front desk.
    if (String(asked.frame.request_id).startsWith('assistant-origins')) return;
    const {chat, before, page} = asked, id = asked.frame.request_id as string, limit = asked.frame.limit as number | undefined;
    const last = frame.type !== 'request_stream_events.chunk', wrong = frame.stream_id !== chat || asked.late;
    const oldest = page![0]?.daemon_seq, newest = page!.at(-1)?.daemon_seq;
    this.happens(chat, held => {
      const others = asked.passed && !held.ignored.includes(id) ? [{...held, ignored: [...held.ignored, id]}] : [];
      if (wrong) held.ignored.push(id);
      const ignored = held.ignored.includes(id);
      if (!last) {
        if (before !== undefined || ignored || !frame.events.length) return [held, ...others];
        const numbers = frame.events.map((event: Frame) => event.daemon_seq) as number[];
        if (held.undecided) {
          // The pieces up to this one are every row of the service from its first one on. They join when they reach the run.
          const reached = Math.min(...numbers), {hi, cutAbove, thrownOut} = held;
          if (frame.session_generation !== session(chat).session_generation || reached > (cutAbove ?? hi)! || newest! < held.lo! || (cutAbove !== undefined && newest! < hi!)
            || (thrownOut !== undefined && newest! < thrownOut)) return [held, ...others];
          held.lo = Math.min(held.lo!, held.position ? held.lo! : reached);
          held.hi = Math.max(hi!, newest!);
          held.filledBy = undefined;
          this.decide(held);
          return [held, ...others];
        }
        if (held.hi !== undefined && held.filledBy !== id) return [held, ...others];
        // Only an opened chat takes the first pieces of its rows as they come, any other read counts at its end.
        const first = held.hi === undefined, later = first ? {...held} : undefined;
        if (first && newest !== Math.max(...numbers)) return [held, ...others];
        held.lo = Math.min(held.lo ?? Infinity, ...numbers);
        held.hi = Math.max(held.hi ?? -Infinity, ...numbers);
        Object.assign(held, {position: true, filledBy: id});
        if (first) held.asked = this.numbered(held);
        return [held, ...(later ? [later] : []), ...others];
      }
      if (before !== undefined) {
        if (ignored || asked.fault || held.asked[id] !== held.cuts || held.lo! > before) return [held, ...others];
        if (oldest !== undefined) held.lo = Math.min(held.lo!, oldest);
        return [held, ...others];
      }
      if (ignored || asked.fault) return [held, ...others, ...(held.undecided ? [] : this.stored(held))];
      return [...others, ...(held.undecided ? [held] : this.stored(held)).map(item => {
        const next = {...item, asked: {...item.asked}};
        const number = next.asked[id];
        const {lo, hi, cutAbove} = next, first = hi === undefined || next.filledBy === id;
        const full = !!limit && page!.length >= limit, above = cutAbove ?? hi;
        if (next.thrownOut !== undefined && !(newest! >= next.thrownOut)) return next;
        if (oldest === undefined || newest === undefined) {
          // "In a chat that had no position the lower of the answer's oldest row and its own": with an empty answer its own.
          if (!next.position && hi !== undefined && !(next.undecided && next.waits.some(seq => seq > hi))) next.position = true;
          // Without a new row that waits: what is missing up to here is of an earlier session.
          if (next.undecided && !next.waits.some(seq => seq > hi!)) {
            next.gaps = [...next.gaps, [hi!, asked.upTo! + 1]];
            this.decide(next);
          }
          return next;
        }
        if (next.undecided) {
          if (newest < lo! || (cutAbove !== undefined && newest < hi!)) return next;
        } else if (next.position && newest < lo!) return next;
        const cut = full && (next.undecided ? oldest > above! : (number !== undefined && oldest > number) || (hi !== undefined && oldest > hi));
        if (next.undecided && !cut && oldest > above! && !limit) return next;
        if (cut && this.reads(chat)) {
          next.cutAbove = next.undecided ? cutAbove ?? hi : number !== undefined && oldest > number ? number : hi;
          return {...next, undecided: true, filledBy: undefined};
        }
        const none = next.undecided && !cut && oldest > above!;
        next.lo = cut ? oldest : Math.min(lo ?? oldest, oldest);
        next.hi = Math.max(hi ?? newest, newest);
        if (cut) Object.assign(next, {cuts: next.cuts + 1, gaps: []});
        if (none) next.gaps = [...next.gaps, [hi!, oldest]];
        Object.assign(next, {position: true, filledBy: first ? id : undefined});
        if (next.undecided) this.decide(next, none ? above : undefined, none ? oldest : undefined);
        else next.asked = this.numbered(next);
        return next;
      })];
    });
  }

  // One frame of the connection's queue of live rows.
  deliverLive(count: number) {
    for (; count > 0 && this.live.length && this.connected(); count--) {
      const {noise, earlier, came, ...event} = this.live.shift()!;
      this.comes(event.stream_id, event.daemon_seq);
      socket.message({type: 'chat.event', event});
      this.check('a live frame');
    }
  }
  collect() {
    if (!this.connected()) return;
    for (const frame of socket.sent.splice(0)) {
      if (frame.type === 'ping' && !this.silent) socket.message({type: 'pong'});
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
    asked.upTo = this.seq;
    asked.page = this.rows[asked.chat].filter(row => !row.earlier && (asked.before === undefined || row.daemon_seq < asked.before))
      .slice(-limit).map(row => ({...row}));
    // A piece of another chat is none when the answer comes in one.
    asked.fault = fault === 'piece' && asked.page.length <= 8 ? undefined : fault;
    const {session_generation} = session(asked.chat);
    const base = {stream_id: asked.chat, request_id: asked.frame.request_id, ...(session_generation && {session_generation})};
    const events = asked.page.map(({noise, earlier, came, ...event}) => event);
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
    if (Date.now() - asked.at >= 30_000) { asked.late = true; asked.fault ??= 'late'; }
    for (; count > 0 && asked.frames?.length && this.connected(); count--) {
      const frame = asked.frames.shift()!;
      if (!asked.late) asked.at = Date.now();
      this.answers(asked, frame);
      socket.message(frame);
      this.check(`a frame of a page of ${asked.page!.length} up to ${asked.page!.at(-1)?.daemon_seq}, asked ${asked.before ? `before ${asked.before}` : `for ${asked.frame.limit}`}${asked.fault ? ', ' + asked.fault : ''}`);
    }
    if (!asked.frames?.length) this.asked = this.asked.filter(item => item !== asked);
  }

  accept() {
    if (socket?.readyState !== Socket.CONNECTING) return;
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
      this.may[two] = [nothing()];
      this.unsettled = this.unsettled.filter(item => item.chat !== two);
    }
    socket.message({type: 'session.inventory', sessions: chats.map(session)});
  }
  async tick(ms: number) {
    for (let left = ms; ; left -= 400) {
      this.collect();
      await jest.advanceTimersByTimeAsync(Math.max(0, Math.min(400, left)));
      this.check('time passes');
      this.collect();
      if (left <= 400) return;
    }
  }

  phone(chat: string) {
    const events = stream.getPentacleStreamState().eventBucketsByStream?.[chat]?.events ?? [];
    const service = events.filter(event => event.client_origin !== true).map(event => event.daemon_seq);
    const own = events.filter(event => event.client_origin === true && Number.isFinite(event.correlatedDaemonSeq))
      .map(event => event.correlatedDaemonSeq!);
    const before = stream.__buildStreamEventsRequestPayloadForTests(chat, 1, 'older-page').before_daemon_seq as number | undefined;
    const all = [...new Set([...service, ...own])].sort((x, y) => x - y);
    const start = before !== undefined
      && stream.selectStreamSlice(stream.getPentacleStreamState(), chat, {visibleCount: 0}).hasOlderHistoryPage === false;
    return {events, service, all, held: new Set(all), before, start};
  }
  /** The rows a chat shows when it holds this: its run, and besides only messages of the phone, above it while their row
   * waits or where an earlier session's rows are missing. */
  shows(held: Held, chat: string, phone: ReturnType<Model['phone']>): string | undefined {
    const {lo, hi} = held;
    if (phone.before !== (held.position ? lo : undefined)) return `Load earlier's position is not ${lo}`;
    const gap = (seq: number) => held.gaps.some(([above, below]) => seq > above && seq < below);
    const rows = this.listed(chat, lo, hi).filter(seq => !gap(seq));
    const missing = rows.filter(seq => !phone.held.has(seq)), run = new Set(rows);
    if (missing.length) return `missing ${missing}`;
    const more = phone.all.filter(seq => !run.has(seq));
    if (more.some(seq => phone.service.includes(seq) || !(held.undecided && seq > hi!) && !gap(seq))) return `held besides ${more}`;
    for (const {id, text} of this.unsettled.filter(item => item.chat === chat)) {
      const row = this.confirms(chat, id, text), shown = phone.events.filter(event => event.optimistic_id === id);
      // Confirmed and below the position: kept, not shown. Without a row that came the phone cannot know.
      const below = !!row && lo !== undefined && row.daemon_seq < lo;
      if (shown.length > 1 || (!below && !shown.length) || (below && shown.length && (row.came || shown[0].correlatedDaemonSeq !== undefined)))
        return `the sent message ${text} stands there ${shown.length} times`;
      if (shown.length && row && phone.service.includes(row.daemon_seq)) return `the sent message ${text} and its row`;
    }
    return undefined;
  }
  /** The phone matches one row to all messages of a chat that no row has confirmed yet, or to one. */
  settled(chat: string) {
    return this.unsettled.filter(item => item.chat === chat).every(({id, text}) => {
      const row = this.confirms(chat, id, text);
      return row && this.may[chat].every(held => row.daemon_seq <= held.hi! && (row.came || row.daemon_seq >= held.lo!));
    });
  }
  confirms(chat: string, id: string, text: string) {
    return this.echoes.get(chat + id) ?? this.echoes.get(chat + text);
  }

  check(step: string) {
    const say = (chat: string, what: string, more: unknown = '') =>
      { throw new Error(`${chat} after step ${this.trace.length} (${step}): ${what} ${JSON.stringify(more)}\n${this.trace.slice(-14).join('\n')}`); };
    for (const chat of chats) {
      const phone = this.phone(chat);
      if (new Set(phone.service).size < phone.service.length) say(chat, 'held twice');
      this.happens(chat, held => [held, ...this.limited(held, chat)]);
      const why = this.may[chat].map(held => this.shows(held, chat, phone));
      if (why.every(Boolean)) say(chat, 'the phone holds something else', {
        phone: [phone.before, phone.all[0], phone.all.at(-1), phone.all.length], possible: why.length,
        near: this.may[chat].map((held, i) => ({why: why[i], ...held, asked: undefined, queue: held.queue.length}))
          .sort((x, y) => Math.abs(x.hi! - phone.all.at(-1)!) - Math.abs(y.hi! - phone.all.at(-1)!)).slice(0, 3)});
      this.may[chat] = this.may[chat].filter((_, i) => !why[i]);
      const {lo} = this.may[chat][0];
      if (phone.start && this.rows[chat].some(row => !row.noise && !row.earlier && row.daemon_seq < lo!)) say(chat, 'says the start of history is reached', lo);
      const waits = this.connected() && !this.reads(chat)
        && this.may[chat].every(held => held.undecided && held.waits.some(seq => seq > held.hi! && !this.row(chat, seq).noise));
      this.waitsSince[chat] = waits ? this.waitsSince[chat] ?? Date.now() : undefined;
      const others = new Set(this.asked.filter(item => item.before === undefined).map(item => item.chat)).size;
      if (waits && Date.now() - this.waitsSince[chat]! > 2000 && !this.askedNow[chat] && others < 2) say(chat, 'rows wait and the chat is not read');
    }
  }
  /** Over its limit a chat gives up its oldest rows. It has none in the front desk, in front with older pages, or under a reader. */
  limited(held: Held, chat: string): Held[] {
    if (held.lo === undefined || chat === home || this.reads(chat) || this.rows[chat].length < LIMIT) return [];
    const own = this.unsettled.filter(item => item.chat === chat).map(item => this.confirms(chat, item.id, item.text)?.daemon_seq ?? Infinity);
    const listed = this.listed(chat, held.lo, held.hi);
    if (listed.length + own.length <= LIMIT) return [];
    const rows = [...listed.filter(seq => !own.includes(seq)), ...own.filter(seq => seq >= held.lo!)].sort((x, y) => x - y);
    // Its own messages count too, some longer than they are shown.
    const least = Math.max(1, rows.length - LIMIT - own.length), most = rows.length - LIMIT + own.length;
    return Array.from({length: Math.max(0, most - least + 1)}, (_, n) => ({...held, lo: rows[least + n], position: true}));
  }

  // The 15 seconds stand still while there is a reader and start anew after the last one.
  release(at: number) {
    const [gone] = this.holds.splice(at, 1);
    if (!gone) return;
    this.happens(gone.chat, held => {
      if (held.undecided && held.waits.length && this.connected() && !this.reads(gone.chat)) held.showAt = Date.now() + 15_000;
      return [held];
    });
    gone.release();
  }
  holdRows(chat: string) {
    this.happens(chat, held => [{...held, showAt: undefined, overdue: false}]);
    this.holds.push({chat, release: stream.holdPentacleChatRows(chat)});
  }
  leave() {
    if (this.front) this.happens(this.front.chat, held => [{...held, left: held.queue.length > 0}]);
    this.front?.release();
    this.front = undefined;
  }
  open(chat: string) {
    this.leave();
    if (this.chance(0.5)) stream.prefetchStreamEvents(chat);
    this.happens(chat, held => this.stored(held).map(item => ({...item, left: false})));
    this.front = {chat, release: stream.registerFocusedPentacleStream(chat)};
    void stream.requestStreamEvents(chat, 25, {purpose: 'mount-fetch'}).catch(() => undefined);
  }
  async step() {
    const chat = this.pick(chats);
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
        if (!this.connected() || (target === one && !this.settled(one))) return;
        const text = 'Sent message ' + ++this.sends;
        const id = stream.enqueueTurn(target, text);
        this.unsettled.push({id, text, chat: target});
        stream.dispatchQueuedSendsByOptimisticId(target, [id]);
      }],
      [2, 'two messages that one row confirms are sent', () => {
        if (!this.connected() || !this.settled(one)) return;
        const pair = [1, 2].map(() => 'Sent message ' + ++this.sends);
        const ids = pair.map(text => stream.enqueueTurn(one, text));
        ids.forEach((id, i) => this.unsettled.push({id, text: pair[i], chat: one, pair: true} as never));
        stream.dispatchQueuedSendsByOptimisticId(one, ids);
        this.collect();
        this.add(one, {kind: 'USER', text: pair.join('\n')});
      }],
      [3, `a reader of older rows in ${chat}`, () => {
        if (this.holds.length < 3) this.holdRows(chat);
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
        for (const asked of reads.reverse()) this.deliver(asked);
      }],
      [4, `a page joins ${chat} under a reader`, () => {
        if (this.connected() || socket.readyState !== Socket.CONNECTING) return;
        if (this.front?.chat !== chat) this.open(chat);
        if (!this.reads(chat)) this.holdRows(chat);
        for (let n = 1 + Math.floor(this.next() * 20); n; n--) this.add(chat);
        this.accept();
        this.add(chat);
        this.deliverLive(Infinity);
        for (const asked of this.unread(chat)) { this.read(asked); this.deliver(asked); }
      }],
      [2, 'the chat starts a new session', async () => {
        if (this.connected()) this.deliverLive(Infinity);
        // The phone saves which messages are confirmed, and reads that back at every session list.
        await this.tick(0);
        generation += 1;
        for (const row of this.rows[two]) row.earlier = true;
        // An answer on its way names the session before.
        for (const asked of this.asked) if (asked.chat === two && asked.frames) asked.fault ??= 'session';
        if (this.connected()) socket.message({type: 'session.inventory', sessions: chats.map(session)});
        // The service works these out before the new session has a row.
        this.collect();
        for (const asked of this.unread(two)) this.read(asked);
        for (let n = 1 + Math.floor(this.next() * 12); n; n--) this.add(two);
      }],
      [1, 'a chat reaches its limit with a sent message', () => {
        if (!this.connected() || this.full || !this.settled(one)) return;
        this.full = true;
        this.open(one);
        this.deliverLive(Infinity);
        // So many frames are not checked one by one.
        this.comes(one, ...Array.from({length: LIMIT}, () => this.add(one).daemon_seq));
        for (const {noise, earlier, came, ...event} of this.live.splice(0)) socket.message({type: 'chat.event', event});
        this.check('the limit is reached');
        const text = 'Sent message ' + ++this.sends;
        const id = stream.enqueueTurn(one, text);
        this.unsettled.push({id, text, chat: one});
        stream.dispatchQueuedSendsByOptimisticId(one, [id]);
        this.collect();
        this.add(one);
        this.deliverLive(Infinity);
      }],
    ];
    let at = this.next() * steps.reduce((sum, [weight]) => sum + weight, 0);
    const [, name, run] = steps.find(([weight]) => (at -= weight) < 0)!;
    this.trace.push(name);
    await run();
    this.check(name);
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
      const kept = this.showing[chat];
      expect([chat, this.phone(chat).all.at(-1)]).toEqual([chat, kept.at(-1)]);
      this.open(chat);
      await this.rest(1200);
      for (let page = 0; page < 40 && !this.phone(chat).start; page++) {
        void stream.requestStreamEvents(chat, 300, {purpose: 'older-page'}).catch(() => undefined);
        await this.rest(400);
        await this.tick(12_000);
      }
      // Rows of an earlier session are there only where they were held.
      const {all} = this.phone(chat);
      expect([chat, all]).toEqual([chat, kept.filter(seq => all.includes(seq) || !this.row(chat, seq).earlier)]);
      const texts = this.phone(chat).events.map(event => event.text);
      for (const {id, text} of this.unsettled.filter(item => item.chat === chat))
        if (!this.confirms(chat, id, text)?.earlier) expect(texts.filter(item => item === text)).toEqual([text]);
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
  model = undefined;
  stream.__resetPentacleStreamForTests();
  global.WebSocket = original;
  jest.useRealTimers();
});

// Chosen so that they find most of the ways the rule can be weakened.
const seeds: number[] = process.env.CHAT_GAP_SEEDS ? process.env.CHAT_GAP_SEEDS.split(',').map(Number) : [2, 3, 4, 8, 9, 12, 45, 47, 65];
test.each(seeds)('no gap, no double and no row lost without a reason, seed %i', async seed => {
  generation = 1;
  const walk = model = new Model(seed);
  for (const chat of chats) for (let n = 0; n < 30; n++) walk.add(chat);
  await walk.tick(0);
  try {
    for (let n = 0; n < 160; n++) await walk.step();
    await walk.end();
  } catch (error) {
    throw new Error(`seed ${seed}: ${(error as Error).message}\n${walk.trace.slice(-6).join('\n')}`);
  } finally {
    walk.leave();
    walk.unsubscribe();
  }
});
