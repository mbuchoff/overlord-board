import { existsSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const AGENTS = ['claude', 'codex'];
const KEY = '[A-Za-z][A-Za-z0-9]*-[0-9]+';
const DEFAULT_KIND = {
  id: 'task',
  label: 'Task',
  agents: AGENTS,
  titlePlaceholder: 'A few words',
  requestPlaceholder: 'What should the agent do?',
  folder: 'tasks/{date}-{titleSlug}',
  tab: '{title}',
  name: '{titleSlug}',
  scheduled: true,
};

function resolveHome(value) {
  return value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : path.resolve(value);
}

function object(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} must be an object`);
  return value;
}

function string(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} must be a nonempty string`);
  return value;
}

function boolean(value, field) {
  if (typeof value !== 'boolean') throw new Error(`${field} must be true or false`);
  return value;
}

function pattern(value, field) {
  try {
    new RegExp(string(value, field), 'i');
  } catch {
    throw new Error(`${field} must be a valid regular expression`);
  }
  return value;
}

function folderMode(value, field) {
  if (!['unique', 'reuse', 'ticket-workspace'].includes(value)) throw new Error(`${field} must be unique, reuse or ticket-workspace`);
}

function agentRolesOf(rules = []) {
  if (!Array.isArray(rules)) throw new Error('agentRoles must be a list');
  return rules.map((entry, index) => {
    const field = `agentRoles[${index}]`;
    const rule = object(entry, field);
    const { label, markerFile, directory } = rule;
    string(label, `${field}.label`);
    if (markerFile !== undefined) {
      string(markerFile, `${field}.markerFile`);
      if (directory !== undefined || path.isAbsolute(markerFile) || markerFile.split('/').includes('..')) {
        throw new Error(`${field}.markerFile must be relative to the agent's folder and used without directory`);
      }
    }
    if (directory !== undefined && string(directory, `${field}.directory`).includes('/')) {
      throw new Error(`${field}.directory must be a single directory name`);
    }
    return { label, markerFile, directory };
  });
}

export function agentRole(folder, rules) {
  for (const { label, markerFile, directory } of rules) {
    if (markerFile === undefined && directory === undefined) return label;
    if (folder && markerFile !== undefined && existsSync(path.join(folder, markerFile))) return label;
    if (folder && directory !== undefined && path.dirname(folder).split(path.sep).includes(directory)) return label;
  }
  return 'Agent';
}

function kindOf(value, index) {
  const field = `kinds[${index}]`;
  const kind = object(value, field);
  for (const key of ['id', 'label', 'folder', 'tab', 'name']) string(kind[key], `${field}.${key}`);
  if (!/^[a-z][a-z0-9-]*$/.test(kind.id)) throw new Error(`${field}.id must use lowercase letters, digits and hyphens`);
  for (const key of ['titlePlaceholder', 'requestPlaceholder', 'ticketPlaceholder', 'requestLabel', 'defaultTitle', 'defaultSlug', 'emptyRequestError', 'startLabel']) {
    if (key in kind) string(kind[key], `${field}.${key}`);
  }
  for (const key of ['scheduled', 'titleOptionalWithTicket', 'requestOptional']) {
    if (key in kind) boolean(kind[key], `${field}.${key}`);
  }
  if ('task' in kind && typeof kind.task !== 'string') throw new Error(`${field}.task must be a string`);
  if ('ticket' in kind && !['optional', 'required'].includes(kind.ticket)) throw new Error(`${field}.ticket must be optional or required`);
  if ('folderMode' in kind) folderMode(kind.folderMode, `${field}.folderMode`);
  if (kind.withTicket !== undefined) {
    const override = object(kind.withTicket, `${field}.withTicket`);
    string(override.folder, `${field}.withTicket.folder`);
    if ('folderMode' in override) folderMode(override.folderMode, `${field}.withTicket.folderMode`);
  }
  const agents = 'agents' in kind ? kind.agents : AGENTS;
  if (!Array.isArray(agents) || !agents.length || new Set(agents).size !== agents.length || agents.some((agent) => !AGENTS.includes(agent))) {
    throw new Error(`${field}.agents must list one or both of claude and codex`);
  }
  if (kind.launch !== undefined) {
    const launch = object(kind.launch, `${field}.launch`);
    if (agents.length !== 1 || agents[0] !== 'claude') throw new Error(`${field}.launch requires agents to be ["claude"]`);
    if ('command' in launch && !/^\/[\w:-]+$/.test(string(launch.command, `${field}.launch.command`))) {
      throw new Error(`${field}.launch.command must be a slash command`);
    }
    if ('resumeScript' in launch) {
      const script = string(launch.resumeScript, `${field}.launch.resumeScript`);
      if (path.isAbsolute(script) || script.split('/').includes('..')) throw new Error(`${field}.launch.resumeScript must be relative to the fleet folder`);
    }
    if ('effort' in launch) string(launch.effort, `${field}.launch.effort`);
    if ('compactWindow' in launch && (!Number.isSafeInteger(launch.compactWindow) || launch.compactWindow < 1)) {
      throw new Error(`${field}.launch.compactWindow must be a positive integer`);
    }
  }
  return { ...kind, agents };
}

