// The screen's own "Hej Konrad" listener at work (ownWake.ts), in a worker so it never holds up the
// page or a call. It hears the microphone (16 kHz, sent by ownWakeEar.ts), works out the speech features
// every 80 ms, scores them with the model learned on this screen, and keeps a little of what the room
// sounds like to learn from. Learning itself runs in a second copy of this worker, so listening goes
// on meanwhile. Everything is kept in this browser's IndexedDB, never sent anywhere.
//
// ONNX Runtime comes with Kinwall (ortRuntime.ts); the two small models come pinned from jsDelivr,
// checked against their SHA-256 and kept in the browser (modelFile.ts).
import { Engine, learn } from './ownWakeEngine.ts'
import { ort } from './ortRuntime.ts'
import { loadModel } from './modelFile.ts'
import { HOP, RATE, STEPS, TALK_BACK, TALK_WINDOWS, WINDOW, featureAt, relearnDue, reservoirSlot, scoreOf, talkPicks, Trigger, type WakeModel } from './ownWake.ts'

const MODELS = 'https://cdn.jsdelivr.net/npm/openwakeword-wasm-browser@0.1.1/models/'
const MEL = { url: MODELS + 'melspectrogram.onnx', sha256: 'ba2b0e0f8b7b875369a2c89cb13360ff53bac436f2895cced9f479fa65eb176f' }
const EMB = { url: MODELS + 'embedding_model.onnx', sha256: '70d164290c1d095d1d4ee149bc5e00543250a7316b59f31d056cff7bd3075c1f' }

/** Room windows (what the room sounds like, as features) and room clips (sound) kept to learn from. */
const ROOM_WINDOWS = 800
const ROOM_CLIPS = 30
const ROOM_CLIP_S = 2.5
/** One room window every this many steps (about 15 s), and one room clip every this many (about 90 s). */
const WINDOW_EVERY = 190
const CLIP_EVERY = 1125
/** What the room sounded like is only kept once this long has passed without anyone waking it: the
 *  wake phrase itself must never be learned as "not the phrase". */
const SETTLE_MS = 5000
/** At most this many takes the screen kept on its own, when the browser surely heard "Hej Konrad". */
const HEARD_TAKES = 40

type Clip = { id?: number; kind: 'take' | 'heard' | 'other'; memberId?: string; at: number; pcm: Int16Array }

// ---- storage ----
let dbp: Promise<IDBDatabase> | null = null
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('kinwall-own-wake', 2)
    req.onupgradeneeded = () => {
      const d = req.result
      const add = (name: string, opts?: IDBObjectStoreParameters) => { if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, opts) }
      add('clips', { keyPath: 'id', autoIncrement: true })
      add('roomWindows')
      add('roomClips')
      add('meta')
      add('talkWindows') // version 2: talk the browser heard without the name
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('no storage'))
  })
  return dbp
}
async function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db()
  return new Promise((resolve, reject) => {
    const req = run(d.transaction(store, mode).objectStore(store))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('storage'))
  })
}
const getMeta = <T>(key: string) => tx<T | undefined>('meta', 'readonly', s => s.get(key) as IDBRequest<T | undefined>)
const setMeta = (key: string, value: unknown) => tx('meta', 'readwrite', s => s.put(value, key))
const allOf = <T>(store: string) => tx<T[]>(store, 'readonly', s => s.getAll() as IDBRequest<T[]>)

const toPcm = (x: Float32Array) => { const o = new Int16Array(x.length); for (let i = 0; i < x.length; i++) o[i] = Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))); return o }
const fromPcm = (x: Int16Array) => { const o = new Float32Array(x.length); for (let i = 0; i < x.length; i++) o[i] = x[i] / 32768; return o }

// ---- models ----
let engine: Promise<Engine> | null = null
function loadEngine(): Promise<Engine> {
  engine ??= (async () => {
    const [mel, emb] = await Promise.all([loadModel(MEL), loadModel(EMB)])
    return Engine.create(ort, mel, emb)
  })()
  engine.catch(() => { engine = null })
  return engine
}

