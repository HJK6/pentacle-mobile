import { connect, retain, flush, originId, mockDisk, scope, MockWebSocket } from './helpers/outboxTransport';

test.each([
  ['uses the transcript field', 'speech held in the provider queue', 'speech held in the provider queue'],
  ['supports an older daemon', undefined, ''],
])('a queued server-owned voice message %s before the USER echo', async (_case, displayText, expectedText) => {
  const j = await connect(undefined, true);
  try {
    const take = await retain(j);
    await j.voiceDelivery.send(take.recordingId);
    await flush();
    const mandate = j.socket.frames('upload_blob_init')[0].send_mandate;
    j.socket.outboundState = 'proved';
    j.socket.outboundDisplayText = displayText;
    j.socket.receiptState = 'landed';
    j.socket.receiptReason = 'provider_queued';

    await j.voiceDelivery.drain();
    await flush();

    const core = require('pentacle-chat-core') as typeof import('pentacle-chat-core');
    const detail = core.selectSessionDetail(j.stream.getPentacleStreamState(), originId, { visibleCount: 'all' });
    const rows = detail?.transcriptItems.filter(row => row.optimisticId === mandate.optimistic_id);
    expect(j.socket.sends()).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows?.[0].receiptCaption).toBe('queued');
    expect(rows?.[0].text).toBe(expectedText);
  } finally {
    j.cleanup();
  }
});

