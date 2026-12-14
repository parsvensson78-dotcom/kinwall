// node --test test/ (npm test). The in-memory copy that lets a screen open with what it showed last.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createViewMemo } from '../src/viewMemo.ts'

test('viewMemo: nothing kept until an answer comes back', () => {
  const m = createViewMemo()
  assert.equal(m.get('a', 0), undefined)
})

test('viewMemo: an answer is given back while it is young', () => {
  const m = createViewMemo(60_000)
  m.put('a', { x: 1 }, m.generation(), 1000)
  assert.deepEqual(m.get('a', 30_000)?.value, { x: 1 })
  assert.equal(m.get('a', 62_000), undefined)
})

test('viewMemo: a change forgets everything, and an answer from before it is not kept', () => {
  const m = createViewMemo()
  m.put('a', 1, m.generation(), 0)
  const asked = m.generation()
  m.forget()
  assert.equal(m.get('a', 1), undefined)
  assert.equal(m.put('b', 2, asked, 1), false)
  assert.equal(m.get('b', 1), undefined)
  assert.equal(m.put('b', 3, m.generation(), 1), true)
  assert.equal(m.get('b', 1)?.value, 3)
})

test('viewMemo: put says whether the answer differs from the one kept', () => {
  const m = createViewMemo()
  assert.equal(m.put('a', [{ id: 1 }], m.generation(), 0), true)
  assert.equal(m.put('a', [{ id: 1 }], m.generation(), 1), false)
  assert.equal(m.put('a', [{ id: 2 }], m.generation(), 2), true)
})

test('viewMemo: the age of what is kept, so a recent one is not asked for again', () => {
  const m = createViewMemo()
  m.put('a', 1, m.generation(), 1000)
  assert.equal(m.get('a', 4000)?.age, 3000)
})
