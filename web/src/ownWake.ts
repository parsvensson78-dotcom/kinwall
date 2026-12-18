// The screen's own "Hej Konrad" listener (a test, beside the browser's speech recognition): a small
// model on this screen that only listens for the wake phrase, so music or kitchen noise that throws the
// browser's speech service off doesn't have to. Sound becomes speech features with openWakeWord's
// shared models (a mel spectrogram, then Google's speech embedding: 96 numbers per 80 ms), and a
// classifier learned on this screen tells "Hej Konrad" from everything else: the family's own takes of
// the phrase (VoiceLearn.tsx), mixed with sound from this kitchen, against what the room sounds like.
// The models run in a worker (ownWakeWorker.ts); this file is the pure part, tested on its own
// (test/ownWake.test.ts). Nothing here leaves the screen.

export const RATE = 16_000
/** One step: an embedding every 80 ms. */
export const HOP = 1280
/** Sound one embedding hears: 76 mel frames of 10 ms, plus the first frame's 25 ms window. */
export const WINDOW = 12_560
/** Embeddings the classifier looks at: 16 steps, about two seconds of sound in all. */
export const STEPS = 16
export const DIM = 96
export const FEATURES = STEPS * DIM
/** Sound one classifier window covers, in samples. */
export const SPAN = WINDOW + (STEPS - 1) * HOP

/** Where each embedding of a clip ends (sample index, exclusive), every HOP, once a whole WINDOW fits. */
export function embeddingEnds(length: number): number[] {
  const ends: number[] = []
  for (let end = WINDOW; end <= length; end += HOP) ends.push(end)
  return ends
}

/** The classifier's input from a run of embeddings: the STEPS that end at `last` (inclusive), one after
 *  another, or null when there aren't that many yet. */
export function featureAt(embeddings: ArrayLike<number>[], last: number): Float32Array | null {
  if (last < STEPS - 1 || last >= embeddings.length) return null
  const out = new Float32Array(FEATURES)
  for (let k = 0; k < STEPS; k++) {
    const e = embeddings[last - STEPS + 1 + k]
    for (let d = 0; d < DIM; d++) out[k * DIM + d] = e[d] ?? 0
  }
  return out
}

/** Where the talking in a clip ends (a sample index), or -1 when nobody talked: the last 30 ms frame
 *  well above the clip's quiet. */
export function speechEnd(clip: Float32Array, rate = RATE): number {
  const frame = Math.round(rate * 0.03)
  const n = Math.floor(clip.length / frame)
  if (!n) return -1
  const rms: number[] = []
  for (let f = 0; f < n; f++) {
    let sum = 0
    for (let i = f * frame; i < (f + 1) * frame; i++) sum += clip[i] * clip[i]
    rms.push(Math.sqrt(sum / frame))
  }
  const sorted = [...rms].sort((a, b) => a - b)
  const floor = sorted[Math.floor(n * 0.1)] ?? 0
  const loud = sorted[Math.floor(n * 0.95)] ?? 0
  if (loud < 0.005 || loud < floor * 3) return -1
  const bar = floor + (loud - floor) * 0.15
  for (let f = n - 1; f >= 0; f--) if (rms[f] > bar) return (f + 1) * frame
  return -1
}

/** Which classifier windows of a take hold the whole phrase: those whose last embedding ends from just
 *  before the talking ends to a moment after (the listener hears it there, as the phrase finishes). */
export function phraseSteps(ends: number[], end: number): number[] {
  const steps: number[] = []
  ends.forEach((e, i) => { if (i >= STEPS - 1 && e >= end - HOP && e <= end + 4 * HOP) steps.push(i) })
  return steps
}

/** Windows of a take that end well before the talking does: part of the phrase ("Hej" alone) is not
 *  the phrase, so these teach it to wait for the name. */
export function partSteps(ends: number[], end: number): number[] {
  const steps: number[] = []
  ends.forEach((e, i) => { if (i >= STEPS - 1 && e <= end - 6 * HOP) steps.push(i) })
  return steps
}

