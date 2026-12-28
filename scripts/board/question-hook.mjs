#!/usr/bin/env node
// Claude Code's hook for what an agent waits on the user for: a question it
// asks with AskUserQuestion, or a permission prompt (PermissionRequest, in
// ~/.claude/settings.json). It lets the Overlord Board show either and answer
// it (questions.mjs, permissions.mjs), and ends without a word as soon as the
// user answers or dismisses it in the tab instead. Whatever goes wrong here,
// the prompt in the tab stays as it was.
//
// It runs for every Claude Code session on this Mac, so it only acts for an
// interactive one in an hc terminal: the board shows no others.
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { answerable } from './permissions.mjs';
import { dropQuestion, postQuestion, questionsDir, running, takeAnswer, waitingWatch } from './questions.mjs';

const POLL_MS = 250;
const claude = Number(process.env.CLAUDE_PID) || process.ppid;
const sessionFile = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'sessions', `${claude}.json`);
const session = () => readFile(sessionFile, 'utf8').then(JSON.parse).catch(() => null);

async function main() {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const request = JSON.parse(input);
  const { tool_name: tool, tool_input: given, permission_suggestions: suggestions } = request;
  const asks = tool === 'AskUserQuestion';
  if (asks ? !given?.questions?.length : !answerable(request)) return;
  if (!process.env.HC_TERMINAL_ID || (await session())?.kind !== 'interactive') return;

  const dir = questionsDir();
  const id = await postQuestion(dir, { claude, ...(asks ? { questions: given.questions } : { permission: { tool, input: given ?? {}, suggestions } }) });
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.on(signal, () => dropQuestion(dir, id).finally(() => process.exit(0)));
  }
  try {
    const stillWaits = waitingWatch();
    while (running(claude) && stillWaits(await session())) {
      const answers = await takeAnswer(dir, id);
      if (answers) {
        const decision = asks ? { behavior: 'allow', updatedInput: { ...given, answers } } : answers;
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }));
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  } finally {
    await dropQuestion(dir, id);
  }
}

// Exit 0 whatever happens: an error would only show up in the agent's tab.
main().catch(() => {});
