import { useState } from 'react';
import { cn } from '@/lib/utils';
import { Choice, OwnWords } from './Choice.jsx';
import { answerDraftKey, drafts } from './drafts.js';
import { post } from './format.js';
import { QuestionAnswer } from './QuestionAnswer.jsx';

// An answer as the line under the choices repeats it: its start, on one line.
const shortened = (text) => {
  const [line] = text.split('\n');
  return line.length > 80 || line !== text ? `${line.slice(0, 80).trimEnd()}…` : line;
};

// What a blocked agent waits on, for the user to answer: a question or a
// permission prompt its hook gave the board, or a prompt read off its screen.
// Key it by agent.prompt.signature, so a new one starts fresh.
export function PromptAnswer({ agent, className }) {
  if (!agent.prompt) return null;
  const Answer = agent.prompt.parts ? QuestionAnswer : NumberedPrompt;
  return <Answer agent={agent} className={className} />;
}

// A prompt with a button for each numbered choice. A permission prompt its hook
// gave shows its whole `request` and is answered through that hook. For one
// read off the agent's screen, a button presses that number in the agent's tab,
// as the user would there; the one that takes the user's own words ("Type
// something else") opens a box here instead, and sending types them into that
// choice in the tab. The board answers only if the agent still waits on this
// same prompt.
function NumberedPrompt({ agent, className }) {
  const { prompt } = agent;
  const hooked = prompt.request != null;
  const [sending, setSending] = useState(null);
  const [answered, setAnswered] = useState(null);
  const [error, setError] = useState(null);
  const draft = answerDraftKey(agent.address, prompt.signature);
  // Whether the box for the user's own words is open: 'kept' from the start,
  // when it holds an answer typed earlier and not sent, or 'opened' by the
  // user.
  const [typing, setTyping] = useState(() => (drafts.get(draft) ? 'kept' : null));
  const inTab = (option) => prompt.multi || option.n > 9;
  const ownWords = prompt.options.find((option) => option.typed && !inTab(option));
  const answer = async (option, text) => {
    setSending(option.n);
    setError(null);
    try {
      await post('/api/answer', { address: agent.address, signature: prompt.signature, n: option.n, text });
      setAnswered({ n: option.n, label: text ? shortened(text) : option.label });
    } finally {
      setSending(null);
    }
  };
  const choose = (option) => answer(option).catch((e) => setError(e.message));
  return (
    <div className={cn('prompt grid gap-2', className)}>
      {prompt.question && (
        <div className="prompt-question rounded-md border-l-4 border-destructive bg-destructive/5 px-3 py-2 text-sm font-medium break-words whitespace-pre-line">
          {prompt.question}
        </div>
      )}
      {hooked && (
        <pre tabIndex={0} aria-label="What it asks to run" className="prompt-request max-h-96 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs break-words whitespace-pre-wrap">{prompt.request}</pre>
      )}
      <div className="prompt-choices grid gap-1.5" role="group" aria-label="Its choices">
        {prompt.options.map((option) => {
          const types = option === ownWords;
          return (
            <Choice
              key={option.n}
              n={option.n}
              label={option.label}
              note={option.note}
              busy={sending === option.n}
              variant={answered?.n === option.n ? 'default' : 'outline'}
              disabled={inTab(option) || sending != null || answered != null}
              aria-expanded={types ? Boolean(typing && !answered) : undefined}
              title={inTab(option) ? 'Answer this one in its tab in Herdr.' : types ? 'Type your own answer here' : hooked ? undefined : `Press ${option.n} in ${agent.address}'s tab`}
              onClick={() => (types ? setTyping(typing ? null : 'opened') : choose(option))}
            />
          );
        })}
      </div>
      {ownWords && typing && !answered && (
        <OwnWords address={agent.address} draft={draft} opened={typing === 'opened'} deliver={(text) => answer(ownWords, text)} />
      )}
      <p className={cn('text-xs', error ? 'text-destructive' : 'text-muted-foreground')} role={error ? 'alert' : undefined}>
        {error
          ?? (answered
            ? `Answered “${answered.label}”. This moves on once it stops waiting.`
            : prompt.multi
              ? 'It takes several choices at once: answer it in its tab in Herdr.'
              : hooked
                ? `You can also answer in ${agent.address}'s tab, which says why it asks: whichever comes first counts.`
                : `Your answer goes to ${agent.address}'s tab only if it still shows this prompt.${ownWords ? '' : ' To type an answer, use its tab in Herdr.'}`)}
      </p>
    </div>
  );
}
