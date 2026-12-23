import {
  createDesignEmbed,
  designDashboardHref,
  isDesignEmbedNavigationAllowed,
} from '../../../src/features/dashboards/designEmbed';
import { buildDesignPath, isDesignLink, parseDashboardLinkEvent } from 'pentacle-chat-core';
import sharedFixtures from '../../../pentacle-chat-core/tests/fixtures/dashboard_links_v2.json';

const policy = {
  pentacleOrigin: 'https://chat.example.ts.net',
  tailnetSuffix: 'example.ts.net',
};
const origin = policy.pentacleOrigin;
const home = '/next/embed/design';

test.each(sharedFixtures.event_cases)('uses the shared embedded route for $name', fixture => {
  const link = parseDashboardLinkEvent(fixture.event);
  expect(link).toEqual(fixture.link);
  // Catalog board links never reach Design's route (tests/features/dashboards/dashboardLinksContract.test.ts).
  if (!link || !isDesignLink(link)) return;
  const target = link.target && link.revision_id ? { ...link.target, revision_id: link.revision_id } : link.target;
  const route = designDashboardHref(target);
  const source = createDesignEmbed(policy, route.params);
  expect(source).toEqual({ origin, uri: origin + fixture.paths?.embed });
  expect(isDesignEmbedNavigationAllowed(origin, { url: source!.uri })).toBe(true);
});

test('maps the provisional E8 exact screen to the native route', () => {
  const params = designDashboardHref({
    project_id: 'delivery',
    design_id: 'delivery-board',
    view_id: 'prototype',
  }).params;
  expect(createDesignEmbed(policy, params)?.uri).toBe(origin + '/next/embed/design/delivery/delivery-board/prototype');
});

test.each([
  [{}, home],
  [{ projectId: 'p', designId: 'design-a' }, `${home}/p/design-a`],
  [{ projectId: 'p', designId: 'design-a', viewId: 'screen-2' }, `${home}/p/design-a/screen-2`],
  [{ projectId: 'a'.repeat(80), designId: '0' }, `${home}/${'a'.repeat(80)}/0`],
])('builds the exact embedded URL for %j', (target, path) => {
  expect(createDesignEmbed(policy, target)).toEqual({ origin, uri: origin + path });
  expect(isDesignEmbedNavigationAllowed(origin, { url: origin + path })).toBe(true);
});

test.each([
  { projectId: 'project' },
  { designId: 'design' },
  { viewId: 'view' },
  { projectId: 'p', designId: 'd', viewId: '' },
  { projectId: 'P', designId: 'd' },
  { projectId: 'p', designId: 'x'.repeat(81) },
  { projectId: ['p'], designId: 'd' },
  { projectId: 'p', designId: 'd/other' },
  { projectId: 'p', designId: 'd\n' },
])('rejects malformed route parameters: %j', target => {
  expect(createDesignEmbed(policy, target)).toBeNull();
});

test.each([
  null,
  { ...policy, tailnetSuffix: 'other.ts.net' },
  { ...policy, pentacleOrigin: 'http://chat.example.ts.net' },
  { ...policy, pentacleOrigin: 'https://name@chat.example.ts.net' },
  { ...policy, pentacleOrigin: 'https://chat.example.ts.net/next/..' },
])('requires a live valid hosted policy: %j', input => {
  expect(createDesignEmbed(input, {})).toBeNull();
});

test.each([
  `${origin}/next/design`,
  `${origin}/login`,
  `${origin}/`,
  `${origin}${home}-other`,
  `${origin}${home}/`,
  `${origin}${home}/p`,
  `${origin}${home}/p/d/v/extra`,
  `${origin}${home}/p/%64`,
  `${origin}${home}/p./d`,
  `${origin}${home}/p/q/../d`,
  `${origin}/next/embed/x/../design/p/d`,
  `${origin}${home}/p/d?v=1`,
  `${origin}${home}/p/d#`,
  `https://chat.example.ts.net:444${home}`,
  `https://another.example.ts.net${home}`,
  `https://chat.example.ts.net.other.example.ts.net${home}`,
  `http://chat.example.ts.net${home}`,
  `https://user@chat.example.ts.net${home}`,
  'about:blank',
  'about:srcdoc',
  'data:text/plain,example',
  'blob:https://chat.example.ts.net/id',
  'javascript:void(0)',
  'tel:5550100',
  'mailto:help@example.test',
  'sms:5550100',
  'example://external',
])('rejects main-frame navigation to %s', url => {
  expect(isDesignEmbedNavigationAllowed(origin, { url })).toBe(false);
});

