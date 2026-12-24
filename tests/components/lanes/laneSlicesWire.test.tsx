jest.setTimeout(30_000);
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined), clear: jest.fn(async () => undefined),
  },
}));
jest.mock('expo-notifications', () => ({}));
jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('../../../src/config/pentacle', () => ({ getDefaultPentacleWsUrl: () => 'ws://default.example/ws' }));
jest.mock('../../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('../../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../../src/components/questions/QuestionDeckCard', () => {
  const React = require('react'); const { Text } = require('react-native');
  return function Question({ laneId }: { laneId?: string }) { return <Text testID="lane-question">Question for {laneId}</Text>; };
});
import React from 'react';
import { AccessibilityInfo } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { applyWorkLanesInventory, initialPentacleStreamState } from 'pentacle-chat-core';
import LanesOverlay from '../../../src/components/lanes/LanesOverlay';
import * as stream from '../../../src/services/pentacleStream';
import { selectLaneCardViewModels } from '../../../src/services/workLanes';
import { readableLanesFixture, SLICED_LANE_ID } from '../../../src/harness/readableLanesFixture';

class MockWebSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  static instances: MockWebSocket[] = [];
  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data?: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event?: { code?: number }) => void) | null = null;
  constructor(public url: string) { MockWebSocket.instances.push(this); }
  send(message: string) { this.sent.push(message); }
  close() { this.readyState = MockWebSocket.CLOSED; this.onclose?.({ code: 1000 }); }
  open() { this.readyState = MockWebSocket.OPEN; this.onopen?.(); }
  message(payload: unknown) { this.onmessage?.({ data: JSON.stringify(payload) }); }
}

let cleanup = () => {};
afterEach(() => { cleanup(); cleanup = () => {}; jest.restoreAllMocks(); });

/** A connected stream on the mock socket and the lane overlay reading through the real requestWorkLaneShow. */
function openSlicedLane() {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  global.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  jest.useFakeTimers();
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  const socket = MockWebSocket.instances.at(-1)!;
  socket.open();
  socket.message({ type: 'snapshot', sessions: [], events: [] });
  jest.useRealTimers();
  // The socket's timers were made fake: closing the stream leaves nothing running after the test.
  cleanup = () => { unsubscribe(); socket.close(); };
  const fixture = readableLanesFixture('slices');
  const state = applyWorkLanesInventory(initialPentacleStreamState, fixture.inventory);
  const view = render(<LanesOverlay lanes={selectLaneCardViewModels(state)} inventory={state.workLanes} assistantName="Assistant" connected updates={[]} top={0} bottom={0}
    onChat={jest.fn()} onClose={jest.fn()} readShow={stream.requestWorkLaneShow} />);
  fireEvent.press(view.getByTestId(`lane-row-${SLICED_LANE_ID}`));
  const requests = () => socket.sent.map(frame => JSON.parse(frame)).filter(frame => frame.type === 'work_lanes.show');
  const { slices, ...show } = fixture.shows[SLICED_LANE_ID];
  return { socket, view, requests, show, slices: slices! };
}

test('a raw reply with slices reaches the lane screen through the parser and the hook as closed headings', async () => {
  const { socket, view, requests, show, slices } = openSlicedLane();
  await act(async () => {});
  const request = requests().at(-1);
  expect(request).toMatchObject({ lane_id: SLICED_LANE_ID, members_limit: 32, with_slices: true });
  expect(request).not.toHaveProperty('members_after');
  expect(request).not.toHaveProperty('goal_id');
  await act(async () => {
    socket.message({ ...show, type: 'work_lanes.show.ok', request_id: request.request_id, lane: { lane_id: SLICED_LANE_ID },
      slices: slices.slices.map(slice => ({ lane_id: SLICED_LANE_ID, ...slice })), slice_links: Object.fromEntries(slices.links) });
  });
  const heads = view.getAllByTestId(/^slice-head-/).map(node => node.props.testID);
  expect(heads).toEqual(['slice-head-sl-sample-water', 'slice-head-sl-sample-seed', 'slice-head-sl-sample-shed']);
  expect(view.getByTestId('slice-head-sl-sample-water').props.accessibilityState).toEqual({ expanded: false });
  // The goal classes come through the parser too: the waiting goal keeps its place in the state line.
  expect(view.getAllByTestId(/^slice-head-/).map(node => node.props.accessibilityLabel)).toEqual([
    'Watering rounds, 9 goals, 1 working · 2 in progress · 1 blocked · 1 waiting', 'Seed trays, 3 goals, 1 in progress', 'Tool shed, 2 goals']);
  expect(view.queryByTestId('goal-head-g_slice_003')).toBeNull();
  expect(view.getByTestId('goal-head-g_slice_015')).toBeTruthy();
  view.unmount();
});

test('a raw refusal frame on the first page gives exactly one second request without the option, and the lane draws as today', async () => {
  const { socket, view, requests, show } = openSlicedLane();
  await act(async () => {});
  const first = requests();
  expect(first).toHaveLength(1);
  expect(first[0]).toMatchObject({ lane_id: SLICED_LANE_ID, members_limit: 32, with_slices: true });
  await act(async () => {
    socket.message({ type: 'work_lanes.show.error', request_id: first[0].request_id, error_code: 'work_lane_slice_read_invalid', error: 'slices require a full lane detail read' });
  });
  const second = requests();
  expect(second).toHaveLength(2);
  const { request_id: secondId, ...repeat } = second[1];
  expect(secondId).not.toBe(first[0].request_id);
  expect(repeat).toEqual({ type: 'work_lanes.show', lane_id: SLICED_LANE_ID, members_limit: 32 });
  await act(async () => {
    socket.message({ ...show, type: 'work_lanes.show.ok', request_id: secondId, lane: { lane_id: SLICED_LANE_ID } });
  });
  expect(requests()).toHaveLength(2);
  expect(view.queryByTestId('lanes-detail-retry')).toBeNull();
  expect(view.queryAllByTestId(/^slice-head-/)).toHaveLength(0);
  expect(view.getByTestId('lane-group-working')).toBeTruthy();
  expect(view.getByTestId('goal-head-g_slice_003')).toBeTruthy();
  view.unmount();
});
