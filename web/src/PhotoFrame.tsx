// Picture frame: a wall screen nobody has touched for a while (Settings → This display → Picture
// frame, wallScreen.ts photoFrameDue) shows the family's pictures full screen, bright, with the time
// in a corner, until a tap or key. Or, with Show set to Clock, a dim clock with the next buses,
// trains and the weather (IdleClock.tsx). The same pictures as the Board's picture card (saverSources.ts
// boardSources). At night the Night screen (App.tsx QuietOverlay) takes over instead.
import { useEffect, useRef, useState } from 'react'
import { api } from './api.ts'
import type { Settings } from './types.ts'
import { useDeviceAppearance, type DeviceAppearance } from './useTheme.ts'
import { photoFrameDue } from './wallScreen.ts'
import { boardSources, nightFieldsFor } from './saverSources.ts'
import { fitPicture, useSlideshowPictures } from './Screensaver.tsx'
import { onMinute } from './minuteTick.ts'
import { clockTimeZone } from './timezone.ts'
import { formatTime } from './timeFormat.ts'
import { intlLocale, t } from './i18n.ts'
import { useBackClose } from './backStack.ts'
import { announce } from './a11y.tsx'
import IdleClock from './IdleClock.tsx'
import { cameBackQuietly } from './appUpdate.ts'
import { isOpen, onOpenChange, opened, useOpenOnScreen } from './screenState.ts'

/** Settings' "Show it now": the frame shows on this device until a tap or key, wall screen or not. */
export const FRAME_PREVIEW_EVENT = 'kinwall:photo-frame-preview'
/** The voice assistant heard its wake word: the frame steps aside so its panel shows, like a tap. */
export const FRAME_WAKE_EVENT = 'kinwall:photo-frame-wake'
/** Minutes untouched before the frame shows, as offered in Settings. */
export const FRAME_AFTER = [2, 5, 10, 15, 30] as const
/** Seconds each picture stays: a photo frame changes faster than the Night screen. */
// The wall reloaded itself into a new build while resting: no touch happened, so the frame comes straight back.
const QUIET_START = cameBackQuietly()
const FRAME_EVERY_S = 30

/** A tap fades the frame out over this long, and it keeps catching taps until it's gone, so a second
 * quick tap can't tick a chore or open an event underneath. The wake word skips it (FRAME_WAKE_EVENT). */
export const FRAME_FADE_MS = 700

export default function PhotoFrame({ settings, wall }: { settings: Settings; wall: boolean }) {
  const device = useDeviceAppearance()
  const [now, setNow] = useState(() => new Date())
  const lastActive = useRef(QUIET_START ? 0 : Date.now()) // loading the page counts as a touch, unless it reloaded itself
  const [manual, setManual] = useState(false)
  const showing = useRef(false)
  const [leaving, setLeaving] = useState(false)
  const fade = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    const touch = (e: Event) => {
      // While the frame shows, a pointer wakes it on the frame's own click (below), so the tap never
      // lands on what's underneath (a chore, an event).
      if (showing.current && e.type === 'pointerdown') return
      clearTimeout(fade.current); setLeaving(false)
      setManual(false)
      lastActive.current = Date.now(); setNow(new Date())
    }
    const events = ['pointerdown', 'keydown']
    events.forEach(ev => window.addEventListener(ev, touch))
    // A conversation with the voice assistant counts as a touch while it lasts, so the frame waits its
    // full time after the talk ends, not from when it began.
    let talked = isOpen('talk')
    const stopTalk = onOpenChange(() => { const now = isOpen('talk'); if (now || talked) lastActive.current = Date.now(); talked = now })
    const stopTick = onMinute(() => { if (isOpen('talk')) lastActive.current = Date.now(); setNow(new Date()) })
    const onPreview = () => { setManual(true); announce(t('Picture frame on. Tap or press any key to end.')) }
    window.addEventListener(FRAME_PREVIEW_EVENT, onPreview)
    window.addEventListener(FRAME_WAKE_EVENT, touch)
    return () => { clearTimeout(fade.current); stopTick(); stopTalk(); events.forEach(ev => window.removeEventListener(ev, touch)); window.removeEventListener(FRAME_PREVIEW_EVENT, onPreview); window.removeEventListener(FRAME_WAKE_EVENT, touch) }
  }, [])
  // Something left open in a sheet (a half-filled form) waits for Back to Home when idle to close it;
  // a conversation with the voice assistant keeps the frame away until its panel closes.
  const open = useOpenOnScreen()
  const due = photoFrameDue({ ...settings, wall, frameAfter: device.frameAfter, now, lastActive: lastActive.current, talking: open.talk }) && !open.sheet
  const on = manual || due
  useEffect(() => (on ? opened('rest') : undefined), [on]) // what the board fetches now and then waits behind the frame
  const frame = useRef<HTMLDivElement>(null)
  useEffect(() => { showing.current = on; if (on) frame.current?.focus({ preventScroll: true }) }, [on])
  const wakeNow = () => { clearTimeout(fade.current); setLeaving(false); setManual(false); lastActive.current = Date.now(); setNow(new Date()) }
  // A tap: fade out first, still catching taps, then step aside.
  const wake = () => { if (leaving) return; setLeaving(true); fade.current = setTimeout(wakeNow, FRAME_FADE_MS) }
  useBackClose(wakeNow, on) // the app's Back button
  if (!on) return null
  return (
    <div ref={frame} className={`quiet-overlay photo-frame${device.frameLook === 'clock' ? ' photo-frame-clock-look' : ''}${leaving ? ' photo-frame-leaving' : ''}`} role="button" tabIndex={0} aria-label={t('Wake display')} onClick={wake}
      onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); wake() } }}>
      {device.frameLook === 'clock'
        ? <IdleClock now={now} tz={clockTimeZone(settings.timezone, device)} />
        : <FramePictures settings={settings} device={device} now={now} />}
    </div>
  )
}

