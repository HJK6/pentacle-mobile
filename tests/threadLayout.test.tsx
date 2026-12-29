import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import ThreadsScreen from '../app/(tabs)/threads';

const mockData = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const mockEmptyStatus = require('./fixtures/thread-status/status-empty.json');
const mockSocket = { ready: true, socketGeneration: 1, scopeGeneration: 1 };
const mockRead = jest.fn();
let mockTop = 59;
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: mockTop, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => ({}) }));
jest.mock('expo-modules-core', () => ({ ...jest.requireActual('expo-modules-core'), uuid: { v4: () => 'test' } }));
jest.mock('../src/services/pentacleStream', () => ({
  voiceTransportSnapshot: () => mockSocket, subscribeVoiceTransport: () => () => {}, observePentacleStream: () => () => {},
  subscribeAssistantOriginsChanged: () => () => {},
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (state: any) => unknown, equal: (a: unknown, b: unknown) => boolean = Object.is) => {
    // As the stream does, an equal answer keeps its identity.
    const kept = jest.requireActual<typeof import('react')>('react').useRef<{ value: unknown }>(undefined);
    const value = select({ sessions: [], notifications: [], workLanes: null });
    if (!kept.current || !equal(kept.current.value, value)) kept.current = { value };
    return kept.current.value;
  }, useThreadLaneInventoryCurrent: () => false,
  // The detail tabs have independent optional reads. Do not consume the
  // ordered conversation RPC fixtures or count those reads as history paging.
  readThreadLedger: (request: Record<string, unknown>, requestId: string) => {
    if (request.type === 'prompt.list') return Promise.resolve({type:'prompt.list.ok', request_id:requestId, ok:true, questions:[]});
    if (request.type === 'thread_ledger.thread.status') return Promise.resolve({ ...mockEmptyStatus,
      thread_id: request.thread_id, request_id: requestId });
    if (request.include_milestones === true) return Promise.resolve({ ...mockData.timeline,
      thread_id: request.thread, request_id: requestId, entries: [], next_key: null });
    return mockRead(request, requestId);
  },
  readLatestThreadTimeline: async (id: string, requestId: string) => ({ page: await mockRead({ type: 'thread_ledger.timeline', thread: id, full: true }, requestId), coveredConfirmed: new Set<string>() }), createThreadSendBinding: async () => ({ isCurrent: () => false }),
}));
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(), getItemAsync: jest.fn().mockResolvedValue(null), setItemAsync: jest.fn(),
}));
function givenHistory(page: unknown) {
  mockRead.mockReset().mockResolvedValueOnce(mockData.list).mockResolvedValueOnce(mockData.show).mockResolvedValueOnce(page);
}
beforeEach(() => {
  mockTop = 59;
  givenHistory(mockData.timeline);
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

test('real overview mapping gives each thread its own mark across sorting, filtering and detail', async () => {
  render(<ThreadsScreen />);
  await screen.findByLabelText('Open Existing');
  const rowMark = (title: string) => within(screen.getByLabelText(`Open ${title}`)).getByTestId('thread-mark-path').props.d;
  const before = { existing: rowMark('Existing'), prior: rowMark('Prior') };
  expect(before.existing).not.toBe(before.prior);
  fireEvent.press(screen.getByLabelText('Order: Newest first'));
  expect({ existing: rowMark('Existing'), prior: rowMark('Prior') }).toEqual(before);
  fireEvent.press(screen.getByLabelText('Lane: All lanes'));
  fireEvent.press(screen.getByTestId('thread-lane-choice-none'));
  expect({ existing: rowMark('Existing'), prior: rowMark('Prior') }).toEqual(before);
  fireEvent.press(screen.getByLabelText('Open Existing'));
  await waitFor(() => expect(screen.queryAllByTestId('thread-mark-path').map(mark => mark.props.d)).toEqual([before.existing]));
});

test('history uses the chat pill, shows a busy state once and hides at the end', async () => {
  givenHistory({...mockData.timeline, has_more: true});
  let finish!: (value: unknown) => void;
  mockRead.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const host = render(<ThreadsScreen />);
  fireEvent.press(await screen.findByLabelText('Open Existing'));
  const button = await screen.findByText('Load earlier messages');
  // An unrelated refresh between touch down and release must keep the target mounted.
  host.rerender(<ThreadsScreen />);
  expect(screen.getByText('Load earlier messages') === button).toBe(true);
  fireEvent.press(button);
  expect(mockRead.mock.calls[3][0].after_key).toEqual(mockData.timeline.next_key);
  expect(await screen.findByText('Loading earlier messages')).toBeTruthy();
  const more = screen.getByRole('button', { name: 'Loading earlier messages' });
  expect(more).toBeDisabled();
  fireEvent.press(more);
  expect(mockRead).toHaveBeenCalledTimes(4);
  await act(async () => finish({ ...mockData.timeline, entries: [], next_key: null }));
  expect(screen.queryByText(/earlier messages/)).toBeNull();
});

test.each(['page', 'invalid'])('refresh replaces the paging cursor and ignores the stale %s result', async outcome => {
  jest.useFakeTimers();
  try {
    let refresh!: (page: unknown) => void;
    let stale!: (page: unknown) => void;
    let latest!: (page: unknown) => void;
    const original = {...mockData.timeline, has_more: true};
    givenHistory(original);
    const entries = original.entries.slice(0, 2);
    const last = entries[1];
    const next_key = [last.happened_at, last.subject_id, last.subject_kind, last.subject_stream];
    const updated = { ...original, entries, next_key };
    // Three access checks, then the whole read of the first minute.
    mockRead.mockResolvedValueOnce(mockData.show).mockResolvedValueOnce(mockData.show).mockResolvedValueOnce(mockData.show)
      .mockResolvedValueOnce(mockData.list)
      .mockResolvedValueOnce(mockData.show)
      .mockReturnValueOnce(new Promise(resolve => { refresh = resolve; }))
      .mockReturnValueOnce(new Promise(resolve => { stale = resolve; }))
      .mockReturnValueOnce(new Promise(resolve => { latest = resolve; }));
    render(<ThreadsScreen />);
    fireEvent.press(await screen.findByLabelText('Open Existing'));
    await screen.findByText('Load earlier messages');
    for (let check = 0; check < 4; check++) await act(async () => { jest.advanceTimersByTime(15000); });
    expect(mockRead).toHaveBeenCalledTimes(9);
    fireEvent.press(screen.getByText('Load earlier messages'));
    expect(mockRead.mock.calls[9][0].after_key).toEqual(original.next_key);
    await act(async () => refresh(updated));
    expect(screen.queryByText('Loading earlier messages')).toBeNull();
    fireEvent.press(screen.getByText('Load earlier messages'));
    expect(mockRead.mock.calls[10][0].after_key).toEqual(next_key);
    await act(async () => stale(outcome === 'page' ? { ...original, next_key: null } : null));
    expect(screen.getByRole('button', { name: 'Loading earlier messages' })).toBeDisabled();
    await act(async () => latest({ ...original, entries: [], next_key: null }));
    expect(screen.queryByText(/earlier messages/)).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});
