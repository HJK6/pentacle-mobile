import React, { useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { Fonts, Tokens } from '../../../../constants/Colors';
import { themedStyles } from '../../../../constants/themes';
import { laterChips } from './typedAnswer';

export type LaterState = {
  now: () => Date;
  busy: boolean;
  error: string;
  // Snoozes this question until the time. Resolves false when the snooze failed.
  onChoose: (at: Date) => void;
};

const pad = (n: number) => String(n).padStart(2, '0');
const DAYS = 7;

// "Pick a time": day, hour and minute. The system's own date picker is a native module this
// build does not carry, so the time is chosen here and always lies in the future.
export function PickTimeSheet({ visible, now, accent, onCancel, onPick }: {
  visible: boolean; now: Date; accent: string; onCancel: () => void; onPick: (at: Date) => void;
}) {
  const start = new Date(now.getTime() + 60 * 60 * 1000);
  const [day, setDay] = useState(0);
  const [hour, setHour] = useState(start.getHours());
  const [minute, setMinute] = useState(Math.ceil(start.getMinutes() / 5) * 5 % 60);
  const at = new Date(now);
  at.setDate(at.getDate() + day);
  at.setHours(hour, minute, 0, 0);
  const future = at.getTime() > now.getTime();
  const dayLabel = (offset: number) => {
    if (offset === 0) return 'Today';
    if (offset === 1) return 'Tomorrow';
    const date = new Date(now);
    date.setDate(date.getDate() + offset);
    return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  };
  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View accessibilityViewIsModal testID="later-pick-sheet" style={styles.sheet}>
          <Text style={styles.sheetTitle}>Pick a time</Text>
          <View style={styles.dayRow}>
            {Array.from({ length: DAYS }, (_, offset) => (
              <Pressable key={offset} testID={`later-pick-day-${offset}`} accessibilityRole="radio" accessibilityState={{ checked: day === offset }}
                onPress={() => setDay(offset)} style={[styles.chip, day === offset && { borderColor: accent }]}>
                <Text style={[styles.chipText, day === offset && { color: Tokens.palette.text }]}>{dayLabel(offset)}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.timeRow}>
            <Stepper label="Hour" value={pad(hour)} onStep={(d) => setHour((hour + d + 24) % 24)} testID="later-pick-hour" />
            <Text style={styles.colon}>:</Text>
            <Stepper label="Minute" value={pad(minute)} onStep={(d) => setMinute((minute + d * 5 + 60) % 60)} testID="later-pick-minute" />
          </View>
          {future ? null : <Text style={styles.warn}>Pick a time that has not passed.</Text>}
          <View style={styles.sheetActions}>
            <Pressable testID="later-pick-cancel" accessibilityRole="button" onPress={onCancel} style={styles.sheetButton}>
              <Text style={styles.sheetButtonText}>Cancel</Text>
            </Pressable>
            <Pressable testID="later-pick-set" accessibilityRole="button" disabled={!future} onPress={() => onPick(at)}
              style={[styles.sheetButton, { backgroundColor: accent, borderColor: accent }, !future && styles.off]}>
              <Text style={[styles.sheetButtonText, { color: Tokens.palette.onAccent }]}>Snooze</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function Stepper({ label, value, onStep, testID }: { label: string; value: string; onStep: (direction: 1 | -1) => void; testID: string }) {
  return (
    <View style={styles.stepper}>
      <Pressable testID={`${testID}-up`} accessibilityRole="button" accessibilityLabel={`${label} up`} onPress={() => onStep(1)} style={styles.stepButton}><Text style={styles.stepGlyph}>+</Text></Pressable>
      <Text testID={`${testID}-value`} style={styles.stepValue}>{value}</Text>
      <Pressable testID={`${testID}-down`} accessibilityRole="button" accessibilityLabel={`${label} down`} onPress={() => onStep(-1)} style={styles.stepButton}><Text style={styles.stepGlyph}>−</Text></Pressable>
    </View>
  );
}

// "Or do it later" on an action card: choosing a time snoozes the question and sends nothing else.
export default function LaterChips({ state, accent, disabled, testPrefix }: { state: LaterState; accent: string; disabled?: boolean; testPrefix: string }) {
  const [picking, setPicking] = useState(false);
  const [, redraw] = useState(0);
  const now = state.now();
  const off = disabled || state.busy;
  return (
    <View testID={`${testPrefix}-later`} style={styles.block}>
      <Text style={styles.label}>Or do it later</Text>
      <View style={styles.chips}>
        {laterChips(now).map((chip) => (
          <Pressable key={chip.id} testID={`${testPrefix}-later-${chip.id}`} accessibilityRole="button" disabled={off}
            // The time is taken when the chip is pressed: the card may have been on screen for a while.
            onPress={() => {
              const current = laterChips(state.now()).find((item) => item.id === chip.id);
              // A preset that no longer exists (Tonight after 8 PM) snoozes nothing; the chips are drawn again.
              if (current) state.onChoose(current.at); else redraw((count) => count + 1);
            }} style={[styles.chip, off && styles.off]}>
            <Text style={styles.chipText}>{chip.label}</Text>
          </Pressable>
        ))}
        <Pressable testID={`${testPrefix}-later-pick`} accessibilityRole="button" disabled={off} onPress={() => setPicking(true)} style={[styles.chip, off && styles.off]}>
          <Text style={styles.chipText}>Pick a time</Text>
        </Pressable>
      </View>
      {state.error ? <Text testID={`${testPrefix}-later-error`} accessibilityLiveRegion="polite" style={styles.warn}>{state.error}</Text> : null}
      <PickTimeSheet visible={picking} now={now} accent={accent} onCancel={() => setPicking(false)}
        onPick={(at) => { setPicking(false); state.onChoose(at); }} />
    </View>
  );
}

const styles = themedStyles(() => ({
  block: { gap: 8 },
  label: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 9.5, lineHeight: 12, letterSpacing: 1.3, textTransform: 'uppercase' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: { paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  chipText: { color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13, lineHeight: 16 },
  off: { opacity: 0.5 },
  warn: { color: Tokens.palette.amber, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 10.5, lineHeight: 14 },
  backdrop: { flex: 1, backgroundColor: Tokens.palette.backdrop, justifyContent: 'flex-end' },
  sheet: { gap: 14, padding: 18, backgroundColor: Tokens.palette.panel, borderTopWidth: 1, borderColor: Tokens.palette.lineStrong },
  sheetTitle: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 18 },
  dayRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  timeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  colon: { color: Tokens.palette.text, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 24 },
  stepper: { alignItems: 'center', gap: 4 },
  stepButton: { width: 56, height: 36, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  stepGlyph: { color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.bold, fontSize: 18 },
  stepValue: { color: Tokens.palette.text, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 28, lineHeight: 34 },
  sheetActions: { flexDirection: 'row', gap: 10 },
  sheetButton: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  sheetButtonText: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 15.5 },
}));
