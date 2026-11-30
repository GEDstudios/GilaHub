import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LINE_COLORS, OLD_COLORS, QUIET_COLORS, THING_COLORS } from '../../src/core/model';
import { fillHues, maxChroma, toHex, toOklch } from '../../src/core/color';

/**
 * A colour is said in three places: its id (the model), its value (tokens.css), and the value
 * again in the service worker, which is a program of its own and draws a notification's picture
 * in its folder's colour. One left out shows only on a phone, as a folder in the wrong colour.
 */
describe('the palette', () => {
  const css = readFileSync(resolve(__dirname, '../../src/styles/tokens.css'), 'utf8');
  const sw = readFileSync(resolve(__dirname, '../../src/sw/sw.js'), 'utf8');
  const token = (name: string) => css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`))?.[1];
  const drawn = Object.fromEntries([...(sw.match(/const HEX = \{([^}]*)\}/)?.[1] ?? '').matchAll(/(\w+):\s*'(#[0-9a-f]{6})'/g)].map((m) => [m[1], m[2]]));

  it('is the six a person can be, and five quiet ones for a folder, a task or a subtask', () => {
    expect(LINE_COLORS).toHaveLength(6);
    expect(QUIET_COLORS).toEqual(['peach', 'aqua', 'powder', 'gray', 'white']);
    expect(new Set(THING_COLORS).size).toBe(11);
  });

  /**
   * How the three pastels were found, so they can be found again if one of the six changes.
   * In OKLCH (where equal steps look equal):
   *   hue        each goes to the middle of the widest gap the hues so far leave on the wheel
   *              (pink to amber: a coral; sky to lilac: a periwinkle; mint to sky: an aqua);
   *   lightness  pink's, the one pastel among the six, so the four read as a family;
   *   chroma     one for all three: the most a screen can show for every one of them at that
   *              lightness, and no more than pink's.
   */
  it('has three pastels worked out from the six: the hues they leave emptiest, in pink’s lightness', () => {
    const six = LINE_COLORS.map((c) => toOklch(token(c)!));
    const pink = toOklch(token('pink')!);
    const hues = fillHues(
      six.map((c) => c.h),
      3,
    );
    const chroma = Math.min(pink.c, ...hues.map((h) => maxChroma(pink.l, h)));
    const found = hues.map((h) => toHex({ l: pink.l, c: chroma, h }));
    expect(found).toEqual([token('peach'), token('powder'), token('aqua')]);
    // And they stand clear of the six: none within 30° of a hue already there.
    for (const h of hues) for (const c of six) expect(Math.min(Math.abs(h - c.h), 360 - Math.abs(h - c.h))).toBeGreaterThan(30);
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
