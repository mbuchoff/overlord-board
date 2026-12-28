#!/usr/bin/env bash
# Robot Overlord: manage the user's top-level agents in herdr-app tabs.
#
# Usage:
#   overlord.sh roster [--json]
#   overlord.sh spawn --name <name> --cwd <dir> --tab <title> [--at <priority, default 1: the top>]
#                     [--kind claude|codex] [--effort <level>] [--resume <session>]
#                     [--command </skill>] [--resume-script <relative path>] [--compact-window <tokens>]
#                     [--task <text>]
#   overlord.sh place <terminal> [--at <priority>] [--tab <title>]
#   overlord.sh rename <terminal> <name>        keeps a snoozed tab snoozed
#   overlord.sh urgent <terminal> [--off]       focus mode switches to it once it needs the user
#   overlord.sh retire <terminal> [--yes] [--force] [--only-fleet]
#   overlord.sh snooze <terminal> (--for <45m|3h|2d> | --until <YYYY-MM-DD [HH:MM]> | --indefinitely)
#   overlord.sh wake <terminal>
#   overlord.sh suspend <terminal> [--for <45m|3h|2d> | --until <YYYY-MM-DD [HH:MM]>] [--force]
#   overlord.sh resume <suspended fleet's id or name> [--wake]
#   overlord.sh closed
#   overlord.sh reopen <closed fleet's id or name> [--at <priority, default 1: the top>]
#   overlord.sh forget <suspended or closed fleet's id or name>
#   overlord.sh restart <terminal> [--force]
#   overlord.sh job list|add|edit|pause|resume|run|open|delete|dismiss|report …   (overlord.sh job help)
#   overlord.sh trigger list|add|edit|pause|resume|delete|dismiss …   (overlord.sh trigger help)
#   overlord.sh board [--dev] [--stop | --promote | --rollback]
#
# Tab order is the user's priority order. Priority 1 is the first tab after the
# overlord's own tab. `retire` without --yes only prints what it would end.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
hc="$(command -v "${HC:-hc}" || printf '%s' "${HC:-$HOME/.local/bin/hc}")"
self="${HC_TERMINAL_ID:-}"

die() {
  printf 'overlord: %s\n' "$1" >&2
  exit "${2:-1}"
}

config_value() { node "$here/board/config.mjs" "$1"; }

