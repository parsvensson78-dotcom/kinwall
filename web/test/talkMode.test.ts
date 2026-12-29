// Talking mode: what the model's events mean for the panel (src/talkMode.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HEARD_SETTLE_MS, UNMUTE_AFTER_MS, contextEvent, stillHearing, doneAlready, firstWordsMs, muteAtStart, nudges, quietAfter, quietFor, readVoiceEvent, readLiveEvent, unmuteOn, wentSilent } from '../src/talkMode.ts'
import { asksAction, claimsAction } from '../src/assistant.ts'
import { earlyDoneNote } from '../src/talkPrompts.ts'

test('readVoiceEvent: the panda follows the conversation', () => {
  assert.deepEqual(readVoiceEvent({ type: 'input_audio_buffer.speech_started' }), { kind: 'mood', mood: 'listening' })
  assert.deepEqual(readVoiceEvent({ type: 'input_audio_buffer.speech_stopped' }), { kind: 'mood', mood: 'thinking' })
  assert.deepEqual(readVoiceEvent({ type: 'output_audio_buffer.started' }), { kind: 'mood', mood: 'speaking' })
  assert.deepEqual(readVoiceEvent({ type: 'output_audio_buffer.stopped' }), { kind: 'mood', mood: 'listening' })
  assert.deepEqual(readVoiceEvent({ type: 'output_audio_buffer.cleared' }), { kind: 'mood', mood: 'listening' }, 'talked over')
})

test('readVoiceEvent: what was said, both ways, is written out', () => {
  assert.deepEqual(readVoiceEvent({ type: 'conversation.item.input_audio_transcription.completed', transcript: ' Vad blir det för mat? ' }), { kind: 'heard', text: 'Vad blir det för mat?' })
  assert.deepEqual(readVoiceEvent({ type: 'response.output_audio_transcript.done', transcript: 'Tacos!' }), { kind: 'said', text: 'Tacos!' })
  assert.equal(readVoiceEvent({ type: 'conversation.item.input_audio_transcription.completed', transcript: '  ' }), null)
  // While the person talks, the words so far show on the screen, not only once the answer comes.
  assert.deepEqual(readVoiceEvent({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'i1', delta: 'Vad blir ' }), { kind: 'heardPiece', text: 'Vad blir ' })
  assert.equal(readVoiceEvent({ type: 'conversation.item.input_audio_transcription.delta', delta: '' }), null)
})

test('readVoiceEvent: tool calls, with arguments that may be broken', () => {
  assert.deepEqual(readVoiceEvent({ type: 'response.function_call_arguments.done', call_id: 'call_1', name: 'complete_chore', arguments: '{"chore_id":"c1","member_id":"m1"}' }),
    { kind: 'tool', callId: 'call_1', name: 'complete_chore', input: { chore_id: 'c1', member_id: 'm1' } })
  assert.deepEqual(readVoiceEvent({ type: 'response.function_call_arguments.done', call_id: 'call_2', name: 'lights', arguments: '{"action":' }),
    { kind: 'tool', callId: 'call_2', name: 'lights', input: {} })
  assert.equal(readVoiceEvent({ type: 'response.function_call_arguments.done', name: 'lights' }), null, 'no call id')
  assert.deepEqual(readVoiceEvent({ type: 'response.done' }), { kind: 'turnDone' })
})

test('readVoiceEvent: errors and everything else', () => {
  assert.deepEqual(readVoiceEvent({ type: 'error', error: { message: 'bad' } }), { kind: 'error', message: 'bad' })
  assert.equal(readVoiceEvent({ type: 'response.output_audio.delta' }), null)
  assert.equal(readVoiceEvent(null), null)
  assert.equal(readVoiceEvent('x'), null)
})

