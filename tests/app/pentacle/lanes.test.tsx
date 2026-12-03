import { readFileSync } from "fs";
import { join } from "path";
import React from "react";
import { AccessibilityInfo } from 'react-native';
import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import {
  applyWorkLanesInventory,
  initialPentacleStreamState,
  type PentacleStreamState,
} from "pentacle-chat-core";
import LanesRoute from "../../../app/pentacle/lanes";
import { resetChatOpenNavigationIntents } from "../../../src/services/chatOpenNavigationIntent";
import { requestWorkLaneShow } from "../../../src/services/pentacleStream";

const fixture = JSON.parse(
  readFileSync(
    join(
      __dirname,
      "../../../pentacle-chat-core/tests/fixtures/work-lanes-inventory.json",
    ),
    "utf8",
  ),
);
let mockState: PentacleStreamState;

jest.mock("expo-router", () =>
  require("../../helpers/mocks/expoRouter").makeMock(),
);
jest.mock("expo-constants", () =>
  require("../../helpers/stubs/expoConstants.cjs"),
);
jest.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
jest.mock("../../../src/components/questions/QuestionDeckCard", () => () => null);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));
jest.mock("../../../src/services/pentacleStream", () => ({
  usePentacleStreamSelectorWhen: jest.fn((_enabled, selector) =>
    selector(mockState),
  ),
  LANE_HISTORY_PAGE_LIMIT: 60,
  requestLaneHistory: jest.fn(),
  requestWorkLaneShow: jest.fn(),
  selectOptimisticQuestionAnswerIdentities: () => [],
}));

const router = () => require("expo-router").useRouter();

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  resetChatOpenNavigationIntents();
  jest.clearAllMocks();
  mockState = applyWorkLanesInventory(
    { ...initialPentacleStreamState, connected: true, hasHydrated: true },
    fixture.inventory_frame,
  );
  (requestWorkLaneShow as jest.Mock).mockImplementation(async (lane_id: string) => ({ lane_id, projection: null, members: [], updates: [], spec_changes: [], events: [] }));
});
afterEach(() => jest.restoreAllMocks());
test("renders each daemon lane in the grouped home list", async () => {
  render(<LanesRoute />);
  await act(async () => {});
  expect(screen.getAllByTestId(/^lane-row-wl-/).map(row => row.props.testID).sort())
    .toEqual(fixture.expected.order.map((id: string) => `lane-row-${id}`).sort());
});

test("opening a lane uses its detail and does not expose the retired chat action", async () => {
  render(<LanesRoute />);
  fireEvent.press(screen.getByTestId('lane-row-wl-blocked-0001'));
  await act(async () => {});
  expect(requestWorkLaneShow).toHaveBeenCalledWith('wl-blocked-0001', expect.any(Object));
  expect(screen.getByTestId('readable-lane')).toBeTruthy();
  expect(screen.queryByTestId('lane-zoom-open-chat')).toBeNull();
  expect(router().push).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.getByTestId('lane-row-wl-blocked-0001')).toBeTruthy();
});

test("close returns to the previous screen", async () => {
  render(<LanesRoute />);
  await act(async () => {});
  fireEvent.press(screen.getByLabelText("Close lanes"));
  expect(router().back).toHaveBeenCalledTimes(1);
});

test("with no lane inventory the route says so instead of inventing lanes from sessions", async () => {
  mockState = {
    ...initialPentacleStreamState,
    connected: true,
    hasHydrated: true,
    sessions: [
      {
        stream_id: "hostc:codex:one",
        host: "hostc",
        provider: "codex",
        session_name: "one",
        last_event_at: "",
        last_text: "",
        last_kind: "",
        draft: "",
        pending: false,
        working: true,
        online: true,
      },
    ],
  };
  render(<LanesRoute />);
  await act(async () => {});
  expect(screen.getByText("No open lanes")).toBeTruthy();
  expect(screen.queryAllByTestId(/^lane-row-/)).toHaveLength(0);
});

const parkDate = '2026-12-03';
const parkReason = 'Waiting for the next review window';
const fixtureLaneId = 'lane-goals-test';
const fixtureGoalId = (rank: number) => 'g_' + rank.toString(16).padStart(24, '0');

