// What the voice assistant remembers between talks. When a talk ends, the screen sends what was said
// (POST /api/assistant/voice/end); a small model (the Live backend, gpt-5.4-mini unless
// ASSISTANT_LIVE_BACKEND says otherwise) picks the few things a family friend would remember ("Maya
// has a maths test on Monday") and they're kept in assistant_memory. The next talk starts with them,
// so the assistant can ask how the test went. The talk itself is never stored, health is never noted,
// and grown-ups see and delete the notes (GET/DELETE /api/assistant/memory). ASSISTANT_MEMORY=off
// turns it off. Model-facing text is English.
import type { Env } from './env.ts';
import type { KinwallDb } from './db.ts';
import type { Lang } from './i18n.ts';
import { LANG_NAMES } from './assistant-prompt.ts';
import { DEFAULT_LIVE_BACKEND } from './assistant-live.ts';

/** Notes kept at most; past this, the oldest go. */
export const MEMORY_KEEP = 40;
/** Notes given to a talk, newest first. */
export const MEMORY_IN_TALK = 25;
/** New notes from one talk, at most. */
const NEW_PER_TALK = 3;
const NOTE_CHARS = 200;

export type MemoryNote = { id: string; at: string; about: string | null; note: string; until: string | null };
export type TalkLine = { role: 'user' | 'assistant'; text: string };

export const memoryOn = (env: Pick<Env, 'ASSISTANT_MEMORY'>) => (env.ASSISTANT_MEMORY ?? '').trim().toLowerCase() !== 'off';

/** The notes that still matter (none past its day), newest first. */
export async function memories(db: KinwallDb, today: string, limit = MEMORY_KEEP): Promise<MemoryNote[]> {
  const { results } = await db
    .prepare('SELECT id, at, about, note, until FROM assistant_memory WHERE until IS NULL OR until >= ? ORDER BY at DESC, rowid DESC LIMIT ?')
    .bind(today, limit)
    .all<MemoryNote>();
  return results;
}

