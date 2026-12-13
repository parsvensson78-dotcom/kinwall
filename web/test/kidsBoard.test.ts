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

test('kid columns: own chores come before the ones any of them can do, in the same order on every card', () => {
  // Own chores and "just one of them" chores are ordered separately (each kid's section and the
  // shared section on the Chores page), so their sort numbers overlap; mixing them by number would
  // put "Feed the dog" first on one card and third on another.
  const both = ['Maya', 'Leo']
  const chores = [
    c('maya-bed', 'Maya', { sort: 1 }), c('maya-teeth', 'Maya', { sort: 2 }),
    c('leo-sleep', 'Leo', { sort: 1 }), c('leo-bed', 'Leo', { sort: 2 }), c('leo-teeth', 'Leo', { sort: 3 }),
    c('dog', null, { sort: 1, eligibleMemberIds: both }), c('table', null, { sort: 2, eligibleMemberIds: both }),
  ]
  const [maya, leo] = kidColumns([m('Maya'), m('Leo')], chores, [], '2026-12-12')
  assert.deepEqual(maya.chores.map(x => x.id), ['maya-bed', 'maya-teeth', 'dog', 'table'])
  assert.deepEqual(leo.chores.map(x => x.id), ['leo-sleep', 'leo-bed', 'leo-teeth', 'dog', 'table'])
  // Ticked ones still go to the end, own before shared there too.
  const done = chores.map(x => x.id === 'maya-bed' || x.id === 'dog' ? { ...x, completed: true, completedBy: 'Maya' } : x)
  const [maya2, leo2] = kidColumns([m('Maya'), m('Leo')], done, [], '2026-12-12')
  assert.deepEqual(maya2.chores.map(x => x.id), ['maya-teeth', 'table', 'maya-bed', 'dog'])
  assert.deepEqual(leo2.chores.map(x => x.id), ['leo-sleep', 'leo-bed', 'leo-teeth', 'table'])
})

test('part of the day: morning until 11:00, afternoon until 17:00, then evening', async () => {
  const { partOfDay } = await import('../src/timeOfDay.ts')
  const at = (h: number, m = 0) => partOfDay(h * 60 + m)
  assert.deepEqual([at(0), at(6, 30), at(10, 59), at(11), at(16, 59), at(17), at(23, 59)], ['morning', 'morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening'])
})

test('kid columns: with a part of the day, only its chores and the any-time ones show and count', () => {
  const both = ['Maya', 'Leo']
  const chores = [
    c('bed', 'Maya', { timeOfDay: 'morning', completed: true }), c('teeth-am', 'Maya', { timeOfDay: 'morning' }),
    c('homework', 'Maya'), c('teeth-pm', 'Maya', { timeOfDay: 'evening' }),
    c('breakfast-dog', null, { timeOfDay: 'morning', eligibleMemberIds: both }), c('walk', null, { timeOfDay: 'evening', eligibleMemberIds: both }),
  ]
  const [morning] = kidColumns([m('Maya')], chores, [], '2026-12-12', 'morning')
  assert.deepEqual(morning.chores.map(x => x.id), ['teeth-am', 'homework', 'breakfast-dog', 'bed'])
  assert.equal(morning.done, 1)
  assert.equal(morning.total, 4)
  const [evening] = kidColumns([m('Maya')], chores, [], '2026-12-12', 'evening')
  assert.deepEqual(evening.chores.map(x => x.id), ['homework', 'teeth-pm', 'walk'])
  assert.equal(evening.done, 0)
  const [afternoon] = kidColumns([m('Maya')], chores, [], '2026-12-12', 'afternoon')
  assert.deepEqual(afternoon.chores.map(x => x.id), ['homework'])
  // Without a part (the Chores page's view of the day), everything shows.
  assert.equal(kidColumns([m('Maya')], chores, [], '2026-12-12')[0].total, 6)
})

