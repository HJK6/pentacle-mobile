import fixture from '../fixtures/typed_cards_v1.json';
import { durableQuestionCardModel, buildDurableQuestionResolution } from '../../src/services/agentQuestionNotifications';
import { mobileQuestionItems, type MobileQuestionDraft } from '../../src/components/MobileQuestions';
import { durableQuestion } from './fixtures';

export const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
export const fixtureCards = fixture.cards as any[];
export const fixtureCard = (id: string) => clone(fixtureCards.find((card) => card.id === id));

// The notification the daemon sends for one fixture card: the envelope's own fields plus `card`.
export function notificationFor(card: any, overrides: Record<string, unknown> = {}) {
  const base = durableQuestion('hostb:claude:review', card.id);
  return {
    ...base,
    title: card.title,
    body: card.body,
    question: {
      ...base.question,
      question_id: `q-${card.id}`,
      response_mode: card.response_mode,
      options: card.options,
      card: card.card,
      ...overrides,
    },
  } as any;
}

export function itemFor(card: any, overrides: Record<string, unknown> = {}) {
  const model = durableQuestionCardModel(notificationFor(card, overrides))!;
  return { model, item: mobileQuestionItems(model.question)[0] };
}

export const draftOf = (patch: Partial<MobileQuestionDraft> = {}): MobileQuestionDraft => ({
  selectedIndices: [], note: '', customText: '', text: '', customOpen: false, ...patch,
});

// The prompt.answer body an answer produces, as the existing durable submit builds it.
export function answerBody(card: any, answer: any, overrides: Record<string, unknown> = {}) {
  const { model } = itemFor(card, overrides);
  const resolution = buildDurableQuestionResolution(model, model.items[0], answer);
  return {
    ...(resolution.selections ? { selections: resolution.selections } : {}),
    ...(resolution.text || resolution.custom_text || resolution.note
      ? { text: resolution.text || resolution.custom_text || resolution.note } : {}),
  };
}
