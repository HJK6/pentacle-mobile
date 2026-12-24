import type {
  PentacleQuestionCard,
  PentacleQuestionCardBlock,
} from 'pentacle-chat-core';
import type { ReadQuestionCard } from '../../../services/typedQuestionCard';
import type { MobileQuestionAnswer, MobileQuestionDraft, MobileQuestionItem } from '../../MobileQuestions';

// What a typed question card shows as selected, when it can be sent and what it sends. Pure, so
// each rule of the card contract is asserted without rendering. The one text slot of an answer is
// encoded here (docs: spec_pentacle__question_card_types_2026_12 § Answers do not change).

export type TypedOption = MobileQuestionItem['options'][number] & {
  value?: string;
  group?: string;
  chip?: string;
  entry?: { type: 'number'; unit: string; min: number; max: number; step: number; initial: number };
  image?: { blob: { sha: string; mime: string; bytes: number }; alt: string };
};

export const typedCardOf = (question: Pick<MobileQuestionItem, 'options'>): ReadQuestionCard | null =>
  ((question as { typed_card?: ReadQuestionCard }).typed_card) ?? null;

// A secret entry card: drawn with its own fields only on the deck's card; anywhere else it is its body and
// the decline, with no field a value could be typed into, no "Something else" and no voice.
// `secret_kind` marks one whose card this build cannot read: still no field, note, voice or "Something else".
export const isSecretQuestion = (question: Pick<MobileQuestionItem, 'options'>) =>
  typedCardOf(question)?.subkind === 'secret' || (question as { secret_kind?: boolean }).secret_kind === true;

export const typedOptions = (question: Pick<MobileQuestionItem, 'options'>) =>
  (question.options || []).filter((option) => !option.meta) as TypedOption[];

export function recommendedIndex(question: MobileQuestionItem): number | null {
  const card = typedCardOf(question);
  if (!card?.recommended) return null;
  return typedOptions(question).find((option) => option.value === card.recommended)?.index ?? null;
}

// The recommendation is shown selected until anything on the card has been touched. It is a
// suggestion: it never counts as an answer in the deck, only when Send is pressed on this card.
export function typedSelection(question: MobileQuestionItem, draft: MobileQuestionDraft, hasDraft: boolean): number[] {
  if (hasDraft) return draft.selectedIndices;
  const recommended = recommendedIndex(question);
  return recommended === null ? [] : [recommended];
}

// The question's text under the title, unless blocks carry the card's content.
export const introBody = (card: PentacleQuestionCard, question: MobileQuestionItem, title: string) =>
  (card.blocks?.length ?? 0) === 0 && question.prompt && question.prompt !== title ? question.prompt : undefined;

// An action card without an input answers with one option on its primary button: the recommended one when
// the card names it, otherwise the first. The other options are chips.
export function primaryOption(question: MobileQuestionItem) {
  const options = typedOptions(question);
  const recommended = recommendedIndex(question);
  return options.find((option) => option.index === recommended) ?? options[0];
}

export function entryOption(question: MobileQuestionItem) {
  return typedOptions(question).find((option) => option.entry);
}

export function entryValue(option: TypedOption, draft: MobileQuestionDraft) {
  return draft.entry ?? option.entry?.initial ?? 0;
}

const entryText = (option: TypedOption, draft: MobileQuestionDraft) =>
  `${entryValue(option, draft)}${option.entry?.unit ?? ''}`;

export function inputText(card: PentacleQuestionCard, draft: MobileQuestionDraft) {
  const value = draft.text.trim();
  if (!value) return '';
  if (card.input?.type !== 'number') return value;
  const unit = draft.unit ?? card.input.units?.[0];
  return unit ? `${value} ${unit}` : value;
}

// A typed value is sendable once it is non-empty, and a number must be one.
const inputReady = (card: PentacleQuestionCard, draft: MobileQuestionDraft) =>
  draft.text.trim().length > 0 && (card.input?.type !== 'number' || Number.isFinite(Number(draft.text)));

const withNote = (first: string, note: string) => [first, note.trim()].filter(Boolean).join('\n');

// Counts toward the deck's answered marks: a recommendation alone does not.
export function typedAnswered(question: MobileQuestionItem, draft: MobileQuestionDraft) {
  const card = typedCardOf(question);
  if (!card) return false;
  if (card.kind === 'input') return inputReady(card, draft);
  if (card.input && inputReady(card, draft)) return true;
  return draft.selectedIndices.length > 0 || draft.note.trim().length > 0;
}

// Whether the card's Send can go now. Unlike the deck marks, the recommendation counts here.
export function typedCanSend(question: MobileQuestionItem, draft: MobileQuestionDraft, hasDraft: boolean) {
  const card = typedCardOf(question);
  if (!card) return false;
  if (card.kind === 'input') return typedAnswered(question, draft);
  if (card.input) return inputReady(card, draft);
  return typedSelection(question, draft, hasDraft).length > 0 || draft.note.trim().length > 0;
}

