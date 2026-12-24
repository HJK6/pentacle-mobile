import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { getActiveTheme, setActiveTheme } from '../constants/themes';

// What a saved Threads list paints before its live answer, through the mounted thread browser.
// Only the transport, the list read and the lane inventory are stood in for.
const mockWire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const mockListeners = new Set<() => void>();
const mockRead = jest.fn();
let mockSnapshot: any;
let mockFocused = true;
let mockProtectedHome = false;
let mockInventory: any;
let mockInventoryCurrent = false;
jest.mock('../src/components/chat/Opening', () => ({ ChatOpening: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock({ getParams: () => ({}) }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused, useNavigation: () => ({ getState: () => undefined, goBack: jest.fn() }) }));
jest.mock('expo-notifications', () => ({}));
jest.mock('../src/hooks/usePentacleToken', () => () => ({ isReady: true, token: 'fixture' }));
jest.mock('../src/services/pentacleStream', () => {
  const state = () => ({ workLanes: mockInventory, notifications: [], questions: [], machines: [], sessions: [
    { stream_id: require('../src/services/assistantIdentity').ASSISTANT_STREAM_ID, capabilities: { protected_home_v1: mockProtectedHome } }] });
  return {
    ...jest.requireActual('../src/services/pentacleStream'),
    voiceTransportSnapshot: () => mockSnapshot,
    subscribeVoiceTransport: (fn: () => void) => { mockListeners.add(fn); return () => mockListeners.delete(fn); },
    usePentacleStreamSelectorWhen: (_enabled: boolean, select: (value: unknown) => unknown) => select(state()),
    useThreadLaneInventoryCurrent: () => mockSnapshot.ready && mockInventoryCurrent,
    readThreadLedger: (...args: unknown[]) => mockRead(...args),
  };
});

const CYAN = '#55cfe7', CHARTREUSE = '#a4e444';
const row = (id: string, title: string, waiting: boolean, home_lane: string | null, color_key: string, sequence: number) => ({ ...mockWire.list.threads[0],
  thread_id: id, canonical_thread_id: id, title, waiting, filing: { home_lane, color_key, sequence } });
const alpha = row('thr-alpha', 'Alpha', true, 'lane-one', 'cyan', 4);
const beta = row('thr-beta', 'Beta', false, 'lane-two', 'chartreuse', 7);
const answer = (...threads: unknown[]) => ({ ...mockWire.list, threads });
const lanes = { lanes: [{ lane_id: 'lane-one', title: 'Music' }, { lane_id: 'lane-two', title: 'Home' }] };
const transport = (socketGeneration: number, ready = true, credentialId: string | null = 'first') => ({ ready, socketGeneration, scopeGeneration: 1,
  credentialId, serverIdentity: 'ws://fixture', authNeeded: !credentialId, inventoryFresh: ready, origins: [] });
let Screen: React.ComponentType;
const flush = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });
const change = async (next: any) => { await act(async () => { mockSnapshot = next; mockListeners.forEach(listener => listener()); }); await flush(); };
const inventoryAnswers = async (value: unknown = lanes) => { mockInventory = value; mockInventoryCurrent = true; await change({ ...mockSnapshot }); };
const held = () => {
  const waiting: { answer: (reply: unknown) => void; fail: (error: Error) => void }[] = [];
  mockRead.mockImplementation(() => new Promise((resolve, reject) => { waiting.push({ answer: resolve, fail: reject }); }));
  return { count: () => waiting.length,
    answer: async (index: number, reply: unknown) => { await act(async () => { waiting[index].answer(reply); }); await flush(); },
    fail: async (index: number, error: Error) => { await act(async () => { waiting[index].fail(error); }); await flush(); } };
};
const mark = (id: string) => StyleSheet.flatten(within(screen.getByTestId(`thread-list-row-${id}`)).getByTestId('thread-mark').props.style).backgroundColor;
const needsYou = () => screen.queryByText(/^Needs you/)?.props.children.join('') ?? null;
const oldWords = () => /Attention unavailable|Message count unknown/.test(JSON.stringify(screen.toJSON()));
const minute = 60_000;
const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  jest.useFakeTimers();
  mockFocused = true; mockProtectedHome = false; mockInventory = lanes; mockInventoryCurrent = true;
  mockSnapshot = transport(1);
  mockRead.mockReset().mockResolvedValue(answer(alpha, beta));
  Screen = require('../app/(tabs)/threads').default;
});
afterEach(() => {
  act(() => { require('../src/services/threadListCache').threadListCache.clear(); setActiveTheme('cosmic'); });
  jest.useRealTimers();
});

