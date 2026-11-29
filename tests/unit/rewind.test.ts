import { describe, expect, it } from 'vitest';
import { newKeyMaterial, sealJSON } from '../../src/core/crypto';
import type { Op } from '../../src/core/db';
import { encodeHlc } from '../../src/core/hlc';
import { Hub } from '../../src/core/hub';
import type { Scope } from '../../src/core/model';
import { applySealed, clip, scratchStore, type SealedOp } from '../../src/core/replay';
import { couple, listNamed, sync } from './_helpers';

/**
 * Going back in time. The relay here is a list that only grows (as the real one's log does):
 * every op either phone sends, sealed with its scope's key. The past is read back from it.
 */
const HH = 'house';
const keys: Record<string, string> = { h: newKeyMaterial(), 'p:guy': newKeyMaterial(), 'p:hila': newKeyMaterial() };

class Relay {
  log: SealedOp[] = [];
  /** Take what each phone has to send, keep it for good, and pass it on. */
  async carry(...hubs: Hub[]): Promise<void> {
    for (const h of hubs) for (const e of h.store.pendingOutbox()) this.log.push({ seq: this.log.length + 1, k: e.s, c: await sealJSON(keys[e.s], e.op, `${HH}|${e.s}`) });
    sync(...hubs);
  }
  /** What `who` could see at `until`. */
  async pastOf(who: 'guy' | 'hila', until: number) {
    const mine = `p:${who}` as Scope;
    const store = await scratchStore(['h', mine]);
    await applySealed(store, this.log, { h: keys.h, [mine]: keys[mine] }, HH, until);
    return store;
  }
}

const idOf = (r: { id: string }) => r.id;

/** Writes land a few ms apart in real life; here the clock is the test's to move. */
const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));

async function home() {
  const { guy, hila } = await couple({ lists: [{ name: 'Home' }] });
  const relay = new Relay();
  // The household so far (made before this relay was listening) goes into its log too.
  guy.store.reseed();
  hila.store.reseed();
  await relay.carry(guy, hila);
  const L = listNamed(guy, 'Home').id;
  const a = idOf(guy.add(L, { title: 'Renew passports' }));
  const b = idOf(guy.add(L, { title: 'Book the vet' }));
  const sub = idOf(guy.add(L, { title: 'Find the forms', parentId: a }));
  await relay.carry(guy, hila);
  await wait();
  const then = Date.now();
  await wait();
  return { guy, hila, relay, L, a, b, sub, then };
}

describe('clip: what of a change was already so', () => {
  const at = (ms: number) => encodeHlc({ ms, c: 0 }, 'dev');
  it('keeps a change made before, drops one made after', () => {
    const op: Op = { t: 'item', id: 'x', f: { title: 'Milk' }, h: at(1000) };
    expect(clip(op, 2000)?.f).toEqual({ title: 'Milk' });
    expect(clip(op, 500)).toBeNull();
  });
  it('of a thing sent whole later, keeps the fields that were already so', () => {
    const op: Op = { t: 'item', id: 'x', f: { title: 'Milk', done: true }, h: at(9000), fc: { title: at(1000), done: at(3000) } };
    expect(clip(op, 2000)?.f).toEqual({ title: 'Milk' });
  });
  it('leaves out a move between scopes made after, whole', () => {
    const op: Op = { t: 'item', id: 'x', f: { _s: 'h', title: 'Milk' }, h: at(9000), fc: { _s: at(9000), title: at(1000) } };
    expect(clip(op, 2000)).toBeNull();
  });
});

