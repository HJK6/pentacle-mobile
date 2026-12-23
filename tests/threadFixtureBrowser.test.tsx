import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { ThreadFixtureBrowser, type FixtureThreadReader } from '../src/components/threads/ThreadFixtureBrowser';
import type { ThreadView } from '../src/components/threads/ThreadBrowser';
import { threadOverviewViews } from '../src/services/threadViewModels';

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
  const project = (current: boolean) => threadOverviewViews(views, inventory, current, () => ({ color: 'gray', lightColor: 'gray' }));
  const view = render(<ThreadFixtureBrowser threads={project(true)} overviews={views} reader={reader} laneInventory={inventory} laneInventoryCurrent />);
  expect(screen.getByText('Projects')).toBeTruthy();
  expect(screen.getByText('Lane unavailable')).toBeTruthy();
  expect(screen.queryByText('No lane')).toBeNull();
  expect(screen.queryByText('LANE-FIXTURE')).toBeNull();
  view.rerender(<ThreadFixtureBrowser threads={project(false)} overviews={views} reader={reader} laneInventory={inventory} laneInventoryCurrent={false} />);
  expect(screen.queryByText('Projects')).toBeNull();
  expect(screen.getAllByText('Lane unavailable')).toHaveLength(2);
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


const statusFixture = require('./fixtures/thread-status/status-current.json');
const statusPage = (text: string) => ({
  ...statusFixture,
  current: { ...statusFixture.current, objective: { ...statusFixture.current.objective, text } },
});

test('optional status denial preserves the actual ledger conversation and a retry succeeds', async () => {
  const reader: FixtureThreadReader = {
    show: jest.fn(async (id) => show(id)), timeline: jest.fn(async (id) => page(id)),
    status: jest.fn().mockRejectedValueOnce(new Error('Status unavailable')).mockResolvedValue(statusPage('Current objective')),
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} drafts={{ 'thread-a': 'Retained draft' }} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await screen.findByText('history thread-a');
  // Opening with an unsupported daemon still leaves the selected conversation available.
  expect(screen.getByLabelText('Message input').props.value).toBe('Retained draft');
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  expect(await screen.findByText('Current objective')).toBeTruthy();
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  expect(screen.getByText('history thread-a')).toBeTruthy();
  expect(screen.getByLabelText('Message input').props.value).toBe('Retained draft');
});

test('late status replies from selection or account change never reappear in another thread', async () => {
  const old = deferred<any>();
  const reader: FixtureThreadReader = {
    show: jest.fn(async (id) => show(id)), timeline: jest.fn(async (id) => page(id)),
    status: jest.fn((id) => id === 'thread-a' ? old.promise : Promise.resolve(statusPage('New thread objective'))),
  };
  const view = render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} refreshKey="account-1" />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await screen.findByText('history thread-a');
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  expect(reader.status).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByLabelText('Back to conversation'));
  fireEvent.press(screen.getByLabelText('Back to threads'));
  fireEvent.press(screen.getByLabelText('Open thread-b'));
  await screen.findByText('history thread-b');
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  expect(await screen.findByText('New thread objective')).toBeTruthy();
  await act(async () => old.resolve(statusPage('Old private objective')));
  expect(screen.queryByText('Old private objective')).toBeNull();
  const replacement = { ...reader, status: jest.fn(async () => statusPage('Replacement objective')) };
  view.rerender(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={replacement} refreshKey="account-2" />);
  expect(screen.queryByText('New thread objective')).toBeNull();
});