/** One confirmed visit, then the tab is gone. The next connection has no lane inventory yet. */
async function visited(ready = true) {
  const view = render(<Screen />);
  await flush();
  expect([mark('thr-alpha'), mark('thr-beta')]).toEqual([CYAN, CHARTREUSE]);
  view.unmount();
  mockInventoryCurrent = false;
  mockSnapshot = transport(2, ready);
}

test.each(['list', 'inventory'])('the first frame has the verified colours and Needs you, and the %s answering first changes neither', async first => {
  await visited();
  const reads = held();
  render(<Screen />);
  const painted = () => ({ marks: [mark('thr-alpha'), mark('thr-beta')], needsYou: needsYou(), oldWords: oldWords() });
  const saved = { marks: [CYAN, CHARTREUSE], needsYou: 'Needs you · 1', oldWords: false };
  expect(painted()).toEqual(saved);
  await flush();
  if (first === 'list') await reads.answer(0, answer(alpha, beta)); else await inventoryAnswers();
  expect(painted()).toEqual(saved);
  if (first === 'list') await inventoryAnswers(); else await reads.answer(0, answer(alpha, beta));
  expect(painted()).toEqual(saved);
});

test('the live answer replaces both: attention moves, and a new filing is neutral until its lane is verified', async () => {
  await visited();
  const reads = held();
  render(<Screen />);
  await flush();
  await reads.answer(0, answer({ ...alpha, waiting: false }, { ...beta, waiting: true, filing: { home_lane: 'lane-one', color_key: 'cyan', sequence: 8 } }));
  expect(within(screen.getByTestId('thread-list-row-thr-beta')).getByText('Beta')).toBeTruthy();
  expect(needsYou()).toBe('Needs you · 1');
  expect([mark('thr-alpha'), mark('thr-beta')]).toEqual([CYAN, getActiveTheme().palette.muted]);
  await inventoryAnswers();
  expect([mark('thr-alpha'), mark('thr-beta')]).toEqual([CYAN, CYAN]);
});

test('a lane the inventory no longer has turns its row neutral, also on the next first frame', async () => {
  await visited();
  const reads = held();
  const view = render(<Screen />);
  await flush();
  expect([mark('thr-alpha'), mark('thr-beta')]).toEqual([CYAN, CHARTREUSE]);
  // The inventory alone says that the lane is gone; the row does not wait for the list.
  await inventoryAnswers({ lanes: [lanes.lanes[0]] });
  expect([mark('thr-alpha'), mark('thr-beta')]).toEqual([CYAN, getActiveTheme().palette.muted]);
  await reads.answer(0, answer(alpha, beta));
  expect([mark('thr-alpha'), mark('thr-beta')]).toEqual([CYAN, getActiveTheme().palette.muted]);
  view.unmount();
  mockInventoryCurrent = false;
  mockSnapshot = transport(4, false);
  render(<Screen />);
  expect([mark('thr-alpha'), mark('thr-beta')]).toEqual([CYAN, getActiveTheme().palette.muted]);
});

test('a row whose colour was never verified stays neutral on the first frame', async () => {
  mockInventoryCurrent = false;
  const view = render(<Screen />);
  await flush();
  view.unmount();
  mockSnapshot = transport(2, false);
  render(<Screen />);
  expect([mark('thr-alpha'), mark('thr-beta')]).toEqual([getActiveTheme().palette.muted, getActiveTheme().palette.muted]);
  expect(needsYou()).toBe('Needs you · 1');
});

test('a saved colour takes the paint of the theme it is shown in, darker in Light', async () => {
  await visited(false);
  act(() => setActiveTheme('light'));
  render(<Screen />);
  const { blendLaneColor } = require('../src/services/threadLaneColors');
  const { Tokens } = require('../constants/Colors');
  expect(mark('thr-alpha')).toBe(blendLaneColor(Tokens.palette.shadow, CYAN, 0.42));
  expect(mark('thr-alpha')).not.toBe(CYAN);
});

