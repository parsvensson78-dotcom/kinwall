// The soft rising tone a call plays the moment it really hears the room, like a smart speaker's
// "I'm listening" sound: before it, what's said never reaches the call (talkMode.ts live). Short and
// quiet, so the call's echo cancelling takes it out of what the microphone sends.

/** The two notes (Hz) and how long each lasts (s). */
export const TONE_NOTES: { hz: number; s: number }[] = [{ hz: 660, s: 0.09 }, { hz: 990, s: 0.13 }]
const TONE_GAIN = 0.07

/** Plays the tone. Silent where Web Audio isn't allowed yet (no tap since the page loaded). */
export function listeningTone(): void {
  try {
    const ctx = new AudioContext()
    if (ctx.state !== 'running') void ctx.resume().catch(() => {})
    let at = ctx.currentTime + 0.02
    for (const note of TONE_NOTES) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = note.hz
      gain.gain.setValueAtTime(0, at)
      gain.gain.linearRampToValueAtTime(TONE_GAIN, at + 0.015)
      gain.gain.linearRampToValueAtTime(0, at + note.s)
      osc.connect(gain).connect(ctx.destination)
      osc.start(at)
      osc.stop(at + note.s)
      at += note.s
    }
    setTimeout(() => { void ctx.close().catch(() => {}) }, (at - ctx.currentTime) * 1000 + 300)
  } catch { /* no Web Audio: the words on the panel say it */ }
}
