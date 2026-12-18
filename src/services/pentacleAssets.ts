import { router } from "expo-router";
import { useSyncExternalStore } from "react";
import { reportIdentity } from "../utils/reportIdentity";

import {
  sendPentacleAssetCommand,
  subscribePentacleAssetFrames,
} from "./pentacleStream";

export type ReportRun =
  | string
  | {
      type?: "text" | "code" | "link" | "chip";
      text?: string;
      chip?: string;
      href?: string;
      variant?: "plain" | "typed" | "status" | "link";
      kind?: string;
      status?: "ok" | "warn" | "stop" | "info";
    };
export type ReportBlock = {
  id: string;
  type: "para" | "table" | "callout" | "list";
  runs?: ReportRun[];
  title?: string;
  kind?: string;
  ordered?: boolean;
  items?: Array<ReportRun[] | string>;
  columns?: Array<string | { label?: string; key?: string }>;
  rows?: Array<ReportRun[][]>;
};
export type ReportSection = {
  id: string;
  title: string;
  status?: string;
  blocks: ReportBlock[];
};
export type ReportBody = {
  schema_version: number;
  title: string;
  sections: ReportSection[];
};

export type PentacleReport = {
  revision?: number;
  asset_id: string;
  title: string;
  content_type: string;
  tags?: string[];
  producer?: string;
  spec_id?: string | null;
  body?: string | ReportBody;
  read?: boolean;
  read_at?: string | null;
  created_at?: string;
  updated_at?: string;
  stream_id?: string;
};

export type AssetComment = {
  resolved?: boolean;
  comment_id: string;
  asset_id: string;
  section_id: string;
  block_id: string;
  excerpt: string;
  body: string;
  author: string;
  created_at?: string;
  updated_at?: string;
  parent_comment_id?: string | null;
};

type AssetReply = Record<string, unknown> & {
  asset?: PentacleReport;
  assets?: PentacleReport[];
  comments?: AssetComment[];
  comment?: AssetComment;
  asset_id?: string;
};

const reportsByStream = new Map<string, PentacleReport[]>();
const scopeByStream = new Map<string, string[]>();
const listEpochs = new Map<string, number>();
const mutations = new Map<string, { generation: number; owner: string; assetId: string; report?: PentacleReport }>();
let mutationGeneration = 0;

let reportViewerHarnessMode = false;

function isHarnessAssetMode() {
  return process.env.EXPO_PUBLIC_SCREENSHOT_HARNESS === "1" || reportViewerHarnessMode;
}
const harnessCommentsByAsset = new Map<string, AssetComment[]>();
const closedStreams = new Set<string>();
let harnessAssetError: string | null = null;
let harnessAssetLoading = false;
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version += 1;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot() {
  return version;
}

function sortLatestFirst(reports: PentacleReport[]) {
  return [...reports].sort((left, right) => {
    const leftAt = left.updated_at || left.created_at || "";
    const rightAt = right.updated_at || right.created_at || "";
    return (
      rightAt.localeCompare(leftAt) ||
      right.asset_id.localeCompare(left.asset_id)
    );
  });
}

function setReports(streamId: string, reports: PentacleReport[]) {
  reportsByStream.set(
    streamId,
    sortLatestFirst(reports.filter((asset) => asset.content_type === "report")),
  );
  emit();
}

function mergeReport(streamId: string, report: PentacleReport) {
  const current = reportsByStream.get(streamId) || [];
  setReports(streamId, [
    report,
    ...current.filter((item) => reportIdentity(streamId, item) !== reportIdentity(streamId, report)),
  ]);
}

function removeReport(streamId: string, assetId: string, owner = streamId) {
  const current = reportsByStream.get(streamId) || [];
  setReports(
    streamId,
    current.filter((item) => item.asset_id !== assetId || (item.stream_id || streamId) !== owner),
  );
}

function frameStreamId(
  message: Record<string, unknown>,
  asset?: PentacleReport,
) {
  const key = message.session_key as Record<string, unknown> | undefined;
  return String(message.stream_id || key?.stream_id || asset?.stream_id || "");
}

function reportFromUpdateFrame(
  message: Record<string, unknown>,
): PentacleReport | undefined {
  if (message.asset && typeof message.asset === "object")
    return message.asset as PentacleReport;
  if (typeof message.asset_id !== "string") return undefined;
  return {
    asset_id: message.asset_id,
    revision: typeof message.revision === "number" ? message.revision : undefined,
    title: String(message.title || "Untitled report"),
    content_type: String(message.content_type || ""),
    tags: Array.isArray(message.tags) ? message.tags.map(String) : undefined,
    producer:
      typeof message.producer === "string" ? message.producer : undefined,
    spec_id: typeof message.spec_id === "string" ? message.spec_id : null,
    read: typeof message.read === "boolean" ? message.read : undefined,
    read_at:
      typeof message.read_at === "string" || message.read_at === null
        ? message.read_at
        : undefined,
    created_at:
      typeof message.created_at === "string" ? message.created_at : undefined,
    updated_at:
      typeof message.updated_at === "string" ? message.updated_at : undefined,
  };
}

