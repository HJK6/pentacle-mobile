import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, LayoutAnimation, Pressable, ScrollView, Text, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import {
  derivedDefaultGoal, readableAge, readableByActivity, readableDay, readableDots, readableHomeCounts, readableHours, readableItemKind, readableItemOrder, readableItemStage, readableLaneClass,
  projectDotAt, readableLastActivity, readableMapLanes, readableLaneEntries, readableLaneSections, readableLaneWord, readableQueuedLine,
  readableCardGoals, readableLeadGoals, readableRoad, readableSeatCount, readableSentence, readableStopWord, readableTrouble, readableWaiting,
  type ItemKind, type LaneClass, type RoadStop, type WorkLane, type WorkLaneMember, type WorkLaneRecent, type WorkLanesInventory,
} from 'pentacle-chat-core';
import { Fonts } from '@/constants/Colors';
import HeaderVoiceMic from '../voice/HeaderVoiceMic';
import MachineSigil from '../MachineSigil';
import Starfield from '../Starfield';
import QuestionDeckCard from '../questions/QuestionDeckCard';
import { laneQuestionCardStore } from '../questions/questionCardStore';
import { laneDisplayWord, laneNeedsYou, laneWorking, type LaneCardViewModel } from '../../services/workLanes';
import { useVoiceSurface } from '../../services/voicePresentation';
import { body, Icon, label, LaneMark, LeafLoading, LeafText, mono, p } from './LaneAtoms';
import LanesConstellation, { type ConstellationNode } from './LanesConstellation';
import LaneIcon from './LaneIcon';
import { GoalDots, ItemMark, NumRing, RoadBar, ringTone, Spark } from './RoadMarks';
import { StackView, useScreenStack, type Box } from './LanesStack';
import { useReduceMotion, useWorkingMotion } from './useWorkingMotion';
import { useWorkLaneShow, type ReadWorkLaneShow } from './useWorkLaneShow';
import { useLaneMembers } from './useLaneMembers';
import { useLiveGoalRoad, type LiveRoadStop } from './useLiveGoalRoad';

type Entry = { kind: 'home' } | { kind: 'parked' } | { kind: 'lane'; laneId: string }
  | { kind: 'goal'; laneId: string; goalId: string | null } | { kind: 'item'; laneId: string; goalId: string | null; memberId: string };
type Open = (entry: Entry, event?: GestureResponderEvent, hero?: { node: React.ReactNode; ref: React.RefObject<View | null> }) => void;
type Motion = { phase: Animated.Value; moving: boolean };
const titleStyle = { ...body, get color() { return p.text; }, fontFamily: Fonts.rajdhani.bold, fontSize: 16 };
const memberTitle = (member: WorkLaneMember) => member.title || member.spec_id;
const hasQuestion = (member: WorkLaneMember) => (member.open_questions?.count ?? 0) > 0;
const ago = (at: string | null | undefined) => { const age = readableAge(at); return age ? `${age} ago` : null; };
const goalKey = (goalId: string | null) => goalId ?? 'default';
const yellowKind = (kind: ItemKind) => kind === 'blocked' || kind === 'needs';
/** A valid expected wait beside the raw Blocked reason; a wait that returned for review reads as attention. */
const waitText = (member: WorkLaneMember) => readableWaiting(member) && member.expected_wait
  ? `Until ${readableDay(member.expected_wait.until)} · ${member.expected_wait.reason}` : null;
const reviewText = (member: WorkLaneMember) => member.expected_wait && !readableWaiting(member)
  ? `Wait ${member.expected_wait.state} · was until ${readableDay(member.expected_wait.until)} · ${member.expected_wait.reason}` : null;
const quietClass = (cls: LaneClass) => cls === 'idle' || cls === 'paused' || cls === 'parked';
/** A fresh nonworking goal rules out stale member execution from an older detail page. */
function memberForGoal(member: WorkLaneMember, working: boolean): WorkLaneMember {
  if (working) return member;
  return { ...member,
    seats: member.seats?.map(seat => seat.activity === 'working' ? { ...seat, activity: 'idle' } : seat),
    lead_seat: member.lead_seat?.activity === 'working' ? { ...member.lead_seat, activity: 'idle' } : member.lead_seat };
}

