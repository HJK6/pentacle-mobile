import React from 'react';
import { Text } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { refreshDashboardCatalog, resetDashboardCatalogForTests, useInAppDashboard } from '../../../src/features/dashboards/dashboardCatalogStore';
import * as assets from '../../../src/services/pentacleAssets';

let mockSpec: string | undefined;
let mockPolicy: unknown;
jest.mock('../../../src/services/pentacleStream', () => ({ getHostedDashboardPolicy: () => mockPolicy, subscribeHostedDashboardPolicy: () => () => {} }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { get dashboardCatalogSpecId() { return mockSpec; } } } } }));
jest.mock('../../../src/services/pentacleAssets', () => ({ listReportsBySpec: jest.fn(), getReportByOwner: jest.fn() }));
jest.mock('../../../src/utils/harnessRuntime', () => ({ getParam: jest.fn() }));

const list = jest.mocked(assets.listReportsBySpec);
const get = jest.mocked(assets.getReportByOwner);
const spec = 'example__dashboard_catalog';
const hosted = { id: 'sample-view', name: 'Sample View', kind: 'hosted-view', hosted: { url: 'https://views.example.ts.net:9000/sample-view/' } };
const adapter = { id: 'sample-adapter', name: 'Sample Adapter', kind: 'web-adapter', web: { script: 'web/sample-adapter.js', sha256: 'b'.repeat(64) } };
const catalog = (boards: unknown[]) => ({ schema_version: 1, catalog_version: '0.3.0', package: { repo: 'example/catalog', commit: 'a'.repeat(40) }, requires: { host_api: 2 }, boards });
let currentCatalog: unknown;

function Row({ id }: { id?: string }) {
  const board = useInAppDashboard(id);
  return <Text testID={`row-${id ?? 'none'}`}>{board ? board.name : 'ordinary'}</Text>;
}

beforeEach(async () => {
  jest.clearAllMocks();
  resetDashboardCatalogForTests();
  await AsyncStorage.clear();
  mockSpec = spec;
  mockPolicy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net', dashboardEmbed: true };
  currentCatalog = catalog([hosted, adapter]);
  list.mockImplementation(async () => [{ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }] as never);
  get.mockImplementation(async () => ({ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', body: JSON.stringify(currentCatalog) }) as never);
});

test('a row with no catalog link never reads the catalog', async () => {
  render(<><Row /><Row /></>);
  refreshDashboardCatalog();
  await act(async () => {});
  expect(list).not.toHaveBeenCalled();
  for (const row of screen.getAllByTestId('row-none')) expect(row).toHaveTextContent('ordinary');
});

test('the first link row reads the catalog once and every row redraws when it arrives', async () => {
  render(<><Row id="sample-view" /><Row id="sample-adapter" /><Row id="absent" /></>);
  expect(screen.getByTestId('row-sample-view')).toHaveTextContent('ordinary');
  await waitFor(() => expect(screen.getByTestId('row-sample-view')).toHaveTextContent('Sample View'));
  expect(screen.getByTestId('row-sample-adapter')).toHaveTextContent('Sample Adapter');
  expect(screen.getByTestId('row-absent')).toHaveTextContent('ordinary');
  expect(get).toHaveBeenCalledTimes(1);
});

test('a refresh reads again and rows follow an added, removed or changed board', async () => {
  render(<><Row id="sample-view" /><Row id="sample-adapter" /></>);
  await waitFor(() => expect(screen.getByTestId('row-sample-view')).toHaveTextContent('Sample View'));
  currentCatalog = catalog([{ ...adapter, actions: ['assetList'] }, { ...hosted, name: 'Renamed View' }]);
  await act(async () => refreshDashboardCatalog());
  await waitFor(() => expect(screen.getByTestId('row-sample-view')).toHaveTextContent('Renamed View'));
  expect(screen.getByTestId('row-sample-adapter')).toHaveTextContent('ordinary');
  currentCatalog = catalog([]);
  await act(async () => refreshDashboardCatalog());
  await waitFor(() => expect(screen.getByTestId('row-sample-view')).toHaveTextContent('ordinary'));
  expect(get).toHaveBeenCalledTimes(3);
});

test('a refresh with no link row showing waits for the next one', async () => {
  const first = render(<Row id="sample-view" />);
  await waitFor(() => expect(screen.getByTestId('row-sample-view')).toHaveTextContent('Sample View'));
  first.unmount();
  refreshDashboardCatalog();
  await act(async () => {});
  expect(get).toHaveBeenCalledTimes(1);
  currentCatalog = catalog([adapter]);
  render(<Row id="sample-view" />);
  await waitFor(() => expect(screen.getByTestId('row-sample-view')).toHaveTextContent('ordinary'));
  expect(get).toHaveBeenCalledTimes(2);
});

test('a failed read keeps the valid cached catalog, and no catalog leaves every link ordinary', async () => {
  const first = render(<Row id="sample-view" />);
  await waitFor(() => expect(screen.getByTestId('row-sample-view')).toHaveTextContent('Sample View'));
  first.unmount();
  list.mockRejectedValue(new Error('offline'));
  await act(async () => refreshDashboardCatalog());
  render(<Row id="sample-view" />);
  await act(async () => {});
  expect(screen.getByTestId('row-sample-view')).toHaveTextContent('Sample View');

  resetDashboardCatalogForTests();
  await AsyncStorage.clear();
  render(<Row id="sample-adapter" />);
  await act(async () => {});
  expect(list).toHaveBeenCalled();
  expect(screen.getByTestId('row-sample-adapter')).toHaveTextContent('ordinary');
});

test('an adapter link stays ordinary until the live policy says its embed page is served', async () => {
  mockPolicy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net' };
  render(<><Row id="sample-view" /><Row id="sample-adapter" /></>);
  await waitFor(() => expect(screen.getByTestId('row-sample-view')).toHaveTextContent('Sample View'));
  expect(screen.getByTestId('row-sample-adapter')).toHaveTextContent('ordinary');
});

test('an unset catalog leaves every link ordinary', async () => {
  mockSpec = undefined;
  render(<Row id="sample-view" />);
  await act(async () => {});
  expect(list).not.toHaveBeenCalled();
  expect(screen.getByTestId('row-sample-view')).toHaveTextContent('ordinary');
});
