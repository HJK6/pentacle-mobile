import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ThreadFixtureBrowser, type FixtureThreadReader } from '../src/components/threads/ThreadFixtureBrowser';
import type { ThreadView } from '../src/components/threads/ThreadBrowser';

jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(), getItemAsync: jest.fn().mockResolvedValue(null), setItemAsync: jest.fn(),
}));

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, left: 0, right: 0, bottom: 34 }) }));
const thread = (id: string): ThreadView => ({ id, title: id, lane: null, mark: 'M2 10c2.5-6 4.5-6 6 0s3.5 6 6 0', color: '#baa0ff', lightColor: '#960ee7', preview: '', activity: '', activityOrder: 1, messages: [] });
const threads = [thread('thread-a'), thread('thread-b')];
const overviews = threads.map(({ id }) => ({ thread_id: id, title: id, state: 'open', canonical_thread_id: id, merged_into: null, filing: { home_lane: null, color_key: 'gray' } }));
const show = (id: string) => ({ type: 'thread_ledger.thread.show.ok', thread_id: id, title: id, state: 'open', canonical_thread_id: id, merged_into: null, filing: { home_lane: 'lane-fixture', color_key: 'gray' } });
const page = (id: string, withRow = true) => {
  const stamp = '2026-01-01T00:00:00Z';
  const row = { happened_at: stamp, subject_id: id, subject_kind: 'direct_message', subject_stream: 'fixture:source', entry_kind: 'direct_message', author: '', opening_words: id, detail: '', source_missing: false, pointer: {}, full_text: true, text: `history ${id}` };
  return { type: 'thread_ledger.timeline.ok', paused: false, reached: {}, text: '', entries: withRow ? [row] : [], next_key: withRow ? [stamp, id, 'direct_message', 'fixture:source'] : null };
};
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; };

test('switching selected threads discards a late show and displays only the new thread history', async () => {
  const first = deferred<unknown>();
  const reader: FixtureThreadReader = { show: jest.fn((id) => id === 'thread-a' ? first.promise : Promise.resolve(show(id))), timeline: jest.fn(async (id) => page(id)) };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  fireEvent.press(screen.getByLabelText('Back to threads'));
  fireEvent.press(screen.getByLabelText('Open thread-b'));
  await waitFor(() => expect(screen.getByText('history thread-b')).toBeTruthy());
  await act(async () => { first.resolve(show('thread-a')); await Promise.resolve(); });
  expect(screen.queryByText('history thread-a')).toBeNull();
  expect(reader.timeline).toHaveBeenCalledTimes(1);
  expect(screen.getByText('LANE UNAVAILABLE')).toBeTruthy();
});

test('pagination uses the selected thread and last cursor, with one in-flight request', async () => {
  const earlier = deferred<unknown>();
  const reader: FixtureThreadReader = { show: jest.fn(async (id) => show(id)), timeline: jest.fn((id, cursor) => cursor ? earlier.promise : Promise.resolve(page(id))) };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await waitFor(() => expect(screen.getByText('history thread-a')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('Load earlier messages'));
  fireEvent.press(screen.getByLabelText('Loading earlier messages'));
  expect(reader.timeline).toHaveBeenCalledTimes(2);
  expect(reader.timeline).toHaveBeenLastCalledWith('thread-a', page('thread-a').next_key);
  await act(async () => { earlier.resolve(page('empty', false)); await Promise.resolve(); });
  await waitFor(() => expect(screen.queryByLabelText('Load earlier messages')).toBeNull());
});


test('changing fixture sources hides the previous source history immediately', async () => {
  const reader: FixtureThreadReader = { show: jest.fn(async (id) => show(id)), timeline: jest.fn(async (id) => page(id)) };
  const replacement: FixtureThreadReader = { show: jest.fn(async (id) => show(id)), timeline: jest.fn(async (id) => page(id)) };
  const view = render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await waitFor(() => expect(screen.getByText('history thread-a')).toBeTruthy());
  view.rerender(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={replacement} />);
  expect(screen.queryByText('history thread-a')).toBeNull();
});

test('merged context retains the selected thread and does not fetch the canonical destination', async () => {
  const reader: FixtureThreadReader = {
    show: jest.fn(async () => ({ ...show('thread-a'), canonical_thread_id: 'thread-b', merged_into: 'thread-b' })),
    timeline: jest.fn(async (id) => page(id)),
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await waitFor(() => expect(screen.getByText('history thread-a')).toBeTruthy());
  expect(reader.timeline).toHaveBeenCalledWith('thread-a');
  expect(reader.timeline).not.toHaveBeenCalledWith('thread-b');
  expect(screen.getByLabelText('Message input').props.editable).toBe(false);
});


test('minimal unregistered show keeps the original draft, shows unavailable, and never redirects', async () => {
  const reader: FixtureThreadReader = { show: jest.fn(async () => ({ type: 'thread_ledger.thread.show.ok', thread_id: 'thread-a', state: 'unregistered' })), timeline: jest.fn() };
  const onReadFailure = jest.fn();
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} drafts={{ 'thread-a': 'Unsent draft' }} onDraftChange={jest.fn()} onReadFailure={onReadFailure} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await waitFor(() => expect(screen.getByText('Thread unavailable')).toBeTruthy());
  expect(screen.getByLabelText('Message input').props.value).toBe('Unsent draft');
  expect(reader.timeline).not.toHaveBeenCalled();
  expect(onReadFailure).toHaveBeenCalledWith('thread-a');
});

test('filing uses current authorized lane titles and does not expose stale identifiers', async () => {
  const reader: FixtureThreadReader = { show: jest.fn(async (id) => show(id)), timeline: jest.fn(async (id) => page(id)) };
  const inventory = { lanes: [{ lane_id: 'lane-fixture', title: 'Projects' }] };
  const view = render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} laneInventory={inventory} laneInventoryCurrent />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await waitFor(() => expect(screen.getByText('PROJECTS')).toBeTruthy());
  view.rerender(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} laneInventory={inventory} laneInventoryCurrent={false} />);
  expect(screen.getByText('LANE UNAVAILABLE')).toBeTruthy();
  expect(screen.queryByText('LANE-FIXTURE')).toBeNull();
});

