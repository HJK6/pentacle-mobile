import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThreadBrowser, type ThreadView } from '../src/components/threads/ThreadBrowser';

jest.mock('../app/pentacle/session/[streamId]', () => ({
  TranscriptRow: ({ item }: { item: { text: string; kind: string; label: string } }) => require('react').createElement(require('react-native').Text, { accessibilityLabel: `${item.kind}: ${item.label}` }, item.text),
  transcriptSelectionRows: () => [],
}));
jest.mock('../src/components/MessageSelectableText', () => ({ TranscriptSelectionHost: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../src/hooks/useTranscriptExtendedSelection', () => ({ useTranscriptExtendedSelection: () => ({ clearRequest: 0, onExtendedSelection: jest.fn(), onExtendedSelectionCopy: jest.fn() }) }));

const threads: ThreadView[] = [
  { id: 'thread-a', title: 'Garden notes', lane: 'Projects', mark: '∿', color: '#baa0ff', lightColor: '#960ee7', preview: 'Plants are ready.', activity: '10:00', activityOrder: 1, unread: true, messages: [{ id: 'a1', kind: 'input', text: 'How is the garden?' }, { id: 'a2', kind: 'reply', text: 'The plants are ready.' }] },
  { id: 'thread-b', title: 'Travel notes', lane: null, mark: '⌃', color: '#fd962c', lightColor: '#753f30', preview: 'Tickets are ready.', activity: '11:00', activityOrder: 2, messages: [{ id: 'b1', kind: 'reply', text: 'The tickets are ready.' }] },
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
  const nextKey = ['2026-01-01T00:00:00Z', 'subject-a', 'direct_message', 'fixture:source'];
  const onLoadEarlier = jest.fn();
  const fixture: ThreadView[] = [{ ...threads[0], pages: [{ entries: [{ id: 'subject-a', kind: 'direct_message', entryKind: 'direct_message', happenedAt: '2026-01-01T00:00:00Z', text: 'First page', fullText: true, sourceMissing: false }], nextKey }] }, threads[1]];
  const view = render(<ThreadBrowser threads={fixture} onLoadEarlier={onLoadEarlier} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  fireEvent.press(screen.getByText('Load earlier messages'));
  expect(onLoadEarlier).toHaveBeenCalledWith('thread-a', nextKey);
  view.rerender(<ThreadBrowser threads={[{ ...fixture[0], pages: [...fixture[0].pages!, { entries: [{ id: 'old', kind: 'direct_reply', entryKind: 'direct_reply', happenedAt: '2025-01-01T00:00:00Z', text: 'Earlier', fullText: true, sourceMissing: false }], nextKey: null }] }, fixture[1]]} onLoadEarlier={onLoadEarlier} />);
  expect(screen.getByText('First page')).toBeTruthy();
  expect(screen.getByText('Earlier')).toBeTruthy();
  expect(screen.queryByText('Load earlier messages')).toBeNull();
});


test('thread lifecycle events remain system events in the transcript', () => {
  const fixture: ThreadView[] = [{ ...threads[0], pages: [{ entries: [{ id: 'event-a', kind: 'thread_event', entryKind: 'thread_event', happenedAt: '2026-01-01T00:00:00Z', text: 'Thread renamed', fullText: false, sourceMissing: false }], nextKey: null }] }];
  render(<ThreadBrowser threads={fixture} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(screen.getByLabelText('SYSTEM: Thread event').props.children).toBe('Thread renamed');
  expect(screen.queryByLabelText('ASSIST: Assistant')).toBeNull();
});

test('delivery remains activity and missing source takes precedence over preview labels', () => {
  const fixture: ThreadView[] = [{ ...threads[0], pages: [{ entries: [
    { id: 'other', kind: 'publication', entryKind: 'delivery', happenedAt: '2026-01-01T00:00:04Z', text: 'Publication activity', fullText: false, sourceMissing: false },
    { id: 'delivery', kind: 'delivery', entryKind: 'delivery', happenedAt: '2026-01-01T00:00:03Z', text: 'Delivery pending', fullText: false, sourceMissing: false },
    { id: 'input', kind: 'operator_message', entryKind: 'operator_message', happenedAt: '2026-01-01T00:00:02Z', text: 'Input preview', fullText: false, sourceMissing: false },
    { id: 'publication', kind: 'publication', entryKind: 'publication', happenedAt: '2026-01-01T00:00:01Z', text: 'Publication preview', fullText: false, sourceMissing: false },
    { id: 'missing', kind: 'publication', entryKind: 'publication', happenedAt: '2026-01-01T00:00:00Z', text: 'Unavailable', fullText: false, sourceMissing: true },
  ], nextKey: null }] }];
  render(<ThreadBrowser threads={fixture} />);
  fireEvent.press(screen.getByLabelText('Open Garden notes'));
  expect(screen.getByText('Delivery pending').props.accessibilityLabel).toBe('SYSTEM: Thread event');
  expect(screen.getByText('Publication activity').props.accessibilityLabel).toBe('SYSTEM: Thread event');
  expect(screen.getByText('Input preview').props.accessibilityLabel).toBe('USER: You');
  expect(screen.getByText('Publication preview').props.accessibilityLabel).toBe('ASSIST: Assistant');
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
