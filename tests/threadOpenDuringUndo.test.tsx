import React from 'react';
import { FlatList, Platform } from 'react-native';
import { router } from 'expo-router';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { ThreadFixtureBrowser } from '../src/components/threads/ThreadFixtureBrowser';
import type { ThreadView } from '../src/components/threads/ThreadBrowser';
import * as stream from '../src/services/pentacleStream';
import { timelineEntryKey, type ThreadTimelineEntry as Entry } from '../src/services/threadLedger';

jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(), getItemAsync: jest.fn().mockResolvedValue(null), setItemAsync: jest.fn(),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, left: 0, right: 0, bottom: 34 }) }));

const A = 'thr-' + 'a'.repeat(32);
const B = 'thr-' + 'b'.repeat(32);
const title = 'Fold the cards';
const draft = 'Leave two blank panels';
const threads: ThreadView[] = [{ id: B, title, lane: null, mark: 'M2 10L10 2', color: '#baa0ff',
  lightColor: '#960ee7', preview: '', activity: '', activityOrder: 1, messages: [] }];
const overview = { thread_id: B, title, state: 'open', canonical_thread_id: B, merged_into: null,
  filing: { home_lane: null, color_key: 'gray' } };
const overviews = [overview];

// B has a new message between undo and loss of A. The loss itself changes nothing on B.
const revisions = {
  merged: 'd4a6a37b2388635df7efada86a124e69f3581b3c8fe1bbcc5843a3b38f45a18b',
  replaced: '290b88be7142f5a5d64ac0b640dc6a97c714dd6e9da952e968ec6684c0f1888f',
  undone: 'e369f5c432ab8dd7390cb26530b8b6694b3afadd2f22d19a4d62080841322918',
  later: 'e91e3bde32caf83d9c016fdf7619acb60cf5b8ee6e1872b18f455315ff10039b',
};
type State = keyof typeof revisions | 'revoked';
const combined = (state: State) => state === 'merged' || state === 'replaced';
function detail(state: State) {
  return { ...overview, type: 'thread_ledger.thread.show.ok', revision: revisions[state === 'revoked' ? 'later' : state],
    lead: {stream_id: 'fixture:print', generation: '1'}, lead_qualifies: true, append_protocol: 'composite_v2',
    append_target: null, pending_protocol: 'composite_v2', waiting_for_operator: combined(state) ? ['q-ink'] : [] };
}

const stamp = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
function message(thread: string, minute: number, request: string, text: string, reply = false): Entry {
  const kind = reply ? 'publication' : 'operator_message';
  return { happened_at: stamp(minute), subject_id: kind + '-' + request, subject_kind: kind, entry_kind: kind,
    subject_stream: 'thread:' + thread, author: '', opening_words: text, detail: '', full_text: true, text,
    source_missing: false, request_id: request, pointer: reply ? {publication_key: request} : {route_id: request} };
}
const link = '/next/?thread=' + A;
const report = 'Ink report — sample dried evenly';
// The recorded report is a separate asset. Publish a short report with a live source link
// here so the actual transcript has both report text and a tap target to withdraw.
const fromA: Entry[] = [
  { happened_at: stamp(8), subject_id: 'q-ink', subject_kind: 'question', entry_kind: 'question',
    subject_stream: '', author: '', opening_words: 'Which ink?', detail: '', source_missing: false,
    pointer: { question_id: 'q-ink' } },
  message(A, 7, 'a-2', 'Use indigo ink'),
  message(A, 6, 'a-1', '[' + report + '](' + link + ')', true),
  message(A, 5, 'a-1', 'Check the ink'),
];
const later = message(B, 70, 'b-3', 'Round the corners');
function history(long: boolean, state: State) {
  // The list initially mounts four rows. Put all four A rows there for the
  // link press, or below 52 newer rows for paging. Both end on a B cursor.
  const folds = Array.from({length: long ? 52 : 2}, (_, i) =>
    message(B, (long ? 60 : 4) - i, 'fold-' + i, 'Fold line ' + i));
  const ink = combined(state) ? fromA : [];
  return [...(state === 'later' || state === 'revoked' ? [later] : []),
    ...(long ? [...folds, ...ink] : [...ink, ...folds]), message(B, 1, 'b-1', 'Score first')];
}

