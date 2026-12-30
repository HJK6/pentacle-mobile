import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { getActiveTheme, setActiveTheme } from '../constants/themes';
import { LatestThreads } from '../src/components/assistant/LatestThreads';

// The row of open threads on the assistant's chat, with the real shared list read. Only the transport and the service are stood in for.
const mockWire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const mockListeners = new Set<() => void>();
const mockRead = jest.fn();
let mockSnapshot: any;
let mockFocused = true;
let mockInventoryCurrent = true;
const mockLanes = { lanes: [{ lane_id: 'lane-one', title: 'Music' }] };
jest.mock('expo-notifications', () => ({}));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));
jest.mock('../src/services/pentacleStream', () => ({
  ...jest.requireActual('../src/services/pentacleStream'),
  voiceTransportSnapshot: () => mockSnapshot,
  subscribeVoiceTransport: (fn: () => void) => { mockListeners.add(fn); return () => mockListeners.delete(fn); },
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (value: unknown) => unknown) => select({ workLanes: mockLanes, sessions: [] }),
  useThreadLaneInventoryCurrent: () => mockSnapshot.ready && mockInventoryCurrent,
  readThreadLedger: (...args: unknown[]) => mockRead(...args),
}));
const { push } = require('expo-router').router;
const row = (id: string, minute: number, extra: Record<string, unknown> = {}) => ({ ...mockWire.list.threads[0], thread_id: id, canonical_thread_id: id, title: id,
  waiting: false, last_visible_at: `2026-12-20T03:${String(minute).padStart(2, '0')}:00Z`, filing: { home_lane: 'lane-one', color_key: 'cyan', sequence: 4 }, ...extra });
const rows = [row('Old', 1), row('New', 9), row('Asks old', 2, { waiting: true }), row('Asks new', 5, { waiting: true }), row('Undated', 0, { last_visible_at: null }),
  row('Parked', 8, { state: 'parked' }), row('Finished', 8, { state: 'finished' }), row('Merged', 8, { canonical_thread_id: 'New', merged_into: 'New' })];
const answer = (threads: unknown[]) => ({ ...mockWire.list, threads });
const transport = (socketGeneration: number, ready = true) => ({ ready, socketGeneration, scopeGeneration: 1, credentialId: 'first', serverIdentity: 'ws://fixture',
  authNeeded: false, inventoryFresh: ready, origins: [] });
const flush = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
const change = async (next: any) => { await act(async () => { mockSnapshot = next; mockListeners.forEach(listener => listener()); }); await flush(); };
const titles = () => screen.queryAllByRole('button').map(chip => chip.props.accessibilityLabel);
const mark = (id: string) => StyleSheet.flatten(within(screen.getByTestId(`latest-thread-${id}`)).getByTestId('thread-mark').props.style).backgroundColor;
const confirmed = ['Open Asks new, needs you', 'Open Asks old, needs you', 'Open New', 'Open Old', 'Open Undated'];

beforeEach(() => {
  jest.useFakeTimers();
  mockFocused = true; mockInventoryCurrent = true; mockSnapshot = transport(1);
  mockRead.mockReset().mockResolvedValue(answer(rows));
  push.mockReset();
});
afterEach(() => {
  act(() => { require('../src/services/threadListCache').threadListCache.clear(); setActiveTheme('cosmic'); });
  jest.useRealTimers();
});

test('the open threads stand in one line: those that need the operator, then the rest, newest first', async () => {
  render(<LatestThreads />);
  await flush();
  expect(titles()).toEqual(confirmed);
  expect(screen.getAllByTestId('latest-thread-attention')).toHaveLength(2);
  expect(mark('New')).toBe('#55cfe7');
  expect(screen.getByTestId('latest-threads').props.horizontal).toBe(true);
});

test.each([['no thread at all', []], ['no open thread', rows.slice(5)]])('the line is absent with %s', async (_, threads) => {
  mockRead.mockResolvedValue(answer(threads as unknown[]));
  render(<LatestThreads />);
  expect(screen.toJSON()).toBeNull();
  await flush();
  expect(screen.toJSON()).toBeNull();
});

