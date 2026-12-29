import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import QuestionDeckCard from '../../src/components/questions/QuestionDeckCard';
import { fixtureCard, notificationFor } from './typedFixture';
import MachineSigil from '../../src/components/MachineSigil';
import { questionCardStore } from '../../src/components/questions/questionCardStore';
import { answerIds, baseState, durableQuestion, legacyQuestion, session, SESSION_B, HOSTS_CONFIG } from './fixtures';

let mockState: any;
const mockListeners = new Set<() => void>();
const mockActions: Record<string, jest.Mock> = {};
const mockSeeChat = jest.fn();
jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('../helpers/mocks/expoRouter').makeMock());
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../src/services/chatOpenNavigation', () => ({ performChatOpenNavigation: (...args: unknown[]) => mockSeeChat(...args) }));
jest.mock('../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('../../src/services/pentacleStream', () => ({
  ...jest.requireActual('../../src/services/pentacleStream'),
  usePentacleStreamActions: () => mockActions,
  usePentacleStreamSelector: (selector: (state: any) => unknown) => {
    const ReactActual = require('react');
    const [, update] = ReactActual.useReducer((n: number) => n + 1, 0);
    ReactActual.useEffect(() => { mockListeners.add(update); return () => { mockListeners.delete(update); }; }, []);
    return selector(mockState);
  },
  usePentacleStreamSelectorWhen: (_enabled: boolean, selector: (state: any) => unknown) => selector(mockState),
}));
function notify() { mockListeners.forEach((listener) => listener()); }
async function flush() { for (let i = 0; i < 25; i++) await Promise.resolve(); }
async function press(id: string) { await act(async () => { fireEvent.press(screen.getByTestId(id)); await flush(); }); }
function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function finalDurable() {
  mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [durableQuestion(SESSION_B, 'only')] });
}
beforeEach(() => {
  questionCardStore.reset(); mockListeners.clear(); mockSeeChat.mockReset();
  (globalThis as any).__PENTACLE_EXPO_CONFIG__ = HOSTS_CONFIG;
  finalDurable();
  mockActions.beginOptimisticQuestionAnswer = jest.fn(() => {
    mockState = { ...mockState, notifications: [] }; notify(); return 'optimistic';
  });
  mockActions.answerPrompt = jest.fn().mockResolvedValue(undefined);
  mockActions.queueOptimisticQuestionAnswer = jest.fn();
  mockActions.discardOptimisticQuestionAnswer = jest.fn(() => { finalDurable(); notify(); });
  mockActions.dismissQuestion = jest.fn(async () => {
    mockState = { ...mockState, sessions: mockState.sessions.map((s: any) => ({ ...s, question: null })) }; notify();
  });
  mockActions.sendMessage = jest.fn().mockResolvedValue(undefined);
});
afterEach(() => { delete (globalThis as any).__PENTACLE_EXPO_CONFIG__; });

test('embedded card has the shared controls and no header mic or See chat', () => {
  mockState.notifications[0].question.allow_custom = true;
  render(<QuestionDeckCard embedded />);
  expect(screen.getByTestId('question-deck-card')).toBeTruthy();
  expect(screen.getByTestId('questions-unanswered-label')).toHaveTextContent('1 unanswered');
  expect(screen.getByTestId('questions-skip')).toBeTruthy();
  expect(screen.queryByTestId('questions-see-chat')).toBeNull();
  expect(screen.queryByTestId('questions-voice-mic')).toBeNull();
});

for (const flag of [undefined, false]) {
  const permission = flag === undefined ? 'missing' : 'false';
  test(`Skip eligibility plain deck ${permission}`, async () => {
    if (flag !== undefined) mockState.notifications[0].question.allow_custom = flag;
    render(<QuestionDeckCard embedded />);
    await press('questions-custom-toggle');
    fireEvent.changeText(screen.getByTestId('questions-custom-answer'), 'wait until tomorrow');
    expect(screen.getByTestId('questions-custom-answer').props.value).toBe('wait until tomorrow');
    expect(screen.queryByTestId('questions-skip')).toBeNull();
    await press('questions-submit');
    expect(mockActions.answerPrompt).toHaveBeenCalledWith({ ...answerIds('only'), text: 'wait until tomorrow' });
  });

  test(`Skip eligibility typed deck ${permission}`, async () => {
    const row = notificationFor(fixtureCard('routine'));
    if (flag === undefined) delete row.question.allow_custom;
    else row.question.allow_custom = flag;
    mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [row] });
    render(<QuestionDeckCard embedded />);
    fireEvent.changeText(screen.getByTestId('questions-own'), 'after review');
    await press('questions-option-1');
    expect(screen.getByTestId('questions-own').props.value).toBe('after review');
    expect(screen.queryByTestId('questions-skip')).toBeNull();
    await press('questions-typed-send');
    expect(mockActions.answerPrompt).toHaveBeenCalledWith({ ...answerIds('routine'), selections: ['start'], text: 'after review' });
  });

  test(`Skip eligibility Later ${permission}`, async () => {
    openLaterCode('action-code', flag);
    await press('smart-question-custom-toggle');
    fireEvent.changeText(screen.getByTestId('smart-question-custom-answer'), 'try later');
    await press('smart-question-option-1');
    expect(screen.getByTestId('smart-question-note').props.value).toBe('try later');
    expect(screen.queryByTestId('smart-question-skip')).toBeNull();
    await press('smart-question-submit');
    expect(mockActions.answerPrompt).toHaveBeenCalledWith({ ...answerIds('action-code'), selections: ['no_code'], text: 'try later' });
  });
}

