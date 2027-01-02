import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { ThreadBrowser, type ThreadView } from '../src/components/threads/ThreadBrowser';
import { createThreadListPosition } from '../src/services/threadViewModels';
import { getActiveTheme, setActiveTheme } from '../constants/themes';
import { ScrollView, StyleSheet } from 'react-native';

jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(), getItemAsync: jest.fn().mockResolvedValue(null), setItemAsync: jest.fn(),
}));

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, left: 0, right: 0, bottom: 34 }) }));

function rendered(text: string) {
  const rows = screen.getByTestId('transcript-list').props.data;
  const matches = rows.filter((row: { text: string }) => row.text === text);
  expect(matches).toHaveLength(1);
  return matches[0];
}
const overdue = (text: string) => !!within(screen.getByTestId(`transcript-row-${rendered(text).id}`)).queryByText('Overdue');

const sourceRow = (id: string, kind: string, entryKind: string, text: string, fullText: boolean, sourceMissing: boolean) => ({
  subject_id: id, subject_kind: kind, subject_stream: 'fixture:source', entry_kind: entryKind,
  happened_at: '2026-01-01T00:00:00Z', author: ['direct_reply', 'operator_message', 'direct_message', 'publication'].includes(kind) && entryKind !== 'delivery' ? 'Fixture author' : '', opening_words: text, detail: '',
  source_missing: sourceMissing, pointer: {}, ...(fullText ? { full_text: true, text } : {}),
});
const page = (entries: ReturnType<typeof sourceRow>[], next_key: readonly [string, string, string, string] | null = null) =>
  ({ type: 'thread_ledger.timeline.ok' as const, entries, next_key });

const threads: ThreadView[] = [
  { id: 'thread-a', title: 'Garden notes', lane: 'Projects', laneId: 'lane-projects', laneTitle: 'Projects', mark: 'M2 10c2.5-6 4.5-6 6 0s3.5 6 6 0', color: '#baa0ff', lightColor: '#960ee7', preview: 'Plants are ready.', activity: '10:00', activityOrder: 1, unread: true, messages: [{ id: 'a1', kind: 'input', text: 'How is the garden?' }, { id: 'a2', kind: 'reply', text: 'The plants are ready.' }] },
  { id: 'thread-b', title: 'Travel notes', lane: null, laneId: null, mark: 'M2 11l3.5-6 3 5 3-5 2.5 4', color: '#fd962c', lightColor: '#753f30', preview: 'Tickets are ready.', activity: '11:00', activityOrder: 2, messages: [{ id: 'b1', kind: 'reply', text: 'The tickets are ready.' }] },
];

const shownTitles = () => screen.queryAllByLabelText(/^Open /).map(row => row.props.accessibilityLabel.slice('Open '.length));

