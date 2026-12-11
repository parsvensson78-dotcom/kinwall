// node --test test/ (npm test). Hue lights on the screens (hue.ts): brightness steps, which rooms are
// lit, and how a tap shows at once before Hue answers.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { afterSet, roomsOn, scenesFor, stepBrightness, type HueGroup } from '../src/hue.ts'

const g = (id: string, on: boolean, brightness: number | null = on ? 50 : 0, kind: HueGroup['kind'] = 'room'): HueGroup => ({ id, name: id, kind, on, brightness })

test('brightness steps stay within 1–100, and stepping below the dimmest turns the lights off', () => {
  assert.equal(stepBrightness(g('k', true, 50), 20), 70)
  assert.equal(stepBrightness(g('k', true, 90), 20), 100)
  assert.equal(stepBrightness(g('k', true, 10), -20), null)
  assert.equal(stepBrightness(g('k', false), 20), 20, 'off: brighter turns on, dim')
  assert.equal(stepBrightness(g('k', true, null), -20), 80, 'unknown brightness counts as full')
})

test('rooms that are lit leave out the whole home and zones', () => {
  const groups = [g('home', true, null, 'home'), g('kitchen', true), g('living', false), g('upstairs', true, 40, 'zone')]
  assert.deepEqual(roomsOn(groups).map(x => x.id), ['kitchen'])
})

test('a tap shows at once: one room, or every room for the whole home', () => {
  const groups = [g('home', true, null, 'home'), g('kitchen', true), g('living', false)]
  const kitchenOff = afterSet(groups, 'kitchen', { on: false })
  assert.equal(kitchenOff.find(x => x.id === 'kitchen')!.on, false)
  assert.equal(kitchenOff.find(x => x.id === 'home')!.on, false, 'nothing lit: the home is off too')
  const allOn = afterSet(kitchenOff, 'home', { on: true })
  assert.ok(allOn.every(x => x.on))
  const dim = afterSet(groups, 'living', { brightness: 30 })
  assert.deepEqual(dim.find(x => x.id === 'living'), g('living', true, 30))
  assert.deepEqual(scenesFor([{ id: 's', name: 'Cozy', groupId: 'living', active: false }], 'living').map(s => s.name), ['Cozy'])
})
