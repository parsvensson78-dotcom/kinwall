-- Lines the assistant reads aloud again and again in its own call voice (game lines, the
-- voice-learning sentences), kept once made so every screen gets them at once instead of after a new
-- GPT-Live session (server/src/assistant-speech.ts). Only the sound, under a hash of the voice, the
-- language and the words: never the words themselves. The least recently played go first.
CREATE TABLE assistant_lines (
  key TEXT PRIMARY KEY,           -- SHA-256 of the voice id, the language and the words
  used TEXT NOT NULL,             -- last played (ISO)
  data BLOB NOT NULL              -- the line as a WAV
);
CREATE INDEX assistant_lines_used ON assistant_lines (used);
