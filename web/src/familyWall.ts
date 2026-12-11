// The family wall (FamilyWall.tsx): Home on a screen set to the Family screen layout. A narrow day
// column on the left, a column per kid beside it, and the grown-ups' week when no kid is home.
// Pure, so web/test/familyWall.test.ts covers it.
import { awayOn } from './away.ts'
import { addDays } from './upkeep-rules.ts'
import { msg } from './i18n.ts'
import type { AwayPeriod } from './trip-types.ts'

/** The Board layout (boardLayout.ts BUILT_IN_PRESETS) that turns Home into the family wall, and
 * what every screen shows until it picks another. */
export { FAMILY_SCREEN as FAMILY_WALL } from './boardLayout.ts'

/** The ISO week number of a YYYY-MM-DD day (Monday weeks; week 1 has the year's first Thursday). */
export function isoWeek(day: string): number {
  const [y, m, d] = day.split('-').map(Number)
  // The week's Thursday decides the year; count weeks from that year's January 1.
  const thursday = new Date(Date.UTC(y, m - 1, d))
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7))
  const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1)
  return Math.ceil(((thursday.getTime() - jan1) / 86400000 + 1) / 7)
}

const MORNING = msg('Good morning!'), DAY = msg('Good afternoon!'), EVENING = msg('Good evening!'), NIGHT = msg('Good night!')

/** A hello for the hour (0–23), as a msg() key to show with tm(). */
export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return MORNING
  if (hour >= 12 && hour < 17) return DAY
  if (hour >= 17 && hour < 22) return EVENING
  return NIGHT
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const ms = (d: string) => { const [y, m, x] = d.split('-').map(Number); return Date.UTC(y, m - 1, x) }
  return Math.round((ms(to) - ms(from)) / 86400000)
}

/** The days the wall's week shows, today first. */
export const weekDays = (today: string, n = 7) => Array.from({ length: n }, (_, i) => addDays(today, i))

/** Which kids come home tomorrow (away today, not tomorrow) and which leave (home today, away
 * tomorrow), in the order given, so the day column can say so the evening before. */
export function comingAndGoing<M extends { id: string }>(kids: M[], away: Pick<AwayPeriod, 'people'>[], today: string): { coming: M[]; going: M[] } {
  const tomorrow = addDays(today, 1)
  const coming: M[] = [], going: M[] = []
  for (const k of kids) {
    const now = awayOn(away, k.id, today), next = awayOn(away, k.id, tomorrow)
    if (now && !next) coming.push(k)
    else if (!now && next) going.push(k)
  }
  return { coming, going }
}

/** An event's bar: its one person's color, stripes of each when several, else the event's own color. */
export function barColors(colors: string[], fallback: string): string {
  if (colors.length < 2) return colors[0] ?? fallback
  const n = colors.length
  return 'linear-gradient(' + colors.map((c, i) => `${c} ${(i * 100) / n}% ${((i + 1) * 100) / n}%`).join(', ') + ')'
}
