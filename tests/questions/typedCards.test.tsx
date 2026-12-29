import React from 'react';
import { Dimensions, StyleSheet, View } from 'react-native';
import { within } from '@testing-library/react-native';
import QuestionDeckCard from '../../src/components/questions/QuestionDeckCard';
import { answerIds, durableQuestion, SESSION_B } from './fixtures';
import {
  act, checked, deckOf, fireEvent, fixtureCard, flush, harness, inOrder, joined, notificationFor, notify, press, render, resetHarness, screen, texts,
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
afterEach(() => { delete (globalThis as any).__PENTACLE_EXPO_CONFIG__; });

const open = (id: string) => { deckOf([fixtureCard(id)]); return render(<QuestionDeckCard embedded />); };
const answered = () => harness.actions.answerPrompt.mock.calls.map(([args]) => args);

describe('each fixture card shows its parts in the order of its original', () => {
  const orders: Record<string, string[]> = {
    spend: ['APPROVAL · SPEND', 'Buy pentacle.bot on Porkbun?', '$14.93', 'today, for the first year', 'Renews at', 'Seller', 'Paid with', 'Before paying', 'Approve $14.93', 'RECOMMENDED', 'Don’t buy', 'Or type your answer…', 'Skip', 'Send'],
    send: ['APPROVAL · SEND', 'Send foreclosure batch to Christian?', 'To', 'How', 'File', 'Preview the file', '138 rows were', 'Send the full file', 'RECOMMENDED', 'Send only the 2,755 new rows', 'Don’t send it', 'Or type your answer…', 'Skip', 'Send'],
    limit: ['APPROVAL · LIMIT', 'Our Claude is at 79% of its 80% cap', '79%', 'of this week used', 'Cap 80%', '90%', 'At 80%, front-desk', 'Raise to 90% until Wednesday', 'RECOMMENDED', 'Keep 80%', 'Set another cap', '85%', 'Or type your answer…', 'Skip', 'Send'],
    permission: ['APPROVAL · PERMISSION', 'Estes janitorial bid', 'Matt’s job times out about 6:18 PM', 'File', 'Our rule', 'If read', 'It is published to every bidder', 'Read and use it', 'RECOMMENDED', 'Applies to', 'This bid only', 'Every openly posted bid', 'Do not read; hold this proposal', 'Ask Matt first', 'Skip', 'Send'],
    routine: ['APPROVAL · ROUTINE', 'Start this P2S print?', 'light_test_both_one_plate', '47 min 43 s', 'Start only if', 'You are home', 'The bed is clear', 'The filament and slot match', 'Start print approves only', 'Start print', 'Don’t start', 'Or type your answer…', 'Skip', 'Send'],
    decision: ['DECISION', 'Lanes: how should a finished lane come back?', 'When every goal in a lane', 'A · Reopen by itself', 'RECOMMENDED', 'B · Reopen by hand', 'Why A', 'The lane then always follows', 'Or type your answer…', 'Skip', 'Send'],
    'decision-pictures': ['DECISION', 'Which lane list layout?', 'Your mocks draw four list layouts', 'Current steps', '1st · building', 'Steps + mini bars', 'Compact one bar', 'Current steps, shown larger', 'Or type your answer…', 'Skip', 'Send'],
    action: ['ACTION', 'Unlock your iPhone for the app update', 'The new signed Pentacle build', 'Unlock your iPhone', 'Keep it unlocked for a few minutes', 'Tap Unlocked', 'Or do it later', 'In 1 hour', 'Tomorrow morning', 'Pick a time', 'Unlocked', 'The current build stays available', 'Or type your answer…', 'Skip', 'Send'],
    'action-code': ['ACTION · CODE', 'Claude sign-in code (second host)', 'Open the sign-in page and sign in', 'If the page shows a code, paste it here', 'Open the sign-in page', 'Paste the code', 'PASTE', 'It showed no code', 'Skip', 'Send code'],
    input: ['INPUT', 'Size of the hole the nut fits into', 'The inside diameter of the hole', 'mm', 'in', 'No calipers?', 'Give the marked size', 'Or type your answer…', 'Skip', 'Send'],
    check: ['CHECK', 'Did the daemon-health test push reach your phone?', 'Look for this, sent 12:47 AM', 'TEST — Daemon health', 'Daemon active: unavailable.', 'Pentacle is actually up', 'Why you', 'Only your phone can show', 'Yes, it arrived', 'No, nothing arrived', 'Not sure', 'Say what you saw…', 'Skip', 'Send'],
    review: ['REVIEW · DESIGN', 'Review South Park baseline', 'LEADS', '1 / 8', 'Changed since revision 2', 'Now starts at Leads', 'Eight screens, up from seven', 'Approve these eight screens', 'Give feedback', 'Approve all 8 screens'],
  };
  it.each(Object.entries(orders))('%s', (id, parts) => {
    deckOf([notificationFor(fixtureCard(id), { allow_custom: true })]);
    render(<QuestionDeckCard embedded />);
    inOrder(parts);
  });

  describe('a text block with a label', () => {
    const run = (id: string, testID: string) => {
      open(id);
      const out: string[] = [];
      const walk = (n: any) => { if (typeof n === 'string') out.push(n); else if (n?.children) n.children.forEach(walk); };
      walk(screen.getByTestId(testID));
      return out.join('');
    };
    it('leads the paragraph in bold, with a colon unless the label ends in punctuation', () => {
      expect(run('input', 'questions-after-block-0-text')).toBe('No calipers? Give the marked size of the largest drill bit whose smooth end slips in by hand to the depth the nut needs to reach.');
      expect(run('check', 'questions-block-2-text')).toMatch(/^Why you: Only your phone can show/);
    });
    it('stays a small heading above the paragraph on a decision, as drawn', () => {
      expect(run('decision', 'questions-after-block-0-text')).toMatch(/^Why AThe lane then always follows/);
    });
  });

  it('shows the body only when a card has no blocks', () => {
    const source = fixtureCard('spend');
    source.card.blocks = [];
    deckOf([source]);
    render(<QuestionDeckCard embedded />);
    expect(joined()).toContain('First year $14.93, then $52.01');
    expect(joined()).not.toContain('Renews at');
  });
  it('does not repeat the body when blocks are shown', () => {
    open('spend');
    expect(joined()).not.toContain('First year $14.93, then $52.01');
  });
  it('draws the amount and its facts in one box and the meter marks', () => {
    open('spend');
    expect(screen.getByTestId('questions-block-0-amount')).toBeTruthy();
    cleanup();
    open('limit');
    expect(screen.getByTestId('questions-block-0-meter-cap')).toBeTruthy();
    expect(screen.getByTestId('questions-block-0-meter-proposed')).toBeTruthy();
  });
});

function cleanup() { screen.unmount(); }

describe('options', () => {
  it('shows the recommendation selected on first display, without counting it as an answer', () => {
    open('spend');
    expect(checked('questions-option-1')).toBe(true);
    expect(checked('questions-option-2')).toBe(false);
    expect(screen.getByTestId('questions-typed-send').props.accessibilityState.disabled).toBe(false);
  });
  it('sends a pristine recommendation with one press of Send on that card', async () => {
    open('spend');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('spend'), selections: ['approve'] }]);
  });
  it('starts a check card unselected with Send disabled', () => {
    open('check');
    for (const id of [1, 2, 3]) expect(checked(`questions-option-${id}`)).toBe(false);
    expect(screen.getByTestId('questions-typed-send').props.accessibilityState.disabled).toBe(true);
  });
  it('typing an own answer clears the selection and sends the text alone', async () => {
    open('spend');
    fireEvent.changeText(screen.getByTestId('questions-own'), 'Buy it, but the .com');
    expect(checked('questions-option-1')).toBe(false);
    expect(screen.getByTestId('questions-own').props.placeholder).toBe('Or type your answer…');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('spend'), text: 'Buy it, but the .com' }]);
  });
  it('keeps an explicit option while editing a note and submits both once', async () => {
    open('send');
    fireEvent.press(screen.getByTestId('questions-option-2'));
    fireEvent.changeText(screen.getByTestId('questions-own'), 'after');
    fireEvent.changeText(screen.getByTestId('questions-own'), 'after review');
    const selected = checked('questions-option-2');
    await press('questions-typed-send');
    expect({ selected, frames: answered() }).toEqual({
      selected: true, frames: [{ ...answerIds('send'), selections: ['new_only'], text: 'after review' }],
    });
  });
  it('picking an option after typing keeps the text as a note', async () => {
    open('send');
    fireEvent.changeText(screen.getByTestId('questions-own'), 'and cc Matt');
    fireEvent.press(screen.getByTestId('questions-option-2'));
    expect(screen.getByTestId('questions-own').props.value).toBe('and cc Matt');
    expect(screen.getByTestId('questions-own').props.placeholder).toBe('Add a note…');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('send'), selections: ['new_only'], text: 'and cc Matt' }]);
  });
  it('shows grouped options as one row with chips, the recommended chip selected first', async () => {
    open('permission');
    expect(screen.getByTestId('questions-group-Read and use it')).toBeTruthy();
    expect(checked('questions-chip-1')).toBe(true);
    expect(checked('questions-chip-2')).toBe(false);
    fireEvent.press(screen.getByTestId('questions-chip-2'));
    expect(checked('questions-chip-2')).toBe(true);
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('permission'), selections: ['read_always'] }]);
  });
  it('bounds the number stepper and sends the number with its unit', async () => {
    open('limit');
    expect(screen.getByTestId('questions-entry-value')).toHaveTextContent('85%');
    fireEvent.press(screen.getByTestId('questions-entry-up'));
    expect(screen.getByTestId('questions-entry-value')).toHaveTextContent('90%');
    for (let i = 0; i < 6; i++) fireEvent.press(screen.getByTestId('questions-entry-up'));
    expect(screen.getByTestId('questions-entry-value')).toHaveTextContent('100%');
    expect(checked('questions-option-3')).toBe(true);
    fireEvent.changeText(screen.getByTestId('questions-own'), 'until Friday');
    expect(checked('questions-option-3')).toBe(true);
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('limit'), selections: ['other_cap'], text: '100%\nuntil Friday' }]);
  });
  it('shows picture options as tiles with the picked one larger', async () => {
    open('decision-pictures');
    expect(screen.getByTestId('questions-zoom')).toBeTruthy();
    fireEvent.press(screen.getByTestId('questions-option-3'));
    expect(joined()).toContain('Compact one bar, shown larger');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('decision-pictures'), selections: ['compact'] }]);
  });
  it('leaves a card answerable when its pictures fail to load', async () => {
    harness.blobs.mockRejectedValue(new Error('no blob'));
    open('decision-pictures');
    await act(async () => { await flush(); });
    expect(screen.getAllByText('Picture unavailable').length).toBeGreaterThan(0);
    fireEvent.press(screen.getByTestId('questions-option-2'));
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('decision-pictures'), selections: ['steps_bars'] }]);
  });
  it('draws the placeholder when a returned picture cannot be decoded', async () => {
    harness.blobs.mockResolvedValue({ content_b64: 'bm90IGFuIGltYWdl' });
    open('decision-pictures');
    await act(async () => { await flush(); });
    const images = screen.getAllByTestId(/-image$/);
    expect(images.length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Picture unavailable')).toHaveLength(0);
    images.forEach((image) => fireEvent(image, 'error'));
    expect(screen.queryAllByTestId(/-image$/)).toHaveLength(0);
    expect(screen.getAllByText('Picture unavailable').length).toBeGreaterThan(0);
    fireEvent.press(screen.getByTestId('questions-option-2'));
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('decision-pictures'), selections: ['steps_bars'] }]);
  });
});

