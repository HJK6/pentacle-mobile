import { useCallback, useState, useSyncExternalStore } from 'react';
import type { ProcessedAsset } from './imageCapture';

// Process-local photo drafts survive remounts for the same composer owner.
type Update = ProcessedAsset[] | ((current: ProcessedAsset[]) => ProcessedAsset[]);
const EMPTY: ProcessedAsset[] = [];
const staged = new Map<string, ProcessedAsset[]>();
export const hasStagedAttachments = (key?: string) => !!key && staged.has(key);
const listeners = new Set<() => void>();
let generation = 0;
export const stagingGeneration = () => generation;
export function setStagedAttachments(streamId: string, value: Update) {
  const next = typeof value === 'function' ? value(staged.get(streamId) ?? EMPTY) : value;
  if (next.length) staged.set(streamId, next);
  else staged.delete(streamId);
  for (const listener of listeners) listener();
}
export function resetStagedAttachments() {
  generation++;
  staged.clear();
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export function useStagedAttachments(streamId?: string) {
  const [local, setLocal] = useState<ProcessedAsset[]>(EMPTY);
  const snapshot = useCallback(() => streamId ? staged.get(streamId) ?? EMPTY : local, [streamId, local]);
  const attachments = useSyncExternalStore(subscribe, snapshot, snapshot);
  // A pick or send that settles after navigation still addresses its original owner.
  const set = useCallback((value: Update) => {
    if (streamId) setStagedAttachments(streamId, value);
    else setLocal(value);
  }, [streamId]);
  return [attachments, set, snapshot] as const;
}

export function consumeStagedAttachments([selected, set]: ReturnType<typeof useStagedAttachments>) {
  if (selected.length) set(current => current.filter(asset => !selected.includes(asset)));
}