test('group cards: "just one of them" chores with a category get a card of their own, for now and for who is home', async () => {
  const { groupCards, inGroupCard } = await import('../src/kidsBoard.ts')
  const kids = ['Maya', 'Leo']
  const chores = [
    c('bed', 'Maya', { category: 'Dog' }), // someone's own chore stays on their card
    c('table', null, { eligibleMemberIds: kids }), // no category: on each kid's card as before
    c('breakfast', null, { category: 'Dog', eligibleMemberIds: kids, timeOfDay: 'morning', completed: true, completedBy: 'Leo', sort: 1 }),
    c('water', null, { category: ' Dog ', eligibleMemberIds: kids, timeOfDay: 'morning', sort: 2 }),
    c('walk', null, { category: 'Dog', eligibleMemberIds: kids, timeOfDay: 'evening', sort: 3 }),
    c('brush', null, { category: 'Dog', eligibleMemberIds: ['Maya'], sort: 4 }),
    c('bins', null, { category: 'Kitchen' }), // anyone at all: not on the Family screen
  ]
  assert.deepEqual(chores.filter(inGroupCard).map(x => x.id), ['breakfast', 'water', 'walk', 'brush'])
  const cols = [{ member: { id: 'Maya' }, awayUntil: null }, { member: { id: 'Leo' }, awayUntil: null }]
  const [dog, ...rest] = groupCards(chores, cols, 'morning')
  assert.equal(rest.length, 0)
  assert.equal(dog.name, 'Dog')
  assert.deepEqual(dog.chores.map(x => x.id), ['water', 'brush', 'breakfast']) // open first, then ticked
  assert.deepEqual(dog.chores.map(x => x.who), [kids, ['Maya'], kids])
  assert.equal(dog.done, 1)
  assert.equal(dog.left, 2)
  // Maya away: Leo is the only one for water, and brushing (Maya's only) waits.
  const mayaAway = [{ member: { id: 'Maya' }, awayUntil: '2026-12-18' }, { member: { id: 'Leo' }, awayUntil: null }]
  const [dog2] = groupCards(chores, mayaAway, 'morning')
  assert.deepEqual(dog2.chores.map(x => [x.id, x.who]), [['water', ['Leo']], ['breakfast', ['Leo']]])
  // In the afternoon only the all-day brushing is for now.
  assert.deepEqual(groupCards(chores, cols, 'afternoon').map(g => [g.name, g.chores.map(x => x.id)]), [['Dog', ['brush']]])
})

test('group cards: now with the all-day chores, and what the rest of the day brings, so the morning, the afternoon and the evening read apart', async () => {
  const { groupCards } = await import('../src/kidsBoard.ts')
  const kids = ['Maya', 'Leo']
  const chores = [
    c('breakfast', null, { category: 'Dog', eligibleMemberIds: kids, timeOfDay: 'morning', completed: true, completedBy: 'Leo', sort: 1 }),
    c('water', null, { category: 'Dog', eligibleMemberIds: kids, timeOfDay: 'morning', sort: 2 }),
    c('play', null, { category: 'Dog', eligibleMemberIds: kids, timeOfDay: 'afternoon', sort: 3 }),
    c('walk', null, { category: 'Dog', eligibleMemberIds: kids, timeOfDay: 'evening', sort: 4 }),
    c('paws', null, { category: 'Dog', eligibleMemberIds: kids, timeOfDay: 'evening', sort: 5 }),
    c('tricks', null, { category: 'Dog', eligibleMemberIds: kids, sort: 6 }),
  ]
  const cols = [{ member: { id: 'Maya' }, awayUntil: null }, { member: { id: 'Leo' }, awayUntil: null }]
  const day = (p: 'morning' | 'afternoon' | 'evening') => {
    const [g] = groupCards(chores, cols, p)
    return [g.part, g.chores.map(x => x.id), g.later.map(x => [x.part, x.chores.map(y => y.id)])]
  }
  assert.deepEqual(day('morning'), ['morning', ['water', 'tricks', 'breakfast'], [['afternoon', ['play']], ['evening', ['walk', 'paws']]]])
  // The morning is over: its chores go, as on the kids' cards.
  assert.deepEqual(day('afternoon'), ['afternoon', ['play', 'tricks'], [['evening', ['walk', 'paws']]]])
  assert.deepEqual(day('evening'), ['evening', ['walk', 'paws', 'tricks'], []])
  // Nothing now but the evening walk later: the card stays, to say what's coming.
  const later = groupCards(chores.filter(x => x.id === 'walk'), cols, 'morning')
  assert.deepEqual(later.map(g => [g.name, g.chores.length, g.later.map(x => x.part)]), [['Dog', 0, ['evening']]])
  // Only the morning's, and it's evening: no card.
  assert.equal(groupCards(chores.filter(x => x.id === 'water'), cols, 'evening').length, 0)
})

