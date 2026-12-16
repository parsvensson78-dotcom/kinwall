// The speech features and the learning for the screen's own "Hej Konrad" listener (ownWake.ts), with
// ONNX Runtime given from outside: the worker (ownWakeWorker.ts) passes the one that comes with Kinwall (ortRuntime.ts).
import { DIM, HOP, RATE, SPAN, WINDOW, embeddingEnds, featureAt, mixIn, padFront, partSteps, phraseSteps, pickThreshold, scaled, scoreOf, seeded, speechEnd, train, type WakeModel } from './ownWake.ts'

/** The slice of ONNX Runtime this uses. */
export type Ort = {
  InferenceSession: { create(model: Uint8Array): Promise<Session> }
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown
}
type Session = { inputNames: readonly string[]; outputNames: readonly string[]; run(feeds: Record<string, unknown>): Promise<Record<string, { data: unknown; dims: readonly number[] }>> }

const MEL_FRAMES = 76
const MEL_BINS = 32

export class Engine {
  private ort: Ort
  private mel: Session
  private emb: Session
  private constructor(ort: Ort, mel: Session, emb: Session) { this.ort = ort; this.mel = mel; this.emb = emb }

  static async create(ort: Ort, melModel: Uint8Array, embeddingModel: Uint8Array): Promise<Engine> {
    const [mel, emb] = await Promise.all([ort.InferenceSession.create(melModel), ort.InferenceSession.create(embeddingModel)])
    return new Engine(ort, mel, emb)
  }

  /** The embeddings of `windows` (each WINDOW samples, -1 to 1), in batches. */
  async embed(windows: Float32Array[]): Promise<Float32Array[]> {
    const out: Float32Array[] = []
    for (let at = 0; at < windows.length; at += 32) {
      const batch = windows.slice(at, at + 32)
      const audio = new Float32Array(batch.length * WINDOW)
      // The models take 16-bit sample values.
      batch.forEach((w, k) => { for (let i = 0; i < WINDOW; i++) audio[k * WINDOW + i] = (w[i] ?? 0) * 32767 })
      const melOut = await this.mel.run({ [this.mel.inputNames[0]]: new this.ort.Tensor('float32', audio, [batch.length, WINDOW]) })
      const spec = melOut[this.mel.outputNames[0]].data as Float32Array
      const per = spec.length / batch.length
      const input = new Float32Array(batch.length * MEL_FRAMES * MEL_BINS)
      for (let k = 0; k < batch.length; k++) {
        for (let i = 0; i < MEL_FRAMES * MEL_BINS; i++) input[k * MEL_FRAMES * MEL_BINS + i] = spec[k * per + i] / 10 + 2 // as openWakeWord does
      }
      const embOut = await this.emb.run({ [this.emb.inputNames[0]]: new this.ort.Tensor('float32', input, [batch.length, MEL_FRAMES, MEL_BINS, 1]) })
      const vecs = embOut[this.emb.outputNames[0]].data as Float32Array
      for (let k = 0; k < batch.length; k++) out.push(vecs.slice(k * DIM, (k + 1) * DIM))
    }
    return out
  }

  /** A clip's embeddings, one every 80 ms, the same way the listener hears them. */
  embedClip(clip: Float32Array): Promise<Float32Array[]> {
    return this.embed(embeddingEnds(clip.length).map(end => clip.subarray(end - WINDOW, end)))
  }
}

/** What the listener learns from: the family's takes of the phrase, other things they said, sound from
 *  this room, and classifier windows the room made while it listened. */
export type Lessons = { takes: Float32Array[]; others: Float32Array[]; rooms: Float32Array[]; roomWindows: Float32Array[] }

/** Learns "Hej Konrad" from the takes: each also softer, louder and with this room's sound under it.
 *  Null with fewer than three takes. Every fifth take and a fifth of the room are held back to set how
 *  sure it must be (pickThreshold). */
export async function learn(engine: Engine, l: Lessons, seed = 1, opts?: Parameters<typeof train>[2]): Promise<WakeModel | null> {
  const usable = l.takes.filter(t => speechEnd(t) > 0)
  if (usable.length < 3) return null
  const rand = seeded(seed)
  const room = () => l.rooms.length ? l.rooms[Math.floor(rand() * l.rooms.length)] : undefined
  const pos: Float32Array[] = [], neg: Float32Array[] = [], checkPos: Float32Array[] = [], checkNeg: Float32Array[] = []
  const toNeg = (x: Float32Array) => (rand() < 0.2 ? checkNeg : neg).push(x)
  for (let k = 0; k < usable.length; k++) {
    const take = usable[k]
    const held = usable.length >= 5 && k % 5 === 4
    const variants = [take, scaled(take, 0.4), scaled(take, 1.8)]
    for (const level of [0.3, 0.6, 1]) { const r = room(); if (r) variants.push(mixIn(take, r, level, Math.floor(rand() * r.length))) }
    for (const v of variants) {
      // Room sound (or quiet) in front, so the whole window has something before the phrase.
      const padded = padFront(v, Math.max(RATE / 2, SPAN + 4 * HOP - v.length), room())
      const end = speechEnd(padded)
      if (end < 0) continue
      const embs = await engine.embedClip(padded)
      const ends = embeddingEnds(padded.length)
      for (const i of phraseSteps(ends, end)) { const f = featureAt(embs, i); if (f) (held ? checkPos : pos).push(f) }
      for (const i of partSteps(ends, end)) { const f = featureAt(embs, i); if (f) toNeg(f) }
    }
  }
  // Other things said (padded like a take, and with the room under them too), and the room itself.
  for (const clip of l.others) {
    for (const v of [clip, ...[0.3, 0.8].flatMap(level => { const r = room(); return r ? [mixIn(clip, r, level, Math.floor(rand() * r.length))] : [] })]) {
      const embs = await engine.embedClip(padFront(v, Math.max(RATE / 2, SPAN + 4 * HOP - v.length), room()))
      for (let i = 15; i < embs.length; i++) { const f = featureAt(embs, i); if (f) toNeg(f) }
    }
  }
  for (const clip of l.rooms) {
    if (clip.length < SPAN) continue
    const embs = await engine.embedClip(clip)
    for (let i = 15; i < embs.length; i += 2) { const f = featureAt(embs, i); if (f) toNeg(f) }
  }
  for (const f of l.roomWindows) toNeg(f)
  if (!pos.length || !neg.length) return null
  const model = train(pos, neg, opts)
  // Few takes: it checks against what it learned from (more forgiving than it should be).
  const { threshold, quality } = pickThreshold((checkPos.length ? checkPos : pos).map(x => scoreOf(model, x)), (checkNeg.length ? checkNeg : neg).map(x => scoreOf(model, x)))
  return { ...model, threshold, quality, at: Date.now(), takes: usable.length }
}
