// A document sent from a phone chat, through the real stream, outbox and send
// worker against the synthetic socket (wave 2 of
// spec_pentacle_mobile__chat_file_attachments_2026_12). Made-up data only.
import { createHash } from 'crypto';
import { authenticate, connect, flush, mockDisk, origin, originId, MockWebSocket } from './helpers/outboxTransport';
import type { ProcessedAsset } from '../src/services/imageCapture';

const PDF = Buffer.from('%PDF-1.4\nmade-up plan for the walk\n');
const KEY = createHash('sha256').update(PDF).digest('hex');
const asset: ProcessedAsset = {
  uri: 'file:///cache/composer-documents/k1-ab12.pdf', fileName: 'Fixture plan.pdf', mimeType: 'application/pdf',
  width: null, height: null, bytes: PDF.length, document: true,
};
const pending = [{ key: 'local:document:0', mime: 'application/pdf', filename: 'Fixture plan.pdf', size: PDF.length }];
type Journey = Awaited<ReturnType<typeof connect>>;

// The synthetic daemon answers a managed upload with its own upload id.
function withUploadIds(socket: MockWebSocket) {
  const message = socket.message.bind(socket);
  socket.message = (payload: any) => message(payload?.type === 'upload_blob.ok' && /-file-\d+$/.test(String(payload.request_id))
    ? { ...payload, upload_id: `up-${payload.request_id}` } : payload);
}
function offerDocuments(j: Journey) {
  j.socket.message({ type: 'snapshot', sessions: [origin], events: [], capabilities: { operator_documents_v1: true } });
}
async function settle(predicate: () => boolean) {
  for (let i = 0; i < 40 && !predicate(); i++) await flush();
  expect(predicate()).toBe(true);
}
// An ordinary agent chat, whose production frame carries text and optimistic_id.
const agentId = 'hostb:agent';
const agent = { stream_id: agentId, host: 'hostb', session_name: 'agent', provider: 'codex', online: true, session_generation: 'agent-generation-1' };
const outbox = () => require('../src/services/outboxStore').outboxStore as typeof import('../src/services/outboxStore').outboxStore;

beforeEach(() => mockDisk.set(asset.uri, PDF));

test('the ability comes from this connection\'s snapshot and is forgotten on disconnect', async () => {
  const j = await connect();
  expect(j.stream.supportsOperatorDocuments()).toBe(false);
  offerDocuments(j);
  expect(j.stream.supportsOperatorDocuments()).toBe(true);
  j.socket.message({ type: 'snapshot', sessions: [origin], events: [], capabilities: {} });
  expect(j.stream.supportsOperatorDocuments()).toBe(false);
  offerDocuments(j);
  j.socket.close();
  expect(j.stream.supportsOperatorDocuments()).toBe(false);
  j.cleanup();
});

test('a refresh, an unsubscribe or a forced close withdraws the ability at once, before any close event', async () => {
  const j = await connect();
  offerDocuments(j);
  expect(j.stream.supportsOperatorDocuments()).toBe(true);
  j.stream.reconnectPentacleStream('refresh');
  expect(j.stream.supportsOperatorDocuments()).toBe(false);
  // A new connection without the ability offers nothing.
  const next = MockWebSocket.instances.at(-1)!;
  authenticate(next);
  next.message({ type: 'snapshot', sessions: [origin], events: [], capabilities: {} });
  expect(j.stream.supportsOperatorDocuments()).toBe(false);
  j.cleanup();
});

