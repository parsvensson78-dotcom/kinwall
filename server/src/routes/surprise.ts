// Surprises from the voice assistant (docs/using/assistant.md#surprises): right after a kid ticks off
// a chore on a wall screen, the screen asks here whether the assistant has a surprise for them. Now and
// then (server/src/surprise.ts: random, capped per kid and day) the answer is a quick game for one
// bonus point or their favorite song. The game runs on the screen; a win comes back here and gives the
// point (a 'bonus' points row, so it counts on today's points, the week and the leaderboard).
// Wall screens and kids' devices reach these (auth.ts); the family turns it off in Settings → Chores.
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import type { Env } from '../env.ts';
import { emit } from '../bus.ts';
import { balanceOf } from '../stickers.ts';
import { requestLang, words } from '../i18n.ts';
import { household, todayInTz } from './members.ts';
import { readSettings } from './settings.ts';
import { ErrorSchema } from '../schemas.ts';
import { assistantName } from '../assistant-prompt.ts';
import { AGE_GROUPS, SURPRISE_KINDS, ageGroup, ageOn, pickSurprise } from '../surprise.ts';

export const surpriseRoutes = createRouter();

const json = <T extends z.ZodTypeAny>(schema: T, description = 'ok') => ({ description, content: { 'application/json': { schema } } });

const SurpriseAskSchema = z
  .object({
    choreId: z.string().min(1).max(100).openapi({ description: 'The chore just ticked off on this screen.' }),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).openapi({ description: 'The day it was ticked off for: only today gets a surprise.' }),
    song: z.boolean().default(false).openapi({ description: 'This screen can start a call with the assistant to play a song.' }),
  })
  .openapi('SurpriseAsk');

export const SurpriseSchema = z
  .object({
    id: z.string(),
    kind: z.enum(SURPRISE_KINDS).openapi({ description: 'rps: rock, paper, scissors, best of three; ttt: tic-tac-toe; song: the assistant plays their favorite song (no points).' }),
    memberId: z.string(),
    age: z.enum(AGE_GROUPS).openapi({ description: 'How the screen plays with them: young (up to 7, everything said aloud, easiest), middle (8 to 10) or older (11 and up). middle when the birth year isn\'t known.' }),
  })
  .openapi('Surprise');

const assistantOn = (c: { env: Env }) => c.env.OPENAI_API_KEY || c.env.ANTHROPIC_API_KEY;

surpriseRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/assistant/surprise',
    tags: ['Assistant'],
    summary:
      "After a chore is ticked off on this screen: whether the voice assistant has a surprise for the kid who did it. Usually not (offer null): it's random, needs 3 points today, at most 2 offers and 1 bonus point per kid a day, and 30 minutes between offers to anyone. Off when the family turned surprises off, chores are off, or the assistant has no key.",
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: SurpriseAskSchema } }, required: true } },
    responses: { 200: json(z.object({ offer: SurpriseSchema.nullable() })) },
  }),
  async (c) => {
    const { choreId, date, song } = c.req.valid('json');
    const db = c.env.DB;
    const none = () => c.json({ offer: null }, 200);
    if (!assistantOn(c)) return none();
    const settings = await readSettings(db);
    if (!settings.features.chores || !settings.assistantSurprises) return none();
    const today = todayInTz((await household(db)).tz);
    if (date !== today) return none();
    // Whoever the tick went to, as the server credited it (a wall screen may not have said).
    const kid = await db
      .prepare('SELECT m.id, m.birthday, COALESCE(m.grown_up, 0) AS grown_up FROM chore_completions cc JOIN members m ON m.id = cc.member_id WHERE cc.chore_id = ? AND cc.date = ?')
      .bind(choreId, date)
      .first<{ id: string; birthday: string | null; grown_up: number }>();
    if (!kid || kid.grown_up) return none();
    const [points, mine, last] = await db.batch<any>([
      db.prepare('SELECT COALESCE(SUM(points), 0) AS n FROM member_daily_points WHERE member_id = ? AND date = ?').bind(kid.id, today),
      db.prepare("SELECT COUNT(*) AS offers, COUNT(won_at) AS wins, SUM(kind = 'song') AS songs FROM assistant_surprises WHERE member_id = ? AND day = ?").bind(kid.id, today),
      db.prepare('SELECT MAX(offered_at) AS at FROM assistant_surprises'),
    ]);
    const m = mine.results[0] as { offers: number; wins: number; songs: number | null };
    const now = new Date();
    const kind = pickSurprise({
      pointsToday: Number((points.results[0] as { n: number }).n),
      offersToday: m.offers,
      winsToday: m.wins,
      songsToday: m.songs ?? 0,
      lastOfferAt: (last.results[0] as { at: string | null }).at,
      now,
      song: song && !!c.env.OPENAI_API_KEY,
    });
    if (!kind) return none();
    const id = crypto.randomUUID();
    await db.prepare('INSERT INTO assistant_surprises (id, member_id, day, kind, offered_at) VALUES (?, ?, ?, ?, ?)').bind(id, kid.id, today, kind, now.toISOString()).run();
    return c.json({ offer: { id, kind, memberId: kid.id, age: ageGroup(ageOn(kid.birthday, today)) } }, 200);
  },
);

surpriseRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/assistant/surprise/{id}/won',
    tags: ['Assistant'],
    summary: "The kid won today's surprise game: one bonus point (once per offer, and at most one a day per kid). Emits points.awarded.",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: json(z.object({ points: z.number().int(), balance: z.number() }), 'given (points 0 when today\'s bonus point was already won)'),
      404: json(ErrorSchema, 'no such game today'),
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const db = c.env.DB;
    const today = todayInTz((await household(db)).tz);
    const offer = await db
      .prepare("SELECT member_id, kind, won_at FROM assistant_surprises WHERE id = ? AND day = ? AND kind IN ('rps', 'ttt')")
      .bind(id, today)
      .first<{ member_id: string; kind: 'rps' | 'ttt'; won_at: string | null }>();
    if (!offer) return c.json({ error: 'no such game today' }, 404);
    const at = new Date().toISOString();
    // Once per offer and once a day: the row is claimed only while no other win today exists.
    const claimed = await db
      .prepare('UPDATE assistant_surprises SET won_at = ? WHERE id = ? AND won_at IS NULL AND NOT EXISTS (SELECT 1 FROM assistant_surprises WHERE member_id = ? AND day = ? AND won_at IS NOT NULL)')
      .bind(at, id, offer.member_id, today)
      .run();
    if (!claimed.meta.changes) return c.json({ points: 0, balance: await balanceOf(db, offer.member_id) }, 200);
    const { t } = words(await requestLang(c));
    const own = await db.prepare("SELECT value FROM settings WHERE key = 'assistantName'").first<{ value: string }>();
    const name = assistantName(c.env, { assistantName: own?.value });
    const note = offer.kind === 'rps' ? t('Beat {name} at rock, paper, scissors', { name }) : t('Beat {name} at tic-tac-toe', { name });
    const entry = `surprise:${id}`;
    await db.prepare("INSERT INTO point_entries (id, member_id, amount, reason, ref, at, note) VALUES (?, ?, 1, 'bonus', ?, ?, ?)").bind(entry, offer.member_id, today, at, note).run();
    emit(c, 'points.awarded', { id: entry, memberId: offer.member_id, points: 1, note, date: today });
    return c.json({ points: 1, balance: await balanceOf(db, offer.member_id) }, 200);
  },
);
