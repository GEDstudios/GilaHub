/**
 * The page scrolls when something in the hand nears the top of the screen, or the floating bar
 * at its foot: faster the nearer the edge. For the drags done by hand (a subtask out of its
 * task); a list's own drag scrolls by itself (Sortable's autoScroll, the same edges).
 * Call it every frame with the hand's y; true when the page moved, so what's under the hand is
 * read again.
 */
const EDGE = 72;

export function edgeScroll(y: number): boolean {
  const bar = document.querySelector('.tabbar')?.getBoundingClientRect();
  const floor = bar && bar.height ? bar.top : window.innerHeight;
  const over = y < EDGE ? y - EDGE : y > floor - EDGE ? y - (floor - EDGE) : 0;
  if (!over) return false;
  const depth = Math.min(1, Math.abs(over) / EDGE);
  const before = window.scrollY;
  // (At once: the page's own scrolling is smooth, and a smooth step every frame crawls.)
  window.scrollBy({ top: Math.sign(over) * (3 + 9 * depth), behavior: 'instant' });
  return window.scrollY !== before;
}
