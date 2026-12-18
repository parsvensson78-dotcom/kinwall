-- A simple list (docs/using/lists.md): shown like a paper note, a box to type in and a tick per item,
-- with no stores, aisles, groups or checkout. Only how the list looks; its items are the same.
ALTER TABLE lists ADD COLUMN simple INTEGER NOT NULL DEFAULT 0;