test('admits opaque prepared frames only as children and refuses new windows', () => {
  expect(isDesignEmbedNavigationAllowed(origin, { url: 'about:srcdoc', isTopFrame: false })).toBe(true);
  expect(isDesignEmbedNavigationAllowed(origin, { url: 'about:blank', isTopFrame: false })).toBe(true);
  expect(isDesignEmbedNavigationAllowed(origin, { url: 'https://elsewhere.example.test/frame', isTopFrame: false })).toBe(false);
  expect(isDesignEmbedNavigationAllowed(origin, { url: origin + home, hasTargetFrame: false })).toBe(false);
});

describe('a review set (U6)', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, index) => `screen-${index + 1}`);

  test("builds the set from a review card's screens in order, with the tapped screen current", () => {
    const route = designDashboardHref({ project_id: 'p', design_id: 'd', view_id: 'screen-2', view_ids: ids(3) });
    expect(route.params).toEqual({ dashboardId: 'design', projectId: 'p', designId: 'd', viewId: 'screen-2', viewIds: 'screen-1,screen-2,screen-3' });
    const source = createDesignEmbed(policy, route.params);
    expect(source?.uri).toBe(`${origin}${home}/p/d/screen-2?set=screen-1,screen-2,screen-3`);
    expect(isDesignEmbedNavigationAllowed(origin, { url: source!.uri })).toBe(true);
  });

  test('a set without a current screen keeps the board address', () => {
    const uri = createDesignEmbed(policy, designDashboardHref({ project_id: 'p', design_id: 'd', view_ids: ['a'] }).params)?.uri;
    expect(uri).toBe(`${origin}${home}/p/d?set=a`);
    expect(isDesignEmbedNavigationAllowed(origin, { url: uri! })).toBe(true);
  });

  test.each([
    ['empty', []],
    ['thirteen ids', ids(13)],
    ['a repeated id', ['a', 'b', 'a']],
    ['an id outside the grammar', ['a', 'B']],
    ['an id with a comma', ['a,b']],
  ])('is not built from %s, and the screen opens without it', (_name, viewIds) => {
    const target = { project_id: 'p', design_id: 'd', view_id: 'a', view_ids: viewIds as string[] };
    expect(buildDesignPath(target, 'embed')).toBeNull();
    const route = designDashboardHref(target);
    expect(route.params).toEqual({ dashboardId: 'design', projectId: 'p', designId: 'd', viewId: 'a' });
    expect(createDesignEmbed(policy, route.params)?.uri).toBe(`${origin}${home}/p/d/a`);
  });

  test.each(['', 'a,,b', 'a,a', 'A', 'a%2Cb', ids(13).join(','), ['a']])('refuses a malformed set route parameter %j', viewIds => {
    expect(createDesignEmbed(policy, { projectId: 'p', designId: 'd', viewIds })).toBeNull();
  });

  test.each([
    `${home}/p/d?set=`,
    `${home}/p/d?set=a,a`,
    `${home}/p/d?set=a&x=1`,
    `${home}/p/d?set=a&set=b`,
    `${home}/p/d?x=1`,
    `${home}/p/d?set=a%2Cb`,
    `${home}/p/d?set=a#`,
    `${home}/p/d??set=a`,
    `${home}?set=a`,
    `${home}/p/d/?set=a`,
    `${home}/p/d/v/x?set=a`,
    `${home}/p/d?set=${ids(13).join(',')}`,
  ])('refuses navigation to %s', path => {
    expect(isDesignEmbedNavigationAllowed(origin, { url: origin + path })).toBe(false);
  });

  test('a chat link target carrying view_ids is still refused', () => {
    expect(parseDashboardLinkEvent({ raw: { dashboard_link: { dashboard: 'design', target: { project_id: 'p', design_id: 'd', view_ids: ['a'] } } } })).toBeNull();
  });
});

test('pins a review set and tapped screen to a verified-format revision', () => {
  const revisionId = 'a'.repeat(64);
  const params = designDashboardHref({ project_id: 'p', design_id: 'board', view_id: 'b',
    view_ids: ['a', 'b'], revision_id: revisionId }, 'review:0').params;
  const uri = `${origin}${home}/p/board/b?rev=${revisionId}&set=a,b`;
  expect(params).toMatchObject({ revisionId, viewId: 'b', viewIds: 'a,b', reviewKey: 'review:0' });
  expect(createDesignEmbed(policy, params)?.uri).toBe(uri);
  expect(isDesignEmbedNavigationAllowed(origin, { url: uri })).toBe(true);
  for (const url of [uri + '&rev=' + revisionId, uri + '&x=1', uri.replace('rev=', 'revision='),
    uri.replace(revisionId, 'abc'), `${origin}${home}?rev=${revisionId}`,
    `${origin}${home}/p/board/b?set=a,b&rev=${revisionId}`]) {
    expect(isDesignEmbedNavigationAllowed(origin, { url })).toBe(false);
  }
  expect(createDesignEmbed(policy, { projectId: 'p', designId: 'board', revisionId: 'bad' })).toBeNull();
});
