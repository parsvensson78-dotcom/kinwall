// What the voice assistant (routes/assistant.ts) can do besides talk: tick off a chore, and play,
// pause or turn the music up and down on the family's Sonos. Each one goes through Kinwall's own
// API as the asking device (the same checks and limits as a tap), and answers Claude in plain
// English (model-facing, like MCP's text: AGENTS.md).
import type Anthropic from '@anthropic-ai/sdk';
import { z } from '@hono/zod-openapi';
import { pickRoom, roomKey, type SonosFavorite, type SonosRoom } from './sonos.ts';
import { zonedTimeToUtc } from './recurrence.ts';
import { departuresText, type StopDepartures } from './departures.ts';

/** Kinwall's own API, called as the asking device. */
export type ApiCall = (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }>;

/** The loudest a spoken request turns the music: a kid shouting "max!" gets loud, not deafening. */
export const VOICE_MAX_VOLUME = 60;

export const COMPLETE_CHORE: Anthropic.Beta.BetaTool = {
  name: 'complete_chore',
  description:
    "Tick off one of today's chores as done, for the person who did it. Use it only when someone says they have done a chore and you know who they are (they said their name, or it is clear from the conversation). The chore_id and member_id come from today's chores in the family information. A kid's chore may wait for a grown-up's OK; the result says so.",
  input_schema: {
    type: 'object',
    properties: {
      chore_id: { type: 'string', description: "The chore's id from the family information." },
      member_id: { type: 'string', description: 'The id of the person who did it.' },
    },
    required: ['chore_id', 'member_id'],
    additionalProperties: false,
  },
  strict: true,
};

export const SONOS: Anthropic.Beta.BetaTool = {
  name: 'sonos',
  description:
    "Control the family's Sonos speakers. action: status (what plays where, and the favorites), play, pause, next, previous, volume (set volume 0-60, or change it by delta, e.g. -10), mute, unmute, favorite (play one of the Sonos favorites by name). Pause, skip, go back, volume and mute for music on a Sonos speaker go here, also music started from Spotify. room: the room's name as the person said it (e.g. Köket, Vardagsrummet); leave it empty to use the only room or the one that is playing. Use status first when you don't know the room or favorite names. \"Spela X\" (an artist, album, playlist or mood): use the spotify tool first if it is there; otherwise, or if it fails, play the favorite closest to X. \"Play music\" in a room with nothing paused there: play a favorite (the one they asked for, or name two or three and ask which); play only resumes what was paused. Always call the tool to change the music; never say it plays without doing it.",
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['status', 'play', 'pause', 'next', 'previous', 'volume', 'mute', 'unmute', 'favorite'] },
      room: { type: 'string', description: 'Room name, or empty.' },
      volume: { type: 'integer', description: 'For volume: the new level, 0-60.' },
      delta: { type: 'integer', description: 'For volume: change by this much, e.g. 10 or -10.' },
      favorite: { type: 'string', description: "For favorite: the favorite's name, as close as you can." },
    },
    required: ['action'],
    additionalProperties: false,
  },
};

export const ADD_EVENT: Anthropic.Beta.BetaTool = {
  name: 'add_event',
  description:
    "Put something on the family calendar. Use it when someone asks you to add, book or remember an appointment, activity or plan. date is YYYY-MM-DD (use the upcoming dates in the family information for words like \"on Tuesday\"). start_time and end_time are HH:MM in the family's time zone; leave start_time empty for an all-day event; without an end_time it lasts an hour. member_ids: who it is for, from the family information (empty: the whole family).",
  input_schema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Short, like the family would write it: "Tandläkaren", "Leo fotboll".' },
      date: { type: 'string', description: 'YYYY-MM-DD' },
      start_time: { type: 'string', description: 'HH:MM, or empty for all day.' },
      end_time: { type: 'string', description: 'HH:MM, or empty.' },
      member_ids: { type: 'array', items: { type: 'string' } },
      location: { type: 'string', description: 'Where, or empty.' },
    },
    required: ['title', 'date'],
  },
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;

/** The event's start and end for POST /api/events: UTC instants, or dates for an all-day event (end exclusive). */
export function eventTimes(date: string, startTime: string, endTime: string, tz: string): { start: string; end: string; allDay: boolean } | null {
  if (!DATE.test(date)) return null;
  const [y, mo, d] = date.split('-').map(Number);
  if (!startTime) {
    const next = new Date(Date.UTC(y, mo - 1, d + 1)).toISOString().slice(0, 10);
    return { start: date, end: next, allDay: true };
  }
  if (!TIME.test(startTime) || (endTime && !TIME.test(endTime))) return null;
  const at = (hm: string) => { const [h, mi] = hm.split(':').map(Number); return zonedTimeToUtc({ y, mo: mo - 1, d, h, mi, s: 0 }, tz); };
  const start = at(startTime);
  let end = endTime ? at(endTime) : new Date(start.getTime() + 3600_000);
  if (end <= start) end = new Date(start.getTime() + 3600_000);
  return { start: start.toISOString(), end: end.toISOString(), allDay: false };
}

/** Adds an event to the family's default calendar; the answer Claude reads. */
export async function addEvent(call: ApiCall, tz: string, input: unknown, memberIds: string[]): Promise<string> {
  const i = (input ?? {}) as { title?: unknown; date?: unknown; start_time?: unknown; end_time?: unknown; member_ids?: unknown; location?: unknown };
  const title = typeof i.title === 'string' ? i.title.trim().slice(0, 200) : '';
  if (!title) return 'Error: the event needs a title.';
  const times = eventTimes(typeof i.date === 'string' ? i.date : '', typeof i.start_time === 'string' ? i.start_time.trim() : '', typeof i.end_time === 'string' ? i.end_time.trim() : '', tz);
  if (!times) return 'Error: the date must be YYYY-MM-DD and times HH:MM.';
  const who = Array.isArray(i.member_ids) ? i.member_ids.filter((m): m is string => typeof m === 'string' && memberIds.includes(m)) : [];
  const location = typeof i.location === 'string' && i.location.trim() ? i.location.trim().slice(0, 200) : undefined;
  const res = await call('POST', '/api/events', { title, ...times, memberIds: who, ...(location ? { location } : {}) });
  if (res.status === 201 || res.status === 200) return `Added "${title}" to the calendar on ${i.date}${times.allDay ? ' (all day)' : ` at ${i.start_time}`}.`;
  if (res.status === 403) return 'Not added: this screen may not change the family calendar. A grown-up can add it on their phone.';
  if (res.status === 502) return 'Not added: the calendar (Google) did not accept it right now. Try again later.';
  return `Not added: ${typeof res.json?.error === 'string' ? res.json.error.replace(/[.]+$/, '') : 'the calendar said no'}.`;
}

