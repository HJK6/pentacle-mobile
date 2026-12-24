// Drives the real stream service over a fake socket, as an open chat does.
type StreamModule = typeof import('../../src/services/pentacleStream');
type CoreModule = typeof import('pentacle-chat-core');
type Frame = Record<string, any>;

export const CHAT_ID = 'hosta:worker';
export const CHAT_START = '2026-12-20T12:00:00.000Z';

export class ChatSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  static instances: ChatSocket[] = [];

  readyState = ChatSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string; wasClean: boolean }) => void) | null = null;

  constructor(public url: string) {
    ChatSocket.instances.push(this);
  }

  send(message: string) {
    this.sent.push(message);
    // A live service answers pings, so a quiet connection stays open.
    if (JSON.parse(message).type === 'ping') setTimeout(() => this.message({ type: 'pong' }), 0);
  }

  close() {
    this.readyState = ChatSocket.CLOSED;
    this.onclose?.({ code: 1006, reason: '', wasClean: false });
  }

  open() {
    this.readyState = ChatSocket.OPEN;
    this.onopen?.();
  }

  message(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  frames(type: string): Frame[] {
    return this.sent.map((message) => JSON.parse(message)).filter((frame) => frame.type === type);
  }
}

export function chatSession(over: Frame = {}): Frame {
  return {
    stream_id: CHAT_ID, host: 'hosta', provider: 'codex', session_name: 'worker', last_event_at: CHAT_START,
    last_text: '', last_kind: '', draft: '', pending: false, working: false, online: true,
    session_generation: 'g1', bootstrap_state: 'ready', ...over,
  };
}

export function chatEvent(daemon_seq: number, kind: string, text: string, over: Frame = {}): Frame {
  return {
    daemon_seq, kind, text, stream_id: CHAT_ID, host: 'hosta', provider: 'codex', session_name: 'worker',
    session_id: CHAT_ID, timestamp: new Date(Date.parse(CHAT_START) + daemon_seq * 10).toISOString(), ...over,
  };
}

export async function settle() {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
}

export function connectChat(sessions: Frame[] = [chatSession()]) {
  jest.resetModules();
  ChatSocket.instances = [];
  global.WebSocket = ChatSocket as unknown as typeof WebSocket;
  const stream = require('../../src/services/pentacleStream') as StreamModule;
  const core = require('pentacle-chat-core') as CoreModule;
  const release = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  const chat = {
    stream,
    core,
    release,
    socket: ChatSocket.instances[0],
    state: () => stream.getPentacleStreamState(),
    slice: () => stream.selectStreamSlice(stream.getPentacleStreamState(), CHAT_ID, { visibleCount: 'all' }),
    rows: () => core.selectSessionDetail(stream.getPentacleStreamState(), CHAT_ID, {
      visibleCount: 'all', includeDraft: false,
    })?.transcriptItems ?? [],
    seqs: () => stream.getPentacleStreamState().events
      .filter((event) => event.stream_id === CHAT_ID && Number.isFinite(event.daemon_seq))
      .map((event) => event.daemon_seq)
      .sort((left, right) => left - right),
    // The condition the session screen uses for an ordinary chat.
    showsWorking: () => Boolean(chat.slice().session?.working) || chat.slice().turn.phase === 'working',
    listStatus: () => core.selectChatList(stream.getPentacleStreamState())
      .find((row) => row.streamId === CHAT_ID)?.status,
    inventory: (...rows: Frame[]) => chat.socket.message({ type: 'session.inventory', sessions: rows }),
    snapshot: (...rows: Frame[]) => chat.socket.message({ type: 'snapshot', sessions: rows }),
    live: (event: Frame, wait = 500) => {
      chat.socket.message({ type: 'chat.event', event });
      jest.advanceTimersByTime(wait);
    },
    reconnect: () => {
      const previous = chat.socket;
      previous.close();
      jest.advanceTimersByTime(1000);
      chat.socket = ChatSocket.instances.at(-1) as ChatSocket;
      expect(chat.socket).not.toBe(previous);
      chat.socket.open();
    },
  };
  chat.socket.open();
  chat.snapshot(...sessions);
  chat.inventory(...sessions);
  return chat;
}
