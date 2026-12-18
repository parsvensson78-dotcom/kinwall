// Today's chores per kid, for the Board's Kids' chores card (KidsChores.tsx) and the family wall
// (FamilyWall.tsx): the columns (kidsBoard.ts), who's away today and tomorrow (saved away periods
// and every-other-week kids), and what a tap on a chore does. Ticking works as on the Chores page
// (queued, so it works offline; a parent's OK where the chore or the kid needs one). In the
// morning it also has yesterday's chores, so what a kid forgot to tick last night is still a tap
// away (it's ticked on yesterday's date).
import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from './AppContext.tsx'
import { api, ApiError } from './api.ts'
import { announce } from './a11y.tsx'
import { useDialog } from './dialog.tsx'
import { minutesSinceMidnight, todayKeyInTz } from './date.ts'
import { waitsForOk } from './choreDay.ts'
import { groupCards, inGroupCard, kidColumns, tapAction } from './kidsBoard.ts'
import { partOfDay } from './timeOfDay.ts'
import { rotationAway } from './rotation.ts'
import { addDays } from './upkeep-rules.ts'
import { t, tn } from './i18n.ts'
import { resting, whenAwake } from './screenState.ts'
import { rewardsOn, type ChoreDay } from './types.ts'
import type { AwayPeriod } from './trip-types.ts'

/** `onTop`: shown on the idle clock, over the board, so it keeps loading while the screen rests; the
 *  board's own copy waits behind it and catches up when it goes (screenState.ts). */
export function useKidChores(onTop = false) {
  const { members, settings, refreshTick, parentDevice, meMemberId, toast, reloadCore } = useApp()
  const dialog = useDialog()
  const tz = settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
  // A render a minute, so the morning's chores give way to the afternoon's on time (and today turns over at midnight).
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setClock(Date.now()), 60_000)
    return () => clearInterval(tick)
  }, [])
  const today = todayKeyInTz(tz)
  const part = partOfDay(minutesSinceMidnight(new Date(clock).toISOString(), tz))
  const tomorrow = addDays(today, 1)
  const yesterday = addDays(today, -1)
  const morning = part === 'morning'
  const [chores, setChores] = useState<ChoreDay[]>([])
  const [night, setNight] = useState<{ date: string; chores: ChoreDay[] } | null>(null)
  const [saved, setSaved] = useState<AwayPeriod[]>([])
  const load = useCallback(() => {
    api.getChoresDay(today).then(setChores, () => {})
    if (morning) api.getChoresDay(yesterday).then(list => setNight({ date: yesterday, chores: list }), () => {})
    else setNight(null)
    api.getAway(yesterday, tomorrow).then(setSaved, () => setSaved([]))
  }, [today, yesterday, tomorrow, morning])
  const loaded = useRef(false) // the first load always runs, so the board is ready when the screensaver goes
  useEffect(() => { if (onTop || !resting() || !loaded.current) { loaded.current = true; load() } }, [load, refreshTick, onTop])
  useEffect(() => (onTop ? undefined : whenAwake(load)), [load, onTop])

  // Every-other-week kids are away on their weeks at the other home without a saved away period.
  const away = [...saved, ...rotationAway(settings.rotations ?? [], yesterday, tomorrow, t('At their other home'), { date: today, part })]
  const lastNight = night?.date === yesterday ? night : undefined
  const kids = kidColumns(members, chores, away, today, part, lastNight)
  // The Family screen lists "just one of them" chores with a category on a card of their own instead.
  const wallKids = kidColumns(members, chores.filter(c => !inGroupCard(c)), away, today, part, lastNight && { date: lastNight.date, chores: lastNight.chores.filter(c => !inGroupCard(c)) })
  const groups = groupCards(chores, kids, part)

  const tap = async (c: ChoreDay & { shared?: string[] | null; day?: string }) => {
    const action = tapAction(c)
    if (action === 'open') { location.hash = c.checklist ? `#/chores?checklist=${encodeURIComponent(c.id)}` : '#/chores'; return }
    // A kid's own phone ticks only as them (the server refuses the rest).
    if (!parentDevice && meMemberId && c.memberId !== meMemberId) {
      toast(t('This device can only do that for {name}.', { name: members.find(m => m.id === meMemberId)?.name ?? '' }), true)
      return
    }
    const undo = action === 'undo'
    // Unticking is deliberate: a stray tap on a done chore shouldn't quietly take points back.
    if (undo && !await dialog.confirm({
      title: t('Mark "{title}" not done?', { title: c.title }),
      body: c.pending ? t('It goes back on the list, and the parent approval request is withdrawn.') : t('It goes back on the list, and the points it earned come off.'),
      confirmLabel: t('Mark not done'),
    })) return
    // Last night's chore is ticked on its own day, in its own list.
    const day = c.day ?? today
    const fromNight = day !== today
    const setList = fromNight
      ? (f: (list: ChoreDay[]) => ChoreDay[]) => setNight(n => n && { ...n, chores: f(n.chores) })
      : setChores
    // A "just one of them" chore comes listed as the kid's own (kidsBoard.ts); the list keeps it as it was.
    const original = (fromNight ? night?.chores ?? [] : chores).find(x => x.id === c.id) ?? c
    const waits = !undo && waitsForOk(c, members.find(m => m.id === c.memberId), parentDevice)
    setList(list => list.map(x => x.id === c.id ? { ...x, completed: !undo && !waits, pending: waits, rejection: null, completedBy: undo ? null : c.memberId } : x)) // optimistic
    announce(undo ? t('{title} not done', { title: c.title })
      : waits ? t("{title} done, waiting for a parent's OK", { title: c.title })
      : tn(c.points, '{title} done, {n} point', '{title} done, {n} points', { title: c.title }))
    try {
      if (undo) await api.queueUncompleteChore(c.id, day)
      else await api.queueCompleteChore(c.id, day, c.memberId ?? undefined)
      reloadCore()
    } catch (e) {
      setList(list => list.map(x => x.id === c.id ? original : x)) // revert
      toast(e instanceof ApiError ? e.message : t('Could not update chore'), true)
    }
  }

  // A done chore picked again for someone else: the tick (and its points) moves to them, as the
  // server's re-tick does. The chore stays done throughout.
  const reassign = async (c: ChoreDay, memberId: string) => {
    if (!parentDevice && meMemberId && memberId !== meMemberId) {
      toast(t('This device can only do that for {name}.', { name: members.find(m => m.id === meMemberId)?.name ?? '' }), true)
      return
    }
    const original = chores.find(x => x.id === c.id) ?? c
    setChores(list => list.map(x => x.id === c.id ? { ...x, completedBy: memberId } : x)) // optimistic
    announce(t('Done by {name}', { name: members.find(m => m.id === memberId)?.name ?? '' }))
    try {
      await api.queueCompleteChore(c.id, today, memberId)
      reloadCore()
    } catch (e) {
      setChores(list => list.map(x => x.id === c.id ? original : x)) // revert
      toast(e instanceof ApiError ? e.message : t('Could not update chore'), true)
    }
  }

  return { today, kids, wallKids, groups, away, tap, reassign, points: rewardsOn(settings) }
}

export type KidColumnData = ReturnType<typeof useKidChores>['kids'][number]
