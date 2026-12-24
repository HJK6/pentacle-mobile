import {
  authenticate,
  connect,
  flush,
  origin,
  originId,
  MockWebSocket,
  mockDisk,
  scope,
} from './helpers/outboxTransport';

test('U9 text is committed before a socket send and restored once with the original identity after a kill', async () => {
  const j = await connect();
  let durableAtWire = false;
  const send = j.socket.send.bind(j.socket);
  j.socket.send = (raw) => {
    const f = JSON.parse(raw);
    if (f.type === 'send')
      durableAtWire = [...mockDisk.values()].some((b) => b.toString().includes(f.request_id));
    send(raw);
  };
  const id = j.stream.sendTurn(originId, 'Synthetic durable text');
  const sent = j.stream.sendPentacleMessage({
    streamId: originId,
    text: 'Synthetic durable text',
    optimisticId: id!,
  });
  await flush();
  const frame = j.socket.sends()[0];
  expect(frame).toBeDefined();
  expect(durableAtWire).toBe(true);
  expect([...mockDisk.values()].some((b) => b.toString().includes(frame.request_id))).toBe(true);
  j.cleanup();
  await sent.catch(() => undefined);
  jest.resetModules();
  const fresh = await connect();
  await flush();
  const replay = fresh.socket.sends();
  expect(replay).toHaveLength(1);
  expect(replay[0]).toEqual(frame);
  fresh.socket.message({
    type: 'send.result',
    request_id: frame.request_id,
    to_stream_id: originId,
    delivery: 'landed',
  });
  await flush();
  fresh.cleanup();
});
test('U9 prompt.answer offline survives process death, replays exact frame, and already_answered settles it', async () => {
  const j = await connect();
  j.socket.close();
  await flush();
  await j.stream.answerDaemonPrompt({
    questionId: 'owned-question',
    selections: ['owned'],
    text: 'Synthetic note',
  });
  const store = require('../src/services/outboxStore').outboxStore;
  const entry = store.snapshot().entries.find((e: any) => e.kind === 'prompt_answer');
  expect(entry.frame).toMatchObject({
    question_id: 'owned-question',
    text: 'Synthetic note',
    selections: ['owned'],
  });
  j.cleanup();
  jest.resetModules();
  const fresh = await connect();
  fresh.socket.answerError = 'already_answered';
  await flush();
  expect(fresh.socket.frames('prompt.answer')).toEqual([entry.frame]);
  expect(require('../src/services/outboxStore').outboxStore.snapshot().entries).toEqual([]);
  fresh.cleanup();
});
test('U9 legacy send is persisted before dismiss and resumes the remaining send leg after a kill', async () => {
  const j = await connect();
  const optimisticId = j.stream.beginOptimisticQuestionAnswer({
    streamId: originId,
    text: 'Synthetic answer',
  })!;
  const pending = await j.stream.persistLegacyAnswer({
    streamId: originId,
    optimisticId,
    host: origin.host as string,
    sessionName: origin.session_name as string,
    questionKey: 'owned-key',
    text: 'Synthetic answer',
  });
  expect(pending).not.toBeNull();
  expect(j.socket.frames('question.dismiss')).toEqual([]);
  const store = require('../src/services/outboxStore').outboxStore;
  await store.update(pending!.id, (e: any) => ({
    ...e,
    legs: { dismissed: true },
  }));
  j.cleanup();
  jest.resetModules();
  const fresh = await connect();
  await flush();
  expect(fresh.socket.frames('question.dismiss')).toEqual([]);
  expect(fresh.socket.sends()).toHaveLength(1);
  fresh.cleanup();
});
test('U9 another credential cannot restore or replay exact answer frames', async () => {
  const j = await connect();
  j.socket.close();
  await flush();
  await j.stream.answerDaemonPrompt({
    questionId: 'owned-question',
    text: 'Synthetic',
  });
  const store = require('../src/services/outboxStore').outboxStore;
  await store.setScope({ ...scope, credentialId: 'other-operator' });
  expect(store.snapshot().entries).toEqual([]);
  expect(store.snapshot().heldCount).toBe(1);
  j.cleanup();
});
test('U9 a restored text older than 30 minutes stays visible for Retry without a wire attempt', async () => {
  const j = await connect();
  const store = require('../src/services/outboxStore').outboxStore;
  await store.put({
    kind: 'text',
    id: 'old-opt',
    streamId: originId,
    createdAt: Date.now() - 31 * 60 * 1000,
    frame: {
      type: 'send',
      stream_id: originId,
      msg_id: 'old-opt',
      message: 'Synthetic old text',
      request_id: 'send-old',
    },
  });
  j.cleanup();
  jest.resetModules();
  const fresh = await connect();
  await flush();
  expect(fresh.socket.sends()).toEqual([]);
  expect(fresh.stream.getPentacleStreamState().optimisticSends?.['old-opt']).toMatchObject({
    status: 'failed',
    request_id: 'send-old',
  });
  fresh.cleanup();
});
test('U9 notification resolve is restored with its original request id after an offline kill', async () => {
  const j = await connect();
  j.socket.close();
  await flush();
  await j.stream.resolveNotification({
    notification_id: 'owned-action',
    action_kind: 'ack',
  });
  const store = require('../src/services/outboxStore').outboxStore;
  const entry = store.snapshot().entries.find((e: any) => e.kind === 'notification_resolve');
  expect(entry).toBeDefined();
  j.cleanup();
  jest.resetModules();
  const fresh = await connect();
  await flush();
  expect(fresh.socket.frames('notification.resolve')).toEqual([entry.frame]);
  fresh.socket.message({
    type: 'notification.resolve.ok',
    request_id: entry.id,
  });
  await flush();
  expect(require('../src/services/outboxStore').outboxStore.get(entry.id)).toBeUndefined();
  fresh.cleanup();
});
test('U9 a hard prompt error is terminal and its exact answer is retained without automatic replay', async () => {
  const j = await connect();
  j.socket.answerError = 'expired';
  await expect(
    j.stream.answerDaemonPrompt({
      questionId: 'owned-expired',
      text: 'Synthetic',
    }),
  ).rejects.toMatchObject({ errorCode: 'expired' });
  const store = require('../src/services/outboxStore').outboxStore;
  expect(store.snapshot().entries[0]).toMatchObject({
    kind: 'prompt_answer',
    error: 'expired',
  });
  j.cleanup();
  jest.resetModules();
  const fresh = await connect();
  await flush();
  expect(fresh.socket.frames('prompt.answer')).toEqual([]);
  fresh.cleanup();
});
test('U9 a composer loaded after hydration still sees its persisted scoped draft', async () => {
  const j=await connect(),store=require('../src/services/outboxStore').outboxStore;
  await store.setDraft(originId,'Synthetic retained draft');
  const drafts=require('../src/services/composerDrafts') as typeof import('../src/services/composerDrafts');
  // A failed send may restore only the current revision; initial hydration is revision zero.
  expect(drafts.draftRevision(originId)).toBe(0);
  drafts.setDraft(originId,old => {expect(old).toBe('Synthetic retained draft');return old;}); await flush();
  j.cleanup();
});