test('U7 identity and frozen mandate persist before init; acknowledged server ownership never transcribes or sends', async () => {
  const j = await connect(undefined, true),
    take = await retain(j);
  await j.voiceDelivery.send(take.recordingId);
  await flush();
  const initial = j.socket.frames('upload_blob_init')[0];
  expect(initial.send_mandate).toMatchObject({
    request_id: expect.stringMatching(/^voice-send-/),
    original_request: { logical_id: take.recordingId },
    text_prefix: '',
  });
  expect(j.store.get(take.recordingId)).toMatchObject({
    serverMandate: { mandate: initial.send_mandate },
    delivery: { phase: 'server_owned' },
  });
  expect(j.socket.frames('transcribe_blob')).toEqual([]);
  expect(j.socket.sends()).toEqual([]);
  j.socket.outboundState = 'proved';
  j.socket.receiptState = 'landed';
  await j.voiceDelivery.drain();
  await flush();
  expect(j.store.get(take.recordingId)).toBeUndefined();
  expect(j.socket.sends()).toEqual([]);
  j.cleanup();
});
test('U8 a failed mandate retries on the client with the same identity and never commits a second mandate', async () => {
  const j = await connect(undefined, true),
    take = await retain(j);
  await j.voiceDelivery.send(take.recordingId);
  await flush();
  const original = j.socket.frames('upload_blob_init')[0].send_mandate;
  j.socket.outboundState = 'failed';
  j.socket.outboundCode = 'transcribe_unavailable';
  await j.voiceDelivery.drain();
  expect(j.voiceDelivery.snapshot().takes[0]).toMatchObject({
    status: 'failed',
    error: 'Transcription is unavailable right now. Try again in a moment.',
  });
  const retry = j.voiceDelivery.retry(take.recordingId);
  await flush();
  const sent = j.socket.sends()[0];
  j.socket.message({
    type: 'send.result',
    request_id: sent.request_id,
    to_stream_id: originId,
    delivery: 'landed',
  });
  await retry;
  await flush();
  expect(j.socket.sends()[0]).toMatchObject({
    request_id: original.request_id,
    msg_id: original.optimistic_id,
    message: 'spoken detail',
  });
  expect(j.socket.frames('upload_blob_init')).toHaveLength(1);
  j.cleanup();
});
test('U8 an in-flight cancel retains audio and checking ownership, then resolves by receipt', async () => {
  const j = await connect(undefined, true),
    take = await retain(j);
  await j.voiceDelivery.send(take.recordingId);
  await flush();
  j.socket.outboundState = 'in_flight';
  await j.voiceDelivery.discard(take.recordingId);
  expect(j.store.get(take.recordingId)?.audio).toEqual(take.audio);
  expect(j.store.get(take.recordingId)?.delivery.phase).toBe('checking');
  j.socket.outboundState = 'proved';
  j.socket.receiptState = 'landed';
  await j.voiceDelivery.drain();
  await flush();
  expect(j.store.get(take.recordingId)).toBeUndefined();
  j.cleanup();
});
test('U7 capability advertised but server_send absent uses the identical pre-upload identity on the legacy path', async () => {
  const j = await connect(undefined, true),
    take = await retain(j);
  j.socket.serverSend = false;
  const sending = j.voiceDelivery.send(take.recordingId);
  await flush();
  const init = j.socket.frames('upload_blob_init')[0],
    send = j.socket.sends()[0];
  expect(init.send_mandate.request_id).toBe(send.request_id);
  expect(init.send_mandate.optimistic_id).toBe(send.msg_id);
  expect(j.socket.frames('transcribe_blob')).toHaveLength(1);
  j.socket.message({
    type: 'send.result',
    request_id: send.request_id,
    to_stream_id: originId,
    delivery: 'landed',
  });
  await sending;
  j.cleanup();
});
test('U8 not_landed rotates only the request after terminal failure, retaining logical/message ids and issuing no second mandate', async () => {
  const j = await connect(undefined, true),
    take = await retain(j);
  await j.voiceDelivery.send(take.recordingId);
  await flush();
  const original = j.socket.frames('upload_blob_init')[0].send_mandate;
  j.socket.outboundState = 'failed';
  j.socket.outboundCode = 'not_landed';
  await j.voiceDelivery.drain();
  const retry = j.voiceDelivery.retry(take.recordingId);
  await flush();
  const send = j.socket.sends()[0];
  expect(send.request_id).not.toBe(original.request_id);
  expect(send.msg_id).toBe(original.optimistic_id);
  expect(j.store.get(take.recordingId)?.sequence).toBe(2);
  expect(j.socket.frames('upload_blob_init')).toHaveLength(1);
  j.socket.message({
    type: 'send.result',
    request_id: send.request_id,
    to_stream_id: originId,
    delivery: 'landed',
  });
  await retry;
  j.cleanup();
});
test('U7 an accepted init followed by an interrupted audio chunk resumes upload and repeats the exact mandate', async () => {
  const j=await connect(undefined,true),take=await retain(j); j.socket.holdAudioChunks=true;
  const sending=j.voiceDelivery.send(take.recordingId); await flush();
  const init=j.socket.frames('upload_blob_init')[0]; expect(init.send_mandate).toBeDefined();
  j.socket.close(); await sending; j.cleanup(); jest.resetModules();
  const fresh=await connect(undefined,true); await flush();
  // Foreground recovery honors the retained retry delay.
  jest.advanceTimersByTime(2000); await flush();
  expect(fresh.socket.frames('upload_blob_init')[0].send_mandate).toEqual(init.send_mandate);
  expect(fresh.store.get(take.recordingId)?.delivery.phase).toBe('server_owned');
  expect(fresh.socket.frames('transcribe_blob')).toEqual([]); expect(fresh.socket.sends()).toEqual([]); fresh.cleanup();
});

test('U8 repeated not_landed after server handoff rotates the latest client intent without another mandate', async () => {
  const j = await connect(undefined, true), take = await retain(j);
  try {
    await j.voiceDelivery.send(take.recordingId);
    await flush();
    const original = j.store.get(take.recordingId)!.serverMandate!;
    j.socket.outboundState = 'failed';
    j.socket.outboundCode = 'not_landed';
    await j.voiceDelivery.drain();
    await flush();
    const firstRetry = j.voiceDelivery.retry(take.recordingId);
    await flush();
    const second = j.socket.sends()[0];
    expect(second).toBeDefined();
    j.socket.receiptState = 'not_landed';
    j.socket.message({ type: 'send.result', request_id: second.request_id,
      to_stream_id: originId, delivery: 'not_landed' });
    await flush();
    await firstRetry;
    await j.voiceDelivery.checkAgain(take.recordingId);
    expect(j.store.get(take.recordingId)?.delivery.phase).toBe('not_landed');

    j.socket.receiptState = 'unknown';
    const nextRetry = j.voiceDelivery.retry(take.recordingId);
    await flush();
    expect(j.socket.sends()).toHaveLength(2);
    const third = j.socket.sends()[1];
    expect(third).toEqual({ ...second, request_id: expect.any(String) });
    expect(third.request_id).not.toBe(second.request_id);
    expect(j.store.get(take.recordingId)).toMatchObject({
      sequence: 3, serverMandate: original, serverMandateFailed: true,
      dispatchIntent: { sequence: 3, requestId: third.request_id },
    });
    expect(j.socket.frames('upload_blob_init')).toHaveLength(1);
    expect(j.socket.frames('outbound.commit')).toEqual([]);
    j.socket.message({ type: 'send.result', request_id: third.request_id,
      to_stream_id: originId, delivery: 'landed' });
    await nextRetry;
    await flush();
    expect(j.store.get(take.recordingId)).toBeUndefined();
  } finally { j.cleanup(); }
});

