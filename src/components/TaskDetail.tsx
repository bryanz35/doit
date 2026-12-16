/** The task detail — an info sheet in the style of Reminders. Shared by the
 *  tasks list and the calendar, so clicking a row, a due chip, or a block on the
 *  grid all open the same thing.
 *
 *  Two presentations, same content: `variant="pane"` docks the sheet on the
 *  right edge of the tasks list; `variant="modal"` centres it over a scrim,
 *  which is what the calendar uses — there the tray and the hour grid already
 *  compete for the width, and a third column left the pane unreadably narrow.
 *
 *  Every field edits in place, Reminders-style: it shows the value, holds a
 *  draft while focused, and saves on Enter, Esc or blur (`SheetInput`). The
 *  due and estimate fields take the same words as quick-add's `@` and `=`;
 *  the calendar button beside Due is the app's own month popover. Blocked by /
 *  Blocks list the task's dependencies both ways and add one with a type-to-
 *  find picker — the only place outside the board's Ctrl+click to link tasks. */

import { useRef, useState, type KeyboardEvent } from "react";
import { useApp } from "../data/store";
import type { Task, TaskBlock, TaskStatus } from "../types";
import { INBOX, listColor } from "../data/scope";
import { parseDue, parseEstimate } from "../data/quickadd";
import { Kbd, dueLabel, formatMinutes } from "./primitives";
import { DatePicker } from "./DatePicker";
import { clockOf, durationMinutes, fromInstant } from "../data/instants";
import { COLUMNS, columnOf } from "../data/board";

/** "Mon 29 Sep · 09:00–10:30" — the block in the reader's own zone, whatever
 *  zone it was authored in. */
function blockLabel(block: TaskBlock): string {
  const day = fromInstant(block.startAt).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return `${day} · ${clockOf(block.startAt)}–${clockOf(block.endAt)}`;
}

