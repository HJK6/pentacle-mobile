// Only report cards negotiate schema 2. Never put these bodies in the ordinary viewer's cache.
import { getAppIdentity } from '../config/appIdentity';
import { sendPentacleAssetCommand } from './pentacleStream';
import { getReportReply, type PentacleReport, type ReportRun } from './pentacleAssets';
import type { ReportReference } from './typedQuestionCard';

export type Tone = 'plain' | 'add' | 'change' | 'attention';
export type ColumnType = 'text' | 'number' | 'bar' | 'status';
export type Cell = ReportRun[] | number | { text: string; tone?: Tone } | null;
type Measure = { label: string; value: number };
export type Chart = { type: 'chart'; title: string; unit?: string } & (
  | { kind: 'line'; labels: string[]; series: { name: string; values: number[] }[]; marks?: { at: number; text: string }[] }
  | { kind: 'bar'; rows: Measure[]; show_percent?: boolean }
  | { kind: 'split'; parts: Measure[] }
);
export type Block = { id: string; section_id?: string } & (
  | { type: 'para'; runs: ReportRun[] }
  | { type: 'callout'; kind: 'info' | 'warn'; title?: string; runs: ReportRun[] }
  | { type: 'list'; ordered?: boolean; items: ReportRun[][] }
  | { type: 'table'; columns: string[]; column_types?: ColumnType[]; rows: Cell[][] }
  | { type: 'stats'; items: { label: string; value: string; delta?: string; delta_tone?: 'up' | 'down' | 'plain' }[] }
  | { type: 'change'; label?: string; from?: string; to: string }
  | { type: 'facts'; rows: { label: string; runs: ReportRun[] }[] }
  | Chart
);
export type Section = {
  id: string; title: string; blocks: Block[]; summary?: string; group?: string;
  tag?: string; tone?: Tone; detail?: string; needs_decision?: boolean;
};
export type ReportDocument = { schema_version: 2; title: string; intro?: Block[]; sections: Section[] };
export type Anchor = { section_id: string; block_id?: string; part?: number };
export type Entry = {
  comment_id: string; author: string; text: string; created_at: string; sent_revision: number | null;
};
export type Thread = Entry & {
  section_id: string; block_id: string | null; part: number | null; excerpt: string;
  waits_on: 'operator' | 'author'; replies: Entry[];
};
export type Review = {
  revision: number; accepts: { section_id: string; sent: boolean }[]; comments: Thread[];
  unsent: { accepts: number; entries: number };
  asked: { section_id: string; state: 'open' | 'accepted' | 'commented' | 'done' }[];
  left: number;
};
export type Publication = { body: ReportDocument; review: Review };
export type ReviewWrite =
  | { type: 'asset.section.accept'; section_id: string; accepted: boolean }
  | ({ type: 'asset.comment.add'; body: string; comment_id?: string } & (Anchor | { parent_comment_id: string }))
  | { type: 'asset.comment.edit'; comment_id: string; body: string }
  | { type: 'asset.comment.delete'; comment_id: string }
  | { type: 'asset.comment.resolve'; comment_id: string; resolved: boolean; note?: string };
export type Submission = {
  submit_id: string; revision: number; accepted: number; comments: number; left: number;
  outcome: 'partial' | 'accept' | 'feedback';
  delivery_status?: 'pending' | 'delivered' | 'superseded' | 'failed';
};

const string = (v: unknown) => typeof v === 'string';
const optional = (v: unknown) => v === undefined || string(v);
const count = (v: number) => Number.isSafeInteger(v) && v >= 0;
const runs = (v: unknown) => Array.isArray(v) && v.every(r => string(r) || string(r?.text) || string(r?.chip));
const measures = (v: Measure[]) => Array.isArray(v) && v.length > 0 && v.every(m =>
  string(m?.label) && Number.isFinite(m.value) && m.value >= 0);

function validCell(cell: Cell, type: ColumnType = 'text') {
  if (type === 'text') return runs(cell);
  if (type === 'status') return cell === null || (typeof cell === 'object' && !Array.isArray(cell) && string(cell.text));
  return (type === 'number' || type === 'bar') && (cell === null || Number.isFinite(cell));
}

