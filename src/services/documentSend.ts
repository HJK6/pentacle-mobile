import { fromByteArray } from 'base64-js';
import type { ChatAttachment } from 'pentacle-chat-core';

import type { OutboxPhoto } from './outboxStore';
import { readVoiceRange, VOICE_UPLOAD_CHUNK_BYTES } from './voiceUpload';
import { documentEntryProblem, DOCUMENTS_UNAVAILABLE } from './documentAttachments';

/**
 * The upload-first send of an outbox entry that carries a document (wave 2).
 *
 * Each document goes up through the managed upload with its name, in bounded
 * pieces read from the outbox's saved copy, under a request id saved in the
 * entry before the first byte, so a repeat after a kill or a lost reply gets the
 * same upload back. Images in the same message go up as they do today. When
 * every file is up, one ordinary `send` goes out under the entry's own request
 * id. The send-on-my-behalf mandate is never used. The uploads and the send
 * belong to the connection they started on: when it ends, the work stops and
 * resumes later from the saved ids; when the ability is withdrawn, the row fails
 * with Retry. Only a definite
 * `attachment_missing` for that exact send starts one new attempt: the missing
 * file is uploaded once more under a new request id and the message is sent once
 * more under a new send request id, both saved before they are used.
 */

/** Decoded bytes per upload piece; the daemon takes up to 1 MiB per chunk. */
export const DOCUMENT_UPLOAD_PIECE_BYTES = 8 * VOICE_UPLOAD_CHUNK_BYTES;

export interface DocumentSendDeps {
  /** Throws when the account, scope or socket changed. */
  guard(): void;
  /** A saved change, or null when the entry was discarded or settled meanwhile (end quietly). */
  save(change: (entry: OutboxPhoto) => OutboxPhoto): Promise<OutboxPhoto | null>;
  /** True when a discard finished or was still saving; nothing may be sent then. */
  retired(): Promise<boolean>;
  /** Whether the current connection shows operator_documents_v1. */
  supported(): boolean;
  /** Fails the row visibly with Retry and records the code on the entry. */
  fail(code: string): Promise<void>;
  uploadImage(attachment: OutboxPhoto['attachments'][number]): Promise<{ blob_sha: string }>;
  uploadDocument(args: {
    requestId: string;
    filename: string;
    bytes: number;
    readPiece: (offset: number, length: number) => Promise<string>;
  }): Promise<{ blob_sha: string; upload_id?: string }>;
  send(frame: Record<string, unknown>): Promise<unknown>;
  /** The optimistic row follows the entry's new send request id. */
  rotate(previousRequestId: string, nextRequestId: string): void;
  newRequestId(): string;
}

const image = (mime: string) => mime === 'image/jpeg' || mime === 'image/png';

/** Reads `length` bytes at `offset` from the saved copy as base64, in 64 KiB reads. */
export async function readPieceBase64(uri: string, offset: number, length: number): Promise<string> {
  const piece = new Uint8Array(length);
  for (let done = 0; done < length; done += VOICE_UPLOAD_CHUNK_BYTES) {
    const size = Math.min(VOICE_UPLOAD_CHUNK_BYTES, length - done);
    piece.set(await readVoiceRange(uri, offset + done, size), done);
  }
  return fromByteArray(piece);
}

/** What the send frame carries for each file, in the order attached. */
export function wireAttachments(entry: OutboxPhoto): ChatAttachment[] {
  return entry.attachments.map((a) => image(a.mime) && !a.filename
    ? { key: a.sha256, mime: a.mime, bytes: a.bytes, width: a.width, height: a.height }
    : { key: a.sha256, upload_id: a.upload_id, mime: a.mime, filename: a.filename, size: a.bytes });
}

/**
 * What the optimistic row shows for each file: names and sizes, never a local
 * path. Keys are the content hashes so the echo is matched to this row; the row
 * offers no Save while it is still sending (AttachmentBubble `pending`).
 */
export function rowAttachments(entry: Pick<OutboxPhoto, 'attachments'>): ChatAttachment[] {
  return entry.attachments.map((a) => image(a.mime) && !a.filename
    ? { key: a.sha256, mime: a.mime, bytes: a.bytes, width: a.width, height: a.height }
    : { key: a.sha256, mime: a.mime, filename: a.filename, size: a.bytes });
}