function Header({ hero, title, crumb, sub, subTone, onBack, onClose, onHero, heroHidden }: {
  hero: React.ReactNode; title: string; crumb?: string | null; sub?: string | null; subTone?: string; onBack?(): void; onClose(): void; onHero?(box: Box): void; heroHidden?: boolean;
}) {
  return <View style={{ paddingHorizontal: 14, paddingBottom: 12, borderBottomWidth: 1, borderColor: p.line, flexDirection: 'row', alignItems: 'center', gap: 9 }}>
    {onBack ? <Pressable testID="lanes-back" accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: p.line, alignItems: 'center', justifyContent: 'center' }}><Icon kind="back" /></View></Pressable> : null}
    <View testID="lanes-header-hero" onLayout={e => onHero?.(e.nativeEvent.layout)} style={{ opacity: heroHidden ? 0 : 1 }}>{hero}</View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text testID="readable-header-title" numberOfLines={2} style={{ ...titleStyle, fontSize: 18, lineHeight: 21 }}>{title}</Text>
      {crumb || sub ? <Text testID="readable-header-sub" numberOfLines={1} style={{ ...mono, letterSpacing: 0.3, marginTop: 2 }}>{crumb ? <Text>{crumb}</Text> : null}{crumb && sub ? ' · ' : null}{sub ? <Text style={{ color: subTone ?? p.muted }}>{sub}</Text> : null}</Text> : null}
    </View>
    <HeaderVoiceMic /><Pressable testID="lanes-close" accessibilityRole="button" accessibilityLabel="Close lanes" onPress={onClose} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: p.line, alignItems: 'center', justifyContent: 'center' }}><Icon kind="close" /></View></Pressable>
  </View>;
}
function Badge({ kind, tone }: { kind: 'parked' | 'spec' | 'home'; tone: string }) {
  return <View style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 1.5, borderColor: tone, alignItems: 'center', justifyContent: 'center' }}>
    {kind === 'home' ? <MachineSigil kind="djinni" size={20} color={tone} /> : <Icon kind={kind} size={17} color={kind === 'parked' ? p.muted : p.text} />}
  </View>;
}
function Section({ name, count, tone = p.muted }: { name: string; count?: number; tone?: string }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 22, marginBottom: 2 }}>
    <Text testID={`readable-section-${name.toLowerCase().replace(/\s+/g, '-')}`} style={{ ...label, color: tone, letterSpacing: 1.6, fontSize: 10 }}>{name}{count != null ? ` · ${count}` : ''}</Text>
    <View style={{ flex: 1, height: 1, backgroundColor: p.line }} />
  </View>;
}
function Fold({ id, text, onPress, divider = true, expanded }: { id: string; text: string; onPress(): void; divider?: boolean; expanded?: boolean }) {
  const chevron = <Icon kind="chevron" size={13} color={p.muted} />;
  return <Pressable testID={id} accessibilityRole="button" accessibilityState={expanded === undefined ? undefined : { expanded }} onPress={onPress} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', borderTopWidth: divider ? 1 : 0, borderColor: p.line }}>
    <Text style={{ ...body, fontSize: 14.5, color: p.muted, flex: 1 }}>{text}</Text>{expanded ? <View style={{ transform: [{ rotate: '90deg' }] }}>{chevron}</View> : chevron}
  </Pressable>;
}
/** The one row: mark, title, age, one sentence. Small rows add only queued external-work prose. */
function ItemRow({ member, small = false, pulse, first, onPress }: { member: WorkLaneMember; small?: boolean; pulse: Motion; first?: boolean; onPress(e: GestureResponderEvent): void }) {
  const kind = readableItemKind(member), sentence = small ? readableQueuedLine(member) : readableSentence(member);
  const stage = readableItemStage(member);
  const right = kind === 'done' ? readableDay(member.progress_at) : readableAge(member.progress_at);
  return <Pressable testID={`spec-row-${member.spec_id}`} accessibilityRole="button" onPress={onPress}
    style={{ flexDirection: 'row', gap: 10, paddingVertical: small ? 8 : 11, minHeight: 44, borderTopWidth: first ? 0 : 1, borderColor: p.line }}>
    <ItemMark kind={kind} testID={`item-mark-${member.spec_id}-${kind}`} pulse={kind === 'working' && pulse.moving ? pulse.phase : null} />
    <View style={{ flex: 1, minWidth: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
        <Text numberOfLines={2} style={{ flex: 1, fontFamily: small ? Fonts.rajdhani.medium : Fonts.rajdhani.bold, fontSize: small ? 14.5 : 15.5, lineHeight: 19, color: small ? p.dim : p.text }}>{memberTitle(member)}</Text>
        {right ? <Text style={{ ...mono, letterSpacing: 0.6 }}>{right}</Text> : null}
      </View>
      {stage ? <Text testID={`spec-stage-${member.spec_id}`} style={{ ...mono, marginTop: 3 }}>{stage}</Text> : null}
      {sentence ? <Text style={{ ...body, marginTop: 3, color: yellowKind(kind) ? p.yellow : p.dim }}>{sentence}</Text> : null}
    </View>
  </Pressable>;
}
/** A list that really opens: the first `cap` rows, then the rest in place; a closed list opens on tap. */
function ItemList({ id, members, cap, small, closed, pulse, onItem }: { id: string; members: WorkLaneMember[]; cap: number; small?: boolean; closed?: string; pulse: Motion; onItem(m: WorkLaneMember, e: GestureResponderEvent): void }) {
  const [all, setAll] = useState(false), [shut, setShut] = useState(!!closed);
  if (shut) return <Fold id={`${id}-open`} text={`Show ${members.length} ${closed}`} divider={false} onPress={() => setShut(false)} />;
  return <>{(all ? members : members.slice(0, cap)).map((m, i) => <ItemRow key={m.spec_id} first={i === 0} member={m} small={small} pulse={pulse} onPress={e => onItem(m, e)} />)}
    {members.length > cap && !all ? <Fold id={`${id}-more`} text={`Show ${members.length - cap} more`} onPress={() => setAll(true)} /> : null}</>;
}
function Recent({ entries, members }: { entries?: WorkLaneRecent[]; members: WorkLaneMember[] }) {
  if (!entries?.length) return null;
  return <><Section name="Recent" />{entries.map((entry, index) => {
    const member = members.find(m => m.spec_id === entry.spec_id);
    const text = entry.kind === 'note' ? entry.text : entry.kind === 'checks' ? `${entry.count ?? 0} checks passed` : entry.kind === 'done' ? member ? `✓ ${memberTitle(member)}` : null : entry.text ? `Blocked · ${entry.text}` : 'Blocked';
    if (!text) return null;
    return <Text key={`${entry.at}-${entry.spec_id}-${index}`} style={{ ...body, paddingVertical: 4 }}>{text}{readableAge(entry.at) ? ` · ${readableAge(entry.at)}` : ''}</Text>;
  })}</>;
}
function GoalRing({ stop, size, yellow, muted, spark }: { stop: RoadStop; size: number; yellow?: boolean; muted?: boolean; spark?: Motion | null }) {
  const { goal } = stop;
  return <NumRing testID={`goal-ring-${goalKey(goal.goal_id)}`} n={stop.number} tone={ringTone(stop.goalClass, stop.position)} size={size}
    fraction={goal.total ? goal.done / goal.total : 0} hatch={stop.goalClass === 'blocked'} yellow={yellow} muted={muted}>
    {spark?.moving ? <Spark size={size} phase={spark.phase} testID={`motion-spark-${goalKey(goal.goal_id)}`} /> : null}
  </NumRing>;
}

/* ---------- home ---------- */
function LaneCard({ model, cls, spark, expanded, first, onToggle, onOpen, questionCard, connected, active, readShow, onLayout, classWord }: {
  classWord?: string; onLayout?(y: number): void; connected: boolean; active: boolean; readShow?: ReadWorkLaneShow; model: LaneCardViewModel; first: boolean; cls: LaneClass; spark: Motion; expanded: boolean; onToggle(): void; onOpen: Open; questionCard: React.ReactNode;
}) {
  const listed = model.lane;
  const missingGoals = (listed.goals_total ?? 0) > (listed.goals?.length ?? 0);
  const detail = useWorkLaneShow(listed.lane_id, connected, active && missingGoals, readShow, listed.detail_revision, undefined, false);
  const projection = detail.data?.lane_id === listed.lane_id
    && (!listed.detail_revision || detail.data.detail_revision === listed.detail_revision) ? detail.data?.projection : undefined;
  const lane = projection ? { ...listed, goals: projection.goals, goals_total: projection.goals_total, goal_classes: projection.goal_classes,
    goal_counts: projection.goal_counts, goal_road: projection.goal_road, default_goal: projection.default_goal } : listed;
  const road = readableRoad(lane, { legacy: !projection }), lead = missingGoals && !projection ? [] : readableCardGoals(lane, road), dots = readableDots(lane, road);
  const quiet = quietClass(cls), age = [classWord, readableLaneWord(lane), readableAge(cls === 'paused' ? lane.state_at : lane.progress_at)].filter(Boolean).join(' · ');
  const goalLoadState = missingGoals && !projection
    ? !connected ? 'Waiting for connection' : detail.error || detail.complete ? 'Goals unavailable · Open lane to retry' : 'Loading goals…' : null;
  const more = (lane.goal_counts?.[0] ?? 0) - lead.filter(stop => stop.goalClass === 'working' || stop.goalClass === 'moving').length, question = laneNeedsYou(lane), mark = useRef<View>(null);
  const line = (stop: RoadStop) => { const blocked = stop.goalClass === 'blocked'; return <View key={goalKey(stop.goal.goal_id)} testID={`lane-goal-line-${lane.lane_id}-${goalKey(stop.goal.goal_id)}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 7 }}>
    <GoalRing stop={stop} size={18} spark={stop.goalClass === 'working' ? spark : null} />
    <Text numberOfLines={1} style={{ ...body, fontSize: 15, flex: 1, color: stop.goalClass === 'working' ? p.text : p.dim }}>{stop.goal.title}</Text>
    <Text style={{ ...mono, color: blocked ? p.yellow : p.muted }}>{blocked ? 'blocked · ' : stop.goalClass === 'waiting' ? 'waiting · ' : ''}{stop.goal.done}/{stop.goal.total}</Text>
  </View>; };
  const open = (e: GestureResponderEvent) => onOpen({ kind: 'lane', laneId: lane.lane_id }, e, { ref: mark, node: <LaneMark lane={lane} quiet={quiet} size={34} /> });
  return <View testID={`lane-card-${lane.lane_id}`} onLayout={e => onLayout?.(e.nativeEvent.layout.y)} style={{ borderTopWidth: first ? 0 : 1, borderColor: p.line }}>
    {/* iOS folds the question button into this row for VoiceOver, so the row also carries it as an action. */}
    <Pressable testID={`lane-row-${lane.lane_id}`} accessibilityRole="button" onPress={open} style={{ flexDirection: 'row', gap: 12, paddingVertical: 15 }}
      accessibilityActions={question ? [{ name: 'question', label: expanded ? 'Hide question' : 'Show question' }] : undefined}
      onAccessibilityAction={e => { if (e.nativeEvent.actionName === 'question') onToggle(); }}>
      <View ref={mark} collapsable={false}><LaneMark lane={lane} quiet={quiet} size={36} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text numberOfLines={2} style={{ ...titleStyle, fontSize: 18, lineHeight: 21, flexShrink: 1 }}>{lane.title}</Text>
          {question ? <Pressable testID={`lane-question-button-${lane.lane_id}`} accessibilityRole="button" accessibilityLabel={expanded ? 'Hide question' : 'Show question'}
            accessibilityState={{ expanded }} hitSlop={14} onPress={onToggle}
            style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: p.yellow, alignItems: 'center', justifyContent: 'center' }}>
            <Text allowFontScaling={false} style={{ fontFamily: Fonts.rajdhani.bold, fontSize: 13, lineHeight: 18, color: p.onYellow }}>?</Text></Pressable> : null}
          {question ? <Text style={{ ...mono, color: p.yellow }}>Waiting on you</Text> : null}
          <View style={{ flex: 1 }} />
          {age ? <Text style={{ ...mono, letterSpacing: 0.6, color: cls === 'working' ? p.green : p.muted }}>{age}</Text> : null}
        </View>
        <Text testID={`lane-state-${lane.lane_id}`} style={{ ...mono, marginTop: 4 }}>{laneDisplayWord(lane)}</Text>
        <GoalDots dots={dots.dots} more={dots.more} testID={`lane-dots-${lane.lane_id}`} />
        {lead.length ? lead.map(line) : goalLoadState ? <Text testID={`lane-goals-state-${lane.lane_id}`} style={{ ...body, color: p.muted, marginTop: 7 }}>{goalLoadState}</Text> : null}
        {!quiet && !(missingGoals && !projection) && more > 0 ? <Text style={{ ...mono, marginTop: 8 }}>+{more} more in progress</Text> : null}
      </View>
    </Pressable>
    {expanded ? <View testID={`lane-question-expanded-${lane.lane_id}`} style={{ marginTop: -6, paddingBottom: 12 }}>{questionCard}</View> : null}
  </View>;
}
function Home({ lanes, classes, inventory, assistantName, connected, active, expanded, setExpanded, questionCard, onOpen, onClose, readShow, reduceMotion }: {
  reduceMotion: boolean | null; readShow?: ReadWorkLaneShow; lanes: LaneCardViewModel[]; classes: Map<string, LaneClass>; inventory?: WorkLanesInventory | null; assistantName: string; connected: boolean; active: boolean;
  expanded: string | null; setExpanded(id: string | null): void; questionCard(model: LaneCardViewModel): React.ReactNode; onOpen: Open; onClose(): void;
}) {
  const { width } = useWindowDimensions();
  const by = (cls: LaneClass) => lanes.filter(m => classes.get(m.lane.lane_id) === cls);
  const counts = readableHomeCounts(lanes.map(m => classes.get(m.lane.lane_id)!));
  const parked = by('parked');
  const anyWorking = lanes.some(m => classes.get(m.lane.lane_id) === 'working');
  const mapMotion = useWorkingMotion(active, anyWorking, 1100), spark = useWorkingMotion(active, anyWorking, 2600);
  const map = readableMapLanes(lanes.map(model => ({ model, lane: model.lane, cls: classes.get(model.lane.lane_id)!, question: model.waitingOnYou > 0 || laneNeedsYou(model.lane) })));
  const node = ({ model, cls, question }: (typeof map.inner)[number]): ConstellationNode => {
    const busy = cls === 'working' || cls === 'moving', age = readableAge(readableLastActivity(model.lane, cls));
    return { id: model.lane.lane_id, title: model.lane.title, lane: model.lane, kind: cls === 'working' ? 'working' : busy ? 'moving' : 'quiet',
      state: busy && age ? `${age} ago` : '', question,
      onPress: (e, ring) => onOpen({ kind: 'lane', laneId: model.lane.lane_id }, e, { ref: ring, node: <LaneMark lane={model.lane} quiet={quietClass(cls)} size={34} /> }) };
  };
  // +N scrolls the list so the top-most card it counts sits at the top: section offsets plus card offsets inside them.
  const scroll = useRef<ScrollView>(null), sectionTop = useRef(new Map<string, number>()), groupTop = useRef(new Map<string, number>()), groupBodyTop = useRef(new Map<string, number>()), cardTop = useRef(new Map<string, { section: string; y: number; projectId?: string }>());
  const toCards = (ids: string[]) => {
    const tops = ids.flatMap(id => { const c = cardTop.current.get(id), s = c && sectionTop.current.get(c.section); return c && s !== undefined ? [s + c.y + (c.projectId ? (groupTop.current.get(c.projectId) ?? 0) + (groupBodyTop.current.get(c.projectId) ?? 0) : 0)] : []; });
    if (tops.length) scroll.current?.scrollTo({ y: Math.max(0, Math.min(...tops) - 8), animated: true });
  };
  const projectEntries = useMemo(() => readableLaneEntries({projects: inventory?.projects ?? []}, lanes.map(model => ({model, lane: model.lane, cls: classes.get(model.lane.lane_id)!, question: model.waitingOnYou > 0 || laneNeedsYou(model.lane)}))), [lanes, classes, inventory?.projects]);
  const held = useRef<ReturnType<typeof readableLaneSections<typeof projectEntries[number]['lanes'][number]>> | undefined>(undefined), wasActive = useRef(active);
  if (active && !wasActive.current) held.current = undefined;
  wasActive.current = active;
  const sections = readableLaneSections(projectEntries, held.current); held.current = sections;
  const words: Record<string, string> = {working:'working', moving:'in progress', idle:'idle', paused:'paused'};
  const card = (member: typeof projectEntries[number]['lanes'][number], section: string, first: boolean, projectId?: string, groupClass?: LaneClass) => {
    const {model, cls} = member;
    return <LaneCard key={model.lane.lane_id} first={first} model={model} cls={cls} classWord={groupClass && groupClass !== cls ? words[cls] : undefined} spark={spark} connected={connected} active={active} readShow={readShow}
      expanded={expanded === model.lane.lane_id} onOpen={onOpen} questionCard={expanded === model.lane.lane_id ? questionCard(model) : null}
      onLayout={y => cardTop.current.set(model.lane.lane_id, {section, y, projectId})}
      onToggle={() => setExpanded(expanded === model.lane.lane_id ? null : model.lane.lane_id)} />;
  };
  const cards = (group: typeof projectEntries, section: string) => group.map((entry, i) => {
    if (!entry.project) return card(entry.lanes[0], section, i === 0);
    const project = entry.project, quiet = quietClass(entry.cls), tone = quiet ? p.muted : p.green;
    return <View testID={`readable-project-${entry.id}`} key={entry.id} onLayout={e => groupTop.current.set(entry.id, e.nativeEvent.layout.y)}>
      <View style={{flexDirection:'row',alignItems:'center',gap:20,paddingLeft:8,marginTop:12}}>
        <View testID={`readable-project-mark-${entry.id}`} style={{width:20,height:20,borderWidth:1,borderColor:tone,borderRadius:10,alignItems:'center',justifyContent:'center'}}>
          <LaneIcon lane={{...entry.lanes[0].lane,icon:project.icon}} size={12} color={tone} />
          <Svg pointerEvents="none" width={38} height={38} style={{position:'absolute',left:-9,top:-9}}><Circle testID={`readable-project-ring-${entry.id}`} cx={19} cy={19} r={17} stroke={tone} strokeDasharray={[1.5,3.5]} fill="none" /></Svg>
          {entry.lanes.map((member,i)=>{const point=projectDotAt({x:0,y:-1},20,i,entry.lanes.length), busy=member.cls==='working'||member.cls==='moving', color=member.question?p.yellow:busy?p.green:p.muted;
            return <View key={member.lane.lane_id} testID={`readable-project-dot-${member.lane.lane_id}`} style={{position:'absolute',left:10+point.x-3,top:10+point.y+1-3,width:6,height:6,borderRadius:3,borderWidth:busy||member.question?0:1,borderColor:color,backgroundColor:busy||member.question?color:'transparent'}} />;})}
        </View>
        <Text style={{...titleStyle,flex:1}}>{project.title}</Text><Text testID={`readable-project-age-${entry.id}`} style={mono}>{readableAge(entry.stamp)}</Text>
      </View>
      <View testID={`readable-project-cards-${entry.id}`} onLayout={e => groupBodyTop.current.set(entry.id,e.nativeEvent.layout.y)} style={{flexDirection:'row'}}><View testID={`readable-project-line-${entry.id}`} style={{width:2,opacity:0.3,backgroundColor:tone,marginLeft:9,marginRight:11}} />
        <View style={{flex:1}}>{entry.lanes.map((member,j) => card(member,section,j === 0,entry.id,entry.cls))}</View></View>
    </View>;
  });
  return <>
    <Header hero={<Badge kind="home" tone={p.green} />} title={assistantName} sub={`${counts.working} working · ${counts.moving} in progress · ${counts.quiet} quiet`} onClose={onClose} />
    {inventory?.work_index?.available === false ? <Text testID="lanes-index-banner" style={{ ...mono, color: p.muted, paddingHorizontal: 16, paddingTop: 6 }}>DATA AS OF {inventory.work_index.snapshot_at || 'unknown'}</Text> : null}
    <ScrollView ref={scroll} testID="readable-lanes-scroll" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 56 }}>
      <View testID="readable-home">
        <View style={{ marginHorizontal: -16, alignItems: 'center', borderBottomWidth: 1, borderColor: p.line }}>
          <LanesConstellation width={Math.min(width, 440)} inner={map.inner.map(node)} extra={map.extra.map(node)} quiet={map.quiet.map(node)}
            assistantName={assistantName} motion={mapMotion} entries={projectEntries} reduceMotion={reduceMotion} onMore={toCards} />
        </View>
        {connected && lanes.length === 0 ? <Text style={{ ...body, marginTop: 16 }}>No open lanes</Text> : null}
        {([['Working now', sections[0].entries, p.green], ['In progress', sections[1].entries, p.muted], ['Idle', sections[2].entries, p.muted], ['Paused', sections[3].entries, p.muted]] as const)
          .map(([name, group, tone]) => group.length ? <View key={name} testID={`readable-group-${name.toLowerCase().replace(/\s+/g, '-')}`} onLayout={e => sectionTop.current.set(name, e.nativeEvent.layout.y)}>
            <Section name={name} count={group.length} tone={tone} />{cards(group, name)}</View> : null)}
        {parked.length ? <Pressable testID="parked-button" accessibilityRole="button" onPress={e => onOpen({ kind: 'parked' }, e)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 22, paddingVertical: 11, paddingHorizontal: 12, minHeight: 44, borderWidth: 1, borderStyle: 'dashed', borderColor: p.line, borderRadius: 9 }}>
          <Icon kind="parked" size={15} color={p.muted} /><Text style={{ ...body, fontSize: 15, color: p.muted, flex: 1 }}>Parked · {parked.length}</Text><Icon kind="chevron" size={13} color={p.muted} />
        </Pressable> : null}
      </View>
    </ScrollView>
  </>;
}

/* ---------- lane: the road ---------- */
type LaneData = { lane: WorkLane; road: LiveRoadStop[]; members: WorkLaneMember[]; complete: boolean; finished: WorkLaneMember[] };
function Stop({ stop, index, last, expanded, members, complete, needsYou, muted, motion, rise, onOpen, laneId }: {
  stop: LiveRoadStop; index: number; last: boolean; expanded: boolean; members: WorkLaneMember[]; complete: boolean; needsYou: boolean; muted: boolean;
  motion: { rail: Motion; pulse: Motion }; rise: boolean; onOpen: Open; laneId: string;
}) {
  const { goal, goalClass } = stop, key = goalKey(goal.goal_id);
  const word = goal.parked_at ? { text: `Parked ${goal.parked_at}` } : readableStopWord(stop, { expanded, needsYou });
  const ordered = readableItemOrder(members.map(member => memberForGoal(member, !stop.activityVerified || goalClass === 'working'))), lead = ordered.filter(x => ['needs', 'working', 'in_progress', 'blocked'].includes(x.kind));
  const tail = [lead.length > 3 && `+${lead.length - 3} more`, ordered.filter(x => x.kind === 'next').length && `${ordered.filter(x => x.kind === 'next').length} next up`,
    ordered.filter(x => x.kind === 'later').length && `${ordered.filter(x => x.kind === 'later').length} later`].filter(Boolean).join(' · ');
  const [appear] = useState(() => new Animated.Value(rise ? 0 : 1));
  useEffect(() => { if (rise) Animated.timing(appear, { toValue: 1, duration: 400, delay: Math.min(index, 9) * 70 + 160, useNativeDriver: true }).start(); }, []);
  const ring = useRef<View>(null), size = expanded ? 36 : 26;
  const rail = goalClass === 'done' ? 'solid' : goalClass === 'working' ? 'live' : goalClass === 'moving' ? 'open' : 'faint';
  return <Animated.View testID={`road-stop-${key}`} style={{ paddingBottom: expanded ? 20 : 14, opacity: appear, transform: [{ translateY: appear.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }}>
    {!last || goalClass === 'working' ? <View testID={`road-rail-${key}-${rail}`} pointerEvents="none" style={{ position: 'absolute', left: 17, top: 34, bottom: -4, width: 2, overflow: 'hidden',
      ...(rail === 'solid' ? { backgroundColor: p.green, opacity: 0.55 } : rail === 'open' ? { backgroundColor: p.green, opacity: 0.3 } : {}) }}>
      {rail === 'live' ? <Animated.View testID={motion.rail.moving ? `motion-rail-${key}` : undefined} style={{ transform: [{ translateY: motion.rail.moving ? motion.rail.phase.interpolate({ inputRange: [0, 1], outputRange: [-11, 0] }) : 0 }] }}>
        {Array.from({ length: 60 }, (_, i) => <View key={i} style={{ width: 2, height: 5, marginBottom: 6, backgroundColor: p.green }} />)}</Animated.View>
        : rail === 'faint' ? Array.from({ length: 60 }, (_, i) => <View key={i} style={{ width: 2, height: 2, marginBottom: 5, backgroundColor: p.faint, opacity: 0.7 }} />) : null}
    </View> : null}
    <Pressable testID={`goal-head-${key}`} accessibilityRole="button" onPress={e => onOpen({ kind: 'goal', laneId, goalId: goal.goal_id }, e,
      { ref: ring, node: <GoalRing stop={stop} size={34} yellow={needsYou} muted={muted} /> })} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
      <View ref={ring} collapsable={false} style={{ width: 36, alignItems: 'center' }}><GoalRing stop={stop} size={size} yellow={needsYou} muted={muted} /></View>
      <Text numberOfLines={2} style={{ flex: 1, fontFamily: expanded || goalClass === 'working' || goalClass === 'moving' ? Fonts.rajdhani.bold : Fonts.rajdhani.medium, fontSize: 17, lineHeight: 20,
        fontStyle: goal.total === 0 ? 'italic' : 'normal', color: muted ? p.muted : goalClass === 'done' || stop.position === 'later' ? p.muted : stop.position === 'next' ? p.dim : p.text }}>{goal.title}</Text>
      {word ? <Text testID={`stop-word-${key}`} style={{ ...mono, color: muted ? p.muted : word.tone === 'yellow' ? p.yellow : word.tone === 'green' ? p.green : p.muted }}>{word.text}</Text> : null}
    </Pressable>
    {expanded ? <View style={{ paddingLeft: 48 }}>
      {goal.total > 0 ? <RoadBar done={goal.done} total={goal.total} hatch={goalClass === 'blocked'} label={readableHours(goal.left_h) ? ` · ${readableHours(goal.left_h)}` : ''} /> : null}
      {lead.length ? <View style={{ marginTop: 8, borderTopWidth: 1, borderColor: p.line }}>{lead.slice(0, 3).map(({ member }, i) => <ItemRow key={member.spec_id} first={i === 0} member={member} pulse={motion.pulse}
        onPress={e => onOpen({ kind: 'item', laneId, goalId: goal.goal_id, memberId: member.spec_id }, e)} />)}</View> : null}
      {complete && tail ? <Text testID={`stop-tail-${key}`} style={{ ...mono, paddingTop: 8, paddingLeft: 19, borderTopWidth: 1, borderColor: p.line }}>{tail}</Text> : null}
    </View> : null}
  </Animated.View>;
}
function LaneScreen({ model, data, show, connected, active, rise, onOpen, onBack, onClose, onHero, heroHidden, projectTitle }: {
  projectTitle?: string; model: LaneCardViewModel; data: LaneData | null; show: ReturnType<typeof useWorkLaneShow>; connected: boolean; active: boolean; rise: boolean; onOpen: Open; onBack(): void; onClose(): void; onHero(b: Box): void; heroHidden: boolean;
}) {
  const lane = data?.lane ?? model.lane, cls = readableLaneClass(lane, laneWorking(model.lane)), muted = cls === 'parked';
  const members = data?.members ?? [], working = (data?.road ?? []).some(s => s.goalClass === 'working') || members.some(m => {
    const goal = data?.road.find(s => s.goal.goal_id === (m.goal_id ?? null));
    return readableItemKind(memberForGoal(m, !goal?.activityVerified || goal.goalClass === 'working')) === 'working';
  });
  const rail = useWorkingMotion(active, working, 1000), pulse = useWorkingMotion(active, working, 1800);
  const lead = new Set(data ? readableLeadGoals(lane, data.road).map(s => goalKey(s.goal.goal_id)) : []);
  const laneWord = laneDisplayWord(lane);
  const parkedDay = readableDay(lane.parked?.at);
  const age = parkedDay ? `${laneWord.toLowerCase()} ${parkedDay}` : lane.state === 'paused'
    ? [laneWord.toLowerCase(), readableAge(lane.state_at)].filter(Boolean).join(' · ') : ago(lane.progress_at);
  const sub = [laneWord, readableLaneWord(lane), age].filter(Boolean).join(' · ');
  const [finishedOpen, setFinishedOpen] = useState(false);
  const current = data?.road.filter(stop => stop.goalClass !== 'done') ?? [];
  const finished = data?.road.filter(stop => stop.goalClass === 'done') ?? [];
  const goalMembers = (goalId: string | null) => members.filter(m => (m.goal_id ?? null) === goalId);
  const stops = (group: LiveRoadStop[], animate: boolean) => group.map((stop, i) => {
    const items = goalMembers(stop.goal.goal_id);
    return <Stop key={goalKey(stop.goal.goal_id)} stop={stop} index={i} last={i === group.length - 1}
      expanded={lead.has(goalKey(stop.goal.goal_id))} members={items} complete={!!data?.complete} needsYou={items.some(hasQuestion)}
      muted={muted} motion={{ rail, pulse }} rise={animate} onOpen={onOpen} laneId={lane.lane_id} />;
  });
  return <>
    <Header hero={<LaneMark lane={lane} quiet={quietClass(cls)} size={34} />} title={lane.title} crumb={projectTitle} sub={sub} subTone={cls === 'working' ? p.green : undefined} onBack={onBack} onClose={onClose} onHero={onHero} heroHidden={heroHidden} />
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 56 }}>
      {!connected && !data ? <LeafText id="lanes-connection-wait" text="Waiting for connection" style={body} />
        : show.error ? <Pressable testID="lanes-detail-retry" accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }} onPress={show.retry}><Text style={{ ...body, color: p.yellow }}>{show.error} · Retry</Text></Pressable>
          : !data ? <LeafLoading id="lanes-map-members-loading" text="Loading lane" /> : <View testID="readable-lane">
            <QuestionDeckCard key={lane.lane_id} embedded laneId={lane.lane_id} laneStreams={[...(model.lane.lead ? [model.lane.lead.stream_id] : []), ...members.flatMap(m => (m.seats ?? []).map(s => s.stream_id))]}
              laneQuestionIds={members.flatMap(m => m.open_questions?.first_question_id ? [m.open_questions.first_question_id] : [])} />
            {lane.parked?.reason ? <Text testID="lane-parked-reason" style={{ ...body, fontSize: 16, lineHeight: 21, marginTop: 14 }}>{lane.parked.reason}</Text> : null}
            {!data.complete ? <LeafLoading id="lanes-members-paging" text="Loading more specs" /> : null}
            <View testID="lane-road" style={{ marginTop: 18 }}>{stops(current, rise)}
              {finished.length ? <Fold id="finished-goals" text={`Finished goals · ${finished.length}`} expanded={finishedOpen}
                onPress={() => setFinishedOpen(open => !open)} /> : null}
              {finishedOpen ? stops(finished, false) : null}
            </View>
            {data.finished.length ? <><Section name="Finished earlier" count={data.finished.length} />
              <ItemList id="finished-earlier" members={data.finished} cap={6} small closed="finished" pulse={pulse} onItem={(m, e) => onOpen({ kind: 'item', laneId: lane.lane_id, goalId: null, memberId: m.spec_id }, e)} /></> : null}
          </View>}
    </ScrollView>
  </>;
}

/* ---------- goal: every item it holds ---------- */
const GOAL_SECTIONS = (): Array<[string, ItemKind, string | undefined]> => [['Working now', 'working', p.green], ['Needs you', 'needs', p.yellow], ['In progress', 'in_progress', undefined], ['Blocked', 'blocked', p.yellow], ['Next up', 'next', undefined]];
function GoalScreen({ lane, stop, members, complete, show, goalShow, active, onOpen, onBack, onClose, onHero, heroHidden }: {
  lane: WorkLane; stop: LiveRoadStop; members: WorkLaneMember[]; complete: boolean; show: ReturnType<typeof useWorkLaneShow>; goalShow: ReturnType<typeof useWorkLaneShow>; active: boolean;
  onOpen: Open; onBack(): void; onClose(): void; onHero(b: Box): void; heroHidden: boolean;
}) {
  const projection = goalShow.data?.projection;
  const selected = projection?.selected_goal?.goal_id === stop.goal.goal_id ? projection.selected_goal : undefined;
  const detail = stop.goal.goal_id !== null ? selected ?? projection?.goals?.find(g => g.goal_id === stop.goal.goal_id) : undefined;
  const full: RoadStop = detail ? { ...stop, goal: { ...stop.goal, ...detail } } : stop, goal = full.goal;
  const goalMembers = members.map(member => memberForGoal(member, !stop.activityVerified || stop.goalClass === 'working'));
  const ordered = readableItemOrder(goalMembers), of = (kind: ItemKind) => ordered.filter(x => x.kind === kind).map(x => x.member);
  const needsYou = members.some(hasQuestion), working = stop.goalClass === 'working' || of('working').length > 0;
  const spark = useWorkingMotion(active, stop.goalClass === 'working', 2600), pulse = useWorkingMotion(active, working, 1800);
  const parked = selected?.parked;
  const word = parked ? null : readableStopWord(full, { expanded: true, needsYou });
  const unestimated = members.filter(m => m.status !== 'completed' && !m.estimate).length;
  const open = (m: WorkLaneMember, e: GestureResponderEvent) => onOpen({ kind: 'item', laneId: lane.lane_id, goalId: goal.goal_id, memberId: m.spec_id }, e);
  return <>
    <Header hero={<GoalRing stop={full} size={34} yellow={needsYou} spark={spark} />} title={goal.title} crumb={lane.title} sub={word?.text}
      subTone={word?.tone === 'yellow' ? p.yellow : word?.tone === 'green' ? p.green : undefined} onBack={onBack} onClose={onClose} onHero={onHero} heroHidden={heroHidden} />
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 56 }}>
      <View testID="readable-goal">
        {parked ? <Text testID="goal-parked-reason" style={{ ...body, fontSize: 16, lineHeight: 21, marginTop: 14 }}>
          {`Parked ${parked.at} · ${parked.reason}`}
        </Text> : null}
        {!complete ? <LeafLoading id="lanes-members-paging" text="Loading more specs" /> : null}
        {goalShow.error ? <Pressable testID="goal-detail-retry" accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }} onPress={goalShow.retry}><Text style={body}>{goalShow.error} · Retry</Text></Pressable> : null}
        {show.error ? <Pressable testID="lanes-detail-retry" accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }} onPress={show.retry}><Text style={body}>{show.error} · Retry</Text></Pressable> : null}
        {goal.total > 0 ? <View style={{ height: 8 }} /> : null}
        {goal.total > 0 ? <RoadBar testID="goal-bar" done={goal.done} total={goal.total} hatch={stop.goalClass === 'blocked'} label={` done${readableHours(goal.left_h) ? ` · ${readableHours(goal.left_h)}` : ''}`} />
          : <Text style={{ ...body, fontSize: 16, color: p.dim, marginTop: 14 }}>No items yet. The first one is not written.</Text>}
        {complete && unestimated ? <Text style={{ ...mono, textTransform: 'none', letterSpacing: 0.2, color: p.faint, marginTop: 6 }}>{unestimated} open {unestimated === 1 ? 'item has' : 'items have'} no estimate</Text> : null}
        {GOAL_SECTIONS().map(([name, kind, tone]) => of(kind).length ? <View key={name}><Section name={name} count={of(kind).length} tone={tone} />
          <ItemList id={`goal-${kind}`} members={of(kind)} cap={6} pulse={pulse} onItem={open} /></View> : null)}
        {of('later').length ? <><Section name="Later" count={of('later').length} /><ItemList id="goal-later" members={of('later')} cap={6} small pulse={pulse} onItem={open} /></> : null}
        {of('waiting').length ? <><Section name="Waiting" count={of('waiting').length} /><ItemList id="goal-waiting" members={of('waiting')} cap={6} small pulse={pulse} onItem={open} /></> : null}
        {of('done').length ? <><Section name="Done" count={of('done').length} /><ItemList id="goal-done" members={of('done')} cap={8} small closed="finished" pulse={pulse} onItem={open} /></> : null}
      </View>
    </ScrollView>
  </>;
}

/* ---------- item ---------- */
function ItemScreen({ member, members, crumb, onQuestion, onBack, onClose, onHero, heroHidden }: {
  member: WorkLaneMember; members: WorkLaneMember[]; crumb: string; onQuestion(): void; onBack(): void; onClose(): void; onHero(b: Box): void; heroHidden: boolean;
}) {
  const [passedOpen, setPassedOpen] = useState(false);
  const kind = readableItemKind(member), yellow = yellowKind(kind), trouble = readableTrouble(member), seats = readableSeatCount(member);
  const meta = [member.worked?.active_h != null ? `${member.worked.active_h.toFixed(1)}h worked` : null, seats].filter(Boolean).join(' · ');
  const open = (member.criteria ?? []).filter(c => c.disposition === 'open'), passed = (member.criteria ?? []).filter(c => c.disposition === 'done');
  const stage = readableItemStage(member);
  const sub = kind === 'done' ? [stage?.toLowerCase(), readableDay(member.progress_at)].filter(Boolean).join(' ') : ago(member.progress_at);
  const blocked = member.status === 'blocked' && !readableWaiting(member);
  const stageTone = blocked ? p.yellow : p.green;
  const event = member.latest_event;
  const latest = event && (!member.progress_at || Date.parse(event.at) > Date.parse(member.progress_at))
    ? `${({ review_passed: 'Review passed', review_failed: 'Review failed', reported_done: 'Lead reported done' })[event.kind]} · ${readableAge(event.at)} ago` : null;
  return <>
    <Header hero={<Badge kind="spec" tone={yellow ? p.yellow : kind === 'done' || kind === 'later' ? p.muted : p.green} />} title={memberTitle(member)} crumb={crumb} sub={sub}
      subTone={kind === 'working' ? p.green : undefined} onBack={onBack} onClose={onClose} onHero={onHero} heroHidden={heroHidden} />
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 56 }}>
      <View testID="readable-spec">
        {member.summary_line ? <Text style={{ ...body, fontSize: 16, lineHeight: 21, color: p.text, marginTop: 14 }}>{member.summary_line}</Text> : null}
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center', marginTop: 14 }}>{stage ? <Text style={{ ...label, color: stageTone, borderWidth: 1, borderColor: stageTone, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 }}>{stage}</Text> : null}{meta ? <Text style={mono}>{meta}</Text> : null}</View>
        {member.ac_total != null && member.ac_checked != null ? <RoadBar testID="spec-bar" done={member.ac_checked} total={member.ac_total} hatch={blocked} label={` checks${readableHours(member.estimate?.median) ? ` · ${readableHours(member.estimate?.median)}` : ''}`} /> : null}
        {trouble.length ? <Text style={{ ...body, color: p.yellow, marginTop: 8 }}>{trouble.join(' · ')}</Text> : null}
        {hasQuestion(member) ? <Pressable testID="spec-open-question" accessibilityRole="button" onPress={onQuestion} style={{ paddingVertical: 14 }}><Text style={{ ...titleStyle, color: p.yellow }}>●  {member.open_questions?.count} open {member.open_questions?.count === 1 ? 'question' : 'questions'}  ›</Text></Pressable> : null}
        {([['now', 'Now', member.status_line], ['latest', 'Latest', latest], ['waiting', 'Waiting', waitText(member)], ['review', 'Review', reviewText(member)], ['blocked', 'Reason', member.status === 'blocked' ? member.blocked_line : null], ['unblocks', 'Unblocks', member.unblocks?.map(x => x.title).join(', ')], ['next', 'Next', member.next_line], ['shipped', 'Shipped', member.shipped ? String(member.shipped.report_id ?? 'Verified') : null]] as const).map(([key, name, value]) => value ? <View key={key} testID={key === 'waiting' || key === 'review' || key === 'shipped' ? `spec-fact-${key}` : undefined} style={{ marginTop: 14, flexDirection: 'row', gap: 12 }}><Text style={{ ...label, width: 80, color: (key === 'blocked' && !readableWaiting(member)) || key === 'review' ? p.yellow : p.green }}>{name}</Text><Text style={{ ...body, flex: 1, color: p.text }}>{value}</Text></View> : null)}
        {member.ac_total ? <><Section name="Checks left" count={open.length} tone={p.green} />{open.map((c, i) => <Text key={i} style={{ ...body, color: p.text, paddingVertical: 6 }}>○  {c.title}</Text>)}
          {passed.length ? passedOpen ? passed.map((c, i) => <Text key={i} style={{ ...body, color: p.muted, paddingVertical: 6 }}>✓  {c.title}</Text>)
            : <Fold id="spec-passed-open" text={`Show ${passed.length} passed`} onPress={() => setPassedOpen(true)} /> : null}</> : null}
        <Recent entries={member.recent} members={members} />
      </View>
    </ScrollView>
  </>;
}

/* ---------- parked ---------- */
function ParkedScreen({ lanes, onOpen, onBack, onClose, onHero, heroHidden }: { lanes: LaneCardViewModel[]; onOpen: Open; onBack(): void; onClose(): void; onHero(b: Box): void; heroHidden: boolean }) {
  return <>
    <Header hero={<Badge kind="parked" tone={p.muted} />} title="Parked" sub={`${lanes.length} ${lanes.length === 1 ? 'lane' : 'lanes'} on hold`} onBack={onBack} onClose={onClose} onHero={onHero} heroHidden={heroHidden} />
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 56 }}>
      <View testID="readable-parked">{lanes.map(({ lane }, i) => <ParkedRow key={lane.lane_id} lane={lane} first={i === 0} onOpen={onOpen} />)}</View>
    </ScrollView>
  </>;
}
function ParkedRow({ lane, first, onOpen }: { lane: WorkLane; first: boolean; onOpen: Open }) {
  const mark = useRef<View>(null);
  const laneWord = laneDisplayWord(lane), parkedDay = readableDay(lane.parked?.at);
  const facts = [parkedDay ? `${laneWord.toLowerCase()} ${parkedDay}` : null, lane.goals_total != null ? `${lane.goals_total} ${lane.goals_total === 1 ? 'goal' : 'goals'}` : null,
    lane.items_open != null ? `${lane.items_open} ${lane.items_open === 1 ? 'item' : 'items'}` : null].filter(Boolean).join(' · ');
  return <Pressable testID={`parked-lane-${lane.lane_id}`} accessibilityRole="button" onPress={e => onOpen({ kind: 'lane', laneId: lane.lane_id }, e, { ref: mark, node: <LaneMark lane={lane} quiet size={34} /> })}
    style={{ flexDirection: 'row', gap: 12, paddingVertical: 15, borderTopWidth: first ? 0 : 1, borderColor: p.line }}>
    <View ref={mark} collapsable={false}><LaneMark lane={lane} quiet size={36} /></View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={{ ...titleStyle, fontSize: 18 }}>{lane.title}</Text>
      <Text style={{ ...mono, marginTop: 4 }}>{laneWord}</Text>
      {lane.parked?.reason ? <Text style={{ ...body, marginTop: 4 }}>{lane.parked.reason}</Text> : null}
      {facts ? <Text style={{ ...mono, marginTop: 8 }}>{facts}</Text> : null}
    </View>
  </Pressable>;
}

export default function ReadableLanes({ lanes, inventory, assistantName, connected, top, bottom, onClose, readShow, active = true }: {
  lanes: LaneCardViewModel[]; inventory?: WorkLanesInventory | null; assistantName: string; connected: boolean; top: number; bottom: number; onClose(): void; readShow?: ReadWorkLaneShow; active?: boolean;
}) {
  const reduceMotion = useReduceMotion();
  const stack = useScreenStack<Entry>({ kind: 'home' }, reduceMotion);
  const entries = stack.layers.map(layer => layer.value), current = stack.top.value;
  const laneId = entries.reduce<string | null>((id, e) => 'laneId' in e ? e.laneId : id, null);
  const goalId = entries.reduce<string | null | undefined>((id, e) => e.kind === 'goal' || e.kind === 'item' ? e.goalId : id, undefined);
  const selected = lanes.find(m => m.lane.lane_id === laneId);
  const show = useWorkLaneShow(laneId ?? '', connected, !!laneId, readShow, selected?.lane.detail_revision);
  const goalShow = useWorkLaneShow(laneId ?? '', connected, !!laneId && typeof goalId === 'string', readShow, selected?.lane.detail_revision, typeof goalId === 'string' ? goalId : undefined);
  const [expanded, setExpandedState] = useState<string | null>(null);
  const expandedModel = lanes.find(m => m.lane.lane_id === expanded);
  const expandShow = useWorkLaneShow(expanded ?? '', connected, !!expandedModel, readShow, expandedModel?.lane.detail_revision);
  const laneData = show.data?.lane_id === laneId ? show.data : null;
  const observed = useLaneMembers(selected?.members ?? [], laneData, show.requestEpoch);
  const liveRoad = useLiveGoalRoad(selected?.lane, laneData ? laneData.projection ?? selected?.lane : undefined, connected, readShow);
  const data: LaneData | null = useMemo(() => {
    if (!selected || !laneData) return null;
    const lane = laneData.projection ?? selected.lane, members = lane.no_spec_reason || selected.lane.no_spec_reason ? [] : observed;
    const defaultGoal = derivedDefaultGoal(lane, members, show.complete), road = liveRoad(readableRoad(lane, { defaultGoal }));
    const finished = defaultGoal && defaultGoal.total > 0 && !road.some(s => s.isDefault) ? members.filter(m => !m.goal_id && m.status === 'completed') : [];
    return { lane, road, members: members.filter(m => m.status !== 'deprecated' && m.terminal !== 'deprecated'), complete: show.complete, finished };
  }, [selected, laneData, observed, show.complete, liveRoad]);
  const classes = useMemo(() => new Map(lanes.map(m => [m.lane.lane_id, readableLaneClass(m.lane, laneWorking(m.lane))])), [lanes]);
  const setExpanded = (id: string | null) => {
    if (reduceMotion === false) LayoutAnimation.configureNext(LayoutAnimation.create(180, 'easeInEaseOut', 'opacity'));
    setExpandedState(id);
  };
  useEffect(() => { if (!active) setExpandedState(null); }, [active]);
  useEffect(() => { if (expanded && (!expandedModel || !laneNeedsYou(expandedModel.lane) || classes.get(expanded) === 'parked')) setExpandedState(null); }, [expanded, expandedModel, classes]);
  useEffect(() => { if (laneId && !selected) stack.reset({ kind: 'home' }); }, [laneId, selected]);
  useEffect(() => {
    if (current.kind === 'item' && show.complete && !(data?.members ?? []).some(m => m.spec_id === current.memberId)) stack.back();
  }, [current, show.complete, data]);
  const member = current.kind === 'item' ? data?.members.find(m => m.spec_id === current.memberId) : undefined;
  const stopFor = (id: string | null) => data?.road.find(s => s.goal.goal_id === id);
  const headerTitle = member ? memberTitle(member) : current.kind === 'goal' ? stopFor(current.goalId)?.goal.title ?? '' : current.kind === 'parked' ? 'Parked' : selected && current.kind === 'lane' ? selected.lane.title : assistantName;
  useVoiceSurface({ page_id: current.kind === 'item' ? 'spec' : current.kind === 'home' ? 'lanes' : current.kind, title: headerTitle,
    ...(member ? { entity_id: member.spec_id } : selected && current.kind !== 'home' ? { entity_id: selected.lane.lane_id } : {}) }, active, { priority: 1.5, bottom: bottom + 10, top: top + 72 });
  const open: Open = (entry, event, hero) => stack.open(entry, event, hero);
  const questionCard = (model: LaneCardViewModel) => {
    const members = expandShow.data?.lane_id === model.lane.lane_id ? expandShow.data.members : model.members;
    return <QuestionDeckCard key={model.lane.lane_id} embedded laneId={model.lane.lane_id} laneStreams={[...(model.lane.lead ? [model.lane.lead.stream_id] : []), ...members.flatMap(m => (m.seats ?? []).map(s => s.stream_id))]}
      laneQuestionIds={members.flatMap(m => m.open_questions?.first_question_id ? [m.open_questions.first_question_id] : [])} />;
  };
  const render = (layer: { key: number; value: Entry; animateIn: boolean }, state: { top: boolean; heroHidden: boolean }) => {
    const entry = layer.value, live = active && connected && state.top, chrome = { onBack: stack.back, onClose, onHero: (b: Box) => stack.heroAt(layer.key, { ...b, x: b.x + stack.offset.current.x, y: b.y + stack.offset.current.y }), heroHidden: state.heroHidden };
    if (entry.kind === 'home') return <Home reduceMotion={reduceMotion} lanes={lanes} classes={classes} inventory={inventory} assistantName={assistantName} connected={connected} active={live}
      expanded={expanded} setExpanded={setExpanded} questionCard={questionCard} onOpen={open} onClose={onClose} readShow={readShow} />;
    if (entry.kind === 'parked') return <ParkedScreen lanes={lanes.filter(m => classes.get(m.lane.lane_id) === 'parked')} onOpen={open} {...chrome} />;
    if (!selected) return null;
    if (entry.kind === 'lane') return <LaneScreen projectTitle={inventory?.projects?.find(p => p.project_id === selected.lane.project_id && p.lanes.includes(selected.lane.lane_id))?.title} model={selected} data={data} show={show} connected={connected} active={live} rise={layer.animateIn} onOpen={open} {...chrome} />;
    const stop = stopFor(entry.goalId);
    if (entry.kind === 'goal') return stop && data ? <GoalScreen lane={data.lane} stop={stop} members={data.members.filter(m => (m.goal_id ?? null) === entry.goalId)} complete={data.complete}
      show={show} goalShow={goalShow} active={live} onOpen={open} {...chrome} /> : <LaneScreen projectTitle={inventory?.projects?.find(p => p.project_id === selected.lane.project_id && p.lanes.includes(selected.lane.lane_id))?.title} model={selected} data={data} show={show} connected={connected} active={false} rise={false} onOpen={open} {...chrome} />;
    const item = data?.members.find(m => m.spec_id === entry.memberId);
    if (!item) return null;
    return <ItemScreen member={item} members={data!.members} crumb={stop?.goal.title ?? selected.lane.title} {...chrome}
      onQuestion={() => { laneQuestionCardStore(selected.lane.lane_id).show(); stack.backTo(stack.layers.findIndex(l => l.value.kind === 'lane') + 1); }} />;
  };
  return <View testID="lanes-overlay" style={{ flex: 1, backgroundColor: p.ink }}><Starfield />
    <View style={{ flex: 1, marginTop: top, marginBottom: bottom }}><StackView stack={stack} render={render} /></View>
  </View>;
}