/** Ticks a chore for today as `memberId`; the answer Claude reads. */
export async function tickChore(call: ApiCall, today: string, input: unknown, memberIds: string[]): Promise<{ text: string; ticked?: { choreId: string; memberId: string; pending: boolean } }> {
  const { chore_id, member_id } = (input ?? {}) as { chore_id?: unknown; member_id?: unknown };
  if (typeof chore_id !== 'string' || typeof member_id !== 'string') return { text: 'Error: chore_id and member_id are needed.' };
  if (!memberIds.includes(member_id)) return { text: 'Error: no such person.' };
  const res = await call('POST', `/api/chores/${encodeURIComponent(chore_id)}/complete`, { date: today, memberId: member_id });
  if (res.status === 200) {
    const pending = !!res.json?.pending;
    return { text: pending ? "Ticked. It now waits for a grown-up's OK before the points count." : 'Ticked as done.', ticked: { choreId: chore_id, memberId: member_id, pending } };
  }
  if (res.status === 409) return { text: `Not ticked: the chore has a checklist with ${res.json?.remaining ?? 'some'} steps left; they tick those on the screen.` };
  if (res.status === 403) return { text: "Not ticked: this device belongs to someone else, so it can't tick off their chores." };
  return { text: `Not ticked: ${typeof res.json?.error === 'string' ? res.json.error : 'that chore could not be found for today'}.` };
}

const describeRoom = (r: SonosRoom) =>
  `${r.name}: ${r.playback}${r.track ? `, "${r.track.title}"${r.track.artist ? ` by ${r.track.artist}` : ''}` : ''}, volume ${r.volume ?? 'unknown'}${r.muted ? ' (muted)' : ''}`;

/** The favorite whose name matches best: exact, then one containing the other. */
export function pickFavorite(favorites: SonosFavorite[], name: string): SonosFavorite | null {
  const want = roomKey(name);
  if (!want) return null;
  return favorites.find((f) => roomKey(f.name) === want)
    ?? favorites.find((f) => roomKey(f.name).includes(want) || want.includes(roomKey(f.name)))
    ?? null;
}

/** Does what Claude asked on the Sonos; the answer Claude reads. */
export async function runSonos(call: ApiCall, input: unknown): Promise<string> {
  const i = (input ?? {}) as { action?: string; room?: string; volume?: number | null; delta?: number | null; favorite?: string };
  const status = await call('GET', '/api/sonos');
  if (status.status !== 200 || status.json?.state !== 'ready') return 'Error: Sonos is not connected right now. A grown-up can connect it in Settings.';
  const rooms = (status.json.rooms ?? []) as SonosRoom[];
  if (!rooms.length) return 'Error: Sonos did not answer, or there are no speakers. Try again in a moment.';
  if (i.action === 'status') {
    const favs = await call('GET', '/api/sonos/favorites');
    const names = favs.status === 200 ? (favs.json as SonosFavorite[]).slice(0, 30).map((f) => f.name) : [];
    return `Rooms: ${rooms.map(describeRoom).join('; ')}.${names.length ? ` Favorites: ${names.join(', ')}.` : ''}`;
  }
  const room = i.room?.trim() ? pickRoom(rooms, i.room) : rooms.length === 1 ? rooms[0] : rooms.find((r) => r.playback === 'playing') ?? null;
  if (!room) return `Error: which room? The rooms are: ${rooms.map((r) => r.name).join(', ')}.`;
  const path = `/api/sonos/rooms/${encodeURIComponent(room.id)}`;
  let res: { status: number; json: any };
  switch (i.action) {
    case 'play': case 'pause': case 'next': case 'previous':
      res = await call('POST', `${path}/${i.action}`);
      break;
    case 'mute': case 'unmute':
      res = await call('PUT', `${path}/volume`, { muted: i.action === 'mute' });
      break;
    case 'volume': {
      const now = room.volume ?? 0;
      const target = typeof i.volume === 'number' ? i.volume : typeof i.delta === 'number' ? now + i.delta : null;
      if (target === null) return 'Error: say a volume or how much to change it.';
      const capped = Math.max(0, Math.min(VOICE_MAX_VOLUME, Math.round(target)));
      res = await call('PUT', `${path}/volume`, { volume: capped });
      if (res.status < 300) return `Volume in ${room.name} is now ${capped}${capped < target ? ` (${VOICE_MAX_VOLUME} is as loud as you can make it by voice)` : ''}.`;
      break;
    }
    case 'favorite': {
      const favs = await call('GET', '/api/sonos/favorites');
      const fav = favs.status === 200 && i.favorite ? pickFavorite(favs.json as SonosFavorite[], i.favorite) : null;
      if (!fav) return `Error: no favorite called that. The favorites are: ${favs.status === 200 ? (favs.json as SonosFavorite[]).slice(0, 30).map((f) => f.name).join(', ') : 'unknown'}.`;
      res = await call('POST', `${path}/favorite`, { favoriteId: fav.id });
      if (res.status < 300) return `Playing ${fav.name} in ${room.name}.`;
      break;
    }
    default:
      return 'Error: unknown action.';
  }
  if (res.status === 429) return 'Error: too many music changes in the last hour. Try again later.';
  if (res.status >= 300) return `Error: Sonos said no (${typeof res.json?.error === 'string' ? res.json.error : res.status}).`;
  return `Done: ${i.action} in ${room.name}.`;
}

