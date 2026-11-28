# DOIT

A clean, lightweight TODO desktop app for developers and project managers.

**Pages**

- Task list
- Calendar
- Focus page — pomodoro timer
- Graph — free whiteboard of draggable task nodes and their dependencies
- Settings

**Features**

- Export to an external calendar

**Later**

- Command API for LLMs
- Desktop integration into Linux dotfiles

"Working" for the first milestone means: tasks survive a restart, the timer is
real, the calendar exports. Everything past that is the scope above.

How the code is laid out and the rules for changing it live in `CLAUDE.md`,
`src/CLAUDE.md` (frontend, store seam, gestures) and `src-tauri/CLAUDE.md`
(commands, migrations). This file covers only what is done, what is left, and in
what order.

---

# Status (2026-11-27)

| Area | Backend | Frontend | State |
| --- | --- | --- | --- |
| Tasks | `tasks.rs`, 13 commands | `TasksPage`, vim list keys, quick-add, `TaskDetail` | Wired; editable, lists, manual order, undoable delete |
| Calendar blocks | `task_blocks`, 3 commands | `CalendarPage` Day/Week/Month | Wired; no import |
| Focus | `focus.rs`, `alarm.rs`, 7 commands | `FocusPage`, palette | Wired; no do-not-disturb |
| Settings | `settings.rs`, 2 commands | `SettingsPage` | Focus & timers wired; rest mock + placeholders |
| Graph | none | `GraphPage` | Mock data only |
| Calendar export | `ics.rs`, 1 command | Settings → Calendars | `.ics` file to Downloads; no live feed |

Tests: `cargo test` has 81 (`tasks` 50, `focus` 21, `ics` 5, `migrations` 3,
`settings` 2); `npm test` has 11 (`quickadd`, `blocks`, `focusplan`, `instants`).

Schema: `001_tasks`, `002_task_schedule` (`task_blocks`), `003_focus`
(`focus_sessions`, `focus_interruptions`), `004_settings`, `005_lists`. Next is
`006_*`.

## Done

- **Storage.** SQLite via `rusqlite` (bundled), DB in `app_data_dir()`, pragmas
  on every open (`foreign_keys`, WAL, `busy_timeout`), forward-only migrations
  tracked by `user_version`, each in its own transaction.
- **Command boundary.** 25 commands registered in `lib.rs`; one `AppError`
  that serializes to a string so a rejected `invoke` carries a message.
- **Tasks end to end.** `store.tsx` is the only `invoke` caller: async load with
  `loaded`/`error`, mutations fold the returned row back in (no optimistic
  updates), ids come from Rust, `mock.ts` no longer feeds the task list or rail.
  Real clock with day rollover (`useToday`).
- **Task list.** Smart lists (Today/Overdue/All/Completed), quick-add sigils
  (`@due #tag /list =estimate`), vim keys including `dd` delete.
- **Calendar.** Due dates as an all-day strip, blocks on the hour grid:
  drop-to-schedule, move, Shift-copy, resize, delete; lane packing, DST-safe
  wall-clock layout, pinch/Ctrl-wheel zoom (`pinch.rs` on Linux), swipe to step
  the range.
- **Focus backend.** Sessions stored as instants, remaining time derived on
  read, so it survives page switches, restarts and suspend. One open session at
  a time (partial unique index). `alarm.rs` closes an expired session, emits
  `focus-ended` and shows a notification. Pomodoros done per task are counted on
  every task read and shown against the estimate (`TaskDetail`, `FocusPage`);
  tasks are re-read with every focus re-read so the count moves when a session
  closes.
- **Calendar export (file).** `export_ics` writes every block (UTC, no
  `VTIMEZONE`) and optionally every open due date (all-day) to
  `~/Downloads/doit.ics`; `ics.rs` is pure and tested (escaping, folding).
- **Editing (P4).** `TaskDetail` edits title, notes, due (quick-add words or
  a date picker), estimate, pomodoros, list and tags in place; `TaskPatch`
  clears fields with an explicit `null`. Delete is a button in the sheet and
  vim `dd`, both deferred behind a 6s undo toast (`u` on the list). Lists are a
  `lists` table keyed by name (`tasks.list` → `ON UPDATE CASCADE` / `ON DELETE
  SET NULL`): Add List in the sidebar, rename by clicking a list's title,
  Delete List in its toolbar (tasks go to Inbox; undoable). Manual order:
  `move_task` places a task beside another (midpoint `sort_order`, renumbered
  when floats run out); rows drag within their section, `J`/`K` move the
  selection, `o`/`O` insert beside the anchor.
- **Packaging.** `productName`/`identifier` set; `docker/build.sh` builds deb,
  rpm and AppImage in Ubuntu 22.04 into `release/`.

# Open work

