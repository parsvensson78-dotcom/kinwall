// Who is talking in a call (src/whoTalks.ts): the voice's guesses, and what people say about themselves.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SURE_VOICE, WhoTalks, saidWho } from '../src/whoTalks.ts'
import { SAME_VOICE, type VoiceFound } from '../src/voiceId.ts'

const names = ['Alex', 'Sam', 'Maya', 'Leo']
/** How a clip compared: closest first, with a match when the closest is over the bar. */
const heard = (...scores: [string, number][]): VoiceFound => ({
  who: scores[0] && scores[0][1] >= SAME_VOICE ? { memberId: scores[0][0], name: scores[0][0], vec: [] } : null,
  scores: scores.map(([name, score]) => ({ name, score })),
})
const nothing = heard()

test('saidWho: who they say they are, or are not', () => {
  assert.deepEqual(saidWho('Nej, jag är inte Leo!', names), { not: 'Leo' })
  assert.deepEqual(saidWho('Det är inte leo som pratar', names), { not: 'Leo' })
  assert.deepEqual(saidWho("I'm not Leo", names), { not: 'Leo' })
  assert.deepEqual(saidWho('Jag är inte Leo, jag är Maya', names), { is: 'Maya' })
  assert.deepEqual(saidWho('Det är Maya!', names), { is: 'Maya' })
  assert.deepEqual(saidWho('Hej, det är Maya här.', names), { is: 'Maya' })
  assert.deepEqual(saidWho('Jag heter Nova', names), { is: 'Nova' }, 'a friend nobody told it about')
})

test('saidWho: talk about others, or about being hungry, says nothing', () => {
  for (const s of ['Det är Maya som ska duka', 'Jag är hungrig', 'Jag är inte trött', 'Var är Leo?', 'Vad är det för mat?', 'Jag heter inte så'])
    assert.equal(saidWho(s, names), null, s)
})

test('saidWho: a plain no counts only as the answer to "is it Leo?"', () => {
  assert.deepEqual(saidWho('Nej!', names, 'Hej! Är det Leo?', 'Leo'), { not: 'Leo' })
  assert.deepEqual(saidWho('Nä', names, 'Är det du, Leo?', 'Leo'), { not: 'Leo' })
  assert.equal(saidWho('Nej', names, 'Vill du spela med Leo?', 'Leo'), null)
  assert.equal(saidWho('Nej', names, 'Är det Leo som ska duka?', 'Leo'), null)
})

test('a clear match is told once; a middling one only as a maybe, until it gets clear', () => {
  const w = new WhoTalks(names)
  assert.deepEqual(w.next(heard(['Leo', SAME_VOICE + 0.02], ['Maya', 0.6])), { kind: 'maybe', name: 'Leo' })
  assert.equal(w.current?.sure, false)
  assert.deepEqual(w.next(heard(['Leo', SAME_VOICE + 0.03], ['Maya', 0.6])), { kind: 'same', name: 'Leo' })
  assert.deepEqual(w.next(heard(['Leo', SURE_VOICE + 0.02], ['Maya', 0.6])), { kind: 'first', name: 'Leo' })
  assert.deepEqual(w.next(heard(['Leo', SURE_VOICE + 0.02], ['Maya', 0.6])), { kind: 'same', name: 'Leo' })
})

test('two voices nearly as close: not sure, however high', () => {
  assert.equal(new WhoTalks(names).next(heard(['Leo', 0.93], ['Maya', 0.9])).kind, 'maybe')
})

test('someone who says they are not Leo is never guessed as Leo again in that call', () => {
  const w = new WhoTalks(names)
  assert.equal(w.next(heard(['Leo', 0.9])).kind, 'first')
  assert.deepEqual(w.next(heard(['Leo', 0.9]), 'Jag är inte Leo'), { kind: 'denied', name: 'Leo' })
  assert.equal(w.current, null)
  for (let i = 0; i < 3; i++) assert.deepEqual(w.next(heard(['Leo', 0.95]), 'Spela en låt'), { kind: 'unsure' })
  assert.deepEqual(w.next(heard(['Leo', 0.95]), 'Nu är jag här, det är Leo'), { kind: 'said', name: 'Leo' })
})

test('a friend who says their name keeps it, even when the voice sounds like Leo', () => {
  const w = new WhoTalks(names)
  w.next(heard(['Leo', 0.9]))
  assert.deepEqual(w.next(heard(['Leo', 0.9]), 'Jag heter Nova'), { kind: 'said', name: 'Nova' })
  assert.deepEqual(w.next(heard(['Leo', 0.9]), 'Berätta en saga'), { kind: 'unsure' })
  assert.equal(w.current?.name, 'Nova')
})

test('someone else taking over: told when sure; Leo can come back after Maya said who she is', () => {
  const w = new WhoTalks(names)
  w.next(heard(['Leo', 0.9], ['Maya', 0.5]))
  assert.deepEqual(w.next(heard(['Maya', 0.9], ['Leo', 0.5]), 'Det är Maya'), { kind: 'said', name: 'Maya' })
  assert.deepEqual(w.next(heard(['Leo', 0.9], ['Maya', 0.5])), { kind: 'new', name: 'Leo', before: 'Maya' })
  assert.deepEqual(w.next(heard(['Maya', 0.8], ['Leo', 0.6])), { kind: 'maybe', name: 'Maya' })
  assert.deepEqual(w.next(heard(['Leo', 0.82], ['Maya', 0.79])), { kind: 'unsure' }, 'it could still be Maya')
})

test('an unknown voice clearly not the one before is someone else; a near miss or a short clip is not', () => {
  const w = new WhoTalks(names)
  assert.deepEqual(w.next(heard(['Leo', 0.2])), { kind: 'unsure' })
  w.next(heard(['Leo', 0.9]))
  assert.deepEqual(w.next(nothing), { kind: 'unsure' })
  assert.deepEqual(w.next(heard(['Leo', SAME_VOICE - 0.05])), { kind: 'unsure' })
  assert.deepEqual(w.next(heard(['Leo', 0.4])), { kind: 'other', before: 'Leo' })
  assert.equal(w.current, null)
})
