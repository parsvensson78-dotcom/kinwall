// The voice assistant's wake word and speech pieces (src/assistant.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LONGEST_AFTER_WAKE_MS, hasName, helloAtEnd, plainTalk, helloBefore, questionAfterWake, restOfBest, sinceWake, wakeLength, spelledAtHome, waitAfterWake, wakeish, wakeHow, nextHistory, speechChunks, wakeNames, interruptedBy, sentenceSplitter, speakable, usedMicName } from '../src/assistant.ts'

// What the wake word was followed by, and the greeting said with it (wakeHow, without the hello flag).
const wakeHeard = (heard: string, words: string[]) => { const w = wakeHow(heard, words); return w && { rest: w.rest, greeting: w.greeting } }
const wakeMatch = (heard: string, words: string[]) => wakeHow(heard, words)?.rest ?? null

const WAKE = ['Hej Konrad']

test('wakeNames: the name after the greeting', () => {
  assert.deepEqual(wakeNames(WAKE), ['konrad'])
  assert.deepEqual(wakeNames(['Hey Konrad', 'Hej Göta']), ['konrad', 'göta'])
})

test('wakeMatch: the greeting and the name wake it, and what follows is the question', () => {
  assert.equal(wakeMatch('Hej Konrad', WAKE), '')
  assert.equal(wakeMatch('hej Konrad, vad blir det för mat idag?', WAKE), 'vad blir det för mat idag')
  assert.equal(wakeMatch('Hej Konrad det är Maya jag har bäddat sängen', WAKE), 'det är maya jag har bäddat sängen')
  assert.equal(wakeMatch('Hej Jöta', ['Hej Göta']), '')
  assert.equal(wakeMatch('hej göte vad är klockan', ['Hej Göta']), 'vad är klockan')
  assert.equal(wakeMatch('hej yota', ['Hej Göta']), '')
  assert.equal(wakeMatch('mamma sa hej konrad', WAKE), '', 'anywhere in what was heard')
})

test('wakeMatch: how speech recognition mishears it still counts', () => {
  for (const heard of ['Hey Konrad', 'Hallå Konrad', 'hej konrads', 'Hej Conrad', 'hej kunrad', 'hej kondrad']) assert.notEqual(wakeMatch(heard, WAKE), null, heard)
})

test('wakeMatch: ordinary talk in the hallway does not wake it', () => {
  for (const heard of ['hej mamma', 'konrad', 'hej', 'hej konny', 'vi ska till Konrads', 'hejsan hoppsan', 'hej kon']) assert.equal(wakeMatch(heard, WAKE), null, heard)
})

test('wakeHeard: hellos and goodbyes wake it and are answered in kind; the name alone wakes it with a question', () => {
  assert.deepEqual(wakeHeard('God morgon Konrad!', WAKE), { rest: '', greeting: 'god morgon' })
  assert.deepEqual(wakeHeard('tjena konrad läget', WAKE), { rest: 'läget', greeting: 'tjena' })
  assert.deepEqual(wakeHeard('hej då Konrad', WAKE), { rest: '', greeting: 'hej då' })
  assert.deepEqual(wakeHeard('Hej Konrad', WAKE), { rest: '', greeting: '' })
  assert.deepEqual(wakeHeard('Konrad, vad blir det för mat?', WAKE), { rest: 'vad blir det för mat', greeting: '' })
  assert.equal(wakeHeard('konrad kom', WAKE), null)
  assert.equal(wakeHeard('god morgon mamma', WAKE), null)
})

test('wakeHeard: Konrad is heard however the browser spells him', () => {
  const k = WAKE
  for (const heard of ['hej Konrad', 'hej Conrad', 'hej konrads', 'god morgon conrad', 'tjena Konrad']) assert.notEqual(wakeHeard(heard, k), null, heard)
  assert.equal(wakeHeard('hej Konstantin', k), null)
  for (const heard of ['hej kunrad', 'hej kondrad', 'hej konrat']) assert.notEqual(wakeHeard(heard, k), null, heard) // a child's "Konrad"
  for (const heard of ['hej konst', 'hej kanada', 'hej mamma']) assert.equal(wakeHeard(heard, k), null, heard)
})

