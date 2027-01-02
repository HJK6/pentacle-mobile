// The world of the guard holds what it says: every part stands on the live screens, made by events, pages and answers of
// the service alone, and each answer of a cold start finds the app waiting for it.
import React from 'react';
import { act, cleanup, screen, within } from '@testing-library/react-native/pure';
import { flush } from './helpers/outboxTransport';
import { onDisk, phone } from './helpers/savedThreadsPhone';
import { coldStart, everyPartWorld, firstRun, nameOf, NOT_FROM_EVENTS, settle, type App, type Part, type Variant } from './helpers/everyPartWorld';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import type { TranscriptRowKind } from '../src/components/chat/Chat';

jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
// Its endless animation never ends here.
jest.mock('../src/components/ArcaneAtoms', () => ({ ...jest.requireActual('../src/components/ArcaneAtoms'), Spinner: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
const mockNavigation = { getState: () => undefined, goBack: () => undefined };
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => mockNavigation }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());

const chat = () => require('../src/components/chat/Chat') as typeof import('../src/components/chat/Chat');
const original = global.WebSocket;
let app: App | undefined;

// Each test starts the app with every part of a chat, some of them several times.
jest.setTimeout(60_000);
beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-28T14:05:00Z'), doNotFake: ['setImmediate', 'clearImmediate'] });
  jest.doMock('react', () => React);
});
afterEach(async () => {
  await act(async () => { cleanup(); await flush(); });
  app?.end(); app = undefined;
  jest.useRealTimers(); global.WebSocket = original;
});

/** A chat in its settled live form, after the run that saved it. */
async function live(part: Part, variant: Variant = 'question') {
  const world = everyPartWorld(variant);
  await firstRun(world, [part]);
  const cold = await coldStart(world, part);
  app = cold.app;
  for (const { give } of cold.answers) await give();
  await settle();
  expect(screen.queryByTestId('saved-chat')).toBeNull();
  return world;
}
const at = (id: string) => within(screen.getByTestId(`transcript-row-${id}`));
type Shown = ReturnType<typeof screen.toJSON> | string;
/** All words on the screen. */
const textOf = (shown: Shown): string => !shown ? '' : typeof shown === 'string' ? shown : Array.isArray(shown) ? shown.map(textOf).join('\n') : (shown.children ?? []).map(textOf).join('\n');
/** The rows of the live list by their kind. Each one is on the screen, too. */
function kinds() {
  const ids: Partial<Record<TranscriptRowKind, string[]>> = {};
  for (const item of [...screen.getByTestId('transcript-list').props.data as PentacleTranscriptItem[]].reverse()) {
    (ids[chat().transcriptRowKind(item)] ??= []).push(item.id);
    expect(screen.getByTestId(`transcript-row-${item.id}`)).toBeTruthy();
  }
  return ids;
}

test('the chat of an agent has a row of every kind that the service can make, each in its own form', async () => {
  const world = await live('a');
  expect(kinds()).toEqual(world.parts.a.rowsByKind);
  // The list of kinds is the app's. The front desk has the lane update, and a hidden row is none.
  expect([...Object.keys(world.parts.a.rowsByKind), ...Object.keys(NOT_FROM_EVENTS), 'lane-update', 'hidden'].sort()).toEqual([...chat().TRANSCRIPT_ROW_KINDS].sort());
  const row = (kind: TranscriptRowKind) => at(world.parts.a.rowsByKind[kind]![0]);
  expect(row('user').getByTestId('message-bubble-1')).toBeTruthy();
  expect(row('agent').getByTestId('agent-message-row-2')).toBeTruthy();
  expect(row('assistant').getByTestId('message-card-3')).toBeTruthy();
  expect(row('turn-summary').getByTestId('turn-summary-divider-row')).toBeTruthy();
  expect(row('divider').getByTestId('terminal-divider-row')).toBeTruthy();
  for (const [kind, words] of [['activity', 'Weighing two hinges'], ['tool-preview', 'npm run measure'], ['tool-result', 'Width is 92 cm'],
    ['tool-batch', 'Ran 3 shell commands'], ['tool-card', 'npm run saw'], ['compacted', 'Context compacted']] as const) expect(row(kind).getByText(words)).toBeTruthy();
});

test('the kinds that no event makes are named, and the event that comes nearest makes another kind', () => {
  expect(Object.keys(NOT_FROM_EVENTS)).toEqual(['code-row']);
  const { interpretPentacleEvent } = require('pentacle-chat-core') as typeof import('pentacle-chat-core');
  const event = { ...everyPartWorld().events.lead[0], kind: 'TOOL_RESULT', text: 'const door = 1', raw: { source: 'structured', tool_name: 'Read' } };
  const read = interpretPentacleEvent(event as never);
  expect(read.displayRule).toBe('activity:code-block');
  expect(chat().transcriptRowKind({ ...read, kind: 'TOOL_RESULT', isUser: false } as never)).toBe('tool-result');
});

