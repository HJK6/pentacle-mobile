// Public synthetic fixtures preserve the reviewed notification-answer wire shapes.
import { readFileSync } from 'node:fs';
import {
  answerClock,
  assembleChatRows,
  formatNotificationAnswerTellItem,
  resolvedDurableQuestionProjections,
} from '../app/pentacle/session/[streamId]';
import { buildDurableQuestionAnswerText } from '../src/services/agentQuestionNotifications';
import { isSessionSending, selectSessionDetail } from 'pentacle-chat-core';
import { voiceTakeRow, type VoiceTake } from '../src/services/voiceDelivery';
import { selectSessionShellSlice } from '../src/services/pentacleStream';
import { selectChatOpenLoadState } from '../src/services/chatOpenLoadState';
import type { PentacleSessionSummary, PentacleTranscriptItem } from 'pentacle-chat-core';

jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(),
  getItemAsync: jest.fn().mockResolvedValue(null),
  setItemAsync: jest.fn(),
}));

const NOTIFICATION_ID = '00000000-0000-4000-8000-000000000001';

// Synthetic notification-answer fixture.
const LIVE_NOTICE = [
  `[pentacle-notice:notification-answer-${NOTIFICATION_ID}]`,
  '[notification.answer]',
  `notification_id=${NOTIFICATION_ID}`,
  'answer=continue',
  'choice=True',
  'by=operator',
].join('\n');

