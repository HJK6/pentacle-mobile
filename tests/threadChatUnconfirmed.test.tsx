import React from 'react';
import * as ReactNative from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { authenticate, connect, flush, image, MockWebSocket, origin, originId, retain } from './helpers/outboxTransport';
import { durableQuestion } from './questions/fixtures';

// While a chat thread is shown from an earlier answer, only words can be sent, and they wait in their row for the live answer. The screens, the stream,
// the outbox and the voice take store are the real ones. Only the socket and the native parts are stand-ins.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: require('./questions/fixtures').HOSTS_CONFIG } }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'), useIsFocused: () => true, useNavigation: () => ({ addListener: () => () => {} }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../src/hooks/usePentacleToken', () => () => ({ isReady: true, token: 'fixture' }));
const mockPick = jest.fn(async () => []);
jest.mock('../src/services/imageCapture', () => ({ ...jest.requireActual('../src/services/imageCapture'), pickImagesFromLibrary: () => mockPick() }));
let mockMounts = 0;
// The conversation draws its background once, so this counts how often it was mounted.
jest.mock('../src/components/Starfield', () => ({ __esModule: true, default: () => { require('react').useEffect(() => { mockMounts++; }, []); return null; } }));

const wireShow = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json').show;
const id: string = wireShow.thread_id;
const lead = { stream_id: 'hostc:claude:lead', generation: 'one' };
const registration = { threadId: id, streamId: lead.stream_id, generation: lead.generation };
const session = (fields = {}) => ({ stream_id: lead.stream_id, host: 'hostc', session_name: 'lead', provider: 'claude', title: 'Lead',
  session_generation: lead.generation, online: true, bootstrap_state: 'ready', last_event_at: new Date().toISOString(), last_text: '', last_kind: 'ASSIST', ...fields });
const reply = () => ({ daemon_seq: 7, stream_id: lead.stream_id, host: 'hostc', provider: 'claude', session_id: 'lead', session_name: 'lead',
  timestamp: new Date().toISOString(), kind: 'ASSIST', text: 'An earlier reply' });
const link = { threadId: id, questionId: 'q-card', notificationId: 'card', title: 'Which?' };
const thread = { id, title: 'Thread', lane: null, mark: '', color: '', lightColor: '', preview: '', activity: '', activityOrder: 1, messages: [] };
const overviews = [{ thread_id: id, title: 'Thread', state: 'open', canonical_thread_id: id, merged_into: null }];
const READ = 'thread_ledger.thread.show';

beforeEach(() => {
  jest.doMock('react', () => React);
  jest.doMock('react-native', () => ReactNative);
  mockMounts = 0;
  mockPick.mockClear();
});
afterEach(() => jest.restoreAllMocks());

const settle = () => act(async () => { await flush(); jest.advanceTimersByTime(50); await flush(); });
const wait = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); await flush(); }); await settle(); };

