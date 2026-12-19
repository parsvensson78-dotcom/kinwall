import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TONE_NOTES, listeningTone } from '../src/listenTone.ts'

test('the listening tone is short and rising, and never throws without Web Audio', () => {
  const total = TONE_NOTES.reduce((sum, n) => sum + n.s, 0)
  assert.ok(total > 0.1 && total < 0.35, 'short enough to say "now", long enough to hear')
  assert.ok(TONE_NOTES.every((n, i) => i === 0 || n.hz > TONE_NOTES[i - 1].hz), 'rising, like a question')
  assert.doesNotThrow(() => listeningTone()) // node has no AudioContext
})
