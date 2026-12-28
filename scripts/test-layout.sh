#!/usr/bin/env bash
# Tests for layout.jq: tab priority moves, the roster and retire plans.
# Run: bash test-layout.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
failures=0

lib() { # lib <filter> [jq args...] < input
  local filter="$1"
  shift
  jq -c "$@" "include \"layout\" {search: \"$here\"}; $filter"
}

check() { # check <title> <actual> <expected>
  if [[ "$2" == "$3" ]]; then
    printf 'ok   %s\n' "$1"
  else
    printf 'FAIL %s\n     expected %s\n     actual   %s\n' "$1" "$3" "$2"
    failures=$((failures + 1))
  fi
}

tab() { # tab <id> <name> <terminal>...
  local id="$1" name="$2"
  shift 2
  jq -nc --arg id "$id" --arg name "$name" '$ARGS.positional as $t
    | {id: $id, name: $name, root: {id: $id, type: "row",
        children: [$t[] | {id: "p-\(.)", type: "block", content: {terminal: .}}]}}' --args "$@"
}

space() { # space <id> <tab json>...
  local id="$1"
  shift
  jq -nc --arg id "$id" '{id: $id, name: $id, folder: "", tabs: $ARGS.positional}' --jsonargs "$@"
}

doc() { jq -nc '{spaces: $ARGS.positional}' --jsonargs "$@"; }

names() { jq -c '[.spaces[] | select(.id == "main") | .tabs[].name]'; }

# The overlord (t0) has the first tab; the user's priorities follow it.
main_doc="$(doc \
  "$(space main \
    "$(tab tO overlord t0)" \
    "$(tab tA alpha t1)" \
    "$(tab tB bravo t2 t3)" \
    "$(tab tC charlie t4)" \
    "$(tab tD delta t5)")" \
  "$(space other "$(tab tX xray t9)")")"

place() { # place <terminal> <priority json> <name json>
  lib 'place("main"; "t0"; $t; $at; $name)' --arg t "$1" --argjson at "$2" --argjson name "$3" <<<"$main_doc"
}

check "moving a tab to priority 1 puts it just after the overlord's tab and keeps the others in order" \
  "$(place t5 1 null | names)" '["overlord","delta","alpha","bravo","charlie"]'

check "moving a tab down to priority 3 puts it third among the user's tabs" \
  "$(place t1 3 null | names)" '["overlord","bravo","charlie","alpha","delta"]'

check "moving a tab to a priority past the end puts it last" \
  "$(place t2 40 null | names)" '["overlord","alpha","charlie","delta","bravo"]'

check "any terminal of a tab moves the whole tab with all its panes" \
  "$(place t3 1 null | jq -c '[.spaces[0].tabs[1] | .name, ([.root | .. | .terminal? // empty])]')" \
  '["bravo",["t2","t3"]]'

check "renaming a tab without a priority keeps its place" \
  "$(place t4 null '"charlie - renamed"' | names)" '["overlord","alpha","bravo","charlie - renamed","delta"]'

check "moving a tab leaves other spaces as they were" \
  "$(place t5 1 null | jq -c '[.spaces[] | select(.id == "other") | .tabs[].name]')" '["xray"]'

overlord_second="$(doc "$(space main \
  "$(tab tA alpha t1)" "$(tab tO overlord t0)" "$(tab tB bravo t2)" "$(tab tC charlie t4)")")"
check "priorities skip the overlord's tab wherever it sits" \
  "$(lib 'place("main"; "t0"; "t4"; 2; null)' <<<"$overlord_second" | names)" \
  '["alpha","overlord","charlie","bravo"]'

check "placing a terminal that no tab shows is an error" \
  "$(place t99 1 null 2>&1 >/dev/null | grep -c 'no tab' || true)" '1'

# --- roster and retire plans ---------------------------------------------

