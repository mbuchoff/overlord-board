// The latest message an agent shows on its screen (`hc read <t> --lines 0`).
//
// Claude Code marks each reply with ⏺ (older versions ●) and each tool call
// the same way followed by `Name(`. Codex marks its messages with •. A reply
// runs until the next marker, the prompt, or a status line. A blocked agent's
// question is in a box at the bottom of its screen, so that is shown instead.

const SIDE_PANEL_MIN_COLUMN = 20;
const BLOCKED_LINES = 12;

const parsers = {
  claude: {
    // Not a tool call, and not Claude Code's own session-feedback prompt.
    reply: /^[⏺●] (?![A-Za-z]+\()(?!How is Claude doing)/,
    // Also the hints Claude Code shows below a reply when the pane is scrolled up.
    end: /^(?:[⏺●] |✻ |❯|※ |─{3,}|\s+⎿|╭|╰|\s*Jump to bottom|\s*new task\? \/clear)/,
  },
  codex: {
    reply: /^• /,
    end: /^(?:• |› |▸ |─{3,}|╭|╰)/,
  },
};

// A pane can show a side panel (a diff, a file) right of the conversation.
function withoutSidePanel(line) {
  const bar = line.indexOf('│');
  return bar > SIDE_PANEL_MIN_COLUMN ? line.slice(0, bar) : line;
}

// Claude Code draws a markdown table in boxes, wrapping each cell's text
// inside its box. Turn it back into markdown rows, one line per row, with
// '|' in a cell escaped. A table cut off by the top of the screen starts at
// its first visible row.
const TABLE_LINE = /^[┌├└│]/;
const TABLE_ROW = /^│.*│$/;
const TABLE_RULE = /^[┌├└][─┬┼┴]+[┐┤┘]$/;
const MARKDOWN_ROW = /^\|.*\|$/;

function markdownTables(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    if (!TABLE_LINE.test(lines[i].trim())) {
      out.push(lines[i++]);
      continue;
    }
    const rows = [];
    let row = null;
    for (; i < lines.length && TABLE_LINE.test(lines[i].trim()); i++) {
      const line = lines[i].trim();
      if (TABLE_ROW.test(line)) {
        const cells = line.slice(1, -1).split('│').map((cell) => cell.trim());
        row ??= cells.map(() => []);
        cells.forEach((cell, k) => cell && row[k]?.push(cell));
      } else if (TABLE_RULE.test(line) && row) {
        rows.push(row);
        row = null;
      }
    }
    if (row) rows.push(row);
    rows.forEach((cells, r) => {
      out.push(`| ${cells.map((parts) => parts.join(' ').replace(/\|/g, '\\|')).join(' | ')} |`);
      if (r === 0) out.push(`| ${cells.map(() => '---').join(' | ')} |`);
    });
  }
  return out;
}

// The terminal wraps long lines. Rejoin them, keeping blank lines between
// paragraphs and putting each list item and table row on its own line.
const LIST_ITEM = /^(?:\d+[.)]|[-*•])\s/;
function unwrap(lines) {
  const out = [];
  for (const raw of lines) {
    const line = raw.trim();
    const last = out.length - 1;
    if (line === '') {
      if (last >= 0 && out[last] !== '') out.push('');
    } else if (last >= 0 && out[last] !== '' && !LIST_ITEM.test(line) && !MARKDOWN_ROW.test(line) && !MARKDOWN_ROW.test(out[last])) {
      out[last] += ` ${line}`;
    } else {
      out.push(line);
    }
  }
  return out.join('\n');
}

function lastReply(lines, { reply, end }) {
  let start = -1;
  lines.forEach((line, i) => {
    if (reply.test(line)) start = i;
  });
  // A long reply can start above the visible screen: then its end is at the top.
  const first = start < 0 ? null : lines[start].replace(/^\S+ /, '');
  const body = first === null ? [] : [first];
  for (const line of lines.slice(start + 1)) {
    if (end.test(line)) break;
    body.push(line.replace(/^ {1,2}/, ''));
  }
  const text = unwrap(markdownTables(body)).trim();
  if (!text) return null;
  return start < 0 ? `…\n${text}` : text;
}

function bottomOfScreen(lines) {
  const text = lines
    .map((line) => line.replace(/^[│╭╰]\s?/, '').replace(/\s*[│╮╯]$/, '').trimEnd())
    .filter((line) => line.trim() !== '' && !/^[─━\s]+$/.test(line))
    .slice(-BLOCKED_LINES)
    .join('\n');
  return text || null;
}

export function latestMessage(screen, app, state) {
  const lines = screen.split('\n').map((line) => withoutSidePanel(line).trimEnd());
  if (state === 'blocked' || state === 'error') return bottomOfScreen(lines);
  return lastReply(lines, app === 'codex' ? parsers.codex : parsers.claude);
}
