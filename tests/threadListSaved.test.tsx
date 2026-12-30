// This suite replaces the transcript browser. Keep the tab's position provider without loading native chat.
jest.mock('../src/components/chat/Chat', () => ({ ThreadPosition: require('react').createContext(null) }));
jest.mock('../src/components/chat/Opening', () => ({ ChatOpening: () => null }));
import React from 'react';
import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { withDeviceZone } from './helpers/deviceZone';

// The Threads tab paints the last confirmed list at once from memory and refreshes behind it. The
// service here is slow (5 s) or never answers. Nothing is kept on disk.
const mockWire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const [mockExisting, mockPrior] = mockWire.list.threads;
const mockListeners = new Set<() => void>();
const mockNotices = new Set<() => void>();
let mockChildProps: any;
let mockFocused = true;
const mockRead = jest.fn();
let mockSnapshot: any;
let mockProtectedHome = false;
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock({ getParams: () => ({}) }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused, useNavigation: () => ({getState: () => undefined, goBack: jest.fn()}) }));
jest.mock('expo-modules-core', () => ({ ...jest.requireActual('expo-modules-core'), uuid: { v4: () => 'fixture-uuid' } }));
jest.mock('../src/hooks/usePentacleToken', () => () => ({ isReady: true, token: 'fixture' }));
jest.mock('../src/services/pentacleStream', () => ({
  voiceTransportSnapshot: () => mockSnapshot,
  subscribeVoiceTransport: (fn: () => void) => { mockListeners.add(fn); return () => mockListeners.delete(fn); },
  subscribeAssistantOriginsChanged: (fn: () => void) => { mockNotices.add(fn); return () => mockNotices.delete(fn); },
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (state: unknown) => unknown) => select({
    sessions: [{ stream_id: require('../src/services/assistantIdentity').ASSISTANT_STREAM_ID, capabilities: { protected_home_v1: mockProtectedHome } }],
  }),
  useThreadLaneInventoryCurrent: () => false,
  readThreadLedger: (...args: unknown[]) => mockRead(...args),
  readLatestThreadTimeline: async () => ({ page: null, coveredConfirmed: new Set<string>() }),
  createThreadSendBinding: async () => ({ isCurrent: () => true, snapshot: () => ({ threadDrafts: {}, threadDraftRevisions: {}, threadIntents: [] }),
    clearDraftIfRevision: async () => false, setDraft: async () => undefined, coordinator: {}, subscribe: () => () => {} }),
}));
jest.mock('../src/components/threads/ThreadFixtureBrowser', () => ({
  ThreadFixtureBrowser: (props: any) => {
    mockChildProps = props;
    const { Text } = require('react-native');
    return require('react').createElement(Text, { testID: 'rows' }, props.threads.map((t: any) => t.title).join(','));
  },
}));

const account = (credentialId: string, ready = true) =>
  ({ ready, socketGeneration: 1, scopeGeneration: 1, credentialId, serverIdentity: 'ws://fixture', authNeeded: false, inventoryFresh: ready, origins: [] });
const setTransport = (next: any) => { mockSnapshot = next; mockListeners.forEach(fn => fn()); };
const slow = (ms: number, reply: unknown) => () => new Promise(resolve => setTimeout(() => resolve(reply), ms));
const never = () => new Promise(() => undefined);
const rows = () => screen.queryByTestId('rows')?.props.children ?? null;
const listReads = () => mockRead.mock.calls.filter(([request]) => request.type === 'thread_ledger.thread.list').length;
const flush = async () => { await act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); }); };
let Screen: React.ComponentType;
const scopeOf = (credentialId: string) => require('../src/services/voiceTakeStore').voiceScopeHash({ serverIdentity: 'ws://fixture', credentialId });

beforeEach(() => {
  jest.useFakeTimers();
  mockFocused = true; mockProtectedHome = false;
  // The kept list watches the transport for the whole file, so every account change is announced.
  setTransport(account('first'));
  mockRead.mockReset().mockResolvedValue({ ...mockWire.list, threads: [{ ...mockExisting, waiting: true }, mockPrior] });
  Screen = require('../app/(tabs)/threads').default;
});
afterEach(async () => {
  act(() => { require('../src/services/threadListCache').threadListCache.clear(); });
  jest.useRealTimers();
});

