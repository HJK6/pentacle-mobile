import React, { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { PanResponder, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import type { DesignTarget, PentacleQuestionCard } from 'pentacle-chat-core';
import { Fonts, Tokens } from '../../../../constants/Colors';
import { themedStyles } from '../../../../constants/themes';
import type { MobileQuestionDraft, MobileQuestionItem } from '../../MobileQuestions';
import { dictationMessage, productionDictation, type Dictation } from '../../../services/questionDictation';
import { CardBlocks, CardIntro } from './TypedBlocks';
import { ChevronLeftIcon, ChevronRightIcon, ExpandIcon, MicIcon, CheckIcon } from './TypedIcons';
import QuestionPicture from './QuestionPicture';
import TypedOptions from './TypedOptions';
import RecordingStrip from '../../voice/RecordingStrip';
import { rememberReviewView, reviewView } from '../designAnswerReturn';
import { designManifest } from '../../../services/threadStatusContext';
import { introBody, typedCardOf } from './typedAnswer';

export type ReviewTarget = DesignTarget;

export type ReviewCardProps = {
  question: MobileQuestionItem;
  accent: string;
  disabled?: boolean;
  testPrefix: string;
  draft: MobileQuestionDraft;
  onChange: (draft: MobileQuestionDraft) => void;
  onInputFocus?: () => void;
  onInputBlur?: () => void;
  // The card's own question, so its picture index survives a trip into Design.
  questionId: string;
  // Opens the card's recorded revision and screens as a set in Design.
  openDesign: (target: ReviewTarget) => void;
  // Reads this question again and returns the fresh design.current (undefined when it cannot be read).
  refreshCurrent: () => Promise<boolean | null | undefined>;
  // Where the answer goes, for the result line ("Altum CRM · GovCon has been told.").
  source: string;
  // Set once the card was answered and is still on screen; 'sending' until the answer is stored.
  result: 'answered' | 'approved' | 'feedback' | 'sending' | null;
  // The answer is stored on this phone but not yet delivered (offline): the result line says so.
  queued?: boolean;
  dictation?: Dictation;
};

export { resetReviewIndexForTests } from '../designAnswerReturn';

// A sideways drag steps one screen: left goes forward, right goes back. Mostly-vertical drags scroll the card.
export function swipeStep(dx: number, dy: number): 1 | -1 | 0 {
  if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy) * 1.5) return 0;
  return dx < 0 ? 1 : -1;
}


