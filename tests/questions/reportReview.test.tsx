import React from 'react';
import { answerIds } from './fixtures';
import { cosmic, getActiveTheme, light, setActiveTheme } from '../../constants/themes';
import QuestionDeckCard from '../../src/components/questions/QuestionDeckCard';
import { cards } from '../fixtures/typed_cards_report_v1.json';
import { isVoiceEligible } from '../../src/components/questions/voice/useVoiceAnswers';
import { buildDaemonQuestionAnswer } from '../../src/services/daemonQuestionAnswer';
import {
  act, deckOf, fireEvent, flush, harness, joined, notificationFor, notify, press, render, resetHarness, screen,
} from './typedHarness';
import { selectQuestionDeck } from '../../src/components/questions/questionSelectors';

jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => ({ useRouter: () => require('./typedHarness').harness.router }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../src/services/chatOpenNavigation', () => ({ performChatOpenNavigation: jest.fn() }));
jest.mock('../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => 'ZX-9942') }));
jest.mock('../../src/services/pentacleStream', () => {
  // typedHarness is still loading when this factory first runs: read it at call time.
  const h = () => require('./typedHarness').harness;
  return {
    ...jest.requireActual('../../src/services/pentacleStream'),
    sendPentacleAssetCommand: (msg: any) => mockCommand(msg),
    subscribePentacleAssetFrames: (fn: any) => {
      (globalThis as any).reportListeners ??= new Set();
      (globalThis as any).reportListeners.add(fn);
      return () => (globalThis as any).reportListeners.delete(fn);
    },
    fetchBlobBase64: (...args: unknown[]) => h().blobs(...args),
    usePentacleStreamActions: () => h().actions,
    usePentacleStreamSelector: (selector: (state: any) => unknown) => {
      const ReactActual = require('react');
      const [, update] = ReactActual.useReducer((n: number) => n + 1, 0);
      ReactActual.useEffect(() => { h().listeners.add(update); return () => { h().listeners.delete(update); }; }, []);
      return selector(h().state);
    },
    usePentacleStreamSelectorWhen: (_enabled: boolean, selector: (state: any) => unknown) => selector(h().state),
  };
});

beforeEach(() => resetHarness());
jest.mock('../../src/services/questionDictation', () => ({
  productionDictation: () => mockMic, dictationMessage: () => 'Try recording again',
}));
const mockMic = { start: jest.fn(), stop: jest.fn(), cancel: jest.fn(async () => {}),
  poll: () => ({ level: 0.5 }), elapsedMs: () => 1000 };
const mockCommand = jest.fn();
const fixture = cards[0];
const ref = fixture.card.report;
const asset = { ...ref, content_type: 'report', producer: 'Reviewer', updated_at: '2026-12-10T12:34:56Z',
  body: { title: 'Full report', sections: [{ id: 's', title: 'Results', blocks: [
    { type: 'para', id: 'b', runs: ['A detail'] }, { type: 'para', id: 'c', runs: ['Another detail'] },
  ] }] } };
const comment = (id: number, body = 'One detail') => ({
  asset_id: ref.asset_id, section_id: 's', block_id: 'b', comment_id: String(id), body, resolved: false,
});
let comments: ReturnType<typeof comment>[];
let publication = asset;
beforeEach(() => {
  comments = [];
  publication = asset;
  mockMic.start.mockReset().mockResolvedValue(undefined);
  mockMic.stop.mockReset().mockResolvedValue('Spoken words');
  mockCommand.mockReset().mockImplementation(async msg => {
    switch (msg.type) {
      case 'asset.get': return { asset: publication };
      case 'asset.comments.list': return { asset: publication, comments };
      case 'asset.comment.add': {
        const added = comment(comments.length + 1, msg.body);
        comments = [...comments, added];
        return { comment: added };
      }
      case 'asset.comment.delete': comments = comments.filter(c => c.comment_id !== msg.comment_id); return {};
      default: throw new Error(msg.type);
    }
  });
});
afterEach(() => { delete (globalThis as any).__PENTACLE_EXPO_CONFIG__; });
async function open(lane = false) {
  deckOf([fixture]);
  harness.state.connected = true;
  render(<QuestionDeckCard embedded {...(lane ? { laneId: 'lane', laneQuestionIds: ['q-review-report'] } : {})} />);
  await act(flush);
}
const change = (text: string) => fireEvent.changeText(screen.getByTestId('report-review-field'), text);
function expectAnswer(selection: string, text?: string) {
  const args = { selections: [selection], ...(text ? { text } : {}) };
  expect(harness.actions.answerPrompt.mock.calls).toEqual([[{ ...answerIds('review-report'), ...args }]]);
  const { questionId, ...answer } = harness.actions.answerPrompt.mock.calls[0][0];
  expect(buildDaemonQuestionAnswer({ request_id: 'r', question_id: questionId, ...answer })).toEqual({
    type: 'prompt.answer', request_id: 'r', question_id: 'q-review-report', ...args,
  });
  for (const [msg] of mockCommand.mock.calls) {
    expect(msg).toMatchObject({ stream_id: ref.stream_id, asset_id: ref.asset_id });
    expect(['asset.get', 'asset.comments.list', 'asset.comment.add', 'asset.comment.delete']).toContain(msg.type);
  }
  expect(harness.actions.sendMessage).not.toHaveBeenCalled();
}
async function update(row = publication) {
  await act(async () => {
    for (const listener of (globalThis as any).reportListeners) listener({ ...row, type: 'asset.update' });
    await flush();
  });
}
it.each([true, false])('draws the report tile, excludes voice answers and accepts (lane=%s)', async lane => {
  await open(lane);
  expect(joined()).toContain('REVIEW · REPORT');
  expect(joined()).toContain(ref.title);
  expect(joined()).not.toContain('A detail');
  expect(screen.queryByTestId('questions-skip')).toBeNull();
  expect(isVoiceEligible(selectQuestionDeck(harness.state)[0])).toBe(false);
  await press('report-accept');
  expectAnswer('accept');
  expect(joined()).toContain('Accepted');
});
it.each([true, false])('rejects with a required reason (spoken=%s)', async spoken => {
  await open();
  await press('report-reject');
  expect(screen.getByTestId('report-review-send')).toBeDisabled();
  expect(screen.getByTestId('report-review-document')).toBeTruthy();
  if (spoken) {
    await press('report-review-mic');
    expect(screen.getByTestId('voice-recording-strip')).toBeTruthy();
    expect(screen.queryByTestId('report-review-field')).toBeNull();
  } else change('Fix the title');
  await press('report-review-send');
  const reason = spoken ? 'Spoken words' : 'Fix the title';
  expectAnswer('reject', reason);
  expect(joined()).toContain('Rejected');
  expect(joined()).toContain(reason);
});
it.each([1, 3])('uses existing comments, selects first, follows up, and submits exactly %i', async count => {
  await open();
  await press('report-open');
  expect(screen.queryByTestId('report-chip-rail')).toBeNull();
  expect(screen.queryByTestId('report-delete')).toBeNull();
  await press('report-block-b');
  expect(screen.queryByTestId('report-review-field')).toBeNull();
  await press('report-block-c');
  expect(screen.queryByTestId('report-plus-b')).toBeNull();
  await press('report-block-b');
  await press('report-plus-b');
  expect(joined()).not.toMatch(/Comment thread|Send comments to chat/);
  change('First note');
  await press('report-review-send');
  expect(screen.queryByTestId('report-review-field')).toBeNull();
  expect(screen.queryByTestId('report-bar-accept')).toBeNull();
  expect(screen.getByTestId('report-count-b').props.accessibilityLabel).toBe('1 comment');
  await press('report-block-b');
  expect(joined()).toContain('First note');
  if (count === 3) {
    await press('report-review-mic');
    await press('report-review-send');
    expect(comments[1].body).toBe('Spoken words');
    await press('report-count-b');
    change('Last note');
    await press('report-review-send');
  }
  await press('report-close');
  expect(screen.queryByTestId('report-accept')).toBeNull();
  await press('report-feedback');
  expectAnswer('feedback', count === 1 ? '1 comment' : '3 comments');
  expect(joined()).toContain('Feedback sent');
});
it('refreshes only this publisher, ignores resolved comments and restores Accept on deletion', async () => {
  await open();
  comments = [comment(1), { ...comment(2), resolved: true }];
  await update({ ...asset, stream_id: 'another:seat' });
  expect(screen.queryByTestId('report-feedback')).toBeNull();
  await update();
  await press('report-open');
  await press('report-count-b');
  await press('report-delete-comment-1');
  expect(screen.getByTestId('report-bar-accept')).toBeEnabled();
  expect(comments).toHaveLength(1);
});
it('fails closed after read failure and on republish', async () => {
  mockCommand.mockRejectedValueOnce(new Error('offline'));
  await open();
  expect(screen.getByTestId('report-accept')).toBeDisabled();
  await press('report-retry');
  expect(screen.getByTestId('report-accept')).toBeEnabled();
  publication = { ...asset, revision: 2 };
  await update();
  expect(screen.getByTestId('report-accept')).toBeDisabled();
  expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
});
it('cancels, handles a transcription error and drops a late result after leaving', async () => {
  await open();
  await press('report-reject');
  await press('report-review-mic');
  await press('voice-recording-strip-discard');
  expect(screen.getByTestId('report-review-field')).toBeTruthy();
  await press('report-review-mic');
  mockMic.stop.mockRejectedValueOnce(new Error('failed'));
  await press('report-review-send');
  expect(joined()).toContain('Try recording again');
  await press('report-review-mic');
  let finish!: (value: string) => void;
  mockMic.stop.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve; }));
  await press('report-review-send');
  await act(async () => { harness.state.notifications = []; notify(); await flush(); });
  await act(async () => { finish('old'); await flush(); });
  expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
});

