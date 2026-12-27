// node --test test/ (npm test). The idle clock's rules (idleClock.ts): how it drifts so nothing
// stays lit in one place, and when to leave for the first bus or train.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DRIFT_MAX, driftFor, leaveIn } from '../src/idleClock.ts'

test('the clock drifts a little every minute and never by more than the limit', () => {
  const seen = new Set<string>()
  for (let m = 0; m < 24 * 60; m++) {
    const d = driftFor(m)
    assert.ok(Math.abs(d.x) <= DRIFT_MAX && Math.abs(d.y) <= DRIFT_MAX, `minute ${m}: ${d.x},${d.y}`)
    seen.add(`${d.x.toFixed(2)},${d.y.toFixed(2)}`)
  }
  assert.ok(seen.size > 100, 'it visits many spots, not a few')
  const a = driftFor(10), b = driftFor(11)
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < DRIFT_MAX, 'one minute to the next is a small step')
})

test('the same minute always gives the same spot', () => {
  assert.deepEqual(driftFor(42), driftFor(42))
})

const NOW = Date.parse('2026-12-12T06:42:00Z')
const at = (min: number) => new Date(NOW + min * 60_000).toISOString()

test('leave in: the minutes until it leaves, less the time to get there', () => {
  assert.equal(leaveIn(at(7), NOW, 5), 2)
  assert.equal(leaveIn(at(5.5), NOW, 5), 0)
})

test('leave in: nothing when there is no time set to get there, or it is far off', () => {
  assert.equal(leaveIn(at(7), NOW, 0), null)
  assert.equal(leaveIn(at(60), NOW, 5), null)
})

test('leaderboard: most points first, ties share a place and keep the family order', async () => {
  const { leaderboard } = await import('../src/idleClock.ts')
  const kids = [{ id: 'a', balance: 10 }, { id: 'b', balance: 30 }, { id: 'c', balance: 10 }, { id: 'd', balance: 0 }]
  assert.deepEqual(leaderboard(kids).map(r => [r.kid.id, r.place]), [['b', 1], ['a', 2], ['c', 2], ['d', 4]])
})

test('the idle clock shows the rooms where music plays, with the song, at most two', async () => {
  const { nowPlaying } = await import('../src/idleClock.ts')
  const room = (name: string, playback: 'playing' | 'paused' | 'idle' | 'buffering', title?: string) => ({
    id: name, name, playback, volume: 20, muted: false, fixedVolume: false, speakers: [name], members: [{ id: name, name }],
    track: title ? { title, artist: 'The Band', album: null, image: null, source: null } : null,
  })
  assert.deepEqual(nowPlaying([room('Kitchen', 'paused', 'Old'), room('Living room', 'idle')]), [])
  assert.deepEqual(nowPlaying([room('Kitchen', 'playing', 'Song'), room('Hall', 'paused', 'X')]),
    [{ room: 'Kitchen', title: 'Song', artist: 'The Band' }])
  assert.deepEqual(nowPlaying([room('Kitchen', 'buffering')]), [{ room: 'Kitchen', title: null, artist: null }], 'playing with no song yet still shows the room')
  assert.equal(nowPlaying([room('A', 'playing', 'a'), room('B', 'playing', 'b'), room('C', 'playing', 'c')]).length, 2)
})

test('the idle clock lists the rooms with lights on, brightest first, or says all are off', async () => {
  const { lightsOn } = await import('../src/idleClock.ts')
  const g = (id: string, kind: 'home' | 'room' | 'zone', on: boolean, brightness: number | null) => ({ id, name: id, kind, on, brightness })
  assert.deepEqual(lightsOn([g('home', 'home', true, null), g('Kitchen', 'room', true, 40), g('Hall', 'room', true, 90), g('Den', 'room', false, 0), g('Upstairs', 'zone', true, 50)]),
    [{ name: 'Hall', brightness: 90 }, { name: 'Kitchen', brightness: 40 }])
  assert.deepEqual(lightsOn([g('Den', 'room', false, 0)]), [])
})
