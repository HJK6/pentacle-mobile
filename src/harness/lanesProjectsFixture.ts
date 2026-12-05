import { lanesRoadmapFixture } from './lanesRoadmapFixture';

/** The approved project mock, represented through the same synthetic lane inventory as the other render fixtures. */
export function lanesProjectsFixture(now = Date.now()) {
  const fixture = lanesRoadmapFixture('map_real', now);
  const pentacle = fixture.inventory.lanes.find(l => l.title === 'Pentacle')!;
  const mobile = fixture.inventory.lanes.find(l => l.title === 'Pentacle mobile')!;
  const portal = fixture.inventory.lanes.find(l => l.title === 'J3')!;
  const buildGoals = (titles: string[], totals: number[], done: number[]) => titles.map((title,i) => ({goal_id:`sample-project-goal-${titles.length}-${i}`,title,rank:i+1,state:(i<2?'in_progress':'not_started') as 'in_progress' | 'not_started',done:done[i],total:totals[i]}));
  pentacle.goals=buildGoals(['Open-source release preparation','Lanes interface and mockups','Lane auditing and process','Agent guidance','Pipeline dashboard','Reliable messages','Seats and providers','Performance under load','Release gates','Contact workflows'],[11,4,3,14,0,13,19,8,34,8],[0,0,0,0,0,6,4,0,19,0]);
  pentacle.goals_total=10; pentacle.goal_road='mbqmqqmmmq'; pentacle.goal_classes='mbqmqqmmmq'; pentacle.goal_counts=[5,1,4,0];
  mobile.goals=buildGoals(['Voice message delivery','Final lanes on mobile','Launch example','Reliable release checks','Code capture'],[1,16,2,13,4],[0,11,0,7,0]);
  mobile.goals_total=5; mobile.goal_road='mmqqm'; mobile.goal_classes='mmqqm'; mobile.goal_counts=[3,0,2,0];
  for (const lane of [pentacle,mobile]) fixture.shows[lane.lane_id]={...fixture.shows[lane.lane_id],projection:lane};
  const template=fixture.shows[mobile.lane_id].members[0];
  const mobileMembers=mobile.goals!.slice(0,2).map((goal,i)=>({...template,spec_id:`sample_project__mobile_${i}`,title:i===0?'Verify message delivery':'Show the mobile project view',goal_id:goal.goal_id,status:'in_progress',lead_seat:{stream_id:`sample:lead-${i}`,host:'sample',provider:'fixture',activity:'idle' as const,eta_at:null,active_step:null},summary_line:'The sample work is ready for the next review.'}));
  mobile.members=mobileMembers;mobile.members_total=mobileMembers.length;
  fixture.shows[mobile.lane_id]={...fixture.shows[mobile.lane_id],projection:mobile,members:mobileMembers};
  portal.title = 'Registration portal'; portal.icon = 'key';
  const inactivity = {...portal, lane_id:'road-lane-projects-inactivity', title:'Inactivity', icon:'eye', state:'paused' as const, state_at:new Date(now-3*86400000).toISOString(), goals:[{goal_id:'inactivity-sign-out',title:'Inactivity sign-out',rank:1,state:'not_started' as const,done:0,total:0}], goals_total:1, members:[], members_total:0, goal_classes:'q', goal_road:'q'};
  const index = fixture.inventory.lanes.indexOf(portal);
  fixture.inventory.lanes.splice(index + 1, 0, inactivity);
  pentacle.project_id=mobile.project_id='p-pentacle'; portal.project_id=inactivity.project_id='p-j3';
  fixture.inventory.projects=[{project_id:'p-pentacle',title:'Pentacle',icon:'pentacle',version:1,lanes:[pentacle.lane_id,mobile.lane_id]}, {project_id:'p-j3',title:'J3',icon:'shield',version:1,lanes:[portal.lane_id,inactivity.lane_id]}];
  fixture.shows[inactivity.lane_id]={...fixture.shows[portal.lane_id],lane_id:inactivity.lane_id,projection:inactivity,members:[]};
  fixture.inventory.counts.open++; fixture.inventory.counts.paused++;
  return fixture;
}
