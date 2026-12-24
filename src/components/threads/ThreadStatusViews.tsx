import React, { useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useActiveTheme } from '../../../constants/themes';
import { Fonts } from '../../../constants/Colors';
import Starfield from '../Starfield';
import { ObjectiveMark } from './ObjectiveMark';
import { threadFactLabel } from 'pentacle-chat-core';
import { milestoneEvents, type ReviewLink, type RetainedReview, type OpenThreadQuestion, type MilestoneEvent } from '../../services/threadStatusContext';
import type { StatusPanelPosition } from './useStatusPanelPosition';
import type { ThreadMilestones } from './useThreadMilestones';
import type { ThreadStatusContext } from './useThreadStatusContext';
import type { StatusEvent, StatusSource } from '../../services/threadStatus';
import type { ThreadStatusController } from './useThreadStatus';

function day(value: string) {
  const date = new Date(value);
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric',
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}
function time(value: string) {
  return new Date(value).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function Link({ label, onPress, accessibilityLabel, testID }: { label: string; onPress: () => void; accessibilityLabel?: string; testID?: string }) {
  const { palette: p } = useActiveTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} testID={testID} onPress={onPress} style={styles.link}>
    <Text style={[styles.linkText, { color: p.green }]}>{label} ›</Text>
  </Pressable>;
}

function Section({ title, action, topSpacing = 14, literal }: { literal?: boolean; title: string; action?: React.ReactNode; topSpacing?: number }) {
  const { palette: p, name } = useActiveTheme();
  return <View style={[styles.section, { marginTop: topSpacing }]}><Text accessibilityRole="header" style={[styles.heading, { color: p.muted }, name === 'cosmic' && styles.cosmicLabel, !literal && name === 'cosmic' && styles.capitals]}>{title}</Text>{action}</View>;
}

function Ring({ met, total, mark }: { met: number; total: number; mark: React.ReactNode }) {
  const { palette: p, name } = useActiveTheme();
  const cosmic = name === 'cosmic';
  const perimeter = 2 * Math.PI * 28;
  return <View style={styles.ring} testID="thread-status-ring" accessibilityRole="image"
    accessibilityLabel={total ? `${met} of ${total} success criteria met` : 'Success criteria unavailable'}>
    <Svg width={66} height={66} viewBox="0 0 66 66" accessible={false} style={StyleSheet.absoluteFill}>
      <Circle cx={33} cy={33} r={28} stroke={p.lineStrong} strokeWidth={1} fill="none" />
      {cosmic && <>
        <Circle cx={33} cy={33} r={21} stroke={p.line} strokeDasharray="2 3" fill="none" />
        {Array.from({ length: 12 }, (_, index) => {
          const angle = index * Math.PI / 6;
          return <Line key={index} x1={33 + 25 * Math.sin(angle)} y1={33 - 25 * Math.cos(angle)}
            x2={33 + 29 * Math.sin(angle)} y2={33 - 29 * Math.cos(angle)} stroke={p.lineStrong} strokeWidth={1} />;
        })}
      </>}
      {total > 0 && met > 0 && <Circle cx={33} cy={33} r={28} stroke={p.green} strokeWidth={2.5} fill="none"
        strokeLinecap="round" strokeDasharray={`${perimeter * met / total} ${perimeter}`} rotation={-90} origin="33, 33" />}
    </Svg>
    {mark}
  </View>;
}

function CutFill({ color }: { color: string }) {
  const { name } = useActiveTheme();
  if (name !== 'cosmic') return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: color, borderRadius: 6 }]} />;
  return <Svg pointerEvents="none" viewBox="0 0 100 100" preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
    <Path d="M3 0 H100 V84 L97 100 H0 V16 Z" fill={color} />
  </Svg>;
}

function Marker({ strong, inactive, attention }: { strong?: boolean; inactive?: boolean; attention?: boolean }) {
  const { palette: p, name } = useActiveTheme();
  const color = attention ? p.amber : strong && !inactive ? p.green : p.muted;
  return <View style={styles.marker} accessible={false}>
    {strong && !inactive && name === 'cosmic' ? <Svg width={18} height={18} viewBox="0 0 18 18"><Path d="M9 1 L10.6 7.4 L17 9 L10.6 10.6 L9 17 L7.4 10.6 L1 9 L7.4 7.4 Z" fill={color} /></Svg>
      : <View style={[styles.dot, strong && styles.largeDot, inactive ? { borderColor: color, borderWidth: 1 } : { backgroundColor: color }]} />}
  </View>;
}