/** Points for a Swedish school grade (A-F). F earns none: Konrad cheers and helps instead. */
export const GRADE_POINTS: Record<string, number> = { A: 50, B: 40, C: 30, D: 20, E: 10, F: 0 };

export const REPORT_GRADE: Anthropic.Beta.BetaTool = {
  name: 'report_grade',
  description:
    "Record a school grade (A to F) that a child tells you they got, so a grown-up can confirm it and the child gets reward points: A 50, B 40, C 30, D 20, E 10, F none. Use it only when the child says which grade, in which subject, and you know who they are. Not for test scores or other marks.",
  input_schema: {
    type: 'object',
    properties: {
      member_id: { type: 'string', description: 'The id of the child, from the family information.' },
      subject: { type: 'string', description: 'The subject as the child said it, e.g. "engelska", "matte".' },
      grade: { type: 'string', description: 'A, B, C, D, E or F.' },
    },
    required: ['member_id', 'subject', 'grade'],
    additionalProperties: false,
  },
  strict: true,
};

/**
 * A grade becomes a one-off chore ("🎓 Betyg i engelska: B") worth the grade's points, ticked for
 * the child and waiting for a grown-up's OK: the usual approval list and notification, and the
 * points count only once a grown-up confirms. `admin` creates the chore (wall screens can't add
 * chores); `call` ticks it as the asking device, so a kid's phone only reports its own grades.
 */
export async function reportGrade(
  call: ApiCall,
  admin: ApiCall | null,
  today: string,
  input: unknown,
  memberIds: string[],
  title: (subject: string, grade: string) => string,
): Promise<{ text: string; ticked?: { choreId: string; memberId: string; pending: boolean } }> {
  const i = (input ?? {}) as { member_id?: unknown; subject?: unknown; grade?: unknown };
  if (typeof i.member_id !== 'string' || !memberIds.includes(i.member_id)) return { text: 'Error: no such person.' };
  const subject = typeof i.subject === 'string' ? i.subject.trim().slice(0, 60) : '';
  if (!subject) return { text: 'Error: which subject?' };
  const grade = typeof i.grade === 'string' ? i.grade.trim().toUpperCase() : '';
  if (!(grade in GRADE_POINTS)) return { text: 'Error: grades go from A to F. Ask which grade it was.' };
  const points = GRADE_POINTS[grade];
  if (!points) return { text: 'No points for an F, and nothing was saved. Be kind and encouraging: it is fine to find a subject hard. Offer to help them practice now, give one concrete study tip, and suggest asking a teacher or a grown-up at home for help.' };
  if (!admin) return { text: 'Not saved: grades are not set up on this Kinwall. Still celebrate the grade.' };
  const made = await admin('POST', '/api/chores', { title: title(subject, grade), emoji: '🎓', memberId: i.member_id, dueDate: today, points, needsApproval: true });
  if (made.status !== 201) return { text: made.status === 403 ? 'Not saved: chores and points are turned off. Still celebrate the grade.' : 'Not saved: something went wrong. Still celebrate the grade.' };
  const choreId = made.json.id as string;
  const done = await call('POST', `/api/chores/${encodeURIComponent(choreId)}/complete`, { date: today, memberId: i.member_id });
  if (done.status !== 200) {
    await admin('DELETE', `/api/chores/${encodeURIComponent(choreId)}`);
    return { text: done.status === 403 ? "Not saved: this device belongs to someone else, so it can't report their grade." : 'Not saved: something went wrong. Still celebrate the grade.' };
  }
  const pending = !!done.json?.pending;
  return {
    text: pending
      ? `Saved: ${points} points for the ${grade}, once a grown-up confirms the grade.`
      : `Saved: ${points} points for the ${grade} are theirs now.`,
    ticked: { choreId, memberId: i.member_id, pending },
  };
}

export const WISH_REWARD: Anthropic.Beta.BetaTool = {
  name: 'wish_reward',
  description:
    "Put a child's own reward idea on the family's reward wish list, for the grown-ups to see and maybe add as a reward. Use it when a child says what they would like to earn or wish for as a reward, and you know who they are. idea: short, in their words (\"En ridlektion\", \"Bio med pappa\").",
  input_schema: {
    type: 'object',
    properties: {
      member_id: { type: 'string', description: 'The id of the child, from the family information.' },
      idea: { type: 'string', description: 'The wish, short.' },
    },
    required: ['member_id', 'idea'],
    additionalProperties: false,
  },
  strict: true,
};

/** One of the family's wish lists (a to-do list named `listName`: reward wishes, app wishes), made the
 *  first time a wish comes. */
export async function wishList(api: ApiCall, listName: string, create: boolean, emoji = '🎁'): Promise<string | null> {
  const lists = await api('GET', '/api/lists');
  const found = lists.status === 200 ? (lists.json as { id: string; name: string }[]).find((l) => l.name === listName) : undefined;
  if (found || !create) return found?.id ?? null;
  const made = await api('POST', '/api/lists', { name: listName, kind: 'todo', emoji });
  return made.status === 201 || made.status === 200 ? (made.json.id as string) : null;
}

/** Adds a child's wish ("Maya: En ridlektion") to the wish list, once; the answer Claude reads. */
export async function wishReward(api: ApiCall, input: unknown, members: { id: string; name: string }[], listName: string): Promise<string> {
  const i = (input ?? {}) as { member_id?: unknown; idea?: unknown };
  const who = members.find((m) => m.id === i.member_id);
  if (!who) return 'Error: no such person.';
  const idea = typeof i.idea === 'string' ? i.idea.trim().replace(/[.!]+$/, '').slice(0, 200) : '';
  if (!idea) return 'Error: what is the wish?';
  const listId = await wishList(api, listName, true);
  if (!listId) return 'Not saved: the wish list could not be made (lists may be turned off). Tell them to tell a grown-up instead.';
  const res = await api('POST', `/api/lists/${encodeURIComponent(listId)}/items?skipExisting=1`, { title: `${who.name}: ${idea}`, forMemberIds: [who.id] });
  if (res.status !== 201 && res.status !== 200) return 'Not saved: something went wrong. Tell them to tell a grown-up instead.';
  return `Saved on the reward wish list for the grown-ups: "${idea}". Tell them the grown-ups will see it and decide; no promises.`;
}

