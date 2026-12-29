import React from 'react';
import type { SavedQuestionAnswer } from 'pentacle-chat-core';
import { Pressable, Text, View } from 'react-native';
import { Fonts, Tokens } from '../../../../constants/Colors';
import { themedStyles } from '../../../../constants/themes';
import type { MobileQuestionDraft, MobileQuestionItem } from '../../MobileQuestions';
import QuestionPicture from './QuestionPicture';
import { entryValue, stepEntry, toggleChoice, typedCardOf, typedOptions, typedSelection, type TypedOption } from './typedAnswer';

type Props = {
  question: MobileQuestionItem;
  draft: MobileQuestionDraft;
  hasDraft: boolean;
  accent: string;
  disabled?: boolean;
  onChange: (draft: MobileQuestionDraft) => void;
  onChoices?: (y: number) => void;
  testPrefix: string;
};

const GREEN_WASH = (accent: string) => `${accent}1e`;

function Marker({ on, accent, multi }: { on: boolean; accent: string; multi?: boolean }) {
  return <View style={[styles.marker, multi && styles.markerBox, on && { borderColor: accent, backgroundColor: accent }]} />;
}

const RecommendedMark = ({ accent }: { accent: string }) => <Text style={[styles.rec, { color: accent }]}>{'  RECOMMENDED'}</Text>;

function OptionContent({ option, on, multi, accent, recommended }: {
  option: Pick<TypedOption, 'label' | 'description'>; on: boolean; multi: boolean; accent: string; recommended: boolean;
}) {
  return (
    <>
      <Marker on={on} accent={accent} multi={multi} />
      <View style={styles.optionCopy}>
        <Text style={styles.optionLabel}>
          {option.label}
          {recommended ? <RecommendedMark accent={accent} /> : null}
        </Text>
        {option.description ? <Text style={styles.optionDescription}>{option.description}</Text> : null}
      </View>
    </>
  );
}

export function SavedOptions({ question, answer, accent, expanded }: {
  question: MobileQuestionItem; answer: SavedQuestionAnswer; accent: string; expanded: boolean;
}) {
  const recommended = typedCardOf(question)?.recommended;
  const options = typedOptions(question);
  const selected = answer.selectedIndices;
  const rows = expanded ? options : options.filter(option => selected.includes(option.index));
  const text = answer.text && (!expanded || !selected.length) ? answer.text : '';
  if (!rows.length && !text) return null;
  return (
    <View style={styles.stack}>
      {rows.map(option => {
        const on = selected.includes(option.index);
        const rec = expanded && !!recommended && option.value === recommended;
        return (
          <View key={option.index} accessible accessibilityRole="text"
            accessibilityLabel={[option.label, on && 'Selected', rec && 'Recommended', expanded && option.description].filter(Boolean).join(', ')}
            style={[styles.option, on && { borderColor: accent, backgroundColor: GREEN_WASH(accent) }]}>
            {expanded && option.image ? <QuestionPicture blob={option.image.blob} alt={option.image.alt} title={option.label} aspect={1.45} /> : null}
            <OptionContent option={expanded ? option : { label: option.label }} on={on} multi={!!question.multiSelect} accent={accent} recommended={rec} />
          </View>
        );
      })}
      {text ? (
        <View style={[styles.option, { borderColor: accent, backgroundColor: GREEN_WASH(accent) }]}>
          <OptionContent option={{ label: text }} on multi={false} accent={accent} recommended={false} />
        </View>
      ) : null}
    </View>
  );
}