async function confirmedOnce() {
  const view = render(<Screen />);
  await flush();
  expect(rows()).toBe('Existing,Prior');
  await flush();
  return view;
}
async function leaveAndReturn(view: ReturnType<typeof render>) {
  mockFocused = false; view.rerender(<Screen />); await flush();
  mockFocused = true; view.rerender(<Screen />);
}

const kept = () => require('../src/services/threadListCache').threadListCache.peek(scopeOf('first'));
const keptTitles = () => kept()?.rows.map((row: any) => row.title) ?? null;

test('a second open of the tab shows the last list at once while a 5 s refresh runs behind it', async () => {
  const view = await confirmedOnce();
  mockRead.mockImplementation(slow(5000, { ...mockWire.list, threads: [mockExisting] }));
  await leaveAndReturn(view);
  expect(rows()).toBe('Existing,Prior');
  expect(mockChildProps.listPending).toBe(true);
  // Kept attention is only shown: what can act carries none.
  expect(mockChildProps.overviews.every((row: any) => row.waiting === undefined)).toBe(true);
  await act(async () => { jest.advanceTimersByTime(5000); });
  await flush();
  expect(rows()).toBe('Existing');
  expect(mockChildProps.listPending).toBe(false);
});

test.each(['answers', 'fails'])('a saved row leaves its lane name blank until the live list %s', async outcome => {
  const filed = { ...mockWire.list, threads: [{ ...mockExisting, filing: { home_lane: 'lane-one', color_key: 'gray', sequence: 1 } }, { ...mockPrior, filing: { home_lane: null, color_key: 'gray', sequence: 1 } }] };
  mockRead.mockResolvedValue(filed);
  const view = await confirmedOnce();
  const lanes = () => mockChildProps.threads.map((row: any) => row.lane);
  expect(lanes()).toEqual(['Lane unavailable', null]);
  const late = held();
  let fail!: (error: Error) => void;
  mockRead.mockImplementation(outcome === 'answers' ? late.read : () => new Promise((_resolve, reject) => { fail = reject; }));
  await leaveAndReturn(view);
  await flush();
  expect(lanes()).toEqual(['', null]);
  expect(mockChildProps).toMatchObject({ listPending: true, listFailed: false });
  await act(async () => { if (outcome === 'answers') late.answer(filed); else fail(new Error('Pentacle stream disconnected')); });
  await flush();
  expect(rows()).toBe('Existing,Prior');
  expect(lanes()).toEqual(['Lane unavailable', null]);
  expect(mockChildProps.listFailed).toBe(outcome === 'fails');
});

test('a saved list whose live read failed stays settled through a visit to a thread, until the next read', async () => {
  const filed = { ...mockWire.list, threads: [{ ...mockExisting, filing: { home_lane: 'lane-one', color_key: 'gray', sequence: 1 } }] };
  mockRead.mockResolvedValue(filed);
  const view = render(<Screen />);
  await flush();
  const lanes = () => mockChildProps.threads.map((row: any) => row.lane);
  mockRead.mockRejectedValue(new Error('Pentacle stream disconnected'));
  await leaveAndReturn(view);
  await flush();
  expect(mockChildProps.listFailed).toBe(true);
  expect(lanes()).toEqual(['Lane unavailable']);
  await act(async () => { mockChildProps.onSelection(mockExisting.thread_id); });
  expect(screen.queryByText('Threads unavailable')).toBeNull();
  await act(async () => { mockChildProps.onSelection(null); });
  expect(mockChildProps.listFailed).toBe(true);
  expect(lanes()).toEqual(['Lane unavailable']);
  expect(screen.getByText('Threads unavailable')).toBeTruthy();
  const late = held();
  mockRead.mockImplementation(late.read);
  await leaveAndReturn(view);
  await flush();
  expect(mockChildProps).toMatchObject({ listPending: true, listFailed: false });
  expect(lanes()).toEqual(['']);
  await act(async () => { late.answer(filed); });
  await flush();
  expect(mockChildProps).toMatchObject({ listPending: false, listFailed: false });
  expect(screen.queryByText('Threads unavailable')).toBeNull();
});

