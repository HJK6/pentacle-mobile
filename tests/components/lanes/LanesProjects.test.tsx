jest.mock('pentacle-chat-core', () => { const actual=jest.requireActual('pentacle-chat-core'); return {...actual,lanesMapStates:jest.fn(actual.lanesMapStates)}; });
jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('../../../src/services/pentacleStream', () => ({ requestWorkLaneShow: jest.fn(), selectOptimisticQuestionAnswerIdentities: () => [] }));
jest.mock('../../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('../../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../../src/components/questions/QuestionDeckCard', () => () => null);
import React from 'react';
import { createHash } from 'node:crypto';
import { AccessibilityInfo, Animated, Easing, StyleSheet, ScrollView, Text } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import * as core from 'pentacle-chat-core';
import { applyWorkLanesInventory, initialPentacleStreamState, mapSwing, lanesMapStates, readableLaneEntries, readableLaneClass, type WorkLane, type WorkProject } from 'pentacle-chat-core';
import LanesOverlay from '../../../src/components/lanes/LanesOverlay';
import { p } from '../../../src/components/lanes/LaneAtoms';
import { selectLaneCardViewModels } from '../../../src/services/workLanes';
import { readableLanesFixture } from '../../../src/harness/readableLanesFixture';
import { lanesRoadmapFixture } from '../../../src/harness/lanesRoadmapFixture';
import { lanesProjectsFixture } from '../../../src/harness/lanesProjectsFixture';
import { lanesMapStates as exhaustiveStates, closedMapPlan } from '../../../pentacle-chat-core/tests/support/lanesMapExhaustive';

beforeEach(() => jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true));
afterEach(() => jest.restoreAllMocks());
function setup(icon = 'eye') {
  const fixture = readableLanesFixture('full');
  const ids = [fixture.inventory.lanes[0].lane_id, fixture.inventory.lanes[1].lane_id];
  fixture.inventory.lanes[0].project_id = 'p'; fixture.inventory.lanes[0].activity = 'working'; fixture.inventory.lanes[0].progress_at = '2026-11-14T16:00:00Z'; fixture.inventory.lanes[1].project_id = 'p'; fixture.inventory.lanes[1].state = 'paused'; fixture.inventory.lanes[1].state_at = '2026-11-14T17:30:00Z';
  const raw = {...fixture.inventory, projects:[{project_id:'p',title:'Product',icon,version:1,lanes:[ids[1],ids[0]]}]};
  const state = applyWorkLanesInventory(initialPentacleStreamState, raw);
  const props = {lanes:selectLaneCardViewModels(state), inventory:state.workLanes, assistantName:'Assistant', connected:true, updates:[],top:0,bottom:0,onChat:jest.fn(),onClose:jest.fn(),readShow:jest.fn(async (id:string) => fixture.shows[id])};
  return {...render(<LanesOverlay {...props} />), ids, props};
}
test('list: a project heads its lanes in stored order and its section counts it once', () => {
  const view = setup(), group = view.getByTestId('readable-project-p');
  expect(within(group).getAllByTestId(/^lane-card-/).map(n => n.props.testID)).toEqual([`lane-card-${view.ids[1]}`,`lane-card-${view.ids[0]}`]);
  expect(within(group).getByText('Product')).toBeTruthy();
});
test('a project shows its most recent lane time and never a lane count', () => {
  jest.spyOn(Date,'now').mockReturnValue(Date.parse('2026-11-14T18:00:00Z')); const view=setup(); expect(view.getByTestId('readable-project-age-p')).toHaveTextContent('30m'); expect(view.getByTestId('lanes-map-project-label-p')).toHaveTextContent(/30m ago/);
  expect(within(view.getByTestId('readable-project-p')).queryByText('2 lanes')).toBeNull();
});
test('lane screen: the project title is the header crumb', async () => {
  const view=setup(); fireEvent.press(view.getByTestId(`lane-row-${view.ids[0]}`)); await act(async()=>{});
  expect(view.getAllByTestId('readable-header-sub').some(node => within(node).queryByText('Product') !== null)).toBe(true);
});
test('a project is one place on the map with one dot per unparked lane', () => {
  const view=setup(); expect(view.getByTestId('lanes-map-project-p')).toBeTruthy();
  for (const id of view.ids) expect(view.getByTestId(`lanes-map-project-dot-${id}`)).toBeTruthy();
});
test('pressing a project opens its lanes and removes its mark; background closes it', () => {
  const view=setup(); fireEvent.press(view.getByTestId('lanes-map-project-p'));
  expect(view.getByTestId('lanes-map-open').props.accessibilityValue.text).toBe('p');
  for (const id of view.ids) expect(view.getByTestId(`lanes-map-lane-${id}`)).toBeTruthy();
  fireEvent.press(view.getByTestId('lanes-map-open'));
  expect(view.getByTestId('lanes-map-open').props.accessibilityValue.text).toBe('');
});
test('a project draws its icon and accessible project label', () => {
  const view=setup(), project=view.getByTestId('lanes-map-project-p');
  expect(project.props.accessibilityLabel).toBe('Product, project, 2 lanes');
  expect(within(project).getByTestId('lane-icon-eye')).toBeTruthy();
});
test('a project whose symbol this build does not know is drawn with the fallback, never a letter', () => {
  const view=setup('newer-than-this-build');
  for (const id of ['readable-project-mark-p','lanes-map-project-p']) {
    const icon=within(view.getByTestId(id)).getByTestId('lane-icon-unknown');
    expect(within(icon).UNSAFE_queryAllByType(Text)).toHaveLength(0);
  }
  expect(within(view.getByTestId('readable-project-p')).getByText('Product')).toBeTruthy();
});
test('the map background does not hide project buttons from accessibility', () => {
  const view=setup();
  expect(view.getByTestId('lanes-map-open').props.accessible).toBe(false);
  expect(view.getByTestId('lanes-map-project-p').props.accessibilityLabel).toBe('Product, project, 2 lanes');
});
test('animated project buttons have a nonzero native accessibility frame', () => {
  const view=setup(), project=view.getByTestId('lanes-map-project-p');
  let animationBox=project.parent!;
  while (animationBox.parent && !StyleSheet.flatten(animationBox.props.style)?.transform) animationBox=animationBox.parent;
  const style=StyleSheet.flatten(animationBox.props.style);
  expect(style.width).toBeGreaterThan(0);
  expect(style.height).toBeGreaterThan(0);
});
test('a quiet lane of a busy project sits inside muted with its class word', () => {
  const view=setup(); fireEvent.press(view.getByTestId('lanes-map-project-p'));
  expect(view.getByTestId(`lanes-map-lane-${view.ids[1]}`)).toBeTruthy();
  expect(view.getByTestId(`lanes-map-label-${view.ids[1]}`)).toHaveTextContent(/paused/i);
});
test('list: lanes whose class differs show their class word before age', () => {
  const view=setup(); const group=view.getByTestId('readable-project-p');
  expect(within(group).getAllByTestId(/^lane-card-/)).toHaveLength(2);
  expect(within(group).getByText(/^paused ·/)).toBeTruthy();
});
test('a project of one lane has one dot and opens into one lane', () => {
  const fixture=readableLanesFixture('full'), lane=fixture.inventory.lanes[0]; lane.project_id='p';
  const state=applyWorkLanesInventory(initialPentacleStreamState,{...fixture.inventory,projects:[{project_id:'p',title:'Solo',icon:'eye',version:1,lanes:[lane.lane_id]}]});
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);
  expect(view.getByTestId(`lanes-map-project-dot-${lane.lane_id}`)).toBeTruthy();
  fireEvent.press(view.getByTestId('lanes-map-project-p')); expect(view.getByTestId(`lanes-map-lane-${lane.lane_id}`)).toBeTruthy();
});
test('geometry: list mark is 20 points and the project side line is 2 points wide', () => {
  const view=setup(); expect(view.getByTestId('readable-project-mark-p').props.style).toEqual(expect.objectContaining({width:20,height:20}));
  expect(view.getByTestId('readable-project-line-p').props.style).toEqual(expect.objectContaining({width:2,opacity:0.3}));
  expect(view.getByTestId('readable-project-ring-p').props.strokeDasharray).toEqual([1.5,3.5]);
  for(const id of view.ids) expect(StyleSheet.flatten(view.getByTestId(`readable-project-dot-${id}`).props.style).width).toBe(6);
});
test('list project dots straddle the mark horizontally as in the mock', () => {
  const view=setup();
  const a=StyleSheet.flatten(view.getByTestId(`readable-project-dot-${view.ids[1]}`).props.style);
  const b=StyleSheet.flatten(view.getByTestId(`readable-project-dot-${view.ids[0]}`).props.style);
  expect(a.left).toBeCloseTo(-10); expect(b.left).toBeCloseTo(24);
  expect(a.top).toBeCloseTo(7); expect(b.top).toBeCloseTo(7);
});
test('list project heading leaves room for the dotted halo', () => {
  const view=setup(), mark=view.getByTestId('readable-project-mark-p');
  let row=mark.parent!;
  while (row.parent && StyleSheet.flatten(row.props.style)?.gap === undefined) row=row.parent;
  const style=StyleSheet.flatten(row.props.style);
  expect(style.gap).toBe(20);
  expect(style.paddingLeft).toBe(8);
});
test('dots carry their lane class and needs-you status', () => {
  const view=setup(); for(const id of view.ids) {
    const dot=view.getByTestId(`lanes-map-project-dot-${id}`);
    expect(dot.props.accessibilityValue.text).toMatch(/^(working|moving|idle|paused|needs-you)$/);
  }
});
test('list: live activity changes retain card order; returning from a lane sorts afresh', async () => {
  const fixture=readableLanesFixture('full'), [a,b]=fixture.inventory.lanes;
  a.state='paused'; b.state='paused'; a.state_at='2026-01-03T00:00:00Z'; b.state_at='2026-01-01T00:00:00Z';
  const make=(input: typeof fixture.inventory) => {const state=applyWorkLanesInventory(initialPentacleStreamState,input); return {lanes:selectLaneCardViewModels(state),inventory:state.workLanes,assistantName:'Assistant',connected:true,updates:[],top:0,bottom:0,onChat:jest.fn(),onClose:jest.fn(),readShow:jest.fn(async(id:string)=>fixture.shows[id])};};
  const props=make(fixture.inventory), view=render(<LanesOverlay {...props}/>);
  // Paused lanes are rows in the Quiet lanes fold, kept in the same live-stable order the cards had.
  fireEvent.press(view.getByTestId('fold-quiet'));
  const order=()=>within(view.getByTestId('fold-quiet-rows')).getAllByTestId(/^lane-fold-row-/).map(v=>v.props.testID);
  expect(order().indexOf(`lane-fold-row-${a.lane_id}`)).toBeLessThan(order().indexOf(`lane-fold-row-${b.lane_id}`));
  const updated=structuredClone(fixture.inventory); updated.lanes[1].state_at='2026-02-01T00:00:00Z';
  view.rerender(<LanesOverlay {...make(updated)}/>);
  expect(order().indexOf(`lane-fold-row-${a.lane_id}`)).toBeLessThan(order().indexOf(`lane-fold-row-${b.lane_id}`));
  fireEvent.press(view.getByTestId(`lane-fold-row-${a.lane_id}`)); await act(async()=>{}); fireEvent.press(view.getByLabelText('Back')); await act(async()=>{});
  expect(order().indexOf(`lane-fold-row-${b.lane_id}`)).toBeLessThan(order().indexOf(`lane-fold-row-${a.lane_id}`));
});
test('pressing the hub closes an open project', () => {
  const view=setup(); fireEvent.press(view.getByTestId('lanes-map-project-p')); fireEvent.press(view.getByTestId('lanes-map-assistant'));
  expect(view.getByTestId('lanes-map-open').props.accessibilityValue.text).toBe('');
});
test('pressing an open project lane preserves the open project when returning', async () => {
  const view=setup(); fireEvent.press(view.getByTestId('lanes-map-project-p')); fireEvent.press(view.getByTestId(`lanes-map-lane-${view.ids[0]}`));
  await act(async()=>{}); fireEvent.press(view.getByLabelText('Back')); await act(async()=>{});
  expect(view.getByTestId('lanes-map-open').props.accessibilityValue.text).toBe('p');
});
test('pressing a lane outside an open project closes it before navigation', async () => {
  const view=setup(); fireEvent.press(view.getByTestId('lanes-map-project-p'));
  const outside=view.getAllByTestId(/^lanes-map-lane-/).find(n=>!view.ids.some(id=>n.props.testID===`lanes-map-lane-${id}`)); expect(outside).toBeTruthy();
  fireEvent.press(outside!); await act(async()=>{}); fireEvent.press(view.getByLabelText('Back')); await act(async()=>{});
  expect(view.getByTestId('lanes-map-open').props.accessibilityValue.text).toBe('');
});
test('hub position, map height and outer radius remain fixed across opening', () => {
  const view=setup(), map=view.getByTestId('lanes-map-open'), height=map.props.style.height, hub=view.getByTestId('lanes-map-assistant').props.style;
  const circle=view.queryByTestId('lanes-map-outer-circle')?.props.r;
  fireEvent.press(view.getByTestId('lanes-map-project-p'));
  expect(view.getByTestId('lanes-map-open').props.style.height).toBe(height);
  expect(view.getByTestId('lanes-map-assistant').props.style).toEqual(hub);
  expect(view.queryByTestId('lanes-map-outer-circle')?.props.r).toBe(circle);
});
test('reduce motion jumps to the open state', () => {
  const view=setup(); fireEvent.press(view.getByTestId('lanes-map-project-p'));
  expect(view.getByTestId('lanes-map-open').props.accessibilityValue.text).toBe('p');
  expect(view.getByTestId(`lanes-map-lane-${view.ids[0]}`)).toBeTruthy();
});
test('motion: transition uses one 460ms cubic ease-out timing', async () => {
  (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValue(false);
  const view=setup(); await act(async()=>{}); const timing=jest.spyOn(Animated,'timing');
  fireEvent.press(view.getByTestId('lanes-map-project-p'));
  const transitions=timing.mock.calls.filter(([,config]) => config.duration === 460);
  expect(transitions).toHaveLength(1); expect(transitions[0][1]).toMatchObject({duration:460,useNativeDriver:true});
  const easing=transitions[0][1].easing!; expect(easing(0.5)).toBeCloseTo(Easing.out(Easing.cubic)(0.5));
});
test('motion: node paths have sixteen samples and radial interpolation', async () => {
  (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValue(false);
  const view=setup(); await act(async()=>{}); const spy=jest.spyOn(Animated.Value.prototype,'interpolate');
  fireEvent.press(view.getByTestId('lanes-map-project-p'));
  const paths=spy.mock.calls.map(([config])=>config).filter(config=>config.inputRange.length===16 && config.outputRange.length===16);
  expect(paths.length).toBeGreaterThanOrEqual(2);
  expect(paths[0].inputRange[0]).toBe(0); expect(paths[0].inputRange[15]).toBe(1);
  const hub=StyleSheet.flatten(view.getByTestId('lanes-map-assistant').props.style), cx=hub.left+hub.width/2, cy=hub.top+hub.height/2;
  for(let i=0;i+1<paths.length;i+=2) {
    const xs=paths[i].outputRange as number[], ys=paths[i+1].outputRange as number[];
    const a={x:xs[0]-cx,y:ys[0]-cy}, b={x:xs[15]-cx,y:ys[15]-cy};
    for(let j=0;j<16;j++) {const p=mapSwing(a,b,j/15);expect(xs[j]-cx).toBeCloseTo(p.x,5);expect(ys[j]-cy).toBeCloseTo(p.y,5);expect(Math.hypot(p.x,p.y)).toBeGreaterThanOrEqual(Math.min(Math.hypot(a.x,a.y),Math.hypot(b.x,b.y))-1e-6);}
  }
});
test('motion: mark, label, arc and title use the specified keyframe ranges', async () => {
  (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValue(false);
  const view=setup(); await act(async()=>{}); const spy=jest.spyOn(Animated.Value.prototype,'interpolate');
  fireEvent.press(view.getByTestId('lanes-map-project-p'));
  const configs=()=>spy.mock.calls.map(([config])=>({inputRange:config.inputRange,outputRange:config.outputRange}));
  expect(configs()).toEqual(expect.arrayContaining([
    {inputRange:[0,0.45],outputRange:[1,0]}, {inputRange:[0,0.45],outputRange:[1,0.55]},
    {inputRange:[0,0.3],outputRange:[1,0]}, {inputRange:[0.2,0.8],outputRange:[0,0.7]},
    {inputRange:[0.6,1],outputRange:[0,1]}, {inputRange:[0.5,1],outputRange:[0,1]},
  ]));
  fireEvent.press(view.getByTestId('lanes-map-open'));
  expect(configs()).toContainEqual({inputRange:[0.88,1],outputRange:[1,0]});
});
test('geometry: project ring, dotted border, dots and labels use approved sizes', () => {
  const view=setup(), mark=view.getByTestId('lanes-map-project-p'), dot=view.getByTestId(`lanes-map-project-dot-${view.ids[0]}`);
  const size=StyleSheet.flatten(mark.props.style).width; expect([40,46,52]).toContain(size);
  expect(StyleSheet.flatten(dot.props.style).width).toBe(9);
  expect(view.getByTestId('lanes-map-project-ring-p').props.strokeDasharray).toEqual([1.5,3.5]);
});
test('dots: active dots are filled, quiet dots hollow, needs-you is highlighted, only working moves', () => {
  const view=setup(), active=view.getByTestId(`lanes-map-project-dot-${view.ids[0]}`), quiet=view.getByTestId(`lanes-map-project-dot-${view.ids[1]}`);
  expect(active.props.accessibilityValue.text).toMatch(/^(working|moving|needs-you)$/);
  expect(StyleSheet.flatten(active.props.style).backgroundColor).toBe(p.green);
  expect(quiet.props.accessibilityValue.text).toBe('paused');
  expect(StyleSheet.flatten(quiet.props.style).borderWidth).toBeGreaterThan(0);
  expect(StyleSheet.flatten(quiet.props.style).backgroundColor).toBe('transparent');
});
test('pressing another project switches in one movement', () => {
  const fixture=readableLanesFixture('full'), [a,b]=fixture.inventory.lanes; a.project_id='p'; b.project_id='q';
  const state=applyWorkLanesInventory(initialPentacleStreamState,{...fixture.inventory,projects:[{project_id:'p',title:'One',icon:'eye',version:1,lanes:[a.lane_id]},{project_id:'q',title:'Two',icon:'key',version:1,lanes:[b.lane_id]}]});
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);
  fireEvent.press(view.getByTestId('lanes-map-project-p')); fireEvent.press(view.getByTestId('lanes-map-project-q'));
  expect(view.getByTestId('lanes-map-open').props.accessibilityValue.text).toBe('q');
});
test('a parked project lane only appears in Parked and a parked-only project is absent', () => {
  const fixture=readableLanesFixture('full'), [a,b]=fixture.inventory.lanes; a.project_id='p'; b.project_id='q';
  a.parked={at:'2026-01-01',reason:'waiting'}; b.parked={at:'2026-01-01',reason:'waiting'};
  const state=applyWorkLanesInventory(initialPentacleStreamState,{...fixture.inventory,projects:[{project_id:'p',title:'One',icon:'eye',version:1,lanes:[a.lane_id]},{project_id:'q',title:'Two',icon:'key',version:1,lanes:[b.lane_id]}]});
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);
  expect(view.queryByTestId('readable-project-p')).toBeNull(); expect(view.queryByTestId('lanes-map-project-p')).toBeNull();
  expect(view.queryByTestId('parked-button')).toBeNull();
  fireEvent.press(view.getByTestId('fold-parked')); expect(view.getByTestId(`lane-fold-row-${a.lane_id}`)).toBeTruthy();
  expect(view.getByTestId(`lane-fold-row-${b.lane_id}`)).toBeTruthy();
});
test('+N counts a folded project once and opens the Quiet lanes fold, where the project lanes are rows', async () => {
  const scrollTo=jest.spyOn(ScrollView.prototype as unknown as {scrollTo(o:unknown):void},'scrollTo');
  const fixture=lanesRoadmapFixture('map_a0_p40',Date.parse('2026-11-14T18:00:00Z'));
  const [a,b]=fixture.inventory.lanes.filter(l=>!l.parked).slice(-2); a.project_id='p'; b.project_id='p'; a.state_at='2020-01-01T00:00:00Z'; b.state_at='2020-01-01T00:00:00Z';
  const state=applyWorkLanesInventory(initialPentacleStreamState,{...fixture.inventory,projects:[{project_id:'p',title:'Last',icon:'eye',version:1,lanes:[a.lane_id,b.lane_id]}]});
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />); await act(async()=>{});
  const layout=(id:string,y:number)=>fireEvent(view.getByTestId(id),'layout',{nativeEvent:{layout:{x:0,y,width:400,height:80}}});
  // Every lane here is paused, so none has a card and the project has no group heading on home.
  expect(view.queryAllByTestId(/^lane-card-/)).toHaveLength(0);
  expect(view.queryByTestId('readable-project-p')).toBeNull();
  const more=view.getByTestId('lanes-map-more');
  const named=within(view.getByTestId('lanes-constellation')).queryAllByTestId(/^lanes-map-lane-/).length;
  const folded=Number(/^([0-9]+) more lanes$/.exec(more.props.accessibilityLabel)![1]);
  expect(named+folded+(view.queryByTestId('lanes-map-project-p')?1:0)).toBe(39);
  expect(view.queryByTestId('lanes-map-project-p')).toBeNull();
  scrollTo.mockClear(); fireEvent.press(more);
  const rows=within(view.getByTestId('fold-quiet-rows')).getAllByTestId(/^lane-fold-row-/).map(n=>n.props.testID);
  expect(rows).toEqual(expect.arrayContaining([`lane-fold-row-${a.lane_id}`,`lane-fold-row-${b.lane_id}`]));
});
test('a project whose first lane is parked is placed at its first unparked lane', () => {
  const fixture=readableLanesFixture('full'), [a,b,c]=fixture.inventory.lanes;
  a.project_id='p'; c.project_id='p'; a.parked={at:'2026-01-01',reason:'waiting'};
  const state=applyWorkLanesInventory(initialPentacleStreamState,{...fixture.inventory,projects:[{project_id:'p',title:'Product',icon:'eye',version:1,lanes:[a.lane_id,c.lane_id]}]});
  const spy=core.lanesMapStates as jest.Mock;spy.mockClear();
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);
  expect(view.queryByTestId(`lanes-map-project-dot-${a.lane_id}`)).toBeNull();
  expect(view.getByTestId(`lanes-map-project-dot-${c.lane_id}`)).toBeTruthy();
  // b is quiet, so it is a folded row rather than a card.
  fireEvent.press(view.getByTestId('fold-quiet'));
  expect(view.queryByTestId(`lane-row-${b.lane_id}`) ?? view.getByTestId(`lane-fold-row-${b.lane_id}`)).toBeTruthy();
  const ids=spy.mock.calls.at(-1)![0].map((entry:{id:string})=>entry.id);
  expect(ids.indexOf(b.lane_id)).toBeLessThan(ids.indexOf('p'));
});
test('opening a project lights its ring stretch and places a title only in a free gap', () => {
  const view=setup(); fireEvent.press(view.getByTestId('lanes-map-project-p'));
  const arc=view.getByTestId('lanes-map-project-arc'); expect(arc.props.strokeWidth).toBe(1.5);
  const states = (core.lanesMapStates as jest.Mock).mock.results.at(-1)!.value;
  const [a, b] = states.dots.p.map((id: string) => states.at.p[id]);
  const { cx, cy } = states.plans.p;
  const coords = arc.props.d.split(' ').map(Number);
  expect(coords[1]).toBeCloseTo(cx + a.x);
  expect(coords[2]).toBeCloseTo(cy + a.y);
  expect(coords.at(-2)).toBeCloseTo(cx + b.x);
  expect(coords.at(-1)).toBeCloseTo(cy + b.y);
  const name=view.queryByTestId('lanes-map-project-name'); if(name) {expect(name).toHaveTextContent('Product');expect(StyleSheet.flatten(name.props.style).backgroundColor).toBeTruthy();}
});
test('a project counts once towards the six inner places', () => {
  const fixture=lanesRoadmapFixture('map_a12_p9',Date.parse('2026-11-14T18:00:00Z')); const [a,b]=fixture.inventory.lanes;
  a.project_id='p';b.project_id='p';
  const state=applyWorkLanesInventory(initialPentacleStreamState,{...fixture.inventory,projects:[{project_id:'p',title:'Product',icon:'eye',version:1,lanes:[a.lane_id,b.lane_id]}]});
  const spy=core.lanesMapStates as jest.Mock;spy.mockClear();
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);
  expect(spy.mock.results.at(-1)!.value.plans[''].inner).toHaveLength(6);
  expect(view.getByTestId('lanes-map-project-p')).toBeTruthy();
  expect(view.queryByTestId(`lanes-map-lane-${a.lane_id}`)).toBeNull(); expect(view.queryByTestId(`lanes-map-lane-${b.lane_id}`)).toBeNull();
});
test('motion: the lit arc remains during close and fades out over the transition', async () => {
  (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValue(false);
  const view=setup(); await act(async()=>{});
  jest.spyOn(Animated,'timing').mockImplementation(() => ({start:jest.fn(),stop:jest.fn(),reset:jest.fn()}));
  fireEvent.press(view.getByTestId('lanes-map-project-p'));
  expect(view.getByTestId('lanes-map-project-arc')).toBeTruthy();
  fireEvent.press(view.getByTestId('lanes-map-open'));
  expect(view.getByTestId('lanes-map-project-arc')).toBeTruthy();
});
test('map links remain visible for inner lanes and follow the map state', () => {
  const view=setup(); expect(view.queryAllByTestId(/^lanes-map-link-/).length).toBeGreaterThan(0);
  fireEvent.press(view.getByTestId('lanes-map-project-p'));
  expect(view.getByTestId(`lanes-map-link-${view.ids[0]}`)).toBeTruthy();
});
test('the approved inner project title sits on an opaque label over the arc', () => {
  const fixture=lanesProjectsFixture(Date.parse('2026-11-14T18:00:00Z'));
  const state=applyWorkLanesInventory(initialPentacleStreamState,fixture.inventory);
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);
  fireEvent.press(view.getByTestId('lanes-map-project-p-pentacle'));
  const name=view.getByTestId('lanes-map-project-name'); expect(name).toHaveTextContent('Pentacle'); expect(StyleSheet.flatten(name.props.style).backgroundColor).toBeTruthy();
});
test('no projects: the map and list match the existing real-mix snapshot', () => {
  jest.spyOn(Date,'now').mockReturnValue(Date.parse('2026-11-14T18:00:00Z'));
  const fixture=lanesRoadmapFixture('map_real',Date.now()), state=applyWorkLanesInventory(initialPentacleStreamState,fixture.inventory);
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);
  const find=(node:any):any => !node || typeof node==='string' ? undefined : Array.isArray(node) ? node.map(find).find(Boolean) : node.props.testID==='readable-home' ? node : find(node.children);
  // The new home: graph, the two busy lanes as cards, then the quiet and parked lanes folded.
  expect(view.queryAllByTestId(/^readable-section-/).map(n => n.props.children[0])).toEqual(['In progress']);
  expect(view.getByTestId('fold-quiet')).toHaveTextContent(/Quiet lanes.*9/);
  expect(view.getByTestId('fold-parked')).toHaveTextContent(/Parked lanes.*2/);
  expect(createHash('sha256').update(JSON.stringify(find(view.toJSON()))).digest('hex')).toMatchSnapshot('no projects real mix');
});
test('no projects: roadmap list uses relevance order, placing needs-you Web client above Test harness', () => {
  const fixture=lanesRoadmapFixture('views',Date.parse('2026-11-14T18:00:00Z')),state=applyWorkLanesInventory(initialPentacleStreamState,fixture.inventory);
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);
  const order=within(view.getByTestId('readable-group-in-progress')).getAllByTestId(/^lane-row-/).map(node=>node.props.testID);
  expect(order).toEqual([2,4,3,5,6,7].map(i=>`lane-row-road-lane-views-${i}`));
});

