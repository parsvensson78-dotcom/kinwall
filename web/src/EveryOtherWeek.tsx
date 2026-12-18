// Every other week (settings.rotations; rotation.ts, server rotation.ts): kids who live here every
// other week, on the Away days page. Their weeks at the other home are away days by themselves:
// chores pause, streaks and reminders wait, the Board's Kids' chores card says when they're back.
// "Home anyway" ranges (school holidays, a swapped week) count as home. Grown-ups set it up;
// everyone sees where the kids are this week.
import { useId, useState } from 'react'
import { api, ApiError } from './api.ts'
import { useApp } from './AppContext.tsx'
import { Switch } from './a11y.tsx'
import Sheet from './Sheet.tsx'
import { Face } from './Face'
import { PlusIcon } from './icons.tsx'
import { t, tn } from './i18n.ts'
import { longDay } from './trips.ts'
import { addDays } from './upkeep-rules.ts'
import { rotationNext, type Rotation } from './rotation.ts'
import type { Member } from './types.ts'

/** Today if it's a Friday, else the coming Friday: handovers are usually on Fridays. */
function nextFriday(today: string): string {
  const wd = new Date(`${today}T12:00:00Z`).getUTCDay()
  return addDays(today, (5 - wd + 7) % 7)
}

/** "At Dad’s, back Fri, Dec 18" or "Here this week, leaves Fri, Dec 18". */
function rotationLine(r: Rotation, today: string): string {
  const next = rotationNext(r, today)
  const where = r.label || t('At their other home')
  if (next.away) return next.date ? t('{where}, back {day}', { where, day: longDay(next.date) }) : where
  return next.date ? t('Here this week, leaves {day}', { day: longDay(next.date) }) : t('Here this week')
}

export default function EveryOtherWeek({ parent, today }: { parent: boolean; today: string }) {
  const { members, settings } = useApp()
  const [editing, setEditing] = useState<Member | null>(null)
  const rotations = settings.rotations ?? []
  const kids = members.filter(m => !m.grownUp && (parent || rotations.some(r => r.memberId === m.id)))
  if (!kids.length) return null
  return <section className="outing-section" aria-labelledby="away-rotation">
    <h2 id="away-rotation">{t('Every other week')}</h2>
    {parent && <p className="field-hint">{t('For kids who live here every other week. Their weeks at the other home count as away days by themselves, so you set it up once.')}</p>}
    <div className="outing-list">
      {kids.map(m => {
        const r = rotations.find(x => x.memberId === m.id)
        const exceptions = (r?.allHome ?? []).filter(x => x.to >= today)
        const body = <>
          <span className="outing-emoji" aria-hidden="true">{r ? '🔁' : '🏠'}</span>
          <span className="outing-row-main">
            <strong className="trip-away-person"><Face m={m} /> {m.name}</strong>
            <span className="outing-row-meta">{r ? rotationLine(r, today) : t('Lives here every week')}</span>
            {exceptions.length > 0 && <span className="outing-tags">
              {exceptions.map(x => <span key={x.from} className="chip chip-static">{x.from === x.to ? t('🏠 Home {day}', { day: longDay(x.from) }) : t('🏠 Home {from} – {to}', { from: longDay(x.from), to: longDay(x.to) })}</span>)}
            </span>}
          </span>
        </>
        return parent
          ? <button key={m.id} type="button" className="outing-row" aria-haspopup="dialog" onClick={() => setEditing(m)}>{body}</button>
          : <div key={m.id} className="outing-row">{body}</div>
      })}
    </div>
    {editing && <RotationEditor kid={editing} today={today} onClose={() => setEditing(null)} />}
  </section>
}

