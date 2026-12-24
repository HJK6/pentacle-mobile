import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { ThreadFixtureBrowser, type FixtureThreadReader } from '../src/components/threads/ThreadFixtureBrowser';
import type { ThreadView } from '../src/components/threads/ThreadBrowser';
import type { ThreadTimeline, ThreadTimelineKey } from '../src/services/threadLedger';

jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(), getItemAsync: jest.fn().mockResolvedValue(null), setItemAsync: jest.fn(),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));

let mockProps: any;
jest.mock('../src/components/threads/ThreadBrowser', () => ({ ThreadBrowser: (props: unknown) => { mockProps = props; return null; } }));
type LiveState = { sessions: Record<string, unknown>[]; notifications: Record<string, unknown>[] };
let mockLive: LiveState = { sessions: [], notifications: [] };
const mockWatchers = new Set<() => void>();
jest.mock('../src/services/pentacleStream', () => ({
  ...jest.requireActual('../src/services/pentacleStream'),
  usePentacleStreamSelectorWhen: (_enabled: boolean, selector: (state: unknown) => unknown) => {
    const { useSyncExternalStore } = require('react');
    return selector(useSyncExternalStore((watch: () => void) => { mockWatchers.add(watch); return () => mockWatchers.delete(watch); }, () => mockLive));
  },
}));

const id = 'thread-a';
const lead = { stream_id: 'hosta:lead', generation: 'one' };
const threads: ThreadView[] = [{ id, title: id, lane: null, mark: '', color: '', lightColor: '', preview: '', activity: '', activityOrder: 1, messages: [] }];
const overview = (waiting?: boolean) => [{ thread_id: id, title: id, state: 'open', canonical_thread_id: id, merged_into: null, ...(waiting === undefined ? {} : { waiting }) }];
const START = Date.UTC(2026, 0, 1);
const row = (n: number, text = 'row ' + n) => ({ happened_at: new Date(START + n * 1000).toISOString(), subject_id: 'row-' + n, subject_kind: 'publication',
  subject_stream: 'fixture:source', entry_kind: 'publication', author: '', opening_words: text, detail: '', source_missing: false, pointer: {}, full_text: true, text });
const key = (item: ReturnType<typeof row>): ThreadTimelineKey => [item.happened_at, item.subject_id, item.subject_kind, item.subject_stream];

/** Rows newest first in pages of 50, and a show whose revision follows the thread's rows, as the service answers. */
function service(count: number, { linked = false, revision = true } = {}) {
  const state = {
    rows: Array.from({ length: count }, (_, index) => row(count - index)),
    show: {} as Record<string, unknown>, showFailure: undefined as Error | undefined, pageFailure: undefined as Error | undefined,
    hold: undefined as Promise<void> | undefined, answerList: () => {},
  };
  const calls = { show: 0, pages: [] as unknown[], list: 0, milestones: 0 };
  const reader: FixtureThreadReader = {
    show: async () => {
      calls.show++;
      if (state.showFailure) throw state.showFailure;
      return { type: 'thread_ledger.thread.show.ok', thread_id: id, title: id, state: 'open', canonical_thread_id: id, merged_into: null,
        lead, lead_qualifies: true, ...(linked ? { chat: lead } : {}),
        ...(revision ? { revision: JSON.stringify(state.rows.map(item => item.subject_id)) } : {}), ...state.show };
    },
    timeline: async (_thread, cursor) => {
      calls.pages.push(cursor);
      const from = cursor ? state.rows.findIndex(item => {
        const [at, subject] = cursor as ThreadTimelineKey;
        return item.happened_at < at || (item.happened_at === at && item.subject_id > subject);
      }) : 0;
      const entries = from < 0 ? [] : state.rows.slice(from, from + 50);
      await state.hold;
      if (state.pageFailure) throw state.pageFailure;
      return { type: 'thread_ledger.timeline.ok', entries, next_key: entries.length ? key(entries.at(-1)!) : null };
    },
    refreshOverview: () => { calls.list++; state.answerList(); },
    milestones: async () => { calls.milestones++; return { type: 'thread_ledger.timeline.ok', entries: [], next_key: null }; },
  };
  return { state, calls, reader, reads: () => calls.show + calls.pages.length };
}
const tick = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const live = (next: Partial<LiveState>) => act(async () => { mockLive = { ...mockLive, ...next }; for (const watch of [...mockWatchers]) watch(); });
const leadActs = (n: number) => live({ sessions: [{ stream_id: lead.stream_id, session_generation: lead.generation, working: false, last_event_at: 'event-' + n }] });
const shown = () => (mockProps.threads[0].pages as ThreadTimeline[]).flatMap(page => page.entries.map(item => item.text));
const lost = () => new Error('Pentacle command timed out');
let appState: ((next: AppStateStatus) => void) | undefined;

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  mockLive = { sessions: [], notifications: [] };
  mockWatchers.clear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_name, handler) => {
    appState = handler as typeof appState;
    return { remove: jest.fn() } as never;
  });
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

