-- "Hur funkar det?" (docs/using/explainers.md): picture explanations of how things work, made for a
-- child's age by Claude when someone asks the voice assistant or taps "New explanation". One row per
-- explanation; the page itself (a self-contained HTML document) is served sandboxed.
CREATE TABLE explainers (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,      -- what was asked, in the family's words
  age INTEGER NOT NULL,        -- the age it's made for
  member_id TEXT,              -- who asked, when the assistant knew
  status TEXT NOT NULL,        -- waiting (not started), making, ready or failed
  title TEXT,                  -- the page's own title, once made
  html TEXT,                   -- the page, once made
  created_at TEXT NOT NULL,    -- ISO
  started_at TEXT,             -- ISO: when making began (a stuck one is started again after a while)
  day TEXT NOT NULL            -- the household day it was asked (YYYY-MM-DD), for the daily cap
);
CREATE INDEX explainers_created ON explainers (created_at);
