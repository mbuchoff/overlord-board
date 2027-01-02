#!/usr/bin/env node
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const root = process.env.BOARD_FIXTURE_DIR;
if (!root) throw new Error('Missing scratch fixture directory');
const file = join(root, 'herdr.json');
const read = () => JSON.parse(readFileSync(file, 'utf8'));
const output = (value) => console.log(JSON.stringify(value));
const rpcError = (id, code, kind) => ({ jsonrpc: '2.0', id, error: { code, message: kind, data: { kind } } });
const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });
const [command, ...args] = process.argv.slice(2);
const app = basename(process.argv[1]);
const change = (fn) => {
  const lock = join(root, 'herdr-lock');
  const start = Date.now();
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST' || Date.now() > start + 5000) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    const data = read();
    const value = fn(data);
    writeFileSync(file + '.next', JSON.stringify(data));
    renameSync(file + '.next', file);
    return value;
  } finally {
    rmdirSync(lock);
  }
};

const pause = (name) => {
  if (!existsSync(join(root, `hold-${name}`))) return;
  writeFileSync(join(root, `entered-${name}`), '');
  const end = Date.now() + 8000;
  while (!existsSync(join(root, `release-${name}`))) {
    if (Date.now() >= end) throw new Error(`Fixture did not release ${name}`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
};

if (app === 'docker') {
  appendFileSync(join(root, 'docker.log'), JSON.stringify([command, ...args]) + '\n');
  if (command === 'ps') console.log(read().containers.join('\n'));
  else if (command === 'stop') change((data) => { data.containers = data.containers.filter((name) => !args.includes(name)); });
  else process.exitCode = 2;
} else if (app === 'claude') {
  readFileSync(0, 'utf8');
  output({ result: JSON.stringify({
    state: 'finished', line: 'The sample is ready.', by: null, show: null,
    kind: 'answer', asks: [], notice: '', settles: false,
    do_now: '', same_as: 0, result: 'The seed list is ready', stuck: '',
  }) });
} else if (command === 'connect') {
  const { id, method, params } = JSON.parse(readFileSync(0, 'utf8'));
  if (method === 'doc.get') {
    if (read().failLayout) {
      output(rpcError(id, -32000, 'unavailable'));
      process.exit();
    }
    const data = read();
    output(rpcResult(id, { version: data.version, value: data.layout }));
  } else if (method === 'doc.set') {
    const scenario = read().placementReceipt;
    if (scenario === 'missing') process.exit(0);
    if (scenario === 'malformed') {
      output(rpcResult(id, { version: '7' }));
      process.exit(0);
    }
    if (scenario === 'rejected') {
      output(rpcError(id, -32602, 'invalid_params'));
      process.exit(0);
    }
    const receipt = change((data) => {
      if (data.moveLeadOnPlacement) {
        delete data.moveLeadOnPlacement;
        const tabs = data.layout.spaces[0].tabs;
        const source = tabs.find(({ id }) => id === 'catalog');
        const i = source.root.children.findIndex(({ content }) => content.terminal === 'catalog-a');
        tabs.find(({ id }) => id === 'peer').root.children.push(...source.root.children.splice(i, 1));
        data.version++;
      }
      if (params.version !== data.version) return rpcError(id, -32000, 'conflict');
      data.layout = params.value;
      if (data.unavailableAfterWrite) data.failLayout = true;
      if (data.failLayoutAfterPlacement && data.layout.spaces[0].tabs.some(({ name }) => name === 'Fern survey')) data.failLayout = true;
      const version = ++data.version;
      if (data.renameAfterWrite) {
        data.layout.spaces[0].tabs.find(({ id }) => id === 'peer').name = 'Orchard notes';
        data.version++;
      }
      return rpcResult(id, { version });
    });
    if (scenario === 'applied-but-disconnected') process.exitCode = 5;
    else output(receipt);
  } else process.exitCode = 2;
} else if (command === 'get') {
  if (args[0] === 'catalog-a' && read().failRetireLookup && existsSync(join(process.env.OVERLORD_SUSPENDED_DIR, 'catalog.json'))) {
    change((data) => { delete data.failRetireLookup; });
    process.exit(3);
  }
  if (read().lateLead && existsSync(join(process.env.OVERLORD_SUSPENDED_DIR, 'catalog.json'))) {
    change((data) => {
      Object.assign(data.terminals.find(({ address }) => address === 'catalog-b'), data.lateLead);
      delete data.lateLead;
    });
  }
  const data = read();
  const terminal = data.failGet === args[0] ? null : data.terminals.find((item) => [item.address, item.name].includes(args[0]));
  if (!terminal) process.exitCode = 3;
  else output(terminal);
} else if (command === 'ls') {
  const label = args.indexOf('--label');
  const [key, value] = label < 0 ? [] : args[label + 1].split('=');
  const { terminals } = read();
  output({
    terminals: terminals.filter((item) => (item.state === 'live' || args.includes('--all')) && (!key || item.labels[key] === value)),
    hidden_finished: args.includes('--all') ? 0 : terminals.filter(({ state }) => state === 'finished').length,
    machines: [],
  });
} else if (command === 'label') {
  if (read().failLabel === args[0]) process.exit(5);
  output(change((data) => {
    const terminal = data.terminals.find(({ address }) => address === args[0]);
    if (!terminal) throw new Error('No fake terminal ' + args[0]);
    for (const label of args.slice(1)) {
      const [key, value] = label.split('=');
      if (value) terminal.labels[key] = value;
      else delete terminal.labels[key];
    }
    if (data.extendWakeOnLabel && args.slice(1).some((item) => item.startsWith('overlord.wake_id='))) {
      data.layout.spaces[0].tabs.find(({ id }) => id === 'catalog').name = '...Seed catalog';
      data.version++;
    }
    return terminal;
  }));
} else if (command === 'kill') {
  pause('kill');
  if (read().failKill === args[0]) process.exit(5);
  output(change((data) => {
    const terminal = data.terminals.find(({ address }) => address === args[0]);
    terminal.state = 'finished';
    terminal.foreground = null;
    terminal.status = null;
    for (const space of data.layout.spaces) {
      for (const tab of space.tabs) tab.root.children = tab.root.children.filter((child) => child.content.terminal !== args[0]);
      space.tabs = space.tabs.filter((tab) => tab.root.children.length);
    }
    data.version++;
    return terminal;
  }));
} else if (command === 'rm') {
  if (!read().terminals.some(({ address, state }) => address === args[0] && state === 'finished')) process.exit(3);
  change((data) => { data.terminals = data.terminals.filter(({ address }) => address !== args[0]); });
  output({ removed: args[0] });
} else if (command === 'run') {
  pause('run');
  const data = read();
  if (data.failRun || data.failOpenAt === data.totalOpens + 1) {
    console.error('The fixture refused to open the agent.');
    process.exitCode = 5;
  } else {
    const result = change((state) => {
      const argv = args.slice(args.indexOf('--') + 1);
      const labels = {};
      for (let i = 0; i < args.length && args[i] !== '--'; i++) {
        if (args[i] === '--label') {
          const [key, value] = args[++i].split('=');
          labels[key] = value;
        }
      }
      const tabId = labels['herdr.tab'];
      if (!tabId) throw new Error('Fixture will only open a synthetic fleet lead');
      const address = 'opened-' + ++state.totalOpens;
      const name = args[args.indexOf('--name') + 1];
      const cwd = args[args.indexOf('--cwd') + 1];
      const session = argv[argv.indexOf('--resume') + 1];
      const pid = 500100 + state.totalOpens;
      const status = { app: 'claude-code', state: 'idle' };
      const terminal = {
        address, name, cwd, argv, labels, turn: 0, status, state: 'live', created_ms: Date.now(),
        screen: 'exact', cols: 80, rows: 24, foreground: { pid, name: 'claude', cwd, argv },
      };
      state.terminals.push(terminal);
      writeFileSync(join(process.env.HOME, '.claude', 'sessions', pid + '.json'), JSON.stringify({ sessionId: session, cwd, pid }));
      const space = state.layout.spaces.find(({ id }) => id === labels['herdr.space']);
      let tab = space.tabs.find(({ id }) => id === tabId);
      if (!tab) {
        tab = { id: tabId, name, root: { type: 'row', children: [] } };
        space.tabs.push(tab);
      }
      tab.root.children.push({ content: { terminal: address } });
      state.version++;
      return terminal;
    });
    output(result);
  }
} else if (command === 'events') {
  output({ seq: 0, terminals: [] });
  if (read().persistentEvents) setTimeout(() => {}, 8000);
} else if (command === 'read') {
  console.log('The synthetic terminal is quiet.');
} else {
  console.error('Unexpected fake command ' + command);
  process.exitCode = 2;
}
