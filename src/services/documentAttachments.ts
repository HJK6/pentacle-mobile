import type { ChatAttachment } from 'pentacle-chat-core';
import type { ProcessedAsset } from './imageCapture';
import type { OutboxPhoto } from './outboxStore';

/**
 * Documents the operator sends from the phone (wave 2 of
 * spec_pentacle_mobile__chat_file_attachments_2026_12). The type is chosen by
 * the file's extension and never by a reported type; the daemon decides again
 * from its own record. Images keep their own path and are not listed here.
 */
export const DOCUMENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  pdf: 'application/pdf',
  zip: 'application/zip',
  '3mf': 'model/3mf',
  stl: 'model/stl',
  step: 'model/step',
  stp: 'model/step',
  scad: 'application/x-openscad',
  txt: 'text/plain',
  csv: 'text/csv',
  md: 'text/markdown',
});

/** The daemon's ability for this connection; offered only while it is shown. */
export const OPERATOR_DOCUMENTS_CAPABILITY = 'operator_documents_v1';
// Whether the current connection shows the ability. The socket owner sets it from
// each snapshot and clears it whenever a connection ends; the composer only reads it.
let documentsOffered = false;
// Changes whenever the ability is withdrawn or shown again, so a decision taken on
// one connection is never used on the next.
let documentsEpoch = 0;
export function setOperatorDocumentsOffered(value: boolean) {
  if (value !== documentsOffered) documentsEpoch += 1;
  documentsOffered = value;
}
export function operatorDocumentsOffered(): boolean { return documentsOffered; }
export function operatorDocumentsEpoch(): number { return documentsEpoch; }
/** The managed upload purpose an operator document goes up with. */
export const DOCUMENT_UPLOAD_PURPOSE = 'chat_attachment';
/** Photos after compression plus documents, in one message. */
export const MESSAGE_MAX_BYTES = 20 * 1024 * 1024;
export const PHOTO_MAX_BYTES = 4 * 1024 * 1024;

export const FILE_TYPE_REFUSED = 'This file type cannot be attached.';
export const THREAD_DOCUMENT_REFUSED = 'Only images can be attached in a thread.';
export const MESSAGE_TOO_LARGE = 'Files in one message must total 20 MiB or less.';
/** A picked document the app could not keep a copy of. */
export const FILE_STORAGE_REFUSED = 'Could not keep this file. Free storage and retry.';
export const EMPTY_FILE_REFUSED = 'Empty files cannot be attached.';
/** The row's failure when the connection does not offer documents or nothing durable holds them. */
export const DOCUMENTS_UNAVAILABLE = 'operator_documents_unavailable';
/** The row's failure when a thread (a record or a registration) holds a document. */
export const DOCUMENTS_IN_THREAD = 'documents_in_thread';
/** The row's failure when the outbox's own copy of a file cannot be read. */
export const ATTACHMENT_UNREADABLE = 'attachment_unreadable';

// The daemon's refusals, worded as Web words them (main/operator_documents.js).
export const DOCUMENT_REFUSALS: Readonly<Record<string, string>> = Object.freeze({
  attachment_invalid: 'This file could not be sent. Attach it again.',
  attachment_missing: 'This file is no longer available. Attach it again.',
  operator_documents_disabled: 'Sending files is turned off on this server.',
  type_mismatch: 'This file’s contents do not match its type.',
  attachment_empty: EMPTY_FILE_REFUSED,
  unsupported_type: FILE_TYPE_REFUSED,
  [DOCUMENTS_UNAVAILABLE]: 'Files cannot be sent right now. Retry when the server offers them.',
  [ATTACHMENT_UNREADABLE]: 'This file could not be read. Attach it again.',
  [DOCUMENTS_IN_THREAD]: THREAD_DOCUMENT_REFUSED,
});

/** The extension-chosen type, or undefined when the name is not a document. */
export function documentType(fileName: string | null | undefined): string | undefined {
  const name = String(fileName || '');
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return undefined;
  const extension = name.slice(dot + 1).toLowerCase();
  return Object.prototype.hasOwnProperty.call(DOCUMENT_TYPES, extension) ? DOCUMENT_TYPES[extension] : undefined;
}

export function isDocumentAsset(asset: Pick<ProcessedAsset, 'document'> | null | undefined): boolean {
  return asset?.document === true;
}

/** Same split the daemon makes: an upload id or a type that is not JPEG or PNG. */
export function isDocumentAttachment(attachment: Pick<ChatAttachment, 'mime'> & { upload_id?: string }): boolean {
  return typeof attachment.upload_id === 'string' || (attachment.mime !== 'image/jpeg' && attachment.mime !== 'image/png');
}

/** Bytes a message would carry: compressed photos plus documents at their original size. */
export function messageBytes(assets: readonly Pick<ProcessedAsset, 'bytes'>[]): number {
  return assets.reduce((total, asset) => total + (Number.isFinite(asset.bytes) ? asset.bytes : 0), 0);
}

/** The refusal for adding `adding` to `staged`, or undefined when the message still fits. */
export function messageLimitRefusal(
  staged: readonly Pick<ProcessedAsset, 'bytes'>[],
  adding: readonly Pick<ProcessedAsset, 'bytes'>[],
): string | undefined {
  return messageBytes(staged) + messageBytes(adding) > MESSAGE_MAX_BYTES ? MESSAGE_TOO_LARGE : undefined;
}