test('wakeHow: after a hello, the Swedish words speech recognition puts in place of "Konrad" still wake it', () => {
  const k = WAKE
  // Same sounds in another word ("kamrat"), the name in two pieces ("kom rad"), a hello heard as "ej" or "heja".
  for (const heard of ['Hej kamrat', 'hej komrad', 'hej kom rad', 'Hej kon rad vad är klockan', 'hej con rad', 'ej konrad', 'heja Konrad', 'haj konrad']) {
    assert.notEqual(wakeHow(heard, k), null, heard)
    assert.equal(wakeHow(heard, k)?.hello, true, heard)
  }
  assert.equal(wakeHow('Hej kon rad vad är klockan', k)?.rest, 'vad är klockan')
  assert.equal(wakeHow('hej kamrat spela musik', k)?.rest, 'spela musik')
  // Not without the hello, and not everyday words that only start the same.
  for (const heard of ['kamrat', 'min kamrat', 'jag har en kamrat i skolan', 'hej kompis', 'hej konny', 'hej kan du', 'hej kom hit', 'hej kolla här', 'hej killar', 'hej kanske', 'hej kanada', 'hej kon']) assert.equal(wakeHow(heard, k), null, heard)
})

test('helloAtEnd: a hello the browser wrote down on its own, for the name in what it hears next', () => {
  assert.equal(helloAtEnd('Hej!'), 'hej')
  assert.equal(helloAtEnd('mamma god morgon'), 'god morgon')
  assert.equal(helloAtEnd('hej då'), 'hej då')
  assert.equal(helloAtEnd('ok'), '') // too common on its own
  assert.equal(helloAtEnd('hej mamma'), '')
  // Assistant.tsx then hears "Konrad, vad blir det för mat?" as said after it.
  assert.deepEqual(wakeHow(`${helloAtEnd('Hej')} Konrad`, WAKE), { rest: '', greeting: '', hello: true })
  assert.equal(wakeHow('Konrad', WAKE), null) // the name alone, without it, is a name in passing
})

test('wakeHeard: the name said to him at the end of something short wakes it, talk about him does not', () => {
  const k = WAKE
  assert.deepEqual(wakeHeard('Du är bäst Konrad!', k), { rest: 'du är bäst', greeting: '' })
  assert.deepEqual(wakeHeard('tack Konrad', k), { rest: 'tack', greeting: '' })
  for (const heard of ['vi ska till Konrads', 'jag pratade med Konrad', 'det här är Konrads', 'han heter Konrad', 'vet du vad jag tycker om dig när du är som bäst Konrad']) assert.equal(wakeHeard(heard, k), null, heard)
})

test('wakeHow: a hello needs no confidence, and "Hej Konrad" said as one word still wakes it', () => {
  const k = WAKE
  assert.equal(wakeHow('Hej Konrad', k)?.hello, true)
  assert.equal(wakeHow('god morgon Konrad', k)?.hello, true)
  assert.equal(wakeHow('Konrad vad blir det för mat', k)?.hello, false)
  assert.equal(wakeHow('du är bäst Konrad', k)?.hello, false)
  assert.deepEqual(wakeHow('hejkonrad', k), { rest: '', greeting: '', hello: true })
  assert.deepEqual(wakeHeard('heykonrad spela musik', k), { rest: 'spela musik', greeting: '' })
  assert.equal(wakeHow('hejsanhoppsan', k), null)
})

test('wakeish: greetings and name-like words are kept for the settings, everyday talk is not', () => {
  const k = WAKE
  for (const heard of ['hej kom rad', 'god morgon', 'konstigt', 'tjena']) assert.equal(wakeish(heard, k), true, heard)
  for (const heard of ['vad blir det för mat', 'ok vi går nu', 'mamma kan du']) assert.equal(wakeish(heard, k), false, heard)
})

test('hasName: the name anywhere in what was heard, however it is spelled', () => {
  for (const heard of ['vi ska till Konrads', 'jag pratade med conrad idag', 'Konrad']) assert.equal(hasName(heard, WAKE), true, heard)
  for (const heard of ['kom hit', 'konstigt', 'hej mamma']) assert.equal(hasName(heard, WAKE), false, heard)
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
  assert.equal(interruptedBy('stopp', SAID, ['Hej Konrad']), true)
  assert.equal(interruptedBy('Konrad vänta', SAID, ['Hej Konrad']), true)
  assert.equal(interruptedBy('tyst', SAID, ['Hej Konrad']), true)
  assert.equal(interruptedBy('stop', 'Today Maya has swimming.', ['Hey Konrad']), true)
})

test('interruptedBy: ignores its own voice coming back through the microphone', () => {
  assert.equal(interruptedBy('simningen klockan fyra', SAID, ['Hej Konrad']), false)
  assert.equal(interruptedBy('och sedan blir det tacos', SAID, ['Hej Konrad']), false)
  assert.equal(interruptedBy('', SAID, ['Hej Konrad']), false)
})

