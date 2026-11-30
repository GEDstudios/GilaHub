import type { Hub } from '../core/hub';
import type { ThingColor } from '../core/model';
import type { Route } from './router';
import type { IconName } from './ui/Icon';
import { listKey, listIdOf, taskIdOf } from '../core/keys';
import { G } from './ui/glyphs';

/**
 * Between Today and Folders you pin as many as you like: Search or any folder. Past 5 tabs the
 * bar goes icons-only, past 7 it docks and scrolls (barDensity), and holding it lets you slide to
 * pick. 24 is a sanity cap, not a design limit.
 */
export const MAX_PINS = 24;
/** As stored: 'shop' is the Shopping folder (from when it was a tab of its own). */
const DEFAULT_PINS = ['shop'];
/** Tabs that still fit with their labels. */
const COMFY_TABS = 5;

export interface TabDef {
  key: string;
  label: string;
  path: string;
  icon?: IconName;
  color?: ThingColor;
  /** A folder's own icon ("i:<name>" or an emoji). */
  glyph?: string;
}

/**
 * How the bar lays out n tabs (Today and Folders included):
 *   comfy  up to 5: icon and label
 *   snug   6–7: icons only, the active tab shows its label
 *   dock   8 or more: Today and Folders stay put around a scrolling middle
 * While it is being arranged every tab keeps its label, so it is an equal grid up to 6 slots
 * and a dock from 7 (`n` counts the gap a drag would land in).
 */
type BarDensity = 'comfy' | 'snug' | 'dock';

export function barDensity(n: number, { editing = false }: { editing?: boolean } = {}): BarDensity {
  if (editing) return n <= 6 ? 'comfy' : 'dock';
  if (n <= COMFY_TABS) return 'comfy';
  return n <= 7 ? 'snug' : 'dock';
}

export function pinOptions(hub: Hub): TabDef[] {
  const lists = hub.lists();
  return [
    { key: 'search', label: 'Search', path: '/search', icon: G.search },
    ...lists.map((l) => ({ key: listKey(l.id), label: l.name, path: `/l/${l.id}`, color: l.color, glyph: l.icon })),
  ];
}


/** Known keys only, each once, in order, at most MAX_PINS (pure, for tests). */
export function cleanPins(raw: readonly string[], valid: ReadonlySet<string>): string[] {
  const seen = new Set<string>();
  for (const k of raw) {
    if (seen.size >= MAX_PINS) break;
    if (valid.has(k)) seen.add(k);
  }
  return [...seen];
}

const validKeys = (hub: Hub) => new Set(pinOptions(hub).map((t) => t.key));

/** A stored 'shop' (the old Shopping tab) is the Shopping folder's pin. */
const resolved = (hub: Hub, raw: readonly string[]): string[] => {
  const root = hub.shopRoot();
  return raw.map((k) => (k === 'shop' ? (root ? listKey(root.id) : '') : k));
};

export function pinsOf(hub: Hub): string[] {
  return cleanPins(resolved(hub, hub.me()?.tabs ?? DEFAULT_PINS), validKeys(hub));
}

/**
 * `next` with the stored entries it can't show back in their places: each goes right after the
 * nearest entry before it that is still there (pure, for tests). Writes keep pins to dormant
 * folders (Hub.listDormant), so archiving and restoring one doesn't lose them.
 */