now=1000000000
fact() { # fact <address> <parent|-> <app|-> <state> <cwd> [turn seen|none]
  jq -nc --arg a "$1" --arg p "$2" --arg app "$3" --arg st "$4" --arg cwd "$5" \
    --argjson turn "${6:-0}" --arg seen "${7:-0}" --argjson now "$now" '{
      address: $a, parent: (if $p == "-" then null else $p end), state: "live",
      status: (if $app == "-" then null else {app: $app, state: $st} end),
      status_ms: ($now - 3600000), created_ms: ($now - 7200000), cwd: $cwd,
      foreground: {cwd: $cwd}, turn: $turn, labels: (if $seen == "none" then {} else {"herdr.seen": $seen} end), title: "", name: null}'
}

ws=/repos/garden-100-thing
facts="$(jq -sc '.' <<EOF
$(fact t0 - claude-code working /repos/overlord)
$(fact t1 - claude-code done /repos/alpha 5 5 | jq -c '.labels += {"overlord.woke":"5","overlord.wake_id":"studio-morning"}')
$(fact t2 - claude-code working $ws 9 7 | jq -c '.status.msg = "Running the tests"')
$(fact t3 t2 codex working $ws)
$(fact t6 t3 codex working $ws)
$(fact t7 t-gone - live $ws/tools/local-run)
$(fact t8 t-gone - live /repos/garden-1000-other)
$(fact t4 t0 codex idle /repos/charlie 2 none)
$(fact t5 - - live /repos/delta)
$(fact t12 t-gone - live /repos/overlord | jq -c '.labels.overlord = "board"')
EOF
)"

roster() { lib 'roster("main"; "t0"; $facts; $now)' --argjson facts "$facts" --argjson now "$now" <<<"$main_doc"; }

check "the overlord's own fleet is marked as the overlord's and led by the overlord, and no other fleet is" \
  "$(roster | jq -c '[.tabs[0].overlord, [.tabs[0].agents[].address], ([.tabs[1:][].overlord] | unique)]')" '[true,["t0"],[false]]'

check "the roster reports the snooze wake ID and the lead’s turn number when it woke" \
  "$(roster | jq -c '[.tabs[1,2].agents[0] | [.woke_turn, .wake_id]]')" '[[5,"studio-morning"],[null,null]]'

# The user marked bravo urgent: t2, its lead, has the label.
urgent_facts="$(jq -c 'map(if .address == "t2" then .labels["overlord.urgent"] = "1" else . end)' <<<"$facts")"
check "a fleet is urgent when its lead is marked urgent, and the other fleets are not" \
  "$(lib 'roster("main"; "t0"; $facts; $now) | [.tabs[] | select(.urgent) | .tab]' --argjson facts "$urgent_facts" --argjson now "$now" <<<"$main_doc") $(roster | jq -c '[.tabs[].urgent] | unique')" '["bravo"] [false]'

check "the roster lists every fleet in priority order, the overlord's own first as priority 0" \
  "$(roster | jq -c '[.tabs[] | [.priority, .tab]]')" '[[0,"overlord"],[1,"alpha"],[2,"bravo"],[3,"charlie"],[4,"delta"]]'

check "an orchestrator's tab shows only the orchestrator and counts its pane and hidden workers" \
  "$(roster | jq -c '.tabs[2] | [[.agents[].address], .workers]')" '[["t2"],2]'

check "a fleet lists its workers, both those in its tab and those running hidden, with their state and the terminal that started each" \
  "$(roster | jq -c '[.tabs[2].worker_rows[] | [.address, .state, .parent]]')" '[["t3","working","t2"],["t6","working","t3"]]'

check "an agent the overlord started counts as top-level in its own tab" \
  "$(roster | jq -c '[.tabs[3].agents[].address]')" '["t4"]'

check "a tab without an agent still shows its terminal" \
  "$(roster | jq -c '[.tabs[4].agents[] | .address, .app]')" '["t5",null]'

check "an agent with turns the user has not looked at is marked unseen" \
  "$(roster | jq -c '[.tabs[1].agents[0].unseen, .tabs[2].agents[0].unseen]')" '[false,true]'

check "an agent in a tab the user has never opened is unseen once it has answered" \
  "$(roster | jq -c '.tabs[3].agents[0].unseen')" 'true'