export const ADD_TO_LIST: Anthropic.Beta.BetaTool = {
  name: 'add_to_list',
  description:
    'Add things to one of the family\'s lists, usually the grocery list ("lägg till mjölk och bananer på inköpslistan", "vi behöver toapapper"). items: each thing on its own, short, as people write it on a list ("Mjölk", "2 paket smör"). list: the list\'s name if they said one (e.g. "Ikea"); empty means the grocery list.',
  input_schema: {
    type: 'object',
    properties: {
      items: { type: 'array', items: { type: 'string' } },
      list: { type: 'string', description: "The list's name, or empty for the grocery list." },
    },
    required: ['items', 'list'],
    additionalProperties: false,
  },
  strict: true,
};

type ListRow = { id: string; name: string; kind: string; catalog: string | null; isDefault?: boolean; archived: boolean };

/** No groceries list: a family's only shopping list is where groceries go (an "Inköpslista" made as a
 *  plain shopping list). With several, which one is meant isn't known. */
function shoppingOnly(lists: ListRow[]): ListRow | undefined {
  const shopping = lists.filter((l) => l.kind === 'shopping');
  return shopping.find((l) => l.isDefault) ?? (shopping.length === 1 ? shopping[0] : undefined);
}

/** Adds items to the named list, else the family's default grocery list; the answer Claude reads. */
export async function addToList(call: ApiCall, input: unknown): Promise<string> {
  const i = (input ?? {}) as { items?: unknown; list?: unknown };
  const items = (Array.isArray(i.items) ? i.items : []).filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 200)).filter(Boolean).slice(0, 20);
  if (!items.length) return 'Error: what should go on the list?';
  const res = await call('GET', '/api/lists');
  if (res.status !== 200) return 'Not added: the lists are turned off or out of reach on this screen.';
  const lists = (res.json as ListRow[]).filter((l) => !l.archived);
  const want = typeof i.list === 'string' ? i.list.trim().toLowerCase() : '';
  const groceries = lists.filter((l) => l.kind === 'shopping' && l.catalog === 'groceries');
  const list = want
    ? lists.find((l) => l.name.toLowerCase() === want) ?? lists.find((l) => l.name.toLowerCase().includes(want) || want.includes(l.name.toLowerCase()))
    : groceries.find((l) => l.isDefault) ?? groceries[0] ?? shoppingOnly(lists);
  if (!list) return want ? `Error: there is no list called "${i.list}". The lists are: ${lists.map((l) => l.name).join(', ')}.` : 'Error: there is no grocery list yet. A grown-up can make one in Lists.';
  const added = await call('POST', `/api/lists/${encodeURIComponent(list.id)}/items?skipExisting=1`, items.map((title) => ({ title })));
  if (added.status !== 201 && added.status !== 200) return `Not added: ${typeof added.json?.error === 'string' ? added.json.error.replace(/[.]+$/, '') : 'the list said no'}.`;
  const rows = added.json as { title: string; existing?: 'open' | 'reopened' }[];
  const fresh = rows.filter((r) => r.existing !== 'open').map((r) => r.title);
  const already = rows.filter((r) => r.existing === 'open').map((r) => r.title);
  return [fresh.length ? `Added to ${list.name}: ${fresh.join(', ')}.` : '', already.length ? `Already on ${list.name}: ${already.join(', ')}.` : ''].filter(Boolean).join(' ');
}

/** Feature wishes a day, for the whole family: a kid can't fill the wish list in one evening. */
export const IDEAS_PER_DAY = 5;
export const IDEA_LABEL = 'konrad-önskemål';

export const SUGGEST_FEATURE: Anthropic.Beta.BetaTool = {
  name: 'suggest_feature',
  description:
    "Send a wish for a new feature or change to the wall screen app itself (\"jag vill att väggen visar busstiderna\", \"kan du få en knapp för...\") to the family's wish list for the app, where a grown-up decides later whether it gets built. Not for rewards, chores, events or list items: those have their own tools. title: short, in the family's language. details: what they want and why, in a few sentences, with NO names, ages, addresses or other personal details (it may go to the app's developers). who: 'child' or 'grown-up', your best guess.",
  input_schema: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      details: { type: 'string' },
      who: { type: 'string', enum: ['child', 'grown-up'] },
    },
    required: ['title', 'details', 'who'],
    additionalProperties: false,
  },
  strict: true,
};

/** Where feature wishes go: a GitHub repository if one is set up (`ASSISTANT_IDEAS_REPO` with
 *  `GITHUB_ISSUES_TOKEN`), always the family's own app wish list (`listName`) otherwise. */
export type IdeasTo = { github: { token: string; repo: string } | null; api: ApiCall; listName: string };

const githubHeaders = (token: string) => ({ Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'kinwall-assistant' });

/** Is the repository private? A family's wishes never go on a public one, whatever is set up. */
async function privateRepo(token: string, repo: string): Promise<boolean> {
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}`, { headers: githubHeaders(token) });
    if (!res.ok) { console.error(`assistant: GitHub answered ${res.status} about the wishes' repository`); return false; }
    if ((await res.json() as { private?: unknown }).private === true) return true;
    console.error("assistant: ASSISTANT_IDEAS_REPO is public, so feature wishes go on the family's app wish list instead");
    return false;
  } catch {
    return false;
  }
}

/** Opens a GitHub issue for a feature wish; its number, or null when that didn't work. Never names anyone. */
async function openIssue(token: string, repo: string, title: string, details: string, who: string): Promise<number | null> {
  const body = `${details}\n\n---\nWished by: ${who}, by voice to the family's assistant. Nothing is built until a grown-up decides.`;
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
      method: 'POST',
      headers: { ...githubHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, body, labels: [IDEA_LABEL] }),
    });
    if (res.status === 201) return ((await res.json()) as { number: number }).number;
    console.error(`assistant: GitHub answered ${res.status} to a feature wish`);
  } catch { /* the wish list instead */ }
  return null;
}