test('a first list read that fails behind an open thread is a failure on Back, not a read without end', async () => {
  let fail!: (error: Error) => void;
  mockRead.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
  render(<Screen />);
  await flush();
  await act(async () => { mockChildProps.onSelection('thr_linked'); });
  await act(async () => { fail(new Error('Pentacle stream disconnected')); });
  await flush();
  await act(async () => { mockChildProps.onSelection(null); });
  expect(mockChildProps.listFailed).toBe(true);
  expect(screen.getByText('Threads unavailable')).toBeTruthy();
});

test.each(['chosen', 'just created', 'refused'])('a list failure is said on the list, never above an open conversation (%s)', async kind => {
  mockRead.mockResolvedValue({ ...mockWire.list, chat_spawn: true });
  const view = await confirmedOnce();
  let fail!: (error: Error) => void;
  mockRead.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
  if (kind === 'just created') {
    await act(async () => { mockChildProps.newThread.onCreated(mockExisting.thread_id, {}); });
  } else {
    await leaveAndReturn(view);
    await flush();
  }
  await act(async () => { mockChildProps.onSelection(mockExisting.thread_id); });
  await act(async () => { fail(kind === 'refused' ? Object.assign(new Error('refused'), { code: 'thread_ledger_unauthorized' }) : new Error('Pentacle stream disconnected')); });
  await flush();
  expect(mockChildProps.listFailed).toBe(true);
  expect(screen.queryByText('Threads unavailable')).toBeNull();
  await act(async () => { mockChildProps.onSelection(null); });
  expect(screen.getByText('Threads unavailable')).toBeTruthy();
});

test('a created thread opened again after its list read failed does not wait for a read that is not running', async () => {
  mockRead.mockResolvedValue({ ...mockWire.list, chat_spawn: true });
  await confirmedOnce();
  mockRead.mockRejectedValue(new Error('Pentacle stream disconnected'));
  await act(async () => { mockChildProps.newThread.onCreated(mockExisting.thread_id, {}); });
  await flush();
  await act(async () => { mockChildProps.onSelection(null); });
  await act(async () => { mockChildProps.onSelection(mockExisting.thread_id); });
  expect(screen.queryByLabelText('Opening thread')).toBeNull();
  expect(rows()).toBe('Existing,Prior');
});

test('a reconnect keeps the list on screen while nothing can be sent or read live', async () => {
  await confirmedOnce();
  mockRead.mockImplementation(never);
  await act(async () => { setTransport({ ...account('first', false), socketGeneration: 2 }); });
  expect(rows()).toBe('Existing,Prior');
  expect(mockChildProps.refreshKey).toBeNull();
  expect(mockChildProps.sendEnabled).toBe(false);
  expect(mockChildProps.onDraftChange).toBeUndefined();
  await act(async () => { setTransport({ ...account('first'), socketGeneration: 2 }); });
  await flush();
  expect(rows()).toBe('Existing,Prior');
  expect(mockChildProps.listPending).toBe(true);
});

const REFUSED = 'This phone no longer has access. Open a new enrollment link to sign in again.';
const WAITING = 'Waiting for the service…';

test('a short or lasting disconnect keeps the saved list without a waiting line', async () => {
  await confirmedOnce();
  mockRead.mockImplementation(never);
  await act(async () => { setTransport({ ...account('first', false), socketGeneration: 2 }); });
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => { setTransport({ ...account('first', false), socketGeneration: 2, hold: 'waiting' }); });
  expect(screen.queryByText(WAITING)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(rows()).toBe('Existing,Prior');
  await act(async () => { setTransport({ ...account('first'), socketGeneration: 3 }); });
  await flush();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(rows()).toBe('Existing,Prior');
});

test('without a saved list a disconnect shows a spinner without words', async () => {
  setTransport(account('first', false));
  render(<Screen />);
  await flush();
  expect(screen.getByLabelText('Loading threads')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => { setTransport({ ...account('first', false), hold: 'waiting' }); });
  expect(screen.getByLabelText('Loading threads')).toBeTruthy();
  expect(screen.UNSAFE_queryAllByType(Text)).toHaveLength(0);
  expect(rows()).toBeNull();
});

