// node --test test/ (npm test). Every-other-week kids (rotation.ts); the server's rotation.ts decides.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rotationAway, rotationAwayOn, rotationNext } from '../src/rotation.ts'
import { awayUntil } from '../src/away.ts'

// Maya is home Fri 2026-12-11 to Thu 2026-12-17, away the next week, and so on.
const maya = { memberId: 'maya', homeFrom: '2026-12-11', label: null, allHome: [] }

test('rotation: home a week from the first day home, away the week after, away the week before it', () => {
  assert.deepEqual(['2026-12-03', '2026-12-04', '2026-12-10', '2026-12-11', '2026-12-17', '2026-12-18', '2026-12-24', '2026-12-25'].map(d => rotationAwayOn(maya, d)),
    [false, true, true, false, false, true, true, false])
  assert.equal(rotationAwayOn({ ...maya, allHome: [{ from: '2026-12-20', to: '2026-12-31' }] }, '2026-12-21'), false, 'an all-home exception')
})

test('rotation: away runs as away periods, so a week away reads "back Friday"', () => {
  const periods = rotationAway([maya], '2026-12-10', '2026-12-31', 'At Dad’s')
  assert.deepEqual(periods.map(p => [p.people[0].startDate, p.people[0].endDate, p.label]), [
    ['2026-12-04', '2026-12-10', 'At Dad’s'],
    ['2026-12-18', '2026-12-24', 'At Dad’s'],
  ])
  assert.ok(periods.every(p => p.people[0].leaveDayAway && p.people[0].returnDayAway && p.id.startsWith('rotation:')))
  assert.equal(awayUntil(periods, 'maya', '2026-12-10'), '2026-12-10')
  assert.equal(rotationAway([{ ...maya, label: 'At Mom’s' }], '2026-12-18', '2026-12-18', 'x')[0].label, 'At Mom’s', 'a kid’s own words win')
})

test('rotation: the next switch, past any exception', () => {
  assert.deepEqual(rotationNext(maya, '2026-12-10'), { away: true, date: '2026-12-11' })
  assert.deepEqual(rotationNext(maya, '2026-12-11'), { away: false, date: '2026-12-18' })
  assert.deepEqual(rotationNext({ ...maya, allHome: [{ from: '2026-12-18', to: '2026-12-24' }] }, '2026-12-11'), { away: false, date: '2027-01-01' })
})

test('rotation: leaving after the morning, the leave day is home until the morning is over', () => {
  const late = { ...maya, leaveAfterMorning: true }
  assert.equal(rotationAwayOn(late, '2026-12-18', { date: '2026-12-18', part: 'morning' }), false, 'the leave day’s morning')
  assert.equal(rotationAwayOn(late, '2026-12-18', { date: '2026-12-18', part: 'afternoon' }), true, 'gone after school')
  assert.equal(rotationAwayOn(late, '2026-12-18'), true, 'without a time, the leave day is away')
  assert.equal(rotationAwayOn(late, '2026-12-19', { date: '2026-12-19', part: 'morning' }), true, 'only the leave day')
  assert.equal(rotationAwayOn(maya, '2026-12-18', { date: '2026-12-18', part: 'morning' }), true, 'only when turned on')
  const morning = rotationAway([late], '2026-12-17', '2026-12-19', 'x', { date: '2026-12-18', part: 'morning' })
  assert.equal(awayUntil(morning, 'maya', '2026-12-18'), null, 'home on the leave day’s morning')
  assert.equal(awayUntil(morning, 'maya', '2026-12-19'), '2026-12-24')
  const afternoon = rotationAway([late], '2026-12-17', '2026-12-19', 'x', { date: '2026-12-18', part: 'afternoon' })
  assert.equal(awayUntil(afternoon, 'maya', '2026-12-18'), '2026-12-24')
})

test('rotation: leaving after the morning also the day after days at home anyway', () => {
  const late = { ...maya, leaveAfterMorning: true, allHome: [{ from: '2026-12-18', to: '2026-12-19' }] }
  assert.equal(rotationAwayOn(late, '2026-12-20', { date: '2026-12-20', part: 'morning' }), false)
  assert.equal(rotationAwayOn(late, '2026-12-20', { date: '2026-12-20', part: 'afternoon' }), true)
  assert.equal(rotationAwayOn(late, '2026-12-21', { date: '2026-12-21', part: 'morning' }), true)
})
