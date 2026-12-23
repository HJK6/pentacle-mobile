import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Text, View } from 'react-native';
import { ThreadStatusDetail } from '../src/components/threads/ThreadStatusDetail';
import type { ThreadStatusController } from '../src/components/threads/useThreadStatus';
import type { ThreadMilestones } from '../src/components/threads/useThreadMilestones';
import type { ThreadStatusContext } from '../src/components/threads/useThreadStatusContext';
import type { ThreadSourceNavigation, SourceNavigator } from '../src/components/threads/threadSourceNavigation';
import { approvedReviews } from '../src/services/threadStatusContext';
import { getActiveTheme, setActiveTheme } from '../constants/themes';

jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('expo-secure-store', () => ({ deleteItemAsync: jest.fn(), getItemAsync: jest.fn().mockResolvedValue(null), setItemAsync: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, left: 0, right: 0, bottom: 34 }) }));

const current = require('./fixtures/thread-status/status-current.json');
const decisions = require('./fixtures/thread-status/status-decisions.json');
const pages = require('./fixtures/thread-status/review-pages.json').opted_in;
const scope = { reader: undefined, threadId: 'thread-a', boundary: 'fixture', binding: 'ledger' };
const status = (): ThreadStatusController => ({ scope, read: jest.fn(async () => {}),
  current: { current: current.current, freshness: current.freshness },
  all: { events: current.events, next: current.next_before }, decisions: { events: decisions.events, next: decisions.next_before } });
const question = { threadId: scope.threadId, questionId: 'q-one', notificationId: 'notice-one', title: 'Choose the phone' };
const milestoneRows = pages.flatMap((page: any) => page.entries);
const revision = milestoneRows.find((row: any) => row.milestone?.kind === 'design_result').milestone.revision_id;
const reviews = approvedReviews(milestoneRows, [{ projectId: 'fixture', revisionId: revision, title: 'Retained phone design' }]);
const milestones = (): ThreadMilestones => ({ entries: milestoneRows, next: pages[0].next_key, failed: false, supported: true, read: jest.fn() });
const context = (): ThreadStatusContext => ({ chatQuestions: [question], questions: [question], reviews, openQuestion: jest.fn(async () => question),
  openReview: jest.fn(async () => null), refuseReview: jest.fn(async () => {}) });
function Conversation({ navigation, visible, adapter }: { navigation?: ThreadSourceNavigation; visible: boolean; adapter?: SourceNavigator }) {
  React.useLayoutEffect(() => { if (navigation && adapter) navigation.navigator.current = adapter; }, [navigation, adapter]);
  return <View testID="conversation"><Text>{visible ? 'Conversation visible' : 'Conversation covered'}</Text><Text>Draft retained</Text></View>;
}
function pane(statusValue = status(), extra: Record<string, unknown> = {}) {
  const adapter = extra.adapter as SourceNavigator | undefined;
  return <ThreadStatusDetail {...({ status: statusValue, waiting: true, statusVisible: true,
    onStatusVisibleChange: jest.fn(), milestones: milestones(), context: context(), titleHeader: <Text>Thread header</Text>,
    sourceHeader: <Text>Source header</Text>, mark: <Text>Mark</Text>, laneColor: getActiveTheme().palette.green,
    conversation: (_header: React.ReactNode, navigation: ThreadSourceNavigation | undefined, visible: boolean) => <Conversation navigation={navigation} visible={visible} adapter={adapter} />,
    ...extra } as React.ComponentProps<typeof ThreadStatusDetail>)} />;
}

test('one open Status sheet contains criteria and the inline event log without old tabs', () => {
  render(pane());
  const sheet = screen.getByTestId('thread-status-scroll');
  expect(within(sheet).getByText('Success criteria')).toBeTruthy();
  expect(within(sheet).getByText('Event log')).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.queryByText('Recent decisions')).toBeNull();
  expect(screen.queryByText('Accepted design')).toBeNull();
  expect(screen.getAllByText('Thread header', { includeHiddenElements: true })).toHaveLength(1);
  expect(screen.getByTestId('conversation', { includeHiddenElements: true })).toBeTruthy();
});

