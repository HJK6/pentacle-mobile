import React from 'react';
import { Platform } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import DashboardsScreen from '../../../app/(tabs)/dashboards';
import { DASHBOARD_ORDER, DASHBOARD_REGISTRY } from '../../../src/features/dashboards/dashboardRegistry';
import { dashboardHubClient } from '../../../src/features/dashboards/dashboardHubClient';
import { loadDashboardHubRuntime } from '../../../src/features/dashboards/dashboardHubRuntime';

jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('../../../src/features/dashboards/useDashboardsStream', () => ({ useDashboardsStream: () => ({ deck: [], connected: true }) }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('expo-router', () => require('../../helpers/mocks/expoRouter').makeMock());
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../../../src/components/Starfield', () => () => null);
jest.mock('../../../src/services/mobileTabsTelemetry', () => ({ logFocusedTab: jest.fn() }));
jest.mock('../../../src/features/dashboards/dashboardHubRuntime', () => ({
  loadDashboardHubRuntime: jest.fn(async () => ({ url: 'wss://hub.example.invalid', deviceToken: 'synthetic' })),
}));

// RefreshControl renders without props in the test renderer; read it from the ScrollView.
const refreshControl = () => screen.getByTestId('dashboards-scroll').props.refreshControl.props;

describe('Dashboards tab with no current boards', () => {
  let connect: jest.SpyInstance;
  let refresh: jest.SpyInstance;
  beforeEach(() => {
    connect = jest.spyOn(dashboardHubClient, 'connect').mockImplementation(() => undefined);
    refresh = jest.spyOn(dashboardHubClient, 'refresh').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('lists no retired hub boards', () => {
    expect(DASHBOARD_ORDER).toEqual([]);
    expect(Object.keys(DASHBOARD_REGISTRY)).toEqual([]);
  });

  it('iPhone lists only the Design row: no empty state, no Foreclosure/Business/Testing, no connection label', () => {
    expect(Platform.OS).toBe('ios');
    render(<DashboardsScreen />);
    expect(screen.getByTestId('dashboard-selector-design')).toHaveTextContent('Design');
    expect(screen.queryByTestId('dashboards-empty')).toBeNull();
    expect(screen.queryByText('No dashboards yet')).toBeNull();
    for (const label of ['Foreclosure', 'Business', 'Testing', 'DISCONNECTED', 'CONNECTED']) {
      expect(screen.queryByText(label)).toBeNull();
    }
  });

  it('non-iPhone shows a clean empty state: no selector, no Foreclosure/Business/Testing, no connection label', () => {
    const platform = jest.replaceProperty(Platform, 'OS', 'web');
    try {
      render(<DashboardsScreen />);
      expect(screen.getByTestId('dashboards-empty')).toBeTruthy();
      expect(screen.getByText('No dashboards yet')).toBeTruthy();
      expect(screen.queryByTestId('dashboard-selector')).toBeNull();
      for (const label of ['Foreclosure', 'Business', 'Testing', 'DISCONNECTED', 'CONNECTED']) {
        expect(screen.queryByText(label)).toBeNull();
      }
    } finally { platform.restore(); }
  });

  it('never loads the hub runtime, connects or refreshes while empty', async () => {
    render(<DashboardsScreen />);
    await Promise.resolve();
    expect(loadDashboardHubRuntime).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('pull-to-refresh on the empty tab settles without refreshing the hub', () => {
    jest.useFakeTimers();
    try {
      render(<DashboardsScreen />);
      act(() => refreshControl().onRefresh());
      expect(refreshControl().refreshing).toBe(true);
      act(() => { jest.advanceTimersByTime(350); });
      expect(refreshControl().refreshing).toBe(false);
      expect(refresh).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('signed-in dashboard choices', () => {
  const stream = require('../../../src/services/pentacleStream') as typeof import('../../../src/services/pentacleStream');
  afterEach(() => { stream.__resetPentacleStreamForTests(); });
  it('hides Design for just the named phone and leaves other lists unchanged', () => {
    stream.__handlePentacleStreamMessageForTests({
      type: 'snapshot', sessions: [], events: [],
      home_profile: { name: 'Brook', primary: false, hidden_boards: ['design'] },
    });
    const page = render(<DashboardsScreen />);
    expect(screen.queryByTestId('dashboard-selector-design')).toBeNull();
    expect(screen.queryByTestId('dashboard-manage')).toBeNull();
    page.unmount();
    stream.__resetPentacleStreamForTests();
    stream.__handlePentacleStreamMessageForTests({
      type: 'snapshot', sessions: [], events: [],
      home_profile: { name: 'River', primary: true, hidden_boards: [] },
    });
    render(<DashboardsScreen />);
    expect(screen.getByTestId('dashboard-selector-design')).toBeTruthy();
    expect(screen.queryByTestId('dashboard-manage')).toBeNull();
  });
});

describe('live dashboard visibility', () => {
  const stream = require('../../../src/services/pentacleStream') as typeof import('../../../src/services/pentacleStream');
  afterEach(() => { stream.__resetPentacleStreamForTests(); });

  it('applies desk changes to the mounted list without a Manage panel or restart', () => {
    stream.__handlePentacleStreamMessageForTests({
      type: 'snapshot', sessions: [], events: [],
      home_profile: { name: 'Brook', primary: false, hidden_boards: [] },
    });
    render(<DashboardsScreen />);
    expect(screen.getByTestId('dashboard-selector-design')).toBeTruthy();
    const change = (boards_revision: number, hidden_boards: string[]) => act(() => {
      stream.__handlePentacleStreamMessageForTests({
        type: 'dashboard.visibility.changed', boards_revision, hidden_boards,
      });
    });
    change(1, ['design', 'weather']);
    expect(screen.queryByTestId('dashboard-selector-design')).toBeNull();
    expect(screen.getByTestId('dashboards-cards-label')).toHaveTextContent('DASHBOARDS · 0');
    expect(screen.queryByTestId('dashboard-manage')).toBeNull();
    change(2, []);
    change(1, ['design']);
    expect(screen.getByTestId('dashboard-selector-design')).toBeTruthy();
    expect(screen.getByTestId('dashboards-cards-label')).toHaveTextContent('DASHBOARDS · 1');
  });
});
