import type { ChildAgent } from "../services/daemonUpdates";
export type PentacleEventKind =
  | 'USER'
  | 'ASSIST'
  | 'ASSIST_TEXT'
  | 'TOOL'
  | 'TOOL-OUT'
  | 'TOOL_USE'
  | 'TOOL_RESULT'
  | 'THINK'
  | 'THINKING'
  | 'SYSTEM'
  | 'WORKING'
  | 'DRAFT'
  | string;

export type PentacleAssistantPublishKind =
  | 'prose'
  | 'question'
  | 'result'
  | 'status'
  | 'decision'
  | 'lane_update'
  | string;

/**
 * Daemon-declared session capabilities. Unknown additive capability keys are
 * retained so older clients can project a newer inventory without inferring
 * behavior from provider/name strings.
 */
export interface PentacleSessionCapabilities {
  pane?: boolean;
  terminal?: boolean;
  assistant_composite_v1?: boolean;
  reply_metadata_v1?: boolean;
  protected_home_v1?: boolean;
  shared_home_history_v1?: boolean;
  [key: string]: boolean | undefined;
}

/** Additive acceptance metadata returned by the existing authenticated send. */
export interface PentacleSendAcceptance {
  /** Positive provider queue proof, or confirmed processing (false). */
  provider_queued?: boolean;
  message_id?: string | null;
  routing_state?: string | null;
  accepted_sequence?: number | null;
  queue_sequence?: number | null;
  action_committed?: boolean | null;
}

// Cross-lane attachment contract (spec
// public protocol contract, ## Attachment model).
// Both lanes code against this single shape: the mobile lane builds the `send`
// RPC payload + renders the bubble; the daemon/chat-core lane resolves the blob
// `key` and injects an agent-local path. Authored here (the platform-neutral
// contract module) and consumed by mobile.
//
// Wire = text + the `key`s. The client uploads each image to chat_streamd via
// the chunked blob RPC, then sends the returned blob sha as `key` on the `send`
// RPC. The daemon stores bytes durably, places agent-local files for vision, and
// keeps `localPath` daemon-side only, so it is intentionally NOT a field on this
// type.
export interface ChatAttachment {
  key: string; // blob sha — the durable ref the client sends on the wire.
  mime: string; // Canonical image or managed file MIME.
  filename?: string; // Sanitized daemon-issued download name.
  size?: number; // Daemon-verified managed file byte count.
  upload_id?: string; // Server provenance identifier, not authority.
  width?: number; // px, for bubble layout.
  height?: number; // px, for bubble layout.
  bytes?: number; // size after client-side compression.
  sha256?: string; // content hash (dedupe; local BlobStore parity).
  duration_ms?: number; // videos: length.
  still?: ChatVideoStill; // videos: the JPEG still, loaded like any chat picture by its key.
}

// Videos: width/height above are as seen on screen, after rotation. Read a
// video attachment only through `chatVideoAttachment`, never field by field.
export interface ChatVideoStill {
  key: string;
  mime: 'image/jpeg';
  bytes: number;
  width: number;
  height: number;
}

// Max attachments per send (spec ## Decisions D2). Shared so both the mobile
// composer (enforce before upload) and the daemon (reject over-limit sends) use
// the same bound.
export const MAX_CHAT_ATTACHMENTS = 5;

/** Daemon-authenticated registry tag; clients render by kind, never by wire regex. */
export interface PentacleMessageEnvelope {
  kind: string;
  id: string;
  schema_version: 1;
  [key: string]: unknown;
}

export type PentacleMessageSummary = { text: string; revision: number };

export interface PentacleEvent {
  session_generation?: string;
  /** The agent's summary of this operator message, when one is saved. */
  summary?: PentacleMessageSummary;
  daemon_seq: number;
  host: string;
  provider: string;
  session_id: string;
  session_name: string;
  stream_id: string;
  timestamp: string;
  kind: PentacleEventKind;
  text: string;
  raw?: Record<string, unknown>;
  message_envelope?: PentacleMessageEnvelope;
  /** Grammar provenance at authenticated provider ingress; text is already unwrapped. */
  provider_wrapper?: { kind: 'claude_pasted_content'; id: string; provenance: 'grammar' };
  jsonl_record_uuid?: string;
  jsonl_resolution_for_record_uuid?: string;
  client_origin?: boolean;
  optimistic_id?: string;
  request_id?: string;
  receipt_id?: string;
  receiptDirectMatch?: boolean;
  /** Stable daemon event/message identity used by Reply actions. */
  event_id?: string | null;
  message_id?: string | null;
  reply_to_message_id?: string | null;
  reply_to_message_ids?: string[];
  reply_to_question_id?: string | null;
  lane_id?: string | null;
  publish_kind?: PentacleAssistantPublishKind | null;
  routing_state?: string | null;
  accepted_sequence?: number | null;
  queue_sequence?: number | null;
  action_committed?: boolean | null;
  provider_queued?: boolean;
  correlatedDaemonSeq?: number | null;
  pending?: boolean;
  created_at?: number;
  queued_at?: number;
  // Image attachments carried by a client-origin USER event (optimistic +
  // rendered bubbles). FIFO order is preserved and mirrors the order the daemon
  // names the paths in its inject instruction line.
  attachments?: ChatAttachment[];
  // Durable send metadata persisted on a USER event. `voice` marks a message
  // that was dictated (transcribed on the daemon), so the mic-glyph + duration
  // caption survives reload/reconcile. Echoed by the daemon; ignored elsewhere.
  meta?: PentacleSendMeta;
}

