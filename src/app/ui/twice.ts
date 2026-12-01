import { TWICE_MS } from './tokens';

/** How far (px) the second tap may land from the first and still be the same spot. */
const NEAR = 32;

let waiting: { at: number; x: number; y: number; again: () => void } | null = null;
let listening = false;

/**
 * Call on a tap that a second tap, straight after and in the same spot, should take further (a
 * row: the first writes its name, the second goes in). The second is judged by when and where it
 * lands, not by what's under it: by then the first has put a field there, and a phone's keyboard
 * coming up can have slid the page. It never reaches what it landed on; `again` runs instead.
 * (A second tap on a button is that button's: the tick beside the name still ticks.)
 */
export function tapTwice(first: { clientX: number; clientY: number }, again: () => void): void {
  waiting = { at: performance.now(), x: first.clientX, y: first.clientY, again };
  if (listening) return;
  listening = true;
  // (Capturing: it hears a tap before the page does. The tap that set this up is already past.)
  document.addEventListener(
    'click',
    (e) => {
      const w = waiting;
      waiting = null;
      if (!w || performance.now() - w.at > TWICE_MS || Math.hypot(e.clientX - w.x, e.clientY - w.y) > NEAR) return;
      if (e.target instanceof Element && e.target.closest('button, a, [role="checkbox"], [role="switch"]')) return;
      e.stopPropagation();
      e.preventDefault();
      w.again();
    },
    true,
  );
}
