// The real chat row with a saved summary: what it shows, and what the icon and a long press give back.
import React from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import { assembleChatRows, TranscriptRow } from '../app/pentacle/session/[streamId]';
import { SummarizedMessage, SummaryScrollContext, useHeldTop, useSummaryScroll, type SummaryScroll } from '../src/components/chat/MessageSummary';
import type { VoiceTake } from '../src/services/voiceDelivery';
import { StyleSheet, Text } from 'react-native';

const MockNativeMethods = require('react-native/jest/MockNativeMethods').default;

jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@expo/vector-icons', () => ({ FontAwesome: 'FontAwesome' }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());

const chrome = { border: '#222', surface: '#111', header: '#000', color: '#0f0', accent: '#0f0', label: 'host' } as any;
const words = 'So the thing is, I want one tempo for both editors, not two.';
const item = (extra: Partial<PentacleTranscriptItem> = {}) => ({ id: 'input_1', kind: 'USER', text: words, isUser: true,
  displayRule: 'bubble:user', tone: 'user', label: '', ...extra }) as unknown as PentacleTranscriptItem;
const summary = { text: 'One tempo for both editors\nDo not set it twice', revision: 1 };
const toggle = () => screen.getByTestId('message-summary-toggle-input_1');

test('a message with no summary is drawn with nothing added', () => {
  render(<TranscriptRow item={item()} chrome={chrome} streamId="home:claude:one" />);
  expect(screen.getByText(words)).toBeTruthy();
  expect(screen.queryByTestId('message-summary-toggle-input_1')).toBeNull();
  expect(screen.queryByText('Summarized')).toBeNull();
});

test('the bubble shows the summary, the icon shows the exact words in its place, and a long press copies them', () => {
  const onCopy = jest.fn();
  render(<TranscriptRow item={item({ summary })} chrome={chrome} streamId="home:claude:one" onCopy={onCopy} />);
  expect(screen.queryByText(words)).toBeNull();
  expect(screen.getByText('One tempo for both editors')).toBeTruthy();
  expect(screen.getByText('Do not set it twice')).toBeTruthy();
  expect(screen.getByText('Summarized')).toBeTruthy();
  expect(toggle().props.accessibilityState).toEqual({ expanded: false });
  fireEvent(screen.getByTestId('message-bubble-input_1'), 'longPress');
  expect(onCopy).toHaveBeenLastCalledWith(expect.objectContaining({ text: words }));

  fireEvent.press(toggle());
  expect(screen.getByText(words)).toBeTruthy();
  expect(screen.queryByTestId('message-summary-points')).toBeNull();
  expect(screen.queryByText('Summarized')).toBeNull();
  expect(toggle().props.accessibilityState).toEqual({ expanded: true });
  expect(toggle().props.accessibilityLabel).toBe('Show summary');

  fireEvent.press(toggle());
  expect(screen.queryByText(words)).toBeNull();
  expect(screen.getByText('Summarized')).toBeTruthy();
});

test('opening holds the top of the bubble where it was', () => {
  let top = 400;
  MockNativeMethods.measureInWindow.mockImplementation((done: (x: number, y: number, w: number, h: number) => void) =>
    done(0, top, 300, 60));
  const frame = jest.spyOn(global, 'requestAnimationFrame').mockImplementation(run => { run(0); return 0; });
  const scroll = { pause: jest.fn(), shift: jest.fn(), onScroll: () => () => {}, bottom: (done: (y: number) => void) => done(800) } as unknown as SummaryScroll;
  render(<SummaryScrollContext.Provider value={scroll}>
    <SummarizedMessage rowId="input_1" summaryBubble={<Text>short</Text>} wordsBubble={<Text>long</Text>} />
  </SummaryScrollContext.Provider>);
  fireEvent.press(toggle());
  expect(scroll.pause).toHaveBeenCalled();
  expect(screen.getByText('long')).toBeTruthy();
  const row = toggle().parent!;
  let held = row;
  while (!held.props.onLayout) held = held.parent!;
  top = 120;
  fireEvent(held, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 200 } } });
  expect(scroll.shift).toHaveBeenCalledWith(400 - 120);
  // Native text can settle its size over a later layout; the top is still held.
  top = 350;
  fireEvent(held, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 240 } } });
  expect(scroll.shift).toHaveBeenLastCalledWith(400 - 350);
  MockNativeMethods.measureInWindow.mockReset();
  frame.mockRestore();
});

