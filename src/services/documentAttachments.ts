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
export const EMPTY_FILE_REFUSED = 'Empty files cannot be attached.';
/** The row's failure when the connection does not offer documents or nothing durable holds them. */
export const DOCUMENTS_UNAVAILABLE = 'operator_documents_unavailable';

// The daemon's refusals, worded as Web words them (main/operator_documents.js).
export const DOCUMENT_REFUSALS: Readonly<Record<string, string>> = Object.freeze({
  attachment_invalid: 'This file could not be sent. Attach it again.',
  attachment_missing: 'This file is no longer available. Attach it again.',
  operator_documents_disabled: 'Sending files is turned off on this server.',
  type_mismatch: 'This file’s contents do not match its type.',
  attachment_empty: EMPTY_FILE_REFUSED,
  unsupported_type: FILE_TYPE_REFUSED,
  [DOCUMENTS_UNAVAILABLE]: 'Files cannot be sent right now. Retry when the server offers them.',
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

/**
 * What is wrong with a stored document entry, or undefined when it is sound.
 * A damaged entry is kept (words and files stay) and shown failed; it is never sent.
 */
export function documentEntryProblem(entry: OutboxPhoto): string | undefined {
  const raw = entry as unknown as Record<string, unknown>;
  if (raw.documents !== undefined && raw.documents !== true) return 'documents';
  if (raw.sendAttempt !== undefined && !(Number.isSafeInteger(raw.sendAttempt) && (raw.sendAttempt as number) >= 0)) return 'sendAttempt';
  if (!Array.isArray(entry.attachments)) return 'attachments';
  const documents = isDocumentEntry(entry);
  if (documents && entry.documents !== true) return 'documents';
  if (!documents) return undefined;
  if (entry.attachments.length > 5) return 'attachments';
  for (const a of entry.attachments) {
    const image = a.mime === 'image/jpeg' || a.mime === 'image/png';
    if (image ? a.filename !== undefined : typeof a.filename !== 'string' || !a.filename || documentType(a.filename) !== a.mime) return 'filename';
    if (a.upload_request !== undefined && (typeof a.upload_request !== 'string' || !a.upload_request)) return 'upload_request';
    if (a.upload_id !== undefined && (typeof a.upload_id !== 'string' || !a.upload_id)) return 'upload_id';
    if (!Number.isSafeInteger(a.bytes) || a.bytes < 1) return 'bytes';
  }
  return undefined;
}
