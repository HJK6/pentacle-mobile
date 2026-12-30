import { uuid } from 'expo-modules-core';
import { useSyncExternalStore } from 'react';
import { draftLeaving } from './composerDrafts';
import { readThreadLedger, voiceTransportSnapshot } from './pentacleStream';
import { decodeThreadShow, threadShowRequest, type ThreadShow } from './threadLedger';
import { threadListCache } from './threadListCache';
import { threadChatDraftKey } from './threadSendProtocol';
import { voiceDelivery } from './voiceDelivery';
import { voiceRecorder } from './voiceRecordingEngine';

/**
 * A finished thread has no view until the assistant opens it again. What was not sent stays saved where it is and is
 * back in the box then. A thread that was combined with another one is not meant here.
 */
export const threadFinished = (show: Pick<ThreadShow, 'state' | 'merged_into'> | null | undefined) => show?.state === 'finished' && show.merged_into === null;

const NAME_WAIT_MS = 1500;
const asking = new Set<string>();
/** A name or link of a finished thread does nothing. One that the list shows open opens at once, and so does one that gets no answer. */
export function openUnlessFinished(id: string, open: () => void) {
  const { live, saved } = threadListCache.snapshot(), row = (live ?? saved)?.rows.find(item => item.thread_id === id);
  if (!voiceTransportSnapshot().ready || row && !threadFinished(row as ThreadShow)) { open(); return; }
  if (asking.has(id)) return;
  asking.add(id);
  const answered = (finished: boolean) => {
    if (!asking.delete(id)) return;
    clearTimeout(timer);
    if (!finished) open();
  };
  const timer = setTimeout(() => answered(false), NAME_WAIT_MS);
  void readThreadLedger(threadShowRequest(id), `thread-${uuid.v4()}`)
    .then(value => answered(threadFinished(decodeThreadShow(value, id))), () => answered(false));
}

const WORKING = ['starting', 'recording', 'stopping', 'queued', 'uploading', 'transcribing', 'checking', 'server_owned'];
const working = (id: string) => !!draftLeaving(threadChatDraftKey(id))
  || [voiceRecorder.snapshot(), ...voiceDelivery.snapshot().takes].some(voice => voice?.threadId === id && WORKING.includes(voice.status));
const subscribe = (listener: () => void) => { const stops = [voiceRecorder.subscribe(listener), voiceDelivery.subscribe(listener)]; return () => stops.forEach(stop => stop()); };
/** A recording for this thread is running, or on its way. Its end is awaited before the view closes. */
export const useThreadWork = (id: string | undefined) => useSyncExternalStore(subscribe, () => !!id && working(id), () => false);