test('refused access says so instead of the list, and a phone that is only not signed in yet says nothing', async () => {
  await confirmedOnce();
  await act(async () => { setTransport({ ...account('first', false), authNeeded: true, hold: 'refused' }); });
  expect(screen.getByRole('alert').props.children).toBe(REFUSED);
  expect(rows()).toBeNull();
  await act(async () => { setTransport({ ...account('first', false), credentialId: null, authNeeded: true }); });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByLabelText('Loading threads')).toBeNull();
  expect(rows()).toBeNull();
});

test('a phone refused and accepted again under the same credential paints no list before a fresh answer', async () => {
  await confirmedOnce();
  const refused = { ...account('first', false), authNeeded: true, hold: 'refused' };
  const early = held();
  mockRead.mockImplementation(early.read);
  await act(async () => { setTransport({ ...account('first'), socketGeneration: 2 }); });
  await flush();
  expect(rows()).toBe('Existing,Prior');
  await act(async () => { setTransport({ ...refused, socketGeneration: 3 }); });
  expect(keptTitles()).toBeNull();
  // A read from before the refusal answers late. Nothing of it is kept.
  await act(async () => { early.answer({ ...mockWire.list, threads: [mockExisting, mockPrior] }); });
  await flush();
  expect(keptTitles()).toBeNull();
  const fresh = held();
  mockRead.mockImplementation(fresh.read);
  await act(async () => { setTransport({ ...account('first', false), socketGeneration: 4 }); });
  expect(rows()).toBeNull();
  await act(async () => { setTransport({ ...account('first'), socketGeneration: 4 }); });
  await flush();
  expect(rows() || null).toBeNull();
  await act(async () => { fresh.answer({ ...mockWire.list, threads: [mockExisting] }); });
  await flush();
  expect(rows()).toBe('Existing');
  expect(keptTitles()).toEqual(['Existing']);
});

test('one refusal clears the kept list once, its end and a wait for the service clear nothing', () => {
  const { createThreadListCache } = require('../src/services/threadListCache');
  const listeners = new Set<() => void>();
  let now: any = account('first');
  const cache = createThreadListCache({ subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); }, snapshot: () => now });
  const move = (next: any) => { now = next; listeners.forEach(fn => fn()); };
  const titles = () => cache.peek('scope')?.rows.map((row: any) => row.title) ?? null;
  cache.keep(cache.ticket(), 'scope', [mockExisting], false);
  move({ ...account('first', false), hold: 'waiting' });
  move(account('first'));
  expect(titles()).toEqual(['Existing']);
  move({ ...account('first', false), authNeeded: true, hold: 'refused' });
  expect(titles()).toBeNull();
  const ticket = cache.ticket();
  move({ ...account('first', false), authNeeded: true, hold: 'refused', socketGeneration: 5 });
  move(account('first'));
  cache.keep(ticket, 'scope', [mockPrior], false);
  expect(titles()).toEqual(['Prior']);
});

test('another account, offline, sees nothing of the first account', async () => {
  const view = await confirmedOnce();
  mockRead.mockImplementation(never);
  await act(async () => { setTransport(account('second', false)); });
  view.rerender(<Screen />);
  await flush();
  expect(rows()).toBeNull();
  await act(async () => { setTransport(account('second')); });
  await flush();
  expect(rows() ?? '').toBe('');
});

test('a failed refresh keeps the list and changes nothing in it', async () => {
  const view = await confirmedOnce();
  const before = kept();
  mockRead.mockRejectedValue(new Error('Pentacle stream disconnected'));
  await leaveAndReturn(view);
  await flush();
  expect(rows()).toBe('Existing,Prior');
  expect(kept()).toBe(before);
});

test('a list confirmed under the other protection is never shown once the connection is ready', async () => {
  const view = await confirmedOnce();
  view.unmount();
  mockRead.mockImplementation(never);
  mockProtectedHome = true;
  render(<Screen />);
  await flush();
  expect(rows() ?? '').toBe('');
  expect(kept()).toBeNull();
});

test('the kept attention is for the rows alone: nothing that can act sees it', async () => {
  const view = await confirmedOnce();
  expect(kept().rows.map((row: any) => row.waiting)).toEqual([true, false]);
  mockRead.mockImplementation(never);
  await leaveAndReturn(view);
  expect(mockChildProps.threads.map((row: any) => row.waiting)).toEqual([true, false]);
  expect(mockChildProps.overviews.some((row: any) => 'waiting' in row)).toBe(false);
  expect(mockChildProps.sendEnabled).toBe(false);
});

