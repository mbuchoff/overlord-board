import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { MessageBox } from './MessageBox.jsx';

// One numbered choice of a prompt or question an agent waits on. `mark`: an
// icon in front, for a choice that's picked first and sent later.
export function Choice({ n, label, note, preview, mark, busy = false, ...button }) {
  return (
    <Button variant="outline" className="h-auto justify-start py-2 text-left whitespace-normal" {...button}>
      {mark}
      <span className="grid min-w-0 gap-0.5">
        <span><span className="font-mono text-muted-foreground">{n}.</span> {label}{busy ? '…' : ''}</span>
        {note && note !== label && <span className="text-xs font-normal text-muted-foreground">{note}</span>}
        {preview && <span className="mt-1 max-h-72 overflow-auto rounded border bg-muted/40 p-2 font-mono text-xs font-normal whitespace-pre">{preview}</span>}
      </span>
    </Button>
  );
}

// The box for the user's own words, under "Type something else". One the user
// just opened takes the cursor and scrolls clear of focus mode's bottom bar.
export function OwnWords({ opened, ...props }) {
  const box = useRef(null);
  useEffect(() => {
    if (opened) box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [opened]);
  return (
    <div ref={box} className="scroll-mb-32">
      <MessageBox placeholder="Type your answer. ⌘ Enter sends." autoFocus={opened} keepScroll {...props} />
    </div>
  );
}
