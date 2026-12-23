import type { Catalog } from '../features/dashboards/catalogLoader';

export type DashboardRenderFixture = 'mockups' | 'empty' | 'home' | 'catalog';
const HOME_SNOW_PAGE = 'https://boards.example.ts.net:8444/snow-report/';
const catalog: Catalog = {
  schema_version: 1, catalog_version: '0.2.2+gallery-example',
  package: { repo: 'example/dashboard-catalog', commit: 'a'.repeat(40) },
  requires: { host_api: 2 },
  boards: [{ id: 'ui-review', name: 'Mockups', kind: 'built-in', visible: true }],
};

// Screenshot-only service boundaries. The real catalog validation, screen,
// selection, retry and Linking handoff run unchanged; no network is contacted.
export function seedDashboardRenderFixture(variant?: DashboardRenderFixture) {
  if (process.env.EXPO_PUBLIC_SCREENSHOT_HARNESS !== '1'
      || process.env.EXPO_PUBLIC_DASHBOARD_RENDER_FIXTURE !== '1') return;
  const loader = require('../features/dashboards/catalogLoader');
  const stream = require('../services/pentacleStream');
  const assets = require('../services/pentacleAssets');
  Object.assign(loader, { getCatalogSpecId: () => variant === 'mockups' || variant === 'home' || variant === 'catalog' ? 'example__dashboard_catalog' : undefined });
  // One object, as the stream returns it: screens read it as an external store snapshot.
  const policy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net' };
  Object.assign(stream, { getHostedDashboardPolicy: () => policy });
  const meta = { asset_id: 'dashboard-catalog', content_type: 'dashboard-catalog', title: 'Example catalog', stream_id: 'hosta:example-catalog' };
  Object.assign(assets, {
    listReportsBySpec: async () => [meta],
    getReportByOwner: async () => ({ ...meta, body: JSON.stringify(variant === 'home' ? homeCatalog : variant === 'catalog' ? catalogBoards : catalog) }),
  });
  if (variant === 'home' || variant === 'catalog') stubHomeGlances();
}

// The iPhone home: the Snow Report row, and the two glance reads answered from the unit fixtures.
const homeCatalog: Catalog = { ...catalog, boards: [{ id: 'snow-report', name: 'Snow Report', kind: 'hosted-view', hosted: { url: HOME_SNOW_PAGE } }] };
// Made-up catalog boards: the iPhone lists Design, then the hosted views and the adapter with no host actions, in
// catalog order; the report and the adapter with actions stay off iPhone. Opening one with no fixture host behind it
// shows the viewer's header, its loading state and then its failed state with Try again.
const catalogBoards: Catalog = { ...catalog, boards: [
  { id: 'sample-models', name: 'Sample Models', kind: 'web-adapter', web: { script: 'web/sample-models.js', sha256: 'b'.repeat(64) } },
  { id: 'sample-report', name: 'Sample Report', kind: 'report', report: { spec_id: 'example__reports', asset_id_prefix: 'sample-', key_format: '[0-9]{8}', rev_width: 0, writer_enforced: false, select: 'latest', list: true, history_limit: 5 } },
  { id: 'sample-household', name: 'Sample Household', kind: 'web-adapter', web: { script: 'web/sample-household.js', sha256: 'c'.repeat(64) }, actions: ['household'] },
  { id: 'sample-view', name: 'Sample View', kind: 'hosted-view', hosted: { url: 'https://views.example.ts.net:9000/sample-view/' } },
  { id: 'snow-report', name: 'Snow Report', kind: 'hosted-view', hosted: { url: HOME_SNOW_PAGE } },
] };
function stubHomeGlances() {
  const real = globalThis.fetch;
  const bodies: Record<string, unknown> = {
    'https://chat.example.ts.net/api/designs': require('../../tests/features/dashboards/fixtures/design_listing.json'),
    [`${HOME_SNOW_PAGE}data.json`]: require('../../tests/features/dashboards/fixtures/snow_report_data.json'),
  };
  globalThis.fetch = (async (input: unknown, init?: unknown) => {
    const url = String(input);
    if (!(url in bodies)) return real(input as never, init as never);
    // The Snow data is stamped now, so the card's updated time reads as today.
    const body = url.endsWith('data.json') ? { ...(bodies[url] as object), generated_at: new Date().toISOString() } : bodies[url];
    return { ok: true, status: 200, url, headers: { get: (name: string) => name.toLowerCase() === 'etag' ? '"harness"' : null }, json: async () => body };
  }) as typeof fetch;
}