# t4 as a fresh terminal the overlord reopened its conversation in (turn 0),
# with the given labels.
reopened() {
  lib 'roster("main"; "t0"; $facts; $now)' --argjson now "$now" <<<"$main_doc" \
    --argjson facts "$(jq -c --argjson labels "$1" 'map(if .address == "t4" then .turn = 0 | .labels = $labels else . end)' <<<"$facts")" \
    | jq -c '.tabs[3].agents[0].unseen'
}
check "an answer the user hadn't seen stays new after the overlord reopens its agent, until the user opens its tab" \
  "$(reopened '{"overlord.unseen":"1"}') $(reopened '{"overlord.unseen":"1","herdr.seen":"0"}') $(reopened '{}')" 'true false false'

check "programs in no tab whose parent has exited appear under \"Outside any tab\", but the overlord's own board server does not appear at all" \
  "$(roster | jq -c '[.outside[].address]')" '["t7","t8"]'

check "a working agent's row shows the activity the agent reports and the time its state last changed" \
  "$(roster | jq -c '.tabs[2].agents[0] | [.msg, .since_ms]')" "[\"Running the tests\",$((now - 3600000))]"

plan() { lib 'retire_plan("main"; "t0"; $t; $facts)' --arg t "$1" --argjson facts "$facts" <<<"$main_doc"; }

check "retiring a ticket tab ends its panes, its hidden workers and programs left running in its workspace" \
  "$(plan t2 | jq -c '[.end[] | [.address, .why]]')" \
  '[["t2","in the tab"],["t3","in the tab"],["t6","hidden worker of the tab"],["t7","runs in the ticket workspace"]]'

# The overlord started the board from a folder inside this ticket's workspace.
board_facts="$(jq -c '. + [$b]' --argjson b "$(fact t13 t0 - live $ws/tools | jq -c '.labels.overlord = "board"')" <<<"$facts")"
check "retiring a ticket tab leaves the overlord's own board running, even when it runs in the ticket's workspace" \
  "$(lib 'retire_plan("main"; "t0"; "t2"; $facts) | [.end[].address]' --argjson facts "$board_facts" <<<"$main_doc")" '["t2","t3","t6","t7"]'

# An agent in the tab promoted the board, so it started the board, which runs in this ticket's workspace.
agent_board_facts="$(jq -c '. + [$b]' --argjson b "$(fact t13 t2 - live $ws/tools | jq -c '.labels.overlord = "board"')" <<<"$facts")"
check "retiring a tab leaves the board running even when an agent in that tab started it" \
  "$(lib 'retire_plan("main"; "t0"; "t2"; $facts) | [.end[].address]' --argjson facts "$agent_board_facts" <<<"$main_doc")" '["t2","t3","t6","t7"]'

check "a retire plan names the ticket number and the agents still busy" \
  "$(plan t2 | jq -c '[.ticket_number, .busy]')" '["100",["t2","t3","t6"]]'

check "retiring a tab outside a ticket workspace ends only that tab" \
  "$(plan t4 | jq -c '[.end[].address]')" '["t4"]'

plain_doc="$(doc "$(space main "$(tab tO overlord t0)" "$(tab tE echo t10)")")"
plain_facts="$(jq -sc '.' <<EOF
$(fact t10 - - live /repos/garden-200-plain)
$(fact t11 t-gone - live /repos/garden-200-plain/sub)
EOF
)"
check "retiring a ticket tab whose program is not an agent still finds its workspace and ticket number" \
  "$(lib 'retire_plan("main"; "t0"; "t10"; $facts) | [.ticket_number, [.end[].address]]' \
      --argjson facts "$plain_facts" <<<"$plain_doc")" '["200",["t10","t11"]]'

check "closing only the fleet leaves what else runs in its ticket workspace, and the ticket's containers, alone" \
  "$(plan t2 | lib only_fleet | jq -c '[[.end[].address], .busy, .ticket_number]')" '[["t2","t3","t6"],["t2","t3","t6"],null]'

check "the overlord refuses to retire its own tab" \
  "$(plan t0 2>&1 >/dev/null | grep -c 'refusing' || true)" '1'

if [[ $failures -gt 0 ]]; then
  printf '%d failed\n' "$failures"
  exit 1
fi
printf 'all passed\n'
