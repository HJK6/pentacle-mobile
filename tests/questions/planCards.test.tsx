import React from 'react';
import { answerIds } from './fixtures';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { renderHook, within } from '@testing-library/react-native';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { QUESTION_SKIP_TEXT, QUESTION_SNOOZE_PRESETS } from 'pentacle-chat-core';
import QuestionDeckCard from '../../src/components/questions/QuestionDeckCard';
import QuestionsScreen from '../../src/components/questions/QuestionsScreen';
import { withPlanFrame } from '../../src/components/questions/typed/PlanFrame';
import { createQuestionCardStore } from '../../src/components/questions/questionCardStore';
import { selectQuestionDeck, threadQuestionEntry } from '../../src/components/questions/questionSelectors';
import { submitDeckAnswers } from '../../src/components/questions/submitDeckAnswers';
import { decodeOpenThreadQuestions, matchesThreadQuestion } from '../../src/services/threadStatusContext';
import { outboxStore } from '../../src/services/outboxStore';
import { verifiedPlan } from '../../src/services/questionPlan';
import { useVoiceAnswers } from '../../src/components/questions/voice/useVoiceAnswers';
import { installVoiceAnswersCarrier, resetVoiceAnswersForTests } from '../../src/components/questions/voice/voiceAnswersBinding';
import { getActiveTheme } from '../../constants/themes';
import fixture from '../fixtures/plan_fixtures_v1.json';
import { act, checked, deckOf, fireEvent, fixtureCard, flush, harness, inOrder, joined, notify, press, render, resetHarness, screen } from './typedHarness';
import { delivery, status, threadId } from './planFixture';

jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => ({ useRouter: () => require('./typedHarness').harness.router }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocus.on }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../src/services/chatOpenNavigation', () => ({ performChatOpenNavigation: jest.fn() }));
jest.mock('../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('../../src/services/voiceRecordingEngine', () => ({
  voiceRecorder: { start: (...args: unknown[]) => mockStart(...args), isOwnedByCurrentScope: () => false },
}));
jest.mock('../../src/services/pentacleStream', () => {
  const h = () => require('./typedHarness').harness;
  return {
    ...jest.requireActual('../../src/services/pentacleStream'),
    readThreadLedger: (...args: unknown[]) => mockRead(...args),
    voiceTransportSnapshot: () => ({ ...jest.requireActual('../../src/services/pentacleStream').voiceTransportSnapshot(), ready: mockTransport.ready }),
    getPentacleStreamState: () => h().state,
    usePentacleStreamActions: () => h().actions,
    usePentacleStreamSelector: (select: (state: any) => unknown) => {
      const hooks = require('react');
      const [, update] = hooks.useReducer((n: number) => n + 1, 0);
      hooks.useEffect(() => { h().listeners.add(update); return () => { h().listeners.delete(update); }; }, []);
      return select(h().state);
    },
    usePentacleStreamSelectorWhen: (_enabled: boolean, select: (state: any) => unknown) => select(h().state),
  };
});

const mockRead = jest.fn();
const mockFocus = { on: true };
const mockTransport = { ready: true };
const mockStart = jest.fn();
const { first, replacement, examples } = fixture;

type Row = typeof first;
const revision = first.envelope.card.plan.revision;
const words = fixture.conditional.prompt_answer.text;

function serve(...rows: Row[]) {
  mockRead.mockImplementation(async ({ type, question_id }, id) => {
    const row = rows.find(r => r.question_id === question_id);
    if (type !== 'prompt.status' || !row) throw new Error('Unavailable');
    return status(row, id);
  });
}
function load(...rows: Row[]) {
  deckOf(rows.map(row => delivery(row)));
  harness.state = { ...harness.state, connected: true, hasHydrated: true };
}
function show(placement: 'home' | 'thread' | 'all' = 'home') {
  if (placement === 'all') return render(<QuestionsScreen notificationId={first.notification_id} />);
  if (placement === 'home') return render(<QuestionDeckCard embedded />);
  const link = { threadId, questionId: first.question_id, notificationId: first.notification_id };
  const entry = threadQuestionEntry(selectQuestionDeck(harness.state)[0], link);
  expect(entry).toBeTruthy();
  return render(<QuestionDeckCard embedded threadDeck={{ links: [link], entries: [entry!], store: createQuestionCardStore() }} />);
}
const settle = () => act(async () => { await flush(); });
const own = () => screen.getByTestId('questions-own');
const answers = () => harness.actions.answerPrompt.mock.calls.map(([args]) => args);
function expectLocked() {
  for (const id of ['questions-option-1', 'questions-option-2', 'questions-skip', 'questions-typed-send']) {
    expect(screen.getByTestId(id)).toBeDisabled();
  }
  expect(own().props.editable).toBe(false);
}