/** Additive, durable per-message send metadata (voice-input lane). */
export interface PentacleSendMeta {
  voice?: {
    duration_s: number;
    // Bounded observed UI context, additive and safe for older daemons to ignore.
    // IDs refer only to public app entities. This is untrusted context, never routing.
    context_v1?: {
      visits: Array<{ offset_ms: number; page_id: string; title: string; entity_id?: string; question_id?: string }>;
      truncated?: true;
    };
  };
  // P6 `voice_answers.v1`: the questions one overlay recording is bound to (client -> daemon).
  voice_answers?: {
    version: number;
    recording_id: string;
    blob_sha: string;
    duration_s: number;
    items: Array<Record<string, unknown>>;
  };
  // The daemon's binding verdict, written onto the stored USER event of the turn (daemon -> client).
  voice_answers_status?: { state: 'bound' | 'dropped'; reason?: string; stale_keys?: string[] };
}

export interface PentacleHostStatus {
  host: string;
  online: boolean;
  checked_at: string;
  session_count: number;
  error?: string;
  host_status_reason?: 'unreachable' | string;
  host_status_since?: string;
}

// Daemon-owned machine stats sample, projected verbatim from a `hosts.stats`
// frame (docs/chat_protocol.md § Machine stats). The daemon is the sole
// sampler and timestamp authority; the client only projects and flags
// staleness from `sampled_at`.
export interface PentacleMachineStats {
  host: string;
  cpu_load_1m: number;
  // Additive wire-v1 field. Absent from legacy producers; null means the
  // current producer could not measure CPU utilization.
  cpu_usage_pct?: number | null;
  memory_used_bytes: number;
  memory_total_bytes: number;
  disk_used_bytes: number;
  disk_total_bytes: number;
  uptime_seconds: number;
  sampled_at: string;
}

export type SessionStatusCardStepStatus = 'pending' | 'active' | 'done';

export interface SessionStatusCardStep {
  text: string;
  status: SessionStatusCardStepStatus;
}

export interface SessionStatusCardSpec {
  id: string;
  label: string;
  ok: boolean;
  updated: string | null;
  note?: string;
  status?: string | null;
}

export interface PentacleSpecStatusCapability {
  name: string;
  order?: number;
  display_label?: string;
  color?: string;
  is_terminal?: boolean;
}

// Agent-written per-session status card set via `agent-orch status`
// (public-session-status-card). The daemon stamps updated_at
// on every successful write; all other fields are optional partial state.
export interface SessionStatusCard {
  eta_at?: string | null;
  eta_set_at?: string | null;
  goal?: string;
  plan?: SessionStatusCardStep[];
  update?: string;
  updates?: Array<{ ts: string; text: string }>;
  specs?: SessionStatusCardSpec[];
  handoff_planned?: boolean;
  updated_at: string;
}

// One sweeper-lane spec-issue entry (set on obligation expiry, cleared when
// the finding re-validates clean). Shape owned by the sweeper lane; the card
// UI renders count + detail when present.
export interface SessionSpecIssue {
  obligation_id?: string;
  detail?: string;
  set_at?: string;
}

export interface PentacleLastTextProvenance {
  schema_version: 1;
  kind: 'notification.answer';
  tell_id: string;
  injected_text: string;
}

