import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Loader2, LockKeyhole, Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { draftKey, drafts } from './drafts.js';
import { EffortButton } from './Effort.jsx';
import { flushEffort } from './effort.js';
import { agoText, post, uploadFile } from './format.js';
import { secureLine } from './secure.js';
import { SecureText } from './SecureText.jsx';

// Write to a fleet's lead from the page: the overlord, or the lead at
// `address`. Its answer shows as its latest message. ⌘ Enter (Ctrl+Enter) or
// the Send button sends, as everywhere on the board; Enter starts a new line.
// With `onSending`, sending hands off at once: the box empties and the caller
// gets the message (to show it, or to hide the box), the message goes in the
// background with the top bar's spinner, and if it fails `onFailed` brings
// the box back, with what was typed still in it.
// keepScroll puts the cursor in the box without scrolling the page to it.
// Files attached (the paperclip, or dropped or pasted into the box) are saved
// in the agent's folder at once, and the message names where each landed.
// The lock button takes text to keep out of the conversation (SecureText): it's
// saved in a private file in the agent's folder, and the message says only where.
// `agent`: the agent it writes to, for the button that changes its effort. A
// level just picked there goes in before the message, which then runs at it.
// `footer`: controls of the page's own for a row under the box, which then has
// Send at its end. Without it, Send is the last button beside the box.
// `deliver` sends what's typed somewhere else than as a message, such as an
// answer to a prompt, whose draft is kept apart under `draft`, or by the caller
// in `kept` ({ get, set }, like `drafts`). With `onSubmit` the box is one part
// of a form: it has no Send button, and ⌘ Enter sends the form.
// `onWriting` hears whether the user is in the middle of a message: something
// is typed, a file is uploading, or the box for secure text is open.
export function MessageBox({ address, agent, placeholder, sent = [], now, autoFocus, keepScroll = false, footer = null, draft, kept = drafts, deliver, onSubmit, onUploading, onWriting, onClose, onSending, onFailed }) {
  // What's typed is kept until sent, through reloads and rebuilt boxes.
  const to = draft ?? draftKey(address);
  const [text, setText] = useState(() => kept.get(to));
  const write = (value) => {
    setText(value);
    kept.set(to, value);
  };
  const latest = useRef(text);
  latest.current = text;
  const [uploading, setUploading] = useState(0);
  useEffect(() => onUploading?.(uploading > 0), [uploading, onUploading]);
  const chooser = useRef(null);
  const [securing, setSecuring] = useState(false);
  const writing = Boolean(text.trim()) || uploading > 0 || securing;
  useEffect(() => onWriting?.(writing), [writing, onWriting]);
  // Add a line of its own to what's typed.
  const addLine = (line) => {
    const old = latest.current;
    write(`${old}${old && !old.endsWith('\n') ? '\n' : ''}${line}\n`);
  };
  async function attach(files) {
    setError(null);
    for (const file of files) {
      setUploading((n) => n + 1);
      try {
        const saved = await uploadFile(address, file);
        addLine(`Attached file: ${saved.path}`);
      } catch (e) {
        setError(`${file.name}: ${e.message}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    box.current?.focus();
  }
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const box = useRef(null);
  useEffect(() => {
    if (!autoFocus || !box.current) return;
    box.current.focus({ preventScroll: keepScroll });
    // After a draft, to go on with it: the browser would start before it.
    box.current.setSelectionRange(box.current.value.length, box.current.value.length);
  }, [autoFocus, keepScroll]);

  const deliverMessage = async (message, options) => {
    if (agent) await flushEffort(agent.address);
    return post('/api/message', { address, text: message }, options);
  };

  async function send() {
    if (onSubmit) {
      onSubmit();
      return;
    }
    const message = text.trim();
    if (!message || sending || uploading > 0) return;
    if (onSending) {
      const typed = text;
      onSending(message);
      // What was typed stays saved until it's sent, so a box shown again
      // after a failure has it; anything typed since is kept after it.
      setText('');
      deliverMessage(message, { background: true }).then(
        () => drafts.get(to) === typed && drafts.set(to, ''),
        () => {
          setText((now) => {
            const back = now.trim() ? `${typed.trimEnd()}\n${now}` : typed;
            drafts.set(to, back);
            return back;
          });
          onFailed?.();
        },
      );
      return;
    }
    setSending(true);
    setError(null);
    try {
      await (deliver ?? deliverMessage)(message);
      write('');
    } catch (e) {
      setError(e.message);
    } finally {
      setSending(false);
    }
  }

  const sendButton = !onSubmit && (
    <Button
      size="icon-sm"
      className={cn('send rounded-full', footer && 'ml-auto')}
      aria-label="Send"
      title={sending ? 'Sending…' : uploading > 0 ? 'Sends once the files are uploaded' : 'Send (⌘ Enter)'}
      disabled={!text.trim() || uploading > 0 || sending}
      onClick={send}
    >
      {sending ? <Loader2 className="animate-spin" /> : <ArrowUp />}
    </Button>
  );

  return (
    <div className="mt-2 grid gap-2">
      <div className="flex items-stretch gap-2">
        <textarea
          ref={box}
          rows={2}
          value={text}
          placeholder={placeholder}
          className="min-h-16 w-full min-w-0 flex-1 resize-y rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
          onChange={(e) => write(e.target.value)}
          onDragOver={(e) => {
            if ([...e.dataTransfer.types].includes('Files')) e.preventDefault();
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault();
            attach([...e.dataTransfer.files]);
          }}
          onPaste={(e) => {
            if (!e.clipboardData.files.length) return;
            e.preventDefault();
            attach([...e.clipboardData.files]);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            } else if (e.key === 'Escape' && onClose && !text) {
              onClose();
            }
          }}
        />
        {/* What goes into the message: Upload files, Add secure text and Effort. */}
        <div className="flex shrink-0 flex-col justify-end gap-1">
          <Button
            size="icon-sm"
            variant="outline"
            className="attach rounded-full"
            aria-label="Upload files"
            title="Upload files: they're saved in its folder, and your message says where. You can also drop or paste files into the box."
            disabled={uploading > 0 || sending}
            onClick={() => chooser.current?.click()}
          >
            {uploading > 0 ? <Loader2 className="animate-spin" /> : <Paperclip />}
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            className="secure rounded-full"
            aria-label="Add secure text"
            title="Add secure text, such as a password: it's saved in a private file in its folder, and your message says where instead of showing it."
            disabled={sending}
            onClick={() => setSecuring(true)}
          >
            <LockKeyhole />
          </Button>
          {agent && <EffortButton agent={agent} />}
          {!footer && sendButton}
        </div>
        <input
          ref={chooser}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            const files = [...e.target.files];
            e.target.value = '';
            if (files.length) attach(files);
          }}
        />
      </div>
      {footer && <div className="flex items-end gap-2">{footer}{sendButton}</div>}
      <SecureText
        address={address}
        open={securing}
        onClose={() => {
          setSecuring(false);
          box.current?.focus();
        }}
        onSaved={(path, label) => addLine(secureLine(path, label))}
      />
      {(onClose || error) && (
        <div className="flex items-center gap-2">
          {onClose && <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}
          {error && <span className="text-sm text-destructive">{error}</span>}
        </div>
      )}
      {sent.length > 0 && (
        <ul className="grid gap-0.5 text-xs">
          {sent.slice(-3).map((m) => (
            <li key={m.at}>
              <span className="text-muted-foreground">You, {agoText(m.at, now)}:</span> {m.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
