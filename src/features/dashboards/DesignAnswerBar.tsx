import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Fonts, Tokens } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';
import type { MobileQuestionAnswer, MobileQuestionDraft } from '../../components/MobileQuestions';
import { questionSourceText, selectQuestionDeck, type QuestionDeckEntry } from '../../components/questions/questionSelectors';
import { useAnswerSend } from '../../components/questions/useAnswerSend';
import { noteDesignAnswer } from '../../components/questions/designAnswerReturn';
import { FeedbackBox } from '../../components/questions/typed/ReviewCard';
import { CheckIcon } from '../../components/questions/typed/TypedIcons';
import { typedCardOf, typedOptions } from '../../components/questions/typed/typedAnswer';
import { useAssistantIdentity } from '../../services/assistantIdentity';
import { getHostedDashboardPolicy, usePentacleStreamSelector } from '../../services/pentacleStream';
import type { Dictation } from '../../services/questionDictation';
import { hostedDashboardOrigin } from './catalogLoader';
import { readBoardChangedAt } from './designGlance';
import { reviewQuestionHref } from './reviewTiles';

// Design's answer bar (docs/dashboard-gallery.md § Answering a review in Design): a design review's Approve and
// Give feedback under its screens, sent through the deck's one-answer send.

// The deck's open design review with this key, or null: then the route's key is ignored.
export function openDesignReview(deck: readonly QuestionDeckEntry[], key: string | undefined): QuestionDeckEntry | null {
  const entry = key ? deck.find((item) => item.key === key) : undefined;
  if (!entry || entry.action.kind !== 'durable' || !entry.questionId || entry.locked) return null;
  const card = typedCardOf(entry.question);
  return card?.kind === 'review' && card.design && !card.report ? entry : null;
}

// The board changed after the review was asked: by the fresh listing's date when it has one for the board,
// otherwise by the card's `design.current`. Undefined while that read is out.
export function boardChangedSinceAsked(entry: QuestionDeckEntry, board: number | null | 'failed' | 'pending'): boolean | undefined {
  if (board === 'pending') return undefined;
  const asked = entry.action.kind === 'durable' ? Date.parse(entry.action.model.notification.created_at) : NaN;
  if (typeof board === 'number' && Number.isFinite(asked)) return board > asked;
  return typedCardOf(entry.question)?.design?.current === false;
}

const EMPTY_NOTE: MobileQuestionDraft = { selectedIndices: [], note: '', customText: '', text: '', customOpen: true };

type Sent = { phase: 'sending' } | { phase: 'stored'; kind: 'approve' | 'feedback'; queued: boolean };

