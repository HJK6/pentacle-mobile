import React, { useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useActiveTheme } from '../../../constants/themes';
import { Fonts } from '../../../constants/Colors';
import Starfield from '../Starfield';
import { ObjectiveMark, ScopeMark } from './ObjectiveMark';
import { threadFactLabel } from 'pentacle-chat-core';
import { milestoneEvents, type ReviewLink, type RetainedReview, type OpenThreadQuestion, type MilestoneEvent } from '../../services/threadStatusContext';
import type { StatusPanelPosition } from './useStatusPanelPosition';
import type { ThreadMilestones } from './useThreadMilestones';
import type { ThreadStatusContext } from './useThreadStatusContext';
import type { StatusEvent, StatusSource } from '../../services/threadStatus';
import type { SavedLine } from '../../services/savedParts';
import { sourceIdentity } from './threadSourceNavigation';
import type { ThreadStatusController } from './useThreadStatus';

function day(value: string) {
  const date = new Date(value);
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric',
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}
function time(value: string) {
  return new Date(value).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function Link({ label, onPress, accessibilityLabel, testID }: { label: string; onPress: () => void; accessibilityLabel?: string; testID?: string }) {
  const { palette: p } = useActiveTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} testID={testID} onPress={onPress} style={styles.link}>
    <Text style={[styles.label, styles.emphasis, { color: p.green }]}>{label} ›</Text>
  </Pressable>;
}

function Section({ title, action, topSpacing = 20 }: { title: string; action?: React.ReactNode; topSpacing?: number }) {
  const { palette: p } = useActiveTheme();
  return <View style={[styles.section, { marginTop: topSpacing }]}><Text accessibilityRole="header" style={[styles.label, { color: p.muted }]}>{title}</Text>{action}</View>;
}

const STAR = 'M9 1 L10.6 7.4 L17 9 L10.6 10.6 L9 17 L7.4 10.6 L1 9 L7.4 7.4 Z';

function CriterionMark({ met }: { met: boolean }) {
  const { palette: p, name } = useActiveTheme();
  const cosmic = name === 'cosmic';
  const color = met ? p.green : p.muted;
  return <View accessible accessibilityLabel={met ? 'Met' : 'Open'}><Svg width={19} height={19} viewBox="0 0 18 18" fill="none">
    {cosmic ? <Path d={STAR} fill={met ? color : 'none'} stroke={met ? 'none' : color} strokeWidth={1.2} strokeLinejoin="round" />
      : <Path d={met ? 'M3 9.5l4 4 8-9' : 'M2.5 9a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0'} stroke={color} strokeWidth={met ? 2 : 1.4} strokeLinecap="round" strokeLinejoin="round" />}
  </Svg></View>;
}

function CutFill({ color }: { color: string }) {
  const { name } = useActiveTheme();
  if (name !== 'cosmic') return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: color, borderRadius: 6 }]} />;
  // An Svg without a size is 100% of its parent less the parent's padding, so a view without padding holds it.
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}>
    <Svg viewBox="0 0 100 100" preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
      <Path d="M3 0 H100 V84 L97 100 H0 V16 Z" fill={color} />
    </Svg>
  </View>;
}

function Marker({ strong, inactive, attention }: { strong?: boolean; inactive?: boolean; attention?: boolean }) {
  const { palette: p, name } = useActiveTheme();
  const color = attention ? p.amber : strong && !inactive ? p.green : p.muted;
  return <View style={styles.marker} accessible={false}>
    {strong && !inactive && name === 'cosmic' ? <Svg width={18} height={18} viewBox="0 0 18 18"><Path d={STAR} fill={color} /></Svg>
      : <View style={[styles.dot, strong && styles.largeDot, inactive ? { borderColor: color, borderWidth: 1 } : { backgroundColor: color }]} />}
  </View>;
}

/** The words of one event, in the log and in the chat: its kind and time on one line, its own title, if it has one, below in full. */
function EventCopy({ label, aside, title, strong, struck, chat }: { chat?: boolean; label: string; aside: string; title?: string; strong: boolean; struck?: boolean }) {
  const { palette: p } = useActiveTheme();
  return <View testID="thread-event-copy" style={styles.eventCopy}>
    <View testID="thread-event-head" style={styles.eventHead}>
      <Text numberOfLines={chat ? 1 : undefined} adjustsFontSizeToFit={chat}
        style={[styles.label, { color: p.muted }, chat && { flexShrink: 1 }]}>{label}</Text>
      {!!aside && <Text style={[styles.clock, { color: p.muted }]}>{aside}</Text>}
    </View>
    {!!title && <Text style={[styles.body, { color: struck ? p.muted : strong ? p.text : p.dim },
      strong && styles.emphasis, struck && styles.struck]}>{title}</Text>}
  </View>;
}

