// The voice assistant's Spotify tool: "spela The Beatles i köket" finds the music on Spotify and
// starts it on that room's speaker through Spotify Connect (spotify.ts). Volume and the Sonos
// favorites stay with the sonos tool.
import type Anthropic from '@anthropic-ai/sdk';
import type { Env } from './env.ts';
import { SpotifyError, SpotifyNotConnected, SpotifyReconnect, homePlayable, spotifyControl, spotifyPlay, type SpotifyKind } from './spotify.ts';

/** Music for the screen to start on a Sonos speaker through the home network (Spotify's Web API
 *  can't reach Sonos). The talking-mode browser does it when this screen has the home speaker helper. */
export type HomePlay = { room: string; uri: string; kind: string; name: string; by: string | null };

export const SPOTIFY: Anthropic.Beta.BetaTool = {
  name: 'spotify',
  description:
    "Play music from Spotify on the family's speakers: any artist, album, playlist or song (\"spela The Beatles\", \"spela Frost-låtarna\", \"lugn musik till middagen\"). action play: query is what to search for, in words Spotify understands (an artist's or song's name, or a mood like \"barnlåtar\" or \"lugn jazz\"); kind narrows it (artist, album, playlist, track; leave empty to let Spotify pick, an artist first). room: the room as the person said it (e.g. köket); empty: the speaker that is playing. pause, next and previous: on a Sonos speaker use the sonos tool if it is there (Spotify can't reach Sonos, not even music it started there); here they work on other speakers that play Spotify. For volume, use the sonos tool if it is there. Use this tool first for any \"spela X\", also in Sonos rooms: a wall screen at home starts it on the Sonos speaker itself. Only if it answers with an error, fall back to a Sonos favorite.",
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['play', 'pause', 'next', 'previous'] },
      query: { type: 'string', description: 'For play: what to search for.' },
      kind: { type: 'string', enum: ['artist', 'album', 'playlist', 'track', ''], description: 'For play: what kind of thing, or empty.' },
      room: { type: 'string', description: 'Room name, or empty.' },
    },
    required: ['action'],
    additionalProperties: false,
  },
};

const KINDS = new Set(['artist', 'album', 'playlist', 'track']);
const SPEAKERS = 'no such speaker; speakers: ';
const UNREACHED = "Error: Spotify can't reach that speaker";

/** Pausing or skipping on a speaker Spotify can't reach (Sonos never shows up for it, not even music
 *  Spotify started there): the sonos tool does the same at once, rather than the model trying again
 *  after reading the error, which the family hears as seconds of waiting. */
export function sonosTakesOver(input: unknown, output: string): boolean {
  const action = (input as { action?: unknown } | null)?.action;
  return (action === 'pause' || action === 'next' || action === 'previous') && output.startsWith(UNREACHED);
}

/** Does what the tool asks and says how it went, in words for the model. */
export async function runSpotify(env: Env, input: unknown, wake?: (room: string) => Promise<boolean>, pause?: (ms: number) => Promise<void>, onHome?: (play: HomePlay) => void): Promise<string> {
  const i = (input ?? {}) as { action?: string; query?: string; kind?: string; room?: string };
  const room = typeof i.room === 'string' && i.room.trim() ? i.room.trim() : undefined;
  try {
    if (i.action === 'play') {
      const query = typeof i.query === 'string' ? i.query.trim().slice(0, 200) : '';
      if (!query) return 'Error: say what to play.';
      const kind = KINDS.has(i.kind ?? '') ? (i.kind as SpotifyKind) : undefined;
      const { found, device } = await spotifyPlay(env, { query, kind, room, wake, pause });
      const by = found.by && found.kind !== 'artist' ? ' by ' + found.by : '';
      return 'Playing ' + found.kind + ' "' + found.name + '"' + by + ' on ' + device.name + '.';
    }
    if (i.action === 'pause' || i.action === 'next' || i.action === 'previous') {
      const device = await spotifyControl(env, i.action, room);
      return `Done: ${i.action} on ${device.name}.`;
    }
    return 'Error: unknown action.';
  } catch (err) {
    if (err instanceof SpotifyNotConnected) return 'Error: Spotify is not connected. A grown-up can connect it in Settings.';
    if (err instanceof SpotifyReconnect) return 'Error: Spotify needs a grown-up to connect it again in Settings.';
    if (err instanceof SpotifyError) {
      if (err.reason === 'nothing found') return 'Error: Spotify found nothing for that. Ask them to say it another way.';
      if (err.status === 404 && err.reason.startsWith('no such speaker') && err.found && onHome) {
        const music = await homePlayable(env, err.found).catch(() => err.found!);
        onHome({ room: room ?? '', uri: music.uri, kind: music.kind, name: music.name, by: music.by });
      }
      if (err.status === 404 && err.reason.startsWith('no such speaker')) {
        const seen = err.reason.startsWith(SPEAKERS) ? err.reason.slice(SPEAKERS.length) || 'none' : 'none';
        return UNREACHED + ' (Spotify sees: ' + seen + '). If they meant one of those, call play again with its name as room. ' +
          'A Google or Nest speaker shows up for Spotify only while something already plays on it: if that is the one, say someone starts Spotify on it once from a phone, and then you can take over. ' +
          'Spotify doesn\'t let apps start music on Sonos speakers: for a Sonos room, if the sonos tool is there, call it now with action favorite and the favorite closest to what they asked (use status to see the favorites); if none fits, name a few favorites and say a grown-up can add more by tapping the heart on music in the Sonos app.';
      }
      if (err.status === 403) return 'Error: Spotify said no. Playing on speakers needs Spotify Premium.';
      if (err.status === 404) return UNREACHED + '. Ask them to start it once from the Spotify app.';
      return "Error: Spotify didn't answer just now. Try again in a moment.";
    }
    throw err;
  }
}
