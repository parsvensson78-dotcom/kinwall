// The Family screen's band for a category of "just one of them" chores (kidsBoard.ts groupCards):
// "🐕 Biscuit" once under the kids' cards instead of on each of them. It follows the dog's day: in
// the morning breakfast and water, in the afternoon play, in the evening the walk, as big picture
// tiles that read from across the room, with what the rest of the day brings small beside them. A
// tap always asks which kid did it, and the points go to that kid; a done tile turns that kid's
// color with their face in the corner, and a tap on it asks again, to move the tick or take it back.
import { useState } from 'react'
import { useApp } from './AppContext.tsx'
import { Face } from './Face'
import Sheet from './Sheet.tsx'
import { t, tm, tn } from './i18n.ts'
import { TIME_OF_DAY_EMOJI, TIME_OF_DAY_LABEL } from './timeOfDay.ts'
import { whoToPick } from './kidsBoard.ts'
import type { useKidChores } from './useKidChores.ts'

type Group = ReturnType<typeof useKidChores>['groups'][number]
type Row = Group['chores'][number]
type Tap = ReturnType<typeof useKidChores>['tap']
type Reassign = ReturnType<typeof useKidChores>['reassign']

/** "🐕 Biscuit" → its emoji for the card's picture and the rest for its name. */
export function splitLead(name: string): { emoji: string | null; label: string } {
  const m = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)\s*(.+)$/u.exec(name)
  return m ? { emoji: m[1], label: m[2] } : { emoji: null, label: name }
}

export function GroupCard({ group, tap, reassign, points }: { group: Group; tap: Tap; reassign: Reassign; points: boolean }) {
  const { members } = useApp()
  const [whoFor, setWhoFor] = useState<Row | null>(null)
  const nameOf = (id: string | null | undefined) => members.find(m => m.id === id)?.name ?? ''
  const { emoji, label } = splitLead(group.name)
  const allDone = group.done === group.total // an optional chore left open isn't left to do
  const left = group.total - group.done
  // Ticked by whoever is picked; on a done row, picking someone else moves the tick to them.
  const pick = (c: Row, id: string) => {
    setWhoFor(null)
    if (!(c.completed || c.pending)) void tap({ ...c, memberId: id })
    else if (id !== c.completedBy) void reassign(c, id)
  }
  return (
    <section className="board-card fw-group" aria-label={label}>
      <div className="fw-group-head">
        {emoji && <span className="fw-group-face" aria-hidden="true">{emoji}</span>}
        <span className="fw-group-who">
          <span className="fw-group-name">{label}</span>
          {group.part && <span className="fw-group-part"><span aria-hidden="true">{TIME_OF_DAY_EMOJI[group.part]}</span> {tm(TIME_OF_DAY_LABEL[group.part])}</span>}
          <span className="fw-group-status">{group.chores.length === 0 ? t('Nothing due right now.') : allDone ? `${t('All done for now!')} 🎉` : tn(left, '{n} chore left', '{n} chores left')}</span>
        </span>
      </div>
      {group.chores.length > 0 && <ul className="fw-group-tiles">
        {group.chores.map(c => {
          const ticked = c.completed || !!c.pending
          const doer = c.completed ? members.find(m => m.id === c.completedBy) : undefined
          const by = nameOf(c.completedBy)
          return (
            <li key={c.id}>
              <button className={`fw-group-tile${ticked ? ' done' : ''}`} onClick={() => setWhoFor(c)} aria-pressed={ticked} style={doer ? { ['--kid' as string]: doer.color } : undefined}
                aria-label={[c.title, c.pending ? t("waiting for a parent's OK") : c.completed ? (by ? t('Done by {name}', { name: by }) : t('Done!')) : points && c.points ? tn(c.points, '+{n} point', '+{n} points') : ''].filter(Boolean).join(', ')}>
                <span className="fw-group-emoji" aria-hidden="true">{c.emoji || '⭐'}</span>
                <span className="fw-group-title" aria-hidden="true">{c.title}</span>
                {!ticked && points && c.points > 0 && <span className="fw-group-points" aria-hidden="true">+{c.points}</span>}
                {ticked && (doer
                  ? <Face m={doer} className="fw-group-by" aria-hidden="true" />
                  : <span className="fw-group-tick" aria-hidden="true">{c.pending ? '⏳' : '✓'}</span>)}
              </button>
            </li>
          )
        })}
      </ul>}
      {group.later.length > 0 && (
        <div className="fw-group-later">
          <span className="fw-group-later-title">{t('Later today')}</span>
          {group.later.map(p => (
            <span key={p.part} className="fw-group-later-row">
              <span className="fw-group-later-part"><span aria-hidden="true">{TIME_OF_DAY_EMOJI[p.part]}</span> {tm(TIME_OF_DAY_LABEL[p.part])}</span>
              <span className="fw-group-later-icons" role="img" aria-label={p.chores.map(c => c.title).join(', ')}>{p.chores.map(c => c.emoji || '⭐').join(' ')}</span>
            </span>
          ))}
        </div>
      )}
      {whoFor && (() => {
        const ticked = whoFor.completed || !!whoFor.pending
        const by = nameOf(whoFor.completedBy)
        return (
          <Sheet title={t('Who did it?')} onClose={() => setWhoFor(null)}>
            <p className="settings-row-sub" style={{ margin: '0 0 12px' }}>{whoFor.emoji} {ticked && by
              ? t('{title} · Done by {name}. Pick someone else to give them the points instead.', { title: whoFor.title, name: by })
              : t('{title} · {n} pts go to whoever you pick.', { title: whoFor.title, n: whoFor.points })}</p>
            <div className="who-grid">
              {whoToPick(whoFor).map(id => members.find(m => m.id === id)).filter(m => !!m).map(m => {
                const current = ticked && m.id === whoFor.completedBy
                return (
                  <button key={m.id} className={`who-btn${current ? ' active' : ''}`} aria-pressed={ticked ? current : undefined} onClick={() => pick(whoFor, m.id)}>
                    <Face m={m} className="who-avatar" aria-hidden="true" />
                    {m.name}
                  </button>
                )
              })}
            </div>
            {ticked && (
              <div className="sheet-danger-zone">
                <button type="button" className="link-btn" onClick={() => { const c = whoFor; setWhoFor(null); void tap({ ...c, memberId: c.completedBy ?? null }) }}>{t('Mark not done')}</button>
              </div>
            )}
          </Sheet>
        )
      })()}
    </section>
  )
}
