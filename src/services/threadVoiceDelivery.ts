import { uuid } from 'expo-modules-core';
import { createThreadReplayBackoff, decodeThreadShow } from 'pentacle-chat-core';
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
  const binding = await createThreadSendBinding(() => {
    try { scoped(); } catch { return null; }
    return show ? { show, scopeGeneration: transport.scopeGeneration, socketGeneration: transport.socketGeneration } : null;
  }, threadId);
  scoped();
  const intent: ThreadOutboxIntent = {
    protocol: 'composite_v2', threadId, requestId: threadVoiceRequestId(take.recordingId), input: text,
    voice: { duration_s: take.capturedAudioMs / 1000 }, ...(closedDecision ? { closedDecision } : {}),
  };
  const saved = () => binding.snapshot()?.threadIntents.find(entry =>
    entry.intent.threadId === threadId && entry.intent.requestId === intent.requestId);
  const previous = saved();
  if (previous && !sameThreadIntent(previous.intent, intent)) throw new VoiceStorageError('thread_destination_unavailable');
  // A previously committed receipt already proves the exact record. Only an
  // unsettled write needs fresh contextual authorization to submit or query.
  if (previous?.state) {
    replayDue(intent.requestId, false);
    return { state: 'landed', destinationThreadId: previous.destinationThreadId ?? threadId };
  }
  const raw = await readThreadLedger(threadShowRequest(threadId), `voice-thread-show-${uuid.v4()}`);
  scoped();
  show = decodeThreadShow(raw, threadId);
  if (!show || show.chat) throw new VoiceStorageError('thread_destination_unavailable');
  if (previous?.refusalCode && !allowRefusedRetry) return { state: 'failed', code: previous.refusalCode };
  if (!previous?.state && (!previous?.transportStarted || previous.refusalCode)
    && !threadTargetMatches(intent, show, true)) throw new VoiceStorageError('thread_destination_unavailable');
  try {
    if (!previous) await binding.coordinator.send(intent);
    else if (previous.refusalCode) await binding.coordinator.resumeUnstarted(intent, undefined, async () => { scoped(); return true; }, closedDecision);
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