beforeEach(() => {
  resetHarness();
  mockFocus.on = true;
  mockTransport.ready = true;
  mockRead.mockReset();
  mockStart.mockReset().mockResolvedValue('recording');
  harness.actions.beginOptimisticQuestionAnswer.mockReturnValue('queued');
  load(first);
  serve(first);
});
afterEach(() => {
  resetVoiceAnswersForTests();
  delete (globalThis as any).__PENTACLE_EXPO_CONFIG__;
});

test('the contract file is byte-identical to the service fixture', () => {
  const bytes = readFileSync(join(__dirname, '../fixtures/plan_fixtures_v1.json'));
  expect(createHash('sha256').update(bytes).digest('hex')).toBe('78f4f333c7bf03cb7dc2e8f6d52f8f40d22614f299e4d49164ef2ea8b7a4407d');
  expect(delivery(first).question.card).toEqual(fixture.list_card);
});

test('the opened plan covers the page, whatever level the parts of the page have', async () => {
  const Page = withPlanFrame(() => <View testID="page-part" style={{ zIndex: 190 }}><QuestionDeckCard embedded /></View>);
  // A level counts against the plan only as far out as no parent closes it off.
  const outermost = (id: string) => {
    let found: ReturnType<typeof StyleSheet.flatten> = {};
    for (let node: any = screen.getByTestId(id, { includeHiddenElements: true }); node; node = node.parent) {
      const style = typeof node.type === 'string' && StyleSheet.flatten(node.props.style);
      if (style && style.zIndex !== undefined) found = style;
    }
    return found as { zIndex?: number; overflow?: string };
  };
  render(<Page />);
  await settle();
  expect(outermost('page-part').overflow).toBeUndefined();
  await press('questions-plan-open');
  expect(outermost('questions-plan-reader').zIndex ?? 0).toBeGreaterThan(outermost('page-part').zIndex ?? 0);
  expect(outermost('page-part').overflow).toBe('hidden');
  await press('questions-plan-back');
  expect(screen.queryByTestId('questions-plan-reader')).toBeNull();
  expect(outermost('page-part').overflow).toBeUndefined();
});

test('a plan over the full list fills the system areas with the page colour', async () => {
  show('all');
  await settle();
  await press('questions-plan-open');
  const modal = screen.UNSAFE_getAllByType(Modal).find(item => within(item).queryByTestId('questions-plan-reader'))!;
  expect(StyleSheet.flatten(modal.props.children.props.style).backgroundColor).toBe(getActiveTheme().palette.ink);
});

test.each(['home', 'thread', 'all'] as const)('%s opens the same full plan and returns to the same unsent draft', async placement => {
  show(placement);
  await settle();
  expect(screen.getByTestId('questions-plan-open')).toHaveTextContent('Read full planTrail map  ›');
  inOrder([first.envelope.title, first.envelope.body, 'Read full plan', 'Approve', 'Revise']);
  expect(joined()).not.toContain('North loop');
  expect(mockRead).toHaveBeenCalledWith({ type: 'prompt.status', question_id: first.question_id }, expect.any(String));
  fireEvent.changeText(own(), words);
  await press('questions-option-1');
  const reads = mockRead.mock.calls.length;
  await press('questions-plan-open');
  expect(mockRead.mock.calls.length).toBeGreaterThan(reads);
  const reader = within(screen.getByTestId('questions-plan-reader'));
  expect(reader.getByTestId('questions-plan-heading-0')).toHaveTextContent('Trail map');
  expect(reader.getByTestId('questions-plan-table-0').props.horizontal).toBe(true);
  expect(reader.UNSAFE_getAllByType(ScrollView).filter(item => !item.props.horizontal)).toHaveLength(1);
  inOrder(['Decision', 'café map', 'Steps', 'Check labels.', 'Send proof.', 'North loop', 'South loop', 'Area', 'Owner', 'Café', 'Jo', 'Ridge', 'Kim']);
  const beforeReturn = mockRead.mock.calls.length;
  await press('questions-plan-answer');
  expect(mockRead.mock.calls.length).toBeGreaterThan(beforeReturn);
  expect(screen.queryByTestId('questions-plan-reader')).toBeNull();
  expect(own().props.value).toBe(words);
  expect(checked('questions-option-1')).toBe(true);
  expect(answers()).toEqual([]);
  await press('questions-plan-open');
  await press('questions-plan-back');
  expect(own().props.value).toBe(words);
  expect(answers()).toEqual([]);
  await press('questions-typed-send');
  expect(answers()).toEqual([expect.objectContaining({
    questionId: first.question_id, selections: ['approve'], text: words, planRevision: revision,
    ...(placement === 'thread' && { thread: expect.objectContaining({ threadId }) }),
  })]);
});

