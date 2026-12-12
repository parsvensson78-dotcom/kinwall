// The assistant's timer tool: "Konrad, sätt en timer på tio minuter för pastan". Timers live on the
// screen that asked (web/src/timers.ts), so the server only checks what was asked and passes it on;
// the screen starts, stops or reads them (web/src/timerVoice.ts) and answers the model itself.
// Model-facing text is English.
import type Anthropic from '@anthropic-ai/sdk';

export const TIMER: Anthropic.Beta.BetaTool = {
  name: 'timer',
  description:
    'Timers on this screen, like a kitchen timer ("sätt en timer på tio minuter för pastan", "hur länge är det kvar på äggen?", "stäng av timern"). action start: how long (minutes and/or seconds) and label, a word or two for what it is for in their own words ("pasta"), or empty. action stop: label of the one to stop; empty for the one that is ringing or the only one; "all" for all of them. action list: what is running and how long is left. Several can run at once. The screen shows them big, rings when one is done and keeps ringing until someone says stop. Start it straight away; say one short sentence and nothing more.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['start', 'stop', 'list'] },
      minutes: { type: 'number', description: 'start: minutes (with seconds, they add up).' },
      seconds: { type: 'number', description: 'start: seconds.' },
      label: { type: 'string', description: 'What it is for ("pasta"), or for stop which one ("all" for every timer).' },
    },
    required: ['action'],
    additionalProperties: false,
  },
};

/** What the screen should do with its timers. */
export type TimerCommand = { action: 'start' | 'stop' | 'list'; seconds?: number; label?: string };

const MAX_SECONDS = 24 * 60 * 60;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() ? Number(v.replace(',', '.')) : 0);

/** The tool's answer for the model (stands only when the screen can't answer itself), and what the screen should do. */
export function runTimer(input: unknown): { out: string; timer: TimerCommand | null } {
  const i = (input ?? {}) as { action?: unknown; minutes?: unknown; seconds?: unknown; label?: unknown };
  const label = typeof i.label === 'string' ? i.label.trim().slice(0, 40) : '';
  if (i.action === 'list') return { out: 'Asked the screen for its timers: they show at the top of the screen.', timer: { action: 'list' } };
  if (i.action === 'stop') return { out: `Stopped the ${label || 'ringing'} timer on the screen.`, timer: { action: 'stop', label } };
  if (i.action !== 'start') return { out: 'Error: the timer actions are start, stop and list.', timer: null };
  const seconds = Math.round(num(i.minutes) * 60 + num(i.seconds));
  if (!(seconds > 0)) return { out: 'Error: say how long the timer should be (minutes or seconds).', timer: null };
  if (seconds > MAX_SECONDS) return { out: 'Error: a timer can be at most 24 hours.', timer: null };
  return { out: `Started a timer on the screen${label ? ` for ${label}` : ''}: ${seconds % 60 ? `${seconds} seconds` : `${seconds / 60} minutes`}.`, timer: { action: 'start', seconds, label } };
}
