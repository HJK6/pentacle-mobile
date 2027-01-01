import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { FlatList, Keyboard, Platform, StyleSheet, View } from 'react-native';
import ThreadsScreen from '../app/(tabs)/threads';
import { ThreadBrowser } from '../src/components/threads/ThreadBrowser';
import * as LiveThread from '../src/components/threads/ThreadChat';

const mockData = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const mockSocket = { ready: true, socketGeneration: 1, scopeGeneration: 1 };
const mockRead = jest.fn();
const mockFetchBlob = jest.fn();
const mockCheckins = jest.fn(async () => ({ checkins: [] as object[] }));
let mockLaneInventory: { lanes: { lane_id: string; title: string }[] } | null = null;
let mockUuid = 0;
const mockBind = jest.fn(async (): Promise<unknown> => ({ isCurrent: () => false }));
const mockBindOpening = jest.fn(async (): Promise<unknown> => ({}));
const mockTop = 59;
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: mockTop, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => ({}) }));
jest.mock('expo-modules-core', () => ({ ...jest.requireActual('expo-modules-core'), uuid: { v4: () => String(++mockUuid) } }));
jest.mock('../src/services/pentacleStream', () => ({
  observePentacleStream: () => () => {}, readPromiseCheckins: () => mockCheckins(),
  voiceTransportSnapshot: () => mockSocket, subscribeVoiceTransport: () => () => {},
  subscribeAssistantOriginsChanged: () => () => {},
  selectStreamEventsLoadState: () => ({ currentGenerationComplete: true }),
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (state: any) => unknown) => select({ sessions: [], notifications: [], workLanes: mockLaneInventory }), useThreadLaneInventoryCurrent: () => mockLaneInventory !== null,
  readThreadLedger: (...args: unknown[]) => mockRead(...args),
  readLatestThreadTimeline: async (id: string, requestId: string) => ({ page: await mockRead({ type: 'thread_ledger.timeline', thread: id, full: true }, requestId), coveredConfirmed: new Set<string>() }),
  createThreadSendBinding: () => mockBind(),
  fetchBlobBase64: (...args: unknown[]) => mockFetchBlob(...args),
  bindThreadOpening: () => mockBindOpening(),
}));
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(), getItemAsync: jest.fn().mockResolvedValue(null), setItemAsync: jest.fn(),
}));
import { ComposerBar, TranscriptRow } from '../app/pentacle/session/[streamId]';
import { SCREEN_PAD } from '../constants/Colors';
import { Chat, ChatMessageRow } from '../src/components/chat/Chat';
import { timelineEntryKey } from '../src/services/threadLedger';
import { ThreadFilingCards } from '../src/components/threads/ThreadFilingCards';
import { getActiveTheme, setActiveTheme } from '../constants/themes';

async function open(reply?: string, input?: object, replyFields?: object) {
  const entries = mockData.timeline.entries.slice(0, 2);
  if (reply) entries[0] = { ...entries[0], text: reply, opening_words: reply };
  if (input) entries[1] = {...entries[1], ...input};
  if (replyFields) entries[0] = {...entries[0], ...replyFields};
  const last = entries[1];
  mockRead.mockReset().mockResolvedValueOnce(mockData.list).mockResolvedValueOnce(mockData.show)
    .mockResolvedValueOnce({ ...mockData.timeline, entries, next_key: [last.happened_at, last.subject_id, last.subject_kind, last.subject_stream] });
  render(<ThreadsScreen />);
  fireEvent.press(await screen.findByLabelText('Open Existing'));
  await screen.findByTestId('transcript-list');
}

function statusChip(expanded: boolean) {
  const chip = screen.getByRole('button', { name: 'Status' });
  expect(chip.props.testID).toBe('thread-status-chip');
  expect(chip.props.accessibilityState.expanded).toBe(expanded);
  return chip;
}

test('selected thread opens directly to Chat with one collapsed Status button', async () => {
  await open();
  expect(screen.getByTestId('transcript-list')).toBeTruthy();
  statusChip(false);
  expect(screen.queryAllByRole('tab')).toHaveLength(0);
  expect(screen.queryByTestId('thread-status-sheet')).toBeNull();
});

test('Threads uses the chat transcript list, content spacing and keyboard interaction', async () => {
  await open();
  const list = screen.getByTestId('transcript-list');
  expect(StyleSheet.flatten(list.props.contentContainerStyle)).toMatchObject({
    paddingHorizontal: SCREEN_PAD, paddingTop: 14, paddingBottom: 4, gap: 0,
  });
  expect(list.props.keyboardShouldPersistTaps).toBe('always');
  expect(list.props.keyboardDismissMode).toBe(Platform.OS === 'ios' ? 'interactive' : 'on-drag');
});

test('the chat asks its own memory of the rows where they stand', async () => {
  await open();
  const { _listMetrics: metrics, props } = screen.UNSAFE_getByType(FlatList).instance._listRef;
  const cells = screen.UNSAFE_getByType(FlatList).props.CellRendererComponent as React.ComponentType<Record<string, unknown>>;
  const row = screen.UNSAFE_getAllByType(cells).find(cell => cell.props.index === 0)!;
  act(() => { row.findByType(View).props.onLayout({ nativeEvent: { layout: { x: 0, y: 30, width: 300, height: 77 } } }); });
  expect(metrics.getCellMetricsApprox(0, props)).toMatchObject({ index: 0, offset: 30, length: 77 });
  // A place by number would be lost here, the place of the row is not.
  const data = [{ id: 'new' }, ...props.data];
  expect(metrics.getCellMetricsApprox(1, { ...props, data })).toMatchObject({ index: 1, length: 77, offset: 30 + metrics.getAverageCellLength() });
});

test('a swipe past the newest reply returns to the edge only after scrolling stops', async () => {
  jest.useFakeTimers();
  await open();
  const phase = (name: string, y: number) => act(() => {
    screen.UNSAFE_getByType(FlatList).props[name]({ nativeEvent: { contentOffset: { x: 0, y } } });
  });
  const settle = () => act(() => { jest.advanceTimersByTime(400); });
  settle();
  const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
  try {
    phase('onScrollBeginDrag', 120);
    phase('onScroll', -220);
    settle();
    expect(scroll).not.toHaveBeenCalled();
    phase('onScrollEndDrag', -220);
    phase('onMomentumScrollBegin', -220);
    for (const y of [-200, -160, -120]) {
      act(() => { jest.advanceTimersByTime(120); });
      phase('onScroll', y);
      expect(scroll).not.toHaveBeenCalled();
    }
    phase('onMomentumScrollEnd', -110);
    settle();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenCalledWith({ offset: 0, animated: false });

    // A late resize can overshoot with no drag or momentum event.
    scroll.mockClear();
    phase('onScroll', -80);
    phase('onScroll', 0);
    settle();
    expect(scroll).not.toHaveBeenCalled();
    phase('onScroll', -80);
    phase('onTouchStart', -80);
    settle();
    expect(scroll).not.toHaveBeenCalled();
    phase('onTouchEnd', -80);
    settle();
    expect(scroll).toHaveBeenCalledTimes(1);
    scroll.mockClear();
    phase('onScroll', -80);
    phase('onScrollBeginDrag', 0);
    phase('onScroll', 300);
    phase('onScrollEndDrag', 300);
    settle();
    expect(scroll).not.toHaveBeenCalled();
    expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
  } finally { scroll.mockRestore(); }
});

test.each(['image','voice','preview','missing'])('thread history shares only authorized media with Chat rows (%s)', async kind => {
  const image = {key:'b'.repeat(64), mime:'image/jpeg'};
  const voice = {duration_s:2.5};
  await open(undefined, {
    ...(kind === 'voice' ? {voice} : {attachments:[image]}),
    source_missing: kind === 'missing', full_text: kind !== 'preview',
  });
  const input = screen.UNSAFE_getAllByType((TranscriptRow as any).type).find(row => row.props.item.isUser)!;
  expect(input.props.item.attachments).toEqual(kind === 'image' ? [image] : undefined);
  expect(input.props.item.voice).toEqual(kind === 'voice' ? voice : undefined);
  if (kind === 'image') expect(input.props.onPressAttachment).toEqual(expect.any(Function));
});

test.each(['full', 'mixed', 'preview', 'missing', 'direct', 'invalid'])('handed-over document needs a visible full input (%s)', async kind => {
  const document = { key: 'c'.repeat(64), mime: 'application/pdf', size: 120, filename: 'Plan.pdf', upload_id: 'upload-1' };
  const image = { key: 'b'.repeat(64), mime: 'image/jpeg' };
  const attachments = kind === 'mixed' ? [image, document] : [document];
  if (kind === 'invalid') document.key = 'invalid';
  const shown = kind === 'full' || kind === 'mixed';
  await open(undefined, {
    subject_stream: kind === 'direct' ? 'thread:fixture' : 'fixture:assistant', attachments,
    source_missing: kind === 'missing', full_text: kind !== 'preview',
  });
  const input = screen.UNSAFE_getAllByType((TranscriptRow as any).type).find(row => row.props.item.isUser)!;
  expect(input.props.item.attachments).toEqual(shown ? attachments : undefined);
  expect(screen.queryAllByText('Plan.pdf')).toHaveLength(shown ? 1 : 0);
  expect(screen.queryAllByTestId(/^message-image-\d+-file$/)).toHaveLength(shown ? 1 : 0);
});

test('Threads uses normal chat rows with formatting and message times', async () => {
  await open();
  const rows = screen.UNSAFE_getAllByType((TranscriptRow as any).type);
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(row.props.literalText).toBeFalsy();
    expect(row.props.item.timestamp).toBeTruthy();
  }
});

test.each(['full', 'preview', 'missing'])('a thread message shows its summary only with the full words behind it (%s)', async kind => {
  await open(undefined, { summary: { text: 'The short version', revision: 1 }, full_text: kind !== 'preview',
    source_missing: kind === 'missing', text: 'Every word as typed', opening_words: 'Every word' });
  expect(screen.queryAllByText('The short version')).toHaveLength(kind === 'full' ? 1 : 0);
  expect(screen.queryAllByText('Summarized')).toHaveLength(kind === 'full' ? 1 : 0);
});

test('normal chat formatting renders the reply instead of exposing Markdown delimiters', async () => {
  await open('**Formatted reply**');
  expect(screen.getByText('Formatted reply')).toBeTruthy();
  expect(screen.queryByText('**Formatted reply**')).toBeNull();
});

