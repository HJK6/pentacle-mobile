import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThreadMenu } from '../src/components/threads/ThreadMenu';
import ChatActionSheet from '../src/components/ChatActionSheet';

jest.mock('../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../src/components/voice/VoiceRecordingOverlay', () => () => null);
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));

const manage = { canDelete: true, rename: jest.fn(), archive: jest.fn() };

test('thread choices are individual buttons and escape dismisses without a request', () => {
  const cover = jest.fn();
  render(<ThreadMenu title="One" manage={manage} onCover={cover} />);
  fireEvent.press(screen.getByLabelText('Thread options'));
  const rename = screen.getByRole('button', { name: 'Rename thread' });
  for (let p = rename.parent; p; p = p.parent) {
    if (typeof p.type === 'string') expect(p.props.accessible).not.toBe(true);
  }
  fireEvent(rename, 'accessibilityEscape');
  expect(screen.queryByText('Rename')).toBeNull();
  expect(cover.mock.calls).toEqual([[true], [false]]);
  expect(manage.rename).not.toHaveBeenCalled();
  expect(manage.archive).not.toHaveBeenCalled();
});

test('ordinary chat menus stay independent of thread actions', () => {
  render(<ChatActionSheet visible onRename={jest.fn()} onDelete={jest.fn()} onClose={jest.fn()} />);
  expect(screen.queryByText('Change agent')).toBeNull();
  expect(screen.getByLabelText('Rename chat')).toBeEnabled();
  expect(screen.getByLabelText('Delete chat')).toBeEnabled();
});

test('Change agent precedes Rename and Delete, and stays disabled while busy', () => {
  const change = { start: jest.fn(), visible: false, disabled: true, modal: null };
  const props = { title: 'First', manage, onCover: jest.fn() };
  const view = render(<ThreadMenu {...props} change={change} />);
  fireEvent.press(screen.getByLabelText('Thread options'));
  expect(screen.getAllByRole('button').map(node => node.props.accessibilityLabel).filter(name => name !== 'Thread options'))
    .toEqual(['Change agent', 'Rename thread', 'Delete thread', 'Cancel']);
  const action = screen.getByRole('button', { name: 'Change agent' });
  expect(action).toBeDisabled();
  fireEvent.press(action);
  expect(change.start).not.toHaveBeenCalled();
  view.rerender(<ThreadMenu {...props} />);
  expect(screen.queryByText('Change agent')).toBeNull();
  expect(screen.getByLabelText('Rename thread')).toBeEnabled();
});