test('U8 terminal server handoff respects the attempt limit before rotating', async () => {
  const initial = await connect(undefined, true), take = await retain(initial);
  initial.cleanup();
  // Hydrate the valid final sequence directly instead of exercising 999 retries.
  const path = [...mockDisk.keys()].find(p => p.endsWith('manifest.json')
    && JSON.parse(mockDisk.get(p)!.toString()).recordingId === take.recordingId)!;
  const manifest = JSON.parse(mockDisk.get(path)!.toString());
  mockDisk.set(path, Buffer.from(JSON.stringify({ ...manifest, sequence: 1000 })));
  const j = await connect(undefined, true);
  try {
    await j.voiceDelivery.send(take.recordingId);
    await flush();
    j.socket.outboundState = 'failed';
    j.socket.outboundCode = 'not_landed';
    await j.voiceDelivery.drain();
    await flush();
    const original = j.store.get(take.recordingId)!.serverMandate!;
    await j.voiceDelivery.retry(take.recordingId);
    expect(j.store.get(take.recordingId)).toMatchObject({
      sequence: 1000, serverMandate: original,
      delivery: { phase: 'failed', error: 'attempt_limit' },
    });
    // Pressing Retry again must not turn the exhausted handoff into another send.
    j.socket.receiptState = 'not_landed';
    const retryAgain = j.voiceDelivery.retry(take.recordingId);
    await flush();
    expect(j.socket.sends()).toEqual([]);
    await retryAgain;
    expect(j.store.get(take.recordingId)?.delivery).toMatchObject({
      phase: 'failed', error: 'attempt_limit',
    });
    expect(j.socket.sends()).toEqual([]);
    expect(j.socket.frames('upload_blob_init')).toHaveLength(1);
  } finally { j.cleanup(); }
});

test.each(['server_owned', 'checking'] as const)('manual check reconciles %s mandate without a client dispatch intent', async phase => {
  const j = await connect(undefined, true), take = await retain(j);
  try {
    await j.voiceDelivery.send(take.recordingId);
    await flush();
    const retained = j.store.get(take.recordingId)!;
    const mandate = retained.serverMandate;
    // Install the valid pre-proof shape through the store writer, not a frozen snapshot.
    await (j.store as any).mutate(take.recordingId, (value: any) => ({
      ...value, dispatchIntent: undefined, delivery: { ...value.delivery, phase },
    }));
    expect(j.store.get(take.recordingId)?.dispatchIntent).toBeUndefined();
    const before = j.socket.frames('outbound.get').length;
    await Promise.all([j.voiceDelivery.checkAgain(take.recordingId), j.voiceDelivery.checkAgain(take.recordingId)]);
    await flush();
    expect(j.socket.frames('outbound.get').length).toBeGreaterThan(before);
    expect(j.store.get(take.recordingId)?.serverMandate).toEqual(mandate);
    expect(j.store.get(take.recordingId)?.dispatchIntent).toBeUndefined();
    j.socket.outboundState = 'proved'; j.socket.receiptState = 'landed';
    await j.voiceDelivery.checkAgain(take.recordingId); await flush();
    expect(j.store.get(take.recordingId)).toBeUndefined();
    expect(j.socket.frames('upload_blob_init')).toHaveLength(1);
    expect(j.socket.frames('transcribe_blob')).toEqual([]);
    expect(j.socket.sends()).toEqual([]);
  } finally { j.cleanup(); }
});