const tick = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const input = () => screen.getByTestId('composer-input');
type Row = { text: string; ledgerKey: unknown; threadSourcePointer: unknown };
// Inspect every row the list can mount, including links and sources outside the viewport.
function rows(): Row[] {
  const list = screen.UNSAFE_queryAllByType(FlatList).find(item => item.props.testID === 'transcript-list');
  return list?.props.data ?? [];
}
function transcript() {
  return rows().map(({text, ledgerKey, threadSourcePointer}) => [text, ledgerKey, threadSourcePointer]);
}
function expected(entries: Entry[]) {
  return entries.map(row => [row.text ?? row.opening_words, timelineEntryKey(row), row.pointer]);
}
function tracesOfA() {
  const foreign = /Which ink|indigo ink|Ink report|Check the ink|q-ink|thr-a{32}/;
  return {
    rows: rows().filter(row => foreign.test(JSON.stringify(row))),
    words: screen.queryAllByText(foreign).length,
    controls: screen.queryAllByLabelText(foreign).length,
    targets: screen.queryAllByTestId(foreign).length,
  };
}
const absent = { rows: [], words: 0, controls: 0, targets: 0 };

beforeEach(() => {
  jest.useFakeTimers({doNotFake: ['nextTick', 'setImmediate']});
  jest.clearAllMocks();
});
afterEach(() => {
  cleanup();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function openB(long = false, initial: State = 'replaced', onCommit?: () => void, moreBeyondWindow = false) {
  let state = initial;
  let lead = detail(initial).lead;
  const denied = jest.fn(), selected = jest.fn(), send = jest.fn(), shown = jest.fn();
  const listeners = new Set<(id: string) => void>();
  jest.spyOn(stream, 'subscribeChatDenial').mockImplementation(listener => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  });
  const show = jest.fn(async (id: string) => {
    if (id === B) return { ...detail(state), lead };
    if (id === A && state === 'revoked') throw Object.assign(new Error('Thread unavailable'), { code: 'thread_not_found' });
    throw new Error('Unexpected thread');
  });
  const timeline = jest.fn(async (id: string, after?: unknown) => {
    if (id !== B) throw new Error('Unexpected history');
    const all = history(long, state);
    const start = after ? all.findIndex(row => JSON.stringify(timelineEntryKey(row)) === JSON.stringify(after)) + 1 : 0;
    if (after && !start) throw new Error('Unexpected cursor');
    const entries = all.slice(start, start + 50);
    // The continuity case keeps another page beyond the two under observation.
    return { type: 'thread_ledger.timeline.ok', entries, has_more: start + entries.length < all.length || moreBeyondWindow,
      next_key: entries.length ? timelineEntryKey(entries[entries.length - 1]) : null };
  });
  const reader = { filtered: true, show, timeline, refreshOverview: jest.fn() };
  function Phone({ connection }: {connection: string | null}) {
    const [drafts, setDrafts] = React.useState<Record<string, string>>({});
    const browser = <ThreadFixtureBrowser threads={threads} overviews={overviews} reader={reader} refreshKey={connection}
      onSelection={selected} onShow={shown} onReadDenied={denied} drafts={drafts} onSend={send} sendEnabled
      onDraftChange={(id, value) => setDrafts(old => ({...old, [id]: value}))} />;
    return onCommit ? <React.Profiler id="history" onRender={onCommit}>{browser}</React.Profiler> : browser;
  }
  const view = render(<Phone connection="first" />);
  await act(async () => { fireEvent.press(screen.getByLabelText('Open ' + title)); });
  if (long) {
    expect(transcript()).toEqual(expected(history(true, 'undone').slice(0, 50)));
    expect(tracesOfA()).toEqual(absent);
    await act(async () => { fireEvent.press(screen.getByLabelText('Load earlier messages')); });
    expect(timeline).toHaveBeenLastCalledWith(B, timelineEntryKey(history(true, initial)[49]));
  } else {
    for (const text of ['Check the ink', 'Use indigo ink', 'Which ink?', report]) expect(screen.getByText(text)).toBeTruthy();
    // Exercise the real link handler. The router is a spy, so B stays selected.
    if (Platform.OS === 'ios') fireEvent(screen.getByText(report), 'linkPress', {nativeEvent: {href: link}});
    else fireEvent.press(screen.getByText(report));
    expect(router.push).toHaveBeenCalledWith(expect.objectContaining({params: {threadId: A}}));
  }
  expect(transcript()).toEqual(expected(history(long, initial)));
  fireEvent.changeText(input(), draft);
  expect(input().props.value).toBe(draft);

  function snapshot() {
    expect(selected.mock.calls).toEqual([[B]]);
    return {rows: transcript(), draft: input().props.value, foreign: tracesOfA()};
  }
  const clean = () => ({rows: expected(history(long, state)), draft, foreign: absent});
  return {
    reader, send, shown, snapshot, clean,
    assign(next: typeof lead) { lead = next; },
    change(next: State) { state = next; },
    connection: (connection: string | null) => act(async () => { view.rerender(<Phone connection={connection} />); }),
    // A refused in-flight thread RPC on this connection emits subscribeChatDenial.
    // No clock advance or implicit notification from changing the answers.
    deny(id: string) {
      act(() => { for (const listener of [...listeners]) listener(id); });
      expect(denied).toHaveBeenCalledWith(id);
    },
  };
}

test.each([[1, false], [2, true]] as const)('%i. undo clears A from the loaded window at the first check and at one minute', async (_, long) => {
  const b = await openB(long);
  b.change('undone');
  await tick(15_000);
  expect(b.reader.show).toHaveBeenCalledTimes(2);
  const first = b.snapshot();
  await tick(45_000);
  expect({at15: first, at60: b.snapshot()}).toEqual({at15: b.clean(), at60: b.clean()});
});

test('3. B is clean before A loses access and still accepts the draft afterwards', async () => {
  const b = await openB();
  b.change('undone');
  await tick(15_000);
  expect(b.snapshot()).toEqual(b.clean());
  b.change('later');
  await tick(15_000);
  expect(b.snapshot()).toEqual(b.clean());
  b.change('revoked');
  expect(detail('revoked')).toEqual(detail('later'));
  await tick(15_000);
  expect(b.snapshot()).toEqual(b.clean());
  await tick(15_000);
  expect(b.snapshot()).toEqual(b.clean());
  await act(async () => { fireEvent.press(screen.getByTestId('composer-send-button')); });
  expect(b.send.mock.calls.map(call => call.slice(0, 2))).toEqual([[B, draft]]);
});

test('3b. a denial of A reaches open B before its next check and immediately withdraws A', async () => {
  const b = await openB();
  // Undo and the later B message happened between checks. Only the refusal
  // of an outstanding request for A has reached the phone so far.
  b.change('later');
  b.change('revoked');
  b.deny(A);
  const immediate = tracesOfA();
  await tick(15_000);
  expect(b.snapshot()).toEqual(b.clean());
  expect(immediate).toEqual(absent);
});

test('3b. denial of A also retires any older rows left after B has seen its final revision', async () => {
  const b = await openB(true);
  b.change('later');
  await tick(15_000);
  expect(transcript()[0]).toEqual(expected([later])[0]);
  // A corrected refresh may have already withdrawn A. Do not require stale
  // content as a precondition. The short race above always starts with A.
  expect(detail('later')).toEqual(detail('revoked'));
  b.change('revoked');
  b.deny(A);
  const immediate = tracesOfA();
  await tick(45_000);
  expect(b.snapshot()).toEqual(b.clean());
  expect(immediate).toEqual(absent);
});

test('4. reconnect sees undo and loss of A together and restores the loaded B window', async () => {
  const b = await openB(true);
  await b.connection(null);
  const reads = b.reader.show.mock.calls.length;
  b.change('undone');
  await tick(15_000);
  b.change('revoked');
  await tick(15_000);
  expect(b.reader.show).toHaveBeenCalledTimes(reads);
  await b.connection('second');
  expect(b.reader.show).toHaveBeenCalledTimes(reads + 1);
  expect(b.snapshot()).toEqual(b.clean());
  await tick(60_000);
  expect(b.snapshot()).toEqual(b.clean());
});

test('5. a timeout after the changed answer cannot leave A on screen while B recovers', async () => {
  const b = await openB();
  b.change('undone');
  b.reader.timeline.mockRejectedValueOnce(new Error('Pentacle command timed out'));
  await tick(15_000);
  expect(b.reader.timeline).toHaveBeenCalledTimes(2);
  const duringTimeout = tracesOfA();
  await tick(15_000);
  expect(b.reader.timeline).toHaveBeenCalledTimes(3);
  expect(b.snapshot()).toEqual(b.clean());
  await tick(30_000);
  expect(b.snapshot()).toEqual(b.clean());
  expect(duringTimeout).toEqual(absent);
});

test('6. an explicit denial of B retires both sources and the composer immediately', async () => {
  const b = await openB();
  b.deny(B);
  expect(screen.getByText('Thread unavailable')).toBeTruthy();
  expect(tracesOfA()).toEqual(absent);
  expect(screen.queryByText(title)).toBeNull();
  expect(screen.queryByText(/Fold line|Score first/)).toBeNull();
  for (const id of ['transcript-list', 'composer-input', 'composer-send-button']) expect(screen.queryByTestId(id)).toBeNull();
  expect(screen.queryByLabelText('Load earlier messages')).toBeNull();
  await tick(60_000);
  expect(screen.queryByTestId('transcript-list')).toBeNull();
  expect(b.reader.show).toHaveBeenCalledTimes(1);
});

test('a revision change alone rechecks history and keeps A when still combined', async () => {
  const b = await openB(true, 'merged');
  const before = b.snapshot();
  b.change('replaced');
  await tick(15_000);
  expect(b.reader.timeline.mock.calls.length).toBeGreaterThan(2);
  expect(b.snapshot()).toEqual(before);
  await tick(45_000);
  expect(b.snapshot()).toEqual(before);
});

test('an unchanged B checks access at most every 15 seconds and history and list at most once a minute', async () => {
  const b = await openB();
  const {show, timeline, refreshOverview} = b.reader;
  for (let i = 1; i <= 4; i++) {
    await tick(14_999);
    expect(show.mock.calls.length).toBeLessThanOrEqual(i);
    expect(timeline).toHaveBeenCalledTimes(1);
    expect(refreshOverview).not.toHaveBeenCalled();
    await tick(1);
  }
  expect(show.mock.calls.length).toBeLessThanOrEqual(5);
  expect(timeline.mock.calls.length).toBeLessThanOrEqual(2);
  expect(refreshOverview.mock.calls.length).toBeLessThanOrEqual(1);
  expect(transcript()).toEqual(expected(history(false, 'replaced')));
});

test('a new message in two own pages reads just the head and keeps every loaded row', async () => {
  const before = expected(history(true, 'undone'));
  const frames: { rows: ReturnType<typeof transcript>; earlier: boolean }[] = [];
  let watching = false;
  const b = await openB(true, 'undone', () => {
    if (watching) frames.push({ rows: transcript().slice(-before.length), earlier: !!screen.queryByLabelText('Load earlier messages') });
  }, true);
  const { timeline } = b.reader;
  expect(timeline).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText('Load earlier messages')).toBeTruthy();
  const answer = timeline.getMockImplementation()!;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  timeline.mockClear().mockImplementationOnce(async (...args) => { await held; return answer(...args); });
  watching = true;
  b.change('later');
  await tick(15_000);
  expect(timeline.mock.calls).toEqual([[B]]);
  expect(transcript()).toEqual(before);
  expect(screen.getByLabelText('Load earlier messages')).toBeTruthy();
  await act(async () => { release(); });
  watching = false;
  expect(timeline.mock.calls).toEqual([[B]]);
  expect(b.snapshot()).toEqual(b.clean());
  expect(screen.getByLabelText('Load earlier messages')).toBeTruthy();
  expect(frames.length).toBeGreaterThan(0);
  for (const frame of frames) expect(frame).toEqual({ rows: before, earlier: true });
});

