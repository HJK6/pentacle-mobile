import { moveStagedAttachments, resetStagedAttachments, setStagedAttachments } from './composerAttachments';
import type { ProcessedAsset } from './imageCapture';
import { outboxStore } from './outboxStore';
import { useCallback, useState, useSyncExternalStore } from 'react';

// Durable scoped drafts. Revisions protect a newer edit/send (even an empty
// draft) from a late failed send restoring older text.
const drafts = new Map<string, { text: string; revision: number }>();
const listeners = new Set<() => void>();
export const draftRevision = (streamId: string) => drafts.get(streamId)?.revision ?? 0;
export const draftText = (streamId: string) => drafts.get(streamId)?.text ?? '';
export function setDraft(streamId: string, value: string | ((text: string) => string)) {
  const text = typeof value === 'function' ? value(drafts.get(streamId)?.text ?? '') : value;
  drafts.set(streamId, { text, revision: draftRevision(streamId) + 1 });
  if (outboxStore.scopeHash()) void outboxStore.setDraft(streamId,text).catch(() => undefined);
  for (const listener of listeners) listener();
}
// The words of a message on its way are no draft: an accepted one clears them, a refused one leaves them.
const leaving = new Map<string, Promise<void>>();
/** Settles once the message that is leaving this composer has gone or was refused. */
export const draftLeaving = (streamId: string) => leaving.get(streamId);
export function markDraftLeaving(streamId: string) {
  let settle!: () => void;
  const mine = new Promise<void>(resolve => { settle = resolve; });
  leaving.set(streamId, mine);
  return () => { if (leaving.get(streamId) === mine) leaving.delete(streamId); settle(); };
}
/** The words and photos go on in another composer. Those of a message on its way stay. */
export function moveDraft(from: string, to: string) {
  if (leaving.has(from)) return;
  moveStagedAttachments(from, to, false);
  const words = draftText(from);
  if (!words) return;
  setDraft(to, current => [current, words].filter(Boolean).join('\n'));
  setDraft(from, '');
}
/** A message that was not sent comes back behind what is written now. Settles once its words are saved. */
export async function returnToDraft(streamId: string, words: string, images: ProcessedAsset[]) {
  if (images.length) setStagedAttachments(streamId, current => [...current, ...images]);
  if (!words) return;
  setDraft(streamId, current => [current, words].filter(Boolean).join('\n'));
  await outboxStore.setDraft(streamId, draftText(streamId));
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
  if (changed) { drafts.clear(); resetStagedAttachments(true); scope = currentScope; }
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
