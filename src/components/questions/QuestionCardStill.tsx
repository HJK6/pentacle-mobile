import React from 'react';
import { Text, TextInput, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { laneGlyph } from 'pentacle-chat-core';
import type { LaneIconKey, PentacleQuestionCardKind } from 'pentacle-chat-core';

import { Fonts, MACHINES, Tokens } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';
import { getAssistantStreamId, getHostMachineName } from '../../config/local';
import type { SavedQuestionCard } from '../../services/savedParts';
import SourceMark from './SourceMark';
import { KindIcon } from './typed/TypedIcons';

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

const KIND_NAMES: Record<string, string> = { approval: 'Approval', decision: 'Decision', action: 'Action', input: 'Input', check: 'Check', review: 'Review' };
type CardKind = { readonly kind: string; readonly subkind?: string };

export function kindTitle(card: CardKind | null) {
  if (!card) return 'QUESTION';
  return [KIND_NAMES[card.kind], card.kind === 'review' && card.subkind !== 'report' ? 'Design' : card.subkind].filter(Boolean).join(' · ').toUpperCase();
}

/** Who asks, and above it the number of the question or the kind of a typed card. `accessory` keeps its place when it is null. */
export function QuestionCardHeading({ mark, accent, kind, counter, source, accessory }: {
  mark: React.ReactNode; accent: string; kind?: CardKind; counter: string; source: string; accessory?: React.ReactNode;
}) {
  return (
    <>
      {mark}
      <View style={styles.headerCopy}>
        <View style={styles.titleRow}>
          {kind ? (
            <View testID="questions-kind" style={styles.kindLine}>
              <KindIcon kind={kind.kind as PentacleQuestionCardKind} subkind={kind.subkind} color={accent} />
              <Text testID="questions-counter" numberOfLines={accessory === undefined ? undefined : 1} style={[styles.counter, { color: accent }, { flexShrink: 1 }]}>
                {kindTitle(kind)}
              </Text>
            </View>
          ) : <Text testID="questions-counter" numberOfLines={1} style={[styles.counter, { color: accent }, { flexShrink: 1 }]}>{counter}</Text>}
          {kind || accessory === undefined ? null : <View testID="questions-header-accessory" style={styles.accessory}>{accessory}</View>}
        </View>
        <View style={styles.titleRow}>
          <Text testID="questions-subtitle" numberOfLines={1} style={[styles.subtitle, { flexShrink: 1 }]}>{source}</Text>
          {/* A typed card keeps its whole kind line: the mic moves down beside the source. */}
          {kind && accessory !== undefined ? <View testID="questions-header-accessory" style={styles.accessory}>{accessory}</View> : null}
        </View>
      </View>
    </>
  );
}

export function Chevron({ color, flip = false }: { color: string; flip?: boolean }) {
  return (
    <Svg width={17} height={17} viewBox="0 0 24 24" fill="none" style={flip ? styles.flip : undefined}>
      <Path d="M9 18l6-6-6-6" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** The lane mark in the heading, as `QuestionSourceMark` draws it for a lane it reads from the stream. */
export function LaneMark({ lane, accent }: { lane: string; accent: string }) {
  return (
    <View style={[stillStyles.laneRing, { borderColor: accent }]}>
      <View style={stillStyles.laneIcon}>
        <Svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke={accent} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
          {laneGlyph(lane as LaneIconKey).map(([kind, shape], index) => typeof shape === 'string' ? <Path key={index} d={shape} />
            : kind === 'rect' ? <Rect key={index} {...shape} /> : <Circle key={index} {...shape} />)}
        </Svg>
      </View>
    </View>
  );
}

/** The dots of the deck with the first question on top. */
const StillDots = ({ count, accent }: { count: number; accent: string }) => (
  <View style={stillStyles.dots}>
    {Array.from({ length: count }, (_, index) => (
      <View key={index} style={[stillStyles.dot, { width: index ? 8 : 22, backgroundColor: index ? Tokens.palette.line : accent }]} />
    ))}
  </View>
);
/** An empty field of the card. It is the picture of one and takes no words. */
const StillField = ({ accent, placeholder, lines }: { accent: string; placeholder: string; lines?: number }) => (
  <TextInput value="" editable={false} multiline numberOfLines={lines} placeholder={placeholder} placeholderTextColor={Tokens.palette.muted}
    style={[questionStyles.textarea, { borderColor: `${accent}66` }]} />
);

/**
 * The card of the saved picture: what the live card showed in the chat, with nothing chosen and nothing to tap.
 * The body and the footer of a typed card are given by `StillQuestion`, which draws them with the live card's own.
 * With `titleOnly` the heading and the title stand alone, so it can be lower than the live card.
 */
export function StillQuestionCard({ card, typed }: { card: SavedQuestionCard; typed?: { body: React.ReactNode; footer: React.ReactNode } }) {
  const isAssistant = card.from === getAssistantStreamId();
  const machineName = getHostMachineName(card.from.split(':')[0]);
  const accent = card.kind || isAssistant ? Tokens.palette.green : MACHINES[machineName].accent;
  return (
    <View testID="saved-question-card" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.root, styles.card, { borderColor: `${accent}88` }]}>
      <View style={[styles.header, { paddingTop: 12, borderBottomColor: `${accent}33` }]}>
        <QuestionCardHeading accent={accent} kind={card.kind} counter={`QUESTION 1 / ${card.count}`} source={card.source} accessory={null}
          mark={card.lane ? <LaneMark lane={card.lane} accent={accent} />
            : <SourceMark isAssistant={isAssistant} assistantSigil="djinni" machineName={machineName} accent={accent} size={32} />} />
        <View style={styles.closeButton}><Text style={styles.closeText}>×</Text></View>
      </View>
      <View style={[styles.bodyWrap, styles.cardBody]}>
        <View style={[styles.body, styles.cardBody]}>
          <View style={[styles.cardScroll, stillStyles.page]}>
            <View style={styles.bodyContent}>
              {typed ? typed.body : card.titleOnly ? (card.title ? card.kind ? <Text style={stillStyles.typedTitle}>{card.title}</Text>
                : <QuestionWords title={card.title} testPrefix="saved-question" /> : null) : (
                <View style={questionStyles.questionOne}>
                  <QuestionWords title={card.title ?? ''} words={card.words} testPrefix="saved-question" />
                  <View style={questionStyles.options}>
                    {card.options?.map((option, index) => (
                      <View key={index} style={questionStyles.optionContainer}>
                        <View style={questionStyles.option}><QuestionChoice label={option.label} description={option.description} accent={accent} /></View>
                      </View>
                    ))}
                    {card.options?.length ? (
                      <View style={questionStyles.optionContainer}><View style={questionStyles.option}><CustomChoice accent={accent} /></View></View>
                    ) : null}
                    {card.field ? (
                      <View style={questionStyles.optionContainer}>
                        <StillField accent={accent} placeholder="Type your answer…" />
                        <View style={questionStyles.optionNoteRow}>
                          <Text style={[questionStyles.noteGlyph, { color: accent }]}>⌁</Text>
                          <StillField accent={accent} placeholder="Notes…" lines={2} />
                        </View>
                      </View>
                    ) : null}
                  </View>
                </View>
              )}
            </View>
          </View>
        </View>
      </View>
      {typed ? (
        <View style={[styles.footer, { borderTopColor: `${accent}22`, paddingBottom: 14 }]}>
          {card.count > 1 ? <>
            <StillDots count={card.count} accent={accent} />
            <View style={styles.typedNav}>
              <View style={[styles.typedNavButton, stillStyles.off]}><Chevron color={accent} flip /></View>
              <Text style={styles.typedPosition}>{`1 / ${card.count}`}</Text>
              <View style={styles.typedNavButton}><Chevron color={accent} /></View>
            </View>
          </> : null}
          {typed.footer}
        </View>
      ) : card.titleOnly ? null : (
        <View style={[styles.footer, { borderTopColor: `${accent}22`, paddingBottom: 14 }]}>
          <StillDots count={card.count} accent={accent} />
          <View style={styles.actions}>
            {card.later ? <View style={[stillStyles.later, { borderColor: accent }]}><Text style={[stillStyles.laterText, { color: accent }]}>Later</Text></View> : null}
            {card.skip ? <View style={[styles.navButton, { borderColor: `${accent}55` }]}><Text style={[styles.navText, { color: accent }]}>Skip</Text></View> : null}
            {card.count > 1 ? (
              <View style={[styles.navButton, styles.grow, { borderColor: accent, backgroundColor: accent }]}>
                <Text style={[styles.navText, { color: Tokens.palette.ink }]}>Next</Text>
                <Chevron color={Tokens.palette.ink} />
              </View>
            ) : (
              <View style={[styles.navButton, styles.grow, styles.unanswered]}><Text style={[styles.navText, { color: Tokens.palette.dim }]}>1 unanswered</Text></View>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

// The frame, heading and footer of the card in a chat, for the live card's own styles as well.
export const questionCardStyles = () => ({
  card: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4, overflow: 'hidden' },
  cardBody: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  cardScroll: { maxHeight: 330 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  kindLine: { flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1 },
  root: { flex: 1, backgroundColor: Tokens.palette.ink },
  header: { paddingHorizontal: 16, paddingBottom: 13, borderBottomWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 10, zIndex: 1 },
  headerCopy: { flex: 1, minWidth: 0, gap: 1 },
  counter: { fontFamily: Fonts.jetBrainsMono.bold, fontSize: 11, letterSpacing: 1.5 },
  subtitle: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13 },
  accessory: { flexShrink: 0 },
  closeButton: { width: 34, height: 34, flexShrink: 0, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  closeText: { color: Tokens.palette.dim, fontSize: 24, fontWeight: '200' },
  bodyWrap: { flex: 1, zIndex: 1 },
  body: { flex: 1 },
  bodyContent: { paddingVertical: 20, paddingHorizontal: 16, gap: 14 },
  footer: { borderTopWidth: 1, paddingTop: 12, paddingHorizontal: 16, gap: 13, backgroundColor: Tokens.palette.ink, zIndex: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  navButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderRadius: 4, paddingVertical: 12, paddingHorizontal: 14 },
  grow: { flex: 1 },
  navText: { fontFamily: Fonts.rajdhani.bold, fontSize: 15.5 },
  unanswered: { backgroundColor: 'transparent', borderColor: Tokens.palette.line },
  flip: { transform: [{ scaleX: -1 }] },
  typedNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  typedNavButton: { width: 40, height: 30, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  typedPosition: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 11, letterSpacing: 1 },
} as const);
const styles = themedStyles(questionCardStyles);

// What the live card takes from parts that act: its dots, Later, the lane mark and the title of a typed card.
const stillStyles = themedStyles(() => ({
  page: { overflow: 'hidden' },
  off: { opacity: 0.6 },
  laneRing: { width: 32, height: 32, borderRadius: 16, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  laneIcon: { width: 19, height: 19, alignItems: 'center', justifyContent: 'center' },
  typedTitle: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 19, lineHeight: 24 },
  dots: { minHeight: 12, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 7 },
  dot: { height: 8, borderRadius: 999 },
  later: { borderWidth: 1, borderRadius: 8, minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  laterText: { fontFamily: Fonts.rajdhani.bold, fontSize: 15 },
}));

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
