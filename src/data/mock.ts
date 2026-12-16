/** In-memory sample data for the screens that have no backend yet.
 *
 * BACKEND SEAM: tasks now come from SQLite through `src/data/store.tsx`; what is
 * left here is the settings accounts, which have no Tauri commands behind them.
 * Delete this file when they land. */

import type { CalendarAccount } from "../types";

export const calendarAccounts: CalendarAccount[] = [
  {
    id: "google",
    name: "Google Calendar",
    badge: "G",
    connected: true,
    detail: "dev@example.com · 3 calendars · synced 4m ago",
    sync: "two-way",
  },
  { id: "outlook", name: "Outlook", badge: "O", connected: false, detail: "Not connected" },
  { id: "icloud", name: "iCloud Calendar", badge: "IC", connected: false, detail: "Not connected" },
];