export interface PentacleSessionSummary {
  agents?: ChildAgent[];
  // Daemon-projected session role (e.g. "nexus"). Mobile gates the Sub-agents roster and the
  // chat-row history affordance on role === "nexus"; the daemon passes it through unchanged.
  role?: string | null;
  objective?: string | null;
  session_kind?: string | null;
  session_generation?: string;
  stream_id: string;
  host: string;
  provider: string;
  model?: string | null;
  effort?: string | null;
  session_name: string;
  display_name?: string;
  title?: string;
  visibility?: string;
  capabilities?: PentacleSessionCapabilities | null;
  last_event_at: string;
  last_text: string;
  last_text_provenance?: PentacleLastTextProvenance | null;
  last_kind: string;
  draft: string;
  pending: boolean;
  working: boolean;
  working_label?: string;
  // Existing daemon capture metadata: transport_unknown is not checked idle.
  capture_liveness?: string;
  // Composite turn start in epoch milliseconds. Null means idle, absent means legacy.
  working_turn_started_ms?: number | null;
  eta_at?: string | null;
  eta_set_at?: string | null;
  // Canonical daemon lifecycle for newly admitted sessions. Older daemons and
  // legacy rows may omit it or project a non-modern compatibility value.
  bootstrap_state?: 'queued' | 'starting' | 'ready' | 'failed' | string | null;
  online: boolean;
  host_status?: 'online' | 'offline' | 'unknown' | string;
  host_status_reason?: 'unreachable' | string;
  host_status_since?: string;
  // Additive tmux-observation state. Absent for older daemons and healthy rows.
  pane_status?: 'pane_unresponsive' | string;
  pane_status_reason?: 'tmux_probe_timeout' | string;
  pane_status_since?: string;
  // Set by the daemon when the agent is asking an interactive question
  // (claude AskUserQuestion selector). null/absent when no question is pending.
  question?: PentacleQuestion | null;
  // Agent-written status card; null/absent when the session never set one.
  status_card?: SessionStatusCard | null;
  // Daemon-attached card indicators, populated by sibling lanes
  // (context tracking / sweeper remediation); rendered only when present.
  context_tokens?: number | null;
  model_context_window?: number | null;
  context_level?: string | null;
  spec_issues?: SessionSpecIssue[] | null;
}

export interface PentacleQuestionOption {
  index: number;
  label: string;
  description?: string;
  meta?: boolean;
}

export interface PentacleQuestionItem {
  index: number;
  header?: string;
  prompt: string;
  options: PentacleQuestionOption[];
  multiSelect?: boolean;
  answered?: boolean;
  selected_index?: number;
  free_text?: boolean;
}

export interface PentacleQuestion {
  header?: string;
  prompt: string;
  options: PentacleQuestionOption[];
  multi?: boolean;
  multiSelect?: boolean;
  questions?: PentacleQuestionItem[];
  active_index?: number;
  submit_present?: boolean;
  selected_index?: number;
  scan_incomplete?: boolean;
  question_nonce?: string;
}

export type PentacleLimitId = 'claude' | 'fable' | 'codex';

export interface PentacleLimit {
  id: PentacleLimitId;
  label: 'Claude' | 'Fable' | 'Codex';
  pct: number | null;
  resets_at_iso: string | null;
  resets_text: string | null;
}

// Daemon usage-probe health sidecar (server.py hello `limits_health`;
// usage_publisher.health_snapshot). Projection only: the client renders the
// per-provider outcome as text and never hides a limit row on account of it.
export interface PentacleProviderHealth {
  outcome: string;
  error: { code?: string | null; message?: string | null } | null;
  attempted_at?: string | null;
  upstream_reported_at?: string | null;
  probed_at?: string | null;
  stale_after_seconds?: number | null;
}

export interface PentacleLimitsHealth {
  schema_version: number;
  claude?: PentacleProviderHealth | null;
  fable?: PentacleProviderHealth | null;
  codex?: PentacleProviderHealth | null;
}

export interface PentacleUpdateMessage {
  agent_id: string;
  timestamp: number;
  direction: 'inbound' | 'outbound';
  message: string;
  sender: string;
  image_url?: string;
  ack?: boolean;
}

export type NotificationActionKind = 'ack' | 'yes_no' | 'spawn_worker' | 'run_command' | 'resolved';

export type NotificationSeverity = 'info' | 'warning' | 'critical';

export type NotificationState =
  | 'open'
  | 'running'
  | 'acked'
  | 'answered'
  | 'spawned'
  | 'resolved'
  | 'expired'
  | 'done'
  | 'failed';

export interface PentacleNotificationAction {
  kind: NotificationActionKind;
  // B1 (Spec-QA Round 1): each action carries a stable, required identifier so a
  // multi-button notification can resolve the EXACT action clicked. The daemon
  // selects by `action_id`; legacy single-action notifications that omit it fall
  // back to first-of-kind. `agent-orch notify` auto-assigns ids when a publisher
  // gives buttons without them.
  action_id: string;
  // Optional, publisher-supplied. `label` overrides the per-kind default button
  // text. `command_id`/`host`/`args`/`timeout_seconds` describe a run_command
  // action's registry-bound invocation (host selects WHERE a registry command
  // runs; never a free-form shell fragment).
  label?: string;
  command_id?: string;
  host?: string;
  args?: string[];
  timeout_seconds?: number;
  [key: string]: unknown;
}

export interface PentacleNotificationResolution {
  by: string;
  at: string;
  action_kind: NotificationActionKind;
  action_id?: string;
  label?: string;
  choice?: boolean;
  value?: unknown;
  selections?: unknown[];
  note?: string | null;
  spawned_stream_id?: string;
  // run_command outcome (mirrors the daemon's resolution.result shape).
  result?: {
    command_id?: string;
    exit_code?: number | null;
    stdout_tail?: string;
    stderr_tail?: string;
    timed_out?: boolean;
    ran_at?: string;
  };
}

