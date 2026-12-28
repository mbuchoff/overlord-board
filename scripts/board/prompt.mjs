// The prompt an agent is blocked on, read off the bottom of its screen: a
// permission prompt or a question, with numbered choices. Pressing a choice's
// number in the agent's tab picks it, so the board can answer for the user. On
// the choice that takes the user's own words, it opens a text field in place.
import { createHash } from 'node:crypto';

const OPTION = /^\s*([❯›>]\s*)?(\d+)\.\s+(\S.*)$/;
const RULE = /^[─━]{10,}/;
const DASHES = /^[╌┄]{10,}$/;
// The hint under a prompt: "↑/↓ to navigate · enter to select · esc to cancel",
// or "Enter to select · Tab/Arrow keys to navigate · Esc to cancel".
const HINT = /\besc to\b/i;
// The hint while the cursor is in a choice's text field: "enter to submit".
const FIELD_HINT = /\benter to submit\b/i;
// The parts of a question in several parts, above it, in one Claude Code or
// another: "←  ☐ Colour  ☐ Size  ✔ Submit  →" or "Ask  Colour ✔   Size   Submit".
const PARTS = /^(?:←\s+)?(.*\S\s{2,}(?:[✔✓]\s)?Submit)(?:\s+→)?$/;
// Claude's countdown to refusing a permission prompt by itself: stale as soon
// as it's read, and it changes every second.
const COUNTDOWN = /will automatically block this request in/;
const QUESTION_LINES = 30;
// The choice that takes the user's own words, while its field is empty.
const TYPED = /^Type something/i;
// As long as a message from the page may be (MAX_MESSAGE in actions.mjs).
const MAX_ANSWER = 100_000;

const indent = (line) => line.length - line.trimStart().length;
const isRule = (line) => RULE.test(line.trim()) || DASHES.test(line.trim());

function optionAt(line) {
  const m = OPTION.exec(line);
  if (!m) return null;
  return { n: Number(m[2]), label: m[3].trim(), column: line.lastIndexOf(m[3]), cursor: Boolean(m[1]) };
}

// The choices from line `first` (choice 1) through line `last`, or null if
// anything in between is neither a choice nor a note under one.
function choices(lines, first, last) {
  const options = [];
  for (let i = first; i <= last; i += 1) {
    const line = lines[i];
    const option = optionAt(line);
    const current = options.at(-1);
    if (option && option.n === options.length + 1 && (!current || option.column === current.column)) {
      options.push({ ...option, notes: [] });
    } else if (!line.trim() || isRule(line)) {
      // a blank line between choices, or the rule above "Chat about this"
    } else if (current && indent(line) >= current.column) {
      current.notes.push(line.trim());
    } else {
      return null;
    }
  }
  return options.length >= 2 ? options : null;
}

// { question, options: [{ n, label, note, typed }], multi, cursor, drafting }
// for the prompt at the bottom of `screen` (hc read's text), or null if none is
// waiting there. typed marks the choice that takes the user's own words; multi,
// choices that are ticked several at once and then submitted; cursor is the
// choice the cursor is on (null if none), and drafting says it's in a text
// field that already holds words, which take the label's place.
export function promptOn(screen) {
  const lines = String(screen ?? '').split('\n').map((line) => line.trimEnd());
  let last = lines.length - 1;
  while (last >= 0 && (!lines[last].trim() || lines[last].startsWith('[hc]') || isRule(lines[last]) || HINT.test(lines[last]))) last -= 1;
  if (last < 0) return null;
  let options = null;
  let first = last;
  for (; first >= Math.max(0, last - 40); first -= 1) {
    if (optionAt(lines[first])?.n !== 1) continue;
    options = choices(lines, first, last);
    if (options) break;
  }
  if (!options) return null;
  const question = [];
  for (let i = first - 1; i >= Math.max(0, first - QUESTION_LINES); i -= 1) {
    const line = lines[i].trim();
    if (RULE.test(line)) break;
    const parts = PARTS.exec(line)?.[1].split(/\s{2,}/).join(' · ');
    const text = parts ?? line.replace(/^│\s?/, '').trim();
    if (text && !DASHES.test(text) && !COUNTDOWN.test(text)) question.unshift(text);
  }
  const at = options.find((option) => option.cursor);
  return {
    question: question.join('\n'),
    options: options.map(({ n, label, notes }) => ({ n, label, note: notes.join(' '), typed: TYPED.test(label) })),
    multi: options.some(({ label }) => /^\[[ xX✓✔]\]/.test(label)),
    cursor: at?.n ?? null,
    drafting: Boolean(at) && !TYPED.test(at.label) && lines.slice(last + 1).some((line) => FIELD_HINT.test(line)),
  };
}

// What identifies a prompt: its question and choices. The board sends it with
// an answer, and the answer is pressed only if the agent still shows it.
export function promptSignature(prompt) {
  const words = JSON.stringify([prompt.question, prompt.options.map((o) => [o.n, o.label])]);
  return createHash('sha256').update(words).digest('hex').slice(0, 16);
}

// What answering `prompt` takes, for the page's { n, text }: text is the
// user's own words, for the choice that takes them. Gives { choice, move,
// ready, key, text }: press `move` first, unless it's null, and go on only
// once ready(cursor) is true, then press `key`, or type `text` and Enter.
// While the cursor is in the text field a number is typed into it, not
// pressed, so another choice starts by leaving the field. Throws, with a
// message for the page, when the board can't give that answer.
export function answerSteps(prompt, { n, text }) {
  const refuse = (status, message) => {
    throw Object.assign(new Error(message), { status });
  };
  const choice = prompt.options.find((o) => o.n === n);
  if (!choice) refuse(400, `It has no choice ${n}.`);
  if (n > 9 || prompt.multi) refuse(400, 'That choice needs its tab. Answer it there.');
  if (prompt.drafting) refuse(409, "There's an unfinished answer in its tab. Send or clear it there first.");
  if (choice.typed) {
    const words = typeof text === 'string' ? text.trim() : '';
    if (!words) refuse(400, 'Type your answer first.');
    if (words.length > MAX_ANSWER) refuse(400, "That answer is over 100,000 characters: save it to a file and answer with the file's path instead.");
    return { choice, move: prompt.cursor === n ? null : String(n), ready: (cursor) => cursor === n, key: null, text: words };
  }
  if (text != null) refuse(400, `Choice ${n} doesn't take typed words.`);
  const inField = prompt.options.some((o) => o.typed && o.n === prompt.cursor);
  return { choice, move: inField ? 'up' : null, ready: (cursor) => cursor !== prompt.cursor, key: String(n), text: null };
}