test('the minute of kept attention starts when the list is on screen, not behind an open thread', async () => {
  const view = await confirmedOnce();
  mockRead.mockImplementation(never);
  await act(async () => { mockChildProps.onSelection(mockExisting.thread_id); });
  await act(async () => { setTransport({ ...account('first', false), socketGeneration: 2 }); });
  await act(async () => { jest.advanceTimersByTime(90_000); });
  expect(kept().rows[0].waiting).toBe(true);
  await act(async () => { mockChildProps.onSelection(null); });
  await act(async () => { jest.advanceTimersByTime(59_999); });
  expect(mockChildProps.threads[0].waiting).toBe(true);
  await act(async () => { jest.advanceTimersByTime(1); });
  expect(mockChildProps.threads[0].waiting).toBeNull();
  view.unmount();
});

test('a read under way behind an open thread takes nothing from the minute kept attention is shown', async () => {
  await confirmedOnce();
  mockRead.mockImplementation(never);
  await act(async () => { mockChildProps.onSelection(mockExisting.thread_id); });
  await act(async () => { setTransport({ ...account('first'), socketGeneration: 2 }); });
  await act(async () => { jest.advanceTimersByTime(40_000); });
  await act(async () => { mockChildProps.onSelection(null); });
  await act(async () => { jest.advanceTimersByTime(59_999); });
  expect(mockChildProps.threads[0].waiting).toBe(true);
  await act(async () => { jest.advanceTimersByTime(1); });
  expect(mockChildProps.threads[0].waiting).toBeNull();
});

test('attention the live list has given up is not shown again from the kept list', async () => {
  const view = await confirmedOnce();
  mockRead.mockImplementation(never);
  await act(async () => { mockChildProps.reader.refreshOverview(); });
  await act(async () => { jest.advanceTimersByTime(60_000); });
  expect(mockChildProps.threads[0].waiting).toBeNull();
  await leaveAndReturn(view);
  await flush();
  expect(mockChildProps.threads[0].waiting).toBeNull();
});

// Each race holds a live answer back and releases it after the event it must lose to.
const held = () => { let answer!: (reply: unknown) => void; return { read: () => new Promise(resolve => { answer = resolve; }), answer: (reply: unknown) => answer(reply) }; };

test('a whole list refused while an earlier answer is held back stays empty when that answer arrives', async () => {
  const view = await confirmedOnce();
  const late = held();
  mockRead.mockImplementation(late.read);
  await leaveAndReturn(view);
  await flush();
  mockRead.mockImplementation(async () => { throw Object.assign(new Error('refused'), { code: 'thread_ledger_unauthorized' }); });
  await leaveAndReturn(view);
  await flush();
  expect(kept()).toBeNull();
  await act(async () => { late.answer(mockWire.list); });
  await flush();
  expect(rows() ?? '').toBe('');
  expect(kept()).toBeNull();
});

test('one thread refused while the list answer is held back is neither on screen nor kept when it arrives', async () => {
  const view = await confirmedOnce();
  const late = held();
  mockRead.mockImplementation(late.read);
  await leaveAndReturn(view);
  await flush();
  await act(async () => { mockChildProps.onReadDenied(mockExisting.thread_id); });
  expect(rows()).toBe('Prior');
  expect(keptTitles()).toEqual(['Prior']);
  await act(async () => { late.answer(mockWire.list); });
  await flush();
  expect(rows()).toBe('Prior');
  expect(keptTitles()).toEqual(['Prior']);
});

test('sign-out while the list answer is held back leaves nothing kept when it arrives', async () => {
  const view = await confirmedOnce();
  const late = held();
  mockRead.mockImplementation(late.read);
  await leaveAndReturn(view);
  await flush();
  await act(async () => { setTransport({ ...account('first'), credentialId: null, authNeeded: true, ready: false }); });
  expect(kept()).toBeNull();
  // Signed in again; only the answer asked for before the sign-out arrives.
  mockRead.mockImplementation(never);
  await act(async () => { setTransport(account('first')); });
  await act(async () => { late.answer(mockWire.list); });
  await flush();
  expect(kept()).toBeNull();
});

