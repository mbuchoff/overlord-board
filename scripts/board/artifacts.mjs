// The files an agent links to in its messages, and which of them the board
// may show the user. It serves a file only when an agent in the fleet linked
// it, the file is inside that agent's folder, and its name doesn't look like
// it holds secrets: a fleet's folder often keeps credentials next to its
// drafts, and the page shows whatever it serves.
import { readFile, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// A link's target is in angle brackets when it has spaces: [x](</a b.md>).
const LINK = /\[([^\]\n]*)\]\(\s*(?:<([^<>\n]+)>|<?([^)\s>]+)>?)(?:\s+"[^"]*")?\s*\)/g;
const PICTURE = /!\[[^\]\n]*\]\(\s*(?:<([^<>\n]+)>|<?([^)\s>]+)>?)(?:\s+"[^"]*")?\s*\)/g;
const pictureSrc = (m) => m[1] ?? m[2];
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const MAX_BYTES = 10 * 1024 * 1024;
const SECRET_NAME = /cred|secret|token|passw|^\.env|\.env$|\.pem$|\.key$|\.p12$|\.pfx$|id_rsa|id_ed25519|\.netrc$|\.npmrc$|\.pgpass$/i;
const SECRET_FOLDER = /\/(\.ssh|\.aws|\.gnupg|\.secrets|secrets)\//i;
const KINDS = {
  markdown: new Set(['.md', '.markdown']),
  text: new Set(['.txt', '.log', '.json', '.csv', '.tsv', '.yml', '.yaml', '.xml', '.sql', '.sh', '.js', '.mjs', '.ts', '.tsx', '.jsx',
    '.py', '.cs', '.java', '.go', '.rb', '.diff', '.patch', '.toml', '.ini', '.cfg', '.conf']),
  image: new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']),
};

// A message's markdown links: [{ label, href }].
export function linksIn(text) {
  if (typeof text !== 'string') return [];
  return [...text.matchAll(LINK)].map((m) => ({ label: m[1], href: m[2] ?? m[3] }));
}

// Links an agent gave ({ label, href, at }), given newest first, once each,
// with when it last gave it, newest first (in the order given when that's
// the same).
export function newestLinks(links) {
  const byHref = new Map();
  for (const link of links) {
    const had = byHref.get(link.href);
    if (!had || (link.at ?? 0) > (had.at ?? 0)) byHref.set(link.href, link);
  }
  return [...byHref.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

// What the board knows of the links an agent gave in its conversation,
// { links, conversation, … }, after reading the end of it again: `links`, from
// that end, and `conversation`, the file it's kept in (null when there's none
// or it can't be told). The end the board reads soon leaves a link behind, so
// the ones seen before stay, until the agent is in another conversation
// (/clear, or it started again). Anything else kept with them stays too.
export function rememberLinks(known, links, conversation = null) {
  if (conversation && known?.conversation && conversation !== known.conversation) return { links: newestLinks(links), conversation };
  return { ...known, links: newestLinks([...links, ...(known?.links ?? [])]), conversation: conversation ?? known?.conversation ?? null };
}

// The file on this Mac a link points to, reading a relative link from the
// agent's folder, or null for a web link, an anchor or another scheme.
export function localPath(href, folder) {
  if (!href || href.startsWith('#')) return null;
  if (href.startsWith('file://')) {
    try {
      return fileURLToPath(href.split('#')[0]);
    } catch {
      return null;
    }
  }
  if (SCHEME.test(href)) return null;
  let file = href.split('#')[0];
  try {
    file = decodeURIComponent(file);
  } catch {
    // a literal % in the name
  }
  if (file.startsWith('~/')) return path.join(os.homedir(), file.slice(2));
  if (path.isAbsolute(file)) return path.normalize(file);
  return folder ? path.resolve(folder, file) : null;
}

// How the page shows a file: markdown and text in the page, pictures as
// pictures, and anything else (web pages and SVGs included, which could run
// code in the board's page) only as a download.
export function fileKind(file) {
  const ext = path.extname(file).toLowerCase();
  for (const [kind, exts] of Object.entries(KINDS)) if (exts.has(ext)) return kind;
  return 'download';
}

export const secretLooking = (file) => SECRET_NAME.test(path.basename(file)) || SECRET_FOLDER.test(file);

// Agents point at a line of a file as a.txt:12, a.txt:12:5 or a.txt:12-20:
// that's the file a.txt, unless a file has the whole name. (The page finds
// the line, `lineOf` in web/src/links.js.)
const AT_LINE = /:\d+(?:[:-]\d+)?$/;
const realFile = (file) => realpath(file).catch((error) => (AT_LINE.test(file) ? realpath(file.replace(AT_LINE, '')) : Promise.reject(error)));

// The file the board may serve at this path, inside the agent's folder, or
// an error that says why not.
export async function servable(file, folder) {
  if (secretLooking(file)) throw new Error("Its name looks like it holds secrets, so the board doesn't show it.");
  let real;
  let root;
  try {
    [real, root] = await Promise.all([realFile(file), realpath(folder)]);
  } catch {
    throw new Error("It isn't there any more.");
  }
  if (!real.startsWith(root + path.sep)) throw new Error("It's outside the fleet's folder, so the board doesn't show it.");
  if (secretLooking(real)) throw new Error("Its name looks like it holds secrets, so the board doesn't show it.");
  const info = await stat(real);
  if (!info.isFile()) throw new Error("It isn't a file.");
  if (info.size > MAX_BYTES) throw new Error("It's over 10 MB: open it on the Mac.");
  return { path: real, size: info.size, mtime: info.mtimeMs, kind: fileKind(real) };
}

// A picture a markdown file shows (![…](src)), for that file's page: `src` as
// the file has it, read from the file's own folder. It's served only when the
// file really shows it and it would be served if linked itself: a picture
// (not SVG), inside the agent's `folder`, without a secret-looking name.
// `doc` is the markdown file, already found to be one the board may show.
export async function pictureIn(doc, src, folder) {
  const here = path.dirname(doc);
  const picture = localPath(src, here);
  if (!picture || fileKind(picture) !== 'image') throw new Error('The board shows only its pictures.');
  const shown = [...(await readFile(doc, 'utf8')).matchAll(PICTURE)].map((m) => localPath(pictureSrc(m), here));
  if (!shown.includes(picture)) throw new Error("That file doesn't show that picture.");
  return servable(picture, folder);
}

// The pictures on this Mac a markdown file `doc` shows that the board could
// serve for it, for its page to follow: pictures (not SVG) inside `folder`
// without secret-looking names, whether or not they're there yet. None if
// the file can't be read.
export async function picturesIn(doc, folder) {
  const here = path.dirname(doc);
  const text = await readFile(doc, 'utf8').catch(() => '');
  const root = await realpath(folder).catch(() => folder);
  const shown = [...text.matchAll(PICTURE)].map((m) => localPath(pictureSrc(m), here));
  return [...new Set(shown)].filter((p) => p && fileKind(p) === 'image' && p.startsWith(root + path.sep) && !secretLooking(p));
}