export function TaskDetail({
  task,
  variant = "pane",
}: {
  task: Task;
  variant?: "pane" | "modal";
}) {
  const {
    tasks,
    selectTask,
    setPage,
    page,
    deleteBlock,
    deleteTasks,
    updateTask,
    setTaskTags,
    setTaskDeps,
    lists,
    today,
  } = useApp();
  const blockedMinutes = task.blocks.reduce(
    (sum, block) => sum + durationMinutes(block.startAt, block.endAt),
    0,
  );
  const overdue = task.status !== "done" && task.due !== undefined && task.due < today;
  const patch = (fields: Parameters<typeof updateTask>[1]) => updateTask(task.id, fields);
  // The select needs an option for whatever the task holds, even if the list
  // read has not caught up with it yet.
  const listOptions = task.list && !lists.includes(task.list) ? [...lists, task.list] : lists;
  const blockers = tasks.filter((t) => task.dependsOn.includes(t.id));
  const dependents = tasks.filter((t) => t.dependsOn.includes(task.id));
  // Linking to a done task would block nothing, so the pickers offer open ones.
  const open = tasks.filter((t) => t.status !== "done" && t.id !== task.id);

  const body = (
    <aside
      key={task.id}
      className={variant === "modal" ? "dt-sheet task-sheet-modal" : "dt-sheet task-sheet-docked"}
      data-color={listColor(task.list)}
      role={variant === "modal" ? "dialog" : undefined}
      aria-modal={variant === "modal" ? true : undefined}
      aria-label={task.title}
      /* the scrim below closes on click; a click inside the sheet must not */
      onClick={variant === "modal" ? (event) => event.stopPropagation() : undefined}
    >
      <div className="dt-sheet-head">
        <SheetInput
          className="task-sheet-title"
          label="Title"
          value={task.title}
          commit={(text) => {
            const title = text.trim();
            if (!title) return false;
            patch({ title });
          }}
        />
        <button
          type="button"
          className="task-sheet-close"
          aria-label="Close"
          onClick={() => selectTask(null)}
        >
          <Kbd>Esc</Kbd>
        </button>
      </div>
      <SheetInput
        multiline
        className="task-sheet-notes"
        label="Notes"
        placeholder="Notes"
        value={task.notes ?? ""}
        commit={(text) => patch({ notes: text.trim() ? text : null })}
      />

      <div className="dt-group">
        <div className="dt-field">
          <span className="dt-field-label">Status</span>
          <select
            className="task-sheet-input task-sheet-select"
            aria-label="Status"
            value={columnOf(task.status)}
            onChange={(event) => patch({ status: event.currentTarget.value as TaskStatus })}
          >
            {COLUMNS.map((column) => (
              <option key={column.status} value={column.status}>
                {column.label}
              </option>
            ))}
          </select>
        </div>
        <div className="dt-field">
          <span className="dt-field-label">Due</span>
          <SheetInput
            className={overdue ? "dt-overdue" : undefined}
            label="Due date"
            placeholder="Someday"
            value={task.due ? dueLabel(task.due, today) : ""}
            commit={(text) => {
              const word = text.trim().replace(/^@/, "");
              const due = word ? parseDue(word, today) : null;
              if (due === undefined) return false;
              patch({ due });
            }}
          />
          <DatePicker label="Pick a due date" value={task.due} onPick={(due) => patch({ due })} />
          {task.due && (
            <button
              type="button"
              className="dt-btn dt-btn-icon task-sheet-clear"
              aria-label="Clear the due date"
              onClick={() => patch({ due: null })}
            >
              ×
            </button>
          )}
        </div>
        <div className="dt-field">
          <span className="dt-field-label">Estimate</span>
          <SheetInput
            label="Estimate"
            placeholder="None"
            value={task.estimateMinutes ? formatMinutes(task.estimateMinutes) : ""}
            commit={(text) => {
              const word = text.replace(/\s+/g, "").replace(/^=/, "");
              const estimateMinutes = word ? parseEstimate(word) : null;
              if (estimateMinutes === undefined) return false;
              patch({ estimateMinutes });
            }}
          />
        </div>
        <div className="dt-field">
          <span className="dt-field-label">Pomodoros</span>
          {task.pomodorosDone > 0 && (
            <span className="dt-muted task-sheet-done">{task.pomodorosDone} done</span>
          )}
          <SheetInput
            label="Pomodoros"
            placeholder="None"
            value={task.pomodoros ? String(task.pomodoros) : ""}
            commit={(text) => {
              const count = text.trim();
              if (!count) return patch({ pomodoros: null });
              if (!/^\d+$/.test(count) || Number(count) === 0) return false;
              patch({ pomodoros: Number(count) });
            }}
          />
        </div>
        <div className="dt-field">
          <span className="dt-field-label">List</span>
          <select
            className="task-sheet-input task-sheet-select"
            aria-label="List"
            value={task.list ?? ""}
            onChange={(event) => patch({ list: event.currentTarget.value || null })}
          >
            <option value="">{INBOX}</option>
            {listOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <DepList
        label="Blocked by"
        linked={blockers}
        candidates={open.filter((t) => !task.dependsOn.includes(t.id))}
        onAdd={(id) => setTaskDeps(task.id, [...task.dependsOn, id])}
        onRemove={(id) => setTaskDeps(task.id, task.dependsOn.filter((dep) => dep !== id))}
      />
      <DepList
        label="Blocks"
        linked={dependents}
        candidates={open.filter((t) => !t.dependsOn.includes(task.id))}
        onAdd={(id) => {
          const other = tasks.find((t) => t.id === id);
          if (other) setTaskDeps(id, [...other.dependsOn, task.id]);
        }}
        onRemove={(id) => {
          const other = tasks.find((t) => t.id === id);
          if (other) setTaskDeps(id, other.dependsOn.filter((dep) => dep !== task.id));
        }}
      />

      <div>
        <div className="dt-blocks-head">
          <span>SCHEDULED · {task.blocks.length}</span>
          {blockedMinutes > 0 && <span>{formatMinutes(blockedMinutes)}</span>}
        </div>
        {task.blocks.length === 0 ? (
          <p className="dt-sheet-notes task-sheet-pad">
            No time blocked. Drag it onto the calendar's hour grid.
          </p>
        ) : (
          <div className="dt-group">
            {task.blocks.map((block) => (
              <div className="dt-block-line" key={block.id}>
                <span className="dt-bar" />
                {blockLabel(block)}
                <button
                  type="button"
                  className="dt-btn dt-btn-icon"
                  aria-label={`Unschedule ${blockLabel(block)}`}
                  onClick={() => deleteBlock(block.id)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="dt-sheet-tags">
        {task.tags.map((tag) => (
          <span className="dt-tag" key={tag}>
            #{tag}
            <button
              type="button"
              className="task-sheet-tag-x"
              aria-label={`Remove tag ${tag}`}
              onClick={() => setTaskTags(task.id, task.tags.filter((t) => t !== tag))}
            >
              ×
            </button>
          </span>
        ))}
        <TagAdder onAdd={(tag) => setTaskTags(task.id, [...task.tags, tag])} />
      </div>

      <div className="dt-sheet-actions">
        <button
          type="button"
          className="dt-btn dt-btn-danger task-sheet-delete"
          onClick={() => deleteTasks([task.id])}
        >
          Delete
        </button>
        {/* Pointless on the calendar — the grid is right there. */}
        {page !== "calendar" && (
          <button type="button" className="dt-btn" onClick={() => setPage("calendar")}>
            Schedule on calendar
          </button>
        )}
        <button
          type="button"
          className="dt-btn dt-btn-primary"
          onClick={() => {
            selectTask(task.id);
            setPage("focus");
          }}
        >
          Start focus
        </button>
      </div>
    </aside>
  );

  if (variant !== "modal") return body;

  return (
    /* Esc closes it through the global keybind in App.tsx; clicking the dimmed
       area is the pointer equivalent. */
    <div className="dt-scrim task-scrim" onClick={() => selectTask(null)}>
      {body}
    </div>
  );
}

/** One value in the sheet that edits in place. It shows `value`; focused, it
 *  holds a draft, saved on Enter or blur when it changed. `commit` returns
 *  false to refuse the text: on Enter the field stays open and marked invalid,
 *  on blur the draft is dropped. Esc leaves the field (and so saves), like the
 *  list's title editor — and stops there, so it does not close the sheet. */
function SheetInput({
  value,
  commit,
  label,
  placeholder,
  multiline = false,
  className,
}: {
  value: string;
  commit: (text: string) => boolean | void;
  label: string;
  placeholder?: string;
  multiline?: boolean;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  // Enter saves and then blurs; the blur must not save the same draft again.
  const saved = useRef(false);

  const save = () => draft === null || draft === value || commit(draft) !== false;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.blur();
    } else if (event.key === "Enter" && !multiline) {
      event.preventDefault();
      if (!save()) return setInvalid(true);
      saved.current = true;
      event.currentTarget.blur();
    }
  };

  const shared = {
    className: `task-sheet-input${className ? ` ${className}` : ""}`,
    "aria-label": label,
    "aria-invalid": invalid || undefined,
    placeholder,
    value: draft ?? value,
    onFocus: (event: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => {
      saved.current = false;
      setDraft(value);
      if (!multiline) event.currentTarget.select();
    },
    onChange: (event: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => {
      setDraft(event.currentTarget.value);
      setInvalid(false);
    },
    onBlur: () => {
      if (!saved.current) save();
      setDraft(null);
      setInvalid(false);
    },
    onKeyDown,
  };
  return multiline ? <textarea rows={2} {...shared} /> : <input {...shared} />;
}

/** "+ tag" at the end of the tags: Enter adds and stays for the next one; Esc
 *  or blur adds what was typed and leaves. A leading `#` is dropped, as
 *  quick-add's sigil would be. */
function TagAdder({ onAdd }: { onAdd: (tag: string) => void }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const tag = draft.trim().replace(/^#/, "");
    if (tag) onAdd(tag);
    setDraft("");
  };
  return (
    <input
      className="task-sheet-input task-sheet-tag-input"
      aria-label="Add a tag"
      placeholder="+ tag"
      value={draft}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={add}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.blur();
        } else if (event.key === "Enter") {
          event.preventDefault();
          add();
        }
      }}
    />
  );
}

/** One direction of the task's dependencies: the linked tasks (click one to
 *  open it, × to unlink) and a picker to link another. */
function DepList({
  label,
  linked,
  candidates,
  onAdd,
  onRemove,
}: {
  label: string;
  linked: Task[];
  candidates: Task[];
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const { selectTask } = useApp();
  return (
    <div>
      <div className="dt-blocks-head">
        <span>
          {label.toUpperCase()} · {linked.length}
        </span>
      </div>
      <div className="dt-group">
        {linked.map((t) => (
          <div className="dt-block-line" key={t.id} data-color={listColor(t.list)}>
            <span className="dt-bar" />
            <button
              type="button"
              className={t.status === "done" ? "task-sheet-link dt-done" : "task-sheet-link"}
              onClick={() => selectTask(t.id)}
            >
              {t.title}
            </button>
            <button
              type="button"
              className="dt-btn dt-btn-icon"
              aria-label={`Unlink ${t.title}`}
              onClick={() => onRemove(t.id)}
            >
              ×
            </button>
          </div>
        ))}
        <TaskPicker label={`Add to ${label.toLowerCase()}`} candidates={candidates} onPick={onAdd} />
      </div>
    </div>
  );
}

/** "+ add…": typing filters `candidates` by title into the lines below it;
 *  ↑/↓ move the highlight, Enter or a click picks, Esc leaves. In the sheet's
 *  flow rather than a popover, so the sheet's scroll cannot clip it. */
function TaskPicker({
  label,
  candidates,
  onPick,
}: {
  label: string;
  candidates: Task[];
  onPick: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const needle = query.trim().toLowerCase();
  const matches = needle
    ? candidates.filter((t) => t.title.toLowerCase().includes(needle)).slice(0, 6)
    : [];
  const pick = (t: Task) => {
    onPick(t.id);
    setQuery("");
    setAt(0);
  };
  return (
    <>
      <div className="dt-block-line">
        <input
          className="task-sheet-input task-sheet-pick"
          aria-label={label}
          placeholder="+ add…"
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setAt(0);
          }}
          onBlur={() => setQuery("")}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const by = event.key === "ArrowDown" ? 1 : -1;
              setAt((i) => Math.max(0, Math.min(matches.length - 1, i + by)));
            } else if (event.key === "Enter") {
              event.preventDefault();
              if (matches[at]) pick(matches[at]);
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.blur();
            }
          }}
        />
      </div>
      {matches.map((t, i) => (
        <button
          type="button"
          key={t.id}
          className="dt-block-line task-sheet-match"
          data-active={i === at || undefined}
          // A press would blur the field, which empties the query and the
          // matches before the click lands.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => pick(t)}
        >
          {t.title}
        </button>
      ))}
    </>
  );
}
