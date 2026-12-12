// Tap the weather (Family screen, Board's clock card): the week ahead, a big row a day with its
// weather, high and low on a bar shared by the whole week, and the chance of rain or snow when it's
// worth packing for.
import Sheet from './Sheet.tsx'
import { forecastRows } from './forecast.ts'
import { formatDate, t } from './i18n.ts'
import type { Weather } from './types.ts'

const dayDate = (d: string) => new Date(`${d}T00:00`)

export default function WeatherSheet({ weather, today, onClose }: { weather: Weather; today: string; onClose: () => void }) {
  const rows = forecastRows(weather.days, today)
  return (
    <Sheet title={t('Weather in {place}', { place: weather.location })} onClose={onClose} className="wx-sheet">
      {weather.now && <p className="wx-now">
        <span className="wx-now-emoji" aria-hidden="true">{weather.now.emoji}</span>
        <strong className="wx-now-temp">{weather.now.temp}°</strong>
        <span className="snap-dim">{t('now')} · {weather.now.text}</span>
      </p>}
      <ul className="wx-days" aria-label={t('Forecast')}>
        {rows.map(d => (
          <li key={d.date} className={`wx-day${d.when === 'today' ? ' today' : ''}`}>
            <span className="wx-day-name">
              {d.when === 'today' ? t('Today') : d.when === 'tomorrow' ? t('Tomorrow') : formatDate(dayDate(d.date), { weekday: 'long' })}
              <span className="wx-day-date snap-dim">{formatDate(dayDate(d.date), { day: 'numeric', month: 'short' })}</span>
            </span>
            <span className="wx-day-emoji" aria-hidden="true">{d.emoji}</span>
            <span className="wx-day-text">{d.text}{d.rain !== null && <span className="wx-day-rain"> <span aria-hidden="true">💧</span>{t('{n}% chance of rain or snow', { n: d.rain })}</span>}</span>
            <span className="wx-day-temps">
              <span className="wx-day-low"><span className="sr-only">{t('low')} </span>{d.low}°</span>
              <span className="wx-bar" aria-hidden="true"><span style={{ left: `${d.from}%`, right: `${100 - d.to}%` }} /></span>
              <span className="wx-day-high"><span className="sr-only">{t('high')} </span>{d.high}°</span>
            </span>
          </li>
        ))}
      </ul>
    </Sheet>
  )
}
