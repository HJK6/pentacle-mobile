// This suite replaces the transcript browser. Keep the tab's position provider without loading native chat.
jest.mock('../src/components/chat/Chat', () => ({ ThreadPosition: require('react').createContext(null) }));
jest.mock('../src/components/chat/Opening', () => ({ ChatOpening: () => null }));
import React from 'react';
import { act, render, renderHook } from '@testing-library/react-native';

// A chat thread opened before in this run shows its loaded messages at once, unconfirmed until the
// service answers. The tab, the list and the reads are the real ones; only the last view is a stand-in.
const mockWire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const id: string = mockWire.show.thread_id;
const listeners = new Set<() => void>();
const mockListeners = listeners;
const mockDenials = new Set<(threadId: string) => void>();
let mockProps: any;
let mockFocused = true;
let mockSnapshot: any;
let mockProtectedHome = false;
const mockRead = jest.fn();
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { wsUrl: 'ws://fixture' } } } }));
jest.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock({ getParams: () => ({}) }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused, useNavigation: () => ({getState: () => undefined, goBack: jest.fn()}) }));
jest.mock('expo-modules-core', () => ({ ...jest.requireActual('expo-modules-core'), uuid: { v4: () => 'fixture-uuid' } }));
jest.mock('../src/hooks/usePentacleToken', () => () => ({ isReady: true, token: 'fixture' }));
// The restart that follows the tap is not part of this suite.
jest.mock('../src/services/signOut', () => ({ signOutMarked: () => false, refuseWhileSigningOut: () => {}, signOut: (drop: () => void) => { drop(); return true; } }));
jest.mock('../src/services/pentacleStream', () => ({
  returnUnsentMessages: () => () => undefined,
  voiceTransportSnapshot: () => mockSnapshot,
  subscribeVoiceTransport: (fn: () => void) => { mockListeners.add(fn); return () => mockListeners.delete(fn); },
  subscribeChatDenial: (fn: (threadId: string) => void) => { mockDenials.add(fn); return () => mockDenials.delete(fn); },
  subscribeAssistantOriginsChanged: () => () => {},
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (state: unknown) => unknown) => select({ notifications: [],
    sessions: [{ stream_id: require('../src/services/assistantIdentity').ASSISTANT_STREAM_ID, capabilities: { protected_home_v1: mockProtectedHome } }],
  }),
  useThreadLaneInventoryCurrent: () => false,
  getHostedDashboardPolicy: () => undefined,
  readThreadLedger: (...args: unknown[]) => mockRead(...args),
  readLatestThreadTimeline: () => new Promise(() => undefined),
  createThreadSendBinding: () => new Promise(() => undefined),
  getPentacleWsUrl: () => 'ws://fixture', setPentacleWsUrl: () => {}, setPentacleAuthToken: () => {},
}));
jest.mock('../src/components/threads/ThreadBrowser', () => ({
  ThreadBrowser: (props: any) => {
    mockProps = props;
    const thread = props.threads.find((row: any) => row.id === props.selectedThreadId);
    const seen = !props.selectedThreadId ? 'list' : !thread ? 'nothing' : thread.unavailable ? 'gone' : thread.loading ? 'spinner'
      : thread.chat ? 'chat ' + thread.chat.generation + (thread.unconfirmed ? ' unconfirmed' : '') : 'ledger';
    const { Text } = require('react-native');
    return require('react').createElement(Text, { testID: 'seen' }, seen);
  },
}));

const lead = { stream_id: 'hosta:lead', generation: 'one' };
const chatShow = (fields = {}, by = lead) => ({ ...mockWire.show, lead: by, chat: by, lead_qualifies: true, ...fields });
const ledgerShow = () => { const { chat: _chat, ...show } = chatShow(); return show; };
const row = (fields = {}) => ({ ...mockWire.list.threads[0], thread_id: id, canonical_thread_id: id, merged_into: null, state: 'open', ...fields });
const refusal = () => Object.assign(new Error('refused'), { code: 'thread_ledger_unauthorized' });
const never = () => new Promise(() => undefined);
let list: () => Promise<unknown>;
let show: () => Promise<unknown>;
const rows = (...threads: unknown[]) => async () => ({ ...mockWire.list, threads });
const after = (ms: number, value: unknown) => () => new Promise(resolve => setTimeout(() => resolve(value), ms));
const held = () => { let answer!: (value: unknown) => void; const promise = new Promise(resolve => { answer = resolve; }); return { read: () => promise, answer }; };

