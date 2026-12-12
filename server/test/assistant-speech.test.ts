// Reading a line aloud in the family's own GPT-Live voice (assistant-speech.ts): the audio of one
// line, cut after its last word, as a WAV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LineCollector, readAloudSession } from '../src/assistant-speech.ts';
import type { Env } from '../src/env.ts';

const pcm = (ms: number) => Buffer.alloc(Math.round((ms / 1000) * 24_000) * 2, 1).toString('base64');
const audio = (ms: number) => ({ type: 'session.output_audio.delta', delta: pcm(ms) });
const said = (delta: string, end_ms: number) => ({ type: 'session.output_transcript.delta', delta, end_ms });

test('a line is done once its last word has been said, and is cut there', () => {
  const line = new LineCollector('Säg: jag heter Maya.');
  assert.equal(line.event(audio(400), 0), false);
  assert.equal(line.event(said('Säg: jag', 600), 10), false);
  assert.equal(line.event(audio(400), 20), false);
  assert.equal(line.event(said(' heter Maya.', 1_200), 30), false, 'the words are written before the voice has said them');
  assert.equal(line.event(audio(400), 40), false);
  // It added something of its own after the line: that's cut off.
  assert.equal(line.event(said(' Hej då!', 1_900), 50), false);
  assert.equal(line.event(audio(800), 60), true, 'the audio is past the last word, plus a little');
  const wav = line.wav()!;
  assert.equal(new TextDecoder().decode(wav.subarray(0, 4)), 'RIFF');
  assert.equal(new TextDecoder().decode(wav.subarray(8, 12)), 'WAVE');
  const v = new DataView(wav.buffer);
  assert.equal(v.getUint32(24, true), 24_000);
  assert.equal(v.getUint32(40, true), Math.ceil(1.45 * 24_000) * 2, 'up to 250 ms past "Maya", not the goodbye');
  assert.equal(wav.length, 44 + v.getUint32(40, true));
  assert.equal(line.said.join(''), 'Säg: jag heter Maya. Hej då!');
});

test('without timings in the transcript, a moment of quiet after the voice ends it', () => {
  const line = new LineCollector('Bra jobbat!');
  assert.equal(line.done(0), false, 'nothing yet');
  line.event(audio(500), 1_000);
  line.event({ type: 'session.output_transcript.delta', delta: 'Bra jobbat!' }, 1_000);
  assert.equal(line.done(1_500), false);
  assert.equal(line.done(1_900), true);
  assert.equal(new DataView(line.wav()!.buffer).getUint32(40, true), 24_000, 'all of it (500 ms)');
  assert.equal(new LineCollector('Hej').wav(), null);
});

test('the session reads the line in the family voice and says nothing else', () => {
  const s = readAloudSession({} as Env, 'voice_fake', 'A warm voice.', 'Vad heter du?').session;
  assert.equal(s.model, 'gpt-live-1.1');
  assert.deepEqual(s.audio.output.voice, { id: 'voice_fake' });
  assert.deepEqual(s.audio.format, { type: 'audio/pcm', rate: 24_000 });
  assert.match(s.instructions, /A warm voice\./);
  assert.match(s.instructions, /word for word/);
  assert.match(s.instructions, /never answer it/);
  assert.match(s.input[0].content[0].text, /Vad heter du\?$/);
  assert.equal(s.input[0].role, 'developer');
});
