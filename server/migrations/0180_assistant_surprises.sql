-- Surprises from the voice assistant (server/src/routes/surprise.ts): now and then, right after a kid
-- earns points, the wall screen's assistant offers a quick game for a bonus point or to play their
-- favorite song. One row per offer, so the caps hold (offers and wins per kid per day).
CREATE TABLE assistant_surprises (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL,
  day TEXT NOT NULL,          -- the household day (YYYY-MM-DD)
  kind TEXT NOT NULL,         -- rps (rock, paper, scissors), ttt (tic-tac-toe) or song
  offered_at TEXT NOT NULL,   -- ISO
  won_at TEXT                 -- the kid won the game (and got the bonus point)
);
CREATE INDEX assistant_surprises_day ON assistant_surprises (day, member_id);
