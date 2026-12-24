// Upload-first document send (wave 2 of spec_pentacle_mobile__chat_file_attachments_2026_12).
// The worker runs against fakes for the outbox, the socket and the saved copy, so
// every step and every kill point is visible. All data is made up.
const mockRanges: Array<{ uri: string; offset: number; length: number }> = [];
const mockFiles = new Map<string, Buffer>();
jest.mock('../src/services/voiceUpload', () => ({
  VOICE_UPLOAD_CHUNK_BYTES: 65536,
  readVoiceRange: jest.fn(async (uri: string, offset: number, length: number) => {
    if (length < 1 || length > 65536) throw new Error('invalid_audio_range');
    mockRanges.push({ uri, offset, length });
    const bytes = mockFiles.get(uri);
    if (!bytes) throw new Error('ENOENT');
    return new Uint8Array(bytes.subarray(offset, offset + length));
  }),
}));

import { createHash } from 'crypto';
import type { OutboxPhoto } from '../src/services/outboxStore';
import {
  DOCUMENT_UPLOAD_PIECE_BYTES, driveDocumentEntry, readPieceBase64, rowAttachments, wireAttachments, type DocumentSendDeps,
} from '../src/services/documentSend';

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1_300_000, 0x41)]); // three pieces
const CSV = Buffer.from('part,count\nbolt,4\n');
const IMAGE = Buffer.from('synthetic-jpeg');
const DIR = 'file:///documents/outbox-v1/scope/photo-1/';

function entry(overrides: Partial<OutboxPhoto> = {}): OutboxPhoto {
  return {
    kind: 'photo', id: 'photo-1', scopeHash: 'scope', createdAt: 1, streamId: 'hostb:other',
    frame: { type: 'send', to_stream_id: 'hostb:other', request_id: 'photo-1', optimistic_id: 'opt-1', text: 'Please read' },
    operationId: 'op-1', committed: false, uploaded: [], documents: true,
    attachments: [
      { sha256: sha(PDF), mime: 'application/pdf', bytes: PDF.length, staged_path: DIR + 'file-0.asset', filename: 'Fixture plan.pdf' },
      { sha256: sha(IMAGE), mime: 'image/jpeg', bytes: IMAGE.length, staged_path: DIR + 'image-1.asset', width: 4, height: 4 },
      { sha256: sha(CSV), mime: 'text/csv', bytes: CSV.length, staged_path: DIR + 'file-2.asset', filename: 'parts list.csv' },
    ],
    ...overrides,
  };
}

type UploadArgs = Parameters<DocumentSendDeps['uploadDocument']>[0];
type Call = { kind: string; requestId?: string; frame?: Record<string, unknown> };
function harness(initial: OutboxPhoto, options: {
  supported?: boolean;
  discarded?: () => boolean;
  uploadError?: (requestId: string, count: number) => unknown;
  sendError?: (requestId: string, count: number) => unknown;
} = {}) {
  let stored: OutboxPhoto | null = JSON.parse(JSON.stringify(initial));
  const calls: Call[] = [];
  const pieces: string[] = [];
  const uploads = new Map<string, number>();
  let sends = 0;
  const failures: string[] = [];
  const deps: DocumentSendDeps = {
    guard: jest.fn(),
    save: jest.fn(async (change) => {
      if (!stored || options.discarded?.()) return null;
      stored = JSON.parse(JSON.stringify(change(stored)));
      calls.push({ kind: 'save' });
      return stored;
    }),
    retired: jest.fn(async () => !stored || !!options.discarded?.()),
    supported: () => options.supported ?? true,
    fail: jest.fn(async (code) => { failures.push(code); if (stored) stored = { ...stored, error: code }; }),
    uploadImage: jest.fn(async (a) => { calls.push({ kind: 'image' }); return { blob_sha: a.sha256 }; }),
    uploadDocument: jest.fn(async ({ requestId, filename, bytes, readPiece }) => {
      const count = (uploads.get(requestId) ?? 0) + 1;
      uploads.set(requestId, count);
      calls.push({ kind: 'document', requestId });
      const error = options.uploadError?.(requestId, count);
      if (error) throw error;
      const parts: Buffer[] = [];
      for (let offset = 0; offset < bytes; offset += DOCUMENT_UPLOAD_PIECE_BYTES) {
        const piece = await readPiece(offset, Math.min(DOCUMENT_UPLOAD_PIECE_BYTES, bytes - offset));
        pieces.push(piece);
        parts.push(Buffer.from(piece, 'base64'));
      }
      const all = Buffer.concat(parts);
      // A repeat of the same request id returns the same upload.
      return { blob_sha: sha(all), upload_id: `up-${requestId}`, filename };
    }),
    send: jest.fn(async (frame) => {
      sends += 1;
      calls.push({ kind: 'send', requestId: String(frame.request_id), frame });
      const error = options.sendError?.(String(frame.request_id), sends);
      if (error) throw error;
      return true;
    }),
  };
  return {
    deps, calls, pieces, failures, uploads,
    get stored() { return stored; },
    discard() { stored = null; },
    sends: () => calls.filter((c) => c.kind === 'send'),
  };
}

