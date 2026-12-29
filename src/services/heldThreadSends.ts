import { useSyncExternalStore } from 'react';
import { uuid } from 'expo-modules-core';
import { newestReadPause } from './chatRuns';
import { outboxStore, type ThreadOutboxIntent } from './outboxStore';
import { createThreadSendBinding, readThreadLedger, subscribeVoiceTransport, voiceTransportSnapshot } from './pentacleStream';
import { RECONNECT_REPLAY_MAX_AGE_MS } from './reconnectReplay';
import { decodeThreadShow, threadReadAccessDenied, threadShowRequest, type ThreadShow } from './threadLedger';
import { threadTargetMatches } from './threadSendProtocol';

/**
 * Words sent into a thread while its connection or its record is away. Their row stands in the outbox at once. This
 * takes them to the service by itself, in the order of the taps and under their own request, after a new read of the
 * thread. What the thread no longer takes stays on its row for Retry.
 */
type Held = { intent: ThreadOutboxIntent; scopeHash: string; at: number; saved: Promise<unknown> };
let held: readonly Held[] = [];
let failures = 0;
let running = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const NONE: readonly { requestId: string }[] = [];
let shown = NONE;

let generation = -1;
let unwatch: (() => void) | undefined;
function change(next: readonly Held[]) {
  held = next;
  // Each new connection sends at once.
  if (held.length) unwatch ??= subscribeVoiceTransport(() => {
    const now = voiceTransportSnapshot();
    if (!now.ready || now.socketGeneration === generation) return;
    generation = now.socketGeneration;
    failures = 0;
    void send();
  });
  else { unwatch?.(); unwatch = undefined; }
  shown = held.map(({ intent }) => ({ requestId: intent.requestId }));
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** The requests that are still on their way to the service. */
export const useHeldThreadSends = () => useSyncExternalStore(subscribe, () => shown, () => NONE);
export const holdsThreadSend = (threadId: string) => held.some(({ intent }) => intent.threadId === threadId);

/** Resolves when the words are saved. A refused save leaves them on their failed row. */
export function holdThreadSend(intent: ThreadOutboxIntent): Promise<void> {
  const scopeHash = outboxStore.scopeHash();
  if (!scopeHash) return Promise.reject(new Error('Thread authorization unavailable'));
  const saved = (async () => {
    await outboxStore.prepareThreadIntent(intent);
    if (intent.draftRevision) await outboxStore.clearThreadDraftIfRevision(intent.threadId, intent.draftRevision);
  })();
  const item: Held = { intent, scopeHash, at: Date.now(), saved };
  change([...held, item]);
  return saved.then(() => { void send(); }, error => { drop(item); throw error; });
}
const drop = (item: Held) => change(held.filter(other => other !== item));

/** Whether the item is done, sent or left for Retry. */
async function deliver({ intent }: Held): Promise<boolean> {
  const at = voiceTransportSnapshot();
  const read = async (id: string) => {
    const show = decodeThreadShow(await readThreadLedger(threadShowRequest(id), uuid.v4()), id);
    return show && { show, socketGeneration: at.socketGeneration, scopeGeneration: at.scopeGeneration };
  };
  let target: { show: ThreadShow; socketGeneration: number; scopeGeneration: number } | null = await read(intent.threadId);
  if (!target) return false;
  // The service answered, and this thread does not take the message as it was written.
  if (!threadTargetMatches(intent, target.show, true)) return true;
  const binding = await createThreadSendBinding(() => target, intent.threadId, undefined, async id => (target = await read(id))?.show ?? null);
  await binding.coordinator.resumeUnstarted(intent);
  return true;
}
const attempted = ({ intent }: Held) => {
  const entry = outboxStore.snapshot().threadIntents.find(item => item.intent.requestId === intent.requestId);
  return !entry || entry.transportStarted || !!entry.refusalCode;
};

async function send() {
  if (running) return;
  running = true;
  if (timer) clearTimeout(timer);
  timer = undefined;
  try {
    while (held.length && voiceTransportSnapshot().ready) {
      const item = held[0];
      if (!await item.saved.then(() => true, () => false)) { drop(item); continue; }
      if (item.scopeHash !== outboxStore.scopeHash() || Date.now() - item.at > RECONNECT_REPLAY_MAX_AGE_MS) { drop(item); continue; }
      const done = await deliver(item).catch(error => threadReadAccessDenied(error) || attempted(item));
      if (done) { failures = 0; drop(item); continue; }
      timer = setTimeout(() => { timer = undefined; void send(); }, newestReadPause(++failures));
      break;
    }
  } finally { running = false; }
}
