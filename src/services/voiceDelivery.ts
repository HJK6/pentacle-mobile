import { useSyncExternalStore } from 'react';
import type { PentacleTranscriptItem, ChatAttachment } from 'pentacle-chat-core';
import {
  runVoiceUploadTranscribe,
  voiceTranscribeFailureMessage,
  NOTHING_RECOGNIZED_MESSAGE,
} from './voiceSendUnit';
import { readAttachmentBase64 } from './attachmentUpload';
import type { ProcessedAsset } from './imageCapture';
import type { VoiceUploadTranscribeResult } from './voiceSendUnit';
import type { FinishedRecording } from './voiceRecording';
import * as stream from './pentacleStream';
import { deliverThreadVoice, discardThreadVoice, type ThreadVoiceDeliveryResult } from './threadVoiceDelivery';
import { uuid } from 'expo-modules-core';
import { decodeThreadList, threadBrowseRequest } from './threadLedger';
import { supportsThreadMedia, threadInputRowId, threadVoiceRequestId } from './threadSendProtocol';
import {
  voiceTakeStore, OPENING_VOICE_ID,
  VoiceTakeStore,
  VoiceStorageError,
  voiceLifecycle,
  voiceScopeHash,
  type VoiceTakeManifest,
  type VoiceDeliveryPhase,
  type ReplyAtTap,
} from './voiceTakeStore';
import {
  installVoiceAnswersCarrier,
  releaseVoiceAnswersBinding,
  completeVoiceQuestionSession,
  type VoiceAnswersItem,
} from '../components/questions/voice/voiceAnswersBinding';

