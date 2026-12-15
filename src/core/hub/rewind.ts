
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
export const REWIND_TABLES = ['list', 'item', 'log', 'memory', 'store', 'idea', 'moment', 'tag', 'note', 'photo', 'answer'] as const satisfies readonly Table[];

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

// ---------------------------------------------------------------- one device's runs

/**
 * A run of changes one device made (Claude's connector, mostly): every field it wrote that still
 * stands, from its first write of the run to its last. A run ends where the device paused for
 * longer than `gap`, however long it worked before that.
 */
export interface DeviceRun {
  from: number;
  to: number;
  /** The fields it wrote in the run that nobody has written since, by thing. */
  touched: Array<{ t: Table; id: string; fields: string[] }>;
  /** What it touched, named (a task's title, a folder's name), for saying so. */
  names: RewindEntry[];
}

/**
 * A pause this long between two of its changes ends a run. Not a limit on how long it works: a
 * run of an afternoon is one run as long as it keeps changing things. A longer pause only splits
 * it, and taking back from an earlier run takes everything since (`runSince`).
 */
export const RUN_GAP = 30 * 60_000;

declare module './base' {
  interface Hub {
    /** The runs of changes from these devices (by id) that still stand here, newest first. */
    runs(devices: readonly string[], gap?: number): DeviceRun[];

    /** The last run, or null. */
    lastRun(devices: readonly string[], gap?: number): DeviceRun | null;

    /** Every change of theirs from `from` on, as one run (an earlier run and all those after it). */
    runSince(devices: readonly string[], from: number): DeviceRun | null;

    /**
     * Put back what a run changed, as it was just before it (`past`: the log read up to then,
     * core/replay.ts): only the fields it wrote that nobody has changed since, so my person's
     * edits in the meantime stay. What it made goes; what it deleted is back. Undoable.
     */
    revertRun(past: Store, run: DeviceRun, devices: readonly string[]): { n: number; undo: Undo };
  }
}

const nodeOf = (clock: string) => clock.slice(clock.lastIndexOf(':') + 1);
const timeOf = (clock: string) => parseInt(clock.slice(0, clock.indexOf(':')), 36);
const TABLES = new Set<Table>(REWIND_TABLES);

type Write = { t: Table; id: string; field: string; at: number };

/** Every field of theirs still standing, newer than what's been taken back already. */
function writesOf(hub: Hub, devices: readonly string[]): Write[] {
  const devs = new Set(devices);
  // What's been taken back is no run of theirs, even where a trace of it still stands (a task it
  // made, deleted again by the taking back, keeps its title's clock).
  const after = Math.max(0, ...devices.map((d) => hub.me()?.takenBack?.[d] ?? 0));
  const out: Write[] = [];
  for (const rec of hub.store.allRecords()) {
    if (!TABLES.has(rec.t) || !hub.store.canRead(hub.store.scopeOf(rec.t, rec.id))) continue;
    for (const [field, clock] of Object.entries(rec.c)) if (field !== '_s' && devs.has(nodeOf(clock)) && timeOf(clock) > after) out.push({ t: rec.t, id: rec.id, field, at: timeOf(clock) });
  }
  return out;
}

function runOf(hub: Hub, writes: Write[], from: number, to: number): DeviceRun {
  const by = new Map<string, { t: Table; id: string; fields: string[] }>();
  for (const w of writes) {
    if (w.at < from || w.at > to) continue;
    const k = `${w.t}/${w.id}`;
    if (!by.has(k)) by.set(k, { t: w.t, id: w.id, fields: [] });
    by.get(k)!.fields.push(w.field);
  }
  const touched = [...by.values()];
  // Only what a person would call a change (not the history rows and remembered aisles under it).
  const names = touched
    .filter((e) => e.t === 'item' || e.t === 'list')
    .map((e) => ({ t: e.t, id: e.id, name: nameOf((hub.store.record(e.t, e.id)?.v ?? {}) as Row) }));
  return { from, to, touched, names };
}

