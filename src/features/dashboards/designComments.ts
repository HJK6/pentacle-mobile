import type { PentacleQuestionBlob } from 'pentacle-chat-core';
import { sendPentacleAssetCommand } from '../../services/pentacleStream';

// A design review's comment store (docs/dashboard-gallery.md § Comments on a design review): the daemon's
// binding for one question and revision, read and written with the ordinary asset comment commands on the
// phone's operator connection. Ordinary RPCs: never written to the outbox, so Comment needs a live connection.

export const DESIGN_REVIEW_UPDATE = 'design_review.update';
export const WHOLE_DESIGN = { section_id: 'design', block_id: 'whole', excerpt: 'Whole design' } as const;

export type DesignAnchor = { v: 1; view_id: string; x: number; y: number };
export type DesignComment = {
  comment_id: string;
  section_id: string;
  block_id: string;
  excerpt: string;
  body: string;
  anchor: DesignAnchor | null;
  created_at?: string;
};
export type DesignScreen = { view_id: string; title: string; w: number; h: number; blob?: PentacleQuestionBlob };
// The review the phone shows. The binding is found by its reserved id alone, so a request names only the id.
export type DesignReviewRef = { assetId: string; questionId: string; revisionId: string; screens: DesignScreen[] };

export const designReviewAssetId = (questionId: string) => `design-review-${questionId}`;

const PIN = /^pin-([1-9][0-9]{0,2})$/;
export const pinNumber = (blockId: string) => { const match = PIN.exec(blockId); return match ? Number(match[1]) : null; };

const isObj = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const unit = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

function anchorOf(value: unknown): DesignAnchor | null {
  let raw = value;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return null; } }
  if (!isObj(raw) || raw.v !== 1 || typeof raw.view_id !== 'string' || !unit(raw.x) || !unit(raw.y)) return null;
  return { v: 1, view_id: raw.view_id, x: raw.x, y: raw.y };
}

export function commentOf(value: unknown): DesignComment | null {
  // A comment an agent resolved stays listed and counted, as the daemon counts it.
  if (!isObj(value)) return null;
  const { comment_id, section_id, block_id, excerpt, body } = value;
  if (typeof comment_id !== 'string' || typeof section_id !== 'string' || typeof block_id !== 'string' || typeof body !== 'string') return null;
  return { comment_id, section_id, block_id, excerpt: typeof excerpt === 'string' ? excerpt : '', body, anchor: anchorOf(value.anchor),
    ...(typeof value.created_at === 'string' ? { created_at: value.created_at } : {}) };
}

// Contract 9: the store is this review's only when the reply proves it, for this question and revision, open.
// Null means today's whole-design feedback only, as an older daemon gives.
export function readDesignReviewReply(reply: Record<string, unknown>, ref: DesignReviewRef): { open: boolean; comments: DesignComment[] } | null {
  const proof = reply.design_review;
  if (!isObj(proof) || proof.schema_version !== 1 || proof.question_id !== ref.questionId || proof.revision_id !== ref.revisionId
    || typeof proof.open !== 'boolean' || !Array.isArray(reply.comments)) return null;
  return { open: proof.open, comments: reply.comments.map(commentOf).filter((comment): comment is DesignComment => !!comment) };
}

const target = (ref: DesignReviewRef) => ({ asset_id: ref.assetId });

export async function listDesignComments(ref: DesignReviewRef) {
  return readDesignReviewReply(await sendPentacleAssetCommand({ type: 'asset.comments.list', ...target(ref) }), ref);
}

// Where a new comment goes: a new pin at a point, another comment on a pin, or the whole design.
export type DesignPlace = { kind: 'new'; anchor: DesignAnchor } | { kind: 'pin'; blockId: string } | { kind: 'whole' };

export function addDesignComment(ref: DesignReviewRef, place: DesignPlace, body: string, clientRef: string) {
  // The server fills the screen and the excerpt, and copies a pin's anchor to each comment added to it.
  const where = place.kind === 'whole' ? { section_id: WHOLE_DESIGN.section_id, block_id: WHOLE_DESIGN.block_id }
    : place.kind === 'pin' ? { block_id: place.blockId }
    : { block_id: 'new', anchor: { v: 1, view_id: place.anchor.view_id, x: place.anchor.x, y: place.anchor.y } };
  return sendPentacleAssetCommand({ type: 'asset.comment.add', ...target(ref), ...where, body: body.trim(), client_ref: clientRef });
}

export function editDesignComment(ref: DesignReviewRef, commentId: string, body: string) {
  return sendPentacleAssetCommand({ type: 'asset.comment.edit', ...target(ref), comment_id: commentId, body: body.trim() });
}

export function deleteDesignComment(ref: DesignReviewRef, commentId: string) {
  return sendPentacleAssetCommand({ type: 'asset.comment.delete', ...target(ref), comment_id: commentId });
}

