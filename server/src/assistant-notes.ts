// What both the server and the screen tell the assistant's voice, written once. The web app re-exports
// this file (web/src/talkPrompts.ts) and the Docker web stage copies it in, so it imports nothing.
// Model-facing, so English and not translated; only who is talking has a Swedish form too, for a
// GPT-Live call whose own instructions are in Swedish (assistant-live-sv.ts).

/** Woken without a question: the screen's soft tone says it's listening, so the voice stays quiet until
 *  they have talked (a spoken hello came just as they started, and they talked over each other). Sent
 *  as the call's first note: by the server for GPT-Live, by the screen for the older realtime voice. */
export const LISTEN_NOTE = 'The call just started, and a tone on the screen told them you are listening. Say nothing yet: no hello, no question, no sound. Wait in silence until they have said something and finished, then answer that straight away, without a hello first.';

/** What they said after the wake word, before the tone: the call is dialed as the wake word is heard
 *  and never heard it itself, so it's told as the talk opens (web/src/talkMode.ts tellBefore). */
export const saidBeforeNote = (text: string, lang?: string) => lang === 'sv'
  ? `Innan tonen hördes sa de redan det här till dig, från början: ”${text}”. Det är nedskrivet av en taligenkänning, så något ord kan vara fel: förstå det utifrån vad som låter likt och passar här hemma, och fråga kort bara om det inte går att förstå. Ta det precis som om du hade hört dem säga det: svara nu, eller lämna över uppgiften, utan att hälsa först. Om de fortfarande pratar låter du dem prata klart och svarar på allt.`
  : `Before the tone they had already said this to you, from the start: “${text}”. Speech recognition wrote it down, so a word may be wrong: understand it from what sounds alike and fits at home, and ask briefly only if it can't be understood. Take it just as if you had heard them say it: answer now, or hand the task over, without a hello first. If they are still talking, let them finish and answer all of it.`;

/** Who is probably talking, recognized by voice on the screen (web/src/voiceId.ts): in the call's
 *  instructions when known at the start, told mid-call when found out later. Quiet context, not news. */
export const speakerNote = (name: string, lang?: string) => lang === 'sv'
  ? `Den som pratar är troligen ${name} (igenkänd på rösten av den här skärmen). Använd det när det spelar roll, till exempel för att bocka av just deras sysslor, utan att kommentera det eller upprepa namnet. Om de frågar om du vet vem de är säger du vem du tror att det är. Om de säger att de är någon annan tror du på dem.`
  : `The person talking is probably ${name} (recognized by their voice on this screen). Use it when it matters, such as ticking off their chores, without remarking on it or repeating the name. If they ask whether you know who they are, say who you think it is. If they say they are someone else, believe them.`;

/** Someone else took over mid-call, recognized by voice: from now on it's them, until told otherwise. */
export const newSpeakerNote = (name: string, before: string, lang?: string) => lang === 'sv'
  ? `Nu pratar troligen ${name}, inte ${before} (igenkänd på rösten av den här skärmen). Det som sägs nu kommer från ${name}: svara ${name}, och bocka av ${name}s sysslor, inte ${before}s. Frågar någon vem som pratar nu säger du ${name}. Om de säger att de är någon annan tror du på dem.`
  : `Now ${name} is probably talking, not ${before} (recognized by their voice on this screen). What is said now comes from ${name}: answer ${name}, and tick off ${name}'s chores, not ${before}'s. If someone asks who is talking now, say ${name}. If they say they are someone else, believe them.`;

/** Someone the screen doesn't know took over (or a voice it can't place): not the one before. */
export const otherSpeakerNote = (before: string, lang?: string) => lang === 'sv'
  ? `Nu pratar troligen någon annan än ${before} (rösten låter inte som ${before}s, men den här skärmen vet inte vems den är). Utgå inte från att det är ${before}. Om det spelar roll, som för sysslor och poäng, eller om de frågar om du vet vem de är: fråga kort vem det är som pratar.`
  : `Someone other than ${before} is probably talking now (the voice doesn't sound like ${before}'s, but this screen doesn't know whose it is). Don't assume it is ${before}. If it matters, such as for chores and points, or if they ask whether you know who they are: briefly ask who is talking.`;

/** The voice is a little like someone's, not surely theirs (web/src/whoTalks.ts): a friend may sound the same. */
export const maybeSpeakerNote = (name: string, lang?: string) => lang === 'sv'
  ? `Rösten påminner om ${name}s, men skärmen är inte säker: det kan lika gärna vara någon annan, som en kompis på besök. Säg inte namnet ${name} och fråga inte om det, svara bara på det de säger. Bocka inte av något åt ${name} utan att de själva har sagt vem de är; bara då frågar du vem det är. Frågar de om du vet vem de är säger du att du gissar på ${name} men är osäker.`
  : `The voice is a little like ${name}'s, but the screen isn't sure: it could just as well be someone else, such as a friend visiting. Don't say the name ${name} or ask about it, just answer what they say. Don't tick anything off for ${name} unless they said who they are themselves; only then ask who it is. If they ask whether you know who they are, say your guess is ${name} but you're not sure.`;

/** They said they aren't who the screen thought: that name is done with for the rest of the call. */
export const notSpeakerNote = (name: string, lang?: string) => lang === 'sv'
  ? `Den som pratar har sagt att det inte är ${name}. Kalla dem inte ${name}, och föreslå eller fråga inte om ${name} igen i det här samtalet. Det kan vara en kompis på besök; du behöver inte fråga vem.`
  : `The person talking said they are not ${name}. Don't call them ${name}, and don't suggest or ask about ${name} again in this conversation. It may be a friend visiting; you don't need to ask who.`;

/** Music or the TV: no asking first. `act` is how this voice gets it done: its own tools (realtime) or
 *  handing it to the helper (GPT-Live). */
export const musicRule = (act: string) =>
  `Music or the TV: never ask whether you should; ${act}, with one short sentence of what you are putting on ("Okej, jag drar igång The Beatles i köket."). Once it plays, say nothing more.`;

/** "Brasan" is a video, so no safety talk. `act` as for musicRule. */
export const fireplaceRule = (act: string) =>
  `"Brasan" (tänd/släck brasan) is the fireplace video on the TV, never a real fire: ${act}, with no safety warnings.`;
