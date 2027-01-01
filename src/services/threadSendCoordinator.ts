import { takeSendTurn } from './sendOrder';
import type { OutboxStore, ThreadIntentEntry, ThreadOutboxIntent } from './outboxStore';
import { closedRevision, createThreadReplayBackoff, decodeThreadRecord, threadRecordLookup, decodeThreadPending, threadPendingLookup, type ThreadRecordResult } from 'pentacle-chat-core';
import type { ThreadShow } from './threadLedger';
import { isRecordRefusal, sameThreadIntent, threadAppendFrame, threadRecordIdentity, threadStatusFrame, threadTargetMatches, videoPair } from './threadSendProtocol';

/** Normalized outputs must come from the reviewed shared decoder, not this module. */
export type ThreadAdmission = { threadId: string; requestId: string; state: 'unknown' | 'admitted' | 'delivered' | 'answered' | 'failed_after_delivery' | 'not_delivered'; dispatchId: string | null };
export type ThreadReadStatus = { threadId: string; originalRequestId: string; readRequestId: string; state: ThreadAdmission['state'] | ThreadRecordResult['state']; dispatchId: string | null };
type Transport = (frame: Record<string, unknown>, options: { requestId: string }) => Promise<unknown>;
type Dependencies = {
  outbox: OutboxStore;
  draftKey?: string;
  transport: Transport;
  isScopeAuthorized: (scopeHash: string) => boolean;
  isTargetCurrent: (intent: ThreadOutboxIntent) => boolean;
  newReadRequestId: () => string;
  canReadRecords?: (threadId: string) => boolean;
  /** Reads the thread again and makes it the target that isTargetCurrent checks. */
  rereadShow?: (threadId: string) => Promise<ThreadShow | null>;
  decodeAdmission: (raw: unknown, intent: ThreadOutboxIntent, expectedDispatchId?: string) => ThreadAdmission;
  decodeStatus: (raw: unknown, threadId: string, originalRequestId: string, readRequestId: string, expectedDispatchId?: string) => ThreadReadStatus;
};

type Transmitted = { kind: 'admitted' | 'pending' | 'not_delivered'; entry: ThreadIntentEntry };
const pagesPerRefresh = 4;
const sameDecision = (a?: ThreadOutboxIntent['closedDecision'], b?: ThreadOutboxIntent['closedDecision']) =>
  a?.route === b?.route && a?.expected_revision === b?.expected_revision && a?.destination_id === b?.destination_id;
export type PendingRecord = NonNullable<ReturnType<typeof decodeThreadPending>>['pending'][number];

