import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Fonts, Tokens } from '../../../../constants/Colors';
import { themedStyles } from '../../../../constants/themes';
import type { MobileQuestionAnswer, MobileQuestionDraft, MobileQuestionItem } from '../../MobileQuestions';
import { CheckIcon } from './TypedIcons';
import { LockIcon } from './SecretCard';
import { optionAnswer, primaryOption, typedCanSend, typedCardOf, typedFooter, typedOptions, serializeTypedAnswer } from './typedAnswer';

export type TypedFooterProps = {
  question: MobileQuestionItem;
  draft: MobileQuestionDraft;
  hasDraft: boolean;
  accent: string;
  sending: boolean;
  // Review: the answer is already on its way and the card shows its result.
  answered: boolean;
  canSkip: boolean;
  onSkip: () => void;
  onSend: (answer: MobileQuestionAnswer, kind?: 'approve' | 'feedback') => void;
  onChange: (draft: MobileQuestionDraft) => void;
  // A secret entry card's Save: sends the values to the store, not an answer.
  secret?: { canSave: boolean; saving: boolean; saved: boolean; onSave: () => void };
};

// The footer of a typed card. Send answers this card only; it is never a send-all.
export default function TypedFooter({ question, draft, hasDraft, accent, sending, answered, canSkip, onSkip, onSend, onChange, secret }: TypedFooterProps) {
  const card = typedCardOf(question)!;
  const footer = typedFooter(card, draft);
  const options = typedOptions(question);
  const primaryStyle = [styles.primary, { backgroundColor: accent, borderColor: accent }];
  const primaryText = [styles.primaryText, { color: Tokens.palette.onAccent }];
  const off = sending ? styles.off : null;
  const skip = canSkip ? (
    <Pressable testID="questions-skip" accessibilityRole="button" accessibilityState={{ disabled: sending }} disabled={sending}
      onPress={onSkip} style={[styles.secondary, off]}>
      <Text style={styles.secondaryText}>Skip</Text>
    </Pressable>
  ) : null;

  if (secret) {
    if (secret.saved) return null;
    const ready = secret.canSave && !sending;
    return (
      <View testID="questions-typed-footer" style={styles.row}>
        {skip}
        <Pressable testID="questions-secret-save" accessibilityRole="button" accessibilityState={{ disabled: !ready }} disabled={!ready}
          onPress={secret.onSave} style={[ready ? primaryStyle : styles.disabledPrimary, styles.withIcon, secret.saving && styles.off]}>
          <LockIcon color={ready ? Tokens.palette.onAccent : Tokens.palette.muted} size={15} />
          <Text style={ready ? primaryText : styles.disabledText}>{secret.saving ? 'Saving' : 'Save'}</Text>
        </Pressable>
      </View>
    );
  }

  if (footer.variant === 'routine') {
    const [first, second] = options;
    return (
      <View testID="questions-typed-footer" style={styles.row}>
        <Pressable testID="questions-typed-secondary" accessibilityRole="button" disabled={sending}
          onPress={() => onSend(optionAnswer(question, draft, second.index, false))} style={[styles.outline, { borderColor: `${accent}66` }, off]}>
          <Text style={styles.outlineText}>{second.label}</Text>
        </Pressable>
        <Pressable testID="questions-typed-primary" accessibilityRole="button" disabled={sending}
          onPress={() => onSend(optionAnswer(question, draft, first.index, false))} style={[...primaryStyle, off]}>
          <Text style={primaryText}>{first.label}</Text>
        </Pressable>
      </View>
    );
  }

  if (footer.variant === 'review') {
    if (answered) return null;
    const approve = options[0];
    if (draft.customOpen) {
      const empty = draft.note.trim().length === 0;
      return (
        <View testID="questions-typed-footer" style={styles.row}>
          <Pressable testID="questions-feedback-cancel" accessibilityRole="button" disabled={sending}
            onPress={() => onChange({ ...draft, customOpen: false, note: '' })} style={[styles.secondary, styles.secondaryWide, off]}>
            <Text style={styles.secondaryText}>Cancel</Text>
          </Pressable>
          <Pressable testID="questions-feedback-send" accessibilityRole="button" accessibilityState={{ disabled: sending || empty }} disabled={sending || empty}
            onPress={() => onSend({ customText: draft.note.trim() }, 'feedback')} style={[...primaryStyle, (sending || empty) && styles.off]}>
            <Text style={primaryText}>Send feedback</Text>
          </Pressable>
        </View>
      );
    }
    return (
      <View testID="questions-typed-footer" style={styles.row}>
        <Pressable testID="questions-feedback-open" accessibilityRole="button" disabled={sending}
          onPress={() => onChange({ ...draft, customOpen: true })} style={[styles.outline, { borderColor: Tokens.palette.lineStrong }, off]}>
          <Text style={styles.outlineText}>Give feedback</Text>
        </Pressable>
        <Pressable testID="questions-review-approve" accessibilityRole="button" disabled={sending}
          onPress={() => onSend({ selectedOptionIndex: approve.index }, 'approve')} style={[...primaryStyle, styles.withIcon, off]}>
          <CheckIcon color={Tokens.palette.onAccent} />
          <Text style={primaryText}>{approve.label}</Text>
        </Pressable>
      </View>
    );
  }

  if (footer.variant === 'action') {
    const done = primaryOption(question);
    const code = footer.hasInput;
    const ready = code ? typedCanSend(question, draft, hasDraft) : true;
    return (
      <View testID="questions-typed-footer" style={styles.row}>
        {skip}
        <Pressable testID="questions-typed-primary" accessibilityRole="button" accessibilityState={{ disabled: sending || !ready }} disabled={sending || !ready}
          onPress={() => onSend(code ? serializeTypedAnswer(question, draft, hasDraft) : optionAnswer(question, draft, done.index, true))}
          style={[...primaryStyle, (sending || !ready) && styles.off]}>
          <Text style={primaryText}>{code ? 'Send code' : done.label}</Text>
        </Pressable>
      </View>
    );
  }

  const ready = typedCanSend(question, draft, hasDraft);
  return (
    <View testID="questions-typed-footer" style={styles.row}>
      {skip}
      <Pressable testID="questions-typed-send" accessibilityRole="button" accessibilityState={{ disabled: sending || !ready }} disabled={sending || !ready}
        onPress={() => onSend(serializeTypedAnswer(question, draft, hasDraft))}
        style={[ready ? primaryStyle : styles.disabledPrimary, sending && styles.off]}>
        <Text style={ready ? primaryText : styles.disabledText}>{sending ? 'Sending' : footer.sendLabel}</Text>
      </Pressable>
    </View>
  );
}

const styles = themedStyles(() => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  secondary: { minHeight: 44, minWidth: 76, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  secondaryWide: { minWidth: 100 },
  secondaryText: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.bold, fontSize: 15.5 },
  outline: { flex: 1, minHeight: 44, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 4 },
  outlineText: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 15.5 },
  primary: { flex: 1, minHeight: 44, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 4 },
  primaryText: { fontFamily: Fonts.rajdhani.bold, fontSize: 15.5 },
  withIcon: { flexDirection: 'row', gap: 8 },
  disabledPrimary: { flex: 1, minHeight: 44, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  disabledText: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.bold, fontSize: 15.5 },
  off: { opacity: 0.55 },
}));
