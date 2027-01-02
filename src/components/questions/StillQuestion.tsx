import React from 'react';

import { Tokens } from '../../../constants/Colors';
import type { SavedQuestionCard, SavedTypedCard } from '../../services/savedParts';
import type { MobileQuestionDraft, MobileQuestionItem } from '../MobileQuestions';
import { StillQuestionCard } from './QuestionCardStill';
import TypedCardBody from './typed/TypedCardBody';
import TypedFooter from './typed/TypedFooter';

// The saved picture of the question card of a chat. A plain card is drawn from the parts in QuestionCardStill, which
// reach nothing that acts. A typed card has too many forms for that: its body and its footer are those of the live card,
// as a saved row is drawn by the live row. They get a question made from saved words, with nothing chosen, and every
// way out of them is closed: the card takes no touch and is hidden from a screen reader, what they would call does
// nothing, a choice has its place for a value and a link no address. A card that needs more than its words (a secret,
// a code, a plan, a report, a review, a picture) is never saved with a body, so its parts are not drawn here.

const NOTHING_CHOSEN: MobileQuestionDraft = { selectedIndices: [], note: '', customText: '', text: '', customOpen: false };
const nothing = () => undefined;
const STILL_LATER = { now: () => new Date(), busy: false, error: '', onChoose: nothing };
const STILL_REVIEW = { draft: NOTHING_CHOSEN, onChange: nothing, questionId: '', openDesign: nothing, refreshCurrent: nothing, source: '', queued: false, result: null } as unknown as React.ComponentProps<typeof TypedCardBody>['review'];

/** The question a saved typed card is drawn from. */
function stillTypedQuestion(typed: SavedTypedCard, kind: NonNullable<SavedQuestionCard['kind']>): MobileQuestionItem {
  const blocks = (list: SavedTypedCard['blocks']) => list?.map(block => block.type === 'link' ? { ...block, url: '' } : block);
  return {
    index: 0, prompt: typed.prompt, header: typed.header, multiSelect: !!typed.multi,
    options: typed.options.map((option, index) => ({ ...option, index, value: String(index), ...(option.entry && { entry: { type: 'number', ...option.entry } }) })),
    typed_card: { v: 1, ...kind, deadline: typed.deadline, recommended: typed.recommended === undefined ? undefined : String(typed.recommended),
      blocks: blocks(typed.blocks), blocks_after: blocks(typed.after), input: typed.input },
  } as unknown as MobileQuestionItem;
}

export function StillQuestion({ card }: { card: SavedQuestionCard }) {
  const question = React.useMemo(() => card.typed && card.kind && !card.titleOnly ? stillTypedQuestion(card.typed, card.kind) : undefined, [card]);
  if (!question) return <StillQuestionCard card={card} />;
  // A typed card is green whoever asks.
  const accent = Tokens.palette.green;
  return (
    <StillQuestionCard card={card} typed={{
      body: <TypedCardBody question={question} draft={NOTHING_CHOSEN} hasDraft={false} accent={accent} onChange={nothing} onSendAnswer={nothing} onNoteGrowth={nothing}
        later={STILL_LATER} review={STILL_REVIEW} testPrefix="saved-question" />,
      footer: <TypedFooter question={question} draft={NOTHING_CHOSEN} hasDraft={false} accent={accent} sending={false} answered={false} canSkip={!!card.skip}
        onSkip={nothing} onSend={nothing} onChange={nothing} testPrefix="saved-question" />,
    }} />
  );
}
