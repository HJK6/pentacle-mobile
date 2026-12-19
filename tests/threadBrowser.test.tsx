import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThreadBrowser, type ThreadView } from '../src/components/threads/ThreadBrowser';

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
