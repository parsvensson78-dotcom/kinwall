// Philips Hue on the family's screens (server/src/routes/hue.ts): a small "lights" card for the
// wall's day column and the Board's clock that says how many rooms have the lights on, and a sheet
// with every room (on/off, dimmer, brighter) and its Hue scenes. Shows nothing until a grown-up has
// connected Hue in Settings → Calendars.
import { useCallback, useEffect, useRef, useState } from 'react'
import Sheet from './Sheet.tsx'
import { useCloseWhenIdle } from './useCloseWhenIdle.ts'
import { announce } from './a11y.tsx'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import { t, tn } from './i18n.ts'
import { resting, whenAwake } from './screenState.ts'
import { BRIGHTNESS_STEP, POLL_MS, afterSet, roomsOn, scenesFor, stepBrightness, type HueGroup, type HueScene, type HueStatus } from './hue.ts'

// The last answer, so going back to Home draws this card with the rest (it's checked again at once).
let shown: { status: HueStatus; at: number } | null = null

/** Hue's state, checked every 30 seconds while the page is in sight. */
function useHue() {
  const [status, setStatus] = useState<HueStatus | null>(() => (shown && Date.now() - shown.at < 10 * 60_000 ? shown.status : null))
  const alive = useRef(true)
  const loaded = useRef(false) // the first check always runs, so the board is ready when the screensaver goes
  const refresh = useCallback(() => {
    if (document.hidden || (resting() && loaded.current)) return // under a screensaver: caught up when it goes
    api.getHue().then(s => { shown = { status: s, at: Date.now() }; if (alive.current) { loaded.current = true; setStatus(s) } }).catch(() => { /* offline: keep what's shown */ })
  }, [])
  useEffect(() => {
    alive.current = true
    refresh()
    const id = setInterval(refresh, POLL_MS)
    document.addEventListener('visibilitychange', refresh)
    const stopWaiting = whenAwake(refresh)
    return () => { alive.current = false; clearInterval(id); stopWaiting(); document.removeEventListener('visibilitychange', refresh) }
  }, [refresh])
  return { status, setStatus, refresh }
}

type Controls = ReturnType<typeof useControls>
/** Taps on a room: shown at once, sent to Hue, checked again a moment later. */
function useControls(setStatus: (f: (s: HueStatus | null) => HueStatus | null) => void, refresh: () => void) {
  const { toast } = useApp()
  const later = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(later.current), [])
  const settle = () => { clearTimeout(later.current); later.current = setTimeout(refresh, 1500) }
  const fail = () => { toast(t("Hue didn't answer. Try again in a moment."), true); refresh() }
  const set = (group: HueGroup, change: { on?: boolean; brightness?: number }) => {
    setStatus(s => s && { ...s, groups: afterSet(s.groups, group.id, change) })
    api.setHueGroup(group.id, change).then(settle, fail)
  }
  return {
    toggle: (group: HueGroup) => {
      announce(group.on ? t('Lights off in {room}', { room: roomName(group) }) : t('Lights on in {room}', { room: roomName(group) }))
      set(group, { on: !group.on })
    },
    all: (group: HueGroup, on: boolean) => set(group, { on }),
    step: (group: HueGroup, delta: number) => {
      const next = stepBrightness(group, delta)
      if (next === null) { set(group, { on: false }); announce(t('Lights off in {room}', { room: roomName(group) })); return }
      announce(t('Brightness {n}%', { n: next }))
      set(group, { brightness: next })
    },
    scene: (scene: HueScene) => {
      setStatus(s => s && {
        ...s,
        scenes: s.scenes.map(x => (x.groupId === scene.groupId ? { ...x, active: x.id === scene.id } : x)),
        groups: scene.groupId ? afterSet(s.groups, scene.groupId, { on: true }) : s.groups,
      })
      toast(t('Scene: {name}', { name: scene.name }))
      api.recallHueScene(scene.id).then(settle, fail)
    },
  }
}

const roomName = (g: HueGroup) => (g.kind === 'home' ? t('All lights') : g.name)

