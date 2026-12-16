// "Hur funkar det?" (Activities → How does it work?): picture explanations of how things work, each an
// interactive page made for one age. The ones that ship with the app (explainers.ts) and the family's
// own, made by Claude when someone asks the voice assistant ("Hej Konrad, hur funkar det att ett
// flygplan lyfter?") or taps New explanation. A page runs in a sandboxed frame: an opaque origin with
// its own CSP (server/src/routes/explainers.ts), so it can't reach the app, its key or the network.
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react'
import { useApp } from './AppContext.tsx'
import { api, ApiError, type Explainer } from './api.ts'
import Sheet from './Sheet.tsx'
import { Choose } from './PickField.tsx'
import { Face } from './Face.tsx'
import { Panda } from './Panda.tsx'
import { useDialog } from './dialog.tsx'
import { ChevronLeft, PlusIcon } from './icons.tsx'
import { t, tn } from './i18n.ts'
import { todayKeyInTz } from './date.ts'
import { AGES, BUILT_IN, EXPLAIN_PATH, ageOn, explainLink, readExplainLink, sortExplainers, type BuiltIn } from './explainers.ts'
import { isMaking, makeExplainer, onExplainerMade } from './explainerMaking.ts'

/** A card's line about who it's for. */
const forAge = (age: number) => (age >= 18 ? t('For grown-ups') : t('For {age}-year-olds', { age }))

export default function Explainers() {
  const { refreshTick, parentDevice } = useApp()
  const [list, setList] = useState<Explainer[] | null>(null)
  const [error, setError] = useState('')
  const [asking, setAsking] = useState(false)
  const [open, setOpen] = useState<string | null>(() => readExplainLink(location.hash))
  const [enabled, setEnabled] = useState(false) // the server can make new ones (an Anthropic key)
  const load = () => { api.getExplainers().then(l => { setList(l); setError('') }).catch(e => setError(e instanceof ApiError ? e.message : String(e))) }
  useEffect(load, [refreshTick])
  useEffect(() => { api.getAssistant().then(s => setEnabled(!!s.ask)).catch(() => {}) }, [])
  // One finished here, or the assistant opened another: show it.
  useEffect(() => onExplainerMade(e => setList(l => l && l.map(x => (x.id === e.id ? e : x)))), [])
  useEffect(() => {
    const follow = () => setOpen(readExplainLink(location.hash))
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])
  useEffect(() => { if (open && list && !list.some(e => e.id === open) && !BUILT_IN.some(b => b.id === open)) load() }, [open, list])
  // Something still being made somewhere: look again now and then.
  const busy = !!list?.some(e => e.status === 'making' || e.status === 'waiting')
  useEffect(() => {
    if (!busy) return
    const id = setInterval(load, 20_000)
    return () => clearInterval(id)
  }, [busy])

  const go = (id: string | null) => { location.hash = id ? explainLink(id) : EXPLAIN_PATH }
  const shown = useMemo(() => sortExplainers(list ?? []), [list])

  if (open) {
    const builtIn = BUILT_IN.find(b => b.id === open)
    const made = list?.find(e => e.id === open)
    if (builtIn) return <Viewer title={builtIn.title} src={() => api.builtInExplainerUrl(builtIn.file)} onBack={() => go(null)} />
    if (!list) return <div className="state-card" role="status"><span className="spinner" aria-hidden="true" /> {t('Loading…')}</div>
    if (!made) return <div className="state-card">{t('That explanation is gone.')} <a href={EXPLAIN_PATH}>{t('All explanations')}</a></div>
    if (made.status !== 'ready') return <Making e={made} onBack={() => go(null)} />
    return <Viewer title={made.title ?? made.question} src={() => api.explainerPageUrl(made.id)} onBack={() => go(null)}
      onDelete={parentDevice ? async () => { await api.deleteExplainer(made.id); go(null); load() } : undefined} />
  }

  const card = (key: string, title: string, sub: string, status: Explainer['status'], onClick: () => void, extra?: string) => (
    <li key={key}>
      <button type="button" className="explain-card" onClick={onClick} aria-busy={status === 'making' || status === 'waiting'}>
        <span className="explain-card-art" aria-hidden="true">{status === 'ready' ? '💡' : status === 'failed' ? '🔧' : '✏️'}</span>
        <span className="explain-card-title">{title}</span>
        <span className="explain-card-sub">{sub}</span>
        {extra && <span className="chip chip-static">{extra}</span>}
        {status === 'making' || status === 'waiting' ? <span className="explain-card-state"><span className="spinner" aria-hidden="true" /> {t('Being drawn now…')}</span>
          : status === 'failed' ? <span className="explain-card-state">{t("Didn't work. Tap to try again.")}</span> : null}
      </button>
    </li>
  )
  return (
    <div className="explainers scroll-y">
      <div className="explainers-head">
        <div>
          <h2 className="explainers-heading">{t('How does it work?')}</h2>
          <p className="field-hint">{t('Tap one to explore it. Ask the voice assistant “How does it work when…?” for a new one, made for your age.')}</p>
        </div>
        {enabled && <button type="button" className="btn btn-primary explainers-new" onClick={() => setAsking(true)}><PlusIcon /> {t('New explanation')}</button>}
      </div>
      {error && <p className="state-card" role="alert">{error}</p>}
      <ul className="explain-grid" aria-label={t('Explanations')}>
        {shown.map(e => card(e.id, e.title ?? e.question, forAge(e.age), e.status, () => go(e.id)))}
        {BUILT_IN.map((b: BuiltIn) => card(b.id, b.title, forAge(b.age), 'ready', () => go(b.id), b.lang === 'en' ? t('In English') : undefined))}
      </ul>
      {asking && <NewExplainer onClose={() => setAsking(false)} onMade={id => { setAsking(false); load(); go(id) }} />}
    </div>
  )
}

