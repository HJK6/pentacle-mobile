import { compareTimelineKeys, timelineEntryKey, type ThreadTimelineEntry } from './threadLedger';
import { validRevision, verifiedPlan } from './questionPlan';

export type ReviewLink = { questionId: string; revisionId: string; projectId: string; happenedAt: string; title?: string };
export type CatalogRevision = { projectId: string; revisionId: string; title?: string };
export type RetainedReview = { title: string; screens: { id: string; title: string; uri: string; aspect: number }[] };
export type ThreadQuestionBinding = { threadId: string; questionId: string; notificationId: string; design?: string; viewId?: string; planRevision?: string };
export type OpenThreadQuestion = ThreadQuestionBinding & { title: string };


// Selection may change within a revision. The current handler is resolved by prompt.answer.
export const sameThreadQuestion = (a: ThreadQuestionBinding, b: ThreadQuestionBinding) =>
  a.threadId === b.threadId && a.questionId === b.questionId && a.notificationId === b.notificationId
    && a.planRevision === b.planRevision && a.design === b.design;
const invalidations = new Set<(link: ThreadQuestionBinding, denied: boolean) => void>();
export function subscribeThreadReviewInvalidation(fn: (link: ThreadQuestionBinding, denied: boolean) => void) {
  invalidations.add(fn);
  return () => { invalidations.delete(fn); };
}
export function invalidateThreadReview(link: ThreadQuestionBinding, denied: boolean) {
  for (const fn of invalidations) fn(link, denied);
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const identity = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const designId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(value);
const revisionId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

// The list is operator-wide. Only a fresh status establishes current membership.
export function designManifest(value: unknown) {
  if (!object(value) || !designId(value.project_id) || !designId(value.design_id) || !revisionId(value.revision_id)
    || !Array.isArray(value.screens) || !value.screens.length || !value.screens.every(row => object(row) && designId(row.view_id))) return null;
  const ids = value.screens.map(row => row.view_id);
  return new Set(ids).size === ids.length ? JSON.stringify([value.project_id, value.design_id, value.revision_id, ids]) : null;
}

export function decodeOpenThreadQuestions(value: unknown, requestId: string, threadId: string): OpenThreadQuestion[] | null {
  if (!object(value) || value.type !== 'prompt.list.ok' || value.ok !== true || value.request_id !== requestId || !Array.isArray(value.questions)) return null;
  const rows = value.questions.filter(object);
  const counts = new Map<unknown, number>();
  for (const row of rows) counts.set(row.question_id, (counts.get(row.question_id) ?? 0) + 1);
  return rows.flatMap(row => {
    const id = row.question_id, envelope = row.envelope;
    if (!identity(id) || counts.get(id) !== 1 || row.state !== 'open'
      || !identity(row.notification_id) || !object(envelope) || envelope.question_id !== id || !identity(envelope.title)) return [];
    const card = object(envelope.card) ? envelope.card : undefined;
    const design = card?.design === undefined ? undefined : designManifest(card.design);
    if (design === null || card?.subkind === 'secret') return [];
    const link = {threadId, questionId: id, notificationId: row.notification_id, title: envelope.title, design};
    if (!card || !Object.hasOwn(card, 'plan')) return [link];
    if (card.kind !== 'decision' || card.v !== 1 || design || !object(card.plan)
      || Object.keys(card.plan).length !== 1 || !validRevision(card.plan.revision)) return [];
    return [{ ...link, planRevision: card.plan.revision }];
  });
}

// `listed` asks only whether the question is this thread's. An answer also needs the plan's own words,
// which its card reads again, with Retry and Later while it cannot.
export function matchesThreadQuestion(value: unknown, requestId: string, link: ThreadQuestionBinding, listed = false) {
  if (!object(value) || value.type !== 'prompt.status.ok' || value.request_id !== requestId || value.ok !== true || !object(value.question)) return false;
  const q = value.question;
  if (q.state !== 'open' || q.current_thread_id !== link.threadId || q.question_id !== link.questionId
    || q.notification_id !== link.notificationId || !object(q.envelope) || q.envelope.question_id !== link.questionId) return false;
  const card = object(q.envelope.card) ? q.envelope.card : undefined;
  if (card?.subkind === 'secret') return false;
  if (link.planRevision !== undefined || card?.plan !== undefined) {
    return !!link.planRevision && !link.design && !link.viewId
      && (listed ? card?.kind === 'decision' : verifiedPlan(value, requestId, { ...link, planRevision: link.planRevision }) !== null);
  }
  if (card?.design === undefined) return link.design === undefined && link.viewId === undefined;
  return designManifest(card.design) === link.design && (!link.viewId || object(card.design)
    && Array.isArray(card.design.screens) && card.design.screens.some(screen => object(screen) && screen.view_id === link.viewId));
}

export function catalogRevisions(value: unknown): CatalogRevision[] {
  if (!object(value) || value.schema !== 'design-catalog.v1' || !Array.isArray(value.projects)) return [];
  const result: CatalogRevision[] = [];
  for (const project of value.projects) {
    if (!object(project) || !designId(project.id) || project.sync !== 'verified' || !Array.isArray(project.revisions)
      || value.projects.filter(other => object(other) && other.id === project.id).length !== 1) continue;
    for (const revision of project.revisions) {
      if (object(revision) && revisionId(revision.revision_id) && revision.complete === true
        && project.revisions.filter(other => object(other) && other.revision_id === revision.revision_id).length === 1) {
        result.push({ projectId: project.id, revisionId: revision.revision_id, ...(identity(project.title) ? { title: project.title } : {}) });
      }
    }
  }
  return result;
}

export function approvedReviews(entries: readonly ThreadTimelineEntry[], catalog: readonly CatalogRevision[]): ReviewLink[] {
  const reviews = entries.filter(row => !row.source_missing && row.subject_kind === 'question' && row.entry_kind === 'question' && row.subject_stream === ''
    && object(row.milestone) && row.milestone.kind === 'design_review' && row.milestone.question_id === row.subject_id && row.pointer.question_id === row.subject_id && revisionId(row.milestone.revision_id));
  return entries.filter(row => !row.source_missing && row.subject_kind === 'answer' && row.entry_kind === 'answer' && row.subject_stream === '')
    .sort((a, b) => compareTimelineKeys(timelineEntryKey(a), timelineEntryKey(b))).flatMap(row => {
      const result = row.milestone;
      if (!object(result) || result.kind !== 'design_result' || result.outcome !== 'approved'
        || result.question_id !== row.subject_id || row.pointer.question_id !== row.subject_id || !revisionId(result.revision_id)) return [];
      const pairs = reviews.filter(review => review.subject_id === result.question_id &&
        object(review.milestone) && review.milestone.revision_id === result.revision_id);
      const projects = catalog.filter(project => project.revisionId === result.revision_id);
      if (pairs.length !== 1 || projects.length !== 1) return [];
      const title = projects[0].title ?? pairs[0].opening_words;
      return [{ questionId: row.subject_id, revisionId: result.revision_id, projectId: projects[0].projectId, happenedAt: row.happened_at,
        ...(title ? { title } : {}) }];
    });
}

export function decodeReviewCard(value: unknown, requestId: string, threadId: string, link: ReviewLink) {
  if (!object(value) || value.type !== 'prompt.status.ok' || value.request_id !== requestId || value.ok !== true || !object(value.question)) return null;
  const question = value.question;
  if (question.question_id !== link.questionId || question.current_thread_id !== threadId || !object(question.envelope)
    || question.envelope.question_id !== link.questionId || !object(question.envelope.card) || question.envelope.card.kind !== 'review'
    || question.envelope.card.subkind === 'report' || !object(question.envelope.card.design)) return null;
  const card = question.envelope.card.design;
  if (card.project_id !== link.projectId || card.revision_id !== link.revisionId || !designId(card.design_id) || !Array.isArray(card.screens)
    || !card.screens.length || card.screens.length > 12 || !card.screens.every(screen => object(screen) && designId(screen.view_id))
    || new Set(card.screens.map(screen => screen.view_id)).size !== card.screens.length) return null;
  return { designId: card.design_id, viewIds: card.screens.map(screen => screen.view_id as string) };
}

export function retainedReview(value: unknown, origin: string, link: ReviewLink, card: { designId: string; viewIds: string[] }): RetainedReview | null {
  if (!designId(link.projectId) || !revisionId(link.revisionId) || !designId(card.designId)
    || !card.viewIds.length || card.viewIds.length > 12 || !card.viewIds.every(designId) || new Set(card.viewIds).size !== card.viewIds.length
    || !object(value) || value.project_id !== link.projectId || value.revision_id !== link.revisionId || value.complete !== true
    || !Array.isArray(value.designs) || !Array.isArray(value.views)) return null;
  const boards = value.designs.filter(board => object(board) && board.id === card.designId);
  if (boards.length !== 1 || !Array.isArray(boards[0].nodes)) return null;
  const board = boards[0];
  const screens: RetainedReview['screens'] = [];
  for (const id of card.viewIds) {
    const nodes = board.nodes.filter((node: unknown) => object(node) && node.type === 'screen' && node.view === id);
    const views = value.views.filter(view => object(view) && view.id === id);
    if (nodes.length !== 1 || views.length !== 1) return null;
    const view = views[0];
    if (!object(view.viewport) || typeof view.viewport.width !== 'number' || typeof view.viewport.height !== 'number'
      || !Number.isFinite(view.viewport.width) || !Number.isFinite(view.viewport.height) || view.viewport.width <= 0 || view.viewport.height <= 0
      || !Array.isArray(view.screenshots) || !view.screenshots.some((shot: unknown) => object(shot) && typeof shot.path === 'string'
        && shot.path.endsWith('.png') && revisionId(shot.sha256))) return null;
    screens.push({ id, title: identity(view.title) ? view.title : id,
      uri: `${origin}/design-media/${link.projectId}/${link.revisionId}/design-preview/${card.designId}/${id}`,
      aspect: view.viewport.width / view.viewport.height });
  }
  return { title: identity(board.title) ? board.title : card.designId, screens };
}

export type MilestoneEvent = { id: string; happenedAt: string; label: string; text: string; questionId?: string; reviewQuestionId?: string; reviewRevisionId?: string };
const registryLabels: Record<string, string> = {
  opened: 'Thread opened', renamed: 'Title changed', parked: 'Thread parked', deferred: 'Thread deferred',
  reopened: 'Thread reopened', finished: 'Thread finished', retired: 'Thread retired', filed: 'Filing changed',
  merged: 'Thread merged', merge_undo_open: 'Thread reopened', merge_undo_finished: 'Thread finished',
  lead_set: 'Lead changed', lead_cleared: 'Lead removed',
};

export function milestoneEvents(entries: readonly ThreadTimelineEntry[], threadId: string | undefined): MilestoneEvent[] {
  const events: MilestoneEvent[] = [];
  for (const row of entries) {
    if (row.source_missing) continue;
    const id = JSON.stringify(timelineEntryKey(row));
    const milestone = object(row.milestone) ? row.milestone : null;
    let label: string | undefined;
    let questionId: string | undefined;
    let reviewQuestionId: string | undefined;
    let reviewRevisionId: string | undefined;
    if (row.subject_kind === 'thread_event' && row.entry_kind === 'thread_event' && row.pointer.thread_id === threadId) label = registryLabels[row.detail];
    else if (row.subject_kind === 'question' && row.entry_kind === 'question' && row.subject_stream === '') {
      label = milestone?.kind === 'design_review' ? 'Design review' : 'Question';
      if (row.pointer.question_id === row.subject_id) questionId = row.subject_id;
    }
    else if (row.subject_kind === 'answer' && row.entry_kind === 'answer' && row.subject_stream === '') {
      const accepted = milestone?.kind === 'design_result' && milestone.outcome === 'approved'
        && milestone.question_id === row.subject_id && row.pointer.question_id === row.subject_id && revisionId(milestone.revision_id);
      label = accepted ? 'Design accepted' : milestone?.kind === 'design_result' ? 'Design response' : 'Answer';
      if (accepted) { reviewQuestionId = row.subject_id; reviewRevisionId = milestone.revision_id as string; }
    }
    if (label) events.push({ id, happenedAt: row.happened_at, label, text: row.full_text === true && typeof row.text === 'string' ? row.text : row.opening_words, questionId, reviewQuestionId, reviewRevisionId });
  }
  return events;
}
