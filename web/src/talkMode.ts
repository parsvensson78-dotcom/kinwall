// Talking mode (Assistant.tsx, per screen): a live voice conversation with the assistant through
// OpenAI's realtime voice. The browser sends its microphone and plays the voice over WebRTC; the
// server connects the call (POST /api/assistant/voice, so the key stays there) with the assistant's
// instructions and tools, and runs each tool the model asks for (POST /api/assistant/voice/tool).
// What the model sends on the data channel is read by `readVoiceEvent`, pure and tested
// (test/talkMode.test.ts).
import type { PandaMood } from './Panda.tsx'
import { LISTEN_NOTE, TASK_ALREADY_DONE, TASK_DONE_QUIET, earlyDoneNote, saidBeforeNote, taskDoneNote } from './talkPrompts.ts'
import { asksAction, claimsAction } from './assistant.ts'
import { lang } from './i18n.ts'

export type VoiceAction =
  | { kind: 'mood'; mood: PandaMood }
  | { kind: 'heard'; text: string } // what the person said, written out
  | { kind: 'heardPiece'; text: string } // what the person is saying, a piece at a time
  | { kind: 'said'; text: string } // what the assistant said, written out
  | { kind: 'tool'; callId: string; name: string; input: unknown }
  | { kind: 'turnDone' } // the model's turn is over: answer its tool calls, if any
  | { kind: 'error'; message: string }

/** What one event from the model means for the panel, or null when it doesn't matter. */
export function readVoiceEvent(raw: unknown): VoiceAction | null {
  const ev = raw as Record<string, unknown> | null
  if (!ev || typeof ev.type !== 'string') return null
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  switch (ev.type) {
    case 'input_audio_buffer.speech_started': return { kind: 'mood', mood: 'listening' }
    case 'input_audio_buffer.speech_stopped': return { kind: 'mood', mood: 'thinking' }
    case 'output_audio_buffer.started': return { kind: 'mood', mood: 'speaking' }
    case 'output_audio_buffer.stopped':
    case 'output_audio_buffer.cleared': return { kind: 'mood', mood: 'listening' }
    case 'conversation.item.input_audio_transcription.delta':
      return typeof ev.delta === 'string' && ev.delta ? { kind: 'heardPiece', text: ev.delta } : null
    case 'conversation.item.input_audio_transcription.completed': {
      const t = text(ev.transcript)
      return t ? { kind: 'heard', text: t } : null
    }
    case 'response.output_audio_transcript.done': {
      const t = text(ev.transcript)
      return t ? { kind: 'said', text: t } : null
    }
    case 'response.function_call_arguments.done': {
      if (typeof ev.call_id !== 'string' || typeof ev.name !== 'string') return null
      let input: unknown = {}
      try { input = JSON.parse(typeof ev.arguments === 'string' && ev.arguments ? ev.arguments : '{}') } catch { input = {} }
      return { kind: 'tool', callId: ev.call_id, name: ev.name, input }
    }
    case 'response.done': return { kind: 'turnDone' }
    case 'error': {
      const e = ev.error as Record<string, unknown> | undefined
      return { kind: 'error', message: text(e?.message) || 'error' }
    }
    default: return null
  }
}

/** Music or a TV video that started, a game it opened or a timer: the assistant said what it's doing as it
 *  asked, so it stays quiet after. Anything else, or a failure, gets an answer. */
export function quietAfter(tool: string, output: string): boolean {
  if (tool === 'open_game') return /^Opened \S+ for /.test(output) // the game is on the screen; who plays was known
  if (tool === 'timer') return /^(Started a timer|Stopped |Turned off the alarm)/.test(output) // the timer shows on the screen
  return ['spotify', 'sonos', 'tv'].includes(tool) && /^(Playing|The fireplace is on|Stopped)\b/.test(output)
}

/** GPT-Live writes the person's words down a little behind what they say, so its own first words can
 *  come while theirs are still arriving ("…transkriber" then "ar saker"). The person's turn stays open
 *  until none of their words has come for this long, so a sentence isn't cut into pieces on the screen. */
export const HEARD_SETTLE_MS = 1000
export const stillHearing = (lastHeardAt: number, now: number) => now - lastHeardAt < HEARD_SETTLE_MS

/** GPT-Live's events (engine 'live'): transcripts come in pieces, and the tasks it hands off come
 *  back as a Responses model's function calls, wrapped in response.event. */
