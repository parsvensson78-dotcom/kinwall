// The next bus and train from the family's stops (server/src/routes/departures.ts): types and the
// small rules the departures card (Departures.tsx) and its settings use.
import { msg, tm } from './i18n.ts'

export type DepartureFilter = { mode: string; line: string | null; dir: number }
/** `walk`: minutes to get to the stop; departures sooner than that are left out. */
export type DepartureStop = { siteId: number; name: string; filters: DepartureFilter[]; walk?: number }
export type Departure = {
  line: string; mode: string; destination: string; at: string; scheduled: string
  live: boolean; late: number; cancelled: boolean; platform: string | null; note: string | null
}
export type StopDepartures = { siteId: number; name: string; walk?: number; departures: Departure[]; error?: boolean }
export type DepartureChoice = DepartureFilter & { lines: string[]; towards: string[] }
export type StopMatch = { siteId: number; name: string; also: string | null }

/** How often a screen asks for fresh departures (the server asks SL at most every 30 s). */
export const POLL_MS = 30_000
/** Departures shown per stop. */
export const SHOWN = 3
/** Up to this many minutes away a departure shows as "N min"; later ones as a clock time. */
export const MINUTES_UP_TO = 30
export const MAX_STOPS = 4

const MODES: Record<string, { emoji: string; name: string }> = {
  BUS: { emoji: '🚌', name: msg('Bus') },
  TRAIN: { emoji: '🚆', name: msg('Commuter train') },
  METRO: { emoji: '🚇', name: msg('Metro') },
  TRAM: { emoji: '🚊', name: msg('Tram') },
  SHIP: { emoji: '⛴️', name: msg('Boat') },
  FERRY: { emoji: '⛴️', name: msg('Boat') },
  TAXI: { emoji: '🚕', name: msg('Taxi') },
}
export const modeEmoji = (mode: string) => MODES[mode]?.emoji ?? '🚏'
export const modeName = (mode: string) => tm(MODES[mode]?.name ?? msg('Bus'))

/** Whole minutes until it leaves (0 when it's leaving now or a moment ago). */
export function minutesUntil(at: string, now: number): number {
  return Math.max(0, Math.floor((Date.parse(at) - now) / 60_000))
}

/** Choices for how long it takes to get to a stop, in minutes. */
export const WALK_MINUTES = [0, 2, 3, 5, 7, 10, 12, 15, 20, 25, 30]

/** The ones still to come that there's time to reach (`walk` minutes away), soonest first: a
 * cancelled one stays (so nobody waits for it). */
export function upcoming(departures: Departure[], now: number, n = SHOWN, walk = 0): Departure[] {
  const from = walk > 0 ? now + walk * 60_000 : now - 30_000
  return departures.filter(d => Date.parse(d.at) >= from).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(0, n)
}

/** The stop's own emoji: its only kind of departure, or a stop sign when it mixes them. */
export function stopEmoji(s: StopDepartures | DepartureStop): string {
  const modes = new Set('departures' in s ? s.departures.map(d => d.mode) : s.filters.map(f => f.mode))
  return modes.size === 1 ? modeEmoji([...modes][0]) : '🚏'
}

/** Whether the card needs line numbers: only when more than one line leaves the stop. */
export const showLines = (departures: Departure[]) => new Set(departures.map(d => d.line)).size > 1

/** A picked filter is one of a stop's choices. */
export const sameFilter = (a: DepartureFilter, b: DepartureFilter) => a.mode === b.mode && a.dir === b.dir && (a.line ?? null) === (b.line ?? null)