test('the first message in a minute receives the same clock label as chat', async () => {
  await open();
  const clock = new Date(mockData.timeline.entries[1].happened_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  expect(screen.getAllByText(clock)).toHaveLength(1);
});

test('request numbers never become conversation text', async () => {
  await open();
  expect(screen.queryAllByText(/\bmessage \d+/i)).toHaveLength(0);
});

test('the shared composer and transcript clear the keyboard together', async () => {
  const listeners: Record<string, (event: any) => void> = {};
  const spy = jest.spyOn(Keyboard, 'addListener').mockImplementation((...args: unknown[]) => {
    const [name, listener] = args as [string, (event: any) => void];
    listeners[name] = listener;
    return { remove: jest.fn() } as unknown as ReturnType<typeof Keyboard.addListener>;
  });
  try {
    await open();
    expect(screen.UNSAFE_getByType(ComposerBar)).toBeTruthy();
    expect(screen.getByTestId('composer-capsule')).toBeTruthy();
    expect(screen.getByTestId('composer-input').props.multiline).toBe(true);
    fireEvent(screen.getByTestId('composer-wrap'), 'layout', { nativeEvent: { layout: { height: 95 } } });
    act(() => listeners[Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow']({ endCoordinates: { height: 300 } }));
    expect(StyleSheet.flatten(screen.getByTestId('composer-wrap').props.style)).toMatchObject({ bottom: 300, paddingBottom: 8 });
    expect(StyleSheet.flatten(screen.getByTestId('transcript-list').props.style).marginBottom).toBe(395);
  } finally { spy.mockRestore(); }
});

test.each(['send', 'resume', 'edited', 'refused', 'moved'])('native input retirement follows the consumed thread revision (%s)', async (kind) => {
  const id = mockData.show.thread_id;
  let draft = 'My original';
  let revision = 'initial';
  let prepared: () => void;
  const resume = kind === 'resume';
  const intent = { threadId: id, input: draft, requestId: 'saved', expectedLead: mockData.show.append_target };
  const send = jest.fn(async (_intent, prepare) => {
    if (kind === 'refused') throw new Error('not started');
    prepared = () => {
      if (revision === 'initial') { draft = ''; revision = 'consumed'; }
      prepare();
    };
  });
  const resumeUnstarted = jest.fn(async (_intent, claim, consume) => { if (await consume()) claim(); });
  mockBind.mockResolvedValueOnce({
    isCurrent: () => true, subscribe: () => () => {},
    snapshot: () => ({ threadDrafts: { [id]: draft }, threadDraftRevisions: { [id]: revision },
      threadDraftResumeIds: resume && draft ? { [id]: 'saved' } : {},
      threadIntents: resume ? [{ intent, transportStarted: false, createdAt: 1 }] : [] }),
    setDraft: async (text: string, rev: string) => { draft = text; revision = rev; },
    submitDraft: () => {}, settleDraft: () => undefined, retryRestores: async () => {},
    consumeResumedDraft: async () => { draft = ''; revision = 'consumed'; return true; },
    coordinator: { send, resumeUnstarted },
  });
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
  try {
    await open();
    const input = () => screen.getByTestId('composer-input');
    await waitFor(() => expect(input().props.value).toBe('My original'));
    const staleIME = input().props.onChangeText;
    fireEvent.scroll(screen.getByTestId('transcript-list'), {
      nativeEvent: { contentOffset: { x: 0, y: 360 }, layoutMeasurement: { height: 400, width: 360 }, contentSize: { height: 1600, width: 360 } },
    });
    expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
    dismiss.mockClear();
    await act(async () => { fireEvent.press(screen.getByTestId('composer-send-button')); });
    expect(resume ? resumeUnstarted : send).toHaveBeenCalledTimes(1);
    if (kind === 'refused') {
      act(() => staleIME('stale commit'));
      expect(input().props.value).toBe('');
      expect(dismiss).toHaveBeenCalledTimes(1);
      return;
    }
    if (kind === 'edited') await act(async () => { fireEvent.changeText(input(), 'New draft'); });
    if (kind === 'moved') {
      // Send is waiting for its durable claim. The reader now scrolls farther up.
      const list = () => screen.UNSAFE_getAllByType(FlatList).find(view => view.props.testID === 'transcript-list')!.props;
      act(() => { list().onScrollBeginDrag({ nativeEvent: { contentOffset: { y: 360 } } }); });
      fireEvent.scroll(screen.getByTestId('transcript-list'), {
        nativeEvent: { contentOffset: { x: 0, y: 720 }, layoutMeasurement: { height: 400, width: 360 }, contentSize: { height: 1600, width: 360 } },
      });
      act(() => { list().onScrollEndDrag({ nativeEvent: { contentOffset: { y: 720 } } }); });
      expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
      const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
      try {
        act(() => prepared());
        expect(input().props.value).toBe('');
        expect(scroll).not.toHaveBeenCalledWith(expect.objectContaining({ offset: 0 }));
        expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
        expect(list().maintainVisibleContentPosition).toBeDefined();
      } finally { scroll.mockRestore(); }
      return;
    }
    if (!resume) act(() => prepared());
    if (kind === 'edited') {
      expect(input().props.value).toBe('New draft');
      expect(dismiss).toHaveBeenCalledTimes(1);
      return;
    }
    expect(input().props.value).toBe('');
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('new-messages-pill')).toBeNull();
    act(() => staleIME('stale commit'));
    expect(input().props.value).toBe('');
    await act(async () => { fireEvent.changeText(input(), 'New draft'); });
    act(() => staleIME('late commit'));
    expect(input().props.value).toBe('New draft');
  } finally { dismiss.mockRestore(); }
});


test('opening consumes its durable revision before a delayed reply and keeps identical retyping', async () => {
  let complete!: (value: unknown) => void;
  const response = new Promise(resolve => { complete = resolve; });
  let consume!: (saved: unknown) => void;
  const service = { load: async () => ({ draft: 'Previous opening' }), edit: async () => ({}),
    submit: jest.fn((_text, _id, onConsumed) => { consume = onConsumed; return response; }) };
  mockBindOpening.mockResolvedValueOnce(service);
  const { ChatOpening } = require('../src/components/chat/Opening');
  const saved = jest.fn();
  render(<ChatOpening enabled onSaved={saved} />);
  await screen.findByTestId('composer-input');
  const input = () => screen.queryByTestId('composer-input') ?? screen.getByLabelText('First message');
  fireEvent.changeText(input(), 'Same text');
  fireEvent.press(screen.queryByTestId('composer-send-button') ?? screen.getByLabelText('Send first message'));
  await waitFor(() => expect(service.submit).toHaveBeenCalledTimes(1));
  act(() => { if (consume) consume({draft: '', pending: {request_id: 'r', input: 'Same text', state: 'sending'}}); });
  expect(input().props.value).toBe('');
  fireEvent.changeText(input(), 'Same text');
  await act(async () => { complete({saved: {draft: '', pending: {request_id: 'r', input: 'Same text', state: 'sending'}}}); await response; });
  expect(input().props.value).toBe('Same text');
  expect(saved).not.toHaveBeenCalled();
});

// One on its way is looked up, a failed one is sent again under its own id.
test.each([['sending', 'check'], ['failed', 'submit']] as const)('a saved opening that is %s shows Retry alone and uses %s', async (state, call) => {
  const pending = {request_id: 'r', input: 'Same text', state};
  const answer = async () => ({ saved: { draft: '', pending } });
  const service = { load: async () => ({ draft: '', pending }), edit: async () => ({}), check: jest.fn(answer), submit: jest.fn(answer) };
  mockBindOpening.mockResolvedValueOnce(service);
  const { ChatOpening } = require('../src/components/chat/Opening');
  render(<ChatOpening enabled onSaved={jest.fn()} />);
  const retry = await screen.findByText('Retry');
  expect(screen.queryByText(/Check status|Failed|Sending/)).toBeNull();
  await act(async () => { fireEvent.press(retry); });
  await waitFor(() => expect(service[call]).toHaveBeenCalled());
  expect(service[call].mock.calls[0]).toEqual(expect.arrayContaining(['r']));
  expect(service[call === 'check' ? 'submit' : 'check']).not.toHaveBeenCalled();
});

test('opening local write failure keeps the draft and native input', async () => {
  const service = { load: async () => ({draft: 'Previous opening'}), edit: async () => ({}), submit: jest.fn(async () => { throw Error('disk'); }) };
  mockBindOpening.mockResolvedValueOnce(service);
  const { ChatOpening } = require('../src/components/chat/Opening');
  render(<ChatOpening enabled onSaved={jest.fn()} />);
  await screen.findByTestId('composer-input');
  fireEvent.changeText(screen.getByTestId('composer-input'), 'Keep me');
  fireEvent.press(screen.getByTestId('composer-send-button'));
  await screen.findByRole('alert');
  expect(screen.getByTestId('composer-input').props.value).toBe('Keep me');
});

test('an opening callback cannot clear identical text retyped before durable consumption', async () => {
  let consume!: (saved: unknown) => void;
  let complete!: (value: unknown) => void;
  const response = new Promise(resolve => { complete = resolve; });
  const service = { load: async () => ({draft: 'Previous opening'}), edit: async () => ({}),
    submit: jest.fn((_text, _id, onConsumed) => { consume = onConsumed; return response; }) };
  mockBindOpening.mockResolvedValueOnce(service);
  const { ChatOpening } = require('../src/components/chat/Opening');
  render(<ChatOpening enabled onSaved={jest.fn()} />);
  await screen.findByTestId('composer-input');
  const input = () => screen.getByTestId('composer-input');
  fireEvent.changeText(input(), 'Identical');
  fireEvent.press(screen.getByTestId('composer-send-button'));
  await waitFor(() => expect(service.submit).toHaveBeenCalledTimes(1));
  fireEvent.changeText(input(), 'Changed');
  fireEvent.changeText(input(), 'Identical');
  act(() => consume({draft: '', pending: {request_id: 'r', input: 'Identical', state: 'sending'}}));
  expect(input().props.value).toBe('Identical');
  await act(async () => { complete({saved: {draft: '', pending: {request_id: 'r', input: 'Identical', state: 'sending'}}}); await response; });
  expect(input().props.value).toBe('Identical');
});

test('a failed transport claim retires a durably consumed detail draft', async () => {
  const id = mockData.show.thread_id;
  let draft = 'Before claim';
  let revision = 'initial';
  let entry: any;
  mockBind.mockResolvedValueOnce({
    isCurrent: () => true, subscribe: () => () => {},
    snapshot: () => ({ threadDrafts: { [id]: draft }, threadDraftRevisions: { [id]: revision }, threadIntents: entry ? [entry] : [] }),
    setDraft: async (text: string, rev: string) => { draft = text; revision = rev; },
    submitDraft: () => {}, settleDraft: () => undefined, retryRestores: async () => {},
    coordinator: { send: async (intent: any) => {
      entry = {kind: 'thread_intent', intent: {...intent, protocol: 'composite_v2'}, transportStarted: false};
      draft = ''; revision = `cleared-${intent.draftRevision}`;
      throw new Error('claim failed');
    } },
  });
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
  try {
    await open();
    await waitFor(() => expect(screen.getByTestId('composer-input').props.value).toBe('Before claim'));
    dismiss.mockClear();
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await waitFor(() => expect(screen.getByText('Message was not sent')).toBeTruthy());
    expect(screen.getByTestId('composer-input').props.value).toBe('');
    expect(dismiss).toHaveBeenCalledTimes(1);
  } finally { dismiss.mockRestore(); }
});

test('thread Design preview uses the normal chat row and opens the exact published screen', async () => {
  const target = { project_id: 'example', design_id: 'orders', view_id: 'phone' };
  const dashboard_link = { dashboard: 'design', target, title: 'Phone screen', subtitle: 'Orders', revision_id: 'a'.repeat(64) };
  const attachments = [{ key: 'b'.repeat(64), mime: 'image/png' }];
  const fs = require('expo-file-system/legacy');
  const makeDir = jest.spyOn(fs, 'makeDirectoryAsync').mockResolvedValue(undefined);
  const getInfo = jest.spyOn(fs, 'getInfoAsync').mockResolvedValue({ exists: false });
  const write = jest.spyOn(fs, 'writeAsStringAsync').mockResolvedValue(undefined);
  mockFetchBlob.mockResolvedValueOnce({ blob_sha: attachments[0].key,
    content_b64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=' });
  try {
    await open('Review the phone screen', undefined, { dashboard_link, attachments });
    const reply = screen.UNSAFE_getAllByType((TranscriptRow as any).type).find(row => !row.props.item.isUser)!;
    expect(reply.props.item.dashboardLink).toEqual(dashboard_link);
    expect(reply.props.item.attachments).toEqual(attachments);
    const image = await screen.findByTestId('design-link-image');
    expect(image.props.source.uri).toContain(`${attachments[0].key}.png`);
    expect(mockFetchBlob).toHaveBeenCalledWith(attachments[0].key);
    fireEvent.press(screen.getByTestId('design-link-preview'));
    const { router } = require('expo-router');
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/pentacle/dashboard/[dashboardId]', params: {
      dashboardId: 'design', projectId: 'example', designId: 'orders', viewId: 'phone', revisionId: 'a'.repeat(64),
    }});
  } finally { makeDir.mockRestore(); getInfo.mockRestore(); write.mockRestore(); }
});

test.each([{ full_text: false }, { source_missing: true }])('thread history hides Design metadata for an incomplete source', async patch => {
  await open('Review', undefined, { ...patch, dashboard_link: { dashboard: 'design', target: {
    project_id: 'example', design_id: 'orders', view_id: 'phone' }, title: 'Phone screen' }, attachments: [{ key: 'b'.repeat(64), mime: 'image/png' }] });
  expect(screen.queryByTestId('design-link-preview')).toBeNull();
});

test('a parked thread opened from its original link retains the exact Design target', async () => {
  const id = mockData.show.thread_id;
  const row = { ...mockData.timeline.entries[0], dashboard_link: { dashboard: 'design', target: {
    project_id: 'example', design_id: 'orders', view_id: 'phone' }, title: 'Phone screen' },
    attachments: [{ key: 'c'.repeat(64), mime: 'image/png' }] };
  mockRead.mockReset().mockImplementation(async ({ type }) => {
    if (type === 'thread_ledger.thread.list') return { ...mockData.list, view: 'open_attention', threads: [] };
    if (type === 'thread_ledger.thread.show') return { ...mockData.show, state: 'parked', lead: null,
      lead_qualifies: false, append_target: null };
    if (type === 'thread_ledger.timeline') return { ...mockData.timeline, entries: [row],
      next_key: [row.happened_at, row.subject_id, row.subject_kind, row.subject_stream] };
    throw new Error('Unexpected fixture request');
  });
  render(<ThreadsScreen initialThreadId={id} />);
  fireEvent.press(await screen.findByTestId('design-link-preview'));
  expect(require('expo-router').router.push).toHaveBeenLastCalledWith({ pathname: '/pentacle/dashboard/[dashboardId]', params: {
    dashboardId: 'design', projectId: 'example', designId: 'orders', viewId: 'phone',
  }});
});

// This is a real mounted tab and shared transcript, with only the wire isolated.
test('authorized cyan filing colors list and header marks while the transcript uses the standard background', async () => {
  const priorTheme = getActiveTheme().name;
  setActiveTheme('dark');
  mockLaneInventory = { lanes: [{ lane_id: 'lane-fixture', title: 'Projects' }] };
  const filing = { home_lane: 'lane-fixture', color_key: 'cyan', sequence: 1 };
  mockRead.mockReset().mockResolvedValueOnce({ ...mockData.list, threads: [{ ...mockData.list.threads[0], filing }] })
    .mockResolvedValueOnce({ ...mockData.show, filing }).mockResolvedValueOnce(mockData.timeline);
  try {
    render(<ThreadsScreen />);
    const row = await screen.findByLabelText('Open Existing');
    const mark = row.findAll(node => StyleSheet.flatten(node.props.style)?.backgroundColor !== undefined)[0];
    expect(StyleSheet.flatten(mark.props.style).backgroundColor).toBe('#55cfe7');
    fireEvent.press(row);
    const list = await screen.findByTestId('transcript-list');
    const colors = [];
    for (let node: typeof list | null = list; node; node = node.parent) {
      const color = StyleSheet.flatten(node.props.style)?.backgroundColor;
      if (color) colors.push(color);
    }
    expect(colors).toContain(getActiveTheme().palette.ink);
    expect(StyleSheet.flatten(screen.getByTestId('thread-transcript-shell').props.style).backgroundColor).toBe(getActiveTheme().palette.ink);
    expect(StyleSheet.flatten(screen.getByTestId('thread-mark').props.style).backgroundColor).toBe('#55cfe7');
  } finally {
    mockLaneInventory = null;
    act(() => { setActiveTheme(priorTheme); });
  }
});

const statusWire = require('./fixtures/thread-status/status-current.json');
const olderStatusWire = require('./fixtures/thread-status/status-log-page.json');
const decisionsStatusWire = require('./fixtures/thread-status/status-decisions.json');
const emptyStatusWire = require('./fixtures/thread-status/status-empty.json');
const unknownStatusWire = require('./fixtures/thread-status/status-unknown-freshness.json');
const statusType = 'thread_ledger.thread.status';
const timelineType = 'thread_ledger.timeline';
const responseFor = (requestId: string, value: any) => ({ ...value, request_id: requestId, thread_id: mockData.show.thread_id });
const sourceOf = (entry: any) => ({ happened_at: entry.happened_at, subject_id: entry.subject_id, subject_kind: entry.subject_kind, subject_stream: entry.subject_stream });

afterEach(() => { jest.useRealTimers(); });

async function openStatus(initial = statusWire, anchor?: (request: any, requestId: string) => unknown, older: any = olderStatusWire,
  entries = mockData.timeline.entries.slice(0, 2)) {
  // Advance list layout and the exact-source positioning deadline inside act.
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  const last = entries[1];
  const page = { ...mockData.timeline, entries, has_more: mockData.timeline.entries.length > entries.length,
    next_key: [last.happened_at, last.subject_id, last.subject_kind, last.subject_stream] };
  mockRead.mockReset().mockImplementation((request: any, requestId: string) => {
    switch (request.type) {
      case 'thread_ledger.thread.list': return Promise.resolve(mockData.list);
      case 'thread_ledger.thread.show': return Promise.resolve(mockData.show);
      case timelineType: return Promise.resolve(request.anchor_key ? anchor?.(request, requestId) :
        request.include_milestones ? { ...page, entries: [], next_key: null, request_id: requestId } : page);
      case statusType: return Promise.resolve(responseFor(requestId, request.decisions ? decisionsStatusWire : request.before ? older : initial));
    }
  });
  render(<ThreadsScreen />);
  fireEvent.press(await screen.findByLabelText('Open Existing'));
  await screen.findByTestId('transcript-list');
  await act(async () => { await Promise.resolve(); });
}

test('one Status sheet retains the summary while its log pages and filters decisions', async () => {
  await openStatus();
  const composer = screen.getByTestId('composer-input');
  const transcript = screen.getByTestId('transcript-list');
  const chip = statusChip(false);
  expect(chip.props.accessibilityValue.text).toBe('2 of 2 criteria met');
  fireEvent.press(chip);
  expect(await screen.findByText(statusWire.current.objective.text)).toBeTruthy();
  expect(statusChip(true)).toBe(chip);
  expect(screen.queryByTestId('composer-input')).toBeNull();
  expect(screen.queryByTestId('transcript-list')).toBeNull();
  const scroll = screen.getByTestId('thread-status-scroll');
  expect(screen.getByLabelText('2 of 2 success criteria met')).toBeTruthy();
  expect(screen.getByText('Next ' + statusWire.current.progress.next)).toBeTruthy();
  expect(screen.getByText(/2 messages from you/)).toBeTruthy();
  expect(screen.queryByText(/May be behind/)).toBeNull();
  expect(screen.getByRole('header', { name: 'Event log' })).toBeTruthy();
  expect(screen.queryByText(/^(Recent decisions|Accepted design|Needs you)$/i)).toBeNull();
  expect(screen.getByLabelText('All events').props.accessibilityState.selected).toBe(true);
  expect(screen.getByText('Partial history')).toBeTruthy();
  const decision = statusWire.events.find((entry: any) => entry.kind === 'decision');
  expect(screen.queryByText(decision.reason)).toBeNull();
  const toggle = screen.getByTestId('thread-status-reason-' + decision.sequence);
  fireEvent.press(toggle);
  expect(toggle.props.accessibilityState.expanded).toBe(true);
  expect(screen.getByText(decision.reason)).toBeTruthy();
  expect(screen.getByLabelText('Show in thread: ' + decision.choice)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('More status events'));
  const older = olderStatusWire.events.at(-1);
  expect(await screen.findByLabelText('Source: ' + older.text)).toBeTruthy();
  expect(mockRead.mock.calls.filter(([request]) => request.type === statusType && request.before).map(([request]) => request.before)).toEqual([6]);
  fireEvent.press(screen.getByLabelText('Decisions'));
  const prior = decisionsStatusWire.events.at(-1);
  expect(StyleSheet.flatten((await screen.findByText(prior.choice)).props.style).textDecorationLine).toBe('line-through');
  expect(screen.getAllByText('Superseded')).toHaveLength(2);
  expect(screen.getByLabelText('Decisions').props.accessibilityState.selected).toBe(true);
  expect(screen.queryByLabelText('Source: ' + older.text)).toBeNull();
  expect(screen.getByText(statusWire.current.progress.result)).toBeTruthy();
  expect(screen.getByTestId('thread-status-scroll')).toBe(scroll);
  expect(mockRead.mock.calls.filter(([request]) => request.type === statusType && request.decisions === true)).toHaveLength(1);
  fireEvent.press(statusChip(true));
  expect(statusChip(false)).toBe(chip);
  expect(screen.getByTestId('composer-input')).toBe(composer);
  expect(screen.getByTestId('transcript-list')).toBe(transcript);
  expect(mockRead.mock.calls.filter(([request]) => request.type === timelineType && request.include_milestones === true)).toHaveLength(1);
});

test.each([
  [emptyStatusWire, 'No status yet'],
  [unknownStatusWire, /^Updated .+\d:\d\d( [AP]M)?$/],
  [{ ...statusWire, freshness: { ...statusWire.freshness, operator_messages_since_save: 0 } }, /0 messages from you since this update/],
  [{ ...statusWire, freshness: { ...statusWire.freshness, operator_messages_since_save: 3 } }, /3 messages from you since this update$/],
])('status distinguishes empty, unknown, zero and stale readings', async (value, expected) => {
  await openStatus(value);
  fireEvent.press(statusChip(false));
  expect(await screen.findByText(expected)).toBeTruthy();
  expect(screen.queryByText(/Message count unknown/)).toBeNull();
  if (value === emptyStatusWire) {
    expect(screen.queryByText('Success criteria')).toBeNull();
    expect(statusChip(true).props.accessibilityValue.text).toBe('Progress unknown');
  }
});

for (const loaded of [true, false]) {
  test.each(['direct_message', 'direct_reply'])(`combined Status keeps the ${loaded ? 'loaded' : 'off-page'} %s preview inert and opens the full source`, async compactKind => {
    const message = { subject_kind: 'direct_message', subject_stream: 'example:first', subject_id: 'request-a',
      happened_at: '2026-12-20T03:00:01Z' };
    const reply = { subject_kind: 'direct_reply', subject_stream: 'example:second', subject_id: '42',
      happened_at: '2026-12-20T03:00:02Z' };
    const [compact, full] = compactKind === 'direct_message' ? [message, reply] : [reply, message];
    const words = 'Read the entire plan. ' + 'Bring a sample. '.repeat(24) + 'Keep the final copy.';
    const rows = [reply, message].map(source => ({
      ...source, entry_kind: source.subject_kind, author: source === message ? 'operator' : source.subject_stream,
      source_missing: false, detail: '', pointer: {}, opening_words: source === compact ? 'Only the opening' : 'Read the entire plan.',
      ...(source === full ? { full_text: true, text: words }
        : source === reply ? { full_text: false, text: 'Only the opening' } : {}),
    }));
    // Loaded rows must work with an older Status response. Off-page availability comes from the reference.
    const source = loaded ? compact : { ...compact, full_text: false };
    const objective = { ...statusWire.current.objective, source };
    const check = { ...statusWire.current.checks[0], source };
    const [first, second] = statusWire.current.decisions;
    const decisions = [{ ...first, source }, { ...second, source: loaded ? full : { ...full, full_text: true } }];
    const key = [full.happened_at, full.subject_id, full.subject_kind, full.subject_stream];
    const status = { ...statusWire, current: { ...statusWire.current, objective, checks: [check], decisions },
      events: [...decisions, check, objective], next_before: null };
    await openStatus(status, (_request, requestId) => ({ ...mockData.timeline, request_id: requestId,
      entries: rows.filter(row => row.full_text), next_key: key }), undefined, loaded ? rows : undefined);

    if (loaded) {
      expect(screen.getByText('Only the opening')).toBeTruthy();
      expect(screen.queryByText('Preview')).toBeNull();
      expect(screen.queryByTestId('thread-event-toggle-' + first.sequence)).toBeNull();
      const list = screen.UNSAFE_getByType(FlatList);
      const index = list.props.data.findIndex((item: any) => item.text === words);
      expect(index).toBeGreaterThanOrEqual(0);
      const item = list.props.data[index];
      act(() => list.props.onViewableItemsChanged({ viewableItems: [{ item, index, isViewable: true, key: item.id }] }));
    } else expect(screen.queryByText(words)).toBeNull();
    fireEvent.press(statusChip(false));
    fireEvent.press(await screen.findByLabelText('Decision: ' + first.choice));
    expect(screen.getByText(first.reason)).toBeTruthy();
    expect(screen.queryByLabelText('Show in thread: ' + first.choice)).toBeNull();
    expect(screen.getAllByText(objective.text)).toHaveLength(2);
    expect(screen.getAllByText(check.text)).toHaveLength(2);
    expect(screen.queryByLabelText('Objective source')).toBeNull();
    expect(screen.queryByLabelText('Criterion source: ' + check.text)).toBeNull();
    expect(screen.queryByTestId('thread-status-source-' + check.sequence)).toBeNull();
    expect(screen.queryByTestId('thread-status-source-' + objective.sequence)).toBeNull();
    fireEvent.press(screen.getByLabelText('Decision: ' + second.choice));
    fireEvent.press(screen.getByLabelText('Show in thread: ' + second.choice));
    // The loading sheet carries the reader's test ID until the source arrives.
    const target = loaded ? 'thread-status-source-highlight' : 'thread-status-source-reader';
    await waitFor(() => expect(within(screen.getByTestId(target)).getByText(words)).toBeTruthy());
    const anchors = mockRead.mock.calls.filter(([request]) => request.anchor_key);
    expect(anchors.map(([request]) => request)).toEqual(loaded ? [] : [
      { type: timelineType, thread: mockData.show.thread_id, full: true, limit: 1, anchor_key: key },
    ]);
  });
}

test('loaded source follows the exact durable echoed input key and returns to the same Status sheet', async () => {
  const entry = mockData.timeline.entries[1];
  const objective = { ...statusWire.current.objective, source: sourceOf(entry) };
  await openStatus({ ...statusWire, current: { ...statusWire.current, objective } });
  const composer = screen.getByTestId('composer-input');
  const list = screen.UNSAFE_getByType(FlatList);
  const row = list.props.data.find((item: any) => item.isUser);
  expect(row.id).toBe('thread-input-fixture-request');
  act(() => list.props.onViewableItemsChanged({ viewableItems: [{ item: row, index: 1, isViewable: true, key: row.id }] }));
  fireEvent.press(statusChip(false));
  expect(await screen.findByLabelText('Objective source')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Objective source'));
  expect(await screen.findByTestId('thread-status-source-highlight')).toBeTruthy();
  expect(screen.UNSAFE_getByType(FlatList)).toBe(list);
  expect(screen.queryByTestId('thread-status-source-reader')).toBeNull();
  expect(mockRead.mock.calls.filter(([request]) => request.anchor_key)).toHaveLength(0);
  fireEvent.press(screen.getByLabelText('Back to Status'));
  expect(screen.getByText(objective.text)).toBeTruthy();
  fireEvent.press(statusChip(true));
  expect(screen.getByTestId('composer-input')).toBe(composer);
});

test.each(['objective', 'decision', 'unflagged direct decision', 'old-server mismatch'])('unloaded %s source makes one exact ordinary read and preserves Back', async kind => {
  const mismatch = kind === 'old-server mismatch';
  const decision = kind === 'unflagged direct decision'
    ? decisionsStatusWire.events.find((event: any) => event.source.subject_kind === 'direct_message')
    : kind === 'decision' ? decisionsStatusWire.events.at(-1) : null;
  if (kind === 'unflagged direct decision') expect(decision.source.full_text).toBeUndefined();
  const source = (decision ?? statusWire.current.objective).source;
  const key = [source.happened_at, source.subject_id, source.subject_kind, source.subject_stream];
  const row = {
    ...mockData.timeline.entries[1], ...source, entry_kind: source.subject_kind, text: 'Exact older source', opening_words: 'Exact older source',
    request_id: source.subject_id, voice: { duration_s: 3 }, full_text: true,
    ...(mismatch ? { subject_id: 'unrelated-neighbor', text: 'Adjacent unrelated text' } : {}),
  };
  await openStatus(statusWire, (_request, requestId) => ({ ...mockData.timeline, request_id: requestId, entries: [row],
    next_key: [row.happened_at, row.subject_id, row.subject_kind, row.subject_stream] }));
  const composer = screen.getByTestId('composer-input');
  const transcript = screen.getByTestId('transcript-list');
  fireEvent.press(statusChip(false));
  if (decision) {
    fireEvent.press(await screen.findByLabelText('Decisions'));
    fireEvent.press(await screen.findByLabelText('Decision: ' + decision.choice));
    fireEvent.press(screen.getByLabelText('Show in thread: ' + decision.choice));
  } else fireEvent.press(await screen.findByLabelText('Objective source'));
  expect(await screen.findByText(mismatch ? 'Source unavailable' : 'Exact older source')).toBeTruthy();
  expect(screen.queryByText('Adjacent unrelated text')).toBeNull();
  if (!mismatch) {
    expect(screen.getByTestId('thread-status-source-reader')).toBeTruthy();
    expect(screen.queryByTestId('new-messages-pill')).toBeNull();
    expect(screen.getByTestId('transcript-list')).toBe(transcript);
  }
  const calls = mockRead.mock.calls.filter(([request]) => request.anchor_key);
  expect(calls.map(([request]) => request)).toEqual([{ type: timelineType, thread: mockData.show.thread_id, full: true, limit: 1, anchor_key: key }]);
  expect(screen.queryByTestId('composer-input')).toBeNull();
  fireEvent.press(screen.getByLabelText('Back to Status'));
  expect(screen.getByText(statusWire.current.objective.text)).toBeTruthy();
  if (decision) {
    expect(screen.getByLabelText('Decisions').props.accessibilityState.selected).toBe(true);
    expect(screen.getByText(decision.reason)).toBeTruthy();
  }
  fireEvent.press(statusChip(true));
  expect(screen.getByTestId('composer-input')).toBe(composer);
  expect(screen.getByTestId('transcript-list')).toBe(transcript);
  expect(screen.queryByText('Exact older source')).toBeNull();
});

test('a summary opened in the exact source reader still gets room to hold its top', async () => {
  const source = statusWire.current.objective.source;
  const row = { ...mockData.timeline.entries[1], ...source, text: 'Exact older source', opening_words: 'Exact older source',
    request_id: source.subject_id, full_text: true, summary: { text: 'The short version', revision: 1 } };
  await openStatus(statusWire, (_request, requestId) => ({ ...mockData.timeline, request_id: requestId, entries: [row],
    next_key: [row.happened_at, row.subject_id, row.subject_kind, row.subject_stream] }));
  fireEvent.press(statusChip(false));
  fireEvent.press(await screen.findByLabelText('Objective source'));
  await screen.findByTestId('thread-status-source-reader');
  const list = screen.getByTestId('transcript-list');
  act(() => {
    list.props.onLayout({ nativeEvent: { layout: { height: 600 } } });
    list.props.onContentSizeChange(300, 100);
  });
  const native = require('react-native/jest/MockNativeMethods').default;
  let top = 400;
  native.measureInWindow.mockImplementation((done: (x: number, y: number, w: number, h: number) => void) => done(0, top, 300, 60));
  const toggle = screen.getByLabelText('Show original message');
  fireEvent.press(toggle);
  let held = toggle.parent!;
  while (!held.props.onLayout) held = held.parent!;
  top = 120;
  fireEvent(held, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 900 } } });
  // 280 to scroll, a 600 point window and 100 of content.
  await waitFor(() => expect(StyleSheet.flatten(screen.getByTestId('summary-spacer').props.style).height).toBe(780));
  native.measureInWindow.mockReset();
});