/* The frozen reference decides the closed map; open projects follow the ring rules the shared tests check, and a map without
   projects now returns places relative to the hub, so only its plans are compared. */
test('optimized closed geometry equals exhaustive reference on the actual real-mix, roadmap, projects and large fixtures', () => {
  const time=Date.parse('2026-11-14T18:00:00Z');
  const real=lanesRoadmapFixture('map_real',time).inventory,roadmap=lanesRoadmapFixture('views',time).inventory,projects=lanesProjectsFixture(time).inventory;
  const six:WorkProject[]=Array.from({length:6},(_,i)=>({project_id:`p${i}`,title:`Project ${i}`,icon:'eye',version:1,lanes:Array.from({length:5},(_,j)=>`l${i*5+j}`)}));
  const large={projects:six,lanes:Array.from({length:70},(_,i)=>({lane_id:`l${i}`,title:`Lane ${i}`,project_id:i<30?`p${Math.floor(i/5)}`:undefined,state:'active',activity:i<30?'working':null,goal_counts:i<30?[1,0,0,0]:[0,0,1,0],visible_chat:{available:'unavailable'}} as unknown as WorkLane))};
  for(const inventory of [real,roadmap,projects,large]) {
    const entries=readableLaneEntries({projects:inventory.projects ?? []},inventory.lanes.map(lane=>({lane,cls:readableLaneClass(lane),question:!!lane.members?.some(m=>(m.open_questions?.count ?? 0)>0)})));
    const states=lanesMapStates(entries,440);
    if (!entries.some(e=>e.project)) { expect(states.plans).toEqual(exhaustiveStates(entries,440).plans); continue; }
    const plan=states.plans[''], reference=closedMapPlan(entries as never,440,plan.outerRadius), rel=(p:{x:number;y:number},cx=0,cy=0)=>({x:Math.round((p.x-cx)*1e6)/1e6+0,y:Math.round((p.y-cy)*1e6)/1e6+0});
    expect([plan.radius,plan.outerRadius,plan.size,plan.inner.map(p=>rel(p,plan.cx,plan.cy)),plan.outer.map(p=>rel(p,plan.cx,plan.cy))]).toEqual([reference.radius,reference.outerRadius,reference.size,reference.inner.map(p=>rel(p)),reference.outer.map(p=>rel(p))]);
    expect(plan.outer.map(o=>o.kind==='lane'?o.id:[o.tone,o.ids])).toEqual(reference.outer.map(o=>o.node?o.node.id:[o.chip!.tone,o.chip!.ids]));
  }
});
test('a busy project with a needs-you lane shows the project question mark and amber dot', () => {
  const fixture=readableLanesFixture('full'), target=fixture.inventory.lanes.find(l=>(l.members?.length ?? 0)>0)!;
  target.project_id='p';target.state='active';target.activity='working';target.members![0].open_questions={count:1,first_question_id:'sample-question'};
  const state=applyWorkLanesInventory(initialPentacleStreamState,{...fixture.inventory,projects:[{project_id:'p',title:'Product',icon:'eye',version:1,lanes:[target.lane_id]}]});
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);
  expect(view.getByTestId('lane-needs-you-p')).toBeTruthy();
  const dot=view.getByTestId(`lanes-map-project-dot-${target.lane_id}`);expect(dot.props.accessibilityValue.text).toBe('needs-you');
  expect(StyleSheet.flatten(dot.props.style).backgroundColor).toBe(p.yellow);
});