test('the front desk has a lane update, a message of a helper, a message that is only a photo, a Design link, an open question and an answered one', async () => {
  const world = await live('home');
  expect(kinds()).toEqual(world.parts.home.rowsByKind);
  expect(at('3').getByTestId(/^lane-update-card-lane-update:wl-/)).toBeTruthy();
  expect(at('3').getByText('MILESTONE')).toBeTruthy();
  expect(at('4').getByTestId('agent-message-row-4')).toBeTruthy();
  expect(at(world.at.photo).getByTestId('message-image-0')).toBeTruthy();
  expect(at(world.at.photo).queryByTestId('message-bubble-5')).toBeNull();
  expect(at(world.at.preview).getByTestId('design-link-preview')).toBeTruthy();
  expect(at(world.at.answeredRow).getByLabelText(/^Answer sent, .*Which lamp for the hall, Glass$/)).toBeTruthy();
  const card = within(screen.getByTestId('question-deck-card'));
  for (const words of ['Pick one for the front.', 'Red', 'Blue']) expect(card.getByText(words)).toBeTruthy();
  expect(screen.getByTestId('latest-threads')).toBeTruthy();
});

test('the record has an input, a reply and an activity row', async () => {
  const world = await live('b');
  expect(kinds()).toEqual(world.parts.b.rowsByKind);
  for (const words of world.parts.b.words) expect(screen.getByText(words)).toBeTruthy();
});

test('the lines, the filing card and the overdue note stand at their messages in the chat of the agent, with the open question below', async () => {
  const { at: place } = await live('a');
  for (const [id, label, title] of [[place.objective, 'Objective set', 'A door that closes'], [place.check, 'Met', 'The frame is square'], [place.decision, 'Decision', 'Green on both sides']]) {
    expect(at(id).getByText(label)).toBeTruthy();
    expect(at(id).getByText(title)).toBeTruthy();
  }
  expect(at(place.filing).getByText('Spec created')).toBeTruthy();
  expect(at(place.filing).getByText('Spec of the door')).toBeTruthy();
  expect(at(place.overdueRow).getByTestId(`check-in-${place.overdueRow}`)).toBeTruthy();
  expect(screen.getAllByText('Overdue')).toHaveLength(1);
  expect(within(screen.getByTestId('question-deck-card')).getByText('Pick one for the front.')).toBeTruthy();
  expect(screen.queryByTestId('thread-recap')).toBeNull();
});

test('without an open question the chat of the agent has its quiet recap', async () => {
  const world = await live('a', 'recap');
  expect(kinds()).toEqual(world.parts.a.rowsByKind);
  const note = within(screen.getByTestId('thread-recap'));
  expect(note.getByText('The door is ready to hang')).toBeTruthy();
  expect(note.getByText('Next · Order the handle')).toBeTruthy();
  expect(screen.queryByTestId('question-deck-card')).toBeNull();
});

test('the words named for each chat are on its live screen', async () => {
  for (const [part, variant] of [['home', 'question'], ['a', 'question'], ['a', 'recap'], ['b', 'question']] as const) {
    const world = await live(part, variant);
    const shown = textOf(screen.toJSON());
    expect([part, variant, world.parts[part].words.filter(words => !shown.includes(words))]).toEqual([part, variant, []]);
    await act(async () => { cleanup(); await flush(); });
    app!.end(); app = undefined;
  }
});

test('the first run saves all three chats, and a cold start shows the saved copy before the service is there', async () => {
  const world = everyPartWorld();
  await firstRun(world);
  for (const words of ['The roof is closed', 'The door is painted green', 'The shed has a floor']) expect(onDisk()).toContain(words);
  expect(phone.state).toBe('active');
  for (const part of ['home', 'a', 'b'] as const) {
    const cold = await coldStart(world, part, view => <React.Profiler id="around" onRender={() => undefined}>{view}</React.Profiler>);
    app = cold.app;
    expect(screen.getByTestId('saved-chat')).toBeTruthy();
    expect(app.socket.sent).toEqual([]);
    expect(app.stream.getPentacleStreamState().sessions).toEqual([]);
    await act(async () => { cleanup(); await flush(); });
    app.end(); app = undefined;
  }
});

/** What the app sends and a chat needs no answer to. */
const UNANSWERED = ['hello', 'specs.capabilities', 'asset.list', 'ping'];

test.each([['home', 'question'], ['a', 'question'], ['a', 'recap'], ['b', 'question']] as const)('%s with its %s: each answer finds the app waiting, in the order in which the app asks', async (part, variant) => {
  const world = everyPartWorld(variant);
  await firstRun(world);
  const cold = await coldStart(world, part);
  app = cold.app;
  // An answer that the app does not wait for would throw.
  for (const { give } of cold.answers) await give();
  await settle();
  const { sent } = app.socket;
  expect([...new Set(sent.filter(frame => !nameOf(frame)).map(({ type }) => type as string))].filter(type => !UNANSWERED.includes(type))).toEqual([]);
  // The front desk's own list of questions is read on every connection. A thread reads another one.
  const asked = new Set(sent.filter(({ type, request_id }) => part === 'home' || type !== 'prompt.list' || !String(request_id).startsWith('prompt-list-')).map(nameOf).filter(Boolean));
  expect([...asked]).toEqual(cold.answers.map(({ name }) => name).filter(name => !['greeting', 'sessions'].includes(name)));
});
