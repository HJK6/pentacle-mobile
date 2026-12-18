import type { Catalog } from '../features/dashboards/catalogLoader';

export type DashboardRenderFixture = 'mockups' | 'empty' | 'home' | 'review_answer';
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
  const home = variant === 'home' || variant === 'review_answer';
  Object.assign(loader, { getCatalogSpecId: () => variant === 'mockups' || home ? 'example__dashboard_catalog' : undefined });
  Object.assign(stream, { getHostedDashboardPolicy: () => ({ tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net' }) });
  const meta = { asset_id: 'dashboard-catalog', content_type: 'dashboard-catalog', title: 'Example catalog', stream_id: 'hosta:example-catalog' };
  Object.assign(assets, {
    listReportsBySpec: async () => [meta],
    getReportByOwner: async () => ({ ...meta, body: JSON.stringify(home ? homeCatalog : catalog) }),
  });
  if (home) stubHomeGlances();
  if (variant === 'review_answer') stubReviewAnswers();
}

// Design's answer bar against no daemon and no web: the WebView loads a stub page naming the set as HTML under
// the real Design address (WebKit loads a host-less data: address as a file URL and throws), and an answer is
// stored by a stub that traces its question, selections and whether it had text.
function stubReviewAnswers() {
  const React = require('react');
  const embed = require('../features/dashboards/designEmbed');
  const webView = require('react-native-webview/src/WebView');
  const { logTelemetry } = require('pentacle-chat-core');
  const { MOBILE_TELEMETRY_EVENTS } = require('../services/mobileTelemetryEvents');
  const create = embed.createDesignEmbed;
  const pages = new Map<string, string>();
  Object.assign(embed, {
    createDesignEmbed: (policy: unknown, target: { projectId?: unknown; designId?: unknown; viewIds?: unknown }) => {
      const real = create(policy, target);
      if (!real) return real;
      const ids = typeof target.viewIds === 'string' ? target.viewIds.split(',') : [];
      const frames = ids.map((id) => `<div class="f"><b>${id}</b></div>`).join('');
      pages.set(real.uri, `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>`
        + 'body{margin:0;background:#0a0c0b;color:#a2aca7;font:13px -apple-system,sans-serif;padding:16px}'
        + '.f{height:150px;margin:0 0 12px;border-radius:12px;background:#191d1b;display:flex;align-items:flex-end;padding:10px}'
        + `b{color:#edf1ef;font-weight:550}</style><p>Stub Design page · ${String(target.projectId)}/${String(target.designId)} · ${ids.length} screens</p>${frames}`);
      return real;
    },
  });
  const Real = webView.default;
  webView.default = React.forwardRef((props: { source?: { uri?: string } }, ref: unknown) => {
    const html = props.source?.uri ? pages.get(props.source.uri) : undefined;
    return React.createElement(Real, { ...props, ref, ...(html ? { source: { html, baseUrl: props.source!.uri } } : {}) });
  });
  // The stream's actions are frozen: the answer is stubbed at the submission seam, with the real optimistic path.
  const submit = require('../services/questionSubmit');
  const real = submit.submitQuestionSubmission;
  Object.assign(submit, {
    submitQuestionSubmission: (actions: Record<string, unknown>, ...rest: unknown[]) => real({
      ...actions,
      answerPrompt: async (args: { questionId: string; selections?: string[]; text?: string }) => {
        logTelemetry(MOBILE_TELEMETRY_EVENTS.HARNESS_UI_TRACE, {
          kind: 'review_answer_stored', question_id: args.questionId,
          selections: args.selections ?? [], text_present: Boolean(args.text?.trim()),
        });
        return true;
      },
    }, ...rest),
  });
}

// The iPhone home: the Snow Report row, and the two glance reads answered from the unit fixtures.
const homeCatalog: Catalog = { ...catalog, boards: [{ id: 'snow-report', name: 'Snow Report', kind: 'hosted-view', hosted: { url: HOME_SNOW_PAGE } }] };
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
