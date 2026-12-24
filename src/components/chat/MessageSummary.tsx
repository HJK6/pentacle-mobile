import React, { createContext, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { localizeUtcInText, type PentacleMessageSummary } from 'pentacle-chat-core';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';

const ICON = 34;
// The held icon sits this far above the lower edge of the visible transcript.
const ICON_LIFT = 6;
const HOLD_MS = 600;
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

/**
 * The transcript's side of holding a bubble's top. A short chat cannot scroll far enough on its
 * own, so `spacer` is the room to add above the oldest row.
 */
export function useSummaryScroll(list: RefObject<List | null>, offset: MutableRefObject<number>,
  following: MutableRefObject<boolean>, nearBottom: number) {
  const [spacer, setSpacer] = useState(0);
  const size = useRef({ viewport: 0, content: 0, spacer: 0, wanted: 0, target: null as number | null });
  const scroll = useMemo(() => {
    const listeners = new Set<() => void>();
    const go = (next: number) => list.current?.scrollToOffset({ offset: next, animated: false });
    return {
      pause: () => { following.current = false; },
      shift: (dy: number) => {
        const next = Math.max(0, offset.current + dy);
        following.current = next <= nearBottom;
        if (Math.abs(dy) <= 0.5) return;
        const { viewport, content, spacer: applied } = size.current;
        const wanted = viewport ? Math.max(0, Math.ceil(next + viewport - (content - applied))) : 0;
        const grows = wanted > applied;
        size.current.target = grows ? next : null;
        if (wanted !== size.current.wanted) { size.current.wanted = wanted; setSpacer(wanted); }
        if (!grows) go(next);
      },
      resized: (viewport: number) => { size.current.viewport = viewport; },
      contentResized: (content: number) => {
        const held = size.current;
        held.content = content;
        held.spacer = held.wanted;
        // The room is laid out now, so the scroll the list would have clamped can happen.
        if (held.target !== null && content - held.viewport >= held.target - 1) { go(held.target); held.target = null; }
      },
      onScroll: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      emit: () => listeners.forEach(listener => listener()),
      bottom: (done: (y: number) => void) => {
        const view = (list.current as unknown as { getNativeScrollRef?: () => Measured | null } | null)?.getNativeScrollRef?.();
        view?.measureInWindow?.((_x, y, _width, height) => done(y + height));
      },
    };
  }, [list, offset, following, nearBottom]);
  return { scroll, spacer };
}

/** Keep a row's top where it was while `change` alters its height in the inverted list. */
export function useHeldTop(settled?: () => void) {
  const scroll = useContext(SummaryScrollContext);
  const row = useRef<View>(null);
  const heldTop = useRef<number | null>(null);
  const release = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(release.current), []);
  const hold = (change: () => void) => {
    if (!scroll || !row.current) { change(); return; }
    scroll.pause();
    row.current.measureInWindow((_x, y) => {
      heldTop.current = y;
      // Native text can settle its size over several layouts.
      clearTimeout(release.current);
      release.current = setTimeout(() => { heldTop.current = null; }, HOLD_MS);
      change();
    });
  };
  const settle = () => requestAnimationFrame(() => {
    const before = heldTop.current;
    if (before === null) { settled?.(); return; }
    row.current?.measureInWindow((_x, y) => { scroll?.shift(before - y); settled?.(); });
  });
  return { row, hold, settle };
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
      const next = Math.min(Math.max(0, y + height - bottom + ICON_LIFT), Math.max(0, height - ICON));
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
      <Pressable testID={`message-summary-toggle-${rowId}`} accessibilityRole="button" accessibilityLabel={original ? 'Show summary' : 'Show original message'}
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
  row: { alignSelf: 'stretch', gap: 2, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'flex-end' },
  icon: { width: ICON, height: ICON, alignItems: 'center', justifyContent: 'center' },
  bubble: { flexShrink: 1, maxWidth: '84%', alignItems: 'flex-end' },
  word: { marginTop: 4, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 10 },
  point: { flexDirection: 'row', gap: 8 },
  pointGap: { marginTop: 4 },
  pointText: { flexShrink: 1 },
});
