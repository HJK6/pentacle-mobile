import React, { useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useActiveTheme } from '../../../constants/themes';
import { Fonts } from '../../../constants/Colors';
import { milestoneEvents, type ReviewLink, type RetainedReview, type OpenThreadQuestion } from '../../services/threadStatusContext';
import type { StatusPanelPosition } from './useStatusPanelPosition';
import type { ThreadMilestones } from './useThreadMilestones';
import type { ThreadStatusContext } from './useThreadStatusContext';
import type { StatusEvent, StatusSource } from '../../services/threadStatus';
import type { ThreadStatusController } from './useThreadStatus';

export type DetailTab = 'Thread' | 'Status' | 'Event log';
const TABS: DetailTab[] = ['Thread', 'Status', 'Event log'];

export function ThreadStatusTabs({ tab, onTab }: { tab: DetailTab; onTab: (tab: DetailTab) => void }) {
  const { palette: p } = useActiveTheme();
  return <View accessibilityRole="tablist" style={[styles.tabs, { borderBottomColor: p.line }]}>
    {TABS.map(value => <Pressable key={value} testID={`thread-detail-tab-${value.toLowerCase().replace(' ', '-')}`} accessibilityRole="tab" accessibilityState={{ selected: tab === value }} onPress={() => onTab(value)}
      style={[styles.tab, { borderBottomColor: tab === value ? p.green : 'transparent' }]}>
      <Text style={[styles.tabText, { color: tab === value ? p.green : p.muted }]}>{value}</Text>
    </Pressable>)}
  </View>;
}

function day(value: string) {
  const date = new Date(value);
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric',
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}
function time(value: string) {
  return new Date(value).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function Link({ label, onPress, accessibilityLabel }: { label: string; onPress: () => void; accessibilityLabel?: string }) {
  const { palette: p } = useActiveTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} onPress={onPress} style={styles.link}>
    <Text style={[styles.linkText, { color: p.green }]}>{label} ›</Text>
  </Pressable>;
}

function RecordRow({ entry, history = false, inlineReason = false, onSource }: { entry: StatusEvent; history?: boolean; inlineReason?: boolean; onSource?: (source: StatusSource) => void }) {
  const { palette: p } = useActiveTheme();
  const [expanded, setExpanded] = useState(false);
  const decision = entry.kind === 'decision';
  const title = decision ? entry.choice : entry.kind === 'progress' ? entry.outcome ?? entry.result : entry.text;
  const inactive = decision && !entry.active;
  const label = decision ? 'Decision' : entry.kind === 'check' ? (entry.state === 'met' ? 'Criterion met' : 'Criterion open') : entry.kind === 'objective' ? 'Objective' : 'Progress';
  const body = <>
    {!history && decision && <Text style={[styles.small, { color: p.muted }]}>{day(entry.saved_at)}</Text>}
    {history && <Text style={[styles.small, { color: p.muted }]}>{time(entry.saved_at)} · {label}{inactive ? ' · Superseded' : ''}</Text>}
    <Text style={[styles.body, { color: inactive ? p.muted : p.text }, inactive && { textDecorationLine: 'line-through' }]}>{title}</Text>
    {entry.kind === 'progress' && entry.next && <Text style={[styles.body, { color: p.dim }]}>Next {entry.next} · {entry.owner}</Text>}
  </>;
  return <View style={[styles.record, { borderBottomColor: p.rowLine }]}>
    <View style={styles.recordLine}>
      {entry.source && onSource ? <Pressable accessibilityRole="button" testID={`thread-status-source-${entry.sequence}`} accessibilityLabel={`Source: ${title}`}
        onPress={() => onSource(entry.source!)} style={styles.recordTarget}>
        <View style={styles.recordCopy}>{body}</View><Text style={[styles.chevron, { color: p.muted }]}>›</Text>
      </Pressable> : <View style={styles.recordCopy}>{body}</View>}
      {decision && entry.reason && !inlineReason && <Pressable accessibilityRole="button" testID={`thread-status-reason-${entry.sequence}`} accessibilityLabel={expanded ? 'Hide reason' : 'Show reason'}
        accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={styles.reasonTarget}>
        <Text style={[styles.chevron, { color: p.green }]}>{expanded ? '⌃' : '⌄'}</Text>
      </Pressable>}
    </View>
    {decision && (inlineReason || expanded) && entry.reason && <Text style={[styles.body, { color: p.dim }]}>{entry.reason}</Text>}
  </View>;
}

