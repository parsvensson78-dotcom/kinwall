// The Board's Kids' chores card: a column per kid with today's chores as big picture tiles to tick
// off, their points and how far along they are. A kid who's away shows a calm card with when
// they're back. The data and what a tap does are in useKidChores.ts (kidsBoard.ts); the family
// wall (FamilyWall.tsx) shows the same columns, as cards of their own with the chores in rows.
import { useState, type ReactNode } from 'react'
import { useApp } from './AppContext.tsx'
import { Face } from './Face'
import Sheet from './Sheet.tsx'
import { inkFor } from './color'
import { noKidHome } from './kidsBoard.ts'
import { daysBetween } from './familyWall.ts'
import { addDays } from './upkeep-rules.ts'
import { formatDate, intlLocale, t, tn } from './i18n.ts'
import { useKidChores, type KidColumnData } from './useKidChores.ts'
import type { ChoreDay } from './types.ts'
import type { CardDensity } from './boardLayout.ts'

const densityClass = (d: CardDensity | undefined) => d && d !== 'normal' ? ` board-density-${d}` : ''

/** One kid's column. `wall`: the family wall's own card, chores as rows with their points. */
type KidTileChore = KidColumnData['chores'][number]

/** One chore as a big tile to tick: on the wall a row with its picture, name and what it earns. */
function KidTile({ c, m, points, tap, wall }: { c: KidTileChore; m: { id: string }; points: boolean; tap: (c: ChoreDay) => void; wall?: boolean }) {
  const { members } = useApp()
  const nameOf = (id: string | null | undefined) => members.find(x => x.id === id)?.name ?? ''
  const ticked = c.completed || !!c.pending
  const extra = !!c.optional && !ticked // an optional chore: extra points, never missed
  const state = c.pending ? t("waiting for a parent's OK") : c.completed ? t('done') : c.checklist ? t('{done} of {total}', { done: c.checklist.done, total: c.checklist.total }) : ''
  // The row's second line on the wall: what it earns, or that it's done.
  // A "just one of them" chore: who can do it while it's open (once done, only the kid who
  // did it still has it).
  const who = c.shared ? `🤝 ${new Intl.ListFormat(intlLocale(), { type: 'disjunction' }).format([m.id, ...c.shared].map(nameOf))}` : ''
  const earns = points && c.points ? (extra ? tn(c.points, '+{n} point · optional', '+{n} points · optional') : tn(c.points, '+{n} point', '+{n} points')) : extra ? t('Optional') : ''
  const sub = c.pending ? `⏳ ${t("waiting for a parent's OK")}` : c.completed ? t('Done!')
    : c.checklist ? state : who || earns
  return (
    <li>
      <button className={`kids-tile${ticked ? ' done' : ''}`} onClick={() => void tap(c)} aria-pressed={ticked}
        aria-label={[c.title, extra && t('optional'), state].filter(Boolean).join(', ')}>
        <span className="kids-tile-emoji" aria-hidden="true">{c.emoji || '⭐'}</span>
        {wall ? <span className="fw-row-text" aria-hidden="true">
          <span className="kids-tile-title">{c.title}</span>
          {sub && <span className="kids-tile-meta">{sub}</span>}
        </span> : <>
          <span className="kids-tile-title" aria-hidden="true">{c.title}</span>
          {c.checklist && !ticked && <span className="kids-tile-meta" aria-hidden="true">{state}</span>}
        </>}
        {ticked && <span className="kids-tile-tick" aria-hidden="true">{c.pending ? '⏳' : '✓'}</span>}
      </button>
    </li>
  )
}

