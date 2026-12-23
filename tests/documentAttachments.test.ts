// Document types, limits and refusals (wave 2 of spec_pentacle_mobile__chat_file_attachments_2026_12).
// The type table is checked against the shared fixture the service and Web packet wrote.
const mockFetch = jest.fn();
const mockShare = jest.fn();
jest.mock('../src/services/pentacleStream', () => ({ fetchBlobBase64: (...args: unknown[]) => mockFetch(...args) }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: (...args: unknown[]) => mockShare(...args) }));
const mockSaved = new Map<string, string>();
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  EncodingType: { Base64: 'base64' },
  makeDirectoryAsync: jest.fn(async () => undefined),
  writeAsStringAsync: jest.fn(async (uri: string, text: string) => { mockSaved.set(uri, text); }),
  readAsStringAsync: jest.fn(async (uri: string) => mockSaved.get(uri) ?? ''),
  getInfoAsync: jest.fn(async (uri: string) => ({ exists: true, isDirectory: false, uri })),
  copyAsync: jest.fn(async () => undefined),
  deleteAsync: jest.fn(async () => undefined),
}));

import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { ChatAttachment } from 'pentacle-chat-core';
import { renderAttachmentsWithLocalUris } from '../src/services/attachmentFetch';
import { downloadAndShareAttachment, fileDisplayName, fileType, isImageAttachment } from '../src/services/fileAttachmentShare';
import { shareImage } from '../src/services/imageShare';
import {
  DOCUMENT_TYPES, documentEntryProblem, documentRefusalText, documentType, formatFileSize, isDocumentAttachment,
  isDocumentEntry, messageLimitRefusal, MESSAGE_MAX_BYTES, MESSAGE_TOO_LARGE, pendingDocumentAttachment,
} from '../src/services/documentAttachments';
import type { OutboxPhoto } from '../src/services/outboxStore';

const fixture = JSON.parse(readFileSync(join(__dirname, '../pentacle-chat-core/tests/fixtures/operator_documents_v1.json'), 'utf8')) as {
  ability: { capability: string };
  types: Record<string, string>;
  limits: { attachments_per_message: number };
  upload: { request: Record<string, unknown> };
};
const IMAGE_TYPES = ['image/jpeg', 'image/png'];

test('the phone table is the shared fixture minus images, chosen by extension only', () => {
  const documents = Object.fromEntries(Object.entries(fixture.types)
    .filter(([, mime]) => !IMAGE_TYPES.includes(mime)).map(([extension, mime]) => [extension.slice(1), mime]));
  expect(DOCUMENT_TYPES).toEqual(documents);
  for (const [extension, mime] of Object.entries(documents)) {
    expect(documentType(`Plan.${extension}`)).toBe(mime);
    expect(documentType(`PLAN.${extension.toUpperCase()}`)).toBe(mime);
  }
  for (const name of ['photo.jpg', 'tool.exe', 'notes', '.pdf', 'archive.tar.gz', 'pdf', 'report.pdf.']) expect(documentType(name)).toBeUndefined();
  expect(fixture.ability.capability).toBe('operator_documents_v1');
  expect(fixture.limits.attachments_per_message).toBe(5);
  expect(fixture.upload.request).toMatchObject({ purpose: 'chat_attachment' });
});

test.each(Object.entries(fixture.types).filter(([, mime]) => !IMAGE_TYPES.includes(mime)))(
  '%s maps to Save with its own extension and is never rendered inline', async (extension, mime) => {
    const body = Buffer.from(`synthetic ${extension} file`);
    const key = createHash('sha256').update(body).digest('hex');
    mockFetch.mockResolvedValue({ blob_sha: key, size_bytes: body.length, content_b64: body.toString('base64') });
    mockShare.mockReset();
    const attachment = { key, mime, size: body.length, filename: `Fixture plan${extension}` };
    expect(fileType(mime)).toBeDefined();
    expect(fileDisplayName(attachment)).toBe(`Fixture plan${extension}`);
    await downloadAndShareAttachment(attachment);
    expect(mockShare).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`${extension.replace('.', '\\.')}$`)), expect.objectContaining({ mimeType: mime }));
  });

// Finding 14: every suffix in the shared fixture, images included, reaches its
// own save path. A document saves as a file; an image goes to the viewer's
// share, never to the file Save, and the file Save refuses it.
test.each(Object.entries(fixture.types))('%s goes to exactly one save path, the one for its type', async (extension, mime) => {
  const body = Buffer.from(`synthetic ${extension} bytes`);
  const key = createHash('sha256').update(body).digest('hex');
  mockShare.mockReset();
  const image = IMAGE_TYPES.includes(mime);
  expect(isImageAttachment(mime)).toBe(image);
  expect(fileType(mime) === undefined).toBe(image);
  const uri = `file:///cache/received/Fixture item${extension}`;
  const [routed] = renderAttachmentsWithLocalUris([{ key, mime, size: body.length, filename: `Fixture item${extension}`, uri } as ChatAttachment])!;
  expect('kind' in routed && routed.kind === 'file').toBe(!image);
  if (image) {
    await expect(downloadAndShareAttachment({ key, mime, size: body.length })).rejects.toMatchObject({ code: 'attachment_invalid' });
    await shareImage(uri, mime, new AbortController().signal);
    expect(mockShare).toHaveBeenCalledTimes(1);
    expect(mockShare).toHaveBeenCalledWith(uri, expect.objectContaining({ mimeType: mime }));
  } else {
    mockFetch.mockResolvedValue({ blob_sha: key, size_bytes: body.length, content_b64: body.toString('base64') });
    await downloadAndShareAttachment({ key, mime, size: body.length, filename: `Fixture item${extension}` });
    await expect(shareImage(uri, mime, new AbortController().signal)).rejects.toThrow('Image unavailable');
    expect(mockShare).toHaveBeenCalledTimes(1);
    expect(mockShare).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`${extension.replace('.', '\\.')}$`)), expect.objectContaining({ mimeType: mime }));
  }
});

