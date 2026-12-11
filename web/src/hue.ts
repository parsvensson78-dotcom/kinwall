// Philips Hue on the family's screens (server/src/routes/hue.ts): the shapes the server sends, and
// the small decisions the card and the sheet share. Kept free of React so web/test can check them.

export type HueGroup = {
  id: string
  name: string
  kind: 'home' | 'room' | 'zone'
  on: boolean
  brightness: number | null
}
export type HueScene = { id: string; name: string; groupId: string | null; active: boolean }
export type HueStatus = {
  state: 'unavailable' | 'off' | 'ready' | 'reconnect'
  groups: HueGroup[]
  scenes: HueScene[]
  unreachable?: boolean
  redirectUri?: string
}

export const BRIGHTNESS_STEP = 20
export const POLL_MS = 30_000

/** The rooms (not the whole home, not zones) that have their lights on. */
export const roomsOn = (groups: HueGroup[]) => groups.filter(g => g.kind === 'room' && g.on)

/** The brightness after a step, within 1–100; null means "turn off" (stepped below the dimmest). */
export function stepBrightness(group: HueGroup, delta: number): number | null {
  const now = group.on ? group.brightness ?? 100 : 0
  const next = now + delta
  if (next <= 0) return null
  return Math.min(100, Math.max(1, Math.round(next)))
}

/** A room's scenes, by name. */
export const scenesFor = (scenes: HueScene[], groupId: string) => scenes.filter(s => s.groupId === groupId)

/** Turning the whole home on or off shows at once in every room too. */
export function afterSet(groups: HueGroup[], id: string, change: { on?: boolean; brightness?: number }): HueGroup[] {
  const target = groups.find(g => g.id === id)
  const apply = (g: HueGroup): HueGroup => ({
    ...g,
    on: typeof change.on === 'boolean' ? change.on : true,
    brightness: typeof change.brightness === 'number' ? change.brightness : g.brightness,
  })
  if (target?.kind === 'home' && typeof change.on === 'boolean') return groups.map(apply)
  const next = groups.map(g => (g.id === id ? apply(g) : g))
  const home = next.find(g => g.kind === 'home')
  return home ? next.map(g => (g === home ? { ...g, on: next.some(x => x.kind === 'room' && x.on) } : g)) : next
}
