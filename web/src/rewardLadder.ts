// A reward ladder: four reward milestones (Milestones.tsx) that climb from about 100 to 1000 points
// earned, each offering a few rewards to pick from, for younger kids (up to 9) or older ones (10+).
// Added in one go from a person's Rewards page; a parent can archive or change them after.
import { msg } from './i18n.ts'

export type AgeGroup = 'younger' | 'older'
/** One step; title and reward are marked with msg() and shown with tm(). */
export type LadderStep = { emoji: string; title: string; target: number; reward: string }

export const LADDERS: Record<AgeGroup, LadderStep[]> = {
  younger: [
    { emoji: '🥉', title: msg('Bronze step'), target: 100, reward: msg('Pick one: choose the Friday movie and snacks, a comic or a pack of trading cards, ice cream in town with a grown-up, or a slime or craft kit.') },
    { emoji: '🥈', title: msg('Silver step'), target: 250, reward: msg('Pick one: the cinema with popcorn, a trampoline park, bowling, or a friend sleeping over with pizza.') },
    { emoji: '🥇', title: msg('Gold step'), target: 500, reward: msg('Pick one: a bigger LEGO set, a day at the swimming pool with lunch out, or a yes day when you decide (within reason).') },
    { emoji: '🏆', title: msg('Top step'), target: 1000, reward: msg('Pick one: a day out with a grown-up (an amusement park, a zoo or a science center), a big wish of your own, or a hotel night with a pool for the family.') },
  ],
  older: [
    { emoji: '🥉', title: msg('Bronze step'), target: 100, reward: msg('Pick one: pocket money to spend, game credits, a pizza night with a friend, or choosing dinner for a whole week.') },
    { emoji: '🥈', title: msg('Silver step'), target: 250, reward: msg('Pick one: the cinema with a friend, laser tag or bowling, a book or a LEGO set, or a sleepover.') },
    { emoji: '🥇', title: msg('Gold step'), target: 500, reward: msg('Pick one: headphones, a game, a piece of clothing you choose, or an escape room with the family.') },
    { emoji: '🏆', title: msg('Top step'), target: 1000, reward: msg('Pick one: a concert, a match or a day out of your choice with a grown-up, a big wish of your own, or a hotel night with a pool for the family.') },
  ],
}

/** Age on `today` (YYYY-MM-DD) from a birthday with a year; null without one. */
export function ageOn(birthday: string | null | undefined, today: string): number | null {
  if (!birthday || !/^\d{4}-\d{2}-\d{2}$/.test(birthday)) return null
  const age = Number(today.slice(0, 4)) - Number(birthday.slice(0, 4)) - (today.slice(5) < birthday.slice(5) ? 1 : 0)
  return age >= 0 ? age : null
}

/** Which ladder fits: 10 and up get the older one; an unknown age starts on the younger one. */
export const ageGroupFor = (age: number | null): AgeGroup => (age != null && age >= 10 ? 'older' : 'younger')
