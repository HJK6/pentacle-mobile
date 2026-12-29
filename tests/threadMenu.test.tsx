import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, StyleSheet } from 'react-native';
import ThreadsScreen from '../app/(tabs)/threads';

const mockData = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const mockSocket = { ready: true, socketGeneration: 1, scopeGeneration: 1 };
const mockRead = jest.fn();
const mockManage = jest.fn();
let mockUuid = 0;
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => ({}) }));
jest.mock('expo-modules-core', () => ({ ...jest.requireActual('expo-modules-core'), uuid: { v4: () => String(++mockUuid) } }));
jest.mock('../src/services/pentacleStream', () => ({
  voiceTransportSnapshot: () => mockSocket, subscribeVoiceTransport: () => () => {}, observePentacleStream: () => () => {},
  subscribeAssistantOriginsChanged: () => () => {},
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (state: any) => unknown) => select({ sessions: [], notifications: [], workLanes: null }),
  useThreadLaneInventoryCurrent: () => false,
  readThreadLedger: (...args: unknown[]) => mockRead(...args),
  manageThread: (...args: unknown[]) => mockManage(...args),
  readLatestThreadTimeline: async (id: string, requestId: string) => ({ page: await mockRead({ type: 'thread_ledger.timeline', thread: id, full: true }, requestId), coveredConfirmed: new Set<string>() }),
  createThreadSendBinding: async () => ({ isCurrent: () => false }),
  bindThreadOpening: async () => ({}),
}));
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(), getItemAsync: jest.fn().mockResolvedValue(null), setItemAsync: jest.fn(),
}));

const lead = { stream_id: 'fixture:agent', generation: 'one' };
const id = mockData.show.thread_id;
let service: { title: string; state: string; revision: string; lead: typeof lead | null; archive_protocol?: string };
const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
const refuse = (code: string) => Object.assign(new Error('Thread request unavailable'), { code });

beforeEach(() => {
  service = { title: 'Existing', state: 'open', revision: 'r1', lead, archive_protocol: 'thread_archive_v1' };
  alert.mockClear();
  mockManage.mockReset();
  mockRead.mockReset().mockImplementation(async (payload: { type: string }) => {
    if (payload.type === 'thread_ledger.thread.list') return { ...mockData.list,
      threads: mockData.list.threads.filter((row: any) => row.thread_id !== id || service.state === 'open').map((row: any) => row.thread_id === id ? { ...row, title: service.title } : row) };
    if (payload.type === 'thread_ledger.thread.show') return { ...mockData.show, ...service };
    if (payload.type === 'thread_ledger.timeline') return mockData.timeline;
    throw new Error('Unavailable');
  });
});

async function open() {
  render(<ThreadsScreen />);
  fireEvent.press(await screen.findByLabelText('Open Existing'));
  return screen.findByTestId('thread-menu-button');
}
const menu = (name: string) => { fireEvent.press(screen.getByTestId('thread-menu-button')); fireEvent.press(screen.getByRole('button', { name })); };
async function confirm() {
  menu('Delete thread');
  const buttons = alert.mock.calls.at(-1)![2]!;
  await act(async () => { buttons.find(button => button.text === 'Delete')!.onPress!(); });
}
const requests = () => mockManage.mock.calls.map(([payload, requestId]) => ({ ...payload, requestId }));

test('the header ends with Status and then the vertical dots, also beside a long title', async () => {
  service.title = 'A very long thread title that does not fit beside the controls of a narrow phone';
  render(<ThreadsScreen />);
  fireEvent.press(await screen.findByLabelText(`Open ${service.title}`));
  const button = await screen.findByTestId('thread-menu-button');
  const labels = screen.getAllByRole('button').map(node => node.props.accessibilityLabel);
  expect(labels.indexOf('Thread options')).toBe(labels.indexOf('Status') + 1);
  expect(StyleSheet.flatten(button.props.style)).toMatchObject({ width: 30, minHeight: 44 });
  expect(screen.getByText(service.title).props.numberOfLines).toBe(1);
  const status = screen.getByRole('button', { name: 'Status' });
  expect(screen.queryByText('Status')).toBeNull();
  expect(StyleSheet.flatten(status.props.style)).toMatchObject({ width: 44, minHeight: 44 });
  expect(screen.getByTestId('thread-status-checklist')).toBeTruthy();
  fireEvent.press(status);
  expect(screen.getByTestId('thread-status-checklist')).toBeTruthy();
  expect(screen.queryByTestId('chat-action-sheet')).toBeNull();
});

test('the menu offers Rename and Delete and nothing else', async () => {
  fireEvent.press(await open());
  expect(screen.getAllByTestId(/^chat-action-(?!sheet)/).map(row => row.props.testID))
    .toEqual(['chat-action-rename', 'chat-action-delete', 'chat-action-cancel']);
  fireEvent.press(screen.getByTestId('chat-action-cancel'));
  expect(screen.queryByTestId('chat-action-rename')).toBeNull();
  expect(mockManage).not.toHaveBeenCalled();
});