test('map states are memoized across renders with unchanged entries and width', () => {
  const spy=core.lanesMapStates as jest.Mock; spy.mockClear(); const view=setup(); const initial=spy.mock.calls.length; expect(initial).toBeGreaterThan(0);
  view.rerender(<LanesOverlay {...view.props} />); expect(spy).toHaveBeenCalledTimes(initial);
  fireEvent.press(view.getByTestId('lanes-map-project-p')); expect(spy).toHaveBeenCalledTimes(initial);
  fireEvent.press(view.getByTestId('lanes-map-open')); expect(spy).toHaveBeenCalledTimes(initial);
});
test('motion: a project link disappears when opening finishes', async () => {
  (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValue(false);
  const view=setup();await act(async()=>{});
  jest.spyOn(Animated,'timing').mockImplementation((value,config)=>({start:(done)=>{if(config.duration===460){(value as Animated.Value).setValue(1);done?.({finished:true});}},stop:jest.fn(),reset:jest.fn()}));
  fireEvent.press(view.getByTestId('lanes-map-project-p'));
  expect(view.queryByTestId('lanes-map-link-p')).toBeNull();
});
test('project dot order follows the order of lanes around the opened ring', () => {
  const spy=core.lanesMapStates as jest.Mock;spy.mockClear();const view=setup();const states=spy.mock.results.at(-1)!.value;
  const dots=within(view.getByTestId('lanes-map-project-p')).getAllByTestId(/^lanes-map-project-dot-/).map(n=>String(n.props.testID).replace('lanes-map-project-dot-',''));
  expect(dots).toEqual(states.dots.p);
});
test('a quiet project member on the inner ring has a muted link', () => {
  const view=setup();fireEvent.press(view.getByTestId('lanes-map-project-p'));
  expect(StyleSheet.flatten(view.getByTestId(`lanes-map-link-stroke-${view.ids[1]}`).props.style).opacity).toBe(0.22);
});
test('working lanes outside a project retain their outer moving link stubs', async () => {
  (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValue(false);
  const fixture=lanesRoadmapFixture('map_a12_p9',Date.parse('2026-11-14T18:00:00Z'));for(const l of fixture.inventory.lanes.slice(0,12)) l.activity='working';
  const [a,b]=fixture.inventory.lanes;a.project_id=b.project_id='p';
  const state=applyWorkLanesInventory(initialPentacleStreamState,{...fixture.inventory,projects:[{project_id:'p',title:'Product',icon:'eye',version:1,lanes:[a.lane_id,b.lane_id]}]});
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);await act(async()=>{});
  expect(view.getAllByTestId(/^lanes-map-link-stub-/).length).toBeGreaterThan(0);
});
test('only a working project dot pulses, and reduce motion stops it', async () => {
  (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValue(false);
  const spy=jest.spyOn(Animated.Value.prototype,'interpolate'); const view=setup();await act(async()=>{});
  const pulses=()=>spy.mock.calls.filter(([config])=>JSON.stringify(config.outputRange)===JSON.stringify([1,0.4,1])).length;
  expect(pulses()).toBe(1);view.unmount();spy.mockClear();
  (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValue(true);
  setup();await act(async()=>{});expect(pulses()).toBe(0);
});
test('a project contributes one to its busiest section count regardless of lane count', () => {
  const fixture=readableLanesFixture('full'), [a,b]=fixture.inventory.lanes;a.state='active';a.activity='working';b.state='paused';a.project_id=b.project_id='p';
  const state=applyWorkLanesInventory(initialPentacleStreamState,{...fixture.inventory,lanes:[a,b],projects:[{project_id:'p',title:'Product',icon:'eye',version:1,lanes:[b.lane_id,a.lane_id]}]});
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);
  expect(view.getByTestId('readable-section-working-now')).toHaveTextContent('Working now · 1');
  expect(view.queryByTestId('readable-section-paused')).toBeNull();
});
test('project geometry uses the approved ring, dot, label, arc and list dimensions', () => {
  const fixture=lanesProjectsFixture(Date.parse('2026-11-14T18:00:00Z')),state=applyWorkLanesInventory(initialPentacleStreamState,fixture.inventory);
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);
  expect(StyleSheet.flatten(view.getByTestId('lanes-map-project-p-pentacle').props.style).width).toBe(46);
  expect(StyleSheet.flatten(view.getByTestId('lanes-map-project-p-j3').props.style).width).toBe(40);
  expect(view.getByTestId('lanes-map-project-ring-p-pentacle').props.r).toBe(30);
  expect(view.getByTestId('lanes-map-project-ring-p-j3').props.r).toBe(27);
  expect(view.getByTestId('lanes-map-project-ring-p-j3').props.strokeDasharray).toEqual([1.5,3.5]);
  expect(StyleSheet.flatten(view.getByTestId('lanes-map-project-label-p-pentacle').props.style).marginTop).toBe(13);
  expect(StyleSheet.flatten(view.getByTestId('lanes-map-project-label-p-j3').props.style).marginTop).toBe(12);
  for(const id of fixture.inventory.projects![0].lanes) expect(StyleSheet.flatten(view.getByTestId(`lanes-map-project-dot-${id}`).props.style).width).toBe(9);
  fireEvent.press(view.getByTestId('lanes-map-project-p-pentacle'));
  expect(view.getByTestId('lanes-map-project-arc').props.strokeWidth).toBe(1.5); view.unmount();
  const solo=fixture.inventory.lanes[0];solo.state='active';solo.activity='working';
  const single=applyWorkLanesInventory(initialPentacleStreamState,{...fixture.inventory,lanes:[solo],projects:[{...fixture.inventory.projects![0],lanes:[solo.lane_id]}]});
  const singleView=render(<LanesOverlay lanes={selectLaneCardViewModels(single)} inventory={single.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);
  expect(StyleSheet.flatten(singleView.getByTestId('lanes-map-project-p-pentacle').props.style).width).toBe(52);
  expect(StyleSheet.flatten(singleView.getByTestId('lanes-map-project-label-p-pentacle').props.style).marginTop).toBe(14);
});
test('the Quiet lanes fold puts needs-you first and a project\'s lanes at its most recent lane time', () => {
  const fixture=readableLanesFixture('full'), [a,b,c,d]=fixture.inventory.lanes;
  for(const l of [a,b,c,d]) {l.state='paused';l.activity=null;for(const m of l.members ?? []) m.open_questions={count:0,first_question_id:null};}
  a.project_id=c.project_id='p';a.state_at='2026-01-02T00:00:00Z';b.state_at='2026-01-04T00:00:00Z';c.state_at='2026-01-08T00:00:00Z';d.state_at='2026-01-01T00:00:00Z';
  d.members![0].open_questions={count:1,first_question_id:'sample-question'};
  const state=applyWorkLanesInventory(initialPentacleStreamState,{...fixture.inventory,lanes:[a,b,c,d],projects:[{project_id:'p',title:'Product',icon:'eye',version:1,lanes:[c.lane_id,a.lane_id]}]});
  const view=render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async(id:string)=>fixture.shows[id])} />);
  expect(view.queryByTestId('readable-group-paused')).toBeNull();
  fireEvent.press(view.getByTestId('fold-quiet'));
  // The section order is kept: needs-you first, then the project (its lanes in project order) at its most recent time.
  const ids=within(view.getByTestId('fold-quiet-rows')).getAllByTestId(/^lane-fold-row-/).map(node=>node.props.testID);
  expect(ids).toEqual([d,c,a,b].map(l=>`lane-fold-row-${l.lane_id}`));
  expect(view.getByTestId(`lane-question-${d.lane_id}`)).toBeTruthy();
});