export type AgentQuestionResponseMode = 'single_choice' | 'multi_choice' | 'ack' | 'free_text';

export interface PentacleQuestionBlob {
  sha: string;
  mime: string;
  bytes: number;
}

export interface PentacleQuestionOptionEntry {
  type: 'number';
  unit: string;
  min: number;
  max: number;
  step: number;
  initial: number;
}

export interface PentacleAgentQuestionOption {
  label: string;
  value: string;
  description?: string;
  group?: string;
  chip?: string;
  entry?: PentacleQuestionOptionEntry;
  image?: { blob: PentacleQuestionBlob; alt: string };
}

export type PentacleQuestionCardKind = 'approval' | 'decision' | 'action' | 'input' | 'check' | 'review';

export type PentacleQuestionCardBlock =
  | { type: 'amount'; value: string; caption: string }
  | { type: 'facts'; rows: { label: string; value: string }[] }
  | { type: 'text'; text: string; label?: string }
  | { type: 'flag'; text: string }
  | { type: 'meter'; value: number; cap: number; proposed?: number; caption: string }
  | { type: 'steps'; items: string[] }
  | { type: 'list'; style: 'check' | 'bullet'; label: string; items: string[] }
  | { type: 'link'; label: string; url: string }
  | { type: 'image'; blob: PentacleQuestionBlob; alt: string; title?: string; lines?: string[] }
  | { type: 'preview'; title: string; body: string; meta?: string; label?: string };

export interface PentacleQuestionCardInput {
  type: 'number' | 'text' | 'code';
  units?: string[];
  placeholder?: string;
}

export interface PentacleQuestionCardDesign {
  project_id: string;
  design_id: string;
  revision_id: string;
  label: string;
  // Added by the daemon on every delivery: true when this revision is the library's
  // selected one, false when a newer one is, null when the library cannot be read.
  current?: boolean | null;
  screens: { view_id: string; title: string; blob: PentacleQuestionBlob; w: number; h: number }[];
}

// The optional `card` object of a question envelope. Clients validate it strictly
// (`parseQuestionCard` in the app) and show the generic card for anything unreadable.
export interface PentacleQuestionCard {
  v: 1;
  kind: PentacleQuestionCardKind;
  subkind?: string;
  recommended?: string;
  deadline?: string;
  blocks?: PentacleQuestionCardBlock[];
  blocks_after?: PentacleQuestionCardBlock[];
  input?: PentacleQuestionCardInput;
  design?: PentacleQuestionCardDesign;
}

export interface PentacleAgentQuestionPayload {
  question_id: string;
  producer_stream_id: string;
  response_mode: AgentQuestionResponseMode;
  options: PentacleAgentQuestionOption[];
  state: 'open' | 'answered' | 'expired' | string;
  answer: Record<string, unknown> | null;
  snoozed_until?: string | null;
  assistant_home?: true;
  // Unvalidated as delivered; read it with `parseQuestionCard`.
  card?: unknown;
}

export interface PentacleNotification {
  notification_id: string;
  created_at: string;
  updated_at: string;
  producer: string;
  answer_to_stream_id?: string | null;
  // The chat that shows this notification when it is not the producer's own
  // (a hidden bound assistant's question surfaces in its composite chat).
  // Display only: answers are addressed by notification/question id.
  surfaced_to_stream_id?: string | null;
  severity: NotificationSeverity;
  title: string;
  body: string;
  dedup_key: string;
  state: NotificationState;
  actions: PentacleNotificationAction[];
  question?: PentacleAgentQuestionPayload | null;
  resolution: PentacleNotificationResolution | null;
  ttl_seconds: number;
  expires_at: string;
  resolved_at: string | null;
}

export type WorkingTokensPhase = 'down' | 'up' | 'idle';

export interface WorkingTaskData {
  id: string;
  subject: string;
  status: 'in_progress' | 'pending' | string;
  blocked_by: string[];
}

export interface WorkingTaskSummary {
  total: number;
  done: number;
  in_progress: number;
  open: number;
}

export interface WorkingStateData {
  stream_id: string;
  timestamp: string;
  tokens_input: number;
  tokens_output: number;
  tokens_cache_read: number;
  tokens_cache_creation: number;
  tokens_phase: WorkingTokensPhase;
  shell_count_started: number;
  tasks: WorkingTaskData[];
  task_summary: WorkingTaskSummary;
  elapsed_ms: number;
  working_turn_started_ms?: number | null;
  /** Front desk chat only: accepted messages, by message ID, without an answer. The only source of that result. */
  assistant_input_results?: Record<string, AssistantInputResult>;
}

export type AssistantInputResult = 'queued' | 'failed' | 'uncertain';

export type TurnPhase = 'idle' | 'pending' | 'working';

export type EndReason =
  | 'working_false'
  | 'turn_summary'
  | 'terminal_divider'
  | 'provider_done';

