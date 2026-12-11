import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LADDERS, ageOn, ageGroupFor } from '../src/rewardLadder.ts'

test('age from a birthday: only with a year, and not before the birthday this year', () => {
  assert.equal(ageOn('2014-12-20', '2026-12-11'), 11)
  assert.equal(ageOn('2014-12-11', '2026-12-11'), 12)
  assert.equal(ageOn('--05-01', '2026-12-11'), null)
  assert.equal(ageOn(null, '2026-12-11'), null)
})

test('ladder: younger up to 9, older from 10; unknown age picks younger', () => {
  assert.equal(ageGroupFor(6), 'younger')
  assert.equal(ageGroupFor(9), 'younger')
  assert.equal(ageGroupFor(12), 'older')
  assert.equal(ageGroupFor(null), 'younger')
})

test('ladder steps climb from about 100 to 1000 points, each with a choice of rewards', () => {
  for (const steps of Object.values(LADDERS)) {
    assert.deepEqual(steps.map(s => s.target), [100, 250, 500, 1000])
    for (const s of steps) assert.ok(s.reward.length > 20 && s.reward.length <= 300, s.reward)
  }
})