beforeEach(() => {
  mockRanges.length = 0;
  mockFiles.clear();
  mockFiles.set(DIR + 'file-0.asset', PDF);
  mockFiles.set(DIR + 'image-1.asset', IMAGE);
  mockFiles.set(DIR + 'file-2.asset', CSV);
});

test('uploads every file first, then sends one ordinary send with ids, names and sizes, never the mandate', async () => {
  const h = harness(entry());
  await driveDocumentEntry(entry(), h.deps);
  const kinds = h.calls.filter((c) => c.kind !== 'save').map((c) => c.kind);
  expect(kinds).toEqual(['document', 'image', 'document', 'send']);
  const [send] = h.sends();
  expect(send.requestId).toBe('photo-1');
  expect(send.frame).toMatchObject({ type: 'send', request_id: 'photo-1', text: 'Please read' });
  expect(send.frame!.attachments).toEqual([
    { key: sha(PDF), upload_id: 'up-photo-1-file-0', mime: 'application/pdf', filename: 'Fixture plan.pdf', size: PDF.length },
    { key: sha(IMAGE), mime: 'image/jpeg', bytes: IMAGE.length, width: 4, height: 4 },
    { key: sha(CSV), upload_id: 'up-photo-1-file-2', mime: 'text/csv', filename: 'parts list.csv', size: CSV.length },
  ]);
  expect(JSON.stringify(send.frame)).not.toContain('send_mandate');
  expect(JSON.stringify(send.frame)).not.toContain('file:///');
});

test('the upload request ids are saved before the first byte goes up', async () => {
  const h = harness(entry());
  const order: string[] = [];
  const save = h.deps.save;
  h.deps.save = jest.fn(async (change: (entry: OutboxPhoto) => OutboxPhoto) => { const saved = await save(change); order.push(`save:${saved?.attachments.map((a) => a.upload_request ?? '-').join(',')}`); return saved; });
  const upload = h.deps.uploadDocument;
  h.deps.uploadDocument = jest.fn(async (args: UploadArgs) => { order.push(`upload:${args.requestId}`); return upload(args); });
  await driveDocumentEntry(entry(), h.deps);
  expect(order[0]).toBe('save:photo-1-file-0,-,photo-1-file-2');
  expect(order[1]).toBe('upload:photo-1-file-0');
});

test('reads the saved copy in bounded pieces, never the whole file at once', async () => {
  const h = harness(entry());
  await driveDocumentEntry(entry(), h.deps);
  const pdfReads = mockRanges.filter((r) => r.uri === DIR + 'file-0.asset');
  expect(pdfReads.length).toBeGreaterThan(3);
  expect(Math.max(...pdfReads.map((r) => r.length))).toBeLessThanOrEqual(65536);
  expect(pdfReads.reduce((n, r) => n + r.length, 0)).toBe(PDF.length);
  // Data in flight: one piece of at most 512 KiB decoded at a time.
  expect(Math.max(...h.pieces.map((p) => Buffer.from(p, 'base64').length))).toBeLessThanOrEqual(DOCUMENT_UPLOAD_PIECE_BYTES);
  expect(DOCUMENT_UPLOAD_PIECE_BYTES).toBeLessThanOrEqual(1024 * 1024);
});

test('readPieceBase64 joins 64 KiB reads into one piece', async () => {
  const piece = await readPieceBase64(DIR + 'file-0.asset', 65536, 200_000);
  expect(Buffer.from(piece, 'base64')).toEqual(PDF.subarray(65536, 265536));
  expect(mockRanges.map((r) => r.length)).toEqual([65536, 65536, 65536, 3392]);
});

