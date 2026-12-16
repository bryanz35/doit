import { test } from "node:test";
import assert from "node:assert/strict";
import type { Task } from "../types";
import { boardColumns, openBlockers, parseBoardKeys, step } from "./board.ts";

const task = (id: string, fields: Partial<Task> = {}): Task => ({
  id,
  title: id,
  status: "todo",
  pomodorosDone: 0,
  tags: [],
  dependsOn: [],
  blocks: [],
  ...fields,
});

const ids = (columns: Task[][]) => columns.map((cards) => cards.map((t) => t.id));

test("columns follow status, keep the given order, and put 'blocked' in To do", () => {
  const tasks = [
    task("a", { status: "in-progress" }),
    task("b"),
    task("c", { status: "idea" }),
    task("d", { status: "blocked" }),
    task("e", { status: "done", completedAt: "2026-12-14T10:00:00Z" }),
  ];
  assert.deepEqual(ids(boardColumns(tasks, "2026-12-15")), [["c"], ["b", "d"], ["a"], ["e"]]);
});

test("done cards older than 14 days drop off", () => {
  const tasks = [
    task("fresh", { status: "done", completedAt: "2026-12-01T12:00:00Z" }),
    task("stale", { status: "done", completedAt: "2026-11-20T12:00:00Z" }),
    task("unstamped", { status: "done" }),
  ];
  assert.deepEqual(ids(boardColumns(tasks, "2026-12-15"))[3], ["fresh", "unstamped"]);
});

test("only open, present dependencies block", () => {
  const byId = new Map(
    [task("open"), task("done", { status: "done" })].map((t) => [t.id, t] as const),
  );
  const waiting = task("w", { dependsOn: ["open", "done", "gone"] });
  assert.deepEqual(openBlockers(waiting, byId), ["open"]);
});

test("cursor moves clamp in a column and skip empty columns sideways", () => {
  const columns = [[task("a1"), task("a2"), task("a3")], [], [task("c1")], []];
  assert.equal(step(columns, "a3", "down"), "a3");
  assert.equal(step(columns, "a1", "up"), "a1");
  assert.equal(step(columns, "a3", "right"), "c1"); // past the empty column, clamped to its last row
  assert.equal(step(columns, "c1", "right"), "c1"); // nothing further right
  assert.equal(step(columns, "c1", "left"), "a1");
  assert.equal(step(columns, null, "down"), "a1");
  assert.equal(step([[], []], null, "down"), undefined);
});

test("board keys: singles, gg/dd pending, and digits left to the shell", () => {
  assert.deepEqual(parseBoardKeys(["L"]), { kind: "status", by: 1 });
  assert.deepEqual(parseBoardKeys(["R"]), { kind: "flip" });
  assert.equal(parseBoardKeys(["g"]), "pending");
  assert.deepEqual(parseBoardKeys(["g", "g"]), { kind: "goto", at: "first" });
  assert.deepEqual(parseBoardKeys(["d", "d"]), { kind: "delete" });
  assert.equal(parseBoardKeys(["d", "j"]), "invalid");
  assert.equal(parseBoardKeys(["3"]), "invalid");
  assert.equal(parseBoardKeys(["constructor"]), "invalid");
});