test('failed positioning of a loaded ledger source uses the one exact fallback without ordinary paging', async () => {
  const entry = mockData.timeline.entries[1];
  const objective = { ...statusWire.current.objective, source: sourceOf(entry) };
  await openStatus({ ...statusWire, current: { ...statusWire.current, objective } }, (_request, requestId) => ({
    ...mockData.timeline, request_id: requestId, entries: [{ ...entry, text: 'Position failure exact source' }],
    next_key: [entry.happened_at, entry.subject_id, entry.subject_kind, entry.subject_stream],
  }));
  fireEvent.press(statusChip(false));
  fireEvent.press(await screen.findByLabelText('Objective source'));
  // No native visible target was certified; a measured-index failure or the
  // bounded position deadline must take the exact ordinary read instead.
  await waitFor(() => expect(screen.getByText('Position failure exact source')).toBeTruthy(), { timeout: 2600 });
  expect(mockRead.mock.calls.filter(([request]) => request.anchor_key)).toHaveLength(1);
  expect(mockRead.mock.calls.filter(([request]) => request.after_key)).toHaveLength(0);
  fireEvent.press(screen.getByLabelText('Back to Status'));
  expect(screen.getByText(objective.text)).toBeTruthy();
});

// Facts whose sources are the two rows on screen: his message carries the objective and the decisions.
function onScreenFacts() {
  const [reply, mine] = mockData.timeline.entries;
  const at = (fact: any) => fact.source ? { ...fact, source: sourceOf(fact.kind === 'check' ? reply : mine) } : fact;
  return { ...statusWire, current: { ...statusWire.current, objective: at(statusWire.current.objective),
    checks: statusWire.current.checks.map(at), decisions: statusWire.current.decisions.map(at) },
    // A page holds 25 facts, so one progress fact makes room for the objective.
    events: [...statusWire.events.filter((fact: any) => fact.sequence !== 6), statusWire.current.objective].map(at), next_before: null };
}
const lineNumbers = () => screen.queryAllByTestId(/^thread-event-line-/).map(node => Number(node.props.testID.split('-').pop()))
  .filter((value, index, all) => all.indexOf(value) === index);