test('on a link that drops, saved Needs you stays until a live answer, and an answer from before the drop cannot bring it back', async () => {
  await visited();
  const reads = held();
  render(<Screen />);
  await flush();
  await change(transport(2, false));
  expect(needsYou()).toBe('Needs you · 1');
  await change(transport(3));
  expect(needsYou()).toBe('Needs you · 1');
  expect(reads.count()).toBe(2);
  await reads.answer(1, answer({ ...alpha, waiting: false }, beta));
  expect(needsYou()).toBeNull();
  await reads.answer(0, answer(alpha, beta));
  expect(needsYou()).toBeNull();
  await change(transport(3, false));
  expect(needsYou()).toBeNull();
  expect(oldWords()).toBe(false);
});

describe('saved attention is shown for one minute without a live answer', () => {
  const shown = async (until: () => Promise<unknown>) => {
    await until();
    expect(needsYou()).toBe('Needs you · 1');
    await pass(1);
    expect(needsYou()).toBeNull();
    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(mark('thr-alpha')).toBe(CYAN);
    expect(oldWords()).toBe(false);
  };
  test('while a read is under way, and only a fresh answer brings it back', async () => {
    await visited();
    const reads = held();
    const view = render(<Screen />);
    await shown(() => pass(minute - 1));
    mockFocused = false; view.rerender(<Screen />); await flush();
    mockFocused = true; view.rerender(<Screen />); await flush();
    expect(needsYou()).toBeNull();
    await reads.answer(reads.count() - 1, answer(alpha, beta));
    expect(needsYou()).toBe('Needs you · 1');
  });
  test('while the phone stays offline', async () => {
    await visited(false);
    render(<Screen />);
    await shown(() => pass(minute - 1));
  });
  test('through repeated drops', async () => {
    await visited();
    held();
    render(<Screen />);
    await shown(async () => {
      for (let i = 0; i < 5; i += 1) { await pass(10_000); await change(transport(3 + i, i % 2 === 1)); }
      await pass(9_999);
    });
  });
  test('through leaving and returning', async () => {
    await visited();
    held();
    const first = render(<Screen />);
    await pass(20_000);
    first.unmount();
    await pass(20_000);
    render(<Screen />);
    await shown(() => pass(19_999));
  });
  test('also after a read that failed', async () => {
    await visited();
    const reads = held();
    render(<Screen />);
    await flush();
    await reads.fail(0, new Error('Pentacle stream disconnected'));
    await shown(() => pass(minute - 1));
  });
});

describe('saved attention and colours go at once', () => {
  const start = async () => { await visited(); const reads = held(); const view = render(<Screen />); await flush(); expect(needsYou()).toBe('Needs you · 1'); return { reads, view }; };
  const gone = () => { expect(needsYou()).toBeNull(); expect(screen.queryByText('Alpha')).toBeNull(); };
  test('on sign-out', async () => { await start(); await change(transport(2, false, null)); gone(); await change(transport(3, false)); gone(); });
  test('on an account change', async () => { await start(); await change(transport(2, false, 'second')); gone(); await change(transport(3, false)); gone(); });
  test('on a change of protection mode', async () => { await start(); mockProtectedHome = true; await change(transport(3)); gone(); });
  test('on a refused read', async () => {
    const { reads } = await start();
    await reads.fail(0, Object.assign(new Error('refused'), { code: 'thread_ledger_unauthorized' })); gone();
  });
  test('on an invalid list', async () => { const { reads } = await start(); await reads.answer(0, { ...mockWire.list, threads: 'none' }); gone(); });
});

test('opening a saved row that needs you marks nothing as waiting and offers no way to send', async () => {
  await visited();
  held();
  render(<Screen />);
  await flush();
  fireEvent.press(screen.getByLabelText('Open Alpha'));
  await flush();
  expect(screen.queryByText(/^Needs you/)).toBeNull();
  expect(screen.queryByTestId('composer-input')).toBeNull();
  expect(mockRead.mock.calls.filter(([request]) => /append|start|prompt/.test(request.type))).toEqual([]);
});
