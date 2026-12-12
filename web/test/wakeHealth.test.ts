import { test } from 'node:test'
import assert from 'node:assert/strict'
import { restartDelay, overlap, listenedShare } from '../src/wakeHealth.ts'

test('restartDelay: straight back after an ordinary end, a short backoff after failures, never long', () => {
  assert.equal(restartDelay(0), 100)
  assert.equal(restartDelay(1), 500)
  assert.equal(restartDelay(2), 1000)
  assert.equal(restartDelay(4), 4000)
  assert.equal(restartDelay(20), 5000, 'a deaf screen for half a minute misses children; five seconds at most')
})

test('overlap: how much of a stretch of time some spans cover (an open span runs to now)', () => {
  assert.equal(overlap([{ from: 0, to: 10 }, { from: 20, to: null }], 5, 25), 10)
  assert.equal(overlap([], 0, 100), 0)
  assert.equal(overlap([{ from: 50, to: 60 }], 0, 40), 0)
})

test('listenedShare: the share of the wanted time it was really listening, over the last minutes', () => {
  const now = 1_000_000
  // Wanted for the last 10 minutes; listening all but 30 seconds of it.
  const wanted = [{ from: now - 600_000, to: null }]
  const heard = [{ from: now - 600_000, to: now - 330_000 }, { from: now - 300_000, to: null }]
  assert.equal(listenedShare(heard, wanted, now, 900_000), 0.95)
  // Not wanted at all (the panel was open, or another page listens): nothing to say.
  assert.equal(listenedShare([], [], now, 900_000), null)
  // Only the window counts: an old long gap is forgotten.
  assert.equal(listenedShare([{ from: now - 100_000, to: null }], [{ from: now - 2_000_000, to: null }], now, 100_000), 1)
})