const account = (fields = {}) => ({ ready: true, socketGeneration: 1, scopeGeneration: 1, credentialId: 'first', serverIdentity: 'ws://fixture',
  authNeeded: false, inventoryFresh: true, origins: [], ...fields });
const transport = (fields = {}) => act(async () => { mockSnapshot = account(fields); for (const fn of [...listeners]) fn(); });
const tick = (ms = 0) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const seen = () => view.queryByTestId('seen')?.props.children ?? null;
/** What the first frame of the visit shows. */
const select = async (thread: string | null) => { act(() => { mockProps.onSelectThread(thread); }); const first = seen(); await tick(); return first; };
let Screen: React.ComponentType;
let view: ReturnType<typeof render>;
const focus = async (focused: boolean) => { mockFocused = focused; view.rerender(<Screen />); await tick(); };

beforeEach(async () => {
  jest.useFakeTimers();
  mockFocused = true; mockProtectedHome = false;
  mockSnapshot = account();
  for (const fn of [...listeners]) fn();
  list = rows(row());
  show = async () => chatShow();
  mockRead.mockReset().mockImplementation((request: { type: string }) => request.type === 'thread_ledger.thread.list' ? list()
    : request.type === 'thread_ledger.thread.show' ? show() : Promise.reject(new Error('Pentacle command timed out')));
  Screen = require('../app/(tabs)/threads').default;
  view = render(<Screen />);
  await tick();
});
afterEach(async () => {
  view.unmount();
  // Another account empties what this test kept.
  await transport({ credentialId: 'between tests', scopeGeneration: 99 });
  jest.useRealTimers();
});

/** The first visit, confirmed, and back to the list. */
async function openedOnce() {
  expect(await select(id)).toBe('spinner');
  await tick();
  expect(seen()).toBe('chat one');
  expect(await select(null)).toBe('list');
}

test('the first visit waits, the second shows the messages in its first frame and the answer only confirms them', async () => {
  await openedOnce();
  show = after(5000, chatShow());
  expect(await select(id)).toBe('chat one unconfirmed');
  await tick(4999);
  expect(seen()).toBe('chat one unconfirmed');
  await tick(1);
  expect(seen()).toBe('chat one');
});

test('a visit after another tab was open also starts from the messages', async () => {
  await openedOnce();
  await focus(false);
  list = show = never;
  await focus(true);
  expect(await select(id)).toBe('chat one unconfirmed');
});

test.each([3000, 60_000])('a connection lost for %i ms keeps the messages, unconfirmed until the new connection answers', async away => {
  await select(id);
  await tick();
  show = after(150, chatShow());
  await transport({ ready: false });
  expect(seen()).toBe('chat one unconfirmed');
  await tick(away);
  expect(seen()).toBe('chat one unconfirmed');
  await transport({ socketGeneration: 2 });
  expect(seen()).toBe('chat one unconfirmed');
  await tick(150);
  expect(seen()).toBe('chat one');
});

test('a phone refused and accepted again under the same credential shows no old chat, also when an old read answers late', async () => {
  await openedOnce();
  const early = held();
  show = early.read;
  expect(await select(id)).toBe('chat one unconfirmed');
  await transport({ ready: false, authNeeded: true, hold: 'refused', socketGeneration: 2 });
  await act(async () => { early.answer(chatShow()); });
  await tick();
  show = never;
  await transport({ socketGeneration: 3 });
  await tick();
  expect(seen()).toBe('spinner');
  await select(null);
  expect(await select(id)).toBe('spinner');
  await select(null);
  show = async () => chatShow();
  await select(id);
  await tick();
  expect(seen()).toBe('chat one');
});

test('a wait for the service keeps the chat', async () => {
  await openedOnce();
  await transport({ ready: false, hold: 'waiting' });
  expect(await select(id)).toBe('chat one unconfirmed');
});

test('a thread opened before can be opened while the connection is away', async () => {
  await openedOnce();
  await transport({ ready: false });
  expect(await select(id)).toBe('chat one unconfirmed');
  await transport({ socketGeneration: 2 });
  await tick();
  expect(seen()).toBe('chat one');
});

