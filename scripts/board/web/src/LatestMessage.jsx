import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CodeBlock } from './Copy.jsx';
import { linkTarget } from './links.js';
import { markLines } from './lines.js';

const LONG_LINES = 4;
const LONG_CHARS = 280;
const PLUGINS = [remarkGfm];

// A link to a file on this Mac rather than a web page: a path, or file://.
export const isFileLink = (href) => Boolean(href) && !href.startsWith('#') && (href.startsWith('file://') || !/^[a-z][a-z0-9+.-]*:/i.test(href));

// The page that shows a file an agent linked to.
export const fileHref = (from, href) => `#/file/${from}?path=${encodeURIComponent(href)}`;

// A picture on this Mac that markdown shows, as the board serves it: one an
// agent's reply shows is one it linked; one a file shows (`doc`, the file as
// its page has it) is served as that file's picture. `version`, on a file's
// live page, changes when the file or a picture changes, to fetch it again.
const pictureSrc = (from, src, doc, version) => `/api/file?address=${encodeURIComponent(from)}${doc ? `&in=${encodeURIComponent(doc)}` : ''}&path=${encodeURIComponent(src)}${version ? `&v=${version}` : ''}`;

// The version reaches pictures through context rather than as part of the
// components, so a change refetches the pictures without rebuilding the rest
// of the message (its code blocks and tables).
const PictureVersion = createContext(0);
function BoardPicture({ from, src, doc, alt, ...props }) {
  const version = useContext(PictureVersion);
  return <img {...props} className="md-picture" src={pictureSrc(from, src, doc, version)} alt={alt} loading="lazy" />;
}

// Markdown from an agent is shown, never run: react-markdown leaves raw HTML
// out and drops unsafe link targets (linkTarget). Web links open in a new tab;
// a link to a file opens it on the board, in a new tab too, so the page the
// user reads it from stays put; it's plain text when we don't know which
// agent wrote the link. A picture on this Mac shows from the board.
function componentsFor(from, doc) {
  return {
    img: ({ node, src, alt, ...props }) => {
      if (!isFileLink(src)) return <img {...props} src={src} alt={alt} />;
      if (!from) return <span title={src}>{alt}</span>;
      return <BoardPicture {...props} from={from} src={src} doc={doc} alt={alt} />;
    },
    table: ({ node, ...props }) => <table className="msg-table" {...props} />,
    a: ({ node, href, ...props }) => {
      if (isFileLink(href)) return from ? <a {...props} href={fileHref(from, href)} title={href} target="_blank" rel="noopener" /> : <span {...props} title={href} />;
      return <a {...props} href={href} target="_blank" rel="noreferrer" />;
    },
    pre: ({ node, ...props }) => <CodeBlock {...props} />,
  };
}

// Whether the clamped message in `ref` hides any of itself at its current
// width: only then does it fade out and offer "Show more".
function useCut(ref, clamped) {
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !clamped) return undefined;
    const check = () => setCut(el.scrollHeight > el.clientHeight + 1);
    check();
    const watch = new ResizeObserver(check);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref, clamped]);
  return cut;
}

// What the agent last said, cut short until the user opens it. A whole
// message (a file's, or the overlord's in its panel) is never cut short.
// `doc`: the markdown file this is, when it's one, for the pictures it shows;
// `version`: its page's load count, so a change refetches them; `lines`:
// the lines of the file its link points at ({ from, to }), to mark (lines.js).
export function LatestMessage({ text, open: startOpen = false, whole = false, from, doc, version, lines }) {
  const [open, setOpen] = useState(startOpen);
  const components = useMemo(() => componentsFor(from, doc), [from, doc]);
  const rehypePlugins = useMemo(() => (lines ? [[markLines, lines]] : undefined), [lines]);
  const box = useRef(null);
  const long = Boolean(text) && !whole && (text.split('\n').length > LONG_LINES || text.length > LONG_CHARS);
  const cut = useCut(box, long && !open);
  if (!text) return <span className="none">No message on its screen</span>;
  return (
    <>
      <div ref={box} className={`text md${long && !open ? ' clamped' : ''}${long && !open && cut ? ' cut' : ''}`}>
        <PictureVersion value={version ?? 0}><Markdown remarkPlugins={PLUGINS} rehypePlugins={rehypePlugins} components={components} urlTransform={linkTarget}>{text}</Markdown></PictureVersion>
      </div>
      {long && (open || cut) && (
        <button type="button" className="more" onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </>
  );
}