export function readLiveEvent(raw: unknown): VoiceAction | { kind: 'saidPiece'; text: string } | null {
  const ev = raw as Record<string, unknown> | null
  if (!ev || typeof ev.type !== 'string') return null
  switch (ev.type) {
    case 'session.input_transcript.delta': return typeof ev.delta === 'string' && ev.delta ? { kind: 'heardPiece', text: ev.delta } : null
    case 'session.output_transcript.delta': return typeof ev.delta === 'string' && ev.delta ? { kind: 'saidPiece', text: ev.delta } : null
    case 'session.delegation.created': return { kind: 'mood', mood: 'thinking' }
    case 'response.event': {
      const inner = ev.event as Record<string, unknown> | undefined
      if (!inner || typeof inner.type !== 'string') return null
      if (inner.type === 'response.output_item.done') {
        const item = inner.item as Record<string, unknown> | undefined
        if (item?.type !== 'function_call' || typeof item.call_id !== 'string' || typeof item.name !== 'string') return null
        let input: unknown = {}
        try { input = JSON.parse(typeof item.arguments === 'string' && item.arguments ? item.arguments : '{}') } catch { input = {} }
        return { kind: 'tool', callId: item.call_id, name: item.name, input }
      }
      if (inner.type === 'response.completed' || inner.type === 'response.done' || inner.type === 'response.incomplete') return { kind: 'turnDone' }
      return null
    }
    case 'error': {
      const e = ev.error as Record<string, unknown> | undefined
      return { kind: 'error', message: typeof e?.message === 'string' ? e.message : 'error' }
    }
    default: return null
  }
}

export type TalkHandlers = {
  mood: (mood: PandaMood) => void
  /** What the person said, once it's whole (an answer is coming). */
  heard: (text: string) => void
  /** What the person is saying so far, while they talk, so the screen always shows what it hears. */
  hearing?: (text: string) => void
  said: (text: string) => void
  /** Runs a tool on the server and says how it went, for the model. */
  tool: (name: string, input: unknown) => Promise<string>
  /** GPT-Live said it's doing something but handed nothing over: the screen has it done instead.
   *  `quiet`: music or the TV started, so nothing more needs saying; `done`: the tools that ran. */
  task?: (request: string) => Promise<{ output: string; quiet: boolean; done: string[] }>
  /** The call ended: 'quiet' (nobody talked for a while), 'silent' (the assistant never said a word),
   *  'time' (the call's minutes are up), 'error'. `detail` for 'silent': OpenAI's last error, if any;
   *  `asked`: what was asked, so a silent call can be tried again once with the same words. */
  ended: (why: 'quiet' | 'silent' | 'time' | 'error', detail?: string, asked?: string) => void
  /** A call dialed as the wake word was heard, before they had finished: resolves once they have, with
   *  what they asked (or nothing). Until then the call hears nothing and isn't live. */
  ready?: Promise<string | undefined>
  /** The call is there and hears the room from now on: the moment to say "I'm listening". */
  live?: () => void
  /** What they said while the call connected (wakeTail.ts), asked for once it hears the room itself. */
  before?: () => Promise<string | undefined>
  /** The browser wouldn't play the voice (it wants a tap first). */
  blocked?: () => void
  /** However it ended: how many seconds the call was connected, for the day's talking minutes. */
  lasted?: (seconds: number) => void
  /** The call's microphone, once it's open (to tell whose voice it is). `playing`: whether the
   *  assistant's voice is playing right now (what's heard then isn't the person). */
  mic?: (stream: MediaStream, playing: () => boolean) => void
  /** What the screen already had done as the call started ("släck överallt": the lights, music or
   *  TV, while it connects), or null when nothing was. A hand-over of the same isn't done twice. */
  early?: Promise<{ output: string; quiet: boolean; done: string[] } | null> | null
}

/** What was done a moment ago (by the screen) for a hand-over of `tool` now, or null: then it runs. */
export function doneAlready(recent: { at: number; tools: string[]; output: string } | null, tool: string, now: number): string | null {
  return recent && now - recent.at < DONE_RECENTLY_MS && recent.tools.includes(tool) ? recent.output : null
}

/** Quiet context for the call (who is talking), as the event that carries it. For GPT-Live it is
 *  session.thinking.append (silent context): session.instructions.append can interrupt speech in
 *  progress (OpenAI's server-side controls guide), and who is talking is found out just as the
 *  answer starts, so it cut the answer off. */
