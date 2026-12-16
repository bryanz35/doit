/** App state.
 *
 * BACKEND SEAM: this is the only file that calls `invoke`. Every mutation sends
 * a command to Rust and folds the row it returns back into local state, so the
 * database stays the source of truth for derived fields (ids, completedAt).
 * Pages never see `invoke` — they call the functions on this context. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  FocusDay,
  FocusKind,
  FocusOutcome,
  FocusSession,
  PageId,
  Task,
  TaskPatch,
  TaskScope,
} from "../types";
import { parseQuickAdd } from "./quickadd";
import { addDays, atMinutes, localZone } from "./instants";
import { focusPrefs, minutesFor, type FocusPrefs } from "./focusplan";
import { todayIso, useToday } from "./clock";

/** A done-but-reversible action: the toast shows `message` with an Undo
 *  button for TOAST_MS. `undo` reverses it; `expire` runs if nobody did. */
interface Toast {
  message: string;
  undo: () => void;
  expire?: () => void;
}

/** How long an undo stays on offer. */
const TOAST_MS = 6000;

interface AppState {
  /** Every task, minus the ones whose delete is still waiting on its toast. */
  tasks: Task[];
  /** List names, alphabetical. Inbox (no list) is never one of them. */
  lists: string[];
  /** Task shown in the detail pane / focus screen. */
  selectedTaskId: string | null;
  page: PageId;
  paletteOpen: boolean;
  /** Whether the tasks screen is showing its compose row. Lives here, not in
   *  TasksPage, so the `N` keybind and the palette can open it from anywhere. */
  composeOpen: boolean;
  /** Which smart list or list the tasks screen shows. Here rather than in
   *  TasksPage because the sidebar, which lives in the shell, sets it. */
  scope: TaskScope;

  /** False until the first `list_tasks` settles, so an empty list can be told
   *  apart from a list that has not arrived yet. */
  loaded: boolean;
  /** Message from the last failed command, already formatted by AppError. */
  error: string | null;

  setPage: (page: PageId) => void;
  selectTask: (id: string | null) => void;
  toggleTask: (id: string) => void;
  /** Takes one line of quick-add text, filed in `list` unless the line names
   *  its own `/list`; resolves to the created row, or null if it had no title
   *  or the command failed. */
  addTask: (input: string, list?: string) => Promise<Task | null>;
  updateTask: (id: string, patch: TaskPatch) => void;
  setTaskTags: (id: string, tags: string[]) => void;
  /** Replace what `id` depends on (the tasks that block it). Resolves false,
   *  with `error` set, when the backend refuses — a cycle, say. */
  setTaskDeps: (id: string, dependsOn: string[]) => Promise<boolean>;
  /** Reverse one link: `blocker` blocks `blocked` becomes the other way round.
   *  The original is put back if the reversed link is refused. */
  flipDep: (blocker: string, blocked: string) => Promise<boolean>;
  /** Hides the tasks at once and deletes them when the undo toast expires. */
  deleteTasks: (ids: string[]) => void;
  /** Put a task directly before or after another in the manual order. */
  moveTask: (id: string, anchorId: string, after: boolean) => void;
  /** Each resolves to the stored name, or null with `error` set. */
  createList: (name: string) => Promise<string | null>;
  renameList: (name: string, to: string) => Promise<string | null>;
  /** Its tasks move to Inbox; undoable from the toast. */
  deleteList: (name: string) => void;
  /** The toast on offer, if any, and the action that reverses it. */
  toast: { message: string } | null;
  undo: () => void;
  /** Schedule a span of work on a task. `startAt`/`endAt` are canonical UTC
   *  instants — build them with the helpers in ./instants. The block's id is
   *  minted by the backend, which returns the whole task back. */
  addBlock: (taskId: string, startAt: string, endAt: string) => void;
  /** Move or resize a block. Replaces the whole span: a drag or a resize
   *  always knows both ends, and the backend has no patch shape for blocks. */
  updateBlock: (blockId: string, startAt: string, endAt: string) => void;
  deleteBlock: (blockId: string) => void;
  /** Write every block — and with `includeDue`, every open due date — to
   *  `doit.ics` in Downloads. Resolves to the path, or null with `error` set. */
  exportIcs: (includeDue: boolean) => Promise<string | null>;

