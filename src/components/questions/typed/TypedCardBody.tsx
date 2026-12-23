import React from 'react';
import * as Clipboard from 'expo-clipboard';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Fonts, Tokens } from '../../../../constants/Colors';
import { themedStyles } from '../../../../constants/themes';
import type { MobileQuestionDraft, MobileQuestionItem } from '../../MobileQuestions';
import { CardBlocks, CardIntro } from './TypedBlocks';
import TypedOptions from './TypedOptions';
import ReviewCard, { type ReviewCardProps } from './ReviewCard';
import LaterChips, { type LaterState } from './LaterChips';
import SecretCard from './SecretCard';
import { secretCardOf, type SecretEntryControls } from './secretEntry';
import {
  introBody, optionAnswer, ownFieldPlaceholder, primaryOption, typedCardOf, typedOptions, typedSelection,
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
  // Sends this card alone with the given answer (a chip that answers by itself).
  onSendAnswer: (answer: MobileQuestionAnswer) => void;
  later: LaterState;
  review: Omit<ReviewCardProps, 'question' | 'accent' | 'disabled' | 'testPrefix'>;
  // A secret entry card: what is typed on it lives here, never in `draft`.
  secret?: SecretEntryControls;
  testPrefix: string;
};

export default function TypedCardBody(props: TypedCardBodyProps) {
  const { question, draft, hasDraft, accent, disabled, onChange, onInputFocus, onSendAnswer, later, review, secret, testPrefix } = props;
  const card = typedCardOf(question)!;
  if (card.kind === 'review') {
    return <ReviewCard key={JSON.stringify([review.questionId, card.design?.revision_id])} {...review} question={question} accent={accent} disabled={disabled} testPrefix={testPrefix} />;
  }
  const secretCard = secretCardOf(card);
  if (secretCard && secret) {
    const decline = typedOptions(question)[0];
    const title = question.header || question.prompt;
    return (
      <View testID={`${testPrefix}-typed`} style={styles.stack}>
        <Text testID={`${testPrefix}-prompt`} style={styles.prompt}>{title}</Text>
        <CardIntro deadline={card.deadline} body={introBody(card, question, title)} testPrefix={testPrefix} />
        <CardBlocks blocks={card.blocks} accent={accent} testPrefix={testPrefix} />
        <SecretCard secret={secretCard.secret} controls={secret} declineLabel={decline.label} accent={accent} disabled={disabled}
          onDecline={() => { secret.forget(); onSendAnswer({ selectedOptionIndex: decline.index }); }} onFocus={onInputFocus} testPrefix={testPrefix} />
        <CardBlocks blocks={card.blocks_after} accent={accent} testPrefix={`${testPrefix}-after`} />
      </View>
    );
  }
  const selected = typedSelection(question, draft, hasDraft);
  // A recommendation nobody touched is a suggestion, not a selection: the field still reads as an own answer.
  const placeholder = ownFieldPlaceholder(card, hasDraft && selected.length > 0);
  const options = typedOptions(question);
  const rowsDrawn = card.kind !== 'input' && card.subkind !== 'routine' && card.kind !== 'action';
  const title = question.header || question.prompt;

  return (
    <View testID={`${testPrefix}-typed`} style={styles.stack}>
      <Text testID={`${testPrefix}-prompt`} style={styles.prompt}>{title}</Text>
      <CardIntro deadline={card.deadline} body={introBody(card, question, title)} testPrefix={testPrefix} />
      <CardBlocks blocks={card.blocks} accent={accent} heading={card.kind === 'decision'} testPrefix={testPrefix} />
      {rowsDrawn ? (
        <TypedOptions question={question} draft={draft} hasDraft={hasDraft} accent={accent} disabled={disabled} onChange={onChange} testPrefix={testPrefix} />
      ) : null}
      {card.kind === 'input' ? <InputField card={card} draft={draft} accent={accent} disabled={disabled} onChange={onChange} onFocus={onInputFocus} testPrefix={testPrefix} /> : null}
      {card.kind === 'action' && card.input ? (
        <>
          {card.input.type === 'code'
            ? <CodeField draft={draft} accent={accent} disabled={disabled} placeholder={card.input.placeholder ?? 'Paste the code'} onChange={onChange} onFocus={onInputFocus} testPrefix={testPrefix} />
            : <InputField card={card} draft={draft} accent={accent} disabled={disabled} onChange={onChange} onFocus={onInputFocus} testPrefix={testPrefix} />}
          <OptionChips options={options} question={question} draft={draft} disabled={disabled} withNote={false} onSendAnswer={onSendAnswer} testPrefix={testPrefix} />
        </>
      ) : null}
      {card.kind === 'action' && !card.input ? <LaterChips state={later} accent={accent} disabled={disabled} testPrefix={testPrefix} /> : null}
      {/* Without a code the recommended option (else the first) is the footer's primary. The others, and that one once an own answer is typed, are chips. */}
      {card.kind === 'action' && !card.input
        ? <OptionChips options={draft.note.trim() ? options : options.filter((option) => option.index !== primaryOption(question)?.index)} question={question} draft={draft} disabled={disabled} withNote onSendAnswer={onSendAnswer} testPrefix={testPrefix} />
        : null}
      <CardBlocks blocks={card.blocks_after} accent={accent} heading={card.kind === 'decision'} testPrefix={`${testPrefix}-after`} />
      {placeholder ? (
        <TextInput
          testID={`${testPrefix}-own`}
          value={draft.note}
          // Typing here is his own answer: it clears the selection (the recommendation too).
          onChangeText={(note) => onChange({ ...draft, note, selectedIndices: card.kind === 'input' ? draft.selectedIndices : [], customOpen: false })}
          onFocus={onInputFocus}
          placeholder={placeholder}
          placeholderTextColor={Tokens.palette.faint}
          editable={!disabled}
          multiline
          style={styles.own}
        />
      ) : null}
    </View>
  );
}

