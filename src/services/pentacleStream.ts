import { orderedDestination, takeSendTurn } from './sendOrder';
import { threadVideoTarget, hasChatVideo, matchesVideoEcho, decodeThreadRecord, threadRecordLookup, type ThreadRecordResult } from 'pentacle-chat-core';
import type { VideoRpc } from './operatorVideoUpload';
import type { OutboxVideo } from './outboxStore';
import { registeredDraftKey, threadAppendFrame, videoPair, videoThreadIntent } from './threadSendProtocol';
import { normalizeWorkLanesInventory, parseWorkLaneUpdatesReply, parseWorkLaneUpdatesRequest, type WorkLaneUpdatesRequest, type WorkLaneUpdatesReply } from 'pentacle-chat-core';
import { refreshChatTimeZone } from './chatTimeZone';
import { classifyWelcomeRange } from './clientProtocolRange';
import { uuid } from 'expo-modules-core';
import { getAppIdentity } from '../config/appIdentity';
import { observeSnoozedQuestionCards } from '../components/questions/questionCardStore';
import { accountLaneFeed } from '../components/lanes/useLaneUpdates';
import { isOpenDurableNotification, mergeCappedNotificationRead, mergeCompleteQuestionRead, type OpenQuestionRow } from './questionNotificationReads';
import { outboxStore, type OutboxEntry, type OutboxPhoto, type OutboxText, type ThreadOutboxIntent } from './outboxStore';
import { createThreadOpening, openingRefusal, type OpeningChange, type ThreadMedia, type ThreadOpening } from 'pentacle-chat-core';
import { isRecordRefusal, threadPhotoInput, threadTargetMatches } from './threadSendProtocol';
import { ThreadSendCoordinator } from './threadSendCoordinator';
import { confirmedThreadRequests, threadHistorySent } from './threadTurnPresentation';
import { invalidateThreadReview, matchesThreadQuestion, sameThreadQuestion, subscribeThreadReviewInvalidation, type ThreadQuestionBinding } from './threadStatusContext';
import { decodeThreadList, decodeThreadShow, decodeThreadTimeline, threadReadAccessDenied, threadShowRequest, decodeThreadAppend, decodeThreadAppendStatus, threadTimelineRequest, type ThreadLead, type ThreadShow } from './threadLedger';
import { THREAD_ARCHIVE, THREAD_RENAME, type threadArchiveRequest, type threadRenameRequest } from './threadManage';
import { THREAD_REPLACE, THREAD_REPLACE_DISMISS, type dismissReplaceRequest, type replaceRequest } from './threadReplace';

const THREAD_CHANGES: readonly unknown[] = [THREAD_RENAME, THREAD_ARCHIVE, THREAD_REPLACE, THREAD_REPLACE_DISMISS];
import {
  carryColdOutboxPreviews,
  earlierLocalMessageIds,
  hasObservedAuthoritativeUser,
  isEarlierLocalMessage,
  rememberColdRestoredFailure,
  resetColdOutboxPresentation,
  retireColdRestoredFailures,
} from './coldOutboxPresentation';
import type { ProcessedAsset } from './imageCapture';
import { acceptBlobChunk, newBlobFetchBudget, type BlobFetchBudget } from './blobFetchBudget';
import { useCallback, useSyncExternalStore } from 'react';
import { fromByteArray, toByteArray } from 'base64-js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { AppState, type AppStateStatus } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStoreWithSelector } from 'use-sync-external-store/shim/with-selector';
import { getAssistantStreamId } from '../config/local';
import { createHomeView, readHomeProfile, showHomeEvent, type PhoneState } from './homeProfile';
import { getDefaultPentacleWsUrl } from '../config/pentacle';
import { decodeThreadRead, logTelemetry, getHostTheme, parseServerEventTimeStrict, serverUserEchoMatchesAttachmentWrapper } from 'pentacle-chat-core';
import { buildDaemonQuestionAnswer } from './daemonQuestionAnswer';
import { TELEMETRY_EVENTS } from 'pentacle-chat-core';
import { applyScheduleLifecycle, replaceScheduledFromSnapshot, type RecurringEdit, type RecurringRule } from './recurringSchedules';
import * as harnessRuntime from '../utils/harnessRuntime';
import { MOBILE_TELEMETRY_EVENTS } from './mobileTelemetryEvents';
import { INITIAL_CHAT_FETCH_LIMIT } from './chatLoadTuning';
import {
  CHAT_BEHIND_SHOWN_AFTER_MS, chatRunFrom, confirmedSeq, holdCut, isNumberedRow, judgeNewestAnswer, newestReadPause, nextCut, noteInRun, selectChatBehind,
  WAITING_ROWS_MAX, WAITING_ROWS_SHOWN_AFTER_MS, type ChatBehindState, type ChatRun,
} from './chatRuns';
import {
  finalizeStreamEventsResponse,
  hasReusableStreamEventsCoverage,
  streamEventsWindowForPurpose,
  type StreamEventsFinalizerResult,
  type StreamEventsPendingToken,
} from './streamEventsCoverage';
import { SPAWN_PROVIDERS, validateSpawnCatalog, type SpawnCatalog, type SpawnProvider } from './spawnCatalog';
import { AccountStatusError, validateAccountStatus, type AccountStatus } from './accountStatus';
import { selectSendNowVersion, type SendNowStreamState } from './sendNowVersion';
import {
  isSecretViewFrame, matchesSecretViewReply, SECRET_REVEAL_CAPABILITY, SECRET_VIEW_RPC_PREFIX,
  type SecretViewCommand, type SecretViewDirectReply, type SecretViewFrame, type SecretViewReplyMatch,
} from './secretView/replies';
import { displayNow } from './secretView/displayClock';
import { keepSettledSecretViews } from './agentQuestionNotifications';
import {
  ATTACHMENT_UNREADABLE, DOCUMENT_UPLOAD_PURPOSE, documentRefusalText, DOCUMENTS_IN_THREAD, DOCUMENTS_UNAVAILABLE, isDocumentAsset, isDocumentEntry, OPERATOR_DOCUMENTS_CAPABILITY, operatorDocumentsEpoch,
  operatorDocumentsOffered, setOperatorDocumentsOffered,
} from './documentAttachments';
import { DOCUMENT_UPLOAD_PIECE_BYTES, driveDocumentEntry, rowAttachments } from './documentSend';
import { releaseStagedDocument } from './stagedDocuments';
import { refuseWhileSigningOut } from './signOut';
import {
  createOperatorAuthV2Hello,
  OPERATOR_AUTH_V2_PREFIX,
  OPERATOR_AUTH_V2_WELCOME_TIMEOUT_MS,
  parseOperatorAuthV2Envelope,
  type OperatorAuthV2Credential,
} from './operatorAuthV2';
export type { SpawnCatalog, SpawnProvider } from './spawnCatalog';
import {
  DELIVERY_UNCONFIRMED,
  NOT_SAVED,
  RECONNECT_REPLAY_MAX_AGE_MS,
  isPhotoOwnedSend,
  isVoiceOwnedSend,
  markDaemonRestartSurvivorsIndeterminate,
  markDaemonRestartNotificationResolvesIndeterminate,
  rearmOfflineQueuedSends,
  rearmNotificationResolveSurvivors,
  expireNotificationResolveSurvivors,
  eligibleNotificationResolveReplayIds,
  rekeyOptimisticSend,
  rotateOptimisticSendRequestId,
  type NotificationResolveSurvivor,
} from './reconnectReplay';
import {
  applyPentacleEvent,
  applyFetchedStreamEvents,
  replaceThreadOrigins,
  threadOriginSequence,
  decodeThreadOrigin,
  type ThreadOriginWithdrawal,
  applyPentacleMessageDuty,
  applyPentacleMessageSummary,
  selectCurrentTailEvents,
  applyPentacleLimits,
  applyPentacleHostsStats,
  applyPentacleUpdates,
  applyNotificationFrame,
  applyNotificationList,
  applyPentacleHostStatus,
  applyPentacleSessionSummary,
  applyPentacleSessionInventory,
  applyWorkLanesInventory,
  parseWorkLaneShow,
  applySnapshotWithOptimisticReconciliation,
  applyPentacleWorkingState,
  clearPentacleStreamDraft,
  clearPentacleTurn,
  initialPentacleStreamState,
  findMatchingCompositeQueuedOptimisticIds,
  optimisticMatchesServerUser,
  parseNotificationAnswerNotice,
  serverEventTime,
  OPTIMISTIC_INVENTORY_GRACE_MS,
  OPTIMISTIC_RECONCILE_WINDOW_MS,
  markOptimisticAckedByRequestId,
  markOptimisticDispatchedByRequestId,
  markOptimisticFailedByOptimisticId,
  markOptimisticFailedByRequestId,
  retryOptimisticSend as reduceRetryOptimisticSend,
  markOptimisticIndeterminateByRequestId,
  markOptimisticApprovalWaitingByRequestId,
  isApprovalPromptWaiting,
  recordOptimisticSendAcceptanceByRequestId,
  markOptimisticReturnedToPromptByOptimisticId,
  onReconnect,
  reconcileOptimisticSendWithServerEvent,
  isSystemEndOfTurnEvent,
  isReturnedToPromptUserEvent,
  fetchedCopyReplacesHeldRow,
  pruneOptimisticSend,
  selectSessionDetail,
  isPentacleAssistantCompositeSession,
  getSessionSendingState,
  sendOptimisticMessage as reduceSendOptimisticMessage,
  enqueueOptimisticMessage as reduceEnqueueOptimisticMessage,
  activateQueuedSends as reduceActivateQueuedSends,
  IDLE_TURN,
  mutatePentacleEventBuckets,
  peekEventsForStream,
  mergeProgressiveUpdate,
  endUncheckedWorking,
  UNCHECKED_WORKING_LIMIT_MS,
  retainedPentacleEventCost,
  selectPentacleDerivedEventIndex,
} from 'pentacle-chat-core';
import type {
  PentacleEvent,
  PentacleHostStatus,
  PentacleLimit,
  PentacleNotification,
  PentacleSpecStatusCapability,
  PentacleSessionDetail,
  PentacleSessionSummary,
  PentacleStreamState,
  PentacleTranscriptItem,
  PentacleUpdateMessage,
  TurnState,
  WorkingStateData,
  ChatAttachment,
  ThreadReadResponse,
  EventBucketCoverage,
  EventBucketRequestStatus,
  EventBucketRequestPurpose,
  EventBucketRequestWindow,
  PentacleEventBucket,
  PentacleSafeSummaryPreview,
  PentacleSendAcceptance,
  OptimisticSendState,
} from 'pentacle-chat-core';

export type DismissQuestionResult = {
  dismissed: boolean;
  textSubmitted: boolean;
};

export type SpawnSessionV2Result = {
  session: PentacleSessionSummary;
  requested?: Record<string, unknown>;
  resolved?: Record<string, unknown>;
  actual_launch?: Record<string, unknown>;
  resolution_source?: string;
  catalog_version?: string;
};

export class SpawnSessionError extends Error {
  errorCode: string;
  remediation?: string;
  supportedChoices?: unknown;

  constructor(errorCode: string, message: string, remediation?: string, supportedChoices?: unknown) {
    super(message);
    this.name = 'SpawnSessionError';
    this.errorCode = errorCode;
    this.remediation = remediation;
    this.supportedChoices = supportedChoices;
  }
}

export type InterruptConfirm = 'interrupted' | 'interrupt_unconfirmed' | 'not_working' | 'pane_unavailable' | 'coalesced';

export type InterruptSendResult = {
  interrupted: boolean;
  landed: boolean;
  confirm: InterruptConfirm;
  coalesced: boolean;
};

export class DismissQuestionError extends Error {
  errorCode: string;

  constructor(errorCode: string, message: string) {
    super(message);
    this.name = 'DismissQuestionError';
    this.errorCode = errorCode;
  }
}

export type PendingSessionCloseState = 'queued' | 'retrying' | 'accepted' | 'deferred' | 'cancelling' | 'exhausted' | 'failed';

export type PendingSessionClose = {
  streamId: string;
  host: string;
  sessionName: string;
  sessionGeneration?: string;
  intentId?: string;
  requestId: string;
  requestedAt: number;
  attempt: number;
  nextAttemptAt: number;
  state: PendingSessionCloseState;
  forceRequested?: boolean;
  errorCode?: string;
  errorMessage?: string;
};

export type CloseSessionResult = {
  closed: boolean;
  deferred: boolean;
  queued: boolean;
  intentId?: string;
  sessionGeneration?: string;
};

export class CloseSessionError extends Error {
  errorCode: string;
  workState?: unknown;

  constructor(errorCode: string, message: string, workState?: unknown) {
    super(message);
    this.name = 'CloseSessionError';
    this.errorCode = errorCode;
    this.workState = workState;
  }
}

/** Durable voice identity is prepared here, committed only by voiceTakeStore. */
export type VoiceOriginalRequest = {
  protocol: 'voice-v1'; logical_id: string; target: string; generation: string; sequence: number;
};
export type VoiceOperation = {
  version: 1; operation_id: string; origin_stream_id: string; origin_generation: string;
  operation_kind: 'voice_chat' | 'voice_answer'; client_build: string;
};
export type ChatRegistration = Readonly<{ threadId: string; streamId: string; generation: string; addressed?: true }>;
export type VoiceDispatchIntent = {
  registration?: ChatRegistration;
  version: 1; recordingId: string; sequence: number; streamId: string; originGeneration: string;
  serverIdentity: string; credentialId: string; optimisticId: string; requestId: string;
  msgId?: string; createdAt: number; originalRequest: VoiceOriginalRequest;
  payload: Record<string, unknown>; payloadSha256: string;
};
export type VoiceSendEvidence = {
  recordingId: string; requestId: string; streamId: string; generation: string;
  state: 'landed' | 'not_landed' | 'unknown'; source: 'send.result' | 'receipt' | 'user'; msgId?: string;
  /** Unknown only: an authenticated lookup found no receipt for this exact request. */
  absent?: true;
  /** Not landed only: the reason to show. */
  error?: string;
};
export type VoiceTransportSnapshot = {
  serverIdentity: string; credentialId: string | null; ready: boolean; inventoryFresh: boolean; authNeeded: boolean;
  scopeGeneration: number; socketGeneration: number; origins: readonly PentacleSessionSummary[];
  /** Why the service has not let this phone in. Absent once it has, and during a short reconnect. */
  hold?: 'refused' | 'waiting';
};
export type VoiceUploadAck = {
  protocol: 2; upload_id: string; next_offset: number; complete: boolean; blob_sha?: string; server_send?: boolean;
};
export type VoiceUploadRpc = {
  type: 'upload_blob_init'; protocol: 2; upload_id: string; total_bytes: number;
  sha256: string; mime: 'audio/mp4' | 'audio/wav'; voice_operation: VoiceOperation; send_mandate?: Record<string, unknown>;
} | {
  type: 'upload_blob_chunk'; protocol: 2; upload_id: string; offset: number;
  data_b64: string; chunk_sha256: string; final: boolean;
};

const VOICE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VOICE_SHA256 = /^[0-9a-f]{64}$/;
let videosOffered = false;
let videoEpoch = 0;
let outboundCommitSupported = false;
export const supportsOutboundCommit = () => outboundCommitSupported;
// A message from a thread names its agent when the service shows this. Every snapshot sets it, and
// sendRegistered writes nothing before the snapshot of its own connection.
const EXPECTED_CHAT_CAPABILITY = 'expected_chat_v1';
let expectedChatSupported = false;
// Operator documents (wave 2): offered only while the current connection's snapshot shows it.
export const supportsOperatorDocuments = operatorDocumentsOffered;
export type OutboundStatus = { state: string; milestones: Record<string, unknown>; display_text?: string };
export function getOutboundOperation(operationId: string): Promise<OutboundStatus> { return sendCommand({ type: 'outbound.get', operation_id: operationId }, 'outbound.get'); }
export function cancelOutboundOperation(operationId: string): Promise<{state: string}> { return sendCommand({ type: 'outbound.cancel', operation_id: operationId }, 'outbound.cancel'); }
let voiceScopeGeneration = 0;
let voiceLastOrigins = new Map<string, PentacleSessionSummary>();
let voiceCurrentOrigins = new Map<string, PentacleSessionSummary>();
const voiceClosedOrigins = new Map<string, string>();
let voiceOrigins: readonly PentacleSessionSummary[] = [];
let voiceSnapshotCache: VoiceTransportSnapshot | undefined;
const voiceIntents = new Map<string, { intent: VoiceDispatchIntent; json: string; scopeGeneration: number }>();
const voiceEvidence = new Map<string, VoiceSendEvidence>();
const voiceEvidenceListeners = new Set<(evidence: VoiceSendEvidence) => void>();
const voiceDispatches = new Map<string, Promise<VoiceSendEvidence>>();
const settledVoiceDispatches = new Set<string>();
const voiceReceiptWaiters = new Map<string, { promise: Promise<VoiceSendEvidence>; finish: (evidence: VoiceSendEvidence) => void }>();
// A canonical USER echo that arrived before landed proof is withheld from the row, then
// replayed once a send.result or receipt proves landing. Landed rows stay retirable by a later
// stamped echo, fetch or snapshot after the delivery owner forgets the intent.
const withheldVoiceEchoes = new Map<string, PentacleEvent>();
const landedVoiceOptimisticIds = new Set<string>();

function voiceError(code: string) { return Object.assign(new Error(code), { code }); }
function voiceJsonHash(value: unknown): string { return bytesToHex(sha256(utf8ToBytes(JSON.stringify(value)))); }
function freezeVoiceJson<T>(value: T): T {
  if (value && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freezeVoiceJson); }
  return value;
}
function cloneVoiceJson<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function voiceString(value: unknown, max: number): value is string {
  if (typeof value !== 'string') return false;
  const points = [...value];
  return points.length >= 1 && points.length <= max && points.every(point => {
    const code = point.codePointAt(0)!; return code < 0xD800 || code > 0xDFFF;
  });
}
function voiceServerIdentity(url: string): string {
  try { const parsed = new URL(url); return `${parsed.protocol}//${parsed.host}${parsed.pathname}`; }
  catch { return ''; }
}
function voiceConfiguredCredentialId(): string | null {
  try { return authToken?.startsWith(OPERATOR_AUTH_V2_PREFIX) ? parseOperatorAuthV2Envelope(authToken).credentialId : null; }
  catch { return null; }
}
export function voiceTransportSnapshot(): VoiceTransportSnapshot {
  const serverIdentity = voiceServerIdentity(wsUrl || getDefaultPentacleWsUrl());
  const credentialId = voiceConfiguredCredentialId();
  const inventoryFresh = sendInventoryGeneration === currentSocketGeneration;
  const authNeeded = !credentialId || serviceHold === 'refused' || /auth|credential|enroll|revoked|expired/i.test(state.lastError || '');
  const ready = !authNeeded && !!credentialId && !!serverIdentity && state.connected && !state.connecting
    && ws?.readyState === WebSocket.OPEN && inventoryFresh && voiceServerIdentity(ws.url) === serverIdentity;
  const prior = voiceSnapshotCache;
  if (prior && prior.serverIdentity === serverIdentity && prior.credentialId === credentialId
    && prior.ready === ready && prior.inventoryFresh === inventoryFresh && prior.authNeeded === authNeeded
    && prior.scopeGeneration === voiceScopeGeneration && prior.socketGeneration === currentSocketGeneration
    && prior.origins === voiceOrigins && prior.hold === serviceHold) return prior;
  voiceSnapshotCache = Object.freeze({ serverIdentity, credentialId, ready, inventoryFresh, authNeeded,
    scopeGeneration: voiceScopeGeneration, socketGeneration: currentSocketGeneration, origins: voiceOrigins, hold: serviceHold });
  return voiceSnapshotCache;
}
const HOME_REPLY_REFUSED = 'assistant_explicit_reply_unresolved';
/** The daemon takes a reply to one assistant line as an ordinary assistant message. Undefined without a session. */
export function homeReplyOffered(): boolean | undefined {
  const session = state.sessions.find(row => row.stream_id === getAssistantStreamId());
  return session && session.capabilities?.home_direct_reply_v1 === true;
}
/** With a question it is an answer, which needs no capability. */
const isHomeReply = (row: { reply_to_message_id?: unknown; reply_to_question_id?: unknown }) => !!row.reply_to_message_id && !row.reply_to_question_id;
/** Only the session list of this connection can say whether such a reply may leave. */
export function homeReplyGate(): 'open' | 'wait' | 'gone' {
  if (!voiceTransportSnapshot().ready) return 'wait';
  return homeReplyOffered() ? 'open' : 'gone';
}
export const homeReplyRefusal = () => Object.assign(new Error('The thread no longer takes replies from this chat.'), { code: HOME_REPLY_REFUSED });
/** Lane projections from an earlier connection are not current authorization evidence. */
export function threadLaneInventoryCurrent() {
  return voiceTransportSnapshot().ready && threadLaneInventoryGeneration === currentSocketGeneration;
}
export function useThreadLaneInventoryCurrent(): boolean {
  return useSyncExternalStore(subscribePentacleStream, threadLaneInventoryCurrent, () => false);
}
export function subscribeVoiceTransport(listener: () => void): () => void {
  return subscribePentacleStream(listener);
}
export function voiceOriginStatus(streamId: string, generation: string): 'available' | 'unavailable' | 'unverified' {
  if (!voiceString(generation, 128) || generation === 'assistant-composite-v1') return 'unverified';
  if (voiceClosedOrigins.get(streamId) === generation) return 'unavailable';
  const origin = voiceLastOrigins.get(streamId);
  if (!origin?.session_generation) return 'unverified';
  return origin.session_generation === generation ? 'available' : 'unavailable';
}
function rememberVoiceInventory(sessions: PentacleSessionSummary[]) {
  if (!voiceConfiguredCredentialId() || !state.connected || !ws
    || voiceServerIdentity(ws.url) !== voiceServerIdentity(wsUrl || getDefaultPentacleWsUrl())) return;
  voiceCurrentOrigins = new Map(sessions.map(row => [row.stream_id, row]));
  for (const row of sessions) {
    if (!voiceString(row.session_generation, 128)) continue;
    const copy = freezeVoiceJson(cloneVoiceJson(row));
    voiceLastOrigins.set(row.stream_id, copy);
    const status = (row as PentacleSessionSummary & { status?: string; closed_at?: unknown }).status;
    if (status === 'closed' || (row as PentacleSessionSummary & { closed_at?: unknown }).closed_at) {
      voiceClosedOrigins.set(row.stream_id, row.session_generation);
    }
  }
  voiceOrigins = Object.freeze([...voiceLastOrigins.values()]);
}
function rememberVoiceClose(message: Record<string, unknown>) {
  if (!['close.ok', 'close.already_closed', 'close.degraded'].includes(String(message.type)) || message.deferred === true) return;
  const pending = [...pendingSessionCloses.values()].find(row => row.requestId === message.request_id);
  if (!pending?.sessionGeneration || !voiceConfiguredCredentialId()) return;
  if (message.session_generation !== undefined && message.session_generation !== pending.sessionGeneration) return;
  voiceClosedOrigins.set(pending.streamId, pending.sessionGeneration);
  voiceOrigins = Object.freeze([...voiceLastOrigins.values()]);
  emit();
}
function resetVoiceScope() {
  resetColdOutboxPresentation();
  outboundCommitSupported = false;
  setOperatorDocumentsOffered(false);
  offerVideos(false);
  void synchronizeOutbox().catch(() => undefined);
  voiceScopeGeneration += 1;
  threadAccessById.clear();
  for (const entry of [...voiceIntents.values()]) voiceReceiptWaiters.get(entry.intent.requestId)?.finish(voiceUnknown(entry.intent));
  voiceIntents.clear(); voiceEvidence.clear(); voiceDispatches.clear(); settledVoiceDispatches.clear();
  withheldVoiceEchoes.clear(); landedVoiceOptimisticIds.clear();
  voiceLastOrigins = new Map(); voiceCurrentOrigins = new Map(); voiceClosedOrigins.clear();
  voiceOrigins = []; voiceSnapshotCache = undefined;
}
function voiceScopeMatches(intent: VoiceDispatchIntent): boolean {
  const scope = voiceTransportSnapshot();
  return intent.serverIdentity === scope.serverIdentity && intent.credentialId === scope.credentialId;
}
function requireVoiceOrigin(streamId: string, generation: string) {
  const scope = voiceTransportSnapshot();
  if (!scope.credentialId) throw voiceError('auth_needed');
  if (voiceOriginStatus(streamId, generation) === 'unavailable') throw voiceError('voice_origin_unavailable');
  if (!scope.ready) throw voiceError('voice_transport_not_ready');
  const origin = voiceCurrentOrigins.get(streamId);
  if (!origin || origin.session_generation !== generation || generation === 'assistant-composite-v1') throw voiceError('voice_origin_unverified');
  return origin;
}
function voiceOriginalRequest(recordingId: string, streamId: string, generation: string, sequence: number): VoiceOriginalRequest {
  if (!VOICE_UUID.test(recordingId) || !voiceString(streamId, 160) || !voiceString(generation, 128)
    || !Number.isInteger(sequence) || sequence < 1 || sequence > 1000) throw voiceError('invalid_voice_identity');
  return { protocol: 'voice-v1', logical_id: recordingId, target: streamId, generation, sequence };
}
function voiceRequestId(proof: VoiceOriginalRequest): string {
  return `voice-send-${voiceJsonHash([proof.logical_id, proof.target, proof.generation, proof.sequence]).slice(0, 40)}`;
}
export function validateVoiceDispatchIntent(value: unknown): value is VoiceDispatchIntent {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const intent = value as VoiceDispatchIntent;
    if (intent.version !== 1 || typeof intent.serverIdentity !== 'string' || !intent.serverIdentity
      || voiceServerIdentity(intent.serverIdentity) !== intent.serverIdentity || !VOICE_UUID.test(intent.credentialId)
      || !voiceString(intent.optimisticId, 256) || !Number.isSafeInteger(intent.createdAt) || intent.createdAt < 0) return false;
    if (intent.registration && (!intent.registration.threadId || intent.registration.streamId !== intent.streamId
      || intent.registration.generation !== intent.originGeneration)) return false;
    const proof = voiceOriginalRequest(intent.recordingId, intent.streamId, intent.originGeneration, intent.sequence);
    if (!intent.originalRequest || Object.keys(intent.originalRequest).sort().join(',') !== 'generation,logical_id,protocol,sequence,target'
      || Object.keys(proof).some(key => proof[key as keyof VoiceOriginalRequest] !== intent.originalRequest[key as keyof VoiceOriginalRequest])
      || intent.requestId !== voiceRequestId(proof)) return false;
    const payload = intent.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.type !== 'send'
      || payload.request_id !== intent.requestId || payload.operation_id !== intent.recordingId
      || !VOICE_SHA256.test(intent.payloadSha256) || voiceJsonHash(payload) !== intent.payloadSha256) return false;
    if (intent.msgId !== undefined) {
      if (intent.msgId !== intent.optimisticId || payload.msg_id !== intent.msgId || payload.stream_id !== intent.streamId
        || typeof payload.message !== 'string' || 'host' in payload || 'session_name' in payload || 'text' in payload) return false;
    } else if (payload.optimistic_id !== intent.optimisticId || !voiceString(payload.host, 160)
      || !voiceString(payload.session_name, 160) || typeof payload.text !== 'string' || 'msg_id' in payload || 'stream_id' in payload) return false;
    if (payload.attachments !== undefined && !Array.isArray(payload.attachments)) return false;
    if (payload.meta !== undefined && (!payload.meta || typeof payload.meta !== 'object' || Array.isArray(payload.meta))) return false;
    if (payload.reply_to_message_id !== undefined && (typeof payload.reply_to_message_id !== 'string' || !payload.reply_to_message_id)) return false;
    return true;
  } catch { return false; }
}
export function prepareVoiceDispatchIntent(args: {
  recordingId: string; sequence: number; streamId: string; originGeneration: string;
  text?: string; attachments?: ChatAttachment[]; meta?: PentacleEvent['meta']; operationId: string; replyToMessageId?: string;
  previousIntent?: VoiceDispatchIntent; registration?: ChatRegistration;
}): VoiceDispatchIntent {
  const proof = voiceOriginalRequest(args.recordingId, args.streamId, args.originGeneration, args.sequence);
  if (args.operationId !== args.recordingId) throw voiceError('invalid_voice_operation');
  const origin = requireVoiceOrigin(args.streamId, args.originGeneration);
  const scope = voiceTransportSnapshot();
  const prior = args.previousIntent;
  if (prior && (!validateVoiceDispatchIntent(prior) || !voiceScopeMatches(prior)
    || prior.recordingId !== args.recordingId || prior.streamId !== args.streamId || prior.originGeneration !== args.originGeneration
    || args.sequence !== prior.sequence + 1)) throw voiceError('invalid_voice_retry');
  const optimisticId = prior?.optimisticId || nextOptimisticId(args.streamId);
  const requestId = voiceRequestId(proof);
  const payload = prior ? { ...prior.payload, request_id: requestId } : {
    ...sendPayloadForSession(origin, { text: args.text ?? '', attachments: args.attachments, meta: args.meta, optimisticId,
      replyToMessageId: args.replyToMessageId }),
    operation_id: args.operationId, request_id: requestId,
  };
  const registration = prior ? prior.registration : args.registration;
  const intent: VoiceDispatchIntent = {
    ...(registration && { registration: { ...registration } }),
    version: 1, recordingId: args.recordingId, sequence: args.sequence, streamId: args.streamId,
    originGeneration: args.originGeneration, serverIdentity: scope.serverIdentity, credentialId: scope.credentialId!,
    optimisticId, requestId, ...(prior?.msgId || (!prior && isPentacleAssistantCompositeSession(origin)) ? { msgId: optimisticId } : {}),
    createdAt: prior?.createdAt ?? Date.now(), originalRequest: proof, payload: cloneVoiceJson(payload), payloadSha256: voiceJsonHash(payload),
  };
  if (!validateVoiceDispatchIntent(intent)) throw voiceError('invalid_voice_intent');
  return freezeVoiceJson(intent);
}
/** Complete the persisted text-free identity after legacy ASR without minting new ids. */
export function completeVoiceDispatchIntent(skeleton: VoiceDispatchIntent, text: string): VoiceDispatchIntent {
  const payload = { ...skeleton.payload, [skeleton.msgId ? 'message' : 'text']: text };
  return freezeVoiceJson({ ...skeleton, payload, payloadSha256: voiceJsonHash(payload) });
}
/** Call only after voiceTakeStore has atomically committed this exact intent. No frame is sent here. */
export function hydrateVoiceDispatchIntent(intent: VoiceDispatchIntent, serverDisplayText?: string): void {
  if (!validateVoiceDispatchIntent(intent)) throw voiceError('invalid_voice_intent');
  if (!voiceScopeMatches(intent)) throw voiceError('voice_scope_mismatch');
  const prior = state.optimisticSends?.[intent.optimisticId];
  const priorEntry = [...voiceIntents.values()].find(entry => entry.intent.optimisticId === intent.optimisticId);
  if (prior && !isVoiceOwnedSend(prior)) throw voiceError('invalid_voice_intent');
  if (priorEntry && priorEntry.intent.requestId !== intent.requestId) {
    if (intent.sequence !== priorEntry.intent.sequence + 1 || priorEntry.intent.recordingId !== intent.recordingId
      || priorEntry.intent.streamId !== intent.streamId || priorEntry.intent.originGeneration !== intent.originGeneration
      || priorEntry.intent.registration?.threadId !== intent.registration?.threadId
      || JSON.stringify({ ...priorEntry.intent.payload, request_id: intent.requestId }) !== JSON.stringify(intent.payload)) throw voiceError('invalid_voice_retry');
    voiceReceiptWaiters.get(priorEntry.intent.requestId)?.finish(voiceUnknown(priorEntry.intent));
    voiceIntents.delete(priorEntry.intent.requestId);
    voiceEvidence.delete(priorEntry.intent.requestId); voiceDispatches.delete(priorEntry.intent.requestId); settledVoiceDispatches.delete(priorEntry.intent.requestId);
  }
  const saved = freezeVoiceJson(cloneVoiceJson(intent));
  const existing = voiceIntents.get(intent.requestId);
  const json = JSON.stringify(saved);
  if (existing && existing.json !== json) throw voiceError('immutable_voice_intent');
  voiceIntents.set(intent.requestId, { intent: saved, json, scopeGeneration: voiceScopeGeneration });
  queuedOptimisticDispatchRequests.delete(intent.optimisticId);
  // The finisher's text fills the chat row without changing the durable intent.
  const text = String(saved.payload.message ?? saved.payload.text ?? '') || serverDisplayText || '';
  if (prior?.request_id === intent.requestId) {
    if (prior.text || !text) return;
    const event = peekEventsForStream(state, intent.streamId).find(row => row.client_origin && row.optimistic_id === intent.optimisticId);
    const updated = { ...state, optimisticSends: { ...state.optimisticSends, [intent.optimisticId]: { ...prior, text } } };
    setState(event ? mutatePentacleEventBuckets(updated, { type: 'optimistic-replace', streamId: intent.streamId,
      optimisticId: intent.optimisticId, event: { ...event, text } }) : updated);
    return;
  }
  const attachments = saved.payload.attachments as ChatAttachment[] | undefined;
  const replyToMessageId = saved.payload.reply_to_message_id as string | undefined;
  let next = prior ? pruneOptimisticSend(state, intent.optimisticId) : state;
  if (prior) next = mutatePentacleEventBuckets(next, { type: 'optimistic-remove', streamId: prior.stream_id, optimisticId: intent.optimisticId });
  next = reduceSendOptimisticMessage(next, {
    streamId: intent.streamId, optimisticId: intent.optimisticId, requestId: intent.requestId,
    text, createdAt: intent.createdAt,
    windowStartedAt: null, socketGeneration: currentSocketGeneration, ...(attachments?.length ? { attachments } : {}),
    ...(replyToMessageId ? { replyToMessageId } : {}),
  });
  const row = next.optimisticSends?.[intent.optimisticId];
  if (!row) throw voiceError('voice_hydration_failed');
  next = { ...next, optimisticSends: { ...next.optimisticSends, [intent.optimisticId]: { ...row, origin_generation: intent.originGeneration } } };
  const event = peekEventsForStream(next, intent.streamId).find(event => event.client_origin && event.optimistic_id === intent.optimisticId);
  if (event && saved.payload.meta) next = mutatePentacleEventBuckets(next, { type: 'optimistic-replace', streamId: intent.streamId,
    optimisticId: intent.optimisticId, event: { ...event, meta: saved.payload.meta as PentacleEvent['meta'] } });
  setState(next);
}
function activeVoiceIntent(requestId: unknown): VoiceDispatchIntent | undefined {
  if (typeof requestId !== 'string') return undefined;
  const entry = voiceIntents.get(requestId);
  return entry && entry.scopeGeneration === voiceScopeGeneration && voiceScopeMatches(entry.intent) ? entry.intent : undefined;
}
function voiceUnknown(intent: VoiceDispatchIntent, source: VoiceSendEvidence['source'] = 'receipt'): VoiceSendEvidence {
  return { recordingId: intent.recordingId, requestId: intent.requestId, streamId: intent.streamId,
    generation: intent.originGeneration, state: 'unknown', source, ...(intent.msgId ? { msgId: intent.msgId } : {}) };
}
function voiceGenerationMatches(intent: VoiceDispatchIntent, value: Record<string, unknown>): boolean {
  return ['generation', 'session_generation', 'origin_generation'].every(key => value[key] === undefined || value[key] === intent.originGeneration);
}
function voiceFrameMatches(intent: VoiceDispatchIntent, frame: Record<string, unknown>): boolean {
  if (frame.request_id !== intent.requestId || !voiceGenerationMatches(intent, frame)) return false;
  const streamId = frame.to_stream_id ?? frame.stream_id;
  if (streamId !== undefined ? streamId !== intent.streamId
    : !(frame.host === intent.payload.host && frame.session_name === intent.payload.session_name && typeof frame.host === 'string')) return false;
  const composite = frame.assistant_composite && typeof frame.assistant_composite === 'object' ? frame.assistant_composite as Record<string, unknown> : {};
  for (const value of [frame.optimistic_id, frame.msg_id, frame.message_id, composite.message_id]) {
    if (value !== undefined && value !== null && value !== intent.optimisticId) return false;
  }
  return true;
}
function voiceUserProof(intent: VoiceDispatchIntent, event: PentacleEvent): boolean {
  if (event.kind !== 'USER' || event.client_origin === true || event.stream_id !== intent.streamId || isReturnedToPromptUserEvent(event)) return false;
  const raw = event.raw ?? {};
  const record = event as unknown as Record<string, unknown>;
  if (!voiceGenerationMatches(intent, record) || !voiceGenerationMatches(intent, raw)) return false;
  const requests = [event.request_id, raw.request_id, raw.input_request_id].filter(value => value !== undefined && value !== null);
  if (!requests.length || requests.some(value => value !== intent.requestId)) return false;
  if (event.optimistic_id !== intent.optimisticId) return false;
  const receiptStates = [record.receipt_state, raw.receipt_state].filter(value => value !== undefined && value !== null);
  const deliveries = [record.receipt_delivery, raw.receipt_delivery].filter(value => value !== undefined && value !== null);
  if (receiptStates.some(value => value !== 'landed') || (!receiptStates.length && deliveries.some(value => value !== 'landed'))) return false;
  if (intent.msgId && (event.message_id !== intent.msgId || raw.assistant_composite !== true
    || raw.input_identity !== intent.msgId || raw.input_request_id !== intent.requestId)) return false;
  return true;
}
function publishVoiceEvidence(intent: VoiceDispatchIntent, evidence: VoiceSendEvidence): VoiceSendEvidence {
  const prior = voiceEvidence.get(intent.requestId);
  if (prior?.state === 'landed' || (prior?.state === 'not_landed' && evidence.state === 'unknown')) return prior;
  voiceEvidence.set(intent.requestId, evidence);
  if (evidence.state === 'landed') landedVoiceOptimisticIds.add(intent.optimisticId);
  voiceReceiptWaiters.get(intent.requestId)?.finish(evidence);
  for (const listener of voiceEvidenceListeners) listener(evidence);
  return evidence;
}
export function subscribeVoiceSendEvidence(listener: (evidence: VoiceSendEvidence) => void): () => void {
  voiceEvidenceListeners.add(listener); return () => { voiceEvidenceListeners.delete(listener); };
}
function applyVoiceSendFrame(frame: Record<string, unknown>, source: 'send.result' | 'receipt'): boolean {
  const intent = activeVoiceIntent(frame.request_id);
  if (!intent) return false;
  if (!voiceFrameMatches(intent, frame)) return true;
  const receiptState = frame.state ?? frame.receipt_state;
  // The service's answer to a send names this refusal in delivery and reason only.
  const changed = (receiptState ?? frame.delivery) === 'not_landed' ? agentChangedRefusal(frame.reason, intent.registration) : undefined;
  const outcome: VoiceSendEvidence['state'] = receiptState === 'not_landed' && frame.delivery === 'landed' ? 'unknown'
    : receiptState === 'landed' || frame.delivery === 'landed' ? 'landed'
      : receiptState === 'not_landed' || changed ? 'not_landed' : 'unknown';
  const evidence = publishVoiceEvidence(intent, { ...voiceUnknown(intent, source), state: outcome,
    ...(changed && { error: changed.code }) });
  // A landed voice send the provider queued reads Queued until its USER echo, like any other send.
  const reason = String(frame.reason ?? '');
  const queued = evidence.state === 'landed'
    && (frame.provider_queued === true || reason === 'provider_queued' || reason.endsWith(';provider_queued'));
  const accepted = recordOptimisticSendAcceptanceByRequestId(state, intent.requestId,
    { ...sendAcceptanceFromFrame(frame), ...(queued ? { provider_queued: true } : {}) });
  setState(evidence.state === 'landed' ? markOptimisticAckedByRequestId(accepted, intent.requestId, Date.now())
    : evidence.state === 'not_landed' ? markOptimisticFailedByRequestId(accepted, intent.requestId, 'not_landed', Date.now())
      : markOptimisticIndeterminateByRequestId(accepted, intent.requestId, Date.now()));
  if (evidence.state === 'landed') replayWithheldVoiceEcho(intent.optimisticId);
  settlePendingRequest(intent.requestId)?.resolve(evidence);
  return true;
}
function replayWithheldVoiceEcho(optimisticId: string) {
  const echo = withheldVoiceEchoes.get(optimisticId);
  withheldVoiceEchoes.delete(optimisticId);
  if (echo && state.optimisticSends?.[optimisticId]) setState(reconcileOptimisticSendWithServerEvent(state, optimisticId, echo));
}
function publishVoiceUser(event: PentacleEvent) {
  for (const { intent } of voiceIntents.values()) {
    if (!activeVoiceIntent(intent.requestId) || !voiceUserProof(intent, event)) continue;
    const proof = publishVoiceEvidence(intent, { ...voiceUnknown(intent, 'user'), state: 'landed' });
    settlePendingRequest(intent.requestId)?.resolve(proof);
  }
}
/** Generic reducer text matching cannot retire a durable voice attempt. */
function preserveUnprovedVoiceRows(before: PentacleStreamState, after: PentacleStreamState, events: PentacleEvent[]): PentacleStreamState {
  let next = after;
  for (const row of Object.values(before.optimisticSends ?? {})) {
    if (!isVoiceOwnedSend(row)) continue;
    const intent = activeVoiceIntent(row.request_id);
    if (!intent || voiceEvidence.get(row.request_id)?.state === 'landed' || events.some(event => voiceUserProof(intent, event))) continue;
    const priorEvent = peekEventsForStream(before, row.stream_id).find(event => event.client_origin && event.optimistic_id === row.optimistic_id);
    const echo = [...peekEventsForStream(after, row.stream_id), ...events].filter(event => event.kind === 'USER' && !event.client_origin
      && event.stream_id === row.stream_id && event.optimistic_id === row.optimistic_id).at(-1);
    if (echo) withheldVoiceEchoes.set(row.optimistic_id, echo);
    next = { ...next, optimisticSends: { ...next.optimisticSends, [row.optimistic_id]: row },
      optimisticByRequestId: { ...next.optimisticByRequestId, [row.request_id]: row.optimistic_id } };
    if (priorEvent) {
      const retained = peekEventsForStream(next, row.stream_id).filter(event => event.optimistic_id !== row.optimistic_id);
      next = mutatePentacleEventBuckets(next, { type: 'replace-stream', streamId: row.stream_id, events: [...retained, priorEvent] });
    }
  }
  return next;
}
export async function dispatchVoiceDispatchIntent(intent: VoiceDispatchIntent): Promise<VoiceSendEvidence> {
  if (!validateVoiceDispatchIntent(intent)) throw voiceError('invalid_voice_intent');
  const entry = voiceIntents.get(intent.requestId);
  if (!entry || entry.json !== JSON.stringify(intent)) throw voiceError('voice_intent_not_hydrated');
  if (!activeVoiceIntent(intent.requestId)) throw voiceError('voice_scope_mismatch');
  const confirmed = voiceEvidence.get(intent.requestId);
  if (confirmed?.state === 'landed') return confirmed;
  const prior = voiceDispatches.get(intent.requestId);
  if (prior) return prior;
  if (!intent.registration) requireVoiceOrigin(intent.streamId, intent.originGeneration);
  const promise = sendCommand<VoiceSendEvidence>(intent.payload, 'send', {
    requestId: intent.requestId, optimisticId: intent.optimisticId, registration: intent.registration,
    onSocketSent: (requestId, generation) => {
      if (!voiceEvidence.get(requestId) || voiceEvidence.get(requestId)?.state === 'unknown') {
        setState(markOptimisticDispatchedByRequestId(state, requestId, Date.now(), generation));
      }
    },
  }).then(result => result && typeof result === 'object' && ['landed', 'not_landed', 'unknown'].includes(result.state)
    ? result : voiceUnknown(intent, 'send.result')).catch(error => {
      if (chatRegistrationError(error?.code)) throw error;
      return voiceEvidence.get(intent.requestId) ?? voiceUnknown(intent, 'send.result');
    });
  voiceDispatches.set(intent.requestId, promise);
  void promise.then(() => { if (voiceDispatches.get(intent.requestId) === promise) settledVoiceDispatches.add(intent.requestId); },
    () => { if (voiceDispatches.get(intent.requestId) === promise) voiceDispatches.delete(intent.requestId); });
  return promise;
}
/**
 * Resend the identical hydrated intent after a lookup proved the daemon has no receipt for it.
 * The request ID never changes, so the daemon's exact-request claim (or the composite input
 * identity) coalesces a frame it already holds. A pending dispatch is returned, never doubled.
 */
export function redispatchVoiceDispatchIntent(intent: VoiceDispatchIntent): Promise<VoiceSendEvidence> {
  const prior = voiceDispatches.get(intent.requestId);
  if (prior && !settledVoiceDispatches.has(intent.requestId)) return prior;
  const known = voiceEvidence.get(intent.requestId);
  if (known && known.state !== 'unknown') return Promise.resolve(known);
  voiceDispatches.delete(intent.requestId); settledVoiceDispatches.delete(intent.requestId);
  return dispatchVoiceDispatchIntent(intent);
}
export function queryVoiceDispatchReceipt(intent: VoiceDispatchIntent): Promise<VoiceSendEvidence> {
  if (!validateVoiceDispatchIntent(intent) || !activeVoiceIntent(intent.requestId)
    || voiceIntents.get(intent.requestId)?.json !== JSON.stringify(intent)) return Promise.reject(voiceError('voice_intent_not_hydrated'));
  if (!voiceTransportSnapshot().ready) return Promise.resolve(voiceUnknown(intent));
  const existing = voiceReceiptWaiters.get(intent.requestId);
  if (existing) return existing.promise;
  const landed = voiceEvidence.get(intent.requestId);
  if (landed?.state === 'landed') return Promise.resolve(landed);
  let finish!: (evidence: VoiceSendEvidence) => void;
  const promise = new Promise<VoiceSendEvidence>(resolve => {
    const timer = setTimeout(() => finish(voiceUnknown(intent)), RPC_TIMEOUT_MS);
    finish = evidence => {
      clearTimeout(timer);
      voiceReceiptWaiters.delete(intent.requestId);
      if (receiptQueryInFlight?.requestId === intent.requestId) receiptQueryInFlight = null;
      const queued = queuedReceiptQueries.findIndex(item => item.requestId === intent.requestId);
      if (queued >= 0) queuedReceiptQueries.splice(queued, 1);
      resolve(evidence); drainReceiptQueryQueue();
    };
  });
  voiceReceiptWaiters.set(intent.requestId, { promise, finish });
  queuedReceiptQueries.push({ toStreamId: intent.streamId, requestId: intent.requestId, originalRequest: intent.originalRequest });
  drainReceiptQueryQueue();
  return promise;
}
/**
 * Discard an unproven take: drop its optimistic row so no stale Sending bubble
 * outlives the take. A withheld canonical echo means delivery happened, so it is shown instead.
 */
export function discardVoiceOptimisticSend(intent: VoiceDispatchIntent): void {
  if (voiceEvidence.get(intent.requestId)?.state === 'landed' || landedVoiceOptimisticIds.has(intent.optimisticId)) return;
  if (withheldVoiceEchoes.has(intent.optimisticId)) { replayWithheldVoiceEcho(intent.optimisticId); return; }
  const optimistic = state.optimisticSends?.[intent.optimisticId];
  if (!optimistic || optimistic.request_id !== intent.requestId) return;
  let next = pruneOptimisticSend(state, intent.optimisticId);
  next = mutatePentacleEventBuckets(next, { type: 'optimistic-remove', streamId: optimistic.stream_id, optimisticId: intent.optimisticId });
  if (next.workingByStream?.[optimistic.stream_id]?.optimisticId === intent.optimisticId) next = clearPentacleTurn(next, optimistic.stream_id);
  setState(next);
  restoreSummaryAfterDiscard(optimistic.stream_id, optimistic.text);
}
export function forgetVoiceDispatchIntent(intent: VoiceDispatchIntent): void {
  voiceReceiptWaiters.get(intent.requestId)?.finish(voiceUnknown(intent));
  voiceIntents.delete(intent.requestId); voiceEvidence.delete(intent.requestId); voiceDispatches.delete(intent.requestId);
  settledVoiceDispatches.delete(intent.requestId);
  queuedOptimisticDispatchRequests.delete(intent.optimisticId);
}

export type SendResponseClass = 'send.result' | 'send.error';

type RetryTelemetryContext = {
  streamId: string;
  priorOptimisticId: string;
  priorRequestId: string;
  currentOptimisticId: string;
  currentRequestId: string;
};

export class ExplicitSendRejectionError extends Error {
  readonly responseClass: SendResponseClass;
  readonly errorCode: string;

  constructor(responseClass: SendResponseClass, errorCode: string, message: string) {
    super(message);
    this.name = 'ExplicitSendRejectionError';
    this.responseClass = responseClass;
    this.errorCode = errorCode;
  }
}

function closeSessionErrorFromMessage(message: Record<string, unknown>) {
  const detail = message.error && typeof message.error === 'object'
    ? message.error as Record<string, unknown>
    : undefined;
  const scalarError = typeof message.error === 'string' ? message.error : undefined;
  return new CloseSessionError(
    String(detail?.code || message.error_code || scalarError || 'close_failed'),
    String(detail?.message || scalarError || message.error_code || 'Close failed'),
    message.work_state,
  );
}

// The v2 daemon emits `close.failed` (e.g. `{reason: 'ssh_unreachable'}`) when it cannot
// reach the host. Carry the reason as the error code so classification can recognise a
// non-transient offline failure instead of letting the promise time out.
function closeFailedErrorFromMessage(message: Record<string, unknown>) {
  const reason = typeof message.reason === 'string' ? message.reason : undefined;
  const scalarError = typeof message.error === 'string' ? message.error : undefined;
  return new CloseSessionError(
    reason || String(message.error_code || 'close_failed'),
    String(scalarError || message.detail || reason || 'Close failed'),
    message.work_state,
  );
}

const RECONNECT_STEPS_MS = [1000, 2000, 5000, 10000, 30000];
const PRE_OPEN_CONNECT_TIMEOUT_MS = 10_000;
const RPC_TIMEOUT_MS = 30_000;
const PENDING_CLOSE_STORAGE_KEY = 'pentacle-mobile:pending-session-closes:v1';
const PENDING_CLOSE_TTL_MS = 10 * 60_000;
const PENDING_CLOSE_BACKOFF_MS = [1000, 2000, 4000, 8000, 16_000, 30_000] as const;
// How long a pending-close row survives absence from broadcast inventories before absence is
// accepted as closure. A closed session is simply dropped from the daemon's session_summaries —
// there is no tombstone frame — but so is a live one whose host misses a single LivePaneWatcher
// tick (chat_streamd._evict_inactive_summaries), so bare absence is not proof of closure. Held at
// parity with the reducer's OPTIMISTIC_INVENTORY_GRACE_MS, which exists for the same class of
// transient omission on the send side; named separately because this clock measures how long the
// stream has been missing, not how old the record is.
const PENDING_CLOSE_ABSENCE_GRACE_MS = OPTIMISTIC_INVENTORY_GRACE_MS;
const PING_INTERVAL_MS = 15_000;
const WATCHDOG_NO_FRAME_MS = PING_INTERVAL_MS * 2;
const FOCUSED_HEARTBEAT_INTERVAL_MS = 1_500;
const FOCUSED_PROBE_TIMEOUT_MS = 4_500;
// Opening a busy chat can issue a 300-event history refetch whose first frame
// takes longer than the normal dead-socket window. Only that request kind gets
// the lenient window; a pending send must still surface as ambiguous promptly.
const FOCUSED_HISTORY_PROBE_TIMEOUT_MS = 6_000;
const FOCUSED_INTERACTION_PROBE_DEBOUNCE_MS = 500;
const FOREGROUND_PROBE_TIMEOUT_MS = 2_000;
const FOREGROUND_RESYNC_DEBOUNCE_MS = 250;
const DISCONNECT_BANNER_GRACE_MS = 1_500;
const FOCUSED_STREAM_REFETCH_LIMIT = 300;
// This is the actual first-paint window: intent prefetch populates the
// transcript before navigation, so keep it aligned with the measured mount
// window instead of timing a smaller, unchanged payload.
const INTENT_PREFETCH_FETCH_LIMIT = INITIAL_CHAT_FETCH_LIMIT;
const INTENT_PREFETCH_MAX_QUEUE = 8;
const INTENT_PREFETCH_CONCURRENCY = 2;
const STREAM_EVENTS_CHUNK_LIMIT = 8;
const FOCUSED_LIVE_EVENT_BATCH_LIMIT = 32;
const BACKGROUND_LIVE_EVENT_BATCH_LIMIT = 1200;
const POST_OPTIMISTIC_LIVE_EVENT_BATCH_LIMIT = 8;
const FOCUSED_LIVE_EVENT_BATCH_DELAY_MS = 120;
const BACKGROUND_LIVE_EVENT_BATCH_DELAY_MS = 240;

export type StreamOpenEntrySource = 'list-settle' | 'press-in' | 'notification' | 'search' | 'cold-jump';

type StreamEventsRequestPurpose = EventBucketRequestPurpose;

type StreamEventsRequestOptions = {
  purpose?: StreamEventsRequestPurpose;
  entrySource?: StreamOpenEntrySource;
  /** Asked for waiting rows alone: no read of 300 follows, unless a press or an opening of the chat joins it. */
  background?: boolean;
};

// Remember which history request the Home mount saw when it joined a focused read.
// A later, independent history request owns its own result.
type SharedHomeMount = {
  history: PentacleEventBucket['request'];
  reader?: ReturnType<typeof homeReader>;
};

type StreamEventsInFlight = {
  homeMount?: SharedHomeMount;
  promise: Promise<PentacleEvent[]>;
  limit?: number;
  purpose: StreamEventsRequestPurpose;
  entrySource?: StreamOpenEntrySource;
  background?: boolean;
};

type PrefetchQueueEntry = {
  streamId: string;
  entrySource: StreamOpenEntrySource;
  enqueuedAt: number;
};

let eventFlowDiagnostics: typeof import('pentacle-chat-core') | null = null;
let summaryFlowDiagnostics: typeof import('./pentacleSummaryFlowDiagnostics') | null = null;
if (process.env.EXPO_PUBLIC_HARNESS === '1') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  eventFlowDiagnostics = require('pentacle-chat-core');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  summaryFlowDiagnostics = require('./pentacleSummaryFlowDiagnostics');
}

type PendingRequest = {
  threadAccess?: ThreadAccess;
  voiceUploadId?: string;
  blobBudget?: BlobFetchBudget;
  resolve: (value: any) => void;
  reject: (reason?: unknown) => void;
  timeout: ReturnType<typeof setTimeout> | null;
  generation: number;
  socket: WebSocket;
  requestPrefix: string;
  notificationReadVersion?: number;
  openQuestionReadNumber?: number;
  timeoutMs: number;
  optimisticId?: string;
  retryOnOptimisticIdConflict?: boolean;
  retryTelemetry?: RetryTelemetryContext;
  streamEvents?: PentacleEvent[];
  assistantOrigins?: OriginRead;
  heldPublicationChunk?: boolean;
  repeatPairedPage?: () => Promise<PentacleEvent[]>;
  // The phone's own count of older reads was at the service's limit when this one was sent.
  olderReadAtLimit?: boolean;
  awaitingAssistantInventory?: boolean;
  streamEventsStreamId?: string;
  streamEventsPurpose?: StreamEventsRequestPurpose;
  streamEventsLimit?: number;
  // The newest row taken into the chat when a newest read was sent, or once the chat was decided after that.
  streamEventsNumber?: number;
  // The chat's session generation at asking, what each piece of the answer named, and whether a piece was ignored.
  streamEventsSessionGeneration?: string;
  streamEventsUnlisted?: boolean;
  streamEventsNamedGenerations?: string[];
  streamEventsPieceIgnored?: boolean;
  // The chat's cuts when an older page was asked.
  streamEventsCuts?: number;
  streamEventsEntrySource?: StreamOpenEntrySource;
  streamEventsHadResumeCursor?: boolean;
  streamEventsWindow?: EventBucketRequestWindow;
  streamEventsBefore?: number | null;
  streamEventsFirst?: number;
};

type CurrentTailReducerOptions = {
  requestedStreamId: string;
  mode: 'current-tail';
  ingressSource: string;
};

type CurrentTailApplyOutcome = {
  acceptedEvents?: PentacleEvent[];
  rejectedStreamIds?: readonly string[];
};

let ws: WebSocket | null = null;
let currentSocketGeneration = 0;
let notificationMutationVersion = 0;
let helloNotificationVersion = 0;
let sentOpenQuestionRead = 0;
let latestOpenQuestionRead = 0;
const notificationVersions = new Map<string, number>();
const notificationChangedAfter = (version: number) => (id: string) => (notificationVersions.get(id) ?? 0) > version;
function rememberNotificationChange(id: string) {
  if (id) notificationVersions.set(id, ++notificationMutationVersion);
}
function applyLiveNotification(record: PentacleNotification) {
  rememberNotificationChange(record.notification_id);
  setState(applyNotificationFrame(state, record));
}

let snapshotReceivedGeneration: number | null = null;
let socketOpenedAt: number | null = null;
let sendInventoryGeneration: number | null = null;
let threadLaneInventoryGeneration: number | null = null;
// The connection whose snapshot advertised the lane updates feed. `workLaneUpdatesSupported` is the
// last known answer, which keeps an open list on screen; requests need this connection's own.
let laneUpdatesConfirmedGeneration: number | null = null;
let reconnectAttempt = 0;
// A refusal of this phone, or a drop or missing greeting that has lasted. The first snapshot or
// another account ends either; a wait never replaces a refusal.
let serviceHold: VoiceTransportSnapshot['hold'];
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let preOpenConnectTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let activeHeartbeatIntervalMs: number | null = null;
let foregroundProbeTimer: ReturnType<typeof setTimeout> | null = null;
let foregroundResyncTimer: ReturnType<typeof setTimeout> | null = null;
let disconnectBannerTimer: ReturnType<typeof setTimeout> | null = null;
let subscribers = 0;
let authToken: string | null = null;
let wsUrl: string | null = null;
let deferredConnectTimer: ReturnType<typeof setTimeout> | null = null;
let harnessTokenReadyConnectPending = false;
let resumePendingAfterClose = false;
let harnessForcedReconnectIssued = false;
let harnessForcedHistoryFetchFailureIssued = false;
let pendingReconnectSurvivorGeneration: number | null = null;
export type VideoReceipt = 'landed' | 'not_landed' | 'absent' | 'unknown';
type SendReceiptLookup = { toStreamId: string; requestId: string; handoff?: true; originalRequest?: VoiceOriginalRequest;
  finishVideo?: (result: VideoReceipt) => void };
let receiptQueryInFlight: SendReceiptLookup | null = null;
// Of this connection: the requests tapped for Retry or written, those without a receipt, the chats whose newest history was read.
const attempted = new Set<string>(), withoutReceipt = new Set<string>(), historyRead = new Set<string>();
const queuedReceiptQueries: SendReceiptLookup[] = [];
let lastFrameReceivedAt = monotonicNowMs();
let awaitingPongSince: number | null = null;
let pendingForegroundProbe = false;
let focusedStreamId: string | null = null;
let lastAppState: AppStateStatus = AppState.currentState ?? 'active';
let lastFocusedInteractionProbeAt = 0;
let livenessCloseGeneration: number | null = null;
let livenessCloseErrorMessage = 'Pentacle stream disconnected';
let pendingDisconnectBannerGeneration: number | null = null;
let harnessSilentHalfOpenActive = false;
let harnessSilentHalfOpenGeneration: number | null = null;
let harnessSilentHalfOpenDropCount = 0;

// Screenshot-harness offline flag. Strictly gated on
// EXPO_PUBLIC_SCREENSHOT_HARNESS so production bundles dead-code every read
// (the constant folds to `undefined === '1'` → false). When true the stream
// never opens a real WebSocket and reconnect is a no-op, so seeded fixture
// state is never wiped by the token-load reconnect path. See
// src/harness/screenshotHarness.ts for the bootstrap that flips it.
let harnessOffline = false;

const listeners = new Set<() => void>();

// optimistic_send_stuck_after_daemon_restart_2026_09: a photo row whose upload
// leg has not landed keeps a re-upload closure (over the already-compressed
// staged asset) for the process lifetime of the optimistic unit, so Retry
// re-drives upload+send without re-picking. Entries die with the row — pruned
// once the optimistic_id leaves optimisticSends (landed, cancelled, rekeyed) —
// and never persist across app restarts.
const uploadRetryByOptimisticId = new Map<string, () => Promise<ChatAttachment[]>>();
// A message with a document that the outbox does not hold yet keeps its files with
// its row: Retry admits the same files, and a discarded row releases them.
const documentAdmissions = new Map<string, ProcessedAsset[]>();

function pruneUploadRetries(next: PentacleStreamState) {
  if (!uploadRetryByOptimisticId.size) return;
  for (const optimisticId of uploadRetryByOptimisticId.keys()) {
    const row = next.optimisticSends?.[optimisticId];
    if (!row || row.status === 'cancelled') uploadRetryByOptimisticId.delete(optimisticId);
  }
}

export function hasRetainedUploadForRetry(optimisticId: string): boolean {
  return uploadRetryByOptimisticId.has(optimisticId);
}
const assetFrameListeners = new Set<(message: Record<string, unknown>) => void>();
const pendingRequests = new Map<string, PendingRequest>();
// A queued row is eligible for automatic reconnect dispatch only after the
// caller has actually attempted its wire dispatch. This prevents reconnect
// from forwarding local attachment placeholders while an upload is pending.
const queuedOptimisticDispatchRequests = new Set<string>();
// A failure the phone decides by itself, like the two of the send row. The service has refused nothing.
const NOT_CONNECTED = 'Pentacle stream is not connected';
const CHAT_REPLACED = 'Originating chat is unavailable or has been replaced.';
// Request IDs the service refused. Only these need a new one for the next Retry.
const refusedSendRequests = new Map<string, { landed: boolean }>();
// notification_answer_replay_asymmetry §A — pending notification-answer resolves,
// keyed by notification_id, that must survive a transport cut and auto-replay once
// per reconnect generation exactly like a message send. The reducer's optimisticSends
// only tracks chat sends, so resolves get their own mobile-owned registry with the
// same survivor semantics (see reconnectReplay.ts). Each entry carries the built
// wire payload and a stable request_id reused across replays (§A "same request_id").
type PendingNotificationResolve = NotificationResolveSurvivor & {
  args: ResolveNotificationArgs;
  payload: Record<string, unknown>;
  request_id: string;
};
let pendingNotificationResolves: Record<string, PendingNotificationResolve> = {};
const pendingFetchBlobChunks = new Map<string, string[]>();
const pendingSessionCloses = new Map<string, PendingSessionClose>();
const pendingCloseInFlight = new Map<string, Promise<CloseSessionResult>>();
// streamId -> when it first went missing from an inventory on the CURRENT socket generation.
// Deliberately in-memory: a cold start has no trustworthy absence history, and hydration
// reconciles against a fresh inventory anyway.
const pendingCloseAbsentSince = new Map<string, number>();
let pendingCloseHydrated = false;
let pendingCloseHydrationPromise: Promise<void> | null = null;
let pendingClosePersistence: Promise<void> = Promise.resolve();
let pendingCloseRetryTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCloseInventoryGeneration: number | null = null;
const lastEventSeqByStream = new Map<string, number>();
const lastLiveBatchSeqByStream = new Map<string, number>();
const lastLiveBatchKindByStream = new Map<string, string>();
let lastLiveBatchGlobalSeq: number | undefined;
let lastLiveBatchGlobalKind: string | undefined;
const harnessPendingLiveSeqCounts = new Map<number, number>();
let harnessPendingLiveCount = 0;
let harnessMaxAppliedLiveSeq = 0;
let harnessMaxReceivedLiveSeq = 0;
type HarnessAllChatsCohort = {
  bindingKey: string;
  streamPrefix: string;
  streamIndexWidth: number;
  generation: number;
  sessionCount: number;
  setupEventCount: number;
  eventCount: number;
  burstSize: number;
};
type HarnessAppliedBurstIdentity = [streamId: string, daemonSeq: number];
const NO_HARNESS_APPLIED_BURST_IDENTITIES: HarnessAppliedBurstIdentity[] = [];
let harnessAllChatsCohort: HarnessAllChatsCohort | null = null;
let harnessAllChatsAppliedIdentities: Set<string> | null = null;
let harnessAllChatsAdmissionBindingByEvent: Map<PentacleEvent, string> | null = null;
let harnessAllChatsVerifiedThrough = 0;
const promptedPendingOptimisticSignatureByStream = new Map<string, string>();
const postOptimisticDrainByStream = new Set<string>();
const optimisticCountersByStream = new Map<string, number>();
const optimisticQuestionAnswers = new Map<string, { notificationId?: string; questionId?: string }>();
const streamSliceCache = new Map<string, PentacleStreamSlice>();
const streamEventsInFlight = new Map<string, StreamEventsInFlight>();
const streamEventsResumeBeforeByStream = new Map<string, number>();
// Evidence belongs to the current resume position. Missing means a drag can try.
const olderHistory = new Map<string, false | { generation?: string; connection: number }>();
const chatRuns = new Map<string, ChatRun & { generation?: string }>();
// Readers on the older rows of a chat. While there is one, no cut takes rows out.
const chatReaders = new Map<string, number>();
// Chats that hold more than the limit only because someone reads them.
const readerExpanded = new Set<string>();
// Rows on their way into the store: one that the limit takes out at once was never held.
let arrivingRows: readonly PentacleEvent[] = [];
// Chats whose waiting rows still have to move them in the list of chats, a batch window at a time.
const summariesDue = new Set<string>();
let summaryTimer: ReturnType<typeof setTimeout> | null = null;
// The chat whose rows a cut is taking out: that alone does not end its run.
let cutChat: string | undefined;
// Chats whose waiting rows need a read, and those reads on their way. Nothing pushes one out.
const decidingReads = new Set<string>();
let activeDecidingReads = 0;
const PREFETCH_COVERAGE_FRESH_MS = 5 * 60 * 1000;
const intentPrefetchQueue = new Map<string, PrefetchQueueEntry>();
const deferredIntentPrefetches = new Map<string, {
  entrySource: StreamOpenEntrySource;
  promise: Promise<PentacleEvent[]>;
}>();
const streamOpenEntrySources = new Map<string, StreamOpenEntrySource>();
let activeIntentPrefetches = 0;
let keptWorkingTimer: ReturnType<typeof setTimeout> | null = null;
let waitingTextTimer: ReturnType<typeof setTimeout> | null = null;
let deferredStreamEventsTimer: ReturnType<typeof setTimeout> | null = null;
const deferredStreamEventBatches: Array<{
  events: PentacleEvent[];
  source: string;
  currentTailOptions?: CurrentTailReducerOptions;
}> = [];
let liveStreamEventsTimer: ReturnType<typeof setTimeout> | null = null;
let liveStreamEventBatch: PentacleEvent[] = [];
let liveImmediateApplyReason = '';
const harnessPersistedEventSeqKeys = new Set<string>();
const deferredBackgroundLiveEventsByStream = new Map<string, PentacleEvent[]>();

let state: PhoneState = initialPentacleStreamState;
const homeView = createHomeView();
// Send now version (see sendNowVersion.ts): bumped when a Send now budget is created or removed.
let sendNowVersion = 0;
let sendNowChanged = false;
let hostedDashboardPolicy: unknown = null;
// Never persisted with catalog or session state. Opening reads the current
// connection's value and validates it immediately before invoking the browser.
export function getHostedDashboardPolicy(): unknown {
  return state.connected && !state.connecting ? hostedDashboardPolicy : null;
}
// Screens that offer or open dashboards redraw when the value above changes: on hello, on reset and as the connection changes.
const hostedDashboardPolicyListeners = new Set<() => void>();
let publishedHostedDashboardPolicy: unknown = null;
function publishHostedDashboardPolicy() {
  const next = getHostedDashboardPolicy();
  if (next === publishedHostedDashboardPolicy) return;
  publishedHostedDashboardPolicy = next;
  hostedDashboardPolicyListeners.forEach(listener => listener());
}
export function subscribeHostedDashboardPolicy(listener: () => void): () => void {
  hostedDashboardPolicyListeners.add(listener);
  return () => { hostedDashboardPolicyListeners.delete(listener); };
}
export type ConsentConnection = {scope: string; host_id: string; credential_id: string; generation: number};
let consentHostId = '';
let consentProtocolSupported = false;
let socketPhoneCredentialId: string | null = null;
let secretRevealSupported = false;
export function consentConnection(): ConsentConnection | null {
  if (!state.connected || state.connecting || !consentProtocolSupported || !consentHostId ||
      !authToken?.startsWith(OPERATOR_AUTH_V2_PREFIX)) return null;
  try {
    return phoneApprovalConnection(parseOperatorAuthV2Envelope(authToken).credentialId);
  } catch { return null; }
}
function phoneApprovalConnection(credentialId: string): ConsentConnection {
  return {scope: JSON.stringify([urlHost(ws?.url || connectionUrls()[0] || ''), consentHostId, credentialId]),
    host_id: consentHostId, credential_id: credentialId, generation: currentSocketGeneration};
}
export function secretViewConnection(): ConsentConnection | null {
  return state.connected && !state.connecting && secretRevealSupported && consentHostId &&
      socketPhoneCredentialId && ws?.readyState === WebSocket.OPEN
    ? phoneApprovalConnection(socketPhoneCredentialId) : null;
}
export function isSecretViewConnectionCurrent(expected: ConsentConnection): boolean {
  const live = secretViewConnection();
  return !!live && live.generation === expected.generation && live.scope === expected.scope &&
    live.host_id === expected.host_id && live.credential_id === expected.credential_id;
}
function resetConsentConnection() {
  consentProtocolSupported = false;
  consentHostId = '';
  socketPhoneCredentialId = null;
  secretRevealSupported = false;
  pendingSecretViewReply?.finish(null);
}

type PendingSecretViewReply = {
  match: SecretViewReplyMatch;
  connection: ConsentConnection;
  socket: WebSocket;
  deadline: number;
  finish: (reply: SecretViewDirectReply | null) => void;
};
let pendingSecretViewReply: PendingSecretViewReply | undefined;
let nextSecretViewRpc = 0;

// The originating socket, abort signal or deadline settles this volatile RPC.
export function sendSecretViewCommand(
  command: SecretViewCommand, connection: ConsentConnection, signal: AbortSignal, deadline: number,
): Promise<SecretViewDirectReply | null> {
  const socket = ws;
  if (!socket || pendingSecretViewReply || !isSecretViewConnectionCurrent(connection) || signal.aborted ||
      !Number.isFinite(deadline) || deadline <= Date.now()) {
    return Promise.resolve(null);
  }
  const request_id = `${SECRET_VIEW_RPC_PREFIX}${connection.generation}-${++nextSecretViewRpc}`;
  return new Promise((resolve) => {
    const cancel = () => finish(null);
    // The challenge limits sending, not delivery of an already committed receipt.
    const replyDeadline = command.type === 'secret.reveal' ? Date.now() + RPC_TIMEOUT_MS : deadline;
    const timer = setTimeout(cancel, Math.min(replyDeadline - Date.now(), RPC_TIMEOUT_MS));
    function finish(reply: SecretViewDirectReply | null) {
      if (pendingSecretViewReply?.match.request_id !== request_id) return;
      pendingSecretViewReply = undefined;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      resolve(reply);
    }
    pendingSecretViewReply = {
      socket, connection, deadline: replyDeadline, finish,
      match: {
        request_id,
        verb: command.type,
        question_id: command.question_id,
        credential_id: connection.credential_id,
        challenge_id: command.type === 'secret.reveal' ? command.challenge_id : undefined,
      },
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      socket.send(JSON.stringify({ ...command, request_id }));
    } catch {
      cancel();
    }
  });
}

// The RPC deadline is checked on the epoch clock. The reply carries the display clock reading.
function settleSecretViewReply(message: SecretViewFrame, socket: WebSocket, arrivedAt: number, receivedAt: number) {
  const pending = pendingSecretViewReply;
  if (!pending || pending.socket !== socket || !isSecretViewConnectionCurrent(pending.connection)) return;
  if (arrivedAt >= pending.deadline) {
    pending.finish(null);
  } else if (matchesSecretViewReply(message, pending.match)) {
    pending.finish({ frame: message, receivedAt });
  }
}
function resetHostedDashboardPolicy() { hostedDashboardPolicy = null; publishHostedDashboardPolicy(); }

function monotonicNowMs() {
  return globalThis.performance?.now?.() ?? 0;
}

function emitIntentPrefetchTelemetry(
  name: (typeof MOBILE_TELEMETRY_EVENTS)[keyof typeof MOBILE_TELEMETRY_EVENTS],
  data: Record<string, unknown>,
) {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime.isArmed()) return;
  logTelemetry(name as Parameters<typeof logTelemetry>[0], data);
}

function normalizeEntrySource(source?: StreamOpenEntrySource): StreamOpenEntrySource {
  return source || 'cold-jump';
}

function rememberStreamOpenEntrySource(streamId: string, source?: StreamOpenEntrySource) {
  const trimmed = String(streamId || '').trim();
  if (!trimmed) return;
  streamOpenEntrySources.set(trimmed, normalizeEntrySource(source));
}

function hasReusablePrefetchCoverage(streamId: string, requiredLimit = INTENT_PREFETCH_FETCH_LIMIT) {
  return hasReusableStreamEventsCoverage(state.eventBucketsByStream?.[streamId], {
    purpose: 'prefetch',
    generation: currentSocketGeneration,
    limit: requiredLimit,
    before: null,
    now: Date.now(),
  });
}

export type StreamEventsLoadState = {
  currentGenerationComplete: boolean;
  fresh: boolean;
  requestStatus: EventBucketRequestStatus;
};

const EMPTY_STREAM_EVENTS_LOAD_STATE: StreamEventsLoadState = Object.freeze({
  currentGenerationComplete: false,
  fresh: false,
  requestStatus: 'idle',
});

/** Bucket-authoritative load state for session mounts; no screen-local fetched flags. */
export function selectStreamEventsLoadState(
  snapshot: PentacleStreamState,
  streamId: string,
): StreamEventsLoadState {
  const bucket = snapshot.eventBucketsByStream?.[streamId];
  const coverage = bucket?.coverageByWindow?.history ?? bucket?.coverage;
  const request = bucket?.requestsByWindow?.history ?? bucket?.request;
  if (!coverage && !request) return EMPTY_STREAM_EVENTS_LOAD_STATE;
  const currentGenerationComplete = coverage?.complete === true && coverage.generation === currentSocketGeneration;
  const fresh = hasReusableStreamEventsCoverage(bucket, {
    purpose: 'mount-fetch',
    generation: currentSocketGeneration,
    limit: INITIAL_CHAT_FETCH_LIMIT,
    before: null,
    now: Date.now(),
  });
  return {
    currentGenerationComplete,
    fresh,
    requestStatus: request?.status ?? 'idle',
  };
}

export function sameStreamEventsLoadState(
  left: StreamEventsLoadState,
  right: StreamEventsLoadState,
) {
  return left.currentGenerationComplete === right.currentGenerationComplete &&
    left.fresh === right.fresh &&
    left.requestStatus === right.requestStatus;
}

export function markPentacleStreamRendered(streamId: string) {
  const trimmed = String(streamId || '').trim();
  if (!trimmed || !state.eventBucketsByStream?.[trimmed]) return;
  setState(mutatePentacleEventBuckets(state, {
    type: 'touch',
    streamId: trimmed,
    source: 'render',
  }));
}

function drainIntentPrefetchQueue() {
  while (activeIntentPrefetches < INTENT_PREFETCH_CONCURRENCY && intentPrefetchQueue.size > 0) {
    const entries = Array.from(intentPrefetchQueue.values());
    const entry = entries[entries.length - 1];
    if (!entry) return;
    intentPrefetchQueue.delete(entry.streamId);
    if (hasReusablePrefetchCoverage(entry.streamId)) {
      emitIntentPrefetchTelemetry(MOBILE_TELEMETRY_EVENTS.INTENT_PREFETCH_SESSION_DEDUP_SKIP, {
        stream_id: entry.streamId,
        entry_source: entry.entrySource,
      });
      continue;
    }
    activeIntentPrefetches += 1;
    const focusedAtStart = focusedStreamId;
    emitIntentPrefetchTelemetry(MOBILE_TELEMETRY_EVENTS.INTENT_PREFETCH_STARTED, {
      stream_id: entry.streamId,
      entry_source: entry.entrySource,
      fetch_limit: INTENT_PREFETCH_FETCH_LIMIT,
      queue_depth: intentPrefetchQueue.size,
      active_count: activeIntentPrefetches,
    });
    void requestStreamEvents(entry.streamId, INTENT_PREFETCH_FETCH_LIMIT, {
      purpose: 'prefetch',
      entrySource: entry.entrySource,
    })
      .then(() => {
        if (focusedAtStart !== entry.streamId && focusedStreamId !== entry.streamId) {
          emitIntentPrefetchTelemetry(MOBILE_TELEMETRY_EVENTS.INTENT_PREFETCH_LATE_MERGED, {
            stream_id: entry.streamId,
            entry_source: entry.entrySource,
            focused_at_start: focusedAtStart,
            focused_now: focusedStreamId,
          });
        }
      })
      .catch(() => undefined)
      .finally(() => {
        activeIntentPrefetches = Math.max(0, activeIntentPrefetches - 1);
        drainIntentPrefetchQueue();
      });
  }
}

function streamEventsInFlightKey(streamId: string, purpose: StreamEventsRequestPurpose) {
  return `${streamId}\u0000${streamEventsWindowForPurpose(purpose)}`;
}

function compatibleStreamEventsInFlight(streamId: string, purpose: StreamEventsRequestPurpose) {
  const candidate = streamEventsInFlight.get(streamEventsInFlightKey(streamId, purpose));
  return candidate &&
    streamEventsWindowForPurpose(candidate.purpose) === streamEventsWindowForPurpose(purpose)
    ? candidate
    : undefined;
}

function coalescableStreamEventsInFlight(streamId: string, purpose: StreamEventsRequestPurpose, limit?: number) {
  if (purpose === 'mount-fetch') {
    const compatible = compatibleStreamEventsInFlight(streamId, purpose);
    return compatible?.limit === limit ? compatible : undefined;
  }
  if (purpose === 'older-page') return undefined;
  const compatible = compatibleStreamEventsInFlight(streamId, purpose);
  const sufficient = (candidate: StreamEventsInFlight | undefined) => (
    candidate && (limit === undefined || (candidate.limit !== undefined && candidate.limit >= limit))
  );
  if (sufficient(compatible)) return compatible;
  if (purpose === 'manual') return undefined;
  return undefined;
}

function enqueueIntentPrefetch(streamId: string, entrySource: StreamOpenEntrySource, shouldDrain = true) {
  const trimmed = String(streamId || '').trim();
  if (!trimmed) return;
  rememberStreamOpenEntrySource(trimmed, entrySource);
  if (hasReusablePrefetchCoverage(trimmed)) {
    emitIntentPrefetchTelemetry(MOBILE_TELEMETRY_EVENTS.INTENT_PREFETCH_SESSION_DEDUP_SKIP, {
      stream_id: trimmed,
      entry_source: entrySource,
    });
    return;
  }
  const inFlight = coalescableStreamEventsInFlight(trimmed, 'prefetch', INTENT_PREFETCH_FETCH_LIMIT);
  if (inFlight) {
    inFlight.background = false;
    emitIntentPrefetchTelemetry(MOBILE_TELEMETRY_EVENTS.INTENT_PREFETCH_COALESCED, {
      stream_id: trimmed,
      entry_source: entrySource,
      coalesced_with: inFlight.purpose,
    });
    void inFlight.promise.catch(() => undefined);
    return;
  }
  const undersizedInFlight = compatibleStreamEventsInFlight(trimmed, 'prefetch');
  if (undersizedInFlight) {
    const previous = deferredIntentPrefetches.get(trimmed);
    deferredIntentPrefetches.set(trimmed, {
      entrySource,
      promise: undersizedInFlight.promise,
    });
    if (previous?.promise !== undersizedInFlight.promise) {
      void undersizedInFlight.promise.catch(() => undefined).finally(() => {
        const deferred = deferredIntentPrefetches.get(trimmed);
        if (deferred?.promise !== undersizedInFlight.promise) return;
        deferredIntentPrefetches.delete(trimmed);
        enqueueIntentPrefetch(trimmed, deferred.entrySource);
      });
    }
    return;
  }
  if (intentPrefetchQueue.has(trimmed)) {
    intentPrefetchQueue.delete(trimmed);
  }
  intentPrefetchQueue.set(trimmed, {
    streamId: trimmed,
    entrySource,
    enqueuedAt: Date.now(),
  });
  while (intentPrefetchQueue.size > INTENT_PREFETCH_MAX_QUEUE) {
    const oldest = intentPrefetchQueue.values().next().value as PrefetchQueueEntry | undefined;
    if (!oldest) break;
    intentPrefetchQueue.delete(oldest.streamId);
    emitIntentPrefetchTelemetry(MOBILE_TELEMETRY_EVENTS.INTENT_PREFETCH_SUPERSEDED_DROPPED, {
      stream_id: oldest.streamId,
      entry_source: oldest.entrySource,
      reason: 'queue_bound',
    });
  }
  emitIntentPrefetchTelemetry(MOBILE_TELEMETRY_EVENTS.INTENT_PREFETCH_ENQUEUED, {
    stream_id: trimmed,
    entry_source: entrySource,
    queue_depth: intentPrefetchQueue.size,
  });
  if (shouldDrain) drainIntentPrefetchQueue();
}

export function prefetchSettledStreams(streamIds: string[], entrySource: StreamOpenEntrySource = 'list-settle') {
  const wanted = new Set(streamIds.map((streamId) => String(streamId || '').trim()).filter(Boolean));
  for (const entry of Array.from(intentPrefetchQueue.values())) {
    if (wanted.has(entry.streamId)) continue;
    intentPrefetchQueue.delete(entry.streamId);
    emitIntentPrefetchTelemetry(MOBILE_TELEMETRY_EVENTS.INTENT_PREFETCH_SUPERSEDED_DROPPED, {
      stream_id: entry.streamId,
      entry_source: entry.entrySource,
      reason: 'superseded_visibility',
    });
  }
  for (const streamId of deferredIntentPrefetches.keys()) {
    if (!wanted.has(streamId)) deferredIntentPrefetches.delete(streamId);
  }
  for (const streamId of wanted) {
    enqueueIntentPrefetch(streamId, entrySource, false);
  }
  drainIntentPrefetchQueue();
}

export function prefetchStreamEvents(streamId: string, entrySource: StreamOpenEntrySource = 'press-in') {
  enqueueIntentPrefetch(streamId, entrySource);
}

export function markStreamOpenIntent(streamId: string, entrySource: StreamOpenEntrySource) {
  rememberStreamOpenEntrySource(streamId, entrySource);
}

export function consumeStreamOpenEntrySource(streamId: string): StreamOpenEntrySource {
  const trimmed = String(streamId || '').trim();
  if (!trimmed) return 'cold-jump';
  const source = streamOpenEntrySources.get(trimmed) || 'cold-jump';
  streamOpenEntrySources.delete(trimmed);
  return source;
}

function clearForegroundProbeTimer() {
  if (foregroundProbeTimer) {
    clearTimeout(foregroundProbeTimer);
    foregroundProbeTimer = null;
  }
}

function isAppActive() {
  return lastAppState === 'active';
}

function isFocusedForeground() {
  return !!focusedStreamId && isAppActive();
}

function usesFocusedFastLiveness() {
  return isFocusedForeground() && !String(focusedStreamId || '').startsWith('mock-host:');
}

function desiredHeartbeatIntervalMs() {
  return usesFocusedFastLiveness() ? FOCUSED_HEARTBEAT_INTERVAL_MS : PING_INTERVAL_MS;
}

function clearHeartbeatTimer() {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
  activeHeartbeatIntervalMs = null;
}

function recordInboundFrame() {
  lastFrameReceivedAt = monotonicNowMs();
  awaitingPongSince = null;
  clearForegroundProbeTimer();
}

function normalizeInterruptResult(message: Record<string, unknown>): InterruptSendResult {
  const rawConfirm = message.confirm;
  const confirm: InterruptConfirm =
    rawConfirm === 'interrupted' ||
    rawConfirm === 'interrupt_unconfirmed' ||
    rawConfirm === 'not_working' ||
    rawConfirm === 'pane_unavailable' ||
    rawConfirm === 'coalesced'
      ? rawConfirm
      : 'interrupted';
  return {
    interrupted: typeof message.interrupted === 'boolean' ? message.interrupted : confirm !== 'not_working',
    landed: typeof message.landed === 'boolean' ? message.landed : confirm === 'interrupted',
    confirm,
    coalesced: typeof message.coalesced === 'boolean' ? message.coalesced : confirm === 'coalesced',
  };
}

type StreamSliceOptions = {
  visibleCount?: number | 'all';
  includeDraft?: boolean;
  showToolActions?: boolean;
  showTurnDuration?: boolean;
  earlierLocalScope?: string;
};

export type PentacleConnectionSlice = {
  connected: boolean;
  connecting: boolean;
};

/**
 * Deliberately small first-frame selector. It must stay independent from
 * transcript/detail derivation so route focus can paint a shell before the
 * InteractionManager releases the expensive list work.
 */
export type PentacleSessionShellSlice = {
  connected: boolean;
  connecting: boolean;
  session: PentacleSessionSummary | null;
  retainedRows: number;
  request: EventBucketRequestStatus;
  preview: PentacleSafeSummaryPreview | null;
};

const EMPTY_SESSION_SHELL_SLICE: PentacleSessionShellSlice = Object.freeze({
  connected: false,
  connecting: false,
  session: null,
  retainedRows: 0,
  request: 'idle',
  preview: null,
});

const sessionShellSliceCache = new Map<string, {
  connected: boolean;
  connecting: boolean;
  session: PentacleSessionSummary | null;
  bucket: PentacleEventBucket | undefined;
  optimisticSends: PentacleStreamState['optimisticSends'];
  value: PentacleSessionShellSlice;
}>();

export type PentacleStreamSlice = {
  connecting: boolean;
  hasHydrated?: boolean;
  session: PentacleSessionSummary | null;
  detail: PentacleSessionDetail | null;
  hasOlderHistoryPage: boolean;
  confirmedOlderHistoryPage?: boolean;
  specStatuses: PentacleSpecStatusCapability[];
  workingState?: WorkingStateData;
  turn: TurnState;
  sending: boolean;
  sendingImmediate: boolean;
  earlierLocalMessageIds?: ReadonlySet<string>;
  earlierLocalScope?: string;
  earlierLocalRows?: readonly PentacleTranscriptItem[];
  returnedToPromptDraft?: {
    optimisticId: string;
    text: string;
  };
};

const EMPTY_STREAM_SLICE: PentacleStreamSlice = Object.freeze({
  connecting: false,
  hasHydrated: false,
  session: null,
  detail: null,
  hasOlderHistoryPage: false,
  specStatuses: [],
  workingState: undefined,
  turn: IDLE_TURN,
  sending: false,
  sendingImmediate: false,
});

const streamActions = Object.freeze({
  sendMessage: sendPentacleMessage,
  takeSteerNotTaken,
  sendTurn,
  enqueueTurn,
  dispatchQueuedSendsByOptimisticId,
  flushQueuedSends,
  interruptSend,
  canSendQueuedNow,
  isQueuedSendNowPending,
  sendQueuedNow,
  replaceOptimisticAttachments,
  appendOptimisticUserMessage,
  beginOptimisticQuestionAnswer,
  queueOptimisticQuestionAnswer,
  discardOptimisticQuestionAnswer,
  markOptimisticFailed,
  retainUploadForRetry,
  retryOptimisticSend,
  discardFailedOptimisticSend,
  spawnSession: spawnPentacleSession,
  spawnSessionV2: spawnPentacleSessionV2,
  getSpawnCatalog,
  getAccountStatus,
  renameSession: renamePentacleSession,
  closeSession: closePentacleSession,
  retryPendingClose: retryPendingSessionClose,
  cancelPendingClose: cancelPendingSessionClose,
  forcePendingClose: forcePendingSessionClose,
  clearDraft: clearPentacleDraft,
  reconnect: reconnectPentacleStream,
  registerPushToken: registerPentaclePushToken,
  listNotifications,
  resolveNotification,
  answerPrompt: answerDaemonPrompt,
  snoozePrompt: snoozeDaemonPrompt,
  secretPut,
  dismissQuestion,
  persistLegacyAnswer,
  readThread: readPentacleThread,
  prefetchStreamEvents,
  prefetchSettledStreams,
  markStreamOpenIntent,
});

// Emit coalescing: a single inbound frame can drive several setState() calls
// (e.g. chat.event flushes the live batch AND applies the event). Without
// coalescing each one notifies subscribers, so the chat-list selector re-derives
// multiple times per frame under daemon-v2 volume. runCoalescedEmit() defers the
// notify to one flush at the end of the synchronous frame; nested frames flush
// only at the outermost boundary; a frame that changed nothing flushes nothing.
let emitDepth = 0;
let emitPending = false;

let pendingHarnessLiveApplyTiming: { startedAt: number; data: Record<string, unknown> } | null = null;

function flushPendingHarnessLiveApplyTiming(): void {
  const pending = pendingHarnessLiveApplyTiming;
  if (!pending) return;
  pendingHarnessLiveApplyTiming = null;
  emitHarnessUiTrace('live_apply_timing', {
    ...pending.data,
    set_state_ms: Math.round((monotonicNowMs() - pending.startedAt) * 10) / 10,
  });
}

function queueHarnessLiveApplyTiming(startedAt: number, data: Record<string, unknown>): void {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime.isArmed()) return;
  pendingHarnessLiveApplyTiming = { startedAt, data };
}

function emitListeners(path: 'direct' | 'coalesced') {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime.isArmed()) {
    listeners.forEach((listener) => listener());
    return;
  }
  const listenerMs: number[] = [];
  const startedAt = monotonicNowMs();
  listeners.forEach((listener) => {
    const listenerStartedAt = monotonicNowMs();
    listener();
    listenerMs.push(Math.round((monotonicNowMs() - listenerStartedAt) * 10) / 10);
  });
  emitHarnessUiTrace('store_listener_timing', {
    path,
    listener_count: listenerMs.length,
    listener_ms: listenerMs,
    total_ms: Math.round((monotonicNowMs() - startedAt) * 10) / 10,
    events_count: state.events.length,
  });
}

function emit() {
  if (emitDepth > 0) {
    emitPending = true;
    return;
  }
  emitListeners('direct');
  flushPendingHarnessLiveApplyTiming();
}

function runCoalescedEmit<T>(fn: () => T): T {
  emitDepth += 1;
  try {
    return fn();
  } finally {
    emitDepth -= 1;
    if (emitDepth === 0 && emitPending) {
      emitPending = false;
      emitListeners('coalesced');
  flushPendingHarnessLiveApplyTiming();
    }
    flushPendingHarnessLiveApplyTiming();
  }
}

type CloseAwareSessionSummary = PentacleSessionSummary & {
  created_at?: string;
  session_generation?: string;
  close_pending?: boolean;
  close_intent_id?: string;
  pending_close?: PendingSessionClose;
};

function pendingCloseFromUnknown(value: unknown): PendingSessionClose | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<PendingSessionClose>;
  if (
    typeof row.streamId !== 'string' || !row.streamId ||
    typeof row.host !== 'string' || !row.host ||
    typeof row.sessionName !== 'string' || !row.sessionName ||
    typeof row.requestId !== 'string' || !row.requestId ||
    typeof row.requestedAt !== 'number' || !Number.isFinite(row.requestedAt) ||
    typeof row.attempt !== 'number' || !Number.isInteger(row.attempt) || row.attempt < 0 ||
    typeof row.nextAttemptAt !== 'number' || !Number.isFinite(row.nextAttemptAt) ||
    !['queued', 'retrying', 'accepted', 'deferred', 'cancelling', 'exhausted', 'failed'].includes(String(row.state))
  ) return null;
  return { ...row } as PendingSessionClose;
}

function withPendingClosePresentation(next: PentacleStreamState): PentacleStreamState {
  let changed = false;
  const sessions = next.sessions.map((session) => {
    const closeAware = session as CloseAwareSessionSummary;
    const pending = pendingSessionCloses.get(session.stream_id);
    if (pending) {
      if (closeAware.pending_close === pending) return session;
      changed = true;
      return { ...session, pending_close: pending } as PentacleSessionSummary;
    }
    if (!closeAware.pending_close) return session;
    const { pending_close: _pendingClose, ...rest } = closeAware;
    changed = true;
    return rest as PentacleSessionSummary;
  });
  return changed ? { ...next, sessions } : next;
}

function refreshPendingClosePresentation() {
  setState(withPendingClosePresentation(state));
}

function persistPendingSessionCloses() {
  const payload = JSON.stringify({ version: 1, records: [...pendingSessionCloses.values()] });
  pendingClosePersistence = pendingClosePersistence
    .catch(() => undefined)
    .then(() => AsyncStorage.setItem(PENDING_CLOSE_STORAGE_KEY, payload));
  return pendingClosePersistence;
}

function ensurePendingSessionClosesHydrated() {
  if (pendingCloseHydrated) return Promise.resolve();
  if (pendingCloseHydrationPromise) return pendingCloseHydrationPromise;
  pendingCloseHydrationPromise = AsyncStorage.getItem(PENDING_CLOSE_STORAGE_KEY)
    .then((serialized) => {
      if (!serialized) return;
      const parsed = JSON.parse(serialized) as { version?: number; records?: unknown[] };
      if (parsed.version !== 1 || !Array.isArray(parsed.records)) return;
      for (const value of parsed.records) {
        const pending = pendingCloseFromUnknown(value);
        if (pending) pendingSessionCloses.set(pending.streamId, pending);
      }
    })
    .catch(() => undefined)
    .then(() => {
      pendingCloseHydrated = true;
      pendingCloseHydrationPromise = null;
      const now = Date.now();
      let changed = false;
      for (const [streamId, pending] of pendingSessionCloses) {
        if (pending.state === 'deferred' || pending.state === 'accepted' || pending.state === 'failed') continue;
        if (now - pending.requestedAt < PENDING_CLOSE_TTL_MS) continue;
        pendingSessionCloses.set(streamId, {
          ...pending,
          state: 'exhausted',
          nextAttemptAt: 0,
          errorCode: 'retry_exhausted',
          errorMessage: 'Automatic delete retries expired after 10 minutes.',
        });
        changed = true;
      }
      refreshPendingClosePresentation();
      schedulePendingCloseRetry();
      if (changed) void persistPendingSessionCloses();
    });
  return pendingCloseHydrationPromise;
}

function sessionGeneration(session: PentacleSessionSummary | undefined) {
  const closeAware = session as CloseAwareSessionSummary | undefined;
  return String(closeAware?.session_generation || closeAware?.created_at || '') || undefined;
}

function pendingCloseRetryDelay(attempt: number) {
  return PENDING_CLOSE_BACKOFF_MS[Math.min(Math.max(0, attempt), PENDING_CLOSE_BACKOFF_MS.length - 1)];
}

// An unreachable host / failed close is a settled, honest failure — not a transport hiccup —
// so it must never enter the retry loop that a timeout previously produced.
const NON_TRANSIENT_CLOSE_CODES = ['ssh_unreachable', 'host_offline', 'close_failed'];

function isTransientCloseError(error: unknown) {
  if (error instanceof CloseSessionError) {
    if (NON_TRANSIENT_CLOSE_CODES.includes(error.errorCode)) return false;
    return ['session_working', 'daemon_unavailable', 'session_unreachable', 'request_timeout'].includes(error.errorCode);
  }
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  return message.includes('not connected') || message.includes('disconnected') || message.includes('timed out');
}

function isTerminalCloseError(error: unknown) {
  return error instanceof CloseSessionError && error.errorCode === 'close_protected';
}

function pendingCloseErrorFields(error: unknown, host?: string) {
  if (error instanceof CloseSessionError) {
    // An unreachable host is offline, not a transient transport failure. Relabel it with an
    // honest, host-named message and a stable `host_offline` code the row copy keys on.
    if (error.errorCode === 'ssh_unreachable' || error.errorCode === 'host_offline') {
      const label = host ? getHostTheme(host).label : '';
      return {
        errorCode: 'host_offline',
        errorMessage: `${label || 'The host'} is offline`,
      };
    }
    return {
      errorCode: error.errorCode,
      errorMessage: error.errorCode === 'session_working'
        ? 'Session is still working; delete will retry automatically.'
        : error.message,
    };
  }
  return {
    errorCode: 'transport_unavailable',
    errorMessage: error instanceof Error ? error.message : String(error || 'Delete request failed'),
  };
}

function schedulePendingCloseRetry() {
  if (pendingCloseRetryTimer) {
    clearTimeout(pendingCloseRetryTimer);
    pendingCloseRetryTimer = null;
  }
  if (
    !pendingCloseHydrated || !ws || ws.readyState !== WebSocket.OPEN ||
    pendingCloseInventoryGeneration !== currentSocketGeneration
  ) return;
  const now = Date.now();
  const due = [
    ...[...pendingSessionCloses.values()]
      .filter((pending) => pending.state === 'queued' || pending.state === 'retrying')
      .map((pending) => pending.nextAttemptAt || now),
    // Absence deadlines ride the same timer: without one, a genuinely closed row would sit until
    // some unrelated later broadcast happened to arrive.
    ...[...pendingCloseAbsentSince.values()].map((absentAt) => absentAt + PENDING_CLOSE_ABSENCE_GRACE_MS),
  ];
  if (!due.length) return;
  pendingCloseRetryTimer = setTimeout(() => {
    pendingCloseRetryTimer = null;
    void finalizeAbsentPendingCloses().then(drainPendingSessionCloses);
  }, Math.max(0, Math.min(...due) - now));
}

/**
 * Removes pending-close rows whose grace has run out while still absent.
 *
 * Reached only with the socket open on the current inventory generation — the only state in
 * which absence means anything — because schedulePendingCloseRetry arms the timer under that
 * guard and losing the socket disarms it either way: releaseSubscription calls clearTimers, and
 * a reconnect attempt calls connect(), which clears the absence map before this can act on it.
 * Disconnected time is therefore never credited toward the grace.
 */
async function finalizeAbsentPendingCloses() {
  const now = Date.now();
  let changed = false;
  for (const [streamId, absentAt] of [...pendingCloseAbsentSince]) {
    if (!pendingSessionCloses.has(streamId)) {
      pendingCloseAbsentSince.delete(streamId);
      continue;
    }
    if (now - absentAt < PENDING_CLOSE_ABSENCE_GRACE_MS) continue;
    pendingCloseAbsentSince.delete(streamId);
    pendingSessionCloses.delete(streamId);
    changed = true;
  }
  if (!changed) return;
  refreshPendingClosePresentation();
  await persistPendingSessionCloses();
}

async function markPendingCloseRetry(pending: PendingSessionClose, error: unknown) {
  const now = Date.now();
  const errorFields = pendingCloseErrorFields(error, pending.host);
  const exhausted = now - pending.requestedAt >= PENDING_CLOSE_TTL_MS;
  const next: PendingSessionClose = {
    ...pending,
    attempt: pending.attempt + 1,
    state: exhausted ? 'exhausted' : 'retrying',
    nextAttemptAt: exhausted ? 0 : now + pendingCloseRetryDelay(pending.attempt),
    ...errorFields,
  };
  pendingSessionCloses.set(pending.streamId, next);
  refreshPendingClosePresentation();
  await persistPendingSessionCloses();
  schedulePendingCloseRetry();
  return next;
}

function emitHarnessUiTrace(kind: string, data: Record<string, unknown>) {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime.isArmed()) return;
  logTelemetry(MOBILE_TELEMETRY_EVENTS.HARNESS_UI_TRACE as Parameters<typeof logTelemetry>[0], {
    kind,
    timestamp_emitter_wall: Date.now(),
    ...data,
  });
}

function emitHarnessNewSessionWsCallback(rawFrame: string) {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime.isArmed()) return;
  try {
    const message = JSON.parse(rawFrame);
    const event = message?.type === 'chat.event' ? message.event as PentacleEvent | undefined : undefined;
    const streamId = String(event?.stream_id || '');
    if (
      !event ||
      String(event.kind || '').toUpperCase() !== 'USER' ||
      !streamId ||
      state.sessions.some((session) => session.stream_id === streamId)
    ) return;
    const timing = event.raw?._harness_replay_timing as Record<string, unknown> | undefined;
    const callbackWallMs = Date.now();

    const socketWriteStartWallMs = Number(timing?.daemon_socket_write_start_wall_ms);
    emitHarnessUiTrace('live_new_session_ws_callback', {
      stream_id: streamId,
      seq: eventSeq(event) ?? null,
      frame_bytes: rawFrame.length,
      ws_callback_wall_ms: callbackWallMs,
      fixture_at_ms: timing?.fixture_at_ms ?? null,
      fixture_due_wall_ms: timing?.fixture_due_wall_ms ?? null,
      injector_send_wall_ms: timing?.injector_send_wall_ms ?? null,
      daemon_accept_wall_ms: timing?.daemon_accept_wall_ms ?? null,
      daemon_socket_write_start_wall_ms: timing?.daemon_socket_write_start_wall_ms ?? null,
      socket_write_start_to_ws_callback_ms: Number.isFinite(socketWriteStartWallMs)
        ? Math.round((callbackWallMs - socketWriteStartWallMs) * 10) / 10
        : null,
    });
  } catch {
    // The canonical parser below owns malformed-frame handling.
  }
}

function emitHarnessSessionRemovalWsCallback(rawFrame: string) {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime.isArmed()) return;
  try {
    const message = JSON.parse(rawFrame) as Record<string, unknown>;
    const frameType = String(message.type || '');
    const callbackWallMs = Date.now();
    if (frameType === 'session.inventory' || frameType === 'snapshot') {
      const sessions = Array.isArray(message.sessions) ? message.sessions as Array<Record<string, unknown>> : [];
      // One small record per session avoids native-log truncation of inventories.
      for (const session of sessions) {
        emitHarnessUiTrace('session_bootstrap_ws_callback', {
          frame_type: frameType,
          stream_id: session.stream_id,
          bootstrap_state: session.bootstrap_state ?? null,
          ws_callback_wall_ms: callbackWallMs,
        });
      }
    }
    if (frameType === 'spawn.ok') {
      const session = message.session as Record<string, unknown> | undefined;
      emitHarnessUiTrace('spawn_readiness_ws_callback', {
        stream_id: session?.stream_id ?? null,
        bootstrap_state: session?.bootstrap_state ?? null,
        state: message.state ?? null,
        ws_callback_wall_ms: callbackWallMs,
      });
    }
    if (frameType === 'close.ok' || frameType === 'close.degraded' || frameType === 'session.inventory') {
      const sessions = Array.isArray(message.sessions) ? message.sessions as Array<Record<string, unknown>> : [];
      emitHarnessUiTrace('session_removal_ws_callback', {
        frame_type: frameType,
        request_id: message.request_id ?? null,
        deferred: message.deferred ?? null,
        degraded: message.degraded ?? null,
        confirmed_process_dead: message.confirmed_process_dead ?? null,
        reap_status: message.reap_status ?? null,
        stream_ids: sessions.map((session) => String(session.stream_id || '')).filter(Boolean),
        ws_callback_wall_ms: callbackWallMs,
      });
      return;
    }
    const event = frameType === 'chat.event' ? message.event as PentacleEvent | undefined : undefined;
    const seq = event ? eventSeq(event) : null;
    if (!event || seq == null || seq % 64 !== 0) return;
    const timing = event.raw?._harness_replay_timing as Record<string, unknown> | undefined;
    const socketWriteStartWallMs = Number(timing?.daemon_socket_write_start_wall_ms);
    const harnessRunId = String(timing?.harness_run_id || '');
    if (!harnessRunId || !Number.isFinite(socketWriteStartWallMs)) return;
    emitHarnessUiTrace('session_removal_backlog_ws_sample', {
      stream_id: event.stream_id,
      seq,
      harness_run_id: harnessRunId,
      frame_id: timing?.frame_id ?? null,
      ws_callback_wall_ms: callbackWallMs,
      fixture_at_ms: timing?.fixture_at_ms ?? null,
      fixture_due_wall_ms: timing?.fixture_due_wall_ms ?? null,
      injector_send_wall_ms: timing?.injector_send_wall_ms ?? null,
      daemon_accept_wall_ms: timing?.daemon_accept_wall_ms ?? null,
      daemon_socket_write_start_wall_ms: timing?.daemon_socket_write_start_wall_ms ?? null,
      socket_write_start_to_ws_callback_ms: Number.isFinite(socketWriteStartWallMs)
        ? Math.round((callbackWallMs - socketWriteStartWallMs) * 10) / 10
        : null,
    });
  } catch {
    // The canonical parser below owns malformed-frame handling.
  }
}

function shallowEqualState(a: PhoneState, b: PhoneState) {
  return (
    a.homeProfile === b.homeProfile &&
    a.connected === b.connected &&
    a.connecting === b.connecting &&
    a.hasHydrated === b.hasHydrated &&
    a.lastError === b.lastError &&
    a.events === b.events &&
    a.eventBucketsByStream === b.eventBucketsByStream &&
    a.eventBucketMutationRevision === b.eventBucketMutationRevision &&
    a.historyExpandedStreamIds === b.historyExpandedStreamIds &&
    a.drafts === b.drafts &&
    a.hosts === b.hosts &&
    a.machineStats === b.machineStats &&
    a.sessions === b.sessions &&
    a.specStatuses === b.specStatuses &&
    a.limits === b.limits &&
    a.limitsHealth === b.limitsHealth &&
    a.updates === b.updates &&
    a.notifications === b.notifications &&
    a.workingStates === b.workingStates &&
    a.workingByStream === b.workingByStream &&
    a.workingKeptSince === b.workingKeptSince &&
    a.optimisticSends === b.optimisticSends &&
    a.optimisticByRequestId === b.optimisticByRequestId &&
    a.workLanes === b.workLanes &&
    a.messageDuties === b.messageDuties &&
    a.messageSummaries === b.messageSummaries &&
    selectSendNowVersion(a) === selectSendNowVersion(b) &&
    selectChatBehind(a) === selectChatBehind(b)
  );
}

// Ends working that no checked report confirmed, also when no message arrives.
// Without a kept state or a subscriber it only clears the timer.
function armKeptWorkingTimer() {
  if (keptWorkingTimer) clearTimeout(keptWorkingTimer);
  keptWorkingTimer = null;
  const since = Object.values(state.workingKeptSince ?? {});
  if (!since.length || subscribers === 0) return;
  const remaining = Math.min(...since) + UNCHECKED_WORKING_LIMIT_MS - Date.now();
  keptWorkingTimer = setTimeout(() => {
    keptWorkingTimer = null;
    if (!setState(endUncheckedWorking(state))) armKeptWorkingTimer();
  }, Math.min(Math.max(remaining, 0), UNCHECKED_WORKING_LIMIT_MS));
}

type SavedAnswer = Extract<OutboxEntry, { kind: 'legacy_answer' }>;
function savedAnswerOf(row: OptimisticSendState) {
  return outboxStore.snapshot().entries.find(e => e.kind === 'legacy_answer' && e.send.frame.request_id === row.request_id) as SavedAnswer | undefined;
}
/** From here on the answer is an ordinary failed text: its dismissal never goes out, Retry sends the words. */
async function giveUpSavedAnswer(e: SavedAnswer) {
  if (!outboxStore.get(e.send.id)?.error) await outboxStore.put<OutboxText>({ ...e.send, error: DELIVERY_UNCONFIRMED }, e.scopeHash);
  if (outboxStore.scopeHash() === e.scopeHash) await outboxStore.remove(e.id);
}
/** True: neither the dismissal nor the text goes out by itself. Online or not, the failed row asks. */
function holdsSavedAnswer(e: SavedAnswer): boolean {
  if (outboxStore.get(e.send.id)?.error) {
    void giveUpSavedAnswer(e).catch(() => undefined);
    return true;
  }
  if (!keptTexts.has(e.send.id) && Date.now() - e.createdAt <= RECONNECT_REPLAY_MAX_AGE_MS) return false;
  if (!state.optimisticSends?.[e.send.id]) hydrateOutboxText({ ...e.send, scopeHash: e.scopeHash, error: DELIVERY_UNCONFIRMED }, e.scopeHash);
  else failOldWaitingTexts();
  return true;
}
// The phone never deletes a saved text by itself. Kept here, it comes back as a failed row with its chat, also without the mark on disk.
const keptTexts = new Set<string>();
// A session list can arrive before removal reaches disk. Only this immutable
// outbox entry has been retired, never a later entry with the same ID.
const retiredTexts = new WeakSet<OutboxText>();
function keepText(id: string) {
  keptTexts.add(id);
  if (!outboxStore.get(id)?.error) void outboxStore.update(id, e => withFailure(e, DELIVERY_UNCONFIRMED, id)).catch(() => undefined);
}
// Recordings, uploads and answers with a frame of their own are no texts. Two states already say more than Sending.
function isPlainText(row: OptimisticSendState): boolean {
  const answer = optimisticQuestionAnswers.get(row.optimistic_id);
  return !isVoiceOwnedSend(row) && !isPhotoOwnedSend(row) && !row.attachments?.length && !answer?.questionId && !answer?.notificationId
    && row.provider_queued !== true && !row.approval_prompt_waiting;
}
/** The row says Sending: never written, never answered, or accepted without a proof that it landed. */
function waitsUnsettled(row: OptimisticSendState): boolean {
  return ['queued', 'dispatched', 'indeterminate'].includes(row.status) && isPlainText(row);
}
// A recovered write may already have landed. Only delivery evidence can
// release it for Retry, even if the app was closed longer than the queue limit.
function canExpire(row: OptimisticSendState) {
  if (!waitsUnsettled(row)) return false;
  if (row.status !== 'indeterminate' || unansweredWrites.get(row.optimistic_id) !== Infinity) return true;
  const saved = outboxStore.get(row.optimistic_id);
  return saved?.kind !== 'text' || !saved.checkReceipt;
}
function armWaitingTextTimer() {
  if (waitingTextTimer) clearTimeout(waitingTextTimer);
  waitingTextTimer = null;
  const since = Object.values(state.optimisticSends ?? {}).filter(canExpire).map(row => row.dispatched_at ?? row.created_at);
  if (!since.length || subscribers === 0) return;
  waitingTextTimer = setTimeout(failOldWaitingTexts, Math.max(Math.min(...since) + RECONNECT_REPLAY_MAX_AGE_MS + 1 - Date.now(), 0));
}
function failOldWaitingTexts() {
  for (const row of Object.values(state.optimisticSends ?? {})) {
    if (canExpire(row) && waitedTooLong(row)) markOptimisticFailed(row.optimistic_id, DELIVERY_UNCONFIRMED);
  }
  armWaitingTextTimer();
}

// The shared reducer retracts the bubble when the provider returns a message to
// its prompt. On the phone keep a failed row. Never prefill the native input.
function withReturnedText(next: PhoneState, row: OptimisticSendState): PhoneState {
  const {optimistic_id:id, stream_id:streamId, request_id:requestId} = row;
  const visible = reduceSendOptimisticMessage(next, {
    streamId, requestId, optimisticId:id, text:row.text, createdAt:row.created_at,
    beginTurn:false, replyToMessageId:row.reply_to_message_id,
  });
  queuedOptimisticDispatchRequests.delete(id);
  unansweredWrites.set(id, 0);
  // An acknowledgement may already have retired the original outbox entry.
  // Stop returned the words. Persist that result under the same local row.
  const scope = currentOutboxScope();
  const session = next.sessions.find(item => item.stream_id === streamId);
  const saved = outboxStore.get(id);
  const original = saved?.kind === 'text' && saved.frame.request_id === requestId ? saved : undefined;
  const registration = original?.registration ?? registeredSends.get(id)?.binding;
  if (scope) void outboxStore.put<OutboxText>({
    ...original, kind:'text', id, streamId, createdAt:row.created_at, error:'not_landed', unsent:true, registration,
    originGeneration:registration?.generation ?? row.origin_generation ?? session?.session_generation,
    frame:{type:'send', request_id:requestId, optimistic_id:id, text:row.text,
      host:session?.host, session_name:session?.session_name, reply_to_message_id:row.reply_to_message_id},
  }, voiceScopeHashForOutbox(scope)).catch(() => undefined);
  return markOptimisticFailedByOptimisticId({...visible, optimisticSends:{...visible.optimisticSends, [id]:row}}, id, 'not_landed');
}

function setState(next: PhoneState, notify = true) {
  if (!next.connected || next.connecting) {
    if (assistantInventory) {
      next = retireAssistantOrigins(next);
      assistantInventory = undefined;
    }
    resetConsentConnection();
    resetHostedDashboardPolicy();
    if (next.notifications.some(record=>record.producer?.startsWith('consent.'))) {
      next={...next,notifications:next.notifications.filter(record=>!record.producer?.startsWith('consent.'))};
    }
  }
  if (next.notifications !== state.notifications) {
    const notifications = keepSettledSecretViews(state.notifications, next.notifications);
    if (notifications !== next.notifications) next = { ...next, notifications };
  }
  if (next.optimisticSends !== state.optimisticSends) {
    for (const row of Object.values(next.optimisticSends ?? {})) {
      if (row.status === 'returned_to_prompt' && isPlainText(row)) next = withReturnedText(next, row);
    }
    for (const row of Object.values(state.optimisticSends ?? {})) {
      const current = next.optimisticSends?.[row.optimistic_id];
      // Dropped because a list came without its chat, not by a tap and not by a delivery.
      const chatGone = !current && row.status !== 'acked' && row.status !== 'echoed' && next.sessions !== state.sessions
        && !next.sessions.some(session => session.stream_id === row.stream_id);
      if (!current) {
        // Also for a text whose first save still runs: its write then finds no row and must not take that for a discard.
        // A change of account clears the list as well. Then the text only waits for its own one.
        if (!chatGone) { keptTexts.delete(row.optimistic_id); unansweredWrites.delete(row.optimistic_id); }
        else if (next.hasHydrated) keptTexts.add(row.optimistic_id);
        // A discarded row takes its saved words with it. A durable send already dropped them.
        // Without its chat, unsaved words go back into the draft, unless their save still runs.
        const submitted = registeredSends.get(row.optimistic_id)?.draftRevision ?? textSubmissions.get(row.optimistic_id);
        if (submitted && !chatGone) outboxStore.discardSubmitted(submitted);
        else if (submitted && !outboxPhotoSaves.has(row.optimistic_id) && !outboxTextWork.has(`${voiceScopeGeneration}:${row.request_id}`))
          void Promise.resolve().then(() => outboxStore.settleSubmitted(submitted));
        registeredSends.delete(row.optimistic_id);
        textSubmissions.delete(row.optimistic_id);
        const files = documentAdmissions.get(row.optimistic_id);
        documentAdmissions.delete(row.optimistic_id);
        for (const asset of files ?? []) void releaseStagedDocument(asset);
      }
      if ((!current || current.status === 'acked' || current.status === 'echoed') && row.status !== 'returned_to_prompt') {
        const saved = outboxStore.snapshot().entries.find(e => (e.kind === 'text' || e.kind === 'photo') && e.frame.request_id === row.request_id);
        if (saved?.kind === 'text' && chatGone) keepText(saved.id);
        // A photo or file stays saved as it is and goes out by itself when its chat is back.
        else if (saved && (saved.kind === 'text' || saved.kind === 'photo' && !chatGone)) {
          if (saved.kind === 'text') retiredTexts.add(saved);
          void outboxStore.remove(saved.id).catch(() => undefined);
        }
        const answer = savedAnswerOf(row);
        if (answer) void (chatGone ? giveUpSavedAnswer(answer) : outboxStore.remove(answer.id)).catch(() => undefined);
      }
    }
  }
  if (next.optimisticSends !== state.optimisticSends) for (const row of Object.values(next.optimisticSends ?? {})) {
    if (row.status === 'failed' && state.optimisticSends?.[row.optimistic_id]?.status !== 'failed') {
      // A refused reply stays failed after a restart. Any other failed photo goes out by itself.
      const saved = outboxStore.snapshot().entries.find(e => (e.kind === 'text' || (e.kind === 'photo' && (e.registration || row.failure_reason === HOME_REPLY_REFUSED))) && e.frame.request_id === row.request_id);
      const answer = row.failure_reason === DELIVERY_UNCONFIRMED ? savedAnswerOf(row) : undefined;
      if (answer) void giveUpSavedAnswer(answer).catch(() => undefined);
      else if (saved) void outboxStore.update(saved.id,e => withFailure(e, row.failure_reason ?? 'send_failed', row.optimistic_id)).catch(() => undefined);
    }
  }
  next = withPendingClosePresentation(next);
  if (next.optimisticSends !== state.optimisticSends || next.sessions !== state.sessions) {
    retireColdRestoredFailures(next);
  }
  if (shallowEqualState(state, next)) {
    return false;
  }
  const previous = state;
  if (previous.eventBucketsByStream !== next.eventBucketsByStream) {
    for (const [streamId, bucket] of Object.entries(previous.eventBucketsByStream ?? {})) {
      const kept = next.eventBucketsByStream?.[streamId];
      if (kept) {
        if (kept.events !== bucket.events && streamId !== cutChat && holdsConfirmedRow(bucket.events) && !holdsConfirmedRow(kept.events))
          forgetChatRun(streamId);
        continue;
      }
      forgetChatRun(streamId);
      intentPrefetchQueue.delete(streamId);
      deferredIntentPrefetches.delete(streamId);
    }
  }
  for (const [id, row] of Object.entries(next.optimisticSends ?? {})) {
    if (!composerSendGenerations.has(id) && !previous.optimisticSends?.[id]) {
      composerSendGenerations.set(id, next.sessions.find(session => session.stream_id === row.stream_id)?.session_generation ?? null);
    }
  }
  // A chat that was decided or forgotten is not behind any more.
  const behind = selectChatBehind(next);
  if (behind && !chatRuns.get(behind.streamId)?.undecided) next = { ...next, chatBehind: undefined } as ChatBehindState;
  state = next;
  if (previous.eventBucketsByStream !== state.eventBucketsByStream) {
    rewindCappedHistoryCursors(previous);
    hideSentMessagesBelowPosition(previous);
  }
  if (previous.workingKeptSince !== state.workingKeptSince) armKeptWorkingTimer();
  if (previous.optimisticSends !== state.optimisticSends) armWaitingTextTimer();
  publishHostedDashboardPolicy();
  if (previous.notifications !== state.notifications) observeSnoozedQuestionCards(state.notifications);
  pruneComposerInterrupts();
  if (sendNowChanged) {
    sendNowChanged = false;
    state = nextSendNowState();
  }
  pruneUploadRetries(next);
  emitHarnessUiTrace('store_state_transition', {
    connected: next.connected,
    connecting: next.connecting,
    has_hydrated: next.hasHydrated,
    events_count: next.events.length,
    sessions_count: next.sessions.length,
    notifications_count: next.notifications?.length ?? 0,
    changed_keys: [
      previous.connected !== next.connected ? 'connected' : null,
      previous.connecting !== next.connecting ? 'connecting' : null,
      previous.hasHydrated !== next.hasHydrated ? 'hasHydrated' : null,
      previous.events !== next.events ? 'events' : null,
      previous.sessions !== next.sessions ? 'sessions' : null,
      previous.specStatuses !== next.specStatuses ? 'specStatuses' : null,
      previous.drafts !== next.drafts ? 'drafts' : null,
      previous.workingStates !== next.workingStates ? 'workingStates' : null,
      previous.workingByStream !== next.workingByStream ? 'workingByStream' : null,
      previous.optimisticSends !== next.optimisticSends ? 'optimisticSends' : null,
      previous.optimisticByRequestId !== next.optimisticByRequestId ? 'optimisticByRequestId' : null,
      previous.notifications !== next.notifications ? 'notifications' : null,
    ].filter(Boolean),
  });
  if (notify) emit();
  return true;
}

function updateState(patch: Partial<PentacleStreamState>) {
  setState({ ...state, ...patch });
}

function streamSliceCacheKey(streamId: string, options?: StreamSliceOptions) {
  return [
    streamId,
    options?.visibleCount ?? 80,
    options?.includeDraft === false ? 'nodraft' : 'draft',
    options?.showToolActions ? 'tools' : 'clean',
    options?.showTurnDuration ? 'times' : 'notimes',
  ].join('|');
}

function sameSessionSlice(a: PentacleSessionSummary | null, b: PentacleSessionSummary | null) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.stream_id === b.stream_id &&
    a.host === b.host &&
    a.provider === b.provider &&
    a.session_name === b.session_name &&
    a.display_name === b.display_name &&
    a.title === b.title &&
    a.last_event_at === b.last_event_at &&
    a.last_text === b.last_text &&
    a.last_kind === b.last_kind &&
    a.draft === b.draft &&
    a.pending === b.pending &&
    a.working === b.working &&
    a.working_label === b.working_label &&
    a.working_turn_started_ms === b.working_turn_started_ms &&
    a.online === b.online &&
    a.pane_status === b.pane_status &&
    a.pane_status_reason === b.pane_status_reason &&
    a.pane_status_since === b.pane_status_since &&
    a.model === b.model &&
    a.effort === b.effort &&
    a.question === b.question &&
    a.status_card === b.status_card &&
    a.context_tokens === b.context_tokens &&
    a.model_context_window === b.model_context_window &&
    a.context_level === b.context_level &&
    a.spec_issues === b.spec_issues
  );
}

function sameStreamSlice(a: PentacleStreamSlice, b: PentacleStreamSlice) {
  return (
    a.connecting === b.connecting &&
    a.hasHydrated === b.hasHydrated &&
    sameSessionSlice(a.session, b.session) &&
    a.detail === b.detail &&
    a.hasOlderHistoryPage === b.hasOlderHistoryPage &&
    a.confirmedOlderHistoryPage === b.confirmedOlderHistoryPage &&
    a.specStatuses === b.specStatuses &&
    a.workingState === b.workingState &&
    a.turn === b.turn &&
    a.sending === b.sending &&
    a.sendingImmediate === b.sendingImmediate &&
    a.earlierLocalScope === b.earlierLocalScope &&
    a.earlierLocalMessageIds?.size === b.earlierLocalMessageIds?.size &&
    (!a.earlierLocalMessageIds || [...a.earlierLocalMessageIds].every(id => b.earlierLocalMessageIds?.has(id))) &&
    a.earlierLocalRows?.length === b.earlierLocalRows?.length &&
    (!a.earlierLocalRows || a.earlierLocalRows.every((row, index) => row === b.earlierLocalRows?.[index])) &&
    a.returnedToPromptDraft?.optimisticId === b.returnedToPromptDraft?.optimisticId &&
    a.returnedToPromptDraft?.text === b.returnedToPromptDraft?.text
  );
}

export function selectPentacleConnectionSlice(snapshot: PentacleStreamState): PentacleConnectionSlice {
  return {
    connected: snapshot.connected,
    connecting: snapshot.connecting,
  };
}

export function selectSessionShellSlice(
  snapshot: PentacleStreamState,
  streamId: string,
): PentacleSessionShellSlice {
  if (!streamId) return EMPTY_SESSION_SHELL_SLICE;
  const session = snapshot.sessions.find((item) => item.stream_id === streamId) || null;
  const bucket = snapshot.eventBucketsByStream?.[streamId];
  const request = bucket?.requestsByWindow?.history?.status ?? bucket?.request?.status ?? 'idle';
  const retainedRows = bucket?.events.length ?? 0;
  const cached = sessionShellSliceCache.get(streamId);
  if (
    cached &&
    cached.connected === snapshot.connected &&
    cached.connecting === snapshot.connecting &&
    cached.session === session &&
    cached.bucket === bucket &&
    cached.optimisticSends === snapshot.optimisticSends
  ) return cached.value;

  // Nothing from the chat shows until its thread renders: a summary preview
  // here flashes the last message at startup and is then replaced by the thread.
  const preview = null;
  const value: PentacleSessionShellSlice = {
    connected: snapshot.connected,
    connecting: snapshot.connecting,
    session,
    retainedRows,
    request,
    preview,
  };
  sessionShellSliceCache.set(streamId, {
    connected: snapshot.connected,
    connecting: snapshot.connecting,
    session,
    bucket,
    optimisticSends: snapshot.optimisticSends,
    value,
  });
  return value;
}

export function sameSessionShellSlice(a: PentacleSessionShellSlice, b: PentacleSessionShellSlice) {
  return a === b || (
    a.connected === b.connected &&
    a.connecting === b.connecting &&
    a.session === b.session &&
    a.retainedRows === b.retainedRows &&
    a.request === b.request &&
    a.preview?.key === b.preview?.key
  );
}

export function samePentacleConnectionSlice(a: PentacleConnectionSlice, b: PentacleConnectionSlice) {
  return a.connected === b.connected && a.connecting === b.connecting;
}

export function selectStreamSlice(
  snapshot: PentacleStreamState,
  streamId: string,
  options: StreamSliceOptions = {},
): PentacleStreamSlice {
  if (!streamId) return EMPTY_STREAM_SLICE;
  const session = snapshot.sessions.find((item) => item.stream_id === streamId) || null;
  const sendingState = getSessionSendingState(snapshot, streamId);
  const returnedSend = Object.values(snapshot.optimisticSends ?? {})
    .filter((send) => send.stream_id === streamId && send.status === 'returned_to_prompt')
    .sort((left, right) => (right.returned_at ?? right.created_at) - (left.returned_at ?? left.created_at))[0];
  const detailStartedAt = monotonicNowMs();
  const localIds = earlierLocalMessageIds(snapshot, streamId, true);
  const earlierLocalScope = localIds.size && session
    ? JSON.stringify([voiceScopeGeneration, streamId, session.session_generation])
    : undefined;
  const detail = selectSessionDetail(snapshot, streamId, {
    visibleCount: options.visibleCount,
    includeDraft: options.includeDraft,
    showToolActions: options.showToolActions,
    // Turn times follow their own setting; tool actions bring every system row anyway.
    includeTurnTimes: options.showTurnDuration,
    // Row-level render telemetry is emitted from TranscriptRow mount, not
    // from this selector. Under live composite load this selector can run once
    // per inbound event; emitting for every visible row here creates an
    // O(events * visibleRows) telemetry storm that starves navigation and
    // optimistic-send reconciliation.
    emitRenderTelemetry: false,
  });
  const earlierLocalRows = earlierLocalScope && options.earlierLocalScope === earlierLocalScope
    ? selectSessionDetail(snapshot, streamId, {
      visibleCount: 'all', includeDraft: false, showToolActions: options.showToolActions, emitRenderTelemetry: false,
    })?.transcriptItems.filter(item => isEarlierLocalMessage(item, localIds))
    : undefined;
  emitHarnessUiTrace('session_detail_select_timing', {
    stream_id: streamId,
    visible_count: options.visibleCount ?? 80,
    events_count: peekEventsForStream(snapshot, streamId).length,
    retained_event_cost: retainedPentacleEventCost(snapshot),
    transcript_count: detail?.transcriptItems.length ?? 0,
    remaining_count: detail?.remainingCount ?? 0,
    duration_ms: Math.round((monotonicNowMs() - detailStartedAt) * 10) / 10,
  });
  const next: PentacleStreamSlice = {
    connecting: snapshot.connecting,
    hasHydrated: snapshot.hasHydrated,
    session,
    detail,
    ...(localIds.size ? {
      earlierLocalMessageIds: localIds,
      earlierLocalScope,
      earlierLocalRows,
    } : {}),
    hasOlderHistoryPage: canRequestOlderStreamEventsPage(streamId),
    confirmedOlderHistoryPage: !!session && confirmedOlderPage(streamId, session.session_generation),
    specStatuses: snapshot.specStatuses ?? [],
    workingState: snapshot.workingStates?.[streamId],
    turn: snapshot.workingByStream?.[streamId] ?? IDLE_TURN,
    sending: sendingState.sending,
    sendingImmediate: sendingState.immediate,
    returnedToPromptDraft: returnedSend
      ? { optimisticId: returnedSend.optimistic_id, text: returnedSend.text }
      : undefined,
  };
  const key = streamSliceCacheKey(streamId, options);
  const previous = streamSliceCache.get(key);
  if (previous && sameStreamSlice(previous, next)) {
    return previous;
  }
  streamSliceCache.set(key, next);
  emitHarnessUiTrace('stream_slice_update', {
    stream_id: streamId,
    visible_count: options.visibleCount ?? 80,
    transcript_count: next.detail?.transcriptItems.length ?? 0,
    has_older_history_page: next.hasOlderHistoryPage,
    latest_event_at: next.detail?.latestEventAt ?? null,
    remaining_count: next.detail?.remainingCount ?? 0,
    session_last_event_at: next.session?.last_event_at ?? null,
    session_last_kind: next.session?.last_kind ?? null,
    working: Boolean(next.session?.working),
    turn_phase: next.turn.phase,
    sending: next.sending,
    sending_immediate: next.sendingImmediate,
    returned_to_prompt: Boolean(next.returnedToPromptDraft),
  });
  return next;
}

function socketGenerationMatches(generation: number) {
  return generation === currentSocketGeneration;
}

function forgetHomeReads(home: string) {
  for (const key of streamEventsInFlight.keys()) {
    if (key.startsWith(home + '\u0000')) streamEventsInFlight.delete(key);
  }
}

function invalidateCurrentSocketGeneration(socketClosed = false) {
  resetConsentConnection();
  resetHostedDashboardPolicy();
  setOperatorDocumentsOffered(false);
  offerVideos(false);
  currentSocketGeneration += 1;
  if (state.homeProfile) forgetHomeReads(getAssistantStreamId());
  leaveChatsUndecided();
  dropHeldFocusedTail();
  if (socketClosed && (assistantInventory || heldOriginIdentity)) holdAssistantOriginsForSocketClose();
  else if (assistantInventory || heldOriginIdentity) {
    const next = retireAssistantOrigins(state);
    assistantInventory = undefined;
    setState(next);
  }
  // A change may be missed from here on, so reads alone supply saved summaries again.
  if (state.messageSummaries) setState({ ...state, messageSummaries: undefined });
  threadAccessById.clear();
  notificationVersions.clear();
  helloNotificationVersion = notificationMutationVersion;
}

function settlePendingRequest(requestId: string) {
  const pending = pendingRequests.get(requestId);
  if (!pending) return null;
  if (pending.timeout) {
    clearTimeout(pending.timeout);
    pending.timeout = null;
  }
  pendingRequests.delete(requestId);
  pendingFetchBlobChunks.delete(requestId);
  return pending;
}

// Upload frames and application pings share the native socket's send queue.
// Its existing RPC phase deadline owns progress while that queue drains.
function hasPendingUpload(generation: number, socket: WebSocket): boolean {
  return Array.from(pendingRequests.values()).some(request => (
    (request.requestPrefix === 'upload_blob' || request.requestPrefix === 'video:chat_video.append')
    && request.generation === generation && request.socket === socket
  ));
}

function armPendingRequestTimeout(requestId: string, pending: PendingRequest) {
  if (pending.timeout) {
    clearTimeout(pending.timeout);
  }
  pending.timeout = setTimeout(() => {
    if (!socketGenerationMatches(pending.generation) || pending.socket !== ws) return;
    const sendStillPending = pending.requestPrefix !== 'send' &&
      Array.from(pendingRequests.values()).some((request) => (
        request.requestPrefix === 'send' &&
        request.generation === pending.generation &&
        request.socket === pending.socket
      ));
    if (pending.requestPrefix === 'request_stream_events') {
      finalizePendingStreamEventsFailure(requestId, pending, 'timeout');
    }
    const settled = settlePendingRequest(requestId);
    settled?.reject(new Error('Pentacle command timed out'));
    if (pending.streamEventsStreamId && !pending.streamEventsHadResumeCursor) noteNewestReadFailed(pending.streamEventsStreamId);
    // The background question read leaves socket liveness to the watchdog.
    // The account read is advisory: a daemon that predates it never answers, and that must not
    // cost the operator their connection. The same holds for the check-in marks.
    if (sendStillPending || pending.requestPrefix === 'notification-lookup'
      || pending.requestPrefix === 'prompt-list' || pending.requestPrefix === 'prompt-list-notifications'
      || pending.requestPrefix === 'account-status' || pending.requestPrefix === STATUS_LOG_READ
      || pending.requestPrefix === ORIGIN_REFRESH || pending.requestPrefix === 'thread-rpc:assistant.owed.checkins') return;
    if (pending.socket.readyState === WebSocket.OPEN) {
      closeSocketAfterCommandTimeout(pending.generation, pending.socket);
    }
  }, pending.timeoutMs);
}

// A command's own timeout is anchored to when it was SENT, which can be
// earlier than the last real inbound frame (e.g. a request fired right on
// connect, before the hello snapshot finishes arriving). Judging
// transport-staleness against `now` at that exact instant races the real
// watchdog window and can misreport a truly-dead transport as a one-off
// 'rpc_timeout' merely because this request's clock started early. Wait out
// the remainder of WATCHDOG_NO_FRAME_MS against the actual last-frame
// reference before finalizing the reason, mirroring the reschedule in
// sendLivenessPing.
function closeSocketAfterCommandTimeout(generation: number, socket: WebSocket) {
  if (hasPendingUpload(generation, socket)) return;
  const stalledForMs = monotonicNowMs() - lastFrameReceivedAt;
  if (stalledForMs >= WATCHDOG_NO_FRAME_MS) {
    forceCloseSocketForLiveness(generation, socket, 'watchdog_no_inbound_frame');
    return;
  }
  const referenceFrameAt = lastFrameReceivedAt;
  setTimeout(() => {
    if (!socketGenerationMatches(generation) || socket !== ws) return;
    if (socket.readyState !== WebSocket.OPEN) return;
    if (hasPendingUpload(generation, socket)) return;
    forceCloseSocketForLiveness(
      generation,
      socket,
      lastFrameReceivedAt > referenceFrameAt ? 'rpc_timeout' : 'watchdog_no_inbound_frame',
    );
  }, WATCHDOG_NO_FRAME_MS - stalledForMs);
}

function refreshPendingRequestTimeout(requestId: string) {
  const pending = pendingRequests.get(requestId);
  if (!pending) return;
  armPendingRequestTimeout(requestId, pending);
}

function requestId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const optimisticLaunchNamespace = requestId('launch');

function streamShortId(streamId: string) {
  const short = String(streamId || 'stream');
  return short.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'stream';
}

function nextOptimisticId(streamId: string) {
  const current = optimisticCountersByStream.get(streamId) || 0;
  const next = current + 1;
  optimisticCountersByStream.set(streamId, next);
  return `optimistic_${streamShortId(streamId)}_${optimisticLaunchNamespace}_${next}`;
}

function isReconcilableOptimisticStatus(status: string | undefined) {
  return status === 'queued' ||
    status === 'dispatched' ||
    status === 'acked' ||
    status === 'indeterminate' ||
    status === 'echoed';
}

function findMatchingOptimisticId(event: PentacleEvent, baseState = state) {
  if (event.optimistic_id) {
    const optimistic = baseState.optimisticSends?.[event.optimistic_id];
    if (
      optimistic &&
      (!isVoiceOwnedSend(optimistic) || landedVoiceOptimisticIds.has(event.optimistic_id)
        || !!activeVoiceIntent(optimistic.request_id) && voiceUserProof(activeVoiceIntent(optimistic.request_id)!, event)) &&
      optimistic.stream_id === event.stream_id &&
      // A daemon-stamped echo carries THIS row's optimistic_id, which is proof
      // the send actually landed — so it must clear even a 'failed' row. This
      // self-heals false failures (e.g. the 30s RPC timeout firing while the
      // daemon held a send-while-working, or a slow-but-successful readback):
      // the message shows as sent once its echo arrives instead of staying
      // stuck on a failed badge until app restart. The text-fallback branch
      // below stays conservative (failed excluded) so an unrelated same-text
      // message never resurrects a genuinely-failed row.
      (isReconcilableOptimisticStatus(optimistic.status) || optimistic.status === 'failed')
    ) {
      return event.optimistic_id;
    }
    return null;
  }
  const eventText = String(event.text || '');
  // Reconcile against the CANONICAL daemon notice via the single shared parser
  // (pentacle-chat-core), which handles the live key=value notice — the
  // [pentacle-notice:notification-answer-<id>] marker + [notification.answer] body —
  // as well as the legacy JSON envelope. The old JSON-only regex never matched the
  // live notice, so the queued optimistic answer row stayed "sending" (this spec's H1).
  const notificationId = parseNotificationAnswerNotice(eventText)?.notificationId || undefined;
  // The live notice carries no question_id; a legacy JSON echo may. Extract it when
  // present so a multi-question notification still matches its precise child.
  const questionId = notificationId
    ? (eventText.match(/"question_id"\s*:\s*"([^"]+)"/)?.[1] || undefined)
    : undefined;
  if (notificationId) {
    for (const [optimisticId, meta] of optimisticQuestionAnswers) {
      const optimistic = baseState.optimisticSends?.[optimisticId];
      if (
        meta.notificationId === notificationId &&
        (!meta.questionId || !questionId || meta.questionId === questionId) &&
        optimistic?.stream_id === event.stream_id
      ) {
        return optimisticId;
      }
    }
  }
  const matches = Object.values(baseState.optimisticSends ?? {}).filter(optimistic => (
    !isVoiceOwnedSend(optimistic) &&
    isReconcilableOptimisticStatus(optimistic.status) &&
    optimisticMatchesServerUser(optimistic, event, OPTIMISTIC_RECONCILE_WINDOW_MS)
  ));
  // The comparison ignores blank space. The same words sent twice settle in order, but two waiting
  // messages that differ only there cannot be told apart here, so both keep waiting.
  return matches.every(optimistic => optimistic.text === matches[0].text) ? matches[0]?.optimistic_id ?? null : null;
}

function matchingOptimisticIdsForServerUser(
  event: PentacleEvent,
  baseState: PentacleStreamState,
) {
  const directOrFallback = findMatchingOptimisticId(event, baseState);
  if (directOrFallback) return [directOrFallback];
  return findMatchingCompositeQueuedOptimisticIds(
    event,
    Object.values(baseState.optimisticSends ?? {}).filter(send => !isVoiceOwnedSend(send)),
  );
}

// A row reconciles from whichever authority lands first: a durable receipt/landed
// result, or a later stamped USER echo. The first is the transition; the second is a
// no-op restatement. Scenarios assert exactly one trace per row, so gate on the row.
const optimisticReconciledTraced = new Set<string>();

function logOptimisticReconciled(
  optimisticId: string,
  event: PentacleEvent | undefined,
  createdAt: number,
  streamId = event?.stream_id || '',
) {
  if (optimisticReconciledTraced.has(optimisticId)) return;
  optimisticReconciledTraced.add(optimisticId);
  const matchedAt = event ? serverEventTime(event) : Date.now();
  logTelemetry(TELEMETRY_EVENTS.CHAT_COMPOSE_OPTIMISTIC_RECONCILED, {
    optimistic_id: optimisticId,
    stream_id: streamId,
    matched_ms: Number.isFinite(matchedAt)
      ? Math.max(0, matchedAt - createdAt)
      : Math.max(0, Date.now() - createdAt),
  });
}

// Confirmation lag alone never fails a send: the daemon may legitimately hold
// send-while-working messages. A connection-generation loss is different: the
// non-idempotent mobile send contract cannot be replayed safely, so an
// unconfirmed dispatched send becomes visibly retryable. A later stamped echo
// still reconciles that conservative failure by optimistic_id.

function logFirstEventAfterSendIfTransitioned(
  before: PentacleStreamState,
  after: PentacleStreamState,
  streamId: string,
) {
  const prev = before.workingByStream?.[streamId];
  const next = after.workingByStream?.[streamId];
  if (prev?.phase === 'pending' && next?.phase === 'working' && typeof prev.sentAt === 'number') {
    logTelemetry(TELEMETRY_EVENTS.CHAT_SESSION_FIRST_EVENT_AFTER_SEND, {
      stream_id: streamId,
      elapsed_from_send_press_ms: Date.now() - prev.sentAt,
    });
  }
}

type UserEchoReconciliationResult = {
  next: PentacleStreamState;
  matched: boolean;
};

function withoutInboundUserEcho(current: PentacleStreamState, event: PentacleEvent) {
  const daemonSeq = Number(event.correlatedDaemonSeq ?? event.daemon_seq);
  if (!Number.isFinite(daemonSeq)) return current;
  const streamEvents = peekEventsForStream(current, event.stream_id);
  const events = streamEvents.filter((item) => !(
    item.client_origin !== true &&
    item.stream_id === event.stream_id &&
    String(item.kind || '').toUpperCase() === 'USER' &&
    Number(item.correlatedDaemonSeq ?? item.daemon_seq) === daemonSeq
  ));
  return events.length === streamEvents.length
    ? current
    : mutatePentacleEventBuckets(current, {
      type: 'replace-stream',
      streamId: event.stream_id,
      events,
    });
}

// One reconciliation owner handles every accepted USER echo, whether it arrives
// live, in a coalesced live batch, in a remount fetch, or in a snapshot. Native
// queued batches may arrive as one identity-poor USER row; in that narrow case
// the exact FIFO composite is split back onto its persisted original send IDs.
function reconcileAcceptedUserEchoes(
  reduced: PentacleStreamState,
  events: PentacleEvent[],
  source: string,
): UserEchoReconciliationResult {
  let next = reduced;
  let matched = false;
  for (const event of events) {
    if (String(event.kind || '').toUpperCase() !== 'USER' || event.client_origin === true) continue;
    publishVoiceUser(event);
    const optimisticIds = matchingOptimisticIdsForServerUser(event, next);
    if (optimisticIds.length === 0) continue;
    matched = true;
    next = withoutInboundUserEcho(next, event);
    for (const optimisticId of optimisticIds) {
      const optimistic = next.optimisticSends?.[optimisticId];
      if (!optimistic) continue;
      if (isReturnedToPromptUserEvent(event)) {
        next = markOptimisticReturnedToPromptByOptimisticId(next, optimisticId, Date.now());
        continue;
      }
      // A durable question-answer row's own text is the formatted JSON protocol
      // (buildDurableQuestionAnswerText); the daemon echo is the raw key=value notice
      // ([pentacle-notice:...] + [notification.answer]). Preserve the optimistic JSON
      // text on reconcile so the surviving row still renders as the "Operator answered"
      // card via the interpreter, instead of leaking the raw transport text into the
      // transcript (AC2). Daemon identity (seq/stamp) is preserved via {...event}.
      // (QA cycle-2 AC2 finding on origin/main, where notice DISPLAY is otherwise
      // governed by the trusted-origin provenance feature.)
      const preserveOptimisticText = optimisticIds.length > 1
        || optimisticQuestionAnswers.has(optimisticId);
      const confirmation = preserveOptimisticText
        ? { ...event, text: optimistic.text }
        : event;
      next = reconcileOptimisticSendWithServerEvent(next, optimisticId, confirmation);
      optimisticQuestionAnswers.delete(optimisticId);
      logOptimisticReconciled(optimisticId, confirmation, optimistic.created_at);
      if (optimistic.request_id) {
        const pending = pendingRequests.get(optimistic.request_id);
        if (pending?.retryTelemetry) {
          emitRetryTelemetry(pending.retryTelemetry, source, 'sent');
        }
        const settled = settlePendingRequest(optimistic.request_id);
        settled?.resolve(true);
      }
    }
  }
  return { next, matched };
}

function applyServerUserEventWithReconciliation(event: PentacleEvent) {
  rememberEventSeqs([event]);
  const before = state;
  const reconciled = reconcileAcceptedUserEchoes(before, [event], 'chat.event');
  const next = preserveUnprovedVoiceRows(before, reconciled.matched ? reconciled.next : applyPentacleEvent(before, event), [event]);
  const deferHarnessLiveEmit = process.env.EXPO_PUBLIC_HARNESS === '1';
  const stateChanged = setState(next, !deferHarnessLiveEmit);
  rememberHarnessLiveApplied([event], next, before);
  if (deferHarnessLiveEmit && stateChanged) emit();
  logFirstEventAfterSendIfTransitioned(before, next, event.stream_id);
  return next;
}

function connectionUrls() {
  if (!wsUrl) wsUrl = getDefaultPentacleWsUrl();
  return [String(wsUrl || '').trim()].filter(Boolean);
}

function connectionErrorMessage(targetUrl: string) {
  if (hasSameUrlHost(targetUrl, getDefaultPentacleWsUrl())) {
    return 'Pentacle could not reach the tailnet endpoint. Make sure Tailscale is connected on this iPhone.';
  }
  return `Pentacle stream connection failed (${targetUrl})`;
}

function hasSameUrlHost(left: string, right: string) {
  try {
    return new URL(left).host === new URL(right).host;
  } catch {
    return false;
  }
}

function urlHost(value: string) {
  try {
    return new URL(value).host;
  } catch {
    return '';
  }
}

function eventSeq(event: PentacleEvent) {
  const seq = Number(event.daemon_seq);
  return Number.isFinite(seq) ? seq : undefined;
}

function eventSeqKey(event: PentacleEvent) {
  const seq = eventSeq(event);
  return seq === undefined ? '' : String(seq);
}

function clearHarnessAllChatsCohort() {
  harnessAllChatsCohort = null;
  harnessAllChatsAppliedIdentities = null;
  harnessAllChatsAdmissionBindingByEvent = null;
  harnessAllChatsVerifiedThrough = 0;
}

function positiveHarnessInteger(name: string) {
  const value = Number(harnessRuntime.getParam(name));
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

function ensureHarnessAllChatsCohort(): HarnessAllChatsCohort | null {
  if (
    process.env.EXPO_PUBLIC_HARNESS !== '1' ||
    !harnessRuntime.isArmed() ||
    !harnessRuntime.hasAction('all_chats_regression') ||
    harnessRuntime.getScenario() !== 'all_chats_freeze_sim_regression'
  ) {
    if (harnessAllChatsCohort) clearHarnessAllChatsCohort();
    return null;
  }
  const runId = harnessRuntime.getParam('scenario_run_id') || '';
  const baseStreamId = harnessRuntime.getParam('stream_id') || '';
  const streamMatch = /^(.*?)(\d+)$/.exec(baseStreamId);
  const sessionCount = positiveHarnessInteger('all_chats_session_count');
  const setupEventCount = positiveHarnessInteger('all_chats_setup_event_count');
  const eventCount = positiveHarnessInteger('all_chats_event_count');
  const burstSize = positiveHarnessInteger('all_chats_burst_size');
  if (
    !runId || !streamMatch || Number(streamMatch[2]) !== 0 ||
    sessionCount === undefined || setupEventCount === undefined || eventCount === undefined ||
    burstSize === undefined ||
    eventCount < setupEventCount || eventCount - setupEventCount > 80
  ) {
    if (harnessAllChatsCohort) clearHarnessAllChatsCohort();
    return null;
  }
  const bindingKey = [
    runId,
    streamMatch[1],
    streamMatch[2].length,
    currentSocketGeneration,
    sessionCount,
    setupEventCount,
    eventCount,
    burstSize,
  ].join('\u0000');
  if (harnessAllChatsCohort?.bindingKey === bindingKey) return harnessAllChatsCohort;
  harnessAllChatsCohort = {
    bindingKey,
    streamPrefix: streamMatch[1],
    streamIndexWidth: streamMatch[2].length,
    generation: currentSocketGeneration,
    sessionCount,
    setupEventCount,
    eventCount,
    burstSize,
  };
  harnessAllChatsAppliedIdentities = new Set<string>();
  harnessAllChatsAdmissionBindingByEvent = new Map<PentacleEvent, string>();
  harnessAllChatsVerifiedThrough = 0;
  return harnessAllChatsCohort;
}

function harnessAllChatsExpectedStreamId(cohort: HarnessAllChatsCohort, seq: number) {
  const index = (seq - 1) % cohort.sessionCount;
  return `${cohort.streamPrefix}${String(index).padStart(cohort.streamIndexWidth, '0')}`;
}

function harnessAllChatsIdentityKey(streamId: string, seq: number) {
  return `${streamId}\u0000${seq}`;
}

function rememberHarnessAllChatsAdmission(event: PentacleEvent) {
  const cohort = ensureHarnessAllChatsCohort();
  if (!cohort) return;
  const seq = eventSeq(event);
  const streamId = String(event.stream_id || '');
  if (
    seq === undefined || seq < 1 || seq > cohort.eventCount ||
    streamId !== harnessAllChatsExpectedStreamId(cohort, seq)
  ) return;
  harnessAllChatsAdmissionBindingByEvent?.set(event, cohort.bindingKey);
}

function stateContainsHarnessIdentity(
  appliedState: PentacleStreamState,
  streamId: string,
  seq: number,
) {
  const streamEvents = selectPentacleDerivedEventIndex(appliedState).byStream.get(streamId) || [];
  return streamEvents.some((event) => eventSeq(event) === seq);
}

// An answer belongs to the chat's present session: every piece that names one names it, or, when none does, it is
// the one the answer was asked for. One known and the other unknown cannot be compared, so that is not a match.
function answersPresentSession(pending: PendingRequest, streamId: string) {
  const present = state.sessions.find((session) => session.stream_id === streamId);
  const answered = pending.streamEventsNamedGenerations ?? [pending.streamEventsSessionGeneration];
  return !!present && answered.every((generation) => generation === present.session_generation);
}

// An answer the chat cannot use, whatever its rows: a piece of it was ignored, a row has no number, or the session is
// another one. One that decides a chat or was overtaken has to name the present session; any other only must not differ.
function refusedAnswer(pending: PendingRequest, events: PentacleEvent[], streamId: string, overtaken = false) {
  if (pending.streamEventsPieceIgnored || !events.every((event) => confirmedSeq(event) !== undefined)) return true;
  const listed = state.sessions.find((session) => session.stream_id === streamId);
  // A chat no list has named, then or now, has no session to compare.
  const unlisted = !listed && pending.streamEventsUnlisted && !pending.streamEventsNamedGenerations;
  if (overtaken || (chatRun(streamId).undecided && !unlisted)) return !answersPresentSession(pending, streamId);
  const present = listed?.session_generation;
  return typeof present === 'string' && !!pending.streamEventsNamedGenerations?.some((generation) => generation !== present);
}

/** Every row the chat holds came from this read, or it holds none. */
function fillsChat(requestIdValue: string, pending: PendingRequest, streamId: string) {
  const run = chatRun(streamId);
  return !pending.streamEventsPieceIgnored && (run.newest === undefined || run.filledBy === requestIdValue);
}

function noteNamedGeneration(pending: PendingRequest, message: Record<string, unknown>) {
  if (typeof message.session_generation !== 'string') return;
  pending.streamEventsNamedGenerations = [...(pending.streamEventsNamedGenerations ?? []), message.session_generation];
}

// What an answer adds to held rows: the rows the chat lacks, and a held row with the rest of its text.
// The phone's own sent message holds the row that confirmed it.
function rowsBeyondHeld(streamId: string, answered: PentacleEvent[], base = state) {
  const held = new Map<number, PentacleEvent>();
  const confirmed = new Set<number>();
  for (const event of peekEventsForStream(base, streamId)) {
    if (event.client_origin !== true) held.set(event.daemon_seq, event);
    else if (typeof event.correlatedDaemonSeq === 'number') confirmed.add(event.correlatedDaemonSeq);
  }
  return answered.flatMap((event) => {
    const prior = held.get(event.daemon_seq);
    if (!prior) return confirmed.has(event.daemon_seq) ? [] : [event];
    const grown = mergeProgressiveUpdate(prior, event);
    if (grown) return grown.text !== prior.text ? [grown] : [];
    // The whole row takes the place of its shortened copy from a page.
    return fetchedCopyReplacesHeldRow(event, prior) ? [] : [event];
  });
}

// ---- Chats after a dropped connection (docs/chat_surface.md, "After a dropped connection") ----

function chatRun(streamId: string): ChatRun {
  let run = chatRuns.get(streamId);
  if (!run) chatRuns.set(streamId, run = { ...chatRunFrom(peekEventsForStream(state, streamId)),
    generation: state.sessions.find(row => row.stream_id === streamId)?.session_generation });
  return run;
}

const holdsConfirmedRow = (events: readonly PentacleEvent[]) => events.some((event) => confirmedSeq(event) !== undefined);

function stopChatRunTimers(run: ChatRun) {
  if (run.showTimer) clearTimeout(run.showTimer);
  if (run.retryTimer) clearTimeout(run.retryTimer);
  run.showTimer = run.retryTimer = undefined;
}

// What the screen of the chat in front says while newer rows may be missing. The time until it says so runs on through
// a new connection, and stands still while there is a reader.
function noteChatBehind(notify = true) {
  for (const streamId of new Set([focusedStreamId, selectChatBehind(state)?.streamId])) {
    const run = chatRuns.get(streamId ?? '');
    if (!run) continue;
    const behind = streamId === focusedStreamId && run.undecided;
    if (!behind) run.slow = false;
    if (behind && !run.slow && !chatReaders.has(streamId!)) run.slowTimer ??= setTimeout(() => {
      run.slowTimer = undefined;
      run.slow = true;
      noteChatBehind();
    }, CHAT_BEHIND_SHOWN_AFTER_MS);
    else if (run.slowTimer) {
      clearTimeout(run.slowTimer);
      run.slowTimer = undefined;
    }
  }
  const run = focusedStreamId ? chatRuns.get(focusedStreamId) : undefined;
  const held = selectChatBehind(state);
  const next = run?.undecided ? { streamId: focusedStreamId!, waiting: run.waiting.length, slow: !!run.slow } : undefined;
  if (held?.streamId === next?.streamId && held?.waiting === next?.waiting && held?.slow === next?.slow) return false;
  return setState({ ...state, chatBehind: next } as ChatBehindState, notify);
}

/** How many of the rows that wait would show as new ones, counted as the chat counts rows: not its own messages. */
export function countWaitingRows(snapshot: PentacleStreamState, streamId: string, showToolActions?: boolean, showTurnDuration?: boolean) {
  const run = chatRuns.get(streamId);
  const session = snapshot.sessions.find((item) => item.stream_id === streamId);
  const profile = streamId === getAssistantStreamId() ? (snapshot as PhoneState).homeProfile : undefined;
  const rows = run?.waiting.filter((event) => event.daemon_seq > run.newest!
    && (!profile || showHomeEvent(profile, event)) && !matchingOptimisticIdsForServerUser(event, snapshot).length);
  if (!rows?.length || !session) return 0;
  const alone = applyFetchedStreamEvents({ ...initialPentacleStreamState, sessions: [{ ...session, last_text: '' }] }, rows);
  return selectSessionDetail(alone, streamId, {
    visibleCount: 'all', includeDraft: false, showToolActions, includeTurnTimes: showTurnDuration, emitRenderTelemetry: false,
  })?.transcriptItems.length ?? 0;
}

/** The chat's rows are gone in another way than by a cut: its next row starts it anew. */
function forgetChatRun(streamId: string) {
  const run = chatRuns.get(streamId);
  if (run) stopChatRunTimers(run);
  if (run?.slowTimer) clearTimeout(run.slowTimer);
  chatRuns.delete(streamId);
  decidingReads.delete(streamId);
  streamEventsResumeBeforeByStream.delete(streamId);
  olderHistory.delete(streamId);
}

function forgetChatRuns(keep?: string) {
  for (const streamId of new Set([...chatRuns.keys(), ...streamEventsResumeBeforeByStream.keys(),
    ...olderHistory.keys()])) {
    if (streamId !== keep) forgetChatRun(streamId);
  }
}

// Every end of a connection: rows may be missed from here on, so each chat that took one waits for a newest answer.
function leaveChatsUndecided() {
  decidingReads.clear();
  activeDecidingReads = 0;
  stopSummaries();
  for (const streamId of new Set([...chatRuns.keys(), ...Object.keys(state.eventBucketsByStream ?? {})])) {
    const run = chatRun(streamId);
    stopChatRunTimers(run);
    if (run.newest === undefined) {
      chatRuns.delete(streamId);
      continue;
    }
    run.waiting.forEach(confirmWithoutRow);
    Object.assign(run, { undecided: true, waiting: [], thrownOut: undefined, overdue: false, failures: 0, filledBy: undefined });
  }
  noteChatBehind();
}

// Rows taken into chats, also those the store does not keep. `by` names the read whose pieces they are.
function noteTakenRows(events: readonly PentacleEvent[], by?: string) {
  const started = new Set<string>();
  for (const event of events) {
    if (!isNumberedRow(event) || event.client_origin === true) continue;
    const streamId = String(event.stream_id || '');
    const run = chatRun(streamId);
    if (run.newest === undefined) started.add(streamId);
    noteInRun(run, event.daemon_seq);
    run.filledBy = by;
  }
  for (const streamId of started) numberNewestReads(streamId);
}

// A read sent before the chat was decided is compared with what the chat holds right after that.
function numberNewestReads(streamId: string) {
  for (const pending of pendingRequests.values()) {
    if (pending.streamEventsStreamId === streamId && !pending.streamEventsHadResumeCursor) pending.streamEventsNumber ??= chatRun(streamId).newest;
  }
}

function withoutConfirmedRowsBelow(base: PentacleStreamState, streamId: string, seq: number) {
  const rows = peekEventsForStream(base, streamId);
  const events = rows.filter((event) => event.client_origin === true || !(event.daemon_seq < seq));
  return events.length === rows.length ? base : mutatePentacleEventBuckets(base, { type: 'replace-stream', streamId, events });
}

// A sent message whose confirming row lies below the position would stand next to newer rows without a mark.
function hideSentMessagesBelowPosition(previous?: PentacleStreamState) {
  for (const [streamId, position] of streamEventsResumeBeforeByStream) {
    const rows = state.eventBucketsByStream?.[streamId]?.events;
    if (!rows || rows === previous?.eventBucketsByStream?.[streamId]?.events) continue;
    const below = rows.filter((event) => event.client_origin === true && (confirmedSeq(event) ?? position) < position);
    if (!below.length) continue;
    const run = chatRun(streamId);
    const ids = new Set(below.map((event) => event.optimistic_id));
    run.sentBelow = [...run.sentBelow.filter((event) => !ids.has(event.optimistic_id)), ...below];
    state = mutatePentacleEventBuckets(state, { type: 'replace-stream', streamId, events: rows.filter((event) => !below.includes(event)) });
  }
}

// Load earlier has reached their confirming rows: they stand in their place again, as the phone sent them.
function withSentMessagesAbovePosition(base: PentacleStreamState, streamId: string) {
  const run = chatRun(streamId);
  const position = streamEventsResumeBeforeByStream.get(streamId);
  const back = run.sentBelow.filter((event) => position === undefined || confirmedSeq(event)! >= position);
  if (!back.length) return { base, numbers: new Set<number>() };
  run.sentBelow = run.sentBelow.filter((event) => !back.includes(event));
  return { numbers: new Set(back.map((event) => confirmedSeq(event)!)), base: mutatePentacleEventBuckets(base,
    { type: 'replace-stream', streamId, events: [...peekEventsForStream(base, streamId), ...back] }) };
}

// A row that Load earlier will bring.
function dropLiveRow(event: PentacleEvent) {
  rememberHarnessLiveApplied([event]);
  confirmWithoutRow(event);
}

/** A row that is not stored still confirms the sent message it is the echo of, by the same match as a stored one. */
function confirmWithoutRow(event: PentacleEvent) {
  if (String(event.kind || '').toUpperCase() !== 'USER' || event.client_origin === true) return;
  const streamId = String(event.stream_id || '');
  if (peekEventsForStream(state, streamId).some((row) => confirmedSeq(row) === event.daemon_seq)) return;
  const { next } = reconcileAcceptedUserEchoes(
    preserveUnprovedVoiceRows(state, applyPentacleEvent(state, event), [event]), [event], 'chat.event');
  const rows = peekEventsForStream(next, streamId);
  // A message returned to the prompt leaves the chat and is only marked. Any other one carries the row's number.
  if (isReturnedToPromptUserEvent(event) ? next.optimisticSends === state.optimisticSends
    : !rows.some((row) => row.client_origin === true && confirmedSeq(row) === event.daemon_seq)) return;
  const { sessions, drafts, workingByStream } = state;
  setState(mutatePentacleEventBuckets({ ...next, sessions, drafts, workingByStream }, { type: 'replace-stream', streamId,
    events: rows.filter((row) => row.client_origin === true || row.daemon_seq !== event.daemon_seq) }), false);
}

// The live rows that may be stored. One below the position that the chat lacks came after the page above it. One that
// confirmed two messages already adds nothing: its text is both of theirs.
function storableLiveRows(events: PentacleEvent[]) {
  return events.filter((event) => {
    if (!isNumberedRow(event)) return true;
    const streamId = String(event.stream_id || '');
    const below = event.daemon_seq < (streamEventsResumeBeforeByStream.get(streamId) ?? -Infinity);
    if (!below && String(event.kind || '').toUpperCase() !== 'USER') return true;
    const held = peekEventsForStream(state, streamId).filter((row) => confirmedSeq(row) === event.daemon_seq);
    if (held.length === 1 || (!held.length && !below)) return true;
    dropLiveRow(event);
    return false;
  });
}

/** Keeps a live row of an undecided chat out of the store. Its chat still moves in the list, and its send is settled. */
function waitForNewestAnswer(event: PentacleEvent) {
  const streamId = String(event.stream_id || '');
  if (!isNumberedRow(event) || !chatRun(streamId).undecided) return false;
  const run = chatRun(streamId);
  if (run.waiting.length >= WAITING_ROWS_MAX) {
    run.thrownOut = Math.max(run.thrownOut ?? -Infinity, ...run.waiting.map((row) => row.daemon_seq));
    run.waiting.forEach(confirmWithoutRow);
    run.waiting = [];
  }
  run.waiting.push(event);
  settleWaitingEcho(event);
  handOverSummary(streamId);
  if (run.overdue) showWaitingRows(streamId);
  else armWaitingRows(streamId);
  if (run.waiting.length === 1) askDecidingRead(streamId);
  return true;
}

function armWaitingRows(streamId: string) {
  const run = chatRun(streamId);
  if (chatReaders.has(streamId) || !run.waiting.length) return;
  run.showTimer ??= setTimeout(() => {
    run.showTimer = undefined;
    run.overdue = true;
    showWaitingRows(streamId);
  }, WAITING_ROWS_SHOWN_AFTER_MS);
}

/** A reader is on older rows of a chat: until every one has left, no confirmed row leaves by a cut. Returns the leaving. */
export function holdPentacleChatRows(streamId: string) {
  chatReaders.set(streamId, (chatReaders.get(streamId) ?? 0) + 1);
  const run = chatRuns.get(streamId);
  if (run?.showTimer) clearTimeout(run.showTimer);
  if (run) Object.assign(run, { showTimer: undefined, overdue: false });
  expandForReader(streamId);
  noteChatBehind();
  let left = false;
  return () => {
    if (left) return;
    left = true;
    const readers = chatReaders.get(streamId)! - 1;
    if (readers) chatReaders.set(streamId, readers);
    else {
      chatReaders.delete(streamId);
      if (readerExpanded.delete(streamId)) limitAgain(streamId);
      noteChatBehind();
      decideAfterReaders(streamId);
    }
  };
}

// The limit takes no row out of a chat while someone reads it. It counts again with the first row after that.
function expandForReader(streamId: string) {
  const expanded = state.historyExpandedStreamIds ?? [];
  if (expanded.includes(streamId)) return;
  readerExpanded.add(streamId);
  setState({ ...state, historyExpandedStreamIds: [...expanded, streamId] }, false);
}

function limitAgain(streamId: string) {
  setState({ ...state, historyExpandedStreamIds: state.historyExpandedStreamIds?.filter((id) => id !== streamId) }, false);
}

function decideAfterReaders(streamId: string) {
  const run = chatRuns.get(streamId);
  if (!run?.undecided || !state.connected) return;
  armWaitingRows(streamId);
  if (run.retryTimer) clearTimeout(run.retryTimer);
  run.retryTimer = undefined;
  askDecidingRead(streamId);
}

function settleWaitingEcho(event: PentacleEvent) {
  if (String(event.kind || '').toUpperCase() !== 'USER' || event.client_origin === true) return;
  publishVoiceUser(event);
  for (const optimisticId of matchingOptimisticIdsForServerUser(event, state)) {
    const requestIdValue = state.optimisticSends?.[optimisticId]?.request_id;
    const pending = requestIdValue ? pendingRequests.get(requestIdValue) : undefined;
    if (!pending) continue;
    if (pending.retryTelemetry) emitRetryTelemetry(pending.retryTelemetry, 'chat.event', 'sent');
    settlePendingRequest(requestIdValue!)?.resolve(true);
  }
}

function keptByStore(events: PentacleEvent[]) {
  return applyFetchedStreamEvents(initialPentacleStreamState, events).events.length > 0;
}

// The newest waiting row moves its chat in the list, the first at once and then one a chat in every batch window. The
// count of waiting rows goes with it, so that a burst is one step on the screen.
function handOverSummary(streamId: string) {
  summariesDue.add(streamId);
  if (!summaryTimer) handOverSummaries();
}

function handOverSummaries() {
  summaryTimer = null;
  if (!summariesDue.size) return;
  let next = state;
  for (const streamId of summariesDue) {
    const event = [...(chatRuns.get(streamId)?.waiting ?? [])].reverse().find((row) => keptByStore([row]));
    const session = next.sessions.find((item) => item.stream_id === streamId);
    if (!event || !session || Date.parse(String(event.timestamp)) < Date.parse(String(session.last_event_at))) continue;
    next = applyPentacleSessionSummary(next, {
      stream_id: session.stream_id, host: session.host, provider: session.provider, session_name: session.session_name,
      last_event_at: event.timestamp, last_text: event.text, last_kind: event.kind, draft: session.draft || '',
      pending: session.pending || false, working: session.working || false, working_label: String(session.working_label || ''), online: true,
    });
  }
  summariesDue.clear();
  summaryTimer = setTimeout(handOverSummaries, focusedStreamId ? FOCUSED_LIVE_EVENT_BATCH_DELAY_MS : BACKGROUND_LIVE_EVENT_BATCH_DELAY_MS);
  const changed = setState(next, false);
  if (noteChatBehind(false) || changed) emit();
}

function stopSummaries() {
  if (summaryTimer) clearTimeout(summaryTimer);
  summaryTimer = null;
  summariesDue.clear();
}

/** The rows of a piece that no earlier piece of its answer brought, each once, and a row that has grown since. */
function newInAnswer(pending: PendingRequest, events: PentacleEvent[], streamId: string, base = state) {
  const taken = new Map(onceEach(pending.streamEvents ?? []).map((event) => [event.daemon_seq, event.text]));
  return rowsBeyondHeld(streamId, onceEach(events), base).filter((event) => taken.get(event.daemon_seq) !== event.text);
}

// Each row once, with its longest text, in the order it first came.
function onceEach(events: PentacleEvent[]) {
  const rows = new Map<number, PentacleEvent>();
  for (const event of events) {
    const prior = rows.get(event.daemon_seq);
    rows.set(event.daemon_seq, prior ? mergeProgressiveUpdate(prior, event) ?? prior : event);
  }
  return [...rows.values()];
}

/**
 * The chat takes live rows again, beginning with those that waited. Rows below a cut are dropped, and so are new ones
 * below `oldest`, where an answer said that the service has none: they were of an earlier session.
 */
function decideChat(streamId: string, oldest = -Infinity, held = Infinity) {
  const run = chatRun(streamId);
  const waiting = run.waiting.filter((event) => {
    if (event.daemon_seq >= oldest || event.daemon_seq <= held) return true;
    dropLiveRow(event);
    return false;
  });
  stopChatRunTimers(run);
  Object.assign(run, { undecided: false, cutAbove: undefined, waiting: [], thrownOut: undefined, overdue: false, failures: 0 });
  decidingReads.delete(streamId);
  summariesDue.delete(streamId);
  if (waiting.length) {
    const rows = storableLiveRows(onceEach(waiting));
    applyRequestStreamEvents(rowsBeyondHeld(streamId, rows), 'chat.event', false);
    noteTakenRows(rows);
  }
  numberNewestReads(streamId);
  noteChatBehind();
}

// Pieces come newest first. Once they reach a row held nothing is missing between, so the new rows do not wait for the
// older pieces behind.
function decideByPieces(streamId: string, pending: PendingRequest) {
  const rows = pending.streamEvents ?? [];
  if (pending.streamEventsHadResumeCursor || !rows.length || !chatRun(streamId).undecided || refusedAnswer(pending, rows, streamId)) return;
  const numbers = rows.map((event) => event.daemon_seq);
  const position = streamEventsResumeBeforeByStream.get(streamId);
  // Without a limit only pieces that reach the run join it.
  if (judgeNewestAnswer(chatRun(streamId), position,
    { oldest: Math.min(...numbers), newest: Math.max(...numbers), count: numbers.length }, undefined) !== 'merge') return;
  // Rows below the position come with the end of the answer, which moves it.
  const taken = onceEach(rows).filter((event) => event.daemon_seq >= (position ?? -Infinity));
  applyRequestStreamEvents(rowsBeyondHeld(streamId, historyRows(taken, pending.assistantOrigins)), 'request_stream_events.chunk', false);
  noteTakenRows(taken);
  decideChat(streamId);
  emit();
}

// Nothing hides new rows for long: without an answer they are shown, and the older ones wait behind Load earlier.
function showWaitingRows(streamId: string) {
  const run = chatRun(streamId);
  // A new copy of a row held from before is no new row, and rows may be missing between the two.
  const rows = onceEach(run.waiting.filter((event) => event.daemon_seq > run.newest!));
  if (!run.undecided || !rows.length || !keptByStore(rows)) return;
  moveChatPosition(streamId, Math.min(...rows.map((event) => event.daemon_seq)));
  run.waiting = [];
  cutChat = streamId;
  try {
    applyRequestStreamEvents(rows, 'chat.event', false, undefined, undefined, undefined,
      withoutConfirmedRowsBelow(state, streamId, Infinity));
  } finally { cutChat = undefined; }
  noteTakenRows(rows);
  decideChat(streamId);
  emit();
}

function moveChatPosition(streamId: string, seq: number) {
  chatRun(streamId).cuts = nextCut();
  streamEventsResumeBeforeByStream.set(streamId, seq);
  olderHistory.delete(streamId);
  emitStreamEventsCursorChanged(streamId, false);
}

function newestReadOnItsWay(streamId: string) {
  return (focusedStreamId === streamId && focusedTailReadyGeneration !== currentSocketGeneration) ||
    focusedTailAfterInventory?.streamId === streamId ||
    [...pendingRequests.values()].some((pending) => pending.streamEventsStreamId === streamId && !pending.streamEventsHadResumeCursor);
}

function askDecidingRead(streamId: string) {
  if (!chatRuns.get(streamId)?.undecided || newestReadOnItsWay(streamId)) return;
  if (focusedStreamId === streamId) {
    void refetchFocusedStreamTail()?.catch(() => undefined);
    return;
  }
  decidingReads.add(streamId);
  drainDecidingReads();
}

// Two at a time, the front desk first, then in the order the rows came.
function drainDecidingReads() {
  while (activeDecidingReads < INTENT_PREFETCH_CONCURRENCY && decidingReads.size) {
    const assistant = getAssistantStreamId();
    const streamId = decidingReads.has(assistant) ? assistant : decidingReads.values().next().value!;
    decidingReads.delete(streamId);
    if (!chatRuns.get(streamId)?.undecided || newestReadOnItsWay(streamId)) continue;
    activeDecidingReads += 1;
    const generation = currentSocketGeneration;
    void requestStreamEvents(streamId, INTENT_PREFETCH_FETCH_LIMIT, { purpose: 'prefetch', background: true })
      .catch(() => undefined)
      .finally(() => {
        if (generation !== currentSocketGeneration) return;
        activeDecidingReads -= 1;
        drainDecidingReads();
      });
  }
}

// A read that should have decided did not. The next one waits longer each time.
function noteNewestReadFailed(streamId: string) {
  const run = chatRun(streamId);
  if (!run.undecided || run.retryTimer) return;
  run.slow = streamId === focusedStreamId;
  noteChatBehind();
  run.retryTimer = setTimeout(() => {
    run.retryTimer = undefined;
    if (focusedStreamId === streamId || run.waiting.length) askDecidingRead(streamId);
  }, newestReadPause(run.failures++));
}

function canRequestOlderStreamEventsPage(streamId: string) {
  const key = String(streamId || '').trim();
  if (!key || !streamEventsResumeBeforeByStream.has(key) || olderHistory.get(key) === false) return false;
  const profile = state.homeProfile;
  if (!profile || profile.primary || key !== getAssistantStreamId()) return true;
  // A new login has no pre-conversation backlog to scan.
  return profile.first_seq !== undefined && streamEventsResumeBeforeByStream.get(key)! > profile.first_seq;
}

function invalidateStreamSliceCache(streamId: string) {
  const prefix = `${streamId}|`;
  for (const key of streamSliceCache.keys()) {
    if (key.startsWith(prefix)) streamSliceCache.delete(key);
  }
}

function emitStreamEventsCursorChanged(streamId: string, notify = true) {
  if (!streamId) return;
  invalidateStreamSliceCache(streamId);
  emitHarnessUiTrace('stream_events_cursor_update', {
    stream_id: streamId,
    before_daemon_seq: streamEventsResumeBeforeByStream.get(streamId) ?? null,
    older_exhausted: olderHistory.get(streamId) === false,
    has_older_history_page: canRequestOlderStreamEventsPage(streamId),
  });
  if (notify) emit();
}

function updateStreamEventsResumeCursor(streamId: string, events: PentacleEvent[], notify = true) {
  const before = streamEventsResumeBeforeByStream.get(streamId);
  let oldest = before ?? chatRun(streamId).oldest;
  for (const event of events) {
    if (event.stream_id !== streamId) continue;
    const seq = eventSeq(event);
    if (seq === undefined) continue;
    oldest = oldest === undefined ? seq : Math.min(oldest, seq);
  }
  if (oldest !== undefined) {
    streamEventsResumeBeforeByStream.set(streamId, oldest);
    // Only re-open the possibility of older pages when we actually learned about an event
    // older than the one we already held. Clearing unconditionally let any later refetch of
    // the NEWEST events (freshness-guard, focused-refetch) wipe a proven exhaustion and
    // resurrect the phantom affordance.
    // Reopen when we learn a cursor we did not have, or one older than we held. Requiring a
    // PRIOR cursor here would strand a stream that was marked exhausted by an empty response
    // (which sets no cursor at all): the first real backfill afterwards could never clear the
    // flag, permanently hiding history that does exist.
    if (before === undefined || oldest < before) {
      olderHistory.delete(streamId);
    }
  }
  if (streamEventsResumeBeforeByStream.get(streamId) !== before) {
    emitStreamEventsCursorChanged(streamId, notify);
    return true;
  }
  return false;
}

// The per-stream limit drops the oldest rows. Older pages must then resume at the
// oldest row still held, or Load earlier would skip everything that was dropped.
function rewindCappedHistoryCursors(previous: PentacleStreamState) {
  for (const [streamId, run] of chatRuns) {
    const before = streamEventsResumeBeforeByStream.get(streamId) ?? run.oldest;
    const bucket = state.eventBucketsByStream?.[streamId], held = previous.eventBucketsByStream?.[streamId];
    if (before === undefined || !bucket || bucket === held) continue;
    // The limit never takes the phone's own messages, so one says nothing about the rows around it.
    const rows = bucket.events.filter((event) => event.client_origin !== true);
    const oldest = Math.min(...(rows.length ? rows : bucket.events).flatMap((event) => confirmedSeq(event) ?? []));
    if (oldest === Infinity || oldest <= before) continue;
    // A row at or above the position has left, or never got in, whatever the chat holds now.
    const own = new Set(bucket.events.flatMap((event) => (event.client_origin === true && confirmedSeq(event)) || []));
    const left = (event: PentacleEvent) => event.stream_id === streamId && confirmedSeq(event)! >= before && confirmedSeq(event)! < oldest
      && !own.has(confirmedSeq(event)!);
    if (!held?.events.some(left) && !arrivingRows.some((event) => left(event) && keptByStore([event]))) continue;
    streamEventsResumeBeforeByStream.set(streamId, oldest);
    olderHistory.delete(streamId);
    emitStreamEventsCursorChanged(streamId, false);
  }
}

// An older page lifts the per-stream limit while its chat stays open. Otherwise
// the limit would drop the page again.
function expandOpenHistory(streamId: string) {
  const expanded = state.historyExpandedStreamIds ?? [];
  if (focusedStreamId !== streamId) return;
  readerExpanded.delete(streamId);
  if (expanded.includes(streamId)) return;
  setState({ ...state, historyExpandedStreamIds: [...expanded, streamId] }, false);
}

function confirmedOlderPage(streamId: string, generation?: string) {
  const position = streamEventsResumeBeforeByStream.get(streamId);
  const proof = olderHistory.get(streamId);
  if (position === undefined || proof === false) return false;
  const run = chatRuns.get(streamId);
  // A cut or eviction can put previously confirmed rows below the resume position.
  return (run?.oldest !== undefined && run.generation === generation && run.oldest < position)
    || (proof !== undefined && proof.generation === generation && proof.connection === currentSocketGeneration);
}

// Only an accepted terminal answer can speak for its oldest row, including all chunks.
// A newer tail may be full of rows already held above the current paging position.
function noteCompletedStreamEventsRequest(streamId: string, events: PentacleEvent[], pending: PendingRequest,
  more: unknown, limited: boolean) {
  const changed = updateStreamEventsResumeCursor(streamId, events, false);
  const position = streamEventsResumeBeforeByStream.get(streamId);
  const previous = olderHistory.get(streamId);
  const atPosition = events.length > 0 && Math.min(...events.map(event => event.daemon_seq)) === position;
  const requested = pending.streamEventsLimit;
  if (!limited && typeof more === 'boolean' && (events.length || !more)) {
    if (!answersPresentSession(pending, streamId) || (events.length && !atPosition)) return changed;
    olderHistory.set(streamId, more ? { connection: currentSocketGeneration,
      generation: state.sessions.find(row => row.stream_id === streamId)?.session_generation } : false);
  } else if (!limited && requested && requested > 0 && new Set(events.map(eventSeq)).size < requested) {
    // Older services can close the cursor with a short answer, never confirm it by size.
    olderHistory.set(streamId, false);
  } else if (previous && (atPosition || limited || !events.length)) olderHistory.delete(streamId);
  if (olderHistory.get(streamId) === previous) return changed;
  emitStreamEventsCursorChanged(streamId, false);
  return true;
}

function eventParentSeq(event: PentacleEvent) {
  const raw = event.raw || {};
  const parent = Number(raw.parent_seq || raw.parent_daemon_seq || raw.parent_sequence);
  return Number.isFinite(parent) ? parent : undefined;
}

// CHAT_EVENT_RECEIVED is a per-event firehose. It exists for dev/harness
// diagnostics only; in a production (release) build it must emit nothing —
// otherwise every daemon-v2 chat.event pays a JSON.stringify + console.log in
// the message handler. Dev and harness builds keep the mirror.
// (public behavior contract defect 3.)
export function isPerEventTelemetrySuppressed(
  isDev: boolean = typeof __DEV__ !== 'undefined' ? __DEV__ : false,
  harness: string | undefined = process.env.EXPO_PUBLIC_HARNESS,
): boolean {
  return !isDev && harness !== '1';
}

function logChatEventReceived(event: PentacleEvent, source: string) {
  if (isPerEventTelemetrySuppressed()) return;
  // Harness-only mirror gate. Production receives every chat.event so the
  // sidebar's last_text preview updates from the reducer, but in the harness
  // build that firehose feeds [TELEMETRY] and floods idevicesyslog on device.
  // Mirror only events for chat(s) the scenario is driving / observing
  // (harnessActiveStreams in harnessRuntime); production is unaffected because
  // the env-flag short-circuit returns false and logTelemetry remains the
  // sole emitter. See harnessRuntime § "Harness-active-stream tracker".
  if (
    process.env.EXPO_PUBLIC_HARNESS === '1' &&
    harnessRuntime.isArmed() &&
    (
      (harnessRuntime.hasAction('composite_chat_load_probe') && String(event.kind || '').toUpperCase() !== 'USER') ||
      !harnessRuntime.isStreamHarnessActive(String(event.stream_id || '')) ||
      (
        harnessRuntime.hasAction('composite_chat_load_probe') &&
        source === 'chat.event' &&
        focusedStreamId !== String(event.stream_id || '')
      )
    )
  ) {
    return;
  }
  logTelemetry(TELEMETRY_EVENTS.CHAT_EVENT_RECEIVED, {
    stream_id: event.stream_id,
    kind: event.kind,
    seq: eventSeq(event),
    parent_seq: eventParentSeq(event),
    provider: event.provider,
    source,
  });
}

function recordTranscriptResume(events: PentacleEvent[], source: string) {
  if (!resumePendingAfterClose || events.length === 0) return;

  const byStream = new Map<string, PentacleEvent[]>();
  for (const event of events) {
    const streamId = String(event.stream_id || '');
    if (!streamId) continue;
    byStream.set(streamId, [...(byStream.get(streamId) || []), event]);
  }

  for (const [streamId, streamEvents] of byStream) {
    const seqs = streamEvents
      .map(eventSeq)
      .filter((seq): seq is number => seq !== undefined)
      .sort((a, b) => a - b);
    if (seqs.length === 0) continue;
    const previousSeq = lastEventSeqByStream.get(streamId);
    const firstSeq = seqs[0];
    logTelemetry(TELEMETRY_EVENTS.CHAT_TRANSCRIPT_RESUMED, {
      stream_id: streamId,
      from_seq: previousSeq ?? null,
      gap: previousSeq === undefined ? 0 : Math.max(0, firstSeq - previousSeq - 1),
      first_seq: firstSeq,
      source,
    });
  }

  resumePendingAfterClose = false;
}

function rememberEventSeqs(events: PentacleEvent[]) {
  for (const event of events) {
    const streamId = String(event.stream_id || '');
    const seq = eventSeq(event);
    if (!streamId || seq === undefined) continue;
    const previous = lastEventSeqByStream.get(streamId);
    if (previous === undefined || seq > previous) {
      lastEventSeqByStream.set(streamId, seq);
    }
  }
}

function applyEvent(event: PentacleEvent) {
  recordTranscriptResume([event], 'chat.event');
  rememberEventSeqs([event]);
  const before = state;
  const streamId = String(event.stream_id || '');
  const beforeOptimisticSignature = optimisticSignatureForState(before, streamId);
  const beforeEventsCount = before.events.length;
  const startedAt = monotonicNowMs();
  const reduceStartedAt = monotonicNowMs();
  const next = withLivePublications(applyPentacleEvent(state, event), [event]);
  const reduceMs = monotonicNowMs() - reduceStartedAt;
  const setStateStartedAt = monotonicNowMs();
  const deferHarnessLiveEmit = process.env.EXPO_PUBLIC_HARNESS === '1';
  const stateChanged = setState(next, !deferHarnessLiveEmit);
  const appliedBurstIds = rememberHarnessLiveApplied([event], next, before);
  if (deferHarnessLiveEmit && stateChanged) {
    queueHarnessLiveApplyTiming(setStateStartedAt, {
    source: 'chat.event.immediate',
    immediate_reason: liveImmediateApplyReason || null,
    applied_count: 1,
    applied_burst_ids: appliedBurstIds,
    before_events_count: beforeEventsCount,
    after_events_count: next.events.length,
    duration_ms: Math.round((monotonicNowMs() - startedAt) * 10) / 10,
    reduce_ms: Math.round(reduceMs * 10) / 10,
    is_focused: focusedStreamId === streamId,
    classifier_timer_armed: liveStreamEventsTimer !== null,
    classifier_prev_global_seq: lastLiveBatchGlobalSeq ?? null,
    classifier_global_gap: eventSeq(event) !== undefined && lastLiveBatchGlobalSeq !== undefined
      ? eventSeq(event)! - lastLiveBatchGlobalSeq
      : null,
    first_seq: eventSeq(event) ?? null,
    last_seq: eventSeq(event) ?? null,
  });
    emit();
  }
  if (streamId && beforeOptimisticSignature && !optimisticSignatureForState(next, streamId)) {
    postOptimisticDrainByStream.add(streamId);
  }
  logFirstEventAfterSendIfTransitioned(before, next, event.stream_id);
  return next;
}

function recordHarnessSummaryInbound(streamId: string, lastText: string | undefined | null) {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1') return;
  summaryFlowDiagnostics?.recordSummaryInbound(streamId);
  if (summaryFlowDiagnostics?.wouldStripSummary(lastText)) {
    summaryFlowDiagnostics.recordSummaryStrip(streamId, lastText);
  }
}

function recordHarnessEventOutcome(
  inboundEvents: readonly PentacleEvent[],
) {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !eventFlowDiagnostics) return;
  const seenInboundSeqs = new Set<string>();
  const persistedByStream: Record<string, number> = {};

  for (const event of inboundEvents) {
    const streamId = String(event.stream_id || '');
    if (!streamId) continue;
    const seqKey = eventSeqKey(event);
    const duplicate = Boolean(seqKey && (harnessPersistedEventSeqKeys.has(seqKey) || seenInboundSeqs.has(seqKey)));
    if (seqKey) seenInboundSeqs.add(seqKey);
    const reason = eventFlowDiagnostics.classifyDrop(event, { duplicate });
    if (reason) {
      eventFlowDiagnostics.recordDrop(streamId, reason);
      continue;
    }
    if (seqKey) {
      harnessPersistedEventSeqKeys.add(seqKey);
      persistedByStream[streamId] = (persistedByStream[streamId] || 0) + 1;
    }
  }

  for (const [streamId, delta] of Object.entries(persistedByStream)) {
    eventFlowDiagnostics.recordPersistedDelta(streamId, delta);
  }
}

function clearTimers() {
  pendingHarnessLiveApplyTiming = null;
  if (deferredConnectTimer) {
    clearTimeout(deferredConnectTimer);
    deferredConnectTimer = null;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (preOpenConnectTimer) {
    clearTimeout(preOpenConnectTimer);
    preOpenConnectTimer = null;
  }
  clearHeartbeatTimer();
  clearForegroundProbeTimer();
  if (foregroundResyncTimer) {
    clearTimeout(foregroundResyncTimer);
    foregroundResyncTimer = null;
  }
  if (pendingCloseRetryTimer) {
    clearTimeout(pendingCloseRetryTimer);
    pendingCloseRetryTimer = null;
  }
  awaitingPongSince = null;
  pendingForegroundProbe = false;
  if (deferredStreamEventsTimer) {
    clearTimeout(deferredStreamEventsTimer);
    deferredStreamEventsTimer = null;
  }
  deferredStreamEventBatches.length = 0;
  if (liveStreamEventsTimer) {
    clearTimeout(liveStreamEventsTimer);
    liveStreamEventsTimer = null;
  }
  liveStreamEventBatch = [];
  lastLiveBatchSeqByStream.clear();
  lastLiveBatchKindByStream.clear();
  lastLiveBatchGlobalSeq = undefined;
  lastLiveBatchGlobalKind = undefined;
  harnessPendingLiveSeqCounts.clear();
  harnessPendingLiveCount = 0;
  harnessMaxAppliedLiveSeq = 0;
  harnessMaxReceivedLiveSeq = 0;
  clearHarnessAllChatsCohort();
  promptedPendingOptimisticSignatureByStream.clear();
  postOptimisticDrainByStream.clear();
  deferredBackgroundLiveEventsByStream.clear();
  harnessPersistedEventSeqKeys.clear();
}

function clearDisconnectBannerTimer() {
  if (disconnectBannerTimer) {
    clearTimeout(disconnectBannerTimer);
    disconnectBannerTimer = null;
  }
  pendingDisconnectBannerGeneration = null;
}

function scheduleDisconnectBanner(generation: number, message = 'Pentacle stream disconnected') {
  clearDisconnectBannerTimer();
  pendingDisconnectBannerGeneration = generation;
  disconnectBannerTimer = setTimeout(() => {
    if (pendingDisconnectBannerGeneration !== generation) return;
    disconnectBannerTimer = null;
    pendingDisconnectBannerGeneration = null;
    if (state.connected) return;
    serviceHold ??= 'waiting';
    updateState({ lastError: message, connecting: false });
  }, DISCONNECT_BANNER_GRACE_MS);
}

/** The first snapshot on this very socket: the service has accepted the phone. */
function serviceAccepted() {
  return snapshotReceivedGeneration === currentSocketGeneration;
}

function endServiceHold() {
  const refused = serviceHold === 'refused';
  serviceHold = undefined;
  if (!refused) return;
  reconnectAttempt = 0;
  updateState({ lastError: undefined });
}

function scheduleReconnect(generation = currentSocketGeneration) {
  if (subscribers === 0 || reconnectTimer) return;
  const delay = RECONNECT_STEPS_MS[Math.min(reconnectAttempt, RECONNECT_STEPS_MS.length - 1)];
  const attempt = reconnectAttempt + 1;
  logTelemetry(TELEMETRY_EVENTS.CHAT_WS_RECONNECT_ATTEMPT, {
    backoff_ms: delay,
    attempt,
    subscriber_count: subscribers,
  });
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    if (!socketGenerationMatches(generation)) return;
    reconnectTimer = null;
    connect();
  }, delay);
}

function forceCloseSocketForLiveness(
  generation: number,
  socket: WebSocket,
  reason: string,
  lastError?: string,
  closed?: { code?: number; wasClean?: boolean },
) {
  if (!socketGenerationMatches(generation) || socket !== ws) return;
  if (lastError) serviceHold ??= 'waiting';
  livenessCloseGeneration = generation;
  livenessCloseErrorMessage = reason === 'rpc_timeout'
    ? 'Pentacle command timed out'
    : 'Pentacle stream disconnected';
  holdAssistantOriginsForSocketClose();
  updateState({ connected: false });
  pendingReconnectSurvivorGeneration ??= generation;
  failAmbiguousOptimisticSends(
    generation,
    reason === 'rpc_timeout'
      ? 'delivery_unconfirmed_after_rpc_timeout'
      : 'delivery_unconfirmed_after_disconnect',
  );
  invalidateCurrentSocketGeneration(true);
  ws = null;
  clearTimers();
  resumePendingAfterClose = true;
  logTelemetry(TELEMETRY_EVENTS.CHAT_WS_CLOSE, {
    reason,
    code: closed?.code ?? 4000,
    was_clean: Boolean(closed?.wasClean),
    ...(!closed && { source: 'liveness_force_close' }),
    subscriber_count: subscribers,
  });
  const pendingErrorMessage = livenessCloseErrorMessage;
  livenessCloseGeneration = null;
  livenessCloseErrorMessage = 'Pentacle stream disconnected';
  failPendingRequests(new Error(pendingErrorMessage));
  updateState({ connected: false, connecting: true, ...(lastError && { lastError }) });
  scheduleDisconnectBanner(generation, lastError ?? pendingErrorMessage);
  try {
    socket.close(4000, reason);
  } catch {}
  scheduleReconnect();
}

// A refused named session loses its summary at the same time as its rows.
// The local draft and outgoing queues are separate from the server preview.
function clearRefusedHome() {
  if (!state.homeProfile) return;
  const home = getAssistantStreamId();
  forgetHomeReads(home);
  forgetChatRun(home);
  // A later timer or socket close must not put refused Home rows back.
  const keep = (event: PentacleEvent) => event.stream_id !== home;
  liveStreamEventBatch = liveStreamEventBatch.filter(keep);
  deferredBackgroundLiveEventsByStream.delete(home);
  for (const batch of deferredStreamEventBatches) batch.events = batch.events.filter(keep);
  const cleared: PhoneState = {
    ...state, homeProfile: undefined, notifications: [], messageSummaries: undefined,
    sessions: state.sessions.map(session => session.stream_id === home
      ? { ...session, last_text: '', last_text_provenance: undefined, last_kind: '', draft: '' }
      : session),
  };
  setState(mutatePentacleEventBuckets(cleared, { type: 'evict-stream', streamId: home }));
}

const accessRefusals = new Set<() => void>();
/** The service refuses this phone or its credential. Told before anything else hears of it, so what was kept is gone first. */
export function subscribeAccessRefusal(listener: () => void) {
  accessRefusals.add(listener);
  return () => { accessRefusals.delete(listener); };
}
function announceAccessRefusal() {
  // One that fails stops nothing.
  for (const refused of accessRefusals) try { refused(); } catch (error) { console.warn('A listener to the refused access failed', error); }
}
/** The service gives these codes to any request of a phone that it does not accept. They are not about what was asked for. */
const refusesPhone = (code: unknown) => code === 'operator_credential_revoked' || code === 'operator_auth_invalid' || code === 'authentication_required';

const historyDenials = new Set<(streamId: string) => void>();
/** The service refuses the history of one chat. */
export function subscribeHistoryDenial(listener: (streamId: string) => void) {
  historyDenials.add(listener);
  return () => { historyDenials.delete(listener); };
}
function announceHistoryDenial(streamId: string) { for (const denied of historyDenials) denied(streamId); }

/** The service does not accept this phone. It answers an expired challenge the same way, so the phone keeps trying. */
function refuseAccess(generation: number, socket: WebSocket, reason: string, closed?: { code?: number; wasClean?: boolean }) {
  if (!socketGenerationMatches(generation) || socket !== ws) return;
  announceAccessRefusal();
  serviceHold = 'refused';
  invalidateAssistantThreadOrigins();
  clearRefusedHome();
  forceCloseSocketForLiveness(generation, socket, reason, reason, closed);
}

function sendLivenessPing(
  generation: number,
  socket: WebSocket,
  sendFailureReason: string,
  timeoutReason: string | null,
  timeoutMs: number,
  requiresFocusedForeground = false,
) {
  if (!socketGenerationMatches(generation) || socket !== ws) return;
  if (socket.readyState !== WebSocket.OPEN) return;
  if (requiresFocusedForeground && !isFocusedForeground()) return;
  if (hasPendingUpload(generation, socket)) {
    clearForegroundProbeTimer();
    awaitingPongSince = null;
    return;
  }
  const probeStartedAt = monotonicNowMs();
  try {
    socket.send(JSON.stringify({ type: 'ping' }));
    awaitingPongSince = probeStartedAt;
  } catch {
    forceCloseSocketForLiveness(generation, socket, sendFailureReason);
    return;
  }
  if (!timeoutReason) return;
  clearForegroundProbeTimer();
  foregroundProbeTimer = setTimeout(() => {
    foregroundProbeTimer = null;
    if (!socketGenerationMatches(generation) || socket !== ws) return;
    if (socket.readyState !== WebSocket.OPEN) return;
    if (requiresFocusedForeground && !isFocusedForeground()) return;
    if (hasPendingUpload(generation, socket) || usesLenientFocusedProbeWindow(generation, socket)) {
      if (awaitingPongSince === probeStartedAt) awaitingPongSince = null;
      return;
    }
    if (lastFrameReceivedAt <= probeStartedAt) {
      forceCloseSocketForLiveness(generation, socket, timeoutReason);
    }
  }, timeoutMs);
}

function usesLenientFocusedProbeWindow(generation: number, socket: WebSocket) {
  let hasHistoryRequest = false;
  for (const request of pendingRequests.values()) {
    if (request.generation !== generation || request.socket !== socket) continue;
    if (request.requestPrefix === 'send') return false;
    if (request.requestPrefix === 'request_stream_events') hasHistoryRequest = true;
  }
  return hasHistoryRequest;
}

function focusedProbeTimeoutMs(generation: number, socket: WebSocket) {
  return snapshotReceivedGeneration !== generation || usesLenientFocusedProbeWindow(generation, socket)
    ? FOCUSED_HISTORY_PROBE_TIMEOUT_MS
    : FOCUSED_PROBE_TIMEOUT_MS;
}

function sendHeartbeatPing(generation: number, socket: WebSocket) {
  sendLivenessPing(generation, socket, 'heartbeat_send_failed', null, 0);
}

function sendFocusedLivenessProbe(
  generation: number,
  socket: WebSocket,
  source: 'focused_heartbeat' | 'focused_interaction',
  timeoutOverrideMs?: number,
) {
  const timeoutMs = snapshotReceivedGeneration !== generation
    ? FOCUSED_HISTORY_PROBE_TIMEOUT_MS
    : timeoutOverrideMs ?? focusedProbeTimeoutMs(generation, socket);
  if (source === 'focused_heartbeat') {
    logTelemetry(TELEMETRY_EVENTS.CHAT_FOCUSED_LIVENESS_PROBE, {
      source,
      stream_id: focusedStreamId,
      timeout_ms: timeoutMs,
      already_pending: false,
      app_state: lastAppState,
    });
  }
  sendLivenessPing(
    generation,
    socket,
    `${source}_send_failed`,
    `${source}_timeout`,
    timeoutMs,
    true,
  );
}

function refreshHeartbeatTimer() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const intervalMs = desiredHeartbeatIntervalMs();
  if (pingTimer && activeHeartbeatIntervalMs === intervalMs) return;
  const generation = currentSocketGeneration;
  const socket = ws;
  clearHeartbeatTimer();
  activeHeartbeatIntervalMs = intervalMs;
  pingTimer = setInterval(() => {
    runHeartbeat(generation, socket);
  }, intervalMs);
}

function requestFocusedProbe(_source: 'focus' | 'foreground' | 'interaction' | 'send' | 'scroll' | 'tap' | 'pull') {
  if (!usesFocusedFastLiveness()) return false;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    connect();
    return true;
  }
  const now = monotonicNowMs();
  if (awaitingPongSince !== null) {
    if (_source === 'send') {
      sendFocusedLivenessProbe(
        currentSocketGeneration,
        ws,
        'focused_interaction',
        FOCUSED_PROBE_TIMEOUT_MS,
      );
      return true;
    }
    logTelemetry(TELEMETRY_EVENTS.CHAT_FOCUSED_LIVENESS_PROBE, {
      source: _source,
      stream_id: focusedStreamId,
      timeout_ms: focusedProbeTimeoutMs(currentSocketGeneration, ws),
      already_pending: true,
    });
    return true;
  }
  if (now - lastFocusedInteractionProbeAt < FOCUSED_INTERACTION_PROBE_DEBOUNCE_MS) return true;
  lastFocusedInteractionProbeAt = now;
  logTelemetry(TELEMETRY_EVENTS.CHAT_FOCUSED_LIVENESS_PROBE, {
    source: _source,
    stream_id: focusedStreamId,
    timeout_ms: focusedProbeTimeoutMs(currentSocketGeneration, ws),
    already_pending: false,
  });
  sendFocusedLivenessProbe(
    currentSocketGeneration,
    ws,
    'focused_interaction',
    _source === 'send' ? FOCUSED_PROBE_TIMEOUT_MS : undefined,
  );
  return true;
}

function runHeartbeat(generation: number, socket: WebSocket) {
  if (!socketGenerationMatches(generation) || socket !== ws) return;
  if (socket.readyState !== WebSocket.OPEN) return;
  if (lastAppState === 'active') void restoreOutboxOnConnection().catch(() => undefined);
  const now = monotonicNowMs();
  const desiredInterval = desiredHeartbeatIntervalMs();
  if (activeHeartbeatIntervalMs !== desiredInterval) {
    refreshHeartbeatTimer();
    return;
  }
  if (usesFocusedFastLiveness()) {
    if (awaitingPongSince === null) {
      sendFocusedLivenessProbe(generation, socket, 'focused_heartbeat');
    }
    return;
  }
  if (now - lastFrameReceivedAt >= WATCHDOG_NO_FRAME_MS) {
    if (pendingRequests.size > 0) return;
    forceCloseSocketForLiveness(generation, socket, 'watchdog_no_inbound_frame');
    return;
  }
  if (awaitingPongSince === null) {
    sendHeartbeatPing(generation, socket);
  }
}

// The front desk's tail on a new connection waits for that connection's inventory, so the one read carries
// the labels of its own rows and no colour read is needed for them. Its answer also serves the chat's mount
// fetch on that connection. A close rejects a tail still held.
type HeldFocusedTail = { homeMount?: SharedHomeMount; generation: number; streamId: string; promise: Promise<PentacleEvent[]>;
  resolve: (events: PentacleEvent[]) => void; reject: (error: unknown) => void };
let focusedTailAfterInventory: HeldFocusedTail | null = null;
// The connection whose open path has reached its tail read: until then, a focused front desk's tail is still to come.
let focusedTailReadyGeneration: number | null = null;
function refetchFocusedStreamTail(afterInventory = false): Promise<PentacleEvent[]> | undefined {
  const streamId = focusedStreamId;
  if (!streamId || !ws || ws.readyState !== WebSocket.OPEN) return undefined;
  if (!afterInventory && streamId === getAssistantStreamId() && sendInventoryGeneration !== currentSocketGeneration) {
    if (focusedTailAfterInventory?.generation !== currentSocketGeneration || focusedTailAfterInventory.streamId !== streamId) {
      dropHeldFocusedTail();
      let resolve!: HeldFocusedTail['resolve'], reject!: HeldFocusedTail['reject'];
      const promise = new Promise<PentacleEvent[]>((res, rej) => { resolve = res; reject = rej; });
      promise.catch(() => undefined);
      focusedTailAfterInventory = { generation: currentSocketGeneration, streamId, promise, resolve, reject };
    }
    return focusedTailAfterInventory.promise;
  }
  const generation = currentSocketGeneration;
  // The front desk's rows wait for the end of their answer, which proves their labels. So a chat without rows first
  // reads its newest messages in an answer of their own, and the whole window after it.
  const empty = streamId === getAssistantStreamId() && !holdsConfirmedRow(peekEventsForStream(state, streamId));
  const work = requestStreamEvents(streamId, empty ? INITIAL_CHAT_FETCH_LIMIT : FOCUSED_STREAM_REFETCH_LIMIT, { purpose: 'focused-refetch' });
  if (empty) work.then(() => {
    if (generation === currentSocketGeneration && streamId === focusedStreamId && canRequestOlderStreamEventsPage(streamId))
      void requestStreamEvents(streamId, FOCUSED_STREAM_REFETCH_LIMIT, { purpose: 'focused-refetch' }).catch(() => undefined).then(() => {
        // The first answer proved its own rows only. An unlabelled whole window leaves the rows below them to a colour read.
        if (generation === currentSocketGeneration && assistantInventory?.stream_id === streamId)
          queueOriginReads(originWindows(streamId, -Infinity, originProvenFrom).slice(0, 1));
      });
  }, () => undefined);
  // Settled without an accepted labelled answer for the present identity (failed, incomplete, unlabelled, or
  // answered for one since retired): the newest window is proven by a colour read after all.
  const unproven = () => {
    if (generation === currentSocketGeneration && assistantInventory?.stream_id === streamId && originProvenFrom === undefined)
      queueOriginReads(originWindows(streamId).slice(0, 1));
  };
  work.then(unproven, unproven);
  return work;
}

// At the connection's inventory, or at its first snapshot even without one: the tail is never held longer.
function refetchFocusedTailAfterInventory() {
  const held = focusedTailAfterInventory;
  if (!held || held.generation !== currentSocketGeneration) return;
  focusedTailAfterInventory = null;
  const work = held.streamId === focusedStreamId ? refetchFocusedStreamTail(true) : undefined;
  if (work && held.homeMount) {
    // The first inventory identifies a cold mount that joined before the snapshot.
    if (state.homeProfile) held.homeMount.reader = homeReader(state.homeProfile);
    const tail = streamEventsInFlight.get(streamEventsInFlightKey(held.streamId, 'focused-refetch'));
    if (tail?.purpose === 'focused-refetch') tail.homeMount = held.homeMount;
  }
  if (work) work.then(held.resolve, held.reject);
  else held.reject(new Error('Pentacle focused stream changed'));
}

function dropHeldFocusedTail() {
  focusedTailAfterInventory?.reject(new Error('Pentacle stream disconnected'));
  focusedTailAfterInventory = null;
}

// The focused chat's newest read of this connection, held for the inventory or in flight, as large as a
// mount fetch: that mount fetch shares it and takes its newest rows.
function sharedFocusedTail(streamId: string, purpose: StreamEventsRequestPurpose, limit?: number) {
  if (purpose !== 'mount-fetch' || streamId !== focusedStreamId || typeof limit !== 'number' ||
      limit > FOCUSED_STREAM_REFETCH_LIMIT) return undefined;
  const held = focusedTailAfterInventory;
  const active = streamEventsInFlight.get(streamEventsInFlightKey(streamId, 'focused-refetch'));
  const tail = held?.generation === currentSocketGeneration && held.streamId === streamId ? held
    : active?.purpose === 'focused-refetch' && (active.limit ?? 0) >= limit ? active : undefined;
  if (tail && streamId === getAssistantStreamId()) {
    tail.homeMount ??= { history: state.eventBucketsByStream?.[streamId]?.requestsByWindow?.history };
  }
  return tail;
}

function newestEvents(events: PentacleEvent[], limit: number) {
  const keep = new Set(events.map(e => e.daemon_seq).sort((x, y) => y - x).slice(0, limit));
  return events.filter(e => keep.has(e.daemon_seq));
}

function probeForegroundSocket(generation: number, socket: WebSocket) {
  if (!socketGenerationMatches(generation) || socket !== ws) return;
  if (socket.readyState !== WebSocket.OPEN) return;
  sendLivenessPing(
    generation,
    socket,
    'foreground_probe_send_failed',
    'foreground_probe_timeout',
    FOREGROUND_PROBE_TIMEOUT_MS,
  );
}

function runForegroundResync(needsProbe: boolean) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    connect();
    return;
  }
  const generation = currentSocketGeneration;
  const socket = ws;
  void refetchFocusedStreamTail();
  if (needsProbe && awaitingPongSince === null) {
    probeForegroundSocket(generation, socket);
  }
  refreshHeartbeatTimer();
}

function scheduleForegroundResync() {
  const now = monotonicNowMs();
  pendingForegroundProbe = pendingForegroundProbe || (!focusedStreamId && now - lastFrameReceivedAt >= WATCHDOG_NO_FRAME_MS);
  lastFrameReceivedAt = now;
  if (!focusedStreamId) {
    awaitingPongSince = null;
  }
  if (foregroundResyncTimer) {
    clearTimeout(foregroundResyncTimer);
  }
  foregroundResyncTimer = setTimeout(() => {
    foregroundResyncTimer = null;
    const needsProbe = pendingForegroundProbe;
    pendingForegroundProbe = false;
    runForegroundResync(needsProbe);
  }, FOREGROUND_RESYNC_DEBOUNCE_MS);
}

function handlePentacleAppStateChange(nextState: AppStateStatus) {
  const previous = lastAppState;
  lastAppState = nextState;
  refreshHeartbeatTimer();
  if (nextState !== 'active') return;
  refreshChatTimeZone();
  if (previous === 'active') return;
  failOldWaitingTexts();
  if (state.lastError === 'app_too_old' || state.lastError === 'daemon_too_old') {
    reconnectPentacleStream();
    return;
  }
  requestFocusedProbe('foreground');
  scheduleForegroundResync();
  void restoreOutboxOnConnection().catch(() => undefined);
  void ensurePendingSessionClosesHydrated().then(() => drainPendingSessionCloses());
}

try {
  AppState.addEventListener('change', handlePentacleAppStateChange);
} catch {
  // Some non-RN test environments provide a partial AppState shim.
}

function failPendingRequests(error: Error) {
  let next = state;
  for (const [streamId, bucket] of Object.entries(state.eventBucketsByStream ?? {})) {
    const coverageByWindow = bucket.coverageByWindow ?? (bucket.coverage ? { history: bucket.coverage } : {});
    for (const [window, coverage] of Object.entries(coverageByWindow)) {
      next = mutatePentacleEventBuckets(next, {
        type: 'set-request-window',
        streamId,
        window: window as EventBucketRequestWindow,
        request: bucket.requestsByWindow?.[window as EventBucketRequestWindow],
        coverage: {
          ...coverage,
          complete: false,
          authoritativeZero: false,
          freshUntil: undefined,
        },
        replaceCoverage: true,
      });
    }
  }
  let bucketStateChanged = setState(next, false);
  for (const [requestId, pending] of pendingRequests) {
    if (pending.timeout) {
      clearTimeout(pending.timeout);
      pending.timeout = null;
    }
    if (pending.requestPrefix === 'request_stream_events') {
      bucketStateChanged = finalizePendingStreamEventsFailure(
        requestId,
        pending,
        'reconnect',
        false,
      ) || bucketStateChanged;
    }
    pending.reject(error);
  }
  pendingRequests.clear();
  pendingFetchBlobChunks.clear();
  if (bucketStateChanged) emit();
}

function failAmbiguousOptimisticSends(generation: number, reason: string) {
  void generation;
  void reason;
  const pending = [receiptQueryInFlight, ...queuedReceiptQueries];
  receiptQueryInFlight = null;
  queuedReceiptQueries.length = 0;
  for (const lookup of pending) lookup?.finishVideo?.('unknown');
  attempted.clear(); withoutReceipt.clear(); historyRead.clear();
  for (const { intent } of voiceIntents.values()) voiceReceiptWaiters.get(intent.requestId)?.finish(voiceUnknown(intent));
}

// A queued row that was explicitly submitted while offline never reached the
// wire, so it is safe to dispatch once the next socket becomes healthy. Rows
// that reached the wire instead reconcile through their durable receipt.
function dispatchOfflineQueuedSends(generation: number, photos?: Map<string, OutboxPhoto>) {
  // A snapshot can expose queued texts before the attachment workers have been
  // restored. Let that restore start both kinds together in the order of taps.
  const restoring = new Set<string>();
  if (!photos) for (const entry of outboxStore.snapshot().entries)
    if (entry.kind === 'photo') restoring.add(entry.streamId);
  const ids = new Set(serviceAccepted() ? queuedOptimisticDispatchRequests : []);
  for (const id of photos?.keys() ?? []) ids.add(id);
  const tappedAt = (id: string) => photos?.get(id)?.createdAt ?? state.optimisticSends?.[id]?.created_at ?? 0;
  for (const optimisticId of [...ids].sort((a, b) => tappedAt(a) - tappedAt(b))) {
    const e = photos?.get(optimisticId);
    if (e) {
      // An upload on the previous connection may still be ending. A failed
      // registered attachment waits for Retry even if saving its error failed.
      const running = outboxPhotoWork.get(e.id);
      const again = async () => e.registration && state.optimisticSends?.[optimisticId]?.status === 'failed'
        ? [] : drivePhotoEntry(e.id);
      void (running ? running.then(() => undefined, again) : again()).catch(() => undefined);
      continue;
    }
    const optimistic = state.optimisticSends?.[optimisticId];
    if (
      !optimistic || restoring.has(optimistic.stream_id) || isVoiceOwnedSend(optimistic) || optimistic.request_id.startsWith('photo-') ||
      optimistic.status !== 'queued'
    ) continue;
    if (optimistic.origin_generation !== undefined && sendInventoryGeneration !== generation) continue;
    if (isHomeReply(optimistic) && homeReplyGate() === 'wait') continue;
    const session = state.sessions.find((item) => item.stream_id === optimistic.stream_id);
    if (!session) {
      // The agent of a thread is gone from the list. The words wait for a tap that gives them to the present one.
      if (registeredSends.has(optimisticId) && sendInventoryGeneration === generation) {
        queuedOptimisticDispatchRequests.delete(optimisticId);
        markOptimisticFailed(optimisticId, chatRegistrationError('chat_agent_changed'));
      }
      continue;
    }
    void dispatchHeldSend(optimisticId, session, optimistic.attachments).catch(() => {
      // An intervening transport cut leaves this never-confirmed row pending
      // for the next reconnect rather than manufacturing a delivery failure.
    });
  }
}

function applyRequestStreamEvents(
  events: PentacleEvent[],
  source: string,
  notify = true,
  currentTailOptions?: CurrentTailReducerOptions,
  currentTailOutcome?: CurrentTailApplyOutcome,
  finalizeState?: (next: PentacleStreamState) => PentacleStreamState,
  // The rows to start from when an answer also takes rows out or puts some back: one step on the screen.
  before = state,
) {
  const currentTailSelection = source === 'chat.event' || !currentTailOptions
    ? undefined
    : selectCurrentTailEvents(
      before,
      events,
      currentTailOptions.requestedStreamId,
      currentTailOptions.ingressSource,
    );
  const acceptedEvents = currentTailSelection?.events ?? events;
  if (currentTailOutcome) {
    currentTailOutcome.acceptedEvents = acceptedEvents;
    currentTailOutcome.rejectedStreamIds = currentTailSelection?.rejectedStreamIds ?? [];
  }
  recordTranscriptResume(acceptedEvents, source);
  rememberEventSeqs(acceptedEvents);
  const beforeEventsCount = before.events.length;
  const touchedStreamIds = Array.from(new Set(acceptedEvents.map((event) => String(event.stream_id || '')).filter(Boolean)));
  const beforeOptimisticSignatures = touchedStreamIds.map((streamId) => [
    streamId,
    optimisticSignatureForState(before, streamId),
  ] as const);
  const startedAt = monotonicNowMs();
  for (const event of acceptedEvents) {
    logChatEventReceived(event, source);
    if (process.env.EXPO_PUBLIC_HARNESS === '1') {
      eventFlowDiagnostics?.recordInbound(event);
    }
  }
  const reducedAt = monotonicNowMs();
  const reducedState = preserveUnprovedVoiceRows(before, applyFetchedStreamEvents(
    before,
    acceptedEvents,
    source === 'chat.event'
      ? { mode: 'live' }
      : currentTailOptions
        ? { requestedStreamId: currentTailOptions.requestedStreamId, mode: 'fetch' }
        : undefined,
  ), acceptedEvents);
  const reconciled = reconcileAcceptedUserEchoes(
    reducedState,
    acceptedEvents,
    source,
  );
  const reconciledState = source === 'chat.event'
    ? reconciled.next
    : {
      ...reconciled.next,
      sessions: reducedState.sessions,
      drafts: reducedState.drafts,
      workingByStream: reducedState.workingByStream,
    };
  const reducedMs = monotonicNowMs() - reducedAt;
  const outcomeStartedAt = monotonicNowMs();
  if (process.env.EXPO_PUBLIC_HARNESS === '1') {
    recordHarnessEventOutcome(
      acceptedEvents,
    );
  }
  const outcomeMs = monotonicNowMs() - outcomeStartedAt;
  const setStateStartedAt = monotonicNowMs();
  const repair = source === 'chat.event' && acceptedEvents.some(needsPublicationRead);
  const finalizedState = source === 'chat.event' ? withLivePublications(reconciledState, acceptedEvents)
    : finalizeState ? finalizeState(reconciledState) : reconciledState;
  const deferHarnessLiveEmit = source === 'chat.event' && notify && process.env.EXPO_PUBLIC_HARNESS === '1';
  arrivingRows = acceptedEvents;
  const stateChanged = setState(finalizedState, deferHarnessLiveEmit ? false : notify);
  arrivingRows = [];
  if (repair) refreshAssistantOrigins();
  if (source === 'chat.event' && assistantInventory) {
    const affected = acceptedEvents.filter(e => withdrawnQueuedRows.delete(e)).map(e => e.daemon_seq);
    if (affected.length) refreshWithdrawnOrigins(assistantInventory.stream_id, new Set(affected));
  }
  const appliedBurstIds = source === 'chat.event'
    ? rememberHarnessLiveApplied(acceptedEvents, finalizedState, before)
    : NO_HARNESS_APPLIED_BURST_IDENTITIES;
  if (deferHarnessLiveEmit && stateChanged) {
    if (source === 'chat.event') {
    queueHarnessLiveApplyTiming(setStateStartedAt, {
      source: 'chat.event.batch',
      applied_count: acceptedEvents.length,
      before_events_count: beforeEventsCount,
      after_events_count: reconciledState.events.length,
      duration_ms: Math.round((monotonicNowMs() - startedAt) * 10) / 10,
      reduce_ms: Math.round(reducedMs * 10) / 10,
      outcome_ms: Math.round(outcomeMs * 10) / 10,
      first_seq: eventSeq(acceptedEvents[0]) ?? null,
      last_seq: appliedBurstIds.length > 0
        ? appliedBurstIds[appliedBurstIds.length - 1][1]
        : eventSeq(acceptedEvents[acceptedEvents.length - 1]) ?? null,
      ...(appliedBurstIds.length > 0 ? { applied_burst_ids: appliedBurstIds } : {}),
    });
  }
    emit();
  }
  for (const [streamId, beforeSignature] of beforeOptimisticSignatures) {
    if (beforeSignature && !optimisticSignatureForState(reconciledState, streamId)) {
      postOptimisticDrainByStream.add(streamId);
    }
  }
  return stateChanged;
}

function scheduleDeferredStreamEventsDrain() {
  if (deferredStreamEventsTimer) return;
  deferredStreamEventsTimer = setTimeout(() => {
    deferredStreamEventsTimer = null;
    const batch = deferredStreamEventBatches.shift();
    if (batch) {
      applyRequestStreamEvents(batch.events, batch.source, true, batch.currentTailOptions);
    }
    if (deferredStreamEventBatches.length > 0) {
      scheduleDeferredStreamEventsDrain();
    }
  }, 16);
}

function deferRequestStreamEvents(
  events: PentacleEvent[],
  source: string,
  currentTailOptions?: CurrentTailReducerOptions,
) {
  if (!events.length) return;
  deferredStreamEventBatches.push({ events, source, currentTailOptions });
  scheduleDeferredStreamEventsDrain();
}

function currentTailReducerOptions(
  pending: PendingRequest | undefined,
  streamId: string,
  source: string,
): CurrentTailReducerOptions | undefined {
  if (
    !streamId ||
    (pending?.streamEventsPurpose !== 'freshness-guard' && pending?.streamEventsPurpose !== 'focused-refetch')
  ) return undefined;
  return {
    requestedStreamId: streamId,
    mode: 'current-tail',
    ingressSource: `${source}:${pending.streamEventsPurpose}`,
  };
}

function pendingStreamEventsToken(requestId: string, pending: PendingRequest): StreamEventsPendingToken | undefined {
  if (!pending.streamEventsStreamId || !pending.streamEventsPurpose || !pending.streamEventsWindow) return undefined;
  return {
    token: requestId,
    generation: pending.generation,
    socketMatches: pending.socket === ws,
    streamId: pending.streamEventsStreamId,
    purpose: pending.streamEventsPurpose,
    window: pending.streamEventsWindow,
    limit: pending.streamEventsLimit,
    before: pending.streamEventsBefore,
  };
}

function activeStreamEventsRequest(pending: StreamEventsPendingToken | undefined) {
  return pending
    ? state.eventBucketsByStream?.[pending.streamId]?.requestsByWindow?.[pending.window]
    : undefined;
}

function streamEventsRequestOwnsWindow(requestId: string, pending: StreamEventsPendingToken | undefined) {
  return !!pending && pending.socketMatches && pending.generation === currentSocketGeneration
    && activeStreamEventsRequest(pending)?.token === requestId;
}

function streamEventsCoverage(pending: StreamEventsPendingToken | undefined): EventBucketCoverage | undefined {
  return pending
    ? state.eventBucketsByStream?.[pending.streamId]?.coverageByWindow?.[pending.window]
    : undefined;
}

function applyStreamEventsFinalState(
  input: PentacleStreamState,
  pending: StreamEventsPendingToken,
  result: StreamEventsFinalizerResult,
) {
  const coverage = result.coverage
    ? { ...result.coverage, cursor: streamEventsResumeBeforeByStream.get(pending.streamId) ?? null }
    : undefined;
  const accessed = result.authoritativeAccepted
    ? mutatePentacleEventBuckets(input, {
      type: 'touch',
      streamId: pending.streamId,
      source: 'prefetch-complete',
    })
    : input;
  return mutatePentacleEventBuckets(accessed, {
    type: 'set-request-window',
    streamId: pending.streamId,
    window: pending.window,
    request: result.request,
    coverage,
    replaceCoverage: result.replaceCoverage,
  });
}

function finalizePendingStreamEventsFailure(
  requestId: string,
  pending: PendingRequest,
  kind: 'error' | 'timeout' | 'reconnect',
  notify = true,
) {
  const token = pendingStreamEventsToken(requestId, pending);
  const result = finalizeStreamEventsResponse({
    kind,
    pending: token,
    activeRequest: activeStreamEventsRequest(token),
    currentGeneration: currentSocketGeneration,
    existingCoverage: streamEventsCoverage(token),
    now: Date.now(),
    freshnessMs: PREFETCH_COVERAGE_FRESH_MS,
  });
  if (!result.matched || !token) return false;
  return setState(applyStreamEventsFinalState(state, token, result), notify);
}

// The batch "window" is open exactly while liveStreamEventsTimer is armed. While
// open, bulk (ASSIST/TOOL) rows accumulate and apply in one bulk update per flush;
// while closed, the next bulk row is a leading edge and applies immediately (see
// shouldApplyLiveEventImmediately). The window re-arms as long as a flood keeps
// filling the batch, so a sustained history/replay flood stays fully coalesced
// (only its leading edge applied immediately) — this holds even when each apply is
// slow (loaded machine), unlike a wall-clock-gap heuristic.
function applyLiveStreamBatch() {
  if (!liveStreamEventBatch.length) return;
  const events = liveStreamEventBatch;
  liveStreamEventBatch = [];
  storeLiveRows(events);
}

function storeLiveRows(events: PentacleEvent[]) {
  const rows = storableLiveRows(events);
  applyRequestStreamEvents(rows, 'chat.event');
  noteTakenRows(rows);
}

function armLiveStreamBatchWindow() {
  if (liveStreamEventsTimer) return;
  const delayMs = focusedStreamId ? FOCUSED_LIVE_EVENT_BATCH_DELAY_MS : BACKGROUND_LIVE_EVENT_BATCH_DELAY_MS;
  liveStreamEventsTimer = setTimeout(onLiveStreamBatchWindowExpire, delayMs);
}

function onLiveStreamBatchWindowExpire() {
  liveStreamEventsTimer = null;
  const hadEvents = liveStreamEventBatch.length > 0;
  applyLiveStreamBatch();
  // Flood still filling the batch → keep the window open so the rest coalesces.
  // A quiet window (nothing queued) closes it — the next row leads a fresh edge.
  if (hadEvents) armLiveStreamBatchWindow();
}

// Explicit drain: apply any batched rows NOW and close the window. Used by the
// flush-on-immediate (before a USER/reconcile event) and flush-on-focus paths so
// batched lower-seq rows land in daemon_seq order before the immediate event.
function flushLiveStreamEventBatch() {
  if (liveStreamEventsTimer) {
    clearTimeout(liveStreamEventsTimer);
    liveStreamEventsTimer = null;
  }
  applyLiveStreamBatch();
}

// Harness-only applied-through-seq drain for the all_chats_freeze burst-phase
// barrier. `waitForDaemonSeq` resolving on "store contains an event >= N" is not
// the same as "N applied with every received live row drained": during the setup flood a lower-seq row
// on another stream can still sit in `liveStreamEventBatch` when seq N takes the
// immediate path (which drains only N's own stream). Releasing burst 1 then lets
// its frames coalesce with that setup straggler into one batch whose first_seq is
// a setup seq (< the burst's first), which the scenario's product-apply coverage
// excludes -> "burst 1 gap after sequence N". This force-drains the pending batch
// so the straggler is applied and the pipeline is idle before the burst releases;
// the returned {maxSeq, pending} lets the barrier resolve only when the applied
// high-water reaches N with nothing received-but-unapplied. Global sequence gaps
// are allowed and never imply loss. Only invoked under EXPO_PUBLIC_HARNESS.
export function __drainLiveApplyThroughForHarness(expectedDaemonSeq?: number): {
  maxSeq: number;
  pending: number;
  cohortAppliedCount?: number;
  cohortComplete?: boolean;
} {
  const cohort = ensureHarnessAllChatsCohort();
  const cohortComplete = Boolean(
    cohort && expectedDaemonSeq !== undefined &&
    expectedDaemonSeq <= cohort.eventCount &&
    harnessAllChatsVerifiedThrough >= expectedDaemonSeq,
  );
  if (
    expectedDaemonSeq === undefined ||
    cohortComplete ||
    harnessMaxAppliedLiveSeq >= expectedDaemonSeq ||
    harnessMaxReceivedLiveSeq >= expectedDaemonSeq
  ) {
    flushLiveStreamEventBatch();
  }
  const result: {
    maxSeq: number;
    pending: number;
    cohortAppliedCount?: number;
    cohortComplete?: boolean;
  } = { maxSeq: harnessMaxAppliedLiveSeq, pending: harnessPendingLiveCount };
  if (cohort) {
    result.cohortAppliedCount = harnessAllChatsAppliedIdentities?.size || 0;
    result.cohortComplete = Boolean(
      expectedDaemonSeq !== undefined &&
      expectedDaemonSeq <= cohort.eventCount &&
      harnessAllChatsVerifiedThrough >= expectedDaemonSeq,
    );
  }
  return result;
}

// An immediate correctness event only depends on lower-sequence rows from its
// own stream. Draining unrelated streams here makes a new background session
// wait behind a focused transcript flood even though its USER frame has already
// arrived. Preserve per-stream ordering without coupling independent streams.
// The rows queued since the chat was left are older still, so they go first; its
// working and draft frames stay queued for the next opening.
function storeQueuedLiveRows(streamId: string) {
  const left = deferredBackgroundLiveEventsByStream.get(streamId) ?? [];
  const matching = left.filter(isNumberedRow);
  if (matching.length) deferredBackgroundLiveEventsByStream.set(streamId, left.filter((event) => !matching.includes(event)));
  const remaining: PentacleEvent[] = [];
  for (const event of liveStreamEventBatch) {
    if (String(event.stream_id || '') === streamId) matching.push(event);
    else remaining.push(event);
  }
  if (!matching.length) return;
  liveStreamEventBatch = remaining;
  storeLiveRows(matching);
}

function enqueueLiveStreamEvent(event: PentacleEvent) {
  const streamId = String(event.stream_id || '');
  const isFocusedStream = focusedStreamId === streamId;
  if (!isFocusedStream && deferredBackgroundLiveEventsByStream.has(streamId)) {
    deferredBackgroundLiveEventsByStream.set(streamId, [
      ...(deferredBackgroundLiveEventsByStream.get(streamId) || []),
      event,
    ]);
    return;
  }
  liveStreamEventBatch.push(event);
  const batchLimit = !isFocusedStream
    ? BACKGROUND_LIVE_EVENT_BATCH_LIMIT
    : postOptimisticDrainByStream.has(streamId)
      ? POST_OPTIMISTIC_LIVE_EVENT_BATCH_LIMIT
      : FOCUSED_LIVE_EVENT_BATCH_LIMIT;
  if (liveStreamEventBatch.length >= batchLimit) {
    // Start a fresh quiet window after the synchronous cap flush. Keeping the
    // old timer lets it expire immediately after a loaded apply and falsely
    // turns the next queued flood row into a new leading edge.
    if (liveStreamEventsTimer) {
      clearTimeout(liveStreamEventsTimer);
      liveStreamEventsTimer = null;
    }
    applyLiveStreamBatch();
    armLiveStreamBatchWindow();
    return;
  }
  if (isFocusedStream || !deferredBackgroundLiveEventsByStream.has(streamId)) {
    armLiveStreamBatchWindow();
  }
}

function optimisticSignatureForState(snapshot: PentacleStreamState, streamId: string) {
  const sends = snapshot.optimisticSends;
  if (!sends || !streamId) return '';
  return Object.values(sends)
    .filter((optimistic) => optimistic.stream_id === streamId && isReconcilableOptimisticStatus(optimistic.status))
    .map((optimistic) => optimistic.optimistic_id)
    .sort()
    .join('|');
}

function pendingOptimisticSignature(streamId: string) {
  return optimisticSignatureForState(state, streamId);
}

function isConsecutiveLiveBulkEvent(event: PentacleEvent) {
  const streamId = String(event.stream_id || '');
  const seq = eventSeq(event);
  if (!streamId || seq === undefined) return false;
  const previousSeq = lastLiveBatchSeqByStream.get(streamId);
  const previousKind = lastLiveBatchKindByStream.get(streamId);
  if (previousKind === 'USER' || lastLiveBatchGlobalKind === 'USER') return false;
  const interleavedStreamContinuation = previousSeq !== undefined &&
    seq > previousSeq &&
    lastLiveBatchGlobalSeq !== undefined &&
    seq < lastLiveBatchGlobalSeq;
  const globalContinuation = lastLiveBatchGlobalSeq !== undefined &&
    seq > lastLiveBatchGlobalSeq &&
    seq - lastLiveBatchGlobalSeq <= BACKGROUND_LIVE_EVENT_BATCH_LIMIT;
  return interleavedStreamContinuation || globalContinuation;
}

function rememberLiveBatchSeq(event: PentacleEvent) {
  const streamId = String(event.stream_id || '');
  const seq = eventSeq(event);
  if (!streamId || seq === undefined) return;
  const previousSeq = lastLiveBatchSeqByStream.get(streamId);
  if (previousSeq === undefined || seq > previousSeq) {
    lastLiveBatchSeqByStream.set(streamId, seq);
    lastLiveBatchKindByStream.set(streamId, String(event.kind || '').toUpperCase());
  }
  if (lastLiveBatchGlobalSeq === undefined || seq > lastLiveBatchGlobalSeq) {
    lastLiveBatchGlobalSeq = seq;
    lastLiveBatchGlobalKind = String(event.kind || '').toUpperCase();
  }
}

function rememberHarnessLiveReceived(event: PentacleEvent) {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1') return;
  const seq = eventSeq(event);
  if (seq === undefined) return;
  rememberHarnessAllChatsAdmission(event);
  harnessPendingLiveSeqCounts.set(seq, (harnessPendingLiveSeqCounts.get(seq) || 0) + 1);
  harnessPendingLiveCount += 1;
  harnessMaxReceivedLiveSeq = Math.max(harnessMaxReceivedLiveSeq, seq);
}

function rememberHarnessLiveApplied(
  events: PentacleEvent[],
  appliedState: PentacleStreamState = state,
  previousState?: PentacleStreamState,
): HarnessAppliedBurstIdentity[] {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1') return NO_HARNESS_APPLIED_BURST_IDENTITIES;
  const cohort = ensureHarnessAllChatsCohort();
  const appliedBurstIdentities = cohort
    ? [] as HarnessAppliedBurstIdentity[]
    : NO_HARNESS_APPLIED_BURST_IDENTITIES;
  for (const event of events) {
    const seq = eventSeq(event);
    if (seq === undefined) continue;
    const pendingForSeq = harnessPendingLiveSeqCounts.get(seq) || 0;
    if (pendingForSeq > 1) harnessPendingLiveSeqCounts.set(seq, pendingForSeq - 1);
    else if (pendingForSeq === 1) harnessPendingLiveSeqCounts.delete(seq);
    if (pendingForSeq > 0) harnessPendingLiveCount -= 1;
    harnessMaxAppliedLiveSeq = Math.max(harnessMaxAppliedLiveSeq, seq);
    const streamId = String(event.stream_id || '');
    const admissionBinding = harnessAllChatsAdmissionBindingByEvent?.get(event);
    harnessAllChatsAdmissionBindingByEvent?.delete(event);
    if (
      !cohort || admissionBinding !== cohort.bindingKey ||
      seq < 1 || seq > cohort.eventCount ||
      streamId !== harnessAllChatsExpectedStreamId(cohort, seq)
    ) continue;
    const identityKey = harnessAllChatsIdentityKey(streamId, seq);
    if (
      harnessAllChatsAppliedIdentities?.has(identityKey) ||
      (previousState && stateContainsHarnessIdentity(previousState, streamId, seq)) ||
      !stateContainsHarnessIdentity(appliedState, streamId, seq)
    ) continue;
    harnessAllChatsAppliedIdentities?.add(identityKey);
    if (seq > cohort.setupEventCount) appliedBurstIdentities.push([streamId, seq]);
    while (harnessAllChatsVerifiedThrough < cohort.eventCount) {
      const nextSeq = harnessAllChatsVerifiedThrough + 1;
      const nextStreamId = harnessAllChatsExpectedStreamId(cohort, nextSeq);
      if (!harnessAllChatsAppliedIdentities?.has(harnessAllChatsIdentityKey(nextStreamId, nextSeq))) break;
      harnessAllChatsVerifiedThrough = nextSeq;
    }
  }
  return appliedBurstIdentities;
}

function shouldApplyLiveEventImmediately(event: PentacleEvent) {
  const kind = String(event.kind || '').toUpperCase();
  const streamId = String(event.stream_id || '');
  liveImmediateApplyReason = '';
  if (kind === 'DRAFT' || kind === 'WORKING') {
    if (focusedStreamId !== streamId) return false;
    postOptimisticDrainByStream.delete(streamId);
    liveImmediateApplyReason = `kind:${kind}`;
    return true;
  }
  if (kind === 'USER') {
    postOptimisticDrainByStream.delete(streamId);
    liveImmediateApplyReason = 'kind:USER';
    return true;
  }
  const seq = eventSeq(event);
  const priorLiveSeq = lastLiveBatchSeqByStream.get(streamId);
  const priorKnownSeq = Math.max(
    priorLiveSeq ?? Number.NEGATIVE_INFINITY,
    lastEventSeqByStream.get(streamId) ?? Number.NEGATIVE_INFINITY,
  );
  const pendingSignature = pendingOptimisticSignature(streamId);
  if (isSystemEndOfTurnEvent(event)) {
    if (pendingSignature) return false;
    if (seq !== undefined && seq > priorKnownSeq) {
      liveImmediateApplyReason = 'system:end-of-turn';
      return true;
    }
    return false;
  }
  // Correctness events apply+flush promptly. USER echoes already returned above
  // and reconcile through applyServerUserEventWithReconciliation; non-USER rows
  // only need the first-event-after-send prompt below, not one immediate apply
  // per ASSIST frame while the optimistic send remains pending.
  if (!pendingSignature) {
    promptedPendingOptimisticSignatureByStream.delete(streamId);
  } else if (promptedPendingOptimisticSignatureByStream.get(streamId) !== pendingSignature) {
    promptedPendingOptimisticSignatureByStream.set(streamId, pendingSignature);
    liveImmediateApplyReason = 'pending-optimistic-first-event';
    return true;
  }
  // Bulk (ASSIST/TOOL) rows: leading edge when no burst is known, then coalesce
  // consecutive daemon_seq frames even if the JS timer expired while the client
  // was busy applying the prior frame. Timer-only burst detection regressed the
  // composite fixture because client backpressure made every frame look like a
  // fresh leading edge; the sequence cursor keeps flood apply O(batch) instead of
  // O(frame).
  // L4's flush-on-immediate + flush-on-focus still drain the batch in daemon_seq
  // order before any USER/reconcile event and on chat open — no lower-seq rows drop.
  if (isConsecutiveLiveBulkEvent(event)) return false;
  if (focusedStreamId !== streamId && deferredBackgroundLiveEventsByStream.has(streamId)) return false;
  liveImmediateApplyReason = liveStreamEventsTimer === null ? 'timer-window-closed' : '';
  return liveStreamEventsTimer === null;
}

function isAmbiguousSendTransportError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || '');
  return /Pentacle stream (?:disconnected|is not connected)|Pentacle command timed out/.test(message);
}

function emitRetryTelemetry(
  context: RetryTelemetryContext,
  responseClass: string,
  uiOutcome: string,
  extra: Record<string, unknown> = {},
) {
  // Identity and outcome fields are intentionally bounded to generated ids and
  // daemon response classes. Never add message text, attachment data, or auth
  // material to this event.
  logTelemetry(TELEMETRY_EVENTS.CHAT_COMPOSE_OPTIMISTIC_RETRY, {
    stream_id: context.streamId,
    optimistic_id: context.currentOptimisticId,
    prior_optimistic_id: context.priorOptimisticId,
    new_optimistic_id: context.currentOptimisticId,
    prior_request_id: context.priorRequestId,
    request_id: context.currentRequestId,
    new_request_id: context.currentRequestId,
    response_class: responseClass,
    ui_outcome: uiOutcome,
    ...extra,
  });
}

function sendRejectionDetails(message: Record<string, unknown>) {
  const detail = message.error && typeof message.error === 'object'
    ? message.error as Record<string, unknown>
    : undefined;
  const scalarError = typeof message.error === 'string' ? message.error : undefined;
  const errorCode = String(
    detail?.code ||
    message.error_code ||
    message.reason ||
    message.delivery ||
    message.state ||
    scalarError ||
    'send_failed',
  );
  const errorMessage = String(
    detail?.message ||
    scalarError ||
    message.reason ||
    message.error_code ||
    message.delivery ||
    message.state ||
    errorCode,
  );
  return { errorCode, errorMessage };
}

function sendAcceptanceFromFrame(frame: Record<string, unknown>): PentacleSendAcceptance {
  const nested = frame.acceptance && typeof frame.acceptance === 'object' && !Array.isArray(frame.acceptance)
    ? frame.acceptance as Record<string, unknown>
    : undefined;
  const value = (key: string) => frame[key] ?? nested?.[key];
  const acceptedSequence = value('accepted_sequence');
  const queueSequence = value('queue_sequence');
  return {
    ...(typeof value('message_id') === 'string' && value('message_id')
      ? { message_id: value('message_id') as string }
      : {}),
    ...(typeof value('routing_state') === 'string'
      ? { routing_state: value('routing_state') as string }
      : {}),
    ...(typeof acceptedSequence === 'number' && Number.isFinite(acceptedSequence)
      ? { accepted_sequence: acceptedSequence }
      : {}),
    ...(typeof queueSequence === 'number' && Number.isFinite(queueSequence)
      ? { queue_sequence: queueSequence }
      : {}),
    ...(frame.delivery === 'committed_pending_proof' || typeof value('action_committed') === 'boolean'
      ? { action_committed: frame.delivery === 'committed_pending_proof' || value('action_committed') === true }
      : {}),
  };
}

function isCommittedPendingSendFrame(frame: Record<string, unknown>): boolean {
  if (frame.delivery === 'not_landed' || frame.state === 'not_landed' || frame.receipt_state === 'not_landed') return false;
  return frame.delivery === 'committed_pending_proof' ||
    (sendAcceptanceFromFrame(frame).action_committed === true &&
      frame.confirmation_pending === true && frame.do_not_resubmit === true);
}

// Receipt gap 6 (web PR 785): committed pending proof with reason
// provider_prompt_waiting means an approval prompt may have discarded the pasted
// body. The row stays "Not delivered: approval prompt waiting": never assumed
// Sent, never retried, discardable, and still resolved by a later receipt.
function withApprovalPromptWaiting(next: PentacleStreamState, requestId: string, frame: Record<string, unknown>) {
  return frame.reason === 'provider_prompt_waiting'
    ? markOptimisticApprovalWaitingByRequestId(next, requestId, Date.now())
    : next;
}

function refusalFor(row: OptimisticSendState) {
  const saved = outboxStore.get(row.optimistic_id);
  return refusedSendRequests.get(row.request_id) ??
    (saved?.kind === 'text' && saved.frame.request_id === row.request_id ? saved.refusal : undefined);
}

function rememberRefusal(request: string, landed = false) {
  const id = state.optimisticByRequestId?.[request];
  const row = id && state.optimisticSends?.[id];
  const refusal = { landed: landed || !!(row && refusalFor(row)?.landed) };
  refusedSendRequests.set(request, refusal);
  if (!row || !isPlainText(row)) return;
  if (refusal.landed) unansweredWrites.delete(row.optimistic_id);
  // The normal failure transition saves the refusal. An already failed row
  // (including the half-hour question) does not pass through it again.
  if (row.status === 'failed') void outboxStore.update(row.optimistic_id, e =>
    e.kind === 'text' && e.frame.request_id === request
      ? withFailure(e, row.failure_reason ?? 'not_landed', row.optimistic_id) : e).catch(() => undefined);
}

function settleLateText(row: OptimisticSendState, frame: Record<string, unknown>) {
  // Apply queue evidence after acknowledgement: the reducer correctly ignores
  // queue changes on failed rows, which would otherwise leave a Sending caption.
  const acked = markOptimisticAckedByRequestId(state, row.request_id, Date.now());
  setState(recordOptimisticSendAcceptanceByRequestId(acked, row.request_id,
    { ...sendAcceptanceFromFrame(frame), ...providerQueueAcceptance(frame) }));
}

function handleLateTextProof(request: string, frame: Record<string, unknown>): boolean {
  const id = state.optimisticByRequestId?.[request];
  const row = id && state.optimisticSends?.[id];
  if (!row || row.status !== 'failed' || !isPlainText(row)) return false;
  if (frame.to_stream_id !== undefined && frame.to_stream_id !== row.stream_id) return true;
  if (refusalFor(row)) {
    rememberRefusal(request, true);
    settlePendingRequest(request)?.resolve(false);
  } else if (row.failure_reason === DELIVERY_UNCONFIRMED) {
    settleLateText(row, frame);
    settlePendingRequest(request)?.resolve(true);
  } else return false;
  return true;
}

function canApplyPendingSendFrame(requestId: string, frame: Record<string, unknown>): boolean {
  const id = state.optimisticByRequestId?.[requestId];
  const row = id ? state.optimisticSends?.[id] : undefined;
  if (!row) return true; // Command settlement can outlive the optimistic row.
  // Provider-queued acknowledgements are still waiting, and ambiguous proof
  // must disable Send now without erasing the truthful Queued caption.
  if (!['queued', 'dispatched', 'indeterminate'].includes(row.status) &&
      !(row.status === 'acked' && row.provider_queued === true)) return false;
  if (frame.to_stream_id !== undefined && frame.to_stream_id !== row.stream_id) return false;
  const generation = row.origin_generation ?? composerSendGenerations.get(id!) ?? null;
  const current = state.sessions.find(session => session.stream_id === row.stream_id)?.session_generation ?? null;
  return generation === current && ['session_generation', 'origin_generation', 'generation'].every(key =>
    frame[key] === undefined || frame[key] === generation);
}

function handleExplicitSendRejection(
  requestIdValue: string,
  responseClass: SendResponseClass,
  message: Record<string, unknown>,
) {
  const pending = pendingRequests.get(requestIdValue);
  const { errorCode, errorMessage } = sendRejectionDetails(message);
  if (!pending) {
    // The RPC may already have ended with acceptance, before its final answer.
    const id = state.optimisticByRequestId?.[requestIdValue];
    const row = id && state.optimisticSends?.[id];
    if (!row || !isPlainText(row) || !(waitsUnsettled(row) || row.status === 'failed')
        || (message.to_stream_id !== undefined && message.to_stream_id !== row.stream_id)) return false;
    noteRefusal(row.optimistic_id, message, errorCode);
    rememberRefusal(requestIdValue);
    setState(markOptimisticFailedByRequestId(state, requestIdValue, errorCode));
    return true;
  }

  if (errorCode === 'optimistic_id_conflict' && pending.retryOnOptimisticIdConflict) {
    const priorOptimisticId = pending.optimisticId || state.optimisticByRequestId?.[requestIdValue];
    const prior = priorOptimisticId ? state.optimisticSends?.[priorOptimisticId] : undefined;
    const session = prior
      ? state.sessions.find((item) => item.stream_id === prior.stream_id)
      : undefined;
    if (priorOptimisticId && prior && session) {
      const replacementOptimisticId = nextOptimisticId(prior.stream_id);
      const nextRequestId = requestId('send');
      const nextState = rekeyOptimisticSend(
        state,
        priorOptimisticId,
        replacementOptimisticId,
        nextRequestId,
      );
      const registration = registeredSends.get(priorOptimisticId);
      if (registration) registeredSends.set(replacementOptimisticId, registration);
      const answerIdentity = optimisticQuestionAnswers.get(priorOptimisticId);
      if (answerIdentity) {
        optimisticQuestionAnswers.delete(priorOptimisticId);
        optimisticQuestionAnswers.set(replacementOptimisticId, answerIdentity);
      }
      const settled = settlePendingRequest(requestIdValue);
      if (!settled) return false;
      queuedOptimisticDispatchRequests.delete(priorOptimisticId);
      setState(nextState);
      const retryTelemetry: RetryTelemetryContext = {
        streamId: prior.stream_id,
        priorOptimisticId: pending.retryTelemetry?.priorOptimisticId || priorOptimisticId,
        priorRequestId: pending.retryTelemetry?.priorRequestId || prior.request_id,
        currentOptimisticId: replacementOptimisticId,
        currentRequestId: nextRequestId,
      };
      emitRetryTelemetry(retryTelemetry, errorCode, 'rekeyed', {
        error_code: errorCode,
      });
      const replacement = dispatchHeldSend(
        replacementOptimisticId,
        session,
        prior.attachments,
        { retryOnOptimisticIdConflict: false, retryTelemetry },
      );
      replacement.then(settled.resolve, settled.reject);
      return true;
    }
  }

  noteRefusal(pending.optimisticId, message, errorCode);
  rememberRefusal(requestIdValue);
  const voice = activeVoiceIntent(requestIdValue)?.registration;
  const changed = agentChangedRefusal(errorCode, voice || registeredSends.has(pending.optimisticId ?? ''));
  // As after the phone's own check, the take shows the refusal and its row stays ready for Retry.
  // Its own not_landed left a receipt under this request, so Retry must know it, also after a restart.
  if (!voice) setState(markOptimisticFailedByRequestId(state, requestIdValue,
    changed ? message.delivery === 'not_landed' ? 'not_landed' : changed.message : errorCode));
  const settled = settlePendingRequest(requestIdValue);
  if (pending.retryTelemetry) {
    emitRetryTelemetry(pending.retryTelemetry, responseClass, 'error_surface', {
      error_code: errorCode,
    });
  }
  settled?.reject(changed ?? new ExplicitSendRejectionError(responseClass, errorCode, errorMessage));
  return true;
}

const SPAWN_RPC_DIAGNOSTIC_RESPONSE_TYPES = new Set([
  'spawn_catalog_get.ok',
  'spawn_catalog_get.error',
  'spawn.ok',
  'spawn.error',
  'spawn.indeterminate',
]);
const SPAWN_RPC_DIAGNOSTIC_CADENCE_TYPES = new Set([
  'chat.event',
  'pong',
  'session.inventory',
  'snapshot',
  ...SPAWN_RPC_DIAGNOSTIC_RESPONSE_TYPES,
]);

function websocketDataCategory(data: unknown): 'empty' | 'string' | 'arraybuffer' | 'blob' | 'other' {
  if (data === null || data === undefined) return 'empty';
  if (typeof data === 'string') return 'string';
  if (typeof ArrayBuffer !== 'undefined' && data instanceof ArrayBuffer) return 'arraybuffer';
  if (typeof Blob !== 'undefined' && data instanceof Blob) return 'blob';
  return 'other';
}

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const character of value) {
    const codePoint = character.codePointAt(0) || 0;
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
  }
  return bytes;
}

function safeInboundFrameType(message: unknown): string | null {
  if (!message || typeof message !== 'object') return null;
  const frameType = (message as Record<string, unknown>).type;
  return typeof frameType === 'string' && /^[a-z][a-z0-9._-]{0,63}$/.test(frameType)
    ? frameType
    : null;
}

function emitHarnessWsOnMessageBoundary(data: Record<string, unknown>) {
  emitHarnessUiTrace('ws_onmessage_boundary', data);
}
let spawnRpcDiagnosticWindowUntil = 0;

function emitHarnessSpawnRpcInboundCadence(message: Record<string, unknown>) {
  const frameType = String(message.type || '');
  if (
    Date.now() > spawnRpcDiagnosticWindowUntil ||
    !SPAWN_RPC_DIAGNOSTIC_CADENCE_TYPES.has(frameType)
  ) return;
  emitHarnessUiTrace('spawn_rpc_inbound_cadence', {
    stage: 'inbound-cadence',
    response_type: frameType,
    request_prefix: null,
    schema: null,
    request_id: SPAWN_RPC_DIAGNOSTIC_RESPONSE_TYPES.has(frameType) && typeof message.request_id === 'string'
      ? message.request_id
      : null,
    socket_generation: currentSocketGeneration,
  });
}

function emitHarnessSpawnRpcResponseMetadata(
  stage: 'inbound-response' | 'settled',
  message: Record<string, unknown>,
  matchedPending?: PendingRequest,
) {
  const responseType = String(message.type || '');
  if (!SPAWN_RPC_DIAGNOSTIC_RESPONSE_TYPES.has(responseType)) return;
  const requestId = typeof message.request_id === 'string' ? message.request_id : null;
  const pending = matchedPending || (requestId ? pendingRequests.get(requestId) : undefined);
  emitHarnessUiTrace('spawn_rpc_response_metadata', {
    stage,
    response_type: responseType,
    request_prefix: pending?.requestPrefix ?? null,
    schema: null,
    request_id: requestId,
    socket_generation: currentSocketGeneration,
    pending_generation: pending?.generation ?? null,
    pending_match: Boolean(pending),
    settled: stage === 'settled',
  });
}

type ParsedInboundFrame = { ok: true; message: any } | { ok: false; error: unknown };
function parseInboundFrame(raw: string): ParsedInboundFrame {
  try {
    return { ok: true, message: JSON.parse(raw) };
  } catch (error) {
    return { ok: false, error };
  }
}

function handleMessage(raw: string, parsed: ParsedInboundFrame) {
  return runCoalescedEmit(() => handleMessageInner(raw, parsed));
}

function handleMessageInner(raw: string, parsed: ParsedInboundFrame) {
  if (!parsed.ok) {
    if (process.env.EXPO_PUBLIC_HARNESS === '1' && harnessRuntime.isArmed()) {
      emitHarnessWsOnMessageBoundary({
        stage: 'json-parse',
        parse_category: parsed.error instanceof SyntaxError ? 'syntax-error' : 'unknown-error',
        frame_type: null,
        current_generation: currentSocketGeneration,
      });
    }
    return;
  }

  const message = parsed.message;
  if (process.env.EXPO_PUBLIC_HARNESS === '1' && harnessRuntime.isArmed()) {
    emitHarnessWsOnMessageBoundary({
      stage: 'json-parse',
      parse_category: 'success',
      frame_type: safeInboundFrameType(message),
      current_generation: currentSocketGeneration,
    });
  }

  emitHarnessSpawnRpcInboundCadence(message);
  emitHarnessSpawnRpcResponseMetadata('inbound-response', message);

  // Thread reads are correlated by both their request ID and their exact operation.
  // Never let a colliding reply settle a different pending operation.
  if (typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending?.requestPrefix.startsWith('video:')) {
      const expected = pending.requestPrefix.slice(6);
      if (pending.socket !== ws || pending.generation !== currentSocketGeneration) return;
      if (message.type === expected + '.error' || (expected === 'send' && message.type === 'send.result'
        && (message.delivery === 'not_landed' || message.state === 'not_landed'))) {
        settlePendingRequest(message.request_id);
        // Definitive answers this one write: nothing of it was typed, and nothing will be.
        pending.reject(Object.assign(voiceError(String(message.error_code || message.reason || 'video_refused')),
          {definitive:message.delivery === 'not_landed' || message.state === 'not_landed' || message.phase === 'not_started' || message.error_code === 'thread_chat_stale'}));
      } else if (message.type === expected + '.ok' || (expected === 'send' && message.type === 'send.result')) {
        settlePendingRequest(message.request_id);
        pending.resolve(message);
      }
      return;
    }
    if (pending?.requestPrefix.startsWith('thread-rpc:')) {
      const expected = pending.requestPrefix.slice('thread-rpc:'.length);
      if (message.type === `${expected}.ok` || message.type === `${expected}.error`
        || (expected.startsWith('prompt.') && message.type === 'prompt.error')) {
        settlePendingRequest(message.request_id);
        if (message.type.endsWith('.error')) {
          const refused = openingRefusal(message, message.request_id);
          if (refused) { pending.resolve(refused); return; }
          const code = typeof message.error_code === 'string' ? message.error_code : 'thread_request_failed';
          if (refusesPhone(code)) announceAccessRefusal();
          if (expected === 'thread_ledger.thread.spawn') {
            // Only a terminal rejection frees the launch key. A slow or lost confirmation may have created the agent.
            // These start nothing either. Only a person at that computer can go on, and the service says how.
            const needsPerson = ['claude_folder_trust_required', 'claude_permission_mode_required', 'codex_sign_in_required'].includes(code);
            const rejected = needsPerson || ['spawn_failed', 'spawn_catalog_version_conflict', 'spawn_queue_timeout', 'spawn_queue_evicted'].includes(code);
            const words = needsPerson && typeof message.error === 'string' && message.error.startsWith(`${code}: `)
              ? message.error.slice(code.length + 2) : '';
            const reason = words ? words : code === 'thread_spawn_pending' ? 'Still connecting. Retry to check this agent.'
              : rejected ? 'Agent could not start. Check the selection and retry.' : 'Could not confirm the agent. Retry to check this launch.';
            pending.reject(Object.assign(new Error(reason), { errorCode: rejected ? code : 'spawn_indeterminate' }));
            return;
          }
          const definitive = (expected === 'thread_ledger.thread.append.v1' && code === 'thread_public_append_stale_lead')
            || (expected === 'thread_ledger.thread.append.v2' && isRecordRefusal(code)
              && (message.thread_id === undefined || message.thread_id === pending.threadAccess?.threadId));
          const error = Object.assign(new Error('Thread request unavailable'), { code, definitive });
          // Ordinary links also miss the protected home lookup. The fallback
          // still has to authorize the thread through its own show and reads.
          const homeMiss = expected === 'thread_ledger.assistant.home.resolve' && code === 'thread_not_found';
          // A refused change says nothing about reading. The next read proves that itself.
          const change = THREAD_CHANGES.includes(expected);
          if (!homeMiss && !change && pending.threadAccess && threadReadAccessDenied(error)) denyThreadAccess(pending.threadAccess);
          pending.reject(error);
        } else {
          if (expected === 'thread_ledger.thread.show' && pending.threadAccess
            && decodeThreadShow(message, pending.threadAccess.threadId)?.state === 'unregistered') denyThreadAccess(pending.threadAccess);
          if (expected === 'prompt.list' && message.ok === true && Array.isArray(message.questions) && pending.notificationReadVersion !== undefined
            && pending.openQuestionReadNumber !== undefined) {
            applyOpenQuestionRead(message.questions, pending.generation, pending.notificationReadVersion, pending.openQuestionReadNumber);
          }
          pending.resolve(message);
        }
      }
      return;
    }
  }

  if (typeof message.type === 'string' && message.type.startsWith('outbound.') && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending?.requestPrefix.startsWith('outbound.')) {
      settlePendingRequest(message.request_id);
      if (message.type.endsWith('.ok')) pending.resolve(message);
      else pending.reject(Object.assign(new Error(String(message.error_code || message.error || 'outbound_failed')), { code: message.error_code }));
      return;
    }
  }
  if (typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    const expected = pending?.requestPrefix === 'work_lanes_updates' ? 'work_lanes.updates' : pending?.requestPrefix === 'work_lanes_updates_seen' ? 'work_lanes.updates.seen' : null;
    if (expected) {
      if (message.type === `${expected}.ok` || message.type === `${expected}.error`) {
        settlePendingRequest(message.request_id);
        if (message.type.endsWith('.error')) pending!.reject(Object.assign(new Error(String(message.error || message.error_code || 'updates_failed')), { errorCode: message.error_code }));
        else pending!.resolve(message);
      }
      return;
    }
  }
  if (message.type === 'work_lanes.show.ok' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending?.requestPrefix === 'work_lanes_show') {
      settlePendingRequest(message.request_id);
      pending.resolve(message);
    }
    return;
  }

  if (message.type === 'work_lanes.show.error' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending?.requestPrefix === 'work_lanes_show') {
      settlePendingRequest(message.request_id);
      const errorCode = String(message.error_code || 'work_lanes_show_failed');
      pending.reject(Object.assign(new Error(String(message.error || errorCode)), { errorCode }));
    }
    return;
  }

  if ((message.type === 'inspect_stream.ok' || message.type === 'inspect_stream.error') && typeof message.request_id === 'string') {
    if (pendingRequests.get(message.request_id)?.requestPrefix === STATUS_LOG_READ) {
      const pending = settlePendingRequest(message.request_id);
      if (message.type === 'inspect_stream.ok') pending?.resolve(message);
      else pending?.reject(new Error(String(message.error_code || 'inspect_stream_failed')));
    }
    return;
  }

  // Only the typed show replies above may settle this RPC. Other reply handlers
  // retain their existing behavior, but cannot consume a colliding show id.
  if (typeof message.request_id === 'string'
    && pendingRequests.get(message.request_id)?.requestPrefix === 'work_lanes_show') return;

  if (message.type === 'specs.capabilities.ok') {
    if (Array.isArray(message.statuses)) {
      updateState({
        specStatuses: message.statuses.flatMap((status: unknown): PentacleSpecStatusCapability[] => {
          if (!status || typeof status !== 'object') return [];
          const capability = status as PentacleSpecStatusCapability;
          const name = String(capability.name || '').trim();
          if (!name) return [];
          const color = String(capability.color || '').trim();
          return [{
            ...capability,
            name,
            ...(color && /^#[0-9a-f]{6}$/i.test(color) ? { color } : { color: undefined }),
          }];
        }),
      });
    }
    return;
  }

  if (message.type === 'specs.capabilities.error') return;

  if (message.type === 'assistant.binding.changed') {
    assetFrameListeners.forEach((listener) => listener(message));
    return;
  }

  if ((message.type === 'secret.put.ok' || message.type === 'secret.put.error') && typeof message.request_id === 'string') {
    if (pendingRequests.get(message.request_id)?.requestPrefix === 'secret.put') settlePendingRequest(message.request_id)?.resolve(message);
    return;
  }

  // Scheduled screen: lifecycle pushes (no request_id) and the replies to the recurring commands.
  if (typeof message.type === 'string' && message.type.startsWith('schedule.')) {
    if (message.type === 'schedule.lifecycle') {
      applyScheduleLifecycle(message);
    } else if (typeof message.request_id === 'string') {
      const pending = settlePendingRequest(message.request_id);
      if (message.type.endsWith('.ok')) pending?.resolve(message);
      else if (message.type.endsWith('.error')) {
        pending?.reject(Object.assign(new Error(String(message.error || message.error_code || 'schedule command failed')),
          { errorCode: String(message.error_code || 'schedule_command_failed') }));
      }
    }
    return;
  }

  // New chat account picker: the reply to `{type:'account', action:'status'}`. Only that read is
  // issued from here; any other account.* frame without a matching pending read is ignored.
  if ((message.type === 'account.ok' || message.type === 'account.error') && typeof message.request_id === 'string') {
    if (pendingRequests.get(message.request_id)?.requestPrefix === 'account-status') {
      const pending = settlePendingRequest(message.request_id);
      if (message.type === 'account.error') {
        pending?.reject(new AccountStatusError(
          String(message.error_code || 'account_error'),
          String(message.error || message.error_code || 'Account status unavailable'),
        ));
      } else {
        try {
          pending?.resolve(validateAccountStatus(message));
        } catch (error) {
          pending?.reject(error);
        }
      }
    }
    return;
  }

  if (typeof message.type === 'string' && message.type.startsWith('asset.')) {
    assetFrameListeners.forEach((listener) => listener(message));
    if (typeof message.request_id === 'string') {
      const pending = pendingRequests.get(message.request_id);
      if (pending) {
        settlePendingRequest(message.request_id);
        if (message.type === 'asset.error' || message.type.endsWith('.error')) {
          const openCard = (message.error_code || message.error) === 'report_card_open';
          const title = typeof message.title === 'string' ? message.title.trim() : '';
          pending.reject(Object.assign(new Error(openCard
            ? `Answer the open question${title ? ` “${title}”` : ''} before deleting this report.`
            : String(message.error || message.error_code || 'asset command failed')), { errorCode: message.error_code }));
        } else if (message.type.endsWith('.ok')) {
          pending.resolve(message);
        }
      }
    }
    return;
  }

  if ((message.type === 'thread.read.ok' || message.type === 'thread.error') && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending?.requestPrefix === 'thread-read') {
      const result = decodeThreadRead(message);
      settlePendingRequest(message.request_id);
      if (!result) {
        pending.reject(new Error('Thread history response malformed'));
      } else if (!result.ok) {
        pending.reject(new Error(result.message));
      } else {
        pending.resolve(result);
      }
      return;
    }
  }

  if (message.type === 'hello') {
    hostedDashboardPolicy = message.hostedDashboardPolicy ?? null;
    publishHostedDashboardPolicy();
    return;
  }

  if (message.type === 'snapshot') {
    endServiceHold();
    const firstSocketSnapshot = ws?.readyState === WebSocket.OPEN && socketOpenedAt !== null
      && snapshotReceivedGeneration !== currentSocketGeneration;
    if (firstSocketSnapshot) {
      snapshotReceivedGeneration = currentSocketGeneration;
      const arrivalMs = monotonicNowMs() - socketOpenedAt!;
      console.info('Pentacle snapshot received', { bytes: utf8ByteLength(raw), arrival_ms: arrivalMs });
    }
    if (normalizeWorkLanesInventory(message.work_lanes)) threadLaneInventoryGeneration = currentSocketGeneration;
    replaceScheduledFromSnapshot(message);
    const capabilities = message.capabilities as Record<string, unknown> | undefined;
    outboundCommitSupported = capabilities?.outbound_commit_v1 === true;
    expectedChatSupported = capabilities?.[EXPECTED_CHAT_CAPABILITY] === true;
    setOperatorDocumentsOffered(capabilities?.[OPERATOR_DOCUMENTS_CAPABILITY] === true);
    offerVideos(capabilities?.operator_videos_v1 === true);
    consentProtocolSupported = capabilities?.consent_enrollment_offer_v1 === true && capabilities?.consent_open_v1 === true;
    consentHostId = typeof message.consent_host_id === 'string' ? message.consent_host_id : '';
    secretRevealSupported = capabilities?.[SECRET_REVEAL_CAPABILITY] === true;
    if (pendingSecretViewReply && !isSecretViewConnectionCurrent(pendingSecretViewReply.connection)) {
      pendingSecretViewReply.finish(null);
    }
    const sessions = Array.isArray(message.sessions)
      ? (message.sessions as PentacleSessionSummary[])
      : undefined;
    const events = Array.isArray(message.events)
      ? (message.events as PentacleEvent[]).map(withoutThreadOrigin)
      : undefined;
    const snapshotEvents = process.env.EXPO_PUBLIC_HARNESS === '1' &&
      harnessRuntime.isArmed() && harnessRuntime.hasAction('all_chats_regression') && events?.length
      ? [...state.events, ...events]
      : events;
    for (const event of events || []) {
      logChatEventReceived(event, 'snapshot');
      if (process.env.EXPO_PUBLIC_HARNESS === '1') {
        eventFlowDiagnostics?.recordInbound(event);
      }
    }
    if (process.env.EXPO_PUBLIC_HARNESS === '1') {
      for (const session of sessions || []) {
        recordHarnessSummaryInbound(session.stream_id, session.last_text);
      }
    }
    recordTranscriptResume(events || [], 'snapshot');
    rememberEventSeqs(events || []);
    const drafts = { ...((message.drafts as Record<string, PentacleEvent> | undefined) || {}) };
    const beforeEvents = selectPentacleDerivedEventIndex(state).chronological;
    const beforeOptimistics = state.optimisticSends ?? {};
    const snapshotState = preserveUnprovedVoiceRows(state, applySnapshotWithOptimisticReconciliation(state, {
      events: snapshotEvents,
      drafts,
      hosts: message.hosts as Record<string, PentacleHostStatus> | undefined,
      sessions,
      limits: message.limits,
      limits_health: message.limits_health,
      updates: message.updates as PentacleUpdateMessage[] | undefined,
      notifications: Array.isArray(message.notifications)
        ? mergeCappedNotificationRead(state.notifications, message.notifications as PentacleNotification[],
          notificationChangedAfter(helloNotificationVersion))
        : undefined,
      working_states: message.working_states as Record<string, WorkingStateData> | undefined,
      work_lanes: message.work_lanes,
    }), events || []);
    const reconciledSnapshot = reconcileAcceptedUserEchoes(
      snapshotState,
      events || [],
      'snapshot',
    );
    laneUpdatesConfirmedGeneration = capabilities?.work_lane_updates_v1 === true ? currentSocketGeneration : null;
    const nextState = {
      ...reconciledSnapshot.next,
      homeProfile: readHomeProfile(message.home_profile),
      workLaneUpdatesSupported: capabilities?.work_lane_updates_v1 === true,
      sessions: snapshotState.sessions,
      drafts: snapshotState.drafts,
      workingByStream: snapshotState.workingByStream,
    };
    for (const [optimisticId, optimistic] of Object.entries(beforeOptimistics)) {
      if (isVoiceOwnedSend(optimistic)) continue;
      const matched = (events || []).find((event) =>
        optimisticMatchesServerUser(optimistic, event, OPTIMISTIC_RECONCILE_WINDOW_MS),
      );
      if (
        matched &&
        (
          !nextState.optimisticSends?.[optimisticId] ||
          nextState.optimisticSends?.[optimisticId]?.status === 'returned_to_prompt'
        )
      ) {
        logOptimisticReconciled(optimisticId, matched, optimistic.created_at);
        // Resolve any pending `send` RPC awaiting this optimistic's request_id
        // (see applyServerUserEventWithReconciliation for rationale).
        if (optimistic.request_id) {
          const pending = pendingRequests.get(optimistic.request_id);
          if (pending?.retryTelemetry) {
            emitRetryTelemetry(pending.retryTelemetry, 'snapshot', 'sent');
          }
          const settled = settlePendingRequest(optimistic.request_id);
          settled?.resolve(true);
        }
      }
    }
    if (process.env.EXPO_PUBLIC_HARNESS === '1') {
      recordHarnessEventOutcome(
        events || [],
      );
    }
    if (sessions) {
      sendInventoryGeneration = currentSocketGeneration;
      rememberVoiceInventory(sessions);
      carryColdOutboxPreviews(state, nextState, sessions);
    }
    setState(sessions ? withAssistantInventory(nextState) : nextState);
    // Rows a snapshot carries replace what a chat held; a chat it does not name has none.
    for (const streamId of new Set((events || []).map((event) => String(event.stream_id || '')))) forgetChatRun(streamId);
    if (sessions) for (const streamId of [...chatRuns.keys()]) {
      if (!sessions.some((session) => session.stream_id === streamId) && !holdsConfirmedRow(peekEventsForStream(state, streamId))) forgetChatRun(streamId);
    }
    noteChatBehind();
    refetchFocusedTailAfterInventory();
    if (firstSocketSnapshot) readOpenQuestions();
    dispatchOfflineQueuedSends(currentSocketGeneration);
    void restoreOutboxOnConnection().catch(() => undefined);
    void reconcilePendingSessionCloses(sessions || [], currentSocketGeneration);
    return;
  }

  if (message.type === 'limits.update') {
    setState(applyPentacleLimits(state, message.limits));
    return;
  }

  if (message.type === 'hello.error' && ws
    && (message.error_code === 'operator_auth_invalid' || message.error_code === 'authentication_required')) {
    refuseAccess(currentSocketGeneration, ws, message.error_code);
    return;
  }

  if (message.type === 'auth.error') {
    const revoked = message.error === 'revoked' || message.error === 'credential_revoked';
    if (revoked) announceAccessRefusal();
    invalidateAssistantThreadOrigins();
    if (revoked) clearRefusedHome();
    updateState({
      connected: false,
      connecting: false,
      lastError: String(message.error || 'Pentacle authentication failed'),
    });
    return;
  }

  if (message.type === 'message.summary') {
    setState(applyPentacleMessageSummary(state, message));
    return;
  }

  if (message.type === 'message.duty') {
    if (assistantInventory && message.stream_id === assistantInventory.stream_id) setState(applyPentacleMessageDuty(state, message));
    return;
  }

  if (message.type === 'assistant.thread_origins.changed') {
    if (assistantInventory && message.stream_id === assistantInventory.stream_id) {
      const seqs = message.affected_seqs, thread = message.affected_thread_id;
      const withdrawal = (message.refresh_only === undefined || message.refresh_only === false) &&
        message.publication_seq === undefined;
      if (message.refresh_only === true && seqs === undefined && thread === undefined) {
        if (hasLivePublication(message.publication_seq)) return;
        refreshAssistantOrigins();
      } else if (withdrawal && thread === undefined && Array.isArray(seqs) && seqs.length && seqs.every(validOriginSequence)) {
        withdrawOrigins({sequences:new Set<number>(seqs)}, true);
      } else if (withdrawal && seqs === undefined && typeof thread === 'string' && /^thr-[0-9a-f]{32}$/.test(thread)) {
        denyThreadAccess(threadAccess(thread), true);
      } else {
        invalidateAssistantThreadOrigins();
        refreshAssistantOrigins();
      }
      for (const listener of [...assistantOriginNotices]) listener();
    }
    for (const listener of [...threadListNotices]) listener();
    return;
  }

  if (message.type === 'chat.event' && message.event) {
    const event = receiveLiveEvent(message.event, message);
    rememberHarnessLiveReceived(event);
    if (waitForNewestAnswer(event)) return;
    if (!shouldApplyLiveEventImmediately(event)) {
      rememberLiveBatchSeq(event);
      enqueueLiveStreamEvent(event);
      return;
    }
    const streamId = String(event.stream_id || '');
    const isNewLiveSession = String(event.kind || '').toUpperCase() === 'USER' &&
      !state.sessions.some((session) => session.stream_id === streamId);
    const receivedAt = monotonicNowMs();
    if (isNewLiveSession) {
      emitHarnessUiTrace('live_new_session_event_received', {
        stream_id: streamId,
        seq: eventSeq(event) ?? null,
        queued_same_stream_count: liveStreamEventBatch.filter((item) => item.stream_id === streamId).length,
        queued_other_stream_count: liveStreamEventBatch.filter((item) => item.stream_id !== streamId).length,
      });
    }
    // Drain lower-sequence rows from THIS stream before its immediate event.
    // A global drain would couple an unrelated new-session USER frame to a
    // focused transcript flood and delay its session-list surface by seconds.
    storeQueuedLiveRows(streamId);
    if (!storableLiveRows([event]).length) {
      emit();
      return;
    }
    const repair = needsPublicationRead(event);
    logChatEventReceived(event, 'chat.event');
    if (process.env.EXPO_PUBLIC_HARNESS === '1') eventFlowDiagnostics?.recordInbound(event);
    const beforeEvents = selectPentacleDerivedEventIndex(state).chronological;
    const nextState = String(event.kind || '').toUpperCase() === 'USER' && event.client_origin !== true
      ? applyServerUserEventWithReconciliation(event)
      : applyEvent(event);
    noteTakenRows([event]);
    if (repair) refreshAssistantOrigins();
    if (isNewLiveSession) {
      emitHarnessUiTrace('live_new_session_event_applied', {
        stream_id: streamId,
        seq: eventSeq(event) ?? null,
        surfaced: state.sessions.some((session) => session.stream_id === streamId),
        receipt_to_applied_ms: Math.round((monotonicNowMs() - receivedAt) * 10) / 10,
      });
    }
    if (process.env.EXPO_PUBLIC_HARNESS === '1') {
      recordHarnessEventOutcome(
        [event],
      );
    }
    rememberLiveBatchSeq(event);
    // Open the batch window so a burst that follows this leading-edge row (a
    // history/replay flood) coalesces instead of applying row-by-row.
    armLiveStreamBatchWindow();
    return;
  }

  if (message.type === 'working.state') {
    setState(applyPentacleWorkingState(state, message as WorkingStateData));
    return;
  }

  if (message.type === 'host.status' && message.host) {
    setState(applyPentacleHostStatus(state, message.host as PentacleHostStatus));
    return;
  }

  // Daemon-owned machine stats: one `hosts.stats` frame, delivered both in the
  // hello replay and as a live broadcast, is the single ingestion path. It is a
  // complete replacement of the fleet map (hosts absent from it are removed).
  if (message.type === 'hosts.stats' && message.hosts && typeof message.hosts === 'object') {
    if (process.env.EXPO_PUBLIC_HARNESS === '1' && harnessRuntime.isArmed()) {
      for (const [host, stats] of Object.entries(message.hosts)) {
        emitHarnessUiTrace('hosts_stats_received', { host, stats });
      }
    }
    setState(applyPentacleHostsStats(state, message.hosts as Record<string, unknown>));
    return;
  }

  if (message.type === 'session.inventory' && Array.isArray(message.sessions)) {
    const sessions = message.sessions as PentacleSessionSummary[];
    sendInventoryGeneration = currentSocketGeneration;
    rememberVoiceInventory(sessions);
    const next = applyPentacleSessionInventory(state, sessions);
    carryColdOutboxPreviews(state, next, sessions);
    setState(withAssistantInventory(next));
    refetchFocusedTailAfterInventory();
    dispatchOfflineQueuedSends(currentSocketGeneration);
    void restoreOutboxOnConnection().catch(() => undefined);
    void reconcilePendingSessionCloses(sessions, currentSocketGeneration);
    return;
  }

  // Work-lanes projection v1: a complete replacement of the daemon's lane list.
  if (message.type === 'work_lanes.inventory') {
    const previous = threadLaneInventoryGeneration;
    threadLaneInventoryGeneration = normalizeWorkLanesInventory(message) ? currentSocketGeneration : null;
    const next = applyWorkLanesInventory(state, message);
    if (next === state && previous !== threadLaneInventoryGeneration) emit();
    else setState(next);
    return;
  }

  if (message.type === 'updates') {
    setState(applyPentacleUpdates(state, message.updates as PentacleUpdateMessage[] | undefined));
    return;
  }

  // Live notification broadcast: upsert the record into the slice so the
  // Updates screen reflects new/changed notifications without a refetch.
  if (message.type === 'notification' && message.notification) {
    const record = message.notification as PentacleNotification;
    applyLiveNotification(record);
    // Always-on domain telemetry — fires on create AND resolve broadcasts.
    // The L3 harness asserts the live-broadcast path off this event.
    logTelemetry(TELEMETRY_EVENTS.NOTIFICATION_FRAME_APPLIED, {
      notification_id: record.notification_id,
      state: record.state,
      producer: record.producer,
    });
    return;
  }

  if (message.type === 'upload_blob.init.ok' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      if (pending.voiceUploadId) settleVoiceUploadAck(pending, message);
      else pending.resolve(true);
    }
    return;
  }

  if (message.type === 'upload_blob.ok' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      if (pending.voiceUploadId) { settleVoiceUploadAck(pending, message); return; }
      pending.resolve({
        blob_sha: String(message.blob_sha || ''),
        size_bytes: typeof message.size_bytes === 'number' ? message.size_bytes : undefined,
        // A managed upload (documents) answers with the daemon's own upload id.
        ...(typeof message.upload_id === 'string' ? { upload_id: message.upload_id } : {}),
      });
    }
    return;
  }

  if (message.type === 'upload_blob.error' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      pending.reject(pending.voiceUploadId ? voiceError(String(message.error_code || 'invalid_request'))
        : Object.assign(new Error(String(message.error || message.error_code || 'blob upload failed')),
          typeof message.error_code === 'string' ? { code: message.error_code } : {}));
    }
    return;
  }

  if (message.type === 'fetch_blob.chunk' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending && typeof message.content_b64 === 'string') {
      const chunks = pendingFetchBlobChunks.get(message.request_id) ?? [];
      try {
        if (!pending.blobBudget) throw new Error('Unexpected blob reply');
        acceptBlobChunk(pending.blobBudget, message.content_b64);
      } catch (error) {
        settlePendingRequest(message.request_id);
        pending.reject(error);
        return;
      }
      chunks.push(message.content_b64);
      pendingFetchBlobChunks.set(message.request_id, chunks);
    }
    return;
  }

  if (message.type === 'fetch_blob.ok' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      const chunks = pendingFetchBlobChunks.get(message.request_id) ?? [];
      try {
        if (!pending.blobBudget) throw new Error('Unexpected blob reply');
        if (typeof message.size_bytes === 'number' && message.size_bytes > pending.blobBudget.maxBytes) {
          throw Object.assign(new Error('blob_too_large'), { code: 'blob_too_large' });
        }
        if (typeof message.content_b64 === 'string') {
          acceptBlobChunk(pending.blobBudget, message.content_b64);
          chunks.push(message.content_b64);
        }
      } catch (error) {
        settlePendingRequest(message.request_id);
        pending.reject(error);
        return;
      }
      const content_b64 = assembleFetchBlobChunks(chunks);
      settlePendingRequest(message.request_id);
      pending.resolve({
        blob_sha: String(message.blob_sha || ''),
        size_bytes: typeof message.size_bytes === 'number' ? message.size_bytes : undefined,
        content_b64,
      });
    }
    return;
  }

  if (message.type === 'fetch_blob.error' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      pending.reject(Object.assign(new Error(String(message.error || message.error_code || 'blob fetch failed')), { code: String(message.error_code || 'fetch_failed') }));
    }
    return;
  }

  if (message.type === 'transcribe_blob.ok' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      pending.resolve({
        text: String(message.text || ''),
        duration_s: typeof message.duration_s === 'number' ? message.duration_s : undefined,
        model: typeof message.model === 'string' ? message.model : undefined,
        vocabulary_version:
          typeof message.vocabulary_version === 'string' ? message.vocabulary_version : undefined,
      });
    }
    return;
  }

  if (message.type === 'transcribe_blob.error' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      const errorCode = String(message.error_code || 'transcribe_failed');
      const err = new Error(String(message.error || errorCode));
      (err as Error & { code?: string }).code = errorCode;
      pending.reject(err);
    }
    return;
  }

  if (message.type === 'notification.list.ok' && typeof message.request_id === 'string') {
    const notifications = Array.isArray(message.notifications)
      ? (message.notifications as PentacleNotification[])
      : [];
    const pending = settlePendingRequest(message.request_id);
    if (pending?.notificationReadVersion === undefined) return;
    if (pending.requestPrefix === 'prompt-list-notifications') {
      pending.resolve(notifications);
      return;
    }
    const changedAfterRead = notificationChangedAfter(pending.notificationReadVersion);
    const next = mergeCappedNotificationRead(state.notifications, notifications, changedAfterRead,
      pending.requestPrefix === 'notification-lookup');
    for (const record of notifications) {
      if (record.producer !== 'agent_question.v1' || changedAfterRead(record.notification_id)) continue;
      const questionState = record.question?.state;
      if (record.state !== 'open' || (questionState && questionState !== 'open')) {
        rememberNotificationChange(record.notification_id);
      }
    }
    setState(applyNotificationList(state, next));
    logTelemetry(TELEMETRY_EVENTS.NOTIFICATION_LIST_SETTLED, { count: notifications.length });
    pending.resolve(notifications);
    return;
  }

  if (message.type === 'prompt.list.ok' && typeof message.request_id === 'string') {
    const pending = settlePendingRequest(message.request_id);
    if (pending?.requestPrefix !== 'prompt-list' || pending.notificationReadVersion === undefined
      || pending.openQuestionReadNumber === undefined) return;
    if (Array.isArray(message.questions)) {
      applyOpenQuestionRead(message.questions, pending.generation, pending.notificationReadVersion, pending.openQuestionReadNumber);
    }
    pending.resolve(true);
    return;
  }

  if ((String(message.type).startsWith('consent.') || String(message.type).startsWith('consent_key.')) && typeof message.request_id === 'string') {
    const pending = settlePendingRequest(message.request_id);
    if (String(message.type).endsWith('.ok')) pending?.resolve(message);
    else pending?.reject(new Error(String(message.error_code || 'Consent request failed')));
    return;
  }

  if (message.type === 'home.started') {
    const profile = state.homeProfile;
    const first = message.first_seq;
    if (!profile || profile.name !== message.name || profile.first_seq !== undefined
        || typeof first !== 'number' || !Number.isSafeInteger(first) || first <= 0) return;
    invalidateStreamSliceCache(getAssistantStreamId());
    setState({ ...state, homeProfile: { ...profile, first_seq: first } });
    return;
  }

  if (message.type === 'dashboard.visibility.changed') {
    const profile = state.homeProfile;
    const { boards_revision, hidden_boards } = message;
    if (!profile || typeof boards_revision !== 'number' || !Number.isSafeInteger(boards_revision)
        || boards_revision <= (profile.boards_revision ?? 0)) return;
    const updated = readHomeProfile({ ...profile, hidden_boards, boards_revision });
    if (updated) setState({ ...state, homeProfile: updated });
    return;
  }

  if (String(message.type).startsWith('household.') && typeof message.request_id === 'string') {
    const pending = settlePendingRequest(message.request_id);
    if (String(message.type).endsWith('.ok')) pending?.resolve(message);
    else {
      const errorCode = String(message.error_code || 'household_request_failed');
      pending?.reject(Object.assign(new Error(String(message.error || errorCode)), { errorCode }));
    }
    return;
  }

  if (message.type === 'notification.resolve.ok' && typeof message.request_id === 'string') {
    if (message.notification) {
      const record = message.notification as PentacleNotification;
      applyLiveNotification(record);
      logTelemetry(TELEMETRY_EVENTS.NOTIFICATION_RESOLVE_SETTLED, {
        notification_id: record.notification_id,
        state: record.state,
        action_kind: record.resolution?.action_kind,
      });
    }
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      pending.resolve(message.notification || true);
    }
    return;
  }

  if ((message.type === 'prompt.snooze.ok' || message.type === 'prompt.error') && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending?.requestPrefix === 'prompt-snooze' || pending?.requestPrefix === 'prompt-list') {
      settlePendingRequest(message.request_id);
      if (message.type === 'prompt.snooze.ok') pending.resolve(true);
      else {
        const errorCode = String(message.error_code || 'prompt_failed');
        pending.reject(Object.assign(new Error(String(message.message || message.error || errorCode)), { errorCode }));
      }
      return;
    }
  }

  if ((message.type === 'prompt.answer.ok' || message.type === 'prompt.answer.error' || message.type === 'prompt.error') && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending?.requestPrefix === 'prompt-answer') {
      settlePendingRequest(message.request_id);
      if (message.type === 'prompt.answer.ok') pending.resolve(true);
      else if (message.already_answered === true || message.error_code === 'already_answered') pending.resolve(true);
      else pending.reject(Object.assign(new Error(String(message.error || message.error_code || 'Prompt answer failed')), { errorCode: message.error_code || 'prompt_answer_failed' }));
    }
    return;
  }

  // The daemon emits a single generic `notification.error` frame for every
  // notification.* command failure (mirroring `_schedule_error`), carrying the
  // request_id + an error_code/error — NOT per-verb `notification.<verb>.error`
  // frames. Reject the matching pending request on it.
  if (message.type === 'notification.error' && typeof message.request_id === 'string') {
    // Error-shape domain event (on the scenario deny list). Diagnostic only —
    // carries the daemon's error_code, no ok:true/false confirm field.
    logTelemetry(TELEMETRY_EVENTS.NOTIFICATION_RESOLVE_FAILED, {
      error_code: message.error_code,
    });
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      pending.reject(
        new Error(String(message.error || message.error_code || 'notification command failed')),
      );
    }
    return;
  }

  if (message.type === 'send.result' && typeof message.request_id === 'string') {
    if (applyVoiceSendFrame(message, 'send.result')) return;
    const pending = pendingRequests.get(message.request_id);
    const receiptState = String(message.state || '');
    const acceptance = sendAcceptanceFromFrame(message);
    if (message.delivery === 'landed' || receiptState === 'landed') {
      if (handleLateTextProof(message.request_id, message)) return;
      retireLandedPhoto(message.request_id);
      const queueAcceptance = providerQueueAcceptance(message);
      setState(recordOptimisticSendAcceptanceByRequestId(state, message.request_id, queueAcceptance));
      // Receipts remain useful after a timeout/accepted response settled the RPC.
      if (!pending) {
        const id = state.optimisticByRequestId?.[message.request_id];
        const row = id ? state.optimisticSends?.[id] : undefined;
        if (row && !['failed', 'cancelled', 'returned_to_prompt', 'echoed', 'reconciled'].includes(row.status)) {
          setState(markOptimisticAckedByRequestId(state, message.request_id, Date.now()));
        }
      }
      if (pending) {
        const optimisticId = state.optimisticByRequestId?.[message.request_id];
        const optimistic = optimisticId ? state.optimisticSends?.[optimisticId] : undefined;
        const responseReason = String(message.reason || '');
        if (pending.retryTelemetry) {
          emitRetryTelemetry(pending.retryTelemetry, 'send.result', 'sent', {
            delivery: 'landed',
            ...(responseReason ? { response_reason: responseReason } : {}),
          });
        }
        const acceptedState = recordOptimisticSendAcceptanceByRequestId(
          state,
          message.request_id,
          acceptance,
        );
        setState(markOptimisticAckedByRequestId(acceptedState, message.request_id, Date.now()));
        if (optimisticId && steerReceipts.has(optimisticId)) steerReceipts.set(optimisticId, message.provider_queued === true);
        if (optimisticId && optimistic && optimistic.status !== 'acked') {
          logOptimisticReconciled(optimisticId, undefined, optimistic.created_at, optimistic.stream_id);
        }
        scheduleOptimisticReconcileCatchUp(message.request_id);
        const settled = settlePendingRequest(message.request_id);
        settled?.resolve(true);
      }
    } else if (isCommittedPendingSendFrame(message) || message.delivery === 'proof_unavailable' || receiptState === 'accepted'
      // A repeated request_id is answered for the copy the service already has, not refused.
      || (message.coalesced === true && message.delivery !== 'not_landed')) {
      // Committed is acceptance, not landing proof. Late pending evidence must
      // never demote a row whose matching landed/USER proof already arrived.
      if (!canApplyPendingSendFrame(message.request_id, message)) return;
      const acceptedState = recordOptimisticSendAcceptanceByRequestId(
        state,
        message.request_id,
        acceptance,
      );
      setState(withApprovalPromptWaiting(
        markOptimisticIndeterminateByRequestId(acceptedState, message.request_id, Date.now(),
          { queueSeen: providerQueueAcceptance(message).provider_queued === true }),
        message.request_id,
        message,
      ));
      const settled = settlePendingRequest(message.request_id);
      settled?.resolve(true);
      queueSendReceiptQuery(message.request_id);
      if (isCommittedPendingSendFrame(message)) {
        logTelemetry(MOBILE_TELEMETRY_EVENTS.CHAT_SEND_COMMITTED_PENDING as Parameters<typeof logTelemetry>[0], {
          subsystem: 'send', bug_ref: 'committed_pending_transport_classification_2026_10',
          action_committed: true, confirmation_pending: true,
        });
      }
    } else {
      if (pending || message.delivery === 'not_landed' || receiptState === 'not_landed')
        handleExplicitSendRejection(message.request_id, 'send.result', message);
    }
    return;
  }

  if (message.type === 'send.receipt.get.ok') {
    const lookup = receiptQueryInFlight;
    const receipts = Array.isArray(message.receipts) ? message.receipts : [];
    const receipt = receipts.length === 1 && receipts[0] && typeof receipts[0] === 'object'
      ? receipts[0] as Record<string, unknown> : undefined;
    // A late timed-out reply cannot consume a different current lookup. Old
    // servers omit the outer request_id, so correlate an available inner one.
    if (lookup && ((message.request_id !== undefined && message.request_id !== lookup.requestId)
        || (receipt && receipt.request_id !== lookup.requestId))) {
      if (receipt && !applyVoiceSendFrame(receipt, 'receipt')) {
        applyDurableSendReceipt(receipt, { requestId: String(receipt.request_id || ''), toStreamId: String(receipt.to_stream_id || '') });
      }
      return;
    }
    if (lookup) {
      receiptQueryInFlight = null;
      if (lookup.finishVideo) {
        const matched = message.found === true && receipt?.request_id === lookup.requestId
          && receipt.to_stream_id === lookup.toStreamId;
        const state = matched && (receipt.state || receipt.receipt_state);
        const absent = message.request_id === lookup.requestId && message.found === false
          && Array.isArray(message.receipts) && !receipts.length;
        lookup.finishVideo(state === 'landed' || state === 'not_landed' ? state : absent ? 'absent' : 'unknown');
        return;
      }
      if (message.found === true && receipt) applyDurableSendReceipt(receipt, lookup);
      if (message.found === false && !receipt) failUnknownTexts(withoutReceipt, lookup.requestId);
      const intent = activeVoiceIntent(lookup.requestId);
      if (intent) voiceReceiptWaiters.get(lookup.requestId)?.finish(message.found === false && !receipt
        ? { ...voiceUnknown(intent), absent: true } : voiceUnknown(intent));
    } else if (receipt) {
      // Authenticated terminal evidence survives loss of an in-memory waiter.
      if (!applyVoiceSendFrame(receipt, 'receipt')) {
        applyDurableSendReceipt(receipt, { requestId: String(receipt.request_id || ''), toStreamId: String(receipt.to_stream_id || '') });
      }
    }
    drainReceiptQueryQueue();
    return;
  }

  if (message.type === 'send.receipt.get.error') {
    const lookup = receiptQueryInFlight;
    if ((lookup?.originalRequest || lookup?.finishVideo) && message.request_id !== undefined && message.request_id !== lookup.requestId) return;
    receiptQueryInFlight = null;
    lookup?.finishVideo?.('unknown');
    const intent = lookup ? activeVoiceIntent(lookup.requestId) : undefined;
    if (intent) voiceReceiptWaiters.get(intent.requestId)?.finish(voiceUnknown(intent));
    drainReceiptQueryQueue();
    return;
  }

  if (message.type === 'spawn_catalog_get.ok' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      emitHarnessSpawnRpcResponseMetadata('settled', message, pending);
      try {
        pending.resolve(validateSpawnCatalog(message));
      } catch (error) {
        pending.reject(error);
      }
    }
    return;
  }

  if (message.type === 'spawn_catalog_get.error' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      emitHarnessSpawnRpcResponseMetadata('settled', message, pending);
      pending.reject(new Error(String(message.error?.message || message.error || 'Spawn catalog unavailable')));
    }
    return;
  }

  if (
    (message.type === 'send.ok' || message.type === 'spawn.ok' || message.type === 'rename.ok' || message.type === 'close.ok' || message.type === 'close.degraded' || message.type === 'close.already_closed' || message.type === 'close.deferred' || message.type === 'register_push.ok') &&
    typeof message.request_id === 'string'
  ) {
    rememberVoiceClose(message);
    if (message.type === 'send.ok' && activeVoiceIntent(message.request_id)) {
      const intent = activeVoiceIntent(message.request_id)!;
      const evidence = publishVoiceEvidence(intent, voiceUnknown(intent, 'send.result'));
      setState(markOptimisticIndeterminateByRequestId(state, intent.requestId, Date.now()));
      settlePendingRequest(intent.requestId)?.resolve(evidence);
      return;
    }
    const pending = pendingRequests.get(message.request_id);
    if (message.type === 'send.ok' && handleLateTextProof(message.request_id, message)) return;
      if (pending) {
        if (message.type === 'send.ok') {
          const acceptedState = recordOptimisticSendAcceptanceByRequestId(
            state,
            message.request_id,
            sendAcceptanceFromFrame(message),
          );
          const optimisticId = acceptedState.optimisticByRequestId?.[message.request_id];
          const optimistic = optimisticId ? acceptedState.optimisticSends?.[optimisticId] : undefined;
          setState(markOptimisticAckedByRequestId(acceptedState, message.request_id, Date.now()));
          if (optimisticId && optimistic && optimistic.status !== 'acked') {
            logOptimisticReconciled(optimisticId, undefined, optimistic.created_at, optimistic.stream_id);
          }
          scheduleOptimisticReconcileCatchUp(message.request_id);
        }
      if (message.type === 'spawn.ok' && message.session) {
        setState(applyPentacleSessionSummary(state, message.session as PentacleSessionSummary));
        logTelemetry(TELEMETRY_EVENTS.CHAT_SESSION_SPAWN_SUMMARY_APPLIED, {
          stream_id: String((message.session as PentacleSessionSummary).stream_id || ''),
          provider: String((message.session as PentacleSessionSummary).provider || ''),
          host: String((message.session as PentacleSessionSummary).host || ''),
        });
      } else if (message.type === 'rename.ok' && message.session) {
        setState(applyPentacleSessionSummary(state, message.session as PentacleSessionSummary));
      }
      settlePendingRequest(message.request_id);
      emitHarnessSpawnRpcResponseMetadata('settled', message, pending);
      pending.resolve(
        message.type === 'spawn.ok' && pending.requestPrefix === 'spawn.v2'
          ? {
            session: message.session,
            requested: message.session?.requested_launch_tuple ?? message.requested,
            resolved: message.session?.resolved_launch_tuple ?? message.resolved,
            actual_launch: message.session?.actual_launch_tuple ?? message.actual_launch,
            resolution_source: message.session?.resolution_source ?? message.resolution_source,
            catalog_version: message.session?.catalog_version ?? message.catalog_version,
          }
          : (message.type === 'close.ok' || message.type === 'close.degraded' || message.type === 'close.already_closed' || message.type === 'close.deferred')
            // Mirror the desktop rule: .ok/.already_closed settle as success; .deferred settles
            // as deferred (the pending-close queue waits for authoritative inventory removal).
            ? {
              closed: message.type === 'close.deferred' ? false : message.deferred !== true,
              deferred: message.type === 'close.deferred' ? true : message.deferred === true,
              queued: false,
              intentId: typeof message.intent_id === 'string' ? message.intent_id : undefined,
              sessionGeneration: typeof message.session_generation === 'string' ? message.session_generation : undefined,
            } satisfies CloseSessionResult
            : (message.session || true),
      );
    }
    return;
  }

  if (message.type === 'question.dismiss.ok' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      pending.resolve({
        dismissed: message.dismissed !== false,
        textSubmitted: !!message.text_submitted,
      });
    }
    return;
  }

  if (message.type === 'send.interrupt.ok' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      pending.resolve(normalizeInterruptResult(message));
    }
    return;
  }

  if (message.type === 'send.interrupt.error' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      pending.reject(new Error(String(message.error || 'send.interrupt failed')));
    }
    return;
  }

  if (message.type === 'send.indeterminate' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (canApplyPendingSendFrame(message.request_id, message)) {
      setState(markOptimisticIndeterminateByRequestId(state, message.request_id, Date.now()));
    }
    if (pending) {
      settlePendingRequest(message.request_id);
      pending.resolve(true);
    }
    return;
  }

  // A spawn carrying an idempotency_key can come back indeterminate: v2 answers an in-flight
  // duplicate of the same key this way, having committed the action while its confirmation is
  // still pending. Settle the request rather than leaving it to time out, and mark it ambiguous so
  // the caller replays the SAME key — by then the winner is terminal, and the replay hands back its
  // `spawn.ok`. The frame says `do_not_respawn` for exactly this reason.
  // public behavior contract.
  if (message.type === 'spawn.indeterminate' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      emitHarnessSpawnRpcResponseMetadata('settled', message, pending);
      pending.reject(new SpawnSessionError(
        'spawn_indeterminate',
        'The agent may still be starting. Reopen the chat list before trying again.',
        typeof message.reconcile === 'string' ? message.reconcile : undefined,
      ));
    }
    return;
  }

  if (
    (message.type === 'send.error' || message.type === 'spawn.error' || message.type === 'rename.error' || message.type === 'close.error' || message.type === 'close.failed' || message.type === 'register_push.error') &&
    typeof message.request_id === 'string'
  ) {
    if (message.type === 'send.error') {
      handleExplicitSendRejection(message.request_id, 'send.error', message);
      return;
    }
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      if (message.type === 'spawn.error') {
        emitHarnessSpawnRpcResponseMetadata('settled', message, pending);
      }
      if (message.type === 'spawn.error' && pending.requestPrefix === 'spawn.v2') {
        const detail = message.error && typeof message.error === 'object' ? message.error : message;
        pending.reject(new SpawnSessionError(
          String(detail.code || message.error_code || 'spawn_failed'),
          String(detail.message || message.error || 'Failed to start session'),
          typeof detail.remediation === 'string' ? detail.remediation : undefined,
          detail.supported_choices,
        ));
      } else {
        pending.reject(message.type === 'close.error'
          ? closeSessionErrorFromMessage(message)
          : message.type === 'close.failed'
            ? closeFailedErrorFromMessage(message)
            : new Error(String(message.error || 'Command failed')));
      }
    }
    return;
  }

  if ((message.type === 'close.cancel.ok' || message.type === 'close.cancel.error') && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      if (message.type === 'close.cancel.ok') {
        pending.resolve(true);
      } else {
        pending.reject(new CloseSessionError(
          String(message.error_code || 'close_cancel_failed'),
          String(message.error || message.error_code || 'Cancel delete failed'),
        ));
      }
    }
    return;
  }

  if (message.type === 'question.dismiss.error' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      settlePendingRequest(message.request_id);
      const errorCode = String(message.error_code || 'question_dismiss_failed');
      pending.reject(new DismissQuestionError(
        errorCode,
        String(message.error || errorCode || 'Question dismiss failed'),
      ));
    }
    return;
  }

  if ((message.type === 'request_stream_events.chunk' || message.type === 'request_stream_events.ok' ||
       message.type === 'request_stream_events.error') && typeof message.request_id === 'string') {
    if (refusesPhone(message.error_code)) announceAccessRefusal();
    const pending = pendingRequests.get(message.request_id);
    if (pending?.assistantOrigins && message.stream_id === assistantInventory?.stream_id &&
        message.session_generation !== undefined && message.session_generation !== assistantInventory?.session_generation)
      pending.assistantOrigins = undefined;
    if (pending?.requestPrefix === ORIGIN_REFRESH) {
      const events = Array.isArray(message.events) ? message.events as PentacleEvent[] : [];
      if (!pending.assistantOrigins || message.stream_id !== assistantInventory?.stream_id ||
          message.type === 'request_stream_events.error' || message.rehydrate_failed === true ||
          (message.type === 'request_stream_events.ok' && (message.complete === false ||
            message.thread_origins_incomplete === true || message.history_limited === true || !Array.isArray(message.events))) ||
          (pending.streamEvents?.length ?? 0) + events.length > ORIGIN_PAGE_LIMIT ||
          events.some(e => e.stream_id !== message.stream_id || !(e.daemon_seq < pending.streamEventsBefore!))) {
        const limited = message.type === 'request_stream_events.ok' && olderAnswerLimited(message,
          (pending.streamEvents?.length ?? 0) + events.length, true);
        settlePendingRequest(message.request_id)?.reject(new Error(limited ? ORIGIN_LIMITED : 'Thread origins unavailable'));
        if (pending.assistantOrigins?.identity === assistantHomeIdentityEpoch &&
            (message.stream_id === undefined || message.stream_id === assistantInventory?.stream_id) &&
            message.type === 'request_stream_events.error' && historyAccessDenied(message.error_code)) {
          if (assistantInventory) announceHistoryDenial(assistantInventory.stream_id);
          invalidateAssistantThreadOrigins();
        }
      } else if (message.type === 'request_stream_events.chunk') {
        pending.streamEvents = [...(pending.streamEvents ?? []), ...events];
        refreshPendingRequestTimeout(message.request_id);
      } else {
        settlePendingRequest(message.request_id)?.resolve(undefined);
        setState(applyAssistantOrigins(state, pending.assistantOrigins, originWindowPage(message.stream_id,
          pending.streamEventsFirst!, pending.streamEventsBefore!, [...(pending.streamEvents ?? []), ...events])));
      }
      return;
    }
  }

  if (message.type === 'request_stream_events.chunk' && typeof message.request_id === 'string') {
    const events = Array.isArray(message.events) ? (message.events as PentacleEvent[]) : [];
    const pending = pendingRequests.get(message.request_id);
    if (!pending) return;
    const token = pendingStreamEventsToken(message.request_id, pending);
    const result = finalizeStreamEventsResponse({
      kind: 'chunk',
      pending: token,
      activeRequest: activeStreamEventsRequest(token),
      currentGeneration: currentSocketGeneration,
      responseStreamId: typeof message.stream_id === 'string' ? message.stream_id : undefined,
      eventStreamIds: events.map((event) => String(event.stream_id || '')),
      existingCoverage: streamEventsCoverage(token),
      now: Date.now(),
      freshnessMs: PREFETCH_COVERAGE_FRESH_MS,
    });
    if (!result.matched || !token) {
      pending.streamEventsPieceIgnored = true;
      return;
    }
    noteNamedGeneration(pending, message);
    // A title in a piece is not evidence until the terminal verdict. Hold this
    // piece and the rest together, including when plain rows arrived first.
    if (pending.assistantOrigins && events.some(isNamedPublication)) pending.heldPublicationChunk = true;
    // Only a chat whose rows all come from this read takes its pieces as they arrive.
    if (result.commit === 'progressive' && fillsChat(message.request_id, pending, token.streamId) && refusedAnswer(pending, events, token.streamId))
      pending.streamEventsPieceIgnored = true;
    else if (!pending.heldPublicationChunk && result.commit === 'progressive' && fillsChat(message.request_id, pending, token.streamId)) {
      updateStreamEventsResumeCursor(token.streamId, events, false);
      noteTakenRows(events, message.request_id);
      applyRequestStreamEvents(
        historyRows(newInAnswer(pending, events, token.streamId), pending.assistantOrigins),
        'request_stream_events.chunk',
        true,
        undefined,
        undefined,
        (next) => applyStreamEventsFinalState(next, token, result),
      );
    }
    refreshPendingRequestTimeout(message.request_id);
    pending.streamEvents = [...(pending.streamEvents || []), ...events];
    decideByPieces(token.streamId, pending);
    return;
  }

  if (message.type === 'request_stream_events.ok' && typeof message.request_id === 'string') {
    const events = Array.isArray(message.events) ? (message.events as PentacleEvent[]) : [];
    const pending = pendingRequests.get(message.request_id);
    if (!pending) return;
    const token = pendingStreamEventsToken(message.request_id, pending);
    const newestRead = !!token && !pending.streamEventsHadResumeCursor;
    if (newestRead && !chatRun(token.streamId).undecided) storeQueuedLiveRows(token.streamId);
    const accumulated = [...(pending.streamEvents || []), ...events];
    const currentTailOptions = token?.window === 'current-tail'
      ? currentTailReducerOptions(pending, token.streamId, 'request_stream_events')
      : undefined;
    const tailSelection = currentTailOptions && token
      ? selectCurrentTailEvents(state, accumulated, token.streamId, currentTailOptions.ingressSource)
      : undefined;
    const named = pending.streamEventsNamedGenerations;
    if (message.stream_id === token?.streamId) noteNamedGeneration(pending, message);
    // A live row overtook this answer. The rows it lacks still belong in the chat, so it is merged, not refused.
    const tailOvertaken = !!tailSelection?.rejectedStreamIds.length;
    const rehydrateFailed = message.rehydrate_failed === true;
    const supersededName = pending.assistantOrigins && pending.assistantOrigins.epoch !== originEpoch &&
      pending.assistantOrigins.identity === assistantHomeIdentityEpoch && token?.streamId === assistantInventory?.stream_id &&
      accumulated.some(isNamedPublication);
    const refused = !!pending.streamEventsPieceIgnored || (newestRead && (message.history_limited === true ||
      refusedAnswer(pending, accumulated, token.streamId, tailOvertaken)));
    const numbers = accumulated.map((event) => event.daemon_seq);
    const verdict = refused || !newestRead || message.complete === false || rehydrateFailed ? undefined
      // An empty answer from before a cut knows nothing of the rows below it.
      : !numbers.length && pending.streamEventsCuts !== chatRun(token.streamId).cuts
        ? chatRun(token.streamId).undecided ? 'failed' : 'below'
      : judgeNewestAnswer(chatRun(token.streamId), streamEventsResumeBeforeByStream.get(token.streamId), {
        oldest: numbers.length ? Math.min(...numbers) : undefined, newest: numbers.length ? Math.max(...numbers) : undefined,
        count: new Set(numbers).size, limit: pending.streamEventsLimit,
      }, pending.streamEventsNumber);
    const cutWaits = verdict === 'cut' && chatReaders.has(token!.streamId);
    const result = finalizeStreamEventsResponse({
      kind: 'terminal',
      pending: token,
      activeRequest: activeStreamEventsRequest(token),
      currentGeneration: currentSocketGeneration,
      responseStreamId: typeof message.stream_id === 'string' ? message.stream_id : undefined,
      eventStreamIds: accumulated.map((event) => String(event.stream_id || '')),
      complete: message.complete !== false && !refused && verdict !== 'failed',
      rehydrateFailed,
      currentTailAccepted: true,
      eventCount: accumulated.length,
      existingCoverage: streamEventsCoverage(token),
      now: Date.now(),
      freshnessMs: PREFETCH_COVERAGE_FRESH_MS,
    });
    if (!result.matched || !token) {
      pending.streamEventsNamedGenerations = named;
      // A request that lost its window (absent/superseded target, stale socket)
      // can never match; settle it so its timeout cannot close a healthy socket.
      // A mismatched reply for a still-live window keeps waiting for its own.
      if (!streamEventsRequestOwnsWindow(message.request_id, token)) {
        settlePendingRequest(message.request_id);
        pending.resolve([]);
      }
      return;
    }
    // The limit cut the chat while this older page was on its way. It no longer
    // joins the rows held, so it is dropped and Load earlier asks again.
    const detachedOlderPage = !newestRead && typeof token.before === 'number' &&
      (pending.streamEventsCuts !== chatRun(token.streamId).cuts ||
        (streamEventsResumeBeforeByStream.get(token.streamId) ?? token.before) > token.before);
    // A chat that takes a read's pieces as they arrive holds all but the last. Otherwise the whole answer counts at its end.
    const filling = newestRead && chatRun(token.streamId).filledBy === message.request_id;
    const first = newestRead && fillsChat(message.request_id, pending, token.streamId);
    const undecided = newestRead && chatRun(token.streamId).undecided;
    // Not full and above every row held: the service has nothing between the two.
    const heldTo = chatRun(token.streamId).cutAbove ?? chatRun(token.streamId).newest;
    const nothingBetween = undecided && verdict === 'merge' && numbers.length > 0 && heldTo !== undefined && Math.min(...numbers) > heldTo;
    const stores = result.authoritativeAccepted && !detachedOlderPage && verdict !== 'below' && !cutWaits;
    // A notice can arrive between the first named piece and its verdict.
    // Repeat this exact window before moving the cursor or exposing a bare
    // publication. On a second notice, merge the ordinary rows below.
    // The epoch guard on applyAssistantOrigins rejects the stale proof.
    if (stores && supersededName && pending.repeatPairedPage) {
      settlePendingRequest(message.request_id);
      pending.repeatPairedPage().then(pending.resolve, pending.reject);
      return;
    }
    let cursorChanged = false;
    // A detached page moves no cursor and no start mark, limited or not; a limited answer stays a pause.
    if (stores) {
      const limited = !newestRead && olderAnswerLimited(message, accumulated.length, false, pending.olderReadAtLimit);
      if (verdict === 'cut') moveChatPosition(token.streamId, Math.min(...numbers));
      cursorChanged = noteCompletedStreamEventsRequest(token.streamId, accumulated, pending, message.has_more, limited) || verdict === 'cut';
    } else if (!detachedOlderPage && (message.complete === false || message.history_limited === true || rehydrateFailed)
        && olderHistory.get(token.streamId) && answersPresentSession(pending, token.streamId)) {
      // A retry can use the cursor. An incomplete answer gives no current remote proof.
      olderHistory.delete(token.streamId);
      emitStreamEventsCursorChanged(token.streamId, false);
      cursorChanged = true;
    }
    const originComplete = message.thread_origins_incomplete !== true && message.history_limited !== true &&
      Array.isArray(message.events);
    const latestPurpose = pending.streamEventsPurpose === 'mount-fetch' ||
      pending.streamEventsPurpose === 'focused-refetch' || pending.streamEventsPurpose === 'freshness-guard';
    let stateChanged = false;
    if (stores && !newestRead) expandOpenHistory(token.streamId);
    if (stores) {
      const { base, numbers: back } = withSentMessagesAbovePosition(
        verdict === 'cut' ? withoutConfirmedRowsBelow(state, token.streamId, Math.min(...numbers)) : state, token.streamId);
      const incoming = filling && !pending.heldPublicationChunk
        ? newInAnswer(pending, events, token.streamId, base) : onceEach(accumulated);
      const rows = historyRows(incoming, pending.assistantOrigins);
      // An older page, a cut and an answer that a live row overtook add what the chat lacks. Any other answer also renews
      // the rows held, except one that confirmed two messages: the store would show it as a third.
      const adds = !newestRead || verdict === 'cut' || tailOvertaken || (filling && pending.heldPublicationChunk) ||
        (!!pending.assistantOrigins && (!originComplete || pending.assistantOrigins.epoch !== originEpoch ||
          !!pending.assistantOrigins.withdrawn || !!pending.assistantOrigins.denied)) ||
        chatRun(token.streamId).waiting.some((event) => event.daemon_seq > Math.max(...numbers));
      const confirmed = peekEventsForStream(base, token.streamId).flatMap((event) => event.client_origin ? confirmedSeq(event) ?? [] : []);
      const repeats = (seq: number) => back.has(seq) || confirmed.indexOf(seq) !== confirmed.lastIndexOf(seq);
      if (verdict === 'cut') cutChat = token.streamId;
      try {
        stateChanged = applyRequestStreamEvents(
          adds ? rowsBeyondHeld(token.streamId, rows, base) : rows.filter((event) => !repeats(event.daemon_seq)),
          'request_stream_events',
          false,
          // Rows a later answer has labelled are left out here, so the newest one may be missing.
          adds || pending.assistantOrigins?.covered ? undefined : currentTailOptions,
          undefined,
          (next) => {
            let page = applyStreamEventsFinalState(next, token, result);
            // A shared read also answered Home's mount. Keep that result when a later
            // freshness check reuses the tail window, even when no rows rendered.
            // Without a profile only an empty answer needs it: rows show by themselves.
            const mount = (state.homeProfile || !accumulated.length) && token.purpose === 'focused-refetch'
              ? streamEventsInFlight.get(streamEventsInFlightKey(token.streamId, token.purpose))?.homeMount
              : undefined;
            const history = next.eventBucketsByStream?.[token.streamId]?.requestsByWindow?.history;
            if (mount && !history?.token && history === mount.history && result.coverage) {
              page = applyStreamEventsFinalState(page, { ...token, window: 'history', purpose: 'mount-fetch' }, {
                ...result, coverage: { ...result.coverage, window: 'history', purpose: 'mount-fetch' },
              });
            }
            return originComplete ? applyAssistantOrigins(page, pending.assistantOrigins, accumulated) : page;
          },
          base,
        );
      } finally { cutChat = undefined; }
      if (verdict === 'cut') hideSentMessagesBelowPosition();
      noteTakenRows(accumulated, first ? message.request_id : undefined);
      if (undecided) decideChat(token.streamId, nothingBetween ? Math.min(...numbers) : undefined, heldTo);
      const overtaken = pending.assistantOrigins && pending.assistantOrigins.epoch !== originEpoch
        ? accumulated.filter(e => e.stream_id === assistantInventory?.stream_id).map(e => e.daemon_seq) : [];
      if (overtaken.length) refreshAssistantOrigins({ first:Math.min(...overtaken), before:Math.max(...overtaken) + 1 });
    } else {
      if (cutWaits) {
        holdCut(chatRun(token.streamId), Math.min(...numbers), pending.streamEventsNumber);
        noteChatBehind();
      }
      stateChanged = setState(applyStreamEventsFinalState(state, token, result), false);
    }
    if (cursorChanged || stateChanged) emit();
  flushPendingHarnessLiveApplyTiming();
    // An answered newest window as large as the catch-up is that catch-up: it is not read again.
    const coversCatchUp = latestPurpose && !pending.streamEventsHadResumeCursor &&
      (pending.streamEventsLimit ?? 0) >= FOCUSED_STREAM_REFETCH_LIMIT;
    if (
      result.authoritativeAccepted &&
      pending.streamEventsPurpose !== 'freshness-guard' &&
      pending.streamEventsPurpose !== 'older-page' && !coversCatchUp && !streamEventsInFlight.get(
        streamEventsInFlightKey(token.streamId, pending.streamEventsPurpose!))?.background &&
      ((pending.streamEvents?.length || 0) > 0 || pending.streamEventsHadResumeCursor)
    ) {
      scheduleStreamEventsTailCatchUp(token.streamId, pending.streamEventsEntrySource);
    }
    // An answer the chat did not store proves nothing about a sent text: its row can stand in that very answer.
    if (stores && token.window !== 'older-page') failUnknownTexts(historyRead, token.streamId);
    settlePendingRequest(message.request_id);
    pending.resolve(detachedOlderPage ? [] : accumulated.map(withoutThreadOrigin));
    if (newestRead && !result.authoritativeAccepted) noteNewestReadFailed(token.streamId);
    // The cut left nothing to show: the page below is asked at once, one time.
    if (stores && verdict === 'cut' && !holdsConfirmedRow(peekEventsForStream(state, token.streamId)))
      void requestStreamEvents(token.streamId, INITIAL_CHAT_FETCH_LIMIT, { purpose: 'older-page' }).catch(() => undefined);
    if (result.authoritativeAccepted && pending.awaitingAssistantInventory &&
        token.streamId === assistantInventory?.stream_id && accumulated.length) {
      const seqs = accumulated.map(e => e.daemon_seq);
      if (originProofPending === assistantInventory) originWaitingFrom = Math.min(originWaitingFrom ?? Infinity, ...seqs);
      else refreshAssistantOrigins({ first:Math.min(...seqs), before:Math.max(...seqs) + 1 });
    }
    // A labelled newest window proves its own rows: a tail failing after it needs no colour read. This holds
    // with nothing cached too, as on a cold start.
    const newestAnswer = result.authoritativeAccepted && latestPurpose && !pending.streamEventsHadResumeCursor;
    if (newestAnswer && originComplete && pending.assistantOrigins?.epoch === originEpoch &&
        token.streamId === assistantInventory?.stream_id && accumulated.length)
      originProvenFrom = Math.min(originProvenFrom ?? Infinity, ...accumulated.map(e => e.daemon_seq));
    return;
  }

  if (message.type === 'request_stream_events.error' && typeof message.request_id === 'string') {
    const pending = pendingRequests.get(message.request_id);
    if (pending) {
      const token = pendingStreamEventsToken(message.request_id, pending);
      const result = finalizeStreamEventsResponse({
        kind: 'error',
        pending: token,
        activeRequest: activeStreamEventsRequest(token),
        currentGeneration: currentSocketGeneration,
        responseStreamId: typeof message.stream_id === 'string' ? message.stream_id : undefined,
        existingCoverage: streamEventsCoverage(token),
        now: Date.now(),
        freshnessMs: PREFETCH_COVERAGE_FRESH_MS,
      });
      if (!result.matched || !token) {
        if (streamEventsRequestOwnsWindow(message.request_id, token)) return;
      } else {
        const denied = historyAccessDenied(message.error_code);
        if (denied) announceHistoryDenial(token.streamId);
        if (pending.assistantOrigins?.identity === assistantHomeIdentityEpoch && denied) invalidateAssistantThreadOrigins();
        setState(applyStreamEventsFinalState(state, token, result));
      }
      settlePendingRequest(message.request_id);
      pending.reject(new Error(String(message.error || 'request_stream_events failed')));
      if (result.matched && token && !pending.streamEventsHadResumeCursor) noteNewestReadFailed(token.streamId);
    }
    return;
  }
}

function connect() {
  // Screenshot harness: never open a socket. The seeded fixture state stands
  // in for a live stream so screens render fully offline.
  if (process.env.EXPO_PUBLIC_SCREENSHOT_HARNESS === '1' && harnessOffline) return;
  if (subscribers === 0) return;
  if (
    process.env.EXPO_PUBLIC_HARNESS === '1'
    && harnessRuntime.isArmed()
    && !harnessRuntime.isHarnessTokenReady()
  ) {
    if (!harnessTokenReadyConnectPending) {
      harnessTokenReadyConnectPending = true;
      void harnessRuntime.whenHarnessTokenReady().then((ready) => {
        harnessTokenReadyConnectPending = false;
        if (ready && subscribers > 0) connect();
      });
    }
    return;
  }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const harnessAuthDisabled = process.env.EXPO_PUBLIC_HARNESS === '1'
    && harnessRuntime.isArmed()
    && harnessRuntime.hasAction('disable_pentacle_auth');
  if (!authToken && !harnessAuthDisabled && process.env.NODE_ENV !== 'test') {
    updateState({ connected: false, connecting: false, lastError: 'operator_enrollment_required' });
    return;
  }

  clearTimers();
  resetConsentConnection();
  resetHostedDashboardPolicy();
  updateState({ connecting: true });
  const urls = connectionUrls();
  const targetUrl = urls[Math.min(reconnectAttempt, urls.length - 1)] || getDefaultPentacleWsUrl();
  const targetHost = urlHost(targetUrl);
  let v2Credential: OperatorAuthV2Credential | null = null;
  if (authToken?.startsWith(OPERATOR_AUTH_V2_PREFIX)) {
    try {
      v2Credential = parseOperatorAuthV2Envelope(authToken);
    } catch {
      updateState({ connected: false, connecting: false, lastError: 'operator_auth_v2_invalid' });
      return;
    }
  }

  try {
    ws = new WebSocket(targetUrl);
  } catch (error) {
    updateState({
      connected: false,
      connecting: false,
      lastError: error instanceof Error ? `${error.message} (${targetUrl})` : connectionErrorMessage(targetUrl),
    });
    scheduleReconnect();
    return;
  }
  const socket = ws;
  const myGen = ++currentSocketGeneration;
  // What was saved is shown while there is no connection, too.
  void restoreOutboxOnConnection().catch(() => undefined);
  socketOpenedAt = null;
  let connectionReady = false;
  const teardownPreOpenSocket = (reason: string) => {
    if (!socketGenerationMatches(myGen) || socket !== ws) return;
    if (connectionReady || socket.readyState === WebSocket.OPEN) return;
    forceCloseSocketForLiveness(myGen, socket, reason);
  };
  pendingCloseInventoryGeneration = null;
  // Absence observed on the previous connection says nothing about this one's inventories, and
  // time spent disconnected must not count toward the grace.
  pendingCloseAbsentSince.clear();
  let operatorWelcomeTimer: ReturnType<typeof setTimeout> | null = null;
  let operatorAuthFailure: string | null = null;

  preOpenConnectTimer = setTimeout(() => {
    teardownPreOpenSocket('preopen_connect_timeout');
  }, PRE_OPEN_CONNECT_TIMEOUT_MS);

  const completeOpen = (authentication: { token?: string; auth_v2?: Record<string, string> }) => {
    if (connectionReady || !socketGenerationMatches(myGen) || socket !== ws) return;
    connectionReady = true;
    if (operatorWelcomeTimer) {
      clearTimeout(operatorWelcomeTimer);
      operatorWelcomeTimer = null;
    }
    if (reconnectAttempt > 0) {
      logTelemetry(TELEMETRY_EVENTS.CHAT_WS_RECONNECT_SUCCEEDED, {
        url_host: targetHost,
        attempt: reconnectAttempt,
      });
    }
    // Until the service accepts the phone, a refusal keeps its growing pause and its reason.
    const refused = serviceHold === 'refused';
    if (!refused) reconnectAttempt = 0;
    lastFrameReceivedAt = monotonicNowMs();
    awaitingPongSince = null;
    clearDisconnectBannerTimer();
    const connectedAt = Date.now();
    let reconnectState = state;
    if (pendingReconnectSurvivorGeneration !== null) {
      reconnectState = onReconnect(reconnectState, pendingReconnectSurvivorGeneration, connectedAt, myGen);
      pendingReconnectSurvivorGeneration = null;
    }
    reconnectState = rearmOfflineQueuedSends(reconnectState, myGen, connectedAt);
    if (reconnectState !== state) setState(reconnectState);
    helloNotificationVersion = notificationMutationVersion;
    socket.send(JSON.stringify({
      type: 'hello',
      client: 'pentacle-mobile',
      ...authentication,
      capabilities: {
        assistant_composite_v1: true,
        assistant_input_results_v1: true,
        work_lanes_v1: true,
        work_lane_updates_v1: true,
        consent_enrollment_offer_v1: true,
        consent_open_v1: true,
        status_log_v1: true,
        // The app bounds its own history reads, so the service need not.
        history_self_bound_v1: true,
      },
      // Narrowed fleet scope: the app renders only default-visible sessions and
      // filters hidden/nested/subagent seats client-side, so include_subagents:false
      // lets the daemon drop those seats' inventory/working.state/chat.event/
      // completion.report frames at the source (the dominant inbound volume on a
      // busy evening; see public behavior contract).
      // Hidden seats' open prompt-ask cards still surface — they ride the global
      // notifications slice, which is not visibility-scoped, and are re-projected in
      // selectVisibleChatList / selectQuestionItems.
      subscribe: {
        events_mode: process.env.EXPO_PUBLIC_HARNESS === '1'
          && harnessRuntime.isArmed()
          && harnessRuntime.hasAction('all_chats_regression')
          ? 'full'
          : 'summary',
        // Default production/harness subscriptions keep the narrowed
        // include_subagents:false (4b08594a); the all_chats_regression stress
        // harness opts back into subagents so its full-events corpus is not
        // source-filtered.
        include_subagents: process.env.EXPO_PUBLIC_HARNESS === '1'
          && harnessRuntime.isArmed()
          && harnessRuntime.hasAction('all_chats_regression'),
      },
    }));
    socket.send(JSON.stringify({
      type: 'specs.capabilities',
      request_id: requestId('specs-capabilities'),
    }));
    updateState({ connected: true, connecting: false, lastError: refused ? state.lastError : undefined });
    if (socketGenerationMatches(myGen) && socket === ws) socketPhoneCredentialId = v2Credential?.credentialId ?? null;
    void ensurePendingSessionClosesHydrated();
    // §A: expire stale (>30 min) resolve survivors as visibly recoverable first, then
    // re-arm and replay the rest on this generation.
    const expiredResolves = expireNotificationResolveSurvivors(pendingNotificationResolves, connectedAt);
    if (expiredResolves.removed.length) {
      pendingNotificationResolves = expiredResolves.next;
      for (const removed of expiredResolves.removed) {
        surfaceNotificationResolveError(removed.notification_id, 'Answer expired before it could be delivered. Try again.');
      }
    }
    pendingNotificationResolves = rearmNotificationResolveSurvivors(pendingNotificationResolves, myGen, connectedAt);
    dispatchOfflineQueuedNotificationResolves(myGen);
    void restoreOutboxOnConnection().catch(() => undefined);
    reconcilePendingSendReceipts();
    focusedTailReadyGeneration = currentSocketGeneration;
    void refetchFocusedStreamTail();
    refreshHeartbeatTimer();
  };

  const failOperatorAuthV2 = (reason: string) => {
    if (operatorAuthFailure || connectionReady || !socketGenerationMatches(myGen) || socket !== ws) return;
    operatorAuthFailure = reason;
    if (operatorWelcomeTimer) {
      clearTimeout(operatorWelcomeTimer);
      operatorWelcomeTimer = null;
    }
    livenessCloseGeneration = myGen;
    livenessCloseErrorMessage = reason;
    invalidateAssistantThreadOrigins();
    updateState({ connected: false, connecting: false, lastError: reason });
    socket.close(4001, reason);
  };

  ws.onopen = async () => {
    if (!socketGenerationMatches(myGen) || socket !== ws) return;
    socketOpenedAt = monotonicNowMs();
    if (preOpenConnectTimer) {
      clearTimeout(preOpenConnectTimer);
      preOpenConnectTimer = null;
    }
    const openedAttempt = reconnectAttempt;
    logTelemetry(TELEMETRY_EVENTS.CHAT_WS_OPEN, {
      url_host: targetHost,
      attempt: openedAttempt,
      subscriber_count: subscribers,
    });
    // Harness force-reconnect: gates on compile flag + arming + action token.
    // onopen fires outside the React lifecycle, so use waitArmed to bound the
    // cold-launch URL Promise race per harness_runtime_alignment_2026_05_09.
    if (process.env.EXPO_PUBLIC_HARNESS === '1') {
      const armed = await harnessRuntime.waitArmed(500);
      if (!socketGenerationMatches(myGen) || socket !== ws) return;
      if (armed && harnessRuntime.hasAction('force_ws_reconnect')) {
        logTelemetry(TELEMETRY_EVENTS.HARNESS_FORCE_WS_RECONNECT_SCHEDULED, {
          url_host: targetHost,
          attempt: openedAttempt,
          trigger: 'force_ws_reconnect',
          delay_ms: 250,
        });
        if (!harnessForcedReconnectIssued) {
          harnessForcedReconnectIssued = true;
          setTimeout(() => {
            if (!socketGenerationMatches(myGen) || socket !== ws) return;
            socket.close(4000, 'harness_forced');
          }, 250);
        }
      }
    }
    if (v2Credential) {
      if (!connectionReady) {
        operatorWelcomeTimer = setTimeout(() => {
          // No greeting is a slow service, not a sign-in problem. Nothing was sent.
          forceCloseSocketForLiveness(myGen, socket, 'welcome_timeout', 'Pentacle service did not answer');
        }, OPERATOR_AUTH_V2_WELCOME_TIMEOUT_MS);
      }
      return;
    }
    completeOpen({ token: authToken || undefined });
  };

  ws.onmessage = (event) => {
    const generationMatch = socketGenerationMatches(myGen);
    const activeSocket = socket === ws;
    const diagnostic = process.env.EXPO_PUBLIC_HARNESS === '1' && harnessRuntime.isArmed();
    if ((!generationMatch || !activeSocket) && !diagnostic) return;
    const receivedAt = Date.now();
    const displayReceivedAt = displayNow();
    const rawFrame = String(event.data || '');
    const parsed = parseInboundFrame(rawFrame);
    if (parsed.ok && isSecretViewFrame(parsed.message)) {
      if (generationMatch && activeSocket && connectionReady &&
          !(harnessSilentHalfOpenActive && harnessSilentHalfOpenGeneration === myGen)) {
        recordInboundFrame();
        settleSecretViewReply(parsed.message, socket, receivedAt, displayReceivedAt);
      }
      return;
    }
    const boundaryBase = diagnostic
      ? {
          byte_length: utf8ByteLength(rawFrame),
          data_category: websocketDataCategory(event.data),
          callback_generation: myGen,
          current_generation: currentSocketGeneration,
          generation_match: generationMatch,
          active_socket: activeSocket,
        }
      : null;
    if (boundaryBase) emitHarnessWsOnMessageBoundary({ stage: 'entry', ...boundaryBase });
    if (!generationMatch) {
      if (boundaryBase) emitHarnessWsOnMessageBoundary({ stage: 'early-return', reason: 'generation-mismatch', ...boundaryBase });
      return;
    }
    if (!activeSocket) {
      if (boundaryBase) emitHarnessWsOnMessageBoundary({ stage: 'early-return', reason: 'inactive-socket', ...boundaryBase });
      return;
    }
    if (harnessSilentHalfOpenActive && harnessSilentHalfOpenGeneration === myGen) {
      if (boundaryBase) emitHarnessWsOnMessageBoundary({ stage: 'early-return', reason: 'silent-half-open', ...boundaryBase });
      harnessSilentHalfOpenDropCount += 1;
      logTelemetry(TELEMETRY_EVENTS.HARNESS_SILENT_HALF_OPEN_DROPPED, {
        generation: myGen,
        dropped_count: harnessSilentHalfOpenDropCount,
        byte_length: rawFrame.length,
      });
      return;
    }
    emitHarnessNewSessionWsCallback(rawFrame);
    emitHarnessSessionRemovalWsCallback(rawFrame);
    recordInboundFrame();
    if (v2Credential && !connectionReady) {
      try {
        if (!parsed.ok) throw parsed.error;
        const message = parsed.message as Record<string, unknown>;
        if (boundaryBase) emitHarnessWsOnMessageBoundary({
          stage: 'json-parse',
          parse_category: 'success',
          frame_type: safeInboundFrameType(message),
          current_generation: currentSocketGeneration,
        });
        if (message.type !== 'welcome') {
          if (boundaryBase) emitHarnessWsOnMessageBoundary({
            stage: 'early-return',
            reason: 'operator-auth-unexpected-frame',
            ...boundaryBase,
          });
          throw new Error('operator_auth_v2_required');
        }
        const range = classifyWelcomeRange(message);
        if (range === 'invalid') throw new Error('operator_auth_v2_required');
        if (range !== 'compatible') {
          failOperatorAuthV2(range);
          return;
        }
        completeOpen({ auth_v2: createOperatorAuthV2Hello(v2Credential, message) });
        if (boundaryBase) emitHarnessWsOnMessageBoundary({
          stage: 'early-return',
          reason: 'operator-auth-handshake-consumed',
          ...boundaryBase,
        });
      } catch (error) {
        if (error instanceof SyntaxError) {
          if (boundaryBase) emitHarnessWsOnMessageBoundary({
            stage: 'json-parse',
            parse_category: 'syntax-error',
            frame_type: null,
            current_generation: currentSocketGeneration,
          });
          if (boundaryBase) emitHarnessWsOnMessageBoundary({
            stage: 'early-return',
            reason: 'operator-auth-parse-error',
            ...boundaryBase,
          });
        } else if (String(error instanceof Error ? error.message : error) !== 'operator_auth_v2_required') {
          if (boundaryBase) emitHarnessWsOnMessageBoundary({
            stage: 'early-return',
            reason: 'operator-auth-handshake-error',
            ...boundaryBase,
          });
        }
        failOperatorAuthV2(error instanceof Error ? error.message : 'operator_auth_v2_required');
      }
      return;
    }
    handleMessage(rawFrame, parsed);
  };

  ws.onerror = () => {
    if (!socketGenerationMatches(myGen) || socket !== ws) return;
    if (operatorAuthFailure) return;
    if (!connectionReady && socket.readyState !== WebSocket.OPEN) {
      updateState({
        connected: false,
        connecting: false,
        lastError: connectionErrorMessage(targetUrl),
      });
      teardownPreOpenSocket('preopen_socket_error');
      return;
    }
    holdAssistantOriginsForSocketClose();
    updateState({
      connected: false,
      connecting: false,
      lastError: connectionErrorMessage(targetUrl),
    });
  };

  ws.onclose = (event) => {
    if (!socketGenerationMatches(myGen) || socket !== ws) return;
    if (event?.code === 1008 && event.reason === 'operator_credential_revoked') {
      flushLiveStreamEventBatch();
      refuseAccess(myGen, socket, event.reason, event);
      return;
    }
    setOperatorDocumentsOffered(false);
    offerVideos(false);
    if (operatorWelcomeTimer) {
      clearTimeout(operatorWelcomeTimer);
      operatorWelcomeTimer = null;
    }
    if (event?.code === 1012 || event?.reason === 'service_restart') {
      const next = markDaemonRestartSurvivorsIndeterminate(state, myGen, queuedOptimisticDispatchRequests);
      if (next !== state) setState(next);
      // §A: a daemon restart is not replay-safe — drop this generation's resolve
      // survivors out of replay eligibility and surface each as visibly recoverable.
      const restart = markDaemonRestartNotificationResolvesIndeterminate(pendingNotificationResolves, myGen);
      if (restart.removed.length) {
        pendingNotificationResolves = restart.next;
        for (const removed of restart.removed) {
          surfaceNotificationResolveError(removed.notification_id, 'Action interrupted by a service restart. Try again.');
        }
      }
    }
    pendingReconnectSurvivorGeneration ??= myGen;
    failAmbiguousOptimisticSends(myGen, 'delivery_unconfirmed_after_disconnect');
    flushLiveStreamEventBatch();
    invalidateCurrentSocketGeneration(true);
    ws = null;
    clearTimers();
    resumePendingAfterClose = true;
    logTelemetry(TELEMETRY_EVENTS.CHAT_WS_CLOSE, {
      reason: String(event?.reason || ''),
      code: Number(event?.code || 0),
      was_clean: Boolean(event?.wasClean),
      subscriber_count: subscribers,
	    });
	    if (operatorAuthFailure === 'app_too_old' || operatorAuthFailure === 'daemon_too_old') {
	      failPendingRequests(new Error(operatorAuthFailure));
	      serviceHold = undefined;
	      updateState({ connected: false, connecting: false, lastError: operatorAuthFailure });
	      return;
	    }
	    updateState({ connected: false, connecting: true });
	    const pendingErrorMessage = livenessCloseGeneration === myGen
	      ? livenessCloseErrorMessage
	      : 'Pentacle stream disconnected';
	    livenessCloseGeneration = null;
	    livenessCloseErrorMessage = 'Pentacle stream disconnected';
	    failPendingRequests(new Error(pendingErrorMessage));
	    scheduleDisconnectBanner(myGen, pendingErrorMessage);
	    scheduleReconnect();
	  };
}

function ensureSubscribed() {
  subscribers += 1;
  armKeptWorkingTimer();
  armWaitingTextTimer();
  if (!deferredConnectTimer) {
    const timerGen = currentSocketGeneration;
    deferredConnectTimer = setTimeout(() => {
      if (process.env.EXPO_PUBLIC_HARNESS === '1' && harnessRuntime.isArmed()) {
        deferredConnectTimer = null;
        connect();
        return;
      }
      if (!socketGenerationMatches(timerGen)) return;
      deferredConnectTimer = null;
      connect();
    }, 0);
  }
}

function releaseSubscription() {
  subscribers = Math.max(0, subscribers - 1);
  if (subscribers > 0) return;
  armKeptWorkingTimer();
  armWaitingTextTimer();
  pendingReconnectSurvivorGeneration ??= currentSocketGeneration;
  failAmbiguousOptimisticSends(currentSocketGeneration, 'delivery_unconfirmed_after_disconnect');
  invalidateCurrentSocketGeneration();
  clearTimers();
  clearDisconnectBannerTimer();
  failPendingRequests(new Error('Pentacle stream disconnected'));
  if (ws) {
    ws.close();
    ws = null;
  }
  snapshotWaits.forEach(end => end());
}

function voiceScopeHashForOutbox(scope: { serverIdentity: string; credentialId: string }) {
  return voiceJsonHash([scope.serverIdentity, scope.credentialId]);
}
const registeredSends = new Map<string, { binding: ChatRegistration; scope: number; draftRevision?: string; replacesTextId?: string; current?: () => boolean }>();
// Keep the revision with this registration across checks and retries.
export function onRegisteredAdmission(id: string, stored: () => void, submitted?: string, inBox?: () => boolean, current?: () => boolean) {
  const bound = registeredSends.get(id);
  if (!bound) throw registrationFailure();
  bound.current = current;
  bound.draftRevision = submitted ?? (state.optimisticSends?.[id]?.text
    ? outboxStore.draftRevision(registeredDraftKey(bound.binding)) : undefined);
  onComposerSaved(id, stored, inBox);
}
// A composer lets go of its draft when the outbox owns the row, before the socket receipt.
const unsavedComposers = new Map<string, {saved: () => void; inBox: () => boolean}>();
export function onComposerSaved(id: string, saved: () => void, inBox = () => true) {
  unsavedComposers.set(id, {saved, inBox});
}
function composerSaved(id: string) {
  const pending = unsavedComposers.get(id);
  unsavedComposers.delete(id);
  pending?.saved();
}
/** After an edit, the unsaved text stays on its failed row for Retry. */
export function dropUnsavedComposer(id: string): boolean {
  const pending = unsavedComposers.get(id);
  if (!pending) return false;
  unsavedComposers.delete(id);
  if (!pending.inBox()) return false;
  documentAdmissions.delete(id);
  registeredSends.delete(id);
  // The box still has the words. Without this the store would drop them with the row.
  textSubmissions.delete(id);
  uploadRetryByOptimisticId.delete(id);
  queuedOptimisticDispatchRequests.delete(id);
  const row = state.optimisticSends?.[id];
  discardOptimisticQuestionAnswer(id);
  if (row) restoreSummaryAfterDiscard(row.stream_id, row.text);
  return true;
}
const textSubmissions = new Map<string, string>();
/** An ordinary text row, a photo reply or a message with a document carries the composer revision captured at the tap. */
export function onTextAdmission(id: string, submitted: string) {
  if (state.optimisticSends?.[id]) textSubmissions.set(id, submitted);
}
export function chatRegistrationError(code: string) {
  if (code === 'chat_agent_changed') return 'The thread’s agent changed.';
  if (code === 'chat_agent_unknown') return 'Couldn’t verify the thread’s agent.';
}
function registrationFailure(code: 'chat_agent_unknown' | 'chat_agent_changed' = 'chat_agent_unknown') {
  return Object.assign(new Error(chatRegistrationError(code)), { code });
}
/** The service checks the thread's agent once more. Its refusal reads like the phone's own. */
function agentChangedRefusal(code: unknown, registered: unknown) {
  return registered && code === 'thread_chat_stale' ? registrationFailure('chat_agent_changed') : undefined;
}

// onShow receives the record read for the check, before it is judged; a failed read passes nothing.
export async function verifyChatRegistration({ threadId, streamId, generation }: ChatRegistration, access = threadAccess(threadId),
  onShow?: (show: ThreadShow) => void) {
  if (!access.current()) throw registrationFailure();
  const show = decodeThreadShow(await readThreadLedger(threadShowRequest(threadId), requestId('thread')).catch(() => null), threadId);
  if (!access.current() || !show) throw registrationFailure();
  onShow?.(show);
  const session = state.sessions.find(s => s.stream_id === streamId);
  if (show.state !== 'open' || show.merged_into !== null || show.canonical_thread_id !== threadId
    || !show.lead_qualifies || ![show.chat, show.lead].every(value => {
      const lead = value as Partial<ThreadLead> | null;
      return lead?.stream_id === streamId && lead.generation === generation;
    }) || session?.session_generation !== generation || ('status' in session && session.status === 'closed'))
    throw registrationFailure('chat_agent_changed');
  if (session.bootstrap_state !== 'ready') throw registrationFailure();
}

type CommandOptions = {
  threadAccess?: ThreadAccess;
  requestId?: string;
  onDispatched?: (requestId: string, generation: number) => void;
  onSocketSent?: (requestId: string, generation: number) => void;
  optimisticId?: string;
  retryOnOptimisticIdConflict?: boolean;
  retryTelemetry?: RetryTelemetryContext;
  blobMaxBytes?: number;
  timeoutMs?: number;
  voiceUploadId?: string;
  registration?: ChatRegistration;
};
// How often a message was written without an answer yet. One read from disk may have been written before: nobody knows.
const unansweredWrites = new Map<string, number>();
const certainlyUnsent = (id: string) => unansweredWrites.get(id) === 0;
/** A refusal answers one write. Only a receipt that nothing landed answers for all of them. */
function noteRefusal(id: string | undefined, message: Record<string, unknown>, code: string) {
  const writes = id && unansweredWrites.get(id);
  if (!id || !writes) return;
  if (message.delivery === 'not_landed') unansweredWrites.set(id, 0);
  else if (code === 'thread_chat_stale' || message.phase === 'not_started') unansweredWrites.set(id, writes - 1);
}
function withFailure(e: OutboxEntry, error: string, id: string): OutboxEntry {
  if (e.kind !== 'text' && e.kind !== 'photo') return { ...e, error };
  const refusal = e.kind === 'text' && refusedSendRequests.get(String(e.frame.request_id));
  return { ...e, error, unsent: certainlyUnsent(id) || undefined, ...(refusal && { refusal }) };
}
const returningSends = new Set<string>();
// In the box again, by the account's scope. Their records go once the draft can be saved.
const handedBack = new Map<string, number>();
// An unresolved text stays with its thread. A handoff never dispatches it.
// Only a tap on a known refusal creates a new message at the current destination.
export type RetryInRecord = (threadId: string, text: string, replacesTextId: string, saved: () => void) => Promise<unknown>;
export async function recoverThreadText(entry: OutboxText, threadId: string, destination: ChatRegistration | RetryInRecord) {
  const {id, registration, frame} = entry;
  if (registration?.threadId !== threadId || !outboxStore.snapshot().entries.includes(entry) || returningSends.has(id)) return;
  if (!voiceTransportSnapshot().ready) throw new Error(NOT_CONNECTED);
  if (!entry.unsent) {
    enqueueReceiptLookup({toStreamId:entry.streamId, requestId:String(frame.request_id), handoff:true});
    return;
  }
  const row = state.optimisticSends?.[id];
  if (row && (row.status !== 'failed' || row.request_id !== frame.request_id || refusalFor(row)?.landed)
    || entry.refusal?.landed || outboxTextWork.has(`${voiceScopeGeneration}:${frame.request_id}`)) return;
  const text = String(frame.text ?? '').trim();
  if (!text) return;
  returningSends.add(id);
  const saved = () => {
    if (outboxStore.scopeHash() !== entry.scopeHash) return;
    void outboxStore.remove(id).catch(() => undefined);
    void discardFailedOptimisticSend(id);
  };
  try {
    if (typeof destination === 'function') {
      await destination(threadId, text, id, saved);
    } else if (destination.threadId === threadId && state.sessions.some(s =>
      s.stream_id === destination.streamId && s.session_generation === destination.generation)) {
      const streamId = destination.streamId;
      const optimisticId = enqueueTurn(streamId, text, undefined, undefined, {registration:destination});
      if (!optimisticId) return;
      registeredSends.get(optimisticId)!.replacesTextId = id;
      onComposerSaved(optimisticId, saved);
      try { await sendPentacleMessage({streamId, text, optimisticId}); }
      catch (error) {
        // A refused first save leaves the original as the only Retry control.
        dropUnsavedComposer(optimisticId);
        throw error;
      }
    }
  } finally { returningSends.delete(id); }
}
// Only known-unsent photos and their captions return on a change of agent.
export function returnUnsentMessages(threadId: string, openChat: string | undefined,
  toDraft: (words: string, images: ProcessedAsset[]) => Promise<unknown>): () => void {
  let ended = false;
  const waiting = () => outboxStore.snapshot().entries.filter((e): e is OutboxPhoto => {
    if (e.kind !== 'photo' || e.registration?.threadId !== threadId || e.registration.streamId === openChat) return false;
    const id = String(e.frame.optimistic_id), row = state.optimisticSends?.[id];
    return (e.unsent || certainlyUnsent(id)) && (row ? row.status === 'failed' : chatMissing(e.streamId))
      && !returningSends.has(id) && !photoRetries.has(id) && !outboxPhotoSaves.has(id);
  });
  const giveBack = async (e: OutboxPhoto) => {
    const id = String(e.frame.optimistic_id), scope = outboxStore.scopeHash();
    returningSends.add(id);
    try {
      if (handedBack.get(id) !== voiceScopeGeneration) {
        const images = await outboxStore.copyImages(e);
        if (scope !== outboxStore.scopeHash() || !outboxStore.get(e.id)) return;
        await toDraft(String(e.frame.text ?? e.frame.message ?? ''), images);
        handedBack.set(id, voiceScopeGeneration);
      }
      // The words are saved before their record goes, and the record before its row.
      await outboxStore.saveDrafts();
      if (scope !== outboxStore.scopeHash()) return;
      await discardFailedOptimisticSend(id);
      await outboxStore.remove(e.id);
      handedBack.delete(id);
    } finally { returningSends.delete(id); }
  };
  const look = () => { if (!ended) for (const e of waiting()) void giveBack(e).catch(() => undefined); };
  const offStore = outboxStore.subscribe(look);
  listeners.add(look);
  look();
  return () => { ended = true; offStore(); listeners.delete(look); };
}
// The account whose saved texts have been read. Before that a new text would overtake them.
let savedTextsReadFor = -1;
function sendCommand<T>(
  payload: Record<string, unknown>,
  requestPrefix: string,
  options: CommandOptions = {},
): Promise<T> {
  if (requestPrefix !== 'send' || String(options.requestId ?? '').startsWith('voice-send-'))
    return sendCommandOnSocket<T>(payload, requestPrefix, options);
  const row = options.optimisticId ? state.optimisticSends?.[options.optimisticId] : undefined;
  if (row?.request_id.startsWith('photo-')) return Promise.resolve(true as T);
  const bound = options.optimisticId ? registeredSends.get(options.optimisticId) : undefined;
  const draftRevision = bound ? bound.draftRevision : options.optimisticId ? textSubmissions.get(options.optimisticId) : undefined;
  if (bound && bound.scope !== voiceScopeGeneration) return Promise.reject(registrationFailure());
  const registration = bound ? bound.binding : undefined;
  const access = registration && threadAccess(registration.threadId);
  const scope = currentOutboxScope();
  if (!scope && row && unsavedComposers.has(row.optimistic_id)) return Promise.reject(voiceError('auth_needed'));
  if (!scope) return sendCommandOnSocket<T>(payload, requestPrefix, { ...options, registration, threadAccess: access });
  // An explicit Home reply must be offered on this connection at the tap.
  const offlineReply = row && isHomeReply(row) && unsavedComposers.has(row.optimistic_id) && homeReplyGate() !== 'open';
  const scopeGeneration = voiceScopeGeneration;
  const request_id = options.requestId ?? requestId(requestPrefix);
  const originGeneration = registration?.generation ?? row?.origin_generation ??
    state.sessions.find((s) => s.stream_id === row?.stream_id)?.session_generation;
  const key = `${scopeGeneration}:${request_id}`;
  const inFlight = outboxTextWork.get(key);
  if (inFlight) return inFlight as Promise<T>;
  const streamId = row?.stream_id ?? String(payload.stream_id ?? `${payload.host}:${payload.session_name}`);
  const line = `${scopeGeneration}:${streamId}`;
  // A text whose agent is checked again still has the turn of its tap.
  let turn = keptTurns.get(request_id) ?? (savedTextsReadFor === scopeGeneration || !outboxRestore ? takeSendTurn(line) : undefined);
  const checkAccount = () => {
    if (scopeGeneration !== voiceScopeGeneration || outboxStore.scopeHash() !== voiceScopeHashForOutbox(scope))
      throw voiceError('auth_needed');
  };
  const work = (async () => {
    await outboxStore.setScope(scope);
    if (options.optimisticId && !unansweredWrites.has(options.optimisticId)) unansweredWrites.set(options.optimisticId, 0);
    if (!turn) {
      await outboxRestore?.catch(() => undefined);
      turn = takeSendTurn(line);
    }
    // The account can change while the scope loads. Never store these words under another one.
    const outboxScope = voiceScopeHashForOutbox(scope);
    if (scopeGeneration !== voiceScopeGeneration || outboxStore.scopeHash() !== outboxScope)
      throw registration ? registrationFailure() : voiceError('auth_needed');
    await outboxStore.put({
      kind: 'text',
      id: options.optimisticId ?? request_id,
      createdAt: row?.created_at ?? Date.now(),
      streamId, originGeneration, registration, draftRevision, replacesTextId:bound?.replacesTextId,
      // The write may reach the service before the process can record its reply.
      ...((draftRevision || bound?.replacesTextId) && serviceAccepted() && {checkReceipt:true as const}),
      // Never written yet. After a restart it goes out by itself too, and only after the check of the thread's agent.
      // A reply from another chat was addressed by hand. It waits for Retry instead.
      ...(registration && certainlyUnsent(options.optimisticId!) && {unsent: true as const,
        ...(bound?.current && {error: chatRegistrationError('chat_agent_unknown')})}),
      ...(offlineReply && {error: HOME_REPLY_REFUSED, unsent:true as const}),
      frame: { ...payload, request_id },
    }, outboxScope).catch((error) => {
      // Delivered or sent anew in the meantime: the write below ends without an error.
      if (row && supersededSend(row.optimistic_id, request_id)) return;
      // An unchanged unsaved draft is still editable. Only a row that owns the words needs Retry.
      if (row && !unsavedComposers.get(row.optimistic_id)?.inBox()) {
        queuedOptimisticDispatchRequests.delete(row.optimistic_id);
        markOptimisticFailed(row.optimistic_id, NOT_SAVED);
      }
      if (row && draftRevision && !state.optimisticSends?.[row.optimistic_id]) outboxStore.settleSubmitted(draftRevision);
      throw error;
    });
    checkAccount();
    if (options.optimisticId && !bound?.current) composerSaved(options.optimisticId);
    if (offlineReply && row) {
      queuedOptimisticDispatchRequests.delete(row.optimistic_id);
      markOptimisticFailed(row.optimistic_id, HOME_REPLY_REFUSED);
      return false as T;
    }
    if (turn.before) {
      // Saved, so its box is free. Everything the write depends on is checked after the wait.
      await turn.before;
      checkAccount();
    }
    return sendCommandOnSocket<T>(payload, requestPrefix, { ...options, requestId: request_id, registration, threadAccess: access,
      onSocketSent: (...sent) => { turn?.over(); options.onSocketSent?.(...sent); } });
  })().finally(() => {
    if (turn && checkedAgain.delete(request_id)) keepTurn(request_id, turn);
    else {
      keptTurns.delete(request_id);
      turn?.over();
    }
    outboxTextWork.delete(key);
  });
  outboxTextWork.set(key, work);
  return work;
}
// Sends that wait for a snapshot. The last screen that lets go ends them, the listeners do not hear of it.
const snapshotWaits = new Set<() => void>();
function sendCommandOnSocket<T>(
  payload: Record<string, unknown>,
  requestPrefix: string,
  options: CommandOptions = {},
): Promise<T> {
  // Return the socket promise directly so an acknowledgment retires its
  // reconnect survivor before a subsequent disconnect can re-arm it.
  const write = (frame = payload) => writeSocketCommand<T>(frame, requestPrefix, options);
  return options.registration ? sendRegistered(options.registration) : write();

  async function sendRegistered(registration: ChatRegistration) {
    // Re-read after staging and persistence, then write without another await.
    const { optimisticId } = options;
    if (!optimisticId) throw registrationFailure();
    const unwritten = withheldText(requestPrefix, options);
    if (unwritten !== undefined) return unwritten as T;
    const scope = voiceScopeGeneration, socket = ws;
    // The session list can come before the snapshot. A text stays queued until then, a photo or a recording waits here,
    // no longer than for an answer: the next recording waits behind it.
    if (voiceTransportSnapshot().ready && !serviceAccepted() && /^(voice-send|photo)-/.test(options.requestId ?? '')) {
      await new Promise<void>(resolve => {
        const end = () => { clearTimeout(limit); listeners.delete(observe); snapshotWaits.delete(end); resolve(); };
        const observe = () => { if (socket !== ws || serviceAccepted()) end(); };
        const limit = setTimeout(end, RPC_TIMEOUT_MS);
        listeners.add(observe);
        snapshotWaits.add(end);
      });
      if (socket !== ws || !serviceAccepted()) throw new Error(NOT_CONNECTED);
    }
    const access = options.threadAccess ?? threadAccess(registration.threadId);
    const text = !/^(voice-send|photo)-/.test(options.requestId ?? '');
    try {
      if (text) {
        const checked = await orderedDestination(registeredDraftKey(registration), () => verifyChatRegistration(registration, access));
        const bound = registeredSends.get(optimisticId);
        if (!checked || bound?.current && !bound.current()) throw registrationFailure();
        const saved = outboxStore.get(optimisticId);
        if (scope === voiceScopeGeneration && saved?.kind === 'text' && saved.unsent && saved.frame.request_id === options.requestId)
          await outboxStore.update(optimisticId, entry =>
            entry.kind === 'text' && entry.frame.request_id === options.requestId ? {...entry, error:undefined, unsent:undefined} : entry);
        if (bound?.current && !bound.current()) throw registrationFailure();
      } else await verifyChatRegistration(registration, access);
      const current = state.optimisticSends?.[optimisticId];
      const target = state.sessions.find(s => s.stream_id === registration.streamId);
      if (!access.current() || socket !== ws || scope !== voiceScopeGeneration || !voiceTransportSnapshot().ready
        || !current || current.request_id !== options.requestId || current.stream_id !== registration.streamId
        || !['queued', 'dispatched'].includes(current.status)) throw registrationFailure();
      if (!target || target.session_generation !== registration.generation || payload.host !== target.host
        || payload.session_name !== target.session_name || payload.optimistic_id !== optimisticId)
        throw registrationFailure('chat_agent_changed');
    } catch (error) {
      const bound = registeredSends.get(optimisticId), addressed = !!bound?.current;
      if (bound) bound.current = undefined;
      const current = state.optimisticSends?.[optimisticId];
      if (current && !isVoiceOwnedSend(current) && isDelivered(current)) return true as T;
      // Nobody has refused the thread or named another agent, there was only no answer. Nothing was written, so the row
      // keeps Sending and the check is made again.
      if (text && !addressed && scope === voiceScopeGeneration && current?.request_id === options.requestId && current?.status === 'queued'
        && certainlyUnsent(optimisticId) && (error as { code?: string })?.code !== 'chat_agent_changed' && (access.current() || !access.sameScope())) {
        composerSaved(optimisticId);
        queuedOptimisticDispatchRequests.add(optimisticId);
        checkAgentAgain(optimisticId, current.request_id);
        // Without a connection nothing is written, and the next one sends every text in the order of the taps.
        if (voiceTransportSnapshot().ready) checkedAgain.add(current.request_id);
        throw new Error(NOT_CONNECTED);
      }
      failedAgentChecks.delete(optimisticId);
      if (scope === voiceScopeGeneration && current && current.request_id === options.requestId
        && !isVoiceOwnedSend(current) && ['queued', 'dispatched'].includes(current.status)) {
        queuedOptimisticDispatchRequests.delete(optimisticId);
        markOptimisticFailed(optimisticId, (error as Error).message);
      }
      throw error;
    }
    failedAgentChecks.delete(optimisticId);
    if (registeredSends.get(optimisticId)?.current) {
      const bound = registeredSends.get(optimisticId)!;
      bound.current = undefined;
      composerSaved(optimisticId);
    }
    return write(expectedChatSupported
      ? { ...payload, expected_chat: { thread_id: registration.threadId, generation: registration.generation } } : payload);
  }
}

const failedAgentChecks = new Map<string, number>();
// Requests whose attempt just ended with a check to be made again, and the turns they keep meanwhile. The later texts of
// the same chat wait behind them, no longer than any turn lasts.
const checkedAgain = new Set<string>();
const keptTurns = new Map<string, ReturnType<typeof takeSendTurn>>();
function keepTurn(request: string, turn: ReturnType<typeof takeSendTurn>) {
  keptTurns.set(request, turn);
  void turn.ended.then(() => { if (keptTurns.get(request) === turn) keptTurns.delete(request); });
}
// On a connection that stands. A new one sends every queued text itself.
function checkAgentAgain(id: string, request: string) {
  const failures = (failedAgentChecks.get(id) ?? 0) + 1;
  failedAgentChecks.set(id, failures);
  setTimeout(() => {
    const row = state.optimisticSends?.[id];
    const session = row && state.sessions.find((item) => item.stream_id === row.stream_id);
    if (failedAgentChecks.get(id) !== failures) return;
    // It was discarded or ended in another way: the next text goes on.
    if (row?.status !== 'queued') { keptTurns.get(request)?.over(); return; }
    if (!voiceTransportSnapshot().ready || !session) return;
    void dispatchHeldSend(id, session, row.attachments).catch(() => undefined);
  }, newestReadPause(failures));
}

// A text goes out by itself for 30 minutes after the last tap on it, Send or Retry.
function waitedTooLong(row: OptimisticSendState): boolean {
  return Date.now() - (row.dispatched_at ?? row.created_at) > RECONNECT_REPLAY_MAX_AGE_MS;
}
function isDelivered(row: OptimisticSendState): boolean {
  return ['acked', 'echoed', 'reconciled'].includes(row.status);
}
function supersededSend(id: string, request?: string): boolean {
  const row = state.optimisticSends?.[id];
  return !!row && (isDelivered(row) || (request !== undefined && row.request_id !== request));
}
/**
 * The gate of every ordinary text at its write. Undefined: write it. True: nothing is left to send, the text was
 * delivered or went on under another request ID, so no caller reports an error. False: too old or its row ended.
 */
function withheldText(requestPrefix: string, { optimisticId: id, requestId: request }: CommandOptions): boolean | undefined {
  // Recordings and photos have their own workers.
  if (requestPrefix !== 'send' || !id || /^(voice-send|photo)-/.test(request ?? '')) return undefined;
  const row = state.optimisticSends?.[id];
  if (row && supersededSend(id, request)) {
    if (isDelivered(row)) void outboxStore.remove(id).catch(() => undefined);
    return true;
  }
  const ended = !row || ['failed', 'cancelled', 'returned_to_prompt'].includes(row.status);
  if (!ended && (row.attachments?.length || !waitedTooLong(row))) return undefined;
  queuedOptimisticDispatchRequests.delete(id);
  const saved = outboxStore.get(id) as OutboxText | undefined;
  // A row that ended while its text was being saved found no saved entry to mark or remove.
  if (row && ended) void outboxStore.update(id, e => ({ ...e, error: row.failure_reason ?? 'send_failed' })).catch(() => undefined);
  else if (row) markOptimisticFailed(id, DELIVERY_UNCONFIRMED);
  else if (!keptTexts.has(id) && state.sessions.some(session => session.stream_id === saved?.streamId)) void outboxStore.remove(id).catch(() => undefined);
  else {
    keepText(id);
    // Its chat can be back already.
    if (saved) hydrateOutboxText({ ...saved, error: DELIVERY_UNCONFIRMED }, saved.scopeHash);
  }
  return false;
}

function writeSocketCommand<T>(payload: Record<string, unknown>, requestPrefix: string, options: CommandOptions): Promise<T> {
  const unwritten = withheldText(requestPrefix, options);
  if (unwritten !== undefined) return Promise.resolve(unwritten as T);
  if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error(NOT_CONNECTED));
  // Every ordinary/queued/reconnect/conflict-rekey send reaches this boundary.
  // A pre-retry check is insufficient: inventory can change during its awaits.
  const boundSend = options.optimisticId ? state.optimisticSends?.[options.optimisticId] : undefined;
  // A text stays queued until the snapshot releases it. Voice and photos have their own workers.
  if (requestPrefix === 'send' && !serviceAccepted() && !/^(voice-send|photo)-/.test(options.requestId ?? ''))
    return Promise.reject(new Error(NOT_CONNECTED));
  // An agent that still starts gets its text with the session list that calls it ready.
  if (requestPrefix === 'send' && boundSend && !/^(voice-send|photo)-/.test(options.requestId ?? '')
    && ['queued', 'starting'].includes(String(state.sessions.find(({ stream_id }) => stream_id === boundSend.stream_id)?.bootstrap_state)))
    return Promise.reject(new Error(NOT_CONNECTED));
  if (requestPrefix === 'send' && isHomeReply(payload)) {
    const gate = homeReplyGate();
    // Held like any send without a connection. The next session list releases it.
    if (gate === 'wait') return Promise.reject(new Error(NOT_CONNECTED));
    if (gate === 'gone') {
      if (boundSend && !isVoiceOwnedSend(boundSend)) {
        queuedOptimisticDispatchRequests.delete(boundSend.optimistic_id);
        markOptimisticFailed(boundSend.optimistic_id, HOME_REPLY_REFUSED);
      }
      return Promise.reject(homeReplyRefusal());
    }
  }
  if (requestPrefix === 'send' && boundSend?.origin_generation !== undefined) {
    const origin = state.sessions.find(session => session.stream_id === boundSend.stream_id);
    if (sendInventoryGeneration !== currentSocketGeneration || !origin || (origin.session_generation ?? null) !== boundSend.origin_generation) {
      queuedOptimisticDispatchRequests.delete(boundSend.optimistic_id);
      markOptimisticFailed(boundSend.optimistic_id, CHAT_REPLACED);
      return Promise.resolve(false as T);
    }
  }
  const request_id = options.requestId || requestId(requestPrefix);
  const myGen = currentSocketGeneration;
  const socket = ws;
  return new Promise<T>((resolve, reject) => {
    const pending: PendingRequest = {
      resolve,
      reject,
      timeout: null,
      generation: myGen,
      socket,
      requestPrefix,
      threadAccess: options.threadAccess,
      ...(payload.type === 'notification.list' || payload.type === 'prompt.list'
        ? { notificationReadVersion: notificationMutationVersion } : {}),
      ...(payload.type === 'prompt.list' ? { openQuestionReadNumber: ++sentOpenQuestionRead } : {}),
      timeoutMs: options.timeoutMs ?? RPC_TIMEOUT_MS,
      voiceUploadId: options.voiceUploadId,
      blobBudget: requestPrefix === 'fetch_blob' ? newBlobFetchBudget(options.blobMaxBytes) : undefined,
      optimisticId: options.optimisticId,
      retryOnOptimisticIdConflict: options.retryOnOptimisticIdConflict,
      retryTelemetry: options.retryTelemetry,
    };
    pendingRequests.set(request_id, pending);
    armPendingRequestTimeout(request_id, pending);
    if (requestPrefix === 'send') {
      attempted.add(request_id);
      if (options.optimisticId) unansweredWrites.set(options.optimisticId, (unansweredWrites.get(options.optimisticId) ?? 0) + 1);
    }
    options.onDispatched?.(request_id, myGen);
    pending.olderReadAtLimit = noteOlderRead(payload, requestPrefix);
    socket.send(JSON.stringify({ ...payload, request_id }));
    if (
      requestPrefix === 'spawn.v2' &&
      process.env.EXPO_PUBLIC_HARNESS === '1' &&
      harnessRuntime.isArmed()
    ) {
      spawnRpcDiagnosticWindowUntil = Date.now() + RPC_TIMEOUT_MS + 10000;
    }
    options.onSocketSent?.(request_id, myGen);
  });
}

// A refusal retires all work admitted on this thread, including any check waiting on another RPC.
type ThreadAccess = {threadId: string; sameScope: () => boolean; current: () => boolean};
const threadAccessById = new Map<string, ThreadAccess>();
const chatDenials = new Set<(threadId: string) => void>();
const assistantOriginNotices = new Set<() => void>();
const threadListNotices = new Set<() => void>();
/**
 * The front desk's thread origins changed notice: the thread labels read their list again. The open list listens to
 * it from any front desk, also before this phone has one: the threads are the same, and the read proves itself.
 */
export function subscribeAssistantOriginsChanged(listener: () => void, anyFrontDesk = false) {
  const notices = anyFrontDesk ? threadListNotices : assistantOriginNotices;
  notices.add(listener);
  return () => { notices.delete(listener); };
}
export function subscribeChatDenial(listener: (threadId: string) => void) {
  chatDenials.add(listener);
  return () => { chatDenials.delete(listener); };
}
type ListScope = Pick<VoiceTransportSnapshot, 'serverIdentity' | 'credentialId' | 'scopeGeneration' | 'socketGeneration'>;
const threadListDenials = new Set<(asked: ListScope) => void>();
/** The service refused the list of all threads. It names no thread, so every holder of a list hears the account and connection it was asked on. */
export function subscribeThreadListDenial(listener: (asked: ListScope) => void) {
  threadListDenials.add(listener);
  return () => { threadListDenials.delete(listener); };
}
export function threadAccess(threadId: string): ThreadAccess {
  const prior = threadAccessById.get(threadId);
  if (prior?.sameScope()) return prior;
  const account = voiceScopeGeneration, socket = currentSocketGeneration;
  const sameScope = () => account === voiceScopeGeneration && socket === currentSocketGeneration;
  const access: ThreadAccess = {threadId, sameScope, current: () => sameScope() && threadAccessById.get(threadId) === access};
  threadAccessById.set(threadId, access);
  return access;
}
function denyThreadAccess(access: ThreadAccess, refresh = false) {
  // A slower refusal still retires work begun after a faster refusal on this connection.
  if (!access.sameScope()) return;
  threadAccessById.delete(access.threadId);
  withdrawOrigins({threadId:access.threadId}, refresh);
  for (const listener of chatDenials) listener(access.threadId);
}

/** Every thread RPC pins its caller's correlation ID and never enters the generic send outbox. */
async function threadLedgerRpc(payload: Record<string, unknown>, id: string, access?: ThreadAccess, write?: VideoWrite): Promise<unknown> {
  const type = payload.type;
  const promptRead = (type === 'prompt.list' && payload.open === true && Object.keys(payload).every(key => ['type', 'open', 'request_id'].includes(key)))
    || (type === 'prompt.status' && typeof payload.question_id === 'string' && !!payload.question_id.trim()
      && Object.keys(payload).every(key => ['type', 'question_id', 'request_id'].includes(key)));
  if (typeof id !== 'string' || !id.trim() || (payload.request_id !== undefined && payload.request_id !== id)) throw new Error('Invalid thread request ID');
  if (!promptRead && type !== 'assistant.owed.checkins' && type !== 'thread_ledger.thread.spawn' && type !== 'thread_ledger.thread.list' && type !== 'thread_ledger.thread.show' && type !== 'thread_ledger.thread.status' && type !== 'thread_ledger.timeline' && type !== 'thread_ledger.thread.append.v1' && type !== 'thread_ledger.thread.append.status'
      && type !== 'thread_ledger.assistant.home.resolve' && type !== 'thread_ledger.assistant.home.history'
      && type !== 'thread_ledger.thread.start.v2' && type !== 'thread_ledger.thread.start.status.v2'
      && type !== 'thread_ledger.thread.append.v2' && type !== 'thread_ledger.thread.append.status.v2' && type !== 'thread_ledger.thread.pending.v2'
      && !THREAD_CHANGES.includes(type)) throw new Error('Invalid thread request');
  const snapshot = voiceTransportSnapshot();
  if (!snapshot.ready) throw new Error('Thread authorization unavailable');
  if (pendingRequests.has(id)) throw new Error('Thread request ID already in use');
  const threadId = payload.thread_id ?? payload.thread;
  if (!access && typeof threadId === 'string') access = threadAccess(threadId);
  if (access && !access.current()) throw new Error('Thread authorization changed');
  let result: unknown;
  // Even recovery of an already saved append must prove this assignment again.
  if (type === 'thread_ledger.thread.append.v2' && hasChatVideo(payload.attachments as ChatAttachment[])) {
    const actor = operatorVideoSession();
    const refuse = (code:string) => Object.assign(voiceError(code),{definitive:true});
    if (!actor || typeof threadId !== 'string') throw refuse('operator_videos_disabled');
    const limits = await videoRpc('limits',{});
    if (limits.upload !== true) throw refuse('operator_videos_disabled');
    const show = decodeThreadShow(await readThreadLedger(threadShowRequest(threadId), requestId('thread')),threadId);
    const target = threadVideoTarget(show,threadId);
    const current = operatorVideoSession();
    if (!access?.current() || actor.scope !== current?.scope || actor.socket !== current.socket || actor.epoch !== current.epoch)
      throw refuse('operator_video_sender_unverified');
    if (!target || show?.chat || target !== payload.operator_video_target) throw refuse('thread_revision_conflict');
  }
  write?.guard();
  try { result = await sendCommandOnSocket(payload, `thread-rpc:${type}`, { requestId:id, threadAccess:access, onDispatched:write?.written }); }
  catch (error) {
    if (type === 'thread_ledger.thread.list' && threadReadAccessDenied(error)) {
      // A different surface may have asked for the list while Home still
      // displays names supplied by history. Fence only the reader that asked.
      if (snapshot.scopeGeneration === voiceScopeGeneration && snapshot.socketGeneration === currentSocketGeneration)
        invalidateAssistantThreadOrigins();
      for (const listener of threadListDenials) listener(snapshot);
    }
    throw error;
  }
  const now = voiceTransportSnapshot();
  if (!now.ready || now.scopeGeneration !== snapshot.scopeGeneration || now.socketGeneration !== snapshot.socketGeneration || now.serverIdentity !== snapshot.serverIdentity || now.credentialId !== snapshot.credentialId) throw new Error('Thread authorization changed');
  if (payload.include_context === true && assistantInventory) {
    // A contextual read can succeed with only a neutral overview. Its ID
    // still identifies the lost link. A missing row in a filtered list does not.
    const show = type === 'thread_ledger.thread.show' && typeof threadId === 'string'
      ? decodeThreadShow(result, threadId) : null;
    const rows = show ? [show] : type === 'thread_ledger.thread.list' ? decodeThreadList(result)?.threads : undefined;
    const hidden = new Set(rows?.filter(row => (!row.stream_id && !row.filing) || row.state === 'unregistered'
      || row.canonical_thread_id !== row.thread_id || row.merged_into !== null).map(row => row.thread_id));
    for (const id of hidden) withdrawOrigins({threadId:id});
  }
  if (type === 'thread_ledger.timeline' && typeof threadId === 'string') await settleVideos(threadId, result);
  return result;
}
/** What the thread's history holds has arrived, also when its answer was lost. Its row goes before the history is shown. */
async function settleVideos(threadId: string, history: unknown) {
  const waiting = outboxStore.unsettledVideos(threadId);
  if (!waiting.length) return;
  if (history && typeof history === 'object' && 'thread_id' in history && history.thread_id !== threadId) return;
  const sent = new Set(decodeThreadTimeline(history)?.entries.filter(threadHistorySent).map(entry => entry.request_id));
  for (const video of waiting) {
    const {request} = videoPair(video);
    if (sent.has(request)) await outboxStore.remove(video.id, e => e.kind === 'video' && e.attempt?.state !== 'saved' && videoPair(e).request === request).catch(() => undefined);
  }
}
/** The same picker intent key recovers the same ready thread. No first message is sent. */
export async function spawnChatThread(choice: Parameters<typeof spawnPentacleSessionV2>[0]): Promise<{ id: string; chat: ThreadLead }> {
  const id = choice.idempotencyKey;
  if (!id) throw new Error('Missing launch identity');
  const result = await threadLedgerRpc({
    type: 'thread_ledger.thread.spawn', host: choice.host, provider: choice.provider, model: choice.model,
    effort: choice.effort, catalog_version: choice.catalogVersion, resolution_source: choice.resolutionSource,
    ...(choice.account && { account: choice.account }),
  }, id) as { thread_id?: string; chat?: { stream_id?: string; generation?: string } };
  const { thread_id, chat } = result ?? {};
  if (typeof thread_id !== 'string' || !thread_id || typeof chat?.stream_id !== 'string'
    || !chat.stream_id.startsWith(choice.host + ':') || typeof chat.generation !== 'string' || !chat.generation) {
    throw new Error('Could not confirm the new thread. Retry to check the same launch.');
  }
  return { id: thread_id, chat: { stream_id: chat.stream_id, generation: chat.generation } };
}

export async function readPromiseCheckins(kind: 'thread' | 'home', id: string) {
  const target = kind === 'home' ? { home_stream_id: id } : { thread_id: id };
  const result = await threadLedgerRpc({ type: 'assistant.owed.checkins', ...target }, requestId('checkins'));
  return result as { as_of: string; checkins: { publication_key: string; due_at: string; overdue: boolean }[] };
}

/** Read access never grants append authority. */
export function readThreadLedger(payload: Record<string, unknown>, id: string): Promise<unknown> {
  if (payload.type !== 'thread_ledger.thread.list' && payload.type !== 'thread_ledger.thread.show' && payload.type !== 'thread_ledger.thread.status'
      && payload.type !== 'thread_ledger.timeline' && payload.type !== 'thread_ledger.assistant.home.resolve'
      && payload.type !== 'thread_ledger.assistant.home.history' && payload.type !== 'prompt.list' && payload.type !== 'prompt.status') return Promise.reject(new Error('Invalid thread read'));
  const only = (...fields: string[]) => Object.keys(payload).every(key => fields.includes(key) || key === 'type' || key === 'request_id');
  const opaque = (value: unknown) => typeof value === 'string' && !!value.trim();
  const timelineKey = (value: unknown) => Array.isArray(value) && value.length === 4 && value.every(part => typeof part === 'string');
  if (payload.type === 'thread_ledger.thread.status' && (!only('thread_id', 'decisions', 'before') || !opaque(payload.thread_id)
    || (payload.decisions !== undefined && payload.decisions !== true)
    || (payload.before !== undefined && (typeof payload.before !== 'number' || !Number.isSafeInteger(payload.before) || payload.before <= 0)))) {
    return Promise.reject(new Error('Invalid thread status read'));
  }
  if (payload.type === 'thread_ledger.timeline' && 'anchor_key' in payload && (!only('thread', 'full', 'limit', 'anchor_key')
    || !opaque(payload.thread) || payload.full !== true || payload.limit !== 1 || !timelineKey(payload.anchor_key))) {
    return Promise.reject(new Error('Invalid thread source read'));
  }
  if (payload.type === 'thread_ledger.timeline' && 'include_milestones' in payload && (!only('thread', 'full', 'include_milestones', 'after_key')
    || !opaque(payload.thread) || payload.full !== true || payload.include_milestones !== true
    || (payload.after_key !== undefined && !timelineKey(payload.after_key)))) {
    return Promise.reject(new Error('Invalid thread milestone read'));
  }
  return threadLedgerRpc(payload, id);
}

/** Rename, archive or give another agent to one thread. The service checks the revision and the agent named in the request. */
export async function manageThread(payload: ReturnType<typeof threadRenameRequest | typeof threadArchiveRequest | typeof replaceRequest | typeof dismissReplaceRequest>, id: string): Promise<void> {
  const reply = await threadLedgerRpc(payload, id) as { thread_id?: unknown };
  if (reply?.thread_id !== payload.thread_id) throw new Error('Thread request unavailable');
}

async function threadScope() {
  const origin = voiceTransportSnapshot();
  if (!origin.ready || !origin.credentialId || !origin.serverIdentity) throw new Error('Thread authorization unavailable');
  await synchronizeOutbox();
  const scope = outboxStore.scopeHash();
  const isCurrent = (candidate: string) => {
    const now = voiceTransportSnapshot();
    return !!scope && candidate === scope && outboxStore.scopeHash() === scope && now.ready && now.serverIdentity === origin.serverIdentity && now.credentialId === origin.credentialId && now.scopeGeneration === origin.scopeGeneration && now.socketGeneration === origin.socketGeneration;
  };
  if (!scope || !isCurrent(scope)) throw new Error('Thread authorization changed');
  return { origin, scope, isCurrent };
}

/** The confirmation snapshot belongs to this head RPC, even if its reply is delayed. */
export async function readLatestThreadTimeline(threadId: string, requestId: string) {
  const { scope, isCurrent } = await threadScope();
  const coveredConfirmed = confirmedThreadRequests(outboxStore.snapshot().threadIntents, threadId);
  const page = await threadLedgerRpc(threadTimelineRequest(threadId), requestId);
  if (!isCurrent(scope)) throw new Error('Thread authorization changed');
  return { page, coveredConfirmed };
}

export async function bindThreadOpening(enabled: boolean, mediaEnabled = false,
  voice?: { requestId: string; guard: () => void; release: () => Promise<void> }) {
  const { scope, isCurrent } = await threadScope();
  const updateOpening = (change: OpeningChange, onPersisted?: () => void) => {
    if (!isCurrent(scope)) throw new Error('Thread authorization changed');
    return outboxStore.changeOpening(scope, change, onPersisted);
  };
  const options: Parameters<typeof createThreadOpening>[0] = {
    nextId: () => voice?.requestId ?? `thread-${uuid.v4()}`, online: () => isCurrent(scope) && enabled,
    update: updateOpening,
    async transport(frame) {
      // The persisted opening owns lookup and retry before the first write leaves the phone.
      if (voice) await voice.release();
      if (!isCurrent(scope) || ('input' in frame && (!enabled || ((frame.attachments || frame.voice) && !mediaEnabled)))) throw new Error('Opening unavailable');
      return threadLedgerRpc(frame, frame.request_id);
    },
  };
  const opening = createThreadOpening(options);
  return {
    ...opening,
    submit(raw: string, retryId?: string, onConsumed?: (saved: ThreadOpening) => void, source?: string, media?: ThreadMedia,
      photoDraft?: { isCurrent: () => boolean; onPersisted: () => void }) {
      if (!voice && (retryId || !media?.attachments?.length)) return opening.submit(raw, retryId, onConsumed, source, media);
      const input = threadPhotoInput(raw, media);
      // Claim only the original opening. A later edit still belongs to the composer.
      let admitting = true;
      const mediaOpening = createThreadOpening({
        ...options,
        update(change) {
          if (!admitting) return updateOpening(change);
          admitting = false;
          return updateOpening(previous => {
            voice?.guard();
            if (voice ? previous.draft || previous.resumedMedia : !photoDraft?.isCurrent() || previous.draft !== raw)
              throw new Error('First message changed');
            return change(input === raw ? previous : {...previous, draft: input});
          }, photoDraft?.onPersisted);
        },
      });
      return mediaOpening.submit(input, undefined, onConsumed, source, media);
    },
  };
}

/** Recreate after reconnect: a previous show or outbox binding is never fresh on a new socket.
 * rereadShow reads the thread again and makes it what currentShow returns, for one resubmit after a revision race. */
export async function createThreadSendBinding(currentShow: () => { show: ThreadShow; socketGeneration: number; scopeGeneration: number } | null, originalThreadId: string, draftKey = originalThreadId,
  rereadShow?: (threadId: string) => Promise<ThreadShow | null>) {
  const access = threadAccess(originalThreadId);
  const { origin, scope, isCurrent } = await threadScope();
  const coordinator = new ThreadSendCoordinator({
    outbox: outboxStore, draftKey,
    transport: (frame, options) => threadLedgerRpc(frame, options.requestId, access),
    isScopeAuthorized: isCurrent,
    isTargetCurrent: (intent: ThreadOutboxIntent) => {
      const target = currentShow();
      const show = target?.show ?? null;
      const fresh = !!target && target.socketGeneration === origin.socketGeneration && target.scopeGeneration === origin.scopeGeneration && isCurrent(scope);
      return access.current() && intent.threadId === originalThreadId && threadTargetMatches(intent, show, fresh);
    },
    canReadRecords: (id) => {
      const target = currentShow();
      return access.current() && id === originalThreadId && target?.show.thread_id === id && target.show.pending_protocol === 'composite_v2'
        && target.socketGeneration === origin.socketGeneration && target.scopeGeneration === origin.scopeGeneration && isCurrent(scope);
    },
    ...(rereadShow && { rereadShow: async (id: string) => access.current() && id === originalThreadId && isCurrent(scope) ? rereadShow(id) : null }),
    newReadRequestId: () => `thread-status-${uuid.v4()}`,
    decodeAdmission: (raw, intent, expected) => {
      const response = decodeThreadAppend(raw, intent.threadId, intent.requestId, expected);
      if (!response) throw new Error('Invalid thread admission');
      return { threadId: response.thread_id, requestId: response.request_id, state: response.state, dispatchId: response.state === 'unknown' ? null : response.dispatch_id };
    },
    decodeStatus: (raw, threadId, original, readId, expected) => {
      const response = decodeThreadAppendStatus(raw, threadId, readId, original, expected);
      if (!response) throw new Error('Invalid thread status');
      return { threadId: response.thread_id, originalRequestId: original, readRequestId: response.request_id, state: response.state, dispatchId: response.state === 'unknown' ? null : response.dispatch_id };
    },
  });
  return { coordinator, isCurrent: () => access.current() && isCurrent(scope), snapshot: () => isCurrent(scope) ? outboxStore.snapshot() : null,
    setDraft: async (text: string, revision?: string, media?: ThreadMedia) => { if (!isCurrent(scope)) throw new Error('Thread authorization unavailable'); await outboxStore.setThreadDraft(draftKey, text, revision, media); if (!isCurrent(scope)) throw new Error('Thread authorization changed'); },
    submitDraft: (text: string, revision: string) => { if (isCurrent(scope)) outboxStore.submitThreadDraft(draftKey, text, revision); },
    retryRestores: () => outboxStore.scopeHash() === scope ? outboxStore.retryCancelledClaims(scope) : Promise.resolve(),
    // Returning words is local work. It needs only the captured account, never the connection.
    settleDraft: (revision: string) => outboxStore.scopeHash() === scope ? outboxStore.settleSubmitted(revision) : undefined,
    clearDraftIfRevision: async (revision: string) => { if (!isCurrent(scope)) throw new Error('Thread authorization unavailable'); const cleared = await outboxStore.clearThreadDraftIfRevision(draftKey, revision); if (!isCurrent(scope)) throw new Error('Thread authorization changed'); return cleared; },
    restoreDraft: async (requestId: string, revision: string, automatic = false) => { if (!isCurrent(scope)) throw new Error('Thread authorization unavailable'); const restored = await outboxStore.restoreThreadIntentDraft(originalThreadId, requestId, revision, automatic); if (!isCurrent(scope)) throw new Error('Thread authorization changed'); return restored; },
    consumeResumedDraft: async (requestId: string, revision: string) => { if (!isCurrent(scope)) throw new Error('Thread authorization unavailable'); const cleared = await outboxStore.clearThreadDraftIfRevision(draftKey, revision, requestId); if (!isCurrent(scope)) throw new Error('Thread authorization changed'); return cleared; },
    subscribe: outboxStore.subscribe };
}

export function sendConsentCommand<T = Record<string, unknown>>(verb: string, fields: Record<string, unknown>): Promise<T> {
  if (!verb.startsWith('consent.') && !verb.startsWith('consent_key.')) throw new Error('Invalid consent verb');
  // Ordinary RPCs fail on disconnect. No notification survivor or replay queue.
  return sendCommand<T>({type: verb, ...fields}, 'consent');
}

// Personal household store RPCs (docs/assistant_home_contracts.md). Ordinary RPCs: they
// fail on disconnect and are never replayed.
// secret.put: the values of a secret entry card, to the daemon's store on the operator connection.
// An ordinary RPC: never written to the outbox, never replayed, and nothing here logs the payload.
// The reply, ok or refused, resolves; the card reads its rule. The store writes can be slow.
export type SecretPutReply = { ok: boolean; error_code?: string };
export function secretPut({ question_id, values }: { question_id: string; values: Record<string, string> }): Promise<SecretPutReply> {
  return sendCommand<SecretPutReply>({ type: 'secret.put', question_id, values }, 'secret.put', { timeoutMs: 90_000 });
}

export function sendHouseholdCommand<T = Record<string, unknown>>(verb: string, fields: Record<string, unknown>): Promise<T> {
  if (!verb.startsWith('household.')) throw new Error('Invalid household verb');
  // type is set last so a caller field can never escape the household namespace.
  return sendCommand<T>({...fields, type: verb}, 'household');
}

export function sendPentacleAssetCommand<T extends Record<string, unknown>>(
  payload: Record<string, unknown>,
): Promise<T> {
  return sendCommand<T>(payload, 'asset');
}

export function subscribePentacleAssetFrames(
  listener: (message: Record<string, unknown>) => void,
) {
  assetFrameListeners.add(listener);
  return () => assetFrameListeners.delete(listener);
}

// Only an authenticated inventory can nominate the primary assistant. A new
// scope or invalidation retires every already-issued page, including chunks.
type OriginRead = {
  epoch: number; identity: number; order: number; covered?: Set<number>;
  withdrawn?: Set<number>; denied?: Set<string>;
  newerNames?: Map<string, PublicationName>;
};
type OriginIdentity = { streamId: string; generation?: string; protectedHome?: boolean; refreshed?: boolean };
const ORIGIN_REFRESH = 'assistant-origins';
const ORIGIN_PAGE_LIMIT = 500;
// The service answers a phone's older reads (before_daemon_seq) for one stream and connection with no rows past
// six in a minute, three of them for origin reads. The phone keeps its own count, with a margin for the
// service's clock: origin work waits for room, and the count reads an empty answer to the user's own paging,
// which is always sent, as a pause rather than the start of history.
const OLDER_READS_PER_MINUTE = 6;
const ORIGIN_OLDER_READS_PER_MINUTE = 3;
const OLDER_READ_WINDOW_MS = 65_000;
const ORIGIN_LIMITED_TRIES = 3;
const ORIGIN_LIMITED = 'Thread origins limited';
let olderReads = { generation: -1, byStream: new Map<string, { at: number; origin: boolean }[]>() };
function recentOlderReads(streamId: string) {
  if (olderReads.generation !== currentSocketGeneration) olderReads = { generation: currentSocketGeneration, byStream: new Map() };
  const now = Date.now();
  const recent = (olderReads.byStream.get(streamId) ?? []).filter(read => read.at > now - OLDER_READ_WINDOW_MS);
  olderReads.byStream.set(streamId, recent);
  return recent;
}
/** Milliseconds until the phone's own count of older reads for this stream on this connection has room for one
 * more under the service's limit; 0 when it has room now. A walk's own further pages wait for it; the first page
 * of something the user started, and every pull of the user's, never does. */
export function olderReadRoomIn(streamId: string): number {
  const recent = recentOlderReads(streamId);
  if (recent.length < OLDER_READS_PER_MINUTE) return 0;
  return Math.max(0, recent[recent.length - OLDER_READS_PER_MINUTE].at + OLDER_READ_WINDOW_MS - Date.now());
}
// Counts an older read as it is sent, and says whether the count, this read included, is then at the limit.
function noteOlderRead(payload: Record<string, unknown>, requestPrefix: string) {
  if (payload.type !== 'request_stream_events' || typeof payload.before_daemon_seq !== 'number') return undefined;
  const recent = recentOlderReads(String(payload.stream_id));
  recent.push({ at: Date.now(), origin: requestPrefix === ORIGIN_REFRESH });
  return recent.length >= OLDER_READS_PER_MINUTE;
}
// The one test for an answer the limit emptied: the service's own field first, and for a service without it,
// no rows from a read sent while the phone's count was at the limit, however late it answers (an origin read: no
// rows and incomplete for a window that holds rows).
function olderAnswerLimited(message: Record<string, unknown>, rows: number, origin: boolean, atLimit = false) {
  if (message.history_limited === true) return true;
  if (rows > 0) return false;
  return origin ? message.complete === false : atLimit;
}
let assistantInventory: PentacleSessionSummary | undefined;
// After a plain socket close the accepted colours stay on screen for the
// identity they were proven for, until the next connection's first inventory.
let heldOriginIdentity: OriginIdentity | undefined;
// Moves whenever the front desk identity is retired, never on a plain close that holds it.
let assistantHomeIdentityEpoch = 0;
let originEpoch = 0, originOrder = 0;
let originRefreshAgain = false;
type OriginWindow = { first: number; before: number; tries?: number };
// Windows still to prove, newest first, one read at a time.
let originQueue: OriginWindow[] = [];
let originInFlight: OriginWindow | undefined;
// The inventory whose first proof has not started yet, and the lowest row answered meanwhile without labels:
// that proof reads those rows too.
let originProofPending: PentacleSessionSummary | undefined;
let originWaitingFrom: number | undefined;
// Set once the newest window is proven or queued for the current inventory: a front desk tail that fails
// after that needs no colour read of its own. Older loaded rows keep the colours of their own history read.
let originProvenFrom: number | undefined;
// Windows the limit emptied at every try: they keep their colours and are read again at the next trigger.
let originLimited: OriginWindow[] = [];
let originWait: ReturnType<typeof setTimeout> | undefined;
let originHoldUntil = 0;
// Pushed duty states from before a socket close. An accepted page retires those of
// its own messages that no newer push replaced, since a change may have been missed.
let staleDuties: PentacleStreamState['messageDuties'];
const originRead = (): OriginRead => ({epoch:originEpoch, identity:assistantHomeIdentityEpoch, order:++originOrder});

function withoutThreadOrigin(event: PentacleEvent) {
  if (!event.raw || typeof event.raw !== 'object' || !('thread_origin' in event.raw)) return event;
  const raw = {...event.raw};
  delete raw.thread_origin;
  return {...event, raw};
}

// Only this socket's marked primary publications can travel with evidence.
// The queues, summaries and diagnostics see the stripped event. Its private
// proof lives only until the row is committed or its reader is retired.
let pendingPublications = new WeakMap<PentacleEvent, { event: PentacleEvent; order: number } | null>();
let livePublications = new WeakSet<PentacleEvent>();
let withdrawnQueuedRows = new WeakSet<PentacleEvent>();
const validOriginSequence = (seq: unknown): seq is number =>
  typeof seq === 'number' && Number.isSafeInteger(seq) && seq > 0;

function receiveLiveEvent(wire: PentacleEvent & {session_generation?: unknown}, frame: Record<string, unknown>) {
  const row = withoutThreadOrigin(wire);
  if (frame.thread_origins_v1 !== true || !assistantInventory || !voiceTransportSnapshot().ready ||
      wire.stream_id !== assistantInventory.stream_id || (frame.stream_id !== undefined && frame.stream_id !== wire.stream_id) ||
      [wire.session_generation, frame.session_generation].some(g => g !== undefined && g !== assistantInventory?.session_generation) ||
      wire.provider !== 'composite' || typeof wire.message_id !== 'string' || !wire.message_id.startsWith('publication:') ||
      !validOriginSequence(wire.daemon_seq) || !isNamedPublication(wire)) return row;
  // An old live copy must not reverse a later rename or verified withdrawal.
  if (peekEventsForStream(state, wire.stream_id).some(e => !e.client_origin && e.daemon_seq === wire.daemon_seq)) return row;
  const order = ++originOrder;
  pendingPublications.set(row, {event:wire, order});
  supersedeEarlierProof(order, [wire]);
  return row;
}

function needsPublicationRead(event: PentacleEvent) {
  return isAssistantPublication(event) && !pendingPublications.has(event);
}

function queuedPrimaryRows() {
  const id = assistantInventory?.stream_id;
  if (!id) return [];
  return [...liveStreamEventBatch.filter(e => e.stream_id === id),
    ...(deferredBackgroundLiveEventsByStream.get(id) ?? []), ...(chatRuns.get(id)?.waiting ?? [])];
}

function withLivePublications(next: PentacleStreamState, rows: readonly PentacleEvent[]) {
  if (!assistantInventory) return next;
  const page: PentacleEvent[] = [];
  for (const row of rows) {
    const proof = pendingPublications.get(row);
    if (!proof) continue;
    pendingPublications.delete(row);
    page.push(proof.event);
  }
  if (!page.length) return next;
  const id = assistantInventory.stream_id;
  const labelled = replaceThreadOrigins(next, id, page);
  const messages = new Map(page.map(e => [e.daemon_seq, e.message_id]));
  for (const row of peekEventsForStream(labelled, id)) {
    if (!row.client_origin && row.kind === 'ASSIST_TEXT' && row.message_id && messages.get(row.daemon_seq) === row.message_id)
      livePublications.add(row);
  }
  return labelled;
}

function hasLivePublication(seq: unknown) {
  if (!assistantInventory || !validOriginSequence(seq)) return false;
  const id = assistantInventory.stream_id;
  // A notice can follow the event before the batch timer fires.
  if (queuedPrimaryRows().some(e => e.daemon_seq === seq && pendingPublications.get(e))) return true;
  return peekEventsForStream(state, id).some(e => e.daemon_seq === seq && livePublications.has(e));
}

type PublicationName = {title:string; colorKey?:string};

// Carry forward only display fields for an independently proven destination.
// Membership, the parent and Reply permission never transfer between posts.
function currentName(event: PentacleEvent, names?: ReadonlyMap<string, PublicationName>) {
  if (!names?.size) return event;
  const origin = decodeThreadOrigin(event);
  if (origin?.direction !== 'from' || !origin.title) return event;
  const name = names.get(origin.threadId);
  if (!name || (name.title === origin.title && name.colorKey === origin.colorKey)) return event;
  return {...event, raw:{...event.raw, thread_origin:{...(event.raw?.thread_origin as object),
    title:name.title, color_key:name.colorKey}}};
}

function supersedeEarlierProof(order: number, page: readonly PentacleEvent[]) {
  const names = new Map<string, PublicationName>();
  for (const event of page) {
    const origin = decodeThreadOrigin(event);
    if (origin?.direction === 'from' && origin.title) names.set(origin.threadId, {title:origin.title, colorKey:origin.colorKey});
  }
  if (names.size) for (const row of queuedPrimaryRows()) {
    const prior = pendingPublications.get(row);
    if (prior && prior.order < order) prior.event = currentName(prior.event, names);
  }
  for (const pending of pendingRequests.values()) {
    const other = pending.assistantOrigins;
    if (!other || other.order >= order) continue;
    for (const e of page) (other.covered ??= new Set()).add(e.daemon_seq);
    for (const [id, name] of names) (other.newerNames ??= new Map()).set(id, name);
  }
}

function permittedProof(event: PentacleEvent, read: Pick<OriginRead, 'withdrawn' | 'denied'>) {
  if (!read.withdrawn && !read.denied) return event;
  if (read.withdrawn?.has(event.daemon_seq)) return;
  const origin = decodeThreadOrigin(event);
  if (origin?.direction === 'from') {
    if (read.denied?.has(origin.threadId)) return;
    if (origin.parent && read.withdrawn?.has(origin.parent.daemonSeq)) {
      const raw = {...event.raw, thread_origin:{...(event.raw?.thread_origin as object), parent:undefined}};
      return {...event, raw};
    }
  } else if (origin?.threadIds.some(id => read.denied?.has(id))) {
    const thread_ids = origin.threadIds.filter(id => !read.denied?.has(id));
    if (!thread_ids.length) return;
    return {...event, raw:{...event.raw, thread_origin:{direction:'for', thread_ids}}};
  }
  return event;
}

// A scoped refusal also fences outstanding answers for the affected rows,
// including a quote whose parent is outside the loaded window.
function withdrawOrigins(scope: ThreadOriginWithdrawal, refresh = false) {
  if (!assistantInventory) return;
  const id = assistantInventory.stream_id;
  const next = replaceThreadOrigins(state, id, null, scope);
  const affected = new Set(scope.sequences);
  if (next !== state) {
    const retained = new Set(peekEventsForStream(next, id));
    for (const event of peekEventsForStream(state, id)) {
      if (!retained.has(event)) {
        const seq = threadOriginSequence(event);
        if (seq !== undefined) affected.add(seq);
        livePublications.delete(event);
      }
    }
  }
  for (const pending of pendingRequests.values()) {
    const read = pending.assistantOrigins;
    if (!read) continue;
    if (scope.threadId) (read.denied ??= new Set()).add(scope.threadId);
    for (const seq of affected) (read.withdrawn ??= new Set()).add(seq);
  }
  const denied = scope.threadId ? new Set([scope.threadId]) : undefined;
  for (const row of queuedPrimaryRows()) {
    const proof = pendingPublications.get(row);
    if (!proof) continue;
    const event = permittedProof(proof.event, {withdrawn:affected, denied});
    // No bounded window exists for this row until its batch or reconnect
    // decision lands. Re-read it then, keeping any independently proven title.
    if (refresh && event !== proof.event) withdrawnQueuedRows.add(row);
    if (event) proof.event = event;
    else pendingPublications.set(row, null);
  }
  setState(next);
  if (refresh && affected.size) refreshWithdrawnOrigins(id, affected);
}

function refreshWithdrawnOrigins(id: string, affected: ReadonlySet<number>) {
  if (assistantInventory?.stream_id !== id) return;
  queueOriginWindows(originWindows(id, -Infinity, Infinity, affected));
  if (![...pendingRequests.values()].some(p => p.requestPrefix === ORIGIN_REFRESH)) readNextOriginWindow();
}

function historyRows(events: PentacleEvent[], read?: OriginRead) {
  const covered = read?.covered;
  const rows = covered ? events.filter(e => !covered.has(e.daemon_seq)) : events;
  return rows.map(withoutThreadOrigin);
}

function fenceAssistantOrigins() {
  originEpoch++;
  pendingPublications = new WeakMap();
  livePublications = new WeakSet();
  withdrawnQueuedRows = new WeakSet();
  originRefreshAgain = false;
  originQueue = [];
  originInFlight = undefined;
  originLimited = [];
  originHoldUntil = 0;
  if (originWait) clearTimeout(originWait);
  originWait = undefined;
  originProvenFrom = undefined;
  originWaitingFrom = undefined;
  for (const [id, pending] of pendingRequests)
    if (pending.requestPrefix === ORIGIN_REFRESH) settlePendingRequest(id)?.resolve(undefined);
}

function retireAssistantOrigins(next: PentacleStreamState) {
  if (state.homeProfile && assistantInventory) {
    const home = assistantInventory.stream_id;
    forgetHomeReads(home);
    for (const [id, request] of pendingRequests) {
      if (request.requestPrefix !== 'request_stream_events' || request.streamEventsStreamId !== home) continue;
      const token = pendingStreamEventsToken(id, request);
      if (token && streamEventsRequestOwnsWindow(id, token)) {
        const result = finalizeStreamEventsResponse({
          kind: 'reconnect', pending: token, activeRequest: activeStreamEventsRequest(token),
          currentGeneration: currentSocketGeneration, existingCoverage: streamEventsCoverage(token),
          now: Date.now(), freshnessMs: PREFETCH_COVERAGE_FRESH_MS,
        });
        if (result.matched) next = applyStreamEventsFinalState(next, token, result);
      }
      settlePendingRequest(id)?.reject(new Error('Home reader changed'));
    }
  }
  fenceAssistantOrigins();
  assistantHomeIdentityEpoch++;
  const held = heldOriginIdentity;
  heldOriginIdentity = undefined;
  if (held && held.streamId !== assistantInventory?.stream_id) next = replaceThreadOrigins(next, held.streamId, null);
  staleDuties = undefined;
  if (next.messageDuties) next = { ...next, messageDuties: undefined };
  return assistantInventory ? replaceThreadOrigins(next, assistantInventory.stream_id, null) : next;
}

const originIdentity = (session: PentacleSessionSummary): OriginIdentity => ({streamId:session.stream_id,
  generation:session.session_generation, protectedHome:session.capabilities?.protected_home_v1});

// A plain socket close, timeout or error, also one before the next inventory:
// late answers are fenced, nothing is read, the colours stay. It runs before the
// disconnected state is published, which would otherwise retire them.
function holdAssistantOriginsForSocketClose() {
  if (!assistantInventory && !heldOriginIdentity) return;
  fenceAssistantOrigins();
  staleDuties = state.messageDuties;
  if (assistantInventory) heldOriginIdentity = originIdentity(assistantInventory);
  assistantInventory = undefined;
}

/** The same value across a plain drop of one front desk identity; another identity, account or an explicit reconnect moves it. */
export function assistantHomeIdentity(): number {
  return assistantHomeIdentityEpoch;
}

export function invalidateAssistantThreadOrigins() {
  if (assistantInventory || heldOriginIdentity) setState(retireAssistantOrigins(state));
}

function withAssistantInventory(next: PentacleStreamState) {
  const candidate = voiceTransportSnapshot().ready ? voiceCurrentOrigins.get(getAssistantStreamId()) : undefined;
  const session = candidate && isPentacleAssistantCompositeSession(candidate) &&
    !('status' in candidate && candidate.status === 'closed') && !('closed_at' in candidate && candidate.closed_at)
    ? candidate : undefined;
  const prior = assistantInventory;
  if (prior?.stream_id === session?.stream_id && prior?.session_generation === session?.session_generation &&
      prior?.capabilities?.protected_home_v1 === session?.capabilities?.protected_home_v1) {
    // Without a ready connection this inventory proves nothing; held colours wait for one that is.
    if (!heldOriginIdentity || !voiceTransportSnapshot().ready) return next;
  }
  const held = heldOriginIdentity;
  if (held && session && !prior && held.streamId === session.stream_id && held.generation === session.session_generation &&
      held.protectedHome === session.capabilities?.protected_home_v1) {
    // The same identity on the new connection keeps what was proven for it and
    // re-proves only the newest window, at once.
    if (held.refreshed) assistantHomeIdentityEpoch++;
    heldOriginIdentity = undefined;
    assistantInventory = session;
    proveNewestOriginsSoon(session);
    return next;
  }
  next = retireAssistantOrigins(next);
  assistantInventory = session;
  if (session && peekEventsForStream(next, session.stream_id).length) proveNewestOriginsSoon(session);
  return next;
}

// After the state that carries this inventory is published: the newest window at once, unless a labelled
// newest-window read for it is already out. The close or retirement before the inventory already fenced older proof, so a colour
// read sent since is for this inventory: it is neither fenced nor sent twice. Another trigger in the same
// turn does not cancel this; another identity, a close or a retirement does.
function proveNewestOriginsSoon(session: PentacleSessionSummary) {
  const identity = assistantHomeIdentityEpoch;
  originProofPending = session;
  void Promise.resolve().then(() => {
    if (originProofPending === session) originProofPending = undefined;
    const waiting = originWaitingFrom;
    originWaitingFrom = undefined;
    if (assistantInventory !== session || identity !== assistantHomeIdentityEpoch || !voiceTransportSnapshot().ready) return;
    const id = session.stream_id;
    // A labelled newest read out for this identity, the open front desk's tail held for this connection or still
    // to come from its open path, or a labelled answer already accepted, proves the newest rows. Each such promise
    // ends when its tail settles, and a tail settled without one queues the newest window itself.
    const tailOut = [...pendingRequests.values()].some(p => p.assistantOrigins?.epoch === originEpoch && p.streamEventsStreamId === id &&
      !p.streamEventsHadResumeCursor && (p.streamEventsPurpose === 'mount-fetch' ||
        p.streamEventsPurpose === 'focused-refetch' || p.streamEventsPurpose === 'freshness-guard'));
    const tailComing = focusedStreamId === id && (focusedTailAfterInventory?.generation === currentSocketGeneration ||
      focusedTailReadyGeneration !== currentSocketGeneration);
    if ((tailOut || tailComing || originProvenFrom !== undefined) && waiting === undefined) return;
    const newest = originWindows(id)[0];
    const from = Math.min(newest?.first ?? Infinity, waiting ?? Infinity);
    if (from === Infinity) return;
    originProvenFrom = Math.min(originProvenFrom ?? Infinity, from);
    queueOriginReads(originWindows(id, from));
  });
}

// Queues windows for this inventory without a fence; the window being read is not queued again.
function queueOriginReads(windows: OriginWindow[]) {
  const running = originInFlight;
  queueOriginWindows(windows.filter(w => !(running && w.first === running.first && w.before === running.before)));
  if (![...pendingRequests.values()].some(p => p.requestPrefix === ORIGIN_REFRESH)) readNextOriginWindow();
}

function applyAssistantOrigins(next: PentacleStreamState, read: OriginRead | undefined, events: PentacleEvent[]) {
  if (!read || read.epoch !== originEpoch || !assistantInventory || !voiceTransportSnapshot().ready) return next;
  const covered = read.covered;
  const fresh = covered ? events.filter(e => !covered.has(e.daemon_seq)) : events;
  const allowed = read.withdrawn || read.denied ? fresh.flatMap(e => permittedProof(e, read) ?? []) : fresh;
  const page = read.newerNames ? allowed.map(e => currentName(e, read.newerNames)) : allowed;
  supersedeEarlierProof(read.order, page);
  const accepted = new Set(page.map(e => e.daemon_seq));
  for (const event of peekEventsForStream(next, assistantInventory.stream_id)) {
    if (accepted.has(event.daemon_seq)) livePublications.delete(event);
  }
  for (const row of queuedPrimaryRows()) {
    const pending = pendingPublications.get(row);
    if (pending && pending.order < read.order && accepted.has(row.daemon_seq)) pendingPublications.set(row, null);
  }
  return replaceThreadOrigins(withoutStaleDuties(next, assistantInventory.stream_id, page), assistantInventory.stream_id, page);
}

function withoutStaleDuties(next: PentacleStreamState, streamId: string, page: PentacleEvent[]): PentacleStreamState {
  const stale = staleDuties?.[streamId], held = next.messageDuties?.[streamId];
  if (!stale || !held) return next;
  const answered = new Set(page.map(e => e.message_id));
  const kept = Object.entries(held).filter(([id, duty]) => !answered.has(id) || duty !== stale[id]);
  if (kept.length === Object.keys(held).length) return next;
  return { ...next, messageDuties: { ...next.messageDuties, [streamId]: Object.fromEntries(kept) } };
}

function historyAccessDenied(code: unknown) {
  return threadReadAccessDenied(Object.assign(new Error(), {code})) ||
    ['scope_denied', 'authentication_required', 'operator_auth_invalid', 'unknown_session',
      'operator_credential_revoked', 'access_denied', 'permission_denied'].includes(String(code));
}

function isNamedPublication(event: PentacleEvent) {
  const origin = decodeThreadOrigin(event);
  return origin?.direction === 'from' && !!origin.title;
}

function isAssistantPublication(event: PentacleEvent) {
  return assistantInventory && event.stream_id === assistantInventory.stream_id && event.kind === 'ASSIST_TEXT' &&
    (String(event.message_id ?? '').startsWith('publication:') || event.publish_kind);
}

const originRows = (id: string) => peekEventsForStream(state, id).flatMap(event => {
  const seq = threadOriginSequence(event);
  return seq !== undefined && seq < Number.MAX_SAFE_INTEGER && (event.kind === 'USER' || event.kind === 'ASSIST_TEXT')
    ? [{event, seq}] : [];
});

// The loaded rows in windows of at most ORIGIN_PAGE_LIMIT sequence numbers, newest first, within [lo, hi).
function originWindows(id: string, lo = -Infinity, hi = Infinity, affected?: ReadonlySet<number>): OriginWindow[] {
  const seqs = [...new Set(originRows(id).map(row => row.seq)
    .filter(seq => seq >= lo && seq < hi && (!affected || affected.has(seq))))].sort((x, y) => y - x);
  const windows: OriginWindow[] = [];
  for (let i = 0; i < seqs.length;) {
    const before = seqs[i] + 1;
    while (i < seqs.length && before - 1 - seqs[i] < ORIGIN_PAGE_LIMIT) i++;
    windows.push({ first: seqs[i - 1], before });
  }
  return windows;
}

// One window reads every row of another. Each legacy publication queues the newest window again with a later bound,
// so without this the queue fills with near copies that are each read on their own.
const coversWindow = (w: OriginWindow, q: OriginWindow) => w.first <= q.first && w.before >= q.before;

function queueOriginWindows(windows: OriginWindow[]) {
  for (const w of windows) {
    if (originQueue.some(q => coversWindow(q, w))) continue;
    // A window that covers limited ones is a read of its own: it does not take over their tries.
    originQueue = originQueue.filter(q => !coversWindow(w, q));
    originQueue.push(w);
  }
}

// Re-proves loaded windows, newest first, one read at a time. 'newest' (a changed notice or a legacy publication)
// re-reads the newest window, and a range adds the windows of rows whose proof was overtaken. 'newest' fences
// older proof and queues the running read's window again; queued windows stay. Colours stay until an accepted
// answer replaces them. These bounded reads never insert rows, change cursors or claim coverage.
function refreshAssistantOrigins(scope: 'newest' | OriginWindow = 'newest') {
  if (!assistantInventory || !voiceTransportSnapshot().ready) return;
  const id = assistantInventory.stream_id;
  if (originLimited.length) { queueOriginWindows(originLimited); originLimited = []; }
  if (typeof scope === 'object') queueOriginWindows(originWindows(id, scope.first, scope.before));
  else {
    originEpoch++;
    const newest = originWindows(id).slice(0, 1);
    if (originInFlight) queueOriginWindows([originInFlight]);
    if (newest.length) originProvenFrom = Math.min(originProvenFrom ?? Infinity, newest[0].first);
    queueOriginWindows(newest);
  }
  if ([...pendingRequests.values()].some(p => p.requestPrefix === ORIGIN_REFRESH)) { originRefreshAgain = true; return; }
  readNextOriginWindow();
}

function readNextOriginWindow() {
  originInFlight = undefined;
  if (!assistantInventory || !voiceTransportSnapshot().ready) return;
  if (!originQueue.length) return;
  if (originWait) return;
  // No room in this minute: the queue waits, colours unchanged.
  const id = assistantInventory.stream_id, now = Date.now();
  const recent = recentOlderReads(id), mine = recent.filter(read => read.origin);
  const free = Math.max(originHoldUntil,
    mine.length >= ORIGIN_OLDER_READS_PER_MINUTE ? mine[mine.length - ORIGIN_OLDER_READS_PER_MINUTE].at + OLDER_READ_WINDOW_MS : 0,
    recent.length >= OLDER_READS_PER_MINUTE ? recent[recent.length - OLDER_READS_PER_MINUTE].at + OLDER_READ_WINDOW_MS : 0);
  if (free > now) {
    // A trigger meanwhile queues its window and finds this wait, so the wait reads whatever is queued then;
    // a fence clears it with the queue.
    originWait = setTimeout(() => { originWait = undefined; readNextOriginWindow(); }, free - now);
    return;
  }
  originQueue.sort((x, y) => y.before - x.before);
  const window = originInFlight = originQueue.shift()!;
  const epoch = originEpoch;
  void sendCommand<void>({
    ...buildStreamEventsRequestPayload(assistantInventory.stream_id, window.before - window.first, 'focused-refetch'),
    before_daemon_seq:window.before,
  }, ORIGIN_REFRESH, {onDispatched: key => {
    const pending = pendingRequests.get(key)!;
    pending.assistantOrigins = originRead();
    pending.streamEventsBefore = window.before;
    pending.streamEventsFirst = window.first;
  }}).catch(error => {
    if (epoch !== originEpoch || !assistantInventory || !voiceTransportSnapshot().ready) return;
    // The limit emptied the answer: a pause, not a failed proof. The window waits for a later minute a fixed
    // number of times; then it keeps its colours and is read again at the next trigger.
    if (error instanceof Error && error.message === ORIGIN_LIMITED) {
      if ((window.tries ?? 0) + 1 < ORIGIN_LIMITED_TRIES) {
        originHoldUntil = Date.now() + OLDER_READ_WINDOW_MS;
        queueOriginWindows([{ ...window, tries: (window.tries ?? 0) + 1 }]);
      } else originLimited.push({ first: window.first, before: window.before });
    }
  }).finally(() => {
    // A close or a retirement fenced this read and emptied the queue; a trigger asked for the next one.
    if (!originRefreshAgain && epoch !== originEpoch) return;
    originRefreshAgain = false;
    readNextOriginWindow();
  });
}

// The window's loaded rows the answer does not name lose their colour, as a
// refreshed row without evidence does.
function originWindowPage(id: string, first: number, before: number, answered: PentacleEvent[]) {
  const events = answered.filter(e => e.daemon_seq >= first && e.daemon_seq < before);
  const named = new Set(events.map(e => `${e.daemon_seq}|${e.kind}|${e.message_id}`));
  // Absence in a complete page withdraws a held label. Send only the
  // identity to the origin reducer, never evidence from the local row.
  const unnamed = originRows(id).filter(({event, seq}) => seq >= first && seq < before &&
    !named.has(`${seq}|${event.kind}|${event.message_id}`))
    .map(({event, seq}) => ({...event, daemon_seq:seq, client_origin:false, raw:undefined}));
  return [...events, ...unnamed];
}

function buildStreamEventsRequestPayload(
  streamId: string,
  limit: number | undefined,
  purpose: StreamEventsRequestPurpose,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    type: 'request_stream_events',
    stream_id: streamId,
    chunk_limit: STREAM_EVENTS_CHUNK_LIMIT,
    order: 'newest_first',
  };
  if (assistantInventory?.stream_id === streamId && purpose !== 'manual' && voiceTransportSnapshot().ready)
    payload.include_thread_origins = true;
  if (typeof limit === 'number' && limit >= 0) {
    payload.limit = limit;
  }
  const resumeBefore = purpose === 'older-page'
    ? streamEventsResumeBeforeByStream.get(streamId)
    : undefined;
  if (resumeBefore !== undefined) {
    payload.before_daemon_seq = resumeBefore;
  }
  return payload;
}

function scheduleStreamEventsTailCatchUp(streamId: string, entrySource?: StreamOpenEntrySource) {
  const trimmed = String(streamId || '').trim();
  if (!trimmed) return;
  setTimeout(() => {
    if (subscribers <= 0) return;
    void requestStreamEvents(trimmed, FOCUSED_STREAM_REFETCH_LIMIT, {
      purpose: 'freshness-guard',
      entrySource: entrySource ?? streamOpenEntrySources.get(trimmed),
    }).catch(() => undefined);
  }, 0);
}

function scheduleOptimisticReconcileCatchUp(requestId: string) {
  const optimisticId = state.optimisticByRequestId?.[requestId];
  if (!optimisticId) return;
  const streamId = state.optimisticSends?.[optimisticId]?.stream_id;
  if (!streamId) return;
  scheduleStreamEventsTailCatchUp(streamId);
}

function queueSendReceiptQuery(requestId: string) {
  const optimisticId = state.optimisticByRequestId?.[requestId];
  const send = optimisticId ? state.optimisticSends?.[optimisticId] : undefined;
  if (!send || isVoiceOwnedSend(send) || !['queued', 'dispatched', 'indeterminate'].includes(send.status)) return;
  enqueueReceiptLookup({toStreamId:send.stream_id, requestId:send.request_id});
}
function enqueueReceiptLookup(lookup: SendReceiptLookup) {
  if (
    receiptQueryInFlight?.requestId === lookup.requestId ||
    queuedReceiptQueries.some((item) => item.requestId === lookup.requestId)
  ) return;
  queuedReceiptQueries.push(lookup);
  drainReceiptQueryQueue();
}

function drainReceiptQueryQueue() {
  if (receiptQueryInFlight || !ws || ws.readyState !== WebSocket.OPEN) return;
  const lookup = queuedReceiptQueries.shift();
  if (!lookup) return;
  if (lookup.originalRequest && (!activeVoiceIntent(lookup.requestId) || !voiceTransportSnapshot().ready)) {
    const intent = voiceIntents.get(lookup.requestId)?.intent;
    if (intent) voiceReceiptWaiters.get(lookup.requestId)?.finish(voiceUnknown(intent));
    else drainReceiptQueryQueue();
    return;
  }
  receiptQueryInFlight = lookup;
  try {
    ws.send(JSON.stringify({
      type: 'send.receipt.get',
      to_stream_id: lookup.toStreamId,
      request_id: lookup.requestId,
      ...(lookup.originalRequest ? { original_request: lookup.originalRequest } : {}),
    }));
  } catch {
    receiptQueryInFlight = null;
    lookup.finishVideo?.('unknown');
  }
}

function reconcilePendingSendReceipts() {
  for (const send of Object.values(state.optimisticSends ?? {})) {
    queueSendReceiptQuery(send.request_id);
  }
}

// Written on an earlier connection, no receipt and not in the chat's history: the service does not know the text, so it asks.
function failUnknownTexts(evidence: Set<string>, id: string) {
  evidence.add(id);
  for (const row of Object.values(state.optimisticSends ?? {})) {
    if (['dispatched', 'indeterminate'].includes(row.status) && withoutReceipt.has(row.request_id) && historyRead.has(row.stream_id)
      && !attempted.has(row.request_id) && isPlainText(row) && !savedAnswerOf(row)) markOptimisticFailed(row.optimistic_id, DELIVERY_UNCONFIRMED);
  }
}

/** Delivered while its chat was missing from the list: no row is there to take the saved entry with it. */
function retireLandedPhoto(requestId: string) {
  if (!requestId.startsWith('photo-') || state.optimisticByRequestId?.[requestId]) return;
  const saved = outboxStore.snapshot().entries.find(e => e.kind === 'photo' && e.frame.request_id === requestId);
  if (saved) void outboxStore.remove(saved.id).catch(() => undefined);
}
function applyDurableSendReceipt(
  receipt: Record<string, unknown>,
  lookup: SendReceiptLookup,
  event?: PentacleEvent,
) {
  if (activeVoiceIntent(lookup.requestId)) {
    if (receipt.request_id !== lookup.requestId || receipt.to_stream_id !== lookup.toStreamId) return false;
    return applyVoiceSendFrame(receipt, 'receipt');
  }
  const requestId = String(receipt.request_id || '').trim();
  const toStreamId = String(receipt.to_stream_id || '').trim();
  if (requestId !== lookup.requestId || toStreamId !== lookup.toStreamId) return false;
  if (String(receipt.state || receipt.receipt_state || '') === 'landed') retireLandedPhoto(requestId);
  const optimisticId = state.optimisticByRequestId?.[requestId];
  const send = optimisticId ? state.optimisticSends?.[optimisticId] : undefined;
  const receiptState = String(receipt.state || receipt.receipt_state || '');
  // The old agent may have closed. Its thread still has the saved request.
  if (!optimisticId || !send) {
    const saved = outboxStore.snapshot().entries.find(e => e.kind === 'text' && e.registration
      && e.frame.request_id === requestId && e.streamId === toStreamId);
    if (saved?.kind !== 'text' || saved.unsent) return false;
    if (receiptState === 'landed') void outboxStore.remove(saved.id).catch(() => undefined);
    else if (receiptState === 'not_landed') void outboxStore.update(saved.id, e =>
      e.kind !== 'text' || e.frame.request_id !== requestId ? e : {...e, unsent:true, error:'not_landed'}).catch(() => undefined);
    else return false;
    return true;
  }
  if (send.stream_id !== toStreamId) return false;

  const acceptance = sendAcceptanceFromFrame(receipt);
  if (receiptState === 'landed') {
    // Check delivery is itself the person's explicit request to settle the old row.
    if (!event && !lookup.handoff && handleLateTextProof(requestId, receipt)) return true;
    const acceptedState = recordOptimisticSendAcceptanceByRequestId(state, requestId, { ...acceptance, ...providerQueueAcceptance(receipt) });
    setState(event
      ? reconcileOptimisticSendWithServerEvent(acceptedState, optimisticId, event)
      : markOptimisticAckedByRequestId(acceptedState, requestId, Date.now()));
    if (send.status !== 'acked') {
      logOptimisticReconciled(optimisticId, event, send.created_at, send.stream_id);
    }
    const settled = settlePendingRequest(requestId);
    settled?.resolve(true);
    return true;
  }
  if (receiptState === 'not_landed') {
    const acceptedState = recordOptimisticSendAcceptanceByRequestId(state, requestId, acceptance);
    unansweredWrites.set(optimisticId, 0);
    rememberRefusal(requestId);
    setState(markOptimisticFailedByRequestId(
      acceptedState,
      requestId,
      agentChangedRefusal(receipt.reason, registeredSends.has(optimisticId)) ? 'not_landed'
        : String(receipt.reason || receipt.delivery || 'not_landed'),
      Date.now(),
    ));
    return true;
  }
  if (receiptState === 'accepted' || isCommittedPendingSendFrame(receipt)) {
    if (!canApplyPendingSendFrame(requestId, receipt)) return false;
    const acceptedState = recordOptimisticSendAcceptanceByRequestId(state, requestId, acceptance);
    setState(withApprovalPromptWaiting(
      markOptimisticIndeterminateByRequestId(acceptedState, requestId, Date.now()),
      requestId,
      receipt,
    ));
    return true;
  }
  return false;
}

export async function spawnPentacleSession(args: {
  host: string;
  provider: 'claude' | 'codex';
}) {
  return sendCommand<PentacleSessionSummary>(
    { type: 'spawn', host: args.host, provider: args.provider },
    'spawn',
  );
}

type SpawnRpcDispatchHooks = {
  onDispatched?: (requestId: string, generation: number) => void;
  onSocketSent?: (requestId: string, generation: number) => void;
};

export function getSpawnCatalog(options: SpawnRpcDispatchHooks = {}) {
  return sendCommand<SpawnCatalog>(
    // The service offers this build Claude, Codex and each provider named here.
    { type: 'spawn_catalog_get', accept_providers: [...SPAWN_PROVIDERS] },
    'spawn_catalog_get',
    options,
  );
}

// Short, because the sheet waits on it before Start; the daemon answers from its own store.
const ACCOUNT_STATUS_TIMEOUT_MS = 10_000;

export function getAccountStatus() {
  return sendCommand<AccountStatus>(
    { type: 'account', action: 'status' },
    'account-status',
    { timeoutMs: ACCOUNT_STATUS_TIMEOUT_MS },
  );
}

export function spawnPentacleSessionV2(args: {
  host: string;
  provider: SpawnProvider;
  model: string;
  effort: string;
  spawnProfile: 'desktop_manual';
  catalogVersion: string;
  resolutionSource: 'profile_default' | 'explicit_override';
  // Optional provider account alias. Omitted means the host's saved default; the daemon never
  // falls back to another account, so the key is left off the wire unless one is chosen.
  account?: string;
  // Optional. Objectives are a child-agent concept surfaced on the parent's status-card
  // roster; a top-level operator spawn carries none, so the daemon derives it (as it does
  // for desktop spawns, which never send one). When omitted the `objective` key is left off
  // the wire entirely — presence of the key, not its value, puts the daemon on its strict
  // branch. A caller that passes a non-empty objective (harness/child use) has it validated
  // and sent unchanged.
  objective?: string;
  // Optional D2 watch opt-out. Omitted by default (watch enabled at bounce B); there is no
  // mobile watch UI, but the field is carried consistently when a caller sets it.
  no_watch?: boolean;
  // One operator intent to start a chat. chat_streamd claims it, waits out an in-flight
  // duplicate, and replays the original spawn.ok, so retries and racing taps collapse onto
  // one session. public behavior contract.
  idempotencyKey?: string;
  onDispatched?: (requestId: string, generation: number) => void;
  onSocketSent?: (requestId: string, generation: number) => void;
}) {
  return sendCommand<SpawnSessionV2Result>({
    type: 'spawn',
    schema: 'SpawnRequestV2',
    host: args.host,
    provider: args.provider,
    model: args.model,
    effort: args.effort,
    spawn_profile: args.spawnProfile,
    catalog_version: args.catalogVersion,
    resolution_source: args.resolutionSource,
    ...(args.account ? { account: args.account } : {}),
    // Omit the key entirely when there is no objective (not `objective: ''`), so the daemon
    // takes its derived branch instead of the strict branch that key-presence triggers.
    ...(args.objective ? { objective: args.objective } : {}),
    ...(args.no_watch ? { no_watch: true } : {}),
    ...(args.idempotencyKey ? { idempotency_key: args.idempotencyKey } : {}),
  }, 'spawn.v2', {
    onDispatched: args.onDispatched,
    onSocketSent: args.onSocketSent,
  });
}

// On-demand fetch for a single stream's recent events. The hello-snapshot
// is delivered in summary mode (no events bundle), so transcripts call
// this when they mount to populate history. Idempotent at the caller
// site: the session screen skips the call if local state already has
// events for the stream. Spec:
// public behavior contract.
export function requestStreamEvents(
  streamId: string,
  limit?: number,
  options: StreamEventsRequestOptions = {},
): Promise<PentacleEvent[]> {
  const profile = state.homeProfile;
  const purpose = options.purpose;
  if (!profile || streamId !== getAssistantStreamId() || options.background
      || (purpose !== 'older-page' && purpose !== 'mount-fetch')) {
    return requestStreamEventsPage(streamId, limit, options);
  }
  const reader = homeReader(profile);
  const before = purpose === 'older-page' ? streamEventsResumeBeforeByStream.get(streamId) : undefined;
  return requestStreamEventsPage(streamId, limit, options).then(page =>
    visibleHomePage(reader, streamId, limit, options, page, before));
}

function homeReader(profile: NonNullable<PhoneState['homeProfile']>) {
  const generation = currentSocketGeneration;
  const scope = voiceScopeGeneration;
  const identity = assistantHomeIdentity();
  return () => scope === voiceScopeGeneration && generation === currentSocketGeneration
    && identity === assistantHomeIdentity() && state.homeProfile?.name === profile.name;
}

// Only a named reader needs to cross a page entirely for someone else.
// Retain the shared cursor and stop if another read or identity takes over.
async function visibleHomePage(
  current: () => boolean, streamId: string, limit: number | undefined, options: StreamEventsRequestOptions,
  page: PentacleEvent[], before?: number,
): Promise<PentacleEvent[]> {
  while (current()) {
    // First input can arrive on this connection while a page is in flight.
    const profile = state.homeProfile!;
    const visible = page.filter(row => showHomeEvent(profile, row));
    if (visible.length || !page.length || !canRequestOlderStreamEventsPage(streamId)) return visible;
    const cursor = streamEventsResumeBeforeByStream.get(streamId);
    if (cursor === undefined || (before !== undefined && cursor >= before)) break;
    before = cursor;
    const pause = olderReadRoomIn(streamId);
    if (pause) await new Promise<void>(resolve => setTimeout(resolve, pause));
    if (!current() || cursor !== streamEventsResumeBeforeByStream.get(streamId)) break;
    page = await requestStreamEventsPage(streamId, limit, { ...options, purpose: 'older-page' });
  }
  return [];
}

async function requestStreamEventsPage(
  streamId: string,
  limit: number | undefined,
  options: StreamEventsRequestOptions,
): Promise<PentacleEvent[]> {
  const trimmed = String(streamId || '').trim();
  if (!trimmed) return [];
  const purpose = options.purpose || 'manual';
  const inFlight = coalescableStreamEventsInFlight(trimmed, purpose, limit);
  if (inFlight) {
    if (!options.background) inFlight.background = false;
    emitIntentPrefetchTelemetry(MOBILE_TELEMETRY_EVENTS.INTENT_PREFETCH_COALESCED, {
      stream_id: trimmed,
      entry_source: options.entrySource ?? inFlight.entrySource ?? null,
      requested_purpose: purpose,
      coalesced_with: inFlight.purpose,
      in_flight_limit: inFlight.limit ?? null,
      requested_limit: limit ?? null,
    });
    return inFlight.promise;
  }
  const sharedTail = sharedFocusedTail(trimmed, purpose, limit);
  if (sharedTail) {
    const cold = !state.homeProfile && !options.background ? sharedTail.homeMount : undefined;
    return sharedTail.promise.then(events => {
      const page = newestEvents(events, limit!);
      return cold?.reader ? visibleHomePage(cold.reader, trimmed, limit, options, page) : page;
    });
  }
  if (
    process.env.EXPO_PUBLIC_HARNESS === '1' &&
    harnessRuntime.hasAction('fail_next_history_fetch') &&
    purpose === 'mount-fetch' &&
    !harnessForcedHistoryFetchFailureIssued
  ) {
    harnessForcedHistoryFetchFailureIssued = true;
    return Promise.reject(new Error('harness forced request_stream_events failure'));
  }
  const payload = buildStreamEventsRequestPayload(trimmed, limit, purpose);
  const inFlightKey = streamEventsInFlightKey(trimmed, purpose);
  const sendWindow = (repeat: boolean): Promise<PentacleEvent[]> => sendCommand<PentacleEvent[]>(payload, 'request_stream_events', {
    onDispatched: (requestId, generation) => {
      const pending = pendingRequests.get(requestId);
      if (!pending) return;
      const window = streamEventsWindowForPurpose(purpose);
      const before = Number.isFinite(Number(payload.before_daemon_seq))
        ? Number(payload.before_daemon_seq)
        : null;
      if (payload.include_thread_origins) {
        pending.assistantOrigins = originRead();
        if (!repeat) pending.repeatPairedPage = () => sendWindow(true);
      }
      else if (purpose !== 'manual' && sendInventoryGeneration !== currentSocketGeneration)
        pending.awaitingAssistantInventory = true;
      pending.streamEventsStreamId = trimmed;
      const asked = state.sessions.find((session) => session.stream_id === trimmed);
      pending.streamEventsSessionGeneration = asked?.session_generation;
      pending.streamEventsUnlisted = !asked;
      pending.streamEventsPurpose = purpose;
      pending.streamEventsWindow = window;
      pending.streamEventsLimit = limit;
      if (!Object.prototype.hasOwnProperty.call(payload, 'before_daemon_seq') && !chatRun(trimmed).undecided) {
        storeQueuedLiveRows(trimmed);
        pending.streamEventsNumber = chatRun(trimmed).newest;
      }
      pending.streamEventsBefore = before;
      pending.streamEventsCuts = chatRun(trimmed).cuts;
      pending.streamEventsEntrySource = options.entrySource;
      pending.streamEventsHadResumeCursor = Object.prototype.hasOwnProperty.call(payload, 'before_daemon_seq');
      const priorToken = state.eventBucketsByStream?.[trimmed]?.requestsByWindow?.[window]?.token;
      if (priorToken && priorToken !== requestId) {
        const prior = settlePendingRequest(priorToken);
        prior?.reject(new Error('Pentacle stream events request superseded'));
      }
      const existingCoverage = state.eventBucketsByStream?.[trimmed]?.coverageByWindow?.[window];
      const coverage = existingCoverage ? {
        ...existingCoverage,
        complete: false,
        authoritativeZero: false,
        freshUntil: undefined,
      } : undefined;
      setState(mutatePentacleEventBuckets(state, {
        type: 'set-request-window',
        streamId: trimmed,
        window,
        request: {
          token: requestId,
          purpose,
          window,
          generation,
          limit,
          before,
          status: purpose === 'prefetch' ? 'prefetching' : 'loading',
        },
        coverage,
        replaceCoverage: true,
      }));
    },
  });
  const promise = sendWindow(false)
    .finally(() => {
      const ownsInFlight = streamEventsInFlight.get(inFlightKey)?.promise === promise;
      if (ownsInFlight) {
        streamEventsInFlight.delete(inFlightKey);
      }
    });
  streamEventsInFlight.set(inFlightKey, {
    promise,
    limit,
    purpose,
    entrySource: options.entrySource,
    background: options.background,
  });
  return promise;
}

// The Scheduled screen may pause, resume and edit a recurring rule; create, run and delete stay on the CLI.
function recurringCommand(verb: 'pause' | 'resume' | 'update', recurringId: string, fields: Record<string, unknown> = {}) {
  return sendCommand<{ recurring?: RecurringRule }>(
    { type: `schedule.recurring.${verb}`, recurring_id: recurringId, ...fields }, 'schedule',
  );
}
export const pauseRecurringSchedule = (recurringId: string) => recurringCommand('pause', recurringId);
export const resumeRecurringSchedule = (recurringId: string) => recurringCommand('resume', recurringId);
export const updateRecurringSchedule = (recurringId: string, edit: RecurringEdit) => recurringCommand('update', recurringId, edit);

/** The generation of this connection once its snapshot advertised the feed, otherwise null. */
export function laneUpdatesConnection(): number | null {
  return state.connected && state.workLaneUpdatesSupported === true && laneUpdatesConfirmedGeneration === currentSocketGeneration
    ? currentSocketGeneration : null;
}
export function useLaneUpdatesConnection(): number | null {
  return useSyncExternalStore(subscribePentacleStream, laneUpdatesConnection, () => null);
}
/** Feed requests bound to one account scope. The same account always gets the same pair, across reconnects. */
let laneUpdatesBound: { account: number; feed: ReturnType<typeof accountLaneFeed> } | undefined;
export function laneUpdatesFor(account: number) {
  if (laneUpdatesBound?.account !== account) {
    laneUpdatesBound = { account, feed: accountLaneFeed(account, () => voiceScopeGeneration, requestWorkLaneUpdates, requestWorkLaneUpdatesSeen) };
  }
  return laneUpdatesBound.feed;
}
/** Moves with a credential or endpoint change, never with a reconnect. */
export function useAccountScope(): number {
  return useSyncExternalStore(subscribeVoiceTransport, () => voiceTransportSnapshot().scopeGeneration, () => 0);
}
/** Feed RPCs are never sent until this connection advertises the contract. */
function laneUpdatesCommand(request: WorkLaneUpdatesRequest, prefix: string): Promise<WorkLaneUpdatesReply> {
  if (laneUpdatesConnection() === null) return Promise.reject(new Error('Lane updates unavailable'));
  if (!parseWorkLaneUpdatesRequest(request)) return Promise.reject(new Error('Invalid lane updates request'));
  return sendCommand<Record<string, unknown>>(request, prefix).then(raw => {
    const result = parseWorkLaneUpdatesReply(raw);
    if (!result) throw new Error('Invalid lane updates reply');
    return result;
  });
}
export function requestWorkLaneUpdates(request: Extract<WorkLaneUpdatesRequest, { type: 'work_lanes.updates' }>): Promise<WorkLaneUpdatesReply> {
  return laneUpdatesCommand(request, 'work_lanes_updates');
}
export function requestWorkLaneUpdatesSeen(request: Extract<WorkLaneUpdatesRequest, { type: 'work_lanes.updates.seen' }>): Promise<WorkLaneUpdatesReply> {
  return laneUpdatesCommand(request, 'work_lanes_updates_seen');
}

/** Read-only full lane projection and audit log; never writes chat or session state. */
export function requestWorkLaneShow(laneId: string, options: import('pentacle-chat-core').WorkLaneShowOptions = {}): Promise<import('pentacle-chat-core').WorkLaneShow> {
  const lane_id = String(laneId || '').trim();
  if (!lane_id) return Promise.reject(Object.assign(new Error('Lane details need a lane id'), { errorCode: 'invalid_lane_id' }));
  // The service refuses slices beside any cursor or filter key, even a null one: they go only on a first unfiltered page.
  const withSlices = options.with_slices === true && options.members_after == null && options.goal_id == null;
  return sendCommand<Record<string, unknown>>({ type: 'work_lanes.show', lane_id,
    ...(options.members_limit !== undefined ? { members_limit: options.members_limit } : {}),
    ...(withSlices ? { with_slices: true } : {
      ...(options.members_after !== undefined ? { members_after: options.members_after } : {}),
      ...(options.goal_id !== undefined ? { goal_id: options.goal_id } : {}),
    }),
  }, 'work_lanes_show')
    .then((reply) => {
      const result = parseWorkLaneShow(reply);
      if (!result || result.lane_id !== lane_id) {
        throw Object.assign(new Error('Invalid lane details response'), { errorCode: 'invalid_response' });
      }
      emitHarnessUiTrace('work_lanes_show', {
        lane_id,
        status: 'ok',
        members: result.members.length,
        events: Array.isArray(reply.events) ? reply.events.length : 0,
        updates: result.updates.length,
      });
      return result;
    })
    .catch((failure: unknown) => {
      const error = failure instanceof Error ? failure : new Error(String(failure));
      const timeout = error.message === 'Pentacle command timed out';
      const errorCode = (error as Error & { errorCode?: string }).errorCode
        ?? (timeout ? 'request_timeout' : 'work_lanes_show_failed');
      emitHarnessUiTrace('work_lanes_show', {
        lane_id, status: timeout ? 'timeout' : 'error', error_code: errorCode,
        members: 0, events: 0, updates: 0,
      });
      throw Object.assign(error, { errorCode });
    });
}

const STATUS_LOG_READ = 'inspect_stream';
/** The whole update log of one chat, oldest first: its session row carries only the newest updates. */
export async function requestStatusLog(streamId: string): Promise<{ ts: string; text: string }[]> {
  const reply = await sendCommand<{ stream_id?: unknown; session?: { status_card?: { updates?: unknown } | null } | null }>(
    { type: 'inspect_stream', stream_id: streamId, event_tail: 0 }, STATUS_LOG_READ);
  const updates = reply.session?.status_card?.updates;
  if (reply.stream_id !== streamId || !Array.isArray(updates)) throw new Error('Invalid update log response');
  return updates;
}

type OptimisticReplyMetadata = {
  replyToMessageId?: string;
  replyToQuestionId?: string;
};

export function appendOptimisticUserMessage(
  streamId: string,
  text: string,
  // A1 (photo/camera send): a photo-only message has empty text but ≥1 staged
  // image, so it must still produce an optimistic row. Caller passes true when
  // attachments accompany the send to bypass the empty-text guard.
  attachmentsOrHasAttachments: ChatAttachment[] | boolean = false,
  replyMetadata?: OptimisticReplyMetadata,
  options: { queued?: boolean; steer?: boolean; registration?: ChatRegistration } = {},
) {
  const attachments = Array.isArray(attachmentsOrHasAttachments) ? attachmentsOrHasAttachments : undefined;
  const hasAttachments = Array.isArray(attachmentsOrHasAttachments)
    ? attachmentsOrHasAttachments.length > 0
    : attachmentsOrHasAttachments;
  const trimmed = String(text || '').trim();
  if (!streamId || (!trimmed && !hasAttachments)) return '';

  const now = Date.now();
  const optimistic_id = nextOptimisticId(streamId);
  const request_id = requestId('send');
  logTelemetry(TELEMETRY_EVENTS.CHAT_COMPOSE_OPTIMISTIC_INSERT, {
    optimistic_id,
    stream_id: streamId,
  });
  if (options.registration) registeredSends.set(optimistic_id, { binding: { ...options.registration }, scope: voiceScopeGeneration });
  const row = {
    streamId,
    text: trimmed,
    optimisticId: optimistic_id,
    requestId: request_id,
    createdAt: now,
    ...(attachments?.length ? { attachments } : {}),
    ...(replyMetadata?.replyToMessageId ? { replyToMessageId: replyMetadata.replyToMessageId } : {}),
    ...(replyMetadata?.replyToQuestionId ? { replyToQuestionId: replyMetadata.replyToQuestionId } : {}),
  };
  setState(options.queued && !options.steer
    ? reduceEnqueueOptimisticMessage(state, { ...row, queuedAt: now })
    : reduceSendOptimisticMessage(state, {
      ...row, windowStartedAt: state.connected ? now : null, socketGeneration: currentSocketGeneration, beginTurn: !options.queued,
    }));
  return optimistic_id;
}

export function beginOptimisticQuestionAnswer(args: {
  streamId: string;
  text: string;
  notificationId?: string;
  questionId?: string;
}) {
  const optimisticId = appendOptimisticUserMessage(
    args.streamId,
    args.text,
    false,
    args.questionId ? { replyToQuestionId: args.questionId } : undefined,
  );
  if (!optimisticId) return '';
  optimisticQuestionAnswers.set(optimisticId, {
    ...(args.notificationId ? { notificationId: args.notificationId } : {}),
    ...(args.questionId ? { questionId: args.questionId } : {}),
  });
  const optimistic = state.optimisticSends?.[optimisticId];
  if (optimistic) {
    setState(markOptimisticDispatchedByRequestId(state, optimistic.request_id, Date.now(), currentSocketGeneration));
  }
  return optimisticId;
}

const ACTIVE_QUESTION_ANSWER_SEND_STATUSES = new Set(['queued', 'dispatched', 'acked', 'indeterminate']);

export type OptimisticQuestionAnswerIdentity = {
  notificationId: string;
  questionId?: string;
};

// Single-slot memo keyed on the optimisticSends reference. The selector runs
// per emit from two chat-list call sites and JSON.parses every send; under
// daemon-v2 load that is a hot path, and optimisticSends changes reference only
// when a send is added/updated by the reducer, so identity-keyed memoization is
// exact.
let optimisticIdentitiesCacheKey: PentacleStreamState['optimisticSends'] | undefined | null = null;
let optimisticIdentitiesCacheValue: OptimisticQuestionAnswerIdentity[] = [];

export function selectOptimisticQuestionAnswerIdentities(
  source: Pick<PentacleStreamState, 'optimisticSends'>,
): OptimisticQuestionAnswerIdentity[] {
  if (optimisticIdentitiesCacheKey !== null && source.optimisticSends === optimisticIdentitiesCacheKey) {
    return optimisticIdentitiesCacheValue;
  }
  const identities = new Map<string, OptimisticQuestionAnswerIdentity>();
  for (const send of Object.values(source.optimisticSends ?? {})) {
    if (!ACTIVE_QUESTION_ANSWER_SEND_STATUSES.has(send.status)) continue;
    try {
      const payload = JSON.parse(send.text) as {
        type?: unknown;
        notification_id?: unknown;
        question_id?: unknown;
      };
      if (payload.type !== 'notification.answer' || typeof payload.notification_id !== 'string' || !payload.notification_id) {
        continue;
      }
      const questionId = typeof payload.question_id === 'string' && payload.question_id
        ? payload.question_id
        : undefined;
      const key = `${payload.notification_id}\n${questionId ?? ''}`;
      identities.set(key, {
        notificationId: payload.notification_id,
        ...(questionId ? { questionId } : {}),
      });
    } catch {
      // Ordinary optimistic chat text is not JSON and cannot suppress a question.
    }
  }
  const result = [...identities.values()].sort((left, right) => (
    left.notificationId.localeCompare(right.notificationId) ||
    String(left.questionId ?? '').localeCompare(String(right.questionId ?? ''))
  ));
  optimisticIdentitiesCacheKey = source.optimisticSends ?? null;
  optimisticIdentitiesCacheValue = result;
  return result;
}

export function selectOptimisticQuestionNotificationIds(
  source: Pick<PentacleStreamState, 'optimisticSends'>,
): string[] {
  const notificationIds = new Set(selectOptimisticQuestionAnswerIdentities(source).map(
    (identity) => identity.notificationId,
  ));
  return [...notificationIds].sort();
}

export function queueOptimisticQuestionAnswer(optimisticId: string) {
  const optimistic = state.optimisticSends?.[optimisticId];
  if (!optimistic) return;
  const optimisticSends = {
    ...(state.optimisticSends ?? {}),
    [optimisticId]: { ...optimistic, status: 'queued' as const, dispatched_at: undefined },
  };
  let next: PentacleStreamState = { ...state, optimisticSends };
  if (next.workingByStream?.[optimistic.stream_id]?.optimisticId === optimisticId) {
    next = clearPentacleTurn(next, optimistic.stream_id);
  }
  setState(next);
}

export function discardOptimisticQuestionAnswer(optimisticId: string) {
  const optimistic = state.optimisticSends?.[optimisticId];
  if (!optimistic) return;
  optimisticQuestionAnswers.delete(optimisticId);
  let next = pruneOptimisticSend(state, optimisticId);
  next = mutatePentacleEventBuckets(next, {
    type: 'optimistic-remove',
    streamId: optimistic.stream_id,
    optimisticId,
  });
  if (next.workingByStream?.[optimistic.stream_id]?.optimisticId === optimisticId) {
    next = clearPentacleTurn(next, optimistic.stream_id);
  }
  setState(next);
}

/**
 * X on a failed text or photo message: delete the local copy at once (operator, 2026-11-15).
 * Pruning the optimistic row also drops its durable outbox entry (see setState).
 */
export async function discardFailedOptimisticSend(optimisticId: string): Promise<boolean> {
  const optimistic = state.optimisticSends?.[optimisticId];
  if (!optimistic || isVoiceOwnedSend(optimistic)
    || (optimistic.status !== 'failed' && !isApprovalPromptWaiting(optimistic))) return false;
  const removed = optimistic.request_id.startsWith('photo-')
    ? await discardPhotoOutbox(optimisticId, true)
    : (discardOptimisticQuestionAnswer(optimisticId), true);
  if (removed) restoreSummaryAfterDiscard(optimistic.stream_id, optimistic.text);
  return removed;
}
/** The chat summary still names the deleted text; point it back at the last remaining event
 *  so the session-summary fallback row cannot re-show the deleted message. */
function restoreSummaryAfterDiscard(streamId: string, text: string) {
  const session = state.sessions.find((item) => item.stream_id === streamId);
  if (!session || String(session.last_kind || '').toUpperCase() !== 'USER' || session.last_text !== text) return;
  const previous = peekEventsForStream(state, streamId).at(-1);
  setState({
    ...state,
    sessions: state.sessions.map((item) => item === session ? {
      ...item,
      last_text: previous?.text ?? '',
      last_kind: previous?.kind ?? '',
      last_event_at: previous?.timestamp ?? item.last_event_at,
    } : item),
  });
}

// Reducer-owned turn phase entry point. Synchronously appends the optimistic
// USER event AND sets workingByStream[streamId] = { phase: 'pending', ... }.
// The composer reads turn.phase !== 'idle' to gate the send button; the
// dock appears immediately because 'pending' counts as isWorking.
//
// Rejected (no-op + warn telemetry) if called while a turn is in flight.
// Defense in depth: the screen also disables the send button on non-idle phase
// per Stage 4. Returns the optimistic_id on success, '' on reject.
export function sendTurn(
  streamId: string,
  text: string,
  attachments?: ChatAttachment[],
  replyMetadata?: OptimisticReplyMetadata,
  registration?: ChatRegistration,
) {
  const trimmed = String(text || '').trim();
  const hasAttachments = (attachments?.length ?? 0) > 0;
  if (!streamId || (!trimmed && !hasAttachments)) return '';

  const currentTurn = state.workingByStream?.[streamId];
  if (currentTurn && currentTurn.phase !== 'idle') {
    logTelemetry(TELEMETRY_EVENTS.CHAT_SEND_WHILE_NOT_IDLE, {
      stream_id: streamId,
      phase: currentTurn.phase,
    });
    return '';
  }

  return appendOptimisticUserMessage(streamId, trimmed, attachments, replyMetadata, { registration });
}

// B1 (send-while-working queue): the user sent a message while a turn was already
// in flight. Unlike sendTurn this does NOT begin or replace the active local
// turn. It appends a queued optimistic row without the retired turn_queued hold;
// the screen dispatches that exact optimistic_id after payload readiness so the
// daemon/provider CLI owns native FIFO queueing. Returns the optimistic_id, or ''
// if nothing to enqueue.
export function enqueueTurn(
  streamId: string,
  text: string,
  attachments?: ChatAttachment[],
  replyMetadata?: OptimisticReplyMetadata,
  // Steer now: the row is a plain sent row (no queued marker) that the screen
  // sends directly with `urgent`, bypassing the held dispatcher.
  options: { steer?: boolean; registration?: ChatRegistration } = {},
) {
  return appendOptimisticUserMessage(streamId, text, attachments, replyMetadata, { ...options, queued: true });
}

// B1: dispatch a queued optimistic send on the wire by its optimistic_id — NOT by
// text-match like sendPentacleMessage, because several queued sends may share the
// same text and the text-match would target the wrong row. Reuses the queued
// send's request_id so the daemon ack reconciles it.
function sendPayloadForSession(
  session: PentacleSessionSummary,
  fields: {
    text: string;
    optimisticId?: string;
    attachments?: ChatAttachment[];
    replyToMessageId?: string;
    replyToQuestionId?: string;
    meta?: PentacleEvent['meta'];
    // Steer now: one guarded Escape before the message. First dispatch of an
    // agent-chat send only; held, retried and replayed sends never carry it.
    urgent?: boolean;
  },
): Record<string, unknown> {
  const meta = fields.meta ?? (fields.optimisticId ? peekEventsForStream(state, session.stream_id).find(event => event.optimistic_id === fields.optimisticId && event.client_origin)?.meta : undefined);
  const reply = {
    ...(meta ? { meta } : {}),
    ...(fields.replyToMessageId ? { reply_to_message_id: fields.replyToMessageId } : {}),
    ...(fields.replyToQuestionId ? { reply_to_question_id: fields.replyToQuestionId } : {}),
  };
  if (isPentacleAssistantCompositeSession(session)) {
    // The accepted composite wire uses the immutable logical input id as
    // msg_id. request_id is transport-attempt identity and may rotate on
    // retry; it is never used as the composite message identity.
    return {
      type: 'send',
      msg_id: fields.optimisticId,
      stream_id: session.stream_id,
      ...(session.capabilities?.thread_home_v2 === true ? { thread_home_v2: true } : {}),
      ...(session.capabilities?.protected_home_v1 === true ? { protected_home_v1: true } : {}),
      message: fields.text,
      ...(fields.attachments?.length ? { attachments: fields.attachments } : {}),
      ...reply,
    };
  }
  return {
    type: 'send',
    host: session.host,
    session_name: session.session_name,
    text: fields.text,
    ...(fields.attachments?.length ? { attachments: fields.attachments } : {}),
    optimistic_id: fields.optimisticId,
    ...(fields.urgent === true ? { urgent: true } : {}),
    ...reply,
  };
}

function dispatchHeldSend(
  optimisticId: string,
  session: PentacleSessionSummary,
  attachments?: ChatAttachment[],
  options: {
    retryOnOptimisticIdConflict?: boolean;
    retryTelemetry?: RetryTelemetryContext;
    blobMaxBytes?: number;
  } = {},
): Promise<boolean> {
  const optimistic = state.optimisticSends?.[optimisticId];
  if (!optimistic || isVoiceOwnedSend(optimistic)) return Promise.resolve(false);
  if (
    optimistic.status === 'failed' ||
    optimistic.status === 'cancelled' ||
    optimistic.status === 'returned_to_prompt'
  ) {
    return Promise.resolve(false);
  }
  queuedOptimisticDispatchRequests.add(optimisticId);
  return sendCommand<boolean>(
    sendPayloadForSession(session, {
      text: optimistic.text,
      optimisticId,
      attachments: attachments ?? optimistic.attachments,
      replyToMessageId: optimistic.reply_to_message_id,
      replyToQuestionId: optimistic.reply_to_question_id,
    }),
    'send',
    {
      requestId: optimistic.request_id,
      optimisticId,
      retryOnOptimisticIdConflict: options.retryOnOptimisticIdConflict,
      retryTelemetry: options.retryTelemetry,
      onDispatched: (sentRequestId, generation) => {
        queuedOptimisticDispatchRequests.delete(optimisticId);
        setState(markOptimisticDispatchedByRequestId(state, sentRequestId, Date.now(), generation));
      },
    },
  );
  // The RPC rejection alone is not proof of non-delivery. The connection close
  // path classifies the unconfirmed generation as visibly retryable; the flush
  // caller swallows this promise rejection because the row is the user signal.
}

// Native-queue send-while-working path: chat-core no longer marks optimistic
// rows turn_queued. Dispatch the specific just-enqueued rows after payload
// readiness and let the daemon/provider CLI preserve FIFO while the active turn
// continues.
export function dispatchQueuedSendsByOptimisticId(
  streamId: string,
  optimisticIds: string | string[],
) {
  if (!streamId) return;
  const requested = Array.isArray(optimisticIds) ? optimisticIds : [optimisticIds];
  const requestedIds = new Set(requested.filter(Boolean));
  if (requestedIds.size === 0) return;
  const session = state.sessions.find((item) => item.stream_id === streamId);
  if (!session) return;
  const queued = Object.values(state.optimisticSends ?? {})
    .filter((send) => (
      requestedIds.has(send.optimistic_id) && !isVoiceOwnedSend(send) &&
      send.stream_id === streamId &&
      send.status === 'queued'
    ))
    .sort((a, b) => (a.queued_at ?? a.created_at) - (b.queued_at ?? b.created_at));
  for (const send of queued) {
    void dispatchHeldSend(send.optimistic_id, session, send.attachments).catch(() => {
      // Confirmation lag is handled by reconcile/send.result; do not turn a
      // timeout into a local hard failure.
    });
  }
}

// B1 compatibility fallback: dispatch legacy turn_queued sends FIFO. The native
// path above handles newly queued rows by optimistic_id without requiring this
// retired hold marker.
export function flushQueuedSends(streamId: string) {
  if (!streamId) return;
  const held = Object.values(state.optimisticSends ?? {})
    .filter((send) => (
      send.stream_id === streamId && !isVoiceOwnedSend(send) &&
      send.turn_queued === true &&
      send.status !== 'failed' &&
      send.status !== 'cancelled' &&
      send.status !== 'returned_to_prompt'
    ))
    .sort((a, b) => (a.queued_at ?? a.created_at) - (b.queued_at ?? b.created_at));
  if (held.length === 0) return;
  const session = state.sessions.find((item) => item.stream_id === streamId);
  if (!session) return;
  setState(reduceActivateQueuedSends(state, held.map((send) => send.optimistic_id)));
  for (const send of held) {
    void dispatchHeldSend(send.optimistic_id, session, send.attachments).catch(() => {
      // markOptimisticFailed already flipped the row; swallow so the unhandled
      // rejection does not surface (the failed affordance is the user signal).
    });
  }
}

// Shared process-owned Stop/Send now budget. It survives screen remounts and
// phase churn, while provider-owned rows remain pending in the same lifetime.
const composerSendGenerations = new Map<string, string | null>();
// `sendNow` marks a budget that a row's Send now press created (not Stop). The version
// is kept in stream state so a mounted session screen re-renders when one appears or goes.
type ComposerQueueBudget = { generation: string; rows: Set<string>; sendNow?: true };
type ComposerInterrupt = { generation: string | undefined; turn: string; pending: boolean; retryable: boolean; promise: Promise<InterruptSendResult> };
const composerQueueBudgets = new Map<string, ComposerQueueBudget>();
const composerInterrupts = new Map<string, ComposerInterrupt>();
const COALESCED_INTERRUPT: InterruptSendResult = { interrupted: false, landed: false, confirm: 'coalesced', coalesced: true };

function providerQueueAcceptance(frame: Record<string, unknown>): PentacleSendAcceptance {
  const id = state.optimisticByRequestId?.[String(frame.request_id || '')];
  const row = id ? state.optimisticSends?.[id] : undefined;
  if (id && row && composerSendGenerations.get(id) !== (state.sessions.find(session => session.stream_id === row.stream_id)?.session_generation ?? null)) return {};
  const reason = String(frame.reason || '');
  return { provider_queued: frame.provider_queued === true || reason === 'provider_queued' || reason.endsWith(';provider_queued') };
}

function providerQueueRowPending(streamId: string, id: string, generation: string): boolean {
  const row = state.optimisticSends?.[id];
  return composerSendGenerations.get(id) === generation && !!row && !isVoiceOwnedSend(row)
    && row.stream_id === streamId && row.provider_queued === true
    && !['failed', 'cancelled', 'returned_to_prompt', 'echoed', 'reconciled'].includes(row.status);
}
function dropComposerQueueBudget(streamId: string, budget: ComposerQueueBudget) {
  composerQueueBudgets.delete(streamId);
  if (budget.sendNow) sendNowChanged = true;
}
function nextSendNowState(): SendNowStreamState {
  sendNowVersion += 1;
  return { ...state, sendNowVersion };
}
// Outside setState: a Send now budget was created or removed, so tell subscribers.
function announceSendNowChange() {
  setState(nextSendNowState());
}
function pruneComposerInterrupts() {
  for (const [streamId, budget] of composerQueueBudgets) {
    const session = state.sessions.find(item => item.stream_id === streamId);
    if (session?.session_generation !== budget.generation || (session as { status?: string }).status === 'closed') {
      dropComposerQueueBudget(streamId, budget);
      continue;
    }
    for (const id of budget.rows) if (!providerQueueRowPending(streamId, id, budget.generation)) budget.rows.delete(id);
    if (!budget.rows.size) dropComposerQueueBudget(streamId, budget);
  }
  for (const id of composerSendGenerations.keys()) if (!state.optimisticSends?.[id]) composerSendGenerations.delete(id);
  for (const [streamId, request] of composerInterrupts) {
    const session = state.sessions.find(item => item.stream_id === streamId);
    const turn = state.workingByStream?.[streamId];
    const idle = !session?.working && (!turn || turn.phase === 'idle');
    if (!session || (session as { status?: string }).status === 'closed' || session.session_generation !== request.generation
        || (!request.pending && !composerQueueBudgets.has(streamId) && idle)) composerInterrupts.delete(streamId);
  }
}
function composerTurnIdentity(streamId: string): string {
  const turn = state.workingByStream?.[streamId];
  return `${turn?.optimisticId ?? ''}:${turn?.sentAt ?? ''}`;
}
export function canSendQueuedNow(streamId: string, optimisticId: string): boolean {
  pruneComposerInterrupts();
  const session = state.sessions.find(item => item.stream_id === streamId);
  const generation = session?.session_generation;
  const row = state.optimisticSends?.[optimisticId];
  if (!state.connected || !session || (session as { status?: string }).status === 'closed' || session.session_kind === 'assistant_composite'
      || !generation || !providerQueueRowPending(streamId, optimisticId, generation) || row?.status === 'indeterminate') return false;
  const prior = composerInterrupts.get(streamId);
  return !composerQueueBudgets.has(streamId)
    && !(prior?.generation === generation && (prior.pending || (!prior.retryable && prior.turn === composerTurnIdentity(streamId))));
}
/** True while a row's Send now request covers it, so the row reads Sending until it lands. */
export function isQueuedSendNowPending(streamId: string, optimisticId: string): boolean {
  pruneComposerInterrupts();
  const budget = composerQueueBudgets.get(streamId);
  return !!budget?.sendNow && budget.rows.has(optimisticId)
    && providerQueueRowPending(streamId, optimisticId, budget.generation);
}
export function sendQueuedNow(streamId: string, optimisticId: string): Promise<InterruptSendResult> {
  // Re-read at press time. Never send text, rotate identities or change the queue.
  if (!canSendQueuedNow(streamId, optimisticId)) return Promise.resolve(COALESCED_INTERRUPT);
  return requestInterrupt(streamId, true);
}
export function interruptSend(streamId: string): Promise<InterruptSendResult> {
  return requestInterrupt(streamId, false);
}
function requestInterrupt(streamId: string, sendNow: boolean): Promise<InterruptSendResult> {
  pruneComposerInterrupts();
  const session = state.sessions.find(item => item.stream_id === streamId);
  if (!session || (session as { status?: string }).status === 'closed' || session.session_kind === 'assistant_composite') return Promise.reject(new Error('No agent session for interrupt'));
  const generation = session.session_generation;
  const turn = composerTurnIdentity(streamId);
  const prior = composerInterrupts.get(streamId);
  if (composerQueueBudgets.has(streamId)) return Promise.resolve(COALESCED_INTERRUPT);
  if (prior && prior.generation === generation && (prior.pending || (prior.turn === turn && !prior.retryable))) return prior.promise;
  const rows = generation ? Object.keys(state.optimisticSends ?? {}).filter(id => providerQueueRowPending(streamId, id, generation)) : [];
  const budget: ComposerQueueBudget | undefined = generation && rows.length
    ? { generation, rows: new Set(rows), ...(sendNow ? { sendNow: true as const } : {}) } : undefined;
  if (budget) composerQueueBudgets.set(streamId, budget);
  const request: ComposerInterrupt = { generation, turn, pending: true, retryable: false, promise: undefined as unknown as Promise<InterruptSendResult> };
  composerInterrupts.set(streamId, request);
  const rearm = () => {
    if (composerInterrupts.get(streamId) !== request) return;
    request.retryable = true;
    if (composerQueueBudgets.get(streamId) === budget) {
      composerQueueBudgets.delete(streamId);
      if (budget?.sendNow) announceSendNowChange();
    }
  };
  if (budget?.sendNow) announceSendNowChange();
  request.promise = sendCommand<InterruptSendResult>(
    { type: 'send.interrupt', host: session.host, session_name: session.session_name,
      ...(generation ? { expected_session_generation: generation } : {}) }, 'send.interrupt',
  ).then(result => {
    request.pending = false;
    if (result.confirm === 'pane_unavailable' || result.confirm === 'not_working') rearm();
    logTelemetry(MOBILE_TELEMETRY_EVENTS.COMPOSER_INTERRUPT as Parameters<typeof logTelemetry>[0], { subsystem: 'composer', bug_ref: 'composer_send_default_queue_state_2026_10', stream_id: streamId, confirm: result.confirm, queued_count: rows.length });
    return result;
  }, error => {
    request.pending = false;
    // Only this sendCommand precondition proves no frame left the client.
    // Disconnects, timeouts and unknown transport errors may follow a delivered
    // Escape; retain its budget until provider rows process or generation ends.
    if (error instanceof Error && error.message === NOT_CONNECTED) rearm();
    throw error;
  });
  return request.promise;
}

export function markOptimisticFailed(optimistic_id: string, reason = 'send_error') {
  const optimistic = state.optimisticSends?.[optimistic_id];
  if (!optimistic || optimistic.status === 'failed') return;
  logTelemetry(TELEMETRY_EVENTS.CHAT_COMPOSE_OPTIMISTIC_FAILED, {
    optimistic_id,
    stream_id: optimistic.stream_id,
    reason,
  });
  setState(markOptimisticFailedByOptimisticId(state, optimistic_id, reason));
}

// Explicit Retry also drives the existing connection owner: a retained upload
// must not wait on passive reconnect backoff after the link has recovered.
// Undispatched failures stay retryable; possibly dispatched sends retain the
// existing receipt reconciliation and logical-send identity.
function waitForRetryConnection(optimisticId: string, sendRequestId: string): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (ready: boolean) => {
      clearTimeout(timeout);
      listeners.delete(observe);
      resolve(ready);
    };
    const observe = () => {
      const row = state.optimisticSends?.[optimisticId];
      if (!subscribers || !row || row.request_id !== sendRequestId || row.status !== 'dispatched') {
        finish(false);
      } else if (state.connected && ws?.readyState === WebSocket.OPEN && serviceAccepted()
        && (row.origin_generation === undefined && !isHomeReply(row) || sendInventoryGeneration === currentSocketGeneration)) {
        finish(true);
      }
    };
    // This bounds one deliberate attempt; connect() still owns every socket
    // and reconnect timer. Repeated taps cannot re-arm a dispatched row.
    const timeout = setTimeout(() => finish(false), 15_000);
    listeners.add(observe);
    connect();
    observe();
  });
}

// One Retry of a photo at a time. A second tap shares it until it is settled, also while the row still shows the failure.
const photoRetries = new Map<string, Promise<boolean>>();
export function retryOptimisticSend(optimisticId: string): Promise<boolean> {
  if (returningSends.has(optimisticId) || handedBack.get(optimisticId) === voiceScopeGeneration) return Promise.resolve(false);
  const running = photoRetries.get(optimisticId);
  if (running) return running;
  const retry = retryFailedSend(optimisticId);
  if (!state.optimisticSends?.[optimisticId]?.request_id.startsWith('photo-')) return retry;
  const shared = retry.finally(() => { photoRetries.delete(optimisticId); });
  photoRetries.set(optimisticId, shared);
  return shared;
}
async function retryFailedSend(optimisticId: string): Promise<boolean> {
  const optimistic = state.optimisticSends?.[optimisticId];
  if (!optimistic || isVoiceOwnedSend(optimistic) || optimistic.status !== 'failed') return false;
  if (optimistic.request_id.startsWith('photo-')) {
    let saved = outboxStore.snapshot().entries.find(e => e.kind === 'photo' && e.frame.request_id === optimistic.request_id); if (saved?.kind !== 'photo') return false;
    let failure = saved.error ?? (saved.registration ? optimistic.failure_reason : undefined);
    if (saved.committed && !saved.mandateFailed) {
      const status = await getOutboundOperation(saved.operationId);
      if (status.state !== 'failed') { queueSendReceiptQuery(String(saved.frame.request_id)); return false; }
      failure = String(status.milestones.server_finish_failed_code ?? failure ?? 'send_unconfirmed');
    }
    // A document message refused as attachment_missing delivered nothing: every file goes up again under new ids, then one new send.
    const reupload = failure === 'attachment_missing' && isDocumentEntry(saved);
    const nextId = failure === 'not_landed' || reupload ? requestId('photo') : optimistic.request_id;
    await outboxStore.update(saved.id,e => e.kind === 'photo' ? {...e,mandateFailed:true,error:undefined,unsent:undefined,frame:{...e.frame,request_id:nextId},
      ...(reupload ? { uploaded: [], attachments: e.attachments.map(({ upload_request: _r, upload_id: _u, ...a }) => a) } : {})}:e);
    if (nextId !== optimistic.request_id) setState(rotateOptimisticSendRequestId(state,optimisticId,nextId));
    // The worker of an earlier attempt can still be ending. Joined, it would send nothing.
    if (saved.registration) await outboxPhotoWork.get(saved.id)?.catch(() => undefined);
    await drivePhotoEntry(saved.id); return true;
  }
  // A message with a document that the outbox did not hold: admit the same files again.
  const unadmitted = documentAdmissions.get(optimisticId);
  if (unadmitted) {
    setState(reduceRetryOptimisticSend(state, optimisticId, Date.now()));
    return sendPhotoOutbox(optimisticId, unadmitted).then(() => true, (error) => {
      markOptimisticFailed(optimisticId, error instanceof Error ? error.message : 'upload_error');
      return false;
    });
  }
  const session = state.sessions.find((item) => item.stream_id === optimistic.stream_id);
  if (!session) return false;
  // The service knows a message by its request_id for good, by its optimistic_id only briefly. A send
  // keeps the request_id unless the service refused it, so one the service already has is not sent twice:
  // a failure found by the phone says nothing about an earlier attempt. dispatchHeldSend re-reads it from state.
  const priorRequestId = optimistic.request_id;
  if (refusalFor(optimistic)?.landed) {
    settleLateText(optimistic, { request_id: priorRequestId });
    return true;
  }
  const newRequestId = refusedSendRequests.has(priorRequestId) || optimistic.failure_reason === 'not_landed' ? requestId('send') : priorRequestId;
  const retryTelemetry: RetryTelemetryContext = {
    streamId: optimistic.stream_id,
    priorOptimisticId: optimisticId,
    priorRequestId,
    currentOptimisticId: optimisticId,
    currentRequestId: newRequestId,
  };
  // An earlier write may have arrived. A Retry that finds no connection does not change that.
  const notConnected = optimistic.failure_reason === DELIVERY_UNCONFIRMED ? DELIVERY_UNCONFIRMED : NOT_CONNECTED;
  setState(rotateOptimisticSendRequestId(
    reduceRetryOptimisticSend(state, optimisticId, Date.now()),
    optimisticId,
    newRequestId,
  ));
  attempted.add(newRequestId);
  emitRetryTelemetry(retryTelemetry, 'retry_requested', 'pending');
  if (!state.connected || ws?.readyState !== WebSocket.OPEN || !serviceAccepted()) {
    const ready = await waitForRetryConnection(optimisticId, newRequestId);
    const current = state.optimisticSends?.[optimisticId];
    if (!current || current.request_id !== newRequestId || current.status !== 'dispatched') return !!current && isDelivered(current);
    if (!ready) {
      markOptimisticFailed(optimisticId, notConnected);
      emitRetryTelemetry(retryTelemetry, 'transport_undispatched', 'failed');
      return false;
    }
    // Every connection that failed in between has cleared it.
    attempted.add(newRequestId);
  }
  const dispatch = (attachments?: ChatAttachment[]) => dispatchHeldSend(
    optimisticId,
    session,
    attachments,
    { retryOnOptimisticIdConflict: true, retryTelemetry },
  ).catch((error) => {
    if (error instanceof Error && error.message === NOT_CONNECTED) {
      // Rejected before any frame left (socket not open): nothing was
      // dispatched, so there is no echo to wait for — terminal, not ambiguous.
      markOptimisticFailed(optimisticId, notConnected);
      emitRetryTelemetry(retryTelemetry, 'transport_undispatched', 'failed');
      return false;
    }
    if (isAmbiguousSendTransportError(error)) {
      emitRetryTelemetry(retryTelemetry, 'transport_ambiguous', 'recoverable');
      return false;
    }
    throw error;
  });
  const reupload = uploadRetryByOptimisticId.get(optimisticId);
  if (!reupload) return dispatch(optimistic.attachments);
  // The upload leg belongs to this unit: re-run the whole unit (fresh
  // upload_blob request_id, then the send). Unlike the send leg, an upload
  // rejection is terminal for any reason — no send has been dispatched, so
  // nothing could ever reconcile a row kept "sending".
  return reupload().then(
    (attachments) => {
      replaceOptimisticAttachments(optimisticId, attachments);
      return dispatch(attachments);
    },
    (error) => {
      markOptimisticFailed(optimisticId, error instanceof Error ? error.message : 'upload_error');
      emitRetryTelemetry(retryTelemetry, 'upload_failed', 'failed');
      return false;
    },
  );
}

export function retainUploadForRetry(
  optimisticId: string,
  reupload: () => Promise<ChatAttachment[]>,
) {
  if (!state.optimisticSends?.[optimisticId]) return;
  uploadRetryByOptimisticId.set(optimisticId, reupload);
}

export function replaceOptimisticAttachments(
  optimistic_id: string,
  attachments: ChatAttachment[],
) {
  const optimistic = state.optimisticSends?.[optimistic_id];
  if (!optimistic || optimistic.request_id.startsWith('photo-')) return;
  installOptimisticAttachments(optimistic_id, attachments);
}

/** Puts `attachments` on the live row and its optimistic event. */
function installOptimisticAttachments(optimistic_id: string, attachments: ChatAttachment[]) {
  const optimistic = state.optimisticSends?.[optimistic_id];
  if (!optimistic || isVoiceOwnedSend(optimistic) || !attachments.length) return;
  const optimisticSends = {
    ...(state.optimisticSends ?? {}),
    [optimistic_id]: {
      ...optimistic,
      attachments,
    },
  };
  const optimisticEvent = peekEventsForStream(state, optimistic.stream_id).find((event) => (
    event.optimistic_id === optimistic_id && event.client_origin === true
  ));
  const next = { ...state, optimisticSends };
  setState(optimisticEvent
    ? mutatePentacleEventBuckets(next, {
      type: 'optimistic-replace',
      streamId: optimistic.stream_id,
      optimisticId: optimistic_id,
      event: { ...optimisticEvent, attachments },
    })
    : next);
}

// Steer now receipts by optimistic id: true once the send.result still said
// provider_queued (the Escape did not take). The screen takes the outcome once.
const steerReceipts = new Map<string, boolean>();
export function takeSteerNotTaken(optimisticId: string): boolean {
  const notTaken = steerReceipts.get(optimisticId) === true;
  steerReceipts.delete(optimisticId);
  return notTaken;
}

function currentOutboxScope() {
  const t = voiceTransportSnapshot();
  return t.serverIdentity && t.credentialId
    ? { serverIdentity: t.serverIdentity, credentialId: t.credentialId }
    : null;
}
export async function synchronizeOutbox() {
  await outboxStore.setScope(currentOutboxScope());
}
const outboxTextWork = new Map<string, Promise<unknown>>();
/** Rows whose photos or files are being saved for the first time. */
const outboxPhotoSaves = new Set<string>();
let outboxRestore: Promise<void> | null = null;
let outboxRestoreKey = '';
const outboxPhotoWork = new Map<string, Promise<ChatAttachment[]>>();
const outboxAnswerWork = new Map<string, Promise<void>>();
export async function verifyThreadQuestion(thread: ThreadQuestionBinding, access = threadAccess(thread.threadId)) {
  if (!access.current() || !voiceTransportSnapshot().ready) return false;
  const showId = requestId('thread'), check = requestId('thread');
  const offDenied = subscribeChatDenial(id => {
    if (id === thread.threadId) invalidateThreadReview(thread, true);
  });
  let retired = false;
  const off = subscribeThreadReviewInvalidation((link, denied) => {
    if (denied ? link.threadId !== thread.threadId : !sameThreadQuestion(link, thread)) return;
    retired = true;
    // Finish the outbox attempt now. A late reply cannot restore authority.
    settlePendingRequest(showId)?.resolve(null);
    settlePendingRequest(check)?.resolve(null);
  });
  try {
    const show = decodeThreadShow(await readThreadLedger(threadShowRequest(thread.threadId), showId), thread.threadId);
    const status = !retired && access.current() && show?.state === 'open' && !show.merged_into && show.canonical_thread_id === thread.threadId
      && await threadLedgerRpc({type: 'prompt.status', question_id: thread.questionId}, check, access);
    if (!access.current() || retired) return false;
    if (matchesThreadQuestion(status, check, thread)) return true;
    invalidateThreadReview(thread, false);
  } catch { return false; }
  finally { off(); offDenied(); }
  return false;
}

async function dispatchPrompt(frame: Record<string, unknown>, id: string, thread?: ThreadQuestionBinding,
  access = thread && threadAccess(thread.threadId)) {
  if (thread && (thread.questionId !== frame.question_id || thread.planRevision !== frame.plan_revision
    || !await verifyThreadQuestion(thread, access).catch(() => false)
    || !access?.current()))
    throw Object.assign(new Error('This question is no longer available in this thread.'), {errorCode: 'thread_question_changed'});
  return sendCommand<true>(frame, 'prompt-answer', {requestId: id});
}

async function dispatchOutboxAnswer(id: string, access?: ThreadAccess): Promise<void> {
  const inFlight = outboxAnswerWork.get(id);
  if (inFlight) return inFlight;
  const work = (async () => {
    const e = outboxStore.get(id);
    if (!e || e.error) return;
    const scope = outboxStore.scopeHash();
    if (e.kind === 'legacy_answer' && holdsSavedAnswer(e)) return;
    try {
      if (e.kind === 'prompt_answer' || e.kind === 'thread_prompt_answer')
        await dispatchPrompt(e.frame, id, e.kind === 'thread_prompt_answer' ? e.thread : undefined, access);
      else if (e.kind === 'prompt_snooze')
        await sendCommand<true>(e.frame, 'prompt-snooze', { requestId: id });
      else if (e.kind === 'legacy_answer') {
        if (!e.legs.dismissed) {
          try {
            await sendCommand({ type: 'question.dismiss', ...e.dismiss }, 'question-dismiss');
          } catch (err) {
            if ((err as { errorCode?: string }).errorCode !== 'stale_question') throw err;
          }
          if (scope !== outboxStore.scopeHash()) return;
          await outboxStore.update(id, (v) =>
            v.kind === 'legacy_answer' ? { ...v, legs: { dismissed: true } } : v,
          );
          // The account, the chat and the row can change while the dismissal is under way.
          if (scope !== outboxStore.scopeHash() || !outboxStore.get(id) || holdsSavedAnswer(e)) return;
        }
        const send = await outboxStore.put<OutboxText>(e.send, scope ?? undefined);
        if (scope !== outboxStore.scopeHash()) return;
        // After a restart the text has no row yet, and the gate writes no text without one.
        hydrateOutboxText(send, send.scopeHash);
        await sendCommand(e.send.frame, 'send', {
          requestId: String(e.send.frame.request_id),
          optimisticId: String(e.send.frame.optimistic_id ?? e.send.frame.msg_id ?? ''),
          onDispatched: (sentRequestId, generation) => {
            queuedOptimisticDispatchRequests.delete(send.id);
            setState(markOptimisticDispatchedByRequestId(state, sentRequestId, Date.now(), generation));
          },
        });
      } else return;
      if (scope === outboxStore.scopeHash()) await outboxStore.remove(id);
    } catch (err) {
      if (scope !== outboxStore.scopeHash()) return;
      const code = (err as { errorCode?: string }).errorCode;
      if (code) {
        await outboxStore.update(id, (v) => ({ ...v, error: code }));
        if (e.kind === 'prompt_answer' || e.kind === 'thread_prompt_answer') {
          if (e.optimisticId) {
            const owner = optimisticQuestionAnswers.get(e.optimisticId);
            if (owner && owner.questionId === e.frame.question_id && owner.notificationId === e.notificationId) {
              discardOptimisticQuestionAnswer(e.optimisticId);
            }
          }
          const nid =
            e.notificationId ??
            selectOptimisticQuestionAnswerIdentities(state).find(
              (v) => v.questionId === e.frame.question_id,
            )?.notificationId;
          if (nid) surfaceNotificationResolveError(nid, code);
        }
        throw err;
      }
      // The exact frame remains owned through offline/timeout and process death.
    }
  })().finally(() => {
    outboxAnswerWork.delete(id);
  });
  outboxAnswerWork.set(id, work);
  return work;
}
export async function persistLegacyAnswer(args: {
  streamId: string;
  optimisticId: string;
  host: string;
  sessionName: string;
  questionKey: string;
  text: string;
}) {
  const scope = currentOutboxScope();
  if (!scope) return null;
  await outboxStore.setScope(scope);
  const row = state.optimisticSends?.[args.optimisticId];
  if (!row) throw voiceError('missing_optimistic');
  const send: Omit<OutboxText, 'scopeHash'> = {
    kind: 'text',
    id: args.optimisticId,
    createdAt: row.created_at,
    streamId: args.streamId,
    frame: {
      type: 'send',
      host: args.host,
      session_name: args.sessionName,
      text: args.text,
      optimistic_id: args.optimisticId,
      request_id: row.request_id,
    },
  };
  const id = 'legacy-' + row.request_id;
  await outboxStore.put({
    kind: 'legacy_answer',
    id,
    createdAt: row.created_at,
    dismiss: { host: args.host, session_name: args.sessionName, question_key: args.questionKey },
    send,
    legs: { dismissed: false },
  });
  armWaitingTextTimer();
  return { id, dispatch: () => dispatchOutboxAnswer(id) };
}
/**
 * Whether this chat's history already holds the daemon's copy of a document message:
 * its row stamped with this optimistic id, or the bare wrapper carrying its keys and
 * caption, written after the entry. Then the message was delivered.
 */
function newestDaemonSeq(streamId: string): number {
  let newest = 0;
  for (const event of peekEventsForStream(state, streamId)) {
    const seq = Number(event.daemon_seq);
    if (event.client_origin !== true && Number.isSafeInteger(seq) && seq > newest) newest = seq;
  }
  return newest;
}

// A copy without an optimistic id counts only if the phone had not seen it when the
// entry was written (the daemon's order, not the phone's clock), and settles one entry.
function daemonHoldsDocumentMessage(e: OutboxPhoto, claimed: Set<number>): boolean {
  if (e.damaged) return false;
  const optimisticId = String(e.frame.optimistic_id ?? e.frame.msg_id ?? '');
  const caption = String(e.frame.text ?? e.frame.message ?? '');
  const attachments = rowAttachments(e);
  const seen = Number.isSafeInteger(e.historySeq) && (e.historySeq as number) >= 0 ? e.historySeq as number : undefined;
  const copy = peekEventsForStream(state, e.streamId).find((event) => event.kind === 'USER' && event.client_origin !== true && (
    event.optimistic_id ? event.optimistic_id === optimisticId
      : seen !== undefined && Number.isSafeInteger(Number(event.daemon_seq)) && Number(event.daemon_seq) > seen
        && !claimed.has(Number(event.daemon_seq))
        && (parseServerEventTimeStrict(event) ?? 0) > e.createdAt && serverUserEchoMatchesAttachmentWrapper(attachments, caption, event.text)));
  if (copy && !copy.optimistic_id) claimed.add(Number(copy.daemon_seq));
  return Boolean(copy);
}

function chatMissing(streamId: string): boolean {
  return !!state.hasHydrated && !state.sessions.some(session => session.stream_id === streamId);
}
function hydrateOutboxText(e: OutboxText | OutboxPhoto, scopeHash: string): boolean {
  if (e.kind === 'text' && retiredTexts.has(e)) return false;
  const id = String(e.frame.optimistic_id ?? e.frame.msg_id ?? '');
  if (!id || state.optimisticSends?.[id]) return false;
  const kept = e.kind === 'text' && (keptTexts.has(e.id) || Boolean(e.error));
  // A list without its chat would only drop the row again.
  if ((kept || e.kind === 'photo') && chatMissing(e.streamId)) return false;
  const now = Date.now();
  const hasDocument = e.kind === 'photo' && isDocumentEntry(e);
  const checkReceipt = e.kind === 'text' && e.checkReceipt && !kept && !e.unsent;
  const restoresFailed = Boolean((e.registration || isHomeReply(e.frame)) && e.error) || (hasDocument && Boolean(e.error)) || e.kind === 'text' && !checkReceipt && (kept || now - e.createdAt > RECONNECT_REPLAY_MAX_AGE_MS);
  // A scoped, already observed same-generation echo wins before the reducer
  // can replace its event with a client-origin row for the same logical ID.
  if (e.kind === 'text' && restoresFailed && hasObservedAuthoritativeUser(e, scopeHash, state)) return false;
  if (e.registration) registeredSends.set(id, { binding: e.registration, scope: voiceScopeGeneration, draftRevision:e.draftRevision, replacesTextId:e.replacesTextId });
  else if (e.kind === 'text' && e.draftRevision) textSubmissions.set(id, e.draftRevision);
  if (!unansweredWrites.has(id)) unansweredWrites.set(id, e.unsent ? 0 : Infinity);
  const attachments =
    hasDocument ? rowAttachments(e as OutboxPhoto)
    : e.kind === 'photo'
      ? e.attachments.map((a) => ({
          key: a.sha256,
          mime: a.mime,
          bytes: a.bytes,
          width: a.width,
          height: a.height,
          uri: a.staged_path,
        }))
      : (e.frame.attachments as ChatAttachment[] | undefined);
  let next = reduceSendOptimisticMessage(state, {
    streamId: e.streamId,
    optimisticId: id,
    requestId: String(e.frame.request_id),
    text: String(e.frame.text ?? e.frame.message ?? ''),
    createdAt: e.createdAt,
    windowStartedAt: null,
    socketGeneration: currentSocketGeneration,
    attachments,
  });
  const row = next.optimisticSends?.[id];
  if (row)
    next = {
      ...next,
      optimisticSends: {
        ...next.optimisticSends,
        [id]: {
          ...row,
          ...(e.frame.reply_to_message_id
            ? { reply_to_message_id: String(e.frame.reply_to_message_id) }
            : {}),
          ...(e.frame.reply_to_question_id
            ? { reply_to_question_id: String(e.frame.reply_to_question_id) }
            : {}),
          ...(e.originGeneration !== undefined ? { origin_generation: e.originGeneration } : {}),
          ...(checkReceipt && {status:'indeterminate' as const}),
          ...(restoresFailed
            ? { status: 'failed' as const, failure_reason: hasDocument && e.error ? documentRefusalText(e.error) ?? e.error : (e.registration || e.error === 'not_landed') && e.error || DELIVERY_UNCONFIRMED }
            : {}),
        },
      },
    };
  if (e.kind === 'text') {
    const event = peekEventsForStream(next, e.streamId).find((v) => v.optimistic_id === id);
    if (event)
      next = mutatePentacleEventBuckets(next, {
        type: 'optimistic-replace',
        streamId: e.streamId,
        optimisticId: id,
        event: {
          ...event,
          ...(e.frame.meta ? { meta: e.frame.meta as PentacleEvent['meta'] } : {}),
          ...(e.frame.reply_to_message_id
            ? { reply_to_message_id: String(e.frame.reply_to_message_id) }
            : {}),
          ...(e.frame.reply_to_question_id
            ? { reply_to_question_id: String(e.frame.reply_to_question_id) }
            : {}),
        },
      });
  }
  const folded = e.kind === 'text' && rememberColdRestoredFailure(e, scopeHash, state, next, now);
  setState(next);
  if (checkReceipt) queueSendReceiptQuery(String(e.frame.request_id));
  else if (e.kind === 'text' && !restoresFailed) queuedOptimisticDispatchRequests.add(id);
  return folded;
}
async function restoreOutboxOnConnection() {
  const scope = currentOutboxScope();
  if (!scope) return;
  const key = `${voiceScopeGeneration}:${currentSocketGeneration}`;
  if (outboxRestore && outboxRestoreKey === key) return outboxRestore;
  outboxRestoreKey = key;
  const work = (async () => {
    await outboxStore.setScope(scope);
    const scopeHash = voiceScopeHashForOutbox(scope);
    if (
      scopeHash !== outboxStore.scopeHash() ||
      key !== `${voiceScopeGeneration}:${currentSocketGeneration}`
    )
      return;
    let folded = 0;
    const photos = new Map<string, OutboxPhoto>();
    const claimed = new Set<number>();
    for (const e of outboxStore.snapshot().entries) {
      // A delivered document message: the daemon's copy is its row; it is not shown twice or sent again.
      if (e.kind === 'photo' && isDocumentEntry(e) && daemonHoldsDocumentMessage(e, claimed)) {
        void outboxStore.remove(e.id).catch(() => undefined);
        continue;
      }
      if (e.kind === 'text' || e.kind === 'photo') {
        if (hydrateOutboxText(e, scopeHash)) folded++;
      } else if (e.kind === 'notification_resolve') {
        const v = e.survivor as unknown as (typeof pendingNotificationResolves)[string];
        if (!pendingNotificationResolves[v.notification_id])
          pendingNotificationResolves[v.notification_id] = {
            ...v,
            status: 'queued',
            socket_generation: currentSocketGeneration,
          };
      }
      if (e.kind === 'legacy_answer' && holdsSavedAnswer(e)) continue;
      if (!voiceTransportSnapshot().ready) continue;
      if (e.kind === 'prompt_answer' || e.kind === 'thread_prompt_answer' || e.kind === 'prompt_snooze' || e.kind === 'legacy_answer')
        void dispatchOutboxAnswer(e.id).catch(() => undefined);
      if (e.kind === 'photo' && !chatMissing(e.streamId)) photos.set(String(e.frame.optimistic_id ?? e.frame.msg_id), e);
    }
    if (folded) {
      logTelemetry(MOBILE_TELEMETRY_EVENTS.OUTBOX_EARLIER_LOCAL_MESSAGES as Parameters<typeof logTelemetry>[0], {
        subsystem: 'outbox',
        bug_ref: 'stale_failed_outbox_on_load_2026_11',
        count_bucket: folded === 1 ? '1' : folded <= 4 ? '2–4' : '5+',
      });
    }
    savedTextsReadFor = voiceScopeGeneration;
    dispatchOfflineQueuedSends(currentSocketGeneration, photos);
    // Before the greeting nothing is written. The greeting itself comes back here.
    if (state.connected) dispatchOfflineQueuedNotificationResolves(currentSocketGeneration);
  })().finally(() => {
    if (outboxRestore === work) outboxRestore = null;
  });
  outboxRestore = work;
  return work;
}
export async function sendPhotoOutbox(
  optimisticId: string,
  assets: ProcessedAsset[],
): Promise<ChatAttachment[]> {
  if (assets.some(a => a.video)) throw voiceError('chat_video_one_per_message');
  const row = state.optimisticSends?.[optimisticId], scope = currentOutboxScope();
  const bound = registeredSends.get(optimisticId);
  if (bound && (!row || !scope || bound.scope !== voiceScopeGeneration)) throw registrationFailure();
  if (!scope && unsavedComposers.has(optimisticId)) throw voiceError('auth_needed');
  const registration = bound?.binding;
  const access = registration && threadAccess(registration.threadId);
  const documents = assets.some(isDocumentAsset);
  // A thread takes images only: nothing with a document is admitted for a registration or a reply.
  if ((registration || row && isHomeReply(row)) && documents) throw Object.assign(new Error(documentRefusalText(DOCUMENTS_IN_THREAD)!), { code: DOCUMENTS_IN_THREAD });
  if (row && !scope && documents) {
    // A document never goes up another way: the row keeps its files for Retry.
    documentAdmissions.set(optimisticId, assets);
    throw Object.assign(new Error(documentRefusalText(DOCUMENTS_UNAVAILABLE) ?? DOCUMENTS_UNAVAILABLE), { code: DOCUMENTS_UNAVAILABLE });
  }
  if (!row || !scope)
    return (
      require('./attachmentUpload') as typeof import('./attachmentUpload')
    ).uploadStagedAttachments(assets);
  const scopeGeneration = voiceScopeGeneration;
  // The caption stays beside the draft until this entry is durable.
  const draftRevision = bound ? bound.draftRevision : textSubmissions.get(optimisticId);
  // Reserve the wire position before copying. Later messages can still save immediately.
  const turn = takeSendTurn(`${scopeGeneration}:${row.stream_id}`);
  let entry: OutboxPhoto;
  outboxPhotoSaves.add(optimisticId);
  try {
    const session = state.sessions.find((s) => s.stream_id === row.stream_id);
    if (!session) throw voiceError('origin_unavailable');
    await outboxStore.setScope(scope);
    if (bound && bound.scope !== voiceScopeGeneration) throw registrationFailure();
    // The account can change while the scope loads. Never store this message under another one.
    if (scopeGeneration !== voiceScopeGeneration || outboxStore.scopeHash() !== voiceScopeHashForOutbox(scope)) throw voiceError('auth_needed');
    const id = row.request_id.startsWith('photo-') ? row.request_id : requestId('photo');
    const frame = {
      ...sendPayloadForSession(session, {
        text: row.text,
        optimisticId,
        replyToMessageId: row.reply_to_message_id,
        replyToQuestionId: row.reply_to_question_id,
      }),
      request_id: id,
    };
    entry = await outboxStore.putPhoto(
      {
        kind: 'photo',
        id,
        createdAt: row.created_at,
        streamId: row.stream_id,
        originGeneration: registration?.generation ?? session.session_generation, registration, draftRevision,
        ...(documents ? { historySeq: newestDaemonSeq(row.stream_id) } : {}),
        frame,
        operationId: uuid.v4(),
        committed: false,
        uploaded: [],
        attachments: [],
      },
      assets,
    );
  } catch (error) {
    turn.over();
    // Not admitted: the row keeps a message with a document's files for Retry.
    if (documents && state.optimisticSends?.[optimisticId]) documentAdmissions.set(optimisticId, assets);
    if (draftRevision && !state.optimisticSends?.[optimisticId]) outboxStore.settleSubmitted(draftRevision);
    throw error;
  } finally {
    outboxPhotoSaves.delete(optimisticId);
  }
  documentAdmissions.delete(optimisticId);
  if (!unansweredWrites.has(optimisticId)) unansweredWrites.set(optimisticId, 0);
  const id = entry.id;
  if (bound && bound.scope !== voiceScopeGeneration) { turn.over(); throw registrationFailure(); }
  if (!state.optimisticSends?.[optimisticId]) {
    // A list without its chat came during the save. The entry waits for the chat, which can be back already.
    // It is saved, so the composer lets go of it. Kept there too, it could go out twice.
    composerSaved(optimisticId);
    for (const asset of assets) void releaseStagedDocument(asset);
    turn.over();
    void restoreOutboxOnConnection().catch(() => undefined);
    throw voiceError('origin_unavailable');
  }
  const byRequest = { ...state.optimisticByRequestId };
  delete byRequest[row.request_id];
  byRequest[id] = optimisticId;
  setState({
    ...state,
    optimisticByRequestId: byRequest,
    optimisticSends: {
      ...state.optimisticSends,
      [optimisticId]: { ...row, request_id: id, origin_generation: entry.originGeneration },
    },
  });
  // A message with a document: the live row and its event take the content hashes now, before
  // dispatch, so the daemon's wrapper and echo match this one row. A photo keeps its thumbnail.
  if (isDocumentEntry(entry)) installOptimisticAttachments(optimisticId, rowAttachments(entry).map((a, i) => {
    const uri = (row.attachments?.[i] as { uri?: unknown } | undefined)?.uri;
    return !a.filename && typeof uri === 'string' && uri ? { ...a, uri } : a;
  }));
  composerSaved(optimisticId);
  // The outbox holds its own copy of each document now; the composer's copy is not needed.
  for (const asset of assets) void releaseStagedDocument(asset);
  return drivePhotoEntry(entry.id, access, turn);
}
export async function discardPhotoOutbox(
  optimisticId: string,
  removeLocalCopy = false,
): Promise<boolean> {
  const e = outboxStore
    .snapshot()
    .entries.find(
      (v) => v.kind === 'photo' && (v.frame.optimistic_id ?? v.frame.msg_id) === optimisticId,
    );
  if (e?.kind !== 'photo') return false;
  if (e.committed && !e.mandateFailed && !removeLocalCopy) {
    if (!voiceTransportSnapshot().ready) throw voiceError('server_owned_remove_local');
    // A send the daemon is already delivering, or one whose cancel could not be asked,
    // still resolves through its receipt.
    const result = await cancelOutboundOperation(e.operationId).catch((error) => {
      queueSendReceiptQuery(String(e.frame.request_id));
      throw error;
    });
    if (!['cancelled', 'no_mandate'].includes(result.state)) {
      queueSendReceiptQuery(String(e.frame.request_id));
      return false;
    }
  }
  await outboxStore.remove(e.id);
  let next = pruneOptimisticSend(state, optimisticId);
  next = mutatePentacleEventBuckets(next, {
    type: 'optimistic-remove',
    streamId: e.streamId,
    optimisticId,
  });
  setState(next);
  return true;
}
function drivePhotoEntry(id: string, initialAccess?: ThreadAccess, turn?: ReturnType<typeof takeSendTurn>): Promise<ChatAttachment[]> {
  const active = outboxPhotoWork.get(id);
  if (active) { turn?.over(); return active; }
  const work = (async () => {
    let e = outboxStore.get(id);
    if (e?.kind !== 'photo') return [];
    const access = initialAccess ?? (e.registration && threadAccess(e.registration.threadId));
    if (e.error) throw voiceError(e.error);
    const scope = outboxStore.scopeHash(),
      generation = voiceScopeGeneration, { streamId } = e;
    turn ??= takeSendTurn(`${generation}:${streamId}`);
    if (turn.before) {
      await turn.before;
      if (scope !== outboxStore.scopeHash() || generation !== voiceScopeGeneration) throw voiceError('auth_needed');
      e = outboxStore.get(id);
      if (e?.kind !== 'photo') return [];
      if (e.error) throw voiceError(e.error);
    }
    const guard = () => {
      if (scope !== outboxStore.scopeHash() || generation !== voiceScopeGeneration)
        throw voiceError('auth_needed');
      // While its chat is missing the entry waits, as it does without a connection.
      if (!ws || ws.readyState !== WebSocket.OPEN || chatMissing(streamId)) throw voiceError('disconnected');
    };
    // A landed or discarded photo retires its entry while this worker is still running.
    const save = async (change: (entry: OutboxPhoto) => OutboxPhoto) => {
      try {
        return (await outboxStore.update(id, (v) => (v.kind === 'photo' ? change(v) : v))) as OutboxPhoto;
      } catch (error) {
        if (scope !== outboxStore.scopeHash() || generation !== voiceScopeGeneration || outboxStore.get(id)) throw error;
        return null;
      }
    };
    // A discard can still be saving when the send is due. Wait for it, then send without another await.
    const retired = async () => {
      const entry = await outboxStore.settled(id);
      guard();
      // Without a row its chat was away and can be back with another agent. The restore checks that and goes on.
      if (entry && !state.optimisticSends?.[optimisticId]) throw voiceError('disconnected');
      return !entry;
    };
    const optimisticId = String(e.frame.optimistic_id ?? e.frame.msg_id);
    const row = state.optimisticSends?.[optimisticId];
    const origin = e.originGeneration && voiceOriginStatus(e.streamId, e.originGeneration);
    if (row?.status === 'failed' && !e.error && origin !== 'unavailable')
      setState({
        ...state,
        optimisticSends: {
          ...state.optimisticSends,
          [optimisticId]: { ...row, status: 'queued', failure_reason: undefined },
        },
      });
    const attachments = e.attachments.map(({ sha256, mime, bytes, width, height }) => ({
      key: sha256,
      mime,
      bytes,
      width,
      height,
    }));
    guard();
    if (origin && origin !== 'available') {
      if (!e.registration) {
        if (origin === 'unavailable') markOptimisticFailed(optimisticId, CHAT_REPLACED);
        throw voiceError('origin_unavailable');
      }
      const error = registrationFailure(origin === 'unavailable' ? 'chat_agent_changed' : 'chat_agent_unknown');
      markOptimisticFailed(optimisticId, error.message);
      throw error;
    }
    // A message with a document goes up first and is sent plainly; it never uses the mandate.
    if (isDocumentEntry(e)) {
      // A registered entry or a reply with a document (written by an earlier build) is failed, never uploaded or sent.
      if (e.registration || isHomeReply(e.frame)) {
        if (await save((v) => ({ ...v, error: DOCUMENTS_IN_THREAD }))) markOptimisticFailed(optimisticId, documentRefusalText(DOCUMENTS_IN_THREAD)!);
        return rowAttachments(e);
      }
      const { readAttachmentBase64 } = require('./attachmentUpload') as typeof import('./attachmentUpload');
      const registration = e.registration;
      // The uploads and the send belong to this connection and this showing of the ability.
      const socketGeneration = currentSocketGeneration, documentsEpoch = operatorDocumentsEpoch();
      const documentGuard = () => {
        guard();
        if (socketGeneration !== currentSocketGeneration) throw voiceError('disconnected');
        if (!supportsOperatorDocuments() || documentsEpoch !== operatorDocumentsEpoch())
          throw Object.assign(new Error(DOCUMENTS_UNAVAILABLE), { code: DOCUMENTS_UNAVAILABLE });
      };
      return driveDocumentEntry(e, {
        guard: documentGuard, save, retired,
        supported: supportsOperatorDocuments,
        fail: async (code) => {
          if (await save((v) => ({ ...v, error: code }))) markOptimisticFailed(optimisticId, documentRefusalText(code) ?? code);
        },
        uploadImage: async (a) => {
          let encoded: string;
          try { encoded = await readAttachmentBase64(a.staged_path); }
          catch { throw Object.assign(new Error(ATTACHMENT_UNREADABLE), { code: ATTACHMENT_UNREADABLE }); }
          documentGuard();
          return uploadBlobBase64(encoded, a.bytes);
        },
        uploadDocument: (args) => uploadDocumentBlob({ ...args, guard: documentGuard }),
        send: (frame) => sendCommandOnSocket(frame, 'send', {
          onSocketSent: turn?.over,
          requestId: String(frame.request_id),
          optimisticId, registration, threadAccess: access,
          onDispatched: (req, gen) => setState(markOptimisticDispatchedByRequestId(state, req, Date.now(), gen)),
        }),
      });
    }
    // A refused reply stays failed. Without the saved error the next connection would send it by itself.
    const checkReply = async () => {
      if (!e || e.kind !== 'photo' || !isHomeReply(e.frame)) return;
      const gate = homeReplyGate();
      if (gate === 'wait') throw voiceError('disconnected');
      if (gate === 'open') return;
      await save((v) => ({ ...v, error: HOME_REPLY_REFUSED }));
      markOptimisticFailed(optimisticId, HOME_REPLY_REFUSED);
      throw homeReplyRefusal();
    };
    if (!e.committed) await checkReply();
    if (!e.registration && !e.committed && !e.mandateFailed && supportsOutboundCommit()) {
      const build = getAppIdentity();
      const client_build = `${build.version} (${build.buildNumber})`;
      await sendCommand(
        {
          type: 'outbound.commit',
          voice_operation: {
            version: 1,
            operation_id: e.operationId,
            origin_stream_id: e.streamId,
            origin_generation: e.originGeneration,
            operation_kind: 'message',
            client_build,
          },
          send_mandate: {
            version: 1,
            request_id: id,
            optimistic_id: e.frame.optimistic_id ?? e.frame.msg_id,
            ...(e.frame.msg_id ? { msg_id: e.frame.msg_id } : {}),
            sequence: 1,
            text: e.frame.text ?? e.frame.message,
            attachments,
            meta: e.frame.meta ?? {},
            client_build,
            ...(e.frame.reply_to_message_id
              ? { reply_to_message_id: e.frame.reply_to_message_id }
              : {}),
            ...(e.frame.reply_to_question_id
              ? { reply_to_question_id: e.frame.reply_to_question_id }
              : {}),
          },
        },
        'outbound.commit',
      );
      guard();
      const saved = await save((v) => ({ ...v, committed: true }));
      if (!saved) return attachments;
      e = saved;
    }
    const { readAttachmentBase64 } =
      require('./attachmentUpload') as typeof import('./attachmentUpload');
    for (const a of e.attachments) {
      if (e.uploaded.includes(a.sha256)) continue;
      guard();
      const encoded = await readAttachmentBase64(a.staged_path);
      guard();
      const result = await uploadBlobBase64(encoded, a.bytes);
      guard();
      if (result.blob_sha !== a.sha256) throw voiceError('digest_mismatch');
      const saved = await save((v) => ({ ...v, uploaded: [...v.uploaded, a.sha256] }));
      if (!saved) return attachments;
      e = saved;
    }
    if (await retired()) return attachments;
    if (e.committed && !e.mandateFailed) {
      try {
        const status = await getOutboundOperation(e.operationId);
        guard();
        if (status.state === 'failed') {
          const code = String(status.milestones.server_finish_failed_code ?? 'send_unconfirmed');
          if (!await save((v) => ({ ...v, error: code }))) return attachments;
          markOptimisticFailed(String(e.frame.optimistic_id ?? e.frame.msg_id), code);
        } else if (status.state === 'proved' || status.state === 'committed')
          queueSendReceiptQuery(String(e.frame.request_id));
      } catch (error) {
        if (
          !/^(unknown_verb|unsupported_in_v2|unsupported)$/.test(
            String((error as { code?: string }).code),
          )
        )
          throw error;
        guard();
        if (!await save((v) => ({ ...v, mandateFailed: true })) || await retired()) return attachments;
        await checkReply();
        // A rolled-back daemon has no committed path. Ordinary dispatch keeps the frozen identity.
        await sendCommandOnSocket({ ...e.frame, attachments }, 'send', {
          onSocketSent: turn.over, requestId: String(e.frame.request_id),
          optimisticId,
        });
      }
    } else {
      await checkReply();
      await sendCommandOnSocket({ ...e.frame, attachments }, 'send', {
        onSocketSent: turn.over, requestId: String(e.frame.request_id),
        optimisticId, registration: e.registration, threadAccess: access,
        onDispatched: (req, gen) =>
          setState(markOptimisticDispatchedByRequestId(state, req, Date.now(), gen)),
      });
    }
    return attachments;
  })().finally(() => {
    turn?.over();
    outboxPhotoWork.delete(id);
  });
  outboxPhotoWork.set(id, work);
  return work;
}
export async function sendPentacleMessage(args: {
  originGeneration?: string | null;
  meta?: PentacleEvent['meta'];
  text: string;
  optimisticId?: string;
  replyToMessageId?: string;
  replyToQuestionId?: string;
  // A1 (photo/camera send): uploaded blob refs (+ metadata), FIFO. Only the
  // opaque `key`s travel on the send payload; image bytes already went phone→daemon
  // through the blob RPC, and `localPath` is daemon-side only.
  attachments?: ChatAttachment[];
  // Steer now (see sendPayloadForSession); never set by retry, replay or the held-send dispatcher.
  urgent?: boolean;
} & ({ streamId: string; host?: never; sessionName?: never } | { streamId?: never; host: string; sessionName: string })) {
  // Voice keeps its originating route across transcript/optimistic updates,
  // which can replace the projected host/name. Resolve it at dispatch time.
  const session = state.sessions.find((candidate) => args.streamId !== undefined
    ? candidate.stream_id === args.streamId
    : candidate.host === args.host && candidate.session_name === args.sessionName);
  if (args.streamId !== undefined && (!session || !session.stream_id || (
    !isPentacleAssistantCompositeSession(session) && (!session.host || !session.session_name)
  ))) {
    throw new Error(CHAT_REPLACED);
  }
  const streamId = session?.stream_id;
  const trimmed = String(args.text || '').trim();
  const explicitOptimistic = args.optimisticId ? state.optimisticSends?.[args.optimisticId] : undefined;
  // QA-F1: a queued durable question-answer row must never be re-driven as a chat
  // `send` by IMPLICIT same-text reuse — an operator who later types text identical
  // to the queued answer must not hijack that row (which would paste the answer into
  // the pane). The explicit-identity branch is untouched: the in-pane question answer
  // legitimately dispatches its own row when the caller passes its optimistic_id.
  if (isVoiceOwnedSend(explicitOptimistic)) throw voiceError('voice_delivery_owner_required');
  // A discarded unit or photo already reconciled by its own worker must never bind to another same-text row.
  if (args.optimisticId && (!explicitOptimistic || explicitOptimistic.stream_id !== streamId)) return false;
  let optimistic = explicitOptimistic?.stream_id === streamId
    ? explicitOptimistic
    : Object.values(state.optimisticSends ?? {}).find((send) => (
      send.status === 'queued' &&
      !isVoiceOwnedSend(send) &&
      !optimisticQuestionAnswers.has(send.optimistic_id) && !registeredSends.has(send.optimistic_id) &&
      send.stream_id === streamId &&
      send.text === trimmed &&
      // The same words never join a reply to a message with one that is none.
      (send.reply_to_message_id || undefined) === (args.replyToMessageId || undefined)
    ));

  // Composite input always has a stable local identity. Normal UI sends have
  // already inserted their optimistic row through sendTurn; this fallback also
  // keeps direct composite callers from deriving msg_id from a retryable
  // request_id.
  if (session && !optimistic && !args.optimisticId) {
    const createdOptimisticId = appendOptimisticUserMessage(
      session.stream_id,
      args.text,
      args.attachments ?? false,
      {
        replyToMessageId: args.replyToMessageId,
        replyToQuestionId: args.replyToQuestionId,
      },
    );
    if (createdOptimisticId) {
      optimistic = state.optimisticSends?.[createdOptimisticId];
    }
  }
  if (
    optimistic &&
    (args.replyToMessageId || args.replyToQuestionId) &&
    (optimistic.reply_to_message_id !== args.replyToMessageId ||
      optimistic.reply_to_question_id !== args.replyToQuestionId)
  ) {
    const rebound = {
      ...optimistic,
      ...(args.replyToMessageId ? { reply_to_message_id: args.replyToMessageId } : {}),
      ...(args.replyToQuestionId ? { reply_to_question_id: args.replyToQuestionId } : {}),
    };
    const priorEvent = peekEventsForStream(state, optimistic.stream_id).find((event) => (
      event.optimistic_id === optimistic!.optimistic_id && event.client_origin === true
    ));
    const next = {
      ...state,
      optimisticSends: {
        ...(state.optimisticSends ?? {}),
        [optimistic.optimistic_id]: rebound,
      },
    };
    setState(priorEvent
      ? mutatePentacleEventBuckets(next, {
        type: 'optimistic-replace',
        streamId: optimistic.stream_id,
        optimisticId: optimistic.optimistic_id,
        event: {
          ...priorEvent,
          ...(args.replyToMessageId ? { reply_to_message_id: args.replyToMessageId } : {}),
          ...(args.replyToQuestionId ? { reply_to_question_id: args.replyToQuestionId } : {}),
        },
      })
      : next);
    optimistic = state.optimisticSends?.[optimistic.optimistic_id];
  }
  if (optimistic && args.originGeneration !== undefined && optimistic.origin_generation === undefined) {
    optimistic = { ...optimistic, origin_generation: args.originGeneration };
    setState({ ...state, optimisticSends: { ...state.optimisticSends, [optimistic.optimistic_id]: optimistic } });
  }
  if (optimistic && args.meta) {
    const event = peekEventsForStream(state, optimistic.stream_id).find(event => event.optimistic_id === optimistic!.optimistic_id && event.client_origin);
    if (event) setState(mutatePentacleEventBuckets(state, {
      type: 'optimistic-replace', streamId: optimistic.stream_id,
      optimisticId: optimistic.optimistic_id, event: { ...event, meta: args.meta },
    }));
  }
  if (session && isPentacleAssistantCompositeSession(session) && !optimistic) {
    return Promise.reject(new Error('Composite send is missing its stable input id'));
  }
  if (optimistic?.request_id.startsWith('photo-')) return true;
  if (optimistic) queuedOptimisticDispatchRequests.add(optimistic.optimistic_id);
  if (optimistic && args.urgent === true) steerReceipts.set(optimistic.optimistic_id, false);
  const payload = session
    ? sendPayloadForSession(session, {
      text: args.text,
      meta: args.meta,
      optimisticId: optimistic?.optimistic_id,
      attachments: args.attachments ?? optimistic?.attachments,
      replyToMessageId: optimistic?.reply_to_message_id ?? args.replyToMessageId,
      replyToQuestionId: optimistic?.reply_to_question_id ?? args.replyToQuestionId,
      urgent: args.urgent,
    })
    : {
      type: 'send',
      ...(args.meta ? { meta: args.meta } : {}),
      host: args.host,
      session_name: args.sessionName,
      text: args.text,
      ...(args.attachments?.length ? { attachments: args.attachments } : {}),
      optimistic_id: optimistic?.optimistic_id,
      ...(args.replyToMessageId ? { reply_to_message_id: args.replyToMessageId } : {}),
      ...(args.replyToQuestionId ? { reply_to_question_id: args.replyToQuestionId } : {}),
    };
  const sent = sendCommand<boolean>(
    payload,
    'send',
    {
      requestId: optimistic?.request_id,
      optimisticId: optimistic?.optimistic_id,
      onDispatched: (sentRequestId, generation) => {
        if (optimistic) queuedOptimisticDispatchRequests.delete(optimistic.optimistic_id);
        setState(markOptimisticDispatchedByRequestId(state, sentRequestId, Date.now(), generation));
      },
    },
  );
  const answerId = optimistic?.optimistic_id;
  if (!answerId || !optimisticQuestionAnswers.has(answerId)) return sent;
  // The row of a card answer says sent from the tap on, so no later connection takes it up. Not written, it asks.
  return sent.catch((error) => {
    if (queuedOptimisticDispatchRequests.delete(answerId)) markOptimisticFailed(answerId, DELIVERY_UNCONFIRMED);
    throw error;
  });
}

function settleVoiceUploadAck(pending: PendingRequest, frame: Record<string, unknown>) {
  if (frame.protocol !== 2) { pending.reject(voiceError('server_update_required')); return; }
  if (frame.upload_id !== pending.voiceUploadId || !Number.isSafeInteger(frame.next_offset)
    || (frame.next_offset as number) < 0 || (frame.next_offset as number) > 16 * 1024 * 1024
    || typeof frame.complete !== 'boolean'
    || (frame.complete ? typeof frame.blob_sha !== 'string' || !VOICE_SHA256.test(frame.blob_sha) : frame.blob_sha !== undefined)) {
    pending.reject(voiceError('invalid_upload_ack')); return;
  }
  pending.resolve({ protocol: 2, upload_id: frame.upload_id as string, next_offset: frame.next_offset as number, complete: frame.complete,
    ...(frame.complete ? { blob_sha: frame.blob_sha as string } : {}), ...(frame.server_send === true ? { server_send: true } : {}) } satisfies VoiceUploadAck);
}
/** Reuse the stream's one connection owner; never create an upload socket. */
export function requestVoiceReconnect(): void {
  if (!subscribers || voiceTransportSnapshot().authNeeded) return;
  if (ws?.readyState === WebSocket.OPEN) reconnectPentacleStream('refresh');
  else connect();
}
export function uploadVoiceBlobRpc(fields: VoiceUploadRpc): Promise<VoiceUploadAck> {
  if (!voiceTransportSnapshot().ready) return Promise.reject(voiceError('voice_transport_not_ready'));
  if (fields.protocol !== 2 || !VOICE_UUID.test(fields.upload_id)
    || !['upload_blob_init', 'upload_blob_chunk'].includes(fields.type)) return Promise.reject(voiceError('invalid_request'));
  // The existing upload_blob prefix preserves the same-socket upload liveness
  // guard. Each phase has a fresh RPC identity and the normal 30 second bound.
  const generation = currentSocketGeneration;
  const scopeGeneration = voiceScopeGeneration;
  return sendCommand<VoiceUploadAck>(fields, 'upload_blob', { voiceUploadId: fields.upload_id }).catch(error => {
    if (scopeGeneration === voiceScopeGeneration && error instanceof Error && [
      'Pentacle command timed out', 'Pentacle stream disconnected', 'Pentacle stream is not connected',
    ].includes(error.message)) {
      if (generation === currentSocketGeneration) requestVoiceReconnect();
      else if (!ws) connect(); // An old leg must never tear down a newer socket.
    }
    throw error;
  });
}

export interface UploadBlobResult {
  blob_sha: string;
  size_bytes?: number;
  upload_id?: string;
}

export interface FetchBlobResult {
  blob_sha: string;
  size_bytes?: number;
  content_b64: string;
}

const BLOB_UPLOAD_CHUNK_BASE64_CHARS = 1024 * 1024;

function base64Chunks(dataBase64: string) {
  if (!dataBase64) return [''];
  const chunks: string[] = [];
  for (let offset = 0; offset < dataBase64.length; offset += BLOB_UPLOAD_CHUNK_BASE64_CHARS) {
    chunks.push(dataBase64.slice(offset, offset + BLOB_UPLOAD_CHUNK_BASE64_CHARS));
  }
  return chunks;
}

function sendBlobChunk(requestId: string, dataBase64: string, final: false): void;
function sendBlobChunk(requestId: string, dataBase64: string, final: true): Promise<UploadBlobResult>;
function sendBlobChunk(requestId: string, dataBase64: string, final: boolean): Promise<UploadBlobResult> | void {
  if (final) {
    return sendCommand<UploadBlobResult>(
      { type: 'upload_blob_chunk', data_b64: dataBase64, final },
      'upload_blob',
      { requestId },
    );
  }
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    throw new Error('Pentacle stream is not connected');
  }
  ws.send(JSON.stringify({
    type: 'upload_blob_chunk',
    request_id: requestId,
    data_b64: dataBase64,
    final,
  }));
}

export async function uploadBlobBase64(
  dataBase64: string,
  sizeHintBytes?: number,
): Promise<UploadBlobResult> {
  const request_id = requestId('upload_blob');
  await sendCommand<boolean>(
    {
      type: 'upload_blob_init',
      ...(typeof sizeHintBytes === 'number' ? { size_hint_bytes: sizeHintBytes } : {}),
    },
    'upload_blob',
    { requestId: request_id },
  );

  const chunks = base64Chunks(dataBase64);
  for (let index = 0; index < chunks.length - 1; index += 1) {
    sendBlobChunk(request_id, chunks[index], false);
  }
  return sendBlobChunk(request_id, chunks[chunks.length - 1], true);
}

// Video commands stay on the authenticated socket. They have no text-outbox
// fallback and no replay on reconnect. A new snapshot can withdraw the offer.
function offerVideos(value: boolean) {
  if (videosOffered !== value) videoEpoch++;
  videosOffered = value;
}
export function operatorVideoSession() {
  const snapshot = voiceTransportSnapshot();
  if (!videosOffered || !snapshot.ready || !snapshot.credentialId) return;
  return { scope:voiceScopeHashForOutbox({serverIdentity:snapshot.serverIdentity, credentialId:snapshot.credentialId}),
    socket:snapshot.socketGeneration, epoch:videoEpoch };
}
export const videoRpc: VideoRpc = async (verb,fields) => {
  if (!operatorVideoSession()) throw voiceError('operator_videos_disabled');
  const type = 'chat_video.' + verb;
  return sendCommandOnSocket<Record<string,unknown>>({...fields,type}, 'video:' + type,{requestId:requestId('chat-video')});
};

// Only an explicit retry of a dispatched row asks the shared receipt queue.
// Silence, malformed replies and unrelated evidence cannot authorize a send.
export function queryVideoReceipt(entry: OutboxVideo): Promise<VideoReceipt> {
  const {target} = entry, id = videoPair(entry).request;
  if (!entry.attempt?.state || !entry.video || target.kind === 'thread' || entry.scopeHash !== operatorVideoSession()?.scope
      || !voiceTransportSnapshot().ready || receiptQueryInFlight?.requestId === id
      || queuedReceiptQueries.some(item => item.requestId === id)) return Promise.resolve('unknown');
  return new Promise(resolve => {
    const lookup: SendReceiptLookup = {requestId:id, toStreamId:target.id, finishVideo(result) {
      clearTimeout(timer);
      if (receiptQueryInFlight === lookup) receiptQueryInFlight = null;
      const index = queuedReceiptQueries.indexOf(lookup);
      if (index >= 0) queuedReceiptQueries.splice(index, 1);
      resolve(result);
      drainReceiptQueryQueue();
    }};
    const timer = setTimeout(() => lookup.finishVideo?.('unknown'), RPC_TIMEOUT_MS);
    enqueueReceiptLookup(lookup);
  });
}

export function videoEcho(entry: OutboxVideo) {
  const t = entry.target;
  if (!entry.video || t.kind === 'thread' || entry.scopeHash !== operatorVideoSession()?.scope) return false;
  const proof = {stream_id:t.id, optimistic_id:videoPair(entry).optimistic, attachments:[entry.video],
    video_home:t.kind === 'home', session_generation:t.kind === 'agent' ? t.generation : undefined};
  return peekEventsForStream(state,t.id).some(event => matchesVideoEcho(proof,event));
}

/**
 * Whether the service says that this run of an agent is over. An agent that opens again gets another generation, and the
 * service checks it inside its write, so nothing sent to this one can still arrive. Missing from the list says nothing.
 */
export async function agentRunOver(streamId: string, generation: string): Promise<boolean> {
  const reply = await sendCommand<{ stream_id?: unknown; session?: { session_generation?: unknown; status?: unknown; closed_at?: unknown } | null }>(
    { type: 'inspect_stream', stream_id: streamId, event_tail: 0 }, STATUS_LOG_READ).catch(() => undefined);
  const now = reply?.session?.session_generation;
  if (reply?.stream_id !== streamId || typeof now !== 'string' || !now) return false;
  return now !== generation || reply.session?.status === 'closed' && !!reply.session.closed_at;
}

/** What the thread says about a sent video. */
export async function queryThreadVideo(entry: OutboxVideo): Promise<VideoReceipt | Exclude<ThreadRecordResult, {state:'unknown'}>> {
  if (entry.target.kind !== 'thread' || entry.scopeHash !== operatorVideoSession()?.scope) return 'unknown';
  try {
    const frame = threadRecordLookup({thread_id:entry.target.id, request_id:videoPair(entry).request}, requestId('thread-status'));
    const result = decodeThreadRecord(await threadLedgerRpc(frame, frame.request_id), frame);
    return !result ? 'unknown' : result.state === 'unknown' ? 'absent' : result;
  } catch { return 'unknown'; }
}

/** The last look before a write, with nothing awaited in between, and the news that it may have been written. */
export type VideoWrite = { guard: () => void; written: () => void };
/** One append for the thread's own record. The service saves the message before any agent reads it. */
export async function sendThreadVideo(entry: OutboxVideo, write: VideoWrite) {
  const intent = videoThreadIntent(entry);
  if (!intent || !entry.attempt?.state || entry.scopeHash !== operatorVideoSession()?.scope) throw voiceError('video_unavailable');
  const frame = threadAppendFrame(intent);
  if (frame.type !== 'thread_ledger.thread.append.v2') throw voiceError('video_unavailable');
  const result = decodeThreadRecord(await threadLedgerRpc(frame, frame.request_id, undefined, write), frame);
  if (!result || result.state === 'unknown') throw voiceError('video_unconfirmed');
  return result;
}

/** Only the video worker dispatches its immutable entry. A retry uses the same
 * logical ID and prepared reference even when the first answer was lost. */
export async function sendPreparedVideo(entry: OutboxVideo, write: VideoWrite) {
  const t = entry.target, video = entry.video, {request, optimistic} = videoPair(entry);
  if (!video || t.kind === 'thread' || !entry.attempt?.state || entry.scopeHash !== operatorVideoSession()?.scope
    || pendingRequests.has(request) || outboxStore.get(entry.id)?.kind !== 'video') throw voiceError('video_unavailable');
  const session = state.sessions.find(s => s.stream_id === t.id);
  if (!session || (t.kind === 'home') !== isPentacleAssistantCompositeSession(session)
      || (t.kind === 'home' && ((session.capabilities?.thread_home_v2 === true) !== t.threadHome
        || (session.capabilities?.protected_home_v1 === true) !== t.protectedHome))
      || (t.kind === 'agent' && (session.session_generation !== t.generation || session.host !== t.host || session.session_name !== t.session)))
    throw voiceError('stale_session_generation');
  const frame = sendPayloadForSession(session, {text:entry.caption,optimisticId:optimistic,
    attachments:[{key:video.key, upload_id:video.upload_id, mime:video.mime}]});
  if (t.kind === 'agent') frame.expected_session_generation = t.generation;
  const thread = t.kind === 'agent' && t.thread;
  if (thread && expectedChatSupported) frame.expected_chat = { thread_id: thread, generation: t.generation };
  write.guard();
  const response = await sendCommandOnSocket<Record<string,unknown>>(frame,'video:send',{requestId:request,onDispatched:write.written});
  if (videoEcho(entry)) return;
  const composite = response.assistant_composite as {message_id?:unknown}|undefined;
  if ((response.to_stream_id !== undefined && response.to_stream_id !== t.id)
    || (t.kind === 'home' && composite?.message_id !== optimistic)
    || !(response.delivery === 'landed' || response.state === 'landed')) throw voiceError('video_unconfirmed');
  if (entry.scopeHash === operatorVideoSession()?.scope) void requestStreamEvents(t.id).catch(() => undefined);
}

/**
 * A document goes up as a managed upload with its name, in bounded pieces read
 * from the saved copy one at a time; the whole file is never one string. The
 * caller's request id is stable for that file, so a repeat returns the same
 * upload. Each piece is read only after the previous one was handed to the socket.
 */
export async function uploadDocumentBlob(args: {
  requestId: string;
  filename: string;
  bytes: number;
  readPiece: (offset: number, length: number) => Promise<string>;
  /** Throws when the connection or the ability this upload started on is gone; checked before every write. */
  guard?: () => void;
}): Promise<UploadBlobResult> {
  args.guard?.();
  await sendCommand<boolean>(
    { type: 'upload_blob_init', size_hint_bytes: args.bytes, purpose: DOCUMENT_UPLOAD_PURPOSE, filename: args.filename },
    'upload_blob',
    { requestId: args.requestId },
  );
  if (!Number.isSafeInteger(args.bytes) || args.bytes < 1) throw Object.assign(new Error('attachment_empty'), { code: 'attachment_empty' });
  for (let offset = 0; ;) {
    const length = Math.min(DOCUMENT_UPLOAD_PIECE_BYTES, args.bytes - offset);
    const piece = await args.readPiece(offset, length);
    args.guard?.();
    offset += length;
    if (offset >= args.bytes) return sendBlobChunk(args.requestId, piece, true);
    sendBlobChunk(args.requestId, piece, false);
  }
}

/** A voice take's images use v1 bytes, but remain bound to its original scope.
 * The caller captures scope before reading an owned image and supplies its
 * capture/delivery epoch guard. Generic/photo uploads deliberately retain the
 * existing uploadBlobBase64 contract.
 */
export async function uploadVoiceImageBase64(
  dataBase64: string,
  sizeHintBytes: number | undefined,
  options: {
    isCancelled: () => boolean;
    scope: {
      serverIdentity: string;
      credentialId: string;
      scopeGeneration: number;
      socketGeneration: number;
    };
  },
): Promise<UploadBlobResult> {
  // Copy caller-owned scope so a later mutable snapshot cannot retarget a leg.
  const scope = { ...options.scope };
  const isCancelled = options.isCancelled;
  const socket = ws;
  const guard = () => {
    if (isCancelled()) throw voiceError('voice_cancelled');
    const current = voiceTransportSnapshot();
    if (current.serverIdentity !== scope.serverIdentity || current.credentialId !== scope.credentialId
      || current.scopeGeneration !== scope.scopeGeneration) throw voiceError('voice_scope_mismatch');
    if (current.authNeeded) throw voiceError('auth_needed');
    if (!current.ready || !socket || ws !== socket || socket.readyState !== WebSocket.OPEN
      || current.socketGeneration !== scope.socketGeneration) throw voiceError('voice_transport_not_ready');
  };
  guard();
  const request_id = requestId('upload_blob');
  await sendCommand<boolean>(
    {
      type: 'upload_blob_init',
      ...(typeof sizeHintBytes === 'number' ? { size_hint_bytes: sizeHintBytes } : {}),
    },
    'upload_blob',
    { requestId: request_id },
  );
  guard();
  const chunks = base64Chunks(dataBase64);
  for (let index = 0; index < chunks.length - 1; index += 1) {
    guard();
    sendBlobChunk(request_id, chunks[index], false);
  }
  guard();
  const result = await sendBlobChunk(request_id, chunks[chunks.length - 1], true);
  guard();
  return result;
}

export interface TranscribeBlobResult {
  text: string;
  duration_s?: number;
  model?: string;
  vocabulary_version?: string;
}

/**
 * Transcribe an already-uploaded audio blob on the daemon (managed mic backend,
 * fleet vocabulary). Idempotent on request_id and content-addressed on blob_sha,
 * so a caller that reissues the SAME request_id on a socket-generation retry
 * never produces a second transcript. On failure the rejection's `code` carries
 * the daemon error_code (blob_unknown | mime_unsupported | backend_unavailable |
 * transcribe_failed | too_long) for a precise, user-facing message.
 */
export async function transcribeBlob(
  blobSha: string,
  mime: string,
  options: { requestId?: string; isCancelled?: () => boolean; voiceOperation?: VoiceOperation } = {},
): Promise<TranscribeBlobResult> {
  const guardCancellation = () => {
    if (options.isCancelled?.()) throw Object.assign(new Error('voice_cancelled'), { code: 'voice_cancelled' });
  };
  const id = options.requestId || requestId('transcribe');
  const voiceOperation = options.voiceOperation ? freezeVoiceJson(cloneVoiceJson(options.voiceOperation)) : undefined;
  const attempt = () => {
    guardCancellation();
    return sendCommand<TranscribeBlobResult>(
      { type: 'transcribe_blob', blob_sha: blobSha, mime, ...(voiceOperation ? { voice_operation: voiceOperation } : {}) },
      'transcribe', { requestId: id, ...(voiceOperation ? { timeoutMs: 130_000 } : {}) },
    );
  };
  try {
    return await attempt();
  } catch (error) {
    guardCancellation();
    // Daemon/domain failures carry a code. A command's own phase timeout is
    // also terminal; only loss of the transport gets this one replay.
    if (!(error instanceof Error) || 'code' in error || ![
      'Pentacle stream disconnected', 'Pentacle stream is not connected',
    ].includes(error.message)) throw error;
    const ready = await waitForTranscriptionConnection(options.isCancelled);
    guardCancellation();
    if (!ready) throw error;
    return attempt();
  }
}

function waitForTranscriptionConnection(isCancelled?: () => boolean): Promise<boolean> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (ready: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      listeners.delete(observe);
      resolve(ready);
    };
    const observe = () => {
      if (!subscribers || isCancelled?.()) finish(false);
      // Fresh inventory proves this socket's hello was admitted by the daemon;
      // OPEN alone is earlier than the authenticated handshake response.
      else if (state.connected && ws?.readyState === WebSocket.OPEN
        && sendInventoryGeneration === currentSocketGeneration) finish(true);
    };
    const timeout = setTimeout(() => finish(false), 15_000);
    listeners.add(observe);
    connect(); // The existing connection owner retains all sockets/backoff.
    observe();
  });
}

/**
 * Assemble the base64 payload of a fetch_blob response from its streamed chunks.
 *
 * The daemon streams blobs >1 MiB as multiple `fetch_blob.chunk` frames, each
 * INDEPENDENTLY base64-encoded. A non-final chunk whose byte length is not a
 * multiple of 3 (e.g. the 1 MiB = 1048576-byte chunk boundary) carries `=`
 * padding, so concatenating the base64 STRINGS and decoding once truncates the
 * blob at the first padded boundary (the historical "only first 1 MiB renders"
 * bug). Decode each chunk to bytes independently, concatenate the bytes, then
 * re-encode once into a single valid base64 string, preserving the
 * `FetchBlobResult.content_b64` contract consumed by attachmentFetch.ts.
 */
export function assembleFetchBlobChunks(chunks: string[]): string {
  if (chunks.length === 0) return '';
  // Single chunk (the <1 MiB path) is already a complete, valid base64 payload.
  if (chunks.length === 1) return chunks[0];
  const parts = chunks.map((chunk) => toByteArray(chunk));
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return fromByteArray(bytes);
}

export function fetchBlobBase64(blobSha: string, options: { maxBytes?: number } = {}): Promise<FetchBlobResult> {
  const trimmed = String(blobSha || '').trim();
  if (!trimmed) return Promise.reject(new Error('Missing blob sha'));
  return sendCommand<FetchBlobResult>(
    { type: 'fetch_blob', blob_sha: trimmed },
    'fetch_blob',
    { blobMaxBytes: options.maxBytes },
  );
}

export async function renamePentacleSession(args: {
  host: string;
  sessionName: string;
  displayName: string;
}) {
  const myGen = currentSocketGeneration;
  const session = await sendCommand<PentacleSessionSummary>(
    {
      type: 'rename',
      host: args.host,
      session_name: args.sessionName,
      display_name: args.displayName,
    },
    'rename',
  );
  if (!socketGenerationMatches(myGen)) return session;
  setState(applyPentacleSessionSummary(state, session));
  return session;
}

async function performPendingSessionClose(
  pending: PendingSessionClose,
  options: { force?: boolean } = {},
): Promise<CloseSessionResult> {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    schedulePendingCloseRetry();
    return { closed: false, deferred: false, queued: true };
  }
  try {
    const result = await sendCommand<CloseSessionResult>(
      {
        type: 'close',
        host: pending.host,
        session_name: pending.sessionName,
        // Force delete of an offline host is operator-confirmed: the operator has seen the
        // "<host> is offline" state and chosen Force delete, so send operator_confirm so the
        // daemon's operator-confirmed offline close applies (desktop parity).
        ...(options.force ? { force: true, operator_confirm: true } : { defer_if_working: true }),
      },
      options.force ? 'close-force' : 'close',
      { requestId: options.force ? requestId('close-force') : pending.requestId },
    );
    const current = pendingSessionCloses.get(pending.streamId);
    if (!current) return result;
    const next: PendingSessionClose = {
      ...current,
      // A deferred intent drains when the session quiesces; an immediate
      // (non-deferred) close has already succeeded. Both simply wait for
      // authoritative inventory removal rather than auto-retrying — re-dispatching
      // a close against an already-closed session can draw a not_found/unauthorized
      // reply and flip the row to a spurious "delete failed".
      state: result.deferred ? 'deferred' : 'accepted',
      ...(options.force ? { state: 'accepted' as const, forceRequested: false } : {}),
      intentId: result.intentId || current.intentId,
      sessionGeneration: result.sessionGeneration || current.sessionGeneration,
      nextAttemptAt: 0,
      errorCode: undefined,
      errorMessage: undefined,
    };
    pendingSessionCloses.set(pending.streamId, next);
    refreshPendingClosePresentation();
    await persistPendingSessionCloses();
    schedulePendingCloseRetry();
    return result;
  } catch (error) {
    const current = pendingSessionCloses.get(pending.streamId);
    if (!current) throw error;
    // A daemon-authoritative protected session must never leave a failed row that
    // advertises retry or force-delete controls the client has intentionally hidden.
    if (isTerminalCloseError(error)) {
      pendingSessionCloses.delete(pending.streamId);
      refreshPendingClosePresentation();
      await persistPendingSessionCloses();
      schedulePendingCloseRetry();
      throw error;
    }
    if (!options.force && isTransientCloseError(error)) {
      const next = await markPendingCloseRetry(current, error);
      return {
        closed: false,
        deferred: next.state === 'deferred',
        queued: true,
        intentId: next.intentId,
        sessionGeneration: next.sessionGeneration,
      };
    }
    pendingSessionCloses.set(pending.streamId, {
      ...current,
      state: 'failed',
      nextAttemptAt: 0,
      ...pendingCloseErrorFields(error, current.host),
    });
    refreshPendingClosePresentation();
    await persistPendingSessionCloses();
    throw error;
  }
}

function dispatchPendingSessionClose(
  pending: PendingSessionClose,
  options: { force?: boolean } = {},
): Promise<CloseSessionResult> {
  const active = pendingCloseInFlight.get(pending.streamId);
  if (active) {
    if (!options.force) return active;
    return active.catch(() => undefined).then(() => {
      const latest = pendingSessionCloses.get(pending.streamId);
      if (!latest) return { closed: true, deferred: false, queued: false };
      return dispatchPendingSessionClose(latest, options);
    });
  }
  const operation = performPendingSessionClose(pending, options);
  pendingCloseInFlight.set(pending.streamId, operation);
  void operation.finally(() => {
    if (pendingCloseInFlight.get(pending.streamId) === operation) {
      pendingCloseInFlight.delete(pending.streamId);
    }
  }).catch(() => undefined);
  return operation;
}

async function drainPendingSessionCloses() {
  await ensurePendingSessionClosesHydrated();
  if (
    !ws || ws.readyState !== WebSocket.OPEN ||
    pendingCloseInventoryGeneration !== currentSocketGeneration
  ) return;
  const now = Date.now();
  let expired = false;
  for (const [streamId, pending] of pendingSessionCloses) {
    if (
      (pending.state === 'queued' || pending.state === 'retrying') &&
      now - pending.requestedAt >= PENDING_CLOSE_TTL_MS
    ) {
      pendingSessionCloses.set(streamId, {
        ...pending,
        state: 'exhausted',
        nextAttemptAt: 0,
        errorCode: 'retry_exhausted',
        errorMessage: 'Automatic delete retries expired after 10 minutes.',
      });
      expired = true;
    }
  }
  if (expired) {
    refreshPendingClosePresentation();
    await persistPendingSessionCloses();
  }
  const due = [...pendingSessionCloses.values()].filter((pending) =>
    (pending.state === 'queued' || pending.state === 'retrying') && pending.nextAttemptAt <= now,
  );
  for (const pending of due) {
    await dispatchPendingSessionClose(pending, { force: pending.forceRequested === true }).catch(() => undefined);
  }
  schedulePendingCloseRetry();
}

async function reconcilePendingSessionCloses(sessions: PentacleSessionSummary[], generation: number) {
  await ensurePendingSessionClosesHydrated();
  if (!socketGenerationMatches(generation)) return;
  const byStream = new Map(sessions.map((session) => [session.stream_id, session]));
  const now = Date.now();
  let changed = false;
  const cancellationsToResume: string[] = [];
  for (const [streamId, pending] of pendingSessionCloses) {
    const session = byStream.get(streamId);
    if (!session) {
      // Absence is the only close signal the daemon sends, but a single omission is not proof:
      // start the grace and let sustained absence — or the timer below — finalize the removal.
      const firstAbsentAt = pendingCloseAbsentSince.get(streamId) ?? now;
      if (now - firstAbsentAt < PENDING_CLOSE_ABSENCE_GRACE_MS) {
        pendingCloseAbsentSince.set(streamId, firstAbsentAt);
        continue;
      }
      pendingCloseAbsentSince.delete(streamId);
      pendingSessionCloses.delete(streamId);
      changed = true;
      continue;
    }
    // Present again: the stream was never closed, so the grace restarts from scratch next time.
    pendingCloseAbsentSince.delete(streamId);
    const closeAware = session as CloseAwareSessionSummary;
    const currentGeneration = sessionGeneration(session);
    if (pending.sessionGeneration && currentGeneration && pending.sessionGeneration !== currentGeneration) {
      pendingSessionCloses.delete(streamId);
      changed = true;
      continue;
    }
    if (pending.sessionGeneration && !currentGeneration) {
      pendingSessionCloses.set(streamId, {
        ...pending,
        state: 'failed',
        nextAttemptAt: 0,
        errorCode: 'close_generation_unavailable',
        errorMessage: 'The current session generation could not be verified. Refresh before deleting.',
      });
      changed = true;
      continue;
    }
    if (pending.state === 'cancelling') {
      if (!closeAware.close_pending) {
        pendingSessionCloses.delete(streamId);
      } else if (closeAware.close_intent_id) {
        pendingSessionCloses.set(streamId, {
          ...pending,
          intentId: closeAware.close_intent_id,
          sessionGeneration: currentGeneration || pending.sessionGeneration,
          errorCode: undefined,
          errorMessage: undefined,
        });
        cancellationsToResume.push(streamId);
      } else {
        pendingSessionCloses.set(streamId, {
          ...pending,
          state: 'failed',
          nextAttemptAt: 0,
          errorCode: 'close_cancel_missing_intent',
          errorMessage: 'The pending delete could not be identified for cancellation. Refresh and retry.',
        });
      }
      changed = true;
      continue;
    }
    if (closeAware.close_pending) {
      const next: PendingSessionClose = {
        ...pending,
        state: pending.forceRequested ? 'queued' : 'deferred',
        intentId: closeAware.close_intent_id || pending.intentId,
        sessionGeneration: currentGeneration || pending.sessionGeneration,
        nextAttemptAt: pending.forceRequested ? Date.now() : 0,
        errorCode: undefined,
        errorMessage: undefined,
      };
      if (
        next.state !== pending.state || next.intentId !== pending.intentId ||
        next.sessionGeneration !== pending.sessionGeneration ||
        next.errorCode !== pending.errorCode || next.errorMessage !== pending.errorMessage
      ) {
        pendingSessionCloses.set(streamId, next);
        changed = true;
      }
    }
  }
  pendingCloseInventoryGeneration = generation;
  if (changed) {
    refreshPendingClosePresentation();
    await persistPendingSessionCloses();
  }
  for (const streamId of cancellationsToResume) {
    await cancelPendingSessionClose(streamId).catch(() => undefined);
  }
  await drainPendingSessionCloses();
}

export async function closePentacleSession(args: {
  host: string;
  sessionName: string;
  streamId: string;
}): Promise<CloseSessionResult> {
  await ensurePendingSessionClosesHydrated();
  const existing = pendingSessionCloses.get(args.streamId);
  if (existing) {
    return {
      closed: false,
      deferred: existing.state === 'deferred',
      queued: true,
      intentId: existing.intentId,
      sessionGeneration: existing.sessionGeneration,
    };
  }
  const now = Date.now();
  const pending: PendingSessionClose = {
    streamId: args.streamId,
    host: args.host,
    sessionName: args.sessionName,
    sessionGeneration: sessionGeneration(state.sessions.find((session) => session.stream_id === args.streamId)),
    requestId: requestId('close'),
    requestedAt: now,
    attempt: 0,
    nextAttemptAt: now,
    state: 'queued',
  };
  pendingSessionCloses.set(args.streamId, pending);
  // A new intent starts with a clean slate: never inherit absence accrued by a prior one.
  pendingCloseAbsentSince.delete(args.streamId);
  refreshPendingClosePresentation();
  try {
    await persistPendingSessionCloses();
  } catch (error) {
    pendingSessionCloses.delete(args.streamId);
    refreshPendingClosePresentation();
    throw error;
  }
  return dispatchPendingSessionClose(pending);
}

export async function retryPendingSessionClose(streamId: string) {
  await ensurePendingSessionClosesHydrated();
  const pending = pendingSessionCloses.get(streamId);
  if (!pending) return false;
  const now = Date.now();
  const next: PendingSessionClose = {
    ...pending,
    requestedAt: now,
    attempt: 0,
    nextAttemptAt: now,
    state: 'queued',
    forceRequested: false,
    errorCode: undefined,
    errorMessage: undefined,
  };
  pendingSessionCloses.set(streamId, next);
  refreshPendingClosePresentation();
  await persistPendingSessionCloses();
  await drainPendingSessionCloses();
  return true;
}

export async function cancelPendingSessionClose(streamId: string) {
  await ensurePendingSessionClosesHydrated();
  let pending = pendingSessionCloses.get(streamId);
  if (!pending) return false;
  let closeResult: CloseSessionResult | undefined;
  const active = pendingCloseInFlight.get(streamId);
  if (active) {
    pendingSessionCloses.set(streamId, {
      ...pending,
      state: 'cancelling',
      nextAttemptAt: 0,
      errorCode: undefined,
      errorMessage: undefined,
    });
    refreshPendingClosePresentation();
    await persistPendingSessionCloses();
    try {
      closeResult = await active;
    } catch {
      // A rejected close created no deferred intent; local cancellation is safe.
    }
    pending = pendingSessionCloses.get(streamId);
    if (!pending) return true;
  }
  if (pending.intentId && pending.sessionGeneration) {
    try {
      await sendCommand<boolean>({
        type: 'close.cancel',
        host: pending.host,
        session_name: pending.sessionName,
        intent_id: pending.intentId,
        session_generation: pending.sessionGeneration,
      }, 'close-cancel');
    } catch (error) {
      pendingSessionCloses.set(streamId, {
        ...pending,
        state: 'failed',
        nextAttemptAt: 0,
        ...pendingCloseErrorFields(error, pending.host),
      });
      refreshPendingClosePresentation();
      await persistPendingSessionCloses();
      throw error;
    }
  } else if (closeResult?.closed) {
    const error = new CloseSessionError('close_cancel_not_pending', 'The session close already started and can no longer be cancelled.');
    pendingSessionCloses.set(streamId, {
      ...pending,
      state: 'failed',
      nextAttemptAt: 0,
      ...pendingCloseErrorFields(error, pending.host),
    });
    refreshPendingClosePresentation();
    await persistPendingSessionCloses();
    throw error;
  } else if (closeResult?.queued && pending.state !== 'queued') {
    const error = new CloseSessionError(
      'close_cancel_ambiguous',
      'The delete request may have reached the server. Retry before cancelling.',
    );
    pendingSessionCloses.set(streamId, {
      ...pending,
      state: 'failed',
      nextAttemptAt: 0,
      ...pendingCloseErrorFields(error, pending.host),
    });
    refreshPendingClosePresentation();
    await persistPendingSessionCloses();
    throw error;
  }
  pendingSessionCloses.delete(streamId);
  refreshPendingClosePresentation();
  await persistPendingSessionCloses();
  schedulePendingCloseRetry();
  return true;
}

export async function forcePendingSessionClose(streamId: string) {
  await ensurePendingSessionClosesHydrated();
  const pending = pendingSessionCloses.get(streamId);
  if (!pending) return false;
  const next: PendingSessionClose = {
    ...pending,
    requestedAt: Date.now(),
    nextAttemptAt: Date.now(),
    state: 'queued',
    forceRequested: true,
    errorCode: undefined,
    errorMessage: undefined,
  };
  pendingSessionCloses.set(streamId, next);
  refreshPendingClosePresentation();
  await persistPendingSessionCloses();
  await drainPendingSessionCloses();
  return true;
}

export async function registerPentaclePushToken(args: {
  pushToken: string;
  platform: string;
  deviceName?: string;
}) {
  return sendCommand<boolean>(
    {
      type: 'register_push',
      push_token: args.pushToken,
      platform: args.platform,
      device_name: args.deviceName || '',
    },
    'register-push',
  );
}

// Fetch the current notification list (optionally filtered by state / limited).
// The reply (`notification.list.ok`) populates state.notifications via
// applyNotificationList so the Updates screen backfills on mount/focus; the
// live `notification` broadcast keeps it fresh afterwards.
export const NOTIFICATION_BACKFILL_LIMIT = 100;

function applyOpenQuestionRead(rows: readonly OpenQuestionRow[], generation: number, version: number, readNumber: number) {
  if (readNumber < latestOpenQuestionRead) return;
  latestOpenQuestionRead = readNumber;
  const changedAfterRead = notificationChangedAfter(version);
  const held = new Map(state.notifications.map(record => [record.notification_id, record]));
  // A held card whose seat differs from the complete row was moved (handoff)
  // while this client was away; refetch its projection like a missing card.
  const stale = (id: string, row: OpenQuestionRow) => {
    const seat = held.get(id)?.question?.producer_stream_id;
    return !!row.producer_stream_id && !!seat && seat !== row.producer_stream_id;
  };
  const missing = [...new Set(rows.flatMap(row => {
    const id = row?.notification_id;
    return row?.state === 'open' && row.question_id && id && (!held.has(id) || stale(id, row)) && !changedAfterRead(id) ? [id] : [];
  }))];
  const apply = (projections: readonly PentacleNotification[]) => {
    if (generation !== currentSocketGeneration || readNumber !== latestOpenQuestionRead) return;
    const next = mergeCompleteQuestionRead(state.notifications, rows, changedAfterRead, projections);
    const retained = new Map(next.map(record => [record.notification_id, record]));
    for (const previous of state.notifications) {
      if (!isOpenDurableNotification(previous)) continue;
      const record = retained.get(previous.notification_id);
      if (!record || !isOpenDurableNotification(record)) rememberNotificationChange(previous.notification_id);
    }
    setState(applyNotificationList(state, next));
  };
  if (!missing.length) {
    apply([]);
    return;
  }

  // The complete list carries durable IDs. The notification projection also
  // carries the current assistant binding used to place the recovered card.
  const reads: Promise<PentacleNotification[]>[] = [];
  for (let index = 0; index < missing.length; index += NOTIFICATION_BACKFILL_LIMIT) {
    const ids = missing.slice(index, index + NOTIFICATION_BACKFILL_LIMIT);
    reads.push(sendCommand<PentacleNotification[]>(
      { type: 'notification.list', notification_ids: ids }, 'prompt-list-notifications',
    ).catch(() => []));
  }
  void Promise.all(reads).then(replies => apply(replies.flat()));
}

function readOpenQuestions() {
  void sendCommand<boolean>({ type: 'prompt.list', open: true }, 'prompt-list').catch(() => undefined);
}

// Chats share one small recovery read for answers with no transcript echo.
// Opening another chat or returning to it must not page through notifications.
let recentAnswersGeneration = -1;

export async function listNotifications(args: {
  states?: string[];
  limit?: number;
  notificationIds?: string[];
  recentAnswers?: boolean;
} = {}): Promise<PentacleNotification[]> {
  const payload: Record<string, unknown> = { type: 'notification.list' };
  if (args.notificationIds) {
    payload.notification_ids = args.notificationIds;
    return sendCommand<PentacleNotification[]>(payload, 'notification-lookup');
  }
  if (args.recentAnswers) {
    if (recentAnswersGeneration === currentSocketGeneration) return [];
    recentAnswersGeneration = currentSocketGeneration;
    return sendCommand<PentacleNotification[]>({
      ...payload, states: ['answered', 'resolved'], limit: 5,
    }, 'notification-lookup');
  }
  if (Array.isArray(args.states)) payload.states = args.states;
  if (typeof args.limit === 'number') payload.limit = args.limit;
  readOpenQuestions();
  return sendCommand<PentacleNotification[]>(payload, 'notification-list');
}

// Resolve an open notification via one of its declared action kinds.
// Authenticates implicitly over the already-authenticated mobile-token
// socket (operator approved reusing the mobile device token). The reply
// (`notification.resolve.ok`) carries the updated record, applied in place
// via applyNotificationFrame.
export type ResolveNotificationArgs = {
  notification_id: string;
  action_kind: PentacleNotification['actions'][number]['kind'];
  question_id?: string;
  // B1 (Spec-QA Round 1): forward the clicked action's stable id so the daemon
  // resolves the EXACT action on multi-button notifications. Omitted on legacy
  // single-action notifications → daemon falls back to first-of-kind.
  action_id?: string;
  choice?: boolean;
  selections?: string[];
  text?: string;
  custom_text?: string;
  note?: string;
  by?: string;
};

type ClientNotification = PentacleNotification & {
  client_resolution_pending?: boolean;
  client_resolution_error?: string;
};

export function buildNotificationResolvePayload(args: ResolveNotificationArgs): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    type: 'notification.resolve',
    notification_id: args.notification_id,
    action_kind: args.action_kind,
  };
  if (typeof args.question_id === 'string') payload.question_id = args.question_id;
  if (typeof args.action_id === 'string') payload.action_id = args.action_id;
  if (typeof args.choice === 'boolean') payload.choice = args.choice;
  if (Array.isArray(args.selections)) payload.selections = args.selections;
  if (typeof args.text === 'string') payload.text = args.text;
  if (typeof args.custom_text === 'string') payload.custom_text = args.custom_text;
  if (typeof args.note === 'string') payload.note = args.note;
  if (typeof args.by === 'string') payload.by = args.by;
  return payload;
}

export async function resolveNotification(args: ResolveNotificationArgs): Promise<PentacleNotification | true> {
  const payload = buildNotificationResolvePayload(args);
  logTelemetry(TELEMETRY_EVENTS.NOTIFICATION_RESOLVE_SENT, {
    notification_id: args.notification_id,
    action_kind: args.action_kind,
    ...(typeof args.question_id === 'string' ? { question_id: args.question_id } : {}),
    ...(typeof args.action_id === 'string' ? { action_id: args.action_id } : {}),
    ...(Array.isArray(args.selections) ? { selection_count: args.selections.length } : {}),
    ...(typeof args.text === 'string' ? { text_present: args.text.trim().length > 0 } : {}),
    ...(typeof args.custom_text === 'string' ? { custom_text_present: args.custom_text.trim().length > 0 } : {}),
    ...(typeof args.note === 'string' ? { note_present: args.note.trim().length > 0 } : {}),
  });
  const current = state.notifications.find(
    (notification) => notification.notification_id === args.notification_id,
  ) as ClientNotification | undefined;
  const original = current
    ? ({ ...current, client_resolution_pending: false, client_resolution_error: undefined } as ClientNotification)
    : undefined;
  if (original) {
    setState(applyNotificationFrame(state, {
      ...original,
      client_resolution_pending: true,
    } as ClientNotification));
  }
  // §A: register the resolve as a reconnect survivor so a transport cut auto-replays
  // it once per generation (same guarantees as a message send) instead of rejecting
  // and forcing a manual re-answer. A stable request_id is reused across replays; the
  // daemon's §B path dedups on notification identity, so replay is at-most-once.
  const notificationId = args.notification_id;
  const existing = pendingNotificationResolves[notificationId];
  const request_id = existing?.request_id ?? requestId('notification-resolve');
  const now = Date.now();
  const connected = !!ws && ws.readyState === WebSocket.OPEN;
  pendingNotificationResolves = {
    ...pendingNotificationResolves,
    [notificationId]: {
      notification_id: notificationId,
      args,
      payload,
      request_id,
      status: connected ? 'dispatched' : 'queued',
      socket_generation: currentSocketGeneration,
      window_started_at: connected ? now : null,
      created_at: existing?.created_at ?? now,
      reconnect_count: existing?.reconnect_count ?? 0,
    },
  };
  const scope = currentOutboxScope(), scopeGeneration = voiceScopeGeneration;
  if (scope) {
    await outboxStore.setScope(scope);
    if (scopeGeneration !== voiceScopeGeneration) throw voiceError('auth_needed');
    await outboxStore.put({ kind: 'notification_resolve', id: request_id, frame: { ...payload, request_id }, survivor: pendingNotificationResolves[notificationId] as unknown as Record<string, unknown>, createdAt: existing?.created_at ?? now }, voiceScopeHashForOutbox(scope));
  }
  // After an account change the saved answer waits for its own account.
  if (!connected || scopeGeneration !== voiceScopeGeneration) {
    // Offline at answer time: the resolve is durably queued for the next reconnect,
    // not discarded. Report optimistic success so the card stays "sending" and the
    // caller keeps the answer; the reconnect boundary drives it.
    return true;
  }
  return dispatchNotificationResolve(notificationId);
}

export async function snoozeDaemonPrompt(questionId: string, until: string | null): Promise<true> {
  const request_id = requestId('prompt-snooze');
  const payload = { type: 'prompt.snooze', question_id: questionId, until, request_id };
  const scope = currentOutboxScope();
  if (!scope) return sendCommand<true>(payload, 'prompt-snooze', { requestId: request_id });
  const generation = voiceScopeGeneration;
  await outboxStore.setScope(scope);
  if (generation !== voiceScopeGeneration) throw voiceError('auth_needed');
  await outboxStore.put({ kind: 'prompt_snooze', id: request_id, frame: payload, createdAt: Date.now() });
  if (generation !== voiceScopeGeneration) throw voiceError('auth_needed');
  if (state.connected) await dispatchOutboxAnswer(request_id);
  return true;
}

// A close is the one fixed decline. Never draft it, optimistically resolve it, or queue a later send.
export function declineSecretView(questionId: string): Promise<true> {
  if (!secretViewConnection()) return Promise.reject(new Error('reconnect'));
  const request_id = requestId('prompt-answer');
  return dispatchPrompt(buildDaemonQuestionAnswer({
    request_id, question_id: questionId, selections: ['not_shown'],
  }), request_id);
}

export async function answerDaemonPrompt(
  args: { questionId: string; selections?: string[]; text?: string; thread?: ThreadQuestionBinding;
    planRevision?: string; notificationId?: string; optimisticId?: string },
): Promise<true> {
  const request_id = requestId('prompt-answer');
  const payload = buildDaemonQuestionAnswer({ request_id, question_id: args.questionId, selections: args.selections,
    text: args.text, plan_revision: args.planRevision });
  if (process.env.EXPO_PUBLIC_HARNESS === '1' && harnessRuntime.isArmed()) {
    logTelemetry(MOBILE_TELEMETRY_EVENTS.HARNESS_UI_TRACE as Parameters<typeof logTelemetry>[0], {
      kind: 'prompt_answer_dispatched',
      question_id: args.questionId,
      text_present: Boolean(args.text?.trim()),
      selection_count: args.selections?.length ?? 0,
    });
  }
  const scope = currentOutboxScope();
  if (!scope) return dispatchPrompt(payload, request_id, args.thread);
  const access = args.thread && threadAccess(args.thread.threadId);
  const generation = voiceScopeGeneration;
  await outboxStore.setScope(scope);
  const entry = {id: request_id, frame: payload, createdAt: Date.now(),
    ...(args.optimisticId && { optimisticId: args.optimisticId }) };
  if (generation !== voiceScopeGeneration || outboxStore.scopeHash() !== voiceScopeHashForOutbox(scope)) throw voiceError('auth_needed');
  await outboxStore.put(args.thread
    ? {...entry, kind: 'thread_prompt_answer', thread: args.thread, notificationId: args.thread.notificationId}
    : {...entry, kind: 'prompt_answer', notificationId: args.notificationId
        ?? selectOptimisticQuestionAnswerIdentities(state).find(v => v.questionId === args.questionId)?.notificationId});
  if (!state.connected) return true;
  await dispatchOutboxAnswer(request_id, access); return true;
}

function clearPendingNotificationResolve(notificationId: string) {
  if (!pendingNotificationResolves[notificationId]) return;
  const { [notificationId]: _removed, ...rest } = pendingNotificationResolves;
  pendingNotificationResolves = rest;
  const saved = outboxStore.snapshot().entries.find(e => e.kind === 'notification_resolve' && e.survivor.notification_id === notificationId);
  if (saved) void outboxStore.remove(saved.id);
}

function surfaceNotificationResolveError(notificationId: string, message: string) {
  const latest = state.notifications.find(
    (notification) => notification.notification_id === notificationId,
  ) as ClientNotification | undefined;
  if (!latest) return;
  setState(applyNotificationFrame(state, {
    ...latest,
    client_resolution_pending: false,
    client_resolution_error: message,
  } as ClientNotification));
}

// Drive one registered resolve on the wire. A terminal frame settles and removes
// the survivor. An ambiguous transport cut (socket closed / generation advanced)
// keeps it queued for the next reconnect and reports optimistic success so the
// answer is not discarded; a hard server rejection surfaces a recoverable error.
async function dispatchNotificationResolve(notificationId: string): Promise<PentacleNotification | true> {
  const entry = pendingNotificationResolves[notificationId];
  if (!entry) return true;
  const dispatchGeneration = currentSocketGeneration;
  const scope = currentOutboxScope(), scopeGeneration = voiceScopeGeneration;
  try {
    const result = await sendCommand<PentacleNotification | true>(
      entry.payload,
      'notification-resolve',
      { requestId: entry.request_id },
    );
    clearPendingNotificationResolve(notificationId);
    return result;
  } catch (error) {
    // The account changed: the saved answer comes back with it.
    if (scope && scopeGeneration !== voiceScopeGeneration) return true;
    const stillQueued = pendingNotificationResolves[notificationId];
    if (!stillQueued) {
      // Already terminalized elsewhere (e.g. the 1012 handler surfaced its own
      // specific message on close). Do not clobber it with a generic one.
      throw error;
    }
    const transportCut = !ws || ws.readyState !== WebSocket.OPEN || currentSocketGeneration !== dispatchGeneration;
    if (transportCut) {
      // Ambiguous cut — keep the survivor queued for the next reconnect generation.
      pendingNotificationResolves = {
        ...pendingNotificationResolves,
        [notificationId]: { ...stillQueued, status: 'queued' },
      };
      return true;
    }
    clearPendingNotificationResolve(notificationId);
    surfaceNotificationResolveError(notificationId, error instanceof Error ? error.message : 'Action failed');
    throw error;
  }
}

// Reconnect-boundary replay of every re-armed resolve survivor for this generation,
// alongside dispatchOfflineQueuedSends. Each is re-driven exactly once per generation.
function dispatchOfflineQueuedNotificationResolves(generation: number) {
  for (const notificationId of eligibleNotificationResolveReplayIds(pendingNotificationResolves)) {
    const entry = pendingNotificationResolves[notificationId];
    if (!entry || entry.socket_generation !== generation || pendingRequests.has(entry.request_id)) continue;
    void dispatchNotificationResolve(notificationId).catch(() => {
      // A hard error is already surfaced on the card; a further transport cut
      // leaves the survivor queued for the next reconnect generation.
    });
  }
}

export async function readPentacleThread(args: {
  parentStreamId: string;
  childStreamId: string;
  limit?: number;
  cursor?: string;
}): Promise<Extract<ThreadReadResponse, { ok: true }>> {
  const result = await sendCommand<ThreadReadResponse>({
    type: 'thread.read',
    parent_stream_id: args.parentStreamId,
    child_stream_id: args.childStreamId,
    ...(args.limit === undefined ? {} : { limit: args.limit }),
    ...(args.cursor === undefined ? {} : { cursor: args.cursor }),
  }, 'thread-read');
  if (!result.ok) throw new Error(result.message);
  return result;
}

export async function dismissQuestion(args: {
  host: string;
  sessionName: string;
  questionKey: string;
  text?: string;
}): Promise<DismissQuestionResult> {
  const payload: Record<string, unknown> = {
    type: 'question.dismiss',
    host: args.host,
    session_name: args.sessionName,
    question_key: args.questionKey,
  };
  if (args.text !== undefined) payload.text = args.text;
  return sendCommand<DismissQuestionResult>(payload, 'question-dismiss');
}

export function clearPentacleDraft(streamId: string) {
  setState(clearPentacleStreamDraft(state, streamId));
}

/**
 * Harness-only: force-close the underlying WebSocket with a custom reason
 * (default `harness_forced`). Used by `disconnect_after_send` scenarios to
 * simulate a mid-send drop. The normal `onclose` handler still fires —
 * `scheduleReconnect` will run and the stream re-establishes via the
 * default reconnect path.
 *
 * Mirrors the inline `ws?.close(4000, 'harness_forced')` already used by
 * `force_ws_reconnect` in `ws.onopen`, but exposed as a module-level
 * function so harness action handlers can invoke it on demand.
 *
 * Returns true if the socket was open and a close was issued, false
 * otherwise (already closed / never connected).
 */
export function harnessForceCloseWs(reason: string = 'harness_forced'): boolean {
  if (!ws) return false;
  try {
    ws.close(4000, reason);
  } catch {
    return false;
  }
  return true;
}

export function harnessActivateSilentHalfOpen(): boolean {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1') return false;
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  const socket = ws;
  const generation = currentSocketGeneration;
  harnessSilentHalfOpenActive = true;
  harnessSilentHalfOpenGeneration = generation;
  harnessSilentHalfOpenDropCount = 0;
  try {
    (socket as WebSocket & { close: WebSocket['close'] }).close = ((code?: number, reason?: string) => {
      logTelemetry(TELEMETRY_EVENTS.HARNESS_SILENT_HALF_OPEN_CLOSE_SUPPRESSED, {
        generation,
        code: Number(code || 0),
        reason: String(reason || ''),
      });
      const delayMs = Math.max(0, Number(harnessRuntime.getParam('stale_onclose_delay_ms') || 3000) || 3000);
      setTimeout(() => {
        const onclose = socket.onclose;
        if (typeof onclose !== 'function') return;
        logTelemetry(TELEMETRY_EVENTS.HARNESS_SILENT_HALF_OPEN_LATE_ONCLOSE_FIRED, {
          generation,
          code: Number(code || 0),
          reason: String(reason || ''),
          delay_ms: delayMs,
        });
        try {
          onclose.call(socket, {
            code: Number(code || 0),
            reason: String(reason || ''),
            wasClean: false,
          } as CloseEvent);
        } catch {}
      }, delayMs);
    }) as WebSocket['close'];
  } catch {}
  logTelemetry(TELEMETRY_EVENTS.HARNESS_SILENT_HALF_OPEN_ARMED, {
    generation,
    ready_state: socket.readyState,
  });
  if (usesFocusedFastLiveness()) sendFocusedLivenessProbe(generation, socket, 'focused_heartbeat');
  return true;
}

export function reconnectPentacleStream(
  reason: 'refresh' | 'credential-change' | 'endpoint-change' = 'refresh',
) {
  // Screenshot harness: no-op. setPentacleAuthToken/setPentacleWsUrl call this
  // during token load; without the guard they would WIPE the seeded fixture
  // state (sessions/events/etc.) before the first paint.
  if (process.env.EXPO_PUBLIC_SCREENSHOT_HARNESS === '1' && harnessOffline) return;
  clearDisconnectBannerTimer();
  pendingReconnectSurvivorGeneration ??= currentSocketGeneration;
  failAmbiguousOptimisticSends(currentSocketGeneration, 'delivery_unconfirmed_after_disconnect');
  const keepHome = reason === 'refresh' ? assistantInventory?.stream_id ?? heldOriginIdentity?.streamId : undefined;
  invalidateCurrentSocketGeneration(!!keepHome);
  if (keepHome && heldOriginIdentity) {
    // Refresh retires supplementary records and reply bindings. Display proof
    // waits for a new inventory exactly as it does through a plain drop.
    heldOriginIdentity.refreshed = true;
    assistantHomeIdentityEpoch++;
  }
  clearTimers();
  failPendingRequests(new Error('Pentacle stream disconnected'));
  forgetChatRuns(keepHome);
  intentPrefetchQueue.clear();
  deferredIntentPrefetches.clear();
  const preserveHarnessEvents = process.env.EXPO_PUBLIC_HARNESS === '1' &&
    harnessRuntime.isArmed() && harnessRuntime.hasAction('all_chats_regression');
  const crossesAccountBoundary = reason === 'credential-change' || reason === 'endpoint-change';
  if (crossesAccountBoundary) { resetVoiceScope(); refusedSendRequests.clear(); }
  if (crossesAccountBoundary && state.homeProfile) {
    streamSliceCache.clear();
    sessionShellSliceCache.clear();
    optimisticQuestionAnswers.clear();
    queuedOptimisticDispatchRequests.clear();
  }
  const refreshed = mutatePentacleEventBuckets({
    ...state,
    connected: false,
    connecting: true,
    hasHydrated: false,
    // What was wrong with the earlier sign-in or address says nothing about this one.
    lastError: crossesAccountBoundary ? undefined : state.lastError,
    ...(crossesAccountBoundary && state.homeProfile ? { homeProfile: undefined, notifications: [], messageSummaries: undefined } : {}),
    drafts: crossesAccountBoundary ? {} : state.drafts,
    sessions: crossesAccountBoundary ? [] : state.sessions,
    hosts: crossesAccountBoundary ? {} : state.hosts,
    workLaneUpdatesSupported: crossesAccountBoundary ? false : state.workLaneUpdatesSupported,
    updates: crossesAccountBoundary ? [] : state.updates,
    optimisticSends: crossesAccountBoundary ? {} : state.optimisticSends,
    optimisticByRequestId: crossesAccountBoundary ? {} : state.optimisticByRequestId,
    workingByStream: crossesAccountBoundary ? {} : state.workingByStream,
    workingKeptSince: crossesAccountBoundary ? {} : state.workingKeptSince,
  }, preserveHarnessEvents
    ? { type: 'snapshot-replace', events: state.events }
    : { type: 'reset', reason });
  setState(keepHome && !preserveHarnessEvents ? mutatePentacleEventBuckets(refreshed, {
    type:'snapshot-replace', events:peekEventsForStream(state, keepHome), retainedStreamIds:[keepHome],
  }) : refreshed);
  if (ws) {
    ws.close();
    ws = null;
  }
  if (crossesAccountBoundary) {
    endServiceHold();
    pendingNotificationResolves = {};
  }
  connect();
}

export function registerFocusedPentacleStream(streamId: string) {
  const registeredStreamId = String(streamId || '').trim();
  if (!registeredStreamId) return () => undefined;
  focusedStreamId = registeredStreamId;
  setState(mutatePentacleEventBuckets(
    mutatePentacleEventBuckets(state, {
      type: 'set-pin',
      streamId: registeredStreamId,
      pin: 'focused',
      pinned: true,
    }),
    { type: 'touch', streamId: registeredStreamId, source: 'focus' },
  ));
  const deferred = deferredBackgroundLiveEventsByStream.get(registeredStreamId);
  if (deferred) {
    if (deferred.length) liveStreamEventBatch = [...deferred, ...liveStreamEventBatch];
    deferredBackgroundLiveEventsByStream.delete(registeredStreamId);
  }
  // First-open working seed: WORKING/DRAFT events for this stream that arrived
  // before focus were batched (shouldApplyLiveEventImmediately defers them while
  // focusedStreamId !== streamId). The batch flush below routes through
  // applyRequestStreamEvents → applyFetchedStreamEvents, which STRIPS WORKING/
  // DRAFT — so those working seeds would be dropped (app:reducer=0) and the
  // composer's pre-dispatch working-check would miss them. Apply this stream's
  // batched WORKING/DRAFT here via the per-event reducer so working is derived at
  // registration, before the composer window. WORKING/DRAFT carry no transcript
  // row, so applying them ahead of the content flush preserves daemon_seq order
  // and the USER-first flush guarantee for the remaining (content) batch.
  if (liveStreamEventBatch.length) {
    const workingSeeds: PentacleEvent[] = [];
    const remainingBatch: PentacleEvent[] = [];
    for (const event of liveStreamEventBatch) {
      const kind = String(event.kind || '').toUpperCase();
      if (
        String(event.stream_id || '') === registeredStreamId &&
        (kind === 'WORKING' || kind === 'DRAFT')
      ) {
        workingSeeds.push(event);
      } else {
        remainingBatch.push(event);
      }
    }
    if (workingSeeds.length) {
      liveStreamEventBatch = remainingBatch;
      for (const event of workingSeeds) {
        liveImmediateApplyReason = `focus-working-seed:${String(event.kind || '').toUpperCase()}`;
        applyEvent(event);
      }
    }
  }
  // Drain any batched live events on focus so a newly-opened chat shows the
  // latest rows immediately instead of after the batch delay (≤240ms) — and
  // so the final non-immediate event of a burst (which relies on the batch
  // timer) can never be left stranded behind the synthesized placeholder row.
  flushLiveStreamEventBatch();
  // A read asked for its waiting rows alone is now the read of an opened chat, with what follows it.
  const onItsWay = streamEventsInFlight.get(streamEventsInFlightKey(registeredStreamId, 'prefetch'));
  if (onItsWay) onItsWay.background = false;
  noteChatBehind();
  refreshHeartbeatTimer();
  requestFocusedProbe('focus');
  return () => {
    const remainingLiveBatch = [];
    const deferredForStream = [];
    for (const event of liveStreamEventBatch) {
      if (String(event.stream_id || '') === registeredStreamId) {
        deferredForStream.push(event);
      } else {
        remainingLiveBatch.push(event);
      }
    }
    const nextDeferredForStream = [
      ...(deferredBackgroundLiveEventsByStream.get(registeredStreamId) || []),
      ...deferredForStream,
    ];
    if (nextDeferredForStream.length) {
      deferredBackgroundLiveEventsByStream.set(registeredStreamId, nextDeferredForStream);
    } else {
      deferredBackgroundLiveEventsByStream.delete(registeredStreamId);
    }
    if (deferredForStream.length) {
      liveStreamEventBatch = remainingLiveBatch;
    }
    if (liveStreamEventsTimer && deferredForStream.length) {
      clearTimeout(liveStreamEventsTimer);
      liveStreamEventsTimer = null;
      if (liveStreamEventBatch.length) armLiveStreamBatchWindow();
    }
    if (focusedStreamId === registeredStreamId) {
      focusedStreamId = null;
      const read = chatReaders.has(registeredStreamId);
      if (read) readerExpanded.add(registeredStreamId);
      setState(mutatePentacleEventBuckets({
        ...state,
        historyExpandedStreamIds: state.historyExpandedStreamIds?.filter((id) => read || id !== registeredStreamId),
      }, {
        type: 'set-pin',
        streamId: registeredStreamId,
        pin: 'focused',
        pinned: false,
      }));
      noteChatBehind();
      refreshHeartbeatTimer();
    }
  };
}

export function __getFocusedPentacleStreamForTests() {
  return focusedStreamId;
}

export function __resetPentacleStreamForTests() {
  resetVoiceScope();
  voiceEvidenceListeners.clear();
  invalidateCurrentSocketGeneration();
  clearTimers();
  clearDisconnectBannerTimer();
  failPendingRequests(new Error('test reset'));
  queuedOptimisticDispatchRequests.clear();
  refusedSendRequests.clear();
  sendInventoryGeneration = null;
  pendingNotificationResolves = {};
  if (ws) {
    try {
      ws.close();
    } catch {}
  }
  ws = null;
  subscribers = 0;
  authToken = null;
  wsUrl = null;
  deferredConnectTimer = null;
  harnessTokenReadyConnectPending = false;
  resumePendingAfterClose = false;
  harnessForcedReconnectIssued = false;
  harnessForcedHistoryFetchFailureIssued = false;
  serviceHold = undefined;
  pendingReconnectSurvivorGeneration = null;
  receiptQueryInFlight = null;
  queuedReceiptQueries.length = 0;
  lastFrameReceivedAt = monotonicNowMs();
  awaitingPongSince = null;
  pendingForegroundProbe = false;
  focusedStreamId = null;
  livenessCloseGeneration = null;
  livenessCloseErrorMessage = 'Pentacle stream disconnected';
  pendingDisconnectBannerGeneration = null;
  if (pendingCloseRetryTimer) clearTimeout(pendingCloseRetryTimer);
  pendingCloseRetryTimer = null;
  pendingSessionCloses.clear();
  pendingCloseInFlight.clear();
  pendingCloseAbsentSince.clear();
  pendingCloseInventoryGeneration = null;
  pendingCloseHydrated = false;
  pendingCloseHydrationPromise = null;
  pendingClosePersistence = Promise.resolve();
  forgetChatRuns();
  chatReaders.clear();
  readerExpanded.clear();
  stopSummaries();
  dropHeldFocusedTail();
  focusedTailReadyGeneration = null;
  streamEventsInFlight.clear();
  streamSliceCache.clear();
  intentPrefetchQueue.clear();
  deferredIntentPrefetches.clear();
  streamOpenEntrySources.clear();
  activeIntentPrefetches = 0;
  hostedDashboardPolicy = null;
  state = initialPentacleStreamState;
  armKeptWorkingTimer();
  armWaitingTextTimer();
  publishHostedDashboardPolicy();
}

export function __handlePentacleStreamMessageForTests(message: Record<string, unknown>) {
  if (isSecretViewFrame(message)) return;
  const raw = JSON.stringify(message);
  handleMessage(raw, parseInboundFrame(raw));
}

export function __buildStreamEventsRequestPayloadForTests(
  streamId: string,
  limit: number | undefined,
  purpose: StreamEventsRequestPurpose = 'manual',
) {
  return buildStreamEventsRequestPayload(streamId, limit, purpose);
}

export function requestFocusedPentacleLivenessProbe(reason: 'interaction' | 'send' | 'scroll' | 'tap' | 'pull' = 'interaction') {
  return requestFocusedProbe(reason);
}

export function __handlePentacleAppStateChangeForTests(nextState: AppStateStatus) {
  handlePentacleAppStateChange(nextState);
}

export function getPentacleStreamState() {
  return homeView(state);
}

/** Follows the existing stream without acquiring a connection. */
export function observePentacleStream(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const currentHomeProfile = () => state.homeProfile;

export function useHomeProfile() {
  return useSyncExternalStore(observePentacleStream, currentHomeProfile, currentHomeProfile);
}

// ---------------------------------------------------------------------------
// Screenshot harness seam (spec: pentacle-mobile mock screenshot harness).
//
// These three exports exist ONLY for the react-native-web screenshot harness
// and are strictly gated by callers on EXPO_PUBLIC_SCREENSHOT_HARNESS === '1'.
// The module flag they toggle (harnessOffline) is itself only consulted behind
// the same env guard in connect()/reconnectPentacleStream(), so a production
// bundle (env replaced with `undefined`) dead-codes every branch.
// ---------------------------------------------------------------------------

export function harnessSetOffline(v: boolean) {
  harnessOffline = v;
}

export function harnessSeedSnapshot(
  snapshot: {
    events?: PentacleEvent[];
    drafts?: Record<string, PentacleEvent>;
    hosts?: Record<string, PentacleHostStatus>;
    hosts_stats?: Record<string, unknown>;
    sessions?: PentacleSessionSummary[];
    limits?: PentacleLimit[];
    updates?: PentacleUpdateMessage[];
    notifications?: PentacleNotification[];
    work_lanes?: unknown;
  },
  opts?: {
    connected?: boolean;
    connecting?: boolean;
    hasHydrated?: boolean;
    lastError?: string;
    workLaneUpdatesSupported?: boolean;
  },
) {
  // Reuse the production reducers so seeded fixtures stay faithful to the wire
  // snapshot path — do NOT hand-build PentacleStreamState.
  let next = applySnapshotWithOptimisticReconciliation(initialPentacleStreamState, snapshot);
  if (snapshot.hosts_stats) {
    // Machine stats arrive as their own `hosts.stats` frame, not a snapshot
    // field — seed them through the same reducer the live frame uses.
    next = applyPentacleHostsStats(next, snapshot.hosts_stats);
  }
  if (snapshot.notifications) {
    next = applyNotificationList(next, snapshot.notifications);
  }
  setState({
    ...next,
    workLaneUpdatesSupported: opts?.workLaneUpdatesSupported === true,
    connected: opts?.connected ?? true,
    connecting: opts?.connecting ?? false,
    hasHydrated: opts?.hasHydrated ?? true,
    lastError: opts?.lastError,
  });
}

/** Screenshot harness only: a fresh inventory frame, as the daemon pushes after a seen request. */
export function harnessUpdateWorkLanes(frame: unknown) {
  if (process.env.EXPO_PUBLIC_SCREENSHOT_HARNESS === '1') setState(applyWorkLanesInventory(state, frame));
}

export function subscribePentacleStream(listener: () => void) {
  listeners.add(listener);
  void ensurePendingSessionClosesHydrated();
  ensureSubscribed();
  return () => {
    listeners.delete(listener);
    releaseSubscription();
  };
}

export function subscribePentacleStreamWhen(enabled: boolean, listener: () => void) {
  if (!enabled) {
    return () => undefined;
  }
  return subscribePentacleStream(listener);
}

export function __getPentacleStreamSubscriberCountForTests() {
  return subscribers;
}

export function getPentacleWsUrl() {
  if (!wsUrl) wsUrl = getDefaultPentacleWsUrl();
  return wsUrl;
}

function unregisterConsentPushBeforeSwitch() {
  if (ws?.readyState === WebSocket.OPEN && consentConnection()) {
    ws.send(JSON.stringify({type:'consent.push_unregister',request_id:requestId('consent-unregister')}));
  }
}

export function setPentacleWsUrl(next: string | null) {
  const trimmed = String(next || '').trim();
  const nextUrl = trimmed || getDefaultPentacleWsUrl();
  if (wsUrl === nextUrl) {
    return;
  }
  unregisterConsentPushBeforeSwitch();
  wsUrl = nextUrl;
  reconnectPentacleStream('endpoint-change');
}

export function setPentacleAuthToken(token: string | null) {
  if (authToken === token) {
    return;
  }
  unregisterConsentPushBeforeSwitch();
  authToken = token;
  reconnectPentacleStream('credential-change');
}

function enrollPentacleDeviceWithProtocol(
  code: string,
  urlOverride: string | null | undefined,
  protocolVersion: 1 | 2,
): Promise<{ token: string }> {
  const defaultWsUrl = getDefaultPentacleWsUrl();
  const targetUrl = String(urlOverride || wsUrl || defaultWsUrl).trim() || defaultWsUrl;
  // Enrollment is a one-shot socket with local settled state only; it does not
  // mutate the shared stream lifecycle guarded by currentSocketGeneration.
  return new Promise((resolve, reject) => {
    let socket: WebSocket | null = null;
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      try {
        socket?.close();
      } catch {
        // ignore close failures
      }
      fn();
    };

    try {
      refuseWhileSigningOut();
      socket = new WebSocket(targetUrl);
    } catch (error) {
      reject(error instanceof Error ? error : new Error('Failed to open enrollment socket'));
      return;
    }

    socket.onopen = () => {
      try { refuseWhileSigningOut(); } catch (error) {
        finish(() => reject(error));
        return;
      }
      const request: Record<string, unknown> = {
        type: 'enroll',
        client: 'pentacle-mobile',
        code: code.trim().toUpperCase(),
      };
      if (protocolVersion === 2) {
        request.protocol_version = 2;
        request.scheme = 'hmac-sha256-v2';
      }
      socket?.send(JSON.stringify(request));
    };

    socket.onmessage = (event) => {
      let message: any;
      try {
        message = JSON.parse(String(event.data || ''));
      } catch {
        finish(() => reject(new Error('Enrollment response malformed')));
        return;
      }
      if (message.type === 'enroll.ok') {
        const token = typeof message.token === 'string' ? message.token : '';
        const metadataMatches = message.protocol_version === protocolVersion
          && message.scheme === (protocolVersion === 2 ? 'hmac-sha256-v2' : 'shared-bearer-v1')
          && message.client_kind === 'pentacle-mobile';
        let tokenMatches = Boolean(token);
        if (metadataMatches && tokenMatches && protocolVersion === 2) {
          try {
            parseOperatorAuthV2Envelope(token);
          } catch {
            tokenMatches = false;
          }
        }
        if (metadataMatches && tokenMatches && protocolVersion === 1) {
          tokenMatches = !token.startsWith(OPERATOR_AUTH_V2_PREFIX);
        }
        if (!metadataMatches || !tokenMatches) {
          finish(() => reject(new Error('Enrollment response protocol mismatch')));
          return;
        }
        finish(() => resolve({ token }));
        return;
      }
      if (message.type === 'enroll.error') {
        finish(() => reject(new Error(String(message.error || 'Enrollment failed'))));
        return;
      }
      if (message.type !== 'welcome') {
        finish(() => reject(new Error('Enrollment response malformed')));
      }
    };

    socket.onerror = () => {
      finish(() => reject(new Error('Pentacle enrollment connection failed')));
    };

    socket.onclose = () => {
      if (!settled) {
        finish(() => reject(new Error('Pentacle enrollment connection closed')));
      }
    };
  });
}

export function enrollPentacleDevice(code: string, urlOverride?: string | null): Promise<{ token: string }> {
  return enrollPentacleDeviceWithProtocol(code, urlOverride, 2);
}

export function enrollPentacleDeviceLegacy(code: string, urlOverride?: string | null): Promise<{ token: string }> {
  return enrollPentacleDeviceWithProtocol(code, urlOverride, 1);
}

export function usePentacleStream() {
  const snapshot = useSyncExternalStore(
    subscribePentacleStream,
    getPentacleStreamState,
  );

  return {
    ...snapshot,
    ...streamActions,
  };
}

export function usePentacleStreamSelector<T>(
  selector: (snapshot: PentacleStreamState) => T,
  isEqual?: (a: T, b: T) => boolean,
) {
  return useSyncExternalStoreWithSelector(
    subscribePentacleStream,
    getPentacleStreamState,
    getPentacleStreamState,
    selector,
    isEqual,
  );
}

export function usePentacleStreamSelectorWhen<T>(
  enabled: boolean,
  selector: (snapshot: PentacleStreamState) => T,
  isEqual?: (a: T, b: T) => boolean,
) {
  const subscribe = useCallback(
    (listener: () => void) => subscribePentacleStreamWhen(enabled, listener),
    [enabled],
  );

  return useSyncExternalStoreWithSelector(
    subscribe,
    getPentacleStreamState,
    getPentacleStreamState,
    selector,
    isEqual,
  );
}

export function usePentacleStreamActions() {
  return streamActions;
}
