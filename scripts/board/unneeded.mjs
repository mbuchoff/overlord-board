// Replies the user marked "Didn't need me" in focus mode, kept so that what
// focus mode shows can be tuned against the user's own judgment later. Each
// mark is one line of JSON appended to
// ~/.local/share/robot-overlord/unneeded.jsonl: when it was marked, the
// agent, its fleet, why it was listed, when the reply came, and the reply as
// focus mode showed it. The stable and dev boards append to the same file.
import { appendFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const dataDir = () => process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
export const unneededFile = () => process.env.OVERLORD_UNNEEDED_FILE || path.join(dataDir(), 'robot-overlord', 'unneeded.jsonl');

// The entries a mark is for: an agent's reply, with or without a question.
export const MARKABLE = new Set(['answer', 'question']);
// The most of a reply a mark keeps.
const MAX_TEXT = 100_000;

// The line to keep for a mark the page sent: { address, why, text, at, turn }.
// Throws when the agent isn't on the board or the entry isn't a reply.
export function unneededRecord(body, board, now = Date.now()) {
  const address = String(body?.address ?? '');
  const fleet = (board?.fleets ?? []).find((f) => f.agents.some((a) => a.address === address));
  if (!fleet) throw new Error(`No agent ${address || '(none)'} is on the board.`);
  if (!MARKABLE.has(body.why)) throw new Error('Only a reply can be marked.');
  if (typeof body.text !== 'string' || !body.text.trim()) throw new Error('The mark needs the reply it was for.');
  const agent = fleet.agents.find((a) => a.address === address);
  const at = Number.isFinite(body.at) ? new Date(body.at).toISOString() : null;
  return {
    marked_at: new Date(now).toISOString(),
    address,
    fleet: fleet.snooze?.name ?? fleet.name ?? null,
    overlord: Boolean(fleet.overlord),
    why: body.why,
    reply_at: at,
    turn: Number.isFinite(body.turn) ? body.turn : agent.turn ?? null,
    text: body.text.slice(0, MAX_TEXT),
  };
}

export async function saveUnneeded(file, record) {
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
}
