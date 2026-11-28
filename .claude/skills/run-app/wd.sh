#!/usr/bin/env bash
# Drive the real doit app over WebDriver (tauri-driver -> WebKitWebDriver). Usage: see SKILL.md.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
ST=$ROOT/src-tauri/target/wd
WD=http://127.0.0.1:4444
mkdir -p "$ST"

# j '<js expr over process.argv>' args... -> JSON, so shell quoting never breaks the payload
j() { node -e "console.log(JSON.stringify($1))" "${@:2}"; }
req() {
  [[ -f $ST/sid ]] || { echo "not running: $0 start" >&2; exit 1; }
  curl -s -X "$1" "$WD/session/$(<"$ST/sid")$2" -H 'content-type: application/json' ${3:+-d "$3"}
}
# print a WebDriver response's value (or value[key]); exit 1 on a WebDriver error
val() { node -e '
const r = JSON.parse(require("fs").readFileSync(0, "utf8")).value
if (r && r.error) { console.error(`${r.error}: ${r.message}`); process.exit(1) }
const v = process.argv[1] ? r[process.argv[1]] : r
if (v != null) console.log(typeof v === "string" ? v : JSON.stringify(v))' "$@"; }
# element id for a CSS selector, or XPath when it starts with / or (
el() {
  local using="css selector"; [[ $1 == /* || $1 == \(* ]] && using=xpath
  req POST /element "$(j '{using: process.argv[1], value: process.argv[2]}' "$using" "$1")" |
    val element-6066-11e4-a52e-4f735466cecf
}
wait_url() { for _ in $(seq 40); do curl -s -o /dev/null "$1" && return; sleep 0.5; done; echo "timed out on $1, see $ST/*.log" >&2; exit 1; }
# own process group, so stop can kill the whole tree
spawn() { local name=$1; shift; setsid "$@" >"$ST/$name.log" 2>&1 </dev/null & echo $! >"$ST/$name.pid"; }

case ${1:-} in
start)
  [[ -f $ST/sid ]] && { echo "already running; $0 stop first" >&2; exit 1; }
  cargo build -q --manifest-path "$ROOT/src-tauri/Cargo.toml"
  # the debug binary loads devUrl, so reuse a running vite (e.g. from `npm run tauri dev`) or start one
  curl -s -o /dev/null http://localhost:1420 || (cd "$ROOT" && spawn vite node_modules/.bin/vite --port 1420 --strictPort)
  wait_url http://localhost:1420
  spawn driver env XDG_DATA_HOME="$ST/data" tauri-driver
  wait_url $WD/status
  sid=$(j '{capabilities: {alwaysMatch: {"tauri:options": {application: process.argv[1]}}}}' "$ROOT/src-tauri/target/debug/doit" |
    curl -s -X POST $WD/session -H 'content-type: application/json' -d @- | val sessionId)
  echo "$sid" >"$ST/sid"
  for _ in $(seq 40); do
    [[ $("$0" js 'return document.readyState === "complete" && document.body.innerText.trim().length > 0') == true ]] && exit 0
    sleep 0.5
  done
  echo "app did not render; try: $0 shot" >&2; exit 1 ;;
stop)
  [[ -f $ST/sid ]] && req DELETE "" >/dev/null || true
  for p in driver vite; do
    [[ -f $ST/$p.pid ]] && { kill -- -"$(<"$ST/$p.pid")" 2>/dev/null || true; rm -f "$ST/$p.pid"; }
  done
  rm -f "$ST/sid" ;;
shot) f=${2:-$ST/shot.png}; req GET /screenshot | val | base64 -d >"$f"; echo "$f" ;;
js) req POST /execute/sync "$(j '{script: process.argv[1], args: []}' "$2")" | val ;;
click) id=$(el "$2"); req POST "/element/$id/click" '{}' | val ;;
type) id=$(el "$2"); req POST "/element/$id/value" "$(j '{text: process.argv[1]}' "$3")" | val ;;
keys) # to whatever has focus; a modifier (Shift/Ctrl/Alt/Meta) stays down until the end of the string
  req POST /actions "$(j '{actions: [{type: "key", id: "kb", actions: (() => {
    const out = [], held = []
    for (const c of process.argv[1]) {
      out.push({type: "keyDown", value: c})
      if ("".includes(c)) held.push(c); else out.push({type: "keyUp", value: c})
    }
    return out.concat(held.reverse().map(c => ({type: "keyUp", value: c})))
  })()}]}' "$2")" | val ;;
*) echo "usage: $0 start | stop | shot [file] | js <script> | click <sel> | type <sel> <text> | keys <text>" >&2; exit 2 ;;
esac
