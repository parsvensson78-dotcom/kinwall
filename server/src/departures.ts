// Next departures from the family's own stops, for the wall (routes/departures.ts) and the voice
// assistant. Data from SL's open Transport API (Stockholm public transport, no key needed):
// https://www.trafiklab.se/api/our-apis/sl/transport/. Only stop ids go out; nothing about the family.
import type { KinwallDb } from './db.ts';

export const SL_API = 'https://transport.integration.sl.se/v1';
const TIMEOUT_MS = 8000;
/** A wall polls every 30 s; SL is asked at most this often per stop (per server instance). */
export const CACHE_MS = 30_000;
const SITES_CACHE_MS = 24 * 60 * 60 * 1000;
/** SL's whole stop list is a few megabytes: the first search after a while can take a moment. */
const SITES_TIMEOUT_MS = 25_000;
/** Departures kept per stop: enough for "the next one and the one after" in each direction picked. */
const PER_STOP = 6;
/** How far ahead SL is asked, in minutes. */
const FORECAST_MIN = 120;
export const MAX_STOPS = 4;

export type TransitMode = 'BUS' | 'TRAIN' | 'METRO' | 'TRAM' | 'SHIP' | 'FERRY' | 'TAXI';
/** One kind of departure to show from a stop: a mode and direction, and for buses and boats the line too
 * (trains and the metro keep their direction whatever the line number, e.g. 41, 42X, 43). */
export type DepartureFilter = { mode: string; line: string | null; dir: number };
/** `walk`: minutes it takes to get to the stop; departures sooner than that aren't shown (nobody makes them). */
export type DepartureStop = { siteId: number; name: string; filters: DepartureFilter[]; walk?: number };
export type Departure = {
  line: string;
  mode: string;
  destination: string;
  /** When it leaves, as a UTC instant: the expected time when SL has one, else the timetable's. */
  at: string;
  scheduled: string;
  /** SL tracks this vehicle live (the time is a forecast, not the timetable). */
  live: boolean;
  /** How many minutes late (positive) or early (negative), when live. */
  late: number;
  cancelled: boolean;
  /** Platform or stop letter, e.g. "2" or "B". */
  platform: string | null;
  note: string | null;
};
export type StopDepartures = { siteId: number; name: string; walk: number; departures: Departure[]; error?: boolean };
/** A kind of departure seen at a stop now, for picking filters in Settings. */
export type DepartureChoice = DepartureFilter & { lines: string[]; towards: string[] };

type SlDeparture = {
  destination?: string;
  direction_code?: number;
  direction?: string;
  state?: string;
  scheduled?: string;
  expected?: string;
  journey?: { prediction_state?: string | null; state?: string };
  stop_point?: { designation?: string | null };
  line?: { designation?: string; transport_mode?: string };
  deviations?: { message?: string; importance_level?: number; consequence?: string }[];
};
type SlSite = { id: number; name: string; alias?: string[]; lat?: number; lon?: number };

const SETTINGS_KEY = 'departureStops';
const ROAD_MODES = new Set(['BUS', 'SHIP', 'FERRY', 'TAXI']);

/** The filter a departure falls under: trains, metro and trams by direction alone. */
export function filterFor(mode: string, line: string, dir: number): DepartureFilter {
  return { mode, line: ROAD_MODES.has(mode) ? line : null, dir };
}
const sameFilter = (a: DepartureFilter, b: DepartureFilter) => a.mode === b.mode && a.dir === b.dir && (a.line ?? null) === (b.line ?? null);

/** A Stockholm wall-clock time from SL ("2026-12-11T12:39:39", no offset) as a UTC instant. */
export function stockholmToUtc(local: string): Date {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return new Date(NaN);
  const [y, mo, d, h, mi, s] = m.slice(1).map((x) => Number(x ?? 0));
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  // The offset Stockholm had at that moment (twice, so the hour around a clock change lands right).
  const offset = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Stockholm', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
  };
  const first = guess - offset(guess);
  return new Date(guess - offset(first));
}