installVoiceAnswersCarrier();
export type VoiceTake = FinishedRecording & {
  threadId?: string;
  status: VoiceDeliveryPhase;
  transcribeRequestId: string;
  createdAt: number;
  capturedAudioMs: number;
  sendRequestedAt: number | null;
  error?: string;
  transcription?: VoiceUploadTranscribeResult;
  attachments?: ChatAttachment[];
  manifest: VoiceTakeManifest;
  /** The latest lookup on this connection proved the daemon holds no receipt; Send again may resend. */
  receiptAbsent: boolean;
};
export type VoiceDeliverySnapshot = {
  takes: VoiceTake[];
  last: null;
  heldCount: number;
  recoveryFailures: readonly {
    id: string;
    scopeHash: string;
    error: 'recovery_failed';
  }[];
  storageError?: string;
};
/** Process-only presentation evidence. Created solely by the landed proof path. */
export type VoiceLandedReceipt = {
  recordingId: string; streamId: string; originLabel: string; landedAt: number; threadId?: string;
};
type TransportSnapshot = ReturnType<typeof stream.voiceTransportSnapshot>;
export interface VoiceDeliveryIO {
  serverOwned?: () => boolean;
  openThread?: (take: VoiceTakeManifest, text: string, guard: () => void, release: () => Promise<void>) => Promise<void>;
  deliverThread?: (take: VoiceTakeManifest, text: string, guard: () => void, allowRefusedRetry: boolean) => Promise<ThreadVoiceDeliveryResult>;
  discardThread?: (take: VoiceTakeManifest) => Promise<void>;
  outboundGet?: typeof stream.getOutboundOperation;
  outboundCancel?: typeof stream.cancelOutboundOperation;
  transcribe: typeof runVoiceUploadTranscribe;
  uploadImages?: (
    assets: ProcessedAsset[],
    context: {
      isCancelled: () => boolean;
      scope: {
        serverIdentity: string;
        credentialId: string;
        scopeGeneration: number;
        socketGeneration: number;
      };
    },
  ) => Promise<ChatAttachment[]>;
  prepare: typeof stream.prepareVoiceDispatchIntent;
  hydrate: typeof stream.hydrateVoiceDispatchIntent;
  dispatch: typeof stream.dispatchVoiceDispatchIntent;
  query: typeof stream.queryVoiceDispatchReceipt;
  forget: typeof stream.forgetVoiceDispatchIntent;
  redispatch?: typeof stream.redispatchVoiceDispatchIntent;
  discardOptimistic?: typeof stream.discardVoiceOptimisticSend;
  transport: () => TransportSnapshot;
  origin: typeof stream.voiceOriginStatus;
  subscribeTransport?: typeof stream.subscribeVoiceTransport;
  subscribeEvidence?: typeof stream.subscribeVoiceSendEvidence;
  now?: () => number;
  setTimer?: (fn: () => void, delay: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}
const DELAYS = [1000, 2000, 4000, 8000, 16000, 30000];
/** Persisted with phase auth_needed when only the transport's auth state blocked the take. */
const TRANSPORT_AUTH_NEEDED = 'transport_auth_needed';
const DELIVERY_ERROR_CODES = new Set([
  'invalid_request',
  'upload_forbidden',
  'upload_conflict',
  'offset_mismatch',
  'digest_mismatch',
  'upload_expired',
  'upload_quota',
  'upload_blob_disk_full',
  'server_update_required',
  'invalid_upload_ack',
  'audio_changed',
  'audio_unavailable',
  'upload_failed',
  'backend_unavailable',
  'too_long',
  'mime_unsupported',
  'blob_unknown',
  'transcribe_failed',
  'transcribe_timeout',
  'auth_needed',
  'origin_unavailable',
  'origin_unverifiable',
  'attempt_limit',
  'storage_full',
  'storage_write_failed',
  'interrupted_recording',
  'no_answers',
  'no_speech',
  'image_upload_unavailable',
  'thread_destination_unavailable',
  'assistant_explicit_reply_unresolved',
  'voice_failed', 'transcribe_unavailable', 'credential_revoked', 'send_unconfirmed', 'not_landed',
]);
const errorCode = (error: unknown): string =>
  error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : error instanceof Error
      ? error.message
      : 'voice_failed';
const transportFailure = (error: unknown): boolean =>
  /disconnected|not connected|timed out|offline|socket|connection|voice_suspended|readiness|voice_transport_not_ready|voice_origin_unverified|origin_unverifiable/i.test(
    errorCode(error),
  );
const authFailure = (error: unknown): boolean =>
  /upload_forbidden|auth_needed|credential|revoked|unauthenticated/i.test(errorCode(error));
function errorMessage(error: unknown): string {
  const code = errorCode(error);
  if (code.startsWith('chat_agent_')) return stream.chatRegistrationError(code) ?? 'Original thread unavailable';
  if (code === 'thread_destination_unavailable') return 'Original thread unavailable';
  if (code === 'assistant_explicit_reply_unresolved') return stream.homeReplyRefusal().message;
  if (code.startsWith('thread_') || code === 'local_destination_changed') return 'Thread declined the message. Retry when ready.';
  if (code === 'server_update_required') return 'Server update required';
  if (
    code === 'origin_unavailable' ||
    code === 'origin_unverifiable' ||
    code === 'voice_origin_unavailable'
  )
    return 'Original chat unavailable';
  if (code === 'attempt_limit')
    return 'Retry limit reached. Discard this take or check delivery.';
  if (code === 'storage_full' || code === 'storage_write_failed')
    return 'Could not save the recording. Free storage and retry.';
  if (code === 'interrupted_recording' || code === 'audio_unavailable')
    return 'Interrupted recording could not be recovered. Discard this take.';
  if (code === 'no_answers') return 'No answers were covered.';
  if (code === 'no_speech' || code === NOTHING_RECOGNIZED_MESSAGE)
    return NOTHING_RECOGNIZED_MESSAGE;
  if (code === 'transcribe_timeout') return 'Transcription timed out. Retry when you’re ready.';
  if (code === 'credential_revoked' || code === 'auth_needed' || code === TRANSPORT_AUTH_NEEDED) return 'Sign in again to send this recording.';
  return voiceTranscribeFailureMessage(error);
}

/** One serial scheduler. Only the durable store owns state, identity, or asset deletion. */
export class VoiceDelivery {
  private state: VoiceDeliverySnapshot = {
    takes: [],
    last: null,
    heldCount: 0,
    recoveryFailures: [],
  };
  private listeners = new Set<() => void>();
  private landedListeners = new Set<(receipt: VoiceLandedReceipt) => void>();
  private foreground = false;
  private unlocked = false;
  private runtimeEpoch = 0;
  private wakeEpoch = 0;
  private drainWork: Promise<void> | null = null;
  private redrain = false;
  private retrying = new Set<string>();
  private timer: unknown = null;
  private disposed = false;
  private stopSubscriptions: Array<() => void> = [];
  private subscriptionsStarted = false;
  private seenReconciliation = new Set<string>();
  private scope: string | null = null;
  private lastReady = false;
  private authReadyKey = '';
  private readyEpoch = 0;
  private configuration: Promise<void> = Promise.resolve();
  private proofWrites = new Map<string, Promise<void>>();
  /** recordingId -> reconcile key of the lookup that found no receipt. Process memory only. */
  private absent = new Map<string, string>();
  constructor(
    private readonly io: VoiceDeliveryIO,
    readonly store: VoiceTakeStore = voiceTakeStore,
  ) {
    this.stopSubscriptions.push(store.subscribe(() => this.project()));
    this.stopSubscriptions.push((require('./outboxStore') as typeof import('./outboxStore')).outboxStore.subscribe(() => this.project()));
    this.project();
  }
  private ensureSubscriptions() {
    if (this.subscriptionsStarted || this.disposed) return;
    this.subscriptionsStarted = true;
    if (this.io.subscribeTransport)
      this.stopSubscriptions.push(
        this.io.subscribeTransport(() => {
          void this.synchronizeTransport();
        }),
      );
    if (this.io.subscribeEvidence)
      this.stopSubscriptions.push(
        this.io.subscribeEvidence((evidence) => {
          void this.applyEvidence(evidence);
        }),
      );
  }
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  subscribeLanded = (fn: (receipt: VoiceLandedReceipt) => void) => {
    this.landedListeners.add(fn); return () => { this.landedListeners.delete(fn); };
  };
  clearLast = () => {};
  private project() {
    const snapshot = this.store.snapshot();
    const outbox = (require('./outboxStore') as typeof import('./outboxStore')).outboxStore.snapshot();
    this.state = {
      ...this.state,
      last: null,
      heldCount: snapshot.heldCount + (outbox.heldSendCount ?? outbox.heldCount),
      recoveryFailures: snapshot.recoveryFailures,
      takes: snapshot.takes
        .filter((t) => !['recording', 'paused'].includes(t.storage))
        .map((t) => ({
          recordingId: t.recordingId,
          streamId: t.origin.opening ? OPENING_VOICE_ID : t.threadDestination?.threadId ?? t.origin.streamId,
          threadId: t.threadDestination?.threadId ?? t.origin.registration?.threadId,
          uri: t.audio ? this.store.audioUri(t) : (t.nativeUri ?? ''),
          mime: t.audio?.mime ?? 'audio/mp4',
          durationS: t.capturedAudioMs / 1000,
          capturedAudioMs: t.capturedAudioMs,
          ...(t.context_v1 ? { context_v1: t.context_v1 } : {}),
          bytes: t.audio?.bytes,
          levels: t.levels.slice(),
          interrupted: t.storage === 'interrupted',
          draft: {
            originGeneration: t.origin.generation,
            originLabel: t.origin.label, registration: t.origin.registration, opening: t.origin.opening,
            ...(t.threadDestination ? { threadDestination: t.threadDestination } : {}),
            textPrefix: t.draft.textPrefix,
            images: this.store.images(t),
          },
          status: t.delivery.phase,
          createdAt: t.createdAt,
          sendRequestedAt: t.sendRequestedAt,
          transcribeRequestId: `transcribe-${t.recordingId}`,
          error: t.delivery.error
            ? errorMessage(
                Object.assign(new Error(t.delivery.error), {
                  code: t.delivery.error,
                }),
              )
            : undefined,
          transcription: t.transcription
            ? {
                blobSha: t.transcription.blobSha,
                transcript: t.transcription.result,
              }
            : undefined,
          attachments: t.attachments,
          manifest: t,
          receiptAbsent: this.receiptAbsent(t),
        })),
    };
    for (const fn of this.listeners) fn();
  }
  private receiptAbsent(t: VoiceTakeManifest): boolean {
    return !!t.dispatchIntent && t.delivery.phase === 'checking' && this.io.transport().ready
      && this.absent.get(t.recordingId) === this.reconcileKey(t);
  }
  private clearStorageFailure() {
    if (!this.state.storageError) return;
    this.state = { ...this.state, storageError: undefined };
    for (const fn of this.listeners) fn();
  }
  private storageFailure(error: unknown) {
    this.state = {
      ...this.state,
      storageError: 'Could not save or clean up a retained recording. Free storage and retry.',
    };
    for (const fn of this.listeners) fn();
  }
  private now() {
    return this.io.now?.() ?? Date.now();
  }
  private stopTimer() {
    if (this.timer !== null) {
      (this.io.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.timer);
      this.timer = null;
    }
  }
  private enabled() {
    const transport = this.io.transport();
    return (
      !this.disposed && this.foreground && this.unlocked && transport.ready && !transport.authNeeded
    );
  }
  setLifecycle(value: { foreground: boolean; unlocked: boolean }) {
    this.ensureSubscriptions();
    if (value.foreground === this.foreground && value.unlocked === this.unlocked) return;
    this.foreground = value.foreground;
    this.unlocked = value.unlocked;
    this.runtimeEpoch++;
    this.wakeEpoch++;
    this.stopTimer();
    if (this.foreground && this.unlocked) void this.synchronizeTransport();
  }
  async initialize(): Promise<void> {
    this.ensureSubscriptions();
    await this.synchronizeTransport();
  }
  private synchronizeTransport(): Promise<void> {
    // Absence is proven per connection; a changed socket withdraws Send again until re-proven.
    if (this.absent.size) this.project();
    const snapshot = this.io.transport();
    const scope =
      snapshot.credentialId && snapshot.serverIdentity
        ? {
            serverIdentity: snapshot.serverIdentity,
            credentialId: snapshot.credentialId,
          }
        : null;
    const hash = scope ? voiceScopeHash(scope) : null;
    const effectiveReady = snapshot.ready && !snapshot.authNeeded;
    if (effectiveReady && !this.lastReady) this.readyEpoch++;
    if (hash !== this.scope || effectiveReady !== this.lastReady) {
      this.runtimeEpoch++;
      this.stopTimer();
    }
    this.scope = hash;
    this.lastReady = effectiveReady;
    this.configuration = this.configuration
      .catch(() => undefined)
      .then(async () => {
        // Superseded scope configuration never makes an old identity current again.
        const current = this.io.transport();
        const next =
          current.credentialId && current.serverIdentity
            ? {
                serverIdentity: current.serverIdentity,
                credentialId: current.credentialId,
              }
            : null;
        await this.store.setScope(next);
        this.clearStorageFailure();
        if (current.authNeeded) {
          for (const t of this.store.snapshot().takes)
            if (
              t.sendRequestedAt !== null &&
              !t.dispatchIntent &&
              t.delivery.phase !== 'auth_needed'
            ) {
              // The durable error records that only the transport's auth state blocked this
              // take, so any later process can requeue it once the credential is current.
              await this.store.setDelivery(t.recordingId, {
                phase: 'auth_needed',
                retryAt: null,
                error: TRANSPORT_AUTH_NEEDED,
              });
            }
        } else if (current.credentialId) {
          // Relaunch can report authNeeded before the stored credential is current. Once it is,
          // the take is queued again even while offline; it is not a sign-in problem. A server
          // credential rejection keeps auth_needed until a renewed ready epoch.
          for (const t of this.store.snapshot().takes)
            if (t.delivery.phase === 'auth_needed' && t.delivery.error === TRANSPORT_AUTH_NEEDED)
              await this.store.setDelivery(t.recordingId, {
                phase: 'queued',
                retryAt: null,
                error: undefined,
              });
        }
        if (!this.enabled()) return;
        const authKey = `${current.scopeGeneration}:${current.socketGeneration}:${this.readyEpoch}`;
        if (authKey !== this.authReadyKey) {
          this.authReadyKey = authKey;
          for (const t of this.store.snapshot().takes)
            if (t.delivery.phase === 'auth_needed')
              await this.store.setDelivery(t.recordingId, {
                phase: 'queued',
                retryAt: null,
                error: undefined,
              });
        }
        void this.drain();
      })
      .catch((error) => this.storageFailure(error));
    return this.configuration;
  }
  /** Accept is retention only. Capture, pause, cap and restart never imply Send. */
  accept = async (recording: FinishedRecording): Promise<void> => {
    const take = this.store.get(recording.recordingId);
    if (!take) throw new VoiceStorageError('recording_ownership_missing');
    if (!take.audio || !['finalized', 'interrupted'].includes(take.storage))
      await this.store.adoptFinalized(recording.recordingId, {
        uri: recording.uri,
        mime: recording.mime,
        capturedAudioMs:
          'capturedAudioMs' in recording && typeof recording.capturedAudioMs === 'number'
            ? recording.capturedAudioMs
            : recording.durationS * 1000,
        levels: recording.levels,
        context_v1: recording.context_v1,
      });
    this.project();
  };
  enqueue = async (
    id: string,
    options: { frozenAnswers?: VoiceAnswersItem[]; reply?: ReplyAtTap } = {},
  ): Promise<void> => {
    await this.store.requestSend(id, options);
    this.clearStorageFailure();
    voiceLifecycle(id, 'delivery', 'queued');
    void this.drain();
  };
  send = async (
    id: string,
    options: { frozenAnswers?: VoiceAnswersItem[] } = {},
  ): Promise<void> => {
    await this.store.requestSend(id, options);
    this.clearStorageFailure();
    voiceLifecycle(id, 'delivery', 'queued');
    await this.drain();
  };
  retry = async (id: string): Promise<void> => {
    if (this.retrying.has(id)) return;
    this.retrying.add(id);
    try {
      const t = this.store.get(id);
      if (!t) return;
      if (t.sequence >= 1000 && this.enabled()
        && (t.delivery.phase === 'not_landed' || t.delivery.error === 'attempt_limit')) {
        await this.store.setDelivery(id, {
          phase: 'failed',
          error: 'attempt_limit',
          retryAt: null,
        });
        return;
      }
      // Once a client intent exists, its normal retry path owns every later rotation.
      if (t.serverMandateFailed && !t.dispatchIntent && ['failed','not_landed','auth_needed','origin_unavailable'].includes(t.delivery.phase)) {
        if (!this.enabled()) return;
        await this.store.retryServerMandate(id);
        await this.drain(); return;
      }
      if (t.dispatchIntent) {
        const blocked = t.origin.registration && t.delivery.phase === 'failed' && stream.chatRegistrationError(t.delivery.error ?? '');
        if (!blocked && t.delivery.phase !== 'not_landed') {
          await this.checkAgain(id);
          return;
        }
        if (!this.enabled()) return;
        const epoch = this.store.epoch(id),
          runtime = this.runtimeEpoch;
        try {
          this.requireOrigin(t);
          const intent = blocked ? t.dispatchIntent : this.io.prepare({
            recordingId: id,
            sequence: t.sequence + 1,
            streamId: t.origin.streamId,
            originGeneration: t.origin.generation, registration: t.origin.registration,
            text: this.intentText(t.dispatchIntent),
            operationId: id,
            previousIntent: t.dispatchIntent,
          });
          if (blocked) await this.store.setDelivery(id, {phase: 'checking', error: undefined});
          else await this.store.replaceRetryIntent(id, intent);
          this.guard(id, epoch, runtime);
          this.io.hydrate(intent);
          const evidence = await this.io.dispatch(intent);
          this.guard(id, epoch, runtime);
          await this.applyEvidence(evidence);
        } catch (error) {
          await this.handleFailure(id, error, true);
        }
        return;
      }
      if (t.sendRequestedAt === null) {
        await this.send(id);
        return;
      }
      await this.store.setDelivery(id, {
        phase: 'queued',
        retryAt: null,
        error: undefined,
        retryCount: 0,
      });
      this.clearStorageFailure();
      voiceLifecycle(id, 'delivery', 'retried');
      await this.drain();
    } finally {
      await this.proofWrites.get(id);
      this.retrying.delete(id);
    }
  };
  checkAgain = async (id: string): Promise<void> => {
    const t = this.store.get(id);
    if (!t) return;
    const serverChecking = t.serverMandate && !t.serverMandateFailed
      && ['server_owned', 'checking'].includes(t.delivery.phase);
    if (!t.dispatchIntent && !serverChecking && !(t.threadDestination && t.delivery.phase === 'checking')) return;
    if (t.dispatchIntent) this.seenReconciliation.delete(this.reconcileKey(t));
    await this.store.setDelivery(id, {
      phase: t.serverMandate && !t.serverMandateFailed ? 'server_owned' : 'checking',
      retryAt: null,
      error: undefined,
    });
    this.clearStorageFailure();
    await this.drain();
  };
  /** Resend the identical persisted intent only after this connection's lookup found no receipt. */
  sendAgain = async (id: string): Promise<void> => {
    if (this.retrying.has(id)) return;
    const t = this.store.get(id);
    if (t?.serverMandate && !t.serverMandateFailed) return;
    if (!t?.dispatchIntent || !this.io.redispatch || !this.enabled() || !this.receiptAbsent(t)) return;
    this.retrying.add(id);
    const epoch = this.store.epoch(id),
      runtime = this.runtimeEpoch;
    try {
      this.requireOrigin(t);
      this.absent.delete(id);
      this.project();
      this.io.hydrate(t.dispatchIntent);
      const evidence = await this.io.redispatch(t.dispatchIntent);
      this.guard(id, epoch, runtime);
      await this.applyEvidence(evidence);
      voiceLifecycle(id, 'delivery', 'retried');
    } catch (error) {
      await this.handleFailure(id, error, true);
    } finally {
      await this.proofWrites.get(id);
      this.retrying.delete(id);
    }
  };
  discard = async (id: string, options: { nativeUri?: string; removeLocalCopy?: boolean } = {}): Promise<void> => {
    const t = this.store.get(id);
    if (!t) return;
    let cancellation: 'cancelled' | 'no_mandate' | undefined;
    if (t.serverMandate && !t.serverMandateFailed && !options.removeLocalCopy) {
      if (!this.enabled() || !this.io.outboundCancel) throw new VoiceStorageError('server_owned_remove_local');
      const result = await this.io.outboundCancel(id);
      if (result.state !== 'cancelled' && result.state !== 'no_mandate') {
        await this.store.setDelivery(id, {phase:'checking',retryAt:null}); await this.drain(); return;
      }
      cancellation = result.state;
    }
    // Use this connection's evidence at X, never a stale rendered row.
    const returnLocal = !!options.removeLocalCopy && !!t.dispatchIntent && (this.receiptAbsent(t)
      || this.io.origin(t.origin.streamId, t.origin.generation) === 'unavailable');
    this.absent.delete(id);
    const work = this.store.discard(id, {...options, cancellation, returnLocal}); // Invalidates the operation epoch synchronously.
    try {
      await work;
      if (this.store.get(id)) return;
      releaseVoiceAnswersBinding(id);
      if (t.dispatchIntent) {
        this.io.discardOptimistic?.(t.dispatchIntent);
        this.io.forget(t.dispatchIntent);
      }
      if (t.threadDestination) await this.io.discardThread?.(t);
      this.clearStorageFailure();
      voiceLifecycle(id, 'delivery', 'cancelled');
    } catch (error) {
      this.storageFailure(error);
      throw error;
    }
    void this.drain();
  };
  discardHeld = async () => {
    // A draft returned to another account is not a held recording.
    await (require('./outboxStore') as typeof import('./outboxStore')).outboxStore.discardHeld({keepDrafts:true});
    await this.store.discardHeld((id) => {
      completeVoiceQuestionSession(id, 'discarded');
      releaseVoiceAnswersBinding(id);
    });
  };
  removeRecoveryFailure = async (id: string) => {
    await this.store.removeRecoveryFailure(id);
  };
  private guard(id: string, epoch: number, runtime: number) {
    if (!this.store.isCurrent(id, epoch)) throw new VoiceStorageError('voice_cancelled');
    if (!this.enabled() || runtime !== this.runtimeEpoch)
      throw new VoiceStorageError('voice_suspended');
  }
  private requireOrigin(t: VoiceTakeManifest) {
    const status = this.io.origin(t.origin.streamId, t.origin.generation);
    if (t.origin.registration && status !== 'available') throw new VoiceStorageError(status === 'unavailable' ? 'chat_agent_changed' : 'chat_agent_unknown');
    if (status === 'unavailable') throw new VoiceStorageError('origin_unavailable');
    if (status !== 'available') throw new VoiceStorageError('origin_unverifiable');
    if (!this.io.transport().inventoryFresh) throw new VoiceStorageError('voice_suspended');
    this.requireReply(t);
  }
  /** Only this connection's session list can let a reply to an assistant line leave. */
  private requireReply(t: VoiceTakeManifest) {
    const gate = t.replyToMessageId ? stream.homeReplyGate() : 'open';
    if (gate === 'wait') throw new VoiceStorageError('voice_suspended');
    if (gate === 'gone') throw stream.homeReplyRefusal();
  }
  private reconcileKey(t: VoiceTakeManifest): string {
    const s = this.io.transport();
    return `${t.recordingId}:${t.dispatchIntent?.requestId}:${s.scopeGeneration}:${s.socketGeneration}:${this.wakeEpoch}`;
  }
  drain = (): Promise<void> => {
    if (this.drainWork) {
      this.redrain = true;
      return this.drainWork;
    }
    if (!this.enabled()) return Promise.resolve();
    this.stopTimer();
    this.drainWork = this.runDrain()
      .catch((error) => this.storageFailure(error))
      .finally(() => {
        this.drainWork = null;
        this.scheduleRetry();
        if (this.redrain) {
          this.redrain = false;
          void this.drain();
        }
      });
    return this.drainWork;
  };
  private async runDrain() {
    const attempted = new Set<string>();
    while (this.enabled()) {
      const t = this.store.snapshot().takes.find((t) => {
        if (attempted.has(t.recordingId) || t.sendRequestedAt === null || !t.audio) return false;
        if (t.serverMandate && !t.serverMandateFailed && ['server_owned','checking'].includes(t.delivery.phase)) return true;
        if (t.threadDestination && t.delivery.phase === 'checking')
          return t.delivery.retryAt === null || t.delivery.retryAt <= this.now();
        if (t.dispatchIntent)
          return (
            t.delivery.phase === 'checking' && !this.seenReconciliation.has(this.reconcileKey(t))
          );
        return (
          ['queued', 'uploading', 'transcribing'].includes(t.delivery.phase) &&
          (t.delivery.retryAt === null || t.delivery.retryAt <= this.now())
        );
      });
      if (!t) break;
      attempted.add(t.recordingId);
      const status = this.io.origin(t.origin.streamId, t.origin.generation);
      const needsOrigin = !t.dispatchIntent && !(t.threadDestination && t.transcription);
      if (needsOrigin && status === 'unavailable') {
        await this.store.setDelivery(t.recordingId, {
          phase: 'origin_unavailable',
          retryAt: null,
          error: t.origin.registration ? 'chat_agent_changed' : 'origin_unavailable',
        });
        continue;
      }
      if (needsOrigin && status !== 'available') continue;
      await this.run(t);
    }
  }
  /** A completed local message still needs its own receipt after a server cancellation. */
  private async retireMandate(t: VoiceTakeManifest) {
    const retired = await this.store.retryServerMandate(t.recordingId);
    if (retired.dispatchIntent) {
      void this.drain();
      return false;
    }
    if (t.serverMandate) this.io.forget(t.serverMandate.intent);
    return true;
  }
  private async run(initial: VoiceTakeManifest) {
    const id = initial.recordingId,
      epoch = this.store.epoch(id),
      runtime = this.runtimeEpoch;
    const guard = () => this.guard(id, epoch, runtime);
    try {
      guard();
      if (initial.serverMandate && !initial.serverMandateFailed && ['server_owned','checking'].includes(initial.delivery.phase)) {
        if (!this.io.outboundGet) throw new VoiceStorageError('server_update_required');
        const status = await this.io.outboundGet(id); guard();
        if (status.state === 'failed' || status.state === 'cancelled') {
          const code = String(status.milestones.server_finish_failed_code ?? status.milestones.transcribe_failed_code ?? 'voice_failed');
          if (!await this.retireMandate(initial)) return;
          await this.store.setDelivery(id, {phase: code === 'not_landed' ? 'not_landed' : code === 'credential_revoked' ? 'auth_needed' : code === 'origin_unavailable' ? 'origin_unavailable' : 'failed',error:code,retryAt:null});
          return;
        }
        if (status.milestones.send_committed || ['committed','proved'].includes(status.state)) {
          const intent = initial.dispatchIntent ?? initial.serverMandate.intent;
          if (!initial.dispatchIntent) await this.store.saveDispatchIntent(id,intent);
          guard();
          this.io.hydrate(intent, typeof status.display_text === 'string' ? status.display_text : undefined);
          await this.applyEvidence(await this.io.query(intent)); guard();
        }
        if (this.store.get(id)) await this.store.setDelivery(id,{phase:initial.delivery.phase === 'checking' || ['committed','proved'].includes(status.state) ? 'checking':'server_owned',retryAt:null});
        return;
      }
      if (initial.dispatchIntent) {
        const key = this.reconcileKey(initial);
        this.seenReconciliation.add(key);
        this.io.hydrate(initial.dispatchIntent);
        const evidence = await this.io.query(initial.dispatchIntent);
        guard();
        if (evidence.state === 'unknown' && evidence.absent && evidence.requestId === initial.dispatchIntent.requestId)
          this.absent.set(id, key);
        await this.applyEvidence(evidence);
        this.project();
        return;
      }
      if (!initial.threadDestination || !initial.transcription) this.requireOrigin(initial);
      let take = this.store.get(id)!;
      if (take.draft.images.length && !take.attachments) {
        if (!this.io.uploadImages) throw new VoiceStorageError('image_upload_unavailable');
        const images = this.store.images(take);
        const transport = this.io.transport();
        if (!transport.credentialId) throw new VoiceStorageError('auth_needed');
        if (
          voiceScopeHash({
            serverIdentity: transport.serverIdentity,
            credentialId: transport.credentialId,
          }) !== take.scopeHash
        )
          throw new VoiceStorageError('voice_suspended');
        const uploaded = await this.io.uploadImages(images, {
          isCancelled: () => {
            try {
              guard();
              return false;
            } catch {
              return true;
            }
          },
          scope: {
            serverIdentity: transport.serverIdentity,
            credentialId: transport.credentialId,
            scopeGeneration: transport.scopeGeneration,
            socketGeneration: transport.socketGeneration,
          },
        });
        guard();
        // Persist only wire attachment references. Owned image URIs stay local to the take projection.
        await this.store.saveAttachments(
          id,
          uploaded.map((a) => ({
            key: a.key,
            mime: a.mime,
            ...(a.width !== undefined ? { width: a.width } : {}),
            ...(a.height !== undefined ? { height: a.height } : {}),
            ...(a.bytes !== undefined ? { bytes: a.bytes } : {}),
          })),
        );
        guard();
        take = this.store.get(id)!;
      }
      if (!take.threadDestination && !take.origin.opening && !take.origin.registration && this.io.serverOwned?.() && !take.serverMandate && !take.serverMandateFailed) {
        const meta = this.voiceMeta(take);
        const intent = this.io.prepare({ recordingId:id,sequence:take.sequence,streamId:take.origin.streamId,originGeneration:take.origin.generation,operationId:id,text:'',meta,attachments:take.attachments,replyToMessageId:take.replyToMessageId });
        const mandate = { version:1,request_id:intent.requestId,optimistic_id:intent.optimisticId,...(intent.msgId ? {msg_id:intent.msgId}:{}),sequence:take.sequence,original_request:intent.originalRequest,text_prefix:take.draft.textPrefix,attachments:take.attachments ?? [],meta,...(take.replyToMessageId ? {reply_to_message_id:take.replyToMessageId}:{}),client_build:take.operation.client_build };
        await this.store.saveServerMandate(id,{intent,mandate}); guard(); take = this.store.get(id)!;
      }
      if (!take.transcription) {
        await this.store.setDelivery(id, {
          phase: 'uploading',
          error: undefined,
          retryAt: null,
        });
        guard();
        this.requireReply(take);
        const result = await this.io.transcribe({
          recording: {
            uri: this.store.audioUri(take),
            mime: take.audio!.mime,
            durationS: take.capturedAudioMs / 1000,
            bytes: take.audio!.bytes,
          },
          transcribeRequestId: `transcribe-${id}`,
          tags: { stream_id: take.threadDestination?.threadId ?? take.origin.streamId, recording_id: id },
          take,
          store: this.store,
          isCancelled: () =>
            !this.store.isCurrent(id, epoch) || runtime !== this.runtimeEpoch || !this.enabled(),
          onStage: async (stage: 'uploading' | 'transcribing') => {
            guard();
            await this.store.setDelivery(id, { phase: stage });
            guard();
          },
        });
        guard();
        if (result.serverOwned) {
          if (take.threadDestination || take.origin.opening || take.origin.registration) throw new VoiceStorageError('server_update_required');
          if (take.serverMandate) { await this.store.saveDispatchIntent(id,take.serverMandate.intent); guard(); this.io.hydrate(take.serverMandate.intent); }
          await this.store.setDelivery(id,{phase:'server_owned',error:undefined,retryAt:null});
          return;
        }
        if (!result.transcript.text.trim()) throw new Error(NOTHING_RECOGNIZED_MESSAGE);
        await this.store.saveTranscription(id, {
          blobSha: result.blobSha,
          requestId: `transcribe-${id}`,
          result: result.transcript,
        });
        guard();
        take = this.store.get(id)!;
      }
      if (!take.transcription!.result.text.trim()) throw new Error(NOTHING_RECOGNIZED_MESSAGE);
      if (!take.threadDestination) this.requireOrigin(take);
      guard();
      const text = [take.draft.textPrefix, take.transcription!.result.text.trim()]
        .filter(Boolean)
        .join('\n');
      if (take.origin.opening) {
        if (!this.io.openThread) throw new VoiceStorageError('thread_destination_unavailable');
        await this.io.openThread(take, text, guard, () => this.store.discard(id));
        return;
      }
      if (take.threadDestination) {
        if (!this.io.deliverThread) throw new VoiceStorageError('thread_destination_unavailable');
        await this.store.setDelivery(id, { phase: 'checking', retryAt: null, error: undefined });
        guard();
        const result = await this.io.deliverThread(take, text, guard, this.retrying.has(id));
        guard();
        if (result.state === 'landed') await this.finishLanded(take, result.destinationThreadId);
        else if (result.state === 'failed') {
          await this.store.setDelivery(id, { phase: 'failed', retryAt: null, error: result.code });
          voiceLifecycle(id, 'delivery', 'failed', { error: result.code });
        } else {
          await this.store.setDelivery(id, { phase: 'checking', retryAt: this.now() + 2000 });
          voiceLifecycle(id, 'receipt', 'stalled');
        }
        return;
      }
      const meta = this.voiceMeta(take);
      if (take.operation.operation_kind === 'voice_answer' && !take.frozenAnswers?.length)
        throw new VoiceStorageError('no_answers');
      const prepared = take.serverMandate ? undefined : this.io.prepare({
        recordingId: id,
        sequence: take.sequence,
        streamId: take.origin.streamId,
        originGeneration: take.origin.generation, registration: take.origin.registration,
        text,
        operationId: id,
        meta,
        ...(take.attachments?.length ? { attachments: take.attachments } : {}),
        ...(take.replyToMessageId ? { replyToMessageId: take.replyToMessageId } : {}),
      });
      const skeleton = take.serverMandate?.intent;
      const intent = skeleton && take.sequence === skeleton.sequence
        ? stream.completeVoiceDispatchIntent(skeleton,text)
        : skeleton ? stream.completeVoiceDispatchIntent(this.io.prepare({recordingId:id,sequence:take.sequence,streamId:take.origin.streamId,originGeneration:take.origin.generation,operationId:id,previousIntent:skeleton,text:''}),text) : prepared!;
      await this.store.saveDispatchIntent(id, intent);
      guard();
      this.io.hydrate(intent);
      guard();
      const evidence = await this.io.dispatch(intent);
      guard();
      await this.applyEvidence(evidence);
    } catch (error) {
      await this.handleFailure(id, error, !!this.store.get(id)?.dispatchIntent);
    } finally {
      await this.proofWrites.get(id);
    }
  }
  private voiceMeta(take: VoiceTakeManifest) {
    return {
      voice: {duration_s:take.capturedAudioMs/1000,...(take.context_v1 ? {context_v1:take.context_v1}:{})},
      ...(take.operation.operation_kind === 'voice_answer' ? {voice_answers:{version:1,recording_id:take.recordingId,blob_sha:take.audio!.sha256,duration_s:take.capturedAudioMs/1000,items:take.frozenAnswers ?? []}}:{}),
    };
  }
  private async handleFailure(id: string, error: unknown, hasIntent: boolean) {
    const t = this.store.get(id);
    if (!t || errorCode(error) === 'voice_cancelled') return;
    try {
      if (t.serverMandate && !t.serverMandateFailed && /^(unsupported_in_v2|unknown_verb|unsupported)$/.test(errorCode(error))) {
        if (!await this.retireMandate(t)) return;
        await this.store.setDelivery(id,{phase:'queued',retryAt:this.now()+1}); return;
      }
      if (t.serverMandate && !t.serverMandateFailed && (t.delivery.phase === 'server_owned' || t.upload?.serverSend && t.upload.complete)) {
        await this.store.setDelivery(id,{phase:'server_owned',retryAt:null}); return;
      }
      if (t.origin.registration && stream.chatRegistrationError(errorCode(error))) {
        await this.store.setDelivery(id, { phase: 'failed', retryAt: null, error: errorCode(error) });
        return;
      }
      if (hasIntent && t.replyToMessageId && errorCode(error) === 'assistant_explicit_reply_unresolved') {
        // Refused before it left. The take keeps its state, so Retry works again with the offer.
        await this.store.setDelivery(id, { error: errorCode(error) });
        return;
      }
      if (hasIntent) {
        // Persisted intent is an ambiguity boundary even when dispatch threw synchronously.
        await this.store.setDelivery(id, {
          phase: 'checking',
          retryAt: null,
          error: undefined,
        });
        voiceLifecycle(id, 'receipt', 'stalled');
        return;
      }
      if (authFailure(error)) {
        await this.store.setDelivery(id, {
          phase: 'auth_needed',
          retryAt: null,
          error: 'auth_needed',
        });
        voiceLifecycle(id, 'delivery', 'stalled', { error: 'auth_needed' });
        return;
      }
      if (t.delivery.phase === 'transcribing' && /timed out|timeout/i.test(errorCode(error))) {
        await this.store.setDelivery(id, {
          phase: 'failed',
          retryAt: null,
          error: 'transcribe_timeout',
        });
        voiceLifecycle(id, 'transcribe', 'failed', {
          error: 'transcribe_timeout',
        });
        return;
      }
      if (transportFailure(error)) {
        const retryCount = t.delivery.retryCount + 1;
        const retryAt = this.now() + DELAYS[Math.min(retryCount - 1, DELAYS.length - 1)];
        await this.store.setDelivery(id, {
          phase: 'queued',
          retryCount,
          retryAt,
          error: undefined,
        });
        voiceLifecycle(id, 'delivery', 'queued', { retry_state: retryCount });
        return;
      }
      const origin =
        errorCode(error) === 'origin_unavailable' ||
        errorCode(error) === 'origin_unverifiable' ||
        errorCode(error) === 'voice_origin_unavailable';
      const code = origin
        ? 'origin_unavailable'
        : errorCode(error) === NOTHING_RECOGNIZED_MESSAGE
          ? 'no_speech'
          : DELIVERY_ERROR_CODES.has(errorCode(error))
            ? errorCode(error)
            : 'voice_failed';
      await this.store.setDelivery(id, {
        phase: origin ? 'origin_unavailable' : 'failed',
        retryAt: null,
        error: code,
      });
      voiceLifecycle(id, 'delivery', 'failed', { error: code });
    } catch (storageError) {
      this.storageFailure(storageError);
      voiceLifecycle(id, 'storage', 'failed', {
        error: 'storage_write_failed',
      });
    }
  }
  private applyEvidence(evidence: stream.VoiceSendEvidence): Promise<void> {
    const previous = this.proofWrites.get(evidence.recordingId) ?? Promise.resolve();
    const work = previous
      .catch(() => undefined)
      .then(async () => {
        const t = this.store.get(evidence.recordingId),
          intent = t?.dispatchIntent ?? t?.serverMandate?.intent;
        if (
          !t ||
          !intent ||
          evidence.requestId !== intent.requestId ||
          evidence.streamId !== t.origin.streamId ||
          evidence.generation !== t.origin.generation
        )
          return;
        if (evidence.msgId && intent.msgId && evidence.msgId !== intent.msgId) return;
        if (!evidence.absent) this.absent.delete(t.recordingId);
        if (evidence.state === 'landed') {
          await this.finishLanded(t, t.origin.streamId, intent);
        } else if (evidence.state === 'not_landed') {
          await this.store.setDelivery(t.recordingId, {
            phase: 'not_landed',
            retryAt: null,
            error: evidence.error,
          });
          voiceLifecycle(t.recordingId, 'receipt', 'not_landed');
        } else if (t.delivery.phase !== 'not_landed') {
          await this.store.setDelivery(t.recordingId, {
            phase: 'checking',
            retryAt: null,
            error: undefined,
          });
          voiceLifecycle(t.recordingId, 'receipt', 'stalled');
        }
      })
      .catch((error) => this.storageFailure(error));
    this.proofWrites.set(evidence.recordingId, work);
    return work;
  }
  private async finishLanded(t: VoiceTakeManifest, streamId: string, intent?: stream.VoiceDispatchIntent) {
    const landedAt = this.now(), proofEpoch = this.runtimeEpoch;
    await this.store.landed(t.recordingId);
    this.clearStorageFailure();
    releaseVoiceAnswersBinding(t.recordingId);
    if (intent) this.io.forget(intent);
    voiceLifecycle(t.recordingId, 'receipt', 'landed');
    // Only matching durable proof may show Sent, within the same unlocked scope.
    if (this.enabled() && proofEpoch === this.runtimeEpoch && this.store.scopeHash() === t.scopeHash) {
      const receipt = Object.freeze({ recordingId: t.recordingId, streamId, originLabel: t.origin.label, landedAt,
        threadId: t.threadDestination ? streamId : t.origin.registration?.threadId });
      for (const listener of this.landedListeners) listener(receipt);
    }
  }
  private scheduleRetry() {
    if (!this.enabled()) return;
    const times = this.store
      .snapshot()
      .takes.filter(
        (t) =>
          !t.dispatchIntent &&
          t.sendRequestedAt !== null &&
          (t.delivery.phase === 'queued' || (t.threadDestination && t.delivery.phase === 'checking')) &&
          ((t.threadDestination && t.transcription) || this.io.origin(t.origin.streamId, t.origin.generation) === 'available') &&
          t.delivery.retryAt !== null,
      )
      .map((t) => t.delivery.retryAt!);
    if (this.store.snapshot().takes.some(t => t.serverMandate && !t.serverMandateFailed && ['server_owned','checking'].includes(t.delivery.phase))) times.push(this.now()+2000);
    if (!times.length) return;
    const delay = Math.max(1, Math.min(...times) - this.now());
    this.timer = (this.io.setTimer ?? ((fn, ms) => setTimeout(fn, ms)))(() => {
      this.timer = null;
      void this.drain();
    }, delay);
  }
  private intentText(intent: stream.VoiceDispatchIntent): string {
    return String(intent.payload.text ?? intent.payload.message ?? '');
  }
  dispose() {
    this.disposed = true;
    this.runtimeEpoch++;
    this.stopTimer();
    for (const stop of this.stopSubscriptions) stop();
    this.stopSubscriptions = [];
    this.landedListeners.clear();
  }
}
const defaultIO: VoiceDeliveryIO = {
  serverOwned: () => stream.supportsOutboundCommit(),
  async openThread(take, text, guard, release) {
    const requestId = threadVoiceRequestId(take.recordingId);
    const service = await stream.bindThreadOpening(true, true, { requestId, guard, release });
    const saved = await service.load();
    guard();
    const source = take.origin.opening?.linkedFrom, duration_s = take.capturedAudioMs / 1000;
    const admitted = saved.pending?.request_id === requestId ? saved.pending : saved.refused?.find(item => item.request_id === requestId);
    if (admitted) {
      if (admitted.input !== text || admitted.linked_from !== source || admitted.voice?.duration_s !== duration_s || admitted.attachments?.length)
        throw new VoiceStorageError('thread_destination_unavailable');
      return release();
    }
    const list = await stream.readThreadLedger(threadBrowseRequest(), `voice-thread-list-${uuid.v4()}`);
    guard();
    if (!decodeThreadList(list) || (list as {start_protocol?: string}).start_protocol !== 'composite_v2' || !supportsThreadMedia(list))
      throw new VoiceStorageError('thread_destination_unavailable');
    await service.submit(text, undefined, undefined, source, { voice: { duration_s } });
  },
  deliverThread: deliverThreadVoice,
  discardThread: discardThreadVoice,
  outboundGet: id => stream.getOutboundOperation(id),
  outboundCancel: id => stream.cancelOutboundOperation(id),
  transcribe: runVoiceUploadTranscribe,
  uploadImages: async (assets, context) => {
    const attachments: ChatAttachment[] = [];
    const guard = () => {
      if (context.isCancelled()) throw new VoiceStorageError('voice_cancelled');
    };
    for (const asset of assets) {
      guard();
      const dataBase64 = await readAttachmentBase64(asset.uri);
      guard();
      const uploaded = await stream.uploadVoiceImageBase64(dataBase64, asset.bytes, context);
      guard();
      attachments.push({
        key: uploaded.blob_sha,
        mime: asset.mimeType,
        width: asset.width ?? undefined,
        height: asset.height ?? undefined,
        bytes: asset.bytes,
      });
    }
    return attachments;
  },
  prepare: (...args) => stream.prepareVoiceDispatchIntent(...args),
  hydrate: (...args) => stream.hydrateVoiceDispatchIntent(...args),
  dispatch: (...args) => stream.dispatchVoiceDispatchIntent(...args),
  query: (...args) => stream.queryVoiceDispatchReceipt(...args),
  forget: (...args) => stream.forgetVoiceDispatchIntent(...args),
  redispatch: (...args) => stream.redispatchVoiceDispatchIntent(...args),
  discardOptimistic: (...args) => stream.discardVoiceOptimisticSend(...args),
  transport: () => stream.voiceTransportSnapshot(),
  origin: (...args) => stream.voiceOriginStatus(...args),
  subscribeTransport: (fn) => stream.subscribeVoiceTransport(fn),
  subscribeEvidence: (fn) => stream.subscribeVoiceSendEvidence(fn),
};
export const voiceDelivery = new VoiceDelivery(defaultIO);
export function useVoiceDelivery() {
  return useSyncExternalStore(
    voiceDelivery.subscribe,
    voiceDelivery.snapshot,
    voiceDelivery.snapshot,
  );
}
export function voiceTakeRowId(take: VoiceTake): string {
  return take.manifest?.threadDestination ? threadInputRowId(threadVoiceRequestId(take.recordingId)) : `voice:${take.recordingId}`;
}
export function voiceTakeRow(take: VoiceTake): PentacleTranscriptItem {
  const intent = take.manifest?.dispatchIntent ?? take.manifest?.serverMandate?.intent;
  const createdAt = new Date(take.createdAt);
  return {
    id: voiceTakeRowId(take),
    timestamp: Number.isFinite(createdAt.getTime()) ? createdAt.toISOString() : undefined,
    timestampLabel: createdAt.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    }),
    label: 'You',
    tone: 'user',
    provider: '',
    source: 'voice',
    text: take.status === 'failed' ? take.draft?.textPrefix ?? '' : '',
    kind: 'USER',
    isUser: true,
    eventCase: 'USER',
    displayRule: 'bubble:user',
    voice: { duration_s: take.durationS },
    // The stream's own row for this send; the screen shows the take row instead while it exists.
    ...(intent ? { optimisticId: intent.optimisticId } : {}),
  };
}
/** Generic timeline Retry cannot rotate voice request IDs or retranscribe retained work. */
export async function retryVoiceMessage(
  id: string,
  retry: (id: string) => Promise<boolean>,
): Promise<boolean> {
  const take = voiceTakeStore.snapshot().takes.find((t) => t.dispatchIntent?.optimisticId === id);
  if (!take) return retry(id);
  await voiceDelivery.retry(take.recordingId);
  return !voiceTakeStore.get(take.recordingId);
}
