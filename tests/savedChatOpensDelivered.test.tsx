// A cold start as the phone makes it: the saved copy of the main chat is there, a message the person sent earlier was delivered,
// and the history answers late. In every frame the saved copy shows what the live chat shows: the delivered message as
// delivered, in the live box, and the agent's messages with their thread labels. Nothing is ever marked Queued that was delivered.
import { envelope, home, homeSession, mockDisk, mockKeychain, open, phone, row, saidAtHome, threadId, TOKEN } from './helpers/savedThreadsPhone';
import React from 'react';
import { act, cleanup, render, screen, within } from '@testing-library/react-native/pure';
import { Text } from 'react-native';
import { flush } from './helpers/outboxTransport';

jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('../src/components/ArcaneAtoms', () => ({ ...jest.requireActual('../src/components/ArcaneAtoms'), Spinner: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('../modules/pentacle-message-text', () => ({ __esModule: true, default: 'MessageTextNativeBoundary', selectionHostView: () => 'SelectionHostBoundary' }));
const mockNavigation = { getState: () => undefined, goBack: () => undefined };
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => mockNavigation }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());

const wire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const original = global.WebSocket;
let app: Awaited<ReturnType<typeof open>>;
// A thread id as the service makes them: hex.
const TRAIL = threadId('d');
const MINE = 'Move the blue notebook to the top shelf.';
const REPLY = 'The **left shelf** is ready. Next step at 2026-12-30T18:00Z.';
// the agent's answer as the composite chat publishes it from a thread.
const fromTrail = { provider: 'composite', publish_kind: 'prose', message_id: 'publication:1',
  raw: { assistant_composite: true, publish_kind: 'prose', thread_origin: { direction: 'from', thread_id: TRAIL, title: 'Trail notes' } } };

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-30T17:00:00Z'), doNotFake: ['setImmediate', 'clearImmediate'] });
  jest.doMock('react', () => React);
  mockDisk.clear(); mockKeychain.clear();
  mockKeychain.set(TOKEN, envelope());
  phone.state = 'active';
});
afterEach(() => { cleanup(); app.end(); jest.useRealTimers(); global.WebSocket = original; });

/** Every string on the screen: plain texts and the runs of the native text views. */
const words = () => [
  ...screen.UNSAFE_queryAllByType(Text).map(({ props }) => props.children).filter((c): c is string => typeof c === 'string'),
  ...screen.UNSAFE_queryAllByType('MessageTextNativeBoundary' as any).flatMap(({ props }) => ((props.runs ?? []) as { text: string }[]).map(run => run.text)),
];
const step = (work: () => unknown) => act(async () => { await work(); await flush(); });
const tick = async (ms: number) => { for (let done = 0; done < ms; done += 50) await act(async () => { jest.advanceTimersByTime(50); await flush(); }); };
/** The service answers the thread reads of this socket, and with `history` every further read of the main chat. */
function serve(history?: Record<string, unknown>[]) {
  const { socket } = app, send = socket.send.bind(socket);
  const trail = { ...wire.list.threads[0], ...row(TRAIL, { title: 'Trail notes' }) };
  socket.send = raw => {
    send(raw);
    const frame = JSON.parse(raw);
    const answer = frame.type === 'thread_ledger.thread.list' ? { ...wire.list, threads: [trail] }
      : frame.type === 'thread_ledger.thread.show' ? { ...wire.show, thread_id: TRAIL, canonical_thread_id: TRAIL, merged_into: null, state: 'open', title: 'Trail notes' }
      : frame.type === 'request_stream_events' && history && frame.stream_id === home ? { type: 'request_stream_events.ok', stream_id: home, session_generation: 'home-1', complete: true,
        thread_origins_v1: true, events: history.filter(event => (event.daemon_seq as number) < (frame.before_daemon_seq ?? Infinity)) } : undefined;
    if (answer) void Promise.resolve().then(() => socket.message({ request_id: frame.request_id, ...answer }));
  };
}

/**
 * The earlier run: The agent answered from a thread, the chat was left once, the person wrote one message. With `delivered`
 * the service confirmed it as the main chat does, by send.result, and echoed it; otherwise the line dropped first.
 */
