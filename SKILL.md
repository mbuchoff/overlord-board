---
name: robot-overlord
description: Manage the user's Herdr fleets with Overlord Board and overlord.sh.
---

# Robot Overlord

Each tab in the desktop Herdr app is a fleet. Its lead agents and the workers they started share the tab. Tab order is priority order, with priority 1 just after the overlord's own tab.

Use the bundled `scripts/overlord.sh` for fleet operations. It uses `hc` and the desktop Herdr layout document. Read the [README](README.md) for setup, configuration, and how the board launches agents.

## Work with fleets

From the checkout root:

```sh
bash scripts/overlord.sh roster --json
bash scripts/overlord.sh spawn --name seed-list --cwd "$HOME/repos/garden" \
  --tab "Seed list" --task "List the seeds ready to plant this month."
```

If the user appoints this terminal as their overlord, use `overlord=self` on this terminal so the board recognizes it. Use the user's directory and agent choice. Claude is the default. Select Codex with `--kind codex`. Both launch without permission prompts. Pass the user's instructions and limits with `--task`.

Use `place` to change priority, `rename` to change a fleet's name, and `snooze` or `wake` to defer a fleet. Use `urgent` when the user wants it to take priority as soon as it needs attention. A dry run of `retire` lists what would close. Use `retire --yes` only when the user intends to end those terminals.

Read a lead's recent screen with `hc read <terminal>` and send authorized messages with `hc send <terminal> <text>`. A fleet can return local files as Markdown links to absolute paths inside its working folder.

## Use the board

From `scripts/board`, run `npm start` after installing and building the page. The board opens on loopback. **New fleet** uses the kinds configured for this board, and the preview shows what will start before it does. Use **Focus** to go through **Needs you** in priority order. **Nothing running** includes fleets waiting for a person or another fleet. Snoozing leaves the fleet open. Use **Triggers** for schedules or, when enabled, Outlook email triggers. Set up recurring jobs through the page or `overlord.sh job`.

Use `bash scripts/test-layout.sh` from the checkout root and `npm test` from `scripts/board` to verify a change. Build the page with `npm run build` in `scripts/board`.