const statusReads = () => mockRead.mock.calls.filter(([request]) => request.type === statusType).length;

test('held objectives and decisions read as lines after their source message, and checks read the same way', async () => {
  await openStatus(onScreenFacts());
  await waitFor(() => expect(lineNumbers()).toEqual([8, 29, 1, 7, 20, 28]));
  const objective = within(screen.getByTestId('thread-event-line-1'));
  expect(objective.getByText('Objective set')).toBeTruthy();
  expect(objective.getByText(statusWire.current.objective.text)).toBeTruthy();
  expect(objective.getByTestId('thread-objective-mark')).toBeTruthy();
  const decision = within(screen.getByTestId('thread-event-line-28'));
  expect(decision.getByText('Decision')).toBeTruthy();
  expect(decision.getByText('P28')).toBeTruthy();
  const strength = (node: any) => { const style = StyleSheet.flatten(node.props.style); return [style.color, style.fontFamily]; };
  expect(strength(objective.getByText(statusWire.current.objective.text)))
    .toEqual(strength(decision.getByText(statusWire.events.find((entry: any) => entry.sequence === 28).choice)));
  const old = within(screen.getByTestId('thread-event-line-7'));
  expect(old.getByText('Superseded')).toBeTruthy();
  const title = old.getByText(statusWire.events.find((entry: any) => entry.sequence === 7).choice);
  expect(StyleSheet.flatten(title.props.style).textDecorationLine).toBe('line-through');
  expect(screen.queryByText(/^Objective$|^(Objective|Decision) ⌄$/)).toBeNull();
  expect(screen.getAllByText('Met')).toHaveLength(2);

  // The screen matcher folds line breaks, so the expected words are folded too.
  const words = mockData.timeline.entries[1].text.replace(/\s+/g, ' ');
  const shown = () => within(screen.getByTestId('thread-event-line-28')).queryByText(words);
  expect(shown()).toBeNull();
  const native = require('react-native/jest/MockNativeMethods').default;
  native.measureInWindow.mockImplementation((done: (x: number, y: number, w: number, h: number) => void) => done(0, 100, 300, 60));
  fireEvent.press(screen.getByTestId('thread-event-toggle-28'));
  expect(shown()).toBeTruthy();
  fireEvent.press(screen.getByTestId('thread-event-toggle-28'));
  expect(shown()).toBeNull();
  native.measureInWindow.mockReset();

  const reads = statusReads();
  await act(async () => { fireEvent.press(screen.getByText('Load earlier messages')); await Promise.resolve(); });
  expect(statusReads()).toBe(reads);
});

