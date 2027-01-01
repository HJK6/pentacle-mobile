import { privateQuestionCard, questionSnoozeSupported, type PentacleStreamState } from 'pentacle-chat-core';

import { selectAssistantIdentity } from '../../services/assistantIdentity';
import { getPentacleStreamState } from '../../services/pentacleStream';
import type { SavedQuestionCard } from '../../services/savedParts';
import { looksSecret, SAVED_TEXT } from '../../services/savedThreads';
import { resolveLaneIcon } from '../../services/workLanes';
import { mobileQuestionIsFreeText, selectableMobileOptions, splitPromptHead } from '../MobileQuestions';
import { questionSourceText, type QuestionDeckEntry } from './questionSelectors';
import { questionSourceLane } from './questionSourceLane';
import { isSecretQuestion, typedCardOf } from './typed/typedAnswer';

/** As long as a message may be, and never ending in half a character. */
const short = (text: string) => text.slice(0, SAVED_TEXT).replace(/[\uD800-\uDBFF]$/, '');

/**
 * The question card of a chat as words, from the questions its embedded card shows, in that order: how many there are and
 * the one on top, as it looks before anything is chosen. A secret, a plan, another typed card and a question with words that
 * look like a secret keep their title only. A locked question cannot be answered yet and is no card.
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
  if (typed || secret || looksSecret(words))
    return { ...heading, ...(title && !looksSecret(title) && { title: short(title) }), titleOnly: true };
  const durable = !!top.questionId && top.action.kind === 'durable';
  return {
    ...heading, title: short(title), ...(context && { words: short(context) }),
    ...(options.length > 0 && { options: options.map(({ label, description }) => ({ label: short(label), ...(description && { description: short(description) }) })) }),
    ...(mobileQuestionIsFreeText(question) && { field: true }),
    ...(durable && questionSnoozeSupported(question) && { later: true }),
    ...(durable && question.can_skip === true && { skip: true }),
  };
}
