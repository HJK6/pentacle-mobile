import { CHAT_ID, CHAT_START, chatEvent, chatSession, connectChat, settle } from './helpers/chatSocket';

jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({ getDefaultPentacleWsUrl: () => 'ws://default.example/ws' }));

beforeEach(() => { jest.useFakeTimers({ now: new Date(CHAT_START) }); });
afterEach(() => { jest.useRealTimers(); });

type Chat = ReturnType<typeof connectChat>;
type Purpose = NonNullable<Parameters<Chat['stream']['requestStreamEvents']>[2]>['purpose'];

const LIMIT = 1200;
const NEWEST = 3000;
const PAGE = 48;

const kind = (seq: number) => (seq % 6 === 0 ? 'USER' : seq % 6 === 1 ? 'ASSIST_TEXT' : 'TOOL_RESULT');
const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
const page = (from: number, to: number) => range(from, to).map((seq) => chatEvent(seq, kind(seq), `event ${seq}`));

/** Sends the request and returns how the service answers it, so an answer can come late. */
function ask(chat: Chat, purpose: Purpose, limit: number, newest = NEWEST) {
  const { socket } = chat;
  const done = chat.stream.requestStreamEvents(CHAT_ID, limit, { purpose });
  const request = socket.frames('request_stream_events').at(-1)!;
  const before = request.before_daemon_seq ?? newest + 1;
  const events = page(Math.max(1, before - limit), before - 1);
  return {
    before,
    answer: async () => {
      socket.message({
        type: 'request_stream_events.ok', request_id: request.request_id, stream_id: CHAT_ID, events, complete: true,
      });
      const received = await done;
      await settle();
      return received;
    },
  };
}
const load = (chat: Chat, purpose: Purpose, limit: number, newest?: number) => ask(chat, purpose, limit, newest).answer();

async function openChat(session = chatSession()) {
  const chat = connectChat([session]);
  const leave = chat.stream.registerFocusedPentacleStream(CHAT_ID);
  await load(chat, 'mount-fetch', PAGE);
  return { chat, leave };
}

async function loadEarlierUntil(chat: Chat, count: number) {
  for (let held = PAGE; held < count; held += PAGE) await load(chat, 'older-page', PAGE);
}

/** Live events fill the chat exactly to the limit, without any Load earlier. */
function fillToLimit(chat: Chat) {
  const newest = NEWEST + LIMIT - PAGE;
  for (const event of page(NEWEST + 1, newest)) chat.socket.message({ type: 'chat.event', event });
  jest.advanceTimersByTime(500);
  expect(chat.seqs()).toHaveLength(LIMIT);
  return newest;
}

const expectNoHole = (chat: Chat, oldest: number, newest = NEWEST) => {
  expect(chat.seqs()).toEqual(range(oldest, newest));
};

test('Load earlier past the limit keeps the newest message and still brings older ones', async () => {
  const { chat } = await openChat();
  for (let tap = 1; tap <= 35; tap += 1) {
    await load(chat, 'older-page', PAGE);
    expectNoHole(chat, NEWEST - PAGE * (tap + 1) + 1);
  }
  expect(chat.seqs().length).toBeGreaterThan(LIMIT);
  expect(chat.rows().at(-1)?.text).toBe(`event ${NEWEST}`);
  expect(chat.slice().hasOlderHistoryPage).toBe(true);
});

test('a live answer after much loaded history lands under the newest message', async () => {
  const { chat } = await openChat();
  await loadEarlierUntil(chat, 1800);
  const oldest = chat.seqs()[0];
  chat.live(chatEvent(NEWEST + 1, 'ASSIST_TEXT', 'new live answer'));
  expectNoHole(chat, oldest, NEWEST + 1);
  expect(chat.rows().slice(-2).map((row) => row.text)).toEqual([`event ${NEWEST}`, 'new live answer']);
});