test('an upload started on one connection writes nothing on the next one', async () => {
  const BIG = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1_300_000, 0x42)]);
  const big: ProcessedAsset = { ...asset, uri: 'file:///cache/composer-documents/k3-ef56.pdf', bytes: BIG.length };
  mockDisk.set(big.uri, BIG);
  const j = await connect();
  withUploadIds(j.socket);
  offerDocuments(j);
  const legacy = jest.requireMock('expo-file-system/legacy') as { readAsStringAsync: jest.Mock };
  const read = legacy.readAsStringAsync.getMockImplementation()!;
  let next: MockWebSocket | undefined;
  legacy.readAsStringAsync.mockImplementation(async (uri: string, options?: unknown) => {
    if (String(uri).endsWith('/file-0.asset') && !next && j.socket.sent.some((f) => f.type === 'upload_blob_chunk')) {
      // A piece is being read after the first went up when the connection is replaced by a ready one with the ability.
      j.stream.reconnectPentacleStream('refresh');
      next = MockWebSocket.instances.at(-1)!;
      authenticate(next);
      withUploadIds(next);
      next.message({ type: 'snapshot', sessions: [origin], events: [], capabilities: { operator_documents_v1: true } });
    }
    return read(uri, options);
  });
  const optimisticId = j.stream.sendTurn(originId, 'Please read', [{ ...pending[0], size: BIG.length }])!;
  const work = j.stream.sendPhotoOutbox(optimisticId, [big]).catch(() => undefined);
  await settle(() => !!next);
  for (let i = 0; i < 20; i++) await flush();
  legacy.readAsStringAsync.mockImplementation(read);
  const frames = next!.sent;
  const firstInit = frames.findIndex((f) => f.type === 'upload_blob_init');
  const firstChunk = frames.findIndex((f) => f.type === 'upload_blob_chunk');
  // Any chunk on the new connection follows a fresh init of its own; no send leaves before its uploads.
  if (firstChunk >= 0) expect(firstInit).toBeGreaterThanOrEqual(0);
  if (firstChunk >= 0) expect(firstInit).toBeLessThan(firstChunk);
  expect(j.socket.sent.filter((f) => f.type === 'upload_blob_chunk').length).toBeGreaterThan(0);
  const sendAt = frames.findIndex((f) => f.type === 'send');
  if (sendAt >= 0) expect(frames.slice(0, sendAt).filter((f) => f.type === 'upload_blob_chunk' && f.final).length).toBe(1);
  await work;
  j.cleanup();
});

test('a PDF goes up first as a managed upload in bounded reads, then one ordinary send carries its id and name', async () => {
  const j = await connect();
  withUploadIds(j.socket);
  offerDocuments(j);
  const optimisticId = j.stream.sendTurn(originId, 'Please read', pending)!;
  const legacy = jest.requireMock('expo-file-system/legacy') as { readAsStringAsync: jest.Mock };
  legacy.readAsStringAsync.mockClear();
  const work = j.stream.sendPhotoOutbox(optimisticId, [asset]);
  await settle(() => j.socket.sends().length === 1);
  expect(j.socket.frames('outbound.commit')).toEqual([]);
  const [init] = j.socket.frames('upload_blob_init');
  const [send] = j.socket.sends();
  expect(init).toMatchObject({ purpose: 'chat_attachment', filename: 'Fixture plan.pdf', size_hint_bytes: PDF.length });
  expect(send.request_id).toMatch(/^photo-/);
  expect(init.request_id).toBe(`${send.request_id}-file-0`);
  const types = j.socket.sent.map((f) => f.type);
  expect(types.lastIndexOf('upload_blob_chunk')).toBeLessThan(types.indexOf('send'));
  // The assistant chat's production frame: the words as message, the stable logical id as msg_id.
  expect(send).toMatchObject({ type: 'send', message: 'Please read', msg_id: optimisticId });
  expect(send.attachments).toEqual([{ key: KEY, upload_id: `up-${init.request_id}`, mime: 'application/pdf', filename: 'Fixture plan.pdf', size: PDF.length }]);
  expect(JSON.stringify(j.socket.sent)).not.toContain('send_mandate');
  // Every read of a document is a bounded range, never the whole file.
  for (const [uri, options] of legacy.readAsStringAsync.mock.calls)
    if (String(uri).includes('file-0.asset') || uri === asset.uri) expect(options?.length).toBeLessThanOrEqual(65536);
  // The outbox holds its own copy, so the composer's copy is gone; the outbox copy is what went up.
  expect(mockDisk.has(asset.uri)).toBe(false);
  expect([...mockDisk.keys()].some((uri) => uri.endsWith('/file-0.asset'))).toBe(true);
  // The row keeps the name and size, never the saved copy's path.
  const row = j.stream.getPentacleStreamState().optimisticSends![optimisticId];
  expect(JSON.stringify(row)).not.toContain('file:///');
  j.socket.message({ type: 'send.result', request_id: send.request_id, to_stream_id: originId, delivery: 'landed' });
  await work;
  j.cleanup();
});

