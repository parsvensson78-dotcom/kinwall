-- Philips Hue lights on the family's screens (routes/hue.ts, the Hue Remote API through
-- api.meethue.com). One row per family. config is sealed with the family key: the Hue sign-in's
-- tokens and the bridge's app key (the "username" Kinwall registered on the bridge remotely).
CREATE TABLE hue (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  config TEXT NOT NULL,
  problem TEXT,                   -- 'reconnect': Hue refused the tokens; sign in again
  created_at TEXT NOT NULL
);