const RAW_MARKER_RE = /\[pentacle-notice|\[notification\.answer\]|notification_id=|"type":"notification\.answer"/;

// The detail echo the daemon replays into the producer's own stream: a USER bubble carrying the
// raw notice text. This is what the transcript feeds through formatNotificationAnswerTellItem.
function detailNoticeEcho(id: string, text: string): PentacleTranscriptItem {
  return {
    id,
    timestampLabel: '',
    label: 'You',
    tone: 'user',
    provider: 'codex',
    source: 'chat',
    text,
    kind: 'USER',
    isUser: true,
    eventCase: 'user-message',
    displayRule: 'bubble:user',
  };
}

// Mirrors the SessionQuestionAnswerProjection shape the real transcriptData iterates (source is the
// 'pane' | 'durable' union, so the pane-vs-durable guards below are exercised as in the product).
type AnswerProjection = {
  key: string;
  source: 'pane' | 'durable';
  attemptId: number;
  notificationId: string;
  childCount: number;
  answeredAt: string;
  pending: boolean;
  text: string;
};

// The authoritative resolved-notification projection (built from the durable notification, one per
// answerable child). childCount=1 => the single answer fully covers the notification.
function authoritativeProjection(): AnswerProjection {
  return {
    key: `durable:${NOTIFICATION_ID}:q-primary`,
    source: 'durable',
    attemptId: 0,
    notificationId: NOTIFICATION_ID,
    childCount: 1,
    answeredAt: '2026-09-17T14:33:20.000Z',
    pending: false,
    text: buildDurableQuestionAnswerText({
      notificationId: NOTIFICATION_ID,
      actionKind: 'answered',
      selections: ['continue'],
    }),
  };
}

// Assemble via the REAL screen helper the transcriptData memo calls — NOT a reproduced pipeline —
// so the test exercises the exact code that builds the rendered FlatList. The delegation guard at
// the bottom pins the memo to this helper, so a regression that bypasses or overwrites the
// filtering cannot leave the test green (the cycle-1 evidence hole).
function assemble(input: {
  detail: PentacleTranscriptItem[];
  authoritative: AnswerProjection[];
  local?: Record<string, AnswerProjection>;
  eventTimestamps?: Map<string, string>;
}): PentacleTranscriptItem[] {
  const { detail, authoritative, local = {}, eventTimestamps = new Map<string, string>() } = input;
  return assembleChatRows({authoritative, projections:local, events:detail, timestamps:eventTimestamps});
}

function answerRows(rows: PentacleTranscriptItem[]) {
  return rows.filter((row) => row.displayRule === 'activity:question');
}

function rawRows(rows: PentacleTranscriptItem[]) {
  return rows.filter((row) => RAW_MARKER_RE.test(row.text));
}

test('a resolved answer stays single while summary fallback precedes its durable transcript echo', () => {
  const projection = authoritativeProjection();
  const streamId = 'hostc:answer-transition';
  const event = {
    daemon_seq: 501, host: 'hostc', provider: 'codex', session_id: 'answer-transition',
    session_name: 'answer-transition', stream_id: streamId,
    timestamp: projection.answeredAt, kind: 'USER' as const, text: projection.text,
  };
  const base = {
    connected: true, connecting: false, events: [], drafts: {}, hosts: {}, machineStats: {},
    sessions: [{ ...event, last_event_at: event.timestamp, last_text: event.text, last_kind: 'USER', draft: '', pending: false, working: false, online: true }],
    updates: [], notifications: [],
  };
  const stages = [
    { name: 'summary before notification', state: base, authoritative: [] },
    { name: 'resolved notification before echo', state: base, authoritative: [projection] },
    { name: 'durable echo caught up', state: { ...base, events: [event] }, authoritative: [projection] },
  ];
  for (const stage of stages) {
    const detail = selectSessionDetail(stage.state, streamId, { includeTools: false, visibleCount: 'all' });
    expect(detail).toBeTruthy();
    const rows = assemble({ detail: detail!.transcriptItems, authoritative: stage.authoritative });
    expect({ stage: stage.name, cards: answerRows(rows).map((row) => row.text) }).toEqual({ stage: stage.name, cards: ['Operator answered: continue'] });
  }
});

function summaryDetail(text: string, streamId: string) {
  return selectSessionDetail({
    connected: true, connecting: false, events: [], drafts: {}, hosts: {}, machineStats: {},
    sessions: [{ stream_id: streamId, host: 'hostc', provider: 'codex', session_name: 'summary-answer',
      last_event_at: '2026-09-17T14:33:20.000Z', last_text: text, last_kind: 'USER',
      draft: '', pending: false, working: false, online: true }],
    updates: [], notifications: [],
  }, streamId, { includeTools: false, visibleCount: 'all' })!;
}

test('equal answer text from another notification survives a warm fallback cache', () => {
  const first = authoritativeProjection();
  const streamId = 'hostc:answer-warm-cache';
  expect(summaryDetail(first.text, streamId).transcriptItems[0].notificationId).toBe(NOTIFICATION_ID);
  const secondId = '00000000-0000-4000-8000-000000000002';
  const second = summaryDetail(buildDurableQuestionAnswerText({
    notificationId: secondId, actionKind: 'answered', selections: ['continue'],
  }), streamId);
  expect(second.transcriptItems[0].notificationId).toBe(secondId);
  expect(answerRows(assemble({ detail: second.transcriptItems, authoritative: [first] }))).toHaveLength(2);
});

test('partial coverage preserves the fallback answer and identity-free prose is never suppressed', () => {
  const projection = authoritativeProjection();
  const partial = summaryDetail(projection.text, 'hostc:partial-answer-fallback');
  expect(answerRows(assemble({ detail: partial.transcriptItems, authoritative: [{ ...projection, childCount: 2 }] }))).toHaveLength(2);
  const prose = summaryDetail('Operator answered: continue', 'hostc:ordinary-answer-prose');
  const rows = assemble({ detail: prose.transcriptItems, authoritative: [projection] });
  expect(rows).toHaveLength(2);
  expect(rows.some((row) => row.displayRule === 'bubble:user' && row.text === 'Operator answered: continue')).toBe(true);
});

test('the native staged fixture reaches every real selector and durable-projection state', () => {
  const fixture = JSON.parse(readFileSync('test/e2e/fixtures/scripted_daemon/answer_fallback_reconcile.json', 'utf8'));
  const projections = resolvedDurableQuestionProjections(fixture.resolved_notification);
  expect(projections).toHaveLength(1);
  expect(projections[0].key).toBe('durable:answer-reconcile-notification:answer-reconcile-question');
  const base = { connected: true, connecting: false, drafts: {}, hosts: {}, machineStats: {}, updates: [], notifications: [], ...fixture.snapshot };
  const streamId = fixture.snapshot.sessions[0].stream_id;
  const shell = selectSessionShellSlice({ ...base, eventBucketsByStream: {
    [streamId]: { events: fixture.snapshot.events, request: { status: 'ready' } },
  } } as any, streamId);
  expect(selectChatOpenLoadState({ ...shell, preview: Boolean(shell.preview) }).list).toBe('authoritative');
  for (const [events, authoritative] of [[fixture.snapshot.events, []], [fixture.snapshot.events, projections], [[...fixture.snapshot.events, fixture.echo], projections]] as const) {
    const detail = selectSessionDetail({ ...base, events }, streamId, { includeTools: false, visibleCount: 'all' });
    const rows = assembleChatRows({authoritative:[...authoritative], events:detail!.transcriptItems});
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toBe('Operator answered: Keep one answer.');
  }
});

test('AC2: the live notice echo + authoritative projection assemble to exactly one card, zero raw markers', () => {
  const rows = assemble({
    detail: [detailNoticeEcho('echo-1', LIVE_NOTICE)],
    authoritative: [authoritativeProjection()],
  });

  // Exactly one answer card survives — the authoritative "Operator answered" row.
  expect(answerRows(rows)).toHaveLength(1);
  expect(answerRows(rows)[0].eventCase).toBe('agent-question-answer');
  expect(answerRows(rows)[0].notificationId).toBe(NOTIFICATION_ID);
  // No row leaks the raw transport bytes.
  expect(rawRows(rows)).toEqual([]);
  // And no raw `bubble:user` echo of the notice survives at all.
  expect(rows.some((row) => row.displayRule === 'bubble:user' && RAW_MARKER_RE.test(row.text))).toBe(false);
});

test('AC2: a repeated echo of the same notice still assembles to a single card', () => {
  const rows = assemble({
    detail: [detailNoticeEcho('echo-1', LIVE_NOTICE), detailNoticeEcho('echo-2', LIVE_NOTICE)],
    authoritative: [authoritativeProjection()],
  });

  expect(answerRows(rows)).toHaveLength(1);
  expect(rawRows(rows)).toEqual([]);
});

test('AC2: suppression survives a remount with the transient local projection map cleared', () => {
  // On remount the in-memory questionAnswerProjections map is empty; suppression must key on the
  // notice bytes + the authoritative projection, NOT the transient local map.
  const rows = assemble({
    detail: [detailNoticeEcho('echo-1', LIVE_NOTICE)],
    authoritative: [authoritativeProjection()],
    local: {},
  });

  expect(answerRows(rows)).toHaveLength(1);
  expect(rawRows(rows)).toEqual([]);
});

test('AC2: a differing-key local durable projection is deduped against the authoritative card', () => {
  // The optimistic local projection was built with a child index while the authoritative one used
  // the durable questionId, so authoritativeKeys misses it; the fully-covered notification filter
  // must still drop the duplicate "Operator answered" card (spec AC2, product edit #3).
  const local = {
    'local-key': {
      ...authoritativeProjection(),
      key: `durable:${NOTIFICATION_ID}:0`,
    },
  };
  const rows = assemble({
    detail: [detailNoticeEcho('echo-1', LIVE_NOTICE)],
    authoritative: [authoritativeProjection()],
    local,
  });

  expect(answerRows(rows)).toHaveLength(1);
  expect(rawRows(rows)).toEqual([]);
});

test('AC2: PARTIAL coverage (one of two children projected) does NOT suppress the echo at the screen', () => {
  // A two-child notification with only one authoritative projection is NOT fully covered. The echo
  // carries no child identity, so suppressing it could hide the only representation of the second
  // child's answer — it must survive on screen alongside the one authoritative card. Over-showing
  // is recoverable; hiding is not. (Cycle-1 coverage gap: the screen was only exercised at
  // childCount=1.)
  const partialAuthoritative = { ...authoritativeProjection(), childCount: 2 };
  const rows = assemble({
    detail: [detailNoticeEcho('echo-1', LIVE_NOTICE)],
    authoritative: [partialAuthoritative],
  });

  // Two answer rows: the authoritative card AND the un-suppressed (normalized, non-raw) echo.
  expect(answerRows(rows)).toHaveLength(2);
  expect(rawRows(rows)).toEqual([]);
  // The echo survived — every answer row is for this notification, none is a raw bubble.
  expect(answerRows(rows).every((row) => row.notificationId === NOTIFICATION_ID)).toBe(true);
});

test('AC2: suppression is by notification identity, never by text (same text, different id survives)', () => {
  // Two echoes with BYTE-IDENTICAL answer text but different notification ids; only notification A
  // is authoritatively covered. A's echo is suppressed; B's — same text, uncovered — must survive.
  // This pins the never-by-text invariant at the screen layer (cycle-1 finding on the projectionTexts
  // filter: that guard is a narrow pending same-device suppression, not the cross-answer dedup).
  const OTHER_ID = '00000000-0000-4000-8000-000000000002';
  const noticeB = [
    `[pentacle-notice:notification-answer-${OTHER_ID}]`,
    '[notification.answer]',
    `notification_id=${OTHER_ID}`,
    'answer=continue',
    'choice=True',
    'by=operator',
  ].join('\n');

  const rows = assemble({
    detail: [detailNoticeEcho('echo-a', LIVE_NOTICE), detailNoticeEcho('echo-b', noticeB)],
    authoritative: [authoritativeProjection()], // covers A only
  });

  expect(rawRows(rows)).toEqual([]);
  // Exactly two answer rows: A's authoritative card + B's surviving echo (never dropped by text).
  expect(answerRows(rows)).toHaveLength(2);
  expect(answerRows(rows).some((row) => row.notificationId === NOTIFICATION_ID)).toBe(true);
  expect(answerRows(rows).some((row) => row.notificationId === OTHER_ID)).toBe(true);
});

test('AC2: a reconnect replay of the echo does not resurrect the raw notice', () => {
  // First assembly (live), then a reconnect replays the same detail echo. Neither pass leaks raw
  // markers nor adds a second card.
  const first = assemble({
    detail: [detailNoticeEcho('echo-1', LIVE_NOTICE)],
    authoritative: [authoritativeProjection()],
  });
  expect(answerRows(first)).toHaveLength(1);

  const replayed = assemble({
    detail: [detailNoticeEcho('echo-1', LIVE_NOTICE), detailNoticeEcho('echo-1-replay', LIVE_NOTICE)],
    authoritative: [authoritativeProjection()],
  });
  expect(answerRows(replayed)).toHaveLength(1);
  expect(rawRows(replayed)).toEqual([]);
});

test('AC2: formatNotificationAnswerTellItem recognises the wrapper-prefixed live notice', () => {
  // The specific regression: the wrapper line must not defeat recognition. RED at 3bb888c9
  // (local parser required the first line to be `[notification.answer]`); GREEN here.
  const formatted = formatNotificationAnswerTellItem(detailNoticeEcho('echo-1', LIVE_NOTICE));
  expect(formatted.eventCase).toBe('agent-question-answer');
  expect(formatted.notificationId).toBe(NOTIFICATION_ID);
  expect(formatted.displayRule).toBe('activity:question');
  expect(RAW_MARKER_RE.test(formatted.text)).toBe(false);
});

// --- isSessionSending (header-symptom) oracle, exact live bytes for THIS notification ------------
// The "header stuck sending" symptom is driven by the chat-core isSessionSending selector. The
// store reconciliation is also covered verbatim in tests/questionAnswerNoticeReconcile.test.ts;
// this asserts it for the 95e32c18 continue/choice=True bytes exercised above.

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];
  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data?: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event?: { code?: number; reason?: string; wasClean?: boolean }) => void) | null = null;
  constructor(public url: string) { MockWebSocket.instances.push(this); }
  send(message: string) { this.sent.push(message); }
  close() { this.readyState = MockWebSocket.CLOSED; this.onclose?.({ wasClean: false }); }
  open() { this.readyState = MockWebSocket.OPEN; this.onopen?.(); }
  message(payload: unknown) { this.onmessage?.({ data: JSON.stringify(payload) }); }
}

