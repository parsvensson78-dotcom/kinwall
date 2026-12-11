// What the voice assistant (routes/assistant.ts) can do besides talk: tick off a chore, and play,
// pause or turn the music up and down on the family's Sonos. Each one goes through Kinwall's own
// API as the asking device (the same checks and limits as a tap), and answers Claude in plain
// English (model-facing, like MCP's text: AGENTS.md).
import type Anthropic from '@anthropic-ai/sdk';
import { pickRoom, roomKey, type SonosFavorite, type SonosRoom } from './sonos.ts';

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
    "Control the family's Sonos speakers. action: status (what plays where, and the favorites), play, pause, next, previous, volume (set volume 0-60, or change it by delta, e.g. -10), mute, unmute, favorite (play one of the Sonos favorites by name). room: the room's name as the person said it (e.g. Köket, Vardagsrummet); leave it empty to use the only room or the one that is playing. Use status first when you don't know the room or favorite names.",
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
