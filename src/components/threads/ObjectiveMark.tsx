import React from 'react';
import Svg, { Circle } from 'react-native-svg';

/** The mark of an objective, shared by the chat's event line and the Status log row. */
export function ObjectiveMark({ color, size = 19 }: { color: string; size?: number }) {
  return <Svg testID="thread-objective-mark" width={size} height={size} viewBox="0 0 24 24" accessible={false}>
    {[9, 5].map(radius => <Circle key={radius} cx={12} cy={12} r={radius} stroke={color} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" fill="none" />)}
    <Circle cx={12} cy={12} r={1.6} fill={color} />
  </Svg>;
}

/** The ring of a scope, in the same two places. */
export function ScopeMark({ color, size = 19 }: { color: string; size?: number }) {
  return <Svg testID="thread-scope-mark" width={size} height={size} viewBox="0 0 24 24" accessible={false}>
    <Circle cx={12} cy={12} r={3.5} stroke={color} strokeWidth={1.8} fill="none" />
  </Svg>;
}
