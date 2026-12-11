// node --test test/ (npm test). The departures card's rules (departures.ts): minutes left, which
// departures still show, the stop's emoji and when line numbers are needed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { minutesUntil, sameFilter, showLines, stopEmoji, upcoming, type Departure } from '../src/departures.ts'

const NOW = Date.parse('2026-12-11T11:30:00Z')
const dep = (line: string, at: string, extra: Partial<Departure> = {}): Departure =>
  ({ line, mode: 'BUS', destination: 'Märsta', at, scheduled: at, live: true, late: 0, cancelled: false, platform: null, note: null, ...extra })

test('minutes left round down and never go below zero', () => {
  assert.equal(minutesUntil('2026-12-11T11:37:59Z', NOW), 7)
  assert.equal(minutesUntil('2026-12-11T11:30:40Z', NOW), 0)
  assert.equal(minutesUntil('2026-12-11T11:29:00Z', NOW), 0)
})

test('the card shows the next three still to come, soonest first, a cancelled one included', () => {
  const list = [
    dep('584', '2026-12-11T12:10:00Z'),
    dep('584', '2026-12-11T11:20:00Z'), // gone
    dep('41', '2026-12-11T11:40:00Z', { mode: 'TRAIN', cancelled: true }),
    dep('584', '2026-12-11T11:35:00Z'),
    dep('584', '2026-12-11T12:40:00Z'),
  ]
  assert.deepEqual(upcoming(list, NOW).map(d => d.at.slice(11, 16)), ['11:35', '11:40', '12:10'])
  assert.equal(upcoming(list, NOW)[1].cancelled, true)
})

test("with a time to get there, only the ones there's still time to reach show", () => {
  const list = [dep('584', '2026-12-11T11:34:00Z'), dep('584', '2026-12-11T11:36:00Z'), dep('584', '2026-12-11T12:05:00Z')]
  assert.deepEqual(upcoming(list, NOW, 3, 5).map(d => d.at.slice(11, 16)), ['11:36', '12:05'])
  assert.deepEqual(upcoming(list, NOW, 3, 0).map(d => d.at.slice(11, 16)), ['11:34', '11:36', '12:05'])
})

test("a stop's emoji is its only kind of departure, or a stop sign for a mix", () => {
  assert.equal(stopEmoji({ siteId: 1, name: 'x', departures: [dep('41', NOW.toString(), { mode: 'TRAIN' })] }), '🚆')
  assert.equal(stopEmoji({ siteId: 1, name: 'x', filters: [{ mode: 'BUS', line: '584', dir: 2 }] }), '🚌')
  assert.equal(stopEmoji({ siteId: 1, name: 'x', departures: [dep('41', '', { mode: 'TRAIN' }), dep('583', '')] }), '🚏')
})

test('line numbers show only when more than one line leaves the stop', () => {
  assert.equal(showLines([dep('584', ''), dep('584', '')]), false)
  assert.equal(showLines([dep('41', ''), dep('42X', '')]), true)
})

test('a picked filter matches by mode, direction and line', () => {
  assert.equal(sameFilter({ mode: 'TRAIN', line: null, dir: 1 }, { mode: 'TRAIN', line: null, dir: 1 }), true)
  assert.equal(sameFilter({ mode: 'BUS', line: '584', dir: 2 }, { mode: 'BUS', line: '584', dir: 1 }), false)
  assert.equal(sameFilter({ mode: 'BUS', line: '584', dir: 2 }, { mode: 'BUS', line: '583', dir: 2 }), false)
})
