// The Family screen's card for a category of "just one of them" chores (kidsBoard.ts groupCards):
// "🐕 Viggo" with feeding, water and the evening walk, once instead of on every kid's card. A tap
// asks which kid did it (unless only one of them is home), and the points go to that kid; a done
// row says who did it, and a tap on it takes the tick back, as on a kid's card.
import { useState } from 'react'
import { useApp } from './AppContext.tsx'
import { Face } from './Face'
import Sheet from './Sheet.tsx'
import { t, tn } from './i18n.ts'
import type { useKidChores } from './useKidChores.ts'

type Group = ReturnType<typeof useKidChores>['groups'][number]
type Row = Group['chores'][number]
type Tap = ReturnType<typeof useKidChores>['tap']

/** "🐕 Viggo" → its emoji for the card's picture and the rest for its name. */
export function splitLead(name: string): { emoji: string | null; label: string } {
  const m = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)\s*(.+)$/u.exec(name)
  return m ? { emoji: m[1], label: m[2] } : { emoji: null, label: name }
}

export function GroupCard({ group, tap, points }: { group: Group; tap: Tap; points: boolean }) {
  const { members } = useApp()
  const [whoFor, setWhoFor] = useState<Row | null>(null)
  const nameOf = (id: string | null | undefined) => members.find(m => m.id === id)?.name ?? ''
  const { emoji, label } = splitLead(group.name)
  const allDone = group.total > 0 && group.done === group.total
  const press = (c: Row) => {
    if (c.completed || c.pending) { void tap({ ...c, memberId: c.completedBy ?? null }); return }
    if (c.who.length === 1) { void tap({ ...c, memberId: c.who[0] }); return }
    setWhoFor(c)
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
              <button className={`kids-tile${ticked ? ' done' : ''}`} onClick={() => press(c)} aria-pressed={ticked} style={doer ? { ['--kid' as string]: doer.color } : undefined}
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
      {whoFor && (
        <Sheet title={t('Who did it?')} onClose={() => setWhoFor(null)}>
          <p className="settings-row-sub" style={{ margin: '0 0 12px' }}>{whoFor.emoji} {t('{title} · {n} pts go to whoever you pick.', { title: whoFor.title, n: whoFor.points })}</p>
          <div className="who-grid">
            {whoFor.who.map(id => members.find(m => m.id === id)).filter(m => !!m).map(m => (
              <button key={m.id} className="who-btn" onClick={() => { const c = whoFor; setWhoFor(null); void tap({ ...c, memberId: m.id }) }}>
                <Face m={m} className="who-avatar" aria-hidden="true" />
                {m.name}
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </section>
  )
}
