// The screen's own "Hej Konrad" listener: its pure parts (src/ownWake.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DIM, FEATURES, HOP, RATE, RELEARN_AFTER, RELEARN_GAP_MS, STEPS, TALK_BACK, TALK_EVERY, WINDOW, Trigger, relearnDue, talkPicks, embeddingEnds, featureAt, mixIn, partSteps, phraseSteps, pickThreshold, reservoirSlot, rms, scoreOf, seeded, speechEnd, train, wavOf } from '../src/ownWake.ts'

test('embeddingEnds: one step every 80 ms once a whole window fits', () => {
  assert.deepEqual(embeddingEnds(WINDOW - 1), [])
  assert.deepEqual(embeddingEnds(WINDOW + 2 * HOP), [WINDOW, WINDOW + HOP, WINDOW + 2 * HOP])
})

test('featureAt: the last STEPS embeddings in order, or null before there are enough', () => {
  const embs = Array.from({ length: 20 }, (_, i) => new Float32Array(DIM).fill(i))
  assert.equal(featureAt(embs, STEPS - 2), null)
  const f = featureAt(embs, 19)!
  assert.equal(f.length, FEATURES)
  assert.equal(f[0], 19 - STEPS + 1)
  assert.equal(f[FEATURES - 1], 19)
})

/** A take: quiet, a second of "talking" (noise), quiet. */
function take(quietBefore = 0.5, talk = 1, quietAfter = 0.4, rand = seeded(7)): Float32Array {
  const x = new Float32Array(Math.round((quietBefore + talk + quietAfter) * RATE))
  for (let i = 0; i < x.length; i++) x[i] = (rand() - 0.5) * 0.002
  for (let i = Math.round(quietBefore * RATE); i < Math.round((quietBefore + talk) * RATE); i++) x[i] = (rand() - 0.5) * 0.5
  return x
}

test('speechEnd: where the talking stops, or -1 when nobody talked', () => {
  const end = speechEnd(take())
  assert.ok(Math.abs(end - 1.5 * RATE) < 0.05 * RATE, String(end))
  assert.equal(speechEnd(new Float32Array(RATE)), -1)
})

test('phraseSteps and partSteps: windows ending as the phrase ends, and ones well before', () => {
  const ends = embeddingEnds(4 * RATE)
  const end = 3 * RATE
  for (const i of phraseSteps(ends, end)) assert.ok(ends[i] >= end - HOP && ends[i] <= end + 4 * HOP && i >= STEPS - 1)
  for (const i of partSteps(ends, end)) assert.ok(ends[i] <= end - 6 * HOP)
  assert.ok(phraseSteps(ends, end).length >= 4)
})

test('mixIn: the room comes in at the asked loudness, and nothing clips past full scale', () => {
  const speech = take(0, 1, 0)
  const room = new Float32Array(RATE).fill(0.1)
  const mixed = mixIn(speech, room, 0.5)
  const diff = mixed.map((v, i) => v - speech[i])
  assert.ok(Math.abs(rms(diff) - rms(speech) * 0.5) < 0.01)
  assert.ok(mixIn(speech, room, 50).every(v => v <= 1 && v >= -1))
})

test('train: tells two kinds of input apart, and pickThreshold sits above the room', () => {
  const rand = seeded(3)
  const make = (shift: number) => Array.from({ length: 60 }, () => Float32Array.from({ length: 24 }, (_, i) => (rand() - 0.5) + (i < 4 ? shift : 0)))
  const pos = make(1.5), neg = make(-1.5)
  const m = train(pos, neg, { epochs: 200 })
  const ps = pos.map(x => scoreOf(m, x)), ns = neg.map(x => scoreOf(m, x))
  assert.ok(Math.min(...ps) > 0.8 && Math.max(...ns) < 0.2)
  const { threshold, quality } = pickThreshold(ps, ns)
  assert.ok(threshold >= 0.5 && threshold > Math.max(...ns))
  assert.equal(quality, 1)
  // A room that scores high pushes it up, at most to 0.98.
  assert.equal(pickThreshold([0.99], [0.95]).threshold, 0.98)
})

test('reservoirSlot: fills up, then keeps replacing at random', () => {
  const rand = seeded(5)
  assert.equal(reservoirSlot(3, 10, rand), 3)
  let kept = 0
  for (let seen = 10; seen < 1010; seen++) if (reservoirSlot(seen, 10, rand) !== null) kept++
  assert.ok(kept > 10 && kept < 100, String(kept))
})

test('Trigger: wakes once for a phrase heard over several steps', () => {
  const tr = new Trigger()
  assert.equal(tr.hit(0.4, 0.9, 0), false)
  assert.equal(tr.hit(0.95, 0.9, 80), true)
  assert.equal(tr.hit(0.97, 0.9, 160), false)
  assert.equal(tr.hit(0.97, 0.9, 5000), true)
})

test('wavOf: a playable 16-bit mono WAV', () => {
  const buf = wavOf(new Float32Array([0, 0.5, -1]))
  const v = new DataView(buf)
  assert.equal(buf.byteLength, 44 + 6)
  assert.equal(String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)), 'RIFF')
  assert.equal(v.getUint32(24, true), RATE)
  assert.equal(v.getInt16(46, true), Math.round(0.5 * 32767))
  assert.equal(v.getInt16(48, true), -32767)
})

test('talkPicks: every other one of the last TALK_BACK steps, newest first', () => {
  assert.deepEqual(talkPicks(0), [])
  assert.deepEqual(talkPicks(5), [4, 2, 0])
  const many = talkPicks(TALK_BACK + 10)
  assert.equal(many[0], TALK_BACK + 9)
  assert.equal(many.length, TALK_BACK / TALK_EVERY)
  assert.ok(many.every(i => i >= 10))
})

test('relearnDue: only with enough new talk, and not too often', () => {
  const now = 10 * RELEARN_GAP_MS
  assert.equal(relearnDue(RELEARN_AFTER - 1, 0, now), false)
  assert.equal(relearnDue(RELEARN_AFTER, 0, now), true)
  assert.equal(relearnDue(RELEARN_AFTER * 5, now - RELEARN_GAP_MS + 1, now), false)
})

test('learned talk raises the bar: a model that knows talk is surer what the phrase is not', () => {
  // The phrase: a tone pattern; talk: other patterns; a model learned with talk scores talk lower.
  const rand = seeded(3)
  const vec = (base: number) => { const v = new Float32Array(FEATURES); for (let i = 0; i < FEATURES; i++) v[i] = Math.sin(i * base) + (rand() - 0.5) * 0.3; return v }
  const pos = Array.from({ length: 30 }, () => vec(0.1))
  const quiet = Array.from({ length: 60 }, () => { const v = new Float32Array(FEATURES); for (let i = 0; i < FEATURES; i++) v[i] = (rand() - 0.5) * 0.1; return v })
  const talk = Array.from({ length: 60 }, () => vec(0.1 + rand() * 0.02))
  const unseen = Array.from({ length: 20 }, () => vec(0.1 + rand() * 0.02))
  const without = train(pos, quiet), withTalk = train(pos, [...quiet, ...talk])
  const mean = (m: ReturnType<typeof train>) => unseen.reduce((s, x) => s + scoreOf(m, x), 0) / unseen.length
  assert.ok(mean(withTalk) < mean(without), `${mean(withTalk)} < ${mean(without)}`)
})