function parkingGoal(rank: number, goalClass: string, parked = false) {
  return {
    goal_id: fixtureGoalId(rank), rank, title: 'Review goal ' + rank,
    state: goalClass === 'q' ? 'not_started' : 'in_progress',
    done: 0, total: 1, moving: goalClass === 'm' ? 1 : 0, blocked: 0, working: goalClass === 'w',
    ...(parked ? { parked_at: parkDate } : {}),
  };
}

function parkingLane(goals: ReturnType<typeof parkingGoal>[], classes: string) {
  return {
    lane_id: fixtureLaneId, title: 'Review workspace', state: 'active', goals, goals_total: goals.length,
    goal_classes: classes + '-', members: [],
  };
}

function setParkingFixture(full: ReturnType<typeof parkingLane>, selectedGoal?: ReturnType<typeof parkingGoal>, members: unknown[] = []) {
  const preview = {
    ...full,
    goals: full.goals.slice(0, 8).map(({ parked_at, ...goal }) => goal),
    goal_classes: full.goal_classes.slice(0, Math.min(full.goals.length, 8)) + '-',
  };
  mockState = applyWorkLanesInventory(
    { ...initialPentacleStreamState, connected: true, hasHydrated: true },
    { lanes: [preview] },
  );
  (requestWorkLaneShow as jest.Mock).mockImplementation(async (id: string, options: { goal_id?: string }) => {
    const { parseWorkLaneShow } = require('pentacle-chat-core') as typeof import('pentacle-chat-core');
    const projection = { ...full, ...(options.goal_id === selectedGoal?.goal_id && selectedGoal
      ? { selected_goal: { ...selectedGoal, parked: { at: parkDate, reason: parkReason } } } : {}) };
    const reply = parseWorkLaneShow({ type: 'work_lanes.show.ok', projection, lane: { lane_id: id }, members });
    if (!reply) throw new Error('Invalid lane-show fixture');
    return reply;
  });
}

test('the mobile lane lists all 65 goals in sent order and renders the parked goal detail with its items', async () => {
  const parked = parkingGoal(0, 'q', true);
  const goals = [...Array.from({ length: 64 }, (_, index) => parkingGoal(index + 1, 'q')), parked];
  setParkingFixture(parkingLane(goals, 'q'.repeat(goals.length)), parked,
    [{ spec_id: 'fixture-review-item', title: 'Review notes', goal_id: parked.goal_id, status: 'backlog' }]);
  render(<LanesRoute />);
  await act(async () => {});
  expect(screen.queryByText(/Parked 2026-12-03/)).toBeNull();
  fireEvent.press(screen.getByTestId('lane-row-' + fixtureLaneId));
  await act(async () => {});
  expect(screen.getAllByTestId(/^road-stop-/).map(node => node.props.testID))
    .toEqual(goals.map(goal => 'road-stop-' + goal.goal_id));
  expect(screen.getByTestId('stop-word-' + parked.goal_id)).toHaveTextContent('Parked ' + parkDate);
  expect(screen.getByTestId('stop-word-' + goals[0].goal_id)).not.toHaveTextContent('Parked');
  fireEvent.press(screen.getByTestId('goal-head-' + parked.goal_id));
  await act(async () => {});
  expect(screen.getByText('Parked ' + parkDate + ' · ' + parkReason)).toBeTruthy();
  expect(screen.getByText('Review notes')).toBeTruthy();
});

test.each([
  ['www', [1, 2, 0], [1, 2], [1, 2]],
  ['mw', [1, 0], [1, 0], [0, 1]],
  ['qq', [1, 0], [1], []],
  ['q', [0], [0], []],
])('mobile activity picks retain their grouping for goal classes %s', async (classes, ranks, home, leads) => {
  const goals = ranks.map((rank, index) => parkingGoal(rank, classes[index], rank === 0));
  setParkingFixture(parkingLane(goals, classes));
  render(<LanesRoute />);
  await act(async () => {});
  expect(screen.getAllByTestId(/^lane-goal-line-/).map(node => node.props.testID))
    .toEqual(home.map(rank => 'lane-goal-line-' + fixtureLaneId + '-' + fixtureGoalId(rank)));
  fireEvent.press(screen.getByTestId('lane-row-' + fixtureLaneId));
  await act(async () => {});
  for (const goal of goals) {
    const expanded = within(screen.getByTestId('road-stop-' + goal.goal_id)).queryByText('0/1') !== null;
    expect(expanded).toBe(leads.includes(goal.rank));
  }
});
