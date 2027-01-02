// On opening a chat every message looks as it will in the live chat. Each kind goes the whole way: the live chat puts its rows
// together, the app saves them, closes, and opens again without a connection. Then the saved rows have to show the words named
// here, no mark of the raw text, and the same look as the live rows. The kinds come from the code: a row kind without a
// case fails here, and a new block, span, field or thread entry without a case fails in the type check.
import { agent, entry, FILE, home, homeSession, mockDisk, mockKeychain, envelope, open, page, phone, row, said, saidAtHome, threadId, TOKEN } from './helpers/savedThreadsPhone';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native/pure';
import { StyleSheet, type TextStyle } from 'react-native';
import { parseInline, parseMarkdown, QUESTION_ANSWER_FORMAT_EXAMPLES, selectSessionDetail, type MdBlock, type MdInline, type PentacleTranscriptItem, type ThreadEntryPresentation } from 'pentacle-chat-core';
import type { AssistantRenderUnit, TranscriptRowKind } from '../src/components/chat/Chat';
import { flush } from './helpers/outboxTransport';

jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('../src/components/ArcaneAtoms', () => ({ ...jest.requireActual('../src/components/ArcaneAtoms'), Spinner: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('../modules/pentacle-message-text', () => ({ __esModule: true, default: 'MessageTextNativeBoundary', selectionHostView: () => 'SelectionHostBoundary' }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => ({ getState: () => undefined, goBack: () => undefined }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());

type Item = PentacleTranscriptItem;
type Tree = { type: string; props: Record<string, any>; children: Tree[] | null } | string;
type App = Awaited<ReturnType<typeof open>>;
const chat = () => require('../src/components/chat/Chat') as typeof import('../src/components/chat/Chat');
const saved = () => require('../src/services/savedThreads') as typeof import('../src/services/savedThreads');
const original = global.WebSocket;
const thread = threadId('b');
let app: App | undefined;

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-28T14:05:00Z'), doNotFake: ['setImmediate', 'clearImmediate'] });
  jest.doMock('react', () => React);
  mockDisk.clear(); mockKeychain.clear();
  mockKeychain.set(TOKEN, envelope());
  phone.state = 'active';
});
afterEach(async () => {
  // Without the wait React draws nothing at once in the tests that follow.
  await act(async () => { cleanup(); await flush(); });
  app?.end(); app = undefined;
  jest.useRealTimers(); global.WebSocket = original;
});

/** What a reader sees: runs of characters with one look. Only the end of a paragraph and the tab behind a mark, which one of the two draws as space, are left out. */
function drawn(tree: Tree | Tree[] | null): string[] {
  const runs: [string, string][] = [];
  const add = (text: string, style: Record<string, unknown>) => {
    const look = [style.fontFamily, style.fontSize, style.color, style.backgroundColor, style.underline ? 'underline' : '', style.italic ? 'italic' : ''].map(value => value ?? '').join(' ');
    const words = text.replace(/[\n\t]$/, '');
    if (!words) return;
    if (runs.at(-1)?.[1] === look) runs.at(-1)![0] += words; else runs.push([words, look]);
  };
  const walk = (node: Tree | Tree[] | null, inherited: Record<string, unknown>) => {
    if (!node) return;
    if (Array.isArray(node)) { node.forEach(child => walk(child, inherited)); return; }
    if (typeof node === 'string') { add(node, inherited); return; }
    if (node.props.testID === 'unseen-words') return;
    if (node.props.runs) { node.props.runs.forEach((run: Record<string, any>) => add(run.text, run)); return; }
    const own = StyleSheet.flatten(node.props.style) as TextStyle | undefined;
    walk(node.children, node.type !== 'Text' || !own ? inherited : {
      fontFamily: own.fontFamily ?? inherited.fontFamily, fontSize: own.fontSize ?? inherited.fontSize, color: own.color ?? inherited.color,
      backgroundColor: own.backgroundColor ?? inherited.backgroundColor,
      underline: own.textDecorationLine ? own.textDecorationLine.includes('underline') : inherited.underline, italic: own.fontStyle ? own.fontStyle === 'italic' : inherited.italic });
  };
  walk(tree, {});
  return runs.map(([words, look]) => `${words} | ${look}`);
}
const find = (tree: Tree | Tree[] | null, testID: string): Tree[] => !tree || typeof tree === 'string' ? []
  : Array.isArray(tree) ? tree.flatMap(child => find(child, testID)) : tree.props.testID === testID ? [tree] : find(tree.children, testID);

/** The words of a row as the live chat draws them. */
function live(item: Item, chrome = chat().hostChrome('hosta', 'assistant_composite')) {
  const { TranscriptRow } = chat();
  const view = render(<TranscriptRow item={item} chrome={chrome} streamId={home} />);
  // A message is its bubble or card. A row of another kind is all that it draws.
  const body = ['user', 'assistant'].includes(chat().transcriptRowKind(item)) ? find(view.toJSON() as Tree, `${item.isUser ? 'message-bubble' : 'message-card'}-${item.id}`) : [view.toJSON() as Tree];
  expect(body).toHaveLength(1);
  return drawn(body[0]);
}
/** The words of the saved rows, oldest first, without the clock over a row or the line below it. */
const fromFile = () => find(screen.toJSON() as Tree, 'saved-message').reverse().map(row => drawn(find(row, 'saved-words')[0]).filter(run => !run.startsWith('Summarized | ')));
const WHERE = ` | `;
/** The words alone, one line for each row. A time depends on the place of the phone, and the test runs in any. */
const wordsOf = (rows: string[][]) => rows.map(runs => runs.map(run => run.slice(0, run.lastIndexOf(WHERE))).join('').replace(/\d{1,2}:\d\d\s?[AP]M [\w:+-]+/g, '<time>'));
/** Marks and protocol that no reader may see. */
const RAW = /\*\*|__|`|\]\(|^#+ |^[-*] |\|\s*-{3}|^\||\d\d:\d\dZ|notification_id|notification\.answer|pentacle-notice|Answering your question/m;
const readable = (rows: string[][]) => wordsOf(rows).forEach(words => expect(words).not.toMatch(RAW));
/** The messages of a chat as the live screen puts them together, oldest first. */
const assembled = (stream: string) => chat().assembleChatRows({ events: selectSessionDetail(app!.stream.getPentacleStreamState() as never, stream, { includeDraft: false })!.transcriptItems })
  .filter(item => ['user', 'assistant'].includes(chat().transcriptRowKind(item))).reverse();
/** What a finger reaches in the saved rows: the words that move sideways, and whatever else would answer to it. */
function reach() {
  const moves: string[] = [], answers: unknown[] = [];
  const walk = (node: Tree) => {
    if (typeof node === 'string') return;
    const { props } = node, pointerEvents = props.pointerEvents ?? StyleSheet.flatten(props.style)?.pointerEvents ?? 'auto';
    if (pointerEvents === 'none') return;
    if (props.horizontal && props.scrollEnabled !== false) moves.push(wordsOf([drawn(node)])[0]);
    if (props.onClick || props.onPress || props.selectable || pointerEvents === 'box-only') answers.push([node.type, drawn(node)]);
    (node.children ?? []).forEach(walk);
  };
  find(screen.toJSON() as Tree, 'saved-message').forEach(walk);
  return { moves, answers };
}
const step = (work: () => unknown) => act(async () => { await work(); await flush(); });
async function reopened() {
  app!.turn('background');
  app!.end();
  phone.state = 'active';
  app = await open();
}

const TIME = '2026-12-28T13:00Z', LINK = 'https://example.com/gate';
/** Every block and span of an answer. The type check asks for a new one. */
const BLOCKS = {
  heading: '## Plan for today', paragraph: 'Two words here.', list: '- first **step**\n- second step', code_block: 'Run:\n\n```sh\nnpm test\n```',
  table: '| Shelf | What stands there |\n| --- | --- |\n| Left | The `blue` jar |\n| Right | **Two** chairs |', hr: 'Above\n\n---\n\nBelow',
} satisfies Record<MdBlock['type'], string>;
const SPANS = {
  text: 'Plain words.', strong: 'A **strong** word.', em: 'An *odd* word.', code: 'Call `npm test` now.', link: `See [the gate](${LINK}).`, break: 'One line\nand the next',
} satisfies Record<MdInline['type'], string>;
const UNITS = {
  prose: `The gate opens at ${TIME}.`, 'text-block': '```\nnpm test\n```', 'md-block': BLOCKS.table,
  edit: 'Edited src/gate.ts (+2 -1)\n+ const open = true;', command: 'Ran npm test\nall green',
} satisfies Record<AssistantRenderUnit['type'], string>;
const LONG = 'Please look at the shelf first and then at the two chairs. '.repeat(20).trim();
const OWN: Record<string, { text: string; summary?: { text: string; revision: number } }> = {
  words: { text: 'Hello, **not** formatted, `as typed`' }, link: { text: `See ${LINK} now` }, time: { text: `The gate opens at ${TIME}` },
  code: { text: 'Look:\n```\nnpm test\n```\nThen tell me.' }, 'long code': { text: '```\n' + 'npm test -- '.repeat(12) + 'last\n```' }, long: { text: LONG },
  'long with points': { text: LONG, summary: { text: `Shelf first\nChairs at ${TIME}`, revision: 1 } },
  ...Object.fromEntries(Object.entries(QUESTION_ANSWER_FORMAT_EXAMPLES).map(([name, text]) => [`answer ${name}`, { text }])),
};
/**
 * What the saved copy does with each field of a live row. A field that changes how the words look belongs into the file,
 * as the points of a long message did.
 */
const FIELDS = {
  // Kept in the saved row, as the row of the live chat reads them.
  text: 'saved', summary: 'saved', timestamp: 'saved', isUser: 'saved', displayRule: 'saved', tone: 'saved', laneUpdate: 'saved', id: 'saved',
  attachments: 'saved', dashboardLink: 'saved', voice: 'saved', threadOrigin: 'saved', timestampLabel: 'saved', label: 'saved',
  provider: 'saved', source: 'saved', kind: 'saved', eventCase: 'saved', disclosure: 'saved',
  // Decide whether a row is saved at all.
  notificationId: 'filter', replyToQuestionId: 'filter', sendState: 'filter', pending: 'filter', queuedWhileWorking: 'filter', optimisticId: 'filter', correlatedDaemonSeq: 'filter',
  // Stand beside the words and come with the live chat: captions and marks of a send, of a duty, of a reply.
  voiceAnswersStatus: 'beside', receiptCaption: 'beside', inputResult: 'beside', duty: 'beside', assistantPublication: 'beside', laneId: 'beside', replyToMessageId: 'beside',
  // Draw nothing in a row that is saved.
  eventKey: 'none', daemonSeq: 'none', messageId: 'none', publishKind: 'none',
} satisfies Record<keyof Item, 'saved' | 'filter' | 'beside' | 'none'>;

const base = { id: '7', label: '', provider: 'codex', source: '', timestampLabel: '', eventCase: '', text: 'Some words' };
/** One row of each kind the chat draws, and whether it is saved: every one that is drawn. */
const ROWS: Record<TranscriptRowKind, [Partial<Item>, boolean]> = {
  hidden: [{ kind: 'SYSTEM', tone: 'system', displayRule: 'activity:turn-summary' } as Partial<Item>, false],
  user: [{ kind: 'USER', tone: 'user', isUser: true, displayRule: 'bubble:user' }, true],
  assistant: [{ kind: 'ASSIST_TEXT', tone: 'assistant', displayRule: 'bubble:assistant' }, true],
  'lane-update': [{ kind: 'ASSIST_TEXT', tone: 'assistant', displayRule: 'bubble:assistant',
    laneUpdate: { update_id: 'one', lane_id: 'lane', kind: 'lane_started', summary: 'Some words' } as Item['laneUpdate'] }, true],
  agent: [{ kind: 'ASSIST_TEXT', tone: 'agent', displayRule: 'bubble:assistant' } as Partial<Item>, true],
  divider: [{ kind: 'SYSTEM', tone: 'system', displayRule: 'terminal:divider' } as Partial<Item>, true],
  'turn-summary': [{ kind: 'SYSTEM', tone: 'system', displayRule: 'activity:turn-summary' } as Partial<Item>, true],
  compacted: [{ kind: 'SYSTEM', tone: 'system', displayRule: 'system:compacted' } as Partial<Item>, true],
  'tool-preview': [{ kind: 'TOOL_RESULT', tone: 'tool', displayRule: 'activity:tool-output', disclosure: { mode: 'collapsed-preview', expandable: true, previewText: 'Some', previewTail: '', expandedText: 'Some words' } as Item['disclosure'] } as Partial<Item>, true],
  'tool-result': [{ kind: 'TOOL_RESULT', tone: 'tool', displayRule: 'activity:tool-output' } as Partial<Item>, true],
  'code-row': [{ kind: 'ASSIST_TEXT', tone: 'tool', displayRule: 'activity:code-block' } as Partial<Item>, true],
  'tool-batch': [{ kind: 'TOOL_CALL', tone: 'tool', displayRule: 'activity:tool-batch' } as Partial<Item>, true],
  'tool-card': [{ kind: 'TOOL_CALL', tone: 'tool', displayRule: 'activity:command', provider: 'claude', text: 'Bash(npm test)' } as Partial<Item>, true],
  activity: [{ kind: 'SYSTEM', tone: 'system', displayRule: 'activity:system' } as Partial<Item>, true],
};

test('the recap of a quiet thread shows no Markdown signs', () => {
  const { ThreadRecapNote } = require('../src/components/threads/ThreadRecapNote') as typeof import('../src/components/threads/ThreadRecapNote');
  render(<ThreadRecapNote recap={{ revision: 'one', summary: 'The **gate** is `open`', owner: 'Lee', next: `See [the plan](${LINK})`, at: '2026-12-28T13:00:00Z' }} />);
  expect(screen.getByText('The gate is open')).toBeTruthy();
  expect(screen.getByText('Next · See the plan')).toBeTruthy();
});

test('each kind of row has a case, and the saved copy keeps every kind the chat draws', () => {
  const { TRANSCRIPT_ROW_KINDS, transcriptRowKind } = chat();
  expect(Object.keys(ROWS).sort()).toEqual([...TRANSCRIPT_ROW_KINDS].sort());
  for (const kind of TRANSCRIPT_ROW_KINDS) {
    const item = { ...base, isUser: false, ...ROWS[kind][0] } as Item;
    expect([kind, transcriptRowKind(item, kind !== 'hidden')]).toEqual([kind, kind]);
    expect([kind, !!saved().savedRow(item, kind !== 'hidden')]).toEqual([kind, ROWS[kind][1]]);
  }
  const { SAVED_ITEM_FIELDS } = require('../src/services/savedParts') as typeof import('../src/services/savedParts');
  expect(Object.entries(FIELDS).filter(([, use]) => use === 'saved').map(([name]) => name).sort()).toEqual([...SAVED_ITEM_FIELDS].sort());
});

test('the texts below hold every block and span they are named after', () => {
  const kinds = (nodes: MdInline[]): string[] => nodes.flatMap(node => [node.type, ...('children' in node ? kinds(node.children) : [])]);
  for (const [type, text] of Object.entries(BLOCKS)) expect(parseMarkdown(text).map(block => block.type)).toContain(type);
  for (const [type, text] of Object.entries(SPANS)) expect(parseMarkdown(text).flatMap(block => block.type === 'paragraph' ? kinds(block.children) : [])).toContain(type);
  for (const [type, text] of Object.entries(UNITS)) expect(chat().assistantRenderUnits(text).map(unit => unit.type)).toContain(type);
  expect(parseInline(LINK)).toBeTruthy();
});

/** An answer that proposes an alarm. The live chat has a button for it. */
const ALARM = '```pentacle-alarm\ndaily 07:35\n```';
const CASES: [string, string, Record<string, unknown>][] = [
  ...Object.entries({ ...BLOCKS, ...SPANS, ...UNITS }).map(([name, text]) => [`an answer with ${name}`, text, {}] as [string, string, Record<string, unknown>]),
  ['an answer with an alarm', ALARM, {}], ['an answer with an edit and more', `${UNITS.edit}\n\n${ALARM}\n\n${BLOCKS.table}`, {}],
  ...Object.entries(OWN).map(([name, { text, summary }]) => [`the person's ${name}`, text, { kind: 'USER', ...(summary && { summary }) }] as [string, string, Record<string, unknown>]),
];
/** Rows of a thread that has no agent's chat. */
const ENTRIES: Record<ThreadEntryPresentation, [Record<string, unknown>, boolean]> = {
  input: [{ summary: { text: 'Shelf first\nThen the chairs', revision: 1 }, text: LONG, opening_words: LONG }, true],
  reply: [{ subject_kind: 'direct_reply', entry_kind: 'direct_reply', author: 'Lee', text: BLOCKS.table, opening_words: BLOCKS.table }, true],
  activity: [{ subject_kind: 'report', entry_kind: 'report', text: 'Some activity', opening_words: 'Some activity' }, true],
};
const KINDS = Object.keys(ENTRIES) as ThreadEntryPresentation[];
/** The words a reader has to find for each case above. */
const TABLE = 'ShelfWhat stands thereLeftThe blue jarRightTwo chairs';
const SHOWN: Record<string, string> = {
  'an answer with heading': 'Plan for today', 'an answer with paragraph': 'Two words here.', 'an answer with list': '◦first step◦second step',
  'an answer with code_block': 'Run:shnpm test', 'an answer with table': TABLE, 'an answer with hr': 'AboveBelow', 'an answer with text': 'Plain words.',
  'an answer with strong': 'A strong word.', 'an answer with em': 'An odd word.', 'an answer with code': 'Call npm test now.', 'an answer with link': 'See the gate.',
  'an answer with break': 'One lineand the next', 'an answer with prose': 'The gate opens at <time>.', 'an answer with text-block': 'npm test',
  'an answer with an alarm': 'pentacle-alarmdaily 07:35Review alarm',
  'an answer with an edit and more': 'Edited src/gate.ts+2 -1+ const open = true;pentacle-alarmdaily 07:35Review alarm' + TABLE,
  'an answer with md-block': TABLE, 'an answer with edit': 'Edited src/gate.ts+2 -1+ const open = true;', 'an answer with command': 'npm testall green',
  "the person's words": 'Hello, **not** formatted, `as typed`', "the person's link": `See ${LINK} now`, "the person's time": 'The gate opens at <time>',
  "the person's code": 'Look:npm testThen tell me.', "the person's long code": 'npm test -- '.repeat(12) + 'last', "the person's long": LONG,
  "the person's long with points": '•Shelf first•Chairs at <time>', "the person's answer single": 'Deployhost_c',
  "the person's answer multiSelect": 'Toppings•Cheese•Mushrooms', "the person's answer multiQuestion": 'Hosthost_cPriorityNow',
  "the person's answer freeText": 'Use caseI need a machine\nthat can run tests.', "the person's answer optionWithNote": ['Deploy', 'hosta', 'Use the orchestrator.'].join(''),
  "the person's answer noteOnly": 'DecisionI need more context.',
};
const pagesOf = (kind: ThreadEntryPresentation) => [page(entry(thread, 'Done.', { happened_at: '2026-12-20T12:01:00Z' }), entry(thread, 'one', ENTRIES[kind][0]))];

async function openHome() {
  await reopened();
  const Screen = require('../app/(tabs)/assistant').default;
  render(<Screen />);
  await act(flush);
  return fromFile();
}

test.each(CASES)('%s looks the same from the saved file and live', async (name, text, over) => {
  app = await open([homeSession()], [saidAtHome(1, text, over), saidAtHome(2, 'Done.')]);
  const items = assembled(home);
  const first = await openHome();
  expect(wordsOf(first)).toEqual([SHOWN[name], 'Done.']);
  if (name !== "the person's words") readable(first);
  // Nothing in it answers a finger but what moves sideways.
  const { moves, answers } = reach();
  expect(answers).toEqual([]);
  expect(moves.length > 0).toBe(/code|text-block|md-block|table|alarm|edit and/.test(name) && name !== 'an answer with code');
  for (const button of screen.queryAllByText('Review alarm', { includeHiddenElements: true })) await step(() => fireEvent.press(button));
  expect(screen.queryByText('Alarms', { includeHiddenElements: true })).toBeNull();
  expect(first).toEqual(items.map(item => live(item)));
});

test('the times, the frames and the line below a summary stand where the live chat has them', async () => {
  const at = (minute: number, second = 0) => new Date(Date.parse('2026-12-28T13:00:00Z') + (minute * 60 + second) * 1000).toISOString();
  app = await open([homeSession()], [saidAtHome(1, 'One.', { timestamp: at(0) }), saidAtHome(2, 'Two.', { timestamp: at(0, 30), kind: 'USER' }),
    saidAtHome(3, LONG, { timestamp: at(1), kind: 'USER', summary: { text: 'Shelf first', revision: 1 } }), saidAtHome(4, 'Three.', { timestamp: at(3) })]);
  const { ChatMessageRow, hostChrome } = chat();
  const view = render(<>{assembled(home).map(item => <ChatMessageRow key={item.id} item={item} chrome={hostChrome('hosta', 'assistant_composite')} streamId={home} />)}</>);
  /** The words, and the shape of all that lies around them. */
  const placed = (tree: Tree | Tree[] | null) => {
    const found: string[] = [];
    const walk = (node: Tree | Tree[] | null, edge = '') => {
      if (!node) return;
      if (Array.isArray(node)) { node.forEach(child => walk(child, edge)); return; }
      if (typeof node === 'string') { found.push(`${edge}${node}`); return; }
      if (node.props.testID === 'unseen-words') return;
      if (node.props.runs) { found.push(edge + node.props.runs.map((run: { text: string }) => run.text).join('')); return; }
      // The frame of a native text belongs to the text.
      const own = node.children?.some(child => typeof child !== 'string' && child.props.runs) ? undefined : StyleSheet.flatten(node.props.style) as Record<string, unknown> | undefined;
      const next = ['alignSelf', 'alignItems', 'maxWidth', 'paddingHorizontal', 'paddingVertical', 'paddingTop', 'marginTop'].filter(key => own?.[key] && own[key] !== 'stretch').map(key => `${key}=${own![key]} `).join('');
      walk(node.children, edge + next);
    };
    walk(tree);
    return found;
  };
  const shown = placed(view.toJSON() as Tree[]);
  expect(shown.filter(line => /\d:\d\d\s?[AP]M$/.test(line))).toHaveLength(3);
  expect(shown.filter(line => line.endsWith('Summarized'))).toHaveLength(1);
  await openHome();
  expect(find(screen.toJSON() as Tree, 'saved-message').reverse().flatMap(row => placed(row))).toEqual(shown);
  expect(reach().answers).toEqual([]);
  expect(screen.queryAllByRole('button', { name: /Show/ })).toEqual([]);
});

test('the newest saved message keeps the room of the empty block and the empty text field that the live chat has below it', async () => {
  app = await open([homeSession()], [saidAtHome(1, 'One.')]);
  expect(await openHome()).toHaveLength(1);
  const { EMPTY_COMPOSER_HEIGHT, transcriptSpacing } = chat();
  const list = screen.UNSAFE_root.findAll(({ props }) => props.inverted && props.contentContainerStyle)[0].props;
  expect(list.ListHeaderComponent).toBeUndefined();
  expect((StyleSheet.flatten(list.contentContainerStyle) as { paddingTop: number }).paddingTop).toBe(transcriptSpacing.paddingTop + transcriptSpacing.gap + EMPTY_COMPOSER_HEIGHT);
});

// The films of build 90111: a quiet thread moved by the gap of the list when the live chat took over. The live chat has
// one block below its newest message, empty or not, and the gap of the list above it.
test('a block below the newest saved message stands in the room of the empty block, not under it', async () => {
  app = await open([homeSession()], [saidAtHome(1, 'One.')]);
  app.saved.holdParts('home', { below: { question: { count: 1, from: 'hosta:lead', source: 'Lead', title: 'Which colour?' } } });
  expect(await openHome()).toHaveLength(1);
  const { EMPTY_COMPOSER_HEIGHT, transcriptSpacing } = chat();
  const list = screen.UNSAFE_root.findAll(({ props }) => props.inverted && props.contentContainerStyle)[0].props;
  expect(list.ListHeaderComponent).toBeDefined();
  const { paddingTop, gap } = StyleSheet.flatten(list.contentContainerStyle) as { paddingTop: number; gap: number };
  expect([paddingTop, gap]).toEqual([transcriptSpacing.paddingTop + EMPTY_COMPOSER_HEIGHT, transcriptSpacing.gap]);
});

test.each(KINDS)('a thread entry shown as %s looks the same from the saved file and live', async kind => {
  const { threadEntryPresentation } = require('../src/services/threadLedger') as typeof import('../src/services/threadLedger');
  const pages = pagesOf(kind);
  expect(threadEntryPresentation(pages[0].entries[1] as never)).toBe(kind);
  app = await open([homeSession()], []);
  await app.listed([row(thread, { title: 'Record thread' })]);
  app.saved.hold(thread, { pages });
  await reopened();
  const items = chat().assembleChatRows({ ledger: { pages, messages: [] } as never }).filter(item => chat().transcriptRowKind(item) !== 'hidden');
  expect(items).toHaveLength(ENTRIES[kind][1] ? 2 : 1);
  const Screen = require('../app/(tabs)/threads').default;
  render(<Screen />);
  await act(flush);
  await step(() => fireEvent.press(screen.getByText('Record thread')));
  const first = fromFile();
  expect(first).toEqual(items.sort((a, b) => Date.parse(a.timestamp!) - Date.parse(b.timestamp!)).map(item => live(item, chat().hostChrome(''))));
});

const ASKED = '00000000-0000-4000-8000-000000000001';
const NOTICE = `[notification.answer]\nnotification_id=${ASKED}\nanswer=continue\nchoice=True\nby=operator`;
/** The answer to a question as the agent gets it. The live chat makes a line of activity of it. */
const NOTICES = {
  'alone': NOTICE, 'with its mark': `[pentacle-notice:notification-answer-${ASKED}]\n${NOTICE}`,
  'in the old form': JSON.stringify({ type: 'notification.answer', answer: { notification_id: ASKED, action_kind: 'answered', text: 'continue' } }),
};
async function openThread() {
  await reopened();
  const Screen = require('../app/(tabs)/threads').default;
  render(<Screen />);
  await act(flush);
  await step(() => fireEvent.press(screen.getByText('Agent thread')));
  return fromFile();
}
test.each(Object.entries(NOTICES))('the notice of an answer, %s, is never shown as it was sent', async (_name, text) => {
  const rows = (by: typeof said) => [by(1, 'Shall I go on?'), by(2, text, { kind: 'USER' }), by(4, text, { kind: 'USER', request_id: 'synthetic-request' }), by(5, 'Going on.')];
  app = await open([homeSession(), agent()], [...rows(saidAtHome), ...rows(said)]);
  for (const stream of [home, 'hosta:lead']) {
    const all = chat().assembleChatRows({ events: selectSessionDetail(app.stream.getPentacleStreamState() as never, stream, { includeDraft: false })!.transcriptItems });
    expect(all.map(item => item.text).join('\n')).not.toMatch(RAW);
    expect(assembled(stream).map(item => item.text)).toEqual(['Shall I go on?', 'Going on.']);
  }
  await app.listed([row(thread, { title: 'Agent thread' })]);
  app.saved.hold(thread, { chat: { stream_id: 'hosta:lead', generation: 'one' } });
  expect(wordsOf(await openHome())).toEqual(['Shall I go on?', 'Going on.']);
  await act(async () => { cleanup(); await flush(); });
  expect(wordsOf(await openThread())).toEqual(['Shall I go on?', 'Going on.']);
});

/** Puts messages into the file as an earlier version could have, without the way through the app. */
async function openFile(v: number, texts: { mine: boolean; text: string }[]) {
  const rows = texts.map(text => ({ ...text, at: '2026-12-28T13:00:00.000Z' }));
  app = await open([homeSession()], [saidAtHome(1, 'Done.')]);
  await app.listed([row(thread, { title: 'Agent thread' })]);
  app.turn('background');
  const file = JSON.parse(mockDisk.get(FILE)!.toString());
  app.end();
  mockDisk.set(FILE, Buffer.from(JSON.stringify({ ...file, v, home: { ...file.home, rows }, chats: [
    { thread, at: file.home.at, rows },
    { thread: threadId('c'), at: file.home.at, rows, chat: ['local:one', 'generation'] },
  ] })));
  phone.state = 'active';
  app = await open();
  const Screen = require('../app/(tabs)/assistant').default;
  render(<Screen />);
  await act(flush);
  return fromFile();
}
const RAW_ROWS = [{ mine: true, text: NOTICE }, { mine: true, text: NOTICES['with its mark'] }, { mine: false, text: 'word **Welcome' }, { mine: false, text: 'See [the gate](https://exa' }];
test('raw rows that got into the file would be seen by these tests', async () => {
  const rows = await openFile(3, RAW_ROWS);
  expect(rows).toHaveLength(RAW_ROWS.length);
  for (const shown of rows) expect(() => readable([shown])).toThrow();
});
test('upgrading from the snapshot without thread labels reloads Home and retains the separate thread', async () => {
  expect(await openFile(2, [{ mine: true, text: 'Older message' }])).toEqual([]);
  expect(app!.saved.home()).toBeUndefined();
  expect(app!.saved.chat(thread)?.rows[0].text).toBe('Older message');
  expect(app!.saved.chat(threadId('c'))).toBeUndefined();
  expect(app!.list.snapshot().saved?.rows.map(({ title }) => title)).toEqual(['Agent thread']);
});

test('messages saved by an earlier version are not shown, and its list is', async () => {
  expect(await openFile(1, RAW_ROWS)).toEqual([]);
  expect(app!.saved.home()).toBeUndefined();
  expect(app!.saved.chat(thread)).toBeUndefined();
  expect(app!.list.snapshot().saved?.rows.map(({ title }) => title)).toEqual(['Agent thread']);
  expect(mockDisk.get(FILE)!.toString()).not.toContain('word');
});

test('a message too long to be saved whole ends before the mark, link or table row that the end would cut', () => {
  const { rowShownText } = chat(), { savedRow, SAVED_TEXT } = saved();
  const shown = (text: string, mine: boolean) => rowShownText({ ...base, isUser: mine, ...ROWS[mine ? 'user' : 'assistant'][0], text } as Item);
  const texts = [...Object.values({ ...BLOCKS, ...SPANS }).map(text => [text, false] as const), ['1. first\n2. second', false] as const, ['__two words__ and _one_', false] as const,
    ...[OWN.code, OWN.link].map(({ text }) => [text, true] as const)];
  for (const [text, mine] of texts) for (let over = 0; over <= text.length; over++) {
    const room = SAVED_TEXT - text.length + over;
    const before = 'word '.repeat(Math.ceil(room / 5)).slice(-room + 2) + '\n\n';
    const whole = before + text + ' and more words'.repeat(20);
    const kept = savedRow({ ...base, isUser: mine, ...ROWS[mine ? 'user' : 'assistant'][0], text: whole } as Item)!.text;
    expect(kept.length).toBeLessThanOrEqual(SAVED_TEXT);
    expect(kept.length).toBeGreaterThan(before.length - 10);
    expect([text, over, shown(whole, mine).startsWith(shown(kept, mine))]).toEqual([text, over, true]);
  }
});
test('a message whose end is one long mark full of others keeps its beginning', () => {
  const { savedRow } = saved(), before = 'word '.repeat(1570);
  const { text } = savedRow({ ...base, isUser: false, ...ROWS.assistant[0], text: `${before}**${'a_'.repeat(60)}${'more words '.repeat(4)}**` } as Item)!;
  expect(before.startsWith(text)).toBe(true);
  expect(text.length).toBeGreaterThan(6_000);
});
test.each([
  ['code of the person', true, '```\n' + 'npm test\n'.repeat(1200) + '```'], ['code of an answer', false, '```sh\n' + 'npm test\n'.repeat(1200) + '```'],
  ['a table', false, '| Shelf | What |\n| --- | --- |\n' + '| Left | The `blue` jar |\n'.repeat(400)], ['a list', false, '- a **bold** step\n'.repeat(600)],
  ['an answer to a question', true, 'Answering your question:\n\nQ1 (Use case):\n' + 'I need a machine. '.repeat(500)],
])('the beginning of %s stays when it is too long', async (_name, mine, text) => {
  const { SAVED_TEXT } = saved();
  app = await open([homeSession()], [saidAtHome(1, text, mine ? { kind: 'USER' } : {}), saidAtHome(2, 'Done.')]);
  const [whole] = assembled(home).map(item => wordsOf([live(item)])[0]);
  await reopened();
  expect(app.saved.home()!.rows[0].text.length).toBeGreaterThan(SAVED_TEXT - 60);
  const rows = await openHome();
  readable(rows);
  expect(whole.startsWith(wordsOf(rows)[0])).toBe(true);
});
test('a long answer opens without the mark that its end would cut', async () => {
  app = await open([homeSession()], [saidAtHome(1, 'word '.repeat(1598) + '**Welcome to the library**'), saidAtHome(2, 'Done.')]);
  const rows = await openHome();
  readable(rows);
  expect(wordsOf(rows)).toEqual(['word '.repeat(1598).trim(), 'Done.']);
});

test('without a connection wide code and tables move under a finger, and nothing opens', async () => {
  const line = 'npm test -- ' + 'shelf '.repeat(20) + 'last';
  app = await open([homeSession()], [saidAtHome(1, '```\n' + line + '\n```', { kind: 'USER' }), saidAtHome(2, '```\n' + line + '\n```'),
    saidAtHome(3, `| Shelf | What |\n| --- | --- |\n| Left | ${line} |`), saidAtHome(4, UNITS.edit), saidAtHome(5, `See ${LINK} and [the gate](${LINK})`)]);
  const rows = await openHome();
  expect(rows).toHaveLength(5);
  const { moves: wide, answers } = reach();
  expect(wide).toHaveLength(3);
  for (const words of wide) expect(words).toContain('shelf last');
  expect(answers).toEqual([]);
});
