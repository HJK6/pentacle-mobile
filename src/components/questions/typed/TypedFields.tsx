import React from 'react';
import * as Clipboard from 'expo-clipboard';
import { Pressable, Text, TextInput, View, type TextInputProps } from 'react-native';
import { Fonts, Tokens } from '../../../../constants/Colors';
import { themedStyles } from '../../../../constants/themes';
import type { MobileQuestionDraft } from '../../MobileQuestions';
import type { typedCardOf } from './typedAnswer';

export function InputField({ card, draft, accent, disabled, onChange, onFocus, onBlur, testPrefix }: {
  card: NonNullable<ReturnType<typeof typedCardOf>>; draft: MobileQuestionDraft; accent: string; disabled?: boolean;
  onChange: (draft: MobileQuestionDraft) => void; onFocus?: TextInputProps['onFocus']; onBlur?: TextInputProps['onBlur']; testPrefix: string;
}) {
  const units = card.input?.units ?? [];
  const unit = draft.unit ?? units[0];
  return (
    <View style={[styles.field, { borderColor: `${accent}66` }]}>
      <TextInput
        testID={`${testPrefix}-input`}
        value={draft.text}
        onChangeText={(text) => { if (!disabled) onChange({ ...draft, text }); }}
        onFocus={onFocus}
        onBlur={onBlur}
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

export function CodeField({ inputId, draft, accent, disabled, placeholder, onChange, onFocus, onBlur, testPrefix }: {
  inputId?: string; draft: MobileQuestionDraft; accent: string; disabled?: boolean; placeholder: string;
  onChange: (draft: MobileQuestionDraft) => void; onFocus?: TextInputProps['onFocus']; onBlur?: TextInputProps['onBlur']; testPrefix: string;
}) {
  const latest = React.useRef<MobileQuestionDraft | null>(null);
  React.useEffect(() => {
    latest.current = disabled ? null : draft;
    return () => { latest.current = null; };
  }, [disabled, draft]);
  const paste = async () => {
    try {
      const text = (await Clipboard.getStringAsync()).trim();
      if (text && latest.current === draft) onChange({ ...draft, text });
    } catch { /* the clipboard is unavailable: he can type the code */ }
  };
  return (
    <View style={[styles.field, styles.code, { borderColor: `${accent}66` }]}>
      <TextInput
        testID={inputId ?? `${testPrefix}-code`}
        value={draft.text}
        onChangeText={(text) => { if (!disabled) onChange({ ...draft, text }); }}
        onFocus={onFocus}
        onBlur={onBlur}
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
  field: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingHorizontal: 12, borderWidth: 1, borderRadius: 4, backgroundColor: Tokens.palette.codePanel },
  fieldInput: { flex: 1, color: Tokens.palette.text, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 24, lineHeight: 28 },
  code: { gap: 12 },
  codeInput: { fontSize: 13, lineHeight: 17, letterSpacing: 1.5, paddingVertical: 0 },
  paste: { fontFamily: Fonts.jetBrainsMono.bold, fontSize: 11, letterSpacing: 1 },
  seg: { flexDirection: 'row', borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4, overflow: 'hidden' },
  segItem: { paddingHorizontal: 13, paddingVertical: 7 },
  segText: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 13, lineHeight: 16 },
}));
