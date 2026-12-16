import React, { useEffect, useRef } from 'react';
import { Platform, Pressable, Text, TextInput, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { Fonts, Tokens } from '../../../../constants/Colors';
import { themedStyles } from '../../../../constants/themes';
import type { PentacleQuestionCardSecret, PentacleQuestionCardSecretField } from '../../../services/typedQuestionCard';
import type { SecretEntryControls } from './secretEntry';

// The secret entry card's fields, its two facts and the decline (qtypes-secret, qtypes-secret-shown).
// No free text field, no mic, no Paste button: pasting is the system's own paste.

const base = { fill: 'none', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
export const LockIcon = ({ color, size = 16 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" {...base} stroke={color}><Rect x="5" y="11" width="14" height="10" rx="2" /><Path d="M8 11V8a4 4 0 0 1 8 0v3" /></Svg>
);
const EyeIcon = ({ color, open }: { color: string; open: boolean }) => (
  <Svg width={18} height={18} viewBox="0 0 24 24" {...base} stroke={color}>
    {open
      ? <Path d="M3 3l18 18M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1M6.5 6.6A17.3 17.3 0 0 0 2 12s3.6 7 10 7a10.3 10.3 0 0 0 4.3-.9M9.9 9.9a3 3 0 0 0 4.2 4.2" />
      : <><Path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><Circle cx="12" cy="12" r="3" /></>}
  </Svg>
);

export type SecretCardProps = {
  secret: PentacleQuestionCardSecret;
  controls: SecretEntryControls;
  declineLabel: string;
  accent: string;
  disabled?: boolean;
  onDecline: () => void;
  onFocus?: () => void;
  testPrefix: string;
};

export default function SecretCard({ secret, controls, declineLabel, accent, disabled, onDecline, onFocus, testPrefix }: SecretCardProps) {
  const { entry } = controls;
  if (entry.saved) {
    return (
      <View testID={`${testPrefix}-secret-receipt`} style={styles.receipt}>
        <View style={styles.receiptHead}><LockIcon color={accent} /><Text style={[styles.receiptTitle, { color: accent }]}>Saved</Text></View>
        <Text style={styles.receiptLine}>{`Saved as ${secret.name}`}</Text>
      </View>
    );
  }
  // While this card saves, its fields and the decline rest; a save left in flight from before holds the decline only.
  const off = disabled || entry.saving;
  return (
    <>
      {secret.fields.map((field) => (
        <SecretField key={field.id} field={field} labelled={secret.fields.length > 1} controls={controls} accent={accent}
          disabled={off} onFocus={onFocus} testPrefix={testPrefix} />
      ))}
      <View style={styles.pay}>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Saved as</Text>
          <Text testID={`${testPrefix}-secret-saved-as`} style={styles.rowCode}>{secret.name}</Text>
        </View>
        <View style={[styles.row, styles.rowRule]}>
          <Text style={styles.rowLabel}>Used by</Text>
          <Text testID={`${testPrefix}-secret-used-by`} style={styles.rowValue}>{secret.used_by}</Text>
        </View>
      </View>
      <View style={styles.chips}>
        <Pressable testID={`${testPrefix}-secret-decline`} accessibilityRole="button" accessibilityState={{ disabled: off || entry.held }} disabled={off || entry.held}
          onPress={onDecline} style={styles.chip}>
          <Text style={styles.chipText}>{declineLabel}</Text>
        </Pressable>
      </View>
      {entry.error ? <Text testID={`${testPrefix}-secret-error`} accessibilityLiveRegion="polite" style={styles.error}>{entry.error}</Text> : null}
    </>
  );
}

function SecretField({ field, labelled, controls, accent, disabled, onFocus, testPrefix }: {
  field: PentacleQuestionCardSecretField; labelled: boolean; controls: SecretEntryControls; accent: string;
  disabled?: boolean; onFocus?: () => void; testPrefix: string;
}) {
  const value = controls.entry.values.get(field.id) ?? '';
  const shown = !field.secret || controls.entry.shown.has(field.id);
  // Shown, a secret value wraps onto as many lines as it needs; hidden it is one line of dots.
  const wraps = field.secret && shown;
  // iOS draws a hidden (secure) and a wrapping field as different inputs, so the toggle rebuilds it: put the
  // focus and the cursor back where they were. Only positions are kept here, never the value.
  const input = useRef<TextInput>(null);
  const focused = useRef(false);
  const cursor = useRef<{ start: number; end: number } | null>(null);
  const toggled = useRef(false);
  // iOS empties a secure field on the first edit after it gets the focus: it reports the field emptied, then
  // what was typed (or only the emptying, for delete). The kept value then leads every edit until the field
  // holds it again; the key pressed (onKeyPress comes first on iOS) tells a delete from the emptying.
  const refocused = useRef(false);
  const deleting = useRef(false);
  const lead = useRef<string | null>(null);
  const change = (text: string) => {
    const backspace = deleting.current;
    deleting.current = false;
    if (refocused.current) {
      refocused.current = false;
      // An edit that kept the value (no emptying happened) is taken as it is.
      const kept = text.startsWith(value) || (value.startsWith(text) && text.length === value.length - 1);
      if (value !== '' && !kept) {
        if (text === '' && backspace) { controls.setValue(field.id, value.slice(0, -1)); return; }
        lead.current = value;
        if (text !== '') controls.setValue(field.id, value + text);
        return;
      }
    }
    if (lead.current !== null && !text.startsWith(lead.current)) { controls.setValue(field.id, lead.current + text); return; }
    lead.current = null;
    controls.setValue(field.id, text);
  };
  useEffect(() => {
    if (!toggled.current) return;
    toggled.current = false;
    if (!focused.current) return;
    input.current?.focus();
    const at = cursor.current;
    if (at) input.current?.setSelection?.(at.start, at.end);
  }, [shown]);
  return (
    <View style={styles.fieldBlock}>
      {labelled ? <Text testID={`${testPrefix}-secret-label-${field.id}`} style={styles.fieldLabel}>{field.label}</Text> : null}
      <View style={[styles.field, { borderColor: `${accent}66` }]}>
        {field.secret ? <LockIcon color={accent} /> : null}
        <TextInput
          ref={input}
          testID={`${testPrefix}-secret-${field.id}`}
          accessibilityLabel={field.label}
          value={value}
          onChangeText={change}
          onKeyPress={(event) => { deleting.current = event.nativeEvent.key === 'Backspace'; }}
          onFocus={() => { focused.current = true; refocused.current = Platform.OS === 'ios' && !shown; lead.current = null; onFocus?.(); }}
          onBlur={() => { if (!toggled.current) focused.current = false; }}
          onSelectionChange={(event) => { cursor.current = event.nativeEvent.selection; }}
          placeholder={field.placeholder ?? ''}
          placeholderTextColor={Tokens.palette.faint}
          secureTextEntry={!shown}
          multiline={wraps}
          autoCorrect={false}
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="off"
          textContentType="none"
          importantForAutofill="no"
          editable={!disabled}
          style={[styles.input, field.secret && !shown && value !== '' && styles.hidden, wraps && styles.open]}
        />
        {field.secret ? (
          <Pressable testID={`${testPrefix}-secret-eye-${field.id}`} accessibilityRole="switch"
            accessibilityLabel={shown ? `Hide ${field.label}` : `Show ${field.label}`}
            accessibilityState={{ checked: shown, disabled: !!disabled }} disabled={disabled}
            onPressIn={() => { toggled.current = true; }}
            onPress={() => controls.toggleShown(field.id)} style={styles.eye}>
            <EyeIcon color={shown ? accent : Tokens.palette.dim} open={shown} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  fieldBlock: { gap: 6 },
  fieldLabel: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13.5, lineHeight: 18 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56, paddingHorizontal: 12, borderWidth: 1, borderRadius: 4, backgroundColor: Tokens.palette.codePanel },
  input: { flex: 1, color: Tokens.palette.text, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 15, lineHeight: 21, paddingVertical: 0 },
  hidden: { fontSize: 20, lineHeight: 28, letterSpacing: 3 },
  open: { paddingVertical: 10, letterSpacing: 0.4 },
  eye: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  pay: { borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4, backgroundColor: Tokens.palette.panel },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 14, paddingVertical: 8, paddingHorizontal: 12 },
  rowRule: { borderTopWidth: 1, borderTopColor: Tokens.palette.rowLine },
  rowLabel: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13.5, lineHeight: 18 },
  rowValue: { flexShrink: 1, textAlign: 'right', color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13.5, lineHeight: 18 },
  rowCode: { flexShrink: 1, textAlign: 'right', color: Tokens.palette.text, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 12.5, lineHeight: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  chipText: { color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13, lineHeight: 16 },
  error: { color: Tokens.palette.amber, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13.5, lineHeight: 18 },
  receipt: { gap: 4, paddingVertical: 8 },
  receiptHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  receiptTitle: { fontFamily: Fonts.rajdhani.bold, fontSize: 17, lineHeight: 22 },
  receiptLine: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13.5, lineHeight: 18 },
}));
