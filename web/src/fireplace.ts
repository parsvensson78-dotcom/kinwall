// The fireplace button on a wall screen (Fireplace.tsx): which TV it lights, and whether this screen
// lit it. Pure, so node tests load it; Konrad lighting it by voice goes through noteFireplace too.

/** How long a lit fireplace counts as burning: after that the button offers to light it again. */
export const FIREPLACE_HOURS = 8
/** The fireplace video when the host didn't pick one (the server's ASSISTANT_FIREPLACE_URL). */
export const DEFAULT_FIREPLACE = 'https://www.youtube.com/watch?v=L_LUpnjgPso'
export const FIREPLACE_KEY = 'kinwall.fireplace'
/** Sent on window when the fireplace was lit or put out, by the button or by voice. */
export const FIREPLACE_EVENT = 'kinwall:fireplace'

export type FireplaceState = { tv: string | null; on: boolean; at: number }

export function parseFireplace(raw: string | null, now: number): FireplaceState {
  let v: Partial<FireplaceState> = {}
  try { v = raw ? JSON.parse(raw) as Partial<FireplaceState> : {} } catch { /* junk: start over */ }
  const tv = typeof v.tv === 'string' && v.tv ? v.tv : null
  const at = typeof v.at === 'number' ? v.at : 0
  const on = v.on === true && now - at < FIREPLACE_HOURS * 3600_000
  return { tv, on, at: tv ? at : 0 }
}

/** The TV the button lights: the one this screen picked while it still answers, else the only one. */
export function fireplaceTv(tvs: string[], saved: string | null): string | null {
  if (saved && tvs.includes(saved)) return saved
  return tvs.length === 1 ? tvs[0] : null
}

export function readFireplace(): FireplaceState {
  let raw: string | null = null
  try { raw = globalThis.localStorage?.getItem(FIREPLACE_KEY) ?? null } catch { /* private mode */ }
  return parseFireplace(raw, Date.now())
}

/** Remembers that `tv` now burns (or not), and tells the button. Stopping another TV ("stäng av tv:n
 *  i Jacks rum") leaves the button's TV as it was. */
export function noteFireplace(tv: string, on: boolean): void {
  const now = readFireplace()
  if (!on && now.tv && now.tv !== tv) return
  const state: FireplaceState = { tv, on, at: Date.now() }
  try { globalThis.localStorage?.setItem(FIREPLACE_KEY, JSON.stringify(state)) } catch { /* private mode */ }
  globalThis.dispatchEvent?.(new Event(FIREPLACE_EVENT))
}

/** Remembers which TV the button lights; picking another one means nothing burns there yet. */
export function pickFireplaceTv(tv: string): void {
  const now = readFireplace()
  const state: FireplaceState = now.tv === tv ? now : { tv, on: false, at: 0 }
  try { globalThis.localStorage?.setItem(FIREPLACE_KEY, JSON.stringify(state)) } catch { /* private mode */ }
  globalThis.dispatchEvent?.(new Event(FIREPLACE_EVENT))
}