export function serializeTypedAnswer(question: MobileQuestionItem, draft: MobileQuestionDraft, hasDraft: boolean): MobileQuestionAnswer {
  const card = typedCardOf(question);
  const note = draft.note.trim();
  if (card?.kind === 'input') return { text: withNote(inputText(card, draft), note) };
  if (card?.input && draft.text.trim()) return { customText: inputText(card, draft) };
  const selected = [...typedSelection(question, draft, hasDraft)].sort((a, b) => a - b);
  if (selected.length === 0) return note ? { customText: note } : {};
  // An action card draws no number field, so an option's entry is never sent from it.
  const entry = card?.kind === 'action' ? undefined : entryOption(question);
  const slot = entry && selected.includes(entry.index) ? withNote(entryText(entry, draft), note) : note;
  return {
    ...(question.multiSelect ? { selectedOptionIndices: selected } : { selectedOptionIndex: selected[0] }),
    ...(slot ? { note: slot } : {}),
  };
}

// Decimal places a number needs to be written exactly (1e-7 needs 7, 0.25 needs 2).
function places(value: number) {
  const [mantissa, exponent = '0'] = String(Math.abs(value)).split('e');
  return Math.max(0, (mantissa.split('.')[1] ?? '').length - Number(exponent));
}

export function stepEntry(option: TypedOption, draft: MobileQuestionDraft, direction: 1 | -1) {
  const entry = option.entry;
  if (!entry) return draft.entry ?? 0;
  const current = entryValue(option, draft);
  const digits = Math.min(15, Math.max(places(entry.step), places(current)));
  const next = Number((current + direction * entry.step).toFixed(digits));
  return Math.min(entry.max, Math.max(entry.min, next));
}

export type TypedFooter =
  | { variant: 'default'; sendLabel: string }
  | { variant: 'routine' }
  | { variant: 'action'; hasInput: boolean }
  | { variant: 'review' };

export function typedFooter(card: PentacleQuestionCard, draft: MobileQuestionDraft): TypedFooter {
  if (card.kind === 'review') return { variant: 'review' };
  // An own answer typed on a routine is sent alone by the ordinary Send; its two buttons come back when the field is empty.
  if (card.subkind === 'routine' && !draft.note.trim()) return { variant: 'routine' };
  // An own answer typed on an action card is sent alone, like on any card; the done option is then a chip.
  if (card.kind === 'action' && !card.input && draft.note.trim()) return { variant: 'default', sendLabel: 'Send' };
  if (card.kind === 'action') return { variant: 'action', hasInput: !!card.input };
  if (card.kind === 'input') {
    const text = inputText(card, draft);
    return { variant: 'default', sendLabel: text ? `Send ${text}` : 'Send' };
  }
  return { variant: 'default', sendLabel: 'Send' };
}

// Own-answer field placeholder, or null when the kind has none.
export function ownFieldPlaceholder(card: PentacleQuestionCard, hasSelection: boolean): string | null {
  if (card.kind === 'review') return null;
  if (card.kind === 'action' && card.input) return null;
  if (card.kind === 'input') return 'Add a note…';
  if (card.kind === 'check') return 'Say what you saw…';
  return hasSelection ? 'Add a note…' : 'Or type your answer…';
}

export type LaterChip = { id: 'hour' | 'tonight' | 'tomorrow'; label: string; at: Date };

// In 1 hour; Tonight at 9 PM local, hidden from 8 PM; Tomorrow morning at 8 AM local.
export function laterChips(now: Date): LaterChip[] {
  const at = (days: number, hour: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() + days);
    date.setHours(hour, 0, 0, 0);
    return date;
  };
  const chips: LaterChip[] = [{ id: 'hour', label: 'In 1 hour', at: new Date(now.getTime() + 60 * 60 * 1000) }];
  if (now.getHours() < 20) chips.push({ id: 'tonight', label: 'Tonight', at: at(0, 21) });
  chips.push({ id: 'tomorrow', label: 'Tomorrow morning', at: at(1, 8) });
  return chips;
}

export const isTextBlock = (block: PentacleQuestionCardBlock): block is Extract<PentacleQuestionCardBlock, { type: 'text' }> => block.type === 'text';

// A footer or chip option pressed on its own: that option is selected by the press, and what is
// typed in the card's field goes with it as a note.
export function optionAnswer(question: MobileQuestionItem, draft: MobileQuestionDraft, index: number, withNote: boolean): MobileQuestionAnswer {
  return serializeTypedAnswer(question, { ...draft, selectedIndices: [index], text: '', note: withNote ? draft.note : '' }, true);
}
