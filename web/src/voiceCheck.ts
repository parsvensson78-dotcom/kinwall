// What a voice check found (voiceId.ts whoIsTalking), in words: shown by the voice test in the
// assistant's settings (VoiceLearn.tsx) and under "What I heard just now".
import { lang, t } from './i18n.ts'
import { SAME_VOICE, type VoiceCheck } from './voiceId.ts'

const pct = (n: number) => new Intl.NumberFormat(lang(), { style: 'percent' }).format(n)
/** What a voice check found, in words: who, and how alike (the bar to count is SAME_VOICE). */
export function voiceCheckWords(c: VoiceCheck): string {
  if (!c.scores.length) return t('I hardly heard any talking ({seconds} s). Stand close and talk a little longer.', { seconds: new Intl.NumberFormat(lang(), { maximumFractionDigits: 1 }).format(c.talkedMs / 1000) })
  const best = c.scores[0]
  const others = c.scores.slice(1, 3).map(x => `${x.name} ${pct(x.score)}`).join(', ')
  const head = c.who
    ? t('Sounds like {name} ({score} alike).', { name: c.who, score: pct(best.score) })
    : t('No sure guess: closest is {name}, {score} alike (needs {bar}).', { name: best.name, score: pct(best.score), bar: pct(SAME_VOICE) })
  return others ? `${head} ${t('Others: {list}.', { list: others })}` : head
}
