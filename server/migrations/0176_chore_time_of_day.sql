-- A chore's part of the day (routes/chores.ts): 'morning', 'afternoon' or 'evening', or NULL for
-- any time. The Family screen and the Board's Kids' chores card show a part's chores only during it,
-- so a kid sees the morning's chores in the morning and the evening's in the evening.
ALTER TABLE chores ADD COLUMN time_of_day TEXT;
