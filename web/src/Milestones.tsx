import { useEffect, useState } from 'react'
import { Choose } from './PickField.tsx'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import Sheet from './Sheet.tsx'
import { AnyEmojiField } from './AnyEmojiField.tsx'
import { isSingleEmoji } from './emoji.ts'
import { ChipFace } from './Face.tsx'
import type { Milestone, MilestoneInput } from './types.ts'
import { t, tm, tn } from './i18n.ts'
import { Segmented } from './a11y.tsx'
import { dateKey } from './date.ts'
import { LADDERS, ageGroupFor, ageOn, type AgeGroup } from './rewardLadder.ts'

export function MilestonesPanel({ memberId }: { memberId: string }) {
  const { parentDevice, refreshTick, reloadCore, toast } = useApp()
  const [milestones, setMilestones] = useState<Milestone[]>([])
  const [adding, setAdding] = useState(false)
  const [laddering, setLaddering] = useState(false)
  const [archived, setArchived] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let canceled = false
    api.getMilestones({ memberId, archived: true }).then(rows => { if (!canceled) setMilestones(rows) }).catch(() => { if (!canceled) toast(t("Couldn't load milestones."), true) })
    return () => { canceled = true }
  }, [memberId, refreshTick, revision, toast])
  const change = async (action: () => Promise<unknown>) => {
    setBusy(true)
    try { await action(); setRevision(n => n + 1); reloadCore() }
    catch { toast(t("Couldn't update the milestone."), true) }
    finally { setBusy(false) }
  }
  const visible = milestones.filter(m => m.active || archived || m.members.some(p => p.earnedAt && !p.givenAt))
  if (!parentDevice && !visible.length) return null
  return <section className="milestones" aria-label={t('Reward milestones')}>
    <div className="milestones-heading"><h2>{t('Reward milestones')}</h2>{parentDevice && <div className="milestones-actions">
      <button className="btn btn-secondary" onClick={() => setLaddering(true)}>🪜 {t('Add a reward ladder')}</button>
      <button className="btn btn-secondary" onClick={() => setAdding(true)}>{t('Add milestone')}</button>
    </div>}</div>
    <p className="field-hint">{t('Earn a reward by reaching a target. Your points stay yours to spend.')}</p>
    {!visible.length && <p>{t('Add a points or chore target and a reward to work toward.')}</p>}
    <ul className="milestones-list">{visible.map(m => {
      const p = m.members.find(p => p.memberId === memberId)!
      const progress = m.metric === 'points' ? tn(m.target, '{have} of {n} point earned', '{have} of {n} points earned', { have: p.progress }) : tn(m.target, '{have} of {n} chore completed', '{have} of {n} chores completed', { have: p.progress })
      return <li className="milestone-card" key={m.id}>
        <h3>{m.emoji ?? '🎁'} {m.title}</h3><p>{m.reward}</p>
        {!m.active && <span className="chip-static">{t('Archived')}</span>}
        <label className="milestone-progress">{progress}<progress max={m.target} value={p.progress} /></label>
        {p.givenAt ? <p className="reward-state">{t('Given')}</p> : p.earnedAt ? <>
          <p className="reward-state">{t('Earned! Ask a grown-up to arrange it.')}</p>
          {parentDevice && <button className="btn btn-primary" disabled={busy} onClick={() => change(() => api.giveMilestone(m.id, memberId))}>{t('Mark given')}</button>}
        </> : null}
        {parentDevice && <div className="sheet-danger-zone"><button className="link-btn" disabled={busy} onClick={() => change(() => api.updateMilestone(m.id, !m.active))}>{m.active ? t('Archive milestone') : t('Restore milestone')}</button></div>}
      </li>
    })}</ul>
    {parentDevice && <button className="link-btn" aria-pressed={archived} onClick={() => setArchived(!archived)}>{archived ? t('Hide archived milestones') : t('Show archived milestones')}</button>}
    {laddering && <LadderSheet memberId={memberId} onClose={() => setLaddering(false)} onSaved={() => { setLaddering(false); setRevision(n => n + 1); reloadCore() }} />}
    {adding && <MilestoneEditor memberId={memberId} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); setRevision(n => n + 1); reloadCore() }} />}
  </section>
}

