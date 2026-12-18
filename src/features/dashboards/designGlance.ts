import AsyncStorage from '@react-native-async-storage/async-storage';

// The Design card's glance on the iPhone Dashboards tab: the first screens of the three boards
// changed last, read from the Design library listing (`GET /api/designs`) on the policy's origin.

export type DesignGlanceBoard = {
  key: string;
  title: string;
  uri: string;
  aspect: number;
  phone: boolean;
};

export type DesignGlance = {
  boards: DesignGlanceBoard[];
  boardCount: number;
  projectCount: number;
  newest: string | null;
  changes: number[];
  // Each board's `changed_at` by `<project>/<board>`, for Design's answer bar.
  changedAt: Record<string, number>;
};

type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

const OPENED_KEY = 'pentacle.dashboards.designOpenedAt';
const SHA256 = /^[0-9a-f]{64}$/;
const EXTENSION = /^[a-z0-9]{1,8}$/;

const record = (value: unknown): Record<string, any> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : null;
const size = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
const path = (value: string) => value.split('/').map(encodeURIComponent).join('/');

function picture(origin: string, project: string, revision: unknown, view: Record<string, any>) {
  const thumbnail = record(view.thumbnail);
  const width = size(thumbnail?.width), height = size(thumbnail?.height);
  const extension = typeof thumbnail?.path === 'string' ? thumbnail.path.split('.').pop()?.toLowerCase() : undefined;
  if (thumbnail && width && height && typeof thumbnail.sha256 === 'string' && SHA256.test(thumbnail.sha256) && extension && EXTENSION.test(extension)) {
    return { uri: `${origin}/design-media/${encodeURIComponent(project)}/sha256/${thumbnail.sha256}.${extension}`, aspect: width / height };
  }
  const shot = Array.isArray(view.screenshots) ? record(view.screenshots[0]) : null;
  const viewport = record(view.viewport);
  const w = size(viewport?.width), h = size(viewport?.height);
  if (typeof revision !== 'string' || !SHA256.test(revision) || typeof shot?.path !== 'string' || !shot.path || !w || !h) return null;
  return { uri: `${origin}/design-media/${encodeURIComponent(project)}/${revision}/${path(shot.path)}`, aspect: w / h };
}

export function designGlanceFromListing(listing: unknown, origin: string): DesignGlance | null {
  const projects = record(listing)?.projects;
  if (!Array.isArray(projects) || projects.length === 0) return null;
  const boards: (DesignGlanceBoard & { changed: number })[] = [];
  const changes: number[] = [];
  const changedAt: Record<string, number> = {};
  let boardCount = 0;
  let projectCount = 0;
  for (const raw of projects) {
    const project = record(raw);
    // One unreadable project is left out; the others still make the glance.
    if (!project || typeof project.id !== 'string' || !Array.isArray(project.designs)) continue;
    projectCount += 1;
    const views = new Map<string, Record<string, any>>();
    for (const view of Array.isArray(project.manifest?.views) ? project.manifest.views : []) {
      if (typeof view?.id === 'string') views.set(view.id, view);
    }
    for (const rawBoard of project.designs) {
      const board = record(rawBoard);
      if (!board || typeof board.id !== 'string') continue;
      boardCount += 1;
      const changed = typeof board.changed_at === 'string' ? Date.parse(board.changed_at) : NaN;
      if (!Number.isFinite(changed)) continue;
      changes.push(changed);
      changedAt[`${project.id}/${board.id}`] = changed;
      // A board's first screen is the first screen node in its nodes.
      const first = Array.isArray(board.nodes) ? board.nodes.find((node: any) => node?.type === 'screen' && typeof node.view === 'string') : undefined;
      const view = first ? views.get(first.view) : undefined;
      const shown = view ? picture(origin, project.id, project.revision_id, view) : null;
      if (shown) boards.push({ key: `${project.id}/${board.id}`, title: typeof board.title === 'string' ? board.title : board.id, changed, ...shown, phone: shown.aspect < 1 });
    }
  }
  if (projectCount === 0) return null;
  boards.sort((left, right) => right.changed - left.changed);
  const newest = changes.length ? new Date(Math.max(...changes)).toISOString() : null;
  return {
    boards: boards.slice(0, 3).map(({ changed: _changed, ...board }) => board),
    boardCount,
    projectCount,
    newest,
    changes,
    changedAt,
  };
}

// Boards changed after Design was last opened in this app; none without a stored time.
export function designChangedSince(glance: DesignGlance, openedAt: number | null): number {
  if (openedAt == null) return 0;
  return glance.changes.filter((changed) => changed > openedAt).length;
}

export async function readDesignOpenedAt(): Promise<number | null> {
  try {
    const value = Number(await AsyncStorage.getItem(OPENED_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

// Set on every open of the Design route, wherever it was opened from.
export async function markDesignOpened(at = Date.now()): Promise<void> {
  try { await AsyncStorage.setItem(OPENED_KEY, String(at)); } catch { /* the mark is a convenience */ }
}

// The last glance read in this run of the app with its ETag, shown until a newer one arrives.
type Snapshot = { glance: DesignGlance; etag: string | null };
let stored: Snapshot | null = null;
// Reads in the order they started: a read's result (or failure) is stored only when no later-started read
// has stored one, so a slow older read never overwrites a newer listing.
let started = 0;
let storedBy = 0;
export function resetDesignGlanceForTests() { stored = null; started = 0; storedBy = 0; }

export function createDesignGlanceReader(fetcher: Fetch = fetch as unknown as Fetch) {
  return {
    last: () => stored?.glance ?? null,
    async read(origin: string): Promise<DesignGlance | null> {
      const order = ++started;
      // A 304 confirms the listing whose ETag this read sent, whatever is stored by the time it returns.
      const sent = stored;
      const store = (next: Snapshot | null) => { if (order > storedBy) { storedBy = order; stored = next; } };
      try {
        const headers = sent?.etag ? { 'If-None-Match': sent.etag } : undefined;
        const response = await fetcher(`${origin}/api/designs`, headers ? { headers } : {});
        if (response.status === 304 && sent) { store(sent); return sent.glance; }
        if (!response.ok) throw new Error(`listing ${response.status}`);
        const glance = designGlanceFromListing(await response.json(), origin);
        if (!glance) throw new Error('listing unreadable');
        store({ glance, etag: response.headers.get('etag') });
        return glance;
      } catch {
        store(null);
        return null;
      }
    },
  };
}

export const BOARD_DATE_TIMEOUT_MS = 10_000;

// Design's answer bar: the board's `changed_at` from a fresh read of the listing (with the last ETag, into the
// one stored listing the Dashboards tab shows). 'failed' when the read fails, or has not returned in 10 seconds;
// null when the listing does not have the board.
export async function readBoardChangedAt(origin: string, project: string, board: string,
  reader = createDesignGlanceReader(), timeoutMs = BOARD_DATE_TIMEOUT_MS): Promise<number | null | 'failed'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), timeoutMs); });
  try {
    const glance = await Promise.race([reader.read(origin), late]);
    if (glance === 'late' || !glance) return 'failed';
    return glance.changedAt[`${project}/${board}`] ?? null;
  } finally {
    clearTimeout(timer);
  }
}