/* Rings hold still (spec_pentacle__web_lanes_graph_cleanup_2026_12): read from the drawn transforms, motion on. */
import { lanesRingsFixture } from '../../../src/harness/lanesRingsFixture';
type Drawn = number | { __getValue(): number };
const drawn = (v: Drawn) => typeof v === 'number' ? v : v.__getValue();
/* The places stepped back in each inner project's state of lanes:rings, fixed here so a renderer without the rule fails on what it
   draws. A +N is named by its tone. At 440, the widest map, the outer ring stays whole: nothing steps back there. */
const BACK: Record<number, Record<string, string[]>> = {
  440: { 'rings-pa': [], 'rings-pb': [] },
  402: { 'rings-pa': ['rings-lane-wy', 'rings-pq', 'rings-pr', 'rings-lane-q0', 'rings-lane-q1', 'rings-lane-q2', 'rings-lane-q3'],
    'rings-pb': ['rings-lane-wy', 'rings-pq', 'rings-pr', 'rings-lane-q0', 'rings-lane-q1', 'rings-lane-q2', 'rings-lane-q3', '+quiet'] },
};
const INNER_KEYS = ['rings-pa', 'rings-pb'], OUTER_KEYS = ['rings-pq', 'rings-pr'], KEYS = ['', ...INNER_KEYS, ...OUTER_KEYS];
const hiddenToo = { includeHiddenElements: true };
function ringsSetup(width = 440, { reduce = false }: { reduce?: boolean } = {}) {
  (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValue(reduce);
  const { Dimensions } = jest.requireActual('react-native') as typeof import('react-native');
  jest.spyOn(Dimensions, 'get').mockReturnValue({ width, height: 956, scale: 3, fontScale: 1 });
  // The map's one 460 ms move is held so each test can set it to any point and read what is drawn there. The driver never reports
  // on its own: a test ends a move with end() (the driver's callback) or by letting the map's own timer run.
  let move: Animated.Value | null = null;
  const moves: { value: Animated.Value; startedAt: number; done?: Animated.EndCallback }[] = [];
  const timing = Animated.timing;
  jest.spyOn(Animated, 'timing').mockImplementation(((value: Animated.Value, config: Animated.TimingAnimationConfig) => {
    if (config.duration !== 460) return timing(value, config);
    const record: (typeof moves)[number] = { value, startedAt: drawn(value as unknown as Drawn) };
    move = value; moves.push(record);
    return { start: (done?: Animated.EndCallback) => { record.done = done; }, stop: () => {}, reset: () => {} };
  }) as typeof Animated.timing);
  const fixture = lanesRingsFixture(Date.parse('2026-12-20T12:00:00Z')), state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const readShow = jest.fn(async (id: string) => fixture.shows[id]);
  const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={readShow} />);
  const ids = [...fixture.inventory.lanes.map(l => l.lane_id), ...(fixture.inventory.projects ?? []).map(p => p.project_id)];
  const placeOf = (id: string) => view.queryByTestId(`lanes-map-lane-${id}`, hiddenToo) ?? view.queryByTestId(`lanes-map-project-${id}`, hiddenToo);
  /** A place as drawn now: centre, scale, opacity, and whether it can be pressed or reached by accessibility; null when not drawn. */
  const read = (id: string) => {
    if (id.startsWith('+')) {
      const tone = id.slice(1), node = view.queryByTestId(tone === 'busy' ? 'lanes-map-more-busy' : 'lanes-map-more', hiddenToo);
      if (!node) return null;
      const wrap = view.queryByTestId(`lanes-map-more-fade-${tone}`, hiddenToo), st = StyleSheet.flatten(node.props.style);
      return { x: st.left + st.width / 2, y: st.top + st.height / 2, scale: 1, opacity: wrap ? drawn(StyleSheet.flatten(wrap.props.style).opacity) : 1,
        inert: wrap?.props.pointerEvents === 'none', disabled: !!(node.props.accessibilityState?.disabled ?? node.props.disabled),
        exposed: !!view.queryByTestId(tone === 'busy' ? 'lanes-map-more-busy' : 'lanes-map-more') };
    }
    const button = placeOf(id); let node = button;
    while (node && !StyleSheet.flatten(node.props.style)?.transform) node = node.parent;
    if (!node || !button) return null;
    const style = StyleSheet.flatten(node.props.style), [x, y, s] = style.transform as { [k: string]: Drawn }[];
    return { x: drawn(x.translateX), y: drawn(y.translateY), scale: drawn(s.scale), opacity: drawn(style.opacity ?? 1),
      inert: node.props.pointerEvents === 'none' && node.props.importantForAccessibility === 'no-hide-descendants',
      disabled: !!(button.props.accessibilityState?.disabled ?? button.props.disabled),
      exposed: !!(view.queryByTestId(`lanes-map-lane-${id}`) ?? view.queryByTestId(`lanes-map-project-${id}`)) };
  };
  const dots = (id: string) => view.queryAllByTestId(/^lanes-map-project-dot-/, hiddenToo).filter(d => { let n = d.parent; while (n && n.props.testID !== `lanes-map-project-${id}`) n = n.parent; return !!n; })
    .map(d => { const st = StyleSheet.flatten(d.props.style); return [d.props.testID, st.left, st.top]; });
  const to = (t: number) => act(() => { move!.setValue(t); });
  const end = (finished = true) => act(() => { moves.at(-1)?.done?.({ finished }); });
  const press = (key: string) => fireEvent.press(key ? view.getByTestId(`lanes-map-project-${key}`) : view.getByTestId('lanes-map-open'));
  const hub = StyleSheet.flatten(view.getByTestId('lanes-map-assistant').props.style), cx = hub.left + hub.width / 2, cy = hub.top + hub.height / 2;
  // Where the closed map draws each place, and which ring it stands on, read from the screen before anything opens.
  const closed = new Map<string, { x: number; y: number; ring: 'in' | 'out' }>();
  for (const id of [...ids, '+busy', '+quiet']) { const r = read(id); if (r) closed.set(id, { x: r.x, y: r.y, ring: Math.hypot(r.x - cx, r.y - cy) < 130 ? 'in' : 'out' }); }
  const states = () => (lanesMapStates as jest.Mock).mock.results.at(-1)!.value as ReturnType<typeof lanesMapStates>;
  return { view, readShow, read, dots, to, end, moves, press, closed, ids, states };
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
/** After a move ends nothing is left half done: every drawn place is whole, pressable and exposed, and every stepped-back one gone. */
function settled(r: ReturnType<typeof ringsSetup>, key: string, width: number, tag: string) {
  const back = new Set(key ? BACK[width][key] ?? [] : []);
  for (const id of [...r.ids, '+busy', '+quiet']) {
    const p = r.read(id);
    if (back.has(id)) { expect([tag, id, p]).toEqual([tag, id, null]); continue; }
    if (!p) continue;
    expect([tag, id, near(p.opacity, 1), p.inert, p.disabled, p.exposed]).toEqual([tag, id, true, false, false, true]);
  }
}
test('rings: opening one inner project and then the other straight after leaves every outer place where it stood, at every point of both moves', async () => {
  const r = ringsSetup(440); await act(async () => {});
  const outer = [...r.closed].filter(([, p]) => p.ring === 'out').map(([id]) => id);
  expect(outer.length).toBeGreaterThan(4);
  for (const key of ['rings-pa', 'rings-pb']) {
    r.press(key);
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      r.to(t);
      for (const id of outer) {
        const p = r.read(id), at = r.closed.get(id)!, tag = `${key} ${id} at ${t}`;
        if (!p) { expect([tag, t, BACK[440][key].includes(id)]).toEqual([tag, 1, true]); continue; }
        expect([tag, near(p.x, at.x), near(p.y, at.y), p.scale]).toEqual([tag, true, true, 1]);
      }
    }
  }
});
test('rings: every reachable move between the closed map and each project holds the other ring still, fades stepped-back places in place, and leaves nothing half done', async () => {
  const skipped: string[] = [];
  for (const width of [440, 402]) for (const from of KEYS) for (const target of KEYS) {
    if (from === target) continue;
    const r = ringsSetup(width); await act(async () => {});
    if (from) { r.press(from); r.to(1); r.end(); }
    const tag0 = `${width} ${from || 'closed'} -> ${target || 'closed'}`, goal = target && r.read(target);
    if (target && (!goal || goal.inert)) { skipped.push(tag0); r.view.unmount(); jest.restoreAllMocks(); continue; }
    const ringOf = (k: string) => INNER_KEYS.includes(k) ? 'in' : OUTER_KEYS.includes(k) ? 'out' : '';
    const rings = new Set([ringOf(from), ringOf(target)].filter(Boolean)), still = rings.size === 2 ? null : rings.has('out') ? 'in' : 'out';
    const backA = new Set(from ? BACK[width][from] ?? [] : []), backB = new Set(target ? BACK[width][target] ?? [] : []);
    const firstDots = new Map<string, unknown>();
    r.press(target);
    const A = r.states().at[from] ?? r.states().at[''], B = r.states().at[target] ?? r.states().at[''];
    for (const t of [0, 0.5, 1]) {
      r.to(t); const tag = `${tag0} at ${t}`;
      // The ring that does not hold a project of this move stands still, +N included.
      if (still) for (const [id, at] of r.closed) {
        if (at.ring !== still || id === from || id === target) continue;
        const p = r.read(id);
        if (!p) continue;
        expect([tag, id, near(p.x, at.x), near(p.y, at.y)]).toEqual([tag, id, true, true]);
      }
      for (const id of new Set([...backA, ...backB])) {
        // A place absent at one end (an opened project, a +N not on that plan) counts as it is at the other.
        const there = (at: typeof A, key: string) => id.startsWith('+') ? !!(r.states().plans[key] ?? r.states().plans['']).outer.some(o => o.kind === 'more' && `+${o.tone}` === id) : !!at[id];
        const offA = backA.has(id) || !there(A, from) && backB.has(id), offB = backB.has(id) || !there(B, target) && backA.has(id);
        const p = r.read(id), going = offB && !offA, coming = offA && !offB;
        if (!going && !coming) { expect([tag, id, p]).toEqual([tag, id, null]); continue; }
        // At the last frame a place stepping back is faded out and inert; it is gone once the move ends (settled() below).
        if (going && t >= 1) { if (p) expect([tag, id, near(p.opacity, 0), p.inert, p.disabled, p.exposed]).toEqual([tag, id, true, true, true, false]); continue; }
        expect([tag, id, 'drawn while it fades', !!p]).toEqual([tag, id, 'drawn while it fades', true]);
        if (!p) continue;
        expect([tag, id, near(p.opacity, going ? 1 - t : t), p.scale]).toEqual([tag, id, true, 1]);
        if (going) expect([tag, id, p.inert, p.disabled, p.exposed]).toEqual([tag, id, true, true, false]);
        if (coming && t > 0) expect([tag, id, p.inert, p.exposed]).toEqual([tag, id, false, true]);
        // A project that steps back or returns keeps its dots where they are while it fades.
        if (OUTER_KEYS.includes(id) && t < 1) { if (!firstDots.has(id)) firstDots.set(id, r.dots(id)); else expect([tag, id, r.dots(id)]).toEqual([tag, id, firstDots.get(id)]); }
      }
      // A place that leaves the map (a project's lanes on close, a lane left out or folded) cannot be pressed on its way out.
      if (t === 0.5) for (const id of Object.keys(A)) if (!B[id]) {
        const p = r.read(id);
        if (p) expect([tag, id, p.inert, p.exposed]).toEqual([tag, id, true, false]);
      }
    }
    r.end();
    settled(r, target, width, `${tag0} end`);
    // A shown lane on the map still opens its page.
    const lane = ['rings-lane-q7', 'rings-lane-q5', 'rings-lane-wx'].find(id => { const p = r.read(id); return p && p.exposed && !p.disabled; });
    expect([tag0, !!lane]).toEqual([tag0, true]);
    fireEvent.press(r.view.getByTestId(`lanes-map-lane-${lane}`)); await act(async () => {});
    expect([tag0, r.readShow.mock.calls.some(call => call[0] === lane)]).toEqual([tag0, true]);
    r.view.unmount(); jest.restoreAllMocks();
    // Cut off halfway and sent elsewhere, the map still ends whole.
    const cut = ringsSetup(width); await act(async () => {});
    if (from) { cut.press(from); cut.to(1); cut.end(); }
    cut.press(target); cut.to(0.5);
    const next = target ? '' : from;
    cut.press(next); cut.to(0.5); cut.to(1); cut.end();
    settled(cut, next, width, `${tag0} cut off to ${next || 'closed'}`);
    cut.view.unmount(); jest.restoreAllMocks();
  }
  // Pairs a press cannot reach: the target project is stepped back, or folded into +N, in the state the move would start from.
  expect(skipped.sort()).toEqual(['402 rings-pa -> rings-pq', '402 rings-pa -> rings-pr', '402 rings-pb -> rings-pq', '402 rings-pb -> rings-pr', '402 rings-pq -> rings-pr']);
}, 600000);
test('rings: with reduced motion an opened inner project draws its stepped-back places not at all', async () => {
  (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValue(true);
  // At 402, where places still step back; at 440 none does.
  const { Dimensions } = jest.requireActual('react-native') as typeof import('react-native');
  jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 402, height: 956, scale: 3, fontScale: 1 });
  const fixture = lanesRingsFixture(Date.parse('2026-12-20T12:00:00Z')), state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0} onChat={jest.fn()} onClose={jest.fn()} readShow={jest.fn(async (id: string) => fixture.shows[id])} />);
  await act(async () => {});
  for (const key of INNER_KEYS) {
    fireEvent.press(view.getByTestId(`lanes-map-project-${key}`));
    const hidden = { includeHiddenElements: true };
    expect(BACK[402][key].length).toBeGreaterThan(0);
    for (const id of BACK[402][key]) if (!id.startsWith('+')) expect([id, view.queryByTestId(`lanes-map-lane-${id}`, hidden) ?? view.queryByTestId(`lanes-map-project-${id}`, hidden)]).toEqual([id, null]);
  }
  jest.restoreAllMocks();
});
test('rings: at 440 opening one inner project, then the other, then closing keeps every outer place and +N of the closed map drawn whole, where it stands, pressable and exposed, at every point of each move', async () => {
  const r = ringsSetup(440); await act(async () => {});
  const outer = [...r.closed].filter(([, p]) => p.ring === 'out');
  expect(outer.length).toBeGreaterThan(4);
  for (const key of ['rings-pa', 'rings-pb', '']) {
    r.press(key);
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      r.to(t);
      for (const [id, at] of outer) {
        const p = r.read(id), tag = `${key || 'closed'} ${id} at ${t}`;
        expect([tag, !!p]).toEqual([tag, true]);
        expect([tag, near(p!.x, at.x), near(p!.y, at.y), p!.scale, near(p!.opacity, 1), p!.inert, p!.disabled, p!.exposed]).toEqual([tag, true, true, 1, true, false, false, true]);
      }
    }
    r.end();
    settled(r, key, 440, `${key || 'closed'} end`);
  }
  r.view.unmount(); jest.restoreAllMocks();
});

