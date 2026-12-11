// The voice assistant's lights (routes/assistant.ts): turn the family's Philips Hue lights on and
// off, dim them and start scenes, by room name. Goes through Kinwall's own API as the asking device
// (routes/hue.ts: the same checks and limits as a tap), and answers Claude in plain English.
import type Anthropic from '@anthropic-ai/sdk';
import { pickGroup, pickScene, type HueGroup, type HueScene } from './hue.ts';
import type { ApiCall } from './assistant-tools.ts';

export const LIGHTS: Anthropic.Beta.BetaTool = {
  name: 'lights',
  description:
    "Control the family's Philips Hue lights. action: status (which rooms have the lights on, and the scenes), on, off, brightness (set 1-100, or change it by delta, e.g. -20), scene (start one of the Hue scenes by name). room: the room or zone as the person said it (e.g. Köket, Vardagsrummet); \"alla\" or \"hela huset\" means every light. Leave room empty only if there is just one room. Use status first when you don't know the room or scene names.",
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['status', 'on', 'off', 'brightness', 'scene'] },
      room: { type: 'string', description: 'Room or zone name, "alla" for every light, or empty.' },
      brightness: { type: 'integer', description: 'For brightness: the new level, 1-100.' },
      delta: { type: 'integer', description: 'For brightness: change by this much, e.g. 20 or -20.' },
      scene: { type: 'string', description: "For scene: the scene's name, as close as you can." },
    },
    required: ['action'],
    additionalProperties: false,
  },
};

const describe = (g: HueGroup) => `${g.kind === 'home' ? 'All lights' : g.name}: ${g.on ? `on${g.brightness !== null ? `, ${g.brightness}%` : ''}` : 'off'}`;
const where = (g: HueGroup) => (g.kind === 'home' ? 'the whole home' : g.name);

/** Does what Claude asked with the lights; the answer Claude reads. */
export async function runLights(call: ApiCall, input: unknown): Promise<string> {
  const i = (input ?? {}) as { action?: string; room?: string; brightness?: number | null; delta?: number | null; scene?: string };
  const status = await call('GET', '/api/hue');
  if (status.status !== 200 || status.json?.state !== 'ready') return 'Error: the lights are not connected right now. A grown-up can connect Hue in Settings.';
  const groups = (status.json.groups ?? []) as HueGroup[];
  const scenes = (status.json.scenes ?? []) as HueScene[];
  if (!groups.length) return 'Error: Hue did not answer, or there are no rooms. Try again in a moment.';
  const rooms = groups.filter((g) => g.kind !== 'home');
  const roomNames = rooms.map((g) => g.name).join(', ');
  if (i.action === 'status') {
    return `Lights: ${groups.map(describe).join('; ')}.${scenes.length ? ` Scenes: ${scenes.slice(0, 40).map((s) => `${s.name} (${groups.find((g) => g.id === s.groupId)?.name ?? 'no room'})`).join(', ')}.` : ''}`;
  }
  const group = i.room?.trim() ? pickGroup(groups, i.room) : rooms.length === 1 ? rooms[0] : null;
  if (i.action === 'scene') {
    const scene = i.scene ? pickScene(scenes, i.scene, group?.id) ?? (group ? null : pickScene(scenes, i.scene)) : null;
    if (!scene) return `Error: no scene called that${group ? ` in ${group.name}` : ''}. The scenes are: ${(group ? scenes.filter((s) => s.groupId === group.id) : scenes).slice(0, 40).map((s) => s.name).join(', ') || 'none'}.`;
    const res = await call('POST', `/api/hue/scenes/${encodeURIComponent(scene.id)}`);
    if (res.status < 300) return `Started the scene ${scene.name}${scene.groupId ? ` in ${groups.find((g) => g.id === scene.groupId)?.name ?? 'its room'}` : ''}.`;
    return failed(res);
  }
  if (!group) return `Error: which room? The rooms are: ${roomNames}${groups.some((g) => g.kind === 'home') ? ', or every light' : ''}.`;
  const path = `/api/hue/groups/${encodeURIComponent(group.id)}`;
  let res: { status: number; json: any };
  switch (i.action) {
    case 'on': case 'off':
      res = await call('PUT', path, { on: i.action === 'on' });
      if (res.status < 300) return `The lights in ${where(group)} are now ${i.action}.`;
      break;
    case 'brightness': {
      const now = group.on ? group.brightness ?? 100 : 0;
      const target = typeof i.brightness === 'number' ? i.brightness : typeof i.delta === 'number' ? now + i.delta : null;
      if (target === null) return 'Error: say how bright, or how much brighter or darker.';
      if (target <= 0) {
        res = await call('PUT', path, { on: false });
        if (res.status < 300) return `The lights in ${where(group)} are now off.`;
        break;
      }
      const level = Math.max(1, Math.min(100, Math.round(target)));
      res = await call('PUT', path, { brightness: level });
      if (res.status < 300) return `The lights in ${where(group)} are now at ${level}%.`;
      break;
    }
    default:
      return 'Error: unknown action.';
  }
  return failed(res);
}

function failed(res: { status: number; json: any }): string {
  if (res.status === 429) return 'Error: too many light changes in the last hour. Try again later.';
  return `Error: Hue said no (${typeof res.json?.error === 'string' ? res.json.error : res.status}).`;
}
