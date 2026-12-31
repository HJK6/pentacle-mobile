import React from 'react';
import { Linking, Platform, View } from 'react-native';
import { router } from 'expo-router';
import { teeTelemetrySink, type TelemetryPayload } from 'pentacle-chat-core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import DashboardsScreen from '../../../app/(tabs)/dashboards';
import DashboardScreen from '../../../app/pentacle/dashboard/[dashboardId]';
import { DASHBOARD_ORDER, DASHBOARD_REGISTRY, mergeCatalogBoards } from '../../../src/features/dashboards/dashboardRegistry';
import { dashboardHubClient } from '../../../src/features/dashboards/dashboardHubClient';
import { type Catalog, type ReportDescriptor } from '../../../src/features/dashboards/catalogLoader';
import * as assets from '../../../src/services/pentacleAssets';
import fixtures from './fixtures/report_retrieval_cases.json';

let mockPolicy: unknown = null;
let mockFocused = true;
let mockSpec: string | undefined = 'example__dashboard_catalog';
let mockReady = true;
let mockDashboardParams: { dashboardId: string } = { dashboardId: 'design' };
const mockDashboardBack = jest.fn();
jest.mock('../../../src/features/dashboards/useDashboardsStream', () => ({ useDashboardsStream: () => ({ deck: [], connected: true }) }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { get dashboardCatalogSpecId() { return mockSpec; } } } } }));
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useLocalSearchParams: () => mockDashboardParams,
  useRouter: () => ({ back: mockDashboardBack, canGoBack: () => true }),
}));
jest.mock('react-native-webview', () => ({ WebView: require('react-native').View }));
const mockPolicyListeners = new Set<() => void>();
jest.mock('../../../src/services/pentacleStream', () => ({
  useHomeProfile: () => undefined,
  sendPentacleAssetCommand: jest.fn(), subscribePentacleAssetFrames: jest.fn(), getHostedDashboardPolicy: () => mockPolicy,
  subscribeHostedDashboardPolicy: (listener: () => void) => { mockPolicyListeners.add(listener); return () => { mockPolicyListeners.delete(listener); }; },
}));
// The stream's hello, loss or return, heard with the catalog and the connection unchanged.
const setPolicy = (next: unknown) => act(() => { mockPolicy = next; mockPolicyListeners.forEach(listener => listener()); });
jest.mock('../../../src/services/pentacleAssets', () => ({ ...jest.requireActual('../../../src/services/pentacleAssets'), listReportsBySpec: jest.fn(), getReportByOwner: jest.fn() }));
jest.mock('../../../src/components/Starfield', () => () => null);
jest.mock('../../../src/services/mobileTabsTelemetry', () => ({ logFocusedTab: jest.fn() }));
jest.mock('../../../src/utils/harnessRuntime', () => ({ useHarnessReady: () => mockReady, getParam: jest.fn() }));

const list = jest.mocked(assets.listReportsBySpec);
const get = jest.mocked(assets.getReportByOwner);
const catalogSpec = 'example__dashboard_catalog';
const latest = 'example-report-20261007T1300Z';
const reportDescriptor = fixtures.descriptor as ReportDescriptor;
const catalog = (): Catalog => ({ schema_version: 1, catalog_version: '0.2.0+aaaaaaa', package: { repo: 'example/catalog', commit: 'a'.repeat(40) }, requires: { host_api: 1 }, boards: [
  { id: 'example-report', name: 'Example Reports', kind: 'report', report: reportDescriptor },
  { id: 'example-board', name: 'Example Board', kind: 'web-adapter', web: { script: 'web/example-board.js', sha256: 'b'.repeat(64) } },
  { id: 'example-hosted', name: 'Example Hosted', kind: 'hosted-view', hosted: { url: 'https://viewer.example.test/app' } },
] });
let currentCatalog: unknown;
const refresh = () => screen.getByTestId('dashboards-scroll').props.refreshControl.props.onRefresh();
const catalogLists = () => list.mock.calls.filter(([spec]) => spec === catalogSpec);
const reportLists = () => list.mock.calls.filter(([spec]) => spec === reportDescriptor.spec_id);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}

beforeEach(async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  await AsyncStorage.clear();
  mockPolicy = null; mockFocused = true; mockSpec = catalogSpec; mockReady = true;
  currentCatalog = catalog();
  list.mockReset().mockImplementation(async (spec) => spec === catalogSpec
    ? [{ asset_id: 'dashboard-catalog', title: 'Example Catalog', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }]
    : [{ asset_id: latest, title: latest, content_type: 'report', stream_id: 'hostx:example-producer' }]);
  get.mockReset().mockImplementation(async (_owner, id) => id === 'dashboard-catalog'
    ? { asset_id: id, title: 'Example Catalog', content_type: 'dashboard-catalog', body: JSON.stringify(currentCatalog) }
    : { asset_id: id, title: id, content_type: 'report', body: { schema_version: 1, title: 'Example', sections: [{ id: 'example-section', title: 'Example section', blocks: [{ id: 'example-body', type: 'para', runs: [`Synthetic report ${id}.`] }] }] } });
});

afterEach(() => jest.restoreAllMocks());

test('unset config preserves the empty state without catalog, report, or hub calls', async () => {
  mockSpec = undefined;
  const connect = jest.spyOn(dashboardHubClient, 'connect');
  const hubRefresh = jest.spyOn(dashboardHubClient, 'refresh');
  try {
    render(<DashboardsScreen />);
    expect(screen.getByTestId('dashboards-empty-state')).toHaveTextContent('No dashboards yet');
    expect(screen.getByTestId('dashboards-empty-state').props).toMatchObject({ accessible: true, accessibilityLabel: 'No dashboards yet' });
    await act(async () => {});
    expect(list).not.toHaveBeenCalled(); expect(get).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled(); expect(hubRefresh).not.toHaveBeenCalled();
  } finally { connect.mockRestore(); hubRefresh.mockRestore(); }
});

