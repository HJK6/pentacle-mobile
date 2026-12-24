import React, { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { Fonts, Tokens } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';
import type { MobileQuestionAnswer, MobileQuestionDraft } from '../../components/MobileQuestions';
import { questionSourceText, selectQuestionDeck, type QuestionDeckEntry } from '../../components/questions/questionSelectors';
import { useAnswerSend } from '../../components/questions/useAnswerSend';
import { noteDesignAnswer } from '../../components/questions/designAnswerReturn';
import { FeedbackBox, type FeedbackCapture } from '../../components/questions/typed/ReviewCard';
import { CheckIcon } from '../../components/questions/typed/TypedIcons';
import { typedCardOf, typedOptions } from '../../components/questions/typed/typedAnswer';
import { useAssistantIdentity } from '../../services/assistantIdentity';
import { getHostedDashboardPolicy, usePentacleStreamSelector } from '../../services/pentacleStream';
import type { Dictation } from '../../services/questionDictation';
import { hostedDashboardOrigin } from './catalogLoader';
import { readBoardChangedAt } from './designGlance';
import { threadQuestionEntry } from '../../components/questions/questionSelectors';
import type { ThreadQuestionBinding } from '../../services/threadStatusContext';
import { reviewQuestionHref } from './reviewTiles';
import { commentCountText } from './designComments';

// Design's answer bar (docs/dashboard-gallery.md § Answering a review in Design): a design review's Approve and
// Give feedback under its screens, sent through the deck's one-answer send.

// The deck's open design review with this key, or null: then the route's key is ignored.
export function openDesignReview(deck: readonly QuestionDeckEntry[], key: string | undefined): QuestionDeckEntry | null {
  const entry = key ? deck.find((item) => item.key === key) : undefined;
  if (!entry || entry.action.kind !== 'durable' || !entry.questionId || entry.locked) return null;
  const card = typedCardOf(entry.question);
  return card?.kind === 'review' && card.design && !card.report ? entry : null;
}

// The route's Design target: the review's board and its screens as a set, with an optional current screen.
export type DesignAnswerTarget = { projectId: string; designId: string; viewIds: string; viewId?: string; revisionId?: string };

// The review is the one Design shows: same project and board, and its screens in the card's order as the
// route's set, with distinct ids and the current screen, if any, one of them.
export function reviewShowsTarget(entry: QuestionDeckEntry, target: DesignAnswerTarget): boolean {
  const design = typedCardOf(entry.question)?.design;
  const ids = target.viewIds.split(',');
  return !!design && design.project_id === target.projectId && design.design_id === target.designId
    && (target.revisionId === undefined || design.revision_id === target.revisionId)
    && new Set(ids).size === ids.length && ids.join(',') === design.screens.map((screen) => screen.view_id).join(',')
    && (target.viewId === undefined || ids.includes(target.viewId));
}

// The board changed after the review was asked: by the fresh listing's date when it has one for the board,
// otherwise by the card's `design.current`. Undefined while that read is out.
export function boardChangedSinceAsked(entry: QuestionDeckEntry, board: number | null | 'failed' | 'pending'): boolean | undefined {
  if (board === 'pending') return undefined;
  const asked = entry.action.kind === 'durable' ? Date.parse(entry.action.model.notification.created_at) : NaN;
  if (typeof board === 'number' && Number.isFinite(asked)) return board > asked;
  return typedCardOf(entry.question)?.design?.current === false;
}

// The open review the route names, as the deck holds it now: null once it is answered, closed or another review.
export function useLiveDesignReview(reviewKey: string, target: DesignAnswerTarget, thread?: ThreadQuestionBinding) {
  const deck = usePentacleStreamSelector(selectQuestionDeck);
  return useMemo(() => {
    const review = openDesignReview(deck, reviewKey);
    if (!review || !reviewShowsTarget(review, target)) return null;
    return thread ? threadQuestionEntry(review, thread) : review;
  }, [deck, reviewKey, thread, target.projectId, target.designId, target.viewIds, target.viewId, target.revisionId]); // eslint-disable-line react-hooks/exhaustive-deps
}

// What Comment mode tells the bar (docs/dashboard-gallery.md § Comments on a design review). With comments the
// primary button is Send feedback with their count, sent as the ordinary feedback answer `<n> comments`.
export type DesignBarComments = {
  total: number;
  // The status line while commenting with comments, such as "4 pins · Whole design"; null otherwise.
  status: string | null;
  // In Comment mode, Give feedback opens the whole design's comments instead of the text box; absent in Preview.
  giveFeedback?: () => void;
};

// What Design's Comment mode hands the bar, as one set of props.
export type DesignBarProps = { comments?: DesignBarComments; held?: boolean; hidden?: boolean; onWriting?: (writing: boolean) => void };

const EMPTY_NOTE: MobileQuestionDraft = { selectedIndices: [], note: '', customText: '', text: '', customOpen: true };

type Sent = { phase: 'sending' } | { phase: 'stored'; kind: 'approve' | 'feedback'; queued: boolean };

// One answer from its tap through capture, send and hold. Back or Design losing focus at any point marks it
// departed for good: it then never navigates, and a take still being captured is dropped unsent.
type Run = { departed: boolean };

// The screen mounts one bar per review key and target, so nothing (date, draft, send) carries to another review.
export default function DesignAnswerBar({ thread, reviewKey, target, goBack, backTapped, dictation, comments, held = false, hidden = false, onWriting }: {
  thread?: ThreadQuestionBinding;
  // Set while the review has a comment store; absent, the bar is today's.
  comments?: DesignBarComments;
  // A comment being typed, edited, saved or settled holds every answer, whether or not Comment is showing.
  held?: boolean;
  // A comment being typed or edited hides the bar until it is saved or cancelled.
  hidden?: boolean;
  // Told while the text box is open: Comment is not offered meanwhile.
  onWriting?: (writing: boolean) => void;
  reviewKey: string;
  target: DesignAnswerTarget;
  // Leaves the screen after an answer's hold.
  goBack: () => void;
  // Set by the bar; the screen calls it when its Back is tapped.
  backTapped?: MutableRefObject<(() => void) | null>;
  dictation?: Dictation;
}) {
  const router = useRouter();
  const assistant = useAssistantIdentity();
  const live = useLiveDesignReview(reviewKey, target, thread);
  const liveRef = useRef(live);
  liveRef.current = live;
  // The bar's own send keeps the entry it had at the tap, though the entry leaves the deck as the send begins.
  const [pinned, setPinned] = useState<QuestionDeckEntry | null>(null);
  const entry = pinned ?? live;
  const [sent, setSent] = useState<Sent | null>(null);
  const [error, setError] = useState('');
  const [writing, setWriting] = useState(false);
  // The text box and Comment exclude each other: Comment is not offered while the box is open.
  useEffect(() => { onWriting?.(writing); }, [writing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onWriting?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraftState] = useState(EMPTY_NOTE);
  const draftRef = useRef(draft);
  const setDraft = (next: MobileQuestionDraft) => { draftRef.current = next; setDraftState(next); };
  const [recording, setRecording] = useState(false);
  const capture = useRef<FeedbackCapture | null>(null);
  // Each Send feedback tap; Cancel ends the one under way.
  const feedbackTap = useRef(0);
  const sendOne = useAnswerSend();
  // One send at a time, also for a second tap before the bar has re-rendered.
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const run = useRef<Run | null>(null);
  const depart = () => {
    capture.current?.cancel();
    if (run.current) run.current.departed = true;
  };
  if (backTapped) backTapped.current = depart;
  // Another screen over Design (or Design leaving) is a departure as much as Back.
  const focused = useIsFocused();
  const wasFocused = useRef(focused);
  useEffect(() => {
    if (wasFocused.current && !focused) depart();
    wasFocused.current = focused;
  }, [focused]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const send = async (answer: MobileQuestionAnswer, kind: 'approve' | 'feedback', current: Run) => {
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
    // The hold is over: the bar lets go of the answered entry and its result line, gone back or not.
    if (alive.current) { setSent(null); setPinned(null); }
    // Left, Back tapped or covered since the tap: no navigation.
    if (!alive.current || current.departed || result.sent.length === 0) return;
    noteDesignAnswer(at.key);
    goBack();
  };
  const approveTapped = () => {
    if (busy.current || held) return;
    run.current = { departed: false };
    void send({ selectedOptionIndex: approve.index }, 'approve', run.current);
  };
  const sendFeedback = async () => {
    if (busy.current || held) return;
    const tap = ++feedbackTap.current;
    const current: Run = run.current = { departed: false };
    const at = entry;
    const captured = capture.current ? await capture.current.finish() : true;
    // Nothing is sent after a failed, cancelled or still-starting take, a departure, Cancel, the review leaving
    // or the bar closing.
    if (!captured || current.departed || !alive.current || tap !== feedbackTap.current || liveRef.current?.key !== at.key) return;
    const text = draftRef.current.note.trim();
    if (text) await send({ customText: text }, 'feedback', current);
  };
  const sendComments = () => {
    if (busy.current || held || !comments || comments.total === 0) return;
    run.current = { departed: false };
    void send({ customText: commentCountText(comments.total) }, 'feedback', run.current);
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
          dictation={dictation} onRecording={setRecording} capture={capture} />
        <View style={styles.row}>
          <Pressable testID="design-answer-cancel" accessibilityRole="button" onPress={() => { feedbackTap.current += 1; setWriting(false); setRecording(false); }} style={styles.button}>
            <Text style={styles.buttonText}>Cancel</Text>
          </Pressable>
          <Pressable testID="design-answer-send" accessibilityRole="button" accessibilityState={{ disabled: empty || held }} disabled={empty || held}
            onPress={() => { void sendFeedback(); }} style={[styles.button, styles.primary, (empty || held) && styles.off]}>
            <Text style={[styles.buttonText, styles.primaryText]}>Send feedback</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (hidden) return null;
  const label = card.design?.label ?? '';
  return (
    <View testID="design-answer" style={styles.bar}>
      {errorLine}
      <View style={styles.who}>
        <View style={styles.dot} />
        {comments?.status ? (
          <Text testID="design-answer-line" numberOfLines={1} style={styles.whoText}>{comments.status}</Text>
        ) : changed ? (
          <Text testID="design-answer-line" numberOfLines={1} style={styles.whoText}>This board changed after the review was asked.</Text>
        ) : (
          <Text testID="design-answer-line" numberOfLines={1} style={styles.whoText}>
            <Text style={styles.whoSource}>{source || 'Review'}</Text>{source ? ` asks · ${label}` : ` · ${label}`}
          </Text>
        )}
      </View>
      <View testID="design-answer-buttons" style={styles.row}>
        {comments?.status ? null : (
          <Pressable testID="design-answer-feedback" accessibilityRole="button" accessibilityState={{ disabled: held }} disabled={held}
            onPress={() => comments?.giveFeedback ? comments.giveFeedback() : setWriting(true)} style={[styles.button, held && styles.off]}>
            <Text style={styles.buttonText}>Give feedback</Text>
          </Pressable>
        )}
        {comments && comments.total > 0 ? (
          <Pressable testID="design-answer-send-comments" accessibilityRole="button" accessibilityState={{ disabled: held }}
            disabled={held} onPress={sendComments} style={[styles.button, styles.primary, styles.withCount, held && styles.off]}>
            <Text style={[styles.buttonText, styles.primaryText]}>Send feedback</Text>
            <Text testID="design-answer-comment-count" style={styles.sendCount}>{comments.total}</Text>
          </Pressable>
        ) : changed ? (
          <Pressable testID="design-answer-open-question" accessibilityRole="button" style={[styles.button, styles.primary]}
            onPress={() => thread ? goBack() : router.push(reviewQuestionHref({ notificationId: entry.action.id, itemIndex: entry.itemIndex }))}>
            <Text style={[styles.buttonText, styles.primaryText]}>Open question</Text>
          </Pressable>
        ) : (
          <Pressable testID="design-answer-approve" accessibilityRole="button" accessibilityState={{ disabled: changed === undefined || held }}
            disabled={changed === undefined || held} onPress={approveTapped}
            style={[styles.button, styles.primary, (changed === undefined || held) && styles.off]}>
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
  withCount: { flexDirection: 'row', gap: 8 },
  sendCount: { color: Tokens.palette.onAccent, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 12, borderRadius: 9, overflow: 'hidden',
    paddingHorizontal: 6, paddingVertical: 2, backgroundColor: `${Tokens.palette.onAccent}22` },
  off: { opacity: 0.4 },
  done: { minHeight: 46, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 9 },
  doneTitle: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 14 },
  doneText: { color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.medium, fontSize: 14 },
  error: { color: Tokens.palette.amber, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 11, lineHeight: 15 },
}));
