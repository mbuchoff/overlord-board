import { plainPath } from './links.js';

// A link to lines of a file, as agents and GitHub write them: a.txt:12 (or
// a.txt:12:5, line and column), a.txt:12-20, a.txt#L12 or a.txt#L12-L20. The
// board serves the file (`servable` in artifacts.mjs), and its page marks
// those lines and scrolls to them.

// The lines a link to a file points at, { from, to }, or null for the whole file.
export function lineOf(link) {
  const [file, fragment = ''] = plainPath(link).split('#');
  const m = fragment ? fragment.match(/^L(\d+)(?:-L?(\d+))?$/) : file.match(/:(\d+)(?:([:-])(\d+))?$/);
  if (!m) return null;
  const from = Number(m[1]);
  const to = fragment ? Number(m[2] ?? from) : m[2] === '-' ? Number(m[3]) : from;
  return from > 0 ? { from, to: Math.max(from, to) } : null;
}

// A text file's `text` split around those `lines` ({ from, to }), for its
// page to mark them: { before, at, after }, which make up the text again, or
// null when the file doesn't reach the first of them.
export function aroundLines(text, lines) {
  if (!lines || text == null) return null;
  const all = text.split('\n');
  if (lines.from > all.length) return null;
  const to = Math.min(lines.to, all.length);
  return {
    before: all.slice(0, lines.from - 1).map((line) => `${line}\n`).join(''),
    at: all.slice(lines.from - 1, to).join('\n'),
    after: all.slice(to).map((line) => `\n${line}`).join(''),
  };
}

const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'pre', 'table', 'tr', 'hr', 'ul', 'ol']);

// A markdown file's page has no lines to mark, so this rehype plugin marks
// (data-line-mark) the blocks those `lines` of the file are in: the innermost
// ones, a list item rather than its list, a table's row rather than the
// table, a code block as a whole. A blank line between blocks marks nothing.
export const markLines = (lines) => (tree) => {
  if (lines) markIn(tree, lines);
};

// Whether a block under `node` holds any of `lines`, marking the innermost.
function markIn(node, lines) {
  let found = false;
  for (const child of node.children ?? []) {
    if (child.type !== 'element') continue;
    const inner = markIn(child, lines);
    const here = BLOCKS.has(child.tagName) && child.position
      && child.position.start.line <= lines.to && child.position.end.line >= lines.from;
    if (here && !inner) child.properties = { ...child.properties, dataLineMark: true };
    found = found || here || inner;
  }
  return found;
}
