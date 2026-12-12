// node --test test/ (npm test). Timers by voice (timerVoice.ts): what "sätt en timer på tio minuter
// för pastan" and "stäng av timern" do with the timers on this screen.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planTimer, timerLabel, ownName } from '../src/timerVoice.ts'
import { quietAfter } from '../src/talkMode.ts'
import { added, paused, type Timer } from '../src/timers.ts'

const at = 1_000_000
const on = (...xs: [string, number][]) => xs.reduce<Timer[]>((ts, [label, seconds]) => added(ts, { label, seconds }, at), [])

test('starting: the name the family said, capitalized, with how long it is', () => {
  const plan = planTimer({ action: 'start', seconds: 600, label: 'pastan' }, [], at)
  assert.deepEqual(plan.start, { label: timerLabel('pastan', 600), seconds: 600, key: 'voice' })
  assert.equal(ownName({ label: plan.start!.label }), 'Pastan')
  assert.deepEqual(plan.stop, [])
  assert.match(plan.output, /^Started a timer on the screen: Pastan, 10 minutes\b/)
  // No name: just the time, and still a key so the screen can say it when it rings.
  const plain = planTimer({ action: 'start', seconds: 90 }, [], at)
  assert.equal(ownName({ label: plain.start!.label }), '')
  assert.match(plain.output, /1 minute 30 seconds/)
  assert.equal(planTimer({ action: 'start' }, [], at).start, undefined, 'no time, no timer')
})

test('stopping: by name (Swedish endings and all), the ringing one, the only one, or all', () => {
  const ts = on([timerLabel('Pasta', 600), 600], [timerLabel('Ägg', 300), 300])
  const [pasta, egg] = ts
  assert.deepEqual(planTimer({ action: 'stop', label: 'pastan' }, ts, at).stop, [pasta.id])
  assert.deepEqual(planTimer({ action: 'stop', label: 'äggen' }, ts, at).stop, [egg.id])
  assert.match(planTimer({ action: 'stop', label: 'äggen' }, ts, at).output, /^Stopped the Ägg timer/)
  assert.deepEqual(planTimer({ action: 'stop', label: 'all' }, ts, at).stop, [pasta.id, egg.id])
  assert.deepEqual(planTimer({ action: 'stop', label: 'alla' }, ts, at).stop, [pasta.id, egg.id])
  // Two running and no name: it asks which, and stops nothing.
  const which = planTimer({ action: 'stop', label: '' }, ts, at)
  assert.deepEqual(which.stop, [])
  assert.match(which.output, /Which timer\?.*Pasta.*Ägg/)
  // A ringing one is what "stäng av timern" means.
  const rang = ts.map(x => x.id === egg.id ? { ...x, done: true } : x)
  const off = planTimer({ action: 'stop' }, rang, at + 400_000)
  assert.deepEqual(off.stop, [egg.id])
  assert.match(off.output, /^Turned off the alarm: Ägg/)
  // Just one timer: it's that one, whatever it was called.
  const one = on([timerLabel('', 300), 300])
  assert.deepEqual(planTimer({ action: 'stop', label: 'pastan' }, one, at).stop, [one[0].id])
  assert.match(planTimer({ action: 'stop' }, [], at).output, /no timers/)
  assert.match(planTimer({ action: 'stop', label: 'bullarna' }, ts, at).output, /No timer called bullarna\. On the screen: Pasta/)
})

test('listing: how long is left on each, paused and ringing ones too', () => {
  let ts = on([timerLabel('Pasta', 600), 600], [timerLabel('', 300), 300], [timerLabel('Läxor', 1200), 1200])
  ts = paused(ts, ts[2].id, at + 60_000)
  ts = ts.map((x, i) => i === 1 ? { ...x, done: true } : x)
  const list = planTimer({ action: 'list' }, ts, at + 90_000)
  assert.deepEqual([list.start, list.stop], [undefined, []])
  assert.match(list.output, /Pasta: 8 minutes 30 seconds left/)
  assert.match(list.output, /a timer for 5 minutes: done, ringing/)
  assert.match(list.output, /Läxor: paused, 19 minutes left/)
  assert.match(planTimer({ action: 'list' }, [], at).output, /^No timers are running/)
})

test('the assistant stays quiet after starting or stopping a timer, and answers a list', () => {
  assert.equal(quietAfter('timer', planTimer({ action: 'start', seconds: 60 }, [], at).output), true)
  assert.equal(quietAfter('timer', 'Stopped the Ägg timer.'), true)
  assert.equal(quietAfter('timer', 'Turned off the alarm: Ägg.'), true)
  assert.equal(quietAfter('timer', planTimer({ action: 'list' }, [], at).output), false)
  assert.equal(quietAfter('timer', 'Which timer? On the screen: Pasta, Ägg.'), false)
})
