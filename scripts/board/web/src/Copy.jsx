import { useRef, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { setWrap, useWrap, wrapClass } from './wrap.js';

// Copy text to the clipboard. The page is on 127.0.0.1, which browsers trust
// with the clipboard; the older way is kept for a browser that doesn't.
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    Object.assign(area.style, { position: 'fixed', opacity: '0' });
    document.body.append(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  }
}

// Copy rendered markdown as formatted text, for pasting into an email, with
// the markdown itself for places that take only plain text.
export async function copyRich(element, plain) {
  try {
    const shown = element.querySelector('.md').cloneNode(true);
    for (const button of shown.querySelectorAll('button')) button.remove();
    await navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([shown.innerHTML], { type: 'text/html' }),
      'text/plain': new Blob([plain], { type: 'text/plain' }),
    })]);
    return true;
  } catch {
    return copyText(plain);
  }
}

// A button that copies `text` (or what `text()` gives when pressed), or
// does what `copy()` does, which says whether it copied.
export function CopyButton({ text, copy, label = 'Copy' }) {
  const [done, setDone] = useState(null);
  return (
    <button
      type="button"
      className="copy"
      onClick={async (event) => {
        event.stopPropagation();
        const copied = copy ? await copy() : await copyText(typeof text === 'function' ? text() : text);
        setDone(copied ? 'Copied' : "Couldn't copy");
        setTimeout(() => setDone(null), 1500);
      }}
    >
      {done ?? label}
    </button>
  );
}

// A "Wrap" checkbox: turns wrapping long lines on or off, everywhere on the board.
export function WrapCheckbox() {
  const on = useWrap();
  return (
    <label
      className="wrap-check inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground select-none"
      title={on ? 'Long lines wrap. Uncheck to scroll them sideways instead.' : 'Wrap long lines'}
      onClick={(event) => event.stopPropagation()}
    >
      <Checkbox className="size-3.5" checked={on} onCheckedChange={(checked) => setWrap(checked === true)} />
      Wrap
    </label>
  );
}

// A code block in a message, with buttons that wrap its lines and copy its code.
export function CodeBlock({ className, ...props }) {
  const pre = useRef(null);
  const wrap = useWrap();
  return (
    <div className="code-block">
      <pre ref={pre} className={cn(className, wrapClass(wrap))} {...props} />
      <span className="code-buttons">
        <WrapCheckbox />
        <CopyButton text={() => (pre.current?.textContent ?? '').replace(/\n$/, '')} />
      </span>
    </div>
  );
}
