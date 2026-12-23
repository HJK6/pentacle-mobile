import {
  catalogDashboardHref,
  dashboardAddress,
  findInAppBoard,
  inAppBoards,
  isCanonicalAddress,
  isDashboardNavigationAllowed,
  routeTarget,
  servesDashboardEmbed,
} from '../../../src/features/dashboards/catalogDashboard';
import type { Catalog, CatalogBoard } from '../../../src/features/dashboards/catalogLoader';

// Made-up boards only: nothing here names a real dashboard or host.
const policy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net', dashboardEmbed: true };
const origin = policy.pentacleOrigin;
const viewUrl = 'https://boards.example.ts.net:8444/sample-view/';
const hosted = { id: 'sample-view', name: 'Sample View', kind: 'hosted-view', hosted: { url: viewUrl } } as const;
const adapter = { id: 'sample-adapter', name: 'Sample Adapter', kind: 'web-adapter', web: { script: 'web/sample-adapter.js', sha256: 'b'.repeat(64) } } as const;
const catalog = (boards: unknown[]): Catalog => ({ schema_version: 1, catalog_version: '0.3.0', package: { repo: 'example/catalog', commit: 'a'.repeat(40) }, requires: { host_api: 2 }, boards: boards as CatalogBoard[] });

describe('route', () => {
  test('carries the id and at most three target segments, never an address', () => {
    expect(catalogDashboardHref('sample-view')).toEqual({ pathname: '/pentacle/dashboard/[dashboardId]', params: { dashboardId: 'sample-view' } });
    expect(catalogDashboardHref('sample-adapter', ['project', 'model', 'view'])).toEqual({
      pathname: '/pentacle/dashboard/[dashboardId]', params: { dashboardId: 'sample-adapter', target: 'project/model/view' },
    });
    expect(catalogDashboardHref('sample-adapter', [])).toEqual(catalogDashboardHref('sample-adapter'));
  });

  test.each([
    [undefined, []],
    ['a', ['a']],
    ['a/b', ['a', 'b']],
    ['project-1/model-2/view-3', ['project-1', 'model-2', 'view-3']],
    ['x'.repeat(80), ['x'.repeat(80)]],
  ])('reads target %j', (value, path) => {
    expect(routeTarget(value)).toEqual(path);
  });

  test.each([
    '', 'a/b/c/d', 'a//b', '/a', 'a/', 'A', '-a', 'a b', 'a%2Fb', 'a/../b', '.', '..', 'x'.repeat(81), 'a?b', 'a#b', ['a'], 3,
  ])('refuses target %j', (value) => {
    expect(routeTarget(value)).toBeNull();
  });
});

describe('membership', () => {
  test('a visible hosted view with a canonical address and an adapter with no host actions open in the app, in catalog order', () => {
    const boards = [
      { id: 'sample-report', name: 'Sample Report', kind: 'report', report: {} },
      adapter,
      { id: 'sample-built-in', name: 'Sample Built-in', kind: 'built-in' },
      { ...adapter, id: 'sample-actions', actions: ['assetList'] },
      { ...adapter, id: 'sample-no-actions', actions: [] },
      hosted,
      { ...hosted, id: 'sample-hidden', visible: false },
      { ...adapter, id: 'sample-hidden-adapter', visible: false },
      { ...hosted, id: 'sample-uppercase', hosted: { url: 'https://Boards.example.ts.net:8444/sample-view/' } },
      { ...hosted, id: 'design', name: 'Design impostor' },
    ];
    expect(inAppBoards(catalog(boards), policy).map(board => board.id)).toEqual(['sample-adapter', 'sample-no-actions', 'sample-view']);
    expect(findInAppBoard(catalog(boards), 'sample-view', policy)).toBe(boards[5]);
    for (const id of ['sample-report', 'sample-built-in', 'sample-actions', 'sample-hidden', 'sample-hidden-adapter', 'sample-uppercase', 'absent', 'design']) {
      expect(findInAppBoard(catalog(boards), id, policy)).toBeNull();
    }
    expect(findInAppBoard(null, 'sample-view', policy)).toBeNull();
  });
});