/* The map sets its end state itself (desk, 2026-12-23: "prefer a map that sets its end state itself over one that trusts the animation driver
   to finish"). Here the driver never reports progress and never calls back unless a test says so; the map's own timer must end each move. */
const AFTER_MOVE = 460 + 400, WITHIN_MOVE = 400;
const later = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
/** Every element of the map whose style, opacity or label opacity is fed by one of `roots` (any Animated value when `roots` is 'any'). */
function fedByMoves(r: ReturnType<typeof ringsSetup>, roots: Set<unknown> | 'any') {
  const fed = (v: unknown, depth = 0): boolean => {
    if (!v || typeof v !== 'object' || depth > 6 || React.isValidElement(v)) return false;
    if (typeof (v as { __getValue?: unknown }).__getValue === 'function') {
      let n = v as { _parent?: unknown }; while (n._parent) n = n._parent as { _parent?: unknown };
      return roots === 'any' || roots.has(n);
    }
    return Array.isArray(v) ? v.some(x => fed(x, depth + 1)) : Object.values(v).some(x => fed(x, depth + 1));
  };
  const map = r.view.UNSAFE_root.findAll(n => n.props.testID === 'lanes-constellation')[0];
  return map.findAll(n => ['style', 'opacity', 'labelOpacity'].some(k => fed(n.props[k])))
    .map(n => n.props.testID ?? (typeof n.type === 'string' ? n.type : (n.type as { displayName?: string; name?: string }).displayName ?? (n.type as { name?: string }).name));
}
/** The map at rest in `key`'s state: nothing fed by a move, every place of that state drawn whole at its place, pressable and exposed, and
    nothing else drawn or exposed (stepped-back places, places left out, a closed project's lanes). Names, arcs, links and dots likewise. */
