-- What the voice assistant remembers between talks (server/src/assistant-memory.ts): a few short
-- notes the family told it ("Maya has a maths test on Monday 15 December"), picked by a small model
-- when a talk ends and given to the next talk. Never what was said word for word, never health data.
-- Grown-ups see and delete them under the assistant's settings. A note tied to a day goes after it.
CREATE TABLE assistant_memory (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,               -- when it was noted (ISO)
  about TEXT,                     -- the family member it's about, by name, or null for the family
  note TEXT NOT NULL,             -- one short sentence, in the family's language
  until TEXT                      -- YYYY-MM-DD after which it no longer matters, or null
);
CREATE INDEX assistant_memory_at ON assistant_memory (at);
