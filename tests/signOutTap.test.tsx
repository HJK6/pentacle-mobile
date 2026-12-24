// The question before signing out and the confirmed tap: real settings screen, stores, stream and token
// hook over an in-memory disk, key store and socket.
import { connect, flush, generation, image, MockWebSocket, mockDisk, originId, retain, scope } from './helpers/outboxTransport';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';

const MARKER = 'file:///documents/sign-out-v1';
const mockKeychain = new Map<string, string>();
const mockReload = jest.fn(async () => undefined);
let mockCreate: 'works' | 'silently fails' = 'works';
let mockListing: 'works' | 'fails' = 'works';
const mockLog: string[] = [];
jest.mock('expo', () => ({ ...jest.requireActual('expo'), reloadAppAsync: mockReload }));
jest.mock('expo-file-system', () => ({
  Directory: class {
    uri: string;
    constructor(uri: string) { this.uri = uri; }
    list() {
      if (mockListing === 'fails') throw new Error('synthetic failure of the listing');
      return [...new Set([...mockDisk.keys()].filter((key) => key.startsWith(this.uri))
        .map((key) => key.slice(this.uri.length).split('/')[0]))].map((name) => ({ name }));
    }
  },
  File: class {
    uri: string;
    constructor(uri: string) { this.uri = uri; }
    get exists() { return mockDisk.has(this.uri); }
    create() {
      if (this.exists) throw new Error('File already exists');
      mockLog.push('create ' + this.uri);
      if (mockCreate === 'works') mockDisk.set(this.uri, Buffer.alloc(0));
    }
  },
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (key: string) => mockKeychain.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => { mockKeychain.set(key, value); }),
  deleteItemAsync: jest.fn(async (key: string) => { mockKeychain.delete(key); }),
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { wsUrl: 'ws://default.example/ws' } } } }));
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());

const TOKEN = 'pentacle-stream-token-durable';
// The credential of the helper's connection, as the key store keeps it.
const envelope = 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({
  client_kind: 'pentacle-mobile', credential_id: scope.credentialId,
  proof_key: Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64url'), version: 2,
})).toString('base64url');
const threadId = 'thr-' + 'a'.repeat(32);
const END = 'This cannot be undone.';
const including = (kinds: string) => `Everything on this phone that was not sent will be deleted, including ${kinds}. ${END}`;
const NOTHING_FOUND = `Anything on this phone that was not sent will be deleted. ${END}`;
type Button = { text: string; style?: string; onPress?: () => void };
let journey: Awaited<ReturnType<typeof connect>>;
let alert: jest.SpyInstance;
const service = <T,>(name: string) => require('../src/services/' + name) as T;
const outbox = () => service<typeof import('../src/services/outboxStore')>('outboxStore').outboxStore;
const takes = () => journey.store;

/** The person is signed in and looks at Settings. */
async function signedIn(before?: () => void) {
  jest.doMock('react', () => React);
  before?.();
  journey = await connect();
  mockKeychain.set(TOKEN, envelope);
  mockKeychain.set('pentacle-stream-ws-url', 'ws://default.example/ws');
  await outbox().restore();
  await settings();
}
async function settings() {
  alert = jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => undefined);
  const Settings = require('../app/(tabs)/settings').default;
  render(<Settings />);
  await act(flush);
}
/** Taps Sign out and returns the question. */
function ask() {
  alert.mockClear();
  fireEvent.press(screen.getByTestId('settings-sign-out'));
  expect(alert).toHaveBeenCalledTimes(1);
  const [title, text, buttons] = alert.mock.calls[0] as [string, string, Button[]];
  expect(title).toBe('Sign out?');
  expect(buttons.map((button) => button.text)).toEqual(['Cancel', 'Sign out and delete']);
  return { text, cancel: () => buttons[0].onPress?.(), confirm: () => buttons[1].onPress!() };
}
const everything = () => JSON.stringify([
  [...mockDisk].map(([path, bytes]) => [path, bytes.toString('base64')]), [...mockKeychain],
  (require('@react-native-async-storage/async-storage').setItem as jest.Mock).mock.calls.length,
]);