test.each(['own', 'combined'] as const)('a slow first page survives changing revisions (%s)', async mode => {
  const initial = mode === 'combined' ? 'replaced' : 'undone';
  let checks = 0;
  const show = jest.fn(async () => {
    checks++;
    if (checks === 1) return mode === 'combined' ? detail(initial) : { ...detail(initial), revision: '0'.repeat(64) };
    return detail(checks === 2 ? 'undone' : 'later');
  });
  let release!: () => void;
  const replacement = new Promise<void>(resolve => { release = resolve; });
  const timeline = jest.fn(async () => {
    const entries = history(false, checks === 1 ? initial : 'later');
    // Hold the replacement too. It cannot cover a flash of the old page or supply its B rows.
    if (checks === 1) await new Promise<void>(resolve => setTimeout(resolve, 40_000));
    else await replacement;
    return { type: 'thread_ledger.timeline.ok', entries, next_key: timelineEntryKey(entries[entries.length - 1]) };
  });
  render(<ThreadFixtureBrowser threads={threads} overviews={overviews} reader={{ filtered: true, show, timeline }} />);
  await act(async () => { fireEvent.press(screen.getByLabelText('Open ' + title)); });
  await tick(15_000);
  expect(show).toHaveBeenCalledTimes(2);
  await tick(15_000);
  expect(show).toHaveBeenCalledTimes(3);
  await tick(9_999);
  expect(timeline).toHaveBeenCalledTimes(1);
  expect(transcript()).toEqual([]);
  await tick(1);
  expect(tracesOfA()).toEqual(absent);
  expect(transcript()).toEqual(expected(history(false, 'undone')));
  await tick(1);
  expect(timeline).toHaveBeenCalledTimes(2);
  expect(transcript()).toEqual(expected(history(false, 'undone')));
  await act(async () => { release(); });
  expect(transcript()).toEqual(expected(history(false, 'later')));
  expect(tracesOfA()).toEqual(absent);
});