test('group cards: who to pick from, also for a done row whose doer is away now', async () => {
  const { whoToPick } = await import('../src/kidsBoard.ts')
  assert.deepEqual(whoToPick({ who: ['Leo'] }), ['Leo']) // one of them home: still picked, not guessed
  assert.deepEqual(whoToPick({ who: ['Maya', 'Leo'], completed: true, completedBy: 'Leo' }), ['Maya', 'Leo'])
  assert.deepEqual(whoToPick({ who: ['Leo'], completed: true, completedBy: 'Maya' }), ['Leo', 'Maya'])
  assert.deepEqual(whoToPick({ who: ['Leo'], pending: true, completedBy: 'Maya' }), ['Leo', 'Maya'])
  assert.deepEqual(whoToPick({ who: ['Leo'], completedBy: 'Maya' }), ['Leo']) // not ticked: only who's home
})

test('kid columns: what was left from earlier in the day, so a missed morning chore can still be ticked', async () => {
  const kids = [m('Maya'), m('Leo')]
  const chores = [
    c('bed', 'Maya', { timeOfDay: 'morning' }),
    c('teeth-am', 'Maya', { timeOfDay: 'morning', completed: true, completedBy: 'Maya' }),
    c('blinds', 'Maya', { timeOfDay: 'morning', sort: 2 }),
    c('lunch', 'Maya', { timeOfDay: 'afternoon' }),
    c('teeth-pm', 'Maya', { timeOfDay: 'evening' }),
    c('jacket', 'Maya'), // all day: on the card, never "earlier"
    c('table', null, { timeOfDay: 'morning', eligibleMemberIds: ['Maya', 'Leo'] }), // one of them, still open
    c('dishes', null, { timeOfDay: 'morning', eligibleMemberIds: ['Maya', 'Leo'], completed: true, completedBy: 'Leo' }), // Leo did it
  ]
  const at = (part: 'morning' | 'afternoon' | 'evening') => kidColumns(kids, chores, [], '2026-12-12', part)
  assert.deepEqual(at('morning').map(k => [k.member.id, k.missed, k.earlier.length]), [['Maya', 0, 0], ['Leo', 0, 0]])
  const [maya, leo] = at('afternoon')
  assert.deepEqual(maya.chores.map(x => x.id), ['lunch', 'jacket'])
  assert.deepEqual(maya.earlier.map(x => [x.id, x.completed]), [['bed', false], ['blinds', false], ['table', false], ['teeth-am', true]])
  assert.equal(maya.missed, 3)
  assert.deepEqual(leo.earlier.map(x => [x.id, x.memberId]), [['table', 'Leo'], ['dishes', 'Leo']])
  assert.equal(leo.missed, 1)
  // In the evening, the afternoon's open chore is left over too.
  assert.deepEqual(at('evening')[0].earlier.filter(x => !x.completed).map(x => x.id), ['bed', 'blinds', 'lunch', 'table'])
  // Without a part of the day, everything is on the card and nothing is earlier.
  assert.equal(kidColumns(kids, chores, [], '2026-12-12')[0].missed, 0)
})

test('kid columns: an optional chore comes after the ones to do and only counts once done', async () => {
  const chores = [c('tidy', 'Leo', { optional: true }), c('bed', 'Leo'), c('teeth', 'Leo', { completed: true }), c('read', 'Leo', { optional: true, completed: true })]
  const [leo] = kidColumns([m('Leo')], chores, [], '2026-12-12')
  assert.deepEqual(leo.chores.map(x => x.id), ['bed', 'tidy', 'teeth', 'read'])
  assert.deepEqual([leo.done, leo.total], [2, 3]) // the open optional one isn't left to do
  const evening = [c('tidy', 'Leo', { optional: true, timeOfDay: 'morning' }), c('bed', 'Leo', { timeOfDay: 'morning' }), c('teeth', 'Leo', { timeOfDay: 'evening' })]
  const [later] = kidColumns([m('Leo')], evening, [], '2026-12-12', 'evening')
  assert.equal(later.missed, 1) // the bed, not the optional tidy-up
  assert.deepEqual(later.earlier.map(x => x.id), ['bed', 'tidy'])
  const [allOptional] = kidColumns([m('Leo')], [c('tidy', 'Leo', { optional: true })], [], '2026-12-12')
  assert.deepEqual([allOptional.done, allOptional.total, allOptional.chores.length], [0, 0, 1])
})

