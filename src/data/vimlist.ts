/** Vim keys for the task list itself — the list is the buffer and each task a
 *  line. Parses the keys typed so far into one command; `TasksPage` carries the
 *  pending keys between presses and acts on the result. No counts: digits stay
 *  the shell's page keys, as on every other screen.
 *
 *    j k                ↓ ↑     move the selection down / up
 *    gg G               first task, last task
 *    o O                compose a new task below / above the selected one
 *    i I a A            edit the title, caret at the start / end
 *    cc C S             change the title: clear it and start typing
 *    dd dj dk           delete this task / this and the one below / above
 *    dG dgg             delete to the last / first task
 *    x                  toggle done
 *    J K                move the selected task down / up its section
 *    u                  undo the last delete (one level, while its toast shows)
 *    n N                compose at the default place, as before */

export type ListCommand =
  | { kind: "move"; by: 1 | -1 }
  | { kind: "goto"; index: "first" | "last" }
  | { kind: "open"; where: "above" | "below" }
  | { kind: "edit"; at: "start" | "end" }
  /** Open the editor on an emptied title. */
  | { kind: "change" }
  | { kind: "compose" }
  /** Delete from the selection: `line` is `dd`, `down`/`up` take one more. */
  | { kind: "delete"; span: "line" | "down" | "up" | "last" | "first" }
  | { kind: "toggle" }
  | { kind: "shift"; by: 1 | -1 }
  | { kind: "undo" };

export function parseListKeys(keys: string[]): ListCommand | "pending" | "invalid" {
  const [key, second, third] = keys;
  switch (key) {
    case "j":
    case "ArrowDown":
      return { kind: "move", by: 1 };
    case "k":
    case "ArrowUp":
      return { kind: "move", by: -1 };
    case "G":
      return { kind: "goto", index: "last" };
    case "g":
      if (second === undefined) return "pending";
      return second === "g" ? { kind: "goto", index: "first" } : "invalid";
    case "o":
      return { kind: "open", where: "below" };
    case "O":
      return { kind: "open", where: "above" };
    case "i":
    case "I":
      return { kind: "edit", at: "start" };
    case "a":
    case "A":
      return { kind: "edit", at: "end" };
    case "c":
      if (second === undefined) return "pending";
      return second === "c" ? { kind: "change" } : "invalid";
    case "C":
    case "S":
      return { kind: "change" };
    case "d":
      if (second === undefined) return "pending";
      if (second === "d") return { kind: "delete", span: "line" };
      if (second === "j" || second === "ArrowDown") return { kind: "delete", span: "down" };
      if (second === "k" || second === "ArrowUp") return { kind: "delete", span: "up" };
      if (second === "G") return { kind: "delete", span: "last" };
      if (second === "g") {
        if (third === undefined) return "pending";
        return third === "g" ? { kind: "delete", span: "first" } : "invalid";
      }
      return "invalid";
    case "x":
      return { kind: "toggle" };
    case "J":
      return { kind: "shift", by: 1 };
    case "K":
      return { kind: "shift", by: -1 };
    case "u":
      return { kind: "undo" };
    case "n":
    case "N":
      return { kind: "compose" };
    default:
      return "invalid";
  }
}
