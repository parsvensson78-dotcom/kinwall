// Telling family members apart by their voice, on this screen only (a test). A grown-up has each
// person repeat a few sentences after the assistant; the screen keeps a voiceprint (a list of
// numbers, not a recording) in this browser's storage. What is said right after the wake word is
// compared with the voiceprints, and the assistant is told who is probably talking. It only listens
// once the wake word was heard, on the call's own microphone, so it never competes with the browser
// listening for the wake word. Nothing about voices leaves this screen: the speaker-recognition model
// (WavLM, from Hugging Face) is downloaded once and runs in the browser, in a worker of its own
// (voiceWorker.ts) so it never holds up the page.

import { MIC } from './talkMode.ts'

const KEY = 'kinwall.voiceprints'
const RATE = 16_000 // the model hears 16 kHz sound
/** How alike two voiceprints must be to count as the same person. The model suggests 0.86 for clean
 *  recordings; a kitchen microphone a few steps away, other words than were learned and a child's
 *  voice score lower for the same person (a voice learned and then asked about went unrecognized). */
export const SAME_VOICE = 0.78
/** Less than this much talking in a clip says too little about the voice: no guess. */
const MIN_VOICED_S = 0.6

/** `takes`: each learned sentence's own voiceprint (voices learned before 12 Dec 2026 have only the average). */
export type Voiceprint = { memberId: string; name: string; vec: number[]; takes?: number[][] }

export function voiceprints(): Voiceprint[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Voiceprint[]
    return Array.isArray(v) ? v.filter(p => p && typeof p.name === 'string' && Array.isArray(p.vec)) : []
  } catch { return [] }
}

export function saveVoiceprint(p: Voiceprint): void {
  localStorage.setItem(KEY, JSON.stringify([...voiceprints().filter(x => x.memberId !== p.memberId), p]))
}

