import { useCallback, useState, useSyncExternalStore } from 'react';
import type { ProcessedAsset } from './imageCapture';
import { releaseRecording, releaseStagedDocument } from './stagedDocuments';

// Process-local photo drafts survive remounts for the same composer owner.
type Update = ProcessedAsset[] | ((current: ProcessedAsset[]) => ProcessedAsset[]);
const EMPTY: ProcessedAsset[] = [];
const staged = new Map<string, { assets: ProcessedAsset[]; scoped: boolean }>();
export const hasStagedAttachments = (key?: string) => !!key && staged.has(key);
export const hasAnyStagedAttachments = () => staged.size > 0;
const listeners = new Set<() => void>();
let generation = 0;
export const stagingGeneration = () => generation;
export function setStagedAttachments(streamId: string, value: Update, scoped = false) {
  const next = typeof value === 'function' ? value(staged.get(streamId)?.assets ?? EMPTY) : value;
  if (next.length) staged.set(streamId, { assets: next, scoped });
  else staged.delete(streamId);
  for (const listener of listeners) listener();
}
/** The photos of a draft that goes on in another composer. */
export function moveStagedAttachments(from: string, to: string, scoped: boolean) {
  const moving = staged.get(from)?.assets;
  if (!moving?.length) return;
  setStagedAttachments(to, current => [...current, ...moving], scoped);
  setStagedAttachments(from, []);
}
export function resetStagedAttachments(preserveScoped = false) {
  generation++;
  // Thread keys already include the credential. Stream IDs alone can recur under another account.
  for (const [key, entry] of staged) if (!preserveScoped || !entry.scoped) {
    staged.delete(key);
    // A dropped document's own copy goes with it.
    for (const asset of entry.assets) { void releaseStagedDocument(asset); void releaseRecording(asset); }
  }
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export function useStagedAttachments(streamId?: string, scoped = false) {
  const [local, setLocal] = useState<ProcessedAsset[]>(EMPTY);
  const snapshot = useCallback(() => streamId ? staged.get(streamId)?.assets ?? EMPTY : local, [streamId, local]);
  const attachments = useSyncExternalStore(subscribe, snapshot, snapshot);
  // A pick or send that settles after navigation still addresses its original owner.
  const set = useCallback((value: Update) => {
    if (streamId) setStagedAttachments(streamId, value, scoped);
    else setLocal(value);
  }, [streamId, scoped]);
  return [attachments, set, snapshot] as const;
}

export function consumeStagedAttachments([selected, set]: ReturnType<typeof useStagedAttachments>) {
  if (selected.length) set(current => current.filter(asset => !selected.includes(asset)));
}