test('a list read that fails without a refusal keeps the messages', async () => {
  await openedOnce();
  list = async () => { throw new Error('Pentacle stream disconnected'); };
  await focus(false);
  await focus(true);
  show = never;
  expect(await select(id)).toBe('chat one unconfirmed');
});

test('a first live read that times out leaves the messages, and the next check confirms them', async () => {
  await openedOnce();
  show = async () => { throw new Error('Pentacle command timed out'); };
  await select(id);
  await tick(14_000);
  expect(seen()).toBe('chat one unconfirmed');
  show = async () => chatShow();
  await tick(1000);
  expect(seen()).toBe('chat one');
});

describe.each([
  ['a refusal', async () => { throw refusal(); }],
  ['a wrong answer', async () => ({ ...chatShow(), thread_id: 'another' })],
  ['a failure that is not a lost connection', async () => { throw new Error('Thread unavailable'); }],
  ['a closed thread', async () => chatShow({ state: 'closed' })],
  ['a merged thread', async () => chatShow({ merged_into: 'another', canonical_thread_id: 'another' })],
  ['another lead', async () => chatShow({}, { stream_id: 'hosta:next', generation: 'two' })],
  ['no chat', async () => ledgerShow()],
] as const)('%s ends the kept conversation', (_name, answer) => {
  test.each(['first read', 'later check'])('in the %s', async at => {
    if (at === 'first read') {
      await openedOnce();
      show = answer;
      expect(await select(id)).toBe('chat one unconfirmed');
    } else {
      await select(id);
      expect(seen()).toBe('chat one');
      show = answer;
      await tick(15_000);
    }
    expect(seen()).not.toMatch(/^chat one/);
    await select(null);
    show = never;
    // A refused thread comes back with a newer list only.
    await focus(false);
    await focus(true);
    expect(await select(id)).toMatch(/^(spinner|chat two unconfirmed)$/);
  });
});

test('a thread made in this run waits for its first live answer and then stays through a loss of connection', async () => {
  await transport({ ready: false });
  list = async () => ({ ...mockWire.list, threads: [row()], chat_spawn: true });
  await transport({ socketGeneration: 2 });
  const [firstList, firstShow] = [held(), held()];
  list = firstList.read; show = firstShow.read;
  await act(async () => { mockProps.newThread.onCreated(id, lead); });
  expect(view.getByLabelText('Opening thread')).toBeTruthy();
  await act(async () => { firstList.answer({ ...mockWire.list, threads: [row()] }); });
  await tick();
  expect(seen()).toBe('spinner');
  await act(async () => { firstShow.answer(chatShow()); });
  expect(seen()).toBe('chat one');
  list = show = never;
  await transport({ ready: false, socketGeneration: 2 });
  expect(seen()).toBe('chat one unconfirmed');
  await transport({ socketGeneration: 3 });
  expect(seen()).toBe('chat one unconfirmed');
});

test('a chat that lost its chat link during a loss of connection is not shown while its history is read', async () => {
  await select(id);
  await tick();
  await transport({ ready: false });
  show = async () => ledgerShow();
  await transport({ socketGeneration: 2 });
  await tick();
  expect(seen()).toBe('spinner');
});

test('a changed lead found while the chat is in use removes the copy too', async () => {
  await select(id);
  await tick();
  show = async () => chatShow({}, { stream_id: 'hosta:next', generation: 'two' });
  await act(async () => { await mockProps.statusContext.openQuestion({ threadId: id, questionId: 'q', notificationId: 'n', title: 'Which?' }); });
  await select(null);
  show = never;
  expect(await select(id)).toBe('spinner');
});

