// The fireplace button on a wall screen: one tap puts the crackling fireplace on the TV (what
// "Hej Konrad, tänd brasan på tv:n" does), the next tap puts it out. It goes through the cast helper
// on the screen's own computer (homeSonos.ts castOnTv), so it shows only on a wall screen that has
// one; phones never try to reach the home network.
import { useCallback, useEffect, useRef, useState } from 'react'
import Sheet from './Sheet.tsx'
import { useCloseWhenIdle } from './useCloseWhenIdle.ts'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import { t } from './i18n.ts'
import { castOnTv, castTvs } from './homeSonos.ts'
import { DEFAULT_FIREPLACE, FIREPLACE_EVENT, fireplaceTv, pickFireplaceTv, readFireplace, type FireplaceState } from './fireplace.ts'

/** How often a wall screen looks for TVs again (one switched on, the helper restarted). */
const LOOK_MS = 10 * 60 * 1000

export function FireplaceChip({ className = '' }: { className?: string }) {
  const { wall, toast } = useApp()
  const [tvs, setTvs] = useState<string[] | null>(null)
  const [state, setState] = useState<FireplaceState>(readFireplace)
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState<null | 'pick' | 'light'>(null)
  const url = useRef(DEFAULT_FIREPLACE)
  useCloseWhenIdle(() => setPicking(null), picking !== null)

  useEffect(() => {
    if (!wall) return
    let alive = true
    const look = () => { void castTvs().then(list => { if (alive) setTvs(list) }) }
    look()
    api.getAssistant().then(s => { if (s.fireplace) url.current = s.fireplace }).catch(() => { /* the default video */ })
    const id = setInterval(look, LOOK_MS)
    const changed = () => setState(readFireplace())
    window.addEventListener(FIREPLACE_EVENT, changed)
    return () => { alive = false; clearInterval(id); window.removeEventListener(FIREPLACE_EVENT, changed) }
  }, [wall])

  const run = useCallback(async (tv: string, light: boolean) => {
    setBusy(true)
    const failed = await castOnTv(tv, light ? url.current : '')
    setBusy(false)
    if (failed) toast(t("The TV {tv} didn't answer. Is it switched on?", { tv }), true)
    else toast(light ? t('The fireplace is on: {tv}', { tv }) : t('The fireplace is out: {tv}', { tv }))
    setState(readFireplace())
  }, [toast])

  if (!wall || !tvs || tvs.length === 0) return null
  const tv = fireplaceTv(tvs, state.tv)
  const on = state.on && !!tv
  const tap = () => {
    if (busy) return
    if (!tv) { setPicking('light'); return }
    void run(tv, !on)
  }
  return (
    <>
      <div className={`sonos-chip fire-chip${on ? ' on' : ''} ${className}`} role="group" aria-label={t('Fireplace')}>
        <button type="button" className="sonos-chip-open" onClick={() => setPicking('pick')} aria-haspopup="dialog">
          <span className="sonos-chip-icon" aria-hidden="true">{on ? '🔥' : '🪵'}</span>
          <span className="sonos-chip-text">
            <span className="sonos-chip-title">{t('Fireplace')}</span>
            <span className="sonos-chip-room">{busy ? t('Just a moment…') : on ? t('Burning on {tv}', { tv: tv! }) : tv ? t('Tap the flame to light it') : t('Tap to choose a TV')}</span>
          </span>
        </button>
        <button type="button" className="sonos-play fire-play" onClick={tap} disabled={busy} aria-pressed={on}
          aria-label={on ? t('Put out the fireplace') : t('Light the fireplace')}>
          <span aria-hidden="true">{on ? '⏹' : '🔥'}</span>
        </button>
      </div>
      {picking && <Sheet title={t('Which TV gets the fireplace?')} onClose={() => setPicking(null)}>
        <div className="sheet-links">
          {tvs.map(name => (
            <button key={name} type="button" className="sheet-link" aria-pressed={name === tv} onClick={() => {
              const light = picking === 'light'
              setPicking(null)
              pickFireplaceTv(name)
              if (light) void run(name, true)
            }}>
              <span aria-hidden="true">📺</span>
              <span>{name}{name === tv && <small>{t('Chosen')}</small>}</span>
            </button>
          ))}
        </div>
        {/* Always there: the fireplace may burn without this screen knowing (lit by phone, or before a reload). */}
        {picking === 'pick' && tv && <button type="button" className="btn fire-out" disabled={busy} onClick={() => { setPicking(null); void run(tv, false) }}>
          <span aria-hidden="true">⏹</span> {t('Put out the fireplace on {tv}', { tv })}
        </button>}
      </Sheet>}
    </>
  )
}