test('list rows distinguish absent filing from explicit no lane without leaking lane IDs', () => {
  const reader: FixtureThreadReader = { show: jest.fn(), timeline: jest.fn() };
  const views = [
    { ...overviews[0], filing: { home_lane: 'lane-fixture', color_key: 'gray' } },
    { ...overviews[1], filing: undefined },
  ];
  const inventory = { lanes: [{ lane_id: 'lane-fixture', title: 'Projects' }] };
  const view = render(<ThreadFixtureBrowser threads={threads} overviews={views} reader={reader} laneInventory={inventory} laneInventoryCurrent />);
  expect(screen.getByText('PROJECTS')).toBeTruthy();
  expect(screen.getByText('LANE UNAVAILABLE')).toBeTruthy();
  expect(screen.queryByText('NO LANE')).toBeNull();
  expect(screen.queryByText('LANE-FIXTURE')).toBeNull();
  view.rerender(<ThreadFixtureBrowser threads={threads} overviews={views} reader={reader} laneInventory={inventory} laneInventoryCurrent={false} />);
  expect(screen.queryByText('PROJECTS')).toBeNull();
  expect(screen.getByText('LANE UNAVAILABLE')).toBeTruthy();
});

test('refresh rereads the selected thread and clears stale history when show becomes unavailable', async () => {
  jest.useFakeTimers();
  let unavailable = false;
  const reader: FixtureThreadReader = {
    show: jest.fn(async (id) => unavailable ? { type: 'thread_ledger.thread.show.ok', thread_id: id, state: 'unregistered' } : show(id)),
    timeline: jest.fn(async (id) => page(id)),
  };
  const onDraftChange = jest.fn();
  const view = render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} drafts={{ 'thread-a': 'Private draft' }} onDraftChange={onDraftChange} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await waitFor(() => expect(screen.getByText('history thread-a')).toBeTruthy());
  unavailable = true;
  await act(async () => { jest.advanceTimersByTime(15_000); await Promise.resolve(); await Promise.resolve(); });
  expect(screen.getByText('Thread unavailable')).toBeTruthy();
  expect(screen.queryByText('history thread-a')).toBeNull();
  expect(screen.getByLabelText('Message input').props.value).toBe('Private draft');
  view.unmount(); jest.useRealTimers();
});

test('an existing thread link opens the original ID and never selects a merged destination', async () => {
  const reader: FixtureThreadReader = { show: jest.fn(async () => ({ ...show('thread-a'), canonical_thread_id: 'thread-b', merged_into: 'thread-b' })), timeline: jest.fn(async (id) => page(id)) };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} initialThreadId="thread-a" />);
  await waitFor(() => expect(screen.getByText('history thread-a')).toBeTruthy());
  expect(reader.show).toHaveBeenCalledWith('thread-a');
  expect(reader.timeline).not.toHaveBeenCalledWith('thread-b');
});
