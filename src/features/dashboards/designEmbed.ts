import { buildDesignPath, type DesignTarget } from 'pentacle-chat-core';
import { hostedDashboardOrigin } from './catalogLoader';

const DESIGN_EMBED_HOME = buildDesignPath(undefined, 'embed');

type DesignRouteParams = {
  projectId?: unknown;
  designId?: unknown;
  viewId?: unknown;
  // A review set, as the comma-joined view ids of the `?set=` query.
  viewIds?: unknown;
};

export type DesignWebViewRequest = {
  url: string;
  isTopFrame?: boolean;
  hasTargetFrame?: boolean;
};

// `reviewKey` is the deck key of the design review these screens are, written only together with a set:
// Design then shows that review's answer bar (docs/dashboard-gallery.md § Answering a review in Design).
export function designDashboardHref(target?: DesignTarget, reviewKey?: string) {
  // A set the builder refuses is left out, so the screen still opens as it would without one.
  const set = target?.view_ids !== undefined && buildDesignPath(target, 'embed') ? target.view_ids.join(',') : undefined;
  return {
    pathname: '/pentacle/dashboard/[dashboardId]',
    params: {
      dashboardId: 'design',
      ...(target ? {
        projectId: target.project_id,
        designId: target.design_id,
        ...(target.view_id === undefined ? {} : { viewId: target.view_id }),
        ...(set === undefined ? {} : { viewIds: set, ...(reviewKey ? { reviewKey } : {}) }),
      } : {}),
    },
  } as const;
}

function isDesignTargetPath(address: string): boolean {
  // The query is read on its own: only `?set=<ids>` is admitted, and the rebuilt address must equal the raw one.
  const [path, query, ...more] = address.split('?');
  if (more.length) return false;
  let viewIds: string | undefined;
  if (query !== undefined) {
    if (!query.startsWith('set=')) return false;
    viewIds = query.slice('set='.length);
  }
  if (path === DESIGN_EMBED_HOME) return viewIds === undefined;
  if (!DESIGN_EMBED_HOME || !path.startsWith(`${DESIGN_EMBED_HOME}/`)) return false;

  const [projectId, designId, viewId, ...extra] = path.slice(DESIGN_EMBED_HOME.length + 1).split('/');
  return !extra.length && designPath({ projectId, designId, viewId, viewIds }) === address;
}

function designPath({ projectId, designId, viewId, viewIds }: DesignRouteParams) {
  if (projectId === undefined && designId === undefined && viewId === undefined && viewIds === undefined) return DESIGN_EMBED_HOME;
  if (typeof projectId !== 'string' || typeof designId !== 'string') return null;
  if (viewId !== undefined && typeof viewId !== 'string') return null;
  if (viewIds !== undefined && typeof viewIds !== 'string') return null;
  return buildDesignPath({
    project_id: projectId,
    design_id: designId,
    ...(viewId === undefined ? {} : { view_id: viewId }),
    ...(viewIds === undefined ? {} : { view_ids: viewIds.split(',') }),
  }, 'embed');
}

export function createDesignEmbed(policy: unknown, target: DesignRouteParams) {
  const path = designPath(target);
  if (!path) return null;

  try {
    const origin = hostedDashboardOrigin(policy).origin;
    return { origin, uri: origin + path };
  } catch {
    return null;
  }
}

export function isDesignEmbedNavigationAllowed(origin: string, request: DesignWebViewRequest): boolean {
  if (request.hasTargetFrame === false) return false;
  const { url } = request;
  // The web viewer creates opaque sandboxed srcdoc frames for live screens.
  if (request.isTopFrame === false && (url === 'about:srcdoc' || url === 'about:blank')) return true;

  // Match the raw URL so dot segments, percent escapes and origin aliases cannot normalize into an allowed address.
  return url.startsWith(`${origin}/`) && isDesignTargetPath(url.slice(origin.length));
}
