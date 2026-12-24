import {
  rearmOfflineQueuedSends,
  eligibleReconnectReplayOptimisticIds,
} from '../src/services/reconnectReplay';
import { initialPentacleStreamState, sendOptimisticMessage } from 'pentacle-chat-core';
test('U12 photo request ids never enter generic reconnect replay, including before hydration', () => {
  const s = sendOptimisticMessage(initialPentacleStreamState, {
    streamId: 'hosta:chat',
    optimisticId: 'opt',
    requestId: 'photo-123',
    text: 'Synthetic photo',
    createdAt: 1000,
    socketGeneration: 1,
    windowStartedAt: null,
  });
  const armed = rearmOfflineQueuedSends(s, 2, 1100);
  expect(armed).toBe(s);
  expect(eligibleReconnectReplayOptimisticIds(armed, 2, 1100)).toEqual([]);
});

// The transport fixture mocks only filesystem/native boundaries and the daemon peer.
import { connect, flush, originId, image, mockDisk } from './helpers/outboxTransport';
test('U12 commit is acknowledged before image bytes; after the last upload ACK the client never sends', async () => {
  const j = await connect(undefined, true);
  const optimisticId = j.stream.sendTurn(originId, 'Synthetic photo', [
    { key: 'local', mime: 'image/jpeg' },
  ])!;
  const wire = await j.stream.sendPhotoOutbox(optimisticId, [image]);
  await flush();
  expect(wire).toHaveLength(1);
  expect(j.socket.frames('outbound.commit')).toHaveLength(1);
  const types = j.socket.sent.map((f) => f.type);
  expect(types.indexOf('outbound.commit')).toBeLessThan(types.indexOf('upload_blob_init'));
  await j.stream.sendPentacleMessage({
    streamId: originId,
    text: 'Synthetic photo',
    optimisticId,
    attachments: wire,
  });
  expect(j.socket.sends()).toEqual([]);
  const store = require('../src/services/outboxStore').outboxStore;
  expect(store.snapshot().entries[0]).toMatchObject({
    kind: 'photo',
    committed: true,
    uploaded: [wire[0].key],
  });
  j.cleanup();
});
test('a photo that lands before its upload is recorded settles without a sign-in error', async () => {
  const j = await connect(undefined, true);
  const id = j.stream.sendTurn(originId, 'Synthetic photo', [{ key: 'local', mime: 'image/jpeg' }])!;
  const store = require('../src/services/outboxStore').outboxStore;
  const update = store.update.bind(store);
  jest.spyOn(store, 'update').mockImplementation(async (...args: unknown[]) => {
    const entry = store.snapshot().entries[0];
    // The server owns a committed send and can finish it before the client records the upload.
    if (entry?.committed && !entry.uploaded.length) {
      j.socket.message({
        type: 'send.result',
        request_id: entry.frame.request_id,
        to_stream_id: originId,
        delivery: 'landed',
      });
      await flush();
    }
    return update(...args);
  });
  await expect(j.stream.sendPhotoOutbox(id, [image])).resolves.toHaveLength(1);
  await flush();
  expect(store.snapshot().entries).toEqual([]);
  expect(j.socket.sends()).toEqual([]);
  expect(j.stream.getPentacleStreamState().optimisticSends?.[id]?.status).not.toBe('failed');
  j.cleanup();
});
test('a photo whose account changes during upload still reports sign-in', async () => {
  const j = await connect(undefined, true);
  const id = j.stream.sendTurn(originId, 'Synthetic photo', [{ key: 'local', mime: 'image/jpeg' }])!;
  const store = require('../src/services/outboxStore').outboxStore;
  const update = store.update.bind(store);
  jest.spyOn(store, 'update').mockImplementation(async (...args: unknown[]) => {
    if (store.snapshot().entries[0]?.committed) await store.setScope(null);
    return update(...args);
  });
  await expect(j.stream.sendPhotoOutbox(id, [image])).rejects.toMatchObject({ code: 'auth_needed' });
  j.cleanup();
});
test.each(['before the last save', 'after the last save', 'still saving'])('a photo discarded %s is never sent', async timing => {
  const j = await connect(undefined, false);
  const id = j.stream.sendTurn(originId, 'Synthetic photo', [{ key: 'local', mime: 'image/jpeg' }])!;
  const store = require('../src/services/outboxStore').outboxStore;
  const update = store.update.bind(store);
  let discard: Promise<boolean> | undefined;
  jest.spyOn(store, 'update').mockImplementation(async (...args: unknown[]) => {
    if (discard) return update(...args);
    const saved = timing === 'before the last save' ? null : await update(...args);
    discard = j.stream.discardPhotoOutbox(id);
    if (timing !== 'still saving') await discard;
    return saved ?? update(...args);
  });
  // A send that does go out would wait for its receipt, so observe the wire instead of the result.
  const work = j.stream.sendPhotoOutbox(id, [image]).catch((error: Error) => error);
  await flush();
  await expect(discard).resolves.toBe(true);
  await flush();
  expect(j.socket.sends()).toEqual([]);
  await expect(work).resolves.toHaveLength(1);
  expect(store.snapshot().entries).toEqual([]);
  j.cleanup();
});
test('U12 no capability sends the ordinary frame once from the owned photo entry', async () => {
  const j = await connect();
  const id = j.stream.sendTurn(originId, 'Synthetic legacy photo')!;
  const work = j.stream.sendPhotoOutbox(id, [image]);
  await flush();
  const send = j.socket.sends()[0];
  expect(send).toBeDefined();
  expect(j.socket.frames('outbound.commit')).toEqual([]);
  j.socket.message({
    type: 'send.result',
    request_id: send.request_id,
    to_stream_id: originId,
    delivery: 'landed',
  });
  await work;
  await flush();
  expect(require('../src/services/outboxStore').outboxStore.snapshot().entries).toEqual([]);
  j.cleanup();
});
test('U13 an in-flight committed photo cannot discard staged bytes; cancelled proof removes them', async () => {
  const j = await connect(undefined, true),
    id = j.stream.sendTurn(originId, 'Synthetic photo')!;
  await j.stream.sendPhotoOutbox(id, [image]);
  const store = require('../src/services/outboxStore').outboxStore;
  const entry = store.snapshot().entries[0];
  const path = entry.attachments[0].staged_path;
  j.socket.outboundState = 'in_flight';
  await expect(j.stream.discardPhotoOutbox(id)).resolves.toBe(false);
  expect(mockDisk.has(path)).toBe(true);
  j.socket.outboundState = 'cancelled';
  await expect(j.stream.discardPhotoOutbox(id)).resolves.toBe(true);
  expect(mockDisk.has(path)).toBe(false);
  j.cleanup();
});
test('U12 an interrupted image resumes from its Documents copy after relaunch with a healthy first socket', async () => {
  const j=await connect(undefined,true),id=j.stream.sendTurn(originId,'Synthetic interrupted photo')!;
  j.socket.holdImageUploads=true;
  const work=j.stream.sendPhotoOutbox(id,[image]).catch(()=>undefined); await flush();
  expect(j.socket.frames('outbound.commit')).toHaveLength(1);
  const saved=require('../src/services/outboxStore').outboxStore.snapshot().entries[0];
  expect(saved).toMatchObject({kind:'photo',committed:true,uploaded:[]});
  mockDisk.delete(image.uri); j.socket.close(); await work; j.cleanup(); jest.resetModules();
  const fresh=await connect(undefined,true); await flush();
  expect(fresh.socket.frames('upload_blob_init')).toHaveLength(1);
  expect(fresh.socket.frames('outbound.commit')).toEqual([]); expect(fresh.socket.sends()).toEqual([]);
  expect(require('../src/services/outboxStore').outboxStore.snapshot().entries[0].uploaded).toEqual([saved.attachments[0].sha256]); fresh.cleanup();
});