test.each(['server_owned', 'checking'] as const)('manual %s lookup exposes authoritative failure without creating a client intent', async phase => {
  const j = await connect(undefined, true), take = await retain(j);
  try {
    await j.voiceDelivery.send(take.recordingId); await flush();
    await (j.store as any).mutate(take.recordingId, (value: any) => ({
      ...value, dispatchIntent: undefined, delivery: { ...value.delivery, phase },
    }));
    const original = j.store.get(take.recordingId)!;
    await j.voiceDelivery.checkAgain(take.recordingId);
    expect(j.store.get(take.recordingId)?.serverMandateFailed).toBeFalsy();
    j.socket.outboundState = 'failed'; j.socket.outboundCode = 'transcribe_unavailable';
    await j.voiceDelivery.checkAgain(take.recordingId); await flush();
    expect(j.voiceDelivery.snapshot().takes[0]).toMatchObject({ status: 'failed' });
    expect(j.store.get(take.recordingId)).toMatchObject({ serverMandateFailed: true, audio: original.audio, serverMandate: original.serverMandate });
    expect(j.store.get(take.recordingId)?.dispatchIntent).toBeUndefined();
    expect(j.socket.frames('upload_blob_init')).toHaveLength(1);
    expect(j.socket.frames('transcribe_blob')).toEqual([]); expect(j.socket.sends()).toEqual([]);
  } finally { j.cleanup(); }
});
test('manual checking after in-flight cancel without client intent accepts late proof and never dispatches', async () => {
  const j = await connect(undefined, true), take = await retain(j);
  try {
    await j.voiceDelivery.send(take.recordingId); await flush();
    await (j.store as any).mutate(take.recordingId, (value: any) => ({ ...value, dispatchIntent: undefined }));
    j.socket.outboundState = 'in_flight';
    await j.voiceDelivery.discard(take.recordingId);
    expect(j.store.get(take.recordingId)?.delivery.phase).toBe('checking');
    await Promise.all([j.voiceDelivery.checkAgain(take.recordingId), j.voiceDelivery.checkAgain(take.recordingId)]);
    expect(j.store.get(take.recordingId)?.audio).toEqual(take.audio);
    j.socket.outboundState = 'proved'; j.socket.receiptState = 'landed';
    await j.voiceDelivery.checkAgain(take.recordingId); await flush();
    expect(j.store.get(take.recordingId)).toBeUndefined();
    expect(j.socket.frames('upload_blob_init')).toHaveLength(1);
    expect(j.socket.frames('transcribe_blob')).toEqual([]); expect(j.socket.sends()).toEqual([]);
  } finally { j.cleanup(); }
});


test.each(['cancelled', 'in_flight', 'local removal', 'no_speech', 'legacy silence'])(
  'server voice returns the prefix only for a definite stop (%s)', async outcome => {
    const j = await connect(undefined, true);
    try {
      const {outboxStore} = require('../src/services/outboxStore') as typeof import('../src/services/outboxStore');
      await outboxStore.setScope(scope);
      await outboxStore.setDraft(originId, 'Typed');
      const take = await retain(j, {prefix: {textPrefix:'Typed', revision:outboxStore.draftRevision(originId)!}});
      expect(outboxStore.snapshot().drafts[originId]).toBe('');
      if (outcome === 'legacy silence') {
        j.socket.serverSend = false;
        j.socket.transcript = ' ';
      }
      await j.voiceDelivery.send(take.recordingId);
      await flush();
      if (outcome === 'no_speech') {
        j.socket.outboundState = 'failed';
        j.socket.outboundCode = 'no_speech';
        await j.voiceDelivery.drain();
      } else if (outcome !== 'legacy silence') {
        j.socket.outboundState = outcome;
        await j.voiceDelivery.discard(take.recordingId, {removeLocalCopy: outcome === 'local removal'});
      }
      await flush();
      expect(j.socket.sends()).toEqual([]);
      expect(outboxStore.snapshot().drafts[originId]).toBe(
        outcome === 'in_flight' || outcome === 'local removal' ? '' : 'Typed',
      );
      if (outcome === 'in_flight' || outcome === 'local removal')
        expect(j.store.get(take.recordingId)?.draft.textPrefix).toBe('Typed');
      if (outcome === 'no_speech' || outcome === 'legacy silence')
        expect(j.store.get(take.recordingId)?.draft.textPrefix).toBe('');
    } finally { j.cleanup(); }
  },
);

