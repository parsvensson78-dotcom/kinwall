// node --test test/ (npm test). What's said between the wake word and the call's tone (wakeTail.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { saidBeforeTone } from '../src/assistant.ts'
import { wakeTail } from '../src/wakeTail.ts'
import type { Recognition } from '../src/assistantShared.ts'

test('saidBeforeTone: only what the call has not been told', () => {
  assert.equal(saidBeforeTone(undefined, 'vad blir det för mat', false), 'vad blir det för mat')
  assert.equal(saidBeforeTone(undefined, 'pausa', false), 'pausa')
  assert.equal(saidBeforeTone(undefined, 'du', false), undefined) // a stray word the browser added
  assert.equal(saidBeforeTone(undefined, '', false), undefined)
  assert.equal(saidBeforeTone('vad blir det', 'vad blir det för mat', false), 'vad blir det för mat') // went on after a pause
  assert.equal(saidBeforeTone('vad blir det för mat', 'Vad blir det för mat?', false), undefined) // the same, written down neatly
  assert.equal(saidBeforeTone('God morgon Konrad!', 'God morgon Konrad!', true), undefined)
})

/** A stand-in for the browser's recognition: `hears` is a result, stop() ends it after `last`. */
function fake(last?: string) {
  const calls: string[] = []
  const rec = {
    lang: '', continuous: true, interimResults: true, maxAlternatives: 1, onresult: null, onerror: null, onend: null,
    start() {}, abort() { calls.push('abort') },
    stop() { calls.push('stop'); setTimeout(() => { if (last) hears(last); rec.onend?.() }, 5) },
  } as Recognition
  const hears = (text: string) => rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] })
  return { rec, hears, calls }
}
const read = (e: Parameters<NonNullable<Recognition['onresult']>>[0]) => e.results[0][0].transcript
const opts = { sent: undefined, said: '', greeted: () => false, read }

test('wakeTail: what is said until the tone is shown as it comes, and given whole with the last words', async () => {
  const f = fake('hur gammal är hon')
  let done = 0
  const tail = wakeTail(f.rec, { ...opts, done: () => done++ })
  const shown: string[] = []
  tail.onHeard = t => shown.push(t)
  f.hears('hur gammal')
  assert.equal(await tail.finish(), 'hur gammal är hon')
  assert.deepEqual(shown, ['hur gammal', 'hur gammal är hon'])
  assert.equal(f.calls[0], 'stop', 'not aborted first: the last words would be lost')
  assert.equal(done, 1)
})

test('wakeTail: a question the call has not been told is given as the browser wrote it down in the end', async () => {
  const sent = 'lägg till hägg på listan'
  assert.equal(await wakeTail(fake('lägg till ägg på listan').rec, { ...opts, sent, said: sent }).finish(true), 'lägg till ägg på listan')
  assert.equal(await wakeTail(fake('lägg till ägg på listan').rec, { ...opts, sent, said: sent }).finish(), undefined, 'told already: not asked twice')
})

test('wakeTail: nothing said is nothing to tell, and a browser that already stopped still gives what it heard', async () => {
  assert.equal(await wakeTail(fake().rec, opts).finish(), undefined)
  const f = fake()
  const tail = wakeTail(f.rec, opts)
  f.hears('tänd i köket')
  f.rec.onend?.()
  assert.equal(await tail.finish(), 'tänd i köket')
})

test('wakeTail: cancelled, it stops at once and tells nothing', async () => {
  const f = fake()
  let done = 0
  const tail = wakeTail(f.rec, { ...opts, said: 'tänd i köket', done: () => done++ })
  tail.cancel()
  tail.cancel()
  assert.deepEqual(f.calls, ['abort'])
  assert.equal(done, 1)
  assert.equal(await tail.finish(), undefined)
})

test('wakeTail: a browser that never answers stop() does not hold what was heard back', async () => {
  const f = fake()
  f.rec.stop = () => {}
  assert.equal(await wakeTail(f.rec, { ...opts, said: 'tänd i köket' }).finish(), 'tänd i köket')
})