beforeEach(() => {
  mockKeychain.clear(); mockLog.length = 0; mockCreate = 'works'; mockListing = 'works'; mockReload.mockClear();
});
afterEach(() => { cleanup(); journey?.cleanup(); jest.restoreAllMocks(); });

const text = (id: string) => outbox().put({ kind: 'text', id, createdAt: 1, streamId: originId,
  frame: { type: 'send', request_id: id, text: 'unsent' } } as never);
const kinds: Record<string, [string, () => Promise<unknown> | unknown]> = {
  'a saved message': ['messages', () => text('text-1')],
  'a waiting row': ['messages', () => act(() => { journey.stream.enqueueTurn(originId, 'waits'); })],
  'a failed row': ['messages', () => act(() => {
    journey.stream.markOptimisticFailed(journey.stream.sendTurn(originId, 'fails'));
  })],
  'a message of an earlier account': ['messages', async () => {
    await outbox().setScope({ ...scope, credentialId: 'earlier' });
    await text('text-2');
    await outbox().setScope(scope);
    expect(outbox().snapshot().entries).toEqual([]);
  }],
  'an unsent thread reply': ['messages', () => outbox().prepareThreadIntent({ protocol: 'composite_v2', threadId, requestId: 'reply-1', input: 'unsent' })],
  'a recording': ['recordings', () => retain(journey)],
  'the running recording': ['recordings', () => {
    const { voiceRecorder } = service<typeof import('../src/services/voiceRecordingEngine')>('voiceRecordingEngine');
    jest.spyOn(voiceRecorder, 'isActive').mockReturnValue(true);
  }],
  'a held recording': ['recordings', async () => {
    await takes().setScope({ ...scope, credentialId: 'earlier' });
    await takes().create({ scope: { ...scope, credentialId: 'earlier' }, origin: { streamId: originId, generation, label: 'Chat' } });
    await takes().setScope(scope);
    expect(takes().snapshot().takes).toEqual([]);
  }],
  'a chat draft': ['drafts', () => act(() => service<typeof import('../src/services/composerDrafts')>('composerDrafts').setDraft(originId, 'half a line'))],
  'a thread draft': ['drafts', () => outbox().setThreadDraft(threadId, 'half a reply')],
  'the opening of a new thread': ['drafts', () => outbox().changeOpening(outbox().scopeHash()!, (previous) => ({ ...previous, draft: 'first words' }))],
  'a picked photo': ['drafts', () => act(() => service<typeof import('../src/services/composerAttachments')>('composerAttachments').setStagedAttachments(originId, [image]))],
  'a picked document in a thread': ['drafts', () => act(() => service<typeof import('../src/services/composerAttachments')>('composerAttachments')
    .setStagedAttachments('thread', [{ ...image, document: true, fileName: 'a.pdf', mimeType: 'application/pdf' }], true))],
};

test.each(Object.entries(kinds))('the question names %s alone', async (_name, [kind, add]) => {
  await signedIn();
  await add(); await flush();
  expect(ask().text).toBe(including(kind));
});

test('the question names two and all three kinds in a fixed order', async () => {
  await signedIn();
  await kinds['a chat draft'][1](); await kinds['a saved message'][1](); await flush();
  expect(ask().text).toBe(including('messages and drafts'));
  await kinds['a recording'][1](); await flush();
  expect(ask().text).toBe(including('messages, recordings and drafts'));
});

test('with nothing found the question still comes', async () => {
  await signedIn();
  expect(ask().text).toBe(NOTHING_FOUND);
});

