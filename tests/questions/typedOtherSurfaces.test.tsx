import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  mobileQuestionAnswered, mobileQuestionItems, QuestionCardSurface, QuestionOverlay, serializeMobileQuestionAnswer, useMobileQuestionFlow,
  type MobileQuestionDraft, type MobileQuestionEntry,
} from '../../src/components/MobileQuestions';
import { answerBody, fixtureCard, notificationFor } from './typedFixture';
import { durableQuestionCardModel, isTypedQuestionModel } from '../../src/services/agentQuestionNotifications';

// A typed card reached from a surface that does not draw typed controls (the session's question overlay,
// Later → Open card, the chat and unified lists) is an ordinary question there: what those surfaces draw
// is what they send.

const draft = (patch: Partial<MobileQuestionDraft> = {}): MobileQuestionDraft => ({ selectedIndices: [], note: '', customText: '', text: '', customOpen: false, ...patch });
const itemOf = (id: string) => mobileQuestionItems(durableQuestionCardModel(notificationFor(fixtureCard(id)))!.question)[0];

describe('a typed card on a surface that draws generic controls', () => {
  it('takes a custom answer as custom text, as the controls it draws do', () => {
    const item = itemOf('action-code');
    const typed = draft({ customOpen: true, customText: 'ABCD1234' });
    expect(mobileQuestionAnswered(item, typed)).toBe(true);
    expect(serializeMobileQuestionAnswer(item, typed, true)).toEqual({ customText: 'ABCD1234' });
  });
  it('sends a selected option as the option, not an entry the surface cannot draw', () => {
    const item = itemOf('limit');
    const other = item.options.find((option: any) => option.value === 'other_cap')!;
    expect(serializeMobileQuestionAnswer(item, draft({ selectedIndices: [other.index] }), true)).toEqual({ selectedOptionIndex: other.index });
  });
  it('does not treat an untouched recommendation as an answer', () => {
    const item = itemOf('spend');
    expect(mobileQuestionAnswered(item, draft())).toBe(false);
    expect(serializeMobileQuestionAnswer(item, draft(), false)).toEqual({});
  });
  it('lets the generic surface submit a typed card once its own answer is typed', () => {
    const answers: unknown[] = [];
    function Surface() {
      const item = itemOf('action-code');
      const entries: MobileQuestionEntry<null>[] = React.useMemo(() => [{ key: 'k', question: item, source: null }], []);
      const flow = useMobileQuestionFlow(entries);
      return <QuestionCardSurface entries={entries} activeIndex={0} flow={flow} accent="#3dff66" onIndexChange={() => undefined}
        onSend={() => answers.push(flow.answerFor(entries[0]))} />;
    }
    render(<Surface />);
    expect(screen.getByTestId('smart-question-submit').props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(screen.getByTestId('smart-question-custom-toggle'));
    fireEvent.changeText(screen.getByTestId('smart-question-custom-answer'), 'ABCD1234');
    expect(screen.getByTestId('smart-question-submit').props.accessibilityState?.disabled).not.toBe(true);
    fireEvent.press(screen.getByTestId('smart-question-submit'));
    expect(answers).toEqual([{ customText: 'ABCD1234' }]);
  });
  it('lets the session overlay submit a typed card once its own answer is typed', () => {
    const answers: unknown[] = [];
    function Overlay() {
      const item = itemOf('action-code');
      const entries: MobileQuestionEntry<null>[] = React.useMemo(() => [{ key: 'k', question: item, source: null }], []);
      const flow = useMobileQuestionFlow(entries);
      return <QuestionOverlay entries={entries} activeIndex={0} flow={flow} accent="#3dff66" title="Session" onIndexChange={() => undefined}
        onCancel={() => undefined} onSend={() => answers.push(flow.answerFor(entries[0]))} />;
    }
    render(<Overlay />);
    expect(screen.getByTestId('question-submit').props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(screen.getByTestId('question-custom-toggle'));
    fireEvent.changeText(screen.getByTestId('question-custom-answer'), 'ABCD1234');
    expect(screen.getByTestId('question-submit').props.accessibilityState?.disabled).not.toBe(true);
    fireEvent.press(screen.getByTestId('question-submit'));
    expect(answers).toEqual([{ customText: 'ABCD1234' }]);
  });
});

test('Later code: a mixed free text code and note cannot reach durable submission', () => {
  const card = fixtureCard('input');
  card.card.input = { type: 'code', placeholder: 'Enter code' };
  expect(() => answerBody(card, { text: 'EXAMPLE', note: 'try later' })).toThrow(/code/i);
});

describe('the session overlay leaves typed cards to the question deck', () => {
  it('knows a typed card from an ordinary one, so a send-all never carries it', () => {
    expect(isTypedQuestionModel(durableQuestionCardModel(notificationFor(fixtureCard('action-code')))!)).toBe(true);
    expect(isTypedQuestionModel(durableQuestionCardModel(notificationFor(fixtureCard('review')))!)).toBe(true);
    const plain = notificationFor(fixtureCard('spend'));
    delete plain.question.card;
    expect(isTypedQuestionModel(durableQuestionCardModel(plain)!)).toBe(false);
  });
});
