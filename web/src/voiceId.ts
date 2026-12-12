// Telling family members apart by their voice, on this screen only (a test). A grown-up has each
// person repeat a few sentences after the assistant; the screen keeps a voiceprint (a list of
// numbers, not a recording) in this browser's storage. What is said right after the wake word is
// compared with the voiceprints, and the assistant is told who is probably talking. It only listens
// once the wake word was heard, on the call's own microphone, so it never competes with the browser
// listening for the wake word. Nothing about voices leaves this screen: the speaker-recognition model
// (WavLM, from Hugging Face) is downloaded once and runs in the browser.

/** The model library, pinned, loaded only when this is used (it's large). */
const LIBRARY = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js'
const MODEL = 'Xenova/wavlm-base-plus-sv'
const KEY = 'kinwall.voiceprints'
const RATE = 16_000 // the model hears 16 kHz sound
/** How alike two voiceprints must be to count as the same person (the model's own suggestion). */
export const SAME_VOICE = 0.86

export type Voiceprint = { memberId: string; name: string; vec: number[] }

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

/** Whose voice this is: the closest voiceprint, when it's close enough and clearly closer than the
 *  next one (siblings can sound alike, and a wrong name is worse than none). */
export function whoseVoice(vec: number[], prints: Voiceprint[], same = SAME_VOICE): Voiceprint | null {
  const scored = prints.map(p => ({ p, s: cosine(vec, p.vec) })).sort((a, b) => b.s - a.s)
  if (!scored.length || scored[0].s < same) return null
  if (scored[1] && scored[0].s - scored[1].s < 0.02) return null
  return scored[0].p
}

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

type Library = {
  env: { allowLocalModels: boolean; useWasmCache?: boolean; backends: { onnx: { wasm?: { numThreads?: number } } } }
  AutoProcessor: { from_pretrained(m: string): Promise<(audio: Float32Array) => Promise<unknown>> }
  AutoModel: { from_pretrained(m: string, o?: unknown): Promise<(inputs: unknown) => Promise<{ embeddings: { data: Float32Array } }>> }
}
let loading: Promise<{ processor: (a: Float32Array) => Promise<unknown>; model: (i: unknown) => Promise<{ embeddings: { data: Float32Array } }> }> | null = null

/** Loads the model (the first time it downloads about 100 MB; after that it comes from the browser's cache). */
export function loadVoiceModel() {
  loading ??= (async () => {
    const lib = (await import(/* @vite-ignore */ LIBRARY)) as Library
    lib.env.allowLocalModels = false
    lib.env.useWasmCache = false // no blob: scripts, which the CSP doesn't allow
    if (lib.env.backends.onnx.wasm) lib.env.backends.onnx.wasm.numThreads = 1 // no worker threads without cross-origin isolation
    const [processor, model] = await Promise.all([lib.AutoProcessor.from_pretrained(MODEL), lib.AutoModel.from_pretrained(MODEL, { dtype: 'q8' })])
    return { processor, model }
  })()
  loading.catch(() => { loading = null })
  return loading
}

/** A voiceprint of 16 kHz sound. */
export async function voiceVector(audio: Float32Array): Promise<number[]> {
  const { processor, model } = await loadVoiceModel()
  const out = await model(await processor(audio))
  return Array.from(out.embeddings.data)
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
  constructor(keepMs = 5000) { this.keepMs = keepMs }

  /** Listens to `stream` (a microphone someone else opened, left open on stop), or opens its own. */
  async start(stream?: MediaStream): Promise<void> {
    if (this.ctx) return
    // Processed the same way as a call's microphone, so a voice learned here sounds the same in a call.
    this.owned = !stream
    const mic = stream ?? await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    this.stream = mic
    const ctx = new AudioContext()
    this.ctx = ctx
    const source = ctx.createMediaStreamSource(mic)
    // ScriptProcessor is old but simple, and needs no separate worklet file.
    const node = ctx.createScriptProcessor(4096, 1, 1)
    const max = Math.ceil(ctx.sampleRate * this.keepMs / 1000)
    node.onaudioprocess = e => {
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

/** Who said what was just heard, or null when unsure or nobody's voice is known here. */
export async function whoIsTalking(clip: Float32Array): Promise<Voiceprint | null> {
  const prints = voiceprints()
  if (!prints.length || clip.length < RATE) return null
  return whoseVoice(await voiceVector(clip), prints)
}
