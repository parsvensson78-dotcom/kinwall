// The Board's Kids' chores card (KidsChores.tsx): one column per kid with today's chores as big
// tiles to tick. Pure, so web/test/kidsBoard.test.ts covers it.
import { awayOn, awayUntil } from './away.ts'
import { choreOrder } from './choreDay.ts'
import type { AwayPeriod } from './trip-types.ts'
import type { TimeOfDay } from './types.ts'

type KidChore = { id: string; memberId: string | null; dueTime: string | null; completed: boolean; pending?: boolean; completedBy?: string | null; sort?: number; ongoing?: boolean; checklist: { total: number; done: number } | null; eligibleMemberIds?: string[] | null; timeOfDay?: TimeOfDay | null; category?: string | null; optional?: boolean }

/** Kids (not grown-ups) in family order, each with their own chores for `date`, how many are
 * ticked (waiting for a parent's OK counts) and, when away, their last away day and the away
 * period's name ("At Dad's"). Open chores come first; among open and among ticked ones, the kid's
 * own chores come before the shared ones, each in its order on the Chores page, so every card
 * lists them the same way (the two are ordered separately, so their sort numbers overlap).
 * With `part` (the part of the day it is now), a chore set to another part of the day is left out,
 * shown and counted: the morning's chores in the morning, the evening's in the evening. Those from
 * a part that's over come as `earlier` (open first, in the day's order), with how many were
 * `missed`, so a kid can still tick off the bed they made but forgot to tick.
 * A "just one of them" chore (walk the dog: Maya or Leo) is listed under each kid who can do it,
 * as theirs so a tap ticks it as them, with `shared` naming the others; once one of them does it
 * (or a grown-up ticks it), it stays only on the card of the kid who did it, ticked, and leaves
 * the others' cards: there's nothing left there for them to do.
 * An optional chore (extra points, never missed) comes after the ones to do, and only counts
 * toward `done` and `total` once it's ticked: left open, it isn't left to do or `missed`.
 * In the morning nothing of today is over yet, so with `lastNight` (yesterday's chores) `earlier`
 * is what was still on the card at bedtime instead: the evening's chores and the all-day ones, each
 * with the `day` it was due, for a kid who was home then. `earlierFrom` says which it is. */
export function kidColumns<M extends { id: string; sort?: number; grownUp?: boolean }, C extends KidChore>(members: M[], chores: C[], away: Pick<AwayPeriod, 'people' | 'label'>[], date: string, part?: TimeOfDay, lastNight?: { date: string; chores: C[] }) {
  const now = part ? chores.filter(c => !c.timeOfDay || c.timeOfDay === part) : chores
  // The parts of the day that are over: their chores are off the card, but one left open can still be done.
  const over = part ? DAY_PARTS.slice(0, DAY_PARTS.indexOf(part)) : []
  const before = chores.filter(c => !!c.timeOfDay && over.includes(c.timeOfDay))
  const inDayOrder = <T extends KidChore>(list: T[]) => list.map((c, i) => ({ c, i })).sort((a, b) => over.indexOf(a.c.timeOfDay!) - over.indexOf(b.c.timeOfDay!) || a.i - b.i).map(x => x.c)
  const ticked = (c: KidChore) => c.completed || !!c.pending
  const todo = (c: KidChore) => !ticked(c) && !c.optional
  const extra = (c: KidChore) => !ticked(c) && !!c.optional
  const forKid = (list: C[], id: string) => {
    const mine = choreOrder(list.flatMap(c => c.memberId === id ? [{ ...c, shared: null as string[] | null }] : []))
    const theirs = choreOrder(list.flatMap(c => !c.memberId && c.eligibleMemberIds?.includes(id) && (!(c.completed || c.pending) || c.completedBy === id) ? [{ ...c, memberId: id, shared: c.eligibleMemberIds.filter(x => x !== id) as string[] | null }] : []))
    return { mine, theirs }
  }
  return members.filter(m => !m.grownUp).map((m, i) => ({ m, i })).sort((a, b) => (a.m.sort ?? 0) - (b.m.sort ?? 0) || a.i - b.i).map(({ m: member }) => {
    const { mine, theirs } = forKid(now, member.id)
    const own = [...mine.filter(todo), ...theirs.filter(todo), ...mine.filter(extra), ...theirs.filter(extra), ...mine.filter(ticked), ...theirs.filter(ticked)]
    const was = forKid(before, member.id)
    let earlier: (typeof own[number] & { day?: string })[] = [...inDayOrder(was.mine.filter(todo)), ...inDayOrder(was.theirs.filter(todo)), ...inDayOrder(was.mine.filter(extra)), ...inDayOrder(was.theirs.filter(extra)), ...was.mine.filter(ticked), ...was.theirs.filter(ticked)]
    const fromLastNight = part === 'morning' && !!lastNight
    if (fromLastNight && !awayOn(away, member.id, lastNight.date)) {
      const night = forKid(lastNight.chores.filter(c => c.timeOfDay !== 'morning' && c.timeOfDay !== 'afternoon'), member.id)
      earlier = [...night.mine.filter(todo), ...night.theirs.filter(todo), ...night.mine.filter(extra), ...night.theirs.filter(extra), ...night.mine.filter(ticked), ...night.theirs.filter(ticked)].map(c => ({ ...c, day: lastNight.date }))
    }
    return { member, chores: own, done: own.filter(ticked).length, total: own.filter(c => !extra(c)).length, earlier, earlierFrom: fromLastNight ? 'lastNight' as const : 'today' as const, missed: earlier.filter(todo).length, awayUntil: awayUntil(away, member.id, date), awayLabel: away.find(p => awayOn([p], member.id, date))?.label || null }
  })
}