describe('hosted view address', () => {
  test('is the catalog address exactly, admitted under the live policy, and a changed address is followed', () => {
    expect(dashboardAddress(hosted, [], policy)).toBe(viewUrl);
    const moved = { ...hosted, hosted: { url: 'https://other-host.example.ts.net:9000/moved/path/' } };
    expect(dashboardAddress(moved, [], policy)).toBe('https://other-host.example.ts.net:9000/moved/path/');
    expect(dashboardAddress({ ...hosted, hosted: { url: 'https://boards.example.ts.net/' } }, [], policy)).toBe('https://boards.example.ts.net/');
  });

  test('takes no target', () => {
    expect(dashboardAddress(hosted, ['a'], policy)).toBeNull();
  });

  test.each([
    ['no policy', null],
    ['other tailnet', { tailnetSuffix: 'other.ts.net', pentacleOrigin: 'https://chat.other.ts.net' }],
    ['Pentacle host itself', { ...policy, pentacleOrigin: 'https://boards.example.ts.net' }],
  ])('is refused with %s', (_case, live) => {
    expect(dashboardAddress(hosted, [], live)).toBeNull();
  });

  test.each([
    'https://Boards.example.ts.net:8444/sample-view/',
    'https://boards.example.ts.net:443/sample-view/',
    'https://boards.example.ts.net:08444/sample-view/',
    'https://boards.example.ts.net:99999/sample-view/',
    'https://boards.example.ts.net:/sample-view/',
    'https://boards.example.ts.net:8444',
    'https://boards.example.ts.net:8444/x/../sample-view/',
    'https://boards.example.ts.net:8444/./sample-view/',
    'https://boards.example.ts.net:8444/sample-view/..',
    'https://boards.example.ts.net:8444/sample-view/.',
    'https://boards.example.ts.net:8444//sample-view/',
    'https://boards.example.ts.net:8444/sample%2Dview/',
    'https://boards.example.ts.net:8444/sample-view/?t=1',
    'https://boards.example.ts.net:8444/sample-view/#top',
    'https://user:pass@boards.example.ts.net:8444/sample-view/',
    'https://user@boards.example.ts.net:8444/sample-view/',
    'https://boards.example.ts.net.:8444/sample-view/',
    'https://boards.example.ts.net:8444\\sample-view/',
    'https://boards.example.ts.net:8444/sample view/',
    'http://boards.example.ts.net:8444/sample-view/',
    'wss://boards.example.ts.net:8444/sample-view/',
  ])('refuses the non-canonical catalog address %s before mount', (url) => {
    expect(isCanonicalAddress(url)).toBe(false);
    const board = { ...hosted, hosted: { url } };
    expect(dashboardAddress(board, [], policy)).toBeNull();
    expect(findInAppBoard(catalog([board]), 'sample-view', policy)).toBeNull();
  });
});

describe('offered under the live policy: the address the viewer would build', () => {
  const outside = { ...hosted, id: 'sample-outside', hosted: { url: 'https://views.other.ts.net:9000/outside/' } };
  const boards = [adapter, hosted, outside];

  test('with no policy, hosted views stay offered and are checked when they open; adapters are not offered', () => {
    expect(inAppBoards(catalog(boards), null).map(board => board.id)).toEqual(['sample-view', 'sample-outside']);
    expect(findInAppBoard(catalog(boards), 'sample-outside', null)).toBe(outside);
    expect(dashboardAddress(outside, [], null)).toBeNull();
  });

  test('with a policy, a hosted view the policy refuses is not offered and has no address', () => {
    expect(inAppBoards(catalog(boards), policy).map(board => board.id)).toEqual(['sample-adapter', 'sample-view']);
    expect(findInAppBoard(catalog(boards), 'sample-outside', policy)).toBeNull();
    expect(dashboardAddress(outside, [], policy)).toBeNull();
  });

  test.each([
    ['plain http', { ...policy, pentacleOrigin: 'http://chat.example.ts.net' }],
    ['a path', { ...policy, pentacleOrigin: 'https://chat.example.ts.net/next' }],
    ['outside the tailnet', { ...policy, pentacleOrigin: 'https://chat.example.com' }],
    ['no tailnet', { pentacleOrigin: 'https://chat.example.ts.net', dashboardEmbed: true }],
  ])('an adapter is not offered when the policy origin is unusable (%s)', (_case, live) => {
    expect(findInAppBoard(catalog(boards), 'sample-adapter', live)).toBeNull();
    expect(dashboardAddress(adapter, [], live)).toBeNull();
  });
});

describe('no catalog entry opens on the Pentacle origin', () => {
  const gallery = `${origin}/designs/`;
  test.each([
    ['the gallery path the validator keeps for Design', gallery],
    ['another path', `${origin}/sample-view/`],
    ['the root', `${origin}/`],
  ])('%s under a non-Design id is refused and not offered', (_case, url) => {
    const board = { ...hosted, id: 'sample-gallery', hosted: { url } };
    expect(dashboardAddress(board, [], policy)).toBeNull();
    expect(findInAppBoard(catalog([board]), 'sample-gallery', policy)).toBeNull();
    expect(isDashboardNavigationAllowed({ board, path: [], address: url }, { url }, policy)).toBe(false);
  });
});