test.each(['refused return', 'refused dispatch'])('X preserves the prefix after %s', async failure => {
  const j = await connect(undefined, true);
  try {
    const {outboxStore} = require('../src/services/outboxStore') as typeof import('../src/services/outboxStore');
    const {removeVoiceMessage} = require('../src/components/voice/VoiceMessageStatus') as typeof import('../src/components/voice/VoiceMessageStatus');
    await outboxStore.setScope(scope);
    await outboxStore.setDraft(originId, 'Prefix');
    const take = await retain(j, {prefix:{textPrefix:'Prefix', revision:outboxStore.draftRevision(originId)!}});
    const legacy = failure === 'refused dispatch';
    const save = jest.spyOn(j.store, 'saveDispatchIntent');
    if (legacy) {
      j.socket.serverSend = false;
      save.mockRejectedValueOnce(Error('storage_write_failed'));
    }
    try { await j.voiceDelivery.send(take.recordingId); await flush(); }
    finally { save.mockRestore(); }
    const row = () => j.voiceDelivery.snapshot().takes.find(t => t.recordingId === take.recordingId)!;
    if (legacy) expect(row().manifest.transcription?.result.text).toBe('spoken detail');
    else {
      expect(row().status).toBe('server_owned');
      jest.setSystemTime(Date.now() + 130_000);
      expect(require('../src/services/voiceSendStatus').voiceSendNeedsAttention(row(), Date.now())).toBe(true);
    }
    j.socket.outboundState = legacy ? 'no_mandate' : 'cancelled';
    const move = jest.spyOn(outboxStore, 'moveVoiceDraft');
    if (!legacy) move.mockRejectedValueOnce(Error('storage_write_failed'));
    try {
      if (legacy) await removeVoiceMessage(row());
      else await expect(removeVoiceMessage(row())).rejects.toThrow('storage_write_failed');
    } finally { move.mockRestore(); }
    await flush();
    expect(j.socket.frames('outbound.cancel')).toHaveLength(1);
    expect(j.socket.sends()).toEqual([]);
    if (!legacy) {
      expect(j.store.get(take.recordingId)?.draft.textPrefix).toBe('Prefix');
      expect(row().status).toBe('failed');
      expect(outboxStore.snapshot().drafts[originId]).toBe('');
      await removeVoiceMessage(row());
    }
    expect(outboxStore.snapshot().drafts[originId]).toBe('Prefix');
    expect(j.store.get(take.recordingId)).toBeUndefined();
    expect(j.socket.sends()).toEqual([]);
  } finally { j.cleanup(); }
});

const dispatchCases = [false, true].flatMap(revision => [false, true].flatMap(typed =>
  [false, true].flatMap(landed => [false, true].map(restart => ({revision, typed, landed, restart})))));
