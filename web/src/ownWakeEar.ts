// The page's side of the screen's own "Hej Konrad" listener (ownWake.ts, ownWakeWorker.ts): opens the
// microphone, sends its sound to the worker at 16 kHz, and passes on when the worker thinks it heard
// the phrase. Also records and forgets the family's takes, and has a second worker learn from them.
// For now it only listens beside the browser's speech recognition and counts how it would have done
// (useWakeWord.ts, the hourly line); it doesn't wake the assistant on its own yet.
import { MIC } from './talkMode.ts'
import { resample } from './voiceId.ts'
import { RATE } from './ownWake.ts'

/** How much sound it keeps to look back on: a whole question with the wake word (talkTrace.ts). */
const KEEP_S = 12
const LEARNED_KEY = 'kinwall.ownWakeLearned' // '1': a model was learned on this screen

type Reply = { id?: number; result?: unknown; error?: string; type?: string; score?: number; at?: number; learned?: boolean }
function spawn(onEvent?: (m: Reply) => void) {
  const w = new Worker(new URL('./ownWakeWorker.ts', import.meta.url), { type: 'module' })
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  let next = 0
  w.onmessage = (e: MessageEvent<Reply>) => {
    const m = e.data
    if (m.id === undefined) { onEvent?.(m); return }
    const p = waiting.get(m.id)
    waiting.delete(m.id)
    if (m.error !== undefined) p?.reject(new Error(m.error)); else p?.resolve(m.result)
  }
  w.onerror = () => { for (const p of waiting.values()) p.reject(new Error('the listener stopped')); waiting.clear() }
  const ask = <T>(msg: Record<string, unknown>, transfer: Transferable[] = []) => new Promise<T>((resolve, reject) => {
    const id = ++next
    waiting.set(id, { resolve: v => resolve(v as T), reject })
    w.postMessage({ ...msg, id }, transfer)
  })
  return { w, ask }
}

/** Whether this screen has learned the phrase yet (so a listener is worth starting). */
export const ownWakeLearned = () => localStorage.getItem(LEARNED_KEY) === '1'

let store: ReturnType<typeof spawn> | null = null
const storage = () => (store ??= spawn())

/** Keeps a take of the phrase (`take`), one the browser surely heard (`heard`), or something else said (`other`). */
export function keepTake(kind: 'take' | 'heard' | 'other', pcm: Float32Array, memberId?: string): Promise<void> {
  const copy = new Float32Array(pcm)
  return storage().ask({ type: 'add', kind, memberId, pcm: copy }, [copy.buffer])
}

export function forgetTakes(memberId: string): Promise<void> {
  return storage().ask({ type: 'forget', memberId })
}

export type OwnWakeSummary = { takes: Record<string, number>; heard: number; model: { at: number; quality: number; takes: number } | null; room: number }
export function ownWakeSummary(): Promise<OwnWakeSummary> {
  return storage().ask({ type: 'summary' })
}

let listening: { reload: () => void } | null = null
let teaching: Promise<OwnWakeSummary['model']> | null = null

/** Learns the phrase from the takes kept (in a worker of its own: a minute or two on the wall screen),
 *  and a running listener starts using what it learned. One lesson at a time. */
export function learnOwnWake(): Promise<OwnWakeSummary['model']> {
  teaching ??= teach().finally(() => { teaching = null })
  return teaching
}
async function teach(): Promise<OwnWakeSummary['model']> {
  const teacher = spawn()
  try {
    const m = await teacher.ask<{ at: number; quality: number; takes: number } | null>({ type: 'teach' })
    if (m) localStorage.setItem(LEARNED_KEY, '1')
    listening?.reload()
    return m ? { at: m.at, quality: m.quality, takes: m.takes } : null
  } finally { teacher.w.terminate() }
}

export type OwnEar = {
  /** The browser's speech recognition woke it: what the room sounded like just then isn't learned. */
  heardElsewhere: () => void
  /** The browser wrote down something said without the name: learned as "not the phrase". */
  talk: () => void
  /** The last `ms` of sound, at 16 kHz (a take the browser surely heard). */
  last: (ms: number) => Float32Array
  stop: () => void
}

/** Starts listening. `onWake`: it thinks it heard the phrase, at `at` (ms), this sure. */
export async function startOwnEar(onWake: (at: number, score: number) => void): Promise<OwnEar | null> {
  let mic: MediaStream | null = null
  let ctx: AudioContext | null = null
  const ear = spawn(m => {
    if (m.type === 'wake' && typeof m.at === 'number') onWake(m.at, m.score ?? 0)
    // Enough new talk heard since it last learned: it learns again, in the background.
    if (m.type === 'relearn') void learnOwnWake().catch(() => {})
  })
  try {
    mic = await navigator.mediaDevices.getUserMedia(MIC)
    try { ctx = new AudioContext({ sampleRate: RATE }) } catch { ctx = new AudioContext() }
    const rate = ctx.sampleRate
    const node = ctx.createScriptProcessor(4096, 1, 1)
    const keep = new Float32Array(RATE * KEEP_S)
    node.onaudioprocess = e => {
      const pcm = resample(new Float32Array(e.inputBuffer.getChannelData(0)), rate)
      if (pcm.length >= keep.length) keep.set(pcm.subarray(pcm.length - keep.length))
      else { keep.copyWithin(0, pcm.length); keep.set(pcm, keep.length - pcm.length) }
      const out = new Float32Array(pcm)
      ear.w.postMessage({ type: 'audio', pcm: out }, [out.buffer])
    }
    ctx.createMediaStreamSource(mic).connect(node)
    node.connect(ctx.destination) // a ScriptProcessor only runs when connected; it outputs silence
    ear.w.postMessage({ type: 'start' })
    const c = ctx, m = mic
    const own: OwnEar & { reload: () => void } = {
      heardElsewhere: () => ear.w.postMessage({ type: 'heard' }),
      talk: () => ear.w.postMessage({ type: 'talk' }),
      last: ms => keep.slice(Math.max(0, keep.length - Math.round(RATE * ms / 1000))),
      reload: () => ear.w.postMessage({ type: 'reload' }),
      stop: () => {
        if (listening === own) listening = null
        node.onaudioprocess = null
        for (const t of m.getTracks()) t.stop()
        void c.close().catch(() => {})
        ear.w.terminate()
      },
    }
    listening = own
    return own
  } catch (e) {
    console.warn('own wake listener:', e)
    for (const t of mic?.getTracks() ?? []) t.stop()
    void ctx?.close().catch(() => {})
    ear.w.terminate()
    return null
  }
}