function applyAssetFrame(message: Record<string, unknown>) {
  const type = String(message.type || "");
  if (type === 'assistant.binding.changed') {
    for (const viewer of new Set([...reportsByStream.keys(), ...listEpochs.keys()])) {
      listEpochs.set(viewer, (listEpochs.get(viewer) || 0) + 1);
      scopeByStream.set(viewer, [viewer]);
      setReports(viewer, []);
      void listReports(viewer).catch(() => undefined);
    }
    return;
  }
  const asset =
    type === "asset.update"
      ? reportFromUpdateFrame(message)
      : (message.asset as PentacleReport | undefined);
  const streamId = frameStreamId(message, asset);
  if (type === "asset.update" && asset?.content_type === "report" && streamId) {
    const owned = { ...asset, stream_id: streamId };
    mutations.set(reportIdentity(streamId, owned), { generation: ++mutationGeneration,
      owner: streamId, assetId: owned.asset_id, report: owned });
    mergeReport(streamId, owned);
    for (const [viewer, scope] of scopeByStream) {
      if (viewer !== streamId && scope.includes(streamId)) mergeReport(viewer, owned);
    }
  } else if (type === "asset.removed" && streamId) {
    const id = String(message.asset_id || asset?.asset_id || "");
    mutations.set(reportIdentity(streamId, { asset_id: id }), { generation: ++mutationGeneration,
      owner: streamId, assetId: id });
    removeReport(streamId, id);
    for (const [viewer, scope] of scopeByStream) {
      if (viewer !== streamId && scope.includes(streamId)) removeReport(viewer, id, streamId);
    }
  } else if (type === "asset.session_closed" && streamId) {
    closedStreams.add(streamId);
    emit();
  }
}

if (typeof subscribePentacleAssetFrames === "function") {
  subscribePentacleAssetFrames(applyAssetFrame);
}

async function command(payload: Record<string, unknown>) {
  return sendPentacleAssetCommand<AssetReply>(payload);
}

export function getSessionReports(streamId: string) {
  return reportsByStream.get(streamId) || [];
}

export function useSessionReports(streamId: string) {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  return getSessionReports(streamId);
}

export function selectSessionReportAction(streamId: string): {
  hasReports: boolean;
  reportUnread: boolean;
} {
  const reports = getSessionReports(streamId);
  return {
    hasReports: reports.length > 0,
    reportUnread: reports.some(
      (report) =>
        (typeof report.read === "boolean" || report.read_at !== undefined) &&
        report.read !== true &&
        !report.read_at,
    ),
  };
}

export function reportUnreadCount(streamId: string) {
  return getSessionReports(streamId).filter(
    (report) =>
      (typeof report.read === "boolean" || report.read_at !== undefined) &&
      report.read !== true &&
      !report.read_at,
  ).length;
}

export function isReportSessionClosed(streamId: string) {
  return closedStreams.has(streamId);
}

// Spec-scoped catalog/report reads preserve the daemon's raw asset-id order.
// They do not touch the session viewer cache or its updated_at ordering.
export type ReportListOptions = { assetIdPrefix?: string; producer?: string; sort?: 'asset_id_desc'; limit?: number };
export async function listReportsBySpec(specId: string, options: ReportListOptions = {}): Promise<PentacleReport[]> {
  const reply = await command({ type: 'asset.list', spec_id: specId,
    ...(options.assetIdPrefix !== undefined ? { asset_id_prefix: options.assetIdPrefix } : {}),
    ...(options.producer !== undefined ? { producer: options.producer } : {}),
    ...(options.sort !== undefined ? { sort: options.sort } : {}),
    ...(options.limit !== undefined ? { limit: options.limit } : {}) });
  if (reply.ok === false || reply.error) throw new Error(String(reply.error || 'asset.list failed'));
  if (!Array.isArray(reply.assets)) throw new Error('asset.list returned no assets');
  return reply.assets;
}
export async function getReportByOwner(streamId: string, assetId: string, specId: string): Promise<PentacleReport> {
  const reply = await command({ type: 'asset.get', stream_id: streamId, asset_id: assetId, spec_id: specId });
  if (reply.ok === false || reply.error) throw new Error(String(reply.error || 'asset.get failed'));
  if (!reply.asset) throw new Error('Report was not returned');
  return reply.asset;
}

