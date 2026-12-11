-- What the voice assistant did (routes/assistant.ts): one row per action it took or refused, with
-- when and from which device, so a family can look back at who changed what. Never the question or
-- the spoken answer, never health data. Kept for 90 days.
CREATE TABLE assistant_log (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  device TEXT,                    -- the asking device's name (its key name), or null
  action TEXT NOT NULL,           -- the tool: change_event, complete_chore, refused...
  detail TEXT NOT NULL            -- what happened, as the tool reported it
);
CREATE INDEX assistant_log_at ON assistant_log (at);
