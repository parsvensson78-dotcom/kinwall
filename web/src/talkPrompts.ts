// What the browser itself tells the talking-mode model. Model-facing, so English and not translated.

/** Woken without a question: only a hello, then wait (no news about the day). */
export const GREETING_NOTE = 'The call just started. Say only a short hello and ask what they want help with, in one short sentence. Nothing about the day, the calendar or the weather. Then wait. If they are already talking, skip the hello: let them finish and answer what they said.'

/** Who is probably talking, from their voice on this screen (voiceId.ts). Quiet context, not news. */
export const speakerNote = (name: string) =>
  `The person talking is probably ${name} (recognized by their voice on this screen). Use it when it matters, such as ticking off their chores, without remarking on it. If they ask whether you know who they are, say who you think it is. If they say they are someone else, believe them.`

/** The screen did a task the voice said it would do but never handed over: music or the TV started. */
export const TASK_DONE_QUIET = (output: string) => `Done (the screen did it for you): ${output} Say nothing more about it.`

/** The same, when how it went is worth saying (it failed, or it's something to confirm). */
export const taskDoneNote = (output: string) => `You did not hand that over, so the screen did it. Result: ${output} Now tell them in one short sentence how it went, in their language.`

/** A late hand-over of what the screen just did: not done twice. */
export const TASK_ALREADY_DONE = (output: string) => `Already done a moment ago: ${output}`

/** The screen did what they asked as the call started (the lights, music or TV): the voice is told,
 *  so it doesn't hand it over again. `quiet`: music or the TV started, so little needs saying. */
export const earlyDoneNote = (output: string, quiet: boolean) => quiet
  ? `The screen already did what they asked: ${output} Do not hand it over. Say at most one short sentence about it, then nothing more.`
  : `The screen already did what they asked: ${output} Do not hand it over. Tell them in a few words that it is done, in their language, unless you already have.`
