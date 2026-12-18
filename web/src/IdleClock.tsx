// The idle clock: what a wall screen shows instead of pictures when "Show" under Picture frame is
// Clock (PhotoFrame.tsx). A dim, thin clock on black with the next buses and trains, the weather, the
// song playing on Sonos and the rooms with Hue lights on beside it, drifting a little every minute
// (idleClock.ts driftFor) so nothing wears into the screen.
import { useEffect, useState, type CSSProperties } from 'react'
import { api } from './api.ts'
import type { Weather } from './types.ts'
import { useDepartures } from './Departures.tsx'
import { modeName, stopEmoji, upcoming, minutesUntil, MINUTES_UP_TO } from './departures.ts'
import { driftFor, leaderboard, leaveIn, lightsOn, nowPlaying } from './idleClock.ts'
import type { SonosStatus } from './sonos.ts'
import type { HueStatus } from './hue.ts'
import { formatTime } from './timeFormat.ts'
import { intlLocale, t, tn } from './i18n.ts'
import { useKidChores } from './useKidChores.ts'

/** The forecast changes slowly: once on show, then every half hour. */
const WEATHER_EVERY_MS = 30 * 60_000

function useWeather() {
  const [w, setW] = useState<Weather | null>(null)
  useEffect(() => {
    let alive = true
    const load = () => api.getWeather().then(x => { if (alive) setW(x) }).catch(() => { /* offline: keep what's shown */ })
    load()
    const id = setInterval(load, WEATHER_EVERY_MS)
    return () => { alive = false; clearInterval(id) }
  }, [])
  return w
}

/** Sonos and Hue on the clock: the board's own cards wait while the screen rests (screenState.ts), so
 * the clock checks for itself, about as often as they do. Nothing shows until each is connected. */
const MUSIC_EVERY_MS = 30_000
const LIGHTS_EVERY_MS = 60_000

function usePoll<T>(load: () => Promise<T>, every: number): T | null {
  const [v, setV] = useState<T | null>(null)
  useEffect(() => {
    let alive = true
    const run = () => { if (!document.hidden) load().then(x => { if (alive) setV(x) }).catch(() => { /* offline: keep what's shown */ }) }
    run()
    const id = setInterval(run, every)
    return () => { alive = false; clearInterval(id) }
  }, [load, every])
  return v
}

/** The time, with a 12-hour clock's AM/PM smaller beside it so the digits keep the room. */
function ClockTime({ text }: { text: string }) {
  const m = /^(.*\d)(\s*\D+)$/.exec(text)
  return m ? <>{m[1]}<span className="idle-clock-ampm">{m[2]}</span></> : <>{text}</>
}