const STREAM_ID = 'beta:v2-d77b62f9';

function producerSession(): PentacleSessionSummary {
  return {
    stream_id: STREAM_ID,
    host: 'beta',
    provider: 'codex',
    session_name: 'd77b62f9',
    last_event_at: '2026-09-17T14:33:19.000Z',
    last_text: '',
    last_kind: '',
    draft: '',
    pending: false,
    working: false,
    online: true,
  };
}

test('AC1/AC6: the live continue-answer notice clears "sending" for this notification', () => {
  jest.useFakeTimers({ now: Date.parse('2026-09-17T14:33:20.000Z') });
  jest.resetModules();
  MockWebSocket.instances = [];
  global.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  const stream = require('../src/services/pentacleStream') as typeof import('../src/services/pentacleStream');
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  const socket = MockWebSocket.instances[0];
  socket.open();
  socket.message({ type: 'session.inventory', sessions: [producerSession()] });

  const optimisticId = stream.beginOptimisticQuestionAnswer({
    streamId: STREAM_ID,
    text: buildDurableQuestionAnswerText({ notificationId: NOTIFICATION_ID, actionKind: 'answered', selections: ['continue'] }),
    notificationId: NOTIFICATION_ID,
  });
  stream.queueOptimisticQuestionAnswer(optimisticId);
  expect(isSessionSending(stream.getPentacleStreamState(), STREAM_ID)).toBe(true);

  socket.message({
    type: 'chat.event',
    event: {
      daemon_seq: 452259425,
      host: 'beta',
      provider: 'codex',
      session_id: STREAM_ID,
      session_name: 'd77b62f9',
      stream_id: STREAM_ID,
      timestamp: '2026-09-17T14:33:21.000Z',
      kind: 'USER',
      text: LIVE_NOTICE,
    },
  });

  const state = stream.getPentacleStreamState();
  expect(isSessionSending(state, STREAM_ID)).toBe(false);
  expect(state.optimisticSends?.[optimisticId]).toBeUndefined();
  const userEvents = state.events.filter((e) => e.stream_id === STREAM_ID && String(e.kind).toUpperCase() === 'USER');
  expect(userEvents).toHaveLength(1);

  unsubscribe();
  jest.clearAllTimers();
});