export function forgetVoiceprint(memberId: string): void {
  localStorage.setItem(KEY, JSON.stringify(voiceprints().filter(x => x.memberId !== memberId)))
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

/** The mean of several takes of one voice. */
export function average(vecs: number[][]): number[] {
  if (!vecs.length) return []
  return vecs[0].map((_, i) => vecs.reduce((s, v) => s + (v[i] ?? 0), 0) / vecs.length)
}

/** How alike the voice is to each learned one, closest first: the average or the closest single take. */
export function scoreVoices(vec: number[], prints: Voiceprint[]): { p: Voiceprint; name: string; score: number }[] {
  return prints
    .map(p => ({ p, name: p.name, score: Math.max(cosine(vec, p.vec), ...(p.takes ?? []).map(t => cosine(vec, t))) }))
    .sort((a, b) => b.score - a.score)
}

/** Whose voice this is: the closest voiceprint, when it's close enough and clearly closer than the
 *  next one (siblings can sound alike, and a wrong name is worse than none). */
export function whoseVoice(vec: number[], prints: Voiceprint[], same = SAME_VOICE): Voiceprint | null {
  const scored = scoreVoices(vec, prints)
  if (!scored.length || scored[0].score < same) return null
  if (scored[1] && scored[0].score - scored[1].score < 0.02) return null
  return scored[0].p
}

/** Who is talking now, next to who was talking before in the same call (one check per thing said):
 *  - `first`: the first voice known in this call;
 *  - `same`: the same person again (nothing to tell);
 *  - `new`: someone else known: the assistant is told who it is now;
 *  - `other`: not anyone's voice for sure, and clearly not the one before: someone else is talking,
 *    and the assistant asks who if it matters, rather than going on as the one before;
 *  - `unsure`: too little to tell: whoever was talking before still counts. */
export type SpeakerTurn = { kind: 'first' | 'same' | 'new'; name: string } | { kind: 'other'; before: string } | { kind: 'unsure' }
/** How far below the line for "the same voice" the one before must score to be sure it isn't them.
 *  A voice heard over a kitchen often scores a little under the line and is still the same person. */
export const NOT_THEM = 0.12
export function speakerTurn(before: string | null, who: Voiceprint | null, scores: { name: string; score: number }[], same = SAME_VOICE): SpeakerTurn {
  if (who) return !before ? { kind: 'first', name: who.name } : who.name === before ? { kind: 'same', name: who.name } : { kind: 'new', name: who.name }
  if (!before || !scores.length) return { kind: 'unsure' }
  const theirs = scores.find(s => s.name === before)?.score ?? 0
  return theirs < same - NOT_THEM ? { kind: 'other', before } : { kind: 'unsure' }
}

/** How much of the last sound to check for one thing said in a call: as long as they talked (its
 *  words are written out a moment after they're said, so a little more), never so little that the
 *  voice can't be told, and never so much that the person before is in it too. */
export const heardClipMs = (talkedMs: number) => Math.min(7000, Math.max(2500, talkedMs + 1500))

/** Only the talking in a clip (16 kHz): quiet stretches around and between the words are left out,
 *  so the voice is what gets compared, not the room. Empty when nobody talked. */
export function voiced(clip: Float32Array, rate = RATE): Float32Array {
  const frame = Math.round(rate * 0.03)
  const n = Math.floor(clip.length / frame)
  const rms: number[] = []
  for (let f = 0; f < n; f++) {
    let sum = 0
    for (let i = f * frame; i < (f + 1) * frame; i++) sum += clip[i] * clip[i]
    rms.push(Math.sqrt(sum / frame))
  }
  const loud = [...rms].sort((a, b) => a - b)[Math.floor(n * 0.9)] ?? 0
  const bar = Math.max(0.004, loud * 0.2)
  const keep = rms.map((r, f) => r > bar || (rms[f - 1] ?? 0) > bar || (rms[f + 1] ?? 0) > bar)
  const out = new Float32Array(keep.filter(Boolean).length * frame)
  let at = 0
  keep.forEach((k, f) => { if (k) { out.set(clip.subarray(f * frame, (f + 1) * frame), at); at += frame } })
  return out
}

/** What a voice-learning take is compared by: its talking, or all of it when the talking is too short to tell. */
export const learnedPart = (take: Float32Array) => { const v = voiced(take); return v.length >= RATE * MIN_VOICED_S ? v : take }

/** Linear resampling to the model's 16 kHz. */
export function resample(input: Float32Array, from: number, to = RATE): Float32Array {
  if (from === to) return input
  const out = new Float32Array(Math.floor(input.length * to / from))
  const step = from / to
  for (let i = 0; i < out.length; i++) {
    const x = i * step, j = Math.floor(x), f = x - j
    out[i] = (input[j] ?? 0) * (1 - f) + (input[j + 1] ?? input[j] ?? 0) * f
  }
  return out
}

// The model runs in a worker (voiceWorker.ts), so working out a voice never holds up the page or a call.
let worker: Worker | null = null
let asked = 0
const waiting = new Map<number, { resolve: (v: number[]) => void; reject: (e: Error) => void }>()
function ask(audio?: Float32Array): Promise<number[]> {
  if (!worker) {
    const w = new Worker(new URL('./voiceWorker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<{ id: number; vec?: number[]; error?: string }>) => {
      const p = waiting.get(e.data.id)
      waiting.delete(e.data.id)
      if (e.data.error !== undefined || !e.data.vec) p?.reject(new Error(e.data.error ?? 'no voiceprint'))
      else p?.resolve(e.data.vec)
    }
    // A worker that fails to start or breaks: every question waiting gets an answer, and the next
    // one starts a fresh worker.
    w.onerror = () => { for (const p of waiting.values()) p.reject(new Error('voice worker failed')); waiting.clear(); worker = null; w.terminate() }
    worker = w
  }
  const id = ++asked
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    worker!.postMessage({ id, ...(audio ? { audio } : { load: true }) })
  })
}

/** Loads the model (the first time it downloads about 100 MB; after that it comes from the browser's cache). */
export function loadVoiceModel(): Promise<void> {
  return ask().then(() => {})
}

/** A voiceprint of 16 kHz sound. */
export function voiceVector(audio: Float32Array): Promise<number[]> {
  return ask(audio)
}

