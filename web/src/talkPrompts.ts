// What the browser itself tells the talking-mode model. Model-facing, so English and not translated.
// How a call opens and who is talking are the same words the server uses, written once there.
export { LISTEN_NOTE, maybeSpeakerNote, newSpeakerNote, notSpeakerNote, otherSpeakerNote, saidBeforeNote, speakerNote } from '../../server/src/assistant-notes.ts'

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
