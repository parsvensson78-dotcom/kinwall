// The family wall: Home on a screen set to the Family screen layout (familyWall.ts FAMILY_WALL).
// A big clock and today's date on top, a narrow day column on the left (today's events, what's
// coming tomorrow and who comes home or leaves, tonight's dinner), a card per kid beside it with
// their chores to tick (KidsChores.tsx KidColumn), and under the kids a band for each category of
// chores they share (GroupCard.tsx, "🐕 Biscuit"). With no kid home, the grown-ups' week instead.
import { useState, type ReactNode } from 'react'
import { KidColumn, KidsBack } from './KidsChores.tsx'
import { GroupCard } from './GroupCard.tsx'
import { noKidHome } from './kidsBoard.ts'
import { barColors, comingAndGoing, greetingFor, isoWeek, weekDays } from './familyWall.ts'
import { useKidChores } from './useKidChores.ts'
import { formatTime } from './timeFormat.ts'
import { formatDate, intlLocale, t, tm, tn } from './i18n.ts'
import { zonedParts } from './date.ts'
import { addDays } from './upkeep-rules.ts'
import { SlidersIcon } from './icons.tsx'
import { SonosChip } from './Sonos.tsx'
import { DeparturesCard } from './Departures.tsx'
import { HueChip } from './Hue.tsx'
import { FireplaceChip } from './Fireplace.tsx'
import WeatherSheet from './WeatherSheet.tsx'
import type { Board as BoardData, EventInstance, Member, SnapshotEvent } from './types.ts'

const dayDate = (d: string) => new Date(`${d}T00:00`)

