import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import type { ReactTestInstance } from 'react-test-renderer';
import { RecordRow } from '../src/components/threads/ThreadStatusViews';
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
const milestones = (): ThreadMilestones => ({ entries: milestoneRows, next: pages[0].next_key, failed: false, refused: undefined, supported: true, read: jest.fn() });
const context = (): ThreadStatusContext => ({ questionsReady: true, catalogReady: true, chatQuestions: [question], questions: [question], reviews, openQuestion: jest.fn(async () => question),
  openReview: jest.fn(async () => null), refuseReview: jest.fn(async () => {}) });
function Conversation({ navigation, visible, adapter }: { navigation?: ThreadSourceNavigation; visible: boolean; adapter?: SourceNavigator }) {
  React.useLayoutEffect(() => { if (navigation && adapter) navigation.navigator.current = adapter; }, [navigation, adapter]);
  return <View testID="conversation"><Text>{visible ? 'Conversation visible' : 'Conversation covered'}</Text><Text>Draft retained</Text></View>;
}
function pane(statusValue = status(), extra: Record<string, unknown> = {}) {
  const adapter = extra.adapter as SourceNavigator | undefined;
  return <ThreadStatusDetail {...({ status: statusValue, waiting: true, statusVisible: true,
    onStatusVisibleChange: jest.fn(), milestones: milestones(), context: context(), titleHeader: <Text>Thread header</Text>,
    sourceHeader: <Text>Source header</Text>, laneColor: getActiveTheme().palette.green,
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

test('a loading sheet shows one spinner and an unavailable one a single message with Retry', () => {
  const { ActivityIndicator } = require('react-native');
  const loading: ThreadStatusController = { ...status(), current: undefined, all: undefined, decisions: undefined };
  const view = render(pane(loading, { milestones: { ...milestones(), entries: [], next: undefined } }));
  const sheet = () => within(screen.getByTestId('thread-status-sheet'));
  expect(sheet().UNSAFE_getAllByType(ActivityIndicator).map((node: any) => node.props.accessibilityLabel)).toEqual(['Loading status']);
  view.rerender(pane({ ...loading, unavailable: true, all: { events: [], next: null, error: true } }));
  expect(sheet().getAllByRole('alert')).toHaveLength(1);
  expect(sheet().getByText('Status unavailable')).toBeTruthy();
  fireEvent.press(sheet().getByLabelText('Retry status'));
  expect(loading.read).toHaveBeenCalledWith(false);
  expect(sheet().queryByText('Status history unavailable')).toBeNull();
  // An older fold does not bring the events spinner back while the status is unavailable.
  view.rerender(pane({ ...status(), unavailable: true, all: undefined }));
  expect(sheet().queryByLabelText('Loading events')).toBeNull();
});

test('a failed read leaves no kept criteria, log rows or update time reading as current', () => {
  const view = render(pane());
  const sheet = () => within(screen.getByTestId('thread-status-sheet'));
  const kept = () => [sheet().queryAllByText('Success criteria'), sheet().queryAllByLabelText(/success criteria met|^Criterion source/),
    sheet().queryAllByTestId(/^thread-status-(source|reason)-/), sheet().queryAllByText(/^Updated /)].map(found => found.length > 0);
  expect(kept()).toEqual([true, true, true, true]);
  view.rerender(pane({ ...status(), unavailable: true, all: { events: current.events, next: null, error: true } }));
  expect(sheet().getByText('Status unavailable')).toBeTruthy();
  expect(kept()).toEqual([false, false, false, false]);
});

test.each([
  [null, /^Updated .+\d:\d\d( [AP]M)?$/],
  [0, /^Updated .+ · 0 messages from you since this update$/],
  [1, /^Updated .+ · 1 message from you since this update$/],
  [2, /^Updated .+ · 2 messages from you since this update$/],
  [3, /^Updated .+ · 3 messages from you since this update · May be behind$/],
])('the footer counts messages only when the service sends a number (%s)', (count, expected) => {
  const loaded = status();
  const freshness = { ...loaded.current!.freshness, operator_messages_since_save: count };
  loaded.current = { ...loaded.current!, freshness };
  const view = render(pane(loaded));
  expect(screen.getByText(expected)).toBeTruthy();
  expect(screen.queryByText(/Message count unknown/)).toBeNull();
  loaded.current = { ...loaded.current!, freshness: { ...freshness, last_visible_save_at: null } };
  view.rerender(pane({ ...loaded }));
  expect(screen.getByText(/^Update time unavailable/)).toBeTruthy();
});

test.each(['cosmic', 'light', 'dark'] as const)('the %s covering sheet uses the chat background and names the criteria met', theme => {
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
    expect(sheet).toHaveStyle({ backgroundColor: getActiveTheme().palette.ink });
    const Starfield = require('../src/components/Starfield').default;
    expect(within(sheet).UNSAFE_getByType(Starfield.type).children).toHaveLength(theme === 'cosmic' ? 1 : 0);
    expect(within(sheet).UNSAFE_queryAllByType(require('react-native-svg').LinearGradient)).toHaveLength(0);
    expect(screen.getByLabelText('2 of 2 success criteria met')).toBeTruthy();
    view.rerender(pane(loaded, { statusVisible: false }));
    expect(screen.getByText('Draft retained')).toBeTruthy();
    expect(screen.queryByTestId('thread-status-scroll')).toBeNull();
  } finally { view.unmount(); setActiveTheme(previous); }
});

test('the cut-corner shape reaches all four edges of the Needs you card and of an open decision', () => {
  const previous = getActiveTheme().name;
  setActiveTheme('cosmic');
  try {
    render(pane());
    const choice = decisions.events[0];
    fireEvent.press(screen.getByTestId(`thread-status-reason-${choice.sequence}`));
    const host = (node: ReactTestInstance | null) => { while (node && typeof node.type !== 'string') node = node.parent; return node!; };
    const shapes = screen.UNSAFE_getAllByType(Svg).filter(svg => svg.props.preserveAspectRatio === 'none');
    expect(shapes).toHaveLength(2);
    const cards = shapes.map(svg => {
      // The Svg takes its size from its parent less the padding: that parent is pinned to the edges and has none.
      const holder = host(svg.parent);
      expect(StyleSheet.flatten(holder.props.style)).toEqual({ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 });
      expect(holder.props.pointerEvents).toBe('none');
      return host(holder.parent);
    });
    expect(within(cards[0]).getByText('Needs you')).toBeTruthy();
    expect(within(cards[1]).getByText(choice.reason)).toBeTruthy();
  } finally { setActiveTheme(previous); }
});

// The rows show the phone's own clock format, so a time is known by its fixture and not by its look.
const clock = (at: string) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const said = (node: ReactTestInstance) => [node.props.children].flat().join('');

test('words in the sheet are Rajdhani in three sizes and sentence case, and only clock times are mono', () => {
  const loaded = status();
  loaded.current = { ...loaded.current!, current: { ...loaded.current!.current,
    checks: loaded.current!.current.checks.map((check, index) => index ? { ...check, state: 'open' as const } : check) } };
  loaded.all = { events: [{ ...current.current.objective, text: 'An earlier objective' }, current.current.progress, decisions.events[0]], next: null };
  const view = render(pane(loaded));
  const sheet = within(screen.getByTestId('thread-status-sheet'));
  const { StyleSheet } = require('react-native');
  const sizes = new Map<string, number>();
  const times = new Set([...loaded.all.events.map(event => event.saved_at), ...milestoneRows.map((row: any) => row.happened_at)].map(clock));
  let clocks = 0;
  for (const node of sheet.UNSAFE_getAllByType(Text)) {
    const style = StyleSheet.flatten(node.props.style);
    const words = said(node);
    expect(style.textTransform).toBeUndefined();
    if (times.has(words)) { clocks += 1; expect(style.fontFamily).toMatch(/^JetBrainsMono_/); continue; }
    expect(style.fontFamily).toMatch(/^Rajdhani_/);
    if (style.fontSize) sizes.set(words, style.fontSize);
  }
  expect([...new Set(sizes.values())].sort()).toEqual([13, 17, 22]);
  expect(sizes.get(current.current.objective.text)).toBe(22);
  for (const words of [question.title, current.current.progress.result, decisions.events[0].choice, 'An earlier objective', 'Retained phone design']) expect(sizes.get(words)).toBe(17);
  for (const label of ['Objective', 'Needs you', 'Success criteria', '1 of 2', 'Event log', 'All', 'Decisions', 'Objective set', 'Decision', 'Design accepted']) expect(sizes.get(label)).toBe(13);
  expect(clocks).toBe(screen.getAllByTestId('thread-event-head').length);
  // Nothing beside the objective: its label and text are the whole block.
  expect(screen.getByTestId('thread-status-objective-source').parent!.parent!.findAllByType(require('react-native-svg').default)).toHaveLength(0);
  view.rerender(pane({ ...loaded, all: { events: [], next: null } }, { milestones: undefined }));
  expect(StyleSheet.flatten(screen.getByText('No events yet').props.style).fontSize).toBe(17);
});

test('an event row has its kind and time on one line and its title below at full width', () => {
  render(pane());
  const choice = decisions.events[0];
  const accepted = milestoneRows.find((row: any) => row.milestone?.kind === 'design_result');
  for (const [kind, title, at, row] of [['Decision', choice.choice, choice.saved_at, screen.getByTestId(`thread-status-reason-${choice.sequence}`)],
    ['Design accepted', 'Retained phone design', accepted.happened_at, screen.getByLabelText('View approved design: Retained phone design')]] as const) {
    const head = within(row).getByTestId('thread-event-head');
    expect(StyleSheet.flatten(head.props.style).flexDirection).toBe('row');
    expect(within(head).UNSAFE_getAllByType(Text).map(said)).toEqual([kind, clock(at)]);
    // The title is below the head in a column, and nothing makes it narrower.
    const copy = within(row).getByTestId('thread-event-copy');
    expect(StyleSheet.flatten(copy.props.style).flexDirection ?? 'column').toBe('column');
    expect(within(copy).UNSAFE_getAllByType(Text).map(said)).toEqual([kind, clock(at), title]);
    const { width, maxWidth, alignSelf, marginRight, paddingRight } = StyleSheet.flatten(within(copy).getByText(title).props.style);
    expect([width, maxWidth, alignSelf, marginRight, paddingRight]).toEqual(Array(5).fill(undefined));
  }
});

describe('a title of its own is drawn also when it reads like the kind', () => {
  const [decided] = decisions.events;
  const both = [{ ...decided, choice: 'Decision', active: true }, { ...decided, sequence: decided.sequence + 1, choice: 'Superseded', active: false }];
  const check = (row: ReactTestInstance, { choice, active }: typeof both[number]) => {
    const title = within(row).getAllByText(choice)[1];
    expect(title).toBeTruthy();
    expect(StyleSheet.flatten(title.props.style)).toMatchObject({ fontSize: 17,
      ...(active ? { fontFamily: 'Rajdhani_700Bold' } : { textDecorationLine: 'line-through' }) });
  };
  test('in Status, closed and open', () => {
    render(pane({ ...status(), all: { events: both, next: null } }));
    for (const entry of both) {
      const row = () => screen.getByTestId(`thread-status-reason-${entry.sequence}`);
      check(row(), entry);
      fireEvent.press(row());
      expect(row().props.accessibilityState.expanded).toBe(true);
      check(row(), entry);
    }
  });
  test('in the chat, closed and open', () => {
    render(<>{both.map(entry => <RecordRow key={entry.sequence} entry={entry} color={getActiveTheme().palette.green} line={{ words: 'The whole message', hold: change => change() }} />)}</>);
    for (const entry of both) {
      const row = () => screen.getByTestId(`thread-event-toggle-${entry.sequence}`);
      check(row(), entry);
      fireEvent.press(row());
      expect(row().props.accessibilityState.expanded).toBe(true);
      check(row(), entry);
    }
  });
});

test('a design row without a title of its own is one line, and is still named for a screen reader', () => {
  const untitled = { ...milestones(), entries: milestoneRows.map((row: any) => row.milestone?.kind === 'design_result' ? { ...row, opening_words: '' } : row) };
  render(pane(status(), { milestones: untitled, context: { ...context(), reviews: reviews.map(review => ({ ...review, title: '' })) } }));
  const row = screen.getByLabelText('View approved design: Design accepted');
  const { happened_at } = milestoneRows.find((entry: any) => entry.milestone?.kind === 'design_result');
  expect(within(row).UNSAFE_getAllByType(Text).map(said)).toEqual(['Design accepted', clock(happened_at)]);
});

test('the objective event carries the target mark in the lane colour', () => {
  const loaded = status();
  loaded.all = { events: [current.current.objective, ...decisions.events], next: null };
  const { amber } = getActiveTheme().palette;
  render(pane(loaded, { laneColor: amber }));
  const circles = within(screen.getByTestId('thread-objective-mark')).UNSAFE_getAllByType(Circle).map(({ props }) => [props.r, props.stroke ?? props.fill]);
  expect(circles).toEqual([[9, amber], [5, amber], [1.6, amber]]);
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

describe('the parts of an open panel after the connection was renewed', () => {
  const next = { ...scope, boundary: 'renewed' };
  const objective = (text: string) => ({ ...status().current!, current: { ...current.current, objective: { ...current.current.objective, text } } });
  const pending = (): ThreadStatusController => ({ ...status(), scope: next, current: undefined, all: undefined, decisions: undefined });
  const fresh = (): ThreadStatusController => ({ ...status(), scope: next, current: objective('Fresh objective') });
  const noRows = (): ThreadMilestones => ({ ...milestones(), entries: [], next: undefined });
  const asked = (): ThreadStatusContext => ({ ...context(), questionsReady: false, catalogReady: false, questions: [], reviews: [] });
  const seen = () => ({ objective: !!screen.queryByText(current.current.objective.text), fresh: !!screen.queryByText('Fresh objective'),
    rows: !!screen.queryByText(/^Design accepted/), design: !!screen.queryByLabelText(/^View approved design:/), question: !!screen.queryByLabelText('Choose the phone') });
  const ALL = { objective: true, fresh: false, rows: true, design: true, question: true };
  const start = () => {
    const view = render(pane());
    expect(seen()).toEqual(ALL);
    view.rerender(pane(pending(), { milestones: noRows(), context: asked() }));
    expect(seen()).toEqual(ALL);
    return view;
  };

  test('one answer that never comes holds back only its own part', () => {
    const view = start();
    // Only the status has answered.
    view.rerender(pane(fresh(), { milestones: noRows(), context: asked() }));
    expect(seen()).toEqual({ ...ALL, objective: false, fresh: true });
    // Only the activity has: a page without the design.
    view.unmount();
    const activity = start();
    const other = milestoneRows.filter((row: any) => row.milestone?.kind !== 'design_result');
    activity.rerender(pane(pending(), { milestones: { ...milestones(), entries: other, next: null }, context: asked() }));
    expect(seen()).toEqual({ ...ALL, rows: false, design: false });
    // Only the questions have: there is none any more.
    activity.unmount();
    const questions = start();
    questions.rerender(pane(pending(), { milestones: noRows(), context: { ...asked(), questionsReady: true } }));
    expect(seen()).toEqual({ ...ALL, question: false });
    // All but the catalog have.
    questions.unmount();
    const catalog = start();
    catalog.rerender(pane(fresh(), { context: { ...context(), catalogReady: false, reviews: [] } }));
    expect(seen()).toEqual({ ...ALL, objective: false, fresh: true });
  });

  test('refused rows go at once, also while the other reads are out', () => {
    const view = start();
    view.rerender(pane(pending(), { milestones: { ...noRows(), failed: true, refused: true }, context: asked() }));
    expect(seen()).toEqual({ ...ALL, rows: false, design: false });
    view.rerender(pane({ ...pending(), unavailable: true, refused: true, all: { events: [], next: null, error: true } },
      { milestones: { ...noRows(), failed: true, refused: true }, context: asked() }));
    expect(seen()).toEqual({ objective: false, fresh: false, rows: false, design: false, question: false });
  });

  test('activity that fails stays with its words and its own Retry, beside a fresh status', () => {
    const view = start();
    const failed = { ...noRows(), failed: true };
    view.rerender(pane(fresh(), { milestones: failed, context: asked() }));
    expect(seen()).toEqual({ ...ALL, objective: false, fresh: true });
    expect(screen.getByText('Thread activity unavailable')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Retry thread activity'));
    expect(failed.read).toHaveBeenCalledWith();
  });

  test('pages opened with More are read again before the log changes', () => {
    const page = require('./fixtures/thread-status/status-log-page.json');
    const oldest = page.events.find((row: any) => row.kind === 'check').text;
    const whole = { events: [...current.events, ...page.events], next: null };
    const view = render(pane({ ...status(), all: whole }));
    const count = screen.getAllByText(oldest).length;
    const first = fresh();
    view.rerender(pane(first));
    expect(first.read).toHaveBeenCalledWith(false, current.next_before);
    expect(screen.getAllByText(oldest)).toHaveLength(count);
    expect(screen.getByText('Fresh objective')).toBeTruthy();
    const done = { ...first, all: whole, read: jest.fn(async () => {}) };
    view.rerender(pane(done));
    expect(done.read).not.toHaveBeenCalledWith(false, expect.anything());
    expect(screen.getAllByText(oldest)).toHaveLength(count);
  });

  test('a tap on what is still held asks the new connection, and nothing opens without it', async () => {
    const view = start();
    const live = { ...asked(), openQuestion: jest.fn(async () => null), openReview: jest.fn(async () => null) };
    view.rerender(pane(pending(), { milestones: noRows(), context: live }));
    fireEvent.press(screen.getByLabelText('Choose the phone'));
    expect(live.openQuestion).toHaveBeenCalledWith(question);
    expect(await screen.findByText('Question unavailable')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Back to Status'));
    fireEvent.press(screen.getByLabelText(/^View approved design:/));
    expect(live.openReview).toHaveBeenCalled();
    expect(await screen.findByText('Source unavailable')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Back to Status'));
    fireEvent.press(screen.getByLabelText('Objective source'));
    expect(await screen.findByText('Source unavailable')).toBeTruthy();
  });
});
