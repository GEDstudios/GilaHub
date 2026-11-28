import { describe, expect, it } from 'vitest';
import { bundles } from '../../worker/bundle';

const note = (n: number, size = 300) => JSON.stringify({ k: 'h', c: `${n}`.padEnd(size, 'x') });

describe('notes that come due together go out as one push', () => {
  it('one alone goes as it always did', () => {
    expect(bundles([note(1)])).toEqual([note(1)]);
  });

  it('a few become one bundle the phone can read', () => {
    const [one, ...rest] = bundles([note(1), note(2), note(3)]);
    expect(rest).toEqual([]);
    expect(JSON.parse(one).b.map((m: { c: string }) => m.c.trim().replace(/x+$/, ''))).toEqual(['1', '2', '3']);
  });

  it('a long morning is split so each push fits, and nothing is lost', () => {
    const many = Array.from({ length: 30 }, (_, i) => note(i));
    const out = bundles(many);
    expect(out.length).toBeGreaterThan(1);
    for (const p of out) expect(p.length).toBeLessThanOrEqual(3600);
    const back = out.flatMap((p) => {
      const j = JSON.parse(p);
      return j.b ? j.b.map((m: unknown) => JSON.stringify(m)) : [p];
    });
    expect(back).toEqual(many);
  });

  it('a split that leaves one over sends that one plainly', () => {
    const out = bundles([note(1, 1700), note(2, 1700), note(3, 1700)]);
    expect(out.at(-1)).toBe(note(3, 1700));
  });

  it('nothing due, nothing sent', () => {
    expect(bundles([])).toEqual([]);
  });
});
