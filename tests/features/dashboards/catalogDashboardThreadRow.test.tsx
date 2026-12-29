// A catalog dashboard link in thread history: the real Threads screen and shared chat row, with the thread ledger and
// the asset reads isolated. Same wire mocks as tests/threadChatSurface.test.tsx. Made-up boards only.
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import ThreadsScreen from '../../../app/(tabs)/threads';
import { resetDashboardCatalogForTests } from '../../../src/features/dashboards/dashboardCatalogStore';
import * as assets from '../../../src/services/pentacleAssets';
import { ImageViewerModal } from '../../../src/components/ImageViewerModal';

const mockData = require('../../../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const mockSocket = { ready: true, socketGeneration: 1, scopeGeneration: 1 };
const mockRead = jest.fn();
const mockPolicy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net', dashboardEmbed: true };
const mockFetchBlob = jest.fn();
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => ({}) }));
jest.mock('../../../src/services/pentacleStream', () => ({
  voiceTransportSnapshot: () => mockSocket, subscribeVoiceTransport: () => () => {}, observePentacleStream: () => () => {},
  subscribeAssistantOriginsChanged: () => () => {},
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (state: any) => unknown, equal: (a: unknown, b: unknown) => boolean = Object.is) => {
    // As the stream does, an equal answer keeps its identity.
    const kept = jest.requireActual<typeof import('react')>('react').useRef<{ value: unknown }>(undefined);
    const value = select({ sessions: [], notifications: [], workLanes: null });
    if (!kept.current || !equal(kept.current.value, value)) kept.current = { value };
    return kept.current.value;
  }, useThreadLaneInventoryCurrent: () => false,
  readThreadLedger: (...args: unknown[]) => mockRead(...args),
  readLatestThreadTimeline: async (id: string, requestId: string) => ({ page: await mockRead({ type: 'thread_ledger.timeline', thread: id, full: true }, requestId), coveredConfirmed: new Set<string>() }),
  createThreadSendBinding: async () => ({ isCurrent: () => false }),
  fetchBlobBase64: (...args: unknown[]) => mockFetchBlob(...args),
  bindThreadOpening: async () => ({}),
  // One value until it changes, as the stream returns it.
  getHostedDashboardPolicy: () => mockPolicy,
  subscribeHostedDashboardPolicy: () => () => {},
}));
jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('../../helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('expo-secure-store', () => ({ deleteItemAsync: jest.fn(), getItemAsync: jest.fn().mockResolvedValue(null), setItemAsync: jest.fn() }));
jest.mock('../../../src/features/dashboards/catalogLoader', () => ({ ...jest.requireActual('../../../src/features/dashboards/catalogLoader'), getCatalogSpecId: () => 'example__dashboard_catalog' }));
jest.mock('../../../src/services/pentacleAssets', () => ({ ...jest.requireActual('../../../src/services/pentacleAssets'), listReportsBySpec: jest.fn(), getReportByOwner: jest.fn() }));

const adapter = { id: 'sample-models', name: 'Sample Models', kind: 'web-adapter', web: { script: 'web/sample-models.js', sha256: 'b'.repeat(64) } };
const catalog = { schema_version: 1, catalog_version: '0.3.0', package: { repo: 'example/catalog', commit: 'a'.repeat(40) }, requires: { host_api: 2 }, boards: [adapter] };

async function open(replyFields: object) {
  const entries = mockData.timeline.entries.slice(0, 2);
  entries[0] = { ...entries[0], ...replyFields };
  const last = entries[1];
  mockRead.mockReset().mockResolvedValueOnce(mockData.list).mockResolvedValueOnce(mockData.show)
    .mockResolvedValueOnce({ ...mockData.timeline, entries, next_key: [last.happened_at, last.subject_id, last.subject_kind, last.subject_stream] });
  render(<ThreadsScreen />);
  fireEvent.press(await screen.findByLabelText('Open Existing'));
  await screen.findByTestId('transcript-list');
}

beforeEach(() => {
  resetDashboardCatalogForTests();
  jest.mocked(assets.listReportsBySpec).mockReset().mockResolvedValue([{ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }] as never);
  jest.mocked(assets.getReportByOwner).mockReset().mockResolvedValue({ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', body: JSON.stringify(catalog) } as never);
});

test('a thread history row draws the catalog card and opens the board at its target', async () => {
  await open({ dashboard_link: { dashboard: 'sample-models', target: { path: ['sample-project', 'sample-model'] }, title: 'Sample model' } });
  fireEvent.press(await screen.findByTestId('dashboard-link-preview'));
  expect(screen.getByText('Sample Models')).toBeTruthy();
  expect(require('expo-router').router.push).toHaveBeenLastCalledWith({ pathname: '/pentacle/dashboard/[dashboardId]', params: {
    dashboardId: 'sample-models', target: 'sample-project/sample-model',
  }});
});

test('a thread history link to a board the catalog does not hold stays the ordinary message', async () => {
  const attachments = [{ key: 'b'.repeat(64), mime: 'image/png' }];
  const fs = require('expo-file-system/legacy');
  const spies = [jest.spyOn(fs, 'makeDirectoryAsync').mockResolvedValue(undefined), jest.spyOn(fs, 'getInfoAsync').mockResolvedValue({ exists: false }),
    jest.spyOn(fs, 'writeAsStringAsync').mockResolvedValue(undefined)];
  mockFetchBlob.mockResolvedValueOnce({ blob_sha: attachments[0].key,
    content_b64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=' });
  try {
    await open({ text: 'Sample caption', dashboard_link: { dashboard: 'not-in-catalog', title: 'Sample' }, attachments });
    // The catalog has been read and holds the other board; the row is still the ordinary message.
    await waitFor(() => expect(assets.getReportByOwner).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.getByText('Sample caption')).toBeTruthy();
    expect(screen.queryByTestId('dashboard-link-preview')).toBeNull();
    expect(screen.queryByTestId('dashboard-link-chip')).toBeNull();
    fireEvent.press(await screen.findByTestId('assistant-message-image-0'));
    expect(screen.UNSAFE_getByType(ImageViewerModal).props.gallery).not.toBeNull();
    expect(require('expo-router').router.push).not.toHaveBeenCalled();
  } finally { spies.forEach(spy => spy.mockRestore()); }
});
