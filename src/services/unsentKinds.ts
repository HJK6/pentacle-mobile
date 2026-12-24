import { isVoiceOwnedSend } from './reconnectReplay';
import { hasAnyStagedAttachments } from './composerAttachments';
import { outboxStore } from './outboxStore';
import { getPentacleStreamState } from './pentacleStream';
import { voiceRecorder } from './voiceRecordingEngine';
import { voiceTakeStore } from './voiceTakeStore';

const WAITING_OR_FAILED = ['queued', 'dispatched', 'indeterminate', 'failed'];

/** The kinds of unsent work on this phone. A store that is not loaded counts as holding its kinds. */
function unsentKinds(): string[] {
  const outbox = outboxStore.unsent(), takes = voiceTakeStore.snapshot();
  const rows = Object.values(getPentacleStreamState().optimisticSends ?? {});
  return [
    (outbox.messages || rows.some((row) => WAITING_OR_FAILED.includes(row.status) && !isVoiceOwnedSend(row))) && 'messages',
    (!takes.ready || voiceRecorder.isActive() || takes.takes.length > 0 || takes.heldCount > 0 || takes.recoveryFailures.length > 0) && 'recordings',
    (outbox.drafts || hasAnyStagedAttachments()) && 'drafts',
  ].filter((kind): kind is string => !!kind);
}

export function signOutWarning(): string {
  const kinds = unsentKinds(), last = kinds.pop();
  const lost = !last ? 'Anything typed and not sent on this phone will be deleted.'
    : `Everything on this phone that was not sent will be deleted, including ${kinds.length ? `${kinds.join(', ')} and ` : ''}${last}.`;
  return `${lost} This cannot be undone.`;
}
