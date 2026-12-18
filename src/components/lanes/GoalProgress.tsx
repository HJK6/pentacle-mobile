import React from 'react';
import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { p } from './LaneAtoms';
import { readableLeadGoals, type WorkLane } from 'pentacle-chat-core';

/** The lead goals' progress arcs, outer ring first; `rings={1}` draws only the first (lanes on the outer map circle). */
export function GoalRings({ lane, size, color, rings = 2 }: { lane: WorkLane; size: number; color: string; rings?: 1 | 2 }) {
  return (
    <Svg pointerEvents="none" width={size} height={size} viewBox="0 0 100 100"
      style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
      {[44, 35].slice(0, rings).map((radius, i) => <Circle key={`track-${radius}`} cx={50} cy={50} r={radius} fill="none" stroke={color} strokeWidth={i ? 3.5 : 5} opacity={0.14} />)}
      {readableLeadGoals(lane).slice(0, rings).map(({ goal }, i) => {
        const radius = i ? 35 : 44, circumference = 2 * Math.PI * radius;
        return <React.Fragment key={goal.goal_id || 'default'}>
          <Circle cx={50} cy={50} r={radius} fill="none" stroke={color}
            strokeWidth={i ? 3.5 : 5} opacity={i ? 0.14 : 0.22} />
          <Circle testID={`lane-goal-arc-${lane.lane_id}-${i + 1}`} cx={50} cy={50} r={radius}
            fill="none" stroke={color} strokeWidth={i ? 3.5 : 5} opacity={i ? 0.6 : 1}
            strokeLinecap="round" strokeDasharray={`${Math.max(0, Math.min(1, (goal.total ? goal.done / goal.total : 0))) * circumference} ${circumference}`} />
        </React.Fragment>;
      })}
    </Svg>
  );
}

/** A badge with its progress as an arc from the top: the lane's goals or the goal's items done. */
export function ProgressRing({ size, fraction, color, muted = false, children, testID }: {
  size: number; fraction: number; color: string; muted?: boolean; children: React.ReactNode; testID?: string;
}) {
  const r = 46, c = 2 * Math.PI * r, shown = Math.max(0, Math.min(1, fraction));
  return <View testID={testID} style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
    <Svg pointerEvents="none" width={size} height={size} viewBox="0 0 100 100" style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
      <Circle cx={50} cy={50} r={r} fill={p.ink} stroke={color} strokeWidth={muted ? 3 : 4} opacity={muted ? 0.45 : 0.25} />
      {!muted && shown > 0 ? <Circle testID={testID ? `${testID}-arc` : undefined} cx={50} cy={50} r={r} fill="none" stroke={color} strokeWidth={6}
        strokeLinecap="round" strokeDasharray={`${shown * c} ${c}`} /> : null}
    </Svg>
    {children}
  </View>;
}
/** A goal's badge glyph: a target. */
export function Target({ size, color }: { size: number; color: string }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24"><Circle cx={12} cy={12} r={9} fill="none" stroke={color} strokeWidth={2} />
    <Circle cx={12} cy={12} r={5} fill="none" stroke={color} strokeWidth={2} /><Circle cx={12} cy={12} r={1.6} fill={color} /></Svg>;
}
