// ONNX Runtime for the screen's two speech models: who is talking (voiceWorker.ts) and its own
// "Hej Konrad" listener (ownWakeWorker.ts). It comes from the npm package and is served by Kinwall
// itself, so no code from another site runs on the screen; only the models (data, checked against
// their SHA-256 in modelFile.ts) are fetched from elsewhere. Imported by workers only: the runtime
// is about 11 MB, fetched the first time a screen uses one of them.
import * as ort from 'onnxruntime-web/wasm'
// The package's exports don't list its runtime files, so they're imported by path to be served with the app.
import wasm from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url'
import mjs from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url'

ort.env.wasm.numThreads = 1 // no worker threads without cross-origin isolation
ort.env.wasm.proxy = false // already in a worker
ort.env.wasm.wasmPaths = { wasm, mjs }

export { ort }