test('catalog report/unsupported entries never connect or poll the retired hub', async () => {
  const connect = jest.spyOn(dashboardHubClient, 'connect');
  const hubRefresh = jest.spyOn(dashboardHubClient, 'refresh');
  try {
    render(<DashboardsScreen />);
    await screen.findByText(`Synthetic report ${latest}.`);
    expect(screen.getByTestId('dashboard-catalog-version')).toHaveTextContent('0.2.0+aaaaaaa');
    // Native contract: idb exposes an identifier only on an accessible element, not on a plain Text.
    expect(screen.getByTestId('dashboard-catalog-version').props).toMatchObject({ accessible: true, accessibilityLabel: '0.2.0+aaaaaaa' });
    expect(catalogLists()).toHaveLength(1); expect(reportLists()).toHaveLength(1);
    expect(get).toHaveBeenCalledWith('local:example-catalog', 'dashboard-catalog', catalogSpec);
    for (const id of ['example-board']) {
      fireEvent.press(screen.getByTestId(`dashboard-selector-${id}`));
      expect(screen.getByTestId(`dashboard-board-unsupported-${id}`)).toHaveTextContent('Unsupported on this client');
      expect(screen.getByTestId(`dashboard-board-unsupported-${id}`).props).toMatchObject({ accessible: true, accessibilityLabel: 'Unsupported on this client' });
    }
    fireEvent.press(screen.getByTestId('dashboard-selector-example-hosted'));
    expect(screen.getByTestId('dashboard-hosted-error')).toHaveTextContent(/configuration/);
    jest.useFakeTimers(); act(() => jest.advanceTimersByTime(600_000));
    expect(catalogLists()).toHaveLength(1); expect(reportLists()).toHaveLength(1);
    expect(connect).not.toHaveBeenCalled(); expect(hubRefresh).not.toHaveBeenCalled();
    expect(screen.queryByText('DISCONNECTED')).toBeNull();
  } finally { connect.mockRestore(); hubRefresh.mockRestore(); }
});

test('focus re-entry and pull each perform one catalog list and one active-report list', async () => {
  const rendered = render(<DashboardsScreen />);
  await screen.findByText(`Synthetic report ${latest}.`);
  mockFocused = false; rendered.rerender(<DashboardsScreen />);
  mockFocused = true; rendered.rerender(<DashboardsScreen />);
  await waitFor(() => expect(reportLists()).toHaveLength(2));
  await screen.findByText(`Synthetic report ${latest}.`);
  act(() => refresh());
  await waitFor(() => expect(reportLists()).toHaveLength(3));
  await screen.findByText(`Synthetic report ${latest}.`);
  expect(catalogLists()).toHaveLength(3);
});

test('catalog content version replacement reconciles a removed selection without restart', async () => {
  render(<DashboardsScreen />);
  await screen.findByText(`Synthetic report ${latest}.`);
  fireEvent.press(screen.getByTestId('dashboard-selector-example-hosted'));
  currentCatalog = { ...catalog(), catalog_version: '0.2.1+bbbbbbb', boards: [catalog().boards[0]] };
  act(() => refresh());
  await waitFor(() => expect(screen.getByTestId('dashboard-catalog-version')).toHaveTextContent('0.2.1+bbbbbbb'));
  await screen.findByText(`Synthetic report ${latest}.`);
  expect(screen.queryByTestId('dashboard-selector-example-hosted')).toBeNull();
  expect(screen.getByTestId('dashboard-selector-example-report').props.accessibilityState.selected).toBe(true);
  expect(reportLists()).toHaveLength(2);
});

test('transport failure keeps validated catalog with unavailable and age badges', async () => {
  render(<DashboardsScreen />);
  await screen.findByText(`Synthetic report ${latest}.`);
  list.mockRejectedValueOnce(new Error('asset_unavailable'));
  act(() => refresh());
  expect(await screen.findByTestId('dashboard-catalog-unavailable')).toHaveTextContent('Dashboard catalog unavailable: asset_unavailable');
  expect(screen.getByTestId('dashboard-catalog-cached')).toHaveTextContent(/^catalog cached \d+s$/);
  await screen.findByText(`Synthetic report ${latest}.`);
});

test('a service that has no catalog yet shows no error, and a catalog that disappears still does', async () => {
  list.mockResolvedValueOnce([]);
  render(<DashboardsScreen />);
  await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
  await act(async () => {});
  expect(screen.queryByTestId('dashboard-catalog-unavailable')).toBeNull();
  act(() => refresh());
  await screen.findByText(`Synthetic report ${latest}.`);
  list.mockResolvedValueOnce([]);
  act(() => refresh());
  expect(await screen.findByTestId('dashboard-catalog-unavailable')).toHaveTextContent('Dashboard catalog unavailable: dashboard-catalog asset not found');
});

test('transport failure without cache shows a visible card and no boards', async () => {
  list.mockRejectedValue(new Error('asset_unavailable'));
  render(<DashboardsScreen />);
  expect(await screen.findByTestId('dashboard-catalog-unavailable')).toHaveTextContent('Dashboard catalog unavailable: asset_unavailable');
  expect(screen.queryByTestId('dashboard-selector')).toBeNull();
  expect(screen.queryByTestId('dashboard-catalog-cached')).toBeNull();
  expect(reportLists()).toHaveLength(0);
});

test.each(['malformed', 'unsupported'])('%s fetch hides cached boards but retains the good cache for a later outage', async (state) => {
  render(<DashboardsScreen />);
  await screen.findByText(`Synthetic report ${latest}.`);
  currentCatalog = state === 'malformed' ? { ...catalog(), unknown: true } : { ...catalog(), requires: { host_api: 3 } };
  act(() => refresh());
  expect(await screen.findByTestId('dashboard-catalog-error')).toHaveTextContent(/^Dashboard catalog unsupported\/malformed:/);
  expect(screen.queryByTestId('dashboard-selector')).toBeNull();
  expect(screen.queryByTestId('dashboard-catalog-cached')).toBeNull();
  list.mockRejectedValueOnce(new Error('asset_unavailable'));
  act(() => refresh());
  await screen.findByTestId('dashboard-catalog-cached');
  await screen.findByText(`Synthetic report ${latest}.`);
  expect(screen.getByTestId('dashboard-catalog-version')).toHaveTextContent('0.2.0+aaaaaaa');
});

