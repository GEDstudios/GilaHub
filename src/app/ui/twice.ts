import { CLICK_SWALLOW_MS, HOLD, SLOP, TWICE_MS } from './tokens';

/** How far (px) the second tap may land from the first and still be the same spot. */
const NEAR = 32;

type Waiting = { at: number; x: number; y: number; again: () => void; pressed?: () => void };
let waiting: Waiting | null = null;
/** The second press, down and not yet let go. */
let press: { id: number; at: number; x: number; y: number; again: () => void } | null = null;
/** The click a second tap makes is swallowed until then: it went in already. */
let swallowUntil = 0;
let listening = false;

/**
 * Call on a tap that a second tap, straight after and in the same spot, should take further (a
 * row: the first writes its name, the second goes in). The second is judged by when and where it
 * lands, not by what's under it: by then the first may have put a field there, and a phone's
 * keyboard coming up can have slid the page. It's heard as the finger goes down, not by its click:
 * while the page reflows under a rising keyboard that click can come late, land elsewhere or not
 * come at all. It goes in as the finger lifts (a hold or a slide is something else), and the click
 * after never reaches what it landed on. (A second tap on a button is that button's: the tick
 * beside the name still ticks.) `pressed` runs as the second press starts, before it's a tap.
 */
export function tapTwice(first: { clientX: number; clientY: number; timeStamp: number }, again: () => void, pressed?: () => void): void {
  waiting = { at: first.timeStamp, x: first.clientX, y: first.clientY, again, pressed };
  if (listening) return;
  listening = true;
  // (Capturing: it hears a press before the page does. The tap that set this up is already past.)
  document.addEventListener(
    'pointerdown',
    (e) => {
      const w = waiting;
      waiting = null;
      press = null;
      if (!w || !e.isPrimary || e.timeStamp - w.at > TWICE_MS || Math.hypot(e.clientX - w.x, e.clientY - w.y) > NEAR) return;
      if (e.target instanceof Element && e.target.closest('button, a, [role="checkbox"], [role="switch"]')) return;
      w.pressed?.();
      press = { id: e.pointerId, at: e.timeStamp, x: e.clientX, y: e.clientY, again: w.again };
    },
    true,
  );
  document.addEventListener(
    'pointerup',
    (e) => {
      const p = press;
      press = null;
      if (!p || e.pointerId !== p.id || e.timeStamp - p.at > HOLD.press || Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP.swipe) return;
      swallowUntil = e.timeStamp + CLICK_SWALLOW_MS;
      p.again();
    },
    true,
  );
  document.addEventListener('pointercancel', () => (press = null), true);
  document.addEventListener(
    'click',
    (e) => {
      if (e.timeStamp > swallowUntil) return;
      swallowUntil = 0;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );
}