test('no answer before authorization, including an untouched recommendation and Skip', async () => {
  let release!: () => void;
  mockRead.mockImplementationOnce((_request, id) => new Promise(resolve => { release = () => resolve(status(first, id)); }));
  const row = delivery(first);
  deckOf([{ ...row, question: { ...row.question, card: { ...row.question.card, recommended: 'approve' } } }]);
  harness.state.connected = true;
  show();
  expectLocked();
  await press('questions-typed-send');
  await press('questions-skip');
  expect(answers()).toEqual([]);
  await act(async () => { release(); await flush(); });
  expect(screen.getByTestId('questions-typed-send')).toBeEnabled();
  await press('questions-typed-send');
  expect(answers()).toEqual([expect.objectContaining({ planRevision: revision, selections: ['approve'] })]);
});

test.each(['request', 'question', 'notification', 'envelope', 'closed', 'revision', 'bytes', 'missing', 'denied', 'thread'])(
  'refuses a %s mismatch and lets the operator retry', async problem => {
    mockRead.mockImplementationOnce(async (_request, id) => {
      const reply = status(first, id);
      const q = reply.question;
      if (problem === 'request') reply.request_id = 'old';
      if (problem === 'question') q.question_id = replacement.question_id;
      if (problem === 'notification') q.notification_id = replacement.notification_id;
      if (problem === 'envelope') q.envelope.question_id = replacement.question_id;
      if (problem === 'closed') q.state = 'answered';
      if (problem === 'thread') q.current_thread_id = 'different';
      if (problem === 'denied') throw new Error('Denied');
      if (problem === 'revision') q.envelope.card = replacement.envelope.card;
      if (problem === 'bytes') q.envelope.card = { ...q.envelope.card, plan: fixture.invalid.wrong_revision };
      if (problem === 'missing') Object.assign(q.envelope, { card: fixture.list_card });
      return reply;
    });
    show(problem === 'thread' ? 'thread' : 'home');
    await settle();
    expectLocked();
    expect(screen.getByTestId('questions-plan-error')).toBeTruthy();
    expect(joined()).not.toContain('North loop');
    await press('questions-plan-retry');
    expect(screen.getByTestId('questions-option-1')).toBeEnabled();
    expect(answers()).toEqual([]);
  },
);

test('Later remains available on a denied read and sends no answer', async () => {
  mockRead.mockRejectedValue(new Error('Denied'));
  show('all');
  await settle();
  expectLocked();
  await press('question-later');
  fireEvent.press(screen.getByText(QUESTION_SNOOZE_PRESETS[0].label));
  await settle();
  expect(harness.actions.snoozePrompt).toHaveBeenCalledWith(first.question_id, expect.any(String));
  expect(answers()).toEqual([]);
});

test('a late response cannot authorize a replacement even with identical bytes', async () => {
  const next = { ...replacement, envelope: first.envelope };
  let finish!: () => void;
  mockRead.mockImplementationOnce((_request, id) => new Promise(resolve => { finish = () => resolve(status(first, id)); }));
  show();
  await settle();
  expect(mockRead).toHaveBeenCalledWith({ type: 'prompt.status', question_id: first.question_id }, expect.any(String));
  expect(finish).toEqual(expect.any(Function));
  await act(async () => { load(next); notify(); await flush(); });
  await act(async () => { finish(); await flush(); });
  expectLocked();
  serve(next);
  await press('questions-plan-retry');
  await press('questions-option-2');
  await press('questions-typed-send');
  expect(answers()).toEqual([expect.objectContaining({ questionId: next.question_id, planRevision: revision, selections: ['revise'] })]);
});

