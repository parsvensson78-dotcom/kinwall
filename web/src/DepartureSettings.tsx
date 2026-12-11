// Settings → General → Departures (parent devices): the family's bus and train stops, and which
// lines and directions to show from each. The server looks stops up in SL's own list and asks SL
// what leaves there (server/src/routes/departures.ts); this device never talks to SL itself.
import { useEffect, useState } from 'react'
import Sheet from './Sheet.tsx'
import { CheckRow, announce } from './a11y.tsx'
import { Choose } from './PickField.tsx'
import { api, ApiError } from './api.ts'
import { useApp } from './AppContext.tsx'
import { useDialog } from './dialog.tsx'
import { t, tn } from './i18n.ts'
import { MAX_STOPS, WALK_MINUTES, modeEmoji, modeName, sameFilter, stopEmoji, type DepartureChoice, type DepartureStop, type StopMatch } from './departures.ts'

export default function DepartureRows() {
  const { parentDevice, toast } = useApp()
  const dialog = useDialog()
  const [stops, setStops] = useState<DepartureStop[] | null>(null)
  const [editing, setEditing] = useState<{ index: number; stop: DepartureStop | null } | null>(null)
  useEffect(() => { if (parentDevice) api.getDepartureStops().then(setStops, () => setStops([])) }, [parentDevice])
  if (!parentDevice || !stops) return null

  const save = async (next: DepartureStop[]) => {
    try { setStops(await api.saveDepartureStops(next)); return true } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save settings'), true); return false }
  }
  const remove = async (i: number) => {
    if (!await dialog.confirm({ title: t('Remove “{name}”?', { name: stops[i].name }), body: t('Its departures disappear from every screen.'), confirmLabel: t('Remove'), danger: true })) return
    if (await save(stops.filter((_, j) => j !== i))) announce(t('Removed: {name}', { name: stops[i].name }))
  }

  return (
    <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
      <p className="settings-row-sub">{t('The next bus and train from your stops, live, on the Family screen and the Board. Stops in Stockholm county (SL).')}</p>
      {stops.length > 0 && <ul className="dep-settings-list">
        {stops.map((s, i) => (
          <li key={`${s.siteId}:${i}`} className="dep-settings-stop">
            <span className="dep-emoji" aria-hidden="true">{stopEmoji(s)}</span>
            <span className="dep-settings-name">{s.name}</span>
            {!!s.walk && <span className="chip chip-static" style={{ flex: "none" }}><span aria-hidden="true">🚶</span> {tn(s.walk, '{n} minute', '{n} minutes')}</span>}
            <button type="button" className="btn btn-secondary" onClick={() => setEditing({ index: i, stop: s })}>{t('Change')}</button>
            <button type="button" className="link-btn link-danger" onClick={() => remove(i)}>{t('Remove')}</button>
          </li>
        ))}
      </ul>}
      {stops.length < MAX_STOPS && (
        <button type="button" className="btn btn-secondary" style={{ flex: 'none', alignSelf: 'flex-start' }} onClick={() => setEditing({ index: stops.length, stop: null })}>
          <span aria-hidden="true">🚏</span> {t('Add a stop')}
        </button>
      )}
      {editing && <StopSheet stop={editing.stop} onClose={() => setEditing(null)} onSave={async stop => {
        const next = [...stops]
        next[editing.index] = stop
        if (await save(next)) { setEditing(null); announce(t('Saved: {name}', { name: stop.name })) }
      }} />}
    </div>
  )
}

