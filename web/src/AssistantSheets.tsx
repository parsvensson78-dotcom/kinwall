// The assistant's sheets for a grown-up (Assistant.tsx, ⚙ → More settings): what it has done or
// refused lately, and what it remembers from earlier talks, with Forget.
import { useEffect, useState } from 'react'
import { api, type AssistantLogEntry, type AssistantNote } from './api.ts'
import { useDialog } from './dialog.tsx'
import Sheet from './Sheet.tsx'
import { formatDate, msg, t, tm } from './i18n.ts'

/** How each kind of log line reads (the action is the tool's name). */
const LOG_ACTIONS: Record<string, string> = {
  change_event: msg('Changed the calendar'),
  add_event: msg('Added to the calendar'),
  complete_chore: msg('Ticked a chore'),
  report_grade: msg('Saved a grade'),
  wish_reward: msg('Saved a reward wish'),
  suggest_feature: msg('Sent a wish for the app'),
  add_to_list: msg('Added to a list'),
  set_feature: msg('Switched a feature'),
  tv: msg('Put something on the TV'),
  home: msg('On the home network'),
  voice: msg('Voice'),
  sonos: msg('Music'),
  lights: msg('Lights'),
  refused: msg('Said no'),
  wake: msg('Listening for my name'),
}

/** What the assistant noted from earlier talks, for a grown-up to look over and make it forget. */
export function AssistantMemory({ name, onClose }: { name: string; onClose: () => void }) {
  const dialog = useDialog()
  const [notes, setNotes] = useState<AssistantNote[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => { api.getAssistantMemory().then(setNotes).catch(() => setFailed(true)) }, [])
  const forget = async (n: AssistantNote) => {
    await api.forgetAssistantNote(n.id).catch(() => null)
    setNotes(ns => ns?.filter(x => x.id !== n.id) ?? null)
  }
  const forgetAll = async () => {
    if (!await dialog.confirm({ title: t('Make {name} forget everything?', { name }), body: t('The notes from earlier talks are deleted. New talks start new ones.'), confirmLabel: t('Forget everything'), danger: true })) return
    await api.forgetAssistantMemory().catch(() => null)
    setNotes([])
  }
  return <Sheet title={t('What {name} remembers', { name })} onClose={onClose}>
    <p className="field-hint">{t('After each talk, {name} notes a few things to ask about next time, like a test coming up or a favorite. Never health, never what was said word for word. A note about a day goes away after it.', { name })}</p>
    {failed ? <p>{t("Couldn't load the notes.")}</p> : !notes ? <p>{t('Loading…')}</p> : !notes.length ? <p>{t('Nothing yet.')}</p> : (
      <ul className="snap-list assistant-log">{notes.map(n => (
        <li key={n.id}>
          <strong>{n.about ?? t('The family')}</strong>
          <span className="snap-meta">{formatDate(new Date(n.at), { weekday: 'short', day: 'numeric', month: 'short' })}</span>
          <span>{n.note}</span>
          <button type="button" className="link-btn" onClick={() => void forget(n)}>{t('Forget')}</button>
        </li>
      ))}</ul>
    )}
    {!!notes?.length && <div className="sheet-danger-zone">
      <button type="button" className="link-btn link-danger" onClick={() => void forgetAll()}>{t('Forget everything')}</button>
    </div>}
  </Sheet>
}

/** What the assistant did or refused lately (GET /api/assistant/log), for parent devices. */
export function AssistantLog({ name, onClose }: { name: string; onClose: () => void }) {
  const [entries, setEntries] = useState<AssistantLogEntry[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => { api.getAssistantLog().then(setEntries).catch(() => setFailed(true)) }, [])
  return <Sheet title={t('What {name} has done', { name })} onClose={onClose}>
    <p className="field-hint">{t('Changes and refusals from the last 90 days, with the time and the screen. Never what was said.')}</p>
    {failed ? <p>{t("Couldn't load the log.")}</p> : !entries ? <p>{t('Loading…')}</p> : !entries.length ? <p>{t('Nothing yet.')}</p> : (
      <ul className="snap-list assistant-log">{entries.map((e, i) => (
        <li key={i}>
          <strong>{LOG_ACTIONS[e.action] ? tm(LOG_ACTIONS[e.action]) : e.action}</strong>
          <span className="snap-meta">{formatDate(new Date(e.at), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{e.device ? ` · ${e.device}` : ''}</span>
          <span>{e.detail}</span>
        </li>
      ))}</ul>
    )}
  </Sheet>
}
