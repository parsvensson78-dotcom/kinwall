// node --test test/ (npm test). The weather sheet's week (forecast.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { forecastRows } from '../src/forecast.ts'
import type { WeatherDay } from '../src/types.ts'

const day = (date: string, low: number, high: number): WeatherDay => ({ date, code: 3, emoji: '☁️', text: 'Cloudy', low, high, rainChance: null })

test('forecast: from today on, today and tomorrow named, the rest by weekday', () => {
  const rows = forecastRows([day('2026-12-11', 0, 2), day('2026-12-12', -2, 3), day('2026-12-13', 1, 4), day('2026-12-14', 0, 5)], '2026-12-12')
  assert.deepEqual(rows.map(r => [r.date, r.when]), [['2026-12-12', 'today'], ['2026-12-13', 'tomorrow'], ['2026-12-14', 'later']])
})

test('forecast: tomorrow across a month and a year', () => {
  assert.equal(forecastRows([day('2026-12-31', 0, 1), day('2027-01-01', 0, 1)], '2026-12-31')[1].when, 'tomorrow')
})

test('forecast: bars on one scale from the coldest low to the warmest high', () => {
  const rows = forecastRows([day('2026-12-12', -5, 5), day('2026-12-13', 0, 15)], '2026-12-12')
  assert.deepEqual(rows.map(r => [r.from, r.to]), [[0, 50], [25, 100]])
})

test('forecast: a week at one temperature still draws a bar', () => {
  assert.deepEqual(forecastRows([day('2026-12-12', 3, 3)], '2026-12-12').map(r => [r.from, r.to]), [[0, 100]])
})

test('forecast: nothing left from today on', () => {
  assert.deepEqual(forecastRows([day('2026-12-10', 0, 1)], '2026-12-12'), [])
})

test('forecast: rain only when it is worth saying (20% or more)', () => {
  const wet = (date: string, rainChance: number | null): WeatherDay => ({ ...day(date, 0, 1), rainChance })
  assert.deepEqual(forecastRows([wet('2026-12-12', 5), wet('2026-12-13', 20), wet('2026-12-14', null), wet('2026-12-15', 80)], '2026-12-12').map(r => r.rain), [null, 20, null, 80])
})
