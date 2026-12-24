import { parseWorkLaneShow, type WorkLaneShow, type WorkLaneShowOptions } from "pentacle-chat-core";
let shows: Record<string, WorkLaneShow> = {};
export function seedScreenshotWorkLaneShows(
  value: Record<string, WorkLaneShow> = {},
) {
  shows = value;
}
/** Screenshot counterpart for the daemon; the actual wire normalizer still runs. */
export async function readScreenshotWorkLaneShow(
  laneId: string,
  options: WorkLaneShowOptions = {},
): Promise<WorkLaneShow> {
  const stored = shows[laneId];
  if (!stored) throw new Error("No screenshot lane details");
  // The service answers slices only when a first unfiltered page asks for them.
  const { slices, ...show } = stored;
  const sliced = slices && options.with_slices && !options.members_after && !options.goal_id ? {
    slices: slices.slices.map(slice => ({ lane_id: laneId, ...slice })), slice_links: Object.fromEntries(slices.links),
  } : {};
  const all = options.goal_id ? show.members.filter(m => m.goal_id === options.goal_id) : show.members;
  const remaining = options.members_after ? all.filter(m => m.spec_id > options.members_after!) : all;
  const members = remaining.slice(0, options.members_limit ?? 32);
  const page = show.detail_revision ? {
    ...show, members, projection: show.projection ? { ...show.projection, members } : null,
    members_total: all.length,
    members_next: remaining.length > members.length ? members[members.length - 1].spec_id : null,
  } : show;
  const result = parseWorkLaneShow({
    type: "work_lanes.show.ok",
    lane: { lane_id: laneId },
    ...page,
    ...sliced,
  });
  if (!result) throw new Error("Invalid screenshot lane details");
  return result;
}
