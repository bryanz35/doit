/** The board — Jira-style status columns (Backlog, To do, In progress, Done)
 *  over every task, filtered by list, with the detail docked on the right as on
 *  the tasks list. Blocked is not a column: a card whose dependencies are not
 *  all done carries a red "Blocked by N" badge wherever it sits, and the
 *  selected card outlines the cards it waits on (red) and those waiting on it
 *  (grey).
 *
 *  Ctrl/⌘+click one card, then another: the first now blocks the second, and
 *  the same pair again unlinks it. Releasing the modifier or Esc cancels a
 *  half-made link; `R` reverses the last link made. Dragging a card is pointer
 *  events, per src/CLAUDE.md: within a column it reorders, into another it
 *  changes status. Keys are parsed in data/board.ts. */

import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { useApp } from "../data/store";
import type { Task } from "../types";
import { INBOX, listColor } from "../data/scope";
import {
  BOARD_NAMED_KEYS,
  COLUMNS,
  boardColumns,
  columnOf,
  openBlockers,
  parseBoardKeys,
  step,
  type BoardCommand,
  type ColumnStatus,
} from "../data/board";
import { Kbd, MOD_KEY, dueLabel, formatMinutes } from "../components/primitives";
import { AddTaskRow } from "../components/AddTaskRow";
import { TaskDetail } from "../components/TaskDetail";
import { FocusIcon, InfoIcon, PlusIcon } from "../components/icons";

/** How far a press travels before it is a drag rather than a click. */
const MOVE_THRESHOLD_PX = 4;
/** The filter's value for every list. */
const ALL = "";

type Drop = { status: ColumnStatus; anchor: { id: string; after: boolean } | null };