const nextLead = { stream_id: 'fixture:bind', generation: '2' };
const assigned = expect.objectContaining({ lead: nextLead });

test('a. one answer changes the lead and undoes the combine across both pages', async () => {
  const b = await openB(true);
  b.change('undone');
  b.assign(nextLead);
  await tick(15_000);
  expect(b.reader.show).toHaveBeenCalledTimes(2);
  expect(b.shown).toHaveBeenLastCalledWith(B, assigned);
  const first = b.snapshot();
  await tick(45_000);
  expect({ first, minute: b.snapshot() }).toEqual({ first: b.clean(), minute: b.clean() });
});

test('b. a session change brings the undo check forward without a second loss or return', async () => {
  // The old lead leaves the inventory. Only the subsequent access answer binds B to the new one.
  const inventory = (lead: typeof nextLead) => stream.__handlePentacleStreamMessageForTests({
    type: 'session.inventory', sessions: [{ stream_id: lead.stream_id, session_generation: lead.generation,
      session_name: 'printing', host: '', bootstrap_state: 'ready', working: false }],
  });
  try {
    inventory(detail('replaced').lead);
    let watching = false;
    const frames: ReturnType<typeof transcript>[] = [];
    const b = await openB(true, 'replaced', () => { if (watching) frames.push(transcript()); });
    // After a quiet check the signal can beat the next one, due at 30 seconds.
    await tick(20_000);
    expect(b.reader.show).toHaveBeenCalledTimes(2);
    expect(b.reader.timeline).toHaveBeenCalledTimes(2);
    b.change('undone');
    b.assign(nextLead);
    await act(async () => { inventory(nextLead); });
    await tick(1);
    expect(b.reader.show).toHaveBeenCalledTimes(3);
    expect(b.shown).toHaveBeenLastCalledWith(B, assigned);
    expect(b.snapshot()).toEqual(b.clean());
    watching = true;
    const reads = b.reader.timeline.mock.calls.length;
    await tick(39_998);
    expect(b.reader.timeline).toHaveBeenCalledTimes(reads);
    await tick(1);
    watching = false;
    expect(b.snapshot()).toEqual(b.clean());
    for (const frame of frames) expect(frame).toEqual(b.clean().rows);
  } finally {
    cleanup();
    stream.__resetPentacleStreamForTests();
  }
});

