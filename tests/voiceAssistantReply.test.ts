// A recording that replies to one assistant line, on the real store, delivery and transport.
import { connect, retain, flush, origin, generation } from './helpers/outboxTransport';
import { getAssistantStreamId } from '../src/config/local';

const line = 'publication:11';
const streamId = getAssistantStreamId();
const session = (offered: boolean) => ({ ...origin, stream_id: streamId, capabilities: { home_direct_reply_v1: offered } });
type Journey = Awaited<ReturnType<typeof connect>>;
/** The open label of the chat. The module is a new one after each connect. */
const label = (id: string) => (require('../src/services/voiceTakeStore') as typeof import('../src/services/voiceTakeStore')).holdReplyLine(() => id);
const reply = (j: Journey, withImage = false) => retain(j, { streamId, originGeneration: generation, replyToMessageId: line, withImage });
async function offer(j: Journey, offered: boolean, serverOwned: boolean) {
  j.socket.message({ type: 'snapshot', sessions: [session(offered)], events: [], capabilities: { outbound_commit_v1: serverOwned } });
  await flush();
}
const result = (j: Journey, frame: Record<string, any>, delivery: string) =>
  j.socket.message({ type: 'send.result', request_id: frame.request_id, to_stream_id: streamId, delivery });
const projected = (j: Journey, id: string) => j.voiceDelivery.snapshot().takes.find(take => take.recordingId === id)!;

test('the mandate carries the link and the operation does not', async () => {
  const j = await connect([session(true)], true);
  try {
    const take = await reply(j);
    await j.voiceDelivery.send(take.recordingId);
    await flush();
    const [init] = j.socket.frames('upload_blob_init');
    expect(init.send_mandate.reply_to_message_id).toBe(line);
    expect(init.voice_operation).toEqual(take.operation);
    expect(JSON.stringify(init.voice_operation)).not.toContain('reply');
    expect(j.store.get(take.recordingId)?.delivery.phase).toBe('server_owned');
    expect(Object.values(j.stream.getPentacleStreamState().optimisticSends ?? {}))
      .toEqual([expect.objectContaining({ stream_id: streamId, reply_to_message_id: line })]);
    expect(j.socket.sends()).toEqual([]);
  } finally { j.cleanup(); }
});

test('an ordinary recording has no link in the mandate', async () => {
  const j = await connect([session(true)], true);
  try {
    const take = await retain(j, { streamId, originGeneration: generation });
    await j.voiceDelivery.send(take.recordingId);
    await flush();
    expect(j.socket.frames('upload_blob_init')[0].send_mandate).not.toHaveProperty('reply_to_message_id');
  } finally { j.cleanup(); }
});

test('a refusal by the daemon shows as failed, and Retry sends the transcript with the same link', async () => {
  const j = await connect([session(true)], true);
  try {
    const take = await reply(j);
    await j.voiceDelivery.send(take.recordingId);
    await flush();
    j.socket.outboundState = 'failed';
    j.socket.outboundCode = 'assistant_explicit_reply_unresolved';
    await j.voiceDelivery.drain();
    expect(projected(j, take.recordingId)).toMatchObject({ status: 'failed', error: 'The thread no longer takes replies from this chat.' });
    const retry = j.voiceDelivery.retry(take.recordingId);
    await flush();
    expect(j.socket.sends()).toEqual([expect.objectContaining({ stream_id: streamId, message: 'spoken detail', reply_to_message_id: line })]);
    result(j, j.socket.sends()[0], 'landed');
    await retry;
    await flush();
    expect(j.store.get(take.recordingId)).toBeUndefined();
  } finally { j.cleanup(); }
});

