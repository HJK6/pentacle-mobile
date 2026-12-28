// Starts the real stream, token hook and saved threads again and again on one in-memory disk and key store,
// as closing and opening the app does. Only the disk, the key store, the socket and the native write are fake.
import { authenticate, flush, MockWebSocket, mockDisk, scope } from './outboxTransport';
export { mockDisk } from './outboxTransport';
import { getAssistantStreamId } from '../../src/config/local';
import type { ThreadOverview } from '../../src/services/threadLedger';

export const FILE = 'file:///cache/saved-threads-v1/threads.json';
export const mockNative = { protects: true, opens: true, deletes: true, blanks: true, /** The note about an owed deletion. */ notes: true, keys: true };
export const OWED = 'file:///documents/saved-threads-erase-v1';
/** What iOS answers for the state of the app at the next start. */
export const phone = { state: 'active' };
export const mockKeychain = new Map<string, string>();
export const mockKeyFailures = new Set<string>();
const mockUnder = (uri: string) => [...mockDisk.keys()].filter((key) => key.startsWith(uri));
jest.mock('expo-file-system', () => ({
  Directory: class {
    uri: string;
    constructor(uri: string) { this.uri = uri; }
    list() { return [...new Set(mockUnder(this.uri).map((key) => key.slice(this.uri.length).split('/')[0]))].map((name) => ({ name })); }
    delete() {
      if (!mockNative.deletes) throw new Error('synthetic failure of the deletion');
      for (const key of mockUnder(this.uri)) mockDisk.delete(key);
    }
  },
  File: class {
    uri: string;
    constructor(uri: string) { this.uri = uri; }
    get exists() { return mockDisk.has(this.uri); }
    create() { mockDisk.set(this.uri, Buffer.alloc(0)); }
    delete() { mockDisk.delete(this.uri); }
    textSync() { if (!mockNative.opens && this.uri.startsWith('file:///cache/')) throw new Error('synthetic lock'); return mockDisk.get(this.uri)!.toString('utf8'); }
    write(text: string) { if (this.uri.startsWith('file:///cache/') ? !mockNative.blanks : !mockNative.notes) throw new Error('synthetic failure of the write'); mockDisk.set(this.uri, Buffer.from(text)); }
  },
}));
jest.mock('../../modules/pentacle-consent', () => ({
  writeProtectedFile: (folder: string, name: string, text: string) => {
    if (mockNative.protects) mockDisk.set(folder + name, Buffer.from(text));
    return mockNative.protects;
  },
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (key: string) => { if (mockKeyFailures.has(key)) throw new Error('locked'); return mockKeychain.get(key) ?? null; }),
  setItemAsync: jest.fn(async (key: string, value: string) => { mockKeychain.set(key, value); }),
  deleteItemAsync: jest.fn(async (key: string) => { mockKeychain.delete(key); }),
  getItem: (key: string) => mockKeychain.get(key) ?? null,
  setItem: (key: string, value: string) => { if (!mockNative.keys) throw new Error('synthetic failure of the key store'); mockKeychain.set(key, value); },
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { wsUrl: 'ws://default.example/ws' } } } }));

export const TOKEN = 'pentacle-stream-token-durable';
export const WS_URL = 'pentacle-stream-ws-url';
export const envelope = (credential_id = scope.credentialId) => 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({
  client_kind: 'pentacle-mobile', credential_id, proof_key: Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64url'), version: 2,
})).toString('base64url');

export const threadId = (letter: string) => 'thr-' + letter.repeat(32);
export const home = getAssistantStreamId();
export const homeSession = (over = {}) => ({ stream_id: home, host: 'hosta', session_name: 'assistant', provider: 'codex',
  session_kind: 'assistant_composite', online: true, session_generation: 'home-1', bootstrap_state: 'ready', ...over });
export const agent = (over = {}) => ({ stream_id: 'hosta:lead', host: 'hosta', session_name: 'lead', provider: 'codex', online: true,
  session_generation: 'one', bootstrap_state: 'ready', ...over });
export const said = (seq: number, text: string, over: Record<string, unknown> = {}) => ({ daemon_seq: seq, kind: 'ASSIST_TEXT', text, stream_id: 'hosta:lead',
  host: 'hosta', provider: 'codex', session_name: 'lead', session_id: 'hosta:lead', timestamp: new Date(Date.now() + seq).toISOString(), ...over });
export const saidAtHome = (seq: number, text: string, over = {}) => said(seq, text, { ...homeSession(), session_id: home, raw: { assistant_composite: true }, message_id: 'm' + seq, ...over });
export const row = (id: string, over = {}): ThreadOverview => ({ thread_id: id, title: 'Thread ' + id.at(-1), state: 'open', canonical_thread_id: id, merged_into: null,
  last_visible_at: '2026-12-20T12:00:00Z', ...over }) as unknown as ThreadOverview;
