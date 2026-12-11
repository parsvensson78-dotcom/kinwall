// The demo's Hue lights (VITE_MOCK=1): three rooms and a few scenes, in memory, nothing sent anywhere.
// Answers the same paths as server/src/routes/hue.ts.
import { afterSet, type HueGroup, type HueScene, type HueStatus } from './hue.ts'

let connected = true
let groups: HueGroup[] = [
  { id: 'home', name: 'All lights', kind: 'home', on: true, brightness: null },
  { id: 'kitchen', name: 'Kitchen', kind: 'room', on: true, brightness: 80 },
  { id: 'living', name: 'Living room', kind: 'room', on: false, brightness: 0 },
  { id: 'hall', name: 'Hallway', kind: 'room', on: true, brightness: 40 },
]
const scenes: HueScene[] = [
  { id: 's1', name: 'Bright', groupId: 'kitchen', active: true },
  { id: 's2', name: 'Cozy', groupId: 'living', active: false },
  { id: 's3', name: 'Movie night', groupId: 'living', active: false },
  { id: 's4', name: 'Nightlight', groupId: 'hall', active: false },
]

export async function mockHueRequest(path: string, opts: RequestInit): Promise<unknown> {
  const method = opts.method ?? 'GET'
  const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : {}
  if (path === 'api/hue' && method === 'GET') {
    return { state: connected ? 'ready' : 'off', groups: connected ? structuredClone(groups) : [], scenes: connected ? structuredClone(scenes) : [], redirectUri: 'https://kinwall.example/api/hue/callback' } satisfies HueStatus
  }
  if (path === 'api/hue' && method === 'DELETE') { connected = false; return { ok: true } }
  if (path === 'api/hue/connect') { connected = true; return { url: '#/settings?tab=calendars&hue=connected' } }
  const g = path.match(/^api\/hue\/groups\/([\w-]+)$/)
  if (g) { groups = afterSet(groups, g[1], body); return { ok: true } }
  const s = path.match(/^api\/hue\/scenes\/([\w-]+)$/)
  const scene = s && scenes.find(x => x.id === s[1])
  if (scene) {
    for (const x of scenes) if (x.groupId === scene.groupId) x.active = x === scene
    if (scene.groupId) groups = afterSet(groups, scene.groupId, { on: true })
    return { ok: true }
  }
  throw new Error('That room or scene is gone.')
}