export function BoardPage() {
  const {
    tasks,
    lists,
    today,
    loaded,
    error,
    selectedTaskId,
    selectTask,
    toggleTask,
    updateTask,
    moveTask,
    deleteTasks,
    undo,
    setTaskDeps,
    flipDep,
    paletteOpen,
    composeOpen,
    setComposeOpen,
  } = useApp();
  const [list, setList] = useState(ALL);
  /** The column whose compose row is open (`o`, or its "New task"). */
  const [composeIn, setComposeIn] = useState<ColumnStatus>("todo");
  /** The first card of a Ctrl+click pair, waiting for the second. */
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  /** What `R` reverses. */
  const [lastLink, setLastLink] = useState<{ blocker: string; blocked: string } | null>(null);
  const [drag, setDrag] = useState<{
    id: string;
    x: number;
    y: number;
    moved: boolean;
    drop: Drop | null;
  } | null>(null);
  const justDragged = useRef(false);
  const pendingKeys = useRef<string[]>([]);
  // As on the list: Esc closes the detail by clearing the selection, and the
  // next key carries on from here.
  const cursorRef = useRef<string | null>(null);

  useEffect(() => {
    if (selectedTaskId) cursorRef.current = selectedTaskId;
  }, [selectedTaskId]);

  const byId = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const columns = useMemo(
    () =>
      boardColumns(
        list === ALL ? tasks : tasks.filter((task) => (task.list ?? INBOX) === list),
        today,
      ),
    [tasks, list, today],
  );
  /** Open tasks waiting on each id. */
  const waiting = useMemo(() => {
    const counts = new Map<string, number>();
    for (const task of tasks) {
      if (task.status === "done") continue;
      for (const id of task.dependsOn) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [tasks]);

  const selected = selectedTaskId ? byId.get(selectedTaskId) : undefined;
  const dependents = useMemo(
    () => new Set(selected ? tasks.filter((t) => t.dependsOn.includes(selected.id)).map((t) => t.id) : []),
    [tasks, selected],
  );
  const openCount = columns.slice(0, -1).reduce((sum, cards) => sum + cards.length, 0);
  const blockedCount = columns
    .slice(0, -1)
    .flat()
    .filter((task) => openBlockers(task, byId).length > 0).length;

  const link = async (id: string) => {
    if (!linkFrom || linkFrom === id) {
      setLinkFrom(linkFrom === id ? null : id);
      return;
    }
    const blocker = byId.get(linkFrom);
    const blocked = byId.get(id);
    setLinkFrom(null);
    if (!blocker || !blocked) return;
    if (blocked.dependsOn.includes(blocker.id)) {
      setLastLink(null);
      void setTaskDeps(blocked.id, blocked.dependsOn.filter((dep) => dep !== blocker.id));
    } else if (blocker.dependsOn.includes(blocked.id)) {
      setLastLink(null);
      void setTaskDeps(blocker.id, blocker.dependsOn.filter((dep) => dep !== blocked.id));
    } else if (await setTaskDeps(blocked.id, [...blocked.dependsOn, blocker.id])) {
      setLastLink({ blocker: blocker.id, blocked: blocked.id });
    }
    // Selecting the blocked card outlines its blocker in red: the link, shown.
    selectTask(blocked.id);
  };

  // A pair is made while the modifier is held; letting go abandons it.
  useEffect(() => {
    if (!linkFrom) return;
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Control" || event.key === "Meta") setLinkFrom(null);
    };
    const onBlur = () => setLinkFrom(null);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [linkFrom]);

  // Board keys (data/board.ts). No counts here, so the shell keeps 1–5.
  useEffect(() => {
    const flip = () => {
      // Edited from the detail since? Then there is nothing left to reverse.
      if (!lastLink || !byId.get(lastLink.blocked)?.dependsOn.includes(lastLink.blocker)) {
        setLastLink(null);
        return;
      }
      const { blocker, blocked } = lastLink;
      void flipDep(blocker, blocked).then((ok) => {
        if (!ok) return;
        setLastLink({ blocker: blocked, blocked: blocker });
        selectTask(blocker);
      });
    };

    const run = (command: BoardCommand) => {
      const current = selectedTaskId ?? cursorRef.current;
      const col = columns.findIndex((cards) => cards.some((task) => task.id === current));
      const cards = columns[col] ?? [];
      const here = cards.findIndex((task) => task.id === current);
      // Edits act on the visible selection only, never on a cursor you cannot see.
      const shown = selectedTaskId && here >= 0 ? cards[here] : undefined;
      switch (command.kind) {
        case "step": {
          const id = step(columns, current, command.dir);
          if (id) selectTask(id);
          break;
        }
        case "goto": {
          const column = col >= 0 ? cards : columns.find((c) => c.length);
          if (column?.length) selectTask(column[command.at === "first" ? 0 : column.length - 1].id);
          break;
        }
        case "open": {
          if (selectedTaskId) break;
          const id = here >= 0 ? current : step(columns, null, "down");
          if (id) selectTask(id);
          break;
        }
        case "status": {
          const to = COLUMNS[col + command.by];
          if (shown && to) updateTask(shown.id, { status: to.status });
          break;
        }
        case "shift": {
          const to = here + command.by;
          if (shown && to >= 0 && to < cards.length) moveTask(shown.id, cards[to].id, command.by > 0);
          break;
        }
        case "toggle":
          if (shown) toggleTask(shown.id);
          break;
        case "delete":
          if (!shown) break;
          selectTask((cards[here + 1] ?? cards[here - 1])?.id ?? null);
          deleteTasks([shown.id]);
          break;
        case "undo":
          undo();
          break;
        case "compose": {
          const status = COLUMNS[col]?.status;
          setComposeIn(status && status !== "done" ? status : "todo");
          setComposeOpen(true);
          break;
        }
        case "flip":
          flip();
          break;
      }
    };

    const onKey = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return;
      if (paletteOpen || !loaded || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Escape") {
        // The shell closes the detail; this drops what the board was holding.
        pendingKeys.current = [];
        setLinkFrom(null);
        return;
      }
      if (event.key.length > 1 && !BOARD_NAMED_KEYS.has(event.key)) return;
      const keys = [...pendingKeys.current, event.key];
      const command = parseBoardKeys(keys);
      pendingKeys.current = command === "pending" ? keys : [];
      if (command === "invalid") return;
      event.preventDefault();
      if (command !== "pending") run(command);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    columns,
    byId,
    selectedTaskId,
    lastLink,
    paletteOpen,
    loaded,
    selectTask,
    toggleTask,
    updateTask,
    moveTask,
    deleteTasks,
    undo,
    flipDep,
    setComposeOpen,
  ]);

  // Keep the keyboard's selection on screen.
  useEffect(() => {
    if (!selectedTaskId) return;
    document
      .querySelector(`.dt-card[data-task-id="${CSS.escape(selectedTaskId)}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selectedTaskId]);

  const startDrag = (event: PointerEvent<HTMLElement>, task: Task) => {
    justDragged.current = false; // a click that never came must not eat this one
    // Touch scrolls the column; a modified press is a link click, not a drag.
    if (event.button !== 0 || event.pointerType === "touch" || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id: task.id, x: event.clientX, y: event.clientY, moved: false, drop: null });
  };

  const moveDrag = (event: PointerEvent) => {
    if (!drag) return;
    const moved =
      drag.moved || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > MOVE_THRESHOLD_PX;
    let drop: Drop | null = null;
    // Look through the dragged card (and anything outside a column) for the
    // first card or column under the pointer.
    for (const el of moved ? document.elementsFromPoint(event.clientX, event.clientY) : []) {
      const card = (el as HTMLElement).closest?.<HTMLElement>(".dt-card");
      if (card?.dataset.taskId === drag.id) continue;
      const column = (el as HTMLElement).closest?.<HTMLElement>("[data-board-status]");
      if (!column) continue;
      const status = column.dataset.boardStatus as ColumnStatus;
      if (card) {
        const rect = card.getBoundingClientRect();
        drop = { status, anchor: { id: card.dataset.taskId!, after: event.clientY > rect.top + rect.height / 2 } };
      } else {
        // The free space is below the cards, so a drop there goes to the end.
        const rest = columns[COLUMNS.findIndex((c) => c.status === status)].filter((t) => t.id !== drag.id);
        const last = rest[rest.length - 1];
        drop = { status, anchor: last ? { id: last.id, after: true } : null };
      }
      break;
    }
    setDrag((current) =>
      current &&
      (current.moved !== moved ||
        current.drop?.status !== drop?.status ||
        current.drop?.anchor?.id !== drop?.anchor?.id ||
        current.drop?.anchor?.after !== drop?.anchor?.after)
        ? { ...current, moved, drop }
        : current,
    );
  };

  const endDrag = () => {
    if (!drag) return;
    setDrag(null);
    if (!drag.moved) return; // a press that never travelled is a click
    justDragged.current = true;
    const task = byId.get(drag.id);
    if (!task || !drag.drop) return;
    const { status, anchor } = drag.drop;
    if (status !== columnOf(task.status)) updateTask(task.id, { status });
    if (anchor) moveTask(task.id, anchor.id, anchor.after);
  };

  const onCardClick = (event: MouseEvent, task: Task) => {
    if (justDragged.current) {
      justDragged.current = false;
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      void link(task.id);
      return;
    }
    setLinkFrom(null);
    selectTask(task.id);
  };

  const dragged = drag?.moved ? byId.get(drag.id) : undefined;
  const dropColumn =
    dragged && drag?.drop && drag.drop.status !== columnOf(dragged.status) ? drag.drop.status : undefined;

  const renderCard = (task: Task) => {
    const done = task.status === "done";
    const blockers = done ? [] : openBlockers(task, byId);
    const blocks = done ? 0 : (waiting.get(task.id) ?? 0);
    const overdue = !done && task.due !== undefined && task.due < today;
    const effort = task.pomodoros
      ? `${task.pomodorosDone}/${task.pomodoros}`
      : task.estimateMinutes
        ? formatMinutes(task.estimateMinutes)
        : undefined;
    const linkRole =
      task.id === linkFrom
        ? "from"
        : selected?.dependsOn.includes(task.id)
          ? "blocker"
          : dependents.has(task.id)
            ? "dependent"
            : undefined;
    const dropAt = drag?.moved && drag.drop?.anchor?.id === task.id ? drag.drop.anchor : undefined;
    let className = done ? "dt-card dt-card-done" : "dt-card";
    if (dropAt) className += dropAt.after ? " card-drop-after" : " card-drop-before";
    if (dragged?.id === task.id) className += " card-dragging";
    const chips = blockers.length > 0 || blocks > 0 || task.tags.length > 0;
    return (
      <div
        key={task.id}
        data-task-id={task.id}
        data-color={listColor(task.list)}
        data-link={linkRole}
        className={className}
        aria-selected={task.id === selectedTaskId}
        role="button"
        tabIndex={0}
        onClick={(event) => onCardClick(event, task)}
        onPointerDown={(event) => startDrag(event, task)}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={() => setDrag(null)}
        // As on the list: a mouse selection must not park focus on the card.
        onMouseDown={(event) => event.preventDefault()}
      >
        <div className="dt-card-title">{task.title}</div>
        {(task.due && !done) || effort ? (
          <div className="dt-card-meta">
            {task.due && !done && (
              <span className={overdue ? "dt-overdue" : undefined}>{dueLabel(task.due, today)}</span>
            )}
            {effort && (
              <span className="dt-card-effort">
                {task.pomodoros ? <FocusIcon size={11} stroke={2} /> : null}
                {effort}
              </span>
            )}
          </div>
        ) : null}
        {chips && (
          <div className="dt-card-chips">
            {blockers.length > 0 && <span className="dt-tag dt-tag-danger">Blocked by {blockers.length}</span>}
            {blocks > 0 && <span className="dt-tag">Blocks {blocks}</span>}
            {task.tags.map((tag) => (
              <span key={tag} className="dt-tag dt-tag-accent">
                #{tag}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  };

  const linking = linkFrom ? byId.get(linkFrom) : undefined;

  return (
    <>
      <header className="dt-toolbar">
        <span className="dt-toolbar-title">Board</span>
        <span className="dt-muted toolbar-meta">
          {linking ? (
            <>
              {MOD_KEY.trim()}+click the task “{linking.title}” blocks · <Kbd>Esc</Kbd> cancels
            </>
          ) : (
            <>
              {openCount} open · {blockedCount} blocked
              {lastLink && (
                <>
                  {" · "}
                  <Kbd>R</Kbd> reverses the last link
                </>
              )}
            </>
          )}
        </span>
        <div className="dt-toolbar-right">
          <select
            className="dt-btn board-filter"
            aria-label="Show list"
            value={list}
            onChange={(event) => setList(event.currentTarget.value)}
          >
            <option value={ALL}>All lists</option>
            <option value={INBOX}>{INBOX}</option>
            {lists.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
      </header>

      {error && (
        <div className="dt-banner" role="alert">
          <InfoIcon size={14} />
          {error}
        </div>
      )}

      <div className="page-body">
        {!loaded ? (
          <div className="dt-empty page-fill">
            <p>Loading tasks…</p>
          </div>
        ) : (
          <div className="dt-board board-scroll">
            {COLUMNS.map((column, i) => (
              <section
                key={column.status}
                className={column.status === dropColumn ? "dt-board-col dt-board-col-drop" : "dt-board-col"}
                data-board-status={column.status}
                aria-label={column.label}
              >
                <div className="dt-board-head">
                  {column.label}
                  <span className="dt-count">{columns[i].length}</span>
                </div>
                <div className="dt-board-cards">
                  {columns[i].map(renderCard)}
                  {column.status !== "done" &&
                    (composeOpen && composeIn === column.status ? (
                      <AddTaskRow
                        list={list === ALL ? INBOX : list}
                        onCreated={(task) => {
                          if (column.status !== "todo") updateTask(task.id, { status: column.status });
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        className="dt-add board-add"
                        onClick={() => {
                          setComposeIn(column.status);
                          setComposeOpen(true);
                        }}
                      >
                        <PlusIcon size={14} stroke={2.5} />
                        New task
                      </button>
                    ))}
                </div>
              </section>
            ))}
          </div>
        )}

        {loaded && selected && <TaskDetail task={selected} />}
      </div>
    </>
  );
}