test('in an ordinary agent chat the same upload-first send carries text and optimistic_id', async () => {
  const j = await connect([origin, agent]);
  withUploadIds(j.socket);
  j.socket.message({ type: 'snapshot', sessions: [origin, agent], events: [], capabilities: { operator_documents_v1: true } });
  const optimisticId = j.stream.sendTurn(agentId, 'Please read', pending)!;
  const work = j.stream.sendPhotoOutbox(optimisticId, [asset]);
  await settle(() => j.socket.sends().length === 1);
  expect(j.socket.frames('outbound.commit')).toEqual([]);
  const [init] = j.socket.frames('upload_blob_init');
  const [send] = j.socket.sends();
  expect(init).toMatchObject({ purpose: 'chat_attachment', filename: 'Fixture plan.pdf', size_hint_bytes: PDF.length });
  expect(init.request_id).toBe(`${send.request_id}-file-0`);
  const types = j.socket.sent.map((f) => f.type);
  expect(types.lastIndexOf('upload_blob_chunk')).toBeLessThan(types.indexOf('send'));
  expect(send).toMatchObject({ type: 'send', text: 'Please read', optimistic_id: optimisticId });
  expect(send.request_id).toMatch(/^photo-/);
  expect(send.attachments).toEqual([{ key: KEY, upload_id: `up-${init.request_id}`, mime: 'application/pdf', filename: 'Fixture plan.pdf', size: PDF.length }]);
  expect(JSON.stringify(j.socket.sent)).not.toContain('send_mandate');
  expect(JSON.stringify(send)).not.toContain('file:///');
  j.socket.message({ type: 'send.result', request_id: send.request_id, to_stream_id: agentId, delivery: 'landed' });
  await work;
  j.cleanup();
});

test('after attachment_missing the row is sending again under a new id, uploads once more and sends once more', async () => {
  const j = await connect();
  withUploadIds(j.socket);
  offerDocuments(j);
  const optimisticId = j.stream.sendTurn(originId, 'Please read', pending)!;
  const work = j.stream.sendPhotoOutbox(optimisticId, [asset]);
  await settle(() => j.socket.sends().length === 1);
  const [first] = j.socket.sends();
  j.socket.message({ type: 'send.error', request_id: first.request_id, error_code: 'attachment_missing' });
  await settle(() => j.socket.sends().length === 2);
  const second = j.socket.sends()[1];
  const inits = j.socket.frames('upload_blob_init');
  expect(inits.map((f) => f.request_id)).toEqual([`${first.request_id}-file-0`, `${second.request_id}-file-0`]);
  expect(second.request_id).not.toBe(first.request_id);
  expect(second.request_id).toMatch(/^photo-/);
  expect(second.attachments[0].upload_id).toBe(`up-${second.request_id}-file-0`);
  // The refused send failed the row for a moment; the new attempt shows as sending, not failed.
  const row = j.stream.getPentacleStreamState().optimisticSends![optimisticId];
  expect(row).toMatchObject({ request_id: second.request_id });
  expect(row.status).not.toBe('failed');
  expect(row.failure_reason).toBeUndefined();
  expect(outbox().snapshot().entries[0]).toMatchObject({ sendAttempt: 1, frame: { request_id: second.request_id } });
  j.socket.message({ type: 'send.result', request_id: second.request_id, to_stream_id: originId, delivery: 'landed' });
  await work;
  expect(j.socket.sends()).toHaveLength(2);
  j.cleanup();
});

