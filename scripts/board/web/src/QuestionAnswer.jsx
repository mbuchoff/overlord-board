import { useEffect, useState } from 'react';
import { Circle, CircleDot, Loader2, Square, SquareCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { answeredParts, answersOf, draftOf, formFrom, pick, toggleOwn, typed } from './answers.js';
import { Choice, OwnWords } from './Choice.jsx';
import { answerDraftKey, drafts } from './drafts.js';
import { post } from './format.js';

// A question a Claude agent asks, as its hook gave it (prompt.parts), answered
// through that hook rather than by pressing keys in its tab. One question that
// takes one answer is sent by clicking it; several parts, or one that takes
// several answers, are filled in here and sent together. The last choice of
// each is the user's own words, as in the tab. What's filled in is kept until
// sent. Key it by agent.prompt.signature, so a new question starts fresh.
export function QuestionAnswer({ agent, className }) {
  const { parts, signature } = agent.prompt;
  const atOnce = parts.length === 1 && !parts[0].multi;
  const draft = answerDraftKey(agent.address, signature);
  const [form, setForm] = useState(() => formFrom(drafts.get(draft), parts));
  // The part whose own-words box the user just opened, for the cursor.
  const [opened, setOpened] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [answered, setAnswered] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => drafts.set(draft, answered ? '' : draftOf(form)), [draft, form, answered]);

  const submit = async (answers, said = 'Answered.') => {
    setSending(true);
    setError(null);
    try {
      await post('/api/answer', { address: agent.address, signature, answers });
      drafts.set(draft, '');
      setAnswered(said);
    } finally {
      setSending(false);
    }
  };
  const done = answeredParts(form);
  const ready = done === parts.length && !uploading && !sending && !answered;
  const sendAll = () => ready && submit(answersOf(form)).catch((e) => setError(e.message));
  const choose = (i, n) => {
    const next = pick(form, parts, i, n);
    if (!atOnce) setForm(next);
    else submit([{ picked: [n], text: '' }], `Answered “${parts[0].options[n].label}”.`).catch((e) => setError(e.message));
  };
  const openOwn = (i) => {
    setOpened(form[i].own ? null : i);
    setForm(toggleOwn(form, parts, i));
  };

  return (
    <div className={cn('prompt grid gap-4', className)}>
      {parts.map((part, i) => {
        const { picked, own } = form[i];
        const [On, Off] = part.multi ? [SquareCheck, Square] : [CircleDot, Circle];
        const mark = (on) => !atOnce && (on ? <On className="text-primary" /> : <Off className="text-muted-foreground" />);
        return (
          <div key={part.question} className="question-part grid gap-2">
            <div className="prompt-question rounded-md border-l-4 border-destructive bg-destructive/5 px-3 py-2 text-sm font-medium break-words whitespace-pre-line">
              {part.heading && <div className="text-xs font-normal text-muted-foreground">{part.heading}{part.multi ? ' · pick any' : ''}</div>}
              {part.question}
            </div>
            <div className="prompt-choices grid gap-1.5" role="group" aria-label={part.question}>
              {part.options.map((option, n) => (
                <Choice
                  key={option.label}
                  n={n + 1}
                  {...option}
                  mark={mark(picked.includes(n))}
                  aria-pressed={atOnce ? undefined : picked.includes(n)}
                  disabled={sending || answered != null}
                  onClick={() => choose(i, n)}
                />
              ))}
              <Choice
                n={part.options.length + 1}
                label="Type something else"
                mark={mark(own)}
                aria-expanded={own && !answered}
                disabled={sending || answered != null}
                onClick={() => openOwn(i)}
              />
            </div>
            {own && !answered && (
              <OwnWords
                address={agent.address}
                opened={opened === i}
                kept={{ get: () => form[i].text, set: (_, text) => setForm((old) => typed(old, i, text)) }}
                deliver={atOnce ? (text) => submit([{ picked: [], text }]) : undefined}
                onSubmit={atOnce ? undefined : sendAll}
                onUploading={setUploading}
              />
            )}
          </div>
        );
      })}
      {!atOnce && !answered && (
        <div className="flex flex-wrap items-center gap-3">
          <Button className="send-answers" disabled={!ready} title="Send (⌘ Enter from a box)" onClick={sendAll}>
            {sending && <Loader2 className="animate-spin" />}{parts.length > 1 ? 'Send answers' : 'Send answer'}
          </Button>
          {parts.length > 1 && <span className="text-xs text-muted-foreground">{done} of {parts.length} answered</span>}
        </div>
      )}
      <p className={cn('text-xs', error ? 'text-destructive' : 'text-muted-foreground')} role={error ? 'alert' : undefined}>
        {error ?? (answered ? `${answered} This moves on once it stops waiting.` : `You can also answer in ${agent.address}'s tab: whichever comes first counts.`)}
      </p>
    </div>
  );
}
