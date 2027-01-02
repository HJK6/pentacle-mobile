import { useEffect, useMemo, useRef, useState } from 'react';
import { uuid } from 'expo-modules-core';
import { subscribePentacleAssetFrames, usePentacleStreamSelector } from '../../services/pentacleStream';
import type { QuestionDeckEntry } from '../../components/questions/questionSelectors';
import { typedCardOf } from '../../components/questions/typed/typedAnswer';
import {
  addDesignComment, commentOf, commentTotal, deleteDesignComment, designCommentFailure, designGroups, designReviewAssetId, designStatusLine,
  editDesignComment, isDesignReviewUpdate, isTransportLoss, listDesignComments, pinNumber,
  COMMENTS_FAILED, GONE, NOT_SAVED, PIN_DELETED, REVIEW_CLOSED,
  type DesignAnchor, type DesignComment, type DesignGroup, type DesignPlace, type DesignReviewRef,
} from './designComments';
import type { DesignBarComments } from './DesignAnswerBar';
import type { DesignModeSwitchProps } from './DesignCommentMode';

// Comment mode's state for the one review Design shows (docs/dashboard-gallery.md § Comments on a design review).
// Everything is held under the review's key, so nothing from one review can show in another.

export type DesignMode = 'preview' | 'comment';
export type PictureState = 'pending' | 'shown' | 'failed';
// The selected group: a pin or the whole design by its key, or a new pin at a point not yet saved.
type Selection = { key: string } | { key: 'new'; anchor: DesignAnchor } | null;
// `ready` only with a current proof that the review is open; `synced`: read since the last reconnect.
type Store = { key: string; status: 'loading' | 'ready' | 'off'; comments: DesignComment[]; synced: boolean };
// An add sent but not answered for certain: its client_ref and the text it carried.
type SentAdd = { place: string; ref: string; body: string };

export function designReviewRef(entry: QuestionDeckEntry | null): DesignReviewRef | null {
  if (!entry || entry.action.kind !== 'durable') return null;
  const design = typedCardOf(entry.question)?.design;
  const questionId = entry.action.model.notification.question?.question_id || entry.questionId;
  if (!design || !questionId) return null;
  return { assetId: designReviewAssetId(questionId), questionId, revisionId: design.revision_id,
    screens: design.screens.map(({ view_id, title, w, h, blob }) => ({ view_id, title, w, h, blob })) };
}

