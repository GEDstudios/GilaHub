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
 * Inside each tab, what I keep there: tasks and folders, pinned from their "…". They aren't
 * placed in a tab by hand: each shows under the tab that holds it (the nearest pinned folder
 * it's in, else Folders), so re-arranging the bar carries them along. Holding a tab fans them
 * out (TabBar). Mine, like the bar, and on my devices. 60 is a sanity cap.
 */
export const MAX_IN_TABS = 60;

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

export function inTabsOf(hub: Hub): string[] {
  const seen = new Set<string>();
  for (const k of hub.me()?.inTabs ?? []) {
    if (seen.size >= MAX_IN_TABS) break;
    if (typeof k === 'string' && thingLive(hub, k)) seen.add(k);
  }
  return [...seen];
}

/** Writes keep what I can't see now (a folder archived, a task deleted and maybe undone) in its place. */
export function setInTabs(hub: Hub, keys: string[]): void {
  const raw = (hub.me()?.inTabs ?? []).filter((k): k is string => typeof k === 'string');
  const next = [...new Set(keys.filter((k) => thingLive(hub, k)))].slice(0, MAX_IN_TABS);
  hub.upsertMember(hub.meId, { inTabs: keepDormant(raw, next, (k) => k, (k) => !thingLive(hub, k)) });
}

/** The tab a folder or task shows under: the nearest pinned folder holding it (a folder: above it), else Folders. */
export function tabHolding(hub: Hub, key: string, pins: readonly string[] = pinsOf(hub)): string {
  const lid = listIdOf(key);
  const it = lid ? undefined : hub.item(taskIdOf(key));
  const from = lid ? [...hub.listPath(lid)].reverse() : it ? [hub.list(it.listId), ...[...hub.listPath(it.listId)].reverse()] : [];
  for (const l of from) if (l && pins.includes(listKey(l.id))) return listKey(l.id);
  return 'projects';
}

/** Each tab's pinned things, in the order they were pinned. */
export function inTabsByTab(hub: Hub): Map<string, TabDef[]> {
  const pins = pinsOf(hub);
  const out = new Map<string, TabDef[]>();
  for (const k of inTabsOf(hub)) {
    const t = thingTab(hub, k);
    if (!t) continue;
    const tab = tabHolding(hub, k, pins);
    out.set(tab, [...(out.get(tab) ?? []), t]);
  }
  return out;
}

/** Pin inside its tab, or take it out; returns whether it is in now, and Undo. */
export function toggleInTab(hub: Hub, key: string): { on: boolean; undo: () => void } {
  const before = inTabsOf(hub);
  const on = !before.includes(key);
  setInTabs(hub, on ? [...before, key] : before.filter((k) => k !== key));
  return { on: on && inTabsOf(hub).includes(key), undo: () => setInTabs(hub, before) };
}

/** The tab's name a thing shows under, for "Hold Shopping in the bar". */
export function holdingLabel(hub: Hub, key: string): string {
  const tab = tabHolding(hub, key);
  return tab === 'projects' ? 'Folders' : (hub.list(listIdOf(tab))?.name ?? 'Folders');
}