// ---- listening ----
let model: WakeModel | null = null
const trigger = new Trigger()
let unheard = 0 // samples at the end of `ring` not yet made into a step
const ring = new Float32Array(Math.max(WINDOW, RATE * ROOM_CLIP_S) + HOP) // the latest sound, for room clips
let ringFill = 0
const recent: Float32Array[] = [] // the latest embeddings, STEPS of them
const lately: Float32Array[] = [] // the latest classifier windows, TALK_BACK of them
let browserWoke = 0 // when the browser's speech recognition last woke: talk near it isn't learned as talk
let steps = 0
let busy = Promise.resolve()
let lastWake = 0
let pending: { at: number; save: () => Promise<unknown> }[] = []
let seenWindows = 0
let seenClips = 0

function keepSound(chunk: Float32Array) {
  if (chunk.length >= ring.length) { ring.set(chunk.subarray(chunk.length - ring.length)); ringFill = ring.length; return }
  ring.copyWithin(0, chunk.length)
  ring.set(chunk, ring.length - chunk.length)
  ringFill = Math.min(ring.length, ringFill + chunk.length)
}
const lastSound = (n: number) => ring.slice(ring.length - Math.min(n, ringFill))

async function hearSteps() {
  const e = await loadEngine()
  // Fallen behind by more than a second (a slow moment): the newest sound counts, the rest is skipped.
  if (unheard > RATE) unheard = HOP
  while (unheard >= HOP) {
    unheard -= HOP
    if (ringFill < WINDOW + unheard) continue
    const [vec] = await e.embed([ring.slice(ring.length - WINDOW - unheard, ring.length - unheard)])
    recent.push(vec)
    if (recent.length > STEPS) recent.shift()
    steps++
    const feat = featureAt(recent, recent.length - 1)
    if (!feat) continue
    lately.push(feat)
    if (lately.length > TALK_BACK) lately.shift()
    const now = Date.now()
    if (model) {
      const score = scoreOf(model, feat)
      if (trigger.hit(score, model.threshold, now)) { lastWake = now; pending = []; postMessage({ type: 'wake', score, at: now }) }
    }
    // Now and then, what the room sounds like, kept once nobody woke it around then.
    if (steps % WINDOW_EVERY === 0) pending.push({ at: now, save: () => keepRoomWindow(feat) })
    if (steps % CLIP_EVERY === 0 && ringFill >= RATE * ROOM_CLIP_S) { const clip = lastSound(RATE * ROOM_CLIP_S); pending.push({ at: now, save: () => keepRoomClip(clip) }) }
    const ready = pending.filter(p => now - p.at >= SETTLE_MS && p.at - lastWake >= SETTLE_MS)
    pending = pending.filter(p => now - p.at < SETTLE_MS)
    for (const p of ready) void p.save().catch(() => {})
  }
}

let rand = Math.random
async function keepRoomWindow(feat: Float32Array) {
  seenWindows = (await getMeta<number>('seenWindows')) ?? seenWindows
  const slot = reservoirSlot(seenWindows, ROOM_WINDOWS, rand)
  seenWindows++
  await setMeta('seenWindows', seenWindows)
  if (slot !== null) await tx('roomWindows', 'readwrite', s => s.put(feat, slot))
}
async function keepRoomClip(clip: Float32Array) {
  seenClips = (await getMeta<number>('seenClips')) ?? seenClips
  const slot = reservoirSlot(seenClips, ROOM_CLIPS, rand)
  seenClips++
  await setMeta('seenClips', seenClips)
  if (slot !== null) await tx('roomClips', 'readwrite', s => s.put(toPcm(clip), slot))
}

let seenTalk = 0
let talking = Promise.resolve()
/** The browser wrote down something said without the name: what the listener heard just before is
 *  kept as "not the phrase", and once there's enough new of it, the page is asked to learn again. */
async function keepTalk() {
  const now = Date.now()
  if (now - browserWoke < SETTLE_MS) return
  const picks = talkPicks(lately.length).map(i => lately[i])
  if (!picks.length) return
  seenTalk = (await getMeta<number>('seenTalk')) ?? seenTalk
  for (const feat of picks) {
    const slot = reservoirSlot(seenTalk++, TALK_WINDOWS, rand)
    if (slot !== null) await tx('talkWindows', 'readwrite', s => s.put(feat, slot))
  }
  await setMeta('seenTalk', seenTalk)
  const newTalk = ((await getMeta<number>('newTalk')) ?? 0) + picks.length
  await setMeta('newTalk', newTalk)
  if (model && relearnDue(newTalk, Math.max(model.at, (await getMeta<number>('relearnAsked')) ?? 0), now)) {
    await setMeta('relearnAsked', now)
    postMessage({ type: 'relearn' })
  }
}