// --- Source-wiring guard: pin the real transcriptData memo to the pipeline reproduced above ------

test('screen assembly interleaves a retained voice take by createdAt', () => {
  const chat = (id: string, timestamp: string) => ({...detailNoticeEcho(id, 'chat'), timestamp});
  const take = {recordingId: 'retained-take', createdAt: Date.parse('2026-10-17T05:15:00Z'), durationS: 3} as VoiceTake;
  const rows = assembleChatRows({events:[
    chat('10', '2026-10-17T05:10:00Z'), chat('20', '2026-10-17T05:20:00Z'),
  ], takes:[take]});
  expect(rows.map(row => row.id)).toEqual(['20', 'voice:retained-take', '10']);
  expect(rows[1].timestamp).toBe('2026-10-17T05:15:00.000Z');
});

test('a retained voice take shows one transcript from receipt acceptance through provider queueing', () => {
  const optimisticId = 'voice-send-row';
  const take = {recordingId: 'retained-take', createdAt: 1, durationS: 3, manifest:{dispatchIntent:{optimisticId}}} as VoiceTake;
  const spoken = 'The provider is holding this message.';
  const attachments = [{ key: 'a'.repeat(64), mime: 'image/jpeg' }];
  const accepted: PentacleTranscriptItem = {
    ...detailNoticeEcho(optimisticId, spoken), optimisticId, attachments, pending: true,
    voice: {duration_s:take.durationS}, sendState: 'sending', receiptCaption: 'sending',
  };
  const assemble = (items: PentacleTranscriptItem[], takes: VoiceTake[]) =>
    assembleChatRows({events:items, takes});

  expect(assemble([{ ...accepted, text: '' }], [take])).toHaveLength(1);
  expect(assemble([accepted], [take])).toEqual([expect.objectContaining({
    id: 'voice:retained-take', text: spoken, attachments,
  })]);
  const queued = { ...accepted, receiptCaption: 'queued' as const };
  expect(assemble([queued], [take])).toEqual([queued]);
  expect(assemble([queued], [])).toEqual([queued]);
});

