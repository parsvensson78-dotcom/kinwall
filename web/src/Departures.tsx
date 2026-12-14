// The next bus and train from the family's stops, on the Family screen and the Board's clock
// (server/src/routes/departures.ts, live from SL). Shows nothing until a grown-up picks stops in
// Settings → General → Departures. Minutes count down between checks, which come every 30 seconds.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.ts'
import { t, tn } from './i18n.ts'
import { formatTime } from './timeFormat.ts'
import { onMinute } from './minuteTick.ts'
import { resting, whenAwake } from './screenState.ts'
import { MINUTES_UP_TO, POLL_MS, SHOWN, minutesUntil, modeName, showLines, stopEmoji, upcoming, type Departure, type StopDepartures } from './departures.ts'

/** `onTop`: shown on the idle clock, over the board, so it keeps checking while the screen rests; the
 *  board's own strip waits behind it and catches up when it goes (screenState.ts). */
// The last answer, kept for the next screen that shows departures: going back to Home draws them
// with the rest instead of a moment later (the times count down from `now`, so they stay right).
let last: { stops: StopDepartures[]; at: number } | null = null
const KEEP_MS = 10 * 60_000

export function useDepartures(onTop = false) {
  const [stops, setStops] = useState<StopDepartures[] | null>(() => (last && Date.now() - last.at < KEEP_MS ? last.stops : null))
  const [now, setNow] = useState(() => Date.now())
  const alive = useRef(true)
  const loaded = useRef(false) // the first check always runs, so the board is ready when the screensaver goes
  const refresh = useCallback(() => {
    if (document.hidden || (!onTop && resting() && loaded.current)) return
    api.getDepartures().then(s => { last = { stops: s, at: Date.now() }; if (alive.current) { loaded.current = true; setStops(s); setNow(Date.now()) } }).catch(() => { /* offline: keep what's shown */ })
  }, [onTop])
  useEffect(() => {
    alive.current = true
    refresh()
    const id = setInterval(refresh, POLL_MS)
    const stopTick = onMinute(() => setNow(Date.now()))
    document.addEventListener('visibilitychange', refresh)
    const stopWaiting = whenAwake(refresh)
    return () => { alive.current = false; clearInterval(id); stopTick(); stopWaiting(); document.removeEventListener('visibilitychange', refresh) }
  }, [refresh])
  return { stops, now }
}

function When({ d, now }: { d: Departure; now: number }) {
  const mins = minutesUntil(d.at, now)
  const time = formatTime(d.at, 'Europe/Stockholm')
  if (d.cancelled) return <span className="dep-when dep-cancelled"><s>{formatTime(d.scheduled, 'Europe/Stockholm')}</s> {t('Cancelled')}</span>
  const text = mins < 1 ? t('Now') : mins <= MINUTES_UP_TO ? t('{n} min', { n: mins }) : time
  return (
    <span className="dep-when" title={time}>
      {text}
      {d.late >= 2 && <span className="dep-late"> <span aria-hidden="true">+{d.late}</span><span className="sr-only">{tn(d.late, '{n} minute late', '{n} minutes late')}</span></span>}
    </span>
  )
}

function StopRow({ s, now, count }: { s: StopDepartures; now: number; count: number }) {
  const list = upcoming(s.departures, now, count, s.walk ?? 0)
  const lines = showLines(list)
  const note = list.find(d => d.note)?.note
  return (
    <li className="dep-stop">
      <div className="dep-stop-head">
        <span className="dep-emoji" aria-hidden="true">{stopEmoji(s)}</span>
        <span className="dep-stop-name">{s.name}</span>
      </div>
      {s.error ? <p className="dep-none">{t("Couldn't check the departures just now.")}</p>
        : list.length === 0 ? <p className="dep-none">{t('Nothing leaves in the next two hours.')}</p>
        : <ol className="dep-times">
          {list.map(d => (
            <li key={`${d.line}:${d.scheduled}`} className="dep-time"
              aria-label={`${modeName(d.mode)} ${d.line} ${t('to {place}', { place: d.destination })}`}>
              {lines && <span className="dep-line" aria-hidden="true">{d.line}</span>}
              <When d={d} now={now} />
            </li>
          ))}
        </ol>}
      {note && <p className="dep-note" title={note}><span aria-hidden="true">⚠️</span> {note}</p>}
    </li>
  )
}

/** The departures card: each stop with its next departures (three, or `count`). Nothing at all until stops are picked. */
export function DeparturesCard({ className = '', count = SHOWN }: { className?: string; count?: number }) {
  const { stops, now } = useDepartures()
  if (!stops || stops.length === 0) return null
  return (
    <section className={`departures ${className}`} aria-label={t('Departures')}>
      <ul className="dep-stops">
        {stops.map(s => <StopRow key={s.siteId + s.name} s={s} now={now} count={count} />)}
      </ul>
    </section>
  )
}
