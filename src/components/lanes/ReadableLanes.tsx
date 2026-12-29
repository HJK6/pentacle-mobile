import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import {
  derivedDefaultGoal, laneSliceCount, laneSliceGroups, laneSliceStateLine, readableAge, readableCheckEvent, readableChecks, readableDay, readableHomeCounts, readableItemHours, readableItemKind, readableItemOrder, readableItemStage, readableLaneClass,
  projectDotAt, readableLastActivity, readableMapLanes, readableLaneEntries, readableLaneSections, readableLaneWord, readableQueuedLine,
  readableRoad, readableSeatCount, readableSentence, readableTrouble, readableUnassigned, readableWaiting, readableWaitDetails,
  type GoalClass, type ItemKind, type LaneClass, type LaneSlice, type LaneSlices, type RoadStop, type WorkLane, type WorkLaneFeedRow, type WorkLaneMember, type WorkLaneRecent, type WorkLanesInventory,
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
import { ProgressRing, Target } from './GoalProgress';
import { ItemMark, RoadBar, SegBar } from './RoadMarks';
import { StackView, useScreenStack, type Box } from './LanesStack';
import { useReduceMotion, useWorkingMotion } from './useWorkingMotion';
import { useWorkLaneShow, type ReadWorkLaneShow } from './useWorkLaneShow';
import { useLaneMembers } from './useLaneMembers';
import { useLiveGoalRoad, type LiveRoadStop } from './useLiveGoalRoad';
import { GoalHolds, UpdatesList, UpdatesTile } from './LaneUpdates';
import { markShown, useGoalHolds, type LaneFeed, type MarkLaneUpdates, type ReadLaneUpdates } from './useLaneUpdates';
import {
  cardLeadGoals, finishedFacts, fullGoal, goalDay, goalFacts, goalHours, goalMeta, goalSegments, laneCounts, laneHours, laneSegments, type Segments,
} from './laneValues';

type Entry = { kind: 'home' } | { kind: 'lane'; laneId: string } | { kind: 'updates'; laneId: string | null }
  | { kind: 'goal'; laneId: string; goalId: string | null } | { kind: 'item'; laneId: string; goalId: string | null; memberId: string };
type Open = (entry: Entry, event?: GestureResponderEvent, hero?: { node: React.ReactNode; ref: React.RefObject<View | null> }) => void;
type Motion = { phase: import('react-native').Animated.Value; moving: boolean };
/** A screen reports the update lines it shows and the scope of the list its tile opens (spec rule 15). */
type Shown = (rows: ReadonlyArray<WorkLaneFeedRow | null | undefined>, list?: string) => void;
const titleStyle = { ...body, get color() { return p.text; }, fontFamily: Fonts.rajdhani.bold, fontSize: 16 };
const memberTitle = (member: WorkLaneMember) => member.title || member.spec_id;
const hasQuestion = (member: WorkLaneMember) => (member.open_questions?.count ?? 0) > 0;
const ago = (at: string | null | undefined) => { const age = readableAge(at); return age ? `${age} ago` : null; };
const goalKey = (goalId: string | null) => goalId ?? 'default';
const yellowKind = (kind: ItemKind) => kind === 'blocked' || kind === 'needs';
const quietClass = (cls: LaneClass) => cls === 'idle' || cls === 'paused' || cls === 'parked';
/** A fresh nonworking goal rules out stale member execution from an older detail page. */
function memberForGoal(member: WorkLaneMember, working: boolean): WorkLaneMember {
  if (working) return member;
  return { ...member,
    seats: member.seats?.map(seat => seat.activity === 'working' ? { ...seat, activity: 'idle' } : seat),
    lead_seat: member.lead_seat?.activity === 'working' ? { ...member.lead_seat, activity: 'idle' } : member.lead_seat };
}
/** Goal classes in the order the lane screen groups them. */
const GOAL_GROUPS: Array<[GoalClass, string]> = [['working', 'Working now'], ['moving', 'In progress'], ['blocked', 'Blocked'], ['queued', 'Up next'], ['waiting', 'Waiting']];
const GOAL_MARK: Record<GoalClass, ItemKind> = { working: 'working', moving: 'in_progress', blocked: 'blocked', waiting: 'waiting', queued: 'next', done: 'done' };
const fraction = (s: Segments | null) => s?.total ? s.done / s.total : 0;

/* ---------- shared parts ---------- */
function Header({ hero, title, crumb, sub, subTone, onBack, onClose, onHero, heroHidden }: {
  hero: React.ReactNode; title: string; crumb?: string | null; sub?: string | null; subTone?: string; onBack?(): void; onClose?(): void; onHero?(box: Box): void; heroHidden?: boolean;
}) {
  // The one horizontal rule on these screens, under the header where the page scrolls beneath it.
  return <View testID="lanes-header" style={{ paddingHorizontal: 14, paddingBottom: 12, borderBottomWidth: 1, borderColor: p.line, flexDirection: 'row', alignItems: 'center', gap: 9 }}>
    {onBack ? <Pressable testID="lanes-back" accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} hitSlop={6} style={{ width: 32, height: 44, alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: p.line, alignItems: 'center', justifyContent: 'center' }}><Icon kind="back" /></View></Pressable> : null}
    <View testID="lanes-header-hero" onLayout={e => onHero?.(e.nativeEvent.layout)} style={{ opacity: heroHidden ? 0 : 1 }}>{hero}</View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text testID="readable-header-title" numberOfLines={2} style={{ ...titleStyle, fontSize: 18, lineHeight: 21 }}>{title}</Text>
      {crumb || sub ? <Text testID="readable-header-sub" numberOfLines={1} style={{ ...mono, letterSpacing: 0.8, marginTop: 2, textTransform: 'uppercase' }}>{crumb ? <Text>{crumb}</Text> : null}{crumb && sub ? ' · ' : null}{sub ? <Text style={{ color: subTone ?? p.muted }}>{sub}</Text> : null}</Text> : null}
    </View>
    <HeaderVoiceMic />
    {onClose && <Pressable testID="lanes-close" accessibilityRole="button" accessibilityLabel="Close lanes" onPress={onClose} hitSlop={6} style={{ width: 32, height: 44, alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: p.line, alignItems: 'center', justifyContent: 'center' }}><Icon kind="close" /></View></Pressable>}
  </View>;
}
function Badge({ kind, tone }: { kind: 'spec' | 'home'; tone: string }) {
  return <View style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 1.5, borderColor: tone, alignItems: 'center', justifyContent: 'center' }}>
    {kind === 'home' ? <MachineSigil kind="djinni" size={20} color={tone} /> : <Icon kind={kind} size={17} color={p.text} />}
  </View>;
}
/** A lane's badge: its icon inside the arc of its goals done. */
function LaneBadge({ lane, size, quiet }: { lane: WorkLane; size: number; quiet?: boolean }) {
  return <ProgressRing testID={`lane-badge-${lane.lane_id}`} size={size} fraction={fraction(laneSegments(lane))} color={quiet ? p.muted : p.green} muted={quiet}>
    <LaneIcon lane={lane} size={size * 0.5} color={quiet ? p.muted : p.text} />
  </ProgressRing>;
}
/** Groups are set apart by their label and by space, never by a rule. */
function Section({ name, count, tone = p.muted }: { name: string; count?: number; tone?: string }) {
  return <Text testID={`readable-section-${name.toLowerCase().replace(/\s+/g, '-')}`} style={{ ...label, color: tone, letterSpacing: 1.6, fontSize: 10, marginTop: 26, marginBottom: 2 }}>{name}{count != null ? ` · ${count}` : ''}</Text>;
}
function Fold({ id, text, count, onPress, expanded }: { id: string; text: string; count?: number; onPress(): void; expanded?: boolean }) {
  return <Pressable testID={id} accessibilityRole="button" accessibilityState={expanded === undefined ? undefined : { expanded }} onPress={onPress} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
    <Text style={{ ...body, fontSize: 15.5, color: expanded ? p.muted : p.dim, flex: 1 }}>{text}</Text>
    {count != null ? <Text style={{ ...mono, fontSize: 10.5 }}>{count}</Text> : null}
    <View style={expanded ? { transform: [{ rotate: '90deg' }] } : undefined}><Icon kind="chevron" size={13} color={p.muted} /></View>
  </Pressable>;
}
function QuestionMark({ testID }: { testID?: string }) {
  return <View testID={testID} style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: p.yellow, alignItems: 'center', justifyContent: 'center' }}>
    <Text allowFontScaling={false} style={{ fontFamily: Fonts.rajdhani.bold, fontSize: 13, lineHeight: 18, color: p.onYellow }}>?</Text></View>;
}
/** Bar, count, hours left and the likely day on one line. In a list (`cols`) bars share one width and the day sits at the right. */
function Meter({ segments, unit, hours, day, cols, hatch, testID }: { segments: Segments; unit?: string; hours?: string | null; day?: string | null; cols?: boolean; hatch?: boolean; testID?: string }) {
  if (!segments.total) return <Text testID={testID ? `${testID}-empty` : undefined} style={{ ...mono, marginTop: 4 }}>no items yet</Text>;
  const dayText = day ? <Text style={{ color: hatch ? p.muted : p.green }}>{day}</Text> : null;
  return <View testID={testID} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }}>
    <SegBar testID={testID ? `${testID}-bar` : undefined} {...segments} width={cols ? 92 : undefined} />
    <Text testID={testID ? `${testID}-label` : undefined} numberOfLines={1} style={{ ...mono, fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', ...(cols ? { flex: 1 } : {}) }}>
      <Text style={{ color: p.dim }}>{segments.done}/{segments.total}</Text>{unit ? ` ${unit}` : ''}{hours ? ` · ${hours}` : ''}{dayText && !cols ? <> · {dayText}</> : null}</Text>
    {cols && dayText ? <Text style={{ ...mono, fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase' }}>{dayText}</Text> : null}
  </View>;
}
/** The goal screen's item row: mark, title, age or estimate, one sentence, and its checks while it is open. */
function ItemRow({ member, pulse, onPress }: { member: WorkLaneMember; pulse: Motion; onPress(e: GestureResponderEvent): void }) {
  // A blocked row says where the item stands; its reason is the goal's Blocked on fact.
  const kind = readableItemKind(member), line = kind === 'later' || kind === 'waiting' ? readableQueuedLine(member) ?? member.status_line ?? null
    : kind === 'blocked' ? member.status_line || readableSentence(member) : readableSentence(member);
  const sentence = [readableUnassigned(member), line].filter(Boolean).join(' · '), hours = readableItemHours(member);
  const done = kind === 'done', notStarted = kind === 'next' || kind === 'later';
  const right = done ? finishedFacts(member) : notStarted ? hours?.replace(' left', '') ?? null : readableAge(member.progress_at);
  const checks = !done && !notStarted && member.ac_total ? member.ac_total : 0;
  return <Pressable testID={`spec-row-${member.spec_id}`} accessibilityRole="button" onPress={onPress} style={{ flexDirection: 'row', gap: 10, paddingVertical: done ? 7 : 12, minHeight: 44 }}>
    <ItemMark kind={kind} testID={`item-mark-${member.spec_id}-${kind}`} pulse={kind === 'working' && pulse.moving ? pulse.phase : null} />
    <View style={{ flex: 1, minWidth: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
        <Text numberOfLines={2} style={{ flex: 1, fontFamily: done ? Fonts.rajdhani.medium : Fonts.rajdhani.bold, fontSize: done ? 15 : 16, lineHeight: 19, color: done ? p.dim : p.text }}>{memberTitle(member)}</Text>
        {right ? <Text testID={`spec-right-${member.spec_id}`} style={{ ...mono, letterSpacing: 0.6, textTransform: 'uppercase', color: kind === 'working' ? p.green : p.muted }}>{right}</Text> : null}
      </View>
      {!done && sentence ? <Text style={{ ...body, fontSize: 15, marginTop: 3, color: yellowKind(kind) ? p.yellow : p.dim }}>{sentence}</Text> : null}
      {checks ? <RoadBar testID={`spec-checks-${member.spec_id}`} done={member.ac_checked ?? 0} total={checks} hatch={kind === 'blocked'} width={96}
        label={` checks${hours ? ` · ${hours}` : ''}`} /> : null}
    </View>
  </Pressable>;
}
/** A list that really opens: the first `cap` rows, then the rest in place. */
function ItemList({ id, members, cap, pulse, onItem }: { id: string; members: WorkLaneMember[]; cap: number; pulse: Motion; onItem(m: WorkLaneMember, e: GestureResponderEvent): void }) {
  const [all, setAll] = useState(false);
  return <>{(all ? members : members.slice(0, cap)).map(m => <ItemRow key={m.spec_id} member={m} pulse={pulse} onPress={e => onItem(m, e)} />)}
    {members.length > cap && !all ? <Fold id={`${id}-more`} text={`Show ${members.length - cap} more`} onPress={() => setAll(true)} /> : null}</>;
}
function Recent({ entries, members }: { entries?: WorkLaneRecent[]; members: WorkLaneMember[] }) {
  if (!entries?.length) return null;
  return <><Section name="Recent" />{entries.map((entry, index) => {
    const member = members.find(m => m.spec_id === entry.spec_id);
    const text = entry.kind === 'note' ? entry.text : entry.kind === 'checks' ? readableCheckEvent(entry) : entry.kind === 'done' ? member ? `✓ ${memberTitle(member)}` : null : entry.text ? `Blocked · ${entry.text}` : 'Blocked';
    if (!text) return null;
    return <Text key={`${entry.at}-${entry.spec_id}-${index}`} style={{ ...body, paddingVertical: 4 }}>{text}{readableAge(entry.at) ? ` · ${readableAge(entry.at)}` : ''}</Text>;
  })}</>;
}
function GoalBadge({ stop, size }: { stop: RoadStop; size: number }) {
  const { goal, goalClass } = stop, tone = goalClass === 'blocked' ? p.yellow : goalClass === 'queued' || goalClass === 'waiting' ? p.muted : p.green;
  return <ProgressRing testID={`goal-badge-${goalKey(goal.goal_id)}`} size={size} fraction={goal.total ? goal.done / goal.total : 0} color={tone} muted={goalClass === 'queued'}>
    <Target size={size * 0.46} color={goalClass === 'queued' ? p.muted : p.text} />
  </ProgressRing>;
}

/* ---------- home ---------- */
function LaneCard({ model, cls, classWord, feed, onOpen }: { model: LaneCardViewModel; cls: LaneClass; classWord?: string; feed: LaneFeed | null; onOpen: Open }) {
  const lane = model.lane, quiet = quietClass(cls), mark = useRef<View>(null), segments = laneSegments(lane);
  const age = [classWord, readableLaneWord(lane), readableAge(cls === 'paused' ? lane.state_at : lane.progress_at)].filter(Boolean).join(' · ');
  // Lead goals come from the inventory previews alone; home makes no show request.
  const lead = feed ? cardLeadGoals(lane) : [];
  const open = (e: GestureResponderEvent) => onOpen({ kind: 'lane', laneId: lane.lane_id }, e, { ref: mark, node: <LaneBadge lane={lane} quiet={quiet} size={34} /> });
  return <View testID={`lane-card-${lane.lane_id}`}><Pressable testID={`lane-row-${lane.lane_id}`} accessibilityRole="button" onPress={open} style={{ flexDirection: 'row', gap: 12, paddingVertical: 14 }}>
    <View ref={mark} collapsable={false}><LaneBadge lane={lane} quiet={quiet} size={36} /></View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text numberOfLines={2} style={{ ...titleStyle, fontSize: 18, lineHeight: 21, flexShrink: 1 }}>{lane.title}</Text>
        {laneNeedsYou(lane) ? <QuestionMark testID={`lane-question-${lane.lane_id}`} /> : null}
        <View style={{ flex: 1 }} />
        {age ? <Text style={{ ...mono, letterSpacing: 0.6, textTransform: 'uppercase', color: cls === 'working' ? p.green : p.muted }}>{age}</Text> : null}
      </View>
      <Text testID={`lane-line-${lane.lane_id}`} style={{ ...body, fontSize: 15.5, lineHeight: 19, marginTop: 2 }}>{lane.latest_update?.text ?? laneDisplayWord(lane)}</Text>
      {segments ? <Meter testID={`lane-meter-${lane.lane_id}`} segments={segments} unit="goals" hours={laneHours(lane)} /> : null}
      {lead.map(stop => { const blocked = stop.goalClass === 'blocked', left = goalHours(stop.goal), day = goalDay(stop);
        const hours = left?.endsWith(' left') ? left.slice(0, -5) : left; // the card's short form: "~6h · Today"
        return <View key={goalKey(stop.goal.goal_id)} testID={`lane-goal-line-${lane.lane_id}-${goalKey(stop.goal.goal_id)}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 7 }}>
          <ItemMark kind={GOAL_MARK[stop.goalClass]} halo />
          <Text numberOfLines={1} style={{ ...body, fontSize: 15.5, flex: 1, color: stop.goalClass === 'working' ? p.text : p.dim }}>{stop.goal.title}</Text>
          <Text style={{ ...mono, fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', color: blocked ? p.yellow : p.muted }}>
            {blocked ? 'blocked' : <>{hours}{hours && day ? ' · ' : ''}{day ? <Text style={{ color: p.green }}>{day}</Text> : null}</>}</Text>
        </View>; })}
    </View>
  </Pressable></View>;
}
/** A folded lane: badge, title, its question mark and its age or parked day. */
function LaneFoldRow({ lane, cls, onOpen }: { lane: WorkLane; cls: LaneClass; onOpen: Open }) {
  const mark = useRef<View>(null), when = cls === 'parked' ? readableDay(lane.parked?.at) : readableAge(readableLastActivity(lane, cls));
  return <Pressable testID={`lane-fold-row-${lane.lane_id}`} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 7 }}
    onPress={e => onOpen({ kind: 'lane', laneId: lane.lane_id }, e, { ref: mark, node: <LaneMark lane={lane} quiet size={34} /> })}>
    <View ref={mark} collapsable={false}><LaneMark lane={lane} quiet size={26} /></View>
    <Text numberOfLines={1} style={{ ...body, fontSize: 15.5, color: p.dim, flexShrink: 1 }}>{lane.title}</Text>
    {laneNeedsYou(lane) ? <QuestionMark testID={`lane-question-${lane.lane_id}`} /> : null}
    <View style={{ flex: 1 }} />
    {when ? <Text style={{ ...mono, letterSpacing: 0.6, textTransform: 'uppercase' }}>{when}</Text> : null}
  </Pressable>;
}
function Home({ lanes, classes, inventory, assistantName, connected, active, feed, shown, onOpen, onClose, reduceMotion }: {
  reduceMotion: boolean | null; lanes: LaneCardViewModel[]; classes: Map<string, LaneClass>; inventory?: WorkLanesInventory | null; assistantName: string; connected: boolean; active: boolean;
  feed: LaneFeed | null; shown: Shown; onOpen: Open; onClose?(): void;
}) {
  const { width } = useWindowDimensions();
  const counts = readableHomeCounts(lanes.map(m => classes.get(m.lane.lane_id)!));
  const needs = lanes.filter(m => classes.get(m.lane.lane_id) !== 'parked' && (m.waitingOnYou > 0 || laneNeedsYou(m.lane))).length;
  const parked = lanes.filter(m => classes.get(m.lane.lane_id) === 'parked');
  const anyWorking = lanes.some(m => classes.get(m.lane.lane_id) === 'working');
  const mapMotion = useWorkingMotion(active, anyWorking, 1100);
  const map = readableMapLanes(lanes.map(model => ({ model, lane: model.lane, cls: classes.get(model.lane.lane_id)!, question: model.waitingOnYou > 0 || laneNeedsYou(model.lane) })));
  const node = ({ model, cls, question }: (typeof map.inner)[number]): ConstellationNode => {
    const busy = cls === 'working' || cls === 'moving', age = readableAge(readableLastActivity(model.lane, cls));
    return { id: model.lane.lane_id, title: model.lane.title, lane: model.lane, kind: cls === 'working' ? 'working' : busy ? 'moving' : 'quiet',
      state: busy && age ? `${age} ago` : '', question,
      onPress: (e, ring) => onOpen({ kind: 'lane', laneId: model.lane.lane_id }, e, { ref: ring, node: <LaneMark lane={model.lane} quiet={quietClass(cls)} size={34} /> }) };
  };
  const [quietOpen, setQuietOpen] = useState(false), [parkedOpen, setParkedOpen] = useState(false);
  // +N scrolls the list so the top-most card it counts sits at the top; a quiet lane opens its fold and scrolls to it.
  const scroll = useRef<ScrollView>(null), foldsTop = useRef<number | undefined>(undefined), sectionTop = useRef(new Map<string, number>()), groupTop = useRef(new Map<string, number>()), groupBodyTop = useRef(new Map<string, number>()), cardTop = useRef(new Map<string, { section: string; y: number; projectId?: string }>());
  const projectEntries = useMemo(() => readableLaneEntries({projects: inventory?.projects ?? []}, lanes.map(model => ({model, lane: model.lane, cls: classes.get(model.lane.lane_id)!, question: model.waitingOnYou > 0 || laneNeedsYou(model.lane)}))), [lanes, classes, inventory?.projects]);
  const held = useRef<ReturnType<typeof readableLaneSections<typeof projectEntries[number]['lanes'][number]>> | undefined>(undefined), wasActive = useRef(active);
  if (active && !wasActive.current) held.current = undefined;
  wasActive.current = active;
  const sections = readableLaneSections(projectEntries, held.current); held.current = sections;
  const quietLanes = [...sections[2].entries, ...sections[3].entries].flatMap(entry => entry.lanes);
  const toCards = (ids: string[]) => {
    const quietHit = ids.some(id => quietLanes.some(m => m.lane.lane_id === id));
    if (quietHit) setQuietOpen(true);
    const tops = [...(quietHit && foldsTop.current !== undefined ? [foldsTop.current] : []), ...ids.flatMap(id => { const c = cardTop.current.get(id), s = c && sectionTop.current.get(c.section); return c && s !== undefined ? [s + c.y + (c.projectId ? (groupTop.current.get(c.projectId) ?? 0) + (groupBodyTop.current.get(c.projectId) ?? 0) : 0)] : []; })];
    if (tops.length) scroll.current?.scrollTo({ y: Math.max(0, Math.min(...tops) - 8), animated: true });
  };
  // Inside a project's group a lane whose class differs from the group's says its class first.
  const words: Partial<Record<LaneClass, string>> = { working: 'working', moving: 'in progress', idle: 'idle', paused: 'paused' };
  const card = (member: typeof projectEntries[number]['lanes'][number], section: string, projectId?: string, groupClass?: LaneClass) =>
    <View key={member.model.lane.lane_id} onLayout={e => cardTop.current.set(member.model.lane.lane_id, { section, y: e.nativeEvent.layout.y, projectId })}>
      <LaneCard model={member.model} cls={member.cls} classWord={groupClass && groupClass !== member.cls ? words[member.cls] : undefined} feed={feed} onOpen={onOpen} /></View>;
  const cards = (group: typeof projectEntries, section: string) => group.map(entry => {
    if (!entry.project) return card(entry.lanes[0], section);
    const project = entry.project, tone = quietClass(entry.cls) ? p.muted : p.green;
    return <View testID={`readable-project-${entry.id}`} key={entry.id} onLayout={e => groupTop.current.set(entry.id, e.nativeEvent.layout.y)}>
      <View style={{flexDirection:'row',alignItems:'center',gap:20,paddingLeft:8,marginTop:12}}>
        <View testID={`readable-project-mark-${entry.id}`} style={{width:20,height:20,borderWidth:1,borderColor:tone,borderRadius:10,alignItems:'center',justifyContent:'center'}}>
          <LaneIcon lane={{icon:project.icon}} size={12} color={tone} />
          <Svg pointerEvents="none" width={38} height={38} style={{position:'absolute',left:-9,top:-9}}><Circle testID={`readable-project-ring-${entry.id}`} cx={19} cy={19} r={17} stroke={tone} strokeDasharray={[1.5,3.5]} fill="none" /></Svg>
          {entry.lanes.map((member,i)=>{const point=projectDotAt({x:0,y:-1},20,i,entry.lanes.length), busy=member.cls==='working'||member.cls==='moving', color=member.question?p.yellow:busy?p.green:p.muted;
            return <View key={member.lane.lane_id} testID={`readable-project-dot-${member.lane.lane_id}`} style={{position:'absolute',left:10+point.x-3,top:10+point.y+1-3,width:6,height:6,borderRadius:3,borderWidth:busy||member.question?0:1,borderColor:color,backgroundColor:busy||member.question?color:'transparent'}} />;})}
        </View>
        <Text style={{...titleStyle,flex:1}}>{project.title}</Text><Text testID={`readable-project-age-${entry.id}`} style={mono}>{readableAge(entry.stamp)}</Text>
      </View>
      <View testID={`readable-project-cards-${entry.id}`} onLayout={e => groupBodyTop.current.set(entry.id,e.nativeEvent.layout.y)} style={{flexDirection:'row'}}><View testID={`readable-project-line-${entry.id}`} style={{width:2,opacity:0.3,backgroundColor:tone,marginLeft:9,marginRight:11}} />
        <View style={{flex:1}}>{entry.lanes.map(member => card(member, section, entry.id, entry.cls))}</View></View>
    </View>;
  });
  const latest = inventory?.latest_update ?? null;
  shown([latest], 'all');
  const sub = [`${counts.working} working`, counts.moving ? `${counts.moving} in progress` : null, needs ? `${needs} needs you` : null, `${counts.quiet} quiet`].filter(Boolean).join(' · ');
  return <>
    <Header hero={<Badge kind="home" tone={p.green} />} title={onClose ? assistantName : 'Atlas'} sub={sub} onClose={onClose} />
    {inventory?.work_index?.available === false ? <Text testID="lanes-index-banner" style={{ ...mono, color: p.muted, paddingHorizontal: 16, paddingTop: 6 }}>DATA AS OF {inventory.work_index.snapshot_at || 'unknown'}</Text> : null}
    <ScrollView ref={scroll} testID="readable-lanes-scroll" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 56 }}>
      <View testID="readable-home">
        <View testID="readable-home-map" style={{ marginHorizontal: -16, alignItems: 'center' }}>
          <LanesConstellation width={Math.min(width, 440)} inner={map.inner.map(node)} extra={map.extra.map(node)} quiet={map.quiet.map(node)}
            assistantName={assistantName} motion={mapMotion} entries={projectEntries} reduceMotion={reduceMotion} onMore={toCards} />
        </View>
        {feed ? <UpdatesTile id="updates-tile-all" count={inventory?.updates_new ?? 0} row={latest} sub={latest?.lane_title} onPress={e => onOpen({ kind: 'updates', laneId: null }, e)} /> : null}
        {connected && lanes.length === 0 ? <Text style={{ ...body, marginTop: 16 }}>No open lanes</Text> : null}
        {([['Working now', sections[0].entries, p.green], ['In progress', sections[1].entries, p.muted]] as const)
          .map(([name, group, tone]) => group.length ? <View key={name} testID={`readable-group-${name.toLowerCase().replace(/\s+/g, '-')}`} onLayout={e => sectionTop.current.set(name, e.nativeEvent.layout.y)}>
            <Section name={name} count={group.length} tone={tone} />{cards(group, name)}</View> : null)}
        <View testID="readable-home-folds" onLayout={e => { foldsTop.current = e.nativeEvent.layout.y; }} style={{ marginTop: 18 }}>
          {quietLanes.length ? <><Fold id="fold-quiet" text="Quiet lanes" count={quietLanes.length} expanded={quietOpen} onPress={() => setQuietOpen(open => !open)} />
            {quietOpen ? <View testID="fold-quiet-rows" style={{ paddingBottom: 6 }}>{quietLanes.map(m => <LaneFoldRow key={m.lane.lane_id} lane={m.lane} cls={m.cls} onOpen={onOpen} />)}</View> : null}</> : null}
          {parked.length ? <><Fold id="fold-parked" text="Parked lanes" count={parked.length} expanded={parkedOpen} onPress={() => setParkedOpen(open => !open)} />
            {parkedOpen ? <View testID="fold-parked-rows" style={{ paddingBottom: 6 }}>{parked.map(m => <LaneFoldRow key={m.lane.lane_id} lane={m.lane} cls="parked" onOpen={onOpen} />)}</View> : null}</> : null}
        </View>
      </View>
    </ScrollView>
  </>;
}

/* ---------- lane: its goals by state ---------- */
type LaneData = { lane: WorkLane; road: LiveRoadStop[]; members: WorkLaneMember[]; complete: boolean; finished: WorkLaneMember[]; slices: LaneSlices | null };
function GoalRow({ stop, onOpen, laneId }: { stop: LiveRoadStop; onOpen: Open; laneId: string }) {
  const { goal, goalClass } = stop, key = goalKey(goal.goal_id), ring = useRef<View>(null), age = readableAge(goal.progress_at);
  const line = fullGoal(stop).latest_update?.text ?? fullGoal(stop).summary_line;
  return <Pressable testID={`goal-head-${key}`} accessibilityRole="button" style={{ flexDirection: 'row', gap: 10, paddingVertical: 12 }}
    onPress={e => onOpen({ kind: 'goal', laneId, goalId: goal.goal_id }, e, { ref: ring, node: <GoalBadge stop={stop} size={34} /> })}>
    <View ref={ring} collapsable={false} style={{ paddingTop: 1 }}><ItemMark kind={GOAL_MARK[goalClass]} halo testID={`goal-mark-${key}-${goalClass}`} /></View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
        <Text numberOfLines={2} style={{ flex: 1, fontFamily: Fonts.rajdhani.bold, fontSize: 16.5, lineHeight: 20, color: goalClass === 'queued' ? p.dim : p.text }}>{goal.title}</Text>
        {age ? <Text style={{ ...mono, letterSpacing: 0.6, textTransform: 'uppercase', color: goalClass === 'working' ? p.green : p.muted }}>{age}</Text> : null}
      </View>
      {line ? <Text testID={`goal-line-${key}`} style={{ ...body, fontSize: 15, lineHeight: 19, marginTop: 3, color: goalClass === 'blocked' ? p.yellow : p.dim }}>{line}</Text> : null}
      <Meter testID={`goal-meter-${key}`} segments={goalSegments(goal)} hours={goalHours(goal)} day={goalDay(stop)} hatch={goalClass === 'waiting'} cols />
    </View>
  </Pressable>;
}
function FoldedGoals({ id, label: name, stops, word, onOpen, laneId }: { id: string; label: string; stops: LiveRoadStop[]; word: (stop: LiveRoadStop) => string; onOpen: Open; laneId: string }) {
  const [open, setOpen] = useState(false);
  if (!stops.length) return null;
  return <><Fold id={id} text={name} count={stops.length} expanded={open} onPress={() => setOpen(o => !o)} />
    {open ? <View testID={`${id}-rows`} style={{ paddingBottom: 6 }}>{stops.map(stop => <Pressable key={goalKey(stop.goal.goal_id)} testID={`${id}-row-${goalKey(stop.goal.goal_id)}`} accessibilityRole="button"
      onPress={e => onOpen({ kind: 'goal', laneId, goalId: stop.goal.goal_id }, e)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7 }}>
      <ItemMark kind={stop.goalClass === 'done' ? 'done' : 'later'} /><Text numberOfLines={1} style={{ ...body, fontSize: 15, color: p.dim, flex: 1 }}>{stop.goal.title}</Text>
      <Text style={{ ...mono, letterSpacing: 0.6, textTransform: 'uppercase' }}>{word(stop)}</Text></Pressable>)}</View> : null}</>;
}
const parkedGoal = (stop: LiveRoadStop) => stop.goalClass !== 'done' && !!stop.goal.parked_at;
const finishedWord = (stop: LiveRoadStop) => { const day = readableDay(stop.goal.progress_at); return day ? `done ${day}` : 'done'; };
/** The heading's top padding; the open slice's accent line starts level with the name. */
const SLICE_PAD = 8;
/**
 * One slice: a heading with its name, count and state line, closed until tapped. Opened, its open goals as today's rows in
 * state order and its own Parked and Finished folds, beside a thin accent line that ends with its last drawn row.
 */
function SliceGoals({ slice, stops, expanded, onToggle, onOpen, laneId }: { slice: LaneSlice; stops: LiveRoadStop[]; expanded: boolean; onToggle(): void; onOpen: Open; laneId: string }) {
  const id = slice.slice_id, count = laneSliceCount(stops.length);
  const line = laneSliceStateLine(stops.map(stop => parkedGoal(stop) ? 'parked' : stop.goalClass));
  const open = GOAL_GROUPS.flatMap(([cls]) => stops.filter(stop => stop.goalClass === cls && !stop.goal.parked_at));
  const parked = stops.filter(parkedGoal), finished = stops.filter(stop => stop.goalClass === 'done');
  return <View testID={`slice-${id}`} style={expanded ? { marginBottom: 14 } : undefined}>
    {expanded ? <View testID={`slice-accent-${id}`} style={{ position: 'absolute', left: -9, top: SLICE_PAD, bottom: 0, width: 1.5, backgroundColor: `${p.green}66` }} /> : null}
    <Pressable testID={`slice-head-${id}`} accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={[slice.name, count, line].filter(Boolean).join(', ')}
      onPress={onToggle} style={{ minHeight: 44, paddingTop: SLICE_PAD, paddingBottom: SLICE_PAD, justifyContent: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <Text testID={`slice-name-${id}`} numberOfLines={2} style={{ ...titleStyle, fontSize: 16.5, lineHeight: 20, flex: 1 }}>{slice.name}</Text>
        <Text testID={`slice-count-${id}`} style={{ ...mono, fontSize: 10.5, lineHeight: 20, letterSpacing: 0.8, textTransform: 'uppercase' }}>{count}</Text>
        <View style={{ height: 20, justifyContent: 'center', ...(expanded ? { transform: [{ rotate: '90deg' }] } : {}) }}><Icon kind="chevron" size={13} color={p.muted} /></View>
      </View>
      {line ? <Text testID={`slice-state-${id}`} style={{ ...mono, fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', marginTop: 3 }}>{line}</Text> : null}
    </Pressable>
    {expanded ? <View testID={`slice-rows-${id}`}>
      {open.map(stop => <GoalRow key={goalKey(stop.goal.goal_id)} stop={stop} laneId={laneId} onOpen={onOpen} />)}
      {/* Only a slice with parked or finished goals has the folds' space: otherwise it ends with its last row. */}
      {parked.length || finished.length ? <View style={{ marginTop: 10 }}>
        <FoldedGoals id={`fold-parked-goals-${id}`} label="Parked" stops={parked} word={stop => `parked ${stop.goal.parked_at}`} onOpen={onOpen} laneId={laneId} />
        <FoldedGoals id={`fold-finished-goals-${id}`} label="Finished" stops={finished} word={finishedWord} onOpen={onOpen} laneId={laneId} />
      </View> : null}
    </View> : null}
  </View>;
}
function LaneScreen({ model, data, show, connected, feed, shown, dismissed, onDismiss, onReopen, onOpen, onBack, onClose, onHero, heroHidden, projectTitle }: {
  projectTitle?: string; model: LaneCardViewModel; data: LaneData | null; show: ReturnType<typeof useWorkLaneShow>; connected: boolean; feed: LaneFeed | null; shown: Shown;
  dismissed: boolean; onDismiss(): void; onReopen(): void; onOpen: Open; onBack(): void; onClose?(): void; onHero(b: Box): void; heroHidden: boolean;
}) {
  // Presence can change without a new detail revision. Prefer the live inventory signal.
  const listed = model.lane, lane = data?.lane ?? listed;
  const live = listed.activity != null || listed.parked || listed.state === 'paused' ? listed : lane;
  const cls = readableLaneClass(live, laneWorking(listed)), quiet = quietClass(cls);
  const members = data?.members ?? [], questions = members.reduce((n, m) => n + (m.open_questions?.count ?? 0), 0);
  const laneWord = laneDisplayWord(lane), parkedDay = readableDay(lane.parked?.at);
  const age = parkedDay ? `${laneWord.toLowerCase()} ${parkedDay}` : lane.state === 'paused'
    ? [laneWord.toLowerCase(), readableAge(lane.state_at)].filter(Boolean).join(' · ') : ago(lane.progress_at);
  const sub = [laneWord, readableLaneWord(live), age].filter(Boolean).join(' · ');
  const segments = laneSegments(lane) ?? laneSegments(listed);
  const road = data?.road ?? [];
  // Goals under the slices the reply names, in its order; the rest keep today's sections and the lane's own folds.
  const { groups, loose } = laneSliceGroups(road, data?.slices ?? null, stop => stop.goal.goal_id);
  const open = loose.filter(stop => stop.goalClass !== 'done' && !stop.goal.parked_at);
  // Open slices by id: kept over a goal visit and a refresh, forgotten with this screen.
  const [openSlices, setOpenSlices] = useState<ReadonlySet<string>>(() => new Set());
  const toggleSlice = (id: string) => setOpenSlices(ids => { const next = new Set(ids); if (!next.delete(id)) next.add(id); return next; });
  const store = laneQuestionCardStore(listed.lane_id);
  // A dismissal lasts until the Lanes area closes; on every other visit the lane's open question shows again.
  useEffect(() => { if (!dismissed && questions > 0) store.show(); }, [dismissed, questions > 0]);
  // Only a drawn tile's line counts as shown: not while the lane loads, waits or offers a retry.
  shown(feed && data && !show.error ? [listed.latest_update] : [], listed.lane_id);
  return <>
    <Header hero={<LaneBadge lane={lane} quiet={quiet} size={34} />} title={lane.title} crumb={projectTitle} sub={sub} subTone={cls === 'working' ? p.green : undefined} onBack={onBack} onClose={onClose} onHero={onHero} heroHidden={heroHidden} />
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 56 }}>
      {!connected && !data ? <LeafText id="lanes-connection-wait" text="Waiting for connection" style={body} />
        : show.error ? <Pressable testID="lanes-detail-retry" accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }} onPress={show.retry}><Text style={{ ...body, color: p.yellow }}>{show.error} · Retry</Text></Pressable>
          : !data ? <LeafLoading id="lanes-map-members-loading" text="Loading lane" /> : <View testID="readable-lane">
            <Text testID="lane-lead" style={{ ...body, fontSize: 17, lineHeight: 22, color: p.text, marginTop: 14 }}>{lane.parked?.reason ?? listed.latest_update?.text ?? laneDisplayWord(listed)}</Text>
            {listed.accountable_thread_id ? <Text selectable testID="lane-ownership" style={{ ...body, color: p.muted, marginTop: 6 }}>
              Thread {listed.accountable_thread_id} · {connected ? '' : 'Last known · '}{listed.executor === null ? 'Unassigned' : listed.executor?.stream_id ?? 'Assignment unavailable'}
            </Text> : null}
            {segments ? <Meter testID="lane-meter" segments={segments} unit="goals" hours={laneHours(listed)} /> : null}
            {data.complete && laneCounts(road) ? <Text testID="lane-counts" style={{ ...mono, fontSize: 10.5, letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 8 }}>{laneCounts(road)}</Text> : null}
            {!data.complete ? <LeafLoading id="lanes-members-paging" text="Loading more specs" /> : null}
            <View style={{ marginTop: 14 }}>
              {dismissed ? questions > 0 ? <Pressable testID="lane-open-questions" accessibilityRole="button" onPress={() => { store.show(); onReopen(); }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}><QuestionMark /><Text style={{ ...body, fontSize: 15.5, color: p.text, flex: 1 }}>{questions} open {questions === 1 ? 'question' : 'questions'}</Text><Icon kind="chevron" size={13} color={p.muted} /></Pressable> : null
                : <QuestionDeckCard key={listed.lane_id} embedded laneId={listed.lane_id} onLaneDismiss={onDismiss}
                  laneStreams={[...(listed.lead ? [listed.lead.stream_id] : []), ...members.flatMap(m => (m.seats ?? []).map(s => s.stream_id))]}
                  laneQuestionIds={members.flatMap(m => m.open_questions?.first_question_id ? [m.open_questions.first_question_id] : [])} />}
            </View>
            {feed ? <UpdatesTile id={`updates-tile-${listed.lane_id}`} count={listed.updates_new ?? 0} row={listed.latest_update} onPress={e => onOpen({ kind: 'updates', laneId: listed.lane_id }, e)} /> : null}
            {groups.length ? <View testID="lane-slices" style={{ marginTop: 14 }}>{groups.map(({ slice, goals }) => <SliceGoals key={slice.slice_id} slice={slice} stops={goals}
              expanded={openSlices.has(slice.slice_id)} onToggle={() => toggleSlice(slice.slice_id)} laneId={listed.lane_id} onOpen={onOpen} />)}</View> : null}
            {GOAL_GROUPS.map(([cls, name]) => { const group = open.filter(stop => stop.goalClass === cls);
              return group.length ? <View key={cls} testID={`lane-group-${cls}`}><Section name={name} count={group.length} tone={cls === 'working' ? p.green : cls === 'blocked' ? p.yellow : p.muted} />
                {group.map(stop => <GoalRow key={goalKey(stop.goal.goal_id)} stop={stop} laneId={listed.lane_id} onOpen={onOpen} />)}</View> : null; })}
            <View style={{ marginTop: 18 }}>
              <FoldedGoals id="fold-parked-goals" label="Parked" stops={loose.filter(parkedGoal)} word={stop => `parked ${stop.goal.parked_at}`} onOpen={onOpen} laneId={listed.lane_id} />
              <FoldedGoals id="fold-finished-goals" label="Finished" stops={loose.filter(stop => stop.goalClass === 'done')} word={finishedWord} onOpen={onOpen} laneId={listed.lane_id} />
              {data.finished.length ? <FinishedEarlier members={data.finished} onOpen={(m, e) => onOpen({ kind: 'item', laneId: listed.lane_id, goalId: null, memberId: m.spec_id }, e)} /> : null}
            </View>
          </View>}
    </ScrollView>
  </>;
}
function FinishedEarlier({ members, onOpen }: { members: WorkLaneMember[]; onOpen(m: WorkLaneMember, e: GestureResponderEvent): void }) {
  const [open, setOpen] = useState(false), still = useWorkingMotion(false, false, 1800);
  return <><Fold id="finished-earlier-open" text="Finished earlier" count={members.length} expanded={open} onPress={() => setOpen(o => !o)} />
    {open ? <ItemList id="finished-earlier" members={members} cap={6} pulse={still} onItem={onOpen} /> : null}</>;
}

/* ---------- goal: every item it holds ---------- */
const GOAL_WORD: Record<GoalClass, string> = { working: 'Working now', moving: 'In progress', blocked: 'Blocked', waiting: 'Waiting', queued: 'Up next', done: 'Done' };
const ITEM_GROUPS = (): Array<[string, ItemKind[], string | undefined]> => [['Needs you', ['needs'], p.yellow], ['Working now', ['working'], p.green], ['Blocked', ['blocked'], p.yellow],
  ['Waiting', ['waiting'], undefined], ['In progress', ['in_progress'], undefined], ['Not started', ['next', 'later'], undefined]];
function GoalScreen({ lane, stop, members, complete, show, goalShow, active, feed, shown, onOpen, onBack, onClose, onHero, heroHidden }: {
  lane: WorkLane; stop: LiveRoadStop; members: WorkLaneMember[]; complete: boolean; show: ReturnType<typeof useWorkLaneShow>; goalShow: ReturnType<typeof useWorkLaneShow>; active: boolean;
  feed: LaneFeed | null; shown: Shown; onOpen: Open; onBack(): void; onClose?(): void; onHero(b: Box): void; heroHidden: boolean;
}) {
  const projection = goalShow.data?.projection;
  const selected = projection?.selected_goal?.goal_id === stop.goal.goal_id ? projection.selected_goal : undefined;
  const detail = stop.goal.goal_id !== null ? selected ?? projection?.goals?.find(g => g.goal_id === stop.goal.goal_id) : undefined;
  const full: RoadStop = detail ? { ...stop, goal: { ...stop.goal, ...detail } } : stop, goal = fullGoal(full);
  const goalMembers = members.map(member => memberForGoal(member, !stop.activityVerified || stop.goalClass === 'working'));
  const ordered = readableItemOrder(goalMembers), of = (kinds: ItemKind[]) => ordered.filter(x => kinds.includes(x.kind)).map(x => x.member);
  const working = stop.goalClass === 'working' || of(['working']).length > 0, pulse = useWorkingMotion(active, working, 1800);
  const parked = selected?.parked, holds = useGoalHolds(feed, lane.lane_id, goal.goal_id);
  shown(holds);
  const age = readableAge(goal.progress_at), word = parked ? `Parked ${parked.at}` : GOAL_WORD[stop.goalClass];
  const facts = complete ? goalFacts(goalMembers, goal.done_when) : [], meta = complete ? goalMeta(goalMembers, goal.left_h) : '';
  const open = (m: WorkLaneMember, e: GestureResponderEvent) => onOpen({ kind: 'item', laneId: lane.lane_id, goalId: goal.goal_id, memberId: m.spec_id }, e);
  return <>
    <Header hero={<GoalBadge stop={full} size={34} />} title={goal.title} crumb={lane.title} sub={[word, age].filter(Boolean).join(' · ')}
      subTone={stop.goalClass === 'blocked' ? p.yellow : stop.goalClass === 'working' ? p.green : undefined} onBack={onBack} onClose={onClose} onHero={onHero} heroHidden={heroHidden} />
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 56 }}>
      <View testID="readable-goal">
        {parked ? <Text testID="goal-parked-reason" style={{ ...body, fontSize: 16, lineHeight: 21, marginTop: 14 }}>{`Parked ${parked.at} · ${parked.reason}`}</Text> : null}
        {goal.summary_line ? <Text testID="goal-lead" style={{ ...body, fontSize: 17, lineHeight: 22, color: p.text, marginTop: 14 }}>{goal.summary_line}</Text> : null}
        {!complete ? <LeafLoading id="lanes-members-paging" text="Loading more specs" /> : null}
        {goalShow.error ? <Pressable testID="goal-detail-retry" accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }} onPress={goalShow.retry}><Text style={body}>{goalShow.error} · Retry</Text></Pressable> : null}
        {show.error ? <Pressable testID="lanes-detail-retry" accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }} onPress={show.retry}><Text style={body}>{show.error} · Retry</Text></Pressable> : null}
        {goal.total > 0 ? <Meter testID="goal-bar" segments={goalSegments(goal)} unit="done" hours={goalHours(goal)} day={goalDay(full)} hatch={stop.goalClass === 'waiting'} />
          : <Text testID="goal-no-items" style={{ ...body, fontSize: 16, color: p.dim, marginTop: 14 }}>No items yet. The first one is not written.</Text>}
        {meta ? <Text testID="goal-meta" style={{ ...mono, fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', marginTop: 8 }}>{meta}</Text> : null}
        {facts.length ? <View testID="goal-facts" style={{ marginTop: 18 }}>{facts.map(fact => <View key={fact.key} testID={`goal-fact-${fact.key}`} style={{ flexDirection: 'row', gap: 12, marginTop: 10 }}>
          <Text style={{ ...label, width: 86, color: fact.key === 'blocked' ? p.yellow : p.green }}>{fact.name}</Text>
          <Text style={{ ...body, fontSize: 15.5, lineHeight: 20, flex: 1, color: fact.key === 'next' ? p.dim : p.text }}>{fact.text}</Text></View>)}</View> : null}
        {ITEM_GROUPS().map(([name, kinds, tone]) => of(kinds).length ? <View key={name}><Section name={name} count={of(kinds).length} tone={tone} />
          <ItemList id={`goal-${kinds[0]}`} members={of(kinds)} cap={6} pulse={pulse} onItem={open} /></View> : null)}
        {of(['done']).length ? <><Section name="Done" count={of(['done']).length} /><ItemList id="goal-done" members={of(['done'])} cap={3} pulse={pulse} onItem={open} /></> : null}
        <GoalHolds rows={holds} />
      </View>
    </ScrollView>
  </>;
}

/* ---------- item ---------- */
function ItemScreen({ member, members, loading, crumb, onQuestion, onBack, onClose, onHero, heroHidden }: {
  member: WorkLaneMember; members: WorkLaneMember[]; loading: boolean; crumb: string; onQuestion(): void; onBack(): void; onClose?(): void; onHero(b: Box): void; heroHidden: boolean;
}) {
  const [passedOpen, setPassedOpen] = useState(false);
  const kind = readableItemKind(member), yellow = yellowKind(kind), trouble = readableTrouble(member), seats = readableSeatCount(member);
  const checks = readableChecks(member, loading), hours = readableItemHours(member);
  const meta = [member.worked?.active_h != null ? `${member.worked.active_h.toFixed(1)}h worked` : null, seats ?? readableUnassigned(member), checks?.bar ? null : hours].filter(Boolean).join(' · ');
  const stage = readableItemStage(member);
  const wait = readableWaitDetails(member);
  const sub = kind === 'done' ? [stage?.toLowerCase(), readableDay(member.progress_at)].filter(Boolean).join(' ') : ago(member.progress_at);
  const blocked = member.status === 'blocked' && !readableWaiting(member);
  const stageTone = blocked || (member.status === 'waiting' && !readableWaiting(member)) ? p.yellow : p.green;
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
        {checks?.bar ? <RoadBar testID="spec-bar" done={checks.bar.done} total={checks.bar.total} hatch={blocked} label={` checks resolved${hours ? ` · ${hours}` : ''}`} /> : null}
        {checks?.summary ? <Text testID="spec-results" style={{ ...mono, marginTop: 8 }}>{checks.summary}</Text> : null}
        {checks?.warning ? <Text testID="spec-unverified" style={{ ...body, color: p.yellow, marginTop: 8 }}>{checks.warning}</Text> : null}
        {trouble.length ? <Text style={{ ...body, color: p.yellow, marginTop: 8 }}>{trouble.join(' · ')}</Text> : null}
        {hasQuestion(member) ? <Pressable testID="spec-open-question" accessibilityRole="button" onPress={onQuestion} style={{ paddingVertical: 14 }}><Text style={{ ...titleStyle, color: p.yellow }}>●  {member.open_questions?.count} open {member.open_questions?.count === 1 ? 'question' : 'questions'}  ›</Text></Pressable> : null}
        {([['now', 'Now', member.status_line], ['latest', 'Latest', latest], ['waiting', 'Waiting', wait.waiting], ['review', 'Review', wait.waitReturned], ['blocked', 'Reason', member.status === 'blocked' ? member.blocked_line : null], ['unblocks', 'Unblocks', member.unblocks?.map(x => x.title).join(', ')], ['next', 'Next', wait.next], ['shipped', 'Shipped', member.shipped ? String(member.shipped.report_id ?? 'Verified') : null]] as const).map(([key, name, value]) => value ? <View key={key} testID={key === 'waiting' || key === 'review' || key === 'shipped' ? `spec-fact-${key}` : undefined} style={{ marginTop: 14, flexDirection: 'row', gap: 12 }}><Text style={{ ...label, width: 80, color: (key === 'blocked' && !readableWaiting(member)) || key === 'review' ? p.yellow : p.green }}>{name}</Text><Text style={{ ...body, flex: 1, color: p.text }}>{value}</Text></View> : null)}
        {checks ? <>{checks.groups.map(group => <React.Fragment key={group.key}>
          <Section name={group.name} count={group.count ?? undefined} tone={group.key !== 'open' ? p.muted : checks.warning ? p.yellow : p.green} />
          {group.titles.map((title, i) => <Text key={i} style={{ ...body, color: group.key === 'open' ? p.text : p.muted, paddingVertical: 6 }}>{`${group.mark}  ${title}`}</Text>)}</React.Fragment>)}
          {checks.passed.length ? passedOpen ? checks.passed.map((title, i) => <Text key={i} style={{ ...body, color: p.muted, paddingVertical: 6 }}>✓  {title}</Text>)
            : <Fold id="spec-passed-open" text={`Show ${checks.passed.length} passed`} onPress={() => setPassedOpen(true)} /> : null}
          {checks.notice ? <Text testID="spec-checks-notice" style={{ ...mono, marginTop: 12 }}>{checks.notice}</Text> : null}</> : null}
        <Recent entries={member.recent} members={members} />
      </View>
    </ScrollView>
  </>;
}

/* ---------- updates ---------- */
function UpdatesScreen({ laneId, lane, feed, laneOpen, onOpen, onBack, onClose, onHero, heroHidden }: {
  laneId: string | null; lane: WorkLane | undefined; feed: LaneFeed | null; laneOpen(laneId: string): boolean; onOpen: Open; onBack(): void; onClose?(): void; onHero(b: Box): void; heroHidden: boolean;
}) {
  const header = (opened: number) => <Header hero={lane ? <LaneBadge lane={lane} size={34} /> : <Badge kind="home" tone={p.green} />} title="Updates" crumb={lane ? lane.title : 'All lanes'}
    sub={opened ? `${opened} new` : null} subTone={p.green} onBack={onBack} onClose={onClose} onHero={onHero} heroHidden={heroHidden} />;
  // The connection stopped advertising the feed while the list was open: keep the way out.
  if (!feed) return <>{header(0)}<Text testID="updates-unavailable" style={{ ...body, marginTop: 18, paddingHorizontal: 16 }}>Updates are unavailable right now.</Text></>;
  return <UpdatesList feed={feed} laneId={laneId} laneOpen={laneOpen} header={header}
    onGoal={(row, e) => onOpen({ kind: 'goal', laneId: row.lane_id, goalId: row.goal_id }, e)}
    onLane={(row, e) => onOpen({ kind: 'lane', laneId: row.lane_id }, e)} />;
}

export type LaneTarget = { laneId: string; goalId?: string; specId?: string };

export default function ReadableLanes({ lanes, inventory, assistantName, connected, top, bottom, onClose, readShow, active = true, feedSupported = false, feedConnection, readUpdates, markUpdates, target }: {
  lanes: LaneCardViewModel[]; inventory?: WorkLanesInventory | null; assistantName: string; connected: boolean; top: number; bottom: number; onClose?(): void; readShow?: ReadWorkLaneShow; active?: boolean;
  feedSupported?: boolean; feedConnection?: number | null; readUpdates?: ReadLaneUpdates; markUpdates?: MarkLaneUpdates;
  target?: LaneTarget;
}) {
  const reduceMotion = useReduceMotion();
  const stack = useScreenStack<Entry>({ kind: 'home' }, reduceMotion);
  const entries = stack.layers.map(layer => layer.value), current = stack.top.value;
  const laneId = entries.reduce<string | null>((id, e) => 'laneId' in e && e.laneId ? e.laneId : id, null);
  const goalId = entries.reduce<string | null | undefined>((id, e) => e.kind === 'goal' || e.kind === 'item' ? e.goalId : id, undefined);
  const selected = lanes.find(m => m.lane.lane_id === laneId);
  // Until the daemon advertises the feed nothing is read or marked, and no tile, list or dot exists.
  const feed = useMemo<LaneFeed | null>(() => feedSupported && readUpdates && markUpdates
    ? { read: readUpdates, mark: markUpdates, connection: feedConnection } : null, [feedSupported, feedConnection, readUpdates, markUpdates]);
  const show = useWorkLaneShow(laneId ?? '', connected, !!laneId, readShow, selected?.lane.detail_revision);
  const goalShow = useWorkLaneShow(laneId ?? '', connected, !!laneId && typeof goalId === 'string', readShow, selected?.lane.detail_revision, typeof goalId === 'string' ? goalId : undefined);
  const laneData = show.data?.lane_id === laneId ? show.data : null;
  const observed = useLaneMembers(selected?.members ?? [], laneData, show.requestEpoch);
  const liveRoad = useLiveGoalRoad(selected?.lane, laneData ? laneData.projection ?? selected?.lane : undefined, connected, readShow);
  const data: LaneData | null = useMemo(() => {
    if (!selected || !laneData) return null;
    const lane = laneData.projection ?? selected.lane, members = lane.no_spec_reason || selected.lane.no_spec_reason ? [] : observed;
    const defaultGoal = derivedDefaultGoal(lane, members, show.complete), road = liveRoad(readableRoad(lane, { defaultGoal }));
    const finished = defaultGoal && defaultGoal.total > 0 && !road.some(s => s.isDefault) ? members.filter(m => !m.goal_id && m.status === 'completed') : [];
    return { lane, road, members: members.filter(m => m.status !== 'deprecated' && m.terminal !== 'deprecated'), complete: show.complete, finished, slices: laneData.slices ?? null };
  }, [selected, laneData, observed, show.complete, liveRoad]);
  const classes = useMemo(() => new Map(lanes.map(m => [m.lane.lane_id, readableLaneClass(m.lane, laneWorking(m.lane))])), [lanes]);
  // Lanes whose question card was skipped or closed during this visit to the Lanes area.
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  // The update lines each screen shows, by layer; only the top screen's are ever sent.
  const shownBy = useRef(new Map<number, { rows: ReadonlyArray<WorkLaneFeedRow | null | undefined>; list?: string }>());
  const feedRef = useRef(feed); feedRef.current = feed;
  /** The top screen stops being on top: its unseen shown lines become seen, unless it is opening its own tile's list. */
  const leaveTop = (next?: Entry, forget = false) => {
    const shown = shownBy.current.get(stack.top.key);
    if (!shown || (next?.kind === 'updates' && shown.list !== undefined && (next.laneId ?? 'all') === shown.list)) return;
    markShown(feedRef.current, shown.rows);
    // Sent once: the screen records its lines again when it next draws.
    if (forget) shownBy.current.delete(stack.top.key);
  };
  const leaveRef = useRef(leaveTop); leaveRef.current = leaveTop;
  useEffect(() => { if (!active) { leaveRef.current(undefined, true); setDismissed(new Set()); } }, [active]);
  useEffect(() => () => leaveRef.current(), []);
  useEffect(() => { if (laneId && !selected) stack.reset({ kind: 'home' }); }, [laneId, selected]);
  // A link into a lane, goal or spec opens those screens once, when its lane is listed; Back walks out of them. The goal
  // and spec wait for the lane's members, so a failed read leaves the lane screen with its retry; leaving it drops them.
  const arrived = useRef(false);
  const rest = useRef<(LaneTarget & { onLane?: boolean }) | null>(null);
  const listed = !!target && lanes.some(m => m.lane.lane_id === target.laneId);
  useEffect(() => {
    if (!target || !listed || arrived.current) return;
    arrived.current = true;
    stack.open({ kind: 'lane', laneId: target.laneId });
    if (target.goalId || target.specId) rest.current = { ...target };
  }, [target, listed]);
  useEffect(() => {
    const want = rest.current;
    if (!want) return;
    if (current.kind !== 'lane' || current.laneId !== want.laneId) { if (want.onLane) rest.current = null; return; }
    want.onLane = true;
    const found = !!data?.members.some(m => m.spec_id === want.specId);
    if (!data || (want.specId && !found && !show.complete)) return;
    rest.current = null;
    if (want.goalId) stack.open({ kind: 'goal', laneId: want.laneId, goalId: want.goalId });
    if (want.specId && found) stack.open({ kind: 'item', laneId: want.laneId, goalId: want.goalId ?? null, memberId: want.specId });
  }, [current, data, show.complete]);
  useEffect(() => {
    if (current.kind === 'item' && show.complete && !(data?.members ?? []).some(m => m.spec_id === current.memberId)) stack.back();
  }, [current, show.complete, data]);
  const member = current.kind === 'item' ? data?.members.find(m => m.spec_id === current.memberId) : undefined;
  const stopFor = (id: string | null) => data?.road.find(s => s.goal.goal_id === id);
  const headerTitle = member ? memberTitle(member) : current.kind === 'goal' ? stopFor(current.goalId)?.goal.title ?? '' : current.kind === 'updates' ? 'Updates' : selected && current.kind === 'lane' ? selected.lane.title : onClose ? assistantName : 'Atlas';
  useVoiceSurface({ page_id: current.kind === 'item' ? 'spec' : current.kind === 'home' ? 'lanes' : current.kind, title: headerTitle,
    ...(member ? { entity_id: member.spec_id } : selected && current.kind !== 'home' ? { entity_id: selected.lane.lane_id } : {}) }, active, { priority: 1.5, bottom: bottom + 10, top: top + 72 });
  const open: Open = (entry, event, hero) => { leaveTop(entry); stack.open(entry, event, hero); };
  const back = () => { leaveTop(); shownBy.current.delete(stack.top.key); stack.back(); };
  const close = onClose && (() => { leaveTop(); shownBy.current.clear(); onClose(); });
  const render = (layer: { key: number; value: Entry; animateIn: boolean }, state: { top: boolean; heroHidden: boolean }) => {
    const entry = layer.value, live = active && connected && state.top, chrome = { onBack: back, onClose: close, onHero: (b: Box) => stack.heroAt(layer.key, { ...b, x: b.x + stack.offset.current.x, y: b.y + stack.offset.current.y }), heroHidden: state.heroHidden };
    // A screen hidden with the Lanes area records nothing, so its lines are not sent again on close.
    const shown: Shown = (rows, list) => { if (active) shownBy.current.set(layer.key, { rows, list }); };
    if (entry.kind === 'home') return <Home reduceMotion={reduceMotion} lanes={lanes} classes={classes} inventory={inventory} assistantName={assistantName} connected={connected} active={live}
      feed={feed} shown={shown} onOpen={open} onClose={close} />;
    // A list hidden with the Lanes area has no confirmed connection, so it reads and marks nothing until it is shown. The
    // shared feed stays the same object: a goal reads its holds again whenever that object changes.
    if (entry.kind === 'updates') return <UpdatesScreen laneId={entry.laneId} lane={lanes.find(m => m.lane.lane_id === entry.laneId)?.lane} feed={feed && !active ? { ...feed, connection: null } : feed}
      laneOpen={id => lanes.some(m => m.lane.lane_id === id)} onOpen={open} {...chrome} />;
    if (!selected) return null;
    const project = inventory?.projects?.find(p => p.project_id === selected.lane.project_id && p.lanes.includes(selected.lane.lane_id))?.title;
    const laneScreen = (shownHere: Shown) => <LaneScreen projectTitle={project} model={selected} data={data} show={show} connected={connected} feed={feed} shown={shownHere}
      dismissed={dismissed.has(selected.lane.lane_id)} onDismiss={() => setDismissed(d => new Set([...d, selected.lane.lane_id]))}
      onReopen={() => setDismissed(d => { const next = new Set(d); next.delete(selected.lane.lane_id); return next; })} onOpen={open} {...chrome} />;
    if (entry.kind === 'lane') return laneScreen(shown);
    const stop = stopFor(entry.goalId);
    if (entry.kind === 'goal') return stop && data ? <GoalScreen lane={data.lane} stop={stop} members={data.members.filter(m => (m.goal_id ?? null) === entry.goalId)} complete={data.complete}
      show={show} goalShow={goalShow} active={live} feed={feed} shown={shown} onOpen={open} {...chrome} /> : laneScreen(() => {});
    const item = data?.members.find(m => m.spec_id === entry.memberId);
    if (!item) return null;
    return <ItemScreen member={item} members={data!.members} loading={show.loading} crumb={stop?.goal.title ?? selected.lane.title} {...chrome}
      onQuestion={() => {
        setDismissed(d => { const next = new Set(d); next.delete(selected.lane.lane_id); return next; });
        laneQuestionCardStore(selected.lane.lane_id).show(); stack.backTo(stack.layers.findIndex(l => l.value.kind === 'lane') + 1);
      }} />;
  };
  return <View testID="lanes-overlay" style={{ flex: 1, backgroundColor: p.ink }}><Starfield />
    <View style={{ flex: 1, marginTop: onClose ? top : 0, marginBottom: onClose ? bottom : 0 }}><StackView stack={stack} render={render} /></View>
  </View>;
}