export async function listReports(streamId: string) {
  if (isHarnessAssetMode()) {
    if (harnessAssetError) throw new Error(harnessAssetError);
    if (harnessAssetLoading) return new Promise<PentacleReport[]>(() => undefined);
    return getSessionReports(streamId);
  }
  const epoch = (listEpochs.get(streamId) || 0) + 1;
  listEpochs.set(streamId, epoch);
  const generation = mutationGeneration;
  const reply = await command({
    type: "asset.list",
    stream_id: streamId,
    content_type: "report",
  });
  if (listEpochs.get(streamId) !== epoch) return getSessionReports(streamId);
  const scope = Array.isArray(reply.scope_stream_ids) ? reply.scope_stream_ids as string[] : [streamId];
  scopeByStream.set(streamId, scope);
  const reports = new Map((Array.isArray(reply.assets) ? reply.assets : [])
    .map(report => [reportIdentity(streamId, report), report]));
  for (const [key, change] of mutations) {
    if (change.generation <= generation || !scope.includes(change.owner)) continue;
    if (change.report) reports.set(key, change.report);
    else reports.delete(key);
  }
  setReports(streamId, [...reports.values()]);
  return getSessionReports(streamId);
}

export async function getReport(streamId: string, report: PentacleReport) {
  return (await getReportReply(streamId, report)).asset;
}

// Card reads share the ordinary reader's harness, scope and list epoch. Only
// legacy bodies can be reused by the ordinary viewer.
export async function getReportReply(streamId: string, report: PentacleReport,
  card?: { report_schema: 2; client_name: 'phone'; client_build: string }) {
  if (isHarnessAssetMode()) {
    if (harnessAssetError) throw new Error(harnessAssetError);
    const asset = getSessionReports(streamId).find(
      (item) => reportIdentity(streamId, item) === reportIdentity(streamId, report),
    ) || report;
    return { asset, review: undefined, body: card && parseReportBody(asset) };
  }
  const epoch = listEpochs.get(streamId);
  const reply = await command({
    type: "asset.get",
    stream_id: report.stream_id || streamId,
    asset_id: report.asset_id,
    ...(report.spec_id ? { spec_id: report.spec_id } : {}),
    ...card,
  });
  if (!reply.asset) throw new Error("Report was not returned");
  const body = card && parseReportBody(reply.asset);
  if (body?.schema_version !== 2 && listEpochs.get(streamId) === epoch
    && (scopeByStream.get(streamId) || [streamId]).includes(reply.asset.stream_id || streamId)) {
    mergeReport(streamId, reply.asset);
  }
  return { asset: reply.asset, review: reply.review, body };
}

export async function listReportComments(
  streamId: string,
  report: PentacleReport,
  expectedRevision?: number,
) {
  if (isHarnessAssetMode()) {
    if (harnessAssetError) throw new Error(harnessAssetError);
    return harnessCommentsByAsset.get(`${streamId}:${report.asset_id}`) || [];
  }
  const reply = await command({
    type: "asset.comments.list",
    stream_id: report.stream_id || streamId,
    asset_id: report.asset_id,
    ...(report.spec_id ? { spec_id: report.spec_id } : {}),
  });
  if (expectedRevision !== undefined && (!Array.isArray(reply.comments)
    || reply.asset?.revision !== expectedRevision || reply.asset.stream_id !== streamId
    || reply.asset.asset_id !== report.asset_id)) throw new Error("Could not verify comments for this publication.");
  return Array.isArray(reply.comments) ? reply.comments : [];
}

export async function addReportComment(args: {
  streamId: string;
  report: PentacleReport;
  sectionId: string;
  blockId: string;
  excerpt: string;
  body: string;
}) {
  if (isHarnessAssetMode()) {
    if (harnessAssetError) throw new Error(harnessAssetError);
    const key = `${args.streamId}:${args.report.asset_id}`;
    const current = harnessCommentsByAsset.get(key) || [];
    const comment: AssetComment = {
      comment_id: `harness-comment-${current.length + 1}`,
      asset_id: args.report.asset_id,
      section_id: args.sectionId,
      block_id: args.blockId,
      excerpt: args.excerpt,
      body: args.body.trim(),
      author: "operator@mobile",
      created_at: new Date().toISOString(),
    };
    harnessCommentsByAsset.set(key, [...current, comment]);
    emit();
    return comment;
  }
  const reply = await command({
    type: "asset.comment.add",
    stream_id: args.report.stream_id || args.streamId,
    asset_id: args.report.asset_id,
    section_id: args.sectionId,
    block_id: args.blockId,
    excerpt: args.excerpt,
    body: args.body.trim(),
    ...(args.report.spec_id ? { spec_id: args.report.spec_id } : {}),
  });
  if (!reply.comment) throw new Error("Comment was not returned");
  return reply.comment;
}

