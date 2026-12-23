import React from 'react';
import { Text } from 'react-native';
import { act, render, type RenderAPI } from '@testing-library/react-native';
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(() => Promise.resolve(null)),
  setItem: jest.fn(() => Promise.resolve()),
}));
import {
  AnimatedSpinnerGlyph,
  SPINNER_GLYPHS,
  SPINNER_TICK_MS,
} from '../app/pentacle/session/[streamId]';
import { isSystemEndOfTurnEvent } from 'pentacle-chat-core';

jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(),
  getItemAsync: jest.fn().mockResolvedValue(null),
  setItemAsync: jest.fn(),
}));

test('isSystemEndOfTurnEvent detects terminal divider and turn-summary SYSTEM events', () => {
  const base = {
    daemon_seq: 1,
    stream_id: 'hostc:claude:one',
    host: 'hostc',
    provider: 'claude',
    session_id: 'session',
    session_name: 'one',
    timestamp: '2026-05-01T12:00:00Z',
    text: '',
  };

  expect(isSystemEndOfTurnEvent({
    ...base,
    kind: 'SYSTEM',
    text: '─ Worked for 12s ─────────────',
  })).toBe(true);
  expect(isSystemEndOfTurnEvent({
    ...base,
    daemon_seq: 2,
    kind: 'SYSTEM',
    raw: { source: 'claude-jsonl', subtype: 'turn-summary' },
  })).toBe(true);
  expect(isSystemEndOfTurnEvent({
    ...base,
    daemon_seq: 3,
    kind: 'ASSIST',
    text: '─ Worked for 12s ─────────────',
  })).toBe(false);
  expect(isSystemEndOfTurnEvent({
    ...base,
    daemon_seq: 4,
    kind: 'SYSTEM',
    text: 'still working',
  })).toBe(false);
});

function textNodes(renderer: RenderAPI): string[] {
  return renderer.UNSAFE_getAllByType(Text).map((node) => {
    const children = node.props.children;
    if (typeof children === 'string') return children;
    if (typeof children === 'number') return String(children);
    if (Array.isArray(children)) {
      return children.map((child) => typeof child === 'string' || typeof child === 'number' ? String(child) : '').join('');
    }
    return '';
  });
}

test('AnimatedSpinnerGlyph cycles through the mirrored 12-frame sequence at 120ms', () => {
  jest.useFakeTimers();
  let renderer: RenderAPI | undefined;

  renderer = render(<AnimatedSpinnerGlyph style={{ fontFamily: 'monospace' }} />);

  const rendered = renderer as RenderAPI;
  const glyph = () => textNodes(rendered)[0];
  expect(glyph()).toBe(SPINNER_GLYPHS[0]);

  for (let index = 1; index <= SPINNER_GLYPHS.length; index += 1) {
    act(() => {
      jest.advanceTimersByTime(SPINNER_TICK_MS);
    });
    expect(glyph()).toBe(SPINNER_GLYPHS[index % SPINNER_GLYPHS.length]);
  }

  act(() => {
    rendered.unmount();
  });
});
