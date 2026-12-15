import listing from './fixtures/design_listing.json';
import snowData from './fixtures/snow_report_data.json';
import {
  createDesignGlanceReader, designChangedSince, designGlanceFromListing,
  markDesignOpened, readDesignOpenedAt, resetDesignGlanceForTests,
} from '../../../src/features/dashboards/designGlance';
import { createSnowGlanceReader, resetSnowGlanceForTests, snowDataUrl, snowGlanceFromData } from '../../../src/features/dashboards/snowGlance';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

const ORIGIN = 'https://chat.example.ts.net';
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

type Reply = { status: number; body?: unknown; etag?: string; url?: string; throws?: boolean };
function fakeFetch(replies: Reply[]) {
  const calls: { url: string; init: any }[] = [];
  const fetch = jest.fn(async (url: string, init: any) => {
    calls.push({ url, init });
    const reply = replies.shift();
    if (!reply || reply.throws) throw new Error('network down');
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      url: reply.url ?? url,
      headers: { get: (name: string) => name.toLowerCase() === 'etag' ? reply.etag ?? null : null },
      json: async () => {
        if (typeof reply.body === 'string') return JSON.parse(reply.body);
        return clone(reply.body);
      },
    };
  });
  return { fetch, calls };
}

describe('Design glance (U4)', () => {
  beforeEach(() => resetDesignGlanceForTests());

  it('shows the first screens of the three boards changed last, with counts and the newest change', () => {
    const glance = designGlanceFromListing(listing, ORIGIN)!;
    expect(glance.boards.map((board) => board.key)).toEqual(['alpha/mobile', 'alpha/web', 'beta/leads']);
    expect(glance.boardCount).toBe(5);
    expect(glance.projectCount).toBe(3);
    expect(glance.newest).toBe('2026-12-15T04:00:00.000Z');
  });

  it("takes each board's first screen node, past sections and notes", () => {
    const web = designGlanceFromListing(listing, ORIGIN)!.boards.find((board) => board.key === 'alpha/web')!;
    expect(web.uri).toContain('/sha256/' + 'd'.repeat(64));
  });

  it('draws a phone screen at phone proportions and a web screen wide', () => {
    const [mobile, web] = designGlanceFromListing(listing, ORIGIN)!.boards;
    expect(mobile.phone).toBe(true);
    expect(mobile.aspect).toBeCloseTo(390 / 844);
    expect(web.phone).toBe(false);
    expect(web.aspect).toBeCloseTo(640 / 400);
  });

  it('uses the thumbnail by hash when the listing names one, and the revision PNG when it does not', () => {
    const [mobile, , leads] = designGlanceFromListing(listing, ORIGIN)!.boards;
    expect(mobile.uri).toBe(`${ORIGIN}/design-media/alpha/sha256/${'e'.repeat(64)}.webp`);
    expect(leads.uri).toBe(`${ORIGIN}/design-media/beta/${'b'.repeat(64)}/screenshots/leads.png`);
  });

  it('leaves out a malformed project and keeps the rest', () => {
    const broken = clone(listing) as any;
    broken.projects.push({ id: 42 }, { id: 'no-designs' });
    const glance = designGlanceFromListing(broken, ORIGIN)!;
    expect(glance.boards.map((board) => board.key)).toEqual(['alpha/mobile', 'alpha/web', 'beta/leads']);
    expect(glance.boardCount).toBe(5);
    expect(glance.projectCount).toBe(3);
  });

  it('refuses a listing that is not one', () => {
    expect(designGlanceFromListing(null, ORIGIN)).toBeNull();
    expect(designGlanceFromListing({ projects: 'x' }, ORIGIN)).toBeNull();
    expect(designGlanceFromListing({ projects: [] }, ORIGIN)).toBeNull();
    expect(designGlanceFromListing({ projects: [{ id: 42 }, { id: 'no-designs' }] }, ORIGIN)).toBeNull();
  });

  it('counts the boards changed after Design was last opened, and nothing without a stored time', () => {
    const glance = designGlanceFromListing(listing, ORIGIN)!;
    expect(designChangedSince(glance, Date.parse('2026-12-15T03:15:00Z'))).toBe(2);
    expect(designChangedSince(glance, Date.parse('2026-12-15T05:00:00Z'))).toBe(0);
    expect(designChangedSince(glance, null)).toBe(0);
  });

  it('keeps the time Design was last opened on the phone', async () => {
    expect(await readDesignOpenedAt()).toBeNull();
    await markDesignOpened(Date.parse('2026-12-15T03:15:00Z'));
    expect(await readDesignOpenedAt()).toBe(Date.parse('2026-12-15T03:15:00Z'));
  });

  it('reads the listing from the origin, sends the last ETag, keeps the glance on a 304 and drops it on a failure', async () => {
    const { fetch, calls } = fakeFetch([
      { status: 200, body: listing, etag: '"v1"' },
      { status: 304 },
      { status: 500 },
      { status: 200, body: listing, etag: '"v2"' },
      { throws: true, status: 0 },
    ]);
    const reader = createDesignGlanceReader(fetch as any);
    const first = await reader.read(ORIGIN);
    expect(calls[0].url).toBe(`${ORIGIN}/api/designs`);
    expect(calls[0].init.headers?.['If-None-Match']).toBeUndefined();
    expect(first?.boards).toHaveLength(3);

    const second = await reader.read(ORIGIN);
    expect(calls[1].init.headers['If-None-Match']).toBe('"v1"');
    expect(second).toBe(first);

    expect(await reader.read(ORIGIN)).toBeNull();
    expect(reader.last()).toBeNull();
    // After a failure the stored ETag is gone, so the next read is unconditional.
    expect((await reader.read(ORIGIN))?.boards).toHaveLength(3);
    expect(calls[3].init.headers?.['If-None-Match']).toBeUndefined();
    expect(await reader.read(ORIGIN)).toBeNull();
  });

  it('treats a malformed body as unreadable', async () => {
    const { fetch } = fakeFetch([{ status: 200, body: 'not json{' }]);
    expect(await createDesignGlanceReader(fetch as any).read(ORIGIN)).toBeNull();
  });
});

