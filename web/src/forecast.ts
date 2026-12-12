// The week's forecast in the weather sheet (WeatherSheet.tsx): the days from today on, each with
// where its low and high sit on one shared scale, so a cold day's bar sits left of a warm one's.
import type { WeatherDay } from './types.ts'

export interface ForecastRow extends WeatherDay {
  /** 'today' and 'tomorrow' get those words; other days their weekday. */
  when: 'today' | 'tomorrow' | 'later'
  /** The bar from the low to the high, in percent of the week's coldest-to-warmest range. */
  from: number
  to: number
  /** The chance of rain or snow, when it's worth packing for (20% or more), else null. */
  rain: number | null
}

const RAIN_WORTH_SAYING = 20

const nextDay = (d: string) => {
  const x = new Date(`${d}T12:00:00Z`)
  x.setUTCDate(x.getUTCDate() + 1)
  return x.toISOString().slice(0, 10)
}

export function forecastRows(days: WeatherDay[], today: string): ForecastRow[] {
  const ahead = days.filter(d => d.date >= today)
  if (!ahead.length) return []
  const min = Math.min(...ahead.map(d => d.low)), max = Math.max(...ahead.map(d => d.high))
  const span = max - min
  const pct = (v: number) => (span === 0 ? 0 : Math.round(((v - min) / span) * 100))
  const tomorrow = nextDay(today)
  return ahead.map(d => ({
    ...d,
    when: d.date === today ? 'today' : d.date === tomorrow ? 'tomorrow' : 'later',
    from: pct(d.low),
    to: span === 0 ? 100 : pct(d.high),
    rain: d.rainChance !== null && d.rainChance >= RAIN_WORTH_SAYING ? d.rainChance : null,
  }))
}
