// Surprises from the voice assistant: now and then, right after a kid earns points on a wall screen,
// the assistant offers a quick game (rock, paper, scissors, best of three, or tic-tac-toe) for one
// bonus point, or to play their favorite song. Random on purpose, so it stays a surprise, and capped
// so bonus points can't run away: see SURPRISE. The game itself runs on the screen (web/src/surprise.ts).

export const SURPRISE_KINDS = ['rps', 'ttt', 'song'] as const;
export type SurpriseKind = (typeof SURPRISE_KINDS)[number];
/** How a kid plays: young (up to 7, may not read yet), middle (8 to 10) or older (11 and up). */
export const AGE_GROUPS = ['young', 'middle', 'older'] as const;
export type AgeGroup = (typeof AGE_GROUPS)[number];

export const SURPRISE = {
  /** A kid has earned at least this many points today before the assistant offers anything. */
  minPointsToday: 3,
  /** Offers per kid per day. */
  offersPerDay: 2,
  /** Bonus points per kid per day (one win each). */
  winsPerDay: 1,
  /** Song offers per kid per day. */
  songsPerDay: 1,
  /** Minutes between two offers to anyone in the family, so it never feels like every tick. */
  gapMinutes: 30,
  /** The chance that a tick that passes every rule above gets an offer. */
  chance: 0.3,
} as const;

/** The dice, so tests can load them. */
export const dice = { roll: (): number => Math.random() };

/** Whole years on `today` (YYYY-MM-DD) for a birthday YYYY-MM-DD; null when the year isn't known (--MM-DD). */
export function ageOn(birthday: string | null, today: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthday ?? '');
  if (!m) return null;
  const [y, md] = [Number(today.slice(0, 4)), today.slice(5)];
  return y - Number(m[1]) - (md < `${m[2]}-${m[3]}` ? 1 : 0);
}

/** Without a birth year: the middle group (it reads everything aloud either way). */
export function ageGroup(age: number | null): AgeGroup {
  if (age === null) return 'middle';
  return age <= 7 ? 'young' : age <= 10 ? 'middle' : 'older';
}

export type SurpriseState = {
  pointsToday: number;
  offersToday: number;
  winsToday: number;
  songsToday: number;
  /** The family's latest offer (ISO), or null. */
  lastOfferAt: string | null;
  now: Date;
  /** This screen can start a call to play music. */
  song: boolean;
};

/** Whether this tick gets a surprise, and which. Null most of the time. */
export function pickSurprise(s: SurpriseState, roll: () => number = dice.roll): SurpriseKind | null {
  if (s.pointsToday < SURPRISE.minPointsToday || s.offersToday >= SURPRISE.offersPerDay) return null;
  if (s.lastOfferAt && s.now.getTime() - Date.parse(s.lastOfferAt) < SURPRISE.gapMinutes * 60_000) return null;
  const kinds: SurpriseKind[] = [];
  if (s.winsToday < SURPRISE.winsPerDay) kinds.push('rps', 'ttt');
  if (s.song && s.songsToday < SURPRISE.songsPerDay) kinds.push('song');
  if (!kinds.length || roll() >= SURPRISE.chance) return null;
  return kinds[Math.min(kinds.length - 1, Math.floor(roll() * kinds.length))];
}
