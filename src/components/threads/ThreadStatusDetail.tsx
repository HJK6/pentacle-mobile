import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { useActiveTheme } from '../../../constants/themes';
import { useIsFocused } from '@react-navigation/native';
import { FilmVisibility } from '../../services/chatFilmPlayback';
import { sameThreadQuestion, type OpenThreadQuestion, type RetainedReview, type ReviewLink } from '../../services/threadStatusContext';
import { compareTimelineKeys, timelineEntryKey, type ThreadTimelineEntry, type ThreadTimelineKey } from '../../services/threadLedger';
import { statusSourceKey, type StatusSource } from '../../services/threadStatus';
import type { ThreadSourceNavigation, SourceNavigator } from './threadSourceNavigation';
import { Link, ThreadStatusView, RetainedDesignReview } from './ThreadStatusViews';
import { traceThreadStatus } from './threadStatusTrace';
import { useStatusPanelPosition, type PanelPlace } from './useStatusPanelPosition';
import type { ThreadStatusController } from './useThreadStatus';
import type { ThreadMilestones } from './useThreadMilestones';
import type { ThreadStatusContext } from './useThreadStatusContext';

type Props = {
  status: ThreadStatusController;
  compactSources?: ReadonlySet<string>;
  /** The stream of the Chat bound to this thread. */
  nativeStream?: string;
  waiting?: boolean;
  milestones?: ThreadMilestones;
  context?: ThreadStatusContext;
  readSource?: (key: ThreadTimelineKey) => Promise<ThreadTimelineEntry | null>;
  statusVisible: boolean;
  onStatusVisibleChange: (visible: boolean) => void;
  titleHeader: React.ReactNode;
  sourceHeader: React.ReactNode;
  laneColor: string;
  conversation: (header: React.ReactNode, navigation: ThreadSourceNavigation | undefined, visible: boolean) => React.ReactNode;
};
type Origin = { scope: object; decisions: boolean; place: PanelPlace };
type CheckTarget = { id: string; anchor: ThreadTimelineKey };
type SourceDetail = Origin & { check?: CheckTarget; mode: 'loading' | 'jumping' | 'unavailable'; question?: OpenThreadQuestion; row?: ThreadTimelineEntry };
type ReviewDetail = Origin & { link: ReviewLink; review?: RetainedReview; failed?: boolean };

/** What an open panel goes on showing of one part after the connection was renewed: the part as it was, until its own read has
 * answered or was refused. On the same connection nothing is held. */
function useHeld<T>(visible: boolean, scope: object, now: T | undefined, refused: boolean, kind?: unknown, short?: (now: T, held: T) => boolean): T | undefined {
  const last = useRef<{ scope: object; kind: unknown; value: T } | undefined>(undefined);
  const before = visible && !refused && last.current?.scope !== scope && last.current?.kind === kind ? last.current : undefined;
  if (before && (now === undefined || short?.(now, before.value))) return before.value;
  last.current = visible && now !== undefined ? { scope, kind, value: now } : undefined;
  return undefined;
}

// Only a jump from Success criteria follows a live check. Log entries keep their historical source.
function stillCurrent(status: ThreadStatusController | null, check?: CheckTarget) {
  if (!check) return true;
  return !!status && !status.refused && !!status.current?.current.checks.some(item =>
    item.check_id === check.id && compareTimelineKeys(statusSourceKey(item.source), check.anchor) === 0);
}

function Back({ onPress }: { onPress: () => void }) {
  const { palette: p } = useActiveTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel="Back to Status" testID="thread-status-source-back"
    onPress={onPress} style={styles.back}><Text style={{ color: p.green }}>‹ Back to Status</Text></Pressable>;
}