/** Find a stop, then pick what to show from it and what to call it. */
function StopSheet({ stop, onClose, onSave }: { stop: DepartureStop | null; onClose: () => void; onSave: (s: DepartureStop) => Promise<void> }) {
  const { toast } = useApp()
  const [site, setSite] = useState<{ siteId: number; name: string } | null>(stop && { siteId: stop.siteId, name: stop.name })
  const [name, setName] = useState(stop?.name ?? '')
  const [filters, setFilters] = useState(stop?.filters ?? [])
  const [walk, setWalk] = useState(stop?.walk ?? 0)
  const [choices, setChoices] = useState<DepartureChoice[] | null>(null)
  const [q, setQ] = useState('')
  const [results, setResults] = useState<StopMatch[] | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!site) return
    api.getDepartureChoices(site.siteId).then(setChoices, () => setChoices([]))
  }, [site])

  const search = async () => {
    if (q.trim().length < 2) return
    setBusy(true)
    try {
      const r = await api.searchDepartureStops(q.trim())
      setResults(r)
      announce(r.length ? tn(r.length, '{n} stop found', '{n} stops found') : t('No stops found'))
    } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not search for stops'), true) } finally { setBusy(false) }
  }
  const pick = (m: StopMatch) => { setChoices(null); setSite(m); setName(m.also ?? m.name); setFilters([]); setResults(null) }
  const toggle = (c: DepartureChoice) => setFilters(f => f.some(x => sameFilter(x, c)) ? f.filter(x => !sameFilter(x, c)) : [...f, { mode: c.mode, line: c.line, dir: c.dir }])
  // Picked before but nothing like it leaves right now (night, weekend): still listed, so it can be unpicked.
  const missing = filters.filter(f => !choices?.some(c => sameFilter(c, f)))

  const submit = async () => {
    if (!site || !name.trim()) return
    setBusy(true)
    try { await onSave({ siteId: site.siteId, name: name.trim(), filters, walk }) } finally { setBusy(false) }
  }

  return (
    <Sheet title={stop ? t('Change stop') : t('Add a stop')} onClose={onClose} dirty="auto"
      actions={site && <button type="button" className="btn btn-primary" disabled={busy || !name.trim()} onClick={submit}>{t('Save')}</button>}>
      {!site ? (
        <div className="weather-search">
          <div className="weather-search-row">
            <input type="search" className="field" aria-label={t('Stop name')} placeholder={t('Stop or station name')} value={q} autoFocus
              onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === 'Enter' && search()} />
            <button type="button" className="btn btn-primary" onClick={search} disabled={busy || q.trim().length < 2}>{busy ? t('Searching…') : t('Search')}</button>
          </div>
          {results && (results.length === 0
            ? <p className="settings-row-sub">{t('No stops match. Try another spelling, or the name on the bus stop sign.')}</p>
            : <ul className="weather-results">{results.map(r => <li key={r.siteId}>
              <button type="button" className="btn btn-secondary btn-block" onClick={() => pick(r)}>{r.also && r.also !== r.name ? `${r.name} (${r.also})` : r.name}</button>
            </li>)}</ul>)}
        </div>
      ) : <>
        <label className="dep-settings-field">
          <span className="settings-row-label">{t('Name on the screen')}</span>
          <input className="field" value={name} maxLength={80} onChange={e => setName(e.target.value)} />
        </label>
        <Choose label={t('Time to get there')} value={walk} onChange={setWalk}
          hint={t("Departures sooner than this aren't shown: nobody makes them.")}
          options={WALK_MINUTES.map(n => ({ value: n, label: n === 0 ? t('Show all') : tn(n, '{n} minute', '{n} minutes'), emoji: n === 0 ? '🚏' : '🚶' }))} />
        {!stop && <button type="button" className="link-btn" style={{ alignSelf: 'flex-start' }} onClick={() => { setSite(null); setChoices(null) }}>{t('Pick another stop')}</button>}
        <div className="settings-row-label">{t('What to show')}</div>
        <p className="settings-row-sub">{filters.length ? tn(filters.length, '{n} picked.', '{n} picked.') : t('Nothing picked: everything that leaves here shows.')}</p>
        {choices === null ? <p className="settings-row-sub">{t('Checking what leaves here…')}</p>
          : choices.length === 0 && missing.length === 0 ? <p className="settings-row-sub">{t('Nothing leaves here in the next two hours, so there is nothing to pick right now. Everything will show.')}</p>
          : <div className="dep-choices">
            {choices.map(c => (
              <CheckRow key={`${c.mode}:${c.line}:${c.dir}`} checked={filters.some(x => sameFilter(x, c))} onChange={() => toggle(c)}
                label={`${modeEmoji(c.mode)} ${c.line ? `${modeName(c.mode)} ${c.line}` : modeName(c.mode)} ${t('to {place}', { place: c.towards.slice(0, 3).join(', ') })}`} />
            ))}
            {missing.map(f => (
              <CheckRow key={`${f.mode}:${f.line}:${f.dir}`} checked onChange={() => setFilters(fs => fs.filter(x => !sameFilter(x, f)))}
                label={`${modeEmoji(f.mode)} ${f.line ? `${modeName(f.mode)} ${f.line}` : modeName(f.mode)} ${t('(nothing leaves right now)')}`} />
            ))}
          </div>}
      </>}
    </Sheet>
  )
}
