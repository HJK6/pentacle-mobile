import React from 'react';
import { Text, TextInput, type TextInputProps, View } from 'react-native';
import { Fonts, Tokens } from '../../../../constants/Colors';
import { themedStyles } from '../../../../constants/themes';
import type { MobileQuestionDraft, MobileQuestionItem } from '../../MobileQuestions';
import { CardBlocks, CardIntro } from './TypedBlocks';
import { CodeField, InputField } from './TypedFields';
import TypedOptions, { SavedOptions } from './TypedOptions';
import type { SavedQuestionAnswer } from 'pentacle-chat-core';
import { PlanLink } from './PlanReader';
import type { PlanReview } from './usePlanReview';
import ReviewCard, { type ReviewCardProps } from './ReviewCard';
import LaterChips, { type LaterState } from './LaterChips';
import SecretCard from './SecretCard';
import { secretCardOf, type SecretEntryControls } from './secretEntry';
import {
  introBody, ownFieldPlaceholder, typedCardOf, typedOptions,
} from './typedAnswer';
import type { MobileQuestionAnswer } from '../../MobileQuestions';

export type TypedCardBodyProps = {
  question: MobileQuestionItem;
  draft: MobileQuestionDraft;
  hasDraft: boolean;
  accent: string;
  disabled?: boolean;
  onChange: (draft: MobileQuestionDraft) => void;
  onInputFocus?: () => void;
  onInputBlur?: () => void;
  onNoteGrowth?: () => void;
  // The secure decline is separate from the regular answer draft.
  onSendAnswer: (answer: MobileQuestionAnswer) => void;
  later: LaterState;
  plan?: PlanReview | null;
  review: Omit<ReviewCardProps, 'question' | 'accent' | 'disabled' | 'testPrefix'>;
  // A secret entry card: what is typed on it lives here, never in `draft`.
  secret?: SecretEntryControls;
  testPrefix: string;
};

export default function TypedCardBody(props: TypedCardBodyProps) {
  const { question, draft, hasDraft, accent, disabled, onChange, onInputFocus, onInputBlur, onSendAnswer, later, review, secret, testPrefix } = props;
  const card = typedCardOf(question)!;
  // Where the choices stand in the card's scroll view, for Answer in the open plan.
  const place = React.useRef({ body: 0, choices: 0 }).current;
  const measured = (part: Partial<typeof place>) => { Object.assign(place, part); props.plan?.onChoices(place.body + place.choices); };
  if (card.kind === 'review') {
    return <ReviewCard key={JSON.stringify([review.questionId, card.design?.revision_id])} {...review} question={question} accent={accent} disabled={disabled} testPrefix={testPrefix} />;
  }
  const secretCard = secretCardOf(card);
  if (secretCard) {
    if (!secret) return null;
    const decline = typedOptions(question)[0];
    const title = question.header || question.prompt;
    return (
      <View testID={`${testPrefix}-typed`} style={styles.stack}>
        <Text testID={`${testPrefix}-prompt`} style={styles.prompt}>{title}</Text>
        <CardIntro deadline={card.deadline} body={introBody(card, question, title)} testPrefix={testPrefix} />
        <CardBlocks blocks={card.blocks} accent={accent} testPrefix={testPrefix} />
        <SecretCard secret={secretCard.secret} controls={secret} declineLabel={decline.label} accent={accent} disabled={disabled}
          onDecline={() => { secret.forget(); onSendAnswer({ selectedOptionIndex: decline.index }); }} onFocus={onInputFocus} onBlur={onInputBlur} testPrefix={testPrefix} />
        <CardBlocks blocks={card.blocks_after} accent={accent} testPrefix={`${testPrefix}-after`} />
      </View>
    );
  }
  const hasValue = !!draft.text.trim();
  const selected = draft.selectedIndices.length > 0;
  const code = card.input?.type === 'code';
  const inputDisabled = disabled || selected || (code && !!draft.note.trim());
  const replyDisabled = disabled || (code && hasValue);
  const placeholder = ownFieldPlaceholder(card, selected || hasValue);

  return (
    <View testID={`${testPrefix}-typed`} style={styles.stack} onLayout={props.plan ? event => measured({ body: event.nativeEvent.layout.y }) : undefined}>
      <QuestionIntro question={question} accent={accent} testPrefix={testPrefix} />
      {card.input && (card.input.type === 'code'
        ? <CodeField draft={draft} accent={accent} disabled={inputDisabled} placeholder={card.input.placeholder ?? 'Paste the code'} onChange={onChange} onFocus={onInputFocus} onBlur={onInputBlur} testPrefix={testPrefix} />
        : <InputField card={card} draft={draft} accent={accent} disabled={inputDisabled} onChange={onChange} onFocus={onInputFocus} onBlur={onInputBlur} testPrefix={testPrefix} />)}
      {props.plan ? <PlanLink plan={props.plan} /> : null}
      {card.kind === 'action' && !card.input ? <LaterChips state={later} accent={accent} disabled={disabled} testPrefix={testPrefix} /> : null}
      {card.kind !== 'input' ? (
        <TypedOptions question={question} draft={draft} hasDraft={hasDraft} accent={accent} disabled={disabled || hasValue} onChange={onChange}
          onChoices={props.plan ? choices => measured({ choices }) : undefined} testPrefix={testPrefix} />
      ) : null}
      <CardBlocks blocks={card.blocks_after} accent={accent} heading={card.kind === 'decision'} testPrefix={`${testPrefix}-after`} />
      {placeholder ? (
        <AnswerNote
          testID={`${testPrefix}-own`}
          onGrow={props.onNoteGrowth}
          value={draft.note}
          onChangeText={(note) => onChange({ ...draft, note })}
          onFocus={onInputFocus}
          onBlur={onInputBlur}
          placeholder={placeholder}
          placeholderTextColor={Tokens.palette.faint}
          editable={!replyDisabled}
        />
      ) : null}
    </View>
  );
}

