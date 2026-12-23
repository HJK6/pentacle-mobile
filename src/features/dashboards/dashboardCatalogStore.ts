import { useSyncExternalStore } from 'react';
import { createCatalogLoader, getCatalogSpecId, type Catalog } from './catalogLoader';
import { findInAppBoard, type InAppBoard } from './catalogDashboard';

// The chat's copy of the dashboard catalog, read through the shared loader and its AsyncStorage cache,
// and only while a row shows a link to a catalog dashboard. Rows redraw when it arrives or changes.
let loader: ReturnType<typeof createCatalogLoader> | null = null;
let catalog: Catalog | null = null;
let reading = false;
let stale = true;
const listeners = new Set<() => void>();

function read() {
  if (reading) return;
  reading = true;
  stale = false;
  loader ??= createCatalogLoader();
  void loader.refresh(getCatalogSpecId()).then(result => {
    if (result.status === 'superseded') return;
    // A failed read returns the valid cached copy when there is one; otherwise no board is known.
    const next = result.catalog;
    if (JSON.stringify(next) === JSON.stringify(catalog)) return;
    catalog = next;
    listeners.forEach(listener => listener());
  }, () => { /* The loader reports failures in its result; nothing else can change here. */ }).finally(() => {
    reading = false;
    if (stale && listeners.size) read();
  });
}

export function subscribeDashboardCatalog(listener: () => void) {
  listeners.add(listener);
  if (stale) read();
  return () => { listeners.delete(listener); };
}

export function dashboardCatalogSnapshot(): Catalog | null {
  return catalog;
}

/** A chat gained focus: read again now while a link row shows, or when the next one does. */
export function refreshDashboardCatalog() {
  stale = true;
  if (listeners.size) read();
}

const noSubscription = () => () => {};

// Required on use, like the catalog loader's asset reads, so importing the store starts no transport.
const stream = () => require('../../services/pentacleStream') as typeof import('../../services/pentacleStream');
const subscribePolicy = (listener: () => void) => stream().subscribeHostedDashboardPolicy(listener);
const policySnapshot = () => stream().getHostedDashboardPolicy();
const noPolicy = () => null;

/** The live hosted-dashboard policy; the caller redraws when it arrives, changes or is lost. */
export function useLiveDashboardPolicy(enabled = true): unknown {
  return useSyncExternalStore(enabled ? subscribePolicy : noSubscription, enabled ? policySnapshot : noPolicy);
}

/** The board a link row names, when the catalog holds it as one the app can open now. No id, no catalog read. */
export function useInAppDashboard(id: string | undefined): InAppBoard | null {
  const current = useSyncExternalStore(id ? subscribeDashboardCatalog : noSubscription, dashboardCatalogSnapshot);
  const policy = useLiveDashboardPolicy(!!id);
  return id && current ? findInAppBoard(current, id, policy) : null;
}

export function resetDashboardCatalogForTests() {
  loader?.cancel();
  loader = null;
  catalog = null;
  reading = false;
  stale = true;
  listeners.clear();
}