export default function FamilyWall({ data, events, now, tz, clockTz, members, onTap, onLayout, todayRows, eventRows }: {
  data: BoardData
  events: SnapshotEvent[] // each once, filtered as on Calendar
  now: Date
  tz: string
  clockTz: string | undefined // the clock's zone (timezone.ts clockTimeZone)
  members: Member[]
  onTap: (e: EventInstance) => void
  onLayout?: () => void // Layout and filter, to change this screen's layout
  todayRows: ReactNode // today's birthdays and events, as on the Board's Today card
  eventRows: (list: SnapshotEvent[]) => ReactNode // tomorrow's events, the same way
}) {
  const { today, kids, wallKids, groups, away, tap, reassign, points } = useKidChores()
  const p = zonedParts(now.toISOString(), tz)
  const w = data.weather, wToday = w?.days.find(d => d.date === data.today)
  const tomorrow = addDays(data.today, 1)
  const { coming, going } = comingAndGoing(kids.map(k => k.member), away, today)
  const names = (list: { name: string }[]) => new Intl.ListFormat(intlLocale()).format(list.map(m => m.name))
  const dinner = data.meals.find(m => m.date === data.today && m.slot === 'dinner')
  const tomorrowEvents = events.filter(e => e.date === tomorrow)
  const nobody = noKidHome(kids)
  const [forecast, setForecast] = useState(false)

  const head = (
    <>
    <header className="fw-head">
      <div className="fw-time">{formatTime(now, clockTz)}</div>
      <div className="fw-when">
        <h2 className="fw-date">{new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', month: 'long', day: 'numeric', timeZone: clockTz }).format(now)}</h2>
        <div className="fw-week">{t('Week {n}', { n: isoWeek(data.today) })} · {tm(greetingFor(p.hour))}</div>
      </div>
      {/* Tap for the week ahead (WeatherSheet.tsx). */}
      {w?.now && <button type="button" className="fw-weather" onClick={() => setForecast(true)} aria-haspopup="dialog" aria-label={t('Weather in {place}: {temp}°, {text}. Show the week ahead', { place: w.location, temp: w.now.temp, text: w.now.text })}>
        <span className="fw-wx-emoji" aria-hidden="true">{w.now.emoji}</span>
        <span className="fw-wx-temp">{w.now.temp}°</span>
        <span className="fw-wx-text">{w.now.text}{wToday && <span className="snap-dim"> · {wToday.high}° / {wToday.low}°</span>}</span>
      </button>}
      {forecast && w && <WeatherSheet weather={w} today={data.today} onClose={() => setForecast(false)} />}
      {onLayout && <button type="button" className="icon-btn fw-layout" onClick={onLayout} aria-haspopup="dialog" aria-label={t('Layout and filter')}><SlidersIcon width={20} height={20} /></button>}
    </header>
    {/* The next bus and train, once a grown-up picked the stops: a strip under the clock, in sight on the way out. */}
    <DeparturesCard className="fw-departures" />
    </>
  )

  // No kid home: the grown-ups' week, a column a day, with when each kid is back.
  if (nobody) return (
    <div className="fw fw-none">
      {head}
      <div className="board-card fw-none-head">
        <span className="fw-none-title"><span aria-hidden="true">🏠</span> {t('No kids home today')}</span>
        <KidsBack kids={kids} />
        <SonosChip className="fw-sonos" />
        <HueChip className="fw-sonos" />
        <FireplaceChip className="fw-sonos" />
      </div>
      <div className="fw-days">
        {weekDays(data.today).map(d => {
          const list = events.filter(e => e.date === d)
          const wd = w?.days.find(x => x.date === d)
          return (
            <section key={d} className={`board-card fw-daycol${d === data.today ? ' today' : ''}`} aria-label={formatDate(dayDate(d), { weekday: 'long', month: 'long', day: 'numeric' })}>
              <div className="fw-daycol-head">
                <span className="fw-daycol-name">{d === data.today ? t('Today') : formatDate(dayDate(d), { weekday: 'long' })}</span>
                <span className="fw-daycol-date">{formatDate(dayDate(d), { day: 'numeric', month: 'short' })}</span>
                {wd && <span className="fw-daycol-wx"><span aria-hidden="true">{wd.emoji}</span><span className="sr-only">{wd.text}, </span> {wd.high}°</span>}
              </div>
              {list.length === 0 ? <p className="snap-empty">{t('Nothing planned.')}</p> : <ul className="fw-chips">
                {list.map(e => <WeekChip key={`${e.id}:${e.start}`} e={e} tz={tz} members={members} onTap={onTap} />)}
              </ul>}
            </section>
          )
        })}
      </div>
    </div>
  )

  return (
    <div className="fw">
      {head}
      <div className="fw-main" style={{ ['--kids' as string]: String(Math.max(1, kids.length)) }}>
        {/* The day beside the kids, and under the kids a band for each category of chores they share ("🐕 Biscuit"). */}
        <div className="fw-side">
        <section className="board-card fw-day" aria-label={t('Today')}>
          <h3 className="fw-h">{t('Today')}</h3>
          <div className="fw-day-list">
          {todayRows}
          {tomorrowEvents.length > 0 && <>
            <hr className="fw-rule" />
            <h3 className="fw-h fw-h-small">{t('Tomorrow')}</h3>
            {eventRows(tomorrowEvents)}
          </>}
          </div>
          {/* Who comes home or leaves tomorrow stays in sight however full the day is: the evening before is packing time. */}
          {coming.length > 0 && <p className="fw-move"><span aria-hidden="true">🏠</span> {tn(coming.length, '{names} comes home tomorrow', '{names} come home tomorrow', { names: names(coming) })}</p>}
          {going.length > 0 && <p className="fw-move"><span aria-hidden="true">🎒</span> {tn(going.length, '{names} leaves tomorrow, time to pack', '{names} leave tomorrow, time to pack', { names: names(going) })}</p>}
          {dinner && <a className="fw-dinner" href="#/meals">
            <span className="fw-dinner-label">{t('Dinner tonight')}</span>
            <span className="fw-dinner-title">{dinner.title}</span>
          </a>}
          {/* Sonos, Hue and the fireplace, once a grown-up connected them: under dinner, out of the clock's way. */}
          <SonosChip className="fw-sonos" />
          <HueChip className="fw-sonos" />
          <FireplaceChip className="fw-sonos" />
        </section>
        </div>
        {kids.length === 0
          ? <section className="board-card fw-kid"><p className="snap-empty">{t('Add the kids in Settings → Family to see their chores here.')}</p></section>
          : wallKids.map(col => <KidColumn key={col.member.id} col={col} points={points} today={today} tap={tap} wall />)}
        {groups.length > 0 && <div className="fw-bands">
          {groups.map(g => <GroupCard key={g.name} group={g} tap={tap} reassign={reassign} points={points} />)}
        </div>}
      </div>
    </div>
  )
}

/** An event in the week's day column: its time and title, with a bar in its people's colors. */
function WeekChip({ e, tz, members, onTap }: { e: SnapshotEvent; tz: string; members: Member[]; onTap: (e: EventInstance) => void }) {
  const who = e.memberIds.map(id => members.find(m => m.id === id)).filter((m): m is Member => !!m)
  const bar = barColors(who.map(m => m.color), e.color)
  const when = e.allDay ? t('All day') : formatTime(e.start, tz)
  return (
    <li>
      <button type="button" className="fw-chip" onClick={() => onTap(e)}
        aria-label={[`${when} ${e.title}`, who.length > 0 && new Intl.ListFormat(intlLocale()).format(who.map(m => m.name))].filter(Boolean).join(', ')}>
        <span className="board-bar" style={{ background: bar }} aria-hidden="true" />
        <span className="fw-chip-text" aria-hidden="true">
          <span className="fw-chip-time">{when}</span>
          <span className="fw-chip-title">{e.title}</span>
        </span>
      </button>
    </li>
  )
}