export function KidColumn({ col, points, today, tap, wall }: { col: KidColumnData; points: boolean; today: string; tap: (c: ChoreDay) => void; wall?: boolean }) {
  const { member: m, chores: list, done, total, earlier, earlierFrom, missed, awayUntil, awayLabel } = col
  const lastNight = earlierFrom === 'lastNight'
  const [showEarlier, setShowEarlier] = useState(false)
  const allDone = total > 0 && done === total
  const back = awayUntil ? addDays(awayUntil, 1) : null
  const inDays = back ? daysBetween(today, back) : 0
  const Tag = wall ? 'section' : 'div'
  return (
    <Tag className={wall ? `board-card fw-kid${awayUntil ? ' away' : ''}` : `kids-col${awayUntil ? ' away' : ''}`} aria-label={wall ? m.name : undefined}
      style={{ ['--kid' as string]: m.color, ['--kid-ink' as string]: inkFor(m.color) }}>
      <div className="kids-head">
        <Face m={m} className="kids-face" aria-hidden="true" />
        {wall ? <span className="fw-kid-who">
          <span className="kids-name">{m.name}</span>
          {points && <span className="fw-kid-points">⭐ {tn(m.balance, '{n} point', '{n} points')}</span>}
        </span> : <>
          <span className="kids-name">{m.name}</span>
          {points && !awayUntil && <span className="kids-points" aria-label={tn(m.balance, '{n} point', '{n} points')}>⭐ {m.balance}</span>}
        </>}
      </div>
      {back ? (
        <div className="kids-away">
          <span className="kids-away-emoji" aria-hidden="true">🏡</span>
          <span className="kids-away-title">{awayLabel || t('Away today')}</span>
          <span className="kids-away-back">{t('Back {day}', { day: formatDate(new Date(`${back}T00:00`), { weekday: 'long', day: 'numeric', month: 'long' }) })}</span>
          {wall && <>
            <span className="fw-countdown">{inDays <= 1 ? t('Tomorrow!') : tn(inDays, 'In {n} day', 'In {n} days')}</span>
            <span className="fw-paused">{t('Chores are paused, points are kept.')}</span>
          </>}
        </div>
      ) : (<>
        {total > 0 && <div className="kids-progress">
          {wall && <span className="fw-progress-text">{allDone ? `${t('All done! Great job!')} 🎉` : t('{done} of {total} done', { done, total })}</span>}
          <span className="board-meter" aria-hidden="true"><span style={{ width: `${done / total * 100}%`, background: m.color }} /></span>
          {!wall && <span className="kids-count">{allDone ? `${t('All done!')} 🎉` : t('{done} of {total}', { done, total })}</span>}
        </div>}
        {/* A part of the day that's over took its chores off the card; one left open is a tap away.
            In the morning, that's last night's. */}
        {missed > 0 && <button type="button" className="kids-missed" onClick={() => setShowEarlier(true)}>
          <span aria-hidden="true">{lastNight ? '🌙' : '⏰'}</span> {lastNight
            ? tn(missed, '{n} chore left from last night', '{n} chores left from last night')
            : tn(missed, '{n} chore left from earlier today', '{n} chores left from earlier today')}
        </button>}
        {list.length === 0 ? (missed === 0 && <p className="snap-empty">{t('No chores today.')}</p>) : (
          <ul className={wall ? 'kids-tiles fw-rows' : 'kids-tiles'}>
            {list.map(c => <KidTile key={c.id} c={c} m={m} points={points} tap={tap} wall={wall} />)}
          </ul>
        )}
        {showEarlier && (
          <Sheet title={`${lastNight ? t('Last night') : t('Earlier today')} · ${m.name}`} onClose={() => setShowEarlier(false)}>
            <ul className="kids-tiles fw-rows kids-earlier" style={{ ['--kid' as string]: m.color, ['--kid-ink' as string]: inkFor(m.color) }}>
              {earlier.map(c => <KidTile key={c.id} c={c} m={m} points={points} tap={tap} wall />)}
            </ul>
          </Sheet>
        )}
      </>)}
    </Tag>
  )
}

export default function KidsChores({ density, week }: { density?: CardDensity; week?: ReactNode }) {
  const { today, kids, tap, points } = useKidChores()

  // No kid home (every-other-week kids at the other home, the rest at Grandma's): the grown-ups'
  // week instead, with when each kid is back.
  if (week !== undefined && noKidHome(kids)) return (
    <section className={`board-card board-kids kids-none${densityClass(density)}`} aria-label={t('No kids home today')}>
      <h3 className="snap-heading">{t('No kids home today')}</h3>
      <KidsBack kids={kids} />
      <h4 className="snap-heading kids-none-week">{t('Coming up')}</h4>
      <div className="kids-week">{week}</div>
    </section>
  )

  return (
    <section className={`board-card board-kids${densityClass(density)}`} aria-label={t('Kids’ chores')}>
      {kids.length === 0
        ? <p className="snap-empty">{t('Add the kids in Settings → Family to see their chores here.')}</p>
        : <div className="kids-cols" style={{ ['--kids' as string]: String(kids.length) }}>
          {kids.map(col => <KidColumn key={col.member.id} col={col} points={points} today={today} tap={tap} />)}
        </div>}
    </section>
  )
}

/** "Maya is back Fri, Dec 18" for each kid away, with their face. */
export function KidsBack({ kids }: { kids: KidColumnData[] }) {
  return (
    <ul className="kids-none-back">
      {kids.filter(k => k.awayUntil).map(({ member: m, awayUntil }) => <li key={m.id} style={{ ['--kid' as string]: m.color }}>
        <Face m={m} className="kids-face" aria-hidden="true" />
        <span>{t('{name} is back {day}', { name: m.name, day: formatDate(new Date(`${addDays(awayUntil!, 1)}T00:00`), { weekday: 'short', day: 'numeric', month: 'short' }) })}</span>
      </li>)}
    </ul>
  )
}
