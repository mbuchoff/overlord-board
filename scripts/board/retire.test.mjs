import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const overlord = fileURLToPath(new URL('../overlord.sh', import.meta.url));
const standIn = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const root = process.env.RETIRE_FIXTURE_DIR;
const live = path.join(root, 'live');
const terminal = fs.existsSync(live);
const [command, ...args] = process.argv.slice(2);
const out = (value) => console.log(JSON.stringify(value));

if (path.basename(process.argv[1]) === 'docker') {
  const stopped = path.join(root, 'stopped');
  fs.appendFileSync(path.join(root, 'docker.log'), JSON.stringify([command, ...args]) + '\\n');
  if (command === 'ps') {
    console.log('plot-142-preview');
    if (!fs.existsSync(stopped)) console.log('plot-42-preview');
  } else if (command === 'stop' && args.join(' ') === '--timeout 10 plot-42-preview') {
    fs.writeFileSync(stopped, '');
  } else process.exit(2);
} else if (command === 'get' && terminal && args[0] === 't1') {
  const cwd = path.join(root, 'plot-42-color-chart');
  out({ address: 't1', name: 'color-chart', cwd, state: 'live', created_ms: Date.now(), status: { app: 'claude-code', state: 'idle' } });
} else if (command === 'get') {
  process.exit(3);
} else if (command === 'ls') {
  out({ terminals: terminal && !args.includes('--label') ? [{ address: 't1' }] : [] });
} else if (command === 'connect') {
  const request = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (request.method !== 'doc.get') process.exit(2);
  const tabs = terminal ? [{ id: 'chart', name: 'Color chart', root: { content: { terminal: 't1' } } }] : [];
  out({ id: request.id, result: { value: { spaces: [{ id: 'studio', tabs }] } } });
} else if (command === 'events') {
  out({ snapshot: true });
} else if (command === 'kill' && terminal && args[0] === 't1') {
  fs.unlinkSync(live);
} else if (command !== 'rm' || args[0] !== 't1') {
  process.exit(2);
}
`;

function studio(t, config) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'retire-fleet-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  const script = path.join(bin, 'fixture');
  writeFileSync(script, standIn, { mode: 0o700 });
  symlinkSync('fixture', path.join(bin, 'docker'));
  symlinkSync('fixture', path.join(bin, 'hc'));
  const configFile = path.join(dir, 'config.json');
  if (config) writeFileSync(configFile, JSON.stringify(config));
  writeFileSync(path.join(dir, 'live'), '');
  const env = {
    ...process.env,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    HC: path.join(bin, 'hc'),
    HC_TERMINAL_ID: '',
    HERDR_SPACE: 'studio',
    OVERLORD_CONFIG: configFile,
    RETIRE_FIXTURE_DIR: dir,
  };
  return {
    retire: (...args) => JSON.parse(execFileSync('bash', [overlord, 'retire', 't1', ...args], { env, encoding: 'utf8', timeout: 10_000 })),
    dockerCalls: () => {
      try {
        return readFileSync(path.join(dir, 'docker.log'), 'utf8').trim().split('\n').map(JSON.parse);
      } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
      }
    },
  };
}

test('retiring a fleet with the default config closes its tab without calling Docker', (t) => {
  const fixture = studio(t);
  assert.deepEqual(fixture.retire().containers, []);
  const result = fixture.retire('--yes');
  assert.equal(result.tab_closed, true);
  assert.deepEqual(result.containers_stopped, []);
  assert.deepEqual(fixture.dockerCalls(), []);
});

test('retiring with ticket container cleanup enabled lists and stops only matching containers', (t) => {
  const fixture = studio(t, { stopTicketContainers: true });
  assert.deepEqual(fixture.retire().containers, ['plot-42-preview']);
  assert.deepEqual(fixture.dockerCalls(), [['ps', '--format', '{{.Names}}']]);
  const result = fixture.retire('--yes');
  assert.equal(result.tab_closed, true);
  assert.deepEqual(result.containers_stopped, ['plot-42-preview']);
  assert.deepEqual(fixture.dockerCalls().filter(([command]) => command === 'stop'), [
    ['stop', '--timeout', '10', 'plot-42-preview'],
  ]);
});

test('retiring only the fleet leaves ticket containers alone even when cleanup is enabled', (t) => {
  const fixture = studio(t, { stopTicketContainers: true });
  assert.deepEqual(fixture.retire('--only-fleet').containers, []);
  assert.equal(fixture.retire('--only-fleet', '--yes').tab_closed, true);
  assert.deepEqual(fixture.dockerCalls(), []);
});
