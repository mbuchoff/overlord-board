import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerSteps, promptOn, promptSignature } from './prompt.mjs';

const RULE = '─'.repeat(120);
const DASH = '╌'.repeat(120);

const permissionScreen = (countdown) => `
⏺ The seed trays are sorted. I'll preview the planting list.
${RULE}
 Bash command
 Preview the first two entries in the planting list

${DASH}
 │ sed -n '1,2p' planting.txt
${DASH}

 ⚠ Claude Code will automatically block this request in ${countdown}, to avoid holding up an unattended session

 Do you want to proceed?
 ❯ 1. Yes
   2. No

 tab to amend · ctrl+x r to report unwanted prompt · esc to cancel
${RULE.slice(0, 90)} garden-notes ─
[hc] only its screen: it is blocked; history is not scrolled in this state
`;

const questionScreen = `
⏺ Two trays fit on the windowsill. · summary
${RULE}
  Ask · Seeds
  │ Which seeds should we start on the windowsill
  │ before the weather warms?
  ❯ 1. Basil (Recommended)
       Give it the warmest spot.
    2. Peas
       Put the tray beside the door.
    3. Type something else
  ↑/↓ to navigate · enter to select · esc to cancel
${RULE.slice(0, 90)} garden-notes ─
[hc] only its screen: it is blocked; history is not scrolled in this state
`;

test("a question an agent asks shows its heading, its text and each numbered choice with its note, and marks the choice that needs typed words", () => {
  assert.deepEqual(promptOn(questionScreen), {
    question: 'Ask · Seeds\nWhich seeds should we start on the windowsill\nbefore the weather warms?',
    options: [
      { n: 1, label: 'Basil (Recommended)', note: 'Give it the warmest spot.', typed: false },
      { n: 2, label: 'Peas', note: 'Put the tray beside the door.', typed: false },
      { n: 3, label: 'Type something else', note: '', typed: true },
    ],
    multi: false,
    cursor: 1,
    drafting: false,
  });
});

test('a permission prompt shows the command it would run and the Yes and No choices', () => {
  const prompt = promptOn(permissionScreen('1:57'));
  assert.deepEqual(prompt.options.map((o) => [o.n, o.label, o.typed]), [[1, 'Yes', false], [2, 'No', false]]);
  assert.match(prompt.question, /^Bash command\nPreview the first two entries in the planting list/);
  assert.match(prompt.question, /sed -n '1,2p' planting\.txt/);
  assert.match(prompt.question, /Do you want to proceed\?$/);
});

test("a prompt is the same prompt while only its countdown to blocking changes, and a different one when its question or choices change", () => {
  assert.equal(promptSignature(promptOn(permissionScreen('1:57'))), promptSignature(promptOn(permissionScreen('0:42'))));
  assert.notEqual(promptSignature(promptOn(permissionScreen('1:57'))), promptSignature(promptOn(questionScreen)));
});

test("a screen with no choices waiting at its bottom has no prompt, even if a numbered list appears higher up", () => {
  const screen = `
⏺ Here's the plan:
  1. Build it
  2. Test it
✻ Baked for 5s · done 3:24 PM
${RULE}
❯
${RULE}
  ⏵⏵ bypass permissions on (shift+tab to cycle)
`;
  assert.equal(promptOn(screen), null);
});

test('a question whose choices are ticked several at once is marked as such, since one number does not answer it', () => {
  const screen = `
${RULE}
  Which checks should run?
  ❯ 1. [ ] Unit tests
    2. [✓] Browser tests
    3. [ ] Type something else
    4. Submit
  ↑/↓ to navigate · space to toggle · enter to select · esc to cancel
`;
  assert.equal(promptOn(screen).multi, true);
  assert.equal(promptOn(questionScreen).multi, false);
});

// Claude Code's question with several parts: a line of the parts above it,
// its text behind a bar, and "Chat about this" under a rule below the choices.
const partsScreen = `
❯ The page needs one button.
${RULE}
←  ☐ Colour  ☐ Size  ✔ Submit  →

│ Which colour should the button be? It shows on
│ every page.

❯ 1. Blue (Recommended)
     Matches the header.
  2. Green
     Stands out more.
  3. Type something.
${RULE}
  4. Chat about this

Enter to select · Tab/Arrow keys to navigate · Esc to cancel
[hc] only its screen: it is blocked; history is not scrolled in this state
`;

