import { connect, flush, image, mockDisk } from './helpers/outboxTransport';

const show = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json').show;
const lead = { stream_id: 'host:original', generation: 'registered-generation' };
const binding = { threadId: show.thread_id, streamId: lead.stream_id, generation: lead.generation };
const session = { stream_id: binding.streamId, host: 'host', session_name: 'original', provider: 'codex',
  session_generation: binding.generation, online: true, bootstrap_state: 'ready' };
const read = 'thread_ledger.thread.show';
const changed = 'The thread’s agent changed.';
const unknown = 'Couldn’t verify the thread’s agent.';
type Connection = Awaited<ReturnType<typeof connect>>;
function answer(j: Connection, fields: Record<string, unknown> = {}) {
  const request = j.socket.frames(read).at(-1);
  expect(request).toMatchObject({ thread_id: binding.threadId, include_context: true });
  j.socket.message({ ...show, lead, chat: lead, lead_qualifies: true, request_id: request!.request_id, ...fields });
}
function send(j: Connection) {
  const optimisticId = j.stream.sendTurn(binding.streamId, 'my draft', undefined, undefined, binding);
  const work = j.stream.sendPentacleMessage({ streamId: binding.streamId, optimisticId, text: 'my draft' });
  void work.catch(() => undefined);
  return { optimisticId, work };
}
function land(j: Connection) {
  expect(j.socket.sends()).toHaveLength(1);
  expect(j.socket.sends()[0]).toMatchObject({ host: session.host, session_name: session.session_name });
  expect(j.socket.sends()[0]).not.toHaveProperty('registration');
  j.socket.message({ type: 'send.result', request_id: j.socket.sends()[0].request_id, to_stream_id: binding.streamId, delivery: 'landed' });
}

test.each([
  [{ chat: { ...lead, generation: 'successor' } }, changed],
  [{ lead: { ...lead, stream_id: 'host:successor' } }, changed],
  [{ chat: undefined }, changed],
  [{ state: 'closed' }, changed],
] as const)('does not dispatch to a stale registration %j, retry checks again', async (response, reason) => {
  const j = await connect([session]);
  try {
    const { optimisticId, work } = send(j);
    await flush();
    expect(j.socket.sends()).toEqual([]);
    answer(j, response);
    await expect(work).rejects.toThrow(reason);
    expect(j.stream.getPentacleStreamState().optimisticSends?.[optimisticId]).toMatchObject({
      status: 'failed', failure_reason: reason, text: 'my draft' });
    const retry = j.stream.retryOptimisticSend(optimisticId);
    await flush();
    expect(j.socket.sends()).toEqual([]);
    expect(j.socket.frames(read)).toHaveLength(2);
    answer(j);
    await flush();
    land(j);
    await retry;
  } finally { j.cleanup(); }
});

test.each([
  ['the thread cannot be read', (j: Connection) => answer(j, { type: read + '.error', error_code: 'thread_ledger_unavailable' })],
  ['the answer is about another thread', (j: Connection) => answer(j, { thread_id: 'different' })],
])('a text keeps Sending and goes out by itself, once and under its request, when %s', async (_, fail) => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  const j = await connect([session]);
  try {
    const { optimisticId } = send(j);
    await flush();
    const row = () => j.stream.getPentacleStreamState().optimisticSends?.[optimisticId];
    const { request_id } = row()!;
    for (let tries = 1; tries <= 3; tries++) {
      expect(j.socket.frames(read)).toHaveLength(tries);
      fail(j);
      await flush();
      expect(j.socket.sends()).toEqual([]);
      expect(row()).toMatchObject({ status: 'queued', request_id });
      jest.advanceTimersByTime(10_000);
      await flush();
    }
    answer(j);
    await flush();
    land(j);
    expect(j.socket.sends()[0].request_id).toBe(request_id);
    await flush();
    expect(row()).toMatchObject({ status: 'acked' });
  } finally { j.cleanup(); jest.useRealTimers(); }
});