export function shapeDeparture(d: SlDeparture): Departure | null {
  if (!d.line?.designation || !(d.expected || d.scheduled)) return null;
  const scheduled = stockholmToUtc(d.scheduled ?? d.expected!);
  const at = stockholmToUtc(d.expected ?? d.scheduled!);
  if (isNaN(at.getTime())) return null;
  const live = !!d.journey?.prediction_state && !!d.expected;
  const cancelled = d.state === 'CANCELLED' || d.journey?.state === 'CANCELLED';
  // Only what matters to someone at the stop: the most important deviation, if any.
  const note = (d.deviations ?? []).filter((x) => x.message).sort((a, b) => (b.importance_level ?? 0) - (a.importance_level ?? 0))[0]?.message ?? null;
  return {
    line: d.line.designation,
    mode: d.line.transport_mode ?? 'BUS',
    destination: d.destination ?? d.direction ?? '',
    at: at.toISOString(),
    scheduled: isNaN(scheduled.getTime()) ? at.toISOString() : scheduled.toISOString(),
    live,
    late: live && !isNaN(scheduled.getTime()) ? Math.round((at.getTime() - scheduled.getTime()) / 60_000) : 0,
    cancelled,
    platform: d.stop_point?.designation || null,
    note,
  };
}

const departuresCache = new Map<number, { at: number; rows: SlDeparture[] }>();
let sitesCache: { at: number; sites: SlSite[] } | null = null;
/** Forget what SL said (tests). */
export function clearDepartureCache() { departuresCache.clear(); sitesCache = null; }

async function slJson<T>(path: string, timeout = TIMEOUT_MS): Promise<T> {
  const res = await fetch(`${SL_API}${path}`, { signal: AbortSignal.timeout(timeout), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`SL answered ${res.status}`);
  return (await res.json()) as T;
}

/** Everything leaving a stop in the next two hours, as SL gives it (cached 30 s). */
async function rawDepartures(siteId: number, now: number): Promise<SlDeparture[]> {
  const hit = departuresCache.get(siteId);
  if (hit && now - hit.at < CACHE_MS) return hit.rows;
  const body = await slJson<{ departures?: SlDeparture[] }>(`/sites/${siteId}/departures?forecast=${FORECAST_MIN}`);
  const rows = body.departures ?? [];
  departuresCache.set(siteId, { at: now, rows });
  if (departuresCache.size > 50) departuresCache.delete(departuresCache.keys().next().value!);
  return rows;
}

/** The next departures from one stop that match its filters (all of them when it has none). */
export async function stopDepartures(stop: DepartureStop, now = new Date()): Promise<StopDepartures> {
  const walk = stop.walk ?? 0;
  try {
    const rows = await rawDepartures(stop.siteId, now.getTime());
    const departures = rows
      .filter((d) => !stop.filters.length || stop.filters.some((f) => sameFilter(f, filterFor(d.line?.transport_mode ?? 'BUS', d.line?.designation ?? '', d.direction_code ?? 0))))
      .map(shapeDeparture)
      .filter((d): d is Departure => !!d && Date.parse(d.at) >= now.getTime() + (walk ? walk * 60_000 : -60_000))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .slice(0, PER_STOP);
    return { siteId: stop.siteId, name: stop.name, walk, departures };
  } catch (err) {
    console.warn('departures:', err instanceof Error ? err.message : err);
    return { siteId: stop.siteId, name: stop.name, walk, departures: [], error: true };
  }
}

/** The kinds of departure leaving a stop now (line, direction, where they go), for Settings. */
export async function departureChoices(siteId: number, now = new Date()): Promise<DepartureChoice[]> {
  const rows = await rawDepartures(siteId, now.getTime());
  const out: DepartureChoice[] = [];
  for (const d of rows) {
    if (!d.line?.designation) continue;
    const f = filterFor(d.line.transport_mode ?? 'BUS', d.line.designation, d.direction_code ?? 0);
    let c = out.find((x) => sameFilter(x, f));
    if (!c) out.push((c = { ...f, lines: [], towards: [] }));
    if (!c.lines.includes(d.line.designation)) c.lines.push(d.line.designation);
    const to = d.destination ?? d.direction;
    if (to && !c.towards.includes(to)) c.towards.push(to);
  }
  const order = ['TRAIN', 'METRO', 'TRAM', 'BUS', 'SHIP', 'FERRY', 'TAXI'];
  return out.sort((a, b) => order.indexOf(a.mode) - order.indexOf(b.mode) || (a.line ?? '').localeCompare(b.line ?? '', 'sv', { numeric: true }) || a.dir - b.dir);
}

const fold = (s: string) => s.toLocaleLowerCase('sv').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9åäö ]/g, ' ').trim();

