// A start without a connection as the person sees it: the real Threads tab, front desk chat, stream and saved file.
import { agent, entry, home, homeSession, mockDisk, mockKeychain, envelope, open, page, phone, row, said, saidAtHome, threadId, TOKEN } from './helpers/savedThreadsPhone';
import React from 'react';
// Without its own cleanup, which waits on timers that this suite replaces.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react-native/pure';
import { StyleSheet, Text } from 'react-native';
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
  // The setup returns to real timers before the screen is taken down. A replaced immediate cleared after
  // that stops every real one for the test files that follow in the same process.
  jest.useFakeTimers({ now: Date.parse('2026-12-28T14:05:00Z'), doNotFake: ['setImmediate', 'clearImmediate'] });
  jest.doMock('react', () => React);
  mockDisk.clear(); mockKeychain.clear();
  mockKeychain.set(TOKEN, envelope());
  phone.state = 'active';
  // The earlier run: two threads opened, then the app was closed.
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
/** Saved messages carry no line about their age or the connection. */
const STATE_LINE = /^Saved .*\d:\d\d|Loading newer messages|Not connected/;
/** The words of the saved messages. */
const savedTexts = () => { const view = screen.queryByTestId('saved-chat');
  return view ? within(view).UNSAFE_queryAllByType(Text).filter(({ props }) => typeof props.children === 'string') : []; };
const savedWords = () => savedTexts().map(({ props }) => props.children).join('');
const step = (work: () => unknown) => act(async () => { await work(); await flush(); });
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

test('the list is there, a tap shows the saved messages of a thread, and nothing can be sent from them', async () => {
  await show('threads');
  await step(() => fireEvent.press(screen.getByText('Record thread')));
  expect(savedWords()).toContain('Saved words of the record');
  expect(screen.queryByText(STATE_LINE)).toBeNull();
  expect(screen.queryByLabelText('Opening thread')).toBeNull();
  expect(screen.queryByTestId('composer-input')).toBeNull();
  expect(app.stream.getPentacleStreamState().events).toEqual([]);
  await step(() => fireEvent.press(screen.getByTestId('thread-detail-back')));
  expect(screen.queryByTestId('saved-chat')).toBeNull();
  await step(() => fireEvent.press(screen.getByText('Agent thread')));
  expect(savedWords()).toContain('Saved answer of the lead');
});