export interface TurnState {
  phase: TurnPhase;
  optimisticId?: string;
  sentAt?: number;
  firstServerEventAt?: number;
  lastServerEventKey?: string;
  endedAt?: number;
  endReason?: EndReason;
}

export type OptimisticSendStatus =
  | 'queued'
  | 'dispatched'
  | 'acked'
  | 'echoed'
  | 'indeterminate'
  | 'failed'
  // B3 (chat_send_turn_lifecycle_batch2): an in-flight send the user cancelled
  // (ESC / cancel control, or an external cancel). Distinct from 'failed' so the
  // UI can show a "cancelled" affordance rather than a send error.
  | 'cancelled'
  | 'returned_to_prompt'
  | 'reconciled';

// B1 (chat_send_turn_lifecycle_batch2): the user-visible lifecycle state of an
// optimistic (client-origin) message row, derived from its OptimisticSendState.
// 'queued' while held behind an in-flight turn (B4, turn_queued), 'sending'
// while a dispatched send is unconfirmed (queued/dispatched/indeterminate),
// undefined once daemon-confirmed (acked/echoed/reconciled → normal bubble),
// 'failed'/'cancelled' on a terminal non-delivery. Surfaced onto the transcript
// item so every view (desktop + mobile) can render the affordance consistently.
export type PentacleSendState = 'queued' | 'sending' | 'failed' | 'cancelled';

export interface OptimisticSendState {
  /** Original recipient for a direct video. Home uses its logical message ID. */
  session_generation?: string;
  video_home?: boolean;
  provider_queued?: boolean;
  // Optional captured destination lifetime. Kept through reconnect/retry/rekey;
  // null means the original inventory did not carry a generation.
  origin_generation?: string | null;
  optimistic_id: string;
  request_id: string;
  stream_id: string;
  text: string;
  reply_to_message_id?: string;
  reply_to_question_id?: string;
  message_id?: string;
  routing_state?: string;
  accepted_sequence?: number;
  queue_sequence?: number;
  action_committed?: boolean;
  // Receipt gap 6: the daemon answered this committed send with pending proof and
  // reason provider_prompt_waiting. An approval prompt may have discarded the
  // pasted body, so it is never assumed Sent or retried; a later landed or
  // not_landed receipt still resolves it. Cleared when a retry starts.
  approval_prompt_waiting?: boolean;
  // The answer without landing proof said that the message waits in the agent's
  // queue. For the caption only: the send stays as unsettled as without it.
  provider_queue_seen?: boolean;
  status: OptimisticSendStatus;
  created_at: number;
  dispatched_at?: number;
  acked_at?: number;
  echoed_at?: number;
  indeterminate_at?: number;
  failed_at?: number;
  returned_at?: number;
  window_started_at?: number | null;
  socket_generation?: number;
  reconnect_count: number;
  failure_reason?: string;
  // B4 (chat_send_turn_lifecycle_batch2): true while this send is HELD behind an
  // in-flight turn (typed/sent by the user but not yet dispatched). It is not
  // gating a turn and has not been put on the wire; it shows as a 'queued' row
  // and is activated (turn_queued cleared, turn begun, dispatched) when the
  // stream returns to idle. Absent/false for an ordinary in-flight send.
  turn_queued?: boolean;
  queued_at?: number;
  // Image attachments the user sent with this message (spec ## Attachment
  // model). Populated on the optimistic send so the queued/sending bubble can
  // render thumbnails before the daemon echoes the message back. FIFO order.
  attachments?: ChatAttachment[];
}

export type EventBucketRequestStatus = 'idle' | 'loading' | 'prefetching' | 'ready' | 'error';

export type EventBucketRequestPurpose =
  | 'mount-fetch'
  | 'prefetch'
  | 'freshness-guard'
  | 'focused-refetch'
  | 'older-page'
  | 'manual';

export type EventBucketRequestWindow = 'history' | 'current-tail' | 'older-page';

export interface EventBucketRequestState {
  /** Live token fields are present only while this exact window may mutate the bucket. */
  token?: string;
  purpose?: EventBucketRequestPurpose;
  window?: EventBucketRequestWindow;
  generation?: number;
  limit?: number;
  before?: number | null;
  status: EventBucketRequestStatus;
}

export interface EventBucketCoverage {
  /** Coverage is reusable only for this generation/window/before cursor and a sufficient requestLimit. */
  window?: EventBucketRequestWindow;
  purpose?: EventBucketRequestPurpose;
  generation: number;
  requestLimit: number;
  before?: number | null;
  completedAt?: number;
  complete: boolean;
  cursor?: number | null;
  authoritativeZero: boolean;
  freshUntil?: number;
}

export interface EventBucketPins {
  focused?: boolean;
  optimistic?: boolean;
  inFlight?: boolean;
}

