import React from 'react';
import { Text, View } from 'react-native';

import { Fonts, Tokens } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';

// What a question looks like, apart from what it does: the live card and its saved picture draw these same parts.
// They take words and looks only. Nothing here reads the stream, a draft or a secret, and nothing answers a tap.

export function splitSentences(description: string) {
  return (description.match(/[\s\S]*?[.!?]+(?=\s|$)|[\s\S]+$/g) || []).map(sentence => sentence.trim()).filter(Boolean);
}

/** The question, and under it what was written behind its question mark. */
export function QuestionWords({ title, words, compact = false, testPrefix }: { title: string; words?: string; compact?: boolean; testPrefix: string }) {
  return (
    <View style={questionStyles.promptBlock}>
      <Text testID={`${testPrefix}-prompt`} style={[questionStyles.prompt, compact && questionStyles.compactPrompt]}>{title}</Text>
      {words ? <Text testID={`${testPrefix}-context`} style={questionStyles.promptContext}>{words}</Text> : null}
    </View>
  );
}

/** The inside of a choice: its mark, its label and its description, one point per sentence after the first. */
export function QuestionChoice({ label, description, accent, selected = false, compact = false, testID }: {
  label: string; description?: string; accent: string; selected?: boolean; compact?: boolean; testID?: string;
}) {
  return (
    <>
      <View style={[questionStyles.optionMarker, selected && { borderColor: accent, backgroundColor: accent }]} />
      <View style={questionStyles.optionCopy}>
        <Text style={[questionStyles.optionLabel, !selected && { color: accent }, compact && questionStyles.compactOptionLabel]}>{label}</Text>
        {description ? (
          compact ? <Text testID={testID} style={[questionStyles.optionDescription, questionStyles.compactOptionDescription]}>{description}</Text>
            : <View style={questionStyles.descriptionBlock}>
              <Text testID={testID} style={[questionStyles.optionDescription, selected && { color: Tokens.palette.text }]}>{splitSentences(description)[0]}</Text>
              {splitSentences(description).slice(1).map((sentence, index) => <View key={index} style={questionStyles.bulletRow}>
                <Text style={[questionStyles.bulletText, { color: accent, opacity: 0.7 }]}>·</Text>
                <Text style={[questionStyles.bulletText, { flex: 1 }]}>{sentence}</Text>
              </View>)}
            </View>
        ) : null}
      </View>
    </>
  );
}

/** The inside of the last choice, an answer in the person's own words. */
export function CustomChoice({ accent, open = false, marked = false, compact = false }: { accent: string; open?: boolean; marked?: boolean; compact?: boolean }) {
  return (
    <>
      <View style={[questionStyles.optionMarker, marked && { borderColor: accent }]} />
      <Text style={[questionStyles.optionLabel, !open && { color: accent }, compact && questionStyles.compactOptionLabel]}>Custom</Text>
    </>
  );
}

export const questionStyles = themedStyles(() => ({
  questionOne: { gap: 13 },
  prompt: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 16.5, lineHeight: 22 },
  compactPrompt: { fontSize: 16, lineHeight: 20.2, marginBottom: 2 },
  promptBlock: { gap: 7 },
  promptContext: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13.5, lineHeight: 20 },
  options: { gap: 9 },
  descriptionBlock: { gap: 4, marginTop: 2 },
  bulletRow: { flexDirection: 'row', gap: 7 },
  bulletText: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 12.5, lineHeight: 17.5 },
  optionContainer: { borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4, overflow: 'hidden' },
  option: { minHeight: 58, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  optionMarker: { width: 15, height: 15, borderRadius: 8, borderWidth: 1, borderColor: Tokens.palette.muted },
  optionCopy: { flex: 1, gap: 3 },
  optionLabel: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 15 },
  compactOptionLabel: { fontSize: 14.5 },
  optionDescription: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 18 },
  compactOptionDescription: { fontSize: 12.5, lineHeight: 17.5 },
  optionNoteRow: { paddingHorizontal: 14, paddingBottom: 12, flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  noteGlyph: { fontSize: 15, lineHeight: 22, opacity: 0.7 },
  textarea: { flex: 1, minHeight: 58, borderWidth: 1, borderRadius: 4, color: Tokens.palette.text, backgroundColor: Tokens.palette.codePanel, paddingHorizontal: 12, paddingVertical: 10, fontFamily: Fonts.rajdhani.medium, fontSize: 14.5, lineHeight: 21, textAlignVertical: 'top' },
}));
