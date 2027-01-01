import React from 'react';
import { FlatList, View, type CellRendererProps } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { createRowPlaces } from '../src/components/chat/rowPlaces';

// The real list of React Native with a stand-in for the phone: it lays the rows out, cuts the position
// at the end of the chat, keeps the first visible row in place and then reports all of it, in the order of iOS.
const VIEWPORT = 518, HEADER = 116, FOOTER = 112;
type Row = { id: string; height: number; drawnFirst?: number };
type Box = { key: string; y: number; height: number };

function chat(rows: Row[], remember = true) {
  const places = createRowPlaces(() => offset > 40);
  const ref = React.createRef<FlatList<Row>>();
  const Cell = (cell: CellRendererProps<Row>) => React.createElement('Cell', { ...cell, children: undefined });
  let data = rows, offset = 0, length = 0, boxes: Box[] = [], drawn = new Set<string>();
  const list = () => <FlatList ref={ref} inverted data={data} keyExtractor={row => row.id} renderItem={() => null} CellRendererComponent={Cell}
    ListHeaderComponent={<View />} ListFooterComponent={<View />} initialNumToRender={4} maxToRenderPerBatch={2} windowSize={21}
    maintainVisibleContentPosition={{ minIndexForVisible: 0 }} removeClippedSubviews={false} />;
  let tree!: ReactTestRenderer;
  act(() => { tree = create(list()); });
  if (remember) places.serve(ref.current);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const inner = () => (ref.current as any)._listRef;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const content = (node: any): any[] | undefined => node?.children?.some((child: any) => child.type === 'Cell') ? node.children
    : node?.children?.map(content).find(Boolean);
  const scrolled = () => inner()._onScroll({ timeStamp: Date.now(), nativeEvent: { contentOffset: { x: 0, y: offset },
    contentSize: { width: 300, height: length }, layoutMeasurement: { width: 300, height: VIEWPORT } } });
  const lay = () => {
    const events: (() => void)[] = [], before = offset, next: Box[] = [];
    let y = 0;
    content(tree.toJSON())!.forEach((node, place, all) => {
      const cell = node.type === 'Cell', spacer = [node.props.style].flat(9).find(style => style?.height !== undefined);
      const key = cell ? node.props.cellKey : `${place}`;
      const height = cell ? !drawn.has(key) && node.props.item.drawnFirst || node.props.item.height
        : place === 0 ? HEADER : place === all.length - 1 ? FOOTER : spacer.height;
      const was = boxes.find(box => box.key === key), top = y;
      next.push({ key, y, height });
      if (cell && (was?.y !== y || was.height !== height)) events.push(() => {
        const layout = { x: 0, y: top, width: 300, height };
        places.measured(key, node.props.index, layout);
        node.props.onLayout({ nativeEvent: { layout } });
      });
      y += height;
    });
    drawn = new Set(next.map(box => box.key));
    const anchor = boxes.find(box => box.y + box.height > offset), now = next.find(box => box.key === anchor?.key);
    offset = Math.min(offset, Math.max(0, y - VIEWPORT));
    if (anchor && now) offset += now.y - anchor.y;
    const changed = y !== length;
    boxes = next; length = y;
    act(() => {
      events.forEach(event => event());
      if (changed) inner()._onContentSizeChange(300, y);
      if (offset !== before) scrolled();
    });
    return changed;
  };
  const run = (ms: number) => {
    let changes = 0;
    for (let t = 0; t < ms; t += 10) { act(() => { jest.advanceTimersByTime(10); }); if (lay()) changes++; }
    return changes;
  };
  act(() => { inner()._onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: VIEWPORT } } }); });
  lay(); run(500);
  return {
    run,
    /** From the newest row to this one. */
    above: (key: string) => boxes.find(row => row.key === key)!.y,
    place: (key: string) => { const box = boxes.find(row => row.key === key); return box && Math.round(box.y - offset); },
    /** To an old message and not through the ones between, as a link does. */
    jump: (index: number) => {
      for (let step = 0; step < 12; step++) {
        offset = Math.min(inner()._listMetrics.getCellMetricsApprox(index, inner().props).offset, length - VIEWPORT);
        act(scrolled); run(120);
      }
      run(3000);
      return boxes.find(box => /^m/.test(box.key) && box.y + box.height > offset)!.key;
    },
    arrive: (row: Row) => { data = [row, ...data]; act(() => { tree.update(list()); }); lay(); },
  };
}
const heights = (seed: number) => () => {
  const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  return Math.round(next() < 0.6 ? 38 + 40 * next() : 56 + 190 * next());
};

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

test.each([7, 21, 1234])('an arrival moves an old message by its own height and by nothing else (%i)', seed => {
  const height = heights(seed);
  const shown = chat(Array.from({ length: 265 }, (_, i) => ({ id: `m${i}`, height: height() })));
  const reading = shown.jump(200), place = shown.place(reading);
  for (let n = 0; n < 8; n++) {
    const row = { id: `n${n}`, height: height() }, before = shown.above(reading);
    shown.arrive(row);
    expect(shown.above(reading) - before).toBeCloseTo(row.height, 3);
    // At the far old end the list may still count one measured row.
    shown.run(1000);
    expect(shown.run(2000)).toBe(0);
    expect(shown.place(reading)).toBe(place);
  }
});

// Without the row memory the chat of these heights changes its length on every step, for as long as it is open.
test.each([6, 11, 20])('the chat does not tremble after an arrival (%i)', seed => {
  const height = heights(seed);
  const shown = chat(Array.from({ length: 265 }, (_, i) => ({ id: `m${i}`, height: height(), drawnFirst: i % 3 ? undefined : 146 })));
  shown.jump(200);
  const changes = Array.from({ length: 8 }, (_, n) => {
    shown.arrive({ id: `n${n}`, height: height() }); shown.run(1000);
    return shown.run(1000);
  });
  expect(changes).toEqual(Array(8).fill(0));
});