## Wire the screens that have a backend

- **Settings page.** Store loads `get_settings` and writes `set_setting`;
  Focus & timers is done (defaults in `src/data/focusplan.ts`). Left: General
  (theme, start of week), Data & export (DB path, export, wipe) — placeholders.
  "Session settings" on the focus page lands on the Calendars section.
- **Command palette.** Scheduling actions are stubs; create task and start
  focus are real.

## Missing UI

- **Dependencies.** `set_task_deps` exists but has no store function; nothing
  sets `dependsOn`. The graph needs edge draw/delete.
- **Reorder gaps.** Dragging rows has no auto-scroll near the list's edges and
  is mouse/pen only (touch scrolls the list). The Table layout cannot reorder.
  A delete pending on its toast is kept if the app closes first.
- **Calendar sync badge** (`CalendarPage.tsx:808`) is a stub.
- **Number operators setting.** Task-list number keybinds need a `g` prefix so
  vim counts like `2j` work. User feedback: add a Settings toggle "number
  operators on the task list", default **off**. When on, bare digits switch
  tabs (no `g`), and counts like `2j` stop working. Not implemented yet.

## Feature work

- **Graph (no backend).** Persist layout (`load_graph`/`save_graph_layout`,
  `GraphPage.tsx:59`), edge create/delete writing `task_deps`, graph and task
  list reading one source of truth. Then drop the rest of `mock.ts`.
- **Calendar export.** (a) the on-demand `.ics` file is done. Left:
  - (b) serve a live feed over localhost HTTP so Google can subscribe — needs a
    background server and a stable token. Settings has no feed URL row until
    then. Blocks keep their IANA `tz` for when recurrence needs `TZID`.
- **Calendar import.** ICS parse (`icalendar` crate) for read-only external
  events. Google/Outlook OAuth (`SettingsPage.tsx:63`) is its own project —
  defer.
- **Do not disturb.** `FocusPage.tsx:90` wants OS-level muting; there is no
  cross-platform API. Scope down or drop.

## Known backend gaps

- **Opaque FK errors.** An unknown id in `set_task_deps`/`set_task_tags`
  surfaces as `"FOREIGN KEY constraint failed"`, not `NotFound`. Targets of
  `set_task_deps` are not validated beyond the FK.
- **Cycle error text** says "{id} depends on itself" for a cycle of any length,
  and the whole `task_deps` table is read on every write — fine at this size.
- **`db::open` is untested.** It takes a directory and creates a real file, so
  tests set the pragmas by hand and can drift. Split into `open(dir)` +
  `configure(&conn)`.
- **No bad-status test.** Nothing checks that the `status` CHECK constraint
  rejects an unknown value.

## Shipping

- [x] `identifier` `com.bryan.doit` decides the DB path — **frozen**; changing
      it strands existing users' data.
- [x] Linux bundles (deb, rpm, AppImage) via `docker/build.sh`.
- [ ] Test the built artifact, not just `npm run tauri dev`.
- [ ] Final app icon set in `src-tauri/icons`; bump version off `0.1.0`.
- [ ] **Custom window chrome.** `decorations: false` removes the OS title bar,
      and nothing replaces it yet:
  - No drag: add `data-tauri-drag-region` (rail top) plus
    `core:window:allow-start-dragging` in `capabilities/default.json`.
  - No close/minimize/maximize: in-app buttons calling `getCurrentWindow()`
    with matching `core:window:allow-*` permissions.
  - Edge resize is unreliable on some Linux WMs/Wayland; shadows, snapping,
    double-click-maximize and WM menus are gone. macOS loses traffic lights —
    use `titleBarStyle: "Overlay"` there instead.
- [ ] Window state (`tauri-plugin-window-state`), single instance, tray, global
      shortcut — what the dotfile goal needs.
- [ ] Tooling: no linter or formatter; JS tests cover only pure modules.
- [ ] `README.md` status section still says everything is mock data.

# Phases

**P1 — persistence.** *Done.* SQLite, migrations, task commands, async store,
real clock, `mock.ts` out of the task list.

**P2 — calendar.** *Done.* Blocks persisted, scheduling gestures, Day view,
real unscheduled tray, `.ics` file export.

**P3 — focus.** *Done.* Backend, `FocusPage`, Settings timer lengths, palette
start, `pomodorosDone` shown. Left: do not disturb (see Feature work).

**P4 — editing.** *Done.* Task detail editing, `TaskPatch` clearing, lists
table, manual ordering, visible delete with undo.

**P5 — graph.** Persisted layout, edge editing writing `task_deps`, delete
`mock.ts`.

**P6 — ship.** Icon, version, window chrome, window state, tray, test the
bundle.

**P7 — later.** ICS subscribe/import, OAuth, LLM command API, dotfile
integration.