// The update frame names the binding and its question and carries no content: the client re-reads.
export function isDesignReviewUpdate(message: Record<string, unknown>, ref: DesignReviewRef) {
  return message.type === DESIGN_REVIEW_UPDATE && message.asset_id === ref.assetId && message.question_id === ref.questionId;
}

// The stream's own messages for a request cut by a lost connection (as its voice upload retry reads them).
export function isTransportLoss(cause: unknown) {
  return cause instanceof Error && !(cause as { errorCode?: unknown }).errorCode
    && ['Pentacle stream disconnected', 'Pentacle stream is not connected'].includes(cause.message);
}

// The same words as on Web (renderer/next/design_comment_store.js there). Anything not named here is NOT_SAVED,
// which the panel shows with Try again.
export const NOT_SAVED = 'Not saved.';
export const GONE = 'No longer here.';
export const PIN_DELETED = 'Not saved. Pin deleted.';
export const REVIEW_CLOSED = 'Not saved. Review closed.';
export const COMMENTS_FAILED = 'Comments did not load.';
const refusals: Record<string, string> = {
  design_view_unknown: GONE,
  design_pin_gone: PIN_DELETED,
  design_pins_full: 'No more pins.',
  design_review_closed: REVIEW_CLOSED,
  design_review_operator_only: GONE,
  design_review_unavailable: GONE,
  asset_not_found: GONE,
  comment_not_found: GONE,
};

export function designCommentFailure(cause: unknown) {
  const code = (cause as { errorCode?: unknown })?.errorCode;
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(refusals, code) ? refusals[code] : NOT_SAVED;
}

// One group per pin, in number order, then the whole design. A pin whose screen this review cannot draw is
// unanchored and keeps its saved screen title.
export type DesignGroup = {
  key: string;
  kind: 'pin' | 'whole';
  number: number | null;
  viewId: string | null;
  title: string;
  anchor: DesignAnchor | null;
  anchored: boolean;
  comments: DesignComment[];
};

export function designGroups(comments: readonly DesignComment[], screens: readonly DesignScreen[]): DesignGroup[] {
  const pins = new Map<number, DesignComment[]>();
  const whole: DesignComment[] = [];
  for (const comment of comments) {
    const number = pinNumber(comment.block_id);
    if (number !== null) pins.set(number, [...pins.get(number) ?? [], comment]);
    else if (comment.section_id === WHOLE_DESIGN.section_id && comment.block_id === WHOLE_DESIGN.block_id) whole.push(comment);
  }
  const groups: DesignGroup[] = [...pins.entries()].sort(([a], [b]) => a - b).map(([number, items]) => {
    const anchor = items.find(item => item.anchor)?.anchor ?? null;
    const screen = anchor && anchor.view_id === items[0].section_id ? screens.find(item => item.view_id === anchor.view_id) : undefined;
    return { key: `pin-${number}`, kind: 'pin', number, viewId: screen ? screen.view_id : null, title: screen?.title ?? items[0].excerpt,
      anchor: screen ? anchor : null, anchored: !!screen, comments: items };
  });
  if (whole.length) groups.push({ key: 'whole', kind: 'whole', number: null, viewId: null, title: WHOLE_DESIGN.excerpt, anchor: null, anchored: true, comments: whole });
  return groups;
}

export const commentTotal = (groups: readonly DesignGroup[]) => groups.reduce((sum, group) => sum + group.comments.length, 0);

// The bar's status line in Comment mode: "4 pins · Whole design".
export function designStatusLine(groups: readonly DesignGroup[]) {
  const pins = groups.filter(group => group.kind === 'pin').length;
  return [pins ? `${pins} ${pins === 1 ? 'pin' : 'pins'}` : '', groups.some(group => group.kind === 'whole') ? 'Whole design' : ''].filter(Boolean).join(' · ');
}

// Send feedback's answer text: the daemon replaces the number with the count in the store.
export const commentCountText = (count: number) => `${count} ${count === 1 ? 'comment' : 'comments'}`;

// A tap on the recorded picture, in the picture's own unzoomed coordinates (zoom and pan do not change them),
// as the anchor's 0 to 1 point from the top left.
export function tapPoint(locationX: number, locationY: number, width: number, height: number) {
  if (!(width > 0 && height > 0) || !Number.isFinite(locationX) || !Number.isFinite(locationY)) return null;
  const clamp = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000;
  return { x: clamp(locationX / width), y: clamp(locationY / height) };
}

// The lower panel's three heights (the mock's phone layout): the selected group alone, taller once it has two
// or more comments, and every group when expanded.
export type PanelSize = 'collapsed' | 'tall' | 'expanded';
export function panelHeight(size: PanelSize, windowHeight: number, areaHeight: number) {
  const clamp = (value: number, low: number, high: number) => Math.round(Math.min(high, Math.max(low, value)));
  if (size === 'expanded') return Math.round(areaHeight * 0.65);
  return size === 'tall' ? clamp(windowHeight * 0.38, 270, 345) : clamp(windowHeight * 0.28, 200, 270);
}