test('a tap opens that thread once, and again after coming back', async () => {
  render(<LatestThreads />);
  await flush();
  fireEvent.press(screen.getByTestId('latest-thread-Old'));
  fireEvent.press(screen.getByTestId('latest-thread-New'));
  expect(push.mock.calls).toEqual([[{ pathname: '/pentacle/thread/[threadId]', params: { threadId: 'Old' } }]]);
  for (const focused of [false, true]) { mockFocused = focused; await change({ ...mockSnapshot }); }
  fireEvent.press(screen.getByTestId('latest-thread-New'));
  expect(push).toHaveBeenCalledTimes(2);
});

test('it reads on focus and once a minute, for a notice that was missed', async () => {
  render(<LatestThreads />);
  await flush();
  await act(async () => { await jest.advanceTimersByTimeAsync(59_000); });
  expect(mockRead).toHaveBeenCalledTimes(1);
  await act(async () => { await jest.advanceTimersByTimeAsync(122_000); });
  expect(mockRead.mock.calls.map(([request]) => request.type)).toEqual(Array(4).fill('thread_ledger.thread.list'));
});

test('saved chips paint at once with colour and attention, and attention goes after one minute offline, also across the two surfaces', async () => {
  const first = render(<LatestThreads />);
  await flush();
  first.unmount();
  mockInventoryCurrent = false;
  mockSnapshot = transport(2, false);
  mockRead.mockImplementation(() => new Promise(() => undefined));
  // The minute is one for both surfaces: it began twenty seconds ago on the Threads list.
  require('../src/services/threadListCache').threadListCache.showAttention();
  await act(async () => { await jest.advanceTimersByTimeAsync(20_000); });
  render(<LatestThreads />);
  expect(titles()).toEqual(confirmed);
  expect(mark('New')).toBe('#55cfe7');
  fireEvent.press(screen.getByTestId('latest-thread-New'));
  expect(push).not.toHaveBeenCalled();
  await act(async () => { await jest.advanceTimersByTimeAsync(20_000); });
  await change(transport(3));
  await change(transport(3, false));
  await act(async () => { await jest.advanceTimersByTimeAsync(19_999); });
  expect(titles()).toEqual(confirmed);
  await act(async () => { await jest.advanceTimersByTimeAsync(1); });
  expect(titles()).toEqual(['Open New', 'Open Asks new', 'Open Asks old', 'Open Old', 'Open Undated']);
  expect(screen.queryByTestId('latest-thread-attention')).toBeNull();
  expect(mark('New')).toBe('#55cfe7');
});

test('a refused list takes the line away', async () => {
  render(<LatestThreads />);
  await flush();
  mockRead.mockRejectedValue(Object.assign(new Error('refused'), { code: 'thread_ledger_unauthorized' }));
  await change(transport(2));
  expect(screen.toJSON()).toBeNull();
});

test.each(['cosmic', 'light', 'dark'] as const)('in %s a chip is 30 points high in a 46 point target, in the theme\'s own colours', async theme => {
  act(() => setActiveTheme(theme));
  render(<LatestThreads />);
  await flush();
  const p = getActiveTheme().palette;
  const target = screen.getByTestId('latest-thread-Asks new');
  const chip = StyleSheet.flatten((within(target).getByText('Asks new').parent!.parent as any).props.style);
  expect(chip).toMatchObject({ height: 30, borderColor: `${p.amber}80`, backgroundColor: p.inkGlass });
  expect(StyleSheet.flatten(target.props.style).paddingVertical).toBe(8);
  expect(StyleSheet.flatten(screen.getByText('New').props.style)).toMatchObject({ fontFamily: 'Rajdhani_600SemiBold', fontSize: 14, color: p.text });
  expect(mark('New') === '#55cfe7').toBe(theme !== 'light');
});
