// A chore's part of the day (Chore.timeOfDay): the Family screen and the Board's Kids' chores card
// show a part's chores only during it, so a kid sees the morning's chores in the morning and the
// evening's in the evening. Chores without one show all day. Hours are household time; the server
// describes the same hours (server/src/schemas.ts ChoreSchema.timeOfDay).
import { msg } from './i18n.ts'
import type { TimeOfDay } from './types.ts'

export const TIMES_OF_DAY: TimeOfDay[] = ['morning', 'afternoon', 'evening']

/** Minutes after midnight when the morning and the afternoon end (11:00 and 17:00). */
export const MORNING_ENDS = 11 * 60
export const AFTERNOON_ENDS = 17 * 60
export const MORNING_END_TIME = '11:00'
export const AFTERNOON_END_TIME = '17:00'

/** The part of the day `minutes` after midnight falls in; the small hours count as morning. */
export function partOfDay(minutes: number): TimeOfDay {
  return minutes < MORNING_ENDS ? 'morning' : minutes < AFTERNOON_ENDS ? 'afternoon' : 'evening'
}

export const TIME_OF_DAY_LABEL: Record<TimeOfDay, string> = { morning: msg('Morning'), afternoon: msg('Afternoon'), evening: msg('Evening') }
export const TIME_OF_DAY_EMOJI: Record<TimeOfDay, string> = { morning: '🌅', afternoon: '☀️', evening: '🌙' }
