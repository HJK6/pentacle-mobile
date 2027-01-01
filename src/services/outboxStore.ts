import { registeredDraftKey, isRecordRefusal, sameThreadIntent, videoComposer, videoDraftKey, videoPair, videoThreadIntent, type RecordRefusal } from './threadSendProtocol';
import type { VideoDestination, VideoTarget, VideoFile } from './operatorVideoUpload';
import { chatVideoAttachment, type ChatVideo, threadMedia, type ThreadMedia, logTelemetry, validThreadOpening, validDecision, type ClosedDecision, type ThreadOpening, type OpeningChange } from 'pentacle-chat-core';
import { MOBILE_TELEMETRY_EVENTS } from './mobileTelemetryEvents';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { readVoiceRange, VOICE_UPLOAD_CHUNK_BYTES } from './voiceUpload';
import { Platform } from 'react-native';
import {
  voiceScopeHash,
  VoiceStorageError,
  voiceTakeIO,
  type VoiceScope,
  type VoiceTakeIO,
  type VoiceTakeManifest,
} from './voiceTakeStore';
import type { ProcessedAsset } from './imageCapture';
import { claimsDocuments, isDocumentAsset, PHOTO_MAX_BYTES, restoredDocumentEntry } from './documentAttachments';

export const OUTBOX_MAX_ENTRY_BYTES = 20 * 1024 * 1024;
export const OUTBOX_MAX_BYTES = 64 * 1024 * 1024;
type Base = {
  id: string;
  scopeHash: string;
  createdAt: number;
  error?: string;
  removed?: boolean;
};
export type OutboxText = Base & {
  kind: 'text';
  checkReceipt?: true;
  replacesTextId?: string;
  // Retry can consume a later proof of delivery without writing the refused text again.
  refusal?: { landed: boolean };
  registration?: import('./pentacleStream').ChatRegistration;
  draftRevision?: string;
  streamId: string;
  originGeneration?: string | null;
  frame: Record<string, unknown>;
  // Failed, and certainly not with the service: never written, or refused each time. Without it nobody knows.
  unsent?: true;
};
export type OutboxVideo = Base & {
  kind: 'video';
  target: VideoTarget;
  file: VideoFile;
  caption: string;
  logicalId: string;
  composer?: VideoDestination;
  draftRevision?: string;
  video?: ChatVideo;
  attempt?: VideoAttempt;
  // An attempt may have been written. Only apps before the attempt read it.
  dispatched?: boolean;
};
/**
 * The one send of a video to its present recipient. Another recipient gets another request in the same write.
 * `sent` is the first possible write of a request, `resent` every further one. The receipt of the first stays readable
 * and would look like the answer to a later one, so `resent` never goes back to `sent` or `refused`.
 */
export type VideoAttempt = {
  request: string;
  state?: 'sent' | 'resent' | 'refused' | 'saved';
  receipt?: { state: 'saved' | 'answered' | 'dropped'; dispatchId: string };
};
const inThreadChat = (e: Pick<OutboxVideo, 'target'>) => e.target?.kind === 'agent' && e.target.thread !== undefined;
const ofThread = (e: Pick<OutboxVideo, 'target'>) => e.target?.kind === 'thread' || inThreadChat(e);
const savedVideo = (e: OutboxEntry): e is OutboxVideo => e.kind === 'video' && e.attempt?.state === 'saved';
const videoRequest = /^send-video-[a-f0-9-]{36}$/i;
function validVideoEntry(e: OutboxVideo): boolean {
  const t = e.target, f = e.file, a = e.attempt;
  const text = (v: unknown) => typeof v === 'string' && !!v.trim();
  return videoRequest.test(e.id) && e.logicalId === 'video-' + e.id.slice(11)
    && (e.draftRevision === undefined || text(e.draftRevision))
    && (e.composer === undefined || !!e.composer && ('threadId' in e.composer ? text(e.composer.threadId)
      : text(e.composer.streamId) && (e.composer.thread === undefined || text(e.composer.thread))))
    && typeof e.caption === 'string' && text(t.id) && text(f.name) && /\.(mov|mp4)$/i.test(f.name)
    && Number.isSafeInteger(f.bytes) && f.bytes > 0 && Number.isSafeInteger(f.durationMs) && f.durationMs >= 0
    && (e.video === undefined || !!chatVideoAttachment(e.video)) && (!e.dispatched || !!e.video)
    && (a === undefined || !!a && videoRequest.test(a.request) && (a.state === undefined || ['sent', 'resent', 'refused', 'saved'].includes(a.state) && !!e.video)
      && (a.state === 'saved') === (a.receipt !== undefined)
      && (a.receipt === undefined || t.kind === 'thread' && ['saved', 'answered', 'dropped'].includes(a.receipt?.state) && text(a.receipt.dispatchId)))
    && (t.kind === 'thread' ? text(t.assignment) : t.kind === 'home'
      ? typeof t.threadHome === 'boolean' && typeof t.protectedHome === 'boolean'
      : t.kind === 'agent' && text(t.host) && text(t.session) && text(t.generation) && (t.thread === undefined || text(t.thread)));
}

export type OutboxPhoto = Omit<OutboxText, 'kind'> & {
  kind: 'photo';
  operationId: string;
  committed: boolean;
  uploaded: string[];
  mandateFailed?: boolean;
  // A message carrying at least one document (wave 2). It never uses the mandate.
  documents?: true;
  // A document entry found damaged on restore: shown failed, discardable, never sent.
  damaged?: true;
  // Documents only: the newest daemon_seq this phone had seen in the chat when the entry was written.
  historySeq?: number;
  attachments: Array<{
    sha256: string;
    mime: string;
    width?: number;
    height?: number;
    bytes: number;
    staged_path: string;
    // Documents only: the picked name, the managed upload's stable request id and its id.
    filename?: string;
    upload_request?: string;
    upload_id?: string;
  }>;
};
export type ThreadOutboxIntent = ThreadMedia & {
  replacesTextId?: string;
  closedDecision?: ClosedDecision;
  threadId: string;
  requestId: string;
  input: string;
  draftRevision?: string;
} & (
  | { protocol?: undefined; expectedLead: { stream_id: string; generation: string }; retryOf?: string }
  | { protocol: 'composite_v2'; expectedLead?: never; retryOf?: never }
);

type ThreadRefusal = 'thread_public_append_stale_lead' | 'local_destination_changed' | RecordRefusal;
type ThreadDelivery = 'admitted' | 'delivered' | 'answered' | 'failed_after_delivery' | 'not_delivered' | 'saved' | 'dropped';
function validDelivery(intent: ThreadOutboxIntent, state: string) {
  return intent.protocol === 'composite_v2'
    ? ['saved', 'answered', 'dropped'].includes(state)
    : ['admitted', 'delivered', 'answered', 'failed_after_delivery', 'not_delivered'].includes(state);
}
function validRefusal(intent: ThreadOutboxIntent, code: string) {
  return intent.protocol === 'composite_v2' ? isRecordRefusal(code)
    : code === 'thread_public_append_stale_lead' || code === 'local_destination_changed';
}
export type OutboxEntry =
  | (Base & { kind: 'thread_opening'; opening: ThreadOpening })
  | (Base & { kind: 'thread_draft'; threadId: string; text: string; revision?: string; media?: ThreadMedia; resumeRequestId?: string; submitted?: Submitted[] })
  // autoResubmitted: the one automatic resubmit after a revision race is spent for this request.
  | (Base & { kind: 'thread_intent'; intent: ThreadOutboxIntent; destinationThreadId?: string; transportStarted?: boolean; refusalCode?: ThreadRefusal; state?: ThreadDelivery; dispatchId?: string; autoResubmitted?: true })
  | OutboxText
  | OutboxPhoto
  | OutboxVideo
  | (Base & {
      kind: 'prompt_answer';
      frame: Record<string, unknown>;
      notificationId?: string;
      optimisticId?: string;
    })
  // Older clients must leave a bound answer on disk instead of replaying it as an ordinary prompt.
  | (Base & { kind: 'thread_prompt_answer'; thread: import('./threadStatusContext').ThreadQuestionBinding;
      frame: Record<string, unknown>; notificationId: string; optimisticId?: string })
  | (Base & { kind: 'prompt_snooze'; frame: Record<string, unknown> })
  | (Base & {
      kind: 'notification_resolve';
      frame: Record<string, unknown>;
      survivor: Record<string, unknown>;
    })
  | (Base & {
      kind: 'legacy_answer';
      dismiss: { host: string; session_name: string; question_key: string };
      send: Omit<OutboxText, 'scopeHash'>;
      legs: { dismissed: boolean };
    })
  | (Base & { kind: 'draft'; streamId: string; text: string; revision?: string; submitted?: Submitted[]; voiceReturns?: Record<string, 'silence' | 'discard'> });