/** Canonical, serializable transcript state for one stream. */
export interface PentacleEventBucket {
  events: PentacleEvent[];
  contentVersion: number;
  latestEventAt?: string;
  mutationRevision: number;
  lastAccessRevision: number;
  retainedCost: number;
  pins: EventBucketPins;
  explicitPins?: EventBucketPins;
  /** Deprecated history-window alias retained for incremental consumers. */
  coverage?: EventBucketCoverage;
  /** Authoritative window evidence; older-page evidence never satisfies tail/history reuse. */
  coverageByWindow?: Partial<Record<EventBucketRequestWindow, EventBucketCoverage>>;
  /** Deprecated history-window alias retained for incremental consumers. */
  request?: EventBucketRequestState;
  /** Serializable request fences; Promise ownership remains in the mobile service. */
  requestsByWindow?: Partial<Record<EventBucketRequestWindow, EventBucketRequestState>>;
}

export type PentacleMessageDutyState = 'waiting' | 'working' | 'acknowledged' | 'answered';

export interface PentacleStreamState {
  /** Pushed summaries by stream ID, then by message or request ID. */
  messageSummaries?: Readonly<Record<string, Readonly<Record<string, PentacleMessageSummary>>>>;
  /** Pushed duty states by stream and message. */
  messageDuties?: Readonly<Record<string, Readonly<Record<string,
    { threadId: string; state: PentacleMessageDutyState | null; revision: number }>>>>;
  /** The daemon advertised `work_lane_updates_v1` on this connection; feed requests are sent only while true. */
  workLaneUpdatesSupported?: boolean;
  connected: boolean;
  connecting: boolean;
  hasHydrated?: boolean;
  lastError?: string;
  events: PentacleEvent[];
  // Canonical transcript truth. `events` remains a derived read-only
  // compatibility projection while legacy fixtures and broad consumers move
  // incrementally to bucket/index accessors.
  eventBucketsByStream?: Record<string, PentacleEventBucket>;
  eventBucketMutationRevision?: number;
  // Streams whose operator paged older history; their per-stream event cap is
  // lifted so the older pages are not the first rows evicted.
  historyExpandedStreamIds?: readonly string[];
  drafts: Record<string, PentacleEvent>;
  hosts: Record<string, PentacleHostStatus>;
  machineStats: Record<string, PentacleMachineStats>;
  sessions: PentacleSessionSummary[];
  specStatuses?: PentacleSpecStatusCapability[];
  limits?: PentacleLimit[];
  limitsHealth?: PentacleLimitsHealth | null;
  updates: PentacleUpdateMessage[];
  notifications: PentacleNotification[];
  workingStates?: Record<string, WorkingStateData>;
  workingByStream?: Record<string, TurnState>;
  // Streams still shown as working although the last resync could not check
  // them, with the time (epoch ms) since when.
  workingKeptSince?: Record<string, number>;
  optimisticSends?: Record<string, OptimisticSendState>;
  optimisticByRequestId?: Record<string, string>;
  // Stage 5c — per-stream content-version counter. Monotonically increases for
  // a stream on every event append, progressive-update replacement, and
  // snapshot/inventory replacement that changes the stream's content set. Used
  // by `selectSessionDetail`'s cache to force a new selector output even when
  // the events array identity matches. Entry is removed when the stream is
  // closed or no longer present in the latest session inventory.
  eventContentVersionByStream?: Record<string, number>;
  // Work-lanes projection v1: the daemon-owned, already-ordered lane list for
  // the header and lanes surface. Null/absent until a daemon that advertises
  // lanes sends one. Never derived from sessions.
  workLanes?: WorkLanesInventory | null;
}

export type WorkLaneState = 'active' | 'paused' | 'blocked' | 'done';
export type WorkLaneOwnerKind = 'operator' | 'fd';
export type WorkLaneChatAvailability = 'open' | 'history' | 'unavailable';
export type WorkLaneUpdateKind =
  | 'major_decision'
  | 'lane_started'
  | 'lane_completed'
  | 'lane_blocked'
  | 'lane_unblocked'
  | 'milestone';

export interface WorkLaneLead {
  stream_id: string;
  generation: string;
  qualifies: boolean;
  status: string;
  visibility: string;
  presence: {
    online: boolean;
    working: boolean;
    capture_liveness: string;
    last_activity: string | null;
  };
  status_card: {
    goal: string | null;
    active_step: string | null;
    update: string | null;
    eta_at: string | null;
    eta_set_at: string | null;
    updated_at: string | null;
  };
  /** Daemon-computed: render "ETA stale" instead of "late Xm" when true. */
  eta_stale: boolean;
}

export interface WorkLaneVisibleChat {
  stream_id: string;
  generation: string | null;
  kind: 'composite' | 'session';
  available: WorkLaneChatAvailability;
}

/** Coarse work estimate in hours, never a remaining-time forecast. */
export interface WorkLaneEstimate {
  p25: number;
  p75: number;
  median: number;
  provisional?: boolean;
}

export type WorkLaneObservationQuality = 'fresh' | 'stale' | 'error' | 'missing' | 'ambiguous';

