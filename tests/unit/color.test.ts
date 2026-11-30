import { describe, expect, it } from 'vitest';
import { contrast, fillHues, INK, isHex, maxChroma, readable, showable, toHex, toOklch } from '../../src/core/color';

describe('colour as the eye sees it (OKLCH)', () => {
  it('reads a hex and writes the same one back', () => {
    for (const hex of ['#eaff00', '#fbc6f2', '#b88efe', '#24d1fe', '#1bb36a', '#efb43d', '#dddcd6', '#ffffff', '#000000', '#123456']) expect(toHex(toOklch(hex))).toBe(hex);
    expect(toHex(toOklch('#abc'))).toBe('#aabbcc');
  });

  it('agrees with the published values (culori 4, to three places)', () => {
    const pink = toOklch('#fbc6f2');
    expect([pink.l, pink.c, pink.h].map((v) => +v.toFixed(3))).toEqual([0.886, 0.083, 332.146]);
    const mint = toOklch('#1bb36a');
    expect([mint.l, mint.c, mint.h].map((v) => +v.toFixed(3))).toEqual([0.676, 0.16, 155.228]);
    expect(+contrast('#ffffff', '#000000').toFixed(1)).toBe(21);
  });

  it('knows what a screen can show, and how much chroma a hue can carry', () => {
    expect(showable({ l: 0.9, c: 0.03, h: 30 })).toBe(true);
    expect(showable({ l: 0.9, c: 0.3, h: 30 })).toBe(false);
    const c = maxChroma(0.9, 30);
    expect(showable({ l: 0.9, c, h: 30 })).toBe(true);
    expect(showable({ l: 0.9, c: c + 0.005, h: 30 })).toBe(false);
  });

  it('fills a wheel where it is emptiest', () => {
    expect(fillHues([0, 90], 1)).toEqual([225]);
    expect(fillHues([0, 180], 2)).toEqual([90, 270]);
  });

  it('makes a colour of our own fit to write on: light ones stay, dark ones lighten in their own hue', () => {
    expect(isHex('#AbCdEf')).toBe(true);
    expect(isHex('peach')).toBe(false);
    expect(readable('#fbc6f2')).toBe('#fbc6f2');
    expect(readable('#1bb36a')).toBe('#1bb36a');
    for (const dark of ['#000080', '#7a0000', '#333333', '#000000', '#0000ff']) {
      const out = readable(dark);
      expect(contrast(out, INK), dark).toBeGreaterThanOrEqual(7);
      expect(contrast(out, INK), dark).toBeLessThan(7.3);
      if (toOklch(dark).c > 0.02) expect(Math.abs(toOklch(out).h - toOklch(dark).h), dark).toBeLessThan(6);
    }
  });
});
