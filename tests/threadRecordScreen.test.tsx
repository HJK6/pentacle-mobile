import React from 'react';
import { act, fireEvent, render, screen, waitFor, within, cleanupAsync } from '@testing-library/react-native';
import { Alert, FlatList, Modal, StyleSheet, View } from 'react-native';
import { TOP_INSET } from '../constants/Colors';
import { disk } from './helpers/threadDisk';
import { resetStagedAttachments } from '../src/services/composerAttachments';
import type { OutboxStore } from '../src/services/outboxStore';
import { threadChatDraftKey } from '../src/services/threadSendProtocol';
import { decodeThreadShow, type ThreadOverview, type ThreadTimeline, type ThreadTimelineEntry, type ThreadTimelineKey } from '../src/services/threadLedger';
import * as stream from '../src/services/pentacleStream';
let ThreadsScreen: typeof import('../app/(tabs)/threads').default;

let mockFocused = true;
let mockStack: any;
jest.mock('@react-navigation/native', () => ({
  NavigationContext: require('react').createContext(undefined),
  useIsFocused: () => mockStack ? require('@react-navigation/core').useIsFocused() : mockFocused,
  useNavigation: () => mockStack ? require('@react-navigation/core').useNavigation() : { getState: () => undefined, goBack: require('expo-router').router.back },
}));
jest.mock('../src/components/ImageViewerModal', () => ({ ImageViewerModal: () => null }));
let mockRealVoice = false;
let holdVoiceUpload = false;
let failVoiceUpload = false;
let holdVoiceTranscript = false;
const voiceUploads = new Map<string, string>();
let mockJourney = false;
jest.mock('../src/hooks/usePentacleToken', () => ({__esModule:true, default: () => ({isReady: true, token: 'fixture'})}));
const movie = require('../pentacle-chat-core/tests/fixtures/chat_video_attachment_v1.json').valid[0].attachment;
const mockImage = {key: 'a'.repeat(64), mime: 'image/jpeg', bytes: 123, width: 10, height: 10};
const mockUpload = jest.fn();
const mockPhotoBytes = jest.fn(async () => Buffer.from('x'.repeat(123)).toString('base64'));
let mockRouteParams: Record<string, string> = {};
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock({ getParams: () => mockRouteParams }));
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-file-system/legacy', () => require('./questions/voiceHarness').makeVoiceCaptureFsMock());
jest.mock('../modules/pentacle-voice-capture', () => require('./questions/voiceHarness').makeRetainedNativeCaptureMock({ capturedMs: () => 2500 }));
jest.mock('../src/config/appIdentity', () => ({ getAppIdentity: () => ({ version: '1', buildNumber: '101' }) }));
jest.mock('expo-clipboard', () => ({setStringAsync: jest.fn()}));
jest.mock('../src/services/imageCapture', () => ({
  ...jest.requireActual('../src/services/imageCapture'),
  pickImagesFromLibrary: async () => [{uri:'file:///example.jpg'}],
  compressForUpload: async () => ({uri:'file:///example.jpg',bytes:123,mimeType:'image/jpeg',width:10,height:10}),
}));
jest.mock('../src/services/attachmentUpload', () => ({ uploadStagedAttachments: (...args: unknown[]) => mockUpload(...args),
  readAttachmentBase64: () => mockPhotoBytes() }));
jest.mock('../app/pentacle/session/[streamId]', () => {
  const React = require('react');
  const { Text, View } = require('react-native');
  const mock = {
    hostChrome: (host: string, kind?: string | null) =>
      jest.requireActual('../app/pentacle/session/[streamId]').hostChrome(host, kind),
    SessionScreen: ({streamId, header, promiseReceipts}: any) => React.createElement(View, null, header,
      React.createElement(Text, {testID:'chat-stream'}, streamId),
      promiseReceipts?.map((r: any) => React.createElement(Text, {key:r.publication_key}, r.text))),
  };
  return new Proxy(mock, {get(target, key) {
    return mockJourney ? jest.requireActual('../app/pentacle/session/[streamId]')[key] : Reflect.get(target, key);
  }});
});
let mockTop = 0;
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: mockTop, left: 0, bottom: 0, right: 0 }),
}));
let mockStore: OutboxStore;
// Module-level scope listeners outlive a simulated process restart. Attach
// them to the active store only, never a cold reader or a retired store.
const mockListeners = new Set<() => void>();
function mockSubscribe(listener: () => void) {
  mockListeners.add(listener);
  return () => { mockListeners.delete(listener); };
}
let detachStore: (() => void) | undefined;
function installStore(io: ReturnType<typeof disk>['io']) {
  detachStore?.();
  mockStore = new Store(io);
  detachStore = mockStore.subscribe(() => { for (const listener of mockListeners) listener(); });
}
jest.mock('../src/services/outboxStore', () => ({
  ...jest.requireActual('../src/services/outboxStore'),
  // Replace only the process-local singleton on restart, keeping its disk and production implementation.
  outboxStore: new Proxy({}, {
    get(_, key) {
      if (key === 'subscribe') return mockSubscribe;
      const value = Reflect.get(mockStore, key);
      return typeof value === 'function' ? value.bind(mockStore) : value;
    },
  }),
}));
jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({ getDefaultPentacleWsUrl: () => 'ws://default.example/ws' }));

class ThreadSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  static instances: ThreadSocket[] = [];
  readyState = ThreadSocket.CONNECTING;
  sent: Record<string, unknown>[] = [];
  sentAt = new Map<Record<string, unknown>, number>();
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event?: { code?: number; reason?: string; wasClean?: boolean }) => void) | null = null;
  constructor(public url: string) { ThreadSocket.instances.push(this); }
  send(raw: string) {
    const frame = JSON.parse(raw);
    this.sent.push(frame);
    this.sentAt.set(frame, Date.now());
    const reply = respond(frame);
    if (reply) void Promise.resolve().then(() => this.message({ request_id: frame.request_id, ...reply }));
  }
  open() { this.readyState = ThreadSocket.OPEN; this.onopen?.(); }
  message(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
  close() { this.readyState = ThreadSocket.CLOSED; this.onclose?.({ code: 1006, wasClean: false }); }
}
const credential = (id: string) => 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({ client_kind: 'pentacle-mobile', credential_id: id, proof_key: Buffer.alloc(32, 7).toString('base64url'), version: 2 })).toString('base64url');
const id = '123e4567-e89b-12d3-a456-426614174000';
const wire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const thread_id = wire.show.thread_id;
const capable = { ...wire.show, append_protocol: 'composite_v2', pending_protocol: 'composite_v2', lead_qualifies: false, append_target: null };
const append = 'thread_ledger.thread.append.v2';
const status = 'thread_ledger.thread.append.status.v2';
const legacy = 'thread_ledger.thread.append.v1';
const pending = 'thread_ledger.thread.pending.v2';
let show = capable;
let showReply: ((frame: Record<string, any>) => typeof capable) | undefined;
let question: Record<string, any> | undefined;
let questionStatusReply: ((frame: Record<string, any>) => Record<string, unknown>) | undefined;
let notification: Record<string, unknown> | undefined;
let otherQuestion: typeof question;
let otherNotification: typeof notification;
let answerAck = true;
const start = 'thread_ledger.thread.start.v2';
const startStatus = 'thread_ledger.thread.start.status.v2';
let missingStart = false;
let list = wire.list;
let inventory: typeof list;
let timeline: typeof wire.timeline;
let timelineReply: ((frame: Record<string, any>) => typeof wire.timeline) | undefined;
let holdBrowse = false;
// The next record read is left unanswered and kept here, for a test to answer late.
let holdNextShow = false;
let heldShowFrame: Record<string, any> | undefined;
let statusResponse: Record<string, unknown> | undefined;
let statusReply: ((frame: Record<string, any>) => Record<string, unknown> | undefined) | undefined;
let receipt: Record<string, unknown> | undefined;
// Replies to each V2 append in turn; it can change the next show read before answering.
let appendReply: ((frame: Record<string, any>) => Record<string, unknown> | undefined) | undefined;
let lookup: Record<string, unknown>;
// Answers each record lookup in turn when set; undefined falls back to lookup.
let lookupReply: ((frame: Record<string, any>) => Record<string, unknown> | undefined) | undefined;
let page: (after?: number) => Record<string, unknown>;
const archive = 'thread_ledger.thread.archive.v1';
let archiveReply: Record<string, unknown> | undefined;
let legacyReply: Record<string, unknown> | undefined;
let socket: ThreadSocket;
let ThreadRoute: typeof import('../app/pentacle/thread/[threadId]').default;
function respond(frame: Record<string, any>) {
  switch (frame.type) {
    case 'chat_video.limits': return {type:frame.type+'.ok',upload:true,receiver_ready:true,max_bytes:200000000};
    case 'chat_video.begin': return {type:frame.type+'.ok',state:'receiving',video_id:movie.upload_id,next_offset:0};
    case 'chat_video.append': return {type:frame.type+'.ok',video_id:movie.upload_id,next_offset:frame.offset+Buffer.from(frame.data_b64,'base64').length};
    case 'chat_video.finish': return {type:frame.type+'.ok',state:'preparing',video_id:movie.upload_id};
    case 'chat_video.get': return {type:frame.type+'.ok',state:'ready',video_id:movie.upload_id,video:{...movie,stored:true}};

    case 'upload_blob_init': {
      voiceUploads.set(frame.upload_id, frame.sha256);
      if (failVoiceUpload) return { type: 'upload_blob.error', error_code: 'upload_failed' };
      if (holdVoiceUpload) return undefined;
      return { type: 'upload_blob.ok', protocol: 2, upload_id: frame.upload_id, next_offset: 0, complete: false };
    }
    case 'upload_blob_chunk': return { type: 'upload_blob.ok', protocol: 2, upload_id: frame.upload_id,
      next_offset: frame.offset + Buffer.from(frame.data_b64, 'base64').length, complete: frame.final,
      ...(frame.final ? { blob_sha: frame.upload_id ? voiceUploads.get(frame.upload_id) : mockImage.key } : {}) };
    case 'transcribe_blob': return holdVoiceTranscript ? undefined : { type: 'transcribe_blob.ok', text:'Voice note', duration_s:2.5 };
    case 'prompt.list': return {type: 'prompt.list.ok', ok: true, questions: [otherQuestion, question].filter(Boolean)};
    case 'prompt.status': return questionStatusReply?.(frame) ??
      {type: 'prompt.status.ok', ok: true, question: frame.question_id === otherQuestion?.question_id ? otherQuestion : question};
    case 'notification.list': return {type: 'notification.list.ok', notifications: [notification, otherNotification].filter(Boolean)};
    case 'prompt.answer': return answerAck ? {type: 'prompt.answer.ok', ok: true} : undefined;
    case 'thread_ledger.thread.list': return holdBrowse ? undefined : !frame.view && inventory ? inventory : list;
    case startStatus: if (missingStart) return {type: startStatus + '.ok', original_request_id: frame.original_request_id, state:'unknown'};
      return { type: startStatus + '.ok', original_request_id: frame.original_request_id, thread_id, state: 'saved', dispatch_id: 'route' };
    case 'thread_ledger.thread.show':
      if (holdNextShow) { holdNextShow = false; heldShowFrame = frame; return undefined; }
      return showReply ? showReply(frame) : show;
    case 'thread_ledger.timeline':
      if (frame.include_milestones === true) return { ...wire.timeline, entries: [], next_key: null };
      return timelineReply ? timelineReply(frame) : timeline;
    case 'thread_ledger.thread.status': return statusReply ? statusReply(frame) : frame.request_id === 'held-status' ? undefined : {
      ...(statusResponse ?? require('./fixtures/thread-status/status-empty.json')), thread_id: frame.thread_id, request_id: frame.request_id,
    };
    case legacy: return { ...wire.append, ...legacyReply, request_id: frame.request_id };
    case status: return { type: status + '.ok', thread_id, original_request_id: frame.original_request_id, ...(lookupReply?.(frame) ?? lookup) };
    case pending: return { type: pending + '.ok', thread_id, ...page(frame.after_key) };
    case append: return appendReply ? appendReply(frame) : receipt;
    case archive: return archiveReply;
  }
}
const frames = (type: string) => socket.sent.filter((frame) => frame.type === type);
// Ordinary conversation paging and the new supplementary activity window
// have independent request streams. Preserve the conversation assertions.
const historyFrames = () => frames('thread_ledger.timeline').filter(frame => frame.include_milestones !== true && !frame.anchor_key);
const originalSocket = global.WebSocket;
const { OutboxStore: Store } = jest.requireActual('../src/services/outboxStore');
let storage: ReturnType<typeof disk>;
let unsubscribe: () => void;
function connect(account = id) {
  global.WebSocket = ThreadSocket as unknown as typeof WebSocket;
  stream.setPentacleAuthToken(credential(account));
  unsubscribe = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  welcome();
}
function greet(peer: ThreadSocket) {
  peer.open(); peer.message({ type: 'welcome', auth: { operator: { protocol_version: 2, scheme: 'hmac-sha256-v2', nonce: 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8', expires_at: Date.now() / 1000 + 10 } } });
}
function welcome() {
  socket = ThreadSocket.instances.at(-1)!;
  greet(socket);
  socket.message({ type: 'snapshot', sessions: mockRealVoice ? [assistantVoiceOrigin()] : [], events: [] });
}
function assistantVoiceOrigin() {
  const { ASSISTANT_STREAM_ID } = require('../src/services/assistantIdentity');
  return { stream_id: ASSISTANT_STREAM_ID, session_generation: 'fixture-generation', host: 'hostc', provider: 'codex',
    session_id: 'assistant', session_name: 'assistant', title: 'Assistant', online: true, working: false, last_event_at: '2026-01-01T00:00:00Z' };
}
const voiceServices = () => ({ ...require('../src/services/voiceDelivery'), ...require('../src/services/voiceRecordingEngine'), ...require('../src/services/voicePresentation') });
beforeAll(() => {
  // The picker subscribes to the store on import. Load both screens here so the
  // first hostChrome call does not pay for the real session screen during a test.
  installStore(disk().io);
  ThreadsScreen = require('../app/(tabs)/threads').default;
  ThreadRoute = require('../app/pentacle/thread/[threadId]').default;
  jest.requireActual('../app/pentacle/session/[streamId]');
}, 60_000);

beforeEach(() => {
  jest.useFakeTimers({doNotFake: ['nextTick', 'setImmediate']});
  storage = disk();
  installStore(storage.io);
  mockTop = 0;
  mockRouteParams = {};
  mockRealVoice = false;
  holdVoiceUpload = false;
  failVoiceUpload = false;
  holdVoiceTranscript = false;
  voiceUploads.clear();
  mockJourney = false;
  mockFocused = true;
  question = notification = otherQuestion = otherNotification = undefined;
  questionStatusReply = undefined;
  answerAck = true;
  timelineReply = undefined;
  showReply = undefined;
  holdBrowse = false;
  holdNextShow = false;
  heldShowFrame = undefined;
  statusResponse = statusReply = undefined;
  legacyReply = undefined;
  missingStart = false;
  show = capable;
  list = wire.list;
  inventory = undefined;
  timeline = { ...wire.timeline, entries: [], next_key: null };
  receipt = { type: append + '.ok', thread_id, dispatch_id: 'route', state: 'saved' };
  appendReply = undefined;
  lookup = { state: 'unknown' };
  lookupReply = undefined;
  page = () => ({ pending: [], next_key: null });
  connect();
});
afterEach(async () => {
  await cleanupAsync();
  require('../src/services/threadListCache').threadListCache.clear();
  if (mockStack) require('expo-router').router.push.mockReset();
  mockStack = undefined;
  if (mockRealVoice) {
    const { voiceRecorder, voiceDelivery, resetVoicePresentationForTests, setVoiceLifecycle } = voiceServices();
    await voiceRecorder.discard();
    for (const take of voiceDelivery.snapshot().takes) await voiceDelivery.discard(take.recordingId);
    await voiceDelivery.discardHeld();
    setVoiceLifecycle({ foreground: false, unlocked: false });
    resetVoicePresentationForTests();
  }
  resetStagedAttachments();
  unsubscribe();
  stream.setPentacleAuthToken(null);
  global.WebSocket = originalSocket;
  jest.useRealTimers();
});
afterAll(() => {
  voiceServices().voiceDelivery.dispose();
  stream.__resetPentacleStreamForTests();
});
const composer = () => screen.getByTestId('composer-input');
async function open() {
  render(<ThreadsScreen initialThreadId={thread_id} />);
  await waitFor(() => expect(composer().props.editable).toBe(true));
}
function send(text: string) {
  fireEvent.changeText(composer(), text);
  const button = screen.getByLabelText('Send message');
  expect(button.props.accessibilityState.disabled).toBe(false);
  fireEvent.press(button);
}

const back = () => act(async () => { fireEvent.press(screen.getByLabelText('Back to threads')); });
test.each([59, 0])('header inset %i applies once on direct entry and after one Back press', async top => {
  mockTop = top;
  await open();
  const checkInset = (label: string) => {
    const wrapper = screen.getByTestId('tab-screen');
    expect(StyleSheet.flatten(wrapper.props.style).paddingTop).toBe(Math.max(top, TOP_INSET));
    // The tab wrapper owns the inset. A second screen-level inset pushes the header down twice.
    let node = screen.getByLabelText(label).parent;
    while (node && node !== wrapper) {
      expect(StyleSheet.flatten(node.props.style)?.paddingTop ?? 0).toBe(0);
      node = node.parent;
    }
    expect(node).toBe(wrapper);
  };
  checkInset('Back to threads');
  await back();
  expect(screen.getByLabelText('Open Existing')).toBeTruthy();
  expect(screen.queryByLabelText('Back to threads')).toBeNull();
  checkInset('Open Existing');
  expect(frames(append)).toHaveLength(0);
});

const finished = (revision: string) => ({ ...capable, state: 'finished', append_protocol: 'composite_v1',
  revision, closed_protocol: 'composite_v2' } as typeof capable);
const conflict = { type: append + '.error', error_code: 'thread_revision_conflict' };
// The service echoes where a decision put the message: this thread for a reopen.
const savedFor = (frame: Record<string, any>) => ({ type: append + '.ok', thread_id, dispatch_id: 'route', state: 'saved',
  ...(frame.closed_decision && { destination_thread_id: frame.closed_decision.destination_id
    ?? (frame.closed_decision.route === 'reopen' ? thread_id : 'thr-' + '2'.repeat(32)) }) });
const removedLabels = ['Choose a destination', 'Reopen this thread', 'Start a new thread', /^Post in /];
function noDestinationControls() {
  for (const label of removedLabels) expect(screen.queryAllByLabelText(label)).toHaveLength(0);
  expect(screen.queryAllByText('Choose a destination')).toHaveLength(0);
  expect(screen.queryAllByRole('radio')).toHaveLength(0);
}
const ended = { type: append + '.error', error_code: 'thread_transition_invalid' };
const mainBox = () => { const { draftText } = require('../src/services/composerDrafts'); return draftText(require('../src/services/assistantIdentity').ASSISTANT_STREAM_ID); };
const listShown = () => waitFor(() => expect(screen.queryAllByLabelText('Back to threads').length).toBe(0));

describe('a finished thread', () => {
  const drafts = () => require('../src/services/composerDrafts') as typeof import('../src/services/composerDrafts');
  const chat = { stream_id: 'hostc:lead', generation: 'one' };
  const withChat = { ...capable, lead: chat, lead_qualifies: true, chat } as any;
  const later = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
  const renew = async () => {
    await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
    await act(async () => welcome());
    await later(0);
  };
  const nothingSent = () => { for (const verb of [append, legacy, start, 'send']) expect(frames(verb)).toHaveLength(0); };
  const sayMain = (text: string) => act(() => drafts().setDraft(require('../src/services/assistantIdentity').ASSISTANT_STREAM_ID, text));
  const states = new Set<(state: string) => void>();
  beforeEach(() => {
    states.clear();
    jest.spyOn(require('react-native').AppState, 'addEventListener').mockImplementation((...args: unknown[]) => {
      const tell = args[1] as (state: string) => void;
      states.add(tell);
      return { remove: () => states.delete(tell) };
    });
  });
  afterEach(() => { sayMain(''); jest.restoreAllMocks(); });

  /** How the phone hears of it. */
  const NEWS: [string, () => Promise<unknown>][] = [
    ['while it is open', () => later(15_000)],
    ['after the background', async () => {
      await act(async () => { for (const tell of [...states]) tell('background'); });
      await act(async () => { for (const tell of [...states]) tell('active'); await jest.advanceTimersByTimeAsync(0); });
    }],
    ['after a new connection', renew],
    ['when the list has lost it', async () => { list = { ...wire.list, threads: [] }; await renew(); }],
  ];
  const input = () => screen.getByTestId('composer-input');
  describe.each([['without a chat of its own', false], ['with the chat of its agent', true]])('%s', (_kind, own) => {
    const key = threadChatDraftKey(thread_id);
    /** Opens the thread and writes into its box, as its composer does. */
    const write = async (text: string) => {
      show = own ? withChat : capable;
      render(<ThreadsScreen initialThreadId={thread_id} />);
      if (!own) { await waitFor(() => expect(composer().props.editable).toBe(true)); fireEvent.changeText(composer(), text); return; }
      await waitFor(() => expect(screen.queryByTestId('chat-stream') || screen.queryByLabelText('Connecting to agent')).toBeTruthy());
      act(() => drafts().setDraft(key, text));
      await later(0);
    };
    const kept = () => own ? drafts().draftText(key) : mockStore.snapshot().threadDrafts[thread_id];

    test.each(NEWS)('closes itself %s, keeps the draft in the thread, and has it once when the assistant opens it again', async (_name, news) => {
      sayMain('Words of the main chat');
      await write('Half written');
      show = finished('rev');
      await news();
      await listShown();
      expect(kept()).toBe('Half written');
      expect(mainBox()).toBe('Words of the main chat');
      await renew();
      await later(20_000);
      await listShown();
      expect(kept()).toBe('Half written');
      expect(mainBox()).toBe('Words of the main chat');
      nothingSent();
      // The assistant opens it again.
      list = wire.list;
      show = capable;
      await renew();
      await act(async () => { fireEvent.press(await screen.findByLabelText('Open Existing')); });
      await waitFor(() => expect(input().props.value).toBe('Half written'));
      await renew();
      await waitFor(() => expect(input().props.value).toBe('Half written'));
      expect(mainBox()).toBe('Words of the main chat');
      nothingSent();
      fireEvent.press(screen.getByLabelText('Send message'));
      await waitFor(() => expect(frames(append)).toEqual([{ type: append, thread_id, request_id: expect.any(String), input: 'Half written' }]));
    });
  });

  test('started from New thread closes, too', async () => {
    list = { ...wire.list, chat_spawn: true };
    render(<ThreadsScreen />);
    await pickAgent();
    show = withChat;
    await act(async () => socket.message({ type: spawn + '.ok', request_id: frames(spawn)[0].request_id, thread_id, chat }));
    await waitFor(() => expect(screen.queryByLabelText('New thread')).toBeNull());
    show = finished('rev');
    await later(15_000);
    expect(await screen.findByLabelText('New thread')).toBeTruthy();
    nothingSent();
  });

  test('a pushed screen goes back to where it was opened from', async () => {
    const back = jest.fn();
    render(<ThreadsScreen initialThreadId={thread_id} onBack={back} />);
    await waitFor(() => expect(composer().props.editable).toBe(true));
    show = finished('rev');
    await later(15_000);
    expect(back).toHaveBeenCalledTimes(1);
  });

  test('a refused message ends as not sent, the view closes at once, and nothing goes out again by itself', async () => {
    await open();
    appendReply = () => { show = finished('rev'); return ended; };
    send('Too late');
    await listShown();
    expect(frames(append)).toHaveLength(1);
    expect(mockStore.snapshot().threadIntents).toEqual([expect.objectContaining({ refusalCode: 'thread_transition_invalid', intent: expect.objectContaining({ input: 'Too late' }) })]);
    await renew();
    await later(20_000);
    expect(frames(append)).toHaveLength(0);
    // Open again, it stands there as not sent.
    show = capable;
    await act(async () => { fireEvent.press(await screen.findByLabelText('Open Existing')); });
    expect(await screen.findByLabelText('Retry message “Too late”')).toBeTruthy();
    expect(frames(append)).toHaveLength(0);
  });

  test('a sending that is under way ends before the view closes', async () => {
    await open();
    receipt = undefined;
    send('Under way');
    await waitFor(() => expect(frames(append)).toHaveLength(1));
    show = finished('rev');
    await later(15_000);
    expect(screen.getByLabelText('Back to threads')).toBeTruthy();
    await act(async () => { socket.message({ ...ended, request_id: frames(append)[0].request_id }); });
    await listShown();
    expect(mockStore.snapshot().threadIntents[0]).toMatchObject({ refusalCode: 'thread_transition_invalid', intent: { input: 'Under way' } });
  });

  test('a message that waited for the connection is not sent and stays with the thread', async () => {
    await open();
    await act(async () => { socket.close(); });
    fireEvent.changeText(composer(), 'Written offline');
    fireEvent.press(screen.getByLabelText('Send message'));
    show = finished('rev');
    await later(5000);
    await act(async () => welcome());
    await later(0);
    await listShown();
    nothingSent();
    expect(mockStore.snapshot().threadIntents).toEqual([expect.objectContaining({ intent: expect.objectContaining({ input: 'Written offline' }) })]);
  });

  test('a message that an earlier version saved with a reopen is not sent', async () => {
    await act(async () => { await mockStore.prepareThreadIntent({ threadId: thread_id, requestId: 'legacy-request', protocol: 'composite_v2', input: 'Old choice',
      closedDecision: { route: 'reopen', expected_revision: 'rev' } }); });
    show = finished('rev');
    render(<ThreadsScreen initialThreadId={thread_id} />);
    await waitFor(() => expect(frames('thread_ledger.thread.show').length).toBeGreaterThan(0));
    await later(1000);
    await listShown();
    nothingSent();
  });

  describe('the open list while nobody touches the phone', () => {
    const other = { ...wire.list.threads[0], thread_id: 'thr-' + '1'.repeat(32), canonical_thread_id: 'thr-' + '1'.repeat(32), title: 'Other' };
    const fresh = { ...wire.list.threads[0], thread_id: 'thr-' + '2'.repeat(32), canonical_thread_id: 'thr-' + '2'.repeat(32), title: 'Just opened' };
    const both = { ...wire.list, threads: [wire.list.threads[0], other] }, left = { ...wire.list, threads: [other] };
    const notice = (stream_id: string) => act(async () => { socket.message({ type: 'assistant.thread_origins.changed', stream_id, refresh_only: true }); await jest.advanceTimersByTimeAsync(0); });
    const listed = (label: string) => screen.queryAllByLabelText('Open ' + label).length;
    const shown = async () => { list = both; render(<ThreadsScreen />); await screen.findByLabelText('Open Existing'); };

    test.each(['hosta:other-front-desk', 'assistant'])('a notice of the service, from the main chat %s, takes a finished thread out and brings a new one', async stream_id => {
      await shown();
      list = left;
      await notice(stream_id);
      expect([listed('Existing'), listed('Other')]).toEqual([0, 1]);
      list = { ...wire.list, threads: [fresh, other] };
      await notice(stream_id);
      expect([listed('Just opened'), listed('Other')]).toEqual([1, 1]);
    });

    /** The service answers signs of life, so the connection stands. */
    const alive = async (ms: number) => {
      for (let left = ms; left > 0; left -= 5000) {
        await later(Math.min(left, 5000));
        await act(async () => { socket.message({ type: 'pong' }); });
      }
    };
    test('without a notice the list is right within a minute, and is not read while the app is away', async () => {
      const { AppState } = require('react-native'), before = AppState.currentState;
      try {
        AppState.currentState = 'active';
        await shown();
        const reads = () => frames('thread_ledger.thread.list').length, first = reads();
        await alive(59_000);
        expect(reads()).toBe(first);
        list = { ...wire.list, threads: [fresh, other] };
        await alive(1_500);
        expect([listed('Existing'), listed('Just opened'), listed('Other')]).toEqual([0, 1, 1]);
        AppState.currentState = 'background';
        const then = reads();
        await alive(180_000);
        expect(reads()).toBe(then);
        expect(ThreadSocket.instances.at(-1)).toBe(socket);
      } finally { AppState.currentState = before; }
    });

    test('a thread whose view has just closed is not in the list, even before the list has answered, and is back when it is opened again', async () => {
      list = both;
      await open();
      show = finished('rev');
      holdBrowse = true;
      await later(15_000);
      await listShown();
      expect([listed('Existing'), listed('Other')]).toEqual([0, 1]);
      holdBrowse = false;
      list = both; show = capable;
      await renew();
      expect(listed('Existing')).toBe(1);
    });
  });

  test('its name does nothing, the name of an open thread opens', async () => {
    const { openExistingThread } = require('../src/services/threadNavigation');
    const go = jest.fn(), route = { pathname: '/pentacle/thread/[threadId]', params: { threadId: thread_id } };
    show = finished('rev');
    openExistingThread(thread_id, go);
    await later(5000);
    expect(go).not.toHaveBeenCalled();
    show = capable;
    openExistingThread(thread_id, go); openExistingThread(thread_id, go);
    await later(0);
    expect(go.mock.calls).toEqual([[route]]);
    // Without an answer it opens after a short wait.
    holdNextShow = true;
    openExistingThread(thread_id, go);
    await later(1000);
    expect(go).toHaveBeenCalledTimes(1);
    await later(600);
    expect(go).toHaveBeenCalledTimes(2);
  });

  test('neither the phone app nor its shared core contains a destination control', () => {
    const fs = jest.requireActual('fs') as typeof import('fs');
    const path = jest.requireActual('path') as typeof import('path');
    const root = path.join(__dirname, '..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, item.name);
        if (item.isDirectory()) { if (item.name !== 'node_modules' && item.name !== 'tests') walk(full); }
        else if (/\.(tsx?|jsx?)$/.test(item.name)) files.push(full);
      }
    };
    for (const dir of ['app', 'src', 'pentacle-chat-core/src']) walk(path.join(root, dir));
    expect(files.length).toBeGreaterThan(20);
    const found = files.filter(file => /Choose a destination|Reopen this thread|Start a new thread|['"`]Post in /
      .test(fs.readFileSync(file, 'utf8'))).map(file => path.relative(root, file));
    expect(found).toEqual([]);
  });
});

const spawn = 'thread_ledger.thread.spawn';
async function pickAgent() {
  await act(async () => socket.message({ type: 'snapshot', sessions: [], events: [], hosts: {
    hostc: {host:'hostc', online:true, checked_at:'', session_count:0},
  }}));
  await screen.findByLabelText('Open Existing');
  expect(screen.queryByText('New thread')).toBeNull();
  expect(screen.queryByLabelText('Start agent')).toBeNull();
  fireEvent.press(screen.getByLabelText('New thread'));
  expect(screen.queryByLabelText('First message')).toBeNull();
  fireEvent.press(await screen.findByTestId('summon-machine-hostc'));
  await act(async () => {
    socket.message({type:'spawn_catalog_get.ok', request_id:frames('spawn_catalog_get')[0].request_id,
      schema_version:'CatalogV1', catalog_version:'catalog-1',
      profiles:{desktop_manual:{claude:['claude-opus-4-8','high'],codex:['gpt-5.6-sol','high']}},
      models:{claude:{'claude-opus-4-8':{efforts:['high']}},codex:{'gpt-5.6-sol':{efforts:['high','medium']}}}});
    socket.message({type:'account.ok', request_id:frames('account')[0].request_id, accounts:[], defaults:[]});
  });
  fireEvent.press(screen.getByTestId('summon-effort-medium'));
  const submit = screen.getByTestId('summon-submit');
  await act(async () => { fireEvent.press(submit); fireEvent.press(submit); });
  expect(frames(spawn)).toHaveLength(1);
}

test('a draft survives a cancelled, a refused, an unanswered and a completed Delete', async () => {
  show = { ...capable, archive_protocol: 'thread_archive_v1' };
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await open();
  fireEvent.changeText(composer(), 'Draft stays');
  const answer = async (button: number) => {
    fireEvent.press(screen.getByTestId('thread-menu-button'));
    fireEvent.press(screen.getByRole('button', { name: 'Delete thread' }));
    await act(async () => { alert.mock.calls.at(-1)![2]![button].onPress!(); });
  };
  const kept = () => { expect(composer().props.value).toBe('Draft stays'); expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Draft stays'); };
  await answer(0);
  expect(frames(archive)).toHaveLength(0);
  kept();
  archiveReply = { type: archive + '.error', error_code: 'thread_pending_reply', message: 'Waiting' };
  await answer(1);
  await waitFor(() => expect(alert).toHaveBeenLastCalledWith('Thread not deleted', expect.stringContaining('still waits')));
  kept();
  archiveReply = undefined;
  await answer(1);
  // Only until the request gives up. A longer silence also ends the connection.
  for (let s = 0; s < 40 && alert.mock.calls.at(-1)![0] !== 'Delete not confirmed'; s++)
    await act(async () => { await jest.advanceTimersByTimeAsync(1_000); });
  expect(alert).toHaveBeenLastCalledWith('Delete not confirmed', expect.any(String));
  kept();
  archiveReply = { type: archive + '.ok', thread_id, state: 'finished', agent: 'none' };
  await answer(1);
  await waitFor(() => expect(screen.getByRole('header', { name: 'Threads' })).toBeTruthy());
  expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Draft stays');
  alert.mockRestore();
});

test('canceling the Chat picker creates no thread or session', async () => {
  list = { ...wire.list, chat_spawn:true };
  socket.message({type:'snapshot', sessions:[], events:[], hosts:{
    hostc: {host:'hostc', online:true, checked_at:'', session_count:0},
  }});
  render(<ThreadsScreen />);
  fireEvent.press(await screen.findByTestId('threads-new-thread'));
  expect(screen.getByTestId('summon-machine-hostc')).toBeTruthy();
  fireEvent(screen.UNSAFE_getByType(Modal), 'requestClose');
  expect(screen.queryByTestId('summon-machine-hostc')).toBeNull();
  expect([...frames(spawn), ...frames('spawn'), ...frames(start), ...frames(append)]).toEqual([]);
});

// Cursor in threads is a non-goal (spec_pentacle__cursor_cli_provider_2026_11): the thread
// picker offers only Claude and Codex, from the offered map and from the full-model fallback.
test.each(['offered', 'full models only'])('a Cursor-bearing catalog (%s) never offers or submits Cursor for a thread', async (shape) => {
  list = { ...wire.list, start_protocol: 'composite_v2', chat_spawn:true };
  render(<ThreadsScreen />);
  await act(async () => socket.message({ type: 'snapshot', sessions: [], events: [], hosts: {
    hostc: {host:'hostc', online:true, checked_at:'', session_count:0},
  }}));
  fireEvent.press(await screen.findByLabelText('New thread'));
  fireEvent.press(await screen.findByTestId('summon-machine-hostc'));
  const models = {claude:{'claude-opus-4-8':{efforts:['high']}},codex:{'gpt-5.6-sol':{efforts:['high']}},cursor:{auto:{efforts:['default']}}};
  await act(async () => {
    socket.message({type:'spawn_catalog_get.ok', request_id:frames('spawn_catalog_get')[0].request_id,
      schema_version:'CatalogV1', catalog_version:'catalog-1',
      profiles:{desktop_manual:{claude:['claude-opus-4-8','high'],codex:['gpt-5.6-sol','high'],cursor:['auto','default']}},
      models, ...(shape === 'offered' ? { available_models: models } : {})});
    socket.message({type:'account.ok', request_id:frames('account')[0].request_id, accounts:[], defaults:[]});
  });
  await screen.findByTestId('summon-provider-codex');
  expect(screen.getAllByTestId(/^summon-provider-/).map((node) => node.props.testID))
    .toEqual(['summon-provider-claude', 'summon-provider-codex']);
  await act(async () => { fireEvent.press(screen.getByTestId('summon-submit')); });
  expect(frames(spawn)).toHaveLength(1);
  expect(JSON.stringify(frames(spawn)[0])).not.toMatch(/cursor/);
  expect(frames(spawn)[0]).toMatchObject({ provider: 'codex' });
});

test('retrying the same picker after a socket loss reuses one launch identity', async () => {
  list = { ...wire.list, start_protocol: 'composite_v2', chat_spawn:true };
  render(<ThreadsScreen />);
  await pickAgent();
  const original = frames(spawn)[0];
  await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
  await act(async () => { welcome(); });
  await pickAgent();
  expect(frames(spawn)[0]).toEqual(original);
  await act(async () => socket.message({type:spawn+'.error', request_id:original.request_id, error_code:'thread_spawn_pending'}));
  expect(screen.getByText('Still connecting. Retry to check this agent.')).toBeTruthy();
  fireEvent.press(screen.getByTestId('summon-submit'));
  expect(frames(spawn)[1]).toEqual(original);
  await act(async () => socket.message({type:spawn+'.error', request_id:original.request_id, error_code:'spawn_failed'}));
  fireEvent.press(screen.getByTestId('summon-submit'));
  expect(frames(spawn)[2].request_id).not.toBe(original.request_id);
});

test.each(['stream','generation','missing'])('the first open follows the qualified chat after launch (%s)', async mismatch => {
  list = {...wire.list, chat_spawn: true};
  render(<ThreadsScreen />);
  await pickAgent();
  const request_id = frames(spawn)[0].request_id;
  const launched = {stream_id: 'hostc:launched', generation: 'launch-generation'};
  const other = mismatch === 'generation'
    ? {...launched, generation:'other-generation'} : {stream_id:'hostc:other', generation:launched.generation};
  show = mismatch === 'missing' ? capable : {...capable, lead: other, lead_qualifies: true, chat: other} as any;
  await act(async () => socket.message({
    type: 'snapshot', events: [], sessions: [other].map(binding => ({
      stream_id: binding.stream_id, session_generation: binding.generation, host: 'hostc',
      provider: 'codex', session_name: binding.stream_id.split(':')[1], title: 'Synthetic',
      bootstrap_state: 'ready',
    })),
  }));
  await act(async () => socket.message({type: spawn + '.ok', request_id, thread_id, chat: launched}));
  expect(frames('thread_ledger.thread.show').some(frame => frame.thread_id === thread_id)).toBe(true);
  for (let pass = 0; pass < 2; pass++) {
    if (pass) await refresh();
    if (mismatch === 'missing') {
      expect(screen.getByLabelText('Opening thread')).toBeTruthy();
      expect(screen.queryByTestId('chat-stream')).toBeNull();
      expect(screen.queryByTestId('composer-input')?.props.editable).not.toBe(true);
    } else expect(screen.getByTestId('chat-stream').props.children).toBe(other.stream_id);
  }
  expect([...frames('send'), ...frames(append)]).toEqual([]);
});

test.each(['stream', 'generation', 'missing', 'unbound'])(
  'reconnect before the first show retains the launch and follows the qualified chat (%s)', async mode => {
    list = {...wire.list, chat_spawn: true};
    render(<ThreadsScreen />);
    await pickAgent();
    const firstSocket = socket;
    const target = {stream_id:'hostc:expected', generation:'expected-generation'};
    const other = mode === 'generation' ? {...target, generation:'other'} : {...target, stream_id:'hostc:other'};
    const snapshot = (chat: typeof target) => socket.message({type:'snapshot', events:[], sessions:[{
      stream_id:chat.stream_id, session_generation:chat.generation, host:'hostc', provider:'codex',
      session_name:chat.stream_id.split(':')[1], title:'Synthetic', bootstrap_state:'ready',
    }]});
    const scope = stream.voiceTransportSnapshot();
    show = undefined as any;
    await act(async () => socket.message({type:spawn+'.ok', request_id:frames(spawn)[0].request_id, thread_id, chat:target}));
    expect(frames('thread_ledger.thread.show').some(read => read.thread_id === thread_id)).toBe(true);
    expect(screen.getByLabelText('Opening thread')).toBeTruthy();
    await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
    const waiting = mode === 'missing' || mode === 'unbound';
    show = mode === 'missing' ? capable : mode === 'unbound' ? {...capable, chat:target} as any
      : {...capable, lead:other, lead_qualifies:true, chat:other} as any;
    await act(async () => { welcome(); snapshot(waiting ? target : other); });
    const resumed = stream.voiceTransportSnapshot();
    expect(resumed.scopeGeneration).toBe(scope.scopeGeneration);
    expect(resumed.socketGeneration).not.toBe(scope.socketGeneration);
    const row = screen.queryByLabelText('Open Existing');
    if (row) await act(async () => fireEvent.press(row));
    expect(frames('thread_ledger.thread.show').some(read => read.thread_id === thread_id)).toBe(true);
    for (let pass = 0; pass < 2; pass++) {
      if (pass) await refresh();
      if (waiting) {
        expect(screen.getByLabelText('Opening thread')).toBeTruthy();
        expect(screen.queryByTestId('chat-stream')).toBeNull();
        expect(screen.queryByTestId('composer-input')?.props.editable).not.toBe(true);
      } else expect(screen.getByTestId('chat-stream').props.children).toBe(other.stream_id);
    }
    show = {...capable, lead:target, lead_qualifies:true, chat:target} as any;
    await act(async () => snapshot(target));
    await refresh();
    expect(screen.getByTestId('chat-stream').props.children).toBe(target.stream_id);
    expect(firstSocket.sent.filter(frame => frame.type === spawn)).toHaveLength(1);
    expect([...frames(spawn), ...frames('send'), ...frames(append)]).toEqual([]);
  },
);

test('dismissing a pending picker keeps the original launch on a same-selection retry', async () => {
  list = {...wire.list, chat_spawn: true};
  render(<ThreadsScreen />);
  await pickAgent();
  const original = frames(spawn)[0];
  await act(async () => socket.message({
    type: spawn + '.error', request_id: original.request_id, error_code: 'thread_spawn_pending',
  }));
  expect(screen.getByText('Still connecting. Retry to check this agent.')).toBeTruthy();
  fireEvent(screen.UNSAFE_getByType(Modal), 'requestClose');
  expect(screen.queryByTestId('summon-submit')).toBeNull();
  socket.sent.length = 0;
  await pickAgent();
  expect(frames(spawn)[0]).toEqual(original);
});

test.each(['claude_folder_trust_required', 'claude_permission_mode_required', 'codex_sign_in_required'])(
  'a new thread that needs the person first says what to do and frees the choice (%s)', async code => {
    const words = 'Answer two questions in a terminal, then try again.';
    list = {...wire.list, chat_spawn: true};
    render(<ThreadsScreen />);
    await pickAgent();
    const original = frames(spawn)[0];
    await act(async () => socket.message({
      type: spawn + '.error', request_id: original.request_id, error_code: code, error: `${code}: ${words}`,
    }));
    expect(screen.getByText(words)).toBeTruthy();
    fireEvent(screen.UNSAFE_getByType(Modal), 'requestClose');
    socket.sent.length = 0;
    await pickAgent();
    expect(frames(spawn)[0].request_id).not.toBe(original.request_id);
  },
);

test('a refusal without words for the person keeps the fixed text', async () => {
  list = {...wire.list, chat_spawn: true};
  render(<ThreadsScreen />);
  await pickAgent();
  await act(async () => socket.message({
    type: spawn + '.error', request_id: frames(spawn)[0].request_id, error_code: 'thread_ledger_unavailable', error: 'thread_ledger_unavailable: private',
  }));
  expect(screen.getByText('Could not confirm the agent. Retry to check this launch.')).toBeTruthy();
  expect(screen.queryByText(/private/)).toBeNull();
});

test('a mismatched agent cannot open a Chat under another lead', async () => {
  const chat = {stream_id:'hostc:wrong',generation:'wrong'};
  show = {...capable, lead_qualifies:true, chat} as any;
  socket.message({type:'snapshot',events:[],sessions:[
    {stream_id:chat.stream_id, session_generation:chat.generation, host:'hostc', provider:'codex',
      session_name:'wrong', title:'Wrong', bootstrap_state:'ready'}]});
  render(<ThreadsScreen initialThreadId={thread_id} />);
  await act(async () => {});
  expect(screen.queryByTestId('chat-stream')).toBeNull();
  expect(await screen.findByText('Thread unavailable')).toBeTruthy();
});

test('Back to the list after launching a new Chat does not replay a previous link', async () => {
  list = {...wire.list, chat_spawn: true};
  await open();
  await back();
  await pickAgent();
  const [frame] = frames(spawn);
  const fresh = 'thr-11111111111111111111111111111111';
  const chat = {stream_id: 'hostc:fresh', generation: 'first'};
  const row = {...wire.list.threads[0], thread_id: fresh, title: 'Fresh'};
  list = {...list, threads: [...list.threads, row]};
  show = {...capable, thread_id: fresh, canonical_thread_id: fresh, lead: chat, lead_qualifies: true, chat};
  await act(async () => socket.message({type: spawn + '.ok', request_id: frame.request_id, thread_id: fresh, chat}));
  await act(async () => socket.message({type: 'snapshot', events: [], sessions: [{
    stream_id: chat.stream_id, session_generation: chat.generation, host: 'hostc', provider: 'codex',
    session_name: 'fresh', title: 'Fresh', bootstrap_state: 'ready',
  }]}));
  expect((await screen.findByTestId('chat-stream')).props.children).toBe(chat.stream_id);
  show = capable;
  const reads = () => frames('thread_ledger.thread.show').map(read => read.thread_id);
  const before = reads();
  await back();
  expect(reads()).toEqual(before);
  expect(screen.queryByTestId('chat-stream')).toBeNull();
  expect(screen.queryByTestId('composer-input')).toBeNull();
  expect(screen.getByLabelText('Open Existing')).toBeTruthy();
  expect(frames(spawn)).toHaveLength(1);
  expect([...frames(start), ...frames(append), ...frames('send')]).toEqual([]);
  fireEvent.press(screen.getByLabelText('Open Existing'));
  await waitFor(() => expect(composer().props.editable).toBe(true));
});

test('a returning registered Chat receives successor receipts only from the current show', async () => {
  const chat = {stream_id:'hostc:original', generation:'same'};
  const receipt = {thread_id, publication_key:'thread-post:' + thread_id + ':delay',
    timestamp:'2030-01-01T10:00:00Z', author:'hostc:replacement', text:'Follow-up by successor'};
  show = {...capable, lead:chat, lead_qualifies:true, chat, promise_receipts:[receipt]};
  await act(async () => socket.message({type:'snapshot',events:[],sessions:[
    {stream_id:chat.stream_id, session_generation:chat.generation, host:'hostc', provider:'codex',
      session_name:'original', title:'Existing', bootstrap_state:'ready'}]}));
  render(<ThreadsScreen initialThreadId={thread_id} />);
  expect(await screen.findByText(receipt.text)).toBeTruthy();
  expect(screen.getByTestId('chat-stream').props.children).toBe(chat.stream_id);
  show = {...show, chat:{...chat, generation:'stale'}};
  const count = frames('thread_ledger.thread.show').length;
  await act(async () => jest.advanceTimersByTimeAsync(15_000));
  expect(frames('thread_ledger.thread.show').length).toBeGreaterThan(count);
  expect(screen.queryByText(receipt.text)).toBeNull();
  expect(screen.queryByTestId('chat-stream')).toBeNull();
  expect([...frames(append), ...frames('send')]).toEqual([]);
});

test('Back leaves a deep link closed across a socket change', async () => {
  await open();
  await back();
  await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
  await act(async () => welcome());
  expect(frames('thread_ledger.thread.show')).toHaveLength(0);
  expect(await screen.findByLabelText('Open Existing')).toBeTruthy();
  expect(screen.queryByTestId('composer-input')).toBeNull();
});

test.each(['verified', 'missing proof', 'stale proof', 'wrong thread', 'wrong stream', 'wrong generation',
  'substituted lead', 'extra field', 'not a record', 'blank previous', 'merged thread',
  'two hops', 'middle receipt', 'latest receipt', 'absent receipt', 'empty chain', 'blank hop', 'numeric hop',
  'chain as string', 'cycle', 'repeat previous', 'repeat current', 'extra chain field'] as const)(
  'a retained plus receipt follows the current chat and lead regardless of resume proof (%s)', async mode => {
    list = { ...wire.list, start_protocol: 'composite_v2', chat_spawn: true };
    render(<ThreadsScreen />);
    await pickAgent();
    const first = { stream_id: 'hostc:fresh', generation: 'first' };
    const next = { ...first, generation: 'second' };
    const announce = (chat: typeof first) => act(async () => socket.message({ type: 'snapshot', events: [], sessions: [{
      stream_id: chat.stream_id, session_generation: chat.generation, host: 'hostc',
      session_name: 'fresh', title: 'Fresh', bootstrap_state: 'ready',
    }] }));
    show = { ...capable, lead: first, lead_qualifies: true, chat: first } as any;
    await act(async () => socket.message({ type: spawn + '.ok', request_id: frames(spawn)[0].request_id, thread_id, chat: first }));
    await announce(first);
    expect((await screen.findByTestId('chat-stream')).props.children).toBe(first.stream_id);
    await back();

    const proof = { thread_id, stream_id: first.stream_id, previous_generation: first.generation, generation: next.generation };
    const chain = { ...proof, previous_generation: 'intermediate', earlier_generations: [first.generation] };
    const changed = {
      'two hops': chain,
      'middle receipt': { ...chain, earlier_generations: ['older', first.generation, 'more recent'] },
      'latest receipt': { ...proof, earlier_generations: ['older'] },
      'absent receipt': { ...chain, earlier_generations: ['older'] },
      'empty chain': { ...proof, earlier_generations: [] },
      'blank hop': { ...chain, earlier_generations: [first.generation, ' '] },
      'numeric hop': { ...chain, earlier_generations: [first.generation, 7] },
      'chain as string': { ...chain, earlier_generations: first.generation },
      'cycle': { ...chain, earlier_generations: [first.generation, 'other', first.generation] },
      'repeat previous': { ...chain, earlier_generations: [first.generation, chain.previous_generation] },
      'repeat current': { ...chain, earlier_generations: [first.generation, next.generation] },
      'extra chain field': { ...chain, untrusted: true },
      'verified': proof,
      'missing proof': undefined,
      'stale proof': { ...proof, previous_generation: 'intermediate' },
      'wrong thread': { ...proof, thread_id: 'thr-' + '2'.repeat(32) },
      'wrong stream': { ...proof, stream_id: 'hostc:other' },
      'wrong generation': { ...proof, generation: 'third' },
      'substituted lead': proof,
      'extra field': { ...proof, other: 'unexpected' },
      'not a record': [proof],
      'blank previous': { ...proof, previous_generation: ' ' },
      'merged thread': proof,
    }[mode];
    const resumed = { ...capable, lead_qualifies: true, lead: next, chat: next };
    show = { ...resumed, chat_resume: changed,
      ...(mode === 'substituted lead' ? { lead: first } : {}),
      ...(mode === 'merged thread' ? { merged_into: 'thr-' + '2'.repeat(32) } : {}) } as any;
    await announce(next);
    const reopen = async () => {
      fireEvent.press(await screen.findByLabelText('Open Existing'));
      await waitFor(() => expect(screen.queryByTestId('chat-stream') || screen.queryByText('Thread unavailable')).toBeTruthy());
    };
    await reopen();
    if (mode !== 'substituted lead' && mode !== 'merged thread') {
      expect(screen.queryByText('Thread unavailable')).toBeNull();
      expect(screen.getByTestId('chat-stream').props.children).toBe(next.stream_id);
      await back();
      show = resumed as any;
      await reopen();
      expect(screen.getByTestId('chat-stream').props.children).toBe(next.stream_id);
    } else {
      expect(screen.queryByTestId('chat-stream')).toBeNull();
      expect(screen.getByText('Thread unavailable')).toBeTruthy();
    }
    expect([...frames('send'), ...frames(append), ...frames(legacy)]).toEqual([]);
  });

test('Threads plus opens the chosen agent once in an empty bound Chat', async () => {
  list = { ...wire.list, start_protocol: 'composite_v2', chat_spawn:true };
  const push = require('expo-router').router.push;
  push.mockClear();
  render(<ThreadsScreen />);
  await pickAgent();
  const [frame] = frames(spawn);
  expect(frame).toEqual({type:spawn, request_id:expect.any(String), host:'hostc', provider:'codex',
    model:'gpt-5.6-sol', effort:'medium', catalog_version:'catalog-1', resolution_source:'explicit_override'});
  expect(screen.getByText('Starting…')).toBeTruthy();
  const chat = {stream_id:'hostc:fresh',generation:'first'};
  show = {...capable, lead:chat, lead_qualifies:true, chat} as any;
  await act(async () => socket.message({type:spawn+'.ok', request_id:frame.request_id, thread_id, chat}));
  expect(screen.queryByTestId('chat-stream')).toBeNull();
  await act(async () => socket.message({type:'snapshot',events:[],sessions:[
    {stream_id:chat.stream_id, session_generation:chat.generation, host:'hostc', provider:'codex',
      session_name:'fresh', title:'Fresh', bootstrap_state:'ready'}]}));
  await waitFor(() => expect(screen.getByTestId('chat-stream').props.children).toBe(chat.stream_id));
  await back();
  fireEvent.press(await screen.findByLabelText('Open Existing'));
  await waitFor(() => expect(screen.getByTestId('chat-stream').props.children).toBe(chat.stream_id));
  expect(push).not.toHaveBeenCalled();
  expect([...frames('spawn'), ...frames(start), ...frames(append), ...frames('send')]).toEqual([]);
});

test('accepted thread work ticks in the Chat row until answered without a qualified lead', async () => {
  storage.io.now = () => Date.now();
  receipt = undefined;
  await open();
  send('Start the timer');
  await waitFor(() => expect(frames(append)).toHaveLength(1));
  expect(screen.queryByTestId('working-dock')).toBeNull();
  const request_id = frames(append)[0].request_id;
  await act(async () => socket.message({type:append+'.ok', thread_id, request_id, state:'saved', dispatch_id:'route'}));
  await screen.findByTestId('working-indicator-timer');
  expect(screen.getByTestId('working-indicator-timer').props.children).toBe('00:00');
  await act(async () => jest.advanceTimersByTimeAsync(2100));
  expect(screen.getByTestId('working-indicator-timer').props.children).toBe('00:02');
  lookup = {state:'answered',dispatch_id:'route'};
  await act(async () => jest.advanceTimersByTimeAsync(15000));
  expect(screen.queryByTestId('working-dock')).toBeNull();
  expect(frames(append)).toHaveLength(1);
});

// Upgrade an existing first-message draft instead of launching a second creation flow.
async function seedOpening() {
  const service = await stream.bindThreadOpening(true, true);
  await service.edit('Saved before upgrade');
}

test('recovered first send survives lost thread ID and rollback without resubmitting', async () => {
  list = { ...wire.list, threads: [], start_protocol: 'composite_v2' };
  await seedOpening();
  render(<ThreadsScreen />);
  const input = '  First message\n  exact';
  fireEvent.changeText(await screen.findByLabelText('First message'), input);
  fireEvent.press(screen.getByLabelText('Send first message'));
  await waitFor(() => expect(frames(start)).toHaveLength(1));
  const [first] = frames(start);
  expect(first).toEqual({ type: start, request_id: expect.any(String), input });
  await cleanupAsync();
  unsubscribe();
  stream.setPentacleAuthToken(null);
  installStore(storage.io);
  list = wire.list;
  connect();
  render(<ThreadsScreen />);
  await waitFor(() => expect(frames(startStatus)).toHaveLength(1));
  const [read] = frames(startStatus);
  expect(read.original_request_id).toBe(first.request_id);
  expect(read.request_id).not.toBe(first.request_id);
  expect(frames(start)).toHaveLength(0);
  expect(screen.queryByLabelText('New thread')).toBeNull();
});

test.each(['saved', 'not_delivered', 'preview', 'mismatched'])('delivery label on a %s thread history row', async mode => {
  const row = { ...wire.timeline.entries[1], full_text: mode !== 'preview',
    ...(mode === 'mismatched' && { request_id: 'unrelated' }),
    ...(mode === 'not_delivered' && { delivery: 'not_delivered' }) };
  timeline = { ...wire.timeline, entries: [row], next_key: [row.happened_at, row.subject_id, row.subject_kind, row.subject_stream] };
  await open();
  await screen.findByText(/Please follow up/);
  expect(screen.queryAllByTestId('user-send-sent')).toHaveLength(mode === 'saved' ? 1 : 0);
  expect(screen.queryByText('Queued')).toBeNull();
});


test('mounted composer saves without a lead through the opted-in socket and keeps the original text', async () => {
  await open();
  const input = 'One line\n  two';
  send(input);
  await waitFor(() => expect(screen.getByTestId('working-indicator-timer')).toBeTruthy());
  expect(frames('thread_ledger.thread.show')[0]).toMatchObject({ include_context: true, append_protocol: 'composite_v2' });
  const [entry] = mockStore.snapshot().threadIntents;
  expect(entry.intent.input).toBe(input);
  expect(frames(append)).toEqual([{ type: append, request_id: entry.intent.requestId, thread_id, input }]);
  expect(screen.getAllByTestId('user-send-sent')).toHaveLength(1);
  expect(composer().props.value).toBe('');
});

test('a second device without outbox data sees pending work beyond the first page with writes off', async () => {
  show = { ...deferred, append_protocol: undefined };
  page = (after) => ({ pending: [{ thread_id, request_id: after ? 'b' : 'a', dispatch_id: after ? 'db' : 'da', state: 'saved' }], next_key: after ? null : 4 });
  await open();
  await waitFor(() => expect(frames(pending)).toHaveLength(2));
  expect(frames(pending)[1]).toMatchObject({ thread_id, after_key: 4 });
  expect(screen.getByLabelText('Working on 2 messages')).toBeTruthy();
  expect(screen.queryAllByText('Sent')).toHaveLength(0);
  expect(mockStore.snapshot().threadIntents).toHaveLength(0);
});

async function restart(account = id) {
  await cleanupAsync();
  unsubscribe();
  stream.setPentacleAuthToken(null);
  installStore(storage.io);
  connect(account);
  await open();
}
const agentA = { stream_id: 'host:first', generation: 'one' }, agentB = { stream_id: 'host:second', generation: 'two' };
const ledBy = (lead: typeof agentA, fields: object) => ({ ...capable, lead, lead_qualifies: true, ...fields }) as any;
const swapped = { replacement: { operation_id: 'op', state: 'complete' } };
// Fresh module state, as after a start of the app: only the disk remains.
async function openAgentChat() {
  render(<ThreadsScreen initialThreadId={thread_id} />);
  await waitFor(() => expect(screen.queryByTestId('thread-menu-button') || screen.queryByLabelText('Connecting to agent') || screen.queryByTestId('chat-stream')).toBeTruthy());
  await act(async () => { await jest.advanceTimersByTimeAsync(0); });
}
test.each(['left', 'restarted'])('words for a thread stay with it when its agent changes while it is closed (%s)', async how => {
  const { draftText, setDraft } = require('../src/services/composerDrafts');
  show = ledBy(agentA, { chat: agentA });
  await openAgentChat();
  // Written in the agent's chat inside the thread, then the person leaves.
  setDraft(threadChatDraftKey(thread_id), 'Half written');
  await act(async () => { await jest.advanceTimersByTimeAsync(0); });
  show = ledBy(agentB, swapped);
  if (how === 'left') { await cleanupAsync(); await open(); } else await restart();
  await waitFor(() => expect(composer().props.value).toBe('Half written'));
  expect(draftText(threadChatDraftKey(thread_id))).toBe('');
  // It is the thread's own draft now and survives the next start as well.
  await restart();
  await waitFor(() => expect(composer().props.value).toBe('Half written'));
});
test('words that an earlier version kept under the agent move to the thread once', async () => {
  const { draftText } = require('../src/services/composerDrafts');
  await mockStore.setDraft(agentA.stream_id, 'Old place');
  show = ledBy(agentA, { chat: agentA });
  await openAgentChat();
  await waitFor(() => expect(draftText(threadChatDraftKey(thread_id))).toBe('Old place'));
  expect(draftText(agentA.stream_id)).toBe('');
  show = ledBy(agentB, swapped);
  await restart();
  await waitFor(() => expect(composer().props.value).toBe('Old place'));
});
const answeredByA = { ...wire.timeline, entries: [{ ...wire.timeline.entries[0], subject_kind: 'direct_reply', entry_kind: 'direct_reply', subject_stream: agentA.stream_id,
  subject_id: '7', author: agentA.stream_id, pointer: { event_id: 7 }, request_id: undefined }, ...wire.timeline.entries] };
test.each(['closed', 'still open'])('words under the former agent come along when its chat is gone (%s)', async former => {
  const { draftText } = require('../src/services/composerDrafts');
  await mockStore.setDraft(agentA.stream_id, 'Old place');
  await waitFor(() => expect(draftText(agentA.stream_id)).toBe('Old place'));
  if (former === 'still open') await act(async () => socket.message({ type: 'snapshot', events: [], sessions: [{ stream_id: agentA.stream_id,
    session_generation: agentA.generation, host: 'host', session_name: 'first', title: 'First', bootstrap_state: 'ready' }] }));
  show = ledBy(agentB, swapped);
  timeline = answeredByA;
  await open();
  await act(async () => { await jest.advanceTimersByTimeAsync(100); });
  expect([composer().props.value, draftText(agentA.stream_id)]).toEqual(former === 'closed' ? ['Old place', ''] : ['', 'Old place']);
});
test('words in two places both reach the box when the history arrives while the first are being saved', async () => {
  await mockStore.setDraft(threadChatDraftKey(thread_id), 'Written in the thread');
  await mockStore.setDraft(agentA.stream_id, 'Old place');
  show = ledBy(agentB, swapped);
  const write = storage.io.write;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  storage.io.write = async (path, contents) => { if (contents.includes('"thread_draft"')) await gate; return write(path, contents); };
  timelineReply = () => undefined as any;
  render(<ThreadsScreen initialThreadId={thread_id} />);
  await act(async () => { await jest.advanceTimersByTimeAsync(300); });
  await act(async () => {
    socket.message({ request_id: historyFrames().at(-1)!.request_id, ...answeredByA });
    await jest.advanceTimersByTimeAsync(100);
  });
  await act(async () => { release(); await jest.advanceTimersByTimeAsync(1000); });
  expect(composer().props.value).toBe('Written in the thread\nOld place');
  expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Written in the thread\nOld place');
});
test('words in the own chat of an agent that leads an ordinary thread are not taken', async () => {
  const { draftText } = require('../src/services/composerDrafts');
  await mockStore.setDraft(agentA.stream_id, 'For the agent');
  await waitFor(() => expect(draftText(agentA.stream_id)).toBe('For the agent'));
  show = ledBy(agentA, {});
  await open();
  expect([composer().props.value, draftText(agentA.stream_id)]).toEqual(['', 'For the agent']);
});
test('words saved on the thread go into the chat of the agent that stayed', async () => {
  const { draftText } = require('../src/services/composerDrafts');
  show = ledBy(agentA, { replacement: { operation_id: 'op', state: 'confirming' } });
  await open();
  fireEvent.changeText(composer(), 'Written meanwhile');
  await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Written meanwhile'));
  await cleanupAsync();
  show = ledBy(agentA, { chat: agentA, replacement: { operation_id: 'op', state: 'failed' } });
  await openAgentChat();
  await waitFor(() => expect(draftText(threadChatDraftKey(thread_id))).toBe('Written meanwhile'));
  await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe(''));
});
async function refresh() {
  await act(async () => { jest.advanceTimersByTime(15_000); });
}

describe('Send while the thread cannot be asked', () => {
  const lose = async () => { await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); }); };
  const back = async () => { await act(async () => { welcome(); await jest.advanceTimersByTimeAsync(2000); }); };
  const sentInputs = () => frames(append).map(frame => frame.input);
  const pressed = async (text: string) => {
    send(text);
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(composer().props.value).toBe('');
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText('Retry')).toBeNull();
  };

  test('words sent without a connection stand in their rows and go out once, in the order of the taps', async () => {
    await open();
    await lose();
    await pressed('First words');
    await pressed('Second words');
    expect(screen.getAllByText('Queued')).toHaveLength(2);
    expect(screen.queryByText('Sending')).toBeNull();
    fireEvent.changeText(composer(), 'Still writing');
    expect(sentInputs()).toEqual([]);
    const ids = mockStore.snapshot().threadIntents.map((entry: any) => entry.intent.requestId);
    await back();
    await waitFor(() => expect(sentInputs()).toEqual(['First words', 'Second words']));
    expect(frames(append).map(frame => frame.request_id)).toEqual(ids);
    await waitFor(() => expect(screen.queryByText('Queued')).toBeNull());
    expect(composer().props.value).toBe('Still writing');
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
    expect(sentInputs()).toEqual(['First words', 'Second words']);
  });

  test('they go out by themselves when the person has left the thread, and after reads that fail', async () => {
    await open();
    await lose();
    await pressed('Left behind');
    await cleanupAsync();
    let failed = 0;
    showReply = () => { if (failed < 2) { failed++; return { type: 'thread_ledger.thread.show.error', error_code: 'thread_ledger_unavailable' } as any; } return show; };
    await back();
    expect(sentInputs()).toEqual([]);
    await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
    expect(sentInputs()).toEqual(['Left behind']);
  });

  test('a thread that no longer takes them leaves them on the row with Retry, never in the box', async () => {
    await open();
    await lose();
    await pressed('Too late');
    show = { ...capable, append_protocol: undefined } as any;
    await back();
    await act(async () => { await jest.advanceTimersByTimeAsync(20_000); });
    expect(sentInputs()).toEqual([]);
    expect(composer().props.value).toBe('');
    expect(screen.getByText('Too late')).toBeTruthy();
    expect(screen.getByLabelText(/^Retry message/)).toBeTruthy();
  });
});

test('legacy discovery still submits the exact lead-bound V1 frame and never probes V2 reads', async () => {
  show = wire.show;
  await open();
  send('Legacy text');
  await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy());
  expect(screen.queryByText(/Pending|Check status|Delivery unknown|Waiting for/)).toBeNull();
  expect(frames(legacy)).toEqual([{ type: legacy, thread_id, request_id: expect.any(String),
    input: 'Legacy text', expected_lead: wire.show.append_target }]);
  expect(frames(pending)).toEqual([]);
  expect(frames(append)).toEqual([]);
});

test('a missing append replays the exact persisted frame after backoff, preserving a newer draft', async () => {
  receipt = undefined;
  await open();
  send('Original');
  await waitFor(() => expect(frames(append)).toHaveLength(1));
  const original = frames(append)[0];
  receipt = { type: append + '.ok', thread_id, dispatch_id: 'one', state: 'saved' };
  await restart();
  await waitFor(() => expect(frames(status)).toHaveLength(1));
  expect(frames(append)).toHaveLength(0);
  fireEvent.changeText(composer(), 'Keep this');
  await refresh();
  await waitFor(() => expect(frames(append)).toEqual([original]));
  expect(composer().props.value).toBe('Keep this');
  await refresh();
  expect(frames(append)).toHaveLength(1);
  expect(frames(legacy)).toHaveLength(0);
});

test('lost receipt across restart uses only fresh status reads even after rollback and unknown', async () => {
  receipt = undefined;
  await open();
  send('Keep this exact\n  original');
  await waitFor(() => expect(frames(append)).toHaveLength(1));
  const original = frames(append)[0];
  expect(screen.getByText(original.input as string)).toBeTruthy();
  expect(screen.queryByLabelText(/Retry message/)).toBeNull();
  show = { ...wire.show, pending_protocol: 'composite_v2' };
  await restart();
  await waitFor(() => expect(frames(status)).toHaveLength(1));
  const first = frames(status)[0];
  expect(first).toEqual({ type: status, thread_id, request_id: expect.any(String), original_request_id: original.request_id });
  expect(first.request_id).not.toBe(original.request_id);
  expect(mockStore.snapshot().threadIntents[0].intent).toMatchObject({ input: original.input, requestId: original.request_id });
  expect(screen.queryByText(/Check status|Sending/)).toBeNull();
  lookup = { state: 'saved', dispatch_id: 'route' };
  // Retry looks the message up first. It writes nothing.
  fireEvent.press(screen.getByLabelText(/Retry message/));
  await waitFor(() => expect(screen.getByTestId('working-indicator-timer')).toBeTruthy());
  expect(frames(status)[1].request_id).not.toBe(first.request_id);
  expect(frames(append)).toEqual([]);
  expect(frames(legacy)).toEqual([]);
  expect(frames('thread_ledger.thread.append.status')).toEqual([]);
});

test.each(['answered', 'dropped'])('the %s status wins over a late save and an old pending page', async (state) => {
  receipt = undefined;
  await open();
  send('A single message');
  await waitFor(() => expect(frames(append)).toHaveLength(1));
  const { request_id } = frames(append)[0];
  lookup = { state, dispatch_id: 'route' };
  await refresh();
  await waitFor(() => expect(mockStore.snapshot().threadIntents[0].state).toBe(state));
  await act(async () => { socket.message({ type: append + '.ok', thread_id, request_id, state: 'saved', dispatch_id: 'route' }); });
  page = () => ({ pending: [{ thread_id, request_id, state: 'saved', dispatch_id: 'route' }], next_key: null });
  await refresh();
  expect(mockStore.snapshot().threadIntents[0].state).toBe(state);
  expect(screen.queryByTestId('working-indicator-timer')).toBeNull();
  expect(screen.queryAllByText('Sent')).toHaveLength(0);
  expect(screen.queryByText('Retry')).toBeNull();
  await restart();
  expect(screen.queryByText('Sent')).toBeNull();
  expect(screen.queryByTestId('working-indicator-timer')).toBeNull();
  expect(frames(append)).toHaveLength(0);
});

test('a failed local claim can only retry explicitly with the same ID and unchanged body', async () => {
  await open();
  jest.spyOn(mockStore, 'beginThreadDispatch').mockRejectedValueOnce(new Error('local storage failed'));
  send('Not yet submitted');
  await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy());
  expect(screen.queryByText('Failed')).toBeNull();
  const [entry] = mockStore.snapshot().threadIntents;
  expect(frames(append)).toHaveLength(0);
  await restart();
  expect(frames(status)).toHaveLength(0);
  expect(frames(append)).toHaveLength(0);
  fireEvent.press(screen.getByLabelText(/Retry message/));
  await waitFor(() => expect(screen.getByTestId('working-indicator-timer')).toBeTruthy());
  expect(frames(append)).toEqual([{ type: append, thread_id, input: 'Not yet submitted', request_id: entry.intent.requestId }]);
  expect(mockStore.snapshot().threadIntents).toHaveLength(1);
  expect(screen.queryByText('Retry')).toBeNull();
});

test.each(['thread_transition_invalid', 'thread_public_append_unauthorized'])('definitive %s retains the failed row, and only explicit V2 send may consume it', async (error_code) => {
  receipt = { type: append + '.error', error_code };
  await open();
  send('My unsent text');
  await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy());
  expect(screen.queryByText('Failed')).toBeNull();
  const { request_id } = frames(append)[0];
  expect(composer().props.value).toBe('');
  show = wire.show;
  await restart();
  expect(composer().props.value).toBe('');
  expect(screen.getByLabelText('Retry message “My unsent text”').props.accessibilityState.disabled).toBe(true);
  expect(frames(legacy)).toHaveLength(0);
  show = capable;
  receipt = { type: append + '.ok', thread_id, state: 'saved', dispatch_id: 'route' };
  await restart();
  expect(frames(append)).toHaveLength(0);
  fireEvent.press(screen.getByLabelText('Retry message “My unsent text”'));
  await waitFor(() => expect(screen.getByTestId('working-indicator-timer')).toBeTruthy());
  expect(frames(append)).toEqual([{ type: append, request_id, thread_id, input: 'My unsent text' }]);
  expect(mockStore.snapshot().threadIntents).toHaveLength(1);
});

test('account replacement cannot import another account’s draft, request or late receipt', async () => {
  receipt = undefined;
  await open();
  send('Only on the original account');
  await waitFor(() => expect(frames(append)).toHaveLength(1));
  const old = socket;
  const { request_id } = frames(append)[0];
  fireEvent.changeText(composer(), 'Private draft');
  await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Private draft'));
  await restart('123e4567-e89b-12d3-a456-426614174001');
  await act(async () => { old.message({ type: append + '.ok', request_id, thread_id, state: 'saved', dispatch_id: 'route' }); });
  expect(mockStore.snapshot().threadIntents).toHaveLength(0);
  expect(composer().props.value).toBe('');
  expect(screen.queryByTestId('working-indicator-timer')).toBeNull();
  expect(frames(status)).toHaveLength(0);
  await restart();
  expect(composer().props.value).toBe('Private draft');
  expect(frames(status)[0]).toMatchObject({ original_request_id: request_id });
  expect(screen.getByText('Retry')).toBeTruthy();
});

test.each([
  { error_code: 'internal_error' },
  { error_code: 'thread_transition_invalid', thread_id: 'another-thread' },
  { error_code: 'thread_public_append_request_conflict' },
])('an ambiguous or mismatched error stays lookup-only after handoff (%j)', async failure => {
  receipt = { type: append + '.error', ...failure };
  await open();
  send('Unresolved message');
  await waitFor(() => expect(screen.getByText('Delivery unresolved')).toBeTruthy());
  expect(screen.getByText('Retry')).toBeTruthy();
  expect(screen.queryByText('Check status')).toBeNull();
  expect(composer().props.value).toBe('');
  const { request_id } = frames(append)[0];
  await restart();
  expect(frames(status)[0]).toMatchObject({ original_request_id: request_id });
  expect(frames(append)).toHaveLength(0);
});

test('a complete pending scan confirms a lost receipt and history renders the original exactly once', async () => {
  receipt = undefined;
  await open();
  send('From this device');
  await waitFor(() => expect(frames(append)).toHaveLength(1));
  const { request_id } = frames(append)[0];
  page = () => ({ pending: [{ request_id, thread_id, state: 'saved', dispatch_id: 'confirmed' }], next_key: null });
  const row = { ...wire.timeline.entries[1], subject_id: request_id, request_id, text: 'From this device' };
  timeline = { ...wire.timeline, entries: [row], next_key: [row.happened_at, row.subject_id, row.subject_kind, row.subject_stream] };
  await restart();
  await waitFor(() => expect(screen.getByTestId('working-indicator-timer')).toBeTruthy());
  expect(screen.getAllByText('From this device')).toHaveLength(1);
  expect(screen.getAllByTestId('user-send-sent')).toHaveLength(1);
  expect(mockStore.snapshot().threadIntents[0]).toMatchObject({ state: 'saved', dispatchId: 'confirmed' });
  expect(frames(append)).toHaveLength(0);
  page = () => ({ pending: [], next_key: null });
  lookup = { state: 'answered', dispatch_id: 'confirmed' };
  await refresh();
  await waitFor(() => expect(screen.queryByTestId('working-indicator-timer')).toBeNull());
  expect(screen.getAllByTestId('user-send-sent')).toHaveLength(1);
});

test('replacing a history cursor keeps the draft and shows a pending message once', async () => {
  timeline = {...wire.timeline, has_more: true};
  await open();
  send('Pending during paging');
  await waitFor(() => expect(screen.getByTestId('working-indicator-timer')).toBeTruthy());
  const { request_id } = frames(append)[0];
  page = () => ({ pending: [{ request_id, thread_id, state: 'saved', dispatch_id: 'route' }], next_key: null });
  fireEvent.changeText(composer(), 'Next draft');
  // The saved message is not on the page at 15 seconds, so all pages are read then and again a minute later.
  // That read replaces the cursor.
  await act(async () => { await jest.advanceTimersByTimeAsync(74_000); });
  const load = async () => {
    timelineReply = undefined;
    timeline = undefined; // Hold the older page on the socket until after refresh.
    fireEvent.press(screen.getByText('Load earlier messages'));
    await screen.findByText('Loading earlier messages');
    return historyFrames().at(-1)!;
  };
  const stale = await load();
  expect(stale.after_key).toEqual(wire.timeline.next_key);
  const row = { ...wire.timeline.entries[1], request_id, text: 'Pending during paging' };
  const cursor = [row.happened_at, row.subject_id, row.subject_kind, row.subject_stream];
  timeline = { ...wire.timeline, entries: [row], next_key: cursor, has_more: true };
  const outside = { ...wire.timeline.entries.at(-1), subject_id: 'outside-window', happened_at: '2026-12-01T00:00:00Z' };
  timelineReply = frame => frame.after_key
    ? { ...wire.timeline, entries: [outside], next_key: [outside.happened_at, outside.subject_id, outside.subject_kind, outside.subject_stream] }
    : timeline;
  await act(async () => { jest.advanceTimersByTime(2_000); });
  const latest = await load();
  expect(latest.after_key).toEqual(cursor);
  const deliver = (request: Record<string, unknown>, entries: unknown[]) => act(async () => {
    socket.message({ ...wire.timeline, request_id: request.request_id, entries, next_key: null });
  });
  await deliver(stale, [{ ...wire.timeline.entries[1], text: 'Stale page' }]);
  expect(screen.getByText('Loading earlier messages')).toBeTruthy();
  await deliver(latest, []);
  expect(screen.queryByText(/earlier messages/)).toBeNull();
  expect(screen.queryByText('Stale page')).toBeNull();
  expect(screen.getAllByText('Pending during paging')).toHaveLength(1);
  expect(screen.getByTestId('working-indicator-timer')).toBeTruthy();
  expect(composer().props.value).toBe('Next draft');
  expect(frames(append)).toHaveLength(1);
});

const wholeRead = () => act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
test('a bounded cold scan continues across refreshes, rejects corrupt pages and never revives resolved work', async () => {
  const item = (key: number) => ({ thread_id, request_id: 'r-' + key, dispatch_id: 'd-' + key, state: 'saved' });
  page = (after = 0) => ({ pending: [item(after)], next_key: after === 4 ? null : after + 1 });
  await open();
  await waitFor(() => expect(screen.getByLabelText('Working on 4 messages')).toBeTruthy());
  expect(frames(pending)).toHaveLength(4);
  await wholeRead();
  expect(frames(pending)[4]).toMatchObject({ after_key: 4 });
  expect(screen.getByLabelText('Working on 5 messages')).toBeTruthy();
  page = (after) => ({ pending: [item(0)], next_key: after ? null : 2 });
  await wholeRead();
  expect(screen.getByLabelText('Working on 5 messages')).toBeTruthy();
  page = () => ({ pending: [], next_key: null });
  await wholeRead();
  expect(screen.queryByTestId('working-indicator-timer')).toBeNull();
  page = () => ({ pending: [item(0)], next_key: null });
  await wholeRead();
  expect(screen.queryByTestId('working-indicator-timer')).toBeNull();
  expect(screen.queryAllByText('Sent')).toHaveLength(0);
});

test('a prepared V1 receipt stays on the legacy status route after enabling V2', async () => {
  show = wire.show;
  await open();
  send('Pre-upgrade');
  await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy());
  const { request_id } = frames(legacy)[0];
  show = capable;
  await restart();
  expect(frames('thread_ledger.thread.append.status')[0]).toMatchObject({ original_request_id: request_id });
  expect(frames(status)).toHaveLength(0);
  expect(frames(append)).toHaveLength(0);
});

test('switching account while mounted clears local text and remote work before the next snapshot', async () => {
  page = () => ({ pending: [{ thread_id, request_id: 'other', dispatch_id: 'remote', state: 'saved' }], next_key: null });
  await open();
  expect(screen.getByTestId('working-indicator-timer')).toBeTruthy();
  fireEvent.changeText(composer(), 'Draft for A');
  await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Draft for A'));
  await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002')); });
  expect(screen.queryByTestId('composer-input')).toBeNull();
  expect(screen.queryByTestId('working-indicator-timer')).toBeNull();
  page = () => ({ pending: [], next_key: null });
  await act(async () => { welcome(); });
  await waitFor(() => expect(composer().props.editable).toBe(true));
  expect(composer().props.value).toBe('');
  expect(screen.queryByTestId('working-indicator-timer')).toBeNull();
  expect(frames(append)).toHaveLength(0);
});

test.each([false, true])('a cold backlog rotates status reads and paces missing frames with writes enabled %s', async enabled => {
  if (!enabled) show = { ...wire.show, pending_protocol: 'composite_v2' };
  await stream.synchronizeOutbox();
  for (let i = 0; i < 10; i++) {
    const intent = { threadId: thread_id, requestId: 'out-' + i, input: 'Question ' + i, protocol: 'composite_v2' as const };
    await mockStore.prepareThreadIntent(intent);
    await mockStore.beginThreadDispatch(intent.requestId, thread_id);
  }
  await open();
  await waitFor(() => expect(frames(status)).toHaveLength(8));
  await refresh();
  expect(new Set(frames(status).map((frame) => frame.original_request_id)).size).toBe(10);
  expect(frames(append)).toHaveLength(enabled ? 1 : 0);
  if (enabled) expect(frames(append)[0]).toMatchObject({request_id: 'out-0', input: 'Question 0'});
  expect(frames(legacy)).toHaveLength(0);
});

test('a saved dispatch cannot be reset to unknown or replaced by an unrelated dispatch', async () => {
  await open();
  send('Working until resolved');
  await waitFor(() => expect(screen.getByTestId('working-indicator-timer')).toBeTruthy());
  for (const response of [{ state: 'unknown' }, { state: 'answered', dispatch_id: 'wrong' }]) {
    lookup = response;
    await refresh();
    expect(screen.getByTestId('working-indicator-timer')).toBeTruthy();
    expect(mockStore.snapshot().threadIntents[0]).toMatchObject({ state: 'saved', dispatchId: 'route' });
  }
  lookup = { state: 'dropped', dispatch_id: 'route' };
  await refresh();
  expect(screen.queryByTestId('working-indicator-timer')).toBeNull();
  expect(screen.queryByText('Sent')).toBeNull();
  expect(screen.queryByText('Retry')).toBeNull();
  expect(frames(append)).toHaveLength(1);
});

test('an account switch during the durable claim proves no socket submission and leaves explicit same-ID Retry', async () => {
  await open();
  const write = storage.io.write;
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => { release = resolve; });
  let blocked = false;
  storage.io.write = async (path, contents) => {
    if (!blocked && JSON.parse(contents).transportStarted === true) {
      blocked = true;
      await barrier;
    }
    await write(path, contents);
  };
  send('Before handoff');
  await waitFor(() => expect(blocked).toBe(true));
  const original = mockStore.snapshot().threadIntents[0].intent.requestId;
  const previous = socket;
  await act(async () => {
    stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174003'));
    welcome();
    release();
  });
  expect(previous.sent.some((frame) => frame.type === append)).toBe(false);
  expect(frames(append)).toHaveLength(0);
  await restart();
  expect(frames(status)).toHaveLength(0);
  fireEvent.press(screen.getByLabelText(/Retry message/));
  await waitFor(() => expect(frames(append)[0]).toMatchObject({ request_id: original, input: 'Before handoff' }));
});

test('after an ambiguous error a pending read confirms the original and clears the stale failure notice', async () => {
  receipt = { type: append + '.error', error_code: 'internal_error' };
  await open();
  send('Read after uncertainty');
  await waitFor(() => expect(screen.getByText('Delivery unresolved')).toBeTruthy());
  const { request_id } = frames(append)[0];
  page = () => ({ pending: [{ thread_id, request_id, state: 'saved', dispatch_id: 'confirmed' }], next_key: null });
  await refresh();
  expect(screen.getByTestId('working-indicator-timer')).toBeTruthy();
  expect(screen.queryByText('Delivery unresolved')).toBeNull();
  expect(frames(append)).toHaveLength(1);
});

test('rapid independent sends keep their own receipt and match a cold second-device timeline', async () => {
  receipt = undefined;
  await open();
  send('First');
  await waitFor(() => expect(frames(append)).toHaveLength(1));
  send('Second');
  await waitFor(() => expect(frames(append)).toHaveLength(2));
  const [first, second] = frames(append);
  expect(screen.getAllByText('Sending')).toHaveLength(2);
  expect(first.request_id).not.toBe(second.request_id);
  await act(async () => {
    socket.message({ type: append + '.ok', request_id: second.request_id, thread_id, state: 'answered', dispatch_id: 'second' });
    socket.message({ type: append + '.ok', request_id: first.request_id, thread_id, state: 'saved', dispatch_id: 'first' });
  });
  expect(screen.getAllByTestId('working-indicator-timer')).toHaveLength(1);
  expect(mockStore.snapshot().threadIntents.map((entry) => entry.state)).toEqual(['saved', 'answered']);
  storage = disk();
  const row = { ...wire.timeline.entries[1], subject_id: first.request_id, request_id: first.request_id, text: 'First' };
  timeline = { ...wire.timeline, entries: [row], next_key: [row.happened_at, row.subject_id, row.subject_kind, row.subject_stream] };
  page = () => ({ pending: [{ thread_id, request_id: first.request_id, dispatch_id: 'first', state: 'saved' }], next_key: null });
  await restart('123e4567-e89b-12d3-a456-426614174004');
  expect(screen.getAllByText('First')).toHaveLength(1);
  expect(screen.getAllByTestId('user-send-sent')).toHaveLength(1);
  expect(screen.getByTestId('working-indicator-timer')).toBeTruthy();
  expect(mockStore.snapshot().threadIntents).toHaveLength(0);
  expect(frames(append)).toHaveLength(0);
});

test('a local V2 draft stays in the editor and remains editable after restart without starting an append', async () => {
  await open();
  fireEvent.changeText(composer(), 'Still drafting');
  await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Still drafting'));
  expect(screen.queryByText('Draft')).toBeNull();
  expect(frames(append)).toHaveLength(0);
  await restart();
  expect(screen.queryByText('Draft')).toBeNull();
  expect(composer().props.value).toBe('Still drafting');
  expect(frames(append)).toHaveLength(0);
  fireEvent.press(screen.getByLabelText('Send message'));
  await waitFor(() => expect(screen.getByTestId('working-indicator-timer')).toBeTruthy());
  expect(screen.queryByText('Draft')).toBeNull();
});

const deferred = { ...capable, state: 'parked', return: { return_id: 12, due_at: '2099-01-01T00:00:00Z' } };

test('Deferred without a lead sends once, stays Working while Active and returns to Deferred after the answer', async () => {
  show = deferred;
  await open();
  send('Quick question');
  await waitFor(() => expect(screen.getByTestId('working-indicator-timer')).toBeTruthy());
  const [entry] = mockStore.snapshot().threadIntents;
  const request_id = entry.intent.requestId;
  expect(frames(append)).toEqual([{ type: append, request_id, thread_id, input: 'Quick question' }]);

  show = capable;
  lookup = { state: 'saved', dispatch_id: 'route' };
  page = () => ({ pending: [{ thread_id, request_id, ...lookup }], next_key: null });
  await refresh();
  expect(screen.getByTestId('working-indicator-timer')).toBeTruthy();

  show = deferred;
  lookup = { state: 'answered', dispatch_id: 'route' };
  page = () => ({ pending: [], next_key: null });
  await refresh();
  expect(screen.queryByTestId('working-indicator-timer')).toBeNull();
  expect(screen.queryByText('Sent')).toBeNull();
  expect(mockStore.snapshot().threadIntents).toEqual([expect.objectContaining({ state: 'answered', intent: entry.intent })]);
  expect(frames('thread_ledger.thread.show')).toHaveLength(3);
  expect(frames(status).map((frame) => frame.original_request_id)).toEqual([request_id, request_id]);
  await act(async () => { fireEvent.changeText(composer(), 'Another draft'); });
  expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Another draft');
  expect(screen.getByLabelText('Send message').props.accessibilityState.disabled).toBe(false);
  expect(frames(append)).toHaveLength(1);
  expect(frames(legacy)).toHaveLength(0);
});

test.each([
  ['Deferred with reads only', { ...deferred, append_protocol: undefined }],
  ['legacy parked with a lead', { ...wire.show, state: 'parked' }],
] as const)('%s keeps the draft and disallows both sends', async (_, detail) => {
  show = detail;
  await open();
  fireEvent.changeText(composer(), 'Keep this draft');
  const button = screen.getByLabelText('Send message');
  expect(button.props.accessibilityState.disabled).toBe(true);
  fireEvent.press(button);
  await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Keep this draft'));
  if (detail.pending_protocol) expect(frames(pending)).toHaveLength(1);
  expect(frames(append)).toHaveLength(0);
  expect(frames(legacy)).toHaveLength(0);
});

test('a stale Deferred show cannot authorize a send once the fresh show only permits reads', async () => {
  show = deferred;
  await open();
  fireEvent.changeText(composer(), 'Keep after refresh');
  expect(screen.getByLabelText('Send message').props.accessibilityState.disabled).toBe(false);
  show = { ...deferred, append_protocol: undefined };
  await refresh();
  const button = screen.getByLabelText('Send message');
  expect(button.props.accessibilityState.disabled).toBe(true);
  fireEvent.press(button);
  expect(composer().props.value).toBe('Keep after refresh');
  expect(frames(pending)).toHaveLength(2);
  expect(frames(append)).toHaveLength(0);
  expect(frames(legacy)).toHaveLength(0);
});

async function startWithMissingReply(text: string) {
  list = { ...wire.list, threads: [], start_protocol: 'composite_v2' };
  await seedOpening();
  render(<ThreadsScreen />);
  fireEvent.changeText(await screen.findByLabelText('First message'), text);
  fireEvent.press(screen.getByLabelText('Send first message'));
  await waitFor(() => expect(frames(start)).toHaveLength(1));
  return frames(start)[0];
}

test('a missing first message reuses the original ID on a writable restart', async () => {
  const first = await startWithMissingReply('Original opening');
  await cleanupAsync();
  missingStart = true;
  unsubscribe();
  stream.setPentacleAuthToken(null);
  installStore(storage.io);
  connect();
  render(<ThreadsScreen />);
  await waitFor(() => expect(frames(startStatus)).toHaveLength(1));
  expect(frames(start)).toHaveLength(0);
  await act(async () => { jest.advanceTimersByTime(5000); });
  await waitFor(() => expect(frames(start)).toEqual([first]));
  await act(async () => { socket.message({ type: start + '.ok', request_id: first.request_id,
    thread_id, dispatch_id: 'first', state: 'saved' }); });
  await waitFor(() => expect(screen.queryByLabelText('First message')).toBeNull());
});

test('an interrupted opening never leaks across account changes', async () => {
  const first = await startWithMissingReply('Account A only');
  expect(mockStore.snapshot().entries).toHaveLength(0);
  await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002')); });
  expect(screen.queryByLabelText('First message')).toBeNull();
  await act(async () => { welcome(); });
  await screen.findByText('Threads');
  expect(frames(startStatus)).toHaveLength(0);
  expect(frames(start)).toHaveLength(0);
  expect(screen.queryByText('Account A only')).toBeNull();
  await act(async () => { stream.setPentacleAuthToken(credential(id)); });
  await act(async () => { welcome(); });
  await waitFor(() => expect(frames(startStatus)).toHaveLength(1));
  expect(frames(startStatus)[0].original_request_id).toBe(first.request_id);
  expect(frames(start)).toHaveLength(0);
});

test('disabled first send keeps both drafts after restart and never schedules a lookup', async () => {
  const first = await startWithMissingReply('Original public opening');
  fireEvent.changeText(screen.getByLabelText('First message'), 'Newer draft');
  await act(async () => { socket.message({ type: start + '.error', request_id: first.request_id,
    error_code: 'thread_append_v2_disabled' }); });
  await waitFor(() => expect(screen.getByText('Original public opening', {exact: false})).toBeTruthy());
  await cleanupAsync();
  unsubscribe();
  stream.setPentacleAuthToken(null);
  installStore(storage.io);
  connect();
  render(<ThreadsScreen />);
  await waitFor(() => expect(screen.getByLabelText('First message').props.value).toBe('Newer draft'));
  expect(screen.getByText('Original public opening', {exact: false})).toBeTruthy();
  expect(screen.queryByLabelText('Retry')).toBeNull();
  expect(frames(startStatus)).toHaveLength(0);
  expect(screen.getByLabelText('Resume').props.accessibilityState.disabled).toBe(true);
  fireEvent.changeText(screen.getByLabelText('First message'), '');
  fireEvent.press(screen.getByLabelText('Resume'));
  await waitFor(() => expect(screen.getByLabelText('First message').props.value).toBe('Original public opening'));
  expect(frames(start)).toHaveLength(0);
});

test('a remote pending row is retired when the same request becomes local', () => {
  const { mergeRemoteTurns } = require('../src/services/threadTurnPresentation');
  const remote = [{kind: 'remote', intent: {requestId: 'same'}, dispatchId: 'dispatch', working: true}];
  expect(mergeRemoteTurns(remote, new Set(['same']), [], false)).toEqual([]);
});

test('identical opening retyping survives a delayed refusal and restart', async () => {
  const first = await startWithMissingReply('Same opening');
  await waitFor(() => expect(screen.getByLabelText('First message').props.value).toBe(''));
  fireEvent.changeText(screen.getByLabelText('First message'), 'Same opening');
  await act(async () => { socket.message({ type: start + '.error', request_id: first.request_id,
    error_code: 'thread_append_v2_disabled' }); });
  await waitFor(() => expect(screen.getByText('Same opening', {exact: false})).toBeTruthy());
  expect(screen.getByLabelText('First message').props.value).toBe('Same opening');
  await cleanupAsync();
  unsubscribe(); stream.setPentacleAuthToken(null);
  installStore(storage.io); connect(); render(<ThreadsScreen />);
  await waitFor(() => expect(screen.getByLabelText('First message').props.value).toBe('Same opening'));
  expect(frames(start)).toHaveLength(0);
});

// Keep recovery coverage for drafts previously linked by a client.
async function restoreLinkedOpening() {
  expect(screen.queryByLabelText('New linked thread')).toBeNull();
  const service = await stream.bindThreadOpening(true);
  await service.setSource(thread_id);
  await back();
}

test('a linked opening names its source and recovers the original request after restart', async () => {
  list = { ...wire.list, start_protocol: 'composite_v2' };
  await open();
  fireEvent.changeText(composer(), 'Keep the source draft');
  await restoreLinkedOpening();
  await screen.findByLabelText('Remove link');
  fireEvent.changeText(await screen.findByLabelText('First message'), 'Linked work');
  fireEvent.press(screen.getByLabelText('Send first message'));
  await waitFor(() => expect(frames(start)).toHaveLength(1));
  const first = frames(start)[0];
  expect(first).toMatchObject({ input: 'Linked work', linked_from: thread_id });
  expect(frames(append)).toHaveLength(0);
  await cleanupAsync();
  missingStart = true;
  unsubscribe();
  stream.setPentacleAuthToken(null);
  installStore(storage.io);
  connect();
  render(<ThreadsScreen />);
  await waitFor(() => expect(frames(startStatus)[0]?.original_request_id).toBe(first.request_id));
  await act(async () => { jest.advanceTimersByTime(5000); });
  await waitFor(() => expect(frames(start)).toEqual([first]));
  fireEvent.press(screen.getByText('Existing'));
  await waitFor(() => expect(composer().props.value).toBe('Keep the source draft'));
});

test('Open source follows the visible source from current detail only', async () => {
  const prior = list.threads[1];
  show = { ...capable, linked_from: prior.thread_id };
  await open();
  fireEvent.press(await screen.findByLabelText('Open source'));
  await waitFor(() => expect(frames('thread_ledger.thread.show').at(-1)?.thread_id).toBe(prior.thread_id));
});

test('a source outside the current list is never offered', async () => {
  show = { ...capable, linked_from: 'thr-' + 'c'.repeat(32) };
  await open();
  expect(screen.queryByLabelText('Open source')).toBeNull();
});

test('removing a link keeps the first message and sends it without a source', async () => {
  list = { ...wire.list, start_protocol: 'composite_v2' };
  await open();
  await restoreLinkedOpening();
  await screen.findByText('Linked to Existing');
  fireEvent.changeText(await screen.findByLabelText('First message'), 'Separate work');
  fireEvent.press(screen.getByLabelText('Remove link'));
  await waitFor(() => expect(screen.queryByLabelText('Remove link')).toBeNull());
  expect(screen.getByLabelText('First message').props.value).toBe('Separate work');
  fireEvent.press(screen.getByLabelText('Send first message'));
  await waitFor(() => expect(frames(start)).toHaveLength(1));
  expect(frames(start)[0]).toEqual({ type: start, request_id: expect.any(String), input: 'Separate work' });
});

test('linking cannot silently claim a different opening draft', async () => {
  list = { ...wire.list, start_protocol: 'composite_v2' };
  await seedOpening();
  render(<ThreadsScreen />);
  fireEvent.changeText(await screen.findByLabelText('First message'), 'Leave this alone');
  fireEvent.press(screen.getByText('Existing'));
  await screen.findByLabelText('Back to threads');
  expect(screen.queryByLabelText('New linked thread')).toBeNull();
  const service = await stream.bindThreadOpening(true);
  await expect(service.setSource(thread_id)).rejects.toThrow('First message changed');
  await back();
  expect((await screen.findByLabelText('First message')).props.value).toBe('Leave this alone');
  expect(screen.queryByLabelText('Remove link')).toBeNull();
  expect(frames(start)).toHaveLength(0);
});


// A row count alone misses two different bubbles inside one cell. Observe
// every React commit, including the ones inside a single act() or waitFor().
function voiceRowTrace() {
  let watching = false;
  const commits: {keys: string[]; waves: number; words: number}[] = [];
  function observe() {
    if (!watching) return;
    const list = screen.UNSAFE_queryAllByType(FlatList).find(node => node.props.testID === 'transcript-list')?.props;
    const keys: string[] = list?.data.flatMap((row: {isUser: boolean; voice?: unknown; text: string}, index: number) =>
      row.isUser && (row.voice || row.text === 'Voice note') ? [list.keyExtractor(row, index)] : []) ?? [];
    const waves = screen.queryAllByTestId('voice-bubble').length;
    const words = screen.queryAllByText('Voice note').length;
    // Stop and send must finalize the recording before there is a message.
    if (commits.length || keys.length || waves || words) commits.push({keys, waves, words});
  }
  return {
    observe,
    start() { watching = true; },
    verify() {
      watching = false;
      if (process.env.SHOW_VOICE_ROW_FRAMES === '1') console.info('Voice row commits', JSON.stringify(commits));
      expect(commits[0]).toMatchObject({waves:1, words:0});
      expect(commits.at(-1)).toMatchObject({waves:0, words:1});
      const firstWords = commits.findIndex(frame => frame.words > 0);
      const keys = commits[0].keys;
      expect(keys).toHaveLength(1);
      expect(commits).toEqual(commits.map((_, index) => index < firstWords
        ? {keys, waves:1, words:0} : {keys, waves:0, words:1}));
    },
  };
}

describe('thread media on the shared composer', () => {
  beforeEach(() => {
    list = {...wire.list, start_protocol:'composite_v2', media_protocol:'thread_media_v1'};
    show = {...capable, media_protocol:'thread_media_v1'};
    mockUpload.mockReset().mockResolvedValue([mockImage]);
  });

  async function editor(first: boolean, control = "composer-plus-button", entry: 'link' | 'list' = 'link', observe?: () => void) {
    if (control === 'composer-mic-button') {
      mockRealVoice = true;
      const { setVoiceLifecycle, voiceDelivery, resetVoicePresentationForTests } = voiceServices();
      resetVoicePresentationForTests();
      setVoiceLifecycle({ foreground: true, unlocked: true });
      await act(async () => {
        socket.message({ type: 'snapshot', sessions: [assistantVoiceOrigin()], events: [] });
        await voiceDelivery.initialize();
      });
    }
    if (first) await seedOpening();
    if (mockRealVoice) {
      const Overlay = require('../src/components/voice/VoiceRecordingOverlay').default;
      mockRouteParams = !first && entry === 'link' ? { threadId: thread_id } : {};
      const content = <>{!first && entry === 'link' ? <ThreadRoute /> : <ThreadsScreen />}<Overlay /></>;
      render(observe ? <React.Profiler id="voice" onRender={observe}>{content}</React.Profiler> : content);
    } else render(<ThreadsScreen initialThreadId={first || entry === 'list' ? undefined : thread_id} />);
    if (!first && entry === 'list') fireEvent.press(await screen.findByLabelText('Open Existing'));
    if (first) fireEvent.changeText(await screen.findByTestId('composer-input'), '');
    await screen.findByTestId('composer-mic-button');
    await waitFor(() => expect(screen.getByTestId(control).props.accessibilityState.disabled).toBe(false));
  }
  async function leaveVoiceThread(entry: 'link' | 'list') {
    if (entry === 'list') return back();
    const goBack = require('expo-router').router.back;
    goBack.mockClear();
    fireEvent.press(screen.getByTestId('thread-detail-back'));
    expect(goBack).toHaveBeenCalledTimes(1);
    const Overlay = require('../src/components/voice/VoiceRecordingOverlay').default;
    screen.rerender(<><ThreadsScreen /><Overlay /></>);
  }
  async function stagePhoto() {
    fireEvent.press(screen.getByTestId('composer-plus-button'));
    fireEvent.press(await screen.findByTestId('composer-photo-button'));
    await screen.findByTestId('composer-attachment-thumb-0');
  }
  async function photo() {
    await stagePhoto();
    fireEvent.press(screen.getByTestId('composer-send-button'));
  }
  test.each(['link','list'] as const)('integration covering Status preserves global voice controls during active capture (%s)', async entry => {
    mockJourney = true;
    const row = wire.timeline.entries[1];
    const key = [row.happened_at, row.subject_id, row.subject_kind, row.subject_stream];
    const statusWire = require('./fixtures/thread-status/status-current.json');
    statusResponse = { ...statusWire, current: { ...statusWire.current, objective: { ...statusWire.current.objective,
      source: { happened_at: row.happened_at, subject_id: row.subject_id, subject_kind: row.subject_kind, subject_stream: row.subject_stream } } } };
    timelineReply = frame => frame.anchor_key ? { ...wire.timeline, entries: [row], next_key: key } : timeline;
    await editor(false, 'composer-mic-button', entry);
    const transcript = screen.getByTestId('transcript-list');
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    await screen.findByTestId('voice-record-ring-0');
    expect(screen.getByLabelText('Stop and send')).toBeTruthy();
    expect(screen.getByLabelText('Discard recording')).toBeTruthy();
    fireEvent.press(screen.getByTestId('thread-status-chip'));
    await screen.findByLabelText('Objective source');
    // Covering sheets retain the process-owned capture and its visible controls.
    const controls = () => {
      expect(voiceServices().voiceRecorder.snapshot().status).toBe('recording');
      expect(screen.getByLabelText('Stop and send')).toBeTruthy();
      expect(screen.getByLabelText('Discard recording')).toBeTruthy();
    };
    controls();
    fireEvent.press(screen.getByLabelText('Decisions'));
    controls();
    fireEvent.press(screen.getByLabelText('All events'));
    fireEvent.press(await screen.findByLabelText('Objective source'));
    expect(await screen.findByTestId('thread-status-source-reader')).toBeTruthy();
    controls();
    fireEvent.press(screen.getByLabelText('Back to Status'));
    controls();
    fireEvent.press(screen.getByTestId('thread-status-chip'));
    expect(screen.getByTestId('transcript-list')).toBe(transcript);
    controls();
  });
  test.each(['link','list'] as const)('integration covering Status exposes active send progress and View (%s)', async entry => {
    holdVoiceUpload = true;
    await editor(false,'composer-mic-button',entry);
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    fireEvent.press(await screen.findByLabelText('Stop and send'));
    await waitFor(() => expect(frames('upload_blob_init')).toHaveLength(1));
    expect(screen.getByTestId('voice-send-sending')).toHaveTextContent('Uploading');
    fireEvent.press(screen.getByTestId('thread-status-chip'));
    await screen.findByText('No status yet');
    expect(screen.queryByTestId('voice-send-sending')).toBeNull();
    expect(voiceServices().voiceDelivery.snapshot().takes[0].status).toBe('uploading');
    expect(screen.getByLabelText('View voice message')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Decisions'));
    fireEvent.press(screen.getByLabelText('View voice message'));
    expect(require('expo-router').useRouter().push).toHaveBeenLastCalledWith({ pathname: '/pentacle/thread/[threadId]', params: { threadId: thread_id } });
    fireEvent.press(screen.getByTestId('thread-status-chip'));
    expect(screen.getByTestId('voice-send-sending')).toHaveTextContent('Uploading');
  });

  test('integration exact older voice source remains read-only while its delivery acknowledgement is missing', async () => {
    receipt = undefined;
    mockJourney = true;
    await editor(false, 'composer-mic-button');
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    fireEvent.press(await screen.findByLabelText('Stop and send'));
    await waitFor(() => expect(frames(append)).toHaveLength(1));
    const submitted = frames(append)[0];
    const { voiceDelivery } = voiceServices();
    expect(voiceDelivery.snapshot().takes).toHaveLength(1);
    // Daemon persisted the exact message before its lost ack and later gave a
    // status source to the older saved message. Latest page is newer than it.
    const echo = { ...wire.timeline.entries[1], subject_id: submitted.request_id,
      request_id: submitted.request_id, text:'Voice note', opening_words:'Voice note', voice:{duration_s:2.5} };
    const newer = { ...wire.timeline.entries[0], happened_at: '2026-12-22T16:30:00Z', written_at:'2026-12-22T16:30:00Z' };
    const key = [echo.happened_at, echo.subject_id, echo.subject_kind, echo.subject_stream];
    timeline = {...wire.timeline, entries:[newer], next_key:[newer.happened_at, newer.subject_id, newer.subject_kind, newer.subject_stream]};
    const statusWire = require('./fixtures/thread-status/status-current.json');
    const objective = {...statusWire.current.objective, source:{subject_id:echo.subject_id, subject_kind:echo.subject_kind, subject_stream:echo.subject_stream, happened_at:echo.happened_at}};
    statusResponse = {...statusWire, current:{...statusWire.current, objective}};
    timelineReply = frame => frame.anchor_key ? {...wire.timeline, entries:[echo], next_key:key} : timeline;
    fireEvent.press(screen.getByTestId('thread-status-chip'));
    // Move the presentation clock without expiring the synthetic socket.
    jest.setSystemTime(Date.now() + 131_000);
    fireEvent.press(await screen.findByLabelText('Objective source'));
    expect(await screen.findByText('Voice note')).toBeTruthy();
    const reader = screen.getByTestId('thread-status-source-reader');
    expect(reader).toBeTruthy();
    expect(frames('thread_ledger.timeline').filter(frame => frame.anchor_key).map(frame => frame.anchor_key)).toEqual([key]);
    expect(screen.queryByTestId('composer-input')).toBeNull();
    // The exact read-only ledger source may show the saved voice caption, but
    // cannot expose the live local take's mutable send controls.
    expect(voiceDelivery.snapshot().takes).toHaveLength(1);
    expect(screen.getByTestId('thread-status-source-reader')).toBeTruthy();
    expect(screen.getByTestId('voice-message-caption')).toBeTruthy();
    expect(screen.queryByTestId('voice-send-retry')).toBeNull();
    expect(screen.queryByTestId('voice-send-discard')).toBeNull();
    fireEvent.press(screen.getByLabelText('Back to Status'));
    expect(screen.getByText(objective.text)).toBeTruthy();
    fireEvent.press(screen.getByTestId('thread-status-chip'));
    expect(screen.getByTestId('voice-send-retry')).toBeTruthy();
    expect(screen.getByTestId('voice-send-discard')).toBeTruthy();
    expect(frames(append)).toHaveLength(1);
  });

  test('the open chat has no linked opening action', async () => {
    await editor(false);
    expect(screen.queryByLabelText('New linked thread')).toBeNull();
  });

  test('two accepted inputs stay in the transcript without a Sent list', async () => {
    await editor(false);
    for (const text of ['First message', 'Second message']) {
      fireEvent.changeText(screen.getByTestId('composer-input'), text);
      fireEvent.press(screen.getByTestId('composer-send-button'));
      await waitFor(() => expect(mockStore.snapshot().threadIntents.at(-1)).toMatchObject({state:'saved', intent:{input:text}}));
    }
    expect(frames(append)).toHaveLength(2);
    expect(screen.getAllByTestId('user-send-sent')).toHaveLength(2);
    expect(screen.getAllByText('First message')).toHaveLength(1);
    expect(screen.getAllByText('Second message')).toHaveLength(1);
  });

  test.each([false,true])('recording uses the anchored chat bar in the composer slot (opening %s)', async first => {
    await editor(first, 'composer-mic-button');
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    await screen.findByTestId('voice-record-ring-0');
    expect(screen.getByTestId('global-voice-bar').props.accessibilityLabel).toBe('Voice recording in chat');
    expect(screen.getByTestId('composer-draft-layout', {includeHiddenElements:true}).props.pointerEvents).toBe('none');
    expect(screen.queryByTestId('composer-input')).toBeNull();
    expect(screen.getByLabelText('Stop and send')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Discard recording'));
    await screen.findByTestId('composer-input');
    expect(screen.queryByTestId('global-voice-bar')).toBeNull();
    expect(frames(first ? start : append)).toHaveLength(0);
  });

  test.each(['online','offline'])('words typed while a photo is made ready stay with it (%s)', async mode => {
    let ready!:()=>void;
    const wait=new Promise<void>(resolve=>{ready=resolve;});
    const prepare=jest.spyOn(require('../src/services/imageCapture'),'compressForUpload').mockImplementation(async()=>{await wait;
      return {uri:'file:///example.jpg',fileName:'example.jpg',bytes:123,mimeType:'image/jpeg',width:10,height:10};});
    try {
      show={...capable,media_protocol:'thread_media_v1'};
      await editor(false,'composer-plus-button','list');
      fireEvent.press(screen.getByTestId('composer-plus-button'));
      fireEvent.press(await screen.findByTestId('composer-photo-button'));
      await waitFor(()=>expect(prepare).toHaveBeenCalled());
      fireEvent.changeText(screen.getByTestId('composer-input'),'typed meanwhile');
      await waitFor(()=>expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('typed meanwhile'));
      expect(screen.getByTestId('composer-send-button').props.accessibilityState?.disabled).toBe(true);
      if (mode==='offline') await act(async()=>{socket.close(); await jest.advanceTimersByTimeAsync(5000);});
      await act(async()=>{ready();await wait;});
      await waitFor(()=>expect(screen.getByTestId('composer-attachment-remove-0')).toBeTruthy());
      expect(screen.getByTestId('composer-input').props.value).toBe('typed meanwhile');
      if (mode==='offline') {
        fireEvent.press(screen.getByTestId('composer-send-button'));
        await act(async()=>{await jest.advanceTimersByTimeAsync(50); welcome(); await jest.advanceTimersByTimeAsync(2000);});
        expect(frames(append)).toHaveLength(0);
        await waitFor(()=>expect(screen.getByTestId('composer-attachment-remove-0')).toBeTruthy());
      }
    } finally {ready(); prepare.mockRestore();}
  });


  // The library waits for its own export as well. Its files are not ours.
  test.each(['unchanged','typing','new agent','renewal','denied typing','denied new agent','other account','discard',
    'library typing','library renewal','library new agent','offline typing','library offline typing','reopened typing','library reopened typing',
    'no target','no answer','library no target'])('a video that takes a while is never dropped without a word: %s', async action=>{
    const offline=action.includes('offline'), reopened=action.includes('reopened');
    const library=action.startsWith('library'), replaced=action.endsWith('new agent'), typed=action.endsWith('typing'), renewed=action.endsWith('renewal');
    const uri='file:///cache/recording-example.mp4', source='file:///picker/camera.mov';
    const denied=action.startsWith('denied');
    const calls:string[]=[];
    const back:(()=>void)[]=[];
    // A stand-in of this file gets its own behaviour back, restoring would leave it empty.
    const swap=(where:Record<string,unknown>,name:string,fn:(...args:string[])=>unknown)=>{
      const own=jest.isMockFunction(where[name]) && (where[name] as jest.Mock).getMockImplementation();
      const spy=jest.spyOn(where as Record<string,()=>unknown>,name).mockImplementation(fn);
      back.push(()=>{ if (own) spy.mockImplementation(own); else spy.mockRestore(); });
    };
    let done!:()=>void;
    const pending=new Promise<void>(resolve=>{done=resolve;});
    const alert=jest.spyOn(Alert,'alert').mockImplementation(()=>{});
    swap(require('expo-image-picker'),'launchCameraAsync',async()=>({assets:[{uri:source,type:'video',mimeType:'video/quicktime',fileName:null,duration:12300}]}));
    swap(require('expo-image-picker'),'launchImageLibraryAsync',(async()=>{calls.push('convert '+source);await pending;return {assets:[{uri:source,type:'video',mimeType:'video/quicktime',fileName:'clip.mov',duration:12300}]};}));
    const choose=jest.spyOn(require('../src/services/imageCapture'),'pickImagesFromLibrary').mockImplementation(jest.requireActual('../src/services/imageCapture').pickImagesFromLibrary);
    swap(require('expo-image-picker'),'requestMediaLibraryPermissionsAsync',async()=>({granted:true}));
    swap(require('expo-image-picker'),'requestCameraPermissionsAsync',async()=>({granted:true}));
    swap(require('expo-media-library'),'requestPermissionsAsync',async()=>({granted:!denied}));
    swap(require('expo-media-library'),'saveToLibraryAsync',(async (s)=>{calls.push('saved '+s);}));
    const exporter=jest.spyOn(require('../modules/pentacle-video-export'),'videoExportModule').mockReturnValue({convert:async(s:string)=>{calls.push('convert '+s);await pending;return {uri,width:1080,height:1920};}});
    swap(require('expo-file-system/legacy'),'getInfoAsync',async()=>({exists:true,isDirectory:false,size:123}));
    swap(require('expo-file-system/legacy'),'deleteAsync',(async (s)=>{calls.push('delete '+s);}));
    const tracks=jest.spyOn(require('../src/services/videoTracks'),'checkVideoTracks').mockResolvedValue(undefined);
    const validation=jest.spyOn(require('../src/services/operatorVideoSend'),'recordingStays');
    try {
      show={...capable,media_protocol:'thread_media_v1',operator_video_target:'assigned'};
      await act(async()=>socket.message({type:'snapshot',sessions:[assistantVoiceOrigin()],events:[],capabilities:{operator_videos_v1:true}}));
      await editor(false,'composer-plus-button','list');
      fireEvent.press(screen.getByTestId('composer-plus-button'));
      fireEvent.press(await screen.findByTestId(library ? 'composer-photo-button' : 'composer-camera-button'));
      await waitFor(()=>expect(calls).toContain('convert '+source));
      expect(calls).toEqual(denied || library?['convert '+source]:['saved '+source,'convert '+source]);
      const words='type while the exporter runs';
      if (typed) {
        fireEvent.changeText(screen.getByTestId('composer-input'),words);
        await waitFor(()=>expect(mockStore.snapshot().threadDrafts[thread_id]).toBe(words));
      }
      const sendButton=()=>screen.getByTestId('composer-send-button');
      const connected=async()=>{
        await act(async()=>{await jest.advanceTimersByTimeAsync(5000); welcome();
          socket.message({type:'snapshot',sessions:[assistantVoiceOrigin()],events:[],capabilities:{operator_videos_v1:true}}); await jest.advanceTimersByTimeAsync(2000);});
        await waitFor(()=>expect(screen.getByTestId('composer-input')).toBeTruthy());
      };
      if (reopened) {
        // Another view of the same draft still waits for what the first one began.
        fireEvent.press(screen.getByTestId('thread-detail-back'));
        fireEvent.press(await screen.findByTestId('thread-list-row-'+thread_id));
        await waitFor(()=>expect(screen.getByTestId('composer-input').props.value).toBe(words));
        expect(sendButton().props.accessibilityState?.disabled).toBe(true);
      }
      if (offline) {
        storage.files.set(library ? source : uri,'x'.repeat(123));
        await act(async()=>{socket.close(); await jest.advanceTimersByTimeAsync(10);});
      }
      if (action.endsWith('no target')) show={...show,operator_video_target:undefined};
      if (action==='no answer') showReply=()=>({type:'thread_ledger.thread.show.error',error_code:'service_unavailable'});
      if (replaced) show={...show,operator_video_target:'elsewhere'};
      const looks=frames('thread_ledger.thread.show').length;
      if (action==='other account') await act(async()=>{stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002'));});
      if (renewed) {
        await act(async()=>{socket.close(); await jest.advanceTimersByTimeAsync(5000);});
        await act(async()=>{welcome(); socket.message({type:'snapshot',sessions:[assistantVoiceOrigin()],events:[],capabilities:{operator_videos_v1:true}});});
        await waitFor(()=>expect(screen.getByTestId('composer-input')).toBeTruthy());
      }
      await act(async()=>{done();await pending;});
      await waitFor(()=>expect(validation).toHaveBeenCalled());
      expect(validation.mock.results[0].value).toBe(action!=='other account');
      // Nobody is asked now. Who leads the thread matters when the video is sent.
      if(action==='unchanged') expect(frames('thread_ledger.thread.show')).toHaveLength(looks);
      await act(async()=> {await jest.advanceTimersByTimeAsync(100);});
      if(typed) expect(screen.getByTestId('composer-input').props.value).toBe(words);
      expect(alert.mock.calls.map(call=>call[0])).toEqual([...(denied ? ['Recording not saved'] : []),
        ...(action==='other account' ? ['Account or connection changed. Start recording again.'] : [])]);
      const gone=calls.filter(call=>call.startsWith('delete'));
      // Photos has the recording: both files go when another account came. What is attached keeps the one file it needs.
      if(library) expect(gone).toEqual([]);
      else expect(gone).toEqual(['delete '+source, ...(action==='other account' ? ['delete '+uri] : [])]);
      expect(frames('chat_video.begin')).toHaveLength(0);
      expect(!!screen.queryByTestId('composer-attachment-remove-0')).toBe(action!=='other account');
      if(action==='discard'){
        fireEvent.press(screen.getByTestId('composer-attachment-remove-0'));
        await act(async()=>{await jest.advanceTimersByTimeAsync(50);});
        expect(screen.queryByTestId('composer-attachment-remove-0')).toBeNull();
        expect(calls).toContain('delete '+uri);
      }
      if(offline){
        // One tap holds words and video together, and after the return one tap sends both to the recipient.
        expect(sendButton().props.accessibilityState?.disabled).toBe(true);
        fireEvent.press(sendButton());
        await connected();
        const held={texts:mockStore.snapshot().threadIntents.map((e:{intent:{input:string}})=>e.intent.input),sent:frames(append).length,video:!!screen.queryByTestId('composer-attachment-remove-0'),words:screen.getByTestId('composer-input').props.value};
        expect(held).toEqual({texts:[],sent:0,video:true,words});
        await waitFor(()=>expect(sendButton().props.accessibilityState?.disabled).toBe(false));
        fireEvent.press(sendButton());
        await waitFor(()=>expect(mockStore.snapshot().entries.find((e:{kind:string})=>e.kind==='video')).toMatchObject({caption:words,target:{kind:'thread',assignment:'assigned'}}));
        expect(frames(append)).toHaveLength(0);
      }
    } finally {done(); for(const put of back.reverse()) put(); for(const spy of [choose,exporter,tracks,validation,alert])spy.mockRestore();}
  });
  test.each(['leave','restart','edit','retry','return','last edit','return during edit','handoff','spaces'])('a thread video owns its caption during copy (%s)', async action => {
    const uri='file:///picker/sample.mov', file={name:'sample.mov',bytes:123,durationMs:12300};
    storage.files.set(uri,'x'.repeat(file.bytes));
    const picker=jest.spyOn(require('../src/services/imageCapture'),'pickImagesFromLibrary').mockImplementation(
      async (...args:unknown[])=>[{uri,video:{uri,file,offer:args[1]},fileName:file.name,bytes:file.bytes,mimeType:'video/quicktime'}]);
    const read=jest.spyOn(require('../src/services/documentSend'),'readPieceBase64').mockImplementation(mockPhotoBytes);
    let finish!:()=>void;
    const copying=new Promise<void>(resolve=>{finish=resolve;});
    // Freeze the real durable data as dispatch starts, before echo or local cleanup.
    let interrupted: ReturnType<typeof disk> | undefined;
    const watch=mockStore.subscribe(()=>{
      if (interrupted) return;
      const state=mockStore.snapshot();
      if (action==='handoff' ? !state.threadIntents.some(row=>row.intent.operator_video_target)
        : !state.entries.some(row=>row.kind==='video' && row.dispatched)) return;
      const snapshot=disk();
      for (const [key,value] of storage.files) snapshot.files.set(key,value);
      for (const key of storage.dirs) snapshot.dirs.add(key);
      interrupted=snapshot;
    });
    const copy=storage.io.copy;
    const held=jest.spyOn(storage.io,'copy').mockImplementation(async (a,b)=>{await copying;await copy(a,b);});
    let flush!:()=>void, waiting=false, savedEarly=false;
    const draftWrite=new Promise<void>(resolve=>{flush=resolve;});
    const write=storage.io.write;
    const finalEdit=action==='return during edit'?'Once with a video ':'Final caption';
    const holdEdit=action==='last edit' || action==='return during edit';
    if (holdEdit) storage.io.write=async(path,contents)=>{
      const row=JSON.parse(contents);
      if (row.kind==='thread_draft' && row.text===finalEdit && path.endsWith('/manifest.tmp.json')) {
        waiting=true;
        await draftWrite;
        waiting=false;
      }
      if (row.kind==='video' && waiting && path.endsWith('/manifest.json')) savedEarly=true;
      await write(path,contents);
    };
    if (action==='retry') held.mockImplementationOnce(async()=>{await copying;throw new Error('copy interrupted');});
    try {
      show={...capable,media_protocol:'thread_media_v1',operator_video_target:'assigned'};
      await act(async()=>socket.message({type:'snapshot',sessions:[assistantVoiceOrigin()],events:[],capabilities:{operator_videos_v1:true}}));
      await editor(false,'composer-plus-button','list');
      const text=action==='spaces'?'   ':'  Cafe\u0301 with a video  ';
      fireEvent.changeText(screen.getByTestId('composer-input'),text);
      await waitFor(()=>expect(mockStore.snapshot().threadDrafts[thread_id]).toBe(text));
      fireEvent.press(screen.getByTestId('composer-plus-button'));
      fireEvent.press(await screen.findByTestId('composer-photo-button'));
      await waitFor(()=>expect(picker.mock.calls[0]?.[1]).toBeTruthy());
      await screen.findByTestId('composer-attachment-remove-0');
      if (holdEdit) {
        fireEvent.changeText(screen.getByTestId('composer-input'),finalEdit);
        await waitFor(()=>expect(waiting).toBe(true));
      }
      fireEvent.press(screen.getByTestId('composer-send-button'));
      await waitFor(()=>expect(held).toHaveBeenCalledTimes(1));
      expect((await screen.findByTestId('composer-input')).props.value).toBe(holdEdit?finalEdit:text);
      expect(screen.getByTestId('composer-attachment-remove-0')).toBeTruthy();
      expect(screen.getByText('Sending')).toBeTruthy();
      if (action==='edit') fireEvent.changeText(screen.getByTestId('composer-input'),'Next caption');
      if (action!=='retry') await back();
      if (action==='return' || action==='return during edit') {
        fireEvent.press(await screen.findByLabelText('Open Existing'));
        expect((await screen.findByTestId('composer-input')).props.value).toBe(holdEdit?finalEdit:text);
        if (action==='return') await back();
      }
      const lateEdit = action==='retry' || action==='return during edit'
        ? screen.getByTestId('composer-input').props.onChangeText : undefined;
      await act(async()=>{finish();});
      if (holdEdit) {
        await act(async()=>{await jest.advanceTimersByTimeAsync(300);});
        expect(savedEarly).toBe(false);
        expect(frames(append)).toHaveLength(0);
        await act(async()=>{flush();});
      }
      if (action==='retry') {
        await screen.findByText('Retry');
        expect(frames(append)).toHaveLength(0);
        expect(screen.getByTestId('composer-input').props.value).toBe(text);
        expect(screen.getByTestId('composer-attachment-remove-0')).toBeTruthy();
        fireEvent.press(screen.getByText('Retry'));
      }
      await waitFor(()=>expect(frames(append)).toHaveLength(1));
      expect(frames(append)[0]).toMatchObject({input:holdEdit?finalEdit:text,attachments:[expect.objectContaining({key:movie.key})]});
      const frame=frames(append)[0];
      await act(async()=>socket.message({type:append+'.ok',request_id:frame.request_id,thread_id,state:'saved',dispatch_id:'route'}));
      if (action==='restart' || action==='handoff') {
        expect(interrupted).toBeDefined();
        await cleanupAsync();
        unsubscribe();
        stream.setPentacleAuthToken(null);
        storage=interrupted!;
        installStore(storage.io);
        connect();
        await act(async()=>socket.message({type:'snapshot',sessions:[assistantVoiceOrigin()],events:[],capabilities:{operator_videos_v1:true}}));
        render(<ThreadsScreen initialThreadId={thread_id} />);
        if (action==='handoff') {
          await waitFor(()=>expect(mockStore.snapshot().threadIntents.some(row=>row.intent.requestId===frame.request_id)).toBe(true));
          expect(mockStore.snapshot().entries.some(row=>row.kind==='video' && row.id===frame.request_id)).toBe(false);
          expect(screen.queryByLabelText('Retry sending')).toBeNull();
          return;
        }
        await screen.findByText(file.name);
        expect(screen.getByLabelText('Cancel and delete')).toBeTruthy();
        expect(screen.getByLabelText('Retry sending')).toBeTruthy();
        expect(screen.queryByText('Failed sending')?.props.children).toBeUndefined();
        expect(screen.queryByText('Delivery unconfirmed')).toBeNull();
        expect(screen.getByTestId('composer-input').props.value).toBe('');
        expect(frames(append)).toHaveLength(0);
        return;
      }
      if (action!=='retry' && action!=='return during edit') fireEvent.press(await screen.findByLabelText('Open Existing'));
      await screen.findByTestId('composer-input');
      if (lateEdit) await act(async()=>lateEdit('late native edit'));
      await waitFor(()=>expect(screen.getByTestId('composer-input').props.value).toBe(action==='edit'?'Next caption':''));
      expect(screen.queryByTestId('composer-attachment-remove-0')).toBeNull();
      expect(frames(append)).toHaveLength(1);
    } finally {storage.io.write=write; flush(); watch(); finish(); picker.mockRestore(); read.mockRestore(); held.mockRestore();}
  });

  test.each([false,true])('photo-only submission saves the image on the original request (opening %s)', async first => {
    await editor(first);
    await photo();
    const type = first ? start : append;
    await waitFor(() => expect(frames(type)).toHaveLength(1));
    expect(frames(type)[0]).toMatchObject({input:'',attachments:[mockImage],request_id:expect.any(String)});
    expect(frames(legacy)).toHaveLength(0);
  });
  test.each([false,true])('voice submission saves the transcript and duration (opening %s)', async first => {
    await editor(first, 'composer-mic-button');
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    fireEvent.press(await screen.findByLabelText('Stop and send'));
    const type = first ? start : append;
    await waitFor(() => expect(frames(type)).toHaveLength(1));
    expect(frames(type)[0]).toMatchObject({input:'Voice note',voice:{duration_s:2.5},request_id:expect.any(String)});
    expect(frames(legacy)).toHaveLength(0);
  });

  test('voice row continuity in a thread while the save receipt is withheld', async () => {
    holdVoiceTranscript = true;
    receipt = undefined;
    const trace = voiceRowTrace();
    await editor(false, 'composer-mic-button', 'link', trace.observe);
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    const stop = await screen.findByLabelText('Stop and send');
    trace.start();
    fireEvent.press(stop);
    await screen.findByTestId('voice-bubble');
    await waitFor(() => expect(frames('transcribe_blob')).toHaveLength(1));
    const reply = {type:'transcribe_blob.ok', request_id:frames('transcribe_blob')[0].request_id, text:'Voice note', duration_s:2.5};
    await act(async () => socket.message(reply));
    await waitFor(() => expect(frames(append)).toHaveLength(1));
    await act(async () => socket.message(reply));
    const pending = screen.queryAllByText('Voice note').length;
    expect(screen.getByTestId('voice-send-sending')).toBeTruthy();
    await act(async () => socket.message({type:append + '.ok', thread_id, request_id:frames(append)[0].request_id,
      state:'saved', dispatch_id:'route'}));
    await waitFor(() => expect(screen.queryByTestId('voice-transcription-status')).toBeNull());
    expect(frames(append)).toHaveLength(1);
    expect(frames('send')).toHaveLength(0);
    trace.verify();
    expect(pending).toBe(1);
  });

  test.each(['link', 'list'] as const)('retained voice row survives leaving and reopening the existing thread (%s)', async entry => {
    holdVoiceUpload = true;
    holdVoiceTranscript = true;
    receipt = undefined;
    await editor(false, 'composer-mic-button', entry);
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    fireEvent.press(await screen.findByLabelText('Stop and send'));
    await waitFor(() => expect(frames('upload_blob_init')).toHaveLength(1));
    const { voiceDelivery, voiceTakeRowId } = voiceServices();
    const take = voiceDelivery.snapshot().takes[0];
    expect(take.threadId).toBe(thread_id);
    expect(screen.getByTestId('voice-send-sending')).toHaveTextContent('Uploading');
    expect(screen.getAllByTestId('voice-transcription-status')).toHaveLength(1);
    expect(screen.getByTestId('voice-bubble-duration')).toHaveTextContent('0:02');
    const rowId = voiceTakeRowId(take);
    await leaveVoiceThread(entry);
    const viewVoice = await screen.findByLabelText('View voice message');
    fireEvent.press(viewVoice);
    expect(require('expo-router').useRouter().push).toHaveBeenLastCalledWith({ pathname: '/pentacle/thread/[threadId]', params: { threadId: thread_id } });
    fireEvent.press(await screen.findByLabelText('Open Existing'));
    expect(await screen.findByTestId('voice-send-sending')).toHaveTextContent('Uploading');
    expect(voiceTakeRowId(voiceDelivery.snapshot().takes[0])).toBe(rowId);
    const init = frames('upload_blob_init')[0];
    holdVoiceUpload = false;
    await act(async () => socket.message({ type: 'upload_blob.ok', request_id: init.request_id,
      protocol: 2, upload_id: init.upload_id, next_offset: 0, complete: false }));
    await waitFor(() => expect(frames('transcribe_blob')).toHaveLength(1));
    expect(screen.getByTestId('voice-send-sending')).toHaveTextContent('Sending');
    expect(screen.getAllByTestId('voice-transcription-status')).toHaveLength(1);
    const transcribe = frames('transcribe_blob')[0];
    await act(async () => socket.message({ type: 'transcribe_blob.ok', request_id: transcribe.request_id, text: 'Voice note', duration_s: 2.5 }));
    await waitFor(() => expect(frames(append)).toHaveLength(1));
    const message = frames(append)[0];
    expect(message).toMatchObject({ thread_id, input: 'Voice note', voice: { duration_s: 2.5 } });
    expect(rowId).toBe(`thread-input-${message.request_id}`);
    expect(frames(legacy)).toHaveLength(0);
    expect(socket.sent.filter(frame => ['send', 'send.v2'].includes(String(frame.type)))).toHaveLength(0);
    expect(screen.getAllByTestId('voice-transcription-status')).toHaveLength(1);
    await act(async () => socket.message({ type: append + '.ok', thread_id, request_id: message.request_id, state: 'saved', dispatch_id: 'route' }));
    await waitFor(() => expect(screen.queryByTestId('voice-transcription-status')).toBeNull());
    expect(screen.getAllByText('Voice note')).toHaveLength(1);
    expect(screen.getByTestId(`message-bubble-${rowId}`)).toBeTruthy();
    expect(screen.getByTestId('voice-message-caption')).toBeTruthy();
    expect(voiceDelivery.snapshot().takes).toHaveLength(0);
    lookup = { state: 'answered', dispatch_id: 'route' };
    await act(async () => { jest.advanceTimersByTime(15_000); });
    await waitFor(() => expect(mockStore.snapshot().threadIntents[0].state).toBe('answered'));
    expect(screen.queryByLabelText('Working on 1 message')).toBeNull();
  });

  test('a failed thread upload shows the shared Retry row and resends the same take', async () => {
    failVoiceUpload = true;
    await editor(false, 'composer-mic-button');
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    fireEvent.press(await screen.findByLabelText('Stop and send'));
    await screen.findByTestId('voice-send-failed');
    const { voiceDelivery } = voiceServices();
    const take = voiceDelivery.snapshot().takes[0];
    expect(take.threadId).toBe(thread_id);
    expect(frames(append)).toHaveLength(0);
    failVoiceUpload = false;
    fireEvent.press(screen.getByTestId('voice-send-retry'));
    await waitFor(() => expect(frames(append)).toHaveLength(1));
    expect(frames(append)[0].request_id).toBe(`thread-voice-${take.recordingId}`);
    expect(frames('upload_blob_init').map(frame => frame.upload_id)).toEqual([take.manifest.audio.uploadId, take.manifest.audio.uploadId]);
    await waitFor(() => expect(screen.getAllByText('Voice note')).toHaveLength(1));
  });

  test('changing accounts during existing-thread transcription keeps the old take held and never appends to the new account', async () => {
    holdVoiceTranscript = true;
    await editor(false, 'composer-mic-button');
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    fireEvent.press(await screen.findByLabelText('Stop and send'));
    await waitFor(() => expect(frames('transcribe_blob')).toHaveLength(1));
    const original = socket;
    const read = frames('transcribe_blob')[0];
    const { voiceDelivery } = voiceServices();
    expect(voiceDelivery.snapshot().takes[0].threadId).toBe(thread_id);
    await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002')); });
    await act(async () => { welcome(); original.message({ type: 'transcribe_blob.ok', request_id: read.request_id, text: 'Previous account' }); });
    await waitFor(() => expect(voiceDelivery.snapshot().takes).toHaveLength(0));
    expect(original.sent.filter(frame => frame.type === append)).toHaveLength(0);
    expect(frames(append)).toHaveLength(0);
    expect(mockStore.snapshot().threadIntents).toHaveLength(0);
  });

  test('reopening waits for the local saved voice input before showing the conversation', async () => {
    await editor(false, 'composer-mic-button');
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    fireEvent.press(await screen.findByLabelText('Stop and send'));
    await waitFor(() => expect(screen.getAllByText('Voice note')).toHaveLength(1));
    expect(voiceServices().voiceDelivery.snapshot().takes).toHaveLength(0);
    const saved = mockStore.snapshot().threadIntents[0];
    expect(saved.state).toBe('saved');
    // The append commits the exact timeline row before acknowledging the send.
    const echo = { ...wire.timeline.entries[1], subject_id: saved.intent.requestId,
      request_id: saved.intent.requestId, opening_words: saved.intent.input,
      text: saved.intent.input, voice: saved.intent.voice };
    timeline = { ...wire.timeline, entries: [echo],
      next_key: [echo.happened_at, echo.subject_id, echo.subject_kind, echo.subject_stream] };
    await leaveVoiceThread('link');
    const original = stream.createThreadSendBinding;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const bind = jest.spyOn(stream, 'createThreadSendBinding').mockImplementationOnce(async (...args) => {
      await held;
      return original(...args);
    });
    try {
      fireEvent.press(await screen.findByLabelText('Open Existing'));
      await waitFor(() => expect(bind).toHaveBeenCalled());
      expect(screen.getByLabelText('Opening thread')).toBeTruthy();
      expect(screen.queryByTestId('composer-input')).toBeNull();
      release();
      await waitFor(() => expect(screen.getAllByText('Voice note')).toHaveLength(1));
      expect(screen.queryByLabelText('Opening thread')).toBeNull();
      expect(screen.getByTestId(`message-bubble-thread-input-${saved.intent.requestId}`)).toBeTruthy();
    } finally { release(); bind.mockRestore(); }
  });

  test('a thread voice send with a lost receipt reopens and looks up the exact original request', async () => {
    receipt = undefined;
    await editor(false, 'composer-mic-button');
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    fireEvent.press(await screen.findByLabelText('Stop and send'));
    await waitFor(() => expect(frames(append)).toHaveLength(1));
    const submitted = frames(append)[0];
    const { voiceDelivery } = voiceServices();
    expect(voiceDelivery.snapshot().takes[0].recordingId).toBe(String(submitted.request_id).slice('thread-voice-'.length));
    lookup = { state: 'saved', dispatch_id: 'route' };
    await reopen(false);
    await act(async () => { jest.advanceTimersByTime(2000); });
    await waitFor(() => expect(frames(status).some(frame => frame.original_request_id === submitted.request_id)).toBe(true));
    expect(frames(append)).toHaveLength(0);
    await waitFor(() => expect(screen.getAllByText('Voice note')).toHaveLength(1));
    expect(voiceDelivery.snapshot().takes).toHaveLength(0);
  });

  test('a definite thread refusal waits for explicit Retry and keeps the transcribed request identity', async () => {
    receipt = { type: append + '.error', error_code: 'thread_transition_invalid' };
    await editor(false, 'composer-mic-button');
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    fireEvent.press(await screen.findByLabelText('Stop and send'));
    await screen.findByTestId('voice-send-failed');
    const original = frames(append)[0];
    await act(async () => { jest.advanceTimersByTime(10_000); });
    expect(frames(append)).toEqual([original]);
    receipt = { type: append + '.ok', thread_id, state: 'saved', dispatch_id: 'route' };
    fireEvent.press(screen.getByTestId('voice-send-retry'));
    await waitFor(() => expect(frames(append)).toEqual([original, original]));
    await waitFor(() => expect(screen.getAllByText('Voice note')).toHaveLength(1));
    expect(frames('transcribe_blob')).toHaveLength(1);
  });

  test('a recording that is under way ends before the view of a finished thread closes, and keeps its words', async () => {
    show = {...capable, media_protocol:'thread_media_v1'};
    holdVoiceTranscript = true;
    appendReply = () => ended;
    await editor(false, 'composer-mic-button');
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    fireEvent.press(await screen.findByLabelText('Stop and send'));
    await waitFor(() => expect(frames('transcribe_blob')).toHaveLength(1));
    show = {...finished('rev'), media_protocol:'thread_media_v1'};
    await refresh();
    expect(screen.queryByTestId('composer-input')).toBeTruthy();
    const { router } = require('expo-router');
    router.back.mockClear();
    await act(async () => { socket.message({ type: 'transcribe_blob.ok', request_id: frames('transcribe_blob')[0].request_id, text: 'Voice note', duration_s: 2.5 }); });
    await waitFor(() => expect(voiceServices().voiceDelivery.snapshot().takes[0]).toMatchObject({ status: 'failed', transcription: { transcript: { text: 'Voice note' } } }));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(mainBox()).toBe('');
  });

  async function reopen(first: boolean) {
    await cleanupAsync();
    unsubscribe();
    stream.setPentacleAuthToken(null);
    installStore(storage.io);
    connect();
    render(<ThreadsScreen initialThreadId={first ? undefined : thread_id} />);
  }

  test.each([false, true])('ambiguous photo replay never frees the ID before a late receipt after reopen (opening %s)', async first => {
    receipt = undefined;
    missingStart = true;
    const type = first ? start : append;
    const check = first ? startStatus : status;
    await editor(first);
    await photo();
    await waitFor(() => expect(frames(type)).toHaveLength(1));
    const original = frames(type)[0];
    await reopen(first);
    await waitFor(() => expect(frames(check)).toHaveLength(1));
    expect(frames(type)).toHaveLength(0);
    await act(async () => { jest.advanceTimersByTime(first ? 5000 : 15000); });
    await waitFor(() => expect(frames(type)).toEqual([original]));
    expect(frames(check).map(row => row.original_request_id)).toEqual([original.request_id, original.request_id]);
    await act(async () => {
      socket.message({type: type + '.error', request_id: original.request_id, error_code: 'attachment_fetch_failed'});
    });
    if (!first) {
      const [entry] = mockStore.snapshot().threadIntents;
      expect(entry).toMatchObject({transportStarted: true, intent: {requestId: original.request_id}});
      expect(entry.refusalCode).toBeUndefined();
    }
    expect(screen.queryByText('Resume')).toBeNull();
    expect(screen.queryByText('Draft')).toBeNull();
    expect(screen.queryByLabelText('Remove saved photo')).toBeNull();
    missingStart = false;
    lookup = {state: 'saved', dispatch_id: 'route'};
    await reopen(first);
    await waitFor(() => expect(frames(check)[0]?.original_request_id).toBe(original.request_id));
    if (first) {
      await waitFor(() => expect(screen.queryByText('Sending')).toBeNull());
    } else {
      await waitFor(() => expect(mockStore.snapshot().threadIntents).toMatchObject([
        {state:'saved', intent:{requestId:original.request_id, attachments:[mockImage]}},
      ]));
    }
    expect(frames(type)).toHaveLength(0);
    expect(frames(legacy)).toHaveLength(0);
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });

  test.each([false, true])('initial refusal keeps the photo with its edited draft until removed (opening %s)', async first => {
    receipt = undefined;
    const type = first ? start : append;
    await editor(first);
    await photo();
    await waitFor(() => expect(frames(type)).toHaveLength(1));
    await act(async () => {
      socket.message({type:type + '.error', request_id:frames(type)[0].request_id, error_code:'attachment_fetch_failed'});
    });
    if (first) fireEvent.press(await screen.findByLabelText('Resume'));
    await screen.findByLabelText('Remove saved photo');
    fireEvent.changeText(screen.getByTestId('composer-input'), 'Keep this photo');
    await reopen(first);
    fireEvent.press(await screen.findByLabelText('Remove saved photo'));
    expect(screen.getByTestId('composer-input').props.value).toBe('Keep this photo');
    await reopen(first);
    await waitFor(() => expect(screen.getByTestId('composer-input').props.value).toBe('Keep this photo'));
    expect(screen.queryByLabelText('Remove saved photo')).toBeNull();
    expect(frames(type)).toHaveLength(0);
    expect(frames(legacy)).toHaveLength(0);
  });

  test.each([false, true])('an old server cannot silently send thread media as session text (opening %s)', async first => {
    list = {...wire.list, start_protocol:'composite_v2'};
    show = capable;
    if (first) await seedOpening();
    render(<ThreadsScreen initialThreadId={first ? undefined : thread_id} />);
    if (first) fireEvent.changeText(await screen.findByTestId('composer-input'), '');
    await screen.findByTestId('composer-input');
    for (const control of ['composer-plus-button', 'composer-mic-button']) {
      const button = screen.getByTestId(control);
      expect(button.props.accessibilityState.disabled).toBe(true);
      fireEvent.press(button);
    }
    expect(frames(legacy)).toHaveLength(0);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  test('leaving during upload cannot submit a photo to another conversation', async () => {
    let finish!: (value: unknown) => void;
    mockUpload.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await editor(false);
    await photo();
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
    await back();
    await act(async () => { finish([mockImage]); });
    expect(frames(append)).toHaveLength(0);
    expect(mockStore.snapshot().threadIntents).toHaveLength(0);
    expect(frames(legacy)).toHaveLength(0);
  });

  test('a resumed voice opening submits the same take once and retires the draft', async () => {
    await editor(true, 'composer-mic-button');
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    fireEvent.press(await screen.findByLabelText('Stop and send'));
    await waitFor(() => expect(frames(start)).toHaveLength(1));
    await act(async () => {
      socket.message({type: start + '.error', request_id: frames(start)[0].request_id, error_code: 'thread_media_invalid'});
    });
    fireEvent.press(await screen.findByLabelText('Resume'));
    await waitFor(() => expect(screen.getByTestId('composer-input').props.value).toBe('Voice note'));
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await waitFor(() => expect(frames(start)).toHaveLength(2));
    expect(frames(start)[1]).toMatchObject({input:'Voice note',voice:{duration_s:2.5}});
    expect(screen.getByTestId('composer-input').props.value).toBe('');
    expect(frames('transcribe_blob')).toHaveLength(1);
  });

  test('a photo-only resumed opening cannot be silently linked to a different source', async () => {
    await editor(true);
    await photo();
    await waitFor(() => expect(frames(start)).toHaveLength(1));
    await act(async () => {
      socket.message({type:start + '.error', request_id:frames(start)[0].request_id, error_code:'attachment_fetch_failed'});
    });
    fireEvent.press(await screen.findByLabelText('Resume'));
    await screen.findByLabelText('Remove saved photo');
    fireEvent.press(screen.getByLabelText('Open Existing'));
    await screen.findByLabelText('Back to threads');
    expect(screen.queryByLabelText('New linked thread')).toBeNull();
    await back();
    await screen.findByLabelText('Remove saved photo');
    expect(screen.queryByLabelText('Remove link')).toBeNull();
    expect(frames(start)).toHaveLength(1);
  });

  test.each([['without a chat of its own', false], ['with the chat of its agent', true]])(
    'a chosen photo and its words wait in a finished thread, %s, and stand once in the box when it is opened again', async (_kind, own) => {
      const { setStagedAttachments } = require('../src/services/composerAttachments'), { setDraft } = require('../src/services/composerDrafts');
      const media = {...capable, media_protocol:'thread_media_v1'}, chat = { stream_id: 'hostc:lead', generation: 'one' };
      const renew = async () => {
        await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
        await act(async () => { welcome(); await jest.advanceTimersByTimeAsync(0); });
      };
      show = own ? { ...media, lead: chat, lead_qualifies: true, chat } as any : media;
      render(<ThreadsScreen initialThreadId={thread_id} />);
      if (own) {
        await waitFor(() => expect(screen.queryByTestId('chat-stream') || screen.queryByLabelText('Connecting to agent')).toBeTruthy());
        act(() => {
          setStagedAttachments(threadChatDraftKey(thread_id), [{ uri: 'file:///example.jpg', bytes: 123, mimeType: 'image/jpeg', width: 10, height: 10 }]);
          setDraft(threadChatDraftKey(thread_id), 'Photo caption');
        });
      } else {
        await waitFor(() => expect(screen.getByTestId('composer-plus-button').props.accessibilityState.disabled).toBe(false));
        fireEvent.changeText(screen.getByTestId('composer-input'), 'Photo caption');
        await stagePhoto();
      }
      show = {...finished('rev'), media_protocol:'thread_media_v1'};
      await refresh();
      await listShown();
      await renew();
      show = media;
      await renew();
      await act(async () => { fireEvent.press(await screen.findByLabelText('Open Existing')); });
      await screen.findByTestId('composer-attachment-thumb-0');
      expect(screen.queryAllByTestId('composer-attachment-thumb-1').length).toBe(0);
      await waitFor(() => expect(screen.getByTestId('composer-input').props.value).toBe('Photo caption'));
      expect([mainBox(), mockUpload.mock.calls.length, frames(append).length]).toEqual(['', 0, 0]);
    });

  test('a photo that a finished thread refuses stays with the thread', async () => {
    show = {...capable, media_protocol:'thread_media_v1'};
    appendReply = () => { show = finished('rev'); return ended; };
    render(<ThreadsScreen initialThreadId={thread_id} />);
    await waitFor(() => expect(screen.getByTestId('composer-plus-button').props.accessibilityState.disabled).toBe(false));
    fireEvent.changeText(screen.getByTestId('composer-input'), 'Photo caption');
    await photo();
    await listShown();
    expect(frames(append)).toHaveLength(1);
    expect(mockStore.snapshot().threadIntents[0]).toMatchObject({ refusalCode: 'thread_transition_invalid', intent: { input: 'Photo caption', attachments: [mockImage] } });
    expect(mainBox()).toBe('');
  });

  test('changing accounts during first-message voice transcription drops the result', async () => {
    let finish!: (value: unknown) => void;
    holdVoiceTranscript = true;
    await editor(true, 'composer-mic-button');
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    fireEvent.press(await screen.findByLabelText('Stop and send'));
    await waitFor(() => expect(frames('transcribe_blob')).toHaveLength(1));
    const old = socket, request_id = frames('transcribe_blob')[0].request_id;
    finish = payload => old.message({type: 'transcribe_blob.ok', request_id, ...(payload as object)});
    await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002')); });
    await act(async () => { welcome(); finish({text:'Previous account', duration_s:1}); });
    for (const type of [append, start, legacy]) {
      expect(ThreadSocket.instances.slice(-2).flatMap(s => s.sent).filter(row => row.type === type)).toHaveLength(0);
    }
    expect(mockStore.snapshot().threadIntents).toHaveLength(0);
  });

  test('a held photo keeps one row through admission, another send and the delayed saved echo', async () => {
    let finish!: (value: unknown) => void;
    mockUpload.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    receipt = undefined;
    await editor(false);
    const caption = 'Waiting photo';
    const images = () => screen.UNSAFE_getByType(FlatList).props.data.filter((row: {text:string}) => row.text === caption);
    fireEvent.changeText(screen.getByTestId('composer-input'), caption);
    await photo();
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
    expect(frames(append)).toHaveLength(0);
    expect(images()).toHaveLength(1);
    expect(screen.getByTestId('user-send-sending')).toBeTruthy();
    const {id, threadRequestId: request_id} = images()[0];
    expect(id).toBe('thread-input-' + request_id);
    expect(images()[0].attachments).toEqual([expect.objectContaining({uri: 'file:///example.jpg'})]);
    await act(async () => { finish([mockImage]); });
    await waitFor(() => expect(frames(append)).toMatchObject([{request_id,input:caption,attachments:[mockImage]}]));
    expect(images()).toMatchObject([{id,localIntent:true,attachments:[mockImage]}]);
    expect(screen.getByTestId('composer-input').props.value).toBe('');
    fireEvent.changeText(screen.getByTestId('composer-input'), 'Second message');
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await waitFor(() => expect(frames(append)).toHaveLength(2));
    expect(frames(append)[1].input).toBe('Second message');
    fireEvent.changeText(screen.getByTestId('composer-input'), caption);
    await act(async () => socket.message({type:append+'.ok', request_id, thread_id, dispatch_id:'route', state:'saved'}));
    expect(images()).toMatchObject([{id,localIntent:true}]);
    const echo = {...wire.timeline.entries[1], subject_id:request_id, request_id, opening_words:caption, text:caption, attachments:[mockImage]};
    timeline = {...wire.timeline, entries:[echo], next_key:[echo.happened_at, echo.subject_id, echo.subject_kind, echo.subject_stream]};
    await refresh();
    await waitFor(() => expect(images()).toMatchObject([{id,threadSourcePointer:echo.pointer,attachments:[mockImage]}]));
    expect(images()[0].localIntent).toBeFalsy();
    expect(screen.getByTestId('composer-input').props.value).toBe(caption);
    expect(frames(append)).toHaveLength(2);
  });

  test('a staff change during photo upload keeps the thread and caption, with no seat address', async () => {
    let finish!: (value: unknown) => void;
    mockUpload.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await editor(false);
    const caption = '  Caption  ';
    fireEvent.changeText(screen.getByTestId('composer-input'), caption);
    await photo();
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
    show = {...show, lead_qualifies:true, append_target:wire.show.append_target};
    await refresh();
    await act(async () => { finish([mockImage]); });
    await waitFor(() => expect(frames(append)).toEqual([{
      type:append, thread_id, request_id:expect.any(String), input:caption, attachments:[mockImage],
    }]));
    expect(frames(legacy)).toHaveLength(0);
  });

  test.each([false, true])('QA probe: submit a photo with a whitespace-only draft (opening %s)', async first => {
    await editor(first);
    fireEvent.changeText(screen.getByTestId('composer-input'), '   ');
    await photo();
    expect(mockUpload).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(frames(first ? start : append)).toEqual([
      expect.objectContaining({input: '', attachments: [mockImage]}),
    ]));
  });

  test('QA probe: Back and reentry preserve a staged photo on its original thread', async () => {
    await editor(false);
    fireEvent.press(screen.getByTestId('composer-plus-button'));
    fireEvent.press(await screen.findByTestId('composer-photo-button'));
    await screen.findByTestId('composer-attachment-thumb-0');
    await back();
    fireEvent.press(await screen.findByLabelText('Open Existing'));
    await screen.findByTestId('composer-input');
    expect(frames(append)).toHaveLength(0);
    expect(screen.queryByTestId('composer-attachment-thumb-0')).not.toBeNull();
  });

  test('QA probe: opening retains a staged photo after visiting an existing thread', async () => {
    await editor(true);
    fireEvent.press(screen.getByTestId('composer-plus-button'));
    fireEvent.press(await screen.findByTestId('composer-photo-button'));
    await screen.findByTestId('composer-attachment-thumb-0');
    fireEvent.press(await screen.findByLabelText('Open Existing'));
    await screen.findByTestId('composer-input');
    expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
    await back();

    await screen.findByTestId('composer-input');
    expect(frames(start)).toHaveLength(0);
    expect(screen.queryByTestId('composer-attachment-thumb-0')).not.toBeNull();
  });

  test('a staged reply photo stays with its thread and can be removed after returning', async () => {
    const second = 'thr-' + 'b'.repeat(32);
    const originalShow = show;
    list = {...list, threads: [list.threads[0], {...list.threads[0], title: 'Other', thread_id: second, canonical_thread_id: second}]};
    await editor(false);
    await stagePhoto();
    await back();
    show = {...show, title: 'Other', thread_id: second, canonical_thread_id: second};
    timeline = {...timeline, thread_id: second};
    fireEvent.press(await screen.findByLabelText('Open Other'));
    await screen.findByTestId('composer-input');
    expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();

    await back();
    show = originalShow;
    timeline = {...timeline, thread_id};
    fireEvent.press(await screen.findByLabelText('Open Existing'));
    const remove = await screen.findByTestId('composer-attachment-remove-0');
    await waitFor(() => expect(screen.getByTestId('composer-plus-button').props.accessibilityState.disabled).toBe(false));
    fireEvent.press(remove);
    await back();
    fireEvent.press(await screen.findByLabelText('Open Existing'));
    await screen.findByTestId('composer-input');
    expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(frames(append)).toHaveLength(0);
  });

  test('an unlinked staged photo is invisible in a linked opening and returns on unlink', async () => {
    await editor(true);
    await stagePhoto();
    const existing = await screen.findByLabelText('Open Existing');
    await act(async () => { fireEvent.press(existing); });
    await restoreLinkedOpening();
    const unlink = await screen.findByLabelText('Remove link');
    await screen.findByTestId('composer-input');
    expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
    fireEvent.press(unlink);
    expect((await screen.findByTestId('composer-attachment-thumb-0')).props.source.uri).toBe('file:///example.jpg');
    expect(mockUpload).not.toHaveBeenCalled();
    expect(frames(start)).toHaveLength(0);
  });

  test.each([false, true])('staged photos stay with the original account (opening %s)', async first => {
    await editor(first);
    await stagePhoto();
    const otherAccount = '123e4567-e89b-12d3-a456-426614174002';
    await act(async () => { stream.setPentacleAuthToken(credential(otherAccount)); });
    await act(async () => { welcome(); });
    if (first) await screen.findByText('Threads');
    else await screen.findByTestId('composer-input');
    expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();

    await act(async () => { stream.setPentacleAuthToken(credential(id)); });
    await act(async () => { welcome(); });
    expect((await screen.findByTestId('composer-attachment-thumb-0')).props.source.uri).toBe('file:///example.jpg');
    expect(mockUpload).not.toHaveBeenCalled();
    expect(frames(first ? start : append)).toHaveLength(0);
  });

  test('durable admission retires the captured selection and preserves its replacement after reentry', async () => {
    const write = storage.io.write;
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    let waiting = false;
    storage.io.write = async (path, contents) => {
      if (!waiting && JSON.parse(contents).kind === 'thread_intent') {
        waiting = true;
        await barrier;
      }
      await write(path, contents);
    };
    await editor(false);
    fireEvent.changeText(screen.getByTestId('composer-input'), '   ');
    await photo();
    await waitFor(() => expect(waiting).toBe(true));
    await back();
    fireEvent.press(await screen.findByLabelText('Open Existing'));
    await waitFor(() => expect(screen.getByTestId('composer-input').props.value).toBe('   '));
    fireEvent.press(screen.getByTestId('composer-attachment-remove-0'));
    await stagePhoto();
    fireEvent.changeText(screen.getByTestId('composer-input'), 'New caption');
    await act(async () => { release(); });
    await waitFor(() => expect(mockStore.snapshot().threadIntents[0]?.intent).toMatchObject({input:'', attachments:[mockImage]}));
    expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
    expect(screen.getByTestId('composer-input').props.value).toBe('New caption');
    expect(frames(append)).toHaveLength(0);
  });

  test('a queued whitespace-only opening cannot claim identical text from a newer edit', async () => {
    await editor(true);
    const write = storage.io.write;
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    let waiting = false;
    storage.io.write = async (path, contents) => {
      if (!waiting && JSON.parse(contents).opening?.draft === '   ') {
        waiting = true;
        await barrier;
      }
      await write(path, contents);
    };
    const input = () => screen.getByTestId('composer-input');
    fireEvent.changeText(input(), '   ');
    await waitFor(() => expect(waiting).toBe(true));
    await stagePhoto();
    const nativeEdit = input().props.onChangeText;
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await waitFor(() => expect(screen.getByText('Sending')).toBeTruthy());
    await act(async () => {
      nativeEdit('Newer edit');
      nativeEdit('   ');
      release();
    });
    await screen.findByText('Could not access the saved draft.');
    expect(input().props.value).toBe('   ');
    expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
    expect(frames(start)).toHaveLength(0);

    fireEvent.press(screen.getByTestId('composer-send-button'));
    await waitFor(() => expect(frames(start)).toEqual([
      expect.objectContaining({input:'', attachments:[mockImage]}),
    ]));
    expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
  });

  test('a meaningful opening caption retains its original spacing', async () => {
    await editor(true);
    fireEvent.changeText(screen.getByTestId('composer-input'), '  Original caption  ');
    await photo();
    await waitFor(() => expect(frames(start)).toEqual([
      expect.objectContaining({input: '  Original caption  ', attachments: [mockImage]}),
    ]));
    expect(screen.getByTestId('composer-input').props.value).toBe('');
    expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
  });

  test.each([
    {first: false, retype: false}, {first: true, retype: false},
    {first: false, retype: true}, {first: true, retype: true},
  ])('an edit before photo upload completes wins (opening $first, retype $retype)', async ({first, retype}) => {
    let finish!: (value: unknown) => void;
    mockUpload.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await editor(first);
    const getInput = () => screen.getByTestId('composer-input');
    fireEvent.changeText(getInput(), '   ');
    await stagePhoto();
    const nativeEdit = getInput().props.onChangeText;
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
    // The native callback has arrived but React has not rendered the new text.
    await act(async () => {
      nativeEdit('Replacement while uploading');
      if (retype) nativeEdit('   ');
      finish([mockImage]);
    });
    const expected = retype ? '   ' : 'Replacement while uploading';
    const opening = mockStore.get('thread-opening-v2');
    const draft = opening?.kind === 'thread_opening' ? opening.opening : undefined;
    expect({
      text: getInput().props.value,
      photo: !!screen.queryByTestId('composer-attachment-thumb-0'),
      stored: first ? draft?.draft : mockStore.snapshot().threadDrafts[thread_id],
      pending: draft?.pending,
      intents: mockStore.snapshot().threadIntents,
      sends: [...frames(start), ...frames(append), ...frames(legacy)],
    }).toEqual({ text: expected, photo: true, stored: expected, pending: undefined, intents: [], sends: [] });
  });
});

describe('open_attention browsing', () => {
  const browse = 'thread_ledger.thread.list';
  const detail = 'thread_ledger.thread.show';
  const history = 'thread_ledger.timeline';
  const filtered = (threads: typeof list.threads = []) => ({ ...wire.list, threads: threads.map((row: ThreadOverview) => row === wire.list.threads[1] ? { ...row, canonical_thread_id: row.thread_id, merged_into: null } : row), view: 'open_attention' });
  function noWrites() {
    for (const verb of [append, legacy, start, spawn, 'send']) expect(frames(verb)).toHaveLength(0);
  }

  test('requests contextual browsing without state and respects server attention and legacy rows', async () => {
    list = filtered([{ ...wire.list.threads[0], state: 'parked' }]);
    render(<ThreadsScreen />);
    expect(await screen.findByLabelText('Open Existing')).toBeTruthy();
    expect(frames(browse)).toHaveLength(1);
    expect(frames(browse)[0]).toMatchObject({ include_context: true, overview: true, view: 'open_attention' });
    expect(frames(browse)[0]).not.toHaveProperty('state');
    list = wire.list;
    await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
    await act(async () => welcome());
    expect(await screen.findByLabelText('Open Prior')).toBeTruthy();
    expect(frames(detail)).toHaveLength(0);
    noWrites();
  });

  test('cold parked link reads the omitted thread, Back restores only filtered rows', async () => {
    list = filtered(wire.list.threads.slice(1));
    show = deferred;
    await open();
    expect(frames(detail).map(frame => frame.thread_id)).toEqual([thread_id]);
    expect(historyFrames().map(frame => frame.thread)).toEqual([thread_id]);
    await back();
    expect(screen.queryByLabelText('Open Existing')).toBeNull();
    expect(screen.getByLabelText('Open Prior')).toBeTruthy();
    noWrites();
  });

  test('an explicit selection and its saved draft survive a filtered reconnect', async () => {
    list = filtered(wire.list.threads);
    render(<ThreadsScreen />);
    fireEvent.press(await screen.findByLabelText('Open Existing'));
    await waitFor(() => expect(composer().props.editable).toBe(true));
    fireEvent.changeText(composer(), 'Keep my draft');
    await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Keep my draft'));
    expect(frames(detail)).toHaveLength(1);
    list = filtered();
    await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
    await act(async () => welcome());
    await waitFor(() => expect(composer().props.value).toBe('Keep my draft'));
    expect(frames(detail).map(frame => frame.thread_id)).toEqual([thread_id]);
    expect(historyFrames().map(frame => frame.thread)).toEqual([thread_id]);
    noWrites();
    await back();
    expect(screen.queryByLabelText('Open Existing')).toBeNull();
  });

  test.each(['revoked', 'merged', 'wrong ID', 'wrong canonical', 'wrong timeline'])('drops the active reader when %s', async reason => {
    list = filtered(wire.list.threads);
    await open();
    fireEvent.changeText(composer(), 'Saved privately');
    await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Saved privately'));
    const other = wire.list.threads[1].thread_id;
    if (reason === 'wrong timeline') timeline = { ...timeline, thread_id: other };
    else if (reason === 'revoked') show = { ...capable, state: 'unregistered' };
    else if (reason === 'wrong ID') show = { ...capable, thread_id: other };
    else show = { ...capable, canonical_thread_id: other, merged_into: reason === 'merged' ? other : null };
    await act(async () => { await jest.advanceTimersByTimeAsync(reason === 'wrong timeline' ? 60_000 : 15000); });
    expect(screen.getByText('Thread unavailable')).toBeTruthy();
    expect(screen.queryByLabelText('Send message')).toBeNull();
    expect(screen.queryByDisplayValue('Saved privately')).toBeNull();
    expect(screen.queryByText('Existing')).toBeNull();
    expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Saved privately');
    expect(historyFrames()).toHaveLength(reason === 'wrong timeline' ? 2 : 1);
    noWrites();
  });

  test('an omitted pending input reconciles by its original ID without another append', async () => {
    list = filtered(wire.list.threads);
    receipt = undefined;
    await open();
    send('Pending on this device');
    await waitFor(() => expect(frames(append)).toHaveLength(1));
    const { request_id } = frames(append)[0];
    list = filtered();
    lookup = { state: 'saved', dispatch_id: 'route' };
    await restart();
    await waitFor(() => expect(screen.getByTestId('working-indicator-timer')).toBeTruthy());
    expect(frames(status).map(frame => frame.original_request_id)).toEqual([request_id]);
    expect(screen.getAllByText('Pending on this device')).toHaveLength(1);
    noWrites();
  });

  test('the current source selection supersedes the original link across a filtered reconnect', async () => {
    const source = { ...wire.list.threads[1], canonical_thread_id: wire.list.threads[1].thread_id, merged_into: null };
    list = filtered([wire.list.threads[0], source]);
    show = { ...capable, linked_from: source.thread_id };
    await open();
    show = { ...capable, ...source, state: 'open' };
    fireEvent.press(screen.getByLabelText('Open source'));
    await screen.findByText('Prior');
    list = filtered();
    await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
    await act(async () => welcome());
    expect(frames(detail).map(frame => frame.thread_id)).toEqual([source.thread_id]);
    expect(await screen.findByText('Prior')).toBeTruthy();
    noWrites();
  });

  describe('combined link permission', () => {
    const target = wire.list.threads[1].thread_id;
    const label = 'Open Printing the cards';
    const merged = { ...finished('merge'), canonical_thread_id: target, merged_into: target };
    const destination = { ...capable, thread_id: target, canonical_thread_id: target, title: 'Printing the cards',
      filing: { ...capable.filing, mark: target } };
    const privateRow = (row: typeof capable) => ({ type: row.type, thread_id: row.thread_id,
      canonical_thread_id: row.canonical_thread_id, merged_into: row.merged_into, state: row.state, title: 'Private thread' });
    const setup = (a = merged, b = destination) => {
      list = filtered();
      showReply = frame => frame.thread_id === thread_id ? a : b;
      timelineReply = frame => ({ ...timeline, thread_id: frame.thread });
    };
    const offered = () => {
      expect(screen.getByText('Combined into Printing the cards')).toBeTruthy();
      expect(screen.queryByLabelText('Send message')).toBeNull();
      return screen.getByLabelText(label);
    };
    const noTarget = () => {
      expect(screen.queryByLabelText(label)).toBeNull();
      expect(screen.queryByText(/Combined into/)).toBeNull();
      expect(screen.queryByLabelText('Send message')).toBeNull();
      expect(historyFrames().some(frame => frame.thread === target)).toBe(false);
      noWrites();
    };
    const cold = async () => {
      render(<ThreadsScreen initialThreadId={thread_id} />);
      await act(async () => { await jest.advanceTimersByTimeAsync(250); });
    };
    test('cold link waits for a tap and rechecks both before loading the destination', async () => {
      setup(); await cold();
      expect(frames(history)).toHaveLength(0);
      const start = frames(detail).length;
      fireEvent.press(offered());
      await waitFor(() => expect(composer().props.editable).toBe(true));
      expect(frames(detail).slice(start, start + 2).map(row => row.thread_id)).toEqual([thread_id, target]);
      expect(historyFrames().map(row => row.thread)).toEqual([target]);
      expect(screen.getByText(destination.title)).toBeTruthy();
      noWrites();
    });
    test('the open source retains its own draft across merge, tap and undo', async () => {
      list = filtered(wire.list.threads);
      await open();
      fireEvent.changeText(composer(), 'Private estimate');
      await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Private estimate'));
      setup();
      await act(async () => { await jest.advanceTimersByTimeAsync(15000); });
      fireEvent.press(offered());
      await waitFor(() => expect(composer().props.editable).toBe(true));
      expect(screen.queryByDisplayValue('Private estimate')).toBeNull();
      expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Private estimate');
      expect(mockStore.snapshot().threadDrafts[target]).toBeFalsy();
      await back();
      setup(capable); list = filtered([wire.list.threads[0]]);
      await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
      await act(async () => welcome());
      fireEvent.press(await screen.findByLabelText('Open Existing'));
      expect(await screen.findByDisplayValue('Private estimate')).toBeTruthy();
      noWrites();
    });
    test.each(['source', 'destination'])('redacted %s never exposes the link', async which => {
      setup(which === 'source' ? privateRow(merged) : merged, which === 'destination' ? privateRow(destination) : destination);
      await cold();
      expect(screen.getByText('Thread unavailable')).toBeTruthy();
      noTarget();
      if (which === 'source') expect(frames(detail).some(row => row.thread_id === target)).toBe(false);
    });
    test.each(['source', 'destination', 'different merge', 'chain'])('refuses a stale tap after a change to the %s', async which => {
      setup(); await cold();
      const action = offered();
      const elsewhere = { canonical_thread_id: 'thr-' + 'c'.repeat(32), merged_into: 'thr-' + 'c'.repeat(32) };
      setup(which === 'source' ? privateRow(merged) : which === 'different merge' ? { ...merged, ...elsewhere } : merged,
        which === 'destination' ? privateRow(destination) : which === 'chain' ? { ...destination, ...elsewhere } : destination);
      fireEvent.press(action);
      await act(async () => { await jest.advanceTimersByTimeAsync(250); });
      noTarget();
    });
    test('an old answer cannot follow the user back to the list', async () => {
      setup(); await cold();
      holdNextShow = true;
      fireEvent.press(offered());
      await waitFor(() => expect(heldShowFrame?.thread_id).toBe(thread_id));
      await back();
      await act(async () => socket.message({ ...merged, request_id: heldShowFrame!.request_id }));
      noTarget();
    });
    test('a disconnected target lookup cannot open B', async () => {
      setup(); await cold();
      const action = offered();
      showReply = frame => {
        if (frame.thread_id === thread_id) return merged;
        heldShowFrame = frame;
        return undefined;
      };
      fireEvent.press(action);
      await waitFor(() => expect(heldShowFrame?.thread_id).toBe(target));
      const old = socket;
      await act(async () => { old.close(); });
      await act(async () => old.message({ ...destination, request_id: heldShowFrame!.request_id }));
      noTarget();
    });
    test('undo while reading A restores its own history without following B', async () => {
      setup(); await cold(); offered();
      setup(capable);
      await act(async () => { await jest.advanceTimersByTimeAsync(15000); });
      expect(screen.queryByLabelText(label)).toBeNull();
      expect(composer().props.editable).toBe(true);
      expect(historyFrames().map(row => row.thread)).toEqual([thread_id]);
      noWrites();
    });
  });

  test('a merged overview cannot be reopened by a stale show', async () => {
    const other = wire.list.threads[1].thread_id;
    list = filtered([{ ...wire.list.threads[0], canonical_thread_id: other, merged_into: other }]);
    render(<ThreadsScreen initialThreadId={thread_id} />);
    expect(await screen.findByText('Thread unavailable')).toBeTruthy();
    expect(frames(history)).toHaveLength(0);
    expect(frames('thread_ledger.thread.status')).toHaveLength(0);
    expect(screen.queryByLabelText('Send message')).toBeNull();
    noWrites();
  });

  test('a different scope cannot recover an absent selection', async () => {
    list = filtered(wire.list.threads);
    await open();
    list = filtered(wire.list.threads.slice(1));
    await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002')); });
    await act(async () => welcome());
    expect(await screen.findByLabelText('Open Prior')).toBeTruthy();
    expect(frames(detail)).toHaveLength(0);
    noWrites();
  });

  test('absence from an unfiltered inventory never grants a fallback read', async () => {
    list = { ...wire.list, threads: wire.list.threads.slice(1) };
    render(<ThreadsScreen initialThreadId={thread_id} />);
    expect(await screen.findByLabelText('Open Prior')).toBeTruthy();
    expect(frames(detail)).toHaveLength(0);
    noWrites();
  });
});

describe('history and destination authorization', () => {
  const detail = 'thread_ledger.thread.show';
  const history = 'thread_ledger.timeline';
  const filtered = (threads: typeof list.threads = []) => ({ ...wire.list, threads: threads.map((row: ThreadOverview) => row === wire.list.threads[1] ? { ...row, canonical_thread_id: row.thread_id, merged_into: null } : row), view: 'open_attention' });

  test.each(['full', 'filtered'])('a currently authorized historical source can be opened from a %s listing', async mode => {
    const origin = { ...wire.list.threads[1], canonical_thread_id: wire.list.threads[1].thread_id, merged_into: null };
    list = mode === 'full' ? { ...wire.list, threads: [wire.list.threads[0], origin] } : filtered([wire.list.threads[0]]);
    show = { ...capable, linked_from: origin.thread_id };
    await open();
    expect(frames(detail).map(frame => frame.thread_id)).toEqual([thread_id]);
    show = { ...capable, ...origin, state: 'open' };
    timeline = { ...timeline, thread_id: origin.thread_id };
    fireEvent.press(screen.getByLabelText('Open source'));
    expect(await screen.findByText('Prior')).toBeTruthy();
    // The first read tells whether there is anything to open.
    expect(frames(detail).map(frame => frame.thread_id)).toEqual([thread_id, origin.thread_id, origin.thread_id]);
    expect(historyFrames().map(frame => frame.thread)).toEqual([thread_id, origin.thread_id]);
    expect([...frames(append), ...frames(legacy), ...frames(start), ...frames('send')]).toEqual([]);
  });

  test.each(['full', 'filtered'])('the link to a finished source does nothing, from a %s listing', async mode => {
    const origin = { ...wire.list.threads[1], canonical_thread_id: wire.list.threads[1].thread_id, merged_into: null };
    list = mode === 'full' ? { ...wire.list, threads: [wire.list.threads[0], origin] } : filtered([wire.list.threads[0]]);
    show = { ...capable, linked_from: origin.thread_id };
    await open();
    expect(frames(detail).map(frame => frame.thread_id)).toEqual([thread_id]);
    show = { ...capable, ...origin, state: 'finished' };
    timeline = { ...timeline, thread_id: origin.thread_id };
    fireEvent.press(screen.getByLabelText('Open source'));
    await act(async () => { await jest.advanceTimersByTimeAsync(100); });
    expect(screen.getByLabelText('Open source')).toBeTruthy();
    expect(frames(detail).map(frame => frame.thread_id)).toEqual([thread_id, origin.thread_id]);
    expect(historyFrames().map(frame => frame.thread)).toEqual([thread_id]);
    expect([...frames(append), ...frames(legacy), ...frames(start), ...frames('send')]).toEqual([]);
  });

  test.each(['merged', 'unregistered'])('a filtered source link cannot redirect or load %s history', async state => {
    const origin = wire.list.threads[1];
    list = filtered([wire.list.threads[0]]);
    show = { ...capable, linked_from: origin.thread_id };
    await open();
    show = { ...capable, ...origin, state,
      ...(state === 'unregistered' ? { canonical_thread_id: origin.thread_id, merged_into: null } : {}) };
    fireEvent.press(screen.getByLabelText('Open source'));
    expect(await screen.findByText('Thread unavailable')).toBeTruthy();
    expect(frames(detail).map(row => row.thread_id)).toEqual([thread_id, origin.thread_id, origin.thread_id]);
    expect(historyFrames().map(row => row.thread)).toEqual([thread_id]);
    expect(screen.queryByLabelText('Send message')).toBeNull();
    expect([...frames(append), ...frames(legacy), ...frames(start), ...frames('send')]).toEqual([]);
  });

  test('an earlier-page refusal clears the authorized window even with a saved draft', async () => {
    list = filtered();
    timeline = {...wire.timeline, has_more: true};
    await open();
    fireEvent.changeText(composer(), 'Keep locally');
    await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Keep locally'));
    timeline = undefined;
    fireEvent.press(screen.getByText('Load earlier messages'));
    await waitFor(() => expect(historyFrames()).toHaveLength(2));
    await act(async () => socket.message({ type: history + '.error', request_id: historyFrames()[1].request_id,
      error_code: 'thread_public_read_unauthorized' }));
    expect(screen.getByText('Thread unavailable')).toBeTruthy();
    expect(screen.queryByLabelText('Send message')).toBeNull();
    expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Keep locally');
    expect(frames(append)).toHaveLength(0);
  });

  test.each(['deny', 'Back'])('a late first page cannot revive history after %s', async boundary => {
    list = filtered();
    timeline = undefined;
    render(<ThreadsScreen initialThreadId={thread_id} />);
    await screen.findByLabelText('Opening thread');
    await waitFor(() => expect(historyFrames()).toHaveLength(1));
    const initial = historyFrames()[0];
    if (boundary === 'deny') {
      show = { ...capable, state: 'unregistered' };
      await act(async () => { await jest.advanceTimersByTimeAsync(15000); });
      expect(screen.getByText('Thread unavailable')).toBeTruthy();
      expect(frames(detail)).toHaveLength(2);
    } else {
      await back();
      expect(screen.getByRole('header', { name: 'Threads' })).toBeTruthy();
    }
    const row = { ...wire.timeline.entries[1], text: 'Previously authorized synthetic history', full_text: true };
    const reply = { ...wire.timeline, entries: [row],
      next_key: [row.happened_at, row.subject_id, row.subject_kind, row.subject_stream] };
    await act(async () => { socket.message({ ...reply, request_id: initial.request_id }); });
    expect(frames(append)).toHaveLength(0);
    expect(screen.queryByText(row.text)).toBeNull();
    expect(screen.queryByTestId('composer-input')).toBeNull();
    if (boundary === 'deny') expect(screen.getByText('Thread unavailable')).toBeTruthy();
  });

  test('a timeout loading earlier history keeps the successfully revalidated current draft', async () => {
    list = filtered(wire.list.threads);
    timeline = {...wire.timeline, has_more: true};
    await open();
    fireEvent.changeText(composer(), 'Keep the current draft on screen');
    await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Keep the current draft on screen'));
    timeline = undefined;
    fireEvent.press(screen.getByText('Load earlier messages'));
    await waitFor(() => expect(historyFrames()).toHaveLength(2));
    const previous = historyFrames()[1];
    expect(previous.after_key).toEqual(wire.timeline.next_key);
    timeline = wire.timeline;
    await act(async () => { await jest.advanceTimersByTimeAsync(29_900); });
    expect(composer().props.value).toBe('Keep the current draft on screen');
    expect(frames(detail).length).toBeGreaterThan(1);
    await act(async () => { await jest.advanceTimersByTimeAsync(200); });
    expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Keep the current draft on screen');
    expect(frames(append)).toHaveLength(0);
    expect(screen.queryByText('Thread unavailable')).toBeNull();
    expect(composer().props.value).toBe('Keep the current draft on screen');
  });
});

describe('ordinary desk thread reading and sending', () => {
  const planner = 'More useful threads fixture';
  const detail = 'thread_ledger.thread.show';
  const history = 'thread_ledger.timeline';
  const tick = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
  // The service gives a thread whose history changed a new revision. The next access check sees it.
  let revision = 0;
  const filed = () => { show = { ...show, revision: 'revision-' + ++revision }; return tick(15_000); };
  const input = () => screen.getByTestId('composer-input');
  const sendButton = () => screen.getByTestId('composer-send-button');
  const latest = () => screen.queryByLabelText('Scroll to latest messages');
  const listProps = () => screen.UNSAFE_getByType(FlatList).props;
  const rows = (): { id: string; text: string; notice?: string; threadSourcePointer?: unknown }[] => listProps().data;
  const cursor = (row: ThreadTimelineEntry): ThreadTimelineKey =>
    [row.happened_at, row.subject_id, row.subject_kind, row.subject_stream];
  const entry = (n: number, text: string, request_id?: string): ThreadTimelineEntry => ({
    ...wire.timeline.entries[1],
    subject_id: 'planner-' + n, subject_stream: 'fixture:desk',
    happened_at: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(),
    text, ...(request_id ? { request_id } : { request_id: 'fixture-' + n }),
  });
  const asPage = (entries: ThreadTimelineEntry[]): ThreadTimeline & { thread_id: string } => {
    const last = entries.at(-1);
    return { type: 'thread_ledger.timeline.ok', thread_id, entries, next_key: last ? cursor(last) : null };
  };
  const withEarlier = (entries: ThreadTimelineEntry[]) => ({...asPage(entries), has_more: true});
  const pageOf = (entries: ThreadTimelineEntry[], start: number, size: number) =>
    ({...asPage(entries.slice(start, start + size)), has_more: start + size < entries.length});
  const lead = {stream_id: 'hostc:fixture-planner', generation: 'planner-generation'};
  const reply = (n: number, text: string) => ({
    ...entry(n, text), subject_kind: 'publication', entry_kind: 'publication', author: lead.stream_id,
  });
  test('a dropped film keeps its caption separate from delivery and cannot follow a new lead', async () => {
    const row = {...entry(1, 'Original caption'), subject_kind:'operator_message', entry_kind:'operator_message',
      subject_stream:'thread:'+thread_id, full_text:true, delivery:'not_delivered', attachments:[movie]};
    timelineReply = () => asPage([row]);
    await openPlanner();
    await screen.findByText('Original caption');
    expect(rows().find(message=>message.text==='Original caption')).toMatchObject({sendState:'failed'});
    expect(screen.queryByText('Not delivered')).toBeNull();
    expect(screen.getByText('Retry')).toBeTruthy();
    expect(screen.getByTestId('user-send-retry').props.accessibilityState.disabled).toBe(true);
  });

  test('a publication with a null request ID keeps its full page and older cursor in shared chat', async () => {
    const entries = Array.from({ length: 50 }, (_, index) => entry(50 - index, 'Prompt ' + (50 - index)));
    entries[0] = reply(50, 'Survey screen');
    const page = withEarlier(entries);
    timelineReply = frame => frame.after_key ? asPage([]) : {
      ...page, entries: [{...entries[0], request_id: null}, ...entries.slice(1)],
    };
    await openPlanner();
    await screen.findByText('Survey screen');
    expect(rows().map(row => row.text)).toEqual(entries.map(row => row.text));
    expect(rows()[0].threadSourcePointer).toEqual(entries[0].pointer);
    readEarlier();
    expect(screen.queryByLabelText('Load earlier messages')).toBeNull();
    reachEarlierButton();
    await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
    expect(historyFrames().at(-1)?.after_key).toEqual(page.next_key);
  });

  const threadEvent = (n: number, detail: string, opening_words: string) => ({
    ...entry(n, ''), subject_kind: 'thread_event', entry_kind: 'thread_event', subject_stream: '',
    detail, author: 'fixture:desk', opening_words, full_text: false,
    pointer: { thread_id, sequence: n, actor_generation: 'desk-generation' },
  });
  const activity = (n: number) => socket.message({type: 'snapshot', events: [], sessions: [{
    stream_id: lead.stream_id, session_generation: lead.generation, host: 'hostc', provider: 'codex',
    session_name: 'fixture-planner', bootstrap_state: 'ready', working: n !== 0, last_text: 'Synthetic activity ' + n,
  }]});
  const readEarlier = (offset = 420) => fireEvent.scroll(screen.getByTestId('transcript-list'), {
    nativeEvent: { contentOffset: { y: offset, x: 0 }, layoutMeasurement: { height: 400, width: 360 },
      contentSize: { height: 1600, width: 360 } },
  });
  // In the inverted fixture, the footer enters the viewport at the oldest edge.
  const reachEarlierButton = () => readEarlier(1600 - 400);

  beforeEach(() => {
    // The fixture's client clock follows its synthetic server history.
    storage.io.now = () => Date.UTC(2026, 0, 1, 0, 3, 30);
    show = { ...capable, title: planner, lead, lead_qualifies: true };
    list = { ...wire.list, view: 'open_attention', threads: [{ ...wire.list.threads[0], title: planner }] };
    timeline = asPage([{
      ...entry(3, 'Planner response'), subject_kind: 'publication', entry_kind: 'publication', author: lead.stream_id,
    }, entry(2, 'Planner input')]);
  });

  function seedReview() {
    const { fixtureCard, notificationFor } = require('./questions/typedFixture');
    require('../src/components/questions/typed/ReviewCard').resetReviewIndexForTests();
    const card = fixtureCard('review');
    const record = notificationFor(card);
    notification = record;
    const { producer_stream_id, question_id } = record.question;
    question = {question_id, notification_id: record.notification_id, state: 'open', current_thread_id: thread_id,
      handler: {stream_id: 'fixture:handler', generation: 'original'},
      producer_stream_id, envelope: {...record.question, title: card.title}};
    socket.message({type:'snapshot', sessions:[require('./questions/fixtures').session(producer_stream_id, 'Review')], events:[]});
    return {threadId: thread_id, notificationId: record.notification_id, questionId: question_id,
      design: require('../src/services/threadStatusContext').designManifest(card.card.design)};
  }

  test.each(['valid', 'missing body', 'bad digest', 'read failed after membership', 'wrong thread', 'denied', 'unavailable'])(
    'P1-D the real thread loader gates a listed plan on first status (%s)', async mode => {
      const { first, invalid } = require('./fixtures/plan_fixtures_v1.json') as typeof import('./fixtures/plan_fixtures_v1.json');
      const { delivery, status: planStatus } = require('./questions/planFixture') as typeof import('./questions/planFixture');
      const record = delivery(first, lead.stream_id);
      notification = record;
      // The operator-wide list has no current thread or plan body. The app
      // must establish membership via status before it can show this card.
      question = { ...first, producer_stream_id: lead.stream_id, envelope: record.question, snoozed_until: null };
      let repaired = false;
      let membershipRead = false;
      questionStatusReply = frame => {
        const reply = planStatus(first, frame.request_id, thread_id);
        if (repaired || mode === 'valid') return reply;
        if (mode === 'read failed after membership' && !membershipRead) {
          membershipRead = true;
          return reply;
        }
        if (mode === 'denied' || mode === 'unavailable' || mode === 'read failed after membership') {
          return { type: 'prompt.error', error_code: mode === 'denied' ? 'access_denied' : 'temporarily_unavailable' };
        }
        if (mode === 'wrong thread') reply.question.current_thread_id = 'another-thread';
        if (mode === 'missing body') Object.assign(reply.question.envelope, { card: record.question.card });
        if (mode === 'bad digest') reply.question.envelope.card = { ...first.envelope.card, plan: invalid.wrong_revision };
        return reply;
      };
      mockJourney = true;
      await act(async () => activity(0));
      render(<ThreadsScreen />);
      fireEvent.press(await screen.findByLabelText('Open ' + planner));
      await screen.findByTestId('composer-input');
      const checks = () => frames('prompt.status').filter(frame => frame.question_id === first.question_id);
      await waitFor(() => expect(checks().length).toBeGreaterThan(0));
      await tick(100);
      expect(stream.getPentacleStreamState().notifications).toContainEqual(expect.objectContaining({
        notification_id: first.notification_id, question: expect.objectContaining({ question_id: first.question_id }),
      }));
      expect(screen.queryByTestId('questions-plan-reader')).toBeNull();
      expect(screen.queryByText(/North loop/)).toBeNull();
      expect(frames('prompt.answer')).toHaveLength(0);
      if (mode === 'wrong thread' || mode === 'denied' || mode === 'unavailable') {
        expect(screen.queryByTestId('question-deck-card')).toBeNull();
        expect(screen.queryByText(first.envelope.title)).toBeNull();
        expect(screen.queryByTestId('question-later')).toBeNull();
        return;
      }
      expect(screen.getByTestId('question-deck-card')).toBeTruthy();
      if (mode !== 'valid') {
        expect(screen.getByTestId('questions-plan-error')).toBeTruthy();
        for (const id of ['questions-plan-open', 'questions-option-1', 'questions-option-2', 'questions-typed-send', 'questions-skip']) {
          expect(screen.getByTestId(id)).toBeDisabled();
        }
        expect(screen.getByTestId('questions-own').props.editable).toBe(false);
        expect(screen.getByTestId('question-later')).toBeEnabled();
        const before = checks().length;
        repaired = true;
        fireEvent.press(screen.getByTestId('questions-plan-retry'));
        await waitFor(() => expect(checks().length).toBeGreaterThan(before));
      }
      await waitFor(() => expect(screen.getByTestId('questions-plan-open')).toBeEnabled());
      expect(screen.getByTestId('questions-option-1')).toBeEnabled();
      expect(frames('prompt.answer')).toHaveLength(0);
      expect(frames('notification.resolve')).toHaveLength(0);
    });

  test.each(['registered', 'saved'])('a question selected from Status reveals the start of a tall card (%s)', async route => {
    mockJourney = true;
    const link = seedReview();
    if (route === 'registered') show = {...show, chat: lead};
    await act(async () => activity(0));
    render(<ThreadsScreen />);
    fireEvent.press(await screen.findByLabelText('Open ' + planner));
    await screen.findByTestId('composer-input');
    await screen.findByTestId('question-deck-card');
    await tick(100);
    expect(frames('prompt.status').some(frame => frame.question_id === link.questionId)).toBe(true);
    const list = () => screen.UNSAFE_getAllByType(FlatList).find(view => view.props.testID === 'transcript-list')!.props;
    const layout = (height: number) => ({nativeEvent: { layout: {width: 390, height, x: 0, y: 0} }});
    const viewport = 400;
    const height = 510;
    act(() => {
      list().onLayout(layout(viewport));
      screen.getByTestId('transcript-bottom-item').props.onLayout?.(layout(height));
    });
    readEarlier(420);
    await tick(200);
    const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    try {
      fireEvent.press(screen.getByTestId('thread-status-chip'));
      await screen.findByTestId('thread-status-attention');
      fireEvent.press(await screen.findByLabelText(question!.envelope.title));
      await tick(100);
      await screen.findByLabelText('Back to Status');
      await tick(200);
      const padding = StyleSheet.flatten(list().contentContainerStyle).paddingTop;
      expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({offset: height + padding - viewport}));
      fireEvent.press(screen.getByLabelText('Back to Status'));
      await tick(100);
      expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({offset: 420}));
      expect(frames('prompt.answer')).toHaveLength(0);
    } finally { scroll.mockRestore(); }
  });

  test.each(['saved', 'registered'].flatMap(route => ['none', 'plain', 'review', 'both'].map(kind => [route, kind])))(
    '%s shows the existing cards only for this thread (%s)', async (route, kind) => {
      mockJourney = true;
      const link = seedReview();
      const plain = require('./questions/fixtures').durableQuestion(question!.producer_stream_id, 'yesno');
      otherNotification = plain;
      otherQuestion = {question_id: plain.question.question_id, notification_id: plain.notification_id, state: 'open',
        current_thread_id: kind === 'both' || kind === 'plain' ? thread_id : 'another-thread',
        producer_stream_id: plain.question.producer_stream_id, envelope: {...plain.question, title: plain.title}};
      if (kind === 'none' || kind === 'plain') question!.current_thread_id = 'another-thread';
      if (route === 'registered') show = {...show, chat: lead};
      await act(async () => activity(0));
      const pane = render(<ThreadsScreen />);
      fireEvent.press(await screen.findByLabelText('Open ' + planner));
      await screen.findByTestId('composer-input');
      await waitFor(() => expect(new Set(frames('prompt.status').map(frame => frame.question_id))).toEqual(new Set([link.questionId, 'q-yesno'])));
      await tick(80);
      expect(!!screen.queryByTestId('question-fab', {includeHiddenElements: true})).toBe(false);
      expect(screen.queryByLabelText(/^Questions, .* pending$/, {includeHiddenElements: true})).toBeNull();
      expect(screen.queryByTestId('questions-overlay')).toBeNull();
      if (kind === 'none') {
        expect(screen.queryByTestId('question-deck-card')).toBeNull();
        return;
      }
      await screen.findByTestId('question-deck-card');
      if (kind === 'both') {
        expect(screen.getByTestId('questions-option-1')).toBeTruthy();
        const mounted = screen.getByTestId('transcript-bottom-item');
        const composer = screen.getByTestId('composer-input');
        fireEvent.changeText(composer, 'Keep my message');
        fireEvent.press(screen.getByTestId('thread-status-chip'));
        expect(screen.getByTestId('thread-status-attention')).toBeTruthy();
        expect(screen.queryByTestId('composer-input')).toBeNull();
        expect(screen.getByText('Needs you')).toBeTruthy();
        const checks = frames('prompt.status').length;
        fireEvent.press(await screen.findByLabelText(question!.envelope.title));
        await screen.findByTestId('questions-review');
        expect(frames('prompt.status').length).toBeGreaterThan(checks);
        expect(screen.getByTestId('transcript-bottom-item')).toBe(mounted);
        expect(screen.queryByTestId('questions-overlay')).toBeNull();
        fireEvent.press(screen.getByLabelText('Back to Status'));
        expect(screen.getByText('Needs you')).toBeTruthy();
        fireEvent.press(screen.getByTestId('thread-status-chip'));
        expect(screen.getByTestId('composer-input')).toBe(composer);
        expect(composer.props.value).toBe('Keep my message');
        expect(screen.getByTestId('questions-review')).toBeTruthy();
      } else expect(screen.queryByTestId('questions-next')).toBeNull();
      if (kind === 'plain') {
        fireEvent.press(screen.getByTestId('questions-option-1'));
        fireEvent.press(screen.getByTestId('questions-submit'));
        await waitFor(() => expect(frames('prompt.answer')).toEqual([expect.objectContaining({question_id: 'q-yesno'})]));
        return;
      }
      fireEvent.press(screen.getByTestId('questions-review-next'));
      fireEvent.press(screen.getByTestId('questions-review-picture'));
      const push = require('expo-router').useRouter().push;
      await waitFor(() => expect(push.mock.calls.at(-1)?.[0].params).toMatchObject({reviewThread:thread_id,
        reviewQuestion:link.questionId, reviewNotification:link.notificationId, viewId:'overview'}));
      const params = push.mock.calls.at(-1)[0].params;
      mockFocused = false;
      pane.rerender(<ThreadsScreen />);
      await tick(30);
      expect(screen.queryByTestId('questions-review')).toBeNull();
      require('../src/components/questions/designAnswerReturn').rememberReviewView(link.questionId, link.design, params.viewIds.split(',')[2]);
      mockFocused = true;
      pane.rerender(<ThreadsScreen />);
      await tick(100);
      expect(screen.getByTestId('questions-review-thumb-2').props.accessibilityState.selected).toBe(true);
      expect(frames('prompt.answer')).toHaveLength(0);
    });

  test.each(['ordinary', 'handoff', 'unbound', 'no notification', 'moved before tap', 'moved', 'changed revision', 'wrong notification', 'closed'])(
    'an untagged review uses the operator question from this thread only (%s)', async mode => {
      const link = seedReview();
      if (mode === 'no notification') notification = undefined;
      if (mode === 'unbound') question!.current_thread_id = null;
      await openPlanner();
      await waitFor(() => expect(frames('prompt.status').length).toBeGreaterThan(0));
      if (mode === 'unbound' || mode === 'no notification') {
        expect(screen.queryByTestId('question-fab')).toBeNull();
        return;
      }
      await screen.findByTestId('question-deck-card');
      if (mode === 'moved before tap') {
        fireEvent.press(screen.getByLabelText('Status'));
        question!.current_thread_id = 'other';
        fireEvent.press(await screen.findByLabelText(question!.envelope.title));
        await screen.findByText('Question unavailable');
        expect(screen.queryByTestId('questions-overlay')).toBeNull();
        return;
      }
      await screen.findByTestId('questions-review');
      fireEvent.press(screen.getByTestId('questions-review-next'));
      expect(screen.getByText(/2 \/ 8/)).toBeTruthy();
      const checks = frames('prompt.status').length;
      if (mode === 'handoff') question!.handler = {stream_id: 'fixture:successor', generation: 'next'};
      if (mode === 'moved') question!.current_thread_id = 'other';
      if (mode === 'closed') question!.state = 'answered';
      if (mode === 'wrong notification') question!.notification_id = 'other';
      if (mode === 'changed revision') question!.envelope.card.design.revision_id = 'a'.repeat(64);
      fireEvent.press(screen.getByTestId('questions-review-approve'));
      await waitFor(() => expect(frames('prompt.status')).toHaveLength(checks + 1));
      if (mode === 'ordinary' || mode === 'handoff') {
        expect(frames('prompt.answer')).toEqual([expect.objectContaining({question_id: link.questionId, selections: expect.any(Array)})]);
        expect(frames('prompt.answer')[0]).not.toHaveProperty('thread');
        expect(frames('prompt.answer')[0]).not.toHaveProperty('handler');
        await screen.findByTestId('questions-review-result');
      } else {
        expect(frames('prompt.answer')).toHaveLength(0);
        expect(mockStore.snapshot().entries).toContainEqual(expect.objectContaining({error: 'thread_question_changed'}));
        expect(screen.queryByTestId('questions-review', {includeHiddenElements: true})).toBeNull();
        expect(!!screen.queryByTestId('question-fab', {includeHiddenElements: true})).toBe(false);
        expect(screen.getByTestId('composer-input', {includeHiddenElements: true})).toBeTruthy();
      }
      for (const type of [append, legacy, 'send']) expect(frames(type)).toHaveLength(0);
    });

  describe('a quiet recap', () => {
    const recap = { revision: 'one', summary: 'The survey screen is done', owner: 'Lee', next: 'Send the notes',
      sources: [{ subject_kind: 'direct_message', subject_stream: 'fixture:desk', subject_id: 'planner-2', happened_at: '2026-01-01T00:02:00.000001Z' }] };
    const rolling = { question_ids: [] as string[], recap };
    const second = { ...rolling, recap: { ...recap, revision: 'two', summary: 'New result' } };
    const failed = { type: detail + '.error', error_code: 'internal_error' } as unknown as typeof show;
    const routes = ['saved', 'registered'];
    let plain: typeof show;
    const quiet = (change: Record<string, unknown> = {}) => ({ ...plain, rolling, ...change }) as typeof show;
    const note = () => screen.queryByTestId('thread-recap');
    const messages = ['Planner input', 'Planner response'];
    async function openThread() {
      fireEvent.press(await screen.findByLabelText('Open ' + planner));
      await screen.findByTestId('composer-input');
      await tick(100);
    }
    /** Opens the thread on the answer the test names. */
    async function openRoute(route: string, first: Record<string, unknown> | typeof failed | undefined) {
      mockJourney = true;
      plain = route === 'registered' ? { ...show, chat: lead } : show;
      show = first === undefined ? plain : quiet(first);
      await act(async () => activity(0));
      render(<ThreadsScreen />);
      await openThread();
    }
    test.each(routes)('keeps the normal reconnect delay without a recap on %s', async route => {
      await openRoute(route, undefined);
      expect(note()).toBeNull();
      const before = ThreadSocket.instances.length;
      await act(async () => socket.close());
      await tick(999);
      expect(ThreadSocket.instances).toHaveLength(before);
      await tick(1);
      expect(ThreadSocket.instances).toHaveLength(before + 1);
    });

    async function openAgain() {
      fireEvent.press(screen.getByTestId('thread-detail-back'));
      await openThread();
    }
    const agentAt = (last_event_at?: string) => ({
      stream_id: lead.stream_id, session_generation: lead.generation, host: 'hostc', provider: 'codex',
      session_name: 'fixture-planner', bootstrap_state: 'ready', working: false, last_event_at,
    });
    const reply = (last_event_at: string) => act(async () => socket.message({ type: 'snapshot', events: [], sessions: [agentAt(last_event_at)] }));
    const unsent = () => { for (const type of [append, legacy, 'send', 'prompt.answer']) expect(frames(type)).toHaveLength(0); };

    test('shows the result and next step without the owner below the original messages', async () => {
      await openRoute('saved', {});
      expect(rows().map(row => row.text)).toEqual(expect.arrayContaining(messages));
      const visible = within(note()!);
      expect(visible.getByText('Recap')).toBeTruthy();
      expect(visible.getByText(recap.summary)).toBeTruthy();
      expect(visible.getByText('Next · ' + recap.next)).toBeTruthy();
      expect(visible.queryByText(/Owner/)).toBeNull();
      expect(visible.queryByText(new RegExp(recap.owner))).toBeNull();
      expect(within(note()!).queryAllByRole('button')).toHaveLength(0);
      unsent();
    });

    test.each(routes)('only the first answer can bring it, opening the thread again asks anew (%s)', async route => {
      await openRoute(route, undefined);
      fireEvent.changeText(input(), 'Unfinished');
      expect(note()).toBeNull();
      show = quiet();
      await tick(31_000);
      expect(note()).toBeNull();
      expect(input().props.value).toBe('Unfinished');
      await openAgain();
      expect(within(note()!).getByText(recap.summary)).toBeTruthy();
      expect(input().props.value).toBe('Unfinished');
      unsent();
    });

    test.each(routes.flatMap(route => [
      ['another recap', { rolling: second }], ['no recap', { rolling: { question_ids: [] } }], ['a failed check', undefined],
      ['a hold', { rolling: { ...rolling, hold: { revision: 'hold', until: null } } }], ['a waiting question', { waiting_for_operator: ['q-1'] }],
      ['another lead', { lead: { ...lead, generation: 'next-generation' }, ...(route === 'registered' && { chat: { ...lead, generation: 'next-generation' } }) }],
    ].map(([name, change]) => [name, route, change] as const)))('%s ends it, and the first recap does not come back (%s)', async (_, route, change) => {
      await openRoute(route, {});
      expect(note()).toBeTruthy();
      show = change ? quiet(change as Record<string, unknown>) : failed;
      await tick(15_000);
      expect(note()).toBeNull();
      if (route === 'saved') expect(rows().map(row => row.text)).toEqual(expect.arrayContaining(messages));
      show = quiet();
      await tick(31_000);
      expect(note()).toBeNull();
      await openAgain();
      expect(within(note()!).getByText(recap.summary)).toBeTruthy();
    });

    test.each(['stalls', 'fails'])('a withdrawn recap is gone while the history %s', async mode => {
      await openRoute('saved', {});
      expect(note()).toBeTruthy();
      timelineReply = () => mode === 'stalls' ? undefined as never : { type: history + '.error', error_code: 'internal_error' } as never;
      show = quiet({ rolling: { question_ids: [] } });
      const reads = frames(history).length;
      await tick(15_000);
      expect(frames(history).length).toBeGreaterThan(reads);
      expect(note()).toBeNull();
      show = quiet();
      await tick(15_000);
      expect(note()).toBeNull();
      expect(rows().map(row => row.text)).toEqual(expect.arrayContaining(messages));
      expect(input()).toBeTruthy();
    });

    test.each(routes)('the first activity ends it for the rest of the visit (%s)', async route => {
      await openRoute(route, {});
      expect(note()).toBeTruthy();
      const reads = frames(detail).length;
      await reply('2026-01-01T00:04:00Z');
      expect(note()).toBeNull();
      if (route === 'registered') expect(frames(detail).length).toBe(reads);
      await tick(31_000);
      expect(note()).toBeNull();
      show = quiet({ rolling: second });
      await tick(16_000);
      expect(note()).toBeNull();
      await openAgain();
      expect(within(note()!).getByText('New result')).toBeTruthy();
    });

    test.each(routes.flatMap(route => ['nothing', 'a whole turn', 'a turn still running', 'a question of its agent'].map(what => [what, route])))(
      '%s between the opening and its answer (%s)', async (what, route) => {
        mockJourney = true;
        plain = route === 'registered' ? { ...show, chat: lead } : show;
        show = quiet();
        await act(async () => activity(0));
        render(<ThreadsScreen />);
        holdNextShow = true;
        fireEvent.press(await screen.findByLabelText('Open ' + planner));
        await tick(100);
        const held = heldShowFrame!;
        const working = (on: boolean) => act(async () => socket.message({ type: 'snapshot', events: [], sessions: [{ ...agentAt(), working: on }] }));
        await working(false);
        if (what.includes('turn')) await working(true);
        if (what === 'a whole turn') await working(false);
        if (what === 'a question of its agent') {
          const { fixtureCard, notificationFor } = require('./questions/typedFixture');
          const card = notificationFor(fixtureCard('review'));
          // Answers outlive a test in the shared question state, so each route asks its own.
          const asked = { ...card, notification_id: 'n-quiet-' + route, question: { ...card.question, question_id: 'q-quiet-' + route, producer_stream_id: lead.stream_id } };
          await act(async () => socket.message({ type: 'notification', notification: asked }));
          await act(async () => socket.message({ type: 'notification', notification: { ...asked, state: 'resolved', resolved_at: '2026-01-01T00:03:31Z' } }));
        }
        await act(async () => socket.message({ ...show, request_id: held.request_id }));
        await screen.findByTestId('composer-input');
        await tick(300);
        expect(!!note()).toBe(what === 'nothing');
        await tick(31_000);
        expect(!!note()).toBe(what === 'nothing');
      });

    test.each(routes.flatMap(route => ['no recap', 'a failed check', 'the same recap'].map(what => [what, route])))(
      '%s in a check that a newer one has overtaken counts all the same (%s)', async (what, route) => {
        await openRoute(route, {});
        expect(note()).toBeTruthy();
        const good = show;
        await tick(13_000);
        fireEvent.press(screen.getByTestId('thread-menu-button'));
        fireEvent.press(screen.getByRole('button', { name: 'Rename thread' }));
        fireEvent.changeText(screen.getByDisplayValue(planner), 'Garden plan');
        fireEvent.press(screen.getByText('Save'));
        await tick(100);
        const renamed = frames('thread_ledger.thread.rename')[0];
        holdNextShow = true;
        await act(async () => socket.message({ type: renamed.type + '.ok', request_id: renamed.request_id, thread_id }));
        await tick(100);
        const older = heldShowFrame!;
        holdNextShow = true;
        await tick(2_100);
        const newer = heldShowFrame!;
        expect(newer.request_id).not.toBe(older.request_id);
        await act(async () => socket.message({ ...(what === 'no recap' ? plain : what === 'a failed check' ? failed : good), request_id: older.request_id }));
        await tick(100);
        expect(!!note()).toBe(what === 'the same recap');
        await act(async () => socket.message({ ...good, request_id: newer.request_id }));
        await tick(100);
        expect(!!note()).toBe(what === 'the same recap');
      });

    test('an answer that was asked before the thread was opened again does not touch the new visit', async () => {
      await openRoute('registered', {});
      holdNextShow = true;
      await tick(15_000);
      const old = heldShowFrame!;
      await openAgain();
      expect(note()).toBeTruthy();
      await act(async () => socket.message({ ...plain, request_id: old.request_id }));
      await tick(100);
      expect(note()).toBeTruthy();
    });

    test('a turn that ends without a message ends it too', async () => {
      await openRoute('registered', {});
      expect(note()).toBeTruthy();
      for (const working of [true, false]) {
        await act(async () => socket.message({ type: 'snapshot', events: [], sessions: [{ ...agentAt(), working }] }));
        expect(note()).toBeNull();
      }
      await tick(16_000);
      expect(note()).toBeNull();
    });

    test.each(routes)('a failed first check leaves the thread without one (%s)', async route => {
      await openRoute(route, {});
      fireEvent.press(screen.getByTestId('thread-detail-back'));
      show = failed;
      fireEvent.press(await screen.findByLabelText('Open ' + planner));
      await tick(100);
      show = quiet();
      await tick(31_000);
      expect(input()).toBeTruthy();
      expect(note()).toBeNull();
    });

    test('a check that follows a rename and fails ends it', async () => {
      await openRoute('saved', {});
      expect(note()).toBeTruthy();
      const reads = frames(detail).length;
      fireEvent.press(screen.getByTestId('thread-menu-button'));
      fireEvent.press(screen.getByRole('button', { name: 'Rename thread' }));
      fireEvent.changeText(screen.getByDisplayValue(planner), 'Garden plan');
      fireEvent.press(screen.getByText('Save'));
      show = failed;
      await tick(100);
      const renamed = frames('thread_ledger.thread.rename')[0];
      await act(async () => socket.message({ type: renamed.type + '.ok', request_id: renamed.request_id, thread_id }));
      await tick(100);
      expect(frames(detail).length).toBe(reads + 1);
      show = quiet();
      await tick(31_000);
      expect(note()).toBeNull();
    });

    test('a list that reports something waiting ends it', async () => {
      await openRoute('saved', {});
      expect(note()).toBeTruthy();
      const calm = list;
      list = { ...list, threads: [{ ...list.threads[0], waiting: true }] };
      await tick(61_000);
      expect(note()).toBeNull();
      list = calm;
      await tick(61_000);
      expect(note()).toBeNull();
    });

    test.each(routes.flatMap(route => [[route, 'the first time'], [route, 'again']]))(
      'activity before the first answer arrives leaves the thread without one (%s, opened %s)', async (route, how) => {
        if (how === 'again') {
          await openRoute(route, {});
          expect(note()).toBeTruthy();
          fireEvent.press(screen.getByTestId('thread-detail-back'));
        } else {
          mockJourney = true;
          plain = route === 'registered' ? { ...show, chat: lead } : show;
          show = quiet();
          await act(async () => activity(0));
          render(<ThreadsScreen />);
        }
        holdNextShow = true;
        fireEvent.press(await screen.findByLabelText('Open ' + planner));
        await tick(100);
        const held = heldShowFrame!;
        expect(held.thread_id).toBe(thread_id);
        await reply('2026-01-01T00:04:00Z');
        await act(async () => socket.message({ ...show, request_id: held.request_id }));
        await screen.findByTestId('composer-input');
        await tick(31_000);
        expect(note()).toBeNull();
      });

    test('activity between the first answer and the first messages ends a recap nobody has seen', async () => {
      plain = show;
      show = quiet();
      let page: Record<string, any> | undefined;
      timelineReply = frame => { if (frame.after_key || page) return timeline; page = frame; return undefined as never; };
      mockJourney = true;
      await act(async () => activity(0));
      render(<ThreadsScreen />);
      fireEvent.press(await screen.findByLabelText('Open ' + planner));
      await waitFor(() => expect(page).toBeDefined());
      await reply('2026-01-01T00:04:00Z');
      await act(async () => socket.message({ ...timeline, request_id: page!.request_id }));
      await tick(100);
      await screen.findByTestId('composer-input');
      expect(note()).toBeNull();
    });

    test('a question that waited only until the first messages arrived ends it too', async () => {
      plain = show;
      show = quiet();
      let page: Record<string, any> | undefined;
      timelineReply = frame => { if (page) return timeline; page = frame; return undefined as never; };
      mockJourney = true;
      await act(async () => activity(0));
      render(<ThreadsScreen />);
      // The first messages are asked for a second after the thread was opened, so two regular list reads fit before they time out.
      holdNextShow = true;
      fireEvent.press(await screen.findByLabelText('Open ' + planner));
      await tick(1_000);
      await act(async () => socket.message({ ...show, request_id: heldShowFrame!.request_id }));
      await waitFor(() => expect(page).toBeDefined());
      const calm = list, lists = () => frames('thread_ledger.thread.list').length;
      for (const next of [{ ...list, threads: [{ ...list.threads[0], waiting: true }] }, calm]) {
        const before = lists();
        list = next;
        await tick(next === calm ? 15_000 : 14_300);
        expect(lists()).toBeGreaterThan(before);
      }
      await act(async () => socket.message({ ...timeline, request_id: page!.request_id }));
      await screen.findByTestId('composer-input');
      await tick(100);
      expect(note()).toBeNull();
    });

    test.each(routes)('a renewed connection hides it and its own first answer decides anew (%s)', async route => {
      await openRoute(route, {});
      expect(note()).toBeTruthy();
      await reply('2026-01-01T00:04:00Z');
      expect(note()).toBeNull();
      const renew = async () => {
        await act(async () => { socket.close(); });
        expect(note()).toBeNull();
        await tick(5_000);
        socket = ThreadSocket.instances.at(-1)!;
        greet(socket);
        await act(async () => { socket.message({ type: 'snapshot', sessions: [agentAt('2026-01-01T00:04:00Z')], events: [] }); });
        await tick(500);
      };
      show = quiet({ rolling: second });
      await renew();
      expect(within(note()!).getByText('New result')).toBeTruthy();
      show = plain;
      await renew();
      expect(note()).toBeNull();
      show = quiet();
      await tick(31_000);
      expect(note()).toBeNull();
    });

    test('his own message ends it at once', async () => {
      await openRoute('saved', {});
      expect(note()).toBeTruthy();
      appendReply = () => undefined;
      fireEvent.changeText(input(), 'One more thing');
      fireEvent.press(sendButton());
      await act(async () => {});
      await waitFor(() => expect(frames(append)).toHaveLength(1));
      expect(note()).toBeNull();
    });

    test('what the desk does elsewhere does not end the recap of a thread it answers', async () => {
      await openRoute('saved', {});
      const home = { ...assistantVoiceOrigin(), last_event_at: '2026-01-01T00:04:00Z', working: true };
      await act(async () => socket.message({ type: 'snapshot', events: [], sessions: [agentAt(), home] }));
      await tick(16_000);
      expect(note()).toBeTruthy();
    });

    test('a busy agent causes no checks of its own', async () => {
      await openRoute('registered', {});
      const reads = frames(detail).length;
      for (let i = 10; i < 50; i++) {
        await reply(`2026-01-01T00:04:${i}Z`);
        await tick(200);
      }
      // Eight seconds hold at most one regular check.
      expect(frames(detail).length - reads).toBeLessThanOrEqual(1);
      expect(note()).toBeNull();
    });

    test.each([
      ['2026-02-30T12:00:00Z', false], ['0000-01-01T12:00:00Z', false], ['2026-01-01T24:00:00Z', false],
      ['2026-01-01T12:00:00.1234567Z', false], ['2028-02-29T12:00:00.123456Z', true], ['2026-01-01T12:00:00Z', true],
    ])('a source at %s is read as the service writes it (%s)', async (happened_at, valid) => {
      await openRoute('saved', { rolling: { ...rolling, recap: { ...recap, sources: [{ ...recap.sources[0], happened_at }] } } });
      expect(!!note()).toBe(valid);
    });

    test.each([
      ['a waiting question', { waiting_for_operator: ['q-1'] }], ['held work', { held: [{}] }],
      ['a hold', { rolling: { ...rolling, hold: { revision: 'hold', until: null } } }],
      ['a proposal', { rolling: { ...rolling, proposal: { revision: 'close' } } }],
      ['a listed question', { rolling: { ...rolling, question_ids: ['q-1'] } }],
      ['no sources', { rolling: { ...rolling, recap: { ...recap, sources: [] } } }],
      ['a source without a time', { rolling: { ...rolling, recap: { ...recap, sources: [{ ...recap.sources[0], happened_at: 'yesterday' }] } } }],
      ['a blank result', { rolling: { ...rolling, recap: { ...recap, summary: ' ' } } }],
      ['an unreadable answer', { rolling: 'later' }],
    ])('is not shown with %s', async (_, change) => {
      await openRoute('saved', change);
      expect(note()).toBeNull();
      expect(rows().map(row => row.text)).toEqual(expect.arrayContaining(messages));
      show = quiet({ state: 'open', held: [], waiting_for_operator: [] });
      await tick(15_000);
      expect(note()).toBeNull();
      await openAgain();
      expect(note()).toBeTruthy();
    });

    test('an unchanged check keeps the same note and the reading place', async () => {
      await openRoute('saved', {});
      const mounted = note();
      expect(mounted).toBeTruthy();
      readEarlier(420);
      await tick(200);
      const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
      try {
        show = structuredClone(show);
        await tick(15_000);
        expect(note()).toBe(mounted);
        expect(scroll).not.toHaveBeenCalled();
      } finally { scroll.mockRestore(); }
    });

    test.each(['reading earlier', 'at the end'])('never moves the list when it is measured or leaves (%s)', async place => {
      await openRoute('saved', {});
      expect(note()).toBeTruthy();
      if (place === 'reading earlier') readEarlier(420);
      const size = (height: number) => fireEvent(screen.getByTestId('transcript-bottom-item'), 'layout', { nativeEvent: { layout: { height } } });
      const anchor = listProps().maintainVisibleContentPosition;
      const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
      try {
        size(80);
        size(900);
        await tick(1_000);
        show = quiet({ rolling: { question_ids: [] } });
        await tick(15_000);
        expect(note()).toBeNull();
        // At the end the list may only be kept at the end.
        expect(scroll.mock.calls.filter(([to]) => place !== 'at the end' || to.offset !== 0)).toEqual([]);
        expect(listProps().maintainVisibleContentPosition).toEqual(anchor);
      } finally { scroll.mockRestore(); }
    });

    test('a question card ends it, and the answered card does not bring it back', async () => {
      seedReview();
      // The answer outlives this test in the shared question state, so it takes a name of its own.
      const own = { notification_id: 'n-quiet-recap', question_id: 'q-quiet-recap' };
      notification = { ...(notification as any), notification_id: own.notification_id, question: { ...(notification as any).question, question_id: own.question_id } } as typeof notification;
      question = { ...question!, ...own, envelope: { ...question!.envelope, question_id: own.question_id } };
      const card = { notification, question };
      question = notification = undefined;
      await openRoute('saved', {});
      expect(note()).toBeTruthy();
      ({ notification, question } = card);
      await act(async () => socket.message({ type: 'notification', notification }));
      await tick(15_000);
      await screen.findByTestId('question-deck-card');
      expect(note()).toBeNull();
      const answered = { ...notification, state: 'resolved', resolved_at: '2026-01-01T00:03:31Z' };
      question = notification = undefined;
      await act(async () => socket.message({ type: 'notification', notification: answered }));
      await tick(15_000);
      expect(screen.queryByTestId('question-deck-card')).toBeNull();
      expect(note()).toBeNull();
      await openAgain();
      expect(note()).toBeTruthy();
    });

    test('names a time in the reader\'s own zone', async () => {
      await openRoute('saved', { rolling: { ...rolling, recap: { ...recap, next: 'Send the notes by 2026-01-02T16:00Z' } } });
      expect(note()).toBeTruthy();
      expect(within(note()!).queryByText(/16:00Z/)).toBeNull();
    });
  });

  test.each(['denied', 'registered denial', 'moved', 'handoff'])('feedback during %s retires only invalid authority', async mode => {
    const link = seedReview();
    if (mode === 'registered denial') {
      mockJourney = true;
      show = {...show, chat: lead};
      await act(async () => activity(0));
      render(<ThreadsScreen />);
      fireEvent.press(await screen.findByLabelText('Open ' + planner));
    } else await openPlanner();
    fireEvent.changeText(await screen.findByTestId('composer-input'), 'Unsubmitted draft');
    await screen.findByTestId('question-deck-card');
    fireEvent.press(await screen.findByTestId('questions-review-next'));
    expect(screen.getByText(/2 \/ 8/)).toBeTruthy();
    const reads = frames(detail).length;
    if (mode === 'moved') question!.current_thread_id = 'other';
    else if (mode === 'handoff') question!.handler = {stream_id: 'fixture:successor', generation: 'next'};
    else show = {type: detail + '.error', error_code: 'thread_not_found'};
    fireEvent.press(screen.getByTestId('questions-feedback-open'));
    fireEvent.changeText(screen.getByTestId('questions-feedback-input'), 'Revise the heading');
    fireEvent.press(screen.getByTestId('questions-feedback-send'));
    await waitFor(() => expect(frames(detail).length).toBeGreaterThan(reads));
    await tick(100);
    if (mode === 'handoff') {
      expect(frames('prompt.answer')).toEqual([expect.objectContaining({question_id:link.questionId, text:'Revise the heading'})]);
      return;
    }
    expect(frames('prompt.answer')).toEqual([]);
    expect(mockStore.snapshot().entries).toContainEqual(expect.objectContaining({error: 'thread_question_changed',
      frame: expect.objectContaining({text:'Revise the heading'})}));
    const present = (testID: string) => !!screen.queryByTestId(testID, {includeHiddenElements:true});
    expect({review:present('questions-review'), history:present('transcript-list'), composer:present('composer-input')})
      .toEqual({review:false, history:mode === 'moved', composer:mode === 'moved'});
    if (mode !== 'registered denial') expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Unsubmitted draft');
  });

  async function holdOverlappingDenial() {
    const type = 'thread_ledger.thread.status';
    const before = stream.voiceTransportSnapshot();
    const held = stream.readThreadLedger({type, thread_id}, 'held-status').catch(error => error);
    statusResponse = {type:type+'.error', error_code:'thread_not_found'};
    await expect(stream.readThreadLedger({type, thread_id}, 'fast-status')).rejects.toMatchObject({code:'thread_not_found'});
    statusResponse = undefined;
    return (error_code: string) => {
      const {scopeGeneration, socketGeneration} = stream.voiceTransportSnapshot();
      expect([scopeGeneration, socketGeneration]).toEqual([before.scopeGeneration, before.socketGeneration]);
      socket.message({type:type+'.error', request_id:'held-status', thread_id, error_code});
      return held;
    };
  }

  test('an overlapping status refusal cancels a reopened V2 append at claim', async () => {
    const deny = await holdOverlappingDenial();
    const actual = await stream.readThreadLedger({type:detail, thread_id, append_protocol:'composite_v2'}, 'reopen');
    const viewed = {show:decodeThreadShow(actual, thread_id)!, ...stream.voiceTransportSnapshot()};
    const binding = await stream.createThreadSendBinding(() => viewed, thread_id);
    const intent = {threadId:thread_id, requestId:'save-after-reopen', input:'Preserved text', protocol:'composite_v2' as const};
    let refusal: Promise<unknown> | undefined;
    await binding.coordinator.send(intent, entry => {
      if (entry.transportStarted && !refusal) refusal = deny('thread_disabled');
    }).catch(() => undefined);
    expect(await refusal).toMatchObject({code:'thread_disabled'});
    expect(frames(append)).toEqual([]);
    expect(mockStore.snapshot().threadIntents.map(entry => entry.intent.input)).toContain(intent.input);
  });

  test.each([
    ['saved', 'show'], ['saved', 'timeline'], ['saved', 'unregistered'], ['registered', 'show'],
    ['saved', 'allowed'], ['registered', 'allowed'], ['saved', 'overlap'], ['registered', 'overlap'],
  ])('late feedback status after %s link poll (%s)', async (route, read) => {
    mockJourney = true;
    const deny = read === 'overlap' ? await holdOverlappingDenial() : undefined;
    const link = seedReview();
    if (route === 'registered') show = {...show, chat: lead};
    const session = {stream_id: lead.stream_id, session_generation: lead.generation, host:'hostc',
      provider:'codex', session_name:'fixture-planner', bootstrap_state:'ready', online:true};
    socket.message({type:'snapshot', sessions:[session], events:[{...session, session_id:lead.stream_id,
      daemon_seq:3, kind:'ASSIST', timestamp:entry(3, '').happened_at, text:'Planner response'}]});
    mockRouteParams = {threadId: thread_id};
    render(<ThreadRoute/>);
    await screen.findByTestId('questions-review');
    fireEvent.changeText(input(), 'Unsubmitted draft');
    await tick(13_800);
    fireEvent.press(await screen.findByTestId('questions-feedback-open'));
    fireEvent.changeText(screen.getByTestId('questions-feedback-input'), 'Original feedback');
    const sendFrame = socket.send.bind(socket);
    let held: Record<string, unknown> | undefined;
    jest.spyOn(socket, 'send').mockImplementation(raw => {
      const frame = JSON.parse(raw);
      if (frame.type !== 'prompt.status' || held) return sendFrame(raw);
      socket.sent.push(held = frame);
    });
    fireEvent.press(screen.getByTestId('questions-feedback-send'));
    await waitFor(() => expect(held).toBeDefined());
    expect(held!.question_id).toBe(link.questionId);
    if (deny) await act(async () => {
      expect(await deny('thread_public_read_unauthorized')).toMatchObject({code:'thread_public_read_unauthorized'});
    });
    const reads = frames(detail).length;
    if (read === 'unregistered') show = {...capable, state:'unregistered'};
    else if (read === 'timeline') timelineReply = () => ({type:'thread_ledger.timeline.error', error_code:'thread_not_found'});
    else if (read === 'show') show = {type:detail + '.error', error_code:'thread_not_found'};
    if (!deny) {
      await tick(1500);
      expect(frames(detail).length).toBeGreaterThan(reads);
    }
    expect(frames('prompt.answer')).toEqual([]);
    const visible = ['questions-review', 'transcript-list', 'composer-input'].map(id =>
      !!screen.queryByTestId(id, {includeHiddenElements:true}));
    const beforeLate = mockStore.snapshot().entries;
    await act(async () => socket.message({type:'prompt.status.ok', ok:true, question, request_id:held!.request_id}));
    await tick(100);
    if (read === 'allowed') {
      expect(visible).toEqual([true, true, true]);
      expect(frames('prompt.answer')).toEqual([expect.objectContaining({question_id:link.questionId, text:'Original feedback'})]);
      return;
    }
    expect(frames('prompt.answer')).toEqual([]);
    expect(visible).toEqual([false, false, false]);
    if (route === 'saved') expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Unsubmitted draft');
    expect(beforeLate).toContainEqual(expect.objectContaining({kind:'thread_prompt_answer', error:'thread_question_changed',
      frame:expect.objectContaining({text:'Original feedback'})}));
    show = {...capable, title:planner, lead, lead_qualifies:true};
    await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); welcome(); });
    await tick(100);
    expect(frames('prompt.answer')).toEqual([]);
  });

  test('an initial show cannot restore access after another read was denied', async () => {
    const sendFrame = socket.send.bind(socket);
    jest.spyOn(socket, 'send').mockImplementation(raw => {
      const frame = JSON.parse(raw);
      if (frame.type === detail) socket.sent.push(frame);
      else sendFrame(raw);
    });
    mockRouteParams = {threadId:thread_id};
    render(<ThreadRoute/>);
    await waitFor(() => expect(frames(detail)).toHaveLength(1));
    const type = 'thread_ledger.thread.status';
    statusResponse = {type:type+'.error', error_code:'thread_not_found'};
    await act(async () => {
      await stream.readThreadLedger({type, thread_id}, 'other-read').catch(() => null);
      socket.message({...show, request_id:frames(detail)[0].request_id});
    });
    await tick(100);
    expect(screen.queryByTestId('composer-input')).toBeNull();
    expect(screen.queryByTestId('transcript-list')).toBeNull();
    expect(historyFrames()).toHaveLength(0);
  });

  test.each(['same', 'different'])('a %s thread refusal during durable feedback admission', async which => {
    const thread = seedReview();
    const type = 'thread_ledger.thread.status';
    statusResponse = {type:type+'.error', error_code:'thread_not_found'};
    const answer = stream.answerDaemonPrompt({questionId:thread.questionId, text:'Preserve this edit', thread}).catch(e => e);
    await stream.readThreadLedger({type, thread_id:which === 'same' ? thread_id : 'other'}, 'other-read').catch(() => null);
    await answer;
    expect(frames('prompt.answer')).toHaveLength(which === 'same' ? 0 : 1);
    if (which === 'same') expect(mockStore.snapshot().entries).toContainEqual(expect.objectContaining({
      kind:'thread_prompt_answer', error:'thread_question_changed', frame:expect.objectContaining({text:'Preserve this edit'}),
    }));
  });

  test('a restart retains the exact guarded answer and ignores it under another account', async () => {
    const thread = seedReview();
    answerAck = false;
    const work = stream.answerDaemonPrompt({questionId: thread.questionId, text:'Original feedback', thread});
    await waitFor(() => expect(frames('prompt.answer')).toHaveLength(1));
    const first = frames('prompt.answer')[0];
    socket.close();
    await work;
    const {credentialId, serverIdentity} = stream.voiceTransportSnapshot();
    const scope = {credentialId: credentialId!, serverIdentity};
    const diskStore = new Store(storage.io);
    await diskStore.setScope({...scope, credentialId:'another-account'});
    expect(diskStore.snapshot().entries).toHaveLength(0);
    await diskStore.setScope(scope);
    expect(diskStore.snapshot().entries).toEqual([expect.objectContaining({kind:'thread_prompt_answer', thread, id:first.request_id})]);
    mockStore = diskStore;
    answerAck = true;
    await act(async () => { await jest.advanceTimersByTimeAsync(5000); welcome(); });
    await waitFor(() => expect(frames('prompt.answer')).toEqual([first]));
    expect(frames('prompt.status')).toHaveLength(1);
    expect(mockStore.snapshot().entries).toHaveLength(0);
  });

  test.each(['moved', 'denied'])('a lost acknowledgement rechecks and retires a %s question before replay', async mode => {
    const observe = jest.fn();
    const off = require('../src/services/threadStatusContext').subscribeThreadReviewInvalidation(observe);
    const thread = seedReview();
    answerAck = false;
    const work = stream.answerDaemonPrompt({questionId: thread.questionId, text:'New wording', thread});
    await waitFor(() => expect(frames('prompt.answer')).toHaveLength(1));
    const original = frames('prompt.answer')[0];
    socket.close();
    await work;
    if (mode === 'denied') show = {type: detail + '.error', error_code: 'thread_ledger_unauthorized'};
    else question!.current_thread_id = 'other';
    await act(async () => { await jest.advanceTimersByTimeAsync(5000); welcome(); });
    off();
    await waitFor(() => expect(mockStore.snapshot().entries).toContainEqual(
      expect.objectContaining({id: original.request_id, error:'thread_question_changed'})));
    expect(frames('prompt.status')).toHaveLength(mode === 'denied' ? 0 : 1);
    expect(frames('prompt.answer')).toHaveLength(0);
    expect(observe).toHaveBeenCalledWith(thread, mode === 'denied');
  });

  async function mountJourney(route: string, mountStack?: () => void,
    protectedHome: boolean | Record<string, boolean> = false, historyLength = 2) {
    mockJourney = true;
    const home = route === 'home';
    const saved = route.startsWith('ledger');
    const stream_id = home ? require('../src/services/assistantIdentity').ASSISTANT_STREAM_ID : lead.stream_id;
    const session = { stream_id, session_generation: lead.generation, host: 'hostc', provider: 'codex',
      session_name: 'fixture-planner', bootstrap_state: 'ready', title: planner, online: true,
      ...(home && {session_kind: 'assistant_composite'}),
      ...(protectedHome && {capabilities:protectedHome === true ? {protected_home_v1:true} : protectedHome}) };
    if (route.startsWith('registered')) show = {...show, chat: lead};
    const event = (n: number, text: string) => ({ ...session, session_id: stream_id, daemon_seq: n,
      kind: n === 2 ? 'USER' : 'ASSIST', timestamp: entry(n, text).happened_at, text });
    const events = historyLength === 2 ? [event(2, 'Planner input'), event(3, 'Planner response')]
      : Array.from({length: historyLength}, (_, i) => {
        const n = i + 1;
        const long = n % 100 === 0;
        return {
          ...event(n, n === historyLength ? 'Planner response' : 'Reading ' + n + (long ? '\nGarden path'.repeat(80) : '')),
          message_id: 'reading-' + n, kind: n % 2 ? 'ASSIST' : 'USER',
          ...(long && {summary: {text: 'Short note ' + n, revision: 1}}),
        };
      });
    socket.message({ type: 'snapshot', sessions: [session], events: saved ? [] : events });
    mockRouteParams = {streamId: encodeURIComponent(stream_id), threadId: thread_id};
    const Home = require('../app/(tabs)/assistant').default;
    const Agent = jest.requireActual('../app/pentacle/session/[streamId]').default;
    if (home && mountStack) mountStack();
    else if (home) render(<Home />);
    else if (route === 'agent') render(<Agent />);
    else if (route.endsWith('link')) render(<ThreadRoute />);
    else {
      render(<ThreadsScreen />);
      fireEvent.press(await screen.findByLabelText('Open ' + planner));
    }
    await screen.findByText('Planner response');
    return {home, saved, session, stream_id, event, events};
  }

  test('two registered sends wait offline as Queued and show Sending only after dispatch', async () => {
    storage.io.now = () => Date.now();
    const { session, events } = await mountJourney('registered');
    await act(async () => socket.close());
    await tick(1500);
    for (const text of ['First blue box', 'Second blue box']) {
      fireEvent.changeText(input(), text);
      fireEvent.press(sendButton());
      await tick(1500);
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(frames('send')).toHaveLength(0);
    expect(screen.queryAllByText('Queued')).toHaveLength(2);
    expect(screen.queryByText('Sending')).toBeNull();
    expect(screen.queryByLabelText('Send now')).toBeNull();
    await act(async () => {
      socket = ThreadSocket.instances.at(-1)!;
      greet(socket);
      socket.message({ type: 'snapshot', sessions: [session], events });
    });
    await tick(2000);
    expect(frames('send')).toHaveLength(2);
    expect(screen.queryAllByText('Sending')).toHaveLength(2);
    expect(screen.queryByText('Queued')).toBeNull();
    await act(async () => socket.close());
    await tick(1500);
    expect(screen.queryByText('Queued')).toBeNull();
    expect(screen.queryByText('Sent')).toBeNull();
  });

  test('registered thread history does not certify an unmatched client echo', async () => {
    const { event } = await mountJourney('registered');
    const other = { ...event(4, 'Another client'), kind: 'USER', optimistic_id: 'other-client',
      client_origin: true, request_id: 'other-send', receipt_id: 'other-receipt',
      receipt_state: 'accepted', receipt_delivery: 'accepted' };
    await act(async () => socket.message({ type: 'chat.event', event: other }));
    await screen.findByText(other.text);
    expect(screen.queryByTestId('user-send-sent')).toBeNull();
  });

  test('two registered sends keep their own receipts when echoed during the same visit', async () => {
    storage.io.now = () => Date.now();
    const { event, stream_id } = await mountJourney('registered');
    for (const [i, text] of ['First blue box', 'Second blue box'].entries()) {
      fireEvent.changeText(input(), text);
      fireEvent.press(sendButton());
      await tick(100);
      const { optimistic_id, request_id } = frames('send')[i];
      await act(async () => {
        socket.message({type:'send.result', request_id, delivery:'landed', to_stream_id:stream_id});
        socket.message({type:'chat.event', event:{...event(5+i,text), kind:'USER', optimistic_id, request_id,
          receipt_id:'receipt-' + i, receipt_state:'accepted', receipt_delivery:'accepted'}});
      });
      await tick(100);
      expect(screen.queryAllByTestId('user-send-sent').length).toBe(i + 1);
    }
  });

  test.each([
    ['accepted', 'accepted', 1], ['landed', 'landed', 1],
    ['accepted', 'committed_pending_proof', 1], ['accepted', 'proof_unavailable', 1], ['accepted', 'unproved_after_deadline', 1],
    ['not_landed', 'not_landed', 0], ['accepted', 'not_landed', 0], ['unknown', 'unknown', 0],
  ] as const)('registered thread history uses the %s receipt with %s delivery', async (state, delivery, expected) => {
    const { event } = await mountJourney('registered');
    const own = { ...event(4, 'Confirmed from this phone'), kind: 'USER', optimistic_id: 'local-four',
      request_id: 'send-four', receipt_id: 'receipt-four', receipt_state: state, receipt_delivery: delivery };
    await act(async () => socket.message({ type: 'chat.event', event: own }));
    await screen.findByText(own.text);
    expect(screen.queryAllByTestId('user-send-sent').length).toBe(expected);
  });

  const expectHistoryReads = (...cursors: (ThreadTimelineKey | null | undefined)[]) => {
    expect(historyFrames().map(({thread, full, after_key}) => [thread, full, after_key]))
      .toStrictEqual(cursors.map(key => [thread_id, true, key]));
  };

  describe('earlier history evidence', () => {
    const button = 'Load earlier messages';
    // A clipped button can be hidden from accessibility and still be mounted.
    const expectAbsent = () => {
      expect(screen.queryAllByText(/^Load(?:ing)? (?:\d+ )?earlier messages$/, {includeHiddenElements: true}).length).toBe(0);
    };

    test('no offer while opening or after an empty ledger answer', async () => {
      timeline = undefined;
      render(<ThreadsScreen initialThreadId={thread_id} />);
      await screen.findByLabelText('Opening thread');
      await waitFor(() => expect(historyFrames()).toHaveLength(1));
      expectAbsent();
      await act(async () => socket.message({...asPage([]), has_more: false, request_id: historyFrames()[0].request_id}));
      await screen.findByTestId('transcript-list');
      expectAbsent();
    });

    test.each(['missing', 'negative', 'malformed'])('a single saved message with %s evidence has no offer', async mode => {
      timeline = {...asPage([entry(1, 'The only message')]),
        ...(mode === 'missing' ? {} : {has_more: mode === 'negative' ? false : 'true'})};
      await openPlanner();
      expect(screen.getByText('The only message')).toBeTruthy();
      expectAbsent();
    });

    test('a confirmed page stays busy once and ends on a nonempty final page', async () => {
      timeline = {...asPage([reply(3, 'The latest reply')]), has_more: true};
      await openPlanner();
      reachEarlierButton();
      const anchor = rows()[0].id;
      const cursor = timeline.next_key;
      timeline = undefined;
      fireEvent.press(screen.getByLabelText(button));
      const loading = await screen.findByLabelText('Loading earlier messages');
      expect(loading.props.accessibilityState).toMatchObject({busy: true, disabled: true});
      fireEvent.press(loading);
      expect(historyFrames().map(frame => frame.after_key)).toEqual([undefined, cursor]);
      await act(async () => socket.message({...asPage([entry(1, 'The first message')]), has_more: false,
        request_id: historyFrames()[1].request_id}));
      expect(rows().map(row => row.text)).toEqual(['The latest reply', 'The first message']);
      expect(rows()[0].id).toBe(anchor);
      expect(listProps().maintainVisibleContentPosition).toMatchObject({minIndexForVisible: 0});
      expectAbsent();
    });

    test('refresh at the same cursor can grant and withdraw the offer', async () => {
      const head = asPage([entry(2, 'Same message')]);
      timeline = {...head, has_more: false};
      await openPlanner();
      expectAbsent();
      timeline = {...head, has_more: true};
      await filed();
      expect(screen.getByLabelText(button)).toBeTruthy();
      timeline = head;
      await filed();
      expect(screen.getByText('Same message')).toBeTruthy();
      expectAbsent();
    });

    test('a shorter final head replaces both saved pages on the same binding', async () => {
      const kept = entry(4, 'Retained input');
      const head = withEarlier([kept, reply(3, 'Old reply'), entry(2, 'Old input')]);
      timeline = head;
      await openPlanner();
      reachEarlierButton();
      timeline = withEarlier([reply(1, 'Cached tail')]);
      await act(async () => fireEvent.press(screen.getByLabelText(button)));
      expectHistoryReads(undefined, head.next_key);
      expect(rows().map(row => row.text)).toEqual([kept.text, 'Old reply', 'Old input', 'Cached tail']);
      expect(screen.getByLabelText(button)).toBeTruthy();

      // Only the revision changes. The next access check reads the head, before the whole-window poll.
      timeline = {...asPage([reply(5, 'Fresh reply'), kept]), has_more: false};
      await filed();
      expectHistoryReads(undefined, head.next_key, undefined);
      expect(rows()[0].text).toBe('Fresh reply');
      expectAbsent();
      expect(rows().map(row => row.text)).toEqual(['Fresh reply', kept.text]);
    });

    test('a legacy cursor still pages once by drag without advertising a button', async () => {
      const head = asPage(Array.from({length: 20}, (_, i) => entry(21 - i, 'Message ' + (21 - i))));
      timelineReply = frame => frame.after_key ? asPage([entry(1, 'First message')]) : head;
      await openPlanner();
      const before = rows().map(row => row.id);
      readEarlier(700);
      fireEvent(screen.getByTestId('transcript-list'), 'scrollBeginDrag', {nativeEvent: {contentOffset: {x: 0, y: 700}}});
      readEarlier(1100);
      reachEarlierButton();
      await waitFor(() => expect(rows().at(-1)?.text).toBe('First message'));
      expect(historyFrames().map(frame => frame.after_key)).toEqual([undefined, head.next_key]);
      expect(rows().slice(0, -1).map(row => row.id)).toEqual(before);
      expectAbsent();
    });

    test.each(['home', 'registered'])('%s reveals already loaded rows and then stops', async route => {
      timeline = asPage([]);
      await mountJourney(route, undefined, false, 18);
      await tick(300);
      reachEarlierButton();
      fireEvent.press(screen.getByLabelText('Load 2 earlier messages'));
      await tick(300);
      const list = screen.UNSAFE_getAllByType(FlatList).find(view => view.props.testID === 'transcript-list')!;
      expect(list.props.data.at(-1)?.text).toBe('Reading 1');
      expectAbsent();
    });

    test('a full native Home answer alone does not prove another page', async () => {
      const {stream_id, session, events, event} = await mountJourney('home');
      await liveFor(1100, events);
      const all = [event(1, 'First native message'), ...events];
      await act(async () => {
        const done = stream.requestStreamEvents(stream_id, all.length);
        const read = frames('request_stream_events').at(-1)!;
        expect(read.limit).toBe(all.length);
        socket.message({type: 'request_stream_events.ok', stream_id, session_generation: session.session_generation,
          request_id: read.request_id, events: all, complete: true});
        await done;
      });
      await screen.findByText('First native message');
      expectAbsent();
    });
  });

  describe('earlier history evidence native terminal', () => {
    const button = 'Load earlier messages';
    const lastRead = () => frames('request_stream_events').at(-1)!;

    test.each(['direct', 'chunked'])('%s confirmation opens a short page and the last answer removes it', async mode => {
      const {stream_id, session, events, event} = await mountJourney('home');
      await liveFor(1100, events);
      const scope = {stream_id, session_generation: session.session_generation};
      let done!: ReturnType<typeof stream.requestStreamEvents>;
      act(() => { done = stream.requestStreamEvents(stream_id, 10); });
      const {request_id} = lastRead();
      if (mode === 'chunked') {
        await act(async () => socket.message({...scope, type: 'request_stream_events.chunk',
          request_id, events, complete: false, has_more: true}));
        await tick(100);
        expect(screen.queryByLabelText(button)).toBeNull();
      }
      await act(async () => {
        socket.message({...scope, type: 'request_stream_events.ok', request_id,
          events: mode === 'direct' ? events : [], complete: true, has_more: true});
        await done;
      });
      fireEvent.press(await screen.findByLabelText(button));
      const older = lastRead();
      expect(older.before_daemon_seq).toBe(2);
      await act(async () => socket.message({...scope, type: 'request_stream_events.ok',
        request_id: older.request_id, events: [event(1, 'First native input')], complete: true, has_more: false}));
      await tick(300);
      expect(screen.getByText('First native input')).toBeTruthy();
      expect(screen.queryByLabelText(button)).toBeNull();
    });

    test.each(['limited', 'incomplete', 'different generation'])('ignores a positive bit on a %s answer', async mode => {
      const {stream_id, session, events} = await mountJourney('home');
      await liveFor(1100, events);
      await act(async () => {
        const done = stream.requestStreamEvents(stream_id, 10);
        socket.message({type: 'request_stream_events.ok', stream_id, request_id: lastRead().request_id,
          session_generation: mode === 'different generation' ? 'other-generation' : session.session_generation,
          complete: mode !== 'incomplete', history_limited: mode === 'limited', has_more: true, events});
        await done;
      });
      await tick(100);
      expect(screen.getByText('Planner response')).toBeTruthy();
      expect(screen.queryByLabelText(button)).toBeNull();
    });
  });

  test.each(['home', 'registered'])('reading 461 rows in %s can pass a clipped history button during arrivals', async route => {
    timeline = asPage([]);
    const {event} = await mountJourney(route, undefined, false, 461);
    await tick(300);
    const list = () => screen.UNSAFE_getAllByType(FlatList).find(view => view.props.testID === 'transcript-list')!.props;
    const ids = () => list().data.map((row: {id: string}) => row.id);
    const move = (y: number) => fireEvent.scroll(screen.getByTestId('transcript-list'), {
      nativeEvent: {contentOffset: {x: 0, y}, contentSize: {width: 402, height: 9600},
        layoutMeasurement: {width: 402, height: 600}},
    });
    const drag = (y: number) => fireEvent(screen.getByTestId('transcript-list'), 'scrollBeginDrag',
      {nativeEvent: {contentOffset: {x: 0, y}}});
    const release = (y: number) => fireEvent(screen.getByTestId('transcript-list'), 'scrollEndDrag',
      {nativeEvent: {contentOffset: {x: 0, y}}});
    // Begin three pages into the retained history. The button still works without a drag.
    for (let page = 0; page < 3; page++) {
      move(9000);
      fireEvent.press(screen.getByLabelText('Load 48 earlier messages'));
      await tick(300);
    }
    const before = ids();
    const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    try {
      move(8200);
      drag(8200);
      move(8740);
      move(9000);
      move(8848); // A 152 point snap back must not be able to strand the reader.
      await tick(300);
      for (let i = 1; i <= 6; i++) {
        await act(async () => socket.message({type: 'chat.event', event: event(461 + i, 'New reply ' + i)}));
      }
      move(8900);
      release(8900);
      await tick(300);
      const after = ids();
      const first = after.indexOf(before[0]);
      expect(first).toBeGreaterThan(0);
      expect(after.slice(first, first + before.length)).toEqual(before);
      expect(after.length - first - before.length).toBe(48);
      expect(list().maintainVisibleContentPosition).toMatchObject({minIndexForVisible: 0});
      expect(scroll).not.toHaveBeenCalledWith(expect.objectContaining({offset: 0}));
      expect(frames('send')).toHaveLength(0);
    } finally { scroll.mockRestore(); }
  });

  describe('registered linked history', () => {
    const home = assistantVoiceOrigin().stream_id;
    const prompt = (n: number, text: string) => ({
      ...entry(n, text), subject_stream: home, opening_words: text, pointer: { route_id: 'home-' + n },
    });
    const publication = (n: number, text: string, author: string) => ({
      ...reply(n, text), subject_stream: home, author, opening_words: text, pointer: { publication_key: 'planner-' + n },
    });
    const texts = () => rows().map(row => row.text);
    const native = ['Planner response', 'Planner input'];
    const load = () => act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));

    const absorbed = (n: number, text: string, kind = 'direct_message', stream = 'local:earlier') => ({
      ...entry(n, text), subject_kind: kind, entry_kind: kind, subject_stream: stream, subject_id: '42',
      author: kind === 'direct_reply' ? stream : 'operator', opening_words: 'Same opening', pointer: {},
    });

    test('merged history shows only proven foreign turns once and drops them on denial', async () => {
      const question = absorbed(1, 'Same opening\nLake');
      const answer = absorbed(4, 'A boat.', 'direct_reply');
      const other = absorbed(5, 'Same opening\nForest', 'direct_message', 'local:other');
      timeline = asPage([prompt(6, 'From Home'), other, answer, question,
        { ...absorbed(0, 'Compact'), subject_id: 'a', full_text: false },
        { ...absorbed(-1, 'Missing'), subject_id: 'b', source_missing: true },
        { ...absorbed(-2, 'Mismatched'), subject_id: 'c', entry_kind: 'publication' },
        absorbed(-3, 'Unattributed', 'direct_reply', ''),
        absorbed(-4, 'Native duplicate', 'direct_message', lead.stream_id)]);
      const {events} = await mountJourney('registered');
      await tick(100);
      expect(texts()).toEqual(['From Home', other.text, answer.text, ...native, question.text]);
      expect(new Set(rows().map(row => row.id)).size).toBe(6);
      expect(rows()[2]).toMatchObject({label: answer.author, threadRequestId: undefined});
      timelineReply = () => ({type: history + '.error', error_code: 'thread_not_found'});
      await liveFor(15_000, events);
      expect(screen.queryByText(/Same opening|A boat|From Home/)).toBeNull();
      expect(frames('send')).toHaveLength(0);
    });

    test('merged history rechecks a clipped direct-only page during a pending send', async () => {
      const head = withEarlier([prompt(4, 'Latest')]);
      const question = absorbed(0, 'Earlier input');
      const answer = absorbed(1, 'Older reply', 'direct_reply');
      let older: ThreadTimelineEntry[] = [answer, question];
      timelineReply = frame => frame.after_key ? {...asPage(older), has_more: false} : head;
      const {session, events} = await mountJourney('registered');
      await tick(100);
      expectHistoryReads(undefined, undefined, head.next_key);
      reachEarlierButton();
      await load();
      expect(texts()).toEqual(['Latest', ...native, answer.text, question.text]);
      expect(frames('send')).toHaveLength(0);
      await liveFor(13_000, events);
      storage.io.now = () => Date.now();
      fireEvent.changeText(input(), 'Keep going');
      fireEvent.press(sendButton());
      await tick(100);
      older = [{...answer, source_missing: true}, question];
      await liveFor(2_000, events);
      expect(texts()).toEqual(['Keep going', 'Latest', ...native, question.text]);
      expect(frames('send')).toEqual([expect.objectContaining({
        host: session.host, session_name: session.session_name, text: 'Keep going',
      })]);
      expect(frames(append)).toHaveLength(0);
    });

    test.each([false, true])('earlier history evidence for a registered linked page with has_more %s', async more => {
      const first = asPage([prompt(1, 'Linked input')]);
      // Opening reads the newest page twice for one thread and scope. The first read
      // precedes every native row. The second starts at the first native timestamp.
      const linked: typeof import('../src/components/threads/useLinkedHistory') =
        require('../src/components/threads/useLinkedHistory');
      const hook = jest.spyOn(linked, 'useLinkedHistory');
      const reads: {frame: Record<string, any>; source: Parameters<typeof linked.useLinkedHistory>[0];
        oldest: number; shows: number}[] = [];
      timelineReply = frame => {
        const [source, oldest] = hook.mock.calls.at(-1) ?? [undefined, NaN];
        const shows = frames(detail).filter(request => request.thread_id === thread_id).length;
        reads.push({frame, source, oldest, shows});
        return frame.after_key
          ? {...asPage([prompt(0, 'First linked input')]), has_more: false}
          : {...first, has_more: more};
      };
      // Count each kind of request. toEqual accepts an extra undefined cursor.
      const newest = () => historyFrames().filter(frame => frame.after_key === undefined);
      const older = () => historyFrames().filter(frame => frame.after_key !== undefined);
      try {
        const {events} = await mountJourney('registered');
        await tick(100);
        expect(texts()).toEqual([...native, 'Linked input']);
        expect(reads).toHaveLength(2);
        expect(newest()).toHaveLength(2);
        expect(older()).toHaveLength(0);
        const [opening, fromFirstNative] = reads;
        expect(opening.oldest).toBe(Infinity);
        expect(fromFirstNative.oldest).toBe(Math.min(...events.map(event => Date.parse(event.timestamp))));
        reachEarlierButton();
        // Reaching the oldest edge sends no history request, newest or older.
        expect(reads).toHaveLength(2);
        expect(newest()).toHaveLength(2);
        expect(older()).toHaveLength(0);
        if (more) {
          await load();
          expect(texts()).toEqual([...native, 'Linked input', 'First linked input']);
          // One tap sends one older request from the cursor of the newest page.
          expect(older()).toHaveLength(1);
          expect(older()[0].after_key).toEqual(first.next_key);
        }
        expect(newest()).toHaveLength(2);
        expect(historyFrames().map(frame => frame.after_key !== undefined)).toStrictEqual(more ? [false, false, true] : [false, false]);
        // One authorized detail, thread and scope served every request.
        expect(reads.map(row => row.frame)).toStrictEqual(historyFrames());
        const bound = opening.source;
        expect(bound?.scope).toBeDefined();
        expect(bound?.refresh).toBeDefined();
        expect(reads.map(({frame, source, shows}) => ({
          request: frame.thread, thread: source?.threadId, scope: source?.scope === bound?.scope,
          timeline: source?.timeline === bound?.timeline, refresh: source?.refresh === bound?.refresh, shows,
        }))).toStrictEqual(reads.map(() => ({
          request: thread_id, thread: thread_id, scope: true, timeline: true, refresh: true, shows: 1,
        })));
        expect(screen.queryAllByText('Load earlier messages', {includeHiddenElements: true}).length).toBe(0);
      } finally {
        hook.mockRestore();
      }
    });

    test.each(['ineligible', 'eligible'])('earlier history evidence for a clipped final page with an %s row', async kind => {
      const head = withEarlier([prompt(4, 'Linked head')]);
      const older = prompt(1, 'Earlier input');
      const row = kind === 'eligible' ? older : {...older, subject_stream: 'thread:' + thread_id};
      timelineReply = frame => frame.after_key ? {...asPage([row]), has_more: false} : head;
      await mountJourney('registered');
      await tick(100);
      // The second newest read covers the native boundary and probes one page beyond it.
      expectHistoryReads(undefined, undefined, head.next_key);
      reachEarlierButton();
      expectHistoryReads(undefined, undefined, head.next_key);
      expect(texts()).toEqual(['Linked head', ...native]);
      if (kind === 'eligible') {
        await load();
        expectHistoryReads(undefined, undefined, head.next_key, head.next_key);
        expect(texts()).toEqual(['Linked head', ...native, older.text]);
      }
      expect(screen.queryAllByText(/^Load(?:ing)? (?:\d+ )?earlier messages$/, {includeHiddenElements: true}).length).toBe(0);
    });

    test.each(['desk', 'lead', 'handback'])('interleaves the %s exchange once and keeps native sends', async route => {
      const desk = 'hostc:desk';
      const author = route === 'lead' ? lead.stream_id : desk;
      const media = route === 'desk' ? { attachments: [mockImage] } : { voice: { duration_s: 15 } };
      const question = { ...prompt(1, 'Which paper?'), ...media };
      const ack = publication(2.5, 'Checking.', route === 'desk' ? desk : lead.stream_id);
      const final = publication(4, 'Use linen.', author);
      timeline = asPage([final, { ...entry(3, 'Unrelated'), subject_stream: 'thread:' + thread_id },
        { ...ack, happened_at: '2026-01-01T00:02:30.000Z' }, question,
        { ...prompt(0, 'Withdrawn'), source_missing: true }, { ...prompt(-1, 'Preview'), full_text: false },
        { ...prompt(-2, 'Delivery'), subject_kind: 'delivery', entry_kind: 'delivery' }]);
      const { session, event } = await mountJourney('registered');
      if (route !== 'desk') {
        const id = 'thread-lead:' + 'a'.repeat(64);
        await act(async () => socket.message({type: 'chat.event', event: {
          ...event(5, '[pentacle-notice:' + id + ']\nWhich paper?'), kind: 'USER',
          message_envelope: { schema_version: 1, kind: 'notice_marker', id },
        }}));
      }
      await tick(100);
      expect(texts()).toEqual(['Use linen.', native[0], 'Checking.', native[1], 'Which paper?']);
      expect(rows()[0]).toMatchObject({ label: author, threadSourcePointer: final.pointer });
      expect(rows().at(-1)).toMatchObject({ label: 'operator', ...media });
      expect(new Set(rows().map(row => row.id)).size).toBe(5);
      expect(historyFrames()[0]).toMatchObject({ thread: thread_id, full: true });
      expect(frames('send')).toHaveLength(0);
      storage.io.now = () => Date.now();
      fireEvent.changeText(input(), 'Use the larger size');
      fireEvent.press(sendButton());
      await tick(100);
      expect(frames('send')).toEqual([expect.objectContaining({
        host: session.host, session_name: session.session_name, text: 'Use the larger size',
      })]);
      for (const verb of [append, legacy, start, 'prompt.answer']) expect(frames(verb)).toHaveLength(0);
    });

    test('rechecks older pages at the same revision and discards a late tap at the same cursor', async () => {
      const head = publication(4, 'Planner response', lead.stream_id);
      const old = prompt(1, 'Old link');
      const boundary = prompt(0, 'Still linked');
      let older = [old, boundary];
      let held: Record<string, unknown> | undefined;
      timelineReply = frame => {
        if (!frame.after_key) return asPage([head]);
        if (frame.after_key[1] === head.subject_id) return withEarlier(older);
        held = frame;
        return undefined;
      };
      const {events} = await mountJourney('registered link');
      await tick(100);
      expect(texts()).toEqual(['Planner response', ...native]);
      const anchor = rows()[1].id;
      reachEarlierButton();
      await load();
      expect(texts()).toEqual(['Planner response', ...native, 'Old link', 'Still linked']);
      await liveFor(13_000, events);
      await load();
      expect(held?.after_key).toEqual(cursor(boundary));
      older = [boundary];
      await liveFor(2_000, events);
      expect(texts()).toEqual(['Planner response', ...native, 'Still linked']);
      await act(async () => socket.message({ ...asPage([prompt(-1, 'Late link')]), request_id: held!.request_id }));
      expect(texts()).toEqual(['Planner response', ...native, 'Still linked']);
      expect(rows()[1].id).toBe(anchor);
      expect(listProps().maintainVisibleContentPosition).toMatchObject({ minIndexForVisible: 0 });
      expect(frames('send')).toHaveLength(0);
    });

    test.each(['denial', 'wrong thread', 'reconnect'])('retires linked content on %s', async reason => {
      timeline = asPage([prompt(1, 'Previously visible')]);
      const {session, events} = await mountJourney('registered');
      await tick(100);
      expect(texts()).toEqual([...native, 'Previously visible']);
      if (reason === 'reconnect') {
        await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
        expect(screen.queryByText('Previously visible')).toBeNull();
        timeline = asPage([]);
        await act(async () => { welcome(); socket.message({type: 'snapshot', sessions: [session], events}); });
        await screen.findByText('Planner response');
        await waitFor(() => expect(historyFrames().length).toBeGreaterThan(0));
        expect(texts()).toEqual(native);
      } else {
        timelineReply = () => reason === 'denial' ? {type: history + '.error', error_code: 'thread_not_found'}
          : {...asPage([prompt(1, 'Other thread')]), thread_id: wire.list.threads[1].thread_id};
        await liveFor(15_000, events);
        expect(screen.queryByText('Previously visible')).toBeNull();
        expect(screen.queryByText('Other thread')).toBeNull();
      }
      expect(frames('send')).toHaveLength(0);
    });

    test('covers every native boundary tie and drops a grouped answer without touching native state', async () => {
      const first = { ...prompt(2, 'First tie'), subject_id: 'a' };
      const second = { ...prompt(2, 'Second tie'), subject_id: 'b' };
      const third = { ...prompt(2, 'Third tie'), subject_id: 'c' };
      const grouped = publication(5, 'Both sizes fit', lead.stream_id);
      let head = [grouped, first];
      timelineReply = frame => {
        if (!frame.after_key) return asPage(head);
        if (frame.after_key[1] === 'a') return asPage([second]);
        if (frame.after_key[1] === 'b') return asPage([third, prompt(1, 'Outside this window')]);
        return asPage([]);
      };
      const {events, stream_id} = await mountJourney('registered');
      await tick(100);
      expect(texts()).toEqual([grouped.text, ...native, first.text, second.text, third.text]);
      expect(historyFrames().some(frame => frame.after_key && JSON.stringify(frame.after_key) === JSON.stringify(cursor(second)))).toBe(true);
      const ids = rows().slice(1).map(row => row.id);
      const summary = () => stream.getPentacleStreamState().sessions.find(s => s.stream_id === stream_id)?.last_text;
      await liveFor(1000, events);
      const previous = summary();
      const notifications = stream.getPentacleStreamState().notifications.length;
      readEarlier();
      // The service no longer returns the answer after a parent is corrected.
      head = [publication(6, 'Different answer', lead.stream_id), first];
      await liveFor(15_000, events);
      expect(texts()).toEqual(['Different answer', ...native, first.text, second.text, third.text]);
      expect(rows().slice(1).map(row => row.id)).toEqual(ids);
      expect(latest()).toBeTruthy();
      expect(summary()).toBe(previous);
      expect(stream.getPentacleStreamState().notifications).toHaveLength(notifications);
      expect(stream.getPentacleStreamState().events.some(row => row.text === 'Different answer')).toBe(false);
      expect(screen.queryByTestId('thread-reply-' + thread_id)).toBeNull();
      expect(frames('send')).toHaveLength(0);
    });

    test('retires the open photo after a failed timeline read and leaves the native chat usable', async () => {
      const { ChatMessageRow } = require('../src/components/chat/Chat');
      const { ImageViewerModal } = require('../src/components/ImageViewerModal');
      timeline = asPage([{ ...prompt(1, 'Photo'), attachments: [mockImage] }]);
      const {events} = await mountJourney('registered');
      await tick(100);
      const photo = screen.UNSAFE_getAllByType(ChatMessageRow).find(row => row.props.item.text === 'Photo')!;
      expect(photo.props.readOnly).toBe(true);
      act(() => photo.props.onPressAttachment('fixture', 0));
      const gallery = () => screen.UNSAFE_getByType(ImageViewerModal).props.gallery;
      expect(gallery().images[0].attachment.key).toBe(mockImage.key);
      timelineReply = () => ({type: history + '.error', error_code: 'thread_ledger_unavailable'});
      await liveFor(15_000, events);
      expect(gallery()).toBeNull();
      expect(texts()).toEqual(native);
      expect(input()).toBeTruthy();
    });

    test('returning to the foreground requires a fresh timeline even on the same connection', async () => {
      const { AppState } = require('react-native');
      const changed = new Set<(state: string) => void>();
      const original = AppState.addEventListener;
      AppState.addEventListener = (_type: string, listener: (state: string) => void) => {
        changed.add(listener);
        return { remove: () => changed.delete(listener) };
      };
      const transition = (state: string) => act(async () => { for (const listener of [...changed]) listener(state); });
      try {
        timeline = asPage([prompt(1, 'Old photo caption')]);
        await mountJourney('registered');
        await tick(100);
        expect(texts()).toEqual([...native, 'Old photo caption']);
        const connection = socket;
        await transition('background');
        let held: Record<string, any> | undefined;
        timelineReply = frame => { held = frame; return undefined; };
        await transition('active');
        await tick(100);
        expect(socket).toBe(connection);
        expect(held?.thread).toBe(thread_id);
        expect(texts()).toEqual(native);
        await act(async () => socket.message({ ...asPage([prompt(1, 'Current caption')]), request_id: held!.request_id }));
        expect(texts()).toEqual([...native, 'Current caption']);
      } finally { AppState.addEventListener = original; }
    });

    test.each(['unsupported', 'combined', 'lead removed'])('never keeps stale rows after the thread changes (%s)', async reason => {
      timeline = asPage([prompt(1, 'Previously authorized')]);
      const {events} = await mountJourney('registered');
      await tick(100);
      expect(texts()).toEqual([...native, 'Previously authorized']);
      if (reason === 'unsupported') {
        timelineReply = () => ({type: history + '.error', error_code: 'unsupported'});
      } else if (reason === 'combined') {
        const other = wire.list.threads[1].thread_id;
        show = { ...show, state: 'finished', canonical_thread_id: other, merged_into: other };
      } else {
        show = { ...capable, title: planner };
        timeline = asPage([entry(4, 'Saved conversation')]);
      }
      await liveFor(15_000, events);
      expect(screen.queryByText('Previously authorized')).toBeNull();
      if (reason === 'unsupported') expect(texts()).toEqual(native);
      else if (reason === 'combined') expect(screen.queryByTestId('composer-input')).toBeNull();
      else expect(texts()).toEqual(['Saved conversation']);
      expect(frames('send')).toHaveLength(0);
    });

    test('a cold offline link cannot use the previously displayed exchange', async () => {
      timeline = asPage([prompt(1, 'Before correction')]);
      await mountJourney('registered link');
      await tick(100);
      expect(texts()).toEqual([...native, 'Before correction']);
      await cleanupAsync();
      const reads = historyFrames().length;
      timeline = asPage([]);
      await act(async () => socket.close());
      render(<ThreadRoute />);
      await tick(100);
      expect(screen.queryByText('Before correction', {includeHiddenElements: true})).toBeNull();
      expect(historyFrames()).toHaveLength(reads);
    });

    test('a delayed page cannot supply a replacement lead generation', async () => {
      let held: Record<string, any> | undefined;
      const first = prompt(1, 'Original generation');
      timelineReply = frame => {
        if (!frame.after_key) return withEarlier([first]);
        held = frame;
        return undefined;
      };
      const {events, session} = await mountJourney('registered');
      await liveFor(13_000, events);
      reachEarlierButton();
      await load();
      expect(held?.after_key).toEqual(cursor(first));
      const stale = held!;
      const replacement = { ...lead, generation: 'new-generation' };
      show = { ...show, lead: replacement, chat: replacement };
      timelineReply = () => asPage([prompt(1, 'Current generation')]);
      await liveFor(2_000, events);
      const current = { ...session, session_generation: replacement.generation };
      await act(async () => socket.message({ type: 'snapshot', sessions: [current], events: events.map(row => ({...row, ...current})) }));
      await screen.findByText('Current generation');
      await act(async () => socket.message({ ...asPage([prompt(0, 'Obsolete generation')]), request_id: stale.request_id }));
      expect(screen.queryByText('Obsolete generation')).toBeNull();
      expect(screen.getByText('Current generation')).toBeTruthy();
      expect(frames('send')).toHaveLength(0);
    });
  });

  async function mountLinkedHome(mode: 'saved' | 'registered' = 'saved', ids: string[] = [thread_id], offPage = false, mountStack?: () => void, protectedHome: boolean | Record<string, boolean> = false) {
    const { session, stream_id, event } = await mountJourney('home', mountStack, protectedHome);
    if (mode === 'registered') {
      show = { ...show, chat: lead };
      await act(async () => socket.message({ type: 'snapshot', sessions: [session, { ...session, stream_id:lead.stream_id,
        session_kind:'agent', session_name:'fixture-handler', session_generation:lead.generation }], events: [] }));
    }
    const request = { ...event(10, 'Will this fit?'), kind:'USER', message_id:'prompt-10',
      raw:{ assistant_composite:true, thread_origin:{direction:'for', thread_ids:ids} } };
    const answer = { ...event(11, 'It fits on a phone.'), kind:'ASSIST_TEXT', publish_kind:'prose', message_id:'publication:11',
      reply_to_message_id:'prompt-10', raw:{ assistant_composite:true, publish_kind:'prose', thread_origin:{
        direction:'from', thread_id, ...(ids.length === 1 && {parent:{stream_id, daemon_seq:10, message_id:'prompt-10', preview:'Will this fit?'}}),
      }}};
    async function accept(events: unknown[]) {
      await act(async () => {
        const done = stream.requestStreamEvents(stream_id, 100, {purpose:'focused-refetch'});
        const req = frames('request_stream_events').at(-1)!;
        expect(req.include_thread_origins).toBe(true);
        socket.message({type:'request_stream_events.ok', stream_id, session_generation:session.session_generation,
          request_id:req.request_id, events});
        await done;
      });
    }
    await accept(offPage ? [answer] : [request, answer]);
    await screen.findByText('It fits on a phone.');
    return {request, answer, accept, stream_id};
  }

  // A live link for ms: pings are answered, and the reads this mock leaves open (the chat's history reads and
  // its report list) are answered as the service would, so no command timeout closes the socket.
  async function liveFor(ms: number, events: unknown[]) {
    const answered = new Set<Record<string, unknown>>();
    const heartbeat = setInterval(() => {
      socket.message({ type: 'pong' });
      for (const req of [...frames('request_stream_events'), ...frames('asset.list')]) {
        if (answered.has(req)) continue;
        answered.add(req);
        if (req.type === 'asset.list') { socket.message({type:'asset.list.ok', request_id:req.request_id, assets:[]}); continue; }
        const generation = stream.getPentacleStreamState().sessions.find(s => s.stream_id === req.stream_id)?.session_generation;
        socket.message({type:'request_stream_events.ok', stream_id:req.stream_id, session_generation:generation,
          request_id:req.request_id, events});
      }
    }, 1000);
    try { await tick(ms); } finally { clearInterval(heartbeat); }
  }

  // Exercise the real routers, including blur/refocus of the mounted chat.
  // Only the native view transition and the Expo URL adapter are synthetic.
  function threadStack(cold = false, keepTabs = false) {
    const { BaseNavigationContainer, createNavigationContainerRef, createNavigatorFactory,
      useNavigationBuilder, StackRouter, TabRouter, StackActions, CommonActions } = require('@react-navigation/core');
    let bar: any;
    function navigator(router: any) {
      return createNavigatorFactory(({children}: any) => {
        const {state, navigation, descriptors, NavigationContent} = useNavigationBuilder(router, {children});
        if (router === TabRouter) bar = {state, navigation};
        // The app's tab bar keeps every tab that was opened mounted.
        const opened = React.useRef(new Set<string>()).current;
        opened.add(state.routes[state.index].key);
        return <NavigationContent>{state.routes.map((route: any, i: number) =>
          router === TabRouter && i !== state.index && !(keepTabs && opened.has(route.key)) ? null : <View key={route.key} accessibilityElementsHidden={i !== state.index}>
            {descriptors[route.key].render()}
          </View>)}</NavigationContent>;
      })();
    }
    const Stack = navigator(StackRouter);
    const Tabs = navigator(TabRouter);
    const ref = createNavigationContainerRef();
    const path = 'pentacle/thread/[threadId]';
    const Home = require('../app/(tabs)/assistant').default;
    const Bar = () => <View testID="mounted-tab-bar"><Tabs.Navigator>
      <Tabs.Screen name="assistant" component={Home} />
      <Tabs.Screen name="threads" component={ThreadsScreen} />
    </Tabs.Navigator></View>;
    mockStack = ref;
    const push = require('expo-router').router.push;
    push.mockImplementationOnce(({pathname, params}: any) => ref.dispatch(StackActions.push(pathname.slice(1), params)));
    const initialState = cold ? {routes:[{name:path, params:{threadId:thread_id}}]} : undefined;
    const mount = () => render(<BaseNavigationContainer ref={ref} initialState={initialState}>
      <Stack.Navigator>
        <Stack.Screen name="(tabs)" component={Bar} />
        <Stack.Screen name={path} component={ThreadRoute} />
      </Stack.Navigator>
    </BaseNavigationContainer>);
    // As the tab bar does it: the press is told first, and only another tab comes to the front.
    const press = (name: string) => act(async () => {
      const {state, navigation} = bar;
      const route = state.routes.find((row: any) => row.name === name);
      const event = navigation.emit({type:'tabPress', target:route.key, canPreventDefault:true});
      if (route.key !== state.routes[state.index].key && !event.defaultPrevented)
        navigation.dispatch({...CommonActions.navigate(route.name, route.params), target:state.key});
    });
    return {ref, mount, press, pop: () => ref.dispatch(StackActions.pop())};
  }

  test.each(['before', 'after'])('ordinary home classification miss %s Back preserves the name and quote', async timing => {
    const stack = threadStack();
    await mountLinkedHome('saved', [thread_id], false, stack.mount, true);
    const original = stack.ref.getCurrentRoute().key;
    const mark = 'thread-origin-' + thread_id;
    const quote = '“Will this fit?”';
    await screen.findByText(quote);
    fireEvent.press(screen.getByTestId(mark));
    const type = 'thread_ledger.assistant.home.resolve';
    await waitFor(() => expect(frames(type)).toHaveLength(1));
    const lookup = frames(type)[0];
    expect(lookup.thread_id).toBe(thread_id);
    if (timing === 'after') await act(async () => stack.pop());
    await act(async () => socket.message({type:type + '.error', request_id:lookup.request_id, error_code:'thread_not_found'}));
    if (timing === 'before') {
      await screen.findByTestId('thread-transcript-shell');
      fireEvent.press(screen.getByTestId('thread-detail-back'));
    }
    expect(stack.ref.getCurrentRoute().key).toBe(original);
    await screen.findByText('It fits on a phone.');
    await screen.findByTestId(mark);
    expect(screen.getByText(quote)).toBeTruthy();
    expect(screen.getByTestId('thread-reply-' + thread_id)).toBeTruthy();
  });

  test('one tap on the row of open threads opens a thread, Status goes back to it, and Back returns to the assistant', async () => {
    const waiting = { ...wire.list.threads[0], waiting: true, status_preview: 'Persisted preview' };
    list = { ...wire.list, threads: [waiting] };
    const stack = threadStack();
    await mountLinkedHome('saved', [thread_id], false, stack.mount);
    const original = stack.ref.getCurrentRoute().key;
    const chip = await screen.findByTestId('latest-thread-' + thread_id);
    expect(chip.props.accessibilityLabel).toBe('Open Existing, needs you');
    fireEvent.press(chip);
    fireEvent.press(chip);
    await screen.findByTestId('thread-transcript-shell');
    expect(stack.ref.getCurrentRoute().params).toEqual({ threadId: thread_id });
    expect(stack.ref.getRootState().routes).toHaveLength(2);
    fireEvent.press(await screen.findByTestId('thread-status-chip'));
    await screen.findByTestId('thread-status-sheet');
    fireEvent.press(screen.getByLabelText('Back to conversation'));
    expect(stack.ref.getCurrentRoute().params).toEqual({ threadId: thread_id });
    expect(screen.getByTestId('thread-transcript-shell')).toBeTruthy();
    list = { ...wire.list, threads: [{ ...waiting, state: 'finished', waiting: false }] };
    fireEvent.press(screen.getByTestId('thread-detail-back'));
    expect(stack.ref.getCurrentRoute().key).toBe(original);
    expect(stack.ref.getRootState().routes).toHaveLength(1);
    // Coming back reads the list again. The last open thread is finished, so the line goes.
    await waitFor(() => expect(screen.queryByTestId('latest-threads')).toBeNull());
    expect(screen.getByTestId('assistant-header')).toBeTruthy();
  });

  describe('a link opens the thread itself and the Threads tab opens the list', () => {
    const browse = 'thread_ledger.thread.list';
    // The list behind a link has the same way back, so the list is told by its own lane control.
    const listed = () => ({ row: !!screen.queryByTestId('thread-list-row-' + thread_id),
      thread: !!screen.queryByTestId('thread-detail-back') && !screen.queryByTestId('thread-list-lane') });
    const LIST = { row: true, thread: false }, THREAD = { row: false, thread: true };
    /** The assistant's chat with its row of open threads, and the tab bar's own action. */
    async function home(mode: 'saved' | 'registered' = 'saved', protectedHome = false) {
      const stack = threadStack(false, true);
      const push = require('expo-router').router.push;
      const { StackActions } = require('@react-navigation/core');
      push.mockReset().mockImplementation(({ pathname, params }: any) => {
        mockRouteParams = params;
        stack.ref.dispatch(StackActions.push(pathname.slice(1), params));
      });
      await mountLinkedHome(mode, [thread_id], false, stack.mount, protectedHome);
      await screen.findByTestId('latest-thread-' + thread_id);
      const { TabActions } = require('@react-navigation/core');
      const tab = (name: string) => act(async () => stack.ref.dispatch(TabActions.jumpTo(name)));
      const openInTab = async () => {
        await tab('threads');
        fireEvent.press(await screen.findByTestId('thread-list-row-' + thread_id));
        await screen.findByTestId('thread-transcript-shell');
      };
      return { stack, tab, openInTab };
    }
    afterEach(() => { const { router } = require('expo-router'); router.push.mockReset(); router.replace.mockReset(); });
    const answerLists = async () => {
      holdBrowse = false;
      await act(async () => { for (const { request_id } of frames(browse)) socket.message({ ...list, request_id }); });
    };

    test('no frame after a tap on a chip draws the list, however late its answer is', async () => {
      const { stack, tab } = await home();
      const drawn = jest.spyOn(require('../src/components/threads/ThreadList'), 'ThreadList');
      try {
        holdBrowse = true;
        fireEvent.press(screen.getByTestId('latest-thread-' + thread_id));
        expect(listed()).toEqual(THREAD);
        expect(screen.getByLabelText('Opening thread')).toBeTruthy();
        await tick(3000);
        expect(listed()).toEqual(THREAD);
        await answerLists();
        await screen.findByTestId('thread-transcript-shell');
        expect(drawn).not.toHaveBeenCalled();
        fireEvent.press(screen.getByTestId('thread-detail-back'));
        expect(stack.ref.getCurrentRoute().name).toBe('assistant');
        expect(drawn).not.toHaveBeenCalled();
        // The watch itself works: the tab does draw the list.
        await tab('threads');
        expect(drawn).toHaveBeenCalled();
      } finally { drawn.mockRestore(); }
    });

    test('selected read recovery keeps the requested link while the first list read retries', async () => {
      await home();
      holdBrowse = true;
      fireEvent.press(screen.getByTestId('latest-thread-' + thread_id));
      expect(listed()).toEqual(THREAD);
      await act(async () => { for (const { request_id } of frames(browse)) socket.message({ type: browse + '.error', error_code: 'internal_error', request_id }); });
      await tick(3000);
      expect(listed()).toEqual(THREAD);
      expect(screen.queryByText('Threads unavailable')).toBeNull();
      const reads = frames(browse).length;
      holdBrowse = false;
      await tick(15_000);
      expect(frames(browse).length).toBeGreaterThan(reads);
      await screen.findByTestId('thread-transcript-shell');
    });

    test('a linked thread that is not in the complete live list falls to the list', async () => {
      const other = 'thr-' + '1'.repeat(32);
      await home();
      holdBrowse = true;
      fireEvent.press(screen.getByTestId('latest-thread-' + thread_id));
      expect(listed()).toEqual(THREAD);
      list = { ...wire.list, threads: [{ ...wire.list.threads[0], title: 'Other', thread_id: other, canonical_thread_id: other }] };
      await answerLists();
      await tick(3000);
      expect(listed()).toEqual({ row: false, thread: false });
      expect(screen.getByTestId('thread-list-row-' + other)).toBeTruthy();
      expect(screen.queryByText('Threads unavailable')).toBeNull();
    });

    test('Threads by its tab is the list after a thread was open there, and stays the list', async () => {
      const { tab, openInTab } = await home();
      await openInTab();
      await tab('assistant');
      holdBrowse = true;
      await tab('threads');
      expect(listed()).toEqual(LIST);
      await answerLists();
      expect(listed()).toEqual(LIST);
      await tick(5000);
      expect(listed()).toEqual(LIST);
    });

    test.each([['chip', false], ['chip', true], ['message link', false], ['message link', true]] as const)(
      'Threads by its tab is the list after a %s and the assistant (thread left open in the tab: %s)', async (via, left) => {
        const { stack, tab, openInTab } = await home();
        if (left) { await openInTab(); await tab('assistant'); }
        if (via === 'chip') fireEvent.press(await screen.findByTestId('latest-thread-' + thread_id));
        else await act(async () => require('../src/services/messageLinks').openMessageLink('/next/?thread=' + thread_id));
        await screen.findByTestId('thread-transcript-shell');
        await act(async () => stack.pop());
        expect(stack.ref.getCurrentRoute().name).toBe('assistant');
        holdBrowse = true;
        await tab('threads');
        expect(listed()).toEqual(LIST);
        await answerLists();
        await tick(5000);
        expect(listed()).toEqual(LIST);
      });

    test.each(['in the tab', 'by a link'])('a link to a second thread goes straight to it while the first is open %s, and Back returns to the first', async first => {
      const second = 'thr-' + '1'.repeat(32);
      list = { ...wire.list, threads: [wire.list.threads[0], { ...wire.list.threads[0], title: 'Other', thread_id: second, canonical_thread_id: second }] };
      const { stack, openInTab } = await home();
      if (first === 'in the tab') await openInTab();
      else fireEvent.press(screen.getByTestId('latest-thread-' + thread_id));
      await screen.findByTestId('thread-transcript-shell');
      const [firstShow, firstTimeline] = [show, timeline];
      const drawn = jest.spyOn(require('../src/components/threads/ThreadList'), 'ThreadList');
      const titles = () => ({ first: !!screen.queryByText('Existing'), second: !!screen.queryByText('Other') });
      try {
        holdBrowse = true;
        show = { ...show, title: 'Other', thread_id: second, canonical_thread_id: second };
        timeline = { ...timeline, thread_id: second };
        await act(async () => require('../src/services/threadNavigation').openExistingThread(second, require('expo-router').router.push));
        expect(stack.ref.getCurrentRoute().params).toEqual({ threadId: second });
        expect(listed().thread).toBe(true);
        expect(titles()).toEqual({ first: false, second: true });
        await answerLists();
        await screen.findByTestId('thread-transcript-shell');
        expect(titles()).toEqual({ first: false, second: true });
        [show, timeline] = [firstShow, firstTimeline];
        mockRouteParams = { threadId: thread_id };
        holdBrowse = true;
        await act(async () => stack.pop());
        expect(titles()).toEqual({ first: true, second: false });
        expect(drawn).not.toHaveBeenCalled();
      } finally { drawn.mockRestore(); }
    });

    test('Threads by its tab is the list after a thread was created there', async () => {
      list = { ...wire.list, chat_spawn: true };
      const { tab } = await home();
      await tab('threads');
      const { ThreadFixtureBrowser } = require('../src/components/threads/ThreadFixtureBrowser');
      await waitFor(() => expect(screen.UNSAFE_getByType(ThreadFixtureBrowser).props.newThread).toBeTruthy());
      show = { ...show, lead, chat: lead, lead_qualifies: true };
      await act(async () => screen.UNSAFE_getByType(ThreadFixtureBrowser).props.newThread.onCreated(thread_id, lead));
      await waitFor(() => expect(listed()).toEqual(THREAD));
      await tab('assistant');
      await tab('threads');
      await tick(5000);
      expect(listed()).toEqual(LIST);
    });

    test.each(['opened', 'created'])('a press on the Threads tab in front ends a thread that was %s there, and the list stays', async how => {
      list = { ...wire.list, chat_spawn: true };
      const { stack, tab, openInTab } = await home();
      if (how === 'opened') await openInTab();
      else {
        await tab('threads');
        const { ThreadFixtureBrowser } = require('../src/components/threads/ThreadFixtureBrowser');
        await waitFor(() => expect(screen.UNSAFE_getByType(ThreadFixtureBrowser).props.newThread).toBeTruthy());
        show = { ...show, lead, chat: lead, lead_qualifies: true };
        await act(async () => screen.UNSAFE_getByType(ThreadFixtureBrowser).props.newThread.onCreated(thread_id, lead));
      }
      await waitFor(() => expect(listed()).toEqual(THREAD));
      // A live list is still on its way when the tab is pressed.
      holdBrowse = true;
      const before = frames(browse).length;
      const { ASSISTANT_STREAM_ID } = require('../src/services/assistantIdentity');
      await act(async () => socket.message({ type: 'assistant.thread_origins.changed', stream_id: ASSISTANT_STREAM_ID }));
      expect(frames(browse).length).toBeGreaterThan(before);
      await stack.press('threads');
      expect(listed()).toEqual(LIST);
      await answerLists();
      expect(listed()).toEqual(LIST);
      await tick(5000);
      expect(listed()).toEqual(LIST);
    });

    test('a press on the Threads tab changes nothing while its list is showing', async () => {
      const { stack, tab } = await home();
      await tab('threads');
      await screen.findByTestId('thread-list-row-' + thread_id);
      await tick(0);
      fireEvent.scroll(screen.getByTestId('thread-list-scroll'), { nativeEvent: { contentOffset: { x: 0, y: 64 } } });
      const before = frames(browse).length;
      const { ThreadList } = require('../src/components/threads/ThreadList');
      const position = screen.UNSAFE_getByType(ThreadList).props.position;
      const drawn = jest.spyOn(require('../src/components/threads/ThreadList'), 'ThreadList');
      try {
        await stack.press('threads');
        await tick(1000);
        expect(drawn).not.toHaveBeenCalled();
      } finally { drawn.mockRestore(); }
      expect(listed()).toEqual(LIST);
      expect(frames(browse)).toHaveLength(before);
      expect(screen.UNSAFE_getByType(ThreadList).props.position).toBe(position);
      expect(position.offset).toBe(64);
    });

    test.each(['another tab', 'a press on the Threads tab'])('unsent text is there when the thread is opened again from the list after %s', async via => {
      const { stack, tab, openInTab } = await home();
      await openInTab();
      fireEvent.changeText(composer(), 'Not sent yet');
      await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Not sent yet'));
      if (via === 'another tab') await tab('assistant');
      else await stack.press('threads');
      expect(screen.queryByTestId('thread-transcript-shell')).toBeNull();
      await openInTab();
      await waitFor(() => expect(composer().props.value).toBe('Not sent yet'));
    });

    describe('while the service is asked where a link belongs', () => {
      const resolve = 'thread_ledger.assistant.home.resolve';
      const answers = {
        ordinary: { type: resolve + '.error', error_code: 'thread_not_found' },
        home: { type: resolve + '.ok', stream_id: require('../src/services/assistantIdentity').ASSISTANT_STREAM_ID, source_thread_id: thread_id, message_id: 'prompt-10' },
      };
      const answer = async (which: keyof typeof answers) => {
        const { request_id } = frames(resolve).at(-1)!;
        await act(async () => socket.message({ ...answers[which], request_id }));
      };
      /** A tap on the chip; the question is out and has no answer. */
      const tapChip = () => {
        const before = frames(resolve).length;
        fireEvent.press(screen.getByTestId('latest-thread-' + thread_id));
        expect(frames(resolve)).toHaveLength(before + 1);
      };
      const expectWaitingPage = (title = planner) => {
        expect(listed()).toEqual(THREAD);
        expect(screen.getByText(title)).toBeTruthy();
        // One wrapped screen, which reserves the system area once.
        expect(within(screen.getByTestId('tab-screen')).getByLabelText('Opening thread')).toBeTruthy();
        expect(screen.queryByTestId('thread-transcript-shell')).toBeNull();
        expect(screen.queryByTestId('composer-input')).toBeNull();
      };

      test('the page of the thread shows, then the thread, and the list never', async () => {
        await home('saved', true);
        const drawn = jest.spyOn(require('../src/components/threads/ThreadList'), 'ThreadList');
        try {
          tapChip();
          expectWaitingPage();
          await tick(3000);
          expectWaitingPage();
          await answer('ordinary');
          await screen.findByTestId('thread-transcript-shell');
          expect(within(screen.getByTestId('tab-screen')).getByTestId('thread-transcript-shell')).toBeTruthy();
          expect(drawn).not.toHaveBeenCalled();
        } finally { drawn.mockRestore(); }
      });

      test('messages kept from an earlier visit wait for the answer', async () => {
        await home('registered', true);
        tapChip();
        await answer('ordinary');
        await screen.findByTestId('composer-input');
        fireEvent.press(screen.getByTestId('thread-detail-back'));
        await screen.findByTestId('latest-thread-' + thread_id);
        tapChip();
        expectWaitingPage();
      });

      test('a link that belongs in the chat of the assistant ends there', async () => {
        const { stack } = await home('saved', true);
        const { router } = require('expo-router');
        const { StackActions } = require('@react-navigation/core');
        router.replace.mockImplementation(() => stack.ref.dispatch(StackActions.replace('(tabs)', { screen: 'assistant' })));
        tapChip();
        expectWaitingPage();
        await answer('home');
        expect(router.replace.mock.calls).toEqual([[{ pathname: '/(tabs)/assistant', params: { homeMessageId: 'prompt-10' } }]]);
        expect(stack.ref.getCurrentRoute().name).toBe('assistant');
        expect(screen.queryByLabelText('Opening thread')).toBeNull();
        expect(screen.getAllByTestId('tab-screen')).toHaveLength(1);
      });

      test.each(['ordinary', 'home'] as const)('Back goes to where the tap was, and a late answer (%s) moves nothing', async late => {
        const { stack } = await home('saved', true);
        const original = stack.ref.getCurrentRoute().key;
        tapChip();
        fireEvent.press(screen.getByTestId('thread-detail-back'));
        expect(stack.ref.getCurrentRoute().key).toBe(original);
        await answer(late);
        await tick(3000);
        expect(stack.ref.getCurrentRoute().key).toBe(original);
        expect(stack.ref.getRootState().routes).toHaveLength(1);
        expect(require('expo-router').router.replace).not.toHaveBeenCalled();
      });

      test('Back on a link that opened the app goes to the list of threads', async () => {
        const stack = threadStack(true);
        mockRouteParams = { threadId: thread_id };
        await act(async () => socket.message({ type: 'snapshot', events: [], sessions: [{
          ...assistantVoiceOrigin(), session_kind: 'assistant_composite', capabilities: { protected_home_v1: true } }] }));
        stack.mount();
        await tick(0);
        expectWaitingPage('Thread');
        fireEvent.press(screen.getByTestId('thread-detail-back'));
        expect(require('expo-router').router.replace).toHaveBeenCalledWith('/(tabs)/threads');
      });
    });

    test('Status does not come back with the thread after another tab', async () => {
      const { tab, openInTab } = await home();
      await openInTab();
      fireEvent.press(await screen.findByTestId('thread-status-chip'));
      expect(screen.getByTestId('thread-status-chip').props.accessibilityState.expanded).toBe(true);
      await tab('assistant');
      await tab('threads');
      expect(listed()).toEqual(LIST);
      await openInTab();
      expect(screen.getByTestId('thread-status-chip').props.accessibilityState.expanded).toBe(false);
    });

    test.each(['arrivals', 'passive clamp', 'estimate', 'touch after estimate'])('thread tab reading intent survives a stack push (%s)', async mode => {
      const estimated = mode === 'estimate' || mode === 'touch after estimate';
      const added = estimated ? 6 : mode === 'arrivals' ? 2 : 0;
      const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
      const jump = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => {});
      try {
        const { stack, openInTab } = await home();
        await openInTab();
        const chat = () => within(screen.getByTestId('thread-transcript-shell'));
        const transcript = () => chat().getByTestId('transcript-list');
        const list = () => screen.UNSAFE_getAllByType(FlatList).find(t => t.props.testID === 'transcript-list'
          && !t.props.viewabilityConfigCallbackPairs)!;
        const locate = () => list().props.data.findIndex((row: any) => row.text === 'Planner response');
        const report = (y: number) => fireEvent.scroll(transcript(), {nativeEvent:{contentOffset:{x:0,y},
          layoutMeasurement:{width:360,height:400}, contentSize:{width:360,height:2200}}});
        const visible = () => {
          const index = locate(), item = list().props.data[index];
          list().props.onViewableItemsChanged({viewableItems:[{item, index, isViewable:true}], changed:[]});
        };
        await chat().findByTestId('transcript-list');
        const before = locate();
        expect(before).toBeGreaterThanOrEqual(0);
        report(420);
        if (added) {
          // The cell starts 36 points inside the inverted list's visible edge.
          const cell = screen.UNSAFE_getAllByType(list().props.CellRendererComponent)
            .find(c => c.props.cellKey === list().props.data[before].id)!;
          fireEvent(cell.findAllByType(View)[0], 'layout',
            {nativeEvent:{layout:{x:0,y:456,width:360,height:64}}});
        }
        visible();
        if (mode === 'passive clamp') report(0);
        expect(chat().getByTestId('new-messages-pill')).toBeTruthy();
        await act(async () => require('../src/services/threadNavigation').openExistingThread(thread_id, require('expo-router').router.push));
        await screen.findByTestId('thread-detail-back');
        if (added) {
          const replies = Array.from({length:added}, (_, i) => reply(3 + added - i, 'Newer reply ' + i));
          timeline = asPage([...replies, ...timeline.entries]);
          show = {...show, revision:'after-replies'};
        }
        scroll.mockClear(); jump.mockClear();
        await act(async () => stack.pop());
        await chat().findByTestId('transcript-list');
        await waitFor(() => expect(locate()).toBe(before + added));
        scroll.mockClear();
        if (estimated) {
          // The original row is beyond the four measured rows on the new list.
          expect(locate()).toBeGreaterThan(3);
          jump.mockImplementationOnce(({index}) => list().props.onScrollToIndexFailed({
            index, highestMeasuredFrameIndex:3, averageItemLength:800 / index,
          }));
        }
        fireEvent(transcript(), 'contentSizeChange', 360, 2200);
        await tick(60);
        if (added) {
          expect(jump).toHaveBeenCalledWith({index:locate(), animated:false, viewPosition:0, viewOffset:36});
          if (estimated) {
            expect(scroll).toHaveBeenCalledWith({offset:800, animated:false});
            report(800);
            visible();
            // At the estimate the row is visible 156 points inside the edge.
            // Once measured at 956 the list can apply the saved 36 point inset.
            if (mode === 'touch after estimate') fireEvent(transcript(), 'touchStart');
            jump.mockClear();
            scroll.mockClear();
            let landing = 800;
            jump.mockImplementation(({index, viewOffset, viewPosition, animated}) => {
              expect({index, viewPosition, animated}).toEqual({index:locate(), viewPosition:0, animated:false});
              landing = 956 - (viewOffset ?? 0);
            });
            await tick(240);
            if (mode === 'touch after estimate') {
              expect(jump).not.toHaveBeenCalled();
              expect(scroll).not.toHaveBeenCalled();
            } else {
              expect(landing).toBe(920);
              report(landing);
            }
          } else report(920);
          visible();
        }
        await tick(2100);
        expect(chat().getByTestId('new-messages-pill')).toBeTruthy();
        expect(list().props.data[locate()].text).toBe('Planner response');
        expect(list().props.maintainVisibleContentPosition).toBeDefined();
        fireEvent(transcript(), 'contentSizeChange', 360, 2600);
        expect(scroll).not.toHaveBeenCalledWith(expect.objectContaining({offset:0}));
      } finally { scroll.mockRestore(); jump.mockRestore(); }
    });

    test('the app in the background and a screen pushed over the tab leave the thread open', async () => {
      const { AppState } = require('react-native');
      const changed = new Set<(state: string) => void>();
      // React Native's stand-in is a mock already, so it is put back by hand.
      const original = AppState.addEventListener;
      AppState.addEventListener = (_type: string, listener: (state: string) => void) => {
        changed.add(listener);
        return { remove: () => { changed.delete(listener); } };
      };
      try {
        const { stack, openInTab } = await home();
        await openInTab();
        const chat = () => within(screen.getByTestId('thread-transcript-shell'));
        const transcript = () => chat().getByTestId('transcript-list');
        await chat().findByTestId('transcript-list');
        fireEvent.scroll(transcript(), {nativeEvent:{contentOffset:{x:0,y:420},
          layoutMeasurement:{width:360,height:400}, contentSize:{width:360,height:1600}}});
        expect(chat().getByTestId('new-messages-pill')).toBeTruthy();
        for (const state of ['inactive', 'background', 'active']) await act(async () => { for (const listener of [...changed]) listener(state); });
        await tick(1000);
        expect(listed()).toEqual(THREAD);
        expect(stack.ref.getCurrentRoute().name).toBe('threads');
        expect(chat().getByTestId('new-messages-pill')).toBeTruthy();
        await act(async () => require('../src/services/threadNavigation').openExistingThread(thread_id, require('expo-router').router.push));
        await act(async () => stack.pop());
        await screen.findByTestId('thread-transcript-shell');
        expect(listed()).toEqual(THREAD);
        await chat().findByTestId('transcript-list');
        fireEvent(transcript(), 'contentSizeChange', 360, 1600);
        expect(chat().getByTestId('new-messages-pill')).toBeTruthy();
      } finally { AppState.addEventListener = original; }
    });
  });

  describe('one refused list empties the chips and the Threads tab, whichever reader asked', () => {
    const browse = 'thread_ledger.thread.list';
    const refusal = { type: browse + '.error', error_code: 'thread_ledger_unauthorized' };
    const chip = () => screen.queryByTestId('latest-thread-' + thread_id);
    /** The labels and the row of open threads have both read, and one notice made both ask again. */
    async function noticed() {
      list = { ...wire.list, threads: [{ ...wire.list.threads[0], waiting: true }] };
      const stack = threadStack();
      const { stream_id } = await mountLinkedHome('saved', [thread_id], false, stack.mount);
      await waitFor(() => expect(chip()?.props.accessibilityLabel).toBe('Open Existing, needs you'));
      // The labels are there too.
      await screen.findByTestId('thread-origin-' + thread_id);
      await tick(0);
      holdBrowse = true;
      const before = frames(browse).length;
      await act(async () => socket.message({ type: 'assistant.thread_origins.changed', stream_id, refresh_only:true }));
      const asked = frames(browse).slice(before);
      // One from the labels and one from the list.
      expect(asked).toHaveLength(2);
      return { asked, stack };
    }
    test.each([0, 1])('after the other one was answered (refused request %i)', async refused => {
      const { asked, stack } = await noticed();
      await act(async () => socket.message({ ...list, request_id: asked[1 - refused].request_id }));
      expect(chip()).toBeTruthy();
      await act(async () => socket.message({ ...refusal, request_id: asked[refused].request_id }));
      const row = { chip: !!chip(), needsYou: !!screen.queryByTestId('latest-thread-attention') };
      const { TabActions } = require('@react-navigation/core');
      await act(async () => stack.ref.dispatch(TabActions.jumpTo('threads')));
      expect(screen.getByText('Threads')).toBeTruthy();
      const tab = { thread: !!screen.queryByLabelText('Open Existing'), needsYou: !!screen.queryByText(/^Needs you/) };
      expect({ row, tab }).toEqual({ row: { chip: false, needsYou: false }, tab: { thread: false, needsYou: false } });
    });
    test.each(['the connection before', 'another account'])('but a refusal from %s clears nothing', async from => {
      const { asked } = await noticed();
      const old = socket, sessions = stream.getPentacleStreamState().sessions;
      await act(async () => {
        if (from === 'another account') stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002'));
        else old.close();
        await jest.advanceTimersByTimeAsync(5000);
      });
      expect(ThreadSocket.instances.at(-1)).not.toBe(old);
      holdBrowse = from !== 'another account';
      await act(async () => { welcome(); socket.message({ type: 'snapshot', sessions, events: [] }); });
      await waitFor(() => expect(chip()).toBeTruthy());
      for (const { request_id } of asked) await act(async () => {
        old.message({ ...refusal, request_id });
        socket.message({ ...refusal, request_id });
      });
      expect(chip()?.props.accessibilityLabel).toBe('Open Existing, needs you');
    });
  });

  test.each(['header', 'swipe', 'system', 'message link', 'drag end only'])('linked chat returns to the same reading position via %s', async via => {
    const stack = threadStack();
    const scroll = jest.spyOn(FlatList.prototype,'scrollToOffset').mockImplementation(() => {});
    try {
      await mountLinkedHome(via === 'system' ? 'registered' : 'saved', [thread_id], false, stack.mount);
      const original = stack.ref.getCurrentRoute().key;
      if (via === 'drag end only') {
        // No final onScroll. The drag end itself is the newest position report.
        const transcript = screen.getByTestId('transcript-list');
        fireEvent(transcript, 'scrollBeginDrag', {nativeEvent:{contentOffset:{x:0,y:0}}});
        fireEvent(transcript, 'scrollEndDrag', {nativeEvent:{contentOffset:{x:0,y:420}}});
        expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
      } else readEarlier();
      if (via === 'message link') {
        await act(async () => require('../src/services/messageLinks').openMessageLink('/next/?thread=' + thread_id));
      } else fireEvent.press(await screen.findByTestId('thread-origin-' + thread_id));
      await screen.findByTestId('thread-detail-back');
      await screen.findByTestId('composer-input');
      expect(stack.ref.getRootState().index).toBe(1);
      expect(screen.queryByTestId('mounted-tab-bar')).toBeNull();
      scroll.mockClear();
      if (via === 'header' || via === 'message link') fireEvent.press(screen.getByTestId('thread-detail-back'));
      else await act(async () => { via === 'system' ? stack.ref.goBack() : stack.pop(); });
      expect(stack.ref.getCurrentRoute().key).toBe(original);
      expect(stack.ref.getRootState().routes).toHaveLength(1);
      await screen.findByTestId('thread-origin-' + thread_id);
      fireEvent(screen.getByTestId('transcript-list'), 'contentSizeChange', 360, 0);
      expect(scroll).not.toHaveBeenCalledWith({offset:420, animated:false});
      fireEvent(screen.getByTestId('transcript-list'), 'contentSizeChange', 360, 1600);
      await tick(250);
      expect(scroll).toHaveBeenLastCalledWith({offset:420, animated:false});
    } finally { scroll.mockRestore(); }
  });

  test('a return to a link holds the rows of the chat while it is pending; leaving the chat ends that at once', async () => {
    const stack = threadStack();
    const scroll = jest.spyOn(FlatList.prototype,'scrollToOffset').mockImplementation(() => {});
    const readers = new Set<object>();
    const hold = jest.spyOn(stream, 'holdPentacleChatRows').mockImplementation(() => {
      const reader = {};
      readers.add(reader);
      return () => { readers.delete(reader); };
    });
    try {
      await mountLinkedHome('saved', [thread_id], false, stack.mount);
      expect(readers.size).toBe(0);
      readEarlier();
      expect(readers.size).toBe(1);
      const { StackActions } = require('@react-navigation/core');
      const leave = async () => {
        await act(async () => { stack.ref.dispatch(StackActions.push('pentacle/thread/[threadId]', { threadId: thread_id })); });
        await screen.findByTestId('thread-detail-back');
        expect(readers.size).toBe(0);
      };
      const back = async () => {
        await act(async () => { stack.pop(); });
        await screen.findByTestId('thread-origin-' + thread_id);
        expect(readers.size).toBe(1);
      };
      await leave();
      await back();
      // Left again before the list was laid out.
      await leave();
      await back();
      // The new list must report its own viewport before the shorter content can be verified.
      fireEvent(screen.getByTestId('transcript-list'), 'layout', {nativeEvent:{layout:{x:0,y:0,width:360,height:400}}});
      fireEvent(screen.getByTestId('transcript-list'), 'contentSizeChange', 360, 380);
      // The list is too short for the old place: the return gives up and the view rests at the newest message.
      await tick(1900);
      expect(readers.size).toBe(1);
      await tick(200);
      expect(readers.size).toBe(0);
    } finally { scroll.mockRestore(); hold.mockRestore(); }
  });

  test.each(['labels', 'touch', 'early touch', 'arrival', 'arrival touch', 'touch follow', 'touch midway', 'native sizing', 'arrival sizing', 'short list'])('linked return during layout (%s)', async mode => {
    const stack = threadStack();
    const scroll = jest.spyOn(FlatList.prototype,'scrollToOffset').mockImplementation(() => {});
    const jump = jest.spyOn(FlatList.prototype,'scrollToIndex').mockImplementation(() => {});
    try {
      const { request, answer, accept } = await mountLinkedHome('saved', [thread_id], false, stack.mount);
      const transcript = () => screen.getByTestId('transcript-list');
      const props = () => screen.UNSAFE_getAllByType(FlatList).find(row => row.props.testID === 'transcript-list')!.props;
      const locate = () => props().data.findIndex((row:any) => row.messageId === 'prompt-10');
      const visible = (index: number) => props().viewabilityConfigCallbackPairs.forEach((pair:any) =>
        pair.onViewableItemsChanged({viewableItems:[{item:props().data[index], index, isViewable:true}], changed:[]}));
      const measure = (height: number) => fireEvent(transcript(), 'contentSizeChange', 360, height);
      const offset = (y: number, height: number) => fireEvent.scroll(transcript(), { nativeEvent: {
        contentOffset:{x:0, y}, layoutMeasurement:{width:360, height:400}, contentSize:{width:360, height},
      }});
      const original = locate();
      expect(original).toBeGreaterThanOrEqual(0);
      visible(original);
      offset(323, 723);
      fireEvent.press(await screen.findByTestId('thread-origin-' + thread_id));
      await screen.findByTestId('thread-detail-back');
      holdBrowse = true;
      const browse = 'thread_ledger.thread.list';
      const prior = frames(browse).length;
      fireEvent.press(screen.getByTestId('thread-detail-back'));
      await screen.findByText('It fits on a phone.');
      await waitFor(() => expect(frames(browse).length).toBeGreaterThan(prior));
      expect(screen.queryByTestId('thread-origin-' + thread_id)).toBeNull();
      // iOS can clamp the first requested offset to zero before captions have height.
      if (mode === 'early touch') fireEvent(transcript(), 'touchStart');
      measure(380);
      if (mode === 'early touch') expect(scroll).not.toHaveBeenCalledWith({offset:323, animated:false});
      if (mode === 'touch midway') offset(150, 550);
      else if (mode !== 'early touch') offset(0, 380);
      if (mode.startsWith('touch')) fireEvent(transcript(), 'touchStart');
      if (mode.startsWith('arrival')) await accept([request, answer, {...request, daemon_seq:12,
        message_id:'new-input', text:'While away', raw:{assistant_composite:true}}]);
      holdBrowse = false;
      await act(async () => socket.message({...list, request_id:frames(browse).at(-1)!.request_id}));
      await screen.findByTestId('thread-origin-' + thread_id);
      scroll.mockClear();
      if (mode === 'short list') {
        // Repeated short layouts cannot reach 323 or extend the return forever.
        for (let i = 0; i < 3; i++) {
          measure(378 + i);
          offset(0, 378 + i);
          await tick(750);
        }
        expect(screen.queryByTestId('new-messages-pill')).toBeNull();
        scroll.mockClear();
        measure(920);
        expect(scroll).not.toHaveBeenCalledWith({offset:323, animated:false});
        expect(props().maintainVisibleContentPosition).toBeUndefined();
        return;
      }
      measure(mode === 'native sizing' ? 1558 : 860);
      await tick(60);
      if (mode.startsWith('arrival')) {
        expect(locate()).toBeGreaterThan(original);
        expect(jump).toHaveBeenCalledWith({index:locate(), animated:false, viewPosition:0.5});
        offset(0, 860);
        measure(890);
        expect(scroll).not.toHaveBeenCalledWith({offset:0, animated:false});
        if (mode === 'arrival touch') fireEvent(transcript(), 'touchStart');
        else {
          offset(451, 890);
          visible(locate());
          await tick(16);
          if (mode === 'arrival sizing') {
            // A second resize can dislodge the old row after it was first visible.
            expect(props().maintainVisibleContentPosition).toBeUndefined();
            visible(0);
            measure(1791);
            offset(-8198, 1791);
            measure(6503);
            await tick(50);
            expect(jump).toHaveBeenCalledTimes(2);
            expect(scroll).not.toHaveBeenCalledWith({offset:0, animated:false});
            offset(5938, 6503);
            visible(locate());
            await tick(250);
            expect(props().maintainVisibleContentPosition).toBeDefined();
          }
        }
      } else if (mode === 'native sizing') {
        // Native Back reaches the requested 323 on a temporary layout first.
        expect(props().maintainVisibleContentPosition).toBeUndefined();
        offset(323, 1558);
        scroll.mockClear();
        measure(782);
        offset(-543, 782);
        measure(836);
        measure(744);
        measure(888);
        await tick(200);
        expect(scroll).not.toHaveBeenCalledWith({offset:0, animated:false});
        expect(scroll).toHaveBeenLastCalledWith({offset:323, animated:false});
        offset(323, 888);
        await tick(250);
        expect(props().maintainVisibleContentPosition).toBeDefined();
      } else if (mode === 'labels') {
        expect(scroll).toHaveBeenLastCalledWith({offset:323, animated:false});
        offset(323, 860);
      } else expect(scroll).not.toHaveBeenCalledWith({offset:323, animated:false});
      scroll.mockClear(); jump.mockClear();
      measure(920);
      await tick(1800);
      expect(scroll).not.toHaveBeenCalledWith({offset:323, animated:false});
      expect(jump).not.toHaveBeenCalled();
      if (mode === 'touch follow') {
        // A touch interrupted Back at a transient zero. It did not ask for newest.
        fireEvent(transcript(), 'touchEnd', { nativeEvent: { touches: [] } });
        visible(0);
        await accept([request, answer, {...request, daemon_seq:12, message_id:'new-after-touch',
          text:'New after touch', raw:{assistant_composite:true}}]);
        measure(1400);
        expect(scroll).not.toHaveBeenCalledWith(expect.objectContaining({offset:0}));
        expect(props().maintainVisibleContentPosition).toBeDefined();
        expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
      } else if (mode !== 'labels' && !mode.endsWith('sizing')) {
        // A tap can cancel restoration without another native scroll event.
        visible(0);
        scroll.mockClear();
        await act(async () => stack.ref.navigate('pentacle/thread/[threadId]', {threadId:thread_id}));
        fireEvent.press(await screen.findByTestId('thread-detail-back'));
        await screen.findByTestId('thread-origin-' + thread_id);
        measure(920);
        expect(scroll).not.toHaveBeenCalledWith({offset:323, animated:false});
        const expected = mode === 'arrival' ? 451 : mode === 'touch midway' ? 150 : 0;
        if (expected > 0) expect(scroll).toHaveBeenLastCalledWith({offset:expected, animated:false});
        else {
          // Interrupting restoration at zero is not a request to follow future arrivals.
          expect(scroll).not.toHaveBeenCalledWith(expect.objectContaining({offset:0}));
          expect(props().maintainVisibleContentPosition).toBeDefined();
          expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
        }
      }
    } finally { scroll.mockRestore(); jump.mockRestore(); }
  });

  test.each(['arrivals', 'long row', 'unmeasured', 'timeout', 'drag', 'latest', 'unchanged', 'older window'])(
    'linked return restores the prior reading anchor (%s)', async mode => {
      const stack = threadStack();
      const offset = jest.spyOn(FlatList.prototype,'scrollToOffset').mockImplementation(() => {});
      const jump = jest.spyOn(FlatList.prototype,'scrollToIndex').mockImplementation(() => {});
      try {
        const {request, answer, accept} = await mountLinkedHome('saved', [thread_id], false, stack.mount);
        const list = () => screen.UNSAFE_queryAllByType(FlatList).find(row => row.props.testID === 'transcript-list');
        const before = list()!;
        const oldIndex = before.props.data.findIndex((row:any) => row.messageId === 'prompt-10');
        expect(oldIndex).toBeGreaterThanOrEqual(0);
        const anchor = before.props.data[oldIndex];
        const visible = (at: number, probe = 1) => {
          const row = list()!;
          row.props.viewabilityConfigCallbackPairs[probe].onViewableItemsChanged({
            viewableItems:[{item:row.props.data[at],index:at,isViewable:true}], changed:[],
          });
        };
        if (mode !== 'long row') visible(oldIndex, 0);
        visible(oldIndex);
        readEarlier();
        fireEvent.press(await screen.findByTestId('thread-origin-' + thread_id));
        await screen.findByTestId('thread-detail-back');
        expect(screen.UNSAFE_queryAllByType(FlatList).some(row =>
          row.props.data?.some?.((item: any) => item.id === anchor.id))).toBe(false);
        const count = mode === 'unchanged' ? 0 : mode === 'older window' ? 24 : 12;
        const arrivals = Array.from({length:count}, (_, i) => ({...request, daemon_seq:12+i,
          message_id:'away-message-'+i, timestamp:new Date(Date.parse(request.timestamp)+(i+30)*1000).toISOString(),
          text:'New message '+i+' '+('while away '.repeat(100)), raw:{assistant_composite:true}}));
        await accept([request, answer, ...arrivals]);
        offset.mockClear(); jump.mockClear();
        fireEvent.press(screen.getByTestId('thread-detail-back'));
        const locate = () => list()?.props.data.findIndex((row:any) => row.id === anchor.id);
        await waitFor(() => expect(locate()).toBeGreaterThanOrEqual(0));
        const index = locate();
        expect(list()!.props.inverted).toBe(true);
        fireEvent(screen.getByTestId('transcript-list'), 'contentSizeChange', 360, 12000);
        await tick(60);
        if (mode === 'unchanged') {
          expect(index).toBe(oldIndex);
          expect(jump).not.toHaveBeenCalled();
          expect(offset).toHaveBeenLastCalledWith({offset:420, animated:false});
          return;
        }
        expect(index).toBeGreaterThan(oldIndex);
        expect(jump).toHaveBeenCalledWith({index, animated:false, viewPosition:0.5});
        if (mode === 'unmeasured') {
          await act(async () => list()!.props.onScrollToIndexFailed({index,highestMeasuredFrameIndex:0,averageItemLength:50}));
          visible(0);
          await tick(200);
          expect(jump).toHaveBeenCalledTimes(2);
        }
        if (mode === 'drag') fireEvent(screen.getByTestId('transcript-list'), 'scrollBeginDrag');
        else if (mode === 'latest') fireEvent.press(screen.getByTestId('new-messages-pill'));
        else if (mode !== 'timeout') visible(index);
        const attempts = jump.mock.calls.length;
        await tick(1800);
        if (mode === 'timeout') {
          expect(jump.mock.calls.length).toBeLessThanOrEqual(4);
          expect(offset).toHaveBeenLastCalledWith({offset:420, animated:false});
          // A long list that has yet to acknowledge the fallback is not pinned by the deadline.
          offset.mockClear();
          await tick(400);
          fireEvent(screen.getByTestId('transcript-list'), 'contentSizeChange', 360, 12100);
          expect(offset).not.toHaveBeenCalledWith(expect.objectContaining({offset:0}));
          expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
        } else {
          expect(jump).toHaveBeenCalledTimes(attempts);
          expect(offset).not.toHaveBeenCalledWith({offset:420, animated:false});
        }
      } finally { offset.mockRestore(); jump.mockRestore(); }
    });

  test('cold thread URL hydrates the saved credential and endpoint before resolving the link', async () => {
    // Drop the suite's warm session. No tab or chat is mounted to start sign-in.
    unsubscribe();
    unsubscribe = () => {};
    stream.setPentacleAuthToken(null);
    const start = ThreadSocket.instances.length;
    const endpoint = 'ws://saved.example/ws';
    const read = jest.spyOn(require('expo-secure-store'), 'getItemAsync').mockImplementation(async key =>
      key === 'pentacle-stream-token-durable' ? credential(id) : key === 'pentacle-stream-ws-url' ? endpoint : null);
    const hook = jest.spyOn(require('../src/hooks/usePentacleToken'), 'default')
      .mockImplementation(jest.requireActual('../src/hooks/usePentacleToken').default);
    const type = 'thread_ledger.assistant.home.resolve';
    try {
      expect(stream.voiceTransportSnapshot().credentialId).toBeNull();
      mockRouteParams = {threadId:thread_id};
      const stack = threadStack(true);
      stack.mount();
      await tick(0);
      expect(stream.voiceTransportSnapshot().credentialId).toBe(id);
      socket = ThreadSocket.instances.at(-1)!;
      expect(socket.url).toBe(endpoint);
      const superseded = ThreadSocket.instances.slice(start, -1);
      await act(async () => {
        for (const peer of superseded) greet(peer);
        greet(socket);
      });
      expect(superseded.flatMap(peer => peer.sent)).toEqual([]);
      expect(frames('hello')).toHaveLength(1);
      expect(frames('hello')[0].auth_v2).toBeDefined();
      expect(frames(type)).toHaveLength(0);
      await act(async () => socket.message({type:'snapshot', events:[], sessions:[{
        ...assistantVoiceOrigin(), session_kind:'assistant_composite', capabilities:{protected_home_v1:true},
      }]}));
      expect(frames(type)).toHaveLength(1);
      expect(frames(type)[0].thread_id).toBe(thread_id);
      await act(async () => socket.message({type:type + '.error', request_id:frames(type)[0].request_id, error_code:'thread_not_found'}));
      await screen.findByTestId('thread-transcript-shell');
      expect(frames(detail).some(frame => frame.thread_id === thread_id)).toBe(true);
      expect(stack.ref.canGoBack()).toBe(true);
    } finally {
      await cleanupAsync();
      hook.mockRestore();
      read.mockRestore();
      stream.setPentacleWsUrl(null);
    }
  });

  test.each(['header', 'swipe', 'system'])('cold thread returns to the real Threads tab via %s', async via => {
    const stack = threadStack(true);
    mockRouteParams = {threadId: thread_id};
    stack.mount();
    await screen.findByTestId('thread-transcript-shell');
    expect(stack.ref.canGoBack()).toBe(true);
    if (via === 'header') fireEvent.press(screen.getByTestId('thread-detail-back'));
    else await act(async () => { via === 'system' ? stack.ref.goBack() : stack.pop(); });
    expect(stack.ref.getCurrentRoute().name).toBe('threads');
    expect(screen.getByTestId('mounted-tab-bar')).toBeTruthy();
    fireEvent.press(await screen.findByLabelText('Open ' + planner));
    await screen.findByTestId('thread-detail-back');
    await back();
    expect(await screen.findByLabelText('Open ' + planner)).toBeTruthy();
    expect(stack.ref.getCurrentRoute().name).toBe('threads');
  });

  test.each(['live', 'unrelated denial', 'incomplete refresh', 'origin timeout'] as const)(
    'Home publication keeps its edge and name at every paint during %s', async scenario => {
      const body = 'The outline is ready.', title = 'Reading plan';
      const row = () => screen.queryByTestId('thread-named-answer-' + thread_id);
      const commits: (string | undefined)[] = [];
      const colors: (string | undefined)[] = [];
      // The initial commit runs before the testing library registers screen.
      // Arm before the first synthetic event enters the mounted list.
      let mounted = false;
      const observe = () => {
        if (!mounted || (!commits.length && !screen.queryByText(body))) return;
        const answer = row();
        colors.push(answer ? StyleSheet.flatten(answer.props.style).borderLeftColor : undefined);
        commits.push(answer ? within(answer).queryByLabelText(/^Open /)?.props.accessibilityLabel : undefined);
      };
      const {event, events, stream_id, session} = await mountJourney('home', () => {
        const Home = require('../app/(tabs)/assistant').default;
        render(<React.Profiler id="steady" onRender={observe}><Home /></React.Profiler>);
        mounted = true;
      });
      holdBrowse = holdNextShow = true;
      const post = {...event(11, body), provider:'composite', kind:'ASSIST_TEXT', publish_kind:'prose',
        message_id:'publication:11', raw:{assistant_composite:true, publish_kind:'prose',
          thread_origin:{direction:'from', thread_id, title, color_key:'cyan'}}};
      const proof = () => stream.selectStreamSlice(stream.getPentacleStreamState(), stream_id).detail?.transcriptItems
        .find(item => item.messageId === post.message_id)?.threadOrigin;
      const expected = {direction:'from', threadId:thread_id, title, colorKey:'cyan'};
      const reads = () => frames('request_stream_events').filter(read => read.stream_id === stream_id);
      // A cold inventory can request proof for the seed input. Let it finish
      // before checking the advisory for the later publication.
      await act(async () => {
        for (const read of reads().filter(r => String(r.request_id).startsWith('assistant-origins-'))) {
          socket.message({type:'request_stream_events.ok', stream_id, request_id:read.request_id,
            session_generation:session.session_generation, complete:true,
            events:events.filter(e => e.daemon_seq < Number(read.before_daemon_seq))});
        }
      });
      const answer = (request_id: unknown, complete = true, timeout = false) => socket.message({
        type:'request_stream_events.ok', stream_id, request_id, session_generation:session.session_generation, complete,
        thread_origins_incomplete:timeout, events:timeout ? [{...post, raw:{assistant_composite:true, publish_kind:'prose'}}] : [post],
      });
      if (scenario === 'live') {
        await act(async () => socket.message({type:'chat.event', thread_origins_v1:true, event:post}));
        await tick(500);
      } else {
        await act(async () => {
          const done = stream.requestStreamEvents(stream_id, 100, {purpose:'focused-refetch'});
          answer(reads().filter(r => r.before_daemon_seq === undefined).at(-1)!.request_id);
          await done;
        });
        await tick(0);
        expect(row()).toBeTruthy();
        expect(proof()).toEqual(expected);
        if (scenario === 'unrelated denial') {
          const other = 'thr-' + 'b'.repeat(32);
          const access = stream.threadAccess(other);
          const type = 'thread_ledger.thread.status';
          statusResponse = {type:type + '.error', error_code:'thread_not_found'};
          await act(async () => {
            await expect(stream.readThreadLedger({type, thread_id:other}, 'missing-other'))
              .rejects.toMatchObject({code:'thread_not_found'});
          });
          expect(access.current()).toBe(false);
        } else {
          const prior = reads().length;
          await act(async () => socket.message({type:'assistant.thread_origins.changed', stream_id, refresh_only:true}));
          const repair = reads().slice(prior).find(read => String(read.request_id).startsWith('assistant-origins-'));
          expect(repair).toMatchObject({include_thread_origins:true, before_daemon_seq:12});
          const timeout = scenario === 'origin timeout';
          await act(async () => answer(repair!.request_id, timeout, timeout));
          await tick(250);
          expect(proof()).toEqual(expected);
          expect(row()).toBeTruthy();
          observe();
          await act(async () => {
            const done = stream.requestStreamEvents(stream_id, 100, {purpose:'focused-refetch'});
            answer(reads().filter(r => r.before_daemon_seq === undefined).at(-1)!.request_id);
            await done;
          });
        }
      }
      await tick(0);
      expect(screen.getByText(body)).toBeTruthy();
      observe();
      expect([...new Set(commits)]).toEqual(['Open ' + title]);
      expect([...new Set(colors)]).toEqual(['#55cfe7']);
      expect(proof()).toEqual(expected);
      expect(screen.queryByTestId('thread-reply-' + thread_id)).toBeNull();
      // The witness must also observe a real withdrawal without a body change.
      mounted = false;
      await act(async () => socket.message({type:'assistant.thread_origins.changed', stream_id, affected_seqs:[11]}));
      expect(proof()).toBeUndefined();
      expect(row()).toBeNull();
      expect(screen.getByText(body)).toBeTruthy();
    });

  test('Home publication keeps its link through ordinary refreshes, renames once and disappears on denial', async () => {
    const body = 'The outline is ready.';
    const first = 'Reading plan', renamed = 'Revised reading plan';
    const row = () => screen.queryByTestId('thread-named-answer-' + thread_id);
    const commits: (string | undefined)[] = [];
    let watching = false;
    const observe = () => {
      if (!watching || (!commits.length && !screen.queryByText(body))) return;
      const answer = row();
      commits.push(answer ? within(answer).queryByLabelText(/^Open /)?.props.accessibilityLabel : undefined);
    };
    const {event, stream_id, session} = await mountJourney('home', () => {
      const Home = require('../app/(tabs)/assistant').default;
      render(<React.Profiler id="publication" onRender={observe}><Home /></React.Profiler>);
    });
    const post = (title: string) => ({...event(11, body), kind:'ASSIST_TEXT', publish_kind:'prose', message_id:'publication:11',
      raw:{assistant_composite:true, publish_kind:'prose', thread_origin:{direction:'from', thread_id, title}}});
    const refresh = async (title: string) => {
      await act(async () => {
        const done = stream.requestStreamEvents(stream_id, 100, {purpose:'focused-refetch'});
        const read = frames('request_stream_events').at(-1)!;
        expect(read.include_thread_origins).toBe(true);
        socket.message({type:'request_stream_events.ok', stream_id, request_id:read.request_id,
          session_generation:session.session_generation, events:[post(title)]});
        await done;
      });
      await tick(0);
    };
    const browse = 'thread_ledger.thread.list';
    const before = frames(browse).length;
    holdBrowse = holdNextShow = watching = true;
    await refresh(first);
    expect(screen.getByText(body)).toBeTruthy();
    expect(row()).toBeTruthy();
    const link = within(row()!).getByLabelText('Open ' + first);
    fireEvent.press(link);
    expect(require('expo-router').useRouter().push).toHaveBeenLastCalledWith({
      pathname:'/pentacle/thread/[threadId]', params:{threadId:thread_id},
    });
    expect(screen.queryByTestId('thread-reply-' + thread_id)).toBeNull();
    await act(async () => socket.message({type:'assistant.thread_origins.changed', stream_id, refresh_only:true}));
    await refresh(first);
    const asked = frames(browse).slice(before);
    expect(asked.length).toBeGreaterThan(0);
    await act(async () => {
      for (const frame of asked) socket.message({...list, request_id:frame.request_id});
    });
    expect(heldShowFrame?.thread_id).toBe(thread_id);
    expect(screen.queryByTestId('thread-reply-' + thread_id)).toBeNull();
    await refresh(renamed);
    await refresh(renamed);
    expect(within(row()!).getByText(renamed)).toBeTruthy();
    expect(commits.filter((name, i) => !i || name !== commits[i - 1])).toEqual(['Open ' + first, 'Open ' + renamed]);
    watching = false;

    // Another reader learns access was revoked while the label's own record is still in flight.
    const type = 'thread_ledger.thread.status';
    statusResponse = {type:type + '.error', error_code:'thread_not_found'};
    await act(async () => {
      await expect(stream.readThreadLedger({type, thread_id}, 'denied-status')).rejects.toMatchObject({code:'thread_not_found'});
    });
    expect(row()).toBeNull();
    await act(async () => socket.message({...show, title:first, request_id:heldShowFrame!.request_id}));
    expect(row()).toBeNull();
    expect(screen.queryByTestId('thread-reply-' + thread_id)).toBeNull();
    expect(screen.getByText(body)).toBeTruthy();
  });

  test('Assistant labels one input, quotes only its exact parent and clears both on fresh omission', async () => {
    const { request, answer, accept } = await mountLinkedHome();
    const mark = await screen.findByTestId('thread-origin-' + thread_id);
    expect(mark.props.accessibilityLabel).toBe('Open ' + planner);
    const quote = screen.getByText('“Will this fit?”');
    expect(quote.props.numberOfLines).toBe(1);
    expect(StyleSheet.flatten(quote.props.style).fontSize).toBe(14.5);
    expect(screen.getByTestId('thread-reply-' + thread_id)).toBeTruthy();
    // The fixture names Assistant's session and the thread alike. Inspect the reply itself.
    const answerRow = screen.getByTestId('thread-quoted-answer-' + thread_id);
    expect(require('@testing-library/react-native').within(answerRow).queryByText(planner)).toBeNull();
    await accept([{...request, raw:{assistant_composite:true}}, {...answer,raw:{assistant_composite:true,publish_kind:'prose'}}]);
    await waitFor(() => expect(screen.queryByTestId('thread-origin-' + thread_id)).toBeNull());
    expect(screen.queryByText('“Will this fit?”')).toBeNull();
    expect(screen.queryByTestId('thread-reply-' + thread_id)).toBeNull();
    expect(screen.getByText('It fits on a phone.')).toBeTruthy();
  });

  test.each(['saved','registered'] as const)('Assistant retains separate %s and ordinary drafts across Cancel', async mode => {
    await mountLinkedHome(mode);
    fireEvent.changeText(input(), 'Ordinary draft');
    fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
    const cancel = await screen.findByLabelText('Cancel thread reply');
    expect(input().props.value).toBe('');
    fireEvent.changeText(input(), 'Thread draft');
    fireEvent.press(cancel);
    expect(input().props.value).toBe('Ordinary draft');
    fireEvent.press(screen.getByTestId('thread-reply-' + thread_id));
    await screen.findByLabelText('Cancel thread reply');
    await waitFor(() => expect(input().props.value).toBe('Thread draft'));
    expect(frames('send')).toHaveLength(0);
    expect(frames(append)).toHaveLength(0);
  });

  test.each(['registered', 'agent', 'home'])('%s never presents a staged photo to another account on the same stream', async route => {
    const {session} = await mountJourney(route);
    fireEvent.press(await screen.findByTestId('composer-plus-button'));
    fireEvent.press(await screen.findByTestId('composer-photo-button'));
    await screen.findByTestId('composer-attachment-thumb-0');
    const owner = mockStore.scopeHash();
    await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002')); });
    await act(async () => { welcome(); socket.message({type:'snapshot', events:[], sessions:[session]}); });
    if (route === 'registered') fireEvent.press(await screen.findByLabelText('Open ' + planner));
    await screen.findByTestId('composer-input');
    expect(mockStore.scopeHash()).toBeTruthy();
    expect(mockStore.scopeHash()).not.toBe(owner);
    expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
    expect(frames('send')).toHaveLength(0);
  });

  test.each([
    ['plain', 'missing'],
    ['saved', 'missing'], ['registered', 'missing'],
    ['saved', 'offered'], ['registered', 'offered'],
    ['saved', 'legacy'], ['registered', 'legacy'],
  ] as const)('Assistant sends after sparse live events (%s, %s)', async (mode, route) => {
    const {stream_id, request, answer, accept} = await mountLinkedHome(
      mode === 'registered' ? mode : 'saved', [thread_id], false, undefined,
      route === 'legacy' ? false : {protected_home_v1:true, ...(route === 'offered' && {home_direct_reply_v1:true})});
    // Composite broadcasts identify the stream without repeating inventory host/name.
    const live = [
      {stream_id, provider:'composite', daemon_seq:12, timestamp:entry(12,'Live input').happened_at,
        kind:'USER', text:'Live input', message_id:'live-input', raw:{assistant_composite:true}},
      {stream_id, provider:'composite', daemon_seq:13, timestamp:entry(13,'Live reply').happened_at,
        kind:'ASSIST_TEXT', text:'Live reply', message_id:'publication:13', reply_to_message_id:'live-input',
        publish_kind:'prose', raw:{assistant_composite:true, publish_kind:'prose', response_state:'final'}},
    ];
    await act(async () => {
      for (const event of live) socket.message({type:'chat.event', event});
    });
    await tick(150);
    await screen.findByText('Live reply');
    // A busy assistant can queue by stream id. Exercise the actual wire after it goes quiet.
    async function quiet() {
      await act(async () => socket.message({type:'chat.event', event:{stream_id, provider:'composite',
        timestamp:entry(14,'').happened_at, daemon_seq:14, kind:'WORKING', text:'', raw:{working:false}}}));
      expect(stream.getPentacleStreamState().workingByStream?.[stream_id]?.phase).toBe('idle');
    }
    if (mode !== 'plain') {
      await accept([request, answer, ...live]);
      if (route === 'missing') {
        fireEvent.changeText(input(), 'Another message');
        fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
        await screen.findByText(stream.homeReplyRefusal().message);
        expect(input().props.value).toBe('Another message');
        expect(input().props.editable).toBe(false);
        fireEvent.press(screen.getByLabelText('Cancel thread reply'));
        expect(input().props.value).toBe('Another message');
        expect(input().props.editable).toBe(true);
        expect([...frames('send'), ...frames(append), ...frames(legacy)]).toEqual([]);
      } else {
        if (route === 'offered') await quiet();
        await openReply();
        await sendReply('Addressed reply');
        if (route === 'offered') {
          expect(frames('send')).toEqual([expect.objectContaining({stream_id, message:'Addressed reply',
            protected_home_v1:true, reply_to_message_id:answer.message_id})]);
          await act(async () => socket.message({type:'send.result', request_id:frames('send')[0].request_id,
            delivery:'landed', to_stream_id:stream_id}));
        } else if (mode === 'saved') {
          expect(frames(append)[0]).toMatchObject({thread_id, input:'Addressed reply'});
        } else {
          expect(frames('send')[0]).toMatchObject({session_name:'fixture-handler', text:'Addressed reply'});
        }
        expect(replyLabel()).toBeNull();
      }
      await tick(500);
    }
    if (route !== 'offered') await quiet();
    if (mode === 'plain' || route !== 'missing') fireEvent.changeText(input(), 'Another message');
    await tick(150);
    expect(input().props.value).toBe('Another message');
    fireEvent.press(sendButton());
    await tick(150);
    expect(frames(legacy)).toHaveLength(0);
    expect(frames(append)).toHaveLength(route === 'legacy' && mode === 'saved' ? 1 : 0);
    const priorSend = route === 'offered' || (route === 'legacy' && mode === 'registered');
    expect(frames('send')).toHaveLength(priorSend ? 2 : 1);
    const ordinary = frames('send').at(-1);
    expect(ordinary).toMatchObject({stream_id, message:'Another message', msg_id:expect.any(String)});
    if (route !== 'legacy') expect(ordinary).toHaveProperty('protected_home_v1', true);
    expect(ordinary).not.toHaveProperty('reply_to_message_id');
    expect(ordinary).not.toHaveProperty('reply_to_question_id');
  });

  const replyLabel = () => screen.queryByText('Reply in ' + planner);
  const checkLine = () => screen.queryByText('Check delivery in the thread.');
  const modes = ['saved','registered'] as const;
  type Mode = typeof modes[number];
  async function openReply() {
    fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
    await screen.findByText('Reply in ' + planner);
  }
  async function mountReply(mode: Mode, ordinary = 'Unrelated') {
    storage.io.now = () => Date.now();
    await mountLinkedHome(mode);
    if (ordinary) fireEvent.changeText(input(), ordinary);
    await openReply();
  }
  async function sendReply(text: string) {
    fireEvent.changeText(input(), text);
    await tick(150);
    fireEvent.press(sendButton());
    await tick(150);
  }
  async function startRecording() {
    const { setVoiceLifecycle, voiceDelivery, resetVoicePresentationForTests } = voiceServices();
    await act(async () => {
      resetVoicePresentationForTests();
      setVoiceLifecycle({ foreground: true, unlocked: true });
      await voiceDelivery.initialize();
    });
    await waitFor(() => expect(screen.getByTestId('composer-mic-button').props.accessibilityState.disabled).toBe(false));
    fireEvent.press(screen.getByTestId('composer-mic-button'));
    await screen.findByLabelText('Stop and send');
  }
  test.each(['echo first', 'receipt first', 'retry'])('voice row continuity on Home with %s', async order => {
    mockRealVoice = true;
    holdVoiceTranscript = true;
    const trace = voiceRowTrace();
    const {stream_id, event} = await mountJourney('home', () => {
      const Home = require('../app/(tabs)/assistant').default;
      render(<React.Profiler id="voice" onRender={trace.observe}><Home /></React.Profiler>);
    });
    await startRecording();
    trace.start();
    fireEvent.press(screen.getByLabelText('Stop and send'));
    await screen.findByTestId('voice-bubble');
    await waitFor(() => expect(frames('transcribe_blob')).toHaveLength(1));
    await act(async () => socket.message({type:'transcribe_blob.ok', request_id:frames('transcribe_blob')[0].request_id,
      text:'Voice note', duration_s:2.5}));
    await waitFor(() => expect(frames('send')).toHaveLength(1));
    const first = frames('send')[0];
    expect(first).toMatchObject({stream_id, message:'Voice note', msg_id:expect.any(String)});
    await act(async () => socket.message({type:'send.result', request_id:first.request_id, to_stream_id:'other:chat', delivery:'landed'}));
    expect(screen.getByTestId('voice-send-sending')).toBeTruthy();
    expect(screen.getAllByText('Voice note')).toHaveLength(1);
    if (order === 'retry') {
      await act(async () => socket.message({type:'send.result', request_id:first.request_id, to_stream_id:stream_id,
        state:'not_landed', delivery:'not_landed'}));
      const retry = await screen.findByTestId('voice-send-retry');
      expect(screen.getByTestId('voice-send-discard')).toBeTruthy();
      expect(screen.queryByTestId('user-send-retry')).toBeNull();
      fireEvent.press(retry);
      await waitFor(() => expect(frames('send')).toHaveLength(2));
      expect(frames('send')[1].request_id).not.toBe(first.request_id);
      expect(frames('send')[1].msg_id).toBe(first.msg_id);
    }
    const {request_id, msg_id, meta} = frames('send').at(-1)!;
    const echo = {type:'chat.event', event:{...event(5, 'Voice note'), kind:'USER', meta, request_id,
      message_id:msg_id, optimistic_id:msg_id, raw:{assistant_composite:true, input_identity:msg_id, input_request_id:request_id}}};
    const landed = {type:'send.result', request_id, to_stream_id:stream_id, delivery:'landed'};
    for (const message of order === 'echo first' ? [echo, landed, echo] : [landed, echo, echo]) {
      await act(async () => socket.message(message));
    }
    await waitFor(() => expect(voiceServices().voiceDelivery.snapshot().takes).toHaveLength(0));
    expect(frames('send')).toHaveLength(order === 'retry' ? 2 : 1);
    expect(frames('transcribe_blob')).toHaveLength(1);
    expect(frames('upload_blob_init')).toHaveLength(1);
    trace.verify();
  });

  test('voice row continuity keeps two Home recordings with identical words distinct', async () => {
    mockRealVoice = true;
    const {stream_id} = await mountJourney('home');
    for (let count = 1; count <= 2; count++) {
      await startRecording();
      fireEvent.press(screen.getByLabelText('Stop and send'));
      await waitFor(() => expect(frames('send')).toHaveLength(count));
      const {request_id} = frames('send')[count - 1];
      await act(async () => socket.message({type:'send.result', request_id, to_stream_id:stream_id, delivery:'landed'}));
      await waitFor(() => expect(voiceServices().voiceDelivery.snapshot().takes).toHaveLength(0));
      expect(screen.getAllByText('Voice note')).toHaveLength(count);
      await tick(600);
    }
    expect(new Set(frames('send').map(row => row.msg_id)).size).toBe(2);
    expect(frames('send')).toHaveLength(2);
  });

  const replies = (mode: Mode) => mode === 'saved' ? frames(append).map(frame => frame.input)
    : frames('send').filter(frame => frame.session_name === 'fixture-handler').map(frame => frame.text);
  const homeSends = () => frames('send').filter(frame => frame.session_name !== 'fixture-handler');
  const refuse = (frame: Record<string, unknown>) => act(async () => {
    socket.message({type:'send.result', request_id:frame.request_id, delivery:'not_landed', reason:'pane_unavailable'});
  });
  const land = (frame: Record<string, unknown>) => act(async () => {
    socket.message({type:'send.result', request_id:frame.request_id, delivery:'landed', to_stream_id:lead.stream_id});
  });

  describe('a sent reply closes its label', () => {
    let alert: jest.SpyInstance;
    beforeEach(() => { alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {}); });
    afterEach(() => alert.mockRestore());

    test.each(modes)('%s: one send goes to the thread, the label is gone and the ordinary draft is back', async mode => {
      await mountReply(mode);
      fireEvent.changeText(input(), 'Addressed reply');
      await tick(150);
      const send = sendButton();
      fireEvent.press(send);
      fireEvent.press(send);
      await tick(150);
      expect(replies(mode)).toEqual(['Addressed reply']);
      expect(frames(append)).toHaveLength(mode === 'saved' ? 1 : 0);
      expect(homeSends()).toHaveLength(0);
      expect(replyLabel()).toBeNull();
      expect(screen.queryByLabelText('Cancel thread reply')).toBeNull();
      expect(input().props.value).toBe('Unrelated');
      expect(checkLine()).toBeNull();
      // A new tap on Reply starts empty.
      await openReply();
      expect(input().props.value).toBe('');
    });

    test.each(modes)('%s: the second half of a double tap never sends the ordinary draft', async mode => {
      await mountReply(mode);
      await sendReply('Addressed reply');
      expect(replyLabel()).toBeNull();
      fireEvent.press(sendButton());
      await tick(100);
      expect(homeSends()).toHaveLength(0);
      expect(input().props.value).toBe('Unrelated');
      await tick(500);
      fireEvent.press(sendButton());
      await tick(150);
      expect(homeSends()).toHaveLength(1);
      expect(replies(mode)).toEqual(['Addressed reply']);
    });

    test.each(modes)('%s: a new tap on Reply ends the wait of the double tap at once', async mode => {
      await mountReply(mode);
      await sendReply('First');
      if (mode === 'registered') await land(frames('send')[0]);
      const sentAt = Date.now();
      await openReply();
      fireEvent.changeText(input(), 'Second');
      fireEvent.press(sendButton());
      expect(Date.now() - sentAt).toBeLessThan(350);
      await tick(200);
      expect(replies(mode)).toEqual(['First', 'Second']);
      expect(replyLabel()).toBeNull();
    });

    test.each(modes)('%s: a failed first save leaves one reply with Retry', async mode => {
      await mountReply(mode);
      const write = storage.io.write;
      storage.io.write = async (path, contents) => {
        if (['thread_intent', 'registered_text'].includes(JSON.parse(contents).kind)) throw new Error('Storage full');
        await write(path, contents);
      };
      try {
        await sendReply('Addressed reply');
        expect(replies(mode)).toEqual([]);
        expect(replyLabel()).toBeTruthy();
        expect(input().props.value).toBe('');
        expect(screen.getByLabelText('Retry sending')).toBeTruthy();
      } finally { storage.io.write = write; }
    });

    test.each(modes)('%s: words typed after the tap keep the label', async mode => {
      await mountReply(mode);
      const write = storage.io.write;
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      storage.io.write = async (path, contents) => {
        if (['thread_intent', 'registered_text'].includes(JSON.parse(contents).kind)) await gate;
        await write(path, contents);
      };
      try {
        await sendReply('First');
        fireEvent.changeText(input(), 'Newer words');
        await act(async () => release());
        await tick(300);
        expect(replies(mode)).toEqual(['First']);
        expect(replyLabel()).toBeTruthy();
        expect(input().props.value).toBe('Newer words');
      } finally { storage.io.write = write; release(); }
    });

    test.each(modes)('%s: a late takeover never closes a newer label', async mode => {
      await mountReply(mode);
      const write = storage.io.write;
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      storage.io.write = async (path, contents) => {
        if (['thread_intent', 'registered_text'].includes(JSON.parse(contents).kind)) await gate;
        await write(path, contents);
      };
      try {
        await sendReply('First');
        fireEvent.press(screen.getByLabelText('Cancel thread reply'));
        await openReply();
        await act(async () => release());
        await tick(300);
        expect(replies(mode)).toEqual([]);
        expect(screen.getByLabelText('Retry sending')).toBeTruthy();
        expect(replyLabel()).toBeTruthy();
        expect(input().props.value).toBe('');
      } finally { storage.io.write = write; release(); }
    });

    test('a refused thread record keeps Retry through the next reply, without a line', async () => {
      await mountReply('saved');
      receipt = {type:append + '.error', error_code:'thread_transition_invalid'};
      await sendReply('Refused later');
      expect(replyLabel()).toBeNull();
      expect(input().props.value).toBe('Unrelated');
      expect(checkLine()).toBeNull();
      await openReply();
      expect(checkLine()).toBeNull();
      expect(screen.getByLabelText('Retry sending')).toBeTruthy();
      expect(frames(append)).toHaveLength(1);
    });

    test('a lost thread receipt keeps its row until the record is saved, without a line', async () => {
      await mountReply('saved');
      receipt = undefined;
      await sendReply('Receipt lost');
      expect(replyLabel()).toBeNull();
      expect(checkLine()).toBeNull();
      expect(screen.getByText('Receipt lost')).toBeTruthy();
      await tick(31_000);
      expect(checkLine()).toBeNull();
      expect(screen.getByText('Receipt lost')).toBeTruthy();
      expect(screen.getByText('Sending')).toBeTruthy();
      const [{request_id}] = frames(append);
      await act(async () => { await mockStore.recordThreadDelivery(String(request_id), thread_id, 'saved', 'route'); });
      expect(checkLine()).toBeNull();
      expect(screen.queryByText('Receipt lost')).toBeNull();
      expect(screen.queryByText('Sending')).toBeNull();
    });

    // The record settled it, so it has no row with Retry here.
    test.each(['not_delivered', 'failed_after_delivery'])('a reply to an earlier service that ends as %s is not silent', async state => {
      show = {...wire.show, title:planner};
      legacyReply = {state};
      await mountReply('saved');
      await sendReply('Old service');
      expect(frames(legacy)).toHaveLength(1);
      expect(replyLabel()).toBeNull();
      expect(input().props.value).toBe('Unrelated');
      expect(checkLine()).toBeTruthy();
      expect(screen.queryByLabelText('Retry sending')).toBeNull();
      await tick(150);
      expect(frames(legacy)).toHaveLength(1);
    });

    test('a registered reply that fails later shows Retry in its row until it gets through, without a line', async () => {
      await mountReply('registered');
      await sendReply('Fails later');
      expect(replyLabel()).toBeNull();
      expect(checkLine()).toBeNull();
      await refuse(frames('send')[0]);
      expect(checkLine()).toBeNull();
      expect(screen.getByLabelText('Retry sending')).toBeTruthy();
      expect(input().props.value).toBe('Unrelated');
      const [row] = Object.values(stream.getPentacleStreamState().optimisticSends ?? {});
      expect(row).toMatchObject({stream_id:lead.stream_id, status:'failed', text:'Fails later'});
      await act(async () => { void stream.retryOptimisticSend(row.optimistic_id); });
      await tick(150);
      expect(checkLine()).toBeNull();
      expect(replies('registered')).toEqual(['Fails later', 'Fails later']);
      await land(frames('send')[1]);
      expect(checkLine()).toBeNull();
      expect(homeSends()).toHaveLength(0);
    });

    test.each([['admitted', 'not_delivered'], ['delivered', 'failed_after_delivery'], ['delivered', 'answered']] as const)(
      'a reply to an earlier service that is %s and ends as %s after the next tap on Reply', async (first, end) => {
      show = {...wire.show, title:planner};
      legacyReply = {state:first};
      await mountReply('saved');
      await sendReply('Old service');
      const [{request_id}] = frames(legacy);
      expect(checkLine()).toBeNull();
      await openReply();
      expect(checkLine()).toBeNull();
      await act(async () => { await mockStore.recordThreadDelivery(String(request_id), thread_id, end, wire.append.dispatch_id); });
      if (end === 'answered') expect(checkLine()).toBeNull(); else expect(checkLine()).toBeTruthy();
    });

    test.each(['answered', 'failed_after_delivery'] as const)('a reply the thread sent again follows the new request, here %s', async end => {
      show = {...wire.show, title:planner};
      legacyReply = {state:'not_delivered'};
      await mountReply('saved');
      await sendReply('Old service');
      const [{request_id}] = frames(legacy);
      expect(checkLine()).toBeTruthy();
      await act(async () => {
        await mockStore.prepareThreadRetry(String(request_id), 'second-request', {threadId:thread_id, originalRequestId:String(request_id),
          readRequestId:'proof', state:'not_delivered', dispatchId:wire.append.dispatch_id});
        await mockStore.beginThreadDispatch('second-request', thread_id);
        await mockStore.recordThreadDelivery('second-request', thread_id, 'admitted', 'second-route');
      });
      expect(checkLine()).toBeNull();
      await act(async () => { await mockStore.recordThreadDelivery('second-request', thread_id, end, 'second-route'); });
      if (end === 'answered') expect(checkLine()).toBeNull(); else expect(checkLine()).toBeTruthy();
      expect(frames(legacy)).toHaveLength(1);
    });

    // Its row belongs to the earlier agent, so nothing of it is drawn here any more.
    test('a failed registered reply is not silent once its thread has another lead', async () => {
      await mountReply('registered');
      await sendReply('Fails, then the lead moves');
      await refuse(frames('send')[0]);
      expect(screen.getByLabelText('Retry sending')).toBeTruthy();
      expect(checkLine()).toBeNull();
      const moved = {stream_id:'hostc:fixture-other', generation:'other-generation'};
      const sessions = stream.getPentacleStreamState().sessions;
      await act(async () => socket.message({type:'snapshot', sessions:[...sessions, {...sessions[0], stream_id:moved.stream_id,
        host:'hostc', session_kind:'agent', session_name:'fixture-other', session_generation:moved.generation}], events:[]}));
      show = {...show, lead:moved, chat:moved};
      fireEvent.press(screen.getByTestId('thread-reply-' + thread_id));
      await tick(150);
      await openReply();
      expect(screen.queryByLabelText('Retry sending')).toBeNull();
      expect(checkLine()).toBeTruthy();
      expect(replies('registered')).toEqual(['Fails, then the lead moves']);
    });

    test('a registered reply without an answer reads Sending until its receipt comes, without a line', async () => {
      await mountReply('registered');
      await sendReply('No answer');
      // A live service answers pings: with the labels on their 120 second list clock no other frame comes in.
      const heartbeat = setInterval(() => socket.message({type:'pong'}), 1000);
      try { await tick(31_000); } finally { clearInterval(heartbeat); }
      expect(checkLine()).toBeNull();
      expect(screen.getByText('No answer')).toBeTruthy();
      expect(screen.getByText('Sending')).toBeTruthy();
      await land(frames('send')[0]);
      expect(checkLine()).toBeNull();
      expect(screen.queryByText('No answer')).toBeNull();
      expect(screen.queryByText('Sending')).toBeNull();
    });

    test('two open replies have a row each and no line', async () => {
      await mountReply('registered');
      await sendReply('One');
      await openReply();
      await sendReply('Two');
      expect(replies('registered')).toEqual(['One', 'Two']);
      const [one, two] = frames('send');
      await refuse(one);
      await refuse(two);
      const rows = () => Object.values(stream.getPentacleStreamState().optimisticSends ?? {});
      expect(rows().map(row => row.status)).toEqual(['failed', 'failed']);
      expect(screen.getAllByLabelText('Retry sending')).toHaveLength(2);
      for (const text of ['One', 'Two']) {
        expect(checkLine()).toBeNull();
        const row = rows().find(item => item.text === text)!;
        await act(async () => { void stream.retryOptimisticSend(row.optimistic_id); });
        await tick(150);
        await land(frames('send').at(-1)!);
      }
      expect(screen.queryByLabelText('Retry sending')).toBeNull();
    });

    test('the next ordinary send leaves Retry in place', async () => {
      await mountReply('registered');
      await sendReply('Fails later');
      await refuse(frames('send')[0]);
      expect(checkLine()).toBeNull();
      await tick(500);
      fireEvent.press(sendButton());
      await tick(150);
      expect(homeSends()).toHaveLength(1);
      expect(checkLine()).toBeNull();
      expect(screen.getByLabelText('Retry sending')).toBeTruthy();
    });

    test.each(modes)('%s: a failed reply never shows to another account', async mode => {
      await mountReply(mode);
      receipt = {type:append + '.error', error_code:'thread_transition_invalid'};
      await sendReply('Private');
      if (mode === 'registered') await refuse(frames('send')[0]);
      expect(checkLine()).toBeNull();
      await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002')); });
      await act(async () => welcome());
      expect(checkLine()).toBeNull();
      expect(screen.queryByLabelText('Retry sending')).toBeNull();
      expect(screen.queryByDisplayValue('Unrelated')).toBeNull();
    });

    test.each(modes)('%s: a photo closes the label too', async mode => {
      show = {...show, media_protocol:'thread_media_v1'};
      mockUpload.mockReset().mockResolvedValue([mockImage]);
      storage.files.set('file:///example.jpg', 'x'.repeat(123));
      await mountReply(mode);
      fireEvent.press(screen.getByTestId('composer-plus-button'));
      fireEvent.press(await screen.findByTestId('composer-photo-button'));
      await screen.findByTestId('composer-attachment-thumb-0');
      await sendReply('With a photo');
      await tick(300);
      expect(replyLabel()).toBeNull();
      expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
      expect(input().props.value).toBe('Unrelated');
      expect(homeSends()).toHaveLength(0);
      if (mode === 'saved') expect(frames(append)).toEqual([expect.objectContaining({input:'With a photo',
        attachments:[expect.objectContaining({key:mockImage.key})]})]);
      else expect(mockStore.snapshot().entries).toEqual([expect.objectContaining({kind:'photo', streamId:lead.stream_id})]);
    });

    describe('recordings', () => {
      async function record(mode: Mode, ordinary = 'Unrelated') {
        mockRealVoice = true;
        show = {...show, media_protocol:'thread_media_v1'};
        await mountReply(mode, ordinary);
        await startRecording();
        expect(replyLabel()).toBeTruthy();
      }
      // The Discard button is in the voice bar, which this screen does not mount.
      const discard = () => act(async () => {
        const { discardVoiceTake, voiceDelivery, voiceRecorder } = voiceServices();
        await discardVoiceTake(voiceRecorder.snapshot()?.recordingId ?? voiceDelivery.snapshot().takes[0].recordingId);
      });
      const spoken = (mode: Mode) => replies(mode).filter(text => text === 'Voice note');

      test.each(modes)('%s: the label stays while recording and closes when the recording is sent', async mode => {
        await record(mode);
        fireEvent.press(screen.getByLabelText('Stop and send'));
        await waitFor(() => expect(replyLabel()).toBeNull());
        await waitFor(() => expect(spoken(mode)).toHaveLength(1));
        expect(homeSends()).toHaveLength(0);
        expect(input().props.value).toBe('Unrelated');
        expect(checkLine()).toBeNull();
      });

      test.each(modes)('%s: a discarded recording keeps the label', async mode => {
        await record(mode);
        await discard();
        await waitFor(() => expect(voiceServices().voiceRecorder.isActive()).toBe(false));
        await tick(150);
        expect(replyLabel()).toBeTruthy();
        expect(spoken(mode)).toHaveLength(0);
      });

      test('a silent registered voice prefix returns to the addressed reply after switching back to Home', async () => {
        mockRealVoice = true;
        show = {...show, media_protocol:'thread_media_v1'};
        const { setVoiceLifecycle, voiceDelivery, resetVoicePresentationForTests, pressVoiceHeader, voiceRecorder } = voiceServices();
        await act(async () => {
          resetVoicePresentationForTests();
          setVoiceLifecycle({foreground:true, unlocked:true});
          await voiceDelivery.initialize();
        });
        await mountReply('registered');
        holdVoiceTranscript = true;
        fireEvent.changeText(input(), 'Reply only');
        await tick(150);
        await act(async () => { await pressVoiceHeader(); });
        await tick(200);
        expect(voiceRecorder.isActive()).toBe(true);
        await act(async () => { await voiceRecorder.send(); });
        await waitFor(() => expect(frames('transcribe_blob')).toHaveLength(1));
        await tick(1500);
        expect(replyLabel()).toBeNull();
        const { ASSISTANT_STREAM_ID } = require("../src/services/assistantIdentity");
        expect(mockStore.snapshot().drafts[ASSISTANT_STREAM_ID]).toBe('Unrelated');
        await act(async () => socket.message({type:'transcribe_blob.ok',
          request_id:frames('transcribe_blob')[0].request_id, text:'', duration_s:2.5}));
        await tick(1200);
        expect(input().props.value).toBe('Unrelated');
        expect(frames('send')).toEqual([]);
        await openReply();
        expect(input().props.value).toBe('Reply only');
        fireEvent.press(sendButton());
        await tick(300);
        expect(replies('registered')).toEqual(['Reply only']);
        expect(homeSends()).toHaveLength(0);
        expect(input().props.value).toBe('Unrelated');
      });

      test('a discarded recording ends its listeners at once', async () => {
        const { voiceDelivery } = voiceServices();
        const subscribe = voiceDelivery.subscribe, checks = new Set<() => void>();
        const spy = jest.spyOn(voiceDelivery, 'subscribe').mockImplementation((...args: unknown[]) => {
          const listener = args[0] as () => void, end = subscribe(listener);
          if (listener.name === 'check') checks.add(listener);
          return () => { checks.delete(listener); end(); };
        });
        try {
          await record('registered');
          expect(checks.size).toBe(1);
          await discard();
          expect(checks.size).toBe(0);
        } finally { spy.mockRestore(); }
      });

      test.each(modes)('%s: a recording that fails later shows the check line until Retry gets through', async mode => {
        failVoiceUpload = true;
        await record(mode);
        fireEvent.press(screen.getByLabelText('Stop and send'));
        await waitFor(() => expect(replyLabel()).toBeNull());
        await waitFor(() => expect(checkLine()).toBeTruthy());
        const { voiceDelivery } = voiceServices();
        failVoiceUpload = false;
        await act(async () => { void voiceDelivery.retry(voiceDelivery.snapshot().takes[0].recordingId); });
        await waitFor(() => expect(spoken(mode)).toHaveLength(1));
        await waitFor(() => expect(checkLine()).toBeNull());
      });

      test('the second half of a double tap never starts a recording for the Assistant', async () => {
        mockRealVoice = true;
        await mountReply('registered', '');
        const { setVoiceLifecycle, voiceDelivery, voiceRecorder, resetVoicePresentationForTests } = voiceServices();
        await act(async () => {
          resetVoicePresentationForTests();
          setVoiceLifecycle({ foreground: true, unlocked: true });
          await voiceDelivery.initialize();
        });
        await sendReply('Addressed reply');
        expect(replyLabel()).toBeNull();
        fireEvent.press(screen.getByTestId('composer-mic-button'));
        await tick(100);
        expect(voiceRecorder.isActive()).toBe(false);
        await tick(500);
        fireEvent.press(screen.getByTestId('composer-mic-button'));
        await tick(150);
        expect(voiceRecorder.isActive()).toBe(true);
      });
    });
  });

  // Labels are held between list reads, so a label can name a lead that has since moved; the tap re-reads it.
  test.each(['saved','registered'] as const)('Assistant refuses a %s reply at reply time when the lead moved after the label was read', async mode => {
    await mountLinkedHome(mode);
    await screen.findByTestId('thread-reply-' + thread_id);
    const reads = frames('thread_ledger.thread.show').length;
    const moved = {stream_id:'hostc:fixture-other', generation:'other-generation'};
    show = {...show, lead:moved, ...(mode === 'registered' && {chat:moved})};
    await tick(150);
    expect(frames('thread_ledger.thread.show')).toHaveLength(reads);
    expect(screen.getByTestId('thread-reply-' + thread_id)).toBeTruthy();
    fireEvent.changeText(input(), 'Home draft');
    fireEvent.press(screen.getByTestId('thread-reply-' + thread_id));
    await tick(150);
    expect(frames('thread_ledger.thread.show')).toHaveLength(reads + 1);
    expect(screen.getByText('Thread changed. Choose the thread again.')).toBeTruthy();
    expect(screen.queryByText('Reply in ' + planner)).toBeNull();
    expect(frames('send')).toHaveLength(0);
    expect(frames(append)).toHaveLength(0);
    expect(input().props.value).toBe('Home draft');
  });

  // The refused tap's own re-read replaces the held record, so the next tap goes to the new lead without a list read.
  test.each(['saved','registered'] as const)('Assistant heals a %s reply arrow from the refused tap when the lead moved', async mode => {
    await mountLinkedHome(mode);
    await screen.findByTestId('thread-reply-' + thread_id);
    const moved = {stream_id:'hostc:fixture-other', generation:'other-generation'};
    const sessions = stream.getPentacleStreamState().sessions;
    await act(async () => socket.message({type:'snapshot', sessions:[...sessions, {...sessions[0], stream_id:moved.stream_id,
      host:'hostc', session_kind:'agent', session_name:'fixture-other', session_generation:moved.generation}], events:[]}));
    show = {...show, lead:moved, ...(mode === 'registered' && {chat:moved})};
    const reads = frames('thread_ledger.thread.show').length, lists = frames('thread_ledger.thread.list').length;
    fireEvent.press(screen.getByTestId('thread-reply-' + thread_id));
    await tick(150);
    expect(screen.getByText('Thread changed. Choose the thread again.')).toBeTruthy();
    expect(frames('thread_ledger.thread.show')).toHaveLength(reads + 1);
    fireEvent.press(screen.getByTestId('thread-reply-' + thread_id));
    await screen.findByText('Reply in ' + planner);
    fireEvent.changeText(input(), 'To the new lead');
    await tick(150);
    fireEvent.press(sendButton());
    await tick(150);
    if (mode === 'saved') {
      expect(frames(append)).toEqual([expect.objectContaining({thread_id, input:'To the new lead'})]);
      expect(frames('send')).toHaveLength(0);
    } else {
      expect(frames('send')).toEqual([expect.objectContaining({host:'hostc', session_name:'fixture-other'})]);
      expect(frames(append)).toHaveLength(0);
    }
    expect(frames('thread_ledger.thread.list')).toHaveLength(lists);
  });

  // Finding 1: a tap's record belongs to the account, connection and front desk identity it started on.
  test.each(['saved','registered'] as const)('Assistant never lets a %s tap begun for another front desk identity supply the label or the reply', async mode => {
    const {request, answer, stream_id} = await mountLinkedHome(mode);
    await screen.findByTestId('thread-reply-' + thread_id);
    holdNextShow = true;
    fireEvent.press(screen.getByTestId('thread-reply-' + thread_id));
    await tick(150);
    expect(heldShowFrame).toBeDefined();
    // The front desk moves to a successor on the same connection, which proves the thread again.
    const sessions = stream.getPentacleStreamState().sessions;
    const socketBefore = socket;
    await act(async () => socket.message({type:'snapshot', events:[], sessions:sessions.map(s =>
      s.stream_id === stream_id ? {...s, session_generation:'successor-generation'} : s)}));
    await act(async () => {
      const done = stream.requestStreamEvents(stream_id, 100, {purpose:'focused-refetch'});
      const req = frames('request_stream_events').at(-1)!;
      expect(req.include_thread_origins).toBe(true);
      socket.message({type:'request_stream_events.ok', stream_id, session_generation:'successor-generation', request_id:req.request_id,
        events:[request, answer].map(e => ({...e, session_generation:'successor-generation'}))});
      await done;
    });
    await tick(150);
    expect(socket).toBe(socketBefore);
    expect(screen.getByTestId('thread-reply-' + thread_id)).toBeTruthy();
    expect(screen.getAllByText(planner).length).toBeGreaterThan(0);
    // The first identity's record answers late, naming another title.
    await act(async () => socket.message({request_id:heldShowFrame!.request_id, ...show, title:'Made-up earlier desk title'}));
    await tick(150);
    expect(screen.queryByText('Made-up earlier desk title')).toBeNull();
    expect(screen.queryByText('Reply in Made-up earlier desk title')).toBeNull();
    expect(screen.queryByText('Reply in ' + planner)).toBeNull();
    expect(frames('send')).toHaveLength(0);
    expect(frames(append)).toHaveLength(0);
  });

  // Only the latest tap's read places a record: an earlier tap's record answering after it changes nothing.
  test.each(['saved','registered'] as const)('Assistant keeps the later %s tap\'s record when an earlier tap\'s record answers after it', async mode => {
    await mountLinkedHome(mode);
    await screen.findByTestId('thread-reply-' + thread_id);
    holdNextShow = true;
    fireEvent.press(screen.getByTestId('thread-reply-' + thread_id));
    await tick(150);
    const earlier = heldShowFrame;
    expect(earlier).toBeDefined();
    show = {...show, title:'Made-up newer title'};
    fireEvent.press(screen.getByTestId('thread-reply-' + thread_id));
    await tick(150);
    expect(screen.getAllByText('Made-up newer title').length).toBeGreaterThan(0);
    await act(async () => socket.message({request_id:earlier!.request_id, ...show, title:'Made-up older title'}));
    await tick(150);
    expect(screen.queryByText('Made-up older title')).toBeNull();
    expect(screen.getAllByText('Made-up newer title').length).toBeGreaterThan(0);
  });

  describe('a reply to an assistant line is an ordinary assistant message while the daemon offers it', () => {
    const line = 'publication:11';
    const offlineLine = () => screen.queryByText('Not connected. Try again when the connection is back.');
    const { ASSISTANT_STREAM_ID } = require('../src/services/assistantIdentity');
    let alert: jest.SpyInstance;
    beforeEach(() => { alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {}); });
    afterEach(() => alert.mockRestore());
    async function mountOffered(mode: Mode = 'registered', offered = true) {
      storage.io.now = () => Date.now();
      return mountLinkedHome(mode, [thread_id], false, undefined, {home_direct_reply_v1:offered});
    }
    const sessions = (offered: boolean) => stream.getPentacleStreamState().sessions.map(session =>
      session.stream_id === ASSISTANT_STREAM_ID ? {...session, capabilities:{...session.capabilities, home_direct_reply_v1:offered}} : session);
    const offer = (offered: boolean) => act(async () => socket.message({type:'snapshot', sessions:sessions(offered), events:[]}));
    // Leaves the new connection without its session list, until the returned call sends one.
    async function reconnect() {
      const list = {true:sessions(true), false:sessions(false)};
      await act(async () => socket.close());
      await tick(5000);
      await act(async () => { socket = ThreadSocket.instances.at(-1)!; greet(socket); });
      await tick(150);
      return async (offered: boolean) => {
        await act(async () => socket.message({type:'snapshot', sessions:list[`${offered}`], events:[]}));
        await tick(300);
      };
    }
    const linked = (text: string) => expect.objectContaining({stream_id:ASSISTANT_STREAM_ID, message:text, reply_to_message_id:line});
    const ownRow = () => Object.values(stream.getPentacleStreamState().optimisticSends ?? {})
      .filter(row => row.stream_id === ASSISTANT_STREAM_ID);
    function nothingToTheLead() {
      expect(replies('registered')).toEqual([]);
      expect(frames(append)).toHaveLength(0);
    }

    describe.each(modes)('protected Home reply to a %s thread', mode => {
      const draft = 'Will the larger size fit?';
      beforeEach(() => { storage.io.now = () => Date.now(); });

      test.each(['absent', 'false'])('with the offer %s, Reply keeps the draft here, and what is sent stays on its failed row', async flag => {
        await mountLinkedHome(mode, [thread_id], false, undefined,
          flag === 'absent' ? {protected_home_v1:true} : {protected_home_v1:true, home_direct_reply_v1:false});
        fireEvent.changeText(input(), draft);
        fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
        await tick(150);
        const afterTap = input().props.value;
        const unavailable = !!screen.queryByText(stream.homeReplyRefusal().message);
        // Try sending the same words even if Reply switched to an empty thread composer.
        await sendReply(draft);
        expect([...frames('send'), ...frames(append), ...frames(legacy)]).toEqual([]);
        expect(afterTap).toBe(draft);
        expect(input().props.value).toBe('');
        expect(unavailable).toBe(true);
        expect(ownRow()).toEqual([expect.objectContaining({status:'failed', text:draft, reply_to_message_id:line})]);
        expect(screen.getByLabelText('Retry sending')).toBeTruthy();
        expect(screen.getAllByText(draft)).toHaveLength(1);
      });

      test('Cancel after a refused tap leaves an ordinary draft in the assistant chat', async () => {
        await mountLinkedHome(mode, [thread_id], false, undefined, {protected_home_v1:true});
        fireEvent.changeText(input(), draft);
        fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
        await screen.findByText(stream.homeReplyRefusal().message);
        expect(input().props.editable).toBe(false);
        await offer(true);
        expect(input().props.editable).toBe(false);
        fireEvent.press(screen.getByLabelText('Cancel thread reply'));
        expect(input().props.value).toBe(draft);
        expect(input().props.editable).toBe(true);
        expect(frames('send')).toEqual([]);
        await tick(150);
        fireEvent.press(sendButton());
        await tick(300);
        expect(frames('send')).toEqual([expect.objectContaining({stream_id:ASSISTANT_STREAM_ID, message:draft})]);
        expect(frames('send')[0]).not.toHaveProperty('reply_to_message_id');
        expect([...frames(append), ...frames(legacy)]).toEqual([]);
      });

      test('a pending reply keeps its original request and link across loss of the offer and Retry', async () => {
        await mountLinkedHome(mode, [thread_id], false, undefined, {protected_home_v1:true, home_direct_reply_v1:true});
        await openReply();
        await dropUnderway(draft);
        const [pending] = ownRow();
        expect(pending).toMatchObject({stream_id:ASSISTANT_STREAM_ID, reply_to_message_id:line, request_id:expect.any(String)});
        const request_id = pending.request_id;
        expect(mockStore.get(pending.optimistic_id)).toMatchObject({
          kind:'text', streamId:ASSISTANT_STREAM_ID, frame:{request_id, reply_to_message_id:line},
        });
        await (await reconnect())(false);
        expect(ownRow()).toEqual([expect.objectContaining({status:'failed', request_id, reply_to_message_id:line})]);
        expect(frames('send')).toEqual([]);
        await (await reconnect())(true);
        expect(frames('send')).toEqual([]);
        fireEvent.press(screen.getByLabelText('Retry sending'));
        await tick(300);
        expect(frames('send')).toEqual([linked(draft)]);
        expect(frames('send')[0]).toMatchObject({request_id, protected_home_v1:true});
        expect([...frames(append), ...frames(legacy)]).toEqual([]);
      });

      test('an offered reply sends the draft once in Home with the line attached', async () => {
        await mountLinkedHome(mode, [thread_id], false, undefined, {protected_home_v1:true, home_direct_reply_v1:true});
        fireEvent.changeText(input(), draft);
        await openReply();
        expect(input().props.value).toBe(draft);
        await tick(150);
        fireEvent.press(sendButton());
        await tick(150);
        expect(frames('send')).toEqual([linked(draft)]);
        expect(frames('send')[0]).toMatchObject({protected_home_v1:true});
        expect(frames('send')[0]).not.toHaveProperty('reply_to_question_id');
        expect([...frames(append), ...frames(legacy)]).toEqual([]);
      });
    });

    test.each(modes)('%s: one message with the link in this chat and nothing to the lead', async mode => {
      await mountOffered(mode);
      fireEvent.changeText(input(), 'Words typed before');
      await openReply();
      expect(input().props.value).toBe('Words typed before');
      await tick(150);
      const send = sendButton();
      fireEvent.press(send);
      fireEvent.press(send);
      await tick(150);
      expect(frames('send')).toEqual([linked('Words typed before')]);
      expect(frames('send')[0]).not.toHaveProperty('reply_to_question_id');
      nothingToTheLead();
      expect(ownRow()).toEqual([expect.objectContaining({text:'Words typed before', reply_to_message_id:line})]);
      expect(screen.getAllByText('Words typed before')).toHaveLength(1);
      expect(replyLabel()).toBeNull();
      expect(input().props.value).toBe('');
      expect(checkLine()).toBeNull();
    });

    test('an ordinary message after the reply has no link', async () => {
      await mountOffered();
      await openReply();
      await sendReply('Linked');
      await act(async () => socket.message({type:'send.result', request_id:frames('send')[0].request_id, delivery:'landed', to_stream_id:ASSISTANT_STREAM_ID}));
      await tick(500);
      await sendReply('Ordinary');
      expect(frames('send').map(frame => [frame.message, frame.reply_to_message_id])).toEqual([['Linked', line], ['Ordinary', undefined]]);
    });

    test('Cancel keeps the words and sends them without the link', async () => {
      await mountOffered();
      await openReply();
      fireEvent.changeText(input(), 'Changed my mind');
      fireEvent.press(screen.getByLabelText('Cancel thread reply'));
      expect(input().props.value).toBe('Changed my mind');
      await sendReply('Changed my mind');
      expect(frames('send')).toHaveLength(1);
      expect(frames('send')[0]).not.toHaveProperty('reply_to_message_id');
    });

    test('without the offer the reply goes to the lead as before', async () => {
      await mountOffered('registered', false);
      await openReply();
      await sendReply('Direct');
      expect(replies('registered')).toEqual(['Direct']);
      expect(homeSends()).toHaveLength(0);
      expect(frames('send')[0]).not.toHaveProperty('reply_to_message_id');
    });

    test('a reply sent while the assistant works keeps its link', async () => {
      await mountOffered();
      await act(async () => socket.message({type:'chat.event', event:{stream_id:ASSISTANT_STREAM_ID, provider:'composite',
        timestamp:entry(14, '').happened_at, daemon_seq:14, kind:'WORKING', text:'', raw:{working:true}}}));
      await tick(150);
      await openReply();
      await sendReply('Behind the turn');
      expect(frames('send')).toEqual([linked('Behind the turn')]);
      nothingToTheLead();
      expect(replyLabel()).toBeNull();
    });

    test('a photo is saved with the link', async () => {
      mockUpload.mockReset().mockResolvedValue([mockImage]);
      storage.files.set('file:///example.jpg', 'x'.repeat(123));
      await mountOffered();
      await openReply();
      fireEvent.press(screen.getByTestId('composer-plus-button'));
      fireEvent.press(await screen.findByTestId('composer-photo-button'));
      await screen.findByTestId('composer-attachment-thumb-0');
      await sendReply('With a photo');
      await tick(300);
      expect(mockStore.snapshot().entries).toEqual([expect.objectContaining({kind:'photo', streamId:ASSISTANT_STREAM_ID,
        frame:expect.objectContaining({message:'With a photo', reply_to_message_id:line})})]);
      nothingToTheLead();
      expect(replyLabel()).toBeNull();
      expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
    });

    describe('documents', () => {
      const plan = {uri:'file:///cache/composer-documents/k1-ab12.pdf', fileName:'Fixture plan.pdf', mimeType:'application/pdf',
        width:null, height:null, bytes:123, document:true};
      let pick: jest.SpyInstance;
      beforeEach(() => {
        storage.files.set(plan.uri, 'x'.repeat(123));
        pick = jest.spyOn(require('../src/services/imageCapture'), 'pickImageFromFiles').mockResolvedValue({asset:plan, release:async () => {}});
      });
      afterEach(() => pick.mockRestore());
      async function mountWithDocuments() {
        await mountOffered();
        await act(async () => socket.message({type:'snapshot', sessions:sessions(true), events:[], capabilities:{operator_documents_v1:true}}));
      }
      async function openFiles() {
        fireEvent.press(screen.getByTestId('composer-plus-button'));
        fireEvent.press(await screen.findByTestId('composer-file-button'));
        await tick(50);
      }

      test('Files takes images only while a label is open', async () => {
        const {ImageFileRefusedError} = require('../src/services/imageCapture');
        await mountWithDocuments();
        await openReply();
        pick.mockRejectedValueOnce(new ImageFileRefusedError('Only images can be attached in a thread.'));
        await openFiles();
        expect(pick.mock.calls).toEqual([['thread']]);
        expect(alert).toHaveBeenCalledWith('Pentacle', 'Only images can be attached in a thread.');
        expect(replyLabel()).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Cancel thread reply'));
        await openFiles();
        expect(pick).toHaveBeenLastCalledWith('offered', expect.any(Number));
        expect(screen.getByTestId('composer-attachment-file-0')).toBeTruthy();
      });

      test('a document from before the tap on Reply is refused at Send and leaves without the link after Cancel', async () => {
        await mountWithDocuments();
        await openFiles();
        expect(screen.getByTestId('composer-attachment-file-0')).toBeTruthy();
        await openReply();
        const submit = jest.spyOn(mockStore, 'submitDraft');
        await sendReply('About the plan');
        expect(alert.mock.calls).toEqual([['Pentacle', 'Only images can be attached in a thread.']]);
        // Refused before anything is taken from the box.
        expect(submit).not.toHaveBeenCalled();
        expect(replyLabel()).toBeTruthy();
        expect(input().props.value).toBe('About the plan');
        expect(screen.getByTestId('composer-attachment-file-0')).toBeTruthy();
        expect(ownRow()).toEqual([]);
        expect(mockStore.snapshot().entries).toEqual([]);
        fireEvent.press(screen.getByLabelText('Cancel thread reply'));
        fireEvent.press(sendButton());
        await tick(300);
        const {entries} = mockStore.snapshot();
        expect(entries).toEqual([expect.objectContaining({kind:'photo', documents:true, streamId:ASSISTANT_STREAM_ID,
          frame:expect.objectContaining({message:'About the plan'})})]);
        expect((entries[0] as {frame: object}).frame).not.toHaveProperty('reply_to_message_id');
        expect(ownRow()).toHaveLength(1);
        expect(input().props.value).toBe('');
        expect(screen.queryByTestId('composer-attachment-file-0')).toBeNull();
        nothingToTheLead();
      });
    });

    test('a refused reply stays here as failed with its words, and Retry uses the same way', async () => {
      await mountOffered();
      await openReply();
      await sendReply('Refused');
      await act(async () => socket.message({type:'send.error', request_id:frames('send')[0].request_id,
        error_code:'assistant_explicit_reply_unresolved', error:'assistant_explicit_reply_unresolved'}));
      await tick(150);
      expect(ownRow()).toEqual([expect.objectContaining({text:'Refused', status:'failed'})]);
      expect(screen.getAllByText('Refused')).toHaveLength(1);
      fireEvent.press(screen.getByLabelText('Retry sending'));
      await tick(300);
      expect(frames('send')).toEqual([linked('Refused'), linked('Refused')]);
      nothingToTheLead();
    });

    test('the end of the offer locks an open label and keeps the words', async () => {
      await mountOffered();
      await openReply();
      fireEvent.changeText(input(), 'Keep me');
      await tick(150);
      await offer(false);
      expect(replyLabel()).toBeNull();
      expect(input().props.editable).toBe(false);
      expect(input().props.value).toBe('Keep me');
      await offer(true);
      expect(input().props.editable).toBe(false);
      expect(frames('send')).toHaveLength(0);
      nothingToTheLead();
      fireEvent.press(screen.getByLabelText('Cancel thread reply'));
      expect(input().props.value).toBe('Keep me');
      expect(input().props.editable).toBe(true);
    });

    test('a new offer locks a label that was opened for the direct way', async () => {
      await mountOffered('registered', false);
      await openReply();
      fireEvent.changeText(input(), 'Direct words');
      await tick(150);
      await offer(true);
      expect(input().props.editable).toBe(false);
      expect(input().props.value).toBe('Direct words');
      expect(frames('send')).toHaveLength(0);
    });

    test('a new lead does not lock the label', async () => {
      await mountOffered();
      await openReply();
      fireEvent.changeText(input(), 'For whoever leads');
      const next = {...lead, generation:'rotated'};
      show = {...show, lead:next, chat:next};
      await tick(15_000);
      expect(replyLabel()).toBeTruthy();
      expect(input().props.editable).toBe(true);
      await sendReply('For whoever leads');
      expect(frames('send')).toEqual([linked('For whoever leads')]);
    });

    test('another account locks the label and does not see the words', async () => {
      await mountOffered();
      await openReply();
      fireEvent.changeText(input(), 'Private');
      await tick(150);
      await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002')); });
      await act(async () => welcome());
      expect(replyLabel()).toBeNull();
      expect(screen.queryByDisplayValue('Private')).toBeNull();
      expect(frames('send')).toHaveLength(0);
    });

    test('Send without a connection sends and queues nothing, and the next tap after it works', async () => {
      await mountOffered();
      await openReply();
      fireEvent.changeText(input(), 'Not yet');
      await tick(150);
      const list = sessions(true);
      await act(async () => socket.close());
      fireEvent.press(sendButton());
      await tick(100);
      expect(input().props.value).toBe('');
      expect(ownRow()).toMatchObject([{text:'Not yet', status:'failed'}]);
      expect(screen.getByLabelText('Retry sending')).toBeTruthy();
      await tick(5000);
      await act(async () => { socket = ThreadSocket.instances.at(-1)!; greet(socket); });
      await tick(150);
      // Connected, but the list of this connection is still missing.
      expect(screen.queryByTestId('composer-send-button')).toBeNull();
      await tick(100);
      expect(ownRow()).toMatchObject([{text:'Not yet', status:'failed'}]);
      await act(async () => socket.message({type:'snapshot', sessions:list, events:[]}));
      await tick(150);
      expect(offlineLine()).toBeNull();
      expect(frames('send')).toHaveLength(0);
      fireEvent.press(screen.getByLabelText('Retry sending'));
      await tick(300);
      expect(frames('send')).toEqual([linked('Not yet')]);
      expect(replyLabel()).toBeNull();
    });

    // The connection drops after the tap, while the message is still being saved.
    async function dropUnderway(text: string) {
      const write = storage.io.write;
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      storage.io.write = async (path, contents) => {
        if (JSON.parse(contents).kind === 'text') await gate;
        await write(path, contents);
      };
      await sendReply(text);
      const first = socket;
      await act(async () => socket.close());
      storage.io.write = write;
      await act(async () => release());
      await tick(150);
      expect(first.sent.filter(frame => frame.type === 'send')).toEqual([]);
    }

    async function stagePhoto() {
      mockUpload.mockReset().mockResolvedValue([mockImage]);
      storage.files.set('file:///example.jpg', 'x'.repeat(123));
      fireEvent.press(screen.getByTestId('composer-plus-button'));
      fireEvent.press(await screen.findByTestId('composer-photo-button'));
      await screen.findByTestId('composer-attachment-thumb-0');
    }
    /** The write of the outgoing message waits for the returned function, or fails with it. */
    function holdSave() {
      const write = storage.io.write;
      let settle!: (error?: Error) => void;
      const gate = new Promise<void>((resolve, reject) => { settle = error => error ? reject(error) : resolve(); });
      gate.catch(() => undefined);
      storage.io.write = async (path, contents) => {
        if (['text','photo'].includes(JSON.parse(contents).kind)) await gate;
        await write(path, contents);
      };
      return (error?: Error) => act(async () => { settle(error); storage.io.write = write; });
    }

    test.each(['registered', 'direct'])('a drag after Send wins over delayed %s admission and receipt', async route => {
      storage.io.now = () => Date.now();
      const { stream_id } = route === 'direct' ? await mountOffered() : await mountJourney('registered');
      if (route === 'direct') await openReply();
      receipt = undefined;
      // Ordinary registered text verifies its destination before sending. Only a
      // direct reply waits on this fixture's local outbox write.
      const save = route === 'direct' ? holdSave() : undefined;
      if (!save) holdNextShow = true;
      try {
        await sendReply('Still being saved');
        if (!save) expect(heldShowFrame?.thread_id).toBe(thread_id);
        expect(frames('send')).toHaveLength(0);
        const transcript = screen.getByTestId('transcript-list');
        fireEvent(transcript, 'scrollBeginDrag');
        readEarlier(420);
        fireEvent(transcript, 'scrollEndDrag', {nativeEvent:{contentOffset:{x:0,y:420}}});
        expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
      } finally {
        if (save) await save();
        else if (heldShowFrame) await act(async () => socket.message({...show, request_id:heldShowFrame!.request_id}));
      }
      await tick(300);
      expect(frames('send')).toHaveLength(1);
      expect(input().props.value).toBe('');
      const beforeReceipt = !!screen.queryByTestId('new-messages-pill');
      await act(async () => socket.message({type:'send.result', request_id:frames('send')[0].request_id,
        delivery:'landed', to_stream_id:stream_id}));
      await tick(300);
      expect(beforeReceipt).toBe(true);
      expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
      expect(frames('send')).toHaveLength(1);
    });

    test.each(['text', 'photo'])('%s: label stays until the reply is saved, and a second tap sends nothing', async kind => {
      await mountOffered();
      await openReply();
      if (kind === 'photo') await stagePhoto();
      const save = holdSave();
      await sendReply('Being saved');
      expect(replyLabel()).toBeTruthy();
      expect(input().props.value).toBe(kind === 'photo' ? 'Being saved' : '');
      if (kind === 'photo') {
        expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
        fireEvent.press(sendButton());
      } else expect(screen.queryByTestId('composer-send-button')).toBeNull();
      await tick(150);
      expect(ownRow()).toHaveLength(1);
      expect(frames('send')).toEqual([]);
      await save();
      await tick(300);
      expect(ownRow()).toHaveLength(1);
      if (kind === 'text') expect(frames('send')).toEqual([linked('Being saved')]);
      expect(replyLabel()).toBeNull();
      expect(input().props.value).toBe('');
      expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
      nothingToTheLead();
    });

    test.each(['text', 'photo'])('%s: a failed save gives only typed replies a Retry row', async kind => {
      await mountOffered();
      await openReply();
      if (kind === 'photo') await stagePhoto();
      const save = holdSave();
      await sendReply('Not stored');
      await save(new Error('Storage full'));
      await tick(300);
      expect(!!replyLabel()).toBe(kind === 'photo');
      expect(input().props.value).toBe(kind === 'photo' ? 'Not stored' : '');
      if (kind === 'photo') expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
      if (kind === 'text') {
        expect(ownRow()).toMatchObject([{status:'failed', text:'Not stored'}]);
        expect(screen.getByLabelText('Retry sending')).toBeTruthy();
      } else {
        expect(ownRow()).toEqual([]);
        expect(screen.queryByLabelText('Retry sending')).toBeNull();
      }
      expect(frames('send')).toEqual([]);
      expect(mockStore.snapshot().entries).toEqual([]);
      fireEvent.press(kind === 'photo' ? sendButton() : screen.getByLabelText('Retry sending'));
      await tick(300);
      expect(ownRow()).toHaveLength(1);
      if (kind === 'text') expect(frames('send')).toEqual([linked('Not stored')]);
      expect(replyLabel()).toBeNull();
      expect(input().props.value).toBe('');
      nothingToTheLead();
    });

    test('a failed save while the assistant works leaves one failed row', async () => {
      await mountOffered();
      await act(async () => socket.message({type:'chat.event', event:{stream_id:ASSISTANT_STREAM_ID, provider:'composite',
        timestamp:entry(14, '').happened_at, daemon_seq:14, kind:'WORKING', text:'', raw:{working:true}}}));
      await tick(150);
      await openReply();
      const save = holdSave();
      await sendReply('Behind the turn');
      await save(new Error('Storage full'));
      await tick(300);
      expect(replyLabel()).toBeNull();
      expect(input().props.value).toBe('');
      expect(ownRow()).toMatchObject([{status:'failed', text:'Behind the turn'}]);
      expect(frames('send')).toEqual([]);
    });

    test.each([true, false])('newer words typed while the reply is saved stay in the box (saved: %s)', async saved => {
      await mountOffered();
      await openReply();
      const save = holdSave();
      await sendReply('First');
      fireEvent.changeText(input(), 'Newer');
      await save(saved ? undefined : new Error('Storage full'));
      await tick(300);
      expect(input().props.value).toBe('Newer');
      expect(replyLabel()).toBeTruthy();
      expect(frames('send')).toEqual(saved ? [linked('First')] : []);
      expect(ownRow()).toHaveLength(1);
      if (!saved) expect(screen.getByLabelText('Retry sending')).toBeTruthy();
    });

    test.each([
      ['saved, the box not cleared yet', true, '', ''],
      ['saved, newer words in the box', true, 'Newer', 'Newer'],
      ['not saved', false, '', 'Caption once'],
      ['not saved, newer words in the box', false, 'Newer', 'Caption once\n\nNewer'],
    ] as const)('a kill during a photo reply keeps its caption in one place (%s)', async (_step, saved, newer, box) => {
      await mountOffered();
      await openReply();
      await stagePhoto();
      const save = holdSave();
      await sendReply('Caption once');
      if (newer) fireEvent.changeText(input(), newer);
      await tick(300);
      const copy = disk();
      let cut = false;
      const kill = () => {
        cut = true;
        storage.files.forEach((value, path) => copy.files.set(path, value));
        storage.dirs.forEach(path => copy.dirs.add(path));
      };
      const end = mockStore.subscribe(() => {
        if (saved && !cut && mockStore.snapshot().entries.some(entry => entry.kind === 'photo')) kill();
      });
      if (!saved) kill();
      await save();
      await tick(300);
      end();
      expect(cut).toBe(true);
      const {serverIdentity, credentialId} = stream.voiceTransportSnapshot();
      const cold: OutboxStore = new Store(copy.io);
      await cold.setScope({serverIdentity, credentialId:credentialId!});
      const {entries, drafts} = cold.snapshot();
      expect(entries).toEqual(saved ? [expect.objectContaining({kind:'photo',
        frame:expect.objectContaining({message:'Caption once', reply_to_message_id:line})})] : []);
      expect(drafts[ASSISTANT_STREAM_ID] ?? '').toBe(box);
    });

    test('two refused reply saves keep two independent Retry rows', async () => {
      await mountOffered();
      await openReply();
      const save = holdSave();
      await sendReply('First');
      await sendReply('Newer');
      expect(ownRow()).toHaveLength(2);
      await save(new Error('Storage full'));
      await tick(600);
      expect(input().props.value).toBe('');
      expect(frames('send')).toEqual([]);
      expect(ownRow().map(row => row.text)).toEqual(['First', 'Newer']);
      expect(screen.getAllByLabelText('Retry sending')).toHaveLength(2);
    });

    test('newer words typed while a photo reply cannot be saved stay behind its caption', async () => {
      await mountOffered();
      await openReply();
      await stagePhoto();
      const save = holdSave();
      await sendReply('First');
      fireEvent.changeText(input(), 'Newer');
      await save(new Error('Storage full'));
      await tick(300);
      expect(input().props.value).toBe('First\n\nNewer');
      expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
      expect(replyLabel()).toBeTruthy();
      expect(ownRow()).toEqual([]);
      expect(mockStore.snapshot().entries).toEqual([]);
    });

    test('two taps queue newer words once while the first reply is still saving', async () => {
      await mountOffered();
      await openReply();
      const save = holdSave();
      await sendReply('First');
      fireEvent.changeText(input(), 'Newer');
      const send = sendButton();
      fireEvent.press(send);
      fireEvent.press(send);
      await tick(150);
      expect(alert).not.toHaveBeenCalled();
      expect(input().props.value).toBe('');
      expect(frames('send')).toEqual([]);
      await save();
      await tick(300);
      expect(frames('send')).toEqual([linked('First'), linked('Newer')]);
      expect(ownRow()).toHaveLength(2);
      expect(input().props.value).toBe('');
      expect(replyLabel()).toBeNull();
      nothingToTheLead();
    });

    test('the next message leaves while a saved reply still waits for its receipt', async () => {
      await mountOffered();
      await openReply();
      await sendReply('First');
      await tick(700);
      await sendReply('Second');
      expect(frames('send').map(frame => [frame.message, frame.reply_to_message_id])).toEqual([['First', line], ['Second', undefined]]);
    });

    test('a new photo alone queues separately while the previous selection is saving', async () => {
      await mountOffered();
      await stagePhoto();
      const save = holdSave();
      await sendReply('First caption');
      await stagePhoto();
      expect(screen.getByTestId('composer-attachment-thumb-1')).toBeTruthy();
      const button = sendButton();
      fireEvent.press(button);
      fireEvent.press(button);
      await tick(100);
      await save();
      await tick(500);
      expect(alert).not.toHaveBeenCalled();
      expect(frames('send').map(frame => frame.message)).toEqual(['First caption', '']);
      for (const frame of frames('send')) expect(frame.attachments).toEqual([mockImage]);
      expect(input().props.value).toBe('');
      expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
    });

    test('a second draft saves once without the photo still being copied for the first', async () => {
      await mountOffered();
      await stagePhoto();
      const save = holdSave();
      await sendReply('Photo caption');
      fireEvent.changeText(input(), 'Text only');
      const button = sendButton();
      fireEvent.press(button);
      fireEvent.press(button);
      await tick(150);
      expect(input().props.value).toBe('');
      await save();
      await tick(400);
      expect(alert).not.toHaveBeenCalled();
      expect(frames('send').map(frame => frame.message)).toEqual(['Photo caption', 'Text only']);
      expect(frames('send')[1]).not.toHaveProperty('attachments');
      expect(mockStore.snapshot().entries).toEqual(expect.arrayContaining([
        expect.objectContaining({kind:'photo', frame:expect.objectContaining({message:'Photo caption'})}),
        expect.objectContaining({kind:'text', frame:expect.objectContaining({message:'Text only'})}),
      ]));
      expect(mockStore.snapshot().entries).toHaveLength(2);
      expect(input().props.value).toBe('');
    });

    test('an ordinary message leaves its box before it is saved', async () => {
      await mountOffered();
      const save = holdSave();
      await sendReply('Ordinary');
      expect(input().props.value).toBe('');
      expect(frames('send')).toEqual([]);
      await save();
      await tick(150);
      expect(frames('send').map(frame => frame.message)).toEqual(['Ordinary']);
      expect(input().props.value).toBe('');
    });

    test('a reply under way waits for the new session list and then leaves once with its link', async () => {
      await mountOffered();
      await openReply();
      await dropUnderway('Under way');
      const list = await reconnect();
      expect(frames('send')).toEqual([]);
      await list(true);
      expect(frames('send')).toEqual([linked('Under way')]);
      nothingToTheLead();
    });

    test('a reply under way fails here when the new session list has no offer, and never leaves by itself', async () => {
      await mountOffered();
      await openReply();
      await dropUnderway('Under way');
      await (await reconnect())(false);
      expect(frames('send')).toEqual([]);
      expect(ownRow()).toEqual([expect.objectContaining({text:'Under way', status:'failed'})]);
      expect(screen.getAllByText('Under way')).toHaveLength(1);
      await (await reconnect())(true);
      expect(frames('send')).toEqual([]);
      nothingToTheLead();
      fireEvent.press(screen.getByLabelText('Retry sending'));
      await tick(300);
      expect(frames('send')).toEqual([linked('Under way')]);
      nothingToTheLead();
    });

    test('an ordinary message with the same words waits and leaves beside a reply that still waits', async () => {
      await mountOffered();
      const working = (seq: number, value: boolean) => act(async () => socket.message({type:'chat.event', event:{stream_id:ASSISTANT_STREAM_ID,
        provider:'composite', timestamp:entry(seq, '').happened_at, daemon_seq:seq, kind:'WORKING', text:'', raw:{working:value}}}));
      await working(14, true);
      await tick(150);
      await openReply();
      await dropUnderway('OK');
      const list = await reconnect();
      // Only an idle chat sends without naming its row.
      await working(15, false);
      await tick(150);
      expect(stream.getPentacleStreamState().workingByStream?.[ASSISTANT_STREAM_ID]?.phase).toBe('idle');
      expect(replyLabel()).toBeNull();
      expect(ownRow()).toEqual([expect.objectContaining({text:'OK', status:'queued', reply_to_message_id:line})]);
      await tick(700);
      await sendReply('OK');
      expect(ownRow()).toHaveLength(2);
      await tick(300);
      expect(frames('send')).toEqual([]);
      expect(ownRow().find(row => row.reply_to_message_id)).toMatchObject({status:'queued', reply_to_message_id:line});
      await list(true);
      await tick(300);
      expect(frames('send').map(frame => [frame.message, frame.reply_to_message_id ?? null]).sort()).toEqual([['OK', null], ['OK', line]]);
      expect(new Set(frames('send').map(frame => frame.msg_id)).size).toBe(2);
      nothingToTheLead();
    });

    test('a reply with the same words never takes the row of a waiting ordinary message', async () => {
      await mountOffered();
      await dropUnderway('OK');
      const [ordinary] = ownRow();
      expect(ordinary).toMatchObject({text:'OK', status:'queued'});
      await act(async () => { void stream.sendPentacleMessage({streamId:ASSISTANT_STREAM_ID, text:'OK', replyToMessageId:line}).catch(() => undefined); });
      expect(ownRow()).toHaveLength(2);
      expect(ownRow().find(row => row.optimistic_id === ordinary.optimistic_id)).not.toHaveProperty('reply_to_message_id');
    });

    test('an ordinary message in the same order still leaves without the offer', async () => {
      await mountOffered();
      await dropUnderway('Ordinary');
      await (await reconnect())(false);
      expect(frames('send').map(frame => [frame.message, frame.reply_to_message_id])).toEqual([['Ordinary', undefined]]);
    });

    test('text from elsewhere closes an empty label and never touches the words of an open one', async () => {
      const { releaseDraft } = require('../src/services/composerDrafts');
      await mountOffered();
      await openReply();
      fireEvent.changeText(input(), 'Unfinished');
      let free: boolean | undefined;
      act(() => { free = releaseDraft(ASSISTANT_STREAM_ID); });
      expect(free).toBe(false);
      expect(input().props.value).toBe('Unfinished');
      expect(replyLabel()).toBeTruthy();
      expect(screen.getByText('Finish or cancel the thread reply first.')).toBeTruthy();
      fireEvent.changeText(input(), '');
      act(() => { free = releaseDraft(ASSISTANT_STREAM_ID); });
      expect(free).toBe(true);
      expect(replyLabel()).toBeNull();
      act(() => { free = releaseDraft(ASSISTANT_STREAM_ID); });
      expect(free).toBe(true);
    });

    describe('recordings', () => {
      const cancelLabel = () => screen.queryByLabelText('Cancel thread reply');
      const landHere = (frame: Record<string, unknown>) => act(async () => {
        socket.message({type:'send.result', request_id:frame.request_id, delivery:'landed', to_stream_id:ASSISTANT_STREAM_ID});
      });
      async function headerHome() {
        mockRealVoice = true;
        const { setVoiceLifecycle, voiceDelivery, resetVoicePresentationForTests } = voiceServices();
        await act(async () => {
          resetVoicePresentationForTests();
          setVoiceLifecycle({ foreground: true, unlocked: true });
          await voiceDelivery.initialize();
        });
        await mountOffered();
      }
      async function headerStart() {
        await act(async () => { await voiceServices().pressVoiceHeader(); });
        await tick(200);
      }
      test.each(['record again', 'tap Send'])('voice prefix belongs to one saved message while waiting for a receipt (%s)', async action => {
        await headerHome();
        fireEvent.changeText(input(), 'Prefix');
        await tick(150);
        await headerStart();
        await act(async () => { await voiceServices().voiceRecorder.send(); });
        await waitFor(() => expect(frames('send').map(f => f.message)).toEqual(['Prefix\nVoice note']));
        await tick(1500);
        const box = input().props.value;
        if (action === 'record again') {
          await headerStart();
          expect(voiceServices().voiceRecorder.isActive()).toBe(true);
          await act(async () => { await voiceServices().voiceRecorder.send(); });
        } else {
          const button = screen.queryByTestId('composer-send-button');
          if (button) fireEvent.press(button);
        }
        await tick(1500);
        await landHere(frames('send')[0]);
        await tick(2500);
        const expected = action === 'record again' ? ['Prefix\nVoice note', 'Voice note'] : ['Prefix\nVoice note'];
        expect(frames('send').map(f => f.message)).toEqual(expected);
        expect(box).toBe('');
      });

      async function holdTranscription() {
        await headerHome();
        holdVoiceTranscript = true;
        fireEvent.changeText(input(), 'Prefix');
        await tick(150);
        await headerStart();
        await act(async () => { await voiceServices().voiceRecorder.send(); });
        await waitFor(() => expect(frames('transcribe_blob')).toHaveLength(1));
        await tick(1500);
        return async (text = 'Voice note') => {
          holdVoiceTranscript = false;
          await act(async () => socket.message({type:'transcribe_blob.ok',
            request_id:frames('transcribe_blob')[0].request_id, text, duration_s:2.5}));
          await tick(1000);
        };
      }

      test.each(['record again', 'tap Send'])('voice prefix is used once during transcription (%s)', async action => {
        const finish = await holdTranscription();
        if (action === 'record again') {
          await headerStart();
          expect(voiceServices().voiceRecorder.isActive()).toBe(true);
          await act(async () => { await voiceServices().voiceRecorder.send(); });
        } else {
          const button = screen.queryByTestId('composer-send-button');
          if (button) fireEvent.press(button);
        }
        await tick(1500);
        await finish();
        expect(frames('send').map(f => f.message)).toEqual(['Prefix\nVoice note']);
        await landHere(frames('send')[0]);
        await tick(2500);
        expect(frames('send').map(f => f.message)).toEqual(action === 'record again'
          ? ['Prefix\nVoice note', 'Voice note'] : ['Prefix\nVoice note']);
      });

      test('voice prefix returns to the box once on silence, even after discard', async () => {
        const finish = await holdTranscription();
        expect(input().props.value).toBe('');
        await finish('   ');
        expect(frames('send')).toEqual([]);
        expect(input().props.value).toBe('Prefix');
        expect(voiceServices().voiceDelivery.snapshot().takes[0].draft.textPrefix).toBe('');
        fireEvent.press(await screen.findByTestId('voice-send-discard'));
        await tick(500);
        expect(input().props.value).toBe('Prefix');
        fireEvent.press(sendButton());
        await tick(300);
        expect(frames('send').map(f => f.message)).toEqual(['Prefix']);
      });

      test.each(['silence', 'save error'])('voice prefix has one owner during Retry after %s', async failure => {
        const finish = await holdTranscription();
        const { voiceTakeStore } = require('../src/services/voiceTakeStore');
        const save = jest.spyOn(voiceTakeStore, 'saveTranscription');
        if (failure === 'save error') save.mockRejectedValueOnce(new Error('storage_write_failed'));
        try { await finish(failure === 'silence' ? '' : 'Voice note'); }
        finally { save.mockRestore(); }
        const silent = failure === 'silence';
        expect(input().props.value).toBe(silent ? 'Prefix' : '');
        if (!silent) expect(screen.getAllByText('Prefix')).toHaveLength(1);
        holdVoiceTranscript = true;
        fireEvent.press(await screen.findByTestId('voice-send-retry'));
        await tick(1600);
        expect(frames('transcribe_blob')).toHaveLength(2);
        const button = screen.queryByTestId('composer-send-button');
        if (button) fireEvent.press(button);
        await tick(400);
        if (silent) await landHere(frames('send')[0]);
        await act(async () => socket.message({type:'transcribe_blob.ok',
          request_id:frames('transcribe_blob')[1].request_id, text:'Voice note', duration_s:2.5}));
        await tick(1500);
        expect(frames('send').map(f => f.message)).toEqual(silent ? ['Prefix', 'Voice note'] : ['Prefix\nVoice note']);
        expect(voiceTakeStore.snapshot().takes[0].draft.textPrefix).toBe('');
        await landHere(frames('send').at(-1)!);
        await waitFor(() => expect(voiceTakeStore.snapshot().takes).toHaveLength(0));
      });

      test.each(['silence', 'discard'])('voice prefix comes back ahead of a new edit on %s', async how => {
        const finish = await holdTranscription();
        fireEvent.changeText(input(), 'New edit');
        if (how === 'silence') await finish('');
        else await act(async () => {
          const {voiceDelivery} = voiceServices();
          await voiceDelivery.discard(voiceDelivery.snapshot().takes[0].recordingId);
        });
        await tick(500);
        expect(input().props.value).toBe('Prefix\n\nNew edit');
        expect(mockStore.snapshot().drafts[ASSISTANT_STREAM_ID]).toBe('Prefix\n\nNew edit');
        expect(frames('send')).toEqual([]);
      });

      test.each(['saved', 'refused'])('voice prefix returns once while a later text is being %s', async outcome => {
        const finish = await holdTranscription();
        const save = holdSave();
        await sendReply('Later');
        expect(input().props.value).toBe('');
        await finish('');
        await save(outcome === 'saved' ? undefined : new Error('disk full'));
        await tick(1200);
        expect(input().props.value).toBe('Prefix');
        if (outcome === 'refused') expect(ownRow().filter(row => row.text === 'Later')).toMatchObject([{status:'failed'}]);
        expect(frames('send').map(f => f.message)).toEqual(outcome === 'saved' ? ['Later'] : []);
      });

      test('voice prefix returns to Home and silent Retry keeps its own publication', async () => {
        await headerHome();
        await openReply();
        holdVoiceTranscript = true;
        fireEvent.changeText(input(), 'Prefix');
        await tick(150);
        await headerStart();
        await act(async () => { await voiceServices().voiceRecorder.send(); });
        await waitFor(() => expect(frames('transcribe_blob')).toHaveLength(1));
        holdVoiceTranscript = false;
        await act(async () => socket.message({type:'transcribe_blob.ok',
          request_id:frames('transcribe_blob')[0].request_id, text:'', duration_s:2.5}));
        await tick(1500);
        expect(input().props.value).toBe('Prefix');
        expect(frames('send')).toEqual([]);
        fireEvent.press(await screen.findByTestId('voice-send-retry'));
        await waitFor(() => expect(frames('send')).toEqual([linked('Voice note')]));
        expect(input().props.value).toBe('Prefix');
      });

      test('voice prefix does not block a different draft during transcription', async () => {
        const finish = await holdTranscription();
        await sendReply('Another');
        expect(frames('send').map(f => f.message)).toEqual(['Another']);
        fireEvent.changeText(input(), 'Still editing');
        await finish();
        expect(frames('send').map(f => f.message)).toEqual(['Another', 'Prefix\nVoice note']);
        expect(input().props.value).toBe('Still editing');
        const {voiceDelivery} = voiceServices();
        const id = voiceDelivery.snapshot().takes[0].recordingId;
        await act(async () => { await voiceDelivery.discard(id, {removeLocalCopy:true}); });
        expect(voiceDelivery.snapshot().takes[0].manifest.dispatchIntent?.payload.message).toBe('Prefix\nVoice note');
        expect(input().props.value).toBe('Still editing');
        await landHere(frames('send')[1]);
        await waitFor(() => expect(voiceDelivery.snapshot().takes).toHaveLength(0));
      });

      test('header start cancelled during the draft write returns words to the original account only', async () => {
        await headerHome();
        const {serverIdentity, credentialId} = stream.voiceTransportSnapshot();
        fireEvent.changeText(input(), 'Prefix');
        await tick(150);
        const write = storage.io.write;
        let resume!: () => void;
        const gate = new Promise<void>(resolve => { resume = resolve; });
        let clearing = false;
        storage.io.write = async (path, contents) => {
          const row = JSON.parse(contents);
          if (row.kind === 'draft' && row.text === '' && row.streamId === ASSISTANT_STREAM_ID) {
            clearing = true;
            await gate;
          }
          await write(path, contents);
        };
        try {
          let start!: Promise<unknown>;
          await act(async () => { start = Promise.resolve(voiceServices().pressVoiceHeader()); });
          await waitFor(() => expect(clearing).toBe(true));
          await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174005')); });
          await tick(200);
          await act(async () => { resume(); await start; });
          await tick(500);
        } finally { resume(); storage.io.write = write; }
        expect(voiceServices().voiceRecorder.isActive()).toBe(false);
        expect(mockStore.snapshot().drafts[ASSISTANT_STREAM_ID]).not.toBe('Prefix');
        expect(frames('send')).toEqual([]);
        await act(async () => { await voiceServices().voiceDelivery.discardHeld(); });
        const copy = disk();
        storage.files.forEach((v, k) => copy.files.set(k, v));
        storage.dirs.forEach(k => copy.dirs.add(k));
        const fresh: OutboxStore = new Store(copy.io);
        await fresh.setScope({serverIdentity, credentialId:credentialId!});
        expect(fresh.snapshot().drafts[ASSISTANT_STREAM_ID]).toBe('Prefix');
        expect(voiceServices().voiceDelivery.snapshot().heldCount).toBe(0);
      });

      test('voice prefix stays with the saved take across a draft restart during transcription', async () => {
        await holdTranscription();
        expect(voiceServices().voiceDelivery.snapshot().takes[0].draft.textPrefix).toBe('Prefix');
        const copy = disk();
        storage.files.forEach((v, k) => copy.files.set(k, v));
        storage.dirs.forEach(k => copy.dirs.add(k));
        const {serverIdentity, credentialId} = stream.voiceTransportSnapshot();
        const fresh: OutboxStore = new Store(copy.io);
        await fresh.setScope({serverIdentity, credentialId:credentialId!});
        expect(fresh.snapshot().drafts[ASSISTANT_STREAM_ID] ?? '').toBe('');
        expect(input().props.value).toBe('');
      });

      test('voice prefix reply releases the label before the next ordinary message', async () => {
        await headerHome();
        await openReply();
        fireEvent.changeText(input(), 'Prefix');
        await tick(150);
        await headerStart();
        expect(voiceServices().voiceRecorder.isActive()).toBe(true);
        await act(async () => { await voiceServices().voiceRecorder.send(); });
        await waitFor(() => expect(frames('send')).toEqual([linked('Prefix\nVoice note')]));
        expect(input().props.value).toBe('');
        expect(replyLabel()).toBeNull();
        await landHere(frames('send')[0]);
        await tick(1200);
        expect(replyLabel()).toBeNull();
        expect(input().props.value).toBe('');
        await sendReply('Next');
        expect(frames('send')[1].message).toBe('Next');
        expect(frames('send')[1]).not.toHaveProperty('reply_to_message_id');
      });

      test('voice prefix cannot take words already claimed by a pending text', async () => {
        await headerHome();
        const save = holdSave();
        await sendReply('Original');
        await headerStart();
        expect(voiceServices().voiceRecorder.isActive()).toBe(true);
        await save();
        await tick(300);
        await act(async () => { await voiceServices().voiceRecorder.send(); });
        await tick(1200);
        expect(frames('send').map(f => f.message)).toEqual(['Original','Voice note']);
      });

      async function record(reply = true) {
        mockRealVoice = true;
        await mountOffered();
        if (reply) await openReply();
        await startRecording();
      }

      test('one message with the link in this chat and nothing to the lead', async () => {
        await record();
        expect(replyLabel()).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Stop and send'));
        await waitFor(() => expect(replyLabel()).toBeNull());
        await waitFor(() => expect(frames('send')).toEqual([linked('Voice note')]));
        expect(frames('send')[0]).not.toHaveProperty('reply_to_question_id');
        expect(frames('upload_blob_init')[0].voice_operation).not.toHaveProperty('reply_to_message_id');
        expect(ownRow()).toEqual([expect.objectContaining({text:'Voice note', reply_to_message_id:line})]);
        nothingToTheLead();
        await landHere(frames('send')[0]);
        await waitFor(() => expect(voiceServices().voiceDelivery.snapshot().takes).toEqual([]));
        expect(checkLine()).toBeNull();
      });

      test('an ordinary recording has no link', async () => {
        await record(false);
        fireEvent.press(screen.getByLabelText('Stop and send'));
        await waitFor(() => expect(frames('send')).toHaveLength(1));
        expect(frames('send')[0]).toMatchObject({stream_id:ASSISTANT_STREAM_ID, message:'Voice note'});
        expect(frames('send')[0]).not.toHaveProperty('reply_to_message_id');
      });

      test('a discarded recording keeps the label and sends nothing', async () => {
        await record();
        // The Discard button is in the voice bar, which this screen does not mount.
        const { discardVoiceTake, voiceRecorder } = voiceServices();
        await act(async () => { await discardVoiceTake(voiceRecorder.snapshot().recordingId); });
        await waitFor(() => expect(voiceServices().voiceRecorder.isActive()).toBe(false));
        await tick(150);
        expect(replyLabel()).toBeTruthy();
        expect(frames('send')).toEqual([]);
        nothingToTheLead();
      });

      test('Cancel during the recording makes it an ordinary message', async () => {
        await record();
        fireEvent.press(screen.getByLabelText('Cancel thread reply'));
        expect(voiceServices().voiceRecorder.isActive()).toBe(true);
        fireEvent.press(screen.getByLabelText('Stop and send'));
        await waitFor(() => expect(frames('send')).toHaveLength(1));
        expect(frames('send')[0]).toMatchObject({stream_id:ASSISTANT_STREAM_ID, message:'Voice note'});
        expect(frames('send')[0]).not.toHaveProperty('reply_to_message_id');
        nothingToTheLead();
      });

      test('Reply on another line during the recording gives it that line and closes that label', async () => {
        mockRealVoice = true;
        const {request, answer, accept} = await mountOffered();
        const later = (seq: number) => ({daemon_seq:seq, timestamp:entry(seq, '').happened_at});
        await accept([request, answer, {...request, ...later(12), message_id:'prompt-12', text:'And on a tablet?'},
          {...answer, ...later(13), message_id:'publication:13', reply_to_message_id:'prompt-12', text:'There too.', raw:{...answer.raw,
            thread_origin:{...answer.raw.thread_origin, parent:{...answer.raw.thread_origin.parent, daemon_seq:12, message_id:'prompt-12', preview:'And on a tablet?'}}}}]);
        await screen.findByText('There too.');
        // The nearest row around these words, not a place in the list.
        const replyTo = (words: string) => {
          const button = 'thread-reply-' + thread_id;
          let row: ReturnType<typeof screen.getByText> | null = screen.getByText(words);
          while (row && !within(row).queryAllByTestId(button).length) row = row.parent;
          fireEvent.press(within(row!).getByTestId(button));
        };
        replyTo('It fits on a phone.');
        await waitFor(() => expect(replyLabel()).toBeTruthy());
        await startRecording();
        replyTo('There too.');
        await tick(150);
        fireEvent.press(screen.getByLabelText('Stop and send'));
        await waitFor(() => expect(frames('send')).toHaveLength(1));
        expect(frames('send')[0]).toMatchObject({message:'Voice note', reply_to_message_id:'publication:13'});
        expect(replyLabel()).toBeNull();
        nothingToTheLead();
      });

      test('Reply during a recording without a label gives it the line', async () => {
        await record(false);
        await openReply();
        fireEvent.press(screen.getByLabelText('Stop and send'));
        await waitFor(() => expect(frames('send')).toEqual([linked('Voice note')]));
        expect(replyLabel()).toBeNull();
      });

      test.each([
        ['Cancel', true, line, false], ['Reply', false, undefined, true], ['Cancel and Reply on the same line', true, line, true],
      ] as const)('%s while the recording is being saved is for the next message', async (step, labelled, sentLine, open) => {
        await record(labelled);
        const {voiceTakeStore} = require('../src/services/voiceTakeStore');
        const adopt = voiceTakeStore.adoptFinalized.bind(voiceTakeStore);
        let save!: () => void;
        const saving = new Promise<void>(resolve => { save = resolve; });
        const slow = jest.spyOn(voiceTakeStore, 'adoptFinalized').mockImplementation(async (...args: unknown[]) => { await saving; return adopt(...args); });
        try {
          fireEvent.press(screen.getByLabelText('Stop and send'));
          await waitFor(() => expect(slow).toHaveBeenCalled());
          if (labelled) fireEvent.press(screen.getByLabelText('Cancel thread reply'));
          if (step !== 'Cancel') await openReply();
        } finally {
          await act(async () => save());
          slow.mockRestore();
        }
        await waitFor(() => expect(frames('send')).toHaveLength(1));
        expect(frames('send')[0].reply_to_message_id).toBe(sentLine);
        await tick(150);
        expect(!!replyLabel()).toBe(open);
        nothingToTheLead();
      });

      test.each(['goes through', 'is discarded', 'loses its chat'])('the tap on Send is forgotten when the recording %s', async end => {
        await record();
        const {voiceRecorder, discardVoiceTake} = voiceServices();
        const {voiceTakeStore} = require('../src/services/voiceTakeStore');
        const id = voiceRecorder.snapshot().recordingId;
        // The label of a tap is a number under the recording's id.
        const taps = new Set<Map<unknown, unknown>>(), set = Map.prototype.set;
        Map.prototype.set = function (this: Map<unknown, unknown>, key, value) {
          if (key === id && typeof value === 'number') taps.add(this);
          return set.call(this, key, value);
        };
        const kept = () => [...taps].some(map => map.has(id));
        const save = end === 'goes through' ? undefined
          : jest.spyOn(voiceTakeStore, 'adoptFinalized').mockRejectedValue(new Error('Storage full'));
        try {
          fireEvent.press(screen.getByLabelText('Stop and send'));
          expect(kept()).toBe(true);
          if (save) {
            await waitFor(() => expect(save).toHaveBeenCalled());
            await tick(150);
            expect(kept()).toBe(true);
          }
        } finally { Map.prototype.set = set; save?.mockRestore(); }
        if (end === 'goes through') await waitFor(() => expect(frames('send')).toEqual([linked('Voice note')]));
        else if (end === 'is discarded') await act(async () => { await discardVoiceTake(id); });
        else screen.unmount();
        await tick(150);
        expect(taps.size).toBe(1);
        expect(kept()).toBe(false);
      });

      test.each([true, false])('Send before the new session list waits for it, offer there: %s', async offered => {
        await record();
        const list = await reconnect();
        fireEvent.press(screen.getByLabelText('Stop and send'));
        await tick(300);
        expect(frames('upload_blob_init')).toEqual([]);
        expect(frames('send')).toEqual([]);
        await list(offered);
        await tick(5000);
        if (offered) {
          await waitFor(() => expect(frames('send')).toEqual([linked('Voice note')]));
          await waitFor(() => expect(replyLabel()).toBeNull());
        } else {
          await screen.findByTestId('voice-send-retry');
          expect(screen.getByTestId('voice-send-discard')).toBeTruthy();
          expect(frames('upload_blob_init')).toEqual([]);
          expect(frames('send')).toEqual([]);
        }
        nothingToTheLead();
      });

      const sendFromElsewhere = () => act(async () => {
        const { sendVoiceTake, voiceRecorder } = voiceServices();
        await sendVoiceTake(voiceRecorder.snapshot().recordingId);
      });

      test.each([false, true])('leaving the chat is not Cancel, and the line stays (opened again: %s)', async again => {
        await record();
        screen.unmount();
        if (again) {
          await mountOffered();
          expect(replyLabel()).toBeNull();
        }
        expect(voiceServices().voiceRecorder.isActive()).toBe(true);
        await sendFromElsewhere();
        await waitFor(() => expect(frames('send')).toEqual([linked('Voice note')]));
        nothingToTheLead();
      });

      test('Reply during a recording and then leaving the chat keeps that line', async () => {
        await record(false);
        await openReply();
        await tick(150);
        screen.unmount();
        await sendFromElsewhere();
        await waitFor(() => expect(frames('send')).toEqual([linked('Voice note')]));
      });

      test('a label that closed with its own message gives nothing to a later recording', async () => {
        mockRealVoice = true;
        await mountOffered();
        await openReply();
        await sendReply('Typed reply');
        expect(replyLabel()).toBeNull();
        await landHere(frames('send')[0]);
        await tick(600);
        await startRecording();
        fireEvent.press(screen.getByLabelText('Stop and send'));
        await waitFor(() => expect(frames('send')).toHaveLength(2));
        expect(frames('send')[0]).toMatchObject({message:'Typed reply', reply_to_message_id:line});
        expect(frames('send')[1]).toMatchObject({message:'Voice note'});
        expect(frames('send')[1]).not.toHaveProperty('reply_to_message_id');
      });

      test('text from elsewhere never closes the label of a running recording', async () => {
        const { releaseDraft } = require('../src/services/composerDrafts');
        await record();
        let free: boolean | undefined;
        act(() => { free = releaseDraft(ASSISTANT_STREAM_ID); });
        expect(free).toBe(false);
        expect(replyLabel()).toBeTruthy();
      });

      test('the end of the offer keeps the recording here, and the locked label closes when Retry gets it through', async () => {
        await record();
        await offer(false);
        expect(replyLabel()).toBeNull();
        fireEvent.press(screen.getByLabelText('Stop and send'));
        await screen.findByTestId('voice-send-retry');
        expect(screen.getByTestId('voice-send-discard')).toBeTruthy();
        expect(frames('upload_blob_init')).toEqual([]);
        fireEvent.press(screen.getByTestId('voice-send-retry'));
        await tick(300);
        expect(frames('upload_blob_init')).toEqual([]);
        expect(frames('send')).toEqual([]);
        expect(cancelLabel()).toBeTruthy();
        await offer(true);
        await tick(300);
        // Nothing leaves by itself.
        expect(frames('upload_blob_init')).toEqual([]);
        fireEvent.press(await screen.findByTestId('voice-send-retry'));
        await waitFor(() => expect(frames('send')).toEqual([linked('Voice note')]));
        expect(cancelLabel()).toBeTruthy();
        await landHere(frames('send')[0]);
        await waitFor(() => expect(cancelLabel()).toBeNull());
        nothingToTheLead();
      });

      test.each([true, false])('a recording under way waits for the new session list, offer there: %s', async offered => {
        holdVoiceUpload = true;
        await record();
        fireEvent.press(screen.getByLabelText('Stop and send'));
        await waitFor(() => expect(frames('upload_blob_init')).toHaveLength(1));
        holdVoiceUpload = false;
        const list = await reconnect();
        expect(frames('upload_blob_init')).toEqual([]);
        await list(offered);
        await tick(5000);
        if (offered) await waitFor(() => expect(frames('send')).toEqual([linked('Voice note')]));
        else {
          await screen.findByTestId('voice-send-retry');
          expect(frames('upload_blob_init')).toEqual([]);
          expect(frames('send')).toEqual([]);
        }
        nothingToTheLead();
      });
    });
  });

  test.each(['saved','registered'] as const)('Assistant locks a changed %s binding until reselected and preserves the original draft', async mode => {
    await mountLinkedHome(mode);
    fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
    await screen.findByText('Reply in ' + planner);
    fireEvent.changeText(input(), 'Keep me');
    await tick(150);
    const original = show;
    show = {...show, lead:{...lead,generation:'rotated'}};
    fireEvent.press(sendButton());
    await tick(150);
    expect(frames('send')).toHaveLength(0);
    expect(frames(append)).toHaveLength(0);
    expect(input().props.editable).toBe(false);
    expect(input().props.value).toBe('');
    show = original;
    await tick(15000);
    expect(input().props.editable).toBe(false);
    fireEvent.press(screen.getByTestId('thread-reply-' + thread_id));
    await waitFor(() => expect(input().props.editable).toBe(true));
    expect(input().props.value).toBe('');
  });

  test.each(['saved','registered'] as const)('Send takes the words under a %s label that is no longer valid, and their row has Retry', async mode => {
    await mountLinkedHome(mode);
    const sessions = stream.getPentacleStreamState().sessions;
    fireEvent.changeText(input(), 'Home draft');
    fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
    await screen.findByText('Reply in ' + planner);
    fireEvent.changeText(input(), 'For the thread');
    await tick(150);
    // A new connection ends the label. Its words are still in the box.
    await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
    socket = ThreadSocket.instances.at(-1)!;
    await act(async () => { greet(socket); socket.message({type:'snapshot', sessions, events:[]}); });
    await tick(800);
    expect(screen.getByText('Thread changed. Choose the thread again.')).toBeTruthy();
    expect(input().props.value).toBe('For the thread');
    expect(sendButton()).toBeEnabled();
    fireEvent.press(sendButton());
    await tick(300);
    expect([...frames('send'), ...frames(append)]).toEqual([]);
    expect(input().props.value).toBe('Home draft');
    expect(screen.getAllByText('For the thread')).toHaveLength(1);
    fireEvent.press(screen.getByLabelText('Retry sending'));
    await tick(800);
    expect([...frames('send'), ...frames(append)].map(frame => frame.text ?? frame.input)).toEqual(['For the thread']);
    expect(input().props.value).toBe('Home draft');
  });

  test.each(['saved','registered'] as const)('Assistant never sends a %s reply to Home on denial', async mode => {
    await mountLinkedHome(mode);
    fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
    await screen.findByText('Reply in ' + planner);
    fireEvent.changeText(input(), 'Private');
    await tick(150);
    show = {type:'thread_ledger.thread.show.error',error_code:'thread_not_found'};
    fireEvent.press(sendButton());
    await tick(150);
    expect(frames('send')).toHaveLength(0);
    expect(frames(append)).toHaveLength(0);
    expect(screen.queryByTestId('thread-origin-' + thread_id)).toBeNull();
    expect(screen.queryByText('“Will this fit?”')).toBeNull();
    expect(input().props.editable).toBe(false);
    expect(input().props.value).toBe('');
  });

  test('Assistant uses the complete browse set for collisions, refreshes names, and reads off-list marks separately', async () => {
    const {threadMarks} = require('../src/services/threadViewModels');
    const path = () => require('@testing-library/react-native').within(screen.getByTestId('thread-origin-' + thread_id))
      .getByTestId('thread-mark-path').props.d;
    const initial = threadMarks([thread_id]).get(thread_id);
    const collision = Array.from({length:128}, (_,i) => 'thr-' + i.toString(16).padStart(32,'0'))
      .find(id => threadMarks([id]).get(id) === initial)!;
    const hidden = {...list.threads[0],thread_id:collision,canonical_thread_id:collision,title:'Not linked'};
    list = {...list, threads:[...list.threads,hidden]};
    const {request, answer} = await mountLinkedHome();
    const mark = await screen.findByTestId('thread-origin-' + thread_id);
    expect(path()).toBe(threadMarks([collision,thread_id]).get(thread_id));
    expect(path()).not.toBe(initial);
    fireEvent.press(mark);
    expect(require('expo-router').useRouter().push).toHaveBeenLastCalledWith({pathname:'/pentacle/thread/[threadId]',params:{threadId:thread_id}});
    list = {...list,threads:[hidden]};
    show = {...show,title:'Renamed offline project'};
    // The focused chat reads its list every 120 seconds; the thread left it, so its record is read again. The strip of
    // open threads above it reads its own once a minute.
    const lists = frames('thread_ledger.thread.list').length;
    await liveFor(119_000, [request, answer]);
    expect(frames('thread_ledger.thread.list')).toHaveLength(lists + 1);
    expect(path()).not.toBe(initial);
    await liveFor(1_000, [request, answer]);
    expect(frames('thread_ledger.thread.list')).toHaveLength(lists + 3);
    expect(path()).toBe(initial);
    expect(screen.getByLabelText('Reply in Renamed offline project')).toBeTruthy();
    expect(frames('thread_ledger.thread.list').every(frame => frame.view === 'open_attention')).toBe(true);
  });

  test.each(['Reading notes', 'Reading notes for the next planning meeting with the entire project team'])(
    'Assistant gives a single outgoing title its measured width up to the row edge: %s', async title => {
      show = {...show, title};
      await mountLinkedHome();
      const link = await screen.findByTestId('thread-origin-' + thread_id);
      const style = StyleSheet.flatten(link.props.style);
      expect(style).toMatchObject({minWidth:44, minHeight:44, maxWidth:'100%', justifyContent:'flex-end'});
      expect(style.flex).toBeUndefined();
      expect(link.props.accessibilityLabel).toBe('Open ' + title);
      const text = require('@testing-library/react-native').within(link).getByText(title);
      expect(text.props).toMatchObject({numberOfLines:1, ellipsizeMode:'tail'});
      expect(StyleSheet.flatten(text.props.style).flexShrink).toBe(1);
    },
  );

  test('the visible sender gains each thread tag once at filing before any answer, also after a tab return', async () => {
    const other = 'thr-' + 'b'.repeat(32), titles = {[thread_id]:'Demo playback', [other]:'Mobile'};
    list = {...list, threads:[thread_id, other].map(id => ({...wire.list.threads[0], thread_id:id, canonical_thread_id:id, merged_into:null, title:titles[id]}))} as typeof list;
    showReply = frame => ({...capable, thread_id:frame.thread_id as string, canonical_thread_id:frame.thread_id as string, title:titles[frame.thread_id as string]});
    const stack = threadStack(false, true);
    const {stream_id, session, event} = await mountJourney('home', stack.mount, true);
    const text = 'Check the controls';
    fireEvent.changeText(input(), text);
    fireEvent.press(sendButton());
    await waitFor(() => expect(homeSends()).toHaveLength(1));
    const {request_id, msg_id} = homeSends()[0];
    const echo = {...event(10, text), timestamp:new Date().toISOString(), provider:'composite', kind:'USER',
      message_id:msg_id, optimistic_id:msg_id, raw:{assistant_composite:true, input_identity:msg_id}};
    await act(async () => {
      socket.message({type:'send.result', request_id, to_stream_id:stream_id, delivery:'landed'});
      socket.message({type:'chat.event', event:echo});
    });
    await tick(200);
    expect(screen.getAllByText(text)).toHaveLength(1);
    expect(screen.queryByTestId('thread-origin-' + thread_id)).toBeNull();
    const page = (ids: string[]) => [{...echo, raw:{...echo.raw,
      thread_origin:{direction:'for', thread_ids:ids, sent_thread_ids:[]}}}];
    for (const ids of [[thread_id], [thread_id, other]]) {
      await act(async () => socket.message({type:'assistant.thread_origins.changed', stream_id, affected_seqs:[10]}));
      const req = frames('request_stream_events').at(-1)!;
      expect(req).toMatchObject({include_thread_origins:true, before_daemon_seq:11, limit:1});
      await act(async () => socket.message({type:'request_stream_events.ok', stream_id,
        session_generation:session.session_generation, request_id:req.request_id, events:page(ids)}));
      for (const id of ids) {
        await screen.findByTestId('thread-origin-' + id);
        expect(screen.getAllByTestId('thread-origin-' + id)).toHaveLength(1);
        expect(screen.getByTestId('thread-origin-' + id).props.accessibilityLabel).toBe('Open ' + titles[id]);
      }
      expect(screen.getAllByText(text)).toHaveLength(1);
      expect(screen.queryByText(/^Sent to /)).toBeNull();
    }
    await stack.press('threads');
    await stack.press('assistant');
    for (const id of [thread_id, other]) await screen.findByTestId('thread-origin-' + id);
    expect(homeSends()).toHaveLength(1);
  });

  test.each(['words', 'photo'] as const)('Assistant shows every answer to one message of two threads once, and a quote finds it again from each (%s)', async kind => {
    const other = 'thr-' + 'b'.repeat(32), titles = {[thread_id]:'Demo playback', [other]:'Mobile'};
    list = {...list, threads:[thread_id, other].map(id => ({...wire.list.threads[0], thread_id:id, canonical_thread_id:id, merged_into:null, title:titles[id]}))} as typeof list;
    showReply = frame => ({...capable, thread_id:frame.thread_id as string, canonical_thread_id:frame.thread_id as string, title:titles[frame.thread_id as string]});
    const { request, answer, accept, stream_id } = await mountLinkedHome('saved', [thread_id, other]);
    const text = kind === 'words' ? 'Two things at once' : '';
    // A photo without words has no preview, so its answers show the thread name alone.
    const parent = {stream_id, daemon_seq:20, message_id:'prompt-20', ...(text && {preview:text})};
    const asked = {...request, daemon_seq:20, message_id:'prompt-20', text, ...(!text && {attachments:[{key:'a'.repeat(64), mime:'image/png', bytes:68}]}),
      raw:{...request.raw, thread_origin:{direction:'for', thread_ids:[thread_id, other], sent_thread_ids:[thread_id, other]}}};
    const from = (id: string, n: number, words: string) => ({...answer, daemon_seq:n, message_id:'publication:' + n, reply_to_message_id:'prompt-20', text:words,
      raw:{...answer.raw, thread_origin:{direction:'from', thread_id:id, title:titles[id], handover:true, parent}}});
    // Each thread answers, and later gives one more result to the same message.
    const answers = [[other, 22, 'The slider is too wide.'], [thread_id, 23, 'Seeking drops the sound.'],
      [other, 40, 'The slider fits now.'], [thread_id, 41, 'The sound stays.']] as const;
    const page = [asked, ...answers.map(([id, n, words]) => from(id, n, words))];
    const messages = () => screen.UNSAFE_queryAllByType(FlatList).find(node => node.props.testID === 'transcript-list')!.props.data as {messageId?:string}[];
    const boxed = (id: string, words: string) => screen.getAllByTestId((text ? 'thread-quoted-answer-' : 'thread-named-answer-') + id)
      .map(require('@testing-library/react-native').within).find((view: any) => view.queryByText(words)) as any;
    await accept(page.slice(0, 3));
    for (const event of page.slice(3)) await act(async () => socket.message({type:'chat.event', event}));
    await tick(150);
    for (let read = 0; read < 2; read++) {
      await accept(page);
      for (const [id, , words] of answers) {
        const box = boxed(id, words);
        expect(!!box.queryByText('“' + text + '”')).toBe(kind === 'words');
        expect(!!box.queryByLabelText('Show original message in ' + titles[id])).toBe(kind === 'words');
        expect(box.getByLabelText('Open ' + titles[id])).toBeTruthy();
        expect(screen.getAllByText(words)).toHaveLength(1);
      }
      expect(screen.queryByText(/undefined|“”/)).toBeNull();
      expect(messages().filter(row => row.messageId === 'prompt-20')).toHaveLength(1);
    }
    if (text) for (const [id, , words] of answers) {
      const jump = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => {});
      try {
        fireEvent.press(boxed(id, words).getByLabelText('Show original message in ' + titles[id]));
        await tick(300);
        // Exactly the original, not another answer.
        expect(jump).toHaveBeenCalledWith(expect.objectContaining({index:messages().findIndex(row => row.messageId === 'prompt-20')}));
        expect(screen.queryByText(/Original message unavailable/)).toBeNull();
        fireEvent.press(screen.getByLabelText('Back to reply'));
      } finally { jump.mockRestore(); }
    }
  });

  test('Assistant preserves eight individual targets and names two out-of-order replies without quoting', async () => {
    const ids = [thread_id, ...Array.from({length:7}, (_,i) => 'thr-' + i.toString(16).repeat(32))];
    const targets = ids.map((id,i) => ({...show,thread_id:id,canonical_thread_id:id,title:'Destination '+i}));
    list = {...list, threads:targets};
    const original = stream.readThreadLedger;
    const read = jest.spyOn(stream,'readThreadLedger').mockImplementation((...args) => {
      const [frame] = args;
      if (frame.type !== 'thread_ledger.thread.show') return original(...args);
      return Promise.resolve(targets.find(row => row.thread_id === frame.thread_id));
    });
    try {
      const {answer,accept} = await mountLinkedHome('saved',ids);
      const other = {...answer,message_id:'publication:12',daemon_seq:12,text:'Last item answered.',
        raw:{...answer.raw,thread_origin:{direction:'from',thread_id:ids[7]}}};
      await accept([other]);
      await screen.findByTestId('thread-named-answer-' + ids[7]);
      expect(screen.getAllByTestId(/^thread-origin-/).map(mark => mark.props.testID)).toEqual(ids.map(id => 'thread-origin-'+id));
      const within = require('@testing-library/react-native').within;
      for (const [i,id] of ids.entries()) {
        const mark = screen.getByTestId('thread-origin-'+id);
        expect(StyleSheet.flatten(mark.props.style)).toMatchObject({minWidth:44,minHeight:44});
        expect(mark.props.accessibilityLabel).toBe('Open Destination '+i);
        expect(within(mark).queryByText('Destination '+i)).toBeNull();
      }
      for (const i of [0,7]) {
        const answerRow = within(screen.getByTestId('thread-named-answer-'+ids[i]));
        expect(answerRow.getByText('Destination '+i)).toBeTruthy();
        expect(answerRow.getByText(i === 7 ? 'Last item answered.' : 'It fits on a phone.')).toBeTruthy();
      }
      expect(screen.queryByTestId(/^thread-quote-/)).toBeNull();
    } finally { read.mockRestore(); }
  });

  test.each([420, -8198])('Assistant quote returns to a valid reading position after native offset %i', async y => {
    const jump = jest.spyOn(FlatList.prototype,'scrollToIndex').mockImplementation(() => {});
    const back = jest.spyOn(FlatList.prototype,'scrollToOffset').mockImplementation(() => {});
    try {
      await mountLinkedHome();
      const quote = await screen.findByTestId('thread-quote-'+thread_id);
      const transcript = screen.getByTestId('transcript-list');
      fireEvent.scroll(transcript, {nativeEvent:{contentOffset:{x:0,y},
        layoutMeasurement:{width:360,height:565}, contentSize:{width:360,height:1791}}});
      fireEvent.press(quote);
      await tick(60);
      const rows = screen.UNSAFE_getAllByType(FlatList).find(row => row.props.testID === 'transcript-list')!.props.data;
      expect(jump).toHaveBeenCalledWith(expect.objectContaining({index:rows.findIndex((row:any) => row.messageId === 'prompt-10')}));
      fireEvent.press(screen.getByLabelText('Back to reply'));
      expect(back).toHaveBeenLastCalledWith({offset:y < 0 ? 0 : 420,animated:false});
      back.mockClear();
      fireEvent(transcript,'scrollBeginDrag');
      fireEvent.scroll(transcript,{nativeEvent:{contentOffset:{x:0,y:743},
        layoutMeasurement:{width:360,height:565}, contentSize:{width:360,height:6503}}});
      fireEvent(transcript,'scrollEndDrag',{nativeEvent:{velocity:{x:0,y:0}}});
      fireEvent(transcript,'contentSizeChange',360,2131);
      await tick(250);
      expect(back).not.toHaveBeenCalled();
    } finally { jump.mockRestore(); back.mockRestore(); }
  });

  test('Back from a quote retains reading intent across a passive zero', async () => {
    const jump = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => {});
    const back = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    try {
      await mountLinkedHome();
      readEarlier(420);
      readEarlier(0);
      expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
      fireEvent.press(await screen.findByTestId('thread-quote-'+thread_id));
      await tick(60);
      expect(jump).toHaveBeenCalled();
      fireEvent.press(screen.getByLabelText('Back to reply'));
      // Only subsequent automatic corrections count here. Back has its own target.
      back.mockClear();
      fireEvent(screen.getByTestId('transcript-list'), 'contentSizeChange', 360, 2131);
      await tick(250);
      expect(back).not.toHaveBeenCalledWith(expect.objectContaining({offset:0}));
      expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
    } finally { jump.mockRestore(); back.mockRestore(); }
  });

  test.each(['visible', 'timeout', 'back', 'drag'] as const)('Assistant unmeasured quote requires exact visibility (%s)', async mode => {
    const scrollIndex = jest.spyOn(FlatList.prototype,'scrollToIndex').mockImplementation(() => {});
    const scrollOffset = jest.spyOn(FlatList.prototype,'scrollToOffset').mockImplementation(() => {});
    try {
      await mountLinkedHome();
      const quote = await screen.findByTestId('thread-quote-'+thread_id);
      const list = screen.UNSAFE_getAllByType(FlatList).find(row => row.props.testID === 'transcript-list')!;
      const index = list.props.data.findIndex((row:any) => row.messageId === 'prompt-10');
      expect(index).toBeGreaterThanOrEqual(0);
      readEarlier();
      fireEvent.press(quote);
      await tick(60);
      expect(scrollIndex).toHaveBeenCalledWith(expect.objectContaining({index}));
      const before = scrollIndex.mock.calls.length;
      // React Native signals that the requested index is not measured and
      // the attempted exact position could not be reached.
      await act(async () => list.props.onScrollToIndexFailed({index,highestMeasuredFrameIndex:0,averageItemLength:20}));
      expect(scrollOffset).toHaveBeenCalledWith({offset:index*20,animated:false});
      const prove = (at: number) => list.props.viewabilityConfigCallbackPairs[1].onViewableItemsChanged({
        viewableItems:[{isViewable:true,item:list.props.data[at],index:at}],changed:[],
      });
      prove(index === 0 ? 1 : 0);
      if (mode === 'drag') {
        const transcript = screen.getByTestId('transcript-list');
        fireEvent(transcript, 'touchStart');
        fireEvent(transcript, 'scrollBeginDrag');
        readEarlier(730);
        scrollOffset.mockClear();
        await tick(600);
        expect(scrollIndex).toHaveBeenCalledTimes(before);
        expect(scrollOffset).not.toHaveBeenCalled();
        return;
      }
      if (mode === 'back') {
        fireEvent.press(screen.getByLabelText('Back to reply'));
        await tick(2000);
        expect(scrollIndex).toHaveBeenCalledTimes(before);
        expect(scrollOffset).toHaveBeenLastCalledWith({offset:420,animated:false});
        return;
      }
      await tick(200);
      expect(scrollIndex.mock.calls.length).toBeGreaterThan(before);
      expect(scrollIndex).toHaveBeenLastCalledWith(expect.objectContaining({index}));
      if (mode === 'visible') prove(index);
      const attempts = scrollIndex.mock.calls.length;
      await tick(2000);
      expect(!!screen.queryByText(/Original message unavailable/)).toBe(mode === 'timeout');
      if (mode === 'visible') expect(scrollIndex).toHaveBeenCalledTimes(attempts);
      expect(scrollIndex.mock.calls.length).toBeLessThanOrEqual(4);
      fireEvent.press(screen.getByLabelText('Back to reply'));
      expect(scrollOffset).toHaveBeenLastCalledWith({offset:420,animated:false});
    } finally { scrollIndex.mockRestore(); scrollOffset.mockRestore(); }
  });


  test('Assistant shows an unavailable original when an off-page quote cannot be located and keeps Back', async () => {
    await mountLinkedHome('saved', [thread_id], true);
    readEarlier();
    fireEvent.press(await screen.findByTestId('thread-quote-'+thread_id));
    await tick(2000);
    expect(screen.getByText(/Original message unavailable/)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Back to reply'));
    expect(screen.queryByLabelText('Back to reply')).toBeNull();
    expect(screen.getByText('It fits on a phone.')).toBeTruthy();
  });

  test('Assistant never offers a reply for a registration pointing to Home or an unavailable thread', async () => {
    const home = require('../src/services/assistantIdentity').ASSISTANT_STREAM_ID;
    const protectedLead = {...lead,stream_id:home};
    show = {...show,lead:protectedLead,chat:protectedLead};
    const {request, answer} = await mountLinkedHome();
    await screen.findByTestId('thread-origin-'+thread_id);
    expect(screen.queryByTestId('thread-reply-'+thread_id)).toBeNull();
    const merged = 'thr-'+'c'.repeat(32);
    show = {...show,merged_into:merged};
    // The list row shows the merge too; at the next 120 second list read the changed row reads the record again.
    list = {...list,threads:list.threads.map((row: ThreadOverview) => row.thread_id === thread_id ? {...row,merged_into:merged} : row)};
    await liveFor(120_000, [request, answer]);
    expect(screen.queryByTestId('thread-origin-'+thread_id)).toBeNull();
    expect(screen.getByText('It fits on a phone.')).toBeTruthy();
  });

  test.each([false,true])('Assistant clears only a persisted saved reply on restart (retyped %s)', async retyped => {
    await mountLinkedHome();
    fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
    await screen.findByText('Reply in ' + planner);
    fireEvent.changeText(input(), 'Saved before exit');
    await tick(150);
    const [key] = Object.keys(mockStore.snapshot().threadDrafts);
    const draftRevision = mockStore.snapshot().threadDraftRevisions[key];
    await act(async () => {
      await mockStore.prepareThreadIntent({threadId:thread_id,requestId:'interrupted-claim',
        input:'Saved before exit',draftRevision,protocol:'composite_v2'});
      if (retyped) await mockStore.setThreadDraft(key,'Saved before exit','later-edit');
    });
    fireEvent.press(screen.getByLabelText('Cancel thread reply'));
    const {serverIdentity, credentialId} = stream.voiceTransportSnapshot();
    await act(async () => {
      installStore(storage.io);
      await mockStore.setScope({serverIdentity,credentialId:credentialId!});
    });
    fireEvent.press(screen.getByTestId('thread-reply-' + thread_id));
    await screen.findByText('Reply in ' + planner);
    expect(input().props.value).toBe(retyped ? 'Saved before exit' : '');
    expect(mockStore.snapshot().threadIntents.map(row => row.intent.requestId)).toEqual(['interrupted-claim']);
    expect(frames(append)).toHaveLength(0);
  });

  test.each(['saved','registered'] as const)('Assistant preserves one %s delivery on disk after a lost receipt without redirecting it', async mode => {
    receipt = undefined;
    await mountLinkedHome(mode);
    fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
    await screen.findByText('Reply in ' + planner);
    fireEvent.changeText(input(), 'Missing receipt');
    await tick(150);
    fireEvent.press(sendButton());
    await tick(150);
    const sent = [...frames('send'),...frames(append)];
    expect(sent).toHaveLength(1);
    const {serverIdentity, credentialId} = stream.voiceTransportSnapshot();
    expect(replyLabel()).toBeNull();
    await act(async () => socket.close());
    const restart = new Store(storage.io);
    await restart.setScope({serverIdentity,credentialId:credentialId!});
    if (mode === 'saved') expect(restart.snapshot().threadIntents).toEqual([
      expect.objectContaining({transportStarted:true,intent:expect.objectContaining({threadId:thread_id,
        requestId:sent[0].request_id,input:'Missing receipt'})})]);
    else expect(restart.snapshot().entries).toEqual([
      expect.objectContaining({registration:{threadId:thread_id,streamId:lead.stream_id,generation:lead.generation,addressed:true},
        frame:expect.objectContaining({text:'Missing receipt',session_name:'fixture-handler'})})]);
    expect(Object.values(restart.snapshot().drafts)).not.toContain('Missing receipt');
    expect(Object.values(restart.snapshot().threadDrafts)).not.toContain('Missing receipt');
  });

  test.each(['saved','registered'] as const)('Assistant isolates a %s photo and draft across account replacement', async mode => {
    show = {...show,media_protocol:'thread_media_v1'};
    await mountLinkedHome(mode);
    fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
    await screen.findByText('Reply in ' + planner);
    fireEvent.changeText(input(),'Scoped draft');
    fireEvent.press(screen.getByTestId('composer-plus-button'));
    fireEvent.press(screen.getByTestId('composer-photo-button'));
    await screen.findByTestId('composer-attachment-thumb-0');
    await tick(150);
    await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002')); });
    await act(async () => welcome());
    expect(screen.queryByDisplayValue('Scoped draft')).toBeNull();
    expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
    expect(screen.queryByText('Reply in ' + planner)).toBeNull();
    expect(screen.queryByTestId('thread-origin-' + thread_id)).toBeNull();
    expect(frames('send')).toHaveLength(0);
    expect(frames(append)).toHaveLength(0);
  });

  test.each(['home', 'agent', 'registered'])('%s queues the next message while the first send awaits a receipt', async route => {
    await mountJourney(route);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      for (const text of ['First', 'Second']) {
        fireEvent.changeText(input(), text);
        fireEvent.press(sendButton());
        await tick(120);
      }
      expect(alert).not.toHaveBeenCalled();
      expect(frames('send').map(frame => frame.text ?? frame.message)).toEqual(['First', 'Second']);
      expect(input().props.value).toBe('');
    } finally { alert.mockRestore(); }
  });

  test.each(['original', 'reopened'])('one registered draft sends once across Back when %s check finishes first', async first => {
    storage.io.now = () => Date.now();
    await mountJourney('registered');
    const line = 'Send once';
    fireEvent.changeText(input(), line);
    await tick(150);
    const sendFrame = socket.send.bind(socket);
    const held: string[] = [];
    let hold = false;
    jest.spyOn(socket, 'send').mockImplementation(raw => {
      const frame = JSON.parse(raw);
      if (!hold || frame.type !== detail) return sendFrame(raw);
      hold = false;
      held.push(frame.request_id);
      socket.sent.push(frame);
    });
    for (const reopened of [false, true]) {
      if (reopened) {
        await back();
        fireEvent.press(await screen.findByLabelText('Open ' + planner));
        expect((await screen.findByTestId('composer-input')).props.value).toBe('');
      }
      hold = true;
      if (!reopened) fireEvent.press(sendButton());
      else expect(screen.queryByTestId('composer-send-button')).toBeNull();
      await tick(150);
      hold = false;
      // A shared claim may reject the second tap before a second check.
      if (!reopened) expect(held).toHaveLength(1);
    }
    expect(frames('send')).toHaveLength(0);
    for (const request_id of first === 'original' ? held : held.reverse()) {
      await act(async () => socket.message({...show, request_id}));
      await tick(250);
    }
    expect(frames('send').map(frame => frame.text)).toEqual([line]);
  });

  test.each([false, true])('registered text survives durable handoff (identical retype %s)', async retype => {
    storage.io.now = () => Date.now();
    await mountJourney('registered');
    const line = 'Recover after restart';
    fireEvent.changeText(input(), line);
    await tick(300);
    expect(mockStore.snapshot().drafts[threadChatDraftKey(thread_id)]).toBe(line);
    const write = storage.io.write;
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    let held = false;
    storage.io.write = async (path, contents) => {
      if (!held && JSON.parse(contents).kind === 'registered_text') {
        held = true;
        await barrier;
      }
      await write(path, contents);
    };
    const coldDraft = async () => {
      const {serverIdentity, credentialId} = stream.voiceTransportSnapshot();
      const cold = new Store(storage.io);
      await cold.setScope({serverIdentity, credentialId});
      return cold.snapshot().drafts[threadChatDraftKey(thread_id)] ?? '';
    };
    fireEvent.press(sendButton());
    await tick(500);
    expect(held).toBe(true);
    expect(frames('send')).toHaveLength(0);
    const before = await coldDraft();
    if (retype) {
      fireEvent.changeText(input(), '');
      fireEvent.changeText(input(), line);
    }
    await act(async () => release());
    await tick(250);
    expect(frames('send').map(frame => frame.text)).toEqual([line]);
    expect(input().props.value).toBe(retype ? line : '');
    expect(await coldDraft()).toBe(retype ? line : '');
    expect(before).toBe(line);
  });

  test.each([false, true])('a message on its way when the agent changes never enters the new draft (%s)', async refused => {
    await mountJourney('registered');
    fireEvent.changeText(input(), 'Send me once');
    await tick(300);
    holdNextShow = true;
    fireEvent.press(sendButton());
    await waitFor(() => expect(heldShowFrame?.thread_id).toBe(thread_id));
    const checked = show;
    await cleanupAsync();
    show = ledBy(agentB, swapped);
    await open();
    // The kept chat of the first agent shows until the thread has answered.
    await tick(300);
    expect(input().props.value).toBe('');
    fireEvent.changeText(input(), 'Next words');
    // The check of the message reads more than once.
    if (!refused) show = checked;
    await act(async () => socket.message({ ...show, request_id: heldShowFrame!.request_id }));
    await tick(1000);
    expect(frames('send').map(frame => frame.text)).toEqual(refused ? [] : ['Send me once']);
    expect(input().props.value).toBe('Next words');
    await tick(300);
    expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Next words');
    expect(mockStore.snapshot().drafts[threadChatDraftKey(thread_id)] ?? '').toBe('');
  });

  describe('a message refused after its box is empty', () => {
    const line = 'Send me once', chatKey = threadChatDraftKey(thread_id);
    const session = () => ({ stream_id: lead.stream_id, session_generation: lead.generation, host: 'hostc', provider: 'codex',
      session_name: 'fixture-planner', bootstrap_state: 'ready', title: planner, online: true });
    const rows = () => Object.values(stream.getPentacleStreamState().optimisticSends ?? {});
    const messages = () => mockStore.snapshot().entries.filter(entry => entry.kind === 'text' || entry.kind === 'photo');
    /** Sends up to the service's answer, or up to the check after the save. */
    async function sendUntil(when: string) {
      if (when !== 'check') { fireEvent.press(sendButton()); await tick(300); return frames('send').at(-1)!; }
      holdNextShow = true;
      fireEvent.press(sendButton());
      await waitFor(() => expect(heldShowFrame?.thread_id).toBe(thread_id));
      return heldShowFrame!;
    }
    async function refuse(when: string, frame: Record<string, any>) {
      await act(async () => socket.message(when === 'check' ? { ...show, request_id: frame.request_id }
        : { type: 'send.error', request_id: frame.request_id, optimistic_id: frame.optimistic_id, ok: false, error_code: 'thread_chat_stale' }));
      await tick(1000);
    }
    async function reconnect(sessions: unknown[]) {
      await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
      socket = ThreadSocket.instances.at(-1)!; greet(socket);
      await act(async () => { socket.message({ type: 'snapshot', sessions, events: [] }); await jest.advanceTimersByTimeAsync(0); });
    }

    // Simulate closing the app between the replacement write and the old row's removal.
    function cutAtRetry() {
      const copy = disk();
      const stop = mockStore.subscribe(() => {
        // The old manifest is still on disk but hidden as soon as its successor commits.
        if (![...storage.files].some(([path, json]) => path.endsWith('/manifest.json') && json.includes('"replacesTextId"'))) return;
        storage.files.forEach((value, path) => copy.files.set(path, value));
        storage.dirs.forEach(path => copy.dirs.add(path));
        stop();
      });
      return async () => {
        const cold = new Store(copy.io);
        const {serverIdentity, credentialId} = stream.voiceTransportSnapshot();
        await cold.setScope({serverIdentity, credentialId});
        const saved: ReturnType<OutboxStore['snapshot']> = cold.snapshot();
        expect([...saved.entries, ...saved.threadIntents]).toHaveLength(1);
        expect(saved.entries.some(e => e.kind === 'text' && e.streamId === lead.stream_id)).toBe(false);
      };
    }
    test.each(['check', 'service'].flatMap(when => ['open', 'left', 'opened later', 'agent closed'].map(how => [when, how])))(
      'shows the unsent text in the thread after a handoff (%s, %s)', async (when, how) => {
        await mountJourney('registered');
        fireEvent.changeText(input(), line);
        await tick(300);
        const frame = await sendUntil(when);
        expect(messages()).toHaveLength(1);
        const reopen = async () => { render(<ThreadsScreen initialThreadId={thread_id} />); await tick(500); };
        if (how !== 'open') await cleanupAsync();
        show = ledBy(agentB, swapped);
        if (how === 'left' || how === 'agent closed') { await reopen(); fireEvent.changeText(input(), 'Next words'); await tick(300); }
        if (how === 'agent closed') await act(async () => socket.message({ type: 'session.inventory', sessions: [] }));
        await refuse(when, frame);
        if (how === 'opened later') { expect(messages()).toHaveLength(1); await reopen(); }
        await tick(20_000);
        const kept = how === 'left' || how === 'agent closed' ? 'Next words' : '';
        expect(input().props.value).toBe(kept);
        expect(mockStore.snapshot().threadDrafts[thread_id] ?? '').toBe(kept);
        expect(mockStore.snapshot().drafts[chatKey] ?? '').toBe('');
        expect(messages()).toMatchObject([{registration:expect.objectContaining({streamId:lead.stream_id}), frame:expect.objectContaining({text:line})}]);
        expect(rows().every(row => row.status === 'failed')).toBe(true);
        expect(frames('send')).toHaveLength(when === 'check' ? 0 : 1);
        expect(screen.getByText(line)).toBeTruthy();
        expect(screen.getByLabelText('Retry sending')).toBeTruthy();
        expect(frames(append)).toHaveLength(0);
        if (how !== 'agent closed') return;
        const write = storage.io.write;
        let release!: () => void;
        const blocked = new Promise<void>(resolve => { release = resolve; });
        storage.io.write = async (path, contents) => {
          if (contents.includes('"thread_intent"')) await blocked;
          return write(path, contents);
        };
        fireEvent.press(screen.getByLabelText('Retry sending'));
        await tick(300);
        expect(messages()).toHaveLength(1);
        expect(frames(append)).toHaveLength(0);
        fireEvent.press(screen.getByLabelText('Retry sending'));
        const checkCold = cutAtRetry();
        await act(async () => release());
        await tick(1000);
        await checkCold();
        expect(frames(append)).toMatchObject([{thread_id, input:line}]);
        expect(frames(append)[0].request_id).not.toBe(frame.request_id);
        expect(messages()).toHaveLength(0);
        expect(input().props.value).toBe(kept);
      });

    test.each([true, false])('a refusal never restores the draft, with or without a non-delivery proof (%s)', async said => {
      await mountJourney('registered');
      fireEvent.changeText(input(), line);
      await tick(300);
      const frame = await sendUntil('service');
      show = ledBy(agentB, swapped);
      await act(async () => socket.message({ type: 'send.error', request_id: frame.request_id, optimistic_id: frame.optimistic_id, ok: false,
        error_code: 'host_offline', error: 'The computer is offline', ...(said && { phase: 'not_started' }) }));
      await tick(25_000);
      expect(input().props.value).toBe('');
      expect(messages()).toHaveLength(1);
      expect(!!messages()[0].unsent).toBe(said);
      await cleanupAsync();
      await openAgentChat();
      await tick(500);
      expect(screen.getByText(line)).toBeTruthy();
      if (!said) {
        expect(screen.queryByText('Delivery unconfirmed')).toBeNull();
        fireEvent.press(screen.getByText('Retry'));
        const {request_id} = frame;
        expect(frames('send.receipt.get')).toContainEqual(expect.objectContaining({request_id, to_stream_id:lead.stream_id}));
        await act(async () => socket.message({type:'send.receipt.get.ok', request_id, found:true,
          receipts:[{request_id, to_stream_id:lead.stream_id, state:'not_landed'}]}));
        await tick(300);
      }
      expect(screen.getByLabelText('Retry sending')).toBeTruthy();
      expect(frames(append)).toHaveLength(0);
      expect(frames('send')).toHaveLength(1);
    });

    test.each(['closed', 'open'].flatMap(chat => ['landed', 'not_landed'].map(state => [chat, state])))(
      'an old chat needs its original receipt after handoff (%s, %s)', async (chat, state) => {
      await mountJourney('registered');
      fireEvent.changeText(input(), line);
      const {request_id, optimistic_id} = await sendUntil('service');
      await cleanupAsync();
      show = ledBy(agentB, swapped);
      await act(async () => socket.message({type:'send.error', request_id, optimistic_id, ok:false, error_code:'host_offline'}));
      await tick(500);
      if (chat === 'closed') await act(async () => socket.message({type:'session.inventory', sessions:[]}));
      await openAgentChat();
      await tick(500);
      expect(rows()).toHaveLength(chat === 'closed' ? 0 : 1);
      expect(screen.getByText(line)).toBeTruthy();
      expect(screen.queryByText('Check delivery')).toBeNull();
      fireEvent.press(screen.getByText('Retry'));
      expect(frames('send.receipt.get')).toContainEqual(expect.objectContaining({request_id, to_stream_id:lead.stream_id}));
      expect(frames('send')).toHaveLength(1);
      await act(async () => socket.message({type:'send.receipt.get.ok', request_id, found:true,
        receipts:[{request_id, to_stream_id:lead.stream_id, state}]}));
      await tick(500);
      if (state === 'landed') {
        expect(messages()).toHaveLength(0);
        expect(screen.queryByText(line)).toBeNull();
      } else {
        expect(screen.getByLabelText('Retry sending')).toBeTruthy();
        expect(screen.queryByText('Not sent')).toBeNull();
      }
      expect(frames('send')).toHaveLength(1);
      expect(frames(append)).toHaveLength(0);
    });

    test.each(['offline', 'upgrade'])('handoff after %s requires a tap and a new message to the current chat', async how => {
      await mountJourney('registered');
      fireEvent.changeText(input(), line);
      await tick(300);
      const frame = await sendUntil(how === 'offline' ? 'check' : 'service');
      if (how === 'offline') {
        await act(async () => socket.close());
        await tick(1000);
        expect(frames('send')).toHaveLength(0);
      }
      await cleanupAsync();
      const next = { ...agentB, stream_id:'hostc:next' };
      show = ledBy(next, { chat:next });
      if (how === 'upgrade') await refuse('service', frame);
      else await tick(1000);
      const [original] = messages();
      expect(original).toMatchObject({unsent:true});
      if (how === 'upgrade') {
        // A prior version saved a refused registered text without the new receipt flag.
        await mockStore.update(original.id, entry => {
          if (entry.kind === 'text') delete entry.checkReceipt;
          return entry;
        });
      }
      const cold = new Store(storage.io);
      const { serverIdentity, credentialId } = stream.voiceTransportSnapshot();
      await cold.setScope({ serverIdentity, credentialId });
      expect(cold.snapshot().entries).toEqual([expect.objectContaining({ kind: 'text', unsent: true })]);
      unsubscribe();
      stream.setPentacleAuthToken(null);
      installStore(storage.io);
      connect();
      socket.message({type:'snapshot', sessions:[{...session(), stream_id:next.stream_id, session_generation:next.generation, session_name:'next'}], events:[]});
      await openAgentChat();
      await tick(1000);
      expect(mockStore.snapshot().drafts[chatKey] ?? '').toBe('');
      expect(messages()).toMatchObject([{unsent:true, frame:expect.objectContaining({text:line})}]);
      expect(frames('send')).toHaveLength(0);
      expect(screen.getByText(line)).toBeTruthy();
      fireEvent.changeText(input(), 'New words');
      if (how === 'upgrade') {
        const write = storage.io.write;
        storage.io.write = async (path, contents) => {
          if (contents.includes('"registered_text"')) throw new Error('Out of space');
          return write(path, contents);
        };
        fireEvent.press(screen.getByLabelText('Retry sending'));
        await tick(500);
        expect(frames('send')).toHaveLength(0);
        expect(mockStore.get(original.id)).toBeDefined();
        expect(screen.getByText(line)).toBeTruthy();
        expect(screen.queryByText('Could not send. Try again.')).toBeNull();
        storage.io.write = write;
      }
      const checkCold = cutAtRetry();
      fireEvent.press(screen.getByLabelText('Retry sending'));
      await tick(1000);
      await checkCold();
      expect(frames('send')).toMatchObject([{host:'hostc', session_name:'next', text:line}]);
      expect(frames('send')[0].request_id).not.toBe(original.frame.request_id);
      expect(frames('send')[0].optimistic_id).not.toBe(original.id);
      expect(mockStore.get(original.id)).toBeUndefined();
      expect(input().props.value).toBe('New words');
    });

    test.each(['', line])('Cancel after a failed first save preserves only a later edit (%s)', async edit => {
      await mountJourney('registered');
      fireEvent.changeText(input(), line);
      await tick(300);
      const write = storage.io.write;
      storage.io.write = async (path, contents) => {
        if (contents.includes('"registered_text"')) throw new Error('Out of space');
        return write(path, contents);
      };
      await sendUntil('service');
      storage.io.write = write;
      if (edit) fireEvent.changeText(input(), edit);
      await tick(400);
      fireEvent.press(screen.getByLabelText('Cancel and delete'));
      await tick(500);
      expect(input().props.value).toBe(edit);
      expect(messages()).toEqual([]);
      const cold = new Store(storage.io);
      const {serverIdentity, credentialId} = stream.voiceTransportSnapshot();
      await cold.setScope({serverIdentity, credentialId});
      expect(cold.snapshot().drafts[chatKey] ?? '').toBe(edit);
    });

    test.each(['first save refused', 'first save refused without editing', 'removal delayed', 'removal refused', 'Stop during removal'])(
      'one Retry through handoff with the old agent closed and %s', async how => {
        await mountJourney('registered');
        const write = storage.io.write;
        fireEvent.changeText(input(), line);
        await tick(300);
        const memory = how.startsWith('first save refused');
        const stop = how === 'Stop during removal';
        const edit = how.endsWith('without editing') ? '' : 'Later draft';
        if (memory) storage.io.write = async (path, contents) => {
          if (contents.includes('"registered_text"')) throw new Error('Out of space');
          return write(path, contents);
        };
        const frame = await sendUntil('service');
        await tick(500);
        if (!memory) await refuse('service', frame);
        storage.io.write = write;
        expect(screen.getByLabelText('Retry sending')).toBeTruthy();
        const original = rows()[0].optimistic_id;
        if (edit) fireEvent.changeText(input(), edit);
        await tick(400);
        await cleanupAsync();
        const next = {...agentB, stream_id:'hostc:next'};
        show = ledBy(next, {chat:next});
        await act(async () => socket.message({type:'session.inventory', sessions:[
          {...session(), stream_id:next.stream_id, session_generation:next.generation, session_name:'next'}]}));
        await openAgentChat();
        await tick(1000);
        expect(input().props.value).toBe(edit);
        expect(screen.getByText(line)).toBeTruthy();
        const button = screen.getByLabelText('Retry sending');
        // Save the handler on Pressable, before the row disappears.
        let pressable = button;
        while (!pressable.props.onPress && pressable.parent) pressable = pressable.parent;
        const staleTap = pressable.props.onPress;
        let release!: () => void;
        const hold = new Promise<void>(resolve => { release = resolve; });
        let removed = 0;
        storage.io.write = async (path, contents) => {
          if (path.includes('/' + original + '/') && contents.includes('"removed":true') && ++removed === 1) {
            if (how === 'removal refused') throw new Error('Out of space');
            if (stop || how === 'removal delayed') await hold;
          }
          return write(path, contents);
        };
        try {
          fireEvent.press(button);
          await tick(500);
          const sends = () => frames('send').filter(item => item.session_name === 'next');
          expect(sends()).toMatchObject([{text:line}]);
          const {request_id} = sends()[0];
          await act(async () => socket.message({type:'send.result', request_id, delivery:'landed'}));
          await tick(500);
          expect(screen.queryByLabelText('Retry sending')).toBeNull();
          expect(messages().some(entry => entry.id === original)).toBe(false);
          if (!memory) expect(removed).toBeGreaterThan(0);
          if (how === 'removal delayed') {
            // Delivery does not drop the only durable proof that the earlier Retry is spent.
            expect(mockStore.get(sends()[0].optimistic_id as string)).toMatchObject({replacesTextId:original});
          }
          if (stop) {
            await act(async () => socket.message({type:'chat.event', event:{
              event_id:'returned-text', stream_id:next.stream_id, session_generation:next.generation, host:'hostc',
              session_name:'next', provider:'codex', kind:'USER', text:line, timestamp:new Date(Date.now()).toISOString(),
              daemon_seq:5, optimistic_id:sends()[0].optimistic_id, raw:{returned_to_prompt:true, user_delivery_state:'returned_to_prompt'},
            }}));
            await tick(500);
            expect(rows()).toMatchObject([{status:'failed', text:line}]);
            expect(screen.getByLabelText('Retry sending')).toBeTruthy();
            expect(messages()).toMatchObject([{id:sends()[0].optimistic_id, replacesTextId:original, unsent:true}]);
          }
          await act(async () => staleTap());
          await tick(500);
          expect(sends()).toHaveLength(1);
          expect(input().props.value).toBe(edit);
        } finally { release(); storage.io.write = write; }
        await tick(500);
        expect(messages()).toHaveLength(stop ? 1 : 0);
        const cold = new Store(storage.io);
        const {serverIdentity, credentialId} = stream.voiceTransportSnapshot();
        await cold.setScope({serverIdentity, credentialId});
        expect(cold.snapshot().entries).toHaveLength(stop ? 1 : 0);
        expect(cold.snapshot().drafts[chatKey] ?? '').toBe(edit);
      });

    test.each(['no answer', 'refused the second time'])('stays with its first agent when it may have arrived (%s)', async how => {
      await mountJourney('registered');
      fireEvent.changeText(input(), line);
      await tick(300);
      await sendUntil('service');
      await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(0); });
      if (how === 'no answer') show = ledBy(agentB, swapped);
      await reconnect([session()]);
      await tick(1000);
      if (how === 'refused the second time') {
        // The person tries again. The service knows both writes as one request, so its refusal says nothing about the first.
        const [{ optimistic_id }] = rows();
        await act(async () => { stream.markOptimisticFailed(optimistic_id, 'Delivery unconfirmed'); });
        await act(async () => { void stream.retryOptimisticSend(optimistic_id).catch(() => undefined); await jest.advanceTimersByTimeAsync(300); });
        const [again] = frames('send');
        expect(again.text).toBe(line);
        show = ledBy(agentB, swapped);
        await refuse('service', again);
      }
      await tick(25_000);
      expect(messages()).toHaveLength(1);
      expect(messages()[0]).not.toHaveProperty('unsent');
      expect(JSON.stringify([mockStore.snapshot().threadDrafts, mockStore.snapshot().drafts])).not.toContain(line);
      expect(screen.queryByTestId('composer-input')?.props.value ?? '').toBe('');
    });

    test.each([false, true])('stays separate when a later message leaves the box (into the next agent\'s chat %s)', async chat => {
      const next = { ...agentB, stream_id: 'hostc:next' };
      await mountJourney('registered');
      fireEvent.changeText(input(), line);
      await tick(300);
      const frame = await sendUntil('service');
      await cleanupAsync();
      show = ledBy(chat ? next : agentB, chat ? { chat: next } : swapped);
      await act(async () => { socket.message({ type: 'session.inventory', sessions: [session(),
        { ...session(), stream_id: next.stream_id, session_generation: next.generation, session_name: 'next' }] }); });
      render(<ThreadsScreen initialThreadId={thread_id} />);
      await tick(500);
      fireEvent.changeText(input(), 'Second message');
      await tick(300);
      const write = storage.io.write;
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      storage.io.write = async (path, contents) => { if (/"(registered_text|thread_intent)"/.test(contents) && contents.includes('Second message')) await gate; return write(path, contents); };
      fireEvent.press(sendButton());
      await tick(200);
      await refuse('service', frame);
      expect(input().props.value).toBe('');
      await act(async () => release());
      await tick(2000);
      expect([...frames('send'), ...frames(append)].filter(sent => (sent.text ?? sent.input) === 'Second message')).toHaveLength(1);
      expect(input().props.value).toBe('');
      expect(messages().map(entry => entry.frame.text)).toContain(line);
    });

    test('stays a not-sent row with its agent while that one leads the thread', async () => {
      await mountJourney('registered');
      fireEvent.changeText(input(), line);
      await tick(300);
      await refuse('service', await sendUntil('service'));
      expect(rows()).toEqual([expect.objectContaining({ status: 'failed', text: line })]);
      expect(messages()).toEqual([expect.objectContaining({ unsent: true })]);
      expect(input().props.value).toBe('');
    });

    test.each([false, true])('comes back once while the storage is full, and its record goes when there is room (sent again %s)', async again => {
      await mountJourney('registered');
      fireEvent.changeText(input(), line);
      await tick(300);
      const frame = await sendUntil('service');
      await refuse('service', frame);
      const write = storage.io.write;
      storage.io.write = async () => { throw new Error('Storage full'); };
      show = ledBy(agentB, swapped);
      await tick(25_000);
      for (let i = 0; i < 3; i++) {
        await act(async () => socket.message({ type: 'session.inventory', sessions: [{ ...session(), title: planner + i }] }));
        await tick(2000);
      }
      expect(input().props.value).toBe('');
      expect(messages()).toHaveLength(1);
      storage.io.write = write;
      if (again) {
        // An edit saves the draft again and frees Send, as always.
        fireEvent.changeText(input(), line + ' now');
        await tick(300);
        fireEvent.press(sendButton());
        await tick(1000);
      }
      await act(async () => socket.message({ type: 'session.inventory', sessions: [session()] }));
      await tick(2000);
      expect(messages()).toMatchObject([{frame:expect.objectContaining({text:line}), unsent:true}]);
      expect(rows().every(row => row.status === 'failed')).toBe(true);
      expect(input().props.value).toBe('');
      expect(frames(append).map(sent => sent.input)).toEqual(again ? [line + ' now'] : []);
      expect(mockStore.snapshot().threadDrafts[thread_id] ?? '').toBe('');
    });

    test('brings its photo back with the words', async () => {
      await mountJourney('registered');
      // Change the destination after the first check but before the upload completes.
      let resume!: () => void;
      const reading = new Promise<void>(resolve => { resume = resolve; });
      mockPhotoBytes.mockImplementationOnce(async () => { await reading; return Buffer.from('x'.repeat(123)).toString('base64'); });
      storage.files.set('file:///example.jpg', 'x'.repeat(123));
      fireEvent.press(await screen.findByTestId('composer-plus-button'));
      fireEvent.press(await screen.findByTestId('composer-photo-button'));
      await screen.findByTestId('composer-attachment-thumb-0');
      fireEvent.changeText(input(), line);
      await tick(300);
      holdNextShow = true;
      fireEvent.press(sendButton());
      await waitFor(() => expect(heldShowFrame?.thread_id).toBe(thread_id));
      const stays = show, first = heldShowFrame!, copy = storage.io.copy;
      let full = 0;
      await act(async () => { socket.message({ ...stays, request_id: first.request_id }); await jest.advanceTimersByTimeAsync(0); });
      show = ledBy(agentB, { ...swapped, media_protocol: 'thread_media_v1' });
      // The first copies find no room. The message then stays as it is.
      storage.io.copy = async (from, to) => {
        if (!to.startsWith('file:///cache/returned-') || full++ > 1) return copy(from, to);
        storage.files.set(to, 'part');
        throw new Error('Storage full');
      };
      await act(async () => resume());
      await tick(25_000);
      expect(messages()).toHaveLength(1);
      for (let i = 0; i < 3; i++) {
        await act(async () => socket.message({ type: 'session.inventory', sessions: [{ ...session(), title: planner + i }] }));
        await tick(1000);
      }
      expect(frames('send')).toEqual([]);
      expect(messages()).toEqual([]);
      expect(rows()).toEqual([]);
      expect(input().props.value).toBe(line);
      expect(await screen.findByTestId('composer-attachment-thumb-0')).toBeTruthy();
      expect(screen.queryByTestId('composer-attachment-thumb-1')).toBeNull();
      expect([...storage.files.keys()].filter(path => path.startsWith('file:///cache/returned-'))).toHaveLength(1);
    });
  });

  // Process death after Send: a fresh store reads a copy of the disk after every completed write.
  describe('send then edit survives a kill', () => {
    const line = 'Original words', edit = 'New words', unrelated = 'Independent home draft';
    const outgoingKind = (route: string) => route === 'ledger' || route === 'addressedSaved' ? 'thread_intent'
      : route === 'registered' || route === 'addressedRegistered' ? 'registered_text' : 'text';
    type Cut = {op: string; files: Map<string, string>; dirs: Set<string>};
    async function mountRoute(route: string) {
      storage.io.now = () => Date.now();
      if (!route.startsWith('addressed')) return mountJourney(route);
      await mountLinkedHome(route === 'addressedRegistered' ? 'registered' : 'saved');
      fireEvent.changeText(input(), unrelated);
      fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
      await screen.findByText('Reply in ' + planner);
    }
    function owner() {
      const {serverIdentity, credentialId} = stream.voiceTransportSnapshot();
      return {serverIdentity, credentialId: credentialId!};
    }
    // Two consecutive restarts of the same snapshot must agree. Another account sees nothing.
    async function coldRead(cut: Pick<Cut, 'files' | 'dirs'>) {
      const copy = disk();
      cut.files.forEach((value, path) => copy.files.set(path, value));
      cut.dirs.forEach(path => copy.dirs.add(path));
      const other = new Store(copy.io);
      await other.setScope({...owner(), credentialId: 'another-account'});
      const hidden = other.snapshot();
      expect([...hidden.entries, ...hidden.threadIntents, ...Object.values(hidden.drafts).filter(Boolean),
        ...Object.values(hidden.threadDrafts).filter(Boolean)]).toEqual([]);
      const view = async () => {
        const cold: OutboxStore = new Store(copy.io);
        await cold.setScope(owner());
        const s = cold.snapshot();
        const drafts = [...Object.values(s.drafts), ...Object.values(s.threadDrafts)].filter(Boolean);
        return {
          composer: drafts.filter(text => text !== unrelated),
          unrelated: drafts.includes(unrelated),
          outgoing: [...s.entries.map(e => {
            const frame = 'frame' in e ? e.frame as {text?: string; message?: string} : undefined;
            return frame ? frame.text ?? frame.message : e.kind;
          }), ...s.threadIntents.map(e => e.intent.input)],
        };
      };
      const first = await view();
      expect(await view()).toEqual(first);
      return first;
    }
    function expectRecoverable(route: string, view: Awaited<ReturnType<typeof coldRead>>, op: string) {
      const label = `${route} at ${op}: ${JSON.stringify(view)}`;
      expect([label, view.outgoing.filter(text => text !== line)]).toEqual([label, []]);
      if (route.startsWith('addressed')) expect([label, view.unrelated]).toEqual([label, true]);
      // Until the first durable outgoing save, only the latest completed draft is recoverable.
      if (!view.outgoing.length) expect([[line], [edit]].map(c => JSON.stringify(c))).toContain(JSON.stringify(view.composer));
      else {
        expect([label, view.outgoing]).toEqual([label, [line]]);
        expect([[], [edit]].map(c => JSON.stringify(c))).toContain(JSON.stringify(view.composer));
      }
    }
    // Holds the first outgoing manifest write and records a cut after every completed write.
    function instrument(route: string, {failOutgoing = false, failDrop = false} = {}) {
      const kind = outgoingKind(route), cuts: Cut[] = [], write = storage.io.write;
      let release!: () => void, held = false, outgoingSaved = false, dropFailed = false;
      const gate = new Promise<void>(resolve => { release = resolve; });
      storage.io.write = async (path, contents) => {
        const row = JSON.parse(contents);
        if (!held && row.kind === kind && path.endsWith('/manifest.tmp.json')) {
          held = true;
          await gate;
          if (failOutgoing) throw new Error('Storage full');
        }
        if (failDrop && outgoingSaved && !dropFailed && (row.kind === 'draft' || row.kind === 'thread_draft')) {
          dropFailed = true;
          throw new Error('Storage full');
        }
        await write(path, contents);
        if (row.kind === kind && path.endsWith('/manifest.json')) outgoingSaved = true;
        cuts.push({op: row.kind + ' ' + path.split('/').pop(), files: new Map(storage.files), dirs: new Set(storage.dirs)});
      };
      return {cuts, release: () => release(), held: () => held, dropFailed: () => dropFailed, restore: () => { storage.io.write = write; release(); }};
    }
    test.each(['home','agent','registered','ledger','addressedRegistered','addressedSaved'])(
      '%s cannot commit a send over an unfinished final edit', async route => {
        await mountRoute(route);
        fireEvent.changeText(input(), line);
        await tick(300);
        const write = storage.io.write;
        let release!: () => void, held = false;
        const gate = new Promise<void>(resolve => { release = resolve; });
        let cut: Cut | undefined;
        storage.io.write = async (path, contents) => {
          const row = JSON.parse(contents);
          if (!held && row.text === line + ' ' && path.endsWith('/manifest.tmp.json')) {
            held = true;
            await gate;
          }
          await write(path, contents);
          if (!cut && row.kind === outgoingKind(route) && path.endsWith('/manifest.json'))
            cut = {op:'admitted', files:new Map(storage.files), dirs:new Set(storage.dirs)};
        };
        try {
          fireEvent.changeText(input(), line + ' ');
          await tick(100);
          expect(held).toBe(true);
          fireEvent.press(sendButton());
          await tick(250);
          expect(['', ...(route.startsWith('addressed') ? [unrelated] : [])]).toContain(input().props.value);
          if (cut) expect((await coldRead(cut)).composer).toEqual([]);
          await act(async () => release());
          await tick(500);
          expect(cut).toBeDefined();
          expect((await coldRead(cut!)).composer).toEqual([]);
          expect(sent().map(text => String(text).trim())).toEqual([line]);
        } finally { storage.io.write = write; release(); }
      });

    test.each([true, false])('mounted addressed Retry rechecks on the new socket (allowed %s)', async allowed => {
      await mountRoute('addressedSaved');
      const sessions = stream.getPentacleStreamState().sessions;
      fireEvent.changeText(input(), line);
      await tick(300);
      holdNextShow = true;
      fireEvent.press(sendButton());
      await tick(10500);
      const original = mockStore.snapshot().threadIntents[0].intent.requestId;
      expect(screen.getByLabelText('Retry sending')).toBeTruthy();
      expect(sent()).toEqual([]);
      await act(async () => socket.close());
      await tick(5000);
      socket = ThreadSocket.instances.at(-1)!;
      await act(async () => { greet(socket); socket.message({type:'snapshot', sessions, events:[]}); });
      await tick(800);
      expect(sent()).toEqual([]);
      if (!allowed) show = {type:detail + '.error', error_code:'thread_public_append_unauthorized'};
      const checks = frames(detail).length;
      fireEvent.press(screen.getByLabelText('Retry sending'));
      await tick(500);
      expect(frames(detail).length).toBeGreaterThan(checks);
      expect(frames(append).map(f => f.request_id)).toEqual(allowed ? [original] : []);
      if (!allowed) expect(screen.getByText('Thread changed. Choose the thread again.')).toBeTruthy();
    });

    test('an addressed reply closes Cancel before its approved claim waits', async () => {
      await mountRoute('addressedSaved');
      const begin = mockStore.beginThreadDispatch.bind(mockStore);
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const claim = jest.spyOn(mockStore, 'beginThreadDispatch')
        .mockImplementationOnce(async (...args) => { await gate; return begin(...args); });
      try {
        fireEvent.changeText(input(), line);
        fireEvent.press(sendButton());
        await tick(300);
        expect(claim).toHaveBeenCalledTimes(1);
        expect(screen.queryByLabelText('Cancel thread reply')).toBeNull();
        expect(sent()).toEqual([]);
        await act(async () => release());
        await tick(300);
        expect(sent()).toEqual([line]);
      } finally { claim.mockRestore(); release(); }
    });

    const notSent = 'Message was not sent. Try again.';
    test.each(['registered','addressedSaved','addressedRegistered'])(
      '%s offers Retry on an expired destination check and rejects the late answer', async route => {
        await mountRoute(route);
        fireEvent.changeText(input(), line);
        await tick(300);
        holdNextShow = true;
        fireEvent.press(sendButton());
        await tick(9900);
        expect(screen.queryByText(notSent)).toBeNull();
        await tick(300);
        if (route === 'registered') {
          // The thread is open: its row keeps Sending, the late answer counts for nothing and the next check lets it out.
          expect(screen.queryByLabelText('Retry sending')).toBeNull();
          expect(input().props.value).toBe('');
          await act(async () => socket.message({...show, lead: {...lead, generation:'late'}, request_id:heldShowFrame!.request_id}));
          expect(sent()).toEqual([]);
          await tick(1500);
          expect(sent()).toEqual([line]);
          expect(screen.queryByLabelText('Retry sending')).toBeNull();
          return;
        }
        expect(screen.getByLabelText('Retry sending')).toBeTruthy();
        expect(screen.queryByText(notSent)).toBeNull();
        expect(screen.getByText(line).props.numberOfLines).toBeUndefined();
        expect(input().props.value).toBe('');
        await act(async () => socket.message({...show, request_id:heldShowFrame!.request_id}));
        await tick(300);
        expect(sent()).toEqual([]);
        fireEvent.press(screen.getByLabelText('Retry sending'));
        await tick(600);
        expect(sent()).toEqual([line]);
        expect(screen.queryByText(notSent)).toBeNull();
      });
    test.each(['addressedSaved','addressedRegistered'])(
      '%s does not show the expired reply notice in Home after Cancel', async route => {
        await mountRoute(route);
        fireEvent.changeText(input(), line);
        await tick(300);
        holdNextShow = true;
        fireEvent.press(sendButton());
        await tick(150);
        expect(heldShowFrame?.thread_id).toBe(thread_id);
        fireEvent.press(screen.getByLabelText('Cancel thread reply'));
        await tick(11000);
        expect(screen.queryByText(notSent)).toBeNull();
        expect(input().props.value).toBe(unrelated);
        expect(sent()).toEqual([]);
      });

    test.each(['registered','addressedSaved','addressedRegistered'])(
      '%s retires an overtaken destination check and keeps the original', async route => {
        await mountRoute(route);
        fireEvent.changeText(input(), line);
        await tick(300);
        holdNextShow = true;
        fireEvent.press(sendButton());
        await tick(150);
        expect(heldShowFrame?.thread_id).toBe(thread_id);
        fireEvent.changeText(input(), edit);
        fireEvent.press(sendButton());
        if (route === 'registered') {
          await tick(10_300);
          expect(sent()).toEqual([edit]);
          expect(screen.queryByLabelText('Retry sending')).toBeNull();
          await act(async () => socket.message({...show, request_id:heldShowFrame!.request_id}));
          await tick(1500);
          expect(sent()).toEqual([edit, line]);
          expect((await coldRead(storage)).composer).toEqual([]);
          expect(input().props.value).toBe('');
          return;
        }
        await tick(11300);
        expect(screen.getByLabelText('Retry sending')).toBeTruthy();
        const early = sent();
        await act(async () => socket.message({...show, request_id:heldShowFrame!.request_id}));
        await tick(1200);
        const cold = await coldRead(storage);
        expect(early).toEqual([edit]);
        expect(sent()).toEqual([edit]);
        expect(cold.composer).toEqual([]);
        expect(cold.outgoing).toContain(line);
        expect(input().props.value).toBe(unrelated);
        fireEvent.press(screen.getByLabelText('Retry sending'));
        await tick(600);
        expect(sent()).toEqual([edit, line]);
        expect(screen.queryByText(notSent)).toBeNull();
        expect(input().props.value).toBe(unrelated);
      });

    const sent = () => [...frames('send'), ...frames(append)].map(frame => frame.text ?? frame.message ?? frame.input);

    test.each(['addressedRegistered','addressedSaved'])(
      '%s keeps an earlier Retry when a later reply goes through', async route => {
        await mountRoute(route);
        fireEvent.changeText(input(), line);
        await tick(300);
        holdNextShow = true;
        fireEvent.press(sendButton());
        await tick(200);
        expect(screen.getByText(line)).toBeTruthy();
        expect(screen.getByText('Sending')).toBeTruthy();
        await tick(10500);
        expect(screen.getByLabelText('Retry sending')).toBeTruthy();
        fireEvent.changeText(input(), edit);
        fireEvent.press(sendButton());
        await tick(600);
        expect(sent()).toEqual([edit]);
        expect(screen.getByText(line)).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Retry sending'));
        await tick(600);
        expect(sent()).toEqual([edit, line]);
        expect(input().props.value).toBe(unrelated);
      });

    test.each(['ledger', 'addressedSaved'])('%s saves the next message while the first transport claim waits', async route => {
      await mountRoute(route);
      const begin = mockStore.beginThreadDispatch.bind(mockStore);
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const claim = jest.spyOn(mockStore, 'beginThreadDispatch')
        .mockImplementationOnce(async (...args) => { await gate; return begin(...args); });
      try {
        fireEvent.changeText(input(), line);
        fireEvent.press(sendButton());
        await tick(300);
        expect(claim).toHaveBeenCalledTimes(1);
        fireEvent.changeText(input(), edit);
        fireEvent.press(sendButton());
        await tick(300);
        const early = sent();
        expect(mockStore.snapshot().threadIntents.map(entry => entry.intent.input)).toEqual([line, edit]);
        await act(async () => release());
        await tick(300);
        expect(early).toEqual([]);
        expect(sent()).toEqual([line, edit]);
      } finally { release(); claim.mockRestore(); }
    });

    test.each(['agent', 'registered'])('%s offers one explicit Retry after storage fails', async route => {
      await mountRoute(route);
      fireEvent.changeText(input(), line);
      await tick(300);
      const writes = instrument(route, {failOutgoing:true});
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      try {
        fireEvent.press(sendButton());
        await tick(250);
        expect(writes.held()).toBe(true);
        await act(async () => writes.release());
        await tick(300);
        expect(sent()).toEqual([]);
        expect(input().props.value).toBe('');
        const button = screen.getByLabelText('Retry sending');
        fireEvent.press(button);
        fireEvent.press(button);
        await tick(400);
        expect(sent()).toEqual([line]);
        expect(input().props.value).toBe('');
        expect((await coldRead(storage)).outgoing).toEqual([line]);
      } finally { writes.restore(); alert.mockRestore(); }
    });

    test.each(['registered', 'addressedRegistered', 'addressedSaved'])(
      '%s keeps tap order when the second destination check finishes first', async route => {
        await mountRoute(route);
        fireEvent.changeText(input(), line);
        await tick(300);
        holdNextShow = true;
        fireEvent.press(sendButton());
        await tick(150);
        expect(heldShowFrame?.thread_id).toBe(thread_id);
        fireEvent.changeText(input(), edit);
        const button = sendButton();
        fireEvent.press(button);
        fireEvent.press(button);
        await tick(300);
        const early = sent();
        await act(async () => socket.message({...show, request_id:heldShowFrame!.request_id}));
        await tick(600);
        expect(early).toEqual([]);
        expect(sent()).toEqual([line, edit]);
        expect(input().props.value).toBe(route.startsWith('addressed') ? unrelated : '');
      });

    test.each(['registered', 'agent', 'home', 'ledger', 'addressedRegistered', 'addressedSaved'])(
      '%s queues the next revision once during a held outgoing write', async route => {
        await mountRoute(route);
        fireEvent.changeText(input(), line);
        await tick(300);
        const writes = instrument(route);
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        try {
          fireEvent.press(sendButton());
          await tick(250);
          expect(writes.held()).toBe(true);
          expect(input().props.value).toBe('');
          fireEvent.changeText(input(), edit);
          const send = sendButton();
          fireEvent.press(send);
          fireEvent.press(send);
          await tick(250);
          expect(sent()).toEqual([]);
          await act(async () => writes.release());
          await tick(600);
          expect(alert).not.toHaveBeenCalled();
          expect(sent()).toEqual([line, edit]);
          expect(input().props.value).toBe(route.startsWith('addressed') ? unrelated : '');
        } finally { writes.restore(); alert.mockRestore(); }
      });

    test.each(['registered', 'agent', 'home', 'ledger', 'addressedRegistered', 'addressedSaved'])(
      '%s recovers the outgoing row from its first durable write and preserves newer edits', async route => {
        await mountRoute(route);
        fireEvent.changeText(input(), line);
        await tick(300);
        const writes = instrument(route);
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        try {
          fireEvent.press(sendButton());
          await tick(250);
          expect(writes.held()).toBe(true);
          expect(sent()).toEqual([]);
          fireEvent.changeText(input(), edit);
          await tick(250);
          expect(input().props.value).toBe(edit);
          await act(async () => writes.release());
          await tick(400);
        } finally { writes.restore(); alert.mockRestore(); }
        expect(writes.cuts.length).toBeGreaterThan(2);
        for (const cut of writes.cuts) expectRecoverable(route, await coldRead(cut), cut.op);
        const settled = await coldRead(storage);
        if (route.startsWith('addressed')) expect(replyLabel()).toBeTruthy();
        expect(settled.composer).toEqual([edit]);
        expect(sent()).toEqual([line]);
        expect(input().props.value).toBe(edit);
      }, 180_000);

    test.each(['agent', 'registered'].flatMap(route => ['retry', 'discard', 'kill'].map(then => [route, then])))(
      '%s failed outgoing write keeps the words with the failed row, then %s', async (route, then) => {
        await mountRoute(route);
        fireEvent.changeText(input(), line);
        await tick(300);
        const writes = instrument(route, {failOutgoing: true});
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        try {
          fireEvent.press(sendButton());
          await tick(250);
          fireEvent.changeText(input(), edit);
          await tick(250);
          await act(async () => writes.release());
          await tick(400);
          expect(sent()).toEqual([]);
          // The words are in one place: the failed row while the app runs.
          expect(input().props.value).toBe(edit);
          expect(screen.getByLabelText('Retry sending')).toBeTruthy();
          for (const cut of writes.cuts) expectRecoverable(route, await coldRead(cut), cut.op);
          // An unsuccessful first save has no durable row. The newer edit remains independent.
          expect(await coldRead(storage)).toMatchObject({composer: [edit], outgoing: []});
          if (then === 'retry') {
            fireEvent.press(screen.getByLabelText('Retry sending'));
            await tick(400);
            expect(sent()).toEqual([line]);
            expect(await coldRead(storage)).toMatchObject({composer: [edit], outgoing: [line]});
          } else if (then === 'discard') {
            fireEvent.press(screen.getByLabelText('Cancel and delete'));
            await tick(400);
            expect(sent()).toEqual([]);
            expect(await coldRead(storage)).toMatchObject({composer: [edit], outgoing: []});
            expect(mockStore.snapshot().entries.some(entry => entry.kind === 'text')).toBe(false);
          }
          expect(input().props.value).toBe(edit);
          fireEvent.changeText(input(), 'Later words');
          await tick(300);
          expect((await coldRead(storage)).composer).toEqual(['Later words']);
        } finally { writes.restore(); alert.mockRestore(); }
      }, 180_000);

    test.each(['ledger', 'addressedSaved'])('%s keeps a failed outgoing write separate from a newer edit', async route => {
      await mountRoute(route);
      fireEvent.changeText(input(), line);
      await tick(300);
      const writes = instrument(route, {failOutgoing: true});
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      try {
        fireEvent.press(sendButton());
        await tick(250);
        fireEvent.changeText(input(), edit);
        await tick(250);
        await act(async () => writes.release());
        await tick(400);
        expect(sent()).toEqual([]);
        expect(input().props.value).toBe(edit);
        for (const cut of writes.cuts) expectRecoverable(route, await coldRead(cut), cut.op);
        expect((await coldRead(storage)).composer).toEqual([edit]);
        fireEvent.press(screen.getByLabelText(route === 'ledger' ? /Retry message/ : 'Retry sending'));
        await tick(300);
        expect(sent()).toEqual([line]);
        expect(input().props.value).toBe(edit);
        // A later save and a later send both work.
        fireEvent.changeText(input(), 'Later words');
        await tick(300);
        expect((await coldRead(storage)).composer).toEqual(['Later words']);
        fireEvent.press(sendButton());
        await tick(400);
        expect(sent()).toEqual([line, 'Later words']);
      } finally { writes.restore(); alert.mockRestore(); }
    }, 180_000);

    test.each(['registered', 'ledger'])('%s after a failed drop write never shows the sent words again and keeps later saves', async route => {
      await mountRoute(route);
      fireEvent.changeText(input(), line);
      await tick(300);
      const writes = instrument(route, {failDrop: true});
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      try {
        fireEvent.press(sendButton());
        await tick(250);
        await act(async () => writes.release());
        await tick(400);
        expect(writes.dropFailed()).toBe(true);
        // A thread intent dispatches only after its drop is saved. It stays unsent until then.
        const dispatched = route === 'ledger' ? [] : [line];
        expect(sent()).toEqual(dispatched);
        if (route === 'ledger') {
          expect(screen.getByLabelText('Retry message “' + line + '”')).toBeTruthy();
          expect(screen.queryByText('Sending')).toBeNull();
        }
        for (const cut of writes.cuts) expectRecoverable(route, await coldRead(cut), cut.op);
        expect((await coldRead(storage)).composer).toEqual([]);
        fireEvent.changeText(input(), edit);
        await tick(250);
        expect((await coldRead(storage)).composer).toEqual([edit]);
        fireEvent.changeText(input(), 'Later words');
        await tick(300);
        expect((await coldRead(storage)).composer).toEqual(['Later words']);
        expect(sent()).toEqual(dispatched);
      } finally { writes.restore(); alert.mockRestore(); }
    }, 180_000);

    test.each(['registered', 'addressedRegistered', 'addressedSaved'])('%s keeps an edit made during a slow destination check', async route => {
      await mountRoute(route);
      fireEvent.changeText(input(), line);
      await tick(300);
      const sendFrame = socket.send.bind(socket);
      const held: string[] = [];
      let hold = true;
      jest.spyOn(socket, 'send').mockImplementation(raw => {
        const frame = JSON.parse(raw);
        if (!hold || frame.type !== detail) return sendFrame(raw);
        hold = false;
        held.push(frame.request_id);
        socket.sent.push(frame);
      });
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      try {
        fireEvent.press(sendButton());
        await tick(150);
        expect(held).toHaveLength(1);
        fireEvent.changeText(input(), edit);
        await tick(300);
        expect(await coldRead(storage)).toMatchObject({composer:[edit], outgoing:[line]});
        await act(async () => socket.message({...show, request_id: held[0]}));
        await tick(400);
        expect(sent()).toEqual([line]);
        expect(input().props.value).toBe(edit);
        expect((await coldRead(storage)).composer).toEqual([edit]);
      } finally { alert.mockRestore(); }
    }, 180_000);

    test('a reply cancelled during a slow lookup sends nothing and keeps its words for that thread', async () => {
      await mountRoute('addressedSaved');
      fireEvent.changeText(input(), line);
      await tick(300);
      const sendFrame = socket.send.bind(socket);
      const held: string[] = [];
      jest.spyOn(socket, 'send').mockImplementation(raw => {
        const frame = JSON.parse(raw);
        if (frame.type !== detail || held.length) return sendFrame(raw);
        held.push(frame.request_id);
        socket.sent.push(frame);
      });
      fireEvent.press(sendButton());
      await tick(150);
      expect(held).toHaveLength(1);
      fireEvent.press(screen.getByLabelText('Cancel thread reply'));
      expect(input().props.value).toBe(unrelated);
      await act(async () => socket.message({...show, request_id: held[0]}));
      await tick(400);
      expect(sent()).toEqual([]);
      expect(await coldRead(storage)).toMatchObject({composer:[], outgoing:[line]});
      fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
      await screen.findByText('Reply in ' + planner);
      expect(input().props.value).toBe('');
    }, 180_000);

    test('an ordinary send never stores its words under a replacement account while the scope loads', async () => {
      await mountJourney('agent');
      fireEvent.changeText(input(), 'Old private words');
      await tick(300);
      const oldScope=mockStore.scopeHash();
      const original=mockStore.setScope.bind(mockStore);
      let held=false, release!:()=>void;
      const gate=new Promise<void>(resolve=>{release=resolve;});
      const spy=jest.spyOn(mockStore,'setScope').mockImplementation(async next=>{
        await original(next);
        if (!held && next?.credentialId==='123e4567-e89b-12d3-a456-426614174000') { held=true; await gate; }
      });
      const alert=jest.spyOn(Alert,'alert').mockImplementation(()=>{});
      try {
        fireEvent.press(sendButton());
        await tick(250);
        expect(held).toBe(true);
        expect(frames('send')).toHaveLength(0);
        const replacement='123e4567-e89b-12d3-a456-426614174002';
        await act(async()=>stream.setPentacleAuthToken(credential(replacement)));
        await tick(100);
        expect(mockStore.scopeHash()).not.toBe(oldScope);
        const newScope=mockStore.scopeHash();
        expect(newScope).toBeTruthy();
        await act(async()=>release());
        await tick(300);
        const copy=disk(); storage.files.forEach((v,k)=>copy.files.set(k,v)); storage.dirs.forEach(k=>copy.dirs.add(k));
        const cold: OutboxStore=new Store(copy.io);
        await cold.setScope({serverIdentity:stream.voiceTransportSnapshot().serverIdentity, credentialId:replacement});
        expect(cold.scopeHash()).toBe(newScope);
        expect(cold.snapshot().entries.map(row=>row.kind==='text' ? {stream:row.streamId, body:row.frame.text??row.frame.message} : row.kind)).toEqual([]);
      } finally { release(); spy.mockRestore(); alert.mockRestore(); }
    }, 180_000);

    test('a landed registered send never comes back while the composer clear is held', async () => {
      const {stream_id}=await mountJourney('registered');
      fireEvent.changeText(input(),'Submitted once');
      await tick(300);
      const original=storage.io.write;
      let held=false, release!:()=>void;
      const gate=new Promise<void>(resolve=>{release=resolve;});
      storage.io.write=async (path,value)=>{
        const row=JSON.parse(value);
        if (row.kind==='draft' && row.text==='' && path.endsWith('/manifest.tmp.json')) {
          held=true; await gate;
        }
        await original(path,value);
      };
      try {
        fireEvent.press(sendButton());
        await tick(300);
        expect(held).toBe(true);
        expect(frames('send')).toHaveLength(1);
        const frame=frames('send')[0];
        await act(async()=>socket.message({type:'send.result',request_id:frame.request_id,delivery:'landed',to_stream_id:stream_id}));
        await tick(300);
        const copy=disk(); storage.files.forEach((v,k)=>copy.files.set(k,v)); storage.dirs.forEach(k=>copy.dirs.add(k));
        const cold=new Store(copy.io);
        const {serverIdentity,credentialId}=stream.voiceTransportSnapshot();
        await cold.setScope({serverIdentity,credentialId:credentialId!});
        expect(Object.values(cold.snapshot().drafts).filter(Boolean)).toEqual([]);
      } finally { release(); storage.io.write=original; await tick(250); }
    }, 180_000);

    test('a same-account reconnect keeps an addressed send separate from the live draft', async () => {
      await mountLinkedHome('saved');
      fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
      await screen.findByText('Reply in ' + planner);
      fireEvent.changeText(input(),'Original words');
      await tick(300);
      const oldScope=mockStore.scopeHash();
      const sendFrame=socket.send.bind(socket), held:string[]=[];
      const spy=jest.spyOn(socket,'send').mockImplementation(raw=>{
        const frame=JSON.parse(raw);
        if(frame.type!==detail||held.length)return sendFrame(raw);
        held.push(frame.request_id);socket.sent.push(frame);
      });
      const oldSocket=socket;
      try {
        fireEvent.press(sendButton());await tick(150);
        expect(held).toHaveLength(1);
        fireEvent.changeText(input(),'New words');await tick(300);
        await act(async()=>oldSocket.close());await tick(250);
        expect(oldSocket.sent.filter(frame=>[append,'send'].includes(String(frame.type)))).toEqual([]);
        expect(mockStore.scopeHash()).toBe(oldScope);
        expect(mockStore.snapshot().threadIntents.map(entry => entry.intent.input)).toEqual([line]);
        await cleanupAsync();
        await tick(5000);await act(async()=>welcome());
        expect(mockStore.scopeHash()).toBe(oldScope);
        await mountLinkedHome('saved');
        fireEvent.press(await screen.findByTestId('thread-reply-' + thread_id));
        await screen.findByText('Reply in ' + planner);
        expect(input().props.value).toBe('New words');
      } finally {spy.mockRestore();}
    }, 180_000);

    test('a reply cancelled at its claim by an account switch shows Retry after storage recovers and sends once', async () => {
      await mountRoute('ledger');
      fireEvent.changeText(input(), line);
      await tick(300);
      const write = storage.io.write, first = socket;
      let claimed = false, failing = 1;
      storage.io.write = async (path, contents) => {
        const row = JSON.parse(contents);
        if (row.kind === 'thread_intent' && claimed && !row.transportStarted && failing > 0) {
          failing--;
          throw new Error('Storage full');
        }
        await write(path, contents);
        if (row.kind === 'thread_intent' && row.transportStarted && path.endsWith('/manifest.json') && !claimed) {
          claimed = true;
          stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174005'));
        }
      };
      try {
        fireEvent.press(sendButton());
        await tick(300);
        expect(claimed).toBe(true);
        expect(failing).toBe(0);
        // The same account returns and storage works again.
        await act(async () => { stream.setPentacleAuthToken(credential(id)); });
        await act(async () => welcome());
        await tick(1000);
        expect(first.sent.filter(frame => frame.type === append)).toEqual([]);
        expect(frames(append)).toEqual([]);
        // Restored to the unsent record from before the claim.
        expect(mockStore.snapshot().threadIntents).toMatchObject([{intent: {input: line}}]);
        expect(mockStore.snapshot().threadIntents[0].transportStarted ?? false).toBe(false);
        fireEvent.press(await screen.findByLabelText('Open ' + planner));
        fireEvent.press(await screen.findByLabelText(/Retry message/));
        await tick(400);
        expect(frames(append).map(frame => frame.input)).toEqual([line]);
      } finally { storage.io.write = write; }
    }, 180_000);

    test('a lead-bound reply cancelled at its claim sends on the first Retry tap after storage recovers', async () => {
      show = wire.show;
      await open();
      fireEvent.changeText(composer(), line);
      await tick(300);
      const write = storage.io.write;
      let claimed = false, failing = true;
      storage.io.write = async (path, contents) => {
        const row = JSON.parse(contents);
        if (row.kind === 'thread_intent' && claimed && !row.transportStarted && failing) throw new Error('Storage full');
        await write(path, contents);
        if (row.kind === 'thread_intent' && row.transportStarted && path.endsWith('/manifest.json') && !claimed) {
          claimed = true;
          stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174005'));
        }
      };
      try {
        fireEvent.press(screen.getByLabelText('Send message'));
        await tick(300);
        expect(claimed).toBe(true);
        // The same account returns while the restore still fails.
        await act(async () => { stream.setPentacleAuthToken(credential(id)); });
        await act(async () => welcome());
        await tick(1000);
        const [saved] = mockStore.snapshot().threadIntents;
        expect(saved).toMatchObject({intent: {input: line}});
        expect(mockStore.hasCancelledClaim(saved.intent.requestId)).toBe(true);
        expect(frames(legacy)).toEqual([]);
        // Storage works again; the first Retry works before any refresh or other write.
        failing = false;
        fireEvent.press(await screen.findByLabelText(`Retry message “${line}”`));
        await tick(300);
        expect(screen.queryByText('A newer draft is already in the composer')).toBeNull();
        expect(mockStore.hasCancelledClaim(saved.intent.requestId)).toBe(false);
        expect(composer().props.value).toBe('');
        await tick(300);
        expect(frames(legacy).map(frame => frame.input)).toEqual([line]);
      } finally { storage.io.write = write; }
    }, 180_000);

    test.each(['home','agent','registered','ledger','addressedRegistered','addressedSaved'])(
      '%s retires only the tapped input before saving and keeps identical new typing', async route => {
        await mountRoute(route);
        const original = 'It was a typed messafe';
        fireEvent(input(), 'focus');
        fireEvent.changeText(input(), original);
        await tick(300);
        const oldChange = input().props.onChangeText;
        const writes = instrument(route);
        try {
          fireEvent.press(sendButton());
          act(() => oldChange('It was a typed message'));
          expect(input().props.value).toBe('');
          await tick(100);
          expect(writes.held()).toBe(true);
          expect(sent()).toEqual([]);
          if (!route.startsWith('addressed')) expect(rows().filter(row => row.text === original)).toHaveLength(1);
          else expect(screen.getByText(original)).toBeTruthy();
          expect(screen.getByText('Sending')).toBeTruthy();
          fireEvent.changeText(input(), original);
          act(() => oldChange('It was a typed message'));
          await tick(100);
          await act(async () => writes.release());
          await tick(500);
          expect(sent()).toEqual([original]);
          expect(input().props.value).toBe(original);
          expect((await coldRead(storage)).composer).toEqual([original]);
          if (route === 'home' || route === 'agent') {
            const {request_id} = frames('send')[0];
            await act(async () => socket.message({type:'send.result', request_id, delivery:'landed',
              to_stream_id:route === 'agent' ? lead.stream_id : require('../src/services/assistantIdentity').ASSISTANT_STREAM_ID}));
            await tick(300);
            act(() => oldChange('It was a typed message'));
            expect(input().props.value).toBe(original);
            expect(sent()).toEqual([original]);
          }
        } finally { writes.restore(); }
      });
    test.each(['accepted', 'refused', 'expired', 'reconnected'])(
      'a keyboard correction during a working registered send stays one message (%s)', async outcome => {
        storage.io.now = () => Date.now();
        const {session} = await mountJourney('registered');
        const active = {...session, working: true, working_turn_started_ms: Date.now() - 46000};
        await act(async () => socket.message({type: 'session.inventory', sessions: [active]}));
        await tick(1200);
        expect(screen.getByTestId('working-indicator-timer')).toBeTruthy();
        const original = 'Please check the plan for april';
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        try {
          fireEvent(input(), 'focus');
          fireEvent.changeText(input(), original);
          await tick(300);
          const oldChange = input().props.onChangeText;
          holdNextShow = true;
          fireEvent.press(sendButton());
          act(() => oldChange('Please check the plan for April'));
          expect(input().props.value).toBe('');
          await tick(100);
          expect(heldShowFrame?.thread_id).toBe(thread_id);
          expect(rows().filter(row => row.text === original)).toHaveLength(1);
          expect(await coldRead(storage)).toMatchObject({composer:[], outgoing:[original]});
          fireEvent.changeText(input(), edit);
          const request_id = heldShowFrame!.request_id;
          if (outcome === 'reconnected') {
            await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
            socket = ThreadSocket.instances.at(-1)!;
            greet(socket);
            await act(async () => socket.message({type:'snapshot', sessions:[active], events:[]}));
          } else {
            if (outcome === 'expired') await tick(10500);
            const successor = {...lead, generation: 'successor'};
            await act(async () => socket.message({...show, request_id,
              ...(outcome === 'refused' && {lead: successor, chat: successor})}));
          }
          await tick(outcome === 'expired' ? 1200 : 600);
          expect(input().props.value).toBe(edit);
          // Only another agent stops it. A check without an answer is made again.
          expect(sent()).toEqual(outcome === 'refused' ? [] : [original]);
          expect(await coldRead(storage)).toMatchObject({composer:[edit], outgoing:[original]});
          expect(!!screen.queryByLabelText('Retry sending')).toBe(outcome === 'refused');
        } finally { alert.mockRestore(); }
      });
    test('a refused registration leaves the edit alone and retains the outgoing row', async () => {
      await mountRoute('registered');
      fireEvent.changeText(input(), line);
      await tick(300);
      const sendFrame = socket.send.bind(socket);
      const held: string[] = [];
      jest.spyOn(socket, 'send').mockImplementation(raw => {
        const frame = JSON.parse(raw);
        if (frame.type !== detail || held.length) return sendFrame(raw);
        held.push(frame.request_id);
        socket.sent.push(frame);
      });
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      try {
        fireEvent.press(sendButton());
        await tick(150);
        fireEvent.changeText(input(), edit);
        await tick(300);
        const successor = {...lead, generation: 'successor'};
        await act(async () => socket.message({...show, lead: successor, chat: successor, request_id: held[0]}));
        await tick(400);
        expect(sent()).toEqual([]);
        expect(input().props.value).toBe(edit);
        expect(await coldRead(storage)).toMatchObject({composer:[edit], outgoing:[line]});
      } finally { alert.mockRestore(); }
    }, 180_000);
  });

  test.each(['changed', 'unknown', 'resumed'] as const)('registered send stops on %s registration with the original text on its row', async reason => {
    storage.io.now = () => Date.now();
    const {session} = await mountJourney('registered');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      fireEvent.changeText(input(), 'Do not forward');
      const successor = {...lead, generation: 'successor'};
      show = reason === 'unknown' ? {type: detail + '.error', error_code: 'thread_ledger_unavailable'} : {
        ...show, lead: successor, chat: successor,
        ...(reason === 'resumed' && {chat_resume: {...successor, thread_id, previous_generation: lead.generation}}),
      };
      fireEvent.press(sendButton());
      await tick(100);
      expect(frames('send')).toHaveLength(0);
      expect(frames(append)).toHaveLength(0);
      expect(frames(legacy)).toHaveLength(0);
      expect(input().props.value).toBe('');
      expect(!!screen.queryByLabelText('Retry sending')).toBe(reason !== 'unknown');
      if (reason === 'unknown') {
        expect(mockStore.snapshot().entries[0]).toMatchObject({unsent:true});
        expect(mockStore.snapshot().entries[0].error).toBeUndefined();
      } else {
        expect(mockStore.snapshot().entries[0]).toMatchObject({error:'The thread’s agent changed.'});
        await back();
        await act(async () => socket.message({type:'snapshot', sessions:[{...session, session_generation:successor.generation}], events:[]}));
        fireEvent.press(await screen.findByLabelText('Open ' + planner));
        expect((await screen.findByTestId('composer-input')).props.value).toBe('');
        expect(frames('send')).toHaveLength(0);
        expect(screen.queryByTestId('composer-send-button')).toBeNull();
        await tick(250);
        expect(frames('send')).toEqual([]);
      }
    } finally { alert.mockRestore(); }
  });

  let referenceTrace: unknown;
  test.each(['home', 'agent', 'registered', 'ledger', 'registered link', 'ledger link'])(
    'shared chat journey through %s', async route => {
      const {home, saved, session, stream_id, event, events} = await mountJourney(route);
      expect(screen.UNSAFE_getAllByType(require('../src/components/chat/Chat').Chat)).toHaveLength(1);
      expect(screen.UNSAFE_getAllByType(FlatList)).toHaveLength(1);
      const keys = new Map(rows().map((row, i) => [row.id, ['reply', 'input'][i]]));
      const trace = () => ({
        keys: rows().map(row => keys.get(row.id) ?? 'arrival'),
        working: !!screen.queryByTestId('working-indicator-timer'),
        messages: rows().map(row => row.text),
        jump: screen.queryByTestId('new-messages-pill')?.props.accessibilityLabel,
        sends: frames('send').length + frames(append).length + frames(legacy).length,
      });
      const before = trace();
      const anchor = rows()[0].id;
      readEarlier();
      const reading = trace();
      timeline = asPage([reply(4, 'New reply'), ...timeline.entries]);
      if (!saved) await act(async () => socket.message({type:'snapshot', sessions:[session],
        events: [...events, event(4, 'New reply')]}));
      await filed();
      const arrived = trace();
      expect(rows()[1]?.id).toBe(anchor);
      fireEvent.press(screen.getByTestId('new-messages-pill'));
      const initial = { keys: ['reply', 'input'], working: false, messages: ['Planner response', 'Planner input'], sends: 0, jump: undefined };
      const updated = {...initial, keys: ['arrival', ...initial.keys], messages: ['New reply', ...initial.messages]};
      const jumped = trace();
      storage.io.now = () => Date.now();
      receipt = undefined;
      fireEvent.changeText(input(), 'One reply');
      fireEvent.press(sendButton());
      await tick(100);
      expect(input().props.value).toBe('');
      const sent = rows().filter(row => row.text === 'One reply');
      expect(sent).toHaveLength(1);
      const [frame] = frames(saved ? append : 'send');
      if (saved) {
        expect(frame).toMatchObject({thread_id, input:'One reply'});
        expect(frame.expected_lead ?? null).toBeNull();
      } else if (home) expect(frame).toMatchObject({stream_id, message:'One reply'});
      else expect(frame).toMatchObject({host:session.host, session_name:session.session_name, text:'One reply'});
      keys.set(sent[0].id, 'outgoing');
      const pending = trace();
      if (typeof frame.request_id !== 'string') throw Error('Missing durable request identity');
      expect(saved ? mockStore.snapshot().threadIntents.find(item => item.intent.requestId === frame.request_id)?.transportStarted
        : stream.getPentacleStreamState().optimisticSends?.[String(frame.optimistic_id ?? frame.msg_id)]?.status === 'dispatched').toBe(true);
      const request_id = frame.request_id;
      // The service files the message in the same step that saves it.
      if (saved) timeline = asPage([entry(5, 'One reply', request_id), ...timeline.entries]);
      await act(async () => {
        socket.message(saved ? {type:append + '.ok', thread_id, request_id, state:'saved', dispatch_id:'route'}
          : {type:'send.result', request_id, delivery:'landed', to_stream_id:stream_id});
        if (!saved) socket.message({type:'session.inventory', sessions:[{...session, working:true, working_turn_started_ms:Date.now()}]});
      });
      await tick(1250);
      const active = trace();
      if (saved) await filed();
      else {
        await act(async () => socket.message({type:'chat.event', event:{...event(5,'One reply'),kind:'USER',
          optimistic_id:frame.optimistic_id ?? frame.msg_id, message_id:frame.msg_id}}));
        await tick(100);
      }
      const echo = trace();
      const result = [before, reading, arrived, jumped, pending, active, echo];
      const outbound = {...updated, keys:['outgoing', ...updated.keys], messages:['One reply', ...updated.messages], sends:1};
      expect(result).toEqual([initial, {...initial, jump:'Scroll to latest messages'},
        {...updated, jump:'Scroll to 1 new message'}, updated, outbound, {...outbound, working:true}, {...outbound, working:true}]);
      referenceTrace ??= result;
      expect(result).toEqual(referenceTrace);
    });


  test('wordless activity stays out of conversation without swallowing the next page or meaningful notices', async () => {
    const empty = threadEvent(5, 'unknown', '  ');
    const label = threadEvent(4, 'unknown', 'Activity');
    const punctuation = threadEvent(6, 'unknown', '…');
    const meaningful = threadEvent(3, 'unknown', 'Document published');
    timeline = withEarlier([punctuation, empty, label, meaningful, threadEvent(2, 'unknown', '')]);
    await openPlanner();
    expect(rows().map(row => row.text)).toEqual(['Document published']);
    expect(screen.queryByText('Activity')).toBeNull();
    timelineReply = frame => frame.after_key ? asPage([reply(1, 'Earlier response')]) : timeline;
    fireEvent.press(screen.getByText('Load earlier messages'));
    await screen.findByText('Earlier response');
    expect(rows().map(row => row.text)).toEqual(['Document published', 'Earlier response']);
  });

  test('an invisible setup event still bounds backfill when all visible inputs are local', async () => {
    const setup = threadEvent(3, 'opened', planner);
    timeline = withEarlier([setup]);
    await openPlanner();
    receipt = undefined;
    fireEvent.changeText(input(), 'Pending while reading');
    fireEvent.press(sendButton());
    await screen.findByText('Pending while reading');
    reachEarlierButton();
    timelineReply = frame => frame.after_key ? asPage([reply(2, 'From an earlier page')]) : timeline;
    fireEvent.press(screen.getByText('Load earlier messages'));
    await screen.findByText('From an earlier page');
    expect(latest()).toBeTruthy();
    expect(rows().filter(row => row.text === 'Pending while reading')).toHaveLength(1);
    expect(frames(append)).toHaveLength(1);
  });

  test('a user-only page anchors overlapping backfill without counting older replies', async () => {
    const input = entry(2, 'Planner input');
    timeline = withEarlier([input]);
    await openPlanner();
    reachEarlierButton();
    const anchor = rows()[0].id;
    timelineReply = frame => frame.after_key ? asPage([input, reply(1, 'Old reply')]) : timeline;
    fireEvent.press(screen.getByText('Load earlier messages'));
    await screen.findByText('Old reply');
    expect(rows().map(row => row.text)).toEqual(['Planner input', 'Old reply']);
    expect(rows()[0].id).toBe(anchor);
    expect(latest()).toBeTruthy();
    timeline = asPage([reply(3, 'New reply'), input]);
    await filed();
    expect(screen.getByLabelText('Scroll to 1 new message')).toBeTruthy();
    expect(rows()[1].id).toBe(anchor);
  });

  async function openPlanner(active = false, byId = false) {
    await act(async () => activity(active ? 1 : 0));
    if (byId) mockRouteParams = { threadId: thread_id };
    render(byId ? <ThreadRoute /> : <ThreadsScreen />);
    if (!byId) fireEvent.press(await screen.findByLabelText('Open ' + planner));
    await waitFor(() => expect(input().props.editable).toBe(true));
    expect(frames(detail).map(frame => frame.thread_id)).toEqual([thread_id]);
    expect(historyFrames().map(frame => frame.thread)).toEqual([thread_id]);
    expect(screen.queryByTestId('chat-stream')).toBeNull();
    expect(frames('send')).toHaveLength(0);
  }

  test.each(['saved lead-only', 'new lead-only', 'parked exact link'])(
    'projects %s through ordinary Chat without showing registry metadata', async mode => {
      const linked = mode === 'parked exact link';
      const opened = threadEvent(0, 'opened', planner);
      const assigned = threadEvent(1, 'lead_set', 'fixture:first @ initial-generation');
      const changed = threadEvent(6, 'lead_set', 'fixture:second @ next-generation replaces fixture:first @ initial-generation');
      const cleared = threadEvent(7, 'lead_cleared', 'fixture:second @ next-generation');
      const notice = threadEvent(5, 'finished', 'Finished after delivery');
      const question = { ...threadEvent(4, '', 'Which route?'), subject_kind: 'question', entry_kind: 'question' };
      const missing = { ...threadEvent(8, 'lead_set', 'fixture:missing @ other-generation'), source_missing: true };
      const missingOpen = { ...threadEvent(9, 'opened', 'Unavailable opening'), source_missing: true };
      // A genuine bubble can contain the same words as an operational record.
      const content = [reply(3, assigned.opening_words), entry(2, planner)];
      if (linked) {
        show = { ...deferred, title: planner, lead, lead_qualifies: true } as any;
        list = { ...list, threads: [] };
      }
      timeline = asPage(mode === 'new lead-only' ? [assigned, opened] : [...content, assigned, opened]);
      await openPlanner(false, linked);
      expect(rows().map(row => row.text)).toEqual(mode === 'new lead-only' ? [] : content.map(row => row.text));
      if (linked) noDestinationControls();

      timeline = asPage([missingOpen, missing, cleared, changed, notice, question, ...content, assigned, opened]);
      await filed();
      expect(rows().map(row => row.text)).toEqual([
        'Thread opened', 'Thread lead changed', 'Thread lead removed', 'Thread lead changed',
        notice.opening_words, question.opening_words, ...content.map(row => row.text),
      ]);
      expect(rows()[0]).toMatchObject({ notice: 'Source unavailable', threadSourcePointer: missingOpen.pointer });
      expect(rows()[1]).toMatchObject({ notice: 'Source unavailable', threadSourcePointer: missing.pointer });
      expect(rows()[3].threadSourcePointer).toEqual(changed.pointer);
      expect(rows()[4].threadSourcePointer).toEqual(notice.pointer);
      expect(rows()[5].threadSourcePointer).toEqual(question.pointer);
      expect(screen.queryByTestId('chat-stream')).toBeNull();
    },
  );

  test.each(['saved', 'answered'] as const)('a restarted ledger reader pages a retained acknowledged photo beneath newer replies (%s)', async state => {
    const requestId = 'old-acknowledged-photo';
    const photoAt = Date.UTC(2026, 0, 1, 0, 1);
    const photo = { ...entry(1, 'Earlier photo', requestId), attachments: [mockImage] };
    const change = threadEvent(2, 'lead_set', 'fixture:second @ next-generation replaces fixture:first @ initial-generation');
    const recent = reply(3, 'Later reply');
    timeline = withEarlier([recent, change]);
    await openPlanner();
    storage.io.now = () => photoAt;
    await act(async () => {
      await mockStore.prepareThreadIntent({ threadId: thread_id, requestId, protocol: 'composite_v2', input: photo.text!, attachments: [mockImage] });
      await mockStore.beginThreadDispatch(requestId, thread_id);
      await mockStore.recordThreadDelivery(requestId, thread_id, state, 'old-dispatch');
    });
    storage.io.now = () => Date.UTC(2026, 0, 1, 0, 4);
    timelineReply = frame => frame.after_key ? asPage([photo]) : timeline;
    // Reconstruct the persisted outbox and transport, then reopen the same thread.
    await cleanupAsync();
    unsubscribe();
    stream.setPentacleAuthToken(null);
    installStore(storage.io);
    connect();
    await openPlanner();
    expect(rows().map(row => row.text)).toEqual(['Later reply', 'Thread lead changed']);
    expect(mockStore.snapshot().threadIntents).toEqual([expect.objectContaining({ state })]);
    reachEarlierButton();
    await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
    expect(rows().map(row => row.text)).toEqual(['Later reply', 'Thread lead changed', 'Earlier photo']);
    expect(rows().at(-1)).toMatchObject({ id: 'thread-input-' + requestId, attachments: [mockImage], threadSourcePointer: photo.pointer });
    expect(frames(append)).toHaveLength(0);
  });

  test('older pages containing only hidden registry rows still advance the cursor', async () => {
    const [answer, question] = timeline.entries;
    const opened = threadEvent(0, 'opened', planner);
    const assigned = threadEvent(1, 'lead_set', 'fixture:first @ initial-generation');
    const old = reply(-1, 'Earlier authorized answer');
    timelineReply = ({ after_key }) => {
      if (!after_key) return withEarlier([answer, question]);
      return JSON.stringify(after_key) === JSON.stringify(cursor(question)) ? withEarlier([assigned, opened]) : asPage([old]);
    };
    await openPlanner();
    reachEarlierButton();
    await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
    expect(rows().map(row => row.text)).toEqual([answer.text, question.text]);
    expect(latest()).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
    expect(historyFrames().at(-1)?.after_key).toEqual(cursor(opened));
    expect(rows().map(row => row.text)).toEqual([answer.text, question.text, old.text]);
    expect(latest()).toBeTruthy();
  });

  describe('selected read recovery', () => {
    test('type through a slow failure, send once after retry, reopen by link and lose access', async () => {
      await openPlanner();
      holdNextShow = true;
      await tick(15_000);
      expect(heldShowFrame?.thread_id).toBe(thread_id);
      fireEvent.changeText(input(), 'Started');
      await tick(3000);
      fireEvent.changeText(input(), 'Started while waiting');
      await act(async () => socket.message({ type: detail + '.error', request_id: heldShowFrame!.request_id,
        error_code: 'temporarily_unavailable' }));
      expect(screen.getByText('Planner response')).toBeTruthy();
      expect(input().props.value).toBe('Started while waiting');
      expect(sendButton()).toBeEnabled();
      await filed();
      expect(input().props.value).toBe('Started while waiting');
      expect(frames(append)).toHaveLength(0);
      fireEvent.press(sendButton());
      await waitFor(() => expect(frames(append)).toHaveLength(1));
      const sent = frames(append)[0];
      expect(sent).toMatchObject({ thread_id, input: 'Started while waiting' });
      timeline = asPage([entry(4, String(sent.input), String(sent.request_id)), ...timeline.entries]);
      await cleanupAsync();
      mockRouteParams = { threadId: thread_id };
      render(<ThreadRoute />);
      await waitFor(() => expect(input().props.editable).toBe(true));
      expect(screen.getAllByText('Started while waiting')).toHaveLength(1);
      fireEvent.changeText(input(), 'Private on this account');
      show = { type: detail + '.error', error_code: 'thread_ledger_unauthorized' };
      await tick(15_000);
      expect(screen.getByText('Thread unavailable')).toBeTruthy();
      expect(screen.queryByTestId('transcript-list')).toBeNull();
      expect(screen.queryByTestId('composer-input')).toBeNull();
      expect(frames(append)).toHaveLength(1);
    });

    test('a missed local binding keeps the authorized conversation and retries', async () => {
      const bind = jest.spyOn(stream, 'createThreadSendBinding').mockRejectedValueOnce(new Error('Thread authorization changed'));
      try {
        render(<ThreadsScreen initialThreadId={thread_id} />);
        await screen.findByText('Planner response');
        expect(screen.queryByText('Thread unavailable')).toBeNull();
        expect(input().props.editable).toBe(false);
        await tick(60_000);
        await waitFor(() => expect(input().props.editable).toBe(true));
        expect(screen.queryByText('Thread unavailable')).toBeNull();
        expect(frames(append)).toHaveLength(0);
      } finally { bind.mockRestore(); }
    });

    test.each(['show', 'timeline'])('a failed %s refresh keeps the transcript, draft and send target', async part => {
      await openPlanner();
      const transcript = screen.getByTestId('transcript-list');
      const before = rows();
      fireEvent.changeText(input(), 'Still here');
      const good = show;
      if (part === 'show') show = { type: detail + '.error', error_code: 'thread_ledger_source_unavailable' };
      else {
        show = { ...show, revision: 'newer' };
        timeline = { type: history + '.error', error_code: 'thread_request_failed' };
      }
      await tick(15_000);
      expect(screen.queryByText('Thread unavailable')).toBeNull();
      expect(screen.getByTestId('transcript-list')).toBe(transcript);
      expect(rows()).toEqual(before);
      expect(input().props.value).toBe('Still here');
      expect(sendButton()).toBeEnabled();
      fireEvent.press(sendButton());
      await waitFor(() => expect(frames(append)).toHaveLength(1));
      expect(frames(append)[0]).toMatchObject({ thread_id, input: 'Still here' });
      show = { ...good, revision: 'recovered' };
      timeline = { ...asPage([reply(4, 'Caught up')]), has_more: false };
      await tick(15_000);
      await screen.findByText('Caught up');
      expect(frames(append)).toHaveLength(1);
    });

    test.each(['show', 'timeline', 'timeout'])('a slow open keeps loading and retries %s without another tap', async part => {
      const good = show, page = timeline;
      if (part === 'show') show = { type: detail + '.error', error_code: 'thread_review_busy' };
      else timeline = part === 'timeout' ? undefined : { type: history + '.error', error_code: 'internal_error' };
      render(<ThreadsScreen />);
      fireEvent.press(await screen.findByLabelText('Open ' + planner));
      await tick(part === 'timeout' ? 30_100 : 15_100);
      expect(screen.queryByText('Thread unavailable')).toBeNull();
      expect(screen.getByLabelText('Opening thread')).toBeTruthy();
      expect(screen.queryByTestId('composer-input')).toBeNull();
      show = good;
      timeline = page;
      if (part === 'timeout') {
        // A real command timeout retires this socket. The new one must resume the same open.
        await tick(30_000);
        expect(ThreadSocket.instances.at(-1)).not.toBe(socket);
        await act(async () => welcome());
      } else await tick(15_000);
      await screen.findByText('Planner response');
      expect(input().props.editable).toBe(true);
      expect(frames(append)).toHaveLength(0);
    });

    test('a reconnect keeps the draft through a missed check and sends only after revalidation', async () => {
      await openPlanner();
      fireEvent.changeText(input(), 'My unfinished message');
      await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('My unfinished message'));
      const good = show;
      await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
      show = { type: detail + '.error', error_code: 'thread_ledger_source_unavailable' };
      await act(async () => welcome());
      expect(screen.queryByText('Thread unavailable')).toBeNull();
      expect(screen.getByText('Planner response')).toBeTruthy();
      expect(input().props.value).toBe('My unfinished message');
      // Send is there all the time. The message waits on its row for the check.
      expect(sendButton()).toBeEnabled();
      fireEvent.press(sendButton());
      await tick(2000);
      expect(input().props.value).toBe('');
      expect(screen.getByText('My unfinished message')).toBeTruthy();
      expect(frames(append)).toHaveLength(0);
      show = good;
      await tick(15_000);
      expect(frames(append).map(frame => frame.input)).toEqual(['My unfinished message']);
      expect(input().props.value).toBe('');
    });
  });

  test.each([false, true])('holds the verified reading window through a slow or failed refresh (lead active %s)', async active => {
    await openPlanner(active);
    fireEvent.changeText(input(), 'Private draft');
    readEarlier();
    const anchor = screen.getByTestId('transcript-list');
    const before = rows();
    for (let n = 2; n < 5; n++) {
      if (active) await act(async () => activity(n));
    }
    const afterActivity = rows();
    const good = timeline;
    timeline = undefined;
    await filed();
    expect(rows()).toEqual(before);
    expect(latest()).toBeTruthy();
    expect(screen.queryByLabelText('Opening thread')).toBeNull();
    const slow = historyFrames().at(-1)!;
    await tick(650);
    await act(async () => socket.message({ ...good, request_id: slow.request_id }));
    const afterSlow = rows();

    timeline = { type: history + '.error', error_code: 'internal_error' };
    show = { ...show, revision: 'later' };
    await tick(14_350);
    expect(screen.queryByText('Thread unavailable')).toBeNull();
    expect(screen.getByTestId('transcript-list')).toBe(anchor);
    expect(rows()).toEqual(before);
    expect(latest()).toBeTruthy();
    expect(input().props.value).toBe('Private draft');
    timeline = good;
    await filed();
    expect(historyFrames()).toHaveLength(4);
    expect(rows()).toEqual(before);
    expect(afterActivity).toBe(before);
    expect(afterSlow).toBe(before);
  });

  test('keeps paged rows and native anchoring when new history shifts a cursor', async () => {
    timeline = withEarlier(timeline.entries);
    await openPlanner();
    const evidence = threadEvent(0, 'renamed', 'Previous fixture title');
    const assigned = threadEvent(1, 'lead_set', 'fixture:first @ initial-generation');
    let entries = [...timeline.entries, assigned, evidence];
    timelineReply = ({ after_key }) => {
      const start = after_key ? entries.findIndex(row => JSON.stringify(cursor(row)) === JSON.stringify(after_key)) + 1 : 0;
      return pageOf(entries, start, 2);
    };
    reachEarlierButton();
    await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
    expect(rows().map(row => row.text)).toContain(`Renamed to ${evidence.opening_words}`);
    expect(rows().map(row => row.text)).not.toContain(assigned.opening_words);
    const oldIDs = rows().map(row => row.id);
    entries.unshift(entry(4, 'New planner message'));
    await filed();
    expect(rows().slice(1).map(row => row.id)).toEqual(oldIDs);
    expect(rows().at(-1)?.threadSourcePointer).toEqual(evidence.pointer);
    expect(listProps().maintainVisibleContentPosition).toMatchObject({ minIndexForVisible: 0 });
    expect(latest()).toBeTruthy();
    fireEvent.press(latest()!);
    expect(latest()).toBeNull();
    // The mock does not dispatch the native arrival at the end of the arrow animation.
    readEarlier(0);
    entries.unshift(entry(5, 'At the latest'));
    await filed();
    expect(rows()[0].text).toBe('At the latest');
    expect(listProps().maintainVisibleContentPosition).toBeUndefined();
    expect(latest()).toBeNull();
  });

  test.each(['thread_ledger_unavailable', 'thread_not_found'])('changed cursor retires a pending tap but honors access refusal (%s)', async error_code => {
    timeline = withEarlier(timeline.entries);
    await openPlanner();
    const earlier = entry(1, 'Previously read planner evidence');
    const first = timeline.entries;
    const entries = [...first, earlier];
    const pageAfter = ({ after_key }: Record<string, unknown>) => {
      const start = after_key ? entries.findIndex(row => JSON.stringify(cursor(row)) === JSON.stringify(after_key)) + 1 : 0;
      return withEarlier(entries.slice(start, start + 2));
    };
    timelineReply = pageAfter;
    reachEarlierButton();
    await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
    expect(rows().at(-1)?.text).toBe(earlier.text);
    const before = rows().map(row => row.id);
    const boundary = cursor(earlier);
    const sameCursor = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
    const load = () => act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));

    timelineReply = frame => sameCursor(frame.after_key, boundary) ? undefined : pageAfter(frame);
    // The tap is still waiting when the whole read of the minute starts.
    await tick(45_000);
    await load();
    const stale = historyFrames().at(-1)!;
    expect(stale.after_key).toEqual(boundary);

    entries.unshift(entry(4, 'Newest planner reply'));
    const middleCursor = cursor(first[0]);
    timelineReply = frame => sameCursor(frame.after_key, middleCursor) ? undefined : pageAfter(frame);
    await tick(15_000);
    const refresh = historyFrames().at(-1)!;
    expect(refresh.after_key).toEqual(middleCursor);
    await act(async () => socket.message({ type: history + '.error', request_id: stale.request_id, error_code }));
    if (error_code === 'thread_not_found') {
      await act(async () => socket.message({ ...pageAfter(refresh), request_id: refresh.request_id }));
      expect(screen.getByText('Thread unavailable')).toBeTruthy();
      expect(screen.queryByTestId('composer-input')).toBeNull();
      expect(screen.queryByTestId('transcript-list')).toBeNull();
      return;
    }
    expect(screen.queryByText('Thread unavailable')).toBeNull();
    expect(rows().map(row => row.id)).toEqual(before);
    expect(latest()).toBeTruthy();

    await act(async () => socket.message({ ...pageAfter(refresh), request_id: refresh.request_id }));
    expect(rows()[0].text).toBe('Newest planner reply');
    expect(rows().slice(1).map(row => row.id)).toEqual(before);
    expect(listProps().maintainVisibleContentPosition).toMatchObject({ minIndexForVisible: 0 });
    expect(screen.queryByLabelText('Loading earlier messages')).toBeNull();
    timelineReply = frame => sameCursor(frame.after_key, boundary) ? undefined : pageAfter(frame);
    await load();
    const current = historyFrames().at(-1)!;
    expect(current.after_key).toEqual(boundary);
    expect(current.request_id).not.toBe(stale.request_id);
    await act(async () => socket.message({ ...asPage([]), request_id: current.request_id }));
    expect(screen.queryByLabelText('Load earlier messages')).toBeNull();
  });

  describe('review follow-up', () => {
    function paging(entries: ReturnType<typeof entry>[], size: number) {
      return ({ after_key }: Record<string, unknown>) => {
        const start = after_key ? entries.findIndex(row => JSON.stringify(cursor(row)) === JSON.stringify(after_key)) + 1 : 0;
        return pageOf(entries, start, size);
      };
    }

    test('current denial clears the private rows and write binding while reconnect browse is pending', async () => {
      const entries = Array.from({ length: 50 }, (_, i) => entry(50 - i, 'Private planner row ' + (50 - i)));
      timeline = withEarlier(entries);
      await openPlanner();
      reachEarlierButton();
      fireEvent.changeText(input(), 'Private planner draft');
      await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Private planner draft'));
      const old = socket;
      timelineReply = frame => frame.after_key ? undefined : timeline;
      await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
      const stale = historyFrames().at(-1)!;

      holdBrowse = true;
      await act(async () => old.close());
      await tick(5_000);
      await act(async () => welcome());
      await waitFor(() => expect(input().props.editable).toBe(true));
      expect(frames('thread_ledger.thread.list')).toHaveLength(1);
      expect(rows()).toHaveLength(50);
      await act(async () => old.message({ type: history + '.error', request_id: stale.request_id, error_code: 'thread_not_found' }));
      expect(rows()).toHaveLength(50);
      expect(input().props.value).toBe('Private planner draft');
      let button = sendButton();
      expect(button).toBeEnabled();
      while (!button.props.onPress && button.parent) button = button.parent;
      const staleSend = button.props.onPress;
      expect(staleSend).toEqual(expect.any(Function));

      await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
      const current = historyFrames().at(-1)!;
      await act(async () => socket.message({ type: history + '.error', request_id: current.request_id, error_code: 'thread_not_found' }));
      expect(screen.getByText('Thread unavailable')).toBeTruthy();
      expect(screen.queryByTestId('transcript-list')).toBeNull();
      expect(screen.queryByTestId('composer-input')).toBeNull();
      expect(screen.queryByLabelText('Load earlier messages')).toBeNull();
      expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Private planner draft');
      await act(async () => staleSend());
      expect(frames(append)).toHaveLength(0);
      const deniedAt = frames(detail).length;
      timelineReply = undefined;
      await tick(15_000);
      expect(frames(detail)).toHaveLength(deniedAt);
      expect(screen.queryByTestId('transcript-list')).toBeNull();
    });

    test('an append keeps the oldest authorized first-page row while reading before any paging tap', async () => {
      const entries = Array.from({ length: 51 }, (_, i) => entry(51 - i, 'Planner row ' + (51 - i)));
      timelineReply = paging(entries, 50);
      await openPlanner();
      readEarlier();
      const before = rows().map(row => row.id);
      expect(before).toHaveLength(50);
      entries.unshift(entry(52, 'Newest planner row'));
      await filed();
      expect(rows()[0].text).toBe('Newest planner row');
      expect(rows().slice(1).map(row => row.id)).toEqual(before);
      expect(latest()).toBeTruthy();
      expect(listProps().maintainVisibleContentPosition).toMatchObject({ minIndexForVisible: 0 });
    });

    test('a successful earlier tap keeps its rows and the concurrent refreshed head arrives before another poll', async () => {
      const entries = [4, 3, 2, 1].map(n => entry(n, 'Planner row ' + n));
      const page = paging(entries, 2);
      timelineReply = page;
      await openPlanner();
      reachEarlierButton();
      timelineReply = () => undefined;
      await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
      const earlier = historyFrames().at(-1)!;
      entries.unshift(entry(5, 'Newest planner row'));
      await filed();
      const head = historyFrames().at(-1)!;
      expect(head.after_key).toBeUndefined();
      await act(async () => socket.message({ ...page(earlier), request_id: earlier.request_id }));
      const before = rows().map(row => row.id);
      expect(before).toHaveLength(4);
      timelineReply = page;
      await act(async () => socket.message({ ...page(head), request_id: head.request_id }));
      expect(rows()[0].text).toBe('Newest planner row');
      expect(rows().slice(1).map(row => row.id)).toEqual(before);
      expect(latest()).toBeTruthy();
    });
  });

  describe('new message count', () => {
    let ledger: ThreadTimelineEntry[];
    let delivered: ThreadTimelineEntry[][];
    const sameKey = (row: ThreadTimelineEntry, key: unknown) => JSON.stringify(cursor(row)) === JSON.stringify(key);
    // The service names the last row as the cursor. Only an empty page has none.
    const served = (size = 50) => ({ after_key }: Record<string, any>) => {
      const start = after_key ? ledger.findIndex(row => sameKey(row, after_key)) + 1 : 0;
      if (after_key && !start) throw new Error('Unexpected ledger cursor');
      const entries = ledger.slice(start, start + size);
      delivered.push(entries);
      return {...asPage(entries), has_more: start + size < ledger.length};
    };
    const jump = () => screen.getByTestId('new-messages-pill').props.accessibilityLabel;
    const counted = (n: number) => 'Scroll to ' + n + ' new message' + (n === 1 ? '' : 's');
    const texts = () => rows().map(row => row.text);
    const arrivals = (count: number, first = 4) => Array.from({ length: count }, (_, i) => reply(first + count - 1 - i, 'Arrival ' + (first + count - 1 - i)));
    const read = [reply(3, 'Read reply'), entry(2, 'Read input'), reply(1, 'First reply')];

    beforeEach(() => {
      ledger = read;
      delivered = [];
      timelineReply = served();
    });

    test('a whole thread keeps its read rows and counts more than one page of replies', async () => {
      await openPlanner();
      readEarlier();
      const before = rows().map(row => row.id);
      ledger = [...arrivals(52), ...read];
      await filed();
      expect(jump()).toBe(counted(52));
      expect(rows()).toHaveLength(55);
      expect(rows().slice(-3).map(row => row.id)).toEqual(before);

      ledger = [...arrivals(52).filter(row => row.subject_id !== 'planner-20'), ...read];
      await tick(60_000);
      expect(jump()).toBe(counted(51));
      ledger = [...arrivals(51, 5), ...read.slice(0, 2)];
      await tick(60_000);
      expect(jump()).toBe(counted(51));
      ledger = read;
      await tick(60_000);
      expect(jump()).toBe('Scroll to latest messages');
      expect(texts()).toEqual(read.map(row => row.text));

      ledger = [...arrivals(52), ...read];
      await filed();
      expect(jump()).toBe(counted(52));
      await act(async () => fireEvent.press(screen.getByTestId('new-messages-pill')));
      expect(screen.queryByTestId('new-messages-pill')).toBeNull();
      readEarlier();
      expect(jump()).toBe('Scroll to latest messages');
    });

    test('replies with one timestamp are counted across the page boundary', async () => {
      await openPlanner();
      readEarlier();
      const tied = Array.from({ length: 52 }, (_, i) => ({ ...reply(3, 'Tied ' + i), subject_id: 'planner-' + (100 + i) }));
      ledger = [...tied, ...read];
      await filed();
      expect(jump()).toBe(counted(52));
      expect(texts().slice(-3)).toEqual(read.map(row => row.text));
    });

    test('a failed middle page keeps the old rows and count until every page arrives', async () => {
      await openPlanner();
      readEarlier();
      ledger = [...arrivals(1), ...read];
      await filed();
      const before = rows();
      expect(jump()).toBe(counted(1));

      ledger = [...arrivals(120), ...read];
      const page = served();
      timelineReply = frame => delivered.length === 2 && frame.after_key
        ? { type: history + '.error', error_code: 'internal_error' } as any : page(frame);
      delivered = [];
      await filed();
      expect(delivered.map(entries => entries.length)).toEqual([50, 50]);
      expect(rows()).toEqual(before);
      expect(jump()).toBe(counted(1));
      timelineReply = page;
      await filed();
      expect(jump()).toBe(counted(120));
      expect(rows()).toHaveLength(123);
    });

    test('an earlier page that arrives during a refresh does not change the count', async () => {
      ledger = [...read, reply(0, 'Older reply'), reply(-1, 'Oldest reply')];
      const page = served(2);
      timelineReply = page;
      await openPlanner();
      reachEarlierButton();
      timelineReply = () => undefined;
      await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
      const earlier = historyFrames().at(-1)!;
      ledger = [...arrivals(3), ...ledger];
      await filed();
      const head = historyFrames().at(-1)!;
      expect(head.after_key).toBeUndefined();
      await act(async () => socket.message({ ...page(earlier), request_id: earlier.request_id }));
      expect(jump()).toBe('Scroll to latest messages');
      timelineReply = page;
      await act(async () => socket.message({ ...page(head), request_id: head.request_id }));
      expect(jump()).toBe(counted(3));
      expect(texts().slice(-4)).toEqual([...read.map(row => row.text), 'Older reply']);
    });

    test('the count starts again after Back and on another account', async () => {
      await openPlanner();
      readEarlier();
      ledger = [...arrivals(52), ...read];
      await filed();
      expect(jump()).toBe(counted(52));
      await back();
      fireEvent.press(await screen.findByLabelText('Open ' + planner));
      await waitFor(() => expect(screen.getByTestId('transcript-list')).toBeTruthy());
      expect(screen.queryByTestId('new-messages-pill')).toBeNull();
      readEarlier();
      expect(jump()).toBe('Scroll to latest messages');

      ledger = [...arrivals(1, 56), ...ledger];
      await filed();
      expect(jump()).toBe(counted(1));
      await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002')); });
      expect(screen.queryByTestId('new-messages-pill')).toBeNull();
      await act(async () => { welcome(); });
      if (!screen.queryByTestId('transcript-list')) fireEvent.press(await screen.findByLabelText('Open ' + planner));
      await waitFor(() => expect(screen.getByTestId('transcript-list')).toBeTruthy());
      expect(screen.queryByTestId('new-messages-pill')).toBeNull();
      readEarlier();
      expect(jump()).toBe('Scroll to latest messages');
    });

    test.each([1, 50])('a removed reply leaves the count when a %i-row poll crosses its old boundary', async size => {
      const older = reply(2, 'Reply past the old tail');
      const fresh = reply(4, 'Unread reply at the old tail');
      const notices = Array.from({ length: size === 1 ? 2 : 50 }, (_, i) => threadEvent(60 - i, 'renamed', 'Notice ' + i));
      timelineReply = served(size);
      ledger = [reply(3, 'Read reply')];
      await openPlanner();
      readEarlier();
      ledger = [fresh, older];
      await filed();
      ledger = [...notices, fresh, older];
      await filed();
      expect(jump()).toBe(counted(1));

      ledger = [...notices, older];
      delivered = [];
      await tick(60_000);
      expect(delivered.at(-1)).toEqual([older]);
      expect(texts()).not.toContain(fresh.text);
      expect(jump()).toBe('Scroll to latest messages');
    });
  });

  test('keeps the same-account reader across a real RPC timeout and revalidates before writing', async () => {
    await openPlanner();
    fireEvent.changeText(input(), 'Already submitted here');
    fireEvent.press(sendButton());
    await waitFor(() => expect(screen.getByTestId('working-indicator-timer')).toBeTruthy());
    expect(frames(append)).toHaveLength(1);
    readEarlier();
    fireEvent.changeText(input(), 'Keep across reconnect');
    const before = rows();
    expect(before.some(row => row.text === 'Already submitted here')).toBe(true);
    // The send is committed before its confirmation. The fresh request after
    // reconnect therefore brings the saved source, while the old window
    // remains mounted through the outage.
    const echo = entry(4, 'Already submitted here', frames(append)[0].request_id as string);
    const good = asPage([echo, ...timeline.entries]);
    timeline = undefined;
    // The access check runs beside the held page, so a dead socket answers neither.
    const permitted = show;
    show = undefined;
    await tick(45_500);
    expect(stream.voiceTransportSnapshot().ready).toBe(false);
    expect(rows()).toEqual(before);
    expect(latest()).toBeTruthy();
    expect(input().props.editable).toBe(true);
    await tick(15_100);
    expect(ThreadSocket.instances.at(-1)).not.toBe(socket);
    show = permitted;
    await act(async () => welcome());
    expect(input().props.editable).toBe(true);
    expect(latest()).toBeTruthy();
    timeline = good;
    const read = historyFrames().at(-1)!;
    await act(async () => socket.message({ ...good, request_id: read.request_id }));
    await waitFor(() => expect(input().props.editable).toBe(true));
    expect(input().props.value).toBe('Keep across reconnect');
    expect(rows().map(row => row.id)).toEqual(before.map(row => row.id));
    expect(rows()[0]).toMatchObject({ text: echo.text, timestamp: echo.happened_at, threadSourcePointer: echo.pointer });
    expect(latest()).toBeTruthy();
    expect(frames(append)).toHaveLength(0);

    show = { type: detail + '.error', error_code: 'thread_not_found' };
    await act(async () => socket.close());
    expect(input().props.editable).toBe(true);
    await tick(5_000);
    await act(async () => welcome());
    expect(screen.queryByTestId('transcript-list')).toBeNull();
    expect(screen.queryByDisplayValue('Keep across reconnect')).toBeNull();
    expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Keep across reconnect');
  });

  test('a filtered-out by-ID reader proves access and hides the draft on an explicit denial', async () => {
    list = { ...list, threads: [] };
    await openPlanner(false, true);
    fireEvent.changeText(input(), 'Keep this private');
    await waitFor(() => expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Keep this private'));
    show = { type: detail + '.error', error_code: 'thread_not_found' };
    await tick(15_000);
    expect(screen.queryByTestId('transcript-list')).toBeNull();
    expect(screen.queryByDisplayValue('Keep this private')).toBeNull();
    expect(mockStore.snapshot().threadDrafts[thread_id]).toBe('Keep this private');
    expect(frames(append)).toHaveLength(0);
    if (screen.queryByLabelText('Back to threads')) await back();
    expect(screen.queryByLabelText('Open ' + planner)).toBeNull();
  });

  test('a replacement credential cannot inherit a visible window, draft, or late page', async () => {
    await openPlanner();
    readEarlier();
    fireEvent.changeText(input(), 'Private to the original account');
    const old = socket;
    const good = timeline;
    timeline = undefined;
    await tick(15_000);
    const late = historyFrames().at(-1)!;
    list = { ...list, threads: [] };
    await act(async () => {
      stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174003'));
      old.message({ ...good, request_id: late.request_id });
    });
    expect(screen.queryByTestId('transcript-list')).toBeNull();
    expect(screen.queryByDisplayValue('Private to the original account')).toBeNull();
    await act(async () => welcome());
    expect(screen.queryByTestId('transcript-list')).toBeNull();
    expect(frames(detail)).toHaveLength(0);
    expect(frames(append)).toHaveLength(0);
  });

  test.each([-5, 0, 5])('receipt before echo with device clock offset %s minutes', async offset => {
    storage.io.now = () => Date.UTC(2026, 0, 1, 0, 3, 30) + offset * 60_000;
    await openPlanner();
    const saved = receipt;
    receipt = undefined;
    fireEvent.changeText(input(), 'Delayed echo');
    fireEvent.press(sendButton());
    await waitFor(() => expect(frames(append)).toHaveLength(1));
    const request_id = frames(append)[0].request_id;
    const optimistic = rows().filter(row => row.text === 'Delayed echo');
    expect(optimistic).toHaveLength(1);
    await act(async () => socket.message({ ...saved, request_id }));
    const afterReceipt = rows().filter(row => row.text === 'Delayed echo');
    expect(afterReceipt).toEqual([expect.objectContaining({ id: optimistic[0].id, timestamp: undefined })]);
    expect(rows()[0].text).toBe('Delayed echo');
    const echo = entry(4, 'Delayed echo', request_id as string);
    timeline = asPage([echo, ...timeline.entries]);
    await tick(15_000);
    const afterEcho = rows().filter(row => row.text === echo.text);
    expect(afterEcho.map(row => row.id)).toEqual([optimistic[0].id]);
    expect(afterReceipt.map(row => row.id)).toEqual([optimistic[0].id]);
  });

  test('a send prepared offline remains visible through its receipt and is restored by the committed source on restart', async () => {
    const requestId = 'prepared-offline';
    const text = 'Offline prepared message';
    await stream.synchronizeOutbox();
    storage.io.now = () => Date.UTC(2026, 0, 1, 0, 0);
    await mockStore.prepareThreadIntent({ threadId: thread_id, requestId, protocol: 'composite_v2', input: text });
    storage.io.now = () => Date.UTC(2026, 0, 1, 0, 4);
    const saved = receipt;
    receipt = undefined;
    await openPlanner();
    fireEvent.press(screen.getByLabelText(/Retry message/));
    await waitFor(() => expect(frames(append)).toHaveLength(1));
    expect(frames(append)[0]).toMatchObject({ request_id: requestId, input: text });
    const newer = reply(4, 'New head while upload waits');
    timeline = asPage([newer, ...timeline.entries]);
    await tick(15_000);
    await act(async () => socket.message({ ...saved, request_id: requestId }));
    const local = () => rows().filter(row => row.text === text);
    expect(local()).toEqual([expect.objectContaining({ id: 'thread-input-' + requestId, timestamp: undefined })]);
    lookup = { state: 'saved', dispatch_id: 'route' };
    page = () => ({ pending: [{ thread_id, request_id: requestId, state: 'saved', dispatch_id: 'route' }], next_key: null });
    // A restart requests its head after the durable confirmation. The service's
    // committed source must be present here (or in an older page).
    const echo = entry(5, text, requestId);
    timeline = asPage([echo, ...timeline.entries]);
    await cleanupAsync();
    unsubscribe();
    stream.setPentacleAuthToken(null);
    installStore(storage.io);
    connect();
    await openPlanner();
    expect(frames(append)).toHaveLength(0);
    expect(local()).toEqual([expect.objectContaining({ id: 'thread-input-' + requestId, timestamp: echo.happened_at, threadSourcePointer: echo.pointer })]);
  });

  test('a confirmed send is untimed until a causal latest page covers it and older history supplies the exact row', async () => {
    storage.io.now = () => Date.UTC(2026, 0, 1, 0, 10);
    await openPlanner();
    const exact = entry(4, '').happened_at;
    receipt = { ...receipt, saved_at: exact };
    fireEvent.changeText(input(), 'Exact saved send');
    fireEvent.press(sendButton());
    await waitFor(() => expect(screen.getByTestId('working-indicator-timer')).toBeTruthy());
    const requestId = frames(append)[0].request_id as string;
    const local = () => rows().filter(row => row.text === 'Exact saved send');
    expect(local()).toEqual([expect.objectContaining({ id: 'thread-input-' + requestId, timestamp: undefined })]);
    expect(rows()[0].text).toBe('Exact saved send');
    const newer = reply(6, 'New authoritative head');
    const second = reply(5, 'Second newer reply');
    const echo = entry(4, 'Exact saved send', requestId);
    const historyPages = [newer, second, echo, ...timeline.entries];
    timelineReply = frame => {
      const start = frame.after_key ? historyPages.findIndex(row => JSON.stringify(cursor(row)) === JSON.stringify(frame.after_key)) + 1 : 0;
      return pageOf(historyPages, start, 2);
    };
    await tick(15_000);
    // The reader bridges its previous page automatically, so re-opening
    // establishes the actual newest-only window.
    await cleanupAsync();
    unsubscribe();
    stream.setPentacleAuthToken(null);
    installStore(storage.io);
    connect();
    await openPlanner();
    expect(local()).toHaveLength(0);
    expect(rows()[0].text).toBe(newer.text);
    reachEarlierButton();
    await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
    expect(local()).toEqual([expect.objectContaining({ id: 'thread-input-' + requestId, timestamp: exact, threadSourcePointer: echo.pointer })]);
    expect(frames(append)).toHaveLength(0);
  });

  test.each([false, true])('a pre-confirmation newest read and a later older-only read cannot retire the send (%s)', async explicitTime => {
    storage.io.now = () => Date.UTC(2026, 0, 1, 0, 0);
    await openPlanner();
    const preSend = withEarlier([reply(4, 'Earlier concurrent publication'), ...timeline.entries]);
    timeline = undefined;
    await filed();
    expect(historyFrames()).toHaveLength(2);
    const preSendRead = historyFrames()[1];
    const saved = { ...receipt, ...(explicitTime && { saved_at: entry(5, '').happened_at }) };
    receipt = undefined;
    fireEvent.changeText(input(), 'Send after the captured page');
    fireEvent.press(sendButton());
    await waitFor(() => expect(frames(append)).toHaveLength(1));
    const requestId = frames(append)[0].request_id as string;
    const local = () => rows().filter(row => row.text === 'Send after the captured page');
    expect(local()).toEqual([expect.objectContaining({ id: 'thread-input-' + requestId })]);
    await act(async () => socket.message({ ...saved, request_id: requestId }));
    expect(local()).toEqual([expect.objectContaining({ id: 'thread-input-' + requestId, timestamp: undefined })]);
    const older = entry(1, 'Older page content');
    timelineReply = frame => frame.after_key ? asPage([older]) : preSend;
    await act(async () => socket.message({ ...preSend, request_id: preSendRead.request_id }));
    expect(rows()[0].text).toBe('Send after the captured page');
    expect(local()).toHaveLength(1);
    reachEarlierButton();
    await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
    expect(rows().map(row => row.text)).toContain('Older page content');
    expect(local()).toHaveLength(1);
    const echo = entry(5, 'Send after the captured page', requestId);
    timelineReply = frame => frame.after_key ? asPage([older]) : asPage([echo, ...preSend.entries]);
    await filed();
    expect(local()).toEqual([expect.objectContaining({ id: 'thread-input-' + requestId, timestamp: echo.happened_at, threadSourcePointer: echo.pointer })]);
  });

  test('an own message filed inside an older loaded page is on screen at every moment, exactly once', async () => {
    const entries = [10, 9, 8, 7].map(n => entry(n, 'Row ' + n));
    const pageAfter = ({ after_key }: Record<string, any>) => {
      const start = after_key ? entries.findIndex(row => JSON.stringify(cursor(row)) === JSON.stringify(after_key)) + 1 : 0;
      return pageOf(entries, start, 2);
    };
    timelineReply = pageAfter;
    await openPlanner();
    reachEarlierButton();
    await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
    expect(rows()).toHaveLength(4);
    const saved = receipt;
    receipt = undefined;
    fireEvent.changeText(input(), 'Filed between older rows');
    fireEvent.press(sendButton());
    await waitFor(() => expect(frames(append)).toHaveLength(1));
    const local = () => rows().filter(row => row.text === 'Filed between older rows');
    expect(local()).toHaveLength(1);
    const { request_id } = frames(append)[0];
    // The service's clock places the message between rows 8 and 7.
    entries.splice(3, 0, { ...entry(7, 'Filed between older rows', request_id as string), subject_id: 'own-message',
      subject_kind: 'operator_message', happened_at: new Date(Date.UTC(2026, 0, 1, 0, 7, 30)).toISOString() });
    const held: Record<string, any>[] = [];
    timelineReply = frame => { held.push(frame); return undefined as any; };
    await act(async () => socket.message({ ...saved, request_id }));
    await tick(0);
    let answers = 0;
    while (held.length) {
      expect(local()).toHaveLength(1);
      const frame = held.shift()!;
      await act(async () => socket.message({ ...pageAfter(frame), request_id: frame.request_id }));
      await tick(0);
      answers++;
      expect(local()).toHaveLength(1);
    }
    expect(answers).toBeGreaterThan(2);
    expect(rows().map(row => row.text)).toEqual(['Row 10', 'Row 9', 'Row 8', 'Filed between older rows', 'Row 7']);
  });

  test('an identical latest page requested after confirmation retires an old saved input until its older page', async () => {
    const requestId = 'older-saved-request';
    const text = 'Old saved input without local chronology';
    const old = entry(1, text, requestId);
    await stream.synchronizeOutbox();
    await mockStore.prepareThreadIntent({ protocol: 'composite_v2', threadId: thread_id, requestId, input: text });
    await mockStore.beginThreadDispatch(requestId, thread_id);
    lookup = { state: 'saved', dispatch_id: 'route' };
    page = () => ({ pending: [{ thread_id, request_id: requestId, dispatch_id: 'route', state: 'saved' }], next_key: null });
    timelineReply = frame => frame.after_key ? asPage([old]) : withEarlier(timeline.entries);
    await openPlanner();
    await waitFor(() => expect(mockStore.snapshot().threadIntents[0].state).toBe('saved'));
    const local = () => rows().filter(row => row.text === text);
    // The first head read began when the local state was unknown.
    expect(local()).toEqual([expect.objectContaining({ id: 'thread-input-' + requestId, timestamp: undefined })]);
    reachEarlierButton();
    await tick(15_000);
    // A byte-identical server page now covers the confirmed request.
    expect(local()).toHaveLength(0);
    expect(latest()).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
    expect(local()).toEqual([expect.objectContaining({ id: 'thread-input-' + requestId, threadSourcePointer: old.pointer, timestamp: old.happened_at })]);
    expect(frames(append)).toHaveLength(0);
  });

  test('an exact echo before confirmation uses its stable key; confirmed restart follows authoritative paging', async () => {
    const text = 'Echo before receipt';
    await openPlanner();
    const saved = receipt;
    receipt = undefined;
    fireEvent.changeText(input(), text);
    fireEvent.press(sendButton());
    await waitFor(() => expect(frames(append)).toHaveLength(1));
    const requestId = frames(append)[0].request_id as string;
    const local = () => rows().filter(row => row.text === text);
    const echo = entry(4, text, requestId);
    const initial = timeline.entries;
    timeline = asPage([echo, ...initial]);
    await tick(15_000);
    expect(local()).toEqual([expect.objectContaining({ id: 'thread-input-' + requestId, threadSourcePointer: echo.pointer })]);
    expect(mockStore.snapshot().threadIntents[0].state).toBeUndefined();
    await act(async () => socket.message({ ...saved, request_id: requestId }));
    expect(local()).toHaveLength(1);
    const later = [reply(6, 'Newest publication'), reply(5, 'Another recent publication'), echo, ...initial];
    timelineReply = frame => {
      const start = frame.after_key ? later.findIndex(row => JSON.stringify(cursor(row)) === JSON.stringify(frame.after_key)) + 1 : 0;
      return pageOf(later, start, 2);
    };
    lookup = { state: 'saved', dispatch_id: 'route' };
    await cleanupAsync();
    unsubscribe();
    stream.setPentacleAuthToken(null);
    installStore(storage.io);
    connect();
    await openPlanner();
    expect(local()).toHaveLength(0);
    expect(frames(append)).toHaveLength(0);
    reachEarlierButton();
    await act(async () => fireEvent.press(screen.getByLabelText('Load earlier messages')));
    expect(local()).toEqual([expect.objectContaining({ id: 'thread-input-' + requestId, threadSourcePointer: echo.pointer, timestamp: echo.happened_at })]);
  });

  test.each([false, true])('delayed successful send keeps one stable bubble (claim overlaps refresh %s)', async overlap => {
    const lanes = require('../pentacle-chat-core/tests/fixtures/work-lanes-inventory.json').inventory_frame;
    const moved = (sequence: number, color_key: string, laneIndex: number) => {
      const filing = { home_lane: lanes.lanes[laneIndex].lane_id, color_key, sequence };
      show = { ...show, filing };
      list = { ...list, threads: list.threads.map((row: any) => ({ ...row, filing })) };
    };
    const markColor = () => StyleSheet.flatten(screen.getByTestId('thread-mark').props.style).backgroundColor;
    moved(1, 'cyan', 0);
    await openPlanner();
    await act(async () => socket.message(lanes));
    expect(markColor()).toBe('#55cfe7');
    const saved = receipt;
    receipt = undefined;
    const begin = mockStore.beginThreadDispatch.bind(mockStore);
    let release = () => {};
    const gate = overlap ? new Promise<void>(resolve => { release = resolve; }) : Promise.resolve();
    const claim = jest.spyOn(mockStore, 'beginThreadDispatch')
      .mockImplementationOnce(async (...args) => { await gate; return begin(...args); });
    const outcome = () => ({
      failed: !!screen.queryByText('Failed'),
      retry: !!screen.queryByLabelText(/Retry message/), unresolved: !!screen.queryByText('Delivery unresolved'),
    });
    const observed = [];
    fireEvent.changeText(input(), 'One planner submission');
    fireEvent.press(sendButton());
    await waitFor(() => expect(claim).toHaveBeenCalledTimes(1));
    moved(2, 'chartreuse', 1);
    if (overlap) {
      await tick(15_000);
      expect(markColor()).toBe('#a4e444');
      observed.push(outcome());
      expect(frames(append)).toHaveLength(0);
      await act(async () => { release(); });
    }
    await waitFor(() => expect(frames(append)).toHaveLength(1));
    await tick(850);
    observed.push(outcome());
    const request_id = frames(append)[0].request_id;
    const optimistic = rows().find(row => row.text === 'One planner submission');
    expect(optimistic).toBeDefined();
    await act(async () => socket.message({ ...saved, request_id }));
    expect(screen.getByTestId('working-indicator-timer')).toBeTruthy();
    const echo = entry(4, 'One planner submission', request_id as string);
    timeline = asPage([echo, ...timeline.entries]);
    page = () => ({ pending: [{ request_id, thread_id, dispatch_id: 'route', state: 'saved' }], next_key: null });
    await tick(15_000);
    const canonical = rows().filter(row => row.text === echo.text);
    expect(markColor()).toBe('#a4e444');
    lookup = { state: 'answered', dispatch_id: 'route' };
    page = () => ({ pending: [], next_key: null });
    await tick(15_000);
    expect(screen.queryByTestId('working-indicator-timer')).toBeNull();
    expect(frames(append)).toHaveLength(1);
    expect(frames(legacy)).toHaveLength(0);
    expect(frames('send')).toHaveLength(0);
    expect(canonical).toHaveLength(1);
    expect({ observed, canonicalId: canonical[0].id }).toEqual({
      observed: observed.map(() => ({ failed: false, retry: false, unresolved: false })),
      canonicalId: optimistic!.id,
    });
  });
});

test('status and exact supplemental reads are correlated on the existing socket without write authority', async () => {
  const type = 'thread_ledger.thread.status';
  const request = { type, thread_id };
  expect(await stream.readThreadLedger(request, 'status-fixture')).toMatchObject({
    type: type + '.ok', request_id: 'status-fixture', thread_id,
  });
  expect(frames(type).at(-1)).toEqual({ ...request, request_id: 'status-fixture' });
  for (const invalid of [
    { ...request, before: 0 }, { ...request, decisions: 'yes' }, { ...request, thread_id: '' },
    { type: 'thread_ledger.timeline', thread: thread_id, full: true, limit: 1, anchor_key: ['time', 'id', 'kind', 'stream'], before: 'bad' },
    { type: 'thread_ledger.timeline', thread: thread_id, full: false, include_milestones: true },
    { type: 'prompt.list', open: false }, { type: 'prompt.status', question_id: '' },
    { type: 'prompt.status', question_id: 'q', answer: true }, { type: 'thread_ledger.thread.update', thread_id },
  ]) await expect(stream.readThreadLedger(invalid, 'refuse-' + JSON.stringify(invalid))).rejects.toThrow();
  expect(frames(type)).toHaveLength(1);
  expect(frames('thread_ledger.thread.update')).toHaveLength(0);
  expect(frames('prompt.status')).toHaveLength(0);
  expect(frames('prompt.list').filter(row => String(row.request_id).startsWith('refuse-'))).toHaveLength(0);
});

describe('retained opening voice handoff', () => {
  const enabled = {...wire.list, start_protocol:'composite_v2', media_protocol:'thread_media_v1'};
  async function recordOpening() {
    mockRealVoice = true;
    list = enabled;
    const { voiceDelivery, voiceRecorder, setVoiceLifecycle } = voiceServices();
    setVoiceLifecycle({foreground:true, unlocked:true});
    const origin = assistantVoiceOrigin();
    socket.message({ type:'snapshot', sessions:[origin], events:[] });
    await voiceDelivery.initialize();
    const service = await stream.bindThreadOpening(true, true);
    await service.setSource(thread_id);
    const recording = await voiceRecorder.start(origin.stream_id, {
      originGeneration: origin.session_generation, originLabel: 'Opening', textPrefix:'', images:[], opening:{linkedFrom:thread_id},
    });
    await voiceRecorder.send();
    return {service, voiceDelivery, recording};
  }
  test('a lost acknowledgement leaves one durable opening, then restart looks up exactly that request', async () => {
    const {service, voiceDelivery, recording} = await recordOpening();
    await waitFor(() => expect(frames(start)).toHaveLength(1));
    const request_id = 'thread-voice-' + recording;
    const input = {request_id, input:'Voice note', voice:{duration_s:2.5}, linked_from:thread_id};
    expect(frames(start)).toEqual([{type:start,...input}]);
    expect((await service.load()).pending).toEqual({...input,state:'sending'});
    expect(voiceDelivery.snapshot().takes).toEqual([]);
    expect(frames('send')).toEqual([]);
    socket.message({type:start + '.ok', request_id, original_request_id:'another-intent', thread_id, dispatch_id:'stale', state:'saved'});
    await voiceDelivery.drain();
    expect((await service.load()).pending).toEqual({...input,state:'sending'});
    unsubscribe();
    stream.setPentacleAuthToken(null);
    installStore(storage.io);
    connect();
    const reopened = await stream.bindThreadOpening(true,true);
    expect((await reopened.load()).pending).toEqual({...input,state:'sending'});
    expect((await reopened.check(request_id)).threadId).toBe(thread_id);
    expect(frames(startStatus)).toMatchObject([{original_request_id: request_id}]);
    expect(frames(start)).toEqual([]);
    expect(frames('transcribe_blob')).toEqual([]);
  });
  test.each([true, false])('a crash between admission and cleanup only hands off to an identical saved intent (match %s)', async match => {
    holdVoiceTranscript = true;
    const {service, voiceDelivery, recording} = await recordOpening();
    await waitFor(() => expect(frames('transcribe_blob')).toHaveLength(1));
    const request_id = 'thread-voice-' + recording;
    const admitted = {request_id, input:'Voice note', voice:{duration_s:2.5}, ...(match ? {linked_from:thread_id} : {}), state:'sending' as const};
    await mockStore.changeOpening(mockStore.scopeHash()!, () => ({draft:'Newer text',pending:admitted}));
    socket.message({type:'transcribe_blob.ok', request_id:frames('transcribe_blob')[0].request_id, text:'Voice note', duration_s:2.5});
    await voiceDelivery.drain();
    expect(voiceDelivery.snapshot().takes).toMatchObject(match ? [] : [{recordingId:recording,status:'failed'}]);
    expect(await service.load()).toMatchObject({draft:'Newer text', pending:admitted});
    expect([...frames(start), ...frames('send')]).toEqual([]);
  });
  test.each(['draft', 'media', 'link'])('a later %s change keeps the take without any send', async field => {
    holdVoiceTranscript = true;
    const {service, voiceDelivery, recording} = await recordOpening();
    await waitFor(() => expect(frames('transcribe_blob')).toHaveLength(1));
    if (field === 'draft') await service.edit('Newer text');
    if (field === 'link') await service.setSource();
    if (field === 'media') list = {...enabled, media_protocol:undefined};
    socket.message({ type:'transcribe_blob.ok', request_id: frames('transcribe_blob')[0].request_id, text:'Voice note', duration_s:2.5 });
    await waitFor(() => expect(voiceDelivery.snapshot().takes[0]).toMatchObject({recordingId:recording,status:'failed'}));
    const saved = await service.load();
    expect(saved.pending).toBeUndefined();
    expect(saved.draft).toBe(field === 'draft' ? 'Newer text' : '');
    expect(saved.linked_from).toBe(field === 'link' ? undefined : thread_id);
    expect([...frames(start), ...frames(append), ...frames('send')]).toEqual([]);
  });
});

describe('Independent phone list QA', () => {
  const browse = 'thread_ledger.thread.list';
  const secret = 'QA prior authorized progress';
  const setup = async () => {
    list = { ...wire.list, view: 'open_attention', threads: [{ ...wire.list.threads[0], waiting: true, status_preview: secret }] };
    render(<ThreadsScreen />);
    expect(await screen.findByText(secret)).toBeTruthy();
    expect(screen.getByText('Needs you · 1')).toBeTruthy();
    expect(frames(browse)).toHaveLength(1);
    fireEvent.press(screen.getByLabelText('Open Existing'));
    await waitFor(() => expect(composer().props.editable).toBe(true));
  };
  test('QA ordinary refresh keeps confirmed attention and preview on Back', async () => {
    await setup();
    holdBrowse = true;
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
    expect(frames(browse)).toHaveLength(2);
    await back();
    expect({ preview: !!screen.queryByText(secret), count: !!screen.queryByText('Needs you · 1') }).toEqual({ preview: true, count: true });
  });
  test('QA attention becomes unknown after sixty seconds without a successful refresh and recovers on fresh browse', async () => {
    await setup();
    // Keep the authenticated socket live while only the browse RPC fails.
    const heartbeat = setInterval(() => socket.message({ type: 'pong' }), 1000);
    try {
      const confirmed = list;
      list = { type: 'thread_ledger.thread.list.error', error_code: 'internal_error' };
      await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
      const refreshAt = socket.sentAt.get(frames(browse).at(-1)!)!;
      await back();
      await act(async () => { await jest.advanceTimersByTimeAsync(60_000 - (Date.now() - refreshAt) - 1); });
      expect(screen.getByText('Needs you · 1')).toBeTruthy();
      expect(screen.getByText(secret)).toBeTruthy();
      await act(async () => { await jest.advanceTimersByTimeAsync(1); });
      expect(screen.queryByText('Needs you · 1')).toBeNull();
      expect(screen.queryByText('Attention unavailable')).toBeNull();
      expect(screen.getByLabelText('Open Existing')).toBeTruthy();
      expect(screen.getByText(secret)).toBeTruthy();
      list = confirmed;
      fireEvent.press(screen.getByLabelText('Open Existing'));
      await waitFor(() => expect(composer().props.editable).toBe(true));
      await act(async () => { await jest.advanceTimersByTimeAsync(15000); });
      await back();
      expect(screen.getByText('Needs you · 1')).toBeTruthy();
    } finally { clearInterval(heartbeat); }
  });
  test('QA denied selected read never restores previously authorized list facts on Back even while browse is pending', async () => {
    await setup();
    holdBrowse = true;
    show = { type: 'thread_ledger.thread.show.error', error_code: 'thread_not_found' };
    await act(async () => { await jest.advanceTimersByTimeAsync(15000); });
    expect(screen.getByText('Thread unavailable')).toBeTruthy();
    expect(screen.queryByText('Existing')).toBeNull();
    await back();
    expect({ row: !!screen.queryByLabelText('Open Existing'), preview: !!screen.queryByText(secret), count: !!screen.queryByText('Needs you · 1') }).toEqual({ row: false, preview: false, count: false });
    const late = frames(browse).at(-1)!;
    await act(async () => socket.message({ ...list, request_id: late.request_id }));
    expect(screen.queryByLabelText('Open Existing')).toBeNull();
    expect(screen.queryByText(secret)).toBeNull();
    expect(screen.queryByText('Needs you · 1')).toBeNull();
  });
  test('QA a refused detail response arriving after Back still retires the list row', async () => {
    await setup();
    holdBrowse = true;
    show = undefined;
    await act(async () => { await jest.advanceTimersByTimeAsync(15000); });
    const heldShow = frames('thread_ledger.thread.show').at(-1)!;
    await back();
    expect(screen.getByText(secret)).toBeTruthy();
    await act(async () => socket.message({ type: 'thread_ledger.thread.show.error', request_id: heldShow.request_id, error_code: 'thread_not_found' }));
    expect(screen.queryByLabelText('Open Existing')).toBeNull();
    expect(screen.queryByText(secret)).toBeNull();
    expect(screen.queryByText('Needs you · 1')).toBeNull();
  });
  test('QA a newer browse removes an absent row and an older response cannot bring it back', async () => {
    await setup();
    const confirmed = list;
    holdBrowse = true;
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
    const older = frames(browse).at(-1)!;
    holdBrowse = false;
    list = { ...confirmed, threads: [] };
    await act(async () => { await jest.advanceTimersByTimeAsync(15000); });
    await back();
    expect(screen.queryByLabelText('Open Existing')).toBeNull();
    expect(screen.queryByText(secret)).toBeNull();
    expect(screen.queryByText('Needs you · 1')).toBeNull();
    await act(async () => socket.message({ ...confirmed, request_id: older.request_id }));
    expect(screen.queryByLabelText('Open Existing')).toBeNull();
    expect(screen.queryByText(secret)).toBeNull();
  });
  test('QA a failed periodic browse denies the old list on Back', async () => {
    await setup();
    const confirmed = list;
    list = { type: 'thread_ledger.thread.list.error', error_code: 'thread_ledger_unauthorized' };
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
    expect(frames(browse)).toHaveLength(2);
    await back();
    expect({ row: !!screen.queryByLabelText('Open Existing'), preview: !!screen.queryByText(secret), count: !!screen.queryByText('Needs you · 1') }).toEqual({ row: false, preview: false, count: false });
    // The settled refusal outlives the selection; only another list read can end it.
    expect(screen.getByText('Threads unavailable')).toBeTruthy();
    expect(screen.queryByLabelText('Loading threads')).toBeNull();
    expect(screen.queryByText('No threads yet')).toBeNull();
    list = confirmed;
    mockFocused = false; screen.rerender(<ThreadsScreen />);
    mockFocused = true; screen.rerender(<ThreadsScreen />);
    expect(await screen.findByText(secret)).toBeTruthy();
    expect(screen.queryByText('Threads unavailable')).toBeNull();
  });
});

describe('Status when the connection is renewed', () => {
  const read = 'thread_ledger.thread.status';
  const saved = require('./fixtures/thread-status/status-current.json');
  const say = (text: string) => ({ ...saved, current: { ...saved.current, objective: { ...saved.current.objective, text } } });
  let answer: Record<string, any> | undefined;
  const reply = (frame: Record<string, any>) => answer && { ...answer, thread_id, request_id: frame.request_id,
    ...(answer.events && frame.decisions && { events: answer.events.filter((row: any) => row.kind === 'decision'), next_before: null }) };
  beforeEach(() => { answer = say('Objective before'); statusReply = reply; });
  const chip = () => screen.getByTestId('thread-status-chip');
  const sheet = () => screen.getByTestId('thread-status-scroll');
  const words = () => within(sheet()).queryAllByText(/\S/).flatMap(node => [node.props.children].flat().filter(part => typeof part === 'string'));
  const settle = () => act(async () => { await jest.advanceTimersByTimeAsync(0); });
  const drop = () => act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
  const renew = async () => { await act(async () => welcome()); await settle(); };
  const isOpen = () => chip().props.accessibilityState.expanded;
  async function openStatus() {
    fireEvent.press(chip());
    await screen.findByText('Objective before');
    await settle();
  }
  const answerNow = async (value: Record<string, any>) => {
    answer = value;
    await act(async () => { for (const frame of frames(read)) socket.message(reply(frame)); });
    await settle();
  };

  test('it stays open with its content, its filter and its place, and reads that filter again', async () => {
    await open();
    await openStatus();
    fireEvent.press(screen.getByLabelText('Decisions'));
    await settle();
    fireEvent.scroll(sheet(), { nativeEvent: { contentOffset: { x: 0, y: 240 } } });
    const [mounted, before] = [sheet(), words()];
    const same = () => {
      expect(isOpen()).toBe(true);
      expect(screen.getByLabelText('Decisions').props.accessibilityState.selected).toBe(true);
      expect(sheet()).toBe(mounted);
      expect(words()).toEqual(before);
      expect(screen.queryByLabelText(/^Loading (status|events|thread activity)$/)).toBeNull();
    };
    same();
    await drop();
    same();
    answer = undefined;
    await renew();
    expect(frames(read).map(frame => frame.decisions)).toEqual([true]);
    same();
    await answerNow(say('Objective after'));
    expect(isOpen()).toBe(true);
    expect(sheet()).toBe(mounted);
    expect(words()).toEqual(before.map(text => text === 'Objective before' ? 'Objective after' : text));
  });

  test('a new read that fails keeps the content and says so, and Retry replaces it', async () => {
    await open();
    await openStatus();
    const before = words();
    await drop();
    answer = { type: read + '.error', error_code: 'internal_error' };
    await renew();
    expect(isOpen()).toBe(true);
    expect(words()).toEqual(before);
    expect(screen.getByText('Status unavailable')).toBeTruthy();
    answer = say('Objective after');
    fireEvent.press(screen.getByLabelText('Retry status'));
    await settle();
    expect(screen.getByText('Objective after')).toBeTruthy();
    expect(screen.queryByText('Status unavailable')).toBeNull();
  });

  test('a new read that is refused takes the content away with the thread', async () => {
    await open();
    await openStatus();
    await drop();
    answer = { type: read + '.error', error_code: 'thread_ledger_unauthorized' };
    await renew();
    expect(screen.getByText('Thread unavailable')).toBeTruthy();
    expect(screen.queryByText('Objective before', { includeHiddenElements: true })).toBeNull();
  });

  test('a source that was being opened is given up, and Status is there at its place', async () => {
    timelineReply = frame => frame.anchor_key ? undefined : timeline;
    await open();
    await openStatus();
    const before = words();
    fireEvent.press(screen.getByLabelText('Objective source'));
    expect(screen.getByTestId('thread-status-source-reader')).toBeTruthy();
    const [asked, old] = [frames('thread_ledger.timeline').find(frame => frame.anchor_key)!, socket];
    await drop();
    expect(screen.queryByTestId('thread-status-source-reader')).toBeNull();
    expect(words()).toEqual(before);
    await renew();
    await act(async () => { for (const peer of [old, socket]) peer.message({ ...wire.timeline, thread_id, request_id: asked.request_id }); });
    expect(isOpen()).toBe(true);
    expect(screen.queryByTestId('thread-status-source-reader')).toBeNull();
    expect(words()).toEqual(before);
  });

  test('another account closes it, also with the same thread open there', async () => {
    await open();
    await openStatus();
    answer = say('Objective of the other account');
    await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002')); });
    expect(screen.queryByText('Objective before', { includeHiddenElements: true })).toBeNull();
    await renew();
    expect(screen.getByText('Objective of the other account', { includeHiddenElements: true })).toBeTruthy();
    expect(isOpen()).toBe(false);
    expect(screen.queryByText('Objective before', { includeHiddenElements: true })).toBeNull();
  });

  test('a thread that is refused closes it and takes its content away', async () => {
    await open();
    await openStatus();
    await drop();
    show = { type: 'thread_ledger.thread.show.error', error_code: 'thread_not_found' };
    await renew();
    expect(screen.getByText('Thread unavailable')).toBeTruthy();
    expect(screen.queryByText('Objective before', { includeHiddenElements: true })).toBeNull();
  });

  test('once closed it stays closed, for another thread, for the first one again and after a renewed connection', async () => {
    const [first, second] = wire.list.threads.map((row: any) => ({ ...row, canonical_thread_id: row.thread_id, merged_into: null }));
    list = { ...wire.list, threads: [first, second] };
    render(<ThreadsScreen />);
    fireEvent.press(await screen.findByLabelText('Open Existing'));
    await screen.findByTestId('thread-status-chip');
    await settle();
    await openStatus();
    fireEvent.press(screen.getByLabelText('Back to conversation'));
    await back();
    show = { ...capable, ...second, state: 'open' };
    fireEvent.press(screen.getByLabelText('Open Prior'));
    await settle();
    expect(isOpen()).toBe(false);
    await back();
    show = capable;
    fireEvent.press(screen.getByLabelText('Open Existing'));
    await settle();
    await drop();
    await renew();
    expect(isOpen()).toBe(false);
  });
});

test('QA same-account list reconnect retains the lane, the order and scroll', async () => {
  const row = { ...wire.list.threads[0], waiting: true, status_preview: 'Persisted preview', filing: { home_lane: null, color_key: 'gray' } };
  list = { ...wire.list, view: 'open_attention', threads: [row] };
  render(<ThreadsScreen />);
  expect(await screen.findByLabelText('Open Existing')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Order: Newest first'));
  fireEvent.press(screen.getByLabelText('Lane: All lanes'));
  fireEvent.press(screen.getByTestId('thread-lane-choice-none'));
  expect(screen.getByLabelText('Open Existing')).toBeTruthy();
  const mounted = screen.getByTestId('thread-list-scroll');
  fireEvent.scroll(mounted, { nativeEvent: { contentOffset: { x: 0, y: 64 } } });
  await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
  await act(async () => welcome());
  await screen.findByText('Persisted preview');
  expect(screen.getByLabelText('Order: Oldest first')).toBeTruthy();
  expect(screen.getByLabelText('Lane: No lane')).toBeTruthy();
  // Reconnect leaves the current list in place. Back mounts a new one at the saved offset.
  expect(screen.getByTestId('thread-list-scroll')).toBe(mounted);
  expect(mounted.props.contentOffset.y).toBe(0);
  fireEvent.press(screen.getByLabelText('Open Existing'));
  await screen.findByTestId('composer-input');
  await back();
  expect((await screen.findByTestId('thread-list-scroll')).props.contentOffset).toEqual({ x: 0, y: 64 });
});

test('QA current replacement account does not display prior account list facts', async () => {
  list = { ...wire.list, view: 'open_attention', threads: [{ ...wire.list.threads[0], waiting: true, status_preview: 'Old account progress' }] };
  render(<ThreadsScreen />);
  expect(await screen.findByText('Old account progress')).toBeTruthy();
  expect(screen.getByText('Needs you · 1')).toBeTruthy();
  list = { ...wire.list, view: 'open_attention', threads: [] };
  await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002')); });
  await act(async () => welcome());
  await waitFor(() => expect(frames('thread_ledger.thread.list')).toHaveLength(1));
  expect({ row: !!screen.queryByLabelText('Open Existing'), preview: !!screen.queryByText('Old account progress'), count: !!screen.queryByText('Needs you · 1') }).toEqual({ row: false, preview: false, count: false });
});

describe('reopening a thread started on this phone', () => {
  const first = { stream_id: 'hostc:first', generation: 'one' };
  const next = { stream_id: 'hostc:next', generation: 'two' };
  const reader = () => screen.UNSAFE_getByType(require('../src/components/threads/ThreadFixtureBrowser').ThreadFixtureBrowser).props.reader;
  const announce = (chat: typeof first) => act(async () => {
    const session = {
      stream_id: chat.stream_id, session_generation: chat.generation, host: 'hostc', provider: 'codex',
      session_name: chat.stream_id.split(':')[1], title: 'Existing', bootstrap_state: 'ready', online: true,
    };
    socket.message({ type: 'snapshot', capabilities: { expected_chat_v1: true }, sessions: [session], events: [{
      ...session, session_id: chat.stream_id, daemon_seq: 1, kind: 'ASSIST', timestamp: '2030-01-01T10:00:00Z', text: 'Ready',
    }] });
  });
  const closeThread = async () => {
    show = finished('closed');
    await refresh();
    await screen.findByLabelText('New thread');
  };
  const openAgain = async () => {
    fireEvent.press(await screen.findByLabelText('Open Existing'));
    await act(async () => jest.advanceTimersByTimeAsync(300));
  };
  beforeEach(async () => {
    mockJourney = true;
    storage.io.now = () => Date.now();
    list = { ...wire.list, chat_spawn: true };
    render(<ThreadsScreen />);
    await pickAgent();
    show = ledBy(first, { chat: first });
    await act(async () => socket.message({ type: spawn + '.ok', request_id: frames(spawn)[0].request_id, thread_id, chat: first }));
    await announce(first);
    await waitFor(() => expect(composer().props.editable).toBe(true));
  });

  test.each([
    ['woken agent', { ...first, generation: 'two' }],
    ['new agent', next],
  ] as const)('renews the receipt for a %s without a resume proof', async (_, chat) => {
    await closeThread();
    show = ledBy(chat, { chat });
    await announce(chat);
    await openAgain();
    expect(reader().launch.chat).toEqual(chat);
    fireEvent.changeText(composer(), 'After reopening');
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await waitFor(() => expect(frames('send')).toMatchObject([{
      session_name: chat.stream_id.split(':')[1], text: 'After reopening', expected_chat: { thread_id, generation: chat.generation },
    }]));
    expect([...frames(append), ...frames(legacy)]).toEqual([]);
  });

  describe('a video in the agent’s own chat', () => {
    const uri = 'file:///cache/recording-example.mp4', source = 'file:///picker/camera.mov', words = 'typed meanwhile';
    const video = { uri, mimeType: 'video/mp4', fileName: 'recording.mp4', bytes: 123, width: 1080, height: 1920 };
    let ready!: () => void, spies: jest.SpyInstance[], alert: jest.SpyInstance, picker: jest.Mock;
    const session = (chat: typeof first) => ({ stream_id: chat.stream_id, session_generation: chat.generation, host: 'hostc', provider: 'codex',
      session_name: chat.stream_id.split(':')[1], title: 'Existing', bootstrap_state: 'ready', online: true });
    const videos = (...chats: typeof first[]) => act(async () => {
      socket.message({ type: 'snapshot', capabilities: { expected_chat_v1: true, operator_videos_v1: true }, sessions: chats.map(session), events: [] });
    });
    const sendButton = () => screen.getByTestId('composer-send-button');
    const chip = () => !!screen.queryByTestId('composer-attachment-remove-0');
    const reconnect = async () => {
      await act(async () => { await jest.advanceTimersByTimeAsync(5000); welcome(); });
      await videos(first);
      await act(async () => { await jest.advanceTimersByTimeAsync(2000); });
      await waitFor(() => expect(screen.getByTestId('composer-input')).toBeTruthy());
    };
    const choose = async (from: string) => {
      fireEvent.press(screen.getByTestId('composer-plus-button'));
      fireEvent.press(await screen.findByTestId(from.startsWith('camera') ? 'composer-camera-button' : 'composer-photo-button'));
      await waitFor(() => expect(picker).toHaveBeenCalled());
      fireEvent.changeText(composer(), words);
      await act(async () => { await jest.advanceTimersByTimeAsync(50); });
    };
    const finish = () => act(async () => { ready(); await jest.advanceTimersByTimeAsync(300); });
    beforeEach(async () => {
      const wait = new Promise<void>(resolve => { ready = resolve; });
      const capture = require('../src/services/imageCapture');
      picker = jest.fn(async (offer: unknown) => { await wait; return offer ? { ...video, video: { uri, file: { name: 'recording.mp4', bytes: 123, durationMs: 12300 }, offer } } : null; });
      storage.files.set(uri, 'x'.repeat(123));
      alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      spies = [alert, jest.spyOn(capture, 'captureImageFromCamera').mockImplementation(offer => picker(offer)),
        jest.spyOn(capture, 'pickImagesFromLibrary').mockImplementation(async (_: unknown, offer: unknown) => { const one = await picker(offer); return one ? [one] : []; })];
      await videos(first);
    });
    afterEach(() => { ready(); for (const spy of spies) spy.mockRestore(); });
    const saved = () => mockStore.snapshot().entries.filter((e: { kind: string }) => e.kind === 'video');

    test.each(['camera', 'library'])('is offered, held while it is made ready, and goes to the thread with its words (%s)', async from => {
      await choose(from);
      expect(picker).toHaveBeenCalledWith(expect.objectContaining({ target: expect.objectContaining({ kind: 'agent', id: first.stream_id, generation: 'one', thread: thread_id }) }));
      expect(sendButton().props.accessibilityState?.disabled).toBe(true);
      fireEvent.press(sendButton());
      await finish();
      expect(chip()).toBe(true);
      expect(frames('send')).toEqual([]);
      fireEvent.press(sendButton());
      await waitFor(() => expect(saved()).toEqual([expect.objectContaining({ caption: words, target: expect.objectContaining({ id: first.stream_id, thread: thread_id }) })]));
      expect(chip()).toBe(false);
      expect(composer().props.value).toBe('');
      expect(frames('send').filter((f: { attachments?: unknown }) => !f.attachments)).toEqual([]);
    });

    test.each(['camera', 'library', 'camera, tapped while away'])('stays with its words when the connection goes while it is made ready (%s)', async from => {
      await choose(from);
      await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(10); });
      fireEvent.press(sendButton());
      expect(saved()).toEqual([]);
      await finish();
      if (from.endsWith('away')) {
        // Ready by then: one tap takes both into one waiting message.
        fireEvent.press(sendButton());
        await waitFor(() => expect(saved()).toEqual([expect.objectContaining({ caption: words, target: expect.objectContaining({ thread: thread_id }) })]));
        await reconnect();
        expect({ chip: chip(), words: composer().props.value, texts: frames('send').filter((f: { attachments?: unknown }) => !f.attachments) }).toEqual({ chip: false, words: '', texts: [] });
        return;
      }
      await reconnect();
      expect({ chip: chip(), words: composer().props.value, sent: frames('send').length, saved: saved().length, alerts: alert.mock.calls }).toEqual({ chip: true, words, sent: 0, saved: 0, alerts: [] });
      await waitFor(() => expect(sendButton().props.accessibilityState?.disabled).toBe(false));
      fireEvent.press(sendButton());
      await waitFor(() => expect(saved()).toEqual([expect.objectContaining({ caption: words })]));
    });

    test.each(['camera', 'library'])('another agent gets it only after the known words, by a tap on Retry (%s)', async from => {
      await choose(from);
      show = ledBy(next, { chat: next });
      await videos(first, next);
      await finish();
      // Nothing is thrown away. Without Photos this can be the only copy.
      expect({ chip: chip(), words: composer().props.value, alerts: alert.mock.calls }).toEqual({ chip: true, words, alerts: [] });
      fireEvent.press(sendButton());
      await waitFor(() => expect(screen.getByText('The thread’s agent changed.')).toBeTruthy());
      expect(saved()).toEqual([expect.objectContaining({ caption: words, error: 'chat_agent_changed', target: expect.objectContaining({ id: first.stream_id, thread: thread_id }) })]);
      expect([...frames('chat_video.begin'), ...frames('send')]).toEqual([]);
      fireEvent.press(screen.getByLabelText('Retry sending'));
      await waitFor(() => expect(frames('chat_video.limits').at(-1)).toMatchObject({ recipient: { kind: 'agent', id: next.stream_id, generation: next.generation } }));
      expect(saved()).toEqual([expect.objectContaining({ caption: words, target: expect.objectContaining({ id: next.stream_id, thread: thread_id }) })]);
    });

    test('stays listed with its Retry while the thread takes no new videos', async () => {
      await choose('camera');
      await finish();
      show = ledBy(next, { chat: next });
      await videos(first, next);
      fireEvent.press(sendButton());
      await waitFor(() => expect(screen.getByText('The thread’s agent changed.')).toBeTruthy());
      // The change is still being confirmed: the thread has the composer, and its record offers no media.
      show = ledBy(next, { replacement: { operation_id: 'op', state: 'confirming' }, media_protocol: undefined });
      await act(async () => jest.advanceTimersByTimeAsync(15_500));
      await waitFor(() => expect(screen.getByTestId('composer-input')).toBeTruthy());
      expect(screen.getByText('The thread’s agent changed.')).toBeTruthy();
      expect(screen.getByLabelText('Retry sending')).toBeTruthy();
      expect(saved()).toHaveLength(1);
    });

    test.each(['saved', 'same', 'agent changes', 'chat returns', 'new chat'])('a video for the thread survives a refusal and a restart (%s)', async mode => {
      const pieces = jest.spyOn(require('../src/services/documentSend'), 'readPieceBase64').mockImplementation(mockPhotoBytes);
      spies.push(pieces);
      const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
      await choose('camera'); await finish();
      // The thread takes the composer while its agent's change is confirmed.
      show = ledBy(first, { replacement: { operation_id: 'op', state: 'confirming' }, media_protocol: 'thread_media_v1', operator_video_target: 'old' });
      await pass(15500);
      const changed = mode === 'agent changes' || mode === 'new chat', chat = mode === 'chat returns' || mode === 'new chat';
      const who = changed ? next : first;
      let calls = 0;
      appendReply = () => {
        calls++;
        if (calls > 1 || mode === 'saved') return { type: append + '.ok', thread_id, state: 'saved', dispatch_id: 'route' };
        show = ledBy(who, { ...(chat && { chat: who }), media_protocol: 'thread_media_v1', operator_video_target: changed ? 'new' : 'old' });
        return conflict;
      };
      fireEvent.press(sendButton()); await pass(3000);
      expect(frames(append)).toMatchObject([{ input: words, operator_video_target: 'old', attachments: [{ upload_id: movie.upload_id }] }]);
      expect(saved()).toHaveLength(mode === 'saved' ? 0 : 1);
      await cleanupAsync(); unsubscribe(); stream.setPentacleAuthToken(null);
      installStore(storage.io); connect(); await videos(first, next);
      render(<ThreadsScreen initialThreadId={thread_id} />);
      await pass(1500);
      await waitFor(() => expect(composer().props.editable).toBe(true));
      if (mode === 'saved') {
        expect(screen.queryByLabelText('Retry sending')).toBeNull();
        expect(mockStore.snapshot().threadIntents).toEqual([expect.objectContaining({ state: expect.stringMatching(/saved|answered/) })]);
        return;
      }
      expect(!!screen.queryByText('The thread’s agent changed.')).toBe(changed);
      const at = { append: frames(append).length, send: frames('send').length };
      fireEvent.press(screen.getByLabelText('Retry sending')); await pass(3000);
      expect({ append: frames(append).length - at.append, send: frames('send').length - at.send }).toEqual(chat ? { append: 0, send: 1 } : { append: 1, send: 0 });
    });
    describe('a video the thread takes', () => {
      const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
      beforeEach(async () => {
        spies.push(jest.spyOn(require('../src/services/documentSend'), 'readPieceBase64').mockImplementation(mockPhotoBytes));
        await choose('camera'); await finish();
        show = ledBy(first, { replacement: { operation_id: 'op', state: 'confirming' }, media_protocol: 'thread_media_v1', operator_video_target: 'old' });
        await pass(15500);
      });

      test.each(['answered', 'lost', 'lost, history only', 'lost, pending only', 'lost, no history'])('stands once after a restart (%s)', async mode => {
        appendReply = () => mode === 'answered' ? { type: append + '.ok', thread_id, state: 'saved', dispatch_id: 'route' } : undefined;
        fireEvent.press(sendButton()); await pass(3000);
        expect(frames(append)).toHaveLength(1);
        const { request_id } = frames(append)[0];
        if (mode !== 'answered') await pass(31000);
        await cleanupAsync(); unsubscribe(); stream.setPentacleAuthToken(null);
        const kept = mode !== 'lost, pending only' && mode !== 'lost, no history', open = mode !== 'lost, history only' && mode !== 'lost, no history';
        const echo = { ...wire.timeline.entries[1], subject_id: request_id, request_id, opening_words: words, text: words, attachments: [movie] };
        lookup = mode === 'lost, no history' ? { state: 'unknown' } : { state: open ? 'saved' : 'answered', dispatch_id: 'route' };
        show = ledBy(first, { pending_protocol: 'composite_v2', media_protocol: 'thread_media_v1', operator_video_target: 'old' });
        timeline = { ...wire.timeline, entries: kept ? [echo] : [], next_key: kept ? [echo.happened_at, echo.subject_id, echo.subject_kind, echo.subject_stream] : null };
        page = () => ({ pending: open ? [{ request_id, thread_id, state: 'saved', dispatch_id: 'route' }] : [], next_key: null });
        installStore(storage.io); connect(); await videos(first, next);
        render(<ThreadsScreen initialThreadId={thread_id} />);
        await pass(2500);
        await waitFor(() => expect(composer().props.editable).toBe(true));
        const lost = mode === 'lost, no history';
        for (const later of [0, 16000]) {
          await pass(later);
          expect({ copies: screen.queryAllByText(words).length, sent: screen.queryAllByTestId('user-send-sent').length, retry: !!screen.queryByLabelText('Retry sending'), waiting: saved().length })
            .toEqual({ copies: 1, sent: lost ? 0 : 1, retry: lost, waiting: lost ? 1 : 0 });
        }
        expect(frames(append)).toHaveLength(0);
      });

      test.each(['this', 'another'])('is settled only by a history page of its own thread (%s)', async owner => {
        appendReply = () => undefined;
        lookup = { state: 'unknown' };
        fireEvent.press(sendButton()); await pass(3000);
        const { request_id } = frames(append)[0];
        await pass(31000);
        expect(saved()).toHaveLength(1);
        const echo = { ...wire.timeline.entries[1], subject_id: request_id, request_id, opening_words: words, text: words, attachments: [movie] };
        timeline = { ...wire.timeline, thread_id: owner === 'this' ? thread_id : 'thr-' + 'e'.repeat(32), entries: [echo],
          next_key: [echo.happened_at, echo.subject_id, echo.subject_kind, echo.subject_stream] };
        const reads = historyFrames().length;
        await cleanupAsync(); render(<ThreadsScreen initialThreadId={thread_id} />);
        await pass(2500);
        expect(historyFrames().length).toBeGreaterThan(reads);
        expect(saved()).toHaveLength(owner === 'this' ? 0 : 1);
      });

      test.each(['before', 'after'])('can be cancelled during the last read %s the claim', async mode => {
        let held: { request_id?: unknown } | undefined;
        showReply = frame => {
          const row = saved()[0] as import('../src/services/outboxStore').OutboxVideo | undefined;
          if (held || !row?.video || (mode === 'after') !== (row.attempt?.state === 'sent')) return show;
          held = frame; return undefined;
        };
        fireEvent.press(sendButton()); await pass(1800);
        expect(held).toBeDefined();
        fireEvent.press(screen.getByLabelText('Cancel and delete'));
        await act(async () => socket.message({ ...show, request_id: held!.request_id }));
        await pass(1200);
        expect(frames(append)).toHaveLength(0);
        expect(saved()).toHaveLength(0);
      });
    });
    test.each(['ready', 'being made ready'])('shows the same in both composers of the thread (%s)', async state => {
      await choose('camera');
      if (state === 'ready') await finish();
      // A change of agent begins: the thread itself takes the place of the agent's chat. It fails and the agent stays.
      const replacement = { operation_id: 'op', state: 'confirming' };
      show = ledBy(first, { replacement });
      await act(async () => jest.advanceTimersByTimeAsync(15_500));
      await waitFor(() => expect(composer().props.value).toBe(words));
      if (state === 'being made ready') {
        expect(sendButton().props.accessibilityState?.disabled).toBe(true);
        await finish();
      }
      await waitFor(() => expect(chip()).toBe(true));
      fireEvent.press(sendButton());
      await act(async () => jest.advanceTimersByTimeAsync(300));
      expect([...frames(append), ...frames('send'), ...saved()]).toEqual([]);
      expect({ chip: chip(), words: composer().props.value }).toEqual({ chip: true, words });
      show = ledBy(first, { chat: first, replacement: { ...replacement, state: 'failed' } });
      await act(async () => jest.advanceTimersByTimeAsync(15_500));
      await waitFor(() => expect({ chip: chip(), words: composer().props.value }).toEqual({ chip: true, words }));
      fireEvent.press(sendButton());
      await waitFor(() => expect(saved()).toEqual([expect.objectContaining({ caption: words, target: expect.objectContaining({ thread: thread_id }) })]));
    });
  });

  test.each(['phone', 'service'])('keeps an unsent message with its original agent after refusal by the %s', async who => {
    const line = 'Before reopening';
    fireEvent.changeText(composer(), line);
    if (who === 'phone') show = ledBy(next, { chat: next });
    fireEvent.press(screen.getByTestId('composer-send-button'));
    if (who === 'service') {
      await waitFor(() => expect(frames('send')).toMatchObject([{
        session_name: 'first', text: line, expected_chat: { thread_id, generation: first.generation },
      }]));
      const { request_id, optimistic_id } = frames('send')[0];
      await act(async () => socket.message({ type: 'send.error', request_id, optimistic_id, ok: false, error_code: 'thread_chat_stale' }));
    }
    await screen.findByLabelText('Retry sending');
    await closeThread();
    show = ledBy(next, { chat: next });
    await announce(next);
    await openAgain();
    await refresh();
    expect(reader().launch.chat).toEqual(next);
    expect(mockStore.snapshot().entries).toMatchObject([{
      unsent: true, frame: { text: line }, registration: { threadId: thread_id, streamId: first.stream_id, generation: first.generation },
    }]);
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.getByLabelText('Retry sending')).toBeTruthy();
    expect(frames('send')).toHaveLength(who === 'service' ? 1 : 0);
    expect([...frames(append), ...frames(legacy)]).toEqual([]);
  });

  test('stays pending without a chat even with another ready session', async () => {
    await closeThread();
    show = capable;
    await announce(next);
    await openAgain();
    expect(screen.getByLabelText('Opening thread')).toBeTruthy();
    show = { ...capable, chat: next };
    await refresh();
    expect(screen.getByLabelText('Opening thread')).toBeTruthy();
    expect(screen.queryByTestId('composer-input')).toBeNull();
    expect(reader().launch.chat).toEqual(first);
    expect([...frames('send'), ...frames(append), ...frames(legacy)]).toEqual([]);
  });

  test.each(['connection', 'account'])('a late show from the previous %s cannot renew the receipt', async change => {
    holdNextShow = true;
    await refresh();
    expect(heldShowFrame?.thread_id).toBe(thread_id);
    const previous = socket;
    show = capable;
    if (change === 'connection') {
      await act(async () => { socket.close(); await jest.advanceTimersByTimeAsync(5000); });
    } else {
      await act(async () => { stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174002')); });
    }
    await act(async () => welcome());
    await announce(next);
    await act(async () => previous.message({ ...ledBy(next, { chat: next }), request_id: heldShowFrame!.request_id }));
    expect(reader().launch?.chat).toEqual(change === 'connection' ? first : undefined);
  });

  describe('Retry sending', () => {
    const line = 'Before reopening';
    const tick = () => act(async () => { await jest.advanceTimersByTimeAsync(1000); });
    const refuse = async ({ request_id, optimistic_id }: Record<string, unknown>) => {
      await act(async () => socket.message({ type: 'send.error', request_id, optimistic_id, ok: false, error_code: 'thread_chat_stale' }));
    };
    const reopenWithMessage = async (chat: typeof first, outcome: 'phone' | 'service' | 'unanswered') => {
      fireEvent.changeText(composer(), line);
      if (outcome === 'phone') show = ledBy(chat, { chat });
      fireEvent.press(screen.getByTestId('composer-send-button'));
      if (outcome !== 'phone') {
        await waitFor(() => expect(frames('send')).toMatchObject([{
          session_name: 'first', text: line, expected_chat: { thread_id, generation: first.generation },
        }]));
        const [original] = frames('send');
        if (outcome === 'unanswered') {
          // The phone timed out without any delivery evidence from the service.
          await act(async () => stream.markOptimisticFailed(original.optimistic_id as string, 'Delivery unconfirmed'));
        } else {
          await refuse(original);
        }
      }
      await screen.findByLabelText('Retry sending');
      await closeThread();
      show = ledBy(chat, { chat });
      await announce(chat);
      await openAgain();
      await waitFor(() => expect(composer().props.editable).toBe(true));
      expect(reader().launch.chat).toEqual(chat);
      await tick();
      await refresh();
      await tick();
      const writes = () => {
        expect([...frames(append), ...frames(legacy)]).toEqual([]);
        return frames('send').slice(outcome === 'phone' ? 0 : 1);
      };
      expect(writes()).toEqual([]);
      const [saved] = mockStore.snapshot().entries;
      if (saved.kind !== 'text') throw new Error('Expected a saved text');
      expect(saved).toMatchObject({
        frame: { text: line }, registration: { threadId: thread_id, streamId: first.stream_id, generation: first.generation },
      });
      if (outcome === 'unanswered') expect(saved).not.toHaveProperty('unsent', true);
      else expect(saved).toHaveProperty('unsent', true);
      return { saved, writes };
    };
    const confirm = async ({ request_id }: Record<string, unknown>, chat: typeof first) => {
      await act(async () => socket.message({ type: 'send.result', request_id, delivery: 'landed', to_stream_id: chat.stream_id }));
      await tick();
    };

    test.each(['phone', 'service'] as const)('sends once to the new agent only on a tap after refusal by the %s', async who => {
      const { saved, writes } = await reopenWithMessage(next, who);
      expect(screen.getByText(line)).toBeTruthy();
      fireEvent.press(screen.getByLabelText('Retry sending'));
      await tick();
      expect(writes()).toMatchObject([{
        session_name: 'next', text: line, expected_chat: { thread_id, generation: next.generation },
      }]);
      const [retry] = writes();
      expect(retry.optimistic_id).not.toBe(saved.id);
      expect(retry.request_id).not.toBe(saved.frame.request_id);
      await confirm(retry, next);
      expect(mockStore.get(saved.id)).toBeUndefined();
      expect(screen.queryByLabelText('Retry sending')).toBeNull();
      expect(screen.getByText(line)).toBeTruthy();
      await refresh();
      await tick();
      expect(writes()).toEqual([retry]);
      expect(screen.getByText(line)).toBeTruthy();
    });

    test('checks only the original receipt when the service never answered', async () => {
      const { writes } = await reopenWithMessage(next, 'unanswered');
      const { request_id } = frames('send')[0];
      const before = frames('send.receipt.get').length;
      fireEvent.press(screen.getByLabelText('Retry sending'));
      await tick();
      expect(frames('send.receipt.get').slice(before)).toMatchObject([{ request_id, to_stream_id: first.stream_id }]);
      await refresh();
      await tick();
      expect(writes()).toEqual([]);
    });

    test.each(['transcript', 'prior chat'])('a tap in the %s sends at most once to a woken agent', async row => {
      const woken = { ...first, generation: 'two' };
      const { writes } = await reopenWithMessage(woken, 'service');
      expect(screen.getAllByText(line)).toHaveLength(2);
      const buttons = screen.getAllByLabelText('Retry sending');
      expect(buttons).toHaveLength(2);
      const matches = buttons.filter(item => (item.props.testID === 'user-send-retry') === (row === 'transcript'));
      expect(matches).toHaveLength(1);
      fireEvent.press(matches[0]);
      await tick();
      expect(writes().length).toBeLessThanOrEqual(1);
      const [retry] = writes();
      if (retry) {
        const { generation } = retry.expected_chat as { generation: string };
        if (generation === first.generation) await refuse(retry);
        else await confirm(retry, woken);
      }
      await refresh();
      await tick();
      expect(writes().length).toBeLessThanOrEqual(1);
    });
  });
});
