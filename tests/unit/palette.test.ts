import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LINE_COLORS, OLD_COLORS, PALE_COLORS, QUIET_COLORS, THING_COLORS } from '../../src/core/model';
import { maxChroma, toHex, toOklch } from '../../src/core/color';

/**
 * A colour is said in three places: its id (the model), its value (tokens.css), and the value
 * again in the service worker, which is a program of its own and draws a notification's picture
 * in its folder's colour. One left out shows only on a phone, as a folder in the wrong colour.
 */
describe('the palette', () => {
  const css = readFileSync(resolve(__dirname, '../../src/styles/tokens.css'), 'utf8');
  const sw = readFileSync(resolve(__dirname, '../../src/sw/sw.js'), 'utf8');
  const token = (name: string) => css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`))?.[1];
  const drawn = Object.fromEntries([...(sw.match(/const HEX = \{([^}]*)\}/)?.[1] ?? '').matchAll(/'?([\w-]+)'?:\s*'(#[0-9a-f]{6})'/g)].map((m) => [m[1], m[2]]));

  it('is the six a person can be, a soft twin of each, gray and white', () => {
    expect(LINE_COLORS).toHaveLength(6);
    expect(PALE_COLORS).toEqual(LINE_COLORS.map((c) => `pale-${c}`));
    expect(QUIET_COLORS.slice(-2)).toEqual(['gray', 'white']);
    expect(new Set(THING_COLORS).size).toBe(14);
  });

  /**
   * How a soft twin is found, so it can be found again if one of the six changes. In OKLCH
   * (where equal steps look equal), from the bright one:
   *   hue        its own;
   *   chroma     half of its own, and no more than 0.075, so the six twins stay level (nor more
   *              than a screen can show there);
   *   lightness  0.906, a little lighter than pink, the palest of the six; for one already that
   *              light (lemon, pink), a step (0.03) lighter than itself.
   */
  it('gives each of the six a soft twin: its own hue, half as strong, and light', () => {
    for (const c of LINE_COLORS) {
      const main = toOklch(token(c)!);
      const l = Math.max(0.906, main.l + 0.03);
      const twin = toHex({ l, c: Math.min(main.c / 2, 0.075, maxChroma(l, main.h)), h: main.h });
      expect(token(`pale-${c}`), `pale-${c}`).toBe(twin);
    }
  });

  it('still draws the ones no longer offered, for what already has them', () => {
    for (const c of OLD_COLORS) {
      expect(THING_COLORS).not.toContain(c);
      if (c === 'ink') continue; // (Ink is ink: a folder of it is drawn in lemon.)
      expect(token(c), `--${c}`).toBeTruthy();
      expect(token(`${c}-soft`), `--${c}-soft`).toBeTruthy();
      expect(drawn[c], `sw.js HEX.${c}`).toBe(token(c));
    }
  });

  it('has a value and a soft tint for every colour, the same in the service worker', () => {
    for (const c of THING_COLORS) {
      expect(token(c), `--${c}`).toBeTruthy();
      expect(token(`${c}-soft`), `--${c}-soft`).toBeTruthy();
      expect(drawn[c], `sw.js HEX.${c}`).toBe(token(c));
    }
  });

  it('reads in ink on every colour (WCAG AA)', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ink = lum(token('ink')!);
    for (const c of THING_COLORS) expect((lum(token(c)!) + 0.05) / (ink + 0.05), c).toBeGreaterThanOrEqual(4.5);
  });
});