test('a kill after an upload reuses the saved upload and request ids, and sends once', async () => {
  // First run dies after the first document is up (a kill before anything else is saved).
  const first = harness(entry(), { uploadError: (id) => id === 'photo-1-file-2' ? new Error('Pentacle stream disconnected') : undefined });
  await expect(driveDocumentEntry(entry(), first.deps)).rejects.toThrow('disconnected');
  expect(first.sends()).toHaveLength(0);
  const saved = first.stored!;
  expect(saved.attachments[0]).toMatchObject({ upload_request: 'photo-1-file-0', upload_id: 'up-photo-1-file-0' });
  // After the restart the same entry is driven again from disk.
  const second = harness(saved);
  await driveDocumentEntry(saved, second.deps);
  expect(second.calls.filter((c) => c.kind === 'document').map((c) => c.requestId)).toEqual(['photo-1-file-2']);
  expect(second.sends().map((s) => s.requestId)).toEqual(['photo-1']);
});

test('a lost reply to an upload repeats the same request id and gets the same upload', async () => {
  const h = harness(entry(), { uploadError: (id, count) => id === 'photo-1-file-0' && count === 1 ? new Error('Pentacle command timed out') : undefined });
  await expect(driveDocumentEntry(entry(), h.deps)).rejects.toThrow('timed out');
  await driveDocumentEntry(h.stored!, h.deps);
  expect(h.calls.filter((c) => c.kind === 'document' && c.requestId === 'photo-1-file-0')).toHaveLength(2);
  expect(h.stored!.attachments[0].upload_id).toBe('up-photo-1-file-0');
  expect(h.sends().map((s) => s.requestId)).toEqual(['photo-1']);
});

test('a lost reply to the send repeats the same send request id, never a new one', async () => {
  const h = harness(entry(), { sendError: (_id, count) => count === 1 ? new Error('Pentacle stream disconnected') : undefined });
  await expect(driveDocumentEntry(entry(), h.deps)).rejects.toThrow('disconnected');
  await driveDocumentEntry(h.stored!, h.deps);
  expect(h.sends().map((s) => s.requestId)).toEqual(['photo-1', 'photo-1']);
  expect(h.calls.filter((c) => c.kind === 'document')).toHaveLength(2);
  expect(h.failures).toEqual([]);
});

test('attachment_missing fails the row visibly, is saved, and uploads or sends nothing more by itself', async () => {
  const missing = Object.assign(new Error('missing'), { errorCode: 'attachment_missing' });
  const h = harness(entry(), { sendError: () => missing });
  await driveDocumentEntry(entry(), h.deps);
  expect(h.failures).toEqual(['attachment_missing']);
  expect(h.stored!.error).toBe('attachment_missing');
  expect(h.sends()).toHaveLength(1);
  expect(h.calls.filter((c) => c.kind === 'document')).toHaveLength(2);
  // The saved ids are untouched; only Retry starts again.
  expect(h.stored!.frame.request_id).toBe('photo-1');
  expect(h.stored!.attachments[0]).toMatchObject({ upload_request: 'photo-1-file-0', upload_id: 'up-photo-1-file-0' });
});

test('every definite refusal of the send is saved on the entry and fails the row once', async () => {
  for (const code of ['attachment_invalid', 'operator_documents_disabled']) {
    const refused = Object.assign(new Error(code), { errorCode: code });
    const h = harness(entry(), { sendError: () => refused });
    await driveDocumentEntry(entry(), h.deps);
    expect(h.failures).toEqual([code]);
    expect(h.stored!.error).toBe(code);
    expect(h.sends()).toHaveLength(1);
  }
});

test('a connection that ends during the work stops it without failing the row; the ability withdrawn fails it', async () => {
  const gone = Object.assign(new Error('disconnected'), { code: 'disconnected' });
  let calls = 0;
  const lost = harness(entry());
  lost.deps.guard = jest.fn(() => { if (++calls === 3) throw gone; });
  await expect(driveDocumentEntry(entry(), lost.deps)).rejects.toBe(gone);
  expect(lost.failures).toEqual([]);
  expect(lost.sends()).toEqual([]);
  calls = 0;
  const withdrawn = harness(entry());
  withdrawn.deps.guard = jest.fn(() => { if (++calls === 3) throw Object.assign(new Error('off'), { code: 'operator_documents_unavailable' }); });
  await driveDocumentEntry(entry(), withdrawn.deps);
  expect(withdrawn.failures).toEqual(['operator_documents_unavailable']);
  expect(withdrawn.sends()).toEqual([]);
});