export const entry = (id: string, text: string, over = {}) => ({ subject_kind: 'operator_message', subject_stream: 'thread:' + id, subject_id: text, entry_kind: 'operator_message',
  happened_at: '2026-12-20T12:00:00Z', author: 'operator', opening_words: text, detail: '', source_missing: false, pointer: {}, full_text: true, text, ...over });
/** A last page. It still names its last row. */
export const page = (...entries: ReturnType<typeof entry>[]) => {
  const last = entries.at(-1);
  return { type: 'thread_ledger.timeline.ok' as const, entries, has_more: false,
    next_key: last ? [last.happened_at, last.subject_id, last.subject_kind, last.subject_stream] as const : null };
};

/** One start of the app. Without sessions the service does not answer. */
export async function open(sessions?: Record<string, unknown>[], events: Record<string, unknown>[] = []) {
  jest.resetModules();
  global.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  const { AppState } = require('react-native');
  AppState.currentState = phone.state;
  const appState = jest.spyOn(AppState, 'addEventListener');
  const stream = require('../../src/services/pentacleStream') as typeof import('../../src/services/pentacleStream');
  const saved = (require('../../src/services/savedThreads') as typeof import('../../src/services/savedThreads')).savedThreads;
  const list = (require('../../src/services/threadListCache') as typeof import('../../src/services/threadListCache')).threadListCache;
  const chats = (require('../../src/services/threadChatCache') as typeof import('../../src/services/threadChatCache')).threadChatCache;
  const hook = require('../../src/hooks/usePentacleToken') as typeof import('../../src/hooks/usePentacleToken');
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  await hook.reloadPentacleToken();
  jest.advanceTimersByTime(0);
  const app = {
    stream, saved, list, chats, hook, unsubscribe,
    get socket() { return MockWebSocket.instances.at(-1)!; },
    /** The connection the phone makes next. Without sessions it is only greeted. */
    async accept(rows?: Record<string, unknown>[], news: Record<string, unknown>[] = []) {
      for (let second = 0; second < 90 && app.socket.readyState !== MockWebSocket.CONNECTING; second++) jest.advanceTimersByTime(1000);
      const { socket } = app, send = socket.send.bind(socket);
      // A live service answers pings.
      socket.send = (raw: string) => { send(raw); if (JSON.parse(raw).type === 'ping') setTimeout(() => socket.message({ type: 'pong' }), 0); };
      authenticate(socket);
      if (rows) app.socket.message({ type: 'snapshot', sessions: rows, events: [], capabilities: {} });
      await flush();
      for (const id of new Set(news.map(event => event.stream_id as string))) await app.loaded(id, news.filter(event => event.stream_id === id));
    },
    /** The history of a chat, read as its screen does. A code refuses it. */
    async loaded(streamId: string, news: Record<string, unknown>[], error_code?: string) {
      const reading = stream.requestStreamEvents(streamId, 50, { purpose: 'mount-fetch', force: true } as never).catch(() => undefined);
      await flush();
      const { request_id, session_generation } = app.socket.frames('request_stream_events').filter(frame => frame.stream_id === streamId).at(-1)!;
      app.socket.message(error_code ? { type: 'request_stream_events.error', request_id, stream_id: streamId, session_generation, error_code, error: error_code }
        : { type: 'request_stream_events.ok', request_id, stream_id: streamId, session_generation, events: news, complete: true });
      await reading;
    },
    /** The whole list, or the filtered one. */
    async listed(rows: ThreadOverview[], filtered = false, error_code?: string) {
      const { voiceScopeHash } = require('../../src/services/voiceTakeStore') as typeof import('../../src/services/voiceTakeStore');
      const { serverIdentity, credentialId } = stream.voiceTransportSnapshot();
      const on = list.connect('fixture', false, () => true);
      const leave = list.enter(on, list.ticket());
      await list.read(on, voiceScopeHash({ serverIdentity, credentialId: credentialId! }),
        async () => { if (error_code) throw Object.assign(new Error(error_code), { code: error_code }); return { type: 'thread_ledger.thread.list.ok', threads: rows, ...(filtered && { view: 'open_attention' }) }; });
      leave();
    },
    /** The service's own word on a thread, as its screen accepts it. */
    shown(thread: string, chat?: { stream_id: string; generation: string }) {
      chats.enter('fixture');
      chats.keep(chats.ticket(), 'fixture', thread, { thread_id: thread, chat } as never);
    },
    /** iOS tells the app that it leaves the front or comes back. */
    turn(state: string) {
      AppState.currentState = phone.state = state;
      for (const [, listener] of appState.mock.calls) (listener as (state: string) => void)(state);
    },
    end() { unsubscribe(); for (const socket of MockWebSocket.instances) socket.close(); stream.__resetPentacleStreamForTests(); appState.mockRestore(); },
  };
  if (sessions) await app.accept(sessions, events);
  return app;
}
export const onDisk = () => mockDisk.get(FILE)?.toString('utf8') ?? '';
