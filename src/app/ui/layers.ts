import { useEffect, useRef } from 'react';
import { dismissTop, sheetOpened } from '../router';

/**
 * One rule for everything that opens over something else (a sheet, a chip's panel, a picker, a
 * menu, search, an edit mode): a dismissal takes away the last one opened, and only that.
 *   Back    the router's steps (router.sheetOpened): each layer takes one.
 *   Esc     here, once for the whole app: the top layer.
 *   a tap outside   the top layer puts itself away. On a scrim or veil the tap is spent there
 *                   (it must not also close what the scrim belongs to); on anything else it
 *                   still does its work, so Add is one tap away with a panel open.
 * A field that handles Esc itself (cancel an edit) calls preventDefault, and nothing more closes.
 */
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    // Mid-drag, Esc puts the drag back (ui/dragOut.ts).
    if (e.key !== 'Escape' || e.defaultPrevented || document.documentElement.classList.contains('is-dragging')) return;
    if (dismissTop()) e.preventDefault();
  });
}

/** What a tap lands on when it's only a tap outside. */
const BACKDROP = '.sheet__scrim, .addmenu__veil, .searchlayer__veil';

/** A layer's own parts, by selector. */
export const within = (selector: string) => (t: Element) => !!t.closest(selector);

/** A panel that opens in place under what opened it: itself, and every chip or button that opens one. */
const PANEL = within('.panel, .echip, [aria-expanded]');

/**
 * While `open`, this is a layer: Back and Esc close it alone, a new page closes it, and (given
 * `inside`) so does a tap anywhere outside it.
 */
export function useLayer(open: boolean, close: () => void, inside?: (t: Element) => boolean): void {
  const latest = useRef({ close, inside });
  latest.current = { close, inside };
  useEffect(() => {
    if (!open) return;
    const shut = () => latest.current.close();
    const step = sheetOpened(shut, { dismiss: shut, soft: true });
    // (The click, not the press: closing can move what's under the finger, and the tap must
    // still land on what it was aimed at.)
    const tap = (e: MouseEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      const mine = latest.current.inside;
      if (!t || !mine || !step.top() || mine(t) || t.closest('.livecursor, .toasts')) return;
      if (t.closest(BACKDROP)) e.stopPropagation();
      shut();
    };
    document.addEventListener('click', tap, true);
    return () => {
      document.removeEventListener('click', tap, true);
      step.closed();
    };
  }, [open]);
}

/** A panel opened in place by a chip or a button (see PANEL). */
export const usePanel = (open: boolean, close: () => void): void => useLayer(open, close, PANEL);