test.each(dispatchCases)(
  'local recording X with revision=$revision typed=$typed landed=$landed restart=$restart',
  async ({revision, typed, landed, restart}) => {
    let j = await connect(undefined, false);
    try {
      const textPrefix = typed ? 'Typed' : '';
      const take = await retain(j, {prefix:{textPrefix, ...(revision && {revision:'original-draft'})}});
      if (restart) {
        j.cleanup();
        j = await connect(undefined, false);
        await flush();
      }
      const id = take.recordingId;
      expect(j.store.get(id)?.draft.textPrefix).toBe(textPrefix);
      const sending = j.voiceDelivery.send(id);
      await flush();
      const [frame] = j.socket.sends();
      expect(j.socket.sends()).toHaveLength(1);
      const message = typed ? 'Typed\nspoken detail' : 'spoken detail';
      expect(frame.message ?? frame.text).toBe(message);
      const row = j.voiceDelivery.snapshot().takes.find(t => t.recordingId === id)!;
      const path = j.store.ownedUri(take, 'manifest.json');
      if (landed) {
        j.socket.message({type:'send.result', request_id:frame.request_id, to_stream_id:originId, delivery:'landed'});
        await sending;
        await flush();
      }
      jest.setSystemTime(Date.now() + 130_000);
      expect(require('../src/services/voiceSendStatus').voiceSendNeedsAttention(row, Date.now())).toBe(true);
      await require('../src/components/voice/VoiceMessageStatus').removeVoiceMessage(row);
      await flush();
      const {outboxStore} = require('../src/services/outboxStore');
      expect(outboxStore.snapshot().drafts[originId] ?? '').toBe('');
      if (typed && !landed) {
        expect(j.store.get(id)).toBeDefined();
        const retained = j.store.get(id)!.dispatchIntent!;
        expect(retained.payload.message ?? retained.payload.text).toBe(message);
        expect(JSON.parse(mockDisk.get(path)!.toString()).dispatchIntent).toEqual(retained);
        expect(j.voiceDelivery.snapshot().takes.map(t => t.recordingId)).toContain(id);
        j.socket.message({type:'send.result', request_id:frame.request_id, to_stream_id:originId, delivery:'landed'});
        await sending;
        await flush();
      }
      expect(j.store.get(id)).toBeUndefined();
      expect(mockDisk.has(path)).toBe(false);
      expect(j.socket.sends()).toHaveLength(1);
    } finally { j.cleanup(); }
  },
);

test('X after a negative receipt returns the dispatch prefix once and preserves a later edit', async () => {
  const j = await connect(undefined, false);
  try {
    const {outboxStore} = require('../src/services/outboxStore') as typeof import('../src/services/outboxStore');
    const {removeVoiceMessage} = require('../src/components/voice/VoiceMessageStatus') as typeof import('../src/components/voice/VoiceMessageStatus');
    await outboxStore.setScope(scope);
    const take = await retain(j, {prefix:{textPrefix:'Original'}});
    const sending = j.voiceDelivery.send(take.recordingId);
    await flush();
    await outboxStore.setDraft(originId, 'Later');
    j.socket.message({type:'send.result', request_id:j.socket.sends()[0].request_id,
      to_stream_id:originId, delivery:'not_landed', state:'not_landed'});
    await sending;
    await flush();
    const row = () => j.voiceDelivery.snapshot().takes[0];
    expect(row().status).toBe('not_landed');
    const move = jest.spyOn(outboxStore, 'moveVoiceDraft').mockRejectedValueOnce(Error('storage_write_failed'));
    try { await expect(removeVoiceMessage(row())).rejects.toThrow('storage_write_failed'); }
    finally { move.mockRestore(); }
    expect(outboxStore.snapshot().drafts[originId]).toBe('Later');
    expect(row().status).toBe('not_landed');
    await removeVoiceMessage(row());
    expect(outboxStore.snapshot().drafts[originId]).toBe('Original\n\nLater');
    expect(j.store.get(take.recordingId)).toBeUndefined();
    expect(j.socket.sends()).toHaveLength(1);
  } finally { j.cleanup(); }
});

test('after restarting with a saved dispatch, X keeps the unconfirmed words without resending', async () => {
  let j = await connect();
  try {
    const {recordingId: id} = await retain(j, {prefix:{textPrefix:'Original'}});
    const sending = j.voiceDelivery.send(id);
    await flush();
    const intent = j.store.get(id)!.dispatchIntent;
    expect(intent).toBeDefined();
    j.socket.close();
    await sending;
    j.cleanup();
    // An accepted request is still unconfirmed, but it is not absent.
    j = await connect(undefined, false, [], async () => {
      MockWebSocket.instances.at(-1)!.receiptState = 'accepted';
    });
    await flush();
    expect(j.voiceDelivery.snapshot().takes[0].receiptAbsent).toBe(false);
    jest.setSystemTime(Date.now() + 130_000);
    const row = j.voiceDelivery.snapshot().takes.find(t => t.recordingId === id)!;
    await require('../src/components/voice/VoiceMessageStatus').removeVoiceMessage(row);
    await flush();
    expect(j.store.get(id)).toMatchObject({dispatchIntent:intent, dispatchPrefix:'Original'});
    expect(j.voiceDelivery.snapshot().takes.map(t => t.recordingId)).toContain(id);
    expect(j.socket.sends()).toHaveLength(0);
  } finally { j.cleanup(); }
});

