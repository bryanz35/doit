/** App shell: the rail plus one page, with the global keybinds from the mockups. */

import { useEffect, useState } from "react";
import { AppProvider, useApp } from "./data/store";
import { Rail, NAV_ITEMS } from "./components/Rail";
import { CommandPalette } from "./components/CommandPalette";
import { Kbd } from "./components/primitives";
import { TasksPage } from "./pages/TasksPage";
import { CalendarPage } from "./pages/CalendarPage";
import { FocusPage } from "./pages/FocusPage";
import { GraphPage } from "./pages/GraphPage";
import { SettingsPage } from "./pages/SettingsPage";
import "./styles/design-system.css";
import "./styles/app.css";

function Shell() {
  const { page, setPage, paletteOpen, setPaletteOpen, selectTask, composeOpen, setComposeOpen } =
    useApp();
  // The sidebar is the full navigation; a narrow window starts on the rail so
  // the page keeps its width.
  const [railExpanded, setRailExpanded] = useState(() => window.innerWidth >= 1100);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT");

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(true);
        return;
      }
      if (event.key === "Escape") {
        // The compose row handles its own Escape while it holds focus; this is
        // the fallback for when focus has moved off it.
        if (paletteOpen) setPaletteOpen(false);
        else if (composeOpen) setComposeOpen(false);
        else selectTask(null);
        return;
      }
      if (typing || paletteOpen) return;

      // On the task list digits are vim counts (`3j`); it switches pages with
      // `g1`…`g5` itself.
      const nav = page === "tasks" ? undefined : NAV_ITEMS.find((item) => item.key === event.key);
      if (nav) {
        event.preventDefault();
        // Never unmount a page while something inside it holds focus — the
        // :focus-visible ring outlives the node it was painted around.
        if (el && el !== document.body) el.blur();
        setPage(nav.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, paletteOpen, composeOpen, setPage, setPaletteOpen, setComposeOpen, selectTask]);

  return (
    <div className="shell dt">
      <Rail
        page={page}
        onNavigate={setPage}
        expanded={railExpanded}
        onToggleExpanded={() => setRailExpanded((value) => !value)}
      />
      <main className="pane">
        {page === "tasks" && <TasksPage />}
        {page === "calendar" && <CalendarPage />}
        {page === "focus" && <FocusPage />}
        {page === "graph" && <GraphPage />}
        {page === "settings" && <SettingsPage />}
      </main>
      <CommandPalette />
      <UndoToast />
    </div>
  );
}

/** "Deleted … · Undo" while a delete can still be taken back. `u` is the task
 *  list's vim key for the same thing. */
function UndoToast() {
  const { toast, undo, page } = useApp();
  if (!toast) return null;
  return (
    <div className="dt-float app-toast" role="status">
      {toast.message}
      <button type="button" className="dt-btn dt-btn-plain" onClick={undo}>
        Undo
      </button>
      {page === "tasks" && <Kbd>u</Kbd>}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