/** One header and a covering sheet. The conversation never unmounts during a Status visit. */
export function ThreadStatusDetail({ status, compactSources, nativeStream, waiting, milestones, context, readSource, titleHeader, sourceHeader,
  laneColor, statusVisible, onStatusVisibleChange, conversation }: Props) {
  const { palette: p } = useActiveTheme();
  const navigator = useRef<SourceNavigator | null>(null);
  const attempt = useRef(0);
  const liveStatus = useRef<ThreadStatusController | null>(status);
  const visibleRef = useRef(statusVisible);
  visibleRef.current = statusVisible;
  useLayoutEffect(() => {
    liveStatus.current = status;
    return () => { liveStatus.current = null; };
  }, [status]);
  const [decisions, setDecisions] = useState(false);
  const position = useStatusPanelPosition();
  const [sourceDetail, setSourceDetail] = useState<SourceDetail>();
  const [reviewDetail, setReviewDetail] = useState<ReviewDetail>();
  const feed = decisions ? status.decisions : status.all;
  // Each part of the open panel waits only for its own read. Only the panel draws from what is held: every action below
  // uses the new scope.
  const threadId = useHeld(statusVisible, status.scope, status.scope.threadId, false);
  const facts = useHeld(statusVisible, status.scope, status.current, !!status.refused);
  const log = useHeld(statusVisible, status.scope, feed && !feed.error ? feed : undefined, !!status.refused, decisions,
    // Pages that were opened with More are read again first, or the place in the log would be gone.
    (now, held) => now.next !== null && !!now.events.length && !!held.events.length && now.events.at(-1)!.sequence > held.events.at(-1)!.sequence);
  const activity = useHeld(statusVisible, status.scope, milestones?.next !== undefined ? milestones : undefined, !!milestones?.refused, undefined,
    (now, held) => !!now.next && !!held.entries.length && compareTimelineKeys(now.next, timelineEntryKey(held.entries.at(-1)!)) < 0);
  const questions = useHeld(statusVisible, status.scope, context?.questionsReady === false ? undefined : context?.questions, !!status.refused);
  const reviews = useHeld(statusVisible, status.scope, context?.catalogReady === false || activity ? undefined : context?.reviews, !!milestones?.refused);
  const moreEvents = log && feed && !feed.error ? feed.next ?? undefined : undefined;
  const moreRows = activity ? milestones?.next ?? undefined : undefined;
  useEffect(() => { if (moreEvents !== undefined) void status.read(decisions, moreEvents); }, [moreEvents, decisions, status.read]);
  useEffect(() => { if (moreRows) milestones?.read(moreRows); }, [moreRows, milestones?.read]);
  const failed = facts && status.unavailable ? 'status' : log && feed?.error ? 'events' : activity && milestones?.failed ? 'activity' : undefined;
  const panel = facts || log ? { ...status, scope: { ...status.scope, threadId: threadId ?? status.scope.threadId },
    ...(facts && { current: facts, unavailable: false }), ...(log && { [decisions ? 'decisions' : 'all']: log }) } : status;
  const source = statusVisible && sourceDetail?.scope === status.scope && stillCurrent(status, sourceDetail.check) ? sourceDetail : undefined;
  const review = statusVisible && reviewDetail?.scope === status.scope ? reviewDetail : undefined;

  useEffect(() => {
    if (statusVisible) {
      Keyboard.dismiss();
      void status.read(decisions);
    }
  }, [statusVisible, decisions, status.read]);
  useLayoutEffect(() => {
    // Retire a pending or landed jump as soon as its origin disappears.
    if (!statusVisible || sourceDetail && !source || reviewDetail && !review) {
      attempt.current += 1;
      if (sourceDetail?.mode === 'jumping') navigator.current?.restore();
      const from = sourceDetail ?? reviewDetail;
      if (statusVisible && from) returnTo(from);
      setSourceDetail(undefined);
      setReviewDetail(undefined);
    }
  }, [statusVisible, sourceDetail, source, reviewDetail, review]);

  const sourceRecords = useMemo(() => {
    const current = status.current?.current;
    const records = [...(status.all?.events ?? []), ...(status.decisions?.events ?? []),
      ...(current?.objective ? [current.objective] : []), ...(current?.scope ? [current.scope] : []), ...(current?.checks ?? []), ...(current?.decisions ?? []),
      ...(current?.progress ? [current.progress] : [])];
    const held = new Map<number, (typeof records)[number]>();
    for (const record of records) {
      // A replaced decision stays replaced in every held copy.
      const previous = held.get(record.sequence);
      held.set(record.sequence, previous?.kind === 'decision' && !previous.active && record.kind === 'decision'
        ? { ...record, active: false } : record);
    }
    return [...held.values()];
  }, [status.all, status.decisions, status.current]);
  const navigation = useMemo<ThreadSourceNavigation | undefined>(() => status.scope.threadId
    ? { scope: status.scope, records: sourceRecords, checks: status.current?.current.checks,
      pending: !!status.scope.reader && !status.current && !status.unavailable, messagesReadyAt: status.messagesReadyAt,
      refused: status.refused, stale: !!status.unavailable && !!status.current, color: laneColor,
      cards: status.current?.filings, navigator, exact: source?.row } : undefined,
    [status.scope, status.current, status.messagesReadyAt, status.unavailable, status.refused, sourceRecords, laneColor, source?.row]);

  const origin = (): Origin => ({ scope: status.scope, decisions, place: position.capture() });
  const begin = (check?: CheckTarget) => {
    const scope = status.scope;
    const request = ++attempt.current;
    return () => visibleRef.current && liveStatus.current?.scope === scope && attempt.current === request
      && stillCurrent(liveStatus.current, check);
  };
  const returnTo = (from: Origin) => {
    setDecisions(from.decisions);
    position.restore(from.place);
  };
  const backFromSource = () => {
    if (!source) return;
    attempt.current += 1;
    navigator.current?.restore();
    returnTo(source);
    setSourceDetail(undefined);
  };
  const closeReview = () => {
    if (!review) return;
    attempt.current += 1;
    returnTo(review);
    setReviewDetail(undefined);
  };

  const focused = useIsFocused();
  const back = () => {
    if (source) backFromSource();
    else if (review) closeReview();
    else onStatusVisibleChange(false);
  };
  useEffect(() => {
    if (!focused || !statusVisible) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => listener.remove();
  }, [focused, statusVisible, back]);
  useLayoutEffect(() => {
    // Never leave the jump on another card if this question is retired.
    const link = source?.question;
    if (link && source.mode === 'jumping' && !context?.questions.some(item => sameThreadQuestion(item, link))) backFromSource();
  }, [source, context?.questions]);

  const openSource = async (key: StatusSource, checkId?: string) => {
    const anchor = statusSourceKey(key);
    const check = checkId === undefined ? undefined : { id: checkId, anchor };
    if (!statusVisible || !stillCurrent(liveStatus.current, check)) return;
    const isCurrent = begin(check);
    const from = { ...origin(), check };
    try {
      const adapter = navigator.current;
      if (adapter?.has(key)) {
        setSourceDetail({ ...from, mode: 'jumping' });
        if (await adapter.jump(key) && isCurrent()) return;
        if (!isCurrent()) return;
        adapter.restore();
      }
      setSourceDetail({ ...from, mode: 'loading' });
      const candidate = readSource ? await readSource(anchor) : null;
      if (!isCurrent()) return;
      const row = candidate && candidate.full_text === true && candidate.source_missing === false
        && typeof candidate.text === 'string' && compareTimelineKeys(timelineEntryKey(candidate), anchor) === 0 ? candidate : null;
      const liveAdapter = navigator.current;
      if (liveAdapter?.jumpSource && row) {
        setSourceDetail({ ...from, mode: 'jumping', row });
        if (await liveAdapter.jumpSource(key, row) && isCurrent()) return;
        if (!isCurrent()) return;
        liveAdapter.restore();
      }
      traceThreadStatus('thread_status_exact_source', { source_id: key.subject_id, available: false });
    } catch { /* The current scope still decides whether the unavailable view may remain. */ }
    if (isCurrent()) { navigator.current?.restore(); setSourceDetail({ ...from, mode: 'unavailable' }); }
  };

  const openQuestion = async (link: OpenThreadQuestion) => {
    if (!statusVisible || !context) return;
    const isCurrent = begin();
    const from = origin();
    setSourceDetail({ ...from, mode: 'loading', question: link });
    try {
      const exact = await context.openQuestion(link);
      if (!isCurrent()) return;
      const adapter = navigator.current;
      if (exact && adapter?.jumpQuestion) {
        setSourceDetail({ ...from, mode: 'jumping', question: link });
        if (await adapter.jumpQuestion(exact) && isCurrent()) return;
        if (!isCurrent()) return;
        adapter.restore();
      }
    } catch { /* No arbitrary nearby card is selected after failure. */ }
    if (isCurrent()) { navigator.current?.restore(); setSourceDetail({ ...from, mode: 'unavailable', question: link }); }
  };
  const openReview = async (link: ReviewLink) => {
    if (!statusVisible || !context) return;
    const isCurrent = begin();
    const from = origin();
    setReviewDetail({ ...from, link });
    try {
      const retained = await context.openReview(link);
      if (isCurrent()) setReviewDetail({ ...from, link, review: retained ?? undefined, failed: !retained });
    } catch {
      if (isCurrent()) setReviewDetail({ ...from, link, failed: true });
    }
  };

  const jumping = source?.mode === 'jumping';
  const covering = statusVisible && !jumping;
  const conversationVisible = !covering && !source?.row;
  const sheetHidden = !statusVisible || !!source || !!review;
  const sourceOverlay = !!source && !jumping;
  const reviewAvailable = review?.review && context?.reviews.some(link => link.questionId === review.link.questionId
    && link.revisionId === review.link.revisionId && link.projectId === review.link.projectId);
  return <View style={styles.screen} onAccessibilityEscape={statusVisible ? back : undefined}>
    {source || review ? sourceHeader : titleHeader}
    {jumping && <Back onPress={backFromSource} />}
    <View style={styles.screen}>
      <View style={[styles.screen, covering && styles.hidden]} pointerEvents={covering ? 'none' : 'auto'}
        accessibilityElementsHidden={covering} importantForAccessibility={covering ? 'no-hide-descendants' : 'auto'}>
        <FilmVisibility.Provider value={conversationVisible}>
          {conversation(null, navigation, conversationVisible)}
        </FilmVisibility.Provider>
      </View>
      <View style={[StyleSheet.absoluteFill, sheetHidden && styles.hidden]} pointerEvents={sheetHidden ? 'none' : 'auto'}
        accessibilityElementsHidden={sheetHidden} importantForAccessibility={sheetHidden ? 'no-hide-descendants' : 'auto'}>
        <ThreadStatusView status={panel} waiting={waiting} context={context && { ...context, questions: questions ?? context.questions, reviews: reviews ?? context.reviews }}
          milestones={activity && milestones ? { ...activity, read: milestones.read } : milestones} position={position}
          laneColor={laneColor} decisions={decisions} onFilter={setDecisions}
          onQuestion={openQuestion} onReview={openReview} onSource={openSource} compactSources={compactSources} nativeStream={nativeStream} />
        {/* Below the panel, so that nothing in it moves. */}
        {failed && <View style={[styles.notice, { backgroundColor: p.ink, borderTopColor: p.line }]}>
          <Text accessibilityRole="alert" style={{ color: p.muted }}>{NOTICES[failed][0]}</Text>
          <Link label={NOTICES[failed][1]} onPress={() => { if (failed === 'activity') milestones?.read(); else void status.read(decisions); }} />
        </View>}
      </View>
      {sourceOverlay && <View testID="thread-status-source-reader" style={[StyleSheet.absoluteFill, { backgroundColor: p.panel }]} accessibilityViewIsModal>
        <Back onPress={backFromSource} />
        {source.mode === 'loading' ? <ActivityIndicator accessibilityLabel="Loading source" />
          : <Text accessibilityRole="alert" style={[styles.unavailable, { color: p.text }]}>{source.question ? 'Question unavailable' : 'Source unavailable'}</Text>}
      </View>}
      {review && <View style={[StyleSheet.absoluteFill, { backgroundColor: p.panel }]} accessibilityViewIsModal>
        <Back onPress={closeReview} />
        {review.failed || (review.review && !reviewAvailable)
          ? <Text accessibilityRole="alert" style={[styles.unavailable, { color: p.text }]}>Source unavailable</Text>
          : review.review ? <RetainedDesignReview review={review.review} onFailure={() => {
            void context?.refuseReview(review.link);
            setReviewDetail(previous => previous === review ? { ...review, review: undefined, failed: true } : previous);
          }} /> : <ActivityIndicator accessibilityLabel="Loading source" />}
      </View>}
    </View>
  </View>;
}

const NOTICES = {
  status: ['Status unavailable', 'Retry status'],
  events: ['Status history unavailable', 'Retry status events'],
  activity: ['Thread activity unavailable', 'Retry thread activity'],
} as const;

const styles = StyleSheet.create({
  screen: { flex: 1 },
  hidden: { opacity: 0 },
  back: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center' },
  unavailable: { padding: 16 },
  notice: { paddingHorizontal: 16, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
