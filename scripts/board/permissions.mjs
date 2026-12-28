// The permission prompts Claude Code agents are blocked on, as data. The hook
// that keeps an agent's questions for the board (question-hook.mjs) also keeps
// what it's told about a permission prompt: the tool, its whole input, however
// little of it fits in the tab, and the rules Claude Code suggests for not
// asking again. The board shows that with choices of its own, and the answer
// goes back through the hook, like a question's (questions.mjs). A hook isn't
// told why Claude Code asks, or how long until it refuses by itself: only the
// tab says so.

// As much of a tool's input as the page shows, such as a whole file to write.
const MAX_SHOWN = 20_000;

const WHERE = { session: 'for this session', localSettings: 'in this project', projectSettings: 'in this project, for everyone', userSettings: 'in every project' };

// Whether the board can answer this PermissionRequest, as a hook is given it.
// Not a subagent's: Claude Code shows that prompt in the tab only once its
// hooks have ended, so waiting here would hide it there. Nor a plan's, whose
// choices aren't Yes and No.
export const answerable = ({ tool_name: tool, agent_id: subagent }) => Boolean(tool) && !subagent && tool !== 'ExitPlanMode';

// What saying Yes to a suggested rule means, or null for one the board doesn't
// know: it isn't offered then.
function suggestionLabel({ type, destination, rules, behavior, directories, mode }) {
  const where = WHERE[destination];
  if (!where) return null;
  if (type === 'addRules' && behavior === 'allow' && rules?.length) {
    return `Yes, and don't ask again for ${rules.map((rule) => (rule.ruleContent ? `${rule.toolName}(${rule.ruleContent})` : rule.toolName)).join(', ')} ${where}`;
  }
  if (type === 'addDirectories' && directories?.length) return `Yes, and always allow access to ${directories.join(', ')} ${where}`;
  if (type === 'setMode' && mode === 'acceptEdits') return `Yes, and accept edits without asking ${where}`;
  return null;
}

// The choices for a permission prompt, each with the decision Claude Code gets
// for it. No stops the agent, as it does in the tab.
function choices({ suggestions }) {
  const always = (Array.isArray(suggestions) ? suggestions : [])
    .map((suggestion) => ({ label: suggestionLabel(suggestion), decision: { behavior: 'allow', updatedPermissions: [suggestion] } }))
    .filter(({ label }) => label);
  return [
    { label: 'Yes', decision: { behavior: 'allow' } },
    ...always,
    { label: 'No', decision: { behavior: 'deny', message: 'The user said no.', interrupt: true } },
  ].map((choice, i) => ({ n: i + 1, ...choice }));
}

const fields = (input) => Object.entries(input).map(([name, value]) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return `${name}:${text.includes('\n') ? '\n' : ' '}${text}`;
}).join('\n');

// A permission prompt as the page shows it, in the place of one read off the
// screen (promptOn), with `request`: the command, or the tool's input.
export function permissionPrompt({ id, permission }) {
  const { tool, input } = permission;
  const { command, description, ...rest } = input;
  const isCommand = tool === 'Bash' && typeof command === 'string';
  const whole = isCommand ? command : fields(input);
  const lines = whole.split('\n').length;
  const title = `${isCommand ? 'Bash command' : tool}${lines > 1 ? ` · ${lines} lines` : ''}`;
  const over = whole.length - MAX_SHOWN;
  return {
    signature: id,
    question: [title, ...(isCommand ? [description, fields(rest)] : [])].filter(Boolean).join('\n'),
    request: over > 0 ? `${whole.slice(0, MAX_SHOWN)}\n… ${over.toLocaleString('en-US')} more characters, not shown here` : whole,
    options: choices(permission).map(({ n, label }) => ({ n, label, note: '', typed: false })),
    multi: false,
  };
}

// The choice `n` the user made, { label, decision }. Throws, with a message
// for the page, when there's no such choice.
export function permissionChoice(permission, n) {
  const choice = choices(permission).find((c) => c.n === n);
  if (!choice) throw Object.assign(new Error(`It has no choice ${n}.`), { status: 400 });
  return choice;
}
