import type { PentacleStreamState } from 'pentacle-chat-core';

// Send now version: the stream service bumps it whenever a Send now budget is created or
// removed, so a mounted screen's selector sees a changed value and re-renders its queued rows.
export type SendNowStreamState = PentacleStreamState & { sendNowVersion?: number };

export function selectSendNowVersion(snapshot: PentacleStreamState): number {
  return (snapshot as SendNowStreamState).sendNowVersion ?? 0;
}