describe('a card answer belongs to one account', () => {
  const envelope = (credential: string) => 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({
    client_kind: 'pentacle-mobile', credential_id: credential,
    proof_key: Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64url'), version: 2,
  })).toString('base64url');
  const FIRST = envelope(scope.credentialId);
  const SECOND = envelope('123e4567-e89b-12d3-a456-426614174001');
  const latest = () => MockWebSocket.instances.at(-1)!;
  const snapshot = () => latest().message({ type: 'snapshot', sessions: [origin], events: [] });
  const accept = async () => { authenticate(latest()); await flush(); snapshot(); await flush(); };
  const answers = (type = 'notification.resolve') => MockWebSocket.instances.flatMap((socket) => socket.frames(type));
  const outbox = () => require('../src/services/outboxStore').outboxStore;
  const holdPut = (nth = 1) => {
    const store = outbox(), commit = store.commit.bind(store);
    let release!: () => void, count = 0;
    const held = new Promise<void>((resolve) => { release = resolve; });
    store.commit = async (entry: unknown) => { if (++count === nth) await held; return commit(entry); };
    return release;
  };

  test('an answer queued under a refused account never leaves on another one and leaves once on its own', async () => {
    const j = await connect();
    j.socket.close();
    await flush();
    await j.stream.resolveNotification({ notification_id: 'card', action_kind: 'ack' });
    jest.advanceTimersByTime(1_000);
    authenticate(latest());
    latest().message({ type: 'hello.error', error_code: 'operator_auth_invalid' });
    await flush();
    const before = answers().length;
    j.stream.setPentacleAuthToken(SECOND);
    await accept();
    latest().close();
    jest.advanceTimersByTime(1_000);
    await accept();
    expect(answers()).toHaveLength(before);
    j.stream.setPentacleAuthToken(FIRST);
    await accept();
    expect(latest().frames('notification.resolve')).toHaveLength(1);
    const { request_id } = latest().frames('notification.resolve')[0];
    latest().message({ type: 'notification.resolve.ok', request_id });
    await flush();
    latest().close();
    jest.advanceTimersByTime(1_000);
    await accept();
    expect(latest().frames('notification.resolve')).toEqual([]);
    expect(outbox().snapshot().entries).toEqual([]);
    j.cleanup();
  });

  test('an answer without a reply when the account changes stays saved and reports no failure', async () => {
    const j = await connect();
    const resolved = j.stream.resolveNotification({ notification_id: 'card', action_kind: 'ack' });
    await flush();
    const [sent] = j.socket.frames('notification.resolve');
    j.stream.setPentacleAuthToken(SECOND);
    expect(await resolved).toBe(true);
    // The old account's reply comes too late: it settles nothing.
    j.socket.message({ type: 'notification.resolve.ok', request_id: sent.request_id });
    await accept();
    expect(latest().frames('notification.resolve')).toEqual([]);
    j.stream.setPentacleAuthToken(FIRST);
    await accept();
    expect(latest().frames('notification.resolve')).toEqual([sent]);
    j.cleanup();
  });

  test('a save that ends after the change stays with its account and does not send the answer of the new one again', async () => {
    const j = await connect();
    const release = holdPut();
    const first = j.stream.resolveNotification({ notification_id: 'card', action_kind: 'ack' });
    await flush();
    j.stream.setPentacleAuthToken(SECOND);
    await accept();
    void j.stream.resolveNotification({ notification_id: 'card', action_kind: 'dismiss' } as never).catch(() => undefined);
    await flush();
    expect(latest().frames('notification.resolve')).toHaveLength(1);
    release();
    expect(await first).toBe(true);
    await flush();
    expect(latest().frames('notification.resolve')).toHaveLength(1);
    j.stream.setPentacleAuthToken(FIRST);
    await accept();
    expect(latest().frames('notification.resolve')).toEqual([expect.objectContaining({ action_kind: 'ack' })]);
    j.cleanup();
  });

  test('an answer whose save had not started at the change is never saved under the other account', async () => {
    const j = await connect();
    const answer = j.stream.resolveNotification({ notification_id: 'card', action_kind: 'ack' }).then(() => 'kept', () => 'refused');
    j.stream.setPentacleAuthToken(SECOND);
    await flush();
    expect(await answer).toBe('refused');
    await accept();
    expect(answers()).toEqual([]);
    expect(outbox().snapshot().entries).toEqual([]);
    j.cleanup();
  });

  test.each([['the dismissal', 2], ['the text', 3]])('a legacy card answer stops at the change while %s is being saved', async (_step, nth) => {
    const j = await connect();
    const optimisticId = j.stream.beginOptimisticQuestionAnswer({ streamId: originId, text: 'Synthetic answer' })!;
    const release = holdPut(nth);
    const pending = await j.stream.persistLegacyAnswer({ streamId: originId, optimisticId, host: origin.host as string,
      sessionName: origin.session_name as string, questionKey: 'owned-key', text: 'Synthetic answer' });
    void pending!.dispatch().catch(() => undefined);
    await flush();
    expect(answers('question.dismiss')).toHaveLength(1);
    j.stream.setPentacleAuthToken(SECOND);
    await accept();
    release();
    await flush();
    expect(answers('send')).toEqual([]);
    expect(outbox().snapshot().entries).toEqual([]);
    j.stream.setPentacleAuthToken(FIRST);
    await accept();
    expect(latest().sends()).toHaveLength(1);
    expect(latest().sends()[0].text ?? latest().sends()[0].message).toBe('Synthetic answer');
    j.cleanup();
  });
});