/** SL's stops whose name (or another name for it, e.g. "Märsta station") matches what was typed. */
export async function searchStops(q: string, now = Date.now()): Promise<{ siteId: number; name: string; also: string | null }[]> {
  if (!sitesCache || now - sitesCache.at > SITES_CACHE_MS) sitesCache = { at: now, sites: await slJson<SlSite[]>('/sites?expand=false', SITES_TIMEOUT_MS) };
  const want = fold(q);
  if (!want) return [];
  const scored = sitesCache.sites
    .map((s) => {
      const names = [s.name, ...(s.alias ?? [])].map(fold);
      const score = names.some((n) => n === want) ? 0 : names.some((n) => n.startsWith(want)) ? 1 : names.some((n) => n.split(' ').some((w) => w.startsWith(want))) ? 2 : names.some((n) => n.includes(want)) ? 3 : -1;
      return { s, score };
    })
    .filter((x) => x.score >= 0)
    .sort((a, b) => a.score - b.score || a.s.name.localeCompare(b.s.name, 'sv'));
  return scored.slice(0, 12).map(({ s }) => ({ siteId: s.id, name: s.name, also: s.alias?.[0] ?? null }));
}

export async function readDepartureStops(db: KinwallDb): Promise<DepartureStop[]> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(SETTINGS_KEY).first<{ value: string }>();
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value) as DepartureStop[];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_STOPS) : [];
  } catch {
    return [];
  }
}

export async function saveDepartureStops(db: KinwallDb, stops: DepartureStop[]): Promise<void> {
  await db
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(SETTINGS_KEY, JSON.stringify(stops.slice(0, MAX_STOPS)))
    .run();
}

/** Every saved stop's next departures, in the saved order. */
export async function allDepartures(db: KinwallDb, now = new Date()): Promise<StopDepartures[]> {
  const stops = await readDepartureStops(db);
  return Promise.all(stops.map((s) => stopDepartures(s, now)));
}

const MODE_WORD: Record<string, string> = { BUS: 'bus', TRAIN: 'commuter train', METRO: 'metro', TRAM: 'tram', SHIP: 'boat', FERRY: 'ferry', TAXI: 'taxi' };

/** The departures in plain English for the voice assistant (model-facing): times in the family's zone. */
export function departuresText(stops: StopDepartures[], tz: string, now = new Date()): string {
  if (!stops.length) return 'No stops are set up. A grown-up can add them in Settings, General, Departures.';
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return stops
    .map((s) => {
      if (s.error) return `${s.name}: the departures couldn't be fetched just now.`;
      if (!s.departures.length) return `${s.name}: nothing leaves in the next two hours that there is time to reach.`;
      const reach = s.walk ? ` (it takes ${s.walk} min to get there; only ones there is time to reach are listed)` : '';
      const lines = s.departures.map((d) => {
        const mins = Math.max(0, Math.round((Date.parse(d.at) - now.getTime()) / 60_000));
        const what = `${MODE_WORD[d.mode] ?? d.mode.toLowerCase()} ${d.line} to ${d.destination}`;
        if (d.cancelled) return `- ${what}, ${time.format(new Date(d.scheduled))}: CANCELLED`;
        const late = d.late >= 2 ? `, ${d.late} min late` : '';
        return `- ${what}: ${time.format(new Date(d.at))} (in ${mins} min${late}${d.live ? ', live' : ', timetable'})${d.note ? ` Note: ${d.note}` : ''}`;
      });
      return `${s.name}${reach}:\n${lines.join('\n')}`;
    })
    .join('\n');
}
