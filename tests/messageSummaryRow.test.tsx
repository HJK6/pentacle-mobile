// The real chat row with a saved summary: what it shows, and what the icon and a long press give back.
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import { TranscriptRow } from '../app/pentacle/session/[streamId]';
import { SummarizedMessage, SummaryScrollContext, type SummaryScroll } from '../src/components/chat/MessageSummary';
import { Text } from 'react-native';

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

  fireEvent.press(toggle());
  expect(screen.queryByText(words)).toBeNull();
  expect(screen.getByText('Summarized')).toBeTruthy();
});

test('opening holds the top of the bubble where it was', () => {
  const tops = [400, 120];
  MockNativeMethods.measureInWindow.mockImplementation((done: (x: number, y: number, w: number, h: number) => void) =>
    done(0, tops.shift() ?? 400, 300, 60));
  const frame = jest.spyOn(global, 'requestAnimationFrame').mockImplementation(run => { run(0); return 0; });
  const scroll: SummaryScroll = { pause: jest.fn(), shift: jest.fn(), onScroll: () => () => {}, bottom: done => done(800) };
  render(<SummaryScrollContext.Provider value={scroll}>
    <SummarizedMessage rowId="input_1" summaryBubble={<Text>short</Text>} wordsBubble={<Text>long</Text>} />
  </SummaryScrollContext.Provider>);
  fireEvent.press(toggle());
  expect(scroll.pause).toHaveBeenCalled();
  expect(screen.getByText('long')).toBeTruthy();
  const row = toggle().parent!;
  let held = row;
  while (!held.props.onLayout) held = held.parent!;
  fireEvent(held, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 200 } } });
  expect(scroll.shift).toHaveBeenCalledWith(400 - 120);
  MockNativeMethods.measureInWindow.mockReset();
  frame.mockRestore();
});