export interface WorkLaneObservation {
  quality: WorkLaneObservationQuality;
  observed_at?: string | null;
  error?: string | null;
}

export interface WorkLaneRecent {
  at: string;
  spec_id: string;
  kind: 'note' | 'checks' | 'done' | 'blocked';
  text?: string | null;
  /** Checks passed; without `waived` an older service counted waivers in it. */
  count?: number;
  waived?: number;
}

/** Optional facts stay absent when an older or malformed projection omits them. */
export type WorkLaneActivity = 'working' | 'waiting_on_dot' | 'waiting_on_you' | 'blocked' | 'idle' | 'unknown';
export interface WorkLaneExternal {
  label: string;
  working: number;
  queued: number;
  review: number;
  verified_at: string;
}
export interface WorkLaneMemberExternal {
  label: string;
  ref: string;
  state: 'working' | 'queued' | 'review';
  verified_at: string;
}
export interface WorkLaneLatestEvent {
  kind: 'review_passed' | 'review_failed' | 'reported_done';
  at: string;
}

export interface WorkLaneMember {
  /** Detail-only packet work and latest reported milestone; absent from inventory previews. */
  external?: WorkLaneMemberExternal[];
  latest_event?: WorkLaneLatestEvent | null;
  spec_id: string;
  goal_id?: string | null;
  title?: string | null;
  status?: string;
  terminal?: 'completed' | 'deprecated' | null;
  ac_checked?: number | null;
  ac_total?: number | null;
  estimate?: WorkLaneEstimate | null;
  status_text?: string | null;
  next_action_text?: string | null;
  source_changed_at?: string | null;
  observation?: WorkLaneObservation;
  obs_rev?: number;
  /** Seats whose work assignment is this spec; activity is an observation, never progress. */
  seats?: WorkLaneSeat[];
  seats_total?: number;
  open_questions?: { count: number; first_question_id: string | null };
  worked?: { elapsed_h: number | null; censored: boolean; active_h: number | null; seats: number; qa_rounds: number; as_of: string } | null;
  criteria?: Array<{ title: string; disposition: 'open' | 'done' | 'waived' | 'tracked' | 'parked' }>;
  /** Results over every check, read together with `criteria`, which may list fewer. */
  checks?: { passed: number; waived: number; tracked: number; parked: number; open: number };
  /** Why nobody can say what the checks are; the counts are null then. */
  acceptance_error?: string;
  transitions?: Array<{ status: string; at: string }>;
  lead_seat?: { stream_id: string; host: string; provider: string | null; activity: WorkLaneSeat['activity']; eta_at: string | null; active_step: string | null } | null;
  status_line?: string | null;
  next_line?: string | null;
  blocked_line?: string | null;
  summary_line?: string | null;
  expected_wait?: WorkLaneExpectedWait;
  /** The release item's verified per-spec shipment fact, passed through when known. */
  shipped?: Record<string, unknown>;
  progress_at?: string | null;
  estimate_first?: WorkLaneEstimate | null;
  unblocks?: Array<{ spec_id: string; title: string }>;
  recent?: WorkLaneRecent[];
}

export interface WorkLaneSeat {
  stream_id: string;
  role: string | null;
  host: string | null;
  visibility: string | null;
  activity: 'working' | 'idle' | 'offline' | 'unknown';
  last_activity: string | null;
}

export interface WorkLaneAggregates {
  items_total?: number;
  items_completed?: number;
  items_dropped?: number;
  items_open?: number;
  items_unresolved?: number;
  ac_checked?: number | null;
  ac_total?: number | null;
  ac_members?: number;
  open_estimate_h?: WorkLaneEstimate | null;
  open_estimated?: number;
  estimate_complete?: boolean;
}

export interface WorkIndex {
  available: boolean;
  root_configured?: boolean;
  snapshot_at?: string | null;
  last_sweep_at?: string | null;
  error?: string | null;
}

export type WorkLaneGoalState = 'in_progress' | 'not_started' | 'done';
export interface WorkLaneWait {
  items: number;
  next_check: string;
}
/** A scheduled observation on a stored wait or a legacy blocked item. */
export interface WorkLaneExpectedWait {
  state: 'waiting' | 'due' | 'ended' | 'question' | 'unverified';
  until: string;
  reason: string;
  by: string | null;
  registered_at: string | null;
  ended_reason?: string | null;
}
export interface WorkLaneDefaultGoal {
  latest_update?: import('../services/workLanes').WorkLaneFeedRow | null;
  done_when?: string | null;
  eta_at?: string | null;
  state: WorkLaneGoalState;
  done: number;
  total: number;
  moving?: number;
  blocked?: number;
  /** Only legacy goals without a version include waits in the blocked count. */
  wait_projection_version?: number;
  waiting?: number;
  wait?: WorkLaneWait;
  working?: boolean;
  left_h?: number | null;
  progress_at?: string | null;
  summary_line?: string | null;
  recent?: WorkLaneRecent[];
}
export interface WorkLaneGoal extends WorkLaneDefaultGoal {
  goal_id: string;
  title: string;
  rank: number;
  target_date?: string;
  parked_at?: string;
  icon?: import('../services/laneIcons').LaneIconKey | null;
  /** Zero-based index in the lane's `goal_road`; present only while that road is valid. */
  pos?: number;
}

