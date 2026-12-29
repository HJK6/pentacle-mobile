import { moveStagedAttachments, resetStagedAttachments, setStagedAttachments } from './composerAttachments';
import type { ProcessedAsset } from './imageCapture';
import { outboxStore } from './outboxStore';
import { useCallback, useState, useSyncExternalStore } from 'react';

// Durable scoped drafts. Revisions protect a newer edit/send (even an empty
// draft) from a late failed send restoring older text.
const drafts = new Map<string, { text: string; revision: number }>();
const listeners = new Set<() => void>();
export const savedDraftRevision = (streamId: string) => outboxStore.draftRevision(streamId);
export const draftRevision = (streamId: string) => drafts.get(streamId)?.revision ?? 0;
export const draftText = (streamId: string) => drafts.get(streamId)?.text ?? '';
export function setDraft(streamId: string, value: string | ((text: string) => string)) {
  const text = typeof value === 'function' ? value(drafts.get(streamId)?.text ?? '') : value;
  if (outboxStore.scopeHash()) void outboxStore.setDraft(streamId,text).catch(() => undefined);
  displayDraft(streamId, text);
}
// The outgoing write consumes the saved revision. Do not erase it on disk before that write.
export function takeTypedDraft(streamId: string) {
  outboxStore.takeDraft(streamId);
  displayDraft(streamId, '');
}
function displayDraft(streamId: string, text: string) {
  drafts.set(streamId, { text, revision: draftRevision(streamId) + 1 });
  for (const listener of listeners) listener();
}
// Claims span remounts. A second tap may add different words or another
// selection while the first write still owns the original words and files.
type Claim = { revision: number; assets: ProcessedAsset[]; done: Promise<void>; followed: boolean };
const leaving = new Map<string, Set<Claim>>();
export function draftLeaving(streamId: string) {
  const claims = leaving.get(streamId);
  return claims && Promise.all([...claims].map(c => c.done));
}
export function unclaimedDraft(streamId: string, revision: number, selected: ProcessedAsset[]) {
  const earlier = [...(leaving.get(streamId) ?? [])];
  const ownsWords = !earlier.some(c => c.revision === revision);
  const assets = selected.filter(asset => !earlier.some(c => c.assets.includes(asset)));
  return { ownsWords, assets };
}
export function submitSelection(streamId: string, revision: number, selected: ProcessedAsset[]) {
  const claims = leaving.get(streamId) ?? new Set<Claim>();
  const { ownsWords, assets } = unclaimedDraft(streamId, revision, selected);
  if (!assets.length && (!ownsWords || !draftText(streamId).trim())) return;
  let settle!: () => void;
  const done = new Promise<void>(resolve => { settle = resolve; });
  const claim = { revision, assets, done, followed:false };
  for (const prior of claims) prior.followed = true;
  claims.add(claim);
  leaving.set(streamId, claims);
  const release = () => {
    if (!claims.delete(claim)) return;
    if (!claims.size && leaving.get(streamId) === claims) leaving.delete(streamId);
    settle();
  };
  return { assets, ownsWords, release, followed: () => claim.followed };
}
export const assetLeaving = (streamId: string, asset: ProcessedAsset) =>
  [...(leaving.get(streamId) ?? [])].some(c => c.assets.includes(asset));
/** The words and photos go on in another composer. Those of a message on its way stay. */
export function moveDraft(from: string, to: string) {
  if (leaving.has(from)) return;
  moveStagedAttachments(from, to, false);
  const words = draftText(from);
  if (!words) return;
  setDraft(to, current => [current, words].filter(Boolean).join('\n'));
  setDraft(from, '');
}
/** A message that was not sent comes back behind what is written now. */
export function returnToDraft(streamId: string, words: string, images: ProcessedAsset[]) {
  if (images.length) setStagedAttachments(streamId, current => [...current, ...images]);
  if (words) setDraft(streamId, current => [current, words].filter(Boolean).join('\n'));
}
// An open reply label owns the words in its box. Text from elsewhere asks first.
const holders = new Map<string, () => boolean>();
export function holdDraft(streamId: string, release: () => boolean) {
  holders.set(streamId, release);
  return () => { if (holders.get(streamId) === release) holders.delete(streamId); };
}
/** False when the box belongs to an unfinished reply. Nothing may be written into it then. */
export const releaseDraft = (streamId: string) => holders.get(streamId)?.() ?? true;
export function restoreDraft(streamId: string, revision: number, text: string) {
  if (draftRevision(streamId) === revision) setDraft(streamId, text);
}
/** Saves the words beside the draft at the tap on Send. The outgoing record carries the revision. */
export const submitDraft = (streamId: string, text: string) => outboxStore.submitDraft(streamId, text);
/** The send ended. Words without an outgoing record come back through the store snapshot. */
export const settleDraft = (revision: string) => { outboxStore.settleSubmitted(revision); };
let returned: unknown;
let scope: string | null = null;
const hydrateDrafts = () => {
  const currentScope = outboxStore.scopeHash(), snapshot = outboxStore.snapshot();
  let changed = scope !== currentScope;
  if (changed) { drafts.clear(); leaving.clear(); resetStagedAttachments(true); scope = currentScope; }
  if (!snapshot.ready) { if (changed) for (const listener of listeners) listener(); return; }
  if (snapshot.draftReturns && snapshot.draftReturns !== returned) {
    returned = snapshot.draftReturns;
    for (const [streamId, text] of Object.entries(snapshot.draftReturns)) {
      drafts.set(streamId, { text, revision: draftRevision(streamId) + 1 });
      changed = true;
    }
  }
  for (const [streamId,text] of Object.entries(snapshot.drafts)) if (!drafts.has(streamId)) {
    drafts.set(streamId,{text,revision:0}); changed = true;
  }
  if (changed) for (const listener of listeners) listener();
};
outboxStore.subscribe(hydrateDrafts);
hydrateDrafts();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export function useComposerDraft(streamId?: string) {
  const [local, setLocal] = useState('');
  const snapshot = useCallback(() => streamId ? drafts.get(streamId)?.text ?? '' : local, [streamId, local]);
  const text = useSyncExternalStore(subscribe, snapshot, snapshot);
  const set = useCallback((value: string | ((current: string) => string)) => {
    if (streamId) setDraft(streamId, value);
    else setLocal(value);
  }, [streamId]);
  return [text, set] as const;
}