test('c. a lead change during the undo read cannot restore the old pages', async () => {
  const b = await openB(true);
  const { show, timeline } = b.reader;
  const answer = timeline.getMockImplementation()!;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  timeline.mockImplementationOnce(async (...args) => {
    const page = await answer(...args);
    await held;
    return page;
  });
  b.change('undone');
  await tick(15_000);
  expect(timeline.mock.calls.slice(2)).toEqual([[B]]);
  b.assign(nextLead);
  await tick(15_000);
  expect(show).toHaveBeenCalledTimes(3);
  expect(timeline).toHaveBeenCalledTimes(3);
  await act(async () => { release(); });
  // Inspect the completed read before advancing the clock for the queued refresh.
  expect(b.shown).toHaveBeenLastCalledWith(B, assigned);
  expect(b.snapshot()).toEqual(b.clean());
  expect(timeline).toHaveBeenLastCalledWith(B, timelineEntryKey(history(true, 'undone')[49]));
  await tick(1);
  expect(timeline).toHaveBeenLastCalledWith(B);
  expect(b.snapshot()).toEqual(b.clean());
  await tick(29_999);
  expect(b.snapshot()).toEqual(b.clean());
});

test('d. a lead change alone rereads the still combined thread and keeps the draft', async () => {
  const b = await openB(true);
  const before = b.snapshot();
  b.assign(nextLead);
  await tick(15_000);
  expect(b.reader.show).toHaveBeenCalledTimes(2);
  expect(b.reader.timeline.mock.calls.length).toBeGreaterThan(2);
  expect(b.shown).toHaveBeenLastCalledWith(B, assigned);
  expect(b.snapshot()).toEqual(before);
  await tick(45_000);
  expect(b.snapshot()).toEqual(before);
});
