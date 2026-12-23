import type { PentacleQuestionBlob } from 'pentacle-chat-core';
import type { QuestionDeckEntry } from '../../components/questions/questionSelectors';
import { typedCardOf } from '../../components/questions/typed/typedAnswer';
import { designDashboardHref } from './designEmbed';

// One tile of the In review row on the iPhone Dashboards tab: an open design review question.
export type ReviewTile = {
  key: string;
  notificationId: string;
  itemIndex: number;
  title: string;
  projectId: string;
  boardId: string;
  revisionId: string;
  // The review's screens in the card's order: Design opens them as the set.
  viewIds: string[];
  createdAt: string;
  count: number;
  // The first screen, or the first three when that screen is taller than wide.
  pictures: { blob: PentacleQuestionBlob; title: string; aspect: number }[];
  phone: boolean;
};

const createdAt = (entry: QuestionDeckEntry) =>
  entry.action.kind === 'durable' ? entry.action.model.notification.created_at : '';

// Open design reviews from the question deck, newest first by their notification's time, ties in deck order.
// A review without a durable notification cannot be opened on its own page and is not listed.
export function reviewTilesFromDeck(deck: readonly QuestionDeckEntry[]): ReviewTile[] {
  const tiles: (ReviewTile & { at: number; order: number })[] = [];
  deck.forEach((entry, order) => {
    if (entry.action.kind !== 'durable') return;
    const card = typedCardOf(entry.question);
    const screens = card?.kind === 'review' ? card.design?.screens : undefined;
    if (!screens?.length) return;
    const first = screens[0];
    const phone = first.h > first.w;
    const at = Date.parse(createdAt(entry));
    tiles.push({
      key: entry.key,
      notificationId: entry.action.id,
      itemIndex: entry.itemIndex,
      title: entry.question.header || entry.question.prompt,
      projectId: card!.design!.project_id,
      boardId: card!.design!.design_id,
      revisionId: card!.design!.revision_id,
      viewIds: screens.map((screen) => screen.view_id),
      createdAt: createdAt(entry),
      count: screens.length,
      pictures: screens.slice(0, phone ? 3 : 1).map((screen) => ({ blob: screen.blob, title: screen.title, aspect: screen.w / screen.h })),
      phone,
      at: Number.isFinite(at) ? at : 0,
      order,
    });
  });
  return tiles
    .sort((left, right) => right.at - left.at || left.order - right.order)
    .map(({ at: _at, order: _order, ...tile }) => tile);
}

// Design opened on the review's screens as a set, no screen current, with the review's answer bar.
export function reviewDesignHref(tile: Pick<ReviewTile, 'key' | 'projectId' | 'boardId' | 'revisionId' | 'viewIds'>) {
  return designDashboardHref({ project_id: tile.projectId, design_id: tile.boardId, revision_id: tile.revisionId, view_ids: tile.viewIds }, tile.key);
}

// The Questions screen opened on that review's own page.
export function reviewQuestionHref(tile: Pick<ReviewTile, 'notificationId' | 'itemIndex'>) {
  return { pathname: '/pentacle/questions', params: { notificationId: tile.notificationId, item: String(tile.itemIndex) } } as const;
}

// "20M AGO", "2H AGO", "3D AGO".
export function ageLabel(at: string | number | null | undefined, now = Date.now()): string {
  const time = typeof at === 'number' ? at : at ? Date.parse(at) : NaN;
  if (!Number.isFinite(time)) return '';
  const minutes = Math.max(0, Math.floor((now - time) / 60_000));
  if (minutes < 1) return 'JUST NOW';
  if (minutes < 60) return `${minutes}M AGO`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}H AGO`;
  return `${Math.floor(minutes / (24 * 60))}D AGO`;
}
