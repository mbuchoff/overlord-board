// Turns a New fleet request into the folder and arguments for overlord.sh spawn.
import path from 'node:path';
import { withFiles } from './held.mjs';
import { readSnooze } from './snooze.mjs';

const MAX_REQUEST = 100_000;
const MAX_NAME = 32;

// Lower-case words joined by hyphens, cut at a word to fit `max`.
export function slug(text, max = 40) {
  const s = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const at = cut.lastIndexOf('-');
  return (at > max / 3 ? cut.slice(0, at) : cut).replace(/-+$/, '');
}

// `base`, or `base-2`, `base-3`… if it's taken.
function free(base, taken) {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

const render = (pattern, values) => pattern.replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, (match, key) => Object.hasOwn(values, key) ? values[key] : match);

function workingIn(fleets, folder) {
  const there = fleets.find((fleet) => fleet.agents.some((agent) => agent.folder === folder));
  return there ? `"${readSnooze(there.name)?.name ?? there.name}" (#${there.priority})` : null;
}

export function taskPlan(body, { config, board, today, repos, workspaces = [], occupied = () => false, sources = {}, attached = [] }) {
  const kind = config.kinds.find((item) => item.id === body?.kind);
  if (!kind) throw new Error('Choose what kind of task it is.');
  const text = (value) => (typeof value === 'string' ? value.trim() : '');
  const key = kind.ticket ? text(body.ticket) : '';
  if (key && !new RegExp(`^(?:${config.ticketPattern})$`, 'i').test(key)) throw new Error(`"${key}" isn't a valid ticket key.`);
  if (!key && kind.ticket === 'required') throw new Error('Enter a ticket key.');
  const ticket = key.toLowerCase();
  let title = text(body.title).replace(/\s+/g, ' ');
  if (ticket && title.toLowerCase() === ticket) title = '';
  if (title.length > 60) throw new Error('Keep the name to a few words.');
  const request = text(body.request);
  if (request.length > MAX_REQUEST) throw new Error("That's over 100,000 characters: save it to a file and give the agent the file's path instead.");
  if (!request && !kind.requestOptional) throw new Error(kind.emptyRequestError ?? 'Write what the agent should do.');
  const agent = body.agent || kind.agents[0];
  if (!kind.agents.includes(agent)) throw new Error('Choose an agent supported by this kind of task.');

  const fleets = board?.fleets ?? [];
  const last = fleets.filter((fleet) => !fleet.overlord).length + 1;
  const at = body.at ?? 1;
  if (!Number.isInteger(at) || at < 1 || at > last) throw new Error(`Choose a priority from 1 to ${last}.`);
  const overlord = fleets.find((fleet) => fleet.overlord)?.agents[0]?.address ?? null;
  const names = new Set(fleets.flatMap((fleet) => [...fleet.agents, ...(fleet.worker_rows ?? [])]).map((row) => row.name).filter(Boolean));

  const override = ticket ? kind.withTicket : undefined;
  const mode = override?.folderMode ?? kind.folderMode ?? 'unique';
  let existing;
  if (mode === 'ticket-workspace') {
    if (!ticket) throw new Error('Enter a ticket key.');
    const matches = workspaces.filter((folder) => folder.toLowerCase().startsWith(`${ticket}-`));
    if (matches.length > 1) throw new Error(`More than one workspace starts with ${ticket}: ${matches.join(', ')}. Choose the right workspace before starting it.`);
    [existing] = matches;
    if (existing) title ||= existing.slice(ticket.length + 1).replace(/-/g, ' ');
    else if (!title && !kind.defaultTitle) throw new Error(`There's no workspace for ${key.toUpperCase()} yet: give it a name to start in a new one.`);
  }
  title ||= kind.defaultTitle ?? '';
  if (!title && !(ticket && kind.titleOptionalWithTicket)) throw new Error('Give it a name: a few words.');
  const values = {
    date: today, ticket, title,
    ticketTitle: [ticket, title].filter(Boolean).join(' - '),
    titleSlug: slug(title),
    ticketOrShortTitle: ticket || slug(title, MAX_NAME),
    ticketTitleSlug: slug([ticket, title].filter(Boolean).join(' ')),
    ticketCustomTitleSlug: slug([ticket, title === kind.defaultTitle ? '' : title].filter(Boolean).join(' ')),
    overlord: overlord ?? '',
    board: sources.board ?? '',
    skill: sources.skill ?? '',
    scripts: sources.scripts ?? '',
  };
  if (!values.ticketCustomTitleSlug) values.ticketCustomTitleSlug = kind.defaultSlug ?? values.titleSlug;
  const folderPattern = override?.folder ?? kind.folder;
  let cwd = path.resolve(repos, existing ?? render(folderPattern, values));
  if (!cwd.startsWith(repos.endsWith(path.sep) ? repos : repos + path.sep)) throw new Error('The fleet folder must be inside the repos folder.');
  const create = !existing;
  if (mode !== 'unique') {
    const there = workingIn(fleets, cwd);
    if (there) throw new Error(`${there} already works there: message it instead.`);
  } else {
    const base = cwd;
    for (let n = 2; occupied(cwd); n++) cwd = `${base}-${n}`;
  }
  const tab = render(kind.tab, values);
  const name = free(slug(render(kind.name, values), MAX_NAME - 3) || 'task', names);
  const report = overlord ? render(config.report, { ...values, name }) : '';
  const asked = withFiles(request, attached);
  const task = render(kind.task ?? '{request}', { ...values, name, request: asked, report, cwd });
  const args = ['spawn', '--name', name, '--cwd', cwd, '--tab', tab, '--at', String(at)];
  if (agent === 'codex') args.push('--kind', 'codex');
  const launch = kind.launch ?? {};
  for (const [key, flag] of [['command', '--command'], ['resumeScript', '--resume-script'], ['effort', '--effort'], ['compactWindow', '--compact-window']]) {
    if (launch[key]) args.push(flag, String(launch[key]));
  }
  if (task) args.push('--task', task);
  return { kind: kind.id, agent, cwd, create, tab, name, at, args };
}
