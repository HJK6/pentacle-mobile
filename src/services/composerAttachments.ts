import { useCallback, useState, useSyncExternalStore } from 'react';
import type { ProcessedAsset } from './imageCapture';
import { releaseRecording, releaseStagedDocument } from './stagedDocuments';

// Process-local photo drafts survive remounts for the same composer owner.
type Update = ProcessedAsset[] | ((current: ProcessedAsset[]) => ProcessedAsset[]);
const EMPTY: ProcessedAsset[] = [];
const staged = new Map<string, { assets: ProcessedAsset[]; scoped: boolean }>();
// A pick that is still being made ready belongs to its draft as well, not to the view that began it.
const making = new Set<{ key?: string; scoped: boolean }>();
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
/** What is attached to a draft that goes on in another composer, and what is still being made ready for it. */
export function moveStagedAttachments(from: string, to: string, scoped: boolean) {
  const picks = [...making].filter(pick => pick.key === from);
  for (const pick of picks) { pick.key = to; pick.scoped = scoped; }
  if (picks.length) for (const listener of listeners) listener();
  const moving = staged.get(from)?.assets;
  if (!moving?.length) return;
  setStagedAttachments(to, current => [...current, ...moving], scoped);
  setStagedAttachments(from, []);
}
export function resetStagedAttachments(preserveScoped = false) {
  generation++;
  making.clear();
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

/** Whether a pick for this draft is under way, and how one begins. What it brings goes to the draft, wherever that is by then. */
export function useMakingAttachment(staging: ReturnType<typeof useStagedAttachments>, streamId?: string, scoped = false) {
  const [local, setLocal] = useState(false);
  const snapshot = useCallback(() => streamId ? [...making].some(pick => pick.key === streamId) : local, [streamId, local]);
  const active = useSyncExternalStore(subscribe, snapshot, snapshot);
  const begin = () => {
    const pick = { key: streamId, scoped };
    const show = (on: boolean) => {
      if (!streamId) return setLocal(on);
      if (on) making.add(pick); else making.delete(pick);
      for (const listener of listeners) listener();
    };
    show(true);
    return {
      staged: () => pick.key ? staged.get(pick.key)?.assets ?? EMPTY : staging[2](),
      stage: (value: Update) => pick.key ? setStagedAttachments(pick.key, value, pick.scoped) : staging[1](value),
      end: () => show(false),
    };
  };
  return [active, begin] as const;
}

export function consumeStagedAttachments([selected, set]: ReturnType<typeof useStagedAttachments>) {
  if (selected.length) set(current => current.filter(asset => !selected.includes(asset)));
}