test('Skip eligibility Later enabled', async () => {
  openLaterCode('action-code', true);
  await press('smart-question-skip');
  expect(mockActions.answerPrompt).toHaveBeenCalledWith({ ...answerIds('action-code'), text: 'Skipped by operator' });
});

test('Skip eligibility free text', () => {
  const row = notificationFor(fixtureCard('input'));
  delete row.question.allow_custom;
  mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [row] });
  render(<QuestionDeckCard embedded />);
  expect(screen.getByTestId('questions-skip')).toBeTruthy();
});

for (const scenario of ['untouched', 'focused empty', 'typing', 'blurred draft']) {
  test(`sibling arrival: ${scenario}`, () => {
    const original = notificationFor(fixtureCard('routine'));
    const sibling = notificationFor({ ...fixtureCard('routine'), id: 'sibling', title: 'Another question' });
    mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [original] });
    render(<QuestionDeckCard embedded />);
    const field = screen.getByTestId('questions-own');
    const scroller = screen.getByTestId('questions-scroll');
    const page = questionCardStore.getSnapshot().pageKey;
    expect(page).toBe('routine:0');
    const text = scenario === 'typing' || scenario === 'blurred draft'
      ? Array.from({ length: 48 }, (_, i) => `Line ${i + 1}`).join('\n') : '';
    if (scenario !== 'untouched') fireEvent(field, 'focus', { nativeEvent: { target: 42 } });
    if (text) fireEvent.changeText(field, text);
    if (scenario === 'blurred draft') fireEvent(field, 'blur', { nativeEvent: { target: 42 } });

    act(() => {
      mockState = { ...mockState, notifications: [original, sibling] };
      notify();
    });
    expect(screen.getByTestId('questions-typed-position')).toHaveTextContent(/\/ 2$/);
    expect(mockActions.answerPrompt).not.toHaveBeenCalled();
    expect(mockActions.beginOptimisticQuestionAnswer).not.toHaveBeenCalled();
    if (scenario === 'untouched') {
      expect(questionCardStore.getSnapshot().pageKey).toBe('sibling:0');
      return;
    }
    expect(questionCardStore.getSnapshot().pageKey).toBe(page);
    // A new native subtree would lose keyboard focus and scroll even if its value were restored.
    expect(screen.getByTestId('questions-scroll')).toBe(scroller);
    expect(screen.getByTestId('questions-own')).toBe(field);
    expect(field.props.value).toBe(text);
    fireEvent.changeText(field, text + ' AFTER');
    expect(questionCardStore.getSnapshot().pageKey).toBe(page);
    expect(field.props.value).toBe(text + ' AFTER');
  });
}

test('closing and reopening preserves an answer and page, while an unseen key shows its page', () => {
  render(<QuestionDeckCard embedded />);
  fireEvent.press(screen.getByTestId('questions-option-1'));
  fireEvent.press(screen.getByTestId('questions-close'));
  expect(screen.queryByTestId('question-deck-card')).toBeNull();
  act(() => questionCardStore.toggle(1));
  expect(screen.getByTestId('questions-submit-label')).toHaveTextContent('Send all answers');
  fireEvent.press(screen.getByTestId('questions-close'));
  act(() => { mockState = { ...mockState, notifications: [...mockState.notifications, durableQuestion(SESSION_B, 'new')] }; notify(); });
  expect(screen.getByTestId('questions-counter')).toHaveTextContent('QUESTION 2 / 2');
});

test('a final delayed submit stays mounted on its pinned page, including hide and remount, then settles away', async () => {
  const pending = deferred(); mockActions.answerPrompt.mockReturnValue(pending.promise);
  const view = render(<QuestionDeckCard embedded />);
  fireEvent.press(screen.getByTestId('questions-option-1'));
  await press('questions-submit');
  expect(mockState.notifications).toEqual([]);
  expect(screen.getByTestId('questions-counter')).toHaveTextContent('QUESTION 1 / 1');
  expect(screen.getByTestId('questions-submit-label')).toHaveTextContent('Sending');
  fireEvent.press(screen.getByTestId('questions-close'));
  act(() => questionCardStore.toggle(1));
  expect(screen.getByTestId('questions-submit-label')).toHaveTextContent('Sending');
  view.unmount();
  render(<QuestionDeckCard embedded />);
  expect(screen.getByTestId('questions-submit-label')).toHaveTextContent('Sending');
  await act(async () => { pending.resolve(); await flush(); });
  expect(screen.queryByTestId('question-deck-card')).toBeNull();
});