function OptionChips({ options, question, draft, disabled, withNote, onSendAnswer, testPrefix }: {
  options: ReturnType<typeof typedOptions>; question: TypedCardBodyProps['question']; draft: MobileQuestionDraft; disabled?: boolean;
  withNote: boolean; onSendAnswer: (answer: MobileQuestionAnswer) => void; testPrefix: string;
}) {
  if (options.length === 0) return null;
  return (
    <View style={styles.chips}>
      {options.map((option) => (
        <Pressable key={option.index} testID={`${testPrefix}-chip-${option.index}`} accessibilityRole="button" disabled={disabled}
          onPress={() => onSendAnswer(optionAnswer(question, draft, option.index, withNote))} style={styles.chip}>
          <Text style={styles.chipText}>{option.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function InputField({ card, draft, accent, disabled, onChange, onFocus, testPrefix }: {
  card: NonNullable<ReturnType<typeof typedCardOf>>; draft: MobileQuestionDraft; accent: string; disabled?: boolean;
  onChange: (draft: MobileQuestionDraft) => void; onFocus?: () => void; testPrefix: string;
}) {
  const units = card.input?.units ?? [];
  const unit = draft.unit ?? units[0];
  return (
    <View style={[styles.field, { borderColor: `${accent}66` }]}>
      <TextInput
        testID={`${testPrefix}-input`}
        value={draft.text}
        onChangeText={(text) => onChange({ ...draft, text })}
        onFocus={onFocus}
        placeholder={card.input?.placeholder ?? ''}
        placeholderTextColor={Tokens.palette.faint}
        keyboardType={card.input?.type === 'number' ? 'decimal-pad' : 'default'}
        editable={!disabled}
        style={styles.fieldInput}
      />
      {units.length > 0 ? (
        <View style={styles.seg}>
          {units.map((item) => (
            <Pressable key={item} testID={`${testPrefix}-unit-${item}`} accessibilityRole="radio" accessibilityState={{ checked: item === unit }}
              disabled={disabled} onPress={() => onChange({ ...draft, unit: item })}
              style={[styles.segItem, item === unit && { backgroundColor: accent }]}>
              <Text style={[styles.segText, item === unit && { color: Tokens.palette.onAccent }]}>{item}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function CodeField({ draft, accent, disabled, placeholder, onChange, onFocus, testPrefix }: {
  draft: MobileQuestionDraft; accent: string; disabled?: boolean; placeholder: string;
  onChange: (draft: MobileQuestionDraft) => void; onFocus?: () => void; testPrefix: string;
}) {
  const paste = async () => {
    try {
      const text = (await Clipboard.getStringAsync()).trim();
      if (text) onChange({ ...draft, text });
    } catch { /* the clipboard is unavailable: he can type the code */ }
  };
  return (
    <View style={[styles.field, styles.code, { borderColor: `${accent}66` }]}>
      <TextInput
        testID={`${testPrefix}-code`}
        value={draft.text}
        onChangeText={(text) => onChange({ ...draft, text })}
        onFocus={onFocus}
        placeholder={placeholder}
        placeholderTextColor={Tokens.palette.faint}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!disabled}
        style={[styles.fieldInput, styles.codeInput]}
      />
      <Pressable testID={`${testPrefix}-paste`} accessibilityRole="button" disabled={disabled} onPress={() => { void paste(); }}>
        <Text style={[styles.paste, { color: accent }]}>PASTE</Text>
      </Pressable>
    </View>
  );
}

const styles = themedStyles(() => ({
  stack: { gap: 12 },
  prompt: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 19, lineHeight: 24 },
  own: { minHeight: 44, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4, paddingHorizontal: 14, paddingVertical: 11, color: Tokens.palette.text, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 12, lineHeight: 16 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingHorizontal: 12, borderWidth: 1, borderRadius: 4, backgroundColor: Tokens.palette.codePanel },
  fieldInput: { flex: 1, color: Tokens.palette.text, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 24, lineHeight: 28 },
  code: { gap: 12 },
  codeInput: { fontSize: 13, lineHeight: 17, letterSpacing: 1.5, paddingVertical: 0 },
  paste: { fontFamily: Fonts.jetBrainsMono.bold, fontSize: 11, letterSpacing: 1 },
  seg: { flexDirection: 'row', borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4, overflow: 'hidden' },
  segItem: { paddingHorizontal: 13, paddingVertical: 7 },
  segText: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 13, lineHeight: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: { paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  chipText: { color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13, lineHeight: 16 },
}));
