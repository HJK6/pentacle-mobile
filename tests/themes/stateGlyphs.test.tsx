// B1 (send-while-working queue): a message sent while the agent is working renders
// a native-CC-style queued affordance (`❯ Queued`). Receipt captions are
// projected by chat-core onto the latest user row; older queued-origin rows keep
// their B1 affordance. FIFO order is the transcript's render order.

import React from 'react';
import { Text } from 'react-native';
import { Circle, Line } from 'react-native-svg';
import { render, type RenderAPI } from '@testing-library/react-native';
import StatusTag from '../../src/components/StatusTag';
import SendingIndicator from '../../src/components/SendingIndicator';
import { Spinner } from '../../src/components/ArcaneAtoms';
import { Struck } from '../../src/components/lanes/RoadMarks';
import { listThemes, setActiveTheme } from '../../constants/themes';
import { TranscriptRow } from '../../app/pentacle/session/[streamId]';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';

jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('../helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(),
  getItemAsync: jest.fn().mockResolvedValue(null),
  setItemAsync: jest.fn(),
}));

(globalThis as typeof globalThis & { requestAnimationFrame?: (callback: FrameRequestCallback) => number }).requestAnimationFrame = (callback) =>
  setTimeout(() => callback(Date.now()), 0) as unknown as number;
(globalThis as typeof globalThis & { cancelAnimationFrame?: (handle: number) => void }).cancelAnimationFrame = (handle) => {
  clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
};


// The operator is colour-blind: each state keeps a distinct shape in every theme,
// so no state is told apart by hue alone.
const chrome = { header: '#102a4a', accent: '#4da3ff', surface: '#0c1827', border: '#2f6ca5', title: 'Beta' };

function userItem(overrides: Partial<PentacleTranscriptItem> = {}): PentacleTranscriptItem {
  return {
    id: 'user-row-1', timestampLabel: '', label: 'You', tone: 'user', provider: 'claude', source: 'claude-jsonl',
    text: 'deploy the build', kind: 'USER', isUser: true, eventCase: 'user-message', displayRule: 'bubble:user',
    ...overrides,
  } as PentacleTranscriptItem;
}

const icon = (view: RenderAPI, within: string, name: string) =>
  view.getByTestId(within).findAll((node) => (node.type as unknown) === 'FontAwesome' && node.props.name === name).length > 0;

afterAll(() => {
  setActiveTheme('cosmic');
});

describe.each(listThemes().map((theme) => [theme.name] as const))('%s', (name) => {
  beforeEach(() => {
    setActiveTheme(name);
  });

  test('working spins, idle is an open ring and sending is an arrow', () => {
    const working = render(<StatusTag status="working" />);
    expect(working.UNSAFE_getAllByType(Spinner)).toHaveLength(1);
    const idle = render(<StatusTag status="idle" />);
    expect(idle.getByTestId('status-tag-idle').findAll((node) => node.type === Circle && node.props.fill === 'none')).toHaveLength(1);
    const sending = render(<StatusTag status="sending" />);
    expect(sending.UNSAFE_getAllByType(SendingIndicator)).toHaveLength(1);
  });

  test('queued shows a chevron, sending an indicator, sent a check and failed an exclamation', () => {
    const queued = render(<TranscriptRow item={userItem({ sendState: 'queued', receiptCaption: 'queued', pending: true })} chrome={chrome} queuedWhileWorking />);
    expect(queued.getByTestId('queued-message-row').findAll((node) => node.type === Text && node.props.children === '❯')).toHaveLength(1);
    const sending = render(<TranscriptRow item={userItem({ sendState: 'sending', pending: true, optimisticId: 'o1' })} chrome={chrome} />);
    expect(sending.getByTestId('user-send-sending').findAll((node) => node.type === SendingIndicator)).toHaveLength(1);
    const sent = render(<TranscriptRow item={userItem({ receiptCaption: 'sent' })} chrome={chrome} />);
    expect(icon(sent, 'user-send-sent', 'check')).toBe(true);
    const failed = render(<TranscriptRow item={userItem({ sendState: 'failed', optimisticId: 'o2' })} chrome={chrome} />);
    expect(icon(failed, 'user-send-failed', 'exclamation-circle')).toBe(true);
  });

  test('blocked is a struck circle', () => {
    const blocked = render(<Struck size={12} testID="blocked" />);
    expect(blocked.getByTestId('blocked').findAll((node) => node.type === Line)).toHaveLength(1);
  });
});