/** Words sent from a composer whose outgoing record is not durable yet. */
export type Submitted = { revision: string; text: string };
type DraftEntry = Extract<OutboxEntry, { kind: 'draft' | 'thread_draft' }>;
type Input<T> = T extends OutboxEntry ? Omit<T, 'scopeHash'> : never;
type GenericOutboxEntry = Exclude<OutboxEntry, { kind: 'draft' | 'thread_draft' | 'thread_intent' | 'thread_opening' }>;
export type ThreadIntentEntry = Extract<OutboxEntry, { kind: 'thread_intent' }>;
// One object for each record, so that a screen sees a change only when there is one.
const videoTurns = new WeakMap<OutboxVideo, ThreadIntentEntry>();
function savedVideoTurn(e: OutboxVideo): ThreadIntentEntry {
  let turn = videoTurns.get(e);
  if (!turn) videoTurns.set(e, turn = immutable({kind:'thread_intent' as const, id:'thread-intent-' + videoPair(e).request, scopeHash:e.scopeHash,
    createdAt:e.createdAt, intent:videoThreadIntent(e)!, transportStarted:true, ...e.attempt!.receipt!}));
  return turn;
}
export type OutboxSnapshot = {
  entries: readonly GenericOutboxEntry[];
  threadIntents: readonly ThreadIntentEntry[];
  threadDrafts: Readonly<Record<string, string>>;
  threadDraftRevisions: Readonly<Record<string, string>>;
  threadDraftMedia?: Readonly<Record<string, ThreadMedia>>;
  threadDraftResumeIds: Readonly<Record<string, string>>;
  drafts: Readonly<Record<string, string>>;
  /** Composer text replaced by returned words in this publish, by stream. */
  draftReturns?: Readonly<Record<string, string>>;
  heldCount: number;
  heldSendCount?: number;
  ready: boolean;
};
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const immutable = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    Object.values(value).forEach(immutable);
  }
  return value;
};
function validThreadIntent(value: unknown): value is ThreadOutboxIntent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Partial<ThreadOutboxIntent>;
  if ((item.attachments || item.voice) && item.protocol !== 'composite_v2') return false;
  try { threadMedia(item); } catch { return false; }
  if (typeof item.threadId !== 'string' || !item.threadId.trim() || typeof item.requestId !== 'string' || !item.requestId.trim()
      || typeof item.input !== 'string' || (!item.input.trim() && !(item.attachments?.length && (item.input === '' || item.operator_video_target)))
      || (item.draftRevision !== undefined && (typeof item.draftRevision !== 'string' || !item.draftRevision))) return false;
  if (item.closedDecision !== undefined && (item.operator_video_target || item.protocol !== 'composite_v2' || !validDecision(item.closedDecision, item.threadId!))) return false;
  if (item.protocol === 'composite_v2') return item.expectedLead === undefined && item.retryOf === undefined;
  return item.protocol === undefined && typeof item.expectedLead?.stream_id === 'string' && !!item.expectedLead.stream_id &&
    typeof item.expectedLead?.generation === 'string' && !!item.expectedLead.generation &&
    (item.retryOf === undefined || typeof item.retryOf === 'string' && !!item.retryOf && item.retryOf !== item.requestId);
}
const hashPattern = /^[a-f0-9]{64}$/;
const validSubmitted = (value: unknown) => value === undefined || (Array.isArray(value) && value.length > 0
  && value.every((s) => s && typeof s.revision === 'string' && !!s.revision && typeof s.text === 'string' && !!s.text.trim()));
