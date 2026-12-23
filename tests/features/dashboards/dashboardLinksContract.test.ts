import {
  buildDashboardEmbedPath,
  isDesignLink,
  isDesignViewSet,
  parseDashboardEmbedPath,
  parseDashboardLinkEvent,
  parseNotificationAnswerNotice,
} from 'pentacle-chat-core';
import fixture from '../../../pentacle-chat-core/tests/fixtures/dashboard_links_v2.json';
import { catalogDashboardHref, dashboardAddress, routeTarget } from '../../../src/features/dashboards/catalogDashboard';
import type { CatalogBoard } from '../../../src/features/dashboards/catalogLoader';

// The shared v2 contract, run against the phone's own vendored core and the phone's address builder.
const policy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net', dashboardEmbed: true };
const adapter = (id: string): CatalogBoard => ({ id, name: 'Sample', kind: 'web-adapter', web: { script: 'web/sample.js', sha256: 'b'.repeat(64) } });

test.each(fixture.event_cases)('event case $name', item => {
  const link = parseDashboardLinkEvent(item.event);
  expect(link).toEqual(item.link);
  if (!link || isDesignLink(link)) return;
  // A catalog link has no Design address, and the phone opens an adapter at exactly the shared embed path.
  expect(item.paths).toEqual({ workspace: null, embed: null });
  const embed = buildDashboardEmbedPath(link.dashboard, link.target);
  expect(embed).toBe((item as { embed_path?: string }).embed_path);
  const route = catalogDashboardHref(link.dashboard, link.target?.path);
  const path = routeTarget((route.params as { target?: string }).target);
  expect(path).toEqual(link.target?.path ?? []);
  expect(dashboardAddress(adapter(link.dashboard), path!, policy)).toBe(policy.pentacleOrigin + embed);
});

test.each(fixture.embed_paths)('embed path $name round-trips through the phone', item => {
  expect(buildDashboardEmbedPath(item.dashboard, item.target)).toBe(item.path);
  expect(parseDashboardEmbedPath(item.path)).toEqual(item.parsed);
  expect(dashboardAddress(adapter(item.dashboard), item.target?.path ?? [], policy)).toBe(policy.pentacleOrigin + item.path);
});

test.each(fixture.rejected_embed_builds)('embed build $name is refused by the core and the phone', item => {
  const target = (item as { target?: { path: string[] } }).target;
  expect(buildDashboardEmbedPath(item.dashboard, target)).toBeNull();
  // The phone route has no empty target: zero segments is the board's home, so only real targets are checked here.
  if (item.dashboard === 'design' || !/^[a-z0-9][a-z0-9-]{1,63}$/.test(item.dashboard) || !target?.path.length) return;
  expect(dashboardAddress(adapter(item.dashboard), target?.path ?? [], policy)).toBeNull();
});

test.each(fixture.rejected_embed_paths)('embed path $name is unreadable', item => {
  expect(parseDashboardEmbedPath(item.path)).toBeNull();
});

test.each(fixture.rejected_paths)('Design path $name is never a catalog embed path', item => {
  expect(parseDashboardEmbedPath(item.embed)).toBeNull();
  expect(parseDashboardEmbedPath(item.workspace)).toBeNull();
});

test('phone-only core exports keep working beside the ported parser', () => {
  expect(typeof parseNotificationAnswerNotice).toBe('function');
  expect(isDesignViewSet(['a', 'b'])).toBe(true);
});
