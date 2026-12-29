import React, { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Pressable, Text, View, type GestureResponderEvent, type TextProps } from "react-native";
import Svg, { Circle, Ellipse, Path } from "react-native-svg";
import { lanesMapStates, mapSwing, projectConnector, projectDotAt, readableAge, type MapBox, type ReadableLaneEntry, type LaneClass, type WorkLane } from "pentacle-chat-core";
import { Fonts, type MachineSigilKind } from "@/constants/Colors";
import MachineSigil from "../MachineSigil";
import LaneIcon from "./LaneIcon";
import { Bang, label, mono, p } from "./LaneAtoms";
import { GoalRings } from './GoalProgress';
import { spokenAssistantName } from '../../services/assistantIdentity';
import { INNER, OUTER, mapLayout, ringedMapLayout, type MapPoint } from "./lanesRingLayout";

const AnimatedPath = Animated.createAnimatedComponent(Path);

export type ConstellationNode = {
  id: string;
  title: string;
  state: string;
  lane: WorkLane;
  /** working: moving dashes on the link; moving: solid link at half strength. */
  kind: 'working' | 'moving' | 'quiet';
  question?: boolean;
  /** The ring is handed back so the tapped icon can fly into the lane header. */
  onPress(event: GestureResponderEvent, ring: React.RefObject<View | null>): void;
};
type Motion = { phase: Animated.Value; moving: boolean };
/** A link from the hub's edge to the lane ring's edge; the end markers let the render check measure both ends. */
function Link({ id, from, to, kind, motion, strokeOpacity }: { id: string; from: MapPoint; to: MapPoint; kind: ConstellationNode['kind']; motion: Motion; strokeOpacity?: number }) {
  const length = Math.hypot(to.x - from.x, to.y - from.y), angle = Math.atan2(to.y - from.y, to.x - from.x);
  const working = kind === 'working';
  return (
    <View testID={`lanes-map-link-${id}`} pointerEvents="none"
      style={{ position: "absolute", left: from.x, top: from.y, width: 0, height: 0, transform: [{ rotate: `${angle}rad` }] }}>
      <View style={{ position: "absolute", top: working ? -0.8 : -0.5, left: 0, width: length, height: working ? 1.6 : 1, overflow: "hidden" }}>
        {working ? (
          <Animated.View testID={motion.moving ? `working-spoke-${id}` : undefined}
            style={{ flexDirection: "row", gap: 6, width: length + 22, height: 1.6,
              transform: [{ translateX: motion.moving ? motion.phase.interpolate({ inputRange: [0, 1], outputRange: [-11, 0] }) : 0 }] }}>
            {Array.from({ length: Math.ceil(length / 11) + 2 }, (_, i) => <View key={i} style={{ width: 5, height: 1.6, backgroundColor: p.green }} />)}
          </Animated.View>
        ) : <View testID={strokeOpacity !== undefined ? `lanes-map-link-stroke-${id}` : undefined} style={{ height: 1, backgroundColor: p.green, opacity: strokeOpacity ?? 0.5 }} />}
      </View>
      <View testID={`lanes-map-link-end-${id}`} style={{ position: "absolute", left: length, top: 0, width: 0, height: 0 }} />
    </View>
  );
}
/** A lane on the single-ring map: 52 point ring, name and age under it. */
type Caption = { onTitle?: TextProps['onTextLayout']; onAge?: TextProps['onLayout'] };