function validate(raw) {
  const config = object(raw, 'config');
  const repos = resolveHome(string('repos' in config ? config.repos : '~/repos', 'repos'));
  const ports = { stable: 8790, dev: 8791, ...('ports' in config ? object(config.ports, 'ports') : {}) };
  for (const role of ['stable', 'dev']) {
    if (!Number.isInteger(ports[role]) || ports[role] < 1 || ports[role] > 65535) throw new Error(`ports.${role} must be an integer from 1 to 65535`);
  }
  const kinds = 'kinds' in config ? config.kinds : [DEFAULT_KIND];
  if (!Array.isArray(kinds) || !kinds.length) throw new Error('kinds must be a nonempty list');
  const checkedKinds = kinds.map(kindOf);
  if (new Set(checkedKinds.map((kind) => kind.id)).size !== kinds.length) throw new Error('kind ids must be unique');
  const ticketPattern = pattern('ticketPattern' in config ? config.ticketPattern : KEY, 'ticketPattern');
  const ticketLink = config.ticketLink === undefined ? null : object(config.ticketLink, 'ticketLink');
  if (ticketLink) {
    if ('baseUrl' in ticketLink) {
      const url = URL.parse(string(ticketLink.baseUrl, 'ticketLink.baseUrl'));
      if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('ticketLink.baseUrl must be an HTTP or HTTPS URL');
    }
    pattern(ticketLink.keyPattern ?? ticketPattern, 'ticketLink.keyPattern');
    if ('label' in ticketLink) string(ticketLink.label, 'ticketLink.label');
  }
  const starters = 'starters' in config ? object(config.starters, 'starters') : {};
  for (const group of ['scheduled', 'fleetJob', 'email']) {
    if (!(group in starters)) continue;
    if (!Array.isArray(starters[group])) throw new Error(`starters.${group} must be a list`);
    for (const [index, starter] of starters[group].entries()) {
      const field = `starters.${group}[${index}]`;
      object(starter, field);
      for (const key of ['label', 'name', 'message', ...(group === 'email' ? ['from', 'subject'] : [])]) string(starter[key], `${field}.${key}`);
    }
  }
  const emailTriggers = { enabled: false, ...('emailTriggers' in config ? object(config.emailTriggers, 'emailTriggers') : {}) };
  boolean(emailTriggers.enabled, 'emailTriggers.enabled');
  if (emailTriggers.enabled || 'kind' in emailTriggers) {
    const kind = checkedKinds.find((item) => item.id === (emailTriggers.kind ?? checkedKinds[0].id));
    if (!kind || kind.ticket === 'required' || !kind.agents.includes('claude')) {
      throw new Error('emailTriggers.kind must name a kind that can start Claude without a ticket');
    }
    emailTriggers.kind = kind.id;
  }
  if ('report' in config && typeof config.report !== 'string') throw new Error('report must be a string');
  const stopTicketContainers = 'stopTicketContainers' in config
    ? boolean(config.stopTicketContainers, 'stopTicketContainers')
    : false;
  const agentShell = 'agentShell' in config ? string(config.agentShell, 'agentShell') : '';
  if (agentShell && !path.isAbsolute(agentShell) && !agentShell.startsWith('~/')) {
    throw new Error('agentShell must be an absolute path or start with ~/');
  }
  const shell = process.env.OVERLORD_AGENT_SHELL ?? agentShell;
  return {
    repos, ports, kinds: checkedKinds, ticketPattern, starters, emailTriggers, stopTicketContainers, report: config.report ?? '',
    agentShell: shell.startsWith('~/') ? resolveHome(shell) : shell,
    agentRoles: agentRolesOf(config.agentRoles),
    ticketLink: ticketLink?.baseUrl ? { ...ticketLink, keyPattern: ticketLink.keyPattern ?? ticketPattern } : null,
  };
}

export function loadConfig(file = process.env.OVERLORD_CONFIG || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'overlord-board', 'config.json')) {
  const location = resolveHome(file);
  let contents;
  try {
    contents = readFileSync(location, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return validate({});
    throw new Error(`Overlord Board config ${location}: could not read the file (${error.code})`);
  }
  try {
    return validate(JSON.parse(contents));
  } catch (error) {
    const message = error instanceof SyntaxError ? 'invalid JSON' : error.message;
    throw new Error(`Overlord Board config ${location}: ${message}`);
  }
}

export function pageConfig(config) {
  const keys = ['id', 'label', 'agents', 'ticket', 'titlePlaceholder', 'requestPlaceholder', 'ticketPlaceholder', 'requestLabel', 'defaultTitle', 'titleOptionalWithTicket', 'requestOptional', 'scheduled', 'startLabel'];
  return {
    kinds: config.kinds.map((kind) => Object.fromEntries(keys.filter((key) => key in kind).map((key) => [key, kind[key]]))),
    ticketLink: config.ticketLink,
    starters: config.starters,
    emailEnabled: config.emailTriggers.enabled,
  };
}

export function hcCommand() {
  const installed = path.join(os.homedir(), '.local', 'bin', 'hc');
  return process.env.HC || (existsSync(installed) ? installed : 'hc');
}

// Settings also used by the shell commands.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const config = loadConfig();
    switch (process.argv[2]) {
      case 'stable': console.log(config.ports.stable); break;
      case 'dev': console.log(config.ports.dev); break;
      case 'repos': console.log(config.repos); break;
      case 'agent-shell': console.log(config.agentShell); break;
      case 'stop-ticket-containers': console.log(config.stopTicketContainers); break;
      default: throw new Error('Choose stable, dev, repos, agent-shell or stop-ticket-containers.');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
