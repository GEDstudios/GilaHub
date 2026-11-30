/**
 * Colour, as the eye tells colours apart: OKLCH (Björn Ottosson's OKLab, read as lightness,
 * chroma and hue). Equal steps in it look like equal steps, which plain RGB or HSL don't give,
 * so it's where the palette's quiet colours were worked out (tests/unit/palette.test.ts) and
 * where a colour of our own making is kept light enough to read on (`readable`).
 * Pure: hex in, hex out.
 */

export interface Oklch {
  /** Lightness, 0 (black) to 1 (white). */
  l: number;
  /** Chroma: how far from gray. 0 is gray; a screen shows up to about 0.3. */
  c: number;
  /** Hue, in degrees round the wheel. */
  h: number;
}

/** "#rrggbb" (or "#rgb"), whatever its case. */
export const isHex = (s: unknown): s is `#${string}` => typeof s === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(s);

function channels(hex: string): [number, number, number] {
  const h = hex.length === 4 ? [...hex.slice(1)].map((x) => x + x).join('') : hex.slice(1);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

export function toOklch(hex: string): Oklch {
  const [r, g, b] = channels(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return { l: L, c: Math.hypot(A, B), h: h < 0 ? h + 360 : h };
}

/** Linear sRGB for a colour; outside 0…1 when a screen can't show it. */
function linear({ l: L, c, h }: Oklch): [number, number, number] {
  const A = c * Math.cos((h * Math.PI) / 180);
  const B = c * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** Can a screen (sRGB) show it? */
export const showable = (c: Oklch): boolean => linear(c).every((v) => v >= -1e-6 && v <= 1 + 1e-6);

/** The most chroma a screen can show at this lightness and hue. */
export function maxChroma(l: number, h: number): number {
  let lo = 0;
  let hi = 0.4;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (showable({ l, c: mid, h })) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** As "#rrggbb". A colour a screen can't show loses chroma until it can (its lightness and hue stay). */
export function toHex(c: Oklch): `#${string}` {
  const fit = showable(c) ? c : { ...c, c: Math.min(c.c, maxChroma(c.l, c.h)) };
  return `#${linear(fit)
    .map((v) =>
      Math.round(toGamma(Math.min(1, Math.max(0, v))) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** How bright it is to the eye (WCAG's relative luminance), 0 to 1. */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast between two colours: 1 (the same) to 21 (black on white). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The app's ink: what every word on a colour is written in. */
export const INK = '#0a0a04';

/**
 * A colour of our own making, made fit to write on: the same hue, lightened until ink reads on
 * it as well as on the darkest of the six (mint; 7:1, WCAG AAA), so a row's thinner second line
 * reads too. Light colours come back as they are; a navy comes back a soft blue.
 */
export function readable(hex: string, min = 7): `#${string}` {
  const full = toHex(toOklch(hex));
  if (contrast(full, INK) >= min) return full;
  const from = toOklch(full);
  let lo = from.l;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (contrast(toHex({ ...from, l: mid }), INK) >= min) hi = mid;
    else lo = mid;
  }
  return toHex({ ...from, l: hi });
}

/** Hues to add to a wheel that already has some: each goes to the middle of the widest gap left. */
export function fillHues(have: number[], n: number): number[] {
  const all = [...have];
  const added: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = [...all].sort((a, b) => a - b);
    let wide = { gap: -1, mid: 0 };
    s.forEach((a, k) => {
      const b = k + 1 < s.length ? s[k + 1] : s[0] + 360;
      if (b - a > wide.gap) wide = { gap: b - a, mid: ((a + b) / 2) % 360 };
    });
    all.push(wide.mid);
    added.push(wide.mid);
  }
  return added;
}