/** One explanation, full size, in its sandbox. */
function Viewer({ title, src: srcFor, onBack, onDelete }: { title: string; src: () => string; onBack: () => void; onDelete?: () => Promise<void> }) {
  const dialog = useDialog()
  // The page's address carries the media token, which a screen that just started may not have yet: look again shortly.
  const [tries, setTries] = useState(0)
  const src = srcFor()
  useEffect(() => {
    if (src) return
    const id = setTimeout(() => setTries(n => n + 1), 1500)
    return () => clearTimeout(id)
  }, [src, tries])
  const remove = async () => {
    if (!onDelete || !await dialog.confirm({ title: t('Delete “{name}”?', { name: title }), confirmLabel: t('Delete'), danger: true })) return
    await onDelete()
  }
  return (
    <div className="explain-view">
      <div className="explain-bar">
        <button type="button" className="btn btn-secondary explain-back" aria-label={t('All explanations')} onClick={onBack}><ChevronLeft width={20} height={20} /><span className="explain-back-word"> {t('All explanations')}</span></button>
        <h2 className="explain-title">{title}</h2>
      </div>
      {src
        ? <iframe className="explain-frame" title={title} src={src} sandbox="allow-scripts" referrerPolicy="no-referrer" />
        : <div className="state-card" role="status"><span className="spinner" aria-hidden="true" /> {t('Loading…')}</div>}
      {onDelete && <div className="sheet-danger-zone explain-danger"><button type="button" className="link-btn link-danger" onClick={() => void remove()}>{t('Delete this explanation')}</button></div>}
    </div>
  )
}

/** One being made: says so, and has this screen make it when nobody is. */
function Making({ e, onBack }: { e: Explainer; onBack: () => void }) {
  const [failed, setFailed] = useState(e.status === 'failed')
  const [note, setNote] = useState('')
  const start = () => {
    setFailed(false)
    setNote('')
    makeExplainer(e.id).then(r => { if (r.status === 'failed') setFailed(true) }).catch(err => { setFailed(true); setNote(err instanceof ApiError ? err.message : '') })
  }
  // Waiting for someone to make it: this screen does. Being made elsewhere: the list looks again now and then.
  useEffect(() => { if (e.status === 'waiting' && !isMaking(e.id)) start() }, [e.id, e.status]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="explain-making scroll-y">
      <button type="button" className="btn btn-secondary explain-back" onClick={onBack}><ChevronLeft width={20} height={20} /> {t('All explanations')}</button>
      <Panda size={140} mood={failed ? 'ready' : 'thinking'} />
      <h2 className="explain-title">{e.question}</h2>
      {failed
        ? <>
          <p>{note || t("The drawing didn't work this time.")}</p>
          <button type="button" className="btn btn-primary explain-retry" onClick={start}>{t('Try again')}</button>
        </>
        : <>
          <span className="chip chip-static">{forAge(e.age)}</span>
          <p role="status"><span className="spinner" aria-hidden="true" /> {t('Being drawn now. It takes a few minutes and shows here when it’s done. You can leave and come back.')}</p>
        </>}
    </div>
  )
}

/** Asking for a new one by tapping: what, and for whom (a child's age from their birthday, or an age). */
function NewExplainer({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const { members, settings } = useApp()
  const formId = useId()
  const [question, setQuestion] = useState('')
  const [age, setAge] = useState<number>(9)
  const [who, setWho] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const today = todayKeyInTz(settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)
  const people = members.filter(m => !m.grownUp && ageOn(m.birthday, today) !== null)
  const submit = async (ev: FormEvent) => {
    ev.preventDefault()
    if (busy || question.trim().length < 3) return
    setBusy(true)
    setError('')
    try {
      const e = await api.newExplainer(question.trim(), age, who)
      onMade(e.id)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err))
      setBusy(false)
    }
  }
  return (
    <Sheet title={t('New explanation')} onClose={() => { if (!busy) onClose() }} dismissable={!busy} actions={
      <button type="submit" form={formId} className="btn btn-primary" disabled={busy || question.trim().length < 3}>{busy ? t('Asking…') : t('Draw it')}</button>
    }>
      <form id={formId} onSubmit={submit} className="explain-form">
        <div className="field">
          <label htmlFor={`${formId}-q`}>{t('What do you wonder about?')}</label>
          <input id={`${formId}-q`} type="text" required minLength={3} maxLength={200} placeholder={t('How can an airplane fly?')} value={question} onChange={e => setQuestion(e.target.value)} />
        </div>
        {people.length > 0 && <div className="field">
          <label id={`${formId}-who`}>{t('Who is it for?')}</label>
          <div className="games-players" role="group" aria-labelledby={`${formId}-who`}>
            {people.map(m => (
              <button key={m.id} type="button" className="games-player" aria-pressed={who === m.id} onClick={() => { const a = ageOn(m.birthday, today); setWho(who === m.id ? null : m.id); if (a !== null && who !== m.id) setAge(a) }}>
                <Face m={m} className="member-avatar" /><span>{m.name}</span>
              </button>
            ))}
          </div>
        </div>}
        <Choose label={t('Made for the age')} sheet value={age} onChange={a => { setAge(a); setWho(null) }}
          options={AGES.map(a => ({ value: a, label: a >= 18 ? t('Grown-up') : tn(a, '{n} year old', '{n} years old') }))} />
        <p className="field-hint">{t('It takes a few minutes. It shows up here when it’s done.')}</p>
        {error && <p className="field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  )
}
