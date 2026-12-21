import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import ThreadsScreen from '../app/(tabs)/threads';

const mockData = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const mockSocket = { ready: true, socketGeneration: 1, scopeGeneration: 1 };
const mockRead = jest.fn();
let mockTop = 59;
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: mockTop, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('expo-modules-core', () => ({ ...jest.requireActual('expo-modules-core'), uuid: { v4: () => 'test' } }));
jest.mock('../src/services/pentacleStream', () => ({
  voiceTransportSnapshot: () => mockSocket, subscribeVoiceTransport: () => () => {},
  usePentacleStreamSelectorWhen: () => null, useThreadLaneInventoryCurrent: () => false,
  readThreadLedger: (...args: unknown[]) => mockRead(...args), createThreadSendBinding: async () => ({ isCurrent: () => false }),
}));
jest.mock('../app/pentacle/session/[streamId]', () => ({ TranscriptRow: () => null, transcriptSelectionRows: () => [] }));
jest.mock('../src/components/MessageSelectableText', () => ({ TranscriptSelectionHost: ({ children }: any) => children }));
jest.mock('../src/hooks/useTranscriptExtendedSelection', () => ({ useTranscriptExtendedSelection: () => ({}) }));

beforeEach(() => {
  mockTop = 59;
  mockRead.mockReset().mockResolvedValueOnce(mockData.list).mockResolvedValueOnce(mockData.show).mockResolvedValueOnce(mockData.timeline);
});

test.each([0, 59])('the list and opened thread share one safe header inset at %i', async top => {
  mockTop = top;
  render(<ThreadsScreen />);
  const row = await screen.findByLabelText('Open Existing');
  const check = () => {
    const roots = screen.queryAllByTestId('tab-screen');
    const inset = roots.reduce((total, root) => total + StyleSheet.flatten(root.props.style).paddingTop, 0);
    expect(inset).toBe(Math.max(52, top));
    expect(roots).toHaveLength(1);
  };
  check();
  fireEvent.press(row);
  await screen.findByLabelText('Back to threads');
  check();
});

test('real overview mapping gives each thread its own mark across sorting and detail', async () => {
  render(<ThreadsScreen />);
  await screen.findByLabelText('Open Existing');
  const paths = () => screen.queryAllByTestId('thread-mark-path').map(mark => mark.props.d);
  const before = [...paths(), ...screen.queryAllByText('∿').map(mark => mark.props.children)];
  expect(new Set(before).size).toBe(2);
  fireEvent.press(screen.getByText('RECENT'));
  expect(paths().sort()).toEqual([...before].sort());
  fireEvent.press(screen.getByLabelText('Open Existing'));
  await waitFor(() => expect(paths()).toEqual([before[0], before[0]]));
});

test('history uses the chat pill, shows a busy state once and hides at the end', async () => {
  let finish!: (value: unknown) => void;
  mockRead.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(<ThreadsScreen />);
  fireEvent.press(await screen.findByLabelText('Open Existing'));
  const button = await screen.findByText('Load earlier messages');
  fireEvent.press(button);
  expect(screen.queryByText('Loading earlier messages')).toBeTruthy();
  const more = screen.getByRole('button', { name: 'Loading earlier messages' });
  expect(more).toBeDisabled();
  fireEvent.press(more);
  expect(mockRead).toHaveBeenCalledTimes(4);
  await act(async () => finish({ ...mockData.timeline, entries: [], next_key: null }));
  expect(screen.queryByText(/earlier messages/)).toBeNull();
});
