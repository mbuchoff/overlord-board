// A fleet's terminals as a tree: its leads at the top, and each worker under
// the terminal that started it. A terminal that no one in the fleet started,
// such as a pane the user opened in the tab, sits at the top beside the leads.
export function agentTree(fleet) {
  const nodes = new Map();
  for (const a of fleet.agents) nodes.set(a.address, { ...a, kind: 'lead', children: [] });
  for (const w of fleet.worker_rows ?? []) nodes.set(w.address, { ...w, kind: 'worker', children: [] });
  const top = [];
  for (const node of nodes.values()) {
    const starter = node.kind === 'lead' ? null : nodes.get(node.parent);
    if (starter) starter.children.push(node);
    else top.push(node.kind === 'lead' ? node : Object.assign(node, { kind: 'pane' }));
  }
  return top;
}