test('stale catalog discovery after blur cannot render or start a report request', async () => {
  const pending = deferred<assets.PentacleReport[]>();
  list.mockReturnValueOnce(pending.promise);
  const rendered = render(<DashboardsScreen />);
  mockFocused = false; rendered.rerender(<DashboardsScreen />);
  await act(async () => pending.resolve([{ asset_id: 'dashboard-catalog', title: 'Example', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }]));
  expect(screen.queryByTestId('dashboard-catalog-version')).toBeNull();
  expect(reportLists()).toHaveLength(0);
  mockFocused = true; rendered.rerender(<DashboardsScreen />);
  await screen.findByText(`Synthetic report ${latest}.`);
  expect(reportLists()).toHaveLength(1);
});

test('harness arming completes before reading configured catalog', async () => {
  const prior = process.env.EXPO_PUBLIC_HARNESS;
  process.env.EXPO_PUBLIC_HARNESS = '1'; mockReady = false;
  try {
    const rendered = render(<DashboardsScreen />);
    await act(async () => {});
    expect(list).not.toHaveBeenCalled();
    mockReady = true; rendered.rerender(<DashboardsScreen />);
    await screen.findByText(`Synthetic report ${latest}.`);
    expect(catalogLists()).toHaveLength(1);
  } finally {
    if (prior === undefined) delete process.env.EXPO_PUBLIC_HARNESS; else process.env.EXPO_PUBLIC_HARNESS = prior;
  }
});

test('merge leaves static registration untouched and preserves catalog array order', () => {
  const result = mergeCatalogBoards(catalog());
  expect(DASHBOARD_ORDER).toEqual([]); expect(DASHBOARD_REGISTRY).toEqual({});
  expect(result.order).toEqual(['example-report', 'example-board', 'example-hosted']);
  expect(result.registry['example-report'].hubKey).toBe('');
});

test('registered code is only a lookup; a catalog report with the same id keeps its native renderer', () => {
  const id = 'example-report';
  const definition = { id, hubKey: 'example.static', label: 'Example Static', resolve: () => null, render: () => null };
  DASHBOARD_ORDER.push(id); DASHBOARD_REGISTRY[id] = definition;
  try {
    const result = mergeCatalogBoards(catalog());
    expect(result.order).toEqual([id, 'example-board', 'example-hosted']);
    expect(DASHBOARD_REGISTRY[id]).toBe(definition);
    expect(result.registry[id].catalogBoard).toEqual(catalog().boards[0]);
    expect(result.registry[id].render).not.toBe(definition.render);
    expect(list).not.toHaveBeenCalled(); expect(get).not.toHaveBeenCalled();
  } finally { DASHBOARD_ORDER.pop(); delete DASHBOARD_REGISTRY[id]; }
});

test('a later pull wins over a pending catalog refresh and preserves its spinner', async () => {
  render(<DashboardsScreen />);
  await screen.findByText(`Synthetic report ${latest}.`);
  const first = deferred<assets.PentacleReport[]>();
  const second = deferred<assets.PentacleReport[]>();
  list.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  act(() => refresh()); act(() => refresh());
  await act(async () => first.resolve([]));
  expect(screen.getByTestId('dashboards-scroll').props.refreshControl.props.refreshing).toBe(true);
  await act(async () => second.resolve([{ asset_id: 'dashboard-catalog', title: 'Example', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }]));
  await screen.findByText(`Synthetic report ${latest}.`);
  expect(screen.getByTestId('dashboards-scroll').props.refreshControl.props.refreshing).toBe(false);
  expect(screen.queryByTestId('dashboard-catalog-unavailable')).toBeNull();
  expect(reportLists()).toHaveLength(2);
});

test('negative control: pull interrupted by blur clears refresh spinner after successful re-entry', async () => {
  const rendered = render(<DashboardsScreen />);
  await screen.findByText(`Synthetic report ${latest}.`);
  const pending = deferred<assets.PentacleReport[]>();
  list.mockReturnValueOnce(pending.promise);
  act(() => refresh());
  expect(screen.getByTestId('dashboards-scroll').props.refreshControl.props.refreshing).toBe(true);
  mockFocused = false; rendered.rerender(<DashboardsScreen />);
  await act(async () => pending.resolve([]));
  mockFocused = true; rendered.rerender(<DashboardsScreen />);
  await screen.findByText(`Synthetic report ${latest}.`);
  await waitFor(() => expect(reportLists()).toHaveLength(2));
  expect(screen.getByTestId('dashboards-scroll').props.refreshControl.props.refreshing).toBe(false);
});


test('catalog get denial records exact receipt and stops before report retrieval', async () => {
  const prior = process.env.EXPO_PUBLIC_HARNESS; process.env.EXPO_PUBLIC_HARNESS = '1';
  const events: TelemetryPayload[] = []; const detach = teeTelemetrySink(event => events.push(event));
  const denied = new Error('asset_unauthorized'); get.mockRejectedValueOnce(denied);
  try {
    render(<DashboardsScreen />);
    await screen.findByText('Dashboard catalog unavailable: asset_unauthorized');
    const records = events.filter(event => String(event.message) === 'harness:ui_trace' && event.data.kind === 'dashboard_catalog_asset_get');
    expect(records).toHaveLength(1);
    expect(records[0].data).toEqual({ kind: 'dashboard_catalog_asset_get', scenario_run_id: null,
      asset_id: 'dashboard-catalog', spec_id: catalogSpec, listed_stream_id: 'local:example-catalog',
      request_stream_id: 'local:example-catalog', status: 'error', error_code: 'asset_unauthorized' });
    expect(get).toHaveBeenCalledTimes(1); expect(get).toHaveBeenCalledWith('local:example-catalog', 'dashboard-catalog', catalogSpec);
    expect(reportLists()).toHaveLength(0);
  } finally { detach(); if (prior === undefined) delete process.env.EXPO_PUBLIC_HARNESS; else process.env.EXPO_PUBLIC_HARNESS = prior; }
});

const hostedPolicy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net', dashboardEmbed: true };
const hostedBoards: Catalog['boards'] = [
  { id: 'project-map', name: 'Project map demo', kind: 'hosted-view', hosted: { url: 'https://boards.example.ts.net:8444/project-map/' } },
  { id: 'modeler-3d', name: 'Modeler 3D', kind: 'hosted-view', hosted: { url: 'https://boards.example.ts.net:8443/' } },
];

