import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { MobileQuestionOne, QuestionCardSurface, mobileQuestionAllowsCustom, useMobileQuestionFlow, type MobileQuestionEntry } from '../../src/components/MobileQuestions';
import QuestionLaterAction from '../../src/components/questions/QuestionLaterAction';
import { selectQuestionDeck } from '../../src/components/questions/questionSelectors';
import { isVoiceEligible } from '../../src/components/questions/voice/useVoiceAnswers';
import { baseState, session, SESSION_B } from './fixtures';
import { clone, draftOf, fixtureCard, itemFor, notificationFor } from './typedFixture';
import secrets from '../fixtures/secret_card_v1.json';

// A secret entry card anywhere but the deck's own card (spec_pentacle__secure_input_question_card_2026_12
// items 17 to 19): the body and the decline only, no field a value could be typed into, Later without
// "Something else", and no part in voice answers.

jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));
jest.mock('../../src/services/pentacleStream', () => ({
  ...jest.requireActual('../../src/services/pentacleStream'),
  usePentacleStreamActions: () => ({ snoozePrompt: jest.fn(), sendMessage: jest.fn(), appendOptimisticUserMessage: jest.fn(), retryOptimisticSend: jest.fn(), markOptimisticFailed: jest.fn() }),
}));

const secretSource = () => clone((secrets.cards as any[]).find((card) => card.id === 'secret'));

describe('a secret card drawn as a plain question', () => {
  it('takes no own answer, though every other readable typed card does', () => {
    const secret = itemFor(secretSource());
    expect((secret.model.items[0].question as any).allow_custom).toBe(false);
    expect(mobileQuestionAllowsCustom(secret.item)).toBe(false);
    expect((secret.model.items[0].question as any).typed_card?.subkind).toBe('secret');
    expect((itemFor(fixtureCard('check')).model.items[0].question as any).allow_custom).toBe(true);
  });
  it('keeps no own answer when the daemon says it allows one', () => {
    const secret = itemFor(secretSource(), { allow_custom: true });
    expect((secret.model.items[0].question as any).allow_custom).toBe(false);
  });
  it('draws the decline with no Custom field and no note under it', () => {
    const { item } = itemFor(secretSource());
    const entry: MobileQuestionEntry = { key: 'k', question: item, source: null };
    render(<MobileQuestionOne entry={entry} draft={draftOf({ selectedIndices: [0] })} accent="#0f0" onChange={jest.fn()} testPrefix="questions" />);
    expect(screen.getByText('I don’t have it')).toBeTruthy();
    expect(screen.queryByTestId('questions-note')).toBeNull();
    expect(screen.queryByTestId('questions-custom-container')).toBeNull();
    expect(screen.UNSAFE_queryAllByType(require('react-native').TextInput)).toHaveLength(0);
  });
  it('a plain card still takes a note on its selected option', () => {
    const { item } = itemFor(fixtureCard('check'));
    const entry: MobileQuestionEntry = { key: 'k', question: item, source: null };
    render(<MobileQuestionOne entry={entry} draft={draftOf({ selectedIndices: [1] })} accent="#0f0" onChange={jest.fn()} testPrefix="questions" />);
    expect(screen.getByTestId('questions-note')).toBeTruthy();
  });
  it('offers Later without "Something else" on the Chats card', () => {
    const { item } = itemFor(secretSource(), { snoozed_until: null });
    const Surface = () => {
      const entries: MobileQuestionEntry[] = [{ key: 'k', question: item, source: null }];
      const flow = useMobileQuestionFlow(entries);
      return <QuestionCardSurface entries={entries} activeIndex={0} flow={flow} accent="#0f0" onIndexChange={jest.fn()} onSend={jest.fn()} onSkip={jest.fn()} />;
    };
    render(<Surface />);
    fireEvent.press(screen.getByTestId('question-later'));
    expect(screen.getByText('1 hour')).toBeTruthy();
    expect(screen.queryByText('Something else')).toBeNull();
    expect(screen.UNSAFE_queryAllByType(require('react-native').TextInput)).toHaveLength(0);
  });
});

describe('Later', () => {
  it('keeps "Something else" for every other question', () => {
    render(<QuestionLaterAction questionId="q-1" title="A question" accent="#0f0" />);
    fireEvent.press(screen.getByTestId('question-later'));
    expect(screen.getByText('Something else')).toBeTruthy();
  });
  it('leaves it out when asked to', () => {
    render(<QuestionLaterAction questionId="q-1" title="A question" accent="#0f0" offerOwnTime={false} />);
    fireEvent.press(screen.getByTestId('question-later'));
    expect(screen.queryByText('Something else')).toBeNull();
  });
});

describe('voice answers', () => {
  it('a secret card takes no part; the others still do', () => {
    const deck = selectQuestionDeck(baseState({
      sessions: [session(SESSION_B, 'Review')],
      notifications: [notificationFor(secretSource()), notificationFor(fixtureCard('check'))],
    }));
    expect(deck).toHaveLength(2);
    expect(deck.map(isVoiceEligible)).toEqual([false, true]);
  });
});
