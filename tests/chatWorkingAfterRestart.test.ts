import { CHAT_ID, CHAT_START, chatEvent, chatSession, connectChat, settle } from './helpers/chatSocket';

jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({ getDefaultPentacleWsUrl: () => 'ws://default.example/ws' }));

beforeEach(() => { jest.useFakeTimers({ now: new Date(CHAT_START) }); });
afterEach(() => { jest.useRealTimers(); });

type Chat = ReturnType<typeof connectChat>;

const busy = (over = {}) => chatSession({
  working: true, working_label: 'Working 12s', capture_liveness: 'idle', ...over,
});
const idle = (over = {}) => chatSession({ working: false, capture_liveness: 'idle', ...over });
// The first rows after a service restart: nothing has looked at the agent yet.
const unchecked = (over = {}) => chatSession({ working: false, capture_liveness: 'transport_unknown', ...over });

/** An open chat whose agent was already working. */
async function openWorkingChat() {
  const chat = connectChat([busy()]);
  chat.stream.registerFocusedPentacleStream(CHAT_ID);
  const done = chat.stream.requestStreamEvents(CHAT_ID, 25, { purpose: 'mount-fetch' });
  const request = chat.socket.frames('request_stream_events').at(-1)!;
  chat.socket.message({
    type: 'request_stream_events.ok', request_id: request.request_id, stream_id: CHAT_ID, complete: true,
    events: [
      chatEvent(1, 'USER', 'go', { raw: { working: true } }),
      chatEvent(2, 'ASSIST_TEXT', 'Looking into it now.'),
    ],
  });
  await done;
  await settle();
  expect(chat.slice().turn.phase).toBe('working');
  return chat;
}

/** A turn sent from this phone whose first answer comes `gap` ms after the echo. */
function sendFromPhone(gap: number) {
  const chat = connectChat([idle()]);
  const id = chat.stream.sendTurn(CHAT_ID, 'go');
  chat.stream.dispatchQueuedSendsByOptimisticId(CHAT_ID, id);
  const request = chat.socket.frames('send').at(-1)!;
  chat.socket.message({ type: 'send.result', request_id: request.request_id, delivery: 'landed' });
  chat.live(chatEvent(1, 'USER', 'go', { optimistic_id: id }), gap);
  chat.live(chatEvent(2, 'ASSIST_TEXT', 'Looking into it now.'), gap);
  chat.inventory(busy());
  expect(chat.showsWorking()).toBe(true);
  return chat;
}

function restart(chat: Chat, first = unchecked()) {
  chat.reconnect();
  chat.snapshot(first);
}

test('a service restart keeps Working in the chat and in the list', async () => {
  const chat = await openWorkingChat();
  restart(chat);
  expect(chat.showsWorking()).toBe(true);
  expect(chat.listStatus()).toBe('working');
  // The composer still queues a message typed now.
  expect(chat.slice().turn.phase).toBe('working');
});

test('while the machine is offline the list says offline', async () => {
  const chat = await openWorkingChat();
  restart(chat, unchecked({ online: false, host_status_reason: 'pending_probe' }));
  expect(chat.listStatus()).toBe('offline');
  expect(chat.showsWorking()).toBe(true);
});

test.each([400, 200])('a turn sent from this phone keeps Working, first answer after %i ms', (gap) => {
  const chat = sendFromPhone(gap);
  restart(chat);
  expect(chat.showsWorking()).toBe(true);
  chat.inventory(idle());
  expect(chat.showsWorking()).toBe(false);
});

test.each([
  ['a checked idle state', idle()],
  ['a dead pane', unchecked({ pane_status: 'pane_dead' })],
  ['a new session generation', unchecked({ session_generation: 'g2' })],
])('kept Working ends at once on %s', async (_name, row) => {
  const chat = await openWorkingChat();
  restart(chat);
  chat.inventory(row);
  expect(chat.showsWorking()).toBe(false);
  expect(chat.listStatus()).not.toBe('working');
});

