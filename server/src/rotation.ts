import { z } from '@hono/zod-openapi';
import type { AwayPerson } from './away.ts';

// Every-other-week custody: a kid is home for seven days from `homeFrom` (and every 14 days after),
// and away the seven days in between. The handover day that starts a week away counts as away, so a
// kid dropped off on a Friday morning has nothing due that Friday; with `leaveAfterMorning` (a kid who
// leaves after school) that day's morning chores are still theirs, also after a home-anyway day. `allHome` ranges (holidays) are home.
// The setting is the whole rule; the away days it makes are never stored.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = z.string().regex(DATE).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), 'not a date');
export const RotationSchema = z
  .object({
    memberId: z.string().min(1).max(100),
    homeFrom: day.openapi({ description: 'The first day of a week at home (YYYY-MM-DD); every 14 days after it starts another one. The week before it is away.' }),
    label: z.string().trim().max(60).nullable().openapi({ description: 'What the screens say while away, such as "At Dad’s"; null: a default.' }),
    allHome: z
      .array(z.object({ from: day, to: day }).refine((r) => r.from <= r.to, 'an exception ends before it starts'))
      .max(50)
      .openapi({ description: 'Date ranges (inclusive) when the kid is home anyway, such as school holidays.' }),
    leaveAfterMorning: z
      .boolean()
      .optional()
      .openapi({ description: 'They leave after the morning (after school): on the day a week away starts, the morning’s chores are still due. Left out: that whole day is away.' }),
  })
  .openapi('Rotation');
export type Rotation = z.infer<typeof RotationSchema>;
export const RotationsSchema = z
  .array(RotationSchema)
  .max(20)
  .refine((l) => new Set(l.map((r) => r.memberId)).size === l.length, 'one rotation per person');

/** The saved list; an entry that no longer validates is dropped rather than failing the read. */
export function parseRotations(raw: string | null | undefined): Rotation[] {
  try {
    const v = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.flatMap((x) => { const p = RotationSchema.safeParse(x); return p.success ? [p.data] : []; }) : [];
  } catch {
    return [];
  }
}

const DAY_MS = 86400000;
const toNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY_MS);
const toDate = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** The away days the rotations make that touch [from, to], as rows shaped like stored ones. */
export function rotationPeople(rotations: Rotation[], from: string, to: string): AwayPerson[] {
  const rows: AwayPerson[] = [];
  const lo = toNum(from), hi = toNum(to);
  for (const r of rotations) {
    const home = toNum(r.homeFrom);
    const ranges = r.allHome.map((x) => [toNum(x.from), toNum(x.to)] as const).sort((a, b) => a[0] - b[0]);
    // Away weeks start at home + 7 + 14k; k = -1 is the week before the first week home.
    let k = Math.max(-1, Math.floor((lo - home - 13) / 14));
    for (let n = 0; n < 1000; n++, k++) {
      const start = home + 7 + 14 * k, end = start + 6;
      if (start > hi) break;
      if (end < lo) continue;
      let pieces: [number, number][] = [[start, end]];
      for (const [a, b] of ranges)
        pieces = pieces.flatMap(([s, e]) => (b < s || a > e ? [[s, e]] : [...(s < a ? [[s, a - 1]] : []), ...(e > b ? [[b + 1, e]] : [])]) as [number, number][]);
      for (const [s, e] of pieces) {
        if (s > hi || e < lo) continue;
        const row = { period_id: `rotation:${r.memberId}`, member_id: r.memberId };
        // Leaving after the morning: the leave day is its own row, with the morning at home. Every
        // piece starts the day after a home day (the week before, or a home-anyway range).
        if (r.leaveAfterMorning) {
          rows.push({ ...row, start_date: toDate(s), end_date: toDate(s), home_part: 'morning' });
          if (e > s) rows.push({ ...row, start_date: toDate(s + 1), end_date: toDate(e) });
        } else rows.push({ ...row, start_date: toDate(s), end_date: toDate(e) });
      }
    }
  }
  return rows;
}
