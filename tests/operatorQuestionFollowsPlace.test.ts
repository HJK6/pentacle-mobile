// spec_pentacle__operator_question_follows_place_2026_12 — RED reproduction.
// The daemon moves an open question to the successor seat on handoff
// (transfer_open_questions_for_handoff) without changing created_at/updated_at
// and sends one live `notification` frame. A phone that was offline at the move
// reconnects with a summary snapshot (newest 20 open) that lacks the card, then
// reads `prompt.list` whose row names the successor. The tap target must be the
// successor, never the closed predecessor.

jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({
  getDefaultPentacleWsUrl: () => 'ws://default.example/ws',
}));
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn().mockResolvedValue(null), setItemAsync: jest.fn() }));
jest.mock('../src/services/pentacleAssets', () => ({
  useSessionReports: () => [], reportUnreadCount: () => 0, listReports: jest.fn(), isReportSessionClosed: () => false,
}));

import type { PentacleNotification, PentacleSessionSummary } from 'pentacle-chat-core';
import { selectVisibleChatList } from '../app/(tabs)/chats';
import { selectQuestionItems } from '../app/(tabs)/unified';
import { agentQuestionSurfaceStreamId } from '../src/services/agentQuestionNotifications';

type MockSocketEvent = { data?: string };

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: MockSocketEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event?: { code?: number; reason?: string; wasClean?: boolean }) => void) | null = null;

  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }

  send(message: string) {
    this.sent.push(message);
  }

  close(code?: number, reason?: string) {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code, reason, wasClean: false });
  }

  closeFromServer(code = 1006, reason = 'network_drop') {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code, reason, wasClean: false });
  }

  open() {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
  }

  message(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

function loadStream() {
  jest.resetModules();
  MockWebSocket.instances = [];
  global.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  return require('../src/services/pentacleStream') as typeof import('../src/services/pentacleStream');
}

// Ids of the real case; no question text.
const OLD = 'host-a:v2-bb56dfbd';
const NEW = 'host-a:v2-a90461e7';
const QUESTION_ID = 'q-a1d49417-de6d-4ddc-bd65-e01ab6745e26';
const NOTIFICATION_ID = '18c1a355-ffee-4765-8443-8dcce712a7c2';
const ASKED_AT = '2026-12-11T17:49:28.467494Z';

// What the daemon serializes before and after the move: same id, same
// created_at/updated_at, only the seat differs.
function card(seat: string): PentacleNotification {
  return {
    notification_id: NOTIFICATION_ID,
    created_at: ASKED_AT,
    updated_at: ASKED_AT,
    producer: 'agent_question.v1',
    severity: 'info',
    title: 'Question',
    body: 'Question body',
    dedup_key: null,
    state: 'open',
    actions: [],
    resolution: null,
    ttl_seconds: null,
    expires_at: null,
    resolved_at: null,
    answer_to_stream_id: seat,
    question: {
      question_id: QUESTION_ID, producer_stream_id: seat, response_mode: 'free_text',
      options: [], state: 'open', answer: null,
    },
  } as unknown as PentacleNotification;
}

// A `prompt.list` row as list_agent_questions returns it after the move.
function row(seat: string) {
  return {
    question_id: QUESTION_ID, notification_id: NOTIFICATION_ID, producer_stream_id: seat, state: 'open',
    created_at: ASKED_AT, updated_at: ASKED_AT, snoozed_until: null,
    envelope: { response_mode: 'free_text', title: 'Question', body: 'Question body' },
  };
}

// One of the 59 newer open cards that fill the summary page instead.
function newer(index: number): PentacleNotification {
  return {
    ...card('host-a:v2-other'),
    notification_id: `newer-${index}`,
    created_at: '2026-12-12T05:00:00.000Z',
    updated_at: '2026-12-12T05:00:00.000Z',
    question: { ...card('host-a:v2-other').question!, question_id: `q-newer-${index}` },
  } as PentacleNotification;
}

function session(streamId: string): PentacleSessionSummary {
  return {
    stream_id: streamId, host: 'host-a', provider: 'claude', session_name: streamId.split(':')[1],
    title: streamId, last_event_at: '2026-12-12T05:00:00.000Z', last_text: '', last_kind: 'ASSIST',
    draft: '', pending: false, online: true,
  } as unknown as PentacleSessionSummary;
}

function frames(socket: MockWebSocket) {
  return socket.sent.map((frame) => JSON.parse(frame));
}

function latest(socket: MockWebSocket, type: string) {
  return frames(socket).findLast((frame) => frame.type === type && !frame.notification_ids);
}

function lookups(socket: MockWebSocket) {
  return frames(socket).filter((frame) => frame.type === 'notification.list' && frame.notification_ids);
}

// Answers every by-id lookup the way the daemon would: with the moved card.
async function answerLookups(socket: MockWebSocket) {
  for (const lookup of lookups(socket)) {
    socket.message({
      type: 'notification.list.ok', request_id: lookup.request_id,
      notifications: lookup.notification_ids.includes(NOTIFICATION_ID) ? [card(NEW)] : [],
    });
  }
  await jest.advanceTimersByTimeAsync(0);
}

function held(stream: ReturnType<typeof loadStream>) {
  return stream.getPentacleStreamState().notifications.find((n) => n.notification_id === NOTIFICATION_ID);
}

// Every tap surface: the held card's seat, the chat-list row and the Questions item.
function tapTargets(stream: ReturnType<typeof loadStream>) {
  const state = stream.getPentacleStreamState();
  const record = held(stream);
  const chatRows = selectVisibleChatList(state).map((item) => item.streamId);
  const sessionsByStream = Object.fromEntries(state.sessions.map((s) => [s.stream_id, s]));
  const questionItem = selectQuestionItems(state.notifications, sessionsByStream)
    .find((item) => item.id === NOTIFICATION_ID);
  return {
    cardSeat: record ? agentQuestionSurfaceStreamId(record) : null,
    chatListHasOld: chatRows.includes(OLD),
    questionsTap: questionItem?.streamId ?? null,
  };
}

// The phone learned the card while the asker was open and holds it.
async function holdCardOnOldSeat() {
  const stream = loadStream();
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  const first = MockWebSocket.instances[0];
  first.open();
  first.message({ type: 'snapshot', sessions: [session(OLD)], events: [], notifications: [card(OLD)] });
  first.message({ type: 'prompt.list.ok', request_id: latest(first, 'prompt.list').request_id, questions: [row(OLD)] });
  await answerLookups(first);
  expect(agentQuestionSurfaceStreamId(held(stream)!)).toBe(OLD);
  return { stream, first, unsubscribe };
}

// Reconnect after the move: the predecessor is closed (absent from inventory)
// and the summary page holds 20 newer open cards, not this one.
// `seat` null: the complete read no longer lists the question.
async function reconnectAfterMove(stream: ReturnType<typeof loadStream>, first: MockWebSocket, seat: string | null = NEW) {
  first.closeFromServer();
  jest.advanceTimersByTime(1000);
  const second = MockWebSocket.instances.at(-1) as MockWebSocket;
  expect(second).not.toBe(first);
  second.open();
  const summaryPage = Array.from({ length: 20 }, (_, i) => newer(i));
  second.message({ type: 'snapshot', sessions: [session(seat ?? NEW)], events: [], notifications: summaryPage });
  const complete = latest(second, 'prompt.list');
  expect(complete).toMatchObject({ open: true });
  second.message({
    type: 'prompt.list.ok', request_id: complete.request_id,
    questions: [...(seat ? [row(seat)] : []), ...summaryPage.map((n) => ({ ...row('host-a:v2-other'), question_id: n.question!.question_id, notification_id: n.notification_id }))],
  });
  await answerLookups(second);
  return second;
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

test('offline at the move: after reconnect every tap surface opens the successor', async () => {
  const { stream, first, unsubscribe } = await holdCardOnOldSeat();
  try {
    await reconnectAfterMove(stream, first);
    expect(tapTargets(stream)).toEqual({ cardSeat: NEW, chatListHasOld: false, questionsTap: NEW });
  } finally {
    unsubscribe();
  }
});

test('connected at the move: the live frame retargets the card and it survives a reconnect', async () => {
  const { stream, first, unsubscribe } = await holdCardOnOldSeat();
  try {
    first.message({ type: 'notification', notification: card(NEW) });
    // The predecessor closes four seconds after the move.
    first.message({ type: 'session.inventory', sessions: [session(NEW)] });
    expect(tapTargets(stream)).toEqual({ cardSeat: NEW, chatListHasOld: false, questionsTap: NEW });
    await reconnectAfterMove(stream, first);
    expect(tapTargets(stream)).toEqual({ cardSeat: NEW, chatListHasOld: false, questionsTap: NEW });
  } finally {
    unsubscribe();
  }
});

test('offline at the move: an Updates backfill page that contains the card repairs it', async () => {
  const { stream, first, unsubscribe } = await holdCardOnOldSeat();
  try {
    const second = await reconnectAfterMove(stream, first);
    const page = stream.listNotifications({ limit: 100 });
    second.message({ type: 'notification.list.ok', request_id: latest(second, 'notification.list').request_id, notifications: [card(NEW)] });
    await page;
    expect(tapTargets(stream)).toEqual({ cardSeat: NEW, chatListHasOld: false, questionsTap: NEW });
  } finally {
    unsubscribe();
  }
});

function lookedUpIds(socket: MockWebSocket) {
  return lookups(socket).flatMap((lookup) => lookup.notification_ids as string[]);
}

test('offline at the move: the held card is looked up once, by id', async () => {
  const { stream, first, unsubscribe } = await holdCardOnOldSeat();
  try {
    const second = await reconnectAfterMove(stream, first);
    expect(lookedUpIds(second).filter((id) => id === NOTIFICATION_ID)).toHaveLength(1);
  } finally {
    unsubscribe();
  }
});

test('a held card whose seat already matches is not looked up on reconnect', async () => {
  const { stream, first, unsubscribe } = await holdCardOnOldSeat();
  try {
    const second = await reconnectAfterMove(stream, first, OLD);
    expect(lookedUpIds(second)).not.toContain(NOTIFICATION_ID);
    expect(held(stream) && agentQuestionSurfaceStreamId(held(stream)!)).toBe(OLD);
  } finally {
    unsubscribe();
  }
});

test('a held open card that the complete read no longer lists does not stay open', async () => {
  const { stream, first, unsubscribe } = await holdCardOnOldSeat();
  try {
    await reconnectAfterMove(stream, first, null);
    expect(held(stream)).toBeUndefined();
    expect(tapTargets(stream)).toEqual({ cardSeat: null, chatListHasOld: false, questionsTap: null });
  } finally {
    unsubscribe();
  }
});
