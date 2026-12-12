// The Family screen's card for a category of "just one of them" chores (kidsBoard.ts groupCards):
// "🐕 Biscuit" with feeding, water and the evening walk, once instead of on every kid's card. A tap
// always asks which kid did it, and the points go to that kid; a done row says who did it, and a
// tap on it asks again, to move the tick to someone else or take it back.
import { useState } from 'react'
import { useApp } from './AppContext.tsx'
import { Face } from './Face'
import Sheet from './Sheet.tsx'
import { t, tn } from './i18n.ts'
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
  const allDone = group.total > 0 && group.done === group.total
  // Ticked by whoever is picked; on a done row, picking someone else moves the tick to them.
  const pick = (c: Row, id: string) => {
    setWhoFor(null)
    if (!(c.completed || c.pending)) void tap({ ...c, memberId: id })
    else if (id !== c.completedBy) void reassign(c, id)
  }
  return (
    <section className="board-card fw-group" aria-label={label}>
      <div className="kids-head">
        {emoji && <span className="fw-group-face" aria-hidden="true">{emoji}</span>}
        <span className="fw-kid-who">
          <span className="kids-name">{label}</span>
          <span className="fw-kid-points">{allDone ? `${t('All done! Great job!')} 🎉` : t('{done} of {total} done', { done: group.done, total: group.total })}</span>
        </span>
      </div>
      <ul className="kids-tiles fw-rows">
        {group.chores.map(c => {
          const ticked = c.completed || !!c.pending
          const doer = c.completed ? members.find(m => m.id === c.completedBy) : undefined
          const by = nameOf(c.completedBy)
          const sub = c.pending ? `⏳ ${t("waiting for a parent's OK")}` : c.completed ? (by ? t('Done by {name}', { name: by }) : t('Done!'))
            : points && c.points ? tn(c.points, '+{n} point', '+{n} points') : ''
          return (
            <li key={c.id}>
              <button className={`kids-tile${ticked ? ' done' : ''}`} onClick={() => setWhoFor(c)} aria-pressed={ticked} style={doer ? { ['--kid' as string]: doer.color } : undefined}
                aria-label={[c.title, sub].filter(Boolean).join(', ')}>
                <span className="kids-tile-emoji" aria-hidden="true">{c.emoji || '⭐'}</span>
                <span className="fw-row-text" aria-hidden="true">
                  <span className="kids-tile-title">{c.title}</span>
                  {sub && <span className="kids-tile-meta">{sub}</span>}
                </span>
                {ticked && (doer
                  ? <Face m={doer} className="fw-group-by" aria-hidden="true" />
                  : <span className="kids-tile-tick" aria-hidden="true">{c.pending ? '⏳' : '✓'}</span>)}
              </button>
            </li>
          )
        })}
      </ul>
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