test('loaded history survives a reconnect with its snapshot, and older pages go on', async () => {
  const { chat } = await openChat();
  await loadEarlierUntil(chat, 1800);
  const oldest = chat.seqs()[0];
  chat.reconnect();
  chat.snapshot(chatSession());
  chat.inventory(chatSession());
  chat.live(chatEvent(NEWEST + 1, 'ASSIST_TEXT', 'answer after the reconnect'));
  expectNoHole(chat, oldest);
  const request = chat.socket.frames('request_stream_events').at(-1)!;
  chat.socket.message({
    type: 'request_stream_events.ok', request_id: request.request_id, stream_id: CHAT_ID,
    events: page(NEWEST - request.limit + 1, NEWEST), complete: true,
  });
  await settle();
  expectNoHole(chat, oldest, NEWEST + 1);
  await load(chat, 'older-page', PAGE, NEWEST + 1);
  expectNoHole(chat, oldest - PAGE, NEWEST + 1);
});

test('a second snapshot on the same connection keeps loaded history', async () => {
  const { chat } = await openChat();
  await loadEarlierUntil(chat, 1800);
  const held = chat.seqs();
  chat.snapshot(chatSession());
  expect(chat.seqs()).toEqual(held);
  chat.live(chatEvent(NEWEST + 1, 'ASSIST_TEXT', 'answer'));
  expect(chat.seqs()).toEqual([...held, NEWEST + 1]);
});

test('a message still being sent stays at the bottom while older pages arrive', async () => {
  const { chat } = await openChat();
  jest.setSystemTime(Date.parse(CHAT_START) + 60_000); // after the newest message held
  chat.stream.sendTurn(CHAT_ID, 'on its way');
  await loadEarlierUntil(chat, 1800);
  expect(chat.rows().filter((row) => row.text === 'on its way')).toHaveLength(1);
  expect(chat.rows().at(-1)?.text).toBe('on its way');
  expect(chat.seqs().at(-1)).toBe(NEWEST);
});

test('after leaving, the limit applies again and removes the oldest rows', async () => {
  const { chat, leave } = await openChat();
  await loadEarlierUntil(chat, 1800);
  leave();
  chat.live(chatEvent(NEWEST + 1, 'USER', 'while away'));
  chat.stream.registerFocusedPentacleStream(CHAT_ID);
  expectNoHole(chat, NEWEST + 2 - LIMIT, NEWEST + 1);
});

test('reopened after the cut, Load earlier brings exactly the next older rows', async () => {
  const { chat, leave } = await openChat();
  await loadEarlierUntil(chat, 1800);
  leave();
  chat.live(chatEvent(NEWEST + 1, 'USER', 'while away'));
  chat.stream.registerFocusedPentacleStream(CHAT_ID);
  const oldest = chat.seqs()[0];
  const received = await load(chat, 'older-page', PAGE, NEWEST + 1);
  expect(received.map((event) => event.daemon_seq)).toEqual(range(oldest - PAGE, oldest - 1));
  expectNoHole(chat, oldest - PAGE, NEWEST + 1);
});

test('a chat loaded to its start offers Load earlier again after the cut', async () => {
  const { chat, leave } = await openChat();
  for (let press = 0; press < 6; press += 1) await load(chat, 'older-page', 500);
  expect(chat.slice().hasOlderHistoryPage).toBe(false);
  expectNoHole(chat, 1);
  leave();
  chat.live(chatEvent(NEWEST + 1, 'USER', 'while away'));
  chat.stream.registerFocusedPentacleStream(CHAT_ID);
  expect(chat.slice().hasOlderHistoryPage).toBe(true);
  const oldest = chat.seqs()[0];
  await load(chat, 'older-page', PAGE, NEWEST + 1);
  expectNoHole(chat, oldest - PAGE, NEWEST + 1);
});

test('an older page that comes after leaving and the cut does not move the position', async () => {
  const { chat, leave } = await openChat();
  await loadEarlierUntil(chat, 1800);
  const late = ask(chat, 'older-page', PAGE);
  leave();
  chat.live(chatEvent(NEWEST + 1, 'USER', 'while away'));
  expect(await late.answer()).toEqual([]);
  chat.stream.registerFocusedPentacleStream(CHAT_ID);
  const oldest = chat.seqs()[0];
  expectNoHole(chat, NEWEST + 2 - LIMIT, NEWEST + 1);
  await load(chat, 'older-page', PAGE, NEWEST + 1);
  expectNoHole(chat, oldest - PAGE, NEWEST + 1);
});