test('what was sent or emptied is not named', async () => {
  await signedIn();
  await outbox().setThreadDraft(threadId, 'words'); await outbox().setThreadDraft(threadId, '');
  await outbox().prepareThreadIntent({ protocol: 'composite_v2', threadId, requestId: 'reply-2', input: 'sent' });
  await outbox().beginThreadDispatch('reply-2', threadId);
  await outbox().recordThreadDelivery('reply-2', threadId, 'saved', 'dispatch-2');
  const take = await retain(journey);
  await takes().discard(take.recordingId);
  await act(flush);
  expect(ask().text).toBe(NOTHING_FOUND);
});

test('a recording that could not be recovered is named', async () => {
  const hash = service<typeof import('../src/services/voiceTakeStore')>('voiceTakeStore').voiceScopeHash(scope);
  const take = `file:///documents/voice-takes-v1/${hash}/123e4567-e89b-42d3-a456-426614174999/manifest.json`;
  const files = require('expo-file-system/legacy');
  await files.makeDirectoryAsync(take.slice(0, take.lastIndexOf('/') + 1));
  await signedIn(() => mockDisk.set(take, Buffer.from('{broken')));
  expect(takes().snapshot().recoveryFailures).toHaveLength(1);
  expect(ask().text).toBe(including('recordings'));
});

const outboxEntry = async (id: string, name: string, content: string) => {
  const hash = service<typeof import('../src/services/voiceTakeStore')>('voiceTakeStore').voiceScopeHash(scope);
  const folder = `file:///documents/outbox-v1/${hash}/${id}/`;
  await require('expo-file-system/legacy').makeDirectoryAsync(folder);
  return () => { mockDisk.set(folder + name, Buffer.from(content.replace('HASH', hash))); };
};
test.each([['broken', 'manifest.json', '{broken'], ['staged only in part', '0.jpg', 'x']])('a saved entry that is %s has messages and drafts named', async (_name, file, content) => {
  await signedIn(await outboxEntry('photo-9', file, content));
  expect(outbox().snapshot().entries).toEqual([]);
  expect(ask().text).toBe(including('messages and drafts'));
});

test('a saved entry that was only left to be removed is not named', async () => {
  await signedIn(await outboxEntry('text-9', 'manifest.json', JSON.stringify({ kind: 'text', id: 'text-9', scopeHash: 'HASH', createdAt: 1, removed: true })));
  expect(ask().text).toBe(NOTHING_FOUND);
});

test('a store that is not loaded has its kinds named', async () => {
  await signedIn();
  const snapshot = takes().snapshot();
  jest.spyOn(takes(), 'snapshot').mockReturnValue({ ...snapshot, ready: false });
  expect(ask().text).toBe(including('recordings'));
  (outbox() as unknown as { loaded: boolean }).loaded = false;
  expect(ask().text).toBe(including('messages, recordings and drafts'));
  jest.spyOn(takes(), 'snapshot').mockReturnValue(snapshot);
  expect(ask().text).toBe(including('messages and drafts'));
});

test('Cancel changes no file, key, credential or connection', async () => {
  await signedIn();
  await text('text-1'); await retain(journey); await flush();
  const before = everything(), frames = journey.socket.sent.length, sockets = MockWebSocket.instances.length;
  ask().cancel();
  await act(flush);
  expect(everything()).toBe(before);
  expect(journey.socket.sent).toHaveLength(frames);
  expect(MockWebSocket.instances).toHaveLength(sockets);
  expect(journey.socket.readyState).toBe(MockWebSocket.OPEN);
  expect(journey.stream.voiceTransportSnapshot()).toMatchObject({ ready: true, credentialId: scope.credentialId });
  expect(screen.getByTestId('settings-sign-out')).toBeTruthy();
  expect(mockReload).not.toHaveBeenCalled();
});

