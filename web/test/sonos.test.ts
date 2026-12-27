// node --test test/ (npm test). Which Sonos room the wall's card shows, and volume steps (sonos.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { afterAction, allSpeakers, mainRoom, regroup, stepVolume, trackLine, type SonosRoom } from '../src/sonos.ts'

const room = (name: string, playback: SonosRoom['playback'] = 'paused'): SonosRoom =>
  ({ id: `id-${name}`, name, playback, volume: 20, muted: false, fixedVolume: false, speakers: [name], members: [{ id: `p-${name}`, name }], track: null })

test('the card shows the room this screen used if it plays, else a playing room, else the saved one', () => {
  const kitchen = room('Kitchen', 'playing'), living = room('Living room'), bed = room('Bedroom', 'playing')
  assert.equal(mainRoom([kitchen, living, bed], 'Bedroom')?.name, 'Bedroom')
  assert.equal(mainRoom([kitchen, living, bed], 'Living room')?.name, 'Kitchen')
  assert.equal(mainRoom([room('Kitchen'), living], 'Living room')?.name, 'Living room')
  assert.equal(mainRoom([room('Kitchen'), living], null)?.name, 'Kitchen')
  assert.equal(mainRoom([room('Kitchen'), living], 'Gone')?.name, 'Kitchen')
  assert.equal(mainRoom([], 'Kitchen'), null)
  assert.equal(mainRoom([room('Kitchen', 'buffering'), living], null)?.name, 'Kitchen')
})

test('volume steps stay within 0 and 100', () => {
  assert.equal(stepVolume(20, 5), 25)
  assert.equal(stepVolume(98, 5), 100)
  assert.equal(stepVolume(3, -5), 0)
  assert.equal(stepVolume(null, 5), 5)
})

test('a tap shows its result at once', () => {
  assert.equal(afterAction(room('A', 'playing'), 'toggle').playback, 'paused')
  assert.equal(afterAction(room('A', 'idle'), 'toggle').playback, 'playing')
  assert.equal(afterAction(room('A', 'playing'), 'pause').playback, 'paused')
  assert.equal(afterAction(room('A', 'paused'), 'next').playback, 'paused')
})

test('the track line names the artist when there is one', () => {
  assert.equal(trackLine(null), null)
  assert.equal(trackLine({ title: 'Song', artist: 'Sam', album: null, image: null, source: null }), 'Song – Sam')
  assert.equal(trackLine({ title: 'P3', artist: null, album: null, image: null, source: null }), 'P3')
})

test('every speaker in the home, by name, whatever room it is in', () => {
  const two = regroup([room('Kitchen'), room('Bedroom'), room('Attic')], 'id-Kitchen', ['p-Kitchen', 'p-Bedroom'], 'new')
  assert.deepEqual(allSpeakers(two).map(s => s.name), ['Attic', 'Bedroom', 'Kitchen'])
})

test('grouping shows at once: speakers join, their old rooms go, and those taken out get their own', () => {
  const rooms = [room('Kitchen', 'playing'), room('Bedroom'), room('Attic')]
  const joined = regroup(rooms, 'id-Kitchen', ['p-Kitchen', 'p-Bedroom'], 'new')
  assert.deepEqual(joined.map(r => [r.id, r.name, r.playback]), [['id-Attic', 'Attic', 'paused'], ['new', 'Kitchen + 1', 'playing']])
  assert.deepEqual(joined[1].speakers, ['Kitchen', 'Bedroom'])

  const apart = regroup(joined, 'new', ['p-Bedroom'], 'newer')
  assert.deepEqual(apart.map(r => [r.name, r.playback]), [['Attic', 'paused'], ['Bedroom', 'playing'], ['Kitchen', 'idle']])

  // A speaker taken from another group leaves the rest of that group in place.
  const moved = regroup(joined, 'id-Attic', ['p-Attic', 'p-Bedroom'], 'attic2')
  assert.deepEqual(moved.map(r => [r.id, r.name]), [['attic2', 'Attic + 1'], ['new', 'Kitchen']])
  assert.equal(regroup(rooms, 'gone', ['p-Attic'], 'x'), rooms)
})