export const contextEvent = (engine: 'realtime' | 'live', text: string) => engine === 'live'
  ? { type: 'session.thinking.append', delegation_id: null, content: text }
  : { type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text }] } }

/** `tell`: quiet context for the assistant mid-call (who is talking), not something to answer. */
export type TalkCall = { hangUp: () => void; tell: (text: string) => void }

// Nobody talking and nothing said for this long (counted from when its voice stops): the call ends
// and the panel closes. Children take a while to answer, so after a question it waits longer.
const QUIET_MS = 6_000
const QUIET_AFTER_QUESTION_MS = 12_000
// Before its first word: the voice can take a few seconds to start, so the call waits longer, and a
// call that ends without a word from it is tried again once, or says so instead of closing in silence.
const FIRST_WORDS_MS = 9_000
// When the question was already asked (said with the wake word), its first word is due sooner: a
// call still silent by then won't answer, and is better dialed again than waited on.
const FIRST_WORDS_ASKED_MS = 6_000
/** How long a call waits for the assistant's first word: less when the question was already asked. */
export const firstWordsMs = (first?: string) => first?.trim() ? FIRST_WORDS_ASKED_MS : FIRST_WORDS_MS
/** GPT-Live given the question as text: it hears nothing from the room until it answers. Kitchen
 *  sounds replayed into the call made it wait for "the person" to finish, and it said nothing at all
 *  (the call was dialed again 9 to 28 seconds later). Woken with only a hello, it must hear what
 *  comes; the realtime voice is asked to answer instead (response.create). */
export const muteAtStart = (engine: 'realtime' | 'live', first?: string) => engine === 'live' && !!first?.trim()
/** Muted at the start: it listens again after this long even if it hasn't answered yet. */
export const UNMUTE_AFTER_MS = 4_000
/** It started answering (words, or a task handed over): the room is heard again, so they can talk back. */
export function unmuteOn(raw: unknown): boolean {
  const type = (raw as { type?: unknown } | null)?.type
  return type === 'session.output_transcript.delta' || type === 'session.delegation.created'
}
// Still no word from it this long after the call connected (or the person stopped talking): nudged once.
const NUDGE_MS = 4_000
// The connection dropped and didn't come back within this long: the call ends rather than hang.
const DROPPED_MS = 3_000
// A task handed over ("thinking") isn't silence, but one that never comes back mustn't hold the call open.
const LONGEST_TASK_MS = 30_000
// After it says it's doing something, how long a hand-over may take before the screen does it itself.
const HAND_OVER_MS = 1_500
// After the screen did a task, the same tool from a late hand-over isn't run again for this long.
const DONE_RECENTLY_MS = 30_000
/** Not a word and nothing done yet: the realtime voice is asked once to answer. Never once it has done
 *  something: music started without a word (as asked) is an answer, and a nudge then has it ramble
 *  about who it is; nor before they've said anything (`asked`): it's quiet because it's listening.
 *  GPT-Live has no nudge; a silent call there is tried again from the start. */
export const nudges = (c: { engine: 'realtime' | 'live'; asked: boolean; spoke: boolean; acted: boolean; nudged: boolean }) =>
  c.engine === 'realtime' && c.asked && !c.spoke && !c.acted && !c.nudged
/** A call that ends without a word and without doing anything: tried again once, or it says so. One that
 *  did something (started the music) just ends, so it isn't done twice, and so does one where nobody
 *  said anything after the tone (`asked`): there was nothing to answer. */
export const wentSilent = (c: { asked: boolean; spoke: boolean; acted: boolean }) => c.asked && !c.spoke && !c.acted

/** How long the call waits in silence after the assistant said `last`. */
export const quietFor = (last: string) => /\?["”»)]?\s*$/.test(last) ? QUIET_AFTER_QUESTION_MS : QUIET_MS
const VOICE_LEVEL = 0.01 // the assistant's voice is playing above this level (0 to 1)
// Its voice counts as still playing this long after it was last heard (the level is read 4 times a second).
const PLAYING_HOLD_MS = 400

/** Whether this browser can hold a talking-mode call. */
export const canTalk = () =>
  typeof window !== 'undefined' && typeof RTCPeerConnection !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

// Echo cancelled (it mustn't hear itself), but no noise suppression or gain control: the browser's
// noise filter takes the edge off a child's soft, high voice, and its gain control turns the computer's
// own microphone level down after loud talk or music (on Windows it moves the system slider), which
// then stays too low for the wake word and for children. The voice model copes with a kitchen.
export const MIC = { audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } }
let warm: { mic: Promise<MediaStream>; drop: ReturnType<typeof setTimeout> } | null = null

