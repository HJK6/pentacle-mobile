import { createCatalogLoader, getCatalogSpecId, validateHostedDashboardUrl, type Catalog, type CatalogBoard } from './catalogLoader';

export const SNOW_REPORT_ID = 'snow-report';

type SnowBoard = Extract<CatalogBoard, { kind: 'hosted-view' }>;

export type SnowWebViewRequest = {
  url: string;
  isTopFrame?: boolean;
  hasTargetFrame?: boolean;
  navigationType?: string;
};

// Canonical form only: lowercase DNS host, explicit port and exact path, nothing else.
const SNOW_URL = /^https:\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?):8444\/snow-report\/$/;

export function isSnowReportAddress(value: unknown): value is string {
  return typeof value === 'string' && SNOW_URL.test(value);
}

// The one iPhone catalog row besides Design: matched by exact id and kind, never by label.
export function findSnowReportBoard(catalog: Catalog | null | undefined): SnowBoard | null {
  const board = catalog?.boards.find(item => item.id === SNOW_REPORT_ID);
  return board?.kind === 'hosted-view' && board.visible !== false && isSnowReportAddress(board.hosted.url) ? board : null;
}

// Live policy decides the tailnet and requires a host other than Pentacle's.
export function snowReportUrl(board: SnowBoard | null, policy: unknown): string | null {
  if (!board || !isSnowReportAddress(board.hosted.url)) return null;
  try {
    return validateHostedDashboardUrl(board.hosted.url, policy);
  } catch {
    return null;
  }
}

// Every document load must be the admitted raw URL under a still-valid policy.
export function isSnowNavigationAllowed(admitted: string, request: SnowWebViewRequest, policy: unknown): boolean {
  if (request.hasTargetFrame === false || request.url !== admitted) return false;
  try {
    return validateHostedDashboardUrl(admitted, policy) === admitted;
  } catch {
    return false;
  }
}

// Membership comes from the validated catalog (or its valid fallback cache), never route params.
export function createSnowReportResolver(loader = createCatalogLoader()) {
  return {
    async board(): Promise<SnowBoard | null> {
      const spec = getCatalogSpecId();
      if (!spec) return null;
      const result = await loader.refresh(spec);
      return findSnowReportBoard(result.catalog);
    },
    cancel: loader.cancel,
  };
}

// The route carries only the typed id; the viewer resolves the address itself.
export function snowReportHref() {
  return { pathname: '/pentacle/dashboard/[dashboardId]', params: { dashboardId: SNOW_REPORT_ID } } as const;
}
