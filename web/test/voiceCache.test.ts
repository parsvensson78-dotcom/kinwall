// node --test test/ (npm test). Lines kept on the device in the call voice (voiceCache.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keepable } from '../src/voiceCache.ts'

test('only short lines in the call voice are kept', () => {
  assert.equal(keepable('Bra jobbat, Maya!', 'live'), true)
  assert.equal(keepable('Bra jobbat, Maya!', 'tts'), false, 'a stand-in voice would stick')
  assert.equal(keepable('Bra jobbat, Maya!', null), false)
  assert.equal(keepable('x'.repeat(301), 'live'), false, 'an answer, not a line that comes back')
  assert.equal(keepable('  ', 'live'), false)
})