function Node({onTitle, onAge, node, point, size, labelOpacity, hidden = false }: Caption & { node: ConstellationNode; point: MapPoint; size: number; labelOpacity?: Animated.AnimatedInterpolation<number>; hidden?: boolean }) {
  const width = 124, ring = useRef<View>(null), Label = labelOpacity ? Animated.View : View;
  return (
    <View style={{ position: "absolute", left: point.x - width / 2, top: point.y - size / 2, width, alignItems: "center" }}>
      <Pressable testID={`lanes-map-lane-${node.id}`} accessibilityRole="button" accessibilityLabel={`${node.title}, ${node.state}`}
        ref={ring} onPress={e => node.onPress(e, ring)} hitSlop={2} disabled={hidden || undefined}
        style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: p.ink }}>
        <GoalRings lane={node.lane} size={size} color={p.green} />
        <LaneIcon lane={node.lane} size={size * 0.42} color={p.text} />
        {node.question ? <View testID={`lane-needs-you-${node.id}`} style={{ position: 'absolute', right: -5, top: -4 }}>
          <Bang question color={p.yellow} size={15} filled /></View> : null}
      </Pressable>
      <Label style={{ marginTop: 5, ...(labelOpacity ? { opacity: labelOpacity } : {}) }}>
        <View testID={`lanes-map-label-${node.id}`} collapsable={false} accessible accessibilityRole="text" accessibilityLabel={`${node.title}, ${node.state}`}
          style={{ width, height: 32, alignItems: "center" }}>
          <Text onTextLayout={onTitle} accessible={false} numberOfLines={1} style={{ maxWidth: width, color: p.text, backgroundColor: p.ink, paddingHorizontal: 5, borderRadius: 4,
            fontFamily: Fonts.rajdhani.bold, fontSize: 14, lineHeight: 16 }}>{node.title}</Text>
          {node.state ? <Text onLayout={onAge} accessible={false} numberOfLines={1} style={{ ...mono, maxWidth: width, color: node.kind === 'working' ? p.green : p.muted, backgroundColor: p.ink,
            paddingHorizontal: 5, borderRadius: 4, fontSize: 9, lineHeight: 13, letterSpacing: 1, textTransform: 'uppercase' }}>{node.state}</Text> : null}
        </View>
      </Label>
    </View>
  );
}
/** A lane on the two-circle map: inner lanes carry the name and age, outer lanes the name only (at most two lines). */
function RingedNode({onTitle, onAge, node, point, outer, labelOpacity, hideLabel, hidden = false }: Caption & { hideLabel?: boolean; node: ConstellationNode; point: MapPoint; outer: boolean; labelOpacity?: Animated.AnimatedInterpolation<number>; hidden?: boolean }) {
  const quiet = node.kind === 'quiet', size = outer ? OUTER.size : INNER.size, width = outer ? OUTER.max : INNER.max, ring = useRef<View>(null), Label = labelOpacity ? Animated.View : View;
  return (
    <View style={{ position: "absolute", left: point.x - width / 2, top: point.y - size / 2, width, alignItems: "center" }}>
      <Pressable testID={`lanes-map-lane-${node.id}`} accessibilityRole="button" accessibilityLabel={outer ? node.title : `${node.title}, ${node.state}`}
        ref={ring} onPress={e => node.onPress(e, ring)} hitSlop={4} disabled={hidden || undefined}
        style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: p.ink }}>
        {quiet ? <View pointerEvents="none" style={{ position: 'absolute', width: size, height: size, borderRadius: size / 2, borderWidth: 1, borderColor: `${p.muted}55` }} />
          : <GoalRings lane={node.lane} size={size} color={p.green} rings={outer ? 1 : 2} />}
        <LaneIcon lane={node.lane} size={size * (quiet ? 0.5 : 0.42)} color={quiet ? p.muted : p.text} />
        {node.question && !quiet ? <View testID={`lane-needs-you-${node.id}`} style={{ position: 'absolute', right: -5, top: -4 }}>
          <Bang question color={p.yellow} size={15} filled /></View> : null}
      </Pressable>
      {!hideLabel && <Label testID={`lanes-map-label-${node.id}`} collapsable={false} pointerEvents="none" style={{ width, alignItems: "center", marginTop: outer ? OUTER.gap : INNER.gap, ...(labelOpacity ? {opacity:labelOpacity} : {}) }}>
        <Text onTextLayout={onTitle} accessible={false} numberOfLines={outer ? OUTER.lines : undefined} style={{ maxWidth: width, textAlign: "center", color: quiet ? p.muted : p.text,
          backgroundColor: p.ink, paddingHorizontal: outer ? 4 : 5, borderRadius: 4, fontFamily: Fonts.rajdhani.bold, fontSize: outer ? 12 : 13, lineHeight: outer ? OUTER.lh : INNER.lh }}>{node.title}</Text>
        {!outer && node.state ? <Text onLayout={onAge} accessible={false} numberOfLines={1} style={{ ...mono, maxWidth: width, color: node.kind === 'working' ? p.green : p.muted, backgroundColor: p.ink,
          paddingHorizontal: 5, borderRadius: 4, fontSize: 9, lineHeight: INNER.mono, letterSpacing: 1, textTransform: 'uppercase' }}>{node.state}</Text> : null}
      </Label>}
    </View>
  );
}
/** +N on the outer circle: busy lanes that did not fit in the active green, quiet lanes muted. */
function More({ point, count, busy, onPress, hidden = false }: { point: MapPoint; count: number; busy: boolean; onPress(): void; hidden?: boolean }) {
  const size = OUTER.size, tone = busy ? p.green : p.muted;
  return (
    <Pressable testID={busy ? 'lanes-map-more-busy' : 'lanes-map-more'} accessibilityRole="button" accessibilityLabel={`${count} more lanes`} onPress={onPress} hitSlop={4} disabled={hidden || undefined}
      style={{ position: "absolute", left: point.x - size / 2, top: point.y - size / 2, width: size, height: size, borderRadius: size / 2,
        borderWidth: 1, borderStyle: "dashed", borderColor: tone, backgroundColor: p.ink, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ ...label, letterSpacing: 0, textTransform: "none", fontSize: 11, color: busy ? p.green : p.text }}>+{count}</Text>
    </Pressable>
  );
}
function Hub({ point, size, assistantName, assistantSigil }: { point: MapPoint; size: number; assistantName: string; assistantSigil: MachineSigilKind }) {
  return (
    <View accessible accessibilityRole="image" testID="lanes-map-assistant" accessibilityLabel={spokenAssistantName(assistantName)}
      style={{ position: "absolute", left: point.x - size / 2, top: point.y - size / 2, width: size, height: size, borderRadius: size / 2, borderWidth: 1.5,
        borderColor: `${p.green}bf`, backgroundColor: p.laneNode, alignItems: "center", justifyContent: "center",
        shadowColor: p.green, shadowOpacity: 0.12, shadowRadius: 7, shadowOffset: { width: 0, height: 0 } }}>
      <MachineSigil kind={assistantSigil} size={size * 0.6} color={p.green} />
    </View>
  );
}
/**
 * The map. Up to six busy lanes and nothing else: the approved single ring. Otherwise two circles round the hub: up to six busy
 * lanes inside, every other lane named on the outer circle as far as it fits, the rest counted in +N.
 */