const mockupsBoard = { id: 'ui-review', name: 'Mockups', kind: 'built-in' as const, visible: true };
const iosRowIds = () => within(screen.getByTestId('dashboard-selector')).getAllByRole('button').map(row => row.props.testID);
const snowUrl = 'https://boards.example.ts.net:8444/snow-report/';
const snowBoard: Catalog['boards'][number] = { id: 'snow-report', name: 'Snow Report', kind: 'hosted-view', hosted: { url: snowUrl } };
const actionBoard: Catalog['boards'][number] = { id: 'example-actions', name: 'Example Actions', kind: 'web-adapter', web: { script: 'web/example-actions.js', sha256: 'c'.repeat(64) }, actions: ['household'] };
const hiddenBoard: Catalog['boards'][number] = { id: 'example-hidden', name: 'Example Hidden', kind: 'hosted-view', hosted: { url: 'https://boards.example.ts.net:8444/hidden/' }, visible: false };
const linking = () => jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
test('iOS lists Design then every board that opens in the app in catalog order, opens each in the app and Back returns to the same list', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const open = linking();
  const connect = jest.spyOn(dashboardHubClient, 'connect');
  const push = jest.mocked(router.push);
  push.mockReset();
  mockDashboardBack.mockReset();
  mockPolicy = hostedPolicy;
  // Reordered: Snow precedes the other boards; reports, built-ins, adapters with host actions and hidden boards stay off iPhone,
  // and so does a hosted view the live policy refuses (example-hosted is outside the tailnet).
  currentCatalog = { ...catalog(), boards: [snowBoard, ...catalog().boards, ...hostedBoards, mockupsBoard, actionBoard, hiddenBoard] };
  const rows = ['design', 'snow-report', 'example-board', 'project-map', 'modeler-3d'];

  function Journey() {
    const [viewing, setViewing] = React.useState(false);
    mockFocused = !viewing;
    React.useEffect(() => {
      push.mockImplementation(destination => {
        const id = typeof destination === 'object' ? destination.params?.dashboardId : undefined;
        if (typeof id !== 'string') throw new Error('Expected a dashboard route with an ID');
        mockDashboardParams = { dashboardId: id };
        setViewing(true);
      });
      mockDashboardBack.mockImplementation(() => setViewing(false));
    }, []);
    return <>
      <View style={viewing ? { display: 'none' } : undefined}><DashboardsScreen /></View>
      {viewing ? <DashboardScreen /> : null}
    </>;
  }

  function expectList() {
    expect(iosRowIds()).toEqual(rows.map(id => `dashboard-selector-${id}`));
    expect(screen.getByTestId('dashboard-selector-design')).toHaveTextContent('Design');
    expect(screen.getByTestId('dashboard-selector-snow-report')).toHaveTextContent('Snow Report');
    expect(screen.getByTestId('dashboard-selector-example-board')).toHaveTextContent('Example Board');
    expect(screen.getByTestId('dashboard-selector-modeler-3d')).toHaveTextContent('Modeler 3D');
    expect(screen.getByTestId('dashboards-cards-label')).toHaveTextContent(`DASHBOARDS · ${rows.length}`);
    for (const id of ['ui-review', 'example-report', 'example-actions', 'example-hidden', 'example-hosted']) {
      expect(screen.queryByTestId(`dashboard-selector-${id}`)).toBeNull();
    }
    expect(screen.queryByTestId('dashboard-catalog-version')).toBeNull();
    expect(screen.queryByTestId('dashboard-hosted-open')).toBeNull();
    expect(screen.queryByTestId('dashboards-empty-state')).toBeNull();
    expect(screen.queryByText('DASHBOARDS')).toBeNull();
  }
  async function openAndReturn(id: string, header: string, uri: string) {
    fireEvent.press(screen.getByTestId(`dashboard-selector-${id}`));
    expect(push).toHaveBeenLastCalledWith({ pathname: '/pentacle/dashboard/[dashboardId]', params: { dashboardId: id } });
    expect((await screen.findByTestId('dashboard-webview')).props.source).toEqual({ uri });
    expect(screen.getByRole('header', { name: header })).toBeVisible();
    fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await screen.findByTestId('dashboard-selector-snow-report');
    expectList();
  }
  try {
    render(<Journey />);
    await screen.findByTestId('dashboard-selector-snow-report');
    expectList();
    expect(push).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('dashboard-selector-design'));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith({ pathname: '/pentacle/dashboard/[dashboardId]', params: { dashboardId: 'design' } });
    expect(screen.getByTestId('design-webview').props.source).toEqual({ uri: 'https://chat.example.ts.net/next/embed/design' });
    fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await screen.findByTestId('dashboard-selector-snow-report');
    expectList();

    await openAndReturn('snow-report', 'Snow Report', snowUrl);
    await openAndReturn('example-board', 'Example Board', 'https://chat.example.ts.net/next/embed/dashboard/example-board');
    await openAndReturn('modeler-3d', 'Modeler 3D', 'https://boards.example.ts.net:8443/');
    expect(mockDashboardBack).toHaveBeenCalledTimes(4);
    expect(push).toHaveBeenCalledTimes(4);
    expect(reportLists()).toEqual([]);
    expect(connect).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  } finally {
    platform.restore();
    open.mockRestore();
    connect.mockRestore();
    push.mockReset();
    mockDashboardBack.mockReset();
  }
});

test.each([
  ['hidden', { ...mockupsBoard, visible: false }],
  ['wrong kind', { id: 'ui-review', name: 'Mockups impostor', kind: 'hosted-view', hosted: { url: 'https://boards.example.ts.net/design/' } }],
  ['named design', { id: 'design', name: 'Design impostor', kind: 'hosted-view', hosted: { url: 'https://boards.example.ts.net/design/' } }],
  ['absent', null],
])('iOS keeps the fixed Design row first and alone when the catalog Design entry is %s', async (_case, board) => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const push = jest.mocked(router.push);
  push.mockClear();
  currentCatalog = { ...catalog(), boards: [...hostedBoards, snowBoard, ...(board ? [board] : [])] };
  try {
    render(<DashboardsScreen />);
    await screen.findByTestId('dashboard-selector-snow-report');
    const rows = ['dashboard-selector-design', 'dashboard-selector-project-map', 'dashboard-selector-modeler-3d', 'dashboard-selector-snow-report'];
    // A catalog hosted view is a catalog row like any other, after Design; it never takes Design's place.
    expect(iosRowIds()).toEqual(_case === 'wrong kind' ? [...rows, 'dashboard-selector-ui-review'] : rows);
    expect(screen.getAllByText('Design')).toHaveLength(1);
    expect(screen.queryByText('Design impostor')).toBeNull();
    expect(screen.queryByText('No dashboards yet')).toBeNull();
    expect(push).not.toHaveBeenCalled();
  } finally { platform.restore(); }
});

