// node --test test/ (npm test). The fireplace button: which TV, and whether it's burning.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FIREPLACE_HOURS, fireplaceTv, noteFireplace, parseFireplace, pickFireplaceTv, readFireplace } from '../src/fireplace.ts'

const NOW = Date.UTC(2026, 11, 12, 18, 0)
const HOUR = 3600_000

test('parseFireplace: nothing saved, or junk, means no TV picked and no fire', () => {
  assert.deepEqual(parseFireplace(null, NOW), { tv: null, on: false, at: 0 })
  assert.deepEqual(parseFireplace('{oops', NOW), { tv: null, on: false, at: 0 })
  assert.deepEqual(parseFireplace('{"tv":3,"on":"yes"}', NOW), { tv: null, on: false, at: 0 })
})

test('parseFireplace: a fire lit hours ago has burned out (the video ends), the TV stays picked', () => {
  const lit = JSON.stringify({ tv: 'Living Room', on: true, at: NOW - HOUR })
  assert.deepEqual(parseFireplace(lit, NOW), { tv: 'Living Room', on: true, at: NOW - HOUR })
  const old = JSON.stringify({ tv: 'Living Room', on: true, at: NOW - (FIREPLACE_HOURS + 1) * HOUR })
  assert.equal(parseFireplace(old, NOW).on, false)
  assert.equal(parseFireplace(old, NOW).tv, 'Living Room')
})

test('fireplaceTv: the picked TV while it answers, else the only one; with several, none until picked', () => {
  assert.equal(fireplaceTv(['Living Room', 'Bedroom'], 'Bedroom'), 'Bedroom')
  assert.equal(fireplaceTv(['Living Room'], null), 'Living Room')
  assert.equal(fireplaceTv(['Living Room'], 'Gone TV'), 'Living Room')
  assert.equal(fireplaceTv(['Living Room', 'Bedroom'], null), null)
  assert.equal(fireplaceTv(['Living Room', 'Bedroom'], 'Gone TV'), null)
  assert.equal(fireplaceTv([], 'Living Room'), null)
})

test('noteFireplace: lighting a TV makes it the button TV; stopping another TV leaves it', () => {
  const store = new Map<string, string>()
  const g = globalThis as unknown as { localStorage?: unknown }
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } }
  try {
    noteFireplace('Living Room', true)
    assert.equal(readFireplace().tv, 'Living Room')
    assert.equal(readFireplace().on, true)
    noteFireplace('Bedroom', false)
    assert.deepEqual([readFireplace().tv, readFireplace().on], ['Living Room', true])
    noteFireplace('Living Room', false)
    assert.deepEqual([readFireplace().tv, readFireplace().on], ['Living Room', false])
    pickFireplaceTv('Bedroom')
    assert.deepEqual([readFireplace().tv, readFireplace().on], ['Bedroom', false])
  } finally { delete g.localStorage }
})