test.each(['changed', 'identical'])('P1-C replacement with %s bytes requires its own reader tap', async bytes => {
  const next = bytes === 'changed' ? replacement : { ...replacement, envelope: first.envelope };
  show();
  await settle();
  fireEvent.changeText(own(), words);
  await press('questions-plan-open');
  expect(screen.getByTestId('questions-plan-reader')).toHaveTextContent(/North loop/);
  fireEvent.scroll(screen.getByTestId('questions-plan-scroll'), { nativeEvent: { contentOffset: { x: 0, y: 96 } } });
  serve(next);
  await act(async () => { load(next); notify(); await flush(); });
  expect(mockRead).toHaveBeenCalledWith({ type: 'prompt.status', question_id: next.question_id }, expect.any(String));
  expect(screen.queryByTestId('questions-plan-reader')).toBeNull();
  expect(screen.getByTestId('questions-plan-open')).toBeEnabled();
  expect(own().props.value).toBe('');
  const before = mockRead.mock.calls.length;
  await press('questions-plan-open');
  expect(mockRead.mock.calls.length).toBeGreaterThan(before);
  expect(screen.getByTestId('questions-plan-reader')).toHaveTextContent(bytes === 'changed' ? /Send proof to Jo/ : /Send proof\./);
  expect(screen.getByTestId('questions-plan-scroll').props.contentOffset.y).toBe(0);
  expect(answers()).toEqual([]);
});

test('Answer brings the choices of the card into view, Back leaves the card where it was', async () => {
  show();
  await settle();
  const at = (id: string, y: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y, width: 300, height: 90 } } });
  at('questions-typed', 16);
  at('questions-options', 640);
  const scrollTo = jest.spyOn(screen.UNSAFE_getAllByType(ScrollView).find(item => item.props.testID === 'questions-scroll')!.instance, 'scrollTo');
  await press('questions-plan-open');
  await press('questions-plan-back');
  await settle();
  expect(scrollTo).not.toHaveBeenCalled();
  await press('questions-plan-open');
  await press('questions-plan-answer');
  await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(scrollTo).toHaveBeenCalledWith({ y: 656, animated: false });
});

test('P1-C reauthorizing the same open plan keeps the reader and its position', async () => {
  show();
  await settle();
  await press('questions-plan-open');
  fireEvent.scroll(screen.getByTestId('questions-plan-scroll'), { nativeEvent: { contentOffset: { x: 0, y: 96 } } });
  const scroller = screen.getByTestId('questions-plan-scroll');
  const before = mockRead.mock.calls.length;
  await act(async () => { load(first); notify(); await flush(); });
  expect(mockRead.mock.calls.length).toBeGreaterThan(before);
  expect(screen.getByTestId('questions-plan-reader')).toHaveTextContent(/North loop/);
  expect(screen.getByTestId('questions-plan-scroll')).toBe(scroller);
  await press('questions-plan-back');
  await press('questions-plan-open');
  expect(screen.getByTestId('questions-plan-scroll').props.contentOffset.y).toBe(96);
  expect(answers()).toEqual([]);
});

test('an open plan stands while its card is read again, and the choices wait for the proof', async () => {
  show();
  await settle();
  await press('questions-plan-open');
  let release!: () => void;
  mockRead.mockImplementationOnce((_request, id) => new Promise(resolve => { release = () => resolve(status(first, id)); }));
  await act(async () => { load(first); notify(); await flush(); });
  expect(screen.getByTestId('questions-plan-reader')).toHaveTextContent(/North loop/);
  expectLocked();
  await act(async () => { release(); await flush(); });
  expect(screen.getByTestId('questions-plan-reader')).toHaveTextContent(/North loop/);
  expect(screen.getByTestId('questions-option-1')).toBeEnabled();
});

