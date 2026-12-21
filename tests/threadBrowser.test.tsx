import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { ThreadBrowser, type ThreadView } from '../src/components/threads/ThreadBrowser';

jest.mock('../app/pentacle/session/[streamId]', () => ({
  TranscriptRow: ({ item }: { item: { text: string; kind: string; label: string; threadSourcePointer?: Record<string, unknown> } }) => require('react').createElement(require('react-native').Text, { accessibilityLabel: `${item.kind}: ${item.label}`, accessibilityHint: item.threadSourcePointer ? JSON.stringify(item.threadSourcePointer) : undefined }, item.text),
  transcriptSelectionRows: () => [],
}));
jest.mock('../src/components/MessageSelectableText', () => ({ TranscriptSelectionHost: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../src/hooks/useTranscriptExtendedSelection', () => ({ useTranscriptExtendedSelection: () => ({ clearRequest: 0, onExtendedSelection: jest.fn(), onExtendedSelectionCopy: jest.fn() }) }));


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
  expect(screen.getByLabelText('Message Garden notes').props.editable).toBe(false);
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
  expect(screen.getByLabelText('SYSTEM: Thread event').props.children).toBe('Thread renamed');
  expect(screen.queryByLabelText('ASSIST: Assistant')).toBeNull();
});

test('delivery remains activity and missing source takes precedence over preview labels', () => {
  const fixture: ThreadView[] = [{ ...threads[0], pages: [page([
    sourceRow('other', 'publication', 'delivery', 'Publication activity', false, false),
    sourceRow('delivery', 'delivery', 'delivery', 'Delivery pending', false, false),
    sourceRow('input', 'operator_message', 'operator_message', 'Input preview', false, false),
    sourceRow('publication', 'publication', 'publication', 'Publication preview', false, false),
    sourceRow('missing', 'publication', 'publication', 'Unavailable', false, true),
  ])] }];
  render(<ThreadBrowser threads={fixture} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(screen.getByText('Delivery pending').props.accessibilityLabel).toBe('SYSTEM: Thread event');
  expect(screen.getByText('Publication activity').props.accessibilityLabel).toBe('SYSTEM: Thread event');
  expect(screen.getByText('Input preview').props.accessibilityLabel).toBe('USER: Fixture author');
  expect(screen.getByText('Publication preview').props.accessibilityLabel).toBe('ASSIST: Fixture author');
  expect(screen.getAllByText('Preview')).toHaveLength(2);
  expect(screen.getAllByText('Source unavailable')).toHaveLength(1);
});


test('controlled navigation keeps the original thread identity through refresh and back', () => {
  const onSelectThread = jest.fn();
  const view = render(<ThreadBrowser threads={threads} selectedThreadId="thread-a" onSelectThread={onSelectThread} />);
  expect(screen.getByText('How is the garden?')).toBeTruthy();
  view.rerender(<ThreadBrowser threads={[{ ...threads[0], title: 'Renamed garden' }, threads[1]]} selectedThreadId="thread-a" onSelectThread={onSelectThread} />);
  expect(screen.getByText('How is the garden?')).toBeTruthy();
  expect(screen.getByLabelText('Message Renamed garden')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Back to threads'));
  expect(onSelectThread).toHaveBeenCalledWith(null);
  view.rerender(<ThreadBrowser threads={threads} selectedThreadId={null} onSelectThread={onSelectThread} />);
  expect(screen.getByLabelText('Open Garden notes')).toBeTruthy();
});


test('controlled drafts stay bound to their selected thread and never submit on navigation', () => {
  const onDraftChange = jest.fn();
  const drafts = { 'thread-a': 'Private A', 'thread-b': 'Private B' };
  const view = render(<ThreadBrowser threads={threads} selectedThreadId="thread-a" drafts={drafts} onDraftChange={onDraftChange} />);
  expect(screen.getByLabelText('Message Garden notes').props.value).toBe('Private A');
  fireEvent.changeText(screen.getByLabelText('Message Garden notes'), 'Edited A');
  expect(onDraftChange).toHaveBeenCalledWith('thread-a', 'Edited A');
  view.rerender(<ThreadBrowser threads={threads} selectedThreadId="thread-b" drafts={drafts} onDraftChange={onDraftChange} />);
  expect(screen.getByLabelText('Message Travel notes').props.value).toBe('Private B');
  expect(onDraftChange).toHaveBeenCalledTimes(1);
});


test('a decoded source pointer stays attached to its rendered transcript row', () => {
  const row = { ...sourceRow('reply-a', 'direct_reply', 'direct_reply', 'Exact reply', true, false), pointer: { event_id: 'fixture-event', stream_id: 'fixture:source' } };
  render(<ThreadBrowser threads={[{ ...threads[0], pages: [page([row])] }]} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(screen.getByText('Exact reply').props.accessibilityHint).toBe(JSON.stringify(row.pointer));
});


test('timeline activity retains a server-supplied author', () => {
  const row = { ...sourceRow('event-author', 'thread_event', 'thread_event', 'A thread update', false, false), author: 'Fixture editor' };
  render(<ThreadBrowser threads={[{ ...threads[0], pages: [page([row])] }]} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(screen.getByText('A thread update').props.accessibilityLabel).toBe('SYSTEM: Fixture editor');
});

test('keyboard show raises the composer while keeping input and send available', () => {
  const { Keyboard, Platform, StyleSheet } = require('react-native');
  const callbacks: Record<string, (event: any) => void> = {};
  const spy = jest.spyOn(Keyboard, 'addListener').mockImplementation((...args: unknown[]) => { const [name, listener] = args as [string, (event: any) => void]; callbacks[name] = listener; return { remove: jest.fn() }; });
  const select = jest.fn(), send = jest.fn();
  const view = render(<ThreadBrowser threads={threads} selectedThreadId="thread-a" onSelectThread={select} drafts={{ 'thread-a': 'Ready to send' }} onDraftChange={jest.fn()} onSend={send} sendEnabled />);
  const eventName = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
  require('@testing-library/react-native').act(() => callbacks[eventName]({ endCoordinates: { height: 300 } }));
  expect(StyleSheet.flatten(screen.getByTestId('thread-composer-wrap').props.style).bottom).toBe(300);
  expect(screen.getByLabelText('Message Garden notes').props.editable).toBe(true);
  expect(screen.getByLabelText('Send message').props.accessibilityState.disabled).toBe(false);
  fireEvent.press(screen.getByLabelText('Back to threads'));
  expect(select).toHaveBeenCalledTimes(1);
  expect(select).toHaveBeenCalledWith(null);
  expect(send).not.toHaveBeenCalled();
  view.unmount(); spy.mockRestore();
});

test('overlapping replies are labeled only by their matching request IDs', () => {
  const first = { ...sourceRow('input-a', 'direct_message', 'direct_message', 'Question A', true, false), request_id: 'request-a' };
  const second = { ...sourceRow('input-b', 'direct_message', 'direct_message', 'Question B', true, false), request_id: 'request-b' };
  const answerB = { ...sourceRow('reply-b', 'direct_reply', 'direct_reply', 'Answer B', true, false), request_id: 'request-b' };
  const answerA = { ...sourceRow('reply-a', 'direct_reply', 'direct_reply', 'Answer A', true, false), request_id: 'request-a' };
  const intent = (requestId: string, input: string, createdAt: number) => ({ kind: 'thread_intent' as const, id: `thread-intent-${requestId}`, scopeHash: 'fixture', createdAt, transportStarted: true, state: 'answered' as const, dispatchId: `dispatch-${requestId}`, intent: { threadId: 'thread-a', requestId, input, expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } } });
  render(<ThreadBrowser threads={[{ ...threads[0], pages: [page([answerA, answerB, second, first])] }]} intents={[intent('request-a', 'Question A', 1), intent('request-b', 'Question B', 2)]} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(within(screen.getByText('Reply to message 1').parent!.parent!).getByText('Answer A')).toBeTruthy();
  expect(within(screen.getByText('Reply to message 2').parent!.parent!).getByText('Answer B')).toBeTruthy();
  expect(screen.getByText('Message 1 · Settled')).toBeTruthy();
  expect(screen.getByText('Message 2 · Settled')).toBeTruthy();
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
  expect(within(screen.getByText('Reply to message 1').parent!.parent!).getByText('External answer A')).toBeTruthy();
  expect(within(screen.getByText('Reply to message 2').parent!.parent!).getByText('External answer B')).toBeTruthy();
  expect(screen.queryByText('Reply to message 3')).toBeNull();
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
  expect(screen.queryByText('Reply to message 1')).toBeNull();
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
