import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { useThreadStatus } from '../src/components/threads/useThreadStatus';
import { useThreadMilestones } from '../src/components/threads/useThreadMilestones';
import { useStatusPanelPosition } from '../src/components/threads/useStatusPanelPosition';
import { sourceIdentity, useThreadSourceNavigation } from '../src/components/threads/threadSourceNavigation';
import type { StatusSource } from '../src/services/threadStatus';

const current = require('./fixtures/thread-status/status-current.json');
const older = require('./fixtures/thread-status/status-log-page.json');
const decisions = require('./fixtures/thread-status/status-decisions.json');
const reviewPages = require('./fixtures/thread-status/review-pages.json').opted_in;
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

test('status coalesces reads; a fresh alternate filter retires the old feed and its pending page', async () => {
  const waiting = deferred<typeof current>();
  const previous = deferred<typeof older>();
  const reader = jest.fn((_id, filter, before) => filter ? Promise.resolve(decisions) : before ? previous.promise : waiting.promise);
  const { result } = renderHook(() => useThreadStatus(reader, 'fixture', 'scope', 'generation'));
  await act(async () => { void result.current.read(); void result.current.read(); await Promise.resolve(); });
  expect(reader).toHaveBeenCalledTimes(1);
  await act(async () => waiting.resolve(current));
  expect(result.current.all?.next).toBe(6);
  await act(async () => { void result.current.read(false, 6); void result.current.read(false, 6); await Promise.resolve(); });
  expect(reader.mock.calls.filter(([, , before]) => before === 6)).toHaveLength(1);
  await act(async () => { await result.current.read(true); });
  expect(result.current.decisions?.events).toHaveLength(4);
  expect(result.current.all).toBeUndefined();
  await act(async () => previous.resolve({ ...older, current: { ...older.current, objective: { ...older.current.objective, text: 'Old page fold' } } }));
  expect(result.current.current?.current.objective?.text).toBe(current.current.objective.text);
  expect(result.current.all).toBeUndefined();
  expect(result.current.decisions?.events).toHaveLength(4);
  await act(async () => { await result.current.read(); });
  expect(result.current.all?.events).toHaveLength(25);
  expect(result.current.decisions).toBeUndefined();
});


test('an older page extends only its current feed and cannot replace the fresh fold', async () => {
  const reader = jest.fn(async (_id, _filter, before) => before
    ? { ...older, current: { ...older.current, objective: { ...older.current.objective, text: 'Stale objective' } } }
    : current);
  const { result } = renderHook(() => useThreadStatus(reader, 'fixture', 'scope', 'generation'));
  await act(async () => { await result.current.read(); });
  await act(async () => { await result.current.read(false, 6); });
  expect(result.current.all?.events).toHaveLength(30);
  expect(result.current.current?.current.objective?.text).toBe(current.current.objective.text);
});

test('a newer first page supersedes an in-flight older page and reconnect retires a late response', async () => {
  const page = deferred<typeof older>();
  const stale = deferred<typeof current>();
  let latest = current;
  const reader = jest.fn((id, _filter, before) => id === 'old' ? stale.promise : before ? page.promise : Promise.resolve(latest));
  const { result, rerender } = renderHook(({ id, scope }: { id: string; scope: string }) => useThreadStatus(reader, id, scope, 'generation'), { initialProps: { id: 'old', scope: 'first' } });
  await act(async () => { rerender({ id: 'new', scope: 'second' }); });
  expect(result.current.current?.current.objective?.text).toBe(current.current.objective.text);
  await act(async () => stale.resolve({ ...current, current: { ...current.current, objective: { ...current.current.objective, text: 'Other account' } } }));
  expect(result.current.current?.current.objective?.text).not.toBe('Other account');
  await act(async () => { void result.current.read(false, 6); });
  latest = { ...current, current: { ...current.current, objective: { ...current.current.objective, text: 'Newer fold' } } };
  await act(async () => { await result.current.read(); });
  await act(async () => page.resolve(older));
  expect(result.current.current?.current.objective?.text).toBe('Newer fold');
  expect(result.current.all?.events).toHaveLength(25);
});

test('a late alternate first page cannot repopulate a feed after a newer fold clears it', async () => {
  const pending = deferred<typeof decisions>();
  const reader = jest.fn((_id, filter) => filter ? pending.promise : Promise.resolve(current));
  const { result } = renderHook(() => useThreadStatus(reader, 'fixture', 'scope', 'generation'));
  await act(async () => { await result.current.read(); });
  await act(async () => { void result.current.read(true); });
  await act(async () => { await result.current.read(); });
  expect(result.current.decisions).toBeUndefined();
  await act(async () => pending.resolve(decisions));
  expect(result.current.decisions).toBeUndefined();
  expect(result.current.all?.events).toHaveLength(25);
});

