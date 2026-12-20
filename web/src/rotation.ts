// Every-other-week kids (settings.rotations): home a week from `homeFrom` and every 14 days after,
// away the weeks between, home anyway in the `allHome` ranges. The server (server/src/rotation.ts)
// turns the same rule into away days for chores; these only show it. Pure, so web/test/rotation.test.ts
// covers it.
import { addDays } from './upkeep-rules.ts'
import type { AwayPeriod } from './trip-types.ts'
import type { TimeOfDay } from './types.ts'

/** `leaveAfterMorning`: they leave after school, so the leave day's morning is still at home. */
export interface Rotation { memberId: string; homeFrom: string; label: string | null; allHome: { from: string; to: string }[]; leaveAfterMorning?: boolean }

/** Now, for the leave day's morning: the date it is and the part of the day (timeOfDay.ts). */
export type RotationNow = { date: string; part: TimeOfDay }

const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86400000)

/** Away that day by the rotation (the handover day that starts a week away counts as away). With
 * `now` on that day's morning, a kid who leaves after the morning is still home on their leave day,
 * also the day after days at home anyway. */
export function rotationAwayOn(r: Rotation, date: string, now?: RotationNow): boolean {
  const d = dayNum(date) - dayNum(r.homeFrom)
  const week = ((d % 14) + 14) % 14
  if (d < -7 || week < 7) return false
  if (r.allHome.some(x => x.from <= date && date <= x.to)) return false
  // The leave day (home the day before: the week here, or days at home anyway) is home until the morning ends.
  if (r.leaveAfterMorning && now?.date === date && now.part === 'morning' && !rotationAwayOn(r, addDays(date, -1))) return false
  return true
}

/** The away runs that touch [from, to], as away periods so the away helpers read them like saved
 * ones. `fallback` is the label when the kid's has none ("At their other home"); `now` as in
 * rotationAwayOn. */
export function rotationAway(rotations: Rotation[], from: string, to: string, fallback: string, now?: RotationNow): AwayPeriod[] {
  const out: AwayPeriod[] = []
  for (const r of rotations) {
    // Widen to whole runs, so "back on" and the run's first day are right.
    let start = from, end = to
    while (rotationAwayOn(r, addDays(start, -1), now) && rotationAwayOn(r, start, now)) start = addDays(start, -1)
    while (rotationAwayOn(r, addDays(end, 1), now) && rotationAwayOn(r, end, now)) end = addDays(end, 1)
    let run: string | null = null
    for (let d = start; d <= addDays(end, 1); d = addDays(d, 1)) {
      const away = d <= end && rotationAwayOn(r, d, now)
      if (away && !run) run = d
      if (!away && run) {
        out.push({
          id: `rotation:${r.memberId}:${run}`, label: r.label || fallback, tripId: null, tripTitle: null,
          people: [{ memberId: r.memberId, startDate: run, endDate: addDays(d, -1), leaveDayAway: true, returnDayAway: true }],
          handoffs: [], keepDue: [], revision: 0, createdBy: null, updatedAt: '',
        })
        run = null
      }
    }
  }
  return out
}

/** Where the kid is on `date` and the next day that changes (within a year): the first day of the
 * next week away, or of the next week home. */
export function rotationNext(r: Rotation, date: string): { away: boolean; date: string | null } {
  const away = rotationAwayOn(r, date)
  for (let i = 1, d = addDays(date, 1); i <= 366; i++, d = addDays(d, 1))
    if (rotationAwayOn(r, d) !== away) return { away, date: d }
  return { away, date: null }
}