test.each([true, false])('U12 photo reply targets survive persistence and restore (capability=%s)', async capability => {
  const reply = { reply_to_message_id: 'synthetic-parent', reply_to_question_id: 'synthetic-question' };
  const j = await connect(undefined, capability);
  const id = j.stream.appendOptimisticUserMessage(originId, 'Synthetic photo',
    [{ key: 'local', mime: 'image/jpeg' }],
    { replyToMessageId: reply.reply_to_message_id, replyToQuestionId: reply.reply_to_question_id });
  j.socket.holdImageUploads = true;
  const work = j.stream.sendPhotoOutbox(id, [image]).catch(() => undefined);
  let saved: any;
  try {
    await flush();
    saved = require('../src/services/outboxStore').outboxStore.snapshot().entries[0];
    expect(saved.frame).toMatchObject(reply);
    if (capability) expect(j.socket.frames('outbound.commit')[0].send_mandate).toMatchObject(reply);
  } finally { j.socket.close(); await work; j.cleanup(); }

  const fresh = await connect(undefined, capability);
  try {
    await flush();
    const restored = require('../src/services/outboxStore').outboxStore.snapshot().entries[0];
    expect(restored.frame).toMatchObject({ ...reply, request_id: saved.frame.request_id });
    if (capability) {
      expect(fresh.socket.frames('outbound.commit')).toEqual([]);
      expect(fresh.socket.sends()).toEqual([]);
    } else {
      expect(fresh.socket.sends()).toHaveLength(1);
      expect(fresh.socket.sends()[0]).toMatchObject({ ...reply, request_id: saved.frame.request_id });
    }
  } finally { fresh.cleanup(); }
});

