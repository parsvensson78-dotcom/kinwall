// Demo build: the voice assistant answers from a few canned replies (no server, no Claude).
import type { AssistantAnswer, AssistantStatus } from './api.ts'

export const mockAssistantStatus = (): Promise<AssistantStatus> => Promise.resolve({ enabled: true, left: 100, name: 'Bengt', wakeWords: ['Hej Bengt', 'Hej Bengan'] })

export function mockAssistantAnswer(question: string): Promise<AssistantAnswer> {
  const q = question.toLowerCase()
  const answer = /mat|middag|dinner|eat/.test(q) ? 'Ikväll blir det tacos. Mums!'
    : /väder|weather|regn|kallt/.test(q) ? 'Det är tre grader och mulet. Ta på dig mössa!'
    : /bäddat|borstat|gjort|done|made/.test(q) ? 'Snyggt jobbat! Jag har bockat av det.'
    : 'Det här är demon, så jag kan bara svara på några frågor. Fråga om maten eller vädret!'
  return new Promise(resolve => setTimeout(() => resolve({ answer, ticked: [] }), 700))
}
