// Lines read aloud in the assistant's call voice (POST /api/assistant/speech) are kept on this
// device, so a game line or a voice-learning sentence plays at once the next time instead of after
// a new GPT-Live session. Only short lines in the call voice are kept (a text-to-speech stand-in
// isn't), up to KEEP of them, oldest out first. Browser Cache Storage, this device only.

// v1 kept silent recordings (12 Dec 2026: GPT-Live talks only while it hears a room), and v2 lines
// cut short for a few minutes (a faster room clock), so both go.
export const VOICE_STORE = 'kinwall-voice-v3'
const OLD_STORES = ['kinwall-voice-v1', 'kinwall-voice-v2']
const KEEP = 400
/** Longer than this is an answer, not a line that comes back. */
const LONGEST = 300

export const keepable = (text: string, voice: string | null) => voice === 'live' && text.trim().length > 0 && text.length <= LONGEST

async function keyFor(text: string, language: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(language + '\n' + text.trim()))
  const hex = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
  return new Request(`${location.origin}/voice-line/${hex}`)
}

let cleared = false
const open = () => {
  if (!('caches' in window)) return Promise.reject(new Error('no cache storage'))
  if (!cleared) {
    cleared = true
    for (const old of OLD_STORES) void caches.delete(old).catch(() => false)
  }
  return caches.open(VOICE_STORE)
}

/** The kept recording of `text`, or null. */
export async function keptLine(text: string, language: string): Promise<Blob | null> {
  try {
    const hit = await (await open()).match(await keyFor(text, language))
    return hit ? await hit.blob() : null
  } catch { return null }
}

/** Keeps a recording of `text` that came in the call voice. */
export async function keepLine(text: string, language: string, voice: string | null, audio: Blob): Promise<void> {
  if (!keepable(text, voice)) return
  try {
    const store = await open()
    await store.put(await keyFor(text, language), new Response(audio, { headers: { 'Content-Type': audio.type || 'audio/wav' } }))
    const keys = await store.keys()
    for (const old of keys.slice(0, Math.max(0, keys.length - KEEP))) await store.delete(old)
  } catch { /* storage full or blocked: it's fetched again next time */ }
}
