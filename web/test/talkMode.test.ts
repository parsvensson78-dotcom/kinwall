// Talking mode: what the model's events mean for the panel (src/talkMode.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readVoiceEvent } from '../src/talkMode.ts'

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