function Section({ title, action }: { title: string; action?: React.ReactNode }) {
  const { palette: p } = useActiveTheme();
  return <View style={styles.section}><Text accessibilityRole="header" style={[styles.heading, { color: p.text }]}>{title}</Text>{action}</View>;
}

export function ThreadStatusView({ status, waiting, context, position, onDecisions, onSource, onQuestion, onReview }: {
  status: ThreadStatusController; waiting?: boolean; context?: ThreadStatusContext; position: StatusPanelPosition;
  onDecisions: () => void; onSource?: (source: StatusSource) => void;
  onQuestion?: (link: OpenThreadQuestion) => void; onReview?: (link: ReviewLink) => void;
}) {
  const { palette: p } = useActiveTheme();
  const current = status.current?.current;
  const freshness = status.current?.freshness;
  const progress = current?.progress;
  const review = context?.reviews[0];
  const attention = (waiting || !!context?.questions.length) ? <View style={[styles.attention, { borderTopColor: p.amber }]}>
    <Text style={[styles.heading, { color: p.amber }]}>Needs you</Text>
    {context?.questions.map(question => onQuestion && <Link key={question.questionId} label={question.title} onPress={() => onQuestion(question)} />)}
  </View> : null;
  const hasDecisions = !!current && (current.decisions.length > 0 || !!freshness?.last_visible_save_at);
  position.retain([
    ...(current ? ['objective'] : []), ...(progress ? ['result'] : attention ? ['attention'] : []),
    ...(current?.checks.map(check => `check-${check.check_id}`) ?? []),
    ...(current?.decisions.map(entry => `decision-${entry.sequence}`) ?? []),
    ...(review ? ['design'] : []), ...(freshness?.last_visible_save_at && freshness.operator_messages_since_save !== 0 ? ['freshness'] : []),
  ]);
  return <ScrollView testID="thread-status-scroll" ref={position.scrollRef} onLayout={position.onLayout} onScroll={position.onScroll} scrollEventThrottle={16}
    contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    {status.unavailable || !status.scope.threadId
      ? <><Text accessibilityRole="alert" style={[styles.heading, { color: p.muted }]}>Status unavailable</Text>{status.scope.threadId && <Link label="Retry" onPress={() => void status.read()} />}</>
      : !current ? <ActivityIndicator accessibilityLabel="Loading status" /> : <>
        <View onLayout={position.layout('objective')}>
          <View style={styles.section}>
            {current.objective && <Text style={[styles.small, { color: p.muted }]}>OBJECTIVE</Text>}
            {freshness?.last_visible_save_at && <Text style={[styles.small, { color: p.muted }]}>Updated {day(freshness.last_visible_save_at)} · {time(freshness.last_visible_save_at)}</Text>}
          </View>
          {current.objective ? onSource ? <Pressable accessibilityRole="button" testID="thread-status-objective-source" accessibilityLabel="Objective source"
            onPress={() => onSource(current.objective!.source)} style={styles.recordTarget}>
            <Text style={[styles.objective, styles.recordCopy, { color: p.text }]}>{current.objective.text}</Text>
            <Text style={[styles.chevron, { color: p.muted }]}>›</Text>
          </Pressable> : <Text style={[styles.objective, { color: p.text }]}>{current.objective.text}</Text>
            : freshness?.objective_present === false ? (!freshness.last_visible_save_at && <Text style={[styles.body, { color: p.muted }]}>No status yet</Text>)
              : <Text style={[styles.body, { color: p.muted }]}>Objective unavailable</Text>}
        </View>
        {progress && <View onLayout={position.layout('result')} style={[styles.result, { borderColor: p.line, backgroundColor: p.panel }]}>
          <Text style={[styles.heading, { color: p.text }]}>{progress.outcome ?? progress.result}</Text>
          {progress.next && <Text style={[styles.body, { color: p.dim }]}><Text style={{ color: p.green }}>Next </Text>{progress.next}</Text>}
          {progress.owner && <Text style={[styles.small, { color: p.muted }]}>Owner · {progress.owner}</Text>}
          {freshness?.progress_at && freshness.progress_at !== freshness.last_visible_save_at && <Text style={[styles.small, { color: p.muted }]}>{day(freshness.progress_at)} · {time(freshness.progress_at)}</Text>}
          {attention}
        </View>}
      </>}
    {!progress && attention && <View onLayout={position.layout('attention')} style={[styles.result, { borderColor: p.amber, backgroundColor: p.amberWash }]}>{attention}</View>}
    {!!current?.checks.length && <Section title="Success criteria" />}
    {current?.checks.map(check => <View key={check.check_id} onLayout={position.layout(`check-${check.check_id}`)}>
      {onSource ? <Pressable accessibilityRole="button" accessibilityLabel={`Criterion source: ${check.text}`}
        onPress={() => onSource(check.source)} style={styles.recordTarget}>
        <Text style={[styles.body, styles.recordCopy, { color: p.text }]}><Text style={{ color: check.state === 'met' ? p.green : p.muted }}>{check.state === 'met' ? '✓ Met' : '○ Open'}  </Text>{check.text}</Text>
        <Text style={[styles.chevron, { color: p.muted }]}>›</Text>
      </Pressable> : <Text style={[styles.body, { color: p.text }]}>{check.state === 'met' ? '✓ Met' : '○ Open'}  {check.text}</Text>}
    </View>)}
    {hasDecisions && <Section title="Recent decisions" action={<Link label="All decisions" onPress={onDecisions} />} />}
    {current?.decisions.map(entry => <View key={entry.sequence} onLayout={position.layout(`decision-${entry.sequence}`)}>
      <RecordRow entry={entry} onSource={onSource} />
    </View>)}
    {review && onReview && <View onLayout={position.layout('design')}>
      <Section title="Accepted design" />
      <Text style={[styles.small, { color: p.muted }]}>{day(review.happenedAt)}</Text>
      <Link label={review.title || "View approved design"} accessibilityLabel="View approved design" onPress={() => onReview(review)} />
    </View>}
    {freshness?.last_visible_save_at && freshness.operator_messages_since_save !== 0 && <Text onLayout={position.layout('freshness')} style={[styles.small, { color: (freshness.operator_messages_since_save ?? 0) >= 3 ? p.amber : p.muted, marginTop: 12 }]}>
      {freshness.operator_messages_since_save === null ? 'Message count unknown' : freshness.operator_messages_since_save > 0
        ? `${freshness.operator_messages_since_save} ${freshness.operator_messages_since_save === 1 ? 'message' : 'messages'} from you since this update${freshness.operator_messages_since_save >= 3 ? ' · May be behind' : ''}` : ''}
    </Text>}
  </ScrollView>;
}

