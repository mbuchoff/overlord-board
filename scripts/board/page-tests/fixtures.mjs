export const epoch = Date.parse('2026-06-05T14:00:00Z');

export function lead(address, options = {}) {
  const { text = 'The work is ready for a look.', at = epoch - 180000, reply = {}, ...rest } = options;
  return {
    address, name: null, parent: null, app: 'claude-code', state: 'done',
    for_minutes: 1, unseen: false, title: address, msg: null, since_ms: at,
    turn: 5, woke_turn: null, wake_id: null, urgent: false, latest: text,
    prompt: null, snooze_ended: false, ...rest,
    reply: { text, at, quiet: false, user_at: null, kind: 'news', pending: null, ...reply },
  };
}

export function fleet(id, name, priority, options = {}) {
  const { agent = {}, agents = [lead(id + '-lead', agent)], standing = status('finished'), ...rest } = options;
  return {
    id, name, priority, overlord: false, snooze: null, urgent: false, workers: 0,
    worker_rows: [], agents, files: [], pages: [], standing, ...rest,
  };
}

export function status(state, by = null) {
  return { state, line: state === 'waiting' ? 'Waiting for work to finish' : state, by, show: null };
}

export const alpha = (options) => fleet('catalog', 'Seed catalog', 1, options);
export const beta = (options) => fleet('orchard', 'Orchard map', 4, options);
export const gamma = (options) => fleet('compost', 'Compost notes', 5, options);
export const room = [alpha(), beta(), gamma()];
export const controller = fleet('overlord', 'robot overlord', 0, { overlord: true });
export const jobs = [{
  id: 'daily', name: 'Garden brief', state: 'on', next: epoch + 86400000, runs: [],
  message: 'Write the brief', when: 'daily', chat: { address: 'brief-lead', how: 'own', app: 'claude-code' },
}];

export const six = [
  alpha(),
  fleet('fan', 'Greenhouse fan', 2, {
    agent: { background: 'fan-test' }, standing: status('waiting', 'fan-lead'),
  }),
  fleet('pump', 'Pond pump', 3, { standing: status('person') }),
  beta({ agent: { state: 'working' }, standing: status('working') }),
  gamma({ standing: status('waiting', 'orchard') }),
  fleet('brief', 'Garden brief', 6),
];

export function event(fleets, extra = {}) {
  return {
    generatedAt: epoch, fleets: [controller, ...fleets], suspended: [], elsewhere: [],
    programs: [], closed: [], jobs: [], triggers: [], mail: null, error: null,
    messages: [], board: 'stable', boot: 'fixture', ...extra,
  };
}

export const urgent = { urgent: true };
export const unread = { agent: { unseen: true } };

export function woke(make, id, options = {}) {
  return make({ agent: { unseen: true, snooze_ended: true, woke_turn: 5, wake_id: id, ...options } });
}

export function laterReply(options = {}) {
  return {
    state: 'done', unseen: true, turn: 6, at: epoch + 5000,
    text: 'Glad it helps.', reply: { kind: 'nothing' }, ...options,
  };
}
