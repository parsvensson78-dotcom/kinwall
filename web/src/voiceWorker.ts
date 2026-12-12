// The speaker-recognition model (voiceId.ts) in a worker of its own: loading it and working out a
// voiceprint takes a second or more on the wall screen's processor, and on the page itself that held
// up everything, Konrad's call included. Messages: { id, audio } → { id, vec } or { id, error };
// { id, load: true } only loads the model. The model library is pinned, loaded from its CDN.
const LIBRARY = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js'
const MODEL = 'Xenova/wavlm-base-plus-sv'

type Library = {
  env: { allowLocalModels: boolean; useWasmCache?: boolean; backends: { onnx: { wasm?: { numThreads?: number } } } }
  AutoProcessor: { from_pretrained(m: string): Promise<(audio: Float32Array) => Promise<unknown>> }
  AutoModel: { from_pretrained(m: string, o?: unknown): Promise<(inputs: unknown) => Promise<{ embeddings: { data: Float32Array } }>> }
}
let loading: Promise<{ processor: (a: Float32Array) => Promise<unknown>; model: (i: unknown) => Promise<{ embeddings: { data: Float32Array } }> }> | null = null

function load() {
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

self.onmessage = async (e: MessageEvent<{ id: number; audio?: Float32Array; load?: boolean }>) => {
  const { id, audio } = e.data
  try {
    const { processor, model } = await load()
    if (!audio) { postMessage({ id, vec: [] }); return }
    const out = await model(await processor(audio))
    postMessage({ id, vec: Array.from(out.embeddings.data) })
  } catch (err) {
    postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
