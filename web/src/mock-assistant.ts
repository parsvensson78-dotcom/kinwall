// Demo build: the voice assistant answers from a few canned replies (no server, no Claude).
import type { AssistantAnswer, AssistantLogEntry, AssistantNote, AssistantStatus } from './api.ts'

export const mockAssistantStatus = (): Promise<AssistantStatus> => Promise.resolve({ enabled: true, left: 100, name: 'Konrad', wakeWords: ['Hej Konrad'], voice: false, fireplace: 'https://www.youtube.com/watch?v=L_LUpnjgPso' })

export function mockAssistantAnswer(question: string): Promise<AssistantAnswer> {
  const q = question.toLowerCase()
  const answer = /mat|middag|dinner|eat/.test(q) ? 'Ikväll blir det tacos. Mums!'
    : /väder|weather|regn|kallt/.test(q) ? 'Det är tre grader och mulet. Ta på dig mössa!'
    : /bäddat|borstat|gjort|done|made/.test(q) ? 'Snyggt jobbat! Jag har bockat av det.'
    : 'Det här är demon, så jag kan bara svara på några frågor. Fråga om maten eller vädret!'
  return new Promise(resolve => setTimeout(() => resolve({ answer, ticked: [] }), 700))
}

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
export const mockAssistantLog = (): Promise<AssistantLogEntry[]> => Promise.resolve([
  { at: ago(5), device: 'Hallway wall', action: 'change_event', detail: 'Deleted "swimming".' },
  { at: ago(6), device: 'Hallway wall', action: 'change_event', detail: 'Moved "Dentist" to 2026-12-15 15:00.' },
  { at: ago(40), device: "Maya's tablet", action: 'refused', detail: 'asked for 10 points' },
  { at: ago(90), device: 'Hallway wall', action: 'complete_chore', detail: 'Ticked as done.' },
])

export const mockAssistantFact = (note: string): Promise<AssistantNote> =>
  Promise.resolve({ id: crypto.randomUUID(), at: new Date().toISOString(), about: null, note, until: null, lasting: true, typed: true })
export const mockAssistantMemory = (): Promise<AssistantNote[]> => Promise.resolve([
  { id: 'f1', at: ago(2 * 24 * 60), about: null, note: 'Grannarna i det gula huset heter Kim och Robin.', until: null, lasting: true, typed: true },
  { id: 'f2', at: ago(5 * 24 * 60), about: 'Maya', note: 'Mayas lärare heter Lo.', until: null, lasting: true, typed: false },
  { id: 'n1', at: ago(60), about: 'Maya', note: 'Maya har matteprov på måndag.', until: null, lasting: false, typed: false },
  { id: 'n2', at: ago(26 * 60), about: 'Leo', note: 'Leo vann schack mot Konrad och vill ha revansch.', until: null, lasting: false, typed: false },
  { id: 'n3', at: ago(3 * 24 * 60), about: null, note: 'Familjen ska åka pulka på lördag.', until: null, lasting: false, typed: false },
])
