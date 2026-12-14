// The voice assistant's surprises (surprise.ts): rock, paper, scissors best of three, tic-tac-toe
// fitted to age, and the lines he says, simplest for the youngest.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HANDS, matchWinner, myHand, roundOf, scoreAfter, surpriseLine, surpriseLines, tttSetup } from '../src/surprise.ts'

test('rock beats scissors, scissors beat paper, paper beats rock', () => {
  assert.equal(roundOf('rock', 'scissors'), 'you')
  assert.equal(roundOf('scissors', 'paper'), 'you')
  assert.equal(roundOf('paper', 'rock'), 'you')
  assert.equal(roundOf('rock', 'paper'), 'me')
  assert.equal(roundOf('paper', 'paper'), 'tie')
})

test('best of three: first to two rounds, ties count for nobody', () => {
  let s = { you: 0, me: 0 }
  s = scoreAfter(s, 'you'); s = scoreAfter(s, 'tie'); s = scoreAfter(s, 'me')
  assert.deepEqual(s, { you: 1, me: 1 })
  assert.equal(matchWinner(s), null)
  assert.equal(matchWinner(scoreAfter(s, 'you')), 'you')
  assert.equal(matchWinner(scoreAfter(s, 'me')), 'me')
})

test('against the youngest he picks the losing hand half the time; otherwise any hand', () => {
  for (const you of HANDS) assert.equal(roundOf(you, myHand(you, 'young', () => 0.1)), 'you')
  assert.equal(myHand('rock', 'older', () => 0.1), 'rock')
  assert.equal(myHand('rock', 'older', () => 0.99), 'paper')
  assert.equal(myHand('rock', 'young', () => 0.7), 'paper', 'the other half is a fair throw')
})

test('tic-tac-toe by age: easy for the youngest, and the oldest let him start', () => {
  assert.deepEqual(tttSetup('young'), { level: 'easy', first: 0 })
  assert.deepEqual(tttSetup('middle'), { level: 'medium', first: 0 })
  assert.deepEqual(tttSetup('older'), { level: 'medium', first: 1 })
})

test('his lines name the kid, and every line of an offer is fetched with the opening first', () => {
  assert.equal(surpriseLine('askRps', 'young', 'Leo'), 'Leo, you’re working so hard! Rock, paper, scissors with me? Win and you get an extra point!')
  assert.match(surpriseLine('askTtt', 'older', 'Maya', () => 0), /^Maya, I challenge you to tic-tac-toe!/)
  const lines = surpriseLines('rps', 'middle', 'Maya')
  assert.match(lines[0], /^Maya, nice points!/)
  assert.ok(lines.includes('Same! Go again.'))
  assert.ok(!lines.some(l => l.includes('{')))
  assert.ok(!surpriseLines('ttt', 'young', 'Leo').some(l => /round/i.test(l)), 'no rounds in tic-tac-toe')
  assert.deepEqual(surpriseLines('song', 'young', 'Leo'), ['Leo, you’re doing great! Do you want me to play your favorite song?', 'Okay! Another time.'])
})