function endState(r: ReturnType<typeof ringsSetup>, key: string, tag: string, roots: Set<unknown> | 'any' = new Set(r.moves.map(m => m.value))) {
  const s = r.states(), B = s.at[key] ?? s.at[''], plan = s.plans[key] ?? s.plans[''], back = new Set(s.back[key] ?? []);
  expect([tag, r.view.getByTestId('lanes-map-open').props.accessibilityValue.text]).toEqual([tag, key]);
  const shown = new Set<string>();
  for (const id of [...r.ids, '+busy', '+quiet']) {
    const chip = id.startsWith('+') ? plan.outer.find(o => o.kind === 'more' && `+${o.tone}` === id) : undefined;
    const p = r.read(id), on = (id.startsWith('+') ? !!chip : !!B[id]) && !back.has(id);
    if (!on) { expect([tag, id, p]).toEqual([tag, id, null]); continue; }
    shown.add(id);
    expect([tag, id, 'drawn', !!p]).toEqual([tag, id, 'drawn', true]);
    if (!p) continue;
    expect([tag, id, p.scale, near(p.opacity, 1), p.inert, p.disabled, p.exposed]).toEqual([tag, id, 1, true, false, false, true]);
    if (!chip) expect([tag, id, near(p.x, plan.cx + B[id].x), near(p.y, plan.cy + B[id].y)]).toEqual([tag, id, true, true]);
    else if (!key || INNER_KEYS.includes(key)) { const at = r.closed.get(id); if (at) expect([tag, id, near(p.x, at.x), near(p.y, at.y)]).toEqual([tag, id, true, true]); }
    if (!chip && B[id].node.entry.project && !B[id].node.group) expect([tag, id, 'dots', r.dots(id).length]).toEqual([tag, id, 'dots', (s.dots[id] ?? []).length]);
  }
  // Only the open project has a name and a lit arc, drawn whole; every link belongs to a place drawn now and is drawn whole.
  const names = r.view.queryAllByTestId('lanes-map-project-name', hiddenToo).map(n => [n.props.children, StyleSheet.flatten(n.props.style).opacity ?? 1]);
  expect([tag, names]).toEqual([tag, key && s.names[key] ? [[s.names[key].title, 1]] : []]);
  expect([tag, 'arcs', r.view.queryAllByTestId('lanes-map-project-arc', hiddenToo).length <= (key ? 1 : 0)]).toEqual([tag, 'arcs', true]);
  for (const link of r.view.queryAllByTestId(/^lanes-map-link-(?!end-|stroke-)/, hiddenToo)) {
    const id = String(link.props.testID).replace(/^lanes-map-link-(stub-)?/, ''), wrap = link.parent;
    expect([tag, 'link', id, shown.has(id), StyleSheet.flatten(wrap?.props.style)?.opacity ?? 1]).toEqual([tag, 'link', id, true, 1]);
  }
  expect([tag, 'fed by a move', fedByMoves(r, roots)]).toEqual([tag, 'fed by a move', []]);
}
function settleSetup(width: number, options: Parameters<typeof ringsSetup>[1] = {}) {
  jest.useFakeTimers();
  return ringsSetup(width, options);
}
const pressStep = (r: ReturnType<typeof ringsSetup>, step: string) =>
  fireEvent.press(step === 'hub' ? r.view.getByTestId('lanes-map-assistant') : step === 'background' ? r.view.getByTestId('lanes-map-open') : r.view.getByTestId(`lanes-map-project-${step}`));