test('documents are split from images the way the daemon splits them', () => {
  expect(isDocumentAttachment({ mime: 'image/png' })).toBe(false);
  expect(isDocumentAttachment({ mime: 'image/jpeg' })).toBe(false);
  expect(isDocumentAttachment({ mime: 'text/csv' })).toBe(true);
  expect(isDocumentAttachment({ mime: 'image/png', upload_id: 'up' })).toBe(true);
});

test('one message is at most 20 MiB in both pick orders', () => {
  const photo = { bytes: 4 * 1024 * 1024 };
  const rest = { bytes: MESSAGE_MAX_BYTES - photo.bytes };
  expect(messageLimitRefusal([photo], [rest])).toBeUndefined();
  expect(messageLimitRefusal([rest], [photo])).toBeUndefined();
  expect(messageLimitRefusal([photo], [{ bytes: rest.bytes + 1 }])).toBe(MESSAGE_TOO_LARGE);
  expect(messageLimitRefusal([{ bytes: rest.bytes + 1 }], [photo])).toBe(MESSAGE_TOO_LARGE);
  expect(MESSAGE_TOO_LARGE).toBe('Files in one message must total 20 MiB or less.');
});

test('refusal codes read as sentences', () => {
  expect(documentRefusalText('attachment_missing')).toBe('This file is no longer available. Attach it again.');
  expect(documentRefusalText('operator_documents_disabled')).toBe('Sending files is turned off on this server.');
  expect(documentRefusalText('unsupported_type')).toBe('This file type cannot be attached.');
  expect(documentRefusalText('attachment_empty')).toBe('Empty files cannot be attached.');
  expect(documentRefusalText('constructor')).toBeUndefined();
  expect(documentRefusalText(undefined)).toBeUndefined();
});

test('the pending descriptor carries name, size and type, never a path', () => {
  const pending = pendingDocumentAttachment({
    uri: 'file:///cache/composer-documents/x/Fixture%20plan.pdf', fileName: 'Fixture plan.pdf', mimeType: 'application/pdf',
    width: null, height: null, bytes: 25, document: true,
  }, 0);
  expect(pending).toEqual({ key: 'local:document:0', mime: 'application/pdf', filename: 'Fixture plan.pdf', size: 25 });
  expect(formatFileSize(25)).toBe('25 B');
  expect(formatFileSize(1536)).toBe('1.5 KB');
  expect(formatFileSize(3 * 1024 * 1024)).toBe('3.0 MB');
});

function entry(attachments: OutboxPhoto['attachments'], extra: Partial<OutboxPhoto> = {}): OutboxPhoto {
  return {
    kind: 'photo', id: 'photo-1', scopeHash: 's', createdAt: 1, streamId: 'h:c', frame: { request_id: 'photo-1' },
    operationId: 'op', committed: false, uploaded: [], attachments, ...extra,
  };
}
const doc = { sha256: 'a'.repeat(64), mime: 'application/pdf', bytes: 25, staged_path: 'file:///o/file-0.asset', filename: 'Fixture plan.pdf' };
const img = { sha256: 'b'.repeat(64), mime: 'image/jpeg', bytes: 9, staged_path: 'file:///o/image-1.asset', width: 2, height: 2 };

test('an image-only entry is not a document entry and is never judged by document rules', () => {
  expect(isDocumentEntry(entry([img]))).toBe(false);
  expect(documentEntryProblem(entry([img]))).toBeUndefined();
});

test('a sound document entry passes; every damaged field is named', () => {
  expect(documentEntryProblem(entry([doc, img], { documents: true }))).toBeUndefined();
  expect(documentEntryProblem(entry([doc]))).toBe('documents');
  expect(documentEntryProblem(entry([doc], { documents: 1 as unknown as true }))).toBe('documents');
  expect(documentEntryProblem(entry([{ ...doc, filename: 'plan.exe' }], { documents: true }))).toBe('filename');
  expect(documentEntryProblem(entry([{ ...doc, upload_id: '' }], { documents: true }))).toBe('upload_id');
  expect(documentEntryProblem(entry([{ ...doc, upload_request: 7 as unknown as string }], { documents: true }))).toBe('upload_request');
  expect(documentEntryProblem(entry([{ ...doc, bytes: 0 }], { documents: true }))).toBe('bytes');
  expect(documentEntryProblem(entry([doc, doc, doc, doc, doc, doc], { documents: true }))).toBe('attachments');
  // Review finding 8: no files, a non-item, a bad hash, no path, or a restore's damage mark.
  expect(documentEntryProblem(entry([], { documents: true }))).toBe('attachments');
  expect(documentEntryProblem(entry([null as unknown as typeof doc, doc], { documents: true }))).toBe('attachments');
  expect(documentEntryProblem(entry([{ ...doc, sha256: 'not-a-hash' }], { documents: true }))).toBe('sha256');
  expect(documentEntryProblem(entry([{ ...img, sha256: undefined as unknown as string }, doc], { documents: true }))).toBe('sha256');
  expect(documentEntryProblem(entry([{ ...doc, staged_path: '' }], { documents: true }))).toBe('staged_path');
  expect(documentEntryProblem(entry([doc], { documents: true, damaged: true }))).toBe('damaged');
});

test('an image-only entry with a damaged item is still judged as photos are, not by document rules', () => {
  expect(documentEntryProblem(entry([null as unknown as typeof img, img]))).toBeUndefined();
});