/** Mounted only while the frame shows, so nothing is fetched otherwise. */
function FramePictures({ settings, device, now }: { settings: Settings; device: DeviceAppearance; now: Date }) {
  const [hasPhotos, setHasPhotos] = useState<boolean | null>(null)
  const picks = nightFieldsFor(device, settings.nightLook).saverSources ?? [] // the Board card's pictures: this screen's Night picks, else the family's own
  useEffect(() => { api.getPhotoQuota().then(q => setHasPhotos(q.count - (q.memoryPhotos ?? 0) > 0)).catch(() => setHasPhotos(false)) }, [])
  const family = { photos: settings.features.photos, paint: settings.features.paint, googlePhotos: settings.googlePhotos, photoFolder: settings.photoFolder }
  const sources = hasPhotos === null && !picks.length ? [] : boardSources(picks, family, !!hasPhotos)
  return sources.length ? <Pictures sources={sources} settings={settings} device={device} now={now} /> : <Clock settings={settings} device={device} now={now} />
}

function Pictures({ sources, settings, device, now }: { sources: ReturnType<typeof boardSources>; settings: Settings; device: DeviceAppearance; now: Date }) {
  const { pics, failed } = useSlideshowPictures(sources, FRAME_EVERY_S)
  const current = pics[pics.length - 1]
  if (failed || !current) return <Clock settings={settings} device={device} now={now} />
  return (
    <>
      {/* The whole picture over a blurred copy of itself, as on the Board's picture card. */}
      {pics.map(p => (
        <div key={p.key} className="photo-frame-pic">
          <img className="board-photo-fill" src={p.src} alt="" aria-hidden="true" />
          <img className="board-photo-img" src={p.src} alt="" onLoad={e => fitPicture(e.currentTarget)} />
        </div>
      ))}
      <div className="photo-frame-corner">
        <Clock settings={settings} device={device} now={now} small />
        {current.caption && <div key={current.key} className="photo-frame-caption">{current.caption}</div>}
      </div>
    </>
  )
}

function Clock({ settings, device, now, small = false }: { settings: Settings; device: DeviceAppearance; now: Date; small?: boolean }) {
  const tz = clockTimeZone(settings.timezone, device)
  const date = new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', month: 'long', day: 'numeric', timeZone: tz }).format(now)
  return (
    <div className={small ? 'photo-frame-clock' : 'quiet-clock'}>
      <div className={small ? 'photo-frame-time' : 'quiet-time'}>{formatTime(now, tz)}</div>
      <div className={small ? 'photo-frame-date' : 'quiet-date'}>{date}</div>
    </div>
  )
}
