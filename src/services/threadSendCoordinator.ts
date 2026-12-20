import type { OutboxStore, ThreadIntentEntry, ThreadOutboxIntent } from './outboxStore';
import { threadAppendFrame, threadStatusFrame } from './threadSendProtocol';

/** Normalized outputs must come from the reviewed shared decoder, not this module. */
export type ThreadAdmission = { threadId: string; requestId: string; state: 'unknown' | 'admitted' | 'delivered' | 'answered' | 'failed_after_delivery' | 'not_delivered'; dispatchId: string | null };
export type ThreadReadStatus = { threadId: string; originalRequestId: string; readRequestId: string; state: 'unknown' | 'admitted' | 'delivered' | 'answered' | 'failed_after_delivery' | 'not_delivered'; dispatchId: string | null };
type Transport = (frame: Record<string, unknown>, options: { requestId: string }) => Promise<unknown>;
type Dependencies = {
  outbox: OutboxStore;
  transport: Transport;
  isScopeAuthorized: (scopeHash: string) => boolean;
  isTargetCurrent: (intent: ThreadOutboxIntent) => boolean;
  newReadRequestId: () => string;
  decodeAdmission: (raw: unknown, intent: ThreadOutboxIntent, expectedDispatchId?: string) => ThreadAdmission;
  decodeStatus: (raw: unknown, threadId: string, originalRequestId: string, readRequestId: string, expectedDispatchId?: string) => ThreadReadStatus;
};

