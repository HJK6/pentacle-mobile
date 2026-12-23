// A link to a catalog dashboard in a chat row: the real TranscriptRow, the real shared reducer and the real catalog
// store, with only the asset reads isolated. Made-up boards only.
import React from 'react';
import { Platform } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  applyPentacleEvent,
  initialPentacleStreamState,
  selectSessionDetail,
  type PentacleEvent,
  type PentacleSessionSummary,
} from 'pentacle-chat-core';
import { TranscriptRow } from '../../../app/pentacle/session/[streamId]';
import { refreshDashboardCatalog, resetDashboardCatalogForTests } from '../../../src/features/dashboards/dashboardCatalogStore';
import * as assets from '../../../src/services/pentacleAssets';
import type { RenderAttachment } from '../../../src/types/renderAttachment';

let mockSpec: string | undefined;
let mockPolicy: unknown;
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@expo/vector-icons', () => ({ FontAwesome: 'FontAwesome' }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('expo-router', () => require('../../helpers/mocks/expoRouter').makeMock());
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { get dashboardCatalogSpecId() { return mockSpec; } } } } }));
jest.mock('../../../src/services/pentacleAssets', () => ({ ...jest.requireActual('../../../src/services/pentacleAssets'), listReportsBySpec: jest.fn(), getReportByOwner: jest.fn() }));

const list = jest.mocked(assets.listReportsBySpec);
const get = jest.mocked(assets.getReportByOwner);
const chrome = { border: '#222', surface: '#111', header: '#000', color: '#0f0', accent: '#0f0', label: 'fixture' } as any;
const picture: RenderAttachment[] = [{ uri: 'file:///tmp/sample-picture.png', width: 320, height: 200 }];
const adapter = { id: 'sample-models', name: 'Sample Models', kind: 'web-adapter', web: { script: 'web/sample-models.js', sha256: 'b'.repeat(64) } };
const hosted = { id: 'sample-view', name: 'Sample View', kind: 'hosted-view', hosted: { url: 'https://views.example.ts.net:9000/sample-view/' } };
const catalog = (boards: unknown[]) => ({ schema_version: 1, catalog_version: '0.3.0', package: { repo: 'example/catalog', commit: 'a'.repeat(40) }, requires: { host_api: 2 }, boards });
let currentCatalog: unknown;
const policyListeners = new Set<() => void>();
// The stream's hello, loss or return, heard with the catalog and the connection unchanged.
const setPolicy = (next: unknown) => act(() => { mockPolicy = next; policyListeners.forEach(listener => listener()); });

function linkRow(dashboardLink: unknown, text: string, attachments?: PentacleEvent['attachments']) {
  const stream = 'fixture:dashboard-chat';
  const time = '2026-12-23T00:00:00.000Z';
  const session: PentacleSessionSummary = {
    stream_id: stream, host: 'fixture', provider: 'codex', session_name: 'dashboard-chat',
    last_event_at: time, last_text: '', last_kind: '', draft: '', pending: false, working: false, online: true,
  };
  const event: PentacleEvent = {
    stream_id: stream, session_id: stream, host: 'fixture', provider: 'codex', session_name: 'dashboard-chat',
    timestamp: time, daemon_seq: 7, kind: 'ASSIST', text, raw: { dashboard_link: dashboardLink }, attachments,
  };
  const state = applyPentacleEvent({ ...initialPentacleStreamState, connected: true, sessions: [session] }, event);
  const item = selectSessionDetail(state, stream, { visibleCount: 'all' })?.transcriptItems[0];
  if (!item) throw new Error('Expected a durable assistant row');
  return item;
}
const png = [{ key: 'b'.repeat(64), mime: 'image/png' }];