test('a failed first page keeps the held facts, not current, and its older reads stay retired', async () => {
  const slow = deferred<typeof older>();
  let fail = false;
  const reader = jest.fn((_id, _filter, before) => before ? slow.promise : fail ? Promise.reject(new Error('timeout')) : Promise.resolve(current));
  const { result } = renderHook(() => useThreadStatus(reader, 'fixture', 'scope', 'generation'));
  await act(async () => { await result.current.read(); });
  await act(async () => { void result.current.read(false, 6); await Promise.resolve(); });
  fail = true;
  await act(async () => { await result.current.read(); });
  expect(result.current.unavailable).toBe(true);
  expect(result.current.current?.current.objective?.text).toBe(current.current.objective.text);
  expect(result.current.all?.events).toHaveLength(25);
  await act(async () => slow.resolve(older));
  expect(result.current.all?.events).toHaveLength(25);
  fail = false;
  await act(async () => { await result.current.read(); });
  expect(result.current.unavailable).toBe(false);
});

test('a refused first page still clears every held fact', async () => {
  let refused = false;
  const reader = jest.fn(() => refused
    ? Promise.reject(Object.assign(new Error('refused'), { code: 'thread_not_found' })) : Promise.resolve(current));
  const { result } = renderHook(() => useThreadStatus(reader, 'fixture', 'scope', 'generation'));
  await act(async () => { await result.current.read(); });
  refused = true;
  await act(async () => { await result.current.read(); });
  expect(result.current.refused).toBe(true);
  expect(result.current.current).toBeUndefined();
  expect(result.current.all?.events).toEqual([]);
});

test('foreground refreshes the active authored filter without a new timer', async () => {
  let callback: ((state: AppStateStatus) => void) | undefined;
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_name, handler) => {
    callback = handler;
    return { remove: jest.fn() };
  });
  try {
    const reader = jest.fn(async (_id, filter) => filter ? decisions : current);
    const { result } = renderHook(() => useThreadStatus(reader, 'fixture', 'scope', 'generation'));
    await act(async () => { await result.current.read(true); });
    const before = reader.mock.calls.length;
    await act(async () => { callback?.('background'); callback?.('active'); });
    expect(reader.mock.calls.slice(before)).toEqual([['fixture', true, undefined]]);
  } finally { spy.mockRestore(); }
});

test('milestone history reads one page on open, one on More and revalidates only that loaded window', async () => {
  const pages = reviewPages.map((page: any) => ({ ...page, type: 'thread_ledger.timeline.ok' }));
  const reader = jest.fn(async (_id, cursor) => pages[cursor ? pages.findIndex((page: any) => JSON.stringify(page.next_key) === JSON.stringify(cursor)) + 1 : 0]);
  const { result, rerender } = renderHook(({ refresh }: { refresh: number }) => useThreadMilestones(reader, 'fixture', 'scope', refresh), { initialProps: { refresh: 0 } });
  await act(async () => { await Promise.resolve(); });
  expect(reader).toHaveBeenCalledTimes(1);
  await act(async () => result.current.read(result.current.next!));
  expect(reader).toHaveBeenCalledTimes(2);
  expect(result.current.entries).toHaveLength(2);
  await act(async () => rerender({ refresh: 1 }));
  expect(reader).toHaveBeenCalledTimes(4);
  expect(result.current.entries).toHaveLength(2);
});

test('panel return position captures tap-time visible row and offset, with numeric fallback after loss', () => {
  const { result } = renderHook(() => useStatusPanelPosition());
  const scrollTo = jest.fn();
  (result.current.scrollRef as any).current = { scrollTo };
  const layout = (key: string, y: number, height: number) => result.current.layout(key)({ nativeEvent: { layout: { x: 0, y, width: 300, height } } } as any);
  const scroll = (y: number) => result.current.onScroll({ nativeEvent: { contentOffset: { x: 0, y } } } as any);
  act(() => { layout('first', 0, 90); layout('target', 90, 150); scroll(100); });
  const place = result.current.capture();
  expect(place).toEqual({ row: 'target', offset: 100, delta: 10 });
  act(() => { scroll(250); layout('target', 130, 150); result.current.restore(place); });
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 140, animated: false });
  act(() => { result.current.retain(['first']); result.current.restore(place); });
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 100, animated: false });
});