describe('footers', () => {
  it.each([
    ['routine', 2, 'refuse'], ['action', 1, 'done'], ['action-code', 1, 'no_code'],
    ['spend', 1, 'approve'], ['check', 3, 'unsure'], ['decision-pictures', 3, 'compact'],
  ] as const)('%s: an explicit choice waits for Send and keeps the note', async (id, index, value) => {
    open(id);
    await press(`questions-option-${index}`);
    fireEvent.changeText(screen.getByTestId('questions-own'), 'only after review');
    expect(checked(`questions-option-${index}`)).toBe(true);
    expect(answered()).toEqual([]);
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds(id), selections: [value], text: 'only after review' }]);
  });
  it.each(['routine', 'action', 'action-code', 'input'])('%s: text alone sends no choice', async id => {
    open(id);
    fireEvent.changeText(screen.getByTestId('questions-own'), 'Please wait');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds(id), text: 'Please wait' }]);
  });
  it('changes, clears and reselects the choice without losing the words', async () => {
    open('routine');
    fireEvent.changeText(screen.getByTestId('questions-own'), 'after lunch');
    await press('questions-option-2');
    await press('questions-option-1');
    expect(checked('questions-option-2')).toBe(false);
    await press('questions-option-1');
    expect(checked('questions-option-1')).toBe(false);
    expect(screen.getByTestId('questions-own').props.value).toBe('after lunch');
    await press('questions-option-1');
    fireEvent.changeText(screen.getByTestId('questions-own'), '');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('routine'), selections: ['start'] }]);
  });
  it('keeps multiple choices in option order through edits and deselection', async () => {
    const source = fixtureCard('decision-pictures');
    source.response_mode = 'multi_choice';
    delete source.card.recommended;
    deckOf([source]);
    render(<QuestionDeckCard embedded />);
    await press('questions-option-3');
    fireEvent.changeText(screen.getByTestId('questions-own'), 'compare');
    await press('questions-option-1');
    await press('questions-option-2');
    await press('questions-option-1');
    fireEvent.changeText(screen.getByTestId('questions-own'), 'compare these');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('decision-pictures'), selections: ['steps_bars', 'compact'], text: 'compare these' }]);
  });
  it('keeps the code in its own send path with no Later, option or note', async () => {
    open('action-code');
    expect(screen.queryByTestId('questions-later')).toBeNull();
    expect(screen.getByTestId('questions-typed-send')).toBeDisabled();
    await press('questions-paste');
    expect(screen.getByTestId('questions-code').props.value).toBe('ZX-9942');
    expect(screen.getByTestId('questions-option-1')).toBeDisabled();
    expect(screen.getByTestId('questions-own').props.editable).toBe(false);
    expect(screen.getByTestId('questions-typed-send')).toHaveTextContent('Send code');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('action-code'), text: 'ZX-9942' }]);
  });
  it('keeps the separate reply available when a code is cleared', async () => {
    open('action-code');
    fireEvent.changeText(screen.getByTestId('questions-code'), 'partial');
    fireEvent.changeText(screen.getByTestId('questions-code'), '');
    fireEvent.changeText(screen.getByTestId('questions-own'), 'try later');
    expect(screen.getByTestId('questions-code').props.editable).toBe(false);
    await press('questions-option-1');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('action-code'), selections: ['no_code'], text: 'try later' }]);
  });
  it('action with a number input: the unit goes with the value', async () => {
    const source = fixtureCard('action-code');
    source.card.input = { type: 'number', units: ['mm', 'in'] };
    deckOf([source]);
    render(<QuestionDeckCard embedded />);
    expect(screen.queryByTestId('questions-code')).toBeNull();
    fireEvent.changeText(screen.getByTestId('questions-input'), '8');
    await press('questions-unit-in');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('action-code'), text: '8 in' }]);
  });
  it('input: the button repeats the value and unit, and a note goes on a second line', async () => {
    open('input');
    expect(screen.getByTestId('questions-typed-send').props.accessibilityState.disabled).toBe(true);
    fireEvent.changeText(screen.getByTestId('questions-input'), '8');
    expect(screen.getByTestId('questions-typed-send')).toHaveTextContent('Send 8 mm');
    fireEvent.press(screen.getByTestId('questions-unit-in'));
    expect(screen.getByTestId('questions-typed-send')).toHaveTextContent('Send 8 in');
    fireEvent.changeText(screen.getByTestId('questions-own'), 'from the drill bit');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('input'), text: '8 in\nfrom the drill bit' }]);
  });
  it('Skip sends the existing skip answer for the card', async () => {
    deckOf([notificationFor(fixtureCard('spend'), { allow_custom: true })]);
    render(<QuestionDeckCard embedded />);
    await press('questions-option-2');
    fireEvent.changeText(screen.getByTestId('questions-own'), 'leave this here');
    await press('questions-skip');
    expect(answered()).toEqual([{ ...answerIds('spend'), text: 'Skipped by operator' }]);
  });
});