// 30 facts, 25 on the first page: P3 is held only as a current decision, P2 not at all until More.
test('the chat draws only the facts the client holds and asks for no older ones', async () => {
  const src = sourceOf(mockData.timeline.entries[1]);
  const template = (sequence: number) => statusWire.events.find((entry: any) => entry.sequence === sequence);
  const decision = (sequence: number) => ({ ...template(28), sequence, source: src, supersedes: undefined });
  const progress = (sequence: number) => ({ ...template(30), sequence });
  const objective = { ...statusWire.current.objective, sequence: 1, source: src };
  const first = { ...statusWire, current: { ...statusWire.current, objective, checks: [], decisions: [decision(28), decision(3)] },
    events: Array.from({ length: 25 }, (_, index) => 30 - index).map(sequence => sequence === 28 ? decision(28) : progress(sequence)),
    next_before: 6 };
  const older = { ...first, events: [progress(5), progress(4), decision(3), decision(2), objective], next_before: null };
  await openStatus(first, undefined, older);
  await waitFor(() => expect(lineNumbers()).toEqual([1, 3, 28]));

  const reads = statusReads();
  await act(async () => { fireEvent.press(screen.getByText('Load earlier messages')); await Promise.resolve(); });
  expect(statusReads()).toBe(reads);

  fireEvent.press(statusChip(false));
  await screen.findByTestId('thread-status-scroll');
  await act(async () => { fireEvent.press(await screen.findByLabelText('More status events')); });
  fireEvent.press(statusChip(true));
  await waitFor(() => expect(lineNumbers()).toEqual([1, 2, 3, 28]));

  // Opening Status again reads the first page, which replaces the older one.
  fireEvent.press(statusChip(false));
  await screen.findByTestId('thread-status-scroll');
  await act(async () => { await Promise.resolve(); });
  fireEvent.press(statusChip(true));
  await waitFor(() => expect(lineNumbers()).toEqual([1, 3, 28]));
});

test('a replaced decision stays replaced in every held copy, and the Status log uses the same labels and mark', async () => {
  const wire = onScreenFacts();
  wire.events = wire.events.map((fact: any) => fact.sequence === 28 ? { ...fact, active: false } : fact);
  await openStatus(wire);
  await waitFor(() => expect(within(screen.getByTestId('thread-event-line-28')).getByText('Superseded')).toBeTruthy());
  fireEvent.press(statusChip(false));
  await screen.findByTestId('thread-status-scroll');
  expect((await screen.findAllByText('Objective set')).length).toBeGreaterThan(0);
  expect(screen.getAllByTestId('thread-objective-mark').length).toBeGreaterThan(0);
});

test('a saved scope is one line with its ring and no number, a replaced one stays, and the log names it the same', async () => {
  const wire = onScreenFacts();
  const [, mine] = mockData.timeline.entries;
  const spare = wire.events.filter((fact: any) => fact.kind === 'progress' && fact.sequence !== wire.current.progress.sequence).slice(0, 2);
  const scopes = spare.map((fact: any, index: number) => ({ kind: 'scope', sequence: fact.sequence, saved_at: fact.saved_at,
    text: ['Web and phone', 'Web only'][index], source: sourceOf(mine) }));
  wire.events = wire.events.map((fact: any) => scopes.find((scope: any) => scope.sequence === fact.sequence) ?? fact);
  wire.current = { ...wire.current, scope: scopes[0] };
  await openStatus(wire);
  for (const scope of scopes) {
    const line = within(await screen.findByTestId(`thread-event-line-${scope.sequence}`));
    expect(line.getByText('Scope set')).toBeTruthy();
    expect(line.getByText(scope.text)).toBeTruthy();
    expect(line.getByTestId('thread-scope-mark')).toBeTruthy();
    // The ring takes the thread's colour, as the objective's mark does.
    const { Circle } = require('react-native-svg');
    expect(line.UNSAFE_getByType(Circle).props.stroke)
      .toBe(within(screen.getByTestId('thread-event-line-1')).UNSAFE_getAllByType(Circle)[0].props.stroke);
    expect(line.queryByText(`P${scope.sequence}`)).toBeNull();
  }
  const [first] = scopes;
  const words = mine.text.replace(/\s+/g, ' ');
  const shown = () => within(screen.getByTestId(`thread-event-line-${first.sequence}`)).queryByText(words);
  const native = require('react-native/jest/MockNativeMethods').default;
  native.measureInWindow.mockImplementation((done: (x: number, y: number, w: number, h: number) => void) => done(0, 100, 300, 60));
  expect(shown()).toBeNull();
  fireEvent.press(screen.getByTestId(`thread-event-toggle-${first.sequence}`));
  expect(shown()).toBeTruthy();
  fireEvent.press(screen.getByTestId(`thread-event-toggle-${first.sequence}`));
  expect(shown()).toBeNull();
  native.measureInWindow.mockReset();
  fireEvent.press(statusChip(false));
  await screen.findByTestId('thread-status-scroll');
  expect((await screen.findAllByText('Scope set')).length).toBeGreaterThan(0);
  expect(screen.getAllByTestId('thread-scope-mark').length).toBeGreaterThan(0);
});

test('a preview row draws no line, as it drew no marker', async () => {
  const entries = mockData.timeline.entries;
  const saved = entries[1];
  entries[1] = { ...saved, full_text: false, text: undefined };
  try {
    await openStatus(onScreenFacts());
    // The checks read after the other message, which has its full words.
    await waitFor(() => expect(lineNumbers()).toEqual([8, 29]));
  } finally { entries[1] = saved; }
});

const filed = (kind: 'spec' | 'goal' | 'lane', extra: object = {}) => ({ kind, id: `${kind}-1`, name: `The ${kind}`, created: false, points: [1], ...extra });
const filing = (order: number, saved_at: string, items: object[] = [filed('lane', { id: `lane-${order}`, name: `Card ${order}` })]) => ({ saved_at, order, items });
// Where each name sits in the drawn tree. The list is inverted, so the newest row comes first.
const treeText = (node: any): string => typeof node === 'string' ? `${node}\n`
  : Array.isArray(node) ? node.map(treeText).join('') : node?.children?.map(treeText).join('') ?? '';
const drawn = (...words: string[]) => {
  const tree = treeText(screen.toJSON());
  return words.map(word => tree.indexOf(word)).every((at, index, all) => at >= 0 && (!index || all[index - 1] < at));
};
const rowWords = () => mockData.timeline.entries.slice(0, 2).map((entry: any) => entry.text.split('\n')[0]) as [string, string];

test('the status read\'s filing cards draw their lines and open each home', async () => {
  const push = require('expo-router').__mock.push as jest.Mock;
  push.mockClear();
  await openStatus({ ...onScreenFacts(), filings: [filing(9, '2026-12-20T03:00:05+00:00', [
    filed('spec', { created: true, lane_id: 'lane-9', goal_id: 'g_9', epic_id: 'epic_9' }), filed('goal', { lane_id: 'lane-9', goal_id: 'g_9' }),
    filed('lane', { created: true }), filed('spec', { id: 'spec-2', name: 'Loose' })])] });
  const card = within(await screen.findByTestId('thread-filing-card-9'));
  for (const words of ['Spec created', 'Goal updated', 'Lane created', 'Spec updated', 'The spec', 'The goal', 'The lane', 'Loose']) expect(card.getByText(words)).toBeTruthy();
  expect(card.queryByText(/P1/)).toBeNull();
  expect(card.getAllByText('›')).toHaveLength(3);
  fireEvent.press(card.getByLabelText('Spec created: The spec'));
  fireEvent.press(card.getByLabelText('Goal updated: The goal'));
  fireEvent.press(card.getByLabelText('Lane created: The lane'));
  fireEvent.press(card.getByLabelText('Spec updated: Loose'));
  expect(push.mock.calls.map(([to]) => to)).toEqual([
    { pathname: '/pentacle/lanes', params: { lane: 'lane-9', goal: 'g_9', spec: 'spec-1' } },
    { pathname: '/pentacle/lanes', params: { lane: 'lane-9', goal: 'g_9' } },
    { pathname: '/pentacle/lanes', params: { lane: 'lane-1' } },
  ]);
});

