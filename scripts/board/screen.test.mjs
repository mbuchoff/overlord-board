// Tests for screen.mjs: the latest message an agent shows on its screen.
// Run: node --test screen.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { latestMessage } from './screen.mjs';

const claudeScreen = `
❯ Sort the seed list
⏺ Bash(sort seeds.txt)
  ⎿  basil, pea
⏺ The seeds are listed alphabetically.
  Should I group them by month too?

✻ Baked for 5s · done 3:24 PM
────────────────────────────────────────
❯
────────────────────────────────────────
  ⏵⏵ auto mode on (shift+tab to cycle)
`;

test("Claude's latest message is its last reply, without the tool calls before it or the input box after it", () => {
  assert.equal(
    latestMessage(claudeScreen, 'claude-code', 'done'),
    'The seeds are listed alphabetically. Should I group them by month too?',
  );
});

test('an older Claude Code that starts replies with ● instead of ⏺ gives its latest message the same way', () => {
  const screen = '❯ which shelf?\n● The blue box fits under the window.\n  Put the loose labels inside it.\n✻ Baked for 6s · done 6:54 PM\n';
  assert.equal(latestMessage(screen, 'claude-code', 'done'), 'The blue box fits under the window. Put the loose labels inside it.');
});

test("Codex's latest message is its last • message, ending before Codex's \"Worked for …\" line", () => {
  const screen = `
› count the rows
• Explored
  └ Read plots.txt
• There are three rows.
  Each has two labels.
▸ Worked for 45s • 4:49 PM
› Ask Codex to do anything
`;
  assert.equal(latestMessage(screen, 'codex', 'idle'), 'There are three rows. Each has two labels.');
});

test('a side panel to the right of the conversation stays out of the latest message', () => {
  const screen = [
    '⏺ Should I paint the handle blue?                                          │ 42 +1. Box lid',
    '  It would match the front panel.                                         │ 43  2. Brush size',
    '✻ Crunched for 1m 28s · done 8:19 AM                                          │',
  ].join('\n');
  assert.equal(latestMessage(screen, 'claude-code', 'done'), 'Should I paint the handle blue? It would match the front panel.');
});

test("a blocked agent's latest message is the question and choices on its screen, with the box's border lines removed", () => {
  const screen = `
⏺ Bash(rm -rf build)
╭──────────────────────────────╮
│ Bash command                 │
│   rm -rf build               │
│ Do you want to proceed?      │
│ ❯ 1. Yes                     │
│   2. No                      │
╰──────────────────────────────╯
`;
  const message = latestMessage(screen, 'claude-code', 'blocked');
  assert.match(message, /Do you want to proceed\?/);
  assert.match(message, /1\. Yes/);
  assert.doesNotMatch(message, /[│╭╰]/);
});

test('when a long Claude reply starts above the visible screen, the part still on screen is the latest message, marked as cut off', () => {
  const screen = '  - The lid comes off in two pieces.\n\n  Should I mark the left piece?\n✻ Crunched for 1m 28s · done 8:19 AM\n❯ \n';
  assert.equal(latestMessage(screen, 'claude-code', 'done'), '…\n- The lid comes off in two pieces.\n\nShould I mark the left piece?');
});

test("Claude Code's session-feedback prompt is not taken for the agent's latest message", () => {
  const screen = '⏺ Where should I hang the map?\n✻ Brewed for 11s · done 7:38 AM\n⏺ How is Claude doing this session? (optional)\n  1: Bad    2: Fine   3: Good   0: Dismiss\n❯ \n';
  assert.equal(latestMessage(screen, 'claude-code', 'done'), 'Where should I hang the map?');
});

test("a reply's sentences that the terminal wrapped are rejoined, while its paragraphs and list items stay on their own lines", () => {
  const screen = [
    '⏺ Two colors are still undecided:',
    '',
    '  1. Cover: should it match the shelves in the hall, or',
    '     the walls?',
    '  2. Trim: is green okay?',
    '  - The paint needs two coats on',
    '    the edges.',
    '✻ Baked for 5s · done 3:24 PM',
  ].join('\n');
  assert.equal(
    latestMessage(screen, 'claude-code', 'done'),
    'Two colors are still undecided:\n\n' +
      '1. Cover: should it match the shelves in the hall, or the walls?\n' +
      '2. Trim: is green okay?\n' +
      '- The paint needs two coats on the edges.',
  );
});

test('when the pane is scrolled up, the "Jump to bottom" hint Claude Code shows below the reply is not part of it', () => {
  const screen = [
    '⏺ The poster proof is ready.',
    '  - The printout is beside the window.',
    '                              Jump to bottom (click) ↓',
    '    new task? /clear to save 159.8k tokens · ✔ Update installed · restart to apply',
    '────────────────────────',
    '❯ ',
  ].join('\n');
  assert.equal(latestMessage(screen, 'claude-code', 'done'), 'The poster proof is ready.\n- The printout is beside the window.');
});

test('a screen with no reply on it gives no latest message', () => {
  assert.equal(latestMessage('❯ \n  ⏵⏵ auto mode on\n', 'claude-code', 'idle'), null);
});


test("a table in an agent's reply comes out as markdown rows, each cell's wrapped text joined, with the text around it kept", () => {
  const screen = [
    '⏺ For the sign, there are two options:',
    '',
    '  ┌────────────┬──────────────────┐',
    '  │   Option   │  What it takes   │',
    '  ├────────────┼──────────────────┤',
    '  │            │ Two people can     │',
    '  │ A. Use      │ carry it on a   │',
    '  │ a frame    │ wooden frame.        │',
    '  ├────────────┼──────────────────┤',
    '  │ B. Roll up │ One person.         │',
    '  └────────────┴──────────────────┘',
    '',
    '  I recommend B.',
    '',
    '─────────────',
    '❯ ',
  ].join('\n');
  assert.equal(latestMessage(screen, 'claude-code', 'done'), [
    'For the sign, there are two options:',
    '',
    '| Option | What it takes |',
    '| --- | --- |',
    '| A. Use a frame | Two people can carry it on a wooden frame. |',
    '| B. Roll up | One person. |',
    '',
    'I recommend B.',
  ].join('\n'));
});

test("a '|' inside a table cell is escaped, so it stays in its cell", () => {
  const screen = [
    '⏺ Flags:',
    '  ┌──────────┬───────┐',
    '  │   Flag   │ Means │',
    '  ├──────────┼───────┤',
    '  │ --a|--b  │ Both  │',
    '  └──────────┴───────┘',
  ].join('\n');
  assert.equal(latestMessage(screen, 'claude-code', 'done'), 'Flags:\n| Flag | Means |\n| --- | --- |\n| --a\\|--b | Both |');
});