test.each(['queued', 'starting'])('a text for an agent that is still %s waits as Sending and goes out once when the agent is ready', async (bootstrap_state) => {
  const plain = { ...session, stream_id: 'host:plain', session_name: 'plain' };
  const j = await connect([{ ...plain, bootstrap_state }]);
  try {
    const optimisticId = j.stream.sendTurn(plain.stream_id, 'my draft');
    void j.stream.sendPentacleMessage({ streamId: plain.stream_id, optimisticId, text: 'my draft' }).catch(() => undefined);
    await flush();
    expect(j.socket.sends()).toEqual([]);
    expect(j.stream.getPentacleStreamState().optimisticSends?.[optimisticId]).toMatchObject({ status: 'queued', text: 'my draft' });
    for (let lists = 0; lists < 2; lists++) {
      j.socket.message({ type: 'session.inventory', sessions: [plain] });
      await flush();
    }
    expect(j.socket.sends().map(frame => frame.text)).toEqual(['my draft']);
  } finally { j.cleanup(); }
});

// The first check fails, every later one succeeds. `later` answers those that are open.
async function twoTaps(run: (j: Connection, later: () => Promise<void>) => Promise<void>) {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  const j = await connect([session]);
  const answered = new Set<unknown>();
  const later = async () => {
    for (const frame of j.socket.frames(read)) if (!answered.has(frame)) {
      answered.add(frame);
      j.socket.message({ ...show, lead, chat: lead, lead_qualifies: true, request_id: frame.request_id });
    }
    await flush();
  };
  try {
    for (const text of ['First', 'Second']) {
      const optimisticId = j.stream.sendTurn(binding.streamId, text, undefined, undefined, binding)
        || j.stream.enqueueTurn(binding.streamId, text, undefined, undefined, { registration: binding });
      void j.stream.sendPentacleMessage({ streamId: binding.streamId, optimisticId, text }).catch(() => undefined);
    }
    await flush();
    answered.add(j.socket.frames(read).at(-1));
    answer(j, { type: read + '.error', error_code: 'thread_ledger_unavailable' });
    await flush();
    await run(j, later);
  } finally { j.cleanup(); jest.useRealTimers(); }
}
const texts = (j: Connection) => j.socket.sends().map(frame => frame.text);

test('a second text waits while the first one is checked again, and both go out in the order of the taps', () => twoTaps(async (j, later) => {
  await later();
  expect(texts(j)).toEqual([]);
  jest.advanceTimersByTime(1000);
  await flush();
  for (let n = 0; n < 4; n++) await later();
  expect(texts(j)).toEqual(['First', 'Second']);
}));

test('a first text that ends in Retry lets the second one go at once', () => twoTaps(async (j, later) => {
  jest.advanceTimersByTime(1000);
  await flush();
  answer(j, { lead_qualifies: false });
  await flush();
  // Now the second text has its own check.
  expect(j.socket.frames(read)).toHaveLength(3);
  await later();
  expect(texts(j)).toEqual(['Second']);
}));

test('a text of another chat does not wait, and the second one waits no longer than ten seconds', () => twoTaps(async (j, later) => {
  const other = { ...session, stream_id: 'host:other', session_name: 'other' };
  j.socket.message({ type: 'session.inventory', sessions: [session, other] });
  await flush();
  const id = j.stream.sendTurn(other.stream_id, 'Elsewhere');
  void j.stream.sendPentacleMessage({ streamId: other.stream_id, optimisticId: id, text: 'Elsewhere' }).catch(() => undefined);
  await flush();
  expect(texts(j)).toEqual(['Elsewhere']);
  for (let tries = 0; tries < 2; tries++) {
    jest.advanceTimersByTime(tries ? 3000 : 1000);
    await flush();
    answer(j, { type: read + '.error', error_code: 'thread_ledger_unavailable' });
    await flush();
  }
  const checks = j.socket.frames(read).length;
  expect(checks).toBe(3);
  jest.advanceTimersByTime(6000);
  await flush();
  expect(j.socket.frames(read).length).toBe(checks + 1);
}));

