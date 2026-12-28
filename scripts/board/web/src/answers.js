// The user's answer to a question in parts (prompt.parts), while it's put
// together on the page: for each part, the choices picked (by index), whether
// its "Type something else" is open, and what's typed there.
const blank = (parts) => parts.map(() => ({ picked: [], own: false, text: '' }));

// A form from its draft, or a blank one.
export function formFrom(draft, parts) {
  try {
    const form = JSON.parse(draft);
    if (Array.isArray(form) && form.length === parts.length) return form;
  } catch {
    // no draft
  }
  return blank(parts);
}

// A form as its draft: '' when there's nothing in it worth keeping.
export const draftOf = (form) => (form.some((part) => part.picked.length || part.text.trim()) ? JSON.stringify(form) : '');

const changed = (form, i, change) => form.map((part, at) => (at === i ? { ...part, ...change } : part));

// Pick choice n of part i, or unpick it. A part that takes one answer gives up
// any other, and closes the user's own words (kept, in case they come back).
export function pick(form, parts, i, n) {
  const { picked } = form[i];
  if (parts[i].multi) return changed(form, i, { picked: picked.includes(n) ? picked.filter((m) => m !== n) : [...picked, n] });
  return changed(form, i, { picked: picked.includes(n) ? [] : [n], own: false });
}

// Open or close part i's box for the user's own words.
export function toggleOwn(form, parts, i) {
  const own = !form[i].own;
  return changed(form, i, own && !parts[i].multi ? { own, picked: [] } : { own });
}

export const typed = (form, i, text) => changed(form, i, { text });

const ownWords = (part) => (part.own ? part.text.trim() : '');

// How many parts have an answer.
export const answeredParts = (form) => form.filter((part) => part.picked.length || ownWords(part)).length;

// What the page sends: each part's picked choices and the user's own words.
export const answersOf = (form) => form.map((part) => ({ picked: part.picked, text: ownWords(part) }));