async function journey({ working = false, questions = false } = {}) {
  const sessions = [origin, session({ working })];
  const j = await connect(sessions, false, [reply()]);
  const { threadShowRequest } = require('../src/services/threadLedger');
  const { ThreadFixtureBrowser } = require('../src/components/threads/ThreadFixtureBrowser');
  const answered = new Set<unknown>();
  let asked = 0;
  const frames = () => MockWebSocket.instances.flatMap(socket => socket.sent);
  const reader = {
    show: (thread_id: string) => j.stream.readThreadLedger(threadShowRequest(thread_id), 'show-' + ++asked),
    timeline: () => new Promise(() => undefined),
    status: () => Promise.reject(new Error('Pentacle command timed out')),
    questions: async () => questions ? [link] : [],
  };
  const notifications = questions ? [durableQuestion(lead.stream_id, 'card', {
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3_600_000).toISOString() })] : [];
  const Tab = () => {
    const now = React.useSyncExternalStore(j.stream.subscribeVoiceTransport, j.stream.voiceTransportSnapshot);
    const boundary = React.useMemo(() => Symbol('reads'), [now.socketGeneration, now.ready]);
    return <ThreadFixtureBrowser threads={[thread]} overviews={overviews} reader={reader} chatScope="account" refreshKey={now.ready ? boundary : null} />;
  };
  const inventory = (socket: MockWebSocket) => socket.message({ type: 'snapshot', sessions, events: [reply()], notifications, capabilities: {} });
  await act(async () => { inventory(MockWebSocket.instances.at(-1)!); await flush(); });
  const view = render(<Tab />);
  await settle();
  return {
    ...j, view, frames,
    /** The service answers every question for the thread asked so far. */
    async answer(fields: Record<string, unknown> = {}) {
      await act(async () => {
        const socket = MockWebSocket.instances.at(-1)!;
        for (const frame of socket.frames(READ)) if (!answered.has(frame)) {
          answered.add(frame);
          socket.message({ ...wireShow, thread_id: id, canonical_thread_id: id, merged_into: null, state: 'open', lead, chat: lead, lead_qualifies: true, request_id: frame.request_id, ...fields });
        }
        for (const frame of socket.frames('prompt.status')) if (!answered.has(frame)) {
          answered.add(frame);
          socket.message({ type: 'prompt.status.ok', ok: true, request_id: frame.request_id, question: { state: 'open', current_thread_id: id,
            question_id: link.questionId, notification_id: link.notificationId, envelope: { question_id: link.questionId } } });
        }
        await flush();
      });
      await settle();
    },
    async open() { fireEvent.press(screen.getByTestId('thread-list-row-' + id)); await settle(); },
    async back() { fireEvent.press(screen.getByTestId('thread-detail-back')); await settle(); },
    async lose() { await act(async () => { MockWebSocket.instances.at(-1)!.close(); await flush(); }); await settle(); },
    async join() {
      const before = MockWebSocket.instances.length;
      for (let n = 0; n < 60 && MockWebSocket.instances.length === before; n++) await wait(1000);
      expect(MockWebSocket.instances.length).toBeGreaterThan(before);
      await act(async () => { const socket = MockWebSocket.instances.at(-1)!; authenticate(socket); inventory(socket); await flush(); });
      await settle();
    },
  };
}
const input = () => screen.getByTestId('composer-input');

/** Press everything the chat offers, and give back what that put on the wire. */
async function pressAll(frames: () => Record<string, unknown>[]) {
  const before = frames().length;
  for (const testID of ['composer-send-button', 'composer-plus-button', 'composer-photo-button', 'composer-mic-button', 'esc-interrupt-button',
    'queued-send-now', 'user-send-retry', 'user-send-discard', 'questions-skip', 'questions-submit', 'questions-next', 'voice-send-retry', 'voice-send-discard',
    'voice-transcription-discard', 'photo-discard']) {
    for (const button of screen.queryAllByTestId(testID)) fireEvent.press(button);
    await settle();
  }
  for (const label of ['Send voice message', 'Send message', 'Retry sending', 'Cancel and delete', 'Send now']) {
    for (const button of screen.queryAllByLabelText(label)) fireEvent.press(button);
    await settle();
  }
  return frames().slice(before).map(frame => frame.type);
}

test('the chat is mounted once through a second visit, its confirmation, a loss of connection and the return', async () => {
  const j = await journey();
  try {
    await j.open();
    expect(screen.queryByText('An earlier reply')).toBeNull();
    await j.answer();
    expect(screen.getByText('An earlier reply')).toBeTruthy();
    fireEvent.changeText(input(), 'half a thought');
    await j.back();
    await j.open();
    expect(screen.getByText('An earlier reply')).toBeTruthy();
    const box = input(), mounts = mockMounts;
    fireEvent.scroll(screen.getByTestId('transcript-list'), { nativeEvent: { contentOffset: { x: 0, y: 700 }, contentSize: { width: 300, height: 3000 }, layoutMeasurement: { width: 300, height: 600 } } });
    const same = () => {
      expect(mockMounts).toBe(mounts);
      expect(screen.getByText('An earlier reply')).toBeTruthy();
      expect(input().props.value).toBe('half a thought');
      expect(input()).toBe(box);
      expect(screen.getByTestId('new-messages-pill')).toBeTruthy();
    };
    same();
    await j.answer();
    same();
    await j.lose();
    same();
    await j.join();
    same();
    await j.answer();
    same();
  } finally { j.view.unmount(); j.cleanup(); }
});

