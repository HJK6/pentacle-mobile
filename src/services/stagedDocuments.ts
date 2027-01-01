import * as FileSystem from 'expo-file-system/legacy';
import type { ProcessedAsset } from './imageCapture';

// iOS hands paths under /private/var and /var for the same folder.
function canonicalFileUri(uri: string): string | undefined {
  let path: string;
  try { path = decodeURIComponent(uri); } catch { return undefined; }
  if (!path.startsWith('file:///') || path.split('/').some(part => part === '..' || part === '.')) return undefined;
  return path.replace(/^file:\/\/\/private\/var\//, 'file:///var/');
}

// A staged document outlives the picker's copy: it is copied, at its original
// bytes, to its own file in the app cache. The picked name travels on the asset,
// not in the path. The picker's copy is then released by the caller as for an image.
export const STAGED_DOCUMENTS_FOLDER = 'composer-documents/';
// The only names this module creates.
const STAGED_NAME = /^[0-9a-z]+-[0-9a-z]+\.[0-9a-z]+$/;
// The copies this module issued in this app session: the only files it ever deletes.
const issued = new Set<string>();
export async function keepDocument(uri: string, fileName: string, mimeType: string, size: number): Promise<ProcessedAsset> {
  const cache = FileSystem.cacheDirectory;
  if (!cache) throw new Error('No app cache for the document');
  const folder = `${cache}${STAGED_DOCUMENTS_FOLDER}`;
  const name = fileName.replace(/[\\/\u0000-\u001f]/g, '_');
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase().replace(/[^0-9a-z]/g, '');
  await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
  const target = `${folder}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10) || '0'}.${extension}`;
  try {
    await FileSystem.copyAsync({ from: uri, to: target });
    const copied = await FileSystem.getInfoAsync(target);
    if (!copied.exists || copied.isDirectory || copied.size !== size) throw new Error('Picked file is not readable');
  } catch (error) {
    // The target is this call's own new name: whatever a failed copy left there is removed, never a folder.
    const left = await FileSystem.getInfoAsync(target).catch(() => undefined);
    if (!left?.isDirectory) await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => undefined);
    throw error;
  }
  const own = canonicalFileUri(target);
  if (own) issued.add(own);
  return { uri: target, fileName: name, mimeType, width: null, height: null, bytes: size, document: true };
}

/** Never rejects: what stays behind goes when iOS clears the cache. */
export async function removeRecordingFile(uri: string): Promise<void> {
  try { await FileSystem.deleteAsync(uri, { idempotent: true }); } catch { /* still in use or already gone */ }
}
/**
 * A recording brings files of its own: the camera's raw one and our conversion. They go when nobody needs them any more, but
 * the last copy only when its owner discards it or a saved message holds it. `kept` says that Photos has the recording. When
 * it does not, `raw` is the original that stays beside our conversion.
 */
export type Recording = { kept: boolean; raw?: string };
export async function releaseRecording({ uri, recording }: Pick<ProcessedAsset, 'uri' | 'recording'>, done = false): Promise<void> {
  if (!recording || !(done || recording.kept || recording.raw)) return;
  await removeRecordingFile(uri);
  if (recording.raw && done) await removeRecordingFile(recording.raw);
}

/**
 * Deletes a staged document's own file. Only a file this module issued in this app
 * session, directly inside {@link STAGED_DOCUMENTS_FOLDER} in the app cache, is
 * touched; a folder, a sibling with the same kind of name and any other path are
 * left alone. It never rejects.
 */
export async function releaseStagedDocument(asset: Pick<ProcessedAsset, 'uri' | 'document'>): Promise<void> {
  if (asset.document !== true || !FileSystem.cacheDirectory) return;
  const root = canonicalFileUri(FileSystem.cacheDirectory + STAGED_DOCUMENTS_FOLDER);
  const path = canonicalFileUri(asset.uri);
  if (!root || !path || !path.startsWith(root) || !STAGED_NAME.test(path.slice(root.length)) || !issued.has(path)) return;
  // Never rejects: callers release without waiting.
  try {
    const info = await FileSystem.getInfoAsync(asset.uri);
    if (!info.exists || info.isDirectory) return;
    await FileSystem.deleteAsync(asset.uri, { idempotent: true });
    issued.delete(path);
  } catch { /* the cache copy stays until iOS clears the cache */ }
}
