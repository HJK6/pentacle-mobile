import { questionSnoozeSupported, type SavedQuestionAnswer } from 'pentacle-chat-core';
import { QUESTION_SKIP_TEXT } from 'pentacle-chat-core';
import HeaderVoiceMic from '../voice/HeaderVoiceMic';
import { useVoiceSurface } from '../../services/voicePresentation';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { Fonts, Tokens } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';
import { performChatOpenNavigation } from '../../services/chatOpenNavigation';
import { usePentacleStreamActions, usePentacleStreamSelector } from '../../services/pentacleStream';
import {
  MobileQuestionOne,
  useMobileQuestionFlow,
  type MobileQuestionAnswer,
  type MobileQuestionEntry,
  type MobileQuestionDraft,
  type MobileQuestionItem,
} from '../MobileQuestions';
import Starfield from '../Starfield';
import DeckDots from './DeckDots';
import QuestionLaterAction from './QuestionLaterAction';
import LaterQuestionGroup from './LaterQuestionGroup';
import { questionSourceText, selectQuestionDeck, type QuestionDeckEntry } from './questionSelectors';
import { getHostMachineName, getHostTheme } from '../../config/local';
import { useAssistantIdentity, ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';
import QuestionSourceMark from './QuestionSourceMark';
import { questionSourceLane } from './questionSourceLane';
import { questionCardStore, laneQuestionCardStore, useQuestionCardField, useQuestionCardVisibility } from './questionCardStore';
import { sendableKeys, submitDeckAnswers } from './submitDeckAnswers';
import { FALLBACK_ERROR, RESULT_HOLD_MS, useAnswerSend, type AnswerSendReport } from './useAnswerSend';
import { consumeDesignAnswerReturn } from './designAnswerReturn';
import VoiceAnswerBar, { VoicePageLabel } from './voice/VoiceAnswerBar';
import { useVoiceAnswers, type RemovalGuardNavigation } from './voice/useVoiceAnswers';
import TypedCardBody, { SavedCardBody } from './typed/TypedCardBody';
import { PlanReader } from './typed/PlanReader';
import { usePlanReview } from './typed/usePlanReview';
import { ReportCard, ReportButtons, type ReviewControls } from './typed/ReportReview';
import { useReportReview, type ReportDecision } from './typed/useReportReview';
import { typedOptions } from './typed/typedAnswer';
import TypedFooter from './typed/TypedFooter';
import { KindIcon, CheckIcon, ChevronRightIcon } from './typed/TypedIcons';
import { isSecretQuestion, typedCardOf } from './typed/typedAnswer';
import { secretCardOf, secretValues, useAppState, useSecretEntry } from './typed/secretEntry';
import type { LaterState } from './typed/LaterChips';
import { laterPlanEntry, threadQuestionEntry } from './questionSelectors';
import { sameThreadQuestion, type ThreadQuestionBinding } from '../../services/threadStatusContext';
import { designDashboardHref } from '../../features/dashboards/designEmbed';

const TOAST_MS = 2200;
const KIND_NAMES: Record<string, string> = { approval: 'Approval', decision: 'Decision', action: 'Action', input: 'Input', check: 'Check', review: 'Review' };

function kindTitle(card: ReturnType<typeof typedCardOf>) {
  if (!card) return 'QUESTION';
  return [KIND_NAMES[card.kind], card.kind === 'review' && !card.report ? 'Design' : card.subkind].filter(Boolean).join(' · ').toUpperCase();
}

function QuestionHeading({ current, assistant, accent, sourceText, counter, voiceAccessory }: {
  current: Pick<QuestionDeckEntry, 'streamId' | 'isAssistant' | 'machineName' | 'question'>;
  assistant: ReturnType<typeof useAssistantIdentity>; accent: string; sourceText: string;
  counter: string; voiceAccessory?: React.ReactNode;
}) {
  const typedCard = typedCardOf(current.question);
  return (
    <>
      <QuestionSourceMark streamId={current.streamId} isAssistant={current.isAssistant} assistantSigil={assistant.sigilKind} machineName={current.machineName} accent={accent} size={32} />
      <View style={styles.headerCopy}>
        <View style={styles.titleRow}>
          {typedCard ? (
            <View testID="questions-kind" style={styles.kindLine}>
              <KindIcon kind={typedCard.kind} subkind={typedCard.subkind} color={accent} />
              <Text testID="questions-counter" numberOfLines={voiceAccessory === undefined ? undefined : 1} style={[styles.counter, { color: accent }, { flexShrink: 1 }]}>
                {kindTitle(typedCard)}
              </Text>
            </View>
          ) : <Text testID="questions-counter" numberOfLines={1} style={[styles.counter, { color: accent }, { flexShrink: 1 }]}>{counter}</Text>}
          {typedCard || voiceAccessory === undefined ? null : <View testID="questions-header-accessory" style={styles.accessory}>{voiceAccessory}</View>}
        </View>
        <View style={styles.titleRow}>
          <Text testID="questions-subtitle" numberOfLines={1} style={[styles.subtitle, { flexShrink: 1 }]}>
            {typedCard?.kind === 'review' && typedCard.design ? `${sourceText} · ${typedCard.design.label}` : sourceText}
          </Text>
          {/* A typed card keeps its whole kind line: the mic moves down beside the source. */}
          {typedCard && voiceAccessory !== undefined ? <View testID="questions-header-accessory" style={styles.accessory}>{voiceAccessory}</View> : null}
        </View>
      </View>
    </>
  );
}

export type CompletedQuestion = { streamId: string; question: MobileQuestionItem; answer: SavedQuestionAnswer };

export function CompletedQuestionCard({ streamId, question, answer }: CompletedQuestion) {
  const [expanded, setExpanded] = useState(false);
  const assistant = useAssistantIdentity();
  const host = streamId.split(':')[0];
  const sessionTitle = usePentacleStreamSelector(state => {
    const session = state.sessions.find(item => item.stream_id === streamId);
    return session?.title || session?.display_name || session?.session_name || '';
  });
  const current = { streamId, question, machineName: getHostMachineName(host), isAssistant: streamId === ASSISTANT_STREAM_ID };
  const sourceText = current.isAssistant ? assistant.name : [getHostTheme(host).label || host, sessionTitle].filter(Boolean).join(' · ');
  const selected = question.options.filter(option => answer.selectedIndices.includes(option.index)).map(option => option.label);
  const label = ['Answer sent', kindTitle(typedCardOf(question)), sourceText, question.header, ...selected, answer.text].filter(Boolean).join(', ');
  const accent = Tokens.palette.green;
  return (
    <View style={[styles.card, { borderColor: `${accent}88`, backgroundColor: Tokens.palette.ink }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded }} aria-expanded={expanded}
        onPress={() => setExpanded(value => !value)} style={[styles.header, { paddingTop: 13, borderBottomColor: `${accent}33` }]}>
        <QuestionHeading current={current} assistant={assistant} accent={accent} sourceText={sourceText} counter="QUESTION" />
        <View style={styles.sent}><CheckIcon color={accent} /><Text style={styles.sentText}>Answer sent</Text></View>
        <View style={{ transform: [{ rotate: expanded ? '-90deg' : '90deg' }] }}><ChevronRightIcon color={Tokens.palette.muted} /></View>
      </Pressable>
      <View style={styles.completedBody}>
        <SavedCardBody question={question} answer={answer} expanded={expanded} accent={accent} />
      </View>
    </View>
  );
}

type LegacyError = { actionId: string; streamId: string; title: string };

const suffixed = (base: string, index: number) => (index === 0 ? base : `${base}-${index}`);

function Chevron({ color, flip = false }: { color: string; flip?: boolean }) {
  return (
    <Svg width={17} height={17} viewBox="0 0 24 24" fill="none" style={flip ? styles.flip : undefined}>
      <Path d="M9 18l6-6-6-6" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

// The entry param opens on that notification's item when it is still pending, else its first item.
function initialPageKey(deck: readonly QuestionDeckEntry[], notificationId?: string, item?: number) {
  if (!notificationId) return null;
  const pages = deck.filter((entry) => entry.action.kind === 'durable' && entry.action.id === notificationId);
  return (pages.find((entry) => entry.itemIndex === item) ?? pages[0])?.key ?? null;
}

// P4 Questions overlay (README §5 / AssistantQuestionsOverlay): one pending question per page over
// every open durable question (the assistant and sessions), with partial submit.
export type ThreadDeck = { entries: QuestionDeckEntry[]; links: ThreadQuestionBinding[]; store: typeof questionCardStore };
type CardProps = { threadDeck?: ThreadDeck; onDesignOpen?: (link?: ThreadQuestionBinding) => void; threadQuestion?: ThreadQuestionBinding; notificationId?: string; exactQuestionId?: string; onClose?: () => void; item?: number; navigation?: RemovalGuardNavigation; embedded?: boolean; laneId?: string; laneStreams?: string[]; laneQuestionIds?: string[]; onLaneDismiss?(): void };
const useNoAnswerVoice = (): ReturnType<typeof useVoiceAnswers> => ({
  available: false, phase: 'idle', recording: false, confirming: false, finishing: false,
  progress: { k: 0, n: 0 }, pageState: () => null,
  start: async () => undefined, done: async () => undefined, requestDiscard: () => undefined,
  keepRecording: () => undefined, confirmDiscard: async () => undefined,
});

export default function QuestionDeckCard(props: CardProps) {
  // Distinct hosts keep the voice hook lifecycle entirely out of the embedded card.
  return props.embedded ? <EmbeddedDeck {...props} /> : <OverlayDeck {...props} />;
}
function EmbeddedDeck(props: CardProps) { return <DeckContent {...props} useAnswerVoice={useNoAnswerVoice} />; }
function OverlayDeck(props: CardProps) { return <DeckContent {...props} useAnswerVoice={useVoiceAnswers} />; }
function DeckContent({ threadDeck, onDesignOpen, threadQuestion, notificationId, exactQuestionId, onClose, item, navigation, embedded = false, laneId, laneStreams, laneQuestionIds, onLaneDismiss, useAnswerVoice }: CardProps & { useAnswerVoice: typeof useVoiceAnswers }) {
  const cardStore = threadDeck?.store ?? (laneId ? laneQuestionCardStore(laneId) : questionCardStore);
  const visibility = useQuestionCardVisibility(cardStore);
  const router = useRouter();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const footerRef = useRef<View>(null);
  const [footerClearance, setFooterClearance] = useState<number | null>(null);
  const measureFooter = () => footerRef.current?.measureInWindow((_x, y) => {
    if (Number.isFinite(y) && y > 0) setFooterClearance(windowHeight - y + 12);
  });
  const actions = usePentacleStreamActions();
  const assistant = useAssistantIdentity();
  const allQuestions = usePentacleStreamSelector(selectQuestionDeck);
  const [laterPlanId, setLaterPlanId] = useState(!embedded && !exactQuestionId ? notificationId : undefined);
  const openedLater = usePentacleStreamSelector(state => laterPlanId ? laterPlanEntry(state, laterPlanId) : undefined,
    (a, b) => a === b || (a?.action.kind === 'durable' && b?.action.kind === 'durable' && a.action.model === b.action.model));
  const laneQuestionKeys = usePentacleStreamSelector((state) => laneId
    ? selectQuestionDeck(state).filter((entry) => {
      const source = questionSourceLane(state, entry.streamId);
      return (typeof source === 'object' && source.lane_id === laneId)
        || (source === 'unknown' && !laneQuestionIds?.length && (laneStreams?.includes(entry.streamId) ?? false))
        || (entry.questionId != null && (laneQuestionIds?.includes(entry.questionId) ?? false))
        || (laneQuestionIds?.includes(entry.action.id) ?? false);
    }).map((entry) => entry.key).join('\n') : '');
  const liveDeck = useMemo(() => {
    if (threadDeck) return threadDeck.entries;
    if (exactQuestionId) {
      const matches = allQuestions.filter(entry => entry.questionId === exactQuestionId
        && entry.action.kind === 'durable' && entry.action.id === notificationId);
      if (matches.length !== 1) return [];
      if (!threadQuestion) return matches;
      const bound = threadQuestionEntry(matches[0], threadQuestion);
      return bound ? [bound] : [];
    }
    if (openedLater) return [...allQuestions, openedLater];
    return laneId ? allQuestions.filter((entry) => laneQuestionKeys.split('\n').includes(entry.key)) : allQuestions;
  }, [threadDeck, allQuestions, laneId, laneQuestionKeys, exactQuestionId, notificationId, threadQuestion, openedLater]);
  // While a send is in flight its submitted items stay pinned: each leaves the live deck the moment
  // its optimistic answer begins, and the flow would drop its draft. A failed item returns on discard
  // with its draft intact because it stayed pinned. Everything else stays live, so a question that
  // arrives during the send shows at once.
  const [inFlight, setInFlight] = useQuestionCardField<{ snapshot: QuestionDeckEntry[]; pinned: Set<string> } | null>('inFlight', null, embedded, cardStore);
  // A secret card being saved keeps its page though the daemon answers it (and it leaves the live deck)
  // before replying: only its deck entry is held, never a value, until its "Saved" receipt has shown.
  const [heldSecret, setHeldSecret] = useState<{ entry: QuestionDeckEntry; at: number; shown: boolean } | null>(null);
  const deck = useMemo(() => {
    const held = heldSecret && !liveDeck.some((entry) => entry.key === heldSecret.entry.key) ? heldSecret : null;
    const base = held ? [...liveDeck.slice(0, held.at), held.entry, ...liveDeck.slice(held.at)] : liveDeck;
    if (!inFlight) return base;
    const live = new Set(base.map((entry) => entry.key));
    const kept = inFlight.snapshot.filter((entry) => (live.has(entry.key) || inFlight.pinned.has(entry.key))
      && (!threadDeck || entry.thread && threadDeck.links.some(link => sameThreadQuestion(link, entry.thread!)))
      && (!exactQuestionId || entry.questionId === exactQuestionId && entry.action.kind === 'durable' && entry.action.id === notificationId));
    const keptKeys = new Set(kept.map((entry) => entry.key));
    const liveByKey = new Map(base.map((entry) => [entry.key, entry]));
    return [
      ...kept.map((entry) => liveByKey.get(entry.key) ?? entry),
      ...base.filter((entry) => !keptKeys.has(entry.key)),
    ];
  }, [inFlight, threadDeck, liveDeck, heldSecret, exactQuestionId, notificationId]);

  const flowEntries = useMemo<MobileQuestionEntry<QuestionDeckEntry>[]>(() => deck.map((entry) => ({
    key: entry.key,
    question: entry.question,
    source: entry,
    locked: entry.locked,
  })), [deck]);
  const drafts = useQuestionCardField<Record<string, MobileQuestionDraft>>('drafts', {}, embedded, cardStore);
  const flow = useMobileQuestionFlow(flowEntries, embedded ? drafts : undefined, true);

  // The current page is tracked by key so a question vanishing or arriving elsewhere never moves it.
  const [localPageKey, setLocalPageKey] = useState<string | null>(() => initialPageKey(deck, notificationId, item));
  const pageKey = embedded ? visibility.pageKey : localPageKey;
  const setPageKey = embedded ? cardStore.setPageKey : setLocalPageKey;
  const lastIndexRef = useRef(0);
  const seededRef = useRef(deck.length > 0);
  const found = pageKey ? deck.findIndex((entry) => entry.key === pageKey) : -1;
  const index = found >= 0 ? found : Math.min(lastIndexRef.current, Math.max(0, deck.length - 1));
  lastIndexRef.current = index;
  const current: QuestionDeckEntry | undefined = deck[index];
  // What is typed on a secret card on screen lives in this entry only; another page or a closed card forgets it.
  const currentSecret = current ? secretCardOf(typedCardOf(current.question)) : null;
  // Leaving the screen (a chat, another tab) or the app going to the background forgets it too.
  const appState = useAppState();
  const secret = useSecretEntry(currentSecret ? current!.key : null, current?.questionId,
    (!embedded || visibility.shown) && isFocused && appState !== 'background');
  // A save of this question still in flight, even from before a page change or a close, holds its answers.
  const secretSaving = !!currentSecret && (secret.entry.saving || secret.entry.held);

  // Keep the keyed ScrollView and its native input mounted when a sibling arrives. Only
  // the page key crosses into the deck store, never the contents of a secret field.
  const currentKey = current?.key;
  const focusedPage = useRef<string | undefined>(undefined);
  const hasDraft = !!currentKey && (flow.hasDraft(currentKey) || (!!currentSecret && secret.entry.values.size > 0));
  useEffect(() => {
    if (!embedded) return;
    if (!visibility.shown || focusedPage.current !== currentKey) focusedPage.current = undefined;
    const keepPage = visibility.shown && (hasDraft || focusedPage.current === currentKey);
    cardStore.observeDeck(liveDeck.map((entry) => entry.key), keepPage ? currentKey : undefined);
  }, [embedded, cardStore, liveDeck, currentKey, visibility.shown, hasDraft]);

  // The held card goes when its save is refused or left, or once its receipt has shown for a moment and the
  // daemon has answered it; the deck it emptied closes, as a send does.
  const heldKey = heldSecret?.entry.key ?? null;
  const heldSaved = !!heldKey && current?.key === heldKey && secret.entry.saved;
  useEffect(() => {
    if (!heldSaved) return;
    const timer = setTimeout(() => setHeldSecret((held) => held && held.entry.key === heldKey ? { ...held, shown: true } : held), RESULT_HOLD_MS);
    return () => clearTimeout(timer);
  }, [heldSaved, heldKey]);
  useEffect(() => {
    if (!heldSecret) return;
    const here = current?.key === heldSecret.entry.key;
    if (!here || (!secret.entry.saving && !secret.entry.saved)) { setHeldSecret(null); return; }
    if (liveDeck.some((entry) => entry.key === heldSecret.entry.key)) return;
    secret.dropValues();
    if (!heldSecret.shown) return;
    setHeldSecret(null);
    if (liveDeck.length === 0) close();
  }, [heldSecret, current?.key, liveDeck, secret.entry.saving, secret.entry.saved]); // eslint-disable-line react-hooks/exhaustive-deps
  useVoiceSurface({ page_id: 'questions', title: 'Questions', ...(current?.questionId ? { question_id: current.questionId } : {}) }, isFocused && !embedded, { priority: 1, bottom: current ? footerClearance ?? 112 + insets.bottom : Math.max(insets.bottom, 14) + 10, top: Math.max(insets.top, 12) + 80 });

  useEffect(() => {
    // The deck can load after mount (notification backfill): honour the entry param once.
    if (!seededRef.current && deck.length > 0) {
      seededRef.current = true;
      const key = initialPageKey(deck, notificationId, item);
      if (key) { setPageKey(key); return; }
    }
    if (found < 0 && current) setPageKey(current.key);
  }, [deck, found, current, notificationId, item]);

  const [sending, setSending] = useQuestionCardField('sending', false, embedded, cardStore);
  // The send result is applied once the pins are released, against the live deck at that render, so
  // "m left" and the send-all close see arrivals and failed items that came back.
  const [outcome, setOutcome] = useQuestionCardField<{ sent: number; clean: boolean; firstFailedKey: string | null } | null>('outcome', null, embedded, cardStore);
  const sendingRef = useRef(false);
  const [itemErrors, setItemErrors] = useQuestionCardField<Record<string, string>>('itemErrors', {}, embedded, cardStore);
  const [legacyErrors, setLegacyErrors] = useQuestionCardField<LegacyError[]>('legacyErrors', [], embedded, cardStore);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  // A typed card's answer goes through the one-answer send Design's answer bar shares; its review result
  // line's hold is let go at once when this card goes away.
  const sendOne = useAnswerSend();
  useEffect(() => () => {
    mounted.current = false;
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => {
      toastTimer.current = null;
      setToast(null);
    }, TOAST_MS);
  }, []);

  // qc-rise: .25s opacity + 4px translateY on mount and on every page change.
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    rise.setValue(0);
    Animated.timing(rise, { toValue: 1, duration: 250, useNativeDriver: true }).start();
  }, [currentKey, rise]);
  const riseStyle = {
    opacity: rise,
    transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) }],
  };

  const scrollRef = useRef<ScrollView>(null);
  const markFocused = () => { focusedPage.current = currentKey; };
  const onInputFocus = () => {
    markFocused();
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  };
  const onInputBlur = () => {
    if (focusedPage.current === currentKey) focusedPage.current = undefined;
  };
  const connected = usePentacleStreamSelector((state) => state.connected);
  const plan = usePlanReview(current, (!embedded || visibility.shown) && isFocused && appState !== 'background',
    connected, scrollRef, embedded, cardStore);
  // A typed card is sent from its own footer, one card at a time: it never takes part in a
  // send-all, and an untouched recommendation on it is never sent from another card.
  const typedKeys = useMemo(() => new Set(deck.filter((entry) => typedCardOf(entry.question)).map((entry) => entry.key)), [deck]);
  const answeredKeys = useMemo(() => new Set([...flow.answered].filter((key) => !typedKeys.has(key))), [flow.answered, typedKeys]);
  const sendable = useMemo(() => sendableKeys(deck, answeredKeys), [deck, answeredKeys]);
  const total = deck.length;
  const sendCount = sendable.size;
  // T11/T13 follow "any page answered"; k counts only what can be sent now (a multi-item legacy
  // action is sendable once all of its items are answered).
  const anyAnswered = deck.some((entry) => !entry.locked && answeredKeys.has(entry.key));
  const allDone = deck.every((entry) => entry.locked || typedKeys.has(entry.key) || answeredKeys.has(entry.key));
  const isLast = index === total - 1;

  const close = () => onClose ? onClose() : embedded ? cardStore.hide() : router.back();
  const dismiss = () => { close(); onLaneDismiss?.(); };
  // In a lane this control closes the deck locally, without sending a Skip answer.
  const canSkip = !!current?.questionId && !current.locked && current.action.kind === 'durable'
    && (!!onLaneDismiss || current.question.can_skip === true);
  const skip = () => { if (onLaneDismiss) dismiss(); else if (canSkip) void submit(true); };
  const laterGroup = !embedded && !exactQuestionId && <LaterQuestionGroup onOpenPlan={id => {
    setLaterPlanId(id);
    setPageKey(id + ':0');
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }} />;
  const seeChat = (streamId: string) => performChatOpenNavigation(streamId, router);
  // P6 voice answers (docs/QUESTIONS_OVERLAY.md § Voice answers): one take across the durable
  // pages. Done and a confirmed discard both leave the overlay; neither answers anything.
  const voice = useAnswerVoice({
    deck: liveDeck,
    currentKey: current?.key ?? null,
    onFinished: close,
    onDiscarded: close,
    notify: showToast,
    navigation,
  });

  // `only` is the answer of the current typed card, sent alone through the shared one-answer send.
  // Resolves true when everything it sent was stored.
  // `review` reports that send's phases and holds its result line up before the card is let go.
  const submit = async (skip = false, only?: MobileQuestionAnswer, review?: (report: AnswerSendReport) => void): Promise<boolean> => {
    if (sending || sendingRef.current || (skip || only ? !current?.questionId || current.locked || current.action.kind !== 'durable' : sendCount === 0)) return false;
    if ((skip || only) && plan && !plan.authorized()) return false;
    const selectedKeys = (skip || only) && current ? new Set([current.key]) : sendable;
    sendingRef.current = true;
    setSending(true);
    setInFlight({ snapshot: deck, pinned: new Set(selectedKeys) });
    setItemErrors((previous) => {
      const next = { ...previous };
      selectedKeys.forEach((key) => { delete next[key]; });
      return next;
    });
    const target = current && plan ? { ...current, planCurrent: plan.authorized } : current;
    const snapshot = plan && target ? deck.map(row => row === current ? target : row) : deck;
    const answers = new Map<string, MobileQuestionAnswer>();
    flowEntries.forEach((entry) => { if (selectedKeys.has(entry.key)) answers.set(entry.key, skip ? { text: QUESTION_SKIP_TEXT } : only ?? flow.answerFor(entry)); });
    try {
      const result = only && target
        ? await sendOne(target, only, { report: review, hold: !!review })
        : await submitDeckAnswers({ actions, deck: snapshot, answers });
      if (!embedded && !mounted.current) return result.failed.length === 0 && result.legacyFailed.length === 0;
      if (result.failed.length > 0) {
        const refused = result.failed.find(item => item.key === current?.key);
        if (refused) plan?.refuse(refused.message);
        setItemErrors((previous) => ({
          ...previous,
          ...Object.fromEntries(result.failed.map((failure) => [failure.key, failure.message || FALLBACK_ERROR])),
        }));
      }
      if (result.legacyFailed.length > 0) {
        setLegacyErrors((previous) => [
          ...previous,
          ...result.legacyFailed
            .filter((failure) => !previous.some((error) => error.actionId === failure.actionId))
            .map((failure) => ({
              actionId: failure.actionId,
              streamId: failure.streamId,
              title: snapshot.find((entry) => entry.key === failure.keys[0])?.sessionTitle ?? '',
            })),
        ]);
      }
      const firstFailed = snapshot.find((entry) => result.failed.some((failure) => failure.key === entry.key));
      setOutcome({
        sent: result.sent.length,
        clean: result.failed.length === 0 && result.legacyFailed.length === 0,
        firstFailedKey: firstFailed?.key ?? null,
      });
      return result.failed.length === 0 && result.legacyFailed.length === 0;
    } finally {
      sendingRef.current = false;
      if (embedded || mounted.current) {
        setSending(false);
        setInFlight(null);
      }
    }
  };

  useEffect(() => {
    if (!outcome || inFlight) return;
    setOutcome(null);
    const remaining = liveDeck.length;
    // T15 / a deck emptied by this screen's own send closes the overlay; failures or questions that
    // arrived during the send keep it open.
    if (outcome.clean && remaining === 0) {
      close();
      return;
    }
    if (outcome.sent > 0) showToast(`Sent ${outcome.sent} answer${outcome.sent === 1 ? '' : 's'} · ${remaining} left`);
    const failedKey = outcome.firstFailedKey && liveDeck.some((entry) => entry.key === outcome.firstFailedKey)
      ? outcome.firstFailedKey
      : null;
    setPageKey(failedKey ?? liveDeck[0]?.key ?? null);
  }, [outcome, inFlight, liveDeck]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (embedded && deck.length === 0 && !sending && !inFlight && !outcome && legacyErrors.length === 0) cardStore.hide();
  }, [embedded, deck.length, sending, inFlight, outcome, legacyErrors.length]);

  // The review this screen last opened in Design. Back from an answer there that left the deck empty closes
  // this screen as well, as its own send does (docs/dashboard-gallery.md § Answering a review in Design).
  const designOpened = useRef<string | null>(null);
  useEffect(() => {
    if (!isFocused) return;
    const answeredKey = consumeDesignAnswerReturn();
    const opened = designOpened.current;
    designOpened.current = null;
    if (!embedded && opened && answeredKey === opened && liveDeck.length === 0) close();
  }, [isFocused]); // eslint-disable-line react-hooks/exhaustive-deps

  // Typed card plumbing for the current page: Later (snooze), the review's answer in flight and its Design hand-off.
  const [snoozing, setSnoozing] = useState<string[]>([]);
  const [laterFailure, setLaterFailure] = useState<{ key: string; message: string } | null>(null);
  const [reviewAnswered, setReviewAnswered] = useState<{ key: string; kind: 'approve' | 'answer' | ReportDecision; receipt?: string; phase: 'sending' | 'sent'; queued?: boolean } | null>(null);
  const snoozingRef = useRef(new Set<string>());
  const report = useReportReview(current?.key, current && typedCardOf(current.question)?.report,
    connected, (!embedded || visibility.shown) && isFocused && appState !== 'background', current?.questionId);
  // Tracked by question: a snooze left running on one card never locks, or reports its error on, another.
  const laterBusy = !!current && snoozing.includes(current.key);
  const laterError = laterFailure && current && laterFailure.key === current.key ? laterFailure.message : '';
  const snoozeCurrent = async (at: Date) => {
    if (!current?.questionId || sending || snoozingRef.current.has(current.key)) return;
    const key = current.key;
    snoozingRef.current.add(key);
    setSnoozing((keys) => [...keys, key]);
    setLaterFailure(null);
    try {
      // Later sends the snooze and nothing else: no selection, no text.
      await actions.snoozePrompt(current.questionId, at.toISOString());
    } catch (failure) {
      if (mounted.current) setLaterFailure({ key, message: failure instanceof Error && failure.message ? failure.message : 'Could not snooze this question.' });
    } finally {
      snoozingRef.current.delete(key);
      if (mounted.current) setSnoozing((keys) => keys.filter((item) => item !== key));
    }
  };
  const later: LaterState = { now: () => new Date(), busy: laterBusy, error: laterError, onChoose: (at) => { void snoozeCurrent(at); } };
  const sendTyped = async (answer: MobileQuestionAnswer, kind?: 'approve' | 'answer' | ReportDecision, receipt?: string) => {
    if (!current) return;
    const key = current.key;
    const stored = await submit(false, answer, kind ? (report) => {
      if (!(mounted.current || embedded)) return;
      if (report.phase === 'sending') setReviewAnswered({ key, kind, phase: 'sending' });
      else if (report.phase === 'stored') setReviewAnswered({ key, kind, receipt, phase: 'sent', queued: report.queued });
    } : undefined);
    // A failed send gives the controls back.
    if (kind && !stored && (mounted.current || embedded)) setReviewAnswered(null);
  };
  const refreshCurrent = async () => {
    if (!current) return undefined;
    const id = current.action.id;
    const rows = await actions.listNotifications({ notificationIds: [id] });
    const row = rows?.find((notification: { notification_id: string }) => notification.notification_id === id) as
      { question?: { card?: { design?: { current?: boolean | null } }; questions?: { card?: { design?: { current?: boolean | null } } }[] } } | undefined;
    const question = row?.question;
    const item = question?.questions?.[current.question.index] ?? question;
    const read = item?.card?.design?.current;
    return read === true || read === false || read === null ? read : undefined;
  };

  const topPad = embedded ? 12 : Math.max(insets.top, 12) + 8;
  const legacyBanner = legacyErrors.length > 0 ? (
    <View style={styles.legacyErrors}>
      {legacyErrors.map((error, position) => (
        <View key={error.actionId} style={styles.legacyError}>
          <Text testID={suffixed('questions-legacy-error', position)} style={styles.legacyErrorText}>
            {`Answer to ${error.title} couldn't be sent — retry it from that chat`}
          </Text>
          <View style={styles.legacyActions}>
            <Pressable
              testID={suffixed('questions-legacy-see-chat', position)}
              accessibilityRole="button"
              onPress={() => seeChat(error.streamId)}
              style={styles.seeChat}
            >
              <Text style={styles.seeChatText}>See chat ›</Text>
            </Pressable>
            <Pressable
              testID={suffixed('questions-legacy-dismiss', position)}
              accessibilityRole="button"
              accessibilityLabel="Dismiss"
              onPress={() => setLegacyErrors((previous) => previous.filter((item) => item.actionId !== error.actionId))}
              style={styles.legacyDismiss}
            >
              <Text style={styles.legacyDismissText}>×</Text>
            </Pressable>
          </View>
        </View>
      ))}
    </View>
  ) : null;

  const voiceBar = voice.recording ? (
    <VoiceAnswerBar
      k={voice.progress.k}
      n={voice.progress.n}
      confirming={voice.confirming}
      finishing={voice.finishing}
      onDone={() => { void voice.done(); }}
      onKeep={voice.keepRecording}
      onDiscard={() => { void voice.confirmDiscard(); }}
    />
  ) : null;
  // A secret card takes no part in voice: no mic on it.
  const secretQuestion = !!current && isSecretQuestion(current.question);
  const voiceAccessory = embedded || secretQuestion || report ? null : <HeaderVoiceMic testID="questions-voice-mic" />;

  const closeButton = (
    <Pressable
      testID="questions-close"
      accessibilityRole="button"
      accessibilityLabel="Close questions"
      onPress={voice.recording ? voice.requestDiscard : dismiss}
      style={styles.closeButton}
    >
      <Text style={styles.closeText}>×</Text>
    </Pressable>
  );

  if (embedded && (!visibility.shown || (threadDeck && !current))) return null;

  if (!current) {
    return (
      <View testID={embedded ? "question-deck-card" : "questions-overlay"} accessibilityViewIsModal={!embedded} style={[styles.root, embedded && styles.card]}>
        {embedded ? null : <Starfield />}
        <View style={[styles.header, { paddingTop: topPad, borderBottomColor: Tokens.palette.line }, onLaneDismiss && { borderBottomWidth: 0 }]}>
          <View style={styles.headerCopy}><View style={styles.titleRow}><Text numberOfLines={1} style={styles.subtitle}>Questions</Text><View testID="questions-header-accessory" style={styles.accessory}>{voiceAccessory}</View></View></View>
          {closeButton}
        </View>
        <View testID="questions-empty" style={styles.empty}>
          <Text style={styles.emptyText}>{exactQuestionId ? 'Question unavailable' : 'No questions waiting'}</Text>
        </View>
        {laterGroup ? <ScrollView keyboardShouldPersistTaps="handled">{laterGroup}</ScrollView> : null}
        {legacyBanner}
        {voiceBar ? <View style={styles.voiceDock}>{voiceBar}</View> : null}
      </View>
    );
  }

  const typedCard = typedCardOf(current.question);
  // The approved typed cards are drawn in the theme's green whatever machine asked.
  const accent = typedCard ? Tokens.palette.green : current.accent;
  const entry = flowEntries[index];
  const sourceText = questionSourceText(current, assistant.name);
  const error = plan ? (plan.error ? undefined : plan.recoveredError) : itemErrors[current.key];
  const typedDraft = plan?.draft ?? flow.draftFor(current.key);
  const hasTypedDraft = plan ? !!plan.draft : flow.hasDraft(current.key);
  const changeTyped = plan?.onChange ?? ((draft: MobileQuestionDraft) => flow.setDraft(current.key, draft));
  const pendingReview = reviewAnswered?.key === current.key ? reviewAnswered : null;
  const reportControls: ReviewControls | null = report && {
    review: report, disabled: current.locked || sending || laterBusy || !!pendingReview,
    answer: async (decision, note) => {
      const option = typedOptions(current.question).find(row => row.value === decision);
      if (!report.ready || !option || sending || laterBusy || pendingReview || current.locked) return;
      const receipt = decision === 'accept' ? 'Accepted' : (decision === 'reject' ? 'Rejected' : 'Feedback sent') + ' · ' + note;
      await sendTyped({ selectedOptionIndex: option.index, note }, decision, receipt);
    },
  };
  const outlineSubmit = !(allDone || isLast);
  const voicePageState = voice.pageState(current.key);
  const receipt = toast ? (
    <View testID="questions-toast-line" pointerEvents="none" style={styles.receiptLine}>
      <Text testID="questions-toast" accessibilityLiveRegion="polite" style={styles.receiptText}>{toast}</Text>
    </View>
  ) : null;
  const deckView = (
    <Animated.View testID={embedded ? "question-deck-card" : "questions-overlay"} accessibilityViewIsModal={!embedded} style={[styles.root, embedded && styles.card, embedded && { borderColor: `${accent}88` }]}>
      {embedded ? null : <Starfield />}
      <View style={[styles.header, { paddingTop: topPad, borderBottomColor: `${accent}33` }, onLaneDismiss && { borderBottomWidth: 0 }]}>
        <QuestionHeading current={current} assistant={assistant} accent={accent} sourceText={sourceText}
          counter={`QUESTION ${index + 1} / ${total}`} voiceAccessory={(typedCard ? currentSecret : secretQuestion) ? undefined : voiceAccessory} />
        {embedded || current.isAssistant ? null : (
          <Pressable
            testID="questions-see-chat"
            accessibilityRole="button"
            onPress={() => seeChat(current.streamId)}
            style={styles.seeChat}
          >
            <Text style={styles.seeChatText}>See chat ›</Text>
          </Pressable>
        )}
        {closeButton}
      </View>
      {!embedded && receipt}
      <Animated.View style={[styles.bodyWrap, embedded && styles.cardBody, riseStyle]}>
        <KeyboardAvoidingView style={[styles.body, embedded && styles.cardBody]} enabled={!embedded} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView
            ref={scrollRef}
            key={current.key}
            testID="questions-scroll"
            scrollEnabled={!plan?.reader}
            contentContainerStyle={styles.bodyContent}
            style={embedded ? styles.cardScroll : undefined}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
          >
            {reportControls ? (
              <ReportCard key={reportControls.review.key} question={current.question} controls={reportControls} error={error} sending={pendingReview?.phase === 'sending'}
                result={pendingReview?.phase === 'sending' ? 'Sending…' : pendingReview?.queued ? 'Queued until you are back online' : pendingReview?.receipt} />
            ) : typedCard ? (
              <TypedCardBody
                question={current.question}
                plan={plan}
                draft={typedDraft}
                hasDraft={hasTypedDraft}
                accent={accent}
                disabled={current.locked || sending || laterBusy || (!!plan && !plan.ready)}
                onChange={changeTyped}
                onInputFocus={onInputFocus} onInputBlur={onInputBlur}
                onNoteGrowth={embedded ? () => scrollRef.current?.scrollToEnd({ animated: false }) : undefined}
                onSendAnswer={(answer) => { void sendTyped(answer); }}
                later={later}
                review={{
                  onInputFocus: markFocused,
                  onInputBlur,
                  draft: flow.draftFor(current.key),
                  onChange: (draft) => flow.setDraft(current.key, draft),
                  questionId: current.questionId ?? current.key,
                  openDesign: (target) => { designOpened.current = current.key; onDesignOpen?.(current.thread); router.push(designDashboardHref(target, current.key, current.thread)); },
                  refreshCurrent,
                  source: sourceText,
                  queued: reviewAnswered?.key === current.key && !!reviewAnswered.queued,
                  result: reviewAnswered?.key !== current.key ? null : reviewAnswered.phase === 'sending' ? 'sending' : reviewAnswered.kind === 'approve' ? 'approved' : reviewAnswered.kind === 'answer' ? 'answered' : 'feedback',
                }}
                secret={currentSecret ? secret : undefined}
                testPrefix="questions"
              />
            ) : (
            <MobileQuestionOne
              entry={entry}
              draft={flow.draftFor(current.key)}
              accent={accent}
              disabled={current.locked || sending}
              onChange={(draft) => flow.setDraft(current.key, draft)}
              onInputFocus={onInputFocus} onInputBlur={onInputBlur}
              testPrefix="questions"
            />
            )}
            {error ? <Text testID="questions-item-error" style={styles.warning}>{error}</Text> : null}
            {voicePageState ? <VoicePageLabel state={voicePageState} /> : null}
            {laterGroup}
          </ScrollView>
        </KeyboardAvoidingView>
      </Animated.View>
      {legacyBanner}
      <View ref={footerRef} onLayout={measureFooter} style={[styles.footer, { borderTopColor: `${accent}22`, paddingBottom: embedded ? 14 : 26 + insets.bottom }, onLaneDismiss && { borderTopWidth: 0 }]}>
        {voiceBar}
        {typedCard && total === 1 ? null : <DeckDots entries={deck} activeIndex={index} answered={answeredKeys} onChange={(next) => setPageKey(deck[next]?.key ?? null)} />}
        {typedCard ? (
          <>
            {total > 1 ? (
              <View style={styles.typedNav}>
                <Pressable testID="questions-back" accessibilityRole="button" accessibilityLabel="Back" accessibilityState={{ disabled: index === 0 || secretSaving }}
                  disabled={index === 0 || secretSaving} onPress={() => setPageKey(deck[index - 1].key)} style={[styles.typedNavButton, (index === 0 || secretSaving) && styles.sending]}>
                  <Chevron color={accent} flip />
                </Pressable>
                <Text testID="questions-typed-position" style={styles.typedPosition}>{`${index + 1} / ${total}`}</Text>
                <Pressable testID="questions-next" accessibilityRole="button" accessibilityLabel="Next" accessibilityState={{ disabled: isLast || secretSaving }}
                  disabled={isLast || secretSaving} onPress={() => setPageKey(deck[index + 1].key)} style={[styles.typedNavButton, (isLast || secretSaving) && styles.sending]}>
                  <Chevron color={accent} />
                </Pressable>
              </View>
            ) : null}
            {reportControls ? (pendingReview ? null : <>
              {current.questionId && questionSnoozeSupported(current.question) && !current.locked ?
                <QuestionLaterAction key={current.key} questionId={current.questionId} title={current.question.header || current.question.prompt}
                  accent={accent} disabled={sending} /> : null}
              <ReportButtons {...reportControls} />
            </>) : <TypedFooter
              question={current.question}
              draft={typedDraft}
              hasDraft={hasTypedDraft}
              blocked={!!plan && (!plan.ready || current.locked)}
              later={plan && current.questionId && !current.locked && questionSnoozeSupported(current.question)
                ? <QuestionLaterAction key={current.key} questionId={current.questionId}
                    title={current.question.header || current.question.prompt} accent={accent} disabled={sending} />
                : undefined}
              accent={accent}
              sending={sending || laterBusy || secretSaving}
              answered={reviewAnswered?.key === current.key}
              canSkip={canSkip}
              onSkip={() => { if (currentSecret) secret.forget(); skip(); }}
              onSend={(answer, kind) => { void sendTyped(answer, kind); }}
              onChange={changeTyped}
              secret={currentSecret ? {
                canSave: !current.locked && !!current.questionId && secretValues(currentSecret.secret, secret.entry.values) !== null,
                saving: secret.entry.saving,
                saved: secret.entry.saved,
                onSave: () => {
                  if (!current.questionId || sending) return;
                  setHeldSecret({ entry: current, at: Math.max(0, liveDeck.findIndex((entry) => entry.key === current.key)), shown: false });
                  void secret.save(currentSecret.secret, current.questionId, actions.secretPut);
                },
              } : undefined}
            />}
          </>
        ) : (
        <View style={styles.actions}>
            {current.questionId && current.action.kind === 'durable' && questionSnoozeSupported(current.question) && !current.locked
              ? <QuestionLaterAction key={current.key} questionId={current.questionId}
                title={current.question.asked_header || current.question.header || current.action.model.notification.title} accent={accent} disabled={sending}
                offerOwnTime={!secretQuestion} /> : null}
            {canSkip ? <Pressable
              testID="questions-skip" accessibilityRole="button" accessibilityState={{ disabled: sending }} disabled={sending}
              onPress={skip} style={[styles.navButton, { borderColor: `${accent}55` }]}>
              <Text style={[styles.navText, { color: accent }]}>Skip</Text>
            </Pressable> : null}
            {index > 0 ? (
              <Pressable
                testID="questions-back"
                accessibilityRole="button"
                accessibilityLabel="Back"
                onPress={() => setPageKey(deck[index - 1].key)}
                style={[styles.navButton, styles.backButton, { borderColor: `${accent}55` }]}
              >
                <Chevron color={accent} flip />
              </Pressable>
            ) : null}
            {anyAnswered ? (
              <Pressable
                testID="questions-submit"
                accessibilityRole="button"
                accessibilityState={{ disabled: sending || sendCount === 0 }}
                disabled={sending || sendCount === 0}
                onPress={() => { void submit(); }}
                style={[
                  styles.navButton,
                  (allDone || isLast) && styles.grow,
                  { borderColor: accent, backgroundColor: outlineSubmit ? 'transparent' : accent },
                  (sending || sendCount === 0) && styles.sending,
                ]}
              >
                <Text testID="questions-submit-label" style={[styles.navText, { color: outlineSubmit ? accent : Tokens.palette.ink }]}>
                  {sending ? 'Sending' : (allDone ? 'Send all answers' : `Submit ${sendCount} of ${total}`)}
                </Text>
              </Pressable>
            ) : null}
            {!isLast ? (
              <Pressable
                testID="questions-next"
                accessibilityRole="button"
                onPress={() => setPageKey(deck[index + 1].key)}
                style={[styles.navButton, styles.grow, { borderColor: accent, backgroundColor: allDone ? 'transparent' : accent }]}
              >
                <Text style={[styles.navText, { color: allDone ? accent : Tokens.palette.ink }]}>Next</Text>
                <Chevron color={allDone ? accent : Tokens.palette.ink} />
              </Pressable>
            ) : null}
            {isLast && !anyAnswered ? (
              <Pressable
                testID="questions-unanswered"
                accessibilityRole="button"
                accessibilityState={{ disabled: true }}
                disabled
                style={[styles.navButton, styles.grow, styles.unanswered]}
              >
                <Text testID="questions-unanswered-label" style={[styles.navText, { color: Tokens.palette.dim }]}>{`${total} unanswered`}</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
      {/* The app switcher's picture of a secret card is this cover, never the card. */}
      {currentSecret && appState !== 'active' ? <View testID="questions-secret-mask" style={styles.secretMask} /> : null}
    </Animated.View>
  );
  return <>{embedded && receipt}{deckView}
    {plan?.reader && <PlanReader {...plan.reader}
      title={current.question.header || current.question.prompt} source={sourceText} />}
  </>;
}

const styles = themedStyles(() => ({
  secretMask: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 10, backgroundColor: Tokens.palette.ink },
  card: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4, overflow: 'hidden' },
  sent: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  sentText: { fontFamily: Fonts.rajdhani.semiBold, fontSize: 14, color: Tokens.palette.text },
  completedBody: { paddingHorizontal: 16, paddingTop: 19, paddingBottom: 17 },
  cardBody: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  cardScroll: { maxHeight: 330 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  kindLine: { flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1 },
  typedNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  typedNavButton: { width: 40, height: 30, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  typedPosition: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 11, letterSpacing: 1 },
  root: { flex: 1, backgroundColor: Tokens.palette.ink },
  header: { paddingHorizontal: 16, paddingBottom: 13, borderBottomWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 10, zIndex: 1 },
  headerCopy: { flex: 1, minWidth: 0, gap: 1 },
  counter: { fontFamily: Fonts.jetBrainsMono.bold, fontSize: 11, letterSpacing: 1.5 },
  subtitle: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13 },
  seeChat: { flexShrink: 0, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4, paddingVertical: 6, paddingHorizontal: 8 },
  seeChatText: { color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.bold, fontSize: 13 },
  accessory: { flexShrink: 0 },
  closeButton: { width: 34, height: 34, flexShrink: 0, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  closeText: { color: Tokens.palette.dim, fontSize: 24, fontWeight: '200' },
  bodyWrap: { flex: 1, zIndex: 1 },
  body: { flex: 1 },
  bodyContent: { paddingVertical: 20, paddingHorizontal: 16, gap: 14 },
  warning: { color: Tokens.palette.amber, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 10, marginTop: 8 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', zIndex: 1 },
  emptyText: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.semiBold, fontSize: 18 },
  legacyErrors: { paddingHorizontal: 16, paddingBottom: 8, gap: 6, zIndex: 1 },
  legacyError: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: Tokens.palette.amber, borderRadius: 4, padding: 8 },
  legacyErrorText: { flex: 1, color: Tokens.palette.amber, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13 },
  legacyActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legacyDismiss: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center' },
  legacyDismissText: { color: Tokens.palette.dim, fontSize: 20 },
  receiptLine: { flexShrink: 0, paddingVertical: 6, paddingHorizontal: 16 },
  voiceDock: { paddingHorizontal: 16, paddingBottom: 26, zIndex: 1 },
  receiptText: { textAlign: 'center', fontFamily: Fonts.rajdhani.medium, fontSize: 14, color: Tokens.palette.muted },
  footer: { borderTopWidth: 1, paddingTop: 12, paddingHorizontal: 16, gap: 13, backgroundColor: Tokens.palette.ink, zIndex: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  navButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderRadius: 4, paddingVertical: 12, paddingHorizontal: 14 },
  backButton: { backgroundColor: 'transparent', paddingHorizontal: 12 },
  grow: { flex: 1 },
  navText: { fontFamily: Fonts.rajdhani.bold, fontSize: 15.5 },
  unanswered: { backgroundColor: 'transparent', borderColor: Tokens.palette.line },
  sending: { opacity: 0.6 },
  flip: { transform: [{ scaleX: -1 }] },
}));
