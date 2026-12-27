import React from 'react';
import { Platform } from 'react-native';
import { router } from 'expo-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import DashboardsScreen from '../../../app/(tabs)/dashboards';
import { type Catalog } from '../../../src/features/dashboards/catalogLoader';
import { resetDesignGlanceForTests } from '../../../src/features/dashboards/designGlance';
import { resetSnowGlanceForTests } from '../../../src/features/dashboards/snowGlance';
import { reviewTilesFromDeck } from '../../../src/features/dashboards/reviewTiles';
import { selectQuestionDeck } from '../../../src/components/questions/questionSelectors';
import * as assets from '../../../src/services/pentacleAssets';
import { baseState, durableQuestion, session, SESSION_B, HOSTS_CONFIG } from '../../questions/fixtures';
import { fixtureCard, notificationFor } from '../../questions/typedFixture';
import listing from './fixtures/design_listing.json';
import snowData from './fixtures/snow_report_data.json';

let mockState: any;
let mockConnected = true;
const mockListeners = new Set<() => void>();
let mockPolicy: unknown;
const mockPolicyListeners = new Set<() => void>();
const POLICY = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net' };
const SNOW_PAGE = 'https://boards.example.ts.net:8444/snow-report/';
const SPEC = 'example__dashboard_catalog';

jest.mock('../../../src/features/dashboards/useDashboardsStream', () => ({
  useDashboardsStream: () => {
    const ReactActual = require('react');
    const [, update] = ReactActual.useReducer((n: number) => n + 1, 0);
    ReactActual.useEffect(() => { mockListeners.add(update); return () => { mockListeners.delete(update); }; }, []);
    return { deck: require('../../../src/components/questions/questionSelectors').selectQuestionDeck(mockState), connected: mockConnected };
  },
}));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { dashboardCatalogSpecId: 'example__dashboard_catalog' } } } }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useRouter: () => ({ push: jest.fn() }) }));
jest.mock('../../../src/services/pentacleStream', () => ({
  ...jest.requireActual('../../../src/services/pentacleStream'),
  getHostedDashboardPolicy: () => mockPolicy,
  subscribeHostedDashboardPolicy: (listener: () => void) => { mockPolicyListeners.add(listener); return () => { mockPolicyListeners.delete(listener); }; },
  fetchBlobBase64: async (sha: string) => ({ blob_sha: sha, content_b64: 'AAAA' }),
}));
jest.mock('../../../src/services/pentacleAssets', () => ({ ...jest.requireActual('../../../src/services/pentacleAssets'), listReportsBySpec: jest.fn(), getReportByOwner: jest.fn() }));
jest.mock('../../../src/components/Starfield', () => () => null);
jest.mock('../../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('../../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../../src/services/mobileTabsTelemetry', () => ({ logFocusedTab: jest.fn() }));
jest.mock('../../../src/utils/harnessRuntime', () => ({ useHarnessReady: () => true, getParam: jest.fn() }));

const push = jest.mocked(router.push);
const catalog = (boards: Catalog['boards']): Catalog => ({ schema_version: 1, catalog_version: '0.2.0+aaaaaaa', package: { repo: 'example/catalog', commit: 'a'.repeat(40) }, requires: { host_api: 1 }, boards });
const snowBoard: Catalog['boards'][number] = { id: 'snow-report', name: 'Snow Report', kind: 'hosted-view', hosted: { url: SNOW_PAGE } };
let currentCatalog: Catalog;

type Reply = { status: number; body?: unknown; etag?: string };
let replies: Record<string, Reply[]>;
const fetchMock = jest.fn(async (url: string, init?: any) => {
  const reply = replies[url]?.shift() ?? { status: 503 };
  return {
    ok: reply.status >= 200 && reply.status < 300, status: reply.status, url,
    headers: { get: (name: string) => name.toLowerCase() === 'etag' ? reply.etag ?? null : null },
    json: async () => JSON.parse(JSON.stringify(reply.body)),
    init,
  };
});
const LISTING = `${POLICY.pentacleOrigin}/api/designs`;
const SNOW = `${SNOW_PAGE}data.json`;

function review(id: string, createdAt: string, patch: (card: any) => void = () => undefined) {
  const source = fixtureCard('review');
  patch(source);
  const notification = notificationFor(source);
  return { ...notification, notification_id: id, dedup_key: id, created_at: createdAt, title: `Review ${id}`, question: { ...notification.question, question_id: `q-${id}` } };
}
function seed(notifications: any[]) {
  mockState = baseState({ sessions: [session(SESSION_B, 'Review')], notifications });
  mockListeners.forEach((listener) => listener());
}
const tiles = () => within(screen.getByTestId('dashboards-in-review-row')).getAllByRole('button');
const textOf = (id: string) => {
  const out: string[] = [];
  const walk = (node: any) => { if (typeof node === 'string') out.push(node); else node?.children?.forEach(walk); };
  walk(screen.getByTestId(id));
  return out.join('');
};

beforeAll(() => { (globalThis as any).fetch = fetchMock; });
// Several cases wait up to 4 s twice for the catalog and a glance; the 5 s default timed out on a loaded host.
jest.setTimeout(30_000);

beforeEach(async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  (globalThis as any).__PENTACLE_EXPO_CONFIG__ = HOSTS_CONFIG;
  require('../../../src/components/questions/typed/useQuestionPicture').clearQuestionPictures();
  await AsyncStorage.clear();
  resetDesignGlanceForTests();
  resetSnowGlanceForTests();
  push.mockReset();
  fetchMock.mockClear();
  mockPolicy = POLICY;
  replies = { [LISTING]: [{ status: 200, body: listing, etag: '"v1"' }], [SNOW]: [{ status: 200, body: snowData }] };
  mockConnected = true;
  seed([]);
  currentCatalog = catalog([snowBoard]);
  jest.mocked(assets.listReportsBySpec).mockReset().mockImplementation(async () => [{ asset_id: 'dashboard-catalog', title: 'Catalog', content_type: 'dashboard-catalog', stream_id: 'local:example-catalog' }] as any);
  jest.mocked(assets.getReportByOwner).mockReset().mockImplementation(async (_owner, id) => ({ asset_id: id, title: 'Catalog', content_type: 'dashboard-catalog', body: JSON.stringify(currentCatalog) }) as any);
});
afterEach(() => { jest.restoreAllMocks(); delete (globalThis as any).__PENTACLE_EXPO_CONFIG__; });

