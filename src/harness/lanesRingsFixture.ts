import type { WorkLane, WorkProject } from 'pentacle-chat-core';
import { lanesRoadmapFixture } from './lanesRoadmapFixture';

type Row = { id: string; title: string; cls: 'working' | 'moving' | 'idle' | 'paused'; project?: string; hours?: number };

/**
 * Two projects on the inner ring and two on a crowded outer circle, with busy lanes outside: the map on which opening one
 * inner project and then the other once moved the outer ring. Synthetic names; each lane is a quiet roadmap lane retitled.
 */
export function lanesRingsFixture(now = Date.now()) {
  const fixture = lanesRoadmapFixture('map_a0_p40', now);
  const at = (hours: number) => new Date(now - hours * 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const words = ['Garden', 'Trading desk', 'Phone build', 'Web release', 'Memory', 'Design library', 'Contracts', 'Customer records', 'Music', 'Print farm'];
  const rows: Row[] = [
    { id: 'a0', title: 'Atlas web', cls: 'working', project: 'pa' }, { id: 'a1', title: 'Atlas phone', cls: 'idle', project: 'pa' }, { id: 'a2', title: 'Atlas desk', cls: 'idle', project: 'pa' },
    { id: 'b0', title: 'Beacon relay', cls: 'working', project: 'pb' }, { id: 'b1', title: 'Beacon docs', cls: 'paused', project: 'pb' }, { id: 'b2', title: 'Beacon tests', cls: 'idle', project: 'pb' },
    ...[0, 1, 2, 3].map((i): Row => ({ id: `w${i}`, title: words[i], cls: 'working' })),
    { id: 'wx', title: 'Old working', cls: 'working', hours: 22 * 24 }, { id: 'wy', title: 'Older working', cls: 'working', hours: 23 * 24 },
    { id: 'k0', title: 'Quarry east', cls: 'idle', project: 'pq' }, { id: 'k1', title: 'Quarry west', cls: 'idle', project: 'pq' },
    { id: 'r0', title: 'Relay one', cls: 'paused', project: 'pr' }, { id: 'r1', title: 'Relay two', cls: 'idle', project: 'pr' },
    ...Array.from({ length: 8 }, (_, i): Row => ({ id: `q${i}`, title: words[(i + 4) % words.length], cls: i % 2 ? 'paused' : 'idle' })),
  ];
  const template = fixture.inventory.lanes[0], show = fixture.shows[template.lane_id];
  const lanes: WorkLane[] = rows.map((row, i) => {
    const lane_id = `rings-lane-${row.id}`, when = at(row.hours ?? (i + 1) / 60);
    const lane: WorkLane = { ...template, lane_id, title: row.title, project_id: row.project ? `rings-${row.project}` : undefined, goal_road: undefined, goal_classes: undefined,
      activity: row.cls === 'working' ? 'working' : null, state: row.cls === 'paused' ? 'paused' : 'active', state_at: when, progress_at: when,
      goal_counts: row.cls === 'working' || row.cls === 'moving' ? [1, 0, 1, 0] : [0, 0, 2, 0], parked: undefined } as WorkLane;
    fixture.shows[lane_id] = { ...show, lane_id, projection: lane };
    return lane;
  });
  const projects: WorkProject[] = ([['pa', 'Atlas', 'pentacle'], ['pb', 'Beacon', 'key'], ['pq', 'Quarry', 'cube'], ['pr', 'Relay', 'server']] as const).map(([id, title, icon]) => ({
    project_id: `rings-${id}`, title, icon, version: 1, lanes: rows.filter(r => r.project === id).map(r => `rings-lane-${r.id}`) }));
  for (const lane of fixture.inventory.lanes) delete fixture.shows[lane.lane_id];
  fixture.inventory = { ...fixture.inventory, lanes, projects, counts: { ...fixture.inventory.counts, open: lanes.length, paused: rows.filter(r => r.cls === 'paused').length } };
  return fixture;
}