beforeEach(async () => {
  jest.clearAllMocks();
  resetDashboardCatalogForTests();
  await AsyncStorage.clear();
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockSpec = 'example__dashboard_catalog';
  mockPolicy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net', dashboardEmbed: true };
  jest.spyOn(require('../../../src/services/pentacleStream'), 'getHostedDashboardPolicy').mockImplementation(() => mockPolicy);
  policyListeners.clear();
  jest.spyOn(require('../../../src/services/pentacleStream'), 'subscribeHostedDashboardPolicy').mockImplementation(((listener: () => void) => {
    policyListeners.add(listener);
    return () => { policyListeners.delete(listener); };
  }) as never);
  currentCatalog = catalog([adapter, hosted]);
  list.mockImplementation(async () => [{ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }] as never);
  get.mockImplementation(async () => ({ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', body: JSON.stringify(currentCatalog) }) as never);
});

afterEach(() => jest.restoreAllMocks());

test('with a picture and title: the preview, which opens the board at the link target', async () => {
  const openDashboard = jest.fn();
  const openDesign = jest.fn();
  const viewImage = jest.fn();
  const item = linkRow({ dashboard: 'sample-models', target: { path: ['sample-project', 'sample-model'] }, title: 'Sample model', subtitle: 'Sample project' }, 'Sample caption', png);
  render(<TranscriptRow item={item} chrome={chrome} attachments={picture} onOpenDesign={openDesign} onOpenDashboard={openDashboard} onPressAttachment={viewImage} />);
  const card = await screen.findByTestId('dashboard-link-preview');
  expect(screen.getByTestId('dashboard-link-image').props.source).toEqual({ uri: picture[0].uri });
  expect(screen.getByText('Sample Models · Sample project')).toBeTruthy();
  expect(screen.getByText('Sample caption')).toBeTruthy();
  // The picture is the preview's, not an ordinary attachment beside it.
  expect(screen.queryByTestId('assistant-message-image-0')).toBeNull();
  fireEvent.press(card);
  expect(openDashboard).toHaveBeenCalledWith('sample-models', ['sample-project', 'sample-model']);
  expect(openDesign).not.toHaveBeenCalled();
  expect(viewImage).not.toHaveBeenCalled();
});

test('with a title only: the text preview', async () => {
  const item = linkRow({ dashboard: 'sample-models', title: 'Sample model' }, 'Sample model');
  render(<TranscriptRow item={item} chrome={chrome} onOpenDesign={jest.fn()} onOpenDashboard={jest.fn()} />);
  await screen.findByTestId('dashboard-link-preview');
  expect(screen.queryByTestId('dashboard-link-image')).toBeNull();
  expect(screen.getByText('Sample Models')).toBeTruthy();
});

test('a bare link: the chip with the catalog name, under the message text, opening the board at home', async () => {
  const openDashboard = jest.fn();
  const item = linkRow({ dashboard: 'sample-view' }, 'Dashboard: sample-view');
  render(<TranscriptRow item={item} chrome={chrome} onOpenDesign={jest.fn()} onOpenDashboard={openDashboard} />);
  fireEvent.press(await screen.findByTestId('dashboard-link-chip'));
  expect(screen.getByText('Sample View')).toBeTruthy();
  expect(screen.getByText('Dashboard: sample-view')).toBeTruthy();
  expect(openDashboard).toHaveBeenCalledWith('sample-view', []);
});

test('a catalog that arrives after the row drew turns the ordinary message into the card, and losing the board turns it back', async () => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  list.mockImplementationOnce(async () => { await pending; return [{ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }] as never; });
  const viewImage = jest.fn();
  const item = linkRow({ dashboard: 'sample-models', title: 'Sample model' }, 'Sample caption', png);
  render(<TranscriptRow item={item} chrome={chrome} attachments={picture} onOpenDesign={jest.fn()} onOpenDashboard={jest.fn()} onPressAttachment={viewImage} />);
  expect(screen.queryByTestId('dashboard-link-preview')).toBeNull();
  fireEvent.press(screen.getByTestId('assistant-message-image-0'));
  expect(viewImage).toHaveBeenCalledWith(picture[0].uri, 0);
  await act(async () => release());
  await screen.findByTestId('dashboard-link-preview');
  expect(screen.queryByTestId('assistant-message-image-0')).toBeNull();

  currentCatalog = catalog([hosted]);
  await act(async () => refreshDashboardCatalog());
  await waitFor(() => expect(screen.queryByTestId('dashboard-link-preview')).toBeNull());
  expect(screen.getByText('Sample caption')).toBeTruthy();
  expect(screen.getByTestId('assistant-message-image-0')).toBeTruthy();
});

test.each([
  ['an id the catalog does not hold', { dashboard: 'not-in-catalog', title: 'Sample' }, () => {}],
  ['an adapter with host actions', { dashboard: 'sample-models', title: 'Sample' }, () => { currentCatalog = catalog([{ ...adapter, actions: ['assetList'] }]); }],
  ['a hidden board', { dashboard: 'sample-view', title: 'Sample' }, () => { currentCatalog = catalog([{ ...hosted, visible: false }]); }],
  ['a built-in board', { dashboard: 'sample-built-in', title: 'Sample' }, () => { currentCatalog = catalog([{ id: 'sample-built-in', name: 'Sample Built-in', kind: 'built-in' }]); }],
  ['a hosted view given a target', { dashboard: 'sample-view', target: { path: ['a'] }, title: 'Sample' }, () => {}],
  ['no catalog configured', { dashboard: 'sample-models', title: 'Sample' }, () => { mockSpec = undefined; }],
  ['an adapter while the policy has no dashboardEmbed', { dashboard: 'sample-models', title: 'Sample' }, () => { mockPolicy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net' }; }],
])('%s: the ordinary message, its text and its picture with its viewer', async (_case, link, arrange) => {
  arrange();
  const openDashboard = jest.fn();
  const viewImage = jest.fn();
  const item = linkRow(link, 'Ordinary caption', png);
  expect(item.dashboardLink).toEqual(link);
  render(<TranscriptRow item={item} chrome={chrome} attachments={picture} onOpenDesign={jest.fn()} onOpenDashboard={openDashboard} onPressAttachment={viewImage} />);
  await act(async () => {});
  await act(async () => {});
  expect(screen.queryByTestId('dashboard-link-preview')).toBeNull();
  expect(screen.queryByTestId('dashboard-link-chip')).toBeNull();
  expect(screen.getByText('Ordinary caption')).toBeTruthy();
  fireEvent.press(screen.getByTestId('assistant-message-image-0'));
  expect(viewImage).toHaveBeenCalledWith(picture[0].uri, 0);
  expect(openDashboard).not.toHaveBeenCalled();
});

test('other platforms show the ordinary message and never read the catalog', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const item = linkRow({ dashboard: 'sample-models', title: 'Sample model' }, 'Ordinary caption', png);
  render(<TranscriptRow item={item} chrome={chrome} attachments={picture} onOpenDesign={jest.fn()} onOpenDashboard={jest.fn()} />);
  await act(async () => {});
  expect(screen.queryByTestId('dashboard-link-preview')).toBeNull();
  expect(screen.getByTestId('assistant-message-image-0')).toBeTruthy();
  expect(list).not.toHaveBeenCalled();
});

test('a Design link beside them is unchanged and never reads the catalog', async () => {
  const openDesign = jest.fn();
  const target = { project_id: 'delivery', design_id: 'delivery-board', view_id: 'prototype' };
  const item = linkRow({ dashboard: 'design', target, title: 'Fixture prototype', subtitle: 'Delivery board' }, 'Synthetic caption', png);
  render(<TranscriptRow item={item} chrome={chrome} attachments={picture} onOpenDesign={openDesign} onOpenDashboard={jest.fn()} />);
  expect(screen.getByText('Design · Delivery board')).toBeTruthy();
  fireEvent.press(screen.getByTestId('design-link-preview'));
  expect(openDesign).toHaveBeenCalledWith(target);
  await act(async () => {});
  expect(list).not.toHaveBeenCalled();
});

test('an adapter card follows each live policy change in both directions with no refresh and no catalog read', async () => {
  const viewImage = jest.fn();
  mockPolicy = null;
  const item = linkRow({ dashboard: 'sample-models', title: 'Sample model' }, 'Sample caption', png);
  render(<TranscriptRow item={item} chrome={chrome} attachments={picture} onOpenDesign={jest.fn()} onOpenDashboard={jest.fn()} onPressAttachment={viewImage} />);
  await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  await act(async () => {});
  const reads = list.mock.calls.length + get.mock.calls.length;
  const live = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net' };
  const card = () => screen.queryByTestId('dashboard-link-preview') !== null;
  expect(card()).toBe(false);
  for (const [next, shown] of [
    [{ ...live, dashboardEmbed: true }, true], [{ ...live, dashboardEmbed: false }, false], [{ ...live, dashboardEmbed: true }, true],
    [live, false], [{ ...live, dashboardEmbed: true }, true], [{ ...live, dashboardEmbed: 'true' }, false],
    [{ ...live, dashboardEmbed: true }, true], [null, false],
  ] as const) {
    setPolicy(next);
    expect(card()).toBe(shown);
    // Without the card the row is the ordinary message, with its picture and viewer.
    if (!shown) expect(screen.getByTestId('assistant-message-image-0')).toBeTruthy();
  }
  expect(list.mock.calls.length + get.mock.calls.length).toBe(reads);
});

test('a hosted link the live policy refuses stays the ordinary picture; offline it is the card', async () => {
  currentCatalog = catalog([adapter, { ...hosted, hosted: { url: 'https://views.other.ts.net:9000/sample-view/' } }]);
  const viewImage = jest.fn();
  const openDashboard = jest.fn();
  const item = linkRow({ dashboard: 'sample-view', title: 'Sample view' }, 'Sample caption', png);
  render(<TranscriptRow item={item} chrome={chrome} attachments={picture} onOpenDesign={jest.fn()} onOpenDashboard={openDashboard} onPressAttachment={viewImage} />);
  await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  await act(async () => {});
  expect(screen.queryByTestId('dashboard-link-preview')).toBeNull();
  fireEvent.press(screen.getByTestId('assistant-message-image-0'));
  expect(viewImage).toHaveBeenCalledWith(picture[0].uri, 0);
  setPolicy(null);
  expect(screen.getByTestId('dashboard-link-preview')).toBeTruthy();
  expect(openDashboard).not.toHaveBeenCalled();
});