function errorCode(error: unknown): string {
  const value = error as { errorCode?: unknown; code?: unknown } | undefined;
  return String(value?.errorCode ?? value?.code ?? '');
}

const uploadRequestId = (sendRequestId: string, index: number) => `${sendRequestId}-file-${index}`;

export async function driveDocumentEntry(start: OutboxPhoto, deps: DocumentSendDeps): Promise<ChatAttachment[]> {
  let e = start;
  if (documentEntryProblem(e)) {
    await deps.fail('attachment_invalid');
    return rowAttachments(e);
  }
  if (!deps.supported()) {
    // Nothing goes up another way: the row fails with Retry.
    await deps.fail(DOCUMENTS_UNAVAILABLE);
    return rowAttachments(e);
  }
  try {
    for (let attempt = 0; ; attempt += 1) {
      // Stable ids, saved before any byte goes up.
      if (e.attachments.some((a) => a.filename && !a.upload_request)) {
        const sendId = String(e.frame.request_id);
        const saved = await deps.save((v) => ({
          ...v,
          attachments: v.attachments.map((a, i) => a.filename && !a.upload_request ? { ...a, upload_request: uploadRequestId(sendId, i) } : a),
        }));
        if (!saved) return rowAttachments(e);
        e = saved;
      }
      for (const [index, a] of e.attachments.entries()) {
        if (a.filename ? a.upload_id : e.uploaded.includes(a.sha256)) continue;
        deps.guard();
        if (!a.filename) {
          const result = await deps.uploadImage(a);
          deps.guard();
          if (result.blob_sha !== a.sha256) throw Object.assign(new Error('digest_mismatch'), { code: 'digest_mismatch' });
          const saved = await deps.save((v) => ({ ...v, uploaded: [...v.uploaded, a.sha256] }));
          if (!saved) return rowAttachments(e);
          e = saved;
          continue;
        }
        let result: { blob_sha: string; upload_id?: string };
        try {
          result = await deps.uploadDocument({
            requestId: a.upload_request!,
            filename: a.filename,
            bytes: a.bytes,
            readPiece: (offset, length) => readPieceBase64(a.staged_path, offset, length),
          });
        } catch (error) {
          const code = errorCode(error);
          // A definite refusal of this file fails the row; a transport loss repeats the same request id later.
          if (/^(operator_documents_disabled|attachment_empty|type_mismatch|unsupported_type|upload_identity_invalid|upload_purpose_invalid|too_large|attachment_too_large)$/.test(code)) {
            await deps.fail(code);
            return rowAttachments(e);
          }
          throw error;
        }
        deps.guard();
        if (result.blob_sha !== a.sha256 || typeof result.upload_id !== 'string' || !result.upload_id)
          throw Object.assign(new Error('digest_mismatch'), { code: 'digest_mismatch' });
        const uploadId = result.upload_id;
        const saved = await deps.save((v) => ({
          ...v,
          attachments: v.attachments.map((x, i) => i === index ? { ...x, upload_id: uploadId } : x),
        }));
        if (!saved) return rowAttachments(e);
        e = saved;
      }
      // A discard can still be saving when the send is due. Wait for it, then send without another await.
      if (await deps.retired()) return rowAttachments(e);
      deps.guard();
      try {
        await deps.send({ ...e.frame, attachments: wireAttachments(e) });
        return rowAttachments(e);
      } catch (error) {
        // Only a definite attachment_missing for this exact send starts a new attempt, and only once per drive.
        if (errorCode(error) !== 'attachment_missing' || attempt > 0) throw error;
      }
      const previous = String(e.frame.request_id), next = deps.newRequestId();
      const saved = await deps.save((v) => ({
        ...v,
        sendAttempt: (v.sendAttempt ?? 0) + 1,
        error: undefined,
        frame: { ...v.frame, request_id: next },
        // Every document goes up once more under the new send's ids; the daemon may have lost any of them.
        attachments: v.attachments.map((a) => a.filename ? { ...a, upload_request: undefined, upload_id: undefined } : a),
      }));
      if (!saved) return rowAttachments(e);
      e = saved;
      deps.rotate(previous, next);
    }
  } catch (error) {
    // The ability withdrawn fails the row; a lost connection resumes later from the saved ids.
    if (errorCode(error) !== DOCUMENTS_UNAVAILABLE) throw error;
    await deps.fail(DOCUMENTS_UNAVAILABLE);
    return rowAttachments(e);
  }
}