/** The sentence a failed document row or alert shows for a daemon or local code. */
export function documentRefusalText(code: string | undefined): string | undefined {
  return code && Object.prototype.hasOwnProperty.call(DOCUMENT_REFUSALS, code) ? DOCUMENT_REFUSALS[code] : undefined;
}

/** A short, plain display size: "18 B", "4.2 KB", "1.5 MB". */
export function formatFileSize(bytes: number | undefined): string {
  if (!Number.isFinite(bytes) || !bytes || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The optimistic row's descriptor for a staged document: name, size and type, never a local path. */
export function pendingDocumentAttachment(asset: ProcessedAsset, index: number): ChatAttachment {
  return { key: `local:document:${index}`, mime: asset.mimeType, filename: asset.fileName, size: asset.bytes };
}

/** True when the outbox entry carries a document; the mandate is never used for it. */
export function isDocumentEntry(entry: Pick<OutboxPhoto, 'documents' | 'attachments'>): boolean {
  return entry.documents === true || entry.attachments.some((a) => a.mime !== 'image/jpeg' && a.mime !== 'image/png');
}

const HASH = /^[0-9a-f]{64}$/;
const isItem = (a: unknown): a is Record<string, unknown> => !!a && typeof a === 'object' && !Array.isArray(a);

/** Whether a photo entry as read from disk claims a document. Reads nothing it has not checked. */
export function claimsDocuments(raw: Record<string, unknown>): boolean {
  return raw.documents !== undefined || (Array.isArray(raw.attachments)
    && raw.attachments.some((a) => isItem(a) && (a.filename !== undefined || (a.mime !== 'image/jpeg' && a.mime !== 'image/png'))));
}

/**
 * What is wrong with a stored document entry, or undefined when it is sound.
 * A damaged entry is kept (words and files stay) and shown failed; it is never sent.
 */
export function documentEntryProblem(entry: OutboxPhoto): string | undefined {
  const raw = entry as unknown as Record<string, unknown>;
  if (raw.documents !== undefined && raw.documents !== true) return 'documents';
  // Restored damaged: Retry clears the error, never this.
  if (raw.damaged !== undefined) return 'damaged';
  if (!Array.isArray(entry.attachments)) return 'attachments';
  const documents = claimsDocuments(raw);
  if (documents && entry.documents !== true) return 'documents';
  if (!documents) return undefined;
  // A document entry with no files would send its words alone.
  if (entry.attachments.length < 1 || entry.attachments.length > 5 || !entry.attachments.every(isItem)) return 'attachments';
  for (const a of entry.attachments) {
    const image = a.mime === 'image/jpeg' || a.mime === 'image/png';
    if (image ? a.filename !== undefined : typeof a.filename !== 'string' || !a.filename || documentType(a.filename) !== a.mime) return 'filename';
    if (typeof a.sha256 !== 'string' || !HASH.test(a.sha256)) return 'sha256';
    if (typeof a.staged_path !== 'string' || !a.staged_path) return 'staged_path';
    if (a.upload_request !== undefined && (typeof a.upload_request !== 'string' || !a.upload_request)) return 'upload_request';
    if (a.upload_id !== undefined && (typeof a.upload_id !== 'string' || !a.upload_id)) return 'upload_id';
    if (!Number.isSafeInteger(a.bytes) || a.bytes < 1) return 'bytes';
  }
  return undefined;
}

/**
 * A document entry as read back from disk, judged before any of its fields is
 * used (review finding 8). A sound entry comes back as it is. A damaged one keeps
 * its words and its folder, so Discard still removes its files; every field the
 * row reads is made safe to read; it shows failed and never sends, not even its
 * words alone. `folder` is the entry's own outbox folder.
 */
export function restoredDocumentEntry(raw: Record<string, unknown>, folder: string): OutboxPhoto {
  const entry = raw as unknown as OutboxPhoto;
  const owned = (path: unknown): path is string => typeof path === 'string' && path.startsWith(folder)
    && !path.slice(folder.length).includes('/') && !path.includes('..');
  if (!documentEntryProblem(entry) && entry.attachments.every((a) => owned(a.staged_path))
    && Array.isArray(raw.uploaded) && raw.uploaded.every((s) => typeof s === 'string')) return entry;
  const text = (v: unknown) => typeof v === 'string' ? v : '';
  const attachments = (Array.isArray(raw.attachments) ? raw.attachments : []).map((item) => {
    const a = isItem(item) ? item : {};
    const image = a.mime === 'image/jpeg' || a.mime === 'image/png';
    return {
      sha256: typeof a.sha256 === 'string' && HASH.test(a.sha256) ? a.sha256 : '',
      mime: text(a.mime),
      bytes: Number.isSafeInteger(a.bytes) && (a.bytes as number) > 0 ? a.bytes as number : 0,
      staged_path: owned(a.staged_path) ? a.staged_path : '',
      ...(image && a.filename === undefined ? {} : { filename: text(a.filename) }),
      ...(image && Number.isFinite(a.width) && Number.isFinite(a.height) ? { width: a.width as number, height: a.height as number } : {}),
    };
  });
  return { ...entry, documents: true, damaged: true, error: 'attachment_invalid', uploaded: [], attachments };
}
