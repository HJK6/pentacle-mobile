import React from 'react';
import { StyleSheet } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import QuestionDeckCard from '../src/components/questions/QuestionDeckCard';
import { StillQuestionCard } from '../src/components/questions/QuestionCardStill';
import { StillQuestion } from '../src/components/questions/StillQuestion';
import { savedQuestionCard } from '../src/components/questions/savedQuestionCard';
import { selectQuestionDeck } from '../src/components/questions/questionSelectors';
import { questionCardStore } from '../src/components/questions/questionCardStore';
import { SAVED_TEXT } from '../src/services/savedThreads';
import { ASSISTANT_ID, baseState, durableQuestion, HOSTS_CONFIG, session, SESSION_B } from './questions/fixtures';
import { fixtureCard, notificationFor } from './questions/typedFixture';
import { delivery } from './questions/planFixture';
import secrets from './fixtures/secret_card_v1.json';
import planFixture from './fixtures/plan_fixtures_v1.json';

let mockState: any;
let mockActions: any = {};
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../src/services/chatOpenNavigation', () => ({ performChatOpenNavigation: jest.fn() }));
jest.mock('../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('../src/services/pentacleStream', () => ({
  ...jest.requireActual('../src/services/pentacleStream'),
  usePentacleStreamActions: () => mockActions,
  usePentacleStreamSelector: (selector: (state: any) => unknown) => selector(mockState),
  usePentacleStreamSelectorWhen: (_enabled: boolean, selector: (state: any) => unknown) => selector(mockState),
}));