function RotationEditor({ kid, today, onClose }: { kid: Member; today: string; onClose: () => void }) {
  const { settings, toast, reloadCore } = useApp()
  const id = useId()
  const saved = (settings.rotations ?? []).find(r => r.memberId === kid.id) ?? null
  const [on, setOn] = useState(!!saved)
  const [homeFrom, setHomeFrom] = useState(saved?.homeFrom ?? nextFriday(today))
  const [label, setLabel] = useState(saved?.label ?? '')
  const [allHome, setAllHome] = useState(saved?.allHome ?? [])
  const [leaveAfterMorning, setLeaveAfterMorning] = useState(!!saved?.leaveAfterMorning)
  const [busy, setBusy] = useState(false)
  const draft: Rotation = { memberId: kid.id, homeFrom, label: label.trim() || null, allHome: allHome.map(x => x.from <= x.to ? x : { from: x.to, to: x.from }), ...(leaveAfterMorning ? { leaveAfterMorning: true } : {}) }
  const setRange = (i: number, patch: Partial<{ from: string; to: string }>) => setAllHome(list => list.map((x, j) => j === i ? { ...x, ...patch } : x))
  const save = async () => {
    setBusy(true)
    const rest = (settings.rotations ?? []).filter(r => r.memberId !== kid.id)
    try {
      await api.updateSettings({ rotations: on ? [...rest, draft] : rest })
      reloadCore()
      toast(t('Saved: {name}', { name: kid.name }))
      onClose()
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Could not save'), true)
      setBusy(false)
    }
  }
  const actions = <>
    <button className="btn btn-secondary" disabled={busy} onClick={onClose}>{t('Cancel')}</button>
    <button className="btn btn-primary" disabled={busy || (on && !homeFrom)} onClick={() => void save()}>{busy ? t('Saving…') : t('Save')}</button>
  </>
  return <Sheet title={t('Every other week: {name}', { name: kid.name })} onClose={() => { if (!busy) onClose() }} dismissable={!busy} dirty="auto" actions={actions}>
    <fieldset className="meal-fieldset" disabled={busy}>
      <Switch checked={on} onChange={setOn} label={t('Lives here every other week')}
        hint={t('Their weeks at the other home count as away days: chores pause and streaks wait.')} />
      {on && <>
        <div className="field">
          <label htmlFor={`${id}-from`}>{t('First day of a week here')}</label>
          <input id={`${id}-from`} type="date" value={homeFrom} onChange={e => e.target.value && setHomeFrom(e.target.value)} />
          <p className="field-hint">{t('Usually the day they arrive. The weeks after follow by themselves, every other week. The day they leave counts as away.')}</p>
          {homeFrom && <p className="field-hint" role="status">{rotationLine(draft, today)}</p>}
        </div>
        <Switch checked={leaveAfterMorning} onChange={setLeaveAfterMorning} label={t('Leaves after the morning')}
          hint={t('For a kid who leaves after school: on the day they leave, the morning’s chores are still theirs. The rest of that day counts as away.')} />
        <div className="field">
          <label htmlFor={`${id}-label`}>{t('While away, screens say')}</label>
          <input id={`${id}-label`} type="text" maxLength={60} placeholder={t('At their other home')} value={label} onChange={e => setLabel(e.target.value)} />
        </div>
        <fieldset className="trip-away-edit">
          <legend>{t('Home anyway')}</legend>
          <p className="field-hint">{t('School holidays or a swapped week: these days count as home, so chores are due.')}</p>
          {allHome.map((x, i) => <div key={i}>
            <div className="meal-form-row">
              <div className="field"><label htmlFor={`${id}-${i}-f`}>{t('From')}</label><input id={`${id}-${i}-f`} type="date" value={x.from} onChange={e => e.target.value && setRange(i, { from: e.target.value })} /></div>
              <div className="field"><label htmlFor={`${id}-${i}-t`}>{t('Until')}</label><input id={`${id}-${i}-t`} type="date" min={x.from} value={x.to} onChange={e => e.target.value && setRange(i, { to: e.target.value })} /></div>
            </div>
            <button type="button" className="link-btn" onClick={() => setAllHome(list => list.filter((_, j) => j !== i))}>{t('Remove these days')}</button>
          </div>)}
          {allHome.length < 50 && <button type="button" className="btn btn-secondary rotation-add" onClick={() => {
            const next = rotationNext(draft, today)
            const from = next.away ? today : next.date ?? today
            setAllHome(list => [...list, { from, to: addDays(from, 6) }])
          }}><PlusIcon /> {t('Add days at home')}</button>}
          {allHome.length > 0 && <p className="field-hint">{tn(allHome.length, '{n} exception', '{n} exceptions')}</p>}
        </fieldset>
      </>}
    </fieldset>
  </Sheet>
}