export function ThreadEventLog({ status, milestones, context, position, decisions, onFilter, onSource, onReview }: {
  status: ThreadStatusController; milestones?: ThreadMilestones; context?: ThreadStatusContext; position: StatusPanelPosition; decisions: boolean;
  onFilter: (value: boolean) => void; onSource?: (source: StatusSource) => void; onReview?: (link: ReviewLink) => void;
}) {
  const { palette: p } = useActiveTheme();
  const feed = decisions ? status.decisions : status.all;
  const authored = (feed?.events ?? []).map(entry => ({ id: `status-${entry.sequence}`, at: entry.saved_at, event: entry }));
  const activity = decisions ? [] : milestoneEvents(milestones?.entries ?? [], status.scope.threadId)
    .map(entry => ({ id: entry.id, at: entry.happenedAt, milestone: entry }));
  const rows = [...authored, ...activity].sort((a, b) =>
    Date.parse(b.at) - Date.parse(a.at) || b.at.localeCompare(a.at)
    || ('event' in a && 'event' in b ? b.event.sequence - a.event.sequence : a.id.localeCompare(b.id)));
  let previousDay = '';
  const incomplete = feed?.next != null || (!decisions && !!milestones && (milestones.next !== null || milestones.failed));
  position.retain(rows.map(row => row.id));
  return <ScrollView testID="thread-event-log-scroll" ref={position.scrollRef} onLayout={position.onLayout} onScroll={position.onScroll} scrollEventThrottle={16} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Section title={decisions ? 'Decisions' : 'Event log'} action={<Link label={decisions ? 'All events' : 'Decisions only'} onPress={() => onFilter(!decisions)} />} />
    {feed?.error || status.unavailable || !status.scope.threadId ? <><Text accessibilityRole="alert" style={[styles.body, { color: p.muted }]}>Status unavailable</Text>{status.scope.threadId && <Link label="Retry" onPress={() => void status.read(decisions)} />}</>
      : !feed ? <ActivityIndicator accessibilityLabel="Loading events" /> : null}
    {feed && !feed.error && !status.unavailable && !rows.length && (decisions || milestones?.next === null)
      && <Text style={[styles.body, { color: p.muted }]}>No events yet</Text>}
    {rows.map(row => {
      const group = day(row.at);
      const newDay = group !== previousDay;
      previousDay = group;
      const review = 'milestone' in row ? context?.reviews.find(link => link.questionId === row.milestone.reviewQuestionId) : undefined;
      return <View key={row.id} onLayout={position.layout(row.id)}>
        {newDay && <Text style={[styles.small, styles.day, { color: p.muted }]}>{group}</Text>}
        {'event' in row ? <RecordRow entry={row.event} history inlineReason={decisions} onSource={onSource} /> : <View style={[styles.record, { borderBottomColor: p.rowLine }]}>
          <Text style={[styles.small, { color: p.muted }]}>{time(row.at)} · {row.milestone.label}</Text>
          {!!row.milestone.text && <Text style={[styles.body, { color: p.text }]}>{row.milestone.text}</Text>}
          {review && onReview && <Link label={review.title || "View approved design"} accessibilityLabel="View approved design" onPress={() => onReview(review)} />}
        </View>}
      </View>;
    })}
    {!decisions && milestones && milestones.next === undefined && !milestones.failed && <ActivityIndicator accessibilityLabel="Loading thread activity" />}
    {!decisions && milestones?.failed && <Text accessibilityRole="alert" style={[styles.small, { color: p.muted }]}>Thread activity unavailable</Text>}
    {incomplete && <Text style={[styles.small, { color: p.muted }]}>Partial history</Text>}
    {feed?.next != null && <Link label="More" accessibilityLabel="More status events" onPress={() => void status.read(decisions, feed.next!)} />}
    {!decisions && milestones?.next != null && <Link label="More" accessibilityLabel="More thread activity" onPress={() => milestones.read(milestones.next!)} />}
    {!decisions && milestones?.failed && <Link label="Retry thread activity" onPress={() => milestones.read()} />}
  </ScrollView>;
}