const NAME = 'Merlin', hidden = { includeHiddenElements: true };
const ask = (id: string, question: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => {
  const row = durableQuestion(SESSION_B, id, over) as any;
  return { ...row, question: { ...row.question, ...question } };
};
const asked = (...notifications: unknown[]) => {
  mockState = baseState({ sessions: [session(ASSISTANT_ID, NAME), session(SESSION_B, 'Code review')], notifications, ...(inLane && { workLanes: lanes }) });
  return selectQuestionDeck(mockState);
};
const saved = (...notifications: unknown[]) => savedQuestionCard(asked(...notifications), mockState)!;

beforeEach(() => {
  (globalThis as any).__PENTACLE_EXPO_CONFIG__ = HOSTS_CONFIG;
  questionCardStore.reset();
  inLane = false;
  mockActions = {};
});
afterEach(() => { cleanup(); delete (globalThis as any).__PENTACLE_EXPO_CONFIG__; });

/** A lane whose lead asks: its icon stands in the heading instead of the machine's sign. */
const lanes = { lanes: [{ lane_id: 'sample', title: 'Test infrastructure', icon: 'flask', members: [], members_total: 0, lead: { stream_id: SESSION_B } }],
  counts: { open: 1, active: 1, paused: 0, blocked: 0 }, generated_at: '', truncated: false };
let inLane = false;

type Node = { type: string; props: Record<string, any>; children: (Node | string)[] | null };
const nodes = (tree: unknown): Node[] => (Array.isArray(tree) ? tree : [tree]).flatMap((node: any) =>
  node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : []);
const words = (node: Node) => (node.children ?? []).filter(child => typeof child === 'string').join('');
/** Every text and every empty field on the card with the look it has, from top to bottom. */
const texts = (tree: unknown) => nodes(tree).filter(node => node.type === 'Text' || node.type === 'TextInput')
  .map(node => ({ words: node.type === 'Text' ? words(node) : node.props.value, hint: node.props.placeholder, lines: node.props.numberOfLines, style: StyleSheet.flatten(node.props.style) }));
/** The drawings of the card: who asks, and the arrow of Next. */
const drawings = (tree: unknown) => JSON.stringify(nodes(tree).filter(node => node.type === 'RNSVGSvgView'));
const ROOM = /^(padding|margin|border.*Width$|gap$|min|max|height$|width$|flex|align|justify|overflow$)/;
/** Every box of the card with what decides its room, from top to bottom. A box that takes no room is left out. */
const boxes = (tree: unknown) => nodes(tree).filter(node => !node.type.startsWith('RNSVG')).flatMap(node => {
  // A scroll view is a box that cuts off, around the box of its content.
  const { contentContainerStyle: content, style } = node.props;
  return (content ? [[style, { overflow: 'hidden' }], content] : [style]).flatMap(one => {
    const room = Object.entries(StyleSheet.flatten(one) ?? {}).filter(([key, value]) => ROOM.test(key) && value !== 0).sort(([a], [b]) => a < b ? -1 : 1);
    return room.length ? [Object.fromEntries(room)] : [];
  });
});

const liveCard = (...notifications: unknown[]) => {
  asked(...notifications);
  const view = render(<QuestionDeckCard embedded />);
  // The newest question opens the card on its page; the first one is on top after a start.
  act(() => questionCardStore.setPageKey(selectQuestionDeck(mockState)[0].key));
  const tree = view.toJSON();
  view.unmount();
  return tree;
};
const stillCard = (...notifications: unknown[]) => {
  const view = render(<StillQuestion card={saved(...notifications)} />);
  const tree = view.toJSON();
  view.unmount();
  return tree;
};

const withOptions = () => ask('choice', { options: [{ label: 'Blue', value: 'blue', description: 'As it was. Takes one day. Costs 20 dollars.' }, { label: 'Green', value: 'green' }],
  allow_custom: true, snoozed_until: null },
  { body: 'Which colour? It is for the door. Both are in stock.' });
const inWords = () => ask('words', { options: [], response_mode: 'free_text' }, { body: 'What is the name of the shop?' });

const same = (still: unknown, live: unknown) => {
  expect(texts(still)).toEqual(texts(live));
  expect(boxes(still)).toEqual(boxes(live));
  expect(drawings(still)).toBe(drawings(live));
};
const shown = (tree: unknown) => texts(tree).map(text => text.words);

test('a question with options stands as the live card draws it', () => {
  const live = liveCard(withOptions());
  expect(shown(live)).toEqual(['QUESTION 1 / 1', 'Host B · Code review', '×', 'Which colour?', 'It is for the door. Both are in stock.',
    'Blue', 'As it was.', '·', 'Takes one day.', '·', 'Costs 20 dollars.', 'Green', 'Custom', 'Later', 'Skip', '1 unanswered']);
  same(stillCard(withOptions()), live);
});

test('a question answered in words stands as the live card draws it, with its empty fields', () => {
  const live = liveCard(inWords());
  expect(texts(live).map(text => text.hint).filter(Boolean)).toEqual(['Type your answer…', 'Notes…']);
  same(stillCard(inWords()), live);
});

test('the first of several questions has its count, its dots and Next', () => {
  const rows = [withOptions(), ask('second'), ask('third')];
  const live = liveCard(...rows);
  expect(shown(live)).toEqual(expect.arrayContaining(['QUESTION 1 / 3', 'Next']));
  same(stillCard(...rows), live);
});

test('a question from a lane has the mark of the lane', () => {
  const machine = drawings(liveCard(withOptions()));
  inLane = true;
  const live = liveCard(withOptions());
  expect(drawings(live)).not.toBe(machine);
  expect(saved(withOptions()).lane).toBe('flask');
  same(stillCard(withOptions()), live);
});

test('the saved words are the ones on the card', () => {
  expect(saved(withOptions(), ask('second'))).toEqual(expect.objectContaining({
    count: 2, from: SESSION_B, source: 'Host B · Code review', title: 'Which colour?', words: 'It is for the door. Both are in stock.',
  }));
  expect(saved(durableQuestion(ASSISTANT_ID, 'home')).source).toBe(NAME);
  expect(savedQuestionCard([], mockState)).toBeUndefined();
});

test.each([
  ['secret', () => notificationFor((secrets.cards as any[]).find(card => card.id === 'secret'))],
  ['secret this build cannot read', () => notificationFor({ ...fixtureCard('input'), title: 'Key of the shop', body: 'MARKER' }, { card: { ...fixtureCard('input').card, subkind: 'secret' } })],
  ['plan', () => delivery(planFixture.first)],
  ['typed card with a picture', () => notificationFor({ ...fixtureCard('routine'), body: 'MARKER' })],
  ['typed card with choices that are pictures', () => notificationFor({ ...fixtureCard('decision-pictures'), body: 'MARKER' })],
  ['review', () => notificationFor({ ...fixtureCard('review'), body: 'MARKER' })],
  ['typed card with a field for a code', () => notificationFor({ ...fixtureCard('action-code'), body: 'MARKER' })],
])('a %s card keeps its title only', (_name, question) => {
  const entries = asked(question());
  const [entry] = entries;
  const card = savedQuestionCard(entries, mockState)!;
  expect(card.titleOnly).toBe(true);
  expect(card.title).toBe(entry.question.header || entry.question.prompt);
  expect(card.words).toBeUndefined();
  expect(card.options).toBeUndefined();
  expect(card.typed).toBeUndefined();
  expect(JSON.stringify(card)).not.toContain('MARKER');
  const view = render(<StillQuestion card={card} />);
  expect(texts(view.toJSON()).map(text => text.words)).toContain(card.title);
});

// The words of such a card are its body. With a header it has a title of its own, and only that is kept.
test('a card for a code without a header keeps none of its words', () => {
  const [entry] = asked(notificationFor({ ...fixtureCard('input'), body: 'MARKER' }, { card: { ...fixtureCard('input').card, input: { type: 'code' } } }));
  expect(entry.question.prompt).toContain('MARKER');
  const card = savedQuestionCard([{ ...entry, question: { ...entry.question, header: undefined } }], mockState)!;
  expect(card.titleOnly).toBe(true);
  expect(card.title).toBeUndefined();
  expect(JSON.stringify(card)).not.toContain('MARKER');
});

test('the picture of a card that keeps its title only can be lower than the live card: its heading is the same, its body and footer are not there', () => {
  const routine = () => notificationFor(fixtureCard('routine'));
  const live = texts(liveCard(routine())), still = texts(stillCard(routine()));
  // Kind, source, × and title.
  expect(still).toEqual(live.slice(0, 4));
  expect(live.length).toBeGreaterThan(4);
});

const KEY = 'password: hunter2hunter2';
test.each([
  ['the description of a choice', { options: [{ label: 'Blue', value: 'b' }, { label: 'Green', value: 'g', description: KEY }] }, {}],
  ['a choice', { options: [{ label: KEY, value: 'b' }] }, {}],
  ['the text', {}, { body: `Which colour? ${KEY}` }],
  ['a name and a value in two lines', { options: [{ label: 'PIN', value: 'b', description: '482193' }] }, {}],
])('a secret in %s leaves the title only', (_name, question, over) => {
  const card = saved(ask('leak', question, { body: 'Which colour?', ...over }));
  expect(card).toEqual({ count: 1, from: SESSION_B, source: 'Host B · Code review', title: 'Which colour?', titleOnly: true });
});

test('a secret in the title or the source leaves it out', () => {
  expect(saved(ask('leak', {}, { body: KEY }))).toEqual({ count: 1, from: SESSION_B, source: 'Host B · Code review', titleOnly: true });
  const [entry] = asked(withOptions());
  expect(savedQuestionCard([{ ...entry, sessionTitle: KEY }], mockState)!.source).toBe('');
});

test('every kept text has the limit of a message', () => {
  const long = 'x '.repeat(SAVED_TEXT);
  const card = saved(ask('long', { options: [{ label: long, value: 'b', description: long }] }, { body: `${long}? ${long}` }));
  for (const text of [card.title, card.words, card.options![0].label, card.options![0].description]) expect(text).toHaveLength(SAVED_TEXT);
});

test('what was chosen and typed on the live card is not in the picture', () => {
  asked(withOptions());
  const before = JSON.stringify(saved(withOptions()));
  const view = render(<QuestionDeckCard embedded />);
  fireEvent.press(screen.getByTestId('questions-option-1'));
  fireEvent.changeText(screen.getByTestId('questions-note'), 'MARKER');
  view.unmount();
  expect(JSON.stringify(savedQuestionCard(selectQuestionDeck(mockState), mockState))).toBe(before);
});

test('a locked question is not a card', () => {
  const [first, second] = asked(withOptions(), ask('second'));
  expect(savedQuestionCard([{ ...first, locked: true }], mockState)).toBeUndefined();
  const card = savedQuestionCard([{ ...first, locked: true }, second], mockState)!;
  expect(card).toEqual(expect.objectContaining({ count: 1, title: 'Prompt for second?' }));
  expect(JSON.stringify(card)).not.toContain('colour');
});

test('nothing of another question, of an answer or of the action is kept', () => {
  const [first, second] = asked(withOptions(), ask('second', { options: [{ label: 'MARKER', value: 'MARKER' }] }, { title: 'MARKER', body: 'MARKER' }));
  const answered = { ...second, question: Object.assign({}, second.question, { answer: { text: 'MARKER' }, header: 'MARKER' }) };
  const card = savedQuestionCard([{ ...first, question: Object.assign({}, first.question, { answer: { text: 'MARKER' } }) } as typeof first, answered as typeof second], mockState)!;
  const json = JSON.stringify(card);
  expect(card.count).toBe(2);
  expect(json).not.toContain('MARKER');
  expect(json).not.toContain('q-choice');
  expect(json).not.toContain(first.action.id);
});

test.each([['with options', withOptions], ['answered in words', inWords]])('nothing on the saved card %s answers a press or a screen reader', (_name, question) => {
  render(<StillQuestionCard card={saved(question())} />);
  const root = screen.getByTestId('saved-question-card', hidden);
  expect(root.props.pointerEvents).toBe('none');
  expect(root.props.accessibilityElementsHidden).toBe(true);
  expect(root.props.importantForAccessibility).toBe('no-hide-descendants');
  expect(screen.queryByTestId('saved-question-card')).toBeNull();
  for (const node of nodes(screen.toJSON())) {
    expect(Object.entries(node.props).filter(([key, value]) => typeof value === 'function' && /^on|Responder/.test(key)).map(([key]) => key)).toEqual([]);
    if (node.type === 'TextInput') expect(node.props.editable).toBe(false);
  }
});

// A typed card whose body is words and numbers stands in the picture as the live card draws it. The films of build
// 90111 showed such a card with its title only, so it grew when the live chat took over.
const TYPED = ['spend', 'send', 'limit', 'permission', 'decision', 'action', 'input', 'check'] as const;
const typedNote = (id: string, over: Record<string, unknown> = {}) => notificationFor({ ...fixtureCard(id), ...over });

test.each(TYPED)('a %s card stands as the live card draws it', id => {
  same(stillCard(typedNote(id)), liveCard(typedNote(id)));
});

test('the first of several typed cards has its dots and its place among them', () => {
  same(stillCard(typedNote('decision'), ask('second')), liveCard(typedNote('decision'), ask('second')));
});

test.each(TYPED)('a %s card keeps words and numbers only: no value of a choice, no address, no picture, nothing of its answer', id => {
  const fixture = fixtureCard(id);
  const card = saved(typedNote(id));
  expect(card.titleOnly).toBeUndefined();
  const typed = card.typed!;
  expect(Object.keys(typed).filter(key => !['prompt', 'header', 'multi', 'deadline', 'recommended', 'blocks', 'after', 'input', 'options'].includes(key))).toEqual([]);
  for (const option of typed.options) expect(Object.keys(option).filter(key => !['label', 'description', 'group', 'chip', 'entry'].includes(key))).toEqual([]);
  if (typed.recommended !== undefined) expect(typed.options[typed.recommended].label).toBe(fixture.options.find((option: any) => option.value === fixture.card.recommended).label);
  const json = JSON.stringify(card);
  expect(json).not.toMatch(/"(url|blob|sha|image|answer|action|notification_id|question_id|v)":/);
  for (const block of [...fixture.card.blocks ?? [], ...fixture.card.blocks_after ?? []]) if (block.type === 'link') expect(json).not.toContain(block.url);
});

test.each([
  ['a block', (fixture: any) => ({ card: { ...fixture.card, blocks: [...fixture.card.blocks ?? [], { type: 'text', text: KEY }] } })],
  ['a block under the choices', (fixture: any) => ({ card: { ...fixture.card, blocks_after: [{ type: 'text', text: KEY }] } })],
  ['a choice', (fixture: any) => ({ options: [...fixture.options.slice(0, 1).map((option: any) => ({ ...option, description: KEY })), ...fixture.options.slice(1)] })],
  ['a name and a value in two rows', (fixture: any) => ({ card: { ...fixture.card, blocks: [{ type: 'facts', rows: [{ label: 'PIN', value: '482193' }] }] } })],
  ['a password and its value in two fields', (fixture: any) => ({ card: { ...fixture.card, blocks: [{ type: 'facts', rows: [{ label: 'Password', value: 'hunter2' }] }] } })],
  ['a text under its label', (fixture: any) => ({ card: { ...fixture.card, blocks: [{ type: 'text', label: 'Password', text: 'hunter2' }] } })],
])('a secret in %s of a typed card leaves the title only', (_name, change) => {
  const fixture = fixtureCard('decision');
  const card = saved(typedNote('decision', change(fixture)));
  expect(card.titleOnly).toBe(true);
  expect(card.typed).toBeUndefined();
  expect(JSON.stringify(card)).not.toMatch(/hunter2|482193/);
});

test('what was chosen and typed on a live typed card is not in the picture', () => {
  asked(typedNote('decision'));
  const before = JSON.stringify(saved(typedNote('decision')));
  const view = render(<QuestionDeckCard embedded />);
  fireEvent.press(screen.getByTestId('questions-option-1'));
  fireEvent.changeText(screen.getByTestId('questions-own'), 'MARKER');
  view.unmount();
  expect(JSON.stringify(savedQuestionCard(selectQuestionDeck(mockState), mockState))).toBe(before);
});

// The body and the footer are those of the live card. Every way out of them is closed.
test.each(TYPED)('nothing on a saved %s card answers a touch or a screen reader, and nothing on it can be changed', id => {
  const sent = jest.fn();
  mockActions = new Proxy({}, { get: () => sent });
  const store = JSON.stringify(questionCardStore.getSnapshot?.() ?? null);
  render(<StillQuestion card={saved(typedNote(id))} />);
  const root = screen.getByTestId('saved-question-card', hidden);
  expect(root.props.pointerEvents).toBe('none');
  expect(root.props.accessibilityElementsHidden).toBe(true);
  expect(root.props.importantForAccessibility).toBe('no-hide-descendants');
  expect(screen.queryByTestId('saved-question-card')).toBeNull();
  const before = JSON.stringify(screen.toJSON());
  const inside = screen.UNSAFE_getAllByProps({}).filter(node => typeof node.type === 'string');
  expect(inside.length).toBeGreaterThan(10);
  for (const node of inside) {
    fireEvent.press(node);
    if ((node.type as unknown) === 'TextInput') fireEvent.changeText(node, 'MARKER');
  }
  expect(JSON.stringify(screen.toJSON())).toBe(before);
  expect(before).not.toContain('MARKER');
  expect(sent).not.toHaveBeenCalled();
  expect(JSON.stringify(questionCardStore.getSnapshot?.() ?? null)).toBe(store);
});