test('the thread chat holds the three homes of one status call under one mark, created and updated', async () => {
  const three = (created: boolean) => (['spec', 'goal', 'lane'] as const).map(kind => filed(kind, { created,
    ...(kind !== 'lane' && { lane_id: 'lane-9', goal_id: 'g_9' }) }));
  await openStatus({ ...onScreenFacts(), filings: [filing(1, '2026-12-20T03:00:05+00:00', three(true)),
    filing(2, '2026-12-20T03:00:09+00:00', three(false))] });
  for (const [order, verb] of [[1, 'created'], [2, 'updated']] as const) {
    const card = within(await screen.findByTestId(`thread-filing-card-${order}`));
    expect(card.getAllByTestId('thread-filing-mark')).toHaveLength(1);
    for (const home of ['Spec', 'Goal', 'Lane']) expect(card.getByText(`${home} ${verb}`)).toBeTruthy();
  }
});

test('a card follows the message of its saved time, and an older one waits for the earlier history', async () => {
  const [reply, mine] = rowWords();
  await openStatus({ ...onScreenFacts(), filings: [filing(3, '2026-12-20T03:00:09Z'), filing(2, '2026-12-20T03:00:05Z'), filing(1, '2026-12-20T02:00:00Z')] });
  await screen.findByTestId('thread-filing-card-3');
  expect(drawn(reply, 'Card 3', mine, 'Card 2')).toBe(true);
  // "Load earlier messages" is still offered.
  expect(screen.queryByTestId('thread-filing-card-1')).toBeNull();
  const reads = statusReads();
  await act(async () => { fireEvent.press(screen.getByText('Load earlier messages')); await Promise.resolve(); });
  expect(statusReads()).toBe(reads);
});

test('a card older than every message stands at the top once the earlier history is exhausted', async () => {
  const [reply, mine] = rowWords();
  await openStatus({ ...onScreenFacts(), filings: [filing(1, '2026-12-20T02:00:00Z')] });
  await waitFor(() => expect(lineNumbers()).toEqual([8, 29, 1, 7, 20, 28]));
  expect(screen.queryByTestId('thread-filing-card-1')).toBeNull();
  const impl = mockRead.getMockImplementation()!;
  mockRead.mockImplementation((request: any, requestId: string) => request.type === timelineType && request.after_key
    ? Promise.resolve({ ...mockData.timeline, entries: [], next_key: null }) : impl(request, requestId));
  await act(async () => { fireEvent.press(screen.getByText('Load earlier messages')); await Promise.resolve(); });
  await screen.findByTestId('thread-filing-card-1');
  expect(screen.queryByText('Load earlier messages')).toBeNull();
  expect(drawn(reply, 'Card 1', mine)).toBe(true);
});

test('a status reply without filings draws no card', async () => {
  await openStatus(onScreenFacts());
  await waitFor(() => expect(lineNumbers()).toEqual([8, 29, 1, 7, 20, 28]));
  expect(screen.queryAllByTestId(/^thread-filing-/)).toHaveLength(0);
});

// One check per id in Chat, from the current status only, under its newest evidence message.
const checkAt = (sequence: number, state: string, source: any) => ({
  ...statusWire.current.checks.find((check: any) => check.sequence === 29), sequence, state, source });
function movedCheck(currentSource?: object) {
  const [reply, mine] = mockData.timeline.entries;
  const base = onScreenFacts();
  const newest = checkAt(29, 'met', currentSource ?? sourceOf(reply));
  return { ...base, current: { ...base.current, checks: [newest] },
    events: base.events.map((event: any) => event.sequence === 29 ? newest
      : event.sequence === 8 ? checkAt(8, 'open', sourceOf(mine)) : event) };
}

test('Chat shows a moved check once, from the current status, under its newest source', async () => {
  await openStatus(movedCheck());
  await waitFor(() => expect(lineNumbers()).toContain(29));
  expect(lineNumbers()).not.toContain(8);
  expect(within(screen.getByTestId('thread-event-line-29')).getByText('Met')).toBeTruthy();
  expect(screen.queryByText('Open')).toBeNull();
  expect(screen.queryByText('Criterion')).toBeNull();
});

test('an unloaded check source waits and never falls back to the older revision', async () => {
  await openStatus(movedCheck({ ...sourceOf(mockData.timeline.entries[0]), subject_id: 'not-loaded' }));
  await waitFor(() => expect(lineNumbers()).toContain(1));
  expect(lineNumbers()).not.toContain(29);
  expect(lineNumbers()).not.toContain(8);
  expect(screen.queryByText('Open')).toBeNull();
});

test('facts under one message read in sequence order, checks among them', async () => {
  const base = onScreenFacts();
  const mine = sourceOf(mockData.timeline.entries[1]);
  const moved = (fact: any) => fact.kind === 'check' ? { ...fact, source: mine } : fact;
  await openStatus({ ...base, current: { ...base.current, checks: base.current.checks.map(moved) }, events: base.events.map(moved) });
  await waitFor(() => expect(lineNumbers()).toEqual([1, 7, 8, 20, 28, 29]));
});

const renamed = (fields: object) => ({ subject_kind: 'thread_event', entry_kind: 'thread_event', subject_id: '41',
  subject_stream: '', detail: 'renamed', text: 'Threads design', opening_words: 'Threads design', full_text: true,
  source_missing: false, pointer: {}, ...fields });

test.each([
  ['Renamed to Threads design', {}],
  ['Renamed to Activity', { text: 'Activity', opening_words: 'Activity' }],
  ['Thread renamed', { text: '', opening_words: '' }],
  ['Thread renamed', { source_missing: true }],
])('a saved rename reads "%s"', async (words, fields) => {
  await open(undefined, renamed(fields));
  expect(screen.getByText(words)).toBeTruthy();
  expect(screen.queryByText('Threads design')).toBeNull();
});

test('a message with the same words as a title stays a message', async () => {
  await open(undefined, { text: 'Threads design', opening_words: 'Threads design', full_text: true });
  expect(screen.getByText('Threads design')).toBeTruthy();
  expect(screen.queryByText(/Renamed/)).toBeNull();
});

test('an older check revision in the Status log still leads to its own message', async () => {
  await openStatus(movedCheck());
  await waitFor(() => expect(lineNumbers()).toContain(29));
  const list = screen.UNSAFE_getByType(FlatList);
  const row = list.props.data.find((item: any) => item.isUser);
  act(() => list.props.onViewableItemsChanged({ viewableItems: [{ item: row, index: 1, isViewable: true, key: row.id }] }));
  fireEvent.press(statusChip(false));
  fireEvent.press(await screen.findByTestId('thread-status-source-8'));
  expect(await screen.findByTestId('thread-status-source-highlight')).toBeTruthy();
  expect(screen.queryByTestId('thread-status-source-reader')).toBeNull();
});

test('a read-only chat words a rename the same way', async () => {
  await open();
  const { extras } = screen.UNSAFE_getByType(Chat).props;
  const entry = { ...mockData.timeline.entries[1], ...renamed({}) };
  render(<Chat source={{ readOnly: true, messages: [], pages: [{ ...mockData.timeline, entries: [entry], next_key: null }] }} actions={{}} extras={extras} />);
  expect(screen.getByText('Renamed to Threads design')).toBeTruthy();
  expect(screen.queryByText('Threads design')).toBeNull();
});

test('after a failed status read the Chat lines stay as they were, and the chip claims no progress', async () => {
  await openStatus({ ...onScreenFacts(), filings: [filing(9, '2026-12-20T03:00:05+00:00')] });
  await waitFor(() => expect(lineNumbers()).toContain(29));
  expect(within(screen.getByTestId('thread-filing-card-9')).getByText('Lane updated')).toBeTruthy();
  fireEvent.press(statusChip(false));
  await screen.findByTestId('thread-status-scroll');
  expect(screen.getByText('Success criteria')).toBeTruthy();
  const answers = mockRead.getMockImplementation()!;
  mockRead.mockImplementation((request: any, requestId: string) => request.type === statusType
    ? Promise.reject(new Error('timeout')) : answers(request, requestId));
  await act(async () => { fireEvent.press(screen.getByLabelText('Decisions')); await Promise.resolve(); });
  expect(screen.getByText('Status unavailable')).toBeTruthy();
  expect(screen.queryByText('Success criteria')).toBeNull();
  expect(screen.queryByLabelText(/success criteria met|^Criterion source/)).toBeNull();
  fireEvent.press(statusChip(true));
  expect(lineNumbers()).toContain(29);
  expect(within(screen.getByTestId('thread-event-line-29')).getByText('Met')).toBeTruthy();
  const card = within(screen.getByTestId('thread-filing-card-9'));
  expect(card.getByText('Lane updated')).toBeTruthy();
  expect(card.getByLabelText('Lane updated: Card 9')).toBeTruthy();
  expect(screen.queryByText(/not current/)).toBeNull();
  expect(statusChip(false).props.accessibilityValue.text).toBe('Progress unknown');
});