/** `speech` with `room` sound under it, the room at `level` times the speech's loudness (a kitchen
 *  with music is often as loud as the person), from `offset` in the room clip, looping. */
export function mixIn(speech: Float32Array, room: Float32Array, level: number, offset = 0): Float32Array {
  const out = new Float32Array(speech.length)
  if (!room.length) { out.set(speech); return out }
  const rs = rms(speech), rr = rms(room)
  const g = rr > 1e-6 ? (rs * level) / rr : 0
  for (let i = 0; i < speech.length; i++) out[i] = Math.max(-1, Math.min(1, speech[i] + g * room[(offset + i) % room.length]))
  return out
}

export function rms(x: Float32Array): number {
  let s = 0
  for (let i = 0; i < x.length; i++) s += x[i] * x[i]
  return x.length ? Math.sqrt(s / x.length) : 0
}

/** Louder or softer, as from nearer or further away. */
export function scaled(x: Float32Array, gain: number): Float32Array {
  const out = new Float32Array(x.length)
  for (let i = 0; i < x.length; i++) out[i] = Math.max(-1, Math.min(1, x[i] * gain))
  return out
}

/** `x` with `before` seconds of `pad` (quiet or room sound) in front, so a short take fills a window. */
export function padFront(x: Float32Array, samples: number, pad?: Float32Array): Float32Array {
  const out = new Float32Array(x.length + samples)
  if (pad?.length) for (let i = 0; i < samples; i++) out[i] = pad[i % pad.length]
  out.set(x, samples)
  return out
}

export type WakeModel = { w: number[]; b: number; mean: number[]; std: number[]; threshold: number; at: number; takes: number; quality: number }

const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))))

/** How sure the model is that the window is the phrase, 0 to 1. */
export function scoreOf(m: Pick<WakeModel, 'w' | 'b' | 'mean' | 'std'>, x: ArrayLike<number>): number {
  let z = m.b
  for (let i = 0; i < m.w.length; i++) z += m.w[i] * ((x[i] - m.mean[i]) / m.std[i])
  return sigmoid(z)
}

/** A seeded random number generator, so training comes out the same each time for the same sound. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 }
}

/** Logistic regression, the classes weighted equally, with L2 and Adam: small and quick enough to
 *  learn on the wall screen in a few seconds. */
export function train(pos: Float32Array[], neg: Float32Array[], opts: { epochs?: number; l2?: number; rate?: number } = {}): Pick<WakeModel, 'w' | 'b' | 'mean' | 'std'> {
  const epochs = opts.epochs ?? 150, l2 = opts.l2 ?? 0.01, lr = opts.rate ?? 0.01
  const all = [...pos, ...neg]
  const d = all[0]?.length ?? FEATURES
  const mean = new Array<number>(d).fill(0), std = new Array<number>(d).fill(0)
  for (const x of all) for (let i = 0; i < d; i++) mean[i] += x[i] / all.length
  for (const x of all) for (let i = 0; i < d; i++) std[i] += (x[i] - mean[i]) ** 2 / all.length
  for (let i = 0; i < d; i++) std[i] = Math.sqrt(std[i]) || 1
  const z = all.map(x => { const v = new Float32Array(d); for (let i = 0; i < d; i++) v[i] = (x[i] - mean[i]) / std[i]; return v })
  const y = all.map((_, k) => (k < pos.length ? 1 : 0))
  const weight = all.map((_, k) => (k < pos.length ? 0.5 / pos.length : 0.5 / neg.length))
  const w = new Float64Array(d), m1 = new Float64Array(d), m2 = new Float64Array(d)
  let b = 0, b1 = 0, b2 = 0
  const grad = new Float64Array(d)
  for (let t = 1; t <= epochs; t++) {
    grad.fill(0)
    let gb = 0
    for (let k = 0; k < z.length; k++) {
      let s = b
      const v = z[k]
      for (let i = 0; i < d; i++) s += w[i] * v[i]
      const e = (sigmoid(s) - y[k]) * weight[k]
      gb += e
      for (let i = 0; i < d; i++) grad[i] += e * v[i]
    }
    for (let i = 0; i < d; i++) {
      const g = grad[i] + l2 * w[i]
      m1[i] = 0.9 * m1[i] + 0.1 * g
      m2[i] = 0.999 * m2[i] + 0.001 * g * g
      w[i] -= lr * (m1[i] / (1 - 0.9 ** t)) / (Math.sqrt(m2[i] / (1 - 0.999 ** t)) + 1e-8)
    }
    b1 = 0.9 * b1 + 0.1 * gb
    b2 = 0.999 * b2 + 0.001 * gb * gb
    b -= lr * (b1 / (1 - 0.9 ** t)) / (Math.sqrt(b2 / (1 - 0.999 ** t)) + 1e-8)
  }
  return { w: Array.from(w), b, mean, std }
}

