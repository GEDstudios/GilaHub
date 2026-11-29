import type { Hub } from '../core/hub';
import { isStocked, stockLow, type Item } from '../core/model';
import type { Store } from '../core/store';
import { faceOf, myName } from './labels';
import { notifyMembers, type NotePayload, type Runtime } from './runtime';
import { TOAST } from './ui/tokens';

/**
 * My person hears what I add and what I tick off, with its name: "Guy added to Shopping · Milk",
 * "Guy did it · Call the plumber".
 *
 * It listens to my own writes on this device (Store.watchWrites), so every way of adding or
 * ticking is heard: New, Search, a duplicate, a row's tick, a notification's Done, a count
 * brought back up. Nothing is sent at once. It waits until I've been still for a moment: an Undo
 * in that time means nothing is said, and several things in a row go as one note ("Guy added 3
 * to Shopping"). Then it looks at each thing as it is now and says only what's still true.
 *
 * Never an "Only me" thing; never to someone who turned these off (Member.activityAlerts, read
 * here by the sender); never what they've already heard another way (an ask, "did it", urgent
 * while they're on it: `told`).
 */

/** Still for this long, and it's said: just past a toast's Undo. */
const WAIT_MS = TOAST.withAction + 500;
/** However long I keep going, the first thing isn't held longer than this. */
const MAX_MS = 20_000;
/** "Just now": a thing made or ticked longer ago than this isn't news (a backup restored, a copy of something old). */
const FRESH_MS = 60_000;

/** How many names a note of several lists, and how long a name may run (a push must stay small). */
const NAMES = 4;
const NAME_MAX = 80;

const clip = (s: string, max = NAME_MAX) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** Should `to` hear about this thing at all? */
export function wantsActivityAlert(hub: Hub, item: Item, to: string | null | undefined): to is string {
  if (!to || to === hub.meId || hub.visibilityOf(item) === 'private') return false;
  return hub.member(to)?.activityAlerts !== false;
}

/** Where a thing is, in a word or two: the task it's under, else its folder. */
const whereOf = (hub: Hub, item: Item): string => clip(hub.item(item.parentId)?.title || hub.list(item.listId)?.name || '', 40);

/**
 * What to say about a few things I just added, or just did. One thing is itself (it opens, and
 * shows as its card); several are a count, with their names under it.
 */
export function activityNote(hub: Hub, what: 'added' | 'did', items: Item[]): NotePayload | null {
  if (!items.length) return null;
  const me = myName(hub);
  const base = { kind: what, from: hub.meId, face: faceOf(hub.me()) } as const;
  if (items.length === 1) {
    const it = items[0];
    const where = whereOf(hub, it);
    return { ...base, title: what === 'did' ? `${me} did it` : where ? `${me} added to ${where}` : `${me} added`, body: clip(it.title, 200), url: `/i/${it.id}`, tag: `act-${it.id}` };
  }
  const names = items.slice(0, NAMES).map((i) => clip(i.title));
  // All in one folder: it says which, and opens there.
  const listId = items.every((i) => i.listId === items[0].listId) ? items[0].listId : null;
  const folder = listId ? clip(hub.list(listId)?.name ?? '', 40) : '';
  return {
    ...base,
    title: what === 'did' ? `${me} did ${items.length} things` : folder ? `${me} added ${items.length} to ${folder}` : `${me} added ${items.length} things`,
    body: `${names.join(' · ')}${items.length > NAMES ? ` +${items.length - NAMES}` : ''}`,
    url: listId ? `/l/${listId}` : '/',
    tag: `act-${what}-${items[0].id}`,
  };
}

/** Who is listening on which store, so `told` finds them. */
const watching = new WeakMap<Store, Activity>();

/**
 * What I did to a thing, and the mark it left, so it can be checked again before it's said: when
 * (its createdAt, addedAt or doneAt), or for a repeating one the line it wrote in the log.
 */
type Did = { what: 'added' | 'did'; at: number; log?: string };

export class Activity {
  private pending = new Map<string, Did>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private first = 0;
  private off: (() => void) | null = null;
  /** A repeating thing's "done" just written to the log: the write to the thing itself comes next. */
  private rolled: { item: string; log: string; at: number } | null = null;

  constructor(
    private readonly rt: Runtime,
    private readonly opts: { wait?: number; max?: number; send?: (to: string, note: NotePayload) => Promise<void> } = {},
  ) {}