async function renderHome() {
  render(<DashboardsScreen />);
  await waitFor(() => expect(screen.getByTestId('dashboard-card-design-glance')).toBeTruthy());
}

it('observes Home settings without opening or retaining a stream subscription', async () => {
  const stream = jest.requireActual<typeof import('../../../src/services/pentacleStream')>(
    '../../../src/services/pentacleStream');
  const count = stream.__getPentacleStreamSubscriberCountForTests;
  expect(count()).toBe(0);
  const page = render(<DashboardsScreen />);
  try {
    expect(count()).toBe(0);
    await waitFor(() => expect(screen.getByTestId('dashboard-card-design-glance')).toBeTruthy());
    expect(count()).toBe(0);
  } finally {
    page.unmount();
  }
  expect(count()).toBe(0);
});

describe('U1 heading', () => {
  it('is headed Dashboards, with no In review group, loading line or cached line when nothing is in review', async () => {
    await renderHome();
    expect(screen.getByTestId('dashboards-title')).toHaveTextContent('Dashboards');
    expect(screen.queryByTestId('dashboards-in-review')).toBeNull();
    expect(screen.queryByText(/IN REVIEW/)).toBeNull();
    expect(screen.queryByText('Loading dashboard catalog…')).toBeNull();
    expect(screen.queryByTestId('dashboard-catalog-cached')).toBeNull();
  });

  it('keeps the unavailable catalog card above the dashboard cards', async () => {
    jest.mocked(assets.listReportsBySpec).mockRejectedValue(new Error('offline'));
    render(<DashboardsScreen />);
    await screen.findByTestId('dashboard-catalog-unavailable');
    expect(screen.getByTestId('dashboard-selector-design')).toBeTruthy();
  });
});