export default function IdleClock({ now, tz }: { now: Date; tz: string | undefined }) {
  const { stops, now: depNow } = useDepartures(true)
  const weather = useWeather()
  const minute = Math.floor(now.getTime() / 60_000)
  const drift = driftFor(minute)
  const date = new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', month: 'long', day: 'numeric', timeZone: tz }).format(now)
  const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now)
  const today = weather?.days.find(d => d.date === todayKey)
  const { kids, points } = useKidChores(true)
  const home = kids.filter(k => !k.awayUntil)
  const sonos = usePoll<SonosStatus>(api.getSonos, MUSIC_EVERY_MS)
  const hue = usePoll<HueStatus>(api.getHue, LIGHTS_EVERY_MS)
  const music = sonos?.state === 'ready' ? nowPlaying(sonos.rooms) : []
  const lights = hue?.state === 'ready' ? lightsOn(hue.groups) : null
  const side = (stops?.length ?? 0) > 0 || !!weather?.now || music.length > 0 || lights !== null
  return (
    <div className={`idle-clock${side ? '' : ' idle-clock-alone'}`} style={{ '--dx': `${drift.x}vmin`, '--dy': `${drift.y}vmin` } as CSSProperties}>
      <div className="idle-clock-main">
        <div className="idle-clock-time"><ClockTime text={formatTime(now, tz)} /></div>
        <div className="idle-clock-date">{date}</div>
        {/* With points on: every kid by their points in all, with today's points and chores for those at
            home. Without: each kid at home and how many chores are done. */}
        {points && kids.length > 0 && <ol className="idle-clock-board" aria-label={t('Leaderboard')}>
          {leaderboard(kids.map(k => ({ ...k, balance: k.member.balance }))).map(({ kid: { member: m, done, total, awayUntil }, place }) => (
            <li key={m.id} className={`idle-clock-board-row${awayUntil ? ' idle-clock-away' : ''}`}>
              <span className="idle-clock-place">{place}</span>
              <span className="idle-clock-who"><span aria-hidden="true">{m.avatar}</span> {m.name}</span>
              <span className="idle-clock-total"><span aria-hidden="true">⭐ {m.balance}</span><span className="sr-only">{tn(m.balance, '{n} point in all', '{n} points in all')}</span></span>
              <span className="idle-clock-today">{awayUntil ? t('Away')
                : <>{m.pointsToday > 0 && <>{tn(m.pointsToday, '+{n} point', '+{n} points')}{total > 0 && ' · '}</>}{total > 0 && t('{done} of {total} done', { done, total })}</>}</span>
            </li>
          ))}
        </ol>}
        {!points && home.length > 0 && <ul className="idle-clock-kids" aria-label={t('Chores')}>
          {home.map(({ member: m, done, total }) => (
            <li key={m.id} className="idle-clock-kid">
              <span aria-hidden="true">{m.avatar}</span> {m.name}
              {total > 0 && <span className="idle-clock-kid-done"> · {t('{done} of {total} done', { done, total })}</span>}
            </li>
          ))}
        </ul>}
      </div>
      {side && <div className="idle-clock-side">
        {stops?.map(s => {
          const list = upcoming(s.departures, depNow, 3, s.walk ?? 0)
          const first = list[0]
          const go = first && !first.cancelled ? leaveIn(first.at, depNow, s.walk ?? 0) : null
          const label = first ? `${modeName(first.mode)} ${first.line} ${t('to {place}', { place: first.destination })}` : s.name
          return (
            <section key={s.siteId + s.name} className="idle-clock-block" aria-label={label}>
              <div className="idle-clock-head"><span aria-hidden="true">{stopEmoji(s)}</span> {s.name}</div>
              {s.error || !first
                ? <div className="idle-clock-none">{s.error ? t("Couldn't check the departures just now.") : t('Nothing leaves in the next two hours.')}</div>
                : <>
                  <div className="idle-clock-value idle-clock-times">
                    {list.map((d, i) => {
                      const mins = minutesUntil(d.at, depNow)
                      const text = d.cancelled ? t('Cancelled') : mins < 1 ? t('Now') : mins <= MINUTES_UP_TO ? (i === 0 ? t('{n} min', { n: mins }) : String(mins)) : formatTime(d.at, 'Europe/Stockholm')
                      return <span key={d.scheduled} className={i === 0 ? 'idle-clock-next' : 'idle-clock-later'}>{i > 0 && <span aria-hidden="true"> · </span>}{text}</span>
                    })}
                  </div>
                  {go !== null && <div className="idle-clock-leave">{go === 0 ? t('Leave now') : t('Leave in {n} min', { n: go })}</div>}
                </>}
            </section>
          )
        })}
        {weather?.now && <section className="idle-clock-block" aria-label={t('Weather in {place}', { place: weather.location })}>
          <div className="idle-clock-head"><span aria-hidden="true">{weather.now.emoji}</span> {t('Weather')}</div>
          <div className="idle-clock-value"><span className="idle-clock-next">{weather.now.temp}°</span> <span className="idle-clock-later">{weather.now.text}{today && ` · ${today.high}° / ${today.low}°`}</span></div>
          {today?.rainChance != null && today.rainChance >= 30 && <div className="idle-clock-leave">{t('{n}% rain', { n: today.rainChance })}</div>}
        </section>}
        {music.map(m => (
          <section key={m.room} className="idle-clock-block" aria-label={t('Playing in {room}', { room: m.room })}>
            <div className="idle-clock-head"><span aria-hidden="true">🎵</span> {m.room}</div>
            <div className="idle-clock-value idle-clock-line"><span className="idle-clock-next">{m.title ?? t('Music')}</span></div>
            {m.artist && <div className="idle-clock-leave idle-clock-line idle-clock-artist">{m.artist}</div>}
          </section>
        ))}
        {lights && <section className="idle-clock-block" aria-label={t('Lights')}>
          <div className="idle-clock-head"><span aria-hidden="true">💡</span> {t('Lights')}</div>
          {lights.length === 0
            ? <div className="idle-clock-none">{t('All lights are off')}</div>
            : <div className="idle-clock-value idle-clock-line idle-clock-rooms">
              {lights.map((l, i) => (
                <span key={l.name} className="idle-clock-next">{i > 0 && <span aria-hidden="true" className="idle-clock-later"> · </span>}{l.name}</span>
              ))}
            </div>}
        </section>}
      </div>}
    </div>
  )
}
