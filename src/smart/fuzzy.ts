/**
 * Loose matching for search: what was typed, a slip or two away from what's there. A slip is
 * one letter wrong, missing or extra, or two neighbours swapped ("tomtao" for "tomato").
 * Everything here takes text that's already folded (normalize.ts).
 */

/**
 * How many slips a typed word is forgiven: none while it's short (it would match anything),
 * one from four letters, two from eight.
 */
export function slipsAllowed(len: number): number {
  return len < 4 ? 0 : len < 8 ? 1 : 2;
}

/**
 * The fewest slips between what was typed and a word, or the beginning of one (search runs
 * while the word is still being written). More than `max` comes back as `max + 1`.
 */
export function slips(typed: string, word: string, max = slipsAllowed(typed.length)): number {
  const n = typed.length;
  // Only as much of the word as the typed letters could reach.
  const m = Math.min(word.length, n + max);
  if (n - m > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= m; j++) {
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (typed[i - 1] === word[j - 1] ? 0 : 1));
      // Two neighbours swapped count once.
      if (i > 1 && j > 1 && typed[i - 1] === word[j - 2] && typed[i - 2] === word[j - 1]) d = Math.min(d, before[j - 2] + 1);
      row.push(d);
      if (d < best) best = d;
    }
    // Every way on from here costs at least this much.
    if (best > max) return max + 1;
    before = prev;
    prev = row;
  }
  // The word may go on after what was typed: the best over all its beginnings.
  return Math.min(max + 1, ...prev);
}

/**
 * How nearly a text has the typed words: 0 when each is in it as written (in any order), else
 * the slips it took to find them all, each within what its length is forgiven; -1 when one of
 * them isn't there at all.
 */
export function nearness(typed: string[], text: string): number {
  let total = 0;
  let words: string[] | null = null;
  for (const w of typed) {
    if (text.includes(w)) continue;
    const max = slipsAllowed(w.length);
    if (!max) return -1;
    words ??= text.split(' ');
    let best = max + 1;
    for (const h of words) {
      best = Math.min(best, slips(w, h, max));
      if (best === 1) break;
    }
    if (best > max) return -1;
    total += best;
  }
  return total;
}