/** Saves a feature wish: as an issue on a private repository when one is set up, else (or when GitHub
 *  fails) on the family's app wish list, once. The answer Claude reads. */
export async function suggestFeature(input: unknown, to: IdeasTo): Promise<string> {
  const i = (input ?? {}) as { title?: unknown; details?: unknown; who?: unknown };
  const title = typeof i.title === 'string' ? i.title.trim().replace(/[.!]+$/, '').slice(0, 120) : '';
  const details = typeof i.details === 'string' ? i.details.trim().slice(0, 2000) : '';
  if (!title) return 'Error: what is the wish?';
  const done = 'Tell them a grown-up will look at it and decide; never promise it will be built.';
  if (to.github && await privateRepo(to.github.token, to.github.repo)) {
    const n = await openIssue(to.github.token, to.github.repo, title, details, i.who === 'grown-up' ? 'a grown-up' : 'a child');
    if (n !== null) return `Sent as wish #${n}. ${done}`;
  }
  const listId = await wishList(to.api, to.listName, true, '💡');
  if (!listId) return 'Not saved: the wish list could not be made (lists may be turned off). Tell them to tell a grown-up instead.';
  const res = await to.api('POST', `/api/lists/${encodeURIComponent(listId)}/items?skipExisting=1`, { title, notes: details || null });
  if (res.status !== 201 && res.status !== 200) return 'Not saved: something went wrong. Tell them to tell a grown-up instead.';
  return `Saved on the app wish list for the grown-ups: "${title}". ${done}`;
}

/** The app's feature switches (Settings → Features), in plain words for Claude. */
export const FEATURES: Record<string, { name: string; what: string }> = {
  chores: { name: 'Chores and points', what: 'chores with points, rewards, the reward ladder, the sticker book, the leaderboard' },
  lists: { name: 'Lists', what: 'grocery, shopping, to-do and packing lists' },
  meals: { name: 'Meals', what: 'the meal plan, recipes, dinner on the board' },
  photos: { name: 'Photos', what: "family pictures, the board's picture card and the picture frame" },
  contacts: { name: 'Contacts', what: "the family's address book" },
  paint: { name: 'Paint', what: 'drawing on the screen' },
  notes: { name: 'Notes', what: 'comments on events and list items' },
  messages: { name: 'Family messages', what: "sending a message that pops up on the family's phones and screens" },
  trackersReading: { name: 'Reading', what: 'books being read and library books due back' },
  trackersMemories: { name: 'Memories', what: 'saving family memories and milestones' },
  trackersHealth: { name: 'Health', what: 'checkups, vaccines, measurements and medications (kept encrypted)' },
  newscast: { name: 'Newscast', what: "a short spoken summary of the family's day" },
  announcements: { name: 'Announcements', what: 'scheduled family messages shown on the board' },
  inbox: { name: 'Inbox', what: 'quick notes for grown-ups to sort later' },
  polls: { name: 'Polls', what: 'family votes ("pizza or tacos on Friday?")' },
  outings: { name: 'Outings', what: 'ideas and events for trips and activities nearby' },
  trips: { name: 'Trips', what: 'travel plans and packing' },
  upkeep: { name: 'Home upkeep', what: 'reminders for house and car maintenance' },
  school: { name: 'School', what: 'timetable, homework and tests' },
  checkIns: { name: 'Check-ins', what: 'how-are-you check-ins, daily goals, the energy battery, journals and insights' },
};

/** What is always there, whatever the switches: so a wish for one of these gets an answer, not an issue. */
export const ALWAYS_THERE =
  'the family calendar (with Google Calendar sync, events, birthdays, countdowns), the weather, live bus and train departures from the family’s stops (picked in Settings → General → Departures), Sonos music, Spotify (any artist or song on the speakers) and Philips Hue lights once a grown-up connects them (Settings → Calendars), timers (start, stop or ask about one by voice with the timer tool; they show on this screen and ring when done), the Night screen, the picture frame, every-other-week schedules and away days, board layouts (including the Family screen), notifications, games against you (chess, checkers, Othello, the card game vändtia and tic-tac-toe, under Activities; open one with open_game), picture explanations of how things work ("Hur funkar det?" under Activities; make a new one for someone’s age with make_explainer), and this voice assistant';

export const SET_FEATURE: Anthropic.Beta.BetaTool = {
  name: 'set_feature',
  description:
    "Turn one of the app's features on or off (the keys in parentheses in the family information). Only when a grown-up asks for it or agrees to it. It only works on a grown-up's own phone; on the wall screen it says so.",
  input_schema: {
    type: 'object',
    properties: {
      feature: { type: 'string', description: 'The feature key, e.g. polls.' },
      on: { type: 'boolean' },
    },
    required: ['feature', 'on'],
    additionalProperties: false,
  },
  strict: true,
};

/** Turns a feature switch on or off, leaving the rest as they are; the answer Claude reads. */
export async function setFeature(call: ApiCall, input: unknown): Promise<string> {
  const i = (input ?? {}) as { feature?: unknown; on?: unknown };
  const key = typeof i.feature === 'string' ? i.feature.trim() : '';
  const f = FEATURES[key];
  if (!f) return `Error: there is no feature called "${key}". The features are: ${Object.keys(FEATURES).join(', ')}.`;
  const on = i.on !== false;
  const current = await call('GET', '/api/settings');
  if (current.status !== 200) return 'Not changed: the settings could not be read.';
  if (current.json.features?.[key] === on) return `${f.name} is already ${on ? 'on' : 'off'}.`;
  const res = await call('PATCH', '/api/settings', { features: { ...current.json.features, [key]: on } });
  if (res.status === 200) return `${f.name} is now ${on ? 'on' : 'off'}${on ? `: ${f.what}. It shows in the menu after the app reloads` : ''}.`;
  if (res.status === 403) return `Not changed: only a grown-up's own phone can turn features on or off. They can say it to you there, or use Settings → Features.`;
  return 'Not changed: something went wrong.';
}