async function earlierRun(delivered: boolean) {
  app = await open();
  serve([saidAtHome(1, REPLY, fromTrail)]);
  await app.accept([homeSession()], [saidAtHome(1, REPLY, fromTrail)]);
  await app.listed([row(TRAIL, { title: 'Trail notes' })]);
  await tick(1500);
  app.turn('background');
  await flush();
  app.turn('active');
  await flush();
  const sent = app.stream.sendPentacleMessage({ streamId: home, text: MINE });
  await flush();
  const frame = app.socket.frames('send').at(-1)!;
  const id = String(frame.msg_id ?? frame.optimistic_id);
  if (delivered) {
    app.socket.message({ type: 'send.result', request_id: frame.request_id, delivery: 'landed' });
    await flush();
    app.socket.message({ type: 'chat.event', event: { ...saidAtHome(2, MINE, { kind: 'USER' }), optimistic_id: id, message_id: id } });
    await flush();
  } else {
    app.socket.close();
    await flush();
  }
  await sent.catch(() => undefined);
  await tick(500);
  app.turn('background');
  await flush();
  const saved = app.saved.home();
  app.end();
  return { id, saved };
}

/** The second start, up to the late history answer. Returns the words of every frame. */
async function coldStart(id: string) {
  phone.state = 'active';
  app = await open();
  await flush();
  const Screen = require('../app/(tabs)/assistant').default;
  render(<Screen />);
  await step(flush);
  const frames: Record<string, string[]> = { 'first frame': words() };
  serve();
  await step(() => app.accept([homeSession()]));
  frames['after the greeting'] = words();
  for (let waited = 1; waited <= 6; waited++) {
    await tick(250);
    frames[`${waited * 250} ms after the greeting`] = words();
  }
  const read = app.socket.frames('request_stream_events').filter(frame => frame.stream_id === home).at(-1)!;
  // The history as the service keeps it: the echo of the own message carries the phone's id as optimistic_id and message_id.
  await step(() => app.socket.message({ type: 'request_stream_events.ok', request_id: read.request_id, stream_id: home, session_generation: 'home-1', thread_origins_v1: true,
    events: [saidAtHome(1, REPLY, fromTrail), { ...saidAtHome(2, MINE, { kind: 'USER' }), message_id: id, optimistic_id: id }], complete: true }));
  frames['history answered'] = words();
  await tick(100);
  frames['100 ms after the history'] = words();
  return frames;
}

const savedView = () => within(screen.getByTestId('saved-chat'));

test('a delivered message of the person is never marked Queued, and the saved copy shows what the live chat shows', async () => {
  const { id, saved } = await earlierRun(true);
  const frames = await coldStart(id);
  for (const [at, list] of Object.entries(frames)) {
    expect([at, list.some(w => w.includes('left shelf')), list.some(w => w.includes('blue notebook'))]).toEqual([at, true, true]);
    expect([at, list.filter(w => w === 'Queued' || w === 'Failed sending')]).toEqual([at, []]);
  }
  // The copy holds both rows, the thread of the agent's message and no waiting mark.
  expect(saved?.rows.map(({ mine, origin }) => ({ mine, thread: origin?.threadId }))).toEqual([{ mine: false, thread: TRAIL }, { mine: true, thread: undefined }]);
  // Still the saved copy, in the live look: the own message in the live box, the agent's message with its thread label.
  const view = savedView();
  expect(view.getAllByTestId('own-bubble').length).toBe(1);
  expect(view.getByTestId('thread-named-answer-' + TRAIL)).toBeTruthy();
  expect(within(view.getByTestId('thread-named-answer-' + TRAIL)).getByText('Trail notes')).toBeTruthy();
  // The label of a saved message opens nothing. The thread itself is one tap away in the strip above, as in the live chat.
  for (const message of view.getAllByTestId('saved-message')) expect(within(message).queryByRole('button', { name: 'Open Trail notes' })).toBeNull();
  expect(within(view.getByTestId('latest-threads')).getByRole('button', { name: 'Open Trail notes' })).toBeTruthy();
  // The clock stands over a row only where the minute changes, as in the live chat (which draws its own clock behind the copy).
  expect(view.queryAllByText(/^\d\d:\d\d (AM|PM)$/).length).toBe(1);
  // The live chat takes over without the mark.
  await tick(500);
  expect(screen.queryByTestId('saved-chat')).toBeNull();
  expect(words().filter(w => w === 'Queued')).toEqual([]);
});

test('a message whose confirmation was lost with the line is marked waiting only until the service has answered', async () => {
  const { id } = await earlierRun(false);
  const frames = await coldStart(id);
  // Before the service answers the phone cannot know, and it says so.
  expect(frames['first frame'].filter(w => w === 'Queued')).toEqual(['Queued']);
  // With the history the service has answered: the message was delivered, and no frame from here on says otherwise.
  for (const at of ['history answered', '100 ms after the history']) {
    expect([at, frames[at].filter(w => w === 'Queued')]).toEqual([at, []]);
    expect([at, frames[at].some(w => w.includes('blue notebook'))]).toEqual([at, true]);
  }
  expect(savedView().getByTestId('thread-named-answer-' + TRAIL)).toBeTruthy();
});
