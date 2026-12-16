import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribePentacleAssetFrames } from '../../../services/pentacleStream';
import {
  addReportComment, deleteReportComment, getReport, listReportComments, parseReportBody, reportBlockText,
  type AssetComment, type PentacleReport, type ReportBlock,
} from '../../../services/pentacleAssets';
import type { ReportReference } from '../../../services/typedQuestionCard';

type Snapshot = { key: string; report?: PentacleReport; comments: AssetComment[]; loading: boolean; error?: string };
export type ReportPart = { sectionId: string; block: ReportBlock };
export type ReportDecision = 'accept' | 'reject' | 'feedback';
export type ReportReview = NonNullable<ReturnType<typeof useReportReview>>;

// Both surfaces share one verified publication. An asset.update is also the notification
// for a comment added, resolved or removed on another client, even at the same revision.
export function useReportReview(questionKey: string | undefined, ref: ReportReference | undefined,
  connected: boolean, enabled: boolean) {
  const key = ref && questionKey && enabled ? JSON.stringify([questionKey, ref.stream_id, ref.asset_id, ref.revision]) : '';
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [viewer, setViewer] = useState<{ key: string; reject: boolean }>();
  const [writing, setWriting] = useState(false);
  const generation = useRef(0);
  const active = useRef(key);
  active.current = key;
  const owner = ref?.stream_id;
  const id = ref?.asset_id;
  const revision = ref?.revision;
  const refresh = useCallback(async () => {
    if (!key || !owner || !id || !revision || active.current !== key) return;
    const epoch = ++generation.current;
    const current = () => active.current === key && epoch === generation.current;
    const empty = { key, comments: [], loading: false };
    if (!connected) {
      setSnapshot({ ...empty, error: 'Reconnect to review this report.' });
      return;
    }
    setSnapshot(old => ({ ...(old?.key === key ? old : empty), loading: true, error: undefined }));
    let error = 'Could not load the report.';
    try {
      const target = { stream_id: owner, asset_id: id, title: '', content_type: 'report' };
      const report = await getReport(owner, target);
      if (!current()) return;
      if (report.stream_id !== owner || report.asset_id !== id || report.content_type !== 'report'
        || report.revision !== revision) {
        setSnapshot({ ...empty, error: 'This report is no longer current.' });
        return;
      }
      parseReportBody(report);
      error = 'Could not load the report comments.';
      const comments = await listReportComments(owner, target, revision);
      if (current()) setSnapshot({ key, report, comments: comments.filter(c => !c.resolved), loading: false });
    } catch {
      if (current()) setSnapshot({ ...empty, error });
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
  useEffect(() => { setViewer(undefined); setWriting(false); }, [key]);

  if (!ref) return null;
  const state = snapshot?.key === key ? snapshot : undefined;
  const report = state?.report;
  const ready = !!report && connected && !state?.loading && !state?.error && !writing;
  const comments = state?.comments ?? [];
  const change = async (operation: (report: PentacleReport) => Promise<unknown>) => {
    if (!ready || !report || active.current !== key) throw new Error('Wait for the report to load.');
    setWriting(true);
    try {
      await operation(report);
      await refresh();
    } finally {
      if (active.current === key) setWriting(false);
    }
  };
  return {
    key, ref, report, comments, ready, error: state?.error, refresh,
    open: !!key && viewer?.key === key, rejecting: viewer?.key === key && viewer.reject && comments.length === 0,
    show: (reject = false) => setViewer({ key, reject }), close: () => setViewer(undefined),
    add: ({ sectionId, block }: ReportPart, body: string) => change(row => addReportComment({
      streamId: ref.stream_id, report: row, sectionId, blockId: block.id, excerpt: reportBlockText(block), body,
    })),
    remove: (commentId: string) => change(row => deleteReportComment(ref.stream_id, row, commentId)),
  };
}