test.each([true, false])('without the offer nothing is uploaded, and Retry works when it is back (server-owned: %s)', async serverOwned => {
  const j = await connect([session(true)], serverOwned);
  try {
    const take = await reply(j);
    await offer(j, false, serverOwned);
    await j.voiceDelivery.send(take.recordingId);
    await flush();
    expect(projected(j, take.recordingId)).toMatchObject({ status: 'failed', error: 'The thread no longer takes replies from this chat.' });
    await j.voiceDelivery.retry(take.recordingId);
    await flush();
    expect(j.store.get(take.recordingId)).toMatchObject({ delivery: { phase: 'failed' }, replyToMessageId: line, audio: take.audio });
    expect(j.socket.frames('upload_blob_init')).toEqual([]);
    expect(j.socket.sends()).toEqual([]);
    await offer(j, true, serverOwned);
    expect(j.socket.frames('upload_blob_init')).toEqual([]);
    const retry = j.voiceDelivery.retry(take.recordingId);
    await flush();
    expect(j.socket.frames('upload_blob_init')).toHaveLength(1);
    if (serverOwned) expect(j.socket.frames('upload_blob_init')[0].send_mandate.reply_to_message_id).toBe(line);
    else {
      expect(j.socket.sends()).toEqual([expect.objectContaining({ reply_to_message_id: line })]);
      result(j, j.socket.sends()[0], 'landed');
    }
    await retry;
  } finally { j.cleanup(); }
});

test('an offer that ends while the photo uploads stops the recording before it leaves', async () => {
  const j = await connect([session(true)], true);
  try {
    const take = await reply(j, true);
    j.socket.holdImageUploads = true;
    const sending = j.voiceDelivery.send(take.recordingId);
    await flush();
    const [photo] = j.socket.frames('upload_blob_init');
    expect(photo.send_mandate).toBeUndefined();
    await offer(j, false, true);
    j.socket.message({ type: 'upload_blob.init.ok', request_id: photo.request_id });
    await sending;
    await flush();
    expect(j.store.get(take.recordingId)?.attachments).toHaveLength(1);
    expect(j.socket.frames('upload_blob_init').filter(frame => frame.send_mandate)).toEqual([]);
    expect(projected(j, take.recordingId).status).toBe('failed');
  } finally { j.cleanup(); }
});

test('an offer that ends during the transcription stops the message', async () => {
  const j = await connect([session(true)]);
  try {
    const take = await reply(j);
    j.socket.beforeTranscript = () => j.socket.message({ type: 'snapshot', sessions: [session(false)], events: [], capabilities: {} });
    await j.voiceDelivery.send(take.recordingId);
    await flush();
    expect(j.store.get(take.recordingId)).toMatchObject({ transcription: { result: { text: 'spoken detail' } }, delivery: { phase: 'failed' } });
    expect(j.socket.sends()).toEqual([]);
  } finally { j.cleanup(); }
});

test.each([
  ['Retry', 'not_landed', 'not_landed'],
  ['Send again', 'unknown', 'checking'],
] as const)('%s without the offer sends nothing and works again when it is back', async (action, receiptState, phase) => {
  const j = await connect([session(true)]);
  const press = (id: string) => action === 'Retry' ? j.voiceDelivery.retry(id) : j.voiceDelivery.sendAgain(id);
  try {
    const take = await reply(j);
    const sending = j.voiceDelivery.send(take.recordingId);
    await flush();
    const [first] = j.socket.sends();
    j.socket.receiptState = receiptState;
    result(j, first, 'not_landed');
    await sending;
    await j.voiceDelivery.checkAgain(take.recordingId);
    await flush();
    expect(j.store.get(take.recordingId)?.delivery.phase).toBe(phase);
    await offer(j, false, false);
    await press(take.recordingId);
    await flush();
    expect(j.socket.sends()).toEqual([first]);
    expect(j.store.get(take.recordingId)).toMatchObject({ sequence: 1, delivery: { phase } });
    await offer(j, true, false);
    expect(j.socket.sends()).toEqual([first]);
    j.socket.receiptState = 'unknown';
    const again = press(take.recordingId);
    await flush();
    expect(j.socket.sends()).toHaveLength(2);
    expect(j.socket.sends()[1]).toEqual(action === 'Retry' ? { ...first, request_id: expect.any(String) } : first);
    expect(first.reply_to_message_id).toBe(line);
    result(j, j.socket.sends()[1], 'landed');
    await again;
    await flush();
    expect(j.store.get(take.recordingId)).toBeUndefined();
  } finally { j.cleanup(); }
});

