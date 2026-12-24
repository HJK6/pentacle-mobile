import React from 'react';
import { Linking, Platform } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import DashboardScreen from '../../../app/pentacle/dashboard/[dashboardId]';
import * as assets from '../../../src/services/pentacleAssets';
import { DASHBOARD_FIRST_LOAD_LIMIT_MS as LIMIT } from '../../../src/features/dashboards/catalogDashboard';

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
const mockPolicyListeners = new Set<() => void>();
jest.mock('../../../src/services/pentacleStream', () => ({
  getHostedDashboardPolicy: () => mockPolicy,
  subscribeHostedDashboardPolicy: (listener: () => void) => { mockPolicyListeners.add(listener); return () => { mockPolicyListeners.delete(listener); }; },
}));
jest.mock('../../../src/services/pentacleAssets', () => ({ listReportsBySpec: jest.fn(), getReportByOwner: jest.fn() }));
jest.mock('../../../src/utils/harnessRuntime', () => ({ getParam: jest.fn() }));
jest.mock('react-native-webview', () => ({ WebView: require('react-native').View }));

// Made-up boards and hosts only. Snow Report is here as catalog data, the way the app now sees it.
const list = jest.mocked(assets.listReportsBySpec);
const get = jest.mocked(assets.getReportByOwner);
const spec = 'example__dashboard_catalog';
const policy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net', dashboardEmbed: true };
const snowUrl = 'https://boards.example.ts.net:8444/snow-report/';
const snow = { id: 'snow-report', name: 'Snow Report', kind: 'hosted-view', hosted: { url: snowUrl } };
const viewUrl = 'https://views.example.ts.net:9000/sample-view/';
const hosted = { id: 'sample-view', name: 'Sample View', kind: 'hosted-view', hosted: { url: viewUrl } };
const adapter = { id: 'sample-adapter', name: 'Sample Adapter', kind: 'web-adapter', web: { script: 'web/sample-adapter.js', sha256: 'b'.repeat(64) } };
const adapterPage = 'https://chat.example.ts.net/next/embed/dashboard/sample-adapter';
const catalog = (boards: unknown[]) => ({ schema_version: 1, catalog_version: '0.3.0', package: { repo: 'example/catalog', commit: 'a'.repeat(40) }, requires: { host_api: 2 }, boards });
let currentCatalog: unknown;
let openURL: jest.SpyInstance;
const webView = () => screen.getByTestId('dashboard-webview');
const unreadable = () => screen.findByText('Dashboard did not load');
const retry = () => fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
// The stream's hello, loss or return: the screen hears it with no navigation and no Try again.
const setPolicy = (next: unknown) => act(() => { mockPolicy = next; mockPolicyListeners.forEach(listener => listener()); });
const navigate = (request: Record<string, unknown>) => {
  let result: boolean | undefined;
  act(() => { result = webView().props.onShouldStartLoadWithRequest(request); });
  return result;
};