test('Decisions merges accepted designs with authored decisions and retains both independent cursors', async () => {
  const loaded = status();
  loaded.decisions = { ...loaded.decisions!, next: 4 };
  const history = milestones();
  const ctx = context();
  render(pane(loaded, { milestones: history, context: ctx }));
  fireEvent.press(screen.getByRole('button', { name: 'Decisions' }));
  expect(loaded.read).toHaveBeenLastCalledWith(true);
  expect(screen.getByText('Design accepted')).toBeTruthy();
  expect(screen.getByLabelText('View approved design: Retained phone design')).toBeTruthy();
  expect(screen.queryByText('Design review')).toBeNull();
  expect(screen.getByText('Partial history')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('More status events'));
  expect(loaded.read).toHaveBeenLastCalledWith(true, 4);
  fireEvent.press(screen.getByLabelText('More thread activity'));
  expect(history.read).toHaveBeenCalledWith(history.next);
  const choice = decisions.events[0];
  expect(screen.queryByText(choice.reason)).toBeNull();
  fireEvent.press(screen.getByTestId(`thread-status-reason-${choice.sequence}`));
  expect(screen.getByText(choice.reason)).toBeTruthy();
  expect(screen.getByLabelText(`Show in thread: ${choice.choice}`)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('View approved design: Retained phone design'));
  await screen.findByText('Source unavailable');
  expect(ctx.openReview).toHaveBeenCalledWith(reviews[0]);
  fireEvent.press(screen.getByLabelText('Back to Status'));
  expect(screen.getByRole('button', { name: 'Decisions' })).toHaveProp('accessibilityState', { selected: true });
  expect(screen.getByText(choice.reason)).toBeTruthy();
});