const links = (j: Journey) => j.socket.frames('upload_blob_init').map(frame => frame.send_mandate.reply_to_message_id);

test('a recording takes the line of the open label at its Send, and without a label the saved one', async () => {
  const j = await connect([session(true)], true);
  try {
    const first = await reply(j), second = await reply(j);
    const close = label('publication:12');
    await j.voiceDelivery.send(first.recordingId);
    await flush();
    close();
    await j.voiceDelivery.send(second.recordingId);
    await flush();
    expect(links(j)).toEqual(['publication:12', line]);
  } finally { j.cleanup(); }
});

test.each([['another line', 'publication:12'], ['Cancel', undefined]])('%s before Send is saved with the recording, also when that write fails', async (_case, next) => {
  const j = await connect([session(true)], true);
  try {
    const saved = await reply(j), unsaved = await reply(j);
    j.store.chooseReplyLine(saved.recordingId, next);
    await flush();
    expect(j.store.get(saved.recordingId)?.replyToMessageId).toBe(next);
    const { writeAsStringAsync } = require('expo-file-system/legacy');
    writeAsStringAsync.mockRejectedValueOnce(new Error('disk'));
    j.store.chooseReplyLine(unsaved.recordingId, next);
    await flush();
    expect(j.store.get(unsaved.recordingId)?.replyToMessageId).toBe(line);
    await j.voiceDelivery.send(saved.recordingId);
    await j.voiceDelivery.send(unsaved.recordingId);
    await flush();
    expect(links(j)).toEqual([next, next]);
    // Too late: the message has its line.
    j.store.chooseReplyLine(saved.recordingId, 'publication:13');
    await flush();
    expect(j.store.get(saved.recordingId)?.replyToMessageId).toBe(next);
  } finally { j.cleanup(); }
});

test('the line of the tap counts, not what is tapped while the Send is being saved', async () => {
  const j = await connect([session(true)], true);
  try {
    const take = await reply(j);
    const close = label('publication:12');
    const sending = j.voiceDelivery.send(take.recordingId);
    close();
    label('publication:13');
    j.store.chooseReplyLine(take.recordingId, 'publication:13');
    await sending;
    await flush();
    expect(links(j)).toEqual(['publication:12']);
    expect(j.store.get(take.recordingId)?.replyToMessageId).toBe('publication:12');
  } finally { j.cleanup(); }
});

test('after its Send a recording keeps its line, also through Retry under another label', async () => {
  const j = await connect([session(true)], true);
  try {
    const take = await reply(j);
    await offer(j, false, true);
    await j.voiceDelivery.send(take.recordingId);
    await flush();
    expect(projected(j, take.recordingId).status).toBe('failed');
    label('publication:12');
    await offer(j, true, true);
    await j.voiceDelivery.retry(take.recordingId);
    await flush();
    expect(links(j)).toEqual([line]);
  } finally { j.cleanup(); }
});

test('a restart between start and Send keeps the saved line', async () => {
  const before = await connect([session(true)], true);
  const take = await reply(before);
  before.cleanup();
  const j = await connect([session(true)], true);
  try {
    expect(j.store.get(take.recordingId)).toMatchObject({ sendRequestedAt: null, replyToMessageId: line });
    await j.voiceDelivery.send(take.recordingId);
    await flush();
    expect(j.socket.frames('upload_blob_init')[0].send_mandate.reply_to_message_id).toBe(line);
  } finally { j.cleanup(); }
});

test('an open label never touches a recording for another chat', async () => {
  const j = await connect(undefined, true);
  try {
    label(line);
    const take = await retain(j);
    j.store.chooseReplyLine(take.recordingId, line);
    await j.voiceDelivery.send(take.recordingId);
    await flush();
    expect(j.socket.frames('upload_blob_init')[0].send_mandate).not.toHaveProperty('reply_to_message_id');
  } finally { j.cleanup(); }
});
