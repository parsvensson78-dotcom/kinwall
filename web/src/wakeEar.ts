// "Hear children better" (a test, per screen, ⚙ in the assistant's panel): the wake-word listener hears
// the microphone through a compressor and a gain of its own, so a child a few steps away reaches
// Chrome's speech recognition as clearly as a grown-up at the screen. The browser's own gain control
// stays off (it turns the Windows microphone slider down after loud talk, talkMode.ts MIC). Chrome on
// a computer passes such a track to its speech recognition from version 135 (start(audioTrack)); an
// older browser ignores it and hears the microphone as it is.
import { MIC } from './talkMode.ts'

export const WAKE_BOOST_KEY = 'kinwall.assistantWakeBoost' // '1': this screen boosts the microphone for the wake word

/** How much louder the soft parts get: a compressor evens out near and far, then this lifts it all. */
const GAIN = 2.5

export type BoostedMic = { track: MediaStreamTrack; stop: () => void }

/** The microphone through a compressor and gain, as one audio track; null when it can't be had. */
export async function boostedMic(): Promise<BoostedMic | null> {
  let mic: MediaStream | null = null
  let ctx: AudioContext | null = null
  try {
    mic = await navigator.mediaDevices.getUserMedia(MIC)
    ctx = new AudioContext()
    await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 500))])
    const source = ctx.createMediaStreamSource(mic)
    const squeeze = ctx.createDynamicsCompressor()
    squeeze.threshold.value = -40
    squeeze.knee.value = 20
    squeeze.ratio.value = 4
    squeeze.attack.value = 0.005
    squeeze.release.value = 0.25
    const lift = ctx.createGain()
    lift.gain.value = GAIN
    const out = ctx.createMediaStreamDestination()
    source.connect(squeeze).connect(lift).connect(out)
    const track = out.stream.getAudioTracks()[0]
    if (!track) throw new Error('no track')
    const c = ctx, m = mic
    return { track, stop: () => { for (const t of m.getTracks()) t.stop(); void c.close().catch(() => {}) } }
  } catch {
    for (const t of mic?.getTracks() ?? []) t.stop()
    void ctx?.close().catch(() => {})
    return null
  }
}