test('the tap leaves the marker, closes the connection in the same turn and restarts without deleting', async () => {
  await signedIn();
  await text('text-1'); await flush();
  const close = jest.spyOn(journey.socket, 'close').mockImplementation(() => { mockLog.push('close'); journey.socket.readyState = MockWebSocket.CLOSED; });
  const files = [...mockDisk.keys()], keys = [...mockKeychain];
  const { confirm } = ask();
  act(() => { confirm(); });
  // Nothing was awaited so far.
  expect(mockLog).toEqual(['create ' + MARKER, 'close']);
  expect(close).toHaveBeenCalledTimes(1);
  expect(journey.stream.voiceTransportSnapshot()).toMatchObject({ ready: false, credentialId: null });
  // A second tap changes nothing.
  act(() => { confirm(); });
  await act(flush);
  expect(mockLog).toEqual(['create ' + MARKER, 'close']);
  expect(mockReload).toHaveBeenCalledTimes(1);
  expect([...mockDisk.keys()]).toEqual(expect.arrayContaining(files));
  expect([...mockKeychain]).toEqual(keys);
  expect(alert).toHaveBeenCalledTimes(1);
});

test('nothing leaves and no credential comes back after the tap', async () => {
  await signedIn();
  const { stream, socket } = journey;
  const { confirm } = ask();
  const usePentacleToken = require('../src/hooks/usePentacleToken').default as typeof import('../src/hooks/usePentacleToken').default;
  let hook!: ReturnType<typeof usePentacleToken>;
  const Probe = () => { hook = usePentacleToken(); return null; };
  render(<Probe />); await act(flush);
  // Each of these is between two steps at the tap.
  const files = require('expo-file-system/legacy');
  let read!: (value: string) => void;
  files.readAsStringAsync.mockImplementationOnce(() => new Promise((resolve) => { read = resolve; }));
  const upload = service<typeof import('../src/services/attachmentUpload')>('attachmentUpload').uploadStagedAttachments([image]).catch(() => 'refused');
  const paired = stream.enrollPentacleDevice('CODE').then((result) => hook.setToken(result.token)).catch(() => 'refused');
  const pairing = MockWebSocket.instances.at(-1)!;
  pairing.open();
  const late = stream.enrollPentacleDevice('LATE').catch(() => 'refused');
  const connecting = MockWebSocket.instances.at(-1)!;
  const keys = require('expo-secure-store');
  let written!: () => void;
  keys.setItemAsync.mockImplementationOnce(() => new Promise<void>((resolve) => { written = resolve; }));
  const writing = hook.setToken(envelope + 'y').catch(() => 'refused');
  const row = stream.sendTurn(originId, 'queued words');
  const message = stream.sendPentacleMessage({ streamId: originId, optimisticId: row, text: 'queued words' }).catch(() => 'refused');
  const answer = stream.answerDaemonPrompt({ questionId: 'q-1', selections: ['Yes'] }).catch(() => 'refused');
  // A test run otherwise connects without a credential.
  (process.env as Record<string, string>).NODE_ENV = 'production';
  try {
    const frames = socket.sent.length, sockets = MockWebSocket.instances.length, asked = pairing.sent.length;
    act(() => { confirm(); });
    connecting.open();
    read('aW1hZ2U='); written();
    pairing.message({ type: 'enroll.ok', token: envelope + 'x', protocol_version: 2, scheme: 'hmac-sha256-v2' });
    await act(flush);
    await act(async () => { jest.advanceTimersByTime(60_000); await flush(); });
    await Promise.all([upload, paired, message, answer, writing]);
    expect(await writing).toBe('refused');
    expect(socket.sent.slice(frames)).toEqual([]);
    // The pairing that was still connecting opened after the tap.
    expect(connecting.sent).toEqual([]);
    expect(await late).toBe('refused');
    expect(pairing.sent).toHaveLength(asked);
    await expect(stream.enrollPentacleDevice('AFTER')).rejects.toThrow();
    expect(MockWebSocket.instances).toHaveLength(sockets);
    expect(stream.voiceTransportSnapshot().credentialId).toBeNull();
    expect(mockKeychain.get(TOKEN)).toBe(envelope);
    await expect(hook.setToken('another')).rejects.toThrow();
    await expect(hook.setWsUrl('ws://another.example/ws')).rejects.toThrow();
    await act(async () => { await hook.reload(); });
    expect(hook.token).toBeNull();
    expect(stream.voiceTransportSnapshot().credentialId).toBeNull();
    expect(mockKeychain.get(TOKEN)).toBe(envelope);
    expect(mockKeychain.get('pentacle-stream-ws-url')).toBe('ws://default.example/ws');
  } finally { (process.env as Record<string, string>).NODE_ENV = 'test'; }
});

