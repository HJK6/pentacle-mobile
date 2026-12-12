import React from 'react';
import { Linking, Platform } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import DashboardScreen from '../../../app/pentacle/dashboard/[dashboardId]';
import { isSnowNavigationAllowed, isSnowReportAddress } from '../../../src/features/dashboards/snowReport';
import * as assets from '../../../src/services/pentacleAssets';

let mockParams: Record<string, string> = {};
let mockPolicy: unknown;
let mockSpec: string | undefined;
const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockCanGoBack = jest.fn(() => true);

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: mockCanGoBack }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { get dashboardCatalogSpecId() { return mockSpec; } } } } }));
jest.mock('../../../src/services/pentacleStream', () => ({ getHostedDashboardPolicy: () => mockPolicy }));
jest.mock('../../../src/services/pentacleAssets', () => ({ listReportsBySpec: jest.fn(), getReportByOwner: jest.fn() }));
jest.mock('../../../src/utils/harnessRuntime', () => ({ getParam: jest.fn() }));
jest.mock('react-native-webview', () => ({ WebView: require('react-native').View }));

const list = jest.mocked(assets.listReportsBySpec);
const get = jest.mocked(assets.getReportByOwner);
const spec = 'example__dashboard_catalog';
const policy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net' };
const snowUrl = 'https://boards.example.ts.net:8444/snow-report/';
const snow = { id: 'snow-report', name: 'Snow Report', kind: 'hosted-view', hosted: { url: snowUrl } };
const catalog = (boards: unknown[]) => ({ schema_version: 1, catalog_version: '0.3.0', package: { repo: 'example/catalog', commit: 'a'.repeat(40) }, requires: { host_api: 2 }, boards });
let currentCatalog: unknown;
let openURL: jest.SpyInstance;
const webView = () => screen.getByTestId('snow-report-webview');
const failed = () => screen.findByText('Snow Report did not load');
const retry = () => fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

