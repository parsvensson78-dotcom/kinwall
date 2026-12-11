// The demo's departures (VITE_MOCK=1): a bus stop and a train station with made-up times that roll
// forward with the clock, in memory, nothing sent anywhere. Answers the same paths as
// server/src/routes/departures.ts.
import type { Departure, DepartureChoice, DepartureStop, StopDepartures, StopMatch } from './departures.ts'

let stops: DepartureStop[] = [
  { siteId: 1, name: 'Bus to the station', filters: [{ mode: 'BUS', line: '584', dir: 2 }], walk: 5 },
  { siteId: 2, name: 'Train to the city', filters: [{ mode: 'TRAIN', line: null, dir: 1 }], walk: 10 },
]
const SITES: StopMatch[] = [
  { siteId: 1, name: 'Maple Road', also: null },
  { siteId: 2, name: 'Central', also: 'Central station' },
  { siteId: 3, name: 'School Lane', also: null },
]
const CHOICES: Record<number, DepartureChoice[]> = {
  1: [{ mode: 'BUS', line: '584', dir: 2, lines: ['584'], towards: ['Central station'] }, { mode: 'BUS', line: '584', dir: 1, lines: ['584'], towards: ['Maple Park'] }],
  2: [{ mode: 'TRAIN', line: null, dir: 1, lines: ['41', '42X'], towards: ['City', 'Harbor'] }, { mode: 'BUS', line: '583', dir: 1, lines: ['583'], towards: ['Airport'] }],
}

/** Every `every` minutes from `first` past the hour, like a timetable. */
function timetable(line: string, mode: string, destination: string, first: number, every: number, late = 0): Departure[] {
  const now = Date.now()
  const hour = new Date(now); hour.setMinutes(0, 0, 0)
  const out: Departure[] = []
  for (let m = first; out.length < 6; m += every) {
    const scheduled = hour.getTime() + m * 60_000
    if (scheduled < now - 60_000) continue
    const at = scheduled + (out.length === 0 ? late : 0) * 60_000
    out.push({ line, mode, destination, at: new Date(at).toISOString(), scheduled: new Date(scheduled).toISOString(), live: out.length < 2, late: out.length === 0 ? late : 0, cancelled: false, platform: null, note: null })
  }
  return out
}

function departuresFor(s: DepartureStop): StopDepartures {
  const all = s.siteId === 2
    ? [...timetable('41', 'TRAIN', 'City', 8, 30, 2), ...timetable('42X', 'TRAIN', 'Harbor', 23, 30)].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    : timetable('584', 'BUS', 'Central station', 9, 30)
  const from = Date.now() + (s.walk ?? 0) * 60_000
  return { siteId: s.siteId, name: s.name, walk: s.walk ?? 0, departures: all.filter(d => Date.parse(d.at) >= from) }
}

export async function mockDeparturesRequest(path: string, opts: RequestInit): Promise<unknown> {
  const method = opts.method ?? 'GET'
  if (path === 'api/departures') return stops.map(departuresFor)
  if (path === 'api/departures/stops' && method === 'PUT') { stops = JSON.parse(String(opts.body)); return stops }
  if (path === 'api/departures/stops') return stops
  if (path.startsWith('api/departures/search')) {
    const q = decodeURIComponent(path.split('q=')[1] ?? '').toLowerCase()
    return SITES.filter(s => s.name.toLowerCase().includes(q) || s.also?.toLowerCase().includes(q))
  }
  const c = path.match(/^api\/departures\/choices\/(\d+)$/)
  if (c) return CHOICES[Number(c[1])] ?? []
  throw new Error(`mock departures: ${method} ${path}`)
}
