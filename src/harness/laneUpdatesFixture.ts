import type { WorkLane, WorkLaneFeedKind, WorkLaneFeedRow, WorkLaneGoal, WorkLaneMember, WorkLanesInventory, WorkLaneShow, WorkLaneUpdatesReply, WorkLaneUpdatesRequest } from 'pentacle-chat-core';

/*
 * Synthetic lanes in the feed contract's shapes, laid out like the design originals for the lanes and goals screens: two
 * working lanes, a lane with an open question, quiet and parked lanes, goals in every state, and a feed across three days.
 * Names and sentences are invented; ids follow the contract (goal ids are `g_` and 24 hex digits).
 */
export const gid = (n: number) => `g_${n.toString(16).padStart(24, '0')}`;
type ItemSpec = { t: string; st: 'working' | 'moving' | 'blocked' | 'waiting' | 'queued' | 'done'; line?: string; ck?: [number, number]; est?: [number, number, number];
  worked?: number; started?: number; doneAgo?: number; next?: string; blocked?: string; wait?: { untilDays: number; reason: string } };
type GoalSpec = { n: number; t: string; cls: 'w' | 'm' | 'b' | 'x' | 'q' | 'd'; age: number; summary: string; when?: string; parked?: string; etaHours?: number; items: ItemSpec[] };