describe('U2 In review', () => {
  it('lists open reviews newest first with ties in deck order, with the count, pictures, badge, title and meta', async () => {
    const now = Date.now();
    const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
    seed([
      review('n-old', at(300)),
      review('n-new', at(20), (source) => { source.card.design.design_id = 'web'; }),
      review('n-tie-a', at(120)),
      review('n-tie-b', at(120), (source) => {
        source.card.design.screens.forEach((screen: any) => { screen.w = 390; screen.h = 844; });
        source.card.design.screens.length = 6;
      }),
    ]);
    await renderHome();
    expect(screen.getByTestId('dashboards-in-review-label')).toHaveTextContent('IN REVIEW · 4');
    expect(tiles()).toHaveLength(4);
    expect(textOf('dashboards-review-tile-0-meta')).toBe('WEB · 20M AGO');
    expect(textOf('dashboards-review-tile-1-meta')).toBe('GOVCON · 2H AGO');
    expect(textOf('dashboards-review-tile-3-meta')).toBe('GOVCON · 5H AGO');
    // A wide first screen shows one picture; a phone first screen shows three.
    expect(screen.getByTestId('dashboards-review-tile-1-picture-0')).toBeTruthy();
    expect(screen.queryByTestId('dashboards-review-tile-1-picture-1')).toBeNull();
    expect(screen.getByTestId('dashboards-review-tile-2-picture-2')).toBeTruthy();
    expect(textOf('dashboards-review-tile-1-count')).toBe('8');
    expect(textOf('dashboards-review-tile-2-count')).toBe('6');
    expect(screen.getByTestId('dashboards-review-tile-0-title').props.numberOfLines).toBe(1);
    expect(textOf('dashboards-review-tile-0-title')).toBe('Review n-new');
  });

  it('opens Design on that review as its set with its key, also when it is the second item of its notification', async () => {
    const second = durableQuestion(SESSION_B, 'n-pair', {
      created_at: new Date().toISOString(),
      question: {
        question_id: 'q-n-pair', producer_stream_id: SESSION_B, response_mode: 'single_choice', options: [], state: 'open', answer: null,
        questions: [
          { question_id: 'q-n-pair-a', response_mode: 'single_choice', prompt: 'First?', options: [{ label: 'A', value: 'a' }] },
          { question_id: 'q-n-pair-b', response_mode: fixtureCard('review').response_mode, header: 'The second one', options: fixtureCard('review').options, card: fixtureCard('review').card },
        ],
      },
    });
    seed([review('n-one', new Date(Date.now() - 60_000).toISOString()), second]);
    await renderHome();
    fireEvent.press(screen.getByTestId('dashboards-review-tile-0'));
    // The review's screens as the set, no screen current, the review's deck key; never the questions screen (U8).
    const set = fixtureCard('review').card.design.screens.map((item: any) => item.view_id).join(',');
    const design = (key: string) => ({ pathname: '/pentacle/dashboard/[dashboardId]', params: { dashboardId: 'design', projectId: 'altum', designId: 'govcon', viewIds: set, reviewKey: key, revisionId: fixtureCard('review').card.design.revision_id } });
    expect(push).toHaveBeenLastCalledWith(design('n-pair:1'));
    fireEvent.press(screen.getByTestId('dashboards-review-tile-1'));
    expect(push).toHaveBeenLastCalledWith(design('n-one:0'));
    expect(push.mock.calls.some(([href]: any[]) => href.pathname === '/pentacle/questions')).toBe(false);
  });

  it('lists neither a question that is not a design review nor one without a durable id', async () => {
    seed([durableQuestion(SESSION_B, 'n-plain'), review('n-one', new Date().toISOString())]);
    const deck = selectQuestionDeck(mockState);
    expect(deck).toHaveLength(2);
    const legacy = { ...deck[1], action: { kind: 'legacy', id: 'legacy-1' } } as any;
    expect(reviewTilesFromDeck([...deck, legacy]).map((tile) => tile.notificationId)).toEqual(['n-one']);
    await renderHome();
    expect(tiles()).toHaveLength(1);
  });

  it('drops a tile when its question is answered, and the group with the last one', async () => {
    seed([review('n-one', new Date().toISOString()), review('n-two', new Date().toISOString())]);
    await renderHome();
    expect(tiles()).toHaveLength(2);
    act(() => seed([review('n-two', new Date().toISOString())]));
    expect(tiles()).toHaveLength(1);
    act(() => seed([]));
    expect(screen.queryByTestId('dashboards-in-review')).toBeNull();
  });
});