describe('one Send, one question', () => {
  it.each([{ width: 320, height: 568, fontScale: 2, expire: true }, { width: 390, height: 844, fontScale: 1, expire: false }])(
    'reserves a quiet receipt above the next embedded card and clears it on the last answer (%o)', async ({ width, height, fontScale, expire }) => {
    jest.useFakeTimers();
    const window = Dimensions.get('window');
    const display = Dimensions.get('screen');
    act(() => Dimensions.set({ window: { ...window, width, height, fontScale }, screen: { ...display, width, height, fontScale } }));
    try {
      deckOf([fixtureCard('spend'), fixtureCard('check')]);
      harness.actions.beginOptimisticQuestionAnswer = jest.fn(({ notificationId }: { notificationId: string }) => {
        harness.state = { ...harness.state, notifications: harness.state.notifications.filter((row: any) => row.notification_id !== notificationId) };
        notify();
        return `optimistic-${notificationId}`;
      });
      render(<View testID="embedded-questions-host"><QuestionDeckCard embedded /></View>);
      await press('questions-typed-send');
      const receipt = screen.getByTestId('questions-toast');
      const next = screen.getByTestId('question-deck-card');
      expect(receipt).toHaveTextContent('Sent 1 answer · 1 left');
      const line = screen.getByTestId('questions-toast-line');
      expect(StyleSheet.flatten(line.props.style)?.position).not.toBe('absolute');
      expect(StyleSheet.flatten(line.props.style)?.flexShrink).toBe(0);
      expect(within(next).queryByTestId('questions-toast')).toBeNull();
      expect(screen.getAllByTestId(/^(questions-toast-line|question-deck-card)$/).map(row => row.props.testID)).toEqual(['questions-toast-line', 'question-deck-card']);
      expect(receipt.props.numberOfLines).toBeUndefined();
      expect(receipt.props.allowFontScaling).not.toBe(false);
      expect(StyleSheet.flatten(receipt.props.style)?.backgroundColor).toBeUndefined();
      expect(StyleSheet.flatten(line.props.style)?.height).toBeUndefined();
      fireEvent.press(screen.getByTestId('questions-option-2'));
      expect(checked('questions-option-2')).toBe(true);
      if (expire) {
        act(() => { jest.advanceTimersByTime(2199); });
        expect(screen.getByTestId('questions-toast')).toBeTruthy();
        act(() => { jest.advanceTimersByTime(1); });
        expect(screen.queryByTestId('questions-toast')).toBeNull();
      } else expect(screen.getByTestId('questions-toast')).toBeTruthy();
      expect(screen.getByTestId('question-deck-card')).toBe(next);
      await press('questions-typed-send');
      expect(answered()).toHaveLength(2);
      expect(screen.queryByTestId('questions-toast')).toBeNull();
      expect(screen.queryByTestId('question-deck-card')).toBeNull();
    } finally {
      act(() => Dimensions.set({ window, screen: display }));
      jest.useRealTimers();
    }
  });
  it('a mixed deck: Send on the answered check sends only the check, never the untouched spend', async () => {
    deckOf([fixtureCard('spend'), fixtureCard('check')]);
    render(<QuestionDeckCard embedded />);
    expect(checked('questions-option-1')).toBe(true);
    await press('questions-next');
    fireEvent.press(screen.getByTestId('questions-option-2'));
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('check'), selections: ['no'] }]);
    expect(harness.actions.beginOptimisticQuestionAnswer).toHaveBeenCalledTimes(1);
  });
  it('a typed card never rides along with a generic send-all', async () => {
    const generic = durableQuestion(SESSION_B, 'plain');
    deckOf([fixtureCard('spend'), generic]);
    render(<QuestionDeckCard embedded />);
    await press('questions-next');
    fireEvent.press(screen.getByTestId('questions-option-1'));
    await press('questions-submit');
    expect(answered()).toEqual([{ ...answerIds('plain'), selections: ['yes'] }]);
  });
});

