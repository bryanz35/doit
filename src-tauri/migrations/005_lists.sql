-- 005_lists.sql — schema version 5.
--
-- Run by db::migrations::run inside an explicit transaction; do not add
-- BEGIN/COMMIT here. Frozen once shipped — append 006_*.sql.
--
-- Lists become rows of their own, so one can exist while empty and be renamed.
-- Keyed by name rather than an id: `tasks.list` keeps holding the name the
-- frontend shows, and the foreign key's ON UPDATE CASCADE makes a rename one
-- UPDATE. A task with no list (NULL) is in Inbox, which is never a row here.

CREATE TABLE lists (
    name       TEXT PRIMARY KEY CHECK (trim(name) <> '' AND name <> 'Inbox'),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

-- Quick-add used to store `/list` as typed, so `work` and `Work` were two names
-- and `/inbox` was a list: fold case into one row, and leave Inbox out in any case.
INSERT INTO lists (name)
    SELECT MIN(list) FROM tasks
     WHERE list IS NOT NULL AND trim(list) <> '' AND lower(list) <> 'inbox'
     GROUP BY list COLLATE NOCASE;

-- SQLite cannot add a constraint to an existing column, and rebuilding `tasks`
-- would cascade-delete its tags, deps and blocks. So: add the constrained
-- column, copy, drop the old one, take its name.
ALTER TABLE tasks ADD COLUMN list_name TEXT
    REFERENCES lists(name) ON UPDATE CASCADE ON DELETE SET NULL;
UPDATE tasks SET list_name = (SELECT name FROM lists WHERE name = tasks.list COLLATE NOCASE);
ALTER TABLE tasks DROP COLUMN list;
ALTER TABLE tasks RENAME COLUMN list_name TO list;