export default function DesignAnswerBar({ reviewKey, goBack, dictation }: {
  reviewKey: string;
  // The screen's own Back.
  goBack: () => void;
  dictation?: Dictation;
}) {
  const router = useRouter();
  const assistant = useAssistantIdentity();
  const deck = usePentacleStreamSelector(selectQuestionDeck);
  const live = useMemo(() => openDesignReview(deck, reviewKey), [deck, reviewKey]);
  // The bar's own send keeps the entry it had at the tap, though the entry leaves the deck as the send begins.
  const [pinned, setPinned] = useState<QuestionDeckEntry | null>(null);
  const entry = pinned ?? live;
  const [sent, setSent] = useState<Sent | null>(null);
  const [error, setError] = useState('');
  const [writing, setWriting] = useState(false);
  const [draft, setDraftState] = useState(EMPTY_NOTE);
  const draftRef = useRef(draft);
  const setDraft = (next: MobileQuestionDraft) => { draftRef.current = next; setDraftState(next); };
  const [recording, setRecording] = useState(false);
  const finish = useRef<(() => Promise<void>) | null>(null);
  const sendOne = useAnswerSend();
  // One send at a time, also for a second tap before the bar has re-rendered.
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  // The board's date from a fresh read of the listing, once the review is known.
  const [board, setBoard] = useState<number | null | 'failed' | 'pending'>('pending');
  const known = !!live;
  useEffect(() => {
    if (!known || board !== 'pending') return;
    const design = typedCardOf(live!.question)!.design!;
    let origin: string;
    try { origin = hostedDashboardOrigin(getHostedDashboardPolicy()).origin; } catch { setBoard('failed'); return; }
    void readBoardChangedAt(origin, design.project_id, design.design_id).then((at) => { if (alive.current) setBoard(at); });
  }, [known]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!entry) return null;
  const card = typedCardOf(entry.question)!;
  const approve = typedOptions(entry.question)[0];
  const source = questionSourceText(entry, assistant.name);
  const changed = boardChangedSinceAsked(entry, board);

  const send = async (answer: MobileQuestionAnswer, kind: 'approve' | 'feedback') => {
    if (busy.current) return;
    busy.current = true;
    const at = entry;
    setPinned(at);
    setError('');
    const result = await sendOne(at, answer, {
      hold: true,
      report: (report) => {
        if (!alive.current) return;
        if (report.phase === 'sending') setSent({ phase: 'sending' });
        else if (report.phase === 'stored') setSent({ phase: 'stored', kind, queued: report.queued });
        // A failed send gives the buttons back while the entry is in the deck again; otherwise the bar leaves.
        else { setSent(null); setPinned(null); setError(report.message); }
      },
    });
    busy.current = false;
    // Left during the hold: nothing more to do, and no second navigation.
    if (!alive.current || result.sent.length === 0) return;
    noteDesignAnswer(at.key);
    goBack();
  };
  const sendFeedback = async () => {
    await finish.current?.();
    const text = draftRef.current.note.trim();
    if (text) await send({ customText: text }, 'feedback');
  };

  if (sent) {
    return (
      <View testID="design-answer" style={styles.bar}>
        <View testID="design-answer-result" style={styles.done}>
          {sent.phase === 'stored' ? <CheckIcon color={Tokens.palette.green} /> : null}
          <Text style={styles.doneTitle}>{sent.phase === 'sending' ? 'Sending…' : sent.kind === 'approve' ? 'Approved' : 'Feedback sent'}</Text>
          {sent.phase === 'stored' ? (
            <Text style={styles.doneText}>{sent.queued ? `${source} will be told when you are back online.` : `${source} has been told.`}</Text>
          ) : null}
        </View>
      </View>
    );
  }

  const errorLine = error ? <Text testID="design-answer-error" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null;
  if (writing) {
    const empty = draft.note.trim().length === 0 && !recording;
    return (
      <View testID="design-answer" style={[styles.bar, styles.write]}>
        {errorLine}
        <FeedbackBox bare accent={Tokens.palette.green} testPrefix="design-answer" draft={draft} onChange={setDraft} source={source}
          dictation={dictation} onRecording={setRecording} finish={finish} />
        <View style={styles.row}>
          <Pressable testID="design-answer-cancel" accessibilityRole="button" onPress={() => { setWriting(false); setRecording(false); }} style={styles.button}>
            <Text style={styles.buttonText}>Cancel</Text>
          </Pressable>
          <Pressable testID="design-answer-send" accessibilityRole="button" accessibilityState={{ disabled: empty }} disabled={empty}
            onPress={() => { void sendFeedback(); }} style={[styles.button, styles.primary, empty && styles.off]}>
            <Text style={[styles.buttonText, styles.primaryText]}>Send feedback</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const label = card.design?.label ?? '';
  return (
    <View testID="design-answer" style={styles.bar}>
      {errorLine}
      <View style={styles.who}>
        <View style={styles.dot} />
        {changed ? (
          <Text testID="design-answer-line" numberOfLines={1} style={styles.whoText}>This board changed after the review was asked.</Text>
        ) : (
          <Text testID="design-answer-line" numberOfLines={1} style={styles.whoText}>
            <Text style={styles.whoSource}>{source || 'Review'}</Text>{source ? ` asks · ${label}` : ` · ${label}`}
          </Text>
        )}
      </View>
      <View testID="design-answer-buttons" style={styles.row}>
        <Pressable testID="design-answer-feedback" accessibilityRole="button" onPress={() => setWriting(true)} style={styles.button}>
          <Text style={styles.buttonText}>Give feedback</Text>
        </Pressable>
        {changed ? (
          <Pressable testID="design-answer-open-question" accessibilityRole="button" style={[styles.button, styles.primary]}
            onPress={() => router.push(reviewQuestionHref({ notificationId: entry.action.id, itemIndex: entry.itemIndex }))}>
            <Text style={[styles.buttonText, styles.primaryText]}>Open question</Text>
          </Pressable>
        ) : (
          <Pressable testID="design-answer-approve" accessibilityRole="button" accessibilityState={{ disabled: changed === undefined }}
            disabled={changed === undefined} onPress={() => { void send({ selectedOptionIndex: approve.index }, 'approve'); }}
            style={[styles.button, styles.primary, changed === undefined && styles.off]}>
            <Text style={[styles.buttonText, styles.primaryText]}>{approve.label}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

// The mock's phone bar (pentacle design/scope/viewer.css, the last block), through the theme's tokens.
const styles = themedStyles(() => ({
  bar: { paddingTop: 10, paddingHorizontal: 12, paddingBottom: 14, gap: 9, backgroundColor: Tokens.palette.panel, borderTopWidth: 1, borderTopColor: Tokens.palette.line },
  write: { gap: 9 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingLeft: 2, minWidth: 0 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: Tokens.palette.amber },
  whoText: { flex: 1, color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.medium, fontSize: 12.5 },
  whoSource: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold },
  row: { flexDirection: 'row', gap: 9 },
  button: { flex: 1, height: 46, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: Tokens.palette.panelAlt, borderWidth: 1, borderColor: Tokens.palette.line },
  primary: { backgroundColor: Tokens.palette.green, borderColor: Tokens.palette.green },
  buttonText: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 15 },
  primaryText: { color: Tokens.palette.onAccent },
  off: { opacity: 0.4 },
  done: { minHeight: 46, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 9 },
  doneTitle: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 14 },
  doneText: { color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.medium, fontSize: 14 },
  error: { color: Tokens.palette.amber, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 11, lineHeight: 15 },
}));
