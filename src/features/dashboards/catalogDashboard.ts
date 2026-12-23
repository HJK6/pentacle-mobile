import { createCatalogLoader, getCatalogSpecId, hostedDashboardOrigin, validateHostedDashboardUrl, type Catalog, type CatalogBoard, type CatalogResult } from './catalogLoader';

// Every catalog dashboard besides Design opens through this one viewer: a dashboard needs nothing in
// the app beyond its catalog entry (docs/dashboard-gallery.md § Catalog dashboards in the app).
export type InAppBoard = Extract<CatalogBoard, { kind: 'hosted-view' | 'web-adapter' }>;

export type DashboardWebViewRequest = {
  url: string;
  isTopFrame?: boolean;
  hasTargetFrame?: boolean;
  navigationType?: string;
};

export type DashboardSource = { board: InAppBoard; path: readonly string[]; address: string };

const BOARD_ID = /^[a-z0-9][a-z0-9-]{1,63}$/;
const SEGMENT = /^[a-z0-9][a-z0-9-]{0,79}$/;
const MAX_SEGMENTS = 3;
const DNS_HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const PATH_SEGMENT = /^[A-Za-z0-9._~-]+$/;

// TODO(port): replaced by the shared core's buildDashboardEmbedPath when it is vendored.
function buildDashboardEmbedPath(id: string, path: readonly string[]): string | null {
  if (!BOARD_ID.test(id) || path.length > MAX_SEGMENTS || !path.every(segment => SEGMENT.test(segment))) return null;
  return ['/next/embed/dashboard', id, ...path].join('/');
}

/**
 * An address equal to its own canonical form: https, a lowercase DNS host, a port only when it is
 * not the default, and a path of plain segments with no dot segments, escapes, user info, query or fragment.
 * The WebView reports a canonical address back as the same text, so raw comparison is exact.
 */
export function isCanonicalAddress(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parts = /^https:\/\/([^/:@\\?#]+)(?::([^/]*))?(\/[^?#\\]*)$/.exec(value);
  if (!parts) return false;
  const [, host, port, path] = parts;
  if (!DNS_HOST.test(host)) return false;
  if (port !== undefined && (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535 || port === '443')) return false;
  const segments = path.slice(1).split('/');
  // Only the last segment may be empty: that is the trailing slash.
  return segments.every((segment, index) => segment === ''
    ? index === segments.length - 1
    : PATH_SEGMENT.test(segment) && segment !== '.' && segment !== '..');
}

/** Opens in the app: a visible hosted view at a canonical address, or a visible adapter that declares no host actions. */
export function opensInApp(board: CatalogBoard | null | undefined): board is InAppBoard {
  // Design is bundled, not a catalog entry: its id always opens Design's own screen.
  if (!board || board.visible === false || !BOARD_ID.test(board.id) || board.id === 'design') return false;
  if (board.kind === 'hosted-view') return isCanonicalAddress(board.hosted.url);
  return board.kind === 'web-adapter' && !board.actions?.length;
}

export function inAppBoards(catalog: Catalog | null | undefined): InAppBoard[] {
  return catalog?.boards.filter(opensInApp) ?? [];
}

// Matched by exact id, never by label.
export function findInAppBoard(catalog: Catalog | null | undefined, id: string): InAppBoard | null {
  const board = catalog?.boards.find(item => item.id === id);
  return opensInApp(board) ? board : null;
}

/** The one address the viewer may load, built from the catalog entry, the route target and the live policy. */
export function dashboardAddress(board: CatalogBoard, path: readonly string[], policy: unknown): string | null {
  if (!opensInApp(board)) return null;
  try {
    if (board.kind === 'hosted-view') {
      // A hosted view takes no target; the live policy decides the tailnet and refuses Pentacle's own host.
      return path.length ? null : validateHostedDashboardUrl(board.hosted.url, policy);
    }
    const embed = buildDashboardEmbedPath(board.id, path);
    const address = embed && hostedDashboardOrigin(policy).origin + embed;
    return address && isCanonicalAddress(address) ? address : null;
  } catch {
    return null;
  }
}

/** Only the built address, as raw text, still built the same under the live policy. No child frames, popups or exceptions. */
export function isDashboardNavigationAllowed(source: DashboardSource, request: DashboardWebViewRequest, policy: unknown): boolean {
  if (request.isTopFrame === false || request.hasTargetFrame === false || request.url !== source.address) return false;
  return dashboardAddress(source.board, source.path, policy) === source.address;
}

/** The route target: zero to three segments joined by `/`, or null when malformed. */
export function routeTarget(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (typeof value !== 'string') return null;
  const path = value.split('/');
  return path.length <= MAX_SEGMENTS && path.every(segment => SEGMENT.test(segment)) ? path : null;
}

// The route carries only the typed id and target; the viewer resolves the address itself.
export function catalogDashboardHref(id: string, path: readonly string[] = []) {
  return {
    pathname: '/pentacle/dashboard/[dashboardId]',
    params: { dashboardId: id, ...(path.length ? { target: path.join('/') } : {}) },
  } as const;
}

// Membership comes from the validated catalog (or its valid fallback cache), never route params.
export function createCatalogDashboardResolver(loader = createCatalogLoader()) {
  return {
    async catalog(): Promise<CatalogResult> {
      return loader.refresh(getCatalogSpecId());
    },
    cancel: loader.cancel,
  };
}