test('a late live list for the previous account never reaches the next one', async () => {
  const late = held();
  mockRead.mockImplementation(late.read);
  render(<Screen />);
  await flush();
  mockRead.mockImplementation(never);
  await act(async () => { setTransport(account('second')); });
  await act(async () => { late.answer(mockWire.list); });
  await flush();
  expect(rows() ?? '').toBe('');
  expect(kept()).toBeNull();
});

test('an older answer of a closed screen arriving after the newer list of the next screen does not replace it', async () => {
  const late = held();
  mockRead.mockImplementation(late.read);
  const first = render(<Screen />);
  await flush();
  first.unmount();
  mockRead.mockImplementation(async () => ({ ...mockWire.list, threads: [mockPrior] }));
  render(<Screen />);
  await flush();
  expect(keptTitles()).toEqual(['Prior']);
  await act(async () => { late.answer(mockWire.list); });
  await flush();
  expect(keptTitles()).toEqual(['Prior']);
});

describe('the list is read when something happened, and once a minute in front', () => {
  const notice = () => act(async () => { mockNotices.forEach(listener => listener()); });
  test('a change of thread origins reads it once more and keeps the connection\'s own identity', async () => {
    await confirmedOnce();
    const before = mockChildProps;
    expect(listReads()).toBe(1);
    await notice();
    await flush();
    expect(listReads()).toBe(2);
    // An open thread reads itself again on a new boundary, and takes a new array for an answered list.
    expect(mockChildProps.refreshKey).toBe(before.refreshKey);
    expect(mockChildProps.filingReads).toBe(before.filingReads);
    expect(mockChildProps.listPending).toBe(false);
    expect(mockChildProps.overviews).toEqual(before.overviews);
    expect(mockChildProps.overviews).not.toBe(before.overviews);
  });
  test('notices that arrive during a read share one more read', async () => {
    await confirmedOnce();
    const answers: ((reply: unknown) => void)[] = [];
    mockRead.mockImplementation(() => new Promise(resolve => { answers.push(resolve); }));
    for (let i = 0; i < 5; i += 1) await notice();
    expect(answers).toHaveLength(1);
    await act(async () => { answers[0](mockWire.list); });
    await flush();
    expect(answers).toHaveLength(2);
    await act(async () => { answers[1]({ ...mockWire.list, threads: [mockPrior] }); });
    await flush();
    expect(answers).toHaveLength(2);
    expect(rows()).toBe('Prior');
  });
  test.each(['focus', 'a new connection'])('a notice before the answer to the read of %s waits for it, and is read once after it', async start => {
    const view = await confirmedOnce();
    const answers: ((reply: unknown) => void)[] = [];
    mockRead.mockImplementation(() => new Promise(resolve => { answers.push(resolve); }));
    if (start === 'focus') await leaveAndReturn(view); else await act(async () => { setTransport({ ...account('first'), socketGeneration: 2 }); });
    await flush();
    expect(answers).toHaveLength(1);
    for (let i = 0; i < 3; i += 1) await notice();
    expect(answers).toHaveLength(1);
    // The first answer counts, whatever becomes of the read after it.
    await act(async () => { answers[0]({ ...mockWire.list, threads: [mockPrior] }); });
    await flush();
    expect(rows()).toBe('Prior');
    expect(mockChildProps.listPending).toBe(false);
    expect(answers).toHaveLength(2);
    await act(async () => { answers[1](mockWire.list); });
    await flush();
    expect(rows()).toBe('Existing,Prior');
    expect(answers).toHaveLength(2);
  });
  test('leaving during a read starts nothing after it, and coming back reads at once', async () => {
    const view = await confirmedOnce();
    const answers: ((reply: unknown) => void)[] = [];
    mockRead.mockImplementation(() => new Promise(resolve => { answers.push(resolve); }));
    await notice();
    await notice();
    await leaveAndReturn(view);
    await flush();
    expect(answers).toHaveLength(2);
    await act(async () => { answers[0](mockWire.list); });
    await flush();
    expect(answers).toHaveLength(2);
    await act(async () => { answers[1]({ ...mockWire.list, threads: [mockPrior] }); });
    await flush();
    expect(rows()).toBe('Prior');
    expect(answers).toHaveLength(2);
  });
  test('a hidden or disconnected list does not read, not even by the clock', async () => {
    const view = await confirmedOnce();
    const minutes = (count: number) => act(async () => { await jest.advanceTimersByTimeAsync(count * 60_000); });
    mockFocused = false; view.rerender(<Screen />); await flush();
    await notice();
    await minutes(10);
    expect(listReads()).toBe(1);
    mockFocused = true; view.rerender(<Screen />); await flush();
    expect(listReads()).toBe(2);
    await act(async () => { setTransport({ ...account('first', false), socketGeneration: 2 }); });
    await notice();
    await minutes(10);
    expect(listReads()).toBe(2);
    await act(async () => { setTransport({ ...account('first'), socketGeneration: 2 }); });
    await flush();
    expect(listReads()).toBe(3);
    await minutes(1);
    expect(listReads()).toBe(4);
    view.unmount();
    expect(mockNotices.size).toBe(0);
  });
});