describe('settle', () => {
  afterEach(() => { jest.useRealTimers(); });
  test('settle: with a driver that never reports, every move ends by the map\'s own timer in exactly its end state', async () => {
    // The first walk is the sequence that stuck on the simulator on 2026-12-23 (closed, Atlas, Beacon, Atlas, close by background).
    const walks = [['rings-pa', 'rings-pb', 'rings-pa', 'background'], ['rings-pb', 'background', 'rings-pa', 'hub', 'rings-pb', 'hub'],
      ['rings-pq', 'background', 'rings-pq', 'rings-pa', 'hub'], ['rings-pr', 'rings-pq', 'background', 'rings-pr', 'rings-pb', 'background']];
    for (const width of [440, 402]) for (const walk of walks) {
      const r = settleSetup(width); await act(async () => {});
      endState(r, '', `${width} start`);
      let open = '';
      for (const [i, step] of walk.entries()) {
        const tag = `${width} ${walk.slice(0, i + 1).join(' > ')}`;
        open = step === 'hub' || step === 'background' || step === open ? '' : step;
        pressStep(r, step);
        await later(AFTER_MOVE);
        expect([tag, r.moves.length]).toEqual([tag, i + 1]);
        endState(r, open, tag);
      }
      r.view.unmount(); jest.restoreAllMocks(); jest.useRealTimers();
    }
  }, 600000);
  test('settle: a move replaced halfway settles to the new target only, and the first move\'s timer and late callback do nothing', async () => {
    const r = settleSetup(440); await act(async () => {});
    r.press('rings-pa'); await later(230);
    r.press('rings-pb'); await later(WITHIN_MOVE);
    // The first move's time is over, the second's is not: the map is still moving to Beacon, and Atlas's lanes are on their way out.
    const atlas = Object.keys(r.states().at['rings-pa']).filter(id => r.states().at['rings-pa'][id].node.group === 'rings-pa');
    const still = () => {
      expect(r.view.getByTestId('lanes-map-open').props.accessibilityValue.text).toBe('rings-pb');
      expect(fedByMoves(r, new Set([r.moves[1].value])).length).toBeGreaterThan(0);
      for (const id of atlas) { const p = r.read(id); if (p) expect([id, p.exposed]).toEqual([id, false]); }
    };
    expect(atlas.length).toBeGreaterThan(0);
    still();
    act(() => { r.moves[0].done?.({ finished: false }); }); still();
    act(() => { r.moves[0].done?.({ finished: true }); }); still();
    await later(AFTER_MOVE);
    endState(r, 'rings-pb', 'replaced');
  });
  test('settle: the driver\'s callback ends a move at once, finished or not, and the timer after it changes nothing', async () => {
    const r = settleSetup(440); await act(async () => {});
    r.press('rings-pa'); await later(100); r.end(true);
    endState(r, 'rings-pa', 'callback finished');
    await later(AFTER_MOVE); endState(r, 'rings-pa', 'callback finished, timer after');
    r.press('rings-pb'); await later(100); r.end(false);
    endState(r, 'rings-pb', 'callback not finished');
    await later(AFTER_MOVE); endState(r, 'rings-pb', 'callback not finished, timer after');
  });
  test('settle: each move drives its own value from 0 and the map never sets a value of a move', async () => {
    const r = settleSetup(440); await act(async () => {});
    const set = jest.spyOn(Animated.Value.prototype, 'setValue');
    r.press('rings-pa'); await later(AFTER_MOVE);
    r.press('rings-pb'); await later(200);
    r.press(''); await later(AFTER_MOVE);
    expect(r.moves.map(m => m.startedAt)).toEqual([0, 0, 0]);
    expect(new Set(r.moves.map(m => m.value)).size).toBe(3);
    const values = new Set<unknown>(r.moves.map(m => m.value));
    expect(set.mock.contexts.filter(c => values.has(c)).length).toBe(0);
  });
  test('settle: with reduced motion each press sets the end state at once, with no move at all', async () => {
    const r = settleSetup(440, { reduce: true }); await act(async () => {});
    for (const [i, step] of ['rings-pa', 'rings-pb', 'background', 'rings-pq', 'hub'].entries()) {
      pressStep(r, step);
      expect(r.moves.length).toBe(0);
      endState(r, ['rings-pa', 'rings-pb', '', 'rings-pq', ''][i], `reduced ${step}`, 'any');
    }
  });
  test('settle: a lane outside the open project closes it, opens its own page and lends its ring to the flight, though the press starts a move', async () => {
    // Mocked views take their native methods from MockNativeMethods; each call's context is the view it measured.
    const measure = jest.requireActual('react-native/jest/MockNativeMethods').default.measureInWindow as jest.Mock;
    measure.mockImplementation((done: (x: number, y: number, w: number, h: number) => void) => done(12, 34, 30, 30));
    const measured = (testID: string) => measure.mock.contexts.filter(c => (c as { props?: { testID?: string } } | undefined)?.props?.testID === testID).length;
    try {
      const r = settleSetup(440); await act(async () => {});
      r.press('rings-pa'); await later(AFTER_MOVE); endState(r, 'rings-pa', 'open');
      const A = r.states().at['rings-pa'], back = new Set(r.states().back['rings-pa'] ?? []);
      const lane = Object.keys(A).find(id => A[id].ring === 'out' && !A[id].node.group && !back.has(id) && r.view.queryByTestId(`lanes-map-lane-${id}`));
      expect(lane).toBeTruthy();
      measure.mockClear();
      fireEvent.press(r.view.getByTestId(`lanes-map-lane-${lane}`)); await act(async () => {});
      expect(measured(`lanes-map-lane-${lane}`)).toBe(1);
      expect(r.readShow.mock.calls.some(call => call[0] === lane)).toBe(true);
      expect(r.view.getByTestId('lanes-map-open', hiddenToo).props.accessibilityValue.text).toBe('');
      await later(AFTER_MOVE);
      fireEvent.press(r.view.getByLabelText('Back')); await act(async () => {}); await later(1000);
      endState(r, '', 'back from the lane');
    } finally { measure.mockReset(); }
  });
  test('settle: a still outer place is drawn in a view of its own at rest, during a move and at rest again', async () => {
    // The stuck close came from a place's view kept from one move into rest. A place that neither moves nor fades still gets a new view
    // when a move starts and when it ends; the instance of its mocked native view tells them apart.
    const r = settleSetup(440); await act(async () => {});
    const back = new Set(r.states().back['rings-pa'] ?? []);
    const id = [...r.closed].find(([k, at]) => at.ring === 'out' && !back.has(k) && !!r.view.queryByTestId(`lanes-map-lane-${k}`))?.[0];
    expect(id).toBeTruthy();
    const view = () => r.view.UNSAFE_root.find(n => n.props.testID === `lanes-map-lane-${id}` && !!n.instance).instance;
    const rest = view();
    r.press('rings-pa'); await later(WITHIN_MOVE);
    expect(fedByMoves(r, new Set([r.moves[0].value])).length).toBeGreaterThan(0);
    const moving = view();
    await later(AFTER_MOVE); endState(r, 'rings-pa', 'open');
    const again = view();
    expect(r.read(id!)).toMatchObject({ x: r.closed.get(id!)!.x, y: r.closed.get(id!)!.y, scale: 1 });
    expect(new Set([rest, moving, again]).size).toBe(3);
  });
  test('settle: a finger down on the map when a move ends keeps its press, and a finger that never lifts still lets the move end', async () => {
    // On the device a view unmounted under a finger gets no release, so its press is lost. Here the press arrives only if the view the
    // finger went down on is still the mounted one when it lifts. React Native gives the responder's release before the touch end, in one
    // native event, so the touch end reaches the map before the press's own move has replaced the view: here it goes to the map itself.
    const r = settleSetup(440); await act(async () => {});
    const view = (testID: string) => r.view.UNSAFE_root.find(n => n.props.testID === testID && !!n.instance).instance;
    const touch = { nativeEvent: { identifier: 1, touches: [{ identifier: 1 }], changedTouches: [{ identifier: 1 }] } };
    const hold = (testID: string) => {
      const el = r.view.getByTestId(testID), down = view(testID); fireEvent(el, 'touchStart', touch);
      return () => { const kept = view(testID) === down; if (kept) { fireEvent.press(el); fireEvent(r.view.getByTestId('lanes-map-open'), 'touchEnd', touch); } return kept; };
    };
    r.press('rings-pa'); await later(400);
    const lift = hold('lanes-map-project-rings-pb'); await later(700);
    expect(['press kept', lift()]).toEqual(['press kept', true]);
    await later(AFTER_MOVE); endState(r, 'rings-pb', 'held press');
    // A finger that never lifts: the end waits for it, and comes anyway 1500 ms after the move's own end; the next move ends as usual.
    const back = new Set(r.states().back['rings-pa'] ?? []);
    const id = [...r.closed].find(([k, at]) => at.ring === 'out' && !back.has(k) && !!r.view.queryByTestId(`lanes-map-lane-${k}`))?.[0];
    r.press('rings-pa'); await later(400); hold(`lanes-map-lane-${id}`); await later(AFTER_MOVE);
    expect(['waiting', fedByMoves(r, new Set([r.moves.at(-1)!.value])).length > 0]).toEqual(['waiting', true]);
    await later(1500); endState(r, 'rings-pa', 'finger never lifts');
    r.press(''); await later(AFTER_MOVE); endState(r, '', 'the move after the cap');
  });
  // The events that let a held end go: a touch end before the press in one native event, a touch cancel, and the device's own shape
  // of a lift (the lifted finger only in changedTouches).
  const touchOf = (touches: number[], changed: number[]) =>
    ({ nativeEvent: { identifier: changed[0], touches: touches.map(identifier => ({ identifier })), changedTouches: changed.map(identifier => ({ identifier })) } });
  const heldEnd = async () => {
    const r = settleSetup(440); await act(async () => {});
    r.press('rings-pa'); await later(400);
    const el = r.view.getByTestId('lanes-map-project-rings-pb'); fireEvent(el, 'touchStart', touchOf([1], [1])); await later(AFTER_MOVE);
    expect(['waiting', fedByMoves(r, new Set([r.moves.at(-1)!.value])).length > 0]).toEqual(['waiting', true]);
    return { r, el };
  };
  test('settle: a touch end that reaches the map before the press, in one act, still lets the press land', async () => {
    const { r, el } = await heldEnd();
    act(() => { fireEvent(r.view.getByTestId('lanes-map-open'), 'touchEnd', touchOf([1], [1])); fireEvent.press(el); });
    await later(AFTER_MOVE); endState(r, 'rings-pb', 'touch end, then press');
  });
  test('settle: a touch cancel lets a held end go at once, with no press', async () => {
    const { r } = await heldEnd();
    fireEvent(r.view.getByTestId('lanes-map-open'), 'touchCancel', touchOf([1], [1])); await later(0);
    endState(r, 'rings-pa', 'touch cancel');
  });
  test('settle: a lift with no touches left and the finger in changedTouches lets a held end go at once', async () => {
    const { r } = await heldEnd();
    fireEvent(r.view.getByTestId('lanes-map-open'), 'touchEnd', touchOf([], [1])); await later(0);
    endState(r, 'rings-pa', 'touches empty');
  });
});