test('the retained recording control also returns typed words after a negative receipt', async () => {
  const j = await connect();
  try {
    const {outboxStore} = require('../src/services/outboxStore') as typeof import('../src/services/outboxStore');
    await outboxStore.setScope(scope);
    const {recordingId: id} = await retain(j, {prefix:{textPrefix:'Original'}});
    const sending = j.voiceDelivery.send(id);
    await flush();
    j.socket.message({type:'send.result', request_id:j.socket.sends()[0].request_id,
      to_stream_id:originId, delivery:'not_landed', state:'not_landed'});
    await sending;
    await flush();
    require('../src/components/voice/VoiceTakeControls').discardRetainedVoiceTake(j.voiceDelivery.snapshot().takes[0]);
    await flush();
    expect(outboxStore.snapshot().drafts[originId]).toBe('Original');
    expect(j.store.get(id)).toBeUndefined();
  } finally { j.cleanup(); }
});

test.each(['local', 'no_mandate', 'cancelled'])(
  'refused draft return keeps the full %s Retry message across restart', async result => {
    const advertised = result !== 'local';
    let j = await connect(undefined, advertised);
    try {
      const {outboxStore} = require('../src/services/outboxStore') as typeof import('../src/services/outboxStore');
      const {voiceTakeIO} = require('../src/services/voiceTakeStore') as typeof import('../src/services/voiceTakeStore');
      const {removeVoiceMessage} = require('../src/components/voice/VoiceMessageStatus') as typeof import('../src/components/voice/VoiceMessageStatus');
      await outboxStore.setScope(scope);
      await outboxStore.setDraft(originId, 'Original');
      const {recordingId: id} = await retain(j, {prefix:{textPrefix:'Original', revision:outboxStore.draftRevision(originId)!}});
      j.socket.serverSend = false;
      const sending = j.voiceDelivery.send(id);
      await flush();
      const [first] = j.socket.sends();
      expect(first.message ?? first.text).toBe('Original\nspoken detail');
      j.socket.message({type:'send.result', request_id:first.request_id, to_stream_id:originId,
        delivery:'not_landed', state:'not_landed'});
      await sending;
      await flush();
      const saved = j.store.get(id)!.dispatchIntent!;
      j.socket.outboundState = result;
      const write = voiceTakeIO.write;
      let refused = 0;
      const failing = jest.spyOn(voiceTakeIO, 'write').mockImplementation(async (uri, value) => {
        if (!refused && uri.includes('/outbox-v1/') && JSON.parse(value).text === 'Original') {
          refused++;
          throw Error('storage_write_failed');
        }
        return write(uri, value);
      });
      try {
        await expect(removeVoiceMessage(j.voiceDelivery.snapshot().takes[0])).rejects.toThrow('storage_write_failed');
      } finally { failing.mockRestore(); }
      expect(refused).toBe(1);
      expect(j.socket.frames('outbound.cancel')).toHaveLength(advertised ? 1 : 0);
      expect(outboxStore.snapshot().drafts[originId]).toBe('');
      j.cleanup();
      j = await connect(undefined, advertised);
      await flush();
      expect(j.socket.sends()).toEqual([]);
      expect(j.store.get(id)?.dispatchIntent).toEqual(saved);
      const retry = j.voiceDelivery.retry(id);
      await flush();
      const [next] = j.socket.sends();
      expect(next).toEqual({...first, request_id:expect.any(String)});
      expect(next.request_id).not.toBe(first.request_id);
      j.socket.message({type:'send.result', request_id:next.request_id, to_stream_id:originId, delivery:'landed'});
      await retry;
      await flush();
      expect(j.socket.sends()).toHaveLength(1);
      expect(j.store.get(id)).toBeUndefined();
    } finally { j.cleanup(); }
  },
);