test('the icon of an opened long message stays above the strip that covers the lower edge of the transcript', () => {
  const nativeList = { measureInWindow: (done: (x: number, y: number, w: number, h: number) => void) => done(0, 100, 400, 500) };
  const { result } = renderHook(() => useSummaryScroll({ current: { scrollToOffset: jest.fn(), getNativeScrollRef: () => nativeList } as never },
    { current: 480 }, { current: false }, 24));
  // The bubble goes on below the transcript, which ends at 600.
  MockNativeMethods.measureInWindow.mockImplementation((done: (x: number, y: number, w: number, h: number) => void) => done(0, 300, 300, 1000));
  render(<SummaryScrollContext.Provider value={result.current.scroll}>
    <SummarizedMessage rowId="input_1" summaryBubble={<Text>short</Text>} wordsBubble={<Text>long</Text>} />
  </SummaryScrollContext.Provider>);
  fireEvent.press(toggle());
  const lowerEdge = () => 1300 + (StyleSheet.flatten(toggle().props.style).transform?.[0].translateY ?? 0);
  act(() => result.current.scroll.emit());
  expect(lowerEdge()).toBe(594);
  act(() => result.current.scroll.cover(46));
  expect(lowerEdge()).toBe(548);
  act(() => result.current.scroll.cover(0));
  expect(lowerEdge()).toBe(594);
  MockNativeMethods.measureInWindow.mockReset();
});

test('expanding a long summary ignores a superseded native measurement', () => {
  const callbacks: Array<(x: number, y: number, w: number, h: number) => void> = [];
  MockNativeMethods.measureInWindow.mockImplementation((done: typeof callbacks[number]) => callbacks.push(done));
  const frame = jest.spyOn(global, 'requestAnimationFrame').mockImplementation(run => { run(0); return 0; });
  const scrollToOffset = jest.fn();
  const list = { current: { scrollToOffset } };
  const offset = { current: 480 }, following = { current: false };
  const { result } = renderHook(() => useSummaryScroll(list, offset, following, 24));
  try {
    act(() => { result.current.scroll.resized(600); result.current.scroll.contentResized(8000); });
    // Use the actual top hold without the separate floating icon measurements.
    const held = renderHook(() => useHeldTop(), {
      wrapper: ({ children }: { children: React.ReactNode }) =>
        <SummaryScrollContext.Provider value={result.current.scroll}>{children}</SummaryScrollContext.Provider>,
    });
    const nativeRow = { measureInWindow: MockNativeMethods.measureInWindow };
    Object.assign(held.result.current.row, { current: nativeRow });
    const expand = jest.fn();
    act(() => held.result.current.hold(expand));
    act(() => callbacks.shift()!(0, 420, 290, 66));
    expect(expand).toHaveBeenCalledTimes(1);
    // Two layouts reach JS before the native measurement of the first one returns.
    act(() => { held.result.current.settle(); held.result.current.settle(); });
    if (callbacks.length === 2) {
      act(() => callbacks.shift()!(0, -12000, 290, 12486));
      expect(result.current.spacer).toBe(0);
      expect(scrollToOffset).not.toHaveBeenCalled();
    }
    act(() => callbacks.shift()!(0, -580, 290, 1066));
    expect(result.current.spacer).toBe(0);
    expect(scrollToOffset.mock.calls).toEqual([[{ offset: 1480, animated: false }]]);
    expect(following.current).toBe(false);
  } finally {
    MockNativeMethods.measureInWindow.mockReset();
    frame.mockRestore();
  }
});

test('a chat too short to scroll gets the room first and scrolls once it is laid out', () => {
  const scrollToOffset = jest.fn();
  const offset = { current: 0 }, following = { current: true };
  const { result } = renderHook(() => useSummaryScroll({ current: { scrollToOffset } }, offset, following, 24));
  // 100 points of content in a 600 point list: opening has to move the bubble by 800.
  act(() => { result.current.scroll.resized(600); result.current.scroll.contentResized(100); });
  act(() => result.current.scroll.shift(800));
  expect(result.current.spacer).toBe(1300);
  expect(scrollToOffset).not.toHaveBeenCalled();
  act(() => result.current.scroll.contentResized(100 + 1300));
  expect(scrollToOffset).toHaveBeenLastCalledWith({ offset: 800, animated: false });
  expect(following.current).toBe(false);
  // Closing scrolls back at once and gives the room up.
  offset.current = 800;
  act(() => result.current.scroll.shift(-800));
  expect(scrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: false });
  expect(result.current.spacer).toBe(500);
});

test('a long chat scrolls at once and adds no room', () => {
  const scrollToOffset = jest.fn();
  const { result } = renderHook(() => useSummaryScroll({ current: { scrollToOffset } }, { current: 40 }, { current: false }, 24));
  act(() => { result.current.scroll.resized(600); result.current.scroll.contentResized(5000); });
  act(() => result.current.scroll.shift(300));
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 340, animated: false });
  expect(result.current.spacer).toBe(0);
});

test.each(['Preview', 'Source unavailable', undefined])('a pending voice recording keeps the limits of the history row it stands in for (%s)', label => {
  const recordingId = '123e4567-e89b-12d3-a456-426614174000';
  const rows = assembleChatRows({
    ledger: { intents: [], messages: [{ id: 'held', kind: 'input', text: 'Excerpt', label, requestId: 'thread-voice-' + recordingId,
      ...(!label && { summary }) }] },
    takes: [{ recordingId, createdAt: Date.parse('2026-12-23T12:00:00Z'), manifest: {} } as unknown as VoiceTake],
  });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject(label ? { text: 'Excerpt', notice: label } : { text: 'Excerpt', summary });
});
