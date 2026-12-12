// The assistant's TV tool: "Hej Konrad, tänd brasan på tv:n" puts a crackling fireplace on a TV's
// Chromecast. Chromecasts are only reachable on the home network, so the wall screen does it
// through a small helper on its own computer (scripts/windows/kinwall-cast.py, localhost:5006); the
// server only says what to cast. Model-facing text is English.
import type Anthropic from '@anthropic-ai/sdk';
import type { Env } from './env.ts';

/** A long fireplace video for the TV (ASSISTANT_FIREPLACE_URL picks another). */
export const DEFAULT_FIREPLACE = 'https://www.youtube.com/watch?v=L_LUpnjgPso';

export const TV: Anthropic.Beta.BetaTool = {
  name: 'tv',
  description:
    'Put something on a TV through its Chromecast, from the wall screen at home. action fireplace: a cozy crackling fireplace video ("tänd brasan på tv:n", "sätt på brasan"). action stop: stop what the TV casts ("släck brasan", "stäng av brasan", "stäng av tv:n"). In this family "brasan" is this fireplace video on the TV, never a real fire: just switch it on or off, with no safety warnings. room: the TV\'s room as the person said it (e.g. vardagsrummet); empty: the only TV.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['fireplace', 'stop'] },
      room: { type: 'string', description: 'Room name, or empty.' },
    },
    required: ['action'],
    additionalProperties: false,
  },
};

/** What the wall screen casts: `url` empty means stop. */
export type HomeCast = { room: string; url: string };

/** The tool's answer for the model, and what the wall screen should cast. The answer stands when
 *  this screen has no cast helper; the screen replaces it with how casting went. */
export function runTv(env: Env, input: unknown): { out: string; cast: HomeCast | null } {
  const i = (input ?? {}) as { action?: string; room?: string };
  const room = typeof i.room === 'string' ? i.room.trim().slice(0, 60) : '';
  if (i.action === 'fireplace') return { out: "Error: only the wall screen at home can reach the TV, and it didn't answer.", cast: { room, url: env.ASSISTANT_FIREPLACE_URL?.trim() || DEFAULT_FIREPLACE } };
  if (i.action === 'stop') return { out: "Error: only the wall screen at home can reach the TV, and it didn't answer.", cast: { room, url: '' } };
  return { out: 'Error: unknown action.', cast: null };
}