// The daemon enforces publishing limits. Verify the shapes consumed by the renderer before enabling writes.
function validBlock(b: Block): boolean {
  if (!string(b?.id)) return false;
  switch (b.type) {
    case 'para': return runs(b.runs);
    case 'callout': return optional(b.title) && runs(b.runs);
    case 'list': return Array.isArray(b.items) && b.items.every(runs);
    case 'change': return optional(b.label) && optional(b.from) && string(b.to);
    case 'facts': return Array.isArray(b.rows) && b.rows.every(r => string(r?.label) && runs(r.runs));
    case 'stats': return Array.isArray(b.items) && b.items.every(i => string(i?.label) && string(i.value) && optional(i.delta));
    case 'table': return Array.isArray(b.columns) && b.columns.length > 0 && b.columns.every(string)
      && (b.column_types === undefined || (Array.isArray(b.column_types) && b.column_types.length === b.columns.length))
      && Array.isArray(b.rows) && b.rows.every(row => Array.isArray(row) && row.length === b.columns.length
        && row.every((cell, index) => validCell(cell, b.column_types?.[index])));
    case 'chart':
      if (!string(b.title) || !optional(b.unit)) return false;
      if (b.kind === 'bar') return measures(b.rows);
      if (b.kind === 'split') return measures(b.parts) && b.parts.some(p => p.value > 0);
      return b.kind === 'line' && Array.isArray(b.labels) && b.labels.length > 1 && b.labels.every(string)
        && Array.isArray(b.series) && b.series.length > 0 && b.series.every(s => string(s?.name)
          && Array.isArray(s.values) && s.values.length === b.labels.length && s.values.every(Number.isFinite))
        && (b.marks === undefined || (Array.isArray(b.marks) && b.marks.every(m => string(m?.text) && Number.isFinite(m.at))));
    default: return false;
  }
}

function validEntry(e: Entry) {
  return string(e?.comment_id) && string(e.text) && string(e.author) && string(e.created_at)
    && (e.sent_revision === null || (count(e.sent_revision) && e.sent_revision > 0));
}

function validReview(r: Review, body: ReportDocument, revision: number) {
  const ids = new Set(['intro', ...body.sections.map(s => s.id)]);
  if (r?.revision !== revision || !Array.isArray(r.asked) || !Array.isArray(r.accepts) || !Array.isArray(r.comments)
    || !r.asked.every(a => ids.has(a?.section_id) && ['open', 'accepted', 'commented', 'done'].includes(a.state))
    || !r.accepts.every(a => ids.has(a?.section_id) && a.section_id !== 'intro' && typeof a.sent === 'boolean')
    || !r.comments.every(c => validEntry(c) && ids.has(c.section_id) && string(c.excerpt)
      && (c.block_id === null || string(c.block_id)) && (c.part === null || count(c.part))
      && ['operator', 'author'].includes(c.waits_on) && Array.isArray(c.replies) && c.replies.every(validEntry))) return false;
  return r.left === r.asked.filter(a => a.state === 'open').length
    && r.unsent?.accepts === r.accepts.filter(a => !a.sent).length
    && r.unsent.entries === r.comments.flatMap(c => [c, ...c.replies]).filter(e => e.sent_revision === null).length;
}

export async function readCardReport(ref: ReportReference): Promise<{ report: PentacleReport; v2?: Publication }> {
  const { stream_id, asset_id } = ref;
  const reply = await getReportReply(stream_id, { ...ref, content_type: 'report' },
    { report_schema: 2, client_name: 'phone', client_build: getAppIdentity().buildNumber });
  const { asset: report, body: parsed } = reply;
  const review = reply.review as Review | undefined;
  if (report?.stream_id !== stream_id || report.asset_id !== asset_id || report.content_type !== 'report') {
    throw new Error('Could not load the report.');
  }
  if (parsed?.schema_version !== 2) {
    if (report.revision !== ref.revision) throw new Error('This report is no longer current.');
    return { report };
  }
  const body = parsed as unknown as ReportDocument;
  if (!string(body.title) || (body.intro !== undefined && (!Array.isArray(body.intro) || !body.intro.every(validBlock)))
    || (!body.intro?.length && !body.sections.length)
    || !body.sections.every(s => string(s?.id) && string(s.title) && optional(s.group) && optional(s.tag)
      && optional(s.detail) && Array.isArray(s.blocks) && s.blocks.every(validBlock))) throw new Error('Could not load the report.');
  if (!report.revision || report.revision < ref.revision || !review || !validReview(review, body, report.revision)) {
    throw new Error('Could not load the report review.');
  }
  return { report, v2: { body, review } };
}

function target({ stream_id, asset_id, revision }: ReportReference) {
  return { stream_id, asset_id, expected_revision: revision };
}

export async function writeReview(ref: ReportReference, change: ReviewWrite) {
  const result = await sendPentacleAssetCommand({ ...change, ...target(ref) });
  if (result.type !== change.type + '.ok') throw new Error('Could not confirm the change.');
}

export async function submitReview(ref: ReportReference, question_id: string, submit_id: string) {
  const result = await sendPentacleAssetCommand<Submission & { type: string }>({
    type: 'asset.review.submit', ...target(ref), question_id, submit_id,
  });
  if (result.type !== 'asset.review.submit.ok' || result.submit_id !== submit_id || result.revision !== ref.revision
    || !count(result.accepted) || !count(result.comments) || !count(result.left)
    || (result.delivery_status !== undefined && !['pending', 'delivered', 'superseded', 'failed'].includes(result.delivery_status))
    || !(result.left ? result.outcome === 'partial' : ['accept', 'feedback'].includes(result.outcome))) {
    throw new Error('Could not confirm submission.');
  }
  return result;
}