  /** Start listening to what I do here. */
  start(): this {
    const hub = this.rt.hub;
    watching.set(this.rt.store, this);
    this.off = this.rt.store.watchWrites((t, id, _before, after, fresh) => {
      // A repeating thing done this time (for today, or a day I name) writes a line in the log,
      // then moves on to its next time. (Taking that back writes no such line.)
      if (t === 'log' && after.kind === 'done' && after.by === hub.meId && after.deleted !== true && typeof after.itemId === 'string' && typeof after.at === 'number') {
        this.rolled = { item: after.itemId, log: id, at: after.at };
        return;
      }
      if (t !== 'item') return;
      const rolled = this.rolled?.item === id ? this.rolled : null;
      if (rolled) this.rolled = null;
      const now = Date.now();
      // (The store tells before the write shows: this is the thing as it was.)
      const was = hub.item(id);
      const recent = (v: unknown) => typeof v === 'number' && now - v < FRESH_MS;
      if (fresh || !was) {
        // New, by me, now (not one of years ago coming back from a backup).
        if (after.createdBy === hub.meId && recent(after.createdAt)) this.note(id, { what: 'added', at: after.createdAt as number });
        return;
      }
      // Done before and asked for again: it's back on the list.
      if (after.done === false && after.addedBy === hub.meId && recent(after.addedAt)) return this.note(id, { what: 'added', at: after.addedAt as number });
      if (after.done === true && !was.done && after.doneBy === hub.meId && recent(after.doneAt)) return this.note(id, { what: 'did', at: after.doneAt as number });
      if (rolled && after.lastDoneAt === rolled.at) return this.note(id, { what: 'did', at: rolled.at, log: rolled.log });
      // Kept stocked: counted back up past its buy-at count is bought.
      if (typeof after.stock === 'number' && stockLow(was) && !stockLow({ ...was, ...(after as Partial<Item>) })) return this.note(id, { what: 'did', at: now });
    });
    return this;
  }

  /** Stop listening. (What's waiting is still said: at its time, or by `flush`.) */
  stop(): void {
    this.off?.();
    this.off = null;
    if (watching.get(this.rt.store) === this) watching.delete(this.rt.store);
  }

  /** They've heard about this one another way: nothing more to say. */
  drop(id: string): void {
    this.pending.delete(id);
  }

  /** Nothing waiting is to be said after all. */
  clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending.clear();
  }

  private note(id: string, did: Did): void {
    // Added and done in the same moment is one piece of news: that it's done.
    const have = this.pending.get(id);
    if (have?.what === 'added' && did.what === 'did') this.pending.delete(id);
    this.pending.set(id, did);
    const now = Date.now();
    if (!this.timer) this.first = now;
    else clearTimeout(this.timer);
    const wait = Math.max(0, Math.min(this.opts.wait ?? WAIT_MS, this.first + (this.opts.max ?? MAX_MS) - now));
    this.timer = setTimeout(() => void this.flush(), wait);
  }

  /** Is it still so? (An Undo, a delete, a second thought in the meantime.) */
  private stands(item: Item | undefined, did: Did): item is Item {
    if (!item || item.deleted) return false;
    if (did.what === 'added') return !item.done && !item.archived && (item.createdAt === did.at || item.addedAt === did.at);
    if (did.log) return !!this.rt.store.get('log', did.log);
    if (item.stock != null) return isStocked(item);
    return item.done && item.doneAt === did.at;
  }

  /** Say what's waiting, now. */
  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const pending = this.pending;
    this.pending = new Map();
    const hub = this.rt.hub;
    const to = hub.partner()?.id;
    if (!pending.size || !to) return;
    const lists: Record<Did['what'], Item[]> = { added: [], did: [] };
    const seen = new Set<string>();
    for (const [id, did] of pending) {
      const item = hub.item(id);
      if (!this.stands(item, did) || !wantsActivityAlert(hub, item, to)) continue;
      // With what it's under (a task added with its subtasks, ticked with them): the one above says it.
      if (hub.ancestors(item).some((a) => pending.get(a.id)?.what === did.what)) continue;
      // One thing in several places is one thing (ticked in one, it's ticked in all), and a
      // copy put somewhere else as well isn't a new thing (it carries the first one's key).
      const copies = hub.copies(item);
      if (did.what === 'added' && copies.length && item.linkKey && item.linkKey !== item.id) continue;
      const key = `${did.what}:${[item.id, ...copies.map((c) => c.id)].sort()[0]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lists[did.what].push(item);
    }
    const send = this.opts.send ?? ((who: string, note: NotePayload) => notifyMembers(this.rt, [who], note));
    for (const what of ['added', 'did'] as const) {
      const note = activityNote(hub, what, lists[what]);
      if (note) await send(to, note);
    }
  }
}

/** Tell my person what I add and tick off here, from now on. Returns how to stop. */
export function watchActivity(rt: Runtime): () => void {
  const a = new Activity(rt).start();
  // Leaving the app: say it now, while there's still a moment to.
  const leaving = () => {
    if (document.visibilityState === 'hidden') void a.flush();
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', leaving);
  return () => {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', leaving);
    a.stop();
    void a.flush();
  };
}

/** My person was just told about this thing in its own words (an ask, "did it", urgent): not twice. */
export function told(hub: Hub, id: string): void {
  watching.get(hub.store)?.drop(id);
}