test('waiting remains independently visible without the exact notification', async () => {
  const link = { threadId: 'thread-a', questionId: 'q-one', notificationId: 'notification-one', title: 'Approve fixture' };
  const reader: FixtureThreadReader = {
    show: jest.fn(async id => ({ ...show(id), waiting_for_operator: ['q-one'] })),
    timeline: jest.fn(async id => page(id)),
    status: jest.fn(async () => statusFixture),
    questions: jest.fn(async () => [link]),
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={[{ ...overviews[0], waiting: true }, overviews[1]]} reader={reader} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await screen.findByText('history thread-a');
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  await waitFor(() => expect(reader.questions).toHaveBeenCalledWith('thread-a'));
  expect(screen.queryByTestId('question-fab')).toBeNull();
  expect(screen.queryByTestId('questions-overlay')).toBeNull();
  expect(screen.getByTestId('thread-status-attention')).toBeTruthy();
  expect(screen.queryByText('Needs you')).toBeNull();
  expect(screen.queryByLabelText('Approve fixture')).toBeNull();
});

test.each([false, true])('refused source rechecks contextual access and withdraws the actual lost scope (%s)', async revoke => {
  let allowed = true;
  const reader: FixtureThreadReader = {
    show: jest.fn(async id => allowed ? show(id) : ({ type: 'thread_ledger.thread.show.ok', thread_id: id, state: 'unregistered' })),
    timeline: jest.fn(async id => page(id)),
    status: jest.fn(async () => statusFixture),
    anchor: jest.fn(async () => { allowed = !revoke; return null; }),
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} drafts={{ 'thread-a': 'Private draft' }} onDraftChange={jest.fn()} sendEnabled />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await screen.findByText('history thread-a');
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  fireEvent.press(await screen.findByLabelText('Objective source'));
  expect(reader.anchor).toHaveBeenCalledTimes(1);
  if (revoke) {
    expect(await screen.findByText('Thread unavailable')).toBeTruthy();
    expect(screen.queryByText('history thread-a')).toBeNull();
    expect(screen.queryByDisplayValue('Private draft')).toBeNull();
    expect(screen.queryByTestId('thread-status-chip')).toBeNull();
  } else {
    expect(await screen.findByText('Source unavailable')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Back to Status'));
    fireEvent.press(screen.getByTestId('thread-status-chip'));
    expect(screen.getByLabelText('Message input').props.value).toBe('Private draft');
  }
  expect(reader.show).toHaveBeenCalledTimes(2);
});

test('event log keeps partial coverage and retries independent history even with a complete authored page', async () => {
  const complete = { ...statusFixture, next_before: null };
  const eventPage = { ...page('thread-a', false), entries: [], next_key: null } as any;
  const milestones = jest.fn().mockRejectedValueOnce(new Error('timed out')).mockResolvedValue(eventPage);
  const reader: FixtureThreadReader = { show: jest.fn(async id => show(id)), timeline: jest.fn(async id => page(id)),
    status: jest.fn(async () => complete), milestones };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await screen.findByText('history thread-a');
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  expect(await screen.findByText('Thread activity unavailable')).toBeTruthy();
  expect(screen.getByText('Partial history')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Retry thread activity')); await Promise.resolve(); });
  expect(milestones).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(screen.queryByText('Thread activity unavailable')).toBeNull());
  expect(screen.queryByText('Partial history')).toBeNull();
  expect(milestones).toHaveBeenCalledTimes(2);
});

test('authored and exact lifecycle changes appear once, grouped by day and in approved section order', async () => {
  const operations = ['parked', 'finished', 'merge_undo_open', 'merge_undo_finished', 'reopened'];
  const entries = operations.map((detail, index) => ({
    ...page('thread-a').entries[0], subject_kind: 'thread_event', entry_kind: 'thread_event', subject_stream: '',
    subject_id: String(index + 1), happened_at: `2026-12-2${index < 2 ? '3' : '2'}T0${5 - index}:00:00Z`, detail,
    pointer: { thread_id: 'thread-a', sequence: index + 1 }, opening_words: '', full_text: false,
  }));
  const retained = { type: 'thread_ledger.timeline.ok' as const, entries, next_key: null };
  const reader: FixtureThreadReader = {
    show: jest.fn(async id => ({ ...show(id), waiting_for_operator: ['q-one'] })), timeline: jest.fn(async id => page(id)),
    status: jest.fn(async () => statusFixture), milestones: jest.fn(async () => retained),
    questions: jest.fn(async () => [{ threadId:'thread-a', questionId: 'q-one', notificationId: 'notice-one', title: 'Exact question' }]),
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={[{ ...overviews[0], waiting: true }, overviews[1]]} reader={reader} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await screen.findByText('history thread-a');
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  await screen.findAllByText(statusFixture.current.progress.result);
  expect(screen.getByTestId('thread-status-attention')).toBeTruthy();
  expect(screen.queryByText('Needs you')).toBeNull();
  const body = screen.getByTestId('thread-status-scroll').findAllByType(require('react-native').Text).flatMap(node => typeof node.props.children === 'string' ? [node.props.children] : []).join('\n');
  const ordered = [statusFixture.current.objective.text, statusFixture.current.progress.result, 'Success criteria', 'Event log'];
  for (let index = 1; index < ordered.length; index += 1) expect(body.indexOf(ordered[index])).toBeGreaterThan(body.indexOf(ordered[index - 1]));
  expect(await screen.findAllByText(/Thread parked/)).toHaveLength(1);
  expect(screen.getAllByText(/Thread finished/)).toHaveLength(2);
  expect(screen.getAllByText(/Thread reopened/)).toHaveLength(2);
  const day = (date: string) => new Date(date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric',
    ...(new Date(date).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  expect(screen.getAllByText(day(entries[0].happened_at))).toHaveLength(1);
  expect(screen.getAllByText(day(entries[2].happened_at))).toHaveLength(1);
});

test('paired review across pages opens exact retained design from the log row and hides it on image loss', async () => {
  const pages = require('./fixtures/thread-status/review-pages.json').opted_in;
  const result = pages.flatMap((page: any) => page.entries).find((row: any) => row.milestone?.kind === 'design_result');
  const review = pages.flatMap((page: any) => page.entries).find((row: any) => row.milestone?.kind === 'design_review');
  const link = { questionId: 'q-review', projectId: 'fixture', revisionId: result.milestone.revision_id, happenedAt: result.happened_at, title: review.opening_words };
  const retained = { title: 'Exact retained board', screens: [{ id: 'overview', title: 'Retained screen', uri: `https://fixture.example/design-media/fixture/${link.revisionId}/design-preview/review/overview`, aspect: 0.5 }] };
  const first = { type: 'thread_ledger.timeline.ok' as const, entries: [result], next_key: [result.happened_at, result.subject_id, result.subject_kind, result.subject_stream] };
  const second = { type: 'thread_ledger.timeline.ok' as const, entries: [review], next_key: null };
  const reader: FixtureThreadReader = {
    show: jest.fn(async id => show(id)), timeline: jest.fn(async id => page(id)),
    status: jest.fn(async () => statusFixture), milestones: jest.fn(async (_id, cursor) => cursor ? second : first) as any,
    catalog: jest.fn(async () => [{ projectId: link.projectId, revisionId: link.revisionId }]),
    review: jest.fn(async () => retained),
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await screen.findByText('history thread-a');
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  fireEvent.press(screen.getByLabelText('Decisions'));
  expect(await screen.findByText(/Design accepted/)).toBeTruthy();
  expect(screen.queryByLabelText(/^View approved design:/)).toBeNull();
  fireEvent.press(screen.getByLabelText('More thread activity'));
  await screen.findByLabelText(/^View approved design:/);
  const date = (value: string) => new Date(value).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric',
    ...(new Date(value).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  expect(screen.getByText(date(result.happened_at))).toBeTruthy();
  for (const decision of statusFixture.current.decisions) {
    expect(screen.getAllByText(date(decision.saved_at)).length).toBeGreaterThan(0);
  }
  fireEvent.press(await screen.findByLabelText(/^View approved design:/));
  expect(reader.review).toHaveBeenCalledTimes(1);
  expect(reader.review).toHaveBeenCalledWith('thread-a', link, expect.any(Function));
  const image = await screen.findByLabelText('Retained screen', { includeHiddenElements: true });
  fireEvent(image, 'load');
  expect(await screen.findByText(retained.title)).toBeTruthy();
  fireEvent(image, 'error', { nativeEvent: {} });
  expect(await screen.findByText('Source unavailable')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Back to Status'));
  expect(screen.getByText(/Design accepted/)).toBeTruthy();
  expect(screen.queryByLabelText(/^View approved design:/)).toBeNull();
  expect(reader.catalog).toHaveBeenCalledTimes(1);
});

test('status refusal rechecks selected thread authority and clears visible and hidden content', async () => {
  let revoked = false;
  const denied = Object.assign(new Error('Thread request unavailable'), { code: 'thread_ledger_unauthorized' });
  const reader: FixtureThreadReader = {
    show: jest.fn(async id => { if (revoked) throw denied; return show(id); }),
    timeline: jest.fn(async id => page(id)),
    status: jest.fn(async () => { if (revoked) throw denied; return statusFixture; }),
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} drafts={{ 'thread-a': 'Private draft' }} onDraftChange={jest.fn()} sendEnabled />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await screen.findByText('history thread-a');
  await screen.findAllByText(statusFixture.current.objective.text, { includeHiddenElements: true });
  revoked = true;
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  await screen.findByText('Thread unavailable');
  const hiddenHistory = screen.queryByText('history thread-a', { includeHiddenElements: true });
  const hiddenDraft = screen.queryByDisplayValue('Private draft', { includeHiddenElements: true });
  expect(reader.show).toHaveBeenCalledTimes(2);
  expect(hiddenHistory).toBeNull();
  expect(hiddenDraft).toBeNull();
});

test('a fresh all-events fold removing a decision source clears the hidden decisions filter', async () => {
  let revoked = false;
  const decisions = require('./fixtures/thread-status/status-decisions.json');
  const missing = decisions.events[0];
  const visible = (value: any) => revoked ? {
    ...value,
    current: { ...value.current, decisions: value.current.decisions.filter((row: any) => row.sequence !== missing.sequence) },
    events: value.events.filter((row: any) => row.sequence !== missing.sequence),
    freshness: { ...value.freshness, operator_messages_since_save: null },
  } : value;
  const sourcePage = page('thread-a');
  const exact = { ...sourcePage.entries[0], ...missing.source };
  const reader: FixtureThreadReader = {
    show: jest.fn(async id => show(id)), timeline: jest.fn(async () => ({ ...sourcePage, entries: [exact],
      next_key: [exact.happened_at, exact.subject_id, exact.subject_kind, exact.subject_stream] })),
    status: jest.fn(async (_id, filter) => visible(filter ? decisions : statusFixture)),
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await screen.findByText('history thread-a');
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  await screen.findByText(missing.choice);
  fireEvent.press(screen.getByLabelText('Decisions'));
  await screen.findByText(missing.choice);
  expect(screen.getByText('Decision ⌄', { includeHiddenElements: true })).toBeTruthy();
  revoked = true;
  fireEvent.press(screen.getByLabelText('All events'));
  await screen.findByText(/Message count unknown/);
  const hidden = screen.queryAllByText(missing.choice, { includeHiddenElements: true });
  expect(hidden).toHaveLength(0);
  expect(screen.queryByText('Decision ⌄', { includeHiddenElements: true })).toBeNull();
  fireEvent.press(screen.getByLabelText('Decisions'));
  await waitFor(() => expect(reader.status).toHaveBeenCalledWith('thread-a', true, undefined));
  expect(screen.queryByText(missing.choice, { includeHiddenElements: true })).toBeNull();
});

test('design tap actual scope loss unmounts the hidden event log and transcript', async () => {
  let revoked = false;
  const denied = Object.assign(new Error('Thread request unavailable'), { code: 'thread_ledger_unauthorized' });
  const rows = require('./fixtures/thread-status/review-pages.json').opted_in.flatMap((p: any) => p.entries);
  const result = rows.find((r: any) => r.milestone?.kind === 'design_result');
  const review = rows.find((r: any) => r.milestone?.kind === 'design_review');
  const reader: FixtureThreadReader = {
    show: jest.fn(async id => { if (revoked) throw denied; return show(id); }),
    timeline: jest.fn(async id => page(id)),
    status: jest.fn(async () => statusFixture),
    milestones: jest.fn(async () => ({ type: 'thread_ledger.timeline.ok' as const, entries: [result, review], next_key: null })),
    catalog: jest.fn(async () => [{ projectId: 'fixture', revisionId: result.milestone.revision_id }]),
    review: jest.fn(async () => { revoked = true; return null; }),
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} drafts={{ 'thread-a': 'Private draft' }} onDraftChange={jest.fn()} sendEnabled />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await screen.findByText('history thread-a');
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  fireEvent.press(await screen.findByLabelText(/^View approved design:/));
  await screen.findByText('Thread unavailable');
  expect(screen.queryByText('history thread-a', { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByText(/Design accepted/, { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByText(statusFixture.current.objective.text, { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByDisplayValue('Private draft', { includeHiddenElements: true })).toBeNull();
});

test('typed status refusal with ordinary authority intact keeps Chat and offers Retry', async () => {
  const denied = Object.assign(new Error('Thread request unavailable'), { code: 'thread_ledger_unauthorized' });
  const reader: FixtureThreadReader = {
    show: jest.fn(async id => show(id)), timeline: jest.fn(async id => page(id)),
    status: jest.fn(async () => { throw denied; }),
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} drafts={{ 'thread-a': 'Retained draft' }} onDraftChange={jest.fn()} sendEnabled />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await screen.findByText('history thread-a');
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  await screen.findByText('Status unavailable');
  expect(screen.getByLabelText('Retry status')).toBeTruthy();
  await waitFor(() => expect(reader.show).toHaveBeenCalledTimes(1 + (reader.status as jest.Mock).mock.calls.length));
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  expect(screen.getByText('history thread-a')).toBeTruthy();
  expect(screen.getByDisplayValue('Retained draft')).toBeTruthy();
});

test('milestone refusal during Retry rechecks actual thread authority', async () => {
  let revoked = false;
  const denied = Object.assign(new Error('Thread request unavailable'), { code: 'thread_ledger_unauthorized' });
  const reader: FixtureThreadReader = {
    show: jest.fn(async id => { if (revoked) throw denied; return show(id); }),
    timeline: jest.fn(async id => page(id)),
    status: jest.fn(async () => statusFixture),
    milestones: jest.fn(async () => { if (revoked) throw denied; throw new Error('Pentacle command timed out'); }),
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} drafts={{ 'thread-a': 'Private draft' }} onDraftChange={jest.fn()} sendEnabled />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await screen.findByText('history thread-a');
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  await screen.findByText('Thread activity unavailable');
  expect(screen.getByLabelText('Retry thread activity')).toBeTruthy();
  revoked = true;
  await act(async () => fireEvent.press(screen.getByLabelText('Retry thread activity')));
  expect(reader.milestones).toHaveBeenCalledTimes(2);
  await screen.findByText('Thread unavailable');
  const hiddenHistory = screen.queryByText('history thread-a', { includeHiddenElements: true });
  const hiddenObjective = screen.queryAllByText(statusFixture.current.objective.text, { includeHiddenElements: true });
  expect(reader.show).toHaveBeenCalledTimes(2);
  expect(hiddenHistory).toBeNull();
  expect(hiddenObjective).toHaveLength(0);
});

test('typed milestone refusal with ordinary authority intact preserves Chat and retry', async () => {
  const denied = Object.assign(new Error('Thread request unavailable'), { code: 'thread_ledger_unauthorized' });
  const reader: FixtureThreadReader = {
    show: jest.fn(async id => show(id)), timeline: jest.fn(async id => page(id)),
    status: jest.fn(async () => statusFixture),
    milestones: jest.fn(async () => { throw denied; }),
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} drafts={{ 'thread-a': 'Retained draft' }} onDraftChange={jest.fn()} sendEnabled />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await screen.findByText('history thread-a');
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  await screen.findByText('Thread activity unavailable');
  await waitFor(() => expect(reader.show).toHaveBeenCalledTimes(2));
  expect(screen.getByLabelText('Retry thread activity')).toBeTruthy();
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  expect(screen.getByText('history thread-a')).toBeTruthy();
  expect(screen.getByDisplayValue('Retained draft')).toBeTruthy();
});

test.each(['all-first', 'decisions-first'])('rapid filter switch back to All events completes its read (%s)', async order => {
  const retiredAll = deferred<typeof statusFixture>();
  const allResponse = deferred<typeof statusFixture>();
  const decisionsResponse = deferred<any>();
  const decisionsFixture = require('./fixtures/thread-status/status-decisions.json');
  let allReads = 0;
  const status = jest.fn((_id, filter) => {
    if (filter) return decisionsResponse.promise;
    if (++allReads === 1) return Promise.resolve(statusFixture);
    return allReads === 2 ? retiredAll.promise : allResponse.promise;
  });
  const reader: FixtureThreadReader = {
    show: jest.fn(async id => show(id)),
    timeline: jest.fn(async id => page(id)),
    status,
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} />);
  await act(async () => fireEvent.press(screen.getByLabelText('Open thread-a')));
  await screen.findByText('history thread-a', {}, { timeout: 10000 });
  await screen.findAllByText(statusFixture.current.objective.text, { includeHiddenElements: true }, { timeout: 10000 });
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  fireEvent.press(screen.getByLabelText('Decisions'));
  await waitFor(() => expect(status).toHaveBeenCalledTimes(3));
  fireEvent.press(screen.getByLabelText('All events'));
  if (order === 'all-first') {
    await act(async () => allResponse.resolve(statusFixture));
    await act(async () => decisionsResponse.resolve(decisionsFixture));
  } else {
    await act(async () => decisionsResponse.resolve(decisionsFixture));
    await act(async () => allResponse.resolve(statusFixture));
  }
  const staleFold = { ...statusFixture, current: { ...statusFixture.current,
    objective: { ...statusFixture.current.objective, text: 'Retired old fold' } } };
  await act(async () => retiredAll.resolve(staleFold));
  expect(screen.queryByText('Retired old fold', { includeHiddenElements: true })).toBeNull();
  expect(screen.getByLabelText('Decisions')).toBeTruthy();
  expect(screen.queryByLabelText('Loading events')).toBeNull();
  expect(within(screen.getByTestId('thread-status-scroll')).getAllByText(statusFixture.events[0].result).length).toBeGreaterThan(0);
  expect(screen.getByLabelText('More status events')).toBeTruthy();
  expect(status).toHaveBeenCalledTimes(4);
});

test.each(['retired-first', 'replacement-first'])('retired older page cannot own the next More request (%s)', async order => {
  const older = require('./fixtures/thread-status/status-log-page.json');
  const decisionsFixture = require('./fixtures/thread-status/status-decisions.json');
  const retired = deferred<typeof older>();
  const replacement = deferred<typeof older>();
  const decisionsResponse = deferred<typeof decisionsFixture>();
  const freshAll = deferred<typeof statusFixture>();
  let allReads = 0;
  let olderReads = 0;
  const status = jest.fn((_id, filter, before) => {
    if (before !== undefined) return ++olderReads === 1 ? retired.promise : replacement.promise;
    if (filter) return decisionsResponse.promise;
    return ++allReads <= 2 ? Promise.resolve(statusFixture) : freshAll.promise;
  });
  const reader: FixtureThreadReader = {
    show: jest.fn(async id => show(id)), timeline: jest.fn(async id => page(id)), status,
  };
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} />);
  await act(async () => fireEvent.press(screen.getByLabelText('Open thread-a')));
  await screen.findByText('history thread-a');
  await screen.findAllByText(statusFixture.current.objective.text, { includeHiddenElements: true });
  fireEvent.press(screen.getByTestId('thread-status-chip'));
  await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  fireEvent.press(screen.getByLabelText('More status events'));
  await waitFor(() => expect(olderReads).toBe(1));
  fireEvent.press(screen.getByLabelText('Decisions'));
  await waitFor(() => expect(status).toHaveBeenCalledTimes(4));
  fireEvent.press(screen.getByLabelText('All events'));
  await waitFor(() => expect(status).toHaveBeenCalledTimes(5));
  await act(async () => freshAll.resolve(statusFixture));
  await act(async () => decisionsResponse.resolve(decisionsFixture));
  fireEvent.press(await screen.findByLabelText('More status events'));
  await waitFor(() => expect(olderReads).toBe(2));
  const stale = { ...older, events: older.events.map((event: any) => ({ ...event, text: 'Retired wrong older event' })) };
  if (order === 'retired-first') {
    await act(async () => retired.resolve(stale));
    expect(screen.getByLabelText('More status events')).toBeTruthy();
    await act(async () => replacement.resolve(older));
  } else {
    await act(async () => replacement.resolve(older));
    await act(async () => retired.resolve(stale));
  }
  expect(screen.queryByLabelText('Loading events')).toBeNull();
  expect(screen.queryByText('Retired wrong older event', { includeHiddenElements: true })).toBeNull();
  expect(within(screen.getByTestId(`thread-status-source-${older.events.at(-1).sequence}`)).getByText(older.events.at(-1).text)).toBeTruthy();
});

test('ordinary pending refresh retains projected attention and progress until new list facts arrive', () => {
  const reader: FixtureThreadReader = { show: jest.fn(), timeline: jest.fn() };
  const rows = [{ ...threads[0], preview: 'Current progress', waiting: true }, threads[1]];
  const overview = [{ ...overviews[0], waiting: true }, overviews[1]];
  const view = render(<ThreadFixtureBrowser threads={rows} overviews={overview} reader={reader} />);
  expect(screen.getByText('Current progress')).toBeTruthy();
  expect(screen.getByText('Needs you · 1')).toBeTruthy();
  view.rerender(<ThreadFixtureBrowser threads={rows} overviews={overview} reader={reader} listPending />);
  expect(screen.getByText('Current progress')).toBeTruthy();
  expect(screen.getByText('Needs you · 1')).toBeTruthy();
  view.rerender(<ThreadFixtureBrowser threads={[{ ...rows[0], preview: 'Fresh progress', waiting: false }, rows[1]]} overviews={[{ ...overview[0], waiting: false }, overview[1]]} reader={reader} />);
  expect(screen.getByText('Fresh progress')).toBeTruthy();
  expect(screen.queryByText('Current progress')).toBeNull();
  expect(screen.queryByText('Needs you · 1')).toBeNull();
});

describe('a thread read before', () => {
  const saved = (keep = jest.fn()) => ({ read: (id: string) => id === 'thread-a' ? { show: show(id) as any, page: page(id) as any } : null, keep });
  test('shows its saved page at once, unverified, while the live show never answers', async () => {
    const reader: FixtureThreadReader = { show: jest.fn(() => new Promise(() => undefined)), timeline: jest.fn(async (id) => page(id)) };
    render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} savedPages={saved()} />);
    fireEvent.press(screen.getByLabelText('Open thread-a'));
    expect(screen.getByText('history thread-a')).toBeTruthy();
    expect(screen.queryByLabelText('Opening thread')).toBeNull();
    // Paging and authority wait for the live show.
    expect(screen.queryByLabelText('Load earlier messages')).toBeNull();
    expect(reader.show).toHaveBeenCalledTimes(1);
  });
  test('opens offline from the saved page and reads nothing', async () => {
    const reader: FixtureThreadReader = { show: jest.fn(async (id) => show(id)), timeline: jest.fn(async (id) => page(id)) };
    render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} refreshKey={null} savedPages={saved()} />);
    fireEvent.press(screen.getByLabelText('Open thread-a'));
    expect(screen.getByText('history thread-a')).toBeTruthy();
    expect(reader.show).not.toHaveBeenCalled();
  });
  test('the live answer replaces it and is kept as the newest page', async () => {
    const keep = jest.fn();
    const live = { ...page('thread-a'), entries: [{ ...page('thread-a').entries[0], text: 'history live' }] };
    const reader: FixtureThreadReader = { show: jest.fn(async (id) => show(id)), timeline: jest.fn(async () => live) };
    render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} savedPages={saved(keep)} />);
    fireEvent.press(screen.getByLabelText('Open thread-a'));
    await waitFor(() => expect(screen.getByText('history live')).toBeTruthy());
    expect(keep).toHaveBeenCalledWith('thread-a', expect.objectContaining({ thread_id: 'thread-a' }), expect.objectContaining({ entries: live.entries }));
  });
});