test('making room for inner captions hides only the outer text until close', async () => {
  const r = ringsSetup(440, { reduce: true });
  await act(async () => {});
  const key = INNER_KEYS[0], id = 'rings-lane-q0';
  const target = r.states().at[key][id];
  expect(target.ring).toBe('out');
  target.hideLabel = true;
  const label = () => r.view.queryByTestId('lanes-map-label-' + id);
  const button = () => r.view.getByTestId('lanes-map-lane-' + id);
  const name = button().props.accessibilityLabel;
  expect(label()).toBeTruthy();
  r.press(key);
  expect(label()).toBeNull();
  expect(button().props.accessibilityLabel).toBe(name);
  expect(r.read(id)).toMatchObject({ disabled: false, exposed: true });
  r.press('');
  expect(label()).toBeTruthy();
});

test('the planner receives native line measurements for opened lanes', async () => {
  const r = ringsSetup(440, { reduce: true });
  await act(async () => {});
  const key = INNER_KEYS[0];
  r.press(key);
  const id = Object.keys(r.states().at[key]).find(id => r.states().at[key][id].node.group === key)!;
  const label = r.view.getByTestId('lanes-map-label-' + id);
  const title = within(label).getByText(r.states().at[key][id].node.title);
  fireEvent(title, 'textLayout', { nativeEvent: { lines: [
    { width: 51, height: 14, y: 0 }, { width: 27, height: 14, y: 14 },
  ] } });
  const measured = (lanesMapStates as jest.Mock).mock.calls.at(-1)[2];
  expect(measured.project).toBe(key);
  expect(measured.boxes[id]).toEqual([[-30.5, 27, 30.5, 41], [-18.5, 41, 18.5, 55]]);
});