test('a load of the credential that was under way at the tap does not bring it back', async () => {
  await signedIn();
  const { reloadPentacleToken } = require('../src/hooks/usePentacleToken') as typeof import('../src/hooks/usePentacleToken');
  const keys = require('expo-secure-store');
  let loaded!: (value: string) => void;
  keys.getItemAsync.mockImplementationOnce(() => new Promise((resolve) => { loaded = resolve; }));
  const loading = reloadPentacleToken();
  act(() => { ask().confirm(); });
  loaded(envelope);
  await act(async () => { await loading; await flush(); });
  expect(journey.stream.voiceTransportSnapshot().credentialId).toBeNull();
});

test('a marker that could not be created leaves everything signed in and says so', async () => {
  mockCreate = 'silently fails';
  await signedIn();
  await text('text-1'); await flush();
  const before = everything();
  const { confirm } = ask();
  alert.mockClear();
  act(() => { confirm(); });
  await act(flush);
  expect(alert).toHaveBeenCalledWith('Pentacle', 'Could not sign out. Try again.');
  expect(everything()).toBe(before);
  expect(journey.socket.readyState).toBe(MockWebSocket.OPEN);
  expect(journey.stream.voiceTransportSnapshot()).toMatchObject({ ready: true, credentialId: scope.credentialId });
  expect(mockReload).not.toHaveBeenCalled();
  // The next try works, and a marker from before counts as created.
  mockDisk.set(MARKER, Buffer.alloc(0));
  act(() => { ask().confirm(); });
  await act(flush);
  expect(mockReload).toHaveBeenCalledTimes(1);
});

test('a marker nobody can look at is taken as there: the connection closes, the next start asks again', async () => {
  await signedIn();
  await text('text-1'); await flush();
  const { confirm } = ask();
  const files = [...mockDisk.keys()], keys = [...mockKeychain];
  mockListing = 'fails';
  act(() => { confirm(); });
  await act(flush);
  expect(alert).toHaveBeenCalledTimes(1);
  expect(journey.stream.voiceTransportSnapshot()).toMatchObject({ ready: false, credentialId: null });
  expect(mockReload).toHaveBeenCalledTimes(1);
  expect([...mockDisk.keys()]).toEqual(expect.arrayContaining(files));
  expect([...mockKeychain]).toEqual(keys);
});

test.each([['stops in time', 0], ['hangs', 2000]])('a running recording that %s is discarded before the restart', async (_name, wait) => {
  await signedIn();
  const { voiceRecorder } = service<typeof import('../src/services/voiceRecordingEngine')>('voiceRecordingEngine');
  jest.spyOn(voiceRecorder, 'isActive').mockReturnValue(true);
  const discard = jest.spyOn(voiceRecorder, 'discard').mockImplementation(() => wait ? new Promise(() => undefined) : Promise.resolve());
  act(() => { ask().confirm(); });
  await act(flush);
  expect(discard).toHaveBeenCalledTimes(1);
  if (wait) {
    await act(async () => { jest.advanceTimersByTime(wait - 1); await flush(); });
    expect(mockReload).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(1); await flush(); });
  }
  expect(mockReload).toHaveBeenCalledTimes(1);
});
