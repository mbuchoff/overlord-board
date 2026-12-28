import { setting } from './setting.js';

// Whether terminal screens, code blocks and text files wrap their long lines
// instead of scrolling sideways: one setting for the whole board.
const wrapping = setting('overlord-board.wrap', 'off');

export const setWrap = (on) => wrapping.set(on ? 'on' : 'off');
export const useWrap = () => wrapping.use() === 'on';

// A <pre>'s classes for the setting: wrapped lines break anywhere, so a long
// path or a row of box-drawing characters doesn't stick out.
export const wrapClass = (on) => (on ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre');