/** A "just one of them" chore with a category (feed the dog, in "🐕 Biscuit"): the Family screen lists
 * it once, on a card for its category, instead of on every kid's card. */
export const inGroupCard = (c: KidChore) => !c.memberId && !!c.eligibleMemberIds?.length && !!c.category?.trim()

const isTicked = (c: KidChore) => c.completed || !!c.pending
const DAY_PARTS: TimeOfDay[] = ['morning', 'afternoon', 'evening'] // timeOfDay.ts TIMES_OF_DAY, without its labels

/** The Family screen's cards for categories of "just one of them" chores, in the order their first
 * chore comes. Each has its chores for now (`part`, with the all-day ones; open first, then ticked)
 * and, after them, what the rest of the day brings (`later`, a part at a time), so the dog's
 * breakfast, afternoon play and evening walk each show when they're due. A part that's over goes,
 * as on the kids' cards. `who` of the kids at home can do each; a chore nobody at home can do
 * waits, unless it's done. Without `part`, it's the whole day at once. An optional chore left open
 * comes after the ones to do and isn't counted as left (`total` holds the rest). */
export function groupCards<C extends KidChore>(chores: C[], kids: { member: { id: string }; awayUntil: string | null }[], part?: TimeOfDay) {
  const home = new Set(kids.filter(k => !k.awayUntil).map(k => k.member.id))
  const shared = chores.filter(inGroupCard)
  const names = [...new Set(shared.map(c => c.category!.trim()))]
  const openFirst = <T extends KidChore>(list: T[]) => [...list.filter(c => !isTicked(c) && !c.optional), ...list.filter(c => !isTicked(c) && c.optional), ...list.filter(isTicked)]
  return names.map(name => {
    const list = choreOrder(shared.filter(c => c.category!.trim() === name).map(c => ({ ...c, who: c.eligibleMemberIds!.filter(id => home.has(id)) })).filter(c => c.who.length > 0 || isTicked(c)))
    const now = openFirst(list.filter(c => !part || !c.timeOfDay || c.timeOfDay === part))
    const later = part ? DAY_PARTS.slice(DAY_PARTS.indexOf(part) + 1).map(p => ({ part: p, chores: list.filter(c => c.timeOfDay === p) })).filter(x => x.chores.length > 0) : []
    // Every open row counts as left, optional ones too: the band is the family's shared to-do
    // for the dog or the house, nobody's streak, so it never says "all done" over open rows.
    return { name, part: part ?? null, chores: now, later, done: now.filter(isTicked).length, left: now.filter(c => !isTicked(c)).length }
  }).filter(g => g.chores.length > 0 || g.later.length > 0)
}

/** Who the Family screen's "Who did it?" offers for a group card's row: the kids at home who can do
 * it, and on a done row also whoever did it, so a wrong pick can be moved to the right kid. */
export function whoToPick(c: { who: string[]; completed?: boolean; pending?: boolean; completedBy?: string | null }): string[] {
  const doer = (c.completed || c.pending) ? c.completedBy : null
  return doer && !c.who.includes(doer) ? [...c.who, doer] : c.who
}

/** What a tap on a tile does: tick it, take the tick back, or open the Chores page for what needs
 * more than a tap (a checklist still open, an ongoing chore, a chore anyone can do). */
export function tapAction(c: KidChore): 'complete' | 'undo' | 'open' {
  if (!c.memberId || c.ongoing) return 'open'
  if (c.completed || c.pending) return 'undo'
  return c.checklist && c.checklist.done < c.checklist.total ? 'open' : 'complete'
}

/** Every kid away today (and there are kids): the card shows the grown-ups' coming days instead. */
export function noKidHome(cols: { awayUntil: string | null }[]): boolean {
  return cols.length > 0 && cols.every(c => !!c.awayUntil)
}