export async function deleteReportComment(
  streamId: string,
  report: PentacleReport,
  commentId: string,
) {
  await command({
    type: "asset.comment.delete",
    stream_id: report.stream_id || streamId,
    asset_id: report.asset_id,
    comment_id: commentId,
    ...(report.spec_id ? { spec_id: report.spec_id } : {}),
  });
}

export async function sendReportCommentsToChat(
  streamId: string,
  report: PentacleReport,
) {
  if (isHarnessAssetMode()) {
    if (harnessAssetError) throw new Error(harnessAssetError);
    return {
      sent_count: (harnessCommentsByAsset.get(`${streamId}:${report.asset_id}`) || []).length,
    };
  }
  return command({
    type: "asset.comments.send_to_chat",
    stream_id: report.stream_id || streamId,
    asset_id: report.asset_id,
    ...(report.spec_id ? { spec_id: report.spec_id } : {}),
  });
}

export async function markReportRead(streamId: string, report: PentacleReport) {
  const epoch = listEpochs.get(streamId);
  const reply = await command({
    type: "asset.read.set",
    stream_id: report.stream_id || streamId,
    asset_id: report.asset_id,
    read: true,
    ...(report.spec_id ? { spec_id: report.spec_id } : {}),
  });
  if (reply.asset && listEpochs.get(streamId) === epoch
    && (scopeByStream.get(streamId) || [streamId]).includes(reply.asset.stream_id || streamId)) {
    mergeReport(streamId, reply.asset);
  }
}

export async function deleteReport(streamId: string, report: PentacleReport) {
  await command({
    type: "asset.delete",
    stream_id: report.stream_id || streamId,
    asset_id: report.asset_id,
    ...(report.spec_id ? { spec_id: report.spec_id } : {}),
  });
  removeReport(streamId, report.asset_id, report.stream_id || streamId);
}

export async function openReports(streamId: string) {
  await listReports(streamId);
  router.push({
    pathname: "/pentacle/session/[streamId]",
    params: { streamId, reports: "1" },
  } as never);
}

export function parseReportBody(report: PentacleReport): ReportBody {
  const body =
    typeof report.body === "string" ? JSON.parse(report.body) : report.body;
  if (!body || !Array.isArray(body.sections))
    throw new Error("This report has an unsupported document shape");
  return body as ReportBody;
}

export function reportRunText(run: ReportRun) {
  if (typeof run === "string") return run;
  return String(run.text || run.chip || "");
}

export function reportBlockText(block: ReportBlock) {
  if (Array.isArray(block.runs)) return block.runs.map(reportRunText).join("");
  if (Array.isArray(block.items)) {
    return block.items
      .map((item) =>
        typeof item === "string" ? item : item.map(reportRunText).join(""),
      )
      .join("\n");
  }
  if (block.type === "table") {
    return [
      ...(block.columns || []).map(String),
      ...(block.rows || []).flatMap((row) =>
        row.map((cell) => cell.map(reportRunText).join("")),
      ),
    ].join(" | ");
  }
  return block.title || block.type;
}

export function __resetPentacleAssetsForTests() {
  reportsByStream.clear();
  scopeByStream.clear();
  listEpochs.clear();
  mutations.clear();
  mutationGeneration = 0;
  harnessCommentsByAsset.clear();
  closedStreams.clear();
  harnessAssetError = null;
  harnessAssetLoading = false;
  version = 0;
  reportViewerHarnessMode = false;
}

export function enableReportViewerHarnessMode() {
  reportViewerHarnessMode = true;
}

export function harnessSeedReports(
  streamId: string,
  reports: PentacleReport[] = [],
  comments: AssetComment[] = [],
  closed = false,
  error: string | null = null,
  loading = false,
) {
  harnessAssetError = error;
  harnessAssetLoading = loading;
  reportsByStream.clear();
  scopeByStream.clear();
  harnessCommentsByAsset.clear();
  closedStreams.clear();
  setReports(
    streamId,
    reports.map((report) => ({ ...report, stream_id: streamId })),
  );
  reports.forEach((report) =>
    harnessCommentsByAsset.set(
      `${streamId}:${report.asset_id}`,
      comments.filter((comment) => comment.asset_id === report.asset_id),
    ),
  );
  if (closed) closedStreams.add(streamId);
  emit();
}

export function __handlePentacleAssetFrameForTests(
  message: Record<string, unknown>,
) {
  applyAssetFrame(message);
}
