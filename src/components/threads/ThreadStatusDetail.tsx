import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { useActiveTheme } from '../../../constants/themes';
import type { HostChrome } from '../../../app/pentacle/session/[streamId]';
import { sameThreadQuestion, type OpenThreadQuestion, type RetainedReview, type ReviewLink } from '../../services/threadStatusContext';
import type { ThreadTimelineEntry, ThreadTimelineKey } from '../../services/threadLedger';
import { statusSourceKey, type StatusSource } from '../../services/threadStatus';
import type { ThreadSourceNavigation, SourceNavigator } from './threadSourceNavigation';
import { ThreadStatusTabs, ThreadStatusView, ThreadEventLog, RetainedDesignReview, type DetailTab } from './ThreadStatusViews';
import { Chat, ChatQuestion, ThreadQuestions, useChatQuestions } from '../chat/Chat';
import { ReviewReturn } from '../questions/designAnswerReturn';
import { traceThreadStatus } from './threadStatusTrace';
import { useStatusPanelPosition, type PanelPlace } from './useStatusPanelPosition';
import type { ThreadStatusController } from './useThreadStatus';
import type { ThreadMilestones } from './useThreadMilestones';
import type { ThreadStatusContext } from './useThreadStatusContext';

type Props = {
  status: ThreadStatusController;
  waiting?: boolean;
  milestones?: ThreadMilestones;
  context?: ThreadStatusContext;
  readSource?: (key: ThreadTimelineKey) => Promise<ThreadTimelineEntry | null>;
  titleHeader: React.ReactNode;
  chrome: HostChrome;
  conversation: (header: React.ReactNode, navigation: ThreadSourceNavigation | undefined, visible: boolean) => React.ReactNode;
};
type Origin = { scope: object; tab: DetailTab; decisions: boolean; place: PanelPlace };
type SourceDetail = Origin & { row?: ThreadTimelineEntry | null; jumping?: boolean };
type ContextDetail = Origin & { question?: OpenThreadQuestion; review?: RetainedReview; link?: ReviewLink; failed?: boolean };

function Back({ tab, onPress }: { tab: DetailTab; onPress: () => void }) {
  const { palette: p } = useActiveTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={`Back to ${tab}`} testID="thread-status-source-back"
    onPress={onPress} style={styles.back}><Text style={{ color: p.green }}>‹ Back to {tab}</Text></Pressable>;
}