test('a lost connection leaves the open plan readable and Back returns to the draft', async () => {
  show();
  await settle();
  await press('questions-option-1');
  await press('questions-plan-open');
  const reads = mockRead.mock.calls.length;
  await act(async () => { harness.state = { ...harness.state, connected: false }; notify(); await flush(); });
  expect(screen.getByTestId('questions-plan-reader')).toHaveTextContent(/North loop/);
  await press('questions-plan-back');
  expect(screen.queryByTestId('questions-plan-reader')).toBeNull();
  expect(checked('questions-option-1')).toBe(true);
  expect(mockRead.mock.calls.length).toBe(reads);
  expect(screen.getByTestId('questions-typed-send')).toBeEnabled();
  // The new connection has to prove the plan again.
  let release!: () => void;
  mockRead.mockImplementationOnce((_request, id) => new Promise(resolve => { release = () => resolve(status(first, id)); }));
  await act(async () => { harness.state = { ...harness.state, connected: true }; notify(); await flush(); });
  expectLocked();
  await act(async () => { release(); await flush(); });
  await act(async () => { harness.state = { ...harness.state, connected: false }; notify(); await flush(); });
  await press('questions-typed-send');
  expect(answers()).toEqual([expect.objectContaining({ questionId: first.question_id, planRevision: revision, selections: ['approve'] })]);
});

test('an open plan stands through a reconnect that is not yet allowed to read', async () => {
  show();
  await settle();
  await press('questions-option-1');
  await press('questions-plan-open');
  const scroller = screen.getByTestId('questions-plan-scroll');
  const set = (connected: boolean, ready: boolean) => act(async () => {
    mockTransport.ready = ready;
    harness.state = { ...harness.state, connected };
    notify();
    await flush();
  });
  const allowed = mockRead.getMockImplementation()!;
  mockRead.mockImplementation(async (...args) => {
    if (!mockTransport.ready) throw new Error('Thread authorization unavailable');
    return allowed(...args);
  });
  await set(false, false);
  await set(true, false);
  expect(screen.getByTestId('questions-plan-scroll')).toBe(scroller);
  const reads = mockRead.mock.calls.length;
  await set(true, true);
  expect(mockRead.mock.calls.length).toBeGreaterThan(reads);
  expect(screen.getByTestId('questions-plan-scroll')).toBe(scroller);
  await press('questions-plan-back');
  expect(checked('questions-option-1')).toBe(true);
  expect(screen.getByTestId('questions-typed-send')).toBeEnabled();
});

test('a plan open in a thread comes back at its place with the card, a closed one stays closed', async () => {
  const link = { threadId, questionId: first.question_id, notificationId: first.notification_id };
  const store = createQuestionCardStore();
  const card = () => <QuestionDeckCard embedded threadDeck={{ links: [link], entries: [threadQuestionEntry(selectQuestionDeck(harness.state)[0], link)!], store }} />;
  render(<View>{card()}</View>);
  await settle();
  const renew = async () => {
    screen.rerender(<View>{null}</View>);
    await settle();
    expect(screen.queryByTestId('questions-plan-reader')).toBeNull();
    screen.rerender(<View>{card()}</View>);
    await settle();
  };
  await press('questions-plan-open');
  fireEvent.scroll(screen.getByTestId('questions-plan-scroll'), { nativeEvent: { contentOffset: { x: 0, y: 96 } } });
  await renew();
  expect(screen.getByTestId('questions-plan-scroll').props.contentOffset.y).toBe(96);
  await press('questions-plan-back');
  await renew();
  expect(screen.queryByTestId('questions-plan-reader')).toBeNull();
});

test.each(['home', 'all'] as const)('%s: a new connection ends the earlier proof before it may read, also when it drops again', async placement => {
  show(placement);
  await settle();
  await press('questions-option-1');
  const set = (connected: boolean, ready: boolean) => act(async () => {
    mockTransport.ready = ready;
    harness.state = { ...harness.state, connected };
    notify();
    await flush();
  });
  await set(false, false);
  expect(screen.getByTestId('questions-typed-send')).toBeEnabled();
  await set(true, false);
  expectLocked();
  await set(false, false);
  expectLocked();
  await press('questions-typed-send');
  expect(answers()).toEqual([]);
  await set(true, true);
  expect(checked('questions-option-1')).toBe(true);
  expect(screen.getByTestId('questions-typed-send')).toBeEnabled();
});

