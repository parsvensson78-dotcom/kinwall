// The voice assistant's wake word and speech pieces (src/assistant.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wakeish, wakeHow, nextHistory, speechChunks, wakeHeard, wakeMatch, wakeNames, interruptedBy, sentenceSplitter, speakable } from '../src/assistant.ts'

const WAKE = ['Hej Bengt', 'Hej Bengan']

test('wakeNames: the name after the greeting', () => {
  assert.deepEqual(wakeNames(WAKE), ['bengt', 'bengan'])
  assert.deepEqual(wakeNames(['Hey Bengt']), ['bengt'])
})

test('wakeMatch: the greeting and the name wake it, and what follows is the question', () => {
  assert.equal(wakeMatch('Hej Bengt', WAKE), '')
  assert.equal(wakeMatch('hej Bengan, vad blir det för mat idag?', WAKE), 'vad blir det för mat idag')
  assert.equal(wakeMatch('Hej Bengt det är Signe jag har bäddat sängen', WAKE), 'det är signe jag har bäddat sängen')
  assert.equal(wakeMatch('Hej Jöta', ['Hej Göta']), '')
  assert.equal(wakeMatch('hej göte vad är klockan', ['Hej Göta']), 'vad är klockan')
  assert.equal(wakeMatch('hej yota', ['Hej Göta']), '')
  assert.equal(wakeMatch('mamma sa hej bengt', WAKE), '', 'anywhere in what was heard')
})

test('wakeMatch: how speech recognition mishears it still counts', () => {
  for (const heard of ['Hey Bengt', 'Hallå Bengt', 'hej bengts', 'hej bänkt', 'Hej Bengtan', 'hej bengen']) assert.notEqual(wakeMatch(heard, WAKE), null, heard)
})

test('wakeMatch: ordinary talk in the hallway does not wake it', () => {
  for (const heard of ['hej mamma', 'bengt', 'hej', 'hej bert', 'vi ska till Bengts', 'hejsan hoppsan', 'hej ben']) assert.equal(wakeMatch(heard, WAKE), null, heard)
})

test('wakeHeard: hellos and goodbyes wake it and are answered in kind; the name alone wakes it with a question', () => {
  assert.deepEqual(wakeHeard('God morgon Bengt!', WAKE), { rest: '', greeting: 'god morgon' })
  assert.deepEqual(wakeHeard('tjena bengt läget', WAKE), { rest: 'läget', greeting: 'tjena' })
  assert.deepEqual(wakeHeard('hej då Bengt', WAKE), { rest: '', greeting: 'hej då' })
  assert.deepEqual(wakeHeard('Hej Bengt', WAKE), { rest: '', greeting: '' })
  assert.deepEqual(wakeHeard('Bengt, vad blir det för mat?', WAKE), { rest: 'vad blir det för mat', greeting: '' })
  assert.equal(wakeHeard('bengt kom', WAKE), null)
  assert.equal(wakeHeard('god morgon mamma', WAKE), null)
})

test('wakeHeard: Konrad is heard however the browser spells him', () => {
  const k = ['Hej Konrad', 'Hej Bengt']
  for (const heard of ['hej Konrad', 'hej Conrad', 'hej konrads', 'god morgon conrad', 'tjena Konrad']) assert.notEqual(wakeHeard(heard, k), null, heard)
  assert.equal(wakeHeard('hej Bengt', k)?.rest, '') // the old name still works for a while
  assert.equal(wakeHeard('hej Konstantin', k), null)
  for (const heard of ['hej kunrad', 'hej kondrad', 'hej konrat']) assert.notEqual(wakeHeard(heard, k), null, heard) // a child's "Konrad"
  for (const heard of ['hej konst', 'hej kanada', 'hej mamma']) assert.equal(wakeHeard(heard, k), null, heard)
})

test('wakeHeard: the name said to him at the end of something short wakes it, talk about him does not', () => {
  const k = ['Hej Konrad', 'Hej Bengt']
  assert.deepEqual(wakeHeard('Du är bäst Konrad!', k), { rest: 'du är bäst', greeting: '' })
  assert.deepEqual(wakeHeard('tack Konrad', k), { rest: 'tack', greeting: '' })
  for (const heard of ['vi ska till Konrads', 'jag pratade med Konrad', 'det här är Konrads', 'han heter Konrad', 'vet du vad jag tycker om dig när du är som bäst Konrad']) assert.equal(wakeHeard(heard, k), null, heard)
})

test('wakeHow: a hello needs no confidence, and "Hej Konrad" said as one word still wakes it', () => {
  const k = ['Hej Konrad', 'Hej Bengt']
  assert.equal(wakeHow('Hej Konrad', k)?.hello, true)
  assert.equal(wakeHow('god morgon Konrad', k)?.hello, true)
  assert.equal(wakeHow('Konrad vad blir det för mat', k)?.hello, false)
  assert.equal(wakeHow('du är bäst Konrad', k)?.hello, false)
  assert.deepEqual(wakeHow('hejkonrad', k), { rest: '', greeting: '', hello: true })
  assert.deepEqual(wakeHeard('heykonrad spela musik', k), { rest: 'spela musik', greeting: '' })
  assert.equal(wakeHow('hejsanhoppsan', k), null)
})

test('wakeish: greetings and name-like words are kept for the settings, everyday talk is not', () => {
  const k = ['Hej Konrad', 'Hej Bengt']
  for (const heard of ['hej kom rad', 'god morgon', 'konstigt', 'tjena']) assert.equal(wakeish(heard, k), true, heard)
  for (const heard of ['vad blir det för mat', 'ok vi går nu', 'mamma kan du']) assert.equal(wakeish(heard, k), false, heard)
})