test('a replaced agent does not take over the old turn', async () => {
  const chat = await openWorkingChat();
  restart(chat, busy({ session_generation: 'g2' }));
  expect(chat.slice().turn.phase).toBe('idle');
  expect(chat.showsWorking()).toBe(true);
});

test.each([400, 200])('kept Working ends after 30 seconds without any message, first answer after %i ms', (gap) => {
  const chat = sendFromPhone(gap);
  restart(chat);
  const changed = jest.fn();
  chat.stream.subscribePentacleStream(changed);
  jest.advanceTimersByTime(29_900);
  expect(chat.showsWorking()).toBe(true);
  changed.mockClear();
  jest.advanceTimersByTime(200);
  expect(chat.showsWorking()).toBe(false);
  expect(changed).toHaveBeenCalled();
});

test('further unchecked reports do not extend the 30 seconds or bring Working back', async () => {
  const chat = await openWorkingChat();
  restart(chat);
  jest.advanceTimersByTime(20_000);
  chat.inventory(unchecked());
  expect(chat.showsWorking()).toBe(true);
  jest.advanceTimersByTime(10_100);
  expect(chat.showsWorking()).toBe(false);
  chat.inventory(unchecked());
  expect(chat.showsWorking()).toBe(false);
});

test('a later working report shows Working again, and it stays', async () => {
  const chat = await openWorkingChat();
  restart(chat);
  jest.advanceTimersByTime(30_100);
  expect(chat.showsWorking()).toBe(false);
  chat.inventory(busy());
  expect(chat.showsWorking()).toBe(true);
  jest.advanceTimersByTime(60_000);
  expect(chat.showsWorking()).toBe(true);
});

test('a working report within the 30 seconds takes the limit away', async () => {
  const chat = await openWorkingChat();
  restart(chat);
  jest.advanceTimersByTime(1000);
  chat.inventory(busy());
  jest.advanceTimersByTime(60_000);
  expect(chat.showsWorking()).toBe(true);
});

test('an agent that was not working stays idle', () => {
  const chat = connectChat([idle()]);
  restart(chat);
  expect(chat.showsWorking()).toBe(false);
  expect(chat.listStatus()).not.toBe('working');
});

test('a chat never opened keeps Working in the list until the first checked idle report', () => {
  const chat = connectChat([busy()]);
  expect(chat.listStatus()).toBe('working');
  restart(chat);
  expect(chat.listStatus()).toBe('working');
  chat.inventory(idle());
  expect(chat.listStatus()).not.toBe('working');
});

test('a chat never opened loses Working after 30 seconds at the latest', () => {
  const chat = connectChat([busy()]);
  restart(chat);
  jest.advanceTimersByTime(29_900);
  expect(chat.listStatus()).toBe('working');
  jest.advanceTimersByTime(200);
  expect(chat.listStatus()).not.toBe('working');
});

test('a turn end seen by the phone is not undone by an unchecked report', async () => {
  const chat = await openWorkingChat();
  chat.live(chatEvent(3, 'SYSTEM', 'Worked for 1s', { raw: { subtype: 'turn-summary' } }));
  restart(chat);
  expect(chat.showsWorking()).toBe(false);
});

test('the front desk chat keeps following its own working time', () => {
  const desk = { session_kind: 'assistant_composite' };
  const chat = connectChat([busy({ ...desk, working_turn_started_ms: Date.parse(CHAT_START) })]);
  restart(chat, unchecked({ ...desk, working_turn_started_ms: null }));
  expect(chat.slice().session?.working).toBe(false);
  expect(chat.listStatus()).not.toBe('working');
});

test('the timer goes away with the last reader and the limit still holds afterwards', async () => {
  const chat = await openWorkingChat();
  restart(chat);
  const withReader = jest.getTimerCount();
  chat.release();
  expect(jest.getTimerCount()).toBeLessThan(withReader);
  jest.advanceTimersByTime(40_000);
  chat.stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  expect(chat.showsWorking()).toBe(false);
});
