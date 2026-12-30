// On opening a chat every message looks as it will in the live chat. Each kind is drawn once from the saved file and once by
// the live row, and both have to show the same words in the same look. The kinds come from the code: a row kind without a
// case fails here, and a new block, span, field or thread entry without a case fails in the type check.
import { entry, home, homeSession, mockDisk, mockKeychain, envelope, open, page, phone, row, saidAtHome, threadId, TOKEN } from './helpers/savedThreadsPhone';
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

/** What a reader sees: runs of characters with one look, without spaces. */
function drawn(tree: Tree | Tree[] | null): string[] {
  const runs: [string, string][] = [];
  const add = (text: string, style: Record<string, unknown>) => {
    const look = [style.fontFamily, style.fontSize, style.color, style.backgroundColor, style.underline ? 'underline' : '', style.italic ? 'italic' : ''].map(value => value ?? '').join(' ');
    const words = text.replace(/\s/g, '');
    if (!words) return;
    if (runs.at(-1)?.[1] === look) runs.at(-1)![0] += words; else runs.push([words, look]);
  };
  const walk = (node: Tree | Tree[] | null, inherited: Record<string, unknown>) => {
    if (!node) return;
    if (Array.isArray(node)) { node.forEach(child => walk(child, inherited)); return; }
    if (typeof node === 'string') { add(node, inherited); return; }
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
  const body = find(view.toJSON() as Tree, `${item.isUser ? 'message-bubble' : 'message-card'}-${item.id}`);
  expect(body).toHaveLength(1);
  return drawn(body[0]);
}
/** The words of the saved rows, oldest first, without the time below each. */
const fromFile = () => find(screen.toJSON() as Tree, 'saved-message').reverse().map(row => drawn((row as Exclude<Tree, string>).children!.slice(0, -1)));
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
  text: 'saved', summary: 'saved', timestamp: 'saved', isUser: 'saved',
  // Decide whether a row is saved at all.
  displayRule: 'filter', tone: 'filter', laneUpdate: 'filter', notificationId: 'filter', replyToQuestionId: 'filter', sendState: 'filter', pending: 'filter',
  queuedWhileWorking: 'filter', id: 'filter', optimisticId: 'filter', correlatedDaemonSeq: 'filter',
  // Stand beside the words and come with the live chat: pictures, cards, captions, labels, marks.
  attachments: 'beside', dashboardLink: 'beside', voice: 'beside', voiceAnswersStatus: 'beside', receiptCaption: 'beside', inputResult: 'beside', threadOrigin: 'beside',
  duty: 'beside', assistantPublication: 'beside', laneId: 'beside', timestampLabel: 'beside', label: 'beside', replyToMessageId: 'beside',
  // Draw nothing in a row that is saved.
  provider: 'none', source: 'none', kind: 'none', eventCase: 'none', disclosure: 'none', eventKey: 'none', daemonSeq: 'none', messageId: 'none', publishKind: 'none',
} satisfies Record<keyof Item, 'saved' | 'filter' | 'beside' | 'none'>;

const base = { id: '7', label: '', provider: 'codex', source: '', timestampLabel: '', eventCase: '', text: 'Some words' };
/** One row of each kind the chat draws, and whether its words are saved. */
const ROWS: Record<TranscriptRowKind, [Partial<Item>, boolean]> = {
  hidden: [{ kind: 'SYSTEM', tone: 'system', displayRule: 'activity:turn-summary' } as Partial<Item>, false],
  user: [{ kind: 'USER', tone: 'user', isUser: true, displayRule: 'bubble:user' }, true],
  assistant: [{ kind: 'ASSIST_TEXT', tone: 'assistant', displayRule: 'bubble:assistant' }, true],
  'lane-update': [{ kind: 'ASSIST_TEXT', tone: 'assistant', displayRule: 'bubble:assistant',
    laneUpdate: { update_id: 'one', lane_id: 'lane', kind: 'lane_started', summary: 'Some words' } as Item['laneUpdate'] }, false],
  agent: [{ kind: 'ASSIST_TEXT', tone: 'agent', displayRule: 'bubble:assistant' } as Partial<Item>, false],
  divider: [{ kind: 'SYSTEM', tone: 'system', displayRule: 'terminal:divider' } as Partial<Item>, false],
  'turn-summary': [{ kind: 'SYSTEM', tone: 'system', displayRule: 'activity:turn-summary' } as Partial<Item>, false],
  compacted: [{ kind: 'SYSTEM', tone: 'system', displayRule: 'system:compacted' } as Partial<Item>, false],
  'tool-preview': [{ kind: 'TOOL_RESULT', tone: 'tool', displayRule: 'activity:tool-output', disclosure: { mode: 'collapsed-preview' } as Item['disclosure'] } as Partial<Item>, false],
  'tool-result': [{ kind: 'TOOL_RESULT', tone: 'tool', displayRule: 'activity:tool-output' } as Partial<Item>, false],
  'code-row': [{ kind: 'ASSIST_TEXT', tone: 'tool', displayRule: 'activity:code-block' } as Partial<Item>, false],
  'tool-batch': [{ kind: 'TOOL_CALL', tone: 'tool', displayRule: 'activity:tool-batch' } as Partial<Item>, false],
  'tool-card': [{ kind: 'TOOL_CALL', tone: 'tool', displayRule: 'activity:command', provider: 'claude', text: 'Bash(npm test)' } as Partial<Item>, false],
  activity: [{ kind: 'SYSTEM', tone: 'system', displayRule: 'activity:system' } as Partial<Item>, false],
};

