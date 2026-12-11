// The voice assistant's wake word and speech pieces (src/assistant.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextHistory, speechChunks, wakeMatch, wakeNames } from '../src/assistant.ts'

const WAKE = ['Hej Bengt', 'Hej Bengan']

test('wakeNames: the name after the greeting', () => {
  assert.deepEqual(wakeNames(WAKE), ['bengt', 'bengan'])
  assert.deepEqual(wakeNames(['Hey Bengt']), ['bengt'])
})

test('wakeMatch: the greeting and the name wake it, and what follows is the question', () => {
  assert.equal(wakeMatch('Hej Bengt', WAKE), '')
  assert.equal(wakeMatch('hej Bengan, vad blir det för mat idag?', WAKE), 'vad blir det för mat idag')
  assert.equal(wakeMatch('Hej Bengt det är Signe jag har bäddat sängen', WAKE), 'det är signe jag har bäddat sängen')
  assert.equal(wakeMatch('mamma sa hej bengt', WAKE), '', 'anywhere in what was heard')
})

test('wakeMatch: how speech recognition mishears it still counts', () => {
  for (const heard of ['Hey Bengt', 'Hallå Bengt', 'hej bengts', 'hej bänkt', 'Hej Bengtan', 'hej bengen']) assert.notEqual(wakeMatch(heard, WAKE), null, heard)
})

test('wakeMatch: ordinary talk in the hallway does not wake it', () => {
  for (const heard of ['hej mamma', 'bengt', 'hej', 'hej bert', 'vi ska till Bengts', 'hejsan hoppsan', 'hej ben']) assert.equal(wakeMatch(heard, WAKE), null, heard)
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
