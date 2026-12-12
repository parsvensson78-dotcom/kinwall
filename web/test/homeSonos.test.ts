import { test } from 'node:test'
import assert from 'node:assert/strict'
import { homeUri, pickHomeRoom, pickTv } from '../src/homeSonos.ts'

test('pickHomeRoom: the room as a family says it, else the playing or only one', () => {
  const rooms = [{ name: 'Kök', playing: false }, { name: 'Sovrum', playing: true }, { name: 'Våning 2', playing: false }]
  assert.equal(pickHomeRoom(rooms, 'köket'), 'Kök')
  assert.equal(pickHomeRoom(rooms, 'Kök + 1'), 'Kök')
  assert.equal(pickHomeRoom(rooms, 'våning 2'), 'Våning 2')
  assert.equal(pickHomeRoom(rooms, ''), 'Sovrum')
  assert.equal(pickHomeRoom(rooms, 'garaget'), null)
  assert.equal(pickHomeRoom([{ name: 'Kök', playing: false }], ''), 'Kök')
})

test('homeUri: playlists get the form the local protocol wants', () => {
  assert.equal(homeUri('spotify:playlist:37i9dQZF1DZ06evO2iBPiw'), 'spotify:user:spotify:playlist:37i9dQZF1DZ06evO2iBPiw')
  assert.equal(homeUri('spotify:album:abc'), 'spotify:album:abc')
  assert.equal(homeUri('spotify:track:abc'), 'spotify:track:abc')
})

test('pickTv: the TV whose name has the room in it, or the only one', () => {
  assert.equal(pickTv(['Vardagsrum TV'], 'vardagsrummet'), 'Vardagsrum TV')
  assert.equal(pickTv(['Living Room TV'], 'vardagsrummet'), 'Living Room TV')
  assert.equal(pickTv(['Vardagsrum TV', 'Sovrum'], 'vardagsrummet'), 'Vardagsrum TV')
  assert.equal(pickTv(['Vardagsrum TV', 'Sovrum'], 'sovrummet'), 'Sovrum')
  assert.equal(pickTv(['Vardagsrum TV', 'Sovrum'], 'garaget'), null)
  assert.equal(pickTv(['Vardagsrum TV', 'Sovrum'], ''), null)
})
