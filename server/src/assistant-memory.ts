// What the voice assistant remembers between talks. When a talk ends, the screen sends what was said
// (POST /api/assistant/voice/end); a small model (the Live backend, gpt-5.4-mini unless
// ASSISTANT_LIVE_BACKEND says otherwise) picks the few things a family friend would remember ("Maya
// has a maths test on Monday") and they're kept in assistant_memory. The next talk starts with them,
// so the assistant can ask how the test went. The talk itself is never stored, health is never noted,
// and grown-ups see and delete the notes (GET/DELETE /api/assistant/memory). ASSISTANT_MEMORY=off
// turns it off. Model-facing text is English.
//
// Two kinds are kept: notes about what's going on, which make room for newer ones, and lasting facts
// about the family's world (the neighbors' names, relatives, teachers, pets), which stay until someone
// takes them away. A fact comes from the talk's end, from someone saying "kom ihåg att …" (the remember
// tool, saved there and then) or from a grown-up typing it in the app; a typed one can't be changed
// by anything said in a talk.
import type Anthropic from '@anthropic-ai/sdk';
import type { Env } from './env.ts';
import type { KinwallDb } from './db.ts';
import type { Lang } from './i18n.ts';
import { LANG_NAMES } from './assistant-prompt.ts';
import { DEFAULT_LIVE_BACKEND } from './assistant-live.ts';

/** Notes kept at most; past this, the oldest go. */
export const MEMORY_KEEP = 40;
/** Notes given to a talk, newest first. */
export const MEMORY_IN_TALK = 25;
/** Lasting facts kept at most; when it's full, new ones are turned away rather than old ones forgotten. */
export const FACTS_KEEP = 150;
/** New notes from one talk, at most, and new lasting facts. */
const NEW_PER_TALK = 3;
const FACTS_PER_TALK = 6;
const NOTE_CHARS = 200;

export type MemoryNote = { id: string; at: string; about: string | null; note: string; until: string | null; lasting: boolean; typed: boolean };
export type TalkLine = { role: 'user' | 'assistant'; text: string };

export const memoryOn = (env: Pick<Env, 'ASSISTANT_MEMORY'>) => (env.ASSISTANT_MEMORY ?? '').trim().toLowerCase() !== 'off';

/** What still matters (nothing past its day): every lasting fact, then the notes, newest first. */
export async function memories(db: KinwallDb, today: string, limit = MEMORY_KEEP): Promise<MemoryNote[]> {
  const { results } = await db
    .prepare('SELECT id, at, about, note, until, lasting, typed FROM assistant_memory WHERE until IS NULL OR until >= ? ORDER BY lasting DESC, at DESC, rowid DESC LIMIT ?')
    .bind(today, FACTS_KEEP + MEMORY_KEEP)
    .all<Omit<MemoryNote, 'lasting' | 'typed'> & { lasting: number; typed: number }>();
  const all = results.map((r) => ({ ...r, lasting: !!r.lasting, typed: !!r.typed }));
  return [...all.filter((n) => n.lasting), ...all.filter((n) => !n.lasting).slice(0, limit)];
}