test('a saved copy that cannot be read fails the row with a fixed code and sends nothing', async () => {
  mockFiles.delete(DIR + 'file-2.asset');
  const h = harness(entry());
  await driveDocumentEntry(entry(), h.deps);
  expect(h.failures).toEqual(['attachment_unreadable']);
  expect(h.stored!.error).toBe('attachment_unreadable');
  expect(h.sends()).toEqual([]);
});

test('an empty list, a bad hash, a missing path or a damage mark never sends, not even the words alone', async () => {
  for (const damaged of [
    entry({ attachments: [] }),
    entry({ attachments: entry().attachments.map((a, i) => i === 1 ? { ...a, sha256: 'not-a-hash' } : a) }),
    entry({ attachments: entry().attachments.map((a, i) => i === 0 ? { ...a, staged_path: '' } : a) }),
    { ...entry(), damaged: true } as OutboxPhoto,
  ]) {
    const h = harness(damaged);
    await driveDocumentEntry(damaged, h.deps);
    expect(h.failures).toEqual(['attachment_invalid']);
    expect(h.calls.filter((c) => c.kind !== 'save')).toEqual([]);
  }
});

test('without the ability on this connection the row fails with Retry and nothing goes up', async () => {
  const h = harness(entry(), { supported: false });
  await driveDocumentEntry(entry(), h.deps);
  expect(h.failures).toEqual(['operator_documents_unavailable']);
  expect(h.calls.filter((c) => c.kind !== 'save')).toEqual([]);
  expect(h.stored!.attachments).toHaveLength(3);
});

test('a refusal of a document upload by name fails the row and sends nothing', async () => {
  const h = harness(entry(), { uploadError: () => Object.assign(new Error('off'), { code: 'operator_documents_disabled' }) });
  await driveDocumentEntry(entry(), h.deps);
  expect(h.failures).toEqual(['operator_documents_disabled']);
  expect(h.sends()).toEqual([]);
});

test('a discard during the uploads sends nothing and ends quietly', async () => {
  let discarded = false;
  const h = harness(entry(), { discarded: () => discarded });
  const upload = h.deps.uploadDocument;
  h.deps.uploadDocument = jest.fn(async (args: UploadArgs) => { const result = await upload(args); discarded = true; return result; });
  await expect(driveDocumentEntry(entry(), h.deps)).resolves.toBeDefined();
  expect(h.sends()).toEqual([]);
  expect(h.failures).toEqual([]);
});

test('a kill between the last upload and the send, then a discard, sends nothing after the restart', async () => {
  // Every file is up and saved; the process dies before the send.
  const up = harness(entry(), { sendError: () => new Error('Pentacle stream disconnected') });
  await expect(driveDocumentEntry(entry(), up.deps)).rejects.toThrow();
  const saved = up.stored!;
  expect(saved.attachments.filter((a) => a.filename).every((a) => a.upload_id)).toBe(true);
  // After the restart the reader discards while the worker starts again.
  const after = harness(saved, { discarded: () => true });
  await driveDocumentEntry(saved, after.deps);
  expect(after.sends()).toEqual([]);
  expect(after.calls.filter((c) => c.kind === 'document' || c.kind === 'image')).toEqual([]);
});

test('a damaged documents or filename field fails visibly and keeps the words and files', async () => {
  for (const damaged of [
    { ...entry(), documents: 'yes' as unknown as true },
    { ...entry(), attachments: entry().attachments.map((a, i) => i === 0 ? { ...a, filename: '' } : a) },
  ]) {
    const h = harness(damaged);
    await driveDocumentEntry(damaged, h.deps);
    expect(h.failures).toEqual(['attachment_invalid']);
    expect(h.calls.filter((c) => c.kind !== 'save')).toEqual([]);
    expect(h.stored!.frame.text).toBe('Please read');
    expect(h.stored!.attachments).toHaveLength(3);
  }
});

test('the row shows names, sizes and hashes, never a local path', () => {
  const rows = rowAttachments(entry());
  expect(rows[0]).toEqual({ key: sha(PDF), mime: 'application/pdf', filename: 'Fixture plan.pdf', size: PDF.length });
  expect(JSON.stringify(rows)).not.toContain('file:///');
  expect(JSON.stringify(wireAttachments(entry()))).not.toContain('file:///');
});