describe('adapters wait for the embed page', () => {
  const live = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net' };
  test.each([
    ['absent', live],
    ['false', { ...live, dashboardEmbed: false }],
    ['a string', { ...live, dashboardEmbed: 'true' }],
    ['a number', { ...live, dashboardEmbed: 1 }],
    ['no policy', null],
  ])('dashboardEmbed %s: adapters are not offered, hosted views still are', (_case, current) => {
    expect(servesDashboardEmbed(current)).toBe(false);
    expect(inAppBoards(catalog([adapter, hosted]), current).map(board => board.id)).toEqual(['sample-view']);
    expect(findInAppBoard(catalog([adapter, hosted]), 'sample-adapter', current)).toBeNull();
    expect(findInAppBoard(catalog([adapter, hosted]), 'sample-view', current)).toBe(hosted);
    expect(dashboardAddress(adapter, [], current)).toBeNull();
    if (current) expect(dashboardAddress(hosted, [], current)).toBe(viewUrl);
  });

  test('dashboardEmbed true offers adapters', () => {
    expect(servesDashboardEmbed(policy)).toBe(true);
    expect(inAppBoards(catalog([adapter, hosted]), policy).map(board => board.id)).toEqual(['sample-adapter', 'sample-view']);
  });

  test('a policy that drops the field refuses navigation on an open adapter page', () => {
    const source = { board: adapter, path: [], address: origin + '/next/embed/dashboard/sample-adapter' };
    expect(isDashboardNavigationAllowed(source, { url: source.address }, policy)).toBe(true);
    expect(isDashboardNavigationAllowed(source, { url: source.address }, live)).toBe(false);
  });
});

describe('nested hosted view addresses', () => {
  const parentUrl = 'https://boards.example.ts.net:8444/snow-report/';
  const childUrl = 'https://boards.example.ts.net:8444/snow-report/sample-child/';
  const parent = { id: 'sample-parent', name: 'Sample Parent', kind: 'hosted-view', hosted: { url: parentUrl } } as const;
  const child = { id: 'sample-child', name: 'Sample Child', kind: 'hosted-view', hosted: { url: childUrl } } as const;

  test('each entry resolves to its own exact address, in either catalog order', () => {
    for (const boards of [[parent, child], [child, parent]]) {
      expect(dashboardAddress(findInAppBoard(catalog(boards), 'sample-parent', policy)!, [], policy)).toBe(parentUrl);
      expect(dashboardAddress(findInAppBoard(catalog(boards), 'sample-child', policy)!, [], policy)).toBe(childUrl);
    }
  });

  test('navigation inside one never admits the other', () => {
    const inParent = { board: parent, path: [], address: parentUrl };
    const inChild = { board: child, path: [], address: childUrl };
    expect(isDashboardNavigationAllowed(inParent, { url: childUrl }, policy)).toBe(false);
    expect(isDashboardNavigationAllowed(inChild, { url: parentUrl }, policy)).toBe(false);
    expect(isDashboardNavigationAllowed(inParent, { url: parentUrl }, policy)).toBe(true);
    expect(isDashboardNavigationAllowed(inChild, { url: childUrl }, policy)).toBe(true);
  });
});

describe('adapter page address', () => {
  test.each([
    [[], '/next/embed/dashboard/sample-adapter'],
    [['project'], '/next/embed/dashboard/sample-adapter/project'],
    [['project', 'model'], '/next/embed/dashboard/sample-adapter/project/model'],
    [['project', 'model', 'view'], '/next/embed/dashboard/sample-adapter/project/model/view'],
  ])('is the Pentacle origin and the embed path for target %j', (path, embed) => {
    expect(dashboardAddress(adapter, path, policy)).toBe(origin + embed);
  });

  test.each([
    ['a fourth segment', ['a', 'b', 'c', 'd']],
    ['a bad segment', ['A']],
    ['an encoded segment', ['a%2Fb']],
    ['a dot segment', ['..']],
    ['an empty segment', ['']],
  ])('is refused for %s', (_case, path) => {
    expect(dashboardAddress(adapter, path, policy)).toBeNull();
  });

  test('is refused for a bad id, host actions, or no readable policy', () => {
    expect(dashboardAddress({ ...adapter, id: 'Bad' } as CatalogBoard, [], policy)).toBeNull();
    expect(dashboardAddress({ ...adapter, actions: ['assetGet'] }, [], policy)).toBeNull();
    expect(dashboardAddress(adapter, [], null)).toBeNull();
    expect(dashboardAddress(adapter, [], { ...policy, pentacleOrigin: 'https://chat.example.ts.net/sub/' })).toBeNull();
  });

  test('reports, built-ins and hidden boards have no address', () => {
    expect(dashboardAddress({ id: 'sample-built-in', name: 'Sample', kind: 'built-in' }, [], policy)).toBeNull();
    expect(dashboardAddress({ ...hosted, visible: false }, [], policy)).toBeNull();
    expect(dashboardAddress({ ...adapter, visible: false }, [], policy)).toBeNull();
  });
});