describe('Snow Report glance (U5)', () => {
  const PAGE = 'https://snow.example.ts.net:8444/snow-report/';
  beforeEach(() => resetSnowGlanceForTests());

  it('requests the admitted page address with data.json appended', async () => {
    expect(snowDataUrl(PAGE)).toBe(`${PAGE}data.json`);
    const { fetch, calls } = fakeFetch([{ status: 200, body: snowData }]);
    await createSnowGlanceReader(fetch as any).read(PAGE);
    expect(calls[0].url).toBe(`${PAGE}data.json`);
  });

  it('shows the first three resorts in file order with totals, seven bars, the weekly sum, the count and the time', () => {
    const glance = snowGlanceFromData(snowData)!;
    expect(glance.count).toBe(7);
    expect(glance.generatedAt).toBe('2026-12-15T02:40:00+00:00');
    expect(glance.resorts.map((resort) => resort.name)).toEqual(['Example Peak', 'Sample Ridge', 'Fixture Bowl']);
    expect(glance.resorts.map((resort) => resort.season)).toEqual([110, 112, 118]);
    expect(glance.resorts[0].days).toEqual([0, 0, 3.75, 7, 0, 7.5, 0.4]);
    expect(glance.resorts.map((resort) => resort.week)).toEqual([18.65, 5, 21.7]);
  });

  it('shows a dash for a null season total', () => {
    const data = clone(snowData);
    data.resorts[0].season_in = null as unknown as number;
    expect(snowGlanceFromData(data)!.resorts[0].season).toBeNull();
  });

  it('draws and sums the days a short forecast has, and leaves out an empty one', () => {
    const data = clone(snowData);
    data.resorts[0].forecast = data.resorts[0].forecast.slice(0, 3);
    data.resorts[1].forecast = [];
    const [short, empty] = snowGlanceFromData(data)!.resorts;
    expect(short.days).toEqual([0, 0, 3.75]);
    expect(short.week).toBe(3.75);
    expect(empty.days).toEqual([]);
    expect(empty.week).toBeNull();
  });

  it('shows two resorts when there are two and is unreadable with none', () => {
    const two = clone(snowData);
    two.resorts = two.resorts.slice(0, 2);
    expect(snowGlanceFromData(two)!.resorts).toHaveLength(2);
    expect(snowGlanceFromData(two)!.count).toBe(2);
    const none = clone(snowData);
    none.resorts = [];
    expect(snowGlanceFromData(none)).toBeNull();
  });

  it('is unreadable when the file is malformed', () => {
    expect(snowGlanceFromData(null)).toBeNull();
    expect(snowGlanceFromData({ resorts: [] })).toBeNull();
    expect(snowGlanceFromData({ generated_at: 'not a time', resorts: snowData.resorts })).toBeNull();
    expect(snowGlanceFromData({ generated_at: snowData.generated_at, resorts: [{ season_in: 3 }] })).toBeNull();
  });

  it('removes the glance on a failed, redirected or malformed read', async () => {
    const { fetch } = fakeFetch([
      { status: 200, body: snowData },
      { status: 404 },
      { status: 200, body: snowData, url: 'https://elsewhere.example.ts.net/login' },
      { status: 200, body: '{"resorts":' },
      { throws: true, status: 0 },
    ]);
    const reader = createSnowGlanceReader(fetch as any);
    expect((await reader.read(PAGE))?.resorts).toHaveLength(3);
    expect(reader.last()).not.toBeNull();
    expect(await reader.read(PAGE)).toBeNull();
    expect(reader.last()).toBeNull();
    expect(await reader.read(PAGE)).toBeNull();
    expect(await reader.read(PAGE)).toBeNull();
    expect(await reader.read(PAGE)).toBeNull();
  });

  it('asks the transport not to follow a redirect', async () => {
    const { fetch, calls } = fakeFetch([{ status: 200, body: snowData }]);
    await createSnowGlanceReader(fetch as any).read(PAGE);
    expect(calls[0].init.redirect).toBe('error');
  });
});
