import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const harness = dirname(fileURLToPath(import.meta.url));

export function scratchHerdr(test) {
  const repo = resolve(harness, '../../..');
  const root = mkdtempSync(join(tmpdir(), 'board-herdr-'));
  test.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home');
  const bin = join(root, 'bin');
  const cwd = join(root, 'garden-42-seeds');
  const projects = join(home, '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
  const sessions = join(home, '.claude', 'sessions');
  const suspended = join(root, 'suspended');
  const closed = join(root, 'closed');
  for (const folder of [bin, cwd, projects, sessions, suspended, closed]) mkdirSync(folder, { recursive: true });
  for (const program of ['hc', 'docker', 'claude']) symlinkSync(join(harness, 'fake-hc.mjs'), join(bin, program));
  const config = join(root, 'config.json');
  const start = Date.now();
  const write = (file, value) => writeFileSync(file, JSON.stringify(value));
  const transcript = (name, pid) => {
    write(join(sessions, pid + '.json'), { sessionId: name, cwd, pid });
    const entries = [
      { type: 'user', timestamp: new Date(start - 2000).toISOString(), message: { role: 'user', content: 'Make a seed list.' } },
      { type: 'assistant', timestamp: new Date(start - 1000).toISOString(), message: {
        id: 'answer-' + name, role: 'assistant', stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'The seed list is ready, with beans at the top.' }],
      } },
    ];
    writeFileSync(join(projects, name + '.jsonl'), entries.map(JSON.stringify).join('\n') + '\n');
  };
  const term = (address, app, turn, seen, pid, extra = {}) => {
    const labels = { 'herdr.space': 'studio', ...(seen === null ? {} : { 'herdr.seen': String(seen) }) };
    if (app) transcript(address, pid);
    return {
      address, name: address, cwd, turn, labels, created_ms: start - 1000, state: 'live',
      argv: [app ? 'claude' : 'sleep'], screen: 'exact', cols: 80, rows: 24,
      status: { app, state: app ? 'done' : 'live' },
      foreground: pid == null ? null : { pid, name: app ? 'claude' : 'sleep', cwd, argv: [app ? 'claude' : 'sleep'] }, ...extra,
    };
  };
  const terminals = [
    term('manager', 'claude-code', 1, 1, 500001),
    term('catalog-a', 'claude-code', 5, 4, 500002),
    term('catalog-b', 'claude-code', 0, null, 500003),
    term('peer', 'claude-code', 1, 1, 500004),
    term('peer-worker', null, 0, null, null, { parent: 'peer' }),
    term('catalog-worker', null, 0, null, null, { parent: 'catalog-a' }),
  ];
  terminals[0].labels.overlord = 'self';
  const tab = (id, name, addresses) => ({
    id, name, root: { id, type: 'row', children: addresses.map((terminal) => ({ content: { terminal } })) },
  });
  const layout = { spaces: [{ id: 'studio', tabs: [
    tab('manager', 'Manager', ['manager']),
    tab('catalog', 'Seed catalog', ['catalog-a', 'catalog-b']),
    tab('peer', 'Orchard map', ['peer']),
  ] }] };
  const data = join(root, 'herdr.json');
  write(data, { layout, terminals, version: 1, totalOpens: 0, containers: ['garden-42-preview'] });
  write(config, { stopTicketContainers: true });
  const env = {
    PATH: bin + delimiter + process.env.PATH, HOME: home, HC: join(bin, 'hc'),
    XDG_DATA_HOME: join(root, 'data'), XDG_CONFIG_HOME: join(root, 'config'),
    OVERLORD_JOBS_DIR: join(root, 'jobs'), OVERLORD_TRIGGERS_DIR: join(root, 'triggers'),
    OVERLORD_CONFIG: config, OVERLORD_SUSPENDED_DIR: suspended, OVERLORD_CLOSED_DIR: closed,
    OVERLORD_BOARD_RUNNING: '1', HC_TERMINAL_ID: 'manager', HERDR_SPACE: 'studio',
    BOARD_FIXTURE_DIR: root, LANG: 'en_US.UTF-8',
  };
  const shell = async (...args) => {
    const result = await exec('bash', [join(repo, 'scripts', 'overlord.sh'), ...args], { env, cwd, timeout: 30000 });
    return JSON.parse(result.stdout);
  };
  const store = () => JSON.parse(readFileSync(data, 'utf8'));
  const addRecord = (id, wake, options = {}) => {
    const lead = (address, unseen) => {
      transcript(address, 500006);
      return { address, app: 'claude-code', name: address, unseen, cwd, session: address, argv: ['claude', '--resume', address] };
    };
    const record = {
      version: 1, id, name: options.name ?? 'Fern survey', priority: 2, wake,
      suspended_at: start - 60000, leads: [lead(id + '-a', true), lead(id + '-b', false)],
    };
    if (options.closed) record.closed_at = start - 60000;
    write(join(options.closed ? closed : suspended, id + '.json'), record);
    return record;
  };
  const hold = (name) => {
    writeFileSync(join(root, `hold-${name}`), '');
    return {
      async entered() {
        const end = Date.now() + 5000;
        while (!existsSync(join(root, `entered-${name}`))) {
          if (Date.now() >= end) throw new Error(`Fixture did not reach ${name}`);
          await delay(20);
        }
      },
      release: () => writeFileSync(join(root, `release-${name}`), ''),
    };
  };
  return { root, env, shell, store, addRecord, suspended, cwd, hold, update: (fn) => {
    const state = store();
    fn(state);
    write(data, state);
  } };
}
