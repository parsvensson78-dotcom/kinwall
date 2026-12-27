// Recognizing voices on the screen (src/voiceId.ts): the comparing, not the model.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SAME_VOICE, average, cosine, heardClipMs, resample, friendId, friendNames, friendsHere, scoreVoices, voiced, whoseVoice } from '../src/voiceId.ts'

const maya = { memberId: 'm', name: 'Maya', vec: [1, 0, 0] }
const leo = { memberId: 'l', name: 'Leo', vec: [0, 1, 0] }

test('whoseVoice: the closest voice when it is close enough, and nobody when unsure', () => {
  assert.equal(whoseVoice([0.95, 0.1, 0], [maya, leo])?.name, 'Maya')
  assert.equal(whoseVoice([0.6, 0.6, 0.5], [maya, leo]), null) // not close to anyone
  const twin = { memberId: 't', name: 'Twin', vec: [0.99, 0.05, 0] }
  assert.equal(whoseVoice([1, 0.02, 0], [maya, twin]), null) // two voices about as close: no guess
  assert.equal(whoseVoice([1, 0, 0], []), null)
})

test('cosine, average and resample', () => {
  assert.equal(cosine([1, 0], [1, 0]), 1)
  assert.equal(cosine([1, 0], [0, 0]), 0)
  assert.deepEqual(average([[1, 2], [3, 4]]), [2, 3])
  assert.equal(resample(new Float32Array(48_000), 48_000).length, 16_000)
  const same = new Float32Array([1, 2, 3])
  assert.equal(resample(same, 16_000), same)
})

test('voiced: the silence around what was said is left out, so it is the voice that is compared', () => {
  const rate = 16_000
  const clip = new Float32Array(rate * 3) // 3 s: 1 s quiet, 1 s talking, 1 s quiet
  for (let i = rate; i < rate * 2; i++) clip[i] = Math.sin(i / 7) * 0.2
  for (let i = 0; i < clip.length; i++) if (i < rate || i >= rate * 2) clip[i] += (i % 3 - 1) * 0.0005 // a room's hiss
  const v = voiced(clip)
  assert.ok(v.length >= rate * 0.9 && v.length <= rate * 1.1, String(v.length))
  assert.equal(voiced(new Float32Array(rate * 2)).length, 0, 'only quiet: nothing')
})

test('whoseVoice: each learned take counts too, and the closest takes the score', () => {
  const alex = { memberId: 'p', name: 'Alex', vec: [0.7, 0.7, 0], takes: [[1, 0, 0], [0, 1, 0]] }
  assert.equal(whoseVoice([1, 0.05, 0], [alex])?.name, 'Alex', 'like one take, even if not like the average')
  const r = scoreVoices([1, 0.05, 0], [alex, leo])
  assert.equal(r[0].name, 'Alex')
  assert.ok(r[0].score > 0.99)
})

test('the bar: a near match counts, a far one does not', () => {
  assert.ok(SAME_VOICE <= 0.8 && SAME_VOICE >= 0.7, String(SAME_VOICE))
  const near = [Math.cos(0.55), Math.sin(0.55), 0] // cosine about 0.85 to Maya
  assert.equal(whoseVoice(near, [maya])?.name, 'Maya')
  const far = [Math.cos(0.9), Math.sin(0.9), 0] // about 0.62
  assert.equal(whoseVoice(far, [maya]), null)
})

test('friends: names from the list once each, and any whose voice is still here', () => {
  assert.deepEqual(friendNames(' Nova, Kim,nova ,,'), ['Nova', 'Kim'])
  assert.deepEqual(friendNames(null), [])
  const kept = { memberId: friendId('Robin'), name: 'Robin', vec: [1] }
  assert.deepEqual(friendsHere('Nova', [maya, kept]).map(f => [f.id, f.name]), [['friend:nova', 'Nova'], ['friend:robin', 'Robin']])
})

test('heardClipMs: about as long as they talked, within bounds', () => {
  assert.equal(heardClipMs(0), 2500)
  assert.equal(heardClipMs(3000), 4500)
  assert.equal(heardClipMs(20_000), 7000)
})
