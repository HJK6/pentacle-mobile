import { useCallback, useRef } from 'react';
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native';
import { traceThreadStatus } from './threadStatusTrace';

export type PanelPlace = { offset: number; row: string | null; delta: number };
type Geometry = { y: number; height: number };

/** ScrollView children report their content coordinates. Capture before an
 * asynchronous tap so reflow or a later read cannot replace the return place. */
export function useStatusPanelPosition(panel: 'Status' | 'Event log') {
  const scrollRef = useRef<ScrollView>(null);
  const rows = useRef(new Map<string, Geometry>());
  const y = useRef(0);
  const viewport = useRef(Infinity);
  const pending = useRef<{ place: PanelPlace; target: number; rowPresent: boolean } | null>(null);
  const layout = (key: string) => (event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    rows.current.set(key, { y, height });
  };
  const observed = useCallback((offset: number) => {
    y.current = offset;
    const restore = pending.current;
    if (restore && Math.abs(offset - restore.target) <= 2) {
      pending.current = null;
      traceThreadStatus('thread_status_origin_restored', { panel, row_id: restore.place.row, offset, target_offset: restore.target, row_present: restore.rowPresent });
    }
  }, [panel]);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => observed(event.nativeEvent.contentOffset.y), [observed]);
  const onLayout = (event: LayoutChangeEvent) => { viewport.current = event.nativeEvent.layout.height; };
  const capture = (): PanelPlace => {
    const offset = y.current;
    const visible = [...rows.current.entries()].sort((a, b) => a[1].y - b[1].y)
      .find(([, geometry]) => geometry.y + geometry.height > offset && geometry.y < offset + viewport.current);
    const place = { offset, row: visible?.[0] ?? null, delta: visible ? offset - visible[1].y : 0 };
    traceThreadStatus('thread_status_origin_captured', { panel, row_id: place.row, offset });
    return place;
  };
  const restore = (place: PanelPlace) => {
    const geometry = place.row ? rows.current.get(place.row) : undefined;
    const target = Math.max(0, geometry ? geometry.y + place.delta : place.offset);
    pending.current = { place, target, rowPresent: !!geometry };
    if (Math.abs(y.current - target) <= 2) observed(y.current);
    scrollRef.current?.scrollTo({ y: target, animated: false });
  };
  const retain = (keys: readonly string[]) => {
    const current = new Set(keys);
    for (const key of rows.current.keys()) if (!current.has(key)) rows.current.delete(key);
  };
  return { scrollRef, layout, onScroll, onLayout, capture, restore, retain };
}
export type StatusPanelPosition = ReturnType<typeof useStatusPanelPosition>;