it('keeps the ordinary answer form for a malformed report', async () => {
  deckOf([{ ...fixture, card: { ...fixture.card, report: { ...ref, revision: 0 } } }]);
  render(<QuestionDeckCard embedded />);
  expect(screen.queryByTestId('report-open')).toBeNull();
  fireEvent.press(screen.getByTestId('questions-option-1'));
  await press('questions-submit');
  expectAnswer('accept');
  expect(mockCommand).not.toHaveBeenCalled();
});

it('offers Later without Skip and snoozes without answering', async () => {
  deckOf([notificationFor(fixture, { snoozed_until: null })]);
  harness.state.connected = true;
  render(<QuestionDeckCard embedded />);
  await act(flush);
  await press('question-later');
  fireEvent.press(screen.getByText('1 hour'));
  await act(flush);
  expect(harness.actions.snoozePrompt).toHaveBeenCalledWith('q-review-report', expect.any(String));
  expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
});

it('keeps decisions unavailable on a failed or mismatched comments read, then recovers', async () => {
  mockCommand.mockResolvedValueOnce({ asset }).mockRejectedValueOnce(new Error('unavailable'));
  await open();
  expect(joined()).toContain('Could not load the report comments.');
  expect(screen.getByTestId('report-accept')).toBeDisabled();
  mockCommand.mockResolvedValueOnce({ asset }).mockResolvedValueOnce({ asset: { ...asset, stream_id: 'different:owner' }, comments: [] });
  await press('report-retry');
  expect(screen.getByTestId('report-accept')).toBeDisabled();
  comments = [comment(1)];
  await press('report-retry');
  expect(screen.getByTestId('report-feedback')).toBeEnabled();
  expect(screen.queryByTestId('report-accept')).toBeNull();
});