/** The lights card for a header: how many rooms are lit; tap for every room. */
export function HueChip({ className = '' }: { className?: string }) {
  const { status, setStatus, refresh } = useHue()
  const controls = useControls(setStatus, refresh)
  const [open, setOpen] = useState(false)
  if (!status || status.state !== 'ready' || status.groups.length === 0) return null
  const lit = roomsOn(status.groups)
  return (
    <>
      <div className={`sonos-chip hue-chip ${className}`}>
        <button type="button" className="sonos-chip-open" onClick={() => setOpen(true)} aria-haspopup="dialog">
          <span className="sonos-chip-icon" aria-hidden="true">{lit.length ? '💡' : '🌑'}</span>
          <span className="sonos-chip-text">
            <span className="sonos-chip-title">{t('Lights')}</span>
            <span className="sonos-chip-room">
              {lit.length === 0 ? t('Everything is off') : lit.length <= 2 ? t('On in {rooms}', { rooms: lit.map(g => g.name).join(', ') }) : tn(lit.length, 'On in {n} room', 'On in {n} rooms')}
            </span>
          </span>
        </button>
      </div>
      {open && <HueSheet status={status} controls={controls} onClose={() => setOpen(false)} />}
    </>
  )
}

function HueSheet({ status, controls, onClose }: { status: HueStatus; controls: Controls; onClose: () => void }) {
  const home = status.groups.find(g => g.kind === 'home')
  const rooms = status.groups.filter(g => g.kind !== 'home')
  useCloseWhenIdle(onClose)
  return (
    <Sheet title={t('Lights')} onClose={onClose} className="hue-sheet">
      {status.unreachable && <p className="settings-row-sub" role="status">⚠️ {t("Hue didn't answer just now. Trying again…")}</p>}
      {home && <div className="hue-all" role="group" aria-label={t('All lights')}>
        <button type="button" className="btn" style={{ flex: 'none' }} onClick={() => controls.all(home, true)}><span aria-hidden="true">💡</span> {t('Turn all on')}</button>
        <button type="button" className="btn" style={{ flex: 'none' }} onClick={() => controls.all(home, false)}><span aria-hidden="true">🌑</span> {t('Turn all off')}</button>
      </div>}
      <div className="sonos-rooms">
        {rooms.map(g => <RoomCard key={g.id} group={g} scenes={scenesFor(status.scenes, g.id)} controls={controls} />)}
      </div>
    </Sheet>
  )
}

function RoomCard({ group, scenes, controls }: { group: HueGroup; scenes: HueScene[]; controls: Controls }) {
  const level = group.on ? group.brightness ?? 100 : 0
  return (
    <section className={`sonos-room hue-room${group.on ? ' playing' : ''}`} aria-label={group.name}>
      <div className="sonos-room-head">
        <button type="button" className="hue-toggle" aria-pressed={group.on} onClick={() => controls.toggle(group)}
          aria-label={group.on ? t('Turn off the lights in {room}', { room: group.name }) : t('Turn on the lights in {room}', { room: group.name })}>
          <span aria-hidden="true">{group.on ? '💡' : '🌑'}</span>
        </button>
        <div className="sonos-room-text">
          <h3 className="sonos-room-name">{group.name}</h3>
          <div className="sonos-room-status">{group.on ? t('On, {n}%', { n: level }) : t('Off')}</div>
        </div>
      </div>
      <div className="sonos-volume" role="group" aria-label={t('Brightness in {room}', { room: group.name })}>
        <button type="button" className="sonos-btn" onClick={() => controls.step(group, -BRIGHTNESS_STEP)} disabled={!group.on} aria-label={t('Dimmer')}><span aria-hidden="true">−</span></button>
        <div className="sonos-vol-value">
          <span className="sonos-vol-num">{group.on ? level : '–'}</span>
          <span className="sonos-vol-bar" aria-hidden="true"><span style={{ width: `${level}%` }} /></span>
          <span className="sonos-vol-label">{t('Brightness')}</span>
        </div>
        <button type="button" className="sonos-btn" onClick={() => controls.step(group, BRIGHTNESS_STEP)} disabled={group.on && level >= 100} aria-label={t('Brighter')}><span aria-hidden="true">+</span></button>
      </div>
      {scenes.length > 0 && <div className="hue-scenes" role="group" aria-label={t('Scenes in {room}', { room: group.name })}>
        {scenes.map(s => (
          <button key={s.id} type="button" className="hue-scene" aria-pressed={s.active} onClick={() => controls.scene(s)}>{s.name}</button>
        ))}
      </div>}
    </section>
  )
}
