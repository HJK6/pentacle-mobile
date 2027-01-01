import { useCallback, useSyncExternalStore } from 'react';
import type { PentacleStreamState } from 'pentacle-chat-core';
import { getAssistantStreamId } from '../config/local';
import { usePentacleStreamSelectorWhen } from './pentacleStream';

// The protected assistant's thread. The id is protocol, not a display name: what the
// operator sees comes from selectAssistantIdentity. It must equal the daemon's
// composite stream id (features.assistantStreamId, default 'home:assistant').
export const ASSISTANT_STREAM_ID = getAssistantStreamId();
export const DEFAULT_ASSISTANT_NAME = 'Zephyr';

// Screen-reader wording while the name is unknown (no session yet), so labels stay complete sentences.
export const SPOKEN_ASSISTANT_FALLBACK = 'assistant';
export const spokenAssistantName = (name: string) => name || SPOKEN_ASSISTANT_FALLBACK;

export type AssistantIdentity = {
  streamId: string;
  // The operator's name for their assistant (Pentacle web: the protected assistant
  // session's displayName, default 'Zephyr'; until that session loads the one it had last, or empty). Never a hard-coded product name.
  name: string;
  // The assistant session's host; its machine sigil is drawn with sigilKind.
  hostId: string | null;
  sigilKind: 'djinni';
};

let lastIdentity: AssistantIdentity | undefined;

type Session = PentacleStreamState['sessions'][number];
const sessionName = (session: Session) => [session.display_name, session.title].map((value) => String(value || '').trim()).find(Boolean) || DEFAULT_ASSISTANT_NAME;
/** The name the service gives the front desk, and nothing while it is not there. */
export function givenAssistantName(state: Pick<PentacleStreamState, 'sessions'>): string {
  const session = state.sessions.find((item) => item.stream_id === ASSISTANT_STREAM_ID);
  return session ? sessionName(session) : '';
}
let keptName = '';
const keptNameListeners = new Set<() => void>();
/** The name of the saved copy (`savedThreads`), for as long as that copy may be shown. */
export function keepAssistantName(name: string) {
  if (name === keptName) return;
  keptName = name;
  keptNameListeners.forEach((listener) => listener());
}
const subscribeKeptName = (listener: () => void) => { keptNameListeners.add(listener); return () => { keptNameListeners.delete(listener); }; };

// Returns the previous object while the identity is unchanged, so memoized consumers that
// receive it as a prop (the home header) do not re-render on unrelated store changes.
export function selectAssistantIdentity(state: Pick<PentacleStreamState, 'sessions'>): AssistantIdentity {
  const session = state.sessions.find((item) => item.stream_id === ASSISTANT_STREAM_ID);
  // Before the daemon's snapshot lands there is no session. The name it had last stands until then. Without one
  // render none rather than the public default, which would flash on launch before the real name arrives.
  const name = session ? sessionName(session) : keptName;
  const next: AssistantIdentity = { streamId: ASSISTANT_STREAM_ID, name, hostId: session?.host || null, sigilKind: 'djinni' };
  if (lastIdentity && sameAssistantIdentity(lastIdentity, next)) return lastIdentity;
  lastIdentity = next;
  return next;
}

export function sameAssistantIdentity(a: AssistantIdentity, b: AssistantIdentity) {
  return a.streamId === b.streamId && a.name === b.name && a.hostId === b.hostId && a.sigilKind === b.sigilKind;
}

export function useAssistantIdentity(): AssistantIdentity {
  // The saved copy can be read after the first frame, without any change of the stream.
  const kept = useSyncExternalStore(subscribeKeptName, () => keptName);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return usePentacleStreamSelectorWhen(true, useCallback((state: PentacleStreamState) => selectAssistantIdentity(state), [kept]), sameAssistantIdentity);
}