const home = () => require('../src/config/local').getAssistantStreamId() as string;
const homeSessions = () => [{ ...require('./helpers/outboxTransport').origin, stream_id: home(), capabilities: { home_direct_reply_v1: true } }];

test('a photo reply to an assistant line is committed early with its link and never sent again', async () => {
  const j = await connect(homeSessions(), true);
  try {
    const id = j.stream.sendTurn(home(), 'Caption', [{ key: 'local', mime: 'image/jpeg' }], { replyToMessageId: 'publication:11' })!;
    await j.stream.sendPhotoOutbox(id, [image]);
    await flush();
    const [commit] = j.socket.frames('outbound.commit');
    expect(commit.send_mandate.reply_to_message_id).toBe('publication:11');
    expect(commit.send_mandate).not.toHaveProperty('reply_to_question_id');
    expect(j.socket.sends()).toEqual([]);
  } finally { j.cleanup(); }
});

test.each([false, true])('a photo reply that the daemon refused stays failed after a restart until Retry (early commit: %s)', async early => {
  const j = await connect(homeSessions(), early);
  const id = j.stream.sendTurn(home(), 'Caption', [{ key: 'local', mime: 'image/jpeg' }], { replyToMessageId: 'publication:11' })!;
  const refused = 'assistant_explicit_reply_unresolved';
  try {
    if (early) {
      j.socket.outboundState = 'failed';
      j.socket.outboundCode = refused;
      await j.stream.sendPhotoOutbox(id, [image]);
      await flush();
      expect(j.socket.sends()).toEqual([]);
      expect(j.stream.getPentacleStreamState().optimisticSends?.[id]?.status).toBe('failed');
    }
    // After a refused early commit this is the person's Retry.
    const work = (early ? j.stream.retryOptimisticSend(id) : j.stream.sendPhotoOutbox(id, [image])).catch(() => undefined);
    await flush();
    const [sent] = j.socket.sends();
    expect(sent).toMatchObject({ stream_id: home(), reply_to_message_id: 'publication:11' });
    j.socket.message({ type: 'send.error', request_id: sent.request_id, error_code: refused, error: refused });
    await work;
    await flush();
    expect(j.stream.getPentacleStreamState().optimisticSends?.[id]?.status).toBe('failed');
  } finally { j.cleanup(); }
  const fresh = await connect(homeSessions(), early);
  try {
    await flush();
    expect(fresh.socket.sends()).toEqual([]);
    expect(fresh.stream.getPentacleStreamState().optimisticSends?.[id]?.status).toBe('failed');
    void fresh.stream.retryOptimisticSend(id).catch(() => undefined);
    await flush();
    expect(fresh.socket.sends()).toEqual([expect.objectContaining({ stream_id: home(), reply_to_message_id: 'publication:11' })]);
  } finally { fresh.cleanup(); }
});