describe('U3 cards', () => {
  it("lists Design then the catalog's Snow Report as cards that open them as before", async () => {
    await renderHome();
    expect(screen.getByTestId('dashboards-cards-label')).toHaveTextContent('DASHBOARDS · 2');
    const rows = within(screen.getByTestId('dashboard-selector')).getAllByRole('button').map((row) => row.props.testID);
    expect(rows).toEqual(['dashboard-selector-design', 'dashboard-selector-snow-report']);
    fireEvent.press(screen.getByTestId('dashboard-selector-design'));
    expect(push).toHaveBeenLastCalledWith({ pathname: '/pentacle/dashboard/[dashboardId]', params: { dashboardId: 'design' } });
    fireEvent.press(screen.getByTestId('dashboard-selector-snow-report'));
    expect(push).toHaveBeenLastCalledWith({ pathname: '/pentacle/dashboard/[dashboardId]', params: { dashboardId: 'snow-report' } });
  });

  it('draws a dashboard whose glance cannot be read as its name only', async () => {
    replies = { [LISTING]: [{ status: 500 }], [SNOW]: [{ status: 404 }] };
    render(<DashboardsScreen />);
    await waitFor(() => expect(screen.queryByTestId('dashboard-card-design-pending')).toBeNull(), { timeout: 4000 });
    await waitFor(() => expect(screen.queryByTestId('dashboard-card-snow-report-pending')).toBeNull(), { timeout: 4000 });
    expect(screen.queryByTestId('dashboard-card-design-glance')).toBeNull();
    expect(screen.queryByTestId('dashboard-card-design-line')).toBeNull();
    expect(screen.queryByTestId('dashboard-card-snow-report-glance')).toBeNull();
    expect(textOf('dashboard-card-design-name')).toBe('Design');
    expect(textOf('dashboard-card-snow-report-name')).toBe('Snow Report');
  });
});

describe('U4 Design glance on the card', () => {
  it('draws three boards and the counts, and marks boards changed since Design was opened', async () => {
    await AsyncStorage.setItem('pentacle.dashboards.designOpenedAt', String(Date.parse('2026-12-15T03:15:00Z')));
    await renderHome();
    expect(within(screen.getByTestId('dashboard-card-design-glance')).getAllByTestId(/^design-glance-board-/)).toHaveLength(3);
    expect(textOf('dashboard-card-design-line')).toMatch(/^5 BOARDS · 3 PROJECTS · \d+[MHD] AGO$/);
    await waitFor(() => expect(textOf('dashboard-card-design-changed')).toBe('2 changed'));
  });

  it('shows no mark without a stored time', async () => {
    await renderHome();
    expect(screen.queryByTestId('dashboard-card-design-changed')).toBeNull();
  });

  it('shows an empty panel of the same height while the glance has not arrived', async () => {
    let release!: () => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ ok: false, status: 503, url: LISTING, headers: { get: () => null }, json: async () => null } as any); }));
    render(<DashboardsScreen />);
    expect(screen.getByTestId('dashboard-card-design-pending')).toHaveStyle({ height: 124 });
    await act(async () => { release(); });
  });

  it('sends the last ETag on the next read and keeps the glance on a 304', async () => {
    replies[LISTING].push({ status: 304 });
    await renderHome();
    await act(async () => { screen.getByTestId('dashboards-scroll').props.refreshControl.props.onRefresh(); });
    const reads = fetchMock.mock.calls.filter(([url]) => url === LISTING);
    expect(reads).toHaveLength(2);
    expect(reads[1][1].headers['If-None-Match']).toBe('"v1"');
    expect(screen.getByTestId('dashboard-card-design-glance')).toBeTruthy();
  });
});

