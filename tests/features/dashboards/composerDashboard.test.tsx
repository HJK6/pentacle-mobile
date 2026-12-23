import React from 'react';
import { Linking, Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import DashboardScreen from '../../../app/pentacle/dashboard/[dashboardId]';
import { dashboardAddress, findInAppBoard, inAppBoards } from '../../../src/features/dashboards/catalogDashboard';
import type { Catalog, CatalogBoard } from '../../../src/features/dashboards/catalogLoader';
import * as assets from '../../../src/services/pentacleAssets';

// Composer is a hosted view one path below Snow Report's, beside the older adapter board named composer.
let mockPolicy: unknown;
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ dashboardId: 'composer-loop' }),
  useRouter: () => ({ back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { dashboardCatalogSpecId: 'example__dashboard_catalog' } } } }));
jest.mock('../../../src/services/pentacleStream', () => ({ getHostedDashboardPolicy: () => mockPolicy, subscribeHostedDashboardPolicy: () => () => {} }));
jest.mock('../../../src/services/pentacleAssets', () => ({ listReportsBySpec: jest.fn(), getReportByOwner: jest.fn() }));
jest.mock('../../../src/utils/harnessRuntime', () => ({ getParam: jest.fn() }));
jest.mock('react-native-webview', () => ({ WebView: require('react-native').View }));

const policy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net' };
const snowUrl = 'https://boards.example.ts.net:8444/snow-report/';
const composerUrl = `${snowUrl}composer/`;
const snow: CatalogBoard = { id: 'snow-report', name: 'Snow Report', kind: 'hosted-view', hosted: { url: snowUrl } };
const composer: CatalogBoard = { id: 'composer-loop', name: 'Music composer', kind: 'hosted-view', hosted: { url: composerUrl } };
const older: CatalogBoard = { id: 'composer', name: 'Composer', kind: 'web-adapter', web: { script: 'web/composer.js', sha256: 'a'.repeat(64) } };
const catalog = (...boards: CatalogBoard[]): Catalog => ({ schema_version: 1, catalog_version: '0.4.0', package: { repo: 'example/catalog', commit: 'a'.repeat(40) }, requires: { host_api: 2 }, boards });
let current: Catalog;
let openURL: jest.SpyInstance;

beforeEach(async () => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, 'OS', 'ios');
  await AsyncStorage.clear();
  mockPolicy = policy;
  current = catalog(older, snow, composer);
  jest.mocked(assets.listReportsBySpec).mockImplementation(async () => [{ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }] as never);
  jest.mocked(assets.getReportByOwner).mockImplementation(async () => ({ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', body: JSON.stringify(current) }) as never);
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});
afterEach(() => {
  expect(openURL).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

test('Composer is listed once, after Snow Report, and each opens its own address', () => {
  const hosted = inAppBoards(current, policy).filter(board => board.kind === 'hosted-view');
  expect(hosted.map(board => board.id)).toEqual(['snow-report', 'composer-loop']);
  expect(hosted.map(board => dashboardAddress(board, [], policy))).toEqual([snowUrl, composerUrl]);
});

test('the older composer board never stands in for it', () => {
  expect(findInAppBoard(catalog(older, snow), 'composer-loop', policy)).toBeNull();
  expect(dashboardAddress(older, [], policy)).not.toBe(composerUrl);
});

test('it opens in the app with sound and inline media allowed and nothing shared, filling the screen', async () => {
  render(<DashboardScreen />);
  const { props } = await screen.findByTestId('dashboard-webview');
  expect(props.source).toEqual({ uri: composerUrl });
  expect(props).toMatchObject({ mediaPlaybackRequiresUserAction: false, allowsInlineMediaPlayback: true,
    incognito: true, sharedCookiesEnabled: false, thirdPartyCookiesEnabled: false, style: { flex: 1 } });
  for (const key of ['onMessage', 'injectedJavaScript', 'injectedJavaScriptBeforeContentLoaded']) expect(props[key]).toBeUndefined();
  expect(await screen.findByRole('header', { name: 'Music composer' })).toBeVisible();
});

test('only its own page loads there, and only while the policy holds', async () => {
  render(<DashboardScreen />);
  const view = await screen.findByTestId('dashboard-webview');
  const navigate = (url: string, navigationType: string) => {
    let allowed: boolean | undefined;
    act(() => { allowed = view.props.onShouldStartLoadWithRequest({ url, isTopFrame: true, navigationType }); });
    return allowed;
  };
  expect(navigate(composerUrl, 'reload')).toBe(true);
  for (const url of [snowUrl, composerUrl.slice(0, -1), `${composerUrl}api/loops`, `${composerUrl}?x=1`, 'https://boards.example.ts.net:8444/composer/']) expect(navigate(url, 'click')).toBe(false);
  mockPolicy = null;
  expect(navigate(composerUrl, 'reload')).toBe(false);
  // With the policy gone the screen shows that the policy cannot be read.
  expect(await screen.findByText('Dashboard did not load')).toBeVisible();
  expect(screen.queryByTestId('dashboard-webview')).toBeNull();
  mockPolicy = policy;
  fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect((await screen.findByTestId('dashboard-webview')).props.source).toEqual({ uri: composerUrl });
});
