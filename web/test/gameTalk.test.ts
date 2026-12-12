// The lines a match says, fetched ahead in the assistant's voice (gameTalk.ts linesFor): each line
// the game can say, with the players' names, and only that game's.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linesFor } from '../src/gameTalk.ts'

test('a match against the assistant fetches its own lines with the player\'s name', () => {
  const lines = linesFor('ttt', ['Maya'], false)
  assert.ok(lines.includes('Tic-tac-toe, Maya! Get three in a row: across, down or corner to corner.'))
  assert.ok(lines.includes('Oh, you blocked me, Maya!'))
  assert.ok(lines.includes('Not so fast! I’m blocking that.'))
  assert.ok(!lines.some(l => l.includes('{')), 'every name filled in')
  assert.ok(!lines.some(l => /chess|checkers/i.test(l)), 'not another game\'s')
  assert.equal(lines[0], 'Tic-tac-toe, Maya! Get three in a row: across, down or corner to corner.', 'the hello first')
})

test('two people playing get the lines for both ways round', () => {
  const lines = linesFor('chess', ['Maya', 'Leo'], true)
  assert.ok(lines.includes('Watch out, Leo!'))
  assert.ok(lines.includes('Watch out, Maya!'))
  assert.ok(lines.includes('Chess: Maya with white, Leo with black. Good luck!'))
  assert.ok(!lines.some(l => l.includes('I’ve been practicing')), 'no lines for playing against the assistant')
  assert.equal(new Set(lines).size, lines.length)
  assert.deepEqual(linesFor('golf', ['Maya'], false), [])
})
