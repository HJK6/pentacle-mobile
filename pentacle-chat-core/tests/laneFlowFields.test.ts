import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  normalizeWorkLanesInventory,
  parseWorkLaneShow,
} from "../src/services/workLanes";
const fixture = JSON.parse(
  readFileSync(
    new URL("./fixtures/work-lanes-inventory.json", import.meta.url),
    "utf8",
  ),
);
const base = fixture.progress_v2[0].frame.lanes[0];
const full = {
  spec_id: "spec_sample__flow",
  title: "Sample flow",
  status: "in_progress",
  worked: {
    elapsed_h: null,
    censored: true,
    active_h: 0.3,
    seats: 2,
    qa_rounds: 1,
    as_of: "2026-01-02T00:00:00Z",
  },
  criteria: [
    { title: "Restore the original position", disposition: "open" },
    { title: "Keep `source` visible", disposition: "done" },
  ],
  transitions: [
    { status: "backlog", at: "2026-01-01" },
    { status: "in_progress", at: "2026-01-02" },
  ],
  lead_seat: {
    stream_id: "hosta:lead",
    host: "hosta",
    provider: null,
    activity: "working",
    eta_at: null,
    active_step: "Review the screen",
  },
  status_line: null,
  next_line: "Check the screen.",
};
test("optional cut-A wire fields survive the real inventory and show normalizers", () => {
  const inventory = normalizeWorkLanesInventory({
    lanes: [{ ...base, icon: "phone", members: [full] }],
  })!;
  assert.equal(inventory.lanes[0].icon, "phone");
  assert.deepEqual(inventory.lanes[0].members![0], full);
  const show = parseWorkLaneShow({
    type: "work_lanes.show.ok",
    lane: { lane_id: base.lane_id },
    projection: base,
    members: [full],
    updates: [],
    events: [],
  })!;
  assert.deepEqual(show.members[0], full);
});
test("absent stays absent, explicit null stays null, malformed optional fields do not invalidate legacy membership", () => {
  const member = (extra: object) =>
    normalizeWorkLanesInventory({
      lanes: [{ ...base, members: [{ spec_id: "s", ...extra }] }],
    })!.lanes[0].members![0];
  assert.deepEqual(member({}), { spec_id: "s" });
  assert.deepEqual(
    member({
      worked: null,
      lead_seat: null,
      status_line: null,
      next_line: null,
    }),
    {
      spec_id: "s",
      worked: null,
      lead_seat: null,
      status_line: null,
      next_line: null,
    },
  );
  assert.deepEqual(
    member({
      worked: { ...full.worked, active_h: -1 },
      criteria: [{ title: "bad", disposition: "invented" }],
      transitions: [{ status: 1 }],
      lead_seat: {},
      status_line: 8,
      next_line: false,
    }),
    { spec_id: "s" },
  );
});
test("seats without a count stay unknown, and check results and waivers survive or stay absent", () => {
  const member = (extra: object) =>
    normalizeWorkLanesInventory({
      lanes: [{ ...base, members: [{ spec_id: "s", ...extra }] }],
    })!.lanes[0].members![0];
  assert.equal(member({ seats: [], seats_total: 0 }).seats_total, 0);
  assert.equal(member({ seats: [] }).seats_total, undefined);
  const checks = { passed: 2, waived: 1, tracked: 0, parked: 0, open: 0 };
  assert.deepEqual(member({ checks }).checks, checks);
  for (const bad of [null, [], { ...checks, open: -1 }, { passed: 2 }]) assert.deepEqual(member({ checks: bad }), { spec_id: "s" });
  assert.equal(member({ criteria: [], acceptance_error: "repeated" }).acceptance_error, "repeated");
  for (const bad of [null, 1, ""]) assert.deepEqual(member({ acceptance_error: bad }), { spec_id: "s" });
  const recent = [{ at: "2026-01-02T00:00:00Z", spec_id: "s", kind: "checks", count: 0, waived: 1 }];
  assert.deepEqual(member({ recent }).recent, recent);
});