export function keepDormant<T>(raw: readonly T[], next: readonly T[], key: (t: T) => string, keep: (t: T) => boolean): T[] {
  const out = [...next];
  const have = new Set(out.map(key));
  raw.forEach((r, i) => {
    if (have.has(key(r)) || !keep(r)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = out.findIndex((o) => key(o) === key(raw[j]));
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    out.splice(at, 0, r);
    have.add(key(r));
  });
  return out;
}

const dormantKey = (hub: Hub) => (k: string) => { const id = listIdOf(k); return !!id && hub.listDormant(id); };

export function setPins(hub: Hub, pins: string[]): void {
  const raw = resolved(hub, (hub.me()?.tabs ?? []).filter((k): k is string => typeof k === 'string'));
  hub.upsertMember(hub.meId, { tabs: keepDormant(raw, cleanPins(resolved(hub, pins), validKeys(hub)), (k) => k, dormantKey(hub)) });
}

/**
 * `key` taken out of `pins` (if there) and put back at `at`, an index among the pins left
 * (clamped). A new key on a full bar changes nothing (pure, for tests).
 */
export function placePin(pins: readonly string[], key: string, at: number): string[] {
  if (!pins.includes(key) && pins.length >= MAX_PINS) return [...pins];
  const out = pins.filter((k) => k !== key);
  out.splice(Math.min(Math.max(Math.round(at), 0), out.length), 0, key);
  return out;
}

/** Pin `key` at `at` (or move it there); returns the pins before, for Undo. */
export function pinAt(hub: Hub, key: string, at: number): string[] {
  const before = pinsOf(hub);
  setPins(hub, placePin(before, key, at));
  return before;
}

/** Pin or unpin; returns whether it is pinned now. New pins go last, just before Folders. */
export function togglePin(hub: Hub, key: string): boolean {
  const pins = pinsOf(hub);
  if (pins.includes(key)) {
    setPins(hub, pins.filter((k) => k !== key));
    return false;
  }
  setPins(hub, [...pins, key]);
  return pinsOf(hub).includes(key);
}

/** The whole bar: Today, your pins, Folders. */
export function tabsOf(hub: Hub): TabDef[] {
  const opts = new Map(pinOptions(hub).map((t) => [t.key, t]));
  return [
    { key: 'today', label: 'Today', path: '/', icon: G.today },
    ...pinsOf(hub).map((k) => opts.get(k)!),
    { key: 'projects', label: 'Folders', path: '/lists', icon: G.folders },
  ];
}

/** Which tab lights up for a route. */
export function activeTabKey(hub: Hub, r: Route): string | null {
  const pins = pinsOf(hub);
  const forList = (listId: string | undefined): string => {
    if (!listId) return 'projects';
    // Itself, or the nearest folder it's inside that's in the bar.
    for (const l of [hub.list(listId), ...[...hub.listPath(listId)].reverse()]) if (l && pins.includes(listKey(l.id))) return listKey(l.id);
    return 'projects';
  };
  switch (r.name) {
    case 'today':
      return 'today';
    case 'shop':
      return forList(hub.shopRoot()?.id);
    case 'chores':
    case 'lists':
      return 'projects';
    case 'list':
      return forList(r.id);
    case 'item':
      return forList(hub.item(r.id)?.listId);
    default:
      return null;
  }
}

// ---------- inside a tab

/**
 * Inside each tab, what I keep there: a task held in the hand and rested on a tab is pinned inside
 * it (ui/tabRest.ts); holding the tab fans them out (TabBar), and the fan's × takes one out. Any
 * tab but Search. A tab taken out of the bar keeps its pins for when it comes back. Mine, like the
 * bar, on my devices. 24 a tab is a sanity cap.
 */
export const MAX_IN_TAB = 24;

/** Whether `key` (a folder's or a task's) is something I can see now. */
const thingLive = (hub: Hub, key: string): boolean => {
  const l = listIdOf(key);
  if (l) return hub.isLive(l);
  const t = taskIdOf(key);
  const it = t ? hub.item(t) : undefined;
  return !!it && hub.isLive(it.listId);
};

/** A pinned folder or task, drawn as the bar draws a tab. */
export function thingTab(hub: Hub, key: string): TabDef | undefined {
  const l = hub.list(listIdOf(key));
  if (l) return { key, label: l.name, path: `/l/${l.id}`, color: l.color, glyph: l.icon };
  const it = hub.item(taskIdOf(key));
  if (it) return { key, label: it.title || 'Untitled', path: `/i/${it.id}`, icon: it.parentId ? G.subtask : G.task, color: it.color ?? undefined };
  return undefined;
}

/**
 * The tab a folder or task fell under in the first version, which had no tab of its own for a
 * pin (`Member.inTabs`): the nearest pinned folder holding it, else Folders.
 */
export function tabHolding(hub: Hub, key: string, pins: readonly string[] = pinsOf(hub)): string {
  const lid = listIdOf(key);
  const it = lid ? undefined : hub.item(taskIdOf(key));
  const from = lid ? [...hub.listPath(lid)].reverse() : it ? [hub.list(it.listId), ...[...hub.listPath(it.listId)].reverse()] : [];
  for (const l of from) if (l && pins.includes(listKey(l.id))) return listKey(l.id);
  return 'projects';
}

/** Every tab's pins as stored, what I can't see now included (pure of the hub's live state otherwise). */
function storedTabPins(hub: Hub): Record<string, string[]> {
  const me = hub.me();
  if (me?.tabPins && typeof me.tabPins === 'object') return me.tabPins;
  const out: Record<string, string[]> = {};
  const pins = pinsOf(hub);
  for (const k of Array.isArray(me?.inTabs) ? me.inTabs : []) {
    if (typeof k !== 'string') continue;
    const tab = tabHolding(hub, k, pins);
    (out[tab] ??= []).push(k);
  }
  return out;
}

/** Each tab's pinned things I can see now, in the order they were pinned. */
export function inTabsByTab(hub: Hub): Map<string, TabDef[]> {
  const out = new Map<string, TabDef[]>();
  for (const [tab, keys] of Object.entries(storedTabPins(hub))) {
    if (!Array.isArray(keys)) continue;
    const things = keys.filter((k) => typeof k === 'string' && thingLive(hub, k)).flatMap((k) => thingTab(hub, k) ?? []);
    if (things.length) out.set(tab, things.slice(0, MAX_IN_TAB));
  }
  return out;
}

/** The keys pinned inside one tab, what I can see now. */
export function pinnedIn(hub: Hub, tab: string): string[] {
  return (inTabsByTab(hub).get(tab) ?? []).map((t) => t.key);
}

const write = (hub: Hub, next: Record<string, string[]>) => hub.upsertMember(hub.meId, { tabPins: Object.fromEntries(Object.entries(next).filter(([, v]) => v.length)) });

/**
 * Pin `key` inside `tab` (out of any other tab it was in: one thing, one place), last; returns
 * Undo. A full tab takes nothing (null).
 */
export function pinInTab(hub: Hub, tab: string, key: string): (() => void) | null {
  const before = storedTabPins(hub);
  const here = (before[tab] ?? []).filter((k) => k !== key);
  if (here.filter((k) => thingLive(hub, k)).length >= MAX_IN_TAB) return null;
  const next = Object.fromEntries(Object.entries(before).map(([t, ks]) => [t, ks.filter((k) => k !== key)]));
  next[tab] = [...here, key];
  write(hub, next);
  return () => write(hub, before);
}

/** Take `key` out of `tab`; returns Undo. */
export function unpinInTab(hub: Hub, tab: string, key: string): () => void {
  const before = storedTabPins(hub);
  write(hub, { ...before, [tab]: (before[tab] ?? []).filter((k) => k !== key) });
  return () => write(hub, before);
}

/** A tab's name, for "Pinned in Shopping": Today, a folder's name, Folders. */
export function tabLabel(hub: Hub, key: string): string {
  if (key === 'today') return 'Today';
  if (key === 'projects') return 'Folders';
  return hub.list(listIdOf(key))?.name ?? 'the bar';
}