// ---- learning ----
async function teach(): Promise<WakeModel | null> {
  const clips = await allOf<Clip>('clips')
  const lessons = {
    takes: clips.filter(c => c.kind === 'take' || c.kind === 'heard').map(c => fromPcm(c.pcm)),
    others: clips.filter(c => c.kind === 'other').map(c => fromPcm(c.pcm)),
    rooms: (await allOf<Int16Array>('roomClips')).map(fromPcm),
    roomWindows: [...await allOf<Float32Array>('roomWindows'), ...await allOf<Float32Array>('talkWindows')],
  }
  const m = await learn(await loadEngine(), lessons, clips.length + lessons.roomWindows.length)
  if (m) { await setMeta('model', m); await setMeta('newTalk', 0) }
  return m
}

/** What a grown-up sees in the settings: takes per person, and the model's state. */
async function summary() {
  const clips = await allOf<Clip>('clips')
  const takes: Record<string, number> = {}
  for (const c of clips) if (c.kind === 'take' && c.memberId) takes[c.memberId] = (takes[c.memberId] ?? 0) + 1
  const m = await getMeta<WakeModel>('model')
  return { takes, heard: clips.filter(c => c.kind === 'heard').length, model: m ? { at: m.at, quality: m.quality, takes: m.takes } : null, room: (await getMeta<number>('seenWindows')) ?? 0 }
}

type In =
  | { type: 'start' }
  | { type: 'audio'; pcm: Float32Array }
  | { type: 'heard' } // the browser's speech recognition woke it: what the room sounded like just then isn't kept
  | { type: 'talk' } // the browser wrote down something said without the name
  | { type: 'add'; id: number; kind: Clip['kind']; memberId?: string; pcm: Float32Array }
  | { type: 'forget'; id: number; memberId: string }
  | { type: 'teach'; id: number }
  | { type: 'reload' }
  | { type: 'summary'; id: number }

self.onmessage = (e: MessageEvent<In>) => {
  const m = e.data
  const reply = (id: number, run: () => Promise<unknown>) => { void run().then(result => postMessage({ id, result }), err => postMessage({ id, error: err instanceof Error ? err.message : String(err) })) }
  switch (m.type) {
    case 'start':
      void loadEngine().then(async () => { model = (await getMeta<WakeModel>('model')) ?? null; postMessage({ type: 'ready', learned: !!model }) }, err => postMessage({ type: 'failed', error: err instanceof Error ? err.message : String(err) }))
      return
    case 'reload':
      void getMeta<WakeModel>('model').then(x => { model = x ?? null })
      return
    case 'audio': {
      keepSound(m.pcm)
      unheard += m.pcm.length
      busy = busy.then(hearSteps).catch(() => {})
      return
    }
    case 'heard':
      lastWake = browserWoke = Date.now()
      pending = []
      return
    case 'talk':
      talking = talking.then(keepTalk).catch(() => {})
      return
    case 'add':
      reply(m.id, async () => {
        if (m.kind === 'heard') {
          const kept = (await allOf<Clip>('clips')).filter(c => c.kind === 'heard')
          for (const old of kept.slice(0, Math.max(0, kept.length - HEARD_TAKES + 1))) await tx('clips', 'readwrite', s => s.delete(old.id!))
        }
        await tx('clips', 'readwrite', s => s.add({ kind: m.kind, memberId: m.memberId, at: Date.now(), pcm: toPcm(m.pcm) } satisfies Clip))
      })
      return
    case 'forget':
      reply(m.id, async () => {
        for (const c of await allOf<Clip>('clips')) if (c.memberId === m.memberId) await tx('clips', 'readwrite', s => s.delete(c.id!))
      })
      return
    case 'teach':
      reply(m.id, teach)
      return
    case 'summary':
      reply(m.id, summary)
      return
  }
}
