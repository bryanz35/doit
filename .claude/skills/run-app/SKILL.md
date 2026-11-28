---
name: run-app
description: Launch the real doit desktop app (Rust backend + webview, throwaway database) and drive it over WebDriver — click, type, send shortcuts, run JS, call backend commands, take screenshots. Use to see a UI change working, reproduce a UI bug, or check a flow end to end instead of asking the user to click through it.
---

# Run and drive the app

`wd.sh` (next to this file) drives the debug build through `tauri-driver` → `WebKitWebDriver`
(W3C WebDriver on `127.0.0.1:4444`). It is the real app with the real backend, but its data
lives in a scratch folder, never the user's database.

```bash
W=.claude/skills/run-app/wd.sh
$W start                                    # cargo build, vite on :1420 if not up, launch, wait for first render (~4s)
$W shot                                     # → src-tauri/target/wd/shot.png; Read it to see the UI
$W js 'return document.body.innerText'      # any script; returned promises are awaited
$W click '//button[normalize-space()="New task"]'   # XPath when it starts with / or (, else CSS
$W type 'input[placeholder^="Add a task"]' 'Buy milk'$''   # focus element, type, Enter
$W keys $'k'                          # keystrokes to whatever has focus: Ctrl+K
$W stop                                     # always stop when done: the window is on the user's desktop
```

Each command exits 1 with the WebDriver error (`no such element`, `element click intercepted`, …) on failure.

## Keys

Bash `$'...'` quoting. Enter ``, Escape ``, Tab ``, Backspace ``,
Up/Down/Left/Right ``/``/``/``, Shift ``, Ctrl ``, Alt ``, Meta ``.

- `keys` goes to the focused element, which is what the app's global and vim shortcuts listen on
  (`keys n`, `keys g3`, `keys $'k'`). A modifier stays down until the end of the string.
- `type` first focuses the element it targets. Use it for inputs, and `keys` when focus must not move.

## Backend state

- `$W js 'return window.__TAURI_INTERNALS__.invoke("list_tasks")'` calls any registered command and
  returns its result. Use it to check what the UI wrote or to seed data. The store does not see writes
  made this way, so follow them with `$W js 'location.reload()'`.
- The app runs with `XDG_DATA_HOME=src-tauri/target/wd/data`. The data persists across `stop`/`start`;
  `rm -rf src-tauri/target/wd/data` while stopped gives an empty database.

## Notes

- Frontend edits hot-reload through vite, so no restart is needed. After Rust edits, `stop` and then `start`, which rebuilds.
- `start` reuses a vite already on :1420 (e.g. the user's `npm run tauri dev`) and only kills a vite it started itself.
- Clicks are real pointer events: a click on an element hidden under an overlay fails rather than going through.
- Logs: `src-tauri/target/wd/{driver,vite}.log`. If `start` says already running after a crash, run `stop` first.
- Setup (done on this machine): `cargo install tauri-driver --locked`; `WebKitWebDriver` comes from
  Arch's `webkitgtk-6.0` and drives the app's `webkit2gtk-4.1` fine (same WebKit version, native Wayland).
