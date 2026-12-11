import { test } from 'node:test'
import assert from 'node:assert/strict'
import { homeUri, pickHomeRoom } from '../src/homeSonos.ts'

test('pickHomeRoom: the room as a family says it, else the playing or only one', () => {
  const rooms = [{ name: 'Kök', playing: false }, { name: 'Sovrum', playing: true }, { name: 'Våning 3', playing: false }]
  assert.equal(pickHomeRoom(rooms, 'köket'), 'Kök')
  assert.equal(pickHomeRoom(rooms, 'Kök + 1'), 'Kök')
  assert.equal(pickHomeRoom(rooms, 'våning 3'), 'Våning 3')
  assert.equal(pickHomeRoom(rooms, ''), 'Sovrum')
  assert.equal(pickHomeRoom(rooms, 'garaget'), null)
  assert.equal(pickHomeRoom([{ name: 'Kök', playing: false }], ''), 'Kök')
})

test('homeUri: playlists get the form the local protocol wants', () => {
  assert.equal(homeUri('spotify:playlist:37i9dQZF1DZ06evO2iBPiw'), 'spotify:user:spotify:playlist:37i9dQZF1DZ06evO2iBPiw')
  assert.equal(homeUri('spotify:album:abc'), 'spotify:album:abc')
  assert.equal(homeUri('spotify:track:abc'), 'spotify:track:abc')
})
