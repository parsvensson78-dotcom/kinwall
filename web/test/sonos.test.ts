// node --test test/ (npm test). Which Sonos room the wall's card shows, and volume steps (sonos.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { afterAction, mainRoom, stepVolume, trackLine, type SonosRoom } from '../src/sonos.ts'

const room = (name: string, playback: SonosRoom['playback'] = 'paused'): SonosRoom =>
  ({ id: `id-${name}`, name, playback, volume: 20, muted: false, fixedVolume: false, speakers: [name], track: null })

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