export default function ReviewCard(props: ReviewCardProps) {
  const { question, accent, disabled, testPrefix, draft, questionId: id, openDesign, refreshCurrent, source, result } = props;
  const card = typedCardOf(question) as PentacleQuestionCard;
  const title = question.header || question.prompt;
  const design = card.design!;
  const screens = design.screens;
  const manifest = designManifest(design) ?? JSON.stringify([design.project_id, design.design_id, design.revision_id]);
  const questionId = JSON.stringify([id, manifest]);
  const [index, setIndexState] = useState(() => Math.max(0, screens.findIndex(screen => screen.view_id === reviewView(id, manifest))));
  // Set while a tap is looking up the current revision: the card stays on the tapped screen until it opens.
  const opening = useRef<string | null>(null);
  const alive = useRef(true);
  const idRef = useRef(questionId);
  idRef.current = questionId;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const setIndex = (next: number) => { if (opening.current === questionId) return; const wrapped = (next + screens.length) % screens.length; setIndexState(wrapped); };
  const screen = screens[index];
  useEffect(() => { rememberReviewView(id, manifest, screen.view_id); }, [id, manifest, screen.view_id]);

  // design.current as last delivered, and as last read when the picture was tapped.
  const [fresh, setFresh] = useState<boolean | null | undefined>(undefined);
  useEffect(() => { setFresh(undefined); }, [design.current]);
  const current = fresh !== undefined ? fresh : design.current;
  const stale = current === false;
  // While the feedback box is open it replaces the change list and note, as drawn.
  const writing = draft.customOpen && !result;

  const tap = async () => {
    if (opening.current === questionId) return;
    opening.current = questionId;
    const tapped = { id: questionId, view: screen.view_id };
    try {
      try {
        const read = await refreshCurrent();
        if (read !== undefined && alive.current && idRef.current === tapped.id) setFresh(read);
      } catch { /* the last known value stands */ }
      // The card may have changed or gone while the question was read: then there is nothing to open.
      if (!alive.current || idRef.current !== tapped.id) return;
      openDesign({ project_id: design.project_id, design_id: design.design_id, revision_id: design.revision_id,
        view_id: tapped.view, view_ids: screens.map((item) => item.view_id) });
    } finally {
      if (opening.current === tapped.id) opening.current = null;
    }
  };

  const swipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 16 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5,
    onPanResponderRelease: (_event, gesture) => {
      const step = swipeStep(gesture.dx, gesture.dy);
      if (step) swipeRef.current(step);
    },
  }), []);
  const swipeRef = useRef((_direction: 1 | -1) => undefined as void);
  swipeRef.current = (direction) => setIndex(index + direction);

  return (
    <View testID={`${testPrefix}-review`} style={styles.stack}>
      <Text testID={`${testPrefix}-prompt`} style={styles.prompt}>{title}</Text>
      <CardIntro deadline={card.deadline} body={introBody(card, question, title)} testPrefix={testPrefix} />
      {stale ? (
        <Text testID={`${testPrefix}-review-stale`} style={styles.stale}>{`A newer version has been published. These pictures are ${design.label}.`}</Text>
      ) : null}
      <View {...swipe.panHandlers}>
        <Pressable testID={`${testPrefix}-review-picture`} accessibilityRole="button" accessibilityLabel={`${screen.title}. Open in Design`}
          disabled={disabled} onPress={() => { void tap(); }} style={styles.pictureWrap}>
          <QuestionPicture blob={screen.blob} alt={screen.title} title={screen.title} aspect={screen.w / screen.h} testID={`${testPrefix}-review-screen`} />
          <View style={styles.open} pointerEvents="none">
            <ExpandIcon color={Tokens.palette.text} />
            <Text testID={`${testPrefix}-review-open`} style={styles.openText}>OPEN IN DESIGN</Text>
          </View>
        </Pressable>
      </View>
      <View style={styles.nav}>
        <Pressable testID={`${testPrefix}-review-prev`} accessibilityRole="button" accessibilityLabel="Previous screen" onPress={() => setIndex(index - 1)} style={styles.arrow}>
          <ChevronLeftIcon color={Tokens.palette.text} />
        </Pressable>
        <Text testID={`${testPrefix}-review-name`} style={styles.name}>
          {screen.title.toUpperCase()}<Text style={styles.count}>{`  ·  ${index + 1} / ${screens.length}`}</Text>
        </Text>
        <Pressable testID={`${testPrefix}-review-next`} accessibilityRole="button" accessibilityLabel="Next screen" onPress={() => setIndex(index + 1)} style={styles.arrow}>
          <ChevronRightIcon color={Tokens.palette.text} size={18} />
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} testID={`${testPrefix}-review-strip`} contentContainerStyle={styles.strip}>
        {screens.map((item, position) => (
          <Pressable key={item.view_id} testID={`${testPrefix}-review-thumb-${position}`} accessibilityRole="button" accessibilityLabel={item.title}
            accessibilityState={{ selected: position === index }} onPress={() => setIndex(position)}
            style={[styles.thumb, position === index && { borderColor: accent, borderWidth: 2 }]}>
            <QuestionPicture blob={item.blob} alt={item.title} title={item.title} aspect={item.w / item.h} />
          </Pressable>
        ))}
      </ScrollView>
      {writing ? null : (
        <>
          <CardBlocks blocks={card.blocks} accent={accent} testPrefix={testPrefix} />
          <CardBlocks blocks={card.blocks_after} accent={accent} testPrefix={`${testPrefix}-after`} />
        </>
      )}
      {result ? (
        <View testID={`${testPrefix}-review-result`} style={[styles.result, { borderColor: `${accent}66` }]}>
          <CheckIcon color={accent} />
          <View style={styles.resultCopy}>
            <Text style={styles.resultTitle}>{result === 'sending' ? 'Sending…' : result === 'approved' ? 'Approved' : result === 'answered' ? 'Answer sent' : 'Feedback sent'}</Text>
            {result === 'sending' ? null : <Text style={styles.resultText}>{props.queued ? `${source} will be told when you are back online.` : `${source} has been told.`}</Text>}
          </View>
        </View>
      ) : writing ? (
        <>
          <TypedOptions question={question} draft={draft} hasDraft accent={accent} disabled={disabled} onChange={props.onChange} testPrefix={testPrefix} />
          {draft.selectedIndices.length ? <Text style={styles.label}>A choice with feedback is recorded as an answer, without approval.</Text> : null}
          <FeedbackBox {...props} />
        </>
      ) : null}
    </View>
  );
}

