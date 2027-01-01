// What opens with a saved chat besides its messages: the parts of the live screen that need no answer from the
// service stand in the first frame, in the place the live screen gives them, and the takeover adds none of them.
import { agent, entry, homeSession, mockDisk, mockKeychain, envelope, open, page, phone, row, said, saidAtHome, threadId, TOKEN } from './helpers/savedThreadsPhone';
import React from 'react';
// Without its own cleanup, which waits on timers that this suite replaces.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react-native/pure';
import { FlatList, StyleSheet } from 'react-native';
import { carriesText } from './helpers/carriesText';
import { flush } from './helpers/outboxTransport';

jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
// Its endless animation never ends here.
jest.mock('../src/components/ArcaneAtoms', () => ({ ...jest.requireActual('../src/components/ArcaneAtoms'), Spinner: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('../modules/pentacle-message-text', () => ({ __esModule: true, default: 'MessageTextNativeBoundary', selectionHostView: () => 'SelectionHostBoundary' }));
const mockNavigation = { getState: () => undefined, goBack: () => undefined };
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => mockNavigation }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());

const wire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const a = threadId('a'), b = threadId('b');
const original = global.WebSocket;
let app: Awaited<ReturnType<typeof open>>;

beforeEach(async () => {
  jest.useFakeTimers({ now: Date.parse('2026-12-28T14:05:00Z'), doNotFake: ['setImmediate', 'clearImmediate'] });
  jest.doMock('react', () => React);
  mockDisk.clear(); mockKeychain.clear();
  mockKeychain.set(TOKEN, envelope());
  phone.state = 'active';
  // The earlier run: two threads listed and opened, then the app was closed.
  app = await open([homeSession(), agent()], [saidAtHome(1, 'Hello from Home'), said(2, 'Saved answer of the lead')]);
  await app.listed([row(a, { title: 'Agent thread' }), row(b, { title: 'Record thread' })]);
  app.saved.hold(a, { chat: { stream_id: 'hosta:lead', generation: 'one' } });
  app.saved.hold(b, { pages: [page(entry(b, 'Saved words of the record'))] });
  app.turn('background');
  app.end();
  phone.state = 'active';
  app = await open();
});
afterEach(() => { cleanup(); app.end(); jest.useRealTimers(); global.WebSocket = original; });

const show = async (path: 'threads' | 'assistant') => {
  const Screen = (path === 'threads' ? require('../app/(tabs)/threads') : require('../app/(tabs)/assistant')).default;
  render(<Screen />);
  await act(flush);
};
const step = (work: () => unknown) => act(async () => { await work(); await flush(); });
const saved = () => within(screen.getByTestId('saved-chat'));
/** The picture of the text field is hidden from a screen reader, so it is asked for by name. */
const hidden = { includeHiddenElements: true };
const stillField = () => { const still = saved().getByTestId('saved-composer', hidden); return { still, part: (id: string) => within(still).getByTestId(id, hidden) }; };
/** Where the text field stands and how much room it takes, as the layout is told. */
const place = (wrap: { props: { style?: unknown } }) => {
  const { position, left, right, bottom, paddingHorizontal, paddingTop, paddingBottom, gap } = StyleSheet.flatten(wrap.props.style as object) as Record<string, unknown>;
  return { position, left, right, bottom, paddingHorizontal, paddingTop, paddingBottom, gap };
};
const live = async () => {
  await step(() => app.accept([homeSession(), agent()], [saidAtHome(1, 'Hello from Home'), saidAtHome(3, 'News from Home')]));
  for (let waited = 0; screen.queryByTestId('saved-chat') && waited < 40; waited++) await act(async () => { jest.advanceTimersByTime(50); await flush(); });
  expect(screen.queryByTestId('saved-chat')).toBeNull();
};

test('the front desk chat opens with its threads above the saved messages', async () => {
  await show('assistant');
  expect(carriesText(screen.toJSON(), 'Hello from Home')).toBe(true);
  const strip = saved().getByTestId('latest-threads');
  expect(within(strip).getByText('Agent thread')).toBeTruthy();
  expect(within(strip).getByText('Record thread')).toBeTruthy();
  // Nothing opens before the service has accepted the phone.
  expect(within(strip).getByTestId(`latest-thread-${a}`).props.accessibilityState).toEqual({ disabled: true });
  await live();
  // The live chat has the same strip, once.
  expect(screen.getAllByTestId('latest-threads')).toHaveLength(1);
  expect(screen.getByTestId(`latest-thread-${a}`)).toBeTruthy();
});

test('the front desk chat opens with its text field, where the live chat has it, and the field takes nothing yet', async () => {
  await show('assistant');
  const { still, part } = stillField();
  expect(part('composer-input').props.editable).toBe(false);
  expect(part('composer-mic-button').props.accessibilityState).toEqual({ disabled: true });
  // Only the live field is there for a screen reader, and it is not there yet.
  expect(screen.queryByTestId('composer-input')).toBeNull();
  // A finger and a screen reader pass it by: it is the picture of a field.
  expect(still.props.pointerEvents).toBe('none');
  expect(still.props.accessibilityElementsHidden).toBe(true);
  const before = place(still);
  await live();
  expect(screen.queryByTestId('saved-composer', hidden)).toBeNull();
  expect(screen.getAllByTestId('composer-input', hidden)).toHaveLength(1);
  expect(screen.getByTestId('composer-input').props.editable).toBe(true);
  expect(place(screen.getByTestId('composer-wrap'))).toEqual(before);
});

test.each([['record', 'Record thread', 'Saved words of the record'], ['agent', 'Agent thread', 'Saved answer of the lead']])(
  'a saved %s thread opens with its text field, and the field takes nothing yet', async (_kind, title, words) => {
    await show('threads');
    await step(() => fireEvent.press(screen.getByText(title)));
    expect(carriesText(screen.toJSON(), words)).toBe(true);
    const { still, part } = stillField();
    expect(part('composer-input').props.editable).toBe(false);
    expect(still.props.pointerEvents).toBe('none');
    // The draft of a thread is not kept under the stream of its agent, so the picture shows none of that agent's own chat.
    expect(part('composer-input').props.value).toBe('');
    // The way back stays in reach.
    expect(saved().getByTestId('thread-detail-back')).toBeTruthy();
  });

test('the threads above the saved messages have the colour they had, not a grey that turns later', async () => {
  // The earlier run: a surface painted the lane colour of the thread, as the strip and the Threads tab do.
  app.end();
  app = await open([homeSession()], [saidAtHome(1, 'Hello from Home')]);
  await app.listed([row(a, { title: 'Agent thread' }), row(b, { title: 'Record thread' })]);
  app.list.paint(thread => thread.thread_id === a ? 'cyan' : undefined);
  app.turn('background');
  app.end();
  phone.state = 'active';
  app = await open();
  await show('assistant');
  const mark = (id: string) => StyleSheet.flatten(within(saved().getByTestId(`latest-thread-${id}`)).getByTestId('thread-mark').props.style).backgroundColor;
  expect(mark(a)).toBe('#55cfe7');
  // A thread without a known lane stays neutral.
  expect(mark(b)).not.toBe('#55cfe7');
  // The label of a thread at a message has that colour, too.
  const { savedLabels } = require('../src/components/chat/ThreadOriginRow') as typeof import('../src/components/chat/ThreadOriginRow');
  const labels = savedLabels([{ to: [a, b] }], 'grey', false);
  expect([labels.get(a)?.color, labels.get(b)?.color]).toEqual(['#55cfe7', 'grey']);
});

/** The service answers every ledger read of this socket from now on. */
function serve(answers: Record<string, (frame: any) => object | undefined>) {
  const { socket } = app, send = socket.send.bind(socket);
  socket.send = raw => {
    send(raw);
    const frame = JSON.parse(raw), answer = answers[frame.type]?.(frame);
    if (answer) void Promise.resolve().then(() => socket.message({ request_id: frame.request_id, ...answer }));
  };
}
const list = () => ({ ...wire.list, threads: [row(a, { title: 'Agent thread' }), row(b, { title: 'Record thread' })].map(item => ({ ...wire.list.threads[0], ...item })) });
const shown = (id: string, over = {}) => ({ ...wire.show, thread_id: id, canonical_thread_id: id, merged_into: null, state: 'open', ...over });

test('the buttons of a thread stand in its header while the saved messages wait for the live ones, and take no tap yet', async () => {
  await show('threads');
  await step(() => fireEvent.press(screen.getByText('Record thread')));
  serve({ 'thread_ledger.thread.list': list, 'thread_ledger.thread.show': frame => shown(frame.thread_id) });
  await step(() => app.accept([homeSession(), agent()]));
  // Its access is confirmed, its messages are still on their way.
  const reads = app.socket.frames('thread_ledger.timeline');
  expect(reads.length).toBeGreaterThan(0);
  expect(carriesText(screen.toJSON(), 'Saved words of the record')).toBe(true);
  const chip = saved().getByTestId('thread-status-chip', hidden);
  let still = chip.parent;
  while (still && still.props.testID !== 'saved-header-buttons') still = still.parent;
  expect(still?.props.pointerEvents).toBe('none');
  // The menu needs the confirmed thread, so its mark stands in its place.
  expect(saved().getByTestId('thread-menu-mark', hidden)).toBeTruthy();
  for (const { request_id } of reads) await step(() => app.socket.message({ ...page(entry(b, 'Live words')), request_id }));
  for (let waited = 0; screen.queryByTestId('saved-chat') && waited < 40; waited++) await act(async () => { jest.advanceTimersByTime(50); await flush(); });
  expect(screen.queryByTestId('saved-chat')).toBeNull();
  // The live header has the same buttons, once, and now they answer.
  expect(screen.getAllByTestId('thread-status-chip')).toHaveLength(1);
  expect(screen.getAllByTestId('thread-menu-button')).toHaveLength(1);
  expect(screen.queryByTestId('thread-menu-mark', hidden)).toBeNull();
  expect(screen.queryByTestId('saved-header-buttons', hidden)).toBeNull();
});

test('without saved messages nothing stands in for the live chat', async () => {
  app.end();
  mockDisk.clear();
  app = await open();
  await show('assistant');
  expect(screen.queryByTestId('saved-chat')).toBeNull();
  expect(screen.queryByTestId('saved-composer', hidden)).toBeNull();
});

test('a saved lane colour stays when the service connects, until the list answers', async () => {
  const lanes = require('../pentacle-chat-core/tests/fixtures/work-lanes-inventory.json').hello_field.work_lanes;
  const filing = { ...wire.list.threads[0].filing, color_key: 'cyan', home_lane: lanes.lanes[0].lane_id, sequence: 3 };
  app.end();
  app = await open([homeSession()], [saidAtHome(1, 'Hello from Home')]);
  await app.listed([row(a, { title: 'Agent thread', filing }), row(b, { title: 'Record thread' })]);
  app.list.paint(thread => thread.thread_id === a ? 'cyan' : undefined);
  app.turn('background');
  app.end();
  phone.state = 'active';
  app = await open();
  await show('assistant');
  const colours = () => new Set(screen.getAllByTestId(`latest-thread-${a}`, hidden)
    .map(chip => StyleSheet.flatten(within(chip).getByTestId('thread-mark', hidden).props.style).backgroundColor));
  expect(colours()).toEqual(new Set(['#55cfe7']));
  await step(() => app.accept());
  await step(() => app.socket.message({ type: 'snapshot', sessions: [homeSession()], events: [], capabilities: {}, work_lanes: lanes }));
  const asked = app.socket.frames('thread_ledger.thread.list');
  expect(asked.length).toBeGreaterThan(0);
  expect(colours()).toEqual(new Set(['#55cfe7']));
  // The list is the service's word: here the thread has left its lane.
  await step(() => { for (const { request_id } of asked) app.socket.message({ ...list(), request_id }); });
  expect(colours().has('#55cfe7')).toBe(false);
});

test('a text field that is higher than an empty one does not cover the newest saved message', async () => {
  await show('assistant');
  const padding = () => StyleSheet.flatten(saved().UNSAFE_getByType(FlatList).props.contentContainerStyle).paddingTop as number;
  const empty = padding(), { still } = stillField();
  const laidOut = (height: number) => fireEvent(still, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } });
  await step(() => laidOut(109));
  expect(padding()).toBe(empty);
  await step(() => laidOut(289));
  expect(padding()).toBe(empty + 180);
});
