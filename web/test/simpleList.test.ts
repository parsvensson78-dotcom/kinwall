// node --test test/ (npm test). A simple list (Lists.tsx): typing a name that's already there picks
// that item up instead of adding another, like a note app, so the list never has five milks.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findSame, simpleSuggestions } from '../src/simpleList.ts'

const items = [
  { id: 'a', title: 'Milk', done: true, doneAt: '2026-12-17T10:00:00Z' },
  { id: 'b', title: 'Bread', done: false, doneAt: null },
  { id: 'c', title: 'Eggs', done: true, doneAt: '2026-12-18T08:00:00Z' },
]

test('findSame: the item with that name, whatever the case, spacing or plural', () => {
  assert.equal(findSame(items, '  milk ')?.id, 'a')
  assert.equal(findSame(items, 'egg')?.id, 'c')
  assert.equal(findSame(items, 'BREAD')?.id, 'b')
  assert.equal(findSame(items, 'Butter'), undefined)
  assert.equal(findSame(items, '   '), undefined)
})

test('findSame: an open one wins over a checked one with the same name', () => {
  const twice = [...items, { id: 'd', title: 'milk', done: false, doneAt: null }]
  assert.equal(findSame(twice, 'Milk')?.id, 'd')
})

test('simpleSuggestions: checked items first (latest first), then the catalog without repeats', () => {
  const catalog = [{ title: 'Milk', key: 'milk', uses: 9 }, { title: 'Bananas', key: 'banana', uses: 3 }]
  const out = simpleSuggestions(items, catalog, 'Checked off')
  assert.deepEqual(out.map(s => s.title), ['Eggs', 'Milk', 'Bananas'])
  assert.equal(out[0].category, 'Checked off')
  assert.equal(out[2].category, undefined)
})