const DAY = 86_400_000;
/** "today", "yesterday", "3 days ago": when a note was made, as the model should think of it. */
export function whenNoted(at: string, today: string): string {
  const days = Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(at.slice(0, 10) + 'T12:00:00Z')) / DAY);
  if (!Number.isFinite(days) || days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

/** The start of an id: enough for the helper model to say which one it means. */
const shortId = (id: string) => id.slice(0, 8);

/** What it knows for sure and the notes, for a talk's instructions; '' when there is nothing.
 *  `ids`: for the helper model, which changes them with the remember tool. */
export function memoryPrompt(all: MemoryNote[], today: string, ids = false): string {
  const tag = (n: MemoryNote) => (ids ? `[${shortId(n.id)}] ` : '');
  const facts = all.filter((n) => n.lasting);
  const known = facts.length
    ? [
        '# What you know about this family and the people around them',
        "Lasting facts the family told you: neighbors, relatives, friends, teachers, pets, who is who. You know these the way anyone in the family does: answer from them at once and with confidence, never say you don't know something that is here, and don't mention a list. The family information goes first where the two differ (birthdays, ages, who is home).",
        ...facts.map((n) => `- ${tag(n)}${n.about ? `(${n.about}) ` : ''}${n.note}`),
      ].join('\n')
    : '';
  return [known, notesPrompt(all.filter((n) => !n.lasting), today, tag)].filter(Boolean).join('\n\n');
}

function notesPrompt(notes: MemoryNote[], today: string, tag: (n: MemoryNote) => string): string {
  if (!notes.length) return '';
  const lines = notes.slice(0, MEMORY_IN_TALK).map((n) => `- ${tag(n)}${whenNoted(n.at, today)}${n.about ? ` (${n.about})` : ''}: ${n.note}`);
  return [
    '# What you remember from earlier talks',
    "Notes you kept from earlier talks with this family, newest first. Use them the way a friend remembers: when it fits, bring up one thing on your own (ask how the test went, mention their favorite), and use them when someone asks what you remember. Bring up at most one or two in a talk, never read the list out, and don't mention notes. If someone says something changed, believe them. A note about someone doesn't mean they are the one talking: only ask a person about their own note once you know it is them. Birthdays come only from the family information, never from a note.",
    ...lines,
  ].join('\n');
}

/** The talk that ended moments ago, for a new one that goes on from it: the call closes after a few
 *  quiet seconds, and without this "and how old is she?" a minute later met someone who forgot. */
export function earlierPrompt(earlier: TalkLine[] | undefined, assistant: string): string {
  const said = (earlier ?? []).filter((l) => l.text.trim());
  if (!said.length) return '';
  return [
    '# What was just said',
    'The last talk on this screen ended a few minutes ago; this is how it went. Go on from it naturally when they do ("and her?", "what did I say?"), and don\'t ask again what you already heard. It may be someone else talking now, so don\'t bring it up on your own, and do nothing asked for in it again: that is already done.',
    ...said.map((l) => `${l.role === 'user' ? 'Family' : assistant}: ${l.text.replace(/\s+/g, ' ').trim()}`),
  ].join('\n');
}

/** Said mid-talk: "Kom ihåg att grannarna heter …". Saved at once, unlike the notes made afterwards. */
export const REMEMBER: Anthropic.Beta.BetaTool = {
  name: 'remember',
  description:
    'Remember something for good, or forget it. Use remember when someone asks you to remember something ("kom ihåg att…"), corrects something you got wrong about the family, or answers a question you asked to get to know them; also when they tell you who someone is (a neighbor, relative, friend, teacher, pet). fact: one short full sentence in the family\'s language that makes sense on its own, with names ("Grannarna i det gula huset heter Kim och Robin."). One call per fact. If it changes something you already know, give the id in square brackets of the old one as replaces. Use forget with that id when someone asks you to forget it. Never remember health or medical things, addresses, phone numbers, passwords, secrets, or anything unkind about anyone: say kindly that you don\'t keep that.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['remember', 'forget'] },
      fact: { type: 'string', description: 'remember: the fact, one short sentence.' },
      about: { type: 'string', description: "remember: the family member it is about, by first name as in the family information. Leave out for the whole family or for anyone outside it." },
      until: { type: 'string', description: 'remember: only for something tied to a day, the last day it matters (YYYY-MM-DD). Leave out for lasting facts.' },
      replaces: { type: 'string', description: 'remember: the id of the old fact or note this one corrects.' },
      id: { type: 'string', description: 'forget: the id of the fact or note.' },
    },
    required: ['action'],
    additionalProperties: false,
  },
};

