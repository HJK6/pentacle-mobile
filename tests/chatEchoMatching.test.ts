// The echo of a sent message can come back without the phone's own ID and with other blank space.
// It is still the same message: one row. The rules themselves are tested in pentacle-chat-core.
import { CHAT_ID, chatEvent, chatSession, connectChat } from './helpers/chatSocket';

jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({ getDefaultPentacleWsUrl: () => 'ws://default.example/ws' }));

beforeEach(() => { jest.useFakeTimers({ now: new Date('2026-12-20T12:00:00.000Z') }); });
afterEach(() => { jest.useRealTimers(); });

function open(provider = 'claude') {
  const chat = connectChat([chatSession({ provider })]);
  let seq = 0;
  return {
    texts: () => chat.rows().map(row => row.text),
    // Whether the phone still waits for the echo of a message it sent.
    waiting: () => chat.rows().filter(row => !Number.isFinite(row.correlatedDaemonSeq ?? NaN) && row.optimisticId).map(row => row.text),
    send: (text: string) => {
      const id = chat.stream.sendTurn(CHAT_ID, text) || chat.stream.enqueueTurn(CHAT_ID, text);
      chat.stream.dispatchQueuedSendsByOptimisticId(CHAT_ID, id);
      chat.socket.message({ type: 'send.result', request_id: chat.socket.frames('send').at(-1)!.request_id, delivery: 'landed' });
    },
    echo: (text: string, over = {}) => chat.live(chatEvent(++seq, 'USER', text, { provider, ...over })),
  };
}
const paste = (text: string) => `\n\n<pasted_content id="ab12">\n${text}\n</pasted_content id="ab12">\n`;
const fromClaude = { raw: { source: 'structured', transport: 'claude-jsonl' } };

test.each([
  ['blank space', 'hello  there', 'hello there'],
  ['line endings', 'one\ntwo', 'one\r\ntwo'],
])('an echo that differs only in %s settles the sent message', (_name, sent, echo) => {
  const chat = open();
  chat.send(sent);
  expect(chat.waiting()).toHaveLength(1);
  chat.echo(echo);
  expect(chat.texts()).toHaveLength(1);
  expect(chat.waiting()).toEqual([]);
});

test('another text, and a wrapper the user typed, settle nothing', () => {
  const chat = open('codex');
  chat.send('a long text');
  chat.echo('a longer text');
  chat.echo(paste('a long text'), fromClaude);
  expect(chat.waiting()).toEqual(['a long text']);
  expect(chat.texts()).toHaveLength(3);
});

test('of two waiting messages that differ only in a space, only an exact echo settles one', () => {
  const chat = open();
  chat.send('hello  there');
  chat.send('hello there');
  chat.echo('hello\tthere');
  expect(chat.waiting()).toEqual(['hello  there', 'hello there']);
  const shown = chat.texts();
  chat.echo('hello there');
  expect(chat.waiting()).toEqual(['hello  there']);
  expect(chat.texts()).toHaveLength(shown.length);
});

test('the same words sent twice settle one after the other', () => {
  const chat = open();
  chat.send('go on');
  chat.send('go on');
  chat.echo('go on');
  expect(chat.waiting()).toHaveLength(1);
  chat.echo('go on');
  expect(chat.waiting()).toEqual([]);
  expect(chat.texts()).toEqual(['go on', 'go on']);
});