function MilestoneEditor({ memberId, onClose, onSaved }: { memberId: string; onClose: () => void; onSaved: () => void }) {
  const { members, toast } = useApp()
  const [title, setTitle] = useState('')
  const [reward, setReward] = useState('')
  const [emoji, setEmoji] = useState('🎁')
  const [metric, setMetric] = useState<MilestoneInput['metric']>('points')
  const [target, setTarget] = useState('100')
  const [ids, setIds] = useState([memberId])
  const [saving, setSaving] = useState(false)
  const value = Number(target)
  const valid = title.trim() && reward.trim() && isSingleEmoji(emoji) && ids.length > 0 && Number.isInteger(value) && value > 0 && value <= 1000000
  const save = async () => {
    if (!valid || saving) return
    setSaving(true)
    try { await api.createMilestone({ title: title.trim(), emoji, reward: reward.trim(), metric, target: value, memberIds: ids }); onSaved() }
    catch { toast(t("Couldn't save the milestone."), true) }
    finally { setSaving(false) }
  }
  return <Sheet title={t('New reward milestone')} onClose={onClose} dirty="auto" actions={<button className="btn btn-primary" disabled={!valid || saving} onClick={save}>{t('Add milestone')}</button>}>
    <div className="field"><label htmlFor="milestone-name">{t('Name')}</label><input id="milestone-name" maxLength={80} value={title} onChange={e => setTitle(e.target.value)} autoComplete="off" autoFocus /></div>
    <div className="field"><label>{t('Emoji')}</label><AnyEmojiField value={emoji} onChange={setEmoji} /></div>
    <div className="field"><label htmlFor="milestone-reward">{t('Reward')}</label><textarea id="milestone-reward" maxLength={300} value={reward} onChange={e => setReward(e.target.value)} placeholder={t('Pick the family movie')} /></div>
    <div className="field"><label htmlFor="milestone-type">{t('Count toward the target')}</label><Choose hideLabel label={t('Count toward the target')} id="milestone-type" value={metric} onChange={next => setMetric(next as MilestoneInput['metric'])}
      options={[
        { value: 'points', label: t('Points earned') },
        { value: 'chores', label: t('Approved chores') },
      ]} /></div>
    <div className="field"><label htmlFor="milestone-target">{t('Target')}</label><input id="milestone-target" type="number" inputMode="numeric" min={1} max={1000000} step={1} value={target} onChange={e => setTarget(e.target.value)} /></div>
    <div className="field"><label id="milestone-for">{t('For')}</label><div className="chip-row" role="group" aria-labelledby="milestone-for">{members.map(m => <button key={m.id} className={`chip ${ids.includes(m.id) ? 'active' : ''}`} aria-pressed={ids.includes(m.id)} onClick={() => setIds(ids.includes(m.id) ? ids.filter(id => id !== m.id) : [...ids, m.id])}><ChipFace m={m} />{m.name}</button>)}</div></div>
    <p className="field-hint">{t('Each person starts at zero now and earns the reward once. Earlier points and chores do not count. The target and people cannot be changed later.')}</p>
  </Sheet>
}

/** Adds a ready-made reward ladder (rewardLadder.ts) for one person: four steps from 100 to 1000
 * points earned, picked for their age (from their birthday) and changeable before adding. */
function LadderSheet({ memberId, onClose, onSaved }: { memberId: string; onClose: () => void; onSaved: () => void }) {
  const { members, toast } = useApp()
  const member = members.find(m => m.id === memberId)
  const [group, setGroup] = useState<AgeGroup>(() => ageGroupFor(ageOn(member?.birthday, dateKey(new Date()))))
  const [saving, setSaving] = useState(false)
  const steps = LADDERS[group]
  const save = async () => {
    if (saving) return
    setSaving(true)
    try {
      for (const s of steps) await api.createMilestone({ title: tm(s.title), emoji: s.emoji, reward: tm(s.reward), metric: 'points', target: s.target, memberIds: [memberId] })
      toast(t('Added: reward ladder for {name}', { name: member?.name ?? '' }))
      onSaved()
    } catch { toast(t("Couldn't save the milestone."), true) } finally { setSaving(false) }
  }
  return <Sheet title={t('Reward ladder for {name}', { name: member?.name ?? '' })} onClose={onClose}
    actions={<button className="btn btn-primary" disabled={saving} onClick={save}>{tn(steps.length, 'Add {n} step', 'Add {n} steps')}</button>}>
    <p className="field-hint">{t('Four steps to climb by earning points. Reaching a step costs nothing: points stay theirs to spend. Each step offers a few rewards to pick from.')}</p>
    <div className="field"><label id="ladder-age">{t('Made for')}</label>
      <Segmented aria-labelledby="ladder-age" label={t('Made for')} value={group} onChange={setGroup}
        options={[{ key: 'younger', label: t('Ages 6 to 9') }, { key: 'older', label: t('Ages 10 and up') }]} /></div>
    <ul className="milestones-list">{steps.map(s => <li className="milestone-card" key={s.target}>
      <h3>{s.emoji} {tm(s.title)}</h3>
      <p className="snap-meta">{tn(s.target, '{n} point earned', '{n} points earned')}</p>
      <p>{tm(s.reward)}</p>
    </li>)}</ul>
    <p className="field-hint">{t('Kids can tell the voice assistant their own wishes; you find them on the Reward wishes list.')}</p>
  </Sheet>
}
