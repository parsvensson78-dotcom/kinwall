// What both the server and the screen tell the assistant's voice, written once. The web app re-exports
// this file (web/src/talkPrompts.ts) and the Docker web stage copies it in, so it imports nothing.
// Model-facing, so English and not translated; only who is talking has a Swedish form too, for a
// GPT-Live call whose own instructions are in Swedish (assistant-live-sv.ts).

/** Woken without a question: only a hello, then wait (no news about the day). Sent as the call's
 *  first note: by the server for GPT-Live, by the screen for the older realtime voice. */
export const GREETING_NOTE = 'The call just started. Say only a short hello and ask what they want help with, in one short sentence. Nothing about the day, the calendar or the weather. Then wait. If they are already talking, skip the hello: let them finish and answer what they said.';

/** Who is probably talking, recognized by voice on the screen (web/src/voiceId.ts): in the call's
 *  instructions when known at the start, told mid-call when found out later. Quiet context, not news. */
export const speakerNote = (name: string, lang?: string) => lang === 'sv'
  ? `Den som pratar är troligen ${name} (igenkänd på rösten av den här skärmen). Använd det när det spelar roll, till exempel för att bocka av just deras sysslor, utan att kommentera det. Om de frågar om du vet vem de är säger du vem du tror att det är. Om de säger att de är någon annan tror du på dem.`
  : `The person talking is probably ${name} (recognized by their voice on this screen). Use it when it matters, such as ticking off their chores, without remarking on it. If they ask whether you know who they are, say who you think it is. If they say they are someone else, believe them.`;

/** Someone else took over mid-call, recognized by voice: from now on it's them, until told otherwise. */
export const newSpeakerNote = (name: string, before: string, lang?: string) => lang === 'sv'
  ? `Nu pratar troligen ${name}, inte ${before} (igenkänd på rösten av den här skärmen). Det som sägs nu kommer från ${name}: svara ${name}, och bocka av ${name}s sysslor, inte ${before}s. Frågar någon vem som pratar nu säger du ${name}. Om de säger att de är någon annan tror du på dem.`
  : `Now ${name} is probably talking, not ${before} (recognized by their voice on this screen). What is said now comes from ${name}: answer ${name}, and tick off ${name}'s chores, not ${before}'s. If someone asks who is talking now, say ${name}. If they say they are someone else, believe them.`;

/** Someone the screen doesn't know took over (or a voice it can't place): not the one before. */
export const otherSpeakerNote = (before: string, lang?: string) => lang === 'sv'
  ? `Nu pratar troligen någon annan än ${before} (rösten låter inte som ${before}s, men den här skärmen vet inte vems den är). Utgå inte från att det är ${before}. Om det spelar roll, som för sysslor och poäng, eller om de frågar om du vet vem de är: fråga kort vem det är som pratar.`
  : `Someone other than ${before} is probably talking now (the voice doesn't sound like ${before}'s, but this screen doesn't know whose it is). Don't assume it is ${before}. If it matters, such as for chores and points, or if they ask whether you know who they are: briefly ask who is talking.`;

/** Music or the TV: no asking first. `act` is how this voice gets it done: its own tools (realtime) or
 *  handing it to the helper (GPT-Live). */
export const musicRule = (act: string) =>
  `Music or the TV: never ask whether you should; ${act}, with one short sentence of what you are putting on ("Okej, jag drar igång The Beatles i köket."). Once it plays, say nothing more.`;

/** "Brasan" is a video, so no safety talk. `act` as for musicRule. */
export const fireplaceRule = (act: string) =>
  `"Brasan" (tänd/släck brasan) is the fireplace video on the TV, never a real fire: ${act}, with no safety warnings.`;