export type FeedbackBoxProps = Pick<ReviewCardProps, 'accent' | 'disabled' | 'testPrefix' | 'draft' | 'onChange' | 'onInputFocus' | 'onInputBlur' | 'source' | 'dictation'> & {
  // Design's answer bar: the field, the mic and its states, without the label and the idle hint.
  bare?: boolean;
  // Told whether a recording is under way (starting, listening or transcribing).
  onRecording?: (recording: boolean) => void;
  // Set to the recording's controls for Design's answer bar.
  capture?: MutableRefObject<FeedbackCapture | null>;
};

export type FeedbackCapture = {
  // Stops a recording under way and resolves true once its words are in the field, or with nothing recording;
  // false when the take failed, was cancelled or closed, or is still starting.
  finish: () => Promise<boolean>;
  // Ends a recording under way, starting or transcribing, and drops its words.
  cancel: () => void;
};

// The review's feedback field with dictation: on the card, and as Design's answer bar.
export function FeedbackBox({ accent, disabled, testPrefix, draft, onChange, onInputFocus, onInputBlur, source, dictation, bare, onRecording, capture }: FeedbackBoxProps) {
  const [phase, setPhaseState] = useState<'idle' | 'starting' | 'listening' | 'transcribing'>('idle');
  const phaseRef = useRef(phase);
  const setPhase = (next: typeof phase) => { phaseRef.current = next; setPhaseState(next); onRecording?.(next !== 'idle'); };
  const stopping = useRef<Promise<boolean> | null>(null);
  // Each take; a cancelled take's start or words that arrive later are dropped.
  const take = useRef(0);
  const [samples, setSamples] = useState({ levels: [] as number[], count: 0, seconds: 0 });
  const [error, setError] = useState('');
  const engine = useRef<Dictation | null>(dictation ?? null);
  const latest = useRef(draft);
  latest.current = draft;
  const alive = useRef(true);
  const dictate = () => (engine.current ??= productionDictation());

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; void engine.current?.cancel(); };
  }, []);
  useEffect(() => {
    if (phase !== 'listening') return undefined;
    const timer = setInterval(() => {
      if (!alive.current || phaseRef.current !== 'listening') return;
      try {
        const status = dictate().poll();
        if (status.interrupted || status.capped) throw new Error('Recording stopped');
        const seconds = Math.floor(dictate().elapsedMs() / 1000);
        setSamples((s) => ({ levels: [...s.levels.slice(-45), status.level], count: s.count + 1, seconds }));
      } catch {
        take.current += 1;
        void dictate().cancel();
        setSamples({ levels: [], count: 0, seconds: 0 });
        setError('Recording stopped. Try again.');
        setPhase('idle');
      }
    }, 80);
    return () => clearInterval(timer);
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // True once the take's words are in the field.
  const stop = () => (stopping.current ??= (async () => {
    const mine = take.current;
    setPhase('transcribing');
    try {
      const words = await dictate().stop();
      if (!alive.current || mine !== take.current) return false;
      const base = latest.current;
      const next = { ...base, note: [base.note.trimEnd(), words].filter(Boolean).join(base.note.trim() ? ' ' : '') };
      latest.current = next;
      onChange(next);
      return true;
    } catch (failure) {
      if ((failure as { code?: string })?.code !== 'voice_cancelled' && alive.current && mine === take.current) setError(dictationMessage(failure));
      return false;
    } finally {
      if (mine === take.current) {
        stopping.current = null;
        if (alive.current) setPhase('idle');
      }
    }
  })());
  if (capture) {
    capture.current = {
      finish: async () => phaseRef.current === 'listening' || phaseRef.current === 'transcribing' ? stop() : phaseRef.current === 'idle',
      cancel: () => {
        if (phaseRef.current === 'idle') return;
        take.current += 1;
        stopping.current = null;
        void dictate().cancel();
        setPhase('idle');
      },
    };
  }

  const toggleMic = async () => {
    setError('');
    if (phase === 'listening') {
      await stop();
      return;
    }
    if (phase !== 'idle') return;
    setPhase('starting');
    const mine = take.current;
    try {
      await dictate().start();
      // Closed or cancelled while starting: the engine started after all, so end it.
      if (!alive.current || mine !== take.current) { await dictate().cancel(); return; }
      setSamples({ levels: [], count: 0, seconds: 0 });
      setPhase('listening');
    } catch (failure) {
      if (alive.current && mine === take.current) { setError(dictationMessage(failure)); setPhase('idle'); }
    }
  };

  const listening = phase === 'listening';
  return (
    <View testID={`${testPrefix}-feedback`} style={styles.feedback}>
      {bare ? null : <Text style={styles.label}>Your feedback</Text>}
      <View style={[styles.box, { borderColor: `${accent}99` }]}>
        <TextInput
          testID={`${testPrefix}-feedback-input`}
          value={draft.note}
          onFocus={onInputFocus}
          onBlur={onInputBlur}
          onChangeText={(note) => onChange({ ...draft, note })}
          placeholder="Say or type what to change…"
          placeholderTextColor={Tokens.palette.faint}
          editable={!disabled}
          multiline
          style={styles.boxInput}
        />
        <Pressable testID={`${testPrefix}-feedback-mic`} accessibilityRole="button" accessibilityLabel={listening ? 'Stop recording' : 'Record feedback'}
          accessibilityState={{ busy: phase === 'starting' || phase === 'transcribing' }} disabled={disabled || phase === 'starting' || phase === 'transcribing'}
          onPress={() => { void toggleMic(); }}
          style={[styles.mic, listening ? { backgroundColor: Tokens.palette.red, borderColor: Tokens.palette.red } : { borderColor: `${accent}99` }]}>
          <MicIcon color={listening ? Tokens.palette.onMedia : accent} />
        </Pressable>
      </View>
      {listening ? (
        <RecordingStrip testID={`${testPrefix}-feedback-wave`} displayLevels={samples.levels} sampleCount={samples.count}
          durationS={samples.seconds} onDiscard={() => undefined} showDiscard={false} />
      ) : phase === 'transcribing' ? (
        <Text testID={`${testPrefix}-feedback-transcribing`} style={styles.statusHint}>Transcribing…</Text>
      ) : error ? (
        <Text testID={`${testPrefix}-feedback-error`} accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>
      ) : bare ? null : (
        <Text style={styles.hint}>{`Goes to ${source}. The card comes back when the next revision is ready.`}</Text>
      )}
    </View>
  );
}

const styles = themedStyles(() => ({
  stack: { gap: 12 },
  prompt: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 19, lineHeight: 24 },
  stale: { color: Tokens.palette.amber, fontFamily: Fonts.rajdhani.medium, fontSize: 13.5, lineHeight: 18 },
  pictureWrap: { borderRadius: 3, overflow: 'hidden' },
  open: { position: 'absolute', right: 8, bottom: 8, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 4, backgroundColor: Tokens.palette.shadeDeep },
  openText: { color: Tokens.palette.text, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 10.5, letterSpacing: 1 },
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  name: { flex: 1, textAlign: 'center', color: Tokens.palette.text, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 11, letterSpacing: 1.5 },
  count: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.medium },
  strip: { gap: 6 },
  thumb: { width: 64, borderRadius: 3, borderWidth: 1, borderColor: Tokens.palette.line, overflow: 'hidden' },
  label: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 9.5, lineHeight: 12, letterSpacing: 1.3, textTransform: 'uppercase' },
  feedback: { gap: 8 },
  box: { minHeight: 96, borderWidth: 1, borderRadius: 4, backgroundColor: Tokens.palette.codePanel },
  boxInput: { minHeight: 94, paddingLeft: 14, paddingRight: 64, paddingTop: 12, paddingBottom: 12, color: Tokens.palette.text, fontFamily: Fonts.rajdhani.medium, fontSize: 17, lineHeight: 23, textAlignVertical: 'top' },
  mic: { position: 'absolute', right: 10, bottom: 10, width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  statusHint: { marginLeft: 'auto', color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 11 },
  hint: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13.5, lineHeight: 19 },
  error: { color: Tokens.palette.amber, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 11, lineHeight: 15 },
  result: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderWidth: 1, borderRadius: 4, backgroundColor: Tokens.palette.panel },
  resultCopy: { flex: 1, gap: 2 },
  resultTitle: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 15 },
  resultText: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13.5 },
}));
