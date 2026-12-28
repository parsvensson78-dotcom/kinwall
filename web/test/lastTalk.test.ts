import { test } from 'node:test'
import assert from 'node:assert/strict'
import { earlierLines, talkEnded, GOES_ON_MS } from '../src/lastTalk.ts'

const said = (text: string) => ({ role: 'user' as const, text })

test('the next talk goes on from the last one for a few minutes, then starts fresh', () => {
  const last = talkEnded(null, [said('Kim is our neighbor'), { role: 'assistant', text: 'Got it!' }], 1000)
  assert.deepEqual(earlierLines(last, 1000 + 60_000).map(l => l.text), ['Kim is our neighbor', 'Got it!'])
  assert.deepEqual(earlierLines(last, 1000 + GOES_ON_MS), [])
  assert.deepEqual(earlierLines(null, 1000), [])
})

test('several short talks in a row stay one conversation, and a silent wake forgets nothing', () => {
  const a = talkEnded(null, [said('one')], 0)
  const b = talkEnded(a, [said('two')], 60_000, 50_000)
  assert.deepEqual(b!.lines.map(l => l.text), ['one', 'two'])
  assert.equal(talkEnded(b, [{ role: 'assistant', text: 'Hi!' }], 70_000), b)
  // A long talk that started right after the last one still holds both; one started later doesn't.
  assert.equal(talkEnded(b, [said('three')], 60_000 + GOES_ON_MS + 1, 70_000)!.lines.length, 3)
  assert.equal(talkEnded(b, [said('three')], 60_000 + 2 * GOES_ON_MS)!.lines.length, 1)
})

test('only the end of a long talk is kept, each line cut to size', () => {
  const l = talkEnded(null, Array.from({ length: 60 }, (_, i) => said(i + 'x'.repeat(900))), 0)!.lines
  assert.equal(l.length, 24)
  assert.ok(l[23].text.startsWith('59x') && l.every(x => x.text.length === 500))
})
