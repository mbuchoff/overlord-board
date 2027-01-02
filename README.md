# Overlord Board

Overlord Board is a local dashboard for the desktop Herdr app. It treats each Herdr tab as a fleet, shows its agents and their status, and lets you start fleets, change their priority, read and send messages, and schedule recurring work.

## Requirements

- macOS and the desktop [Herdr app](https://herdr.dev/download/) with [herdr-core (`hc`)](https://herdr.dev/core/).
- Node.js 22.13+ and npm. Node.js 24 also works.
- Bash and jq on your path.
- Claude Code and/or Codex CLI, signed in and available on the path used to start the board.

Open Herdr and make sure it has a space. Run `hc ls` in the shell you'll use for the board and check that it shows the same terminals as Herdr.

## Install and run

From the root of your checkout, run:

```sh
bash scripts/test-layout.sh
cd scripts/board
npm ci
npm test
npm run build
npm start
```

Open [http://127.0.0.1:8790](http://127.0.0.1:8790). Press **New fleet**, give the task a name and request, and check the preview before pressing **Start**. The default configuration shows one kind, **Task**, and creates dated folders in `~/repos/tasks`. Use Control-C in the server terminal to stop the board. The stable board wakes snoozed fleets and runs scheduled work while it is running.

During UI development, run `npm start -- --dev` for Vite with live updates on port 8791. Use `npm start -- --port 8890` to override the stable port for the current process. `HERDR_SPACE` can select a space when there is more than one. `HC` can point to a specific `hc` executable.

## Focus mode

**Needs you** includes questions, new answers, prompts, errors, and fleets with **Nothing running**. A fleet with its own active work or a scheduled job with a next run stays off the list unless it has something else that needs your attention. A fleet waiting for another fleet can appear as **Nothing running** while the other fleet is still working.

Open **Focus** from **Needs you** to review the same list one card at a time, with urgent fleets first and each group in priority order. Urgent news can interrupt the current card. Press **Got it** to acknowledge an answer. If the fleet has nothing running, the reply box asks **What's next?** so you can write, snooze or close the fleet. After pressing **Send**, Focus waits up to 30 seconds for an answer that needs your attention. If delivery succeeds and the agent still hasn't started 30 seconds after delivery, **Needs you** lists the fleet with a warning.

**Skip for now** passes over a card for the round. Once you've skipped every remaining card, choose **Go round again** to revisit them. **Stay here** pins the current agent across replies. Reloading keeps skips and the pin. Leaving Focus, including by opening a fleet's page, resets both. Drafts stay with their recipients.

Snoozing leaves the fleet open. At its wake time or after **Wake now**, it returns with **Snooze ended** if the same reply was already acknowledged in this browser, **New answer** if the browser has no Got it mark for that reply, or **Question** if it still asks you something. **Got it** handles the wake reminder.

If Resume fails during startup or Herdr rejects placement, the suspension stays available. End any provisional leads left running before retrying. If the board cannot confirm placement, compare the open fleet’s conversations with the saved suspension. Once you’ve confirmed that the live fleet has all its conversations, **Forget** removes the saved copy without closing the fleet. Keep the stable board stopped before reverting to an older version while any such record is unresolved. Older timers do not recognize the recovery guard. Resolve the record or move it out of the suspended directory before restarting the older board, and copy any draft text shown with an unconfirmed delivery notice before switching versions.

The shell's `overlord.sh suspend` command ends the fleet's agents and what they started. `resume` reopens their conversations and preserves unread answers. A suspension with a wake time reopens automatically with a wake reminder.

## Verify the page

Run these commands from `scripts/board` after installing dependencies. The page tests serve a local build with invented fleets and run in Chromium and WebKit.

```sh
npx playwright install chromium webkit
npm run build
npm run test:page
```

## Configuration

The board reads `${XDG_CONFIG_HOME:-~/.config}/overlord-board/config.json` at startup. Set `OVERLORD_CONFIG` to use a different file. A missing file uses defaults. Invalid JSON and invalid settings are reported when the server starts. Restart the board after editing the file.

Try the example from the repository root:

```sh
mkdir -p "${XDG_CONFIG_HOME:-$HOME/.config}/overlord-board"
cp -n config.example.json "${XDG_CONFIG_HOME:-$HOME/.config}/overlord-board/config.json"
```

| Setting | Behavior |
| --- | --- |
| `repos` | Root for new fleet and job folders. Defaults to `~/repos`. Use an absolute path or a path beginning with `~/`. |
| `ports.stable`, `ports.dev` | Listening ports. Defaults are 8790 and 8791. |
| `agentShell` | Absolute path or `~/` path to the shell Claude uses for commands in newly spawned agents and jobs. By default Claude chooses its shell. `OVERLORD_AGENT_SHELL` overrides this setting, and an empty override lets Claude choose. |
| `agentRoles` | Optional display rules for agents, checked in order. Each rule has a `label` and can match a `markerFile` relative to the agent's folder or an ancestor `directory` by name. A rule with only a label matches any agent. The default label is **Agent**. |
| `kinds` | Fleet kinds in the order shown in the form. Omit for **Task**. A single kind hides the chooser. |
| `ticketPattern` | Case-insensitive regular expression for form validation. Supply the pattern without delimiters or anchors. The default accepts keys such as `GARDEN-12`. |
| `ticketLink` | Optional `baseUrl`, `keyPattern` and `label`. The board appends the uppercase key from the start of the fleet's name or a workspace folder component to the URL. Include the trailing slash or delimiter in `baseUrl`. Omit `baseUrl` to hide the link. |
| `starters` | Lists of form presets under `scheduled`, `fleetJob`, and `email`. Each uses `label`, `name` and `message`. Email starters also use `from` and `subject`. Defaults to empty lists. |
| `emailTriggers` | Set `enabled` to `true` to allow Outlook searches and email-triggered fleets. Optionally set `kind` to a kind ID that can start Claude without a ticket. It defaults to the first kind. |
| `stopTicketContainers` | Defaults to `false`. Set to `true` to list matching running Docker containers in the Close fleet dialog and the `overlord.sh retire` preview, and stop them on confirmation. Matching uses the ticket number as a separate run of digits anywhere in the container name. Enable this only if those names identify containers for the fleet. |
| `report` | Optional message suffix template, available as `{report}` in task text when there is a designated overlord. It can refer to `{overlord}` (the terminal address) and `{name}` (the fleet's agent name). |

### Fleet kinds

Each kind needs a unique lowercase `id`, a `label`, and `folder`, `tab` and `name` templates. `folder` is relative to `repos`. `name` is converted to a lowercase `hc` name and gets a numeric suffix if taken. The optional `task` template defaults to `{request}`. That variable includes instructions for locating any attached files.

- `ticket` is `optional` or `required`. Omit it to hide the field. `agents` defaults to `["claude", "codex"]`. A single entry pins the agent and hides its chooser.
- Use `titlePlaceholder`, `ticketPlaceholder`, `requestPlaceholder` and `requestLabel` to customize the fields. `defaultTitle` fills in a blank title, `titleOptionalWithTicket` lets a key stand in for a title, and `requestOptional` allows an empty request. `emptyRequestError` customizes the error for a required request. `startLabel` changes the agent wording in the preview.
- `folderMode` defaults to `unique`, which adds a numeric suffix when the folder exists. Use `reuse` to share the same folder across runs and reject a fleet already working there. `ticket-workspace` looks for a sole top-level folder that starts with the ticket and a hyphen, or creates a folder from the template when none exists. `withTicket` optionally overrides `folder` and `folderMode` only when a ticket was entered.
- `scheduled: true` offers recurring work from that kind's form. Triggers also has a **New job** button. Standalone jobs have their own folders under `repos/adhoc`.
- For a Claude-only kind, `launch.command` can run one of your installed slash commands with the rendered task. `launch.resumeScript` is an optional executable path relative to the fleet folder. If present, it receives the rendered task as a single argument in place of starting Claude directly. `launch.effort` and `launch.compactWindow` optionally configure the direct Claude launch.

Templates use `{date}` (local YYYY-MM-DD), `{ticket}` (lowercase key), `{title}`, `{ticketTitle}` (key and title separated by ` - `), `{titleSlug}`, `{ticketTitleSlug}`, `{ticketOrShortTitle}` (key or abbreviated title slug) and `{ticketCustomTitleSlug}` (ticket and title slug, omitting the default title). The last value falls back to `defaultSlug` or the title slug when both parts are empty. Task templates can also use `{request}`, `{name}`, `{report}`, `{cwd}`, `{overlord}`, `{board}`, `{scripts}` and `{skill}`. Template values are passed as arguments.

## Local access and agent permissions

- The board binds to `127.0.0.1` only. It checks the Host header and requires same-board origins for writes. The page has no login and can show local conversations and linked files. Keep it on loopback and use it from a trusted browser.
- The board launches Claude with `--dangerously-skip-permissions` and Codex with `--dangerously-bypass-approvals-and-sandbox`. Agents can act with your account's access. Use trusted configuration, scripts and task inputs.
- The board uses `claude -p` for fleet status summaries and to decide which replies need attention. Those requests can include recent conversation text. The browser's **AI status** toggle changes only the display. The server continues making those requests.
- Email triggers are off by default. When enabled, they use Claude's connected Microsoft 365 account to read Outlook. A trigger can start an agent automatically from a matching email. Choose the senders and task instructions carefully.
- Board data lives under `${XDG_DATA_HOME:-~/.local/share}/robot-overlord`. It includes scheduled jobs, email-trigger history and saved reply text in `hidden.jsonl` and `unneeded.jsonl`. Separate the data and the `hc` connection when testing an additional board, since the stable board can also wake snoozed fleets.
- Uploads are saved in the agent's working folder, where Git can pick them up. The board saves secure text under `.secrets` in that folder, writes a Git ignore rule for its own secure-text files, and removes those files after the conversation ends or after seven days while the board is running.
- Remote images in an agent's reply load directly from their source sites in the browser.

For structured questions and permission prompts in interactive Claude sessions, add a `PermissionRequest` command hook in your Claude Code settings that runs `node` with the absolute path to `scripts/board/question-hook.mjs`. Without the hook, the board reads supported numbered prompts from the terminal screen.

MIT license.
