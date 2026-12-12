-- An optional chore (routes/chores.ts): extra points when it's done, but left undone it isn't
-- missed. It never breaks a streak, isn't late, isn't in "still to do" reminders, and only counts
-- toward a day's chores once it's done.
ALTER TABLE chores ADD COLUMN optional INTEGER NOT NULL DEFAULT 0;