describe('navigation rule', () => {
  const page = origin + '/next/embed/dashboard/sample-adapter/project/model';
  const cases: [string, typeof hosted | typeof adapter, string[], string][] = [
    ['hosted view', hosted, [], viewUrl],
    ['adapter page', adapter, ['project', 'model'], page],
  ];

  describe.each(cases)('%s', (_name, board, path, address) => {
    const source = { board, path, address };
    const allowed = (request: { url: string; isTopFrame?: boolean; hasTargetFrame?: boolean }, live: unknown = policy) => isDashboardNavigationAllowed(source, request, live);

    test('loads the exact address only, as raw text', () => {
      expect(allowed({ url: address })).toBe(true);
      expect(allowed({ url: address, isTopFrame: true })).toBe(true);
    });

    test.each([
      ['another origin', address.replace('example.ts.net', 'other.ts.net')],
      ['another port', address.replace(/^(https:\/\/[^/]+?)(:\d+)?\//, '$1:9999/')],
      ['another scheme', address.replace('https:', 'http:')],
      ['another path', address.replace(/\/[^/]*\/?$/, '/elsewhere/')],
      ['user info', address.replace('https://', 'https://user@')],
      ['an encoded segment', address.replace(/-/, '%2D')],
      ['a dot segment', address.replace(/\/([^/]+)\/?$/, '/x/../$1')],
      ['a look-alike path', address + 'x'],
      ['a look-alike prefix', address.replace(/\/?$/, '-evil/')],
      ['an added segment', address.replace(/\/?$/, '/extra')],
      ['a query', address + '?t=1'],
      ['a fragment', address + '#top'],
      ['an uppercase host', address.replace('example', 'EXAMPLE')],
      ['a sign-in redirect', 'https://login.example.com/signin?next=' + encodeURIComponent(address)],
      ['a cross-origin redirect', 'https://elsewhere.example.ts.net/'],
      ['a blank page', 'about:blank'],
    ])('refuses %s', (_case, url) => {
      expect(url).not.toBe(address);
      expect(allowed({ url, isTopFrame: true })).toBe(false);
    });

    test('refuses every child frame, even the exact address and opaque frames', () => {
      for (const url of [address, 'about:srcdoc', 'about:blank']) expect(allowed({ url, isTopFrame: false })).toBe(false);
    });

    test('refuses popups', () => {
      expect(allowed({ url: address, hasTargetFrame: false })).toBe(false);
    });

    test('refuses even the exact address once the live policy no longer admits it', () => {
      expect(allowed({ url: address }, null)).toBe(false);
      expect(allowed({ url: address }, { tailnetSuffix: 'other.ts.net', pentacleOrigin: 'https://chat.other.ts.net' })).toBe(false);
    });
  });

  test('an adapter page with a fourth segment is never built, so nothing can match it', () => {
    const source = { board: adapter, path: ['a', 'b', 'c', 'd'], address: origin + '/next/embed/dashboard/sample-adapter/a/b/c/d' };
    expect(isDashboardNavigationAllowed(source, { url: source.address }, policy)).toBe(false);
  });

  test('an adapter page at another target is refused', () => {
    const source = { board: adapter, path: ['project', 'model'], address: page };
    expect(isDashboardNavigationAllowed(source, { url: origin + '/next/embed/dashboard/sample-adapter/project' }, policy)).toBe(false);
    expect(isDashboardNavigationAllowed(source, { url: origin + '/next/embed/dashboard/other-adapter/project/model' }, policy)).toBe(false);
    expect(isDashboardNavigationAllowed(source, { url: origin + '/next/embed/design' }, policy)).toBe(false);
  });
});
