import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Keyboard, Platform, StyleSheet } from 'react-native';
import ThreadsScreen from '../app/(tabs)/threads';

const mockData = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const mockSocket = { ready: true, socketGeneration: 1, scopeGeneration: 1 };
const mockRead = jest.fn();
const mockFetchBlob = jest.fn();
let mockLaneInventory: { lanes: { lane_id: string; title: string }[] } | null = null;
let mockUuid = 0;
const mockBind = jest.fn(async (): Promise<unknown> => ({ isCurrent: () => false }));
const mockBindOpening = jest.fn(async (): Promise<unknown> => ({}));
const mockTop = 59;
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: mockTop, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('expo-modules-core', () => ({ ...jest.requireActual('expo-modules-core'), uuid: { v4: () => String(++mockUuid) } }));
jest.mock('../src/services/pentacleStream', () => ({
  voiceTransportSnapshot: () => mockSocket, subscribeVoiceTransport: () => () => {},
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (state: any) => unknown) => select({ sessions: [], workLanes: mockLaneInventory }), useThreadLaneInventoryCurrent: () => mockLaneInventory !== null,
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
  await screen.findByText('Load earlier messages');
}

test('Threads uses the chat transcript list, content spacing and keyboard interaction', async () => {
  await open();
  const list = screen.getByTestId('transcript-list');
  expect(StyleSheet.flatten(list.props.contentContainerStyle)).toMatchObject({
    paddingHorizontal: SCREEN_PAD, paddingTop: 14, paddingBottom: 4, gap: 16,
  });
  expect(list.props.keyboardShouldPersistTaps).toBe('always');
  expect(list.props.keyboardDismissMode).toBe(Platform.OS === 'ios' ? 'interactive' : 'on-drag');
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

test('Threads uses normal chat rows with formatting and message times', async () => {
  await open();
  const rows = screen.UNSAFE_getAllByType((TranscriptRow as any).type);
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(row.props.literalText).toBeFalsy();
    expect(row.props.item.timestamp).toBeTruthy();
  }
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

test('the embedded chat and Threads cannot fork the shared surface', () => {
  const source = (path: string) => require('node:fs').readFileSync(require('node:path').resolve(path), 'utf8');
  const chat = source('app/pentacle/session/[streamId].tsx');
  const threads = source('src/components/threads/ThreadTranscript.tsx');
  expect(source('app/(tabs)/assistant.tsx')).toContain('<SessionScreen');
  expect(chat.includes('<ChatSurface')).toBe(true);
  for (const source of [chat, threads]) {
    expect(source).toContain('<ChatSurface');
    expect(source).toContain('<ChatMessageRow');
  }
  expect(threads + source('src/components/threads/ThreadBrowser.tsx')).not.toMatch(/<FlatList|<TextInput|literalText|Keyboard\.addListener/);
});

test.each(['send', 'resume', 'edited', 'refused'])('native input retirement follows the consumed thread revision (%s)', async (kind) => {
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
      expect(input().props.value).toBe('My original');
      expect(dismiss).not.toHaveBeenCalled();
      return;
    }
    if (kind === 'edited') await act(async () => { fireEvent.changeText(input(), 'New draft'); });
    if (!resume) act(() => prepared());
    if (kind === 'edited') {
      expect(input().props.value).toBe('New draft');
      expect(dismiss).not.toHaveBeenCalled();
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
  const { ThreadOpeningComposer } = require('../src/components/threads/ThreadOpeningComposer');
  const saved = jest.fn();
  render(<ThreadOpeningComposer enabled onSaved={saved} />);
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

test('opening local write failure keeps the draft and native input', async () => {
  const service = { load: async () => ({draft: 'Previous opening'}), edit: async () => ({}), submit: jest.fn(async () => { throw Error('disk'); }) };
  mockBindOpening.mockResolvedValueOnce(service);
  const { ThreadOpeningComposer } = require('../src/components/threads/ThreadOpeningComposer');
  render(<ThreadOpeningComposer enabled onSaved={jest.fn()} />);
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
  const { ThreadOpeningComposer } = require('../src/components/threads/ThreadOpeningComposer');
  render(<ThreadOpeningComposer enabled onSaved={jest.fn()} />);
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
      dashboardId: 'design', projectId: 'example', designId: 'orders', viewId: 'phone',
    }});
  } finally { makeDir.mockRestore(); getInfo.mockRestore(); write.mockRestore(); }
});

test.each([{ full_text: false }, { source_missing: true }])('thread history hides Design metadata for an incomplete source', async patch => {
  await open('Review', undefined, { ...patch, dashboard_link: { dashboard: 'design', target: {
    project_id: 'example', design_id: 'orders', view_id: 'phone' }, title: 'Phone screen' }, attachments: [{ key: 'b'.repeat(64), mime: 'image/png' }] });
  expect(screen.queryByTestId('design-link-preview')).toBeNull();
});

test('a finished thread opened from its original link retains the exact Design target', async () => {
  const id = mockData.show.thread_id;
  const row = { ...mockData.timeline.entries[0], dashboard_link: { dashboard: 'design', target: {
    project_id: 'example', design_id: 'orders', view_id: 'phone' }, title: 'Phone screen' },
    attachments: [{ key: 'c'.repeat(64), mime: 'image/png' }] };
  mockRead.mockReset().mockImplementation(async ({ type }) => {
    if (type === 'thread_ledger.thread.list') return { ...mockData.list, view: 'open_attention', threads: [] };
    if (type === 'thread_ledger.thread.show') return { ...mockData.show, state: 'finished', lead: null,
      lead_qualifies: false, append_target: null, closed_protocol: 'composite_v2' };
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
test('authorized cyan filing replaces the fixed machine mark and colors the transcript canvas', async () => {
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
    expect(colors).toContain('#172327');
  } finally {
    mockLaneInventory = null;
    setActiveTheme(priorTheme);
  }
});