test('a rejected final durable submit retains its pinned page, error and draft', async () => {
  const pending = deferred(); mockActions.answerPrompt.mockReturnValue(pending.promise);
  render(<QuestionDeckCard embedded />);
  fireEvent.press(screen.getByTestId('questions-option-1'));
  await press('questions-submit');
  await act(async () => { pending.reject(new Error('Daemon rejected this answer')); await flush(); });
  expect(screen.getByTestId('questions-item-error')).toHaveTextContent('Daemon rejected this answer');
  expect(screen.getByTestId('questions-counter')).toHaveTextContent('QUESTION 1 / 1');
  expect(screen.getByTestId('questions-submit-label')).toHaveTextContent('Send all answers');
  fireEvent.press(screen.getByTestId('questions-close'));
  act(() => questionCardStore.toggle(1));
  expect(screen.getByTestId('questions-item-error')).toBeTruthy();
});

test('a final legacy send failure holds the empty card and See chat until dismissed', async () => {
  mockState = baseState({ sessions: [session(SESSION_B, 'Legacy review', { question: legacyQuestion() })] });
  mockActions.sendMessage.mockRejectedValue(new Error('Offline'));
  render(<QuestionDeckCard embedded />);
  fireEvent.press(screen.getByTestId('questions-option-1'));
  await press('questions-submit');
  expect(screen.getByTestId('question-deck-card')).toBeTruthy();
  expect(screen.getByTestId('questions-legacy-error')).toBeTruthy();
  await press('questions-legacy-see-chat');
  expect(mockSeeChat).toHaveBeenCalledWith(SESSION_B, expect.anything());
  await press('questions-legacy-dismiss');
  expect(screen.queryByTestId('question-deck-card')).toBeNull();
});


test.each(['none', 'unknown', 'found'])('source lane mark: %s', (kind) => {
  const lane = { lane_id: 'sample', title: 'Test infrastructure', icon: 'flask', members: [], members_total: kind === 'unknown' ? 9 : 0,
    lead: kind === 'found' ? { stream_id: SESSION_B } : null };
  mockState = { ...mockState, workLanes: { lanes: [lane], counts: { open: 1, active: 1, paused: 0, blocked: 0 }, generated_at: '', truncated: false } };
  render(<QuestionDeckCard embedded />);
  if (kind === 'found') {
    expect(screen.getByTestId('questions-lane-source-mark')).toBeTruthy();
    expect(screen.getByTestId('lane-icon-flask')).toBeTruthy();
    expect(screen.UNSAFE_queryAllByType(MachineSigil)).toHaveLength(0);
  } else {
    expect(screen.getByTestId('questions-source-mark')).toBeTruthy();
    expect(screen.UNSAFE_queryAllByType(MachineSigil)).toHaveLength(1);
  }
});

test.each([false, true])('shared footer covers first, middle, last and one unanswered page (embedded=%s)', (embedded) => {
  mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: ['first', 'middle', 'last'].map(id => durableQuestion(SESSION_B, id)) });
  const view = render(<QuestionDeckCard embedded={embedded} />);
  expect(screen.getByTestId('questions-next')).toBeTruthy();
  expect(screen.queryByTestId('questions-back')).toBeNull();
  fireEvent.press(screen.getByTestId('questions-option-1'));
  expect(screen.getByTestId('questions-submit-label')).toHaveTextContent('Submit 1 of 3');
  fireEvent.press(screen.getByTestId('questions-next'));
  expect(screen.getByTestId('questions-back')).toBeTruthy();
  expect(screen.getByTestId('questions-next')).toBeTruthy();
  fireEvent.press(screen.getByTestId('questions-option-1'));
  expect(screen.getByTestId('questions-submit-label')).toHaveTextContent('Submit 2 of 3');
  fireEvent.press(screen.getByTestId('questions-next'));
  expect(screen.queryByTestId('questions-next')).toBeNull();
  fireEvent.press(screen.getByTestId('questions-option-1'));
  expect(screen.getByTestId('questions-submit-label')).toHaveTextContent('Send all answers');
  view.unmount();
  questionCardStore.reset(); finalDurable();
  render(<QuestionDeckCard embedded={embedded} />);
  expect(screen.getByTestId('questions-unanswered-label')).toHaveTextContent('1 unanswered');
});