test('a question in several parts shows which parts it has, its text and every choice, including "Chat about this" below the rule', () => {
  assert.deepEqual(promptOn(partsScreen), {
    question: '☐ Colour · ☐ Size · ✔ Submit\nWhich colour should the button be? It shows on\nevery page.',
    options: [
      { n: 1, label: 'Blue (Recommended)', note: 'Matches the header.', typed: false },
      { n: 2, label: 'Green', note: 'Stands out more.', typed: false },
      { n: 3, label: 'Type something.', note: '', typed: true },
      { n: 4, label: 'Chat about this', note: '', typed: false },
    ],
    multi: false,
    cursor: 1,
    drafting: false,
  });
});

test('once every part is answered, the question shows the parts, the answers given and the Submit answers and Cancel choices', () => {
  const screen = `
${RULE}
  Ask  Colour ✔   Size ✔   Submit

  Colour:  Blue
  Size:    Large

  ❯ 1. Submit answers
    2. Cancel

  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel

${RULE.slice(0, 90)} prompt-probe ─
`;
  const prompt = promptOn(screen);
  assert.equal(prompt.question, 'Ask · Colour ✔ · Size ✔ · Submit\nColour:  Blue\nSize:    Large');
  assert.deepEqual(prompt.options.map((o) => [o.n, o.label]), [[1, 'Submit answers'], [2, 'Cancel']]);
});

// The question with its cursor in the text field of "Type something else",
// empty (Claude Code keeps the label there) or holding words typed in the tab.
const fieldScreen = (words = 'Type something else') => `
${RULE}
  Ask · Colour

  Which colour should the button be?
    1. Blue
       Matches the header.
    2. Green
       Stands out more.
  ❯ 3. ${words}

  ↑/↓ to navigate · enter to submit · ctrl+g to edit in nano · esc to cancel
`;
const colourScreen = fieldScreen().replace('  ❯ 3.', '    3.').replace('    1.', '  ❯ 1.').replace('enter to submit · ctrl+g to edit in nano', 'enter to select');

test('a prompt is still the same prompt once its text field is open, so an answer can be typed into it', () => {
  const [before, open] = [promptOn(colourScreen), promptOn(fieldScreen())];
  assert.deepEqual([before.cursor, open.cursor, open.drafting], [1, 3, false]);
  assert.equal(promptSignature(before), promptSignature(open));
});

test("the user's own words go into the choice that takes them: its number opens the field, and they're typed only once the cursor is there", () => {
  const steps = answerSteps(promptOn(colourScreen), { n: 3, text: '  2 shades of teal\n\n- and white  ' });
  assert.deepEqual([steps.move, steps.key, steps.text], ['3', null, '2 shades of teal\n\n- and white']);
  assert.deepEqual([steps.ready(1), steps.ready(3)], [false, true]);
});

test('with the text field already open, the words are typed without pressing its number again, which would be typed too', () => {
  const steps = answerSteps(promptOn(fieldScreen()), { n: 3, text: 'teal' });
  assert.deepEqual([steps.move, steps.text], [null, 'teal']);
});

test('a numbered choice is pressed as it is, but leaves an open text field first, where its number would be typed as words', () => {
  const plain = answerSteps(promptOn(colourScreen), { n: 2 });
  assert.deepEqual([plain.move, plain.key, plain.text], [null, '2', null]);
  const fromField = answerSteps(promptOn(fieldScreen()), { n: 2 });
  assert.deepEqual([fromField.move, fromField.key], ['up', '2']);
  assert.deepEqual([fromField.ready(3), fromField.ready(2)], [false, true]);
});

test("an answer half typed in the agent's tab is left alone: the board answers nothing until it's sent or cleared there", () => {
  const prompt = promptOn(fieldScreen('teal, but'));
  assert.equal(prompt.drafting, true);
  for (const answer of [{ n: 1 }, { n: 3 }, { n: 3, text: 'red' }]) {
    assert.throws(() => answerSteps(prompt, answer), { status: 409, message: /unfinished answer in its tab/ });
  }
});

test("an answer the prompt doesn't take is refused: no words for the choice that needs them, words for one that doesn't, an unknown choice, or one of several ticked at once", () => {
  const prompt = promptOn(colourScreen);
  assert.throws(() => answerSteps(prompt, { n: 3 }), { status: 400, message: 'Type your answer first.' });
  assert.throws(() => answerSteps(prompt, { n: 3, text: ' \n ' }), { status: 400, message: 'Type your answer first.' });
  assert.throws(() => answerSteps(prompt, { n: 3, text: 'x'.repeat(100_001) }), { status: 400, message: /over 100,000 characters/ });
  assert.throws(() => answerSteps(prompt, { n: 1, text: 'teal' }), { status: 400, message: /doesn't take typed words/ });
  assert.throws(() => answerSteps(prompt, { n: 5 }), { status: 400, message: 'It has no choice 5.' });
  assert.throws(() => answerSteps({ ...prompt, multi: true }, { n: 1 }), { status: 400, message: /needs its tab/ });
});