test('the recap of a quiet thread shows no Markdown signs', () => {
  const { ThreadRecapNote } = require('../src/components/threads/ThreadRecapNote') as typeof import('../src/components/threads/ThreadRecapNote');
  render(<ThreadRecapNote recap={{ revision: 'one', summary: 'The **gate** is `open`', owner: 'Lee', next: `See [the plan](${LINK})`, at: '2026-12-28T13:00:00Z' }} />);
  expect(screen.getByText('The gate is open')).toBeTruthy();
  expect(screen.getByText('Next · See the plan')).toBeTruthy();
});

test('each kind of row has a case, and the saved copy keeps the words of messages only', () => {
  const { TRANSCRIPT_ROW_KINDS, transcriptRowKind } = chat();
  expect(Object.keys(ROWS).sort()).toEqual([...TRANSCRIPT_ROW_KINDS].sort());
  for (const kind of TRANSCRIPT_ROW_KINDS) {
    const item = { ...base, isUser: false, ...ROWS[kind][0] } as Item;
    expect([kind, transcriptRowKind(item, kind !== 'hidden')]).toEqual([kind, kind]);
    expect([kind, !!saved().savedRow(item)]).toEqual([kind, ROWS[kind][1]]);
  }
  expect(Object.keys(FIELDS).length).toBeGreaterThan(0);
});

test('the texts below hold every block and span they are named after', () => {
  const kinds = (nodes: MdInline[]): string[] => nodes.flatMap(node => [node.type, ...('children' in node ? kinds(node.children) : [])]);
  for (const [type, text] of Object.entries(BLOCKS)) expect(parseMarkdown(text).map(block => block.type)).toContain(type);
  for (const [type, text] of Object.entries(SPANS)) expect(parseMarkdown(text).flatMap(block => block.type === 'paragraph' ? kinds(block.children) : [])).toContain(type);
  for (const [type, text] of Object.entries(UNITS)) expect(chat().assistantRenderUnits(text).map(unit => unit.type)).toContain(type);
  expect(parseInline(LINK)).toBeTruthy();
});

const CASES: [string, string, Record<string, unknown>][] = [
  ...Object.entries({ ...BLOCKS, ...SPANS, ...UNITS }).map(([name, text]) => [`an answer with ${name}`, text, {}] as [string, string, Record<string, unknown>]),
  ...Object.entries(OWN).map(([name, { text, summary }]) => [`the person's ${name}`, text, { kind: 'USER', ...(summary && { summary }) }] as [string, string, Record<string, unknown>]),
];
/** Rows of a thread that has no agent's chat. */
const ENTRIES: Record<ThreadEntryPresentation, [Record<string, unknown>, boolean]> = {
  input: [{ summary: { text: 'Shelf first\nThen the chairs', revision: 1 }, text: LONG, opening_words: LONG }, true],
  reply: [{ subject_kind: 'direct_reply', entry_kind: 'direct_reply', author: 'Lee', text: BLOCKS.table, opening_words: BLOCKS.table }, true],
  activity: [{ subject_kind: 'report', entry_kind: 'report', text: 'Some activity', opening_words: 'Some activity' }, false],
};
const KINDS = Object.keys(ENTRIES) as ThreadEntryPresentation[];
const pagesOf = (kind: ThreadEntryPresentation) => [page(entry(thread, 'Done.', { happened_at: '2026-12-20T12:01:00Z' }), entry(thread, 'one', ENTRIES[kind][0]))];

test.each(CASES)('%s looks the same from the saved file and live', async (_name, text, over) => {
  app = await open([homeSession()], [saidAtHome(1, text, over), saidAtHome(2, 'Done.')]);
  const items = selectSessionDetail(app.stream.getPentacleStreamState() as never, home, { includeDraft: false })!.transcriptItems;
  await reopened();
  const Screen = require('../app/(tabs)/assistant').default;
  render(<Screen />);
  await act(flush);
  const first = fromFile(), now = items.map(item => live(item));
  expect(now.map(words => words.length > 0)).toEqual([true, true]);
  expect(first).toEqual(now);
});

test.each(KINDS)('a thread entry shown as %s looks the same from the saved file and live', async kind => {
  const { threadEntryPresentation } = require('../src/services/threadLedger') as typeof import('../src/services/threadLedger');
  const pages = pagesOf(kind);
  expect(threadEntryPresentation(pages[0].entries[1] as never)).toBe(kind);
  app = await open([homeSession()], []);
  await app.listed([row(thread, { title: 'Record thread' })]);
  app.saved.hold(thread, { pages });
  await reopened();
  const items = chat().assembleChatRows({ ledger: { pages, messages: [] } as never }).filter(item => ['user', 'assistant'].includes(chat().transcriptRowKind(item)));
  expect(items).toHaveLength(ENTRIES[kind][1] ? 2 : 1);
  const Screen = require('../app/(tabs)/threads').default;
  render(<Screen />);
  await act(flush);
  await step(() => fireEvent.press(screen.getByText('Record thread')));
  const first = fromFile();
  expect(first).toEqual(items.sort((a, b) => Date.parse(a.timestamp!) - Date.parse(b.timestamp!)).map(item => live(item, chat().hostChrome(''))));
});