// The saved delayed-read example. Notes 20–25 were visible together, with 25
// stationary even as 20–22 disappeared. Compare every mounted row and its
// layout inputs here. Native text coordinates require the phone run.
describe('late thread facts', () => {
  const notes = Array.from({ length: 9 }, (_, index) => {
    const n = 28 - index;
    const text = `Note ${n}. Keep the loop short and count it in twice before the take.`;
    const when = `2026-12-20T04:${n * 2}:00Z`;
    return { ...mockData.timeline.entries[n % 2], text, opening_words: text, happened_at: when, written_at: when,
      subject_id: `note-${n}`, request_id: `note-${n}` };
  });
  const at = (n: number) => sourceOf(notes[28 - n]);
  const check = (sequence = 4, n = 24, state = 'open') => ({ ...checkAt(sequence, state, at(n)),
    text: 'Every step of the loop can be edited in portrait, with a long reason that wraps over more than one line and still fits.' });
  const saved = (criterion = check(), multiple = true) => {
    const decision = { kind: 'decision', sequence: 2, source: at(23), active: true, saved_at: at(23).happened_at,
      choice: 'Keep one grid for both tracks so the notes line up, and keep the tempo shared so the melody never drifts from the beat.' };
    const scope = { kind: 'scope', sequence: 3, source: at(23), saved_at: at(23).happened_at,
      text: 'Phone editor first. The desktop view is left alone.' };
    return { ...emptyStatusWire, current: { ...emptyStatusWire.current, checks: [criterion],
      ...(multiple && { decisions: [decision], scope }) }, events: multiple ? [criterion, scope, decision] : [criterion],
      freshness: { ...emptyStatusWire.freshness, last_visible_save_at: criterion.saved_at },
      filings: multiple ? [filing(1, at(23).happened_at)] : [] };
  };
  function deferred() {
    let finish!: (value: any) => void;
    const promise = new Promise<any>(resolve => { finish = resolve; });
    return { finish, promise };
  }
  const outside = { ...notes[5], subject_id: 'note-12', request_id: 'note-12',
    happened_at: '2026-12-20T04:24:00Z', text: 'Earlier evidence', opening_words: 'Earlier evidence' };
  const offPageCheck = { ...check(5), source: sourceOf(outside) };
  async function openNotes() {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    const timeline = deferred(), status = deferred(), anchor = deferred();
    let show = mockData.show;
    const page = { ...mockData.timeline, entries: notes, next_key: timelineEntryKey(notes[notes.length - 1]) };
    let answer = status.promise;
    mockBind.mockResolvedValueOnce({
      isCurrent: () => true, subscribe: () => () => {}, setDraft: async () => {},
      snapshot: () => ({ threadDrafts: {}, threadIntents: [], threadDraftRevisions: {} }),
    });
    mockRead.mockReset().mockImplementation(async (request: any, id: string) => {
      switch (request.type) {
        case 'thread_ledger.thread.list': return mockData.list;
        case 'thread_ledger.thread.show': return show;
        case timelineType:
          if (request.anchor_key) {
            await anchor.promise;
            return { ...page, request_id: id, entries: [outside], next_key: timelineEntryKey(outside) };
          }
          return request.include_milestones ? { ...page, entries: [], next_key: null, request_id: id } : timeline.promise;
        case statusType: {
          const value = await answer;
          if (value instanceof Error) throw value;
          return responseFor(id, value);
        }
      }
    });
    render(<ThreadsScreen />);
    const open = await screen.findByLabelText('Open Existing');
    await act(async () => { fireEvent.press(open); });
    expect(mockRead.mock.calls.some(([request]) => request.type === timelineType && request.full)).toBe(true);
    return {
      messages: () => act(async () => { timeline.finish(page); }),
      releaseAnchor: () => act(async () => { anchor.finish(null); }),
      facts: (value: any) => act(async () => { status.finish(value); }),
      next: (value: any) => { answer = Promise.resolve(value); },
      reopen: async (value: any, changed = false) => {
        fireEvent.press(screen.getByTestId('thread-detail-back'));
        if (changed) show = { ...show, lead: { ...show.lead, generation: 'another-generation' } };
        answer = Promise.resolve(value);
        const again = await screen.findByLabelText('Open Existing');
        await act(async () => { fireEvent.press(again); });
      },
    };
  }
  const scrollUp = () => fireEvent.scroll(screen.getByTestId('transcript-list'), {
    nativeEvent: { contentOffset: { x: 0, y: 360 }, layoutMeasurement: { height: 540, width: 393 }, contentSize: { height: 1600, width: 393 } },
  });
  const advance = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
  const visibleRows = () => screen.UNSAFE_getAllByType(ChatMessageRow).map(row => ({
    id: row.props.item.id, text: row.props.item.text, lines: row.props.statusMarkers, cards: row.props.filings,
  }));
  async function layOutNotes() {
    // FlatList mounts four rows initially. Supply the native measurements so
    // it can mount the remaining batches, including both fact sources.
    const list = screen.getByTestId('transcript-list');
    act(() => {
      list.props.onLayout({ nativeEvent: { layout: { width: 393, height: 540 } } });
      list.props.onContentSizeChange(393, 1600);
    });
    await waitFor(() => expect(visibleRows().length).toBe(notes.length));
  }

  test.each([true, false])('a delayed first read leaves every earlier note in place (multiple %s)', async multiple => {
    const read = await openNotes();
    await read.messages();
    await advance(250);
    await layOutNotes();
    scrollUp();
    expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
    const before = visibleRows();
    expect(before.map(row => row.text)).toEqual(notes.map(row => row.text));
    await read.facts(saved(check(), multiple));
    expect(statusChip(false).props.accessibilityValue.text).toBe('0 of 1 criteria met');
    expect(visibleRows()).toEqual(before);
    fireEvent.press(screen.getByTestId('new-messages-pill'));
    expect(lineNumbers()).toEqual(multiple ? [4, 2, 3] : [4]);
    expect(screen.queryAllByTestId('thread-filing-card-1')).toHaveLength(multiple ? 1 : 0);
  });

  test.each([saved(), new Error('offline')])('status starts with the timeline and a settled read adds no wait %#', async value => {
    const read = await openNotes();
    expect(statusReads()).toBe(1);
    await read.facts(value);
    await read.messages();
    expect(screen.getByTestId('transcript-list')).toBeTruthy();
    await layOutNotes();
    expect(lineNumbers()).toEqual(value instanceof Error ? [] : [4, 2, 3]);
  });

  test.each([45, 250])('only the list waits for a cold read, for %i ms from message readiness', async delay => {
    const read = await openNotes();
    await advance(180);
    await read.messages();
    const composer = screen.getByTestId('composer-input');
    expect(composer.props.editable).not.toBe(false);
    await act(async () => { fireEvent.changeText(composer, 'Draft'); });
    expect(composer.props.value).toBe('Draft');
    await advance(delay - 1);
    expect(screen.queryAllByTestId('transcript-list').length).toBe(0);
    if (delay < 250) await read.facts(saved());
    else await advance(1);
    expect(screen.getByTestId('transcript-list')).toBeTruthy();
    expect(screen.getByTestId('composer-input')).toBe(composer);
    if (delay === 250) await read.facts(saved());
    await layOutNotes();
    expect(lineNumbers()).toEqual([4, 2, 3]);
  });

  async function readingNotes() {
    const read = await openNotes();
    await read.facts(saved());
    await read.messages();
    await layOutNotes();
    expect(lineNumbers()).toEqual([4, 2, 3]);
    scrollUp();
    return { ...read, refresh: async (value: any) => {
      read.next(value);
      await act(async () => { fireEvent.press(statusChip(false)); });
      fireEvent.press(statusChip(true));
    } };
  }

  test('two moves and a state change keep one neutral space while Status opens the latest source', async () => {
    const read = await readingNotes();
    const line = screen.getByTestId('thread-event-line-4');
    fireEvent(line, 'layout', { nativeEvent: { layout: { width: 320, height: 178 } } });
    for (const revision of [check(5, 23), check(6, 22), check(7, 22, 'met')]) {
      await read.refresh(saved(revision));
      expect(screen.queryByText('Check updated')).toBeNull();
      expect(StyleSheet.flatten(screen.getByTestId('thread-event-space').props.style).height).toBe(178);
      expect(screen.queryByLabelText(/^(Open|Met):/)).toBeNull();
      expect(screen.queryByTestId('thread-event-toggle-4')).toBeNull();
      expect(lineNumbers()).toEqual([2, 3]);
    }
    expect(statusChip(false).props.accessibilityValue.text).toBe('1 of 1 criteria met');
    const list = screen.UNSAFE_getByType(FlatList);
    const row = list.props.data[6];
    act(() => list.props.onViewableItemsChanged({ viewableItems: [{ item: row, index: 6, isViewable: true, key: row.id }] }));
    await act(async () => { fireEvent.press(statusChip(false)); });
    fireEvent.press(screen.getByLabelText('Criterion source: ' + check().text));
    const highlight = await screen.findByTestId('thread-status-source-highlight');
    expect(within(highlight).getByText(notes[6].text)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Back to Status'));
    fireEvent.press(statusChip(true));
    fireEvent.press(screen.getByTestId('new-messages-pill'));
    expect(lineNumbers()).toEqual([2, 3, 7]);
    expect(screen.queryByText('Check updated')).toBeNull();
    expect(within(screen.getByTestId('thread-event-line-7')).getByText('Met')).toBeTruthy();
    expect(visibleRows()[6].lines.map((entry: any) => entry.sequence)).toEqual([7]);
  });

  test('same-source state changes in place, a failure leaves the held facts without a mark', async () => {
    const read = await readingNotes();
    await read.refresh(saved(check(5, 24, 'met')));
    expect(within(screen.getByTestId('thread-event-line-5')).getByText('Met')).toBeTruthy();
    await read.refresh(new Error('offline'));
    expect(within(screen.getByTestId('thread-event-line-5')).getByText('Met')).toBeTruthy();
    expect(screen.getByText('Lane updated')).toBeTruthy();
    expect(screen.queryByText(/not current/)).toBeNull();
    expect(statusChip(false).props.accessibilityValue.text).toBe('Progress unknown');
    await read.refresh(saved(check(6)));
    expect(within(screen.getByTestId('thread-event-line-6')).getByText('Open')).toBeTruthy();
    expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
  });

  test('removed facts lose their labels and actions immediately but keep measured space until newest', async () => {
    const read = await readingNotes();
    fireEvent(screen.getByTestId('thread-event-line-4'), 'layout', { nativeEvent: { layout: { width: 320, height: 118 } } });
    await read.refresh(emptyStatusWire);
    expect(screen.queryByLabelText(/^Open:/)).toBeNull();
    expect(screen.queryByTestId('thread-filing-card-1')).toBeNull();
    expect(lineNumbers()).toEqual([]);
    const heights = screen.getAllByTestId('thread-event-space').map(row => StyleSheet.flatten(row.props.style).height);
    expect(heights).toContain(118);
    fireEvent.press(screen.getByTestId('new-messages-pill'));
    expect(screen.queryAllByTestId('thread-event-space')).toHaveLength(0);
  });

  test('an unloaded move never uses the old source, even at newest', async () => {
    const read = await readingNotes();
    await read.refresh(saved({ ...check(5), source: { ...at(24), subject_id: 'not-loaded' } }));
    expect(lineNumbers()).toEqual([2, 3]);
    expect(screen.getAllByTestId('thread-event-space')).toHaveLength(1);
    expect(screen.queryByText('Check updated')).toBeNull();
    fireEvent.press(screen.getByTestId('new-messages-pill'));
    expect(lineNumbers()).toEqual([2, 3]);
    expect(screen.queryByTestId('thread-event-space')).toBeNull();
  });

  test('a refusal clears visible and pending facts and leaves no warm copy', async () => {
    const read = await readingNotes();
    await read.refresh(saved(check(5, 23)));
    await read.refresh(Object.assign(new Error('denied'), { code: 'thread_ledger_unauthorized' }));
    expect(lineNumbers()).toEqual([]);
    expect(screen.queryByText('Check updated')).toBeNull();
    expect(screen.queryByTestId('thread-filing-card-1')).toBeNull();
    fireEvent.press(screen.getByTestId('new-messages-pill'));
    expect(lineNumbers()).toEqual([]);
    await read.reopen(deferred().promise);
    expect(screen.queryByTestId('transcript-list')).toBeNull();
    await advance(250);
    expect(lineNumbers()).toEqual([]);
  });

  test.each([false, true])('Back reuses only the last authorized revision for the same binding (changed %s)', async changed => {
    const read = await readingNotes();
    await read.refresh(saved(check(5, 23)));
    await read.refresh(saved(check(6, 22, 'met')));
    const pending = deferred();
    await read.reopen(pending.promise, changed);
    if (changed) {
      expect(screen.queryByTestId('transcript-list')).toBeNull();
      expect(statusChip(false).props.accessibilityValue.text).toBe('Progress unknown');
      await advance(250);
    } else {
      expect(screen.getByTestId('transcript-list')).toBeTruthy();
      expect(statusChip(false).props.accessibilityValue.text).toBe('1 of 1 criteria met');
    }
    await layOutNotes();
    expect(lineNumbers()).toEqual(changed ? [] : [2, 3, 6]);
    await act(async () => { pending.finish(saved(check(7))); });
    expect(lineNumbers()).toEqual([7, 2, 3]);
  });

  describe('reading position review', () => {
    test.each(['pending move', 'open removal', 'history'])('an exact check jump tracks its origin (%s)', async mode => {
      const read = await readingNotes();
      await read.refresh(saved(offPageCheck, false));
      const refresh = deferred();
      read.next(refresh.promise);
      await act(async () => { fireEvent.press(statusChip(false)); });
      fireEvent.press(mode === 'history' ? screen.getByTestId('thread-status-source-5')
        : screen.getByLabelText('Criterion source: ' + offPageCheck.text));
      expect(screen.getByLabelText('Loading source')).toBeTruthy();
      if (mode === 'open removal') {
        await read.releaseAnchor();
        expect(await screen.findByText(outside.text)).toBeTruthy();
      }
      const moved = saved(check(6, 22), false);
      await act(async () => { refresh.finish(mode === 'open removal' ? emptyStatusWire
        : { ...moved, events: [...moved.events, offPageCheck] }); });
      if (mode !== 'open removal') await read.releaseAnchor();
      await advance(40);
      if (mode === 'history') {
        expect(screen.getByText(outside.text)).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Back to Status'));
      }
      expect(screen.queryAllByTestId('thread-status-source-reader').length).toBe(0);
      expect(screen.getByTestId('thread-status-scroll')).toBeTruthy();
      expect(screen.queryByText(outside.text)).toBeNull();
    });

    test('held check, removed fact and filing heights survive an exact-source round trip', async () => {
      const read = await readingNotes();
      const measure = (id: string, height: number) => fireEvent(screen.getByTestId(id), 'layout',
        { nativeEvent: { layout: { width: 320, height } } });
      measure('thread-event-line-4', 178);
      measure('thread-event-line-2', 124);
      measure('thread-filing-card-1', 96);
      await read.refresh(saved(offPageCheck, false));
      const heights = () => [
        ...screen.getAllByTestId('thread-event-space').slice(0, 2).map(row => StyleSheet.flatten(row.props.style).height),
        StyleSheet.flatten(screen.UNSAFE_getByType(ThreadFilingCards).findByType(View).props.style).height,
      ];
      expect(heights()).toEqual([178, 124, 96]);
      await act(async () => { fireEvent.press(statusChip(false)); });
      fireEvent.press(screen.getByLabelText('Criterion source: ' + offPageCheck.text));
      await read.releaseAnchor();
      expect(await screen.findByText(outside.text)).toBeTruthy();
      fireEvent.press(screen.getByLabelText('Back to Status'));
      fireEvent.press(statusChip(true));
      await layOutNotes();
      expect(heights()).toEqual([178, 124, 96]);
      fireEvent.press(screen.getByTestId('new-messages-pill'));
      expect(screen.queryAllByTestId('thread-event-space')).toHaveLength(0);
    });

    test.each([
      ['moved', 'moved'], ['moved', 'removed'], ['removed', 'moved'], ['removed', 'removed'],
    ])('second hold keeps the original heights after a check is %s, returned and %s', async (first, second) => {
      const read = await openNotes();
      await read.facts(saved());
      await read.messages();
      await layOutNotes();
      const measure = (id: string, height: number) => fireEvent(screen.getByTestId(id), 'layout',
        { nativeEvent: { layout: { width: 320, height } } });
      measure('thread-event-line-4', 178);
      measure('thread-event-line-2', 124);
      measure('thread-event-line-3', 64);
      measure('thread-filing-card-1', 96);

      const refresh = async (value: typeof emptyStatusWire | ReturnType<typeof saved>) => {
        read.next(value);
        await act(async () => { fireEvent.press(statusChip(false)); });
        fireEvent.press(statusChip(true));
      };
      const hold = async (kind: string, sequence: number) => {
        scrollUp();
        await refresh(kind === 'moved' ? saved(check(sequence, 23), false) : emptyStatusWire);
        expect(lineNumbers()).toEqual([]);
        expect(screen.queryByText('Check updated')).toBeNull();
        expect(screen.queryByTestId('thread-filing-card-1')).toBeNull();
        const lines = screen.getAllByTestId('thread-event-space');
        const card = screen.UNSAFE_getByType(ThreadFilingCards).findByType(View);
        return [...lines, card].map(view => StyleSheet.flatten(view.props.style).height);
      };

      expect(await hold(first, 5)).toEqual([178, 124, 64, 96]);
      await refresh(saved(check(6, 24)));
      fireEvent.press(screen.getByTestId('new-messages-pill'));
      expect(lineNumbers()).toEqual([6, 2, 3]);
      expect(within(screen.getByTestId('thread-event-line-6')).getByText(check().text)).toBeTruthy();
      expect(screen.getByTestId('thread-filing-card-1')).toBeTruthy();

      // The same keyed views have their original geometry. Native need not send another layout.
      expect(await hold(second, 7)).toEqual([178, 124, 64, 96]);
    });

    test('an unmatched momentum end does not release measured fact positions', async () => {
      const read = await readingNotes();
      await read.refresh(saved(check(5, 23)));
      expect(screen.getAllByTestId('thread-event-space')).toHaveLength(1);
      fireEvent.scroll(screen.getByTestId('transcript-list'), {
        nativeEvent: { contentOffset: { x: 0, y: 0 }, layoutMeasurement: { height: 540, width: 393 }, contentSize: { height: 1600, width: 393 } },
      });
      act(() => {
        screen.UNSAFE_getByType(FlatList).props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 0, y: 0 } } });
      });
      expect(screen.getAllByTestId('thread-event-space')).toHaveLength(1);
      fireEvent.press(screen.getByTestId('new-messages-pill'));
      expect(lineNumbers()).toEqual([2, 3, 5]);
    });

    test('momentum settling at newest applies held facts without another render trigger', async () => {
      const read = await readingNotes();
      await read.refresh(saved(check(5, 23)));
      const phase = (name: string, y: number) => act(() => {
        screen.UNSAFE_getByType(FlatList).props[name]({ nativeEvent: { contentOffset: { x: 0, y } } });
      });
      phase('onScrollBeginDrag', 360);
      phase('onScrollEndDrag', 160);
      phase('onMomentumScrollBegin', 160);
      fireEvent.scroll(screen.getByTestId('transcript-list'), {
        nativeEvent: { contentOffset: { x: 0, y: 0 }, layoutMeasurement: { height: 540, width: 393 }, contentSize: { height: 1600, width: 393 } },
      });
      expect(screen.queryByTestId('new-messages-pill')).toBeNull();
      expect(screen.getAllByTestId('thread-event-space')).toHaveLength(1);
      phase('onMomentumScrollEnd', 0);
      expect(lineNumbers()).toEqual([2, 3, 5]);
      expect(screen.queryByTestId('thread-event-space')).toBeNull();
    });
  });
});

