import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('../src/services/pentacleStream', () => ({
  ...jest.requireActual('../src/services/pentacleStream'),
  usePentacleStreamActions: () => ({}),
  usePentacleStreamSelector: (selector: (state: any) => unknown) => selector({ sessions: [], notifications: [] }),
  usePentacleStreamSelectorWhen: (_enabled: boolean, selector: (state: any) => unknown) => selector({ sessions: [], notifications: [] }),
}));

const { applyWorkLanesInventory, initialPentacleStreamState } = require('pentacle-chat-core');
const { readableLanesFixture } = require('../src/harness/readableLanesFixture');
const { selectLaneCardViewModels } = require('../src/services/workLanes');
const LanesOverlay = require('../src/components/lanes/LanesOverlay').default;

const flush = () => act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); });
const title = () => screen.getByTestId('readable-header-title').props.children;

function setup() {
  const fixture = readableLanesFixture('full');
  const found = fixture.inventory.lanes.flatMap((lane: any) => (fixture.shows[lane.lane_id]?.members ?? [])
    .filter((member: any) => member.goal_id && member.status !== 'deprecated' && member.terminal !== 'deprecated')
    .map((member: any) => ({ lane, member })))[0];
  const projected = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const props = { lanes: selectLaneCardViewModels(projected), inventory: projected.workLanes, assistantName: 'Assistant', connected: true,
    updates: [], top: 0, bottom: 0, onChat: jest.fn(), onClose: jest.fn(), readShow: jest.fn(async (id: string) => fixture.shows[id]) };
  return { ...found, props };
}
const back = async () => { fireEvent.press(screen.getAllByTestId('lanes-back').at(-1)!); await flush(); };

test('a link into a spec opens its lane, goal and spec once, and Back walks out of them', async () => {
  const { lane, member, props } = setup();
  const target = { laneId: lane.lane_id, goalId: member.goal_id, specId: member.spec_id };
  const view = render(<LanesOverlay {...props} target={target} />);
  await flush();
  expect(screen.getAllByText(member.title || member.spec_id).length).toBeGreaterThan(0);
  await back();
  await back();
  expect(screen.getAllByText(lane.title).length).toBeGreaterThan(0);
  await back();
  expect(screen.queryAllByTestId('lanes-back')).toHaveLength(0);
  view.rerender(<LanesOverlay {...props} target={{ ...target }} />);
  await flush();
  expect(screen.queryAllByTestId('lanes-back')).toHaveLength(0);
});

test('a link to a lane opens its screen, and one to a lane that is not listed stays home', async () => {
  const { lane, props } = setup();
  const view = render(<LanesOverlay {...props} target={{ laneId: lane.lane_id }} />);
  await flush();
  expect(screen.getAllByTestId('lanes-back')).toHaveLength(1);
  expect(screen.getAllByText(lane.title).length).toBeGreaterThan(0);
  view.unmount();
  render(<LanesOverlay {...props} target={{ laneId: 'not-listed' }} />);
  await flush();
  expect(screen.queryAllByTestId('lanes-back')).toHaveLength(0);
});