describe('U5 Snow Report glance on the card', () => {
  it('reads data.json beside the admitted page and shows three resorts, the count and the updated time', async () => {
    await renderHome();
    await waitFor(() => expect(screen.getByTestId('dashboard-card-snow-report-glance')).toBeTruthy());
    expect(fetchMock.mock.calls.some(([url]) => url === SNOW)).toBe(true);
    expect(within(screen.getByTestId('dashboard-card-snow-report-glance')).getAllByTestId(/^snow-glance-resort-\d$/)).toHaveLength(3);
    expect(textOf('snow-glance-resort-0-total')).toBe('110″');
    expect(textOf('snow-glance-resort-0-week')).toBe('18.7″ this week');
    expect(screen.getByTestId('snow-glance-resort-0-bars').children).toHaveLength(7);
    expect(textOf('dashboard-card-snow-report-line')).toMatch(/^7 RESORTS · UPDATED \d{1,2}:\d{2} [AP]M$/);
  });

  it('reads the Snow data again once connected when the catalog arrived before the policy', async () => {
    mockConnected = false;
    mockPolicy = null;
    render(<DashboardsScreen />);
    await screen.findByTestId('dashboard-selector-snow-report', {}, { timeout: 4000 });
    expect(screen.getByTestId('dashboard-card-snow-report-pending')).toBeTruthy();
    expect(screen.queryByTestId('dashboard-card-snow-report-glance')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    mockConnected = true;
    mockPolicy = POLICY;
    act(() => mockListeners.forEach((listener) => listener()));
    await waitFor(() => expect(screen.getByTestId('dashboard-card-snow-report-glance')).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId('dashboard-card-design-glance')).toBeTruthy());
  });

  it('reads the Snow data when a late hello brings the policy to a connection already up', async () => {
    mockPolicy = null;
    render(<DashboardsScreen />);
    await screen.findByTestId('dashboard-selector-snow-report', {}, { timeout: 4000 });
    await waitFor(() => expect(screen.queryByTestId('dashboard-card-snow-report-pending')).toBeNull());
    expect(fetchMock.mock.calls.some(([url]) => url === SNOW)).toBe(false);
    // Only the policy changes: the connection and the catalog stay as they are.
    act(() => { mockPolicy = POLICY; mockPolicyListeners.forEach(listener => listener()); });
    await waitFor(() => expect(screen.getByTestId('dashboard-card-snow-report-glance')).toBeTruthy());
    expect(fetchMock.mock.calls.some(([url]) => url === SNOW)).toBe(true);
  });

  it('keeps both glances through a brief disconnect and reads again once connected', async () => {
    await renderHome();
    await waitFor(() => expect(screen.getByTestId('dashboard-card-snow-report-glance')).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId('dashboard-card-design-glance')).toBeTruthy());
    const reads = fetchMock.mock.calls.length;
    replies[LISTING].push({ status: 304 });
    replies[SNOW].push({ status: 200, body: snowData });
    mockConnected = false;
    mockPolicy = null;
    act(() => mockListeners.forEach((listener) => listener()));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(screen.getByTestId('dashboard-card-snow-report-glance')).toBeTruthy();
    expect(screen.getByTestId('dashboard-card-design-glance')).toBeTruthy();
    expect(fetchMock.mock.calls.length).toBe(reads);
    mockConnected = true;
    mockPolicy = POLICY;
    act(() => mockListeners.forEach((listener) => listener()));
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(reads));
    expect(screen.getByTestId('dashboard-card-snow-report-glance')).toBeTruthy();
    expect(screen.getByTestId('dashboard-card-design-glance')).toBeTruthy();
  });

  it('shows a dash for a null season total and leaves out the bars of an empty forecast', async () => {
    const data = JSON.parse(JSON.stringify(snowData));
    data.resorts[0].season_in = null;
    data.resorts[1].forecast = [];
    replies[SNOW] = [{ status: 200, body: data }];
    await renderHome();
    await waitFor(() => expect(screen.getByTestId('dashboard-card-snow-report-glance')).toBeTruthy());
    expect(textOf('snow-glance-resort-0-total')).toBe('—');
    expect(screen.queryByTestId('snow-glance-resort-1-bars')).toBeNull();
    expect(screen.queryByTestId('snow-glance-resort-1-week')).toBeNull();
  });
});
