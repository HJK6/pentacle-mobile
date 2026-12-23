// The Snow Report card's glance on the iPhone Dashboards tab, read from that dashboard's own
// data.json beside its admitted page address (repository snow-report, snow_report/build.py).

export type SnowGlanceResort = {
  name: string;
  season: number | null;
  days: number[];
  week: number | null;
};

export type SnowGlance = {
  resorts: SnowGlanceResort[];
  count: number;
  generatedAt: string;
};

type Fetch = (url: string, init?: { redirect?: 'error' }) => Promise<{
  ok: boolean;
  status: number;
  url?: string;
  json(): Promise<unknown>;
}>;

const inches = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

function resortOf(raw: unknown): SnowGlanceResort | null {
  if (!raw || typeof raw !== 'object' || typeof (raw as any).name !== 'string') return null;
  const resort = raw as Record<string, any>;
  const forecast = Array.isArray(resort.forecast) ? resort.forecast.slice(0, 7) : [];
  const days = forecast.map((day: any) => inches(day?.snow_in) ?? 0);
  return {
    name: resort.name,
    season: inches(resort.season_in),
    days,
    week: days.length ? Math.round(days.reduce((sum: number, day: number) => sum + day, 0) * 100) / 100 : null,
  };
}

export function snowGlanceFromData(data: unknown): SnowGlance | null {
  const file = data && typeof data === 'object' ? data as Record<string, any> : null;
  if (!file || typeof file.generated_at !== 'string' || !Number.isFinite(Date.parse(file.generated_at))) return null;
  if (!Array.isArray(file.resorts) || file.resorts.length === 0) return null;
  const resorts = file.resorts.slice(0, 3).map(resortOf);
  if (resorts.some((resort: SnowGlanceResort | null) => !resort)) return null;
  return { resorts: resorts as SnowGlanceResort[], count: file.resorts.length, generatedAt: file.generated_at };
}

// The catalog board whose card carries this glance. It only adds the glance: Snow Report lists and
// opens like any other catalog dashboard (catalogDashboard.ts).
export const SNOW_GLANCE_BOARD_ID = 'snow-report';

// Exactly the admitted page address with data.json appended.
export const snowDataUrl = (page: string) => `${page}data.json`;

let lastGlance: SnowGlance | null = null;
export function resetSnowGlanceForTests() { lastGlance = null; }

export function createSnowGlanceReader(fetcher: Fetch = fetch as unknown as Fetch) {
  return {
    last: () => lastGlance,
    async read(page: string): Promise<SnowGlance | null> {
      const url = snowDataUrl(page);
      try {
        // No redirect is followed: a response from any other address is not the glance.
        const response = await fetcher(url, { redirect: 'error' });
        if (!response.ok || (response.url && response.url !== url)) throw new Error(`data ${response.status}`);
        const glance = snowGlanceFromData(await response.json());
        if (!glance) throw new Error('data unreadable');
        lastGlance = glance;
        return glance;
      } catch {
        lastGlance = null;
        return null;
      }
    },
  };
}