test('group cards: an optional row comes last and still shows as left on the band', async () => {
  const { groupCards } = await import('../src/kidsBoard.ts')
  const dog = (id: string, extra = {}) => c(id, null, { eligibleMemberIds: ['Leo'], category: '🐕 Dog', ...extra })
  const leo = [{ member: { id: 'Leo' }, awayUntil: null }]
  const [card] = groupCards([dog('brush', { optional: true }), dog('walk')], leo)
  assert.deepEqual([card.done, card.left, card.chores.map(x => x.id)], [0, 2, ['walk', 'brush']])
  // A band of only optional rows is not "all done" while a row is still open.
  const [extras] = groupCards([dog('brush', { optional: true }), dog('play', { optional: true, completed: true })], leo)
  assert.deepEqual([extras.done, extras.left], [1, 1])
})

test('kid columns: in the morning, what was left from last night, so a kid can tick it before school', () => {
  const kids = [m('Maya'), m('Leo')]
  const today = [c('bed', 'Maya', { timeOfDay: 'morning' }), c('teeth-pm', 'Maya', { timeOfDay: 'evening' })]
  const yesterday = [
    c('bed', 'Maya', { timeOfDay: 'morning' }), // the morning was long ago: not offered
    c('lunch', 'Maya', { timeOfDay: 'afternoon' }),
    c('teeth-pm', 'Maya', { timeOfDay: 'evening' }),
    c('tidy', 'Maya', { timeOfDay: 'evening', optional: true }),
    c('jacket', 'Maya'), // all day: still on the card at bedtime
    c('pjs', 'Maya', { timeOfDay: 'evening', completed: true, completedBy: 'Maya' }),
    c('walk', null, { timeOfDay: 'evening', eligibleMemberIds: ['Maya', 'Leo'] }), // one of them
    c('teeth-leo', 'Leo', { timeOfDay: 'evening' }),
  ]
  const lastNight = { date: '2026-12-12', chores: yesterday }
  const [maya, leo] = kidColumns(kids, today, [], '2026-12-13', 'morning', lastNight)
  assert.deepEqual(maya.chores.map(x => x.id), ['bed'])
  assert.equal(maya.earlierFrom, 'lastNight')
  assert.deepEqual(maya.earlier.map(x => [x.id, x.day]), [['teeth-pm', '2026-12-12'], ['jacket', '2026-12-12'], ['walk', '2026-12-12'], ['tidy', '2026-12-12'], ['pjs', '2026-12-12']])
  assert.equal(maya.missed, 3) // not the optional tidy-up, not what's done
  assert.deepEqual(leo.earlier.filter(x => !x.completed).map(x => [x.id, x.memberId]), [['teeth-leo', 'Leo'], ['walk', 'Leo']])
  // Later in the day it's today's morning that's left over, as before.
  const [noon] = kidColumns(kids, today, [], '2026-12-13', 'afternoon', lastNight)
  assert.equal(noon.earlierFrom, 'today')
  assert.deepEqual(noon.earlier.map(x => [x.id, x.day ?? null]), [['bed', null]])
  // A kid who wasn't home last night has nothing to catch up on.
  const away = [{ label: 'At the other home', people: [{ memberId: 'Maya', startDate: '2026-12-06', endDate: '2026-12-13', leaveDayAway: true, returnDayAway: false }] }]
  const [back] = kidColumns(kids, today, away as never, '2026-12-13', 'morning', lastNight)
  assert.deepEqual([back.awayUntil, back.missed, back.earlier.length], [null, 0, 0])
})
