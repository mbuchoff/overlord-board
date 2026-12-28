import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { aroundLines, lineOf, markLines } from './web/src/lines.js';

test('a link to a line of a file names that line, or lines, as agents and GitHub write them', () => {
  assert.deepEqual(lineOf('/Users/example/repos/garden-24-seed-catalog/drafts/plot-map-2030-05-15.txt:194'), { from: 194, to: 194 });
  assert.deepEqual(lineOf('drafts/notes.txt:12:5'), { from: 12, to: 12 });
  assert.deepEqual(lineOf('drafts/notes.txt:12-20'), { from: 12, to: 20 });
  assert.deepEqual(lineOf('file:///Users/me/notes.txt%3A7'), { from: 7, to: 7 });
  assert.deepEqual(lineOf('drafts/notes.txt#L12'), { from: 12, to: 12 });
  assert.deepEqual(lineOf('drafts/notes.txt#L12-L20'), { from: 12, to: 20 });
});

test("a link to a whole file, or to a heading in it, names no line", () => {
  assert.equal(lineOf('/Users/me/notes.txt'), null);
  assert.equal(lineOf('/Users/me/plan.md#rollback'), null);
  assert.equal(lineOf('/Users/me/notes.txt:0'), null);
});

test("a text file's page marks the lines its link points at, leaving the text as it is", () => {
  const text = 'one\ntwo\nthree\nfour\n';
  assert.deepEqual(aroundLines(text, { from: 2, to: 2 }), { before: 'one\n', at: 'two', after: '\nthree\nfour\n' });
  assert.deepEqual(aroundLines(text, { from: 2, to: 3 }), { before: 'one\n', at: 'two\nthree', after: '\nfour\n' });
  assert.deepEqual(aroundLines(text, { from: 1, to: 1 }), { before: '', at: 'one', after: '\ntwo\nthree\nfour\n' });
  const { before, at, after } = aroundLines(text, { from: 3, to: 99 });
  assert.equal(before + at + after, text);
});

test("a link to a line past the end of the file, or to no line, marks nothing", () => {
  assert.equal(aroundLines('one\ntwo', { from: 3, to: 3 }), null);
  assert.equal(aroundLines('one\ntwo', null), null);
});

// A markdown file as its page shows it, with `lines` of it marked.
const shown = (text, lines) => renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm], rehypePlugins: [[markLines, lines]] }, text));
const marked = (html) => [...html.matchAll(/<(\w+) data-line-mark="true"[^>]*>(.*?)<\/\1>/gs)].map((m) => `${m[1]}: ${m[2].replace(/<[^>]+>/g, '')}`);

const PLAN = [
  '# Planting plan', //        1
  '', //                      2
  'Before anything else,', // 3
  'check the soil.', //   4
  '', //                      5
  '- water the trays', //            6
  '- plant', //             7
  '', //                      8
  '| step | who |', //        9
  '| --- | --- |', //         10
  '| B4 | Basil |', //       11
  '', //                      12
  '```', //                   13
  'sort seeds.txt', //       14
  '```', //                   15
].join('\n');

test("a markdown file's page marks the block a linked line is in: a paragraph, a list item, a table row, a code block", () => {
  assert.deepEqual(marked(shown(PLAN, { from: 4, to: 4 })), ['p: Before anything else,\ncheck the soil.']);
  assert.deepEqual(marked(shown(PLAN, { from: 7, to: 7 })), ['li: plant']);
  assert.deepEqual(marked(shown(PLAN, { from: 11, to: 11 })), ['tr: B4Basil']);
  assert.deepEqual(marked(shown(PLAN, { from: 14, to: 14 })), ['pre: sort seeds.txt\n']);
});

test("a markdown file's page marks every block a range of lines covers", () => {
  assert.deepEqual(marked(shown(PLAN, { from: 1, to: 6 })), ['h1: Planting plan', 'p: Before anything else,\ncheck the soil.', 'li: water the trays']);
});

test("a markdown file's page marks nothing for a blank line, a line past its end, or a link to no line", () => {
  assert.deepEqual(marked(shown(PLAN, { from: 5, to: 5 })), []);
  assert.deepEqual(marked(shown(PLAN, { from: 99, to: 99 })), []);
  assert.deepEqual(marked(shown(PLAN, null)), []);
});