const PENTACLE: GoalSpec[] = [
  { n: 1, t: 'Keep work owned through handoffs', cls: 'w', age: 0.05, etaHours: 4,
    summary: 'The assistant can tell when nobody owns a release. What’s left is making sure that finishing one task can’t close another.',
    when: 'Every open task keeps an owner, and a report closes only the work it covers.',
    items: [
      { t: 'Reports close only the work they cover', st: 'working', line: 'The fix passed its own tests. A second full run is being checked.', ck: [13, 19], est: [2, 3, 5], worked: 2.6, started: 120, next: 'Run the two-task test again after a handoff, then turn the checks from watch to enforce.' },
      { t: 'One agent, two tasks, one finished', st: 'working', line: 'Testing that the unfinished task stays open.', ck: [5, 21], est: [1, 2, 3], worked: 0.7, started: 100 },
      { t: 'Turn the checks from watch to enforce', st: 'queued', line: 'Starts when both tests pass.', est: [1, 1, 1] },
      { t: 'Release items keep an owner through a handoff', st: 'done', worked: 2.8, doneAgo: 26, started: 110 },
      { t: 'The queue is built from specs and promises', st: 'done', worked: 3.3, doneAgo: 27 },
      { t: 'Fleet exceptions reach the right owner', st: 'done', worked: 5.9, doneAgo: 120 },
      { t: 'Each reminder gets its own follow-up', st: 'done', worked: 0.7, doneAgo: 121 },
      { t: 'The first wave of upgrades is planned', st: 'done', worked: 0.2, doneAgo: 122 },
    ] },
  { n: 2, t: 'Separate waiting from blocked work', cls: 'w', age: 0.15, etaHours: 70,
    summary: 'A project waiting for a date used to look stuck. Web and phone now show when the wait ends. Older projects still need moving over.',
    when: 'Only work that needs someone appears blocked. Scheduled waits come back for review on their own.',
    items: [
      { t: 'Waiting is a real status with a review date', st: 'working', line: 'All three checks passed. Coverage checks resume after quiet hours.', ck: [5, 21], est: [4, 6, 9], worked: 6.0, started: 72, next: 'Move the older waiting projects over, then confirm follow-up happens on the right day.' },
      { t: 'Move older waiting projects over', st: 'queued', line: 'Starts when the new status ships.', est: [2, 3, 5] },
      { t: 'Scheduled waits show and return for review', st: 'done', worked: 3.8, doneAgo: 26 },
      { t: 'Waits show their end date on the phone', st: 'done', worked: 1.1, doneAgo: 27 },
      { t: 'The pilot reads Waiting until Jan 8', st: 'done', worked: 0.4, doneAgo: 28 },
    ] },
  { n: 3, t: 'Releases run from one sealed package', cls: 'm', age: 24, etaHours: 110,
    summary: 'Two parts are live. Two more are built and wait for the first sealed release to prove them.',
    when: 'A release is built once, sealed, and run from that package on every host.',
    items: [
      { t: 'Checked package for the shared release runner', st: 'moving', line: 'Merged and live. Waits for the first sealed package.', ck: [6, 8], est: [1, 2, 3], worked: 2.0, started: 190, next: 'Prepare the first sealed package and run the first-use check.' },
      { t: 'Time every schema step on a copy before sealing', st: 'moving', line: 'Merged and live. Waits for the first sealed package.', ck: [16, 19], est: [1, 1, 2], worked: 0.1, started: 185 },
      { t: 'Merges refuse changes during an open release', st: 'queued', line: 'Ready to build.', est: [3, 5, 8] },
      { t: 'Certification guard for the second host', st: 'queued', line: 'Design accepted. Follows the merge change.', est: [3, 4, 6] },
      { t: 'Restart recovery in the shared release path', st: 'done', worked: 0.4, doneAgo: 50 },
      { t: 'Pilot gate and release tooling', st: 'done', worked: 0.2, doneAgo: 75 },
    ] },
  { n: 4, t: 'Review designs from your phone', cls: 'b', age: 48,
    summary: 'The Dashboards tab is on the phone. Opening a review as its own screens needs the web release that is due tomorrow.',
    when: 'You can open, read and answer a design review on your phone.',
    items: [
      { t: 'Dashboards tab home on the phone', st: 'blocked', line: 'Built and reviewed. Waits for the web release.', blocked: 'The new web release. The phone can’t open a review until it is live.', ck: [15, 18], est: [1, 1, 2], worked: 3.0, started: 96, next: 'Ship the review screens with the answer bar once the web release is live.' },
      { t: 'Reviews open as sets, with sections on a phone', st: 'queued', line: 'Plan reviewed. Needs a build lead.', est: [3, 4, 6] },
      { t: 'Answer a design review inside Design', st: 'queued', line: 'Plan reviewed. Built after the Dashboards tab.', est: [3, 4, 6] },
      { t: 'The design library keeps itself pruned', st: 'queued', line: 'Plan reviewed. Built after the loading work.', est: [1, 2, 3] },
      { t: 'Design boards and reviews load fast', st: 'done', worked: 2.8, doneAgo: 75 },
    ] },
  { n: 5, t: 'Confirm the pilot holds for a month', cls: 'x', age: 5,
    summary: 'The pilot is live. The last step compares a month of wake counts, so nothing happens here until Jan 8.',
    when: 'A thirty-day comparison shows the pilot wakes agents no more often than before.',
    items: [
      { t: 'Thirty-day wake comparison', st: 'waiting', line: 'Waiting until Jan 8.', ck: [1, 5], est: [1, 1, 1], worked: 0.3, wait: { untilDays: 21, reason: 'The comparison needs thirty days of data.' } },
      { t: 'Review window recorded', st: 'done', worked: 0.3, doneAgo: 26 },
      { t: 'Pilot on all three hosts', st: 'done', worked: 2.4, doneAgo: 50 },
    ] },
  { n: 6, t: 'Cut the cost of each review', cls: 'q', age: 0,
    summary: 'The plan passed review. Work starts once the handoff checks are enforcing and a performance baseline exists.',
    items: [
      { t: 'Measure a review baseline', st: 'queued', line: 'Plan reviewed.', est: [8, 12, 18] },
      { t: 'Trim the review brief', st: 'queued', line: 'Plan reviewed.' },
      { t: 'Plan the cheaper review', st: 'done', worked: 1.2, doneAgo: 140 },
    ] },
  { n: 7, t: 'Reusable pipeline dashboard', cls: 'q', age: 0, parked: '2026-12-11', summary: 'Set aside until the pipeline settles.', items: [] },
  { n: 8, t: 'New web replaces the old web', cls: 'd', age: 300, summary: 'The new web is live.', items: [{ t: 'New web is the default', st: 'done', worked: 4.4, doneAgo: 300 }] },
];
const BIDS: GoalSpec[] = [
  { n: 11, t: 'Shortlist the bids worth a proposal', cls: 'w', age: 0.2, etaHours: 5,
    summary: 'Three bids are being checked against the eligibility rules.', when: 'Every open bid is either shortlisted with a reason or dropped.',
    items: [{ t: 'Check eligibility for three bids', st: 'working', line: 'Two of three are checked.', ck: [2, 3], est: [3, 5, 7], worked: 1.5, started: 30 },
      { t: 'Collect this week’s bids', st: 'done', worked: 1.0, doneAgo: 26 }] },
  { n: 12, t: 'Send the five-proposal batch', cls: 'm', age: 20, etaHours: 75,
    summary: 'Drafts are being written for the shortlisted bids.',
    items: [{ t: 'Draft the first two proposals', st: 'moving', line: 'One draft is written.', ck: [1, 4], est: [8, 14, 20], worked: 2.2, started: 40 },
      { t: 'Price the batch', st: 'queued', line: 'Starts after the drafts.' }] },
  { n: 13, t: 'Keep the bid tracker current', cls: 'q', age: 0, summary: 'Starts after the batch.', items: [{ t: 'Weekly tracker pass', st: 'queued', est: [4, 6, 8] }] },
  { n: 14, t: 'Register on the bid portal', cls: 'd', age: 200, summary: 'Registered.', items: [{ t: 'Portal registration', st: 'done', worked: 0.8, doneAgo: 200 }] },
];
const QUIET: Array<[string, string, number, boolean]> = [
  ['Hosts and accounts', 'server', 24, false], ['Registration portal', 'shield', 26, false], ['Mobile builds', 'phone', 30, false], ['Personal', 'home', 48, false],
  ['Animation', 'film', 72, true], ['Inactivity', 'shield', 96, false], ['Customer desk', 'headset', 120, false], ['Business acquisition', 'briefcase', 144, true],
  ['Prototypes', 'cube', 150, false], ['3D printing', 'cube', 216, true], ['Release notes', 'phone', 200, false], ['Automations wind-down', 'wrench', 288, true],
];
const PARKED: Array<[string, string]> = [['Dispatch tools', '2026-11-30'], ['Market intelligence', '2026-11-30']];
/** Feed rows oldest first: lane, goal number (0 = none, -1 = a goal that no longer exists), kind, text, hours ago, seen. */
const FEED: Array<[string, number, WorkLaneFeedKind, string, number, boolean]> = [
  ['wl-pentacle', 6, 'milestone', 'The cheaper review plan passed its review', 75, true],
  ['wl-pentacle', 4, 'item_done', 'Design boards and reviews load fast', 74, true],
  ['wl-pentacle', 4, 'item_blocked', 'Review designs from your phone is blocked on the web release', 52, true],
  ['wl-pentacle', 2, 'item_done', 'Scheduled waits went live on the web', 25, true],
  ['wl-pentacle', 0, 'major_decision', 'You set aside the web lanes follow-ups', 24.2, true],
  ['wl-pentacle', 5, 'item_done', 'The pilot is live on all three hosts', 23.6, true],
  ['wl-pentacle', 3, 'item_done', 'Restart recovery works in the shared release path', 23.4, true],
  ['wl-bids', 14, 'item_done', 'The portal registration is complete', 22, true],
  ['wl-pentacle', 6, 'item_done', 'Reviews favor simple designs', 6, true],
  ['wl-pentacle', 1, 'item_done', 'The queue is built from specs and promises', 5.6, true],
  ['wl-pentacle', 2, 'item_done', 'Waits show when they end, on web and phone', 3.1, false],
  ['wl-pentacle', -1, 'major_decision', 'The assistant parked Reusable pipeline dashboard. It had no items.', 2.5, false],
  ['wl-pentacle', 8, 'major_decision', 'The assistant closed New web replaces the old web. Three leftovers moved to Stabilize Pentacle.', 2.5, false],
  ['wl-bids', 11, 'item_done', 'This week’s bids are collected', 2.4, false],
  ['wl-pentacle', 5, 'item_waiting', 'The pilot is waiting on data until Jan 8', 0.83, false],
  ['wl-pentacle', 1, 'item_done', 'Release items keep an owner through a handoff', 0, false],
];