async function open(fixture: ReturnType<typeof service>, pages = 1, props: Record<string, unknown> = {}) {
  await leadActs(0);
  let extra = props;
  const element = () => <ThreadFixtureBrowser threads={threads} overviews={overview(false)} reader={fixture.reader} {...extra} />;
  const view = render(element());
  const change = (next: Record<string, unknown>) => { extra = { ...extra, ...next }; view.rerender(element()); };
  fixture.state.answerList = () => queueMicrotask(() => act(() => change({ overviews: overview(false) })));
  await act(async () => mockProps.onSelectThread(id));
  for (let page = 1; page < pages; page++)
    await act(async () => mockProps.onLoadEarlier(id, mockProps.threads[0].pages.at(-1).next_key));
  return { change };
}

describe('reads a minute of an open thread', () => {
  // The second minute is counted: the first one holds the opening.
  test.each([
    ['quiet, one page', 40, 1, false, { show: 4, pages: 1 }],
    ['quiet, ten pages', 500, 10, false, { show: 4, pages: 10 }],
    ['a reply every 20 seconds, one page', 40, 1, true, { show: 4, pages: 4 }],
    ['a reply every 20 seconds, ten pages', 500, 10, true, { show: 4, pages: 14 }],
  ] as const)('%s', async (_name, count, pages, replies, expected) => {
    const fixture = service(count);
    await open(fixture, pages);
    let n = 0;
    const minute = async () => {
      for (let part = 0; part < 3; part++) {
        if (replies) { n++; fixture.state.rows.unshift(row(count + n)); await leadActs(n); }
        await tick(20_000);
      }
    };
    await minute();
    const before = { show: fixture.calls.show, pages: fixture.calls.pages.length };
    await minute();
    expect({ show: fixture.calls.show - before.show, pages: fixture.calls.pages.length - before.pages }).toEqual(expected);
    expect(shown()).toEqual(fixture.state.rows.slice(0, count + n).map(item => item.text));
  });

  test('a quiet linked chat reads its access only', async () => {
    const fixture = service(40, { linked: true });
    await open(fixture);
    await tick(60_000);
    const before = { ...fixture.calls };
    await tick(60_000);
    expect({ show: fixture.calls.show - before.show, pages: fixture.calls.pages.length, list: fixture.calls.list - before.list })
      .toEqual({ show: 4, pages: 0, list: 1 });
  });
});

test('access is proven every 15 seconds and a lost right closes the thread at the next check', async () => {
  const fixture = service(120);
  await open(fixture, 2);
  for (const count of [2, 3, 4]) { await tick(15_000); expect(fixture.calls.show).toBe(count); }
  expect(fixture.calls.pages).toHaveLength(2);
  fixture.state.showFailure = Object.assign(new Error('refused'), { code: 'thread_not_found' });
  await tick(15_000);
  expect(mockProps.threads[0]).toMatchObject({ unavailable: true, hideContent: true, pages: [] });
});

test('any difference in show reads the newest page and keeps the older ones', async () => {
  const fixture = service(120);
  await open(fixture, 3);
  fixture.state.rows.unshift(row(121));
  await tick(14_999);
  expect(fixture.calls.pages).toHaveLength(3);
  await tick(1);
  expect(fixture.calls.pages.slice(3)).toEqual([undefined]);
  expect(shown()).toEqual(fixture.state.rows.map(item => item.text));
});

test('lead activity reads at once, then at most every 15 seconds, and never loses the last one', async () => {
  const fixture = service(40, { revision: false });
  await open(fixture);
  await tick(16_000);
  expect(fixture.calls.pages).toHaveLength(1);
  fixture.state.rows.unshift(row(41));
  await leadActs(1);
  await tick(0);
  expect(shown()[0]).toBe('row 41');
  fixture.state.rows.unshift(row(42));
  await leadActs(2);
  await leadActs(3);
  await tick(14_999);
  expect(shown()[0]).toBe('row 41');
  await tick(1);
  expect(shown()[0]).toBe('row 42');
  expect(fixture.calls.pages).toHaveLength(3);
});

test('a signal replaces the newest range, and reads on when new rows leave a gap', async () => {
  const fixture = service(120, { revision: false });
  await open(fixture, 3);
  await tick(15_000);
  fixture.state.rows.splice(3, 1);
  await leadActs(1);
  await tick(0);
  expect(shown()).toEqual(fixture.state.rows.map(item => item.text));
  fixture.state.rows.unshift(...Array.from({ length: 70 }, (_, index) => row(190 - index)));
  const before = fixture.calls.pages.length;
  await leadActs(2);
  await tick(15_000);
  expect(fixture.calls.pages.length - before).toBe(2);
  expect(shown()).toEqual(fixture.state.rows.map(item => item.text));
});

test('a row filed late below the newest page is found by the whole read each minute', async () => {
  const fixture = service(120, { revision: false });
  await open(fixture, 3);
  fixture.state.rows.splice(100, 0, { ...row(20, 'filed late'), subject_id: 'row-20-late' });
  await leadActs(1);
  await tick(45_000);
  expect(shown()).not.toContain('filed late');
  await tick(15_000);
  expect(shown()).toEqual(fixture.state.rows.map(item => item.text));
});