const events: Record<string, () => Promise<void>> = {
  'a refusal of this thread': async () => {
    act(() => { for (const fn of [...mockDenials]) fn(id); });
    // Only a newer list can carry the row again.
    await focus(false);
    await focus(true);
  },
  'a refusal of this thread while another tab is open': async () => {
    await focus(false);
    act(() => { for (const fn of [...mockDenials]) fn(id); });
    await focus(true);
  },
  'a refusal of the whole list': async () => {
    list = async () => { throw refusal(); };
    await focus(false);
    await focus(true);
    list = rows(row());
    await focus(false);
    await focus(true);
  },
  'an invalid list': async () => {
    list = async () => ({ threads: 'none' });
    await focus(false);
    await focus(true);
    list = rows(row());
    await focus(false);
    await focus(true);
  },
  'a sign-out': async () => {
    await transport({ ready: false, credentialId: null, authNeeded: true });
    await transport();
  },
  'the sign-out button, before the connection says so': async () => {
    const { result, unmount } = renderHook(() => jest.requireActual('../src/hooks/usePentacleToken').default() as { clearToken: () => boolean });
    await act(async () => { result.current.clearToken(); });
    unmount();
  },
  'an account change': async () => {
    await transport({ credentialId: 'second', scopeGeneration: 2 });
    await transport();
  },
  'a changed protection mode': async () => {
    for (const enabled of [true, false]) { mockProtectedHome = enabled; view.rerender(<Screen />); await tick(); }
  },
  'a list that calls the thread closed': async () => {
    list = rows(row({ state: 'closed' }));
    await focus(false);
    await focus(true);
  },
  'a list that calls the thread merged': async () => {
    list = rows(row({ merged_into: 'another' }));
    await focus(false);
    await focus(true);
  },
};
describe.each(Object.keys(events))('%s', name => {
  test('removes the kept copy at once', async () => {
    await openedOnce();
    show = never;
    await events[name]();
    await tick();
    expect(await select(id)).toBe('spinner');
  });

  test('is not undone by an answer asked for before it', async () => {
    await openedOnce();
    const late = held();
    show = late.read;
    await select(id);
    show = never;
    await events[name]();
    await act(async () => { late.answer(chatShow()); });
    await tick();
    if (seen() !== 'list') await select(null);
    show = never;
    expect(await select(id)).toBe('spinner');
  });
});

test.each<[string, () => Promise<unknown>]>([
  ['is refused', async () => { throw refusal(); }],
  ['calls the thread closed', rows(row({ state: 'closed' }))],
  ['calls the thread merged', rows(row({ merged_into: 'another' }))],
])('an open chat that waits for its answer leaves the screen when the list %s', async (_name, answer) => {
  await select(id);
  await tick();
  await transport({ ready: false });
  expect(seen()).toBe('chat one unconfirmed');
  show = never;
  list = answer;
  await transport({ socketGeneration: 2 });
  await tick();
  expect(seen()).not.toMatch(/^chat/);
  await transport({ ready: false, socketGeneration: 2 });
  expect(seen()).not.toMatch(/^chat/);
});

test('the kept copy of one account is never given to another one that signs in offline', async () => {
  await openedOnce();
  show = never;
  await transport({ ready: false, credentialId: 'second', scopeGeneration: 2 });
  expect(seen()).toBeNull();
  await transport({ credentialId: 'second', scopeGeneration: 2 });
  await tick();
  expect(await select(id)).toBe('spinner');
});

test('an answer is kept by the order of the asks, never by the order of arrival', () => {
  let now = account();
  const changed = new Set<() => void>();
  const { createThreadChatCache } = require('../src/services/threadChatCache');
  const cache = createThreadChatCache({ snapshot: () => now, subscribe: (fn: () => void) => { changed.add(fn); return () => {}; }, denied: () => () => {} });
  const [older, newer] = [chatShow({ title: 'older' }), chatShow({ title: 'newer' })];
  cache.enter('account');
  const first = cache.ticket(), second = cache.ticket();
  cache.keep(second, 'account', id, newer);
  cache.keep(first, 'account', id, older);
  expect(cache.peek('account', id)).toBe(newer);
  for (const remove of [() => cache.drop(id), () => cache.clear(), () => { now = account({ credentialId: 'second' }); for (const fn of changed) fn(); }]) {
    cache.keep(cache.ticket(), 'account', id, newer);
    const asked = cache.ticket();
    remove();
    cache.keep(asked, 'account', id, older);
    expect(cache.peek('account', id)).toBeUndefined();
  }
  cache.keep(cache.ticket(), 'account', id, newer);
  expect(cache.peek('another', id)).toBeUndefined();
  cache.keep(cache.ticket(), 'another', id, older);
  expect(cache.peek('account', id)).toBe(newer);
  // An answer without a chat only removes.
  cache.keep(cache.ticket(), 'account', id, ledgerShow());
  expect(cache.peek('account', id)).toBeUndefined();
});