test('lane card filters the existing deck and keeps its draft isolated across remounts', async () => {
  const { laneQuestionCardStore } = require('../../src/components/questions/questionCardStore');
  laneQuestionCardStore('lane-test').reset();
  mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [durableQuestion(SESSION_B, 'one'), durableQuestion(SESSION_B, 'two')] });
  const view = render(<QuestionDeckCard embedded laneId="lane-test" laneQuestionIds={['q-one']} />);
  // The lane card opens once its stored dismissal state has loaded.
  expect(await screen.findByTestId('questions-counter')).toHaveTextContent('QUESTION 1 / 1');
  fireEvent.press(screen.getByTestId('questions-option-1'));
  view.unmount();
  render(<QuestionDeckCard embedded laneId="lane-test" laneQuestionIds={['q-one']} />);
  expect(screen.getByTestId('questions-submit-label')).toHaveTextContent('Send all answers');
  expect(questionCardStore.getSnapshot().shown).toBe(false);
});

const snoozesThrough = '2099-12-04T09:00:00Z';

function snoozable(id: string, until: string | null) {
  const record = durableQuestion(SESSION_B, id);
  return { ...record, question: { ...record.question!, snoozed_until: until } };
}

test('Later is available for the displayed capable durable mobile question', async () => {
  mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [
    durableQuestion(SESSION_B, 'old'), snoozable('current', null),
  ] });
  mockActions.snoozePrompt = jest.fn().mockResolvedValue(true);
  const now = 1_800_000_000_000;
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  try {
    render(<QuestionDeckCard />);
    expect(screen.queryByTestId('question-later')).toBeNull();
    await press('questions-next');
    await press('question-later');
    for (const label of ['1 hour', '4 hours', '1 day', '3 days', '1 week', '30 days', 'Something else']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    fireEvent.press(screen.getByText('30 days'));
    await act(flush);
    expect(mockActions.snoozePrompt).toHaveBeenCalledWith('q-current', new Date(now + 30 * 86_400_000).toISOString());
  } finally {
    clock.mockRestore();
  }
});

test('mobile Questions puts snoozed cards only in its collapsed Later group', async () => {
  const end = new Date(1_800_000_000_000).toISOString();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse(end));
  mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [
    snoozable('held', snoozesThrough), snoozable('due', end),
  ] });
  mockActions.snoozePrompt = jest.fn().mockResolvedValue(true);
  try {
    render(<QuestionDeckCard />);
    expect(screen.getByTestId('questions-counter')).toHaveTextContent('QUESTION 1 / 1');
    expect(screen.getByText('Later · 1')).toBeTruthy();
    expect(screen.queryByText('Bring back now')).toBeNull();
    fireEvent.press(screen.getByText('Later · 1'));
    expect(screen.getByText(new Date(snoozesThrough).toLocaleString())).toBeTruthy();
    fireEvent.press(screen.getByText('Bring back now'));
    await act(flush);
    expect(mockActions.snoozePrompt).toHaveBeenCalledWith('q-held', null);

    act(() => {
      mockState = { ...mockState, notifications: [snoozable('held', null), snoozable('due', end)] };
      notify();
    });
    expect(screen.getByTestId('questions-counter')).toHaveTextContent(/QUESTION [12] \/ 2/);
    expect(screen.queryByText('Later · 1')).toBeNull();
  } finally {
    clock.mockRestore();
  }
});

test('mobile Something else sends to the assistant and retries the same optimistic message', async () => {
  mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [snoozable('review', null)] });
  mockActions.snoozePrompt = jest.fn();
  mockActions.appendOptimisticUserMessage = jest.fn(() => 'later-message');
  mockActions.markOptimisticFailed = jest.fn();
  mockActions.sendMessage = jest.fn().mockRejectedValue(new Error('Send failed'));
  mockActions.retryOptimisticSend = jest.fn().mockResolvedValue(true);
  render(<QuestionDeckCard />);
  await press('question-later');
  fireEvent.press(screen.getByText('Something else'));
  fireEvent.changeText(screen.getByLabelText('When should this question return?'), 'After the next review');
  fireEvent.press(screen.getByText('Send to front desk'));
  await act(flush);
  const title = mockState.notifications[0].title;
  expect(mockActions.sendMessage).toHaveBeenCalledTimes(1);
  expect(mockActions.sendMessage).toHaveBeenCalledWith({
    streamId: 'home:assistant',
    text: `Later for question q-review "${title}": After the next review`,
    optimisticId: 'later-message',
  });
  expect(mockActions.snoozePrompt).not.toHaveBeenCalled();
  expect(screen.getByText('Send failed')).toBeTruthy();
  fireEvent.press(screen.getByText('Retry'));
  await act(flush);
  expect(mockActions.retryOptimisticSend).toHaveBeenCalledWith('later-message');
  expect(mockActions.sendMessage).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Message sent')).toBeTruthy();
  expect(screen.getByTestId('questions-counter')).toHaveTextContent('QUESTION 1 / 1');
});