// `pageView`: the screen the verified page shows; Comment opens on it. `legacyOpen`: the bar's text box is open,
// and Comment is not offered until it closes.
export function useDesignComments(entry: QuestionDeckEntry | null, enabled: boolean, pageView?: string, legacyOpen = false, reloadPage?: () => void) {
  const live = useMemo(() => designReviewRef(entry), [entry]);
  const key = live && enabled ? JSON.stringify([live.assetId, live.questionId, live.revisionId]) : '';
  // The ref as of this key; a new deck entry object for the same review keeps it.
  const refs = useRef<{ key: string; ref: DesignReviewRef } | null>(null);
  if (key && refs.current?.key !== key) refs.current = { key, ref: live! };
  const ref = key ? refs.current!.ref : null;
  const connected = usePentacleStreamSelector(state => state.connected);
  const active = useRef(key);
  active.current = key;
  const generation = useRef(0);
  const [store, setStore] = useState<Store>();
  const current = store?.key === key ? store : undefined;
  // Set by every write, from its start until a read after it settles the list: proven (the result is in it) or
  // refused (the store is gone). A read cut by the connection leaves it set, so no answer leaves meanwhile.
  const [reconciling, setReconciling] = useState(false);

  // The newest read; a save waits for it, so a read it superseded cannot release Send early.
  const latest = useRef<Promise<void> | null>(null);
  const readOnce = async () => {
    if (!key || !ref || active.current !== key) return;
    const epoch = ++generation.current;
    const mine = () => active.current === key && epoch === generation.current;
    const off: Store = { key, status: 'off', comments: [], synced: true };
    setStore(old => old?.key === key ? old : { key, status: 'loading', comments: [], synced: false });
    try {
      const read = await listDesignComments(ref);
      if (!mine()) return;
      // Every read must prove this question and revision open again; otherwise Comment's store is gone.
      setStore(read?.open ? { key, status: 'ready', comments: read.comments, synced: true } : off);
      setReconciling(false);
    } catch (cause) {
      if (!mine()) return;
      // A read cut by a lost connection is not a refusal: the loaded comments stay until the reconnect re-reads.
      if (isTransportLoss(cause)) setStore(old => old?.key === key ? { ...old, synced: false } : old);
      else {
        setStore(off); setReconciling(false);
        if (!(cause as { errorCode?: unknown })?.errorCode) setUnread(n => n + 1);
      }
    }
  };
  const refresh = () => {
    const read = readOnce();
    latest.current = read;
    return read;
  };

  // A read that got no answer, and no refusal, is tried again on its own.
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!unread || !key || !connected) return;
    const timer = setTimeout(() => { void refresh(); }, 3000);
    return () => clearTimeout(timer);
  }, [unread, key, connected]); // eslint-disable-line react-hooks/exhaustive-deps

  // Read on open and on every reconnect; the update frame from another client re-reads too.
  useEffect(() => {
    if (!key) return;
    if (!connected) { setStore(old => old?.key === key && old.synced ? { ...old, synced: false } : old); return; }
    void refresh();
    const unsubscribe = subscribePentacleAssetFrames(message => { if (ref && isDesignReviewUpdate(message, ref)) void refresh(); });
    return () => { ++generation.current; unsubscribe(); };
  }, [key, connected]); // eslint-disable-line react-hooks/exhaustive-deps

  // A screen whose recorded picture failed cannot be drawn: its pins are unanchored with their saved title.
  const [pictures, setPictures] = useState<Record<string, PictureState>>({});
  const setPicture = (viewId: string, state: PictureState) => setPictures(old => old[viewId] === state ? old : { ...old, [viewId]: state });
  const drawable = useMemo(() => (ref?.screens ?? []).filter(screen => pictures[screen.view_id] !== 'failed'), [ref, pictures]);
  const groups = useMemo(() => designGroups(current?.comments ?? [], drawable), [current?.comments, drawable]);
  const ready = !!ref && current?.status === 'ready';
  const available = ready && !legacyOpen;

  const [mode, setModeState] = useState<DesignMode>('preview');
  const [screenIndex, setScreenIndex] = useState(0);
  const [selection, setSelection] = useState<Selection>(null);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<DesignComment | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // Bumped to ask the composer to take focus again.
  const [focus, setFocus] = useState(0);
  const sent = useRef<SentAdd | null>(null);
  const busy = useRef(false);
  // The last Delete, until it went through.
  const undeleted = useRef<DesignComment | null>(null);

  // A typed draft or an edit holds every other action and returns focus to the field; a save in flight holds
  // everything until its result is in the list.
  const holds = !!draft.trim() || !!editing || saving;
  const blocked = () => {
    if (!holds) return false;
    setFocus(n => n + 1);
    return true;
  };
  // Comment lost its store under a draft or an edit: the text stays, with a line and Cancel, until resolved.
  const stranded = mode === 'comment' && !available && (!!draft.trim() || !!editing);
  const commenting = mode === 'comment' && (available || stranded);
  // Writes need the store, a live connection and a proof read since the last reconnect.
  const writable = available && connected && !!current?.synced;

  // A review answered on another device under a draft is gone from the deck: its screens stay while the text does.
  const screens = (ref ?? (stranded ? refs.current?.ref : null))?.screens ?? [];
  const screen = screens[Math.min(screenIndex, Math.max(0, screens.length - 1))];
  const selected: DesignGroup | null = selection && selection.key !== 'new' ? groups.find(group => group.key === selection.key) ?? null : null;
  const pending = selection?.key === 'new' ? (selection as { anchor: DesignAnchor }).anchor : null;
  const firstOn = (viewId: string | undefined) => groups.find(group => group.anchored && group.viewId === viewId)?.key;
  // A pin or comment deleted on another client under an open draft or edit: the draft stays, with Cancel, and
  // cannot be saved.
  const lastSelected = useRef<DesignGroup | null>(null);
  if (selected) lastSelected.current = selected;
  const editGone = !!editing && !(current?.comments ?? []).some(comment => comment.comment_id === editing.comment_id);
  const pinGone = !!selection && selection.key !== 'new' && selection.key !== 'whole' && !selected && (!!draft.trim() || !!editing);
  const orphan = pinGone && lastSelected.current?.key === selection!.key ? { ...lastSelected.current, comments: [] } : null;
  const gone = stranded ? live ? COMMENTS_FAILED : REVIEW_CLOSED : editGone ? GONE : pinGone ? PIN_DELETED : '';

  // A selected group that lost its last comment on another client is let go of.
  useEffect(() => {
    if (selection && selection.key !== 'new' && selection.key !== 'whole' && !selected && !editing && !draft.trim()) setSelection(null);
  }, [groups]); // eslint-disable-line react-hooks/exhaustive-deps
  // Without a draft to keep, Comment leaves with its store.
  useEffect(() => { if (mode === 'comment' && !commenting) setModeState('preview'); }, [mode, commenting]);

  // Comment opens on the screen the page shows now, also after Preview stepped through the set.
  const enter = () => {
    const at = screens.findIndex(item => item.view_id === pageView);
    if (at >= 0) setScreenIndex(at);
    setModeState('comment');
  };
  const setMode = (next: DesignMode) => {
    if (next === mode || (next === 'preview' && blocked())) return;
    if (next === 'comment') enter();
    else setModeState(next);
  };
  const choose = (next: Selection) => { setSelection(next); setExpanded(false); setDraft(''); setEditing(null); setError(''); sent.current = null; };
  const select = (group: DesignGroup) => {
    if (blocked()) return;
    if (group.anchored && group.viewId) setScreenIndex(Math.max(0, screens.findIndex(item => item.view_id === group.viewId)));
    choose({ key: group.key });
  };
  // A pin goes only on a recorded picture that is drawn.
  const place = (point: { x: number; y: number }) => {
    if (blocked() || !writable || !screen || pictures[screen.view_id] !== 'shown') return;
    choose({ key: 'new', anchor: { v: 1, view_id: screen.view_id, x: point.x, y: point.y } });
    setFocus(n => n + 1);
  };
  const wholeDesign = () => {
    if (blocked() || !available) return;
    if (mode !== 'comment') enter();
    choose({ key: 'whole' });
    if (!groups.some(group => group.kind === 'whole')) setFocus(n => n + 1);
  };
  const step = (direction: 1 | -1) => {
    if (blocked() || screens.length < 2) return;
    const next = (screenIndex + direction + screens.length) % screens.length;
    setScreenIndex(next);
    const first = firstOn(screens[next].view_id);
    choose(first ? { key: first } : null);
  };
  const toggleAll = () => { if (!blocked()) setExpanded(open => !open); };
  const startEdit = (comment: DesignComment) => {
    if (blocked() || !writable) return;
    setEditing(comment); setDraft(comment.body); setExpanded(false); setError(''); setFocus(n => n + 1); sent.current = null;
  };
  const cancel = () => {
    if (saving) return;
    setEditing(null); setDraft(''); setError(''); sent.current = null;
    if (!selected) { const first = firstOn(screen?.view_id); setSelection(first ? { key: first } : null); }
  };
  const write = async (operation: (ref: DesignReviewRef) => Promise<unknown>) => {
    if (!ref || !writable || busy.current) return { ok: false as const };
    const mine = key;
    busy.current = true;
    setSaving(true);
    setReconciling(true);
    setError('');
    try {
      await operation(ref);
      return { ok: active.current === mine };
    } catch (cause) {
      if (active.current === mine) setError(designCommentFailure(cause));
      return { ok: false as const, cause };
    } finally {
      // Whatever the reply, the list is read again; Send, Approve and the editor wait until the result is in.
      if (active.current === mine) {
        setReconciling(true);
        let read = refresh();
        await read;
        while (latest.current !== read) { read = latest.current!; await read; }
      }
      busy.current = false;
      if (active.current === mine) setSaving(false);
    }
  };
  const save = async () => {
    const body = draft.trim();
    if (!body || !ref || gone) return;
    if (editing) {
      const comment = editing;
      if ((await write(row => editDesignComment(row, comment.comment_id, body))).ok) { setEditing(null); setDraft(''); }
      return;
    }
    const where: DesignPlace | null = pending ? { kind: 'new', anchor: pending }
      : selection?.key === 'whole' ? { kind: 'whole' }
      : selected?.kind === 'pin' && selected.anchored ? { kind: 'pin', blockId: selected.key } : null;
    if (!where) return;
    const placeKey = JSON.stringify(where);
    // An earlier add of other text may have been stored with its reply lost: settle that one first, with its
    // own client_ref and text, and keep the new text for its own save. A retry of the same text dedups.
    const earlier = sent.current?.place === placeKey ? sent.current : null;
    const add = earlier ?? { place: placeKey, ref: uuid.v4(), body };
    sent.current = add;
    let saved: Record<string, unknown> | undefined;
    const result = await write(async row => { saved = await addDesignComment(row, where, add.body, add.ref); });
    if (!result.ok) {
      // A refusal with a code stored nothing: the next save is a new add. Anything else may have been stored.
      if ((result.cause as { errorCode?: unknown } | undefined)?.errorCode) sent.current = null;
      return;
    }
    sent.current = null;
    const blockId = (saved?.comment as { block_id?: unknown } | undefined)?.block_id;
    if (where.kind === 'new' && typeof blockId === 'string' && pinNumber(blockId) !== null) {
      // A replayed pin another client deleted is not in the newest list: text still in the field stays with
      // that pin's line and Cancel, as under any deleted pin, instead of being held out of sight.
      const stored = commentOf(saved?.comment);
      if (stored) lastSelected.current = designGroups([stored], drawable)[0] ?? lastSelected.current;
      setSelection({ key: blockId });
    }
    if (add.body === body) setDraft('');
    else setError(NOT_SAVED);
  };
  const remove = async (comment: DesignComment) => {
    if (blocked()) return;
    undeleted.current = comment;
    if ((await write(row => deleteDesignComment(row, comment.comment_id))).ok) { undeleted.current = null; setEditing(null); }
  };
  // Try again beside a line it can help: the same save, the same Delete, or the comments read once more.
  const retry = stranded && ref ? () => { void refresh(); }
    : stranded && live && reloadPage ? reloadPage
    : error !== NOT_SAVED || gone ? undefined
    : draft.trim() ? () => { void save(); }
    : undeleted.current ? () => { void remove(undeleted.current!); } : undefined;

  const total = commentTotal(groups);
  return {
    ref, available, commenting, stranded, mode, setMode, connected, writable, holds, refocus: () => { blocked(); },
    // Every answer waits while a comment is being written, saved or settled.
    held: holds || reconciling,
    pictures, setPicture, orphan, gone, groups, total, status: designStatusLine(groups), screens, screen, screenIndex, step,
    selection, selected, pending, select, place, wholeDesign, expanded, toggleAll,
    draft, setDraft, editing, startEdit, cancel, save, remove, retry, saving, error, focus,
  };
}

