import { useCallback, useEffect, useRef, useState } from 'react';
import { uuid } from 'expo-modules-core';
import {
  readCardReport, submitReview, writeReview, type Publication, type Review, type ReviewWrite, type Submission,
} from '../../../services/reportV2';
import { subscribePentacleAssetFrames, usePentacleStreamSelector } from '../../../services/pentacleStream';
import {
  addReportComment, deleteReportComment, listReportComments, reportBlockText,
  type AssetComment, type PentacleReport, type ReportBlock,
} from '../../../services/pentacleAssets';
import type { ReportReference } from '../../../services/typedQuestionCard';

const refusals: Record<string, string> = {
  asset_invalid: 'The report or request is invalid.',
  asset_body_too_large: 'This report is too large.',
  report_projection_too_large: 'This report is too large for the older viewer.',
  report_schema_off: 'Publishing this report format is disabled.',
  report_schema_downgrade: 'This report cannot return to an older format.',
  report_producer_immutable: 'This report cannot be replaced.',
  report_changed_unmarked: 'The author must mark the changed sections.',
  asset_not_found: 'This report is no longer available.',
  asset_unauthorized: 'You do not have access to this report.',
  asset_spec_ambiguous: 'More than one report matches this request.',
  report_version_1: 'This report uses the older review controls.',
  review_operator_only: 'Only the operator can review this report.',
  report_needs_new_client: 'Update the app to review this report.',
  report_stale: 'This report has a newer version.',
  report_card_missing: 'This card is no longer open.',
  comment_anchor_invalid: 'This part of the report is no longer available.',
  comment_parent_invalid: 'This comment cannot take a reply or be resolved.',
  comment_id_taken: 'A comment with this ID already exists.',
  comment_not_found: 'This comment is no longer available.',
  comment_not_yours: 'You can only change your own comments.',
  comment_sent: 'This comment has already been sent.',
  accept_sent: 'This acceptance has already been sent.',
  comment_unsent: 'Send this comment before resolving it.',
  report_nothing_unsent: 'Accept a section or add a comment before submitting.',
  submit_id_conflict: 'This submission belongs to another review.',
  report_unsent_pending: 'This review still has changes to send.',
  report_card_open: 'Close the review before deleting the report.',
};

function reviewFailure(cause: unknown) {
  const code = (cause as { errorCode?: string })?.errorCode ?? (cause instanceof Error ? cause.message : '');
  console.warn('Report review write failed', /^[a-z0-9_]+$/.test(code) ? code : 'unknown');
  return new Error(Object.prototype.hasOwnProperty.call(refusals, code)
    ? refusals[code] : 'The review could not be saved. Try again.');
}

type Snapshot = { key: string; legacy?: boolean; report?: PentacleReport; v2?: Publication; comments: AssetComment[]; loading: boolean; error?: string };
export type ReportPart = { sectionId: string; block: ReportBlock };
export type ReportDecision = 'accept' | 'reject' | 'feedback';
export type ReportReview = NonNullable<ReturnType<typeof useReportReview>>;

// A different batch staged on another client is a new operation, even if the
// previous Submit response was lost and the counts happen to be the same.
function sameSubmitBatch(original: Review, current: Review) {
  const entries = (review: Review) => review.comments.flatMap(comment => [comment, ...comment.replies]);
  const drafts = (review: Review) => [
    review.accepts.filter(accept => !accept.sent).map(accept => accept.section_id).sort(),
    entries(review).filter(entry => entry.sent_revision === null).map(entry => [entry.comment_id, entry.text]).sort(),
  ];
  if (JSON.stringify(drafts(original)) === JSON.stringify(drafts(current))) return true;

  // After a lost final response, refreshed drafts can be empty because the
  // same batch was saved. Replay its ID to retrieve the authoritative receipt.
  if (original.left || current.left || current.unsent.accepts || current.unsent.entries) return false;
  const accepted = new Set(current.accepts.filter(accept => accept.sent).map(accept => accept.section_id));
  const submitted = new Map(entries(current).filter(entry => entry.sent_revision === current.revision)
    .map(entry => [entry.comment_id, entry.text]));
  return original.accepts.every(accept => accept.sent || accepted.has(accept.section_id))
    && entries(original).every(entry => entry.sent_revision !== null || submitted.get(entry.comment_id) === entry.text);
}