test('readLiveEvent: GPT-Live transcripts come in pieces, and handed-off tasks as function calls', () => {
  assert.deepEqual(readLiveEvent({ type: 'session.input_transcript.delta', delta: 'spela ' }), { kind: 'heardPiece', text: 'spela ' })
  assert.deepEqual(readLiveEvent({ type: 'session.output_transcript.delta', delta: 'Hej!' }), { kind: 'saidPiece', text: 'Hej!' })
  assert.deepEqual(readLiveEvent({ type: 'response.event', delegation_id: 'd1', event: { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'c1', name: 'spotify', arguments: '{"action":"play","query":"The Beatles"}' } } }),
    { kind: 'tool', callId: 'c1', name: 'spotify', input: { action: 'play', query: 'The Beatles' } })
  assert.deepEqual(readLiveEvent({ type: 'response.event', event: { type: 'response.completed', response: { output: [] } } }), { kind: 'turnDone' })
  assert.equal(readLiveEvent({ type: 'response.event', event: { type: 'response.output_item.done', item: { type: 'message' } } }), null)
  assert.deepEqual(readLiveEvent({ type: 'session.delegation.created', delegation: { id: 'd1' } }), { kind: 'mood', mood: 'thinking' })
})

test('quietAfter: music or the TV that started needs no more words; failures and other tools do', () => {
  assert.equal(quietAfter('spotify', 'Playing playlist "This Is The Beatles" in Kök.'), true)
  assert.equal(quietAfter('tv', 'The fireplace is on, on Vardagsrum.'), true)
  assert.equal(quietAfter('spotify', "Error: Spotify can't reach that speaker."), false)
  assert.equal(quietAfter('sonos', 'Favorites: Barnlåtar, Jazz.'), false)
  assert.equal(quietAfter('complete_chore', 'Playing'), false)
})

test('quietFor: after a question it waits longer for an answer, a child takes a while', () => {
  assert.equal(quietFor('Vad vill du höra?'), 12_000)
  assert.equal(quietFor('Vill du det?” '), 12_000)
  assert.equal(quietFor('God morgon, Maya!'), 6_000)
  assert.equal(quietFor(''), 6_000)
})

test('claimsAction: it said it is doing something, so a hand-over should follow', () => {
  for (const said of [
    'Okej, jag tänder brasan i vardagsrummet.',
    'Då sätter jag på lite musik i köket.',
    'Jag drar igång The Beatles i köket!',
    'Nu släcker jag lamporna.',
    'Jag ska tända brasan åt dig.',
    'Jag har bockat av bäddningen, bra jobbat!',
    'Det är fixat.',
    'Jag öppnar schacket åt dig, Leo!',
    'Nu ska jag öppna vändtia.',
    "I'll open chess for you.",
    "Sure, I'll put on some music.",
    'Turning off the lights.',
    // Said in other ways (Fable's review, 12 Dec 2026): these went by without a hand-over.
    'Brasan är tänd nu.',
    'Nu spelas Pippi i köket.',
    'Absolut, jag ordnar det.',
    'Okej, öppnar jag den nu.',
    'Musiken är igång!',
  ]) assert.equal(claimsAction(said), true, said)
  for (const said of [
    'Ska jag tända brasan?',
    'Vill du att jag sätter på musik?',
    'God morgon, Maya!',
    'Det blir tacos till middag.',
    'Haha, vilken rolig fråga.',
    '',
  ]) assert.equal(claimsAction(said), false, said)
})

test('asksAction: they asked for something to be done, so the screen steps in if nothing is handed over', () => {
  for (const asked of [
    'Tänd brasan',
    'Hej Konrad, kan du tända brasan på tv:n',
    'spela Pippi i köket',
    'sätt på lite musik',
    'Släck lamporna i vardagsrummet',
    'lägg till mjölk på inköpslistan',
    'jag har bäddat sängen, bocka av det',
    'höj volymen lite',
    'stäng av musiken',
    'öppna schack',
    'starta en timer på tio minuter',
    'pausa musiken',
    'släck överallt',
    'kom ihåg att grannarna heter Kim och Robin',
    'glöm det där om grannarna',
    'nästa låt',
    'turn off the lights',
    'play some music',
  ]) assert.equal(asksAction(asked), true, asked)
  for (const asked of [
    'vad blir det för mat idag',
    'hur många poäng har jag',
    'god morgon Konrad',
    'berätta ett skämt',
    'vad spelade du för låt nyss',
    'kommer du ihåg vad grannarna heter',
    'vad händer nästa vecka',
    '',
  ]) assert.equal(asksAction(asked), false, asked)
})

