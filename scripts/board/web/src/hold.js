// What counts as the user still doing something: a key, a press, or the
// pointer moving (on its way to a button, say).
export const PAUSE_EVENTS = ['keydown', 'pointerdown', 'pointermove'];

// A move the browser reports while the pointer stays put, when the page moves
// under it, isn't the user moving it.
const stillGoing = (event) => event.type !== 'pointermove' || event.movementX !== 0 || event.movementY !== 0;

// As an object: Node's EventTarget, which the tests use, ignores a bare `true`
// when removing a listener.
const CAPTURE = { capture: true };

// Calls `onPause` once the user has done none of PAUSE_EVENTS for `ms`,
// counting from now: each one starts the wait again. It listens on `target`
// (the window) in the capture phase, so it hears every event before the page
// does. Focus mode holds an urgent entry that took over until then, since
// what the user was still doing was meant for the entry it replaced
// (Focus.jsx). Returns a function that stops waiting.
export function waitForPause(target, ms, onPause) {
  let timer = null;
  const stop = () => {
    clearTimeout(timer);
    for (const type of PAUSE_EVENTS) target.removeEventListener(type, onEvent, CAPTURE);
  };
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stop();
      onPause();
    }, ms);
  };
  function onEvent(event) {
    if (stillGoing(event)) wait();
  }
  for (const type of PAUSE_EVENTS) target.addEventListener(type, onEvent, CAPTURE);
  wait();
  return stop;
}