test('a drop in the middle of a read leaves the open plan, and only the next proof opens the choices', async () => {
  show();
  await settle();
  await press('questions-plan-open');
  let cut!: () => void;
  mockRead.mockImplementationOnce(() => new Promise((_resolve, reject) => { cut = () => reject(new Error('Pentacle stream disconnected')); }));
  await act(async () => { load(first); notify(); await flush(); });
  await act(async () => { mockTransport.ready = false; cut(); await flush(); });
  await act(async () => { harness.state = { ...harness.state, connected: false }; notify(); await flush(); });
  expect(screen.getByTestId('questions-plan-reader')).toHaveTextContent(/North loop/);
  expectLocked();
  await act(async () => { mockTransport.ready = true; harness.state = { ...harness.state, connected: true }; notify(); await flush(); });
  expect(screen.getByTestId('questions-plan-reader')).toHaveTextContent(/North loop/);
  expect(screen.getByTestId('questions-option-1')).toBeEnabled();
});

test('a plan that arrives after its page was left does not open, there or on return', async () => {
  show();
  await settle();
  let release!: () => void;
  mockRead.mockImplementationOnce((_request, id) => new Promise(resolve => { release = () => resolve(status(first, id)); }));
  await press('questions-plan-open');
  await act(async () => { mockFocus.on = false; notify(); await flush(); });
  await act(async () => { release(); await flush(); });
  expect(screen.queryByTestId('questions-plan-reader')).toBeNull();
  await act(async () => { mockFocus.on = true; notify(); await flush(); });
  expect(screen.queryByTestId('questions-plan-reader')).toBeNull();
  expect(screen.getByTestId('questions-option-1')).toBeEnabled();
});

test('a question that moved while its plan was open leaves nothing to answer in the old thread', async () => {
  show('thread');
  await settle();
  await press('questions-plan-open');
  expect(screen.getByTestId('questions-plan-reader')).toHaveTextContent(/North loop/);
  mockRead.mockImplementation(async (_request, id) => {
    const reply = status(first, id);
    return { ...reply, question: { ...reply.question, current_thread_id: 'another' } };
  });
  await press('questions-plan-back');
  expect(screen.queryByTestId('questions-plan-reader')).toBeNull();
  expectLocked();
  expect(answers()).toEqual([]);
});

test('the newest tap opens the plan, and Back reads again while an older read still hangs', async () => {
  show();
  await settle();
  let release!: () => void;
  mockRead.mockImplementationOnce((_request, id) => new Promise(resolve => { release = () => resolve(status(first, id)); }));
  await press('questions-plan-open');
  await press('questions-plan-open');
  expect(screen.getByTestId('questions-plan-reader')).toHaveTextContent(/North loop/);
  mockRead.mockRejectedValue(new Error('Unavailable'));
  await press('questions-plan-back');
  expectLocked();
  await act(async () => { release(); await flush(); });
  expectLocked();
  expect(screen.queryByTestId('questions-plan-reader')).toBeNull();
});

test('P1-E a choice made before the words is sent with them', async () => {
  show();
  await settle();
  await press('questions-option-1');
  fireEvent.changeText(own(), words);
  expect(checked('questions-option-1')).toBe(true);
  await press('questions-typed-send');
  expect(answers()).toEqual([expect.objectContaining({ selections: ['approve'], text: words, planRevision: revision })]);
});

test('a refused submit retains the old words and selection, never transferring either to the replacement', async () => {
  show();
  await settle();
  fireEvent.changeText(own(), words);
  await press('questions-option-1');
  const count = mockRead.mock.calls.length;
  mockRead.mockRejectedValueOnce(new Error('Denied'));
  await press('questions-typed-send');
  expect(mockRead.mock.calls.length).toBeGreaterThan(count);
  expect(answers()).toEqual([]);
  expectLocked();
  expect(own().props.value).toBe(words);
  await press('questions-plan-retry');
  expect(checked('questions-option-1')).toBe(true);
  harness.actions.answerPrompt.mockRejectedValueOnce(Object.assign(new Error('plan_stale'), { errorCode: 'plan_stale' }));
  await press('questions-typed-send');
  expect(joined()).toMatch(/changed|replaced|no longer current/i);
  expect(own().props.value).toBe(words);
  serve(replacement);
  await act(async () => { load(replacement); notify(); await flush(); });
  expect(own().props.value).toBe('');
  expect(checked('questions-option-1')).toBe(false);
  expect(screen.getByTestId('questions-typed-send')).toBeDisabled();
  expect(answers()).toHaveLength(1);
});