export function laneUpdatesFixture(now = Date.now(), { question = true } = {}) {
  const ago = (hours: number) => new Date(now - hours * 3600000).toISOString();
  // A calendar date as the daemon writes it: the local day, not the UTC one.
  const day = (hours: number) => { const d = new Date(now - hours * 3600000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  let spec = 0;
  const member = (goal: GoalSpec, item: ItemSpec): WorkLaneMember => {
    const id = `spec_fixture__item_${++spec}`, working = item.st === 'working', open = item.st !== 'done';
    const status = item.st === 'done' ? 'completed' : item.st === 'blocked' || item.st === 'waiting' ? 'blocked' : item.st === 'queued' ? 'ready_for_dev' : 'in_progress';
    return {
      spec_id: id, goal_id: gid(goal.n), title: item.t, status, terminal: open ? null : 'completed',
      ac_checked: item.ck?.[0] ?? (open ? 0 : 5), ac_total: item.ck?.[1] ?? 5,
      estimate: item.est ? { p25: item.est[0], median: item.est[1], p75: item.est[2] } : null,
      seats: working ? [{ stream_id: 'hosta:fixture-lead', role: 'lead', host: 'hosta', visibility: 'hidden', activity: 'working', last_activity: ago(0) }] : [],
      seats_total: working ? 1 : 0, open_questions: { count: 0, first_question_id: null },
      status_line: item.line ?? null, next_line: item.next ?? null, blocked_line: item.blocked ?? null, summary_line: null,
      worked: item.worked != null ? { elapsed_h: item.worked * 2, censored: false, active_h: item.worked, seats: 1, qa_rounds: 0, as_of: ago(0) } : null,
      // The daemon sends transitions as calendar dates.
      transitions: [...(item.started != null ? [{ status: 'in_progress', at: day(item.started) }] : []), ...(item.doneAgo != null ? [{ status: 'completed', at: day(item.doneAgo) }] : [])],
      lead_seat: working || item.st === 'moving' ? { stream_id: 'hosta:fixture-lead', host: 'hosta', provider: null, activity: working ? 'working' : 'idle', eta_at: goal.etaHours != null ? new Date(now + goal.etaHours * 3600000).toISOString() : null, active_step: null } : null,
      ...(item.wait ? { expected_wait: { state: 'waiting' as const, until: new Date(now + item.wait.untilDays * 86400000).toISOString(), reason: item.wait.reason, by: 'the operator', registered_at: ago(5) } } : {}),
      progress_at: item.doneAgo != null ? ago(item.doneAgo) : ago(goal.age),
    };
  };
  const goalOf = (goal: GoalSpec, members: WorkLaneMember[], i: number): WorkLaneGoal & Record<string, unknown> => {
    const of = (st: ItemSpec['st'][]) => goal.items.filter(item => st.includes(item.st)).length, open = goal.items.filter(item => item.st !== 'done');
    const left = open.every(item => item.est) && open.length ? open.reduce((sum, item) => sum + item.est![1], 0) : open.length ? null : 0;
    return {
      goal_id: gid(goal.n), title: goal.t, rank: i + 1, pos: i, state: goal.cls === 'd' ? 'done' : goal.cls === 'q' ? 'not_started' : 'in_progress',
      done: of(['done']), total: goal.items.length, moving: of(['working', 'moving']), blocked: of(['blocked', 'waiting']), waiting: of(['waiting']),
      working: goal.cls === 'w', left_h: left, eta_at: goal.etaHours != null ? new Date(now + goal.etaHours * 3600000).toISOString() : null,
      progress_at: goal.age ? ago(goal.age) : null, summary_line: goal.summary, done_when: goal.when ?? null,
      ...(goal.cls === 'x' ? { wait: { items: 1, next_check: members.find(m => m.expected_wait)!.expected_wait!.until } } : {}),
      ...(goal.parked ? { parked_at: goal.parked } : {}),
    };
  };
  const lane = (id: string, title: string, icon: string, specs: GoalSpec[], over: Partial<WorkLane> = {}) => {
    const members = specs.flatMap(goal => goal.items.map(item => member(goal, item)));
    const goals = specs.map((goal, i) => goalOf(goal, members.filter(m => m.goal_id === gid(goal.n)), i));
    const letters = specs.map(goal => goal.cls === 'x' ? 'b' : goal.cls).join(''), view = specs.map(goal => goal.cls).join('');
    const open = members.filter(m => m.status !== 'completed'), estimated = open.filter(m => m.estimate);
    const value: WorkLane = {
      lane_id: id, title, summary: title, icon: icon as WorkLane['icon'], state: 'active', state_reason: 'members_working', blocker: null, owner_kind: 'operator',
      version: 1, updated_at: ago(0), first_admitted_at: ago(900), done_at: null, activity: 'working', lead: null,
      visible_chat: { stream_id: 'hosta:fixture-chat', generation: null, kind: 'session', available: 'open' }, last_update: null,
      members: members.slice(0, 8), members_total: members.length, goals, goals_total: goals.length, goal_classes: `${view}-`, goal_road: view, goal_waiting: [...view].filter(l => l === 'x').length,
      goal_counts: [[...letters].filter(l => 'wm'.includes(l)).length, [...view].filter(l => l === 'b').length, [...letters].filter(l => l === 'q').length, [...letters].filter(l => l === 'd').length],
      items_total: members.length, items_open: open.length, items_completed: members.length - open.length, items_dropped: 0,
      open_estimate_h: estimated.length ? { p25: estimated.reduce((s, m) => s + m.estimate!.p25, 0), median: estimated.reduce((s, m) => s + m.estimate!.median, 0), p75: estimated.reduce((s, m) => s + m.estimate!.p75, 0) } : null,
      estimate_complete: estimated.length === open.length, progress_at: ago(Math.min(999, ...specs.map(goal => goal.age || 999))), state_at: ago(200),
      ...over,
    };
    return { lane: value, members };
  };
  const pentacle = lane('wl-pentacle', 'Pentacle', 'pentacle', PENTACLE), bids = lane('wl-bids', 'Public bids', 'columns', BIDS);
  if (question) {
    const asked = pentacle.members.find(m => m.title === 'Merges refuse changes during an open release')!;
    asked.open_questions = { count: 1, first_question_id: 'fixture-question' };
    pentacle.lane.members = [...pentacle.members.slice(0, 8), asked];
  }
  const quiet = QUIET.map(([title, icon, hours, paused], i) => lane(`wl-quiet-${i + 1}`, title, icon, [], {
    state: paused ? 'paused' : 'active', activity: 'idle', state_reason: paused ? 'operator' : 'idle', progress_at: ago(hours), state_at: ago(hours),
    goals: [], goals_total: 0, goal_classes: '-', goal_road: '', goal_counts: [0, 0, 0, 0], open_estimate_h: null })).map(x => x.lane);
  const parked = PARKED.map(([title, at], i) => lane(`wl-parked-${i + 1}`, title, 'truck', [], {
    state: 'paused', activity: 'idle', parked: { at, reason: 'Set aside for now.' }, goals: [], goals_total: 0, goal_classes: '-', goal_road: '', goal_counts: [0, 0, 0, 0], open_estimate_h: null })).map(x => x.lane);
  const lanes = [pentacle.lane, bids.lane, ...quiet, ...parked];
  const goalTitles = new Map([...PENTACLE, ...BIDS].map(goal => [gid(goal.n), goal.t]));
  const rows: WorkLaneFeedRow[] = FEED.map(([laneId, goal, kind, text, hours, seen], i) => ({
    seq: i + 1, update_id: `fixture-update-${i + 1}`, lane_id: laneId, lane_title: lanes.find(l => l.lane_id === laneId)!.title,
    goal_id: goal > 0 ? gid(goal) : goal < 0 ? gid(7) : null, goal_title: goal > 0 ? goalTitles.get(gid(goal))! : null,
    spec_id: null, kind, text, ts: ago(hours), until: kind === 'item_waiting' ? day(-21 * 24) : null, seen_mark: seen ? 1 : null,
  })).reverse();
  const shows: Record<string, WorkLaneShow> = Object.fromEntries([pentacle, bids].map(({ lane: value, members }) => {
    const goals = (value.goals ?? []).map(goal => ({ ...goal, latest_update: rows.find(row => row.goal_id === goal.goal_id) ?? null }));
    return [value.lane_id, { lane_id: value.lane_id, projection: { ...value, goals }, members, updates: [], spec_changes: [], events: [] } as WorkLaneShow];
  }));
  for (const value of [...quiet, ...parked]) shows[value.lane_id] = { lane_id: value.lane_id, projection: value, members: [], updates: [], spec_changes: [], events: [] } as WorkLaneShow;
  const inventory = { lanes, counts: { open: lanes.length, active: 2 + quiet.filter(l => l.state === 'active').length, blocked: 0, paused: quiet.filter(l => l.state === 'paused').length + parked.length },
    truncated: false, generated_at: ago(0) } as WorkLanesInventory;
  return { inventory, shows, rows };
}

/**
 * The daemon's feed over a fixed set of rows: newest first, paged with `before`, one mark counter for both seen forms, and the
 * inventory's feed fields recomputed from the rows. Used by the screenshot harness and the component tests.
 */
export function laneFeedDaemon(initial: WorkLaneFeedRow[], inventory: WorkLanesInventory) {
  let rows = initial.map(row => ({ ...row })), counter = Math.max(1, ...rows.map(row => row.seen_mark ?? 0));
  const inScope = (laneId: string | undefined) => rows.filter(row => !laneId || row.lane_id === laneId);
  return {
    rows: () => rows,
    push(row: Omit<WorkLaneFeedRow, 'seq' | 'seen_mark'>) { rows = [{ ...row, seq: (rows[0]?.seq ?? 0) + 1, seen_mark: null }, ...rows]; },
    async read(request: Extract<WorkLaneUpdatesRequest, { type: 'work_lanes.updates' }>): Promise<WorkLaneUpdatesReply> {
      const scoped = inScope(request.lane_id);
      const matching = scoped.filter(row => (!request.goal_id || row.goal_id === request.goal_id) && (!request.kinds || request.kinds.includes(row.kind)) && (!request.before || row.seq < request.before));
      const page = matching.slice(0, request.limit ?? 30);
      return { type: 'work_lanes.updates.ok', rows: page.map(row => ({ ...row })), head: scoped[0]?.seq ?? 0,
        new_total: scoped.filter(row => row.seen_mark === null).length, next: matching.length > page.length ? page.at(-1)!.seq : null };
    },
    async mark(request: Extract<WorkLaneUpdatesRequest, { type: 'work_lanes.updates.seen' }>): Promise<WorkLaneUpdatesReply> {
      const mark = ++counter;
      const chosen = (row: WorkLaneFeedRow) => request.update_ids ? request.update_ids.includes(row.update_id) : (request.scope === 'all' || request.scope === row.lane_id) && row.seq <= request.through!;
      let marked = 0;
      rows = rows.map(row => row.seen_mark === null && chosen(row) ? (marked++, { ...row, seen_mark: mark }) : row);
      return { type: 'work_lanes.updates.seen.ok', mark, marked };
    },
    /** The inventory frame with its feed fields as the daemon would send them now. */
    inventory(): WorkLanesInventory & { type: 'work_lanes.inventory' } {
      const frame = JSON.parse(JSON.stringify(inventory)) as WorkLanesInventory;
      frame.latest_update = rows[0] ?? null; frame.updates_new = rows.filter(row => row.seen_mark === null).length;
      for (const lane of frame.lanes) {
        lane.latest_update = rows.find(row => row.lane_id === lane.lane_id) ?? null;
        lane.updates_new = rows.filter(row => row.lane_id === lane.lane_id && row.seen_mark === null).length;
      }
      return { type: 'work_lanes.inventory', ...frame };
    },
  };
}