test.each(['direct_message', 'direct_reply'] as const)('combined Status follows the surviving native %s before a compact ledger hint', async subject_kind => {
  const chat = { stream_id: 'example:survivor', generation: 'g1' };
  const id = mockData.show.thread_id;
  const source = { subject_kind, subject_stream: chat.stream_id, subject_id: '42',
    happened_at: '2026-12-20T03:00:02Z', full_text: false };
  const other = { ...source, subject_stream: 'example:older' };
  const [first, second] = statusWire.current.decisions;
  const decisions = [{ ...first, source: other }, { ...second, source }];
  const status = {
    scope: { threadId: id, reader: undefined, binding: chat.stream_id, boundary: 'current' },
    read: jest.fn(async () => {}),
    current: { current: { ...statusWire.current, decisions }, freshness: statusWire.freshness },
    all: { events: decisions, next: null }, decisions: { events: decisions, next: null },
  };
  const readSource = jest.fn(async () => null);
  const jump = jest.fn(async () => true);
  const live = jest.spyOn(LiveThread, 'ConnectedChat').mockImplementation(function Native({ binding, sourceNavigation, header }) {
    React.useLayoutEffect(() => {
      if (sourceNavigation) sourceNavigation.navigator.current = {
        has: key => key.subject_stream === binding.stream_id && key.subject_id === source.subject_id,
        jump, restore: jest.fn(),
      };
    }, [binding.stream_id, sourceNavigation]);
    return <View>{header}</View>;
  });
  try {
    render(<ThreadBrowser threads={[{ id, chat, title: 'Survivor', lane: null, mark: '', color: '#456789',
      lightColor: '#456789', preview: '', activity: '', activityOrder: 1, messages: [] }]}
      selectedThreadId={id} status={status} readSource={readSource} />);
    fireEvent.press(statusChip(false));
    fireEvent.press(await screen.findByLabelText('Decision: ' + first.choice));
    expect(screen.getByText(first.reason)).toBeTruthy();
    expect(screen.queryByLabelText('Show in thread: ' + first.choice)).toBeNull();
    fireEvent.press(screen.getByLabelText('Decision: ' + second.choice));
    fireEvent.press(screen.getByLabelText('Show in thread: ' + second.choice));
    await waitFor(() => expect(jump).toHaveBeenCalledWith(source));
    expect(jump).toHaveBeenCalledTimes(1);
    expect(readSource).not.toHaveBeenCalled();
  } finally { live.mockRestore(); }
});

test('the visible receipt owns both the localized time and the overdue badge', async () => {
  const entry = mockData.timeline.entries[0];
  const id = JSON.stringify([entry.subject_kind, entry.subject_id, entry.subject_stream]);
  mockCheckins.mockResolvedValueOnce({checkins:[{publication_key:entry.subject_id, overdue:true}]});
  await open('Fixture thread waiting\n\nNext update by 2026-12-20T03:01:00Z');
  const row = within(await screen.findByTestId('transcript-row-' + id));
  expect(await row.findByText('Overdue')).toBeTruthy();
  expect(row.getByTestId('check-in-' + id)).toBeTruthy();
  const card = within(row.getByTestId('message-card-' + id));
  const clock = new Intl.DateTimeFormat('en-US', {hour:'numeric',minute:'2-digit',hour12:true,
    timeZoneName:'short'}).format(new Date('2026-12-20T03:01:00Z')).replace(/\s+/g, ' ');
  expect(card.getByText(/Fixture thread waiting/)).toBeTruthy();
  expect(card.getByText('Next update by ' + clock)).toBeTruthy();
  expect(screen.getAllByText('Overdue')).toHaveLength(1);
  const adjacent = screen.getAllByTestId(/^transcript-row-/).filter(node => node.props.testID !== 'transcript-row-' + id);
  expect(adjacent).toHaveLength(1);
  expect(within(adjacent[0]).queryByText('Overdue')).toBeNull();
  expect(within(adjacent[0]).queryByText('Next update by ' + clock)).toBeNull();
});
