import { CHAT_ID, CHAT_START, chatEvent, connectChat, settle } from './helpers/chatSocket';

jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({ getDefaultPentacleWsUrl: () => 'ws://default.example/ws' }));

beforeEach(() => { jest.useFakeTimers({ now: new Date(CHAT_START) }); });
afterEach(() => { jest.useRealTimers(); });

type Chat = ReturnType<typeof connectChat>;
type Frame = ReturnType<typeof chatEvent>;

const LIMIT = 1200;
const NEWEST = 3000;
const PAGE = 48;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
const row = (seq: number, over = {}) => chatEvent(seq, seq % 2 ? 'ASSIST_TEXT' : 'USER', `event ${seq}`, { message_id: `m-${seq}`, ...over });

/** The service's answer to the newest rows of the open chat. */
async function readNewest(chat: Chat, events: Frame[], purpose: 'mount-fetch' | 'freshness-guard' = 'freshness-guard') {
  const done = chat.stream.requestStreamEvents(CHAT_ID, PAGE, { purpose });
  const request = chat.socket.frames('request_stream_events').at(-1)!;
  chat.socket.message({ type: 'request_stream_events.ok', request_id: request.request_id, stream_id: CHAT_ID, events, complete: true });
  await done;
  await settle();
}

async function openChat() {
  const chat = connectChat();
  chat.stream.registerFocusedPentacleStream(CHAT_ID);
  await readNewest(chat, range(NEWEST - PAGE + 1, NEWEST).map((seq) => row(seq)), 'mount-fetch');
  return chat;
}

test('a row that a full chat missed appears with the next read, and Load earlier goes on from the oldest row held', async () => {
  const chat = await openChat();
  const newest = NEWEST + LIMIT - PAGE + 1, missing = newest - 5;
  for (const seq of range(NEWEST + 1, newest)) if (seq !== missing) chat.socket.message({ type: 'chat.event', event: row(seq) });
  jest.advanceTimersByTime(500);
  const oldest = chat.seqs()[0];
  expect([chat.seqs().length, chat.seqs().includes(missing)]).toEqual([LIMIT, false]);

  await readNewest(chat, range(newest - PAGE + 1, newest).map((seq) => row(seq)));
  expect(chat.rows().map((item) => item.text)).toContain(`event ${missing}`);
  // The oldest row made room, so no row between the position and the newest one is missing.
  expect(chat.seqs()).toEqual(range(oldest + 1, newest));
  void chat.stream.requestStreamEvents(CHAT_ID, PAGE, { purpose: 'older-page' });
  expect(chat.socket.frames('request_stream_events').at(-1)!.before_daemon_seq).toBe(oldest + 1);
});

test('a row that reads differently shows its new text with the next read', async () => {
  const chat = await openChat();
  await readNewest(chat, range(NEWEST - PAGE + 1, NEWEST).map((seq) => row(seq, seq === NEWEST - 4 ? { text: 'corrected' } : {})));
  expect(chat.rows().map((item) => item.text).slice(-6, -3)).toEqual([`event ${NEWEST - 5}`, 'corrected', `event ${NEWEST - 3}`]);
});

test('the same rows again draw nothing, and a new row beside them leaves them the same objects', async () => {
  const chat = await openChat();
  const slice = chat.slice(), { events } = chat.state();
  const sameObjects = () => events.every((event, index) => chat.state().events[index] === event);
  await readNewest(chat, range(NEWEST - PAGE + 1, NEWEST).map((seq) => row(seq)));
  expect(chat.slice()).toBe(slice);
  expect(sameObjects()).toBe(true);
  await readNewest(chat, range(NEWEST - PAGE + 2, NEWEST + 1).map((seq) => row(seq)));
  expect(chat.rows().at(-1)?.text).toBe(`event ${NEWEST + 1}`);
  expect(sameObjects()).toBe(true);
});
