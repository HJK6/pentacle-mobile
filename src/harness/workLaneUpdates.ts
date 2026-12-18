import type { WorkLaneFeedRow, WorkLanesInventory, WorkLaneUpdatesReply, WorkLaneUpdatesRequest } from 'pentacle-chat-core';
import { harnessUpdateWorkLanes } from '../services/pentacleStream';
import { laneFeedDaemon } from './laneUpdatesFixture';

/* Screenshot counterpart for the daemon's update feed: the fixture daemon answers, and a seen request pushes a fresh inventory. */
let daemon: ReturnType<typeof laneFeedDaemon> | null = null;
export function seedScreenshotLaneUpdates(feed?: { rows: WorkLaneFeedRow[]; inventory: WorkLanesInventory }) {
  daemon = feed ? laneFeedDaemon(feed.rows, feed.inventory) : null;
}
export async function readScreenshotLaneUpdates(request: Extract<WorkLaneUpdatesRequest, { type: 'work_lanes.updates' }>): Promise<WorkLaneUpdatesReply> {
  if (!daemon) throw new Error('No screenshot lane updates');
  return daemon.read(request);
}
export async function markScreenshotLaneUpdates(request: Extract<WorkLaneUpdatesRequest, { type: 'work_lanes.updates.seen' }>): Promise<WorkLaneUpdatesReply> {
  if (!daemon) throw new Error('No screenshot lane updates');
  const reply = await daemon.mark(request);
  harnessUpdateWorkLanes(daemon.inventory());
  return reply;
}