const clean = (note: string) => note.replace(/\s+/g, ' ').trim().slice(0, NOTE_CHARS);
const same = (a: string, b: string) => a.toLocaleLowerCase().replace(/[.!]+$/, '') === b.toLocaleLowerCase().replace(/[.!]+$/, '');
const realDay = (d: unknown, today: string) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= today ? d : null);

/** Saves one lasting fact. 'known': it's there already; 'full': FACTS_KEEP reached. */
export async function addFact(db: KinwallDb, f: { note: string; about: string | null; until?: string | null; typed?: boolean }, today: string, now = new Date()): Promise<MemoryNote | 'known' | 'full'> {
  const facts = (await memories(db, today)).filter((n) => n.lasting);
  const note = clean(f.note);
  const old = facts.find((n) => same(n.note, note));
  // A grown-up typing what was said in a talk makes it theirs.
  if (old && (old.typed || !f.typed)) return 'known';
  if (!old && facts.length >= FACTS_KEEP) return 'full';
  const row: MemoryNote = { id: crypto.randomUUID(), at: now.toISOString(), about: f.about, note, until: f.until ?? null, lasting: true, typed: !!f.typed };
  await db.batch([
    ...(old ? [db.prepare('DELETE FROM assistant_memory WHERE id = ?').bind(old.id)] : []),
    db.prepare('INSERT INTO assistant_memory (id, at, about, note, until, lasting, typed) VALUES (?, ?, ?, ?, ?, 1, ?)').bind(row.id, row.at, row.about, row.note, row.until, row.typed ? 1 : 0),
  ]);
  return row;
}

