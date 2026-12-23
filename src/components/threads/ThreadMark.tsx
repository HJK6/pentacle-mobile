import React from 'react';
import Svg, { Path } from 'react-native-svg';

export function ThreadMark({ path, color, size = 20 }: { path: string; color: string; size?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 16 16" accessible={false}>
    <Path testID="thread-mark-path" d={path} stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </Svg>;
}