usage() {
  sed -n '4,24p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

[[ -x "$hc" ]] || die "hc (herdr-core) not found"

lib() { # lib <filter> [jq args...]: run a layout.jq filter
  local filter="$1"
  shift
  # Name the folder: a bare include would load a layout.jq from the current directory.
  jq "$@" "include \"layout\" {search: \"$here\"}; $filter"
}

# Bounded run of a command (macOS has no `timeout`).
bounded() {
  local seconds="$1"
  shift
  perl -e 'alarm shift; exec @ARGV' "$seconds" "$@"
}

rpc() { # rpc <method> <params json>: print the result, or the error on stderr
  local request response
  request="$(jq -nc --arg m "$1" --argjson p "$2" '{jsonrpc: "2.0", id: 1, method: $m, params: $p}')"
  response="$(printf '%s\n' "$request" | bounded 20 "$hc" connect | jq -c 'select(.id == 1)')" \
    || die "hc connect failed during $1"
  if jq -e '.error != null' <<<"$response" >/dev/null; then
    jq -c '.error' <<<"$response" >&2
    return 3
  fi
  jq -c '.result' <<<"$response"
}

layout() { rpc doc.get '{"name":"herdr-app"}'; }

# Apply a layout.jq filter to the layout and write it back if nobody changed it
# meanwhile; on a version conflict, read it again and retry.
update_layout() { # update_layout <filter> [jq args...]
  local attempt current value
  for attempt in 1 2 3 4 5; do
    current="$(layout)"
    value="$(jq -c '.value' <<<"$current" | lib "$@" -c)" || die "layout change failed"
    if rpc doc.set "$(jq -nc --argjson v "$value" --argjson ver "$(jq '.version' <<<"$current")" \
      '{name: "herdr-app", value: $v, version: $ver}')" >/dev/null 2>&1; then
      return 0
    fi
  done
  die "the layout kept changing; gave up after 5 attempts"
}

space_id() {
  local space=""
  [[ -n "$self" ]] && space="$("$hc" get "$self" --json 2>/dev/null | jq -r '.labels["herdr.space"] // empty')"
  [[ -n "$space" ]] || space="${HERDR_SPACE:-}"
  [[ -n "$space" ]] || space="$(layout | jq -r '.value.spaces[0].id // empty')"
  [[ -n "$space" ]] || die "no herdr-app space found"
  printf '%s\n' "$space"
}

facts() { # every live terminal's facts, on every machine hc knows
  local address
  "$hc" ls --json | jq -r '.terminals[].address' | while IFS= read -r address; do
    "$hc" get "$address" --json 2>/dev/null || true
  done | jq -sc '.'
}

address_of() { "$hc" get "$1" --json 2>/dev/null | jq -er '.address' || die "no live terminal $1" 3; }

now_ms() { printf '%s000\n' "$(date +%s)"; }

cmd_roster() {
  local json=false
  [[ "${1:-}" == "--json" ]] && json=true
  local data repos real_repos
  data="$(layout | jq -c '.value' | lib 'roster($space; $self; $facts; $now)' -c \
    --arg space "$(space_id)" --arg self "$self" --argjson facts "$(facts)" --argjson now "$(now_ms)")"
  if $json; then
    jq '.' <<<"$data"
    return
  fi
  repos="$(config_value repos)" || return
  real_repos="$(cd "$repos" 2>/dev/null && pwd -P)" || real_repos="$repos"
  # macOS column merges empty fields, so every cell gets a value.
  local helpers='
    def since: if . == null then "-" elif . < 60 then "\(.)m" elif . < 2880 then "\(. / 60 | floor)h" else "\(. / 1440 | floor)d" end;
    def short: if . == null then "-" else ltrimstr($repos) | ltrimstr($real_repos) end;'
  jq -r --arg repos "${repos%/}/" --arg real_repos "${real_repos%/}/" "$helpers"'
    (["#", "FLEET", "AGENT", "STATE", "FOR", "UNSEEN", "URGENT", "WORKERS", "FOLDER"] | @tsv),
    (.tabs[] | . as $t | .agents[] | [
        $t.priority, (if ($t.tab // "") == "" then "(unnamed)" else $t.tab end), "\(.address) \(.app // "-")", .state, (.for_minutes | since),
        (if .unseen then "yes" else "-" end), (if $t.urgent then "yes" else "-" end), $t.workers, (.folder | short)] | @tsv)' <<<"$data" | column -t -s $'\t'
  if jq -e '.outside != []' <<<"$data" >/dev/null; then
    printf '\nOutside any tab:\n'
    jq -r --arg repos "${repos%/}/" --arg real_repos "${real_repos%/}/" "$helpers"'
      (["KIND", "TERMINAL", "STATE", "FOR", "FOLDER"] | @tsv),
      (.outside[] | [(if .agent then "agent" else "program" end), "\(.address) \(.name // .app // "-")",
        .state, (.for_minutes | since), (.folder | short)] | @tsv)' <<<"$data" | column -t -s $'\t'
  fi
}

# Wait until a jq condition holds for the layout: check now, then again after
# each change to the layout document (the first event is the snapshot).
wait_for_layout() { # wait_for_layout <seconds> <jq condition> [jq args...]
  local seconds="$1" line
  shift
  while IFS= read -r line; do
    if layout | jq -e "$@" >/dev/null; then
      return 0
    fi
  done < <(bounded "$seconds" "$hc" events --doc herdr-app --json 2>/dev/null)
  return 1
}

shown_terminals='[.value.spaces[].tabs[].root | .. | .terminal? // empty]'

cmd_spawn() {
  local name="" cwd="" title="" at="" kind=claude effort="" command="" resume_script="" compact_window="" task="" resume=""
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --name) name="$2"; shift 2 ;;
      --cwd) cwd="$2"; shift 2 ;;
      --tab) title="$2"; shift 2 ;;
      --at) at="$2"; shift 2 ;;
      --kind) kind="$2"; shift 2 ;;
      --effort) effort="$2"; shift 2 ;;
      --command) command="$2"; shift 2 ;;
      --resume-script) resume_script="$2"; shift 2 ;;
      --compact-window) compact_window="$2"; shift 2 ;;
      --task) task="$2"; shift 2 ;;
      --resume) resume="$2"; shift 2 ;;
      *) usage ;;
    esac
  done
  # --resume reopens an earlier conversation of the agent's, run in the same folder.
  [[ -z "$resume" || "$resume" =~ ^[0-9a-fA-F-]{36}$ ]] || die "--resume takes a session id (a UUID)"
  [[ -z "$resume" || -z "$command$resume_script" ]] || die "--resume cannot be combined with --command or --resume-script"
  [[ -z "$command$resume_script$compact_window" || "$kind" == claude ]] || die "slash commands, resume scripts and compact windows require Claude"
  [[ -z "$command" || "$command" =~ ^/[a-zA-Z0-9_:-]+$ ]] || die "--command takes a slash command"
  [[ -z "$resume_script" || ( "$resume_script" != /* && "/$resume_script/" != */../* ) ]] || die "--resume-script must be relative to the fleet folder"
  [[ -z "$compact_window" || "$compact_window" =~ ^[1-9][0-9]*$ ]] || die "--compact-window takes a positive token count"
  [[ "$name" =~ ^[a-z0-9_-]{1,32}$ ]] || die "--name must be 1-32 of a-z 0-9 - _"
  [[ -d "$cwd" ]] || die "no such directory: $cwd"
  [[ -n "$title" ]] || die "--tab is required"
  # A new task goes to the top unless the user says where: their default.
  at="${at:-1}"
  [[ "$at" =~ ^[1-9][0-9]*$ ]] || die "--at must be a priority from 1"
  cwd="$(cd "$cwd" && pwd)"

  # hc starts programs with the herdr-core server's environment, which has no
  # locale and no ~/.local/bin; give the agent the caller's so it can run hc.
  local launch=(env "PATH=$(dirname "$hc"):$PATH" "LANG=${LANG:-C.UTF-8}" "LC_ALL=${LC_ALL:-${LANG:-C.UTF-8}}")
  if [[ "$kind" == claude ]]; then
    local agent_shell
    agent_shell="$(config_value agent-shell)" || return
    [[ -z "$agent_shell" || ( -f "$agent_shell" && -x "$agent_shell" ) ]] || die "no executable shell: $agent_shell"
    [[ -z "$agent_shell" ]] || launch+=("CLAUDE_CODE_SHELL=$agent_shell")
  fi
  if [[ -n "$resume_script" && -x "$cwd/$resume_script" ]]; then
    launch+=("$cwd/$resume_script")
    [[ -n "$task" ]] && launch+=("$task")
  else
    if [[ -n "$command" ]]; then
      task="$command${task:+ $task}"
      [[ -n "$effort" ]] && launch+=("CLAUDE_CODE_EFFORT_LEVEL=$effort")
    fi
    [[ -n "$compact_window" ]] && launch+=("CLAUDE_CODE_AUTO_COMPACT_WINDOW=$compact_window")
    case "$kind" in
      claude)
        # A reopened conversation keeps the name it has. Agents run without
        # permission prompts ("yolo"), as the user chose; Codex likewise below.
        if [[ -n "$resume" ]]; then launch+=(claude --resume "$resume"); else launch+=(claude --name "$name"); fi
        launch+=(--dangerously-skip-permissions)
        # --effort only starts it there, so /effort can still change it in its tab.
        # (CLAUDE_CODE_EFFORT_LEVEL would fix it for the whole session.)
        [[ -n "$effort" ]] && launch+=(--effort "$effort")
        [[ -n "$task" ]] && launch+=("$task")
        ;;
      codex)
        # Codex retitles its pane unless its title items are emptied, so title it here.
        launch+=(sh -c 'printf "\033]0;%s\007" "$0"; exec "$@"' "$name"
          codex ${resume:+resume "$resume"} --no-daemon --dangerously-bypass-approvals-and-sandbox -c 'tui.terminal_title=[]')
        [[ -n "$effort" ]] && launch+=(-c "model_reasoning_effort=\"$effort\"")
        [[ -n "$task" ]] && launch+=("$task")
        ;;
      *) die "--kind must be claude or codex" ;;
    esac
  fi

  local space tab_id result address
  space="$(space_id)"
  # A herdr.tab id that no tab has yet makes herdr-app open a new tab with that
  # id. Choosing it here labels the agent from its first moment, so workers
  # that copy its herdr.space and herdr.tab labels join its tab.
  tab_id="tb$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
  # As the overlord's child it reports to the overlord; --outlive-parent keeps
  # it running after the overlord's session ends.
  result="$("$hc" run --bg --json --outlive-parent --name "$name" --cwd "$cwd" \
    --label "herdr.space=$space" --label "herdr.tab=$tab_id" --label "overlord=managed" \
    -- "${launch[@]}")" || die "hc could not start $name"
  address="$(jq -er '.address' <<<"$result")" || die "hc did not start $name: $result"

  wait_for_layout 20 "$shown_terminals | index(\$a) != null" --arg a "$address" || die "$name ($address) started, but herdr-app showed no tab for it within 20 s"
  update_layout 'place($space; $self; $t; $at; $name)' \
    --arg space "$space" --arg self "$self" --arg t "$address" \
    --argjson at "${at:-null}" --arg name "$title"
  layout | jq -c '.value' | lib '{address: $a, name: $n} + (priority_tabs($space; $self)[] | select(holds($a)) | {tab: .name, priority})' \
    -c --arg a "$address" --arg n "$name" --arg self "$self" --arg space "$space"
}

cmd_place() {
  [[ $# -ge 1 ]] || usage
  local target="$1" at="" title=""
  shift
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --at) at="$2"; shift 2 ;;
      --tab) title="$2"; shift 2 ;;
      *) usage ;;
    esac
  done
  [[ -n "$at$title" ]] || die "give --at, --tab or both"
  [[ -z "$at" || "$at" =~ ^[1-9][0-9]*$ ]] || die "--at must be a priority from 1"
  local address space name_json
  address="$(address_of "$target")"
  space="$(space_id)"
  name_json="$(jq -nc --arg t "$title" 'if $t == "" then null else $t end')"
  update_layout 'place($space; $self; $t; $at; $name)' \
    --arg space "$space" --arg self "$self" --arg t "$address" \
    --argjson at "${at:-null}" --argjson name "$name_json"
  layout | jq -c '.value' | lib 'priority_tabs($space; $self)[] | select(holds($a)) | {tab: .name, priority}' \
    -c --arg a "$address" --arg self "$self" --arg space "$space"
}

cmd_retire() {
  [[ $# -ge 1 ]] || usage
  local target="$1" yes=false force=false only_fleet=false
  shift
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --yes) yes=true; shift ;;
      --force) force=true; shift ;;
      --only-fleet) only_fleet=true; shift ;;
      *) usage ;;
    esac
  done
  local address space plan number stop_ticket_containers=false containers=()
  address="$(address_of "$target")"
  space="$(space_id)"
  plan="$(layout | jq -c '.value' | lib 'retire_plan($space; $self; $t; $facts)' -c \
    --arg space "$space" --arg self "$self" --arg t "$address" --argjson facts "$(facts)")" || exit 1
  # A scheduled job's chat may share its ticket workspace with the fleet doing
  # the ticket's work: --only-fleet leaves what that one runs there alone.
  if $only_fleet; then plan="$(lib only_fleet -c <<<"$plan")" || exit 1; fi

  # Ticket-number cleanup is opt-in because container names may coincide.
  number="$(jq -r '.ticket_number // empty' <<<"$plan")"
  if [[ -n "$number" ]]; then
    stop_ticket_containers="$(config_value stop-ticket-containers)" || return
  fi
  if [[ "$stop_ticket_containers" == true ]] && command -v docker >/dev/null; then
    while IFS= read -r c; do
      [[ -n "$c" ]] && containers+=("$c")
    done < <(docker ps --format '{{.Names}}' 2>/dev/null | grep -E "(^|[^0-9])${number}([^0-9]|$)" || true)
  fi
  plan="$(jq -c '. + {containers: $ARGS.positional}' --args ${containers[@]+"${containers[@]}"} <<<"$plan")"

  if ! $yes; then
    jq '.' <<<"$plan"
    return
  fi
  if [[ "$(jq '.busy | length' <<<"$plan")" -gt 0 ]] && ! $force; then
    jq '{busy}' <<<"$plan" >&2
    die "some of it is working or blocked; look first, then rerun with --force" 4
  fi

  local t
  # Hidden workers and leftover programs first, then the tab's own panes; the
  # tab closes when its last terminal ends.
  for t in $(jq -r '.end | (map(select(.why != "in the tab")) + map(select(.why == "in the tab")))[].address' <<<"$plan"); do
    "$hc" kill "$t" >/dev/null 2>&1 || true
    "$hc" rm "$t" >/dev/null 2>&1 || true
  done
  if [[ ${#containers[@]} -gt 0 ]]; then
    docker stop --timeout 10 ${containers[@]+"${containers[@]}"} >/dev/null 2>&1 || true
  fi

  # herdr-app closes the tab a moment after its last terminal ends.
  local tab_closed=false
  wait_for_layout 15 '[.value.spaces[].tabs[].id] | index($id) == null' \
    --arg id "$(jq -r '.tab.id' <<<"$plan")" && tab_closed=true

  local still=()
  for t in $(jq -r '.end[].address' <<<"$plan"); do
    "$hc" get "$t" --json 2>/dev/null | jq -e '.state == "live"' >/dev/null && still+=("$t")
  done
  if [[ ${#containers[@]} -gt 0 ]]; then
    while IFS= read -r c; do
      [[ -n "$c" ]] && still+=("container:$c")
    done < <(docker ps --format '{{.Names}}' 2>/dev/null | grep -Fx -f <(printf "%s\n" ${containers[@]+"${containers[@]}"}) || true)
  fi
  jq -c --argjson still "$(jq -nc '$ARGS.positional' --args ${still[@]+"${still[@]}"})" --argjson closed "$tab_closed" \
    '{retired: .tab.name, tab_closed: $closed, ended: [.end[].address], containers_stopped: .containers, still_running: $still}' <<<"$plan"
  [[ ${#still[@]} -eq 0 ]] && $tab_closed || exit 5
}

# The tab holding a terminal: {id, name}, or nothing.
tab_of() { # tab_of <address>
  layout | jq -c '.value' | lib 'tab_holding($space; $a) // empty | {id, name}' -c --arg a "$1" --arg space "$(space_id)"
}

snooze_js() { # snooze_js <args...>: the tab-name rules in board/snooze.mjs
  local node
  node="$(command -v node)" || die "node not found"
  "$node" "$here/board/snooze.mjs" "$@"
}

# Renames the tab holding a terminal. A snoozed one stays snoozed until the same time.
cmd_rename() {
  [[ $# -eq 2 && -n "$2" ]] || usage
  local address tab name
  address="$(address_of "$1")"
  tab="$(tab_of "$address")"
  [[ -n "$tab" ]] || die "no tab shows $address" 3
  name="$(snooze_js rename "$(jq -r '.name' <<<"$tab")" "$2")" || exit 1
  [[ -n "$name" ]] || die "no new tab name came back"
  cmd_place "$address" --tab "$name" >/dev/null
  jq -nc --arg a "$address" --arg tab "$name" '{address: $a, tab: $tab}'
}

# Mark a fleet urgent, or take the mark off: once its lead is ready for the
# user, the board's focus mode switches to it at once. The mark is a label on
# its leads, so it ends with them; suspending and reopening keep it.
cmd_urgent() {
  [[ $# -eq 1 || ( $# -eq 2 && "$2" == --off ) ]] || usage
  local address tab entry lead mark=1
  [[ $# -eq 1 ]] || mark=""
  address="$(address_of "$1")"
  tab="$(tab_of "$address")"
  [[ -n "$tab" ]] || die "no tab shows $address" 3
  entry="$(cmd_roster --json | jq -c --arg id "$(jq -r '.id' <<<"$tab")" '.tabs[] | select(.id == $id)')"
  [[ -n "$entry" ]] || die "no fleet in that tab"
  [[ "$(jq -r '.overlord' <<<"$entry")" != true ]] || die "that is the overlord's own tab"
  for lead in $(jq -r '.agents[].address' <<<"$entry"); do
    "$hc" label "$lead" "overlord.urgent=$mark" >/dev/null
  done
  jq -c --arg mark "$mark" '{tab, priority, urgent: ($mark != "")}' <<<"$entry"
}

# A snoozed fleet keeps its place; its tab name carries the wake time
# ("...12/17 9am, <name>"). The board wakes it when that time comes.
cmd_snooze() {
  [[ $# -ge 1 ]] || usage
  local target="$1" spec=""
  shift
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --for|--until) spec="$2"; shift 2 ;;
      --indefinitely) spec=never; shift ;;
      *) usage ;;
    esac
  done
  [[ -n "$spec" ]] || die "give --for <45m|3h|2d>, --until <YYYY-MM-DD [HH:MM]> or --indefinitely"
  local address tab own name
  address="$(address_of "$target")"
  tab="$(tab_of "$address")"
  [[ -n "$tab" ]] || die "no tab shows $address" 3
  if [[ -n "$self" ]]; then
    own="$(tab_of "$self")"
    [[ "$(jq -r '.id' <<<"$tab")" != "$(jq -r '.id // empty' <<<"${own:-null}")" ]] || die "that is the overlord's own tab"
  fi
  name="$(snooze_js name "$(jq -r '.name' <<<"$tab")" "$spec")" || exit 1
  [[ -n "$name" ]] || die "no new tab name came back"
  cmd_place "$address" --tab "$name" >/dev/null
  # A new snooze replaces the flag from the last time the fleet woke.
  local lead
  for lead in $(cmd_roster --json | jq -r --arg id "$(jq -r '.id' <<<"$tab")" '.tabs[] | select(.id == $id) | .agents[].address'); do
    "$hc" label "$lead" overlord.woke= overlord.wake_id= >/dev/null
  done
  # Snoozed fleets wake only while the board runs.
  [[ "${OVERLORD_BOARD_RUNNING:-}" == 1 ]] || cmd_board >/dev/null
  jq -nc --arg a "$address" --arg tab "$name" '{address: $a, tab: $tab}'
}

# Wake a snoozed fleet: take the snooze off its name, and mark its lead agents'
# latest answers unseen, so Herdr and the board flag it until the user opens it.
cmd_wake() {
  [[ $# -eq 1 ]] || usage
  local address tab snooze name tab_id lead turn seen wake_id
  address="$(address_of "$1")"
  tab="$(tab_of "$address")"
  [[ -n "$tab" ]] || die "no tab shows $address" 3
  snooze="$(snooze_js read "$(jq -r '.name' <<<"$tab")")"
  [[ -n "$snooze" ]] || die "couldn't read the tab name"
  [[ "$snooze" != null ]] || die "$(jq -r '.name' <<<"$tab") isn't snoozed"
  name="$(jq -r '.name' <<<"$snooze")"
  tab_id="$(jq -r '.id' <<<"$tab")"
  # One wake can bring back a reply the user acknowledged on an earlier wake.
  wake_id="$(node -p "require('node:crypto').randomUUID()")"
  for lead in $(cmd_roster --json | jq -r --arg id "$tab_id" '.tabs[] | select(.id == $id) | .agents[] | select(.turn > 0 or .app == "claude-code" or .app == "codex") | .address'); do
    read -r turn seen < <("$hc" get "$lead" --json | jq -r '"\(.turn // 0) \(.labels["herdr.seen"] // "0")"')
    if (( turn == 0 )); then
      # Use the same unread marker as a reopened conversation at turn zero.
      "$hc" label "$lead" "overlord.woke=$turn" "overlord.wake_id=$wake_id" overlord.unseen=1 herdr.seen= >/dev/null
    elif (( seen >= turn )); then
      "$hc" label "$lead" "overlord.woke=$turn" "overlord.wake_id=$wake_id" "herdr.seen=$((turn - 1))" >/dev/null
    else
      "$hc" label "$lead" "overlord.woke=$turn" "overlord.wake_id=$wake_id" >/dev/null
    fi
  done
  cmd_place "$address" --tab "$name" >/dev/null
  jq -nc --arg a "$address" --arg tab "$name" '{address: $a, tab: $tab, woke: true}'
}

suspend_js() { # suspend_js <args...>: the records in board/suspend.mjs
  local node
  node="$(command -v node)" || die "node not found"
  "$node" "$here/board/suspend.mjs" "$@"
}

closed_js() { # closed_js <args...>: the closed fleets the board keeps, in board/closed.mjs
  local node
  node="$(command -v node)" || die "node not found"
  "$node" "$here/board/closed.mjs" "$@"
}

# Suspend a fleet: keep what's needed to resume its leads' conversations, then
# close it as retire does. With a wake time the board resumes it then;
# without one it waits for resume. Like retire, it refuses while anything in
# the fleet is working or blocked, unless --force.
cmd_suspend() {
  [[ $# -ge 1 ]] || usage
  local target="$1" spec=never force=false
  shift
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --for|--until) spec="$2"; shift 2 ;;
      --indefinitely) spec=never; shift ;;
      --force) force=true; shift ;;
      *) usage ;;
    esac
  done
  local address tab tab_id entry plan facts record lead out status=0
  address="$(address_of "$target")"
  tab="$(tab_of "$address")"
  [[ -n "$tab" ]] || die "no tab shows $address" 3
  tab_id="$(jq -r '.id' <<<"$tab")"
  entry="$(cmd_roster --json | jq -c --arg id "$tab_id" '.tabs[] | select(.id == $id)')"
  [[ -n "$entry" ]] || die "no fleet in tab $tab_id"
  [[ "$(jq -r '.overlord' <<<"$entry")" != true ]] || die "that is the overlord's own tab"
  plan="$(cmd_retire "$address")" || exit 1
  if [[ "$(jq '.busy | length' <<<"$plan")" -gt 0 ]] && ! $force; then
    die "$(jq -r '.busy | join(", ")' <<<"$plan") is working or blocked, so nothing was closed (look first; --force closes it anyway)" 4
  fi
  # Nothing ends unless every lead can be resumed.
  # Each lead's facts, and whether its answer was still new to the user.
  facts="$(for lead in $(jq -r '.agents[].address' <<<"$entry"); do "$hc" get "$lead" --json; done \
    | jq -sc --argjson entry "$entry" 'map(. as $f | . + {unseen: ([$entry.agents[] | select(.address == $f.address) | .unseen] | first // false)})')"
  record="$(suspend_js save "$tab_id" "$(jq -r '.tab' <<<"$entry")" "$(jq -r '.priority' <<<"$entry")" "$spec" <<<"$facts")" || exit 1
  if $force; then out="$(cmd_retire "$address" --yes --force)" || status=$?; else out="$(cmd_retire "$address" --yes)" || status=$?; fi
  if (( status == 4 )); then
    # Something started working meanwhile: nothing ended, so keep it open.
    suspend_js remove "$tab_id"
    die "some of it started working; nothing was closed" 4
  fi
  [[ "$(jq -r '.wake' <<<"$record")" == null ]] || cmd_board >/dev/null
  jq -c --argjson out "${out:-null}" '{suspended: .name, id, priority, wake, leads: [.leads[] | {address, app, session}], ended: ($out.ended // []), still_running: ($out.still_running // [])}' <<<"$record"
  (( status == 0 )) || exit "$status"
}

# Resume a suspended fleet: a new tab under its old name, at its old
# priority, with each lead back on its conversation.
cmd_resume() {
  [[ $# -eq 1 || ( $# -eq 2 && "$2" == --wake ) ]] || usage
  local record
  record="$(suspend_js resumable "$@")" || exit $?
  reopen_record "$record" "$(jq '.priority' <<<"$record")"
  suspend_js remove "$(jq -r '.id' <<<"$record")"
}

# Reopen a fleet that closed (the board keeps them: board/closed.mjs) in a
# new tab under its old name, at the top or at --at, with each lead back on
# its conversation.
cmd_reopen() {
  [[ $# -ge 1 ]] || usage
  local key="$1" at=1 record
  shift
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --at) at="$2"; shift 2 ;;
      *) usage ;;
    esac
  done
  [[ "$at" =~ ^[1-9][0-9]*$ ]] || die "--at takes a priority: 1 is the top"
  record="$(closed_js resumable "$key")" || exit $?
  reopen_record "$record" "$at"
  closed_js remove "$(jq -r '.id' <<<"$record")"
}

# The closed fleets the board keeps, the latest closed first.
cmd_closed() {
  closed_js list | jq -c '.[] | {id, name, priority, closed_at: (.closed_at / 1000 | strflocaltime("%Y-%m-%d %H:%M")), leads: [.leads[] | {address, app, cwd, session}]}'
}

# A name for an agent that has none, so Herdr shows more than "Claude Code":
# its fleet's tab name in a-z 0-9 - _ ("garden-33 - spring layout" becomes
# garden-33-spring-layout), cut at a word to fit 32 characters, with -2, -3, …
# when a terminal has it already.
name_from() { # name_from <fleet name>
  local base n i=2
  base="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9_]+/-/g; s/^-+//; s/-+$//')"
  while ((${#base} > 32)); do
    if [[ "${base:0:32}" == *-* ]]; then base="${base:0:32}"; base="${base%-*}"; else base="${base:0:32}"; fi
  done
  [[ -n "$base" ]] || base=agent
  n="$base"
  while "$hc" get "$n" --json >/dev/null 2>&1; do
    n="${base:0:$((31 - ${#i}))}"; n="${n%-}-$i"
    i=$((i + 1))
  done
  printf '%s' "$n"
}

# Start a suspended or closed fleet's leads again on their conversations, in
# a new tab under its old name at priority <at>, and print where it is.
# Anything after <at> goes to hc run.
reopen_record() { # reopen_record <record json> <at> [hc run options...]
  local record="$1" at="$2"
  shift 2
  local space tab_id count i lead address first="" name_args argv result started=() wake_id wake_labels=()
  space="$(space_id)"
  tab_id="tb$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
  wake_id="$(jq -r '.wake_id // empty' <<<"$record")"
  [[ -z "$wake_id" ]] || wake_labels=(--label overlord.woke=0 --label "overlord.wake_id=$wake_id")
  count="$(jq '.leads | length' <<<"$record")"
  for ((i = 0; i < count; i++)); do
    lead="$(jq -c ".leads[$i]" <<<"$record")"
    argv=()
    while IFS= read -r -d '' a; do argv+=("$a"); done < <(jq -j '.argv[] | (., "\u0000")' <<<"$lead")
    if jq -re '.name // empty' <<<"$lead" | grep -Eqx '[a-z0-9_-]{1,32}'; then
      name_args=(--name "$(jq -r '.name' <<<"$lead")")
    else
      name_args=(--name "$(name_from "$(jq -r '.name // ""' <<<"$record")")")
    fi
    result="$("$hc" run --bg --json --outlive-parent "$@" ${name_args[@]+"${name_args[@]}"} --cwd "$(jq -r '.cwd' <<<"$lead")" \
      --label "herdr.space=$space" --label "herdr.tab=$tab_id" --label "overlord=managed" \
      ${wake_labels[@]+"${wake_labels[@]}"} \
      $(jq -r 'if .unseen then "--label overlord.unseen=1" else empty end' <<<"$lead") \
      $(jq -r 'if .urgent then "--label overlord.urgent=1" else empty end' <<<"$lead") \
      -- env "PATH=$(dirname "$hc"):$PATH" "LANG=${LANG:-C.UTF-8}" "LC_ALL=${LC_ALL:-${LANG:-C.UTF-8}}" "${argv[@]}")" \
      || die "hc could not start $(jq -r '.address' <<<"$lead")'s conversation again"
    address="$(jq -er '.address' <<<"$result")" || die "hc did not start it: $result"
    started+=("$address")
    [[ -n "$first" ]] || first="$address"
  done
  wait_for_layout 20 "$shown_terminals | index(\$a) != null" --arg a "$first" || die "$first started, but herdr-app showed no tab for it within 20 s"
  update_layout 'place($space; $self; $t; $at; $name)' \
    --arg space "$space" --arg self "$self" --arg t "$first" \
    --argjson at "$at" --arg name "$(jq -r '.name' <<<"$record")"
  layout | jq -c '.value' | lib '{resumed: $n, leads: $leads} + (priority_tabs($space; $self)[] | select(holds($a)) | {tab: .name, priority})' \
    -c --arg a "$first" --arg n "$(jq -r '.name' <<<"$record")" --arg self "$self" --arg space "$space" \
    --argjson leads "$(printf '%s\n' "${started[@]}" | jq -R . | jq -sc .)"
}

# Restart a fleet's leads on their own conversations, in yolo mode: suspend
# it and resume it at once, under its name and at its priority. A lead caught
# mid-turn (only with --force) is told to carry on.
cmd_restart() {
  [[ $# -ge 1 ]] || usage
  local target="$1" force=() before suspended resumed lead
  [[ "${2:-}" == --force ]] && force=(--force)
  before="$("$hc" get "$(address_of "$target")" --json | jq -r '.status.state')"
  suspended="$(cmd_suspend "$target" ${force[@]+"${force[@]}"})" || exit $?
  resumed="$(cmd_resume "$(jq -r '.id' <<<"$suspended")")" || exit $?
  if [[ "$before" == working || "$before" == blocked ]]; then
    for lead in $(jq -r '.leads[]' <<<"$resumed"); do
      wait_for_layout 20 "$shown_terminals | index(\$a) != null" --arg a "$lead" >/dev/null || true
      sleep 5
      "$hc" send "$lead" "You were restarted to run without permission prompts, on this same conversation. Carry on where you left off." >/dev/null
    done
  fi
  jq -c --argjson s "$suspended" '. + {restarted_from: [$s.leads[].address]}' <<<"$resumed"
}

# Forget a suspended or closed fleet: it won't resume or reopen. Its
# conversations stay where Claude and Codex keep them; this prints where.
cmd_forget() {
  [[ $# -eq 1 ]] || usage
  local record
  if record="$(suspend_js show "$1" 2>/dev/null)"; then
    suspend_js remove "$(jq -r '.id' <<<"$record")"
  elif record="$(closed_js show "$1" 2>/dev/null)"; then
    closed_js remove "$(jq -r '.id' <<<"$record")"
  else
    die "no suspended or closed fleet $1" 3
  fi
  jq -c '{forgot: .name, conversations: [.leads[] | {app, cwd, session}]}' <<<"$record"
}

# Scheduled jobs (board/jobs.mjs): messages the stable board sends to one
# conversation again and again. Everything but `open` only changes the job's
# record, which the board follows.
cmd_job() {
  local node record name
  node="$(command -v node)" || die "node not found"
  if [[ "${1:-}" != open ]]; then
    HC="$hc" "$node" "$here/board/jobs.mjs" "$@"
    return
  fi
  # Open a job's conversation in its own tab; --run starts it on the job's message.
  [[ $# -ge 2 ]] || usage
  record="$(HC="$hc" "$node" "$here/board/jobs.mjs" launch "${@:2}")" || exit $?
  name="$(jq -r '.leads[0].name // empty' <<<"$record")"
  if [[ -n "$name" ]] && "$hc" get "$name" --json >/dev/null 2>&1; then
    record="$(jq -c '.leads[0].name = null' <<<"$record")" # taken: reopen_record finds another
  fi
  # The board follows its runs, so hc types no notes about it into the overlord's tab.
  reopen_record "$record" "$(jq '.priority' <<<"$record")" --no-notify
}

# Email triggers (board/triggers.mjs): an email that matches one starts a new
# fleet of the configured kind. This only changes their records, which the stable board follows.
cmd_trigger() {
  local node
  node="$(command -v node)" || die "node not found"
  "$node" "$here/board/triggers.mjs" "$@"
}

# The Overlord Board, a local page of the fleets, in two versions:
#   stable (port 8790): runs from a frozen copy of scripts/ made by --promote,
#     so edits in progress can't break it. Only it wakes snoozed fleets.
#   dev (port 8791, --dev): runs from scripts/ itself with live updates: the
#     page changes as its files are saved, and the server restarts when its
#     own code changes.
board_home="${XDG_DATA_HOME:-$HOME/.local/share}/robot-overlord/board"
board_role_port() { config_value "$1"; }
board_terminal() { # board_terminal <role>: the address of the running board, if any
  local port
  port="$(board_role_port "$1")" || return
  "$hc" ls --json --label overlord=board --label "board.role=$1" --label "board.url=http://127.0.0.1:$port" | jq -r '.terminals[0].address // empty'
}
board_stop() { # board_stop <role>
  local t
  t="$(board_terminal "$1")"
  [[ -n "$t" ]] || return 0
  "$hc" kill "$t" >/dev/null 2>&1 || true
  "$hc" rm "$t" >/dev/null 2>&1 || true
}
board_start() { # board_start <role> <scripts dir>: start it and print its URL
  local role="$1" dir="$2" port url node i name=overlord-board
  [[ "$role" == dev ]] && name=overlord-board-dev
  port="$(board_role_port "$role")" || return
  url="http://127.0.0.1:$port"
  ! nc -z -G 1 127.0.0.1 "$port" 2>/dev/null || die "something else is listening on port $port"
  node="$(command -v node)" || die "node not found"
  local run=("$node")
  # Node restarts the dev server when its own modules change; the page's
  # files update in place through Vite instead.
  [[ "$role" == dev ]] && run+=(--watch)
  run+=("$dir/board/server.mjs" --port "$port")
  [[ "$role" == dev ]] && run+=(--dev)
  # OVERLORD_SOURCE: where its code is kept (scripts/ here, not the frozen
  # copy), for the agents the page starts to change it.
  # Outlives the overlord's session, like the agents it shows.
  local var cfg=()
  for var in OVERLORD_CONFIG XDG_CONFIG_HOME XDG_DATA_HOME OVERLORD_AGENT_SHELL HC HERDR_SPACE OVERLORD_JOBS_DIR OVERLORD_TRIGGERS_DIR; do
    [[ -z "${!var+x}" ]] || cfg+=("$var=${!var}")
  done
  "$hc" run --bg --json --outlive-parent --name "$name" \
    --label overlord=board --label "board.role=$role" --label "board.url=$url" \
    -- env "PATH=$(dirname "$hc"):$PATH" ${cfg[@]+"${cfg[@]}"} "OVERLORD_SOURCE=$(cd "$here" && pwd -P)" "${run[@]}" >/dev/null \
    || die "hc could not start the $role board"
  for i in $(seq 1 75); do
    if curl -sf "$url/api/health" >/dev/null 2>&1; then
      printf '%s\n' "$url"
      return
    fi
    sleep 0.2
  done
  die "the $role board started but doesn't answer at $url; see: hc read $name"
}
board_deps() { # board_deps <scripts dir>: install the page's packages if missing
  [[ -f "$1/board/package.json" && ! -d "$1/board/node_modules" ]] || return 0
  (cd "$1/board" && npm ci --no-audit --no-fund >/dev/null) || die "npm ci failed in $1/board"
}
# Test, build and freeze scripts/ as the new stable version; keep the old one.
board_promote() {
  local scripts="$1"
  bash "$scripts/test-layout.sh" >/dev/null || die "layout tests fail: not promoting"
  if [[ -f "$scripts/board/package.json" ]]; then
    board_deps "$scripts"
    (cd "$scripts/board" && npm test >/dev/null 2>&1) || die "board tests fail: not promoting"
  fi
  if [[ -d "$scripts/board/web" ]]; then
    (cd "$scripts/board" && node build.mjs) || die "the page doesn't build: not promoting"
  fi
  mkdir -p "$board_home"
  rm -rf "$board_home/next"
  rsync -a --exclude node_modules "$scripts/" "$board_home/next/" || die "couldn't copy scripts/"
  rm -rf "$board_home/previous"
  [[ -d "$board_home/stable" ]] && mv "$board_home/stable" "$board_home/previous"
  mv "$board_home/next" "$board_home/stable"
}

cmd_board() {
  local role=stable action=start
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --dev) role=dev; shift ;;
      --stop) action=stop; shift ;;
      --promote) action=promote; shift ;;
      --rollback) action=rollback; shift ;;
      *) usage ;;
    esac
  done
  # The board numbers tabs as the overlord does, so it finds the overlord by
  # this label. An agent the overlord started (overlord=managed), such as a
  # board fleet promoting its own change, isn't the overlord and mustn't take
  # the label: the board would send the user's messages for the overlord to it.
  if [[ -n "$self" && "$("$hc" get "$self" --json 2>/dev/null | jq -r '.labels.overlord // ""')" != managed ]]; then
    "$hc" label "$self" overlord=self >/dev/null
  fi
  local scripts existing
  board_role_port "$role" >/dev/null || return
  scripts="$(cd "$here" && pwd -P)"
  case "$action" in
    stop)
      board_stop "$role"
      printf 'stopped the %s board\n' "$role"
      ;;
    promote)
      board_promote "$scripts"
      board_stop stable
      board_start stable "$board_home/stable"
      ;;
    rollback)
      [[ -d "$board_home/previous" ]] || die "there is no previous stable version"
      mv "$board_home/stable" "$board_home/rolled-back"
      mv "$board_home/previous" "$board_home/stable"
      mv "$board_home/rolled-back" "$board_home/previous"
      board_stop stable
      board_start stable "$board_home/stable"
      ;;
    start)
      existing="$(board_terminal "$role")"
      if [[ -n "$existing" ]]; then
        "$hc" get "$existing" --json | jq -r '.labels["board.url"]'
      elif [[ "$role" == dev ]]; then
        board_deps "$scripts"
        board_start dev "$scripts"
      else
        [[ -d "$board_home/stable" ]] || board_promote "$scripts"
        board_start stable "$board_home/stable"
      fi
      ;;
  esac
}

case "${1:-}" in
  roster) shift; cmd_roster "$@" ;;
  snooze) shift; cmd_snooze "$@" ;;
  wake) shift; cmd_wake "$@" ;;
  suspend) shift; cmd_suspend "$@" ;;
  resume) shift; cmd_resume "$@" ;;
  forget) shift; cmd_forget "$@" ;;
  closed) shift; cmd_closed "$@" ;;
  reopen) shift; cmd_reopen "$@" ;;
  restart) shift; cmd_restart "$@" ;;
  job) shift; cmd_job "$@" ;;
  trigger) shift; cmd_trigger "$@" ;;
  board) shift; cmd_board "$@" ;;
  spawn) shift; cmd_spawn "$@" ;;
  place) shift; cmd_place "$@" ;;
  rename) shift; cmd_rename "$@" ;;
  urgent) shift; cmd_urgent "$@" ;;
  retire) shift; cmd_retire "$@" ;;
  *) usage ;;
esac
