// The assistant's game tool: "Konrad, jag vill spela schack" opens chess, checkers, vändtia or tic-tac-toe on the
// screen (Activities, Games) for the child who asked. The server only says what to open; the screen
// that asked opens it. Model-facing text is English.
import type Anthropic from '@anthropic-ai/sdk';

export const GAMES = ['chess', 'checkers', 'cards', 'ttt', 'othello'] as const;
export type GameName = (typeof GAMES)[number];

export const OPEN_GAME: Anthropic.Beta.BetaTool = {
  name: 'open_game',
  description:
    'Open a game on this screen to play against you. game chess ("schack"), checkers ("dam"), othello ("otello", reversi), cards (the card game "vändtia") or ttt (tic-tac-toe, "tre i rad"). member_id: who wants to play, the person talking, from family_information (their id, or their name). Leave it empty only when you really don\'t know who it is: the screen then asks them to tap their name. Open it straight away when someone asks to play; say one short, happy sentence and nothing more.',
  input_schema: {
    type: 'object',
    properties: {
      game: { type: 'string', enum: [...GAMES] },
      member_id: { type: 'string', description: 'Who plays: a member id (or name) from family_information, or empty.' },
    },
    required: ['game'],
    additionalProperties: false,
  },
};

/** What the screen should open: the game, and who plays (null: the screen asks who). */
export type OpenGame = { game: GameName; memberId: string | null };

const GAME_NAMES: Record<GameName, string> = { chess: 'chess', checkers: 'checkers', cards: 'vändtia', ttt: 'tic-tac-toe', othello: 'Othello' };

/** The tool's answer for the model, and what the screen should open. */
export function openGame(input: unknown, members: { id: string; name: string }[]): { out: string; open: OpenGame | null } {
  const i = (input ?? {}) as { game?: unknown; member_id?: unknown };
  const game = GAMES.find((g) => g === i.game);
  if (!game) return { out: 'Error: unknown game. The games are chess, checkers, othello, cards (vändtia) and ttt (tic-tac-toe).', open: null };
  const said = typeof i.member_id === 'string' ? i.member_id.trim().toLowerCase() : '';
  const who = said ? (members.find((m) => m.id === i.member_id) ?? members.find((m) => m.name.trim().toLowerCase() === said)) : undefined;
  if (!who) return { out: `Opened the games on the screen: ask them to tap their name, then ${GAME_NAMES[game]}.`, open: { game, memberId: null } };
  return { out: `Opened ${GAME_NAMES[game]} for ${who.name} on the screen.`, open: { game, memberId: who.id } };
}
