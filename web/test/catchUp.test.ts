// node --test test/ (npm test). What's said while a call connects (catchUp.ts): kept, replayed to the
// call once it's there, and the replay dropped in the first pause so the call doesn't lag behind.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CatchUp, MAX_REPLAY_S } from '../src/catchUp.ts'

test('replays from when the call started, up to a limit', () => {
  const c = new CatchUp(0)
  assert.equal(c.connected(2_400), 2.4, 'the call hears everything said during the 2.4 s it took to connect')
  assert.equal(new CatchUp(1_000).connected(30_000), MAX_REPLAY_S)
  assert.equal(new CatchUp(1_000).connected(1_000), 0)
})

test('the replay stops in the first pause long enough that nothing said is skipped', () => {
  const c = new CatchUp(0)
  c.connected(2_000) // 2 s behind
  // Talking (loud), then a pause: only once the quiet has lasted longer than the lag is it all heard.
  let at = 2_000
  const step = (rms: number, ms: number) => { let drop = false; for (let i = 0; i < ms; i += 50) { at += 50; drop = c.level(rms, at) || drop } return drop }
  assert.equal(step(0.002, 1_000), false, 'quiet before any talking counts as quiet too')
  assert.equal(step(0.08, 1_500), false, 'never while they talk')
  assert.equal(step(0.002, 1_500), false, '1.5 s of quiet: the replay is still saying the end of it')
  assert.equal(step(0.002, 1_000), true, 'quiet for longer than the lag: drop it')
  assert.equal(c.lag, 0)
  assert.equal(step(0.002, 500), false, 'once')
})

test('music or a fan in the kitchen: quiet is measured against the room, not silence', () => {
  const c = new CatchUp(0)
  c.connected(1_000)
  let at = 1_000, drop = false
  for (let i = 0; i < 60; i++) { at += 50; drop = c.level(0.03, at) || drop } // the room's own sound, 3 s
  assert.equal(drop, true, 'a steady room sound is the quiet, so the lag still goes')
})

test('long talking: the replay goes anyway after a while, so the call never stays behind', () => {
  const c = new CatchUp(0)
  c.connected(2_000)
  let at = 2_000, drop = false
  for (let i = 0; i < 400 && !drop; i++) { at += 50; drop = c.level(i % 2 ? 0.2 : 0.01, at) }
  assert.equal(drop, true)
  assert.ok(at <= 2_000 + 15_050, String(at))
})

test('a question that came with the wake word went as text: nothing is replayed, the call is live at once', () => {
  const c = new CatchUp(0)
  assert.equal(c.connected(4_900, false), 0, 'the room while it connected is not played to the call 4.9 s late')
  assert.equal(c.lag, 0)
  assert.equal(c.level(0.002, 5_000), false, 'and there is nothing to drop later')
})