function LanesWithoutProjects({ width, inner, extra = [], quiet = [], assistantName, assistantSigil = "djinni", motion, onMore }: {
  width: number; inner: ConstellationNode[]; extra?: ConstellationNode[]; quiet?: ConstellationNode[]; assistantName: string; assistantSigil?: MachineSigilKind; motion: Motion;
  onMore?(laneIds: string[]): void;
}) {
  const single = !extra.length && !quiet.length && inner.length <= 6;
  const names = (nodes: ConstellationNode[]) => nodes.map(n => `${n.id}\u0000${n.title}`).join('\u0001');
  // The outer circle search is pure but not free, so it runs only when the lanes, their order or the width change.
  const ringed = useMemo(() => single ? null : ringedMapLayout(inner, extra, quiet, width),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [single, width, names(inner), names(extra), names(quiet)]);
  if (!ringed) {
    const { cx, cy, radius, size, hub, height, links, inner: points } = mapLayout(inner.length, width);
    return (
      <View testID="lanes-constellation" style={{ width, height }}>
        <Svg pointerEvents="none" width={width} height={height} style={{ position: "absolute" }}>
          <Circle cx={cx} cy={cy} r={radius} stroke={p.green} strokeOpacity={0.16} strokeWidth={1} strokeDasharray="2 4" fill="none" />
          <Ellipse cx={cx} cy={cy} rx={158} ry={164} stroke={p.green} strokeOpacity={0.09} strokeWidth={1} strokeDasharray="2 4" fill="none" />
        </Svg>
        {inner.map((node, i) => <Link key={node.id} id={node.id} from={links[i].from} to={links[i].to} kind={node.kind} motion={motion} />)}
        <Hub point={{ x: cx, y: cy }} size={hub} assistantName={assistantName} assistantSigil={assistantSigil} />
        {inner.map((node, i) => <Node key={node.id} node={node} point={points[i]} size={size} />)}
      </View>
    );
  }
  const { cx, cy, radius, hub, height, links, outerRadius } = ringed, byId = new Map([...extra, ...quiet].map(n => [n.id, n]));
  // A lane being worked on right now out on the circle keeps the moving dashes, as a short stub towards the hub.
  const stub = (x: number, y: number) => {
    const d = Math.hypot(cx - x, cy - y), ux = (cx - x) / d, uy = (cy - y) / d, e = OUTER.size / 2 + 2;
    return { from: { x: x + ux * (e + 14), y: y + uy * (e + 14) }, to: { x: x + ux * e, y: y + uy * e } };
  };
  return (
    <View testID="lanes-constellation" style={{ width, height }}>
      <Svg pointerEvents="none" width={width} height={height} style={{ position: "absolute" }}>
        <Circle cx={cx} cy={cy} r={radius} stroke={p.green} strokeOpacity={0.16} strokeWidth={1} strokeDasharray="2 4" fill="none" />
        {outerRadius ? <Circle testID="lanes-map-outer-circle" cx={cx} cy={cy} r={outerRadius} stroke={p.green} strokeOpacity={0.13} strokeWidth={1} strokeDasharray="2 4" fill="none" /> : null}
      </Svg>
      {inner.map((node, i) => <Link key={node.id} id={node.id} from={links[i].from} to={links[i].to} kind={node.kind} motion={motion} />)}
      {ringed.outer.map(o => {
        const node = o.kind === 'lane' ? byId.get(o.id) : undefined;
        return node?.kind === 'working' ? <Link key={`stub-${node.id}`} id={`stub-${node.id}`} {...stub(o.x, o.y)} kind="working" motion={motion} /> : null;
      })}
      <Hub point={{ x: cx, y: cy }} size={hub} assistantName={assistantName} assistantSigil={assistantSigil} />
      {inner.map((node, i) => <RingedNode key={node.id} node={node} point={ringed.inner[i]} outer={false} />)}
      {ringed.outer.map(o => {
        if (o.kind === 'more') return <More key={`more-${o.tone}`} point={o} count={o.ids.length} busy={o.tone === 'busy'} onPress={() => onMore?.(o.ids)} />;
        const node = byId.get(o.id);
        return node ? <RingedNode key={node.id} node={node} point={o} outer /> : null;
      })}
    </View>
  );
}
type Member = { lane: WorkLane; cls: LaneClass; question: boolean };
type Entries = ReadableLaneEntry<Member>[];
/** One move of the map, drawn from its own value; no other move ever drives or resets that value. */
type Move = { from: string; to: string; value: Animated.Value; token: number };
type ProjectMapProps = { width: number; entries: Entries; nodes: ConstellationNode[]; assistantName: string; assistantSigil?: MachineSigilKind; motion: Motion; reduceMotion: boolean | null; onMore?(ids: string[]): void };
function ProjectsMap({width, entries, nodes, assistantName, assistantSigil = 'djinni', motion, reduceMotion, onMore}: ProjectMapProps) {
  const [open, setOpen] = useState('');
  const [moving, setMoving] = useState<Move | null>(null);
  const [progress, setProgress] = useState(1);
  const measuredProject = open || moving?.from;
  const [heading, setHeading] = useState<{id: string; height: number}>();
  const base = useMemo(() => lanesMapStates(entries, width), [entries, width]);
  // Measure the rendered native lines, including the padding on each side.
  // Keep the last widths while a caption is temporarily out of view.
  type Bounds = { title?: MapBox[]; age?: MapBox[] };
  const [bounds, setBounds] = useState<Record<string, Bounds>>({});
  const states = useMemo(() => {
    if (!measuredProject || width < 440 || base.at[''][measuredProject]?.ring !== 'in') return base;
    const boxes: Record<string, MapBox[]> = {};
    for (const [id, place] of Object.entries(base.at[measuredProject])) {
      const size = place.ring === 'out' ? OUTER.size : base.plans[measuredProject].size;
      const measured = bounds[JSON.stringify([id, place.node.title, size])];
      if (measured?.title) boxes[id] = [...measured.title, ...(measured.age ?? [])];
    }
    return Object.keys(boxes).length ? lanesMapStates(entries, width, {project: measuredProject, boxes, heading: heading?.id === measuredProject ? heading.height : undefined}) : base;
  }, [base, bounds, entries, heading, measuredProject, width]);
  function measure(id: string, title: string, size: number, project: boolean): Caption {
    if (width < 440) return {};
    const key = JSON.stringify([id, title, size]);
    const rim = size === OUTER.size;
    const top = size/2 + (rim ? OUTER.gap : size === 52 ? 5 : INNER.gap) + (project ? 9 : 0);
    function record(part: keyof Bounds, lines: MapBox[]) {
      setBounds(old => JSON.stringify(old[key]?.[part]) === JSON.stringify(lines) ? old
        : {...old, [key]: {...old[key], [part]: lines}});
    }
    return {
      onTitle: ({nativeEvent}) => record('title', nativeEvent.lines.map(line => {
        const half = line.width/2 + (project ? 0 : rim ? 4 : 5);
        return [-half, top + line.y, half, top + line.y + line.height];
      })),
      onAge: ({nativeEvent: {layout: {width: w, height, y}}}) => record('age', [[-w/2, top+y, w/2, top+y+height]]),
    };
  }
  const live = useRef<{ token: number; value: Animated.Value } | null>(null), tokens = useRef(0);
  // A finger down on the map, and a move's end held for it: the end swap would unmount the view under the finger and lose its press.
  const down = useRef(false), held = useRef<{ token: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const stop = () => {
    if (held.current) { clearTimeout(held.current.timer); held.current = null; }
    const m = live.current; if (!m) return;
    live.current = null; m.value.removeAllListeners(); m.value.stopAnimation();
  };
  useEffect(() => stop, []);
  // A move ends by the driver's callback or by its own timer, whichever comes first; the ending of a move already ended or replaced does nothing.
  // While a finger is down the end waits for its release or cancel, and comes anyway 1500 ms later (the finger is then taken as gone).
  const end = (token: number, now = false) => {
    if (live.current?.token !== token) return;
    if (down.current && !now) { held.current ??= { token, timer: setTimeout(() => { down.current = false; end(token, true); }, 1500) }; return; }
    stop(); setMoving(null);
  };
  const lift = (e: GestureResponderEvent) => {
    const gone = new Set(e.nativeEvent.changedTouches.map(t => t.identifier));
    down.current = e.nativeEvent.touches.some(t => !gone.has(t.identifier));
    if (!down.current && held.current) end(held.current.token, true);
  };
  // The timer counts from the commit of the move's views and goes with them when the move ends, is replaced or the map unmounts.
  useEffect(() => {
    if (!moving) return;
    const timer = setTimeout(() => end(moving.token), 460 + 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moving]);
  const move = (next: string) => {
    if (next === open) next = '';
    const from = open;
    stop(); setOpen(next);
    if (reduceMotion !== false) { setMoving(null); return; }
    const token = ++tokens.current, value = new Animated.Value(0);
    value.addListener(({value: v}) => { if (live.current?.token === token) setProgress(v); });
    live.current = { token, value };
    setMoving({from, to: next, value, token}); setProgress(0);
    Animated.timing(value, {toValue:1,duration:460,easing:Easing.out(Easing.cubic),useNativeDriver:true}).start(() => end(token));
  };
  const transition = moving ?? {from: open, to: open}, value = moving?.value, at = moving ? progress : 1;
  // Each move's places, links, names and chips are new views keyed by its token, and the views at rest are keyed apart.
  // At rest the plain View, Text and Path are given plain numbers only.
  const layer = moving ? `m${moving.token}` : 'rest', Place = (value ? Animated.View : View) as typeof Animated.View;
  const Name = (value ? Animated.Text : Text) as typeof Animated.Text, Arc = (value ? AnimatedPath : Path) as typeof AnimatedPath;
  // At rest every place stands at both ends of the transition, so a ramp is only ever read at its end.
  const ramp = (inputRange: number[], outputRange: number[], clamp = false) =>
    value ? value.interpolate({inputRange, outputRange, ...(clamp ? {extrapolate: 'clamp' as const} : {})}) : outputRange[outputRange.length - 1];
  const A = states.at[transition.from] ?? states.at[''], B = states.at[transition.to] ?? states.at[''];
  const plan = states.plans[transition.to] ?? states.plans[''], planA = states.plans[transition.from] ?? states.plans[''], nodeById = new Map(nodes.map(n => [n.id,n]));
  const ids = new Set([...Object.keys(A),...Object.keys(B)]);
  // An outer place an opened inner project's names would cover steps back: it fades where it stands, at its own size, and a
  // place that returns fades in at its place in the new state. While it is stepped back it cannot be pressed or focused.
  // A place absent at one end counts as it is at the other, so one stepped back and then folded stays hidden.
  const backA = new Set(states.back[transition.from] ?? []), backB = new Set(states.back[transition.to] ?? []);
  const hiddenA = (id: string) => backA.has(id) || !A[id] && backB.has(id), hiddenB = (id: string) => backB.has(id) || !B[id] && backA.has(id);
  const stepping = (id: string) => hiddenA(id) !== hiddenB(id);
  const fade = (id: string) => hiddenB(id) ? ramp([0,1],[1,0]) : ramp([0,1],[0,1]);
  const atDot = (place: typeof A[string], laneId: string) => {
    const ids = states.dots[place.node.id], index = ids?.indexOf(laneId) ?? -1;
    return index >= 0 ? projectDotAt(place,place.ring === 'in' ? plan.size : 40,index,ids.length) : place;
  };
  const visible = [...ids].map(id => {
    const a=A[id], b=B[id], source=a ?? (b?.node.group ? A[b.node.group] : b), target=b ?? (a?.node.group ? B[a.node.group] : a);
    if (!source || !target) return null;
    if (hiddenA(id) && hiddenB(id)) return null;
    const still = stepping(id) ? (hiddenB(id) ? source : target) : null;
    const from = still ?? (!a && b ? atDot(source,id) : source), to = still ?? (!b && a ? atDot(target,id) : target);
    const current = b ?? a, entry = current.node.entry, isProject = !!entry.project && !current.node.group;
    if (reduceMotion !== false && (!b || backB.has(id))) return null;
    // A place leaving the map, or stepping back, is gone once the move ends; while it goes it cannot be pressed or focused.
    const inert = !b || hiddenB(id);
    const inputRange=Array.from({length:16},(_,i)=>i/15), paths=inputRange.map(t=>mapSwing(from,to,t));
    const translateX=value ? value.interpolate({inputRange,outputRange:paths.map(p=>plan.cx+p.x)}) : plan.cx+to.x, translateY=value ? value.interpolate({inputRange,outputRange:paths.map(p=>plan.cy+p.y)}) : plan.cy+to.y;
    const opacity = still ? fade(id) : isProject ? (!a ? ramp([0.45,1],[0,1],true) : !b ? ramp([0,0.45],[1,0],true) : 1)
      : !b ? ramp([0.88,1],[1,0],true) : 1;
    const scale = still ? 1 : !a ? ramp([0,1],[isProject?0.55:9/(current.ring==='in'?plan.size:40),1]) : !b ? ramp(isProject?[0,0.45]:[0,1],[1,isProject?0.55:9/(current.ring==='in'?plan.size:40)],true) : 1;
    const labelOpacity = !value || still ? undefined : !a ? value.interpolate({inputRange:isProject?[0.7,1]:[0.5,1],outputRange:[0,1],extrapolate:'clamp'}) : !b ? value.interpolate({inputRange:[0,0.3],outputRange:[1,0],extrapolate:'clamp'}) : undefined;
    const size=current.ring==='in'?plan.size:40, hidden=inert;
    return <Place key={`${layer}:${id}`} pointerEvents={hidden ? 'none' : 'box-none'} accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      style={{position:'absolute',left:-size/2,top:-size/2,width:size,height:size,opacity,transform:[{translateX},{translateY},{scale}]}}>
      {isProject ? <ProjectNode {...measure(id,entry.title,size,true)} hideLabel={current.hideLabel} entry={entry} point={still ?? current} size={size} dots={states.dots[id] ?? []} motion={motion} labelOpacity={labelOpacity} hideDots={!!a && !b || !a && !!b && at < 1} hidden={hidden} onPress={()=>move(id)} /> : (() => {
        const node=nodeById.get(id); if(!node) return null;
        const wrapped={...node,state:current.node.group && current.ring==='in' && node.kind==='quiet' ? (entry.cls === 'moving' ? 'in progress' : entry.cls) : node.state,onPress:(e:GestureResponderEvent,ref:React.RefObject<View|null>)=>{if(open && current.node.group!==open) move(''); node.onPress(e,ref);}};
        return plan.size===52 && current.ring==='in' ? <Node {...measure(id,node.title,size,false)} node={wrapped} point={{x:size/2,y:size/2}} size={size} labelOpacity={labelOpacity} hidden={hidden} /> : <RingedNode {...measure(id,node.title,size,false)} hideLabel={current.hideLabel} node={wrapped} point={{x:size/2,y:size/2}} outer={current.ring==='out'} labelOpacity={labelOpacity} hidden={hidden} />;
      })()}
    </Place>;
  });
  const positions = new Map<string, MapPoint>();
  const arcIds = [...new Set([transition.from,transition.to])].filter(Boolean);
  const fadeIn=ramp([0.2,0.8],[0,0.7],true), fadeOut=ramp([0.2,0.8],[0.7,0],true);
  const nameIn=ramp([0.6,1],[0,1],true), nameOut=ramp([0,0.4],[1,0],true);
  const linksInMotion = [...ids].flatMap(id => {
    const a=A[id], b=B[id], current=b ?? a;
    if (!current || (!b && (reduceMotion !== false || at >= 1))) return [];
    if (hiddenA(id) && hiddenB(id) || hiddenB(id) && (reduceMotion !== false || at >= 1)) return [];
    const source=a ?? (b?.node.group ? A[b.node.group] : b), target=b ?? (a?.node.group ? B[a.node.group] : a);
    if (!source || !target) return [];
    const still=stepping(id) ? (hiddenB(id) ? source : target) : null;
    const from=still ?? (!a && b ? atDot(source,id) : source), to=still ?? (!b && a ? atDot(target,id) : target), point=mapSwing(from,to,at);
    positions.set(id, point);
    if (current.ring === 'out' && current.node.entry.cls !== 'working') return [];
    const distance=Math.hypot(point.x,point.y), ux=point.x/distance, uy=point.y/distance, half=plan.size/2;
    if (!distance) return [];
    const tone=current.node.entry.cls==='working'?'working':current.node.entry.cls==='moving'?'moving':'quiet';
    const outer=current.ring==='out', edge=20+(current.node.entry.project?11:2);
    const linkFrom=outer ? {x:plan.cx+point.x-ux*(edge+14),y:plan.cy+point.y-uy*(edge+14)} : {x:plan.cx+ux*half,y:plan.cy+uy*half};
    const linkTo=outer ? {x:plan.cx+point.x-ux*edge,y:plan.cy+point.y-uy*edge} : {x:plan.cx+point.x-ux*half,y:plan.cy+point.y-uy*half};
    const shown=still ? (hiddenB(id) ? 1-at : at) : !a?at:!b?1-at:1;
    return [<View key={`${layer}:${id}`} pointerEvents="none" style={{opacity:shown}}><Link id={outer?`stub-${id}`:id} from={linkFrom} to={linkTo} kind={tone} motion={motion} strokeOpacity={tone==='quiet'?0.22:undefined} /></View>];
  });
  return <Pressable accessible={false} testID="lanes-map-open" accessibilityLabel={`Open project: ${open}`} accessibilityValue={{text:open}} onPress={()=>{if(open)move('');}} style={{width,height:plan.height}}
    onTouchStart={() => { down.current = true; }} onTouchEnd={lift} onTouchCancel={lift}>
    <View testID="lanes-constellation" style={{width,height:plan.height}}>
      <Svg pointerEvents="none" width={width} height={plan.height} style={{position:'absolute'}}>
        <Circle cx={plan.cx} cy={plan.cy} r={plan.radius} stroke={p.green} strokeOpacity={0.16} strokeWidth={1} strokeDasharray="2 4" fill="none" />
        {plan.outerRadius ? <Circle testID="lanes-map-outer-circle" cx={plan.cx} cy={plan.cy} r={plan.outerRadius} stroke={p.green} strokeOpacity={0.13} strokeWidth={1} strokeDasharray="2 4" fill="none" /> : null}
        {arcIds.map(id => { const arc = projectConnector(states.dots[id] ?? [], positions, plan.cx, plan.cy); return arc ? <Arc key={`${layer}:${id}`} testID="lanes-map-project-arc" d={arc} stroke={p.green} strokeWidth={1.5} opacity={id===transition.to?fadeIn:fadeOut} fill="none" /> : null; })}
      </Svg>
      {arcIds.map(id=>{const name=states.names[id];return name ? <Name key={`${layer}:${id}`} testID="lanes-map-project-name"
        onLayout={id === open && width >= 440 ? ({nativeEvent: {layout: {height}}}) =>
          setHeading(prev => prev?.id === id && prev.height === height ? prev : {id, height}) : undefined}
        style={{...label,position:'absolute',left:plan.cx+name.x-40,top:plan.cy+name.y-(heading?.id === id ? heading.height/2 : 7),width:80,textAlign:'center',backgroundColor:p.ink,opacity:id===transition.to?nameIn:nameOut}}>{name.title}</Name> : null;})}
      {linksInMotion}
      <Pressable onPress={()=>{if(open)move('');}}><Hub point={{x:plan.cx,y:plan.cy}} size={plan.hub} assistantName={assistantName} assistantSigil={assistantSigil} /></Pressable>
      {visible}
      {(['busy','quiet'] as const).map(tone=>{
        // A +N is in neither `at` table, so whether it stands at each end comes from that end's plan.
        const id=`+${tone}`, chipOf=(p: typeof plan)=>p.outer?.find(o=>o.kind==='more' && o.tone===tone), ca=chipOf(planA), cb=chipOf(plan);
        const offA=backA.has(id) || !ca && backB.has(id), offB=backB.has(id) || !cb && backA.has(id), o=offB ? ca ?? cb : cb;
        if (!o || o.kind!=='more' || offA && offB || offB && (reduceMotion !== false || at >= 1)) return null;
        const chip=<More key={`${layer}:${tone}`} point={o} count={o.ids.length} busy={tone==='busy'} hidden={offB} onPress={()=>onMore?.(o.ids.flatMap(id=>entries.find(e=>e.id===id)?.lanes.map(l=>l.lane.lane_id) ?? [id]))} />;
        return offA !== offB ? <Place key={`${layer}:${tone}`} testID={`lanes-map-more-fade-${tone}`} pointerEvents={offB ? 'none' : 'box-none'} accessibilityElementsHidden={offB} importantForAccessibility={offB ? 'no-hide-descendants' : 'auto'}
          style={{position:'absolute',left:0,top:0,width,height:plan.height,opacity:ramp([0,1],offB ? [1,0] : [0,1])}}>{chip}</Place> : chip;
      })}
    </View>
  </Pressable>;
}
function ProjectNode({onTitle, onAge, entry,point,size,dots,motion,onPress,labelOpacity,hideDots,hideLabel,hidden=false}: Caption & {hideLabel?:boolean;entry:ReadableLaneEntry;point:{x:number;y:number};size:number;dots:string[];motion:Motion;onPress():void;labelOpacity?:Animated.AnimatedInterpolation<number>;hideDots:boolean;hidden?:boolean}) {
  const quiet=entry.cls==='idle'||entry.cls==='paused', tone=quiet?p.muted:p.green;
  return <View style={{position:'absolute',left:0,top:0,width:size,alignItems:'center'}}>
    <Pressable testID={`lanes-map-project-${entry.id}`} accessibilityRole="button" accessibilityLabel={`${entry.title}, project, ${entry.lanes.length} lanes`} onPress={onPress} disabled={hidden || undefined} style={{width:size,height:size,borderRadius:size/2,borderWidth:1,borderColor:tone,backgroundColor:p.ink,alignItems:'center',justifyContent:'center'}}>
      <LaneIcon lane={{icon:entry.project!.icon}} size={size*.42} color={quiet?p.muted:p.text} />
      {entry.question && !quiet ? <View testID={`lane-needs-you-${entry.id}`} style={{position:'absolute',right:-5,top:-4}}><Bang question color={p.yellow} size={15} filled /></View> : null}
      <Svg pointerEvents="none" width={size+18} height={size+18} style={{position:'absolute',left:-9,top:-9}}><Circle testID={`lanes-map-project-ring-${entry.id}`} cx={(size+18)/2} cy={(size+18)/2} r={size/2+7} stroke={tone} strokeDasharray={[1.5,3.5]} fill="none" /></Svg>
      {!hideDots && dots.map((id,i)=>{const member=entry.lanes.find(l=>l.lane.lane_id===id);if(!member)return null; const pos=projectDotAt(point,size,i,dots.length), busy=member.cls==='working'||member.cls==='moving', color=member.question?p.yellow:busy?p.green:p.muted;
        return <Animated.View key={id} testID={`lanes-map-project-dot-${id}`} accessibilityValue={{text:member.question?'needs-you':member.cls}} style={{position:'absolute',left:size/2+pos.x-point.x-4.5,top:size/2+pos.y-point.y-4.5,width:9,height:9,borderRadius:4.5,borderWidth:busy||member.question?0:1,borderColor:color,backgroundColor:busy||member.question?color:'transparent',opacity:member.cls==='working'&&motion.moving?motion.phase.interpolate({inputRange:[0,0.5,1],outputRange:[1,0.4,1]}):1}} />;})}
    </Pressable>
    {!hideLabel && <Animated.View testID={`lanes-map-project-label-${entry.id}`} style={{opacity:labelOpacity ?? 1,alignItems:'center',marginTop:size===52?14:size===46?13:12,width:100}}><Text onTextLayout={onTitle} style={{fontFamily:Fonts.rajdhani.bold,color:quiet?p.muted:p.text,fontSize:size===52?14:size===46?13:12,textAlign:'center'}}>{entry.title}</Text>
      {size!==40 ? <Text onLayout={onAge} style={{...mono,color:entry.cls==='working'?p.green:p.muted}}>{quiet ? entry.cls : entry.stamp ? `${readableAge(entry.stamp)} ago` : ''}</Text> : null}</Animated.View>}
  </View>;
}
export default function LanesConstellation(props: Parameters<typeof LanesWithoutProjects>[0] & {entries?: Entries; reduceMotion?: boolean | null}) {
  const {entries,reduceMotion,...legacy}=props;
  if (!entries?.some(e=>e.project)) return <LanesWithoutProjects {...legacy} />;
  return <ProjectsMap width={props.width} entries={entries} nodes={[...props.inner,...(props.extra ?? []),...(props.quiet ?? [])]} assistantName={props.assistantName} assistantSigil={props.assistantSigil} motion={props.motion} reduceMotion={reduceMotion ?? null} onMore={props.onMore} />;
}