  /** Stored settings; a missing key means the frontend default. */
  settings: Record<string, string>;
  /** Write one setting, or with `null` reset it to its default. */
  setSetting: (key: string, value: string | null) => void;
  /** Timer lengths and goal, parsed out of `settings` with defaults. */
  focusPrefs: FocusPrefs;

  /** The open focus session, if any. Count down from its `endsAt`. */
  focus: FocusSession | null;
  /** Today's sessions and totals; null until the first read settles. */
  focusDay: FocusDay | null;
  /** Start a session of `kind`, its length taken from `focusPrefs`. */
  /** Each focus command settles once state is re-read, so two can be chained
   *  (finish, then start a break); failures land in `error`, never reject. */
  startFocus: (kind: FocusKind, taskId?: string) => Promise<void>;
  pauseFocus: () => Promise<void>;
  resumeFocus: () => Promise<void>;
  finishFocus: (outcome: FocusOutcome) => Promise<void>;
  logInterruption: (note: string) => Promise<void>;

  setPaletteOpen: (open: boolean) => void;
  setComposeOpen: (open: boolean) => void;
  setScope: (scope: TaskScope) => void;

  today: string;
  taskById: (id: string | null | undefined) => Task | undefined;
}

const AppContext = createContext<AppState | null>(null);

const PAGES: PageId[] = ["tasks", "calendar", "focus", "board", "settings"];

function pageFromHash(): PageId {
  const hash = window.location.hash.replace("#", "");
  return PAGES.includes(hash as PageId) ? (hash as PageId) : "tasks";
}

/** A rejected `invoke` throws whatever the command's `Err` serialized to — for
 *  AppError that is the `#[error("...")]` string. Anything else is a bug on our
 *  side (bad command name, missing handler entry) and still needs showing. */
