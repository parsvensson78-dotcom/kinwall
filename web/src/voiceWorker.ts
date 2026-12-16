// The speaker-recognition model (voiceId.ts) in a worker of its own: loading it and working out a
// voiceprint takes a second or more on the wall screen's processor, and on the page itself that held
// up everything, Konrad's call included. Messages: { id, audio } → { id, vec } or { id, error };
// { id, load: true } only loads the model.
//
// The model is WavLM base plus for speaker verification, 8-bit (about 100 MB, too big to serve with
// the app): it comes from Hugging Face at one fixed commit, checked against its SHA-256, and is kept in
// the browser after the first time (modelFile.ts). It runs on the ONNX Runtime that comes with Kinwall
// (ortRuntime.ts). Its input is the plain 16 kHz sound, as transformers.js gave it (this model's
// preprocessor doesn't normalize), and its output the 512-number voiceprint, the same as the
// voiceprints learned before, which keep working.
import { ort } from './ortRuntime.ts'
import { loadModel, type ModelFile } from './modelFile.ts'

const REPO = 'https://huggingface.co/Xenova/wavlm-base-plus-sv/resolve/'
const MODEL: ModelFile = {
  url: REPO + 'e61029603001bd11295c36d878698708bf59190f/onnx/model_quantized.onnx',
  sha256: '576bf6017796bdd179824d801b3a355a1dda2451559c6a398562175e33589f68',
  older: { cache: 'transformers-cache', url: REPO + 'main/onnx/model_quantized.onnx' },
}

let loading: Promise<ort.InferenceSession> | null = null
function load() {
  loading ??= loadModel(MODEL).then(bytes => ort.InferenceSession.create(bytes))
  loading.catch(() => { loading = null })
  return loading
}

async function voiceprint(session: ort.InferenceSession, audio: Float32Array): Promise<number[]> {
  const dims = [1, audio.length]
  const feeds: Record<string, ort.Tensor> = { input_values: new ort.Tensor('float32', audio, dims) }
  if (session.inputNames.includes('attention_mask')) feeds.attention_mask = new ort.Tensor('int64', new BigInt64Array(audio.length).fill(1n), dims)
  const out = await session.run(feeds)
  return Array.from(out.embeddings.data as Float32Array)
}

self.onmessage = async (e: MessageEvent<{ id: number; audio?: Float32Array; load?: boolean }>) => {
  const { id, audio } = e.data
  try {
    const session = await load()
    postMessage({ id, vec: audio ? await voiceprint(session, audio) : [] })
  } catch (err) {
    postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
