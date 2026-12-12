// What the browser itself tells the talking-mode model. Model-facing, so English and not translated.

/** Woken without a question: only a hello, then wait (no news about the day). */
export const GREETING_NOTE = 'The call just started. Say only a short hello and ask what they want help with, in one short sentence. Nothing about the day, the calendar or the weather. Then wait.'

/** Who is probably talking, from their voice on this screen (voiceId.ts). Quiet context, not news. */
export const speakerNote = (name: string) =>
  `The person talking is probably ${name} (recognized by their voice on this screen). Use it when it matters, such as ticking off their chores, without remarking on it. If they say they are someone else, believe them.`