test('queued text survives restart under its original authority and stops on reassignment', async () => {
  const j = await connect([session]);
  const id = j.stream.enqueueTurn(binding.streamId, 'queued', undefined, undefined, { registration: binding });
  j.stream.dispatchQueuedSendsByOptimisticId(binding.streamId, id);
  await flush();
  try {
    expect(j.socket.sends()).toEqual([]);
    expect(j.socket.frames(read)).toHaveLength(1);
    expect([...mockDisk.values()].some(v => v.toString().includes('"kind":"registered_text"'))).toBe(true);
  } finally { j.cleanup(); }
  const fresh = await connect([session]);
  try {
    await flush();
    expect(fresh.socket.sends()).toEqual([]);
    expect(fresh.stream.getPentacleStreamState().optimisticSends?.[id]).toMatchObject({ status: 'queued', text: 'queued' });
    answer(fresh, { lead_qualifies: false });
    await flush();
    expect(fresh.socket.sends()).toEqual([]);
    expect(fresh.stream.getPentacleStreamState().optimisticSends?.[id]).toMatchObject({
      status: 'failed', failure_reason: changed, text: 'queued' });
  } finally { fresh.cleanup(); }
});

test('photo has no unguarded server mandate and rechecks after held upload across restart', async () => {
  const j = await connect([session], true);
  const id = j.stream.sendTurn(binding.streamId, 'photo', undefined, undefined, binding);
  j.socket.holdImageUploads = true;
  const work = j.stream.sendPhotoOutbox(id, [image]).catch(() => undefined);
  await flush();
  try {
    expect(j.socket.frames('upload_blob_init')).toHaveLength(1);
    expect(j.socket.frames('outbound.commit')).toEqual([]);
    expect(j.socket.sends()).toEqual([]);
    expect([...mockDisk.values()].some(v => v.toString().includes('"kind":"registered_photo"'))).toBe(true);
  } finally { j.socket.close(); await work; j.cleanup(); }
  const fresh = await connect([session], true);
  try {
    await flush();
    expect(fresh.socket.frames('outbound.commit')).toEqual([]);
    expect(fresh.socket.frames('upload_blob_chunk')).toHaveLength(1);
    answer(fresh, { chat: { ...lead, generation: 'new' } });
    await flush();
    expect(fresh.socket.sends()).toEqual([]);
    expect(fresh.stream.getPentacleStreamState().optimisticSends?.[id]).toMatchObject({ status: 'failed', failure_reason: changed });
    const retry = fresh.stream.retryOptimisticSend(id);
    await flush();
    expect(fresh.socket.frames(read)).toHaveLength(2);
    expect(fresh.socket.sends()).toEqual([]);
    answer(fresh);
    await flush();
    land(fresh);
    await retry;
  } finally { fresh.cleanup(); }
});

test('voice rechecks after failed registration, with the exact same saved request', async () => {
  const j = await connect([session], true);
  try {
    const id = 'ef906dcc-eff4-4e70-8437-562eb7731f6b';
    const intent = j.stream.prepareVoiceDispatchIntent({recordingId: id, operationId: id, sequence: 1,
      streamId: binding.streamId, originGeneration: binding.generation, registration: binding, text: 'spoken'});
    j.stream.hydrateVoiceDispatchIntent(intent);
    const stopped = j.stream.dispatchVoiceDispatchIntent(intent);
    answer(j, { chat: { ...lead, generation: 'replaced' } });
    await expect(stopped).rejects.toMatchObject({code: 'chat_agent_changed', message: changed});
    expect(j.socket.sends()).toEqual([]);
    const retry = j.stream.dispatchVoiceDispatchIntent(intent);
    expect(j.socket.frames(read)).toHaveLength(2);
    answer(j);
    await flush();
    land(j);
    expect(j.socket.sends()[0]).toEqual(intent.payload);
    await expect(retry).resolves.toMatchObject({state: 'landed'});
  } finally { j.cleanup(); }
});