test.each([
  ['unset', null],
  ['unavailable', 'dashboard-catalog-unavailable'],
  ['malformed', 'dashboard-catalog-error'],
  ['unsupported', 'dashboard-catalog-error'],
  ['empty', null],
])('iOS shows the Design row and never the empty state when the catalog is %s', async (state, card) => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const push = jest.mocked(router.push);
  push.mockClear();
  if (state === 'unset') mockSpec = undefined;
  if (state === 'unavailable') list.mockRejectedValue(new Error('asset_unavailable'));
  if (state === 'malformed') currentCatalog = { ...catalog(), boards: [snowBoard], unknown: true };
  if (state === 'unsupported') currentCatalog = { ...catalog(), boards: [snowBoard], requires: { host_api: 3 } };
  if (state === 'empty') currentCatalog = { ...catalog(), boards: [] };
  try {
    render(<DashboardsScreen />);
    expect(screen.getByTestId('dashboard-selector-design')).toHaveTextContent('Design');
    if (card) await screen.findByTestId(card);
    else if (state === 'empty') await waitFor(() => expect(get).toHaveBeenCalled());
    else { await act(async () => {}); expect(list).not.toHaveBeenCalled(); }
    expect(screen.queryByTestId(card === 'dashboard-catalog-error' ? 'dashboard-catalog-unavailable' : 'dashboard-catalog-error')).toBeNull();
    if (!card) expect(screen.queryByTestId('dashboard-catalog-unavailable')).toBeNull();
    expect(iosRowIds()).toEqual(['dashboard-selector-design']);
    expect(screen.queryByTestId('dashboards-empty-state')).toBeNull();
    expect(screen.queryByText('No dashboards yet')).toBeNull();
    fireEvent.press(screen.getByTestId('dashboard-selector-design'));
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ params: { dashboardId: 'design' } }));
  } finally { platform.restore(); push.mockReset(); }
});

test('iOS refresh keeps Design, keeps catalog rows from valid cache on a read failure and drops a row when removed or hidden', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const push = jest.mocked(router.push);
  push.mockClear();
  currentCatalog = { ...catalog(), boards: [mockupsBoard, ...hostedBoards, snowBoard] };
  try {
    render(<DashboardsScreen />);
    await screen.findByTestId('dashboard-selector-snow-report');
    list.mockRejectedValueOnce(new Error('synthetic read failure'));
    await act(async () => refresh());
    // The cache still decides membership; iPhone just does not say so (no "catalog cached" line).
    expect(screen.queryByTestId('dashboard-catalog-cached')).toBeNull();
    expect(iosRowIds()).toEqual(['dashboard-selector-design', 'dashboard-selector-project-map', 'dashboard-selector-modeler-3d', 'dashboard-selector-snow-report']);
    currentCatalog = { ...catalog(), boards: [hostedBoards[1]] };
    await act(async () => refresh());
    await waitFor(() => expect(screen.queryByTestId('dashboard-selector-snow-report')).toBeNull());
    expect(iosRowIds()).toEqual(['dashboard-selector-design', 'dashboard-selector-modeler-3d']);
    currentCatalog = { ...catalog(), boards: [snowBoard] };
    await act(async () => refresh());
    await screen.findByTestId('dashboard-selector-snow-report');
    currentCatalog = { ...catalog(), boards: [{ ...snowBoard, visible: false }] };
    await act(async () => refresh());
    await waitFor(() => expect(screen.queryByTestId('dashboard-selector-snow-report')).toBeNull());
    expect(iosRowIds()).toEqual(['dashboard-selector-design']);
    expect(screen.queryByTestId('dashboards-empty-state')).toBeNull();
    expect(push).not.toHaveBeenCalled();
  } finally { platform.restore(); }
});

test.each([
  // Offline, a hosted view is listed and checked when it opens; a live policy also decides hosted membership.
  ['no policy', null, ['snow-report', 'example-hosted']],
  ['a policy without dashboardEmbed', { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net' }, ['snow-report']],
])('iOS hides adapters with %s and lists them once the policy says the embed page is served', async (_case, live, before) => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  mockPolicy = live;
  currentCatalog = { ...catalog(), boards: [snowBoard, ...catalog().boards] };
  try {
    const rendered = render(<DashboardsScreen />);
    await screen.findByTestId('dashboard-selector-snow-report');
    expect(iosRowIds()).toEqual(['design', ...before].map(id => `dashboard-selector-${id}`));
    mockPolicy = hostedPolicy;
    act(() => refresh());
    await screen.findByTestId('dashboard-selector-example-board');
    expect(iosRowIds()).toEqual(['dashboard-selector-design', 'dashboard-selector-snow-report', 'dashboard-selector-example-board']);
    rendered.unmount();
  } finally { platform.restore(); }
});

test('iOS list follows each live policy change in both directions with no refresh and no catalog read', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const { dashboardEmbed: _drop, ...absent } = hostedPolicy;
  // A hosted entry outside the tailnet: offered offline, refused while a policy is present.
  const outside = { id: 'outside-view', name: 'Outside View', kind: 'hosted-view', hosted: { url: 'https://views.other.ts.net:9000/outside/' } } as Catalog['boards'][number];
  currentCatalog = { ...catalog(), boards: [snowBoard, catalog().boards[1], outside] };
  mockPolicy = null;
  try {
    render(<DashboardsScreen />);
    await screen.findByTestId('dashboard-selector-snow-report');
    const reads = get.mock.calls.length;
    const offline = ['dashboard-selector-design', 'dashboard-selector-snow-report', 'dashboard-selector-outside-view'];
    const embed = ['dashboard-selector-design', 'dashboard-selector-snow-report', 'dashboard-selector-example-board'];
    const hostedOnly = ['dashboard-selector-design', 'dashboard-selector-snow-report'];
    expect(iosRowIds()).toEqual(offline);
    for (const [next, rows] of [
      [hostedPolicy, embed], [{ ...hostedPolicy, dashboardEmbed: false }, hostedOnly], [{ ...hostedPolicy }, embed],
      [absent, hostedOnly], [{ ...hostedPolicy }, embed], [{ ...hostedPolicy, dashboardEmbed: 'true' }, hostedOnly],
      [{ ...hostedPolicy }, embed], [null, offline],
    ] as const) {
      setPolicy(next);
      expect(iosRowIds()).toEqual(rows);
    }
    expect(get.mock.calls.length).toBe(reads);
  } finally { platform.restore(); }
});