test.each(['second visit', 'loss of connection'])('on a %s nothing pressed leaves the phone before the live answer, and it works after it', async at => {
  const j = await journey({ working: true, questions: true });
  const recorder = require('../src/services/voiceRecordingEngine').voiceRecorder;
  const record = jest.spyOn(recorder, 'start').mockResolvedValue(undefined);
  try {
    await j.open();
    await j.answer();
    // A row the service holds in its queue, and one that failed.
    let queued!: string, failed!: string;
    await act(async () => {
      queued = j.stream.enqueueTurn(lead.stream_id, 'queued words', undefined, undefined, { registration });
      j.stream.dispatchQueuedSendsByOptimisticId(lead.stream_id, queued);
      await flush();
    });
    await j.answer();
    await act(async () => {
      const sent = MockWebSocket.instances.at(-1)!.sends().at(-1)!;
      MockWebSocket.instances.at(-1)!.message({ type: 'send.result', request_id: sent.request_id, to_stream_id: lead.stream_id, delivery: 'landed', provider_queued: true });
      failed = j.stream.enqueueTurn(lead.stream_id, 'failed words', undefined, undefined, { registration });
      j.stream.markOptimisticFailed(failed, 'refused');
      await flush();
    });
    await settle();
    await wait(2000);
    fireEvent.changeText(input(), 'new words');
    await settle();
    const offered = () => ['composer-send-button', 'composer-plus-button', 'queued-send-now', 'esc-interrupt-button', 'user-send-retry', 'user-send-discard', 'question-deck-card']
      .filter(testID => screen.queryAllByTestId(testID).some(node => !node.props.accessibilityState?.disabled));
    const everything = offered();
    expect(everything).toEqual(['composer-send-button', 'composer-plus-button', 'queued-send-now', 'esc-interrupt-button', 'user-send-retry', 'user-send-discard', 'question-deck-card']);

    if (at === 'second visit') { await j.back(); await j.open(); } else await j.lose();
    expect(screen.getByText('An earlier reply')).toBeTruthy();
    expect(screen.queryByTestId('question-deck-card')).toBeNull();
    // The failed message says so, and offers nothing.
    expect(screen.getByTestId('user-send-failed')).toBeTruthy();
    expect(screen.queryByTestId('user-send-retry')).toBeNull();
    // Words can always be sent. The tests below follow them.
    expect(offered()).toEqual(['composer-send-button']);
    fireEvent.changeText(input(), '');
    expect(await pressAll(j.frames)).toEqual([]);
    expect(record).not.toHaveBeenCalled();
    expect(mockPick).not.toHaveBeenCalled();
    expect(j.stream.getPentacleStreamState().optimisticSends?.[failed]).toMatchObject({ status: 'failed' });

    if (at === 'loss of connection') await j.join();
    expect(await pressAll(j.frames)).toEqual([]);
    await j.answer();
    await wait(2000);
    fireEvent.changeText(input(), 'new words');
    await settle();
    expect(screen.queryByTestId('question-deck-card')).toBeTruthy();
    expect(offered()).toEqual(expect.arrayContaining(['composer-send-button', 'composer-plus-button', 'esc-interrupt-button', 'user-send-retry', 'user-send-discard', 'question-deck-card']));
    const before = j.frames().length;
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await settle();
    await j.answer();
    await j.answer();
    expect(j.frames().slice(before).filter(frame => frame.type === 'send')).toEqual([expect.objectContaining({ text: 'new words' })]);
    fireEvent.press(screen.getByTestId('esc-interrupt-button'));
    await settle();
    expect(j.frames().slice(before).map(frame => frame.type)).toContain('send.interrupt');
    fireEvent.press(screen.getAllByTestId('user-send-discard')[0]);
    await settle();
    expect(j.stream.getPentacleStreamState().optimisticSends?.[failed]).toBeUndefined();
  } finally { j.view.unmount(); j.cleanup(); }
});

