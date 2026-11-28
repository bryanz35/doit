/** A calendar button and the month it pops over — a small Calendar-style date
 *  picker drawn from the design tokens, in place of the webview's native date
 *  input (which WebKitGTK renders in GTK's own look, if at all).
 *
 *  Weeks start on Monday, like the calendar page, and every month shows six of
 *  them so the popover never changes height. Keys: arrows move a day / a week,
 *  PageUp/PageDown a month, Home/End the week's ends, Enter or Space picks, Esc
 *  closes. A press outside, Tab-ing away, or scrolling what is under it closes
 *  it too.
 *
 *  It is `position: fixed`, placed from the button's rect, so the sheet's
 *  `overflow` cannot clip it. */

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { useApp } from "../data/store";
import { addDays, addMonths, parseIso, startOfWeek } from "../data/instants";
import { CalendarIcon } from "./icons";

const DOW = ["M", "T", "W", "T", "F", "S", "S"];
const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
/** Gap between the button and the popover, and the popover and the window edge. */
const GAP_PX = 6;
const EDGE_PX = 8;

export function DatePicker({
  value,
  onPick,
  label = "Pick a date",
}: {
  /** YYYY-MM-DD, or undefined for none. */
  value?: string;
  onPick: (iso: string) => void;
  label?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };

  return (
    <span className="date-pick">
      <button
        ref={trigger}
        type="button"
        className="dt-btn dt-btn-icon"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <CalendarIcon size={14} />
      </button>
      {open && (
        <MonthPopover
          trigger={trigger}
          value={value}
          label={label}
          onPick={(iso) => {
            close(true);
            onPick(iso);
          }}
          onClose={close}
        />
      )}
    </span>
  );
}

function MonthPopover({
  trigger,
  value,
  label,
  onPick,
  onClose,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
  value?: string;
  label: string;
  onPick: (iso: string) => void;
  onClose: (refocus: boolean) => void;
}) {
  const { today } = useApp();
  const pop = useRef<HTMLDivElement>(null);
  /** The day with keyboard focus; the month shown is always its month. */
  const [focused, setFocused] = useState(value ?? today);
  /** Whether the next render should move DOM focus onto `focused` — true for
   *  keys and on open, false for the ‹ › buttons, which keep their own focus. */
  const wantFocus = useRef(true);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const moveTo = (iso: string, focus = true) => {
    wantFocus.current = focus;
    setFocused(iso);
  };

  // Below the button with right edges aligned, flipped above when the window
  // runs out, and kept inside it sideways. Before paint, so it never flashes.
  useLayoutEffect(() => {
    const el = pop.current;
    const button = trigger.current;
    if (!el || !button) return;
    const at = button.getBoundingClientRect();
    const { width, height } = el.getBoundingClientRect();
    const below = at.bottom + GAP_PX + height <= window.innerHeight - EDGE_PX;
    el.style.top = `${below ? at.bottom + GAP_PX : Math.max(EDGE_PX, at.top - GAP_PX - height)}px`;
    el.style.left = `${Math.min(window.innerWidth - EDGE_PX - width, Math.max(EDGE_PX, at.right - width))}px`;
  }, [trigger]);

  useEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    pop.current?.querySelector<HTMLElement>(`[data-date="${focused}"]`)?.focus();
  }, [focused]);

  // A press outside closes it (the trigger toggles it itself); so does any
  // scroll or resize, which would leave it floating away from its button.
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!pop.current?.contains(target) && !trigger.current?.contains(target)) closeRef.current(false);
    };
    const onMove = (event: Event) => {
      if (!pop.current?.contains(event.target as Node)) closeRef.current(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [trigger]);

  const onKeyDown = (event: KeyboardEvent) => {
    // While it is open the keys are its own: the list's vim keys and the
    // shell's Esc (which would close the whole sheet) must not see them.
    event.stopPropagation();
    const dow = (parseIso(focused).getDay() + 6) % 7;
    if (event.key in STEPS) moveTo(addDays(focused, STEPS[event.key]));
    else if (event.key === "PageUp") moveTo(addMonths(focused, -1));
    else if (event.key === "PageDown") moveTo(addMonths(focused, 1));
    else if (event.key === "Home") moveTo(addDays(focused, -dow));
    else if (event.key === "End") moveTo(addDays(focused, 6 - dow));
    else if (event.key === "Escape") onClose(true);
    else return; // Enter/Space press the focused day's button; Tab moves on
    event.preventDefault();
  };

  const month = parseIso(focused).getMonth();
  const first = startOfWeek(`${focused.slice(0, 8)}01`);
  const days = Array.from({ length: 42 }, (_, index) => addDays(first, index));
  const title = parseIso(focused).toLocaleDateString(undefined, { month: "long", year: "numeric" });

  return (
    <div
      ref={pop}
      className="date-pop"
      role="dialog"
      aria-label={label}
      onKeyDown={onKeyDown}
      // Tab-ing out closes it. Only a known destination counts: a click on a
      // button that takes no focus (WebKit's way) blurs to nowhere.
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (next && !event.currentTarget.contains(next)) onClose(false);
      }}
    >
      <div className="date-pop-head">
        <span className="date-pop-title" aria-live="polite">
          {title}
        </span>
        <button
          type="button"
          className="dt-btn dt-btn-icon"
          aria-label="Previous month"
          onClick={() => moveTo(addMonths(focused, -1), false)}
        >
          ‹
        </button>
        <button type="button" className="dt-btn date-pop-today-btn" onClick={() => moveTo(today, false)}>
          Today
        </button>
        <button
          type="button"
          className="dt-btn dt-btn-icon"
          aria-label="Next month"
          onClick={() => moveTo(addMonths(focused, 1), false)}
        >
          ›
        </button>
      </div>
      <div className="date-pop-grid">
        {DOW.map((day, index) => (
          <span key={index} className="date-pop-dow" aria-hidden="true">
            {day}
          </span>
        ))}
        {days.map((iso) => {
          const date = parseIso(iso);
          const classes = ["date-pop-day"];
          if (date.getMonth() !== month) classes.push("date-pop-outside");
          if (iso === today) classes.push("date-pop-is-today");
          return (
            <button
              key={iso}
              type="button"
              data-date={iso}
              className={classes.join(" ")}
              tabIndex={iso === focused ? 0 : -1}
              aria-pressed={iso === value}
              aria-current={iso === today ? "date" : undefined}
              aria-label={date.toLocaleDateString(undefined, {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
              onClick={() => onPick(iso)}
            >
              {date.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}
