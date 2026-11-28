use crate::error::Result;
use rusqlite::Connection;

const MIGRATIONS: &[&str] = &[
    include_str!("../../migrations/001_tasks.sql"),
    include_str!("../../migrations/002_task_schedule.sql"),
    include_str!("../../migrations/003_focus.sql"),
    include_str!("../../migrations/004_settings.sql"),
    include_str!("../../migrations/005_lists.sql"),
];

pub fn run(conn: &Connection) -> Result<()> {
    let current: u32 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;

    for (i, sql) in MIGRATIONS.iter().enumerate().skip(current as usize) {
        conn.execute_batch("BEGIN")?;
        match conn.execute_batch(sql) {
            Ok(()) => {
                conn.pragma_update(None, "user_version", i as u32 + 1)?;
                conn.execute_batch("COMMIT")?;
            }
            Err(e) => {
                conn.execute_batch("ROLLBACK")?;
                return Err(e.into());
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fresh() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", "ON").unwrap();
        run(&conn).unwrap();
        conn
    }
    /// The upgrade path a shipped install takes: a v1 database with rows in it
    /// must reach v2 without losing them. `fresh()` only ever proves the
    /// from-scratch path, where every migration runs against an empty file.
    #[test]
    fn an_existing_v1_database_upgrades_in_place() {
        let conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", "ON").unwrap();

        // Stop at version 1, the way a user on the previous release would be.
        conn.execute_batch(MIGRATIONS[0]).unwrap();
        conn.pragma_update(None, "user_version", 1u32).unwrap();
        conn.execute(
            "INSERT INTO tasks (id, title) VALUES ('t1', 'survives the upgrade')",
            [],
        )
        .unwrap();

        run(&conn).unwrap();

        let v: u32 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(v, MIGRATIONS.len() as u32);
        let title: String = conn
            .query_row("SELECT title FROM tasks WHERE id = 't1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(title, "survives the upgrade");
        // The new table exists and is usable against the pre-existing row.
        conn.execute(
            "INSERT INTO task_blocks (id, task_id, start_at, end_at)
             VALUES ('b1', 't1', '2026-09-14T09:00:00Z', '2026-09-14T10:00:00Z')",
            [],
        )
        .unwrap();
    }

    /// 005 rebuilds `tasks.list` as a foreign key. A v4 database must keep every
    /// task's list and its child rows. Names that differ only in case become one
    /// list, and any spelling of "Inbox" becomes no list.
    #[test]
    fn a_v4_database_keeps_its_lists() {
        let conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", "ON").unwrap();
        for sql in &MIGRATIONS[..4] {
            conn.execute_batch(sql).unwrap();
        }
        conn.pragma_update(None, "user_version", 4u32).unwrap();
        conn.execute_batch(
            "INSERT INTO tasks (id, title, list) VALUES
                ('a', 'a', 'Work'), ('b', 'b', 'work'), ('c', 'c', 'Inbox'), ('d', 'd', NULL),
                ('e', 'e', 'inbox');
             INSERT INTO task_tags (task_id, tag) VALUES ('a', 'rust');",
        )
        .unwrap();

        run(&conn).unwrap();

        let lists: Vec<String> = conn
            .prepare("SELECT name FROM lists")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(lists, ["Work"]);
        let list_of = |id: &str| -> Option<String> {
            conn.query_row("SELECT list FROM tasks WHERE id = ?1", [id], |r| r.get(0))
                .unwrap()
        };
        assert_eq!(list_of("a").as_deref(), Some("Work"));
        assert_eq!(list_of("b").as_deref(), Some("Work"), "folded into one spelling");
        assert_eq!(list_of("c"), None);
        assert_eq!(list_of("d"), None);
        assert_eq!(list_of("e"), None);
        let tags: i64 = conn
            .query_row("SELECT COUNT(*) FROM task_tags", [], |r| r.get(0))
            .unwrap();
        assert_eq!(tags, 1, "the column swap must not cascade-delete children");

        // The new column is a real foreign key: a rename follows into tasks.
        conn.execute("UPDATE lists SET name = 'Job' WHERE name = 'Work'", [])
            .unwrap();
        assert_eq!(list_of("b").as_deref(), Some("Job"));
    }

    // checks if migrations are the same after applying twice
    #[test]
    fn migrations_are_idempotent() {
        let conn = fresh();
        run(&conn).unwrap(); // what does this do?
        let v: u32 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(v, MIGRATIONS.len() as u32);
    }
}