test('mobile Something else quotes the question title to the agent as written, not in the device zone', async () => {
  const record = snoozable('timed', null);
  mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [{ ...record, title: 'Our Claude hits 90% around 13:30 UTC' }] });
  mockActions.snoozePrompt = jest.fn();
  mockActions.appendOptimisticUserMessage = jest.fn(() => 'later-message');
  mockActions.markOptimisticFailed = jest.fn();
  mockActions.sendMessage = jest.fn().mockResolvedValue(true);
  render(<QuestionDeckCard />);
  // The card itself draws the time in the device zone.
  expect(screen.queryByText(/13:30 UTC/)).toBeNull();
  await press('question-later');
  fireEvent.press(screen.getByText('Something else'));
  fireEvent.changeText(screen.getByLabelText('When should this question return?'), 'After 16:00 UTC');
  fireEvent.press(screen.getByText('Send to front desk'));
  await act(flush);
  expect(mockActions.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
    text: 'Later for question q-timed "Our Claude hits 90% around 13:30 UTC": After 16:00 UTC',
  }));
});

test('a mobile Later card answers through the ordinary durable prompt route', async () => {
  mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [snoozable('answer', snoozesThrough)] });
  render(<QuestionDeckCard />);
  expect(screen.getByText('No questions waiting')).toBeTruthy();
  fireEvent.press(screen.getByText('Later · 1'));
  fireEvent.press(screen.getByText('Open card'));
  await press('smart-question-option-1');
  await press('smart-question-submit');
  expect(mockActions.answerPrompt).toHaveBeenCalledWith(expect.objectContaining({ questionId: 'q-answer' }));
  expect(screen.queryByText('Later · 1')).toBeNull();
});

function openLaterCode(id: 'action-code' | 'input', allowCustom?: boolean) {
  const card = fixtureCard(id);
  if (id === 'input') card.card.input = { type: 'code', placeholder: 'Enter code' };
  const record = notificationFor(card, { snoozed_until: snoozesThrough });
  if (allowCustom === undefined) delete record.question.allow_custom;
  else record.question.allow_custom = allowCustom;
  mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [record] });
  render(<QuestionDeckCard />);
  fireEvent.press(screen.getByText('Later · 1'));
  fireEvent.press(screen.getByText('Open card'));
}

test('Later code: deselecting and reselecting keeps a note with no_code', async () => {
  openLaterCode('action-code');
  await press('smart-question-option-1');
  fireEvent.changeText(screen.getByTestId('smart-question-note'), 'try later');
  await press('smart-question-option-1');
  expect(screen.getByTestId('smart-question-custom-answer').props.value).toBe('try later');
  await press('smart-question-option-1');
  expect(screen.getByTestId('smart-question-option-1').props.accessibilityState.checked).toBe(true);
  await press('smart-question-submit');
  expect(mockActions.answerPrompt).toHaveBeenCalledTimes(1);
  expect(mockActions.answerPrompt).toHaveBeenCalledWith({ ...answerIds('action-code'), selections: ['no_code'], text: 'try later' });
});

test('Later code: ordinary words first still allow an explicit choice', async () => {
  openLaterCode('action-code');
  await press('smart-question-custom-toggle');
  fireEvent.changeText(screen.getByTestId('smart-question-custom-answer'), 'try later');
  await press('smart-question-option-1');
  expect(screen.getByTestId('smart-question-option-1').props.accessibilityState.checked).toBe(true);
  expect(screen.getByTestId('smart-question-note').props.value).toBe('try later');
  await press('smart-question-submit');
  expect(mockActions.answerPrompt).toHaveBeenCalledTimes(1);
  expect(mockActions.answerPrompt).toHaveBeenCalledWith({ ...answerIds('action-code'), selections: ['no_code'], text: 'try later' });
});

test('Later code: free text code and note are mutually exclusive', async () => {
  openLaterCode('input');
  const input = screen.getByTestId('smart-question-free-text');
  const note = screen.getByTestId('smart-question-note');
  fireEvent.changeText(input, 'EXAMPLE');
  expect(note.props.editable).toBe(false);
  fireEvent.changeText(input, '');
  fireEvent.changeText(note, 'try later');
  expect(input.props.editable).toBe(false);
  await press('smart-question-submit');
  expect(mockActions.answerPrompt).toHaveBeenCalledTimes(1);
  expect(mockActions.answerPrompt).toHaveBeenCalledWith({ ...answerIds('input'), text: 'try later' });
});

test('Later sends the action code alone and keeps choices available after clearing it', async () => {
  openLaterCode('action-code');
  const code = screen.getByTestId('smart-question-code');
  fireEvent.changeText(code, 'EXAMPLE');
  expect(screen.getByTestId('smart-question-custom-toggle')).toBeDisabled();
  expect(screen.getByTestId('smart-question-option-1')).toBeDisabled();
  fireEvent.changeText(code, '');
  expect(screen.getByTestId('smart-question-option-1')).not.toBeDisabled();
  fireEvent.changeText(code, 'EXAMPLE');
  await press('smart-question-submit');
  expect(mockActions.answerPrompt).toHaveBeenCalledTimes(1);
  expect(mockActions.answerPrompt).toHaveBeenCalledWith({ ...answerIds('action-code'), text: 'EXAMPLE' });
});

