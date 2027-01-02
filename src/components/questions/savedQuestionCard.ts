import { privateQuestionCard, questionSnoozeSupported, type PentacleStreamState } from 'pentacle-chat-core';

import { selectAssistantIdentity } from '../../services/assistantIdentity';
import { getPentacleStreamState } from '../../services/pentacleStream';
import type { ReadQuestionCard } from '../../services/typedQuestionCard';
import type { SavedCardBlock, SavedQuestionCard, SavedTypedCard } from '../../services/savedParts';
import { looksSecret, SAVED_TEXT } from '../../services/savedThreads';
import { resolveLaneIcon } from '../../services/workLanes';
import { mobileQuestionIsFreeText, selectableMobileOptions, splitPromptHead } from '../MobileQuestions';
import { questionSourceText, type QuestionDeckEntry } from './questionSelectors';
import { questionSourceLane } from './questionSourceLane';
import { isSecretQuestion, typedCardOf, typedOptions } from './typed/typedAnswer';

/** As long as a message may be, and never ending in half a character. */
const short = (text: string) => text.slice(0, SAVED_TEXT).replace(/[\uD800-\uDBFF]$/, '');

/** Every word of a saved form, to look for a credential among them. A label stands before what it names, as the card shows it. */
const said = (part: unknown): string[] => {
  if (typeof part === 'string') return [part];
  if (!part || typeof part !== 'object') return [];
  const { label, value, text } = part as Record<string, unknown>, named = value ?? text;
  return [...(typeof label === 'string' && typeof named === 'string' ? [`${label}: ${named}`] : []), ...Object.values(part).flatMap(said)];
};

function savedBlocks(blocks: ReadQuestionCard['blocks']): SavedCardBlock[] | undefined {
  return blocks?.map((block): SavedCardBlock => {
    switch (block.type) {
      case 'amount': return { type: 'amount', value: block.value, caption: block.caption };
      case 'facts': return { type: 'facts', rows: block.rows.map(({ label, value }) => ({ label, value })) };
      case 'text': return { type: 'text', text: block.text, ...(block.label && { label: block.label }) };
      case 'flag': return { type: 'flag', text: block.text };
      case 'meter': return { type: 'meter', value: block.value, cap: block.cap, ...(block.proposed !== undefined && { proposed: block.proposed }), caption: block.caption };
      case 'steps': return { type: 'steps', items: [...block.items] };
      case 'list': return { type: 'list', style: block.style, label: block.label, items: [...block.items] };
      case 'link': return { type: 'link', label: block.label };
      case 'preview': return { type: 'preview', title: block.title, body: block.body, ...(block.meta && { meta: block.meta }), ...(block.label && { label: block.label }) };
      // A picture is fetched, and a block this build does not know is not drawn from a copy.
      default: throw new Error('no saved block');
    }
  });
}

/**
 * The body of a typed card, when the picture can draw it whole from words: not a review, a plan or a report, which read
 * more than the question, and not a card with a picture.
 */
function savedTypedCard(question: QuestionDeckEntry['question'], card: ReadQuestionCard): SavedTypedCard | undefined {
  const options = typedOptions(question);
  if (card.kind === 'review' || card.plan || card.report || card.design || options.some(option => option.image)) return undefined;
  try {
    const blocks = savedBlocks(card.blocks), after = savedBlocks(card.blocks_after);
    const recommended = card.recommended === undefined ? -1 : options.findIndex(option => option.value === card.recommended);
    const { input } = card;
    return {
      prompt: question.prompt, ...(question.header && { header: question.header }), ...(question.multiSelect && { multi: true as const }),
      ...(card.deadline && { deadline: card.deadline }), ...(recommended >= 0 && { recommended }),
      ...(blocks?.length && { blocks }), ...(after?.length && { after }),
      ...(input && input.type !== 'code' && { input: { type: input.type, ...(input.units && { units: [...input.units] }), ...(input.placeholder && { placeholder: input.placeholder }) } }),
      options: options.map(({ label, description, group, chip, entry }) => ({ label, ...(description && { description }), ...(group && { group }), ...(chip && { chip }),
        ...(entry && { entry: { unit: entry.unit, min: entry.min, max: entry.max, step: entry.step, initial: entry.initial } }) })),
    };
  } catch { return undefined; }
}

/**
 * The question card of a chat as words, from the questions its embedded card shows, in that order: how many there are and
 * the one on top, as it looks before anything is chosen. A typed card keeps the words of its body. A secret, a code, a plan,
 * a report, a review, a card with a picture and a question with words that look like a secret keep their title only.
 * A locked question cannot be answered yet and is no card.
 */
export function savedQuestionCard(entries: readonly QuestionDeckEntry[], state: PentacleStreamState = getPentacleStreamState()): SavedQuestionCard | undefined {
  const cards = entries.filter(entry => !entry.locked);
  const [top] = cards;
  if (!top) return undefined;
  const { question } = top;
  const typed = typedCardOf(question);
  const { head, context } = splitPromptHead(question.prompt);
  const name = questionSourceText(top, selectAssistantIdentity(state).name);
  const source = typed?.kind === 'review' && typed.design ? `${name} · ${typed.design.label}` : name;
  const lane = questionSourceLane(state, top.streamId);
  const heading = {
    count: cards.length, from: top.streamId, source: looksSecret(source) ? '' : short(source),
    ...(typeof lane === 'object' && { lane: resolveLaneIcon(lane) }),
    ...(typed && { kind: { kind: typed.kind, ...(typed.subkind && { subkind: typed.subkind }) } }),
  };
  // A card for a code and one that shows a value are as private as one that asks for a secret.
  const secret = isSecretQuestion(question) || privateQuestionCard(typed);
  // Without a title of its own, a secret card would give its body as one.
  const title = secret ? question.header ?? '' : typed ? question.header || question.prompt : head;
  const options = selectableMobileOptions(question).map(({ label, description }) => ({ label, ...(description && { description }) }));
  // Checked together: a name in one line can make the next one a secret.
  const words = [question.prompt, ...options.flatMap(option => [option.label, option.description ?? ''])].join('\n');
  const durable = !!top.questionId && top.action.kind === 'durable';
  const body = typed && !secret ? savedTypedCard(question, typed) : undefined;
  if (body && !looksSecret([title, words, ...said(body)].join('\n')))
    return { ...heading, title: short(title), typed: body, ...(durable && question.can_skip === true && { skip: true }) };
  if (typed || secret || looksSecret(words))
    return { ...heading, ...(title && !looksSecret(title) && { title: short(title) }), titleOnly: true };
  return {
    ...heading, title: short(title), ...(context && { words: short(context) }),
    ...(options.length > 0 && { options: options.map(({ label, description }) => ({ label: short(label), ...(description && { description: short(description) }) })) }),
    ...(mobileQuestionIsFreeText(question) && { field: true }),
    ...(durable && questionSnoozeSupported(question) && { later: true }),
    ...(durable && question.can_skip === true && { skip: true }),
  };
}
