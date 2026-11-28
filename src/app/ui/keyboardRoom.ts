/**
 * Where the on-screen keyboard is, for the styles. An iPhone doesn't make the page shorter for
 * its keyboard: it lays it over the bottom (and may slide the page up under it), so anything
 * pinned to the bottom of the screen ends up behind the keys. On the root:
 *   --kb       how much of the page's bottom the keyboard covers (0 where the page shrinks instead)
 *   --vv-top   how far the page has been slid up
 *   .kb-up     a keyboard is up, either way (things make room: sheets drop their spare padding)
 */
export function watchKeyboard(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  // The page at its tallest for this width: shorter than that by a keyboard's worth is a keyboard.
  let tall = 0;
  let wide = 0;
  const set = () => {
    // Zoomed in with two fingers: the visible part is small for another reason. Leave it be.
    if (vv.scale > 1.01) return;
    const page = root.clientHeight;
    if (root.clientWidth !== wide) [wide, tall] = [root.clientWidth, 0];
    tall = Math.max(tall, page);
    const under = Math.max(0, Math.round(page - vv.height - vv.offsetTop));
    // (A few dozen pixels are the browser's own bars coming and going.)
    const covered = under > 80;
    root.style.setProperty('--kb', covered ? `${under}px` : '0px');
    root.style.setProperty('--vv-top', covered ? `${Math.round(vv.offsetTop)}px` : '0px');
    root.classList.toggle('kb-up', covered || tall - page > 120);
  };
  vv.addEventListener('resize', set);
  vv.addEventListener('scroll', set);
  window.addEventListener('resize', set);
  set();
}
