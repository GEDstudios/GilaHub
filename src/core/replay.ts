import { openJSON } from './crypto';
import type { Op, Persistence } from './db';
import { hlcTime } from './hlc';
import type { Scope } from './model';
import { api, keyring, readableScopes, type Session } from './session';
import { Store } from './store';

/**
 * The past, read back from the log. The relay never rewrites what it was sent, it only adds, so
 * everything is as it was at any moment for whoever holds the keys: open the log, keep what had
 * been written by then, and merge it as a device would have. Going back in time (Hub.rewind) and
 * opening an off-site copy without a hub (scripts/backup-open.mjs) both start here.
 */

/** One entry of the relay's log, as it keeps it: sealed with the key of scope `k`. */
export interface SealedOp {
  seq: number;
  k: Scope;
  c: string;
}

/**
 * What of a change was already so at `until`. Field by field, by each one's own clock: a thing
 * sent whole later on (it changed hands, or a device sent everything again) still says what it
 * was before. A move between scopes made after `until` is left out whole, both halves: then,
 * the thing was still where it had been, and its old scope's log says how.
 */
export function clip(op: Op, until: number): Op | null {
  const clockOf = (field: string) => op.fc?.[field] ?? op.h;
  if ('_s' in op.f && hlcTime(clockOf('_s')) > until) return null;
  const f: Record<string, unknown> = {};
  const fc: Record<string, string> = {};
  let h = '';
  for (const [field, val] of Object.entries(op.f)) {
    const c = clockOf(field);
    if (hlcTime(c) > until) continue;
    f[field] = val;
    fc[field] = c;
    if (c > h) h = c;
  }
  return h ? { t: op.t, id: op.id, f, h, fc } : null;
}

/** Kept nowhere: a store to look at, never to write home. */
const nowhere: Persistence = {
  loadEntities: async () => [],
  loadOutbox: async () => [],
  getMeta: async () => undefined,
  commit: async () => {},
  wipe: async () => {},
};

/** An empty store that reads these scopes and is saved nowhere. */
export function scratchStore(readable: Scope[]): Promise<Store> {
  return Store.load(nowhere, 'replay', readable);
}

/**
 * Open a stretch of the log into a store: what these keys can read, and (with `until`) only what
 * had been written by then. Returns how many entries it could open.
 */
export async function applySealed(store: Store, ops: SealedOp[], keys: Partial<Record<Scope, string>>, householdId: string, until?: number): Promise<number> {
  const open: Op[] = [];
  let n = 0;
  for (const o of ops) {
    const key = keys[o.k];
    if (!key) continue;
    try {
      const op = await openJSON<Op>(key, o.c, `${householdId}|${o.k}`);
      n++;
      const kept = until === undefined ? op : clip(op, until);
      if (kept) open.push(kept);
    } catch {
      // Not ours to read, or damaged: the rest still stands.
    }
  }
  if (open.length) store.applyRemoteBatch(open);
  return n;
}

/**
 * Everything I could see at `until`, rebuilt from the relay's log (it needs the hub online).
 * `onProgress` hears how many entries have been read so far.
 */
export async function storeAt(s: Session, until: number, onProgress?: (read: number) => void): Promise<Store> {
  const store = await scratchStore(readableScopes(s));
  let after = 0;
  let read = 0;
  for (;;) {
    const page = await api<{ ops: SealedOp[]; cursor: number; more: boolean }>(s, `export?after=${after}&member=${encodeURIComponent(s.memberId)}`);
    await applySealed(store, page.ops, keyring(s), s.householdId, until);
    read += page.ops.length;
    onProgress?.(read);
    if (!page.more || page.cursor <= after) break;
    after = page.cursor;
  }
  return store;
}