test('an older page that comes after leaving a full chat leaves no hole on reopening', async () => {
  const { chat, leave } = await openChat();
  const newest = fillToLimit(chat);
  const oldest = chat.seqs()[0];
  const late = ask(chat, 'older-page', PAGE);
  leave();
  await late.answer();
  expectNoHole(chat, oldest, newest);
  chat.stream.registerFocusedPentacleStream(CHAT_ID);
  expect(chat.slice().hasOlderHistoryPage).toBe(true);
  const received = await load(chat, 'older-page', PAGE, newest);
  expect(received.map((event) => event.daemon_seq)).toEqual(range(oldest - PAGE, oldest - 1));
  expectNoHole(chat, oldest - PAGE, newest);
});

test('an older page that comes after leaving and before the cut leaves no hole on reopening', async () => {
  const { chat, leave } = await openChat();
  await loadEarlierUntil(chat, 1800);
  const late = ask(chat, 'older-page', PAGE);
  leave();
  await late.answer();
  chat.stream.registerFocusedPentacleStream(CHAT_ID);
  const oldest = chat.seqs()[0];
  expectNoHole(chat, NEWEST + 1 - LIMIT);
  await load(chat, 'older-page', PAGE);
  expectNoHole(chat, oldest - PAGE);
});

test('the limit cuts an open chat while the first older page is on its way', async () => {
  const { chat } = await openChat();
  const newest = fillToLimit(chat) + 10;
  const late = ask(chat, 'older-page', PAGE);
  for (const event of page(newest - 9, newest)) chat.socket.message({ type: 'chat.event', event });
  jest.advanceTimersByTime(500);
  const oldest = chat.seqs()[0];
  expect(oldest).toBeGreaterThan(late.before);
  await late.answer();
  expectNoHole(chat, oldest, newest);
  await load(chat, 'older-page', PAGE, newest);
  expectNoHole(chat, oldest - PAGE, newest);
});

test('a long live run without Load earlier removes the oldest rows and leaves no hole', async () => {
  const { chat } = await openChat();
  for (const event of page(NEWEST + 1, NEWEST + LIMIT)) chat.socket.message({ type: 'chat.event', event });
  jest.advanceTimersByTime(500);
  expectNoHole(chat, NEWEST + 1, NEWEST + LIMIT);
  await load(chat, 'older-page', PAGE, NEWEST + LIMIT);
  expectNoHole(chat, NEWEST + 1 - PAGE, NEWEST + LIMIT);
});

test('the front desk chat stays without a limit, also after leaving', async () => {
  const { chat, leave } = await openChat(chatSession({ session_kind: 'assistant_composite' }));
  await loadEarlierUntil(chat, 1800);
  const held = chat.seqs();
  leave();
  chat.live(chatEvent(NEWEST + 1, 'USER', 'while away'));
  chat.stream.registerFocusedPentacleStream(CHAT_ID);
  expect(chat.seqs()).toEqual([...held, NEWEST + 1]);
});

// An empty answer on a page the cut detached, limited (as the service sends it past its limit: no rows, complete,
// history_limited) or not: like any detached page it moves no cursor and no start mark, and Load earlier asks
// again from the rows held. A limited answer on a page that still joins stays a pause.
test.each([['limited', { history_limited: true }], ['unlimited', {}]] as const)('the limit cuts an open chat while an empty %s older page is on its way: no start is marked, and Load earlier asks from the rows held', async (_kind, flag) => {
  const { chat } = await openChat();
  const newest = fillToLimit(chat) + 10;
  const done = chat.stream.requestStreamEvents(CHAT_ID, PAGE, { purpose: 'older-page' });
  const request = chat.socket.frames('request_stream_events').at(-1)!;
  const before = (request.before_daemon_seq as number | undefined) ?? newest + 1;
  for (const event of page(newest - 9, newest)) chat.socket.message({ type: 'chat.event', event });
  jest.advanceTimersByTime(500);
  const oldest = chat.seqs()[0];
  expect(oldest).toBeGreaterThan(before);
  chat.socket.message({ type: 'request_stream_events.ok', request_id: request.request_id, stream_id: CHAT_ID,
    events: [], complete: true, ...flag });
  expect(await done).toEqual([]);
  await settle();
  expectNoHole(chat, oldest, newest);
  expect(chat.slice().hasOlderHistoryPage).toBe(true);
  const next = ask(chat, 'older-page', PAGE, newest);
  expect(next.before).toBe(oldest);
  await next.answer();
  expectNoHole(chat, oldest - PAGE, newest);
});