test('a call that did something (music started) is never nudged into talking or started again', () => {
  // Nothing at all yet: the realtime voice is nudged once.
  assert.equal(nudges({ engine: 'realtime', asked: true, spoke: false, acted: false, nudged: false }), true)
  // It started the music without a word (as asked): no nudge, or it rambles about who it is.
  assert.equal(nudges({ engine: 'realtime', asked: true, spoke: false, acted: true, nudged: false }), false)
  assert.equal(nudges({ engine: 'realtime', asked: true, spoke: true, acted: false, nudged: false }), false)
  assert.equal(nudges({ engine: 'realtime', asked: true, spoke: false, acted: false, nudged: true }), false)
  assert.equal(nudges({ engine: 'live', asked: true, spoke: false, acted: false, nudged: false }), false)
  // Gone quiet after doing something: an ordinary end, not a silent call to start again (and do it twice).
  assert.equal(wentSilent({ asked: true, spoke: false, acted: true }), false)
  assert.equal(wentSilent({ asked: true, spoke: true, acted: false }), false)
  assert.equal(wentSilent({ asked: true, spoke: false, acted: false }), true)
  // Only woken, and nobody said anything after the tone: it's quiet because it's listening.
  assert.equal(nudges({ engine: 'realtime', asked: false, spoke: false, acted: false, nudged: false }), false)
  assert.equal(wentSilent({ asked: false, spoke: false, acted: false }), false)
})

test('a GPT-Live call that already has the question hears no room noise until it answers, and waits less for its first word', () => {
  // The question went as text: kitchen sounds replayed into the call made it wait for "the person" to finish.
  assert.equal(muteAtStart('live', 'spela Beatles i köket'), true)
  assert.equal(muteAtStart('live', '  '), false) // woken with only a hello: it must hear what comes
  assert.equal(muteAtStart('live', undefined), false)
  assert.equal(muteAtStart('realtime', 'spela Beatles'), false) // the realtime voice is asked to answer instead
  // Its first word is due soon after a question; with nothing asked it waits for them to talk.
  assert.equal(firstWordsMs('vad blir det för mat'), 6_000)
  assert.equal(firstWordsMs(undefined), 9_000)
  // Listening again once it answers, hands the task over, or has had long enough.
  assert.equal(unmuteOn({ type: 'session.output_transcript.delta', delta: 'Absolut' }), true)
  assert.equal(unmuteOn({ type: 'session.delegation.created' }), true)
  assert.equal(unmuteOn({ type: 'session.input_transcript.delta', delta: 'hm' }), false)
  assert.ok(UNMUTE_AFTER_MS < firstWordsMs('x'))
})

test('doneAlready: a hand-over of what the screen did as the call started answers with it, for a while', () => {
  const recent = { at: 10_000, tools: ['lights'], output: 'The lights in the whole home are now off.' }
  assert.equal(doneAlready(recent, 'lights', 12_000), 'The lights in the whole home are now off.')
  assert.equal(doneAlready(recent, 'sonos', 12_000), null, 'another tool runs')
  assert.equal(doneAlready(recent, 'lights', 10_000 + 60_000), null, 'long after: a new ask, so it runs')
  assert.equal(doneAlready(null, 'lights', 12_000), null)
})

test('earlyDoneNote: the voice hears it is done already, so it hands nothing over again', () => {
  assert.match(earlyDoneNote('The lights in the whole home are now off.', false), /already did .*now off\. Do not hand it over\. Tell them in a few words/)
  assert.match(earlyDoneNote('Playing playlist "Barnlåtar" in Kök.', true), /at most one short sentence/)
})

test('contextEvent: who is talking reaches GPT-Live as silent context, never as an instruction', () => {
  // OpenAI: session.instructions.append "can interrupt speech in progress"; session.thinking.append is
  // for silent context. Who is talking is found out just as the answer starts, so it must not cut it off.
  assert.deepEqual(contextEvent('live', 'The person talking is probably Maya.'), { type: 'session.thinking.append', delegation_id: null, content: 'The person talking is probably Maya.' })
  // The older realtime voice takes a system message, which doesn't make it speak.
  assert.deepEqual(contextEvent('realtime', 'x'), { type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text: 'x' }] } })
})

test('stillHearing: the person\'s turn stays open while their words are still coming in', () => {
  assert.equal(stillHearing(10_000, 10_000 + HEARD_SETTLE_MS - 1), true, '"…transkriber" then its answer starts: "ar saker" still joins the same bubble')
  assert.equal(stillHearing(10_000, 10_000 + HEARD_SETTLE_MS), false)
  assert.equal(stillHearing(0, 10_000), false)
})
