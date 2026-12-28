// The line a message gets for secure text saved in a file: where it is, what
// the user called it, and to keep the text itself out of the conversation.
export function secureLine(path, label) {
  const name = String(label ?? '').replace(/\s+/g, ' ').trim();
  return `Secure text${name ? ` (${name})` : ''} is in ${path}. Use it from the file, e.g. "$(cat <file>)" in a command; don't print, repeat or commit it. It's deleted when this conversation ends, or after 7 days.`;
}