test('exact jump waits for native visibility and a positioning failure does not approximate an offset', async () => {
  jest.useFakeTimers();
  try {
    const row = { id: 'exact-row' } as any;
    const source: StatusSource = { happened_at: '2026-01-01T00:00:00Z', subject_id: 'input', subject_kind: 'operator_message', subject_stream: 'fixture' };
    const map = new Map([[sourceIdentity(source), row.id]]);
    const scrollToIndex = jest.fn(), scrollToOffset = jest.fn(), setAtBottom = jest.fn();
    const ref = { current: { scrollToIndex, scrollToOffset } } as any;
    const navigator = { current: null } as any;
    const nav = { navigator, scope: {}, records: [] };
    const { result } = renderHook(() => useThreadSourceNavigation(nav, map, [row], ref, setAtBottom));
    act(() => result.current.onOffset(120, false));
    let jump!: Promise<boolean>;
    act(() => { jump = navigator.current.jump(source); jest.advanceTimersByTime(30); });
    expect(scrollToIndex).toHaveBeenCalledWith({ index: 0, animated: false, viewPosition: 0.5 });
    expect(result.current.highlighted).toBeUndefined();
    await act(async () => {
      expect(result.current.onIndexFailure()).toBe(true);
      expect(await jump).toBe(false);
    });
    expect(scrollToOffset).not.toHaveBeenCalled();
    act(() => navigator.current.restore());
    expect(scrollToOffset).toHaveBeenLastCalledWith({ offset: 120, animated: false });
    act(() => { jump = navigator.current.jump(source); jest.advanceTimersByTime(30); });
    await act(async () => {
      result.current.onViewable({ viewableItems: [{ item: row, index: 0, isViewable: true, key: row.id }] });
      expect(await jump).toBe(true);
    });
    expect(result.current.highlighted).toBe(row.id);
  } finally { jest.useRealTimers(); }
});

test('milestone initial refusal exposes retry and a successful empty page completes coverage', async () => {
  const read = jest.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ type: 'thread_ledger.timeline.ok', entries: [], next_key: null });
  const { result } = renderHook(() => useThreadMilestones(read, 'fixture', 'scope', 0));
  await act(async () => { await Promise.resolve(); });
  expect(result.current.failed).toBe(true);
  await act(async () => result.current.read());
  expect(result.current.failed).toBeUndefined();
  expect(result.current.next).toBeNull();
});

test('milestone refresh retires a slow older page and removes the stale visible window', async () => {
  const oldPage = deferred<typeof reviewPages[1]>();
  const fresh = deferred<typeof reviewPages[0]>();
  let refreshing = false;
  const reader = jest.fn((_id, cursor) => cursor ? oldPage.promise : refreshing ? fresh.promise : Promise.resolve(reviewPages[0]));
  const { result, rerender } = renderHook(({ refresh }: { refresh: number }) => useThreadMilestones(reader, 'fixture', 'scope', refresh), { initialProps: { refresh: 0 } });
  await act(async () => {});
  expect(result.current.entries).toHaveLength(1);
  await act(async () => result.current.read(result.current.next!));
  refreshing = true;
  await act(async () => rerender({ refresh: 1 }));
  expect(result.current.entries).toHaveLength(0);
  expect(reader.mock.calls.filter(([, cursor]) => !cursor)).toHaveLength(2);
  await act(async () => fresh.resolve({ ...reviewPages[0], entries: [], next_key: null }));
  await act(async () => oldPage.resolve(reviewPages[1]));
  expect(result.current.entries).toHaveLength(0);
  expect(result.current.next).toBeNull();
});

test('context refresh withdraws earlier questions and reviews and cannot land a late tap', async () => {
  const { useThreadStatusContext } = require('../src/components/threads/useThreadStatusContext');
  const scope = {};
  const question = { threadId: 'fixture', design: 'fixture-revision', questionId: 'q-fixture', notificationId: 'notice-fixture', title: 'Exact question' };
  const show = { thread_id: 'fixture', canonical_thread_id: 'fixture', merged_into: null, state: 'open', waiting_for_operator: [question.questionId] };
  const entries = reviewPages.flatMap((page: any) => page.entries);
  const approved = entries.find((row: any) => row.milestone?.kind === 'design_result');
  const delayed = deferred<typeof question[]>();
  let calls = 0;
  const reader = {
    questions: jest.fn(() => ++calls === 1 ? Promise.resolve([question]) : calls === 2 ? delayed.promise : Promise.resolve([])),
    catalog: jest.fn().mockResolvedValueOnce([{ projectId: 'fixture', revisionId: approved.milestone.revision_id }]).mockResolvedValue([]),
  };
  const { result, rerender } = renderHook(({ refresh }: { refresh: number }) => useThreadStatusContext(reader, show, scope, entries, refresh, async () => show, jest.fn()), { initialProps: { refresh: 0 } });
  await act(async () => {});
  expect(reader.questions).toHaveBeenCalledWith('fixture');
  expect(result.current.questions).toEqual([question]);
  expect(result.current.reviews).toHaveLength(1);
  let tap!: Promise<unknown>;
  await act(async () => { tap = result.current.openQuestion(question); });
  await act(async () => rerender({ refresh: 1 }));
  expect(result.current.questions).toEqual([]);
  expect(result.current.reviews).toEqual([]);
  await act(async () => delayed.resolve([question]));
  expect(await tap).toBeNull();
  expect(result.current.questions).toEqual([]);
});