/** What a saved fact shows as a line in the chat. The saved copy of a chat keeps these words and no more of the fact. */
export function factLine(entry: StatusEvent): SavedLine {
  const decision = entry.kind === 'decision';
  const title = decision ? entry.choice : entry.kind === 'progress' ? entry.outcome ?? entry.result : entry.text;
  const label = threadFactLabel(entry) ?? (entry.kind !== 'check' ? 'Status updated' : entry.state === 'met' ? 'Met' : 'Open');
  return { key: String(entry.sequence), kind: entry.kind, label, ...(title && { title }), ...(decision && { aside: `P${entry.sequence}` }),
    ...(entry.kind === 'check' && entry.state === 'met' && { met: true as const }), ...(decision && !entry.active && { inactive: true as const }) };
}

function FactMark({ line, color, chat }: { line: SavedLine; color: string; chat: boolean }) {
  return line.kind === 'objective' ? <View style={styles.marker} accessible={false}><ObjectiveMark color={color} /></View>
    : line.kind === 'scope' ? <View style={styles.marker} accessible={false}><ScopeMark color={color} /></View>
    : line.kind === 'check' && chat ? <View style={styles.marker}><CriterionMark met={!!line.met} /></View>
    : <Marker strong={line.kind === 'decision'} inactive={!!line.inactive} />;
}

/** A line of the chat as a saved chat shows it: the same mark and words, and no tap. */
export function FactLine({ line, color }: { line: SavedLine; color: string }) {
  return <View style={styles.logRow}>
    <FactMark line={line} color={color} chat />
    <View style={styles.logCopy}><EventCopy chat label={line.label} aside={line.aside ?? ''} title={line.title} strong struck={!!line.inactive} /></View>
  </View>;
}

