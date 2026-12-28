import { defaultUrlTransform } from 'react-markdown';

// Where a link in an agent's message may point. react-markdown drops any
// target it doesn't know is safe, file:// included; a file link only opens the
// file on the board's own page, so it's kept.
export const linkTarget = (url) => (url.startsWith('file://') ? url : defaultUrlTransform(url));

// A link to a file as the path it names: without file:// and with %20 and
// the like spelled out.
export function plainPath(link) {
  const path = link.replace(/^file:\/\//, '');
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