test('a recording older than 30 minutes is still checked and sent: the limit is one for texts', async () => {
  const j = await connect([session], true);
  try {
    const id = 'ef906dcc-eff4-4e70-8437-562eb7731f6b';
    const intent = j.stream.prepareVoiceDispatchIntent({recordingId: id, operationId: id, sequence: 1,
      streamId: binding.streamId, originGeneration: binding.generation, registration: binding, text: 'spoken'});
    j.stream.hydrateVoiceDispatchIntent(intent);
    jest.setSystemTime(Date.now() + 31 * 60_000);
    const sent = j.stream.dispatchVoiceDispatchIntent(intent);
    await flush();
    answer(j);
    await flush();
    land(j);
    await expect(sent).resolves.toMatchObject({state: 'landed'});
  } finally { j.cleanup(); }
});

test.each([[{}], [{ lead_qualifies: false }]])('a text delivered while its registration is checked is not sent again and reports no error %j', async response => {
  const j = await connect([session]);
  try {
    const { optimisticId, work } = send(j);
    await flush();
    const row = () => j.stream.getPentacleStreamState().optimisticSends?.[optimisticId];
    j.socket.message({ type: 'send.result', request_id: row()!.request_id, to_stream_id: binding.streamId, delivery: 'landed' });
    answer(j, response);
    await expect(work).resolves.toBe(true);
    expect(j.socket.sends()).toEqual([]);
    expect(row()).toMatchObject({ status: 'acked' });
  } finally { j.cleanup(); }
});

test('explicit read denial covers an in-flight registration check, stale verification cannot send', async () => {
  const j = await connect([session]);
  const denied = jest.fn();
  const off = j.stream.subscribeChatDenial(denied);
  try {
    const { work } = send(j);
    await flush();
    const first = j.socket.frames(read)[0];
    const later = j.stream.readThreadLedger({type: read, thread_id: binding.threadId, include_context: true}, 'denial');
    answer(j, {type: read + '.error', error_code: 'thread_ledger_unauthorized'});
    await expect(later).rejects.toMatchObject({code:'thread_ledger_unauthorized'});
    expect(denied).toHaveBeenCalledWith(binding.threadId);
    answer(j, {request_id: first.request_id});
    await expect(work).rejects.toThrow(unknown);
    expect(j.socket.sends()).toEqual([]);
  } finally { off(); j.cleanup(); }
});

test('a delayed registration on the old credential cannot dispatch or restore the old content', async () => {
  const j = await connect([session]);
  try {
    const { work, optimisticId } = send(j);
    await flush();
    j.stream.setPentacleAuthToken(null);
    answer(j);
    await expect(work).rejects.toThrow(unknown);
    await flush();
    expect(j.stream.getPentacleStreamState().optimisticSends?.[optimisticId]).toBeUndefined();
    expect(j.socket.sends()).toEqual([]);
  } finally { j.cleanup(); }
});

test('a retry rekey never drops its originating registration', async () => {
  const j = await connect([session]);
  try {
    const { work, optimisticId } = send(j);
    await flush();
    answer(j, {lead_qualifies:false});
    await expect(work).rejects.toThrow(changed);
    const retry = j.stream.retryOptimisticSend(optimisticId);
    await flush();
    answer(j);
    await flush();
    const frame = j.socket.sends()[0];
    j.socket.message({type:'send.result', request_id:frame.request_id, delivery:'not_landed', reason:'optimistic_id_conflict'});
    await flush();
    expect(j.socket.frames(read)).toHaveLength(3);
    answer(j, {chat: undefined});
    await expect(retry).rejects.toThrow(changed);
    expect(j.socket.sends()).toHaveLength(1);
  } finally { j.cleanup(); }
});

