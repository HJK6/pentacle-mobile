import type { ThreadQuestionBinding } from '../../services/threadStatusContext';
import { buildDesignPath, type DesignTarget } from 'pentacle-chat-core';
import { hostedDashboardOrigin } from './catalogLoader';

const DESIGN_EMBED_HOME = buildDesignPath(undefined, 'embed');

type DesignRouteParams = {
  projectId?: unknown;
  designId?: unknown;
  viewId?: unknown;
  revisionId?: unknown;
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
export function designDashboardHref(target?: DesignTarget, reviewKey?: string, thread?: ThreadQuestionBinding) {
  // A set the builder refuses is left out, so the screen still opens as it would without one.
  const set = target?.view_ids !== undefined && buildDesignPath(target, 'embed') ? target.view_ids.join(',') : undefined;
  return {
    pathname: '/pentacle/dashboard/[dashboardId]',
    params: {
      dashboardId: 'design',
      ...(target ? {
        projectId: target.project_id,
        ...(thread && reviewKey && set ? {reviewThread: thread.threadId, reviewQuestion: thread.questionId, reviewNotification: thread.notificationId} : {}),
        designId: target.design_id,
        ...(target.revision_id === undefined ? {} : { revisionId: target.revision_id }),
        ...(target.view_id === undefined ? {} : { viewId: target.view_id }),
        ...(set === undefined ? {} : { viewIds: set, ...(reviewKey ? { reviewKey } : {}) }),
      } : {}),
    },
  } as const;
}

function isDesignTargetPath(address: string): boolean {
  // Rebuild the exact address after reading the two allowed query parameters.
  const [path, query, ...more] = address.split('?');
  if (more.length) return false;
  let revisionId: string | undefined;
  let viewIds: string | undefined;
  if (query !== undefined) {
    for (const param of query.split('&')) {
      if (param.startsWith('rev=') && revisionId === undefined) revisionId = param.slice(4);
      else if (param.startsWith('set=') && viewIds === undefined) viewIds = param.slice(4);
      else return false;
    }
  }
  if (path === DESIGN_EMBED_HOME) return query === undefined;
  if (!DESIGN_EMBED_HOME || !path.startsWith(`${DESIGN_EMBED_HOME}/`)) return false;

  const [projectId, designId, viewId, ...extra] = path.slice(DESIGN_EMBED_HOME.length + 1).split('/');
  return !extra.length && designPath({ projectId, designId, viewId, viewIds, revisionId }) === address;
}

function designPath({ projectId, designId, viewId, viewIds, revisionId }: DesignRouteParams) {
  if (projectId === undefined && designId === undefined && viewId === undefined && viewIds === undefined && revisionId === undefined) return DESIGN_EMBED_HOME;
  if (typeof projectId !== 'string' || typeof designId !== 'string') return null;
  if (viewId !== undefined && typeof viewId !== 'string') return null;
  if (viewIds !== undefined && typeof viewIds !== 'string') return null;
  if (revisionId !== undefined && typeof revisionId !== 'string') return null;
  return buildDesignPath({
    project_id: projectId,
    design_id: designId,
    ...(revisionId === undefined ? {} : { revision_id: revisionId }),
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

export type PinnedReviewTarget = { projectId: string; designId: string; viewIds: string; viewId?: string; revisionId?: string };

/** A review may step among its screens, but cannot switch revision, board or set. */
export function isPinnedReviewAddress(origin: string, url: string, target: PinnedReviewTarget): boolean {
  if (!target.revisionId || !isDesignEmbedNavigationAllowed(origin, { url })) return false;
  const views = target.viewIds.split(',');
  return [undefined, ...views].some(viewId => {
    const path = designPath({ ...target, viewId });
    return !!path && origin + path === url;
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** The same archived manifest endpoint the hosted viewer uses. No review actions on an absent or partial revision. */
export async function readPinnedReviewRevision(origin: string, target: PinnedReviewTarget, signal: AbortSignal): Promise<'verified' | 'missing' | 'failed'> {
  if (!target.revisionId || !designPath(target)) return 'missing';
  try {
    const response = await fetch(`${origin}/api/designs/${target.projectId}/${target.revisionId}`, { signal });
    if (!response.ok) return response.status === 404 ? 'missing' : 'failed';
    const manifest = asRecord(await response.json());
    if (!manifest || manifest.project_id !== target.projectId || manifest.revision_id !== target.revisionId
      || manifest.complete !== true || !Array.isArray(manifest.designs) || !Array.isArray(manifest.views)) return 'missing';
    const board = manifest.designs.map(asRecord).find(design => design?.id === target.designId);
    if (!Array.isArray(board?.nodes)) return 'missing';
    const boardScreens = new Set(board.nodes.map(asRecord).filter(node => node?.type === 'screen').map(node => node?.view));
    const manifestViews = new Set(manifest.views.map(asRecord).map(view => view?.id));
    const views = target.viewIds.split(',');
    return views.every(id => boardScreens.has(id) && manifestViews.has(id)) && (target.viewId === undefined || views.includes(target.viewId))
      ? 'verified' : 'missing';
  } catch {
    return 'failed';
  }
}