// Both surfaces share one verified publication. An asset.update is also the notification
// for a comment added, resolved or removed on another client, even at the same revision.
export function useReportReview(questionKey: string | undefined, ref: ReportReference | undefined,
  connected: boolean, enabled: boolean, questionId?: string | null) {
  const key = ref && questionKey && enabled ? JSON.stringify([questionKey, ref.stream_id, ref.asset_id, ref.revision]) : '';
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [viewer, setViewer] = useState<{ key: string; reject: boolean }>();
  const [writing, setWriting] = useState(false);
  const [sent, setSent] = useState<Submission>();
  const [failure, setFailure] = useState('');
  const pending = useRef<{ key: string; id: string; review: Review } | null>(null);
  const busy = useRef('');
  const generation = useRef(0);
  const active = useRef(key);
  active.current = key;
  const owner = ref?.stream_id;
  const sessions = usePentacleStreamSelector(state => snapshot?.v2 ? state.sessions : undefined);
  const authorName = (id: string) => sessions?.find(session => session.stream_id === id)?.display_name?.trim() || id;
  const id = ref?.asset_id;
  const revision = ref?.revision;
  const refresh = useCallback(async () => {
    if (!key || !owner || !id || !revision || active.current !== key) return;
    const epoch = ++generation.current;
    const current = () => active.current === key && epoch === generation.current;
    const empty = { key, comments: [], loading: false };
    const failed = (error: string) => setSnapshot(old => ({
      ...(old?.key === key && old.v2 ? old : empty), legacy: old?.key === key && old.legacy, loading: false, error,
    }));
    if (!connected) {
      failed('Reconnect to review this report.');
      return;
    }
    setSnapshot(old => ({ ...(old?.key === key ? old : empty), loading: true, error: undefined }));
    let error = 'Could not load the report.';
    try {
      const target = { stream_id: owner, asset_id: id, title: '', content_type: 'report' };
      const { report, v2 } = await readCardReport({ ...target, revision });
      if (!current()) return;
      if (v2) {
        setSnapshot({ ...empty, report, v2 });
        return;
      }
      error = 'Could not load the report comments.';
      setSnapshot(old => old?.key === key ? { ...old, legacy: true } : old);
      const comments = await listReportComments(owner, target, revision);
      if (current()) setSnapshot({ key, legacy: true, report, comments: comments.filter(c => !c.resolved), loading: false });
    } catch (cause) {
      if (cause instanceof Error && (cause.message === 'Could not load the report review.'
        || cause.message === 'This report is no longer current.')) error = cause.message;
      if (current()) failed(error);
    }
  }, [key, owner, id, revision, connected]);

  useEffect(() => {
    if (!key) return;
    void refresh();
    const unsubscribe = subscribePentacleAssetFrames(message => {
      if (message.type !== 'asset.update' && message.type !== 'asset.removed') return;
      const row = (message.asset ?? message) as Partial<PentacleReport>;
      const session = message.session_key as { stream_id?: string } | undefined;
      if ((row.stream_id ?? message.stream_id ?? session?.stream_id) === owner && row.asset_id === id) void refresh();
    });
    return () => { ++generation.current; unsubscribe(); };
  }, [key, refresh, owner, id]);
  useEffect(() => { setViewer(undefined); setWriting(false); setSent(undefined); setFailure(''); }, [key]);

  if (!ref) return null;
  const state = snapshot?.key === key ? snapshot : undefined;
  const report = state?.report;
  const v2 = state?.v2;
  const stale = !!v2 && v2.review.revision !== ref.revision;
  const final = !!sent && sent.outcome !== 'partial' && sent.delivery_status !== 'pending';
  const ready = !stale && !final && !!report && connected && !state?.loading && !state?.error && !writing;
  const comments = state?.comments ?? [];
  const change = async (operation: (report: PentacleReport) => Promise<unknown>) => {
    if (!ready || !report || busy.current === key || active.current !== key) throw new Error('Wait for the report to load.');
    busy.current = key;
    setFailure('');
    setWriting(true);
    try {
      await operation(report);
      if (!v2) await refresh();
    } catch (cause) {
      throw v2 ? reviewFailure(cause) : cause;
    } finally {
      // Reconcile a version 2 refusal (including report_stale) or a lost acknowledgement too.
      if (v2 && active.current === key) await refresh();
      if (busy.current === key) busy.current = '';
      if (active.current === key) setWriting(false);
    }
  };
  const write = (changes: ReviewWrite[]) => change(async () => {
    if (!v2) throw new Error('Review unavailable.');
    for (const action of changes) {
      if (active.current !== key) break;
      await writeReview(ref, action);
      pending.current = null;
      if (sent?.delivery_status === 'pending') setSent(undefined);
    }
  });
  const run = async (operation: () => Promise<void>) => {
    try { await operation(); }
    catch (cause) {
      if (active.current === key) setFailure(cause instanceof Error ? cause.message : 'Please try again.');
    }
  };
  const submit = () => run(() => change(async () => {
    if (!v2 || !questionId) throw new Error('Review unavailable.');
    // A dropped response is ambiguous. Keep this operation's id across reconnects.
    if (pending.current?.key !== key || (sent?.delivery_status !== 'pending' && !sameSubmitBatch(pending.current.review, v2.review))) {
      pending.current = { key, id: uuid.v4(), review: v2.review };
    }
    const receipt = await submitReview(ref, questionId, pending.current.id);
    if (active.current !== key) return;
    if (receipt.delivery_status !== 'pending') pending.current = null;
    setSent(receipt);
    if (receipt.outcome !== 'partial' && (!receipt.delivery_status || receipt.delivery_status === 'delivered')) {
      setViewer(undefined);
    }
  }));
  return {
    v2, authorName, legacy: !!state?.legacy, stale, failure, sent, submit, write, run,
    key, ref, report, comments, ready, error: state?.error, refresh,
    open: !!key && viewer?.key === key, rejecting: viewer?.key === key && viewer.reject && comments.length === 0,
    show: (reject = false) => setViewer({ key, reject }), close: () => setViewer(undefined),
    add: ({ sectionId, block }: ReportPart, body: string) => change(row => addReportComment({
      streamId: ref.stream_id, report: row, sectionId, blockId: block.id, excerpt: reportBlockText(block), body,
    })),
    remove: (commentId: string) => change(row => deleteReportComment(ref.stream_id, row, commentId)),
  };
}