describe('a question without a readable card', () => {
  it('shows today’s card, unchanged and answerable', async () => {
    const source = fixtureCard('spend');
    source.card.kind = 'poll';
    deckOf([source]);
    render(<QuestionDeckCard embedded />);
    expect(screen.queryByTestId('questions-kind')).toBeNull();
    expect(screen.getByTestId('questions-counter')).toHaveTextContent('QUESTION 1 / 1');
    fireEvent.press(screen.getByTestId('questions-option-1'));
    await press('questions-submit');
    expect(answered()).toEqual([{ ...answerIds('spend'), selections: ['approve'] }]);
  });
  it('shows today’s card when the question has no card at all', () => {
    const source = fixtureCard('spend');
    delete source.card;
    deckOf([source]);
    render(<QuestionDeckCard embedded />);
    expect(screen.queryByTestId('questions-kind')).toBeNull();
  });
});

describe('Later on an action card', () => {
  const NOW = new Date(2026, 11, 12, 15, 10, 0);
  beforeEach(() => { jest.useFakeTimers({ now: NOW }); });
  afterEach(() => { jest.useRealTimers(); });

  it('snoozes to one hour, tonight at 9 PM and tomorrow at 8 AM local, sending nothing else', async () => {
    open('action');
    await press('questions-later-hour');
    await press('questions-later-tonight');
    await press('questions-later-tomorrow');
    expect(harness.actions.snoozePrompt.mock.calls).toEqual([
      ['q-action', new Date(NOW.getTime() + 3600_000).toISOString()],
      ['q-action', new Date(2026, 11, 12, 21, 0, 0).toISOString()],
      ['q-action', new Date(2026, 11, 13, 8, 0, 0).toISOString()],
    ]);
    expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
    expect(harness.actions.beginOptimisticQuestionAnswer).not.toHaveBeenCalled();
  });
  it('takes the time when the chip is pressed, not when the card was drawn', async () => {
    open('action');
    jest.setSystemTime(new Date(NOW.getTime() + 10 * 60_000));
    await press('questions-later-hour');
    expect(harness.actions.snoozePrompt.mock.calls).toEqual([['q-action', new Date(NOW.getTime() + 70 * 60_000).toISOString()]]);
  });
  it('keeps the primary from answering while a snooze is on its way', async () => {
    harness.actions.snoozePrompt.mockReturnValue(new Promise(() => undefined));
    open('action');
    await press('questions-option-1');
    await press('questions-later-hour');
    expect(screen.getByTestId('questions-typed-send').props.accessibilityState.disabled).toBe(true);
    await press('questions-typed-send');
    expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
    expect(harness.actions.beginOptimisticQuestionAnswer).not.toHaveBeenCalled();
  });
  it('does not show one card\'s snooze error on the next card', async () => {
    let fail!: (error: Error) => void;
    harness.actions.snoozePrompt.mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));
    const second = fixtureCard('action');
    second.id = 'action-b';
    deckOf([fixtureCard('action'), second]);
    render(<QuestionDeckCard embedded />);
    await press('questions-later-hour');
    await press('questions-next');
    await act(async () => { fail(new Error('Daemon is busy')); await flush(); });
    expect(screen.queryByTestId('questions-later-error')).toBeNull();
    expect(screen.getByTestId('questions-later-hour').props.accessibilityState?.disabled ?? false).toBe(false);
  });
  it('hides Tonight from 8 PM', () => {
    jest.setSystemTime(new Date(2026, 11, 12, 20, 5));
    open('action');
    expect(screen.queryByTestId('questions-later-tonight')).toBeNull();
    expect(screen.getByTestId('questions-later-tomorrow')).toBeTruthy();
  });
  it('a Tonight chip drawn before 8 PM snoozes nothing once 8 PM has passed, and goes away', async () => {
    jest.setSystemTime(new Date(2026, 11, 12, 19, 59));
    open('action');
    jest.setSystemTime(new Date(2026, 11, 12, 21, 10));
    await press('questions-later-tonight');
    expect(harness.actions.snoozePrompt).not.toHaveBeenCalled();
    expect(screen.queryByTestId('questions-later-tonight')).toBeNull();
    expect(screen.getByTestId('questions-later-tomorrow')).toBeTruthy();
  });
  it('snoozes to a picked time', async () => {
    open('action');
    await press('questions-later-pick');
    await press('later-pick-day-1');
    await press('later-pick-set');
    expect(harness.actions.snoozePrompt).toHaveBeenCalledTimes(1);
    const [, until] = harness.actions.snoozePrompt.mock.calls[0];
    expect(Date.parse(until)).toBeGreaterThan(NOW.getTime() + 20 * 3600_000);
  });
  it('keeps the card with an inline error when the snooze fails', async () => {
    harness.actions.snoozePrompt.mockRejectedValue(new Error('Daemon is busy'));
    open('action');
    await press('questions-later-hour');
    expect(screen.getByTestId('questions-later-error')).toHaveTextContent('Daemon is busy');
    expect(screen.getByTestId('questions-typed-send')).toBeTruthy();
  });
  it('lets the card go when the daemon reports it snoozed, keeps it out on a fresh snapshot, and brings it back once when due', async () => {
    open('action');
    await press('questions-later-hour');
    const until = new Date(NOW.getTime() + 3600_000).toISOString();
    const snoozed = (extra: Record<string, unknown> = {}) => {
      const row = notificationFor(fixtureCard('action'));
      row.question = { ...row.question, snoozed_until: until, ...extra };
      return row;
    };
    act(() => { harness.state = { ...harness.state, notifications: [snoozed()] }; require('./typedHarness').notify(); });
    expect(screen.queryByTestId('questions-typed-send')).toBeNull();
    expect(selectQuestionDeck(harness.state)).toHaveLength(0);
    // A reconnect re-reads the same question: still snoozed, still out.
    act(() => { harness.state = { ...harness.state, notifications: [snoozed()] }; require('./typedHarness').notify(); });
    expect(screen.queryByTestId('questions-typed-send')).toBeNull();
    // Due: the daemon sends it again with the snooze in the past.
    jest.setSystemTime(new Date(NOW.getTime() + 3600_000 + 1000));
    act(() => { harness.state = { ...harness.state, notifications: [snoozed()] }; require('./typedHarness').notify(); });
    // The embedded card is shown again by its store (covered with the store's own tests); the deck has it back.
    expect(selectQuestionDeck(harness.state)).toHaveLength(1);
  });
});