// The answer area of a typed card: plain rows, grouped rows with chips, a number stepper, or picture tiles.
export default function TypedOptions({ question, draft, hasDraft, accent, disabled, onChange, onChoices, testPrefix }: Props) {
  const measure: import('react-native').ViewProps['onLayout'] = onChoices ? event => onChoices(event.nativeEvent.layout.y) : undefined;
  const card = typedCardOf(question)!;
  const options = typedOptions(question);
  const selected = typedSelection(question, draft, hasDraft);
  const multi = !!question.multiSelect;
  const recommended = card.recommended;
  const pictured = options.length > 0 && options.every((option) => option.image);

  const choose = (index: number) => {
    const next = toggleChoice(draft.selectedIndices, index, multi);
    onChange({ ...draft, selectedIndices: next });
  };

  if (pictured) {
    const picked = options.find((option) => selected.includes(option.index));
    return (
      <View testID={`${testPrefix}-pictures`} style={styles.stack} onLayout={measure}>
        <View style={styles.pics}>
          {options.map((option) => {
            const on = selected.includes(option.index);
            return (
              <Pressable key={option.index} testID={`${testPrefix}-option-${option.index}`} accessibilityRole={multi ? 'checkbox' : 'radio'}
                accessibilityState={{ checked: on, disabled: !!disabled }} accessibilityLabel={option.label} disabled={disabled}
                onPress={() => choose(option.index)}
                style={[styles.pic, on && { borderColor: accent, backgroundColor: GREEN_WASH(accent) }]}>
                <QuestionPicture blob={option.image!.blob} alt={option.image!.alt} title={option.label} aspect={1.45} />
                <Text style={styles.picTitle}>{option.label}</Text>
                {option.description ? <Text style={[styles.picMeta, on && { color: accent }]}>{option.description}</Text> : null}
              </Pressable>
            );
          })}
        </View>
        {picked ? (
          <View testID={`${testPrefix}-zoom`} style={styles.zoom}>
            <Text style={styles.zoomLabel}>{`${picked.label}, shown larger`}</Text>
            <QuestionPicture blob={picked.image!.blob} alt={picked.image!.alt} title={picked.label} aspect={1.45} testID={`${testPrefix}-zoom-picture`} opensAmong={[picked.image!.blob]} />
          </View>
        ) : null}
      </View>
    );
  }

  const rows: ({ kind: 'option'; option: TypedOption } | { kind: 'group'; name: string; options: TypedOption[] })[] = [];
  for (const option of options) {
    const last = rows[rows.length - 1];
    if (option.group && last?.kind === 'group' && last.name === option.group) last.options.push(option);
    else if (option.group) rows.push({ kind: 'group', name: option.group, options: [option] });
    else rows.push({ kind: 'option', option });
  }

  return (
    <View testID={`${testPrefix}-options`} style={styles.stack} onLayout={measure}>
      {rows.map((row) => {
        if (row.kind === 'group') {
          const active = row.options.find((option) => selected.includes(option.index));
          const first = row.options.find((option) => option.value === recommended) ?? row.options[0];
          return (
            <View key={row.name} testID={`${testPrefix}-group-${row.name}`}
              style={[styles.option, styles.optionColumn, active && { borderColor: accent, backgroundColor: GREEN_WASH(accent) }]}>
              <Pressable testID={`${testPrefix}-option-${first.index}`} accessibilityRole="radio" disabled={disabled}
                accessibilityState={{ checked: !!active, disabled: !!disabled }} accessibilityLabel={row.name}
                onPress={() => choose(active?.index ?? first.index)} style={styles.optionLine}>
                <Marker on={!!active} accent={accent} />
                <Text style={styles.optionLabel}>
                  {row.name}
                  {row.options.some((option) => option.value === recommended) ? <RecommendedMark accent={accent} /> : null}
                </Text>
              </Pressable>
              <View style={styles.scope}>
                <Text style={styles.scopeLabel}>Applies to</Text>
                <View style={styles.chips}>
                  {row.options.map((option) => {
                    const on = selected.includes(option.index);
                    return (
                      <Pressable key={option.index} testID={`${testPrefix}-chip-${option.index}`} accessibilityRole="radio" disabled={disabled}
                        accessibilityState={{ checked: on, disabled: !!disabled }} onPress={() => choose(option.index)}
                        style={[styles.chip, on && { borderColor: accent, backgroundColor: GREEN_WASH(accent) }]}>
                        <Text style={[styles.chipText, on && { color: Tokens.palette.text }]}>{option.chip}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </View>
          );
        }
        const { option } = row;
        const on = selected.includes(option.index);
        return (
          <Pressable key={option.index} testID={`${testPrefix}-option-${option.index}`} accessibilityRole={multi ? 'checkbox' : 'radio'}
            accessibilityState={{ checked: on, disabled: !!disabled }} disabled={disabled} onPress={() => choose(option.index)}
            style={[styles.option, on && { borderColor: accent, backgroundColor: GREEN_WASH(accent) }]}>
            <OptionContent option={option} on={on} multi={multi} accent={accent} recommended={option.value === recommended} />
            {option.entry ? (
              <View testID={`${testPrefix}-entry-${option.index}`} style={styles.stepper}>
                <Pressable testID={`${testPrefix}-entry-down`} accessibilityRole="button" accessibilityLabel="Decrease" disabled={disabled}
                  onPress={() => onChange({ ...draft, entry: stepEntry(option, draft, -1), selectedIndices: multi ? Array.from(new Set([...selected, option.index])) : [option.index] })}
                  style={styles.stepperButton}><Text style={styles.stepperGlyph}>−</Text></Pressable>
                <Text testID={`${testPrefix}-entry-value`} style={styles.stepperValue}>{`${entryValue(option, draft)}${option.entry.unit}`}</Text>
                <Pressable testID={`${testPrefix}-entry-up`} accessibilityRole="button" accessibilityLabel="Increase" disabled={disabled}
                  onPress={() => onChange({ ...draft, entry: stepEntry(option, draft, 1), selectedIndices: multi ? Array.from(new Set([...selected, option.index])) : [option.index] })}
                  style={styles.stepperButton}><Text style={styles.stepperGlyph}>+</Text></Pressable>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = themedStyles(() => ({
  stack: { gap: 8 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  optionColumn: { flexDirection: 'column', alignItems: 'stretch', gap: 8 },
  optionLine: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  optionCopy: { flex: 1, minWidth: 0 },
  optionLabel: { flexShrink: 1, color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 15, lineHeight: 19 },
  optionDescription: { marginTop: 2, color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 17.5 },
  rec: { fontFamily: Fonts.jetBrainsMono.bold, fontSize: 9, letterSpacing: 1 },
  marker: { width: 15, height: 15, borderRadius: 8, borderWidth: 1, borderColor: Tokens.palette.muted },
  markerBox: { borderRadius: 3 },
  scope: { paddingLeft: 27, gap: 6 },
  scopeLabel: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 9.5, letterSpacing: 1.3, textTransform: 'uppercase' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  chipText: { color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13, lineHeight: 16 },
  stepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  stepperButton: { width: 34, height: 32, alignItems: 'center', justifyContent: 'center' },
  stepperGlyph: { color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.bold, fontSize: 17 },
  stepperValue: { minWidth: 52, textAlign: 'center', color: Tokens.palette.text, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 15, lineHeight: 32, borderLeftWidth: 1, borderRightWidth: 1, borderColor: Tokens.palette.line },
  pics: { flexDirection: 'row', gap: 8 },
  pic: { flex: 1, minWidth: 0, gap: 7, paddingHorizontal: 7, paddingTop: 7, paddingBottom: 9, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  picTitle: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13, lineHeight: 16 },
  picMeta: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 9, letterSpacing: 0.8, textTransform: 'uppercase' },
  zoom: { gap: 8, padding: 10, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4, backgroundColor: Tokens.palette.panel },
  zoomLabel: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 9.5, letterSpacing: 1.3, textTransform: 'uppercase' },
}));
