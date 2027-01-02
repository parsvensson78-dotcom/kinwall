// node --test test/ (npm test). What a screen gathers to find faults in talks (talkTrace.ts).
import { afterEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'

const kept = new Map<string, string>()
Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v) }, removeItem: (k: string) => { kept.delete(k) } } })
const { TRACE_FOR_MS, base64, guessesOf, note, notePiece, setTrace, traceEnd, traceOn, traceSender, traceStart } = await import('../src/talkTrace.ts')

type Sent = { kind: string; events: { t: number; k: string; text?: unknown }[] }
const sent: Sent[] = []
traceSender.post = (kind, events) => { sent.push({ kind, events }) }
afterEach(() => { setTrace(false); mock.timers.reset(); sent.length = 0 })

test('off, nothing is gathered or sent; on, it turns itself off after a week', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 })
  traceStart('woke'); note('browser'); traceEnd('call over')
  mock.timers.tick(10_000)
  assert.equal(sent.length, 0)
  setTrace(true)
  assert.equal(traceOn(), true)
  assert.equal(traceOn(Date.now() + TRACE_FOR_MS + 1), false)
})

test('a talk is sent once it is over, its pieces joined, with a call dialed again in the same one', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 })
  setTrace(true)
  traceStart('woke')
  mock.timers.tick(500)
  traceStart('call', { retry: false })
  notePiece('call heard', 'vad blir')
  notePiece('call heard', ' det')
  traceEnd('call over')
  mock.timers.tick(1_000)
  traceStart('call', { retry: true })
  mock.timers.tick(10_000)
  assert.equal(sent.length, 0, 'dialed again: still going')
  traceEnd('call over')
  mock.timers.tick(5_000)
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].events.map(e => e.k), ['woke', 'call', 'call heard', 'call over', 'call', 'call over'])
  assert.equal(sent[0].events[2].text, 'vad blir det')
  assert.equal(sent[0].events[1].t, 500)
  note('late')
  mock.timers.tick(10_000)
  assert.equal(sent.length, 1)
})

test('guessesOf and base64', () => {
  assert.deepEqual(guessesOf([{ transcript: ' hej Konrad', confidence: 0.456 }, { transcript: 'hej kamrat' }]), ['hej Konrad (46)', 'hej kamrat (0)'])
  assert.equal(atob(base64(new Uint8Array(20_000).fill(65).buffer)).length, 20_000)
})
