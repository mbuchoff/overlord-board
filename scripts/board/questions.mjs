// The questions Claude Code agents ask with AskUserQuestion, as data. Claude
// Code runs question-hook.mjs for each one (a PermissionRequest hook in
// ~/.claude/settings.json) while the question also shows in the agent's tab.
// The hook keeps the question in a file here until it's answered; the board
// shows it from that file and leaves the user's answer beside it, which the
// hook hands to Claude Code. Whichever answers first, the board or the tab,
// counts. Without the hook, the board reads the question off the screen
// (prompt.mjs).
//
// A permission prompt goes the same way, with `permission` ({ tool, input,
// suggestions }) in the place of `questions`, and the decision for Claude Code
// as its answer (permissions.mjs).
//
// In questionsDir(), for the question <id> = <Claude Code's pid>-<random>:
//   <id>.json         { id, claude, hook, askedAt, questions }, while it waits
//   <id>.answer.json  { answers }, from the board until the hook takes it
import { randomBytes } from 'node:crypto';
import { access, chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const questionsDir = () => process.env.OVERLORD_QUESTIONS_DIR
  || path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'robot-overlord', 'questions');

const ID = /^\d+-[0-9a-f]{16}$/;
const MAX_ANSWER = 100_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const there = (file) => access(file).then(() => true, () => false);
const questionFile = (dir, id) => path.join(dir, `${id}.json`);
const answerFile = (dir, id) => path.join(dir, `${id}.answer.json`);

export function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

// Written whole or not at all, readable only by this Mac's user.
async function writePrivate(file, value) {
  const part = `${file}.${randomBytes(4).toString('hex')}.part`;
  await writeFile(part, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
  await rename(part, file);
}

// Make the folder, for this Mac's user only.
export async function makeQuestionsDir(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
}

// Every question that waits. One whose hook was killed before it could clear
// up can't be answered here any more, so it's deleted.
async function waitingQuestions(dir) {
  const waiting = [];
  for (const name of await readdir(dir).catch(() => [])) {
    if (!name.endsWith('.json') || !ID.test(name.slice(0, -5))) continue;
    const asked = await readFile(path.join(dir, name), 'utf8').then(JSON.parse).catch(() => null);
    if (asked && running(asked.hook)) waiting.push(asked);
    else if (asked) await Promise.all([dropQuestion(dir, asked.id), rm(answerFile(dir, asked.id), { force: true })]);
  }
  return waiting;
}

// Whether a prompt's signature is the id of one a hook keeps here.
export const fromHook = (signature) => ID.test(String(signature));

// Keep what the Claude Code process `claude` asks: { questions } or
// { permission }. Gives its id.
export async function postQuestion(dir, { claude, hook = process.pid, ...asked }) {
  await makeQuestionsDir(dir);
  await waitingQuestions(dir);
  const id = `${claude}-${randomBytes(8).toString('hex')}`;
  await writePrivate(questionFile(dir, id), { id, claude, hook, askedAt: Date.now(), ...asked });
  return id;
}

// The answer the board left for a question, taken (its files are gone then),
// or null if there's none yet.
export async function takeAnswer(dir, id) {
  const text = await readFile(answerFile(dir, id), 'utf8').catch(() => null);
  if (text == null) return null;
  // The answer goes first: that's how the board knows it was taken. If the
  // board took it back in the meantime, it has told the user so.
  if (!(await rm(answerFile(dir, id)).then(() => true, () => false))) return null;
  await dropQuestion(dir, id);
  return JSON.parse(text).answers;
}

export const dropQuestion = (dir, id) => rm(questionFile(dir, id), { force: true });

// The question or permission prompt the Claude Code process `claude` waits on,
// of those that `fits` if given, the newest if there are several, or null.
export async function pendingQuestion(dir, claude, fits = () => true) {
  const asked = (await waitingQuestions(dir)).filter((q) => q.claude === Number(claude) && fits(q));
  return asked.sort((a, b) => b.askedAt - a.askedAt)[0] ?? null;
}

// A question as the page shows it, in the place of one read off the screen
// (promptOn): its id is its signature, and it has every part at once.
export function promptOf(asked) {
  return {
    signature: asked.id,
    question: asked.questions[0].question,
    parts: asked.questions.map((part) => ({
      heading: part.header ?? '',
      question: part.question,
      multi: part.multiSelect === true,
      options: part.options.map(({ label, description, preview }) => ({ label, note: description ?? '', preview: preview ?? '' })),
    })),
  };
}

// Claude Code's `answers` ({ <question>: <answer> }) from the page's, one per
// part: { picked: [index, …], text }, text being the user's own words. Several
// are joined as Claude Code joins them, the user's own words last. Throws,
// with a message for the page, when a part has no answer or one it can't have.
export function answersFrom(questions, given) {
  const refuse = (message) => {
    throw Object.assign(new Error(message), { status: 400 });
  };
  if (!Array.isArray(given) || given.length !== questions.length) refuse('Answer every part of the question.');
  return Object.fromEntries(questions.map((part, i) => {
    const picked = given[i]?.picked ?? [];
    const own = typeof given[i]?.text === 'string' ? given[i].text.trim() : '';
    if (!Array.isArray(picked) || new Set(picked).size !== picked.length || picked.some((n) => !Number.isInteger(n) || !part.options[n])) refuse(`"${part.question}" has no such choice.`);
    if (own.length > MAX_ANSWER) refuse("That answer is over 100,000 characters: save it to a file and answer with the file's path instead.");
    const all = [...[...picked].sort((a, b) => a - b).map((n) => part.options[n].label), ...(own ? [own] : [])];
    if (!all.length) refuse(`Answer "${part.question}" first.`);
    if (all.length > 1 && !part.multiSelect) refuse(`"${part.question}" takes one answer.`);
    return [part.question, all.join(', ')];
  }));
}

// Leave the user's answers for the hook and wait for it to take them. Gives
// whether it did: if the question was answered or dismissed in the tab first,
// or its hook ended, nothing is left behind.
export async function giveAnswers(dir, id, answers, { waitMs = 5000 } = {}) {
  if (!ID.test(String(id)) || !(await there(questionFile(dir, id)))) return false;
  await writePrivate(answerFile(dir, id), { answers });
  for (const until = Date.now() + waitMs; Date.now() < until;) {
    await sleep(50);
    if (!(await there(answerFile(dir, id)))) return true;
    if (!(await there(questionFile(dir, id)))) break;
  }
  // Taken in the last moment, or never: whoever deletes the file decides.
  return rm(answerFile(dir, id)).then(() => false, () => true);
}

// Whether a Claude Code session still waits on the question it was waiting on
// when first seen, from each look at its ~/.claude/sessions/<pid>.json: the
// time its status last changed stays the same while one question waits, and
// changes once it's answered or dismissed in the tab. A session not seen
// waiting within `graceMs` never asked here.
export function waitingWatch(now = Date.now(), graceMs = 10_000) {
  let since = null;
  return (session, at = Date.now()) => {
    if (session?.status !== 'waiting') return since == null && at - now < graceMs;
    since ??= session.statusUpdatedAt;
    return session.statusUpdatedAt === since;
  };
}
