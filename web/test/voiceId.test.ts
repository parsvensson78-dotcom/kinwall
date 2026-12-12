// Recognizing voices on the screen (src/voiceId.ts): the comparing, not the model.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { average, cosine, resample, whoseVoice } from '../src/voiceId.ts'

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
