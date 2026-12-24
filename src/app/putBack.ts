import type { Hub } from '../core/hub';
import type { Item } from '../core/model';

/** Fields that are said once: a field no record has yet is the same as one that's empty. */
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const fieldsOf = (hub: Hub, id: string) => ({ ...hub.item(id) }) as Record<string, unknown>;

/**
 * One Undo for several changes to a task, made one by one in one place (its row's "…" menu):
 * run each change through `write`, then `undo()` is what puts them all back, or null when
 * nothing is different after all. A field changed again since, by my person or by a tick, is
 * left as it is now.
 */
export function putBack(hub: Hub, id: string): { write: (change: () => void) => void; undo: () => (() => void) | null } {
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  return {
    write: (change) => {
      const was = fieldsOf(hub, id);
      change();
      const now = fieldsOf(hub, id);
      for (const f of new Set([...Object.keys(was), ...Object.keys(now)])) {
        if (same(was[f], now[f])) continue;
        if (!(f in before)) before[f] = was[f] ?? null;
        after[f] = now[f];
      }
    },
    undo: () => {
      const mine = Object.keys(before).filter((f) => !same(before[f], after[f]));
      if (!hub.item(id) || !mine.length) return null;
      return () => {
        const now = fieldsOf(hub, id);
        const back = mine.filter((f) => same(now[f], after[f]));
        if (!hub.item(id) || !back.length) return;
        hub.store.batch(() => {
          hub.store.mutate('item', id, Object.fromEntries(back.map((f) => [f, before[f]])) as Partial<Item>);
          // Who sees it is also which key it's sealed with.
          if (back.includes('private') || back.includes('owner')) hub.rescope(id);
        });
      };
    },
  };
}