test('an earlier page that arrives during a signal read stays', async () => {
  const fixture = service(150, { revision: false });
  await open(fixture);
  await tick(15_000);
  let release!: () => void;
  fixture.state.hold = new Promise(resolve => { release = resolve; });
  fixture.state.rows.unshift(row(151));
  await leadActs(1);
  await tick(0);
  await act(async () => mockProps.onLoadEarlier(id, mockProps.threads[0].pages.at(-1).next_key));
  expect(mockProps.loadingEarlier).toBe(true);
  fixture.state.hold = undefined;
  await act(async () => release());
  await tick(0);
  expect(mockProps.loadingEarlier).toBe(false);
  expect(shown()).toEqual(fixture.state.rows.slice(0, 101).map(item => item.text));
});

test('a thread with no rows gains a first page that can still be paged', async () => {
  const fixture = service(0);
  await open(fixture);
  fixture.state.rows = Array.from({ length: 60 }, (_, index) => row(60 - index));
  await tick(15_000);
  expect(shown()).toHaveLength(50);
  expect(mockProps.threads[0].pages.at(-1).next_key).toEqual(key(fixture.state.rows[49]));
});

test.each(['show', 'page'] as const)('a failed %s read is repeated after 15 seconds', async part => {
  const fixture = service(120, { revision: false });
  await open(fixture, 3);
  await tick(45_000);
  fixture.state.rows.splice(100, 0, { ...row(20, 'filed late'), subject_id: 'row-20-late' });
  if (part === 'show') fixture.state.showFailure = lost(); else fixture.state.pageFailure = lost();
  await tick(15_000);
  expect(shown()).not.toContain('filed late');
  fixture.state.showFailure = fixture.state.pageFailure = undefined;
  await tick(15_000);
  expect(shown()).toContain('filed late');
});

const own = (state?: string) => [{ kind: 'thread_intent', transportStarted: true, state,
  intent: { threadId: id, requestId: 'own', protocol: 'composite_v2', input: 'Mine' } }];
test('the own message is read at once when its state changes, and every 15 seconds while it is open', async () => {
  const fixture = service(40, { revision: false });
  const onRefresh = jest.fn();
  const view = await open(fixture, 1, { intents: [], onRefresh });
  await act(async () => view.change({ intents: own() }));
  await tick(0);
  expect(fixture.calls.pages).toHaveLength(1);
  await act(async () => view.change({ intents: own('saved') }));
  await tick(0);
  expect(fixture.calls.pages).toHaveLength(2);
  expect(mockProps.threads[0].coveredConfirmed).toEqual(new Set(['own']));
  await tick(9 * 60_000);
  expect(fixture.calls.pages).toHaveLength(2 + 36);
  expect(onRefresh).toHaveBeenCalledTimes(1 + 36);
  await tick(2 * 60_000);
  const waited = fixture.calls.pages.length;
  await tick(60_000);
  expect(fixture.calls.pages.length - waited).toBe(1);
  await act(async () => view.change({ intents: own('answered') }));
  await tick(0);
  expect(fixture.calls.pages.length - waited).toBe(2);
});

test('an unanswered list read is asked again every 15 seconds until it is answered', async () => {
  const fixture = service(40);
  const view = await open(fixture);
  fixture.state.answerList = () => {};
  await tick(60_000);
  expect(fixture.calls.list).toBe(1);
  await tick(15_000);
  expect(fixture.calls.list).toBe(2);
  // Expired attention replaces the rows without an answer.
  await act(async () => view.change({ overviews: overview() }));
  await tick(15_000);
  expect(fixture.calls.list).toBe(3);
  await act(async () => view.change({ overviews: overview(true) }));
  await tick(15_000);
  expect(fixture.calls.list).toBe(3);
});

test('a question card also reads the list and the milestones', async () => {
  const fixture = service(40, { revision: false });
  await open(fixture);
  await tick(15_000);
  const { milestones } = fixture.calls;
  await live({ notifications: [{ notification_id: 'card', question: {}, resolved_at: null }] });
  await tick(0);
  expect(fixture.calls).toMatchObject({ list: 1, milestones: milestones + 1 });
  expect(fixture.calls.pages).toHaveLength(2);
});

test('nothing is read in the background, and everything on return', async () => {
  const fixture = service(120);
  await open(fixture, 3);
  await act(async () => appState!('background'));
  const before = fixture.reads();
  await tick(120_000);
  expect(fixture.reads()).toBe(before);
  await act(async () => { appState!('inactive'); appState!('active'); });
  await tick(0);
  expect(fixture.reads()).toBe(before + 4);
});

test('a changed callback does not postpone the reads that are due', async () => {
  const fixture = service(120);
  const view = await open(fixture, 3, { onShow: jest.fn() });
  for (let n = 0; n < 6; n++) { await tick(10_000); await act(async () => view.change({ onShow: jest.fn() })); }
  await tick(0);
  expect(fixture.calls.show).toBe(1 + 4);
  expect(fixture.calls.pages).toHaveLength(3 + 3);
});
