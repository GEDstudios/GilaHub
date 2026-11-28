
import type { Item } from '../model';
import { Hub, type Undo } from './base';

/** One thing in several places ("Buy a doorknob" under a chore is also on Home shopping): linking, unlinking. */

declare module './base' {
  interface Hub {
    /** The other places this thing lives (its copies there), if it's linked. */
    copies(item: Item | undefined): Item[];

    /** One of them (the first), for where one is enough to say. */
    linked(item: Item | undefined): Item | undefined;

    /**
     * Put this thing in another place as well (a folder, or under a task), as many as wanted. On
     * a shopping list it goes in as the thing to buy ("Buy a doorknob" → "doorknob"); elsewhere
     * as itself. It takes this one's state: done here, it's done there. Returns the new (or
     * found) id; null where it can't go (where it is already, or inside itself).
     */
    alsoIn(id: string, listId: string, parentId?: string | null): string | null;

    /** "Buy a doorknob": a subtask that's shopping lands on the right shopping list too. */
    linkIfShopping(id: string): string | null;

    /** Take this copy out of its place (it goes; the others stay, and the last one left is on its own again). */
    removeCopy(copyId: string): Undo;
  }
}

Hub.prototype.copies = function (this: Hub, item: Item | undefined): Item[] {
  if (!item) return [];
  const out = new Map<string, Item>();
  // Two that point at each other (how it was kept when there could only be two).
  const pair = item.linkId ? this.item(item.linkId) : undefined;
  if (pair && pair.linkId === item.id && !pair.deleted) out.set(pair.id, pair);
  if (item.linkKey) for (const i of this.store.all('item')) if (i.linkKey === item.linkKey && i.id !== item.id && !i.deleted) out.set(i.id, i);
  return [...out.values()];
};

Hub.prototype.linked = function (this: Hub, item: Item | undefined): Item | undefined {
  return this.copies(item)[0];
};

Hub.prototype.alsoIn = function (this: Hub, id: string, listId: string, parentId: string | null = null): string | null {
  const item = this.item(id);
  const list = this.list(listId);
  if (!item || !list) return null;
  // Not inside itself, nor where it (or a copy of it) already is.
  if (parentId && (parentId === id || this.isUnder(parentId, id))) return null;
  const others = this.copies(item);
  if ([item, ...others].some((c) => c.listId === list.id && (c.parentId ?? null) === parentId)) return null;
  return this.store.batch(() => {
    const other =
      parentId ? this.addItem(listId, { title: item.title, parentId }) : this.add(listId, { title: buyWords(item.title) ? toBuy(item.title) : item.title }).id;
    if (other === id || others.some((c) => c.id === other)) return null;
    // Every copy carries the one key; the first two also point at each other (an app from
    // before there could be more than two reads that).
    const key = item.linkKey ?? id;
    for (const c of [item, ...others]) if (c.linkKey !== key) this.store.mutate('item', c.id, { linkKey: key });
    this.store.mutate('item', other, { linkKey: key, ...(others.length ? {} : { linkId: id }) });
    if (!others.length) this.store.mutate('item', id, { linkId: other });
    // One thing, one state: already done here, it's done there too (and one still open here
    // isn't left ticked there).
    const twin = this.item(other);
    if (twin && !twin.repeat && !!twin.done !== !!item.done)
      this.store.mutate('item', other, { done: !!item.done, doneAt: item.done ? (item.doneAt ?? Date.now()) : null, doneBy: item.done ? (item.doneBy ?? this.meId) : null });
    return other;
  });
};

Hub.prototype.linkIfShopping = function (this: Hub, id: string): string | null {
  const item = this.item(id);
  const root = this.shopRoot();
  if (!item || !root || !buyWords(item.title) || this.inShopTree(item.listId)) return null;
  return this.alsoIn(id, this.placeFor(toBuy(item.title), root.id));
};

Hub.prototype.removeCopy = function (this: Hub, copyId: string): Undo {
  const copy = this.item(copyId);
  const rest = this.copies(copy);
  if (!copy || !rest.length) return () => {};
  const gone = [copyId, ...this.descendants(copyId).map((d) => d.id)];
  // What the ones that stay say about being linked, to put back.
  const was = rest.map((r) => [r.id, { linkId: r.linkId ?? null, linkKey: r.linkKey ?? null }] as const);
  this.store.batch(() => {
    for (const g of gone) this.store.mutate('item', g, { deleted: true });
    for (const r of rest) {
      // The last one left is on its own again; one that pointed at the copy points at nothing.
      if (rest.length === 1) this.store.mutate('item', r.id, { linkId: null, linkKey: null });
      else if (r.linkId === copyId) this.store.mutate('item', r.id, { linkId: null });
    }
  });
  return () =>
    this.store.batch(() => {
      for (const g of gone) this.store.mutate('item', g, { deleted: false });
      for (const [rid, link] of was) this.store.mutate('item', rid, link);
    });
};

const BUY = /^(?:buy|get|order|pick up|grab|לקנות|קנה|קני|להזמין)\s+(.+)$/i;

export function buyWords(title: string): boolean {
  return BUY.test(title.trim());
}

export function toBuy(title: string): string {
  const m = title.trim().match(BUY);
  return (m ? m[1] : title).replace(/^(?:a|an|the|some)\s+/i, '').trim();
}
