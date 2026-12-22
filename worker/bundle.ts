/**
 * Notes that come due for one phone at the same moment go out as one push, so it buzzes once, not
 * three times. The relay can't read them (each is sealed): it only packs them,
 * `{"b":[note, note, …]}`, and the phone opens the ones it can and shows each as its own
 * notification (sw.js: the first one sounds, the rest come quietly with it).
 *
 * One note alone goes as it always did (a phone running an older app reads that). A push holds
 * about 4 KB, so a long morning is split into as many as it takes.
 */
export const BUNDLE_LIMIT = 3600;

export function bundles(payloads: readonly string[], limit = BUNDLE_LIMIT): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let size = 0;
  const close = () => {
    if (cur.length === 1) out.push(cur[0]);
    else if (cur.length) out.push(`{"b":[${cur.join(',')}]}`);
    cur = [];
    size = 0;
  };
  for (const p of payloads) {
    // (7 for the wrapper, 1 for each comma.)
    if (cur.length && size + p.length + 1 + 7 > limit) close();
    cur.push(p);
    size += p.length + 1;
  }
  close();
  return out;
}
