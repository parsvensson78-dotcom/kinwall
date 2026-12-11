-- Spotify on the family's speakers (routes/spotify.ts, spotify.ts): the voice assistant finds music
-- and starts it on a Spotify Connect speaker. One row per family; config is the sign-in's tokens,
-- sealed with the family key.
CREATE TABLE spotify (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  config TEXT NOT NULL,
  problem TEXT,                   -- 'reconnect': Spotify refused the tokens; sign in again
  created_at TEXT NOT NULL
);