/** An on-hold lane. Absent means not parked; the lane state stays one of the accepted values. */
export interface WorkLaneParked {
  at: string | null;
  reason: string | null;
}

export interface WorkLane extends WorkLaneAggregates {
  latest_update?: import('../services/workLanes').WorkLaneFeedRow | null;
  updates_new?: number;
  activity?: WorkLaneActivity | null;
  external?: WorkLaneExternal;
  lane_id: string;
  project_id?: string;
  icon?: string | null;
  title: string;
  summary: string;
  /** Presented state; `done` never appears in the header list. */
  state: WorkLaneState;
  state_reason: string;
  blocker: string | null;
  owner_kind: WorkLaneOwnerKind | null;
  version: number;
  updated_at: string;
  first_admitted_at: string | null;
  done_at: string | null;
  accountable_thread_id?: string;
  executor?: { stream_id: string; generation: string } | null;
  lead: WorkLaneLead | null;
  visible_chat: WorkLaneVisibleChat;
  last_update: { update_id: string; kind: WorkLaneUpdateKind; event_id: number; ts: string } | null;
  members?: WorkLaneMember[];
  members_total?: number;
  goals?: WorkLaneGoal[];
  selected_goal?: WorkLaneGoal & { parked?: { at: string; reason: string } };
  goals_total?: number;
  default_goal?: WorkLaneDefaultGoal;
  detail_revision?: string;
  no_spec_reason?: string | null;
  freshness_at?: string | null;
  goal_classes?: string;
  goal_counts?: [number, number, number, number];
  /** Goals whose open work all waits; set only from the daemon's wait-aware view counts. */
  goal_waiting?: number;
  /** One class letter per named goal of the lane, in goal order, excluding the default goal. */
  goal_road?: string;
  /** Expected waits over the full membership; activity says whether they alone would have shown Blocked. */
  waiting?: WorkLaneWait & { activity?: string | null };
  parked?: WorkLaneParked;
  progress_at?: string | null;
  state_at?: string | null;
  recent?: WorkLaneRecent[];
}

export type WorkProject = { project_id: string; title: string; icon: import('../services/laneIcons').LaneIconKey; version: number | null; lanes: string[] };

export interface WorkLanesInventory {
  latest_update?: import('../services/workLanes').WorkLaneFeedRow | null;
  updates_new?: number;
  projects?: WorkProject[];
  lanes: WorkLane[];
  counts: { open: number; active: number; paused: number; blocked: number };
  truncated: boolean;
  generated_at: string;
  work_index?: WorkIndex;
}

export interface WorkLaneLogUpdate {
  update_id: string;
  spec_id?: string | null;
  kind: WorkLaneUpdateKind;
  event_id: string | number | null;
  created_at: string;
  ts: string;
  /** Null means the view must use kind/time metadata, not invented prose. */
  summary: string | null;
}

export interface WorkLaneLogEvent {
  event_id: string;
  created_at: string;
  operation: string;
  summary: string | null;
}

export interface WorkLaneSpecChange {
  event_id: string;
  created_at: string;
  spec_id: string;
  title: string;
  field: 'status' | 'ac' | 'estimate';
  before: string;
  after: string;
  obs_rev?: number;
}

export interface WorkLaneShow {
  lane_id: string;
  projection: WorkLane | null;
  members: WorkLaneMember[];
  members_total?: number;
  members_next?: string | null;
  recent?: WorkLaneRecent[];
  detail_revision?: string;
  work_index?: WorkIndex;
  updates: WorkLaneLogUpdate[];
  spec_changes: WorkLaneSpecChange[];
  /** Other audit events; item_change events are expanded in spec_changes. */
  events: WorkLaneLogEvent[];
  /** The lane's slices, only on a reply to `with_slices`; the service's order is kept. */
  slices?: import('../services/laneSlices').LaneSlices;
}

export interface WorkLaneShowOptions {
  members_limit?: number;
  members_after?: string;
  goal_id?: string;
  /** Ask for the lane's slices; sent only on a first page with no goal filter. */
  with_slices?: boolean;
}

export interface WorkLaneUpdate {
  update_id: string;
  lane_id: string;
  kind: WorkLaneUpdateKind;
  summary: string;
  source: { type: string; id: string; grouped_ids?: string[] };
  state: WorkLaneState | null;
  prior_state: WorkLaneState | null;
  owner_kind: WorkLaneOwnerKind | null;
  title: string;
  ts: string;
}

export type WorkLaneTap =
  | { action: 'open_chat'; stream_id: string }
  | { action: 'history'; stream_id: string; generation: string }
  | { action: 'unavailable' };
