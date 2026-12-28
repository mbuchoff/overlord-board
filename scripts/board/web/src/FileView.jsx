import { useEffect, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CopyButton, WrapCheckbox, copyRich } from './Copy.jsx';
import { useWrap, wrapClass } from './wrap.js';
import { LatestMessage, fileHref } from './LatestMessage.jsx';
import { agoText } from './format.js';
import { plainPath } from './links.js';
import { aroundLines, lineOf } from './lines.js';
import { followEvents } from './follow.js';

export function sizeText(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const folderOf = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : '');

// The files a fleet's agents linked in their replies, newest first, and the
// claude.ai pages they linked. Each file opens on the board, in a new tab.
// On a fleet's page, and under its entry in focus mode.
export const linkedCount = (fleet) => (fleet.files?.length ?? 0) + (fleet.pages?.length ?? 0);
export function FileList({ fleet, now, id }) {
  const files = fleet.files ?? [];
  const pages = fleet.pages ?? [];
  if (!files.length && !pages.length) return null;
  return (
    <section className="card scroll-mt-[calc(var(--topbar-h,56px)+12px)]" id={id}>
      <h2>Files</h2>
      <ul className="file-list">
        {files.map((f) => (
          <li key={f.path}>
            <a href={fileHref(f.from, f.path)} target="_blank" rel="noopener">{f.name}</a>
            <span className="sub">
              {folderOf(f.rel) && `${folderOf(f.rel)} · `}{sizeText(f.size)} · linked {agoText(f.at, now)} by <code>{f.from}</code>
            </span>
          </li>
        ))}
        {pages.map((p) => (
          <li key={p.href}>
            <a href={p.href} target="_blank" rel="noreferrer">{p.label || p.href}</a>
            <span className="sub">claude.ai page · linked {agoText(p.at, now)} by <code>{p.from}</code></span>
          </li>
        ))}
      </ul>
      <p className="sub">Files an agent linked in a reply, inside its folder. Ones whose names look like they hold secrets aren't shown.</p>
    </section>
  );
}

// One file an agent linked: markdown as it reads, text as it is, a picture
// as a picture; anything else only downloads.
// A file link's address: #/file/<agent>?path=<link>, or null.
export function fileRouteOf(hash) {
  const m = hash.match(/^#\/file\/([^?]+)\?path=(.*)$/);
  return m ? { address: decodeURIComponent(m[1]), path: decodeURIComponent(m[2]) } : null;
}

// A file an agent linked, in a tab of its own: what it is, its contents, and
// what can be done with it (copy, wrap, download), nothing of the board else.
export function FilePage({ address, path }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);
  return <FileView address={address} path={path} now={now} />;
}

function FileView({ address, path, now }) {
  const query = `address=${encodeURIComponent(address)}&path=${encodeURIComponent(path)}`;
  const [info, setInfo] = useState(null);
  const [text, setText] = useState(null);
  const [error, setError] = useState(null);
  const wrap = useWrap();
  const rendered = useRef(null);
  const name = info?.name ?? path.split('/').pop();
  // A link to lines (a.txt:194, plan.md#L12-L20): the page marks them (in
  // markdown, the blocks they're in) and, the first time they show, scrolls
  // to them; a save reloads the file without scrolling there again.
  const lines = useMemo(() => lineOf(path), [path]);
  const marked = useMemo(() => (info?.kind === 'text' ? aroundLines(text, lines) : null), [info?.kind, text, lines]);
  const page = useRef(null);
  const scrolledFor = useRef(null);
  useEffect(() => {
    const at = lines && text != null && page.current?.querySelector('[data-line-mark]');
    if (!at || scrolledFor.current === query) return;
    scrolledFor.current = query;
    at.scrollIntoView({ block: 'center' });
  }, [lines, text, query]);
  useEffect(() => {
    document.title = name;
  }, [name]);

  // Live: the page loads the file, then again each time the server says it
  // changed (GET /api/file-events), keeping what it shows until the new
  // version is in, so the reader's place doesn't jump. Each load is numbered
  // and only the newest one shows. `version` goes up with each load, so
  // pictures (the file, or those a markdown file shows) are fetched again.
  const [watching, setWatching] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    let latest = 0;
    setInfo(null);
    setText(null);
    setError(null);
    const load = async () => {
      const mine = ++latest;
      const current = () => live && mine === latest;
      try {
        const response = await fetch(`/api/file-info?${query}`, { cache: 'no-store' });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || `The board said ${response.status}.`);
        let content = null;
        if (body.kind === 'markdown' || body.kind === 'text') {
          content = await fetch(`/api/file?${query}`, { cache: 'no-store' }).then((r) => r.text());
        }
        if (!current()) return;
        setInfo(body);
        setText(content);
        setError(null);
        setVersion((v) => v + 1);
      } catch (e) {
        if (!current()) return;
        setInfo(null);
        setText(null);
        setError(e.message);
      }
    };
    load();
    // Each connection loads again, for changes made before it was watching.
    // followEvents keeps the connection going: it retries one the board
    // refused, and replaces one that has gone quiet for a minute, which a
    // browser can leave dead without telling the page (follow.js).
    const stop = followEvents(`/api/file-events?${query}`, {
      onOpen: load,
      on: { change: load },
      onLive: setWatching,
    });
    return () => {
      live = false;
      stop();
      setWatching(false);
    };
  }, [query]);

  return (
    <main ref={page} className="file-page mx-auto grid max-w-[1100px] gap-4 px-5 py-6">
      <header className="grid gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight break-all">{name}</h1>
        <p className="font-mono text-xs break-all text-muted-foreground">{plainPath(path)}</p>
        {info && (
          <p className="text-sm text-muted-foreground">
            {sizeText(info.size)} · changed {agoText(info.mtime, now)} · linked by <code>{info.from}</code>
            {' · '}
            <span title={watching ? 'This page shows each change to the file as it is saved.' : 'Not following changes; reconnecting…'}>
              {watching ? '● live' : '○ reconnecting…'}
            </span>
          </p>
        )}
        {info && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {info.kind === 'text' && text != null && <WrapCheckbox />}
            {text != null && <CopyButton text={text} label={info.kind === 'markdown' ? 'Copy markdown' : 'Copy'} />}
            {info.kind === 'markdown' && text != null && (
              <CopyButton copy={() => copyRich(rendered.current, text)} label="Copy formatted" />
            )}
            <Button asChild size="xs" variant="outline"><a href={`/api/file?${query}&download`}><Download />Download</a></Button>
          </div>
        )}
      </header>
      {error && <Card className="px-6 py-5 text-sm text-destructive">{error}</Card>}
      {info?.kind === 'markdown' && text != null && (
        <Card className="file-body min-w-0 px-6 py-5" ref={rendered}><LatestMessage text={text} from={address} doc={path} version={version} lines={lines} whole /></Card>
      )}
      {info?.kind === 'text' && text != null && (
        <Card className="file-body min-w-0 px-6 py-5">
          <pre className={`file-text text-sm ${wrapClass(wrap)}`}>
            {marked ? <>{marked.before}<mark className="file-line" data-line-mark>{marked.at}</mark>{marked.after}</> : text}
          </pre>
        </Card>
      )}
      {info?.kind === 'image' && <Card className="file-body items-center px-6 py-5"><img className="file-image max-w-full" src={`/api/file?${query}&v=${version}`} alt={info.name} /></Card>}
      {info?.kind === 'download' && <Card className="px-6 py-5 text-sm">The board doesn't show this kind of file. Download it to open it.</Card>}
    </main>
  );
}