test('an accepted retained voice timestamp outside Date range cannot crash screen assembly', () => {
  const take = {recordingId: 'retained-invalid-date', createdAt: 8700000000000000, durationS: 3} as VoiceTake;
  expect(() => voiceTakeRow(take)).not.toThrow();
  const row = voiceTakeRow(take);
  expect(row.timestamp).toBeUndefined();
  expect(assembleChatRows({events:[], takes:[take]}).map(item => item.id))
    .toEqual(['voice:retained-invalid-date']);
});

test('restored answers interleave without a separate event timestamp lookup', () => {
  const projection = {...authoritativeProjection(), answeredAt: '2026-10-17T05:48:00Z'};
  const chat = (id: string, timestamp: string) => ({...detailNoticeEcho(id, 'chat'), timestamp});
  const rows = assembleChatRows({authoritative:[projection], events:[
    chat('10', '2026-10-17T06:26:00Z'), chat('11', '2026-10-17T06:26:20Z'),
  ]});
  expect(rows.map(row => row.timestamp)).toEqual([
    '2026-10-17T06:26:20Z', '2026-10-17T06:26:00Z', '2026-10-17T05:48:00Z',
  ]);
});

test('a late question echo cannot anchor an old answer below a newer message', () => {
  const projection = {...authoritativeProjection(), answeredAt: '2026-10-17T05:48:00Z'};
  const echo = {...detailNoticeEcho('12', LIVE_NOTICE), timestamp: '2026-10-17T05:48:00Z'};
  const newer = {...detailNoticeEcho('10', 'newer message'), timestamp: '2026-10-17T06:26:00Z'};
  const rows = assembleChatRows({authoritative:[projection], events:[newer, echo]});
  expect(rows.map(row => row.timestamp)).toEqual(['2026-10-17T06:26:00Z', '2026-10-17T05:48:00Z']);
});