const sent = (j: { frames: () => Record<string, unknown>[] }) => j.frames().filter(frame => frame.type === 'send');
const send = async (words: string) => {
  fireEvent.changeText(input(), words);
  await settle();
  expect(screen.getByTestId('composer-send-button').props.accessibilityState).toEqual({ disabled: false });
  fireEvent.press(screen.getByTestId('composer-send-button'));
  await settle();
  // The row has the words at once, and the box never gets them back.
  expect(screen.getByText(words)).toBeTruthy();
  expect(input().props.value).toBe('');
  expect(screen.queryByTestId('user-send-failed')).toBeNull();
};

test.each(['without a connection', 'before the live answer'])('words sent %s stand in their row and go out once by themselves', async when => {
  const j = await journey();
  try {
    await j.open();
    await j.answer();
    await j.lose();
    if (when === 'before the live answer') await j.join();
    await send('first words');
    await send('second words');
    expect(sent(j)).toEqual([]);
    if (when === 'without a connection') await j.join();
    for (let n = 0; n < 4; n++) await j.answer();
    for (const frame of sent(j)) await act(async () => {
      MockWebSocket.instances.at(-1)!.message({ type: 'send.result', request_id: frame.request_id, to_stream_id: lead.stream_id, delivery: 'landed' });
      await flush();
    });
    for (let n = 0; n < 4; n++) await j.answer();
    expect(sent(j).map(frame => frame.text)).toEqual(['first words', 'second words']);
    expect(input().props.value).toBe('');
  } finally { j.view.unmount(); j.cleanup(); }
});

test('a photo sent without a connection waits in its row and goes out once by itself', async () => {
  const j = await journey();
  try {
    await j.open();
    await j.answer();
    const { setStagedAttachments } = require('../src/services/composerAttachments');
    const { registeredDraftKey } = require('../src/services/threadSendProtocol');
    await act(async () => { setStagedAttachments(registeredDraftKey(registration), [image]); });
    await j.lose();
    await send('see this');
    expect(sent(j)).toEqual([]);
    await j.join();
    for (let n = 0; n < 6; n++) { await j.answer(); await wait(500); }
    expect(sent(j)).toEqual([expect.objectContaining({ text: 'see this', attachments: [expect.objectContaining({ mime: 'image/jpeg' })] })]);
    expect(input().props.value).toBe('');
    expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
    expect(screen.queryByTestId('user-send-failed')).toBeNull();
  } finally { j.view.unmount(); j.cleanup(); }
});

test('words sent without a connection never reach an agent that no longer leads the thread', async () => {
  const j = await journey();
  try {
    await j.open();
    await j.answer();
    await j.lose();
    await send('for the thread');
    await j.join();
    const successor = { stream_id: 'hostc:claude:next', generation: 'two' };
    for (let n = 0; n < 3; n++) await j.answer({ lead: successor, chat: successor });
    expect(sent(j)).toEqual([]);
    expect(Object.values(j.stream.getPentacleStreamState().optimisticSends ?? {})).toEqual([
      expect.objectContaining({ status: 'failed', text: 'for the thread', failure_reason: 'The thread’s agent changed.' })]);
  } finally { j.view.unmount(); j.cleanup(); }
});

test('an open question card is hidden by a loss of connection and returns with what was entered', async () => {
  const j = await journey({ questions: true });
  try {
    await j.open();
    await j.answer();
    const choice = () => screen.getByText('No');
    fireEvent.press(choice());
    await settle();
    const picked = () => JSON.stringify(screen.getByTestId('questions-submit').props.accessibilityState);
    const entered = picked();
    await j.lose();
    expect(screen.queryByTestId('question-deck-card')).toBeNull();
    await j.join();
    expect(screen.queryByTestId('question-deck-card')).toBeNull();
    await j.answer();
    expect(screen.getByTestId('question-deck-card')).toBeTruthy();
    expect(picked()).toBe(entered);
    const before = j.frames().length;
    fireEvent.press(screen.getByTestId('questions-submit'));
    await settle();
    // The thread and then the question are checked before the answer leaves.
    await j.answer();
    await j.answer();
    expect(j.frames().slice(before).filter(frame => frame.type === 'prompt.answer')).toHaveLength(1);
  } finally { j.view.unmount(); j.cleanup(); }
});