beforeEach(async () => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, 'OS', 'ios');
  await AsyncStorage.clear();
  mockParams = { dashboardId: 'snow-report' };
  mockPolicy = policy; mockSpec = spec;
  currentCatalog = catalog([{ id: 'other', name: 'Other', kind: 'hosted-view', hosted: { url: 'https://boards.example.ts.net:8444/other/' } }, snow]);
  list.mockImplementation(async () => [{ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }] as never);
  get.mockImplementation(async () => ({ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', body: JSON.stringify(currentCatalog) }) as never);
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});

afterEach(() => {
  // No path through the viewer may hand a URL to the system browser.
  expect(openURL).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

test('mounts the catalog address in the app with the Snow Report header and no bridge or shared state', async () => {
  render(<DashboardScreen />);
  expect(screen.getByRole('header', { name: 'Snow Report' })).toBeVisible();
  expect(screen.getByLabelText('Loading Snow Report')).toBeVisible();
  const props = (await screen.findByTestId('snow-report-webview')).props;
  expect(props.source).toEqual({ uri: snowUrl });
  expect(props).toMatchObject({
    originWhitelist: ['*'], javaScriptCanOpenWindowsAutomatically: false, sharedCookiesEnabled: false,
    thirdPartyCookiesEnabled: false, incognito: true, allowFileAccess: false, allowsBackForwardNavigationGestures: false,
  });
  for (const key of ['onMessage', 'injectedJavaScript', 'injectedJavaScriptBeforeContentLoaded', 'headers']) expect(props[key]).toBeUndefined();
  expect(props.source.headers).toBeUndefined();
  expect(get).toHaveBeenCalledWith('local:example-catalog', 'dashboard-catalog', spec);
  expect(screen.queryByTestId('design-webview')).toBeNull();
});

test('Back pops the native route, with the existing fallback when there is no history', async () => {
  render(<DashboardScreen />);
  await screen.findByTestId('snow-report-webview');
  fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(mockBack).toHaveBeenCalledTimes(1);
  mockCanGoBack.mockReturnValue(false);
  fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(mockReplace).toHaveBeenCalledWith('/dashboards');
});

test.each([
  ['unset catalog', () => { mockSpec = undefined; }],
  ['missing board', () => { currentCatalog = catalog([]); }],
  ['hidden board', () => { currentCatalog = catalog([{ ...snow, visible: false }]); }],
  ['wrong kind', () => { currentCatalog = catalog([{ id: 'snow-report', name: 'Snow Report', kind: 'built-in' }]); }],
  ['malformed catalog', () => { currentCatalog = { ...catalog([snow]), extra: true }; }],
  ['unavailable catalog without cache', () => { list.mockRejectedValue(new Error('offline')); }],
  ['disconnected policy', () => { mockPolicy = null; }],
  ['different tailnet', () => { mockPolicy = { ...policy, tailnetSuffix: 'other.ts.net', pentacleOrigin: 'https://chat.other.ts.net' }; }],
  ['same host as Pentacle', () => { currentCatalog = catalog([{ ...snow, hosted: { url: 'https://chat.example.ts.net:8444/snow-report/' } }]); }],
  ['uppercase host', () => { currentCatalog = catalog([{ ...snow, hosted: { url: 'https://BOARDS.example.ts.net:8444/snow-report/' } }]); }],
  ['other port', () => { currentCatalog = catalog([{ ...snow, hosted: { url: 'https://boards.example.ts.net:8445/snow-report/' } }]); }],
])('%s never mounts a WebView and offers Try again', async (_case, arrange) => {
  arrange();
  render(<DashboardScreen />);
  await failed();
  expect(screen.queryByTestId('snow-report-webview')).toBeNull();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('Try again re-resolves membership and policy after correction', async () => {
  mockPolicy = null;
  currentCatalog = catalog([]);
  render(<DashboardScreen />);
  await failed();
  currentCatalog = catalog([snow]);
  retry();
  await failed(); // Membership corrected, policy still disconnected.
  mockPolicy = policy;
  retry();
  expect((await screen.findByTestId('snow-report-webview')).props.source).toEqual({ uri: snowUrl });
  expect(get).toHaveBeenCalledTimes(3);
});

test('valid fallback cache supplies the board on read failure, still subject to live policy', async () => {
  const first = render(<DashboardScreen />);
  await screen.findByTestId('snow-report-webview');
  await waitFor(async () => expect(await AsyncStorage.getItem(`dashboard-catalog:${spec}`)).toContain('snow-report'));
  first.unmount();
  list.mockRejectedValue(new Error('offline'));
  const cached = render(<DashboardScreen />);
  expect((await screen.findByTestId('snow-report-webview')).props.source).toEqual({ uri: snowUrl });
  cached.unmount();
  mockPolicy = { ...policy, tailnetSuffix: 'other.ts.net', pentacleOrigin: 'https://chat.other.ts.net' };
  render(<DashboardScreen />);
  await failed();
});

test('stale resolution after Back and stale WebView callbacks after retry cannot mount or overwrite state', async () => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  list.mockImplementationOnce(async () => { await pending; return [{ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }] as never; });
  const view = render(<DashboardScreen />);
  view.unmount();
  await act(async () => release());
  expect(view.toJSON()).toBeNull();

  // A late callback from a WebView replaced by Try again cannot fail the new one.
  render(<DashboardScreen />);
  const old = (await screen.findByTestId('snow-report-webview')).props;
  act(() => old.onError({ nativeEvent: {} }));
  await failed();
  retry();
  await screen.findByTestId('snow-report-webview');
  act(() => { old.onError({ nativeEvent: {} }); old.onContentProcessDidTerminate({ nativeEvent: {} }); });
  act(() => { expect(old.onShouldStartLoadWithRequest({ url: 'https://boards.example.ts.net:8444/other/', isTopFrame: true })).toBe(false); });
  expect(webView().props.source).toEqual({ uri: snowUrl });
  expect(screen.queryByText('Snow Report did not load')).toBeNull();
});

test('navigation admits only the exact address under a still-valid policy; links and popups stay in place', async () => {
  render(<DashboardScreen />);
  await screen.findByTestId('snow-report-webview');
  const navigate = (request: Record<string, unknown>) => {
    let result: boolean | undefined;
    act(() => { result = webView().props.onShouldStartLoadWithRequest(request); });
    return result;
  };
  expect(navigate({ url: snowUrl, isTopFrame: true, navigationType: 'other' })).toBe(true);
  expect(navigate({ url: snowUrl, isTopFrame: true, navigationType: 'reload' })).toBe(true);
  // A tapped resort link, a target=_blank popup and a frame request are refused without leaving the page.
  expect(navigate({ url: 'https://resort.example.com/conditions', isTopFrame: true, navigationType: 'click' })).toBe(false);
  expect(navigate({ url: 'https://resort.example.com/', hasTargetFrame: false, navigationType: 'click' })).toBe(false);
  expect(navigate({ url: 'https://boards.example.ts.net:8444/other/', isTopFrame: false })).toBe(false);
  act(() => webView().props.onOpenWindow({ nativeEvent: { targetUrl: 'https://resort.example.com/' } }));
  expect(webView().props.source).toEqual({ uri: snowUrl });
  expect(screen.queryByText('Snow Report did not load')).toBeNull();
  // A same-tailnet redirect away from the admitted page is a visible failure, not a browser launch.
  expect(navigate({ url: 'https://boards.example.ts.net:8444/other/', isTopFrame: true, navigationType: 'other' })).toBe(false);
  await failed();
});

test('policy change refuses even the admitted address', async () => {
  render(<DashboardScreen />);
  await screen.findByTestId('snow-report-webview');
  mockPolicy = null;
  act(() => { expect(webView().props.onShouldStartLoadWithRequest({ url: snowUrl, isTopFrame: true, navigationType: 'reload' })).toBe(false); });
  await failed();
});

test.each([
  ['HTTP 401', (props: any) => props.onHttpError({ nativeEvent: { statusCode: 401, url: snowUrl } })],
  ['HTTP 404', (props: any) => props.onHttpError({ nativeEvent: { statusCode: 404, url: snowUrl } })],
  ['network error', (props: any) => props.onError({ nativeEvent: { code: -1009, description: 'offline' } })],
  ['process loss', (props: any) => props.onContentProcessDidTerminate({ nativeEvent: {} })],
])('%s shows the in-app failure and Try again remounts', async (_case, trigger) => {
  render(<DashboardScreen />);
  await screen.findByTestId('snow-report-webview');
  act(() => trigger(webView().props));
  await failed();
  retry();
  expect((await screen.findByTestId('snow-report-webview')).props.source).toEqual({ uri: snowUrl });
});

test('HTTP errors from other documents do not replace the page', async () => {
  render(<DashboardScreen />);
  await screen.findByTestId('snow-report-webview');
  act(() => webView().props.onHttpError({ nativeEvent: { statusCode: 404, url: 'https://boards.example.ts.net:8444/snow-report/data.json' } }));
  expect(webView().props.source).toEqual({ uri: snowUrl });
});

test('Design stays isolated from the Snow route and policy', async () => {
  mockParams = { dashboardId: 'design' };
  render(<DashboardScreen />);
  expect(screen.getByTestId('design-webview').props.source).toEqual({ uri: 'https://chat.example.ts.net/next/embed/design' });
  expect(screen.queryByRole('header', { name: 'Snow Report' })).toBeNull();
  expect(list).not.toHaveBeenCalled();
});

test('other platforms keep the unavailable placeholder', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  render(<DashboardScreen />);
  expect(screen.getByText('Dashboard unavailable')).toBeVisible();
  expect(screen.queryByTestId('snow-report-webview')).toBeNull();
  expect(list).not.toHaveBeenCalled();
});

describe('Snow address policy', () => {
  test.each([
    'https://Boards.example.ts.net:8444/snow-report/',
    'https://boards.example.ts.net/snow-report/',
    'https://boards.example.ts.net:443/snow-report/',
    'https://boards.example.ts.net:8444/snow-report',
    'https://boards.example.ts.net:8444/snow-report/index.html',
    'https://boards.example.ts.net:8444/snow-report/?t=1',
    'https://boards.example.ts.net:8444/snow-report/#top',
    'https://boards.example.ts.net:8444/x/../snow-report/',
    'https://boards.example.ts.net:8444/./snow-report/',
    'https://boards.example.ts.net:8444/snow%2Dreport/',
    'https://user:pass@boards.example.ts.net:8444/snow-report/',
    'https://boards.example.ts.net.:8444/snow-report/',
    'https://192.0.2.1:8444/snow-report/',
    'http://boards.example.ts.net:8444/snow-report/',
    'wss://boards.example.ts.net:8444/snow-report/',
  ])('rejects %s', (url) => {
    expect(isSnowReportAddress(url)).toBe(false);
    expect(isSnowNavigationAllowed(snowUrl, { url, isTopFrame: true }, policy)).toBe(false);
  });

  test('accepts the exact canonical address only under a matching cross-host policy', () => {
    expect(isSnowReportAddress(snowUrl)).toBe(true);
    expect(isSnowNavigationAllowed(snowUrl, { url: snowUrl }, policy)).toBe(true);
    expect(isSnowNavigationAllowed(snowUrl, { url: snowUrl, hasTargetFrame: false }, policy)).toBe(false);
    expect(isSnowNavigationAllowed(snowUrl, { url: snowUrl }, null)).toBe(false);
    expect(isSnowNavigationAllowed(snowUrl, { url: snowUrl }, { ...policy, pentacleOrigin: 'https://boards.example.ts.net' })).toBe(false);
  });
});