test('two sends of a thread keep the order of their taps while the first one is accepted', () => {
  const send = (requestId: string, second: number, state?: string) => ({ kind: 'thread_intent', transportStarted: true, state,
    createdAt: Date.parse('2026-12-29T09:00:00Z') + second * 1000,
    intent: { threadId: 'thread', requestId, protocol: 'composite_v2', input: requestId } });
  const shown = (...intents: unknown[]) => assembleChatRows({ ledger: { messages: [], intents } } as never).map(row => row.text).reverse();
  expect(shown(send('first', 0), send('second', 1))).toEqual(['first', 'second']);
  expect(shown(send('first', 0, 'saved'), send('second', 1))).toEqual(['first', 'second']);
  expect(shown(send('first', 0), send('second', 1, 'saved'))).toEqual(['first', 'second']);
  // Somebody else wrote in between, by the service's clock after both taps.
  const other = { kind: 'reply', id: 'other', text: 'other', timestamp: '2026-12-29T09:00:30Z' };
  const among = (...intents: unknown[]) => assembleChatRows({ ledger: { messages: [other], intents } } as never).map(row => row.text).reverse();
  expect(among(send('first', 0, 'saved'), send('second', 1))).toEqual(['other', 'first', 'second']);
  expect(among(send('first', 0), send('second', 1, 'saved'))).toEqual(['first', 'other', 'second']);
});