function messageOf(err: unknown): string {
  return typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [lists, setLists] = useState<string[]>([]);
  // Ids whose delete waits on the toast: hidden everywhere, still in the DB.
  const [hidden, setHidden] = useState<string[]>([]);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastRef = useRef<Toast | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The rail is the real navigation; the hash just makes a page deep-linkable
  // (handy in the browser during development).
  const [page, setPage] = useState<PageId>(pageFromHash());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [scope, setScope] = useState<TaskScope>({ kind: "smart", id: "all" });
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [focus, setFocus] = useState<FocusSession | null>(null);
  const [focusDay, setFocusDay] = useState<FocusDay | null>(null);

  // Rolls over at midnight: the window can stay open for days, and every
  // overdue/today/later split downstream reads this.
  const today = useToday();

  /** Replace one task in place, keeping the backend's ordering. */
  const merge = useCallback((task: Task) => {
    setTasks((current) => current.map((t) => (t.id === task.id ? task : t)));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [rows, names] = await Promise.all([
        invoke<Task[]>("list_tasks"),
        invoke<string[]>("list_lists"),
      ]);
      setTasks(rows);
      setLists(names);
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Naming a list in a patch or a quick-add line can create it. */
  const reloadLists = useCallback(async () => {
    setLists(await invoke<string[]>("list_lists"));
  }, []);

  // One undo level: a new toast commits the one it replaces.
  const showToast = useCallback((next: Toast) => {
    const previous = toastRef.current;
    toastRef.current = next;
    setToast(next);
    previous?.expire?.();
  }, []);

  const undo = useCallback(() => {
    const current = toastRef.current;
    if (!current) return;
    toastRef.current = null;
    setToast(null);
    current.undo();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      if (toastRef.current !== toast) return;
      toastRef.current = null;
      setToast(null);
      toast.expire?.();
    }, TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const toggleTask = useCallback(
    async (id: string) => {
      try {
        merge(await invoke<Task>("toggle_task", { id }));
        setError(null);
      } catch (err) {
        setError(messageOf(err));
      }
    },
    [merge],
  );

  const addTask = useCallback(
    async (input: string, list?: string): Promise<Task | null> => {
      const parsed = parseQuickAdd(input, todayIso());
      if (!parsed.title) return null;
      try {
        // The id and sort order come from the store, so the created row is
        // appended as returned rather than guessed at here. `due: undefined` is
        // omitted by Tauri's serializer, which the Option<String> reads as an
        // unscheduled task — that is what `@someday` asks for.
        let task = await invoke<Task>("create_task", {
          title: parsed.title,
          due: parsed.due ?? undefined,
          list: parsed.list ?? list,
        });
        // Shown as soon as it exists, so a failed follow-up below cannot leave a
        // saved task off screen (and a retry would then add it twice).
        const created = task;
        setTasks((current) => [...current, created]);
        setSelectedTaskId(task.id);
        if (task.list) await reloadLists();
        // create_task takes neither of these, so they are follow-up commands.
        // Each returns the whole row, so the last one wins and stays authoritative.
        if (parsed.estimateMinutes !== undefined) {
          task = await invoke<Task>("update_task", {
            id: task.id,
            patch: { estimateMinutes: parsed.estimateMinutes },
          });
          merge(task);
        }
        if (parsed.tags.length > 0) {
          task = await invoke<Task>("set_task_tags", { id: task.id, tags: parsed.tags });
          merge(task);
        }
        setError(null);
        return task;
      } catch (err) {
        setError(messageOf(err));
        return null;
      }
    },
    [merge, reloadLists],
  );

  const updateTask = useCallback(
    async (id: string, patch: TaskPatch) => {
      try {
        merge(await invoke<Task>("update_task", { id, patch }));
        if (patch.list) await reloadLists();
        setError(null);
      } catch (err) {
        setError(messageOf(err));
      }
    },
    [merge, reloadLists],
  );

  const setTaskTags = useCallback(
    async (id: string, tags: string[]) => {
      try {
        merge(await invoke<Task>("set_task_tags", { id, tags }));
        setError(null);
      } catch (err) {
        setError(messageOf(err));
      }
    },
    [merge],
  );

  const setTaskDeps = useCallback(
    async (id: string, dependsOn: string[]) => {
      try {
        merge(await invoke<Task>("set_task_deps", { id, dependsOn }));
        setError(null);
        return true;
      } catch (err) {
        setError(messageOf(err));
        return false;
      }
    },
    [merge],
  );

  const flipDep = useCallback(
    async (blocker: string, blocked: string) => {
      const was = tasks.find((t) => t.id === blocked)?.dependsOn ?? [];
      const other = tasks.find((t) => t.id === blocker)?.dependsOn ?? [];
      // Out first: the backend refuses the pair both ways round as a cycle.
      try {
        merge(
          await invoke<Task>("set_task_deps", { id: blocked, dependsOn: was.filter((id) => id !== blocker) }),
        );
      } catch (err) {
        setError(messageOf(err));
        return false;
      }
      try {
        merge(await invoke<Task>("set_task_deps", { id: blocker, dependsOn: [...other, blocked] }));
        setError(null);
        return true;
      } catch (err) {
        setError(messageOf(err));
        try {
          merge(await invoke<Task>("set_task_deps", { id: blocked, dependsOn: was }));
        } catch {
          // The refusal above is the message worth showing; refresh() would
          // show what actually stuck.
        }
        return false;
      }
    },
    [tasks, merge],
  );

  // Deferred rather than undone: a deleted row takes its blocks and edges with
  // it, which no command can put back. If the app closes first, the tasks
  // survive — the safe way round.
  const deleteTasks = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const unhide = () => setHidden((current) => current.filter((id) => !ids.includes(id)));
      setHidden((current) => [...current, ...ids]);
      setSelectedTaskId((current) => (current && ids.includes(current) ? null : current));
      const title = ids.length === 1 ? tasks.find((t) => t.id === ids[0])?.title : undefined;
      showToast({
        message: title ? `Deleted “${title}”` : `Deleted ${ids.length} tasks`,
        undo: unhide,
        expire: async () => {
          for (const id of ids) {
            try {
              await invoke<void>("delete_task", { id });
              setTasks((current) => current.filter((t) => t.id !== id));
              setError(null);
            } catch (err) {
              setError(messageOf(err));
            }
          }
          unhide(); // gone from `tasks` by now, or back on screen if it failed
        },
      });
    },
    [tasks, showToast],
  );

  const moveTask = useCallback(async (id: string, anchorId: string, after: boolean) => {
    try {
      const moved = await invoke<Task>("move_task", { id, anchorId, after });
      // The backend puts it directly beside the anchor in the one global order,
      // so the same splice here matches what `list_tasks` would now return.
      setTasks((current) => {
        const rest = current.filter((t) => t.id !== id);
        const at = rest.findIndex((t) => t.id === anchorId);
        if (at < 0) return current;
        rest.splice(after ? at + 1 : at, 0, moved);
        return rest;
      });
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);

  const createList = useCallback(
    async (name: string) => {
      try {
        const created = await invoke<string>("create_list", { name });
        await reloadLists();
        setError(null);
        return created;
      } catch (err) {
        setError(messageOf(err));
        return null;
      }
    },
    [reloadLists],
  );

  // A rename or delete cascades into every task in the list, so both re-read
  // everything rather than patch rows here.
  const renameList = useCallback(
    async (name: string, to: string) => {
      try {
        const renamed = await invoke<string>("rename_list", { name, to });
        setScope((current) =>
          current.kind === "list" && current.name === name ? { kind: "list", name: renamed } : current,
        );
        await refresh();
        return renamed;
      } catch (err) {
        setError(messageOf(err));
        return null;
      }
    },
    [refresh],
  );

  const deleteList = useCallback(
    async (name: string) => {
      // Undo is a redo: make the list again and file the same tasks back in.
      const members = tasks.filter((t) => t.list === name && !hidden.includes(t.id)).map((t) => t.id);
      try {
        await invoke<void>("delete_list", { name });
        setScope((current) =>
          current.kind === "list" && current.name === name ? { kind: "smart", id: "all" } : current,
        );
        await refresh();
        showToast({
          message: `Deleted list “${name}”`,
          undo: async () => {
            let failure: string | null = null;
            try {
              await invoke<string>("create_list", { name });
              for (const id of members) {
                await invoke<Task>("update_task", { id, patch: { list: name } });
              }
            } catch (err) {
              failure = messageOf(err);
            }
            await refresh();
            if (failure) setError(failure);
            else setScope({ kind: "list", name });
          },
        });
      } catch (err) {
        setError(messageOf(err));
      }
    },
    [tasks, hidden, refresh, showToast],
  );

  // Blocks. add/update return the whole task like every other mutation, so they
  // fold through `merge`; delete returns nothing, so the row is dropped locally
  // — the only place in this file where state moves without the backend saying
  // what the new row looks like.
  const addBlock = useCallback(
    async (taskId: string, startAt: string, endAt: string) => {
      try {
        merge(await invoke<Task>("add_block", { taskId, startAt, endAt, tz: localZone() }));
        setError(null);
      } catch (err) {
        setError(messageOf(err));
      }
    },
    [merge],
  );

  const updateBlock = useCallback(
    async (blockId: string, startAt: string, endAt: string) => {
      try {
        merge(await invoke<Task>("update_block", { blockId, startAt, endAt, tz: localZone() }));
        setError(null);
      } catch (err) {
        setError(messageOf(err));
      }
    },
    [merge],
  );

  // `delete_block` takes `id`, unlike `update_block`'s `blockId` — the arg keys
  // follow the Rust signatures, which differ.
  const deleteBlock = useCallback(async (blockId: string) => {
    try {
      await invoke<void>("delete_block", { id: blockId });
      setTasks((current) =>
        current.map((task) =>
          task.blocks.some((block) => block.id === blockId)
            ? { ...task, blocks: task.blocks.filter((block) => block.id !== blockId) }
            : task,
        ),
      );
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);

  const exportIcs = useCallback(async (includeDue: boolean) => {
    try {
      const path = await invoke<string>("export_ics", { includeDue });
      setError(null);
      return path;
    } catch (err) {
      setError(messageOf(err));
      return null;
    }
  }, []);

  // Settings. `set_setting` returns nothing, so the map is updated locally once
  // the write succeeds.
  useEffect(() => {
    invoke<Record<string, string>>("get_settings").then(setSettings, (err) =>
      setError(messageOf(err)),
    );
  }, []);

  const setSetting = useCallback(async (key: string, value: string | null) => {
    try {
      await invoke<void>("set_setting", { key, value: value ?? undefined });
      setSettings((current) => {
        const next = { ...current };
        if (value === null) delete next[key];
        else next[key] = value;
        return next;
      });
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);

  const prefs = useMemo(() => focusPrefs(settings), [settings]);

  // Focus. Every focus command returns the session it touched; an ended one is
  // no longer "open", and any change moves the day's totals, so the day is
  // re-read after each — it is one small query. Tasks are re-read too: a
  // session that closed moves its task's `pomodorosDone`.
  const loadFocus = useCallback(async () => {
    const [open, day] = await Promise.all([
      invoke<FocusSession | null>("current_focus"),
      invoke<FocusDay>("focus_day", {
        from: atMinutes(today, 0),
        to: atMinutes(addDays(today, 1), 0),
      }),
      refresh(),
    ]);
    setFocus(open);
    setFocusDay(day);
  }, [today, refresh]);

  const runFocus = useCallback(
    async (command: string, args?: Record<string, unknown>) => {
      try {
        await invoke<FocusSession | null>(command, args);
        await loadFocus();
        setError(null);
      } catch (err) {
        setError(messageOf(err));
      }
    },
    [loadFocus],
  );

  // Re-read on mount, at midnight (`today` moves), and whenever the alarm
  // closes a session that ran out.
  useEffect(() => {
    loadFocus().catch((err) => setError(messageOf(err)));
    let gone = false;
    let unlisten: (() => void) | undefined;
    listen<FocusSession>("focus-ended", () => {
      loadFocus().catch((err) => setError(messageOf(err)));
    }).then((stop) => (gone ? stop() : (unlisten = stop)));
    return () => {
      gone = true;
      unlisten?.();
    };
  }, [loadFocus]);

  const startFocus = useCallback(
    (kind: FocusKind, taskId?: string) =>
      runFocus("start_focus", {
        kind,
        taskId,
        plannedSeconds: minutesFor(kind, prefs) * 60,
      }),
    [runFocus, prefs],
  );
  const pauseFocus = useCallback(() => runFocus("pause_focus"), [runFocus]);
  const resumeFocus = useCallback(() => runFocus("resume_focus"), [runFocus]);
  const finishFocus = useCallback(
    (outcome: FocusOutcome) => runFocus("finish_focus", { outcome }),
    [runFocus],
  );
  const logInterruption = useCallback(
    (note: string) => runFocus("log_interruption", { note }),
    [runFocus],
  );

  const visible = useMemo(
    () => (hidden.length ? tasks.filter((task) => !hidden.includes(task.id)) : tasks),
    [tasks, hidden],
  );

  const value = useMemo<AppState>(
    () => ({
      tasks: visible,
      lists,
      selectedTaskId,
      page,
      paletteOpen,
      composeOpen,
      scope,
      loaded,
      error,
      setPage,
      selectTask: setSelectedTaskId,
      toggleTask,
      addTask,
      updateTask,
      setTaskTags,
      setTaskDeps,
      flipDep,
      deleteTasks,
      moveTask,
      createList,
      renameList,
      deleteList,
      toast: toast && { message: toast.message },
      undo,
      addBlock,
      updateBlock,
      deleteBlock,
      exportIcs,
      settings,
      setSetting,
      focusPrefs: prefs,
      focus,
      focusDay,
      startFocus,
      pauseFocus,
      resumeFocus,
      finishFocus,
      logInterruption,
      setPaletteOpen,
      setComposeOpen,
      setScope,
      today,
      taskById: (id) => (id ? visible.find((task) => task.id === id) : undefined),
    }),
    [
      visible,
      lists,
      selectedTaskId,
      page,
      paletteOpen,
      composeOpen,
      scope,
      loaded,
      error,
      toggleTask,
      addTask,
      updateTask,
      setTaskTags,
      setTaskDeps,
      flipDep,
      deleteTasks,
      moveTask,
      createList,
      renameList,
      deleteList,
      toast,
      undo,
      addBlock,
      updateBlock,
      deleteBlock,
      exportIcs,
      settings,
      setSetting,
      prefs,
      focus,
      focusDay,
      startFocus,
      pauseFocus,
      resumeFocus,
      finishFocus,
      logInterruption,
      today,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp must be used inside <AppProvider>");
  return value;
}
