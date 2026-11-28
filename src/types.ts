/** Domain types shared with the Rust side.
 *
 * `Task`/`TaskStatus`/`TaskPatch` and the `Focus*` types are the deserialized
 * results of `invoke(...)` and must stay in step with the serde structs in
 * src-tauri/src/model.rs by hand (JS camelCase ↔ Rust snake_case) —
 * `invoke<Task>(...)` asserts, it does not validate. The rest still describe
 * mock data for screens with no backend. */

export type PageId = "tasks" | "calendar" | "focus" | "graph" | "settings";

/** What the tasks screen is showing: one of the sidebar's smart lists, or one
 *  list by name ("Inbox" is the tasks with no list). View state, not data. */
export type TaskScope =
  | { kind: "smart"; id: "today" | "overdue" | "all" | "completed" }
  | { kind: "list"; name: string };

export type TaskStatus = "todo" | "in-progress" | "done" | "idea" | "blocked";

export interface Task {
  id: string;
  title: string;
  notes?: string;
  status: TaskStatus;
  /** ISO date (YYYY-MM-DD). Undefined means unscheduled / someday. */
  due?: string;
  /** Estimate in minutes. */
  estimateMinutes?: number;
  /** Estimate expressed as pomodoros, when the user set one. */
  pomodoros?: number;
  /** Completed work sessions on this task — the actual against `pomodoros`.
   *  Counted from the focus log on every read, always present. */
  pomodorosDone: number;
  list?: string;
  tags: string[];
  repo?: string;
  /** RFC3339 UTC stamp written when the task became done; the Completed group
   *  formats it for display. */
  completedAt?: string;
  /** ids of tasks this one depends on — drawn as graph edges. */
  dependsOn: string[];
  /** Calendar blocks, ordered by start. Always present — the backend sends an
   *  empty array for a task that has never been scheduled. */
  blocks: TaskBlock[];
}

/** One scheduled span of work on a task — mirrors `TaskBlock` in model.rs.
 *
 *  `startAt`/`endAt` are UTC instants spelled exactly `YYYY-MM-DDTHH:MM:SSZ`.
 *  The backend rejects any other spelling (no offset, no milliseconds), so
 *  build them with `toInstant` in src/data/instants.ts rather than
 *  `Date.toISOString()`, which appends `.sssZ`.
 *
 *  `tz` is the IANA zone the block was authored in, kept for calendar export;
 *  undefined means floating — render in whatever zone the app is in. */
export interface TaskBlock {
  id: string;
  taskId: string;
  startAt: string;
  endAt: string;
  tz?: string;
}

export interface GraphNode {
  id: string;
  taskId?: string;
  label: string;
  kicker: string;
  sub?: string;
  x: number;
  y: number;
  width: number;
  variant: "default" | "selected" | "idea" | "done";
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  /** Dashed edges are soft/proposed links. */
  dashed?: boolean;
  accent?: boolean;
}

export type FocusKind = "work" | "short-break" | "long-break";
export type FocusOutcome = "completed" | "skipped" | "abandoned";

/** One pomodoro or break — mirrors `FocusSession` in model.rs. Instants are
 *  canonical UTC. The derived fields are only as fresh as the read: count down
 *  from `endsAt` (present only while running), not from `remainingSeconds`. */
export interface FocusSession {
  id: string;
  taskId?: string;
  blockId?: string;
  kind: FocusKind;
  startedAt: string;
  plannedSeconds: number;
  pausedAt?: string;
  pausedSeconds: number;
  endedAt?: string;
  outcome?: FocusOutcome;
  endsAt?: string;
  remainingSeconds: number;
  elapsedSeconds: number;
  interruptions: FocusInterruption[];
}

export interface FocusInterruption {
  id: string;
  sessionId: string;
  at: string;
  note: string;
}

/** Sessions started in `[from, to)` — the local day — and their totals. */
export interface FocusDay {
  from: string;
  to: string;
  /** Completed work sessions. */
  pomodoros: number;
  /** Work time of any outcome, the open session included up to the read. */
  focusedSeconds: number;
  sessions: FocusSession[];
}

export interface CalendarAccount {
  id: string;
  name: string;
  badge: string;
  connected: boolean;
  detail: string;
  sync?: "two-way" | "read-only";
}

export interface TaskListSummary {
  name: string;
  count: number;
}

/** Partial update sent to the `update_task` command — mirrors `TaskPatch` in
 *  src-tauri/src/model.rs. An absent key leaves the column alone; `null` clears
 *  a nullable one. `list` names a list (created if new); `null` is Inbox. */
export interface TaskPatch {
  title?: string;
  status?: TaskStatus;
  notes?: string | null;
  due?: string | null;
  estimateMinutes?: number | null;
  pomodoros?: number | null;
  list?: string | null;
}