test('the owned photo acknowledgement cannot trigger a second same-text dispatch', async () => {
  const j = await connect([session], true);
  try {
    const optimisticId = j.stream.sendTurn(binding.streamId, 'image', undefined, undefined, binding);
    const work = j.stream.sendPhotoOutbox(optimisticId, [image]);
    await flush();
    answer(j);
    await flush();
    land(j);
    const attachments = await work;
    const next = j.stream.enqueueTurn(binding.streamId, 'image');
    await j.stream.sendPentacleMessage({streamId:binding.streamId, text:'image', attachments, optimisticId});
    await flush();
    expect(j.socket.sends()).toHaveLength(1);
    expect(j.socket.frames(read)).toHaveLength(1);
    expect(j.stream.getPentacleStreamState().optimisticSends?.[next]?.status).toBe('queued');
  } finally { j.cleanup(); }
});

test('lost acknowledgement followed by a cold restart cannot route a committed message to a successor', async () => {
  const j = await connect([session]);
  const { work, optimisticId } = send(j);
  await flush();
  answer(j);
  await flush();
  expect(j.socket.sends()).toHaveLength(1);
  const committed = j.socket.sends()[0];
  // Preserve precisely the files at abrupt loss, before graceful cleanup records a failed attempt.
  const disk = new Map(mockDisk);
  j.cleanup();
  await work.catch(() => undefined);
  await flush();
  mockDisk.clear();
  disk.forEach((bytes, key) => mockDisk.set(key, bytes));
  const fresh = await connect([session]);
  try {
    await flush();
    expect(fresh.socket.sends()).toEqual([]);
    answer(fresh, {chat:{...lead, generation:'successor'}});
    await flush();
    expect(fresh.stream.getPentacleStreamState().optimisticSends?.[optimisticId])
      .toMatchObject({status:'failed', failure_reason:changed, request_id:committed.request_id});
    expect(fresh.socket.sends()).toEqual([]);
  } finally { fresh.cleanup(); }
});

test('a text caught by a loss of connection keeps Sending, and only a new check lets it out', async () => {
  const j = await connect([session]);
  try {
    const { work, optimisticId } = send(j);
    j.socket.close();
    await expect(work).rejects.toThrow('Pentacle stream is not connected');
    await flush();
    expect(j.socket.sends()).toEqual([]);
    const saved = [...mockDisk.values()].find(bytes => bytes.toString().includes('my draft'))!.toString();
    expect(saved).toContain('"unsent":true');
    expect(j.stream.getPentacleStreamState().optimisticSends?.[optimisticId]).toMatchObject({ status: 'queued', text: 'my draft' });
  } finally { j.cleanup(); }
  const fresh = await connect([session]);
  try {
    await flush();
    expect(fresh.socket.sends()).toEqual([]);
    answer(fresh);
    await flush();
    land(fresh);
  } finally { fresh.cleanup(); }
});

test('authorization change during file admission does not write to the replacement scope', async () => {
  const j = await connect([session]);
  try {
    const { work } = send(j);
    j.stream.setPentacleAuthToken(null);
    await expect(work).rejects.toThrow(unknown);
    expect([...mockDisk.values()].map(bytes => bytes.toString()).join('')).not.toContain('my draft');
    expect(j.socket.sends()).toEqual([]);
  } finally { j.cleanup(); }
});

