// How lists move when the board updates: an item that stays glides from
// where it was to where it is now, a new one fades in, and one that goes
// vanishes at once, so "Got it" and a sent reply still hide their card
// straight away. Used with useAutoAnimate.
import { useAutoAnimate } from '@formkit/auto-animate/react';

const DURATION = 220;

export function slide(el, action, before, after) {
  if (action === 'remove') return new KeyframeEffect(el, [{ opacity: 0 }, { opacity: 0 }], { duration: 1 });
  if (action === 'add') return new KeyframeEffect(el, [{ opacity: 0 }, { opacity: 1 }], { duration: DURATION, easing: 'ease-out' });
  const dx = before.left - after.left;
  const dy = before.top - after.top;
  return new KeyframeEffect(el, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration: DURATION, easing: 'ease-in-out' });
}

export const useSlide = () => useAutoAnimate(slide);
