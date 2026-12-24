import React, { createContext, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { localizeUtcInText, type PentacleMessageSummary } from 'pentacle-chat-core';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';

const ICON = 34;
// The Web client's expand and collapse control icons.
const EXPAND = 'M4 9V4h5m6 0h5v5M20 15v5h-5M9 20H4v-5';
const COLLAPSE = 'M9 4v5H4m11-5v5h5M9 20v-5H4m11 5v-5h5';

/** What an open bubble asks of the inverted transcript list. */
export type SummaryScroll = {
  /** Stop following the newest message while a bubble changes height. */
  pause: () => void;
  /** Move the transcript so that a bubble's top stays where it was. */
  shift: (dy: number) => void;
  onScroll: (listener: () => void) => () => void;
  /** The lower edge of the visible transcript, in window coordinates. */
  bottom: (done: (y: number) => void) => void;
};
export const SummaryScrollContext = createContext<SummaryScroll | null>(null);

type List = { scrollToOffset: (params: { offset: number; animated: boolean }) => void };
type Measured = { measureInWindow?: (done: (x: number, y: number, width: number, height: number) => void) => void };

export function useSummaryScroll(list: RefObject<List | null>, offset: MutableRefObject<number>,
  following: MutableRefObject<boolean>, nearBottom: number) {
  return useMemo(() => {
    const listeners = new Set<() => void>();
    return {
      pause: () => { following.current = false; },
      shift: (dy: number) => {
        const next = Math.max(0, offset.current + dy);
        following.current = next <= nearBottom;
        if (Math.abs(dy) > 0.5) list.current?.scrollToOffset({ offset: next, animated: false });
      },
      onScroll: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      emit: () => listeners.forEach(listener => listener()),
      bottom: (done: (y: number) => void) => {
        const view = (list.current as unknown as { getNativeScrollRef?: () => Measured | null } | null)?.getNativeScrollRef?.();
        view?.measureInWindow?.((_x, y, _width, height) => done(y + height));
      },
    };
  }, [list, offset, following, nearBottom]);
}

export function SummaryPoints({ summary, timestamp, style }: {
  summary: PentacleMessageSummary; timestamp?: string; style: StyleProp<TextStyle>;
}) {
  return <View testID="message-summary-points">
    {summary.text.split('\n').filter(line => line.trim()).map((line, index) => <View key={index} style={[styles.point, index > 0 && styles.pointGap]}>
      <Text selectable={false} style={style}>•</Text>
      <Text selectable={false} style={[style, styles.pointText]}>{localizeUtcInText(line, timestamp)}</Text>
    </View>)}
  </View>;
}

/** The bubble shows the summary; the icon beside it shows the exact words in the same place. */
export function SummarizedMessage({ rowId, summaryBubble, wordsBubble }: {
  rowId: string; summaryBubble: React.ReactNode; wordsBubble: React.ReactNode;
}) {
  const { palette } = useActiveTheme();
  const scroll = useContext(SummaryScrollContext);
  const [original, setOriginal] = useState(false);
  const [lift, setLift] = useState(0);
  const row = useRef<View>(null);
  const heldTop = useRef<number | null>(null);

  // A bubble taller than the screen keeps its icon at the lower edge of the visible part.
  const place = () => {
    if (!original || !scroll) return;
    row.current?.measureInWindow((_x, y, _width, height) => scroll.bottom(bottom => {
      const next = Math.min(Math.max(0, y + height - bottom), Math.max(0, height - ICON));
      setLift(current => Math.abs(current - next) > 1 ? next : current);
    }));
  };
  const placeRef = useRef(place);
  placeRef.current = place;
  useEffect(() => {
    if (!original) { setLift(0); return; }
    return scroll?.onScroll(() => placeRef.current());
  }, [original, scroll]);

  const toggle = () => {
    if (!scroll || !row.current) { setOriginal(value => !value); return; }
    scroll.pause();
    row.current.measureInWindow((_x, y) => { heldTop.current = y; setOriginal(value => !value); });
  };
  const settle = () => requestAnimationFrame(() => {
    const before = heldTop.current;
    heldTop.current = null;
    if (before === null) { placeRef.current(); return; }
    row.current?.measureInWindow((_x, y) => { scroll?.shift(before - y); placeRef.current(); });
  });

  return <View style={styles.message}>
    <View ref={row} style={styles.row} onLayout={settle} collapsable={false}>
      <Pressable testID={`message-summary-toggle-${rowId}`} accessibilityRole="button" accessibilityLabel="Show original message"
        accessibilityState={{ expanded: original }} onPress={toggle}
        style={[styles.icon, lift > 0 && { transform: [{ translateY: -lift }] }]}>
        <Svg width={17} height={17} viewBox="0 0 24 24" accessible={false}>
          <Path d={original ? COLLAPSE : EXPAND} stroke={original ? palette.green : palette.dim} strokeWidth={1.5} fill="none" />
        </Svg>
      </Pressable>
      <View style={styles.bubble}>{original ? wordsBubble : summaryBubble}</View>
    </View>
    {!original && <Text selectable={false} style={[styles.word, { color: palette.dim }]}>Summarized</Text>}
  </View>;
}

const styles = StyleSheet.create({
  message: { alignSelf: 'stretch', alignItems: 'flex-end' },
  row: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'flex-end' },
  icon: { width: ICON, height: ICON, alignItems: 'center', justifyContent: 'center' },
  bubble: { flexShrink: 1, maxWidth: '84%', alignItems: 'flex-end' },
  word: { marginTop: 4, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 10 },
  point: { flexDirection: 'row', gap: 8 },
  pointGap: { marginTop: 5 },
  pointText: { flexShrink: 1 },
});
