// node --test test/ (npm test). The Board's Kids' chores card (kidsBoard.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { kidColumns, noKidHome, tapAction } from '../src/kidsBoard.ts'

const m = (id: string, extra = {}) => ({ id, name: id, sort: 0, ...extra })
const c = (id: string, memberId: string | null, extra = {}) => ({ id, memberId, title: id, emoji: '🪥', points: 1, dueTime: null, completed: false, pending: false, checklist: null, ...extra })

test('kid columns: one per kid in family order, grown-ups left out, their own chores with done counts', () => {
  const members = [m('Alex', { grownUp: true }), m('Maya', { sort: 2 }), m('Leo', { sort: 1 })]
  const chores = [c('teeth', 'Leo', { completed: true }), c('bed', 'Leo'), c('dishes', 'Maya', { pending: true }), c('anyone', null), c('mail', 'Alex')]
  const cols = kidColumns(members, chores, [], '2026-12-11')
  assert.deepEqual(cols.map(k => k.member.id), ['Leo', 'Maya'])
  assert.deepEqual(cols[0].chores.map(x => x.id), ['bed', 'teeth']) // open first
  assert.equal(cols[0].done, 1)
  assert.equal(cols[0].total, 2)
  assert.equal(cols[1].done, 1) // waiting for OK counts as done on the meter
  assert.equal(cols[0].awayUntil, null)
  assert.equal(cols[0].awayLabel, null)
})

test('kid columns: a kid away today shows when they are back', () => {
  const away = [{ label: 'At the other home', people: [{ memberId: 'Maya', startDate: '2026-12-10', endDate: '2026-12-18', leaveDayAway: true, returnDayAway: false }] }]
  const [maya] = kidColumns([m('Maya')], [], away as never, '2026-12-11')
  assert.equal(maya.awayUntil, '2026-12-17')
  assert.equal(maya.awayLabel, 'At the other home')
})

test('tap: open chores tick, done ones undo, checklists and shared chores open the Chores page', () => {
  assert.equal(tapAction(c('a', 'Leo')), 'complete')
  assert.equal(tapAction(c('a', 'Leo', { completed: true })), 'undo')
  assert.equal(tapAction(c('a', 'Leo', { pending: true })), 'undo')
  assert.equal(tapAction(c('a', 'Leo', { checklist: { listId: 'l', name: 'Pack', total: 3, done: 1 } })), 'open')
  assert.equal(tapAction(c('a', 'Leo', { checklist: { listId: 'l', name: 'Pack', total: 3, done: 3 } })), 'complete')
  assert.equal(tapAction(c('a', 'Leo', { ongoing: true })), 'open')
  assert.equal(tapAction(c('a', null)), 'open')
})

test('kid columns: no kid home only when there are kids and every one is away', () => {
  const away = [{ label: 'At Dad’s', people: [{ memberId: 'Maya', startDate: '2026-12-04', endDate: '2026-12-10', leaveDayAway: true, returnDayAway: true }] }]
  assert.equal(noKidHome(kidColumns([m('Maya')], [], away, '2026-12-10')), true)
  assert.equal(noKidHome(kidColumns([m('Maya'), m('Leo')], [], away, '2026-12-10')), false, 'Leo is home')
  assert.equal(noKidHome(kidColumns([m('Alex', { grownUp: true })], [], [], '2026-12-10')), false, 'no kids at all is not "no kid home"')
})

test('kid columns: a "just one of them" chore shows for each kid who can do it, and only for the one who did it once done', () => {
  const walk = c('walk', null, { eligibleMemberIds: ['Maya', 'Leo'] })
  const anyone = c('anyone', null)
  const cols = kidColumns([m('Maya'), m('Leo'), m('Sam')], [walk, anyone], [], '2026-12-11')
  assert.deepEqual(cols.map(k => k.chores.map(x => x.id)), [['walk'], ['walk'], []])
  // Listed under each kid, so a tap ticks it as them (tapAction: complete, not open).
  assert.equal(cols[0].chores[0].memberId, 'Maya')
  assert.equal(cols[1].chores[0].memberId, 'Leo')
  assert.deepEqual(cols[0].chores[0].shared, ['Leo'])
  assert.equal(tapAction(cols[1].chores[0]), 'complete')
  // Maya walked him: ticked on her card, gone from Leo's (it's nothing left for him to do).
  const done = kidColumns([m('Maya'), m('Leo')], [{ ...walk, completed: true, completedBy: 'Maya' }], [], '2026-12-11')
  assert.deepEqual(done.map(k => [k.chores.map(x => x.id), k.done, k.total]), [[['walk'], 1, 1], [[], 0, 0]])
  // Waiting for a parent's OK counts as done, the same way.
  const waiting = kidColumns([m('Maya'), m('Leo')], [{ ...walk, pending: true, completedBy: 'Leo' }], [], '2026-12-11')
  assert.deepEqual(waiting.map(k => k.chores.length), [0, 1])
  // Ticked by a grown-up for no one in particular: done, so off every kid's card.
  const byNobody = kidColumns([m('Maya'), m('Leo')], [{ ...walk, completed: true, completedBy: null }], [], '2026-12-11')
  assert.deepEqual(byNobody.map(k => k.chores.length), [0, 0])
})