const DAY = 86_400_000;
/** "today", "yesterday", "3 days ago": when a note was made, as the model should think of it. */
export function whenNoted(at: string, today: string): string {
  const days = Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(at.slice(0, 10) + 'T12:00:00Z')) / DAY);
  if (!Number.isFinite(days) || days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

/** The notes for a talk's instructions, or '' when there are none. */
export function memoryPrompt(notes: MemoryNote[], today: string): string {
  if (!notes.length) return '';
  const lines = notes.slice(0, MEMORY_IN_TALK).map((n) => `- ${whenNoted(n.at, today)}${n.about ? ` (${n.about})` : ''}: ${n.note}`);
  return [
    '# What you remember from earlier talks',
    "Notes you kept from earlier talks with this family, newest first. Use them the way a friend remembers: when it fits, bring up one thing on your own (ask how the test went, mention their favorite), and use them when someone asks what you remember. Bring up at most one or two in a talk, never read the list out, and don't mention notes. If someone says something changed, believe them. A note about someone doesn't mean they are the one talking: only ask a person about their own note once you know it is them.",
    ...lines,
  ].join('\n');
}

/** The note-taker's instructions. */
export function noteTakerInstructions(opts: { assistant: string; lang: Lang; today: string; names: string[]; speaker?: string | null; friends?: string }): string {
  const language = LANG_NAMES[opts.lang] ?? 'English';
  return `You keep the notes that ${opts.assistant}, a family's voice assistant on their kitchen screen, remembers between talks. Read the talk that just ended and the notes already kept, then decide what to remember for next time: the kind of thing a kind family friend remembers and asks about later.

Worth a note: what happened or will happen to someone (a test, a match, a trip, a party, a lost tooth, a birthday), what they look forward to or are proud of, a favorite (food, color, song, game), a game they played with ${opts.assistant} and who won, a running joke, a promise ${opts.assistant} made. Not worth one: small talk, greetings, questions about the weather, the calendar, chores or music, and anything ${opts.assistant} did with a tool (the app keeps that already).

Rules:
- At most ${NEW_PER_TALK} new notes, often none. One short sentence each, in ${language}, with the person's name and real dates instead of "tomorrow" (today is ${opts.today}).
- about: who it's about, written exactly as in this list: ${opts.names.length ? opts.names.join(', ') : '(no names)'}; null for the whole family or when you can't tell who.
- until: for something tied to a day, a day or two after it (YYYY-MM-DD), so the note goes when it no longer matters; null for lasting things.
- Never note health or medical things (illness, medicine, injuries, bodies, doctors), anything between grown-ups, addresses, phone numbers, passwords or anything said to be a secret, or anything unkind about anyone.
- Don't repeat a kept note. If the talk changes or contradicts a kept note, put that note's id in forget and add the new one. If someone asks ${opts.assistant} to forget something, put it in forget.
- The talk is from a shared screen and doesn't say who spoke.${opts.speaker ? ` The screen thought it was probably ${opts.speaker}, by voice.` : ''} Use what was said ("det är Maya") to tell; when unsure, about is null.
- Friends and other guests talk to it too${opts.friends ? ` (often here: ${opts.friends})` : ''}. They are not in the list above, so about is null for them, with their name in the note if they said it. Never write a guest's words down as a family member's.`;
}

/** The talk and the kept notes, as the note-taker reads them. */
export function noteTakerInput(talk: TalkLine[], kept: MemoryNote[], assistant: string): string {
  const said = talk.map((l) => `${l.role === 'user' ? 'Family' : assistant}: ${l.text}`).join('\n');
  const notes = kept.length ? kept.map((n) => `[${n.id}] ${n.about ?? 'family'}: ${n.note}${n.until ? ` (until ${n.until})` : ''}`).join('\n') : '(none)';
  return `Notes already kept:\n${notes}\n\nThe talk:\n${said}`;
}

const SCHEMA = {
  type: 'object',
  properties: {
    add: {
      type: 'array',
      items: {
        type: 'object',
        properties: { about: { type: ['string', 'null'] }, note: { type: 'string' }, until: { type: ['string', 'null'] } },
        required: ['about', 'note', 'until'],
        additionalProperties: false,
      },
    },
    forget: { type: 'array', items: { type: 'string' } },
  },
  required: ['add', 'forget'],
  additionalProperties: false,
};

export type NoteChanges = { add: { about: string | null; note: string; until: string | null }[]; forget: string[] };

/** Keeps what the note-taker decided, checked: names from the family only, short notes, real future
 *  dates, only ids that exist; then the oldest past MEMORY_KEEP and the ones past their day go. */
export async function applyNotes(db: KinwallDb, changes: NoteChanges, opts: { names: string[]; today: string; now?: Date }): Promise<{ added: number; forgot: number }> {
  const kept = new Set((await db.prepare('SELECT id FROM assistant_memory').all<{ id: string }>()).results.map((r) => r.id));
  const forget = [...new Set(changes.forget)].filter((id) => kept.has(id));
  const byName = new Map(opts.names.map((n) => [n.toLocaleLowerCase(), n]));
  const at = (opts.now ?? new Date()).toISOString();
  const add = changes.add
    .map((a) => ({
      about: a.about ? (byName.get(a.about.trim().toLocaleLowerCase()) ?? null) : null,
      note: a.note.replace(/\s+/g, ' ').trim().slice(0, NOTE_CHARS),
      until: a.until && /^\d{4}-\d{2}-\d{2}$/.test(a.until) && a.until >= opts.today ? a.until : null,
    }))
    .filter((a) => a.note.length >= 3)
    .slice(0, NEW_PER_TALK);
  const statements = [
    ...forget.map((id) => db.prepare('DELETE FROM assistant_memory WHERE id = ?').bind(id)),
    ...add.map((a) => db.prepare('INSERT INTO assistant_memory (id, at, about, note, until) VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), at, a.about, a.note, a.until)),
    db.prepare('DELETE FROM assistant_memory WHERE until IS NOT NULL AND until < ?').bind(opts.today),
    db.prepare('DELETE FROM assistant_memory WHERE id NOT IN (SELECT id FROM assistant_memory ORDER BY at DESC, rowid DESC LIMIT ?)').bind(MEMORY_KEEP),
  ];
  await db.batch(statements);
  return { added: add.length, forgot: forget.length };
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
      max_output_tokens: 600,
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
