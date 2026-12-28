# Pure transforms over herdr-app's layout document and herdr-core terminal facts.
#
# The layout is the value of the `herdr-app` document in herdr-core:
#   {spaces: [{id, name, tabs: [{id, name, root: <row of blocks>}]}]}
# A block shows a terminal as {content: {terminal: "t7"}}.
#
# Tab order is the user's priority order. Priority 1 is the first tab that does
# not hold the overlord itself ($self), so the overlord's own tab is never counted.

def tab_terminals: [.root | .. | objects | .terminal? // empty | strings];

def holds($t): tab_terminals | any(.[]; . == $t);

def space_tabs($space): [.spaces[] | select(.id == $space) | .tabs[]];

def all_tab_terminals: [.spaces[].tabs[] | tab_terminals[]];

# Tabs other than the overlord's, numbered from 1 in the order the user sees them.
def priority_tabs($space; $self):
  [space_tabs($space)[] | select(holds($self) | not)]
  | to_entries
  | map(.value + {priority: (.key + 1)});

def tab_holding($space; $t): [space_tabs($space)[] | select(holds($t))] | first;

# Move the tab holding $terminal to priority $at (null keeps its place) and
# rename it to $name (null keeps its name). A priority past the end puts it last.
def place($space; $self; $terminal; $at; $name):
  if tab_holding($space; $terminal) == null
  then error("no tab in space \($space) holds \($terminal)")
  elif $at != null and ($at | type != "number" or . < 1)
  then error("priority must be a number from 1")
  else . end
  | .spaces |= map(
      if .id != $space then .
      else
        ([.tabs[] | select(holds($terminal))] | first) as $moving
        | ($moving | if $name == null then . else .name = $name end) as $moved
        | if $at == null then
            .tabs |= map(if .id == $moving.id then $moved else . end)
          else
            [.tabs[] | select(.id != $moving.id)] as $rest
            | [$rest[] | select(holds($self) | not)] as $others
            | .tabs = (
                if $at > ($others | length) then $rest + [$moved]
                else
                  ($rest | map(.id) | index($others[$at - 1].id)) as $i
                  | $rest[:$i] + [$moved] + $rest[$i:]
                end)
          end
      end);

# --- terminal facts (an array of `hc get --json` results for live terminals) ---

def is_agent: (.status.app // "") != "";

def folder: .foreground.cwd // .cwd;

# Live terminals reached from $roots through parent links, not counting $roots
# and never entering a terminal that sits in a tab (another tab's agents stay out).
def hidden_descendants($facts; $roots; $in_tabs):
  def grow($found):
    ([$facts[]
      | select(.parent as $p | ($roots + $found) | any(.[]; . == $p))
      | .address
      | select(. as $a | ($in_tabs + $roots + $found) | any(.[]; . == $a) | not)]
     | unique) as $new
    | if $new == [] then $found else grow($found + $new) end;
  grow([]);

def fact($facts; $a): [$facts[] | select(.address == $a)] | first;

def row($t; $facts; $now_ms):
  fact($facts; $t) as $f
  | {
      address: $t,
      name: ($f.name // null),
      # The terminal that started it, if it's still known.
      parent: ($f.parent // null),
      app: ($f.status.app // $f.foreground.name // null),
      state: ($f.status.state // $f.state // "gone"),
      for_minutes: (if $f == null then null
                    else (($now_ms - ($f.status_ms // $f.created_ms)) / 60000 | floor) end),
      # herdr-app sets herdr.seen to the turn the user last looked at; a tab
      # never opened has no label yet. An agent the overlord reopened on its
      # conversation starts again at turn 0: overlord.unseen marks it new
      # until they look (herdr.seen appears). Waking at turn 0 uses it too.
      unseen: (if $f == null then false
               else (($f.turn // 0) > ($f.labels["herdr.seen"] // "0" | tonumber))
                    or ($f.labels["overlord.unseen"] != null and $f.labels["herdr.seen"] == null) end),
      folder: ($f | if . == null then null else folder end),
      title: ($f.title // null),
      # What a working agent says it is doing, and when its state last changed.
      msg: ($f.status.msg // null),
      since_ms: (if $f == null then null else ($f.status_ms // $f.created_ms) end),
      turn: ($f.turn // 0),
      # The turn at which the overlord woke this agent's fleet from a snooze.
      woke_turn: ($f.labels["overlord.woke"] // null | if . == null then null else tonumber end),
      wake_id: ($f.labels["overlord.wake_id"] // null),
      # The user marked this agent's fleet urgent.
      urgent: ($f.labels["overlord.urgent"] != null)
    };

# A fleet: a tab's lead agents and a count of its workers. A lead is an agent
# whose parent is not one of the tab's own terminals; workers share their
# lead's tab or run hidden, and are the lead's business, not the overlord's.
def fleet($tab; $facts; $in_tabs; $now_ms):
  ($tab | tab_terminals) as $terms
  | [$terms[] | . as $t | fact($facts; $t)
      | select(. != null and is_agent and ((.parent // "") as $p | $terms | any(.[]; . == $p) | not))
      | .address] as $tops
  | hidden_descendants($facts; $terms; $in_tabs) as $hidden
  | (if $tops == [] then $terms[:1] else $tops end) as $shown
  | [$shown[] | row(.; $facts; $now_ms)] as $agents
  | {
      id: $tab.id,
      priority: $tab.priority,
      tab: $tab.name,
      urgent: ($agents | any(.[]; .urgent)),
      agents: $agents,
      workers: (($terms - $shown | length) + ($hidden | length)),
      worker_rows: [(($terms - $shown) + $hidden)[] | row(.; $facts; $now_ms)]
    };

# Every fleet in priority order. The overlord's own fleet comes first, as
# priority 0, so the user's fleets keep priorities from 1. Terminals that no tab
# shows and whose parent is gone are listed as `outside`.
def roster($space; $self; $facts; $now_ms):
  all_tab_terminals as $in_tabs
  | ($facts | map(.address)) as $live
  | (if $self == null then null else tab_holding($space; $self) end) as $own
  | {
      tabs: (
        (if $own == null then [] else [fleet($own + {priority: 0}; $facts; $in_tabs; $now_ms) + {overlord: true}] end)
        + [priority_tabs($space; $self)[] | fleet(.; $facts; $in_tabs; $now_ms) + {overlord: false}]
      ),
      outside: [$facts[]
        | select(.address != $self)
        | select(.labels.overlord != "board")
        | select(.address as $a | $in_tabs | any(.[]; . == $a) | not)
        | select(.parent == null or (.parent as $p | $live | any(.[]; . == $p) | not))
        | row(.address; $facts; $now_ms) + {agent: is_agent}]
    };

# What retiring the task in $terminal's tab ends: the tab's terminals, their
# hidden descendants, and, for a ticket workspace, hidden terminals running in it.
def retire_plan($space; $self; $terminal; $facts):
  tab_holding($space; $terminal) as $tab
  | if $tab == null then error("no tab in space \($space) holds \($terminal)") else . end
  | if ($tab | holds($self)) then error("\($terminal) shares the overlord's tab; refusing to retire it") else . end
  | all_tab_terminals as $in_tabs
  | ($tab | tab_terminals) as $terms
  # The board is never part of a task, whoever started it (an agent that
  # promoted it, say): closing that agent's tab mustn't take the board down.
  | [$facts[] | select(.labels.overlord == "board") | .address] as $boards
  | [hidden_descendants($facts; $terms; $in_tabs)[] | select(. as $a | $boards | any(.[]; . == $a) | not)] as $hidden
  # The overlord's own workers, such as the board, belong to its fleet.
  | hidden_descendants($facts; [$self]; $in_tabs) as $overlords
  # The workspace is where the tab's agent runs, else its first program.
  | ([$terms[] | fact($facts; .) | select(. != null)] | (map(select(is_agent)) + .) | first | folder?) as $workspace
  | ($workspace // "" | split("/") | last // "" | capture("^[a-z]+-(?<n>[0-9]+)-").n // null) as $ticket_number
  | (if $ticket_number != null
     then [$facts[]
           | select(.address as $a | ($in_tabs + $hidden + [$self] + $overlords + $boards) | any(.[]; . == $a) | not)
           | select([.cwd, .foreground.cwd] | any(.[]; . != null and (. == $workspace or startswith($workspace + "/"))))
           | .address]
     else [] end) as $in_workspace
  | [($terms[] | {address: ., why: "in the tab"}),
     ($hidden[] | {address: ., why: "hidden worker of the tab"}),
     ($in_workspace[] | {address: ., why: "runs in the ticket workspace"})]
  | map(. + (fact($facts; .address) | {name: (.name // null), app: (.status.app // .foreground.name // null), state: (.status.state // .state // "gone")}))
  | {
      tab: {id: $tab.id, name: $tab.name},
      workspace: $workspace,
      ticket_number: $ticket_number,
      end: .,
      busy: [.[] | select(.state == "working" or .state == "blocked") | .address]
    };

# A retire plan cut down to the fleet itself: its tab and the workers it
# started, without what else runs in its ticket workspace, or its containers.
def only_fleet:
  .end |= map(select(.why != "runs in the ticket workspace"))
  | .ticket_number = null
  | .busy = [.end[] | select(.state == "working" or .state == "blocked") | .address];