test('Later sends a free text code on its own after clearing ordinary words', async () => {
  openLaterCode('input');
  const input = screen.getByTestId('smart-question-free-text');
  const note = screen.getByTestId('smart-question-note');
  fireEvent.changeText(note, 'try later');
  expect(input.props.editable).toBe(false);
  fireEvent.changeText(note, '');
  fireEvent.changeText(input, 'EXAMPLE');
  await press('smart-question-submit');
  expect(mockActions.answerPrompt).toHaveBeenCalledTimes(1);
  expect(mockActions.answerPrompt).toHaveBeenCalledWith({ ...answerIds('input'), text: 'EXAMPLE' });
});

test('lane dismissal handles Skip and close without sending an answer', async () => {
  const dismiss = jest.fn();
  const view = render(<QuestionDeckCard embedded onLaneDismiss={dismiss} />);
  await press('questions-skip');
  expect(dismiss).toHaveBeenCalledTimes(1);
  expect(mockActions.answerPrompt).not.toHaveBeenCalled();
  view.unmount();
  questionCardStore.reset();
  render(<QuestionDeckCard embedded onLaneDismiss={dismiss} />);
  await press('questions-close');
  expect(dismiss).toHaveBeenCalledTimes(2);
  expect(mockActions.answerPrompt).not.toHaveBeenCalled();
});

test('a lane question answer still submits exactly once', async () => {
  const dismiss = jest.fn();
  render(<QuestionDeckCard embedded onLaneDismiss={dismiss} />);
  fireEvent.press(screen.getByTestId('questions-option-1'));
  await press('questions-submit');
  expect(mockActions.answerPrompt).toHaveBeenCalledTimes(1);
  expect(dismiss).not.toHaveBeenCalled();
});

test('lane question fold reopens the same page and keeps the multi-question count', async () => {
  const { laneQuestionCardStore } = require('../../src/components/questions/questionCardStore');
  const { readableLanesFixture } = require('../../src/harness/readableLanesFixture');
  const { applyWorkLanesInventory, initialPentacleStreamState } = require('pentacle-chat-core');
  const { selectLaneCardViewModels } = require('../../src/services/workLanes');
  const LanesOverlay = require('../../src/components/lanes/LanesOverlay').default;
  const fixture = readableLanesFixture('full'), lane = fixture.inventory.lanes[3], show = fixture.shows[lane.lane_id];
  laneQuestionCardStore(lane.lane_id).reset();
  lane.lead.stream_id = SESSION_B;
  for (const member of [...(lane.members ?? []), ...show.members]) member.open_questions = { count: 0, first_question_id: null };
  lane.members[0].open_questions = { count: 2, first_question_id: 'q-one' };
  show.members[0].open_questions = { count: 2, first_question_id: 'q-one' };
  show.projection = lane;
  mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [durableQuestion(SESSION_B, 'one'), durableQuestion(SESSION_B, 'two')] });
  const projected = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  mockState = { ...mockState, workLanes: projected.workLanes };
  render(<LanesOverlay lanes={selectLaneCardViewModels(projected)} inventory={projected.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async (id: string) => fixture.shows[id])} />);
  fireEvent.press(screen.getByTestId(`lane-row-${lane.lane_id}`)); await act(async () => { await flush(); });
  expect(await screen.findByTestId('questions-counter')).toHaveTextContent('QUESTION 1 / 2');
  await press('questions-skip');
  expect(screen.getByTestId('lane-open-questions')).toHaveTextContent(/2 open questions/);
  expect(mockActions.answerPrompt).not.toHaveBeenCalled();
  await press('lane-open-questions');
  expect(screen.getByTestId('questions-counter')).toHaveTextContent('QUESTION 1 / 2');
  await press('questions-close');
  expect(screen.getByTestId('lane-open-questions')).toHaveTextContent(/2 open questions/);
  await press('lane-open-questions');
  fireEvent.press(screen.getByTestId('questions-option-1')); await press('questions-submit');
  expect(mockActions.answerPrompt).toHaveBeenCalledTimes(1);
});

test('the embedded lane question adds no horizontal separators', () => {
  const { StyleSheet, View } = require('react-native');
  render(<QuestionDeckCard embedded onLaneDismiss={() => {}} />);
  const card = screen.getByTestId('question-deck-card');
  const rules = card.findAllByType(View).filter((node: any) => {
    const style = StyleSheet.flatten(node.props.style) ?? {};
    return style.borderTopWidth > 0 || style.borderBottomWidth > 0;
  });
  expect(rules).toHaveLength(0);
});

