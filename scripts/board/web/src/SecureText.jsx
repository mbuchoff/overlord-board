import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn, dialogClass, fieldClass } from '@/lib/utils';
import { saveSecureText } from './format.js';

// Paste text the agent should have without it being in the conversation: it's
// saved in a file in the agent's folder that only this Mac's user can read, and `onSaved(path, label)`
// puts the file's path in the message. What's pasted is never kept in the
// browser (no draft), and closing the box forgets it.
export function SecureText({ address, open, onClose, onSaved }) {
  const dialog = useRef(null);
  const field = useRef(null);
  const [text, setText] = useState('');
  const [label, setLabel] = useState('');
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    const d = dialog.current;
    if (open && !d.open) {
      d.showModal();
      field.current?.focus();
    } else if (!open && d.open) {
      d.close();
    }
    if (!open) {
      setText('');
      setLabel('');
      setShown(false);
      setError(null);
    }
  }, [open]);

  async function save() {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await saveSecureText(address, text, label);
      onSaved(saved.path, label);
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-label="Add secure text"
      className={dialogClass}
      onClose={onClose}
      // Not closed mid-save: the file would be saved with nothing naming it.
      onCancel={(e) => busy && e.preventDefault()}
      onKeyDown={(e) => {
        // Escape closes this box only, not the top bar's panel behind it.
        e.stopPropagation();
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
          e.preventDefault();
          save();
        }
      }}
    >
      {open && (
        <div className="grid gap-3">
          <h2 className="text-lg font-semibold">Add secure text</h2>
          <p className="text-sm text-muted-foreground">
            It's saved in a private file in this agent's folder, which git ignores, and deleted when this agent's conversation ends (after 7 days at most). Your message gets the file's path, not the text.
          </p>
          <textarea
            ref={field}
            rows={4}
            value={text}
            aria-label="Secure text"
            placeholder="Paste a password, key or other private text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            disabled={busy}
            className={cn(fieldClass, 'resize-y font-mono', !shown && text && '[-webkit-text-security:disc]')}
            onChange={(e) => setText(e.target.value)}
          />
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox checked={shown} onCheckedChange={(on) => setShown(on === true)} />
            Show the text
          </label>
          <input
            value={label}
            maxLength={60}
            aria-label="What it is"
            placeholder="What it is (optional; the agent sees this)"
            autoComplete="off"
            disabled={busy}
            className={fieldClass}
            onChange={(e) => setLabel(e.target.value)}
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="mt-2 flex justify-between gap-2">
            <Button disabled={!text.trim() || busy} title="Add to message (⌘ Enter)" onClick={save}>{busy ? 'Saving…' : 'Add to message'}</Button>
            <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