test('speechChunks: whole sentences, none too long', () => {
  assert.deepEqual(speechChunks('Hej! Idag är det fredag. Maya har simning klockan fyra.', 30), ['Hej! Idag är det fredag.', 'Maya har simning klockan fyra.'])
  const long = 'a'.repeat(500)
  assert.ok(speechChunks(long, 220).every(c => c.length <= 220))
  assert.deepEqual(speechChunks('   '), [])
})

test('nextHistory: question and answer go on, oldest drop off', () => {
  let h = nextHistory([], 'Vad är klockan?', 'Hon är tio.')
  assert.deepEqual(h, [{ role: 'user', text: 'Vad är klockan?' }, { role: 'assistant', text: 'Hon är tio.' }])
  for (let i = 0; i < 10; i++) h = nextHistory(h, `q${i}`, `a${i}`)
  assert.equal(h.length, 8)
  assert.equal(h[0].role, 'user')
})

test('voices: a Swedish man first, natural voices before robotic ones, a saved pick kept', async () => {
  const { pickVoice, voicesFor } = await import('../src/assistant.ts')
  const voices = [
    { name: 'Google US English', lang: 'en-US' },
    { name: 'Microsoft Sofie Online (Natural) - Swedish (Sweden)', lang: 'sv-SE' },
    { name: 'Google svenska', lang: 'sv-SE' },
    { name: 'Microsoft Mattias Online (Natural) - Swedish (Sweden)', lang: 'sv-SE' },
  ]
  assert.deepEqual(voicesFor(voices, 'sv-SE').map(v => v.name.split(' ')[1]), ['Mattias', 'Sofie', 'svenska'])
  assert.equal(pickVoice(voices, 'sv-SE'), 'Microsoft Mattias Online (Natural) - Swedish (Sweden)')
  assert.equal(pickVoice(voices, 'sv-SE', 'Google svenska'), 'Google svenska')
  assert.equal(pickVoice(voices, 'sv-SE', 'Gone voice'), 'Microsoft Mattias Online (Natural) - Swedish (Sweden)')
  assert.equal(pickVoice([], 'sv-SE'), null)
})

const SAID = 'Idag ska Maya till simningen klockan fyra, och sedan blir det tacos till middag.'

test('interruptedBy: hears a stop word, or its name, said over it', () => {
  assert.equal(interruptedBy('stopp', SAID, ['Hej Bengt']), true)
  assert.equal(interruptedBy('Bengt vänta', SAID, ['Hej Bengt']), true)
  assert.equal(interruptedBy('tyst', SAID, ['Hej Bengt']), true)
  assert.equal(interruptedBy('stop', 'Today Maya has swimming.', ['Hey Bengt']), true)
})

test('interruptedBy: ignores its own voice coming back through the microphone', () => {
  assert.equal(interruptedBy('simningen klockan fyra', SAID, ['Hej Bengt']), false)
  assert.equal(interruptedBy('och sedan blir det tacos', SAID, ['Hej Bengt']), false)
  assert.equal(interruptedBy('', SAID, ['Hej Bengt']), false)
})

test('interruptedBy: ignores a stop word it is saying itself', () => {
  const own = 'Det är dags att sluta spela nu och vänta på maten.'
  assert.equal(interruptedBy('sluta spela nu och vänta', own, ['Hej Bengt']), false)
  assert.equal(interruptedBy('Bengt sluta', 'Bengt tycker att du är bäst.', ['Hej Bengt']), true, 'a short shout still counts')
})

test('wakeMatch: "Hej Göta" wakes the one you call, not Bengt', () => {
  assert.equal(wakeMatch('hej göta vad gör du', ['Hej Göta']), 'vad gör du')
  assert.equal(wakeMatch('Hej Göta!', ['Hej Göta']), '')
  assert.equal(wakeMatch('hej göta', WAKE), null)
  assert.equal(wakeMatch('hej bengt', ['Hej Göta']), null)
})

test('voicePieces: the first sentence alone, so the voice starts sooner, then bigger pieces', async () => {
  const { voicePieces } = await import('../src/assistant.ts')
  assert.deepEqual(voicePieces('Hej Maya! Idag blir det tacos. Sen ska du till simningen klockan fyra. Glöm inte handduken!'),
    ['Hej Maya!', 'Idag blir det tacos. Sen ska du till simningen klockan fyra. Glöm inte handduken!'])
  assert.deepEqual(voicePieces('Bara en mening.'), ['Bara en mening.'])
  assert.deepEqual(voicePieces(''), [])
  const long = 'Ett. ' + 'Ord '.repeat(200) + '.'
  assert.ok(voicePieces(long).every(p => p.length <= 400))
})

test('sentenceSplitter: whole sentences as soon as they are complete, short ones joined, markdown out', () => {
  const s = sentenceSplitter()
  assert.deepEqual(s.push('Idag ska **Maya** till sim'), [])
  assert.deepEqual(s.push('ningen klockan fyra. Leo'), ['Idag ska Maya till simningen klockan fyra.'])
  assert.deepEqual(s.push(' har fotboll. Bra! Och'), ['Leo har fotboll.'])
  assert.deepEqual(s.push(' i morgon är det fredag.'), [])
  assert.deepEqual(s.end(), ['Bra! Och i morgon är det fredag.'])
  assert.deepEqual(s.end(), [])
  const one = sentenceSplitter()
  assert.deepEqual(one.push('Ja!'), [])
  assert.deepEqual(one.end(), ['Ja!'])
  assert.equal(speakable('Se [här](https://x.se) - *nu*'), 'Se här - nu')
})
