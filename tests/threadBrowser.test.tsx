import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThreadBrowser, type ThreadView } from '../src/components/threads/ThreadBrowser';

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

const sourceRow = (id: string, kind: string, entryKind: string, text: string, fullText: boolean, sourceMissing: boolean) => ({
  subject_id: id, subject_kind: kind, subject_stream: 'fixture:source', entry_kind: entryKind,
  happened_at: '2026-01-01T00:00:00Z', author: ['direct_reply', 'operator_message', 'direct_message', 'publication'].includes(kind) && entryKind !== 'delivery' ? 'Fixture author' : '', opening_words: text, detail: '',
  source_missing: sourceMissing, pointer: {}, ...(fullText ? { full_text: true, text } : {}),
});
const page = (entries: ReturnType<typeof sourceRow>[], next_key: readonly [string, string, string, string] | null = null) =>
  ({ type: 'thread_ledger.timeline.ok' as const, entries, next_key });

const threads: ThreadView[] = [
  { id: 'thread-a', title: 'Garden notes', lane: 'Projects', mark: 'M2 10c2.5-6 4.5-6 6 0s3.5 6 6 0', color: '#baa0ff', lightColor: '#960ee7', preview: 'Plants are ready.', activity: '10:00', activityOrder: 1, unread: true, messages: [{ id: 'a1', kind: 'input', text: 'How is the garden?' }, { id: 'a2', kind: 'reply', text: 'The plants are ready.' }] },
  { id: 'thread-b', title: 'Travel notes', lane: null, mark: 'M2 11l3.5-6 3 5 3-5 2.5 4', color: '#fd962c', lightColor: '#753f30', preview: 'Tickets are ready.', activity: '11:00', activityOrder: 2, messages: [{ id: 'b1', kind: 'reply', text: 'The tickets are ready.' }] },
];

test('opens the selected existing thread and returns to the list', () => {
  render(<ThreadBrowser threads={threads} />);
  expect(screen.getByText('NO LANE')).toBeTruthy();
  expect(screen.getByText('PROJECTS')).toBeTruthy();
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

test('switches grouping and stops displaying a thread removed by its caller', () => {
  const view = render(<ThreadBrowser threads={threads} />);
  fireEvent.press(screen.getByText('RECENT'));
  expect(screen.queryByText('NO LANE')).toBeNull();
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  view.rerender(<ThreadBrowser threads={[threads[1]]} />);
  expect(screen.queryByText('The plants are ready.')).toBeNull();
  expect(screen.getByLabelText('Open Travel notes')).toBeTruthy();
});


test('older page requests retain the selected thread and its service cursor', () => {
  const nextKey = ['2026-01-01T00:00:00Z', 'subject-a', 'direct_message', 'fixture:source'] as const;
  const onLoadEarlier = jest.fn();
  const fixture: ThreadView[] = [{ ...threads[0], pages: [page([sourceRow('subject-a', 'direct_message', 'direct_message', 'First page', true, false)], nextKey)] }, threads[1]];
  const view = render(<ThreadBrowser threads={fixture} onLoadEarlier={onLoadEarlier} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  fireEvent.press(screen.getByText('Load earlier messages'));
  expect(onLoadEarlier).toHaveBeenCalledWith('thread-a', nextKey);
  view.rerender(<ThreadBrowser threads={[{ ...fixture[0], pages: [...fixture[0].pages!, page([sourceRow('old', 'direct_reply', 'direct_reply', 'Earlier', true, false)])] }, fixture[1]]} onLoadEarlier={onLoadEarlier} />);
  expect(screen.getByText('First page')).toBeTruthy();
  expect(screen.getByText('Earlier')).toBeTruthy();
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
  expect(screen.getAllByText('Preview')).toHaveLength(2);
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
  const { ThreadTranscript } = require('../src/components/threads/ThreadTranscript');
  const stream = require('../src/services/pentacleStream');
  const selector = jest.spyOn(stream, 'usePentacleStreamSelectorWhen').mockImplementation((_, select: any) =>
    select({ sessions: [{ stream_id: 'hostb:work', session_generation: 'current', host: 'hostb' }] }));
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
    const chrome = () => screen.UNSAFE_getByType(ThreadTranscript).props.chrome;
    expect(chrome()).toEqual({ ...hostChrome('hostb'), title: 'Garden notes' });
    mounted.unmount();
    await open('previous');
    expect(chrome()).toEqual({ ...hostChrome(''), title: 'Garden notes' });
  } finally { selector.mockRestore(); }
});