test('a send that still waits stands below the one the service has confirmed, under its time', () => {
  const at = (clock: string) => '2026-12-29T' + clock + 'Z';
  const own = (id: string, clock: string, extra = {}) => ({ ...detailNoticeEcho(id, id), optimisticId: id, timestamp: at(clock),
    timestampLabel: '', ...extra } as PentacleTranscriptItem);
  const shown = (...events: PentacleTranscriptItem[]) => assembleChatRows({ events }).map(row => [row.text, row.timestampLabel]).reverse();
  const second = own('second', '09:37:50', { sendState: 'sending', receiptCaption: 'sending', timestampLabel: answerClock(at('09:37:50')) });
  // The core sorts by time: the tap of the second one is older than the service's time of the first one.
  expect(shown(second, own('first', '09:38:20', { correlatedDaemonSeq: 7, timestampLabel: answerClock(at('09:38:20')) })))
    .toEqual([['first', answerClock(at('09:38:20'))], ['second', '']]);
  // Both in one minute: the clock stands above the first of them.
  const near = own('second', '09:38:01', { sendState: 'sending', receiptCaption: 'sending', timestampLabel: answerClock(at('09:38:01')) });
  expect(shown(near, own('first', '09:38:20', { correlatedDaemonSeq: 7 })))
    .toEqual([['first', answerClock(at('09:38:20'))], ['second', '']]);
  // Two that wait keep the order of their taps. A message that did not go out keeps its own place.
  expect(shown(own('a', '09:30:00', { sendState: 'sending' }), own('b', '09:31:00', { sendState: 'queued' }), own('c', '09:38:20')).map(row => row[0]))
    .toEqual(['c', 'a', 'b']);
  expect(shown(own('lost', '09:30:00', { sendState: 'failed' }), own('c', '09:38:20')).map(row => row[0])).toEqual(['lost', 'c']);
});

test('an accepted send of a thread keeps the clock above it until its entry arrives', () => {
  const send = (state?: string) => ({ kind: 'thread_intent', transportStarted: true, state, createdAt: Date.parse('2026-12-29T09:00:00Z'),
    intent: { threadId: 'thread', requestId: 'first', protocol: 'composite_v2', input: 'first' } });
  const row = (state?: string) => assembleChatRows({ ledger: { messages: [], intents: [send(state)] } } as never)[0];
  expect(row().timestampLabel).toBe(answerClock('2026-12-29T09:00:00Z'));
  expect(row('saved').timestampLabel).toBe(answerClock('2026-12-29T09:00:00Z'));
  // Only the clock. The phone's time never sorts a row that the service has accepted.
  expect(row('saved').timestamp).toBeUndefined();
});

test('an accepted voice message of a thread keeps the clock above it until its entry arrives', () => {
  const createdAt = Date.parse('2026-12-29T09:00:00Z');
  const take = { recordingId: '123e4567-e89b-42d3-a456-426614174000', createdAt, durationS: 3, status: 'sending', streamId: 'x',
    manifest: { threadDestination: { threadId: 'thread' } } };
  const send = (state?: string) => ({ kind: 'thread_intent', transportStarted: true, state, createdAt,
    intent: { threadId: 'thread', requestId: 'thread-voice-' + take.recordingId, protocol: 'composite_v2', input: 'spoken', voice: { duration_s: 3 } } });
  const shown = (state: string) => assembleChatRows({ takes: [take], ledger: { messages: [], intents: [send(state)] } } as never)
    .map(row => [row.id, row.timestamp, row.timestampLabel]);
  expect(shown('saved')).toEqual([[expect.stringContaining(take.recordingId), undefined, answerClock('2026-12-29T09:00:00Z')]]);
});