test('Needs you rechecks the exact question then jumps into the mounted conversation and restores on Back', async () => {
  const ctx = context();
  const adapter = { has: jest.fn(() => false), jump: jest.fn(async () => false), jumpQuestion: jest.fn(async () => true), restore: jest.fn() };
  render(pane(status(), { context: ctx, adapter }));
  const mounted = screen.getByTestId('conversation', { includeHiddenElements: true });
  fireEvent.press(screen.getByLabelText(question.title));
  await screen.findByText('Conversation visible');
  expect(ctx.openQuestion).toHaveBeenCalledWith(question);
  expect(adapter.jumpQuestion).toHaveBeenCalledWith(question);
  expect(screen.getByText('Source header')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Back to Status'));
  expect(adapter.restore).toHaveBeenCalled();
  expect(screen.getByTestId('conversation', { includeHiddenElements: true })).toBe(mounted);
  expect(screen.getByLabelText(question.title)).toBeTruthy();
});

test('a proven waiting flag without an exact question does not create a Needs you card', () => {
  render(pane(status(), { context: { ...context(), questions: [] }, waiting: true }));
  expect(screen.queryByText('Needs you')).toBeNull();
});

test.each([true, false])('Show in thread uses exact loaded or verified off-page message (%s)', async loaded => {
  const subject = decisions.events[0];
  const row = { happened_at: subject.source.happened_at, subject_id: subject.source.subject_id,
    subject_kind: subject.source.subject_kind, subject_stream: subject.source.subject_stream, text: 'Exact older source', full_text: true, source_missing: false };
  const adapter = { has: jest.fn(() => loaded), jump: jest.fn(async () => true), jumpSource: jest.fn(async () => true), restore: jest.fn() };
  const readSource = jest.fn(async () => row);
  render(pane(status(), { adapter, readSource }));
  fireEvent.press(screen.getByRole('button', { name: 'Decisions' }));
  fireEvent.press(screen.getByTestId(`thread-status-reason-${subject.sequence}`));
  fireEvent.press(screen.getByLabelText(`Show in thread: ${subject.choice}`));
  await screen.findByLabelText('Back to Status');
  // Only the loaded case enables live input. The off-page row is read-only.
  expect(screen.getByText(loaded ? 'Conversation visible' : 'Conversation covered')).toBeTruthy();
  if (loaded) {
    expect(adapter.jump).toHaveBeenCalledWith(subject.source);
    expect(readSource).not.toHaveBeenCalled();
  } else {
    expect(readSource).toHaveBeenCalledWith([subject.source.happened_at, subject.source.subject_id, subject.source.subject_kind, subject.source.subject_stream]);
    expect(adapter.jumpSource).toHaveBeenCalledWith(subject.source, row);
  }
  fireEvent.press(screen.getByLabelText('Back to Status'));
  expect(adapter.restore).toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Decisions' })).toHaveProp('accessibilityState', { selected: true });
  expect(screen.getByText(subject.reason)).toBeTruthy();
});

test('a failed source jump never renders a neighboring message or a new reader', async () => {
  const adapter = { has: jest.fn(() => false), jump: jest.fn(async () => false), jumpSource: jest.fn(async () => false), restore: jest.fn() };
  render(pane(status(), { adapter, readSource: jest.fn(async () => null) }));
  fireEvent.press(screen.getByLabelText('Objective source'));
  expect(await screen.findByText('Source unavailable')).toBeTruthy();
  expect(screen.queryByText('Conversation visible')).toBeNull();
  fireEvent.press(screen.getByLabelText('Back to Status'));
  expect(screen.getByTestId('thread-status-scroll')).toBeTruthy();
});

test.each([0, null])('freshness stays visible and distinguishes zero from unknown (%s)', count => {
  const loaded = status();
  loaded.current = { ...loaded.current!, freshness: { ...loaded.current!.freshness, operator_messages_since_save: count } };
  render(pane(loaded));
  expect(screen.getByText(count === 0 ? /0 messages from you since this update/ : /Message count unknown/)).toBeTruthy();
});

test.each(['cosmic', 'light', 'dark'] as const)('the %s covering sheet uses the lifted surface and verified ring count', theme => {
  const previous = getActiveTheme().name;
  setActiveTheme(theme);
  const loaded = status();
  const view = render(pane(loaded, { statusVisible: false }));
  try {
    const conversation = screen.getByTestId('conversation');
    expect(screen.queryByTestId('thread-status-scroll')).toBeNull();
    expect(screen.getByText('Draft retained')).toBeTruthy();
    view.rerender(pane(loaded));
    expect(screen.getByTestId('conversation', { includeHiddenElements: true })).toBe(conversation);
    const sheet = screen.getByTestId('thread-status-sheet');
    expect(require('react-native').StyleSheet.flatten(sheet.props.style).backgroundColor).toBe(getActiveTheme().palette.statusSheet);
    expect(screen.getByLabelText(/\d of 2 success criteria met/)).toBeTruthy();
    if (theme === 'cosmic') {
      for (const label of ['Objective', 'Needs you', 'Success criteria', 'Event log'])
        expect(within(sheet).getByText(label)).toHaveStyle({textTransform: 'uppercase'});
    }
    view.rerender(pane(loaded, { statusVisible: false }));
    expect(screen.getByText('Draft retained')).toBeTruthy();
    expect(screen.queryByTestId('thread-status-scroll')).toBeNull();
  } finally { view.unmount(); setActiveTheme(previous); }
});

test('a contradictory exact read cannot supply a different row to the shared navigator', async () => {
  const adapter = { has: jest.fn(() => false), jump: jest.fn(async () => false), jumpSource: jest.fn(async () => false), restore: jest.fn() };
  const row = { ...current.current.objective.source, subject_id: 'wrong', full_text: true, source_missing: false, text: 'Wrong row' };
  render(pane(status(), { adapter, readSource: jest.fn(async () => row) }));
  fireEvent.press(screen.getByLabelText('Objective source'));
  await screen.findByText('Source unavailable');
  expect(adapter.jumpSource).not.toHaveBeenCalled();
  expect(screen.queryByText('Wrong row')).toBeNull();
});