test('iOS lists no adapter while the live policy names an unusable Pentacle origin', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  mockPolicy = { ...hostedPolicy, pentacleOrigin: 'http://chat.example.ts.net' };
  currentCatalog = { ...catalog(), boards: [snowBoard, catalog().boards[1]] };
  try {
    render(<DashboardsScreen />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    await act(async () => {});
    expect(iosRowIds()).toEqual(['dashboard-selector-design']);
  } finally { platform.restore(); }
});

describe('iOS catalog rows', () => {
  let platform: { restore(): void };
  beforeEach(() => { platform = jest.replaceProperty(Platform, 'OS', 'ios'); jest.mocked(router.push).mockReset(); });
  afterEach(() => platform.restore());

  test.each([
    ['report', { id: 'example-report', name: 'Example Reports', kind: 'report', report: reportDescriptor }],
    ['built-in', { id: 'snow-report', name: 'Snow Report', kind: 'built-in' }],
    ['adapter with host actions', actionBoard],
    ['hidden', hiddenBoard],
    ['uppercase host', { ...snowBoard, hosted: { url: 'https://Boards.example.ts.net:8444/snow-report/' } }],
    ['default port written out', { ...snowBoard, hosted: { url: 'https://boards.example.ts.net:443/snow-report/' } }],
    ['dotted path', { ...snowBoard, hosted: { url: 'https://boards.example.ts.net:8444/x/../snow-report/' } }],
    ['encoded path', { ...snowBoard, hosted: { url: 'https://boards.example.ts.net:8444/snow%2Dreport/' } }],
  ])('a %s entry is not listed', async (_case, board) => {
    mockPolicy = hostedPolicy;
    currentCatalog = { ...catalog(), boards: [board, hostedBoards[0]] };
    render(<DashboardsScreen />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    await act(async () => {});
    expect(iosRowIds()).toEqual(['dashboard-selector-design', 'dashboard-selector-project-map']);
  });

  test.each([
    ['look-alike id', { ...snowBoard, id: 'snow-reports' }],
    ['implicit port', { ...snowBoard, hosted: { url: 'https://boards.example.ts.net/snow-report/' } }],
    ['other port', { ...snowBoard, hosted: { url: 'https://boards.example.ts.net:8443/snow-report/' } }],
    ['other path', { ...snowBoard, hosted: { url: 'https://boards.example.ts.net:8444/snow-report' } }],
  ])('a hosted view at any canonical address is listed by its catalog id and name (%s)', async (_case, board) => {
    mockPolicy = hostedPolicy;
    currentCatalog = { ...catalog(), boards: [board] };
    render(<DashboardsScreen />);
    await screen.findByTestId(`dashboard-selector-${board.id}`);
    expect(iosRowIds()).toEqual(['dashboard-selector-design', `dashboard-selector-${board.id}`]);
    fireEvent.press(screen.getByTestId(`dashboard-selector-${board.id}`));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/pentacle/dashboard/[dashboardId]', params: { dashboardId: board.id } });
  });

  test('listing, tapping, refocus and refresh never call the system opener', async () => {
    mockPolicy = null; // The list does not need policy; the viewer checks it at mount.
    currentCatalog = { ...catalog(), boards: [snowBoard] };
    const open = linking();
    const push = jest.mocked(router.push);
    try {
      const rendered = render(<DashboardsScreen />);
      await screen.findByTestId('dashboard-selector-snow-report');
      fireEvent.press(screen.getByTestId('dashboard-selector-snow-report'));
      expect(push).toHaveBeenCalledTimes(1);
      expect(push).toHaveBeenCalledWith({ pathname: '/pentacle/dashboard/[dashboardId]', params: { dashboardId: 'snow-report' } });
      mockFocused = false; rendered.rerender(<DashboardsScreen />);
      mockFocused = true; rendered.rerender(<DashboardsScreen />);
      await waitFor(() => expect(catalogLists()).toHaveLength(2));
      act(() => refresh()); await waitFor(() => expect(catalogLists()).toHaveLength(3));
      expect(push).toHaveBeenCalledTimes(1);
      expect(open).not.toHaveBeenCalled();
      expect(screen.queryByTestId('dashboard-hosted-error')).toBeNull();
    } finally { open.mockRestore(); }
  });
});

const mockupsUrl = 'https://chat.example.ts.net/designs/';
test('legacy Mockups opens the exact gallery, retries browser failure and stays selected on return', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'web');
  mockPolicy = hostedPolicy;
  currentCatalog = { ...catalog(), boards: [...hostedBoards, mockupsBoard] };
  const open = jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('synthetic browser refusal')).mockResolvedValue(undefined);
  try {
    const rendered = render(<DashboardsScreen />);
    await screen.findByTestId('dashboard-selector-ui-review');
    expect(screen.getAllByRole('tab').map(tab => tab.props.testID)).toEqual(['dashboard-selector-project-map', 'dashboard-selector-modeler-3d', 'dashboard-selector-ui-review']);
    expect(open).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('dashboard-selector-ui-review'));
    expect(await screen.findByTestId('dashboard-hosted-error')).toHaveTextContent(/Could not open dashboard/);
    expect(open.mock.calls).toEqual([[mockupsUrl]]);
    fireEvent.press(screen.getByTestId('dashboard-hosted-open'));
    await waitFor(() => expect(screen.queryByTestId('dashboard-hosted-error')).toBeNull());
    expect(open.mock.calls).toEqual([[mockupsUrl], [mockupsUrl]]);
    mockFocused = false; rendered.rerender(<DashboardsScreen />);
    mockFocused = true; rendered.rerender(<DashboardsScreen />);
    await waitFor(() => expect(catalogLists()).toHaveLength(2));
    expect(screen.getByTestId('dashboard-selector-ui-review').props.accessibilityState.selected).toBe(true);
    expect(open).toHaveBeenCalledTimes(2);
  } finally { platform.restore(); open.mockRestore(); }
});