beforeEach(async () => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, 'OS', 'ios');
  await AsyncStorage.clear();
  mockParams = { dashboardId: 'snow-report' };
  mockPolicy = policy; mockSpec = spec;
  currentCatalog = catalog([{ id: 'other', name: 'Other', kind: 'hosted-view', hosted: { url: 'https://boards.example.ts.net:8444/other/' } }, snow, hosted, adapter]);
  list.mockImplementation(async () => [{ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }] as never);
  get.mockImplementation(async () => ({ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', body: JSON.stringify(currentCatalog) }) as never);
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});

afterEach(() => {
  // No path through the viewer may hand a URL to the system browser.
  expect(openURL).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

describe('one viewer from the catalog alone', () => {
  test('Snow Report mounts at its catalog address with its catalog name and no bridge, credential or shared state', async () => {
    render(<DashboardScreen />);
    expect(screen.getByLabelText('Loading dashboard')).toBeVisible();
    const props = (await screen.findByTestId('dashboard-webview')).props;
    expect(screen.getByRole('header', { name: 'Snow Report' })).toBeVisible();
    expect(props.source).toEqual({ uri: snowUrl });
    expect(props).toMatchObject({
      originWhitelist: ['*'], javaScriptCanOpenWindowsAutomatically: false, sharedCookiesEnabled: false,
      thirdPartyCookiesEnabled: false, incognito: true, allowFileAccess: false, allowsBackForwardNavigationGestures: false,
      allowsLinkPreview: false,
    });
    for (const key of ['onMessage', 'injectedJavaScript', 'injectedJavaScriptBeforeContentLoaded', 'injectedJavaScriptObject', 'headers', 'applicationNameForUserAgent', 'userAgent']) {
      expect(props[key]).toBeUndefined();
    }
    expect(props.source.headers).toBeUndefined();
    expect(get).toHaveBeenCalledWith('local:example-catalog', 'dashboard-catalog', spec);
    expect(screen.queryByTestId('design-webview')).toBeNull();
  });

  test('a changed catalog address is followed', async () => {
    currentCatalog = catalog([{ ...snow, hosted: { url: 'https://moved.example.ts.net:9100/snow/' } }]);
    render(<DashboardScreen />);
    expect((await screen.findByTestId('dashboard-webview')).props.source).toEqual({ uri: 'https://moved.example.ts.net:9100/snow/' });
  });

  test('a made-up hosted view present only in the catalog opens at its address', async () => {
    mockParams = { dashboardId: 'sample-view' };
    render(<DashboardScreen />);
    expect((await screen.findByTestId('dashboard-webview')).props.source).toEqual({ uri: viewUrl });
    expect(screen.getByRole('header', { name: 'Sample View' })).toBeVisible();
  });

  test.each([
    [undefined, adapterPage],
    ['project', `${adapterPage}/project`],
    ['project/model', `${adapterPage}/project/model`],
    ['project/model/view', `${adapterPage}/project/model/view`],
  ])('a made-up adapter opens its embed page at target %j', async (target, uri) => {
    mockParams = { dashboardId: 'sample-adapter', ...(target ? { target } : {}) };
    render(<DashboardScreen />);
    expect((await screen.findByTestId('dashboard-webview')).props.source).toEqual({ uri });
    expect(screen.getByRole('header', { name: 'Sample Adapter' })).toBeVisible();
    expect(navigate({ url: uri, isTopFrame: true })).toBe(true);
  });

  test('a made-up second hosted view nested under Snow Report\'s path opens by exact id and address in the same private view', async () => {
    const audioUrl = 'https://boards.example.ts.net:8444/snow-report/sample-audio/';
    currentCatalog = catalog([snow, { id: 'sample-audio', name: 'Sample Audio', kind: 'hosted-view', hosted: { url: audioUrl } }]);
    const settings = (props: Record<string, unknown>) => Object.fromEntries(Object.entries(props)
      .filter(([key, value]) => typeof value !== 'function' && key !== 'source'));
    const first = render(<DashboardScreen />);
    const snowProps = settings((await screen.findByTestId('dashboard-webview')).props);
    first.unmount();
    mockParams = { dashboardId: 'sample-audio' };
    render(<DashboardScreen />);
    const props = (await screen.findByTestId('dashboard-webview')).props;
    expect(props.source).toEqual({ uri: audioUrl });
    expect(screen.getByRole('header', { name: 'Sample Audio' })).toBeVisible();
    expect(settings(props)).toEqual(snowProps);
    // Every hosted view may play sound and inline media, so a page can start Web Audio from a tap or on load.
    expect(props).toMatchObject({ allowsInlineMediaPlayback: true, mediaPlaybackRequiresUserAction: false });
    expect(props.injectedJavaScript).toBeUndefined();
    // Nested addresses each admit only their own entry: inside one, the other is a refused load.
    expect(navigate({ url: audioUrl, isTopFrame: true })).toBe(true);
    expect(navigate({ url: snowUrl, isTopFrame: true, navigationType: 'click' })).toBe(false);
    expect(screen.queryByText(/did not load/)).toBeNull();
    expect(navigate({ url: snowUrl, isTopFrame: true, navigationType: 'other' })).toBe(false);
    await screen.findByText('Sample Audio did not load');
  });

  test('an adapter page gets no media settings and no link preview', async () => {
    mockParams = { dashboardId: 'sample-adapter' };
    render(<DashboardScreen />);
    const props = (await screen.findByTestId('dashboard-webview')).props;
    expect(props.allowsInlineMediaPlayback).toBeUndefined();
    expect(props.mediaPlaybackRequiresUserAction).toBeUndefined();
    expect(props.allowsLinkPreview).toBe(false);
  });

  test('unrelated route parameters cannot supply an address', async () => {
    mockParams = { dashboardId: 'sample-view', url: 'https://elsewhere.example.ts.net/', uri: 'https://elsewhere.example.ts.net/' };
    render(<DashboardScreen />);
    expect((await screen.findByTestId('dashboard-webview')).props.source).toEqual({ uri: viewUrl });
  });
});

describe('Dashboard unavailable: the catalog was read and the board cannot open here', () => {
  test.each([
    ['removed from the catalog', 'sample-view', undefined, () => { currentCatalog = catalog([snow]); }],
    ['removed adapter', 'sample-adapter', undefined, () => { currentCatalog = catalog([snow]); }],
    ['hidden', 'sample-view', undefined, () => { currentCatalog = catalog([{ ...hosted, visible: false }]); }],
    ['an adapter with host actions', 'sample-adapter', undefined, () => { currentCatalog = catalog([{ ...adapter, actions: ['assetList'] }]); }],
    ['a report', 'sample-report', undefined, () => { currentCatalog = catalog([{ id: 'sample-report', name: 'Sample Report', kind: 'report', report: { spec_id: 'example__reports', asset_id_prefix: 'sample-', key_format: '[0-9]{8}', rev_width: 0, writer_enforced: false, select: 'latest', list: true, history_limit: 5 } }]); }],
    ['a built-in', 'sample-built-in', undefined, () => { currentCatalog = catalog([{ id: 'sample-built-in', name: 'Sample', kind: 'built-in' }]); }],
    ['an uppercase host', 'sample-view', undefined, () => { currentCatalog = catalog([{ ...hosted, hosted: { url: 'https://Views.example.ts.net:9000/sample-view/' } }]); }],
    ['a default port written out', 'sample-view', undefined, () => { currentCatalog = catalog([{ ...hosted, hosted: { url: 'https://views.example.ts.net:443/sample-view/' } }]); }],
    ['a dotted path', 'sample-view', undefined, () => { currentCatalog = catalog([{ ...hosted, hosted: { url: 'https://views.example.ts.net:9000/x/../sample-view/' } }]); }],
    ['an encoded path', 'sample-view', undefined, () => { currentCatalog = catalog([{ ...hosted, hosted: { url: 'https://views.example.ts.net:9000/sample%2Dview/' } }]); }],
    ['a hosted view given a target', 'sample-view', 'project', () => {}],
    ['a fourth target segment', 'sample-adapter', 'a/b/c/d', () => {}],
    ['a malformed target', 'sample-adapter', 'A/..', () => {}],
    ['an empty target', 'sample-adapter', '', () => {}],
    ['an empty target segment', 'sample-adapter', 'project//model', () => {}],
    ['a trailing target slash', 'sample-adapter', 'project/', () => {}],
    ['an uppercase id', 'Sample-Adapter', undefined, () => {}],
    ['an id with a path', 'sample-adapter/project', undefined, () => {}],
    ['an id with dot segments', '../sample-adapter', undefined, () => {}],
    ['an unknown id', 'not-in-catalog', undefined, () => {}],
    ['an unset catalog', 'sample-view', undefined, () => { mockSpec = undefined; }],
  ])('%s', async (_case, dashboardId, target, arrange) => {
    arrange();
    mockParams = { dashboardId, ...(target !== undefined ? { target } : {}) };
    render(<DashboardScreen />);
    expect(await screen.findByText('Dashboard unavailable')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByTestId('dashboard-webview')).toBeNull();
    expect(screen.getByRole('header', { name: 'Dashboard' })).toBeVisible();
  });
});

test.each([
  ['absent', undefined],
  ['false', false],
  ['not a boolean', 'true'],
])('while the live policy\'s dashboardEmbed is %s an adapter route is unavailable and a hosted view still opens', async (_case, value) => {
  const { dashboardEmbed: _drop, ...live } = policy;
  mockPolicy = value === undefined ? live : { ...live, dashboardEmbed: value };
  mockParams = { dashboardId: 'sample-adapter', target: 'project' };
  const adapterView = render(<DashboardScreen />);
  expect(await screen.findByText('Dashboard unavailable')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  expect(screen.queryByTestId('dashboard-webview')).toBeNull();
  adapterView.unmount();
  mockParams = { dashboardId: 'sample-view' };
  render(<DashboardScreen />);
  expect((await screen.findByTestId('dashboard-webview')).props.source).toEqual({ uri: viewUrl });
});

test('a cached adapter route with no live policy is unavailable, not a failure to retry', async () => {
  mockParams = { dashboardId: 'sample-adapter' };
  const first = render(<DashboardScreen />);
  await screen.findByTestId('dashboard-webview');
  await waitFor(async () => expect(await AsyncStorage.getItem(`dashboard-catalog:${spec}`)).toContain('sample-adapter'));
  first.unmount();
  list.mockRejectedValue(new Error('offline'));
  mockPolicy = null;
  render(<DashboardScreen />);
  expect(await screen.findByText('Dashboard unavailable')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  expect(screen.queryByTestId('dashboard-webview')).toBeNull();
});

describe('the live policy changes while the screen is open, with no navigation and no Try again', () => {
  test.each([
    ['a hosted page', 'sample-view', undefined, viewUrl],
    ['an adapter page', 'sample-adapter', 'project', `${adapterPage}/project`],
  ])('%s stays mounted, unreloaded, while the connection drops and the same policy returns', async (_case, dashboardId, target, uri) => {
    mockParams = { dashboardId, ...(target ? { target } : {}) };
    render(<DashboardScreen />);
    const page = await screen.findByTestId('dashboard-webview');
    const reads = get.mock.calls.length + list.mock.calls.length;
    setPolicy(null);
    await act(async () => {});
    expect(screen.getByTestId('dashboard-webview')).toBe(page);
    // Nothing can load meanwhile: without a policy the guard refuses even the built address.
    expect(navigate({ url: uri, isTopFrame: true, navigationType: 'click' })).toBe(false);
    expect(screen.getByTestId('dashboard-webview')).toBe(page);
    setPolicy({ ...policy });
    await act(async () => {});
    expect(screen.getByTestId('dashboard-webview')).toBe(page);
    expect(page.props.source).toEqual({ uri });
    expect(get.mock.calls.length + list.mock.calls.length).toBe(reads);
    expect(navigate({ url: uri, isTopFrame: true, navigationType: 'reload' })).toBe(true);
  });

  test('a policy that returns after a drop and no longer builds the address unmounts the page', async () => {
    render(<DashboardScreen />);
    const page = await screen.findByTestId('dashboard-webview');
    setPolicy(null);
    await act(async () => {});
    expect(screen.getByTestId('dashboard-webview')).toBe(page);
    setPolicy({ tailnetSuffix: 'other.ts.net', pentacleOrigin: 'https://chat.other.ts.net' });
    expect(await screen.findByText('Snow Report did not load')).toBeVisible();
    expect(screen.queryByTestId('dashboard-webview')).toBeNull();
  });

  test('a hosted page opens when a late hello brings the policy', async () => {
    mockPolicy = null;
    render(<DashboardScreen />);
    await unreadable();
    setPolicy(policy);
    expect((await screen.findByTestId('dashboard-webview')).props.source).toEqual({ uri: snowUrl });
  });

  test('a hosted page whose address the new policy refuses is unmounted', async () => {
    render(<DashboardScreen />);
    await screen.findByTestId('dashboard-webview');
    setPolicy({ tailnetSuffix: 'other.ts.net', pentacleOrigin: 'https://chat.other.ts.net' });
    expect(await screen.findByText('Snow Report did not load')).toBeVisible();
    expect(screen.queryByTestId('dashboard-webview')).toBeNull();
  });

  test('a policy that still builds the same address keeps the page', async () => {
    render(<DashboardScreen />);
    const page = await screen.findByTestId('dashboard-webview');
    const reads = get.mock.calls.length;
    setPolicy({ ...policy, dashboardEmbed: false });
    expect(screen.getByTestId('dashboard-webview')).toBe(page);
    expect(get.mock.calls.length).toBe(reads);
  });

  test.each([
    ['withdrawn', { ...policy, dashboardEmbed: false }],
    ['absent', { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net' }],
    ['not a boolean', { ...policy, dashboardEmbed: 'true' }],
  ])('an open adapter page is unmounted when the embed policy is %s, and opens again when it is true', async (_case, next) => {
    mockParams = { dashboardId: 'sample-adapter', target: 'project' };
    render(<DashboardScreen />);
    await screen.findByTestId('dashboard-webview');
    setPolicy(next);
    expect(await screen.findByText('Dashboard unavailable')).toBeVisible();
    expect(screen.queryByTestId('dashboard-webview')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    setPolicy({ ...policy });
    expect((await screen.findByTestId('dashboard-webview')).props.source).toEqual({ uri: `${adapterPage}/project` });
  });
});

describe('Dashboard did not load: the catalog or the policy cannot be read', () => {
  test.each([
    ['catalog read fails with no cache', () => { list.mockRejectedValue(new Error('offline')); }],
    ['catalog is malformed', () => { currentCatalog = { ...catalog([snow]), extra: true }; }],
    ['catalog needs a newer host', () => { currentCatalog = { ...catalog([snow]), requires: { host_api: 3 } }; }],
    ['policy is unavailable', () => { mockPolicy = null; }],
    ['policy is malformed', () => { mockPolicy = { tailnetSuffix: 'example.com', pentacleOrigin: 'https://chat.example.com' }; }],
  ])('%s: Try again re-reads both', async (_case, arrange) => {
    arrange();
    render(<DashboardScreen />);
    await unreadable();
    expect(screen.queryByTestId('dashboard-webview')).toBeNull();
    const reads = get.mock.calls.length + list.mock.calls.length;
    list.mockImplementation(async () => [{ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }] as never);
    currentCatalog = catalog([snow]);
    mockPolicy = policy;
    retry();
    expect((await screen.findByTestId('dashboard-webview')).props.source).toEqual({ uri: snowUrl });
    expect(get.mock.calls.length + list.mock.calls.length).toBeGreaterThan(reads);
  });

  test('a valid cached catalog is used when the read fails, still under the live policy', async () => {
    const first = render(<DashboardScreen />);
    await screen.findByTestId('dashboard-webview');
    await waitFor(async () => expect(await AsyncStorage.getItem(`dashboard-catalog:${spec}`)).toContain('snow-report'));
    first.unmount();
    list.mockRejectedValue(new Error('offline'));
    const cached = render(<DashboardScreen />);
    expect((await screen.findByTestId('dashboard-webview')).props.source).toEqual({ uri: snowUrl });
    cached.unmount();
    mockPolicy = null;
    render(<DashboardScreen />);
    await unreadable();
  });
});

describe('<Name> did not load: the page itself fails', () => {
  const pageFailed = (name = 'Snow Report') => screen.findByText(`${name} did not load`);

  test.each([
    ['HTTP 401', (props: any) => props.onHttpError({ nativeEvent: { statusCode: 401, url: snowUrl } })],
    ['HTTP 404', (props: any) => props.onHttpError({ nativeEvent: { statusCode: 404, url: snowUrl } })],
    ['HTTP 500', (props: any) => props.onHttpError({ nativeEvent: { statusCode: 500, url: snowUrl } })],
    ['network error', (props: any) => props.onError({ nativeEvent: { code: -1009, description: 'offline' } })],
    ['process loss', (props: any) => props.onContentProcessDidTerminate({ nativeEvent: {} })],
    ['a redirect to a sign-in page', (props: any) => props.onShouldStartLoadWithRequest({ url: 'https://login.example.com/signin', isTopFrame: true, navigationType: 'other' })],
    ['a same-tailnet redirect', (props: any) => props.onShouldStartLoadWithRequest({ url: 'https://boards.example.ts.net:8444/other/', isTopFrame: true, navigationType: 'other' })],
  ])('%s shows the failure and Try again re-reads the catalog and rebuilds the address', async (_case, trigger) => {
    render(<DashboardScreen />);
    await screen.findByTestId('dashboard-webview');
    act(() => { trigger(webView().props); });
    await pageFailed();
    expect(screen.queryByTestId('dashboard-webview')).toBeNull();
    const reads = get.mock.calls.length;
    currentCatalog = catalog([{ ...snow, hosted: { url: 'https://moved.example.ts.net:9100/snow/' } }]);
    retry();
    expect((await screen.findByTestId('dashboard-webview')).props.source).toEqual({ uri: 'https://moved.example.ts.net:9100/snow/' });
    expect(get.mock.calls.length).toBe(reads + 1);
  });

  test('an adapter page that answers 404, as a host without identity sign-in does, shows the failure', async () => {
    mockParams = { dashboardId: 'sample-adapter', target: 'project' };
    render(<DashboardScreen />);
    await screen.findByTestId('dashboard-webview');
    act(() => webView().props.onHttpError({ nativeEvent: { statusCode: 404, url: `${adapterPage}/project` } }));
    await pageFailed('Sample Adapter');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test.each([
    ['another tailnet', () => { mockPolicy = { tailnetSuffix: 'other.ts.net', pentacleOrigin: 'https://chat.other.ts.net' }; }],
    ['the Pentacle host itself', () => { currentCatalog = catalog([{ ...snow, hosted: { url: 'https://chat.example.ts.net:8444/snow-report/' } }]); }],
    ['the gallery address that only Design may open', () => { currentCatalog = catalog([{ ...snow, hosted: { url: 'https://chat.example.ts.net/designs/' } }]); }],
  ])('an address the live policy refuses (%s) never mounts and offers Try again', async (_case, arrange) => {
    arrange();
    render(<DashboardScreen />);
    await pageFailed();
    expect(screen.queryByTestId('dashboard-webview')).toBeNull();
    mockPolicy = policy;
    currentCatalog = catalog([snow]);
    retry();
    expect((await screen.findByTestId('dashboard-webview')).props.source).toEqual({ uri: snowUrl });
  });

  test('HTTP errors from other documents do not replace the page', async () => {
    render(<DashboardScreen />);
    await screen.findByTestId('dashboard-webview');
    act(() => webView().props.onHttpError({ nativeEvent: { statusCode: 404, url: `${snowUrl}data.json` } }));
    expect(webView().props.source).toEqual({ uri: snowUrl });
  });

  test('a policy change the screen has not yet heard still refuses even the built address', async () => {
    render(<DashboardScreen />);
    await screen.findByTestId('dashboard-webview');
    mockPolicy = null;
    expect(navigate({ url: snowUrl, isTopFrame: true, navigationType: 'reload' })).toBe(false);
    // A refused load fails visibly; an absent policy alone resolves nothing.
    await pageFailed();
    expect(screen.queryByTestId('dashboard-webview')).toBeNull();
  });
});

describe('navigation inside the page', () => {
  test.each([
    ['hosted view', 'sample-view', undefined, viewUrl],
    ['adapter page', 'sample-adapter', 'project/model', `${adapterPage}/project/model`],
  ])('%s: links, popups and child frames are refused in place and nothing opens the system browser', async (_case, dashboardId, target, uri) => {
    mockParams = { dashboardId, ...(target ? { target } : {}) };
    render(<DashboardScreen />);
    await screen.findByTestId('dashboard-webview');
    expect(navigate({ url: uri, isTopFrame: true, navigationType: 'other' })).toBe(true);
    expect(navigate({ url: uri, isTopFrame: true, navigationType: 'reload' })).toBe(true);
    expect(navigate({ url: 'https://external.example.com/page', isTopFrame: true, navigationType: 'click' })).toBe(false);
    expect(navigate({ url: 'https://external.example.com/', hasTargetFrame: false, navigationType: 'click' })).toBe(false);
    expect(navigate({ url: uri, hasTargetFrame: false })).toBe(false);
    for (const frame of [uri, 'about:srcdoc', 'about:blank', 'https://external.example.com/frame']) {
      expect(navigate({ url: frame, isTopFrame: false })).toBe(false);
    }
    act(() => webView().props.onOpenWindow({ nativeEvent: { targetUrl: 'https://external.example.com/' } }));
    expect(webView().props.source).toEqual({ uri });
    expect(screen.queryByText(/did not load/)).toBeNull();
  });

  test('stale resolution after Back and stale WebView callbacks after retry cannot mount or overwrite state', async () => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    list.mockImplementationOnce(async () => { await pending; return [{ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }] as never; });
    const view = render(<DashboardScreen />);
    view.unmount();
    await act(async () => release());
    expect(view.toJSON()).toBeNull();

    render(<DashboardScreen />);
    const old = (await screen.findByTestId('dashboard-webview')).props;
    act(() => old.onError({ nativeEvent: {} }));
    await screen.findByText('Snow Report did not load');
    retry();
    await screen.findByTestId('dashboard-webview');
    act(() => { old.onError({ nativeEvent: {} }); old.onContentProcessDidTerminate({ nativeEvent: {} }); });
    act(() => { expect(old.onShouldStartLoadWithRequest({ url: 'https://boards.example.ts.net:8444/other/', isTopFrame: true })).toBe(false); });
    expect(webView().props.source).toEqual({ uri: snowUrl });
    expect(screen.queryByText('Snow Report did not load')).toBeNull();
  });
});

describe('the first load has a limit; a loaded page never fails by it', () => {
  const failed = () => screen.queryByText('Snow Report did not load');
  const loading = () => screen.queryByLabelText('Loading Snow Report');
  const wait = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
  // Finding the page moves the fake clock, so count from the moment the page set its limit.
  let limitAt = 0;
  let limit: ReturnType<typeof setTimeout> | undefined;
  const toLimit = () => limitAt - jest.now();
  beforeEach(() => {
    jest.useFakeTimers();
    limit = undefined;
    const set = global.setTimeout;
    jest.spyOn(global, 'setTimeout').mockImplementation(((callback: () => void, ms?: number) => {
      const timer = set(callback, ms);
      if (ms === LIMIT) { limitAt = jest.now() + LIMIT; limit = timer; }
      return timer;
    }) as typeof setTimeout);
  });
  afterEach(() => { jest.useRealTimers(); });

  test('the indicator shows while the first load runs, and the page fails at the limit, not before', async () => {
    render(<DashboardScreen />);
    const page = await screen.findByTestId('dashboard-webview');
    expect(loading()).toBeVisible();
    wait(toLimit() - 1);
    expect(screen.getByTestId('dashboard-webview')).toBe(page);
    expect(loading()).toBeVisible();
    expect(failed()).toBeNull();
    wait(1);
    expect(await screen.findByText('Snow Report did not load')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(screen.queryByTestId('dashboard-webview')).toBeNull();
  });

  test('a load that finishes just before the limit stays, also while the policy is absent', async () => {
    render(<DashboardScreen />);
    const page = await screen.findByTestId('dashboard-webview');
    wait(toLimit() - 1);
    act(() => page.props.onLoad({ nativeEvent: { url: snowUrl } }));
    expect(loading()).toBeNull();
    wait(LIMIT * 3);
    setPolicy(null);
    wait(LIMIT * 3);
    expect(screen.getByTestId('dashboard-webview')).toBe(page);
    expect(failed()).toBeNull();
  });

  test('an error before the limit shows the same failed state once, and the limit adds nothing', async () => {
    render(<DashboardScreen />);
    const page = await screen.findByTestId('dashboard-webview');
    wait(LIMIT / 2);
    act(() => page.props.onError({ nativeEvent: { code: -1003, description: 'host not found' } }));
    expect(await screen.findByText('Snow Report did not load')).toBeVisible();
    wait(LIMIT * 2);
    expect(screen.getAllByText('Snow Report did not load')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
  });

  test('Try again re-reads the catalog and starts a new limit for the new page', async () => {
    render(<DashboardScreen />);
    await screen.findByTestId('dashboard-webview');
    wait(toLimit());
    await screen.findByText('Snow Report did not load');
    const reads = get.mock.calls.length;
    retry();
    const again = await screen.findByTestId('dashboard-webview');
    expect(get.mock.calls.length).toBe(reads + 1);
    expect(loading()).toBeVisible();
    wait(toLimit() - 1);
    expect(failed()).toBeNull();
    act(() => again.props.onLoad({ nativeEvent: { url: snowUrl } }));
    wait(LIMIT * 2);
    expect(screen.getByTestId('dashboard-webview')).toBe(again);
    expect(failed()).toBeNull();
  });

  test('leaving the screen clears the limit', async () => {
    const view = render(<DashboardScreen />);
    await screen.findByTestId('dashboard-webview');
    expect(limit).toBeDefined();
    // React's act queues a fake microtask of its own, so count only the change unmount makes.
    const pending = jest.getTimerCount();
    const clear = jest.spyOn(global, 'clearTimeout');
    view.unmount();
    expect(clear).toHaveBeenCalledWith(limit);
    expect(jest.getTimerCount()).toBe(pending - 1);
  });
});

test('Back pops the native route, with the existing fallback when there is no history', async () => {
  render(<DashboardScreen />);
  await screen.findByTestId('dashboard-webview');
  fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(mockBack).toHaveBeenCalledTimes(1);
  mockCanGoBack.mockReturnValue(false);
  fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(mockReplace).toHaveBeenCalledWith('/dashboards');
});

test('Design stays on its own screen and never reads the catalog', async () => {
  mockParams = { dashboardId: 'design' };
  currentCatalog = catalog([{ ...hosted, id: 'design', name: 'Design impostor' }]);
  render(<DashboardScreen />);
  expect(screen.getByTestId('design-webview').props.source).toEqual({ uri: 'https://chat.example.ts.net/next/embed/design' });
  expect(screen.queryByTestId('dashboard-webview')).toBeNull();
  await act(async () => {});
  expect(list).not.toHaveBeenCalled();
});

test('other platforms keep the unavailable placeholder', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  render(<DashboardScreen />);
  expect(screen.getByText('Dashboard unavailable')).toBeVisible();
  await act(async () => {});
  expect(screen.queryByTestId('dashboard-webview')).toBeNull();
  expect(list).not.toHaveBeenCalled();
});
