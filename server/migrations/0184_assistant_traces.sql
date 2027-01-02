-- Troubleshooting the voice assistant (POST /api/assistant/trace): one row per talk with it, only from
-- a screen where a grown-up turned on "Save what is said, to find faults". Holds the words: what the
-- browser wrote down, what the call was told, heard and answered, and when. Kept for 14 days.
CREATE TABLE assistant_traces (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,               -- when it was saved
  device TEXT,                    -- the screen's name (its key name), or null
  kind TEXT NOT NULL,             -- 'talk', or 'missed' (a hello that woke nobody)
  clip_text TEXT,                 -- the same sound written down by OpenAI, to compare; null without a clip
  events TEXT NOT NULL            -- JSON list: { t: ms since the start, k: what, ...details }
);
CREATE INDEX assistant_traces_at ON assistant_traces (at);
