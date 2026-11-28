/**
 * The few things outside the store that screens watch (the route, preferences, search being
 * open, what's just been added…) all need the same two halves: `tell()` whoever is watching that
 * it changed, and `watch(fn)` to be one of them (the shape React's useSyncExternalStore takes).
 * No React here, so the worker's bundle can use it too.
 */
export function watchers(): { tell: () => void; watch: (fn: () => void) => () => void } {
  const all = new Set<() => void>();
  return {
    tell: () => all.forEach((fn) => fn()),
    watch: (fn) => {
      all.add(fn);
      return () => all.delete(fn);
    },
  };
}