/** Records `ms` of sound from the microphone, as 16 kHz samples. */
export async function recordVoice(ms: number): Promise<Float32Array> {
  const ear = new VoiceEar(ms + 500)
  await ear.start()
  await new Promise(r => setTimeout(r, ms))
  const clip = ear.last(ms)
  ear.stop()
  return clip
}

/** Keeps the last few seconds of sound from a microphone, so the voice that just spoke can be
 *  recognized. */
export class VoiceEar {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private chunks: Float32Array[] = []
  private kept = 0
  private owned = true
  private keepMs: number
  private skip: () => boolean
  /** `skip`: sound heard while it says true isn't kept (the assistant's own voice playing), so the
   *  last few seconds are the person's. */
  constructor(keepMs = 5000, skip: () => boolean = () => false) { this.keepMs = keepMs; this.skip = skip }

  /** Listens to `stream` (a microphone someone else opened, left open on stop), or opens its own. */
  async start(stream?: MediaStream): Promise<void> {
    if (this.ctx) return
    // Processed the same way as a call's microphone, so a voice learned here sounds the same in a call.
    this.owned = !stream
    const mic = stream ?? await navigator.mediaDevices.getUserMedia(MIC)
    this.stream = mic
    const ctx = new AudioContext()
    this.ctx = ctx
    const source = ctx.createMediaStreamSource(mic)
    // ScriptProcessor is old but simple, and needs no separate worklet file.
    const node = ctx.createScriptProcessor(4096, 1, 1)
    const max = Math.ceil(ctx.sampleRate * this.keepMs / 1000)
    node.onaudioprocess = e => {
      if (this.skip()) return
      const data = new Float32Array(e.inputBuffer.getChannelData(0))
      this.chunks.push(data)
      this.kept += data.length
      while (this.kept - this.chunks[0].length > max) this.kept -= this.chunks.shift()!.length
    }
    source.connect(node)
    node.connect(ctx.destination) // a ScriptProcessor only runs when connected; it outputs silence
  }

  /** The last `ms` of sound, at 16 kHz. */
  last(ms: number): Float32Array {
    const rate = this.ctx?.sampleRate ?? RATE
    const all = new Float32Array(this.kept)
    let at = 0
    for (const c of this.chunks) { all.set(c, at); at += c.length }
    return resample(all.subarray(Math.max(0, all.length - Math.ceil(rate * ms / 1000))), rate)
  }

  stop(): void {
    if (this.owned) for (const t of this.stream?.getTracks() ?? []) t.stop()
    void this.ctx?.close().catch(() => {})
    this.ctx = null
    this.stream = null
    this.chunks = []
    this.kept = 0
  }
}

/** The last time a voice was checked on this screen, for ⚙ → "What I heard just now" and the test. */
export type VoiceCheck = { at: number; talkedMs: number; scores: { name: string; score: number }[]; who: string | null }
let lastCheck: VoiceCheck | null = null
export const lastVoiceCheck = () => lastCheck

/** Who said what was just heard (null when unsure, when it was too short to tell, or when nobody's
 *  voice is known here), with how alike each known voice was (empty when nothing was compared). */
export async function checkVoice(clip: Float32Array): Promise<{ who: Voiceprint | null; scores: { name: string; score: number }[] }> {
  const prints = voiceprints()
  if (!prints.length) return { who: null, scores: [] }
  const talk = voiced(clip)
  if (talk.length < RATE * MIN_VOICED_S) {
    lastCheck = { at: Date.now(), talkedMs: Math.round(talk.length / RATE * 1000), scores: [], who: null }
    return { who: null, scores: [] }
  }
  const vec = await voiceVector(talk)
  const who = whoseVoice(vec, prints)
  const scores = scoreVoices(vec, prints).map(({ name, score }) => ({ name, score }))
  lastCheck = { at: Date.now(), talkedMs: Math.round(talk.length / RATE * 1000), scores, who: who?.name ?? null }
  return { who, scores }
}

/** Who said what was just heard, or null when unsure. */
export const whoIsTalking = async (clip: Float32Array): Promise<Voiceprint | null> => (await checkVoice(clip)).who