test('opens the selected existing thread and returns to the list', () => {
  render(<ThreadBrowser threads={threads} />);
  expect(screen.getByText('No lane')).toBeTruthy();
  expect(screen.getByText('Projects')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(screen.getByText('How is the garden?')).toBeTruthy();
  expect(screen.getByText('The plants are ready.')).toBeTruthy();
  expect(screen.getByLabelText('Message input').props.editable).toBe(false);
  expect(screen.queryByText('The tickets are ready.')).toBeNull();
  fireEvent.press(screen.getByLabelText('Back to threads'));
  fireEvent.press(screen.getByLabelText('Open Travel notes'));
  expect(screen.getByText('The tickets are ready.')).toBeTruthy();
  expect(screen.queryByText('The plants are ready.')).toBeNull();
});

test('a message sent while the agent changes waits for the new agent, as in the approved picture', () => {
  const messages = [{ id: 'mine', kind: 'input' as const, author: 'You', text: 'Is this on time?', requestId: 'request-1' }];
  const op = { id: 'op', state: 'running' as const, name: 'Astra', start: performance.now() };
  render(<ThreadBrowser threads={[{ ...threads[0], messages }]} selectedThreadId="thread-a"
    remote={[{ kind: 'remote', intent: { requestId: 'request-1' }, dispatchId: 'dispatch-1', working: true }]}
    manage={{} as any} replace={{ op, canStart: false } as any} />);
  expect(screen.getByText('Is this on time?')).toBeTruthy();
  expect(screen.getByTestId('thread-replace-row')).toHaveTextContent(/^Starting Astra/);
  expect(screen.getByText('Waiting for Astra')).toBeTruthy();
});

test('stops displaying a thread removed by its caller, and a chosen lane without threads stays chosen', () => {
  const view = render(<ThreadBrowser threads={threads} />);
  fireEvent.press(screen.getByTestId('thread-list-lane'));
  fireEvent.press(screen.getByTestId('thread-lane-choice-lane-projects'));
  expect(shownTitles()).toEqual(['Garden notes']);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  view.rerender(<ThreadBrowser threads={[threads[1]]} />);
  expect(screen.queryByText('The plants are ready.')).toBeNull();
  expect(shownTitles()).toEqual([]);
  expect(screen.getByLabelText('Lane: Projects')).toBeTruthy();
  fireEvent.press(screen.getByTestId('thread-list-lane'));
  expect(screen.getByLabelText('Projects, 0 threads')).toHaveProp('accessibilityState', { selected: true });
  fireEvent.press(screen.getByTestId('thread-lane-choice-all'));
  expect(shownTitles()).toEqual(['Travel notes']);
});


test('Chat receives each authorized page unchanged as older messages overlap', async () => {
  const { ThreadFixtureBrowser } = require('../src/components/threads/ThreadFixtureBrowser');
  const { Chat } = require('../src/components/chat/Chat');
  const rows = ['First page', 'Earlier', 'Oldest'].map((text, i) =>
    sourceRow(String(3 - i), 'direct_message', 'direct_message', text, true, false));
  const pages = rows.map((row, i) => page(i ? [rows[i - 1], row] : [row],
    [row.happened_at, row.subject_id, row.subject_kind, row.subject_stream]));
  const timeline = jest.fn();
  for (const result of [...pages, page([])]) {
    Object.freeze(result.entries);
    timeline.mockResolvedValueOnce({...result, has_more: pages.includes(result)});
  }
  const reader = { timeline, show: async (id: string) => ({
    type: 'thread_ledger.thread.show.ok', thread_id: id, canonical_thread_id: id,
    state: 'open', title: 'Garden notes', merged_into: null, lead_qualifies: false,
  }) };
  render(<ThreadFixtureBrowser threads={threads} overviews={[]} reader={reader} initialThreadId="thread-a" />);
  for (const [i, row] of rows.entries()) {
    await screen.findByText(row.opening_words);
    // The reader validates and wraps each page. Chat alone may join their entries.
    const authorized = screen.UNSAFE_getByType(ThreadBrowser).props.threads.find((t: ThreadView) => t.id === 'thread-a').pages;
    const received = screen.UNSAFE_getByType(Chat).props.source.pages;
    expect(received).toHaveLength(i + 1);
    for (let j = 0; j <= i; j++) {
      expect(received[j]).toBe(authorized[j]);
      expect(received[j].entries).toBe(pages[j].entries);
      expect(screen.getAllByText(rows[j].opening_words)).toHaveLength(1);
    }
    fireEvent.press(screen.getByText('Load earlier messages'));
    expect(timeline).toHaveBeenLastCalledWith('thread-a', pages[i].next_key);
  }
  await waitFor(() => expect(screen.UNSAFE_getByType(Chat).props.source.pages).toHaveLength(pages.length + 1));
  expect(screen.queryByText('Load earlier messages')).toBeNull();
});


test('thread lifecycle events remain system events in the transcript', () => {
  const fixture: ThreadView[] = [{ ...threads[0], pages: [page([sourceRow('event-a', 'thread_event', 'thread_event', 'Thread renamed', false, false)])] }];
  render(<ThreadBrowser threads={fixture} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(rendered('Thread renamed')).toMatchObject({ kind: 'SYSTEM', label: 'Thread event' });
  expect(screen.getByText('Thread renamed')).toBeTruthy();
});

test('delivery remains activity and missing source takes precedence over preview labels', () => {
  const fixture: ThreadView[] = [{ ...threads[0], pages: [page([
    sourceRow('missing', 'publication', 'publication', 'Unavailable', false, true),
    sourceRow('delivery', 'delivery', 'delivery', 'Delivery pending', false, false),
    sourceRow('input', 'operator_message', 'operator_message', 'Input preview', false, false),
    sourceRow('publication', 'publication', 'publication', 'Publication preview', false, false),
    sourceRow('other', 'publication', 'delivery', 'Publication activity', false, false),
  ])] }];
  render(<ThreadBrowser threads={fixture} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(rendered('Delivery pending')).toMatchObject({ kind: 'SYSTEM', label: 'Thread event' });
  expect(rendered('Publication activity')).toMatchObject({ kind: 'SYSTEM', label: 'Thread event' });
  expect(rendered('Input preview')).toMatchObject({ kind: 'USER', label: 'Fixture author' });
  expect(rendered('Publication preview')).toMatchObject({ kind: 'ASSIST', label: 'Fixture author' });
  expect(screen.queryByText('Preview')).toBeNull();
  expect(screen.getAllByText('Source unavailable')).toHaveLength(1);
});


test('controlled navigation keeps the original thread identity through refresh and back', () => {
  const onSelectThread = jest.fn();
  const view = render(<ThreadBrowser threads={threads} selectedThreadId="thread-a" onSelectThread={onSelectThread} />);
  expect(screen.getByText('How is the garden?')).toBeTruthy();
  view.rerender(<ThreadBrowser threads={[{ ...threads[0], title: 'Renamed garden' }, threads[1]]} selectedThreadId="thread-a" onSelectThread={onSelectThread} />);
  expect(screen.getByText('How is the garden?')).toBeTruthy();
  expect(screen.getByLabelText('Message input')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Back to threads'));
  expect(onSelectThread).toHaveBeenCalledWith(null);
  view.rerender(<ThreadBrowser threads={threads} selectedThreadId={null} onSelectThread={onSelectThread} />);
  expect(screen.getByLabelText('Open Garden notes')).toBeTruthy();
});


test('controlled drafts stay bound to their selected thread and never submit on navigation', () => {
  const onDraftChange = jest.fn();
  const drafts = { 'thread-a': 'Private A', 'thread-b': 'Private B' };
  const view = render(<ThreadBrowser threads={threads} selectedThreadId="thread-a" drafts={drafts} onDraftChange={onDraftChange} />);
  expect(screen.getByLabelText('Message input').props.value).toBe('Private A');
  fireEvent.changeText(screen.getByLabelText('Message input'), 'Edited A');
  expect(onDraftChange).toHaveBeenCalledWith('thread-a', 'Edited A');
  view.rerender(<ThreadBrowser threads={threads} selectedThreadId="thread-b" drafts={drafts} onDraftChange={onDraftChange} />);
  expect(screen.getByLabelText('Message input').props.value).toBe('Private B');
  expect(onDraftChange).toHaveBeenCalledTimes(1);
});


test('a decoded source pointer stays attached to its rendered transcript row', () => {
  const row = { ...sourceRow('reply-a', 'direct_reply', 'direct_reply', 'Exact reply', true, false), pointer: { event_id: 'fixture-event', stream_id: 'fixture:source' } };
  render(<ThreadBrowser threads={[{ ...threads[0], pages: [page([row])] }]} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(rendered('Exact reply').threadSourcePointer).toEqual(row.pointer);
});


test('timeline activity retains a server-supplied author', () => {
  const row = { ...sourceRow('event-author', 'thread_event', 'thread_event', 'A thread update', false, false), author: 'Fixture editor' };
  render(<ThreadBrowser threads={[{ ...threads[0], pages: [page([row])] }]} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(rendered('A thread update')).toMatchObject({ kind: 'SYSTEM', label: 'Fixture editor' });
});

test('keyboard show raises the composer while keeping input and send available', () => {
  const { Keyboard, Platform, StyleSheet } = require('react-native');
  const callbacks: Record<string, (event: any) => void> = {};
  const spy = jest.spyOn(Keyboard, 'addListener').mockImplementation((...args: unknown[]) => { const [name, listener] = args as [string, (event: any) => void]; callbacks[name] = listener; return { remove: jest.fn() }; });
  const select = jest.fn(), send = jest.fn();
  const view = render(<ThreadBrowser threads={threads} selectedThreadId="thread-a" onSelectThread={select} drafts={{ 'thread-a': 'Ready to send' }} onDraftChange={jest.fn()} onSend={send} sendEnabled />);
  const eventName = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
  require('@testing-library/react-native').act(() => callbacks[eventName]({ endCoordinates: { height: 300 } }));
  expect(StyleSheet.flatten(screen.getByTestId('composer-wrap').props.style).bottom).toBe(300);
  expect(screen.getByLabelText('Message input').props.editable).toBe(true);
  expect(screen.getByLabelText('Send message').props.accessibilityState.disabled).toBe(false);
  fireEvent.press(screen.getByLabelText('Back to threads'));
  expect(select).toHaveBeenCalledTimes(1);
  expect(select).toHaveBeenCalledWith(null);
  expect(send).not.toHaveBeenCalled();
  view.unmount(); spy.mockRestore();
});

test('overlapping replies retain the exact input reference without labels', () => {
  const first = { ...sourceRow('input-a', 'direct_message', 'direct_message', 'Question A', true, false), request_id: 'request-a' };
  const second = { ...sourceRow('input-b', 'direct_message', 'direct_message', 'Question B', true, false), request_id: 'request-b' };
  const answerB = { ...sourceRow('reply-b', 'direct_reply', 'direct_reply', 'Answer B', true, false), request_id: 'request-b' };
  const answerA = { ...sourceRow('reply-a', 'direct_reply', 'direct_reply', 'Answer A', true, false), request_id: 'request-a' };
  const intent = (requestId: string, input: string, createdAt: number) => ({ kind: 'thread_intent' as const, id: `thread-intent-${requestId}`, scopeHash: 'fixture', createdAt, transportStarted: true, state: 'answered' as const, dispatchId: `dispatch-${requestId}`, intent: { threadId: 'thread-a', requestId, input, expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } } });
  render(<ThreadBrowser threads={[{ ...threads[0], pages: [page([answerA, answerB, second, first])] }]} intents={[intent('request-a', 'Question A', 1), intent('request-b', 'Question B', 2)]} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(rendered('Answer A').replyToInputId).toBe(rendered('Question A').id);
  expect(rendered('Answer B').replyToInputId).toBe(rendered('Question B').id);
  expect(screen.queryAllByText(/message \d+|Settled/i)).toHaveLength(0);
});

test('cross-client replies correlate only to unique matching input IDs, even out of order', () => {
  const a = { ...sourceRow('external-a', 'direct_message', 'direct_message', 'External A', true, false), request_id: 'external-request-a' };
  const b = { ...sourceRow('external-b', 'direct_message', 'direct_message', 'External B', true, false), request_id: 'external-request-b' };
  const answerA = { ...sourceRow('external-answer-a', 'direct_reply', 'direct_reply', 'External answer A', true, false), request_id: 'external-request-a' };
  const answerB = { ...sourceRow('external-answer-b', 'direct_reply', 'direct_reply', 'External answer B', true, false), request_id: 'external-request-b' };
  const orphan = { ...sourceRow('orphan', 'direct_reply', 'direct_reply', 'Unmatched answer', true, false), request_id: 'absent-input' };
  const duplicate = { ...sourceRow('duplicate', 'direct_message', 'direct_message', 'Duplicate input', true, false), request_id: 'duplicate-request' };
  const duplicate2 = { ...sourceRow('duplicate-2', 'direct_message', 'direct_message', 'Other duplicate', true, false), request_id: 'duplicate-request' };
  const ambiguous = { ...sourceRow('ambiguous', 'direct_reply', 'direct_reply', 'Ambiguous answer', true, false), request_id: 'duplicate-request' };
  render(<ThreadBrowser threads={[{ ...threads[0], pages: [page([ambiguous, duplicate2, duplicate, orphan, answerA, answerB, b, a])] }]} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(rendered('External answer A').replyToInputId).toBe(rendered('External A').id);
  expect(rendered('External answer B').replyToInputId).toBe(rendered('External B').id);
  expect(rendered('Unmatched answer').replyToInputId).toBeUndefined();
  expect(rendered('Ambiguous answer').replyToInputId).toBeUndefined();
  expect(screen.queryAllByText(/message \d+/i)).toHaveLength(0);
});

test('an unstarted saved intent appears in recovery controls but not as a sent transcript bubble', () => {
  const intent = { kind: 'thread_intent' as const, id: 'thread-intent-saved', scopeHash: 'fixture', createdAt: 1, intent: { threadId: 'thread-a', requestId: 'saved', input: 'Unsent original', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } } };
  const view = render(<ThreadBrowser threads={[{ ...threads[0], messages: [] }]} intents={[intent]} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(screen.queryByText('Unsent original')).toBeNull();
  view.rerender(<ThreadBrowser threads={[{ ...threads[0], messages: [] }]} intents={[{ ...intent, transportStarted: true }]} />);
  expect(screen.getByText('Unsent original')).toBeTruthy();
});

test('a local pending turn does not make an absent authoritative input eligible for reply correlation', () => {
  const reply = { ...sourceRow('only-reply', 'direct_reply', 'direct_reply', 'Unmatched reply', true, false), request_id: 'local-missing' };
  const intent = { kind: 'thread_intent' as const, id: 'thread-intent-local', scopeHash: 'fixture', createdAt: 1, transportStarted: true, state: 'answered' as const, dispatchId: 'dispatch-local', intent: { threadId: 'thread-a', requestId: 'local-missing', input: 'Local input', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } } };
  render(<ThreadBrowser threads={[{ ...threads[0], pages: [page([reply])] }]} intents={[intent]} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(screen.getByText('Unmatched reply')).toBeTruthy();
  expect(rendered('Unmatched reply').replyToInputId).toBeUndefined();
});

test('a settled older input appears only when its source page loads', () => {
  const old = { ...sourceRow('old-input', 'direct_message', 'direct_message', 'Older settled message', true, false), request_id: 'old-request' };
  const newer = sourceRow('new-input', 'direct_message', 'direct_message', 'Newer message', true, false);
  const cursor = ['2026-01-01T00:00:00Z', 'new-input', 'direct_message', 'fixture:source'] as const;
  const intent = { kind: 'thread_intent' as const, id: 'thread-intent-old', scopeHash: 'fixture', createdAt: 1, transportStarted: true, state: 'answered' as const, dispatchId: 'dispatch-old', intent: { threadId: 'thread-a', requestId: 'old-request', input: 'Older settled message', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } } };
  const view = render(<ThreadBrowser threads={[{ ...threads[0], pages: [page([newer], cursor)] }]} intents={[intent]} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(screen.queryByText('Older settled message')).toBeNull();
  view.rerender(<ThreadBrowser threads={[{ ...threads[0], pages: [page([newer], cursor), page([old])] }]} intents={[intent]} />);
  expect(screen.getAllByText('Older settled message')).toHaveLength(1);
});

test('text-only threads send the exact controlled value once and leave subsequent edits to their owner', () => {
  const onSend = jest.fn();
  const onDraftChange = jest.fn();
  const pane = (text: string, busy = false) => <ThreadBrowser threads={threads} selectedThreadId="thread-a"
    drafts={{ 'thread-a': text }} onDraftChange={onDraftChange} onSend={onSend} sendEnabled sendPending={busy} />;
  const view = render(pane(''));
  expect(screen.getByTestId('composer-plus-button')).toBeDisabled();
  expect(screen.getByTestId('composer-mic-button')).toBeDisabled();
  const text = '  keep my spacing  ';
  fireEvent.changeText(screen.getByTestId('composer-input'), text);
  expect(onDraftChange).toHaveBeenCalledWith('thread-a', text);
  view.rerender(pane(text));
  fireEvent.press(screen.getByTestId('composer-send-button'));
  expect(onSend.mock.calls[0].slice(0, 2)).toEqual(['thread-a', text]);
  view.rerender(pane('next', true));
  expect(screen.getByTestId('composer-input').props.value).toBe('next');
  expect(screen.getByTestId('composer-send-button')).toBeDisabled();
  expect(onSend).toHaveBeenCalledTimes(1);
});

test('textless remote pending matches only a loaded authoritative input', () => {
  const input = { ...sourceRow('remote-input', 'direct_message', 'direct_message', 'Remote input', true, false), request_id: 'remote' };
  const reply = { ...sourceRow('remote-reply', 'direct_reply', 'direct_reply', 'Remote reply', true, false), request_id: 'remote' };
  const remote = { kind: 'remote' as const, intent: { requestId: 'remote' }, dispatchId: 'dispatch', working: true };
  const view = render(<ThreadBrowser threads={[{ ...threads[0], pages: [page([reply])] }]} selectedThreadId="thread-a" intents={[remote]} />);
  expect(rendered('Remote reply').replyToInputId).toBeUndefined();
  view.rerender(<ThreadBrowser threads={[{ ...threads[0], pages: [page([reply, input])] }]} selectedThreadId="thread-a" intents={[remote]} />);
  expect(rendered('Remote reply').replyToInputId).toBe(rendered('Remote input').id);
  expect(screen.getAllByText('Remote input')).toHaveLength(1);
});

test('ordinary threads use the shared Chat backdrop and the current host accent', async () => {
  const Starfield = require('../src/components/Starfield').default;
  const { hostChrome } = require('../app/pentacle/session/[streamId]');
  const { Chat } = require('../src/components/chat/Chat');
  const stream = require('../src/services/pentacleStream');
  const selector = jest.spyOn(stream, 'usePentacleStreamSelectorWhen').mockImplementation((_, select: any) =>
    select({ sessions: [{ stream_id: 'hostb:work', session_generation: 'current', host: 'hostb' }], notifications: [] }));
  try {
    const { ThreadFixtureBrowser } = require('../src/components/threads/ThreadFixtureBrowser');
    const open = async (generation: string) => {
      const reader = {
        show: async (id: string) => ({
          type: 'thread_ledger.thread.show.ok', thread_id: id, canonical_thread_id: id,
          state: 'open', title: 'Garden notes', merged_into: null, lead_qualifies: true,
          append_protocol: 'composite_v2', append_target: null, lead: { stream_id: 'hostb:work', generation },
        }),
        timeline: async () => page([]),
      };
      const view = render(<ThreadFixtureBrowser threads={threads} overviews={[]} reader={reader} initialThreadId="thread-a" />);
      await screen.findByLabelText('Message input');
      return view;
    };
    const mounted = await open('current');
    expect(screen.UNSAFE_getAllByType(Starfield.type)).toHaveLength(1);
    const chrome = () => screen.UNSAFE_getByType(Chat).props.extras.chrome;
    expect(chrome()).toEqual({ ...hostChrome('hostb'), title: 'Garden notes' });
    mounted.unmount();
    await open('previous');
    expect(chrome()).toEqual({ ...hostChrome(''), title: 'Garden notes' });
  } finally { selector.mockRestore(); }
});

describe('the thread header', () => {
  const lead = { stream_id: 'hosta:lead', generation: 'current' };
  const session = { stream_id: lead.stream_id, session_generation: lead.generation, host: 'hosta', model: 'claude-fable-5-2', effort: 'high', working: false };
  const stream = require('../src/services/pentacleStream');
  const { ThreadFixtureBrowser } = require('../src/components/threads/ThreadFixtureBrowser');
  const inventory = { lanes: [{ lane_id: 'lane-projects', title: 'Projects' }] };
  let selector: jest.SpyInstance;
  let sessions: Record<string, unknown>[];
  beforeEach(() => {
    sessions = [session];
    selector = jest.spyOn(stream, 'usePentacleStreamSelectorWhen').mockImplementation(((_enabled: boolean, select: any) =>
      select({ sessions, notifications: [] })) as any);
  });
  afterEach(() => selector.mockRestore());
  const meta = () => {
    const read = (node: any): string => typeof node === 'string' ? node : (node.children ?? []).map(read).join('');
    return read(screen.getByTestId('thread-header-meta'));
  };
  const pane = (show: Record<string, unknown>, refreshKey: string | null = 'first') => {
    const reader = {
      show: async (id: string) => ({ type: 'thread_ledger.thread.show.ok', thread_id: id, canonical_thread_id: id, state: 'open',
        title: 'Garden notes', merged_into: null, append_target: null, lead_qualifies: true, lead,
        filing: { home_lane: 'lane-projects', color_key: 'gray', sequence: 1 }, ...show }),
      timeline: async () => page([]),
    };
    const tree = (key: string | null) => <ThreadFixtureBrowser threads={threads} overviews={[]} reader={reader} refreshKey={key}
      initialThreadId="thread-a" laneInventory={inventory} laneInventoryCurrent />;
    return { tree, view: render(tree(refreshKey)) };
  };

  test('names the lane, the model and the effort of the verified lead, and not the open state', async () => {
    const { tree, view } = pane({});
    await screen.findByLabelText('Message input');
    expect(meta()).toBe('Fable 5.2 · high · Projects');
    expect(screen.queryByText(/open/i)).toBeNull();
    // A dropped connection leaves the conversation, but the lead is no longer verified.
    view.rerender(tree(null));
    expect(screen.getByLabelText('Message input')).toBeTruthy();
    // The list still knows the lane. Only the unverified lead details leave.
    expect(meta()).toBe('Projects');
  });

  test('names a state other than open', async () => {
    pane({ state: 'parked' });
    await screen.findByLabelText('Message input');
    expect(meta()).toBe('Fable 5.2 · high · Projects · Parked');
    const line = screen.getByTestId('thread-header-meta');
    expect(line.props.accessibilityLabel).toBe(meta());
    const lane = screen.getByText(' · Projects');
    expect(lane.props.numberOfLines).toBe(1);
    expect(lane).toHaveStyle({ flexShrink: 1 });
  });

  test.each([
    ['has no lead', { lead: null, lead_qualifies: false }, [session]],
    ['has a lead that does not qualify', { lead_qualifies: false }, [session]],
    ['has a lead of another generation', { lead: { ...lead, generation: 'previous' } }, [session]],
    ['has a lead outside the session list', {}, []],
    ['has a lead without a model or effort', {}, [{ ...session, model: null, effort: ' ' }]],
  ])('leaves model and effort out when the thread %s', async (_case, show, listed) => {
    sessions = listed;
    pane(show);
    await screen.findByLabelText('Message input');
    expect(meta()).toBe('Projects');
  });

  test('a change of the lead\'s model, effort or work reaches the header', async () => {
    pane({});
    await screen.findByLabelText('Message input');
    const same = selector.mock.calls.filter(([, select, equal]) => equal?.length === 2
      && (select as any)({ sessions, notifications: [] }) === session).at(-1)![2];
    expect(same(session, { ...session, title: 'Renamed' })).toBe(true);
    for (const change of [{ model: 'claude-opus-5-5' }, { effort: 'low' }, { working: true }])
      expect(same(session, { ...session, ...change })).toBe(false);
  });

  test('Status stays open for a new read scope, and ends for good with another thread, session or reader', () => {
    const base = { reader: jest.fn(), threadId: 'thread-a' as string | undefined, boundary: 1 as unknown, binding: 'ledger' as string | undefined };
    const tree = (scope: typeof base, selectedThreadId = 'thread-a') => <ThreadBrowser threads={threads} selectedThreadId={selectedThreadId}
      status={{ scope, read: jest.fn(async () => {}) } as any} />;
    const expanded = () => screen.getByTestId('thread-status-chip').props.accessibilityState.expanded;
    const view = render(tree(base));
    const open = () => { view.rerender(tree(base)); if (!expanded()) fireEvent.press(screen.getByTestId('thread-status-chip')); expect(expanded()).toBe(true); };
    open();
    for (const scope of [{ ...base, boundary: null, threadId: undefined, binding: undefined }, { ...base, boundary: 2 }]) {
      view.rerender(tree(scope));
      expect(expanded()).toBe(true);
    }
    const others: [typeof base, string?][] = [[{ ...base, threadId: 'thread-b' }, 'thread-b'], [{ ...base, binding: 'another session' }], [{ ...base, reader: jest.fn() }]];
    for (const [scope, selected] of others) {
      open();
      view.rerender(tree(scope, selected));
      expect(expanded()).toBe(false);
      view.rerender(tree(base));
      expect(expanded()).toBe(false);
    }
  });

  test('the Status button has no ring, an amber dot when the thread needs you and the close mark when open', () => {
    const { Circle } = require('react-native-svg');
    const fixture = require('./fixtures/thread-status/status-current.json');
    const status = { scope: { reader: undefined, threadId: 'thread-a', boundary: 'fixture', binding: 'ledger' }, read: jest.fn(async () => {}),
      current: { current: fixture.current, freshness: fixture.freshness } };
    const tree = (waiting: boolean) => <ThreadBrowser threads={threads} selectedThreadId="thread-a" status={status} waiting={waiting} />;
    const view = render(tree(true));
    const chip = screen.getByTestId('thread-status-chip');
    expect(within(chip).UNSAFE_queryAllByType(Circle)).toHaveLength(0);
    expect(chip.props.accessibilityValue.text).toBe('2 of 2 criteria met, needs you');
    expect(StyleSheet.flatten(within(chip).getByTestId('thread-status-attention').props.style).backgroundColor).toBe(getActiveTheme().palette.amber);
    view.rerender(tree(false));
    expect(within(chip).queryByTestId('thread-status-attention')).toBeNull();
    fireEvent.press(chip);
    expect(screen.getByTestId('thread-status-chip').props.accessibilityState.expanded).toBe(true);
    expect(within(chip).UNSAFE_getAllByType(require('react-native-svg').Path)).toHaveLength(1);
  });
});

test('late local photo is ordered by its send time through a lead change and older-page load', () => {
  const oldAt = '2026-12-22T18:30:00Z';
  const photo = { key: 'a'.repeat(64), mime: 'image/jpeg', bytes: 123, width: 10, height: 10 };
  const intent = {
    kind: 'thread_intent' as const, id: 'thread-intent-photo', scopeHash: 'fixture',
    createdAt: Date.parse(oldAt), transportStarted: true,
    intent: { protocol: 'composite_v2' as const, threadId: 'thread-a', requestId: 'photo', input: 'Old photo', attachments: [photo] },
  };
  const lead = { ...sourceRow('lead', 'thread_event', 'thread_event', 'Codex @ new replaces Codex @ old', false, false),
    detail: 'lead_set', happened_at: '2026-12-22T19:00:00Z', pointer: { thread_id: 'thread-a' } };
  const recent = { ...sourceRow('reply', 'direct_reply', 'direct_reply', 'Recent reply', true, false),
    happened_at: '2026-12-23T00:41:22Z' };
  const old = { ...sourceRow('photo', 'direct_message', 'direct_message', 'Old photo', true, false),
    happened_at: oldAt, request_id: 'photo', attachments: [photo], pointer: { input_id: 'photo' } };
  const cursor = [lead.happened_at, lead.subject_id, lead.subject_kind, lead.subject_stream] as const;
  const firstPage = page([recent, lead], cursor);
  const tree = (pages: ThreadView['pages']) => <ThreadBrowser selectedThreadId="thread-a"
    threads={[{ ...threads[0], pages }]} intents={[intent]} />;
  const view = render(tree([firstPage]));
  const rows = () => screen.getByTestId('transcript-list').props.data;
  expect(rows().map((row: {text: string}) => row.text)).toEqual(['Recent reply', 'Thread lead changed', 'Old photo']);
  expect(rendered('Old photo')).toMatchObject({ attachments: [photo], id: 'thread-input-photo' });
  view.rerender(tree([firstPage, page([old])]));
  expect(rows().map((row: {text: string}) => row.text)).toEqual(['Recent reply', 'Thread lead changed', 'Old photo']);
  expect(rendered('Old photo')).toMatchObject({ attachments: [photo], id: 'thread-input-photo', threadSourcePointer: old.pointer });
});

test.each(['saved', 'answered', 'dropped'] as const)('retained V2 %s input outside the loaded page does not reappear as a local send', state => {
  const old = { ...sourceRow('old-v2', 'direct_message', 'direct_message', 'Old settled input', true, false),
    happened_at: '2026-12-22T18:30:00Z', request_id: 'old-v2' };
  const newer = { ...sourceRow('newer-v2', 'direct_reply', 'direct_reply', 'Newer reply', true, false),
    happened_at: '2026-12-23T00:41:22Z' };
  const cursor = [newer.happened_at, newer.subject_id, newer.subject_kind, newer.subject_stream] as const;
  const intent = {
    kind: 'thread_intent' as const, id: 'thread-intent-old-v2', scopeHash: 'fixture', state, dispatchId: 'dispatch-old-v2',
    createdAt: Date.parse(old.happened_at), transportStarted: true,
    intent: { protocol: 'composite_v2' as const, threadId: 'thread-a', requestId: 'old-v2', input: 'Old settled input' },
  };
  const firstPage = page([newer], cursor);
  const tree = (pages: ThreadView['pages']) => <ThreadBrowser selectedThreadId="thread-a" threads={[{ ...threads[0], pages, coveredConfirmed: new Set(['old-v2']) }]} intents={[intent]} />;
  const view = render(tree([firstPage]));
  expect(screen.queryByText('Old settled input')).toBeNull();
  view.rerender(tree([firstPage, page([old])]));
  expect(rendered('Old settled input')).toMatchObject({ id: 'thread-input-old-v2', threadSourcePointer: old.pointer });
});

test('tied ledger timestamps retain their exact service cursor order even with an aliased input key', () => {
  const a = { ...sourceRow('a', 'direct_reply', 'direct_reply', 'First tied row', true, false), request_id: 'input' };
  const b = { ...sourceRow('b', 'direct_message', 'direct_message', 'Second tied row', true, false), request_id: 'input' };
  render(<ThreadBrowser selectedThreadId="thread-a" threads={[{ ...threads[0], pages: [page([a, b])] }]} />);
  expect(screen.getByTestId('transcript-list').props.data.map((row: {text: string}) => row.text))
    .toEqual(['First tied row', 'Second tied row']);
});

test('ahead-clock old confirmed message cannot become newest before history loads', () => {
  const old = { ...sourceRow('old', 'direct_message', 'direct_message', 'Earlier sent photo', true, false),
    happened_at: '2026-12-23T00:38:00Z', request_id: 'skewed' };
  const recent = { ...sourceRow('recent', 'direct_reply', 'direct_reply', 'Later publication', true, false),
    happened_at: '2026-12-23T00:41:00Z' };
  const intent = {
    kind: 'thread_intent' as const, id: 'thread-intent-skewed', scopeHash: 'fixture',
    createdAt: Date.parse('2026-12-23T00:43:00Z'), // device five minutes fast
    state: 'answered' as const, dispatchId: 'dispatch-skewed', transportStarted: true,
    intent: { protocol: 'composite_v2' as const, threadId: 'thread-a', requestId: 'skewed', input: old.text! },
  };
  const cursor = [recent.happened_at, recent.subject_id, recent.subject_kind, recent.subject_stream] as const;
  const latest = page([recent], cursor);
  const tree = (pages: ThreadView['pages']) => <ThreadBrowser selectedThreadId="thread-a"
    threads={[{ ...threads[0], pages, coveredConfirmed: new Set(['skewed']) }]} intents={[intent]} />;
  const view = render(tree([latest]));
  const beforePaging = screen.getByTestId('transcript-list').props.data.map((row: { text: string }) => row.text);
  view.rerender(tree([latest, page([old])]));
  expect(screen.getByTestId('transcript-list').props.data.map((row: { text: string }) => row.text))
    .toEqual(['Later publication', 'Earlier sent photo']);
  expect(beforePaging[0]).toEqual('Later publication');
});

test.each(['missing', 'empty', 'unresolved', 'recent-confirmed'] as const)('local projection survives %s before echo', mode => {
  const recent = { ...sourceRow('recent', 'direct_reply', 'direct_reply', 'Recent reply', true, false),
    happened_at: '2026-12-23T00:41:22Z' };
  const local = {
    kind: 'thread_intent' as const, id: 'thread-intent-local', scopeHash: 'fixture',
    createdAt: Date.parse(mode === 'recent-confirmed' ? '2026-12-23T00:42:00Z' : '2026-12-22T18:30:00Z'),
    transportStarted: true, ...(mode !== 'unresolved' ? { state: 'saved' as const, dispatchId: 'dispatch-local' } : {}),
    intent: { protocol: 'composite_v2' as const, threadId: 'thread-a', requestId: 'local', input: 'Local send' },
  };
  const cursor = [recent.happened_at, recent.subject_id, recent.subject_kind, recent.subject_stream] as const;
  const pages = mode === 'missing' ? undefined : mode === 'empty' ? [page([])] : [page([recent], cursor)];
  render(<ThreadBrowser selectedThreadId="thread-a" threads={[{ ...threads[0], pages }]} intents={[local]} />);
  expect(rendered('Local send')).toMatchObject({ id: 'thread-input-local' });
});

test('a confirmed local row stays last in chat regardless of an older unresolved preparation time', () => {
  const recent = { ...sourceRow('recent', 'direct_reply', 'direct_reply', 'Recent saved reply', true, false),
    happened_at: '2026-12-23T00:41:22Z' };
  const base = { kind: 'thread_intent' as const, scopeHash: 'fixture', transportStarted: true };
  const confirmed = { ...base, id: 'thread-intent-confirmed', createdAt: 2, state: 'saved' as const, dispatchId: 'dispatch',
    intent: { protocol: 'composite_v2' as const, threadId: 'thread-a', requestId: 'confirmed', input: 'Confirmed later send' } };
  const unresolved = { ...base, id: 'thread-intent-unresolved', createdAt: 1,
    intent: { protocol: 'composite_v2' as const, threadId: 'thread-a', requestId: 'unresolved', input: 'Older unresolved send' } };
  render(<ThreadBrowser selectedThreadId="thread-a" threads={[{ ...threads[0], pages: [page([recent])] }]} intents={[unresolved, confirmed]} />);
  expect(screen.getByTestId('transcript-list').props.data.map((row: {text: string}) => row.text))
    .toEqual(['Confirmed later send', 'Recent saved reply', 'Older unresolved send']);
  expect(rendered('Confirmed later send').timestamp).toBeUndefined();
});

test('an empty list says what it is: loading, settled, filtered or failed', () => {
  const view = render(<ThreadBrowser threads={[]} listState="loading" />);
  const texts = () => [/No threads yet/, /No threads here/].map(text => !!screen.queryByText(text));
  expect(screen.getByLabelText('Loading threads')).toBeTruthy();
  expect(screen.getByLabelText('Lane: All lanes')).toBeTruthy();
  expect(texts()).toEqual([false, false]);
  view.rerender(<ThreadBrowser threads={[]} listState="failed" />);
  expect(screen.queryByLabelText('Loading threads')).toBeNull();
  expect(texts()).toEqual([false, false]);
  view.rerender(<ThreadBrowser threads={[]} />);
  expect(texts()).toEqual([true, false]);
  view.rerender(<ThreadBrowser threads={[threads[0]]} listState="loading" />);
  expect(shownTitles()).toEqual(['Garden notes']);
  expect(screen.queryByLabelText('Loading threads')).toBeNull();
  fireEvent.press(screen.getByTestId('thread-list-lane'));
  fireEvent.press(screen.getByTestId('thread-lane-choice-none'));
  view.rerender(<ThreadBrowser threads={[threads[0]]} />);
  expect(texts()).toEqual([false, true]);
});

test('a lane name still being read is blank and cannot be chosen', () => {
  render(<ThreadBrowser threads={[{ ...threads[0], lane: '', laneTitle: undefined }]} />);
  expect(screen.queryByText(/No lane|Lane unavailable/)).toBeNull();
  fireEvent.press(screen.getByTestId('thread-list-lane'));
  expect(screen.getAllByRole('menuitem').map(item => item.props.accessibilityLabel)).toEqual(['All lanes, 1 thread', 'No lane, 0 threads']);
});

describe('the filter and order line', () => {
  const base = { ...threads[0], unread: false, waiting: false, messages: [] };
  const hour = (value: number) => new Date(Date.now() - value * 3_600_000).toISOString();
  const rows: ThreadView[] = [
    { ...base, id: 'ask-old', title: 'Ask old', waiting: true, laneId: 'music', lane: 'Music', laneTitle: 'Music', activity: hour(9), activityOrder: 5 },
    { ...base, id: 'ask-undated', title: 'Ask undated', waiting: true, laneId: null, lane: null, activity: '', activityOrder: 6 },
    { ...base, id: 'ask-new', title: 'Ask new', waiting: true, laneId: 'home', lane: 'Home', laneTitle: 'Home', activity: hour(8), activityOrder: 7 },
    { ...base, id: 'new', title: 'New', laneId: 'home', lane: 'Home', laneTitle: 'Home', activity: hour(1), activityOrder: 4 },
    { ...base, id: 'undated', title: 'Undated', laneId: 'home', lane: 'Home', laneTitle: 'Home', activity: '', activityOrder: 1 },
    { ...base, id: 'unknown-lane', title: 'Unknown lane', waiting: null, laneId: undefined, lane: 'Lane unavailable', activity: hour(2), activityOrder: 3 },
    { ...base, id: 'old', title: 'Old', laneId: 'home-two', lane: 'Home', laneTitle: 'Home', activity: hour(3), activityOrder: 2 },
  ];

  const unread = (from: readonly ThreadView[]) => from.map(row => ({ ...row, lane: row.laneId === null ? null : 'Lane unavailable', laneTitle: undefined }));

  test('Needs you stays first in both orders and a row without an activity time is last in each group', () => {
    render(<ThreadBrowser threads={rows} />);
    expect(screen.getByText('Needs you · 3')).toBeTruthy();
    expect(screen.queryByText('Latest activity')).toBeNull();
    expect(screen.queryByText('Attention unavailable')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Lanes' })).toBeNull();
    expect(shownTitles()).toEqual(['Ask new', 'Ask old', 'Ask undated', 'New', 'Unknown lane', 'Old', 'Undated']);
    fireEvent.press(screen.getByLabelText('Order: Newest first'));
    expect(screen.getByText('Oldest')).toBeTruthy();
    expect(shownTitles()).toEqual(['Ask old', 'Ask new', 'Ask undated', 'Old', 'Unknown lane', 'New', 'Undated']);
    fireEvent.press(screen.getByLabelText('Order: Oldest first'));
    expect(shownTitles()[0]).toBe('Ask new');
  });

  test('lanes are chosen by ID, and an unknown lane is not the same as no lane', () => {
    render(<ThreadBrowser threads={rows} />);
    fireEvent.press(screen.getByLabelText('Lane: All lanes'));
    expect(screen.getAllByRole('menuitem').map(item => item.props.accessibilityLabel))
      .toEqual(['All lanes, 7 threads', 'Home, 3 threads', 'Home, 1 thread', 'Music, 1 thread', 'No lane, 1 thread']);
    fireEvent.press(screen.getByTestId('thread-lane-choice-home-two'));
    expect(screen.queryByTestId('thread-lane-menu')).toBeNull();
    expect(shownTitles()).toEqual(['Old']);
    fireEvent.press(screen.getByLabelText('Lane: Home'));
    fireEvent.press(screen.getByTestId('thread-lane-choice-none'));
    expect(shownTitles()).toEqual(['Ask undated']);
    fireEvent.press(screen.getByLabelText('Lane: No lane'));
    fireEvent.press(screen.getByTestId('thread-lane-menu-dismiss'));
    expect(screen.queryByTestId('thread-lane-menu')).toBeNull();
    expect(shownTitles()).toEqual(['Ask undated']);
  });

  test('a chosen lane keeps its rows and its name while the lane names are read again', () => {
    const view = render(<ThreadBrowser threads={rows} />);
    fireEvent.press(screen.getByTestId('thread-list-lane'));
    fireEvent.press(screen.getByTestId('thread-lane-choice-music'));
    view.rerender(<ThreadBrowser threads={unread(rows)} />);
    expect(shownTitles()).toEqual(['Ask old']);
    expect(screen.getByLabelText('Lane: Music')).toBeTruthy();
    fireEvent.press(screen.getByTestId('thread-list-lane'));
    expect(screen.getAllByRole('menuitem').map(item => item.props.accessibilityLabel))
      .toEqual(['All lanes, 7 threads', 'Music, 1 thread', 'No lane, 1 thread']);
  });

  test('a chosen lane renamed on screen keeps the new name when the names are read again and when its last row leaves', () => {
    const position = createThreadListPosition();
    const list = (next: readonly ThreadView[]) => <ThreadBrowser threads={next} listPosition={position} />;
    const view = render(list(rows));
    fireEvent.press(screen.getByTestId('thread-list-lane'));
    fireEvent.press(screen.getByTestId('thread-lane-choice-music'));
    const renamed = rows.map(row => row.laneId === 'music' ? { ...row, lane: 'Recordings', laneTitle: 'Recordings' } : row);
    view.rerender(list(renamed));
    expect(screen.getByLabelText('Lane: Recordings')).toBeTruthy();
    view.rerender(list(unread(renamed)));
    expect(screen.getByLabelText('Lane: Recordings')).toBeTruthy();
    view.rerender(list(renamed.filter(row => row.laneId !== 'music')));
    expect(screen.getByLabelText('Lane: Recordings')).toBeTruthy();
    view.unmount();
    render(list([]));
    expect(screen.getByLabelText('Lane: Recordings')).toBeTruthy();
  });

  test('both buttons get a 44 point touch inside a line that still takes 30 points', () => {
    render(<ThreadBrowser threads={rows} />);
    for (const id of ['thread-list-lane', 'thread-list-order']) {
      const button = screen.getByTestId(id);
      let line = button.parent!;
      while (StyleSheet.flatten(line.props.style)?.zIndex === undefined) line = line.parent!;
      const { minHeight, marginVertical, paddingVertical } = StyleSheet.flatten(line.props.style);
      expect(minHeight + 2 * marginVertical).toBe(30);
      expect(button.props.hitSlop).toMatchObject({ top: paddingVertical, bottom: paddingVertical });
      expect(StyleSheet.flatten(button.props.style).minHeight + 2 * paddingVertical).toBe(44);
      expect(line.props.pointerEvents).toBe('box-none');
    }
  });

  test('a lane really titled Lane unavailable can be chosen', () => {
    render(<ThreadBrowser threads={[{ ...rows[0], lane: 'Lane unavailable', laneTitle: 'Lane unavailable' }, rows[5]]} />);
    fireEvent.press(screen.getByTestId('thread-list-lane'));
    fireEvent.press(screen.getByTestId('thread-lane-choice-music'));
    expect(shownTitles()).toEqual(['Ask old']);
    expect(screen.getByLabelText('Lane: Lane unavailable')).toBeTruthy();
  });

  test('a row holds title and time, then preview and lane, and leaves the lane out when one is chosen', () => {
    render(<ThreadBrowser threads={[{ ...rows[3], preview: 'Moved a slow song.', unread: true }]} />);
    const row = () => screen.getByLabelText('Open New');
    const texts = () => within(row()).getAllByText(/./).map(node => node.props.children);
    expect(texts()).toEqual(['New', 'Moved a slow song.', '1h', 'Home']);
    expect(within(row()).getByLabelText('Unread')).toBeTruthy();
    expect(StyleSheet.flatten(row().props.style).minHeight).toBe(54);
    expect(StyleSheet.flatten(within(row()).getByTestId('thread-mark').props.style)).toMatchObject({ width: 30, height: 30 });
    fireEvent.press(screen.getByTestId('thread-list-lane'));
    fireEvent.press(screen.getByTestId('thread-lane-choice-home'));
    expect(texts()).toEqual(['New', 'Moved a slow song.', '1h']);
  });

  test('refresh during a pull never feeds the pull back to the list or restores it after Back', () => {
    const position = createThreadListPosition();
    const view = render(<ThreadBrowser threads={rows} listPosition={position} />);
    const list = () => screen.getByTestId('thread-list-scroll');
    for (const y of [40, -220]) {
      fireEvent.scroll(list(), { nativeEvent: { contentOffset: { x: 0, y } } });
      view.rerender(<ThreadBrowser threads={[...rows]} listPosition={position} />);
      expect(list().props.contentOffset.y).toBe(0);
    }
    fireEvent.press(screen.getByLabelText('Open New'));
    fireEvent.press(screen.getByLabelText('Back to threads'));
    expect(list().props.contentOffset.y).toBe(0);
  });

  test('a shorter list limits the saved place when it returns and on the next pull', () => {
    const position = { ...createThreadListPosition(), offset: 540 };
    render(<ThreadBrowser threads={rows} listPosition={position} />);
    const list = screen.getByTestId('thread-list-scroll');
    const scroll = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
    try {
      fireEvent(list, 'layout', { nativeEvent: { layout: { height: 320 } } });
      fireEvent(list, 'contentSizeChange', 390, 400);
      expect(scroll).toHaveBeenCalledWith({ y: 80, animated: false });
      fireEvent.scroll(list, { nativeEvent: { contentOffset: { x: 0, y: 240 } } });
      expect(position.offset).toBe(80);
      fireEvent(list, 'contentSizeChange', 390, 216);
      expect(scroll).toHaveBeenLastCalledWith({ y: 0, animated: false });
      expect(position.offset).toBe(0);
    } finally { scroll.mockRestore(); }
  });

  test('the lane, the order and the place last through a visit to a thread and a new mount', () => {
    const position = createThreadListPosition();
    const pane = <ThreadBrowser threads={rows} listPosition={position} />;
    const view = render(pane);
    fireEvent.press(screen.getByLabelText('Order: Newest first'));
    fireEvent.press(screen.getByTestId('thread-list-lane'));
    fireEvent.press(screen.getByTestId('thread-lane-choice-home'));
    fireEvent.scroll(screen.getByTestId('thread-list-scroll'), { nativeEvent: { contentOffset: { x: 0, y: 64 } } });
    const check = () => {
      expect(screen.getByLabelText('Order: Oldest first')).toBeTruthy();
      expect(screen.getByLabelText('Lane: Home')).toBeTruthy();
      expect(screen.getByTestId('thread-list-scroll').props.contentOffset).toEqual({ x: 0, y: 64 });
      expect(shownTitles()).toEqual(['Ask new', 'New', 'Undated']);
    };
    fireEvent.press(screen.getByLabelText('Open New'));
    fireEvent.press(screen.getByLabelText('Back to threads'));
    check();
    view.unmount();
    render(pane);
    check();
    fireEvent.press(screen.getByTestId('thread-list-order'));
    expect(screen.getByTestId('thread-list-scroll').props.contentOffset).toEqual({ x: 0, y: 0 });
  });
});

test.each(['cosmic', 'dark', 'light'] as const)('the %s list uses theme attention, bounded progress and its own mark colour', theme => {
  const prior = getActiveTheme().name;
  setActiveTheme(theme);
  const long = 'Progress '.repeat(25);
  const view = render(<ThreadBrowser threads={[{ ...threads[0], waiting: true, preview: long }, { ...threads[1], waiting: false }]} />);
  try {
    expect(StyleSheet.flatten(screen.getByText('Needs you · 1').props.style).color).toBe(getActiveTheme().palette.amber);
    expect(screen.getByText(long).props.numberOfLines).toBe(1);
    expect(StyleSheet.flatten(screen.getAllByTestId('thread-mark')[0].props.style).backgroundColor)
      .toBe(theme === 'light' ? threads[0].lightColor : threads[0].color);
    const Starfield = require('../src/components/Starfield').default;
    expect(screen.UNSAFE_getByType(Starfield.type).children).toHaveLength(theme === 'cosmic' ? 1 : 0);
  } finally { view.unmount(); setActiveTheme(prior); }
});

test('only the current server-marked publication is overdue and reconnect clears a settled promise', async () => {
  const { act } = require('@testing-library/react-native');
  const stream = require('../src/services/pentacleStream');
  let generation = 1;
  let reconnect!: () => void;
  const snapshot = jest.spyOn(stream, 'voiceTransportSnapshot').mockImplementation(() => ({
    ready: true, socketGeneration: generation, scopeGeneration: 2,
  }));
  const subscribe = jest.spyOn(stream, 'observePentacleStream').mockImplementation((...args: unknown[]) => {
    reconnect = args[0] as () => void;
    return () => {};
  });
  const read = jest.spyOn(stream, 'readPromiseCheckins').mockResolvedValueOnce({
    as_of: '2030-01-01T00:00:00Z',
    checkins: [{ publication_key: 'p1', due_at: '2030-01-01T00:00:00Z', overdue: true }],
  }).mockResolvedValue({ checkins: [] });
  try {
    const rows = ['p1', 'p2'].map(key => sourceRow(key, 'publication', 'publication', key, true, false));
    render(<ThreadBrowser threads={[{ ...threads[0], pages: [page(rows)] }]} />);
    fireEvent.press(screen.getByLabelText('Open Garden notes'));
    await waitFor(() => expect(screen.getByText('Overdue')).toBeTruthy());
    expect(overdue('p1')).toBe(true);
    expect(overdue('p2')).toBe(false);
    expect(read).toHaveBeenCalledWith('thread', 'thread-a');
    await act(async () => { reconnect(); });
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => { generation++; reconnect(); });
    await waitFor(() => expect(screen.queryByText('Overdue')).toBeNull());
  } finally {
    read.mockRestore(); snapshot.mockRestore(); subscribe.mockRestore();
  }
});

test('read-only earlier history reads markers only from its verified composite', async () => {
  const { Chat } = require('../src/components/chat/Chat');
  const { ASSISTANT_STREAM_ID } = require('../src/services/assistantIdentity');
  const { hostChrome } = require('../app/pentacle/session/[streamId]');
  const stream = require('../src/services/pentacleStream');
  const snapshot = jest.spyOn(stream, 'voiceTransportSnapshot').mockImplementation(() => ({ ready: true }));
  const subscribe = jest.spyOn(stream, 'observePentacleStream').mockImplementation(() => () => {});
  const read = jest.spyOn(stream, 'readPromiseCheckins').mockResolvedValue({
    as_of: '2030-01-01T00:00:00Z',
    checkins: [{ publication_key: 'earlier', due_at: '2030-01-01T00:00:00Z', overdue: true }],
  });
  try {
    // A publication key belongs to its stream, so the same key elsewhere takes no mark.
    const foreign = sourceRow('earlier', 'publication', 'publication', 'Another promise', true, false);
    const row = { ...foreign, subject_stream: ASSISTANT_STREAM_ID, opening_words: 'Prior promise', text: 'Prior promise' };
    const view = render(<Chat source={{ readOnly: true, messages: [], pages: [page([row, foreign])], inlineHome: new Set() }}
      actions={{}} extras={{ chrome: hostChrome('fixture') }} />);
    await waitFor(() => expect(screen.getByText('Overdue')).toBeTruthy());
    expect(overdue('Prior promise')).toBe(true);
    expect(overdue('Another promise')).toBe(false);
    expect(read).toHaveBeenCalledWith('home', ASSISTANT_STREAM_ID);
    expect(screen.queryByLabelText('Message input')).toBeNull();
    view.unmount();
  } finally {
    read.mockRestore(); snapshot.mockRestore(); subscribe.mockRestore();
  }
});


test('a transient check-in timeout preserves a known flag only on the same authorized socket', async () => {
  const { renderHook, act } = require('@testing-library/react-native');
  const stream = require('../src/services/pentacleStream');
  const { usePromiseCheckins } = require('../src/hooks/usePromiseCheckins');
  jest.useFakeTimers();
  const snapshot = jest.spyOn(stream, 'voiceTransportSnapshot').mockReturnValue({
    ready: true, socketGeneration: 1, scopeGeneration: 2,
  });
  const subscribe = jest.spyOn(stream, 'observePentacleStream').mockReturnValue(() => {});
  const read = jest.spyOn(stream, 'readPromiseCheckins').mockResolvedValueOnce({
    as_of: '2030-01-01T00:00:00Z', checkins: [{ publication_key: 'p1', overdue: true }],
  }).mockRejectedValueOnce(new Error('Pentacle command timed out'))
    .mockRejectedValueOnce(new Error('Thread authorization changed'));
  try {
    const view = renderHook(() => usePromiseCheckins('thread', 'thread-a', ['p1']));
    await act(async () => {});
    expect(view.result.current.has('p1')).toBe(true);
    await act(async () => { jest.advanceTimersByTime(30000); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(view.result.current.has('p1')).toBe(true);
    await act(async () => { jest.advanceTimersByTime(30000); });
    expect(view.result.current.has('p1')).toBe(false);
    view.unmount();
  } finally {
    read.mockRestore(); subscribe.mockRestore(); snapshot.mockRestore(); jest.useRealTimers();
  }
});

test('a definitive refusal ends the check-in reads until the connection or the publications change', async () => {
  const { renderHook, act } = require('@testing-library/react-native');
  const stream = require('../src/services/pentacleStream');
  const { usePromiseCheckins } = require('../src/hooks/usePromiseCheckins');
  jest.useFakeTimers();
  const state = { ready: true, socketGeneration: 1 };
  const snapshot = jest.spyOn(stream, 'voiceTransportSnapshot').mockImplementation(() => ({ ...state }));
  const subscribe = jest.spyOn(stream, 'observePentacleStream').mockReturnValue(() => {});
  const refused = (code: string) => Object.assign(new Error('Thread request unavailable'), { code });
  const read = jest.spyOn(stream, 'readPromiseCheckins').mockResolvedValueOnce({
    as_of: '2030-01-01T00:00:00Z', checkins: [{ publication_key: 'p1', overdue: true }],
  }).mockRejectedValueOnce(refused('thread_ledger_unavailable')).mockRejectedValue(refused('thread_promise_unavailable'));
  const wait = () => act(async () => { await jest.advanceTimersByTimeAsync(120_000); });
  try {
    const view = renderHook((keys: string[]) => usePromiseCheckins('thread', 'a', keys), { initialProps: ['p1'] });
    await act(async () => {});
    expect([...view.result.current]).toEqual(['p1']);
    await wait();
    // The transient answer is asked again once. The definitive one is not.
    expect(read).toHaveBeenCalledTimes(3);
    expect([...view.result.current]).toEqual([]);
    await act(async () => { view.rerender(['p1', 'p2']); });
    await wait();
    expect(read).toHaveBeenCalledTimes(4);
    state.socketGeneration++;
    await act(async () => { view.rerender(['p1', 'p2']); });
    await wait();
    expect(read).toHaveBeenCalledTimes(5);
    view.unmount();
  } finally {
    read.mockRestore(); subscribe.mockRestore(); snapshot.mockRestore(); jest.useRealTimers();
  }
});

test.each(['thread','home'] as const)('same-socket %s history growth retains only visible overdue receipts', async kind => {
  const { renderHook, act } = require('@testing-library/react-native');
  const stream = require('../src/services/pentacleStream');
  const { usePromiseCheckins } = require('../src/hooks/usePromiseCheckins');
  jest.useFakeTimers();
  const state = {ready:true, scopeGeneration:1, socketGeneration:1};
  const snapshot = jest.spyOn(stream,'voiceTransportSnapshot').mockImplementation(() => ({...state}));
  const subscribe = jest.spyOn(stream,'observePentacleStream').mockReturnValue(() => {});
  const read = jest.spyOn(stream,'readPromiseCheckins').mockResolvedValueOnce({
    as_of:'2030-01-01T00:00:00Z', checkins:[{publication_key:'p1',overdue:true}],
  }).mockRejectedValue(new Error('Pentacle command timed out'));
  try {
    const view = renderHook((keys: string[]) => usePromiseCheckins(kind,'a',keys), {initialProps:['p1']});
    await act(async () => {});
    expect([...view.result.current]).toEqual(['p1']);
    for (const [keys, expected] of [[['p1','p2'],['p1']], [['p2'],[]], [['p1','p2'],['p1']]]) {
      await act(async () => { view.rerender(keys); });
      expect([...view.result.current]).toEqual(expected);
    }
    state.scopeGeneration++;
    await act(async () => { view.rerender(['p1']); });
    expect([...view.result.current]).toEqual([]);
    view.unmount();
  } finally {
    read.mockRestore(); subscribe.mockRestore(); snapshot.mockRestore(); jest.useRealTimers();
  }
});

test.each(['thread','home'] as const)('a late %s marker response loses to a delay, settlement and logout', async kind => {
  const { renderHook, act } = require('@testing-library/react-native');
  const stream = require('../src/services/pentacleStream');
  const { usePromiseCheckins } = require('../src/hooks/usePromiseCheckins');
  const state = {ready:true, serverIdentity:'host', credentialId:'a', scopeGeneration:1, socketGeneration:1};
  const snapshot = jest.spyOn(stream,'voiceTransportSnapshot').mockImplementation(() => ({...state}));
  let refresh!: () => void;
  const subscribe = jest.spyOn(stream,'observePentacleStream').mockImplementation((...args: unknown[]) => {
    refresh = args[0] as () => void;
    return () => {};
  });
  const due = {as_of:'2030-01-01T00:00:00Z', checkins:[{publication_key:'p1',overdue:true}]};
  let settle!: (response: typeof due) => void;
  const read = jest.spyOn(stream,'readPromiseCheckins').mockResolvedValueOnce(due)
    .mockImplementationOnce(() => new Promise(resolve => { settle = resolve; }))
    .mockResolvedValueOnce({...due, checkins:[{publication_key:'p2',overdue:false,due_at:'2030-01-02T00:00:00Z'}]})
    .mockResolvedValueOnce(due).mockResolvedValueOnce({...due,checkins:[]})
    .mockResolvedValueOnce(due).mockRejectedValue(new Error('Pentacle command timed out'));
  try {
    const view = renderHook((keys: string[]) => usePromiseCheckins(kind,'a',keys), {initialProps:['p1']});
    await act(async () => {});
    expect([...view.result.current]).toEqual(['p1']);
    const change = async (keys: string[]) => { await act(async () => { view.rerender(keys); }); };
    await change(['p1','other']);
    await change(['p1','p2']);
    await act(async () => { settle(due); });
    expect([...view.result.current]).toEqual([]);
    await change(['p1']);
    expect([...view.result.current]).toEqual(['p1']);
    await change(['p1','final']);
    expect([...view.result.current]).toEqual([]);
    await change(['p1']);
    expect([...view.result.current]).toEqual(['p1']);
    await act(async () => { state.credentialId='b'; refresh(); });
    expect([...view.result.current]).toEqual([]);
    await act(async () => { state.ready=false; refresh(); });
    expect([...view.result.current]).toEqual([]);
    view.unmount();
  } finally {
    read.mockRestore(); subscribe.mockRestore(); snapshot.mockRestore();
  }
});