test('Rename starts from the current title, saves once and shows the saved title in the header and the list', async () => {
  await open();
  menu('Rename thread');
  expect(screen.getByTestId('rename-chat-input').props.value).toBe('Existing');
  mockManage.mockImplementation(async payload => { service.title = payload.title; service.revision = 'r2'; });
  fireEvent.changeText(screen.getByTestId('rename-chat-input'), ' Garden plan ');
  await act(async () => { fireEvent.press(screen.getByLabelText('Save thread name')); });
  expect(requests()).toEqual([{ type: 'thread_ledger.thread.rename', thread_id: id, title: 'Garden plan', requestId: expect.any(String) }]);
  expect(await screen.findByText('Garden plan')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Back to threads'));
  expect(await screen.findByLabelText('Open Garden plan')).toBeTruthy();
});

test('cancelling Rename or Delete sends nothing', async () => {
  await open();
  menu('Rename thread');
  fireEvent.changeText(screen.getByTestId('rename-chat-input'), 'Something else');
  fireEvent.press(screen.getByLabelText('Cancel rename'));
  menu('Delete thread');
  const [title, message, buttons] = alert.mock.calls.at(-1)!;
  expect(title).toBe('Delete thread?');
  expect(message).toContain('history is kept');
  expect(buttons!.map(button => [button.text, button.style])).toEqual([['Cancel', 'cancel'], ['Delete', 'destructive']]);
  buttons![0].onPress?.();
  expect(mockManage).not.toHaveBeenCalled();
  expect(screen.getByText('Existing')).toBeTruthy();
});

test('Delete names the revision and the agent it was shown, then leaves the thread and the list', async () => {
  await open();
  mockManage.mockImplementation(async () => { service.state = 'finished'; });
  await confirm();
  expect(requests()).toEqual([{ type: 'thread_ledger.thread.archive.v1', thread_id: id, expected_revision: 'r1', expected_lead: lead, requestId: expect.any(String) }]);
  await waitFor(() => expect(screen.getByRole('header', { name: 'Threads' })).toBeTruthy());
  expect(screen.queryByLabelText('Open Existing')).toBeNull();
});

test('a thread without an agent is archived without naming one', async () => {
  service.lead = null;
  await open();
  await confirm();
  expect(requests()).toEqual([expect.objectContaining({ expected_lead: null })]);
});

test('an agent that changed after the person asked is never closed', async () => {
  await open();
  menu('Delete thread');
  service.lead = { ...lead, generation: 'two' };
  await act(async () => { alert.mock.calls.at(-1)![2]![1].onPress!(); });
  expect(mockManage).not.toHaveBeenCalled();
  expect(alert).toHaveBeenLastCalledWith('Thread not deleted', 'This thread just changed. Check it, then try again.');
  expect(screen.getByText('Existing')).toBeTruthy();
});

test.each([
  ['thread_pending_reply', 'still waits for its answer'], ['thread_question_pending', 'Answer it first'],
  ['thread_replacement_pending', 'changing its agent'], ['thread_accountable_lane_open', 'open work'],
  ['thread_close_unsettled', 'points of this thread to settle'],
  ['server_overloaded', 'right now. Nothing changed'],
])('a refused Delete says why and keeps the thread open (%s)', async (code, words) => {
  await open();
  mockManage.mockRejectedValue(refuse(code));
  await confirm();
  await waitFor(() => expect(alert).toHaveBeenLastCalledWith('Thread not deleted', expect.stringContaining(words)));
  expect(screen.getByTestId('thread-menu-button')).toBeEnabled();
  await confirm();
  const [first, second] = requests();
  expect(second.requestId).not.toBe(first.requestId);
});

test('after a lost answer the same request is asked again while the thread is unchanged', async () => {
  await open();
  mockManage.mockRejectedValueOnce(new Error('Pentacle command timed out')).mockResolvedValueOnce(undefined);
  await confirm();
  await waitFor(() => expect(alert).toHaveBeenLastCalledWith('Delete not confirmed', expect.stringContaining('Could not confirm')));
  await confirm();
  const [first, second] = requests();
  expect(second).toEqual(first);
  await waitFor(() => expect(screen.getByRole('header', { name: 'Threads' })).toBeTruthy());
});

test('after a lost answer that had worked nothing is sent again', async () => {
  await open();
  mockManage.mockRejectedValueOnce(new Error('Pentacle command timed out'));
  await confirm();
  await waitFor(() => expect(alert).toHaveBeenLastCalledWith('Delete not confirmed', expect.any(String)));
  service.revision = 'r9'; service.state = 'finished'; service.lead = null;
  await confirm();
  expect(requests()).toHaveLength(1);
  await waitFor(() => expect(screen.getByRole('header', { name: 'Threads' })).toBeTruthy());
});

test('a thread reopened after a lost answer gets a new request', async () => {
  await open();
  mockManage.mockRejectedValueOnce(new Error('Pentacle command timed out')).mockResolvedValue(undefined);
  await confirm();
  await waitFor(() => expect(alert).toHaveBeenLastCalledWith('Delete not confirmed', expect.any(String)));
  service.revision = 'r5';
  await confirm();
  const [first, second] = requests();
  expect(second).toMatchObject({ expected_revision: 'r5', expected_lead: lead });
  expect(second.requestId).not.toBe(first.requestId);
});

test('an offer withdrawn while the question is open sends nothing', async () => {
  await open();
  menu('Delete thread');
  delete service.archive_protocol;
  await act(async () => { alert.mock.calls.at(-1)![2]![1].onPress!(); });
  expect(mockManage).not.toHaveBeenCalled();
  expect(alert).toHaveBeenLastCalledWith('Thread not deleted', 'This thread cannot be deleted right now. Nothing changed.');
});

test('Delete is left out while the service cannot archive', async () => {
  delete service.archive_protocol;
  await open();
  fireEvent.press(screen.getByTestId('thread-menu-button'));
  expect(screen.getAllByTestId(/^chat-action-(?!sheet)/).map(row => row.props.testID)).toEqual(['chat-action-rename', 'chat-action-cancel']);
});
