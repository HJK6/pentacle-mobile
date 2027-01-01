import React, { createContext, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { localizeUtcInText } from 'pentacle-chat-core';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';

const ICON = 34;
// The held icon sits this far above the lower edge of the visible transcript.
const ICON_LIFT = 6;
const HOLD_MS = 600;
// A tap waits for the move that an arrival makes. A busy phone reports it up to 300 ms after the row is there.
// An added row always makes one, so this is only the end if the report never comes.
const ARRIVAL_MS = 600;
// The Web client's expand and collapse control icons.
const EXPAND = 'M4 9V4h5m6 0h5v5M20 15v5h-5M9 20H4v-5';
const COLLAPSE = 'M9 4v5H4m11-5v5h5M9 20v-5H4m11 5v-5h5';

/** What an open bubble asks of the inverted transcript list. */
export type SummaryScroll = {
  /** Stop following the newest message while a bubble changes height. */
  pause: () => void;
  currentHold?: () => number;
  /** Calls back once no arrival is between its layout and its move. Until then a place measured on screen is wrong by the arrival. */
  atRest?: (ready: () => void) => void;
  onResize?: (listener: () => void) => () => void;
  /** Move the transcript so that a bubble's top stays where it was. */
  shift: (dy: number) => void;
  onScroll: (listener: () => void) => () => void;
  /** How much of the lower edge the strip behind the arrow button covers. */
  cover: (height: number) => void;
  /** The lower edge of the visible transcript, in window coordinates. */
  bottom: (done: (y: number) => void) => void;
};
export const SummaryScrollContext = createContext<SummaryScroll | null>(null);

type List = { scrollToOffset: (params: { offset: number; animated: boolean }) => void };
type Measured = { measureInWindow?: (done: (x: number, y: number, width: number, height: number) => void) => void };

/**
 * The transcript's side of holding a bubble's top. A short chat cannot scroll far enough on its
 * own, so `spacer` is the room to add above the oldest row. `landed` hears whether a shift ends at
 * the newest message: the list may be there already and then reports nothing.
 */
export function useSummaryScroll(list: RefObject<List | null>, offset: MutableRefObject<number>,
  following: MutableRefObject<boolean>, nearBottom: number, landed?: (atBottom: boolean) => void) {
  const [spacer, setSpacer] = useState(0);
  const size = useRef({ viewport: 0, content: 0, spacer: 0, wanted: 0, target: null as number | null });
  const scroll = useMemo(() => {
    const listeners = new Set<() => void>();
    let generation = 0;
    let onResize: (() => void) | undefined;
    let wasFollowing = following.current;
    let covered = 0;
    let arriving: ReturnType<typeof setTimeout> | undefined;
    const waiting: (() => void)[] = [];
    const arrived = () => {
      clearTimeout(arriving);
      arriving = undefined;
      waiting.splice(0).forEach(ready => ready());
    };
    const cancel = () => { generation++; onResize = undefined; size.current.target = null; };
    const go = (next: number) => list.current?.scrollToOffset({ offset: next, animated: false });
    return {
      cancel,
      currentHold: () => generation,
      /** A row is added below a reader. The next scroll event has the list's new offset. */
      arrives: () => { clearTimeout(arriving); arriving = setTimeout(arrived, ARRIVAL_MS); },
      atRest: (ready: () => void) => { if (arriving === undefined) ready(); else waiting.push(ready); },
      onResize: (listener: () => void) => {
        onResize = listener;
        return () => { if (onResize === listener) onResize = undefined; };
      },
      pause: () => {
        cancel();
        wasFollowing = following.current;
        following.current = false;
        landed?.(false);
      },
      shift: (dy: number) => {
        const next = Math.max(0, offset.current + dy);
        following.current = wasFollowing && next <= nearBottom;
        landed?.(following.current);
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
        // An arrival can move the bubble without changing its own layout.
        else onResize?.();
      },
      onScroll: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      emit: () => {
        arrived();
        listeners.forEach(listener => listener());
        // Native anchoring can report an arrival's offset after the row layout.
        // Recheck the held top with that offset, unless we still need more room.
        if (size.current.target === null) onResize?.();
      },
      cover: (height: number) => {
        if (height === covered) return;
        covered = height;
        listeners.forEach(listener => listener());
      },
      bottom: (done: (y: number) => void) => {
        const view = (list.current as unknown as { getNativeScrollRef?: () => Measured | null } | null)?.getNativeScrollRef?.();
        view?.measureInWindow?.((_x, y, _width, height) => done(y + height - covered));
      },
    };
  }, [list, offset, following, nearBottom, landed]);
  return { scroll, spacer };
}

/** Keep a row's top where it was while `change` alters its height in the inverted list. */
export function useHeldTop(settled?: () => void) {
  const scroll = useContext(SummaryScrollContext);
  const row = useRef<View>(null);
  const heldTop = useRef<number | null>(null);
  const release = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const request = useRef(0);
  const unsubscribe = useRef<(() => void) | undefined>(undefined);
  const generation = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    request.current++;
    unsubscribe.current?.();
    clearTimeout(release.current);
    heldTop.current = null;
  }, []);
  const hold = (change: () => void) => {
    if (!scroll || !row.current) { change(); return; }
    const target = row.current;
    scroll.pause();
    generation.current = scroll.currentHold?.();
    const id = ++request.current;
    heldTop.current = null;
    const measure = () => target.measureInWindow((_x, y) => {
      if (target !== row.current || id !== request.current || generation.current !== scroll.currentHold?.()) return;
      heldTop.current = y;
      // Native text can settle its size over several layouts.
      clearTimeout(release.current);
      unsubscribe.current?.();
      unsubscribe.current = scroll.onResize?.(settle);
      release.current = setTimeout(() => {
        unsubscribe.current?.();
        heldTop.current = null;
      }, HOLD_MS);
      change();
    });
    if (scroll.atRest) scroll.atRest(measure); else measure();
  };
  const settle = () => {
    const before = heldTop.current;
    if (before === null) { settled?.(); return; }
    // Native measurements can arrive after the next layout, a different
    // expansion, or a drag. Only this row's newest layout can move the list.
    const id = ++request.current;
    const target = row.current;
    const valid = () => id === request.current && row.current === target && heldTop.current === before
      && generation.current === scroll?.currentHold?.();
    requestAnimationFrame(() => {
      if (valid()) target?.measureInWindow((_x, y) => {
        if (!valid() || !Number.isFinite(y)) return;
        scroll?.shift(before - y);
        settled?.();
      });
    });
  };
  return { row, hold, settle };
}

export function SummaryPoints({ text, timestamp, style }: {
  text: string; timestamp?: string; style: StyleProp<TextStyle>;
}) {
  return <View testID="message-summary-points">
    {text.split('\n').filter(line => line.trim()).map((line, index) => <View key={index} style={[styles.point, index > 0 && styles.pointGap]}>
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
  const placeRef = useRef(() => {});
  const { row, hold, settle } = useHeldTop(() => placeRef.current());

  // A bubble taller than the screen keeps its icon at the lower edge of the visible part.
  const place = () => {
    if (!original || !scroll) return;
    row.current?.measureInWindow((_x, y, _width, height) => scroll.bottom(bottom => {
      const next = Math.min(Math.max(0, y + height - bottom + ICON_LIFT), Math.max(0, height - ICON));
      setLift(current => Math.abs(current - next) > 1 ? next : current);
    }));
  };
  placeRef.current = place;
  useEffect(() => {
    if (!original) { setLift(0); return; }
    return scroll?.onScroll(() => placeRef.current());
  }, [original, scroll]);

  const toggle = () => hold(() => setOriginal(value => !value));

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