/** One saved fact, in the Event log and, with `line`, as a line in the chat. */
export function RecordRow({ entry, color, onSource, line }: { entry: StatusEvent; color: string; onSource?: (source: StatusSource) => void;
  line?: { words: string; hold: (change: () => void) => void } }) {
  const { palette: p } = useActiveTheme();
  const [expanded, setExpanded] = useState(false);
  const decision = entry.kind === 'decision';
  const expandable = decision && !!(line ? line.words : entry.reason || onSource);
  const inactive = decision && !entry.active;
  const shown = factLine(entry);
  const title = shown.title;
  // A check names its state alone beside its message, where the message already says what it is about.
  const label = line || entry.kind !== 'check' ? shown.label : entry.state === 'met' ? 'Criterion met' : 'Criterion open';
  // In the chat every kind has one form; in the log only an active decision stands out.
  const strong = !!line || decision && !inactive;
  // A chat line shows the point number where the log row has the clock time.
  const aside = !line ? time(entry.saved_at) : shown.aside ?? '';
  const copy = <EventCopy chat={!!line} label={label} aside={aside} title={title} strong={strong} struck={inactive} />;
  return <View style={styles.logRow}>
    {expandable && expanded && <CutFill color={p.greenWash} />}
    <FactMark line={shown} color={color} chat={!!line} />
    <View style={styles.logCopy}>
      {line ? line.words ? <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${title}`} testID={`thread-event-toggle-${entry.sequence}`}
          accessibilityState={{ expanded }} onPress={() => line.hold(() => setExpanded(value => !value))} style={styles.rowTarget}>{copy}</Pressable> : copy
        : expandable ? <Pressable accessibilityRole="button" accessibilityLabel={`Decision: ${title}`} testID={`thread-status-reason-${entry.sequence}`}
        accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)} style={styles.rowTarget}>{copy}</Pressable>
        : entry.source && onSource ? <Pressable accessibilityRole="button" accessibilityLabel={`Source: ${title}`} testID={`thread-status-source-${entry.sequence}`}
          onPress={() => onSource(entry.source!)} style={styles.rowTarget}>{copy}</Pressable> : copy}
      {line && expanded && !!line.words && <View style={[styles.words, { backgroundColor: p.panelAlt }]}>
        <Text style={[styles.body, { color: p.text }]}>{line.words}</Text>
      </View>}
      {!line && decision && expanded && <>
        {!!entry.reason && <Text style={[styles.body, styles.reason, { color: p.dim }]}>{entry.reason}</Text>}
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
  const own = question ? question.title : review?.title || entry.text;
  const title = own || entry.label;
  const copy = <EventCopy label={question ? 'Open question' : entry.label} aside={time(entry.happenedAt)} title={own} strong={!!question || accepted} />;
  return <View style={styles.logRow}>
    <Marker strong={!!question || accepted} attention={!!question} />
    <View style={styles.logCopy}>
      {question && onQuestion ? <Pressable accessibilityRole="button" accessibilityLabel={`Open question: ${question.title}`} style={styles.rowTarget} onPress={() => onQuestion(question)}>{copy}</Pressable>
        : review && onReview ? <Pressable accessibilityRole="button" accessibilityLabel={`View approved design: ${title}`} style={styles.rowTarget} onPress={() => onReview(review)}>{copy}</Pressable> : copy}
    </View>
  </View>;
}

export function ThreadStatusView({ status, context, position, milestones, laneColor, decisions, onFilter, onSource, compactSources, nativeStream, onQuestion, onReview }: {
  status: ThreadStatusController; waiting?: boolean; context?: ThreadStatusContext; position: StatusPanelPosition; milestones?: ThreadMilestones;
  compactSources?: ReadonlySet<string>; nativeStream?: string;
  laneColor: string; decisions: boolean; onFilter: (value: boolean) => void;
  onSource?: (source: StatusSource, checkId?: string) => void; onQuestion?: (link: OpenThreadQuestion) => void; onReview?: (link: ReviewLink) => void;
}) {
  const { palette: p } = useActiveTheme();
  // After a failed read the sheet shows no held facts or events: nothing here would mark them as old.
  const held = status.unavailable ? undefined : status.current;
  const current = held?.current;
  function sourceAction(source?: StatusSource | null) {
    if (!source) return;
    // The bound Chat opens its own messages. Compact ledger checks apply to every other source.
    if (source.subject_stream !== nativeStream && (source.subject_kind === 'direct_message' || source.subject_kind === 'direct_reply')) {
      // Older references without availability still support an exact off-page read.
      if ('full_text' in source && source.full_text === false) return;
      if (compactSources?.has(sourceIdentity(source))) return;
    }
    return onSource;
  }
  const objective = current?.objective;
  const openObjective = sourceAction(objective?.source);
  const freshness = held?.freshness;
  const messages = freshness?.operator_messages_since_save ?? null;
  const progress = current?.progress;
  const met = current?.checks.filter(check => check.state === 'met').length ?? 0;
  const total = current?.checks.length ?? 0;
  const questions = context?.questions ?? [];
  const feed = status.unavailable ? undefined : decisions ? status.decisions : status.all;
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
  return <View testID="thread-status-sheet" style={[styles.sheet, { backgroundColor: p.ink }]}>
    <Starfield />
    <ScrollView testID="thread-status-scroll" ref={position.scrollRef} onLayout={position.onLayout} onScroll={position.onScroll} scrollEventThrottle={16}
      contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {status.unavailable || !status.scope.threadId ? <><Text accessibilityRole="alert" style={[styles.body, { color: p.muted }]}>Status unavailable</Text>{status.scope.threadId && <Link label="Retry status" onPress={() => void status.read(decisions)} />}</>
        : !current ? <ActivityIndicator accessibilityLabel="Loading status" /> : <>
          <View onLayout={position.layout('objective')}>
            <Section title="Objective" topSpacing={0} />
            {objective ? openObjective ? <Pressable accessibilityRole="button" testID="thread-status-objective-source" accessibilityLabel="Objective source"
              onPress={() => openObjective(objective.source)}><Text style={[styles.objective, { color: p.text }]}>{objective.text}</Text></Pressable>
              : <Text style={[styles.objective, { color: p.text }]}>{objective.text}</Text>
              : <Text style={[styles.body, styles.missing, { color: p.muted }]}>{freshness?.objective_present === false && !freshness.last_visible_save_at ? 'No status yet' : 'Objective unavailable'}</Text>}
          </View>
          {progress && <View onLayout={position.layout('result')} style={styles.progress}>
            <Text style={[styles.body, styles.emphasis, { color: p.text }]}>{progress.outcome ?? progress.result}</Text>
            {progress.next && <Text style={[styles.body, { color: p.dim }]}><Text style={[styles.emphasis, { color: p.green }]}>Next </Text>{progress.next}</Text>}
          </View>}
        </>}
      {!!questions.length && <View onLayout={position.layout('attention')} style={styles.attention}>
        <CutFill color={p.amberWash} />
        <Text style={[styles.label, styles.emphasis, { color: p.amber }]}>Needs you</Text>
        {questions.map(question => onQuestion && <Pressable key={question.questionId} accessibilityRole="button" accessibilityLabel={question.title} onPress={() => onQuestion(question)}
          hitSlop={questions.length > 1 ? undefined : ATTENTION_SLOP} style={[styles.attentionTarget, questions.length > 1 && styles.attentionMany]}>
          <Text style={[styles.body, styles.emphasis, { color: p.text, flex: 1 }]}>{question.title}</Text>
          <Svg width={14} height={14} viewBox="0 0 24 24" fill="none"><Path d="M9 6l6 6-6 6" stroke={p.amber} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
        </Pressable>)}
      </View>}
      {total > 0 && <Section title="Success criteria" action={<Text accessibilityLabel={`${met} of ${total} success criteria met`} style={[styles.label, { color: p.muted }]}>{met} of {total}</Text>} />}
      {current?.checks.map(check => {
        const open = sourceAction(check.source);
        const content = <>
          <CriterionMark met={check.state === 'met'} />
          <Text style={[styles.body, { color: check.state === 'met' ? p.text : p.dim, flex: 1 }]}>{check.text}</Text>
        </>;
        return <View key={check.check_id} onLayout={position.layout(`check-${check.check_id}`)}>
          {open ? <Pressable accessibilityRole="button" accessibilityLabel={`Criterion source: ${check.text}`}
            onPress={() => open(check.source, check.check_id)} style={styles.criterion}>{content}</Pressable>
            : <View style={styles.criterion}>{content}</View>}
        </View>;
      })}
      <View onLayout={position.layout('event-log')} style={styles.logHeading}>
        <Section title="Event log" action={<View style={styles.filters}>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: !decisions }} accessibilityLabel="All events" onPress={() => onFilter(false)} hitSlop={FILTER_SLOP}><Text style={[styles.label, styles.emphasis, { color: !decisions ? p.text : p.muted }]}>All</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: decisions }} accessibilityLabel="Decisions" onPress={() => onFilter(true)} hitSlop={FILTER_SLOP}><Text style={[styles.label, styles.emphasis, { color: decisions ? p.text : p.muted }]}>Decisions</Text></Pressable>
        </View>} />
      </View>
      {feed?.error && !status.unavailable ? <><Text accessibilityRole="alert" style={[styles.body, { color: p.muted }]}>Status history unavailable</Text><Link label="Retry status events" onPress={() => void status.read(decisions)} /></>
        : current && !status.unavailable && !feed ? <ActivityIndicator accessibilityLabel="Loading events" /> : null}
      {feed && !feed.error && !status.unavailable && !rows.length && (!milestones || milestones.next === null && !milestones.failed)
        && <Text style={[styles.body, { color: p.muted }]}>No events yet</Text>}
      {rows.map(row => {
        const group = day(row.at);
        const newDay = group !== previousDay;
        previousDay = group;
        return <View key={row.id} onLayout={position.layout(row.id)}>
          {newDay && <Text style={[styles.label, styles.day, { color: p.muted }]}>{group}</Text>}
          <View style={[styles.logItem, { borderLeftColor: laneColor }]}>
            {'event' in row ? <RecordRow entry={row.event} color={laneColor} onSource={sourceAction(row.event.source)} />
              : <MilestoneRow entry={row.milestone} context={context} onReview={onReview} onQuestion={onQuestion} />}
          </View>
        </View>;
      })}
      {current && milestones?.supported && milestones.next === undefined && !milestones.failed && <ActivityIndicator accessibilityLabel="Loading thread activity" />}
      {(milestones?.failed || milestones && !milestones.supported) && <Text accessibilityRole="alert" style={[styles.label, { color: p.muted }]}>Thread activity unavailable</Text>}
      {incomplete && <Text style={[styles.label, { color: p.muted }]}>Partial history</Text>}
      {feed?.next != null && <Link label="More" accessibilityLabel="More status events" onPress={() => void status.read(decisions, feed.next!)} />}
      {milestones?.next != null && <Link label="More" accessibilityLabel="More thread activity" onPress={() => milestones.read(milestones.next!)} />}
      {milestones?.failed && <Link label="Retry thread activity" onPress={() => milestones.read()} />}
      {freshness && <Text onLayout={position.layout('freshness')} style={[styles.label, styles.freshness, { color: p.muted }]}>
        {freshness.last_visible_save_at ? `Updated ${day(freshness.last_visible_save_at)} · ${time(freshness.last_visible_save_at)}` : 'Update time unavailable'}
        {messages !== null && ` · ${messages} ${messages === 1 ? 'message' : 'messages'} from you since this update`}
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
      <Section topSpacing={0} title={review.title} />
      {review.screens.map(screen => <View key={screen.id} style={{ gap: 6, marginTop: 16 }}>
        <Text style={[styles.body, styles.emphasis, { color: p.text }]}>{screen.title}</Text>
        <Image source={{ uri: screen.uri, cache: 'reload' }} accessibilityLabel={screen.title} resizeMode="contain"
          style={{ width: '100%', aspectRatio: screen.aspect }} onError={onFailure}
          onLoad={() => setLoaded(previous => previous.includes(screen.id) ? previous : [...previous, screen.id])} />
      </View>)}
    </ScrollView>
  </View>;
}

// The two filters are 18 points high. A touch ends at the parent's edge, so their line reaches 13 points into the
// empty space above and below it, over the rows that follow. The words stay where they are.
const FILTER_ROOM = 13;
const FILTER_SLOP = { top: FILTER_ROOM, bottom: FILTER_ROOM, left: 7, right: 7 };
// One question takes the whole card, its label included.
const ATTENTION_SLOP = { top: 27, bottom: 11, left: 14, right: 14 };

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24 },
  // Three sizes for words: 22 for the objective, 17 for content, 13 for labels.
  objective: { marginTop: 4, fontFamily: Fonts.rajdhani.bold, fontSize: 22, lineHeight: 26 },
  body: { fontFamily: Fonts.rajdhani.medium, fontSize: 17, lineHeight: 21 },
  label: { fontFamily: Fonts.rajdhani.semiBold, fontSize: 13, lineHeight: 18 },
  emphasis: { fontFamily: Fonts.rajdhani.bold }, missing: { marginTop: 4 },
  section: { minHeight: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 },
  progress: { marginTop: 14, gap: 3 },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', paddingRight: 8 },
  attention: { position: 'relative', marginTop: 16, paddingHorizontal: 14, paddingTop: 9, paddingBottom: 11 },
  attentionTarget: { flexDirection: 'row', alignItems: 'center', gap: 8 }, attentionMany: { minHeight: 44 },
  criterion: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 9 },
  logHeading: { zIndex: 1 }, filters: { marginVertical: -FILTER_ROOM, paddingVertical: FILTER_ROOM, marginHorizontal: -7, paddingHorizontal: 7, flexDirection: 'row', alignItems: 'center', gap: 14 },
  day: { marginTop: 12, marginBottom: 2 }, freshness: { marginTop: 18, fontFamily: Fonts.rajdhani.medium },
  // The words start 20 points in. A marker's centre is on the lane line and level with the kind.
  logItem: { borderLeftWidth: StyleSheet.hairlineWidth, marginLeft: 5 }, logRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 5 },
  marker: { marginLeft: -10, width: 20, height: 28, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 5, height: 5, borderRadius: 3 }, largeDot: { width: 10, height: 10, borderRadius: 5 },
  logCopy: { flex: 1, minWidth: 0 }, eventCopy: { paddingTop: 5, paddingBottom: 7 },
  eventHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  clock: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 10.5 }, struck: { textDecorationLine: 'line-through' },
  reason: { paddingBottom: 7 }, words: { marginBottom: 7, paddingHorizontal: 10, paddingVertical: 8 },
  rowTarget: { minHeight: 44 },
});