test.each(['skip', 'custom'])('%s binds the revision without requiring the reader', async mode => {
  show();
  await settle();
  if (mode === 'custom') fireEvent.changeText(own(), words);
  await press(mode === 'skip' ? 'questions-skip' : 'questions-typed-send');
  expect(answers()).toEqual([expect.objectContaining({
    questionId: first.question_id, planRevision: revision, text: mode === 'skip' ? QUESTION_SKIP_TEXT : words,
  })]);
});

test('a serial deck submission binds each answer independently through a refusal', async () => {
  load(first, replacement);
  serve(first, replacement);
  const deck = selectQuestionDeck(harness.state);
  expect(deck).toHaveLength(2);
  harness.actions.answerPrompt.mockRejectedValueOnce(new Error('Refused'));
  const result = await submitDeckAnswers({
    deck, actions: harness.actions as any, answers: new Map(deck.map(entry => [entry.key, { selectedOptionIndex: 2 }])),
  });
  expect(result.failed.map(item => item.key)).toEqual([deck[0].key]);
  expect(result.sent).toEqual([deck[1].key]);
  expect(answers()).toEqual(deck.map(entry => expect.objectContaining({
    questionId: entry.questionId, selections: ['revise'],
    planRevision: entry.questionId === first.question_id ? revision : examples.changed.revision,
  })));
});

test('a card with a plan is not offered to spoken answers, an ordinary one beside it is', async () => {
  installVoiceAnswersCarrier();
  const start = async () => {
    const deck = selectQuestionDeck(harness.state);
    const hook = renderHook(() => useVoiceAnswers({
      deck, currentKey: deck[0].key, onFinished: jest.fn(), onDiscarded: jest.fn(), notify: jest.fn(),
    }));
    const { available } = hook.result.current;
    await act(async () => { await hook.result.current.start(); });
    hook.unmount();
    return available;
  };
  expect(await start()).toBe(false);
  expect(mockStart).not.toHaveBeenCalled();
  deckOf([delivery(first), fixtureCard('decision')]);
  expect(await start()).toBe(true);
  const { eligibleItems } = mockStart.mock.calls[0][1].questionBinding;
  expect(eligibleItems).toHaveLength(1);
  expect(eligibleItems[0].question_id).not.toBe(first.question_id);
  expect(mockRead).not.toHaveBeenCalled();
});

test('ordinary decision controls keep their existing request shape and perform no plan read', async () => {
  deckOf([fixtureCard('decision')]);
  show();
  await settle();
  expect(screen.queryByTestId('questions-plan-open')).toBeNull();
  await press('questions-option-2');
  await press('questions-typed-send');
  expect(answers()).toEqual([{ ...answerIds('decision', 'queued'), selections: [fixtureCard('decision').options[1].value] }]);
  expect(mockRead).not.toHaveBeenCalled();
});

test.each(['short', 'crlf', 'unicode', 'wide'] as const)('reads the original %s bytes and sends that exact revision', async example => {
  const plan = examples[example];
  const row = { ...first, envelope: { ...first.envelope, card: { ...first.envelope.card, plan } } };
  load(row);
  serve(row);
  show();
  await settle();
  await press('questions-plan-open');
  const reader = screen.getByTestId('questions-plan-reader');
  if (example === 'short') expect(reader).toHaveTextContent(/labels/);
  if (example === 'crlf') expect(reader).toHaveTextContent(/South loop/);
  if (example === 'unicode') expect(reader).toHaveTextContent(plan.markdown.trim(), { exact: false });
  if (example === 'wide') {
    expect(screen.getByTestId('questions-plan-table-0-head-0')).toHaveTextContent('Track');
    expect(screen.getByTestId('questions-plan-table-0-head-6')).toHaveTextContent('Note');
    expect(reader).toHaveTextContent(/stone bridge/);
  }
  await press('questions-plan-back');
  await press('questions-option-2');
  await press('questions-typed-send');
  expect(answers()).toEqual([expect.objectContaining({ planRevision: plan.revision, selections: ['revise'] })]);
});

