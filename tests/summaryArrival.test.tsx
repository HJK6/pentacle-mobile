import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render, renderHook } from '@testing-library/react-native';
import { SummarizedMessage, SummaryScrollContext, useSummaryScroll } from '../src/components/chat/MessageSummary';

const native = require('react-native/jest/MockNativeMethods').default;

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  native.measureInWindow.mockReset();
  jest.useRealTimers();
});

test.each([0, 35, 70, 105, 130, 160, 185, 215, 260, 300])(
  'a tap %i ms after an arrival holds the summary through a delayed native offset', delay => {
    const offset = { current: 480 };
    const following = { current: false };
    let nativeOffset = offset.current;
    let height = 60;
    let anchor = nativeOffset;
    const top = () => 300 + nativeOffset - anchor - (height - 60);
    const scrollToOffset = jest.fn(({ offset: next }) => { nativeOffset = next; });
    const list = { current: { scrollToOffset } };
    const { result } = renderHook(() => useSummaryScroll(list, offset, following, 24));
    const scroll = result.current.scroll;
    act(() => { scroll.resized(600); scroll.contentResized(8000); });
    native.measureInWindow.mockImplementation((done: (x: number, y: number, w: number, h: number) => void) =>
      done(0, top(), 300, height));
    const view = render(<SummaryScrollContext.Provider value={scroll}>
      <SummarizedMessage rowId="one" summaryBubble={<Text>Short</Text>} wordsBubble={<Text>Full message</Text>} />
    </SummaryScrollContext.Provider>);
    const toggle = () => view.getByTestId('message-summary-toggle-one');
    for (const opening of [true, false]) {
      const arrival = opening ? 38 : 63;
      // Native visible-content anchoring has moved both the row and the viewport.
      // JS learns the new scroll offset only after the bubble's layout.
      anchor += arrival;
      nativeOffset += arrival;
      act(() => { scroll.contentResized(8000 + anchor); jest.advanceTimersByTime(delay); });
      fireEvent.press(toggle());
      expect(toggle().props.accessibilityState.expanded).toBe(opening);
      height = opening ? 240 : 60;
      let row = toggle();
      while (!row.props.onLayout) row = row.parent!;
      fireEvent(row, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });
      act(() => jest.advanceTimersByTime(32));
      // The latest native scroll event reports the actual offset, including
      // any first correction made using the stale value.
      act(() => { offset.current = nativeOffset; scroll.emit(); jest.advanceTimersByTime(32); });
      expect(Math.abs(top() - 300)).toBeLessThanOrEqual(2);
      act(() => { offset.current = nativeOffset; scroll.emit(); jest.advanceTimersByTime(650); });
      expect(Math.abs(top() - 300)).toBeLessThanOrEqual(2);
    }
  },
);

test('an arrival between the tap and its measurement keeps the tap, then a drag releases the row', () => {
  const list = { current: { scrollToOffset: jest.fn() } };
  const offset = { current: 480 }, following = { current: false };
  const { result } = renderHook(() => useSummaryScroll(list, offset, following, 24));
  const scroll = result.current.scroll;
  let measured!: (x: number, y: number, w: number, h: number) => void;
  native.measureInWindow.mockImplementation((done: typeof measured) => { measured = done; });
  const view = render(<SummaryScrollContext.Provider value={scroll}>
    <SummarizedMessage rowId="two" summaryBubble={<Text>Short</Text>} wordsBubble={<Text>Full message</Text>} />
  </SummaryScrollContext.Provider>);
  fireEvent.press(view.getByLabelText('Show original message'));
  act(() => { scroll.contentResized(8200); offset.current += 38; scroll.emit(); measured(0, 300, 300, 60); });
  expect(view.getByLabelText('Show summary')).toBeTruthy();
  act(() => { scroll.emit(); jest.advanceTimersByTime(32); });
  act(() => { scroll.cancel(); measured(0, 100, 300, 240); jest.advanceTimersByTime(650); });
  expect(list.current.scrollToOffset).not.toHaveBeenCalled();
});

test('a tap between the layout of an arrival and its move holds the place the reader sees', () => {
  const offset = { current: 480 }, list = { current: { scrollToOffset: jest.fn() } };
  const { result } = renderHook(() => useSummaryScroll(list, offset, { current: false }, 24));
  const { scroll } = result.current;
  let top = 262;
  native.measureInWindow.mockImplementation((done: (x: number, y: number, w: number, h: number) => void) => done(0, top, 300, 60));
  const view = render(<SummaryScrollContext.Provider value={scroll}>
    <SummarizedMessage rowId="three" summaryBubble={<Text>Short</Text>} wordsBubble={<Text>Full message</Text>} />
  </SummaryScrollContext.Provider>);
  // The layout has the new row already, the list's offset not yet: everything measures 38 points off.
  act(() => { scroll.arrives(); scroll.contentResized(8038); });
  top -= 38;
  fireEvent.press(view.getByLabelText('Show original message'));
  act(() => { top += 38; offset.current += 38; scroll.emit(); jest.advanceTimersByTime(32); });
  expect(view.getByLabelText('Show summary')).toBeTruthy();
  act(() => { scroll.emit(); jest.advanceTimersByTime(650); });
  expect(list.current.scrollToOffset).not.toHaveBeenCalled();
});

test('a tap opens the message when the phone reports no move after an arrival', () => {
  const { result } = renderHook(() => useSummaryScroll({ current: { scrollToOffset: jest.fn() } }, { current: 480 }, { current: false }, 24));
  native.measureInWindow.mockImplementation((done: (x: number, y: number, w: number, h: number) => void) => done(0, 262, 300, 60));
  const view = render(<SummaryScrollContext.Provider value={result.current.scroll}>
    <SummarizedMessage rowId="four" summaryBubble={<Text>Short</Text>} wordsBubble={<Text>Full message</Text>} />
  </SummaryScrollContext.Provider>);
  act(() => { result.current.scroll.arrives(); });
  fireEvent.press(view.getByLabelText('Show original message'));
  expect(view.queryByLabelText('Show summary')).toBeNull();
  act(() => { jest.advanceTimersByTime(600); });
  expect(view.getByLabelText('Show summary')).toBeTruthy();
});
