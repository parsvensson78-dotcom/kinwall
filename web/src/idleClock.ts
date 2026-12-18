// The idle clock (IdleClock.tsx): a dim full-screen clock with the next bus, train, the weather, the
// music playing and the lights on, that a wall screen shows instead of pictures when nobody has
// touched it for a while (Settings → This display → Picture frame → Show). Its small rules live here so they can be tested.
import { isPlaying, type SonosRoom } from './sonos.ts'
import { roomsOn, type HueGroup } from './hue.ts'

/** How far the clock drifts from the middle, in percent of the screen's shorter side (vmin). */
export const DRIFT_MAX = 2.5

/** Where the clock sits in a given minute: a slow, wandering path around the middle, so no line or
 * digit stays lit on the same pixels for long (burn-in and image retention). The same minute always
 * gives the same spot; two periods that share no factor keep it from repeating for hours. */
export function driftFor(minute: number): { x: number; y: number } {
  const x = Math.sin((minute * 2 * Math.PI) / 17) * DRIFT_MAX
  const y = Math.cos((minute * 2 * Math.PI) / 23) * DRIFT_MAX
  return { x, y }
}

/** Up to this many minutes ahead "Leave in N min" shows; further off it isn't news yet. */
export const LEAVE_UP_TO = 20

/** Minutes until someone has to set off to catch it (`walk` minutes to get to the stop), or null
 * when the stop has no time to get there set, or it's further off than LEAVE_UP_TO. */
export function leaveIn(at: string, now: number, walk: number): number | null {
  if (!walk) return null
  const mins = Math.floor((Date.parse(at) - now) / 60_000) - walk
  if (mins > LEAVE_UP_TO) return null
  return Math.max(0, mins)
}

/** The kids' leaderboard on the idle clock: most points first (their total to spend, as on their
 * own cards), with a place each. Kids with the same points share a place and keep the family's order. */
export function leaderboard<K extends { balance: number }>(kids: K[]): { kid: K; place: number }[] {
  const sorted = kids.map((kid, i) => ({ kid, i })).sort((a, b) => b.kid.balance - a.kid.balance || a.i - b.i).map(x => x.kid)
  return sorted.map(kid => ({ kid, place: sorted.findIndex(k => k.balance === kid.balance) + 1 }))
}

/** Rooms with music on the idle clock: more would crowd out the buses and the weather. */
export const MUSIC_ROOMS_MAX = 2

/** The Sonos rooms playing right now, with their song (or none yet while it starts). */
export function nowPlaying(rooms: SonosRoom[]): { room: string; title: string | null; artist: string | null }[] {
  return rooms.filter(isPlaying).slice(0, MUSIC_ROOMS_MAX).map(r => ({ room: r.name, title: r.track?.title ?? null, artist: r.track?.artist ?? null }))
}

/** The Hue rooms with their lights on, brightest first (zones and "all lights" left out). */
export function lightsOn(groups: HueGroup[]): { name: string; brightness: number | null }[] {
  return roomsOn(groups)
    .map(g => ({ name: g.name, brightness: g.brightness }))
    .sort((a, b) => (b.brightness ?? 100) - (a.brightness ?? 100))
}
