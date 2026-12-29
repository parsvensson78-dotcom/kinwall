import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KEEP_SAVED_MS, WakeTally, nextReportIn, recentTally, worthSending } from '../src/wakeStats.ts'

test('WakeTally counts an hour of wake words and starts again after each report', () => {
  const tally = new WakeTally()
  tally.count('woke'); tally.count('woke'); tally.count('unclear'); tally.count('missed'); tally.count('missed', true); tally.count('missed', false, true)
  tally.phrase(); tally.phrase()
  tally.ownHeard('agreed'); tally.ownHeard('alone'); tally.ownHeard('missed')
  tally.woke(1000)
  tally.firstSound(3100)
  tally.firstSound(9000) // only the first sound after a wake word counts
  tally.woke(10_000)
  tally.firstSound(9_000) // before it: not counted
  const r = tally.take(0.93)
  assert.deepEqual(r, { woke: 2, unclear: 1, missed: 3, missedHello: 1, missedName: 1, phrases: 2, own: { fired: 2, agreed: 1, alone: 1, missed: 1 }, listened: 0.93, firstSoundMs: [2100], stepsMs: [], redials: 0, didMs: [], starts: { hello: 0, question: 0, action: 0 }, ahead: { did: 0, nothing: 0, error: 0, failed: 0 } })
  assert.equal(worthSending(r), true)
  const next = tally.take(null)
  assert.deepEqual(next, { woke: 0, unclear: 0, missed: 0, missedHello: 0, missedName: 0, phrases: 0, own: { fired: 0, agreed: 0, alone: 0, missed: 0 }, listened: null, firstSoundMs: [], stepsMs: [], redials: 0, didMs: [], starts: { hello: 0, question: 0, action: 0 }, ahead: { did: 0, nothing: 0, error: 0, failed: 0 } })
  assert.equal(worthSending(next), false)
})

test('WakeTally splits a call’s wait into the question, connecting and the voice, and counts redials', () => {
  const tally = new WakeTally()
  tally.woke(1_000)
  tally.asked(4_000) // they finished the question
  tally.connected(6_500)
  tally.redialed() // silent: dialed again
  tally.connected(14_000)
  tally.firstSound(15_200)
  tally.woke(20_000)
  tally.firstSound(23_000) // a call without the steps (tapped mid-way): the total still counts
  const r = tally.take(null)
  assert.deepEqual(r.firstSoundMs, [14_200, 3_000])
  assert.deepEqual(r.stepsMs, [{ askMs: 3_000, connectMs: 10_000, answerMs: 1_200 }])
  assert.equal(r.redials, 1)
  assert.equal(worthSending({ ...tally.take(null), redials: 1 }), true)
})

test('WakeTally times how long from the wake word until it did what was asked, once a call', () => {
  const tally = new WakeTally()
  tally.woke(1_000)
  tally.firstSound(4_000) // it talks first …
  tally.did(4_600) // … and the lights went off: the first thing done counts
  tally.did(9_000)
  tally.did(30_000) // no wake word since: not counted
  tally.woke(40_000)
  tally.did(39_000) // before it: not counted
  const r = tally.take(null)
  assert.deepEqual(r.didMs, [3_600])
  assert.equal(worthSending({ ...tally.take(null), didMs: [1_000] }), true)
})

test('WakeTally counts how calls from the wake word started, and how what was sent ahead went', () => {
  const tally = new WakeTally()
  tally.started('hello') // tapped: no wake word, not counted
  tally.woke(1_000)
  tally.started('action')
  tally.started('action') // the same call dialed again: once
  tally.sentAhead('did')
  tally.woke(20_000)
  tally.started('hello')
  tally.woke(40_000)
  tally.started('question')
  tally.woke(60_000)
  tally.started('action')
  tally.sentAhead('nothing')
  tally.sentAhead('error')
  tally.sentAhead('failed')
  const r = tally.take(null)
  assert.deepEqual(r.starts, { hello: 1, question: 1, action: 2 })
  assert.deepEqual(r.ahead, { did: 1, nothing: 1, error: 1, failed: 1 })
  assert.deepEqual(tally.take(null).starts, { hello: 0, question: 0, action: 0 })
})

test('WakeTally keeps its counts while the page loads again', () => {
  const before = new WakeTally()
  before.count('woke'); before.count('missed', true); before.phrase(); before.phrase(); before.ownHeard('alone')
  before.woke(1_000); before.asked(2_000); before.connected(3_000); before.started('action'); before.sentAhead('did'); before.did(3_500); before.firstSound(4_000); before.redialed()
  const raw = JSON.stringify(before.save(500))
  const after = new WakeTally()
  after.count('woke'); after.phrase()
  after.restore(recentTally(raw, 60_000))
  const r = after.take(null)
  assert.deepEqual(r, { woke: 2, unclear: 0, missed: 1, missedHello: 1, missedName: 0, phrases: 3, own: { fired: 1, agreed: 0, alone: 1, missed: 0 }, listened: null, firstSoundMs: [3_000], stepsMs: [{ askMs: 1_000, connectMs: 1_000, answerMs: 1_000 }], redials: 1, didMs: [2_500], starts: { hello: 0, question: 0, action: 1 }, ahead: { did: 1, nothing: 0, error: 0, failed: 0 } })
  // An old one, one from the future or anything else is left.
  assert.equal(recentTally(raw, 500 + KEEP_SAVED_MS), null)
  assert.equal(recentTally(raw, 100), null)
  assert.equal(recentTally('{oops', 1_000), null)
  assert.equal(recentTally(null, 1_000), null)
  const odd = new WakeTally()
  odd.restore({ counts: { woke: 'many', missed: -3 }, sounds: [5, 'x', 999_999], steps: [null, { askMs: 1 }], phrases: NaN })
  odd.restore('nonsense')
  assert.deepEqual(odd.take(null).firstSoundMs, [5])
  assert.equal(odd.take(null).woke, 0)
})

test('nextReportIn sends the kept tally an hour after the last report, never at once', () => {
  const HOUR = 3_600_000
  assert.equal(nextReportIn(0, 20 * 60_000, HOUR), 40 * 60_000)
  assert.equal(nextReportIn(0, 59.9 * 60_000, HOUR), 60_000)
  assert.equal(nextReportIn(0, 90 * 60_000, HOUR), 60_000)
  assert.equal(nextReportIn(50_000, 10_000, HOUR), HOUR)
})

test('WakeTally tells the screen when a wake word call was answered, so its line goes out soon', () => {
  const tally = new WakeTally()
  let told = 0
  const stop = tally.onAnswered(() => { told++ })
  tally.firstSound(5_000) // a tapped call: no wake word, nothing to tell
  assert.equal(told, 0)
  tally.woke(1_000); tally.asked(2_000); tally.connected(3_000); tally.firstSound(8_500)
  assert.equal(told, 1)
  stop()
  tally.woke(10_000); tally.firstSound(12_000)
  assert.equal(told, 1)
  assert.deepEqual(tally.take(null).firstSoundMs, [7_500, 2_000])
})

test('WakeTally: a call that was there before they had finished asking took no time to connect', () => {
  const tally = new WakeTally()
  tally.woke(1_000)
  tally.connected(3_000)
  tally.asked(4_500)
  tally.firstSound(6_000)
  assert.deepEqual(tally.take(null).stepsMs, [{ askMs: 3_500, connectMs: 0, answerMs: 1_500 }])
})
