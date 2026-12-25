/**
 * What kind of screen this is – decided once, in one place.
 *
 *   sheet   portrait phone: the controls are a bottom sheet
 *   side    landscape phone: the controls are a sheet on the right
 *   float   tablet and desktop: a panel floating over the canvas
 *
 * The two queries are repeated in style.css; change them together.
 */
export const SHEET_QUERY = '(max-width: 720px) and (orientation: portrait)';
export const SIDE_QUERY = '(orientation: landscape) and (max-height: 500px)';

const sheet = window.matchMedia(SHEET_QUERY);
const side = window.matchMedia(SIDE_QUERY);
const coarse = window.matchMedia('(pointer: coarse)');
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

/** @returns {'sheet' | 'side' | 'float'} */
export const layoutMode = () => (sheet.matches ? 'sheet' : side.matches ? 'side' : 'float');

/** Phone-sized in either orientation – for particle budgets and for texts that start folded. */
export const isCompact = () => layoutMode() !== 'float';

/** The main pointer is a finger. */
export const isTouch = () => coarse.matches;

/** Called with the new layout mode after a rotation or a resize across a breakpoint. Returns unsubscribe. */
export function onLayoutChange(cb) {
  let last = layoutMode();
  const run = () => {
    const next = layoutMode();
    if (next === last) return; // both queries fire when a phone is turned
    last = next;
    cb(next);
  };
  sheet.addEventListener('change', run);
  side.addEventListener('change', run);
  return () => {
    sheet.removeEventListener('change', run);
    side.removeEventListener('change', run);
  };
}

/** A tick in the hand. Android only – Safari has no vibration, there it does nothing. */
export function haptic(ms = 8) {
  if (!coarse.matches || calm.matches) return;
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* blocked by a permissions policy */
  }
}