test.each(['reassigned', 'unknown'])('a held upload rechecks %s registration and keeps a retyped caption across Retry', async mode => {
  const j = await connect([session], true);
  try {
    const { setDraft, draftRevision } = require('../src/services/composerDrafts') as typeof import('../src/services/composerDrafts');
    const { outboxStore } = require('../src/services/outboxStore') as typeof import('../src/services/outboxStore');
    const caption = 'Same caption';
    setDraft(binding.streamId, caption);
    const ready = j.stream.verifyChatRegistration(binding);
    answer(j);
    await ready;
    const id = j.stream.sendTurn(binding.streamId, caption, undefined, undefined, binding);
    j.socket.holdImageUploads = true;
    const work = j.stream.sendPhotoOutbox(id, [image]);
    await flush();
    const init = j.socket.frames('upload_blob_init')[0];
    expect(init).toBeDefined();
    expect(j.socket.frames('outbound.commit')).toEqual([]);
    setDraft(binding.streamId, '');
    setDraft(binding.streamId, caption);
    const revision = draftRevision(binding.streamId);
    j.socket.message({type:'upload_blob.init.ok', request_id:init.request_id});
    await flush();
    expect(j.socket.frames('upload_blob_chunk')).toHaveLength(1);
    expect(j.socket.frames(read)).toHaveLength(2);
    const successor = {stream_id:'host:next', generation:'successor'};
    answer(j, mode === 'reassigned' ? {lead:successor, chat:successor} : {type:read+'.error', error_code:'thread_ledger_unavailable'});
    await expect(work).rejects.toThrow(mode === 'reassigned' ? changed : unknown);
    expect(j.socket.sends()).toEqual([]);
    const failed = j.stream.getPentacleStreamState().optimisticSends?.[id];
    expect(failed).toMatchObject({status:'failed', text:caption});
    const retry = j.stream.retryOptimisticSend(id);
    await flush();
    expect(j.socket.frames(read)).toHaveLength(3);
    expect(j.socket.sends()).toEqual([]);
    answer(j);
    await flush();
    land(j);
    await retry;
    expect(j.socket.sends()[0]).toMatchObject({optimistic_id:id, request_id:failed!.request_id});
    expect(draftRevision(binding.streamId)).toBe(revision);
    expect(outboxStore.snapshot().drafts[binding.streamId]).toBe(caption);
  } finally { j.cleanup(); }
});

test('a contextual denial wins over a still pending question verification in the same thread', async () => {
  const j = await connect([session]);
  try {
    const thread = {threadId: binding.threadId, questionId:'q-registered', notificationId:'n-registered'};
    const pending = j.stream.answerDaemonPrompt({questionId:thread.questionId, thread, text:'Feedback'});
    void pending.catch(() => undefined);
    await flush();
    answer(j);
    await flush();
    const status = j.socket.frames('prompt.status').at(-1)!;
    expect(status.question_id).toBe(thread.questionId);
    const check = j.stream.verifyChatRegistration(binding);
    answer(j, {type:read+'.error', error_code:'thread_not_found'});
    await expect(check).rejects.toThrow(unknown);
    j.socket.message({type:'prompt.status.ok', ok:true, request_id:status.request_id,
      question:{state:'open', question_id:thread.questionId, notification_id:thread.notificationId,
        current_thread_id:thread.threadId, envelope:{question_id:thread.questionId}}});
    await flush();
    expect(j.socket.frames('prompt.answer')).toEqual([]);
    await expect(pending).rejects.toMatchObject({errorCode:'thread_question_changed'});
  } finally { j.cleanup(); }
});

test.each(['before', 'after', 'other'])('a refusal adjacent to the final registration reply (%s)', async order => {
  const j = await connect([session]);
  try {
    const {optimisticId, work} = send(j);
    await flush();
    const type = 'thread_ledger.timeline';
    const denied = j.stream.readThreadLedger({type, full:true, thread:order === 'other' ? 'other-thread' : binding.threadId}, 'concurrent-read');
    if (order === 'after') answer(j);
    j.socket.message({type:type+'.error', error_code:'thread_not_found', request_id:'concurrent-read'});
    if (order !== 'after') answer(j);
    await expect(denied).rejects.toThrow();
    await flush();
    if (order === 'other') {
      land(j);
      await work;
    } else {
      expect(j.socket.sends()).toEqual([]);
      await expect(work).rejects.toThrow(unknown);
      expect(j.stream.getPentacleStreamState().optimisticSends?.[optimisticId])
        .toMatchObject({status:'failed', text:'my draft'});
    }
  } finally { j.cleanup(); }
});