test('without the ability the row fails with Retry, nothing goes up and the entry keeps the file', async () => {
  const j = await connect();
  const optimisticId = j.stream.sendTurn(originId, 'Please read', pending)!;
  await j.stream.sendPhotoOutbox(optimisticId, [asset]).catch(() => undefined);
  await flush();
  expect(j.socket.frames('upload_blob_init')).toEqual([]);
  expect(j.socket.sends()).toEqual([]);
  expect(j.stream.getPentacleStreamState().optimisticSends![optimisticId]).toMatchObject({ status: 'failed' });
  const [entry] = outbox().snapshot().entries;
  expect(entry).toMatchObject({ kind: 'photo', documents: true, error: 'operator_documents_unavailable', frame: { message: 'Please read', msg_id: optimisticId } });
  expect(mockDisk.get((entry as import('../src/services/outboxStore').OutboxPhoto).attachments[0].staged_path)).toEqual(PDF);
  j.cleanup();
});

test('after a restart the failed row shows the name and size again, never the local path, and sends nothing', async () => {
  const first = await connect();
  const optimisticId = first.stream.sendTurn(originId, 'Please read', pending)!;
  await first.stream.sendPhotoOutbox(optimisticId, [asset]).catch(() => undefined);
  await flush();
  first.cleanup();
  const j = await connect();
  offerDocuments(j);
  await settle(() => !!j.stream.getPentacleStreamState().optimisticSends?.[optimisticId]);
  const row = j.stream.getPentacleStreamState().optimisticSends![optimisticId];
  expect(row).toMatchObject({ status: 'failed' });
  expect(row.attachments).toEqual([{ key: KEY, mime: 'application/pdf', filename: 'Fixture plan.pdf', size: PDF.length }]);
  expect(JSON.stringify(row)).not.toContain('file:///');
  expect(j.socket.sends()).toEqual([]);
  expect(j.socket.frames('upload_blob_init')).toEqual([]);
  j.cleanup();
});

test('the composer\'s document copy stays when the outbox cannot store the message', async () => {
  const j = await connect();
  offerDocuments(j);
  const optimisticId = j.stream.sendTurn(originId, 'Please read', pending)!;
  const legacy = jest.requireMock('expo-file-system/legacy') as { getFreeDiskStorageAsync: jest.Mock };
  legacy.getFreeDiskStorageAsync.mockResolvedValueOnce(0);
  await expect(j.stream.sendPhotoOutbox(optimisticId, [asset])).rejects.toThrow('Could not save the message. Free storage and retry.');
  await flush();
  expect(mockDisk.get(asset.uri)).toEqual(PDF);
  expect(j.socket.frames('upload_blob_init')).toEqual([]);
  j.cleanup();
});

test('a photo-only message is unchanged: mandate path, plain upload, no purpose or name', async () => {
  const j = await connect(undefined, true);
  offerDocuments(j);
  j.socket.message({ type: 'snapshot', sessions: [origin], events: [], capabilities: { outbound_commit_v1: true, operator_documents_v1: true } });
  const image = { uri: 'file:///picker/photo.jpg', fileName: 'photo.jpg', mimeType: 'image/jpeg', width: 10, height: 12, bytes: 5 };
  const optimisticId = j.stream.sendTurn(originId, 'Synthetic photo', [{ key: 'local', mime: 'image/jpeg' }])!;
  await j.stream.sendPhotoOutbox(optimisticId, [image]);
  await flush();
  expect(j.socket.frames('outbound.commit')).toHaveLength(1);
  const [init] = j.socket.frames('upload_blob_init');
  expect(init).not.toHaveProperty('purpose');
  expect(init).not.toHaveProperty('filename');
  expect(outbox().snapshot().entries[0]).not.toHaveProperty('documents');
  j.cleanup();
});