/** The conversation and both read panels keep their native layout while covered. */
export function ThreadStatusDetail({ status, waiting, milestones, context, readSource, titleHeader, chrome, conversation }: Props) {
  const { palette: p } = useActiveTheme();
  const navigator = useRef<SourceNavigator | null>(null);
  const attempt = useRef(0);
  const scopeRef = useRef<object | null>(status.scope);
  scopeRef.current = status.scope;
  useLayoutEffect(() => {
    scopeRef.current = status.scope;
    return () => { if (scopeRef.current === status.scope) scopeRef.current = null; };
  }, [status.scope]);
  const [tab, setTab] = useState<DetailTab>('Thread');
  const [decisions, setDecisions] = useState(false);
  const statusPosition = useStatusPanelPosition('Status');
  const logPosition = useStatusPanelPosition('Event log');
  const panelPosition = (value: DetailTab) => value === 'Event log' ? logPosition : statusPosition;
  const returnTo = (from: Origin) => {
    setTab(from.tab);
    setDecisions(from.decisions);
    panelPosition(from.tab).restore(from.place);
  };
  const [sourceDetail, setSourceDetail] = useState<SourceDetail>();
  const [contextDetail, setContextDetail] = useState<ContextDetail>();
  const source = sourceDetail?.scope === status.scope ? sourceDetail : undefined;
  const contextual = contextDetail?.scope === status.scope ? contextDetail : undefined;
  useEffect(() => {
    // Loss of the selected read boundary retires any open source or question.
    if (sourceDetail && sourceDetail.scope !== status.scope) {
      setTab(sourceDetail.tab);
      setDecisions(sourceDetail.decisions);
      setSourceDetail(undefined);
    }
    if (contextDetail && contextDetail.scope !== status.scope) setContextDetail(undefined);
  }, [contextDetail, sourceDetail, status.scope]);

  const sourceRecords = useMemo(() => {
    const current = status.current?.current;
    const records = [...(status.all?.events ?? []), ...(status.decisions?.events ?? []),
      ...(current?.objective ? [current.objective] : []), ...(current?.checks ?? []), ...(current?.decisions ?? [])];
    return [...new Map(records.map(record => [record.sequence, record])).values()];
  }, [status.all, status.decisions, status.current]);
  const navigation = useMemo<ThreadSourceNavigation | undefined>(() => status.scope.threadId
    ? { scope: status.scope, records: sourceRecords, navigator } : undefined, [status.scope, sourceRecords]);

  const backFromSource = () => {
    if (!source) return;
    attempt.current += 1;
    navigator.current?.restore();
    returnTo(source);
    setSourceDetail(undefined);
  };
  const closeContext = () => {
    attempt.current += 1;
    if (contextual) returnTo(contextual);
    setContextDetail(undefined);
  };
  const changeTab = (value: DetailTab, filter = decisions) => {
    if (source) backFromSource();
    if (contextual) closeContext();
    setTab(value);
    setDecisions(filter);
    if (value !== 'Thread') {
      Keyboard.dismiss();
      void status.read(value === 'Event log' && filter);
    }
  };
  const origin = (): Origin => ({ scope: status.scope, tab, decisions, place: panelPosition(tab).capture() });
  const begin = () => {
    const scope = status.scope;
    const request = ++attempt.current;
    return () => scopeRef.current === scope && attempt.current === request;
  };
  const openSource = async (key: StatusSource) => {
    if (!readSource || tab === 'Thread') return;
    const isCurrent = begin();
    const from = origin();
    const adapter = navigator.current;
    if (adapter?.has(key)) {
      setSourceDetail({ ...from, jumping: true });
      setTab('Thread');
      if (await adapter.jump(key)) return;
      if (!isCurrent()) return;
      adapter.restore();
      returnTo(from);
    }
    if (!isCurrent()) return;
    setSourceDetail(from);
    try {
      const row = await readSource(statusSourceKey(key));
      if (isCurrent()) {
        setSourceDetail({ ...from, row });
        traceThreadStatus('thread_status_exact_source', { source_id: key.subject_id, available: !!row });
      }
    } catch {
      if (isCurrent()) {
        setSourceDetail({ ...from, row: null });
        traceThreadStatus('thread_status_exact_source', { source_id: key.subject_id, available: false });
      }
    }
  };
  const openQuestion = async (link: OpenThreadQuestion) => {
    if (!context) return;
    const isCurrent = begin();
    const from = origin();
    setContextDetail(from);
    const question = await context.openQuestion(link);
    if (isCurrent()) setContextDetail({ ...from, question: question ?? undefined, failed: !question });
  };
  // Design covers this tab. On return wait for fresh authorization and the exact original manifest.
  const restore = React.useContext(ReviewReturn);
  useEffect(() => {
    if (!restore?.current || !context?.questionsReady) return;
    const link = restore.current;
    restore.current = undefined;
    if (link.threadId === status.scope.threadId && context.questions.some(q => sameThreadQuestion(q, link))) void openQuestion(link);
  }, [restore, status.scope, context?.questionsReady]);

  const openReview = async (link: ReviewLink) => {
    if (!context) return;
    const isCurrent = begin();
    const from = origin();
    setContextDetail({ ...from, link });
    const review = await context.openReview(link);
    if (isCurrent()) setContextDetail({ ...from, link, review: review ?? undefined, failed: !review });
  };

  const sourceOverlay = !!source && !source.jumping;
  const overlay = sourceOverlay || !!contextual;
  const hideConversation = tab !== 'Thread' || overlay;
  const header = <>{titleHeader}{source?.jumping && tab === 'Thread'
    ? <Back tab={source.tab} onPress={backFromSource} /> : <ThreadStatusTabs tab={tab} onTab={changeTab} />}</>;
  const panel = (value: DetailTab, children: React.ReactNode) => {
    const hidden = tab !== value || overlay;
    return <View style={[StyleSheet.absoluteFill, { backgroundColor: p.ink }, hidden && styles.hidden]}
      pointerEvents={hidden ? 'none' : 'auto'} accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}>
      {header}
      {children}
    </View>;
  };
  const {questions, threadDeck} = useChatQuestions(context?.questions);
  const question = contextual?.question;
  const questionCurrent = question && !contextual?.failed && context?.questions.some(item => sameThreadQuestion(item, question));
  useEffect(() => {
    if (contextual && question && !questionCurrent && !contextual.failed) setContextDetail({...contextual, failed:true});
  }, [contextual, question, questionCurrent]);
  const reviewAvailable = contextual?.review && contextual.link && context?.reviews.some(link =>
    link.questionId === contextual.link?.questionId && link.revisionId === contextual.link?.revisionId && link.projectId === contextual.link?.projectId);
  return <View style={styles.screen}>
    <View style={[styles.screen, hideConversation && styles.hidden]} pointerEvents={hideConversation ? 'none' : 'auto'}
      accessibilityElementsHidden={hideConversation} importantForAccessibility={hideConversation ? 'no-hide-descendants' : 'auto'}>
      <ThreadQuestions.Provider value={hideConversation ? null : threadDeck}>
        {conversation(header, navigation, !hideConversation)}
      </ThreadQuestions.Provider>
    </View>
    {panel('Status', <ThreadStatusView status={status} waiting={waiting || !!context?.questions.length} context={context && {...context, questions}} position={statusPosition} onQuestion={openQuestion}
      onReview={openReview} onDecisions={() => changeTab('Event log', true)} onSource={readSource ? openSource : undefined} />)}
    {panel('Event log', <ThreadEventLog status={status} milestones={milestones} context={context} position={logPosition} onReview={openReview}
      decisions={decisions} onFilter={value => changeTab('Event log', value)} onSource={readSource ? openSource : undefined} />)}
    {sourceOverlay && <View testID="thread-status-source-reader" style={[StyleSheet.absoluteFill, { backgroundColor: p.ink }]} accessibilityViewIsModal>
      {titleHeader}
      <Back tab={source.tab} onPress={backFromSource} />
      {source.row === undefined ? <ActivityIndicator accessibilityLabel="Loading source" />
        : source.row === null ? <Text accessibilityRole="alert" style={[styles.unavailable, { color: p.text }]}>Source unavailable</Text>
        : <Chat source={{ readOnly: true, sourceDetail: true, messages: [],
            pages: [{ type: 'thread_ledger.timeline.ok', entries: [source.row], next_key: null }] }}
            actions={{}} extras={{chrome}} />}
    </View>}
    {contextual && <View style={[StyleSheet.absoluteFill, { backgroundColor: p.ink }]} accessibilityViewIsModal>
      {question && questionCurrent ? <ChatQuestion link={question} onClose={closeContext} /> : <>
        {titleHeader}
        <Back tab={contextual.tab} onPress={closeContext} />
        {contextual.failed || question || contextual.review && !reviewAvailable
          ? <Text accessibilityRole="alert" style={[styles.unavailable, { color: p.text }]}>{question ? 'Question unavailable' : 'Source unavailable'}</Text>
          : contextual.review ? <RetainedDesignReview review={contextual.review} onFailure={() => {
            if (contextual.link) void context?.refuseReview(contextual.link);
            setContextDetail(previous => previous === contextual ? { ...contextual, review: undefined, failed: true } : previous);
          }} /> : <ActivityIndicator accessibilityLabel="Loading source" />}
      </>}
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  hidden: { opacity: 0 },
  back: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center' },
  unavailable: { padding: 16 },
});
