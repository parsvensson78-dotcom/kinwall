-- Sonos speakers on the family's screens (routes/sonos.ts, Sonos's cloud Control API). One row per
-- family. config is sealed with the family key: the Sonos sign-in's tokens. household_id is the
-- Sonos household the screens control (the first one on the account).
CREATE TABLE sonos (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  config TEXT NOT NULL,
  household_id TEXT,
  problem TEXT,                   -- 'reconnect': Sonos refused the tokens; sign in again
  created_at TEXT NOT NULL
);
