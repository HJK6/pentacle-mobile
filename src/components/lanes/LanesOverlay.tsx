import React from 'react';
import type { WorkLanesInventory } from 'pentacle-chat-core';
import type { LaneCardViewModel, LaneUpdateEntry } from '../../services/workLanes';
import type { ReadWorkLaneShow } from './useWorkLaneShow';
import ReadableLanes, { type LaneTarget } from './ReadableLanes';
import type { ReadLaneUpdates, MarkLaneUpdates } from "./useLaneUpdates";

export default function LanesOverlay(props: {
  lanes: LaneCardViewModel[];
  inventory: WorkLanesInventory | null | undefined;
  assistantName: string;
  connected: boolean;
  updates: LaneUpdateEntry[];
  top: number;
  bottom: number;
  onChat(model: LaneCardViewModel): void;
  onClose?(): void;
  readShow?: ReadWorkLaneShow;
  listVariant?: 'current' | 'bars' | 'compact';
  active?: boolean;
  feedSupported?: boolean;
  feedConnection?: number | null;
  readUpdates?: ReadLaneUpdates;
  markUpdates?: MarkLaneUpdates;
  target?: LaneTarget;
}) {
  return <ReadableLanes {...props} />;
}