export const DEPARTURES: Anthropic.Beta.BetaTool = {
  name: 'departures',
  description:
    "The next buses and trains from the family's own stops, live from SL (Stockholm public transport). Use it when someone asks when the next bus or train leaves, whether they will make it, or if it is late. Answer with how many minutes are left and the clock time; say if one is late or cancelled.",
  input_schema: { type: 'object', properties: {}, additionalProperties: false },
  strict: true,
};

/** The departures for the voice assistant, through GET /api/departures as the asking device. */
export async function nextDepartures(call: ApiCall, tz: string, now = new Date()): Promise<string> {
  const r = await call('GET', '/api/departures');
  if (r.status !== 200) return "Error: the departures couldn't be fetched just now.";
  return departuresText(r.json as StopDepartures[], tz, now);
}

// Tidying the calendar: grown-ups' own devices only (routes/assistant.ts offers these two tools only
// there). review_calendar reads and points out what looks off; change_event changes one event, and
// only after the grown-up said yes to that change.

export const REVIEW_CALENDAR: Anthropic.Beta.BetaTool = {
  name: 'review_calendar',
  description:
    'Read the family calendar for a stretch of days (at most 60), with each event\'s id, and what looks untidy: doubles, clashes for the same person, unclear titles. Use it when a grown-up asks you to tidy up or look over the calendar. Then read out a short list of suggested changes and ask which ones to make.',
  input_schema: {
    type: 'object',
    properties: {
      from: { type: 'string', description: 'YYYY-MM-DD, first day.' },
      to: { type: 'string', description: 'YYYY-MM-DD, last day.' },
    },
    required: ['from', 'to'],
    additionalProperties: false,
  },
  strict: true,
};

export const CHANGE_EVENT: Anthropic.Beta.BetaTool = {
  name: 'change_event',
  description:
    "Change one calendar event by its id (from review_calendar): delete it, rename it (title), move it (date and/or start_time, end_time; the length stays unless end_time is given) or set its location. Only after the grown-up said yes to exactly this change in this conversation: set grown_up_said_yes then. Leave fields that don't apply empty. Repeating events can't be changed here.",
  input_schema: {
    type: 'object',
    properties: {
      event_id: { type: 'string' },
      action: { type: 'string', enum: ['delete', 'rename', 'move', 'set_location'] },
      grown_up_said_yes: { type: 'boolean' },
      title: { type: 'string' },
      date: { type: 'string', description: 'YYYY-MM-DD, or empty.' },
      start_time: { type: 'string', description: 'HH:MM, or empty.' },
      end_time: { type: 'string', description: 'HH:MM, or empty.' },
      location: { type: 'string' },
    },
    required: ['event_id', 'action', 'grown_up_said_yes', 'title', 'date', 'start_time', 'end_time', 'location'],
    additionalProperties: false,
  },
  strict: true,
};

type CalEvent = { id: string; title: string; start: string; end: string; allDay: boolean; location: string | null; memberIds: string[]; rrule: string | null; seriesId: string | null; readOnly: boolean };