/** How sure it must be to wake: above everything from the room it was checked against, with a margin,
 *  never below one half. `quality`: the share of the phrase's checks that still clear it. */
export function pickThreshold(posScores: number[], negScores: number[]): { threshold: number; quality: number } {
  const worstRoom = negScores.length ? Math.max(...negScores) : 0
  const threshold = Math.min(0.98, Math.max(0.5, worstRoom + 0.1))
  const quality = posScores.length ? posScores.filter(s => s >= threshold).length / posScores.length : 0
  return { threshold, quality: Math.round(quality * 100) / 100 }
}

/** Keeps at most `max` of what it is offered, each one offered so far equally likely to be among them. */
export function reservoirSlot(seen: number, max: number, rand: () => number): number | null {
  if (seen < max) return seen
  const j = Math.floor(rand() * (seen + 1))
  return j < max ? j : null
}

/** Talk the browser heard without the name ("vad blir det för mat?") is "not the phrase": the
 *  listener's last TALK_BACK steps (about five seconds) when the browser writes down such a phrase, one
 *  window in TALK_EVERY, at most TALK_WINDOWS of them kept. Without these it only knew a quiet kitchen
 *  and woke on almost anything anyone said. */
export const TALK_BACK = 60
export const TALK_EVERY = 2
export const TALK_WINDOWS = 1500

/** Which of the last `have` steps (0 = oldest) to keep as talk: every TALK_EVERY-th, newest first. */
export function talkPicks(have: number): number[] {
  const out: number[] = []
  for (let i = have - 1; i >= Math.max(0, have - TALK_BACK); i -= TALK_EVERY) out.push(i)
  return out
}

/** It learns again on its own, with what it has heard since: once this much new talk has been kept,
 *  and at most once every RELEARN_GAP_MS. */
export const RELEARN_AFTER = 150
export const RELEARN_GAP_MS = 3 * 60 * 60_000
export function relearnDue(newTalk: number, lastLearned: number, now: number): boolean {
  return newTalk >= RELEARN_AFTER && now - lastLearned >= RELEARN_GAP_MS
}

/** After a wake, it doesn't wake again for a moment (the same phrase is heard in several steps). */
export const REST_MS = 3000

/** Wakes on a step that clears the threshold, once per REST_MS. */
export class Trigger {
  private last = -Infinity
  hit(score: number, threshold: number, now: number): boolean {
    if (score < threshold || now - this.last < REST_MS) return false
    this.last = now
    return true
  }
}

/** 16 kHz sound as a WAV file, to play back what the listener heard. */
export function wavOf(pcm: Float32Array, rate = RATE): ArrayBuffer {
  const buf = new ArrayBuffer(44 + pcm.length * 2)
  const v = new DataView(buf)
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)) }
  text(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); text(8, 'WAVE')
  text(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  text(36, 'data'); v.setUint32(40, pcm.length * 2, true)
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), true)
  return buf
}
