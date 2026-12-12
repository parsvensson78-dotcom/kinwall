// Reading a line aloud in the family's own GPT-Live voice (assistant-speech.ts): the audio of one
// line (the talking, without the silence GPT-Live sends while it listens), as a WAV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LineCollector, readAloudSession, speechTimeout } from '../src/assistant-speech.ts';
import type { Env } from '../src/env.ts';

const pcm = (ms: number, level: number) => {
  const b = Buffer.alloc(Math.round((ms / 1000) * 24_000) * 2);
  for (let i = 0; i < b.length; i += 2) b.writeInt16LE(level, i);
  return b.toString('base64');
};
// GPT-Live sends silence while it listens, and talking when it talks.
const quiet = (ms: number) => ({ type: 'session.output_audio.delta', delta: pcm(ms, 0) });
const talk = (ms: number) => ({ type: 'session.output_audio.delta', delta: pcm(ms, 3_000) });
const said = (delta: string) => ({ type: 'session.output_transcript.delta', delta });
const dataBytes = (wav: Uint8Array) => new DataView(wav.buffer).getUint32(40, true);
const bytes = (ms: number) => Math.round((ms / 1000) * 24_000) * 2;

test('the line is the talking part: the silence around it is left out', () => {
  const line = new LineCollector('Säg: jag heter Maya.');
  assert.equal(line.event(quiet(2_000), 0), false, 'silence before it talks is not the line');
  assert.equal(line.event(talk(400), 10), false);
  assert.equal(line.event(said('Säg: jag'), 20), false);
  assert.equal(line.event(quiet(300), 30), false, 'a pause between words');
  assert.equal(line.event(talk(800), 40), false);
  assert.equal(line.event(said(' heter Maya.'), 50), false, 'the words are written before the voice has said them');
  assert.equal(line.event(quiet(300), 60), false);
  assert.equal(line.event(quiet(300), 70), true, 'every word is in and it has been quiet for half a second');
  const wav = line.wav()!;
  assert.equal(new TextDecoder().decode(wav.subarray(0, 4)), 'RIFF');
  assert.equal(new TextDecoder().decode(wav.subarray(8, 12)), 'WAVE');
  assert.equal(new DataView(wav.buffer).getUint32(24, true), 24_000);
  assert.equal(dataBytes(wav), bytes(60) + bytes(400) + bytes(300) + bytes(800) + bytes(250), '60 ms before, the talking, 250 ms after');
  assert.equal(wav.length, 44 + dataBytes(wav));
  const v = new DataView(wav.buffer);
  assert.equal(v.getInt16(44, true), 0, 'starts in the quiet just before');
  assert.equal(v.getInt16(44 + bytes(60), true), 3_000, 'then the voice');
  assert.equal(line.said.join(''), 'Säg: jag heter Maya.');
});

test('a pause mid-line does not end it before every word is said', () => {
  const line = new LineCollector('Bra jobbat, Leo! Nu är det din tur.');
  line.event(talk(600), 0);
  line.event(said('Bra jobbat, Leo!'), 0);
  assert.equal(line.event(quiet(600), 10), false, 'half a second is a pause while words are missing');
  line.event(talk(700), 20);
  line.event(said(' Nu är det din tur.'), 20);
  assert.equal(line.event(quiet(500), 30), true);
});

test('without a transcript, a longer quiet ends it; with no audio at all, the clock does', () => {
  const line = new LineCollector('Bra jobbat!');
  assert.equal(line.done(0), false, 'nothing yet');
  line.event(talk(500), 1_000);
  assert.equal(line.event(quiet(800), 1_100), false);
  assert.equal(line.event(quiet(100), 1_200), true);
  const stalled = new LineCollector('Hej');
  stalled.event(talk(300), 1_000);
  assert.equal(stalled.done(1_500), false);
  assert.equal(stalled.done(1_900), true, 'no audio for 900 ms');
});

test('silence only is no line (the route falls back to text-to-speech)', () => {
  const line = new LineCollector('Hej');
  line.event(quiet(3_000), 0);
  assert.equal(line.done(10_000), false);
  assert.equal(line.wav(), null);
  assert.equal(new LineCollector('Hej').wav(), null);
});

test('a longer line may take longer, within limits', () => {
  assert.equal(speechTimeout('Hej'), 12_180, 'a new session takes seconds before even a short line is in');
  assert.ok(speechTimeout('x'.repeat(100)) > speechTimeout('x'.repeat(10)));
  assert.equal(speechTimeout('x'.repeat(1_000)), 22_000, 'with time left for text-to-speech before the screen gives up');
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