Hub.prototype.runs = function (this: Hub, devices: readonly string[], gap = RUN_GAP): DeviceRun[] {
  const writes = writesOf(this, devices);
  const times = [...new Set(writes.map((w) => w.at))].sort((a, b) => b - a);
  const out: DeviceRun[] = [];
  let i = 0;
  while (i < times.length) {
    const to = times[i];
    let from = to;
    while (i + 1 < times.length && from - times[i + 1] <= gap) from = times[++i];
    i++;
    out.push(runOf(this, writes, from, to));
  }
  return out;
};

Hub.prototype.lastRun = function (this: Hub, devices: readonly string[], gap = RUN_GAP): DeviceRun | null {
  return this.runs(devices, gap)[0] ?? null;
};

Hub.prototype.runSince = function (this: Hub, devices: readonly string[], from: number): DeviceRun | null {
  const writes = writesOf(this, devices).filter((w) => w.at >= from);
  if (!writes.length) return null;
  return runOf(this, writes, from, Math.max(...writes.map((w) => w.at)));
};

Hub.prototype.revertRun = function (this: Hub, past: Store, run: DeviceRun, devices: readonly string[]): { n: number; undo: Undo } {
  const marks = this.me()?.takenBack ?? null;
  const written: Array<{ t: Table; id: string; was: Record<string, unknown> }> = [];
  const write = (t: Table, id: string, fields: Record<string, unknown>) => {
    if (!Object.keys(fields).length) return;
    const rec = this.store.record(t, id);
    written.push({ t, id, was: Object.fromEntries(Object.keys(fields).map((k) => [k, rec?.v[k] ?? null])) });
    this.store.mutate(t, id, fields as never);
  };
  const reseal = () => {
    for (const e of run.touched) {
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
  const inRun = new Set(run.touched.map((e) => `${e.t}/${e.id}`));
  // Something that stays (not of the run) sits in it or under it: it isn't taken away from under them.
  const holds = (t: Table, id: string) =>
    t === 'item'
      ? this.store.all('item').some((i) => i.parentId === id && !inRun.has(`item/${i.id}`))
      : t === 'list' && (this.store.all('item').some((i) => i.listId === id && !inRun.has(`item/${i.id}`)) || this.lists().some((l) => l.parentId === id && !inRun.has(`list/${l.id}`)));
  this.store.batch(() => {
    for (const e of run.touched) {
      const rec = this.store.record(e.t, e.id);
      if (!rec) continue;
      const then = past.record(e.t, e.id);
      const existed = !!then && Object.keys(then.v).some((k) => k !== '_s');
      // Made in the run: every field it has was written by the run (a past that somehow lacks an
      // older thing must never be the reason it's deleted).
      const madeInRun = Object.keys(rec.c).every((f) => f === '_s' || e.fields.includes(f));
      if (!existed && !madeInRun) continue;
      if (!existed) {
        // Made in the run: it goes, unless my person has since put something in it.
        if (!rec.v.deleted && !holds(e.t, e.id)) write(e.t, e.id, { deleted: true });
        continue;
      }
      // Only what still says what the run wrote: not a field written again since the run was
      // read (by anyone, the device itself too, while the log was being fetched).
      const fields: Record<string, unknown> = {};
      for (const f of e.fields) {
        const clock = rec.c[f];
        if (!clock || !devices.includes(nodeOf(clock)) || timeOf(clock) > run.to || timeOf(clock) < run.from) continue;
        if (!same(rec.v[f] ?? null, then.v[f] ?? null)) fields[f] = then.v[f] ?? null;
      }
      write(e.t, e.id, fields);
    }
    reseal();
    // Taken back up to here: the next run of these devices starts after it.
    this.upsertMember(this.meId, { takenBack: { ...(marks ?? {}), ...Object.fromEntries(devices.map((d) => [d, run.to])) } });
  });
  return {
    n: new Set(written.map((w) => `${w.t}/${w.id}`)).size,
    undo: () =>
      this.store.batch(() => {
        for (const w of [...written].reverse()) this.store.mutate(w.t, w.id, w.was as never);
        reseal();
        this.upsertMember(this.meId, { takenBack: marks });
      }),
  };
};
