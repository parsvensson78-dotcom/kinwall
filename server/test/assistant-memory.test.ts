// What the voice assistant remembers between talks (assistant-memory.ts): how old a note reads, how
// the notes go into a talk, and what the note-taker is told never to keep.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryOn, memoryPrompt, noteTakerInput, noteTakerInstructions, whenNoted, MEMORY_IN_TALK } from '../src/assistant-memory.ts';

test('a note says how long ago it was made', () => {
  assert.equal(whenNoted('2026-12-12T08:00:00Z', '2026-12-12'), 'today');
  assert.equal(whenNoted('2026-12-11T20:00:00Z', '2026-12-12'), 'yesterday');
  assert.equal(whenNoted('2026-12-02T10:00:00Z', '2026-12-12'), '10 days ago');
});

test('a talk starts with the newest notes, who they are about, and how to use them', () => {
  assert.equal(memoryPrompt([], '2026-12-12'), '');
  const notes = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, at: '2026-12-11T10:00:00Z', about: i ? null : 'Leo', note: `Note ${i}.`, until: null, lasting: false, typed: false }));
  const p = memoryPrompt(notes, '2026-12-12');
  assert.match(p, /^# What you remember from earlier talks/);
  assert.match(p, /- yesterday \(Leo\): Note 0\./);
  assert.match(p, /- yesterday: Note 1\./);
  assert.match(p, /never read the list out/);
  assert.equal(p.split('\n').filter((l) => l.startsWith('- ')).length, MEMORY_IN_TALK);
});

test('the note-taker keeps no health, nothing private and little', () => {
  const i = noteTakerInstructions({ assistant: 'Konrad', lang: 'sv', today: '2026-12-12', names: ['Maya', 'Leo'], speaker: null });
  assert.match(i, /Never note health or medical things/);
  assert.match(i, /passwords or anything said to be a secret/);
  assert.match(i, /At most 3 new notes, often none/);
  assert.match(i, /at most 6 new lasting facts/);
  assert.match(i, /in Swedish/);
  assert.match(i, /today is 2026-12-12/);
  assert.doesNotMatch(i, /probably/, 'no voice guess when there is none');
  assert.match(noteTakerInstructions({ assistant: 'Konrad', lang: 'sv', today: '2026-12-12', names: ['Maya'], friends: 'Kim' }), /often here: Kim\)\. They are not in the list above, so about is null/);
  const input = noteTakerInput([{ role: 'user', text: 'Det är Leo!' }, { role: 'assistant', text: 'Hej Leo!' }], [{ id: 'a1', at: '2026-12-10T10:00:00Z', about: 'Leo', note: 'Leo gillar grönt.', until: null, lasting: false, typed: false }], 'Konrad');
  assert.match(input, /\[a1\] Leo: Leo gillar grönt\./);
  assert.match(input, /Family: Det är Leo!\nKonrad: Hej Leo!/);
});

test('memory is on unless the host says off', () => {
  assert.equal(memoryOn({}), true);
  assert.equal(memoryOn({ ASSISTANT_MEMORY: 'OFF' }), false);
});