/** Returned words go ahead of anything typed since, separated by a blank line. */
const joinReturned = (texts: string[]) => texts.filter(Boolean).join('\n\n');
const leaf = (v: string) => {
  if (!/^[a-zA-Z0-9_-]{1,256}$/.test(v)) throw new VoiceStorageError('invalid_owned_path');
  return v;
};
/** One owner for manifests, copied assets and the serial replay of non-generic units. */
export class OutboxStore {
  private scope: string | null = null;
  private records = new Map<string, OutboxEntry>();
  // A typed message is visible from the tap, even if the first disk write fails.
  // Only records on disk can be claimed for transport.
  private unsaved = new Map<string, ThreadIntentEntry | OutboxText>();
  private listeners = new Set<() => void>();
  private writes = new Map<string, Promise<unknown>>();
  private pendingDrafts = new Map<string, Extract<OutboxEntry, { kind: 'draft' }>>();
  private pendingThreadDrafts = new Map<string, Extract<OutboxEntry, { kind: 'thread_draft' }>>();
  // Every draft write of a composer carries these, so a newer edit never replaces them.
  private submissions = new Map<string, Submitted[]>();
  // A refused submission stays beside a later pending one until that draft has an owner.
  private refused = new WeakSet<Submitted>();
  private drops = new Map<string, Promise<void>>();
  // Words returned in this run lead the composer until its next edit, so later returns follow them.
  private returnedLead = new Map<string, { revision: string; text: string }>();
  // Claims proven never to have reached the socket whose restore is not on disk yet. The snapshot
  // shows the restored record. A kill forgets them, leaving an ordinary uncertain send.
  private cancelled = new Map<string, { claimed: ThreadIntentEntry; restored: ThreadIntentEntry }>();
  private restoring = false;
  private admission: Promise<unknown> = Promise.resolve();
  private loading?: Promise<void>;
  private loaded = false;
  /** The recovery left something on disk that it could not read. */
  private unread = false;
  private state: OutboxSnapshot = {
    entries: [],
    threadIntents: [],
    threadDrafts: {},
    threadDraftRevisions: {},
    threadDraftResumeIds: {},
    drafts: {},
    heldCount: 0,
    ready: false,
  };
  constructor(private readonly injectedIO?: VoiceTakeIO) {}
  private get io(): VoiceTakeIO {
    return (
      this.injectedIO ?? {
        ...voiceTakeIO,
        root: voiceTakeIO.root.replace(/voice-takes-v1\/$/, 'outbox-v1/'),
        inspect: async (uri) => {
          const info = await voiceTakeIO.stat(uri),
            digest = sha256.create();
          for (let offset = 0; offset < info.size; offset += VOICE_UPLOAD_CHUNK_BYTES)
            digest.update(
              await readVoiceRange(
                uri,
                offset,
                Math.min(VOICE_UPLOAD_CHUNK_BYTES, info.size - offset),
              ),
            );
          return { bytes: info.size, sha256: bytesToHex(digest.digest()) };
        },
      }
    );
  }
  snapshot = () => this.state;
  private currentRecords() {
    return new Map<string, OutboxEntry>([...this.records, ...this.pendingDrafts, ...this.pendingThreadDrafts]);
  }
  /** What signing out would delete, under every account kept here. Before the load, or with an entry nobody could read, nothing can be ruled out. */
  unsent() {
    if (!this.loaded || this.unread) return { messages: true, drafts: true };
    const entries = [...this.currentRecords().values()]
      .filter((e) => !e.removed);
    const kept = (media?: ThreadMedia) => !!(media?.attachments?.length || media?.voice);
    return {
      messages: entries.some((e) => e.kind === 'thread_intent' ? !e.state || e.state === 'not_delivered'
        : !savedVideo(e) && e.kind !== 'draft' && e.kind !== 'thread_draft' && e.kind !== 'thread_opening'),
      drafts: entries.some((e) => {
        if (e.kind === 'thread_opening') return !!(e.opening.draft.trim() || kept(e.opening.resumedMedia) || e.opening.refused?.length || e.opening.pending);
        if (e.kind === 'draft') return !!(e.text.trim() || e.submitted?.length);
        return e.kind === 'thread_draft' && !!(e.text.trim() || e.submitted?.length || kept(e.media));
      }),
    };
  }
  scopeHash = () => this.scope;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private key(scopeHash: string, id: string) {
    return `${scopeHash}/${leaf(id)}`;
  }
  private directory(e: Pick<OutboxEntry, 'scopeHash' | 'id'>) {
    if (!hashPattern.test(e.scopeHash)) throw new VoiceStorageError('invalid_owned_path');
    return this.io.root + this.key(e.scopeHash, e.id) + '/';
  }
  // Only a committed successor takes ownership. The link also covers a crash
  // between the new write and removal of the old message.
  private predecessor(entry: OutboxEntry) {
    const id = entry.kind === 'text' ? entry.replacesTextId : entry.kind === 'thread_intent' ? entry.intent.replacesTextId : undefined;
    const thread = entry.kind === 'text' ? entry.registration?.threadId : entry.kind === 'thread_intent' && entry.intent.threadId;
    if (!id || !thread || id === entry.id) return;
    const key = entry.scopeHash + '/' + id;
    const prior = this.records.get(key) ?? this.unsaved.get(key);
    if (prior?.kind === 'text' && prior.unsent && prior.registration?.threadId === thread) return prior;
  }
  /** Apps before the attempt gave a thread's video to an intent and then removed it. */
  private handedOff(entry: OutboxVideo) {
    const saved = this.records.get(this.key(entry.scopeHash, 'thread-intent-' + entry.id));
    if (saved?.kind !== 'thread_intent' || saved.removed) return false;
    const intent = videoThreadIntent(entry);
    return !!intent && sameThreadIntent(saved.intent, intent);
  }
  private publish(draftReturns?: Record<string, string>) {
    const replaced = new Set<OutboxEntry>();
    for (const saved of this.records.values()) {
      const prior = this.predecessor(saved);
      if (prior) replaced.add(prior);
    }
    // A pending edit supersedes the older disk revision before matching a send.
    const visible = [...this.currentRecords().values(), ...this.unsaved.values()].filter(
      (e) => !e.removed && e.scopeHash === this.scope && !replaced.has(e),
    );
    // Only committed video rows own a draft revision during cleanup.
    const leaving = new Map(visible.flatMap(row => row.kind === 'video' && row.draftRevision
      ? [[row.draftRevision, videoComposer(row)] as const] : []));
    const words = (draft: DraftEntry) => {
      const from = draft.revision ? leaving.get(draft.revision) : undefined;
      if (!from) return draft.text;
      const taken = draft.kind === 'thread_draft' ? 'threadId' in from && from.threadId === draft.threadId
        : !('threadId' in from) && videoDraftKey(from) === draft.streamId;
      return taken ? '' : draft.text;
    };
    const held = [...this.records.values()].filter(e => !e.removed && e.scopeHash !== this.scope && !savedVideo(e) &&
      e.kind !== 'thread_draft' && e.kind !== 'thread_intent' && e.kind !== 'thread_opening');
    this.state = {
      entries: visible
        .filter((e): e is GenericOutboxEntry => !savedVideo(e) && e.kind !== 'draft' && e.kind !== 'thread_draft' && e.kind !== 'thread_intent' && e.kind !== 'thread_opening')
        .sort((a, b) => a.createdAt - b.createdAt),
      // The thread shows a saved video like any other message it has accepted.
      threadIntents: visible.flatMap(e => e.kind === 'thread_intent' ? [e as ThreadIntentEntry] : savedVideo(e) ? [savedVideoTurn(e)] : [])
        .map((e) => this.cancelled.get(this.key(e.scopeHash, e.id))?.restored ?? e).sort((a, b) => a.createdAt - b.createdAt),
      threadDrafts: Object.fromEntries(visible.filter((e): e is Extract<OutboxEntry, { kind: 'thread_draft' }> => e.kind === 'thread_draft').map((e) => [e.threadId, words(e)])),
      threadDraftRevisions: Object.fromEntries(visible.filter((e): e is Extract<OutboxEntry, { kind: 'thread_draft' }> => e.kind === 'thread_draft' && typeof e.revision === 'string').map((e) => [e.threadId, e.revision!])),
      threadDraftMedia: Object.fromEntries(visible.filter((e): e is Extract<OutboxEntry, {kind:'thread_draft'}> => e.kind === 'thread_draft' && !!e.media).map(e => [e.threadId, e.media!])),
      threadDraftResumeIds: Object.fromEntries(visible.filter((e): e is Extract<OutboxEntry, { kind: 'thread_draft' }> => e.kind === 'thread_draft' && typeof e.resumeRequestId === 'string').map((e) => [e.threadId, e.resumeRequestId!])),
      drafts: Object.fromEntries(
        visible.filter((e) => e.kind === 'draft').map((e) => [e.streamId, words(e)]),
      ),
      ...(draftReturns && { draftReturns }),
      heldCount: held.length,
      heldSendCount: held.filter(e => e.kind !== 'draft').length,
      ready: this.loaded,
    };
    for (const fn of this.listeners) fn();
  }
  async setScope(scope: VoiceScope | null) {
    this.scope = scope ? voiceScopeHash(scope) : null;
    this.publish();
    await this.restore();
    await this.retryCancelledClaims();
  }
  get(id: string) {
    const e = this.scope && this.records.get(this.key(this.scope, id));
    return e && !e.removed ? e : undefined;
  }
  /** The entry once every write already queued for it has finished. */
  settled(id: string) {
    return this.scope ? this.serial(this.key(this.scope, id), async () => this.get(id)) : Promise.resolve(undefined);
  }
  private serial<T>(key: string, work: () => Promise<T>): Promise<T> {
    const next = (this.writes.get(key) ?? Promise.resolve()).catch(() => undefined).then(work);
    this.writes.set(key, next);
    void next
      .finally(() => {
        if (this.writes.get(key) === next) this.writes.delete(key);
      })
      .catch(() => undefined);
    return next;
  }
  private async commit(e: OutboxEntry) {
    const dir = this.directory(e),
      value = clone(e);
    await this.io.mkdir(dir);
    // Older readers skip these units rather than dispatching them without a registration check.
    const json = JSON.stringify('registration' in value && value.registration || value.kind === 'video' && ofThread(value)
      ? { ...value, kind: 'registered_' + value.kind } : value);
    await this.io.write(dir + 'manifest.tmp.json', json);
    if (Platform.OS === 'ios') {
      await this.io.write(dir + 'manifest.json', json);
      await this.io.remove(dir + 'manifest.tmp.json').catch(() => undefined);
    } else await this.io.move(dir + 'manifest.tmp.json', dir + 'manifest.json');
    this.unsaved.delete(this.key(e.scopeHash, e.id));
    this.records.set(this.key(e.scopeHash, e.id), immutable(value));
    this.publish();
    // Storage works again for this account. Retry any restore that failed.
    if (!this.restoring && [...this.cancelled.values()].some((c) => c.claimed.scopeHash === e.scopeHash))
      void Promise.resolve().then(() => this.retryCancelledClaims(e.scopeHash)).catch(() => undefined);
    if (e.kind !== 'draft' && e.kind !== 'thread_draft' && e.kind !== 'thread_opening')
      logTelemetry(
        MOBILE_TELEMETRY_EVENTS.OUTBOX_DELIVERY_LIFECYCLE as Parameters<typeof logTelemetry>[0],
        {
          subsystem: 'outbox',
          bug_ref: 'voice_server_side_send_after_upload',
          kind: e.kind,
          state: e.removed ? 'removed' : e.error ? 'failed' : 'saved',
        },
      );
    return value;
  }
  restore(): Promise<void> {
    if (this.loaded) return Promise.resolve();
    return (this.loading ??= this.recover().finally(() => {
      this.loading = undefined;
    }));
  }
  private async recover() {
    if (!this.io.root.startsWith('file://') || !this.io.root.endsWith('/outbox-v1/'))
      throw new VoiceStorageError('storage_unavailable');
    await this.io.mkdir(this.io.root);
    for (const scopeHash of (await this.io.list(this.io.root)).filter((s) => hashPattern.test(s))) {
      for (const id of await this.io.list(this.io.root + scopeHash + '/')) {
        let read = false;
        try {
          const dir = this.directory({ scopeHash, id });
          const raw = JSON.parse(await this.io.read(dir + 'manifest.json'));
          if (raw.kind === 'registered_text' || raw.kind === 'registered_photo') {
            const r = raw.registration;
            if (!r || ![r.threadId, r.streamId, r.generation].every(v => typeof v === 'string' && v.trim())
              || r.streamId !== raw.streamId || r.generation !== raw.originGeneration || raw.frame?.type !== 'send'
              || !raw.frame.optimistic_id || raw.committed) continue;
            raw.kind = raw.kind.slice('registered_'.length);
          } else if (raw.kind === 'registered_video' && ofThread(raw)) raw.kind = 'video';
          else if ('registration' in raw || raw.kind === 'video' && inThreadChat(raw)) continue;
          // How often an earlier app wrote it is not known.
          else if (raw.kind === 'video' && raw.dispatched && !raw.attempt && raw.target?.kind !== 'thread')
            raw.attempt = {request: raw.id, state: 'resent'};
          const e = raw as OutboxEntry;
          if (
            e.id !== id ||
            e.scopeHash !== scopeHash ||
            !Number.isSafeInteger(e.createdAt) ||
            ![
              'text',
              'photo',
              'video',
              'thread_draft',
              'thread_intent',
              'thread_opening',
              'draft',
              'prompt_answer',
              'thread_prompt_answer',
              'prompt_snooze',
              'legacy_answer',
              'notification_resolve',
            ].includes(e.kind)
          )
            continue;
          if (e.kind === 'video' && !validVideoEntry(e)) continue;
          if (e.kind === 'thread_prompt_answer' && (!e.thread?.threadId || !e.thread.questionId || !e.thread.notificationId
            || e.thread.notificationId !== e.notificationId || e.frame?.type !== 'prompt.answer'
            || e.thread.questionId !== e.frame.question_id || e.frame.request_id !== e.id)) continue;
          if (e.kind === 'thread_draft' && (typeof e.threadId !== 'string' || !e.threadId || typeof e.text !== 'string' || (e.revision !== undefined && (typeof e.revision !== 'string' || !e.revision)) || (e.resumeRequestId !== undefined && (typeof e.resumeRequestId !== 'string' || !e.resumeRequestId || !e.revision)) || e.id !== 'thread-draft-' + voiceScopeHash({ serverIdentity: e.threadId, credentialId: 'thread-draft' }))) continue;
          if (e.kind === 'thread_opening' && (e.id !== 'thread-opening-v2' || !validThreadOpening(e.opening))) continue;
          if ((e.kind === 'draft' || e.kind === 'thread_draft') && !validSubmitted(e.submitted)) continue;
          if (e.kind === 'thread_draft' && e.media) threadMedia(e.media);
          if (e.kind === 'thread_opening') {
            threadMedia(e.opening.resumedMedia);
            threadMedia(e.opening.pending);
            e.opening.refused?.forEach(threadMedia);
          }
          // A document entry is judged before any of its fields is read; a damaged one stays as a failed row.
          if (e.kind === 'photo' && claimsDocuments(raw)) {
            const kept = restoredDocumentEntry(raw, dir);
            this.records.set(this.key(scopeHash, id), immutable(kept));
            read = true;
            if (kept.removed) await this.cleanup(kept);
            continue;
          }
          if (e.kind === 'thread_intent' && (!validThreadIntent(e.intent) || e.id !== `thread-intent-${e.intent.requestId}`
              || (e.transportStarted !== undefined && typeof e.transportStarted !== 'boolean')
              || (e.state !== undefined && (!validDelivery(e.intent, e.state) || e.transportStarted !== true || typeof e.dispatchId !== 'string' || !e.dispatchId.trim()))
              || (e.dispatchId !== undefined && (typeof e.dispatchId !== 'string' || !e.dispatchId.trim() || !e.state))
              || (e.refusalCode !== undefined && (!validRefusal(e.intent, e.refusalCode) || !e.transportStarted || !!e.state || !!e.dispatchId))
              || (e.autoResubmitted !== undefined && (e.autoResubmitted !== true || e.intent.protocol !== 'composite_v2')))) continue;
          if (
            e.kind === 'photo' &&
            e.attachments.some(
              (a) =>
                !a.staged_path.startsWith(dir) ||
                a.staged_path.slice(dir.length).includes('/') ||
                a.staged_path.includes('..'),
            )
          )
            continue;
          this.records.set(this.key(scopeHash, id), immutable(e));
          read = true;
          if (e.removed) await this.cleanup(e);
        } catch {
          /* Partial staging is retained and counted; it has never transferred ownership. */
        } finally { this.unread ||= !read; }
      }
    }
    // Submitted words without a durable outgoing record return ahead of the newer draft.
    for (const draft of [...this.records.values()]) {
      if ((draft.kind !== 'draft' && draft.kind !== 'thread_draft') || draft.removed || !draft.submitted) continue;
      const back = draft.submitted.filter((s) => !this.durable(draft.scopeHash, s.revision) && s.revision !== draft.revision);
      const { submitted: _submitted, ...rest } = draft;
      // An older refusal can coexist with a newer saved send whose draft clear was interrupted.
      const base = draft.revision && this.durable(draft.scopeHash, draft.revision) ? {...rest, text: ''} : rest;
      await this.commit(back.length ? this.returned(base, back.map((s) => s.text)) : rest);
    }
    // A retry after handoff writes its successor first. Finish an interrupted
    // removal by local identity, within the same account and thread only.
    for (const entry of this.records.values()) {
      const prior = this.predecessor(entry);
      if (prior) await this.cleanup(prior);
    }
    // A crash between writing the send and clearing its input leaves both on disk.
    // Only the exact claimed revision was consumed, even after identical retyping.
    for (const entry of this.records.values()) {
      if (entry.kind === 'thread_draft' && !entry.removed && entry.text && !entry.resumeRequestId && !entry.media
        && entry.revision && this.durable(entry.scopeHash, entry.revision))
        await this.commit({...entry, text: '', revision: 'cleared-' + entry.revision});
      // An earlier app may have stopped between committing the thread intent and
      // removing its local upload copy. Only the exact intent owns recovery.
      // Without the intent nothing was written.
      if (entry.kind === 'video' && !entry.removed && entry.dispatched && !entry.attempt) {
        if (this.handedOff(entry)) await this.cleanup(await this.commit({...entry, removed:true}));
        else await this.commit({...entry, dispatched:undefined});
        continue;
      }
      // A stop between the receipt and the removal of its film leaves the film.
      if (!entry.removed && savedVideo(entry)) await this.io.remove(this.directory(entry) + 'video.asset').catch(() => undefined);
      const from = entry.kind === 'video' ? videoComposer(entry) : undefined;
      if (entry.kind === 'video' && entry.draftRevision && from && !('threadId' in from)) {
        const draft = this.records.get(this.key(entry.scopeHash,this.draftId(videoDraftKey(from))));
        if (draft?.kind === 'draft' && draft.text === entry.caption && draft.revision === entry.draftRevision)
          await this.commit({...draft,text:'',revision:this.io.uuid()});
        continue;
      }
      if ((entry.kind !== 'text' && entry.kind !== 'photo') || !entry.draftRevision) continue;
      // An earlier version kept the words of a thread under its agent.
      for (const owner of new Set([entry.registration ? registeredDraftKey(entry.registration) : entry.streamId, entry.streamId])) {
        const draft = this.records.get(this.key(entry.scopeHash, this.draftId(owner)));
        if (draft?.kind === 'draft' && draft.text && (draft.revision ?? 'legacy') === entry.draftRevision)
          await this.commit({...draft, text: '', revision: this.io.uuid()});
      }
    }
    this.loaded = true;
    this.publish();
  }
  /** `expectedScope` is the account the caller captured; another current account refuses the write. */
  async put<T extends OutboxEntry>(input: Input<T>, expectedScope?: string): Promise<T> {
    const scopeHash = this.scope;
    if (!scopeHash || (expectedScope !== undefined && expectedScope !== scopeHash)) throw new VoiceStorageError('auth_needed');
    const value = clone({ ...input, scopeHash }) as unknown as OutboxEntry;
    await this.restore();
    const key = this.key(scopeHash, value.id);
    return this.serial(key, async () => {
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      // Recovery can consume only a revision that reached the draft before its send.
      // A newer edit carries the same submission alongside its own words.
      if ((value.kind === 'text' || value.kind === 'photo' || value.kind === 'video') && value.draftRevision) {
        const draftKey = this.findSubmitted(scopeHash, value.draftRevision);
        if (!draftKey && value.kind !== 'photo') {
          const from = value.kind === 'video' ? videoComposer(value) : undefined;
          const composer = value.kind === 'text'
            ? this.draftId(value.registration ? registeredDraftKey(value.registration) : value.streamId)
            : 'threadId' in from! ? this.threadDraftId(from.threadId) : this.draftId(videoDraftKey(from!));
          await this.finishDraftWrite(this.key(scopeHash, composer), scopeHash);
        }
        if (draftKey) {
          await this.writes.get(draftKey);
          if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
          const draft = this.records.get(draftKey);
          if (draft?.kind !== 'draft' || !draft.submitted?.some(s => s.revision === value.draftRevision))
            throw new VoiceStorageError('storage_write_failed');
        }
      }
      const saved = (await this.commit(value)) as T;
      const drop = this.dropOutgoingDraft(saved);
      if (drop) {
        this.drops.set(key, drop);
        void drop.then(() => { if (this.drops.get(key) === drop) this.drops.delete(key); }, () => undefined);
      }
      return saved;
    }).catch(error => {
      // Keep a refused first write in this account's existing in-memory list.
      // A failed handoff write leaves its predecessor in charge instead.
      if (value.kind === 'text' && value.registration && value.unsent && !value.replacesTextId && !this.records.has(key)) {
        this.unsaved.set(key, immutable(value));
        this.publish();
      }
      throw error;
    });
  }
  // Text already left the screen at the tap. Only its own revision may be cleared on disk.
  private dropOutgoingDraft(saved: OutboxEntry) {
    if (!('draftRevision' in saved) || !saved.draftRevision) return;
    const {scopeHash, draftRevision} = saved;
    const from = saved.kind === 'video' ? videoComposer(saved) : undefined;
    if (from && 'threadId' in from) {
      if (scopeHash === this.scope) return this.clearThreadDraftIfRevision(from.threadId, draftRevision).then(() => undefined);
      return;
    }
    const owner = from ? videoDraftKey(from)
      : saved.kind === 'text' && (saved.registration ? registeredDraftKey(saved.registration) : saved.streamId);
    return this.dropSubmitted(scopeHash, draftRevision) ??
      (owner && scopeHash === this.scope && this.draftRevision(owner) === draftRevision ? this.setDraft(owner, '') : undefined);
  }
  update(id: string, change: (e: OutboxEntry) => OutboxEntry): Promise<OutboxEntry> {
    const scopeHash = this.scope;
    if (!scopeHash) return Promise.reject(new VoiceStorageError('auth_needed'));
    return this.serial(this.key(scopeHash, id), async () => {
      const e = this.get(id);
      if (!e || this.scope !== scopeHash) throw new VoiceStorageError('auth_needed');
      return this.commit(change(clone(e)));
    });
  }
  private async retainedBytes(dir = this.io.root, depth = 0): Promise<number> {
    if (depth > 8) throw Object.assign(new VoiceStorageError('storage_full'), {message:'Could not save the message. Free storage and retry.'});
    let total = 0;
    for (const name of await this.io.list(dir)) {
      if (name.includes('/') || name === '..') throw new VoiceStorageError('invalid_owned_path');
      const s = await this.io.stat(dir + name);
      if (s.directory) total += await this.retainedBytes(dir + name + '/', depth + 1);
      // A video has its own admission limit. Never charge it against photo space.
      else if (!name.startsWith('manifest.') && !(name === 'video.asset' && videoRequest.test(dir.split('/').at(-2) ?? ''))) total += s.size;
    }
    return total;
  }
  videoPath(entry: OutboxVideo) {
    if (this.scope !== entry.scopeHash || !validVideoEntry(entry)) throw new VoiceStorageError('invalid_owned_path');
    return this.directory(entry) + 'video.asset';
  }
  private videoOf(scopeHash: string, threadId: string, request: string) {
    return [...this.records.values()].find((e): e is OutboxVideo => e.kind === 'video' && !e.removed && e.scopeHash === scopeHash
      && e.target.kind === 'thread' && e.target.id === threadId && videoPair(e).request === request);
  }
  /** The videos whose send to this thread may have arrived, as far as this phone knows. */
  unsettledVideos(threadId: string): OutboxVideo[] {
    return [...this.records.values()].filter((e): e is OutboxVideo => e.kind === 'video' && !e.removed && e.scopeHash === this.scope
      && e.target.kind === 'thread' && e.target.id === threadId && !!e.attempt?.state && !savedVideo(e));
  }
  /** The thread has it. From here the service keeps the film, and only the message stays. */
  async recordVideoDelivery(threadId: string, request: string, state: 'saved' | 'answered' | 'dropped', dispatchId: string): Promise<ThreadIntentEntry> {
    const scopeHash = this.scope, found = scopeHash && this.videoOf(scopeHash, threadId, request);
    if (!scopeHash || !found) throw new VoiceStorageError('auth_needed');
    return this.serial(this.key(scopeHash, found.id), async () => {
      const e = this.videoOf(scopeHash, threadId, request);
      if (!e?.attempt?.state || this.scope !== scopeHash) throw new Error('Thread intent not found');
      const prior = e.attempt.receipt;
      if (prior && prior.dispatchId !== dispatchId) throw new Error('Thread dispatch conflict');
      if (prior && (prior.state === state || state === 'saved')) return savedVideoTurn(e);
      if (prior && prior.state !== 'saved') throw new Error('Thread status conflict');
      const saved = await this.commit({...e, error:undefined, attempt:{request, state:'saved', receipt:{state, dispatchId}}}) as OutboxVideo;
      await this.io.remove(this.directory(saved) + 'video.asset').catch(() => undefined);
      return savedVideoTurn(saved);
    });
  }
  /** A revoked actor's in-flight row stays failed in its original account. */
  async failVideoIdentity(scopeHash:string,id:string) {
    if (!hashPattern.test(scopeHash) || !videoRequest.test(id)) return;
    const key = this.key(scopeHash,id);
    return this.serial(key,async () => {
      const e = this.records.get(key);
      if (e?.kind === 'video' && !e.removed) await this.commit({...e,error:'operator_video_sender_unverified'});
    });
  }
  // Photos and videos serialize local admission. The composer keeps the
  // original selection and draft until both the copy and its manifest exist.
  private admitMedia<T>(save: () => Promise<T>): Promise<T> {
    const work = this.admission.catch(() => undefined).then(save);
    this.admission = work;
    return work;
  }
  putVideo(scopeHash: string, target: VideoTarget, file: VideoFile, caption: string,
           uri: string, draftRevision?: string, composer?: VideoDestination) {
    const key = this.io.uuid();
    const entry: OutboxVideo = { kind: 'video', scopeHash, target: clone(target), file: clone(file), caption,
      composer, draftRevision, id: 'send-video-' + key, logicalId: 'video-' + key, createdAt: this.io.now() };
    return this.admitMedia(async () => {
      await this.restore();
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      return this.copyVideo(entry, uri);
    });
  }
  private async copyVideo(entry: OutboxVideo, uri: string) {
    const {scopeHash, file} = entry;
    const path = this.videoPath(entry);
    if (!this.io.root.startsWith('file:///') || !this.io.root.endsWith('/outbox-v1/') || !uri.startsWith('file:///'))
      throw new VoiceStorageError('invalid_owned_path');
    const original = await this.io.stat(uri);
    if (!original.exists || original.directory || original.size !== file.bytes) throw new VoiceStorageError('storage_write_failed');
    if (await this.io.free() < file.bytes)
      throw new VoiceStorageError('storage_full');
    const dir = this.directory(entry);
    if ((await this.io.stat(dir)).exists) throw new VoiceStorageError('invalid_owned_path');
    await this.io.mkdir(dir);
    try {
      await this.io.copy(uri, path);
      const copy = await this.io.stat(path);
      if (!copy.exists || copy.directory || copy.size !== file.bytes) throw new VoiceStorageError('storage_write_failed');
      return await this.put<OutboxVideo>(entry,scopeHash);
    } catch (error) {
      // This new directory has never held an admitted message or the picker original.
      await this.io.remove(dir).catch(() => undefined);
      throw error;
    }
  }
  putPhoto(input: Omit<OutboxPhoto, 'scopeHash'>, assets: ProcessedAsset[]): Promise<OutboxPhoto> {
    if (assets.some(a => a.video)) return Promise.reject(new VoiceStorageError('invalid_owned_path'));
    const scopeHash = this.scope,
      frozen = clone(input),
      sources = clone(assets);
    const documents = sources.some(isDocumentAsset);
    return this.admitMedia(async () => {
        await this.restore();
        if (!scopeHash || scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
        const existing = this.get(input.id);
        if (existing?.kind === 'photo') return existing;
        const infos = await Promise.all(sources.map((a) => this.io.stat(a.uri)));
        const bytes = infos.reduce((n, s) => n + s.size, 0);
        if (
          sources.length > 5 ||
          // A photo is at most 4 MiB; a document keeps its original size inside the 20 MiB entry.
          infos.some((s, i) => !s.exists || s.directory || s.size < 1 || (!isDocumentAsset(sources[i]) && s.size > PHOTO_MAX_BYTES)) ||
          bytes > OUTBOX_MAX_ENTRY_BYTES ||
          (await this.retainedBytes()) + bytes > OUTBOX_MAX_BYTES ||
          (await this.io.free()) < bytes
        )
          throw Object.assign(new VoiceStorageError('storage_full'), {message:'Could not save the message. Free storage and retry.'});
        const entry: OutboxPhoto = { ...frozen, scopeHash, attachments: [], ...(sources.some(isDocumentAsset) ? { documents: true as const } : {}) };
        const dir = this.directory(entry);
        await this.io.mkdir(dir);
        try {
          for (const [index, asset] of sources.entries()) {
            const staged_path = dir + `${isDocumentAsset(asset) ? 'file' : 'image'}-${index}.asset`;
            await this.io.copy(asset.uri, staged_path);
            // Image digests use the generic inspector; audio container validation is not applicable.
            const { bytes: copiedBytes, sha256 } = await this.io.inspect(staged_path);
            if (copiedBytes !== infos[index].size || scopeHash !== this.scope)
              throw new VoiceStorageError('storage_write_failed');
            entry.attachments.push({
              staged_path,
              sha256,
              bytes: copiedBytes,
              mime: asset.mimeType,
              ...(asset.width ? { width: asset.width } : {}),
              ...(asset.height ? { height: asset.height } : {}),
              ...(isDocumentAsset(asset) ? { filename: asset.fileName } : {}),
            });
          }
          return await this.put<OutboxPhoto>(entry);
        } catch (error) {
          await this.io.remove(dir).catch(() => undefined);
          throw error;
        }
      })
      // A message with a document never carries a file system error (or its path) out: one fixed sentence.
      .catch((error: unknown) => {
        if (!documents || (error instanceof VoiceStorageError && (error.code === 'auth_needed' || error.message !== error.code))) throw error;
        throw Object.assign(new VoiceStorageError(error instanceof VoiceStorageError ? error.code : 'storage_write_failed'),
          { message: 'Could not save the message. Free storage and retry.' });
      });
  }
  /** Copies of a photo message's images for a composer. They outlive its record. */
  async copyImages({ attachments }: OutboxPhoto): Promise<ProcessedAsset[]> {
    const images: ProcessedAsset[] = [];
    for (const { staged_path, mime, width, height, bytes } of attachments) {
      const fileName = `returned-${this.io.uuid()}.${mime.split('/')[1] ?? 'jpeg'}`, uri = this.io.cacheRoot + fileName;
      images.push({ uri, fileName, mimeType: mime, width: width ?? null, height: height ?? null, bytes });
      try { await this.io.copy(staged_path, uri); } catch (error) {
        for (const image of images) await this.io.remove(image.uri).catch(() => undefined);
        throw error;
      }
    }
    return images;
  }
  private durable(scopeHash: string, revision: string) {
    return [...this.records.values()].some((e) => e.scopeHash === scopeHash && !e.removed && (
      ((e.kind === 'text' || e.kind === 'photo' || e.kind === 'video') && e.draftRevision === revision)
      || (e.kind === 'thread_intent' && e.intent.draftRevision === revision)));
  }
  private pendingFor(key: string) {
    return (key.includes('/thread-draft-') ? this.pendingThreadDrafts : this.pendingDrafts) as Map<string, DraftEntry>;
  }
  private latestDraft(key: string): DraftEntry | undefined {
    const saved = this.records.get(key);
    return this.pendingFor(key).get(key) ?? (saved && !saved.removed && (saved.kind === 'draft' || saved.kind === 'thread_draft') ? saved : undefined);
  }
  private returned<T extends DraftEntry>(draft: T, texts: string[], lead = ''): T {
    const { resumeRequestId: _resumeRequestId, ...rest } = draft as T & { resumeRequestId?: string };
    const after = lead ? draft.text.slice(lead.length).replace(/^\n\n/, '') : draft.text;
    return { ...rest, text: joinReturned([lead, ...texts, after]), revision: this.io.uuid() } as T;
  }
  /** Saves the newest edit of one composer together with its submitted words. */
  private writeDraft(key: string, scopeHash: string) {
    return this.serial(key, async () => {
      const pending = this.pendingFor(key);
      const latest = pending.get(key);
      if (!latest) return;
      if (scopeHash !== this.scope) { pending.delete(key); throw new VoiceStorageError('auth_needed'); }
      const { submitted: _submitted, ...rest } = latest;
      const submitted = this.submissions.get(key);
      await this.commit(submitted?.length ? { ...rest, submitted: [...submitted] } : rest);
      if (latest.kind === 'thread_draft' && scopeHash !== this.scope) { pending.delete(key); throw new VoiceStorageError('auth_needed'); }
      if (pending.get(key) === latest) pending.delete(key);
    });
  }
  // A kill after admission must never leave the preceding edit on disk.
  // Serialize with this composer alone. Its newest write may already be a later edit.
  private async finishDraftWrite(key: string, scopeHash: string) {
    if (this.pendingFor(key).has(key)) await this.writeDraft(key, scopeHash);
    if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
  }
  private queueDraftWrite(key: string, scopeHash: string) {
    const latest = this.latestDraft(key);
    if (!latest) return Promise.resolve();
    this.pendingFor(key).set(key, latest);
    return this.restore().then(() => this.writeDraft(key, scopeHash));
  }
  /** Settles once every composer draft of this account is on disk. */
  async saveDrafts() {
    const scopeHash = this.scope;
    if (!scopeHash) throw new VoiceStorageError('auth_needed');
    for (const key of [...this.pendingDrafts.keys(), ...this.pendingThreadDrafts.keys()].filter((k) => k.startsWith(scopeHash + '/')))
      await this.queueDraftWrite(key, scopeHash);
  }
  private submit(key: string, scopeHash: string, entry: Submitted) {
    this.submissions.set(key, [...(this.submissions.get(key) ?? []), entry]);
    void this.queueDraftWrite(key, scopeHash).catch(() => undefined);
  }
  private findSubmitted(scopeHash: string, revision: string) {
    for (const [key, list] of this.submissions)
      if (key.startsWith(scopeHash + '/') && list.some((s) => s.revision === revision)) return key;
  }
  /**
   * The outgoing record is durable. Its words leave the composer record in the next write, and so
   * does the draft itself while it still holds exactly that submission. A newer edit stays.
   */
  private dropSubmitted(scopeHash: string, revision: string) {
    const key = this.findSubmitted(scopeHash, revision);
    if (!key) return;
    const list = this.submissions.get(key)!, entry = list.find((s) => s.revision === revision)!;
    const rest = list.filter((s) => s !== entry);
    if (rest.length) this.submissions.set(key, rest); else this.submissions.delete(key);
    const latest = this.latestDraft(key);
    if (latest?.revision === revision && latest.text.trim() === entry.text) {
      if (latest.kind === 'draft') this.pendingDrafts.set(key, { ...latest, text: '', revision: this.io.uuid() });
      else {
        const { resumeRequestId: _resumeRequestId, media: _media, ...cleared } = latest;
        this.pendingThreadDrafts.set(key, { ...cleared, text: '', revision: `cleared-${revision}` });
      }
    }
    if (rest.some(s => this.refused.has(s))) this.returnRefused(key);
    return this.queueDraftWrite(key, scopeHash);
  }
  /**
   * Captures the words of a stream composer at the tap on Send, before any check or clear.
   * Returns the revision the outgoing record must carry.
   */
  submitDraft(streamId: string, text: string) {
    const scopeHash = this.scope;
    if (!scopeHash || !text.trim()) return;
    const id = this.draftId(streamId), key = this.key(scopeHash, id), revision = this.io.uuid();
    const latest = this.latestDraft(key);
    this.pendingDrafts.set(key, latest?.kind === 'draft' ? { ...latest, revision }
      : { kind: 'draft', id, scopeHash, createdAt: this.io.now(), streamId, text, revision });
    this.submit(key, scopeHash, { revision, text });
    return revision;
  }
  /** Captures the words of a thread composer at the tap on Send under the revision it already shows. */
  submitThreadDraft(threadId: string, text: string, revision: string) {
    const scopeHash = this.scope;
    if (!scopeHash || !threadId || !revision || !text.trim()) return;
    const id = 'thread-draft-' + voiceScopeHash({ serverIdentity: threadId, credentialId: 'thread-draft' }), key = this.key(scopeHash, id);
    if (!this.latestDraft(key)) this.pendingThreadDrafts.set(key, { kind: 'thread_draft', id, scopeHash, createdAt: this.io.now(), threadId, text, revision });
    this.submit(key, scopeHash, { revision, text });
  }
  /** The author discarded the send. Its words leave the composer record without coming back. */
  discardSubmitted(revision: string) {
    if (this.scope) void this.dropSubmitted(this.scope, revision)?.catch(() => undefined);
  }
  /**
   * A send ended. Without a durable outgoing record its words go back into the composer
   * ahead of anything typed since, in the same write that drops them from the record.
   * Returns the new composer text and revision when words came back.
   */
  settleSubmitted(revision: string): { text: string; revision: string } | undefined {
    const scopeHash = this.scope;
    const key = scopeHash && this.findSubmitted(scopeHash, revision);
    if (!scopeHash || !key) return;
    if (this.durable(scopeHash, revision)) { void this.dropSubmitted(scopeHash, revision)?.catch(() => undefined); return; }
    const entry = this.submissions.get(key)!.find(s => s.revision === revision)!;
    this.refused.add(entry);
    const back = this.returnRefused(key);
    if (back) void this.restore().then(() => this.writeDraft(key, scopeHash)).catch(() => undefined);
    return back;
  }
  private returnRefused(key: string) {
    const list = this.submissions.get(key)!;
    const latest = this.latestDraft(key);
    const rest = list.filter(s => !this.refused.has(s));
    // Replacing a still-submitted revision would restore its words twice on
    // failure, or keep them in the box after a successful save.
    if (!latest || rest.some(s => s.revision === latest.revision)) return;
    if (rest.length) this.submissions.set(key, rest); else this.submissions.delete(key);
    const words = list.filter(s => this.refused.has(s) && s.revision !== latest.revision).map(s => s.text);
    const lead = this.returnedLead.get(key);
    const ahead = lead && lead.revision === latest.revision && latest.text.startsWith(lead.text) ? lead.text : '';
    const next = words.length ? this.returned(latest, words, ahead) : latest;
    if (next !== latest) this.returnedLead.set(key, { revision: next.revision!, text: joinReturned([ahead, ...words]) });
    this.pendingFor(key).set(key, next);
    this.publish(next.kind === 'draft' && next !== latest ? { [next.streamId]: next.text } : undefined);
    return { text: next.text, revision: next.revision! };
  }
  private threadDraftId(threadId: string) {
    return 'thread-draft-' + voiceScopeHash({serverIdentity: threadId, credentialId: 'thread-draft'});
  }
  private draftId(streamId: string) {
    return 'draft-' + voiceScopeHash({ serverIdentity: streamId, credentialId: 'draft' });
  }
  // A background flush must still save the last edit until the outbox owns it.
  // Only the live composer (including a returning voice prefix) has let go.
  private takenDrafts = new Map<string, string>();
  takeDraft(streamId: string) {
    const revision = this.draftRevision(streamId);
    if (this.scope && revision) this.takenDrafts.set(this.key(this.scope, this.draftId(streamId)), revision);
  }
  draftRevision(streamId: string) {
    if (!this.scope) return;
    const id = this.draftId(streamId);
    const draft = this.pendingDrafts.get(this.key(this.scope, id)) ?? this.get(id);
    if (draft?.kind === 'draft') return draft.revision ?? 'legacy';
  }
  /** A recording is durable before its source draft is cleared. On the way back
   * the recording ID travels with the draft until the take drops its prefix. */
  async moveVoiceDraft(take: VoiceTakeManifest, returning?: 'silence' | 'discard', recovering = false) {
    const {scopeHash, recordingId, origin, draft} = take;
    const streamId = origin.registration ? registeredDraftKey(origin.registration) : origin.streamId;
    const id = this.draftId(streamId), key = this.key(scopeHash, id);
    await this.restore();
    return this.serial(key, async () => {
      const current = this.latestDraft(key);
      if (current && current.kind !== 'draft') throw new VoiceStorageError('invalid_manifest');
      const receipt = current?.voiceReturns?.[recordingId];
      if (receipt === 'silence' || receipt === 'discard') return receipt;
      const original = current && (current.revision ?? 'legacy') === draft.revision;
      if (!returning && (!original || take.dispatchIntent)) return;
      // Capture can abort because clearing this revision failed. Its original
      // persisted draft is already proof, even while the disk refuses writes.
      const saved = this.records.get(key);
      const persisted = original && saved?.kind === 'draft' && !saved.removed &&
        (saved.revision ?? 'legacy') === draft.revision;
      if (returning && persisted) return returning;

      type Draft = Extract<OutboxEntry, {kind: 'draft'}>;
      const prefix = {revision: `voice-${recordingId}`, text: take.dispatchPrefix || draft.textPrefix};
      const merge = (source?: Draft): Draft => {
        const submitted = this.submissions.get(key);
        const voiceReturns = returning
          ? {...source?.voiceReturns, [recordingId]: returning} : source?.voiceReturns;
        // Keep a later submission's revision intact. Its save or refusal will
        // put the prefix ahead of whatever words still belong in this box.
        if (returning && source && submitted?.some(s => s.revision === source.revision))
          return {...source, submitted: [prefix, ...submitted], voiceReturns};
        const remaining = source && this.takenDrafts.get(key) !== (source.revision ?? 'legacy') ? source.text : '';
        const text = !returning ? '' : original && source === current ? remaining
          : joinReturned([prefix.text, remaining]);
        return {kind: 'draft', streamId, scopeHash, id, createdAt: this.io.now(),
          revision: this.io.uuid(), text, submitted, voiceReturns};
      };
      let value = merge(current);
      try { await this.commit(value); }
      catch (error) {
        // On restart a refused clear leaves the original saved draft in
        // charge. Release the take's copy before any later edit or discard.
        if (recovering && !returning && persisted) return 'original' as const;
        throw error;
      }
      // The transfer is durable. If an edit arrived during this write, carry
      // the receipt and prefix into its pending save, even if that save fails.
      const pending = this.pendingDrafts.get(key);
      if (pending && pending !== current) {
        if (!returning) return;
        value = merge(pending);
        this.pendingDrafts.set(key, value);
      } else this.pendingDrafts.delete(key);
      if (value.submitted?.[0] === prefix) {
        this.refused.add(prefix);
        this.submissions.set(key, value.submitted);
      } else if (scopeHash === this.scope) this.publish({[streamId]: value.text});
      return returning;
    });
  }
  /** Once the take has durably released the words, the next draft write can
   * forget the receipt. Edits before that point must carry it across a kill. */
  acknowledgeVoiceReturn(take: VoiceTakeManifest) {
    const {origin, scopeHash, recordingId} = take;
    const streamId = origin.registration ? registeredDraftKey(origin.registration) : origin.streamId;
    const key = this.key(scopeHash, this.draftId(streamId));
    const current = this.latestDraft(key);
    if (current?.kind !== 'draft' || !current.voiceReturns?.[recordingId]) return;
    const {[recordingId]: removed, ...voiceReturns} = current.voiceReturns;
    this.pendingDrafts.set(key, {...current, voiceReturns:Object.keys(voiceReturns).length ? voiceReturns : undefined});
    void this.writeDraft(key, scopeHash).catch(() => undefined);
  }
  async setDraft(streamId: string, text: string) {
    const scopeHash = this.scope;
    if (!scopeHash) throw new VoiceStorageError('auth_needed');
    const id = this.draftId(streamId);
    const key = this.key(scopeHash, id);
    this.takenDrafts.delete(key);
    // Start saving immediately, but let the next serial write take the latest
    // edit. Saving every obsolete keystroke can leave the visible tail queued
    // for seconds after typing stops. An in-flight atomic write still finishes.
    const previous = this.latestDraft(key);
    this.pendingDrafts.set(key, {
      ...(previous?.kind === 'draft' && previous.voiceReturns && {voiceReturns:previous.voiceReturns}),
      kind: 'draft', id, scopeHash, createdAt: this.io.now(), streamId, text, revision: this.io.uuid(),
    });
    await this.restore();
    await this.writeDraft(key, scopeHash);
  }
  async changeOpening(scopeHash: string, change: OpeningChange, onPersisted?: () => void) {
    const id = 'thread-opening-v2';
    await this.restore();
    return this.serial(this.key(scopeHash, id), async () => {
      if (!scopeHash || scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      const saved = this.get(id);
      if (saved && saved.kind !== 'thread_opening') throw new Error('Opening unavailable');
      const previous = saved?.opening ?? { draft: '' };
      const opening = change(previous);
      if (opening !== previous) {
        await this.commit({ kind: 'thread_opening', id, scopeHash, opening, createdAt: this.io.now() });
        onPersisted?.();
      }
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      return opening;
    });
  }
  /** Separate from stream drafts and scoped to the current installation and credential. */
  async setThreadDraft(threadId: string, text: string, revision?: string, media?: ThreadMedia) {
    const scopeHash = this.scope;
    if (!scopeHash) throw new VoiceStorageError('auth_needed');
    if (!threadId || typeof text !== 'string' || (revision !== undefined && !revision)) throw new Error('Invalid thread draft');
    const id = 'thread-draft-' + voiceScopeHash({ serverIdentity: threadId, credentialId: 'thread-draft' });
    const key = this.key(scopeHash, id);
    this.pendingThreadDrafts.set(key, { kind: 'thread_draft', id, scopeHash, createdAt: this.io.now(), threadId, text, ...(media && {media: threadMedia(media)}), ...(revision ? { revision } : {}) });
    await this.restore();
    await this.writeDraft(key, scopeHash);
  }
  /** Clear only the precise persisted edit submitted by this intent, never a newer edit. */
  async clearThreadDraftIfRevision(threadId: string, revision: string, resumeRequestId?: string): Promise<boolean> {
    const scopeHash = this.scope;
    if (!scopeHash) throw new VoiceStorageError('auth_needed');
    if (!threadId || !revision) return false;
    const id = 'thread-draft-' + voiceScopeHash({ serverIdentity: threadId, credentialId: 'thread-draft' });
    const key = this.key(scopeHash, id);
    await this.restore();
    return this.serial(key, async () => {
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      const pending = this.pendingThreadDrafts.get(key);
      const previous = this.records.get(key);
      if (pending || !previous || previous.kind !== 'thread_draft' || previous.removed || previous.revision !== revision || previous.resumeRequestId !== resumeRequestId) return false;
      const { resumeRequestId: _resumeRequestId, media: _media, ...rest } = previous;
      await this.commit({ ...rest, text: '', revision: `cleared-${revision}` });
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      return true;
    });
  }
  /** Resume restores locally; it never starts transport or replaces a newer draft. */
  async restoreThreadIntentDraft(threadId: string, requestId: string, revision: string, automatic = false): Promise<boolean> {
    const scopeHash = this.scope;
    if (!scopeHash) throw new VoiceStorageError('auth_needed');
    if (!threadId || !requestId || !revision) return false;
    const draftId = 'thread-draft-' + voiceScopeHash({ serverIdentity: threadId, credentialId: 'thread-draft' });
    const key = this.key(scopeHash, draftId);
    const intentKey = this.key(scopeHash, leaf(`thread-intent-${requestId}`));
    await this.restore();
    // A cancelled claim is first restored on disk; until then the reply stays unsent.
    if (this.cancelled.has(intentKey)) await this.serial(intentKey, () => this.restoreClaim(intentKey));
    return this.serial(key, async () => {
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      const intent = this.records.get(intentKey);
      if (!intent || intent.removed || intent.kind !== 'thread_intent' || intent.intent.threadId !== threadId || intent.intent.operator_video_target) return false;
      const refused = intent.intent.protocol === 'composite_v2' && !!intent.refusalCode;
      if (!refused && (intent.transportStarted || intent.refusalCode)) return false;
      const pending = this.pendingThreadDrafts.get(key);
      const previous = this.records.get(key);
      if (pending || (previous && previous.kind !== 'thread_draft')) return false;
      // Automatic recovery owns only the exact draft consumed by this attempt.
      if (automatic && (!refused || previous?.revision !== `cleared-${intent.intent.draftRevision}`)) return false;
      if (previous && previous.kind === 'thread_draft' && !previous.removed) {
        if (previous.resumeRequestId === requestId && previous.text === intent.intent.input) return true;
        if (previous.text || previous.media?.attachments?.length || (!refused && previous.revision && !previous.revision.startsWith('cleared-'))) return false;
      }
      await this.commit({ kind: 'thread_draft', id: draftId, scopeHash, createdAt: this.io.now(), threadId, text: intent.intent.input, revision, resumeRequestId: requestId,
        ...((intent.intent.attachments || intent.intent.voice) && {media: threadMedia(intent.intent)}) });
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      return true;
    });
  }
  /** Persist an immutable Send intent; a duplicate key cannot change any field. */
  async prepareThreadIntent(intent: ThreadOutboxIntent, onPersisted?: () => void, draftKey = intent.threadId): Promise<ThreadIntentEntry> {
    const scopeHash = this.scope;
    if (!scopeHash) throw new VoiceStorageError('auth_needed');
    const frozen = clone(intent);
    if (!validThreadIntent(frozen)) throw new Error('Invalid thread intent');
    if (frozen.retryOf !== undefined) throw new Error('Retry requires confirmed non-delivery');
    const id = leaf(`thread-intent-${frozen.requestId}`);
    const key = this.key(scopeHash, id);
    const row: ThreadIntentEntry = { kind:'thread_intent', id, scopeHash, createdAt:this.io.now(), intent:frozen };
    const display = !!frozen.draftRevision && !frozen.attachments && !frozen.voice && !this.records.has(key);
    if (display) {
      this.unsaved.set(key, row);
      this.publish();
    }
    await this.restore();
    const saved = await this.serial(this.key(scopeHash, 'thread-intent-admission'), async () => {
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      const previous = this.records.get(key);
      if (previous) {
        if (previous.removed || previous.kind !== 'thread_intent' || !sameThreadIntent(previous.intent, frozen)) throw new Error('Thread intent conflict');
        return previous;
      }
      if (display) {
        const draftId = this.threadDraftId(draftKey);
        await this.finishDraftWrite(this.key(scopeHash, draftId), scopeHash);
      }
      const saved = await this.commit(row) as ThreadIntentEntry;
      onPersisted?.();
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      return saved;
    }).catch(error => {
      if (this.unsaved.get(key) === row) {
        this.unsaved.set(key, {...row, error:'not_saved'});
        this.publish();
      }
      throw error;
    });
    // Dispatch follows the drop. If it fails the intent stays unsent with its control, and the
    // next draft write of the composer carries the reduced list.
    if (frozen.draftRevision) await this.dropSubmitted(scopeHash, frozen.draftRevision);
    return saved;
  }
  /** Claim the one initial transport attempt before touching the socket. */
  async beginThreadDispatch(requestId: string, threadId: string, record?: {
    resumeRefused: boolean;
    /** Only the first revision race of a request, never twice across restarts. */
    automatic?: boolean;
    decision?: ClosedDecision;
    stillCurrent: () => boolean;
  }): Promise<ThreadIntentEntry | null> {
    const scopeHash = this.scope;
    if (!scopeHash) throw new VoiceStorageError('auth_needed');
    const key = this.key(scopeHash, leaf(`thread-intent-${requestId}`));
    await this.restore();
    return this.serial(key, async () => {
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      // A new claim waits until the cancelled one is restored on disk.
      if (this.cancelled.has(key)) await this.restoreClaim(key);
      const previous = this.records.get(key);
      if (!previous || previous.removed || previous.kind !== 'thread_intent' || previous.intent.threadId !== threadId) throw new Error('Thread intent not found');
      const retry = record?.resumeRefused && previous.intent.protocol === 'composite_v2' && !!previous.refusalCode
        && (!record.automatic || (previous.refusalCode === 'thread_revision_conflict' && !previous.autoResubmitted));
      if (!retry && (previous.transportStarted || previous.refusalCode)) return null;
      const { closedDecision: _old, ...rest } = previous.intent;
      const intent = retry ? { ...rest, ...(record?.decision && { closedDecision: record.decision }) } as ThreadOutboxIntent : previous.intent;
      if (!validThreadIntent(intent)) throw new Error('Invalid thread intent');
      const saved = await this.commit({ ...previous, intent, transportStarted: true, refusalCode: undefined,
        ...(retry && record?.automatic && { autoResubmitted: true as const }) }) as ThreadIntentEntry;
      // No transport can have observed this claim yet. Restore its original scoped
      // manifest under the same lock if authorization changed during the write.
      const moved = !!record && previous.intent.protocol === 'composite_v2' && (scopeHash !== this.scope || !record.stillCurrent());
      if (moved || scopeHash !== this.scope) {
        await this.cancelClaim(key, saved, previous as ThreadIntentEntry);
        throw moved ? new Error('Thread destination changed before submission') : new VoiceStorageError('auth_needed');
      }
      return saved;
    });
  }
  /** The check after a claim failed before the socket. The claim is restored to an unsent reply. */
  async cancelThreadClaim(claim: ThreadIntentEntry) {
    const key = this.key(claim.scopeHash, claim.id);
    await this.serial(key, async () => {
      const stored = this.records.get(key);
      if (stored !== claim || !claim.transportStarted || claim.state || claim.dispatchId || claim.refusalCode) throw new Error('Thread claim conflict');
      await this.cancelClaim(key, claim, { ...claim, transportStarted: false });
    });
  }
  /** While a restore is pending no lookup, replay or transport may run for that request. */
  hasCancelledClaim(requestId: string) {
    return !!this.scope && this.cancelled.has(this.key(this.scope, leaf(`thread-intent-${requestId}`)));
  }
  private async cancelClaim(key: string, claimed: ThreadIntentEntry, restored: ThreadIntentEntry) {
    this.cancelled.set(key, { claimed, restored });
    this.publish();
    await this.restoreClaim(key).catch(() => undefined);
  }
  /** Runs under the intent's lock. Writes only over the exact claimed record. */
  private async restoreClaim(key: string) {
    const proof = this.cancelled.get(key);
    if (!proof) return;
    const stored = this.records.get(key);
    if (stored !== proof.claimed || proof.claimed.state || proof.claimed.dispatchId || proof.claimed.refusalCode) {
      this.cancelled.delete(key);
      this.publish();
      return;
    }
    this.restoring = true;
    try { await this.commit(proof.restored); }
    finally { this.restoring = false; }
    this.cancelled.delete(key);
    this.publish();
  }
  /** On a later successful write, a refresh or a reconnect of that account. */
  async retryCancelledClaims(scopeHash = this.scope) {
    if (!scopeHash) return;
    for (const [key, proof] of [...this.cancelled]) {
      if (proof.claimed.scopeHash !== scopeHash) continue;
      await this.serial(key, () => this.restoreClaim(key)).catch(() => undefined);
    }
  }
  /** A definitive refusal preserves the original. Only an unsent local attempt can release its claim. */
  recordThreadRefusal(requestId: string, threadId: string, refusalCode: ThreadRefusal): Promise<ThreadIntentEntry>;
  /** Writes nothing and returns null unless the record is still under way and is the copy `sameCopy` names. */
  recordThreadRefusal(requestId: string, threadId: string, refusalCode: ThreadRefusal, sameCopy: (entry: ThreadIntentEntry) => boolean): Promise<ThreadIntentEntry | null>;
  async recordThreadRefusal(requestId: string, threadId: string, refusalCode: ThreadRefusal, sameCopy?: (entry: ThreadIntentEntry) => boolean): Promise<ThreadIntentEntry | null> {
    const scopeHash = this.scope;
    if (!scopeHash) throw new VoiceStorageError('auth_needed');
    const key = this.key(scopeHash, leaf(`thread-intent-${requestId}`));
    await this.restore();
    return this.serial(key, async () => {
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      const previous = this.records.get(key);
      if (sameCopy && previous?.kind === 'thread_intent' && !previous.removed && previous.intent.threadId === threadId
          && (!previous.transportStarted || previous.refusalCode || previous.state || previous.dispatchId || !sameCopy(previous as ThreadIntentEntry))) return null;
      if (!previous || previous.removed || previous.kind !== 'thread_intent' || previous.intent.threadId !== threadId || (!validRefusal(previous.intent, refusalCode) && refusalCode !== 'local_destination_changed') || !previous.transportStarted || previous.state || previous.dispatchId || (previous.refusalCode && previous.refusalCode !== refusalCode)) throw new Error('Thread refusal conflict');
      if (previous.refusalCode === refusalCode) return previous;
      const saved = await this.commit(previous.intent.protocol === 'composite_v2' && refusalCode === 'local_destination_changed'
        ? { ...previous, transportStarted: false } : { ...previous, refusalCode }) as ThreadIntentEntry;
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      return saved;
    });
  }
  /** Retain a validated admission or read-only status without changing the Send intent. */
  async recordThreadDelivery(requestId: string, threadId: string, state: 'unknown' | ThreadDelivery, dispatchId: string | null, destinationThreadId?: string): Promise<ThreadIntentEntry> {
    const scopeHash = this.scope;
    if (!scopeHash) throw new VoiceStorageError('auth_needed');
    const key = this.key(scopeHash, leaf(`thread-intent-${requestId}`));
    await this.restore();
    return this.serial(key, async () => {
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      const previous = this.records.get(key);
      const film = !previous && this.videoOf(scopeHash, threadId, requestId);
      if (film && film.attempt?.state && (state === 'saved' || state === 'answered' || state === 'dropped') && dispatchId)
        return this.recordVideoDelivery(threadId, requestId, state, dispatchId);
      if (film && savedVideo(film) && state === 'unknown') return savedVideoTurn(film);
      if (!previous || previous.removed || previous.kind !== 'thread_intent' || previous.intent.threadId !== threadId) throw new Error('Thread intent not found');
      if (state === 'unknown') { if (dispatchId !== null) throw new Error('Thread dispatch conflict'); return previous; }
      if (!validDelivery(previous.intent, state)) throw new Error('Invalid thread status');
      if (!previous.transportStarted || previous.refusalCode) throw new Error('Thread dispatch not started');
      if (!dispatchId || (previous.dispatchId && previous.dispatchId !== dispatchId)) throw new Error('Thread dispatch conflict');
      if (state === 'saved' && (previous.state === 'answered' || previous.state === 'dropped')) return previous;
      const terminal = previous.state === 'dropped' || previous.state === 'answered' || previous.state === 'failed_after_delivery' || previous.state === 'not_delivered';
      // A status lookup can report a final before a slower admission reply arrives.
      if (terminal && state === 'admitted') return previous;
      if ((previous.state === 'answered' || previous.state === 'failed_after_delivery') && state === 'delivered') return previous;
      if ((terminal && previous.state !== state) || (previous.state === 'delivered' && state === 'not_delivered')) throw new Error('Thread status conflict');
      if (previous.state === 'delivered' && state === 'admitted') return previous;
      if (previous.state === state && previous.dispatchId === dispatchId) return previous;
      if (previous.destinationThreadId && previous.destinationThreadId !== destinationThreadId) throw new Error('Destination changed');
      const saved = await this.commit({ ...previous, state, dispatchId, ...(destinationThreadId && {destinationThreadId}) }) as ThreadIntentEntry;
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      return saved;
    });
  }
  /** An explicit retry must carry a matching read-only not-delivered result. */
  async prepareThreadRetry(originalRequestId: string, requestId: string, proof: { threadId: string; originalRequestId: string; readRequestId: string; state: string; dispatchId: string | null }): Promise<ThreadIntentEntry> {
    const scopeHash = this.scope;
    if (!scopeHash) throw new VoiceStorageError('auth_needed');
    if (!originalRequestId || !requestId || requestId === originalRequestId || proof.state !== 'not_delivered' || proof.originalRequestId !== originalRequestId || !proof.readRequestId || proof.readRequestId === originalRequestId || proof.readRequestId === requestId) throw new Error('Retry requires confirmed non-delivery');
    const originalId = leaf(`thread-intent-${originalRequestId}`);
    const successorId = leaf(`thread-intent-${requestId}`);
    const lock = this.key(scopeHash, 'thread-intent-admission');
    await this.restore();
    return this.serial(lock, async () => {
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      const original = this.records.get(this.key(scopeHash, originalId));
      if (!original || original.removed || original.kind !== 'thread_intent' || original.intent.threadId !== proof.threadId || original.intent.protocol === 'composite_v2' || original.state !== 'not_delivered' || !original.dispatchId || original.dispatchId !== proof.dispatchId) throw new Error('Retry request not found or not confirmed');
      const existing = [...this.records.values()].find((entry): entry is ThreadIntentEntry => entry.kind === 'thread_intent' && !entry.removed && entry.scopeHash === scopeHash && entry.intent.retryOf === originalRequestId);
      if (existing) return existing;
      if (this.records.has(this.key(scopeHash, successorId))) throw new Error('Thread intent conflict');
      const intent: ThreadOutboxIntent = { ...clone(original.intent), requestId, retryOf: originalRequestId };
      const saved = await this.commit({ kind: 'thread_intent', id: successorId, scopeHash, createdAt: this.io.now(), intent }) as ThreadIntentEntry;
      if (scopeHash !== this.scope) throw new VoiceStorageError('auth_needed');
      return saved;
    });
  }
  /** `still` is asked under the record's lock. A late answer to an earlier attempt removes nothing. */
  async remove(id: string, still?: (e: OutboxEntry) => boolean) {
    const key = this.scope && this.key(this.scope, id);
    const unsaved = key && this.unsaved.get(key);
    if (key && unsaved && unsaved.kind === 'text') {
      this.unsaved.delete(key);
      this.publish();
      // Discard and successful handoff both retire the original typed revision.
      const owner = unsaved.registration && registeredDraftKey(unsaved.registration);
      if (owner && unsaved.draftRevision && this.draftRevision(owner) === unsaved.draftRevision)
        await this.setDraft(owner, '');
      return;
    }
    const e = this.get(id);
    if (!e) return;
    // Keep the durable link until the old removal finishes. The serial write
    // waits for a delayed removal and retries a refused one before deleting it.
    const prior = this.predecessor(e);
    if (prior) await this.remove(prior.id);
    // Keep the outgoing record until its words have left the composer record on disk.
    const drop = this.drops.get(this.key(e.scopeHash, id));
    if (drop) await drop.catch(() => this.retryDrop(e.scopeHash));
    await this.serial(this.key(e.scopeHash, id), async () => {
      const current = this.records.get(this.key(e.scopeHash, id));
      // Stop can replace the acknowledged record under the same ID while we wait.
      if (!current || (prior && current !== e) || still && !still(current)) return;
      await this.cleanup(await this.commit({ ...current, removed: true }));
    });
  }
  private async retryDrop(scopeHash: string) {
    // Any later draft write of that account carries the reduced list. Write each one once more.
    for (const key of [...this.records.keys()].filter((k) => k.startsWith(scopeHash + '/') && /\/(thread-)?draft-/.test(k)))
      await this.queueDraftWrite(key, scopeHash);
  }
  private async cleanup(e: OutboxEntry) {
    await this.io.remove(this.directory(e));
    this.records.delete(this.key(e.scopeHash, e.id));
    this.publish();
  }
  async discardHeld(options: {keepDrafts?: boolean} = {}) {
    const selected = [...this.records.values()].filter((e) => !savedVideo(e) && !(options.keepDrafts && e.kind === 'draft') && e.scopeHash !== this.scope && e.kind !== 'thread_draft' && e.kind !== 'thread_intent' && e.kind !== 'thread_opening');
    for (const e of selected)
      await this.serial(this.key(e.scopeHash, e.id), async () =>
        this.cleanup(await this.commit({ ...e, removed: true })),
      );
  }
}
export const outboxStore = new OutboxStore();