/** An event's day and time in the family's time zone ("2026-12-14", "16:00"). */
function localParts(iso: string, tz: string): { date: string; time: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
const whenOf = (e: CalEvent, tz: string) => (e.allDay ? `${e.start.slice(0, 10)} all day` : `${localParts(e.start, tz).date} ${localParts(e.start, tz).time}–${localParts(e.end, tz).time}`);
const dayOf = (e: CalEvent, tz: string) => (e.allDay ? e.start.slice(0, 10) : localParts(e.start, tz).date);

/** The calendar for a stretch of days, and what looks untidy; the answer Claude reads. */
export async function reviewCalendar(call: ApiCall, tz: string, input: unknown, members: { id: string; name: string }[]): Promise<string> {
  const i = (input ?? {}) as { from?: unknown; to?: unknown };
  const from = typeof i.from === 'string' && DATE.test(i.from) ? i.from : '';
  const to = typeof i.to === 'string' && DATE.test(i.to) ? i.to : '';
  if (!from || !to || to < from) return 'Error: from and to must be YYYY-MM-DD, from first.';
  const end = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  if ((Date.parse(end) - Date.parse(from)) / 86_400_000 > 60) return 'Error: at most 60 days at a time.';
  const res = await call('GET', `/api/events?from=${from}&to=${end}`);
  if (res.status !== 200) return 'Error: the calendar could not be read.';
  const events = (res.json as CalEvent[]).filter((e) => !e.readOnly || true).sort((a, b) => a.start.localeCompare(b.start));
  if (!events.length) return 'Nothing on the calendar in those days.';
  const name = (id: string) => members.find((m) => m.id === id)?.name ?? '';
  const norm = (t: string) => t.trim().toLowerCase().replace(/\s+/g, ' ');
  const lines = events.slice(0, 80).map((e) => {
    const who = e.memberIds.map(name).filter(Boolean).join(', ');
    return `[${e.id}] ${whenOf(e, tz)} "${e.title.trim()}"${who ? ` (${who})` : ''}${e.location ? `, at ${e.location}` : ''}${e.rrule || e.seriesId ? ', repeats' : ''}${e.readOnly ? ', read-only' : ''}`;
  });
  const doubles: string[] = [];
  const twins = new Set<string>();
  for (let a = 0; a < events.length; a++) for (let b = a + 1; b < events.length; b++) {
    const x = events[a], y = events[b];
    if (x.start === y.start && x.allDay === y.allDay && norm(x.title) === norm(y.title)) {
      doubles.push(`"${x.title.trim()}" and "${y.title.trim()}" on ${whenOf(x, tz)} [${x.id}, ${y.id}]`);
      twins.add(`${x.id}|${y.id}`);
    }
  }
  const clashes: string[] = [];
  const timed = events.filter((e) => !e.allDay);
  for (let a = 0; a < timed.length; a++) for (let b = a + 1; b < timed.length; b++) {
    const x = timed[a], y = timed[b];
    if (twins.has(`${x.id}|${y.id}`) || y.start >= x.end || x.start >= y.end) continue;
    const both = x.memberIds.filter((m) => y.memberIds.includes(m)).map(name).filter(Boolean);
    if (both.length) clashes.push(`${both.join(', ')}: "${x.title.trim()}" (${whenOf(x, tz)}) and "${y.title.trim()}" (${whenOf(y, tz)})`);
  }
  const unclear = events.filter((e) => e.title.trim().length < 3 || !/\p{L}/u.test(e.title)).map((e) => `"${e.title.trim()}" on ${dayOf(e, tz)} [${e.id}]`);
  return [
    `Events${events.length > 80 ? ' (the first 80)' : ''}:`,
    ...lines,
    doubles.length ? `Doubles: ${doubles.join('; ')}.` : 'Doubles: none.',
    clashes.length ? `Clashes: ${clashes.slice(0, 10).join('; ')}.` : 'Clashes: none.',
    unclear.length ? `Unclear titles: ${unclear.join('; ')}.` : 'Unclear titles: none.',
    'Suggest the changes; change nothing before the grown-up says yes. Repeating and read-only events must be changed in the calendar itself.',
  ].join('\n');
}

/** Changes one event after a grown-up's yes; the answer Claude reads. */
export async function changeEvent(call: ApiCall, tz: string, input: unknown): Promise<string> {
  const i = (input ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof i[k] === 'string' ? (i[k] as string).trim() : '');
  if (i.grown_up_said_yes !== true) return 'Not changed: ask the grown-up first, and change it only after they say yes.';
  const id = str('event_id');
  const got = await call('GET', `/api/events/${encodeURIComponent(id)}`);
  if (got.status !== 200) return 'Error: no event with that id.';
  const e = got.json as CalEvent;
  if (e.readOnly) return `Not changed: "${e.title}" is on a read-only calendar.`;
  if (e.rrule || e.seriesId) return `Not changed: "${e.title}" repeats. Change it in the calendar itself, so the right ones change.`;
  const path = `/api/events/${encodeURIComponent(id)}`;
  const failed = (r: { status: number; json: any }) =>
    r.status === 403 ? 'Not changed: this device may not change that calendar.' : r.status === 502 ? 'Not changed: Google did not accept it right now. Try again later.' : `Not changed: ${typeof r.json?.error === 'string' ? r.json.error : 'something went wrong'}.`;
  const action = str('action');
  if (action === 'delete') {
    const r = await call('DELETE', path);
    return r.status === 200 ? `Deleted "${e.title.trim()}".` : failed(r);
  }
  if (action === 'rename') {
    const title = str('title').slice(0, 200);
    if (!title) return 'Error: the new title is empty.';
    const r = await call('PATCH', path, { title });
    return r.status === 200 ? `Renamed "${e.title.trim()}" to "${title}".` : failed(r);
  }
  if (action === 'set_location') {
    const location = str('location').slice(0, 200);
    const r = await call('PATCH', path, { location: location || null });
    return r.status === 200 ? `"${e.title.trim()}" is now at ${location || 'no place'}.` : failed(r);
  }
  if (action === 'move') {
    const date = str('date') || dayOf(e, tz);
    let times: { start: string; end: string; allDay: boolean } | null;
    if (e.allDay && !str('start_time')) {
      const days = Math.max(1, Math.round((Date.parse(e.end) - Date.parse(e.start)) / 86_400_000));
      times = DATE.test(date) ? { start: date, end: new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10), allDay: true } : null;
    } else {
      const startTime = str('start_time') || (e.allDay ? '' : localParts(e.start, tz).time);
      times = eventTimes(date, startTime, '', tz);
      if (times && !times.allDay) {
        const length = e.allDay ? 3_600_000 : Date.parse(e.end) - Date.parse(e.start);
        const endTime = str('end_time');
        const end = endTime ? eventTimes(date, startTime, endTime, tz)?.end : new Date(Date.parse(times.start) + length).toISOString();
        times = end ? { ...times, end } : null;
      }
    }
    if (!times) return 'Error: the date must be YYYY-MM-DD and times HH:MM.';
    const r = await call('PATCH', path, times);
    return r.status === 200 ? `Moved "${e.title.trim()}" to ${date}${times.allDay ? ' (all day)' : ` ${localParts(times.start, tz).time}`}.` : failed(r);
  }
  return 'Error: action must be delete, rename, move or set_location.';
}

export const LOG_REFUSAL: Anthropic.Beta.BetaTool = {
  name: 'log_refusal',
  description:
    "Note in the family's log that someone asked for something you may not do, above all giving, changing or taking away points, rewards or stickers. what: a few words, e.g. \"asked for 10 points\". It changes nothing.",
  input_schema: {
    type: 'object',
    properties: { what: { type: 'string' } },
    required: ['what'],
    additionalProperties: false,
  },
  strict: true,
};

/** Tools that only read: not worth a line in the log. */
const READ_ONLY = new Set(['review_calendar', 'departures']);

/** The log line for one tool call, or null when there's nothing to log (reading, a status check). */
export function logLine(tool: string, input: unknown, result: string): { action: string; detail: string } | null {
  if (READ_ONLY.has(tool)) return null;
  const i = (input ?? {}) as Record<string, unknown>;
  if ((tool === 'sonos' || tool === 'lights') && i.action === 'status') return null;
  if (tool === 'timer' && i.action === 'list') return null;
  if (tool === 'log_refusal') return { action: 'refused', detail: String(i.what ?? '').trim().slice(0, 300) || 'a request it may not do' };
  return { action: tool, detail: result.replace(/\s+/g, ' ').trim().slice(0, 300) };
}

