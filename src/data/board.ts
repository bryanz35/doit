/** The board's columns, blockers, cursor moves and keys — pure, so
 *  board.test.ts covers them. `BoardPage` owns the listener and acts on the
 *  parsed command.
 *
 *  A column is a status. `blocked` is not one: a task is blocked while a task
 *  it depends on is open (`openBlockers`), whatever column it sits in, so a
 *  row stored as 'blocked' shows in To do.
 *
 *    h j k l ← ↓ ↑ →   move the selection; h/l skip empty columns
 *    gg G              first / last card in the column
 *    H L               move the card to the previous / next status
 *    J K               move the card down / up its column (manual order)
 *    Enter             select (and so open) the card under the cursor
 *    x                 toggle done
 *    dd                delete (undoable from the toast)
 *    u                 undo the last delete
 *    o                 add a card in this column
 *    R                 reverse the last link made with Ctrl+click */

import type { Task, TaskStatus } from "../types";
import { addDays, localDate } from "./instants.ts";

export const COLUMNS = [
  { status: "idea", label: "Backlog" },
  { status: "todo", label: "To do" },
  { status: "in-progress", label: "In progress" },
  { status: "done", label: "Done" },
] as const satisfies readonly { status: TaskStatus; label: string }[];

export type ColumnStatus = (typeof COLUMNS)[number]["status"];

/** How long a finished card stays on the board — Jira Kanban's default. */
export const DONE_DAYS = 14;

export function columnOf(status: TaskStatus): ColumnStatus {
  return status === "blocked" ? "todo" : status;
}

/** Cards per column, in COLUMNS order, each in the one manual order. Done
 *  cards completed more than DONE_DAYS before `today` drop off. */
export function boardColumns(tasks: Task[], today: string): Task[][] {
  const since = addDays(today, -DONE_DAYS);
  const columns = COLUMNS.map((): Task[] => []);
  for (const task of tasks) {
    if (task.status === "done" && task.completedAt && localDate(new Date(task.completedAt)) < since) continue;
    columns[COLUMNS.findIndex((column) => column.status === columnOf(task.status))].push(task);
  }
  return columns;
}

/** The ids `task` waits on that are not done. A dependency missing from
 *  `byId` (a delete waiting on its toast) blocks nothing. */
export function openBlockers(task: Task, byId: Map<string, Task>): string[] {
  return task.dependsOn.filter((id) => {
    const dep = byId.get(id);
    return dep !== undefined && dep.status !== "done";
  });
}

export type Direction = "up" | "down" | "left" | "right";

/** Where a cursor move from `id` lands. Up/down stop at the column's ends;
 *  left/right go to the nearest non-empty column that way, same row or its
 *  last card. With no cursor on the board, the first card. */
export function step(columns: Task[][], id: string | null, dir: Direction): string | undefined {
  const col = columns.findIndex((cards) => cards.some((task) => task.id === id));
  if (col < 0) return columns.find((cards) => cards.length)?.[0].id;
  const cards = columns[col];
  const row = cards.findIndex((task) => task.id === id);
  if (dir === "up" || dir === "down") {
    return cards[Math.max(0, Math.min(cards.length - 1, row + (dir === "down" ? 1 : -1)))].id;
  }
  const by = dir === "right" ? 1 : -1;
  for (let c = col + by; c >= 0 && c < columns.length; c += by) {
    if (columns[c].length) return columns[c][Math.min(row, columns[c].length - 1)].id;
  }
  return id ?? undefined;
}

export type BoardCommand =
  | { kind: "step"; dir: Direction }
  | { kind: "goto"; at: "first" | "last" }
  | { kind: "status"; by: 1 | -1 }
  | { kind: "shift"; by: 1 | -1 }
  | { kind: "open" }
  | { kind: "toggle" }
  | { kind: "delete" }
  | { kind: "undo" }
  | { kind: "compose" }
  | { kind: "flip" };

const SINGLE = new Map<string, BoardCommand>([
  ["j", { kind: "step", dir: "down" }],
  ["ArrowDown", { kind: "step", dir: "down" }],
  ["k", { kind: "step", dir: "up" }],
  ["ArrowUp", { kind: "step", dir: "up" }],
  ["h", { kind: "step", dir: "left" }],
  ["ArrowLeft", { kind: "step", dir: "left" }],
  ["l", { kind: "step", dir: "right" }],
  ["ArrowRight", { kind: "step", dir: "right" }],
  ["G", { kind: "goto", at: "last" }],
  ["H", { kind: "status", by: -1 }],
  ["L", { kind: "status", by: 1 }],
  ["J", { kind: "shift", by: 1 }],
  ["K", { kind: "shift", by: -1 }],
  ["Enter", { kind: "open" }],
  ["x", { kind: "toggle" }],
  ["u", { kind: "undo" }],
  ["o", { kind: "compose" }],
  ["R", { kind: "flip" }],
]);

/** The named keys the board reads; every other multi-letter key is not ours. */
export const BOARD_NAMED_KEYS = new Set(["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter"]);

/** No counts on the board, so digits stay the shell's page keys. */
export function parseBoardKeys(keys: string[]): BoardCommand | "pending" | "invalid" {
  const [first, second] = keys;
  if (first === "g" || first === "d") {
    if (second === undefined) return "pending";
    if (second !== first) return "invalid";
    return first === "g" ? { kind: "goto", at: "first" } : { kind: "delete" };
  }
  return SINGLE.get(first) ?? "invalid";
}
