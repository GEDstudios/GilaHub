
import type { Item, List, Table } from '../model';
import { inParts, type Store } from '../store';
import { Hub, type Undo } from './base';

/**
 * Going back: what we had at some moment (a store rebuilt from the relay's log, core/replay.ts)
 * set against what we have now, and put back.
 */

/**
 * What going back touches: the things we made. Not who we are, nor how each of us set the app up
 * (`member`, `settings`): those are never what was lost, and a recovery code must not go back.
 */
export const REWIND_TABLES = ['list', 'item', 'log', 'memory', 'store', 'idea', 'moment', 'tag', 'note', 'photo'] as const satisfies readonly Table[];

export interface RewindEntry {
  t: Table;
  id: string;
  /** What to call it where it's listed (a task's title, a folder's name, a note's words). */
  name: string;
}

export interface RewindPlan {
  /** Here then, gone now. */
  gone: RewindEntry[];
  /** Here then and now, but not the same. */
  changed: RewindEntry[];
}

type Row = { id: string } & Record<string, unknown>;

/** Where a thing sits: put back only together, and only where there is somewhere to sit. */
const PLACE = ['listId', 'parentId', 'order'] as const;

declare module './base' {
  interface Hub {
    /** What going back to `past` would bring back or change, of what I can read both then and now. */
    rewindPlan(past: Store): RewindPlan;

    /**
     * Go back to `past`. 'gone' brings back what has been deleted since, as it last was; 'all'
     * also sets back what has changed since, to how it was then. Nothing made since is taken
     * away. Each thing ends up sealed the way its privacy (as put back) says; nothing my person
     * has made "Only me" since is touched. Returns how many things it wrote, and the way back.
     */
    rewind(past: Store, what: 'gone' | 'all'): { n: number; undo: Undo };
  }
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
};

/** The fields in which `then` isn't `now`, as they were then (null where there was nothing). */
function back(then: Row, now: Row): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(then), ...Object.keys(now)])) {
    // Both are here: whether one was ever taken away and brought back is not a difference.
    if (k === 'id' || k === 'deleted') continue;
    if (!same(then[k] ?? null, now[k] ?? null)) out[k] = then[k] ?? null;
  }
  return out;
}

const nameOf = (row: Row): string => String(row.title ?? row.name ?? row.text ?? '');

Hub.prototype.rewindPlan = function (this: Hub, past: Store): RewindPlan {
  const then = new Hub(past, this.meId);
  const plan: RewindPlan = { gone: [], changed: [] };
  for (const t of REWIND_TABLES) {
    for (const row of past.all(t) as unknown as Row[]) {
      // Mine to read now (my person may have made it "Only me" since)...
      if (this.store.record(t, row.id) && !this.store.canRead(this.store.scopeOf(t, row.id))) continue;
      // ...and mine to seal once it is as it was.
      if (t === 'item' && !this.store.canRead(then.scopeForItem(row as unknown as Item))) continue;
      if (t === 'list' && !this.store.canRead(then.listScope(row as unknown as List))) continue;
      const now = this.store.get(t, row.id) as Row | undefined;
      if (!now) plan.gone.push({ t, id: row.id, name: nameOf(row) });
      else if (Object.keys(back(row, now)).length) plan.changed.push({ t, id: row.id, name: nameOf(row) });
    }
  }
  return plan;
};

Hub.prototype.rewind = function (this: Hub, past: Store, what: 'gone' | 'all'): { n: number; undo: Undo } {
  const plan = this.rewindPlan(past);
  const targets = what === 'all' ? [...plan.gone, ...plan.changed] : plan.gone;
  const written: Array<{ t: Table; id: string; was: Record<string, unknown>; fresh: boolean }> = [];
  const write = (t: Table, id: string, fields: Record<string, unknown>) => {
    if (!Object.keys(fields).length) return;
    const rec = this.store.record(t, id);
    const fresh = !rec || !Object.keys(rec.v).some((k) => k !== '_s');
    written.push({ t, id, fresh, was: Object.fromEntries(Object.keys(fields).map((k) => [k, rec?.v[k] ?? null])) });
    this.store.mutate(t, id, fields as never);
  };
  /** Is there somewhere for it to sit, with this placing, as things stand now? */
  const sits = (t: Table, row: Row): boolean => {
    if (t === 'item') return !!this.list(row.listId as string) && (!row.parentId || !!this.item(row.parentId as string));
    if (t === 'list') return !row.parentId || !!this.list(row.parentId as string);
    return true;
  };
  /** Each thing sealed the way its privacy now says (and what hangs on it: subtasks, history, photos). */
  const reseal = () => {
    for (const e of targets) {
      if (e.t === 'list') {
        const l = this.list(e.id);
        if (!l || !this.store.canRead(this.listScope(l))) continue;
        this.store.setScope('list', l.id, this.listScope(l));
        this.rescopePhotos(`list:${l.id}`);
        for (const it of this.children(l.id, null)) if (this.store.canRead(this.scopeForItem(it))) this.rescope(it.id);
      } else if (e.t === 'item') {
        const it = this.item(e.id);
        if (it && this.store.canRead(this.scopeForItem(it))) this.rescope(it.id);
      }
    }
  };

  this.store.batch(() => {
    // What's gone is here again first, so that whatever sat in it or under it has its place.
    for (const e of plan.gone) {
      const row = past.get(e.t, e.id) as Row | undefined;
      if (!row) continue;
      if (this.store.record(e.t, e.id)) {
        write(e.t, e.id, { deleted: false });
        continue;
      }
      // This device never heard of it: whole, as it was, sealed as it was.
      const { id, ...fields } = row;
      this.store.init(e.t, id, past.scopeOf(e.t, id));
      for (const part of inParts(fields)) write(e.t, id, part);
    }
    for (const e of targets) {
      const row = past.get(e.t, e.id) as Row | undefined;
      const now = this.store.get(e.t, e.id) as Row | undefined;
      if (!row || !now) continue;
      const fields = what === 'all' ? back(row, now) : {};
      // Its place: back where it was when that still exists; and when where it sits now doesn't
      // (a folder made and deleted since), back there even if only bringing it back.
      const moves = PLACE.some((k) => k in fields) || (what === 'gone' && !sits(e.t, now));
      for (const k of PLACE) delete fields[k];
      if (moves && sits(e.t, row)) for (const k of PLACE) if (!same(row[k] ?? null, now[k] ?? null)) fields[k] = row[k] ?? null;
      write(e.t, e.id, fields);
    }
    reseal();
  });

  return {
    n: new Set(written.map((w) => `${w.t}/${w.id}`)).size,
    undo: () =>
      this.store.batch(() => {
        for (const w of [...written].reverse()) this.store.mutate(w.t, w.id, (w.fresh ? { deleted: true } : w.was) as never);
        reseal();
      }),
  };
};