test('a text sent just before the loss goes out once after the reconnect', async () => {
  const j = await journey();
  try {
    await j.open();
    await j.answer();
    fireEvent.changeText(input(), 'sent before the loss');
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await settle();
    // The thread is checked at the tap and again at the socket. The receipt never arrives.
    await j.answer();
    await j.answer();
    expect(j.frames().filter(frame => frame.type === 'send')).toHaveLength(1);
    await j.lose();
    await j.join();
    await j.answer();
    await j.answer();
    const sends = j.frames().filter(frame => frame.type === 'send');
    expect(new Set(sends.map(frame => frame.request_id)).size).toBe(1);
    expect(sends.map(frame => frame.text)).toContain('sent before the loss');
  } finally { j.view.unmount(); j.cleanup(); }
});

test.each([['allows', {}, 1], ['refuses', { state: 'closed' }, 0]] as const)(
  'a recording ended while the connection is gone leaves only when the live check %s it', async (_name, fields, count) => {
    const j = await journey();
    try {
      await j.open();
      await j.answer();
      const create = j.store.create.bind(j.store);
      jest.spyOn(j.store, 'create').mockImplementation((draft: any) => create({ ...draft, origin: { ...draft.origin, registration } }));
      let take!: Awaited<ReturnType<typeof retain>>;
      await act(async () => { take = await retain(j as never, { streamId: lead.stream_id, originGeneration: lead.generation }); });
      await j.lose();
      expect(screen.getByText('An earlier reply')).toBeTruthy();
      await act(async () => { void require('../src/services/voiceRecordingEngine').sendVoiceTake(take.recordingId).catch(() => undefined); await flush(); });
      await settle();
      await j.join();
      await wait(2000);
      const sent = () => j.frames().filter(frame => frame.type === 'send');
      expect(j.frames().map(frame => frame.type)).toContain('transcribe_blob');
      expect(sent()).toEqual([]);
      await j.answer(fields);
      await j.answer(fields);
      expect(sent()).toHaveLength(count);
    } finally { j.view.unmount(); j.cleanup(); }
  });

test('the rows of a voice message and of a photo offer no command while unconfirmed', async () => {
  const j = await connect(undefined, true);
  const { ChatConfirmed } = require('../src/components/chat/ChatConfirmed');
  const VoiceMessageStatus = require('../src/components/voice/VoiceMessageStatus').default;
  const PhotoDiscardControl = require('../src/components/PhotoDiscardControl').default;
  const photo = j.stream.sendTurn(originId, 'Synthetic photo')!;
  await j.stream.sendPhotoOutbox(photo, [image]);
  const unsent = await retain(j);
  const take = j.voiceDelivery.snapshot().takes.find((item: { recordingId: string }) => item.recordingId === unsent.recordingId)!;
  const rows = (confirmed: boolean) => <ChatConfirmed.Provider value={confirmed}>
    <VoiceMessageStatus take={{ ...take, status: 'unsent' }} />
    <VoiceMessageStatus take={{ ...take, status: 'failed' }} />
    <PhotoDiscardControl optimisticId={photo} />
  </ChatConfirmed.Provider>;
  const view = render(rows(false));
  const labels = ['Send voice message', 'Discard voice message', 'Retry sending', 'Cancel and delete'];
  const counts = () => labels.map(label => screen.queryAllByLabelText(label).length);
  try {
    await settle();
    expect(counts()).toEqual([0, 0, 0, 0]);
    expect(await pressAll(() => j.socket.sent)).toEqual([]);
    view.rerender(rows(true));
    await settle();
    expect(counts()).toEqual([1, 1, 1, 2]);
  } finally { view.unmount(); j.cleanup(); }
});