test('server cancellation during a check cannot erase an unconfirmed local dispatch', async () => {
  const j = await connect(undefined, true);
  try {
    const {recordingId: id} = await retain(j, {prefix:{textPrefix:'Original'}});
    j.socket.serverSend = false;
    const sending = j.voiceDelivery.send(id);
    await flush();
    const intent = j.store.get(id)!.dispatchIntent!;
    expect(intent.payload.message ?? intent.payload.text).toBe('Original\nspoken detail');
    j.socket.message({type:'send.result', request_id:intent.requestId, to_stream_id:originId, delivery:'unknown'});
    await sending;
    await flush();
    const queries = j.socket.frames('send.receipt.get').length;
    j.socket.outboundState = 'cancelled';
    await j.voiceDelivery.checkAgain(id);
    await flush();
    expect(j.store.get(id)?.dispatchIntent).toEqual(intent);
    expect(j.socket.frames('send.receipt.get').length).toBeGreaterThan(queries);
    expect(j.socket.sends()).toHaveLength(1);
  } finally { j.cleanup(); }
});

test('X after losing the connection during upload keeps the typed recording and explains why', async () => {
  const j = await connect(undefined, true);
  const alert = jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => {});
  try {
    const take = await retain(j, {prefix:{textPrefix:'Typed'}});
    const send = j.socket.send.bind(j.socket);
    j.socket.send = raw => {
      if (JSON.parse(raw).type === 'upload_blob_init') { j.socket.sent.push(JSON.parse(raw)); return; }
      send(raw);
    };
    const sending = j.voiceDelivery.send(take.recordingId);
    await flush();
    j.socket.close();
    await sending;
    await flush();
    jest.setSystemTime(Date.now() + 130_000);
    await require('../src/components/voice/VoiceMessageStatus').removeVoiceMessage(j.voiceDelivery.snapshot().takes[0]);
    expect(j.store.get(take.recordingId)?.draft.textPrefix).toBe('Typed');
    expect(alert).toHaveBeenCalledWith('Voice message', 'Not removed yet. Delivery is not confirmed.');
    expect(alert).toHaveBeenCalledTimes(1);
  } finally { alert.mockRestore(); j.cleanup(); }
});

test.each(['replaced', 'absent', 'stale'])('X uses current evidence for a typed send (%s)', async condition => {
  const j = await connect();
  try {
    const {outboxStore} = require('../src/services/outboxStore') as typeof import('../src/services/outboxStore');
    await outboxStore.setScope(scope);
    const {recordingId:id} = await retain(j, {prefix:{textPrefix:'Typed'}});
    const sending = j.voiceDelivery.send(id);
    await flush();
    j.socket.message({type:'send.result', request_id:j.socket.sends()[0].request_id,
      to_stream_id:originId, delivery:'unknown'});
    await sending;
    await flush();
    await outboxStore.setDraft(originId, 'Later');
    if (condition === 'replaced') {
      const sessions = j.stream.getPentacleStreamState().sessions.map(s => s.stream_id === originId
        ? {...s, session_generation:'another-generation'} : s);
      j.socket.message({type:'session.inventory', sessions});
    } else {
      await j.voiceDelivery.checkAgain(id);
    }
    await flush();
    const row = j.voiceDelivery.snapshot().takes[0];
    if (condition !== 'replaced') expect(row.receiptAbsent).toBe(true);
    if (condition === 'stale') { j.socket.close(); await flush(); }
    jest.setSystemTime(Date.now() + 130_000);
    await require('../src/components/voice/VoiceMessageStatus').removeVoiceMessage(row);
    await flush();
    const kept = condition === 'stale';
    expect(!!j.store.get(id)).toBe(kept);
    expect(outboxStore.snapshot().drafts[originId]).toBe(kept ? 'Later' : 'Typed\n\nLater');
    expect(j.socket.sends()).toHaveLength(1);
  } finally { j.cleanup(); }
});
