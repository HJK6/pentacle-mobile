import { uuid } from 'expo-modules-core';
import { closedRevision, createThreadReplayBackoff, decodeThreadShow, type ClosedDecision } from 'pentacle-chat-core';
import { outboxStore, type ThreadOutboxIntent } from './outboxStore';
import { createThreadSendBinding, readThreadLedger, voiceTransportSnapshot } from './pentacleStream';
import { threadShowRequest } from './threadLedger';
import { sameThreadIntent, threadTargetMatches, threadVoiceRequestId } from './threadSendProtocol';
import { voiceScopeHash, VoiceStorageError, type VoiceTakeManifest } from './voiceTakeStore';

export type ThreadVoiceDeliveryResult =
  | { state: 'landed'; destinationThreadId: string }
  | { state: 'checking' }
  | { state: 'failed'; code: string };

// The normal thread coordinator owns lookup and exact-ID replay. Its existing
// backoff survives the fresh authorization binding for each voice attempt.
const replayDue = createThreadReplayBackoff();
// A reopen, or no decision at all, is what Send picks from the thread it reads.
const automatic = (decision?: ClosedDecision) => !decision || decision.route === 'reopen';
const withDecision = (intent: ThreadOutboxIntent, decision?: ClosedDecision): ThreadOutboxIntent => {
  const { closedDecision: _old, ...rest } = intent;
  return { ...rest, ...(decision && { closedDecision: decision }) } as ThreadOutboxIntent;
};

export async function deliverThreadVoice(take: VoiceTakeManifest, text: string, guard: () => void, allowRefusedRetry = false): Promise<ThreadVoiceDeliveryResult> {
  const destination = take.threadDestination;
  if (!destination) throw new VoiceStorageError('thread_destination_unavailable');
  const { threadId, closedDecision } = destination;
  const transport = voiceTransportSnapshot();
  const scoped = () => {
    guard();
    const current = voiceTransportSnapshot();
    if (!current.ready || !current.credentialId || current.scopeGeneration !== transport.scopeGeneration
      || current.socketGeneration !== transport.socketGeneration
      || voiceScopeHash({ serverIdentity: current.serverIdentity, credentialId: current.credentialId }) !== take.scopeHash) {
      throw new VoiceStorageError('voice_suspended');
    }
  };
  scoped();
  let show: ReturnType<typeof decodeThreadShow> = null;
  // Only a valid ledger show without a registered Chat becomes the target; a failed read keeps none.
  const readShow = async () => {
    const raw = await readThreadLedger(threadShowRequest(threadId), `voice-thread-show-${uuid.v4()}`);
    scoped();
    const fresh = decodeThreadShow(raw, threadId);
    show = fresh && !fresh.chat ? fresh : null;
    return show;
  };
  const binding = await createThreadSendBinding(() => {
    try { scoped(); } catch { return null; }
    return show ? { show, scopeGeneration: transport.scopeGeneration, socketGeneration: transport.socketGeneration } : null;
  }, threadId, undefined, readShow);
  scoped();
  // An older recording may carry a new or existing choice. It is kept exactly.
  const chosen = automatic(closedDecision) ? undefined : closedDecision;
  const requestId = threadVoiceRequestId(take.recordingId);
  const saved = () => binding.snapshot()?.threadIntents.find(entry =>
    entry.intent.threadId === threadId && entry.intent.requestId === requestId);
  const previous = saved();
  // The saved record's decision is authoritative for this recording when both are automatic.
  const recorded = previous && automatic(previous.intent.closedDecision) && !chosen ? previous.intent.closedDecision : chosen;
  let intent = withDecision({
    protocol: 'composite_v2', threadId, requestId, input: text, voice: { duration_s: take.capturedAudioMs / 1000 },
  }, recorded);
  if (previous && !sameThreadIntent(previous.intent, intent)) throw new VoiceStorageError('thread_destination_unavailable');
  // A previously committed receipt already proves the exact record. Only an
  // unsettled write needs fresh contextual authorization to submit or query.
  if (previous?.state) {
    replayDue(intent.requestId, false);
    return { state: 'landed', destinationThreadId: previous.destinationThreadId ?? threadId };
  }
  const current = await readShow();
  if (!current) throw new VoiceStorageError('thread_destination_unavailable');
  if (previous?.refusalCode && !allowRefusedRetry) return { state: 'failed', code: previous.refusalCode };
  // A new or refused send takes its automatic decision from this read; an unsent saved one keeps its own.
  if (!previous || previous.refusalCode) {
    const revision = closedRevision(current, threadId);
    intent = withDecision(intent, chosen ?? (revision ? { route: 'reopen', expected_revision: revision } : undefined));
  }
  if (!previous?.state && (!previous?.transportStarted || previous.refusalCode)
    && !threadTargetMatches(intent, current, true)) throw new VoiceStorageError('thread_destination_unavailable');
  try {
    if (!previous) await binding.coordinator.send(intent);
    else if (previous.refusalCode) await binding.coordinator.resumeUnstarted(previous.intent, undefined, async () => { scoped(); return true; }, intent.closedDecision);
    else if (!previous.transportStarted) await binding.coordinator.resumeUnstarted(intent);
    else if (!previous.state) await binding.coordinator.recover(intent, replayDue);
  } catch (error) {
    scoped();
    const entry = saved();
    if (entry?.refusalCode) return { state: 'failed', code: entry.refusalCode };
    if (!entry?.transportStarted) throw error;
  }
  scoped();
  const entry = saved();
  if (entry?.state) {
    replayDue(intent.requestId, false);
    return { state: 'landed', destinationThreadId: entry.destinationThreadId ?? threadId };
  }
  if (entry?.refusalCode) return { state: 'failed', code: entry.refusalCode };
  return { state: 'checking' };
}

/** X removes only the local, unconfirmed record. A saved thread input is durable. */
export async function discardThreadVoice(take: VoiceTakeManifest): Promise<void> {
  const transport = voiceTransportSnapshot();
  if (!transport.credentialId || voiceScopeHash({ serverIdentity: transport.serverIdentity, credentialId: transport.credentialId }) !== take.scopeHash
    || outboxStore.scopeHash() !== take.scopeHash) return;
  const id = threadVoiceRequestId(take.recordingId);
  const entry = outboxStore.snapshot().threadIntents.find(item => item.intent.requestId === id && item.intent.threadId === take.threadDestination?.threadId);
  if (entry && !entry.state) await outboxStore.remove(entry.id);
  replayDue(id, false);
}