export type DesignComments = ReturnType<typeof useDesignComments>;

// Design's wiring: the route's open review, its comments while the answer bar shows, the header's switch and
// what the bar needs. The switch leaves the header when the mode is no longer offered or Design unmounts.
export function useDesignCommentMode(entry: QuestionDeckEntry | null, enabled: boolean, pageView: string | undefined,
  showSwitch: (props: DesignModeSwitchProps | null) => void, legacyOpen = false, reloadPage?: () => void) {
  const comments = useDesignComments(entry, enabled, pageView, legacyOpen, reloadPage);
  const change = useRef(comments.setMode);
  change.current = comments.setMode;
  const offered = comments.available || comments.stranded;
  useEffect(() => {
    showSwitch(offered ? { mode: comments.mode, onChange: next => change.current(next) } : null);
  }, [offered, comments.mode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => showSwitch(null), []); // eslint-disable-line react-hooks/exhaustive-deps
  const bar: DesignBarComments | undefined = comments.available ? {
    total: comments.total,
    status: comments.commenting && comments.total ? comments.status : null,
    // In Preview, Give feedback opens today's text box, which keeps Comment away until it closes.
    giveFeedback: comments.commenting ? comments.wholeDesign : undefined,
  } : undefined;
  return { comments, bar, held: comments.held, hidden: comments.commenting && (!!comments.draft.trim() || !!comments.editing) };
}