/** A recovered write must match the original authenticated binding and durable intent. */
export class ThreadSendCoordinator {
  private readonly readIds = new Set<string>();
  private readonly replayDue = createThreadReplayBackoff();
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
    if (!entry || !sameThreadIntent(entry.intent, intent)) throw new Error('Thread intent not found');
    return entry;
  }
  private checkTarget(intent: ThreadOutboxIntent): void {
    if (!this.deps.isTargetCurrent(intent)) throw new Error('Thread destination unavailable');
  }
  private checkActive(intent: ThreadOutboxIntent): void {
    if (this.deps.outbox.snapshot().threadIntents.some((entry) => entry.intent.threadId === intent.threadId && entry.intent.retryOf === intent.requestId)) throw new Error('Thread intent superseded');
  }
  async send(intent: ThreadOutboxIntent, onPrepared?: (entry: ThreadIntentEntry) => void, onPersisted?: () => void,
             validate?: () => Promise<boolean>) {
    const scope = this.scope();
    this.checkTarget(intent);
    // Save independently. Only the transport claim waits for preceding taps.
    const turn = takeSendTurn(`thread:${scope}:${intent.threadId}`);
    try {
      const entry = onPersisted || this.deps.draftKey
        ? await this.deps.outbox.prepareThreadIntent(intent, onPersisted, this.deps.draftKey)
        : await this.deps.outbox.prepareThreadIntent(intent);
      this.checkScope(scope);
      if (entry.intent.draftRevision) await this.deps.outbox.clearThreadDraftIfRevision(this.deps.draftKey ?? entry.intent.threadId, entry.intent.draftRevision);
      this.checkScope(scope);
      if (validate && !await validate()) throw new Error('Thread destination unavailable');
      this.checkScope(scope);
      // V2 exposes Retry only after a local failure, never during the initial claim.
      if (intent.protocol !== 'composite_v2') onPrepared?.(entry);
      if (turn.before) await turn.before;
      return await this.dispatch(entry, scope, undefined, claim => {
        turn.over();
        onPrepared?.(claim);
      });
    } finally { turn.over(); }
  }
  /** A persisted intent without a transport claim can only resume on explicit action. */
  async resumeUnstarted(intent: ThreadOutboxIntent, onClaimed?: (entry: ThreadIntentEntry) => void, beforeClaim?: () => Promise<boolean>,
                        decision?: ThreadOutboxIntent['closedDecision']) {
    const scope = this.scope();
    let entry = this.savedIntent(intent);
    if (beforeClaim && entry.refusalCode && intent.protocol === 'composite_v2') {
      intent = {...intent, closedDecision: decision};
      entry = {...entry, intent};
    }
    if ((entry.transportStarted || entry.refusalCode) && !(intent.protocol === 'composite_v2' && entry.refusalCode && beforeClaim)) throw new Error('Thread intent already attempted');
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
    return this.dispatch(entry, scope, proof, onClaimed, !!entry.refusalCode);
  }
  private async dispatch(entry: ThreadIntentEntry, scope: string, proof?: ThreadReadStatus, onClaimed?: (entry: ThreadIntentEntry) => void, resumeRefused = false) {
    this.checkScope(scope);
    this.checkTarget(entry.intent);
    const frame = threadAppendFrame(entry.intent, proof);
    const claim = entry.intent.protocol === 'composite_v2'
      ? await this.deps.outbox.beginThreadDispatch(entry.intent.requestId, entry.intent.threadId, {
          resumeRefused, decision: entry.intent.closedDecision,
          stillCurrent: () => this.deps.isScopeAuthorized(scope) && this.deps.isTargetCurrent(entry.intent),
        })
      : await this.deps.outbox.beginThreadDispatch(entry.intent.requestId, entry.intent.threadId);
    if (!claim) { this.checkScope(scope); return { kind: 'existing' as const, entry }; }
    // Nothing reached the socket. Either failed check restores the claim to an unsent reply.
    const cancel = async (error: unknown): Promise<never> => {
      await this.deps.outbox.cancelThreadClaim(claim);
      throw error;
    };
    try { this.checkScope(scope); } catch (error) { return cancel(error); }
    onClaimed?.(claim);
    try { this.checkTarget(claim.intent); } catch (error) { return cancel(error); }
    return this.transmit(claim, frame, scope);
  }
  private async transmit(claim: ThreadIntentEntry, frame: ReturnType<typeof threadAppendFrame>, scope: string, replay = false): Promise<Transmitted> {
    if (this.deps.outbox.hasCancelledClaim(claim.intent.requestId)) throw new Error('Thread claim restore pending');
    let raw: unknown;
    try { raw = await this.deps.transport(frame, { requestId: claim.intent.requestId }); }
    catch (error) {
      this.checkScope(scope);
      const failure = error as { code?: string; definitive?: boolean };
      const code = failure?.code;
      // A refusal of a replay says nothing about the original attempt. Keep looking up its ID.
      if (!replay && failure?.definitive === true && (code === 'thread_public_append_stale_lead' || isRecordRefusal(code))) {
        // It counts only for the copy under way now. A late one of an earlier copy writes and sends nothing.
        const sent = 'closed_decision' in frame ? frame.closed_decision : undefined;
        const refused = await this.deps.outbox.recordThreadRefusal(claim.intent.requestId, claim.intent.threadId, code,
          (entry) => sameDecision(entry.intent.closedDecision, sent));
        this.checkScope(scope);
        const again = refused && code === 'thread_revision_conflict' ? await this.resubmit(refused, scope) : undefined;
        if (again) return again;
      }
      throw error;
    }
    this.checkScope(scope);
    const expectedDispatchId = this.savedIntent(claim.intent).dispatchId;
    if (frame.type === 'thread_ledger.thread.append.v2') {
      const receipt = decodeThreadRecord(raw, frame, expectedDispatchId);
      if (!receipt || receipt.state === 'unknown') throw new Error('Invalid thread receipt');
      const saved = await this.deps.outbox.recordThreadDelivery(frame.request_id, frame.thread_id, receipt.state, receipt.dispatch_id, receipt.destination_thread_id);
      this.checkScope(scope);
      return { kind: 'admitted' as const, entry: saved };
    }
    const admission = this.deps.decodeAdmission(raw, claim.intent, expectedDispatchId);
    if (admission.threadId !== claim.intent.threadId || admission.requestId !== claim.intent.requestId || (admission.state === 'unknown' ? admission.dispatchId !== null : !admission.dispatchId || !!expectedDispatchId && admission.dispatchId !== expectedDispatchId)) throw new Error('Invalid thread admission');
    if (admission.state === 'unknown') return { kind: 'pending' as const, entry: claim };
    const saved = await this.deps.outbox.recordThreadDelivery(claim.intent.requestId, claim.intent.threadId, admission.state, admission.dispatchId);
    this.checkScope(scope);
    return { kind: admission.state === 'not_delivered' ? 'not_delivered' as const : 'admitted' as const, entry: saved };
  }
  /**
   * The service saved nothing when a reopen lost a revision race. Send the same request once more with a
   * decision from a fresh read, or as a plain message if the thread is open now. Never reads or consumes a draft.
   */
  private async resubmit(refused: ThreadIntentEntry, scope: string): Promise<Transmitted | undefined> {
    const { threadId, requestId, closedDecision } = refused.intent;
    if (!this.deps.rereadShow || refused.autoResubmitted || closedDecision?.route !== 'reopen') return undefined;
    const show = await this.deps.rereadShow(threadId).catch(() => null);
    this.checkScope(scope);
    // Only the reread decides. A failed read or a registered Chat leaves the refusal with Resume and the resubmit unspent.
    if (!show || show.chat) return undefined;
    const revision = closedRevision(show, threadId);
    const decision = revision ? { route: 'reopen' as const, expected_revision: revision } : undefined;
    const { closedDecision: _old, ...rest } = refused.intent;
    const next = { ...rest, ...(decision && { closedDecision: decision }) } as ThreadOutboxIntent;
    if (!threadTargetMatches(next, show, true) || !this.deps.isTargetCurrent(next)) return undefined;
    const claim = await this.deps.outbox.beginThreadDispatch(requestId, threadId, {
      resumeRefused: true, automatic: true, decision,
      stillCurrent: () => this.deps.isScopeAuthorized(scope) && this.deps.isTargetCurrent(next),
    }).catch(() => null);
    if (!claim) return undefined;
    try { this.checkScope(scope); this.checkTarget(claim.intent); }
    catch (error) { await this.deps.outbox.cancelThreadClaim(claim); throw error; }
    return this.transmit(claim, threadAppendFrame(claim.intent), scope);
  }
  async recover(intent: ThreadOutboxIntent, replayDue = this.replayDue) {
    const scope = this.scope();
    const status = await this.status(intent);
    this.checkScope(scope);
    if (intent.protocol === 'composite_v2' && replayDue(intent.requestId, status.state === 'unknown')) {
      const current = this.savedIntent(intent);
      if (!current.state && !current.refusalCode && current.transportStarted) {
        if (this.deps.isTargetCurrent(current.intent)) await this.transmit(current, threadAppendFrame(current.intent), scope, true);
        else return await this.giveBack(current, scope) ?? status;
      }
    }
    return status;
  }
  /**
   * The service saves a reopen only at its revision, and a thread's revision never goes back. Only a lookup after
   * a fresh read that shows another revision proves the copy unsaved: its own arrival moves the revision. It then
   * comes back with Resume under its ID. Nothing is sent and its one repeat stays as it was. The thread's own
   * revision decides, not the offer: a withheld offer at the same revision proves nothing.
   */
  private async giveBack(current: ThreadIntentEntry, scope: string): Promise<ThreadReadStatus | undefined> {
    const { threadId, requestId, closedDecision } = current.intent;
    if (!this.deps.rereadShow || closedDecision?.route !== 'reopen') return undefined;
    const show = await this.deps.rereadShow(threadId);
    this.checkScope(scope);
    const revision = show?.revision;
    if (!show || show.chat || typeof revision !== 'string' || !revision || revision === closedDecision.expected_revision) return undefined;
    const again = await this.status(current.intent);
    this.checkScope(scope);
    if (again.state !== 'unknown') return again;
    // Only over the unchanged record that both lookups saw, checked under its lock.
    await this.deps.outbox.recordThreadRefusal(requestId, threadId, 'thread_revision_conflict', (entry) => entry === current);
    this.checkScope(scope);
    return again;
  }
  /** A fresh read correlation never resubmits the original input. */
  async status(intent: ThreadOutboxIntent): Promise<ThreadReadStatus> {
    const scope = this.scope();
    if (this.deps.outbox.hasCancelledClaim(intent.requestId)) throw new Error('Thread claim restore pending');
    const entry = this.savedIntent(intent);
    const record = intent.protocol === 'composite_v2';
    if (record && (!entry.transportStarted || entry.refusalCode || !this.deps.canReadRecords?.(intent.threadId))) throw new Error('Record lookup unavailable');
    const readRequestId = this.deps.newReadRequestId();
    if (!readRequestId || readRequestId === intent.requestId || this.readIds.has(readRequestId)) throw new Error('Thread status ID must be fresh');
    this.readIds.add(readRequestId);
    const frame = record ? threadRecordLookup(threadRecordIdentity(intent), readRequestId)
      : threadStatusFrame(intent.threadId, intent.requestId, readRequestId);
    const raw = await this.deps.transport(frame, { requestId: readRequestId });
    this.checkScope(scope);
    const expectedDispatchId = this.savedIntent(intent).dispatchId;
    if (frame.type === 'thread_ledger.thread.append.status.v2') {
      const result = decodeThreadRecord(raw, frame, expectedDispatchId, intent.closedDecision);
      if (!result || !this.deps.canReadRecords?.(intent.threadId)) throw new Error('Invalid record lookup');
      const saved = await this.deps.outbox.recordThreadDelivery(intent.requestId, intent.threadId, result.state,
        result.state === 'unknown' ? null : result.dispatch_id, result.state === 'unknown' ? undefined : result.destination_thread_id);
      this.checkScope(scope);
      return { threadId: intent.threadId, originalRequestId: intent.requestId, readRequestId,
        state: saved.state ?? 'unknown', dispatchId: saved.dispatchId ?? null };
    }
    const status = this.deps.decodeStatus(raw, intent.threadId, intent.requestId, readRequestId, expectedDispatchId);
    if (status.threadId !== intent.threadId || status.originalRequestId !== intent.requestId || status.readRequestId !== readRequestId || (status.state === 'unknown' ? status.dispatchId !== null : !status.dispatchId || !!expectedDispatchId && status.dispatchId !== expectedDispatchId)) throw new Error('Invalid thread status');
    await this.deps.outbox.recordThreadDelivery(intent.requestId, intent.threadId, status.state, status.dispatchId);
    this.checkScope(scope);
    return status;
  }
  // Continue long scans on the next refresh. Never treat a partial page set as proof of resolution.
  private scan?: { threadId: string; cursor?: number; items: Map<string, PendingRecord> };
  async pending(threadId: string) {
    const scope = this.scope();
    const scan = this.scan ?? { threadId, cursor: undefined, items: new Map<string, PendingRecord>() };
    this.scan = undefined;
    const check = () => {
      this.checkScope(scope);
      if (threadId !== scan.threadId || !this.deps.canReadRecords?.(threadId)) throw new Error('Pending read unavailable');
    };
    for (let pageNumber = 0; pageNumber < pagesPerRefresh; pageNumber++) {
      check();
      const read = threadPendingLookup(threadId, this.deps.newReadRequestId(), scan.cursor);
      const raw = await this.deps.transport(read, { requestId: read.request_id });
      check();
      const page = decodeThreadPending(raw, read);
      if (!page) throw new Error('Invalid pending response');
      for (const item of page.pending) {
        if (scan.items.has(item.request_id)) throw new Error('Repeated pending request');
        scan.items.set(item.request_id, item);
      }
      if (page.next_key === null) break;
      scan.cursor = page.next_key;
      if (pageNumber + 1 === pagesPerRefresh) this.scan = scan;
    }
    const local = new Map(this.deps.outbox.snapshot().threadIntents.map((item) => [item.intent.requestId, item]));
    const videos = new Set(this.deps.outbox.unsettledVideos(threadId).map((video) => videoPair(video).request));
    for (const item of scan.items.values()) {
      if (videos.has(item.request_id)) {
        check();
        await this.deps.outbox.recordThreadDelivery(item.request_id, threadId, 'saved', item.dispatch_id);
        continue;
      }
      const entry = local.get(item.request_id);
      if (entry?.intent.protocol !== 'composite_v2' || entry.intent.closedDecision || entry.intent.threadId !== threadId
          || !entry.transportStarted || entry.refusalCode || entry.state) continue;
      check();
      await this.deps.outbox.recordThreadDelivery(item.request_id, threadId, 'saved', item.dispatch_id);
    }
    check();
    return { items: [...scan.items.values()], complete: !this.scan };
  }
  /** Only an explicit user retry after a validated not-delivered lookup creates a successor. */
  async retry(intent: ThreadOutboxIntent, requestId: string, proof: ThreadReadStatus, onClaimed?: (entry: ThreadIntentEntry) => void) {
    const scope = this.scope();
    this.savedIntent(intent);
    if (intent.protocol === 'composite_v2' || proof.state !== 'not_delivered' || proof.threadId !== intent.threadId || proof.originalRequestId !== intent.requestId) throw new Error('Retry requires confirmed non-delivery');
    this.checkTarget(intent);
    const successor = await this.deps.outbox.prepareThreadRetry(intent.requestId, requestId, proof);
    this.checkScope(scope);
    this.checkTarget(successor.intent);
    return this.dispatch(successor, scope, proof, onClaimed);
  }
}
