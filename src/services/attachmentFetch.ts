import * as FileSystem from 'expo-file-system/legacy';
import { chatVideoAttachment, type ChatAttachment } from 'pentacle-chat-core';

import { fetchBlobBase64 } from './pentacleStream';
import type { RenderAttachment } from '../types/renderAttachment';
import { isImageAttachment, fileType } from './fileAttachmentShare';

type AttachmentWithLocalUri = ChatAttachment & { uri?: unknown };

const CACHE_DIR = `${FileSystem.cacheDirectory || ''}pentacle-chat-attachments/`;
const inFlight = new Map<string, Promise<string>>();

function extensionForMime(mime: string) {
  return mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : fileType(mime)?.extension || 'bin';
}

function cachePath(attachment: ChatAttachment) {
  return `${CACHE_DIR}${attachment.key}.${extensionForMime(attachment.mime)}`;
}

async function ensureCacheDir() {
  await FileSystem.makeDirectoryAsync(CACHE_DIR, { intermediates: true }).catch(() => undefined);
}

async function fetchAttachmentUri(attachment: ChatAttachment): Promise<string> {
  const key = String(attachment.key || '').trim();
  if (!key) throw new Error('Missing attachment key');
  const existing = inFlight.get(key);
  if (existing) return existing;

  const promise = (async () => {
    await ensureCacheDir();
    const uri = cachePath(attachment);
    const info = await FileSystem.getInfoAsync(uri);
    if (info.exists) {
      return uri;
    }
    const fetched = await fetchBlobBase64(key);
    if (!fetched.content_b64) throw new Error('Fetched attachment was empty');
    await FileSystem.writeAsStringAsync(uri, fetched.content_b64, {
      encoding: FileSystem.EncodingType.Base64,
    });
    return uri;
  })().finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, promise);
  return promise;
}

export function renderAttachmentsWithLocalUris(attachments?: ChatAttachment[]): RenderAttachment[] | undefined {
  if (!attachments?.length) return undefined;
  const renderAttachments = attachments.flatMap<RenderAttachment>((attachment, attachmentIndex) => {
    if (chatVideoAttachment(attachment)) return [{ kind: 'video' as const, uri: '', attachment }];
    if (!isImageAttachment(attachment.mime)) return [{ kind: 'file' as const, uri: '', attachment }];
    const uri = (attachment as AttachmentWithLocalUri).uri;
    return typeof uri === 'string'
      ? [{ uri, width: attachment.width, height: attachment.height, attachmentIndex }]
      : [];
  });
  return renderAttachments.length > 0 ? renderAttachments : undefined;
}

/**
 * The attachments as a row shows them once they are fetched, from what this phone keeps of them and without asking
 * for anything. A picture that the phone no longer keeps leaves its place empty.
 */
export function renderAttachmentsFromCache(attachments?: ChatAttachment[]): RenderAttachment[] | undefined {
  if (!attachments?.length) return undefined;
  const kept = (attachment: ChatAttachment) => { const { uri } = attachment as AttachmentWithLocalUri; return typeof uri === 'string' && uri ? uri : cachePath(attachment); };
  return attachments.map<RenderAttachment>((attachment, attachmentIndex) => {
    const video = chatVideoAttachment(attachment);
    if (video) return { kind: 'video' as const, attachment, uri: kept(video.still) };
    if (!isImageAttachment(attachment.mime)) return { kind: 'file' as const, uri: '', attachment };
    return { uri: kept(attachment), width: attachment.width, height: attachment.height, attachmentIndex };
  });
}

/** The viewer uses the same local/cache resolver as transcript rows, including unmounted rows. */
export async function resolveImageAttachment(
  attachment: ChatAttachment,
  options: { ignoreLocalUri?: boolean } = {},
): Promise<string> {
  if (!isImageAttachment(attachment.mime)) throw new Error('Unsupported image');
  const uri = (attachment as AttachmentWithLocalUri).uri;
  if (!options.ignoreLocalUri && typeof uri === 'string' && uri) {
    if (!uri.startsWith('file:')) return uri;
    const info = await FileSystem.getInfoAsync(uri).catch(() => null);
    if (info?.exists && !info.isDirectory) return uri;
  }
  return fetchAttachmentUri(attachment);
}

export async function fetchRenderAttachments(
  attachments?: ChatAttachment[],
  options: { ignoreLocalUri?: boolean } = {},
): Promise<RenderAttachment[] | undefined> {
  if (!attachments?.length) return undefined;
  const renderAttachments: RenderAttachment[] = await Promise.all(attachments.map(async (attachment, attachmentIndex) => {
    const video = chatVideoAttachment(attachment);
    // A film's still loads like any chat picture by its key; without it the film still plays.
    if (video) return { kind: 'video' as const, attachment, uri: await resolveImageAttachment(video.still, options).catch(() => '') };
    if (!isImageAttachment(attachment.mime)) return { kind: 'file' as const, uri: '', attachment };
    return {
      uri: await resolveImageAttachment(attachment, options),
      width: attachment.width,
      height: attachment.height,
      attachmentIndex,
    };
  }));
  return renderAttachments.length > 0 ? renderAttachments : undefined;
}

export function clearAttachmentFetchCacheForTests() {
  inFlight.clear();
}