/** Gets the microphone ready for a call that's about to start (the wake word was heard), so the call
 *  connects sooner. Let go again if no call takes it within a few seconds. */
export function warmTalk(): void {
  if (warm || !canTalk()) return
  const mic = navigator.mediaDevices.getUserMedia(MIC)
  mic.catch(() => {})
  warm = { mic, drop: setTimeout(() => { const w = warm; warm = null; void w?.mic.then(m => m.getTracks().forEach(t => t.stop()), () => {}) }, 8000) }
}

/** The microphone warmTalk() is getting ready, if any. */
export const warmMic = (): Promise<MediaStream> | null => warm?.mic ?? null

/** Starts a call. `connect` hands the offer to the server; `first` is something already said
 *  (after the wake word), else the assistant waits in silence for them to talk, unless it `opens` the
 *  talk itself (a surprise's question). Throws when the microphone or the connection fails. */
export async function startTalk(h: TalkHandlers, connect: (sdp: string) => Promise<{ sdp: string; maxSeconds: number; engine?: 'realtime' | 'live' }>, first?: string, opens = false): Promise<TalkCall> {
  const ready = warm
  warm = null
  if (ready) clearTimeout(ready.drop)
  const mic = await (ready?.mic.catch(() => navigator.mediaDevices.getUserMedia(MIC)) ?? navigator.mediaDevices.getUserMedia(MIC))
  const pc = new RTCPeerConnection()
  // In the page (hidden), and started by hand: some browsers won't play a detached element's stream.
  const speaker = document.createElement('audio')
  speaker.autoplay = true
  speaker.hidden = true
  document.body.appendChild(speaker)
  pc.ontrack = e => {
    speaker.srcObject = e.streams[0]
    speaker.play().catch(err => { console.warn('talking mode: could not play the voice', err); h.blocked?.() })
  }
  // The microphone goes to the call as it is, live, as OpenAI's WebRTC guide does. It used to go
  // through a delay that replayed what was said while the call connected, 2 to 6 s late: calls woken
  // with only a hello then took 3.6 to 11.5 s to answer (or never did), against about 2 s for calls
  // whose question came as text and heard the room live (the wall's own timings, 18 and 19 Dec).
  // The screen says when it really listens instead (h.live).
  // Dialed ahead (h.ready), it's sent silence until they've finished asking: a copy of the microphone
  // is held back, as the screen still listens to the microphone itself to tell whose voice it is.
  const held: MediaStreamTrack[] = []
  for (const track of mic.getAudioTracks()) {
    if (!h.ready) { pc.addTrack(track, mic); continue }
    const copy = track.clone()
    copy.enabled = false
    held.push(copy)
    pc.addTrack(copy, mic)
  }
  let playingAt = -Infinity // the assistant's voice was last heard playing then
  h.mic?.(mic, () => performance.now() - playingAt < PLAYING_HOLD_MS)
  const dc = pc.createDataChannel('oai-events')
  let over = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let quiet: ReturnType<typeof setTimeout> | undefined
  const pending: Promise<boolean>[] = []
  let engine: 'realtime' | 'live' = 'realtime'
  let connectedAt = 0
  // Speech is written out in pieces: what the person says shows as it comes (h.hearing). With GPT-Live
  // each side's words gather until the other side talks; the realtime model says when a turn is whole.
  let heardText = ''
  let saidText = ''
  let heardAt = 0 // the person's last words came then
  let settle: ReturnType<typeof setTimeout> | undefined // closes the person's turn once their words stop
  let calm: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    if (heardText.trim()) h.heard(heardText.trim())
    if (saidText.trim()) h.said(saidText.trim())
    heardText = ''
    saidText = ''
  }
  const send = (ev: unknown) => { if (dc.readyState === 'open') dc.send(JSON.stringify(ev)) }
  let spoke = false // the assistant has said something in this call
  let asked = first?.trim() ?? '' // what was asked last (see onLive)
  let led = '' // said before the call heard the room: the start of what's asked, until it answers
  let due = opens || !!first?.trim() // it has something to say or answer: silence then is a call gone wrong
  let acted = false // it has done something in this call (a tool, a task handed over, the screen's rescue)
  let lastError = '' // OpenAI's last error on the call, for a call that ends without a word
  const end = (why?: 'quiet' | 'time' | 'error') => {
    if (over) return
    over = true
    clearTimeout(timer)
    clearTimeout(quiet)
    clearTimeout(holding)
    clearTimeout(handOver)
    clearInterval(voiceWatch)
    clearTimeout(calm)
    clearTimeout(settle)
    clearTimeout(nudge)
    clearTimeout(dropped)
    clearTimeout(unmuteLater)
    if (engine === 'live') { flush(); send({ type: 'session.close' }) }
    if (connectedAt) h.lasted?.(Math.round((Date.now() - connectedAt) / 1000))
    try { dc.close() } catch { /* closed */ }
    try { pc.close() } catch { /* closed */ }
    for (const t of [...mic.getTracks(), ...held]) t.stop()
    speaker.srcObject = null
    speaker.remove()
    if (why === 'quiet' && wentSilent({ asked: due, spoke, acted })) h.ended('silent', lastError || undefined, (asked || heardText).trim() || undefined)
    else if (why) h.ended(why)
  }
  // The quiet count starts again whenever someone talks. `waiting`: a task is underway, so no count.
  let waiting = false
  let holding: ReturnType<typeof setTimeout> | undefined
  let lastSaid = '' // what it said last, if nobody has talked since: after a question, it waits longer
  let nudge: ReturnType<typeof setTimeout> | undefined
  let nudged = false
  let dropped: ReturnType<typeof setTimeout> | undefined
  const stillThere = () => {
    waiting = false; clearTimeout(holding); clearTimeout(quiet); clearTimeout(nudge)
    quiet = setTimeout(() => end('quiet'), spoke || acted ? quietFor(lastSaid) : firstWordsMs(first ?? led))
    if (nudges({ engine, asked: due, spoke, acted, nudged })) nudge = setTimeout(() => { if (!over && !waiting && nudges({ engine, asked: due, spoke, acted, nudged })) { nudged = true; send({ type: 'response.create' }) } }, NUDGE_MS)
  }
  const hold = () => { waiting = true; clearTimeout(quiet); clearTimeout(holding); holding = setTimeout(() => { if (!over) stillThere() }, LONGEST_TASK_MS) }
  // Its words arrive before its voice has said them, so the quiet count only starts once the voice
  // itself has gone quiet: a child gets the whole pause to answer, not what's left of it.
  // The same check says when its voice plays, so whose voice it is is told from the person's talk alone.
  const voiceWatch = setInterval(() => {
    if (over) return
    void pc.getStats().then(stats => stats.forEach((r: { type?: string; kind?: string; audioLevel?: number }) => {
      if (over || r.type !== 'inbound-rtp' || r.kind !== 'audio' || (r.audioLevel ?? 0) <= VOICE_LEVEL) return
      playingAt = performance.now()
      if (!waiting) { spoke = true; stillThere() }
    }), () => {})
  }, 250)

  // GPT-Live with the question as text: the room is muted until it answers (muteAtStart).
  let muted = false
  let unmuteLater: ReturnType<typeof setTimeout> | undefined
  const unmute = () => {
    clearTimeout(unmuteLater)
    if (!muted) return
    muted = false
    send({ type: 'session.input_audio.unmute' })
  }
  const muteFor = () => { clearTimeout(unmuteLater); unmuteLater = setTimeout(unmute, UNMUTE_AFTER_MS) }
  // Said before the call heard the room: it's told now, and answers it like anything it hears.
  const tellBefore = (text: string) => {
    due = true
    led = text + ' '
    asked = (led + heardText).trim()
    if (engine === 'live') send({ type: 'session.instructions.append', delegation_id: null, content: saidBeforeNote(text, lang()) })
    else {
      send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } })
      send({ type: 'response.create' })
    }
    if (!waiting) stillThere()
  }
  const begin = (question?: string) => {
    for (const t of held) t.enabled = true
    h.live?.() // from here the call hears the room
    // The question comes with what the browser wrote down last (h.before): its first guesses, which said
    // they had finished, are often wrong, and a question told twice is answered twice.
    const last = h.before ? h.before().catch(() => undefined) : Promise.resolve(undefined)
    void last.then(text => {
      const said = text || question
      if (!said || over) return
      if (muted) muteFor()
      tellBefore(said)
    })
    if (engine === 'live') {
      // GPT-Live got the first words, or the note to wait for them, with the session.
      if (muteAtStart(engine, first ?? question)) { muted = true; send({ type: 'session.input_audio.mute' }); muteFor() }
      stillThere()
      return
    }
    if (first?.trim()) send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: first.trim() }] } })
    // Model-facing: woken without a question, it says nothing until they do. A surprise's question is
    // in its instructions.
    else if (!opens) send({ type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text: LISTEN_NOTE }] } })
    if (due) send({ type: 'response.create' })
    stillThere()
  }
  dc.onopen = () => {
    if (h.ready) void h.ready.then(question => { if (!over) begin(question?.trim() || undefined) })
    else begin()
  }
  dc.onmessage = e => {
    let raw: unknown
    try { raw = JSON.parse(String(e.data)) } catch { return }
    if (engine === 'live') { if (muted && unmuteOn(raw)) unmute(); onLive(raw); return }
    const a = readVoiceEvent(raw)
    if (!a || over) return
    if (a.kind === 'mood') { if (a.mood === 'thinking') hold(); else stillThere(); h.mood(a.mood) }
    else if (a.kind === 'heardPiece') { lastSaid = ''; due = true; heardText += a.text; h.hearing?.(heardText.trim()) }
    else if (a.kind === 'heard') { lastSaid = ''; due = true; heardText = ''; h.heard(a.text) }
    else if (a.kind === 'said') { spoke = true; lastSaid = a.text; h.said(a.text) }
    else if (a.kind === 'tool') {
      acted = true
      clearTimeout(nudge)
      h.mood('thinking')
      hold() // a task underway isn't silence
      pending.push(runTool(a.name, a.input)
        .then(r => { stillThere(); send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: a.callId, output: r.output } }); return r.quiet }))
    } else if (a.kind === 'turnDone' && pending.length) {
      const all = pending.splice(0)
      // Music or the TV that started: it already said what it's putting on, so it doesn't talk over it.
      void Promise.all(all).then(quiet => { if (!over && !quiet.every(Boolean)) send({ type: 'response.create' }) })
    } else if (a.kind === 'error') { lastError = a.message; console.warn('talking mode:', a.message) }
  }
  // GPT-Live: what was asked last (the words with the wake word, then each thing heard), and whether a
  // task was handed over since. It sometimes says "jag tänder brasan" and hands nothing over; then the
  // screen has the task done (h.task) and tells it how it went.
  let handedOver = false
  let rescued = false
  let handOver: ReturnType<typeof setTimeout> | undefined
  let doneRecently: { at: number; tools: string[]; output: string } | null = null
  const rescue = () => {
    if (over || handedOver || rescued || !asked || !h.task) return
    rescued = true
    acted = true
    hold()
    h.mood('thinking')
    void h.task(asked).then(r => {
      if (over) return
      doneRecently = { at: Date.now(), tools: r.done, output: r.output }
      stillThere()
      h.mood('listening')
      if (r.quiet) send({ type: 'session.thinking.append', delegation_id: null, content: TASK_DONE_QUIET(r.output) })
      else send({ type: 'session.instructions.append', delegation_id: null, content: taskDoneNote(r.output) })
    }, () => { if (!over) { stillThere(); h.mood('listening') } })
  }
  // A model-facing note mid-call, once the events channel is open.
  const note = (text: string, quiet = false) => {
    const go = () => {
      if (over) return
      if (engine !== 'live') send({ type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text }] } })
      else send({ type: quiet ? 'session.thinking.append' : 'session.instructions.append', delegation_id: null, content: text })
    }
    if (dc.readyState === 'open') go()
    else dc.addEventListener('open', go, { once: true })
  }
  // What the screen had done as the call started: told to the voice, and kept so a hand-over of the
  // same tool is answered with it rather than done twice.
  let early: Promise<void> | null = h.early ? h.early.then(r => {
    early = null
    if (!r || over || !r.done.length) return
    doneRecently = { at: Date.now(), tools: r.done, output: r.output }
    rescued = true
    acted = true
    note(earlyDoneNote(r.output, r.quiet), r.quiet)
  }, () => { early = null }) : null
  // A tool the model asked for: after what the screen is already doing, and only if it isn't done yet.
  const runTool = (name: string, input: unknown): Promise<{ output: string; quiet: boolean }> =>
    (early ?? Promise.resolve()).then(() => {
      const already = doneAlready(doneRecently, name, Date.now())
      if (already !== null && doneRecently) {
        doneRecently = { ...doneRecently, tools: doneRecently.tools.filter(x => x !== name) } // once: a later ask runs
        return { output: TASK_ALREADY_DONE(already), quiet: true }
      }
      return h.tool(name, input).catch(() => 'Error: that did not work.').then(output => ({ output, quiet: quietAfter(name, output) }))
    })
  const onLive = (raw: unknown) => {
    const a = readLiveEvent(raw)
    if (!a || over) return
    if (a.kind === 'heardPiece') {
      lastSaid = ''
      due = true
      stillThere()
      // Talking after it answered: its answer is done. While their own turn is still open, its words
      // wait, and theirs go on in the same bubble.
      if (saidText && !heardText) { h.said(saidText.trim()); saidText = '' }
      heardAt = Date.now()
      if (!heardText) { handedOver = false; rescued = false; clearTimeout(handOver); if (!early) doneRecently = null } // something new is asked
      heardText += a.text
      asked = (led + heardText).trim()
      h.hearing?.(heardText.trim())
      h.mood('listening')
    } else if (a.kind === 'saidPiece') {
      spoke = true
      led = ''
      stillThere()
      // The person's turn ends here, unless their last words are still coming in.
      const closeHeard = () => { if (heardText) { h.heard(heardText.trim()); heardText = '' } }
      clearTimeout(settle)
      if (heardText && stillHearing(heardAt, Date.now())) settle = setTimeout(() => { if (!over && !stillHearing(heardAt, Date.now())) closeHeard() }, HEARD_SETTLE_MS)
      else closeHeard()
      saidText += a.text
      lastSaid = saidText
      h.mood('speaking')
      // No event says the voice stopped: a moment without new words means it's listening again.
      clearTimeout(calm)
      calm = setTimeout(() => {
        if (over) return
        const said = saidText
        flush()
        h.mood('listening')
        // It said it's doing something, or they asked for something to be done and it didn't ask back:
        // a hand-over should be on its way. If none comes, the screen does it.
        const askedBack = /\?\s*["”»)]?\s*$/.test(said.trim())
        if (!handedOver && !rescued && (claimsAction(said) || (!askedBack && asksAction(asked)))) { clearTimeout(handOver); handOver = setTimeout(rescue, HAND_OVER_MS) }
      }, 1500)
    } else if (a.kind === 'mood') {
      // Thinking (a task handed to the helper model) isn't silence: the call waits for it.
      if (a.mood === 'thinking') { handedOver = true; acted = true; clearTimeout(handOver); hold() } else stillThere()
      h.mood(a.mood)
    }
    else if (a.kind === 'tool') {
      handedOver = true
      acted = true
      clearTimeout(handOver)
      h.mood('thinking')
      hold() // a task underway isn't silence
      // A late hand-over of what the screen just did (or did as the call started): not done twice.
      pending.push(runTool(a.name, a.input)
        .then(r => { stillThere(); send({ type: 'response.item.create', item: { type: 'function_call_output', call_id: a.callId, output: r.output } }); return r.quiet }))
    } else if (a.kind === 'turnDone' && pending.length) {
      const all = pending.splice(0)
      // Music or the TV that started: it already said what it's putting on, so it doesn't talk over it.
      // GPT-Live's helper model waits for the go-ahead to finish its task, or the call stops listening;
      // its instructions keep it quiet after music starts.
      void Promise.all(all).then(() => { if (!over) send({ type: 'response.create' }) })
    } else if (a.kind === 'error') { lastError = a.message; console.warn('talking mode (live):', a.message) }
  }
  pc.onconnectionstatechange = () => {
    clearTimeout(dropped)
    if (pc.connectionState === 'failed') end('error')
    if (pc.connectionState === 'disconnected') dropped = setTimeout(() => { if (pc.connectionState === 'disconnected') end('error') }, DROPPED_MS)
  }
  // The events channel closing mid-call means OpenAI hung up: say so rather than sit there.
  dc.onclose = () => { if (connectedAt) end('error') }

  try {
    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    const answer = await connect(offer.sdp ?? '')
    engine = answer.engine ?? 'realtime'
    connectedAt = Date.now()
    await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
    timer = setTimeout(() => end('time'), answer.maxSeconds * 1000)
  } catch (err) {
    end()
    throw err
  }
  h.mood('listening')
  return {
    hangUp: () => end(),
    tell: text => send(contextEvent(engine, text)),
  }
}