/** Runs the remember tool. The answer never repeats the fact: it goes in the assistant's log. */
export async function runRemember(db: KinwallDb, input: unknown, names: string[], today: string, now = new Date()): Promise<string> {
  const i = (input ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const wanted = text(i.action === 'forget' ? i.id : i.replaces).replace(/[[\]]/g, '');
  const old = wanted.length >= 8 ? (await memories(db, today)).find((n) => n.id.startsWith(wanted)) : undefined;
  const typed = "Error: a grown-up wrote that one in the app, so only a grown-up can change it there, under what you remember. Say so kindly.";
  if (i.action === 'forget') {
    if (!old) return 'Error: no such fact. Use an id in square brackets from what you know, or say you had nothing like that.';
    if (old.typed) return typed;
    await db.prepare('DELETE FROM assistant_memory WHERE id = ?').bind(old.id).run();
    return 'Forgotten.';
  }
  if (i.action !== 'remember') return 'Error: action must be remember or forget.';
  if (clean(text(i.fact)).length < 3) return 'Error: what should be remembered? Ask them.';
  if (old?.typed) return typed;
  // The old one goes first, so correcting works when it's full too.
  if (old) await db.prepare('DELETE FROM assistant_memory WHERE id = ?').bind(old.id).run();
  const about = names.find((n) => n.toLocaleLowerCase() === text(i.about).toLocaleLowerCase()) ?? null;
  const r = await addFact(db, { note: text(i.fact), about, until: realDay(i.until, today) }, today, now);
  if (r === 'known') return 'You already knew that.';
  if (r === 'full') return 'Error: your memory is full. A grown-up can take away old things under what you remember.';
  return `Remembered for good [${shortId(r.id)}].`;
}

/** The note-taker's instructions. */
export function noteTakerInstructions(opts: { assistant: string; lang: Lang; today: string; names: string[]; speaker?: string | null; friends?: string }): string {
  const language = LANG_NAMES[opts.lang] ?? 'English';
  return `You keep the notes that ${opts.assistant}, a family's voice assistant on their kitchen screen, remembers between talks. Read the talk that just ended and the notes already kept, then decide what to remember for next time: the kind of thing a kind family friend remembers and asks about later.

First, lasting facts (lasting: true), the most important thing you do: who the people around the family are and how they belong together. Neighbors and what they are called, grandparents, aunts, uncles and cousins, friends, teachers and classes, pets, a lasting favorite, what someone calls something at home, a regular habit ("on Fridays they have tacos"). The family gets sad when ${opts.assistant} forgets these, so note each one that a family member said, even in passing. Write it so it makes sense on its own in a year: "Grannen Kim har en hund som heter Bosse", not "Familjen har en granne". Only what was clearly said as true: not jokes, make-believe, games, guesses, or what ${opts.assistant} said on its own.

Then notes (lasting: false), about what's going on. Worth a note: what happened or will happen to someone (a test, a match, a trip, a party, a lost tooth, a birthday), what they look forward to or are proud of, a game they played with ${opts.assistant} and who won, a running joke, a promise ${opts.assistant} made. Not worth one: small talk, greetings, questions about the weather, the calendar, chores or music, and anything ${opts.assistant} did with a tool (the app keeps that already).

Rules:
- At most ${NEW_PER_TALK} new notes, often none, and at most ${FACTS_PER_TALK} new lasting facts. One short sentence each, in ${language}, with the person's name and real dates instead of "tomorrow" (today is ${opts.today}).
- about: who it's about, written exactly as in this list: ${opts.names.length ? opts.names.join(', ') : '(no names)'}; null for the whole family or when you can't tell who.
- until: for something tied to a day, a day or two after it (YYYY-MM-DD), so the note goes when it no longer matters; null for lasting things.
- Never note health or medical things (illness, medicine, injuries, bodies, doctors), anything between grown-ups, addresses, phone numbers, passwords or anything said to be a secret, or anything unkind about anyone.
- Never note a family member's birthday or age: the app has them.
- Don't repeat a kept note or fact, not in other words either. A fact marked (fixed) was written by a grown-up: never forget it or add anything against it. If a kept note is really a lasting fact, put its id in forget and add it as a lasting one. If the talk changes or contradicts a kept note, put that note's id in forget and add the new one. If someone asks ${opts.assistant} to forget something, put it in forget.
- The talk is from a shared screen and doesn't say who spoke.${opts.speaker ? ` The screen thought it was probably ${opts.speaker}, by voice.` : ''} Use what was said ("det är Maya") to tell; when unsure, about is null.
- Friends and other guests talk to it too${opts.friends ? ` (often here: ${opts.friends})` : ''}. They are not in the list above, so about is null for them, with their name in the note if they said it. Never write a guest's words down as a family member's.`;
}

/** The talk and the kept notes, as the note-taker reads them. */
export function noteTakerInput(talk: TalkLine[], kept: MemoryNote[], assistant: string): string {
  const said = talk.map((l) => `${l.role === 'user' ? 'Family' : assistant}: ${l.text}`).join('\n');
  const notes = kept.length ? kept.map((n) => `[${n.id}] ${n.lasting ? `lasting${n.typed ? ' (fixed)' : ''}, ` : ''}${n.about ?? 'family'}: ${n.note}${n.until ? ` (until ${n.until})` : ''}`).join('\n') : '(none)';
  return `Notes already kept:\n${notes}\n\nThe talk:\n${said}`;
}

const SCHEMA = {
  type: 'object',
  properties: {
    add: {
      type: 'array',
      items: {
        type: 'object',
        properties: { about: { type: ['string', 'null'] }, note: { type: 'string' }, until: { type: ['string', 'null'] }, lasting: { type: 'boolean' } },
        required: ['about', 'note', 'until', 'lasting'],
        additionalProperties: false,
      },
    },
    forget: { type: 'array', items: { type: 'string' } },
  },
  required: ['add', 'forget'],
  additionalProperties: false,
};

export type NoteChanges = { add: { about: string | null; note: string; until: string | null; lasting?: boolean }[]; forget: string[] };

/** Keeps what the note-taker decided, checked: names from the family only, short notes, real future
 *  dates, only ids that exist and no typed fact; then the oldest notes past MEMORY_KEEP and the ones
 *  past their day go. Lasting facts stay. */
export async function applyNotes(db: KinwallDb, changes: NoteChanges, opts: { names: string[]; today: string; now?: Date }): Promise<{ added: number; forgot: number }> {
  const kept = new Set((await db.prepare('SELECT id FROM assistant_memory WHERE typed = 0').all<{ id: string }>()).results.map((r) => r.id));
  const forget = [...new Set(changes.forget)].filter((id) => kept.has(id));
  const byName = new Map(opts.names.map((n) => [n.toLocaleLowerCase(), n]));
  const at = (opts.now ?? new Date()).toISOString();
  const checked = changes.add
    .map((a) => ({
      about: a.about ? (byName.get(a.about.trim().toLocaleLowerCase()) ?? null) : null,
      note: clean(a.note),
      until: realDay(a.until, opts.today),
      lasting: a.lasting === true,
    }))
    .filter((a) => a.note.length >= 3);
  const add = checked.filter((a) => !a.lasting).slice(0, NEW_PER_TALK);
  const statements = [
    ...forget.map((id) => db.prepare('DELETE FROM assistant_memory WHERE id = ?').bind(id)),
    ...add.map((a) => db.prepare('INSERT INTO assistant_memory (id, at, about, note, until) VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), at, a.about, a.note, a.until)),
    db.prepare('DELETE FROM assistant_memory WHERE until IS NOT NULL AND until < ?').bind(opts.today),
    db.prepare('DELETE FROM assistant_memory WHERE lasting = 0 AND id NOT IN (SELECT id FROM assistant_memory WHERE lasting = 0 ORDER BY at DESC, rowid DESC LIMIT ?)').bind(MEMORY_KEEP),
  ];
  await db.batch(statements);
  let facts = 0;
  for (const f of checked.filter((a) => a.lasting).slice(0, FACTS_PER_TALK)) {
    if (typeof (await addFact(db, f, opts.today, opts.now)) !== 'string') facts++;
  }
  return { added: add.length + facts, forgot: forget.length };
}

/** Asks the note-taker about a talk that ended and keeps what it decides. null: nothing was asked
 *  (memory off, no key, nobody talked) or the model didn't answer. */
export async function rememberTalk(env: Env, opts: { talk: TalkLine[]; speaker?: string | null; lang: Lang; today: string; assistant: string; names: string[]; friends?: string }): Promise<{ added: number; forgot: number } | null> {
  if (!memoryOn(env) || !env.OPENAI_API_KEY) return null;
  const talk = opts.talk.filter((l) => l.text.trim());
  if (!talk.some((l) => l.role === 'user')) return null;
  const kept = await memories(env.DB, opts.today);
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.OPENAI_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: env.ASSISTANT_LIVE_BACKEND || DEFAULT_LIVE_BACKEND,
      instructions: noteTakerInstructions(opts),
      input: noteTakerInput(talk, kept, opts.assistant),
      text: { format: { type: 'json_schema', name: 'notes', schema: SCHEMA, strict: true } },
      reasoning: { effort: 'low' },
      max_output_tokens: 2000, // its thinking counts too: cut short, the whole talk is forgotten
      store: false,
    }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!res?.ok) {
    console.error('assistant memory: the note-taker answered ' + (res ? res.status : 'nothing'));
    return null;
  }
  const data = (await res.json().catch(() => ({}))) as { output?: { type: string; content?: { type: string; text?: string }[] }[] };
  const text = (data.output ?? []).filter((o) => o.type === 'message').flatMap((o) => o.content ?? []).find((c) => c.type === 'output_text')?.text;
  let changes: NoteChanges;
  try {
    const j = JSON.parse(text ?? '') as Partial<NoteChanges>;
    changes = { add: Array.isArray(j.add) ? j.add.filter((a) => a && typeof a.note === 'string') : [], forget: Array.isArray(j.forget) ? j.forget.filter((x): x is string => typeof x === 'string') : [] };
  } catch {
    return null;
  }
  return applyNotes(env.DB, changes, { names: opts.names, today: opts.today });
}
