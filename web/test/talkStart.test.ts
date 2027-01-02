// node --test test/ (npm test). How a call opens (startTalk in talkMode.ts), with stand-ins for WebRTC.
import { afterEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'

type Sent = { type: string; content?: string; item?: { role?: string; content?: { text: string }[] } }
type Channel = { readyState: string; onopen?: () => void; onmessage?: (e: { data: string }) => void; send: (s: string) => void; close: () => void; addEventListener: () => void }
let sent: Sent[] = []
let channel: Channel
const g = globalThis as Record<string, unknown>
type Track = { enabled: boolean; stop: () => void; clone: () => Track }
let copies: Track[] = []
const track: Track = { enabled: true, stop() {}, clone() { const c = { ...track }; copies.push(c); return c } }
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language: 'sv', mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }) } } })
g.document = { createElement: () => ({ remove() {}, play: async () => {} }), body: { appendChild() {} }, documentElement: {} }
g.RTCPeerConnection = class {
  connectionState = 'new'
  iceGatheringState = 'complete'
  localDescription = { sdp: 'offer' }
  addTrack() {}
  addEventListener() {}
  removeEventListener() {}
  createDataChannel() {
    channel = { readyState: 'connecting', send: s => { sent.push(JSON.parse(s) as Sent) }, close() {}, addEventListener() {} }
    return channel
  }
  async createOffer() { return { type: 'offer', sdp: 'offer' } }
  async setLocalDescription() {}
  async setRemoteDescription() {}
  async getStats() { return new Map() }
  close() {}
}
const { startTalk } = await import('../src/talkMode.ts')
afterEach(() => { mock.timers.reset(); sent = []; copies = [] })

async function open(engine: 'live' | 'realtime', o: { first?: string; opens?: boolean; before?: string; ready?: Promise<string | undefined> } = {}) {
  const log: string[] = []
  const call = await startTalk({
    mood: () => {}, heard: () => {}, said: () => {}, tool: async () => '',
    ready: o.ready,
    live: () => { log.push('tone') },
    before: async () => o.before,
    ended: why => { log.push(why) },
  }, async () => ({ sdp: 'answer', maxSeconds: 600, engine }), o.first, o.opens)
  channel.readyState = 'open'
  channel.onopen?.()
  for (let i = 0; i < 5; i++) await Promise.resolve()
  return { call, log }
}
const types = () => sent.map(x => x.type)

for (const engine of ['live', 'realtime'] as const) {
  test(`${engine}: only woken, the tone opens the call and it isn't asked to talk; nobody talking just ends it`, async () => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
    const { log } = await open(engine)
    assert.deepEqual(log, ['tone'])
    mock.timers.tick(8_000)
    assert.ok(!types().includes('response.create'), 'never asked to say something')
    mock.timers.tick(2_000)
    assert.deepEqual(log, ['tone', 'quiet'], 'not "silent": that dials again and says sorry')
  })

  test(`${engine}: what was said before the tone is told as the call opens, and an answer is due`, async () => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
    const { log } = await open(engine, { before: 'vad blir det för mat' })
    assert.ok(sent.some(x => (x.content ?? x.item?.content?.[0].text ?? '').includes('vad blir det för mat')))
    mock.timers.tick(12_000)
    assert.deepEqual(log, ['tone', 'silent'])
  })
}

test('realtime: a question with the wake word, or a surprise that opens the talk, is answered at once', async () => {
  const a = await open('realtime', { first: 'vad blir det för mat' })
  assert.deepEqual(types(), ['conversation.item.create', 'response.create'])
  a.call.hangUp()
  sent = []
  const b = await open('realtime', { opens: true })
  assert.deepEqual(types(), ['response.create'])
  b.call.hangUp()
})

test('dialed ahead: no tone and nothing heard until they have finished asking, then the question is told whole', async () => {
  let asked: (q?: string) => void = () => {}
  const { call, log } = await open('live', { ready: new Promise(resolve => { asked = resolve }) })
  assert.deepEqual([log, sent], [[], []], 'connected, and waiting for them')
  assert.deepEqual(copies.map(c => c.enabled), [false])
  assert.equal(track.enabled, true, 'the screen itself still hears them')
  asked('vad blir det för mat')
  for (let i = 0; i < 5; i++) await Promise.resolve()
  assert.deepEqual(log, ['tone'])
  assert.deepEqual(copies.map(c => c.enabled), [true])
  // The room is muted until it answers, as when the question starts the call.
  assert.deepEqual(types(), ['session.input_audio.mute', 'session.instructions.append'])
  assert.match(sent[1].content ?? '', /vad blir det för mat/)
  call.hangUp()
})

test('dialed ahead: the question is told once, as the browser wrote it down in the end', async () => {
  const { call } = await open('live', { ready: Promise.resolve('lägg till hägg'), before: 'lägg till ägg' })
  for (let i = 0; i < 5; i++) await Promise.resolve()
  const told = sent.filter(x => x.type === 'session.instructions.append')
  assert.equal(told.length, 1)
  assert.match(told[0].content ?? '', /lägg till ägg/)
  call.hangUp()
})

test('dialed ahead with only a hello: the tone comes, and it hears the room', async () => {
  const { call, log } = await open('live', { ready: Promise.resolve(undefined) })
  assert.deepEqual(log, ['tone'])
  assert.deepEqual(types(), [])
  assert.deepEqual(copies.map(c => c.enabled), [true])
  call.hangUp()
})