test('interruptedBy: ignores a stop word it is saying itself', () => {
  const own = 'Det är dags att sluta spela nu och vänta på maten.'
  assert.equal(interruptedBy('sluta spela nu och vänta', own, ['Hej Konrad']), false)
  assert.equal(interruptedBy('Konrad sluta', 'Konrad tycker att du är bäst.', ['Hej Konrad']), true, 'a short shout still counts')
})

test('wakeMatch: "Hej Göta" wakes the one you call, not Konrad', () => {
  assert.equal(wakeMatch('hej göta vad gör du', ['Hej Göta']), 'vad gör du')
  assert.equal(wakeMatch('Hej Göta!', ['Hej Göta']), '')
  assert.equal(wakeMatch('hej göta', WAKE), null)
  assert.equal(wakeMatch('hej konrad', ['Hej Göta']), null)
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

test('waitAfterWake: "Hej Konrad" alone waits a moment for the question said in the same breath', () => {
  // Only the hello so far: a short wait, so "Hej Konrad, vad blir det för mat?" is caught whole,
  // without a greeting in between; "Hej Konrad" alone still starts within a second.
  assert.ok(waitAfterWake(true) >= 700 && waitAfterWake(true) <= 1000)
  // Words came after the name: wait for a pause, a little longer than a breath.
  assert.ok(waitAfterWake(false) > waitAfterWake(true) && waitAfterWake(false) <= 1500)
})

test('waitAfterWake: music or talk in the room never holds the call back for long', () => {
  // Every word the browser hears starts the pause again; with a radio on it never comes. So the wait
  // also ends a fixed time after the wake word, whatever is still being heard.
  assert.equal(waitAfterWake(false, 0), waitAfterWake(false))
  assert.equal(waitAfterWake(false, LONGEST_AFTER_WAKE_MS - 400), 400)
  assert.equal(waitAfterWake(true, LONGEST_AFTER_WAKE_MS - 400), 400)
  assert.equal(waitAfterWake(false, LONGEST_AFTER_WAKE_MS), 0)
  assert.equal(waitAfterWake(false, LONGEST_AFTER_WAKE_MS + 5000), 0)
  // Long enough for a child's whole question, short enough not to feel broken.
  assert.ok(LONGEST_AFTER_WAKE_MS >= 6000 && LONGEST_AFTER_WAKE_MS <= 10_000)
})

test('questionAfterWake: one word after the wake word is asked when it is a command', () => {
  assert.equal(questionAfterWake('vad blir det för mat', false), 'vad blir det för mat')
  // "Hej Konrad, pausa": done, not answered with a hello.
  for (const word of ['pausa', 'stopp', 'Stopp', 'tyst', 'nästa', 'spela', 'fortsätt', 'högre', 'lägre']) assert.equal(questionAfterWake(word, false), word)
  // A stray word the browser added isn't a question: he just listens.
  assert.equal(questionAfterWake('du', false), undefined)
  assert.equal(questionAfterWake('tack', false), undefined)
  assert.equal(questionAfterWake('', false), undefined)
  // A greeting said in its own right goes to him as said.
  assert.equal(questionAfterWake('God morgon Konrad!', true), 'God morgon Konrad!')
})

test('spelledAtHome: the call writes the name the family way, and a Swedish hello as one', () => {
  assert.equal(spelledAtHome('Hey Conrad, vad blir det för mat?', 'Konrad', 'sv'), 'Hej Konrad, vad blir det för mat?')
  assert.equal(spelledAtHome('Är det Conrads tur nu?', 'Konrad', 'sv'), 'Är det Konrads tur nu?')
  assert.equal(spelledAtHome('hey conrad', 'Konrad', 'sv'), 'Hej Konrad')
  assert.equal(spelledAtHome('Hey Conrad, what time is it?', 'Konrad', 'en'), 'Hey Konrad, what time is it?') // English stays English
  assert.equal(spelledAtHome('Konstantin och Conny', 'Konrad', 'sv'), 'Konstantin och Conny') // other names stay
  assert.equal(spelledAtHome('Hej Göte', 'Göta', 'sv'), 'Hej Göte')
})

test('helloBefore: a hello with something after it, so a missed wake word was likely meant for it', () => {
  assert.equal(helloBefore('hej kamrat'), true)
  assert.equal(helloBefore('god morgon mamma'), true)
  assert.equal(helloBefore('hej'), false)
  assert.equal(helloBefore('ok kom nu'), false)
  assert.equal(helloBefore('konstigt'), false)
})

test('restOfBest: the question is kept, and in the best guess\'s words, when the browser no longer writes the name', () => {
  // Woken by "hej konrad" in a first guess, which the browser then writes differently.
  const two = wakeLength('Hej Konrad', '')
  assert.equal(two, 2)
  assert.equal(restOfBest('Hej kompis lägg till ägg på inköpslistan', two), 'lägg till ägg på inköpslistan')
  // Woken by its fourth guess: the words after the name are still the best guess's.
  assert.equal(restOfBest('hej kompis lägg till ägg', wakeLength('Hej Konrad lägg till hägg', 'lägg till hägg')), 'lägg till ägg')
  // Talk before the hello, and the name last ("du är bäst Konrad").
  assert.equal(restOfBest('okej mamma hej kompis tänd i köket', wakeLength('okej mamma hej Konrad tänd', 'tänd')), 'tänd i köket')
  assert.equal(wakeLength('du är bäst Konrad', 'du är bäst'), 0)
  assert.equal(restOfBest('hej', two), '')
})

test('sinceWake: a phrase Chrome heard in pieces and then wrote down whole keeps each word once', () => {
  // "Hej Konrad stäng av" + "musiken" while it is still hearing (two results), then the whole phrase
  // as one final result: the piece that is gone no longer counts, or "musiken" is asked twice.
  const pieces = ['stäng av', 'musiken']
  const whole = sinceWake(0, pieces, 1, 0)
  assert.deepEqual(whole, { wakeAt: 0, parts: ['stäng av'] })
  assert.deepEqual(pieces, ['stäng av', 'musiken'], 'the pieces it was given are left as they were')
  // Pieces that are still there stay.
  assert.deepEqual(sinceWake(0, ['stäng av', 'musiken'], 2, 1).parts, ['stäng av', 'musiken'])
  assert.deepEqual(sinceWake(1, ['vad blir det', 'för mat'], 3, 2).parts, ['vad blir det', 'för mat'])
  // "Hej" + "Konrad stäng" as pieces, then "Hej Konrad stäng av" whole: that result is the wake word's now.
  assert.deepEqual(sinceWake(1, ['stäng'], 1, 0), { wakeAt: 0, parts: ['stäng'] })
  // A result list that only got shorter, with nothing written again: the wake word stays where it was.
  assert.deepEqual(sinceWake(2, ['stäng', 'av'], 2, 2), { wakeAt: 2, parts: ['stäng'] })
  // Not woken yet: nothing to keep.
  assert.deepEqual(sinceWake(-1, [], 2, 0), { wakeAt: -1, parts: [] })
})

test('plainTalk: everyday talk only, never anything like a hello or the name in any guess', () => {
  assert.equal(plainTalk(['vad blir det för mat ikväll'], WAKE), true)
  assert.equal(plainTalk(['ska vi gå ut med Viggo', 'ska vi gå ut med vigor'], WAKE), true)
  assert.equal(plainTalk(['vad blir det för mat', 'hej konrad vad blir det för mat'], WAKE), false)
  assert.equal(plainTalk(['jag pratade med conrad'], WAKE), false)
  assert.equal(plainTalk(['kom hit'], WAKE), false) // starts like the name: might be a miss
  assert.equal(plainTalk(['nu går vi hej'], WAKE), false)
  assert.equal(plainTalk([' '], WAKE), false)
})

test('usedMicName: the microphone the computer has picked, by its own name', () => {
  const mic = (deviceId: string, label: string) => ({ kind: 'audioinput', deviceId, label })
  assert.equal(usedMicName([{ kind: 'audiooutput', deviceId: 'default', label: 'Default - Speakers' }, mic('default', 'Default - XS LAV USB-C (1377:6004)'), mic('abc', 'Microphone Array (Realtek)')]), 'XS LAV USB-C')
  assert.equal(usedMicName([mic('default', 'Standard – Mikrofonmatris (Realtek(R) Audio)')]), 'Mikrofonmatris (Realtek(R) Audio)')
  assert.equal(usedMicName([mic('abc', 'Microphone Array (Realtek)')]), 'Microphone Array (Realtek)', 'no default entry (not Chrome): the first one')
  assert.equal(usedMicName([mic('default', '')]), '', 'not allowed to see names yet')
  assert.equal(usedMicName([]), '')
})