test('legacy Mockups derives the URL again from the current policy on retry', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'web');
  mockPolicy = { ...hostedPolicy, pentacleOrigin: 'https://chat.example.ts.net:8443/' };
  currentCatalog = { ...catalog(), boards: [mockupsBoard] };
  const open = jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('synthetic browser refusal')).mockResolvedValue(undefined);
  try {
    render(<DashboardsScreen />); await screen.findByTestId('dashboard-selector-ui-review');
    fireEvent.press(screen.getByTestId('dashboard-selector-ui-review'));
    await screen.findByTestId('dashboard-hosted-error');
    expect(open).toHaveBeenLastCalledWith('https://chat.example.ts.net:8443/designs/');
    mockPolicy = { ...hostedPolicy, pentacleOrigin: 'https://new-chat.example.ts.net' };
    fireEvent.press(screen.getByTestId('dashboard-hosted-open'));
    await waitFor(() => expect(open).toHaveBeenLastCalledWith('https://new-chat.example.ts.net/designs/'));
    expect(open.mock.calls.every(args => args.length === 1)).toBe(true);
  } finally { platform.restore(); open.mockRestore(); }
});

test.each([
  null, {}, { ...hostedPolicy, tailnetSuffix: 'other.ts.net' },
  { ...hostedPolicy, pentacleOrigin: 'http://chat.example.ts.net' },
  { ...hostedPolicy, pentacleOrigin: 'https://chat.example.ts.net/?token=synthetic' },
  { ...hostedPolicy, pentacleOrigin: 'https://user:pass@chat.example.ts.net' },
  { ...hostedPolicy, pentacleOrigin: 'https://chat.example.ts.net/other/../' },
])('legacy Mockups refuses unavailable or malformed live policy at selection and retry: %j', async policy => {
  const platform = jest.replaceProperty(Platform, 'OS', 'web');
  mockPolicy = policy;
  currentCatalog = { ...catalog(), boards: [mockupsBoard] };
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    render(<DashboardsScreen />); await screen.findByTestId('dashboard-selector-ui-review');
    fireEvent.press(screen.getByTestId('dashboard-selector-ui-review'));
    expect(await screen.findByTestId('dashboard-hosted-error')).toHaveTextContent(/configuration/);
    fireEvent.press(screen.getByTestId('dashboard-hosted-open'));
    expect(open).not.toHaveBeenCalled();
    mockPolicy = hostedPolicy;
    fireEvent.press(screen.getByTestId('dashboard-hosted-open'));
    await waitFor(() => expect(open).toHaveBeenCalledWith(mockupsUrl));
  } finally { platform.restore(); open.mockRestore(); }
});

test('other unknown built-ins remain unavailable and never open the browser', async () => {
  mockPolicy = hostedPolicy;
  currentCatalog = { ...catalog(), boards: [{ id: 'unknown-board', name: 'Unknown board', kind: 'built-in' }] };
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    render(<DashboardsScreen />); await screen.findByTestId('dashboard-selector-unknown-board');
    fireEvent.press(screen.getByTestId('dashboard-selector-unknown-board'));
    expect(screen.getByTestId('dashboard-board-error')).toHaveTextContent(/Dashboard unavailable on this client/);
    expect(screen.queryByTestId('dashboard-hosted-open')).toBeNull();
    expect(open).not.toHaveBeenCalled();
  } finally { open.mockRestore(); }
});

test.each(['/api/config', '/designs', '/designs/child', '/other/../designs/', '/%64esigns/', '//designs/', ':8443/designs/'])('invalid Mockups route never reaches Linking, including retry: %s', path => {
  // Colon form exercises an unexpected port rather than a path.
  const url = `https://chat.example.ts.net${path}`;
  mockPolicy = hostedPolicy;
  currentCatalog = { ...catalog(), boards: [{ ...mockupsBoard, kind: 'hosted-view', hosted: { url } }] };
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  return (async () => {
    try {
      render(<DashboardsScreen />); await screen.findByTestId('dashboard-selector-ui-review');
      fireEvent.press(screen.getByTestId('dashboard-selector-ui-review'));
      await screen.findByTestId('dashboard-hosted-error');
      fireEvent.press(screen.getByTestId('dashboard-hosted-open'));
      expect(open).not.toHaveBeenCalled();
    } finally { open.mockRestore(); }
  })();
});

test('both hosted selections hand only the URL to the browser and retain selection on return', async () => {
  mockPolicy = hostedPolicy;
  currentCatalog = { ...catalog(), boards: hostedBoards };
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    const rendered = render(<DashboardsScreen />);
    await screen.findByTestId('dashboard-selector-project-map');
    expect(open).not.toHaveBeenCalled(); // Listing/restoring a selection is not a browser gesture.
    for (const board of hostedBoards) {
      fireEvent.press(screen.getByTestId(`dashboard-selector-${board.id}`));
      await waitFor(() => expect(open).toHaveBeenLastCalledWith((board as { hosted: { url: string } }).hosted.url));
    }
    expect(open.mock.calls.every(args => args.length === 1)).toBe(true);
    mockFocused = false; rendered.rerender(<DashboardsScreen />);
    mockFocused = true; rendered.rerender(<DashboardsScreen />);
    await waitFor(() => expect(catalogLists()).toHaveLength(2));
    expect(screen.getByTestId('dashboard-selector-modeler-3d').props.accessibilityState.selected).toBe(true);
    expect(open).toHaveBeenCalledTimes(2);
  } finally { open.mockRestore(); }
});