test('switched Later keeps presets and opens Threads without posting question text', async () => {
  mockState = baseState({ sessions: [session(SESSION_B, 'Review'), session('home:assistant', 'Home', {
    session_kind: 'assistant_composite', capabilities: { thread_home_v2: true },
  })], notifications: [snoozable('review', null)] });
  mockActions.sendMessage = jest.fn();
  mockActions.snoozePrompt = jest.fn();
  render(<QuestionDeckCard />);
  await press('question-later');
  expect(screen.getByText('1 hour')).toBeTruthy();
  expect(screen.queryByText('Something else')).toBeNull();
  fireEvent.press(screen.getByText('Open Threads'));
  expect(require('expo-router').useRouter().push).toHaveBeenCalledWith('/(tabs)/threads');
  expect(mockActions.sendMessage).not.toHaveBeenCalled();
  expect(mockActions.snoozePrompt).not.toHaveBeenCalled();
});

test('Later opens an editable assistant draft for a verified home question without resolving it', async () => {
  const { setDraft, useComposerDraft } = require('../../src/services/composerDrafts');
  const { Text } = require('react-native');
  const record = snoozable('home', null);
  setDraft('home:assistant', 'Existing draft');
  const Draft = () => <Text testID="assistant-draft">{useComposerDraft('home:assistant')[0]}</Text>;
  mockState = baseState({ sessions: [session(SESSION_B, 'Review'), session('home:assistant', 'Home', {
    session_kind: 'assistant_composite', capabilities: { thread_home_v2: true, protected_home_v1: true },
  })], notifications: [{ ...record, question: { ...record.question, assistant_home: true } }] });
  mockActions.sendMessage = jest.fn();
  mockActions.snoozePrompt = jest.fn();
  render(<><QuestionDeckCard /><Draft /></>);
  await press('question-later');
  expect(screen.getByText('1 hour')).toBeTruthy();
  fireEvent.press(screen.getByText('Open Assistant'));
  expect(require('expo-router').useRouter().push).toHaveBeenCalledWith('/(tabs)/assistant');
  expect(screen.getByTestId('assistant-draft')).toHaveTextContent(/^Existing draft\s+Discuss when to revisit question q-home\.$/);
  expect(mockActions.sendMessage).not.toHaveBeenCalled();
  expect(mockActions.snoozePrompt).not.toHaveBeenCalled();
  act(() => setDraft('home:assistant', ''));
});

test('Open Assistant leaves an unfinished thread reply alone and says so', async () => {
  const { holdDraft, setDraft, useComposerDraft } = require('../../src/services/composerDrafts');
  const { Text } = require('react-native');
  const record = snoozable('home', null);
  setDraft('home:assistant', 'Unfinished reply');
  const Draft = () => <Text testID="assistant-draft">{useComposerDraft('home:assistant')[0]}</Text>;
  mockState = baseState({ sessions: [session(SESSION_B, 'Review'), session('home:assistant', 'Home', {
    session_kind: 'assistant_composite', capabilities: { thread_home_v2: true, protected_home_v1: true },
  })], notifications: [{ ...record, question: { ...record.question, assistant_home: true } }] });
  const push = require('expo-router').useRouter().push;
  push.mockClear();
  const stop = holdDraft('home:assistant', () => false);
  render(<><QuestionDeckCard /><Draft /></>);
  await press('question-later');
  fireEvent.press(screen.getByText('Open Assistant'));
  expect(screen.getByText('Finish or cancel the thread reply first.')).toBeTruthy();
  expect(screen.getByTestId('assistant-draft')).toHaveTextContent('Unfinished reply');
  expect(push).not.toHaveBeenCalled();
  stop();
  fireEvent.press(screen.getByText('Open Assistant'));
  expect(push).toHaveBeenCalledWith('/(tabs)/assistant');
  act(() => setDraft('home:assistant', ''));
});


test('an exact thread question card never opens another pending question when the selected IDs disappear', () => {
  mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [
    durableQuestion(SESSION_B, 'target'), durableQuestion(SESSION_B, 'other'),
  ] });
  const close = jest.fn();
  const view = render(<QuestionDeckCard notificationId="target" exactQuestionId="q-target" onClose={close} />);
  expect(screen.getByText('Prompt for target?')).toBeTruthy();
  expect(screen.queryByText('Prompt for other?')).toBeNull();
  act(() => { mockState = { ...mockState, notifications: [durableQuestion(SESSION_B, 'other')] }; notify(); });
  expect(screen.getByText('Question unavailable')).toBeTruthy();
  expect(screen.queryByText('Prompt for other?')).toBeNull();
  expect(screen.queryByTestId('questions-submit-label')).toBeNull();
  fireEvent.press(screen.getByTestId('questions-close'));
  expect(close).toHaveBeenCalledTimes(1);
  view.rerender(<QuestionDeckCard notificationId="other" exactQuestionId="q-target" onClose={close} />);
  expect(screen.getByText('Question unavailable')).toBeTruthy();
  expect(screen.queryByText('Prompt for other?')).toBeNull();
});