function QuestionIntro({ question, accent, testPrefix, collapsed }: Pick<TypedCardBodyProps, 'question' | 'accent' | 'testPrefix'> & { collapsed?: boolean }) {
  const title = question.header || question.prompt;
  const card = typedCardOf(question);
  return (
    <>
      <Text testID={`${testPrefix}-prompt`} style={styles.prompt}>{title}</Text>
      {!collapsed && <>
        <CardIntro deadline={card?.deadline} body={card ? introBody(card, question, title) : question.prompt !== title ? question.prompt : undefined} testPrefix={testPrefix} />
        <CardBlocks blocks={card?.blocks} accent={accent} heading={card?.kind === 'decision'} testPrefix={testPrefix} />
      </>}
    </>
  );
}

export function SavedCardBody({ question, answer, accent, expanded }: {
  question: MobileQuestionItem; answer: SavedQuestionAnswer; accent: string; expanded: boolean;
}) {
  const card = typedCardOf(question);
  return (
    <View style={styles.stack}>
      <QuestionIntro question={question} accent={accent} testPrefix="completed" collapsed={!expanded} />
      <SavedOptions question={question} answer={answer} accent={accent} expanded={expanded} />
      {expanded && <>
        <CardBlocks blocks={card?.blocks_after} accent={accent} heading={card?.kind === 'decision'} testPrefix="completed-after" />
        {answer.selectedIndices.length && answer.text ? <Text style={styles.note}>{answer.text}</Text> : null}
        {answer.note ? <Text style={styles.note}>{answer.note}</Text> : null}
      </>}
    </View>
  );
}

// The note is last in the embedded card. Follow its growth only until the
// native multiline editor takes over scrolling the insertion point.
function AnswerNote({ onGrow, onFocus, onBlur, ...input }: TextInputProps & { onGrow?: () => void }) {
  const focused = React.useRef(false);
  const height = React.useRef(0);
  React.useLayoutEffect(() => () => { focused.current = false; }, []);

  return (
    <TextInput
      {...input}
      multiline
      style={onGrow ? [styles.own, styles.embeddedNote] : styles.own}
      onFocus={(event) => { focused.current = true; onFocus?.(event); }}
      onBlur={(event) => { focused.current = false; onBlur?.(event); }}
      onLayout={({ nativeEvent: { layout } }) => {
        const previous = height.current;
        height.current = layout.height;
        if (!onGrow || !focused.current || !previous || layout.height <= previous) return;
        requestAnimationFrame(() => { if (focused.current) onGrow(); });
      }}
    />
  );
}

const styles = themedStyles(() => ({
  embeddedNote: { maxHeight: 120 },
  stack: { gap: 12 },
  note: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 14, lineHeight: 19 },
  prompt: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 19, lineHeight: 24 },
  own: { minHeight: 44, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4, paddingHorizontal: 14, paddingVertical: 11, color: Tokens.palette.text, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 12, lineHeight: 16 },
}));
