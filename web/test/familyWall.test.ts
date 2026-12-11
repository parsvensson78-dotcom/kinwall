// node --test test/ (npm test). The family wall's date words and who comes and goes (familyWall.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { barColors, comingAndGoing, daysBetween, greetingFor, isoWeek, weekDays } from '../src/familyWall.ts'

test('iso week: Monday weeks, week 1 holds the first Thursday', () => {
  assert.equal(isoWeek('2026-12-11'), 50)
  assert.equal(isoWeek('2026-12-07'), 50) // Monday
  assert.equal(isoWeek('2026-12-13'), 50) // Sunday
  assert.equal(isoWeek('2026-12-14'), 51)
  assert.equal(isoWeek('2026-12-31'), 53) // 2026 has 53 weeks (it starts on a Thursday)
  assert.equal(isoWeek('2027-01-03'), 53)
  assert.equal(isoWeek('2027-01-04'), 1)
  assert.equal(isoWeek('2025-12-29'), 1) // belongs to 2026's week 1
})

test('greeting follows the hour', () => {
  assert.equal(greetingFor(6), 'Good morning!')
  assert.equal(greetingFor(11), 'Good morning!')
  assert.equal(greetingFor(12), 'Good afternoon!')
  assert.equal(greetingFor(19), 'Good evening!')
  assert.equal(greetingFor(23), 'Good night!')
  assert.equal(greetingFor(3), 'Good night!')
})

test('days between and the week', () => {
  assert.equal(daysBetween('2026-12-11', '2026-12-12'), 1)
  assert.equal(daysBetween('2026-12-28', '2027-01-04'), 7)
  assert.equal(daysBetween('2026-12-11', '2026-12-10'), -1)
  assert.deepEqual(weekDays('2026-12-30', 4), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
})

test('coming and going: who comes home tomorrow and who leaves', () => {
  const away = [
    { people: [{ memberId: 'Maya', startDate: '2026-12-04', endDate: '2026-12-10', leaveDayAway: true, returnDayAway: true }] }, // back on the 11th
    { people: [{ memberId: 'Leo', startDate: '2026-12-12', endDate: '2026-12-18', leaveDayAway: true, returnDayAway: true }] }, // leaves on the 12th
  ]
  const kids = [{ id: 'Maya' }, { id: 'Leo' }, { id: 'Sam' }]
  assert.deepEqual(comingAndGoing(kids, away as never, '2026-12-10'), { coming: [{ id: 'Maya' }], going: [] })
  assert.deepEqual(comingAndGoing(kids, away as never, '2026-12-11'), { coming: [], going: [{ id: 'Leo' }] })
  assert.deepEqual(comingAndGoing(kids, away as never, '2026-12-13'), { coming: [], going: [] })
})

test('event bar: one color, stripes for several, the event’s own for nobody', () => {
  assert.equal(barColors(['#f00'], '#999'), '#f00')
  assert.equal(barColors([], '#999'), '#999')
  assert.equal(barColors(['#f00', '#00f'], '#999'), 'linear-gradient(#f00 0% 50%, #00f 50% 100%)')
})
