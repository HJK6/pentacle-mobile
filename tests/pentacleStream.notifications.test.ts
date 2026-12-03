jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({
  getDefaultPentacleWsUrl: () => 'ws://default.example/ws',
}));

import type { PentacleNotification } from 'pentacle-chat-core';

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

function notification(overrides: Partial<PentacleNotification> = {}): PentacleNotification {
  return {
    notification_id: 'n1',
    created_at: '2026-05-25T12:00:00.000Z',
    updated_at: '2026-05-25T12:00:00.000Z',
    producer: 'example-producer',
    severity: 'warning',
    title: 'Lead needs a decision',
    body: 'Approve outreach?',
    dedup_key: 'dk-1',
    state: 'open',
    actions: [{ kind: 'yes_no', action_id: 'a0' }],
    resolution: null,
    ttl_seconds: 3600,
    expires_at: '2026-05-25T13:00:00.000Z',
    resolved_at: null,
    ...overrides,
  };
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

function connect() {
  const stream = loadStream();
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  const socket = MockWebSocket.instances[0];
  socket.open();
  return { stream, socket, unsubscribe };
}

test('notification broadcast frame applies to state', () => {
  const { stream, socket, unsubscribe } = connect();
  socket.message({ type: 'notification', notification: notification({ notification_id: 'live-1' }) });
  expect(stream.getPentacleStreamState().notifications.map((n) => n.notification_id)).toEqual(['live-1']);
  unsubscribe();
});

test('reopen lookup restores the captured answered ask without replacing unrelated cards', async () => {
  const { stream, socket, unsubscribe } = connect();
  const id = '582a0a32-1d2e-4bd3-b59e-11b0deea87ea';
  socket.message({ type: 'notification', notification: notification({ notification_id: 'unrelated-open' }) });
  const promise = stream.listNotifications({ notificationIds: [id] });
  const payload = JSON.parse(socket.sent.at(-1) || '{}');
  expect(payload.notification_ids).toEqual([id]);
  expect(payload.limit).toBeUndefined();
  const answered = notification({ notification_id: id, state: 'answered' });
  socket.message({ type: 'notification.list.ok', request_id: payload.request_id, notifications: [answered] });
  await expect(promise).resolves.toEqual([answered]);
  expect(stream.getPentacleStreamState().notifications.map((n) => n.notification_id).sort())
    .toEqual([id, 'unrelated-open'].sort());
  unsubscribe();
});

test('notification.list.ok populates the slice and settles listNotifications', async () => {
  const { stream, socket, unsubscribe } = connect();
  const promise = stream.listNotifications({ states: ['open'], limit: 50 });
  const payload = JSON.parse(socket.sent.at(-1) || '{}');
  expect(payload).toEqual(expect.objectContaining({
    type: 'notification.list',
    states: ['open'],
    limit: 50,
  }));
  expect(typeof payload.request_id).toBe('string');

  socket.message({
    type: 'notification.list.ok',
    request_id: payload.request_id,
    notifications: [
      notification({ notification_id: 'a', created_at: '2026-05-25T10:00:00.000Z' }),
      notification({ notification_id: 'b', created_at: '2026-05-25T14:00:00.000Z' }),
    ],
  });

  await expect(promise).resolves.toHaveLength(2);
  expect(stream.getPentacleStreamState().notifications.map((n) => n.notification_id)).toEqual(['b', 'a']);
  unsubscribe();
});

test('resolveNotification sends the right frame and settles on notification.resolve.ok', async () => {
  const { stream, socket, unsubscribe } = connect();
  // Seed an open record so we can observe the in-place update.
  socket.message({ type: 'notification', notification: notification({ notification_id: 'n1', state: 'open' }) });

  const promise = stream.resolveNotification({
    notification_id: 'n1',
    action_kind: 'yes_no',
    choice: true,
  });
  const payload = JSON.parse(socket.sent.at(-1) || '{}');
  expect(payload).toEqual(expect.objectContaining({
    type: 'notification.resolve',
    notification_id: 'n1',
    action_kind: 'yes_no',
    choice: true,
  }));
  expect(typeof payload.request_id).toBe('string');
  expect(stream.getPentacleStreamState().notifications.find((n) => n.notification_id === 'n1'))
    .toEqual(expect.objectContaining({ client_resolution_pending: true }));

  socket.message({
    type: 'notification.resolve.ok',
    request_id: payload.request_id,
    notification: notification({ notification_id: 'n1', state: 'answered' }),
  });

  await expect(promise).resolves.toEqual(expect.objectContaining({ state: 'answered' }));
  expect(stream.getPentacleStreamState().notifications.find((n) => n.notification_id === 'n1')?.state)
    .toBe('answered');
  expect(stream.getPentacleStreamState().notifications.find((n) => n.notification_id === 'n1'))
    .not.toHaveProperty('client_resolution_pending');
  unsubscribe();
});

test('resolveNotification keeps the feed card pending in place and restores it on rejection', async () => {
  const { stream, socket, unsubscribe } = connect();
  const open = notification({ notification_id: 'n-optimistic', state: 'open' });
  socket.message({ type: 'notification', notification: open });

  const promise = stream.resolveNotification({
    notification_id: 'n-optimistic',
    action_kind: 'yes_no',
    action_id: 'a0',
    choice: true,
  });
  const payload = JSON.parse(socket.sent.at(-1) || '{}');

  expect(stream.getPentacleStreamState().notifications.find((item) => item.notification_id === 'n-optimistic'))
    .toEqual(expect.objectContaining({
      ...open,
      client_resolution_pending: true,
    }));

  socket.message({
    type: 'notification.error',
    request_id: payload.request_id,
    error_code: 'notification_invalid',
    error: 'resolve failed',
  });

  await expect(promise).rejects.toThrow('resolve failed');
  expect(stream.getPentacleStreamState().notifications.find((item) => item.notification_id === 'n-optimistic'))
    .toEqual(expect.objectContaining({
      ...open,
      client_resolution_pending: false,
      client_resolution_error: 'resolve failed',
    }));
  unsubscribe();
});

// In-flight RPC promises that never settle in-test would be rejected by
// `failPendingRequests` on unsubscribe → unhandled rejection. Swallow them.
function ignore(p: Promise<unknown>) {
  p.catch(() => undefined);
}

test('resolveNotification forwards action_id when present', async () => {
  const { stream, socket, unsubscribe } = connect();
  ignore(stream.resolveNotification({
    notification_id: 'n1',
    action_kind: 'run_command',
    action_id: 'cmd-b',
  }));
  const payload = JSON.parse(socket.sent.at(-1) || '{}');
  expect(payload).toEqual(expect.objectContaining({
    type: 'notification.resolve',
    notification_id: 'n1',
    action_kind: 'run_command',
    action_id: 'cmd-b',
  }));
  unsubscribe();
});

test('resolveNotification forwards durable question selections and note', async () => {
  const { stream, socket, unsubscribe } = connect();
  ignore(stream.resolveNotification({
    notification_id: 'n1',
    action_kind: 'yes_no',
    selections: ['lane_a', 'lane_b'],
    note: 'prefer both',
  }));
  const payload = JSON.parse(socket.sent.at(-1) || '{}');
  expect(payload).toEqual(expect.objectContaining({
    type: 'notification.resolve',
    notification_id: 'n1',
    action_kind: 'yes_no',
    selections: ['lane_a', 'lane_b'],
    note: 'prefer both',
  }));
  unsubscribe();
});

test('resolveNotification forwards free_text question id and exact text', async () => {
  const { stream, socket, unsubscribe } = connect();
  ignore(stream.resolveNotification({
    notification_id: 'n-free',
    action_kind: 'ack',
    question_id: 'q-free',
    text: '  keep\nspacing  ',
    note: 'operator note',
  }));
  const payload = JSON.parse(socket.sent.at(-1) || '{}');
  expect(payload).toEqual(expect.objectContaining({
    type: 'notification.resolve',
    notification_id: 'n-free',
    action_kind: 'ack',
    question_id: 'q-free',
    text: '  keep\nspacing  ',
    note: 'operator note',
  }));
  unsubscribe();
});

test('resolveNotification omits action_id when absent (legacy first-of-kind)', async () => {
  const { stream, socket, unsubscribe } = connect();
  ignore(stream.resolveNotification({ notification_id: 'n1', action_kind: 'ack' }));
  const payload = JSON.parse(socket.sent.at(-1) || '{}');
  expect(payload).not.toHaveProperty('action_id');
  unsubscribe();
});

test('resolveNotification telemetry includes action_id when present', async () => {
  const { stream, unsubscribe } = connect();
  const { teeTelemetrySink } = require('pentacle-chat-core') as typeof import('pentacle-chat-core');
  const captured: Array<{ message: string; data: Record<string, unknown> }> = [];
  const restore = teeTelemetrySink((payload) => {
    captured.push({ message: String(payload.message), data: payload.data });
  });
  try {
    ignore(stream.resolveNotification({ notification_id: 'n1', action_kind: 'yes_no', action_id: 'a0', choice: true }));
    ignore(stream.resolveNotification({ notification_id: 'n2', action_kind: 'ack' }));
  } finally {
    restore();
  }
  const sent = captured.filter((c) => c.message === 'notification:resolve_sent');
  expect(sent[0]?.data).toEqual(expect.objectContaining({
    notification_id: 'n1',
    action_kind: 'yes_no',
    action_id: 'a0',
  }));
  // No action_id key when the caller omits it.
  expect(sent[1]?.data).not.toHaveProperty('action_id');
  unsubscribe();
});

test('useNotifications-style listNotifications sends limit=100 with states omitted', async () => {
  const { stream, socket, unsubscribe } = connect();
  ignore(stream.listNotifications({ limit: 100 }));
  const payload = JSON.parse(socket.sent.at(-1) || '{}');
  expect(payload).toEqual(expect.objectContaining({ type: 'notification.list', limit: 100 }));
  // States omitted → daemon returns ALL states (persistent feed).
  expect(payload).not.toHaveProperty('states');
  unsubscribe();
});

test('resolveNotification omits choice when undefined and rejects on error frame', async () => {
  const { stream, socket, unsubscribe } = connect();
  const promise = stream.resolveNotification({ notification_id: 'n1', action_kind: 'ack' });
  const payload = JSON.parse(socket.sent.at(-1) || '{}');
  expect(payload).not.toHaveProperty('choice');

  // The daemon emits a single generic `notification.error` frame (not a
  // per-verb `notification.resolve.error`) — assert against what really ships.
  socket.message({
    type: 'notification.error',
    request_id: payload.request_id,
    error_code: 'notification_terminal_state',
    error: 'Notification already resolved',
  });

  await expect(promise).rejects.toThrow('Notification already resolved');
  unsubscribe();
});

test('optimistic durable-answer selector survives navigation state and ignores ordinary or failed sends', () => {
  const stream = loadStream();
  const send = (id: string, text: string, status: 'queued' | 'failed') => ({
    optimistic_id: id,
    request_id: `request-${id}`,
    stream_id: 'hostc:codex:question',
    text,
    status,
    created_at: 1,
    reconnect_count: 0,
  });
  const ids = stream.selectOptimisticQuestionNotificationIds({
    optimisticSends: {
      active: send('active', JSON.stringify({ type: 'notification.answer', notification_id: 'n-active', question_id: 'q-active' }), 'queued'),
      failed: send('failed', JSON.stringify({ type: 'notification.answer', notification_id: 'n-failed' }), 'failed'),
      ordinary: send('ordinary', 'hello', 'queued'),
    },
  });

  expect(ids).toEqual(['n-active']);
  expect(stream.selectOptimisticQuestionAnswerIdentities({
    optimisticSends: {
      active: send('active', JSON.stringify({ type: 'notification.answer', notification_id: 'n-active', question_id: 'q-active' }), 'queued'),
    },
  })).toEqual([{ notificationId: 'n-active', questionId: 'q-active' }]);
});


const deferredUntil = '2026-12-04T09:00:00Z';
const asker = 'fixture:asker';
function durable(id: string, fields: Record<string, unknown> = {}): PentacleNotification {
  return notification({
    notification_id: 'notice-' + id, producer: 'agent_question.v1', answer_to_stream_id: asker,
    question: { question_id: id, producer_stream_id: asker, response_mode: 'free_text', options: [], state: 'open', answer: null, ...fields },
  });
}

function openRow(id: string, fields: Record<string, unknown> = {}) {
  return {
    question_id: id, notification_id: 'notice-' + id, producer_stream_id: asker, state: 'open',
    created_at: '2026-05-25T12:00:00.000Z', updated_at: '2026-05-25T12:00:00.000Z',
    envelope: { response_mode: 'free_text', title: 'Decision ' + id, body: 'What should we do?' }, ...fields,
  };
}

function latestRead(socket: MockWebSocket, type: string) {
  return socket.sent.map(frame => JSON.parse(frame)).findLast(frame => frame.type === type);
}

function notificationLookups(socket: MockWebSocket) {
  return socket.sent.map(frame => JSON.parse(frame)).filter(frame => frame.type === 'notification.list' && frame.notification_ids);
}

function completeRead(socket: MockWebSocket, questions: unknown[], request = latestRead(socket, 'prompt.list')) {
  socket.message({ type: 'prompt.list.ok', request_id: request.request_id, questions });
}

function lookupReply(socket: MockWebSocket, notifications: PentacleNotification[], request = notificationLookups(socket).at(-1)) {
  socket.message({ type: 'notification.list.ok', request_id: request.request_id, notifications });
}

test('a partial lookup hydrates only the projections it returns', async () => {
  const { stream, socket, unsubscribe } = connect();
  try {
    socket.message({ type: 'snapshot', sessions: [], events: [], notifications: [] });
    completeRead(socket, [openRow('projected'), openRow('unresolved')]);
    const projected = { ...durable('projected'), surfaced_to_stream_id: 'host:assistant' };
    lookupReply(socket, [projected]);
    await jest.advanceTimersByTimeAsync(0);
    expect(stream.getPentacleStreamState().notifications).toEqual([projected]);
  } finally {
    unsubscribe();
  }
});

test('an unsuccessful cold lookup leaves previously held notifications as they were', async () => {
  const { stream, socket, unsubscribe } = connect();
  try {
    const existing = durable('held', { snoozed_until: null });
    socket.message({ type: 'snapshot', sessions: [], events: [], notifications: [existing] });
    completeRead(socket, [openRow('held', { snoozed_until: null }), openRow('missing')]);
    const lookup = notificationLookups(socket).at(-1);
    socket.message({ type: 'notification.error', request_id: lookup.request_id, error_code: 'temporary_error' });
    await jest.advanceTimersByTimeAsync(0);
    expect(stream.getPentacleStreamState().notifications).toEqual([existing]);
    expect(notificationLookups(socket)).toHaveLength(1);
    expect(socket.readyState).toBe(MockWebSocket.OPEN);
  } finally {
    unsubscribe();
  }
});

test('the next complete backfill retries a missing projection after one lookup error', async () => {
  const { stream, socket, unsubscribe } = connect();
  try {
    const row = openRow('bound', { producer_stream_id: 'host:v2-bound', snoozed_until: null });
    const projected = { ...durable('bound', { producer_stream_id: 'host:v2-bound', snoozed_until: null }), surfaced_to_stream_id: 'host:assistant' };
    socket.message({ type: 'snapshot', sessions: [], events: [], notifications: [] });
    completeRead(socket, [row]);
    const first = notificationLookups(socket).at(-1);
    socket.message({ type: 'notification.error', request_id: first.request_id, error_code: 'temporary_error' });
    await jest.advanceTimersByTimeAsync(0);
    expect(notificationLookups(socket)).toHaveLength(1);

    const backfill = stream.listNotifications({ limit: 100 });
    socket.message({ type: 'notification.list.ok', request_id: latestRead(socket, 'notification.list').request_id, notifications: [] });
    await backfill;
    completeRead(socket, [row]);
    expect(notificationLookups(socket)).toHaveLength(2);
    lookupReply(socket, [projected]);
    await jest.advanceTimersByTimeAsync(0);
    expect(stream.getPentacleStreamState().notifications).toEqual([projected]);
  } finally {
    unsubscribe();
  }
});

test('a newer complete omission retires the ID before an older read can start a lookup', async () => {
  const { stream, socket, unsubscribe } = connect();
  try {
    socket.message({ type: 'snapshot', sessions: [], events: [], notifications: [] });
    const older = latestRead(socket, 'prompt.list');
    const backfill = stream.listNotifications({ limit: 100 });
    socket.message({ type: 'notification.list.ok', request_id: latestRead(socket, 'notification.list').request_id, notifications: [] });
    await backfill;
    completeRead(socket, []);
    completeRead(socket, [openRow('retired')], older);
    await jest.advanceTimersByTimeAsync(0);
    expect(notificationLookups(socket)).toEqual([]);
    expect(stream.getPentacleStreamState().notifications).toEqual([]);
  } finally {
    unsubscribe();
  }
});

test('an explicit capped closure prevents a late lookup from reopening the ID', async () => {
  const { stream, socket, unsubscribe } = connect();
  try {
    socket.message({ type: 'snapshot', sessions: [], events: [], notifications: [] });
    completeRead(socket, [openRow('retired')]);
    const lookup = notificationLookups(socket).at(-1);
    const closed = { ...durable('retired'), state: 'answered' as const };
    let backfill = stream.listNotifications({ limit: 100 });
    socket.message({ type: 'notification.list.ok', request_id: latestRead(socket, 'notification.list').request_id, notifications: [closed] });
    await backfill;
    backfill = stream.listNotifications({ limit: 100 });
    socket.message({ type: 'notification.list.ok', request_id: latestRead(socket, 'notification.list').request_id, notifications: [] });
    await backfill;
    lookupReply(socket, [durable('retired')], lookup);
    await jest.advanceTimersByTimeAsync(0);
    expect(stream.getPentacleStreamState().notifications).toEqual([]);
  } finally {
    unsubscribe();
  }
});

test('a newer live frame beats a late partial lookup without exposing another unresolved card', async () => {
  const { stream, socket, unsubscribe } = connect();
  try {
    socket.message({ type: 'snapshot', sessions: [], events: [], notifications: [] });
    completeRead(socket, [openRow('live'), openRow('unresolved')]);
    const latest = durable('live', { snoozed_until: deferredUntil });
    socket.message({ type: 'notification', notification: latest });
    lookupReply(socket, [durable('live', { snoozed_until: null })]);
    await jest.advanceTimersByTimeAsync(0);
    expect(stream.getPentacleStreamState().notifications).toEqual([latest]);
  } finally {
    unsubscribe();
  }
});

test('a cold complete read restores the daemon projection and preserves a newer frame', async () => {
  const { stream, socket, unsubscribe } = connect();
  const bound = 'host:v2-bound-desk';
  const composite = 'host:assistant';
  try {
    socket.message({ type: 'snapshot', sessions: [], events: [], notifications: [] });
    const complete = latestRead(socket, 'prompt.list');
    socket.message({ type: 'prompt.list.ok', request_id: complete.request_id,
      questions: [openRow('bound-desk', { producer_stream_id: bound }), openRow('live')] });
    const lookup = latestRead(socket, 'notification.list');
    expect(lookup).toMatchObject({ notification_ids: ['notice-bound-desk', 'notice-live'] });
    expect(stream.getPentacleStreamState().notifications).toEqual([]);

    const projected = durable('bound-desk', { producer_stream_id: bound, snoozed_until: null });
    const newest = durable('live', { snoozed_until: deferredUntil });
    socket.message({ type: 'notification', notification: newest });
    socket.message({ type: 'notification.list.ok', request_id: lookup.request_id, notifications: [
      { ...projected, surfaced_to_stream_id: composite }, durable('live', { snoozed_until: null }),
    ] });
    await jest.advanceTimersByTimeAsync(0);
    const records = stream.getPentacleStreamState().notifications;
    expect(records.find(record => record.notification_id === projected.notification_id)).toMatchObject({
      surfaced_to_stream_id: composite, question: { producer_stream_id: bound },
    });
    expect(records.find(record => record.notification_id === newest.notification_id)).toEqual(newest);
  } finally {
    unsubscribe();
  }
});

test('complete question reads on snapshot and backfill merge every open row without capped omission', async () => {
  const { stream, socket, unsubscribe } = connect();
  const records = () => stream.getPentacleStreamState().notifications;
  const q = (id: string) => records().find(record => record.notification_id === 'notice-' + id);
  const sendNotice = (record: PentacleNotification) => socket.message({ type: 'notification', notification: record });
  const complete = (questions: unknown[]) => {
    const request = latestRead(socket, 'prompt.list');
    expect(request).toMatchObject({ open: true });
    expect(request).not.toHaveProperty('limit');
    socket.message({ type: 'prompt.list.ok', request_id: request.request_id, questions, ok: true });
    return request.request_id;
  };
  try {
    socket.message({ type: 'snapshot', sessions: [], events: [], notifications: [durable('hello')] });
    const connectRead = complete([
      openRow('hello'), openRow('older', { snoozed_until: null }), openRow('snoozed', { snoozed_until: deferredUntil }),
      ...Array.from({ length: 120 }, (_, i) => openRow('extra-' + i)),
    ]);
    const lookups = socket.sent.map(frame => JSON.parse(frame)).filter(frame => frame.type === 'notification.list');
    expect(lookups.map(lookup => lookup.notification_ids.length)).toEqual([100, 22]);
    expect(lookups.flatMap(lookup => lookup.notification_ids)).not.toContain('notice-hello');
    for (const lookup of lookups) {
      const notifications = lookup.notification_ids.map((noticeId: string) => {
        const id = noticeId.slice('notice-'.length);
        const fields = id === 'snoozed' ? { snoozed_until: deferredUntil } : id === 'older' ? { snoozed_until: null } : {};
        return { ...durable(id, fields), title: 'Decision ' + id };
      });
      socket.message({ type: 'notification.list.ok', request_id: lookup.request_id, notifications });
    }
    await jest.advanceTimersByTimeAsync(0);
    expect(records()).toHaveLength(123);
    expect(q('older')?.title).toBe('Decision older');
    expect(q('snoozed')?.question).toHaveProperty('snoozed_until', deferredUntil);

    const listed = stream.listNotifications({ limit: 100 });
    const capped = latestRead(socket, 'notification.list');
    const newest = Array.from({ length: 100 }, (_, i) => notification({ notification_id: 'new-' + i }));
    socket.message({ type: 'notification.list.ok', request_id: capped.request_id, notifications: newest });
    await listed;
    expect(q('older')?.state).toBe('open');
    expect(q('snoozed')?.question).toHaveProperty('snoozed_until', deferredUntil);

    sendNotice(durable('newer-frame'));
    const backfillRead = complete([openRow('older', { snoozed_until: deferredUntil }), openRow('snoozed', { snoozed_until: null })]);
    expect(backfillRead).not.toBe(connectRead);
    expect(q('hello')).toBeUndefined();
    expect(q('newer-frame')?.state).toBe('open');
    expect(q('older')?.question).toHaveProperty('snoozed_until', deferredUntil);
    expect(q('snoozed')?.question).toHaveProperty('snoozed_until', null);

    const more = stream.listNotifications({ limit: 100 });
    socket.message({ type: 'notification.list.ok', request_id: latestRead(socket, 'notification.list').request_id,
      notifications: [{ ...durable('snoozed'), state: 'answered' }] });
    await more;
    expect(q('snoozed')?.state).toBe('answered');
    complete([openRow('older')]);
    expect(q('older')?.question).not.toHaveProperty('snoozed_until');
  } finally {
    unsubscribe();
  }
});

test('newer mobile snooze and return frames beat both capped and complete replies', async () => {
  const { stream, socket, unsubscribe } = connect();
  const hold = () => stream.getPentacleStreamState().notifications[0]?.question;
  try {
    for (const [oldValue, newValue] of [[null, deferredUntil], [deferredUntil, null]]) {
      const pending = stream.listNotifications({ limit: 100 });
      const capped = latestRead(socket, 'notification.list');
      const complete = latestRead(socket, 'prompt.list');
      socket.message({ type: 'notification', notification: durable('order', { snoozed_until: newValue }) });
      socket.message({ type: 'notification.list.ok', request_id: capped.request_id,
        notifications: [durable('order', { snoozed_until: oldValue })] });
      await pending;
      expect(hold()).toHaveProperty('snoozed_until', newValue);
      expect(complete).toMatchObject({ type: 'prompt.list', open: true });
      socket.message({ type: 'prompt.list.ok', request_id: complete.request_id, questions: [openRow('order', { snoozed_until: oldValue })] });
      expect(hold()).toHaveProperty('snoozed_until', newValue);
    }
    socket.message({ type: 'notification', notification: durable('order') });
    expect(hold()).not.toHaveProperty('snoozed_until');
  } finally {
    unsubscribe();
  }
});

test('snoozing and bringing back a question send the exact prompt RPC', async () => {
  const { stream, socket, unsubscribe } = connect();
  try {
    for (const until of [deferredUntil, null]) {
      const pending = stream.snoozeDaemonPrompt('snooze-id', until);
      const rpc = latestRead(socket, 'prompt.snooze');
      expect(rpc).toEqual({ type: 'prompt.snooze', question_id: 'snooze-id', until, request_id: expect.any(String) });
      socket.message({ type: 'prompt.snooze.ok', request_id: rpc.request_id, ok: true });
      await expect(pending).resolves.toBe(true);
    }
    const pending = stream.snoozeDaemonPrompt('snooze-id', deferredUntil);
    socket.message({ type: 'prompt.error', request_id: latestRead(socket, 'prompt.snooze').request_id,
      error_code: 'question_terminal_state', error: 'question_terminal_state' });
    await expect(pending).rejects.toMatchObject({ errorCode: 'question_terminal_state' });
  } finally {
    unsubscribe();
  }
});
