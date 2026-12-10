// The Board's Kids' chores card: a column per kid with today's chores as big picture tiles to tick
// off, their points and how far along they are. A kid who's away shows a calm card with when
// they're back. What a tap does is in kidsBoard.ts; ticking works as on the Chores page (queued,
// so it works offline; a parent's OK where the chore or the kid needs one).
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useApp } from './AppContext.tsx'
import { api, ApiError } from './api.ts'
import { announce } from './a11y.tsx'
import { useDialog } from './dialog.tsx'
import { Face } from './Face'
import { inkFor } from './color'
import { todayKeyInTz } from './date.ts'
import { waitsForOk } from './choreDay.ts'
import { kidColumns, noKidHome, tapAction } from './kidsBoard.ts'
import { rotationAway } from './rotation.ts'
import { addDays } from './upkeep-rules.ts'
import { formatDate, t, tn } from './i18n.ts'
import { rewardsOn, type ChoreDay } from './types.ts'
import type { AwayPeriod } from './trip-types.ts'
import type { CardDensity } from './boardLayout.ts'

const densityClass = (d: CardDensity | undefined) => d && d !== 'normal' ? ` board-density-${d}` : ''

export default function KidsChores({ density, week }: { density?: CardDensity; week?: ReactNode }) {
  const { members, settings, refreshTick, parentDevice, meMemberId, toast, reloadCore } = useApp()
  const dialog = useDialog()
  const today = todayKeyInTz(settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)
  const [chores, setChores] = useState<ChoreDay[]>([])
  const [away, setAway] = useState<AwayPeriod[]>([])
  const load = useCallback(() => {
    api.getChoresDay(today).then(setChores, () => {})
    api.getAway(today, today).then(setAway, () => setAway([]))
  }, [today])
  useEffect(load, [load, refreshTick])

  // Every-other-week kids are away on their weeks at the other home without a saved away period.
  const rotation = rotationAway(settings.rotations ?? [], today, addDays(today, 1), t('At their other home'))
  const kids = kidColumns(members, chores, [...away, ...rotation], today)
  const points = rewardsOn(settings)

  const tap = async (c: ChoreDay) => {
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
    const waits = !undo && waitsForOk(c, members.find(m => m.id === c.memberId), parentDevice)
    setChores(list => list.map(x => x.id === c.id ? { ...x, completed: !undo && !waits, pending: waits, rejection: null, completedBy: undo ? null : c.memberId } : x)) // optimistic
    announce(undo ? t('{title} not done', { title: c.title })
      : waits ? t("{title} done, waiting for a parent's OK", { title: c.title })
      : tn(c.points, '{title} done, {n} point', '{title} done, {n} points', { title: c.title }))
    try {
      if (undo) await api.queueUncompleteChore(c.id, today)
      else await api.queueCompleteChore(c.id, today, c.memberId ?? undefined)
      reloadCore()
    } catch (e) {
      setChores(list => list.map(x => x.id === c.id ? c : x)) // revert
      toast(e instanceof ApiError ? e.message : t('Could not update chore'), true)
    }
  }

  // No kid home (every-other-week kids at the other home, the rest at Grandma's): the grown-ups'
  // week instead, with when each kid is back.
  if (week !== undefined && noKidHome(kids)) return (
    <section className={`board-card board-kids kids-none${densityClass(density)}`} aria-label={t('No kids home today')}>
      <h3 className="snap-heading">{t('No kids home today')}</h3>
      <ul className="kids-none-back">
        {kids.map(({ member: m, awayUntil }) => <li key={m.id} style={{ ['--kid' as string]: m.color }}>
          <Face m={m} className="kids-face" aria-hidden="true" />
          <span>{t('{name} is back {day}', { name: m.name, day: formatDate(new Date(`${addDays(awayUntil!, 1)}T00:00`), { weekday: 'short', day: 'numeric', month: 'short' }) })}</span>
        </li>)}
      </ul>
      <h4 className="snap-heading kids-none-week">{t('Coming up')}</h4>
      <div className="kids-week">{week}</div>
    </section>
  )

  return (
    <section className={`board-card board-kids${densityClass(density)}`} aria-label={t('Kids’ chores')}>
      {kids.length === 0
        ? <p className="snap-empty">{t('Add the kids in Settings → Family to see their chores here.')}</p>
        : <div className="kids-cols" style={{ ['--kids' as string]: String(kids.length) }}>
          {kids.map(({ member: m, chores: list, done, total, awayUntil, awayLabel }) => {
            const allDone = total > 0 && done === total
            return (
              <div key={m.id} className={`kids-col${awayUntil ? ' away' : ''}`} style={{ ['--kid' as string]: m.color, ['--kid-ink' as string]: inkFor(m.color) }}>
                <div className="kids-head">
                  <Face m={m} className="kids-face" aria-hidden="true" />
                  <span className="kids-name">{m.name}</span>
                  {points && !awayUntil && <span className="kids-points" aria-label={tn(m.balance, '{n} point', '{n} points')}>⭐ {m.balance}</span>}
                </div>
                {awayUntil ? (
                  <div className="kids-away">
                    <span className="kids-away-emoji" aria-hidden="true">🏡</span>
                    <span className="kids-away-title">{awayLabel || t('Away today')}</span>
                    <span className="kids-away-back">{t('Back {day}', { day: formatDate(new Date(`${addDays(awayUntil, 1)}T00:00`), { weekday: 'long', day: 'numeric', month: 'long' }) })}</span>
                  </div>
                ) : (<>
                  {total > 0 && <div className="kids-progress">
                    <span className="board-meter" aria-hidden="true"><span style={{ width: `${done / total * 100}%`, background: m.color }} /></span>
                    <span className="kids-count">{allDone ? `${t('All done!')} 🎉` : t('{done} of {total}', { done, total })}</span>
                  </div>}
                  {total === 0 ? <p className="snap-empty">{t('No chores today.')}</p> : (
                    <ul className="kids-tiles">
                      {list.map(c => {
                        const ticked = c.completed || !!c.pending
                        const state = c.pending ? t("waiting for a parent's OK") : c.completed ? t('done') : c.checklist ? t('{done} of {total}', { done: c.checklist.done, total: c.checklist.total }) : ''
                        return (
                          <li key={c.id}>
                            <button className={`kids-tile${ticked ? ' done' : ''}`} onClick={() => void tap(c)} aria-pressed={ticked}
                              aria-label={[c.title, state].filter(Boolean).join(', ')}>
                              <span className="kids-tile-emoji" aria-hidden="true">{c.emoji || '⭐'}</span>
                              <span className="kids-tile-title" aria-hidden="true">{c.title}</span>
                              {c.checklist && !ticked && <span className="kids-tile-meta" aria-hidden="true">{state}</span>}
                              {ticked && <span className="kids-tile-tick" aria-hidden="true">{c.pending ? '⏳' : '✓'}</span>}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </>)}
              </div>
            )
          })}
        </div>}
    </section>
  )
}