describe('going back in time', () => {
  it('brings back what was deleted since, on both phones, and leaves what was added since', async () => {
    const { guy, hila, relay, L, a, sub, then } = await home();
    guy.delete(a);
    const added = idOf(hila.add(L, { title: 'Buy stamps' }));
    await relay.carry(guy, hila);
    expect(hila.item(a)).toBeUndefined();

    const past = await relay.pastOf('hila', then);
    const plan = hila.rewindPlan(past);
    expect(plan.gone.map((e) => e.name).sort()).toEqual(['Find the forms', 'Renew passports']);
    expect(plan.changed).toEqual([]);
    const { n } = hila.rewind(past, 'gone');
    expect(n).toBe(2);
    await relay.carry(guy, hila);
    for (const hub of [guy, hila]) {
      expect(hub.item(a)?.title).toBe('Renew passports');
      expect(hub.item(sub)?.parentId).toBe(a);
      expect(hub.item(added)?.title).toBe('Buy stamps');
    }
  });

  it('"gone" leaves what merely changed as it is now; "all" sets it back', async () => {
    const { guy, hila, relay, a, b, then } = await home();
    guy.updateItem(b, { title: 'asdfgh' });
    guy.toggle(a);
    await relay.carry(guy, hila);

    const past = await relay.pastOf('guy', then);
    expect(guy.rewindPlan(past).changed.map((e) => e.id).sort()).toEqual([a, b].sort());
    expect(guy.rewind(past, 'gone').n).toBe(0);
    expect(guy.item(b)?.title).toBe('asdfgh');

    guy.rewind(past, 'all');
    await relay.carry(guy, hila);
    expect(hila.item(b)?.title).toBe('Book the vet');
    expect(hila.item(a)?.done).toBeFalsy();
    // Nothing left to put back.
    expect(guy.rewindPlan(await relay.pastOf('guy', then))).toEqual({ gone: [], changed: [] });
  });

  it('its Undo takes the whole step back', async () => {
    const { guy, hila, relay, a, b, then } = await home();
    guy.delete(a);
    guy.updateItem(b, { title: 'asdfgh' });
    await relay.carry(guy, hila);
    const { undo } = guy.rewind(await relay.pastOf('guy', then), 'all');
    expect(guy.item(a)).toBeDefined();
    undo();
    expect(guy.item(a)).toBeUndefined();
    expect(guy.item(b)?.title).toBe('asdfgh');
  });

  it('a deleted folder comes back with what was in it', async () => {
    const { guy, hila, relay, L, a, then } = await home();
    guy.deleteList(L);
    await relay.carry(guy, hila);
    expect(hila.list(L)).toBeUndefined();
    hila.rewind(await relay.pastOf('hila', then), 'gone');
    await relay.carry(guy, hila);
    expect(guy.list(L)?.name).toBe('Home');
    expect(guy.children(L, null).map((i) => i.id)).toContain(a);
  });

  it('a thing moved into a folder made and deleted since comes back where it was', async () => {
    const { guy, hila, relay, L, b, then } = await home();
    const temp = guy.createList({ name: 'Temp' });
    guy.move(b, { listId: temp });
    guy.deleteList(temp);
    await relay.carry(guy, hila);
    guy.rewind(await relay.pastOf('guy', then), 'gone');
    expect(guy.item(b)?.listId).toBe(L);
    expect(guy.children(L, null).map((i) => i.id)).toContain(b);
  });

  it('what was "Only me" then is "Only me" again, and my person never gets it back', async () => {
    const { guy, hila, relay, L, then: _ } = await home();
    const secret = idOf(guy.add(L, { title: 'Ring', visibility: 'private' }));
    await relay.carry(guy, hila);
    expect(hila.item(secret)).toBeUndefined();
    await wait();
    const then = Date.now();
    await wait();
    // Shared since (by a slip), then noticed.
    guy.setItemVisibility(secret, 'ours');
    await relay.carry(guy, hila);
    expect(hila.item(secret)?.title).toBe('Ring');

    // Hila's past never held it: nothing of it for her to go back to.
    expect((await relay.pastOf('hila', then)).get('item', secret)).toBeUndefined();
    // Guy goes back: it's his alone again, and leaves her phone.
    guy.rewind(await relay.pastOf('guy', then), 'all');
    await relay.carry(guy, hila);
    expect(guy.item(secret)?.private).toBe(true);
    expect(guy.store.scopeOf('item', secret)).toBe('p:guy');
    expect(hila.item(secret)).toBeUndefined();
  });

  it('what my person has made "Only me" since is not mine to bring back', async () => {
    const { guy, hila, relay, b, then } = await home();
    hila.setItemVisibility(b, 'private');
    await relay.carry(guy, hila);
    expect(guy.item(b)).toBeUndefined();
    const past = await relay.pastOf('guy', then);
    expect(past.get('item', b)?.title).toBe('Book the vet');
    expect(guy.rewindPlan(past).gone).toEqual([]);
    expect(guy.rewind(past, 'all').n).toBe(0);
    await relay.carry(guy, hila);
    expect(guy.item(b)).toBeUndefined();
    expect(hila.item(b)?.private).toBe(true);
  });

  it('who we are and how each of us set the app up never go back', async () => {
    const { guy, hila, relay, then } = await home();
    guy.upsertMember('guy', { name: 'Guy E', recoveryId: 'r'.repeat(22), recoverySetAt: 5 });
    await relay.carry(guy, hila);
    guy.rewind(await relay.pastOf('guy', then), 'all');
    expect(guy.me()?.name).toBe('Guy E');
    expect(guy.me()?.recoveryId).toBe('r'.repeat(22));
  });
});

describe('a relay that lost its log is filled again from a phone', () => {
  it('reseed sends everything this phone holds, each thing under its own key, and a fresh phone ends up the same', async () => {
    const { guy, hila, relay, L, a, b } = await home();
    const secret = idOf(guy.add(L, { title: 'Ring', visibility: 'private' }));
    guy.delete(b);
    hila.setItemVisibility(a, 'private');
    await relay.carry(guy, hila);

    // The log is gone; both phones send what they hold.
    const fresh = new Relay();
    expect(guy.store.reseed()).toBeGreaterThan(0);
    hila.store.reseed();
    await fresh.carry(guy, hila);

    const newGuy = new Hub(await fresh.pastOf('guy', Date.now() + 1000), 'guy');
    expect(newGuy.item(secret)?.title).toBe('Ring');
    expect(newGuy.item(b)).toBeUndefined();
    expect(newGuy.store.record('item', b)?.v.deleted).toBe(true);
    // Hila's "Only me": Guy's new phone holds the note that it left, never the thing.
    expect(newGuy.item(a)).toBeUndefined();
    expect(newGuy.store.scopeOf('item', a)).toBe('p:hila');
    const newHila = new Hub(await fresh.pastOf('hila', Date.now() + 1000), 'hila');
    expect(newHila.item(a)?.title).toBe('Renew passports');
    expect(newHila.item(secret)).toBeUndefined();
    // And nothing was made newer than it was: the phones themselves are as before.
    expect(guy.item(secret)?.title).toBe('Ring');
    expect(guy.lists().map((l) => l.name)).toEqual(newGuy.lists().map((l) => l.name));
  });
});
