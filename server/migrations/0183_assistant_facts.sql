-- Lasting facts the voice assistant knows about the family's world (neighbors, relatives, teachers,
-- pets, who is who), beside the short notes from talks (0177). A fact is never pushed out by newer
-- notes. `typed`: a grown-up wrote it in the app, so nothing said in a talk changes or removes it.
ALTER TABLE assistant_memory ADD COLUMN lasting INTEGER NOT NULL DEFAULT 0;
ALTER TABLE assistant_memory ADD COLUMN typed INTEGER NOT NULL DEFAULT 0;