test('cached hosted selection checks the current policy at selection and retry', async () => {
  mockPolicy = hostedPolicy; currentCatalog = { ...catalog(), boards: hostedBoards };
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    render(<DashboardsScreen />); await screen.findByTestId('dashboard-selector-project-map');
    fireEvent.press(screen.getByTestId('dashboard-selector-project-map'));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    mockPolicy = null; list.mockRejectedValueOnce(new Error('offline')); act(() => refresh());
    await screen.findByTestId('dashboard-catalog-cached');
    fireEvent.press(screen.getByTestId('dashboard-selector-project-map'));
    expect(await screen.findByTestId('dashboard-hosted-error')).toHaveTextContent(/configuration/);
    fireEvent.press(screen.getByTestId('dashboard-hosted-open'));
    expect(open).toHaveBeenCalledTimes(1);
    mockPolicy = { ...hostedPolicy, tailnetSuffix: 'other.ts.net' };
    fireEvent.press(screen.getByTestId('dashboard-hosted-open')); expect(open).toHaveBeenCalledTimes(1);
    mockPolicy = hostedPolicy;
    fireEvent.press(screen.getByTestId('dashboard-hosted-open'));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  } finally { open.mockRestore(); }
});

test.each(['https://foreign.test/app', 'https://chat.example.ts.net:8444/app'])('invalid API-1 cached URL never reaches the opener: %s', async (url) => {
  mockPolicy = hostedPolicy;
  currentCatalog = { ...catalog(), boards: [{ ...hostedBoards[0], hosted: { url } }] };
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    render(<DashboardsScreen />); await screen.findByTestId('dashboard-selector-project-map');
    list.mockRejectedValueOnce(new Error('offline')); act(() => refresh()); await screen.findByTestId('dashboard-catalog-cached');
    fireEvent.press(screen.getByTestId('dashboard-selector-project-map'));
    await screen.findByTestId('dashboard-hosted-error'); expect(open).not.toHaveBeenCalled();
  } finally { open.mockRestore(); }
});

test('browser handoff failure offers retry without changing the catalog or opening on refresh', async () => {
  mockPolicy = hostedPolicy; currentCatalog = { ...catalog(), boards: hostedBoards };
  const open = jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('synthetic platform refusal')).mockResolvedValue(undefined);
  try {
    render(<DashboardsScreen />); await screen.findByTestId('dashboard-selector-project-map');
    fireEvent.press(screen.getByTestId('dashboard-selector-project-map'));
    expect(await screen.findByTestId('dashboard-hosted-error')).toHaveTextContent(/Could not open dashboard/);
    fireEvent.press(screen.getByTestId('dashboard-hosted-open'));
    await waitFor(() => expect(screen.queryByTestId('dashboard-hosted-error')).toBeNull());
    expect(open).toHaveBeenCalledTimes(2);
    act(() => refresh()); await waitFor(() => expect(catalogLists()).toHaveLength(2));
    expect(open).toHaveBeenCalledTimes(2);
  } finally { open.mockRestore(); }
});

test.each(['http://boards.example.ts.net/app', 'https://boards.example.ts.net/app?token=synthetic', 'https://boards.example.ts.net/app#fragment'])('structurally unsafe persisted catalog URL is refused before selection: %s', async (url) => {
  mockPolicy = hostedPolicy;
  const unsafe = { ...catalog(), boards: [{ ...hostedBoards[0], hosted: { url } }] };
  await AsyncStorage.setItem(`dashboard-catalog:${catalogSpec}`, JSON.stringify({ catalog: unsafe, savedAt: Date.now() }));
  list.mockRejectedValue(new Error('offline'));
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    render(<DashboardsScreen />); await screen.findByTestId('dashboard-catalog-unavailable');
    expect(screen.queryByTestId('dashboard-selector-project-map')).toBeNull();
    expect(screen.queryByTestId('dashboard-catalog-cached')).toBeNull();
    expect(open).not.toHaveBeenCalled();
  } finally { open.mockRestore(); }
});

test('visibility uses catalog position and removed native registrations never become an outage fallback', async () => {
  DASHBOARD_REGISTRY['unlisted-native'] = { id: 'unlisted-native', label: 'Unlisted', hubKey: 'example.native', render: () => null, resolve: () => null };
  DASHBOARD_ORDER.push('unlisted-native');
  currentCatalog = { ...catalog(), requires: { host_api: 2 }, boards: [hostedBoards[1], { ...hostedBoards[0], visible: false }, catalog().boards[1]] };
  try {
    render(<DashboardsScreen />); await screen.findByTestId('dashboard-selector-modeler-3d');
    expect(screen.queryByTestId('dashboard-selector-project-map')).toBeNull();
    expect(screen.queryByTestId('dashboard-selector-unlisted-native')).toBeNull();
    expect(screen.getAllByRole('tab').map(tab => tab.props.testID)).toEqual(['dashboard-selector-modeler-3d', 'dashboard-selector-example-board']);
    currentCatalog = { ...catalog(), unknown: true }; act(() => refresh());
    await screen.findByTestId('dashboard-catalog-error');
    expect(screen.queryByTestId('dashboard-selector')).toBeNull();
  } finally { delete DASHBOARD_REGISTRY['unlisted-native']; DASHBOARD_ORDER.splice(0); }
});

test('a late failed handoff cannot overwrite another selection or reopen on return', async () => {
  mockPolicy = hostedPolicy; currentCatalog = { ...catalog(), boards: hostedBoards };
  let reject!: (error: Error) => void;
  const open = jest.spyOn(Linking, 'openURL').mockImplementationOnce(() => new Promise((_resolve, no) => { reject = no; })).mockResolvedValue(undefined);
  try {
    const rendered = render(<DashboardsScreen />); await screen.findByTestId('dashboard-selector-project-map');
    fireEvent.press(screen.getByTestId('dashboard-selector-project-map'));
    fireEvent.press(screen.getByTestId('dashboard-selector-modeler-3d'));
    await act(async () => reject(new Error('stale platform rejection')));
    expect(screen.queryByTestId('dashboard-hosted-error')).toBeNull();
    mockFocused = false; rendered.rerender(<DashboardsScreen />);
    mockFocused = true; rendered.rerender(<DashboardsScreen />);
    await waitFor(() => expect(catalogLists()).toHaveLength(2));
    expect(open).toHaveBeenCalledTimes(2);
  } finally { open.mockRestore(); }
});