/** One saved fact, in the Event log and, with `line`, as a line in the chat. */
export function RecordRow({ entry, color, onSource, line }: { entry: StatusEvent; color: string; onSource?: (source: StatusSource) => void;
  line?: { words: string; hold: (change: () => void) => void } }) {
  const { palette: p } = useActiveTheme();
  const [expanded, setExpanded] = useState(false);
  const decision = entry.kind === 'decision';
  const inactive = decision && !entry.active;
  const title = decision ? entry.choice : entry.kind === 'progress' ? entry.outcome ?? entry.result : entry.text;
  const label = threadFactLabel(entry) ?? (entry.kind === 'check' ? (entry.state === 'met' ? 'Criterion met' : 'Criterion open') : 'Status updated');
  // In the chat every kind has one form; in the log only an active decision stands out.
  const strong = !inactive && (decision || !!line);
  // A chat line shows the point number where the log row has the clock time.
  const aside = !line ? time(entry.saved_at) : decision ? `P${entry.sequence}` : '';
  const copy = <>
    <Text style={[styles.logLabel, { color: p.muted }]}>{label}</Text>
    <View style={styles.logTitleLine}>
      <Text numberOfLines={expanded ? undefined : 1} style={[styles.logTitle, { color: strong ? p.text : p.dim },
        strong && styles.emphasis, inactive && { textDecorationLine: 'line-through', color: p.muted }]}>{title}</Text>
      <Text style={[styles.small, { color: p.muted }]}>{aside}</Text>
    </View>
  </>;
  return <View style={styles.logRow}>
    {decision && expanded && <CutFill color={p.greenWash} />}
    {entry.kind === 'objective' ? <View style={styles.marker} accessible={false}><ObjectiveMark color={color} /></View>
      : <Marker strong={decision} inactive={inactive} />}
    <View style={styles.logCopy}>
      {line ? line.words ? <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${title}`} testID={`thread-event-toggle-${entry.sequence}`}
          accessibilityState={{ expanded }} onPress={() => line.hold(() => setExpanded(value => !value))} style={styles.rowTarget}>{copy}</Pressable> : copy
        : decision ? <Pressable accessibilityRole="button" accessibilityLabel={`Decision: ${title}`} testID={`thread-status-reason-${entry.sequence}`}
        accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)} style={styles.rowTarget}>{copy}</Pressable>
        : entry.source && onSource ? <Pressable accessibilityRole="button" accessibilityLabel={`Source: ${title}`} testID={`thread-status-source-${entry.sequence}`}
          onPress={() => onSource(entry.source!)} style={styles.rowTarget}>{copy}</Pressable> : copy}
      {line && expanded && !!line.words && <View style={[styles.words, { backgroundColor: p.panelAlt }]}>
        <Text style={[styles.body, { color: p.text }]}>{line.words}</Text>
      </View>}
      {!line && decision && expanded && <>
        {!!entry.reason && <Text style={[styles.body, { color: p.dim }]}>{entry.reason}</Text>}
        {entry.source && onSource && <Link label="Show in thread" accessibilityLabel={`Show in thread: ${title}`} testID={`thread-status-source-${entry.sequence}`} onPress={() => onSource(entry.source)} />}
      </>}
    </View>
  </View>;
}

function MilestoneRow({ entry, context, onQuestion, onReview }: { entry: MilestoneEvent; context?: ThreadStatusContext;
  onQuestion?: (question: OpenThreadQuestion) => void; onReview?: (review: ReviewLink) => void }) {
  const { palette: p } = useActiveTheme();
  const question = entry.questionId && context?.questions.find(item => item.questionId === entry.questionId);
  const accepted = !!entry.reviewQuestionId && !!entry.reviewRevisionId;
  const review = accepted ? context?.reviews.find(link => link.questionId === entry.reviewQuestionId
    && link.revisionId === entry.reviewRevisionId && link.happenedAt === entry.happenedAt) : undefined;
  const title = question ? question.title : review?.title || entry.text || entry.label;
  const copy = <>
    {title !== entry.label && <Text style={[styles.logLabel, { color: p.muted }]}>{question ? 'Open question' : entry.label}</Text>}
    <View style={styles.logTitleLine}>
      <Text numberOfLines={1} style={[styles.logTitle, { color: question || accepted ? p.text : p.dim }, (question || accepted) && styles.emphasis]}>{title}</Text>
      <Text style={[styles.small, { color: p.muted }]}>{time(entry.happenedAt)}</Text>
    </View>
  </>;
  return <View style={styles.logRow}>
    <Marker strong={!!question || accepted} attention={!!question} />
    <View style={styles.logCopy}>
      {question && onQuestion ? <Pressable accessibilityRole="button" accessibilityLabel={`Open question: ${question.title}`} style={styles.rowTarget} onPress={() => onQuestion(question)}>{copy}</Pressable>
        : review && onReview ? <Pressable accessibilityRole="button" accessibilityLabel={`View approved design: ${title}`} style={styles.rowTarget} onPress={() => onReview(review)}>{copy}</Pressable> : copy}
    </View>
  </View>;
}

export function ThreadStatusView({ status, context, position, milestones, mark, laneColor, decisions, onFilter, onSource, onQuestion, onReview }: {
  status: ThreadStatusController; waiting?: boolean; context?: ThreadStatusContext; position: StatusPanelPosition; milestones?: ThreadMilestones;
  mark: React.ReactNode; laneColor: string; decisions: boolean; onFilter: (value: boolean) => void;
  onSource?: (source: StatusSource) => void; onQuestion?: (link: OpenThreadQuestion) => void; onReview?: (link: ReviewLink) => void;
}) {
  const { palette: p, name } = useActiveTheme();
  const cosmic = name === 'cosmic';
  const current = status.current?.current;
  const freshness = status.current?.freshness;
  const progress = current?.progress;
  const met = current?.checks.filter(check => check.state === 'met').length ?? 0;
  const total = current?.checks.length ?? 0;
  const questions = context?.questions ?? [];
  const feed = decisions ? status.decisions : status.all;
  const authored = (feed?.events ?? []).filter(entry => !decisions || entry.kind === 'decision')
    .map(entry => ({ id: `status-${entry.sequence}`, at: entry.saved_at, event: entry }));
  const activity = milestoneEvents(milestones?.entries ?? [], status.scope.threadId)
    .filter(entry => !decisions || !!entry.reviewQuestionId && !!entry.reviewRevisionId)
    .map(entry => ({ id: entry.id, at: entry.happenedAt, milestone: entry }));
  const rows = [...authored, ...activity].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.at.localeCompare(a.at)
    || ('event' in a && 'event' in b ? b.event.sequence - a.event.sequence : a.id.localeCompare(b.id)));
  const milestoneIncomplete = !!milestones && (!milestones.supported || milestones.next !== null || milestones.failed);
  const incomplete = feed?.next != null || milestoneIncomplete;
  position.retain([
    ...(current ? ['objective'] : []), ...(progress ? ['result'] : []), ...(questions.length ? ['attention'] : []),
    ...(current?.checks.map(check => `check-${check.check_id}`) ?? []), 'event-log', ...rows.map(row => row.id), 'freshness',
  ]);
  let previousDay = '';
  return <View testID="thread-status-sheet" style={[styles.sheet, { backgroundColor: p.statusSheet }]}>
    {cosmic && <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height={240} style={styles.glow}><Defs><LinearGradient id="status-glow" x1="0" y1="0" x2="0" y2="1">
        <Stop offset="0" stopColor={p.green} stopOpacity={0.06} /><Stop offset="1" stopColor={p.green} stopOpacity={0} />
      </LinearGradient></Defs><Rect x="0" y="0" width="100%" height="100%" fill="url(#status-glow)" /></Svg>
      <Starfield n={30} seed={17} />
    </View>}
    <ScrollView testID="thread-status-scroll" ref={position.scrollRef} onLayout={position.onLayout} onScroll={position.onScroll} scrollEventThrottle={16}
      contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {status.unavailable || !status.scope.threadId ? <><Text accessibilityRole="alert" style={[styles.heading, { color: p.muted }]}>Status unavailable</Text>{status.scope.threadId && <Link label="Retry status" onPress={() => void status.read(decisions)} />}</>
        : !current ? <ActivityIndicator accessibilityLabel="Loading status" /> : <>
          <View onLayout={position.layout('objective')} style={styles.objectiveRow}>
            <Ring met={met} total={total} mark={mark} />
            <View style={styles.objectiveCopy}>
              <Section title="Objective" topSpacing={0} />
              {current.objective ? onSource ? <Pressable accessibilityRole="button" testID="thread-status-objective-source" accessibilityLabel="Objective source"
                onPress={() => onSource(current.objective!.source)}><Text style={[styles.objective, { color: p.text }]}>{current.objective.text}</Text></Pressable>
                : <Text style={[styles.objective, { color: p.text }]}>{current.objective.text}</Text>
                : <Text style={[styles.body, { color: p.muted }]}>{freshness?.objective_present === false && !freshness.last_visible_save_at ? 'No status yet' : 'Objective unavailable'}</Text>}
            </View>
          </View>
          {progress && <View onLayout={position.layout('result')} style={styles.progress}>
            <Text style={[styles.progressTitle, { color: p.text }]}>{progress.outcome ?? progress.result}</Text>
            {progress.next && <Text style={[styles.body, { color: p.dim }]}><Text style={[styles.emphasis, { color: p.green }]}>Next </Text>{progress.next}</Text>}
          </View>}
        </>}
      {!!questions.length && <View onLayout={position.layout('attention')} style={styles.attention}>
        <CutFill color={p.amberWash} />
        <Text style={[styles.heading, styles.attentionLabel, cosmic && [styles.cosmicLabel, styles.capitals, styles.attentionCosmicLabel], { color: p.amber }]}>Needs you</Text>
        {questions.map(question => onQuestion && <Pressable key={question.questionId} accessibilityRole="button" accessibilityLabel={question.title} onPress={() => onQuestion(question)} style={styles.attentionTarget}>
          <Text style={[styles.progressTitle, { color: p.text, flex: 1 }]}>{question.title}</Text><Text style={[styles.body, { color: p.amber }]}>›</Text>
        </Pressable>)}
      </View>}
      {total > 0 && <Section title="Success criteria" action={<Text style={[styles.small, { color: p.muted }]}>{met} of {total}</Text>} />}
      {current?.checks.map(check => <View key={check.check_id} onLayout={position.layout(`check-${check.check_id}`)} style={styles.criteriaItem}>
        <Pressable accessibilityRole="button" disabled={!onSource} accessibilityLabel={`Criterion source: ${check.text}`} onPress={() => onSource?.(check.source)} style={styles.criterion}>
          <Text accessibilityLabel={check.state === 'met' ? 'Met' : 'Open'} style={[styles.criterionMark, { color: check.state === 'met' ? p.green : p.muted }]}>{check.state === 'met' ? cosmic ? '✦' : '✓' : cosmic ? '✧' : '○'}</Text>
          <Text style={[styles.body, { color: check.state === 'met' ? p.text : p.dim, flex: 1 }]}>{check.text}</Text>
        </Pressable>
      </View>)}
      <View onLayout={position.layout('event-log')} style={styles.logHeader}>
        <Section title="Event log" topSpacing={0} action={<View style={styles.filters}>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: !decisions }} accessibilityLabel="All events" onPress={() => onFilter(false)} style={styles.filter}><Text style={[styles.filterText, { color: !decisions ? p.text : p.muted }]}>All</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: decisions }} accessibilityLabel="Decisions" onPress={() => onFilter(true)} style={styles.filter}><Text style={[styles.filterText, { color: decisions ? p.text : p.muted }]}>Decisions</Text></Pressable>
        </View>} />
      </View>
      {(feed?.error || status.unavailable) ? <><Text accessibilityRole="alert" style={[styles.body, { color: p.muted }]}>Status history unavailable</Text><Link label="Retry status events" onPress={() => void status.read(decisions)} /></>
        : status.scope.threadId && !feed ? <ActivityIndicator accessibilityLabel="Loading events" /> : null}
      {feed && !feed.error && !status.unavailable && !rows.length && (!milestones || milestones.next === null && !milestones.failed)
        && <Text style={[styles.body, { color: p.muted }]}>No events yet</Text>}
      {rows.map(row => {
        const group = day(row.at);
        const newDay = group !== previousDay;
        previousDay = group;
        return <View key={row.id} onLayout={position.layout(row.id)} style={[styles.logItem, { borderLeftColor: laneColor }]}>
          {newDay && <Text style={[styles.small, styles.day, { color: p.muted }]}>{group}</Text>}
          {'event' in row ? <RecordRow entry={row.event} color={laneColor} onSource={onSource} />
            : <MilestoneRow entry={row.milestone} context={context} onReview={onReview} onQuestion={onQuestion} />}
        </View>;
      })}
      {milestones?.supported && milestones.next === undefined && !milestones.failed && <ActivityIndicator accessibilityLabel="Loading thread activity" />}
      {(milestones?.failed || milestones && !milestones.supported) && <Text accessibilityRole="alert" style={[styles.small, { color: p.muted }]}>Thread activity unavailable</Text>}
      {incomplete && <Text style={[styles.small, { color: p.muted }]}>Partial history</Text>}
      {feed?.next != null && <Link label="More" accessibilityLabel="More status events" onPress={() => void status.read(decisions, feed.next!)} />}
      {milestones?.next != null && <Link label="More" accessibilityLabel="More thread activity" onPress={() => milestones.read(milestones.next!)} />}
      {milestones?.failed && <Link label="Retry thread activity" onPress={() => milestones.read()} />}
      {freshness && <Text onLayout={position.layout('freshness')} style={[styles.small, styles.freshness, { color: p.muted }]}>
        {freshness.last_visible_save_at ? `Updated ${day(freshness.last_visible_save_at)} · ${time(freshness.last_visible_save_at)}` : 'Update time unavailable'}
        {' · '}{freshness.operator_messages_since_save === null ? 'Message count unknown' : `${freshness.operator_messages_since_save} ${freshness.operator_messages_since_save === 1 ? 'message' : 'messages'} from you since this update${freshness.operator_messages_since_save >= 3 ? ' · May be behind' : ''}`}
      </Text>}
    </ScrollView>
  </View>;
}

export function RetainedDesignReview({ review, onFailure }: { review: RetainedReview; onFailure: () => void }) {
  const { palette: p } = useActiveTheme();
  const [loaded, setLoaded] = useState<string[]>([]);
  const ready = review.screens.every(screen => loaded.includes(screen.id));
  return <View style={{ flex: 1 }}>
    {!ready && <ActivityIndicator accessibilityLabel="Loading approved design" />}
    <ScrollView contentContainerStyle={styles.content} style={{ opacity: ready ? 1 : 0 }}
      accessibilityElementsHidden={!ready} importantForAccessibility={ready ? 'auto' : 'no-hide-descendants'}>
      <Section literal title={review.title} />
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
  sheet: { flex: 1 }, glow: { position: 'absolute', top: 0, left: 0 },
  content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24, gap: 7 },
  section: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 },
  ring: { width: 66, height: 66, alignItems: 'center', justifyContent: 'center' },
  objectiveRow: { flexDirection: 'row', alignItems: 'center', gap: 12 }, objectiveCopy: { flex: 1, minWidth: 0 },
  objective: { fontSize: 24, fontFamily: Fonts.rajdhani.bold, lineHeight: 27 },
  capitals: { textTransform: 'uppercase' },
  heading: { fontSize: 14, fontFamily: Fonts.rajdhani.bold }, cosmicLabel: { fontFamily: Fonts.cinzel.medium, fontSize: 12, letterSpacing: 1.2 },
  progress: { marginTop: 14, gap: 4 }, progressTitle: { fontSize: 19, fontFamily: Fonts.rajdhani.bold, lineHeight: 23 },
  body: { fontSize: 17, fontFamily: Fonts.rajdhani.medium, lineHeight: 21 }, emphasis: { fontFamily: Fonts.rajdhani.bold },
  small: { fontSize: 11, fontFamily: Fonts.jetBrainsMono.medium },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', paddingRight: 8 },
  linkText: { fontSize: 15, fontFamily: Fonts.rajdhani.bold },
  attention: { position: 'relative', paddingHorizontal: 14, paddingTop: 6, marginTop: 12, marginBottom: 5 },
  attentionLabel: { lineHeight: 16 }, attentionCosmicLabel: { lineHeight: 14 },
  attentionTarget: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 7 },
  // These rows are still direct scroller children for tap-time layout capture.
  // Cancel only the scroller's inter-child gap, retaining a full 44dp touch target.
  criteriaItem: { marginTop: -7 },
  criterion: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 9 }, criterionMark: { fontSize: 23, width: 21 },
  logHeader: { marginTop: -7 },
  filters: { flexDirection: 'row', alignItems: 'center', gap: 12 }, filter: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 }, filterText: { fontFamily: Fonts.rajdhani.bold, fontSize: 16 },
  logItem: { borderLeftWidth: StyleSheet.hairlineWidth, marginLeft: 10, marginTop: -4 }, logRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 2, gap: 8 },
  marker: { marginLeft: -10, width: 20, minHeight: 30, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 5, height: 5, borderRadius: 3 }, largeDot: { width: 10, height: 10, borderRadius: 5 },
  logCopy: { flex: 1, minWidth: 0, paddingRight: 3, gap: 4 }, logLabel: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.6 },
  logTitleLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 }, logTitle: { flex: 1, minWidth: 0, fontFamily: Fonts.rajdhani.medium, fontSize: 17 },
  words: { paddingHorizontal: 10, paddingVertical: 8 },
  rowTarget: { minHeight: 44, justifyContent: 'center', gap: 2 }, day: { marginLeft: 21, marginTop: 6, marginBottom: 4 }, freshness: { marginTop: 15 },
});
