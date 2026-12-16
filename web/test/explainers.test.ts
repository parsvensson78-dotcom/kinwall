import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BUILT_IN, ageOn, explainLink, readExplainLink, sortExplainers } from '../src/explainers.ts'
import type { Explainer } from '../src/api.ts'

test('explainLink: the assistant opens one explanation; the list has none', () => {
  assert.equal(explainLink('a b'), '#/activities/explain?id=a+b')
  assert.equal(readExplainLink('#/activities/explain?id=a+b'), 'a b')
  assert.equal(readExplainLink('#/activities/explain'), null)
  assert.equal(readExplainLink('#/activities/games?id=x'), null)
})

test('ageOn: years from a birthday with a year, none without', () => {
  assert.equal(ageOn('2014-10-20', '2026-12-16'), 12)
  assert.equal(ageOn('2014-12-17', '2026-12-16'), 11)
  assert.equal(ageOn('2014-12-16', '2026-12-16'), 12)
  assert.equal(ageOn('--10-03', '2026-12-16'), null)
  assert.equal(ageOn(null, '2026-12-16'), null)
})

test('sortExplainers: one being made first, then newest first', () => {
  const e = (id: string, createdAt: string, status: Explainer['status'] = 'ready'): Explainer => ({ id, question: id, age: 9, memberId: null, status, title: null, createdAt })
  const sorted = sortExplainers([e('old', '2026-12-01'), e('new', '2026-12-10'), e('drawing', '2026-11-01', 'making'), e('failed', '2026-12-05', 'failed')])
  assert.deepEqual(sorted.map(x => x.id), ['drawing', 'new', 'failed', 'old'])
})

test('the ones that ship with the app: each a page under hur-funkar-det, with a unique id', () => {
  assert.equal(new Set(BUILT_IN.map(b => b.id)).size, BUILT_IN.length)
  for (const b of BUILT_IN) assert.match(b.file, /^hur-funkar-det\/[a-z0-9-]+\.html$/)
})
