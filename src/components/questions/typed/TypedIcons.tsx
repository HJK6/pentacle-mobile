import React from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { PentacleQuestionCardKind } from 'pentacle-chat-core';

const base = { fill: 'none', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export function KindIcon({ kind, subkind, color, size = 15 }: {
  kind: PentacleQuestionCardKind; subkind?: string; color: string; size?: number;
}) {
  if (kind === 'review' && subkind === 'report') {
    return <Svg width={size} height={size} viewBox="0 0 24 24" {...base} stroke={color}>
      <Path d="M14 2H5v20h14V7l-5-5ZM14 2v6h5M9 12h6M9 16h4" />
    </Svg>;
  }
  // A secret entry card is marked with the lock (qtypes-secret).
  if (kind === 'input' && subkind === 'secret') {
    return (
      <Svg testID="questions-kind-lock" width={size} height={size} viewBox="0 0 24 24" {...base} stroke={color}>
        <Rect x="5" y="11" width="14" height="10" rx="2" /><Path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </Svg>
    );
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" {...base} stroke={color}>
      {kind === 'approval' ? <><Circle cx="12" cy="12" r="9" /><Path d="M8 12.5l2.8 2.8L16 9.5" /></> : null}
      {kind === 'decision' ? <Path d="M12 21v-7l-6-6V3M12 14l6-6V3" /> : null}
      {kind === 'action' ? <Path d="M13 2 5 13h6l-1 9 8-11h-6z" /> : null}
      {kind === 'input' ? <Path d="M4 20h16M6 16 16 6l3 3L9 19H6z" /> : null}
      {kind === 'check' ? <><Path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><Circle cx="12" cy="12" r="3" /></> : null}
      {kind === 'review' ? <><Rect x="3" y="4" width="18" height="12" rx="2" /><Path d="M8 20h8M12 16v4" /></> : null}
    </Svg>
  );
}

export const WarnIcon = ({ color, size = 14 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" {...base} stroke={color}><Path d="M12 3 2 20h20zM12 10v4M12 17v.5" /></Svg>
);
export const ClockIcon = ({ color, size = 12 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" {...base} stroke={color}><Circle cx="12" cy="12" r="9" /><Path d="M12 7v5l3 2" /></Svg>
);
export const ChevronRightIcon = ({ color, size = 15 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" {...base} stroke={color}><Path d="M9 5l7 7-7 7" /></Svg>
);
export const ChevronLeftIcon = ({ color, size = 18 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" {...base} stroke={color}><Path d="M15 5l-7 7 7 7" /></Svg>
);
export const ExternalIcon = ({ color, size = 15 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" {...base} stroke={color}><Path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></Svg>
);
export const CheckIcon = ({ color, size = 16 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" {...base} stroke={color}><Path d="M5 12.5l4.5 4.5L19 7.5" /></Svg>
);
export const MicIcon = ({ color, size = 20 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" {...base} stroke={color}><Rect x="9" y="3" width="6" height="11" rx="3" /><Path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></Svg>
);
export const ExpandIcon = ({ color, size = 13 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" {...base} stroke={color}><Path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" /></Svg>
);
