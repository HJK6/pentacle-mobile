// The guard of "a chat is complete the moment it opens". A chat with every part the app can show is saved, the app
// is closed and opened again without a connection, and then the service answers one read at a time. What a reader
// sees is taken at every commit from the first frame of the saved picture to the settled live chat. The service
// says nothing new in these answers, so nothing on the screen may come, go or change. A part that the picture lacks
// shows up here as a part that came later.
import React from 'react';
import { act, cleanup, screen } from '@testing-library/react-native/pure';
import { StyleSheet } from 'react-native';
import { coldStart, everyPartWorld, firstRun, NOT_FROM_EVENTS, settle, THREADS, type AnswerName, type Part, type Variant, type World } from './helpers/everyPartWorld';

jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
// Its endless animation never ends here.
jest.mock('../src/components/ArcaneAtoms', () => ({ ...jest.requireActual('../src/components/ArcaneAtoms'), Spinner: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('../modules/pentacle-message-text', () => ({ __esModule: true, default: 'MessageTextNativeBoundary', selectionHostView: () => 'SelectionHostBoundary' }));
const mockNavigation = { getState: () => undefined, goBack: () => undefined };
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => mockNavigation }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());

// Each test starts the app twice with every part of a chat, which takes seconds on a busy machine.
jest.setTimeout(60_000);

type Tree = { type: string; props: Record<string, any>; children: Tree[] | null } | string;
const chat = () => require('../src/components/chat/Chat') as typeof import('../src/components/chat/Chat');

/** Parts that stand on the screen without words of their own. */
const MARKS = /^(latest-threads|latest-thread-.+|composer-input|composer-mic-button|thread-status-chip|thread-menu-(mark|button)|thread-filing-mark|thread-reply-.+|design-link-preview|(assistant-)?message-image-\d+|thread-recap|terminal-divider-row|turn-summary-divider-row)$/;
/** The same part has another name in the picture than in the live chat. A reader cannot tell them apart. */
const SAME: Record<string, string> = { 'thread-menu-mark': 'thread-menu-button' };

/** The saved picture, while it is up. */
function picture(all = screen.toJSON() as Tree | Tree[] | null): Tree[] {
  const found: Tree[] = [];
  const find = (node: Tree | Tree[] | null) => {
    if (!node || typeof node === 'string') return;
    if (Array.isArray(node)) { node.forEach(find); return; }
    if (node.props.testID === 'saved-chat') found.push(node); else find(node.children);
  };
  find(all);
  return found;
}
const pictureUp = () => picture().length > 0;

/**
 * What a reader sees, top to bottom: every run of words, and a mark for each part that has none. While the saved
 * picture is up it covers the live screen, so it alone is read.
 */
function seen(): string[] {
  const all = screen.toJSON() as Tree | Tree[] | null;
  const found = picture(all);
  const out: string[] = [];
  const read = (node: Tree | Tree[] | null) => {
    if (!node) return;
    if (Array.isArray(node)) { node.forEach(read); return; }
    if (typeof node === 'string') { if (node.trim()) out.push(node.trim()); return; }
    const { testID, runs, style } = node.props;
    // What is not drawn, and the page of the thread's status that lies closed behind the chat. A row that comes in
    // also starts with no strength, and it counts.
    const look = StyleSheet.flatten(style) as { display?: string; opacity?: number } | undefined;
    if (testID === 'unseen-words' || look?.display === 'none' || (look?.opacity === 0 && node.props.accessibilityElementsHidden)) return;
    if (typeof testID === 'string' && MARKS.test(testID)) out.push(`[${SAME[testID] ?? testID}]`);
    if (Array.isArray(runs)) { const words = runs.map((run: { text: string }) => run.text).join('').trim(); if (words) out.push(words); return; }
    if (node.type === 'Text') { const words = (node.children ?? []).filter((child): child is string => typeof child === 'string').join('').trim(); if (words) out.push(words); }
    read((node.children ?? []).filter(child => node.type !== 'Text' || typeof child !== 'string'));
  };
  read(found.length ? found : all);
  return out;
}

/** What came and what went between two looks at the screen, each with how often. */
function change(before: readonly string[], after: readonly string[]) {
  const count = (list: readonly string[]) => list.reduce((all, item) => all.set(item, (all.get(item) ?? 0) + 1), new Map<string, number>());
  const a = count(before), b = count(after);
  const came = [...b].flatMap(([item, times]) => times > (a.get(item) ?? 0) ? [item] : []);
  const went = [...a].flatMap(([item, times]) => times > (b.get(item) ?? 0) ? [item] : []);
  return came.length || went.length ? { came, went } : before.join('\n') === after.join('\n') ? undefined : { moved: true };
}

/** What the picture waits for before it leaves: the connection, the sessions, and the first rows of the chat with what leads to them. */
const FIRST: Record<Part, readonly AnswerName[]> = { home: ['greeting', 'sessions', 'rows'], a: ['greeting', 'sessions', 'list', 'show', 'rows'], b: ['greeting', 'sessions', 'list', 'show', 'rows'] };

/**
 * Opens the chat cold and gives the service's answers one by one. Every change of the screen on the way is returned.
 * With `slow` the picture leaves after the first rows, as on a phone, and the other answers find the live chat on the screen.
 */
async function opening(world: World, part: Part, also: readonly AnswerName[] = [], slow = false, statusFirst = false) {
  // Every drawing from the first one that shows the picture. Before it a thread shows its list.
  const looks: string[][] = [];
  let drawn = 0, begun = false;
  const look = () => { drawn += 1; begun ||= pictureUp(); if (begun) looks.push(seen()); };
  const cold = await coldStart(world, part, view => <React.Profiler id="guard" onRender={look}>{view}</React.Profiler>, also);
  // The front desk shows its picture in its very first drawing.
  if (part === 'home') expect([drawn > 0, looks.length]).toEqual([true, drawn]);
  expect(pictureUp()).toBe(true);
  const first = looks[0] ?? seen();
  const changes: { after: string; change: NonNullable<ReturnType<typeof change>> }[] = [];
  const check = (after: string) => {
    for (const look of [...looks.splice(0), seen()]) { const differs = change(first, look); if (differs && !changes.some(old => JSON.stringify(old.change) === JSON.stringify(differs))) changes.push({ after, change: differs }); }
  };
  check('the first frame');
  const later = slow ? cold.answers.filter(answer => !FIRST[part].includes(answer.name)) : [];
  if (statusFirst) later.sort((a, b) => Number(a.name === 'questions') - Number(b.name === 'questions'));
  for (const answer of cold.answers) if (!later.includes(answer)) { await answer.give(); check(answer.name); }
  await settle();
  check('the picture has gone');
  expect(pictureUp()).toBe(false);
  for (const answer of later) { await answer.give(); await settle(); check(answer.name + ', after the picture'); }
  return { first, last: seen(), changes, app: cold.app };
}

const PARTS: [Part, Variant, boolean][] = ([['home', 'question'], ['a', 'question'], ['a', 'recap'], ['b', 'question']] as const).flatMap(([part, variant]) => [[part, variant, false], [part, variant, true]] as [Part, Variant, boolean][]);
let app: { end(): void } | undefined;
const original = global.WebSocket;
beforeEach(() => { jest.useFakeTimers({ now: Date.parse('2026-12-28T14:05:00Z'), doNotFake: ['setImmediate', 'clearImmediate'] }); jest.doMock('react', () => React); });
afterEach(async () => { await act(async () => { cleanup(); }); app?.end(); app = undefined; jest.restoreAllMocks(); jest.useRealTimers(); global.WebSocket = original; });

test.each(PARTS)('%s opens complete (%s below the newest message, slow answers after the picture: %s): nothing comes, goes or changes until the live chat rests', async (part, variant, slow) => {
  const world = everyPartWorld(variant);
  await firstRun(world);
  const opened = await opening(world, part, [], slow);
  app = opened.app;
  expect(opened.changes).toEqual([]);
  // The picture was not empty, so "nothing changed" says something.
  for (const words of world.parts[part].words) expect([words, opened.first.some(line => line.includes(words))]).toEqual([words, true]);
  // And every part stands in the live chat, by its own row: a part that is missing on both sides would pass above.
  const { TRANSCRIPT_ROW_KINDS } = chat();
  const rows = world.parts[part].rowsByKind;
  if (part === 'a') for (const kind of TRANSCRIPT_ROW_KINDS) if (kind !== 'hidden' && kind !== 'lane-update' && !(kind in NOT_FROM_EVENTS)) expect([kind, rows[kind]?.length ?? 0]).not.toEqual([kind, 0]);
  for (const ids of Object.values(rows)) for (const id of ids ?? []) expect(screen.getByTestId(`transcript-row-${id}`)).toBeTruthy();
  // Nothing of the picture is left in the live chat once everything is answered.
  expect(screen.queryByTestId('saved-below', { includeHiddenElements: true })).toBeNull();
  if (variant === 'recap') expect(screen.getByTestId('thread-recap')).toBeTruthy();
});

// Tried once with a part left out of the saving: the guard has to name it.
test.each([
  ['the lines under messages', (parts: Record<string, unknown>) => ({ ...parts, lines: new Map() })],
  ['the block below the newest message', (parts: Record<string, unknown>) => ({ ...parts, below: {} })],
] as const)('the guard fails when %s are not saved', async (_name, without) => {
  const world = everyPartWorld('question');
  // The first run loads the app anew, so the copy of that run is the one to change.
  await firstRun(world, ['a'], begun => {
    const hold = begun.saved.holdParts.bind(begun.saved);
    jest.spyOn(begun.saved, 'holdParts').mockImplementation((thread, parts, lead) => hold(thread, without(parts as Record<string, unknown>) as typeof parts, lead));
  });
  const opened = await opening(world, 'a');
  app = opened.app;
  expect(opened.changes.length).toBeGreaterThan(0);
  expect(opened.changes.some(({ change: differs }) => 'came' in differs && !!differs.came?.length)).toBe(true);
});

test.each([false, true])('a publication keeps its Reply arrow and original words (quoted %s)', async quoted => {
  const world = everyPartWorld('question');
  const { id, title } = THREADS.a;
  const parent = { stream_id: world.sessions[0].stream_id, message_id: 'm1', daemon_seq: 1, preview: 'How is the house' };
  Object.assign(world.events.home[1], {
    ...(quoted && { reply_to_message_id: parent.message_id }),
    provider: 'composite', publish_kind: 'prose', message_id: 'publication:2',
    raw: { assistant_composite: true, publish_kind: 'prose', thread_origin: { direction: 'from', thread_id: id, title, ...(quoted && { parent }) } },
  });
  // The quoted parent is in earlier history. Its preview belongs to the publication.
  if (quoted) world.events.home.shift();
  await firstRun(world, ['home']);
  const opened = await opening(world, 'home');
  app = opened.app;
  const mark = '[thread-reply-' + id + ']';
  if (quoted) {
    expect(opened.last.join(' ')).toContain('“How is the house”');
    expect(opened.first.join(' ')).toContain('“How is the house”');
  }
  expect(opened.last).toContain(mark);
  expect(opened.first).toContain(mark);
  expect(opened.changes).toEqual([]);
});

// Reading 128460, note 4. The label under the person's own message comes from the thread labels, which the live chat
// reads after its rows. Until then it is the label of the picture.
test('a message sent to a thread keeps the name of the thread under it, before and after the labels are read', async () => {
  const world = everyPartWorld('question');
  const { id, title } = THREADS.a;
  Object.assign(world.events.home[0], { raw: { assistant_composite: true, thread_origin: { direction: 'for', thread_ids: [id], thread_id: id } } });
  await firstRun(world, ['home']);
  const opened = await opening(world, 'home', ['show'], true);
  app = opened.app;
  // Once in the strip of threads and once under the message.
  expect(opened.first.filter(words => words === title)).toHaveLength(2);
  expect(opened.last.filter(words => words === title)).toHaveLength(2);
  expect(opened.changes).toEqual([]);
});

test('a thread keeps the open question when its status answers before its question links', async () => {
  const world = everyPartWorld('question');
  await firstRun(world);
  const opened = await opening(world, 'a', [], true, true);
  app = opened.app;
  expect(opened.first).toContain('Pick one for the front.');
  expect(opened.last).toContain('Pick one for the front.');
  expect(screen.queryByTestId('saved-below', { includeHiddenElements: true })).toBeNull();
  expect(opened.changes).toEqual([]);
});

// Reading 128421, note 14fae7a4. A read that failed has answered nothing, so the card of the picture stays.
test('the closed card of an answered question stays when the connection ends before the answers are read', async () => {
  const world = everyPartWorld('question');
  await firstRun(world, ['home']);
  const cold = await coldStart(world, 'home');
  app = cold.app;
  for (const answer of cold.answers) if (FIRST.home.includes(answer.name)) await answer.give();
  await settle();
  expect(pictureUp()).toBe(false);
  const before = seen();
  await act(async () => { (cold.app.socket as unknown as { close(): void }).close(); await Promise.resolve(); });
  await settle();
  expect(change(before, seen())?.went ?? []).toEqual([]);
});

// Reading 128486, point 2. An answered card stands at its time, and one from before the oldest loaded row waits for
// the rows of its time. The picture is saved as the chat stood, so the read of the answers brings no card and takes none.
test.each([
  ['among the rows', false],
  ['from before the oldest row, with older rows not loaded', true],
] as const)('the closed card of an answered question %s neither comes nor leaves when the answers are read', async (_name, before) => {
  const world = everyPartWorld('question');
  const [answered] = world.notifications.answered;
  if (before) {
    world.more = true;
    const early = new Date(Date.parse(world.events.home[0].timestamp as string) - 3_600_000).toISOString();
    Object.assign(answered, { resolved_at: early, resolution: { action_kind: 'answered', at: early } });
  }
  await firstRun(world, ['home']);
  const opened = await opening(world, 'home', [], true);
  app = opened.app;
  const cards = (look: readonly string[]) => look.filter(words => words === answered.title).length;
  expect([cards(opened.first), cards(opened.last)]).toEqual(before ? [0, 0] : [1, 1]);
  // A named limit: the line above the oldest row is not in the picture. A chat with a page of rows has it far above
  // the first screen; this world has six rows.
  const earlier = JSON.stringify({ came: ['Load earlier messages'], went: [] });
  expect(opened.changes.filter(({ change: differs }) => !before || JSON.stringify(differs) !== earlier)).toEqual([]);
});

// The films of build 90111: a typed card was saved with its title only, so it grew when the live chat took over.
// Its words, choices and buttons belong to the picture as those of a plain question do.
const SPEND = { v: 1, kind: 'approval', subkind: 'spend', recommended: 'red',
  blocks: [{ type: 'amount', value: '3 coins', caption: 'today, once' }, { type: 'facts', rows: [{ label: 'Seller', value: 'The corner shop' }] }],
  blocks_after: [{ type: 'text', text: 'The old fence stays.' }] };
test.each([['home', false], ['home', true], ['a', false], ['a', true]] as [Part, boolean][])('a typed question card stands complete in the picture of %s (slow answers after the picture: %s)', async (part, slow) => {
  const world = everyPartWorld('question');
  Object.assign(world.notifications.open[0].question, { card: SPEND });
  Object.assign(world.questions[0].envelope, { card: SPEND });
  await firstRun(world, [part]);
  const opened = await opening(world, part, [], slow);
  app = opened.app;
  for (const words of ['3 coins', 'The corner shop', 'The old fence stays.', 'Red', 'Blue', 'Send']) expect([words, opened.first.includes(words), opened.last.includes(words)]).toEqual([words, true, true]);
  expect(opened.changes).toEqual([]);
});
