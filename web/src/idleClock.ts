// The idle clock (IdleClock.tsx): a dim full-screen clock with the next bus, train and the weather
// that a wall screen shows instead of pictures when nobody has touched it for a while
// (Settings → This display → Picture frame → Show). Its small rules live here so they can be tested.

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