test('saved messages look like the live ones from the first frame, and nothing opens from them', async () => {
  app.end();
  app = await open([homeSession()], [saidAtHome(1, '## Plan\n\nThe **gate** is [open](https://example.com/gate) at 2026-12-28T13:00Z.\n\n- first step\n\n```\nnpm test\n```')]);
  app.turn('background');
  app.end();
  phone.state = 'active';
  app = await open();
  await show('assistant');
  const saved = screen.getByTestId('saved-chat');
  expect(within(saved).queryByText(/##|\*\*|```|\]\(/)).toBeNull();
  expect(savedWords()).toMatch(/Plan[^#*]*The gate is open at .*(AM|PM)/);
  expect(savedWords()).not.toMatch(/##|\*\*|```|\]\(|13:00Z/);
  expect(carriesText(screen.toJSON(), 'npm test')).toBe(true);
  // The live screen is behind it, and a tap on a saved word goes nowhere.
  expect(within(saved).getAllByTestId('saved-message').every(row => row.props.pointerEvents === 'box-none')).toBe(true);
  // A screen reader takes the message as one text, so it reaches no link or button in it either.
  const read = within(saved).getByLabelText(/^Plan The gate/);
  expect(read.props.accessible).toBe(true);
  expect(read.props.accessibilityLabel).toMatch(/The gate is open at .*(AM|PM)/);
});

// The native text view tells its height only after it is on the screen. Until then its row had one line for each
// paragraph, and the end of a long message was cut.
test('a saved message has no guessed height: its text is laid out with the row, in the look of the live one', async () => {
  const long = 'The kettle is on the left shelf and two chairs still need felt. '.repeat(12).trim();
  app.end();
  app = await open([homeSession()], [saidAtHome(1, `## Plan\n\n${long}\n\n- first **step** with [a link](https://example.com/step)\n- second step\n\n\`\`\`\nnpm test\n\`\`\``)]);
  app.turn('background');
  app.end();
  phone.state = 'active';
  app = await open();
  await show('assistant');
  const saved = within(screen.getByTestId('saved-chat'));
  expect(saved.UNSAFE_queryAllByType('MessageTextNativeBoundary' as any).length).toBe(0);
  const styleOf = (words: string) => { const found = savedTexts().filter(({ props }) => props.children === words); expect(found.length).toBe(1); return found[0]; };
  for (const words of ['Plan', long, 'step', 'a link', 'second step', 'npm test']) {
    for (let node = styleOf(words); node && node.props.testID !== 'saved-message'; node = node.parent!) {
      const { height, maxHeight } = StyleSheet.flatten(node.props.style) ?? {};
      expect([words, height, maxHeight]).toEqual([words, undefined, undefined]);
      expect(node.props.numberOfLines).toBeUndefined();
    }
  }
  const look = (words: string) => StyleSheet.flatten(styleOf(words).props.style);
  expect(look('a link').textDecorationLine).toBe('underline');
  expect(look('step').fontFamily).not.toBe(look('second step').fontFamily);
  expect(look('Plan').fontSize).toBeGreaterThan(look(long).fontSize);
  // Both list items start at the same indent, beside their marks.
  const marks = savedTexts().filter(({ props }) => props.children === '◦');
  expect(marks.length).toBe(2);
  const widths = marks.map(mark => { let node = mark.parent; while (node && !StyleSheet.flatten(node.props.style)?.width) node = node.parent; return StyleSheet.flatten(node!.props.style).width; });
  expect(widths[0]).toBeGreaterThan(0);
  expect(widths[1]).toBe(widths[0]);
});

const again = async (events: Record<string, unknown>[], hold?: () => void) => {
  app.end();
  app = await open([homeSession(), agent()], events);
  if (hold) { await app.listed([row(a, { title: 'Agent thread' }), row(b, { title: 'Record thread' })]); hold(); }
  app.turn('background');
  app.end();
  phone.state = 'active';
  app = await open();
};
const OWN = 'Please look at the shelf first and then at the two chairs. '.repeat(20).trim();
const POINTS = { text: 'Shelf first\nThen the two chairs', revision: 1 };

test('a long message of the person shows its short points in the saved chat, as in the live one', async () => {
  await again([saidAtHome(1, OWN, { kind: 'USER', summary: POINTS }), saidAtHome(2, 'Done.')]);
  await show('assistant');
  expect(savedWords()).toContain('Shelf first');
  expect(savedWords()).toContain('Then the two chairs');
  expect(savedWords()).not.toContain('Please look at');
});

test('two echoed messages retain Sent across a restart', async () => {
  app.end();
  app = await open([homeSession(), agent()], [said(1, 'Ready')]);
  await app.listed([row(a, { title: 'Agent thread' })]);
  app.saved.hold(a, { chat: { stream_id: 'hosta:lead', generation: 'one' } });
  for (const [i, text] of ['First blue box', 'Second blue box'].entries()) {
    const sent = app.stream.sendPentacleMessage({ streamId: 'hosta:lead', text });
    await flush();
    const { request_id, optimistic_id } = app.socket.frames('send').at(-1)!;
    app.socket.message({type:'send.result', request_id, delivery:'landed', to_stream_id:'hosta:lead'});
    app.socket.message({type:'chat.event', event:said(2+i, text, {kind:'USER', optimistic_id, request_id,
      receipt_id:'receipt-'+i, receipt_state:'accepted', receipt_delivery:'accepted'})});
    await flush();
    await sent;
  }
  app.turn('background');
  await flush();
  app.end();
  phone.state = 'active';
  app = await open();
  await show('threads');
  await step(() => fireEvent.press(screen.getByText('Agent thread')));
  const saved = within(screen.getByTestId('saved-chat'));
  expect(saved.getByText('First blue box')).toBeTruthy();
  expect(saved.getByText('Second blue box')).toBeTruthy();
  expect(saved.queryAllByText('Sent').length).toBe(2);
});

test.each(['agent', 'record'])('saved %s thread shows a confirmed message as sent on the first frame', async mode => {
  await again([said(1, 'Blue box', { kind: 'USER', optimistic_id: 'mine', request_id: 'send-first', receipt_id: 'first', receipt_state: 'accepted', receipt_delivery: 'accepted' })], () => {
    if (mode === 'agent') app.saved.hold(a, { chat: { stream_id: 'hosta:lead', generation: 'one' } });
    else app.saved.hold(b, { pages: [page(entry(b, 'Blue box', { request_id: 'mine', subject_id: 'mine' }))] });
  });
  await show('threads');
  await step(() => fireEvent.press(screen.getByText(mode === 'agent' ? 'Agent thread' : 'Record thread')));
  const saved = within(screen.getByTestId('saved-chat'));
  expect(saved.getByText('Blue box')).toBeTruthy();
  expect(saved.getByText('Sent')).toBeTruthy();
});

test('the points of a long message are saved in a thread without an agent, too', async () => {
  await again([], () => app.saved.hold(b, { pages: [page(entry(b, OWN, { summary: POINTS }))] }));
  await show('threads');
  await step(() => fireEvent.press(screen.getByText('Record thread')));
  expect(savedWords()).toContain('Then the two chairs');
  expect(savedWords()).not.toContain('Please look at');
});

test('code, links and times in a message of the person look like the live ones from the first frame', async () => {
  await again([saidAtHome(1, 'The gate opens at 2026-12-28T13:00Z, see https://example.com/gate now:\n```\nnpm test\n```\nThen tell me.', { kind: 'USER' }), saidAtHome(2, 'Done.')]);
  await show('assistant');
  expect(savedWords()).toMatch(/The gate opens at .*(AM|PM)/);
  expect(savedWords()).toContain('npm test');
  expect(savedWords()).not.toMatch(/```|13:00Z/);
  const link = savedTexts().filter(({ props }) => props.children === 'https://example.com/gate');
  expect(link.length).toBe(1);
  // The live chat draws a link of the person in the look of the other words.
  const [before] = savedTexts().filter(({ props }) => props.children.startsWith('The gate opens'));
  expect(StyleSheet.flatten(link[0].props.style)).toEqual(StyleSheet.flatten(before.props.style));
  // The field is as wide as its words, so a text that only takes what is left over would have no width.
  for (let node = link[0].parent; node && node.props.testID !== 'saved-message'; node = node.parent)
    expect(StyleSheet.flatten(node.props.style)?.flex).toBeUndefined();
});

test('a screen reader hears code as written and finds no button or link in a saved message', async () => {
  app.end();
  app = await open([homeSession()], [saidAtHome(1, 'Edited a.ts\nnew line'), saidAtHome(2, 'See [the page](https://example.com/page).\n\n```diff\n- old\n+ new\n```')]);
  app.turn('background');
  app.end();
  phone.state = 'active';
  app = await open();
  await show('assistant');
  const saved = within(screen.getByTestId('saved-chat'));
  expect(saved.getByLabelText('Edited a.ts new line').props.accessible).toBe(true);
  expect(saved.getByLabelText('See the page.\n- old\n+ new').props.accessible).toBe(true);
  // Both are drawn, and neither the edit's button nor the words with the link is there for a screen reader.
  expect(saved.getByTestId('file-action-header', { includeHiddenElements: true })).toBeTruthy();
  expect(saved.queryByTestId('file-action-header', { includeHiddenElements: false })).toBeNull();
  for (const row of saved.getAllByTestId('saved-message')) expect(within(row).queryByRole('button', { includeHiddenElements: false })).toBeNull();
  const words = savedTexts().filter(({ props }) => /See |the page|new/.test(props.children));
  expect(words.length).toBeGreaterThan(2);
  for (let { parent: node } of words) {
    while (node && !(node.props.accessibilityElementsHidden && node.props.importantForAccessibility === 'no-hide-descendants')) node = node.parent;
    expect(node).toBeTruthy();
  }
});

test('without a connection the front desk keeps its name, and says nothing about lanes it does not know', async () => {
  app.end();
  app = await open([homeSession({ display_name: 'Lews' })], [saidAtHome(1, 'Hello from Home')]);
  app.turn('background');
  app.end();
  phone.state = 'active';
  app = await open();
  await show('assistant');
  expect(screen.getAllByText('Lews').length).toBeGreaterThan(0);
  expect(screen.queryAllByText(/LANES/)).toEqual([]);
  expect(screen.getAllByLabelText('Lews status, open lanes').length).toBeGreaterThan(0);
  // A copy that is read after the first frame.
  const { keepAssistantName } = require('../src/services/assistantIdentity');
  await step(() => keepAssistantName('Nynaeve'));
  expect(screen.getAllByText('Nynaeve').length).toBeGreaterThan(0);
  await step(() => keepAssistantName('Lews'));
  // The name goes with the copy.
  await act(async () => { app.saved.signOut(); app.stream.setPentacleAuthToken(null); await flush(); });
  expect(screen.queryAllByText('Lews')).toEqual([]);
});

test('a first start without a connection and without a copy says that it is reconnecting', async () => {
  app.end();
  mockDisk.clear();
  app = await open();
  await show('assistant');
  expect(screen.getByText('LOADING CHAT…')).toBeTruthy();
  expect(screen.queryByText('Reconnecting…')).toBeNull();
  await act(async () => { jest.advanceTimersByTime(6_500); await flush(); });
  expect(screen.getByText('Reconnecting…')).toBeTruthy();
  expect(screen.queryByText('Returning to chats...')).toBeNull();
});

test('the live thread takes over in one step', async () => {
  await show('threads');
  await step(() => fireEvent.press(screen.getByText('Record thread')));
  serve({ 'thread_ledger.thread.list': list, 'thread_ledger.thread.show': frame => shown(frame.thread_id) });
  await step(() => app.accept([homeSession(), agent()]));
  // Its access is confirmed, its messages are still on their way.
  expect(savedWords()).toContain('Saved words of the record');
  expect(screen.queryByText(STATE_LINE)).toBeNull();
  const reads = app.socket.frames('thread_ledger.timeline');
  expect(reads.length).toBeGreaterThan(0);
  expect(screen.queryByLabelText('Opening thread')).toBeNull();
  for (const { request_id } of reads) await step(() => app.socket.message({ ...page(entry(b, 'Live words')), request_id }));
  // Behind the saved text until its own first wait is over: a loading sign never comes between the two.
  for (let waited = 0; screen.queryByTestId('saved-chat') && waited < 40; waited++) await act(async () => { jest.advanceTimersByTime(50); await flush(); });
  expect(screen.queryByTestId('saved-chat')).toBeNull();
  expect(screen.queryByLabelText('Opening messages')).toBeNull();
  expect(carriesText(screen.toJSON(), 'Live words')).toBe(true);
});

test('a refusal takes the saved messages off the screen and out of the phone', async () => {
  await show('threads');
  await step(() => fireEvent.press(screen.getByText('Record thread')));
  await step(async () => { await app.accept(); app.socket.message({ type: 'hello.error', error_code: 'operator_auth_invalid' }); });
  expect(savedWords()).not.toContain('Saved words of the record');
  expect(screen.queryByText('Record thread')).toBeNull();
  expect([...mockDisk.keys()].filter(key => key.includes('saved-threads'))).toEqual([]);
});

test('the front desk chat shows its saved messages until its live rows are there', async () => {
  await show('assistant');
  expect(savedWords()).toContain('Hello from Home');
  expect(screen.queryByText(STATE_LINE)).toBeNull();
  await step(() => app.accept([homeSession(), agent()], [saidAtHome(1, 'Hello from Home'), saidAtHome(3, 'News from Home')]));
  await act(async () => { jest.advanceTimersByTime(500); await flush(); });
  expect(screen.queryByTestId('saved-chat')).toBeNull();
  expect(carriesText(screen.toJSON(), 'News from Home')).toBe(true);
});

test('a message that still waits for a connection does not hide the saved chat of the front desk', async () => {
  // Written in the last run, without a connection.
  app.end();
  app = await open([homeSession()], [saidAtHome(1, 'Hello from Home')]);
  app.socket.close();
  await flush();
  void app.stream.sendPentacleMessage({ streamId: home, text: 'Written without a connection' }).catch(() => undefined);
  void app.stream.sendPentacleMessage({ streamId: home, text: '', attachments: [{ key: 'a'.repeat(64), mime: 'image/png' }] }).catch(() => undefined);
  await flush();
  app.end();
  app = await open();
  await flush();
  expect(Object.values(app.stream.getPentacleStreamState().optimisticSends ?? {})).toHaveLength(2);
  await show('assistant');
  expect(savedWords()).toContain('Hello from Home');
  await act(async () => { jest.advanceTimersByTime(2_000); await flush(); });
  const saved = within(screen.getByTestId('saved-chat'));
  expect(savedWords()).toContain('Hello from Home');
  // It stands below the saved ones and says that it waits.
  expect(saved.getByText('Written without a connection')).toBeTruthy();
  expect(saved.getByText('Photo')).toBeTruthy();
  expect(saved.getAllByText('Queued')).toHaveLength(2);
});

/** Steps that end by themselves: waiting for React's own queue does not end once a live chat has been on screen with replaced timers. */
const alone = async (work: () => unknown) => { act(() => { void work(); }); await flush(); act(() => {}); };
const wait = async (seconds: number) => { for (let done = 0; done < seconds; done++) await alone(() => jest.advanceTimersByTime(1_000)); };

test('page reads without an answer leave the saved messages, on the screen and on the disk', async () => {
  await show('threads');
  await step(() => fireEvent.press(screen.getByText('Record thread')));
  let asked = 0;
  serve({ 'thread_ledger.thread.list': list, 'thread_ledger.thread.show': frame => shown(frame.thread_id),
    'thread_ledger.timeline': () => { asked += 1; return { type: 'thread_ledger.timeline.error', error_code: 'internal_error', error: 'internal_error' }; } });
  await step(() => app.accept([homeSession(), agent()]));
  await wait(50);
  expect(asked).toBeGreaterThan(2);
  expect(savedWords()).toContain('Saved words of the record');
  expect(app.saved.chat(b)?.rows).toHaveLength(1);
});

test('an agent chat that is a record now loses its earlier messages before the record is read', async () => {
  await show('threads');
  await step(() => fireEvent.press(screen.getByText('Agent thread')));
  expect(savedWords()).toContain('Saved answer of the lead');
  serve({ 'thread_ledger.thread.list': list, 'thread_ledger.thread.show': frame => shown(frame.thread_id) });
  await step(() => app.accept([homeSession(), agent()]));
  expect(app.socket.frames('thread_ledger.timeline').length).toBeGreaterThan(0);
  expect(savedWords()).not.toContain('Saved answer of the lead');
  expect(app.saved.chat(a)).toBeUndefined();
});

test('the saved messages stay until the agent is ready and has something to show', async () => {
  const lead = { stream_id: 'hosta:lead', generation: 'one' };
  await show('threads');
  await step(() => fireEvent.press(screen.getByText('Agent thread')));
  serve({ 'thread_ledger.thread.list': list, 'thread_ledger.thread.show': frame => shown(frame.thread_id, { chat: lead, lead, lead_qualifies: true }) });
  await step(() => app.accept([homeSession(), agent({ bootstrap_state: 'pending' })]));
  await alone(() => app.socket.message({ type: 'chat.event', event: said(4, 'An early row') }));
  await wait(1);
  expect(screen.queryByTestId('saved-chat')).toBeTruthy();
  await alone(() => app.socket.message({ type: 'snapshot', sessions: [homeSession(), agent()], events: [], capabilities: {} }));
  await alone(() => app.loaded('hosta:lead', [said(2, 'Saved answer of the lead'), said(4, 'An early row')]));
  await wait(1);
  expect(screen.queryByTestId('saved-chat')).toBeNull();
});

// The start instruction of a new lead is the service's own. Its text also arrives as the latest text of the session.
test.each(['live', 'history', 'list', 'saved', 'pasted', 'answered'] as const)('the staged start of a new lead never shows: %s', async mode => {
  const text = `[from fixture:desk] [send:spawn-abc]\nRead /tmp/pentacle-prompt-stage/pentacle-initial-prompt-${'a'.repeat(64)}.txt and follow the complete prompt exactly.`;
  const raw = mode === 'pasted' ? {} : { input_source_kind: 'TELL', tell_id: 'spawn-abc', private_thread_start: true };
  const start = said(5, text, { kind: 'USER', raw }), latest = { last_text: text, last_kind: 'USER', last_event_at: start.timestamp, working: false };
  // What is drawn or read aloud. The list also holds the hidden row as data.
  const drawn = (node: any): string => typeof node === 'string' ? node : Array.isArray(node) ? node.map(drawn).join('') : !node ? ''
    : [node.props?.runs?.map((run: any) => run.text).join(''), node.props?.text, node.props?.accessibilityLabel, drawn(node.children)].join(' ');
  const has = (words: string) => drawn(screen.toJSON()).includes(words) || savedWords().includes(words);
  if (mode === 'saved') {
    app.end();
    app = await open([homeSession(), agent(latest)], [start]);
    await app.listed([row(a, { title: 'Agent thread' })]);
    app.saved.hold(a, { chat: { stream_id: 'hosta:lead', generation: 'one' } });
    app.turn('background'); app.end(); phone.state = 'active';
    app = await open();
  }
  await show('threads');
  await step(() => fireEvent.press(screen.getByText('Agent thread')));
  if (mode === 'saved') return expect(has('pentacle-prompt-stage')).toBe(false);
  serve({ 'thread_ledger.thread.list': list, 'thread_ledger.thread.show': frame => shown(frame.thread_id,
    { chat: { stream_id: 'hosta:lead', generation: 'one' }, lead: { stream_id: 'hosta:lead', generation: 'one' }, lead_qualifies: true }) });
  await step(() => app.accept([homeSession(), agent(mode === 'answered' ? { ...latest, last_text: 'Real answer', last_kind: 'ASSIST_TEXT' }
    : mode === 'history' || mode === 'list' ? latest : { working: false })]));
  await alone(() => app.loaded('hosta:lead', mode === 'answered' ? [start, said(6, 'Real answer')] : mode === 'history' ? [start] : []));
  await wait(1);
  if (mode === 'live' || mode === 'pasted') await alone(() => app.socket.message({ type: 'chat.event', event: start }));
  await wait(2);
  expect(screen.queryByTestId('saved-chat')).toBeNull();
  expect(app.stream.getPentacleStreamState().sessions.find(({ stream_id }: any) => stream_id === 'hosta:lead')?.last_text).toBe(mode === 'answered' ? 'Real answer' : text);
  expect(has('pentacle-prompt-stage')).toBe(mode === 'pasted');
  if (mode === 'answered') expect(has('Real answer')).toBe(true);
});