test('a fresh notification with access withdrawn hides the reader and keeps only the unsent draft', async () => {
  show();
  await settle();
  fireEvent.changeText(own(), words);
  await press('questions-plan-open');
  expect(joined()).toContain('North loop');
  mockRead.mockRejectedValue(new Error('Denied'));
  await act(async () => { load(first); notify(); await flush(); });
  expect(joined()).not.toContain('North loop');
  expectLocked();
  expect(own().props.value).toBe(words);
  expect(answers()).toEqual([]);
});

test('an unreadable plan cannot fall through to a generic answer or Skip', async () => {
  const row = delivery(first);
  deckOf([{ ...row, question: { ...row.question, card: { ...row.question.card, plan: {} } } }]);
  harness.state.connected = true;
  show();
  await settle();
  for (const id of ['questions-submit', 'questions-typed-send', 'questions-skip', 'questions-option-1']) {
    const control = screen.queryByTestId(id);
    if (control) expect(control).toBeDisabled();
  }
  expect(answers()).toEqual([]);
});

test('thread links retain only a reduced revision and require the authorized row, envelope and current thread', () => {
  const listed = { ...first, envelope: delivery(first).question };
  const list = { type: 'prompt.list.ok', ok: true, request_id: 'list', questions: [listed] };
  const links = decodeOpenThreadQuestions(list, 'list', threadId)!;
  expect(links).toHaveLength(1);
  expect(links[0]).toMatchObject({ questionId: first.question_id, notificationId: first.notification_id, planRevision: revision });
  expect(JSON.stringify(links)).not.toContain('North loop');
  const reply = status(first, 'status');
  expect(matchesThreadQuestion(reply, 'status', links[0])).toBe(true);
  for (const patch of [
    { notification_id: replacement.notification_id },
    { question_id: replacement.question_id },
    { current_thread_id: 'another' },
    { envelope: first.envelope },
    { envelope: { ...reply.question.envelope, question_id: replacement.question_id } },
    { envelope: { ...reply.question.envelope, card: fixture.replacement_list_card } },
  ]) {
    expect(matchesThreadQuestion({ ...reply, question: { ...reply.question, ...patch } }, 'status', links[0])).toBe(false);
  }
  expect(matchesThreadQuestion({ ...reply, ok: false, error_code: 'access_denied' }, 'status', links[0])).toBe(false);
  expect(decodeOpenThreadQuestions({ ...list, questions: [{ ...listed, envelope: first.envelope }] }, 'list', threadId)).toEqual([]);
});

test('the maximum plan verifies without trimming or cutting off its tail', () => {
  const plan = examples.maximum;
  const row = { ...first, envelope: { ...first.envelope, card: { ...first.envelope.card, plan } } };
  expect(Buffer.byteLength(plan.markdown)).toBe(fixture.utf8_limit);
  expect(verifiedPlan(status(row, 'max'), 'max', {
    questionId: first.question_id, notificationId: first.notification_id, planRevision: plan.revision,
  })).toBe(plan.markdown);
});

test('a refused offline answer returns as a draft only on its original card', async () => {
  const initial = outboxStore.snapshot();
  const snapshot = jest.spyOn(outboxStore, 'snapshot').mockReturnValue({
    ...initial, entries: [{
      id: 'saved', createdAt: 1, scopeHash: 'test', error: 'plan_stale', kind: 'prompt_answer',
      notificationId: first.notification_id, frame: { ...fixture.conditional.prompt_answer, request_id: 'saved' },
    }],
  });
  try {
    show();
    await settle();
    expect(own().props.value).toBe(words);
    expect(checked('questions-option-1')).toBe(true);
    expect(joined()).toMatch(/changed|replaced/i);
    const copy = { ...replacement, envelope: first.envelope };
    serve(copy);
    await act(async () => { load(copy); notify(); await flush(); });
    expect(own().props.value).toBe('');
    expect(checked('questions-option-1')).toBe(false);
    expect(answers()).toEqual([]);
  } finally { snapshot.mockRestore(); }
});

test('Later opens the same gated plan without bringing it back early', async () => {
  const row = delivery(first);
  deckOf([{ ...row, question: { ...row.question, snoozed_until: new Date(Date.now() + 3600000).toISOString() } }]);
  harness.state.connected = true;
  show('all');
  await settle();
  await press('questions-plan-open');
  expect(joined()).toContain('North loop');
  await press('questions-plan-back');
  expect(harness.actions.snoozePrompt).not.toHaveBeenCalled();
  expect(answers()).toEqual([]);
});