/** No socket binding is supplied here. Resume calls status only, never append. */
export class ThreadSendCoordinator {
  private readonly readIds = new Set<string>();
  constructor(private readonly deps: Dependencies) {}
  private scope(): string {
    const scope = this.deps.outbox.scopeHash();
    if (!scope || !this.deps.isScopeAuthorized(scope)) throw new Error('Thread authorization unavailable');
    return scope;
  }
  private checkScope(scope: string): void {
    if (this.deps.outbox.scopeHash() !== scope || !this.deps.isScopeAuthorized(scope)) throw new Error('Thread authorization changed');
  }
  private savedIntent(intent: ThreadOutboxIntent): ThreadIntentEntry {
    const entry = this.deps.outbox.snapshot().threadIntents.find((item) => item.intent.requestId === intent.requestId && item.intent.threadId === intent.threadId);
    if (!entry || entry.intent.input !== intent.input || entry.intent.expectedLead.stream_id !== intent.expectedLead.stream_id || entry.intent.expectedLead.generation !== intent.expectedLead.generation || entry.intent.retryOf !== intent.retryOf || entry.intent.draftRevision !== intent.draftRevision) throw new Error('Thread intent not found');
    return entry;
  }
  private checkTarget(intent: ThreadOutboxIntent): void {
    if (!this.deps.isTargetCurrent(intent)) throw new Error('Thread destination unavailable');
  }
  private checkActive(intent: ThreadOutboxIntent): void {
    if (this.deps.outbox.snapshot().threadIntents.some((entry) => entry.intent.threadId === intent.threadId && entry.intent.retryOf === intent.requestId)) throw new Error('Thread intent superseded');
  }
  async send(intent: ThreadOutboxIntent, onPrepared?: (entry: ThreadIntentEntry) => void) {
    const scope = this.scope();
    this.checkTarget(intent);
    const entry = await this.deps.outbox.prepareThreadIntent(intent);
    this.checkScope(scope);
    if (entry.intent.draftRevision) await this.deps.outbox.clearThreadDraftIfRevision(entry.intent.threadId, entry.intent.draftRevision);
    this.checkScope(scope);
    onPrepared?.(entry);
    this.checkTarget(entry.intent);
    return this.dispatch(entry, scope, undefined, onPrepared);
  }
  /** A persisted intent without a transport claim can only resume on explicit action. */
  async resumeUnstarted(intent: ThreadOutboxIntent, onClaimed?: (entry: ThreadIntentEntry) => void, beforeClaim?: () => Promise<boolean>) {
    const scope = this.scope();
    const entry = this.savedIntent(intent);
    if (entry.transportStarted || entry.refusalCode) throw new Error('Thread intent already attempted');
    this.checkActive(intent);
    this.checkTarget(intent);
    let proof: ThreadReadStatus | undefined;
    if (intent.retryOf) {
      const predecessor = this.deps.outbox.snapshot().threadIntents.find((item) => item.intent.threadId === intent.threadId && item.intent.requestId === intent.retryOf);
      if (!predecessor) throw new Error('Retry predecessor unavailable');
      proof = await this.status(predecessor.intent);
      this.checkScope(scope);
      this.checkTarget(intent);
      this.checkActive(intent);
      // Validate the actual frame before a draft is consumed or a one-shot claim is made.
      threadAppendFrame(intent, proof);
    }
    if (beforeClaim && !await beforeClaim()) throw new Error('Draft changed before send');
    this.checkScope(scope);
    this.checkTarget(intent);
    this.checkActive(intent);
    return this.dispatch(entry, scope, proof, onClaimed);
  }
  private async dispatch(entry: ThreadIntentEntry, scope: string, proof?: ThreadReadStatus, onClaimed?: (entry: ThreadIntentEntry) => void) {
    this.checkScope(scope);
    this.checkTarget(entry.intent);
    const frame = threadAppendFrame(entry.intent, proof);
    const claim = await this.deps.outbox.beginThreadDispatch(entry.intent.requestId, entry.intent.threadId);
    this.checkScope(scope);
    if (!claim) return { kind: 'existing' as const, entry };
    onClaimed?.(claim);
    try { this.checkTarget(claim.intent); }
    catch (error) {
      await this.deps.outbox.recordThreadRefusal(claim.intent.requestId, claim.intent.threadId, 'local_destination_changed');
      this.checkScope(scope);
      throw error;
    }
    let raw: unknown;
    try { raw = await this.deps.transport(frame, { requestId: claim.intent.requestId }); }
    catch (error) {
      this.checkScope(scope);
      if ((error as { code?: string; definitive?: boolean })?.definitive === true && (error as { code?: string }).code === 'thread_public_append_stale_lead') {
        await this.deps.outbox.recordThreadRefusal(claim.intent.requestId, claim.intent.threadId, 'thread_public_append_stale_lead');
        this.checkScope(scope);
      }
      throw error;
    }
    this.checkScope(scope);
    const expectedDispatchId = this.savedIntent(claim.intent).dispatchId;
    const admission = this.deps.decodeAdmission(raw, claim.intent, expectedDispatchId);
    if (admission.threadId !== claim.intent.threadId || admission.requestId !== claim.intent.requestId || (admission.state === 'unknown' ? admission.dispatchId !== null : !admission.dispatchId || !!expectedDispatchId && admission.dispatchId !== expectedDispatchId)) throw new Error('Invalid thread admission');
    if (admission.state === 'unknown') return { kind: 'pending' as const, entry: claim };
    const saved = await this.deps.outbox.recordThreadDelivery(claim.intent.requestId, claim.intent.threadId, admission.state, admission.dispatchId);
    this.checkScope(scope);
    return { kind: admission.state === 'not_delivered' ? 'not_delivered' as const : 'admitted' as const, entry: saved };
  }
  /** A fresh read correlation never resubmits the original input. */
  async status(intent: ThreadOutboxIntent): Promise<ThreadReadStatus> {
    const scope = this.scope();
    this.savedIntent(intent);
    const readRequestId = this.deps.newReadRequestId();
    if (!readRequestId || readRequestId === intent.requestId || this.readIds.has(readRequestId)) throw new Error('Thread status ID must be fresh');
    this.readIds.add(readRequestId);
    const raw = await this.deps.transport(threadStatusFrame(intent.threadId, intent.requestId, readRequestId), { requestId: readRequestId });
    this.checkScope(scope);
    const expectedDispatchId = this.savedIntent(intent).dispatchId;
    const status = this.deps.decodeStatus(raw, intent.threadId, intent.requestId, readRequestId, expectedDispatchId);
    if (status.threadId !== intent.threadId || status.originalRequestId !== intent.requestId || status.readRequestId !== readRequestId || (status.state === 'unknown' ? status.dispatchId !== null : !status.dispatchId || !!expectedDispatchId && status.dispatchId !== expectedDispatchId)) throw new Error('Invalid thread status');
    await this.deps.outbox.recordThreadDelivery(intent.requestId, intent.threadId, status.state, status.dispatchId);
    this.checkScope(scope);
    return status;
  }
  /** Only an explicit user retry after a validated not-delivered lookup creates a successor. */
  async retry(intent: ThreadOutboxIntent, requestId: string, proof: ThreadReadStatus, onClaimed?: (entry: ThreadIntentEntry) => void) {
    const scope = this.scope();
    this.savedIntent(intent);
    if (proof.state !== 'not_delivered' || proof.threadId !== intent.threadId || proof.originalRequestId !== intent.requestId) throw new Error('Retry requires confirmed non-delivery');
    this.checkTarget(intent);
    const successor = await this.deps.outbox.prepareThreadRetry(intent.requestId, requestId, proof);
    this.checkScope(scope);
    this.checkTarget(successor.intent);
    return this.dispatch(successor, scope, proof, onClaimed);
  }
}