/** A wall screen's hourly wake-word count (POST /api/assistant/wake-report). */
export const WakeReportSchema = z
  .object({
    woke: z.number().int().min(0).max(10_000),
    unclear: z.number().int().min(0).max(10_000).openapi({ description: 'The name was heard, but too unclearly for how far away this screen listens.' }),
    missed: z.number().int().min(0).max(10_000).openapi({ description: 'Something like a greeting or the name was heard, but not the wake word.' }),
    missedHello: z.number().int().min(0).max(10_000).default(0).openapi({ description: 'Of those missed, how many came right after a hello ("Hej …"), so were likely meant for the assistant.' }),
    missedName: z.number().int().min(0).max(10_000).default(0).openapi({ description: 'Of those missed, how many had the name in them (said in passing, not to the assistant).' }),
    own: z
      .object({ fired: z.number().int().min(0).max(10_000), agreed: z.number().int().min(0).max(10_000), alone: z.number().int().min(0).max(10_000), missed: z.number().int().min(0).max(10_000) })
      .optional()
      .openapi({ description: "The screen's own wake-phrase listener, beside the browser's (a test that only counts): how often it thought it heard the phrase, how many of those the browser also woke for, how many it heard alone, and how many of the browser's wakes it missed." }),
    phrases: z.number().int().min(0).max(100_000).optional().openapi({ description: 'How many phrases speech recognition wrote down at all: few while people talk means the microphone hears the room poorly.' }),
    listened: z.number().min(0).max(1).nullable().openapi({ description: 'The share of the time it meant to listen that it really was (Chrome stops and starts listening every few seconds); null when it did not mean to.' }),
    firstSoundMs: z.array(z.number().int().min(0).max(120_000)).max(200).default([]).openapi({ description: "For each call started by the wake word: how long from the wake word until the assistant's voice was heard." }),
    stepsMs: z
      .array(z.object({ askMs: z.number().int().min(0).max(120_000), connectMs: z.number().int().min(0).max(120_000), answerMs: z.number().int().min(0).max(120_000) }))
      .max(200)
      .default([])
      .openapi({ description: 'The same calls in three steps: until the question was said, connecting the call, and the voice’s own wait for its first word.' }),
    redials: z.number().int().min(0).max(10_000).default(0).openapi({ description: 'Calls that stayed silent and were dialed again.' }),
    didMs: z.array(z.number().int().min(0).max(120_000)).max(200).default([]).openapi({ description: 'For each call started by the wake word that changed the lights, music or TV: how long from the wake word until it was done.' }),
    starts: z
      .object({ hello: z.number().int().min(0).max(10_000), question: z.number().int().min(0).max(10_000), action: z.number().int().min(0).max(10_000) })
      .optional()
      .openapi({ description: 'How the calls the wake word started began: with only a hello, with a question, or with a request for the lights, music or TV (which the screen sends ahead while the call connects).' }),
    ahead: z
      .object({ did: z.number().int().min(0).max(10_000), nothing: z.number().int().min(0).max(10_000), error: z.number().int().min(0).max(10_000), failed: z.number().int().min(0).max(10_000) })
      .optional()
      .openapi({ description: 'How those requests sent ahead went: done, nothing for the helper to do, a tool that did not work, or no answer from the server.' }),
  })
  .openapi('AssistantWakeReport');

/** The log's line for a wake report, or null when there's nothing to say. Model-free, English. */
export function wakeReportLine(sent: z.input<typeof WakeReportSchema>): string | null {
  // An older screen leaves out what it doesn't count yet.
  const r = { ...sent, missedHello: sent.missedHello ?? 0, missedName: sent.missedName ?? 0, firstSoundMs: sent.firstSoundMs ?? [], stepsMs: sent.stepsMs ?? [], redials: sent.redials ?? 0, didMs: sent.didMs ?? [] };
  if (!r.woke && !r.unclear && !r.missed && !r.own?.fired && !r.own?.missed && r.listened === null && !r.firstSoundMs.length && !r.didMs.length && !r.redials) return null;
  const why = [r.missedHello ? `${r.missedHello} right after a hello` : '', r.missedName ? `${r.missedName} with the name in passing` : ''].filter(Boolean).join(', ');
  const parts = [`Last hour: woke ${r.woke}, too unclear ${r.unclear}, name not heard ${r.missed}${why ? ` (${why})` : ''}.`];
  if (r.phrases !== undefined) parts.push(`Heard ${r.phrases} phrase${r.phrases === 1 ? '' : 's'} in all.`);
  if (r.own && (r.own.fired || r.own.missed)) parts.push(`Own listener: heard it ${r.own.fired} time${r.own.fired === 1 ? '' : 's'} (${r.own.agreed} with the browser, ${r.own.alone} alone), missed ${r.own.missed} of the browser's.`);
  if (r.listened !== null) parts.push(`Listened ${Math.round(r.listened * 100)} % of the time.`);
  if (r.firstSoundMs.length) {
    const sorted = [...r.firstSoundMs].sort((a, b) => a - b);
    const mid = sorted[Math.floor(sorted.length / 2)];
    parts.push(`First sound ${(mid / 1000).toFixed(1)} s after the wake word (middle of ${sorted.length} call${sorted.length === 1 ? '' : 's'}).`);
  }
  const steps = r.stepsMs;
  if (steps.length) {
    const middle = (pick: (s: (typeof steps)[number]) => number) => {
      const v = steps.map(pick).sort((a, b) => a - b);
      return (v[Math.floor(v.length / 2)] / 1000).toFixed(1);
    };
    parts.push(`Steps: ${middle((s) => s.askMs)} s until the question was said, ${middle((s) => s.connectMs)} s to connect, ${middle((s) => s.answerMs)} s to the first word.`);
  }
  if (r.didMs.length) {
    const sorted = [...r.didMs].sort((a, b) => a - b);
    parts.push(`Did what was asked ${(sorted[Math.floor(sorted.length / 2)] / 1000).toFixed(1)} s after the wake word (middle of ${sorted.length} call${sorted.length === 1 ? '' : 's'}).`);
  }
  if (r.redials) parts.push(`${r.redials} call${r.redials === 1 ? '' : 's'} stayed silent and ${r.redials === 1 ? 'was' : 'were'} dialed again.`);
  const s = r.starts;
  if (s && s.hello + s.question + s.action) parts.push(`Calls from the wake word: ${s.hello} with only a hello, ${s.question} with a question, ${s.action} asking for the lights, music or TV.`);
  const a = r.ahead;
  if (a && a.did + a.nothing + a.error + a.failed) parts.push(`Sent ahead: ${a.did} done, ${a.nothing} with nothing to do, ${a.error} that did not work, ${a.failed} without an answer.`);
  return parts.join(' ');
}