describe('long answer caret', () => {
  const lines = Array.from({ length: 48 }, (_, i) => `Line ${i + 1}`).join('\n');
  const original = () => notificationFor({
    ...fixtureCard('decision'), title: 'Cedar decision', body: 'Select a path.',
    options: [{ label: 'Short', value: 'short' }, { label: 'Long', value: 'long' }],
    card: { v: 1, kind: 'decision' },
  }, { allow_custom: true });
  const frame = () => act(() => { jest.advanceTimersByTime(40); });
  const input = () => screen.getByTestId('questions-own');

  function open() {
    const row = original();
    mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: [row] });
    render(<QuestionDeckCard embedded />);
    const body = screen.UNSAFE_getAllByType(ScrollView).find(node => node.props.testID === 'questions-scroll')!;
    const end = body.instance.scrollToEnd as jest.Mock;
    const field = input();
    const layout = (height: number) => {
      fireEvent(field, 'layout', { persist: () => undefined, nativeEvent: { layout: { x: 0, y: 194, width: 300, height } } });
      frame();
    };
    layout(44);
    fireEvent(field, 'focus', { nativeEvent: { target: 42 } });
    frame();
    end.mockClear();
    return { row, field, end, layout, viewport: StyleSheet.flatten(body.props.style).maxHeight as number };
  }

  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  test('new lines reveal the growing field after its initial focus scroll', () => {
    const { field, layout, end } = open();
    fireEvent.changeText(field, 'One\nTwo');
    layout(56);
    expect(end).toHaveBeenCalledWith({ animated: false });
    end.mockClear();
    fireEvent.changeText(field, 'One\nTwo\nThree');
    layout(72);
    expect(end).toHaveBeenCalledWith({ animated: false });
  });

  test('a multiline paste leaves the native caret inside the card viewport', () => {
    const { field, viewport, layout, end } = open();
    fireEvent.changeText(field, lines);
    const style = StyleSheet.flatten(input().props.style);
    const full = 48 * style.lineHeight + 2 * style.paddingVertical;
    const height = Math.min(full, style.maxHeight ?? Infinity);
    layout(height);
    expect(input().props.value).toBe(lines);
    expect(height + 20).toBeLessThanOrEqual(viewport);
    expect(input().props.scrollEnabled).not.toBe(false);
    expect(end).toHaveBeenCalledWith({ animated: false });
  });

  test('a middle edit keeps native selection and does not jump to the last line', () => {
    const { field, layout, end } = open();
    fireEvent.changeText(field, lines);
    const height = StyleSheet.flatten(input().props.style).maxHeight ?? 790;
    layout(height);
    end.mockClear();
    const at = lines.indexOf('Line 24') + 4;
    fireEvent(field, 'selectionChange', { nativeEvent: { selection: { start: at, end: at } } });
    const edited = lines.slice(0, at) + ' middle' + lines.slice(at);
    fireEvent.changeText(field, edited);
    layout(height);
    expect(input()).toBe(field);
    expect(input().props.value).toBe(edited);
    expect(input().props.selection).toBeUndefined();
    expect(end).not.toHaveBeenCalled();
  });

  test('a refresh and sibling preserve the editor without repeating the focus scroll', () => {
    const { row, field, layout, end } = open();
    fireEvent.changeText(field, lines);
    layout(StyleSheet.flatten(input().props.style).maxHeight ?? 790);
    const scroller = screen.getByTestId('questions-scroll');
    end.mockClear();
    const sibling = notificationFor({ ...fixtureCard('routine'), id: 'second' });
    for (const body of ['Select a path again.', 'Check your path.']) {
      act(() => { mockState = { ...mockState, notifications: [{ ...row, body }, sibling] }; notify(); });
      frame();
      expect(screen.getByTestId('questions-body')).toHaveTextContent(body);
      expect(screen.getByTestId('questions-scroll')).toBe(scroller);
      expect(input()).toBe(field);
      expect(input().props.value).toBe(lines);
      expect(end).not.toHaveBeenCalled();
    }
  });

  test('a short note still permits a choice without submitting', () => {
    const { field, end, layout } = open();
    fireEvent.changeText(field, 'One');
    layout(44);
    fireEvent.press(screen.getByTestId('questions-option-2'));
    frame();
    expect(input().props.value).toBe('One');
    expect(screen.getByTestId('questions-option-2').props.accessibilityState.checked).toBe(true);
    expect(mockActions.answerPrompt).not.toHaveBeenCalled();
    expect(end).not.toHaveBeenCalled();
  });

  test('a late layout after blur does not move the card', () => {
    const { field, end, layout } = open();
    fireEvent.changeText(field, 'One\nTwo');
    fireEvent(field, 'blur', { nativeEvent: { target: 42 } });
    layout(56);
    expect(end).not.toHaveBeenCalled();
  });
});