export function RetainedDesignReview({ review, onFailure }: { review: RetainedReview; onFailure: () => void }) {
  const { palette: p } = useActiveTheme();
  const [loaded, setLoaded] = useState<string[]>([]);
  const ready = review.screens.every(screen => loaded.includes(screen.id));
  return <View style={{ flex: 1 }}>
    {!ready && <ActivityIndicator accessibilityLabel="Loading approved design" />}
    <ScrollView contentContainerStyle={styles.content} style={{ opacity: ready ? 1 : 0 }}
      accessibilityElementsHidden={!ready} importantForAccessibility={ready ? 'auto' : 'no-hide-descendants'}>
      <Section title={review.title} />
      {review.screens.map(screen => <View key={screen.id} style={{ gap: 6, marginVertical: 8 }}>
        <Text style={[styles.heading, { color: p.text }]}>{screen.title}</Text>
        <Image source={{ uri: screen.uri, cache: 'reload' }} accessibilityLabel={screen.title} resizeMode="contain"
          style={{ width: '100%', aspectRatio: screen.aspect }} onError={onFailure}
          onLoad={() => setLoaded(previous => previous.includes(screen.id) ? previous : [...previous, screen.id])} />
      </View>)}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  tab: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderBottomWidth: 2 },
  tabText: { fontFamily: Fonts.rajdhani.bold, fontSize: 17 },
  content: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 24, gap: 6 },
  section: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  objective: { fontSize: 23, fontFamily: Fonts.rajdhani.bold, lineHeight: 28 },
  heading: { fontSize: 18, fontFamily: Fonts.rajdhani.bold },
  body: { fontSize: 16, fontFamily: Fonts.rajdhani.medium, lineHeight: 21 },
  small: { fontSize: 11, fontFamily: Fonts.jetBrainsMono.medium },
  result: { padding: 13, borderWidth: 1, borderRadius: 5, marginVertical: 6, gap: 5 },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', paddingRight: 8 },
  linkText: { fontSize: 15, fontFamily: Fonts.rajdhani.bold },
  record: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 6, gap: 4 },
  recordLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  recordCopy: { flex: 1, gap: 3 },
  recordTarget: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  reasonTarget: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  chevron: { fontSize: 20, fontFamily: Fonts.rajdhani.bold },
  attention: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, marginTop: 6, gap: 4 },
  day: { marginTop: 13 },
});