describe('an action card whose recommended option is not the first', () => {
  const twoOptions = () => {
    const source = fixtureCard('action');
    source.options = [{ label: 'Unlocked', value: 'done' }, { label: 'I cannot right now', value: 'unable' }];
    source.card.recommended = 'unable';
    return source;
  };
  it('marks the recommended option and lets a different choice keep a note', async () => {
    deckOf([twoOptions()]);
    render(<QuestionDeckCard embedded />);
    expect(checked('questions-option-2')).toBe(true);
    fireEvent.changeText(screen.getByTestId('questions-own'), 'for ten minutes');
    expect(checked('questions-option-2')).toBe(false);
    await press('questions-option-1');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('action'), selections: ['done'], text: 'for ten minutes' }]);
  });
  it('shows an entry on the option and sends its number only when picked', async () => {
    const source = fixtureCard('action');
    source.options = [{ label: 'Unlocked', value: 'done', entry: { type: 'number', unit: 'min', min: 1, max: 60, step: 1, initial: 5 } }];
    deckOf([source]);
    render(<QuestionDeckCard embedded />);
    expect(screen.getByTestId('questions-entry-value')).toHaveTextContent('5min');
    expect(screen.getByTestId('questions-typed-send')).toBeDisabled();
    await press('questions-option-1');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('action'), selections: ['done'], text: '5min' }]);
  });
});