// The same four at the cache itself: an answer asked for before the clearing is never kept.
describe('the kept list itself', () => {
  const transport = () => {
    const listeners = new Set<() => void>();
    let now: any = account('first');
    return { subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); }, snapshot: () => now,
      change: (next: any) => { now = next; listeners.forEach(fn => fn()); } };
  };
  const setup = () => {
    const wire = transport();
    const cache = require('../src/services/threadListCache').createThreadListCache(wire);
    cache.subscribe(() => undefined);
    cache.keep(cache.ticket(), 's', [mockExisting, mockPrior], false);
    return { wire, cache, ticket: cache.ticket() };
  };
  const ids = (cache: any) => cache.peek('s')?.rows.map((row: any) => row.thread_id) ?? null;
  test('whole list refused', () => {
    const { cache, ticket } = setup();
    cache.clear();
    cache.keep(ticket, 's', [mockExisting, mockPrior], false);
    expect(ids(cache)).toBeNull();
  });
  test('one thread refused', () => {
    const { cache, ticket } = setup();
    cache.drop(mockExisting.thread_id);
    expect(ids(cache)).toEqual([mockPrior.thread_id]);
    cache.keep(ticket, 's', [mockExisting, mockPrior], false);
    expect(ids(cache)).toEqual([mockPrior.thread_id]);
  });
  test('sign-out', () => {
    const { wire, cache, ticket } = setup();
    wire.change({ ...account('first'), credentialId: null, authNeeded: true });
    expect(ids(cache)).toBeNull();
    cache.keep(ticket, 's', [mockExisting], false);
    expect(ids(cache)).toBeNull();
  });
  test('account change', () => {
    const { wire, cache, ticket } = setup();
    wire.change(account('second'));
    expect(ids(cache)).toBeNull();
    cache.keep(ticket, 's', [mockExisting], false);
    expect(ids(cache)).toBeNull();
  });
  test('of two lists asked for before either answers, the older answer arriving last does not replace the newer', () => {
    const { cache } = setup();
    const older = cache.ticket();
    const newer = cache.ticket();
    cache.keep(newer, 's', [mockPrior], false);
    cache.keep(older, 's', [mockExisting], false);
    expect(ids(cache)).toEqual([mockPrior.thread_id]);
  });
});

test('an open list shows a preview time in the new zone after the phone changes zone', async () => {
  const { refreshChatTimeZone } = require('../src/services/chatTimeZone');
  mockRead.mockResolvedValue({ ...mockWire.list, threads: [
    { ...mockExisting, status_preview: 'Build lands 2026-12-25T04:00Z', last_visible_at: '2026-12-23T23:45:00Z' }, mockPrior] });
  await confirmedOnce();
  const reads = listReads();
  for (const [zone, local] of [['Asia/Kolkata', 'Dec 25, 9:30 AM GMT+5:30'], ['America/Los_Angeles', 'Dec 24, 8:00 PM PST']]) {
    withDeviceZone(zone, () => act(refreshChatTimeZone));
    expect(mockChildProps.threads[0].preview).toBe(`Build lands ${local}`);
  }
  expect(listReads()).toBe(reads);
});
