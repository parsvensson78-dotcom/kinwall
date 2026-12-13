import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WakeTally, worthSending } from '../src/wakeStats.ts'

test('WakeTally counts an hour of wake words and starts again after each report', () => {
  const tally = new WakeTally()
  tally.count('woke'); tally.count('woke'); tally.count('unclear'); tally.count('missed'); tally.count('missed', true)
  tally.woke(1000)
  tally.firstSound(3100)
  tally.firstSound(9000) // only the first sound after a wake word counts
  tally.woke(10_000)
  tally.firstSound(9_000) // before it: not counted
  const r = tally.take(0.93)
  assert.deepEqual(r, { woke: 2, unclear: 1, missed: 2, missedHello: 1, listened: 0.93, firstSoundMs: [2100] })
  assert.equal(worthSending(r), true)
  const next = tally.take(null)
  assert.deepEqual(next, { woke: 0, unclear: 0, missed: 0, missedHello: 0, listened: null, firstSoundMs: [] })
  assert.equal(worthSending(next), false)
})
