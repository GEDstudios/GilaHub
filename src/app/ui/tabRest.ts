import { haptic } from './haptics';
import { HOLD } from './tokens';

/**
 * A thing in the hand rested on a tab of the bar (the phone's, or the computer's top bar): after
 * a moment (HOLD.nest, as a card rested on another goes inside it) the tab lights, a note over it
 * says "Let go to pin in …", and letting go there pins it inside that tab. Moving on, or off the
 * tab, starts over. Any tab but Search: Today and Folders hold pins too. A quick drop on a
 * folder's tab is still a move; that's the drag's own (outline.ts, folderAt).
 * Call `at` on every aim (null when the hand leaves or the drag ends), `taken` on the drop.
 */
export interface TabRest {
  at: (p: { x: number; y: number } | null) => void;
  /** The tab it rested on, if it did (and the watch stops). */
  taken: () => string | null;
  stop: () => void;
}

/** The note keeps this far (px) from the screen's edges, and this far over the bar (clear of the chip in the hand). */
const NOTE_EDGE = 12;
const NOTE_LIFT = 64;

/** A tab of either bar (while the bar is arranged, a movable tab's key is on its slot). */
const TAB = '.tabbar .tab[data-key], .tabbar .tabslot[data-key], .topnav__tab[data-key]';

/** The tab under a point, if any (not Search, not a gap). */
export function tabAt(p: { x: number; y: number }): { el: HTMLElement; key: string } | null {
  for (const e of document.elementsFromPoint(p.x, p.y)) {
    const el = e.closest<HTMLElement>(TAB);
    const key = el?.dataset.key;
    if (el && key && key !== 'search' && key !== '__gap') return { el, key };
  }
  return null;
}

export function tabRest(label: (key: string) => string, ms: number = HOLD.nest): TabRest {
  let key: string | null = null;
  let el: HTMLElement | null = null;
  let rested = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let note: HTMLElement | null = null;

  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    el?.classList.remove('is-pintarget');
    note?.remove();
    note = null;
    key = null;
    el = null;
    rested = false;
  };

  const say = (on: HTMLElement, k: string) => {
    note = document.createElement('span');
    note.className = 'pinnote';
    note.setAttribute('role', 'status');
    note.textContent = `Let go to pin in ${label(k)}`;
    document.body.append(note);
    const r = on.getBoundingClientRect();
    // Over the phone's bar, clear of the thing in the hand above the finger; under the computer's
    // top bar. Kept inside the screen.
    const below = !!on.closest('.topnav');
    const half = note.offsetWidth / 2;
    const x = Math.min(Math.max(r.left + r.width / 2, half + NOTE_EDGE), window.innerWidth - half - NOTE_EDGE);
    note.style.left = `${Math.round(x)}px`;
    note.style.top = `${Math.round(below ? r.bottom + 10 : r.top - NOTE_LIFT)}px`;
    note.classList.toggle('is-below', below);
  };

  return {
    at: (p) => {
      const t = p ? tabAt(p) : null;
      if (t?.key === key && t?.el === el) return;
      clear();
      if (!t) return;
      key = t.key;
      el = t.el;
      timer = setTimeout(() => {
        if (!el || !key) return;
        rested = true;
        el.classList.add('is-pintarget');
        haptic('tick');
        say(el, key);
      }, ms);
    },
    taken: () => {
      const k = rested ? key : null;
      clear();
      return k;
    },
    stop: clear,
  };
}