it('does not let a delayed initial read override newer comments', async () => {
  let finish!: (value: unknown) => void;
  mockCommand.mockResolvedValueOnce({ asset }).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await open();
  expect(screen.getByTestId('report-accept')).toBeDisabled();
  comments = [comment(1)];
  await update();
  await act(async () => { finish({ asset, comments: [] }); await flush(); });
  await press('report-open');
  await press('report-bar-feedback');
  expectAnswer('feedback', '1 comment');
});

it('never acknowledges a refused answer and permits retry', async () => {
  harness.actions.beginOptimisticQuestionAnswer.mockReturnValue('optimistic');
  harness.actions.answerPrompt.mockRejectedValueOnce(new Error('report_stale'));
  await open();
  await press('report-open');
  await press('report-bar-accept');
  expect(joined()).toContain('report_stale');
  expect(joined()).not.toContain('Accepted');
  expect(screen.queryByTestId('report-receipt')).toBeNull();
});

it('shows inline recording failures without writing a comment or answering', async () => {
  mockMic.start.mockRejectedValueOnce(new Error('mic'));
  await open();
  await press('report-open');
  await press('report-block-b');
  await press('report-plus-b');
  change('Draft');
  await press('report-review-mic');
  expect(joined()).toContain('Try recording again');
  expect(screen.getByTestId('report-review-field').props.value).toBe('Draft');
  expect(comments).toEqual([]);
  expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
});

it('retains a typed reason after a failed submission and keeps dictation in one field', async () => {
  harness.actions.beginOptimisticQuestionAnswer.mockReturnValue('optimistic');
  harness.actions.answerPrompt.mockRejectedValueOnce(new Error('offline'));
  await open();
  await press('report-reject');
  change('Pricing is incomplete');
  await press('report-review-send');
  expect(screen.getByTestId('report-review-field').props.value).toBe('Pricing is incomplete');
  await press('report-review-mic');
  await press('report-block-b');
  expect(screen.queryByTestId('report-plus-b')).toBeNull();
  expect(screen.getByTestId('voice-recording-strip')).toBeTruthy();
});

it('keeps the report viewer legible when the card is in the light theme', async () => {
  const original = getActiveTheme();
  try {
    setActiveTheme(light.name);
    await open();
    expect(screen.getByTestId('report-accept')).toHaveStyle({ backgroundColor: light.palette.green });
    await press('report-reject');
    expect(screen.getByTestId('report-review-field')).toHaveStyle({ color: cosmic.palette.text });
  } finally {
    act(() => { setActiveTheme(original.name); });
  }
});
